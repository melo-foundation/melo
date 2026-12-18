import { describe, it, expect, vi, beforeEach } from "vitest";

const reads: string[] = [];
let value = "v1";
vi.mock("../guest-cookies", () => ({
  KeyringError: class extends Error {},
  siteBrowserCookies: async (browser: string, site: string) => {
    reads.push(`${browser} ${site}`);
    return [{ domain: "." + site, path: "/", secure: true, expiry: 0, name: "session", value }];
  },
}));
vi.mock("../browser-storage", () => ({ readBrowserStorageKeys: () => [] }));

const { browserCookieValue, browserNames, forgetBrowserCookies, CHROMIUM_KEEP_MS } = await import("./browser-signin");

beforeEach(() => { reads.length = 0; value = "v1"; forgetBrowserCookies(); });

describe("Chromium cookie reads", () => {
  it("are kept 60 s in memory, then read again", async () => {
    const t = 1_000_000;
    expect(await browserCookieValue("chrome", "https://example.com", "session", undefined, t)).toBe("v1");
    value = "v2";
    expect(await browserCookieValue("chrome", "https://example.com", "session", undefined, t + CHROMIUM_KEEP_MS - 1)).toBe("v1");
    expect(reads).toEqual(["chrome example.com"]);
    expect(await browserCookieValue("chrome", "https://example.com", "session", undefined, t + CHROMIUM_KEEP_MS)).toBe("v2");
    expect(reads).toHaveLength(2);
  });

  it("are read fresh by Signed in, and that read is kept", async () => {
    await browserCookieValue("chrome", "https://example.com", "session");
    value = "after";
    await browserNames("example.com", "chrome");
    expect(await browserCookieValue("chrome", "https://example.com", "session")).toBe("after");
    expect(reads).toHaveLength(2);
  });

  it("leave Firefox read each time", async () => {
    await browserCookieValue("firefox", "https://example.com", "session");
    await browserCookieValue("firefox", "https://example.com", "session");
    expect(reads).toHaveLength(2);
  });
});
