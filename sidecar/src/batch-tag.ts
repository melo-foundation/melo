// "Auto-tag library": one run at a time, in the background, YouTube Music
// paced for a library-wide sweep. Progress goes out as metadata/batchProgress,
// the end as metadata/batchDone.
import * as lib from "./library";
import * as meta from "./metadata";
import { enrichTrack } from "./tagging";
import type { SettingsV2 } from "./settings";

type Notify = (method: string, params: Record<string, unknown>) => void;
export interface BatchState { running: boolean; mode: string; done: number; total: number; tagged: number }

let state: BatchState = { running: false, mode: "", done: 0, total: 0, tagged: 0 };
let stopAsked = false;
let current: Promise<void> | null = null;

export function batchState(): BatchState { return { ...state }; }

/** Stops after the track in hand. */
export function stopBatch(): void { if (state.running) stopAsked = true; }

/** Starts a run over the library; false when one is already running. */
export function startBatch(mode: string, s: SettingsV2, notify: Notify,
                           tag: typeof enrichTrack = enrichTrack): boolean {
  if (state.running) return false;
  const tracks = [...lib.getLibrary().tracks];
  state = { running: true, mode, done: 0, total: tracks.length, tagged: 0 };
  stopAsked = false;
  const paced = mode !== "heuristic";
  if (paced) meta.setLibraryPace(true);
  current = (async () => {
    let error = "";
    try {
      for (const track of tracks) {
        if (stopAsked) break;
        // a tagged row's save sends its delta
        if (await tag(track, mode, s)) state.tagged++;
        state.done++;
        notify("metadata/batchProgress", { ...state });
      }
    } catch (e) {
      error = String(e);
    } finally {
      if (paced) meta.setLibraryPace(false);
      state.running = false;
      notify("metadata/batchDone", { ...state, stopped: stopAsked, ...(error ? { error } : {}) });
    }
  })();
  return true;
}

/** @internal the run in progress, for tests. */
export function __batchRunForTest(): Promise<void> | null { return current; }
