import { spawn, spawnSync } from "child_process";
import { readdirSync, statSync } from "fs";
import { join } from "path";
import type { BuiltinSource } from "../plugins/manager";
import { getEnv, envSet } from "../env";
import { pathToFileURL } from "url";
import { baseOf, browseOf, entriesOf, folderIndex, folderRows, listOf, stated, trackOf, type EntryState, type FolderOptions, type Root } from "./folder";
import { smbTree, startSmb, type SmbHelper, type SmbLogin } from "./smb";

export interface Share { server: string; share: string; rest: string; user?: string; port?: string }

export function parseShare(address: string): Share | null {
  const a = address.trim();
  const unc = /^\\\\([^\\/]+)[\\/]([^\\/]+)[\\/]?(.*)$/.exec(a);
  if (unc) return { server: unc[1], share: unc[2], rest: unc[3].replace(/\\/g, "/") };
  let u: URL;
  try { u = new URL(a); } catch { return null; }
  if (u.protocol !== "smb:" || !u.hostname) return null;
  const parts = decodeURIComponent(u.pathname).split("/").filter(Boolean);
  if (!parts.length) return null;
  return { server: u.hostname, share: parts[0], rest: parts.slice(1).join("/"),
           ...(u.username ? { user: decodeURIComponent(u.username) } : {}), ...(u.port ? { port: u.port } : {}) };
}

export function mountedPath(s: Share, d: { gvfs: string; list: () => string[] }): string | null {
  for (const name of d.list()) {
    const m = /^smb-share:(.*)$/.exec(name);
    if (!m) continue;
    const kv = Object.fromEntries(m[1].split(",").map((p) => p.split("=") as [string, string]));
    if (kv.server?.toLowerCase() === s.server.toLowerCase() && kv.share?.toLowerCase() === s.share.toLowerCase())
      return s.rest ? `${d.gvfs}/${name}/${s.rest}` : `${d.gvfs}/${name}`;
  }
  return null;
}

export interface ShareDeps {
  platform: string;
  gvfs: string;
  isDir: (p: string) => boolean;
  list: () => string[];
  run: (cmd: string, args: string[], input?: string) => Promise<{ code: number; out: string }>;
  has: (cmd: string) => boolean;
  smb?: string;
}

export function systemDeps(): ShareDeps {
  const gvfs = join(process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid?.() ?? 0}`, "gvfs");
  return {
    platform: process.platform, gvfs,
    smb: envSet() ? getEnv().smbPath ?? "" : "",
    isDir: (p) => { try { return statSync(p).isDirectory(); } catch { return false; } },
    list: () => { try { return readdirSync(gvfs); } catch { return []; } },
    has: (cmd) => spawnSync(cmd, ["--version"], { stdio: "ignore", timeout: 3000, windowsHide: true }).error === undefined,
    run: (cmd, args, input) => new Promise((resolve) => {
      const p = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"], timeout: 30000, windowsHide: true });
      let out = "";
      p.stdout.on("data", (b) => { out += b; });
      p.stderr.on("data", (b) => { out += b; });
      p.on("error", () => resolve({ code: -1, out }));
      p.on("close", (code) => resolve({ code: code ?? -1, out }));
      p.stdin.end(input ?? "");
    }),
  };
}

const str = (v: unknown) => typeof v === "string" ? v.trim() : "";

export type Where = string | { smb: SmbLogin; rest: string };

async function resolve(s: Record<string, unknown>, d: ShareDeps): Promise<Where> {
  const address = str(s.address);
  if (!address) throw new Error("Enter the share's address.");
  if (d.isDir(address)) return address;
  const share = parseShare(address);
  if (!share) throw new Error("Enter an smb:// address or a folder.");
  if (d.platform === "win32") throw new Error(`No share at ${address}.`);
  const already = mountedPath(share, d);
  if (already && d.isDir(already)) return already;
  const user = str(s.user) || share.user || "";
  const url = `smb://${share.server}/${share.share}`;
  const failed = (out: string) => {
    const why = out.split("\n").map((l) => l.replace(/^gio: .*: /, "").trim()).filter(Boolean).pop();
    return new Error(`Network share: ${why || "it did not mount"}`);
  };
  let gioFailed: Error | null = null;
  if (d.has("gio")) {
    const r = await d.run("gio", ["mount", url], `${user}\nWORKGROUP\n${str(s.password)}\n`);
    const now = mountedPath(share, d);
    if (now && d.isDir(now)) return now;
    if (r.code !== 0) gioFailed = failed(r.out);
  }
  if (d.has("busctl")) {
    const target = `smb://${user ? encodeURIComponent(user) + "@" : ""}${share.server}/${share.share}`;
    const r = await d.run("busctl", ["--user", "call", "org.kde.KIOFuse", "/org/kde/KIOFuse", "org.kde.KIOFuse.VFS",
                                     "mountUrl", "s", target]);
    const m = /^s "(.*)"\s*$/m.exec(r.out);
    if (r.code === 0 && m) return share.rest ? `${m[1]}/${share.rest}` : m[1];
  }
  if (d.smb) {
    const server = share.port ? `${share.server}:${share.port}` : share.server;
    return { smb: { server, share: share.share, user, password: str(s.password), domain: "" }, rest: share.rest };
  }
  if (gioFailed) throw gioFailed;
  throw new Error(`Open ${address} in your file manager, then try again.`);
}

export const shareSource = { resolve };

interface Helper { login: SmbLogin; bin: string; running: Promise<SmbHelper> | null; origin: string }
interface Landed { cred: string; root: Root; helper?: Helper }

export function makeShareSource(o: FolderOptions, deps: () => ShareDeps = systemDeps): BuiltinSource {
  const ix = folderIndex(o, "Network share", "share");
  const landed = new Map<string, Landed>();
  const credOf = (e: Record<string, unknown>) => JSON.stringify([str(e.address), str(e.user), str(e.password)]);
  const keyOf = (e: Record<string, unknown>) => str(e.key);

  const run = (h: Helper): Promise<SmbHelper> => {
    if (!h.running) {
      const p: Promise<SmbHelper> = startSmb(h.bin, h.login, undefined, () => {
        if (h.running === p) { h.running = null; h.origin = ""; }
      }).then((r) => { h.origin = r.origin; return r; }, (e) => { h.running = null; throw e; });
      h.running = p;
    }
    return h.running;
  };
  const stop = (l: Landed | undefined) => {
    if (!l?.helper) return;
    void l.helper.running?.then((h) => h.stop(), () => {});
    l.helper.running = null;
    l.helper.origin = "";
  };

  async function land(e: Record<string, unknown>): Promise<Root> {
    const key = keyOf(e), cred = credOf(e), had = landed.get(key);
    if (had?.cred === cred && (!had.helper || had.helper.running)) return had.root;
    const d = deps();
    const where = await resolve(e, d);
    const base = baseOf(str(e.address));
    if (typeof where === "string") {
      stop(had);
      const l = { cred, root: { key, path: where, base } };
      landed.set(key, l);
      return l.root;
    }
    let helper = had?.cred === cred ? had.helper : undefined;
    if (!helper) { stop(had); helper = { login: where.smb, bin: d.smb!, running: null, origin: "" }; }
    const h = helper;
    await run(h);
    const l = { cred, helper: h, root: { key, path: str(e.address), base, tree: smbTree(() => run(h), where.rest, where.smb) } };
    landed.set(key, l);
    return l.root;
  }

  const reached = (s: Record<string, unknown> | null) => entriesOf(s, "shares").flatMap((e) => {
    const l = landed.get(keyOf(e));
    return l && l.cred === credOf(e) ? [l.root] : [];
  });
  const forget = (s: Record<string, unknown> | null) => {
    const keep = new Set(entriesOf(s, "shares").map(keyOf));
    for (const [k, l] of [...landed]) if (!keep.has(k)) { stop(l); landed.delete(k); }
  };
  async function landAll(s: Record<string, unknown>): Promise<{ roots: Root[]; failed: EntryState[] }> {
    forget(s);
    const roots: Root[] = [], failed: EntryState[] = [];
    for (const e of entriesOf(s, "shares")) {
      try { roots.push(await land(e)); } catch (err) { failed.push({ key: keyOf(e), error: (err as Error).message }); }
    }
    return { roots, failed };
  }

  return {
    id: "share", name: "Network share", kind: "share", locality: "maybe", roles: ["stream", "catalogue", "library"],
    settings: folderRows("shares", "Shares", "Add share", [
      { key: "address", type: "text", label: "Address", placeholder: "smb://nas/music" },
      { key: "user", type: "text", label: "User" },
      { key: "password", type: "secret", label: "Password" },
    ]),
    check: async (s) => {
      const list = entriesOf(s, "shares");
      if (!list.length) throw new Error("Enter the share's address.");
      const { roots, failed } = await landAll(s);
      const order = (states: EntryState[]) => list.map((e) => states.find((x) => x.key === keyOf(e))!).filter(Boolean);
      if (!roots.length) throw Object.assign(new Error(failed[0].error), { entries: order(failed) });
      try {
        const r = await ix.check(roots);
        return { ...r, entries: order([...r.entries, ...failed]) };
      } catch (err) {
        const states = [...((err as { entries?: EntryState[] }).entries ?? []), ...failed];
        throw Object.assign(err as Error, { entries: order(states) });
      }
    },
    search: async (q, s) => ({ tracks: (await ix.search(q, reached(s))).map((x) => trackOf(x, "share")) }),
    list: async (s, l) => listOf(ix, (await landAll(s)).roots, l.continuation, "share"),
    browse: async (s, b) => browseOf(ix, (await landAll(s)).roots, b, "share"),
    resolveStream: async (id, s) => {
      const list = entriesOf(s, "shares");
      const named = ix.rootOf(id, list.map((e) => ({ key: keyOf(e), path: str(e.address), base: baseOf(str(e.address)) })));
      const root = await land(list.find((e) => keyOf(e) === named.key)!);
      const at = await ix.resolve(id, [root]);
      return { url: root.tree ? at : pathToFileURL(at).href, ...stated(ix.entry(id, [root])) };
    },
    roots: (s) => reached(s).filter((r) => !r.tree).map((r) => r.path),
    pictures: (s) => ix.pictures(reached(s)),
    origins: () => [...landed.values()].flatMap((l) => l.helper?.origin ? [l.helper.origin] : []),
    start: (s) => {
      if (!s) { ix.start(null); forget(null); return; }
      void landAll(s).then(({ roots }) => ix.start(roots), () => {});
    },
  };
}
