import { youtubeCookies, type GuestCookie } from "../guest-cookies";

export type JarCookie = GuestCookie;

const SESSION_NAMES = new Set(["SAPISID", "__Secure-3PAPISID"]);

export function hasSession(c: JarCookie[]): boolean {
  return youtubeCookies(c).some((x) => SESSION_NAMES.has(x.name));
}

export function settled(c: JarCookie[]): boolean {
  return hasSession(c) && youtubeCookies(c).some((x) => x.name === "LOGIN_INFO");
}

export function liveSession(c: JarCookie[], now = Date.now() / 1000): JarCookie[] {
  return youtubeCookies(c).filter((x) => x.expiry > now);
}
