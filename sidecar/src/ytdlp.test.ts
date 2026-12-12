import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { createHash } from "crypto";
import { mkdtempSync, writeFileSync, readFileSync, chmodSync, utimesSync, existsSync, statSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import * as openpgp from "openpgp";
import { setEnv } from "./env";
import {
  maybeUpdateYtdlp, downloadYtdlp, updateNow, ytdlpReady, ytdlpReleaseUrl, ytdlpAssetName, hostIsMusl, setYtdlpTrustForTests,
  previousPath, updateOnEvidence, newerVersion, latestNightly, resetEvidenceForTests, startYtdlpUpdates, stopYtdlpUpdatesForTests,
} from "./ytdlp";

const ASSET = ytdlpAssetName();
// a fake yt-dlp: its version, and the extractor list the self-test reads
const fake = (version: string) =>
  `#!/bin/sh\ncase " $* " in *" --list-extractors "*) echo youtube;; *) echo ${version};; esac\n`;
const GOOD = fake("2026.09.01");
const OLD = fake("2025.01.01");
// names a version but has lost its YouTube extractor
const BROKEN = "#!/bin/sh\necho 2026.09.02\n";
// passes staged, loses its YouTube extractor once in place
const BREAKS_IN_PLACE =
  `#!/bin/sh\ncase "$0 $*" in *.part*--list-extractors*) echo youtube;; *) echo 2026.09.03;; esac\n`;
// the fake yt-dlp is a shell script, which Windows cannot run
const scriptsRun = process.platform !== "win32";
const DAY_AGO = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);

interface Keys { privateKey: openpgp.PrivateKey; publicKey: openpgp.PublicKey }
let signer: Keys;
let stranger: Keys;

async function makeKeys(name: string): Promise<Keys> {
  const { privateKey, publicKey } = await openpgp.generateKey({ userIDs: [{ name }], format: "object" });
  return { privateKey, publicKey };
}

function trustSigner(opts: { checkElf?: boolean; fingerprint?: string } = {}): void {
  setYtdlpTrustForTests({
    armoredKey: signer.publicKey.armor(),
    fingerprint: opts.fingerprint ?? signer.publicKey.getFingerprint(),
    checkElf: opts.checkElf ?? false,
  });
}

beforeAll(async () => {
  signer = await makeKeys("signer");
  stranger = await makeKeys("stranger");
});

const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");

// the stable channel's latest tag in these releases
const TAG = "2026.09.01";
const LATEST = "https://github.com/yt-dlp/yt-dlp/releases/latest";
const BIN_URL = ytdlpReleaseUrl("stable", ASSET, TAG);

/** A release's three files at `tag`: the binary, SHA2-256SUMS and its detached signature, and releases/latest
 *  redirecting to the tag. */
async function release(binary: string, opts: { signWith?: Keys; listedHash?: string; tag?: string } = {}) {
  const tag = opts.tag ?? TAG;
  const sums = Buffer.from(`${opts.listedHash ?? sha(binary)}  ${ASSET}\n${"0".repeat(64)}  yt-dlp.tar.gz\n`);
  const sig = await openpgp.sign({
    message: await openpgp.createMessage({ binary: new Uint8Array(sums) }),
    signingKeys: (opts.signWith ?? signer).privateKey,
    detached: true,
    format: "binary",
  });
  return new Map<string, Buffer>([
    [LATEST, Buffer.from(`https://github.com/yt-dlp/yt-dlp/releases/tag/${tag}`)],
    [ytdlpReleaseUrl("stable", ASSET, tag), Buffer.from(binary)],
    [ytdlpReleaseUrl("stable", "SHA2-256SUMS", tag), sums],
    [ytdlpReleaseUrl("stable", "SHA2-256SUMS.sig", tag), Buffer.from(sig as Uint8Array)],
  ]);
}

/** A file of `files` as GitHub answers it; releases/latest is a redirect to its tag. */
function answer(files: Map<string, Buffer>, url: string): Response {
  const body = files.get(url);
  if (!body) return new Response(null, { status: 404 });
  if (url === LATEST) return new Response(null, { status: 302, headers: { location: body.toString() } });
  return new Response(new Uint8Array(body), { status: 200, headers: { "content-length": String(body.length) } });
}

function stubFetch(files: Map<string, Buffer>, gate?: Promise<void>) {
  const fetchMock = vi.fn(async (url: string) => {
    if (gate) await gate;
    return answer(files, url);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const binaryFetches = (m: ReturnType<typeof stubFetch>) =>
  m.mock.calls.filter(([url]) => url === BIN_URL).length;

/** A temp dir with the binary at its yt-dlp path, or no binary when contents is null. */
function setupBin(contents: string | null): string {
  const dir = mkdtempSync(join(tmpdir(), "melo-ytdlp-"));
  const bin = join(dir, "yt-dlp");
  if (contents !== null) {
    writeFileSync(bin, contents);
    chmodSync(bin, 0o755);
    utimesSync(bin, DAY_AGO, DAY_AGO);
  }
  setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: bin, osPrefersDark: true, appVersion: "test" });
  return bin;
}

function captureLog(): () => string {
  const lines: string[] = [];
  vi.spyOn(process.stderr, "write").mockImplementation((s: string | Uint8Array) => { lines.push(String(s)); return true; });
  vi.spyOn(process.stdout, "write").mockImplementation((s: string | Uint8Array) => { lines.push(String(s)); return true; });
  return () => lines.join("");
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  trustSigner();
});

describe.skipIf(!scriptsRun)("first-run install", () => {
  it("installs a binary whose signed hash matches, leaving no staging file", async () => {
    trustSigner();
    const bin = setupBin(null);
    stubFetch(await release(GOOD));
    const logged = captureLog();
    expect(await ytdlpReady()).toBe(bin);
    expect(readFileSync(bin, "utf8")).toBe(GOOD);
    expect(statSync(bin).mode & 0o777).toBe(0o755);
    expect(existsSync(bin + ".part")).toBe(false);
    expect(logged()).toContain('"state":"downloading"');
    expect(logged()).toContain('"state":""');
  });

  it("refuses a SHA2-256SUMS signed by another key", async () => {
    trustSigner();
    const bin = setupBin(null);
    stubFetch(await release(GOOD, { signWith: stranger }));
    const logged = captureLog();
    await expect(ytdlpReady()).rejects.toThrow(/yt-dlp could not be verified; not installed/);
    expect(existsSync(bin)).toBe(false);
    expect(existsSync(bin + ".part")).toBe(false);
    expect(logged()).toMatch(/\[ytdlp\] update refused: SHA2-256SUMS signature does not verify/);
    expect(logged()).toContain('"state":"failed"');
  });

  it("refuses a valid signature from a key whose fingerprint is not the pinned one", async () => {
    trustSigner({ fingerprint: stranger.publicKey.getFingerprint() });
    const bin = setupBin(null);
    stubFetch(await release(GOOD));
    const logged = captureLog();
    await expect(ytdlpReady()).rejects.toThrow(/could not be verified/);
    expect(existsSync(bin)).toBe(false);
    expect(logged()).toMatch(/update refused: signing key fingerprint .* is not the pinned/);
  });

  it("refuses a binary whose hash differs from the signed entry", async () => {
    trustSigner();
    const bin = setupBin(null);
    stubFetch(await release(GOOD, { listedHash: sha("something else") }));
    const logged = captureLog();
    await expect(ytdlpReady()).rejects.toThrow(/could not be verified/);
    expect(existsSync(bin)).toBe(false);
    expect(existsSync(bin + ".part")).toBe(false);
    expect(logged()).toMatch(/update refused: sha256 of .* SHA2-256SUMS lists/);
  });

  it.runIf(process.platform === "linux")("refuses a non-ELF binary when the ELF check is on", async () => {
    trustSigner({ checkElf: true });
    const bin = setupBin(null);
    stubFetch(await release(GOOD));
    const logged = captureLog();
    await expect(ytdlpReady()).rejects.toThrow(/could not be verified/);
    expect(existsSync(bin)).toBe(false);
    expect(logged()).toMatch(/update refused: .* is not an ELF binary/);
  });

  it("refuses a binary that fails --version", async () => {
    trustSigner();
    const bin = setupBin(null);
    stubFetch(await release("#!/bin/sh\nexit 3\n"));
    const logged = captureLog();
    await expect(ytdlpReady()).rejects.toThrow(/could not be verified/);
    expect(existsSync(bin)).toBe(false);
    expect(existsSync(bin + ".part")).toBe(false);
    expect(logged()).toMatch(/update refused: the downloaded binary failed its self-test .*; not installed/);
  });

  it("does not download a refused binary again in the same session", async () => {
    trustSigner();
    setupBin(null);
    const fetchMock = stubFetch(await release("#!/bin/sh\nexit 3\n"));
    captureLog();
    await expect(ytdlpReady()).rejects.toThrow(/could not be verified/);
    await expect(ytdlpReady()).rejects.toThrow(/could not be verified/);
    expect(binaryFetches(fetchMock)).toBe(1);
    // switching channel tries again
    await updateNow();
    expect(binaryFetches(fetchMock)).toBe(2);
  });

  it("makes concurrent callers share one download", async () => {
    trustSigner();
    const bin = setupBin(null);
    let finish!: () => void;
    const gate = new Promise<void>((r) => { finish = r; });
    const fetchMock = stubFetch(await release(GOOD), gate);
    captureLog();
    const a = ytdlpReady();
    const b = ytdlpReady();
    const c = downloadYtdlp();
    finish();
    expect(await a).toBe(bin);
    expect(await b).toBe(bin);
    expect(await c).toBe(true);
    expect(binaryFetches(fetchMock)).toBe(1);
    expect(readFileSync(bin, "utf8")).toBe(GOOD);
  });

  it("reports throttled progress while the binary streams in", async () => {
    trustSigner();
    const bin = setupBin(null);
    const files = await release(GOOD + "#".repeat(8000));
    const binary = files.get(BIN_URL)!;
    const fetchMock = stubFetch(files);
    // the binary arrives in 10 chunks, 60 ms apart
    fetchMock.mockImplementation(async (url: string) => {
      if (url !== BIN_URL) return answer(files, url);
      let i = 0;
      const step = Math.ceil(binary.length / 10);
      const stream = new ReadableStream<Uint8Array>({
        async pull(ctl) {
          if (i >= binary.length) { ctl.close(); return; }
          await new Promise((r) => setTimeout(r, 60));
          ctl.enqueue(new Uint8Array(binary.subarray(i, i + step)));
          i += step;
        },
      });
      return new Response(stream, { status: 200, headers: { "content-length": String(binary.length) } });
    });
    const logged = captureLog();
    expect(await ytdlpReady()).toBe(bin);
    const progress = logged().split("\n").filter((l) => l.includes('"received"'))
      .map((l) => JSON.parse(l).params as { state: string; received: number; total: number });
    expect(progress.length).toBeGreaterThanOrEqual(2);
    expect(progress.length).toBeLessThan(10);
    for (const p of progress) {
      expect(p.state).toBe("downloading");
      expect(p.total).toBe(binary.length);
    }
    const received = progress.map((p) => p.received);
    expect(received).toEqual([...received].sort((a, b) => a - b));
    expect(received.at(-1)).toBe(binary.length);
    expect(readFileSync(bin).equals(binary)).toBe(true);
  });

  it("says the download failed when the network does", async () => {
    trustSigner();
    setupBin(null);
    stubFetch(new Map());
    captureLog();
    await expect(ytdlpReady()).rejects.toThrow(/yt-dlp could not be downloaded/);
  });

  it("does not touch an existing binary", async () => {
    trustSigner();
    const bin = setupBin(OLD);
    const fetchMock = stubFetch(new Map());
    expect(await downloadYtdlp()).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(readFileSync(bin, "utf8")).toBe(OLD);
  });
});

describe.skipIf(!scriptsRun)("updates", () => {
  it("fetches the sums, signature and binary from the one tag releases/latest names", async () => {
    trustSigner();
    setupBin(OLD);
    const fetchMock = stubFetch(await release(GOOD, { tag: "2026.09.05" }));
    captureLog();
    await maybeUpdateYtdlp();
    const urls = fetchMock.mock.calls.map(([u]) => u as string);
    expect(urls[0]).toBe(LATEST);
    expect(urls.slice(1).sort()).toEqual([ASSET, "SHA2-256SUMS", "SHA2-256SUMS.sig"]
      .map((f) => ytdlpReleaseUrl("stable", f, "2026.09.05")).sort());
  });

  it("is a network failure, not a refusal, when releases/latest names no tag", async () => {
    trustSigner();
    const bin = setupBin(OLD);
    const files = await release(GOOD);
    files.delete(LATEST);
    stubFetch(files);
    const logged = captureLog();
    await maybeUpdateYtdlp();
    expect(readFileSync(bin, "utf8")).toBe(OLD);
    expect(logged()).toMatch(/\[ytdlp\] download failed: .*no latest release tag/);
    // not throttled: the next check tries again
    expect(Date.now() - statSync(bin).mtimeMs).toBeGreaterThan(60000);
  });

  it("refuses a signed build older than the installed one", async () => {
    trustSigner();
    const bin = setupBin(GOOD);
    stubFetch(await release(OLD));
    const logged = captureLog();
    await maybeUpdateYtdlp();
    expect(readFileSync(bin, "utf8")).toBe(GOOD);
    expect(existsSync(bin + ".part")).toBe(false);
    expect(existsSync(previousPath(bin))).toBe(false);
    expect(logged()).toMatch(/update refused: the downloaded build 2025\.01\.01 is older than the installed 2026\.09\.01/);
  });

  it("installs an older build when the user switches channel", async () => {
    trustSigner();
    const bin = setupBin(GOOD);
    stubFetch(await release(OLD));
    captureLog();
    expect(await updateNow("stable")).toBe(true);
    expect(readFileSync(bin, "utf8")).toBe(OLD);
  });

  it("replaces an outdated binary with the verified release", async () => {
    trustSigner();
    const bin = setupBin(OLD);
    stubFetch(await release(GOOD));
    const logged = captureLog();
    await maybeUpdateYtdlp();
    expect(readFileSync(bin, "utf8")).toBe(GOOD);
    expect(existsSync(bin + ".part")).toBe(false);
    expect(logged()).not.toContain("ytdlp/status");
  });

  it("skips the download when the installed binary matches the signed hash", async () => {
    trustSigner();
    const bin = setupBin(GOOD);
    const fetchMock = stubFetch(await release(GOOD));
    captureLog();
    await maybeUpdateYtdlp();
    expect(binaryFetches(fetchMock)).toBe(0);
    expect(Date.now() - statSync(bin).mtimeMs).toBeLessThan(60000);
  });

  it("does not check again within a day", async () => {
    trustSigner();
    const bin = setupBin(OLD);
    utimesSync(bin, new Date(), new Date());
    const fetchMock = stubFetch(await release(GOOD));
    await maybeUpdateYtdlp();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the existing binary when the update is refused", async () => {
    trustSigner();
    const bin = setupBin(OLD);
    stubFetch(await release(GOOD, { signWith: stranger }));
    const logged = captureLog();
    expect(await updateNow("stable")).toBe(false);
    expect(readFileSync(bin, "utf8")).toBe(OLD);
    expect(existsSync(bin + ".part")).toBe(false);
    expect(logged()).toMatch(/\[ytdlp\] update refused: /);
    expect(logged()).not.toContain("ytdlp/status");
  });

  it("keeps the existing binary when the new one fails --version", async () => {
    trustSigner();
    const bin = setupBin(OLD);
    stubFetch(await release("#!/bin/sh\nexit 1\n"));
    captureLog();
    expect(await updateNow("stable")).toBe(false);
    expect(readFileSync(bin, "utf8")).toBe(OLD);
    expect(existsSync(bin + ".part")).toBe(false);
  });
});

describe.skipIf(!scriptsRun)("rollback", () => {
  it("keeps the replaced binary beside the new one", async () => {
    trustSigner();
    const bin = setupBin(OLD);
    stubFetch(await release(GOOD));
    captureLog();
    expect(await updateNow("stable")).toBe(true);
    expect(readFileSync(bin, "utf8")).toBe(GOOD);
    expect(readFileSync(previousPath(bin), "utf8")).toBe(OLD);
  });

  it("keeps the old binary when the new one fails its self-test staged", async () => {
    trustSigner();
    const bin = setupBin(OLD);
    stubFetch(await release(BROKEN));
    const logged = captureLog();
    expect(await updateNow("stable")).toBe(false);
    expect(readFileSync(bin, "utf8")).toBe(OLD);
    expect(logged()).toMatch(/downloaded binary failed its self-test \(--list-extractors has no youtube\); not installed/);
  });

  it("rolls back when the new binary fails its self-test in place", async () => {
    trustSigner();
    const bin = setupBin(OLD);
    stubFetch(await release(BREAKS_IN_PLACE));
    const logged = captureLog();
    expect(await updateNow("stable")).toBe(false);
    expect(readFileSync(bin, "utf8")).toBe(OLD);
    expect(existsSync(previousPath(bin))).toBe(false);
    expect(logged()).toMatch(/installed binary failed its self-test \(--list-extractors has no youtube\); rolled back/);
  });

  it("does not install a first binary that fails its self-test", async () => {
    trustSigner();
    const bin = setupBin(null);
    stubFetch(await release(BROKEN));
    captureLog();
    await expect(ytdlpReady()).rejects.toThrow(/could not be verified/);
    expect(existsSync(bin)).toBe(false);
  });
});

describe.skipIf(!scriptsRun)("updates on evidence", () => {
  const STALE = "ERROR: [youtube] abc: Requested format is not available";

  it("checks at once on a stale-looking failure, inside the daily throttle", async () => {
    trustSigner();
    resetEvidenceForTests();
    const bin = setupBin(OLD);
    utimesSync(bin, new Date(), new Date());
    stubFetch(await release(GOOD));
    captureLog();
    expect(await updateOnEvidence(STALE)).toBe("updated");
    expect(readFileSync(bin, "utf8")).toBe(GOOD);
  });

  it("says current when the installed build is the newest", async () => {
    trustSigner();
    resetEvidenceForTests();
    setupBin(GOOD);
    const fetchMock = stubFetch(await release(GOOD));
    captureLog();
    expect(await updateOnEvidence(STALE)).toBe("current");
    expect(binaryFetches(fetchMock)).toBe(0);
  });

  it("ignores failures that are not stale extraction", async () => {
    trustSigner();
    resetEvidenceForTests();
    setupBin(OLD);
    const fetchMock = stubFetch(await release(GOOD));
    expect(await updateOnEvidence("ERROR: [youtube] abc: Video unavailable")).toBe("skipped");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("checks once an hour however many tracks fail", async () => {
    trustSigner();
    resetEvidenceForTests();
    setupBin(OLD);
    const fetchMock = stubFetch(await release(GOOD));
    captureLog();
    await updateOnEvidence(STALE);
    const calls = fetchMock.mock.calls.length;
    expect(await updateOnEvidence(STALE)).toBe("skipped");
    expect(fetchMock.mock.calls.length).toBe(calls);
  });
});

describe.skipIf(!scriptsRun)("daily check while running", () => {
  it("checks again once a day has passed", async () => {
    trustSigner();
    const bin = setupBin(OLD);
    utimesSync(bin, new Date(), new Date());
    const fetchMock = stubFetch(await release(GOOD));
    captureLog();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      startYtdlpUpdates();
      vi.advanceTimersByTime(60 * 60 * 1000);
      expect(fetchMock).not.toHaveBeenCalled();
      utimesSync(bin, DAY_AGO, DAY_AGO);
      vi.advanceTimersByTime(60 * 60 * 1000);
      await vi.waitFor(() => expect(readFileSync(bin, "utf8")).toBe(GOOD));
    } finally {
      stopYtdlpUpdatesForTests();
      vi.useRealTimers();
    }
  });
});

describe("nightly versions", () => {
  it("orders dotted dates, a nightly's time after the bare date", () => {
    expect(newerVersion("2026.11.16.232655", "2026.10.26")).toBe(true);
    expect(newerVersion("2026.11.16.232655", "2026.11.16")).toBe(true);
    expect(newerVersion("2026.10.26", "2026.11.15.232800")).toBe(false);
    expect(newerVersion("2026.10.26", "2026.10.26")).toBe(false);
  });

  it("reads the newest nightly's tag from the releases/latest redirect", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 302, headers: {
      location: "https://github.com/yt-dlp/yt-dlp-nightly-builds/releases/tag/2026.11.16.232655" } })));
    expect(await latestNightly()).toBe("2026.11.16.232655");
  });
});

describe("release channel", () => {
  it("points nightly at its own repo", () => {
    expect(ytdlpReleaseUrl("nightly")).toContain("yt-dlp-nightly-builds");
    expect(ytdlpReleaseUrl("stable")).not.toContain("nightly");
    expect(ytdlpReleaseUrl("stable")).toContain("/yt-dlp/yt-dlp/releases/");
    expect(ytdlpReleaseUrl("nightly", "SHA2-256SUMS.sig")).toMatch(/nightly-builds\/releases\/latest\/download\/SHA2-256SUMS\.sig$/);
    expect(ytdlpReleaseUrl("nightly", "SHA2-256SUMS", "2026.11.16.232655"))
      .toBe("https://github.com/yt-dlp/yt-dlp-nightly-builds/releases/download/2026.11.16.232655/SHA2-256SUMS");
  });

  it("treats anything that is not nightly as stable", () => {
    expect(ytdlpReleaseUrl("")).toBe(ytdlpReleaseUrl("stable"));
    expect(ytdlpReleaseUrl("banana")).toBe(ytdlpReleaseUrl("stable"));
  });
});

describe("asset name", () => {
  const MUSL = "/lib/ld-musl-x86_64.so.1";
  const GLIBC = "/lib64/ld-linux-x86-64.so.2";
  const host = (files: Record<string, string>) => [
    (p: string) => p in files,
    (p: string) => (p in files ? Buffer.from(files[p]) : null),
  ] as const;

  it("picks the musl build on a musl host only", () => {
    expect(hostIsMusl(...host({ [MUSL]: "musl" }))).toBe(true);
    expect(hostIsMusl(...host({ [GLIBC]: "\0GLIBC_PRIVATE\0" }))).toBe(false);
    // Debian with the musl package: glibc stays the system's libc
    expect(hostIsMusl(...host({ [MUSL]: "musl", [GLIBC]: "\0GLIBC_PRIVATE\0" }))).toBe(false);
    // Alpine with gcompat: its ld-linux is a musl program
    expect(hostIsMusl(...host({ [MUSL]: "musl", [GLIBC]: "/lib/ld-musl-x86_64.so.1" }))).toBe(true);
  });

  it("takes the glibc build in the anylinux AppImage, on any host", () => {
    expect(ytdlpAssetName("linux", () => true, () => true)).toBe("yt-dlp_linux");
    expect(ytdlpAssetName("linux", () => false, () => true)).toBe("yt-dlp_linux");
  });

  it("names the binary per platform", () => {
    expect(ytdlpAssetName("linux", () => true)).toBe("yt-dlp_musllinux");
    expect(ytdlpAssetName("linux", () => false)).toBe("yt-dlp_linux");
    expect(ytdlpAssetName("win32", () => true)).toBe("yt-dlp.exe");
    expect(ytdlpAssetName("darwin")).toBe("yt-dlp_macos");
  });
});
