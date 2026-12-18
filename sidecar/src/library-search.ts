import { toRomaji } from "wanakana";
import { shortVowels } from "./names/model";

const KANA = /[ぁ-ゖァ-ヺー]/;
const katakana = (s: string) => s.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));

export function looseLines(lines: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const line of lines) {
    if (!line) continue;
    const forms = [line];
    if (KANA.test(line)) {
      const r = toRomaji(katakana(line)).replace(/'/g, "");
      if (r !== line) forms.push(r, shortVowels(r));
    }
    for (const f of forms) {
      out.add(f);
      if (f.includes(" ")) out.add(f.replace(/ /g, ""));
    }
  }
  return [...out];
}

export const typoBudget = (n: number): number => n >= 9 ? 2 : n >= 5 ? 1 : 0;

const ROWS = [new Int32Array(258), new Int32Array(258), new Int32Array(258)];

export function prefixDistance(w: string, t: string, max: number): { d: number; at: number } {
  const m = Math.min(w.length, 256), n = Math.min(t.length, 256);
  if (n < m - max) return { d: max + 1, at: 0 };
  let [pp, p, c] = ROWS;
  for (let i = 0; i <= m; i++) p[i] = i;
  let best = m <= max ? m : max + 1, at = 0;
  for (let j = 1; j <= n; j++) {
    c[0] = j;
    let low = j;
    const tc = t.charCodeAt(j - 1);
    for (let i = 1; i <= m; i++) {
      const wc = w.charCodeAt(i - 1);
      let v = Math.min(p[i] + 1, c[i - 1] + 1, p[i - 1] + (wc === tc ? 0 : 1));
      if (i > 1 && j > 1 && wc === t.charCodeAt(j - 2) && w.charCodeAt(i - 2) === tc) v = Math.min(v, pp[i - 2] + 1);
      c[i] = v;
      if (v < low) low = v;
    }
    if (c[m] < best || (c[m] === best && best <= max && Math.abs(j - m) < Math.abs(at - m))) { best = c[m]; at = j; }
    if (low > max) break;
    [pp, p, c] = [p, c, pp];
  }
  return best <= max ? { d: best, at } : { d: max + 1, at: 0 };
}

export function standIns(word: string, vocab: readonly string[], cap = 24): Array<{ text: string; d: number }> {
  const max = typoBudget([...word].length);
  const best = new Map<string, number>([[word, 0]]);
  const take = (text: string, d: number) => {
    if ([...text].length < 3) return;
    const was = best.get(text);
    if (was === undefined || d < was) best.set(text, d);
  };
  if (max > 0) {
    scan(word, vocab, max, take);
    const short = shortVowels(word);
    if (short !== word) scan(short, vocab, 0, take);
  }
  return [...best].map(([text, d]) => ({ text, d })).sort((a, b) => a.d - b.d || (a.text < b.text ? -1 : 1)).slice(0, cap);
}

function scan(w: string, vocab: readonly string[], max: number, take: (text: string, d: number) => void): void {
  const m = Math.min(w.length, 256), deep = m + max + 1, W = m + 1;
  const rows = new Int32Array((deep + 1) * W), bestD = new Int32Array(deep + 1), bestJ = new Int32Array(deep + 1);
  for (let i = 0; i <= m; i++) rows[i] = i;
  bestD[0] = m; bestJ[0] = 0;
  let prev = "", dead = deep + 1;
  for (const t of vocab) {
    const n = Math.min(t.length, deep);
    let l = 0;
    const lim = Math.min(n, prev.length);
    while (l < lim && t.charCodeAt(l) === prev.charCodeAt(l)) l++;
    prev = t;
    if (l >= dead) continue;
    dead = deep + 1;
    let k = l;
    for (let j = l + 1; j <= n; j++) {
      const c = j * W, p = c - W, pp = p - W, tc = t.charCodeAt(j - 1);
      rows[c] = j;
      let low = j;
      for (let i = 1; i <= m; i++) {
        const wc = w.charCodeAt(i - 1);
        let v = Math.min(rows[p + i] + 1, rows[c + i - 1] + 1, rows[p + i - 1] + (wc === tc ? 0 : 1));
        if (i > 1 && j > 1 && wc === t.charCodeAt(j - 2) && w.charCodeAt(i - 2) === tc) v = Math.min(v, rows[pp + i - 2] + 1);
        rows[c + i] = v;
        if (v < low) low = v;
      }
      const v = rows[c + m], bd = bestD[j - 1], bj = bestJ[j - 1];
      if (v < bd || (v === bd && Math.abs(j - m) < Math.abs(bj - m))) { bestD[j] = v; bestJ[j] = j; }
      else { bestD[j] = bd; bestJ[j] = bj; }
      k = j;
      if (low > max) { dead = j; break; }
    }
    if (bestD[k] <= max) take(t.slice(0, bestJ[k]), bestD[k]);
  }
}

export const sortedWords = (words: Iterable<string>): string[] => [...words].sort();

export function hayWords(hays: Iterable<string>, into = new Set<string>()): Set<string> {
  for (const w of [...hays].join("\n").split(/[\n ]/)) if (w) into.add(w);
  return into;
}
