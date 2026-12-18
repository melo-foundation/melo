import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { type ChildProcess } from "child_process";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "fs";
import { join, resolve, sep } from "path";
import { fileURLToPath } from "url";
import type { SignInBrowser } from "./browsers";
import type { Outcome } from "./chromium";
import { readFirefoxSession, watchFirefox, type FirefoxWatchOpts } from "./firefox";
import { firefoxArgs, spawnBrowser } from "./launch";
import { privateTmp } from "../ytdlp-proc";
import { tempDir } from "../test-temp";

const linux = process.platform === "linux";
const FAKE = fileURLToPath(new URL("./fixtures/fake-firefox.mjs", import.meta.url));
const scratch = tempDir("melo-firefox-test-");
const ENV_KEYS = ["HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_RUNTIME_DIR", "FAKE_FF_SCRIPT", "FAKE_ARGV_OUT"] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const started: ChildProcess[] = [];
let n = 0;

const in1y = Math.floor(Date.now() / 1000) + 365 * 86400;
const row = (host: string, name: string, extra: object = {}) => ({ host, name, value: `MELO-SENTINEL-${name}`, expiry: in1y, ...extra });
const SAPISID = row(".youtube.com", "SAPISID");
const LOGIN_INFO = row(".youtube.com", "LOGIN_INFO");

const copies = (): string[] => readdirSync(privateTmp()).filter((f) => f.startsWith(`melo-firefox-${process.pid}-`));

const groupLeft = (pid: number): boolean => {
  try { process.kill(-pid, 0); return true; } catch (e: any) { return e?.code === "EPERM"; }
};

interface Run { child: ChildProcess; dir: string; ac: AbortController; result: Promise<Outcome>; t0: number; reads: () => number }

function run(script: object[], o: Partial<FirefoxWatchOpts> = {}, argv?: string[], setup?: (dir: string) => void): Run {
  const dir = join(scratch, `profile-${++n}`);
  mkdirSync(dir, { mode: 0o700 });
  setup?.(dir);
  const scriptFile = join(scratch, `script-${n}.json`);
  writeFileSync(scriptFile, JSON.stringify(script));
  process.env.FAKE_FF_SCRIPT = scriptFile;
  const b: SignInBrowser = { id: "firefox", label: "Fake", family: "firefox", packaging: "native", argv: argv ?? [process.execPath, FAKE] };
  const child = spawnBrowser(b, dir, firefoxArgs(dir, "https://accounts.google.com/ServiceLogin"));
  started.push(child);
  let reads = 0;
  const inner = o.read ?? readFirefoxSession;
  const read = (d: string) => { reads++; return inner(d); };
  const ac = new AbortController();
  const t0 = Date.now();
  const result = watchFirefox(child, dir, { signal: ac.signal, deadline: Date.now() + 20000, pollMs: 100, settleMs: 1000, ...o, read })
    .then((out) => { if (out.kind !== "session") errors.push(JSON.stringify(out)); return out; });
  return { child, dir, ac, result, t0, reads: () => reads };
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

describe.skipIf(!linux)("watching a Firefox sign-in", () => {
  it("a Firefox session is read from the profile's own file", async () => {
    const r = run([
      { at: 200, cookies: [SAPISID, row(".google.com", "SID"), row(".example.com", "X")] },
      { at: 500, cookies: [LOGIN_INFO] },
    ], { settleMs: 10000 });
    expect(readFirefoxSession(r.dir)).toBeNull();
    const out = await r.result;
    expect(out.kind).toBe("session");
    if (out.kind !== "session") return;
    expect(out.cookies.map((c) => `${c.domain} ${c.name}`).sort()).toEqual([".youtube.com LOGIN_INFO", ".youtube.com SAPISID"]);
    expect(Date.now() - r.t0).toBeLessThan(3000);
    expect(r.child.exitCode).toBe(143);
    expect(groupLeft(r.child.pid!)).toBe(false);
  });

  it("schema 16 milliseconds read as seconds", async () => {
    const r = run([{ at: 200, cookies: [SAPISID, LOGIN_INFO] }]);
    const out = await r.result;
    expect(out.kind).toBe("session");
    if (out.kind !== "session") return;
    expect(out.cookies.find((c) => c.name === "SAPISID")).toMatchObject({ path: "/", secure: true, expiry: in1y, value: "MELO-SENTINEL-SAPISID" });
  });

  it("a session without LOGIN_INFO is taken once settling ends", async () => {
    const r = run([{ at: 200, cookies: [SAPISID] }], { settleMs: 800 });
    const out = await r.result;
    const took = Date.now() - r.t0;
    expect(out.kind).toBe("session");
    expect(took).toBeGreaterThanOrEqual(1000);
    expect(took).toBeLessThan(3000);
  });

  it("the file is read only when it changed", async () => {
    const r = run([
      { at: 200, cookies: [row(".youtube.com", "VISITOR_INFO1_LIVE")] },
      { at: 1200, cookies: [row(".youtube.com", "YSC")] },
    ], { deadline: Date.now() + 2000 });
    await new Promise((res) => setTimeout(res, 900));
    const early = r.reads();
    expect(early).toBeGreaterThanOrEqual(1);
    expect(early).toBeLessThanOrEqual(2);
    expect(await r.result).toEqual({ kind: "timeout" });
    expect(r.reads()).toBeGreaterThan(early);
    expect(r.reads()).toBeLessThanOrEqual(early + 2);
  });

  it("signing in and closing at once still signs in", async () => {
    const r = run([{ at: 300, cookies: [SAPISID, LOGIN_INFO] }, { at: 350, exit: 0 }], { pollMs: 60000 });
    const out = await r.result;
    expect(out.kind).toBe("session");
    expect(Date.now() - r.t0).toBeLessThan(2000);
  });

  it("closing before signing in is a cancel", async () => {
    const r = run([{ at: 200, cookies: [row(".youtube.com", "YSC")] }, { at: 300, exit: 0 }]);
    expect(await r.result).toEqual({ kind: "closed" });
  });

  it("a Firefox that exits at once with an error did not start", async () => {
    const r = run([{ at: 100, exit: 1 }]);
    expect(await r.result).toEqual({ kind: "start-failed", detail: "exited with code 1" });
  });

  it("a Firefox that is not there is a failed start", async () => {
    const r = run([], {}, [join(scratch, "no-such-browser")]);
    expect(await r.result).toEqual({ kind: "start-failed", detail: "not found" });
  });

  it("a container's cookies are ignored", async () => {
    const r = run([{ at: 200, cookies: [
      row(".youtube.com", "SAPISID", { originAttributes: "^userContextId=2" }),
      row(".youtube.com", "LOGIN_INFO", { originAttributes: "^userContextId=2" }),
      row(".youtube.com", "__Secure-3PAPISID", { originAttributes: "^partitionKey=%28https%2Cexample.org%29" }),
    ] }], { deadline: Date.now() + 1200 });
    expect(await r.result).toEqual({ kind: "timeout" });
  });

  it("a cookie on notyoutube.com is no session", async () => {
    const r = run([{ at: 200, cookies: [row(".notyoutube.com", "SAPISID"), row(".notyoutube.com", "LOGIN_INFO")] }],
      { deadline: Date.now() + 1200 });
    expect(await r.result).toEqual({ kind: "timeout" });
  });

  it("a Google-only SAPISID is not a session", async () => {
    const r = run([{ at: 200, cookies: [row(".google.com", "SAPISID"), row(".google.com", "__Secure-3PAPISID"),
      row("accounts.google.com", "LOGIN_INFO"), row(".youtube.com", "YSC")] }], { deadline: Date.now() + 1200 });
    expect(await r.result).toEqual({ kind: "timeout" });
  });

  it("a read without the session after one with it keeps the session", async () => {
    const r = run([{ at: 200, cookies: [SAPISID] }, { at: 500, remove: ["SAPISID"] }], { settleMs: 1000 });
    const out = await r.result;
    expect(out.kind).toBe("session");
    if (out.kind === "session") expect(out.cookies.map((c) => c.name)).toContain("SAPISID");
  });

  it("a failed read is retried", async () => {
    let fails = 2;
    const read = (d: string) => {
      if (readFirefoxSession(d) !== null && fails > 0) { fails--; throw Object.assign(new Error("busy"), { code: "ERR_SQLITE_ERROR", errcode: 5, errstr: "database is locked" }); }
      return readFirefoxSession(d);
    };
    const r = run([{ at: 200, cookies: [SAPISID, LOGIN_INFO] }], { read, deadline: Date.now() + 3000 });
    expect((await r.result).kind).toBe("session");
    expect(fails).toBe(0);
  });

  it("an unreadable file is logged once by its reason, without its text", async () => {
    const from = said.length;
    let calls = 0;
    const read = () => {
      calls++;
      if (calls <= 2) throw Object.assign(new Error("MELO-SENTINEL-locked"), { code: "ERR_SQLITE_ERROR", errcode: 5, errstr: "database is locked" });
      throw Object.assign(new Error("MELO-SENTINEL-malformed"), { code: "ERR_SQLITE_ERROR", errcode: 11, errstr: "database disk image is malformed" });
    };
    const r = run([], { read, deadline: Date.now() + 1200 });
    expect(await r.result).toEqual({ kind: "timeout" });
    expect(said.slice(from).filter((l) => l.includes("firefox cookies unreadable")).map((l) => l.trim()))
      .toEqual(["[signin] firefox cookies unreadable: 11 database disk image is malformed"]);
  });

  it("a file that is not a database is logged by its code", async () => {
    const from = said.length;
    const r = run([], { deadline: Date.now() + 1000 }, undefined, (dir) => writeFileSync(join(dir, "cookies.sqlite"), "MELO-SENTINEL-garbage".repeat(400)));
    expect(await r.result).toEqual({ kind: "timeout" });
    expect(said.slice(from).filter((l) => l.includes("firefox cookies unreadable")).map((l) => l.trim()))
      .toEqual(["[signin] firefox cookies unreadable: 26 file is not a database"]);
    expect(copies()).toEqual([]);
  });

  it("the copy folder is removed", async () => {
    const r = run([{ at: 200, cookies: [SAPISID, LOGIN_INFO] }]);
    expect((await r.result).kind).toBe("session");
    expect(r.reads()).toBeGreaterThan(0);
    expect(copies()).toEqual([]);
  });

  it("a session seen when the deadline hits is taken", async () => {
    const r = run([{ at: 200, cookies: [SAPISID] }], { deadline: Date.now() + 1000, settleMs: 10000 });
    const out = await r.result;
    expect(out.kind).toBe("session");
    expect(Date.now() - r.t0).toBeLessThan(3000);
  });

  it("exit code 143 after melo's SIGTERM is melo's ending, not a crash", async () => {
    const c = run([]);
    setTimeout(() => c.ac.abort(), 300);
    expect(await c.result).toEqual({ kind: "cancelled" });
    expect(c.child.exitCode).toBe(143);

    const d = run([], { deadline: Date.now() + 400 });
    expect(await d.result).toEqual({ kind: "timeout" });
    expect(d.child.exitCode).toBe(143);
    expect(groupLeft(d.child.pid!)).toBe(false);
  });

  it("exit code 139 before a session is a crash", async () => {
    const r = run([{ at: 300, exit: 139 }]);
    expect(await r.result).toEqual({ kind: "crashed", code: 139 });
  });

  it("a Firefox exiting with an error later is a crash with its code", async () => {
    const r = run([{ at: 600, exit: 3 }], { startMs: 300 });
    expect(await r.result).toEqual({ kind: "crashed", code: 3 });
  });

  it("a Cancel before the watch starts ends the browser", async () => {
    const ac = new AbortController();
    ac.abort();
    const r = run([], { signal: ac.signal });
    expect(await r.result).toEqual({ kind: "cancelled" });
    expect(groupLeft(r.child.pid!)).toBe(false);
  });
});

describe.skipIf(!linux)("cookie values", () => {
  it("no cookie value in errors or logs", () => {
    const leaks = [...said, ...errors].filter((l) => l.includes("MELO-SENTINEL"));
    expect(leaks).toEqual([]);
  });
});
