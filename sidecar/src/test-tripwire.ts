import fs from "fs";
import { createRequire, syncBuiltinESMExports } from "module";
import { isRealProfile, RealProfileError } from "./real-home-guard";

const trips: string[] = [];
export function realProfileTrips(): string[] { return trips.slice(); }
export function forgetTrips(from: number): void { trips.length = from; }

function check(p: unknown): void {
  const path = typeof p === "string" ? p : p instanceof URL ? p.href : Buffer.isBuffer(p) ? p.toString() : "";
  if (path && isRealProfile(path)) { trips.push(path); throw new RealProfileError(path); }
}

let armed = false;
export function tripRealProfiles(): void {
  if (armed) return;
  armed = true;
  const f = fs as any;
  for (const name of ["openSync", "readFileSync", "copyFileSync", "cpSync", "createReadStream", "readdirSync", "open",
                      "readFile", "copyFile", "cp", "readdir", "opendirSync", "opendir"]) {
    const orig = f[name];
    if (typeof orig !== "function") continue;
    f[name] = function (this: unknown, p: unknown, ...rest: unknown[]) { check(p); return orig.call(this, p, ...rest); };
  }
  for (const name of ["open", "readFile", "copyFile", "cp", "readdir", "opendir"]) {
    const orig = f.promises[name];
    f.promises[name] = function (this: unknown, p: unknown, ...rest: unknown[]) { check(p); return orig.call(this, p, ...rest); };
  }
  const sqlite = createRequire(import.meta.url)("node:sqlite");
  const Db = sqlite.DatabaseSync;
  sqlite.DatabaseSync = class extends Db { constructor(p: unknown, ...rest: unknown[]) { check(p); super(p, ...rest); } };
  syncBuiltinESMExports();
}
