import type { BrowseAsk, BrowsePage, ListPage, PlaylistRow } from "./plugins/manager";

export type ImportMode = "all" | "new";
export interface ImportState {
  sourceId: string;
  running: boolean;
  done: number;
  added: number;
  total?: number;
  error?: string;
  stopped?: boolean;
  held?: number;
}
export interface Seen { songs: Iterable<string>; playlists: Iterable<string> }
export interface Chosen { artists: string[]; albums: string[]; songs?: { id: string; album: string }[] }

export interface ImportDeps {
  list(sourceId: string, continuation?: string): Promise<ListPage>;
  playlists?(sourceId: string, continuation?: string): Promise<{ playlists: PlaylistRow[]; continuation?: string }>;
  playlist?(sourceId: string, id: string, continuation?: string): Promise<ListPage>;
  browse?(sourceId: string, o: BrowseAsk): Promise<BrowsePage>;
  scope?(sourceId: string): Chosen | null;
  hasPlaylists(sourceId: string): boolean;
  playlistHeld(playlistId: string): boolean;
  edited(playlistId: string): boolean;
  add(tracks: Record<string, unknown>[]): number;
  touch?(sourceId: string, tracks: Record<string, unknown>[]): void;
  savePlaylist(playlistId: string, title: string, thumbnail: string, tracks: Record<string, unknown>[]): void;
  seen: { get(sourceId: string): Seen | null; put(sourceId: string, seen: { songs: string[]; playlists: string[] }): void };
  notify(state: ImportState): void;
  pause(): Promise<void>;
  log?(m: string): void;
}

const ADD_SLICE = 100;
const MAX_PAGES = 2000;

export const playlistIdOf = (sourceId: string, id: string) => `${sourceId}:pl:${id}`;
export const isImportedPlaylist = (playlistId: string) => playlistId.includes(":pl:");

export class SourceImports {
  private runs = new Map<string, { p: Promise<void>; stop: boolean }>();
  private states = new Map<string, ImportState>();
  constructor(private d: ImportDeps) {}

  state(sourceId: string): ImportState | undefined { return this.states.get(sourceId); }
  all(): ImportState[] { return [...this.states.values()]; }
  running(sourceId: string): boolean { return this.runs.has(sourceId); }

  start(sourceId: string, mode: ImportMode): Promise<void> {
    const had = this.runs.get(sourceId);
    if (had) return had.p;
    const run = { p: Promise.resolve(), stop: false };
    run.p = this.run(sourceId, mode, run).finally(() => this.runs.delete(sourceId));
    this.runs.set(sourceId, run);
    return run.p;
  }

  cancel(sourceId: string): void {
    const r = this.runs.get(sourceId);
    if (r) r.stop = true;
  }

  private async run(sourceId: string, mode: ImportMode, run: { stop: boolean }): Promise<void> {
    const before = this.d.seen.get(sourceId);
    const adding = mode === "all" || before !== null;
    const seenSongs = new Set(before ? before.songs : []), seenLists = new Set(before ? before.playlists : []);
    const listed = new Set<string>();
    const st: ImportState = { sourceId, running: true, done: 0, added: 0 };
    const tell = () => { this.states.set(sourceId, { ...st }); this.d.notify({ ...st }); };
    tell();
    const chosen = this.d.scope?.(sourceId) ?? null;
    try {
      for await (const page of chosen ? this.chosenPages(sourceId, chosen, run) : this.listPages(sourceId, run)) {
        if (page.total !== undefined) st.total = page.total;
        const take = page.tracks.filter((t) => {
          const id = String(t.id);
          listed.add(id);
          return mode === "all" || !seenSongs.has(id);
        });
        if (adding && take.length < page.tracks.length) this.d.touch?.(sourceId, page.tracks.filter((t) => !take.includes(t)));
        if (adding) for (let i = 0; i < take.length; i += ADD_SLICE) {
          if (i) await this.d.pause();
          st.added += this.d.add(take.slice(i, i + ADD_SLICE));
        }
        st.done += page.tracks.length;
        if (page.continuation || chosen) tell();
      }
      if (!run.stop && !chosen && this.d.hasPlaylists(sourceId)) await this.lists(sourceId, mode, adding, seenLists, run);
    } catch (e) {
      st.error = String((e as Error)?.message ?? e);
      this.d.log?.(`[import] ${sourceId}: ${st.error}`);
    } finally {
      for (const id of listed) seenSongs.add(id);
      this.d.seen.put(sourceId, { songs: [...seenSongs], playlists: [...seenLists] });
      st.running = false;
      if (run.stop) st.stopped = true;
      tell();
    }
  }

  private async *pagesOf<T extends { continuation?: string }>(read: (c?: string) => Promise<T>, run: { stop: boolean },
                                                              budget: { pages: number }): AsyncGenerator<T> {
    let c: string | undefined;
    const asked = new Set<string>();
    while (budget.pages-- > 0 && !run.stop) {
      await this.d.pause();
      const page = await read(c);
      yield page;
      c = page.continuation;
      if (!c || asked.has(c)) return;
      asked.add(c);
    }
  }

  private listPages(sourceId: string, run: { stop: boolean }): AsyncGenerator<ListPage> {
    return this.pagesOf((c) => this.d.list(sourceId, c), run, { pages: MAX_PAGES });
  }

  private async *chosenPages(sourceId: string, chosen: Chosen, run: { stop: boolean }): AsyncGenerator<ListPage> {
    if (!this.d.browse) throw new Error("This source cannot list its artists.");
    const browse = this.d.browse.bind(this.d), budget = { pages: MAX_PAGES }, done = new Set<string>();
    const album = (id: string, only?: Set<string>) => {
      done.add(id);
      return this.pagesOf(async (c) => {
        const p = await browse(sourceId, { album: id, continuation: c });
        const tracks = p.tracks ?? [];
        return { tracks: only ? tracks.filter((t) => only.has(String(t.id))) : tracks,
                 ...(p.continuation ? { continuation: p.continuation } : {}) };
      }, run, budget);
    };
    for (const id of chosen.albums) if (!done.has(id)) yield* album(id);
    for (const artist of chosen.artists) {
      const ids: string[] = [];
      for await (const p of this.pagesOf((c) => browse(sourceId, { artist, continuation: c }), run, budget))
        for (const a of p.albums ?? []) if (!done.has(a.id)) ids.push(a.id);
      for (const id of ids) if (!done.has(id)) yield* album(id);
    }
    const byAlbum = new Map<string, Set<string>>();
    for (const s of chosen.songs ?? []) if (!done.has(s.album)) {
      if (!byAlbum.has(s.album)) byAlbum.set(s.album, new Set());
      byAlbum.get(s.album)!.add(s.id);
    }
    for (const [id, only] of byAlbum) yield* album(id, only);
  }

  private async lists(sourceId: string, mode: ImportMode, adding: boolean, seen: Set<string>, run: { stop: boolean }): Promise<void> {
    const found: PlaylistRow[] = [];
    let c: string | undefined;
    const asked = new Set<string>();
    for (let pages = 0; pages < MAX_PAGES && !run.stop; pages++) {
      const page = await this.d.playlists!(sourceId, c);
      found.push(...page.playlists);
      c = page.continuation;
      if (!c || asked.has(c)) break;
      asked.add(c);
    }
    for (const pl of found) {
      if (run.stop) return;
      const fresh = !seen.has(pl.id), mine = playlistIdOf(sourceId, pl.id);
      seen.add(pl.id);
      if (!adding || this.d.edited(mine) || (mode === "new" && !fresh && !this.d.playlistHeld(mine))) continue;
      const tracks: Record<string, unknown>[] = [];
      let pc: string | undefined;
      const pAsked = new Set<string>();
      for (let pages = 0; pages < MAX_PAGES && !run.stop; pages++) {
        await this.d.pause();
        const page = await this.d.playlist!(sourceId, pl.id, pc);
        tracks.push(...page.tracks);
        pc = page.continuation;
        if (!pc || pAsked.has(pc)) break;
        pAsked.add(pc);
      }
      if (run.stop) return;
      if (this.d.edited(mine)) continue;
      this.d.savePlaylist(mine, pl.title, pl.thumbnail ?? "", tracks);
    }
  }
}
