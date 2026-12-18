export interface ArtCandidate<T = unknown> { source: string; value: string; data?: T }

export const isVideoPicture = (url: string): boolean => /^https?:\/\/i\d*\.ytimg\.com\/(vi|vi_webp)\//.test(url);

export function pickArt<T>(cands: ArtCandidate<T>[], rank: (source: string) => number): ArtCandidate<T> | undefined {
  const all = cands.filter((c) => c.value).map((c, i) => ({ c, i }));
  all.sort((a, b) => rank(a.c.source) - rank(b.c.source) || a.i - b.i);
  return all[0]?.c;
}
