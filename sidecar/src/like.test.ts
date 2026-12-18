import { describe, it, expect, vi, afterEach } from "vitest";

let jar: { domain: string; name: string; value: string }[] = [];
vi.mock("./settings", async (orig) => ({
  ...(await orig<typeof import("./settings")>()),
  loadSettings: () => ({ ui: { thumbQuality: "medium" } }),
  localePref: () => ({ hl: "en", gl: "US" }),
}));
vi.mock("./guest-cookies", async (orig) => ({
  ...(await orig<typeof import("./guest-cookies")>()),
  getGuestCookies: async () => jar,
  captureResponseCookies: () => {},
}));

import { likeRequest, setRating, parseNextResponse } from "./innertube";

const SIGNED_IN = [{ domain: ".youtube.com", name: "SAPISID", value: "abc/def" },
                   { domain: ".youtube.com", name: "SID", value: "sid" }];

function stubFetch(status: number) {
  const calls: { url: string; init: any }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any) => {
    calls.push({ url, init });
    return { ok: status >= 200 && status < 300, status, headers: new Headers(), json: async () => ({}) };
  }));
  return calls;
}

describe("the like request", () => {
  afterEach(() => { vi.unstubAllGlobals(); jar = []; });

  it("names the video as its target, on like/like, like/dislike and like/removelike", () => {
    const like = likeRequest("dQw4w9WgXcQ", "LIKE"), dislike = likeRequest("dQw4w9WgXcQ", "DISLIKE"),
          remove = likeRequest("dQw4w9WgXcQ", "INDIFFERENT");
    expect(like.path).toBe("/youtubei/v1/like/like");
    expect(dislike.path).toBe("/youtubei/v1/like/dislike");
    expect(remove.path).toBe("/youtubei/v1/like/removelike");
    for (const r of [like, dislike, remove]) {
      expect(r.body.target).toEqual({ videoId: "dQw4w9WgXcQ" });
      expect(r.body.context.client.clientName).toBe("WEB");
    }
  });

  it("goes to www.youtube.com with the account's authorization", async () => {
    jar = SIGNED_IN;
    const calls = stubFetch(200);
    await setRating("dQw4w9WgXcQ", "LIKE", "guest", "", "p");
    await setRating("dQw4w9WgXcQ", "DISLIKE", "guest", "", "p");
    await setRating("dQw4w9WgXcQ", "INDIFFERENT", "guest", "", "p");
    expect(calls.map((c) => c.url)).toEqual([
      "https://www.youtube.com/youtubei/v1/like/like?prettyPrint=false",
      "https://www.youtube.com/youtubei/v1/like/dislike?prettyPrint=false",
      "https://www.youtube.com/youtubei/v1/like/removelike?prettyPrint=false",
    ]);
    const h = calls[0].init.headers;
    expect(calls[0].init.method).toBe("POST");
    expect(h["Authorization"]).toMatch(/^SAPISIDHASH \d+_[0-9a-f]{40}$/);
    expect(h["X-Goog-AuthUser"]).toBe("0");
    expect(h["Origin"]).toBe("https://www.youtube.com");
    expect(h["Cookie"]).toContain("SAPISID=abc/def");
    for (const c of calls) expect(JSON.parse(c.init.body).target).toEqual({ videoId: "dQw4w9WgXcQ" });
  });

  it("is refused without a signed-in cookie, and nothing is sent", async () => {
    const calls = stubFetch(200);
    await expect(setRating("dQw4w9WgXcQ", "LIKE", "guest", "", "p")).rejects.toThrow(/401/);
    await expect(setRating("dQw4w9WgXcQ", "DISLIKE", "none", "", "")).rejects.toThrow(/401/);
    expect(calls.length).toBe(0);
  });

  it("fails on YouTube's refusal and on a bad id", async () => {
    jar = SIGNED_IN;
    stubFetch(401);
    await expect(setRating("dQw4w9WgXcQ", "LIKE", "guest", "", "p")).rejects.toThrow("like 401");
    stubFetch(500);
    await expect(setRating("dQw4w9WgXcQ", "INDIFFERENT", "guest", "", "p")).rejects.toThrow("like 500");
    await expect(setRating("local-1", "LIKE", "guest", "", "p")).rejects.toThrow(/video id/);
    await expect(setRating("dQw4w9WgXcQ", "LOVE" as any, "guest", "", "p")).rejects.toThrow(/rating/);
  });
});

function nextWith(likeStatus?: string) {
  const likeVm: any = { toggleButtonViewModel: { toggleButtonViewModel: {
    defaultButtonViewModel: { buttonViewModel: { title: "19M" } } } } };
  if (likeStatus) likeVm.likeStatusEntity = { key: "EgtkUXc0dzlXZ1hjUSA-KAE%3D", likeStatus };
  return { contents: { twoColumnWatchNextResults: { results: { results: { contents: [
    { videoPrimaryInfoRenderer: { videoActions: { menuRenderer: { topLevelButtons: [
      { segmentedLikeDislikeButtonViewModel: { likeButtonViewModel: { likeButtonViewModel: likeVm } } }] } } } },
  ] } } } } };
}

describe("the playing video's like state", () => {
  it("reads likeStatus from /next's like button", () => {
    expect(parseNextResponse(nextWith("LIKE")).info?.likeStatus).toBe("LIKE");
    expect(parseNextResponse(nextWith("DISLIKE")).info?.likeStatus).toBe("DISLIKE");
    expect(parseNextResponse(nextWith("INDIFFERENT")).info?.likeStatus).toBe("INDIFFERENT");
    expect(parseNextResponse(nextWith("LIKE")).info?.likes).toBe("19M");
  });
  it("is empty when the button carries none", () => {
    expect(parseNextResponse(nextWith()).info?.likeStatus).toBe("");
  });
});

import { LikeBroadcast, likeMap, rateSong, recordLike, type RateDeps } from "./plays/like";
import { songOfPlay } from "./plays/history";

function rateDeps(over: Partial<RateDeps> = {}) {
  const likes = new Map<string, { copy: string; profile: string; songId: string; rating: "like" | "dislike"; at: number }>();
  const songs = new Map<string, string>();
  const rated: [string, string][] = [], sent: { song: any; on: boolean; profile: string }[] = [], described: any[] = [];
  const writes: string[] = [];
  let inTx = 0;
  let clock = 1000;
  const d: RateDeps = {
    youtube: async (videoId, rating) => { rated.push([videoId, rating]); },
    settings: () => ({ history: true, scrobblers: {}, sendLikes: true, scrobblerLikes: {} }),
    signedIn: async () => true,
    store: {
      tx: <T>(f: () => T): T => { inTx++; try { return f(); } finally { inTx--; } },
      setLike: (copy, profile, songId, rating, at) => {
        writes.push(`${copy}=${rating}${inTx ? "" : " outside a transaction"}`);
        if (rating === "none") likes.delete(`${copy}|${profile}`);
        else likes.set(`${copy}|${profile}`, { copy, profile, songId, rating, at });
      },
      likesOf: (profile) => [...likes.values()].filter((l) => l.profile === profile)
        .map(({ copy, songId, rating, at }) => ({ copy, songId, rating, at })),
    },
    profile: () => "guest:Default",
    songOf: (copy) => songs.get(copy) ?? `song:${copy}`,
    songOfRow: (copy, stored) => songs.get(copy) ?? stored,
    describe: (f) => {
      described.push(f);
      const at = f.copy.indexOf(":");
      return { title: String(f.track.title ?? ""), artists: [], keys: [], copy: { source: f.copy.slice(0, at), id: f.copy.slice(at + 1) } as any };
    },
    liked: (song, on, profile) => { sent.push({ song, on, profile }); },
    now: () => clock++, log: () => {},
    ...over,
  };
  return { d: Object.assign(d, { keysOfSong: (songId: string) => [...songs].filter(([, x]) => x === songId).map(([k]) => k) }),
           likes, songs, rated, sent, described, writes };
}

const stateOf = (t: { id: string; source?: string }, d: Parameters<typeof likeMap>[0]) =>
  likeMap(d)[t.id.startsWith("local-") ? `downloaded:${t.id}` : `${t.source || "youtube"}:${t.id}`] ?? "";

describe("a like through the central record", () => {
  const track = { id: "dQw4w9WgXcQ", source: "youtube", title: "Never" };
  const sc = { id: "sc:12345", source: "soundcloud", title: "Never", songVideoId: "dQw4w9WgXcQ" };

  it("a like is rated on YouTube and sent to each scrobbler", async () => {
    const { d, likes, rated, sent } = rateDeps();
    expect(await rateSong({ videoId: "dQw4w9WgXcQ", rating: "LIKE", track }, d)).toEqual({ ok: true });
    expect(rated).toEqual([["dQw4w9WgXcQ", "LIKE"]]);
    expect(likes.get("youtube:dQw4w9WgXcQ|guest:Default")).toMatchObject({ songId: "song:youtube:dQw4w9WgXcQ", rating: "like" });
    expect(sent).toEqual([{ song: expect.objectContaining({ title: "Never" }), on: true, profile: "guest:Default" }]);
    await rateSong({ videoId: "dQw4w9WgXcQ", rating: "LIKE", track }, d);
    expect(sent.length).toBe(1);
  });

  it("a refused like sends nothing", async () => {
    const { d, likes, sent } = rateDeps({ youtube: async () => { throw new Error("like 401"); } });
    await expect(rateSong({ videoId: "dQw4w9WgXcQ", rating: "LIKE", track }, d)).rejects.toThrow("like 401");
    expect(likes.size).toBe(0);
    expect(sent).toEqual([]);
  });

  it("a dislike after a like unloves", async () => {
    const { d, likes, sent } = rateDeps();
    await rateSong({ videoId: "dQw4w9WgXcQ", rating: "LIKE", track }, d);
    await rateSong({ videoId: "dQw4w9WgXcQ", rating: "DISLIKE", track }, d);
    expect(sent.map((s) => s.on)).toEqual([true, false]);
    expect(likes.get("youtube:dQw4w9WgXcQ|guest:Default")?.rating).toBe("dislike");
    const other = rateDeps();
    await rateSong({ videoId: "dQw4w9WgXcQ", rating: "DISLIKE", track }, other.d);
    await rateSong({ videoId: "dQw4w9WgXcQ", rating: "INDIFFERENT", track }, other.d);
    expect(other.sent).toEqual([]);
    expect(other.likes.size).toBe(0);
  });

  it("removing a rating melo never kept unloves", async () => {
    const { d, likes, sent } = rateDeps();
    await rateSong({ videoId: "dQw4w9WgXcQ", rating: "INDIFFERENT", track, was: "LIKE" }, d);
    expect(sent.map((s) => s.on)).toEqual([false]);
    expect(likes.size).toBe(0);
  });

  it("a SoundCloud track whose song has a YouTube copy rates that video", async () => {
    const { d, likes, rated, sent } = rateDeps();
    await rateSong({ videoId: "dQw4w9WgXcQ", rating: "LIKE", track: sc }, d);
    expect(rated).toEqual([["dQw4w9WgXcQ", "LIKE"]]);
    expect(likes.has("soundcloud:sc:12345|guest:Default")).toBe(true);
    expect(sent[0].song.copy).toEqual({ source: "soundcloud", id: "sc:12345" });
  });

  it("a like is kept and sent, not rated, while likes do not go to YouTube", async () => {
    const { d, rated, sent, likes } = rateDeps({ settings: () => ({ history: true, scrobblers: {}, sendLikes: false, scrobblerLikes: {} }) });
    expect(await rateSong({ videoId: "dQw4w9WgXcQ", rating: "LIKE", track }, d)).toEqual({ ok: true });
    expect(rated).toEqual([]);
    expect(likes.size).toBe(1);
    expect(sent.length).toBe(1);
  });

  it("a like signed out, or of a song with no video, is kept and sent without YouTube", async () => {
    const out = rateDeps({ signedIn: async () => false });
    expect(await rateSong({ videoId: "dQw4w9WgXcQ", rating: "LIKE", track }, out.d)).toEqual({ ok: true });
    expect(out.rated).toEqual([]);
    expect(out.sent.map((s) => s.on)).toEqual([true]);
    const novideo = rateDeps();
    const bare = { id: "sc:999", source: "soundcloud", title: "Other" };
    expect(await rateSong({ videoId: "soundcloud:sc:999", rating: "LIKE", track: bare }, novideo.d)).toEqual({ ok: true });
    expect(novideo.rated).toEqual([]);
    expect(novideo.likes.has("soundcloud:sc:999|guest:Default")).toBe(true);
    expect(novideo.sent.length).toBe(1);
  });

  it("a like made on another profile goes to that profile's accounts", async () => {
    const { d, sent, likes } = rateDeps({ profile: () => "guest:Work" });
    await rateSong({ videoId: "dQw4w9WgXcQ", rating: "LIKE", track }, d);
    expect(sent[0].profile).toBe("guest:Work");
    expect(likes.has("youtube:dQw4w9WgXcQ|guest:Work")).toBe(true);
  });

  it("liking a merged song through two copies sends one love", async () => {
    const { d, songs, sent } = rateDeps();
    songs.set("soundcloud:sc:12345", "song:m").set("youtube:dQw4w9WgXcQ", "song:m");
    await rateSong({ videoId: "dQw4w9WgXcQ", rating: "LIKE", track: sc }, d);
    await rateSong({ videoId: "dQw4w9WgXcQ", rating: "LIKE", track }, d);
    expect(sent.map((s) => s.on)).toEqual([true]);
  });

  it("the same rating through another copy writes nothing", async () => {
    const { d, songs, writes, likes } = rateDeps();
    songs.set("soundcloud:sc:12345", "song:m").set("youtube:dQw4w9WgXcQ", "song:m");
    await rateSong({ videoId: "dQw4w9WgXcQ", rating: "LIKE", track: sc }, d);
    expect(writes).toEqual(["soundcloud:sc:12345=like"]);
    await rateSong({ videoId: "dQw4w9WgXcQ", rating: "LIKE", track }, d);
    expect(writes).toEqual(["soundcloud:sc:12345=like"]);
    await rateSong({ videoId: "dQw4w9WgXcQ", rating: "DISLIKE", track }, d);
    expect(writes.slice(1)).toEqual(["soundcloud:sc:12345=none", "youtube:dQw4w9WgXcQ=dislike"]);
    expect([...likes.keys()]).toEqual(["youtube:dQw4w9WgXcQ|guest:Default"]);
  });

  it("an import with no linked video is liked as its file, under its track's song", async () => {
    const lib = new Map([["local-12", { id: "local-12", songId: "song:m" }]]);
    const songDeps = { songOfCopy: () => undefined, apartOf: () => [], trackById: (id: string) => lib.get(id), mergeOn: () => true };
    const { d, likes, rated, sent } = rateDeps({
      songOf: (copy) => songOfPlay(copy, "", songDeps), songOfRow: (copy, stored) => songOfPlay(copy, stored, songDeps),
    });
    const file = { id: "local-12", title: "Mine" };
    await rateSong({ videoId: "", rating: "LIKE", track: file }, d);
    expect(rated).toEqual([]);
    expect(likes.get("downloaded:local-12|guest:Default")).toMatchObject({ songId: "song:m", rating: "like" });
    expect(sent.length).toBe(1);
    expect(stateOf(file, d)).toBe("LIKE");
  });

  it("an unlike through either copy clears the song", async () => {
    for (const [first, second] of [[sc, track], [track, sc]]) {
      const { d, songs, sent, likes } = rateDeps();
      songs.set("soundcloud:sc:12345", "song:m").set("youtube:dQw4w9WgXcQ", "song:m");
      await rateSong({ videoId: "dQw4w9WgXcQ", rating: "LIKE", track: first }, d);
      await rateSong({ videoId: "dQw4w9WgXcQ", rating: "INDIFFERENT", track: second }, d);
      expect(sent.map((s) => s.on)).toEqual([true, false]);
      expect(likes.size).toBe(0);
      expect(stateOf(first, d)).toBe("");
      expect(stateOf(second, d)).toBe("");
    }
  });

  it("after a Separate the like stays with the song that was pressed", async () => {
    const { d, songs } = rateDeps();
    songs.set("soundcloud:sc:12345", "song:m").set("youtube:dQw4w9WgXcQ", "song:m");
    await rateSong({ videoId: "dQw4w9WgXcQ", rating: "LIKE", track: sc }, d);
    expect(stateOf(track, d)).toBe("LIKE");
    songs.set("youtube:dQw4w9WgXcQ", "song:youtube:dQw4w9WgXcQ");
    expect(stateOf(sc, d)).toBe("LIKE");
    expect(stateOf(track, d)).toBe("");
  });

  it("the map is melo's own rating of the song, per profile", async () => {
    const { d } = rateDeps({ settings: () => ({ history: true, scrobblers: {}, sendLikes: false, scrobblerLikes: {} }) });
    expect(stateOf(track, d)).toBe("");
    await rateSong({ videoId: "dQw4w9WgXcQ", rating: "DISLIKE", track }, d);
    expect(stateOf(track, d)).toBe("DISLIKE");
    expect(stateOf(track, { ...d, profile: () => "guest:Work" })).toBe("");
  });

  it("a private link's like is described as private", async () => {
    const { d, described } = rateDeps();
    await rateSong({ videoId: "", rating: "LIKE", track: { ...sc, songVideoId: undefined, privateLink: true } }, d);
    expect(described[0].track.privateLink).toBe(true);
  });

  it("the map names every copy key of each rated song, and follows a merge", async () => {
    const { d, songs } = rateDeps();
    const keysOfSong = d.keysOfSong;
    await rateSong({ videoId: "", rating: "LIKE", track: { id: "sc:12345", source: "soundcloud" } }, d);
    expect(likeMap({ ...d, keysOfSong })).toEqual({ "soundcloud:sc:12345": "LIKE" });
    songs.set("soundcloud:sc:12345", "song:m").set("youtube:dQw4w9WgXcQ", "song:m");
    expect(likeMap({ ...d, keysOfSong })).toEqual({
      "soundcloud:sc:12345": "LIKE", "youtube:dQw4w9WgXcQ": "LIKE", "dQw4w9WgXcQ": "LIKE",
    });
    songs.set("youtube:dQw4w9WgXcQ", "song:youtube:dQw4w9WgXcQ");
    expect(likeMap({ ...d, keysOfSong })).toEqual({ "soundcloud:sc:12345": "LIKE" });
    expect(likeMap({ ...d, keysOfSong, profile: () => "guest:Work" })).toEqual({});
  });

  it("each like changes the map", async () => {
    const changed: number[] = [];
    const { d } = rateDeps({ moved: () => changed.push(1) });
    await rateSong({ videoId: "dQw4w9WgXcQ", rating: "LIKE", track }, d);
    await rateSong({ videoId: "dQw4w9WgXcQ", rating: "LIKE", track }, d);
    expect(changed.length).toBe(1);
  });

  it("an edit to Liked videos is kept and sent as a like", () => {
    const { d, likes, sent } = rateDeps();
    recordLike({ videoId: "dQw4w9WgXcQ", rating: "LIKE" }, d);
    expect(likes.has("youtube:dQw4w9WgXcQ|guest:Default")).toBe(true);
    recordLike({ videoId: "dQw4w9WgXcQ", rating: "INDIFFERENT" }, d);
    expect(sent.map((s) => s.on)).toEqual([true, false]);
  });

  it("unliking a song liked only on YouTube unloves it", async () => {
    const { d, likes, rated, sent } = rateDeps();
    await rateSong({ videoId: "dQw4w9WgXcQ", rating: "INDIFFERENT", track, was: "LIKE" }, d);
    expect(rated).toEqual([["dQw4w9WgXcQ", "INDIFFERENT"]]);
    expect(sent).toEqual([{ song: expect.objectContaining({ title: "Never" }), on: false, profile: "guest:Default" }]);
    expect(likes.size).toBe(0);
    const other = rateDeps();
    await rateSong({ videoId: "dQw4w9WgXcQ", rating: "DISLIKE", track, was: "LIKE" }, other.d);
    expect(other.sent.map((s) => s.on)).toEqual([false]);
    expect(other.likes.get("youtube:dQw4w9WgXcQ|guest:Default")?.rating).toBe("dislike");
  });

  it("melo's own rating outranks what the app showed", async () => {
    const { d, sent } = rateDeps();
    await rateSong({ videoId: "dQw4w9WgXcQ", rating: "DISLIKE", track }, d);
    await rateSong({ videoId: "dQw4w9WgXcQ", rating: "INDIFFERENT", track, was: "LIKE" }, d);
    expect(sent).toEqual([]);
    const other = rateDeps();
    await rateSong({ videoId: "dQw4w9WgXcQ", rating: "INDIFFERENT", track, was: "INDIFFERENT" }, other.d);
    await rateSong({ videoId: "dQw4w9WgXcQ", rating: "DISLIKE", track, was: "DISLIKE" }, other.d);
    expect(other.sent).toEqual([]);
  });

  it("a removal from Liked videos of a song melo never kept unloves it", () => {
    const { d, sent } = rateDeps();
    recordLike({ videoId: "dQw4w9WgXcQ", rating: "INDIFFERENT", was: "LIKE" }, d);
    expect(sent.map((s) => s.on)).toEqual([false]);
  });
});

describe("the likes map sent to the app", () => {
  const setup = () => {
    let map: Record<string, string> = { a: "LIKE" };
    const sent: unknown[] = [], timers: (() => void)[] = [];
    const b = new LikeBroadcast({
      map: () => ({ ...map }), notify: (m) => sent.push(m),
      setTimer: (fn) => { timers.push(fn); return () => {}; },
    });
    const fire = () => { while (timers.length) timers.shift()!(); };
    return { b, sent, fire, set: (m: Record<string, string>) => { map = m; } };
  };

  it("an unchanged map sends nothing", () => {
    const { b, sent, fire, set } = setup();
    expect(b.read()).toEqual({ a: "LIKE" });
    b.moved(); b.moved();
    fire();
    expect(sent).toEqual([]);
    set({ b: "DISLIKE", a: "LIKE" });
    b.moved(); fire();
    expect(sent).toEqual([{ b: "DISLIKE", a: "LIKE" }]);
    set({ a: "LIKE", b: "DISLIKE" });
    b.moved(); fire();
    expect(sent.length).toBe(1);
  });

  it("moves in one burst send once", () => {
    const { b, sent, fire, set } = setup();
    set({ c: "LIKE" });
    b.moved(); b.moved(); b.moved();
    fire();
    expect(sent).toEqual([{ c: "LIKE" }]);
  });
});

