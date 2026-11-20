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
import { registerSubscriptionHandlers, linkRows, forgetLinkingForTest } from "./handlers/subscriptions";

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
  forgetLinkingForTest();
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
