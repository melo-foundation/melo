import { createHash } from "crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "fs";
import { dirname } from "path";
import * as openpgp from "openpgp";
import { YTDLP_KEY_FINGERPRINT, YTDLP_PUBLIC_KEY } from "./ytdlp-key";
import { getEnv } from "./env";
import { loadSettings } from "./settings";
import { log, notify } from "./rpc";
import { bundledLibDir, hostIsMusl, runYtdlp, type RunOptions, type RunResult } from "./ytdlp-proc";
import { FIREFOX_JAR, withFirefoxJar } from "./firefox-jar";
import { withGuestJar } from "./guest-cookies";

const UPDATE_INTERVAL_MS = 24 * 60 * 60 * 1000;
const UPDATE_TICK_MS = 60 * 60 * 1000;
const EVIDENCE_GAP_MS = 60 * 60 * 1000;

function touch(bin: string): void {
  const now = new Date();
  utimesSync(bin, now, now);
}

export function ensureYtdlp(seedPath?: string): boolean {
  const dest = getEnv().ytdlpPath;
  if (existsSync(dest)) return true;
  if (seedPath && existsSync(seedPath)) {
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(seedPath, dest);
    chmodSync(dest, 0o755);
    log(`[ytdlp] seeded from ${seedPath}`);
    return true;
  }
  return false;
}

export { hostIsMusl };

let muslHost: boolean | undefined;

export function ytdlpAssetName(platform: NodeJS.Platform = process.platform,
                               musl: () => boolean = () => (muslHost ??= hostIsMusl()),
                               bundled: () => boolean = () => bundledLibDir() !== null): string {
  if (platform === "win32") return "yt-dlp.exe";
  if (platform === "darwin") return "yt-dlp_macos";
  return !bundled() && musl() ? "yt-dlp_musllinux" : "yt-dlp_linux";
}

function releaseRepo(channel: string): string {
  return channel === "nightly" ? "yt-dlp/yt-dlp-nightly-builds" : "yt-dlp/yt-dlp";
}

export function ytdlpReleaseUrl(channel: string, file: string = ytdlpAssetName(), tag?: string): string {
  const at = tag ? `download/${tag}` : "latest/download";
  return `https://github.com/${releaseRepo(channel)}/releases/${at}/${file}`;
}

interface Trust { armoredKey: string; fingerprint: string; checkElf: boolean }
let trust: Trust = { armoredKey: YTDLP_PUBLIC_KEY, fingerprint: YTDLP_KEY_FINGERPRINT, checkElf: true };

export function setYtdlpTrustForTests(t: Trust): void {
  trust = t;
}

class Refused extends Error {}

async function fetchBytes(url: string, timeoutMs: number): Promise<Buffer> {
  const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

type Progress = (received: number, total: number) => void;

const PROGRESS_INTERVAL_MS = 250;

async function fetchStreamed(url: string, timeoutMs: number, onProgress: Progress): Promise<Buffer> {
  const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  if (!res.body) return Buffer.from(await res.arrayBuffer());
  const total = Number(res.headers.get("content-length")) || 0;
  const chunks: Uint8Array[] = [];
  let received = 0;
  let last = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    const now = Date.now();
    if (now - last >= PROGRESS_INTERVAL_MS) { last = now; onProgress(received, total); }
  }
  onProgress(received, total);
  return Buffer.concat(chunks);
}

const sha256 = (buf: Buffer): string => createHash("sha256").update(buf).digest("hex");

async function verifiedHash(channel: string, tag: string): Promise<string> {
  const [sums, sig] = await Promise.all([
    fetchBytes(ytdlpReleaseUrl(channel, "SHA2-256SUMS", tag), 30000),
    fetchBytes(ytdlpReleaseUrl(channel, "SHA2-256SUMS.sig", tag), 30000),
  ]);
  const key = await openpgp.readKey({ armoredKey: trust.armoredKey });
  if (key.getFingerprint().toLowerCase() !== trust.fingerprint.toLowerCase())
    throw new Refused(`signing key fingerprint ${key.getFingerprint()} is not the pinned ${trust.fingerprint}`);
  const signature = sig.subarray(0, 10).toString("latin1").startsWith("-----BEGIN")
    ? await openpgp.readSignature({ armoredSignature: sig.toString("utf8") })
    : await openpgp.readSignature({ binarySignature: new Uint8Array(sig) });
  try {
    const { signatures } = await openpgp.verify({
      message: await openpgp.createMessage({ binary: new Uint8Array(sums) }),
      signature,
      verificationKeys: key,
      expectSigned: true,
    });
    await signatures[0].verified;
  } catch (e) {
    throw new Refused(`SHA2-256SUMS signature does not verify: ${(e as Error).message}`);
  }
  const asset = ytdlpAssetName();
  for (const line of sums.toString("utf8").split("\n")) {
    const m = /^([0-9a-f]{64})\s+\*?(\S+)\s*$/i.exec(line);
    if (m && m[2] === asset) return m[1].toLowerCase();
  }
  throw new Refused(`SHA2-256SUMS has no entry for ${asset}`);
}

function partPath(dest: string): string {
  return process.platform === "win32" ? dest.replace(/\.exe$/i, "") + ".part.exe" : dest + ".part";
}

const ELF_MAGIC = Buffer.from([0x7f, 0x45, 0x4c, 0x46]);

export function previousPath(dest: string = getEnv().ytdlpPath): string {
  return process.platform === "win32" ? dest.replace(/\.exe$/i, "") + ".prev.exe" : dest + ".prev";
}

export async function selfTest(bin: string): Promise<string> {
  try {
    const v = (await runYtdlp(bin, ["--version"], { timeout: 20000 })).stdout.trim();
    if (!/^\d{4}\.\d{2}\.\d{2}/.test(v)) return `--version printed ${JSON.stringify(v.slice(0, 40))}`;
    const x = (await runYtdlp(bin, ["--list-extractors"], { timeout: 30000, maxBuffer: 4 * 1024 * 1024 })).stdout;
    if (!/^youtube/im.test(x)) return "--list-extractors has no youtube";
    return "";
  } catch (e) {
    return String(e).split("\n")[0];
  }
}

async function versionAt(bin: string): Promise<string> {
  try { return (await runYtdlp(bin, ["--version"], { timeout: 20000 })).stdout.trim().split("\n")[0]; }
  catch { return ""; }
}

async function installVerified(channel: string, tag: string, expected: string, older: boolean,
                               onProgress?: Progress): Promise<void> {
  const dest = getEnv().ytdlpPath;
  const part = partPath(dest);
  const url = ytdlpReleaseUrl(channel, ytdlpAssetName(), tag);
  log(`[ytdlp] downloading ${url}`);
  const buf = await fetchStreamed(url, 300000, onProgress ?? (() => {}));
  const got = sha256(buf);
  if (got !== expected) throw new Refused(`sha256 of ${url} is ${got}, SHA2-256SUMS lists ${expected}`);
  if (process.platform === "linux" && trust.checkElf && !buf.subarray(0, 4).equals(ELF_MAGIC))
    throw new Refused(`${url} is not an ELF binary`);
  mkdirSync(dirname(dest), { recursive: true });
  const prev = previousPath(dest);
  const had = existsSync(dest);
  try {
    writeFileSync(part, buf);
    chmodSync(part, 0o755);
    const staged = await selfTest(part);
    if (staged) throw new Refused(`the downloaded binary failed its self-test (${staged}); not installed`);
    if (had && !older) {
      const [have, got] = await Promise.all([versionAt(dest), versionAt(part)]);
      if (have && newerVersion(have, got))
        throw new Refused(`the downloaded build ${got} is older than the installed ${have}; not installed`);
    }
    if (had) copyFileSync(dest, prev);
    renameSync(part, dest);
  } finally {
    rmSync(part, { force: true });
  }
  const fault = await selfTest(dest);
  if (fault) {
    if (had) renameSync(prev, dest);
    else rmSync(dest, { force: true });
    throw new Refused(`the installed binary failed its self-test (${fault}); ${had ? "rolled back" : "removed"}`);
  }
  log(`[ytdlp] installed ${channel} build to ${dest} (${(buf.length / 1048576).toFixed(1)} MB)`);
}

type Outcome = "ok" | "updated" | "refused" | "failed";
const succeeded = (o: Outcome) => o === "ok" || o === "updated";

async function syncOnce(channel: string, older: boolean): Promise<Outcome> {
  const dest = getEnv().ytdlpPath;
  const firstRun = !existsSync(dest);
  if (firstRun) notify("ytdlp/status", { state: "downloading" });
  let outcome: Outcome;
  try {
    const tag = await latestTag(channel);
    if (!tag) throw new Error(`no latest release tag for ${releaseRepo(channel)}`);
    const expected = await verifiedHash(channel, tag);
    if (!firstRun && sha256(readFileSync(dest)) === expected) {
      log(`[ytdlp] ${channel} build is current`);
      outcome = "ok";
    } else {
      await installVerified(channel, tag, expected, older, firstRun
        ? (received, total) => notify("ytdlp/status", { state: "downloading", received, total })
        : undefined);
      outcome = "updated";
    }
  } catch (e) {
    outcome = e instanceof Refused ? "refused" : "failed";
    log(outcome === "refused"
      ? `[ytdlp] update refused: ${(e as Error).message}`
      : `[ytdlp] download failed: ${String(e)}`);
  }
  if (outcome !== "failed" && existsSync(dest)) touch(dest);
  if (firstRun) notify("ytdlp/status", { state: succeeded(outcome) ? "" : "failed" });
  return outcome;
}

let pending: { channel: string; run: Promise<Outcome> } | null = null;
const refused = new Set<string>();

function sync(channel: string, older = false): Promise<Outcome> {
  if (pending?.channel === channel) return pending.run;
  const before = (pending?.run ?? Promise.resolve()).catch(() => undefined);
  const job = { channel, run: before.then(() => syncOnce(channel, older)) };
  job.run = job.run.finally(() => { if (pending === job) pending = null; });
  pending = job;
  return job.run;
}

export async function ytdlpReady(): Promise<string> {
  const bin = getEnv().ytdlpPath;
  if (existsSync(bin)) return bin;
  const channel = ytdlpChannel();
  const key = `${bin}\n${channel}`;
  const outcome = refused.has(key) ? "refused" : await sync(channel);
  if (outcome === "refused") { refused.add(key); throw new Error("yt-dlp could not be verified; not installed"); }
  if (outcome === "failed") throw new Error("yt-dlp could not be downloaded; check the connection and try again");
  return bin;
}

export async function ytdlp(args: string[], opts: RunOptions = {}): Promise<RunResult> {
  const bin = await ytdlpReady();
  const guest = withGuestJar(args);
  const jar = withFirefoxJar(guest.args);
  const reads = jar.args === guest.args || !guest.args.includes(FIREFOX_JAR) ? opts : { ...opts, cookieBrowser: "firefox" };
  let ok = false;
  try { const out = await runYtdlp(bin, jar.args, reads); ok = true; return out; }
  finally { jar.done(); guest.done(ok); }
}

export async function downloadYtdlp(): Promise<boolean> {
  if (existsSync(getEnv().ytdlpPath)) return true;
  return succeeded(await sync(ytdlpChannel()));
}

export function ytdlpChannel(): string {
  try {
    return loadSettings().ytdlpChannel === "nightly" ? "nightly" : "stable";
  } catch {
    return "stable";
  }
}

export async function maybeUpdateYtdlp(): Promise<void> {
  const bin = getEnv().ytdlpPath;
  if (!existsSync(bin)) return;
  if (Date.now() - statSync(bin).mtimeMs < UPDATE_INTERVAL_MS) return;
  log(`[ytdlp] scheduled update check (${ytdlpChannel()})`);
  await sync(ytdlpChannel());
}

let ticker: NodeJS.Timeout | null = null;
export function startYtdlpUpdates(): void {
  if (ticker) return;
  ticker = setInterval(() => { void maybeUpdateYtdlp(); }, UPDATE_TICK_MS);
  ticker.unref();
}
export function stopYtdlpUpdatesForTests(): void {
  if (ticker) clearInterval(ticker);
  ticker = null;
}

let lastEvidence = 0;
export function resetEvidenceForTests(): void { lastEvidence = 0; }

export async function updateOnEvidence(message: string): Promise<"updated" | "current" | "skipped" | "failed"> {
  if (!looksStale(message) || !existsSync(getEnv().ytdlpPath)) return "skipped";
  if (Date.now() - lastEvidence < EVIDENCE_GAP_MS) return "skipped";
  lastEvidence = Date.now();
  log(`[ytdlp] update check on a stale-looking failure (${ytdlpChannel()})`);
  const o = await sync(ytdlpChannel());
  return o === "updated" ? "updated" : o === "ok" ? "current" : "failed";
}

export async function updateNow(channel?: string): Promise<boolean> {
  const c = channel ?? ytdlpChannel();
  refused.delete(`${getEnv().ytdlpPath}\n${c}`);
  return succeeded(await sync(c, true));
}

let versionOf: { mtimeMs: number; version: string } | null = null;
export async function installedVersion(): Promise<string> {
  const bin = getEnv().ytdlpPath;
  const mtimeMs = statSync(bin).mtimeMs;
  if (versionOf?.mtimeMs !== mtimeMs) {
    const { stdout } = await runYtdlp(bin, ["--version"], { timeout: 20000 });
    versionOf = { mtimeMs, version: stdout.trim().split("\n")[0] };
  }
  return versionOf.version;
}

export async function latestTag(channel: string): Promise<string> {
  const res = await fetch(`https://github.com/${releaseRepo(channel)}/releases/latest`,
                          { redirect: "manual", signal: AbortSignal.timeout(15000) });
  res.body?.cancel?.();
  return /\/releases\/tag\/([\d.]+)$/.exec(res.headers.get("location") ?? "")?.[1] ?? "";
}
export const latestNightly = (): Promise<string> => latestTag("nightly");

export function newerVersion(a: string, b: string): boolean {
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d > 0;
  }
  return false;
}

export async function newerNightly(): Promise<string> {
  try {
    const [tag, have] = await Promise.all([latestNightly(), installedVersion()]);
    return tag && newerVersion(tag, have) ? tag : "";
  } catch (e) {
    log(`[ytdlp] nightly check failed: ${String(e).split("\n")[0]}`);
    return "";
  }
}

export function looksStale(errorMessage: string): boolean {
  return /page needs to be reloaded|Requested format is not available|PO Token|sign in to confirm/i
    .test(errorMessage);
}
