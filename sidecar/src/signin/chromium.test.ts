import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { type ChildProcess } from "child_process";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "fs";
import { join, resolve, sep } from "path";
import { PassThrough, type Readable, type Writable } from "stream";
import { fileURLToPath } from "url";
import type { SignInBrowser } from "./browsers";
import { CdpPipe } from "./cdp-pipe";
import { watchChromium, type Outcome, type WatchOpts } from "./chromium";
import { spawnBrowser } from "./launch";
import { tempDir } from "../test-temp";

const linux = process.platform === "linux";
const FAKE = fileURLToPath(new URL("./fixtures/fake-chromium.mjs", import.meta.url));
const scratch = tempDir("melo-chromium-test-");
const ENV_KEYS = ["HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_RUNTIME_DIR", "FAKE_CDP_SCRIPT", "FAKE_ARGV_OUT"] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const started: ChildProcess[] = [];
let n = 0;

const in1y = Math.floor(Date.now() / 1000) + 365 * 86400;
const cdp = (domain: string, name: string, value = `MELO-SENTINEL-${name}`) =>
  ({ domain, name, value, path: "/", expires: in1y, secure: true, httpOnly: true, size: 10, session: false });
const SAPISID = cdp(".youtube.com", "SAPISID");
const LOGIN_INFO = cdp(".youtube.com", "LOGIN_INFO");

const gone = (c: ChildProcess): boolean => c.exitCode !== null || c.signalCode !== null;
const groupLeft = (pid: number): boolean => {
  try { process.kill(-pid, 0); return true; } catch (e: any) { return e?.code === "EPERM"; }
};

interface Run { child: ChildProcess; ac: AbortController; result: Promise<Outcome>; t0: number }

function run(script: object[], o: Partial<WatchOpts> = {}, argv?: string[], delayMs = 0): Run {
  const dir = join(scratch, `profile-${++n}`);
  mkdirSync(dir, { mode: 0o700 });
  const scriptFile = join(dir, "script.json");
  writeFileSync(scriptFile, JSON.stringify(script));
  process.env.FAKE_CDP_SCRIPT = scriptFile;
  const b: SignInBrowser = { id: "chromium", label: "Fake", family: "chromium", packaging: "native", argv: argv ?? [process.execPath, FAKE] };
  const child = spawnBrowser(b, dir, []);
  started.push(child);
  const pipe = new CdpPipe(child.stdio[3] as Writable, child.stdio[4] as Readable);
  const ac = new AbortController();
  const t0 = Date.now();
  const watch = (): Promise<Outcome> =>
    watchChromium(child, pipe, { signal: ac.signal, deadline: Date.now() + 20000, pollMs: 100, ...o });
  const result = (delayMs ? new Promise<Outcome>((r) => setTimeout(() => r(watch()), delayMs)) : watch())
    .then((out) => { if (out.kind !== "session") errors.push(JSON.stringify(out)); return out; });
  return { child, ac, result, t0 };
}

beforeAll(() => {
  process.env.HOME = join(scratch, "home");
  process.env.XDG_CONFIG_HOME = join(scratch, "home", ".config");
  process.env.XDG_DATA_HOME = join(scratch, "home", ".local", "share");
  process.env.XDG_RUNTIME_DIR = join(scratch, "run");
  mkdirSync(process.env.HOME, { recursive: true });
  const inside = resolve(scratch) + sep;
  for (const k of ["HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_RUNTIME_DIR"])
    if (!resolve(process.env[k]!).startsWith(inside)) throw new Error(`${k} outside the scratch folder`);
});

afterEach(() => {
  for (const c of started.splice(0)) if (c.pid && groupLeft(c.pid)) {
    try { process.kill(-c.pid, "SIGKILL"); } catch { }
  }
});

afterAll(() => {
  for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(scratch, { recursive: true, force: true });
});

const said: string[] = [];
const errors: string[] = [];
function listen(): () => void {
  const write = process.stderr.write.bind(process.stderr);
  const orig = { log: console.log, error: console.error, warn: console.warn };
  process.stderr.write = ((chunk: any, ...rest: any[]) => { said.push(String(chunk)); return write(chunk, ...rest); }) as any;
  for (const k of ["log", "error", "warn"] as const) console[k] = (...a: any[]) => { said.push(a.map(String).join(" ")); orig[k](...a); };
  return () => { process.stderr.write = write as any; Object.assign(console, orig); };
}
let unlisten = (): void => {};
beforeAll(() => { unlisten = listen(); });
afterAll(() => unlisten());

describe.skipIf(!linux)("watching a Chromium sign-in", () => {
  it("a session is taken once LOGIN_INFO joins it", async () => {
    const r = run([
      { at: 200, cookies: [SAPISID] },
      { at: 700, cookies: [SAPISID, LOGIN_INFO, cdp(".google.com", "SID"), cdp(".google.com.br", "NID"), cdp(".example.com", "X")] },
    ]);
    const out = await r.result;
    expect(out.kind).toBe("session");
    if (out.kind !== "session") return;
    expect(out.cookies.map((c) => `${c.domain} ${c.name}`).sort()).toEqual([".youtube.com LOGIN_INFO", ".youtube.com SAPISID"]);
    expect(out.cookies.find((c) => c.name === "SAPISID")).toMatchObject({ path: "/", secure: true, expiry: in1y, value: "MELO-SENTINEL-SAPISID" });
    expect(Date.now() - r.t0).toBeLessThan(4000);
    expect(r.child.exitCode).toBe(0);
    expect(groupLeft(r.child.pid!)).toBe(false);
  });

  it("a session without LOGIN_INFO is taken after 5 s", async () => {
    const r = run([{ at: 200, cookies: [SAPISID] }]);
    const out = await r.result;
    const took = Date.now() - r.t0;
    expect(out.kind).toBe("session");
    expect(took).toBeGreaterThanOrEqual(5000);
    expect(took).toBeLessThan(8000);
    expect(r.child.exitCode).toBe(0);
  }, 15000);

  it("the YouTube Music page triggers an immediate read", async () => {
    const r = run([
      { at: 300, cookies: [SAPISID, LOGIN_INFO] },
      { at: 400, target: { url: "https://music.youtube.com/" } },
    ], { pollMs: 60000 });
    const out = await r.result;
    expect(out.kind).toBe("session");
    expect(Date.now() - r.t0).toBeLessThan(1400);
  });

  it("another page's navigation reads nothing early", async () => {
    const r = run([
      { at: 300, cookies: [SAPISID, LOGIN_INFO] },
      { at: 400, target: { url: "https://myaccount.google.com/" } },
      { at: 500, target: { url: "https://music.youtube.com.evil.test/" } },
    ], { pollMs: 60000, deadline: Date.now() + 1500 });
    expect(await r.result).toEqual({ kind: "timeout" });
  });

  it("closing the window before signing in is a cancel", async () => {
    const r = run([{ at: 300, closePages: true }]);
    expect(await r.result).toEqual({ kind: "closed" });
    expect(gone(r.child)).toBe(true);
    expect(groupLeft(r.child.pid!)).toBe(false);
  });

  it("the browser exiting on its own before signing in is a cancel", async () => {
    const r = run([{ at: 300, exit: 0 }]);
    expect(await r.result).toEqual({ kind: "closed" });
  });

  it("the browser exiting with an error is reported with its code", async () => {
    const r = run([{ at: 300, exit: 3 }]);
    expect(await r.result).toEqual({ kind: "crashed", code: 3 });
  });

  it("a browser killed by a signal is reported with the signal", async () => {
    const r = run([]);
    setTimeout(() => process.kill(r.child.pid!, "SIGSEGV"), 300);
    expect(await r.result).toEqual({ kind: "crashed", code: "SIGSEGV" });
  });

  it("a browser that never answers is a failed start", async () => {
    const r = run([{ silent: true }], { startMs: 300 });
    const out = await r.result;
    expect(out).toEqual({ kind: "start-failed", detail: "no answer in 0.3 seconds" });
    expect(gone(r.child)).toBe(true);
    expect(groupLeft(r.child.pid!)).toBe(false);
  }, 15000);

  it("a browser that is not there or cannot run is a failed start", async () => {
    expect(await run([], {}, [join(scratch, "no-such-browser")]).result).toEqual({ kind: "start-failed", detail: "not found" });
    const notExec = join(scratch, "not-executable");
    writeFileSync(notExec, "#!/bin/sh\n");
    chmodSync(notExec, 0o644);
    expect(await run([], {}, [notExec]).result).toEqual({ kind: "start-failed", detail: "not allowed to run" });
  });

  it("Cancel ends the browser and stores nothing", async () => {
    const r = run([{ at: 200, cookies: [SAPISID] }], { settleMs: 60000 });
    setTimeout(() => r.ac.abort(), 600);
    expect(await r.result).toEqual({ kind: "cancelled" });
    expect(r.child.exitCode).toBe(0);
    expect(groupLeft(r.child.pid!)).toBe(false);
  });

  it("a Cancel before the watch starts ends the browser", async () => {
    const ac = new AbortController();
    ac.abort();
    const r = run([], { signal: ac.signal });
    expect(await r.result).toEqual({ kind: "cancelled" });
    expect(gone(r.child)).toBe(true);
  });

  it("the deadline ends the browser", async () => {
    const r = run([], { deadline: Date.now() + 800 });
    expect(await r.result).toEqual({ kind: "timeout" });
    expect(Date.now() - r.t0).toBeGreaterThanOrEqual(700);
    expect(r.child.exitCode).toBe(0);
  });

  it("a session seen when the deadline hits is taken", async () => {
    const r = run([{ at: 200, cookies: [SAPISID] }], { deadline: Date.now() + 1000, settleMs: 10000 });
    const out = await r.result;
    expect(out.kind).toBe("session");
    expect(Date.now() - r.t0).toBeLessThan(3000);
  });

  it("a cookie on notyoutube.com is no session", async () => {
    const r = run([{ at: 200, cookies: [cdp(".notyoutube.com", "SAPISID"), cdp("notyoutube.com", "LOGIN_INFO")] }],
      { deadline: Date.now() + 1200, settleMs: 300 });
    expect(await r.result).toEqual({ kind: "timeout" });
  });

  it("a Google sign-in without the YouTube redirect is not a session", async () => {
    const r = run([{ at: 200, cookies: [cdp(".google.com", "SAPISID"), cdp(".google.com", "__Secure-3PAPISID"), LOGIN_INFO] }],
      { deadline: Date.now() + 1200, settleMs: 300 });
    expect(await r.result).toEqual({ kind: "timeout" });
  });

  it("the session is read once more after it settles", async () => {
    const r = run([{ at: 0, cookies: [SAPISID] }, { at: 400, cookies: [SAPISID, cdp(".youtube.com", "LATE")] }],
      { pollMs: 60000, settleMs: 900 });
    const out = await r.result;
    expect(out.kind).toBe("session");
    if (out.kind === "session") expect(out.cookies.map((c) => c.name).sort()).toEqual(["LATE", "SAPISID"]);
  });

  it("a read without the session after one with it keeps the session", async () => {
    const r = run([{ at: 0, cookies: [SAPISID] }, { at: 400, cookies: [] }], { settleMs: 900 });
    const out = await r.result;
    expect(out.kind).toBe("session");
    if (out.kind === "session") expect(out.cookies.map((c) => c.name)).toEqual(["SAPISID"]);
  });

  it("the pipe closing before the browser answers is a failed start", async () => {
    const r = run([{ silent: true }, { at: 300, closePipe: true }], { startMs: 20000 });
    expect(await r.result).toEqual({ kind: "start-failed", detail: "the pipe closed" });
    expect(Date.now() - r.t0).toBeLessThan(10000);
    expect(groupLeft(r.child.pid!)).toBe(false);
  }, 15000);

  it("the pipe closing after the start is a crash", async () => {
    const r = run([{ at: 300, closePipe: true }]);
    expect(await r.result).toEqual({ kind: "crashed", code: "pipe closed" });
    expect(Date.now() - r.t0).toBeLessThan(10000);
    expect(groupLeft(r.child.pid!)).toBe(false);
  }, 15000);

  it("a browser that exited before the watch began is seen", async () => {
    const r = run([{ at: 0, exit: 4 }], {}, undefined, 600);
    expect(await r.result).toEqual({ kind: "crashed", code: 4 });
  });

  it("closing the window once the session is there still takes it", async () => {
    const r = run([{ at: 200, cookies: [SAPISID] }, { at: 500, closePages: true }], { settleMs: 60000 });
    const out = await r.result;
    expect(out.kind).toBe("session");
    expect(Date.now() - r.t0).toBeLessThan(3000);
  });
});

describe("the CDP pipe", () => {
  it("a browser's error text never reaches the caller", async () => {
    const toBrowser = new PassThrough(), fromBrowser = new PassThrough();
    const pipe = new CdpPipe(toBrowser, fromBrowser);
    toBrowser.on("data", (d) => {
      const msg = JSON.parse(String(d).split("\0")[0]!);
      fromBrowser.write(JSON.stringify({ id: msg.id, error: { code: -32000, message: "MELO-SENTINEL-browser-text" } }) + "\0");
    });
    const e = await pipe.call("Storage.getCookies").catch((x: Error) => x);
    errors.push(String(e));
    expect(String(e)).toBe("Error: cdp Storage.getCookies failed");
    pipe.dispose();
  });

  it("an unanswered call times out, and events reach their listener across chunks", async () => {
    const toBrowser = new PassThrough(), fromBrowser = new PassThrough();
    const pipe = new CdpPipe(toBrowser, fromBrowser);
    const e = await pipe.call("Browser.getVersion", {}, 100).catch((x: Error) => x);
    expect(String(e)).toBe("Error: cdp Browser.getVersion timed out");
    const seen: any[] = [];
    pipe.on("Target.targetDestroyed", (p) => seen.push(p));
    const b = Buffer.from(JSON.stringify({ method: "Target.targetDestroyed", params: { targetId: "é" } }) + "\0");
    const k = b.indexOf(0xc3) + 1;
    fromBrowser.write(b.subarray(0, k));
    fromBrowser.write(b.subarray(k));
    await new Promise((r) => setTimeout(r, 20));
    expect(seen).toEqual([{ targetId: "é" }]);
    pipe.dispose();
  });

  it("a call fails once the browser's end of the pipe closes", async () => {
    const toBrowser = new PassThrough(), fromBrowser = new PassThrough();
    const pipe = new CdpPipe(toBrowser, fromBrowser);
    const p = pipe.call("Storage.getCookies", {}, 10000);
    fromBrowser.end();
    expect(String(await p.catch((x: Error) => x))).toBe("Error: cdp Storage.getCookies failed");
  });
});

describe.skipIf(!linux)("cookie values", () => {
  it("no cookie value appears in any error or log line", () => {
    const leaks = [...said, ...errors].filter((l) => l.includes("MELO-SENTINEL"));
    expect(leaks).toEqual([]);
  });
});
