import { accessSync, constants, readdirSync, readFileSync, statSync } from "fs";
import { homedir } from "os";
import { basename, join } from "path";
import { canReadFirefox } from "../firefox-cookies";
import {
  bySignInOrder, FAMILY, LABELS, pickSignInBrowser,
  type BrowserId, type Discovery, type Family, type Packaging, type SignInBrowser, type Skipped,
} from "./browsers";

export interface LinuxProbe {
  env: NodeJS.ProcessEnv;
  home: string;
  read(path: string): string | null;
  list(dir: string): string[];
  runnable(path: string): boolean;
  which(name: string): string | null;
}

export function hostProbe(env: NodeJS.ProcessEnv = process.env): LinuxProbe {
  const runnable = (path: string): boolean => {
    try { accessSync(path, constants.X_OK); return statSync(path).isFile(); } catch { return false; }
  };
  return {
    env,
    home: env.HOME || homedir(),
    read: (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } },
    list: (dir) => { try { return readdirSync(dir); } catch { return []; } },
    runnable,
    which: (name) => {
      for (const dir of (env.PATH ?? "").split(":")) {
        if (dir.startsWith("/") && runnable(join(dir, name))) return join(dir, name);
      }
      return null;
    },
  };
}

export const KNOWN_DESKTOP: Record<string, BrowserId> = {
  "google-chrome": "chrome", "google-chrome-beta": "chrome", "google-chrome-unstable": "chrome", "com.google.Chrome": "chrome",
  "chromium-browser": "chromium", chromium: "chromium", "org.chromium.Chromium": "chromium", chromium_chromium: "chromium",
  "ungoogled-chromium": "ungoogled-chromium", "io.github.ungoogled_software.ungoogled_chromium": "ungoogled-chromium",
  "microsoft-edge": "edge", "com.microsoft.Edge": "edge",
  "brave-browser": "brave", "com.brave.Browser": "brave", brave_brave: "brave",
  "vivaldi-stable": "vivaldi", "com.vivaldi.Vivaldi": "vivaldi",
  opera: "opera", "com.opera.Opera": "opera",
  firefox: "firefox", "firefox-esr": "firefox", "org.mozilla.firefox": "firefox", firefox_firefox: "firefox",
  librewolf: "librewolf", "io.gitlab.librewolf-community": "librewolf",
  floorp: "floorp", "one.ablaze.floorp": "floorp",
  zen: "zen", "app.zen_browser.zen": "zen",
  waterfox: "waterfox", "net.waterfox.waterfox": "waterfox",
};

export const SANDBOX_SUPPORT: Record<"flatpak" | "snap", Record<Family, boolean>> = {
  flatpak: { chromium: true, firefox: true },
  snap: { chromium: false, firefox: false },
};

function xdgList(value: string | undefined, fallback: string[]): string[] {
  const dirs = (value ?? "").split(":").filter((d) => d.startsWith("/"));
  return dirs.length ? dirs : fallback;
}
function xdgDir(value: string | undefined, fallback: string): string {
  return value?.startsWith("/") ? value : fallback;
}
const dataHome = (p: LinuxProbe) => xdgDir(p.env.XDG_DATA_HOME, join(p.home, ".local/share"));
const dataDirs = (p: LinuxProbe) => xdgList(p.env.XDG_DATA_DIRS, ["/usr/local/share", "/usr/share"]);

function applicationDirs(p: LinuxProbe): string[] {
  return [...new Set([dataHome(p), ...dataDirs(p)].map((d) => join(d, "applications")))];
}

export function findDesktopFiles(p: LinuxProbe, id: string): string[] {
  const file = `${id}.desktop`;
  return applicationDirs(p).filter((dir) => p.list(dir).includes(file)).map((dir) => join(dir, file));
}

function liveDesktopFiles(p: LinuxProbe, id: string): string[] {
  const files = findDesktopFiles(p, id);
  const first = files[0] === undefined ? null : p.read(files[0]);
  if (first !== null && iniGroup(first, "Desktop Entry").get("Hidden") === "true") return [];
  return files;
}

function iniGroup(text: string, group: string): Map<string, string> {
  const out = new Map<string, string>();
  let inGroup = false;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("[")) { inGroup = line === `[${group}]`; continue; }
    if (!inGroup) continue;
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    if (!out.has(key)) out.set(key, line.slice(eq + 1).trim());
  }
  return out;
}

function mimeappsFiles(p: LinuxProbe): string[] {
  const desktops = (p.env.XDG_CURRENT_DESKTOP ?? "").split(":").filter(Boolean).map((d) => d.toLowerCase());
  const names = [...desktops.map((d) => `${d}-mimeapps.list`), "mimeapps.list"];
  const dirs = [
    xdgDir(p.env.XDG_CONFIG_HOME, join(p.home, ".config")),
    ...xdgList(p.env.XDG_CONFIG_DIRS, ["/etc/xdg"]),
    join(dataHome(p), "applications"),
    ...dataDirs(p).map((d) => join(d, "applications")),
  ];
  return dirs.flatMap((dir) => names.map((n) => join(dir, n)));
}

export function defaultDesktopId(p: LinuxProbe): string | null {
  const files = mimeappsFiles(p).map((f) => p.read(f)).filter((t): t is string => t !== null);
  for (const scheme of ["x-scheme-handler/https", "x-scheme-handler/http"]) {
    for (const text of files) {
      const list = iniGroup(text, "Default Applications").get(scheme);
      for (const entry of (list ?? "").split(";").map((e) => e.trim())) {
        if (!entry.endsWith(".desktop")) continue;
        const id = entry.slice(0, -".desktop".length);
        if (liveDesktopFiles(p, id).length) return id;
      }
    }
  }
  return null;
}

function unescapeValue(v: string): string {
  return v.replace(/\\([sntr\\])/g, (_, c: string) => ({ s: " ", n: "\n", t: "\t", r: "\r", "\\": "\\" })[c]!);
}

const FIELD_CODES = new Set(["%f", "%F", "%u", "%U", "%i", "%c", "%k", "%d", "%D", "%n", "%N", "%v", "%m"]);
const FLATPAK_FORWARDING = new Set(["--file-forwarding", "@@u", "@@"]);

export function parseExec(exec: string): string[] | null {
  const s = unescapeValue(exec);
  const args: { text: string; quoted: boolean }[] = [];
  let i = 0;
  while (i < s.length) {
    if (s[i] === " " || s[i] === "\t") { i++; continue; }
    let text = "", quoted = false;
    while (i < s.length && s[i] !== " " && s[i] !== "\t") {
      if (s[i] === '"') {
        quoted = true;
        i++;
        while (i < s.length && s[i] !== '"') {
          if (s[i] === "\\") {
            if (i + 1 >= s.length) return null;
            i++;
          }
          text += s[i++];
        }
        if (i >= s.length) return null;
        i++;
      } else {
        text += s[i++];
      }
    }
    args.push({ text, quoted });
  }
  const argv: string[] = [];
  for (const a of args) {
    if (!a.quoted && FIELD_CODES.has(a.text)) continue;
    argv.push(a.quoted ? a.text : a.text.replace(/%%/g, "%"));
  }
  if (argv.length === 0) return null;
  return basename(argv[0]!) === "flatpak" ? argv.filter((a) => !FLATPAK_FORWARDING.has(a)) : argv;
}

const FLATPAK_VALUE_OPTIONS = new Set([
  "--installation", "--arch", "--branch", "--command", "--cwd", "--commit", "--runtime", "--runtime-version",
  "--runtime-commit", "--app-path", "--usr-path", "--instance-id-fd", "--parent-pid",
  "--share", "--unshare", "--socket", "--nosocket", "--device", "--nodevice", "--allow", "--disallow",
  "--filesystem", "--nofilesystem", "--add-policy", "--remove-policy", "--usb", "--nousb", "--env", "--unset-env",
  "--env-fd", "--own-name", "--talk-name", "--no-talk-name", "--system-own-name", "--system-talk-name",
  "--system-no-talk-name", "--a11y-own-name", "--persist",
]);
const FLATPAK_FLAGS = new Set([
  "--user", "--system", "--verbose", "--ostree-verbose", "--devel", "--no-session-bus", "--session-bus",
  "--no-a11y-bus", "--a11y-bus", "--sandbox", "--log-session-bus", "--log-system-bus", "--log-a11y-bus",
  "--die-with-parent", "--parent-expose-pids", "--parent-share-pids", "--file-forwarding", "--no-documents-portal",
]);

function flatpakWord(argv: string[], from: number, seen: [string, string][] = []): number {
  for (let i = from; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("-")) return i;
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq >= 0) { seen.push([a.slice(0, eq), a.slice(eq + 1)]); continue; }
      if (FLATPAK_VALUE_OPTIONS.has(a)) { seen.push([a, argv[++i] ?? ""]); continue; }
      if (!FLATPAK_FLAGS.has(a)) return -1;
      seen.push([a, ""]);
    } else if (!/^-[uvdp]+$/.test(a)) return -1;
  }
  return -1;
}

const SNAP_BIN_DIRS = ["/snap/bin/", "/var/lib/snapd/snap/bin/"];

function flatpakAppIndex(argv: string[]): number {
  if (basename(argv[0] ?? "") !== "flatpak") return -1;
  const run = flatpakWord(argv, 1);
  return run > 0 && argv[run] === "run" ? flatpakWord(argv, run + 1) : -1;
}

export function packagingOf(argv: string[]): { packaging: Packaging; appId?: string } {
  const app = flatpakAppIndex(argv);
  if (app > 0) return { packaging: "flatpak", appId: argv[app] };
  const snap = argv.find((a) => SNAP_BIN_DIRS.some((d) => a.startsWith(d)));
  if (snap) return { packaging: "snap", appId: basename(snap).split(".")[0]! };
  return { packaging: "native" };
}

interface EnvRun { program: number; clears: boolean; unsets: string[]; sets: string[] }

const ENV_LONG_FLAGS = new Set(["--ignore-environment", "--null", "--debug", "--list-signal-handling"]);
const ENV_LONG_VALUES = new Set(["--unset", "--chdir", "--argv0"]);
const ENV_SIGNALS = new Set(["--block-signal", "--default-signal", "--ignore-signal"]);

function readEnv(argv: string[]): EnvRun | null {
  const r: EnvRun = { program: -1, clears: false, unsets: [], sets: [] };
  let i = 1;
  for (; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--") { i++; break; }
    if (a === "-") { r.clears = true; continue; }
    if (!a.startsWith("-")) break;
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const name = eq < 0 ? a : a.slice(0, eq);
      if (ENV_SIGNALS.has(name)) continue;
      if (ENV_LONG_FLAGS.has(name) && eq < 0) { if (name === "--ignore-environment") r.clears = true; continue; }
      if (!ENV_LONG_VALUES.has(name)) return null;
      const value = eq < 0 ? argv[++i] : a.slice(eq + 1);
      if (value === undefined) return null;
      if (name === "--unset") r.unsets.push(value);
      continue;
    }
    for (let k = 1; k < a.length; k++) {
      const c = a[k]!;
      if (c === "i") { r.clears = true; continue; }
      if (c === "0" || c === "v") continue;
      if (c !== "u" && c !== "C" && c !== "a") return null;
      const value = k + 1 < a.length ? a.slice(k + 1) : argv[++i];
      if (value === undefined) return null;
      if (c === "u") r.unsets.push(value);
      break;
    }
  }
  for (; i < argv.length && argv[i]!.includes("="); i++) r.sets.push(argv[i]!.slice(0, argv[i]!.indexOf("=")));
  r.program = i < argv.length ? i : -1;
  return r.program < 0 ? null : r;
}

function programIndex(argv: string[]): number {
  if (basename(argv[0]!) !== "env") return 0;
  return readEnv(argv)?.program ?? -1;
}

function programOf(argv: string[]): string | undefined {
  const i = programIndex(argv);
  return i < 0 ? undefined : argv[i];
}

const SHELLS = new Set(["sh", "bash", "dash", "zsh", "ksh", "mksh", "fish", "csh", "tcsh"]);
const WRAPPERS = new Set(["env", "prime-run", "firejail", "nvidia-offload", "gamemoderun"]);
const movedVar = (name: string) => name === "HOME" || name === "TMPDIR" || /^XDG_\w+_HOME$/.test(name);

export function launchRefusal(argv: string[]): string | null {
  if (basename(argv[0]!) === "flatpak") return flatpakRefusal(argv);
  const env = basename(argv[0]!) === "env" ? readEnv(argv) : null;
  if (env?.clears) return "env clears the environment";
  const unset = env?.unsets.find(movedVar);
  if (unset) return `env unsets ${unset}`;
  const set = env?.sets.find(movedVar);
  if (set) return `env sets ${set}`;
  const program = basename(programOf(argv) ?? "");
  if (env && program === "flatpak") return "env runs flatpak";
  return SHELLS.has(program) || WRAPPERS.has(program) ? `runs through ${program}` : null;
}

function flatpakRefusal(argv: string[]): string | null {
  const seen: [string, string][] = [];
  const run = flatpakWord(argv, 1, seen);
  if (run < 0 || argv[run] !== "run" || flatpakWord(argv, run + 1, seen) < 0) return null;
  for (const [name, value] of seen) {
    const command = basename(value);
    if (name === "--command" && (SHELLS.has(command) || WRAPPERS.has(command))) return `flatpak runs through ${command}`;
    if (name === "--env" && movedVar(value.split("=")[0]!)) return `flatpak sets ${value.split("=")[0]}`;
    if (name === "--unset-env" && movedVar(value)) return `flatpak unsets ${value}`;
    if (name === "--env-fd") return "flatpak reads its environment from a descriptor";
  }
  return null;
}

export function launchArgv(argv: string[]): string[] | null {
  const end = basename(argv[0]!) === "flatpak" ? flatpakAppIndex(argv) : programIndex(argv);
  return end < 0 ? null : argv.slice(0, end + 1);
}

function isRunnable(p: LinuxProbe, program: string | undefined): boolean {
  if (!program) return false;
  return program.startsWith("/") ? p.runnable(program) : p.which(program) !== null;
}

export function discoverLinux(p: LinuxProbe, sqliteOk: boolean = canReadFirefox(), support = SANDBOX_SUPPORT): Discovery {
  const found: SignInBrowser[] = [];
  const skipped: Skipped[] = [];
  const byArgv = new Map<string, SignInBrowser | Skipped>();
  const byPath = new Map<string, SignInBrowser | Skipped>();

  for (const [desktopId, id] of Object.entries(KNOWN_DESKTOP)) {
    for (const path of liveDesktopFiles(p, desktopId)) {
      const text = p.read(path);
      const group = text === null ? undefined : iniGroup(text, "Desktop Entry");
      const exec = group?.get("Exec");
      const tryExec = group?.get("TryExec");
      const parsed = exec === undefined ? null : parseExec(exec);
      if (!parsed) continue;
      const refusal = launchRefusal(parsed);
      const launch = refusal ? null : launchArgv(parsed);
      const argv = launch ?? parsed;
      const key = JSON.stringify(argv);
      const seen = byArgv.get(key);
      if (seen) { byPath.set(path, seen); continue; }

      const family = FAMILY[id];
      const { packaging, appId } = packagingOf(argv);
      const skip = (why: Skipped["why"], detail?: string | null): Skipped =>
        ({ id, label: LABELS[id], packaging, why, ...(detail ? { detail } : {}) });
      let entry: SignInBrowser | Skipped;
      if (!launch || !isRunnable(p, programOf(argv)) || (tryExec !== undefined && !isRunnable(p, unescapeValue(tryExec)))) entry = skip("not-runnable", refusal);
      else if (packaging !== "native" && packaging !== "windows" && !support[packaging][family]) entry = skip("sandbox");
      else if (family === "firefox" && !sqliteOk) entry = skip("no-sqlite");
      else entry = { id, label: LABELS[id], family, packaging, argv, ...(appId ? { appId } : {}), desktopFile: path };

      if ("why" in entry) skipped.push(entry);
      else found.push(entry);
      byArgv.set(key, entry);
      byPath.set(path, entry);
    }
  }

  found.sort(bySignInOrder);
  const d: Discovery = { preferred: null, found, skipped };
  const defaultId = defaultDesktopId(p);
  const defaultPath = defaultId && defaultId in KNOWN_DESKTOP ? liveDesktopFiles(p, defaultId)[0] : undefined;
  const chosen = defaultPath ? byPath.get(defaultPath) : undefined;
  if (chosen && "why" in chosen) d.defaultSkipped = chosen;
  else if (chosen) d.preferred = chosen;
  d.preferred = pickSignInBrowser(d);
  return d;
}
