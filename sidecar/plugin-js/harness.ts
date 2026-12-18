import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import vm from "vm";

const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = join(here, "..", "..");

export interface QmlRect { x: number; y: number; width: number; height: number }
export interface QmlPoint { x: number; y: number }

const Qt = {
  rect: (x: number, y: number, width: number, height: number): QmlRect =>
    ({ x, y, width, height }),
  point: (x: number, y: number): QmlPoint => ({ x, y }),
};

export interface LoadedScript {
  globals: Record<string, unknown>;
  warnings: string[];
}

export function loadQmlJsFrom(dir: string, file: string): LoadedScript {
  const warnings: string[] = [];
  const record = (...a: unknown[]) => { warnings.push(a.join(" ")); };
  const sandbox: Record<string, unknown> = {
    Qt,
    console: { log: () => {}, warn: record, error: record },
  };
  const seeded = new Set(Object.keys(sandbox));
  vm.createContext(sandbox);
  const text = readFileSync(join(dir, file), "utf8")
    .replace(/^\s*\.(pragma|import)[^\n]*/gm, "");
  vm.runInContext(text, sandbox, { filename: file });
  const globals: Record<string, unknown> = {};
  for (const key of Object.keys(sandbox))
    if (!seeded.has(key)) globals[key] = sandbox[key];
  return { globals, warnings };
}
