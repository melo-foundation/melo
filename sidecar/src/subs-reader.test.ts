import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setEnv } from "./env";
import * as reader from "./subs-reader";
import { findChannels, handleUrl, parseChannelSearch } from "./subs-find";

const ch = (n: number) => "UC" + String(n).padStart(22, "x");
let dir = "";

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "melo-reader-"));
  setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
});

describe("reader state", () => {
  it("each identity keeps its own groups and seen marks", () => {
    reader.writeState("guest:A", { groups: [{ id: "g1", name: "Music", channels: [ch(1)] }], seen: { [ch(1)]: 5 }, seenItems: ["abcdefghijk"] });
    reader.writeState("none", { groups: [{ id: "g2", name: "Talk", channels: [] }] });
    expect(reader.readState("guest:A").groups.map((g) => g.name)).toEqual(["Music"]);
    expect(reader.readState("guest:A").seen[ch(1)]).toBe(5);
    expect(reader.readState("none").groups.map((g) => g.name)).toEqual(["Talk"]);
    expect(reader.readState("guest:B")).toEqual({ version: 1, groups: [], seen: {}, seenItems: [] });
    expect(readdirSync(join(dir, "subscriptions")).sort()).toEqual(["guest%3AA.reader.json", "none.reader.json"]);
  });

  it("drops what is not a channel, a nameless group and a repeated group id", () => {
    const s = reader.cleanState({ groups: [{ id: "g", name: "A", channels: [ch(1), "bad", ch(1)] }, { id: "g", name: "B" }, { id: "h", name: " " }],
                                  seen: { bad: 1, [ch(2)]: "x", [ch(3)]: 7 }, seenItems: ["no", "abcdefghijk", "abcdefghijk"] });
    expect(s.groups).toEqual([{ id: "g", name: "A", channels: [ch(1)] }]);
    expect(s.seen).toEqual({ [ch(3)]: 7 });
    expect(s.seenItems).toEqual(["abcdefghijk"]);
  });

  it("keeps each identity's feed filter, a known one only", () => {
    reader.writeState("guest:A", { groups: [], filter: "shorts" });
    reader.writeState("none", { groups: [], filter: "everything" });
    expect(reader.readState("guest:A").filter).toBe("shorts");
    expect(reader.readState("none").filter).toBeUndefined();
  });

  it("a file that will not parse reads as its backup", () => {
    reader.writeState("none", { groups: [{ id: "g", name: "Old", channels: [] }] });
    reader.writeState("none", { groups: [{ id: "g", name: "New", channels: [] }] });
    writeFileSync(join(dir, "subscriptions", "none.reader.json"), "{not json");
    expect(reader.readState("none").groups[0].name).toBe("Old");
  });

  it("follows a renamed guest profile and goes with a deleted one", () => {
    reader.writeState("guest:A", { groups: [{ id: "g", name: "Music", channels: [] }] });
    reader.renameState("guest:A", "guest:C");
    expect(reader.readState("guest:C").groups.length).toBe(1);
    expect(reader.readState("guest:A").groups.length).toBe(0);
    reader.deleteState("guest:C");
    expect(reader.readState("guest:C").groups.length).toBe(0);
  });
});

describe("add channel", () => {
  it("reads handles and channel URLs", () => {
    expect(handleUrl("@oasis")).toBe("https://www.youtube.com/@oasis");
    expect(handleUrl("https://www.youtube.com/@veritasium/videos")).toBe("https://www.youtube.com/@veritasium");
    expect(handleUrl("youtube.com/c/NASA")).toBe("https://www.youtube.com/c/NASA");
    expect(handleUrl("oasis")).toBe("");
  });

  it("an id is that channel; a handle resolves; a name searches", async () => {
    const calls: string[] = [];
    const post = async (endpoint: string, body: any) => {
      calls.push(endpoint);
      if (endpoint === "navigation/resolve_url") return { endpoint: { browseEndpoint: { browseId: ch(4) } } };
      return { contents: { a: [{ channelRenderer: { channelId: ch(5), title: { simpleText: "Five" },
                                                    thumbnail: { thumbnails: [{ url: "//yt3/x", width: 88 }] },
                                                    subscriberCountText: { simpleText: "1M subscribers" } } }] } };
    };
    expect((await findChannels("https://www.youtube.com/channel/" + ch(3), post)).map((c) => c.id)).toEqual([ch(3)]);
    expect((await findChannels("@oasis", post)).map((c) => c.id)).toEqual([ch(4)]);
    const found = await findChannels("five", post);
    expect(found).toEqual([{ id: ch(5), name: "Five", avatar: "https://yt3/x", subtitle: "1M subscribers" }]);
    expect(calls).toEqual(["navigation/resolve_url", "search"]);
    expect(parseChannelSearch({})).toEqual([]);
  });
});
