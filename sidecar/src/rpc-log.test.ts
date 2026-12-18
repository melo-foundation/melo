import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import { handleLine, method, RpcError } from "./rpc";
import { PluginCallError } from "./plugins/manager";

describe("rpc failure log", () => {
  let lines: string[] = [];
  beforeAll(() => {
    method("log/plugin", () => { throw new PluginCallError("TypeError: fetch failed", -32000, "nullbeat"); });
    method("log/refused", () => { throw Object.assign(new RpcError(-32030, "fetch failed"), { plugin: "SoundCloud" }); });
    method("log/named", () => { throw Object.assign(new RpcError(-32000, "Archive: x.org is not in this plugin's manifest network allowlist"), { plugin: "Archive" }); });
    method("log/bug", () => { throw new TypeError("x is undefined"); });
    method("log/net", () => {
      throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:10809"),
                                                                                { code: "ECONNREFUSED", address: "127.0.0.1", port: 10809 }) });
    });
  });
  const run = async (m: string) => {
    lines = [];
    const spy = vi.spyOn(process.stderr, "write").mockImplementation((s: any) => { lines.push(String(s)); return true; });
    try { await handleLine(JSON.stringify({ jsonrpc: "2.0", id: 1, method: m }), () => {}); } finally { spy.mockRestore(); }
    return lines.join("");
  };
  afterEach(() => vi.restoreAllMocks());

  it("names the plugin and its error on one line", async () => {
    expect(await run("log/plugin")).toBe("[rpc] log/plugin failed: nullbeat: TypeError: fetch failed\n");
  });

  it("gives a refusal melo meant one line, with the plugin it came from", async () => {
    expect(await run("log/refused")).toBe("[rpc] log/refused failed: SoundCloud: fetch failed\n");
  });

  it("names the plugin once when its message names it already", async () => {
    expect(await run("log/named")).toBe("[rpc] log/named failed: Archive: x.org is not in this plugin's manifest network allowlist\n");
  });

  it("keeps the stack of anything else", async () => {
    const out = await run("log/bug");
    expect(out).toMatch(/^\[rpc\] log\/bug failed: TypeError: x is undefined\n\s+at /);
  });

  it("names a network failure's cause, in the log and in the answer", async () => {
    let answer = "";
    lines = [];
    const spy = vi.spyOn(process.stderr, "write").mockImplementation((x: any) => { lines.push(String(x)); return true; });
    try { await handleLine(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "log/net" }), (l) => { answer = l; }); }
    finally { spy.mockRestore(); }
    expect(lines.join("")).toMatch(/^\[rpc\] log\/net failed: fetch failed: connection refused by 127\.0\.0\.1:10809 \[direct/);
    expect(JSON.parse(answer).error.message).toMatch(/^fetch failed: connection refused by 127\.0\.0\.1:10809/);
  });
});
