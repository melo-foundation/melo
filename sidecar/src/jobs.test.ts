import { describe, expect, it } from "vitest";
import { Jobs, type JobsDeps, type JobsState } from "./jobs";

describe("Scan library and Download all as a close and a start see them", () => {
  const world = (o: { wasScanning?: boolean; pending?: string[] | null; open?: boolean } = {}) => {
    const w = { scanning: false, wasScanning: o.wasScanning ?? false, pending: o.pending ?? null as string[] | null,
                downloads: 0, told: [] as JobsState[], queued: [] as string[][], scanStarts: 0 };
    const d: JobsDeps = {
      open: () => o.open ?? true,
      scan: { running: () => w.scanning, done: () => 3, total: () => 10,
              start: () => { w.scanStarts++; w.scanning = true; w.wasScanning = true; return true; },
              stop: () => { w.scanning = false; } },
      scanWasRunning: () => w.wasScanning, noteScanRunning: (on) => { w.wasScanning = on; },
      downloadsRunning: () => w.downloads > 0, downloadsLeft: () => w.downloads,
      pending: () => w.pending, notePending: (ids) => { w.pending = ids; },
      downloadAll: (ids) => { w.queued.push(ids); },
      notify: (s) => w.told.push(s),
    };
    return { w, jobs: new Jobs(d) };
  };

  it("offers nothing at start when nothing was cut short", () => {
    expect(world().jobs.unfinished()).toEqual({ scan: false, downloadAll: false });
  });

  it("offers a scan and a Download all a stopped melo left, and only once the library is open", () => {
    expect(world({ wasScanning: true, pending: ["a"] }).jobs.unfinished()).toEqual({ scan: true, downloadAll: true });
    expect(world({ wasScanning: true, pending: ["a"], open: false }).jobs.unfinished()).toEqual({ scan: false, downloadAll: false });
  });

  it("Resume starts the scan again and queues the Download all's own tracks", () => {
    const { w, jobs } = world({ wasScanning: true, pending: ["a", "b"] });
    expect(jobs.resume("scan")).toBe(true);
    expect(w.scanStarts).toBe(1);
    expect(jobs.resume("downloadAll")).toBe(true);
    expect(w.queued).toEqual([["a", "b"]]);
  });

  it("a forgotten job is not asked about at the next start", () => {
    const { w, jobs } = world({ wasScanning: true, pending: ["a"] });
    jobs.forget("scan");
    jobs.forget("downloadAll");
    expect(w.wasScanning).toBe(false);
    expect(w.pending).toBeNull();
    expect(jobs.unfinished()).toEqual({ scan: false, downloadAll: false });
  });

  it("a Download all is kept while it runs and forgotten when its queue drains", () => {
    const { w, jobs } = world();
    const queued = jobs.downloadAllStarted(["a", "b"]);
    expect(w.pending).toEqual(["a", "b"]);
    expect(jobs.state().downloadAll).toBe(true);
    w.downloads = 2;
    queued();
    expect(jobs.state()).toMatchObject({ downloadAll: true, downloadsLeft: 2 });
    w.downloads = 0;
    jobs.changed();
    expect(jobs.state().downloadAll).toBe(false);
    expect(w.pending).toBeNull();
    expect(w.told.at(-1)).toMatchObject({ downloadAll: false });
  });

  it("a second Download all while one runs adds its tracks to the one kept", () => {
    const { w, jobs } = world();
    w.downloads = 1;
    jobs.downloadAllStarted(["a"])();
    jobs.downloadAllStarted(["b", "a"])();
    expect(w.pending).toEqual(["a", "b"]);
  });

  it("a melo killed mid-download leaves its Download all to resume", () => {
    const { w, jobs } = world();
    w.downloads = 1;
    jobs.downloadAllStarted(["a"])();
    const next = world({ pending: w.pending });
    expect(next.jobs.unfinished().downloadAll).toBe(true);
  });

  it("Stop on close ends the scan and leaves neither job to resume", () => {
    const { w, jobs } = world();
    jobs.resume("scan");
    w.downloads = 1;
    jobs.downloadAllStarted(["a"])();
    expect(jobs.state()).toMatchObject({ scan: true, downloadAll: true, scanDone: 3, scanTotal: 10 });
    jobs.stop();
    expect(w.scanning).toBe(false);
    expect(w.wasScanning).toBe(false);
    expect(w.pending).toBeNull();
    expect(jobs.state()).toMatchObject({ scan: false, downloadAll: false });
  });

  it("tells each change once", () => {
    const { w, jobs } = world();
    jobs.changed(); jobs.changed();
    expect(w.told).toHaveLength(1);
    jobs.resume("scan");
    jobs.changed(); jobs.changed();
    expect(w.told).toHaveLength(2);
  });
});
