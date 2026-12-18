const OPEN = "(\\[{（［｛「『【〈《";
const CLOSE = ")\\]}）］｝」』】〉》";

export function tidyLatin(s: string): string {
  return s
    .replace(new RegExp(`([${OPEN}])\\s+`, "gu"), "$1")
    .replace(new RegExp(`\\s+([${CLOSE}])`, "gu"), "$1")
    .replace(/\s+([.,!?:;．，！？：；、。])/g, "$1")
    .replace(/(^|[\s(\[{（［｛「『【])(Feat|Ft|Featuring)\b/g, (_, p: string, w: string) => p + w.toLowerCase())
    .replace(/\s+/g, " ").trim();
}
