import { describe, it, expect } from "vitest";
import { importCalls, SHARE_EVERY_MS, EVERY_MS } from "./imports";

function setup(sources: { id: string; kind: "folder" | "share" | "remote" | "page" }[], on: Record<string, boolean>, runKey?: (id: string) => string,
               held?: (id: string) => number) {
  let now = 0;
  const sent: Array<[string, any]> = [];
  const listed: string[] = [];
  const calls = importCalls({
    list: async (id) => { listed.push(id); return { tracks: [{ id: id + ":1", title: "One" }] }; },
    hasPlaylists: () => false,
    playlistHeld: () => false,
    edited: () => false,
    add: (t) => t.length,
    savePlaylist: () => {},
    seen: { get: () => null, put: () => {} },
    pause: () => Promise.resolve(),
    notify: (m, p) => sent.push([m, p]),
    sources: () => sources,
    addNew: (id) => !!on[runKey ? runKey(id) : id],
    now: () => now,
    ...(runKey ? { runKey } : {}),
    ...(held ? { held } : {}),
  });
  return { calls, sent, listed, at: (t: number) => { now = t; } };
}
const settle = () => new Promise((ok) => setTimeout(ok, 0));

describe("import calls", () => {
  it("start runs a known source and tells its state as sources/importState", async () => {
    const w = setup([{ id: "jellyfin", kind: "remote" }], {});
    expect(w.calls.start({ sourceId: "jellyfin", mode: "all" })).toEqual({ ok: true });
    await settle();
    expect(w.sent.map(([m]) => m)).toContain("sources/importState");
    expect(w.sent.at(-1)![1]).toMatchObject({ sourceId: "jellyfin", running: false, done: 1, added: 1 });
    expect(w.calls.states().states).toHaveLength(1);
    expect(w.calls.start({ sourceId: "nope" })).toEqual({ ok: false, error: "This source cannot add its songs now." });
  });

  it("a run's end and the states carry the songs held from each source, run or not", async () => {
    const held: Record<string, number> = { jellyfin: 0, plex: 1208 };
    const w = setup([{ id: "jellyfin", kind: "remote" }, { id: "plex", kind: "remote" }], {}, undefined, (id) => held[id]);
    expect(w.calls.states().states).toEqual([{ sourceId: "jellyfin", running: false, done: 0, added: 0, held: 0 },
                                             { sourceId: "plex", running: false, done: 0, added: 0, held: 1208 }]);
    held.jellyfin = 3;
    w.calls.start({ sourceId: "jellyfin", mode: "all" });
    await settle();
    expect(w.sent.at(-1)![1]).toMatchObject({ sourceId: "jellyfin", running: false, held: 3 });
    expect(w.calls.states().states.map((s) => s.held)).toEqual([3, 1208]);
  });

  it("Add new songs runs each source that has it on: a share every 15 minutes, a folder or server twice a day", async () => {
    const w = setup([{ id: "folder", kind: "folder" }, { id: "share", kind: "share" }, { id: "jellyfin", kind: "remote" },
                     { id: "plex", kind: "remote" }], { folder: true, share: true, jellyfin: true });
    expect(w.calls.tick().sort()).toEqual(["folder", "jellyfin", "share"]);
    await settle();
    w.at(SHARE_EVERY_MS - 1);
    expect(w.calls.tick()).toEqual([]);
    w.at(SHARE_EVERY_MS);
    expect(w.calls.tick()).toEqual(["share"]);
    await settle();
    w.at(EVERY_MS);
    expect(w.calls.tick().sort()).toEqual(["folder", "jellyfin", "share"]);
  });

  it("a web page is read only when asked: never on the timer, at once on Scan library or Check now", async () => {
    const w = setup([{ id: "web", kind: "page" }], { web: true });
    expect(w.calls.tick()).toEqual([]);
    w.at(EVERY_MS * 3);
    expect(w.calls.tick()).toEqual([]);
    expect(w.calls.changed("web")).toBe(true);
    await settle();
    expect(w.listed).toEqual(["web"]);
  });

  it("a watched folder's new song runs its Add new songs at once", async () => {
    const on: Record<string, boolean> = { folder: true };
    const w = setup([{ id: "folder", kind: "folder" }], on);
    w.calls.tick();
    await settle();
    w.listed.length = 0;
    w.at(1000);
    expect(w.calls.changed("folder")).toBe(true);
    await settle();
    expect(w.listed).toEqual(["folder"]);
    on.folder = false;
    expect(w.calls.changed("folder")).toBe(false);
    expect(w.calls.changed("nope")).toBe(false);
  });

  it("YouTube's Add new liked songs is the signed-in account's own, timed by account", async () => {
    let account = "guest:Ada";
    const on: Record<string, boolean> = { "youtube:guest:Ada": true };
    const w = setup([{ id: "youtube", kind: "remote" }], on, (id) => id === "youtube" ? `youtube:${account}` : id);
    expect(w.calls.tick()).toEqual(["youtube"]);
    await settle();
    account = "guest:Bob";
    w.at(1000);
    expect(w.calls.tick()).toEqual([]);
    on["youtube:guest:Bob"] = true;
    expect(w.calls.tick()).toEqual(["youtube"]);
    await settle();
    account = "guest:Ada";
    expect(w.calls.tick()).toEqual([]);
  });
});
