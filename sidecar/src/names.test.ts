import { describe, it, expect, beforeEach } from "vitest";
import { scriptLanguage, withOriginalNames, chooseNames, __setWatchInfoForTest, __setAppLanguageForTest } from "./metadata";
import { setLibraryForTest, applyNameScript, getLibrary } from "./library";

// what YouTube Music answers for the Topic track of うっせぇわ, by language
const info = (hl?: string) => ({
  videoId: "Qp3b-RXtz4w", type: "ATV", cover: "",
  ...(hl === "ja" ? { title: "うっせぇわ", artist: "Ado", album: "狂言", year: 2022 }
                  : { title: "うっせぇわ - Usseewa", artist: "Ado", album: "Kyougen", year: 2022 }),
});
const enHit = { artist: "Ado", cleanTitle: "うっせぇわ - Usseewa", album: "Kyougen", source: "ytmusic" as const, confidence: 1 };
const facts = { title: "Ado - うっせぇわ (Official Video)", channel: "Ado", duration: 203 };

let asked: (string | undefined)[];
beforeEach(() => {
  asked = [];
  __setWatchInfoForTest(async (_id, hl) => { asked.push(hl); return info(hl); });
  __setAppLanguageForTest(() => "en");
});

describe("names in the original script", () => {
  it("reads the language from the song's script", () => {
    expect(scriptLanguage("うっせぇわ")).toBe("ja");
    expect(scriptLanguage("米津玄師 Lemon")).toBe("zh-TW");
    expect(scriptLanguage("강남스타일")).toBe("ko");
    expect(scriptLanguage("Группа крови")).toBe("ru");
    expect(scriptLanguage("Never Gonna Give You Up")).toBeUndefined();
  });

  it("keeps both names: one more request in the song's language", async () => {
    const r = await withOriginalNames(enHit, "Qp3b-RXtz4w", facts);
    expect(asked).toEqual(["ja"]);
    expect(r.names).toEqual({ original: { artist: "Ado", cleanTitle: "うっせぇわ", album: "狂言" },
                              app: { artist: "Ado", cleanTitle: "うっせぇわ - Usseewa", album: "Kyougen" } });
    expect(chooseNames(r, "original")).toMatchObject({ cleanTitle: "うっせぇわ", album: "狂言" });
    expect(chooseNames(r, "app")).toMatchObject({ cleanTitle: "うっせぇわ - Usseewa", album: "Kyougen" });
  });

  it("asks nothing for a Latin song or one in the app's language", async () => {
    expect(await withOriginalNames({ ...enHit, cleanTitle: "Creep", album: "Pablo Honey" }, "x",
                                   { title: "Radiohead - Creep", channel: "Radiohead" })).not.toHaveProperty("names");
    __setAppLanguageForTest(() => "ja");
    expect(await withOriginalNames(enHit, "Qp3b-RXtz4w", facts)).not.toHaveProperty("names");
    expect(asked).toEqual([]);
  });

  it("switches every tagged track when the setting flips, and leaves hand edits", async () => {
    const tagged = await withOriginalNames(enHit, "Qp3b-RXtz4w", facts);
    const t = (id: string, metadata: any) => ({ id, title: "x", channel: "Ado", duration: 1, thumbnail: "", downloaded: false, addedAt: 0, metadata });
    setLibraryForTest({ tracks: [t("a", chooseNames(tagged, "app")), t("b", { ...tagged, source: "manual", cleanTitle: "mine" })], playlists: [] } as any);
    expect(applyNameScript("original")).toBe(1);
    expect(getLibrary().tracks[0].metadata).toMatchObject({ cleanTitle: "うっせぇわ", album: "狂言" });
    expect(getLibrary().tracks[1].metadata?.cleanTitle).toBe("mine");
    expect(applyNameScript("original")).toBe(0);
    applyNameScript("app");
    expect(getLibrary().tracks[0].metadata).toMatchObject({ cleanTitle: "うっせぇわ - Usseewa", album: "Kyougen" });
  });
});
