import { creditsDiffer, cutsOf, LIKELY_LENGTH_S, lengthGap, readingsOf, sameVersions, shares, titlesMeet, trusted, withAkaNames,
         type Normalized, type Verdict } from "./match";

export type Level = "exact" | "likely" | "offer" | "none";
export interface Fact { field: string; level: string; weight: number }
export interface Judgement { level: Level; score: number; facts: Fact[]; veto?: string; verdict: Verdict }

export const WEIGHTS: Record<string, Record<string, number>> = {
  mbid: { shared: 100 },
  isrc: { shared: 50, deezer: 50, differ: -1 },
  acoustid: { shared: 50 },
  title: { equal: 40, near: 40, cut: 40, "other name": 40, differ: 0 },
  artist: { meet: 25, alias: 25, differ: 0 },
  length: { "3s": 10, "8s": 8, "20s": 6, further: 4, unknown: 0 },
};
export const EXACT = 90, LIKELY = 68, WORDS = 65;

const weigh = (facts: Fact[]) => facts.reduce((n, f) => n + f.weight, 0);
const fact = (field: string, level: string): Fact => ({ field, level, weight: WEIGHTS[field]?.[level] ?? 0 });

function lengthFact(a: Normalized, b: Normalized): Fact {
  const d = lengthGap(a, b);
  if (d === undefined) return fact("length", "unknown");
  return fact("length", d <= 3 ? "3s" : d <= 8 ? "8s" : d <= 20 ? "20s" : "further");
}

function videoIsrc(a: Normalized, b: Normalized): boolean {
  const deezer = (n: Normalized) => new Set(n.keys.filter((k) => k && k.kind === "isrc" && k.how === "deezer").map((k) => k.value));
  const one = (v: Normalized, c: Normalized) => !!v.mv && !v.omv && shares(deezer(v), trusted(c, "isrc"));
  return (one(a, b) || one(b, a)) && (lengthGap(a, b) ?? Infinity) <= LIKELY_LENGTH_S;
}

function keyFacts(a: Normalized, b: Normalized): Fact[] {
  const out: Fact[] = [];
  for (const kind of ["mbid", "isrc", "acoustid"] as const) {
    const x = trusted(a, kind), y = trusted(b, kind);
    if (!x.size || !y.size) continue;
    out.push(fact(kind, shares(x, y) ? "shared" : "differ"));
  }
  return out;
}

function creditFact(a: Normalized, b: Normalized): { fact: Fact; why: string; named: boolean } {
  const differ = creditsDiffer(a, b), named = !!differ && !creditsDiffer(withAkaNames(a), withAkaNames(b));
  return { fact: fact("artist", !differ ? "meet" : named ? "alias" : "differ"), why: differ, named };
}

const judgement = (verdict: Verdict, facts: Fact[], veto?: string): Judgement => ({
  level: verdict.level === "none" ? "none" : verdict.level === "likely" && (verdict.names || verdict.offer) ? "offer" : verdict.level,
  score: weigh(facts), facts, ...(veto ? { veto } : {}), verdict,
});

function byMetadata(a: Normalized, b: Normalized, title: Fact): Judgement {
  const c = creditFact(a, b), len = lengthFact(a, b), facts = [title, c.fact, len];
  if (!sameVersions(a, b)) return judgement({ level: "none", why: "version differs" }, facts, "version differs");
  if (c.fact.level === "differ") return judgement({ level: "none", why: c.why }, facts);
  if (weigh(facts) < LIKELY) return judgement({ level: "none", why: "length unknown" }, facts);
  return judgement({ level: "likely", why: "metadata", ...(c.named ? { names: true as const } : {}) }, facts);
}

function judgeReading(a: Normalized, b: Normalized): Judgement {
  if (a.omv || b.omv) return judgement({ level: "none", why: "music video" }, [fact("video", "official")], "music video");
  const keys = keyFacts(a, b);
  const mbid = keys.find((f) => f.field === "mbid");
  if (mbid) return mbid.level === "shared" ? judgement({ level: "exact", why: "mbid" }, keys)
    : judgement({ level: "none", why: "mbid differs" }, keys, "mbid differs");
  const agree = titlesMeet(a, b);
  const title = fact("title", agree === "names" ? "other name" : !agree ? "differ" : a.title === b.title ? "equal" : "near");
  for (const kind of ["isrc", "acoustid"] as const) {
    if (!keys.some((f) => f.field === kind && f.level === "shared") || !sameVersions(a, b)) continue;
    const facts = [...keys, title];
    return weigh([fact(kind, "shared"), title]) >= EXACT ? judgement({ level: "exact", why: kind }, facts)
      : judgement({ level: "likely", why: kind, held: true }, facts);
  }
  if (agree === true && sameVersions(a, b) && videoIsrc(a, b)) {
    const c = creditFact(a, b);
    if (c.fact.level === "meet")
      return judgement({ level: "exact", why: "isrc" }, [...keys, fact("isrc", "deezer"), title, c.fact, lengthFact(a, b)]);
  }
  let plain: Judgement;
  if (agree) {
    plain = byMetadata(a, b, title);
    plain.facts.unshift(...keys);
    plain.score = weigh(plain.facts);
    if (plain.verdict.level !== "none") {
      if (agree === "names") plain = judgement({ ...plain.verdict, names: true }, plain.facts);
      return plain;
    }
  } else plain = judgement({ level: "none", why: "title differs" }, [...keys, title, lengthFact(a, b)]);
  const cuts = cutsOf(a, b).map(([x, y]) => byMetadata(x, y, fact("title", "cut")));
  return cuts.find((j) => j.verdict.level !== "none") ?? cuts[0] ?? plain;
}

function wordsReading(a: Normalized, b: Normalized): Judgement {
  const agree = titlesMeet(a, b);
  const title = fact("title", agree === "names" ? "other name" : !agree ? "differ" : a.title === b.title ? "equal" : "near");
  if (!agree) {
    const cut = cutsOf(a, b).find(([x, y]) => !creditsDiffer(x, y));
    return cut ? judgement({ level: "likely", why: "words" }, [fact("title", "cut"), fact("artist", "meet")])
      : judgement({ level: "none", why: "title differs" }, [title]);
  }
  const c = creditFact(a, b), facts = [title, c.fact];
  if (c.fact.level !== "differ" && weigh(facts) >= WORDS)
    return judgement({ level: "likely", why: "words", ...(agree === "names" || c.named ? { names: true as const } : {}) }, facts);
  if (cutsOf(a, b).some(([x, y]) => !creditsDiffer(x, y)))
    return judgement({ level: "likely", why: "words" }, [fact("title", "cut"), fact("artist", "meet")]);
  return judgement({ level: "none", why: c.why }, facts, c.why === "version differs" ? c.why : undefined);
}

export function judge(a: Normalized, b: Normalized, o: { words?: boolean } = {}): Judgement {
  const one = o.words ? wordsReading : judgeReading;
  if (!a.reading && !b.reading) return one(a, b);
  const all = readingsOf(a).flatMap((x) => readingsOf(b).map((y) => one(x, y)));
  return all.find((j) => j.verdict.level !== "none") ?? all[0];
}

export function rejudge(stored: Fact[]): { level: Level; score: number; facts: Fact[] } {
  const facts = stored.map((f) => f.field === "sound" || f.field === "veto" || f.field === "video" || f.field === "pairing" ? f : fact(f.field, f.level));
  const score = weigh(facts), has = (field: string, level?: string) => facts.some((f) => f.field === field && (!level || f.level === level));
  const out = (level: Level) => ({ level, score, facts });
  if (has("veto") || has("video") || has("mbid", "differ")) return out("none");
  if (has("mbid", "shared")) return out("exact");
  const title = facts.find((f) => f.field === "title");
  if (has("isrc", "deezer") && (title?.level === "equal" || title?.level === "near") && has("artist", "meet")) return out("exact");
  for (const kind of ["isrc", "acoustid"]) {
    if (!has(kind, "shared")) continue;
    return out(weigh([fact(kind, "shared"), ...(title ? [title] : [])]) >= EXACT ? "exact" : "likely");
  }
  if (!title || title.level === "differ" || has("artist", "differ") || score < LIKELY) return out("none");
  return out(title.level === "other name" || has("artist", "alias") ? "offer" : "likely");
}
