import { parseYoutubeId, type LibraryTrack } from "../library";
import { copiesOf, type CopyTrack } from "./copies";
import { songLink, type SongCallDeps } from "./play";
import { songVideoLink, type PictureDeps } from "./pictures";
import { AUDIO_EXT } from "../sources/web-page";

const YOUTUBE = "youtube";

export interface LinkedRow {
  source: string; id: string; title: string; artists: string[]; duration: number; pageUrl?: string; privateLink?: boolean; album?: string;
}

export interface ReadLinkDeps {
  youtubeRow(id: string): Promise<{ title?: string; artists?: string[]; channel?: string; duration?: number; album?: string } | null>;
  catalogues(): string[];
  searchCatalogue(sourceId: string, query: string): Promise<unknown[]>;
  audioLink?(url: string): Promise<LinkedRow | null>;
  log(line: string): void;
}

export type AddError = "notALink" | "unavailable" | "already" | "refused";

const str = (v: unknown) => typeof v === "string" ? v.trim() : "";
const num = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;

function pageOf(raw: string): { host: string; path: string } | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return { host: u.hostname.toLowerCase().replace(/^(www|m)\./, ""), path: u.pathname.replace(/\/+$/, "") };
  } catch { return null; }
}
const siteOf = (host: string) => host.split(".").slice(-2).join(".");

export async function readLink(raw: unknown, deps: ReadLinkDeps, sources?: string[]): Promise<LinkedRow | { error: AddError }> {
  const s = str(raw);
  if (!s || /\s/.test(s)) return { error: "notALink" };
  const yt = parseYoutubeId(s);
  if (yt) {
    let row: Awaited<ReturnType<ReadLinkDeps["youtubeRow"]>> = null;
    try { row = await deps.youtubeRow(yt); }
    catch (e: any) { deps.log(`[add] youtube:${yt}: ${String(e?.message ?? e).split("\n")[0]}`); }
    const title = str(row?.title);
    if (!row || !title) return { error: "unavailable" };
    const artists = (row.artists ?? []).filter((a) => !!str(a));
    return { source: YOUTUBE, id: yt, title, artists: artists.length ? artists : str(row.channel) ? [str(row.channel)] : [],
             duration: num(row.duration), ...(str(row.album) ? { album: str(row.album) } : {}) };
  }
  const page = pageOf(/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`);
  if (!page || !page.path) return { error: "notALink" };
  const audio = async () => {
    if (!deps.audioLink || !/^https?:\/\//i.test(s)) return null;
    try { return await deps.audioLink(s); }
    catch (e: any) { deps.log(`[add] web: ${String(e?.message ?? e).split("\n")[0]}`); return null; }
  };
  if (AUDIO_EXT.test(page.path)) {
    const r = await audio();
    if (r) return r;
  }
  const asked = (sources ?? deps.catalogues()).filter((x) => x !== YOUTUBE && deps.catalogues().includes(x));
  const answers = await Promise.all(asked.map(async (source) => {
    try { return { source, rows: await deps.searchCatalogue(source, s) }; }
    catch (e: any) { deps.log(`[add] ${source}: ${String(e?.message ?? e).split("\n")[0]}`); return { source, rows: [] as unknown[] }; }
  }));
  const rowOf = (source: string, raw: unknown): LinkedRow | null => {
    const r = raw !== null && typeof raw === "object" ? raw as Record<string, unknown> : {};
    const id = str(r.id), title = str(r.title);
    if (!id || !title) return null;
    const artists = Array.isArray(r.artists) ? r.artists.filter((a): a is string => !!str(a)) : [];
    const pageUrl = typeof r.pageUrl === "string" && /^https:\/\//i.test(r.pageUrl) ? r.pageUrl : undefined;
    return { source, id, title, artists: artists.length ? artists : str(r.channel) ? [str(r.channel)] : [], duration: num(r.duration),
             ...(pageUrl ? { pageUrl } : {}), ...(pageUrl && r.privateLink === true ? { privateLink: true } : {}),
             ...(str(r.album) ? { album: str(r.album) } : {}) };
  };
  const same = (u: string | undefined) => { const p = u ? pageOf(u) : null; return !!p && p.host === page.host && p.path === page.path; };
  for (const a of answers) for (const raw of a.rows) {
    const r = rowOf(a.source, raw);
    if (r && same(r.pageUrl)) return r;
  }
  for (const a of answers) {
    const rows = a.rows.map((x) => rowOf(a.source, x)).filter((x): x is LinkedRow => !!x);
    const p = rows.length === 1 && rows[0].pageUrl ? pageOf(rows[0].pageUrl) : null;
    if (p && siteOf(p.host) === siteOf(page.host)) return rows[0];
  }
  if (!AUDIO_EXT.test(page.path)) {
    const r = await audio();
    if (r) return r;
  }
  return { error: "notALink" };
}

const failed = (error: AddError) => ({ ok: false as const, error });

export async function songAddCopy(track: CopyTrack, raw: unknown, deps: SongCallDeps & ReadLinkDeps)
  : Promise<{ ok: true; key: string } | { ok: false; error: AddError }> {
  const r = await readLink(raw, deps);
  if ("error" in r) return failed(r.error);
  const key = `${r.source}:${r.id}`;
  if (copiesOf(track, deps.lib).some((c) => c.key === key)) return failed("already");
  if (!songLink(track, r, deps).ok) return failed("refused");
  deps.log(`[add] ${track.id}: ${key} added as a copy`);
  return { ok: true, key };
}

export function songAddFile(track: CopyTrack, t: LibraryTrack | undefined, deps: SongCallDeps)
  : { ok: true; key: string } | { ok: false; error: AddError } {
  if (!t) return failed("notALink");
  const ok = songLink(track, { source: "downloaded", id: t.id, title: t.title, artists: [], duration: t.duration || 0 }, deps).ok;
  if (!ok) return failed("refused");
  deps.log(`[add] ${track.id}: downloaded:${t.id} added as a copy`);
  return { ok: true, key: `downloaded:${t.id}` };
}

export async function songAddVideo(track: CopyTrack, raw: unknown, deps: PictureDeps & ReadLinkDeps)
  : Promise<{ ok: true; key: string } | { ok: false; error: AddError }> {
  const r = await readLink(raw, deps, deps.lib.videoSources());
  if ("error" in r) return failed(r.error);
  const songId = deps.lib.songOf(track);
  if (copiesOf(track, deps.lib).some((c) => c.key === `${r.source}:${r.id}`)
      || deps.store.videoLinks(songId).some((l) => l.source === r.source && l.id === r.id)) return failed("already");
  if (!songVideoLink(track, { source: r.source, id: r.id, title: r.title, duration: r.duration, page: r.pageUrl }, deps).ok) return failed("refused");
  return { ok: true, key: `link:${r.source}:${r.id}` };
}
