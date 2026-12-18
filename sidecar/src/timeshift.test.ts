import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { adts, mp3 } from "./audio-frames-fixtures";
import { IcyReader, closeAllTimeshift, closeTimeshift, mp3Rate, oggHead, openTimeshift, setTimeshiftTuningForTest,
         streamTitleOf, sweepTimeshift, timeshiftRoot, timeshiftState } from "./timeshift";

vi.mock("./rpc", () => ({ notify: vi.fn() }));

const FRAME = Buffer.alloc(417, 0x55);
FRAME[0] = 0xff; FRAME[1] = 0xfb; FRAME[2] = 0x90; FRAME[3] = 0x00;

let server: http.Server;
let base = "";
let behave: (req: http.IncomingMessage, res: http.ServerResponse, n: number) => void;
let hits = 0;
let cfg = "";
let stop = false;

function station(req: http.IncomingMessage, res: http.ServerResponse, titles = ["A - One"], frames = Infinity): void {
  const icy = req.headers["icy-metadata"] === "1";
  res.writeHead(200, { "content-type": "audio/mpeg", "icy-name": "Test FM", ...(icy ? { "icy-metaint": "1000" } : {}) });
  let sent = 0, left = 1000, n = 0, title = 0;
  const timer = setInterval(() => {
    if (stop || n++ >= frames) { clearInterval(timer); res.end(); return; }
    let b: Buffer = FRAME;
    const out: Buffer[] = [];
    while (icy && b.length) {
      const take = Math.min(left, b.length);
      out.push(b.subarray(0, take)); b = b.subarray(take); left -= take;
      if (left === 0) {
        const text = Buffer.from(`StreamTitle='${titles[Math.min(title++ >> 3, titles.length - 1)]}';`);
        const len = Math.ceil(text.length / 16);
        const meta = Buffer.alloc(1 + len * 16); meta[0] = len; text.copy(meta, 1);
        out.push(meta); left = 1000;
      }
    }
    res.write(icy ? Buffer.concat(out) : FRAME);
    sent += FRAME.length;
  }, 5);
  res.on("close", () => clearInterval(timer));
}

function read(url: string, bytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let got = 0;
    const req = http.get(url, (res) => {
      res.on("data", (d: Buffer) => {
        parts.push(d); got += d.length;
        if (got >= bytes) { req.destroy(); resolve(Buffer.concat(parts)); }
      });
      res.on("end", () => resolve(Buffer.concat(parts)));
    });
    req.on("error", (e) => (got >= bytes ? undefined : reject(e)));
  });
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 5000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) { if (Date.now() - t0 > ms) throw new Error("timed out waiting"); await sleep(10); }
}

beforeEach(async () => {
  stop = false;
  hits = 0;
  behave = (req, res) => station(req, res);
  server = http.createServer((req, res) => behave(req, res, hits++));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  cfg = mkdtempSync(join(tmpdir(), "melo-ts-"));
  vi.stubEnv("MELO_CONFIG_DIR", cfg);
  setTimeshiftTuningForTest({ segment: 4 * 1024 * 1024, cap: 1024 * 1024 * 1024, retryMs: [50], idleMs: 300, leadSeconds: 0,
                             settleMs: 200 });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  closeAllTimeshift();
  stop = true;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  rmSync(cfg, { recursive: true, force: true });
});

describe("time-shift parts", () => {
  it("reads an MP3 frame's bitrate", () => {
    expect(mp3Rate(FRAME)).toBe(16000);
    expect(mp3Rate(Buffer.alloc(100))).toBe(0);
  });
  it("takes ICY metadata out of the audio and reads its titles", () => {
    const titles: string[] = [];
    const r = new IcyReader(4, (t) => titles.push(t));
    const meta = Buffer.alloc(33); meta[0] = 2; Buffer.from("StreamTitle='Artist - Song';").copy(meta, 1);
    const audio = r.audio(Buffer.concat([Buffer.from("abcd"), meta, Buffer.from("efgh"), Buffer.from([0]), Buffer.from("ij")]));
    expect(Buffer.concat(audio).toString()).toBe("abcdefghij");
    expect(titles).toEqual(["Artist - Song"]);
    expect(streamTitleOf(Buffer.from("StreamTitle='';\0\0"))).toBe("");
  });
  it("finds the Ogg header pages", () => {
    const page = (granule: bigint, body: number) => {
      const b = Buffer.alloc(28 + body); b.write("OggS", 0, "latin1"); b.writeBigInt64LE(granule, 6); b[26] = 1; b[27] = body;
      return b;
    };
    const head = Buffer.concat([page(0n, 10), page(0n, 20)]);
    expect(oggHead(Buffer.concat([head, page(960n, 30)]))?.length).toBe(head.length);
    expect(oggHead(Buffer.from("ID3abc"))).toBeNull();
  });
});

describe("time-shift", () => {
  it("records a station to disk and reads it back from live, from a time and from the oldest byte", async () => {
    const o = await openTimeshift(`${base}/s`, "live");
    expect(o.url).toMatch(/\/t\/[0-9a-f]{8}\/\d+$/);
    expect(o.rate).toBeCloseTo(417 * 44100 / 1152, 0);
    await sleep(300);
    const st = timeshiftState(`${base}/s`)!;
    expect(st.edge).toBeGreaterThan(o.edge);
    expect(st.start).toBe(0);
    const back = await openTimeshift(`${base}/s`, 0);
    expect(back.from).toBe(0);
    expect(back.at).toBe(0);
    const got = await read(back.url, 2000);
    expect(got.subarray(0, 4).equals(FRAME.subarray(0, 4))).toBe(true);
    const end = await openTimeshift(`${base}/s`, 1e9);
    expect(end.at).toBeLessThanOrEqual(timeshiftState(`${base}/s`)!.edge);
    expect(end.from % 417).toBe(0);
    expect(hits).toBe(1);
  });

  it("starts live past a server's opening burst", async () => {
    setTimeshiftTuningForTest({ settleMs: 3000, leadSeconds: 1 });
    behave = (_req, res) => {
      res.writeHead(200, { "content-type": "audio/mpeg", "icy-br": "128" });
      res.write(Buffer.concat(Array.from({ length: 115 }, () => FRAME)));
      const t = setInterval(() => { if (stop) { clearInterval(t); res.end(); } else res.write(FRAME); }, 26);
      res.on("close", () => clearInterval(t));
    };
    const o = await openTimeshift(`${base}/s`, "live");
    expect(o.edge - o.at).toBeLessThan(1.6);
    expect(o.at).toBeGreaterThan(1.5);
    setTimeshiftTuningForTest({ settleMs: 200, leadSeconds: 0 });
  });

  it("keeps the titles by byte, with no metadata in the audio", async () => {
    behave = (req, res) => station(req, res, ["A - One", "B - Two"]);
    await openTimeshift(`${base}/s`, "live");
    await until(() => timeshiftState(`${base}/s`)!.title === "B - Two");
    expect(timeshiftState(`${base}/s`, { at: 0 })!.title).toBe("");
    expect(timeshiftState(`${base}/s`, { at: 1200 })!.title).toBe("A - One");
    expect(timeshiftState(`${base}/s`, { second: 0.5 })!.title).toBe("A - One");
    const o = await openTimeshift(`${base}/s`, 0);
    const got = await read(o.url, 5000);
    expect(got.includes(Buffer.from("StreamTitle"))).toBe(false);
  });

  it("goes on reading after a pause where it stopped, the station recorded meanwhile", async () => {
    const o = await openTimeshift(`${base}/s`, "live");
    const paused = o.from;
    await until(() => timeshiftState(`${base}/s`)!.edge - o.at >= 40 * 1152 / 44100);
    const again = await openTimeshift(`${base}/s`, o.at);
    expect(again.from).toBeLessThanOrEqual(paused);
    expect(again.from % 417).toBe(0);
    expect(o.at - again.at).toBeGreaterThanOrEqual(0);
    expect(o.at - again.at).toBeLessThan(0.2 + 1152 / 44100);
    expect(again.at).toBeCloseTo(again.from / 417 * 1152 / 44100, 6);
    expect(timeshiftState(`${base}/s`, { from: paused })!.fromAt).toBeCloseTo(o.at, 6);
  });

  it("drops the oldest audio past the cap", async () => {
    setTimeshiftTuningForTest({ segment: 4096, cap: 4 * 4096 });
    await openTimeshift(`${base}/s`, "live");
    await until(() => timeshiftState(`${base}/s`)!.start > 0);
    const st = timeshiftState(`${base}/s`)!;
    expect((st.edge - st.start) * st.rate).toBeLessThanOrEqual(4 * 4096 + 417);
    const dir = join(timeshiftRoot(), String(process.pid));
    const files = readdirSync(join(dir, readdirSync(dir)[0]));
    expect(files.length).toBeLessThanOrEqual(4);
    expect((await openTimeshift(`${base}/s`, 0)).from).toBeGreaterThan(0);
  });

  it("reconnects when the station drops, and marks the gap", async () => {
    behave = (req, res, n) => station(req, res, ["x"], n === 0 ? 20 : Infinity);
    const o = await openTimeshift(`${base}/s`, "live");
    await until(() => (timeshiftState(`${base}/s`)?.gaps ?? 0) >= 1 && hits >= 2);
    const before = timeshiftState(`${base}/s`)!.edge;
    await sleep(200);
    expect(timeshiftState(`${base}/s`)!.edge).toBeGreaterThan(before);
    const got = await read((await openTimeshift(`${base}/s`, 0)).url, 30 * 417);
    expect(got.length).toBeGreaterThanOrEqual(30 * 417);
    expect(o.from).toBeGreaterThanOrEqual(0);
  });

  function paced(frame: (n: number) => Buffer, seconds: (n: number) => number, headers: Record<string, string>, pace = 1,
                 last = Infinity) {
    return (_req: http.IncomingMessage, res: http.ServerResponse) => {
      res.writeHead(200, { "icy-name": "Test FM", ...headers });
      const t0 = Date.now();
      let n = 0, played = 0;
      const t = setInterval(() => {
        if (stop) { clearInterval(t); res.end(); return; }
        const due = (Date.now() - t0) / 1000 * pace;
        const out: Buffer[] = [];
        while (played <= due && n < last) { out.push(frame(n)); played += seconds(n); n++; }
        if (out.length) res.write(Buffer.concat(out));
        if (n >= last) { clearInterval(t); res.end(); }
      }, 20);
      res.on("close", () => clearInterval(t));
    };
  }
  const AAC = 1024 / 44100, MP3 = 1152 / 44100;
  const vbr = (n: number) => 1 + ((n * 7919) % 14);

  it("times AAC at 64 kbps declared as 128 by its frames: the newest second keeps pace with the clock", async () => {
    behave = paced(() => adts(186), () => AAC, { "content-type": "audio/aac", "icy-br": "128" });
    const o = await openTimeshift(`${base}/s`, "live");
    const t0 = Date.now(), e0 = timeshiftState(`${base}/s`)!.edge;
    await sleep(2000);
    const st = timeshiftState(`${base}/s`)!;
    const wall = (Date.now() - t0) / 1000;
    expect(Math.abs(st.edge - e0 - wall)).toBeLessThan(0.3);
    expect(st.rate * 8 / 1000).toBeCloseTo(64.1, 0);
    const r = await openTimeshift(`${base}/s`, 1.0);
    expect(r.from % 186).toBe(0);
    expect(r.at).toBeCloseTo(r.from / 186 * AAC, 6);
    expect(1.0 - r.at).toBeGreaterThanOrEqual(0);
    expect(1.0 - r.at).toBeLessThan(0.2 + AAC);
    expect(o.at).toBeCloseTo(o.from / 186 * AAC, 6);
  });

  it("times VBR MP3 frame by frame", async () => {
    behave = paced((n) => mp3(vbr(n)), () => MP3, { "content-type": "audio/mpeg", "icy-br": "128" });
    await openTimeshift(`${base}/s`, "live");
    const t0 = Date.now(), e0 = timeshiftState(`${base}/s`)!.edge;
    await sleep(2000);
    expect(Math.abs(timeshiftState(`${base}/s`)!.edge - e0 - (Date.now() - t0) / 1000)).toBeLessThan(0.3);
    let at = 0;
    const starts = [0];
    for (let n = 0; n < 200; n++) starts.push(at += mp3(vbr(n)).length);
    for (const t of [0.5, 1.3, 2.1]) {
      const r = await openTimeshift(`${base}/s`, t);
      const k = starts.indexOf(r.from);
      expect(k).toBeGreaterThanOrEqual(0);
      expect(r.at).toBeCloseTo(k * MP3, 6);
    }
  });

  it("keeps the time right across a reconnect: a cut frame adds none", async () => {
    behave = (req, res, n) => {
      if (n > 0) return paced(() => adts(300), () => AAC, { "content-type": "audio/aac" }, 1)(req, res);
      res.writeHead(200, { "content-type": "audio/aac", "icy-name": "Test FM" });
      res.end(Buffer.concat([...Array.from({ length: 40 }, () => adts(300)), adts(300).subarray(0, 150)]));
    };
    await openTimeshift(`${base}/s`, 0);
    await until(() => (timeshiftState(`${base}/s`)?.gaps ?? 0) >= 1 && timeshiftState(`${base}/s`)!.edge > 40 * AAC + 0.5);
    const after = await openTimeshift(`${base}/s`, 40 * AAC + 0.3);
    expect((after.from - 40 * 300 - 150) % 300).toBe(0);
    expect(after.at).toBeCloseTo(40 * AAC + (after.from - 40 * 300 - 150) / 300 * AAC, 6);
  });

  it("a station sending slower than real time: the newest second moves at the pace the audio comes", async () => {
    behave = paced(() => adts(372), () => AAC, { "content-type": "audio/aac", "icy-br": "128" }, 0.5);
    await openTimeshift(`${base}/s`, "live");
    const t0 = Date.now(), e0 = timeshiftState(`${base}/s`)!.edge;
    await sleep(2000);
    const grew = timeshiftState(`${base}/s`)!.edge - e0, wall = (Date.now() - t0) / 1000;
    expect(Math.abs(grew - wall / 2)).toBeLessThan(0.3);
  });

  it("deletes the recording when it closes", async () => {
    await openTimeshift(`${base}/s`, "live");
    const dir = join(timeshiftRoot(), String(process.pid));
    expect(readdirSync(dir)).toHaveLength(1);
    closeTimeshift(`${base}/s`);
    expect(readdirSync(dir)).toHaveLength(0);
    expect(timeshiftState(`${base}/s`)).toBeNull();
  });

  it("refuses a station that sends nothing", async () => {
    setTimeshiftTuningForTest({ firstMs: 200 });
    behave = (_req, res) => { res.writeHead(200, { "content-type": "audio/mpeg" }); };
    await expect(openTimeshift(`${base}/s`, "live")).rejects.toThrow(/sent nothing/);
    setTimeshiftTuningForTest({ firstMs: 10_000 });
  });

  it("a preview records into its own folder", () => {
    if (process.platform === "linux")
      expect(timeshiftRoot({ XDG_CACHE_HOME: "/home/u/.cache" }, "melo-preview")).toBe(join("/home/u/.cache", "melo-preview", "timeshift"));
    expect(timeshiftRoot({ MELO_CONFIG_DIR: "/scratch/cfg" }, "melo-preview")).toBe(join("/scratch/cfg", "tmp", "timeshift"));
  });

  it("sweeps what a melo that is gone left, and keeps its own", () => {
    const root = timeshiftRoot();
    mkdirSync(join(root, "999999999", "abc"), { recursive: true });
    writeFileSync(join(root, "999999999", "abc", "0"), "x");
    mkdirSync(join(root, String(process.pid)), { recursive: true });
    expect(sweepTimeshift(root)).toBe(1);
    expect(existsSync(join(root, "999999999"))).toBe(false);
    expect(existsSync(join(root, String(process.pid)))).toBe(true);
  });
});
