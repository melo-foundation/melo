import { describe, it, expect, vi } from "vitest";
import { PassThrough } from "stream";
import { method, run } from "./rpc";

const settle = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

describe("stdin closing", () => {
  it("a request still running finishes before the sidecar exits", async () => {
    let finish!: () => void;
    const done = vi.fn();
    method("test/slow", () => new Promise<void>((ok) => { finish = () => { done(); ok(); }; }));
    const input = new PassThrough(), out: string[] = [], exit = vi.fn();
    run({ input, write: (l) => out.push(l), exit, drainMs: 2000 });
    input.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "test/slow" }) + "\n");
    await settle(20);
    input.end();
    await settle(50);
    expect(exit).not.toHaveBeenCalled();
    finish();
    await settle(20);
    expect(done).toHaveBeenCalled();
    expect(out.join("")).toContain('"id":1');
    expect(exit).toHaveBeenCalledWith(0);
  });

  it("a request that never ends holds the exit only so long", async () => {
    method("test/stuck", () => new Promise(() => {}));
    const input = new PassThrough(), exit = vi.fn();
    run({ input, write: () => {}, exit, drainMs: 100 });
    input.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "test/stuck" }) + "\n");
    await settle(20);
    input.end();
    await settle(40);
    expect(exit).not.toHaveBeenCalled();
    await settle(150);
    expect(exit).toHaveBeenCalledWith(0);
  });
});
