import { describe, it, expect } from "vitest";
import * as session from "./session";
import { hasSession, liveSession, settled, type JarCookie } from "./session";

const now = Math.floor(Date.now() / 1000);
const c = (domain: string, name: string, expiry = now + 3600): JarCookie =>
  ({ domain, path: "/", secure: true, expiry, name, value: "v" });

describe("a YouTube session", () => {
  it("is SAPISID or __Secure-3PAPISID on youtube.com", () => {
    expect(hasSession([c(".youtube.com", "SAPISID")])).toBe(true);
    expect(hasSession([c("youtube.com", "__Secure-3PAPISID")])).toBe(true);
    expect(hasSession([c(".youtube.com", "SID"), c(".youtube.com", "LOGIN_INFO")])).toBe(false);
    expect(hasSession([c(".google.com", "SAPISID")])).toBe(false);
  });

  it("a cookie on notyoutube.com is no session", () => {
    expect(hasSession([c(".notyoutube.com", "SAPISID"), c("youtube.com.evil.test", "__Secure-3PAPISID")])).toBe(false);
    expect(settled([c(".notyoutube.com", "SAPISID"), c(".notyoutube.com", "LOGIN_INFO")])).toBe(false);
  });

  it("is settled once LOGIN_INFO on youtube.com joins it", () => {
    expect(settled([c(".youtube.com", "SAPISID")])).toBe(false);
    expect(settled([c(".youtube.com", "SAPISID"), c(".notyoutube.com", "LOGIN_INFO")])).toBe(false);
    expect(settled([c(".youtube.com", "SAPISID"), c(".youtube.com", "LOGIN_INFO")])).toBe(true);
    expect(settled([c(".google.com", "SAPISID"), c(".youtube.com", "LOGIN_INFO")])).toBe(false);
  });
});

describe("the session kept", () => {
  it("is the youtube.com cookies only: no google.com cookie, no look-alike", () => {
    const all = [
      c(".youtube.com", "SAPISID"), c("music.youtube.com", "A"), c(".google.com", "SID"), c("accounts.google.com", "LSID"),
      c("google.com", "NID"), c(".google.com.br", "NID"), c(".notyoutube.com", "X"), c(".example.com", "Z"),
    ];
    expect(liveSession(all).map((x) => `${x.domain} ${x.name}`)).toEqual([".youtube.com SAPISID", "music.youtube.com A"]);
    expect("googleCookies" in session).toBe(false);
  });

  it("expired cookies are left out", () => {
    expect(liveSession([c(".youtube.com", "OLD", now - 10), c(".youtube.com", "NEW")]).map((x) => x.name)).toEqual(["NEW"]);
  });
});
