import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "fs";
import { spawnSync } from "child_process";
import { join, resolve, sep } from "path";
import type { SignInBrowser } from "./browsers";
import { SignInError } from "./errors";
import {
  PREFIX, allSignInRoots, endLeftover, makeSignInDir, processStart, recordBrowserStart, removeSignInDir, shortTmp, signInRoot,
  sweepSignInDirs, windowsStarts, writeOwner,
} from "./profile-dir";
import { ownTmpDirs, privateTmp, shutdownYtdlp } from "../ytdlp-proc";
import { browserEnv } from "./launch";

const linux = process.platform === "linux";
const scratch = linux ? mkdtempSync("/tmp/msd-") : "";
const ENV_KEYS = ["XDG_RUNTIME_DIR", "MELO_CONFIG_DIR", "XDG_CACHE_HOME", "HOME"] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
let n = 0, run = "";

const native: SignInBrowser = { id: "chromium", label: "Chromium", family: "chromium", packaging: "native", argv: ["/usr/bin/chromium"] };
const flatpak: SignInBrowser = {
  id: "chromium", label: "Chromium", family: "chromium", packaging: "flatpak",
  argv: ["/usr/bin/flatpak", "run", "org.chromium.Chromium"], appId: "org.chromium.Chromium",
};

function sealed(): void {
  const inside = resolve(scratch) + sep;
  for (const k of ENV_KEYS) {
    const v = process.env[k];
    if (v !== undefined && !resolve(v).startsWith(inside)) throw new Error(`${k} outside the scratch folder`);
  }
}

const mode = (p: string): number => statSync(p).mode & 0o777;

function fakeProc(pids: Record<number, string | null>): string {
  const proc = join(scratch, `proc-${n}`);
  for (const [pid, start] of Object.entries(pids)) {
    mkdirSync(join(proc, pid), { recursive: true });
    if (start !== null)
      writeFileSync(join(proc, pid, "stat"),
        `${pid} (Web Content) S) S 1 ${pid} ${pid} 0 -1 4194560 100 0 0 0 1 2 0 0 20 0 9 0 ${start} 1000 50 0\n`);
  }
  return proc;
}

beforeEach(() => {
  n++;
  run = join(scratch, `run-${n}`);
  mkdirSync(run, { mode: 0o700 });
  chmodSync(run, 0o700);
  process.env.XDG_RUNTIME_DIR = run;
  process.env.MELO_CONFIG_DIR = join(scratch, `config-${n}`);
  process.env.XDG_CACHE_HOME = join(scratch, "cache");
  process.env.HOME = join(scratch, "home");
  sealed();
});

afterAll(() => {
  for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(scratch, { recursive: true, force: true });
});

describe.skipIf(!linux)("the sign-in folder", () => {
  it("the folder is 0700 and in the runtime folder", () => {
    const dir = makeSignInDir(native);
    expect(dir.startsWith(join(run, `${PREFIX}${process.pid}-`))).toBe(true);
    expect(mode(dir)).toBe(0o700);
    expect(removeSignInDir(dir)).toBe(true);
    expect(existsSync(dir)).toBe(false);
  });

  it("a Flatpak browser's folder is in its app runtime folder", () => {
    mkdirSync(join(run, "app", "org.chromium.Chromium"), { recursive: true, mode: 0o700 });
    expect(signInRoot(flatpak)).toBe(join(run, "app", "org.chromium.Chromium"));
    const dir = makeSignInDir(flatpak);
    expect(dir.startsWith(join(run, "app", "org.chromium.Chromium", `${PREFIX}${process.pid}-`))).toBe(true);
    expect(signInRoot(flatpak)).not.toBe(run);
    removeSignInDir(dir);
  });

  it("a Flatpak app folder that does not exist yet is made 0700", () => {
    const app = join(run, "app", "org.chromium.Chromium");
    expect(existsSync(app)).toBe(false);
    expect(signInRoot(flatpak)).toBe(app);
    expect(mode(app)).toBe(0o700);
  });

  it("a Flatpak id that names another folder is refused", () => {
    expect(() => signInRoot({ ...flatpak, appId: ".." })).toThrow(SignInError);
    expect(() => signInRoot({ ...flatpak, appId: "a/../../x" })).toThrow(SignInError);
  });

  it("a runtime folder that others can read is refused", () => {
    chmodSync(run, 0o755);
    let err: unknown;
    try { makeSignInDir(native); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(SignInError);
    expect((err as SignInError).code).toBe("folder");
  });

  it("no runtime folder falls back to /tmp/melo-<uid>", () => {
    delete process.env.XDG_RUNTIME_DIR;
    const base = join(scratch, `tmp-${n}`);
    mkdirSync(base);
    const root = signInRoot(native, process.env, "linux", base);
    expect(root).toBe(shortTmp(base));
    expect(root).toBe(join(base, `melo-${process.getuid!()}`));
    expect(mode(root)).toBe(0o700);
    const dir = makeSignInDir(native, process.env, "linux", base);
    expect(dir.startsWith(join(root, PREFIX))).toBe(true);
    removeSignInDir(dir);
  });

  it("the short folder is under /tmp, not TMPDIR, as melo's other /tmp folder is", () => {
    const keep = process.env.TMPDIR;
    process.env.TMPDIR = join(scratch, "t".repeat(120));
    try {
      expect(shortTmp()).toBe(`/tmp/melo-${process.getuid!()}`);
      expect(ownTmpDirs()).toContain(shortTmp());
    } finally { if (keep === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = keep; }
  });

  describe("a short folder that is not melo's own", () => {
    let base = "";
    const own = (): string => join(process.env.MELO_CONFIG_DIR!, "tmp");
    beforeEach(() => {
      delete process.env.XDG_RUNTIME_DIR;
      process.env.MELO_CONFIG_DIR = join(scratch, `c${n}`);
      sealed();
      base = join(scratch, `tmp-${n}`);
      mkdirSync(base);
    });
    const hostile: [string, () => void][] = [
      ["a link", () => { const t = join(scratch, `elsewhere-${n}`); mkdirSync(t, { mode: 0o700 }); symlinkSync(t, shortTmp(base)); }],
      ["a link to nothing", () => symlinkSync(join(scratch, `missing-${n}`), shortTmp(base))],
      ["a 0755 folder", () => { mkdirSync(shortTmp(base)); chmodSync(shortTmp(base), 0o755); }],
      ["a file", () => writeFileSync(shortTmp(base), "")],
    ];
    for (const [what, make] of hostile) {
      it(`${what} is refused for melo's temp folder`, () => {
        make();
        const root = signInRoot(native, process.env, "linux", base);
        expect(root).toBe(own());
        expect(mode(root)).toBe(0o700);
        expect(root).not.toBe(shortTmp(base));
        expect(allSignInRoots()).toContain(root);
      });

      it(`${what} with a temp folder too long for the socket is an error`, () => {
        make();
        process.env.MELO_CONFIG_DIR = join(scratch, "c".repeat(100));
        let err: unknown;
        try { signInRoot(native, process.env, "linux", base); } catch (e) { err = e; }
        expect(err).toBeInstanceOf(SignInError);
        expect((err as SignInError).code).toBe("folder");
        expect((err as SignInError).detail).toBe("no short folder");
      });
    }

    it("another user's folder is refused", () => {
      const me = process.getuid!();
      const spy = vi.spyOn(process as { getuid(): number }, "getuid").mockReturnValue(me + 1);
      try {
        mkdirSync(shortTmp(base), { mode: 0o700 });
        expect(shortTmp(base)).toBe(join(base, `melo-${me + 1}`));
        expect(() => signInRoot(native, process.env, "linux", base)).toThrow(SignInError);
      } finally { spy.mockRestore(); }
      expect(signInRoot(native, process.env, "linux", base)).toBe(shortTmp(base));
    });
  });

  it("Chromium's socket path stays under 100 bytes for a 200-byte home", () => {
    const long = join(scratch, "h".repeat(200));
    mkdirSync(long, { mode: 0o700 });
    process.env.HOME = long;
    process.env.XDG_CACHE_HOME = join(long, ".cache");
    process.env.MELO_CONFIG_DIR = join(long, "config");
    for (const r of [undefined, join(long, "run")]) {
      if (r) { mkdirSync(r, { mode: 0o700 }); process.env.XDG_RUNTIME_DIR = r; } else delete process.env.XDG_RUNTIME_DIR;
      sealed();
      const base = mkdtempSync("/tmp/m");
      try {
        const dir = makeSignInDir(native, process.env, "linux", base);
        const env = browserEnv(native, dir, { HOME: long }, long);
        const socket = join(env.TMPDIR!, ".com.microsoft.Edge.XXXXXX", "SingletonSocket");
        expect(Buffer.byteLength(socket), socket).toBeLessThan(100);
        expect(removeSignInDir(dir)).toBe(true);
      } finally { rmSync(base, { recursive: true, force: true }); }
    }
  });

  it("the owner file is 0600 and names the browser", () => {
    const dir = makeSignInDir(native);
    writeOwner(dir, { sidecarPid: process.pid, browserPid: 4242, browserStart: "777" });
    const f = join(dir, "melo-owner.json");
    expect(mode(f)).toBe(0o600);
    expect(JSON.parse(readFileSync(f, "utf-8"))).toEqual({ sidecarPid: process.pid, browserPid: 4242, browserStart: "777" });
    removeSignInDir(dir);
  });

  it("a process's start time is field 22 of its stat", () => {
    const proc = fakeProc({ 4242: "98765" });
    expect(processStart(4242, proc)).toBe("98765");
    expect(processStart(4243, proc)).toBe("");
    expect(processStart(process.pid)).toMatch(/^\d+$/);
  });

  it("quitting removes the folder", () => {
    const dir = makeSignInDir(native);
    shutdownYtdlp();
    expect(existsSync(dir)).toBe(false);
  });
});

describe.skipIf(!linux)("the sweep", () => {
  const DEAD = 2147483000, LIVE = 2147483001, BROWSER = 2147483002;

  function leftover(root: string, sidecarPid: number, owner?: object): string {
    const dir = mkdtempSync(join(root, `${PREFIX}${sidecarPid}-`));
    mkdirSync(join(dir, "Default"));
    if (owner) writeFileSync(join(dir, "melo-owner.json"), JSON.stringify(owner), { mode: 0o600 });
    return dir;
  }

  it("a dead sidecar's folder is swept and its browser ended by pid", () => {
    const dir = leftover(run, DEAD, { sidecarPid: DEAD, browserPid: BROWSER, browserStart: "555" });
    const proc = fakeProc({ [BROWSER]: "555" });
    const kill = vi.fn((pid: number) => rmSync(join(proc, String(pid)), { recursive: true }));
    expect(sweepSignInDirs([run], proc, kill)).toBe(1);
    expect(kill).toHaveBeenCalledWith(BROWSER, false);
    expect(existsSync(dir)).toBe(false);
  });

  it("a browser that has not exited yet keeps its folder for the next start", () => {
    const dir = leftover(run, DEAD, { sidecarPid: DEAD, browserPid: BROWSER, browserStart: "555" });
    const kill = vi.fn();
    expect(sweepSignInDirs([run], fakeProc({ [BROWSER]: "555" }), kill, 50)).toBe(0);
    expect(kill).toHaveBeenCalledWith(BROWSER, false);
    expect(existsSync(dir)).toBe(true);
  });

  it("a browser pid equal to the dead sidecar's is never signalled", () => {
    const dir = leftover(run, DEAD, { sidecarPid: DEAD, browserPid: DEAD, browserStart: "555" });
    const kill = vi.fn();
    expect(sweepSignInDirs([run], fakeProc({ [DEAD]: "555" }), kill)).toBe(0);
    expect(kill).not.toHaveBeenCalled();
    expect(existsSync(dir)).toBe(true);
  });

  it("a root that is a link is not swept", () => {
    const real = join(scratch, `real-${n}`);
    mkdirSync(real, { mode: 0o700 });
    const dir = leftover(real, DEAD, { sidecarPid: DEAD, browserPid: BROWSER, browserStart: "555" });
    const link = join(scratch, `link-${n}`);
    symlinkSync(real, link);
    const kill = vi.fn();
    expect(sweepSignInDirs([link], fakeProc({ [BROWSER]: "555" }), kill)).toBe(0);
    expect(kill).not.toHaveBeenCalled();
    expect(existsSync(dir)).toBe(true);
  });

  it("a root others can reach is not swept", () => {
    const dir = leftover(run, DEAD, { sidecarPid: DEAD, browserPid: BROWSER, browserStart: "555" });
    chmodSync(run, 0o755);
    const kill = vi.fn();
    expect(sweepSignInDirs([run], fakeProc({ [BROWSER]: "555" }), kill)).toBe(0);
    expect(kill).not.toHaveBeenCalled();
    expect(existsSync(dir)).toBe(true);
  });

  it("a link entry and a folder others can reach are skipped", () => {
    const target = join(scratch, `target-${n}`);
    mkdirSync(target, { mode: 0o700 });
    writeFileSync(join(target, "melo-owner.json"), JSON.stringify({ sidecarPid: DEAD, browserPid: BROWSER, browserStart: "555" }));
    const link = join(run, `${PREFIX}${DEAD}-link`);
    symlinkSync(target, link);
    const open = leftover(run, DEAD, { sidecarPid: DEAD, browserPid: BROWSER, browserStart: "555" });
    chmodSync(open, 0o750);
    const kill = vi.fn();
    expect(sweepSignInDirs([run], fakeProc({ [BROWSER]: "555" }), kill)).toBe(0);
    expect(kill).not.toHaveBeenCalled();
    expect(existsSync(link) && existsSync(target) && existsSync(open)).toBe(true);
  });

  it("the default kill ends the browser's whole group", () => {
    const out = spawnSync("sh", ["-c", "setsid sh -c 'sleep 30 & sleep 30 & wait' >/dev/null 2>&1 & echo $!"],
                          { encoding: "utf-8" }).stdout.trim();
    const leader = Number(out);
    expect(leader).toBeGreaterThan(1);
    const pgrp = (pid: string): number => {
      try { const st = readFileSync(`/proc/${pid}/stat`, "utf-8"); return Number(st.slice(st.lastIndexOf(")") + 2).split(" ")[2]); }
      catch { return 0; }
    };
    const gone = (pid: number): boolean => {
      try { const st = readFileSync(`/proc/${pid}/stat`, "utf-8"); return st.slice(st.lastIndexOf(")") + 2).startsWith("Z"); }
      catch { return true; }
    };
    try {
      let group: number[] = [];
      for (let i = 0; i < 100 && group.length < 3; i++) {
        group = readdirSync("/proc").filter((p) => /^\d+$/.test(p) && pgrp(p) === leader).map(Number);
        if (group.length < 3) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      }
      expect(group.length).toBe(3);
      const dir = leftover(run, DEAD, { sidecarPid: DEAD, browserPid: leader, browserStart: processStart(leader) });
      expect(sweepSignInDirs([run])).toBe(1);
      expect(existsSync(dir)).toBe(false);
      for (let i = 0; i < 100 && !group.every(gone); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      expect(group.every(gone)).toBe(true);
    } finally {
      try { process.kill(-leader, "SIGKILL"); } catch { }
    }
  });

  it("a browser pid reused by another program is not ended", () => {
    const dir = leftover(run, DEAD, { sidecarPid: DEAD, browserPid: BROWSER, browserStart: "555" });
    const kill = vi.fn();
    expect(sweepSignInDirs([run], fakeProc({ [BROWSER]: "556" }), kill)).toBe(1);
    expect(kill).not.toHaveBeenCalled();
    expect(existsSync(dir)).toBe(false);
  });

  it("a Windows browser pid with another creation time is not ended", () => {
    const dir = leftover(run, DEAD, { sidecarPid: DEAD, browserPid: BROWSER, browserStart: "133800000000000000" });
    const kill = vi.fn();
    const starts = windowsStarts({ [BROWSER]: "133800000000000001" });
    expect(sweepSignInDirs([run], fakeProc({}), kill, 50, starts)).toBe(1);
    expect(kill).not.toHaveBeenCalled();
    expect(existsSync(dir)).toBe(false);
  });

  it("a Windows browser pid with its creation time is ended", () => {
    const dir = leftover(run, DEAD, { sidecarPid: DEAD, browserPid: BROWSER, browserStart: "133800000000000000" });
    const kill = vi.fn();
    const starts = windowsStarts({ [BROWSER]: "133800000000000000", 4: "1" });
    expect(sweepSignInDirs([run], fakeProc({}), kill, 50, starts, "win32")).toBe(1);
    expect(kill.mock.calls).toEqual([[BROWSER, false]]);
    expect(existsSync(dir)).toBe(false);
  });

  it("a creation-time snapshot that is not a map of strings ends nothing", () => {
    for (const bad of [null, "x", [1], { [BROWSER]: 133800000000000000 }]) {
      leftover(run, DEAD, { sidecarPid: DEAD, browserPid: BROWSER, browserStart: "133800000000000000" });
      const kill = vi.fn();
      expect(sweepSignInDirs([run], fakeProc({}), kill, 50, windowsStarts(bad))).toBe(1);
      expect(kill).not.toHaveBeenCalled();
    }
  });

  it("a leftover Windows browser is ended with its tree, by pid", () => {
    const run = vi.fn(() => ({ status: 0 }));
    endLeftover(4242, false, "win32", run as any);
    expect(run).toHaveBeenCalledWith("taskkill", ["/pid", "4242", "/T"], expect.objectContaining({ windowsHide: true }));
    endLeftover(4242, true, "win32", run as any);
    expect(run).toHaveBeenLastCalledWith("taskkill", ["/pid", "4242", "/T", "/F"], expect.objectContaining({ windowsHide: true }));
  });

  function orphan(): number {
    const pid = Number(spawnSync("sh", ["-c", "sleep 30 >/dev/null 2>&1 & echo $!"], { encoding: "utf-8" }).stdout.trim());
    expect(pid).toBeGreaterThan(1);
    return pid;
  }

  it("a Windows browser that ignores the tree ending is forced, then its folder goes", () => {
    const pid = orphan();
    try {
      const dir = leftover(run, DEAD, { sidecarPid: DEAD, browserPid: pid, browserStart: "133800000000000000" });
      const kill = vi.fn((p: number, force: boolean) => { if (force) process.kill(p, "SIGKILL"); });
      expect(sweepSignInDirs([run], fakeProc({}), kill, 1000, () => "133800000000000000", "win32")).toBe(1);
      expect(kill.mock.calls).toEqual([[pid, false], [pid, true]]);
      expect(existsSync(dir)).toBe(false);
    } finally { try { process.kill(pid, "SIGKILL"); } catch { } }
  });

  it("a Windows browser still running after the forced ending keeps its folder and owner file", () => {
    const pid = orphan();
    try {
      const dir = leftover(run, DEAD, { sidecarPid: DEAD, browserPid: pid, browserStart: "133800000000000000" });
      const kill = vi.fn();
      expect(sweepSignInDirs([run], fakeProc({}), kill, 50, () => "133800000000000000", "win32")).toBe(0);
      expect(kill.mock.calls).toEqual([[pid, false], [pid, true]]);
      expect(existsSync(join(dir, "melo-owner.json"))).toBe(true);
      expect(existsSync(join(dir, "Default"))).toBe(true);
    } finally { try { process.kill(pid, "SIGKILL"); } catch { } }
  });

  it("a folder that will not go keeps its owner file", () => {
    const dir = leftover(run, DEAD, { sidecarPid: DEAD, browserPid: BROWSER, browserStart: "555" });
    const locked = join(dir, "Default", "Cache");
    mkdirSync(locked);
    writeFileSync(join(locked, "f"), "x");
    writeFileSync(join(dir, "Local State"), "{}");
    chmodSync(locked, 0o500);
    try {
      expect(sweepSignInDirs([run], fakeProc({}), vi.fn())).toBe(0);
      expect(existsSync(join(dir, "melo-owner.json"))).toBe(true);
      expect(existsSync(join(dir, "Local State"))).toBe(false);
      expect(removeSignInDir(dir)).toBe(false);
      expect(existsSync(join(dir, "melo-owner.json"))).toBe(true);
    } finally { chmodSync(locked, 0o700); }
    expect(removeSignInDir(dir)).toBe(true);
    expect(existsSync(dir)).toBe(false);
  });

  it("the owner file takes the creation time read for its own browser only", () => {
    const dir = leftover(run, DEAD, { sidecarPid: process.pid, browserPid: BROWSER, browserStart: "" });
    expect(recordBrowserStart(dir, BROWSER + 1, "9")).toBe(false);
    expect(JSON.parse(readFileSync(join(dir, "melo-owner.json"), "utf-8")).browserStart).toBe("");
    expect(recordBrowserStart(dir, BROWSER, "")).toBe(false);
    expect(recordBrowserStart(dir, BROWSER, "133800000000000000")).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, "melo-owner.json"), "utf-8"))).toEqual(
      { sidecarPid: process.pid, browserPid: BROWSER, browserStart: "133800000000000000" });
    expect(statSync(join(dir, "melo-owner.json")).mode & 0o777).toBe(0o600);
  });

  it("an owner file naming pid 1 or none ends nothing", () => {
    const a = leftover(run, DEAD, { sidecarPid: DEAD, browserPid: 1, browserStart: "1" });
    const b = leftover(run, DEAD, { sidecarPid: DEAD, browserPid: 0, browserStart: "" });
    const kill = vi.fn();
    expect(sweepSignInDirs([run], fakeProc({ 1: "1", 0: "" }), kill)).toBe(2);
    expect(kill).not.toHaveBeenCalled();
    expect(existsSync(a) || existsSync(b)).toBe(false);
  });

  it("a live sidecar's folder is kept", () => {
    const dir = leftover(run, LIVE, { sidecarPid: LIVE, browserPid: BROWSER, browserStart: "555" });
    const kill = vi.fn();
    expect(sweepSignInDirs([run], fakeProc({ [LIVE]: "1", [BROWSER]: "555" }), kill)).toBe(0);
    expect(kill).not.toHaveBeenCalled();
    expect(existsSync(dir)).toBe(true);
  });

  it("this sidecar's own folder is kept", () => {
    const dir = makeSignInDir(native);
    expect(sweepSignInDirs([run], fakeProc({}), vi.fn())).toBe(0);
    expect(existsSync(dir)).toBe(true);
    removeSignInDir(dir);
  });

  it("only melo's sign-in folders are swept", () => {
    const other = join(run, "melo-jar-1-abc");
    mkdirSync(other);
    const loose = join(run, `${PREFIX}${DEAD}-file`);
    writeFileSync(loose, "");
    expect(sweepSignInDirs([run], fakeProc({}), vi.fn())).toBe(0);
    expect(existsSync(other)).toBe(true);
    expect(existsSync(loose)).toBe(true);
  });

  it("every runtime folder a sandbox can use is swept", () => {
    for (const d of ["app/org.chromium.Chromium", "app/org.mozilla.firefox", "snap.chromium"])
      mkdirSync(join(run, d), { recursive: true, mode: 0o700 });
    const roots = allSignInRoots();
    expect(roots).toEqual(expect.arrayContaining([
      run, join(run, "app", "org.chromium.Chromium"), join(run, "app", "org.mozilla.firefox"),
      join(run, "snap.chromium"), privateTmp(), shortTmp(),
    ]));
    expect(roots).not.toContain(join(run, "app"));
  });
});
