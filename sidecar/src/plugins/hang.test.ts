import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import { rmSync, writeFileSync, mkdirSync, readFileSync, existsSync } from "fs";
import { join, resolve } from "path";
import { execSync } from "child_process";
import { initPlugins, listPlugins, pluginSearch, restartPlugin, _resetForTests, _pidForTests, _hangTimingForTests } from "./manager";
import { tempDir } from "../test-temp";

const HOST = resolve(__dirname, "../../dist/melo-plugin-host.mjs");
let root: string;
beforeAll(() => { execSync("npm run build", { cwd: resolve(__dirname, "../..") }); }, 120000);
beforeEach(() => { root = tempDir("melo-hang-"); mkdirSync(join(root, "plugins"), { recursive: true }); });
afterEach(async () => { _hangTimingForTests(); await _resetForTests(); rmSync(root, { recursive: true, force: true }); });

const until = (pred: () => boolean, ms = 8000) => new Promise<void>((res, rej) => {
  const t0 = Date.now();
  const iv = setInterval(() => {
    if (pred()) { clearInterval(iv); res(); }
    else if (Date.now() - t0 > ms) { clearInterval(iv); rej(new Error("timeout")); }
  }, 20);
});
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const state = (id: string) => listPlugins().find((p) => p.id === id)!;

function writePlugin(id: string) {
  const dir = join(root, "plugins", id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({
    id, name: id, version: "1.0.0", apiVersion: 3, capabilities: ["source"], entry: { sidecar: "main.js" },
    source: { roles: ["catalogue", "stream"], timeouts: { search: 1000 } },
  }));
  writeFileSync(join(dir, "main.js"), `export default function activate(melo) {
  melo.registerSource({ id: "${id}", name: "${id}",
    resolveStream: async () => ({ url: "https://93.184.216.34/a" }),
    search: async (q) => {
      if (q === "spin") { while (true) {} }
      if (q === "slow") await new Promise((r) => setTimeout(r, 1500));
      return { tracks: [{ id: "t1", title: q }] };
    } });
}\n`);
}
async function start(id: string) {
  initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                box: null, hostPath: HOST, enabled: { [id]: true }, grants: {}, onChanged: () => {} });
  await until(() => state(id).state === "running");
}
async function hang() {
  const spin = pluginSearch("h", "spin");
  await until(() => _pidForTests("h") !== undefined);
  const pid = _pidForTests("h")!;
  await expect(spin).rejects.toThrow("source/search timed out");
  await until(() => !alive(pid) && _pidForTests("h") === undefined, 3000);
}
async function cpuShare(pid: number, ms: number): Promise<number> {
  const ticks = () => { const f = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1].split(" "); return +f[11] + +f[12]; };
  if (!existsSync(`/proc/${pid}`)) return 0;
  const a = ticks();
  await new Promise((r) => setTimeout(r, ms));
  return existsSync(`/proc/${pid}`) ? (ticks() - a) / 100 / (ms / 1000) : 0;
}

describe("a plugin that stops answering", () => {
  it("is killed after its call times out and the grace passes, and starts again on the next call", async () => {
    _hangTimingForTests({ graceMs: 500 });
    writePlugin("h");
    await start("h");
    const pid = _pidForTests("h")!;
    await expect(pluginSearch("h", "spin")).rejects.toThrow("source/search timed out");
    await until(() => !alive(pid), 3000);
    expect(state("h").state).toBe("running");
    const r = await pluginSearch("h", "again");
    expect(r.tracks[0].title).toBe("again");
    expect(_pidForTests("h")).not.toBe(pid);
  });

  it("fails the other calls still out with the timeout error", async () => {
    _hangTimingForTests({ graceMs: 500 });
    writePlugin("h");
    await start("h");
    const spin = pluginSearch("h", "spin");
    const queued = pluginSearch("h", "queued");
    await expect(spin).rejects.toThrow("source/search timed out");
    await expect(queued).rejects.toThrow("source/search timed out");
  });

  it("is marked crashed after three hangs", async () => {
    _hangTimingForTests({ graceMs: 300, backoffMs: 0 });
    writePlugin("h");
    await start("h");
    for (let i = 0; i < 3; i++) await hang();
    expect(state("h").state).toBe("crashed");
    expect(state("h").error).toMatch(/stopped answering/i);
    await expect(pluginSearch("h", "x")).rejects.toThrow();
    restartPlugin("h");
    await until(() => state("h").state === "running" && _pidForTests("h") !== undefined);
    expect((await pluginSearch("h", "back")).tracks[0].title).toBe("back");
  }, 20000);

  it("waits out the backoff before starting again", async () => {
    _hangTimingForTests({ graceMs: 300, backoffMs: 1500 });
    writePlugin("h");
    await start("h");
    for (let i = 0; i < 2; i++) await hang();
    await expect(pluginSearch("h", "x")).rejects.toMatchObject({ reason: "starting" });
    await new Promise((r) => setTimeout(r, 1600));
    expect((await pluginSearch("h", "late")).tracks[0].title).toBe("late");
  }, 20000);

  it("a slow plugin that answers the ping is not killed", async () => {
    _hangTimingForTests({ graceMs: 300 });
    writePlugin("h");
    await start("h");
    const pid = _pidForTests("h")!;
    await expect(pluginSearch("h", "slow")).rejects.toThrow("source/search timed out");
    await new Promise((r) => setTimeout(r, 1000));
    expect(alive(pid)).toBe(true);
    expect(_pidForTests("h")).toBe(pid);
    expect((await pluginSearch("h", "fine")).tracks[0].title).toBe("fine");
  });

  it.runIf(process.platform === "linux")("leaves no core busy", async () => {
    writePlugin("h");
    await start("h");
    const pid = _pidForTests("h")!;
    await expect(pluginSearch("h", "spin")).rejects.toThrow("source/search timed out");
    await new Promise((r) => setTimeout(r, 4000));
    const share = await cpuShare(pid, 1000);
    console.log(`[hang] cpu share of the hung process after the timeout: ${share.toFixed(2)}`);
    expect(share).toBeLessThan(0.1);
  }, 20000);
});
