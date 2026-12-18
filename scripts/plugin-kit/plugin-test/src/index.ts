// melo's plugin test kit, melo-kit.mjs in a new plugin's melo-kit/: loads a plugin with melo's own manifest validator,
// runs it in melo's plugin host with the network allowlist, and checks each role's answers against melo's limits. A
// failure names the field and the limit. `node melo-kit.mjs pack <dir>` writes the folder's .meloplugin.
import { spawn, type ChildProcess } from "child_process";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { createInterface } from "readline";
import { fileURLToPath } from "url";
import { loadPluginDir, type PluginManifest } from "../../../../sidecar/src/plugins/manifest";
import { serveChannel } from "../../../../sidecar/src/plugins/net-proxy";
import { MAX_ROWS, normalizeDescription, normalizeIdentity } from "../../../../sidecar/src/songs/model";
import { serverReach } from "../../../../sidecar/src/plugins/hosts";

import { pack } from "./pack";
export { pack };

const HOST = join(dirname(fileURLToPath(import.meta.url)), "melo-plugin-host.mjs");

export interface Running {
  manifest: PluginManifest;
  sources: Array<{ id: string; name: string; checks?: boolean }>;
  /** one source call, as melo makes it: `search`, `resolveStream`, `check`, … */
  call(method: string, params?: Record<string, unknown>): Promise<any>;
  stop(): void;
}

/** The manifest as melo reads it; throws melo's own error. */
export function loadPlugin(dir: string): PluginManifest {
  const loaded = loadPluginDir(dir);
  if (loaded.error || !loaded.manifest) throw new Error(loaded.error ?? "manifest.json missing");
  return loaded.manifest;
}

/** Starts the plugin as melo does, with these settings values. */
export async function startPlugin(dir: string, o: { settings?: Record<string, unknown>; timeoutMs?: number } = {}): Promise<Running> {
  const manifest = loadPlugin(dir);
  const data = mkdtempSync(join(tmpdir(), "melo-plugin-test-"));
  const grants = { ui: false, rawNetwork: manifest.permissions?.rawNetwork === true, intercept: [], browserStorage: [],
                   storageSeen: [], scrobbling: manifest.permissions?.scrobbling === true };
  const p: ChildProcess = spawn(process.execPath, [HOST, dir, data, JSON.stringify(grants)],
                                { stdio: ["pipe", "pipe", "inherit", grants.rawNetwork ? "ignore" : process.platform === "win32" ? "overlapped" : "pipe"] });
  const close = grants.rawNetwork ? null : serveChannel(p.stdio[3] as any, {
    // the server row's address opens to the plugin, as in melo
    network: manifest.permissions?.network ?? [],
    server: () => (manifest.permissions?.server ? serverReach(o.settings?.[manifest.permissions.server]) : null),
    onRefuse: (target, why) => process.stderr.write(`[plugin-test] network: refused ${target}: ${why}\n`),
  });
  let next = 1;
  const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  let registered: (v: any) => void = () => {};
  const ready = new Promise<any>((r, j) => { registered = r; p.on("exit", (c) => j(new Error(`the plugin exited (code ${c})`))); });
  createInterface({ input: p.stdout! }).on("line", (line) => {
    let msg: any;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.method === "registered") registered(msg.params);
    else if (msg.method === "fatal") pending.forEach((x) => x.reject(new Error(msg.params?.error)));
    else if (msg.method === "log") process.stderr.write(`[plugin] ${msg.params?.msg}\n`);
    else if (msg.id !== undefined && pending.has(msg.id)) {
      const x = pending.get(msg.id)!;
      pending.delete(msg.id);
      if (msg.error) x.reject(new Error(String(msg.error.message))); else x.resolve(msg.result);
    } else if (msg.id !== undefined && msg.method) {
      // a call the plugin makes of melo: settings writes take, the rest refuse
      const ok = msg.method === "settings/set";
      p.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, ...(ok ? { result: { ok: true } }
        : { error: { code: -32000, message: `${msg.method} is not available in melo's test kit` } }) }) + "\n");
    }
  });
  p.stdin!.write(JSON.stringify({ jsonrpc: "2.0", method: "settings", params: { values: o.settings ?? {} } }) + "\n");
  const timeout = (ms: number, what: string) => new Promise<never>((_, j) => setTimeout(() => j(new Error(`${what} timed out`)), ms).unref());
  const reg = await Promise.race([ready, timeout(o.timeoutMs ?? 10000, "activate")]);
  const stop = () => { close?.(); p.kill(); rmSync(data, { recursive: true, force: true }); };
  return {
    manifest, sources: reg.sources ?? [], stop,
    call: (method, params = {}) => {
      const id = next++;
      const sourceId = params.sourceId ?? reg.sources?.[0]?.id;
      return Promise.race([new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        p.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id, method: `source/${method}`, params: { ...params, sourceId } }) + "\n");
      }), timeout(o.timeoutMs ?? 30000, method)]);
    },
  };
}

const STR = 500, ID = 256, URL_MAX = 2048, LIST_ROWS = 500;

// melo's limits on one track row; each failure names the field
function rowFaults(r: any, at: string, stream: boolean): string[] {
  const out: string[] = [];
  if (typeof r?.id !== "string" || !r.id) out.push(`${at}.id must be a non-empty string`);
  else if (stream && r.id.length > ID) out.push(`${at}.id is over ${ID} characters`);
  if (typeof r?.title !== "string" || !r.title) out.push(`${at}.title must be a non-empty string`);
  else if (r.title.length > STR) out.push(`${at}.title is over ${STR} characters`);
  if (r?.thumbnail !== undefined && (typeof r.thumbnail !== "string" || r.thumbnail.length > URL_MAX))
    out.push(`${at}.thumbnail must be a string of up to ${URL_MAX} characters`);
  if (r?.duration !== undefined && !(typeof r.duration === "number" && r.duration >= 0)) out.push(`${at}.duration must be seconds`);
  return out;
}
// a page of tracks: `tracks` a list, each row as melo keeps it
function tracksFaults(v: any, call: string, stream: boolean, max: number): string[] {
  const tracks = v?.tracks;
  if (!Array.isArray(tracks)) return [`${call}: answer { tracks: [...] }`];
  return [...(tracks.length > max ? [`${call}: tracks has ${tracks.length} rows, over ${max}`] : []),
          ...tracks.flatMap((t: any, i: number) => rowFaults(t, `${call}: tracks[${i}]`, stream))];
}
// a playlist, artist, album or library row: a string id up to 256 characters and a title (an artist's `name`)
function cardFaults(list: unknown, at: string, title: "title" | "name" = "title"): string[] {
  if (!Array.isArray(list)) return [`${at} must be a list`];
  return list.flatMap((x: any, i: number) => {
    const out: string[] = [];
    if (typeof x?.id !== "string" || !x.id || x.id.length > ID) out.push(`${at}[${i}].id must be a string of 1 to ${ID} characters`);
    if (typeof x?.[title] !== "string" || !x[title].trim()) out.push(`${at}[${i}].${title} must be a non-empty string`);
    return out;
  });
}

const SONG = { title: "Hello", artists: ["Adele"], duration: 295, keys: [],
               copy: { source: "youtube", id: "YQHsXMglC9A", pageUrl: "https://www.youtube.com/watch?v=YQHsXMglC9A", media: "both" } };

/**
 * Every role the manifest declares, called once as melo calls it. Returns the faults; none means melo takes the
 * answers. `query` is the search a catalogue source is asked. An optional call the source did not register is skipped.
 */
export async function checkPlugin(dir: string, o: { settings?: Record<string, unknown>; query?: string } = {}): Promise<string[]> {
  const plugin = await startPlugin(dir, o);
  const faults: string[] = [];
  const roles = plugin.manifest.source?.roles ?? [];
  const sourceId = plugin.sources[0]?.id ?? "";
  const stream = roles.includes("stream");
  const tryCall = async (method: string, params: Record<string, unknown>, optional = false) => {
    try { return { ok: true, value: await plugin.call(method, params) }; }
    catch (e) {
      const why = (e as Error).message;
      // melo asks only for what the source registered
      if (!(optional && why === `${sourceId} has no ${method}`)) faults.push(`${method}: ${why}`);
      return { ok: false, value: undefined };
    }
  };
  // songs as melo reads related, station and Home rows: a row from a stream source with an id is its own copy
  const songsFaults = async (songs: unknown, at: string) => {
    if (!Array.isArray(songs)) { faults.push(`${at}: answer { songs: [...] }`); return; }
    if (songs.length > MAX_ROWS) faults.push(`${at}: ${songs.length} rows, over ${MAX_ROWS}`);
    for (const [i, s] of songs.entries()) {
      const own = stream && typeof (s as any)?.id === "string" && (s as any).id ? sourceId : null;
      if (!(await normalizeDescription(s, own))) faults.push(`${at}[${i}] is not a song melo reads`);
    }
  };
  try {
    if (!plugin.sources.length && plugin.manifest.capabilities.includes("source")) faults.push("activate: registerSource was not called");
    let firstId: string | undefined, artistId: string | undefined;
    const artistOf = (rows: any[]) => {
      for (const t of rows ?? []) for (const a of Array.isArray(t?.artists) ? t.artists : [])
        if (!artistId && typeof a?.id === "string" && a.id) artistId = a.id;
    };
    if (roles.includes("catalogue")) {
      const r = await tryCall("search", { query: o.query ?? "test" });
      if (r.ok) {
        faults.push(...tracksFaults(r.value, "search", stream, MAX_ROWS));
        firstId = r.value?.tracks?.[0]?.id;
        artistOf(r.value?.tracks);
      }
    }
    if (roles.includes("library")) {
      const r = await tryCall("list", {});
      if (r.ok) {
        faults.push(...tracksFaults(r.value, "list", stream, LIST_ROWS));
        firstId ??= r.value?.tracks?.[0]?.id;
        artistOf(r.value?.tracks);
      }
      const p = await tryCall("playlists", {}, true);
      if (p.ok) {
        faults.push(...cardFaults(p.value?.playlists, "playlists: playlists"));
        const first = p.value?.playlists?.[0]?.id;
        if (typeof first === "string" && first) {
          const one = await tryCall("playlist", { id: first }, true);
          if (one.ok) faults.push(...tracksFaults(one.value, "playlist", stream, LIST_ROWS));
        }
      }
      const b = await tryCall("browse", {}, true);
      if (b.ok) faults.push(...cardFaults(b.value?.artists, "browse: artists"));
      const l = await tryCall("libraries", {}, true);
      if (l.ok) faults.push(...cardFaults(l.value?.libraries, "libraries: libraries"));
    }
    if (stream) {
      const r = await tryCall("resolveStream", { trackId: firstId ?? "test", for: "play" });
      if (r.ok) {
        let u: URL | null = null;
        try { u = new URL(String(r.value?.url)); } catch {}
        if (!u || !["https:", "http:", "file:"].includes(u.protocol)) faults.push("resolveStream: url must be an https:// or file:// address");
        else if (u.href.length > URL_MAX) faults.push(`resolveStream: url is over ${URL_MAX} characters`);
      }
    }
    if (roles.includes("recommender")) {
      for (const method of ["related", "station"] as const) {
        const r = await tryCall(method, method === "related" ? { song: SONG } : { seed: SONG }, true);
        if (r.ok) await songsFaults(r.value?.songs, `${method}: songs`);
      }
    }
    if (roles.includes("recommender") || roles.includes("library")) {
      const r = await tryCall("home", {}, true);
      if (r.ok) {
        const shelves = r.value?.shelves;
        if (!Array.isArray(shelves)) faults.push("home: answer { shelves: [...] }");
        else for (const [i, sh] of shelves.entries()) {
          const at = `home: shelves[${i}]`;
          if (typeof sh?.title !== "string" || !sh.title.trim()) faults.push(`${at}.title must be a non-empty string`);
          const items = sh?.items;
          if (!Array.isArray(items)) { faults.push(`${at}.items must be a list`); continue; }
          if (items.length && items.every((x: any) => x?.type === "album")) faults.push(...cardFaults(items, `${at}.items`));
          else await songsFaults(items, `${at}.items`);
        }
      }
    }
    if ((roles.includes("catalogue") || roles.includes("library")) && artistId) {
      const r = await tryCall("artist", { id: artistId }, true);
      if (r.ok) {
        const sections = r.value?.sections;
        if (!Array.isArray(sections)) faults.push("artist: answer { name, sections: [...] }");
        else {
          let albumId: string | undefined;
          for (const [i, x] of sections.entries()) {
            const at = `artist: sections[${i}]`;
            if (typeof x?.title !== "string" || !x.title.trim()) faults.push(`${at}.title must be a non-empty string`);
            if (!["songs", "albums", "artists"].includes(x?.kind)) faults.push(`${at}.kind must be songs, albums or artists`);
            else if (x.kind === "songs") faults.push(...tracksFaults({ tracks: x.items }, at, stream, 100));
            else faults.push(...cardFaults(x.items, `${at}.items`, x.kind === "artists" ? "name" : "title"));
            if (x?.kind === "albums" && !albumId && typeof x.items?.[0]?.id === "string") albumId = x.items[0].id;
          }
          if (albumId) {
            const a = await tryCall("album", { id: albumId }, true);
            if (a.ok) faults.push(...tracksFaults(a.value, "album", stream, LIST_ROWS));
          }
        }
      }
    }
    if (roles.includes("matcher")) {
      const r = await tryCall("match", { song: SONG, picture: false });
      const v = r.value;
      if (r.ok && v !== null && !Array.isArray(v) && (typeof v !== "object" || ("candidates" in v && !Array.isArray(v.candidates))))
        faults.push("match: answer a row, { candidates: [...] } or null");
    }
    if (roles.includes("identifier")) {
      const r = await tryCall("identify", { song: SONG });
      if (r.ok && r.value !== null && r.value !== undefined && !normalizeIdentity(r.value))
        faults.push("identify: answer one of isrc, mbid, acoustid, title, artists or album, or null");
    }
    if (roles.includes("scrobbler")) {
      const play = { song: SONG, at: Date.now(), seconds: 200, account: "test" };
      await tryCall("played", play);
      await tryCall("playedMany", { plays: [play] }, true);
      await tryCall("liked", { song: SONG, on: true, account: "test" }, true);
    }
    if (plugin.sources.some((s) => s.checks)) {
      const r = await tryCall("check", { account: "test" });
      if (r.ok && r.value?.ok !== true) faults.push("check: answer { ok: true, account? } or throw");
    }
  } finally { plugin.stop(); }
  return faults;
}

if (process.argv[1] && /melo-kit\.mjs$/.test(process.argv[1]) && process.argv[2] === "pack") {
  try { console.log(pack(process.argv[3] ?? ".")); }
  catch (e) { console.error((e as Error).message); process.exit(1); }
}
