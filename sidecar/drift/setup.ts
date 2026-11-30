import { mkdirSync, mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { setEnv } from "../src/env";
import { setUpFetch } from "../src/proxy";
import type { CookieSource } from "../src/settings";

// as main.ts: youtube.com's headers pass undici's 16 KB
setUpFetch();

// Fresh anonymous guest session per run: a temp dataDir means an empty
// cookie jar — CI has no personalization, and these tests only assert
// STRUCTURE (fields parse, tokens chain), never content.
export const DRIFT_DATA_DIR = mkdtempSync(join(tmpdir(), "melo-drift-"));

setEnv({
  dataDir: DRIFT_DATA_DIR,
  musicDir: DRIFT_DATA_DIR,
  ytdlpPath: join(DRIFT_DATA_DIR, "bin", process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp"),
  osPrefersDark: true,
  appVersion: "drift",
});

export const CK: [CookieSource, string, string] = ["guest", "", "drift"];

// Ubiquitous video by a YouTube-owned artist, unlikely to be taken down
export const STABLE_VIDEO = "dQw4w9WgXcQ";

// A response a failing test keeps, in MELO_DRIFT_OUT (the workflow uploads it) or the
// run's data folder: the log alone says only which field was missing.
export function keepResponse(name: string, data: unknown): string {
  const dir = process.env.MELO_DRIFT_OUT || join(DRIFT_DATA_DIR, "out");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${name}-${Date.now()}.json`);
  writeFileSync(file, JSON.stringify(data, null, 1));
  return file;
}

// Where keys matching `want` sit in a response, for a failure message.
export function keyPaths(o: unknown, want: RegExp, at = "", out: string[] = []): string[] {
  if (o && typeof o === "object")
    for (const [k, v] of Object.entries(o)) {
      const p = at ? `${at}.${k}` : k;
      if (want.test(k)) out.push(p);
      if (out.length < 8) keyPaths(v, want, p, out);
    }
  return out;
}

// A bot wall fails the test: users meet it as a track that does not play.
export function isBotWall(message: string): boolean {
  return /sign in to confirm|not a bot|captcha|consent/i.test(message);
}

/** The failure line, with "bot wall" named when it is one. */
export function failure(message: string): string {
  return isBotWall(message) ? `bot wall: ${message}` : message;
}
