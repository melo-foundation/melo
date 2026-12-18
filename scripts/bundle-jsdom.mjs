#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const from = path.join(root, "sidecar");
const dest = process.argv[2];
if (!dest) { console.error("usage: bundle-jsdom.mjs <dest>"); process.exit(2); }
const nmOut = path.resolve(dest, "node_modules");
if (fs.existsSync(nmOut)) { console.error(`${nmOut} exists`); process.exit(2); }

const readPkg = (dir) => JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));

function locate(realDir, name) {
  for (let dir = realDir; ; dir = path.dirname(dir)) {
    const p = path.join(dir, "node_modules", name);
    if (fs.existsSync(path.join(p, "package.json"))) return fs.realpathSync(p);
    if (dir === from || path.dirname(dir) === dir) return null;
  }
}

const placed = new Map();
const top = path.dirname(nmOut);
function resolvedFrom(at, name) {
  for (let dir = at; ; dir = path.dirname(dir)) {
    if (path.basename(dir) !== "node_modules") {
      const hit = placed.get(path.join(dir, "node_modules", name));
      if (hit) return hit;
    }
    if (dir === top) return null;
  }
}

const start = locate(from, "jsdom");
if (!start) { console.error("sidecar/node_modules has no jsdom: run pnpm install --frozen-lockfile in sidecar"); process.exit(1); }
const queue = [[path.join(nmOut, "jsdom"), start]];
placed.set(queue[0][0], start);
while (queue.length) {
  const [at, real] = queue.shift();
  const pkg = readPkg(real);
  const optional = new Set([
    ...Object.keys(pkg.optionalDependencies ?? {}),
    ...Object.entries(pkg.peerDependenciesMeta ?? {}).filter(([, m]) => m?.optional).map(([n]) => n),
  ]);
  const names = new Set([
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.optionalDependencies ?? {}),
    ...Object.keys(pkg.peerDependencies ?? {}),
  ]);
  for (const name of names) {
    const dep = locate(real, name);
    if (!dep) {
      if (optional.has(name)) continue;
      throw new Error(`${pkg.name}: ${name} is not installed`);
    }
    const seen = resolvedFrom(at, name);
    if (seen === dep) continue;
    const target = seen === null ? path.join(nmOut, name) : path.join(at, "node_modules", name);
    placed.set(target, dep);
    queue.push([target, dep]);
  }
}

for (const [target, real] of placed) {
  fs.cpSync(real, target, {
    recursive: true, dereference: true,
    filter: (src) => path.basename(src) !== "node_modules",
  });
}
console.log(`${placed.size} packages -> ${nmOut}`);
