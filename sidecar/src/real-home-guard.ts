import { userInfo } from "os";
import { resolve, sep } from "path";

export class RealProfileError extends Error {
  constructor(readonly path: string) { super(`a test reached a real browser profile or keyring: ${path}`); }
}

const PROFILE = new RegExp("^(?:" + [
  "\\.mozilla", "\\.config/mozilla", "\\.librewolf", "\\.config/librewolf", "\\.waterfox", "\\.floorp", "\\.zen",
  "\\.config/(?:chromium|google-chrome[^/]*|BraveSoftware|microsoft-edge[^/]*|vivaldi[^/]*|opera[^/]*|yandex-browser[^/]*|thorium[^/]*|net\\.imput\\.helium)",
  "\\.var/app", "snap/(?:firefox|chromium|brave|opera|vivaldi)",
  "\\.local/share/(?:keyrings|kwalletd)", "\\.config/(?:kwalletrc|melo[^/]*)", "\\.local/share/melo[^/]*", "\\.cache/melo[^/]*",
  "AppData", "Library/(?:Application Support|Cookies|Keychains)",
].join("|") + ")(?:/|$)");

export function realHome(): string {
  if (process.env.MELO_TEST !== "1") return "";
  if (process.env.MELO_TEST_REAL_HOME) return process.env.MELO_TEST_REAL_HOME;
  try { return userInfo().homedir; } catch { return ""; }
}

export function isRealProfile(path: string): boolean {
  const home = realHome();
  if (!home || typeof path !== "string" || !path) return false;
  const p = resolve(path.startsWith("file:") ? new URL(path).pathname : path).split(sep).join("/");
  const h = resolve(home).split(sep).join("/");
  return p.startsWith(h + "/") && PROFILE.test(p.slice(h.length + 1));
}

export function assertNotRealProfile(path: string): void {
  if (isRealProfile(path)) throw new RealProfileError(path);
}

export function assertChildHome(env: NodeJS.ProcessEnv): void {
  const home = realHome();
  if (home && (!env.HOME || resolve(env.HOME) === resolve(home))) throw new RealProfileError(`${home} (a browser read with the real HOME)`);
}
