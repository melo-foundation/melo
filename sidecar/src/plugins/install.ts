import { existsSync, mkdirSync, realpathSync, renameSync, rmSync } from "fs";
import { randomBytes } from "crypto";
import { basename, dirname, join } from "path";
import { loadPluginDir, isSemver, compareVersions } from "./manifest";
import { installedPlugin, pluginRoots, replacePlugin, forgetPlugin, rescanPlugins, listPlugins, needsNewer,
         pluginIdFor, type PluginInfo } from "./manager";

export const DAMAGED = "The file is damaged.";

export interface Inspected {
  staged: string; id: string; name: string; version: string; author: string;
  homepage?: string; license?: string;
  warnings: string[];
  installed: string;
  action: "install" | "update" | "reinstall" | "older";
  grows: boolean;
  newWarnings: string[];
}

const stagingRoot = (root: string) => join(root, "plugin-staging");
const backupDir = (root: string, id: string) => join(root, "plugin-backup", id);

export function newStagingDir(root = pluginRoots()?.root ?? ""): string {
  const dir = join(stagingRoot(root), randomBytes(8).toString("hex"));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function staged(dir: string): string | null {
  const roots = pluginRoots();
  if (!roots || typeof dir !== "string" || !dir) return null;
  try {
    const real = realpathSync(dir);
    return dirname(real) === realpathSync(stagingRoot(roots.root)) ? real : null;
  } catch { return null; }
}

export function inspectStaged(dir: string, appVersion?: string): Inspected | { error: string } {
  const at = staged(dir);
  if (!at) return { error: DAMAGED };
  const loaded = loadPluginDir(at);
  if (loaded.error || !loaded.manifest) return { error: loaded.error ?? DAMAGED };
  const m = loaded.manifest;
  if (!isSemver(m.version)) return { error: "Its version must look like 0.2.0." };
  if (!m.author) return { error: "It names no author." };
  const newer = needsNewer(loaded, appVersion);
  if (newer) return { error: newer };
  const had = installedPlugin(m.id);
  if (had?.bundled) return { error: `melo ships ${had.name}; it updates with melo.` };
  const cmp = had ? compareVersions(m.version, had.version) : 0;
  const grows = !!had && had.enabled && had.grows(loaded);
  return {
    staged: at, id: m.id, name: m.name, version: m.version, author: m.author,
    ...(m.homepage ? { homepage: m.homepage } : {}), ...(m.license ? { license: m.license } : {}),
    warnings: loaded.warnings,
    installed: had?.version ?? "",
    action: !had ? "install" : cmp > 0 ? "update" : cmp === 0 ? "reinstall" : "older",
    grows,
    newWarnings: grows ? loaded.warnings.filter((w) => !had!.warnings.includes(w)) : [],
  };
}

export function clearStaging(root: string): void {
  rmSync(stagingRoot(root), { recursive: true, force: true });
}

export function discardStaged(dir: string): void {
  const at = staged(dir);
  if (at) rmSync(at, { recursive: true, force: true });
}

function rename(from: string, to: string): void {
  const until = Date.now() + 2000;
  for (;;) {
    try { renameSync(from, to); return; }
    catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if ((code !== "EBUSY" && code !== "EPERM" && code !== "EACCES") || Date.now() > until) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}

export function installStaged(dir: string, o: { agreed?: boolean; appVersion?: string } = {}): PluginInfo[] {
  const roots = pluginRoots();
  const r = inspectStaged(dir, o.appVersion);
  if ("error" in r) throw new Error(r.error);
  if (!roots) throw new Error(DAMAGED);
  const had = installedPlugin(r.id);
  if (!had) {
    const target = join(roots.pluginsDir, r.id);
    if (existsSync(target)) throw new Error(`A folder named ${r.id} is already in the plugins folder.`);
    rename(r.staged, target);
    return rescanPlugins();
  }
  const backup = backupDir(roots.root, r.id);
  return replacePlugin(r.id, (target) => {
    rmSync(backup, { recursive: true, force: true });
    mkdirSync(dirname(backup), { recursive: true });
    rename(target, backup);
    rename(r.staged, target);
  }, { agreed: o.agreed === true, fromUpdate: true });
}

export function hasBackup(id: string): boolean {
  const roots = pluginRoots();
  return !!roots && /^[a-z0-9][a-z0-9_-]*$/i.test(id) && existsSync(join(backupDir(roots.root, id), "manifest.json"));
}

export function rollBack(instance: string): PluginInfo[] {
  const id = pluginIdFor(instance);
  const roots = pluginRoots();
  if (!roots || !hasBackup(id) || !installedPlugin(id) || installedPlugin(id)!.bundled) return listPlugins();
  const backup = backupDir(roots.root, id);
  return replacePlugin(id, (target) => {
    const away = join(stagingRoot(roots.root), `${basename(target)}-${randomBytes(4).toString("hex")}`);
    mkdirSync(stagingRoot(roots.root), { recursive: true });
    rename(target, away);
    rename(backup, target);
    rmSync(away, { recursive: true, force: true });
  });
}

export function uninstallPlugin(instance: string): PluginInfo[] {
  const id = pluginIdFor(instance);
  const roots = pluginRoots();
  const had = installedPlugin(id);
  if (!roots || !had || had.bundled) return listPlugins();
  forgetPlugin(id);
  rmSync(had.dir, { recursive: true, force: true });
  rmSync(backupDir(roots.root, id), { recursive: true, force: true });
  return rescanPlugins();
}
