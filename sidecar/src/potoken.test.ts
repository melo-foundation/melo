import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// BotGuard stubbed: each session's minter answers with its own number
const h = vi.hoisted(() => ({ built: 0, fail: false, memory: "smooth", workers: 0, ended: 0, closed: 0 }));
vi.mock("./rpc", () => ({ log: () => {} }));
vi.mock("./settings", () => ({ loadSettings: () => ({ ui: { memory: h.memory } }) }));
// a worker thread stubbed: ready at once, minting with its own number
vi.mock("worker_threads", async () => {
  const { EventEmitter } = await import("events");
  class Worker extends EventEmitter {
    n = ++h.workers;
    constructor() { super(); queueMicrotask(() => this.emit("message", { ready: true, visitorData: "vd", ttlSecs: 3600, page: "" })); }
    unref() {}
    postMessage(m: { id: number; binding: string }) { queueMicrotask(() => this.emit("message", { id: m.id, token: `w${this.n}:${m.binding}` })); }
    terminate() { h.ended++; return Promise.resolve(0); }
  }
  return { Worker };
});
vi.mock("jsdom", () => ({ JSDOM: class { window = { document: {}, location: {}, navigator: {}, close: () => { h.closed++; } }; } }));
vi.mock("bgutils-js/botguard", () => ({
  getChallenge: async () => ({ interpreterJavascript: { privateDoNotAccessOrElseSafeScriptWrappedValue: ";" }, program: "", globalName: "g" }),
  BotGuardClient: { create: async () => ({ snapshot: async () => "snap" }) },
}));
vi.mock("bgutils-js/webpo", () => ({
  WebPoMinter: { create: async () => { const n = ++h.built; return { mintAsWebsafeString: async (b: string) => `s${n}:${b}` }; } },
}));

const fetchStub = vi.fn(async (url: string) => {
  if (h.fail) throw new Error("offline");
  if (String(url).includes("GenerateIT")) return { json: async () => ["it", 3600] };
  return { text: async () => `"visitorData":"vd"` };
});

describe("potoken session", () => {
  beforeEach(() => {
    vi.resetModules();
    h.built = 0; h.fail = false; h.memory = "smooth"; h.workers = 0; h.ended = 0; h.closed = 0;
    vi.useFakeTimers();
    vi.stubGlobal("fetch", fetchStub);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("is built again before its token expires, and minting never waits on it", async () => {
    const { mintPoToken } = await import("./potoken");
    expect((await mintPoToken("a"))?.token).toBe("s1:a");
    // ttl 3600 s, rebuilt 30 min early
    await vi.advanceTimersByTimeAsync(1800 * 1000);
    await vi.waitFor(() => expect(h.built).toBe(2));
    expect((await mintPoToken("b"))?.token).toBe("s2:b");
  });

  it("keeps minting on the old session while a refresh fails, and tries again", async () => {
    const { mintPoToken } = await import("./potoken");
    await mintPoToken("a");
    h.fail = true;
    await vi.advanceTimersByTimeAsync(1800 * 1000);
    expect((await mintPoToken("b"))?.token).toBe("s1:b");
    h.fail = false;
    await vi.advanceTimersByTimeAsync(60 * 1000);
    await vi.waitFor(() => expect(h.built).toBe(2));
    expect((await mintPoToken("c"))?.token).toBe("s2:c");
  });

  it("stays in process and is never released on Smooth", async () => {
    const { mintPoToken } = await import("./potoken");
    expect((await mintPoToken("a"))?.token).toBe("s1:a");
    await vi.advanceTimersByTimeAsync(20 * 60 * 1000);
    expect((await mintPoToken("b"))?.token).toBe("s1:b");
    expect(h.workers).toBe(0);
  });

  it("runs in a worker on Low, ended after 10 idle minutes and built again on the next mint", async () => {
    h.memory = "low";
    const { mintPoToken } = await import("./potoken");
    expect((await mintPoToken("a"))?.token).toBe("w1:a");
    await vi.advanceTimersByTimeAsync(9 * 60 * 1000);
    expect((await mintPoToken("b"))?.token).toBe("w1:b");
    await vi.advanceTimersByTimeAsync(9 * 60 * 1000);
    expect(h.ended).toBe(0);
    await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
    expect(h.ended).toBe(1);
    expect((await mintPoToken("c"))?.token).toBe("w2:c");
    expect(h.built).toBe(0);
  });

  it("warms a released Low session on browse, and nothing on Smooth", async () => {
    const p = await import("./potoken");
    p.warmReleasedPoTokenSession();
    await vi.advanceTimersByTimeAsync(10);
    expect(h.built + h.workers).toBe(0);
    h.memory = "low";
    p.warmReleasedPoTokenSession();
    await vi.advanceTimersByTimeAsync(10);
    expect(h.workers).toBe(1);
  });

  it("runs in a worker on Balanced too", async () => {
    h.memory = "balanced";
    const { mintPoToken } = await import("./potoken");
    expect((await mintPoToken("a"))?.token).toBe("w1:a");
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(h.ended).toBe(1);
  });

  it("mints ahead while loaded and keeps the tokens through the release", async () => {
    h.memory = "low";
    const p = await import("./potoken");
    await p.mintPoToken("a");
    p.setTokensAhead(["v1", "v2"]);
    await vi.advanceTimersByTimeAsync(10);
    expect(p.heldPoToken("v1")).toBe("w1:v1");
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(h.ended).toBe(1);
    expect(p.heldPoToken("v2")).toBe("w1:v2");
    expect(h.workers).toBe(1);
  });

  it("never loads a released worker to mint ahead; the next load mints them", async () => {
    h.memory = "low";
    const p = await import("./potoken");
    p.setTokensAhead(["v1"]);
    await vi.advanceTimersByTimeAsync(10);
    expect(h.workers).toBe(0);
    expect(p.heldPoToken("v1")).toBeNull();
    await p.mintPoToken("a");
    await vi.advanceTimersByTimeAsync(10);
    expect(p.heldPoToken("v1")).toBe("w1:v1");
  });

  it("tops the held tokens up just before the release", async () => {
    h.memory = "low";
    const p = await import("./potoken");
    await p.mintPoToken("a");
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    // the worker is gone a moment later: wanted now, minted before it ends
    p.setTokensAhead(["v1"]);
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(h.ended).toBe(1);
    expect(p.heldPoToken("v1")).toBe("w1:v1");
  });

  it("drops a held token once it is too old, or when one was refused", async () => {
    h.memory = "low";
    const p = await import("./potoken");
    await p.mintPoToken("a");
    p.setTokensAhead(["v1", "v2"]);
    await vi.advanceTimersByTimeAsync(10);
    p.dropHeldPoTokens("test");
    expect(p.heldPoToken("v1")).toBeNull();
    p.setTokensAhead(["v1", "v2", "v3"]);
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(p.heldPoToken("v3")).toBe("w1:v3");
    // the stub's integrity token lasts 1 h: a held token never outlives it
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(p.heldPoToken("v3")).toBeNull();
  });

  it("holds nothing on Smooth", async () => {
    const p = await import("./potoken");
    await p.mintPoToken("a");
    p.setTokensAhead(["v1"]);
    await vi.advanceTimersByTimeAsync(10);
    expect(p.heldPoToken("v1")).toBeNull();
  });

  it("a switch to Low releases the in-process session at the next idle point", async () => {
    const p = await import("./potoken");
    expect((await p.mintPoToken("a"))?.token).toBe("s1:a");
    h.memory = "low";
    p.setTokensAhead(["v1"]);
    p.memoryLevelChanged();
    await vi.advanceTimersByTimeAsync(10);
    expect(p.heldPoToken("v1")).toBe("s1:v1");
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(h.closed).toBe(1);
    expect(p.heldPoToken("v1")).toBe("s1:v1");
    expect((await p.mintPoToken("b"))?.token).toBe("w1:b");
  });

  it("a switch to Smooth stops releasing and drops the held tokens", async () => {
    h.memory = "low";
    const p = await import("./potoken");
    await p.mintPoToken("a");
    p.setTokensAhead(["v1"]);
    await vi.advanceTimersByTimeAsync(10);
    h.memory = "smooth";
    p.memoryLevelChanged();
    expect(p.heldPoToken("v1")).toBeNull();
    await vi.advanceTimersByTimeAsync(20 * 60 * 1000);
    expect(h.ended).toBe(0);
    expect((await p.mintPoToken("b"))?.token).toBe("w1:b");
  });
});
