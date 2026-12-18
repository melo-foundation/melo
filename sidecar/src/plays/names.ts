import type { LibraryTrack } from "../library";
import { cleanChannelAsArtist, suggestMetadata } from "../metadata-heuristic";
import { trustedHow, type SongDescription, type SongKey, type StoredKey } from "../songs/model";

export interface NameDeps {
  libraryTrack(id: string): LibraryTrack | undefined;
  keysOf(songId: string): StoredKey[];
  originalOf?(songId: string): { title?: string; artist?: string; album?: string };
}

const text = (v: unknown): string => typeof v === "string" ? v.trim() : "";
const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const names = (v: unknown): string[] => Array.isArray(v) ? v.map(text).filter(Boolean) : [];

export function scrobbleSong(f: { track: Record<string, unknown>; copy: string; songId: string }, d: NameDeps): SongDescription {
  const t = f.track, id = text(t.id);
  const own = id ? d.libraryTrack(id) : undefined;
  const original = own?.metadata?.source === "manual" ? {} : d.originalOf?.(f.songId) ?? {};
  const tags = own?.metadata && { ...own.metadata, ...(original.title ? { cleanTitle: original.title } : {}),
                                  ...(original.artist ? { artist: original.artist } : {}), ...(original.album ? { album: original.album } : {}) };
  const title = text(t.title) || text(own?.title);
  const listed = names(t.artists).length ? names(t.artists) : names(own?.artists);
  const guess = !text(tags?.cleanTitle) || !text(tags?.artist)
    ? (listed.length ? { cleanTitle: title, artist: "" } : suggestMetadata(title, text(t.channel) || text(own?.channel)))
    : undefined;
  const uploader = cleanChannelAsArtist(text(t.channel) || text(own?.channel)).trim();
  const named = !!uploader && ` ${words(title)} `.includes(` ${words(uploader)} `);
  const artist = text(tags?.artist) || text(guess?.artist) || (!listed.length && !named ? uploader : "");
  const out: SongDescription = {
    title: text(tags?.cleanTitle) || text(guess?.cleanTitle) || title,
    artists: artist ? [artist] : listed,
    keys: vouched(d.keysOf(f.songId)),
  };
  if (text(tags?.album)) out.album = text(tags?.album);
  const duration = [t.duration, own?.duration].find((x): x is number => typeof x === "number" && Number.isFinite(x) && x > 0);
  if (duration !== undefined) out.duration = duration;
  return out;
}

function vouched(keys: StoredKey[]): SongKey[] {
  const seen = new Set<string>(), out: SongKey[] = [];
  for (const k of keys) {
    const at = `${k.kind}:${k.value}`;
    if (!trustedHow(k.how) || seen.has(at)) continue;
    seen.add(at);
    out.push({ kind: k.kind, value: k.value });
  }
  return out;
}
