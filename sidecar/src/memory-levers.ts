import { loadSettings } from "./settings";

export type MemoryLevel = "smooth" | "balanced" | "low";
export type HeldWhere = "both" | "memory" | "disk" | "off";

export interface SidecarLevers {
  memoryHelpers: "keep" | "idle" | "soon";
  heldSongs: HeldWhere;
  heldMinutes: number;
  heldMemoryMb: number;
  heldDiskMb: number;
}

export const LEVELS: Record<MemoryLevel, SidecarLevers> = {
  smooth:   { memoryHelpers: "keep", heldSongs: "both", heldMinutes: 20, heldMemoryMb: 64, heldDiskMb: 1024 },
  balanced: { memoryHelpers: "idle", heldSongs: "both", heldMinutes: 20, heldMemoryMb: 16, heldDiskMb: 1024 },
  low:      { memoryHelpers: "soon", heldSongs: "disk", heldMinutes: 20, heldMemoryMb: 16, heldDiskMb: 1024 },
};

export const LEVER_KEYS = ["memory", ...Object.keys(LEVELS.smooth)];

const pick = <T>(v: unknown, ok: readonly T[], d: T): T => (ok.includes(v as T) ? v as T : d);
const count = (v: unknown, d: number, lo: number, hi: number): number => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= lo && n <= hi ? n : d;
};

export function memoryLevers(ui: Record<string, unknown> | undefined = loadSettings().ui): SidecarLevers {
  const m = ui?.memory;
  if (m === "smooth" || m === "balanced" || m === "low") return LEVELS[m];
  if (m !== "custom") return LEVELS.smooth;
  const d = LEVELS.smooth;
  return {
    memoryHelpers: pick(ui?.memoryHelpers, ["keep", "idle", "soon"] as const, d.memoryHelpers),
    heldSongs: pick(ui?.heldSongs, ["both", "memory", "disk", "off"] as const, d.heldSongs),
    heldMinutes: count(ui?.heldMinutes, d.heldMinutes, 1, 600),
    heldMemoryMb: count(ui?.heldMemoryMb, d.heldMemoryMb, 1, 4096),
    heldDiskMb: count(ui?.heldDiskMb, d.heldDiskMb, 1, 1 << 20),
  };
}

export function helpersLevel(l: SidecarLevers = memoryLevers()): MemoryLevel {
  return l.memoryHelpers === "keep" ? "smooth" : l.memoryHelpers === "idle" ? "balanced" : "low";
}
