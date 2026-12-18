import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  low: false,
  set: [] as string[],
  tracks: [] as Array<{ id: string; addedAt: number }>,
  downloaded: new Set<string>(),
  files: new Map<string, string>(),
}));
vi.mock("./potoken", () => ({
  libraryTokensWanted: () => h.low,
  setTokensAhead: (ids: string[], library: string[] = []) => { h.set = [...new Set([...ids, ...library])]; },
}));
vi.mock("./library", () => ({
  getLibrary: () => ({ tracks: h.tracks, playlists: [] }),
  getDownloadedUrl: (id: string) => (h.downloaded.has(id) ? `file:///${id}` : null),
}));
vi.mock("./env", () => ({ dataDir: () => "/cfg" }));
vi.mock("./atomic", () => ({ writeFileAtomic: (p: string, d: string) => { h.files.set(p, d); } }));
vi.mock("fs", () => ({ existsSync: (p: string) => h.files.has(p), readFileSync: (p: string) => h.files.get(p) }));

const id = (n: number) => `vid${String(n).padStart(8, "0")}`;

describe("tokens ahead", () => {
  beforeEach(async () => {
    h.low = false; h.set = []; h.tracks = []; h.downloaded.clear(); h.files.clear();
    (await import("./tokens-ahead")).resetTokensAheadForTest();
  });

  it("holds the queue alone above Low, dropping what is not a video id", async () => {
    const t = await import("./tokens-ahead");
    h.tracks = [{ id: id(9), addedAt: 1 }];
    t.queueAhead([id(1), "local:file", id(2)], id(1));
    expect(h.set).toEqual([id(1), id(2)]);
  });

  it("adds the library on Low: last played first, then newest added, never downloaded ones", async () => {
    const t = await import("./tokens-ahead");
    h.low = true;
    h.tracks = [{ id: id(1), addedAt: 1 }, { id: id(2), addedAt: 3 }, { id: id(3), addedAt: 2 }, { id: id(4), addedAt: 4 }];
    h.downloaded.add(id(4));
    t.queueAhead([], id(1));
    t.queueAhead([], id(3));
    expect(h.set).toEqual([id(3), id(1), id(2)]);
  });

  it("keeps at most the limit from the library", async () => {
    const t = await import("./tokens-ahead");
    h.tracks = Array.from({ length: 1200 }, (_, i) => ({ id: id(i), addedAt: i }));
    expect(t.libraryAhead()).toHaveLength(1000);
    expect(t.libraryAhead()[0]).toBe(id(1199));
  });
});
