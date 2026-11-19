import { describe, it, expect } from "vitest";
import { planSubscribe, planUnsubscribe, modeOf } from "./subscribe-flow";

const none = { subscribed: false };
const real = { subscribed: true, origin: "youtube" as const, hidden: false, id: "UCx" };
const hiddenReal = { subscribed: false, origin: "youtube" as const, hidden: true, id: "UCx" };
const local = { subscribed: true, origin: "melo" as const, hidden: false, id: "UCx" };
const every = { subscribed: true, origin: "every" as const, hidden: false, id: "UCx" };

describe("subscribe", () => {
  it("a guest profile or No account always adds to its own list, never asks", () => {
    for (const mode of ["ask", "youtube", "melo"] as const)
      expect(planSubscribe(false, mode, none)).toEqual({ do: "add", list: "own" });
  });

  it("a signed-in browser follows the setting, and Ask asks until told", () => {
    expect(planSubscribe(true, "ask", none)).toEqual({ do: "ask" });
    expect(planSubscribe(true, "ask", none, "youtube")).toEqual({ do: "youtube-subscribe" });
    expect(planSubscribe(true, "ask", none, "melo")).toEqual({ do: "add", list: "own" });
    expect(planSubscribe(true, "youtube", none)).toEqual({ do: "youtube-subscribe" });
    expect(planSubscribe(true, "melo", none)).toEqual({ do: "add", list: "own" });
  });

  it("every account is a list of its own on any identity", () => {
    expect(planSubscribe(true, "ask", none, "every")).toEqual({ do: "add", list: "every" });
    expect(planSubscribe(false, "ask", none, "every")).toEqual({ do: "add", list: "every" });
  });

  it("a hidden real subscription comes back without asking or touching YouTube", () => {
    expect(planSubscribe(true, "ask", hiddenReal)).toEqual({ do: "unhide" });
    expect(planSubscribe(true, "youtube", hiddenReal)).toEqual({ do: "unhide" });
  });

  it("subscribed already: nothing", () => {
    expect(planSubscribe(true, "youtube", real)).toEqual({ do: "nothing" });
  });
});

describe("unsubscribe", () => {
  it("melo's own and every-account entries are removed from their list", () => {
    expect(planUnsubscribe(true, "youtube", local)).toEqual({ do: "remove", list: "own" });
    expect(planUnsubscribe(false, "ask", local)).toEqual({ do: "remove", list: "own" });
    expect(planUnsubscribe(true, "ask", every)).toEqual({ do: "remove", list: "every" });
  });

  it("a real subscription: Only in melo hides it, On YouTube unsubscribes, Ask asks", () => {
    expect(planUnsubscribe(true, "melo", real)).toEqual({ do: "hide" });
    expect(planUnsubscribe(true, "youtube", real)).toEqual({ do: "youtube-unsubscribe" });
    expect(planUnsubscribe(true, "ask", real)).toEqual({ do: "ask" });
    expect(planUnsubscribe(true, "ask", real, "melo")).toEqual({ do: "hide" });
  });

  it("not subscribed: nothing", () => {
    expect(planUnsubscribe(true, "ask", none)).toEqual({ do: "nothing" });
    expect(planUnsubscribe(true, "ask", hiddenReal)).toEqual({ do: "nothing" });
  });

  it("an unknown mode reads as Ask", () => {
    expect(modeOf("bogus")).toBe("ask");
    expect(modeOf(undefined)).toBe("ask");
  });
});
