import { describe, it, expect } from "vitest";
import { SourceImports, type ImportDeps, type ImportState } from "./source-import";

type Row = { id: string; title: string; source: string };
const rows = (from: number, n: number, source = "srv"): Row[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${source}:${from + i}`, title: `T${from + i}`, source }));

function world(n: number, size = 100, o: { playlists?: Record<string, Row[]> } = {}) {
  const library = new Map<string, Row>();
  const playlists = new Map<string, { title: string; ids: string[] }>();
  const seen = new Map<string, { songs: string[]; playlists: string[] }>();
  const edited = new Set<string>();
  const states: ImportState[] = [];
  let calls = 0;
  let gate: Promise<void> | null = null;
  let hold: (() => void) | null = null;
  const d: ImportDeps = {
    list: async (_s, c) => {
      calls++;
      if (gate) await gate;
      const at = Number(c ?? 0);
      const tracks = rows(at, Math.max(0, Math.min(size, n - at)));
      return { tracks, total: n, ...(at + size < n ? { continuation: String(at + size) } : {}) };
    },
    playlists: o.playlists ? async () => ({ playlists: Object.keys(o.playlists!).map((id) => ({ id, title: "List " + id })) }) : undefined,
    playlist: o.playlists ? async (_s, id) => ({ tracks: o.playlists![id] }) : undefined,
    hasPlaylists: () => !!o.playlists,
    playlistHeld: (id) => playlists.has(id),
    edited: (id) => edited.has(id),
    add: (tracks) => {
      let fresh = 0;
      for (const t of tracks as Row[]) if (!library.has(t.id)) { library.set(t.id, t); fresh++; }
      return fresh;
    },
    savePlaylist: (id, title, _thumb, tracks) => {
      for (const t of tracks as Row[]) library.set(t.id, t);
      playlists.set(id, { title, ids: (tracks as Row[]).map((t) => t.id) });
    },
    seen: {
      get: (s) => seen.get(s) ?? null,
      put: (s, v) => { seen.set(s, { songs: [...v.songs], playlists: [...v.playlists] }); },
    },
    notify: (st) => states.push({ ...st }),
    pause: () => Promise.resolve(),
  };
  return {
    d, library, playlists, seen, edited, states, calls: () => calls,
    hold() { gate = new Promise((ok) => { hold = () => { gate = null; ok(); }; }); },
    release() { hold?.(); },
  };
}

describe("importing a source into the Library", () => {
  it("All adds every song, page by page, telling the count as it goes", async () => {
    const w = world(250);
    const im = new SourceImports(w.d);
    await im.start("srv", "all");
    expect(w.library.size).toBe(250);
    expect(w.calls()).toBe(3);
    const last = w.states.at(-1)!;
    expect(last).toMatchObject({ sourceId: "srv", running: false, done: 250, added: 250, total: 250 });
    expect(w.states.filter((s) => s.running).map((s) => s.done)).toEqual([0, 100, 200]);
    expect(w.seen.get("srv")!.songs).toHaveLength(250);
  });

  it("a song already in the Library is counted as listed, not added", async () => {
    const w = world(10, 100);
    w.library.set("srv:3", { id: "srv:3", title: "T3", source: "srv" });
    await new SourceImports(w.d).start("srv", "all");
    expect(w.states.at(-1)).toMatchObject({ done: 10, added: 9 });
  });

  it("Add new songs adds only songs never listed before, so a song the user removed stays removed", async () => {
    const w = world(5, 100);
    const im = new SourceImports(w.d);
    await im.start("srv", "all");
    w.library.delete("srv:2");
    w.d.list = async () => ({ tracks: rows(0, 7) });
    await im.start("srv", "new");
    expect([...w.library.keys()].sort()).toEqual(["srv:0", "srv:1", "srv:3", "srv:4", "srv:5", "srv:6"]);
    expect(w.states.at(-1)).toMatchObject({ added: 2 });
  });

  it("Add new songs hands the songs listed before to touch, for their new picture", async () => {
    const w = world(3, 100);
    const touched: string[] = [];
    w.d.touch = (s, tracks) => { for (const t of tracks) touched.push(`${s} ${String(t.id)}`); };
    const im = new SourceImports(w.d);
    await im.start("srv", "all");
    expect(touched).toEqual([]);
    w.d.list = async () => ({ tracks: rows(0, 4) });
    await im.start("srv", "new");
    expect(touched).toEqual(["srv srv:0", "srv srv:1", "srv srv:2"]);
  });

  it("Add new songs with nothing listed before only notes what is there", async () => {
    const w = world(5, 100);
    const im = new SourceImports(w.d);
    await im.start("srv", "new");
    expect(w.library.size).toBe(0);
    expect(w.seen.get("srv")!.songs).toHaveLength(5);
    w.d.list = async () => ({ tracks: rows(0, 6) });
    await im.start("srv", "new");
    expect([...w.library.keys()]).toEqual(["srv:5"]);
  });

  it("one run a source at a time: a second start joins the first", async () => {
    const w = world(300, 100);
    const im = new SourceImports(w.d);
    w.hold();
    const a = im.start("srv", "all"), b = im.start("srv", "all");
    w.release();
    await Promise.all([a, b]);
    expect(w.calls()).toBe(3);
  });

  it("Stop ends the run after the page in hand; what was added stays and the songs not reached are not noted", async () => {
    const w = world(300, 100);
    const im = new SourceImports(w.d);
    w.hold();
    const run = im.start("srv", "all");
    im.cancel("srv");
    w.release();
    await run;
    expect(w.library.size).toBe(100);
    expect(w.states.at(-1)).toMatchObject({ running: false, done: 100, stopped: true });
    await im.start("srv", "all");
    expect(w.library.size).toBe(300);
  });

  it("a failed page ends the run with its error; the songs before it stay", async () => {
    const w = world(300, 100);
    const list = w.d.list;
    w.d.list = async (s, c) => { if (c === "200") throw new Error("Jellyfin: the server did not answer"); return list(s, c); };
    const im = new SourceImports(w.d);
    await im.start("srv", "all");
    expect(w.library.size).toBe(200);
    expect(w.states.at(-1)).toMatchObject({ running: false, error: "Jellyfin: the server did not answer" });
    expect(im.state("srv")?.error).toBe("Jellyfin: the server did not answer");
  });

  it("a continuation that comes back again ends the run", async () => {
    const w = world(0);
    w.d.list = async () => ({ tracks: rows(0, 2), continuation: "same" });
    await new SourceImports(w.d).start("srv", "all");
    expect(w.library.size).toBe(2);
    expect(w.states.at(-1)!.running).toBe(false);
  });

  it("playlists come in as melo playlists and follow the server until the user edits one", async () => {
    const lists: Record<string, Row[]> = { p1: rows(0, 3), p2: rows(5, 2) };
    const w = world(10, 100, { playlists: lists });
    const im = new SourceImports(w.d);
    await im.start("srv", "all");
    expect([...w.playlists.keys()].sort()).toEqual(["srv:pl:p1", "srv:pl:p2"]);
    expect(w.playlists.get("srv:pl:p1")).toEqual({ title: "List p1", ids: ["srv:0", "srv:1", "srv:2"] });
    lists.p1 = rows(0, 1);
    lists.p2 = rows(5, 3);
    lists.p3 = rows(1, 1);
    w.playlists.get("srv:pl:p1")!.title = "Mine";
    w.edited.add("srv:pl:p1");
    await im.start("srv", "new");
    expect(w.playlists.get("srv:pl:p1")).toEqual({ title: "Mine", ids: ["srv:0", "srv:1", "srv:2"] });
    expect(w.playlists.get("srv:pl:p2")!.ids).toEqual(["srv:5", "srv:6", "srv:7"]);
    expect(w.playlists.has("srv:pl:p3")).toBe(true);
    await im.start("srv", "all");
    expect(w.playlists.get("srv:pl:p1")!.title).toBe("Mine");
  });

  it("a playlist the user removed stays removed; Add all brings it back", async () => {
    const lists: Record<string, Row[]> = { p1: rows(0, 3) };
    const w = world(10, 100, { playlists: lists });
    const im = new SourceImports(w.d);
    await im.start("srv", "all");
    w.playlists.delete("srv:pl:p1");
    await im.start("srv", "new");
    expect(w.playlists.has("srv:pl:p1")).toBe(false);
    await im.start("srv", "all");
    expect(w.playlists.has("srv:pl:p1")).toBe(true);
  });

  it("chosen artists and albums: only their songs come in, and Add new songs adds only theirs; no playlists", async () => {
    const albums: Record<string, string[]> = { a: ["a1", "a2"], b: ["b1", "b2"] };
    const songs: Record<string, Row[]> = { a1: rows(0, 2), a2: rows(10, 1), b1: rows(20, 2), b2: rows(30, 2) };
    const w = world(100, 100, { playlists: { p1: rows(50, 1) } });
    const asked: string[] = [];
    w.d.browse = async (_s, o) => {
      asked.push(o.album ? "album " + o.album : "artist " + o.artist);
      if (o.album) return { tracks: songs[o.album] };
      return o.continuation ? { albums: [{ id: albums[o.artist!][1], title: "" }] }
                            : { albums: [{ id: albums[o.artist!][0], title: "" }], continuation: "more" };
    };
    let chosen = { artists: ["a"], albums: ["b1", "a1"] };
    w.d.scope = () => chosen;
    const im = new SourceImports(w.d);
    await im.start("srv", "all");
    expect([...w.library.keys()].sort()).toEqual(["srv:0", "srv:1", "srv:10", "srv:20", "srv:21"]);
    expect(asked).toEqual(["album b1", "album a1", "artist a", "artist a", "album a2"]);
    expect(w.calls()).toBe(0);
    expect(w.playlists.size).toBe(0);
    expect(w.states.at(-1)).toMatchObject({ running: false, done: 5, added: 5 });
    songs.a2 = rows(10, 2);
    songs.b2 = rows(30, 3);
    await im.start("srv", "new");
    expect(w.library.has("srv:11")).toBe(true);
    expect(w.library.has("srv:32")).toBe(false);
    chosen = { artists: ["a", "b"], albums: [] };
    w.library.delete("srv:0");
    await im.start("srv", "new");
    expect(w.library.has("srv:32")).toBe(true);
    expect(w.library.has("srv:0")).toBe(false);
  });

  it("chosen songs: only they come in from their album, and a new song on that album does not", async () => {
    const songs: Record<string, Row[]> = { a1: rows(0, 3), b1: rows(20, 2) };
    const w = world(100, 100);
    const asked: string[] = [];
    w.d.browse = async (_s, o) => { asked.push("album " + o.album); return { tracks: songs[o.album!] }; };
    w.d.scope = () => ({ artists: [], albums: ["b1"], songs: [{ id: "srv:1", album: "a1" }, { id: "srv:2", album: "a1" },
                                                             { id: "srv:21", album: "b1" }] });
    const im = new SourceImports(w.d);
    await im.start("srv", "all");
    expect([...w.library.keys()].sort()).toEqual(["srv:1", "srv:2", "srv:20", "srv:21"]);
    expect(asked).toEqual(["album b1", "album a1"]);
    songs.a1 = rows(0, 4);
    await im.start("srv", "new");
    expect(w.library.has("srv:3")).toBe(false);
  });

  it("50,000 songs import in pages without holding them all", async () => {
    const w = world(50000, 500);
    const im = new SourceImports(w.d);
    const before = process.memoryUsage().heapUsed;
    const t0 = Date.now();
    await im.start("srv", "all");
    expect(w.library.size).toBe(50000);
    expect(w.calls()).toBe(100);
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(200 * 1024 * 1024);
  });
});
