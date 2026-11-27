import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setEnv } from "./env";
import * as subs from "./subscriptions";

const ch = (n: number) => "UC" + String(n).padStart(22, "x");
let dir = "";

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "melo-subs-"));
  setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
  subs.forgetListsForTest();
});

const guestA = subs.identityOf("guest", "", "A");
const guestB = subs.identityOf("guest", "", "B");
const none = subs.identityOf("none", "", "");
const firefox = subs.identityOf("browser", "firefox", "");

describe("subscription lists", () => {
  it("each guest profile and No account keep their own list, on disk", () => {
    subs.addChannel(guestA.key, { id: ch(1), name: "One" });
    subs.addChannel(none.key, { id: ch(2), name: "Two" });
    subs.forgetListsForTest();
    expect(subs.rowsFor(guestA, null).map((r) => r.id)).toEqual([ch(1)]);
    expect(subs.rowsFor(guestB, null)).toEqual([]);
    expect(subs.rowsFor(none, null).map((r) => [r.id, r.origin])).toEqual([[ch(2), "melo"]]);
    expect(readdirSync(join(dir, "subscriptions")).sort()).toEqual(["guest%3AA.json", "none.json"]);
  });

  it("the every-account list joins every identity's rows", () => {
    subs.addChannel(subs.EVERY, { id: ch(9), name: "Everywhere" });
    for (const id of [guestA, none, firefox])
      expect(subs.rowsFor(id, []).find((r) => r.id === ch(9))?.origin).toBe("every");
  });

  it("a signed-in browser shows its real list, its hides marked, then its own additions", () => {
    subs.addChannel(firefox.key, { id: ch(3), name: "Local" });
    subs.hide(firefox.key, ch(1));
    const rows = subs.rowsFor(firefox, [{ id: ch(1), name: "Real 1", addedAt: 0 }, { id: ch(2), name: "Real 2", addedAt: 0 }]);
    expect(rows.map((r) => [r.id, r.origin, r.hidden])).toEqual([
      [ch(1), "youtube", true], [ch(2), "youtube", false], [ch(3), "melo", false]]);
    expect(subs.stateOf(rows, { id: ch(1) })).toMatchObject({ subscribed: false, hidden: true, origin: "youtube" });
    subs.unhide(firefox.key, [ch(1)]);
    expect(subs.rowsFor(firefox, [{ id: ch(1), name: "Real 1", addedAt: 0 }])[0].hidden).toBe(false);
  });

  it("an artist's OAC and Topic channel are one subscription", () => {
    subs.addChannel(guestA.key, { id: ch(1), name: "Artist", ids: { oac: ch(1), topic: ch(2) } });
    expect(subs.addChannel(guestA.key, { id: ch(2), name: "Artist - Topic" })).toBe(false);
    const rows = subs.rowsFor(guestA, null);
    expect(rows.length).toBe(1);
    expect(subs.stateOf(rows, { id: ch(2) }).subscribed).toBe(true);
    expect(subs.removeChannel(guestA.key, ch(2))).toBe(true);
    expect(subs.rowsFor(guestA, null)).toEqual([]);
  });

  it("a saved protocol-relative avatar comes back absolute", () => {
    expect(subs.rowsFor(firefox, [{ id: ch(1), name: "Real", addedAt: 0, avatar: "//yt3.example.invalid/a.jpg" }])[0].avatar)
      .toBe("https://yt3.example.invalid/a.jpg");
  });

  it("refuses what is not a channel id", () => {
    expect(() => subs.addChannel(guestA.key, { id: "PL123", name: "x" })).toThrow();
  });

  it("a renamed profile keeps its list and a deleted one loses it", () => {
    subs.addChannel(guestA.key, { id: ch(1), name: "One" });
    subs.renameIdentity(guestA.key, "guest:C");
    expect(subs.rowsFor(subs.identityOf("guest", "", "C"), null).length).toBe(1);
    subs.deleteIdentity("guest:C");
    expect(existsSync(join(dir, "subscriptions", "guest%3AC.json"))).toBe(false);
  });

  it("a list file that will not parse is never saved over", () => {
    const path = join(dir, "subscriptions");
    subs.addChannel(guestA.key, { id: ch(1), name: "One" });
    writeFileSync(join(path, "guest%3AA.json"), "{torn");
    writeFileSync(join(path, "guest%3AA.json.bak"), "{torn too");
    subs.forgetListsForTest();
    expect(subs.rowsFor(guestA, null)).toEqual([]);
    subs.addChannel(guestA.key, { id: ch(2), name: "Two" });
    expect(readFileSync(join(path, "guest%3AA.json"), "utf-8")).toBe("{torn");
  });
});

describe("import and export", () => {
  it("melo's export reads back", () => {
    subs.addChannel(guestA.key, { id: ch(1), name: "One", ids: { topic: ch(5) } });
    const text = subs.exportList(guestA.key);
    expect(subs.importList(none.key, text)).toBe(1);
    expect(subs.rowsFor(none, null)[0]).toMatchObject({ id: ch(1), name: "One" });
  });

  it("reads Google Takeout, NewPipe and FreeTube exports", () => {
    const takeout = `Channel Id,Channel Url,Channel Title\n${ch(1)},http://www.youtube.com/channel/${ch(1)},One, Two\n`;
    expect(subs.parseImport(takeout)).toEqual([{ id: ch(1), name: "One, Two" }]);
    const newpipe = JSON.stringify({ app_version: "0.27", subscriptions: [{ service_id: 0, url: `https://www.youtube.com/channel/${ch(2)}`, name: "Two" }] });
    expect(subs.parseImport(newpipe)).toEqual([{ id: ch(2), name: "Two" }]);
    const freetube = [JSON.stringify({ _id: "allChannels", profileName: "All", subscriptions: [{ id: ch(3), name: "Three" }] }),
                      JSON.stringify({ _id: "x", profileName: "Music", subscriptions: [{ id: ch(3), name: "Three" }, { id: ch(4), name: "Four" }] })].join("\n");
    expect(subs.parseImport(freetube).map((c) => c.id)).toEqual([ch(3), ch(4)]);
  });
});
