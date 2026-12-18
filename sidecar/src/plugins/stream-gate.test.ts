import { describe, it, expect } from "vitest";
import { StreamGate } from "./stream-gate";

function held<T>() {
  let settle!: (v: T) => void, fail!: (e: Error) => void;
  const p = new Promise<T>((res, rej) => { settle = res; fail = rej; });
  return { p, settle, fail };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("StreamGate", () => {
  it("a play refused while melo's own fetch holds the source is asked again once that fetch lands", async () => {
    const gate = new StreamGate();
    const ahead = held<string>();
    const own = gate.run("nb", false, () => ahead.p);
    let asked = 0;
    const play = gate.run("nb", true, async () => {
      if (++asked === 1) throw new Error("TorBox slots occupied");
      return "played";
    });
    await tick();
    expect(asked).toBe(1);
    ahead.settle("prefetched");
    await expect(play).resolves.toBe("played");
    expect(asked).toBe(2);
    await expect(own).resolves.toBe("prefetched");
  });

  it("a play that timed out, was not checked or found its plugin gone is not asked again", async () => {
    for (const err of [new Error("source/resolveStream timed out"),
                       new Error("melo: resolveStream returned a local or private address: 10.0.0.1"),
                       Object.assign(new Error("Slow is turned off."), { name: "PluginUnavailableError" })]) {
      const gate = new StreamGate();
      const ahead = held<string>();
      gate.run("nb", false, () => ahead.p);
      let asked = 0;
      const play = gate.run("nb", true, async () => { asked++; throw err; });
      const failed = expect(play).rejects.toBe(err);
      await tick();
      ahead.settle("prefetched");
      await failed;
      expect(asked).toBe(1);
    }
  });

  it("a play refused with nothing of melo's own out fails at once", async () => {
    const gate = new StreamGate();
    let asked = 0;
    await expect(gate.run("nb", true, async () => { asked++; throw new Error("down"); })).rejects.toThrow("down");
    expect(asked).toBe(1);
  });

  it("melo's own fetch waits for a play on the same source, not on another", async () => {
    const gate = new StreamGate();
    const play = held<string>();
    const playing = gate.run("nb", true, () => play.p);
    let started = 0, other = 0;
    const own = gate.run("nb", false, async () => { started++; return "ahead"; });
    const elsewhere = gate.run("sc", false, async () => { other++; return "sc"; });
    await tick();
    expect(started).toBe(0);
    expect(other).toBe(1);
    play.settle("played");
    await expect(playing).resolves.toBe("played");
    await expect(own).resolves.toBe("ahead");
    await expect(elsewhere).resolves.toBe("sc");
    expect(started).toBe(1);
  });

  it("a failed fetch of melo's own still frees a refused play", async () => {
    const gate = new StreamGate();
    const ahead = held<string>();
    const own = gate.run("nb", false, () => ahead.p).catch(() => "failed");
    let asked = 0;
    const play = gate.run("nb", true, async () => {
      if (++asked === 1) throw new Error("busy");
      return "played";
    });
    await tick();
    ahead.fail(new Error("slow"));
    await expect(play).resolves.toBe("played");
    await expect(own).resolves.toBe("failed");
  });

  it("melo's own fetch asked while a refused play waits goes after that play's second ask", async () => {
    const gate = new StreamGate();
    const ahead = held<string>();
    void gate.run("nb", false, () => ahead.p);
    const order: string[] = [];
    let asked = 0;
    const play = gate.run("nb", true, async () => {
      order.push(`play${++asked}`);
      if (asked === 1) throw new Error("busy");
      return "played";
    });
    await tick();
    const next = gate.run("nb", false, async () => { order.push("ahead2"); return "ahead2"; });
    ahead.settle("ahead1");
    await play;
    await next;
    expect(order).toEqual(["play1", "play2", "ahead2"]);
  });
});
