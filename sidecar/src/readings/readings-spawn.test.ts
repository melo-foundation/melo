import { afterEach, describe, expect, it, vi } from "vitest";

const made = vi.hoisted(() => [] as Array<{ url: URL; opts: { workerData?: unknown } }>);
vi.mock("node:worker_threads", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:worker_threads")>();
  const { EventEmitter } = await import("node:events");
  class Worker extends EventEmitter {
    constructor(url: URL, opts: { workerData?: unknown }) { super(); made.push({ url, opts }); }
    postMessage() {}
    terminate() { return Promise.resolve(0); }
  }
  return { ...real, Worker };
});
const started = vi.hoisted(() => [] as Array<{ bin: string; args: string[]; opts: { windowsHide?: boolean } }>);
vi.mock("node:child_process", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:child_process")>();
  const { EventEmitter } = await import("node:events");
  const { PassThrough } = await import("node:stream");
  const spawn = (bin: string, args: string[], opts: { windowsHide?: boolean }) => {
    started.push({ bin, args, opts });
    return Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
                                               kill: () => true });
  };
  return { ...real, spawn };
});

const { Readings } = await import("./readings");

afterEach(() => { made.length = 0; started.length = 0; });

describe("the default readers", () => {
  it("other scripts read from the bundle beside the sidecar, on this thread", async () => {
    const log: string[] = [];
    const r = new Readings({ level: () => "smooth", mecab: () => undefined, log: (m) => log.push(m) });
    expect(await r.read([{ text: "\uc544\uc774\uc720", lang: "ko" }])).toBeUndefined();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatch(/^\[readings\] reader did not load: .*[\\/]melo-readings\.cjs/);
    expect(made).toHaveLength(0);
    r.stop();
  });

  it("the helper is the program melo names, told the dictionary, with no window", () => {
    const r = new Readings({ level: () => "smooth", mecab: () => ({ bin: "/opt/melo/melo-mecab", dictDir: "/opt/melo/ja" }),
                             log: () => {} });
    void r.read([{ text: "群青", lang: "ja" }]);
    expect(started).toEqual([{ bin: "/opt/melo/melo-mecab", args: ["/opt/melo/ja"],
                               opts: expect.objectContaining({ windowsHide: true }) }]);
    expect(made).toHaveLength(0);
    r.stop();
  });
});
