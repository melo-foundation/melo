import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "fs";
import { tmpdir, userInfo } from "os";
import { join } from "path";

const ROOT_PREFIX = "melo-vitest-";

function names(dir: string): string[] {
  try { return readdirSync(dir); } catch { return []; }
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e: any) { return e?.code === "EPERM"; }
}

function meloIn(dir: string): string[] {
  return names(dir).filter((n) => (n.startsWith("melo-") || n.startsWith("melo ")) && n !== "melo-heard")
    .map((n) => join(dir, n));
}

export default function setup(): () => void {
  const system = tmpdir();
  for (const n of names(system)) {
    const pid = Number(new RegExp(`^${ROOT_PREFIX}(\\d+)-`).exec(n)?.[1]);
    if (pid && pid !== process.pid && !alive(pid)) rmSync(join(system, n), { recursive: true, force: true });
  }
  const before = new Set(names(system));
  const root = mkdtempSync(join(system, `${ROOT_PREFIX}${process.pid}-`));
  const home = join(root, "home");
  const dirs = { TMPDIR: join(root, "tmp"), XDG_RUNTIME_DIR: join(root, "run"), XDG_CACHE_HOME: join(root, "cache"),
                 HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, ".config"), XDG_DATA_HOME: join(home, ".local", "share"),
                 XDG_STATE_HOME: join(home, ".local", "state"), APPDATA: join(home, "AppData", "Roaming"),
                 LOCALAPPDATA: join(home, "AppData", "Local") };
  for (const d of Object.values(dirs)) { mkdirSync(d, { mode: 0o700, recursive: true }); chmodSync(d, 0o700); }
  const env = { ...dirs, DBUS_SESSION_BUS_ADDRESS: `unix:path=${join(root, "run", "no-bus")}`,
                MELO_TEST: "1", MELO_TEST_REAL_HOME: process.env.MELO_TEST_REAL_HOME || userInfo().homedir };
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  for (const k of Object.keys(process.env)) if (/^(MOZ_|CHROME_|FIREFOX_)|^MELO_CONFIG_DIR$/.test(k)) { saved[k] = process.env[k]; delete process.env[k]; }

  return () => {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    const left = [
      ...names(dirs.TMPDIR).filter((n) => n !== "tests" && n !== "node-compile-cache").map((n) => join(dirs.TMPDIR, n)),
      ...meloIn(dirs.XDG_RUNTIME_DIR), ...meloIn(join(dirs.XDG_CACHE_HOME, "melo", "tmp")),
      ...names(system).filter((n) => !before.has(n) && n === `melo-${process.getuid ? process.getuid() : 0}`).map((n) => join(system, n)),
    ];
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    if (left.length) {
      console.error(`\nFAIL tests left ${left.length} temporary folders (use tempDir from src/test-temp.ts):\n  ${left.slice(0, 40).join("\n  ")}\n`);
      process.exitCode = 1;
    }
  };
}
