import { SourceImports, type ImportDeps, type ImportMode, type ImportState } from "../source-import";

export const YOUTUBE = "youtube";
export const EVERY_MS = 12 * 60 * 60_000;
export const SHARE_EVERY_MS = 15 * 60_000;
export type SourceKind = "folder" | "share" | "remote" | "page";

export interface ImportCallDeps extends Omit<ImportDeps, "notify"> {
  notify(method: string, params: Record<string, unknown>): void;
  sources(): { id: string; kind: SourceKind }[];
  addNew(sourceId: string): boolean;
  now(): number;
  runKey?(sourceId: string): string;
  held?(sourceId: string): number;
}

export function importCalls(d: ImportCallDeps) {
  const withHeld = (s: ImportState): ImportState => !s.running && d.held ? { ...s, held: d.held(s.sourceId) } : { ...s };
  const jobs = new SourceImports({ ...d, notify: (s: ImportState) => d.notify("sources/importState", { ...withHeld(s) }) });
  const last = new Map<string, number>();
  const keyOf = (id: string) => d.runKey?.(id) ?? id;
  const known = (id: string) => d.sources().some((s) => s.id === id);
  return {
    jobs,
    start({ sourceId, mode }: { sourceId?: unknown; mode?: unknown }): { ok: boolean; error?: string } {
      const id = String(sourceId ?? "");
      if (!known(id)) return { ok: false, error: "This source cannot add its songs now." };
      const m: ImportMode = mode === "new" ? "new" : "all";
      last.set(keyOf(id), d.now());
      void jobs.start(id, m);
      return { ok: true };
    },
    stop({ sourceId }: { sourceId?: unknown }): { ok: true } {
      jobs.cancel(String(sourceId ?? ""));
      return { ok: true };
    },
    states(): { states: ImportState[] } {
      const out = jobs.all().map(withHeld);
      if (d.held) for (const s of d.sources())
        if (!out.some((x) => x.sourceId === s.id)) out.push({ sourceId: s.id, running: false, done: 0, added: 0, held: d.held(s.id) });
      return { states: out };
    },
    tick(): string[] {
      const started: string[] = [];
      for (const s of d.sources()) {
        if (s.kind === "page" || !d.addNew(s.id) || jobs.running(s.id)) continue;
        const at = last.get(keyOf(s.id));
        if (at !== undefined && d.now() - at < (s.kind === "share" ? SHARE_EVERY_MS : EVERY_MS)) continue;
        last.set(keyOf(s.id), d.now());
        void jobs.start(s.id, "new");
        started.push(s.id);
      }
      return started;
    },
    changed(sourceId: string): boolean {
      if (!known(sourceId) || !d.addNew(sourceId)) return false;
      last.set(keyOf(sourceId), d.now());
      void jobs.start(sourceId, "new");
      return true;
    },
  };
}
