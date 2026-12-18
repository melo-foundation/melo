import { spawn, type ChildProcess } from "child_process";
import { createInterface } from "readline";
import { AUDIO } from "./folder";
import { extname } from "path";

export interface SmbLogin { server: string; share: string; user: string; password: string; domain: string }
export interface SmbHelper { origin: string; base: string; stop(): void }
export type SpawnSmb = (bin: string) => ChildProcess;

const START_MS = 45000;

export function smbMessage(cls: string, message: string, l: SmbLogin): string {
  if (cls === "auth") return "Wrong user or password.";
  if (cls === "unreachable") return `No answer from ${l.server}.`;
  if (cls === "noshare") return `${l.server} has no share ${l.share}.`;
  return `Network share: ${message}`;
}

const defaultSpawn: SpawnSmb = (bin) => spawn(bin, [], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });

export function startSmb(bin: string, l: SmbLogin, spawnFn: SpawnSmb = defaultSpawn, ended?: () => void): Promise<SmbHelper> {
  const slash = l.user.indexOf("\\");
  const user = slash >= 0 ? l.user.slice(slash + 1) : l.user;
  const domain = slash >= 0 ? l.user.slice(0, slash) : l.domain;
  return new Promise((resolve, reject) => {
    let p: ChildProcess;
    try { p = spawnFn(bin); } catch (e) { reject(new Error(`Network share: ${String(e)}`)); return; }
    let done = false, stopped = false;
    const stop = () => { stopped = true; p.stdin?.end(); p.kill(); };
    const settle = (f: () => void) => { if (!done) { done = true; clearTimeout(timer); f(); } };
    const timer = setTimeout(() => settle(() => { stop(); reject(new Error(smbMessage("unreachable", "", l))); }), START_MS);
    p.on("error", (e) => settle(() => reject(new Error(`Network share: ${e.message}`))));
    p.on("exit", (code) => {
      if (done) { if (!stopped) ended?.(); return; }
      settle(() => reject(new Error(`Network share: melo-smb stopped (${code})`)));
    });
    p.stdin?.on("error", () => {});
    p.stdin?.write([l.server, l.share, user, l.password.replace(/[\r\n]/g, ""), domain].join("\n") + "\n");
    createInterface({ input: p.stdout! }).once("line", (line) => {
      const ready = /^ready (\d+) ([0-9a-f]+)$/.exec(line.trim());
      if (ready) {
        const origin = `http://127.0.0.1:${ready[1]}`;
        settle(() => resolve({ origin, base: `${origin}/${ready[2]}`, stop }));
        return;
      }
      const err = /^error (\S+) ?(.*)$/.exec(line.trim());
      settle(() => { stop(); reject(new Error(smbMessage(err?.[1] ?? "other", err?.[2] ?? line, l))); });
    });
  });
}

const encodePath = (p: string) => p.split("/").filter(Boolean).map(encodeURIComponent).join("/");

export function smbTree(helper: () => Promise<SmbHelper>, rest: string, l: SmbLogin, fetchFn: typeof fetch = fetch) {
  const inShare = (rel: string) => [rest, rel].filter(Boolean).join("/");
  async function list(dir: string): Promise<{ name: string; dir: boolean; size: number; mtime: number }[]> {
    const h = await helper();
    const r = await fetchFn(`${h.base}/ls/${encodePath(dir)}`);
    const body = await r.text();
    if (!r.ok) {
      const sp = body.indexOf(" ");
      throw new Error(smbMessage(body.slice(0, sp), body.slice(sp + 1).trim(), l));
    }
    return JSON.parse(body);
  }
  return {
    async files() {
      const out: { rel: string; size: number; mtime: number }[] = [];
      const walk = async (rel: string) => {
        for (const e of await list(inShare(rel))) {
          const child = rel ? `${rel}/${e.name}` : e.name;
          if (e.dir) await walk(child);
          else if (AUDIO.has(extname(e.name).toLowerCase())) out.push({ rel: child, size: e.size, mtime: e.mtime });
        }
      };
      await walk("");
      return out.sort((a, b) => a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0);
    },
    async locate(rel: string) { return `${(await helper()).base}/f/${encodePath(inShare(rel))}`; },
  };
}
