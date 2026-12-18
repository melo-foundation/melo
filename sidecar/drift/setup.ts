import { mkdirSync, mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { setEnv } from "../src/env";
import { setUpFetch } from "../src/proxy";
import type { CookieSource } from "../src/settings";

setUpFetch();

export const DRIFT_DATA_DIR = mkdtempSync(join(tmpdir(), "melo-drift-"));

setEnv({
  dataDir: DRIFT_DATA_DIR,
  musicDir: DRIFT_DATA_DIR,
  ytdlpPath: join(DRIFT_DATA_DIR, "bin", process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp"),
  osPrefersDark: true,
  appVersion: "drift",
});

export const CK: [CookieSource, string, string] = ["guest", "", "drift"];

export const STABLE_VIDEO = "dQw4w9WgXcQ";

export function keepResponse(name: string, data: unknown): string {
  const dir = process.env.MELO_DRIFT_OUT || join(DRIFT_DATA_DIR, "out");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${name}-${Date.now()}.json`);
  writeFileSync(file, JSON.stringify(data, null, 1));
  return file;
}

export function keyPaths(o: unknown, want: RegExp, at = "", out: string[] = []): string[] {
  if (o && typeof o === "object")
    for (const [k, v] of Object.entries(o)) {
      const p = at ? `${at}.${k}` : k;
      if (want.test(k)) out.push(p);
      if (out.length < 8) keyPaths(v, want, p, out);
    }
  return out;
}

export function isBotWall(message: string): boolean {
  return /sign in to confirm|not a bot|captcha|consent/i.test(message);
}

export function failure(message: string): string {
  return isBotWall(message) ? `bot wall: ${message}` : message;
}
