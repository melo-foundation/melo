import { describe, it, expect, vi, beforeEach } from "vitest";

const notify = vi.hoisted(() => vi.fn());
vi.mock("./rpc", async (orig) => ({ ...(await orig<typeof import("./rpc")>()), notify }));

import { declineReason, noteFast, noteTokenFailure, streamStatsLine, streamStats, resetStreamStatsForTest } from "./stream-stats";

beforeEach(() => { resetStreamStatsForTest(); notify.mockClear(); });

describe("stream stats", () => {
  it("names each decline the fast path logs", () => {
    expect(declineReason("no PO token session")).toBe("no token");
    expect(declineReason("playability YTMUSIC UNPLAYABLE, MWEB LOGIN_REQUIRED")).toBe("unplayable");
    expect(declineReason("no audio-only format")).toBe("no audio");
    expect(declineReason("decipher produced no url")).toBe("decipher");
    expect(declineReason("Error: Failed to decipher nsig")).toBe("decipher");
    expect(declineReason("url carries no clen")).toBe("no length");
    expect(declineReason("url walled (403)")).toBe("walled");
    expect(declineReason("TypeError: fetch failed")).toBe("error");
  });

  it("is empty before the first track", () => {
    expect(streamStatsLine()).toBe("");
  });

  it("tallies plays, declines by reason, and token failures", () => {
    noteFast(); noteFast(); noteFast();
    noteFast("url walled (403)"); noteFast("url walled (no response)");
    noteFast("no PO token session");
    noteTokenFailure("session");
    expect(streamStatsLine()).toBe("3 of 6 · walled 2 · no token 1 · token errors 1");
    expect(streamStats()).toMatchObject({ played: 3, declined: { walled: 2, "no token": 1 }, token: { session: 1 } });
  });

  it("tells the UI on every change", () => {
    noteFast("url walled (403)");
    expect(notify).toHaveBeenLastCalledWith("streams/stats", { line: "0 of 1 · walled 1" });
  });
});
