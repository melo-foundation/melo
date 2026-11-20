import { describe, it, expect, vi, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The Subscribe state a menu shows, and what its press does, for every
// identity: one creator as YouTube Music names it (its Topic id) and as its
// subscription stands (its OAC).
const handlers = new Map<string, (p: any) => any>();
vi.mock("./rpc", () => ({
  method: (n: string, fn: (p: any) => any) => { handlers.set(n, fn); },
  notify: () => {},
  log: () => {},
}));
const settings = { cookieSource: "guest", browser: "", cookieProfile: "A", subscribeMode: "ask", ui: { thumbQuality: "medium" } };
vi.mock("./settings", async (orig) => ({
  ...(await orig<typeof import("./settings")>()),
  loadSettings: () => settings,
  localePref: () => ({ hl: "en", gl: "US" }),
}));
vi.mock("./innertube", async (orig) => ({
  ...(await orig<typeof import("./innertube")>()),
  resolveCookies: async () => [{ name: "SAPISID", value: "x" }],
  hasAuthCookie: () => true,
}));
const ytCalls: string[] = [];
vi.mock("./yt-subscriptions", async (orig) => ({
  ...(await orig<typeof import("./yt-subscriptions")>()),
  setYoutubeSubscription: async (id: string, on: boolean) => { ytCalls.push((on ? "sub " : "unsub ") + id); return true; },
}));

const ch = (n: number) => "UC" + String(n).padStart(22, "x");
const OAC = ch(1), TOPIC = ch(2);
vi.mock("./creators", async (orig) => ({
  ...(await orig<typeof import("./creators")>()),
  resolveFull: async (id: string) => {
    if (id !== OAC && id !== TOPIC) throw new Error("offline");
    return { creator: { id: OAC, kind: "artist", name: "Artist", avatar: "", ids: { channel: id, oac: OAC, topic: TOPIC, artist: TOPIC } } };
  },
}));

import { setEnv } from "./env";
import * as subs from "./subscriptions";
import * as yt from "./yt-subscriptions";
import { registerSubscriptionHandlers, linkRows, setLinkNetForTest, lookupLinks, LINK_GAP_MS, LINK_SESSION_MAX } from "./handlers/subscriptions";
import { setCreatorFetchersForTest } from "./creators";

// the lookup as YouTube Music answers it: the artist's ids, nothing for anyone else
const looked: string[] = [];
const lookup = async (id: string) => {
  looked.push(id);
  if (id !== OAC && id !== TOPIC) throw new Error("offline");
  return { channel: id, oac: OAC, topic: TOPIC, artist: TOPIC };
};

const BROWSER = "browser:firefox";
const state = async (id: string) => (await handlers.get("subs/state")!({ channel: { id } })).subscribed as boolean;
const list = async () => (await handlers.get("subs/list")!({})).rows as subs.SubscriptionRow[];
const press = async (on: boolean, target?: string) =>
  handlers.get(on ? "subs/subscribe" : "subs/unsubscribe")!({ channel: { id: TOPIC, name: "Artist" }, target });

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "melo-subs-state-"));
  setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
  subs.forgetListsForTest();
  yt.forgetYoutubeListsForTest();
  looked.length = 0;
  setLinkNetForTest({ lookup, sleep: async () => {} });
  handlers.clear(); ytCalls.length = 0;
  Object.assign(settings, { cookieSource: "guest", browser: "", subscribeMode: "ask" });
  registerSubscriptionHandlers();
});

describe("a guest's own list", () => {
  it("an entry imported without its other ids reads subscribed under them once learnt", async () => {
    subs.importList("guest:A", JSON.stringify({ format: "melo-subscriptions", version: 1, channels: [{ id: OAC, name: "Artist" }] }));
    await list();
    await linkRows(await list());
    expect(await state(TOPIC)).toBe(true);
    // the list the menus read carries them too
    expect((await list())[0].ids).toEqual({ topic: TOPIC, artist: TOPIC });
  });

  it("a subscribe takes the creator's own name over the byline it was pressed on", async () => {
    await handlers.get("subs/subscribe")!({ channel: { id: TOPIC, name: "Artist feat. Guest" }, target: "melo" });
    expect((await list())[0].name).toBe("Artist");
  });

  it("a channel that cannot be resolved is left as it is", async () => {
    subs.addChannel("guest:A", { id: ch(7), name: "Plain" });
    await linkRows(await list());
    expect(await state(ch(7))).toBe(true);
    expect(subs.unlinked(await list())).toEqual([ch(7)]);
  });
});

describe("signed in", () => {
  beforeEach(() => {
    Object.assign(settings, { cookieSource: "browser", browser: "firefox", subscribeMode: "youtube" });
    yt.storeYoutubeList(BROWSER, []);
  });
  const onYoutube = () => yt.storeYoutubeList(BROWSER, [{ id: OAC, name: "Artist", addedAt: 1 }]);
  const inMelo = () => subs.addChannel(BROWSER, { id: OAC, name: "Artist", ids: { topic: TOPIC, artist: TOPIC } });

  it("on both: subscribed, and Unsubscribe on YouTube leaves it unsubscribed in melo too", async () => {
    onYoutube(); inMelo();
    expect(await state(TOPIC)).toBe(true);
    expect((await list()).length).toBe(1);
    await press(false);
    expect(ytCalls).toEqual(["unsub " + OAC]);
    expect(await state(TOPIC)).toBe(false);
  });

  it("on both, Only in melo: Unsubscribe hides it, Subscribe brings it back", async () => {
    settings.subscribeMode = "melo";
    onYoutube(); inMelo();
    await press(false);
    expect(await state(TOPIC)).toBe(false);
    expect(ytCalls).toEqual([]);
    await press(true);
    expect(await state(TOPIC)).toBe(true);
  });

  it("on the account only: subscribed under the Topic id once linked, and unsubscribes on YouTube", async () => {
    onYoutube();
    expect(await state(TOPIC)).toBe(false);   // before its ids are learnt
    await linkRows(await list());
    expect(await state(TOPIC)).toBe(true);
    await press(false);
    expect(ytCalls).toEqual(["unsub " + OAC]);
    expect(await state(TOPIC)).toBe(false);
  });

  it("in melo only: subscribed, and Unsubscribe removes it from melo without touching YouTube", async () => {
    inMelo();
    expect(await state(TOPIC)).toBe(true);
    await press(false);
    expect(ytCalls).toEqual([]);
    expect(await state(TOPIC)).toBe(false);
  });

  it("on neither: not subscribed, and Subscribe follows the setting", async () => {
    expect(await state(TOPIC)).toBe(false);
    await press(true);
    expect(ytCalls).toEqual(["sub " + OAC]);
    expect(await state(TOPIC)).toBe(true);
    settings.subscribeMode = "ask";
    expect(await press(false)).toEqual({ ask: true });
    await press(false, "youtube");
    expect(await state(TOPIC)).toBe(false);
  });
});

describe("learning the ids", () => {
  const many = (n: number) => { for (let i = 0; i < n; i++) subs.addChannel("guest:A", { id: ch(100 + i), name: "C" + i }); };

  it("looks them up one at a time, 2 s apart", async () => {
    many(4);
    const gaps: number[] = [];
    let open = 0, most = 0;
    setLinkNetForTest({
      lookup: async (id) => { open++; most = Math.max(most, open); await Promise.resolve(); open--; looked.push(id); return {}; },
      sleep: async (ms) => { gaps.push(ms); },
    });
    await linkRows(await list());
    expect(looked.length).toBe(4);
    expect(most).toBe(1);
    expect(gaps).toEqual([LINK_GAP_MS, LINK_GAP_MS, LINK_GAP_MS]);
  });

  it("stops at the session's cap", async () => {
    many(LINK_SESSION_MAX + 5);
    setLinkNetForTest({ lookup: async (id) => { looked.push(id); return {}; }, sleep: async () => {} });
    await linkRows(await list());
    await linkRows(await list());
    expect(looked.length).toBe(LINK_SESSION_MAX);
  });

  it("asks YouTube Music once, without cookies", async () => {
    const asked: any[] = [];
    setCreatorFetchersForTest({ music: async (body, who) => { asked.push([body, who]); return {}; },
                                web: async () => { throw new Error("no web page"); } });
    expect(await lookupLinks(OAC)).toEqual({ channel: OAC });
    expect(asked).toEqual([[{ browseId: OAC }, ["none", "", ""]]]);
    setCreatorFetchersForTest(null);
  });

  it("a channel YouTube Music has no page for is settled, not retried", async () => {
    setCreatorFetchersForTest({ music: async () => { throw new Error("YouTube Music browse failed: 400 Bad Request"); } });
    expect(await lookupLinks(ch(7))).toBeNull();
    setCreatorFetchersForTest(null);
  });

  it("failures come back after one to two hours, spread out", async () => {
    many(2);
    const t0 = Date.now();
    const rnd = vi.spyOn(Math, "random").mockReturnValueOnce(0).mockReturnValueOnce(0.9);
    setLinkNetForTest({ lookup: async (id) => { looked.push(id); throw new Error("offline"); }, sleep: async () => {} });
    await linkRows(await list());
    rnd.mockRestore();
    expect(looked.length).toBe(2);
    const now = vi.spyOn(Date, "now");
    now.mockReturnValue(t0 + 59 * 60_000);
    await linkRows(await list());
    expect(looked.length).toBe(2);
    now.mockReturnValue(t0 + 61 * 60_000);
    await linkRows(await list());
    expect(looked.slice(2)).toEqual([ch(100)]);
    now.mockReturnValue(t0 + 115 * 60_000);
    await linkRows(await list());
    expect(looked.slice(3)).toEqual([ch(101)]);
    now.mockRestore();
  });

  it("a refusal ends the run", async () => {
    many(3);
    setLinkNetForTest({ lookup: async (id) => { looked.push(id); throw new Error("YouTube Music browse failed: 429 Too Many Requests"); }, sleep: async () => {} });
    await linkRows(await list());
    await linkRows(await list());
    expect(looked.length).toBe(1);
  });
});

describe("unsubscribe under learnt ids", () => {
  it("a copy kept under the Topic id goes with an Unsubscribe naming the OAC", () => {
    subs.addChannel("guest:A", { id: TOPIC, name: "Artist" });
    subs.setLinks(TOPIC, { oac: OAC });
    expect(subs.removeChannel("guest:A", OAC)).toBe(true);
    expect(subs.getList("guest:A").channels).toEqual([]);
  });

  it("signed in, a melo copy under the Topic id does not come back after Unsubscribe on YouTube", async () => {
    Object.assign(settings, { cookieSource: "browser", browser: "firefox", subscribeMode: "youtube" });
    yt.storeYoutubeList(BROWSER, [{ id: OAC, name: "Artist", addedAt: 1 }]);
    subs.addChannel(BROWSER, { id: TOPIC, name: "Artist" });
    subs.setLinks(TOPIC, { oac: OAC });
    subs.setLinks(OAC, { topic: TOPIC });
    expect(await state(TOPIC)).toBe(true);
    await handlers.get("subs/unsubscribe")!({ channel: { id: OAC, name: "Artist" } });
    expect(ytCalls).toEqual(["unsub " + OAC]);
    expect(await state(TOPIC)).toBe(false);
    expect(await state(OAC)).toBe(false);
  });

  // the every-account list changes only from its own row: an Unsubscribe of
  // the account's or melo's copy leaves it, and the next one, of the every row, removes it
  it("an every-account copy stays until its own row is unsubscribed", async () => {
    subs.addChannel("guest:A", { id: OAC, name: "Artist" });
    subs.addChannel(subs.EVERY, { id: OAC, name: "Artist" });
    const off = () => handlers.get("subs/unsubscribe")!({ channel: { id: OAC, name: "Artist" } });
    await off();
    expect((await list()).map((r) => r.origin)).toEqual(["every"]);
    await off();
    expect(await list()).toEqual([]);
  });
});

describe("links.json", () => {
  it("drops the links of channels no identity lists", () => {
    subs.addChannel("guest:A", { id: OAC, name: "Artist" });
    subs.addChannel("guest:B", { id: ch(7), name: "Gone" });
    subs.setLinks(OAC, { topic: TOPIC });
    subs.setLinks(ch(7), {});
    subs.deleteIdentity("guest:B");
    subs.forgetListsForTest();
    expect(subs.unlinked([{ id: ch(7) }])).toEqual([ch(7)]);
    expect(subs.unlinked([{ id: OAC }])).toEqual([]);
  });
});

