import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { DatabaseSync } from "node:sqlite";

// A synthetic Firefox profile: youtube.com's own cookies, a container's and an
// embed's copy, and another site's. The real store is never in reach: HOME and
// XDG_CONFIG_HOME point into the scratch folder, and every test checks Firefox's
// folders are under it first. yt-dlp is a script that records the jar it got.
const h = vi.hoisted(() => ({ settings: {} as Record<string, unknown> }));
vi.mock("./settings", async (orig) => ({ ...(await orig<typeof import("./settings")>()), loadSettings: () => h.settings }));
import { readFirefoxDirectForTest } from "./guest-cookies";
import { firefoxRoots } from "./browsers";
import { cookieArgs } from "./streams";
import { FIREFOX_JAR, jarFolder } from "./firefox-jar";
import { ytdlp } from "./ytdlp";
import { setEnv } from "./env";

const now = Math.floor(Date.now() / 1000);
const root = mkdtempSync(join(tmpdir(), "melo-ffjar-test-"));
const ffRoot = join(root, ".mozilla", "firefox");
const db = join(ffRoot, "fake.default-release", "cookies.sqlite");
const log = join(root, "seen");
// tmpfs, as $XDG_RUNTIME_DIR is; skipped where the machine has none
const runtime = process.env.XDG_RUNTIME_DIR && existsSync(process.env.XDG_RUNTIME_DIR)
  ? mkdtempSync(join(process.env.XDG_RUNTIME_DIR, "melo-ffjar-test-")) : "";
const saved = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR };

function sealed(): void {
  const roots = firefoxRoots();
  if (!roots.length || roots.some((r) => !r.startsWith(root + "/"))) throw new Error(`real Firefox in reach: ${roots}`);
}

function writeProfile(visitor: string): void {
  rmSync(db, { force: true });
  const d = new DatabaseSync(db);
  d.exec(`CREATE TABLE moz_cookies (id INTEGER PRIMARY KEY, originAttributes TEXT NOT NULL DEFAULT '',
    name TEXT, value TEXT, host TEXT, path TEXT, expiry INTEGER, isSecure INTEGER); PRAGMA user_version = 16;`);
  const ins = d.prepare("INSERT INTO moz_cookies (originAttributes, name, value, host, path, expiry, isSecure) VALUES (?, ?, ?, ?, '/', ?, 1)");
  for (const [oa, name, value, host] of [
    ["", "VISITOR_INFO1_LIVE", visitor, ".youtube.com"],
    ["", "SAPISID", "fake-sapisid", ".youtube.com"],
    ["^userContextId=2", "VISITOR_INFO1_LIVE", "container", ".youtube.com"],
    ["^partitionKey=%28https%2Cexample.org%29", "VISITOR_INFO1_LIVE", "embed", ".youtube.com"],
    ["", "FAKE_BANK_SESSION", "not-a-real-secret", ".bank.example"],
  ]) ins.run(oa, name, value, host, (now + 86400) * 1000);
  d.close();
}

beforeAll(() => {
  process.env.HOME = root;
  process.env.XDG_CONFIG_HOME = join(root, ".config");
  process.env.MELO_CONFIG_DIR = join(root, "config");
  if (runtime) process.env.XDG_RUNTIME_DIR = runtime;
  mkdirSync(join(ffRoot, "fake.default-release"), { recursive: true });
  const fake = join(root, "yt-dlp");
  // the cookie argument, the jar's mode and text; or the browser flag it got
  writeFileSync(fake, `#!/bin/bash
shift 2
while [ $# -gt 0 ]; do
  case "$1" in
    --cookies) { echo "file $2"; stat -c '%a' "$2"; stat -c '%a' "$(dirname "$2")"; cat "$2"; } > "${log}"; shift ;;
    --cookies-from-browser) echo "browser $2" > "${log}"; shift ;;
  esac
  shift
done
`);
  chmodSync(fake, 0o755);
  setEnv({ dataDir: root, musicDir: root, ytdlpPath: fake, osPrefersDark: false, appVersion: "t" } as any);
  sealed();
  readFirefoxDirectForTest(true);
});
beforeEach(() => { sealed(); rmSync(log, { force: true }); h.settings = { cookieSource: "browser", browser: "firefox", cookieProfile: "Default" }; });
afterAll(() => {
  readFirefoxDirectForTest(false);
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  delete process.env.MELO_CONFIG_DIR;
  rmSync(root, { recursive: true, force: true });
  if (runtime) rmSync(runtime, { recursive: true, force: true });
});

describe("browser mode's yt-dlp cookies from Firefox", () => {
  it.skipIf(!runtime)("are youtube.com's own, in a 0600 jar on tmpfs that is gone when the run ends", async () => {
    writeProfile("mine");
    const args = await cookieArgs();
    expect(args).toEqual(["--cookies", FIREFOX_JAR]);
    await ytdlp([...args, "about:blank"]);
    const [file, mode, dirMode, ...text] = readFileSync(log, "utf-8").trim().split("\n");
    const path = file.slice("file ".length);
    expect(path.startsWith(runtime + "/melo-jar-")).toBe(true);
    expect([mode, dirMode]).toEqual(["600", "700"]);
    const jar = text.join("\n");
    expect(text[0]).toBe("# Netscape HTTP Cookie File");
    expect(jar).toContain("\tVISITOR_INFO1_LIVE\tmine");
    expect(jar).toContain("\tSAPISID\tfake-sapisid");
    for (const no of ["container", "embed", "bank"]) expect(jar).not.toContain(no);
    expect(existsSync(path)).toBe(false);
    expect(readdirSync(runtime)).toEqual([]);
  });

  it.skipIf(!runtime)("reads the store again for every run", async () => {
    writeProfile("second");
    await ytdlp([...(await cookieArgs()), "about:blank"]);
    expect(readFileSync(log, "utf-8")).toContain("\tsecond");
  });

  it("lets yt-dlp read Firefox where no folder is private and off disk", async () => {
    writeProfile("mine");
    // /tmp may be tmpfs; the package folder is on disk
    const disk = mkdtempSync(join(__dirname, "..", ".melo-ffjar-disk-"));
    process.env.XDG_RUNTIME_DIR = disk;
    try {
      expect(jarFolder()).toBeNull();
      await ytdlp([...(await cookieArgs()), "about:blank"]);
      expect(readFileSync(log, "utf-8").trim()).toBe("browser firefox");
    } finally {
      if (runtime) process.env.XDG_RUNTIME_DIR = runtime;
      rmSync(disk, { recursive: true, force: true });
    }
    expect(jarFolder(process.env, "darwin")).toBeNull();
  });

  it("falls back to yt-dlp's read with no Firefox store", async () => {
    rmSync(db, { force: true });
    expect(await cookieArgs()).toEqual(["--cookies-from-browser", "firefox"]);
  });
});
