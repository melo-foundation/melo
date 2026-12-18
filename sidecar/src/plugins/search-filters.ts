import { show } from "../show";

export const COMMON_FILTERS = {
  sort: ["views"],
  type: ["song", "video", "album", "artist", "playlist", "channel", "movie"],
  uploadDate: ["today", "week", "month", "year"],
  duration: ["short", "medium", "long"],
} as const;
export type CommonFilter = keyof typeof COMMON_FILTERS;
const COMMON_KEYS = Object.keys(COMMON_FILTERS) as CommonFilter[];

export interface FilterOption { value: string; label: string }
export interface CustomFilter { key: string; label: string; options: FilterOption[] }
export interface SearchFilters {
  common: Partial<Record<CommonFilter, string[]>>;
  custom: CustomFilter[];
  send?: Record<string, Record<string, string>>;
}

const KEY = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
const MAX_CUSTOM = 8, MAX_OPTIONS = 50, MAX_LABEL = 40, MAX_VALUE = 128;
const text = (v: unknown, max: number) => typeof v === "string" && v.trim() !== "" && v.length <= max;

export function searchFilters(raw: unknown): { filters?: SearchFilters; note?: string } {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return { note: "source.search must be { filters }; dropped" };
  const list = (raw as Record<string, unknown>).filters;
  if (list === undefined) return {};
  if (!Array.isArray(list)) return { note: "source.search.filters must be a list; dropped" };
  const out: SearchFilters = { common: {}, custom: [] };
  const dropped: string[] = [];
  const seen = new Set<string>();
  for (const [i, f] of list.entries()) {
    const at = `filters[${i}]`;
    if (f === null || typeof f !== "object" || Array.isArray(f) || !KEY.test(String((f as any).key ?? ""))) { dropped.push(at); continue; }
    const key = String((f as any).key);
    if (seen.has(key)) { dropped.push(`${at} (${key} again)`); continue; }
    const send = sendMap((f as any).send);
    if ((f as any).send !== undefined && !send) { dropped.push(`${at}.send`); continue; }
    if ((COMMON_KEYS as string[]).includes(key)) {
      const all = COMMON_FILTERS[key as CommonFilter] as readonly string[];
      const asked = (f as any).values ?? (send ? Object.keys(send) : undefined);
      if (asked !== undefined && (!Array.isArray(asked) || !asked.length || asked.some((v) => !all.includes(v)))) {
        dropped.push(`${at} (${key}: ${show(asked)})`); continue;
      }
      out.common[key as CommonFilter] = asked ? [...new Set(asked as string[])] : [...all];
    } else {
      if (out.custom.length >= MAX_CUSTOM) { dropped.push(`${at} (more than ${MAX_CUSTOM})`); continue; }
      const options = Array.isArray((f as any).options)
        ? (f as any).options.filter((o: any) => o && text(o.value, MAX_VALUE) && text(o.label, MAX_LABEL))
                            .map((o: any) => ({ value: String(o.value), label: String(o.label).trim() })).slice(0, MAX_OPTIONS)
        : [];
      if (!text((f as any).label, MAX_LABEL) || !options.length) { dropped.push(`${at} (${key}: needs label and options)`); continue; }
      out.custom.push({ key, label: String((f as any).label).trim(), options });
    }
    seen.add(key);
    if (send) (out.send ??= {})[key] = send;
  }
  if (!Object.keys(out.common).length && !out.custom.length) return dropped.length ? { note: `source.search.filters: dropped ${dropped.join(", ")}` } : {};
  return { filters: out, ...(dropped.length ? { note: `source.search.filters: dropped ${dropped.join(", ")}` } : {}) };
}

function sendMap(v: unknown): Record<string, string> | undefined {
  if (v === undefined || v === null || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, s] of Object.entries(v)) {
    if (typeof s !== "string" || s.length > MAX_VALUE) return undefined;
    out[k] = s;
  }
  return Object.keys(out).length ? out : undefined;
}

export function filtersFor(decl: SearchFilters | undefined, chosen: unknown): Record<string, string> {
  if (!decl || chosen === null || typeof chosen !== "object" || Array.isArray(chosen)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(chosen as Record<string, unknown>)) {
    if (typeof v !== "string") continue;
    const ok = (decl.common[k as CommonFilter] ?? []).includes(v) || decl.custom.some((c) => c.key === k && c.options.some((o) => o.value === v));
    if (ok) out[k] = decl.send?.[k]?.[v] ?? v;
  }
  return out;
}

export const filterKeys = (decl: SearchFilters | undefined): string[] =>
  decl ? [...Object.keys(decl.common), ...decl.custom.map((c) => c.key)] : [];

export function manifestFilterKeys(m: any): string[] {
  const raw = m?.source?.search;
  return raw === undefined ? [] : filterKeys(searchFilters(raw).filters);
}

export const shownFilters = (decl: SearchFilters | undefined): Omit<SearchFilters, "send"> | undefined =>
  decl ? { common: decl.common, custom: decl.custom } : undefined;
