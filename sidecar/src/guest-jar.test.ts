import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join } from "path";

const h = vi.hoisted(() => ({ settings: { cookieSource: "guest", cookieProfile: "P" } as Record<string, unknown> }));
vi.mock("./settings", async (orig) => ({ ...(await orig<typeof import("./settings")>()), loadSettings: () => h.settings }));
import { hasSignInCookie, mergeGuestCookies, parseNetscapeCookies, resetGuestSession } from "./guest-cookies";
import { cookieArgs, streamCookieArgs } from "./streams";
import { ytdlp } from "./ytdlp";
import { ownTmpDirs } from "./ytdlp-proc";
import { setEnv } from "./env";
import { tempDir } from "./test-temp";

const root = tempDir("melo-guestjar-test-");
const logs = join(root, "logs");
const HOLD = join(root, "hold"), RELEASE = join(root, "release");
const jarDir = join(root, "data", "guest-cookies");
const in1y = Math.floor(Date.now() / 1000) + 365 * 86400;
const savedConfig = process.env.MELO_CONFIG_DIR;

function runs(): Array<{ file: string; text: string }> {
  return readdirSync(logs).sort((a, b) => Number(a) - Number(b))
    .map((f) => readFileSync(join(logs, f), "utf8")).map((t) => {
      const [first, ...rest] = t.split("\n");
      return { file: first.slice("file ".length), text: rest.join("\n") };
    });
}
const jar = (): any[] => JSON.parse(readFileSync(join(jarDir, "P.json"), "utf8"));
const leftovers = (): string[] => ownTmpDirs().flatMap((d) => {
  try { return readdirSync(d).filter((n) => n.startsWith("melo-cookies-")); } catch { return []; }
});

beforeAll(() => {
  process.env.MELO_CONFIG_DIR = join(root, "config");
  mkdirSync(logs, { recursive: true });
  const fake = join(root, "yt-dlp");
  writeFileSync(fake, `#!/bin/bash
file=""
while [ $# -gt 0 ]; do [ "$1" = --cookies ] && file="$2"; shift; done
held="$(cat "$file")"
n=$(ls "${logs}" | wc -l)
{ echo "file $file"; echo "$held"; } > "${logs}/$n"
if [ -f "${HOLD}" ]; then rm -f "${HOLD}"; while [ ! -f "${RELEASE}" ]; do sleep 0.05; done; fi
{ echo "$held"; printf '.youtube.com\\tTRUE\\t/\\tTRUE\\t${in1y}\\tROTATED\\trun%s\\n' "$n"; } > "$file"
`);
  chmodSync(fake, 0o755);
  setEnv({ dataDir: join(root, "data"), musicDir: root, ytdlpPath: fake, osPrefersDark: false, appVersion: "t" } as any);
  vi.stubGlobal("fetch", async () => new Response("", { headers: [
    ["set-cookie", "VISITOR_INFO1_LIVE=fresh; Domain=.youtube.com; Path=/; Max-Age=15552000; Secure"]] }));
  mergeGuestCookies("P", [
    { domain: ".youtube.com", path: "/", secure: true, expiry: in1y, name: "SAPISID", value: "signed-in" },
    { domain: ".youtube.com", path: "/", secure: true, expiry: in1y, name: "LOGIN_INFO", value: "signed-in" },
  ]);
});
afterAll(() => {
  vi.unstubAllGlobals();
  if (savedConfig === undefined) delete process.env.MELO_CONFIG_DIR; else process.env.MELO_CONFIG_DIR = savedConfig;
  rmSync(root, { recursive: true, force: true });
});

describe.skipIf(process.platform === "win32")("a guest profile's yt-dlp runs", () => {
  it("each run gets its own copy of the jar, and its write-back is merged", async () => {
    await ytdlp([...(await cookieArgs()), "about:blank"]);
    await ytdlp([...(await streamCookieArgs()), "about:blank"]);
    const [a, b] = runs();
    expect(a.file).not.toBe(b.file);
    for (const r of [a, b]) {
      expect(parseNetscapeCookies(r.text).map((c) => c.name)).toContain("SAPISID");
      expect(existsSync(r.file)).toBe(false);
    }
    expect(jar().find((c) => c.name === "ROTATED")?.value).toBe("run1");
  });

  it("a run that ends after a sign-out does not sign back in", async () => {
    writeFileSync(HOLD, "");
    const old = ytdlp([...(await streamCookieArgs()), "about:blank"]);
    while (existsSync(HOLD)) await new Promise((r) => setTimeout(r, 20));
    await resetGuestSession("P");
    await ytdlp([...(await cookieArgs()), "about:blank"]);
    writeFileSync(RELEASE, "");
    await old;
    rmSync(RELEASE);
    await ytdlp([...(await cookieArgs()), "about:blank"]);
    const last = runs().at(-1)!;
    expect(hasSignInCookie(parseNetscapeCookies(last.text))).toBe(false);
    expect(hasSignInCookie(jar())).toBe(false);
    expect(jar().map((c) => c.name)).toContain("VISITOR_INFO1_LIVE");
  });

  it("no run leaves its copy behind", async () => {
    for (let i = 0; i < 20; i++) await ytdlp([...(await cookieArgs()), "about:blank"]);
    expect(leftovers()).toEqual([]);
    expect(readdirSync(jarDir).filter((f) => f.endsWith(".txt"))).toEqual([]);
  }, 60000);
});
