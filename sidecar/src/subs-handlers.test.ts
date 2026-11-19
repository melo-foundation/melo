import { describe, it, expect, vi, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const handlers = new Map<string, (p: any) => any>();
const notes: Array<{ method: string; params: any }> = [];
const logs: string[] = [];
vi.mock("./rpc", () => ({
  method: (n: string, fn: (p: any) => any) => { handlers.set(n, fn); },
  notify: (method: string, params: unknown) => { notes.push({ method, params }); },
  log: (...a: unknown[]) => { logs.push(a.map(String).join(" ")); },
}));
vi.mock("./settings", async (orig) => ({
  ...(await orig<typeof import("./settings")>()),
  loadSettings: () => ({ cookieSource: "guest", browser: "", cookieProfile: "A", subscribeMode: "melo", ui: { thumbQuality: "medium" } }),
  localePref: () => ({ hl: "en", gl: "US" }),
}));

import { setEnv } from "./env";
import * as feed from "./feed";
import * as subs from "./subscriptions";
import { registerSubscriptionHandlers } from "./handlers/subscriptions";

const ch = (n: number) => "UC" + String(n).padStart(22, "x");
const flush = () => new Promise((ok) => setTimeout(ok, 0));

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "melo-subs-h-"));
  setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
  subs.forgetListsForTest();
  feed.forgetFeedStateForTest();
  handlers.clear(); notes.length = 0; logs.length = 0;
  registerSubscriptionHandlers();
  subs.addChannel(subs.identityOf("guest", "", "A").key, { id: ch(1), name: "One" });
});

describe("subs/feed with refresh", () => {
  it("says refreshing in its reply, and announces the end", async () => {
    let release = () => {};
    const gate = new Promise<void>((ok) => { release = ok; });
    feed.setFeedNet({ rss: async () => { await gate; return { status: 200, text: "<feed></feed>" }; }, videosTab: async () => null,
                      sleep: async () => {} });
    const r = await handlers.get("subs/feed")!({ refresh: true });
    expect(r.refreshing).toBe(true);
    release();
    for (let i = 0; i < 20 && !notes.length; i++) await flush();
    expect(notes.map((n) => n.method)).toEqual(["subs/feedChanged"]);
    expect((await handlers.get("subs/feed")!({})).refreshing).toBe(false);
  });

  it("logs one line a refresh: asked, answered, failed and why, items, time", async () => {
    feed.setFeedNet({ rss: async () => ({ status: 404, text: "" }), videosTab: async () => null, sleep: async () => {} });
    await handlers.get("subs/refresh")!({ force: true });
    expect(logs).toEqual([expect.stringMatching(
      /^\[subs\] refresh guest:A: 1 channels, 1 asked, 0 answered, 1 failed \(404, Videos tab failed ×1: UCx+1\), 0 not due, 0 items, 0 new, 0 filled, in \d+\.\d s$/)]);
  });
});

describe("subs/feed with nothing due", () => {
  it("starts no refresh and says so", async () => {
    feed.setFeedNet({ rss: async () => ({ status: 200, text: "<feed></feed>" }), videosTab: async () => null, sleep: async () => {} });
    await handlers.get("subs/refresh")!({});
    notes.length = 0;
    const r = await handlers.get("subs/feed")!({ refresh: true });
    expect(r.refreshing).toBe(false);
    await flush();
    expect(notes).toEqual([]);
  });
});
