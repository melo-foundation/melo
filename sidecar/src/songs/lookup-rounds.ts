import { fold } from "../names/model";

export interface NamePair { title: string; artist: string; from: string }

export interface NameSource { from: string; title?: string; artist?: string; titles?: string[]; artists?: string[] }

export interface RoundService<H> {
  id: string;
  first(): Promise<H | null>;
  byName?(p: NamePair): Promise<H | null>;
  refused?(): boolean;
}

export interface RoundResult<H> { id: string; hit: H | null; round: 1 | 2; by?: NamePair; error?: unknown }

export const NAME_ASKS = 6;
export const NAME_FAILS = 2;

const said = (x: string) => x.toLowerCase().replace(/\s+/g, " ").trim();
const pairKey = (title: string, artist: string) => `${said(title)}\n${said(artist)}`;

export type Clean = (title: string, artist: string) => { title: string; artist: string };

export function namePairs(sources: NameSource[], asked: Array<{ title: string; artist: string }>, cap = NAME_ASKS,
                          clean: Clean = (title, artist) => ({ title, artist })): NamePair[] {
  const titles: Array<{ value: string; from: string }> = [], artists: Array<{ value: string; from: string }> = [];
  const push = (list: typeof titles, value: string | undefined, from: string) => {
    const v = (value ?? "").trim();
    if (v && fold(v) && !list.some((x) => fold(x.value) === fold(v))) list.push({ value: v, from });
  };
  for (const s of sources) { push(titles, s.title, s.from); push(artists, s.artist, s.from); }
  for (const s of sources) {
    for (const t of s.titles ?? []) push(titles, t, s.from);
    for (const a of s.artists ?? []) push(artists, a, s.from);
  }
  for (const a of asked) push(artists, a.artist, "asked");
  const names = new Set(artists.map((a) => fold(a.value)));
  const keyOf = (title: string, artist: string) => { const c = clean(title, artist); return pairKey(c.title, c.artist); };
  const seen = new Set(asked.map((a) => keyOf(a.title, a.artist)));
  const out: NamePair[] = [];
  const add = (title: string, artist: string, from: string) => {
    const k = keyOf(title, artist);
    if (out.length >= cap || seen.has(k) || names.has(fold(title)) || !fold(artist)) return;
    seen.add(k);
    out.push({ title, artist, from });
  };
  for (const s of sources) if (s.title && s.artist) add(s.title.trim(), s.artist.trim(), s.from);
  if (artists.length) for (const t of titles) add(t.value, artists[0].value, t.from);
  for (const a of artists.slice(1)) for (const t of titles) add(t.value, a.value, t.from === a.from ? t.from : `${t.from} + ${a.from}`);
  return out;
}

export async function lookupRounds<H>(services: Array<RoundService<H>>, d: {
  words(h: H, service: string): NameSource | undefined;
  more(): NameSource[];
  asked: Array<{ title: string; artist: string }>;
  log(m: string): void;
  cap?: number;
  clean?: Clean;
  hit?(r: RoundResult<H>): void;
}): Promise<Array<RoundResult<H>>> {
  const first = await Promise.all(services.map(async (s): Promise<RoundResult<H>> => {
    let r: RoundResult<H>;
    try { r = { id: s.id, hit: await s.first(), round: 1 }; }
    catch (error) { return { id: s.id, hit: null, round: 1, error }; }
    if (r.hit) try { d.hit?.(r); } catch (e) { d.log(`[lookup] ${s.id}: ${String(e).split("\n")[0]}`); }
    return r;
  }));
  d.log(`[lookup] round 1: ${first.map((r) => `${r.id} ${r.hit ? "hit" : r.error ? "error" : "miss"}`).join(", ")}`);
  const missed = first.filter((r) => !r.hit && services.find((s) => s.id === r.id)?.byName);
  if (!missed.length) return first;
  const sources = [...first.flatMap((r) => (r.hit ? [d.words(r.hit, r.id)].filter((x): x is NameSource => !!x) : [])), ...d.more()];
  const pairs = namePairs(sources, d.asked, d.cap, d.clean);
  const refused = missed.some((r) => services.find((x) => x.id === r.id)?.refused?.());
  if (!pairs.length && !refused) { d.log("[lookup] round 2: no other names"); return first; }
  if (pairs.length) d.log(`[lookup] round 2 names: ${pairs.map((p) => `"${p.artist}" - "${p.title}" (${p.from})`).join("; ")}`);
  const second = await Promise.all(missed.map(async (r): Promise<RoundResult<H>> => {
    const s = services.find((x) => x.id === r.id)!;
    const again: NamePair[] = s.refused?.() ? d.asked.map((a) => ({ ...a, from: "asked again" })) : [];
    let fails = 0;
    for (const p of [...again, ...pairs]) {
      let hit: H | null = null;
      try { hit = await s.byName!(p); } catch (error) {
        d.log(`[lookup] ${s.id} by "${p.artist}" - "${p.title}": ${String(error).split("\n")[0]}`);
        if (++fails >= NAME_FAILS) { d.log(`[lookup] ${s.id}: not answering, no more names asked`); break; }
        continue;
      }
      if (hit) {
        d.log(`[lookup] ${s.id} hit by "${p.artist}" - "${p.title}" (from ${p.from})`);
        return { id: s.id, hit, round: 2, by: p };
      }
    }
    d.log(`[lookup] ${s.id}: no hit by ${pairs.length} other names${again.length ? `, ${again.length} asked again` : ""}`);
    return r;
  }));
  return first.map((r) => second.find((x) => x.id === r.id) ?? r);
}
