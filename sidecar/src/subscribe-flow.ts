import type { Origin, SubscribedState } from "./subscriptions";

export type SubscribeMode = "ask" | "youtube" | "melo";
export type Target = "youtube" | "melo" | "every";

export type Step =
  | { do: "ask" }
  | { do: "youtube-subscribe" } | { do: "youtube-unsubscribe" }
  | { do: "unhide" } | { do: "hide" }
  | { do: "add"; list: "own" | "every" } | { do: "remove"; list: "own" | "every" }
  | { do: "nothing" };

export function modeOf(v: unknown): SubscribeMode {
  return v === "youtube" || v === "melo" ? v : "ask";
}

export function planSubscribe(signedIn: boolean, mode: SubscribeMode, state: SubscribedState, target?: Target): Step {
  if (target === "every") return { do: "add", list: "every" };
  if (state.subscribed) return { do: "nothing" };
  if (!signedIn) return { do: "add", list: "own" };
  if (state.hidden && state.origin === "youtube") return { do: "unhide" };
  const where = target ?? (mode === "ask" ? undefined : mode);
  if (!where) return { do: "ask" };
  return where === "youtube" ? { do: "youtube-subscribe" } : { do: "add", list: "own" };
}

export function planUnsubscribe(signedIn: boolean, mode: SubscribeMode, state: SubscribedState, target?: Target): Step {
  if (!state.subscribed) return { do: "nothing" };
  const origin: Origin | undefined = state.origin;
  if (origin === "every") return { do: "remove", list: "every" };
  if (origin === "melo" || !signedIn) return { do: "remove", list: "own" };
  const where = target ?? (mode === "ask" ? undefined : mode);
  if (!where) return { do: "ask" };
  return where === "youtube" ? { do: "youtube-unsubscribe" } : { do: "hide" };
}
