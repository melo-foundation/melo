import { describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { getPriority, constants } from "node:os";
import { atLowPriority, lowerIfLow, lowerPriority, lowPriorityNow, type LowerDeps } from "./low-priority";

describe("lowest priority for Scan library's children", () => {
  const recorder = (platform: NodeJS.Platform) => {
    const calls: string[] = [];
    const d: LowerDeps = { platform, nice: (pid) => calls.push(`nice ${pid}`), ioIdle: (pid) => calls.push(`io ${pid}`),
                           idleGroup: (pid) => { calls.push(`group ${pid}`); return true; } };
    return { calls, d };
  };

  it("sets nice 19 and, on Linux, the idle I/O class and the idle cgroup", () => {
    const linux = recorder("linux");
    lowerPriority(42, linux.d);
    expect(linux.calls).toEqual(["nice 42", "io 42", "group 42"]);
    const win = recorder("win32");
    lowerPriority(42, win.d);
    expect(win.calls).toEqual(["nice 42"]);
  });

  it("lowers only what work under atLowPriority starts, through its awaits", async () => {
    const { calls, d } = recorder("linux");
    lowerIfLow(1, d);
    await atLowPriority(async () => {
      await new Promise((ok) => setTimeout(ok, 1));
      lowerIfLow(2, d);
    });
    lowerIfLow(3, d);
    expect(calls).toEqual(["nice 2", "io 2", "group 2"]);
    expect(lowPriorityNow()).toBe(false);
  });

  it("a nice that fails leaves the child as it was", () => {
    const d: LowerDeps = { platform: "linux", nice: () => { throw new Error("EPERM"); }, ioIdle: () => {},
                           idleGroup: () => { throw new Error("EACCES"); } };
    expect(() => lowerPriority(7, d)).not.toThrow();
  });

  it.runIf(process.platform !== "win32")("a real child runs at nice 19", async () => {
    const child = spawn("sleep", ["5"]);
    try {
      lowerPriority(child.pid);
      expect(getPriority(child.pid)).toBe(constants.priority.PRIORITY_LOW);
    } finally { child.kill(); }
  });
});
