import { describe, expect, it } from "vitest";
import { LibraryDb, type PlayRow } from "../library-db";
import { PlayRecord, startPlays, storedTrack, type Finished, type RecordDeps } from "./record";
import { secretLink } from "../songs/urls";

const track = (extra: Record<string, unknown> = {}) =>
  ({ id: "a", title: "A", channel: "C", duration: 200, thumbnail: "https://i.ytimg.com/vi/a/hq.jpg", ...extra });
const play = (key: string, seconds: number, extra: Record<string, unknown> = {}) =>
  ({ key, track: track(), copy: "youtube:a", at: 1000, seconds, duration: 200, ...extra });

const servers = {
  onServer: (source: string, url: string) => source === "late" ? undefined : source === "jellyfin" && url.startsWith("https://jf.home/"),
  privatePage: secretLink,
};

function rig(o: { db?: LibraryDb; store?: RecordDeps["store"]; history?: boolean } = {}) {
  const db = o.db ?? new LibraryDb(":memory:");
  const s = { history: o.history ?? true, profile: "guest:Default" };
  const finished: Finished[] = [], added: PlayRow[] = [], logs: string[] = [];
  const deps: RecordDeps = {
    store: o.store ?? db, settings: () => ({ history: s.history, scrobblers: {} }), profile: () => s.profile,
    songOfCopy: (copy) => copy === "youtube:a" ? "song:a" : "", finished: (f) => finished.push(f),
    added: (r) => added.push(r), now: () => 5000, log: (m) => logs.push(m), ...servers,
  };
  return { db, s, rec: new PlayRecord(deps), finished, added, logs };
}
const rows = (db: LibraryDb) => db.playsPage({ limit: 50 });

describe("the play record", () => {
  it("a counted play is written at once and ended later", () => {
    const { db, rec, finished, added } = rig();
    rec.add(play("k1", 100));
    expect(db.openPlays()).toEqual([expect.objectContaining({ key: "k1", seconds: 100, songId: "song:a", ended: false })]);
    expect(added).toEqual([db.openPlays()[0]]);
    rec.progress(play("k1", 130));
    expect(db.openPlays()[0].seconds).toBe(130);
    expect(finished).toEqual([]);
    rec.end(play("k1", 180, { copy: "soundcloud:sc:1" }));
    const [row] = rows(db);
    expect(row).toMatchObject({ key: "k1", seconds: 180, copy: "soundcloud:sc:1", ended: true });
    expect(finished).toEqual([{ id: row.id, key: "k1", at: 1000, songId: "song:a", copy: "soundcloud:sc:1", seconds: 180,
                                profile: "guest:Default", track: row.track }]);
    rec.end(play("k1", 190));
    expect(finished).toHaveLength(1);
    expect(added).toHaveLength(1);
  });

  it("History Off writes nothing and still finishes the play", () => {
    const { db, rec, finished, added } = rig({ history: false });
    rec.add(play("k1", 100));
    expect(db.openPlays()).toEqual([]);
    expect(db.playCount()).toBe(0);
    rec.progress(play("k1", 130));
    rec.end(play("k1", 180));
    expect(db.playCount()).toBe(0);
    expect(added).toEqual([]);
    expect(finished).toEqual([expect.objectContaining({ id: 0, key: "k1", seconds: 180, songId: "song:a" })]);
  });

  it("a play left open is finished at the next start", () => {
    const db = new LibraryDb(":memory:");
    const first = rig({ db });
    first.rec.add(play("k1", 100));
    first.rec.progress(play("k1", 130));
    const next = rig({ db });
    next.rec.closeLeftovers();
    expect(next.finished).toEqual([expect.objectContaining({ key: "k1", seconds: 130, id: rows(db)[0].id })]);
    expect(db.openPlays()).toEqual([]);
    next.rec.closeLeftovers();
    expect(next.finished).toHaveLength(1);
  });

  it("held plays finish on exit with their last seconds", () => {
    const { rec, finished } = rig({ history: false });
    rec.add(play("k1", 100));
    rec.progress(play("k1", 140));
    rec.add(play("k2", 50, { at: 2000 }));
    rec.end(play("k2", 60, { at: 2000 }));
    rec.flush();
    expect(finished.map((f) => [f.key, f.seconds, f.id])).toEqual([["k2", 60, 0], ["k1", 140, 0]]);
    rec.flush();
    expect(finished).toHaveLength(2);
  });

  it("the profile is the identity in use", () => {
    const { db, s, rec, finished } = rig();
    s.profile = "guest:Work";
    rec.add(play("k1", 100));
    s.profile = "browser:firefox";
    rec.end(play("k1", 180));
    expect(rows(db)[0].profile).toBe("guest:Work");
    expect(finished[0].profile).toBe("guest:Work");
  });

  it("a play held in memory keeps the identity and song it counted under", () => {
    const { s, rec, finished } = rig({ history: false });
    s.profile = "guest:Work";
    rec.add(play("k1", 100));
    s.profile = "browser:firefox";
    rec.end(play("k1", 180, { copy: "soundcloud:sc:1" }));
    expect(finished).toEqual([expect.objectContaining({ profile: "guest:Work", songId: "song:a", seconds: 180, copy: "soundcloud:sc:1" })]);
  });

  it("a malformed call records nothing", () => {
    const { db, rec, finished, added, logs } = rig();
    const bad: unknown[] = [null, "k1", {}, { key: "k1" }, play("", 10), play("k1", NaN), play("k1", Infinity),
      play("k1", 10, { track: { title: "no id" } }), play("k1", 10, { track: "a" }), play("k1", 10, { key: 7 })];
    for (const p of bad) { rec.add(p); rec.progress(p); rec.end(p); }
    expect(db.playCount()).toBe(0);
    expect(finished).toEqual([]);
    expect(added).toEqual([]);
    expect(logs).toHaveLength(bad.length * 3);
  });

  it("the stored track carries no derived fields", () => {
    const { db, rec, finished } = rig();
    rec.add(play("k1", 100, { track: track({
      songSources: ["youtube", "soundcloud"], songVideoId: "v", copyCount: 2, songRow: true, playable: false,
      likelyKey: "x", grouped: true, albumKey: "ytm:OLAK", albumIndex: 3, title: "t".repeat(900),
      artists: ["A".repeat(600), "B"], artistIds: ["UC1", "UC2"], songId: "song:a", channelId: "UC1" }) }));
    rec.end(play("k1", 180));
    const stored = rows(db)[0].track;
    expect(stored).toEqual({ id: "a", title: "t".repeat(500), channel: "C", duration: 200,
      thumbnail: "https://i.ytimg.com/vi/a/hq.jpg", artists: ["A".repeat(500), "B"], artistIds: ["UC1", "UC2"],
      songId: "song:a", channelId: "UC1" });
    expect(finished[0].track).toEqual(stored);
  });

  it("server art, a private link and a server page stay out of the History", () => {
    expect(storedTrack(track({ source: "jellyfin", thumbnail: "https://jf.home/Items/1/Images?api_key=s3cret",
      pageUrl: "https://jf.home/web/#/details?id=1" }), servers)).toEqual(track({ source: "jellyfin", thumbnail: undefined }));
    expect(storedTrack(track({ source: "soundcloud", thumbnail: "https://i1.sndcdn.com/a.jpg",
      pageUrl: "https://soundcloud.com/u/t/s-AbC123" }), servers))
      .toEqual(track({ source: "soundcloud", thumbnail: "https://i1.sndcdn.com/a.jpg", privateLink: true }));
    expect(storedTrack(track({ source: "p", privateLink: true }), servers).privateLink).toBe(true);
    for (const extra of [{ pageUrl: "https://example.com/t", privateLink: true }, { pageUrl: "http://example.com/t" },
                         { pageUrl: "file:///home/u/a.mp3" }, { pageUrl: "https://" + "x".repeat(600) },
                         { pageUrl: "https://on.soundcloud.com/AbCd1" }])
      expect(storedTrack(track({ source: "p", ...extra }), servers)).not.toHaveProperty("pageUrl");
    expect(storedTrack(track({ source: "soundcloud", pageUrl: "https://soundcloud.com/u/t" }), servers).pageUrl)
      .toBe("https://soundcloud.com/u/t");
    expect(storedTrack(track({ source: "p", pageUrl: "https://u:pw@example.com/t?si=abc#x" }), servers).pageUrl)
      .toBe("https://example.com/t");
    const late = (pageUrl: string) => storedTrack(track({ source: "late", thumbnail: "https://late.home/art?token=1", pageUrl }), servers);
    expect(late("https://late.home/t?token=1")).toEqual(track({ source: "late", thumbnail: undefined }));
    expect(late("https://u:pw@late.home/t")).not.toHaveProperty("pageUrl");
    expect(late("https://late.example/t").pageUrl).toBe("https://late.example/t");

    const { db, rec, finished } = rig();
    rec.add(play("k1", 100, { copy: "jellyfin:1", track: track({ source: "jellyfin",
      thumbnail: "https://jf.home/Items/1/Images?api_key=s3cret", pageUrl: "https://jf.home/web/#/details?id=1" }) }));
    rec.end(play("k1", 180, { copy: "jellyfin:1" }));
    expect(JSON.stringify(rows(db))).not.toContain("jf.home");
    expect(JSON.stringify(finished)).not.toContain("jf.home");
  });

  it("a play sent again after a sidecar restart is one play, finished once", () => {
    const db = new LibraryDb(":memory:");
    rig({ db }).rec.add(play("k1", 100));
    const next = rig({ db });
    next.rec.closeLeftovers();
    expect(next.finished.map((f) => f.seconds)).toEqual([100]);
    next.rec.add(play("k1", 130));
    expect(db.openPlays()).toEqual([expect.objectContaining({ key: "k1", seconds: 130 })]);
    next.rec.add(play("k1", 90));
    expect(db.openPlays()[0].seconds).toBe(130);
    next.rec.end(play("k1", 200));
    expect(rows(db)).toEqual([expect.objectContaining({ key: "k1", seconds: 200, ended: true })]);
    expect(next.finished).toHaveLength(1);
    expect(next.added).toEqual([]);
  });

  it("a play that ended stays ended", () => {
    const { db, rec, finished } = rig();
    rec.add(play("k1", 100));
    rec.end(play("k1", 180));
    rec.progress(play("k1", 190));
    rec.add(play("k1", 195));
    rec.end(play("k1", 200));
    expect(db.openPlays()).toEqual([]);
    expect(rows(db)).toEqual([expect.objectContaining({ seconds: 180, ended: true })]);
    const next = rig({ db });
    next.rec.closeLeftovers();
    expect([...finished, ...next.finished]).toHaveLength(1);
  });

  it("a play cleared from the History while it plays still finishes", () => {
    const { db, s, rec, finished } = rig();
    s.profile = "guest:Work";
    rec.add(play("k1", 100));
    db.clearPlays();
    s.profile = "browser:firefox";
    rec.progress(play("k1", 130));
    rec.end(play("k1", 180));
    expect(db.playCount()).toBe(0);
    expect(finished).toEqual([expect.objectContaining({ key: "k1", id: 0, seconds: 180, profile: "guest:Work" })]);
  });

  it("a written play that misses one write stays in the History", () => {
    const db = new LibraryDb(":memory:");
    let down = false;
    const fail = <T>(f: () => T) => () => { if (down) throw new Error("database is locked"); return f(); };
    const store: RecordDeps["store"] = { addPlay: (r) => fail(() => db.addPlay(r))(), openPlays: () => db.openPlays(),
      playSeconds: (...a) => fail(() => db.playSeconds(...a))(), endPlay: (...a) => fail(() => db.endPlay(...a))(),
      tx: (f) => db.tx(f) };
    const { rec, finished, logs } = rig({ db, store });
    rec.add(play("k1", 100));
    down = true;
    rec.progress(play("k1", 130));
    down = false;
    rec.progress(play("k1", 150));
    down = true;
    rec.progress(play("k1", 160));
    down = false;
    rec.end(play("k1", 180));
    expect(rows(db)).toEqual([expect.objectContaining({ key: "k1", seconds: 180, ended: true })]);
    expect(finished).toEqual([expect.objectContaining({ id: rows(db)[0].id, seconds: 180 })]);
    expect(logs).toHaveLength(2);
  });

  it("progress and end record a play the sidecar never saw", () => {
    const { db, rec, finished, added } = rig();
    rec.progress(play("k1", 140));
    expect(db.openPlays()).toEqual([expect.objectContaining({ key: "k1", seconds: 140, songId: "song:a" })]);
    rec.end(play("k2", 150, { at: 2000 }));
    expect(rows(db).find((r) => r.key === "k2")).toMatchObject({ seconds: 150, ended: true });
    expect(finished.map((f) => f.key)).toEqual(["k2"]);
    expect(added.map((r) => r.key)).toEqual(["k1", "k2"]);
  });

  it("an end that cannot be written leaves no half a play and still finishes it", () => {
    const db = new LibraryDb(":memory:");
    const store: RecordDeps["store"] = { addPlay: (r) => db.addPlay(r), playSeconds: (...a) => db.playSeconds(...a),
      openPlays: () => db.openPlays(), tx: (f) => db.tx(f), endPlay: () => { throw new Error("disk I/O error"); } };
    const { rec, finished } = rig({ db, store });
    rec.end(play("k1", 150));
    expect(db.playCount()).toBe(0);
    expect(finished).toEqual([expect.objectContaining({ key: "k1", id: 0, seconds: 150 })]);
  });

  it("a library that will not open keeps the session's plays in memory", () => {
    const closed = () => { throw new Error("the library is not open"); };
    const store: RecordDeps["store"] = { addPlay: closed, playSeconds: closed, endPlay: closed, openPlays: closed, tx: closed };
    const { rec, finished, logs } = rig({ store });
    expect(() => {
      rec.closeLeftovers();
      rec.add(play("k1", 100));
      rec.progress(play("k1", 130));
      rec.end(play("k1", 180));
      rec.add(play("k2", 40));
      rec.progress(play("k2", 70));
      rec.flush();
    }).not.toThrow();
    expect(finished.map((f) => [f.key, f.id, f.seconds])).toEqual([["k1", 0, 180], ["k2", 0, 70]]);
    expect(logs).toEqual([expect.stringContaining("the library is not open")]);
  });

  it("a play stays where it began when History is switched mid-play", () => {
    const on = rig();
    on.rec.add(play("k1", 100));
    on.s.history = false;
    on.rec.end(play("k1", 180));
    expect(rows(on.db)).toEqual([expect.objectContaining({ key: "k1", seconds: 180, ended: true })]);
    expect(on.finished).toEqual([expect.objectContaining({ id: rows(on.db)[0].id })]);

    const off = rig({ history: false });
    off.rec.add(play("k1", 100));
    off.s.history = true;
    off.rec.end(play("k1", 180));
    expect(off.db.playCount()).toBe(0);
    expect(off.finished).toEqual([expect.objectContaining({ id: 0, seconds: 180 })]);
  });

  it("the sidecar closes what a quit left open at start, finishes what it holds on exit, and answers each call", () => {
    const db = new LibraryDb(":memory:");
    rig({ db }).rec.add(play("k0", 100));
    const { rec, s, finished } = rig({ db });
    const methods = new Map<string, (p: unknown) => unknown>();
    const exits: Array<() => void> = [];
    startPlays(rec, { method: (name, fn) => methods.set(name, fn), onExit: (f) => exits.push(f) });
    expect(finished.map((f) => f.key)).toEqual(["k0"]);
    expect([...methods.keys()].sort()).toEqual(["plays/add", "plays/end", "plays/progress"]);
    s.history = false;
    expect(methods.get("plays/add")!(play("k1", 100))).toEqual({});
    expect(methods.get("plays/progress")!(play("k1", 140))).toEqual({});
    expect(methods.get("plays/end")!({ key: "bad" })).toEqual({});
    expect(finished).toHaveLength(1);
    for (const f of exits) f();
    expect(finished.map((f) => [f.key, f.seconds])).toEqual([["k0", 100], ["k1", 140]]);
  });

  it("does not count New plugin…'s Play", () => {
    const { rec, finished } = rig({ db: new LibraryDb(":memory:") });
    const methods = new Map<string, (p: unknown) => unknown>();
    const exits: Array<() => void> = [];
    startPlays(rec, { method: (name, fn) => methods.set(name, fn), onExit: (f) => exits.push(f) });
    expect(methods.get("plays/add")!({ ...play("t1", 100), copy: "_try:78_blue" })).toEqual({});
    expect(methods.get("plays/end")!({ ...play("t1", 100), copy: "_try:78_blue" })).toEqual({});
    for (const f of exits) f();
    expect(finished).toEqual([]);
  });
});
