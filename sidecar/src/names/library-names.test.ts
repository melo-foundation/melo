import { describe, it, expect, afterEach } from "vitest";
import { LibraryDb } from "../library-db";
import type { LibraryTrack } from "../library";
import type { NameEntry } from "../settings";
import { LibraryNames, type ShownRow } from "./library-names";
import { albumOwner, titleRole, type NameField, type NameOrigin, type NameRole, type StoredName } from "./model";

const BUTAI = "\u821e\u53f0\u6027\u30ca\u30cb\u30ab";
const KIKUO = "\u304d\u304f\u304a";
const KOKO = "\u30b3\u30b3";
const USSEEWA = "\u3046\u3063\u305b\u3047\u308f";

const name = (value: string, lang: string, origin: NameOrigin, role: NameRole = "", field: NameField = "title"): StoredName =>
  ({ field, value, lang, origin, role, copy: "", at: 1 });
const track = (id: string, extra: Partial<LibraryTrack> = {}): LibraryTrack =>
  ({ id, title: `Kikuo - ${BUTAI}`, channel: "Kikuo", duration: 305, thumbnail: "", downloaded: false, addedAt: 1, ...extra });

let db: LibraryDb;
let list: NameEntry[];
let order: { sources?: string[] } = {};
const names = (extra: Partial<ConstructorParameters<typeof LibraryNames>[0]> = {}) => {
  db = new LibraryDb(":memory:");
  order = {};
  return new LibraryNames({ db, settings: () => ({ list, appLang: "en", ...order }), now: () => 5, ...extra });
};
afterEach(() => db?.close());

describe("LibraryNames", () => {
  it("the order picks the shown name and the file keeps a real one", () => {
    const n = names();
    db.putNames("song:a", [name(BUTAI, "ja", "source", "original"), name("Histrionic", "en", "ytm", titleRole("ytm", "en", false)),
                           name("Butaisei Nanika", "ja-Latn", "generated")]);
    const t = track("a");
    list = ["latin", "original", "app"];
    expect(n.shown(t).title).toBe("Butaisei Nanika");
    expect(n.real(t).title).toBe(BUTAI);
    expect(n.sortKeys(t).title).toBe("butaisei nanika");
    list = ["app", "original", "latin"];
    expect(n.shown(t).title).toBe("Histrionic");
    expect(n.real(t).title).toBe("Histrionic");
    expect(n.shown(track("b", { metadata: { cleanTitle: "Clean", album: "LP" } }))).toEqual({ title: "Clean", artist: "Kikuo", album: "LP" });
    expect(n.original("song:a")).toEqual({ title: BUTAI });
  });

  it("raw text never shows nor reaches the tags", () => {
    const rawTitle = `Ado - ${USSEEWA} (Official Video)`;
    for (list of [["original", "app", "latin"], ["app", "original", "latin"]] as NameEntry[][]) {
      db?.close();
      const m = names();
      db.putNames("song:a", [name(rawTitle, "ja", "source", "hint")]);
      const t = track("a", { title: rawTitle, metadata: { source: "heuristic", cleanTitle: USSEEWA } });
      expect(m.real(t).title).toBeUndefined();
      expect(m.shown(t).title).toBe(USSEEWA);
      db.putNames("song:a", [name(USSEEWA, "ja", "source", "original")]);
      expect(m.real(t).title).toBe(USSEEWA);
      expect(m.shown(t).title).toBe(USSEEWA);
    }
  });

  it("the uploader's own title, cleaned, is an original; its raw text is for search", () => {
    const n = names();
    list = ["original", "app", "latin"];
    const raw = `Kikuo - ${BUTAI} (Vocaloid ver.)`;
    db.putNames("song:a", [name(raw, "ja", "youtube", "hint"), name(`${BUTAI} (Vocaloid ver.)`, "ja", "youtube", "original"),
                           name("Histrionic (Vocaloid ver.)", "en", "source", "original")]);
    const t = track("a", { title: "Kikuo - Histrionic (Vocaloid ver.)", metadata: { source: "heuristic", cleanTitle: "Histrionic (Vocaloid ver.)" } });
    expect(n.shown(t).title).toBe(`${BUTAI} (Vocaloid ver.)`);
    expect(n.real(t).title).toBe(`${BUTAI} (Vocaloid ver.)`);
    db.putNames("song:a", [name(BUTAI, "ja", "mb", "original")]);
    expect(n.real(t).title).toBe(BUTAI);
  });

  it("a credit line is composed only when every artist has the name", () => {
    const n = names();
    list = ["latin", "original", "app"];
    db.putNames("song:a", [name(`${KIKUO} & ${KOKO}`, "ja", "ytm", "", "artist")]);
    db.putNames("song:b", [name(KIKUO, "ja", "ytm", "", "artist")]);
    db.putNames("artist:mb:1", [name(KIKUO, "ja", "mb", "", "artist"), name("Kikuo", "en", "mb", "", "artist")]);
    expect(n.shown(track("a")).artist).toBe(`${KIKUO} & ${KOKO}`);
    expect(n.shown(track("b")).artist).toBe("Kikuo");
    db.putNames("artist:n:koko", [name(KOKO, "ja", "ytm", "", "artist"), name("Coco", "en", "ytm", "", "artist")]);
    expect(n.shown(track("a")).artist).toBe("Kikuo & Coco");
    db.putNames("artist:n:other", [name(KIKUO, "ja", "ytm", "", "artist"), name("Kikuo2", "en", "ytm", "", "artist")]);
    expect(n.shown(track("b")).artist).toBe(KIKUO);
  });

  it("Automatic is the row with no edit of the user's, under either precedence, a composed credit included", () => {
    const n = names();
    db.putNames("song:a", [name(`${KIKUO} & ${KOKO}`, "ja", "ytm", "", "artist"), name(BUTAI, "ja", "mb", "original"),
                           name("Histrionic", "en", "ytm", "translation")]);
    db.putNames("artist:mb:1", [name(KIKUO, "ja", "mb", "", "artist"), name("Kikuo", "en", "mb", "", "artist")]);
    db.putNames("artist:n:koko", [name(KOKO, "ja", "ytm", "", "artist"), name("Coco", "en", "ytm", "", "artist")]);
    const t = track("a");
    for (const l of [["latin", "original", "app"], ["app", "original", "latin"], ["original", "app", "latin"]] as NameEntry[][]) {
      [list, order] = [l, {}];
      const auto = n.autoNames(t), row = n.shown(t);
      expect([auto.title?.value, auto.artist?.value], `${l}`).toEqual([row.title, row.artist]);
    }
    [list, order] = [["app", "original", "latin"], {}];
    expect(n.autoNames(t).title).toMatchObject({ value: "Histrionic", entry: "app" });
    order = { sources: ["musicbrainz", "youtube", "ytmusic"] };
    expect(n.autoNames(t).title).toMatchObject({ value: "Histrionic", entry: "app" });
    [list, order] = [["app", "original", "latin"], {}];
    expect(n.autoNames(t).artist).toMatchObject({ value: "Kikuo & Coco", entry: "app" });
  });

  it("a credit composed from a higher source's artist names and the copy's own halves go by kind first", () => {
    const n = names();
    list = ["original", "app", "latin"];
    db.putNames("song:a", [{ ...name("iyowa", "ja-Latn", "split", "", "artist"), copy: "youtube:a" },
                           { ...name("\u3044\u3088\u308f", "ja", "split", "", "artist"), copy: "youtube:a" }]);
    db.putNames("artist:mb:1", [name("\u3044\u3088\u308f", "ja", "mb", "original", "artist"), name("Iyowa", "en", "mb", "", "artist")]);
    const t = track("a", { channel: "\u3044\u3088\u308f", metadata: { source: "heuristic", artist: "\u3044\u3088\u308f" } });
    expect(n.shown(t).artist).toBe("\u3044\u3088\u308f");
    order = { sources: ["youtube", "musicbrainz"] };
    expect(n.shown(t).artist).toBe("\u3044\u3088\u308f");
  });

  it("one artist under two owners is composed when both give the same name", () => {
    const n = names();
    list = ["latin", "original", "app"];
    db.putNames("song:b", [name(KIKUO, "ja", "ytm", "", "artist")]);
    db.putNames("artist:mb:1", [name(KIKUO, "ja", "mb", "original", "artist"), name("Kikuo", "en", "mb", "", "artist")]);
    db.putNames("artist:yt:UC1", [name(KIKUO, "ja", "ytm", "", "artist"), name("Kikuo", "en", "ytm", "", "artist")]);
    expect(n.shown(track("b")).artist).toBe("Kikuo");
    db.putNames("artist:yt:UC2", [name(KIKUO, "ja", "ytm", "", "artist")]);
    expect(n.shown(track("b")).artist).toBe(KIKUO);
  });

  it("linked owners are one artist: a MusicBrainz owner's Latin name shows on a channel owner's credit", () => {
    const n = names();
    list = ["latin", "original", "app"];
    db.putNames("song:b", [name(KIKUO, "ja", "ytm", "", "artist")]);
    db.putNames("artist:mb:1", [name(KIKUO, "ja", "mb", "original", "artist"), name("Kikuo", "en", "mb", "", "artist")]);
    db.putNames("artist:yt:UC2", [name(KIKUO, "ja", "ytm", "", "artist")]);
    expect(n.shown(track("b")).artist).toBe(KIKUO);
    db.linkArtists("artist:mb:1", "artist:yt:UC2", "url", 1);
    n.forget(null);
    expect(n.shown(track("b")).artist).toBe("Kikuo");
  });

  it("an album's names show on every track of it, whichever song they came with", () => {
    const n = names();
    list = ["latin", "original", "app"];
    const lp = "\u30eb\u30fc\u30d7";
    const a = track("a", { metadata: { cleanTitle: "A", artist: "Kikuo", album: lp } });
    const b = track("b", { metadata: { cleanTitle: "B", artist: "Kikuo", album: lp } });
    expect(albumOwner(lp, "Kikuo")).toBe("album:n:\u308b\u30fc\u3077|kikuo");
    db.putNames(albumOwner(lp, "Kikuo"), [name(lp, "ja", "mb", "original", "album"), name("Ruupu", "ja-Latn", "generated", "", "album")]);
    expect(n.shown(a).album).toBe("Ruupu");
    expect(n.shown(b).album).toBe("Ruupu");
    expect(n.shown(track("c", { metadata: { album: lp, artist: "Someone" } })).album).toBe(lp);
  });

  it("an artist's landed names change the rows of songs crediting it, once a run", () => {
    const sent: ShownRow[][] = [];
    const a = track("a", { metadata: { artist: KIKUO } }), b = track("b", { metadata: { artist: `${KIKUO} & ${KOKO}` } });
    const c = track("c", { metadata: { artist: KOKO } }), d = track("d", { metadata: { artist: KIKUO } });
    const all = [a, b, c, d];
    const n = names({ tracksOf: (song) => all.filter((t) => `song:${t.id}` === song), allTracks: () => all,
                      onShown: (rows) => sent.push(rows) });
    list = ["latin", "original", "app"];
    db.putNames("artist:n:koko", [name(KOKO, "ja", "ytm", "", "artist"), name("Coco", "en", "ytm", "", "artist")]);
    db.putNames("song:d", [name(BUTAI, "ja", "source", "original")]);
    n.land("song:d", [name("Butaisei Nanika", "ja-Latn", "generated")]);
    n.flush();
    sent.length = 0;
    n.landArtists([["artist:mb:1", [name(KIKUO, "ja", "mb", "original", "artist"), name("Kikuo", "en", "mb", "", "artist")]]]);
    n.flush();
    expect(sent).toEqual([[{ id: "a", shownTitle: `Kikuo - ${BUTAI}`, shownArtist: "Kikuo", shownAlbum: "" },
                           { id: "b", shownTitle: `Kikuo - ${BUTAI}`, shownArtist: "Kikuo & Coco", shownAlbum: "" }]]);
    expect(n.shown(d).artist).toBe("Kikuo");
  });

  it("an artist's names landed again as they are read no track", () => {
    let read = 0;
    const n = names({ allTracks: () => { read++; return [track("a", { metadata: { artist: KIKUO } })]; } });
    list = ["latin", "original", "app"];
    const kikuo = [name(KIKUO, "ja", "mb", "original", "artist"), name("Kikuo", "en", "mb", "", "artist")];
    n.landArtists([["artist:mb:1", kikuo]]);
    expect(read).toBe(1);
    n.landArtists([["artist:mb:1", kikuo.map((x) => ({ ...x, at: 9 }))]]);
    expect(read).toBe(1);
    n.landArtists([["artist:mb:1", [name("Kikuo", "en", "mb", "hint", "artist")]]]);
    expect(read).toBe(2);
  });

  it("names a Look up the user pressed found change rows every time, at once", () => {
    const sent: ShownRow[][] = [];
    const a = track("a", { metadata: { artist: KIKUO } }), all = [a];
    const n = names({ tracksOf: (song) => all.filter((t) => `song:${t.id}` === song), allTracks: () => all, onShown: (rows) => sent.push(rows) });
    list = ["latin", "original", "app"];
    db.putNames("song:a", [name(BUTAI, "ja", "source", "original")]);
    n.land("song:a", [name("Butaisei Nanika", "ja-Latn", "generated")]);
    n.flush();
    sent.length = 0;
    n.land("song:a", [name("Butai-sei Nanika", "ja-Latn", "mb", "romanised")], [], true);
    expect(sent).toEqual([[{ id: "a", shownTitle: "Butai-sei Nanika", shownArtist: KIKUO, shownAlbum: "" }]]);
    n.landArtists([["artist:mb:1", [name(KIKUO, "ja", "mb", "original", "artist"), name("Kikuo", "en", "mb", "", "artist")]]], true);
    expect(sent[1]).toEqual([{ id: "a", shownTitle: "Butai-sei Nanika", shownArtist: "Kikuo", shownAlbum: "" }]);
  });

  it("after a Look up the user pressed, every row whose names moved since it was sent goes out at once", () => {
    const sent: ShownRow[][] = [];
    const a = track("a", { metadata: { artist: "Kikuo" } }), b = track("b", { metadata: { artist: "Kikuo" } }), all = [a, b];
    const n = names({ tracksOf: (song) => all.filter((t) => `song:${t.id}` === song), allTracks: () => all, onShown: (rows) => sent.push(rows) });
    [list, order] = [["app", "original", "latin"], { sources: ["youtube", "musicbrainz"] }];
    db.putNames("artist:mb:1", [name("Kikuo", "en", "mb", "", "artist")]);
    for (const t of all) n.noteSent(t.id, n.shown(t));
    db.putNames("artist:yt:UC1", [{ ...name("KIKUO", "en", "youtube", "", "artist") }]);
    db.linkArtists("artist:mb:1", "artist:yt:UC1", "mb-url", 1);
    expect(n.shown(a).artist).toBe("KIKUO");
    expect(sent).toEqual([]);
    n.catchUp([a]);
    expect(sent).toEqual([[{ id: "a", shownTitle: `Kikuo - ${BUTAI}`, shownArtist: "KIKUO", shownAlbum: "" }]]);
    n.catchUp(all);
    expect(sent.length).toBe(2);
    expect(sent[1].map((r) => r.id)).toEqual(["b"]);
  });

  it("a landed name changes a row once a run", () => {
    const sent: ShownRow[][] = [];
    const t = track("a");
    const n = names({ tracksOf: (song) => song === "song:a" ? [t] : [], onShown: (rows) => sent.push(rows) });
    list = ["latin", "original", "app"];
    db.putNames("song:a", [name(BUTAI, "ja", "source", "original")]);
    n.land("song:a", [name("Butaisei Nanika", "ja-Latn", "generated")]);
    n.land("song:a", [name("Butai-sei Nanika", "ja-Latn", "mb", "romanised")]);
    expect(n.changedThisRun("song:a")).toBe(true);
    n.flush();
    expect(sent).toEqual([[{ id: "a", shownTitle: "Butaisei Nanika", shownArtist: "Kikuo", shownAlbum: "" }]]);
    expect(n.shown(t).title).toBe("Butai-sei Nanika");
    n.flush();
    expect(sent.length).toBe(1);
  });
});
