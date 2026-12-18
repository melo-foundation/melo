import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const SRC = join(__dirname);
const CALL = /(?<![.\w])(execFileAsync|execFileSync|execFile|execSync|exec|spawnSync|spawn|fork)\(/g;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sources(p);
    return e.name.endsWith(".ts") && !e.name.endsWith(".test.ts") ? [p] : [];
  });
}

function callText(src: string, start: number): string {
  let depth = 0;
  for (let i = start; i < src.length; i++) {
    if (src[i] === "(") depth++;
    else if (src[i] === ")" && --depth === 0) return src.slice(start, i + 1);
  }
  return src.slice(start);
}

const EXEMPT = [{ file: join("signin", "launch.ts"), call: "browserSpawnOptions(" }];

describe("child processes", () => {
  const files = sources(SRC);

  it("all set windowsHide", () => {
    const missing: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, "utf-8");
      for (const m of src.matchAll(CALL)) {
        const text = callText(src, m.index! + m[0].length - 1);
        const rel = f.slice(SRC.length + 1);
        if (EXEMPT.some((e) => e.file === rel && text.includes(e.call))) continue;
        if (!text.includes("windowsHide")) {
          const line = src.slice(0, m.index).split("\n").length;
          missing.push(`${rel}:${line}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});
