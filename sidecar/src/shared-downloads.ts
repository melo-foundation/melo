import { readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "fs";
import { join, resolve } from "path";

export const SHARED_LIST = "import-shared.json";
let shared = new Set<string>();

const norm = (p: string) => (process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p));

function filesUnder(dir: string): string[] {
  let names: string[] = [];
  try { names = readdirSync(dir, { recursive: true }) as string[]; } catch { return []; }
  const out: string[] = [];
  for (const n of names) {
    const p = join(dir, n);
    try { if (statSync(p).isFile()) out.push(p); } catch { }
  }
  return out;
}

export function loadSharedDownloads(dataDir: string, downloadPath: string): number {
  shared = new Set();
  const listPath = join(dataDir, SHARED_LIST);
  try {
    const list = JSON.parse(readFileSync(listPath, "utf-8"));
    if (Array.isArray(list)) { shared = new Set(list.map(String).map(norm)); return shared.size; }
  } catch { }
  let rec: { result?: unknown } = {};
  try { rec = JSON.parse(readFileSync(join(dataDir, "import.json"), "utf-8")); } catch { return 0; }
  if (rec?.result !== "imported") return 0;
  const list = downloadPath ? filesUnder(downloadPath).map(norm) : [];
  shared = new Set(list);
  try { writeFileSync(listPath, JSON.stringify(list)); } catch (e) { console.error(`[library] ${listPath}:`, e); }
  console.error(`[library] ${list.length} downloaded files are shared with melo; they are never deleted or rewritten here`);
  return shared.size;
}

export function shareDownloads(dataDir: string, paths: Iterable<string>): number {
  const before = shared.size;
  for (const p of paths) shared.add(norm(p));
  if (shared.size === before) return 0;
  const listPath = join(dataDir, SHARED_LIST);
  try { writeFileSync(listPath, JSON.stringify([...shared])); } catch (e) { console.error(`[library] ${listPath}:`, e); }
  return shared.size - before;
}

export const isSharedDownload = (path: string): boolean => shared.size > 0 && shared.has(norm(path));

export function removeOwnFile(path: string): void {
  if (isSharedDownload(path)) return;
  unlinkSync(path);
}

export function resetSharedDownloadsForTest(): void { shared = new Set(); }
