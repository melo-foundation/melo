import { describe, it, expect } from "vitest";
import { spawn } from "child_process";
import { chmodSync, readdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { tempDir } from "./test-temp";

const BUNDLE = join(__dirname, "..", "dist", "melo-sidecar.mjs");

const PARENT = `
import { spawn } from "child_process";
const [bundle, init] = process.argv.slice(2);
const p = spawn(process.execPath, [bundle], { stdio: ["pipe", "pipe", "pipe"] });
p.stderr.on("data", () => {});
let buf = "";
p.stdout.on("data", (d) => {
  buf += d;
  if (!/"id":1\\b/.test(buf)) return;
  buf = "";
  process.stdout.write(p.pid + "\\n", () => setTimeout(() => {
    p.stdin.write((JSON.stringify({ jsonrpc: "2.0", id: 2, method: "settings/get" }) + "\\n").repeat(5000));
    process.kill(process.pid, "SIGKILL");
  }, 500));
});
p.stdin.write(init + "\\n");
setInterval(() => {}, 1000);
`;

const TICK_MS = 1000 / 100;

function stat(pid: number): string[] | null {
  try {
    const s = readFileSync(`/proc/${pid}/stat`, "utf8");
    return s.slice(s.lastIndexOf(")") + 2).split(" ");
  } catch { return null; }
}
const alive = (pid: number) => { const s = stat(pid); return s !== null && s[0] !== "Z"; };
const cpuMs = (pid: number) => { const s = stat(pid); return s ? (Number(s[11]) + Number(s[12])) * TICK_MS : 0; };
const childrenOf = (pid: number) => readdirSync("/proc").filter((d) => /^\d+$/.test(d)).map(Number)
  .filter((p) => Number(stat(p)?.[1]) === pid);
const settle = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

describe.runIf(process.platform === "linux")("melo going away", () => {
  it("ends the sidecar and its children within 2 s, without spinning", async () => {
    const dir = tempDir("melo-orphan-");
    const box = join(dir, "box");
    writeFileSync(box, "#!/bin/sh\nexec sleep 60\n");
    chmodSync(box, 0o755);
    const ytdlp = join(dir, "yt-dlp");
    writeFileSync(ytdlp, "#!/bin/sh\n");
    chmodSync(ytdlp, 0o755);
    const parentJs = join(dir, "parent.mjs");
    writeFileSync(parentJs, PARENT);
    const init = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {
      dataDir: tempDir("melo-test-"), musicDir: tempDir("melo-music-"), ytdlpPath: ytdlp,
      osPrefersDark: true, appVersion: "test", pluginBoxPath: box } });

    const parent = spawn(process.execPath, [parentJs, BUNDLE, init], { stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, XDG_RUNTIME_DIR: tempDir("melo-run-") } });
    const sidecar = await new Promise<number>((ok, fail) => {
      parent.stdout.on("data", (d) => ok(Number(String(d).trim())));
      parent.on("exit", () => fail(new Error("the parent ended before the sidecar answered")));
    });
    const kids = childrenOf(sidecar);
    expect(kids.length).toBeGreaterThan(0);
    await new Promise((ok) => parent.on("exit", ok));

    const died = Date.now(), cpu0 = cpuMs(sidecar);
    let cpu = 0;
    while (Date.now() - died < 5000 && (alive(sidecar) || kids.some(alive))) {
      if (alive(sidecar)) cpu = cpuMs(sidecar) - cpu0;
      await settle(50);
    }
    const took = Date.now() - died;
    const left = [sidecar, ...kids].filter(alive);
    for (const p of left) { try { process.kill(p, "SIGKILL"); } catch { } }
    expect(cpu).toBeLessThan(2500);
    expect(left).toEqual([]);
    expect(took).toBeLessThan(2000);
  }, 30000);
});
