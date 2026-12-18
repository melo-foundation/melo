import { describe, expect, it, vi } from "vitest";
import { openArtistPage, type PageDeps, type PageTrack } from "./page";
import type { ArtistAnswer } from "../plugins/manager";

const UC = "UCq3vSkJtBZdBjC8yrG-1xmA", UC2 = "UCsrf178D7cjgbhrxfcIWcXg";
const YT = `artist:yt:${UC}`, JF = "artist:jellyfin:a1", PX = "artist:plex:9", MB = "artist:mb:23987750-a64d-4241-a147-2213890464a2";

const track = (id: string, extra: Partial<PageTrack> = {}): PageTrack =>
  ({ id, title: "T " + id, channel: "C", duration: 60, thumbnail: "", addedAt: 1, ...extra });

function deps(o: { groups?: Record<string, string[]>; tracks?: PageTrack[]; answers?: Record<string, () => Promise<ArtistAnswer>>;
                   order?: string[] } = {}) {
  const notes: any[] = [];
  const asked: string[] = [];
  const d: PageDeps = {
    group: (owner) => o.groups?.[owner] ?? [owner],
    tracks: () => o.tracks ?? [],
    sources: () => (o.order ?? ["jellyfin", "plex"]).map((id) => ({ id, name: id === "plex" ? "Plex" : "Jellyfin", artist: true })),
    artist: (source, id) => { asked.push(`${source}:${id}`); return (o.answers?.[source] ?? (async () => ({ sections: [] })))(); },
    notify: (method, params) => notes.push({ method, params }),
  };
  return { d, notes, asked };
}
const flush = () => new Promise((ok) => setTimeout(ok, 0));

describe("artist/page", () => {
  it("gives a group with YouTube and a plugin owner YouTube's page first, then the plugin's sections as they land", async () => {
    let land!: (a: ArtistAnswer) => void;
    const { d, notes, asked } = deps({ groups: { [YT]: [YT, JF] },
                                       answers: { jellyfin: () => new Promise((ok) => { land = ok; }) } });
    const first = openArtistPage({ id: UC, name: "Kikuo", token: 7 }, d);
    expect(first).toMatchObject({ token: 7, owner: YT, youtube: UC, name: "Kikuo",
                                  slots: [{ owner: JF, source: "jellyfin", sourceName: "Jellyfin" }] });
    expect(asked).toEqual(["jellyfin:a1"]);
    expect(notes).toEqual([]);
    land({ name: "Kikuo", sections: [{ title: "Albums", kind: "albums", items: [{ id: "al", title: "A" }] }] });
    await flush();
    expect(notes).toEqual([{ method: "artist/section", params: {
      token: 7, owner: JF, source: "jellyfin", ok: true, name: "Kikuo",
      sections: [{ title: "Albums", kind: "albums", items: [{ id: "al", title: "A" }] }] } }]);
  });

  it("gives a hung or failing owner an error section", async () => {
    const { d, notes } = deps({ groups: { [JF]: [JF, PX] },
                                answers: { jellyfin: async () => { throw new Error("source/artist timed out"); },
                                           plex: async () => { throw new Error("Plex: the server refused the sign-in"); } } });
    openArtistPage({ owner: JF, token: 1 }, d);
    await flush();
    expect(notes.map((n) => n.params)).toEqual([
      { token: 1, owner: JF, source: "jellyfin", ok: false, error: "No answer from Jellyfin." },
      { token: 1, owner: PX, source: "plex", ok: false, error: "The server refused the sign-in." }]);
  });

  it("orders the other sources as the user does, and leaves out one that cannot answer", () => {
    const { d } = deps({ groups: { [JF]: [JF, PX, "artist:soundcloud:x"] }, order: ["plex", "jellyfin"] });
    expect(openArtistPage({ owner: JF, token: 1 }, d).slots.map((s) => s.source)).toEqual(["plex", "jellyfin"]);
  });

  it("opens a plugin-only artist with no YouTube page", () => {
    const { d } = deps();
    expect(openArtistPage({ owner: JF, name: "A", token: 1 }, d)).toMatchObject({ youtube: "", owner: JF, group: JF });
  });

  it("takes the group's YouTube owner when the page opened from another owner", () => {
    const { d } = deps({ groups: { [MB]: [MB, `artist:yt:${UC2}`, YT] } });
    expect(openArtistPage({ owner: MB, token: 1 }, d)).toMatchObject({ youtube: UC2, group: MB });
  });
});

describe("In your library", () => {
  const tracks = [
    track("yt1", { artists: ["Kikuo", "Miku"], artistIds: [UC, "UCbbbbbbbbbbbbbbbbbbbbbb"] }),
    track("jf1", { source: "jellyfin", artists: ["Kikuo"], artistIds: [JF] }),
    track("jf2", { source: "jellyfin", artists: ["Other", "Kikuo"], artistIds: ["artist:jellyfin:zz", ""], addedAt: 9 }),
    track("file1", { source: "file", channel: "Kikuo" }),
    track("vid1", { channelId: UC, channel: "Kikuo" }),
    track("vid2", { channelId: UC, artists: ["Someone"], artistIds: ["UCbbbbbbbbbbbbbbbbbbbbbb"] }),
  ];

  it("holds the songs credited to any owner of the group, newest first", () => {
    const { d } = deps({ groups: { [YT]: [YT, JF] }, tracks });
    expect(openArtistPage({ id: UC, token: 1 }, d).library.map((t) => t.id)).toEqual(["vid1", "jf1", "yt1"]);
  });

  it("lists the albums of those songs, most songs first, each with its first song's picture", () => {
    const withAlbums = [
      track("a1", { channelId: UC, channel: "Kikuo", metadata: { album: "Sayonara" }, thumbnail: "p1", addedAt: 1 }),
      track("a2", { channelId: UC, channel: "Kikuo", metadata: { album: "Sayonara " }, thumbnail: "p2", addedAt: 2 }),
      track("a3", { channelId: UC, channel: "Kikuo", metadata: { album: "Kikuo Miku 5" }, thumbnail: "p3", addedAt: 3 }),
      track("a4", { channelId: UC, channel: "Kikuo" }),
    ];
    const { d } = deps({ groups: { [YT]: [YT] }, tracks: withAlbums });
    expect(openArtistPage({ id: UC, token: 1 }, d).libraryAlbums).toEqual([
      { album: "Sayonara", count: 2, thumbnail: "p2" }, { album: "Kikuo Miku 5", count: 1, thumbnail: "p3" }]);
  });

  it("leaves out a homonym credited by name alone", () => {
    const { d } = deps({ groups: { [YT]: [YT, JF] }, tracks });
    const ids = openArtistPage({ id: UC, name: "Kikuo", token: 1 }, d).library.map((t) => t.id);
    expect(ids).not.toContain("file1");
    expect(ids).not.toContain("jf2");
  });

  it("is a file-only artist's whole page", () => {
    const { d, asked } = deps({ tracks });
    const page = openArtistPage({ name: " kikuo ", token: 1 }, d);
    expect(page).toMatchObject({ owner: "artist:n:kikuo", youtube: "", slots: [] });
    expect(page.library.map((t) => t.id)).toEqual(["jf2", "file1"]);
    expect(asked).toEqual([]);
  });

  it("is capped at 500 songs", () => {
    const many = Array.from({ length: 700 }, (_, i) => track("f" + i, { source: "file", channel: "X" }));
    const { d } = deps({ tracks: many });
    expect(openArtistPage({ name: "X", token: 1 }, d).library).toHaveLength(500);
  });

  it("asks nothing for a page with no owner", () => {
    const { d } = deps();
    const spy = vi.spyOn(d, "group");
    expect(openArtistPage({ token: 1 }, d)).toMatchObject({ owner: "", library: [], slots: [] });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("Same artist?", () => {
  const tracks = [
    track("jf1", { source: "jellyfin", artists: ["Kikuo"], artistIds: [JF] }),
    track("px1", { source: "plex", artists: ["KIKUO"], artistIds: [PX] }),
    track("px2", { source: "plex", artists: ["Kikuo", "Miku"], artistIds: [PX, "artist:plex:m"] }),
    track("other", { source: "plex", artists: ["Someone"], artistIds: ["artist:plex:s"] }),
    track("file1", { source: "file", channel: "Kikuo" }),
  ];

  it("offers each other owner whose name is the artist's, once, never a name alone", () => {
    const { d } = deps({ groups: { [YT]: [YT, JF] }, tracks });
    expect(openArtistPage({ id: UC, name: "Kikuo", token: 1 }, d).offers).toEqual([{ owner: PX, name: "KIKUO", sourceName: "Plex" }]);
  });

  it("offers none the user kept apart", () => {
    const { d } = deps({ groups: { [YT]: [YT, JF] }, tracks });
    d.apart = (a, b) => [a, b].includes(PX) && [a, b].includes(YT);
    expect(openArtistPage({ id: UC, name: "Kikuo", token: 1 }, d).offers).toEqual([]);
  });

  it("offers a name-only artist's namesakes, in the user's source order", () => {
    const { d } = deps({ tracks, order: ["plex", "jellyfin"] });
    expect(openArtistPage({ name: "Kikuo", token: 1 }, d).offers.map((o) => o.owner)).toEqual([PX, JF]);
  });
});
