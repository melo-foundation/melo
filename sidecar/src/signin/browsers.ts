export type BrowserId =
  | "chrome" | "chromium" | "ungoogled-chromium" | "edge" | "brave" | "vivaldi" | "opera" | "opera-gx"
  | "firefox" | "librewolf" | "floorp" | "zen" | "waterfox";
export type Family = "chromium" | "firefox";
export type Packaging = "native" | "flatpak" | "snap" | "windows";

export const FAMILY: Record<BrowserId, Family> = {
  chrome: "chromium", chromium: "chromium", "ungoogled-chromium": "chromium", edge: "chromium",
  brave: "chromium", vivaldi: "chromium", opera: "chromium", "opera-gx": "chromium",
  firefox: "firefox", librewolf: "firefox", floorp: "firefox", zen: "firefox", waterfox: "firefox",
};

export const ORDER: BrowserId[] = [
  "chrome", "chromium", "edge", "brave", "vivaldi", "opera", "opera-gx", "ungoogled-chromium",
  "firefox", "librewolf", "floorp", "zen", "waterfox",
];

export const LABELS: Record<BrowserId, string> = {
  chrome: "Chrome", chromium: "Chromium", "ungoogled-chromium": "ungoogled-chromium", edge: "Edge",
  brave: "Brave", vivaldi: "Vivaldi", opera: "Opera", "opera-gx": "Opera GX", firefox: "Firefox", librewolf: "LibreWolf",
  floorp: "Floorp", zen: "Zen", waterfox: "Waterfox",
};

export interface SignInBrowser {
  id: BrowserId;
  label: string;
  family: Family;
  packaging: Packaging;
  argv: string[];
  appId?: string;
  desktopFile?: string;
}

export type SkipReason = "sandbox" | "no-sqlite" | "not-runnable";
export interface Skipped {
  id: BrowserId; label: string; packaging: Packaging; why: SkipReason;
  detail?: string;
}
export interface Discovery {
  preferred: SignInBrowser | null;
  found: SignInBrowser[];
  skipped: Skipped[];
  defaultSkipped?: Skipped;
}

const RANK: Record<Packaging, number> = { native: 0, windows: 0, flatpak: 1, snap: 2 };

export function bySignInOrder(a: SignInBrowser, b: SignInBrowser): number {
  return ORDER.indexOf(a.id) - ORDER.indexOf(b.id) || RANK[a.packaging] - RANK[b.packaging];
}

export function pickSignInBrowser(d: Discovery): SignInBrowser | null {
  if (d.preferred) return d.preferred;
  return [...d.found].sort(bySignInOrder)[0] ?? null;
}
