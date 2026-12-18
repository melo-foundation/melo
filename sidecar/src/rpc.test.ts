import { describe, it, expect } from "vitest";
import { spawn } from "child_process";
import { existsSync, writeFileSync } from "fs";
import { join } from "path";
import { DatabaseSync } from "node:sqlite";
import { tempDir } from "./test-temp";

const BUNDLE = join(__dirname, "..", "dist", "melo-sidecar.mjs");

const SPAWN_TIMEOUT = 20000;

const RUN = tempDir("melo-run-");
const ENV = { ...process.env, XDG_RUNTIME_DIR: RUN };

function talk(lines: object[], timeoutMs = 8000): Promise<any[]> {
  return new Promise((resolve, reject) => {
    const proc = spawn("node", [BUNDLE], { stdio: ["pipe", "pipe", "ignore"], env: ENV });
    const out: any[] = [];
    let buf = "";
    const timer = setTimeout(() => { proc.kill(); resolve(out); }, timeoutMs);
    proc.stdout.on("data", (d) => {
      buf += d.toString();
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (!line.trim()) continue;
        const msg = JSON.parse(line);
        if ("id" in msg) out.push(msg);
      }
      if (out.length >= lines.filter((l: any) => l.id !== undefined).length) {
        clearTimeout(timer);
        proc.kill();
        resolve(out);
      }
    });
    proc.on("error", reject);
    for (const l of lines) proc.stdin.write(JSON.stringify(l) + "\n");
  });
}

function fakeYtdlp(): string {
  const p = join(tempDir("melo-test-"), "yt-dlp");
  writeFileSync(p, "#!/bin/sh\n");
  return p;
}

const initMsg = (ytdlpPath = fakeYtdlp()) => ({
  jsonrpc: "2.0", id: 1, method: "initialize",
  params: {
    dataDir: tempDir("melo-test-"),
    musicDir: tempDir("melo-music-"),
    ytdlpPath,
    osPrefersDark: true,
    appVersion: "test",
  },
});

describe("sidecar rpc", () => {
  it("makes its recording folder in the runtime folder it was started with", async () => {
    await talk([initMsg()]);
    expect(existsSync(join(RUN, "melo-heard"))).toBe(true);
  }, SPAWN_TIMEOUT);

  it("responds to initialize with version and capabilities", async () => {
    const out = await talk([initMsg("/nonexistent/yt-dlp")]);
    expect(out[0].id).toBe(1);
    expect(out[0].result.sidecarVersion).toBeTruthy();
    expect(out[0].result.ytdlpAvailable).toBe(false);
  }, SPAWN_TIMEOUT);

  it("answers a registered method and rejects unknown ones", async () => {
    const out = await talk([
      initMsg(),
      { jsonrpc: "2.0", id: 2, method: "settings/get" },
      { jsonrpc: "2.0", id: 3, method: "no/such-method" },
    ]);
    const byId = Object.fromEntries(out.map((m) => [m.id, m]));
    expect(typeof byId[2].result).toBe("object");
    expect(byId[3].error.code).toBe(-32601);
  }, SPAWN_TIMEOUT);

  it("takes the network's metered flag", async () => {
    const out = await talk([
      initMsg(),
      { jsonrpc: "2.0", id: 2, method: "net/metered", params: { metered: true } },
      { jsonrpc: "2.0", id: 3, method: "net/metered", params: { metered: false } },
    ]);
    const byId = Object.fromEntries(out.map((m) => [m.id, m]));
    expect([byId[2].result, byId[3].result]).toEqual([{}, {}]);
  }, SPAWN_TIMEOUT);

  it("survives garbage input and keeps protocol stdout clean", async () => {
    const proc = spawn("node", [BUNDLE], { stdio: ["pipe", "pipe", "ignore"], env: ENV });
    proc.stdin.write("this is not json\n");
    proc.stdin.write(JSON.stringify(initMsg()) + "\n");
    const out: any[] = await new Promise((resolve) => {
      const msgs: any[] = [];
      let buf = "";
      proc.stdout.on("data", (d) => {
        buf += d.toString();
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          if (line.trim()) msgs.push(JSON.parse(line));
          if (msgs.some((m) => m.error?.code === -32700) && msgs.some((m) => m.id === 1)) { proc.kill(); resolve(msgs); }
        }
      });
      setTimeout(() => { proc.kill(); resolve(msgs); }, 8000);
    });
    expect(out.some((m) => m.error?.code === -32700)).toBe(true);
    expect(out.some((m) => m.id === 1 && m.result)).toBe(true);
  }, SPAWN_TIMEOUT);

  it("settings roundtrip persists a patch", async () => {
    const init = initMsg();
    const out = await talk([
      init,
      { jsonrpc: "2.0", id: 2, method: "settings/set", params: { patch: { crossfadeSeconds: 4, ui: { theme: "test" } } } },
      { jsonrpc: "2.0", id: 3, method: "settings/get" },
    ]);
    const byId = Object.fromEntries(out.map((m) => [m.id, m]));
    expect(byId[3].result.crossfadeSeconds).toBe(4);
    expect(byId[3].result.ui.theme).toBe("test");
  }, SPAWN_TIMEOUT);

  it("settings/set removes the ui keys it names", async () => {
    const init = initMsg();
    const out = await talk([
      init,
      { jsonrpc: "2.0", id: 2, method: "settings/set", params: { patch: { ui: { theme: "test", buttonGap: 7 } } } },
      { jsonrpc: "2.0", id: 3, method: "settings/set", params: { patch: {}, removeUi: ["buttonGap"] } },
      { jsonrpc: "2.0", id: 4, method: "settings/get" },
    ]);
    const byId = Object.fromEntries(out.map((m) => [m.id, m]));
    expect(byId[4].result.ui.theme).toBe("test");
    expect("buttonGap" in byId[4].result.ui).toBe(false);
  }, SPAWN_TIMEOUT);

  it("records plays, and closes a play a quit left open at the next start", async () => {
    const init = initMsg();
    const track = { id: "aaaaaaaaaaa", title: "T", channel: "C", duration: 200, thumbnail: "" };
    const play = (key: string, seconds: number) => ({ key, track, copy: "youtube:aaaaaaaaaaa", at: 1000, seconds, duration: 200 });
    const plays = () => {
      const d = new DatabaseSync(join(init.params.dataDir, "library.db"));
      try { return d.prepare("SELECT key, seconds, ended FROM plays ORDER BY id").all().map((r) => ({ ...r })); }
      finally { d.close(); }
    };
    const out = await talk([init,
      { jsonrpc: "2.0", id: 2, method: "plays/add", params: play("k1", 100) },
      { jsonrpc: "2.0", id: 3, method: "plays/end", params: play("k1", 150) },
      { jsonrpc: "2.0", id: 4, method: "plays/add", params: play("k2", 100) },
      { jsonrpc: "2.0", id: 5, method: "plays/progress", params: play("k2", 130) },
      { jsonrpc: "2.0", id: 6, method: "plays/end", params: { key: "not a play" } }]);
    expect(out.filter((m) => m.id > 1).map((m) => m.result)).toEqual([{}, {}, {}, {}, {}]);
    expect(plays()).toEqual([{ key: "k1", seconds: 150, ended: 1 }, { key: "k2", seconds: 130, ended: 0 }]);
    await talk([{ ...init }]);
    expect(plays()).toEqual([{ key: "k1", seconds: 150, ended: 1 }, { key: "k2", seconds: 130, ended: 1 }]);
  }, SPAWN_TIMEOUT * 2);

  it("reads the History a page at a time, and clears it", async () => {
    const track = { id: "aaaaaaaaaaa", title: "T", channel: "C", duration: 200, thumbnail: "" };
    const out = await talk([initMsg(),
      { jsonrpc: "2.0", id: 2, method: "plays/add",
        params: { key: "k1", track, copy: "youtube:aaaaaaaaaaa", at: 1000, seconds: 100, duration: 200 } },
      { jsonrpc: "2.0", id: 3, method: "history/page", params: { limit: 5 } },
      { jsonrpc: "2.0", id: 4, method: "history/profiles", params: {} },
      { jsonrpc: "2.0", id: 5, method: "history/clear", params: {} },
      { jsonrpc: "2.0", id: 6, method: "history/page", params: {} }]);
    const byId = Object.fromEntries(out.map((m) => [m.id, m.result]));
    expect(byId[3]).toMatchObject({ more: false, rows: [{ at: 1000, songId: "song:aaaaaaaaaaa", copy: "youtube:aaaaaaaaaaa",
      source: "youtube", seconds: 100, track: { id: "aaaaaaaaaaa", songId: "song:aaaaaaaaaaa" } }] });
    expect(byId[4].profiles).toHaveLength(1);
    expect(byId[5]).toEqual({ removed: 1 });
    expect(byId[6]).toEqual({ rows: [], more: false });
  }, SPAWN_TIMEOUT);
});
