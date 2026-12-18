import type { Identity, IdentityStore } from "./identity";
import { matchable } from "./match";

const DOWNLOADED = "downloaded";
const known = (d?: number) => typeof d === "number" && d > 0;

export interface LengthDeps {
  store: Pick<IdentityStore, "storedCopy" | "putCopy" | "trackById">;
  identity: Pick<Identity, "holding" | "matchTarget">;
  trackLength(trackId: string, seconds: number): boolean;
  match(songId: string): void;
  log(m: string): void;
}

export function copyLength(copyKey: string, seconds: number, d: LengthDeps): boolean {
  if (!Number.isFinite(seconds) || seconds <= 0) return false;
  const at = copyKey.indexOf(":");
  if (at <= 0) return false;
  const source = copyKey.slice(0, at), id = copyKey.slice(at + 1);
  const t = d.store.trackById(id);
  const own = t && (source === DOWNLOADED || `${t.source || "youtube"}:${t.id}` === copyKey) ? t : undefined;
  const songId = own ? own.songId || d.identity.holding(own.source || "youtube", own.id) : d.identity.holding(source, id);
  const before = songId ? matchable(d.identity.matchTarget(songId).side) : true;
  let kept = false;
  if (own && !known(own.metadata?.duration ?? own.duration)) kept = d.trackLength(own.id, seconds);
  const row = source === DOWNLOADED ? undefined : d.store.storedCopy(source, id);
  if (row && !known(row.data.duration)) {
    d.store.putCopy({ ...row, data: { ...row.data, duration: seconds } });
    kept = true;
  }
  if (kept && songId && !before && matchable(d.identity.matchTarget(songId).side)) {
    d.log(`[match] ${copyKey}: ${seconds.toFixed(1)} s measured, ${songId} is matched`);
    d.match(songId);
  }
  return kept;
}

export function songLength(track: { id: string; source?: string } | null, copy: unknown, duration: unknown, d: LengthDeps): { ok: boolean } {
  const key = typeof copy === "string" && copy ? copy : track ? `${track.source || "youtube"}:${track.id}` : "";
  const seconds = typeof duration === "number" ? duration : NaN;
  return { ok: !!key && copyLength(key, seconds, d) };
}
