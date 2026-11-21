import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// BotGuard stubbed: each session's minter answers with its own number
const h = vi.hoisted(() => ({ built: 0, fail: false, memory: "smooth", workers: 0, ended: 0 }));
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
vi.mock("jsdom", () => ({ JSDOM: class { window = { document: {}, location: {}, navigator: {} }; } }));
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
    h.built = 0; h.fail = false; h.memory = "smooth"; h.workers = 0; h.ended = 0;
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
});
