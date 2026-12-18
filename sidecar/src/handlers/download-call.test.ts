import { describe, expect, it, vi } from "vitest";
import { downloadTrackCall, type DownloadCallDeps } from "./index";
import type { LibraryTrack } from "../library";

const track = (id: string): LibraryTrack => ({ id, title: "Song", channel: "Artist", duration: 200, thumbnail: "", downloaded: false, addedAt: 0 });

function deps(o: { running?: boolean; ok?: boolean } = {}) {
  const done: Array<[string, boolean, Record<string, unknown>]> = [];
  const d = {
    track: (id) => (id === "abc" ? track(id) : undefined),
    from: (_t, copy) => copy === "best" ? { key: "soundcloud:sc:9", source: "soundcloud", id: "sc:9" }
      : copy === "youtube:def" ? { key: "youtube:def", source: "youtube", id: "def" } : undefined,
    running: () => o.running === true,
    start: vi.fn(async () => o.ok !== false),
    error: () => (o.ok === false ? "Video unavailable" : ""),
    jobId: () => "dl-1",
    done: vi.fn((jobId: string, ok: boolean, result: Record<string, unknown>) => { done.push([jobId, ok, result]); }),
  } satisfies DownloadCallDeps;
  return { d, done };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("library/downloadTrack", () => {
  it("a plain download starts the track's own and says nothing of a copy", async () => {
    const { d, done } = deps();
    expect(downloadTrackCall({ videoId: "abc" }, d)).toEqual({ jobId: "dl-1" });
    expect(d.start).toHaveBeenCalledWith("abc", undefined);
    await settle();
    expect(done).toEqual([["dl-1", true, { videoId: "abc", error: "" }]]);
  });

  it("a copy is downloaded by its key, and job/done names it", async () => {
    const { d, done } = deps({ ok: false });
    downloadTrackCall({ videoId: "abc", copy: "youtube:def" }, d);
    expect(d.start).toHaveBeenCalledWith("abc", { key: "youtube:def", source: "youtube", id: "def" });
    await settle();
    expect(done).toEqual([["dl-1", false, { videoId: "abc", error: "Video unavailable", copy: "youtube:def" }]]);
  });

  it("\"best\" is the copy melo would play, and job/done names \"best\" for a retry", async () => {
    const { d, done } = deps();
    downloadTrackCall({ videoId: "abc", copy: "best" }, d);
    expect(d.start).toHaveBeenCalledWith("abc", { key: "soundcloud:sc:9", source: "soundcloud", id: "sc:9" });
    await settle();
    expect(done[0][2]).toEqual({ videoId: "abc", error: "", copy: "best" });
  });

  it("refuses a key that is not one of the song's, or a track not in the library", () => {
    const { d } = deps();
    expect(() => downloadTrackCall({ videoId: "abc", copy: "youtube:zzz" }, d)).toThrow(expect.objectContaining({ code: -32602 }));
    expect(() => downloadTrackCall({ videoId: "nope", copy: "best" }, d)).toThrow(expect.objectContaining({ code: -32602 }));
    expect(d.start).not.toHaveBeenCalled();
  });

  it("a chosen copy while the track is already downloading is refused, not joined", () => {
    const { d } = deps({ running: true });
    expect(() => downloadTrackCall({ videoId: "abc", copy: "youtube:def" }, d))
      .toThrow(expect.objectContaining({ code: -32000, message: "This song is already downloading" }));
    expect(d.start).not.toHaveBeenCalled();
    downloadTrackCall({ videoId: "abc" }, d);
    expect(d.start).toHaveBeenCalledTimes(1);
  });
});
