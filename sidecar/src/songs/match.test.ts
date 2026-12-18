import { describe, it, expect, afterEach } from "vitest";
import { normText, setArtistNames } from "../tag-match";
import { normalizeSide, compareSongs, lengthApart, lengthGap, likelyKey, musicVideoTitle, pickMatch, uploaderOnly, wordsAgree, type MatchSide, type Verdict } from "./match";
import type { SongKey, StoredKey } from "./model";
import { judge, rejudge } from "./judge";

const D = (k: SongKey): StoredKey => ({ ...k, how: "declared", copy: "" });
const I = (k: SongKey): StoredKey => ({ ...k, how: "inferred", copy: "" });
const X = "USRC17607839";
const M1 = "b1a9c0e9-d987-4042-ae91-78d6a3267d69";
const M2 = "c2b8d1f0-e876-4153-bf82-89e7b4378e70";

const side = (title: string, artists: string[] = ["A"], duration: number | null = 200,
              more: Partial<MatchSide> = {}): MatchSide =>
  ({ title, artists, ...(duration !== null ? { duration } : {}), keys: [], ...more });
const cmp = (a: MatchSide, b: MatchSide): Verdict => compareSongs(normalizeSide(a), normalizeSide(b));

describe("compareSongs", () => {
  it("the same declared ISRC within 8 s is exact", () => {
    expect(cmp({ title: "Song", artists: ["A"], duration: 200, keys: [D({ kind: "isrc", value: X })] },
               { title: "Song (Official Audio)", channel: "A - Topic", duration: 206, keys: [D({ kind: "isrc", value: X })] }))
      .toEqual({ level: "exact", why: "isrc" });
  });

  it("the same ISRC with agreeing titles is exact at any length", () => {
    expect(cmp({ title: "Song", artists: ["A"], duration: 200, keys: [D({ kind: "isrc", value: X })] },
               { title: "Song (Official Audio)", channel: "A - Topic", duration: 290, keys: [D({ kind: "isrc", value: X })] }))
      .toEqual({ level: "exact", why: "isrc" });
  });

  it("the same ISRC alone is held: likely, waiting for its sound", () => {
    expect(cmp({ title: "Song", artists: ["A"], duration: 200, keys: [D({ kind: "isrc", value: X })] },
               { title: "Other", artists: ["B"], duration: 290, keys: [D({ kind: "isrc", value: X })] }))
      .toEqual({ level: "likely", why: "isrc", held: true });
  });

  it("an inferred key is never exact", () => {
    const k = [I({ kind: "isrc", value: X })];
    expect(cmp(side("Song", ["A"], 200, { keys: k }), side("Song", ["A"], 201, { keys: k })).level).toBe("likely");
    expect(cmp(side("Song", ["A"], 200, { keys: k }), side("Song", ["A"], 210, { keys: k })).level).toBe("likely");
    expect(cmp(side("Song", ["A"], 200, { keys: k }), side("Other", ["B"], 201, { keys: k })).level).toBe("none");
  });

  it("a Deezer ISRC never counts in a comparison", () => {
    const Z = (k: SongKey): StoredKey => ({ ...k, how: "deezer", copy: "" });
    const z = [Z({ kind: "isrc", value: X })], d = [D({ kind: "isrc", value: X })];
    expect(cmp(side("Song", ["A"], 200, { keys: z }), side("Other", ["B"], 200, { keys: z })).level).toBe("none");
    expect(cmp(side("Song", ["A"], 200, { keys: z }), side("Other", ["B"], 200, { keys: d })).level).toBe("none");
    expect(cmp(side("Song", ["A"], 200, { keys: z }), side("Song", ["A"], 201, { keys: z }))).toEqual({ level: "likely", why: "metadata" });
    expect(cmp(side("Song", ["A"], 200, { keys: z }), side("Song", ["A"], 201, { keys: d }))).toEqual({ level: "likely", why: "metadata" });
    expect(cmp(side("Song", ["A"], 200, { keys: d }), side("Song", ["A"], 201, { keys: z }))).toEqual({ level: "likely", why: "metadata" });
  });

  it("different declared MBIDs veto", () => {
    expect(cmp(side("Song", ["A"], 200, { keys: [D({ kind: "mbid", value: M1 })] }),
               side("Song", ["A"], 200, { keys: [D({ kind: "mbid", value: M2 })] })))
      .toEqual({ level: "none", why: "mbid differs" });
  });

  it("the same declared MBID is exact", () => {
    expect(cmp(side("Song", ["A"], 200, { keys: [D({ kind: "mbid", value: M1 })] }),
               side("Song", ["A"], 200, { keys: [D({ kind: "mbid", value: M1 })] })))
      .toEqual({ level: "exact", why: "mbid" });
  });

  it("a live take never merges with the studio song", () => {
    expect(cmp(side("Song"), side("Song (Live at Wembley)"))).toEqual({ level: "none", why: "version differs" });
    expect(cmp(side("Live Forever"), side("Live Forever - 2014 Remaster")).level).toBe("likely");
  });

  it("neutral versions are dropped", () => {
    for (const t of ["Song - 2011 Remaster", "Song (Explicit)", "Song (Album Version)"])
      expect(cmp(side(t), side("Song")).level, t).toBe("likely");
  });

  it("feat moves to artists", () => {
    expect(cmp(side("Song (feat. B)", ["A"]), side("Song", ["A, B"])).level).toBe("likely");
    expect(normalizeSide(side("Song (feat. B)", ["A"])).artists).toEqual(["a", "b"]);
  });

  it("YouTube noise and Artist - Title", () => {
    const n = normalizeSide({ title: "A - Song [Official Video] | 4K", channel: "SomeUploader", keys: [] });
    expect(n.title).toBe("song");
    expect(n.artists).toEqual(["a"]);
  });

  it("the primary artist must appear on the other side", () => {
    expect(cmp(side("Song", ["A"]), side("Song", ["B"]))).toEqual({ level: "none", why: "artist differs" });
  });

  it("an unknown length never merges", () => {
    expect(cmp(side("Song", ["A"], 200), side("Song", ["A"], null))).toEqual({ level: "none", why: "length unknown" });
  });

  it("the same title and credits are Likely at any length; sound decides past LIKELY_LENGTH_S", () => {
    for (const [a, b] of [[200, 203], [234, 228], [200, 260]])
      expect(cmp(side("Song", ["A"], a), side("Song", ["A"], b)), `${a} | ${b}`).toEqual({ level: "likely", why: "metadata" });
    const n = (d: number) => normalizeSide(side("Song", ["A"], d));
    expect(lengthApart(n(234), n(228))).toBe(true);
    expect(lengthApart(n(234), n(231))).toBe(false);
    expect(lengthApart(n(234), normalizeSide(side("Song", ["A"], null)))).toBe(false);
    expect(cmp(side("Song (Live)", ["A"], 200), side("Song", ["A"], 260))).toEqual({ level: "none", why: "version differs" });
    expect(cmp(side("Song", ["A"], 200), side("Song", ["B"], 260))).toEqual({ level: "none", why: "artist differs" });
  });

  it("a music video is no copy", () => {
    expect(cmp(side("Song"), side("Song", ["A"], 200, { videoType: "omv" }))).toEqual({ level: "none", why: "music video" });
  });

  it("a near title passes at 0.9", () => {
    expect(cmp(side("Colour"), side("Color")).level).toBe("likely");
    expect(cmp(side("Song"), side("Song Two"))).toEqual({ level: "none", why: "title differs" });
  });
});

describe("edges", () => {
  it("numbers in a title must agree", () => {
    expect(cmp(side("Song Part 1"), side("Song Part 2"))).toEqual({ level: "none", why: "title differs" });
  });

  it("a mix keeps its name", () => {
    expect(cmp(side("Song (Remix)"), side("Song - Remix")).level).toBe("likely");
    expect(cmp(side("Song (X Remix)"), side("Song (Y Remix)"))).toEqual({ level: "none", why: "version differs" });
  });

  it("a known artist before the title is dropped, a version suffix is not an artist", () => {
    expect(normalizeSide({ title: "A - Song (Official Music Video)", channel: "AVEVO", keys: [] }))
      .toMatchObject({ title: "song", artists: ["a"] });
    expect(normalizeSide({ title: "Song - 2011 Remaster", channel: "A - Topic", keys: [] }))
      .toMatchObject({ title: "song", artists: ["a"], versions: [] });
    expect(normalizeSide({ title: "Song ft. B", artists: ["A"], keys: [] }))
      .toMatchObject({ title: "song", artists: ["a", "b"] });
  });

  it("an uploader's channel is no artist", () => {
    expect(normalizeSide({ title: "Song", channel: "SomeUploader", keys: [] }).artists).toEqual([]);
  });

  it("CJK live words are versions", () => {
    expect(normalizeSide(side("曲 (ライブ)")).versions).toEqual(["live"]);
  });

  it("the same sound AcoustID is exact at any length with agreeing titles, and held alone", () => {
    const k: StoredKey[] = [{ kind: "acoustid", value: M1, how: "sound", copy: "" }];
    expect(cmp(side("Song", ["A"], 200, { keys: k }), side("Song", ["B"], 290, { keys: k })))
      .toEqual({ level: "exact", why: "acoustid" });
    expect(cmp(side("Song", ["A"], 200, { keys: k }), side("Other", ["B"], 207, { keys: k })))
      .toEqual({ level: "likely", why: "acoustid", held: true });
  });

  it("an AcoustID shared across versions is not exact", () => {
    const k: StoredKey[] = [{ kind: "acoustid", value: M1, how: "sound", copy: "" }];
    for (const other of ["Song (Instrumental)", "Song (Live)", "Song (Acoustic)"])
      expect(cmp(side("Song", ["A"], 200, { keys: k }), side(other, ["A"], 201, { keys: k })).level).not.toBe("exact");
  });
});

describe("likelyKey", () => {
  it("is title, first artist and versions", () => {
    expect(likelyKey(normalizeSide(side("Song (Acoustic) [feat. B]", ["A"])))).toBe("song|a|acoustic");
  });
});

describe("pickMatch", () => {
  it("pickMatch wants a clear winner", () => {
    const likely: Verdict = { level: "likely", why: "metadata" };
    const exact: Verdict = { level: "exact", why: "isrc" };
    expect(pickMatch([{ item: 1, verdict: likely }, { item: 2, verdict: likely }])).toBeNull();
    expect(pickMatch([{ item: 1, verdict: likely }, { item: 2, verdict: exact }])).toEqual({ item: 2, verdict: exact });
    expect(pickMatch([{ item: 1, verdict: { level: "none", why: "title differs" } }])).toBeNull();
    expect(pickMatch([])).toBeNull();
  });
});

describe("review round 1", () => {
  const apart = (a: MatchSide, b: MatchSide) => expect(cmp(a, b).level, `${a.title} | ${b.title}`).toBe("none");
  const together = (a: MatchSide, b: MatchSide) => expect(cmp(a, b).level, `${a.title} | ${b.title}`).toBe("likely");
  const s = (title: string, artist = "A", more: Partial<MatchSide> = {}) => side(title, [artist], 200, more);

  it("a version suffix never eats the title", () => {
    apart(s("Artist - Song One Live at Glastonbury", "Artist"), s("Artist - Song Two Live at Glastonbury", "Artist"));
    apart(s("Artist - First Song Acoustic", "Artist"), s("Artist - Second Song Acoustic", "Artist"));
    apart(s("Bruce Springsteen - Cover Me", "Bruce Springsteen"), s("Bruce Springsteen - Mix Up Remix", "Bruce Springsteen"));
    apart(s("Artist - Loop", "Artist"), s("Artist - Reverb", "Artist"));
    apart(s("B - Song One Live", "A"), s("B - Song Two Live", "A"));
    expect(normalizeSide({ title: "Song - 2011 Remaster", channel: "Uploader", keys: [] }))
      .toMatchObject({ title: "song", artists: [] });
  });

  it("【】 brackets carry versions", () => {
    apart(s("【LIVE】夜に駆ける", "YOASOBI"), s("夜に駆ける", "YOASOBI"));
    apart(s("【歌ってみた】夜に駆ける", "YOASOBI"), s("夜に駆ける", "YOASOBI"));
    apart(s("夜に駆ける【Piano Ver.】", "YOASOBI"), s("夜に駆ける", "YOASOBI"));
    apart(s("Song 【Remix】"), s("Song"));
    together(s("【MV】夜に駆ける", "YOASOBI"), s("夜に駆ける", "YOASOBI"));
    together(s("夜に駆ける【Official】", "YOASOBI"), s("夜に駆ける", "YOASOBI"));
  });

  it("a conflict word in the title body keeps it apart", () => {
    const studio = s("Everybody Wants to Rule the World", "Tears for Fears");
    apart(s("Everybody Wants to Rule the World Live", "Tears for Fears"), studio);
    apart(s("Everybody Wants to Rule the World Remix", "Tears for Fears"), studio);
    apart(s("Smells Like Teen Spirit / Live", "Nirvana"), s("Smells Like Teen Spirit", "Nirvana"));
    apart(s("Smells Like Teen Spirit: Live", "Nirvana"), s("Smells Like Teen Spirit", "Nirvana"));
    apart(s("Smells Like Teen Spirit Instrumental", "Nirvana"), s("Smells Like Teen Spirit", "Nirvana"));
    expect(cmp(s("Hotel California - Live On MTV, 1994", "Eagles"), s("Hotel California - 2013 Remaster", "Eagles")))
      .toEqual({ level: "none", why: "version differs" });
  });

  it("odd input never throws", () => {
    const odd = [
      { title: null, artists: null, channel: null, duration: NaN, keys: null },
      { title: "x", artists: [undefined, null, "", 42], keys: [] },
      { title: 42, keys: [] },
      { keys: [] },
    ] as unknown as MatchSide[];
    for (const o of odd) {
      const n = normalizeSide(o);
      expect(() => compareSongs(n, n)).not.toThrow();
      expect(() => likelyKey(n)).not.toThrow();
    }
    expect(normalizeSide({ title: "x", artists: [null, "B"], keys: [] } as unknown as MatchSide).artists).toEqual(["b"]);
  });

  it("empty titles never agree", () => {
    apart(s("A - Official Video"), s("A - Lyric Video"));
    apart(s("(Official Video)"), s("【MV】"));
    apart(s(""), s(""));
  });

  it("original mix, single version and noise with a year are dropped", () => {
    for (const t of ["Song (Original Mix)", "Song - Original Mix", "Song (Single Version)", "Song - Single Version",
                     "Song (Official Video 2020)", "Song M/V", "Song MV", "Song [MV]", "Song (Video Oficial)"])
      together(s(t), s("Song"));
  });

  it("a version word that means the plain one is an edit, not a version: Original, Original Version, Album Ver., Original Edit", () => {
    for (const t of ["Song (Original)", "Song - Original", "Song (Original Version)", "Song (Original Ver.)", "Song (Album Ver.)", "Song (Original Edit)",
                     "Song (Album Edit)", "Song (Original Album Version)", "Song [Original Mix]", "MIRINAE (Original Mix)"])
      together(s(t), s(t.startsWith("MIRINAE") ? "MIRINAE" : "Song"));
    expect(normalizeSide(s("曲名 (Original)"))).toMatchObject({ title: "曲名", versions: [], edits: ["original"] });
    expect(normalizeSide(s("Song (Album Ver.)"))).toMatchObject({ title: "song", versions: [], edits: ["album"] });
    for (const t of ["Song (Extended Mix)", "Song (Remix)", "Song (Original Instrumental)", "Song (Short Ver.)", "Song (Piano Ver.)",
                     "Song (Radio Edit)"])
      expect(cmp(s(t), s("Song")), t).toEqual({ level: "none", why: "version differs" });
    for (const t of ["Song (Original Key)", "Song (Edit)"])
      expect(cmp(s(t), s("Song")).why, t).toBe("title differs");
  });

  it("full-width and × credits split", () => {
    expect(normalizeSide(s("曲名", "A ＆ B")).artists).toEqual(["a", "b"]);
    expect(normalizeSide(s("曲名", "A＆B")).artists).toEqual(["a", "b"]);
    expect(normalizeSide(s("曲名", "A × B")).artists).toEqual(["a", "b"]);
  });

  it("Japanese wrappers are brackets", () => {
    expect(normalizeSide(s("曲名〈Remix〉")).versions).toEqual(["remix"]);
    expect(normalizeSide(s("曲名 ～Acoustic ver.～")).versions).toEqual(["acoustic"]);
    expect(normalizeSide(s("曲名 -Acoustic ver.-")).versions).toEqual(["acoustic"]);
    expect(normalizeSide(s("曲名 -Off Vocal-")).versions).toEqual(["offvocal"]);
    expect(normalizeSide(s("YOASOBI「夜に駆ける」"))).toMatchObject({ title: "yoasobi 夜に駆ける" });
    apart(s("曲名 -TV size-"), s("曲名"));
  });

  it("title / artist splits on a known artist or the channel", () => {
    expect(normalizeSide({ title: "【MV】夜に駆ける / YOASOBI", channel: "YOASOBI", keys: [] }))
      .toMatchObject({ title: "夜に駆ける", artists: ["yoasobi"] });
    expect(normalizeSide(s("夜に駆ける / YOASOBI", "YOASOBI")).title).toBe("夜に駆ける");
    expect(normalizeSide({ title: "【歌ってみた】曲名 / 歌い手", channel: "歌い手", keys: [] }))
      .toMatchObject({ title: "曲名", artists: ["歌い手"], versions: ["歌ってみた"] });
    expect(normalizeSide({ title: "夜に駆ける / YOASOBI", channel: "SomeUploader", keys: [] }).title).toBe("夜に駆ける yoasobi");
    apart({ title: "A - 曲名 / THE FIRST TAKE", channel: "THE FIRST TAKE", duration: 200, keys: [] }, s("曲名"));
  });

  it("a very long title compares quickly", () => {
    const big = "ab ".repeat(3000);
    const runs = Array.from({ length: 5 }, () => {
      const t0 = performance.now();
      cmp(s(big), s(big + "c"));
      return performance.now() - t0;
    });
    expect(Math.min(...runs)).toBeLessThan(200);
  });
});

describe("review round 2", () => {
  const verdict = (a: MatchSide, b: MatchSide) => cmp(a, b).level;
  const s = (title: string, artist = "A", more: Partial<MatchSide> = {}) => side(title, [artist], 200, more);
  const pairs = (list: [string, string, string?][], level: Verdict["level"]) => {
    for (const [a, b, ar] of list) expect(verdict(s(a, ar), s(b, ar)), `${a} | ${b}`).toBe(level);
  };

  it("a From/Recorded suffix before a version word is a version", () => {
    const topic = { title: "紅蓮華 - From THE FIRST TAKE", channel: "LiSA - Topic", duration: 200, keys: [] };
    expect(normalizeSide(topic)).toMatchObject({ title: "紅蓮華", versions: ["live"] });
    expect(verdict(topic, s("紅蓮華 (From THE FIRST TAKE)", "LiSA"))).toBe("likely");
    expect(verdict(topic, { title: "LiSA - 紅蓮華 / THE FIRST TAKE", channel: "THE FIRST TAKE", duration: 200, keys: [] }))
      .toBe("likely");
    expect(normalizeSide(s("Song - Recorded Live at Wembley")).versions).toEqual(["live"]);
    pairs([["Artist - Song One Live at Glastonbury", "Artist - Song Two Live at Glastonbury", "Artist"]], "none");
  });

  it("a performance after a bar is another recording: 夜に駆ける | THE HOME TAKE never joins 夜に駆ける", () => {
    const home = { title: "YOASOBI - 夜に駆ける/Yoru ni Kakeru | THE HOME TAKE", artists: ["Uzen"], artistsMayBeUploaders: true,
                   duration: 272, keys: [] };
    expect(normalizeSide(home)).toMatchObject({ artists: ["yoasobi"], versions: ["live"], uploader: ["uzen"] });
    expect(cmp(side("夜に駆ける", ["YOASOBI"], 275), home)).toEqual({ level: "none", why: "version differs" });
    expect(cmp({ title: "夜に駆ける", channel: "YOASOBI - Topic", duration: 275, keys: [] }, home).level).toBe("none");
    expect(uploaderOnly(home)).toBe(true);
    expect(uploaderOnly({ title: "Own Song", artists: ["Producer"], artistsMayBeUploaders: true, keys: [] })).toBe(false);
    expect(uploaderOnly({ ...home, artistsMayBeUploaders: undefined })).toBe(false);
    for (const t of ["紅蓮華 | THE FIRST TAKE", "Lemon | Live at Budokan 2019", "Pretender | Acoustic Session", "猫 | One Take",
                     "白日 | Studio Live", "怪物｜一発撮り", "Lemon - One Take"])
      expect(normalizeSide(s(t)).versions.length, t).toBeGreaterThan(0);
    for (const t of ["Lemon | Official Video", "Lemon | 米津玄師", "Lemon | Lyrics"]) expect(normalizeSide(s(t)).versions, t).toEqual([]);
  });

  it("an uploader's Artist - Title keeps its title", () => {
    expect(normalizeSide({ title: "Oasis - Live Forever", channel: "Uploader", keys: [] }))
      .toMatchObject({ title: "live forever", artists: ["oasis"], versions: [] });
    expect(normalizeSide({ title: "Bruce Springsteen - Cover Me", channel: "Uploader", keys: [] }))
      .toMatchObject({ title: "cover me", artists: ["bruce springsteen"], versions: [] });
  });

  it("edits are counted without spaces", () => {
    pairs([["Rock 'n' Roll Ain't Noise Pollution", "Rock and Roll Aint Noise Pollution", "AC/DC"],
           ["Bling-Bang-Bang-Born", "BlingBangBangBorn", "Creepy Nuts"]], "likely");
    pairs([["Song One Live at Glastonbury", "Song Two Live at Glastonbury"],
           ["Sgt. Pepper's Lonely Hearts Club Band", "Sergeant Pepper's Lonely Hearts Club Band"],
           ["Colour Me Your Favourite Colour", "Color Me Your Favorite Color"]], "none");
  });

  it("Japanese spelling variants fold", () => {
    pairs([["うっせぇわ", "うっせえわ", "Ado"], ["ラブソング", "ラヴソング"],
           ["残酷な天使のテーゼ", "残酷な天使のテ－ゼ"], ["残酷な天使のテーゼ", "残酷な天使のテ-ゼ"],
           ["夜に駆ける", "夜に駆ける (Yoru ni Kakeru)", "YOASOBI"], ["夜に駆ける", "Yoru ni Kakeru 夜に駆ける", "YOASOBI"],
           ["アイドル", "アイドル ～Idol～", "YOASOBI"]], "likely");
  });

  it("a full-size upload is the song, a TV size is not", () => {
    pairs([["曲名 (Full ver.)", "曲名"], ["曲名 -Full ver.-", "曲名"], ["曲名 (Full Size)", "曲名"]], "likely");
    pairs([["曲名 (TV Size)", "曲名"]], "none");
  });

  it("different Japanese songs stay apart", () => {
    pairs([["夜に駆ける", "夜に駆けろ", "YOASOBI"], ["群青", "群青日和"], ["怪物", "怪獣"], ["心臓を捧げよ", "心臓を捧げる"],
           ["君の知らない物語", "君の知らない世界"], ["ハルカ", "ハルカゼ"], ["春よ、来い", "春よ、恋"], ["花に亡霊", "花の亡霊"],
           ["アイドル", "アイドル2"], ["好きだから", "好きだった"], ["Shape of You", "Shape of You 和訳"]], "none");
  });
});

describe("review round 3", () => {
  const s = (title: string, artist = "A") => side(title, [artist], 200);
  const pairs = (list: [string, string, string?][], level: Verdict["level"]) => {
    for (const [a, b, ar] of list) expect(cmp(s(a, ar), s(b, ar)).level, `${a} | ${b}`).toBe(level);
  };

  it("a Latin bracket with a number or an edit word is no romaji", () => {
    const plain = ["(Inst.)", "(Re-recording)", "(Remake)", "(2020)", "(Take 2)", "(Duet)", "(Solo)", "(English)",
      "(Movie Edit)", "(Short)", "(TV)", "(OP)", "(Anime Size)", "(Game Size)", "(Male)", "(Opening)", "(Reprise)",
      "(Reloaded)", "(Lo-Fi)", "(Music Box)"];
    pairs(plain.map((b): [string, string] => [`曲名 ${b}`, "曲名"]), "none");
    pairs([["曲名 (Rock Arrange)", "曲名 (Jazz Arrange)"], ["曲名 (Part 1)", "曲名 (Part 2)"],
           ["曲名 (Pt. 1)", "曲名 (Pt. 2)"], ["Song (Part 1)", "Song (Part 2)"], ["Song (Short)", "Song"]], "none");
  });

  it("Japanese-ness is read after the artist is split off", () => {
    expect(cmp({ title: "米津玄師 - Lemon (Inst.)", channel: "米津玄師", duration: 200, keys: [] }, s("Lemon", "米津玄師")).level)
      .toBe("none");
    expect(cmp({ title: "米津玄師 - Lemon (Live Session Tokyo)", artists: ["米津玄師"], duration: 200, keys: [] },
               s("Lemon", "米津玄師")).level).toBe("none");
    expect(normalizeSide(s("米津玄師 - Lemon (Ichigo)", "米津玄師")).title).toBe("lemon ichigo");
  });

  it("unbracketed Latin beside a Japanese title needs the same guard", () => {
    pairs([["紅蓮華 Piano ver", "紅蓮華"], ["紅蓮華 TV ver", "紅蓮華"], ["紅蓮華 Short ver", "紅蓮華"],
           ["夜に駆ける English", "夜に駆ける"], ["夜に駆ける Part Two", "夜に駆ける"], ["怪物 Reprise", "怪物"],
           ["Re 群青", "群青"], ["群青 Remake", "群青"]], "none");
    pairs([["Idol アイドル", "アイドル", "YOASOBI"], ["Haruka ハルカ", "ハルカ", "YOASOBI"]], "likely");
  });

  it("only small vowels fold", () => {
    pairs([["さっき", "さつき"], ["びょういん", "びよういん"], ["キャラ", "キヤラ"], ["マッチ", "マツチ"]], "none");
    pairs([["うっせぇわ", "うっせえわ"], ["一ヶ月", "一ケ月"], ["ヴィーナス", "ビーナス"]], "likely");
  });
});

describe("review round 4", () => {
  const s = (title: string, artist = "A") => side(title, [artist], 200);
  const u = (title: string, channel = "Uploader"): MatchSide => ({ title, channel, duration: 200, keys: [] });
  const pairs = (list: [string, string, string?][], level: Verdict["level"]) => {
    for (const [a, b, ar] of list) expect(cmp(s(a, ar), s(b, ar)).level, `${a} | ${b}`).toBe(level);
  };

  it("lyric and translation tags are noise", () => {
    const tags = ["(English Lyrics)", "(English Translation)", "(English Subtitles)", "(Japanese Lyrics)",
      "(Lyrics Romaji/English)", "[Romaji/English Lyrics]", "(Romaji + English)", "(Lyrics + English Translation)",
      "- Lyrics Romaji English", "(歌詞付き)", "(字幕)", "[Kan/Rom/Eng Lyrics]", "[ENG SUB]"];
    pairs(tags.map((t): [string, string, string] => [`夜に駆ける ${t}`, "夜に駆ける", "YOASOBI"]), "likely");
  });

  it("weak edit words block only on their own", () => {
    pairs([["ダンスホール (Dance Hall)", "ダンスホール"], ["ラストダンス (Last Dance)", "ラストダンス"], ["ふたり (Two of Us)", "ふたり"],
           ["セルフコントロール (Self Control)", "セルフコントロール"], ["ロックンロール (Rock and Roll)", "ロックンロール"],
           ["ハッピーエンド (Happy Ending)", "ハッピーエンド"], ["ロングヘアー (Long Hair)", "ロングヘアー"],
           ["ギターと孤独と蒼い惑星 (Guitar, Loneliness and Blue Planet)", "ギターと孤独と蒼い惑星"], ["再生 (Re:birth)", "再生"],
           ["ダーリンダンス (Darling Dance)", "ダーリンダンス"]], "likely");
    pairs(["(Rock Arrange)", "(Piano ver)", "(Movie Edit)", "(Music Box)", "(Part Two)", "(Re)", "(TV)", "(Short)",
           "(Re-recording)", "(Jazz)", "(English)"].map((b): [string, string] => [`曲名 ${b}`, "曲名"]), "none");
  });

  it("venue and edition words block", () => {
    pairs(["(Orgel)", "(Rehearsal)", "(Encore)", "(Alt)", "(Alternate)", "(At Budokan)", "(At Dance Hall)", "(Tokyo Dome)",
           "(Budokan)", "(Arena)", "(Demo)", "(Unplugged)", "(Session)"].map((b): [string, string] => [`曲名 ${b}`, "曲名"]), "none");
    pairs([["曲名 Budokan", "曲名"], ["曲名 Orgel", "曲名"]], "none");
  });

  it("a year alone drops beside noise or in uploader form", () => {
    pairs([["Song (Official Music Video) [2020]", "Song"], ["Song (Lyrics) (2020)", "Song"]], "likely");
    expect(cmp(u("A - Song [Official Video] (2011)"), s("Song")).level).toBe("likely");
    expect(cmp(u("A - Song (2011)"), s("Song")).level).toBe("likely");
    expect(cmp(u("曲名 (2020)", "A - Topic"), s("曲名")).level).toBe("none");
    pairs([["Song (2011)", "Song"]], "none");
  });

  it("an artist keeps a held bracket", () => {
    expect(normalizeSide(u("아이유(IU) - 좋은 날", "IU")).artists).toEqual(["아이유 iu"]);
    expect(normalizeSide(u("Artist (UK) - Song", "Up"))).toMatchObject({ title: "song", artists: ["artist uk"] });
    expect(normalizeSide(s("Artist (UK) - Song", "Artist (UK)")).title).toBe("song");
    expect(normalizeSide(s("LiSA (Lisa) - 紅蓮華", "LiSA")).title).toBe("紅蓮華");
    expect(normalizeSide(u("ヨルシカ (Yorushika) - ただ君に晴れ", "Up")).artists).toEqual(["ヨルシカ"]);
    expect(normalizeSide(s("Song feat. Bob (Ichigo)")).artists).toEqual(["a", "bob ichigo"]);
    expect(normalizeSide(s("Song (feat. )")).title).toBe("song");
  });
});

describe("review round 5", () => {
  const s = (title: string, artist = "A") => side(title, [artist], 200);
  const u = (title: string, channel = "Uploader"): MatchSide => ({ title, channel, duration: 200, keys: [] });
  const apartFromPlain = (list: string[], base = "曲名") =>
    pairs(list.map((b): [string, string] => [b.startsWith("(") ? `${base} ${b}` : b, base]), "none");
  const pairs = (list: [string, string, string?][], level: Verdict["level"]) => {
    for (const [a, b, ar] of list) expect(cmp(s(a, ar), s(b, ar)).level, `${a} | ${b}`).toBe(level);
  };

  it("an arrangement is an edit", () => {
    apartFromPlain(["(Piano Arrangement)", "(Orchestral Arrangement)", "(Band Arrangement)", "曲名 Piano Arrangement"]);
  });

  it("a separated or joined re- edit blocks", () => {
    apartFromPlain(["(Re-record)", "(Rerecord)", "(Re-sing)", "(Re:sing)", "(Resing)", "(Re-Cut)", "(Re-Orchestrated)",
                    "(Re-Vocal)", "(Re-Produce)", "(Re Dance)", "(Re-Master)", "(Re:Zero)", "(Re-Released)"]);
    apartFromPlain(["群青 Re-record", "群青 Re:sing"], "群青");
    pairs([["再生 (Re:birth)", "再生"]], "likely");
  });

  it("performance and arrangement words block anywhere", () => {
    apartFromPlain(["(Duet with Bob)", "(Ghibli Medley)", "(String Quartet)", "(English Dub)", "(Piano Tutorial)",
                    "(Lofi Hip Hop)", "(Lo-Fi Beats)", "(Female Key)", "(CM Song)", "(Opening Theme)", "(TV Anime OP Theme)",
                    "(Jazz Night)", "(Children's Choir)", "(Music Box Lullaby)", "(Practice Track)", "(Mashup with Bob)",
                    "(Full Orchestra)", "(Solo)", "(Male)", "曲名 English Dub", "曲名 Duet with Bob"]);
    pairs([["Song (with)", "Song"]], "none");
    pairs([["ダンスホール (Dance Hall)", "ダンスホール"], ["ふたり (Two of Us)", "ふたり"], ["ラストダンス (Last Dance)", "ラストダンス"]],
          "likely");
  });

  it("the English of a katakana title is its translation", () => {
    pairs([["アンコール (Encore)", "アンコール"], ["オルゴール (Orgel)", "オルゴール"], ["リハーサル (Rehearsal)", "リハーサル"],
           ["ライブ (Live)", "ライブ"]], "likely");
    apartFromPlain(["(Encore)", "(Alt)", "(Alt Version)", "(Alt Take)"]);
    expect(normalizeSide(u("Breezeblocks - alt-J", "alt-J - Topic")).versions).toEqual([]);
  });

  it("a held bracket that repeats the artist is dropped", () => {
    expect(normalizeSide(u("LiSA (Lisa) - 紅蓮華")).artists).toEqual(["lisa"]);
    expect(cmp(u("LiSA (Lisa) - 紅蓮華"), s("紅蓮華", "LiSA")).level).toBe("likely");
    expect(cmp(u("YOASOBI (Yoasobi) - 夜に駆ける"), s("夜に駆ける", "YOASOBI")).level).toBe("likely");
    expect(normalizeSide(u("Song / Artist (UK)", "Artist - Topic")).title).toBe("song");
    expect(normalizeSide(u("夜に駆ける / YOASOBI (Yoasobi)", "YOASOBI - Topic")).title).toBe("夜に駆ける");
  });
});

describe("task 16b", () => {
  const s = (title: string, artist = "A") => side(title, [artist], 200);
  const u = (title: string, channel = "Uploader"): MatchSide => ({ title, channel, duration: 200, keys: [] });
  const level = (a: MatchSide, b: MatchSide) => cmp(a, b).level;
  const pairs = (list: [string, string, string?][], want: Verdict["level"]) => {
    for (const [a, b, ar] of list) expect(cmp(s(a, ar), s(b, ar)).level, `${a} | ${b}`).toBe(want);
  };
  const apartFromPlain = (list: string[], base = "曲名") =>
    pairs(list.map((b): [string, string] => [b.startsWith("(") ? `${base} ${b}` : b, base]), "none");

  it("a slash side's bare retry needs a country code or the artist repeated", () => {
    for (const held of ["Unreleased", "Rough", "Leaked", "Bootleg", "Raw", "Full", "Studio", "Tokyo"]) {
      const title = `Song / Artist (${held})`;
      expect(level({ ...s(title, "Artist") }, s("Song", "Artist")), title).toBe("none");
      expect(level(u(title, "Artist - Topic"), s("Song", "Artist")), `${title} on Topic`).toBe("none");
    }
    for (const code of ["UK", "US", "JP"]) expect(level(u(`Song / Artist (${code})`, "Artist - Topic"), s("Song", "Artist"))).toBe("likely");
    expect(level(u("Song / Artist (Artist)", "Artist - Topic"), s("Song", "Artist"))).toBe("likely");
    expect(level(u("夜に駆ける / YOASOBI (Original)", "YOASOBI - Topic"), s("夜に駆ける", "YOASOBI"))).toBe("likely");
  });

  it("a Latin bracket on a Japanese title drops only as a reading or a translation", () => {
    pairs([["夜に駆ける (Yoru ni Kakeru)", "夜に駆ける"], ["群青 (Gunjou)", "群青"], ["アイドル (Idol)", "アイドル"],
           ["アイドル ～Idol～", "アイドル"], ["ふたり (Two of Us)", "ふたり"], ["再生 (Re:birth)", "再生"],
           ["夜に駆ける Lyrics", "夜に駆ける"], ["夜に駆ける (Original)", "夜に駆ける"]], "likely");
    apartFromPlain(["(Snippet)", "(Unreleased)", "(Rough)", "(Preview)", "(Studio)", "(Leaked)",
                    "(Unreleased Song)", "(Leaked Snippet)", "(Studio Session)"], "夜に駆ける");
    apartFromPlain(["曲名 Studio", "曲名 Snippet"]);
  });

  it("only a named key is an edit", () => {
    pairs([["秘密の鍵 (Secret Key)", "秘密の鍵"], ["マスターキー (Master Key)", "マスターキー"]], "likely");
    apartFromPlain(["(Female Key)", "(Male Key)", "(Original Key)", "(Key)"]);
  });

  it("a katakana title's English beside it is its translation, in brackets or after a dash", () => {
    pairs([["ララバイ (Lullaby)", "ララバイ"], ["トリオ (Trio)", "トリオ"], ["レッスン (Lesson)", "レッスン"],
           ["アンコール - Encore", "アンコール"], ["アンコール / Encore", "アンコール"], ["リハーサル - Rehearsal", "リハーサル"],
           ["シャルル (Charles)", "シャルル"]], "likely");
    expect(level(u("YOASOBI - アンコール - Encore"), s("アンコール", "YOASOBI"))).toBe("likely");
    apartFromPlain(["(Lullaby)", "(Trio)", "(Lesson)", "曲名 - Encore", "(Music Box Lullaby)"]);
    pairs([["ロック (Rough)", "ロック"], ["アイドル (Studio)", "アイドル"], ["ハルカ - Live", "ハルカ"], ["ラブ (Live)", "ラブ"],
           ["アンコール (Encore Live)", "アンコール"], ["ハルカ (Rock)", "ハルカ"],
           ["ミックスジュース (Mix Juice)", "ミックスジュース"]], "none");
  });

  it("a Latin title's katakana reading beside it is the same title", () => {
    pairs([["Lemon (レモン)", "Lemon", "米津玄師"], ["Dried Flower (ドライフラワー)", "Dried Flower"],
           ["Overdose (オーバードーズ)", "オーバードーズ"], ["Idol", "アイドル"]], "likely");
    expect(level(s("米津玄師 - Lemon (レモン)", "米津玄師"), s("Lemon", "米津玄師"))).toBe("likely");
    pairs([["Lemon (ライム)", "Lemon"], ["Lemon (歌ってみた)", "Lemon"]], "none");
  });

  it("an artist's own name after a Topic title is dropped", () => {
    expect(level(u("Breezeblocks - alt-J", "alt-J - Topic"), s("Breezeblocks", "alt-J"))).toBe("likely");
    expect(level(u("Song - Artist", "Artist - Topic"), s("Song", "Artist"))).toBe("likely");
    expect(level(u("Song - Bob", "Artist - Topic"), s("Song", "Artist"))).toBe("none");
    expect(level(u("Song - Artist Remix", "Artist - Topic"), s("Song", "Artist"))).toBe("none");
  });

  it("Re-Mastered is a remaster; a Re: title is a title", () => {
    pairs([["Song (Re-Mastered)", "Song"], ["Song - Re-Mastered", "Song"], ["曲名 (Digitally Re-Mastered)", "曲名"],
           ["Re:Zero", "Re:Zero"], ["Re:Start (Official Video)", "Re:Start"], ["Re:Life", "Re:Life"],
           ["Re:Master (Remastered)", "Re:Master"]], "likely");
    expect(normalizeSide(s("Re:Mastered")).title).toBe("re mastered");
    apartFromPlain(["(Re-Master)", "(Re:Zero)", "(Re:Life)", "(Reborn)"]);
  });

  it("a Japanese name beside its reading is one artist", () => {
    for (const other of ["米津玄師", "Kenshi Yonezu"]) {
      expect(level(s("Lemon", "Kenshi Yonezu (米津玄師)"), s("Lemon", other)), other).toBe("likely");
      expect(level(s("Lemon", "米津玄師 (Kenshi Yonezu)"), s("Lemon", other)), other).toBe("likely");
    }
    expect(level(u("Kenshi Yonezu (米津玄師) - Lemon"), s("Lemon", "米津玄師"))).toBe("likely");
    expect(level(s("ギター", "Kanaria (初音ミク)"), s("ギター", "初音ミク"))).toBe("none");
    expect(level(s("ギター", "DECO*27 (初音ミク)"), s("ギター", "初音ミク"))).toBe("none");
  });

  describe("fix round 1", () => {
    it("a version word beside a kana title is its English only as a word of the closed list", () => {
      pairs([["リバー (Live)", "リバー"], ["リバー - Live", "リバー"], ["シーン (Session)", "シーン"], ["サマー (Session)", "サマー"],
             ["ソウル (Solo)", "ソウル"], ["シャドウ (Short)", "シャドウ"], ["ターン (Demo)", "ターン"], ["デモン (Demo)", "デモン"],
             ["インスタ (Inst)", "インスタ"], ["カット (Guitar)", "カット"], ["ペイン (Piano)", "ペイン"], ["スロー (Slowed)", "スロー"],
             ["ナンバー (Movie)", "ナンバー"], ["ローリング (Long)", "ローリング"], ["ダンス (Dance)", "ダンス"], ["ロック (Rock)", "ロック"],
             ["Liver (ライブ)", "Liver"], ["Shot (ショート)", "Shot"], ["Demon (デモ)", "Demon"], ["Insta (インスト)", "Insta"],
             ["Rib (ライブ)", "Rib"], ["Demon - デモ", "Demon"]], "none");
      expect(level(u("Artist - リバー (Live)"), s("リバー", "Artist"))).toBe("none");
      expect(level(u("リバー (Live)", "Artist - Topic"), s("リバー", "Artist"))).toBe("none");
      pairs([["ライブ (Live)", "ライブ"], ["ライヴ (Live)", "ライヴ"], ["Live (ライブ)", "Live"], ["カバー (Cover)", "カバー"],
             ["アンコール (Encore)", "アンコール"], ["ピアノ (Piano)", "ピアノ"]], "likely");
    });

    it("a country code is two letters", () => {
      for (const c of ["VIP", "BGM", "RAW", "OST", "EP", "LP"])
        expect(level(u(`Song / Artist (${c})`, "Artist - Topic"), s("Song", "Artist")), c).toBe("none");
      for (const c of ["UK", "US", "JP", "KR"]) expect(level(u(`Song / Artist (${c})`, "Artist - Topic"), s("Song", "Artist")), c).toBe("likely");
      expect(level(s("曲名 / アーティスト (BGM)", "アーティスト"), s("曲名", "アーティスト"))).toBe("none");
      expect(level(s("夜に駆ける / YOASOBI (Yoasobi)", "YOASOBI"), s("夜に駆ける", "YOASOBI"))).toBe("likely");
      expect(level(s("ただ君に晴れ / ヨルシカ (Yorushika)", "ヨルシカ"), s("ただ君に晴れ", "ヨルシカ"))).toBe("likely");
    });

    it("a translation never holds an edition, a part or a vocal word", () => {
      apartFromPlain(["(No Vocals)", "(Without Vocals)", "(Backing Track)", "(Piano Only)", "(Band Edition)", "(Tour Edition)",
                      "(Chorus Only)", "(Opening Theme Song)"], "夜に駆ける");
      pairs([["阿吽のビーツ (Aun no Beats)", "阿吽のビーツ"], ["真夜中のドア (Mayonaka no Door / Stay With Me)", "真夜中のドア"],
             ["Subtitle (サブタイトル)", "Subtitle"]], "likely");
    });

    it("katakana version words in 【】 are versions", () => {
      apartFromPlain(["曲名【カバー】", "曲名【リミックス】", "曲名【デモ】", "曲名【インスト】", "曲名【ピアノ】", "曲名【ショート】", "曲名【メドレー】",
                      "曲名【アコースティック】", "曲名 (カバー)"]);
    });

    it("romaji performance words are edits", () => {
      apartFromPlain(["(Hikigatari)", "(Utattemita)", "(Odottemita)", "(Ensou)", "(Midi)", "(Gassou)"]);
    });

    it("a Japanese title with its English bracket is the title written in English", () => {
      expect(level(s("怪物 (Monster)", "YOASOBI"), s("Monster", "YOASOBI"))).toBe("likely");
      expect(level(u("YOASOBI - 怪物 (Monster)"), s("Monster", "YOASOBI"))).toBe("likely");
      expect(level(s("怪物 (Monster)", "YOASOBI"), s("Monster", "Other"))).toBe("none");
      expect(level(s("怪物 (Monster)", "YOASOBI"), side("Monster", ["YOASOBI"], 230))).toBe("likely");
      expect(level(s("怪物", "YOASOBI"), s("Monster", "YOASOBI"))).toBe("none");
      for (const w of ["Live", "Remix", "Intro", "Reprise", "Prologue", "Interlude", "Epilogue", "Skit"])
        expect(level(s(`曲名 (${w})`), s(w)), w).toBe("none");
      apartFromPlain(["(Prologue)", "(Interlude)", "(Epilogue)", "(Skit)"]);
    });

    it("a kanji artist name pairs only with a reading of its length", () => {
      expect(level(s("ギター", "Harumaki Gohan (初音ミク)"), s("ギター", "初音ミク"))).toBe("none");
      expect(level(s("ギター", "Harumaki Gohan (可不)"), s("ギター", "可不"))).toBe("none");
      expect(level(u("Harumaki Gohan (初音ミク) - ギター"), s("ギター", "初音ミク"))).toBe("none");
      expect(level(s("Lemon", "Kenshi Yonezu (米津玄師)"), s("Lemon", "米津玄師"))).toBe("likely");
    });
  });

  describe("fix round 2", () => {
    it("a kanji and kana name pairs when its kana are in the reading", () => {
      expect(level(s("曲", "Hoshimachi Suisei (星街すいせい)"), s("曲", "星街すいせい"))).toBe("likely");
      expect(level(s("曲", "Tani Yuuki (谷 ゆうき)"), s("曲", "谷 ゆうき"))).toBe("likely");
      expect(level(s("ギター", "Harumaki Gohan (初音ミク)"), s("ギター", "初音ミク"))).toBe("none");
      expect(level(s("ギター", "Kanaria (初音ミク)"), s("ギター", "初音ミク"))).toBe("none");
    });

    it("a version marker is never a title in English", () => {
      for (const w of ["Original", "Raw", "Full"]) expect(level(s(`曲名 (${w})`), s(w)), w).toBe("none");
    });

    it("a tag that is also a country code is no code", () => {
      for (const c of ["AI", "DJ", "SE"])
        expect(level(u(`Song / Artist (${c})`, "Artist - Topic"), s("Song", "Artist")), c).toBe("none");
    });
  });
});

describe("an uploader and credits appended to a title", () => {
  const yt = (title: string, channel: string, duration = 269): MatchSide => ({ title, channel, duration, keys: [] });
  const sc = (title: string, artist: string, duration = 269): MatchSide => ({ title, artists: [artist], duration, keys: [] });
  const level = (a: MatchSide, b: MatchSide) => cmp(a, b).level;
  const both = (a: MatchSide, b: MatchSide, want: Verdict["level"]) => {
    expect(level(a, b), `${a.title} | ${b.title}`).toBe(want);
    expect(level(b, a), `${b.title} | ${a.title}`).toBe(want);
  };
  const manimani = yt("まにまに / 初音ミク", "r-906");

  it("a title with its producer appended after wide spaces is the song on the producer's channel", () => {
    both(manimani, sc("まにまに   初音ミク  r-906", ":>"), "likely");
    both(manimani, sc("まにまに　初音ミク　r-906", "SomeUploader"), "likely");
    both(yt("スーパーノヴァ / r-906 feat.音街ウナ", "r-906"), sc("スーパーノヴァ   音街ウナ  r-906", ":>"), "likely");
  });

  it("the producer's own upload matches the vocalist credit in the title", () => {
    both(yt("ワンダー / 初音ミク", "r-906", 180), sc("ワンダー (feat. 初音ミク)", "r-906", 180), "likely");
    both(yt("Trending Topic feat. GUMI", "d0tc0mmie"), sc("Trending Topic (feat. GUMI)", "d0tc0mmie"), "likely");
  });

  it("a re-upload with the producer before a dash is the producer's song", () => {
    both(manimani, sc("r-906 - まにまに / 初音ミク", "SomeUploader"), "likely");
    both(manimani, sc("Someone - まにまに / 初音ミク", "SomeUploader"), "none");
  });

  it("credits joined by feat. count as names", () => {
    both(yt("白日夢 / Islet feat.倚水", "tayori", 200), sc("白日夢 (feat. 倚水)", "Islet", 200), "likely");
    both(yt("曲名 / 歌愛ユキfeat.ワカナ", "sato noco", 200), sc("曲名 (feat. 歌愛ユキ & ワカナ)", "sato noco", 200), "likely");
  });

  it("a song with only featured credits is also its uploader's", () => {
    both(yt("Trending Topic feat. GUMI", "d0tc0mmie", 200), sc("Trending Topic", "d0tc0mmie", 200), "likely");
    both(yt("Trending Topic feat. GUMI", "Uploader", 200), sc("Trending Topic (feat. GUMI)", "Other", 200), "none");
    both(yt("Kikuo - UFO", "RANDOM MANIAC", 200), sc("UFO", "RANDOM MANIAC", 200), "none");
  });

  it("a singer after feat. in a slash credit is featured: another featured singer is another recording", () => {
    both(yt("Vacancy / koshumu ft. Miku", "koshumu", 160), sc("Vacancy ft. Rin", "koshumu", 160), "none");
    both(yt("Vacancy / koshumu ft. Miku", "koshumu", 160), sc("Vacancy ft. Miku", "koshumu", 160), "likely");
    both(yt("Vacancy / koshumu ft. Miku", "koshumu", 160), sc("Vacancy", "koshumu", 160), "likely");
    both(yt("曲名 / 歌愛ユキfeat.ワカナ", "sato noco", 200), sc("曲名 (feat. GUMI)", "sato noco", 200), "none");
    both(yt("Song / FTISLAND", "Uploader", 200), sc("Song", "FTISLAND", 200), "likely");
    both(yt("Song / Featherweight", "Uploader", 200), sc("Song", "Featherweight", 200), "likely");
    both(yt("Song / FTISLAND", "FTISLAND", 200), sc("Song (feat. GUMI)", "FTISLAND", 200), "likely");
  });

  it("different featured singers are different recordings", () => {
    both(yt("Song feat. GUMI", "Foo", 200), yt("Song feat. 初音ミク", "Foo", 200), "none");
    both(yt("Song feat. GUMI", "Foo", 200), sc("Song (feat. 初音ミク)", "Foo", 200), "none");
    both(yt("IAMAI (feat. メグッポイド)", "鬱P", 200), sc("IAMAI (feat. 初音ミク)", "鬱P", 200), "none");
    both(sc("Song (feat. GUMI)", "A", 200), sc("Song (feat. 初音ミク)", "A", 200), "none");
    both(yt("Song feat. GUMI", "Foo", 200), yt("Song feat. GUMI", "Bar", 200), "none");
  });

  it("a bracket after a trailing feat. stays a version", () => {
    for (const v of ["Live", "Demo", "Short", "Inst", "Remix", "Acoustic", "Cover", "Edit", "Mix", "Game", "Anime", "Studio",
                     "Rough", "Session", "Orchestra", "Piano", "Remake", "Take", "Cut", "Reprise", "Full", "Extended",
                     "Sped Up", "Slowed", "Self", "TV", "Alt", "Unplugged", "Reverb"]) {
      both(yt(`曲名 feat. 初音ミク (${v})`, "P", 200), sc("曲名", "P", 200), "none");
      both(sc(`曲名 feat. 初音ミク (${v})`, "P", 200), sc("曲名", "P", 200), "none");
    }
    both(yt("曲名 feat. 初音ミク (Original)", "P", 200), sc("曲名 feat. 初音ミク", "P", 200), "likely");
  });

  it("a slash inside a word sets off no credit, and a side's own channel is no credit for it", () => {
    both(yt("Fate/Zero", "Zero", 200), sc("Fate", "Zero", 200), "none");
    both(yt("Song  Foo", "Foo", 200), yt("Song", "Foo", 200), "none");
  });

  it("Song / Vocal - Producer: the song is the title, the vocal and the producer its credits, the producer leading", () => {
    for (const [title, song, credits] of [["おくすり飲んで寝よう / 初音ミク - もちうつね", "おくすり飲んで寝よう", ["もちうつね", "初音ミク"]],
                                          ["おくすり飲んで寝よう/初音ミク - もちうつね", "おくすり飲んで寝よう", ["もちうつね", "初音ミク"]],
                                          ["おくすり飲んで寝よう / 初音ミク, 重音テト - sato noco", "おくすり飲んで寝よう", ["sato noco", "初音ミク", "重音テト"]],
                                          ["Take medicine and go to sleep / Hatsune Miku - mochiutsune", "take medicine and go to sleep", ["mochiutsune", "hatsune miku"]]] as const)
      expect(normalizeSide(yt(title, "mochiutsune", 189)), title).toMatchObject({ title: song, artists: [...credits], uploader: ["mochiutsune"] });
    expect(normalizeSide(yt("曲名 / 歌愛ユキ feat. ワカナ - sato noco", "sato noco", 200))).toMatchObject({ title: "曲名", artists: ["sato noco", "歌愛ユキ", "ワカナ"], feats: ["ワカナ"] });
    expect(normalizeSide(yt("曲名 / 初音ミク - Remastered 2020", "P", 200)).title).toBe("曲名 初音ミク");
    expect(normalizeSide(yt("Aiobahn / ななひら - 天天天国地獄国", "Aiobahn", 234))).toMatchObject({ title: "天天天国地獄国", artists: ["aiobahn", "ななひら"] });
    expect(level(yt("おくすり飲んで寝よう / 初音ミク - もちうつね", "mochiutsune", 189), sc("おくすり飲んで寝よう", "もちうつね", 188))).toBe("likely");
  });

  it("the video and Tidal's copy link by the MBID each print takes, and Tidal's title agrees with the alias read as the song's", () => {
    const video = yt("おくすり飲んで寝よう / 初音ミク - もちうつね", "mochiutsune", 189);
    const tidal: MatchSide = { title: "Okusuri nonde neyo (feat. HATSUNE MIKU)", artists: ["もちうつね"], duration: 189, keys: [] };
    expect(level(video, tidal)).toBe("none");
    const learned: StoredKey = { kind: "mbid", value: "eaf7014d-178d-4c35-a0d0-e77e2e326f0d", how: "sound", copy: "" };
    expect(cmp({ ...video, keys: [learned] }, { ...tidal, keys: [learned] }).why).toBe("mbid");
    expect(level({ ...video, title: "Okusuri nonde neyo", artists: ["もちうつね"] }, tidal)).toBe("likely");
  });

  it("a title with many separators compares", () => {
    for (const unit of ["a  ", "A  ", "a/", "A/", "\u3042\u3000", "A\u3000"])
      for (const n of [1000, 4000]) expect(cmp(side(unit.repeat(n)), side(unit.repeat(n) + "c")).level, unit).toBe("likely");
  });

  it("a version bracket before a slash credit is no reading", () => {
    for (const v of ["Piano", "Game", "Anime", "Movie", "Raw", "Full"])
      both(yt(`曲名 (${v}) / GUMI`, "P", 200), sc("曲名", "P", 200), "none");
    both(yt("ショット (Tape)", "P", 200), sc("ショット", "P", 200), "none");
    both(sc("曲名 Alt Gumi  P", ":>", 200), yt("曲名", "P", 200), "none");
    both(yt("まにまに / GUMI", "r-906"), sc("まにまに   GUMI  r-906", ":>"), "likely");
    both(yt("夜に駆ける (Yoru ni Kakeru) / GUMI", "P", 200), sc("夜に駆ける", "P", 200), "likely");
  });

  it("a version bracket after a slash credit stays a version", () => {
    for (const v of ["Piano", "Remake", "Edit", "Orchestra", "Self", "Short"])
      both(yt(`まにまに / r-906 feat. 初音ミク (${v})`, "r-906"), sc("まにまに", "r-906"), "none");
    both(yt("分かっちゃいないね / monet feat.花隈千冬 (Piano)", "Hanakuma Chifuyu & monet", 200), sc("分かっちゃいないね", "monet", 200), "none");
    both(yt("分かっちゃいないね / monet feat.花隈千冬", "Hanakuma Chifuyu & monet", 200), sc("分かっちゃいないね", "monet", 200), "likely");
  });

  it("two uploaders never tie through featured credits", () => {
    both(yt("Song feat. GUMI", "Foo", 200), yt("Song", "Foo", 200), "none");
    both(yt("Song feat. GUMI", "Foo", 200), yt("Song feat. GUMI", "Foo", 200), "none");
    both(yt("Song feat. GUMI", "Foo", 200), sc("Song", "Foo", 200), "likely");
  });

  it("SoundCloud's answer for まにまに picks the producer's song", () => {
    const rows = [
      sc("まにまに   初音ミク  r-906", ":>", 269),
      sc("r-906 feat. 初音ミク - まにまに (ZNK Remix)【ボカコレ2022秋】", "r-906 feat. 初音ミク", 316),
      sc("【初音ミク】夢のまにまに【オリジナルMV】", "MeganeNaoki", 298),
      sc("ABM - 展示中毒 (Displayholic) feat. 初音ミク", "Yuuki Maid", 143),
      sc("r-906 - まにまに / 初音ミク (slowstoop Remix)", "r-906, slowstoop", 170),
    ];
    const pick = pickMatch(rows.map((item) => ({ item, verdict: cmp(manimani, item) })));
    expect(pick?.item).toBe(rows[0]);
  });

  it("two uploaders alone never tie", () => {
    both(yt("Song", "Foo", 200), yt("Song", "Foo", 200), "none");
    both(yt("Song", "Uploader", 200), sc("Song", "Artist", 200), "none");
  });

  it("an appended name nobody credits stays in the title", () => {
    both(manimani, sc("まにまに   初音ミク  someone", ":>"), "none");
    both(sc("Song   Foo", "Bar", 200), sc("Song", "Baz", 200), "none");
  });

  it("a name inside the title is no appended credit", () => {
    both(sc("Song for Alice", "Alice", 200), sc("Song for", "Alice", 200), "none");
    both(yt("まにまに r-906", "r-906"), sc("まにまに", "r-906"), "none");
    both(yt("Song / Part 2", "Foo", 200), sc("Song", "Foo", 200), "none");
    both(yt("Song / Remix", "Foo", 200), sc("Song", "Foo", 200), "none");
  });

  const vacancy = yt("Vacancy / koshumu ft. Miku", "koshumu", 160);
  const reupload = (title: string, duration = 160) => sc(title, "Kichirou", duration);

  it("a name before a trailing feat. is a credit when the other side gives it", () => {
    both(vacancy, reupload("Vacancy koshumu ft. Miku"), "likely");
    both(yt("Vacancy feat. Miku", "koshumu", 160), reupload("Vacancy koshumu feat. Miku"), "likely");
    both(sc("Hello World (feat. Bob)", "Alice Smith", 160), reupload("Hello World Alice Smith ft. Bob"), "likely");
    both(sc("Night Sky (feat. Bob)", "Over The City"), sc("Night Sky Over The City ft. Bob", "Fan"), "likely");
  });

  it("a name before a trailing feat. needs every singer the side features credited on the other side", () => {
    both(vacancy, reupload("Vacancy koshumu ft. Rin"), "none");
    both(yt("Vacancy", "koshumu", 160), reupload("Vacancy koshumu ft. Miku"), "none");
    both(sc("Love Song", "Alice"), sc("Love Song Alice ft. Bob", "Uploader"), "none");
    both(sc("Love Song", "Alice"), yt("Love Song Alice ft. Bob", "Uploader"), "none");
    both(yt("Song / ProducerA ft. Miku", "ProducerA"), sc("Song ProducerA ft. Rin", "UtaiteB"), "none");
  });

  it("a name before a trailing feat. is one whole credited name of 3 words at most", () => {
    both(sc("Heart of", "Glass"), sc("Heart of Glass ft. Bob", "Someone"), "none");
    both(sc("Night Sky", "Over The City"), sc("Night Sky Over The City ft. Bob", "Fan"), "none");
    both(sc("Night Sky (feat. Bob)", "Over The Big City"), sc("Night Sky Over The Big City ft. Bob", "Fan"), "none");
    both(sc("Song (feat. Bob)", "Ann & Cid"), sc("Song Ann x Cid ft. Bob", "Fan"), "none");
  });

  it("a cut credit is taken from whichever side lets the credits agree", () => {
    const a: MatchSide = { title: "Nightingale Serenade  XY", artists: ["可不"], channel: "XY", duration: 200, keys: [] };
    both(a, sc("Nightingale Serenade  可不", "XY", 200), "likely");
    const b = sc("Nightingale Serenade  可不", "Someone", 200);
    both(a, b, "none");
    expect(wordsAgree(normalizeSide(a), normalizeSide(b))).toBe(false);
  });

  it("a name before a trailing feat. that is the side's own, or nobody's, stays in the title", () => {
    both(sc("Song for", "Alice", 200), sc("Song for Alice ft. Bob", "Alice", 200), "none");
    both(sc("Song for", "Alice", 200), yt("Song for Alice ft. Bob", "Alice", 200), "none");
    both(vacancy, reupload("Vacancy someone ft. Miku"), "none");
    both(yt("Vacancy", "Uploader", 160), reupload("Vacancy koshumu ft. Miku"), "none");
    both(vacancy, reupload("Vacancy koshumu"), "none");
  });

  it("a name before a trailing feat. keeps versions and featured singers; a length past 3 s is Identity's to hear", () => {
    both(vacancy, reupload("Vacancy koshumu ft. Miku (Remix)"), "none");
    both(vacancy, reupload("Vacancy koshumu cover ft. Miku"), "none");
    both(vacancy, reupload("Vacancy koshumu ft. Miku", 170), "likely");
    both(yt("Vacancy feat. GUMI", "koshumu", 160), reupload("Vacancy koshumu ft. Miku"), "none");
  });

  it("an appended credit keeps versions", () => {
    both(manimani, sc("まにまに   初音ミク  r-906 (Remix)", ":>"), "none");
    both(manimani, sc("まにまに   初音ミク  r-906 cover", ":>"), "none");
    both(manimani, sc("まにまに   初音ミク  r-906", ":>", 280), "likely");
    both(yt("まにまに (Live) / 初音ミク", "r-906"), sc("まにまに   初音ミク  r-906", ":>"), "none");
  });
});

describe("a source whose artist field may name the uploading account", () => {
  const yt = (channel: string): MatchSide => ({ title: "Vacancy / koshumu ft. Miku", channel, duration: 161, keys: [] });
  const tidal = (flag: boolean, title = "Vacancy - koshumu feat. Hatsune Miku", artists = ["Kira Soruto"], duration = 160): MatchSide =>
    ({ title, artists, duration, keys: [], ...(flag ? { artistsMayBeUploaders: true } : {}) });
  const both = (a: MatchSide, b: MatchSide, want: Verdict["level"]) => {
    expect(cmp(a, b).level, `${a.title} | ${b.title}`).toBe(want);
    expect(cmp(b, a).level, `${b.title} | ${a.title}`).toBe(want);
  };

  it("the performers the title names are the artists and the field an uploader", () => {
    const n = normalizeSide(tidal(true));
    expect(n.title).toBe("vacancy");
    expect(n.artists).toEqual(["koshumu", "hatsune miku"]);
    expect(n.uploader).toEqual(["kira soruto"]);
    for (const channel of ["koshumu", "", "Kira Soruto"]) both(yt(channel), tidal(true), "likely");
  });

  it("an unflagged row keeps its field a credit", () => {
    expect(normalizeSide(tidal(false)).artists).toContain("kira soruto");
    expect(cmp(yt("koshumu"), tidal(false)).level).toBe("none");
  });

  it("a title naming the field, or no performer, leaves the row as it is", () => {
    for (const [title, artists] of [["Creep / Radiohead", ["Radiohead"]], ["Radiohead - Creep", ["Radiohead"]], ["Creep", ["Radiohead"]],
                                    ["Creep - Remastered 2009", ["Radiohead"]], ["Creep - Live at Glastonbury", ["Radiohead"]],
                                    ["Creep (feat. Bob)", ["Radiohead"]]] as Array<[string, string[]]>)
      expect(normalizeSide(tidal(true, title, artists)), title).toEqual(normalizeSide(tidal(false, title, artists)));
    both({ title: "Creep", artists: ["Radiohead"], duration: 238, keys: [] }, tidal(true, "Creep / Radiohead", ["Radiohead"], 238), "likely");
  });

  it("an artist before or after the dash is read whichever way the other side credits it", () => {
    const creep: MatchSide = { title: "Creep", artists: ["Radiohead"], duration: 238, keys: [] };
    both(creep, tidal(true, "Radiohead - Creep", ["Some Account"], 238), "likely");
    both(creep, tidal(true, "Creep - Radiohead", ["Some Account"], 238), "likely");
    both(creep, tidal(true, "Creep - Muse", ["Some Account"], 238), "none");
  });

  it("a cover titled with the original's name is Likely by its words; its sound keeps it apart", () => {
    both({ title: "Creep", artists: ["Radiohead"], duration: 238, keys: [] }, tidal(true, "Creep - Radiohead", ["Karen O"], 243), "likely");
  });

  it("a Japanese title's bracket that repeats it whole in Latin is a reading of the title", () => {
    const video = (channel: string): MatchSide =>
      ({ title: "Scooo-ooooooooop!! / avaraya feat. Hatsune Miku", channel, duration: 218, keys: [] });
    const upload = (inner = "Scooo-ooooooooop!! - avaraya feat. Hatsune Miku", duration = 218) =>
      tidal(true, `探o-o偵 / あばらや feat. 初音ミク (${inner})`, ["-."], duration);
    for (const channel of ["Hatsune Miku", "Unreal Vision"]) {
      both(video(channel), upload(), "likely");
      both(video(channel), upload("Another Song - avaraya feat. Hatsune Miku"), "none");
      both(video(channel), upload("Scooo-ooooooooop!! - someone feat. Hatsune Miku"), "none");
      both(video(channel), upload(undefined, 240), "likely");
    }
    expect(normalizeSide(upload()).title).toBe("探o o偵");
  });

  it("the Latin bracket is read on an unflagged row, never as a version or another song", () => {
    const side = (title: string, artists: string[]): MatchSide => ({ title, artists, duration: 261, keys: [] });
    const racing = side("Racing into the Night", ["YOASOBI"]);
    both(side("夜に駆ける / YOASOBI (Racing into the Night - YOASOBI)", ["acct"]), racing, "likely");
    for (const inner of ["Racing into the Night - YOASOBI Remix", "Racing into the Night - YOASOBI Live",
                         "Racing into the Night - YOASOBI Instrumental", "Another Song - YOASOBI"])
      both(side(`夜に駆ける / YOASOBI (${inner})`, ["acct"]), racing, "none");
    both(side("紅蓮華 / LiSA (Gurenge - LiSA English ver.)", ["acct"]), side("Gurenge", ["LiSA"]), "none");
    both(side("夜に駆ける / YOASOBI (Racing into the Night - YOASOBI)", ["acct"]), side("Racing into the Night", ["Someone Else"]), "none");
    both(side("夜に駆ける / YOASOBI (Racing into the Night - YOASOBI)", ["acct"]),
         { title: "Racing into the Night (Cover)", channel: "Someone Else", duration: 261, keys: [] }, "none");
  });
});

describe("a trailing feat. after a separator", () => {
  const n = (title: string, extra: Partial<MatchSide> = {}) => normalizeSide({ title, keys: [], duration: 160, ...extra });
  it("the words before it are a credit the other side gives", () => {
    const credited = n("Vacancy", { artists: ["koshumu", "Hatsune Miku"] });
    expect(compareSongs(n("Vacancy / koshumu ft. Miku"), credited).level).toBe("likely");
    expect(compareSongs(credited, n("Vacancy / koshumu ft. Miku", { channel: "Kira Soruto" })).level).toBe("likely");
    expect(compareSongs(n("Vacancy / someone ft. Miku"), credited).level).toBe("none");
    expect(compareSongs(n("Vacancy / koshumu ft. Miku (Remix)"), credited).level).toBe("none");
    const alice = n("Song", { artists: ["Alice"], duration: 200 });
    for (const t of ["Song / Alice ft. Bob", "Song - Alice ft. Bob"]) {
      expect(compareSongs(n(t, { channel: "Carol", duration: 200 }), alice).level, t).toBe("none");
      expect(compareSongs(alice, n(t, { channel: "Carol", duration: 200 })).level, t).toBe("none");
    }
  });
});

describe("a credit list before a title", () => {
  const raw = "Aiobahn +81 feat. ななひら & P丸様。- 天天天国地獄国 (Official Music Video)";
  const video = (title: string, more: Partial<MatchSide> = {}): MatchSide => ({ title, channel: "Aiobahn", duration: 234, keys: [], ...more });
  const recording = (duration: number): MatchSide => ({ title: "天天天国地獄国", artists: ["Aiobahn +81", "ななひら", "P丸様｡"], duration, keys: [] });

  it("the feat. names stop at the dash and the head is the credit", () => {
    for (const title of [raw, raw.replace("。- ", " - ")])
      expect(normalizeSide(video(title)), title).toMatchObject({ title: "天天天国地獄国", artists: ["aiobahn 81", "ななひら", "p丸様"], feats: ["ななひら", "p丸様"] });
    expect(normalizeSide(video(raw, { videoType: "omv" }))).toMatchObject({ title: "天天天国地獄国", artists: ["aiobahn", "aiobahn 81", "ななひら", "p丸様"] });
    expect(wordsAgree(normalizeSide(video(raw)), normalizeSide(recording(228)))).toBe(true);
    expect(cmp(video(raw), recording(234))).toEqual({ level: "likely", why: "metadata" });
    expect(cmp(video(raw), recording(228))).toEqual({ level: "likely", why: "metadata" });
    expect(lengthApart(normalizeSide(video(raw)), normalizeSide(recording(228)))).toBe(false);
    expect(lengthApart(normalizeSide(video(raw)), normalizeSide(recording(240)))).toBe(true);
  });

  it("a version, noise or the artist's own name after the dash still ends the title", () => {
    expect(normalizeSide(video("Song feat. Bob - Aiobahn", { artists: ["Aiobahn"] }))).toMatchObject({ title: "song", artists: ["aiobahn", "bob"], feats: ["bob"] });
    expect(normalizeSide(video("Song feat. Bob - Official Video"))).toMatchObject({ title: "song", artists: ["bob"], feats: ["bob"] });
    expect(normalizeSide(video("Song feat. Bob - Live"))).toMatchObject({ title: "live", artists: ["song", "bob"], feats: ["bob"] });
  });
});

describe("wordsAgree", () => {
  const n = (title: string, extra: Partial<MatchSide> = {}) => normalizeSide({ title, keys: [], ...extra });
  it("titles and credits as compareSongs reads them, whatever the lengths", () => {
    expect(wordsAgree(n("Song", { artists: ["A"], duration: 100 }), n("A - Song (Official Video)", { channel: "Someone", duration: 130 }))).toBe(true);
    expect(wordsAgree(n("Song", { artists: ["A"] }), n("Song", { channel: "A", duration: 300 }))).toBe(true);
    expect(wordsAgree(n("Song", { artists: ["A"] }), n("Another Song Entirely", { artists: ["A"] }))).toBe(false);
    expect(wordsAgree(n("Part 1", { artists: ["A"] }), n("Part 2", { artists: ["A"] }))).toBe(false);
  });
  it("one title sung by another credited artist does not agree", () => {
    expect(wordsAgree(n("曲名", { artists: ["A"], channel: "A - Topic" }), n("曲名", { artists: ["B"], channel: "B" }))).toBe(false);
    expect(wordsAgree(n("曲名", { artists: ["A"] }), n("【歌ってみた】曲名", { channel: "B" }))).toBe(false);
  });
});

describe("another name", () => {
  const BUTAI = "\u821e\u53f0\u6027\u30ca\u30cb\u30ab", KIKUO_JA = "\u304d\u304f\u304a";

  it("another name of the title agrees, and says so", () => {
    expect(cmp({ title: "Kikuo - Histrionic (Vocaloid ver.)", channel: "Kikuo", duration: 305, keys: [],
                 names: [{ title: `Kikuo - ${BUTAI} (Vocaloid ver.)` }] },
               { title: `${BUTAI} (Vocaloid ver.)`, artists: [KIKUO_JA], artistAka: [["Kikuo"]], duration: 304, keys: [] }))
      .toEqual({ level: "likely", why: "metadata", names: true });
    expect(cmp(side("Song"), side("Song", ["A"], 200, { names: [{ title: "Other" }] }))).toEqual({ level: "likely", why: "metadata" });
  });

  it("an alias without a version takes the recording's", () => {
    const theirs = (alias: string): MatchSide => ({ title: `${BUTAI} (Vocaloid ver.)`, artists: [KIKUO_JA],
      artistAka: [["Kikuo"]], duration: 304, keys: [], names: [{ title: alias }] });
    const mine: MatchSide = { title: "Kikuo - Histrionic (Vocaloid ver.)", channel: "Kikuo", duration: 305, keys: [] };
    expect(normalizeSide(theirs("Histrionic")).titles).toEqual(["histrionic"]);
    expect(cmp(mine, theirs("Histrionic"))).toEqual({ level: "likely", why: "metadata", names: true });
    expect(wordsAgree(normalizeSide(mine), normalizeSide(theirs("Histrionic")))).toBe(true);
    expect(normalizeSide(theirs("Histrionic (Live)")).titles ?? []).toEqual([]);
    expect(cmp(mine, theirs("Histrionic (Live)"))).toEqual({ level: "none", why: "title differs" });
  });

  it("another artist's name never makes the first artist", () => {
    const theirs: MatchSide = { title: "Song", artists: ["A", "B"], artistAka: [[], ["Kikuo"]], duration: 200, keys: [] };
    expect(normalizeSide(theirs).akaAll).toEqual(["kikuo"]);
    expect(cmp(side("Song", ["Kikuo"]), theirs)).toEqual({ level: "none", why: "artist differs" });
    expect(cmp(side("Song", ["Kikuo"]), { ...theirs, artistAka: [["Kikuo"], []] })).toEqual({ level: "likely", why: "metadata" });
  });

  it("an artist matched only through a stored name says so", () => {
    const mine: MatchSide = { title: BUTAI, artists: [KIKUO_JA], duration: 305, keys: [], names: [{ artists: ["Kikuo"] }] };
    expect(normalizeSide(mine).akaNames).toEqual(["kikuo"]);
    expect(normalizeSide(mine).aka).toBeUndefined();
    expect(cmp(mine, side(BUTAI, ["Kikuo"], 304))).toEqual({ level: "likely", why: "metadata", names: true });
    expect(wordsAgree(normalizeSide(mine), normalizeSide(side(BUTAI, ["Kikuo"], 304)))).toBe(true);
    expect(cmp({ ...mine, names: undefined }, side(BUTAI, ["Kikuo"], 304))).toEqual({ level: "none", why: "artist differs" });
  });

  it("a translation is no reading", () => {
    const crab = "\u6211\u611b\u4f60-\u4e0a\u6d77\u87f9-";
    expect(cmp({ title: "I love you - Shanghai Crab - / Nachoneko (cover)", channel: "Nachoneko ", duration: 112, keys: [] },
               { title: `${crab} (Wo Ai Ni -Shanghai Crab-) (music video)`, artists: ["Nachoneko"], duration: 112.274, keys: [] }))
      .toEqual({ level: "none", why: "title differs" });
  });
});

describe("an uploader's channel named for the artist", () => {
  const upload = (channel: string, title = "【ちくわ】人生マタタビ【オリジナル曲】"): MatchSide =>
    ({ title, channel, duration: 207, keys: [] });

  it("is the artist's: the channel's name is the artist's and channel words", () => {
    expect(cmp(upload("ちくわちゃんねる"), side("人生マタタビ", ["ちくわちゃん"], 207)).level).toBe("likely");
    expect(cmp(side("人生マタタビ", ["ちくわちゃん"], 207), upload("ちくわちゃんねる")).level).toBe("likely");
    expect(cmp(upload("Ado Official Channel", "唱"), side("唱", ["Ado"], 207)).level).toBe("likely");
    expect(cmp(upload("ぺこらch", "Song"), side("Song", ["ぺこら"], 207)).level).toBe("likely");
  });

  it("is never another artist's whose name starts the same", () => {
    expect(cmp(upload("ちくわちゃんねる"), side("人生マタタビ", ["ちくわぶ"], 207))).toEqual({ level: "none", why: "artist differs" });
    expect(cmp(upload("Rich", "Song"), side("Song", ["Ri"], 207))).toEqual({ level: "none", why: "artist differs" });
    expect(cmp(upload("Adoch", "Song"), side("Song", ["Ado"], 207))).toEqual({ level: "none", why: "artist differs" });
    expect(cmp(upload("Kanaria Channel", "Song"), side("Song", ["Kanariya"], 207))).toEqual({ level: "none", why: "artist differs" });
  });

  it("never ties two uploaders, nor two credited artists by channel words", () => {
    expect(cmp(upload("ちくわちゃんねる"), upload("ちくわ")).level).toBe("none");
    expect(cmp(side("Song", ["Ado Official"], 207), side("Song", ["Ado"], 207))).toEqual({ level: "none", why: "artist differs" });
  });
});

describe("an artist by another name melo stores, and a channel naming several", () => {
  const STORED = [["Kikuo", "きくお"], ["Iyowa", "いよわ"], ["Hatsune Miku", "初音ミク"], ["rusino", "ルシノ"], ["Ruri", "るり"]];
  const stored = (name: string) => STORED.find((a) => a.some((n) => normText(n) === normText(name))) ?? [];
  afterEach(() => setArtistNames(undefined));
  const upload = (title: string, channel: string, duration = 200): MatchSide => ({ title, channel, duration, keys: [] });

  it("is that artist", () => {
    setArtistNames(stored);
    expect(cmp(upload("Kikuo - UFO", "Kikuo"), side("UFO", ["きくお feat. 初音ミク"])).level).toBe("likely");
    expect(cmp(upload("SHIAWASE FOR YOU! / iyowa feat. Hatsune Miku", "Hatsune Miku & Iyowa"),
               side("SHIAWASE FOR YOU!", ["いよわ feat. 初音ミク"])).level).toBe("likely");
    expect(cmp(upload("ループザルーム", "rusino / ルシノ"), side("ループザルーム", ["ルシノ feat. 初音ミク"])).level).toBe("likely");
  });

  it("is never another artist", () => {
    setArtistNames(stored);
    expect(cmp(upload("Kikuo - UFO", "Kikuo"), side("UFO", ["いよわ"]))).toEqual({ level: "none", why: "artist differs" });
    expect(cmp(upload("ループザルーム", "rusino / ルシノ"), side("ループザルーム", ["るり"]))).toEqual({ level: "none", why: "artist differs" });
    expect(cmp(upload("Song", "Ruri & Kikuo"), side("Song", ["いよわ"]))).toEqual({ level: "none", why: "artist differs" });
    expect(cmp(side("UFO", ["Kikuo"]), side("UFO", ["Tokyo Manaka"]))).toEqual({ level: "none", why: "artist differs" });
    setArtistNames(undefined);
    expect(cmp(upload("Kikuo - UFO", "Kikuo"), side("UFO", ["きくお"]))).toEqual({ level: "none", why: "artist differs" });
  });

  it("never through a voice synth both credit beside other artists", () => {
    setArtistNames(stored);
    const iyowa = upload("SHIAWASE FOR YOU! / iyowa feat. Hatsune Miku", "Hatsune Miku & Iyowa");
    for (const credit of ["r-906 feat. 初音ミク", "DECO*27 feat. 初音ミク", "初音ミク"])
      expect(cmp(iyowa, side("SHIAWASE FOR YOU!", [credit])), credit).toEqual({ level: "none", why: "artist differs" });
    expect(cmp(upload("Song / 初音ミク", "r-906"), side("Song", ["DECO*27 feat. 初音ミク"]))).toEqual({ level: "none", why: "artist differs" });
    expect(cmp(side("Song", ["初音ミク"]), side("Song", ["初音ミク"])).level).toBe("likely");
    expect(cmp(side("Song", ["初音ミク"]), side("Song", ["GUMI"]))).toEqual({ level: "none", why: "artist differs" });
  });
});

describe("a music video's length", () => {
  const ISRC = "JPP301900376";
  const video = (title = "YOASOBI「夜に駆ける」 Official Music Video", keys: StoredKey[] = []): MatchSide =>
    ({ title, artists: ["YOASOBI"], duration: 275, keys });
  const copy = (duration: number, keys: StoredKey[] = [{ kind: "isrc", value: ISRC, how: "declared", copy: "" }]): MatchSide =>
    ({ title: "夜に駆ける", artists: ["YOASOBI"], duration, keys });
  const deezer = (how: StoredKey["how"] = "deezer"): StoredKey[] => [{ kind: "isrc", value: ISRC, how, copy: "" }];
  const tagged = (keys: StoredKey[] = []): MatchSide => ({ title: "夜に駆ける", artists: ["YOASOBI"], duration: 275, mv: true, keys });

  it("is a music video's by \"MV\" as a word or tag, or \"music video\", in any case", () => {
    for (const t of ["YOASOBI「夜に駆ける」 Official Music Video", "【MV】夜に駆ける / YOASOBI", "YOASOBI MV「夜に駆ける」", "夜に駆ける MV",
                     "夜に駆ける (music video)", "夜に駆ける [Mv]", "夜に駆けるMV", "Night Runner - MUSIC VIDEO"])
      expect(musicVideoTitle(t), t).toBe(true);
    for (const t of ["MVP", "EMV Song", "DMVs", "Smv thing", "MV2 Remix", "夜に駆ける (Official Video)", "Music Videos Vol. 2", "夜に駆ける"])
      expect(musicVideoTitle(t), t).toBe(false);
  });

  it("a copy up to 60 s shorter is the video's length; a longer one, or further off, is as far as it is", () => {
    const v = normalizeSide(video());
    expect(v.mv).toBe(true);
    expect(lengthGap(v, normalizeSide(copy(261)))).toBe(0);
    expect(lengthGap(normalizeSide(copy(261)), v)).toBe(0);
    expect(lengthGap(v, normalizeSide(copy(215)))).toBe(0);
    expect(lengthGap(v, normalizeSide(copy(214)))).toBe(61);
    expect(lengthGap(v, normalizeSide(copy(293)))).toBe(18);
    expect(lengthApart(v, normalizeSide(copy(261)))).toBe(false);
    expect(lengthApart(v, normalizeSide(copy(293)))).toBe(true);
    const plain = normalizeSide(video("YOASOBI「夜に駆ける」 MVP edition"));
    expect(plain.mv).toBeUndefined();
    expect(lengthApart(plain, normalizeSide(copy(261)))).toBe(true);
    expect(lengthApart(normalizeSide({ ...copy(275, []), mv: true }), normalizeSide(copy(261)))).toBe(false);
  });

  it("each title variant gives the 4:21 copy the video's length", () => {
    for (const t of ["【MV】夜に駆ける / YOASOBI", "YOASOBI MV「夜に駆ける」", "YOASOBI「夜に駆ける」 music video"]) {
      expect(lengthApart(normalizeSide(video(t)), normalizeSide(copy(261))), t).toBe(false);
      expect(lengthApart(normalizeSide(video(t)), normalizeSide(copy(293))), t).toBe(true);
    }
  });

  it("weighs a copy within the window as one within 3 s", () => {
    const facts = (b: MatchSide) => judge(normalizeSide(tagged()), normalizeSide(b)).facts.find((f) => f.field === "length");
    expect(facts(copy(261, []))).toMatchObject({ level: "3s" });
    expect(facts(copy(293, []))).toMatchObject({ level: "20s" });
    expect(cmp(tagged(), copy(261, []))).toEqual({ level: "likely", why: "metadata" });
  });

  it("Deezer's ISRC for the video that the copy declares is a key, within the window and with titles and credits agreeing", () => {
    expect(cmp(tagged(deezer()), copy(261))).toEqual({ level: "exact", why: "isrc" });
    expect(cmp(copy(261), tagged(deezer()))).toEqual({ level: "exact", why: "isrc" });
    expect(rejudge(judge(normalizeSide(tagged(deezer())), normalizeSide(copy(261))).facts).level).toBe("exact");
    expect(cmp(tagged(deezer()), copy(293)).level).toBe("likely");
    expect(cmp(tagged(deezer("inferred")), copy(261)).level).toBe("likely");
    expect(cmp(tagged(deezer()), copy(261, deezer("inferred"))).level).toBe("likely");
    expect(cmp(tagged(deezer()), { ...copy(261), artists: ["Ayase"] }).level).not.toBe("exact");
    expect(cmp({ ...tagged(deezer()), mv: false, duration: 262 }, copy(261)).level).toBe("likely");
  });
});
