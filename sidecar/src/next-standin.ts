import type { NextResult, SearchResult } from "./innertube";
import { uploadQuery } from "./metadata";

export interface StandInDeps {
  next(videoId: string, account: boolean): Promise<NextResult>;
  account(): boolean;
  words(videoId: string): Promise<{ title: string; channel?: string; artist?: string } | null>;
  songSearch(query: string): Promise<SearchResult[]>;
  log(message: string): void;
}

const hasRows = (r: Pick<NextResult, "autoplay" | "suggestions">) => !!r.autoplay || r.suggestions.length > 0;
const fold = (s: string) => s.normalize("NFKC").toLowerCase();

function byQueryArtist(song: SearchResult, query: string): boolean {
  const q = fold(query);
  return song.channel.split(/\s*(?:[,&/×]|\bfeat\.?|\bx\b)\s*/i).map((c) => fold(c.trim())).some((c) => c.length > 1 && q.includes(c));
}

export function standInQuery(w: { title: string; channel?: string; artist?: string }): string {
  return w.artist ? `${w.artist} ${w.title}` : uploadQuery(w.title, w.channel ?? "");
}

export async function nextOrStandIn(videoId: string, deps: StandInDeps): Promise<NextResult> {
  const own = await deps.next(videoId, false);
  if (hasRows(own)) return own;
  if (deps.account()) {
    try {
      const a = await deps.next(videoId, true);
      if (hasRows(a)) {
        deps.log(`[suggest] ${videoId}: no rows signed out; the account's`);
        return { ...a, info: own.info ?? a.info };
      }
    } catch (e) { deps.log(`[suggest] ${videoId}: account /next: ${String((e as Error)?.message ?? e).split("\n")[0]}`); }
  }
  let words: Awaited<ReturnType<StandInDeps["words"]>> = null;
  try { words = await deps.words(videoId); } catch { }
  if (!words?.title) {
    deps.log(`[suggest] ${videoId}: no rows and no words to search by`);
    return own;
  }
  const query = standInQuery(words);
  let songs: SearchResult[] = [];
  try { songs = await deps.songSearch(query); } catch (e) {
    deps.log(`[suggest] ${videoId}: search "${query}": ${String((e as Error)?.message ?? e).split("\n")[0]}`);
  }
  const pick = songs.slice(0, 3).find((s) => s.id && s.id !== videoId && byQueryArtist(s, query));
  if (!pick) {
    deps.log(`[suggest] ${videoId}: no rows; no song for "${query}"`);
    return own;
  }
  let r: NextResult;
  try { r = await deps.next(pick.id, false); } catch (e) {
    deps.log(`[suggest] ${videoId}: stand-in ${pick.id}: ${String((e as Error)?.message ?? e).split("\n")[0]}`);
    return own;
  }
  const same = (s: SearchResult) => fold(s.title) === fold(pick.title) && byQueryArtist(s, query);
  const other = (s: SearchResult | null) => !!s && s.id !== videoId && s.id !== pick.id && !same(s);
  const suggestions = r.suggestions.filter(other);
  const autoplay = other(r.autoplay) ? r.autoplay : suggestions.shift() ?? null;
  deps.log(`[suggest] ${videoId}: no rows; seeded by ${pick.id} "${pick.title}" for "${query}"`);
  return { ...r, autoplay, suggestions, info: own.info, chips: own.chips.length ? own.chips : r.chips };
}
