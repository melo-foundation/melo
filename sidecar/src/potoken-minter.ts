// One BotGuard run: jsdom, the BotGuard VM and a WebPo minter bound to a fresh visitor id.
// Used in process (potoken.ts) and in the worker thread (potoken-worker.ts). bgutils-js +
// jsdom stay external to the bundle: BotGuard fingerprints the DOM and refuses a hand-written shim.

import { clientVersionMarks } from "./client-version";

const REQUEST_KEY = "O43z0dpjhgX20SCx4KAo";
const GOOG_BASE = "https://jnn-pa.googleapis.com";
const GOOG_API_KEY = "AIzaSyDyT5W0Jh49F30Pqqtyfdf7pDLFKLJoAnw";
const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export interface Minter {
  mintAsWebsafeString(contentBinding: string): Promise<string>;
}

/** Install the globals BotGuard's VM expects. Node 22 makes `navigator` a
 *  getter-only global, so Object.assign() throws — defineProperty each one. */
function installDom(dom: { window: Record<string, unknown> }): Record<string, unknown> {
  const w = dom.window as Record<string, any>;
  const globals: Record<string, unknown> = {
    window: w, document: w.document, location: w.location, navigator: w.navigator,
  };
  for (const [k, v] of Object.entries(globals)) {
    Object.defineProperty(globalThis, k, { value: v, writable: true, configurable: true });
  }
  return globals;
}

// globals a later session installed are its own: only this session's are taken away
function uninstall(globals: Record<string, unknown>): void {
  const g = globalThis as Record<string, unknown>;
  for (const [k, v] of Object.entries(globals)) if (g[k] === v) delete g[k];
}

/** `page`: youtube.com's clientVersion, for noteClientVersion in the main thread. */
/** `dispose`: gives the DOM and the VM back to the collector (in process; a worker just ends). */
export async function createMinter(cookie: string): Promise<{ visitorData: string; ttlSecs: number; minter: Minter; page: string; dispose(): void }> {
  const { JSDOM } = await import("jsdom");
  const { getChallenge, BotGuardClient } = await import("bgutils-js/botguard");
  const { WebPoMinter } = await import("bgutils-js/webpo");

  // The token is bound to an identity; YouTube's own homepage issues one.
  const html = await (await fetch("https://www.youtube.com", {
    headers: { "User-Agent": BROWSER_UA, Cookie: cookie },
  })).text();
  const page = clientVersionMarks(html);
  const m = /"visitorData":"([^"]+)"/.exec(html);
  if (!m) throw new Error("no visitorData on youtube.com");
  const visitorData = JSON.parse(`"${m[1]}"`) as string;

  const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://www.youtube.com/" });
  const globals = installDom(dom as never);

  const challenge = await getChallenge({
    requestKey: REQUEST_KEY,
    fetchFunction: fetch as never,
  });
  const js = challenge.interpreterJavascript?.privateDoNotAccessOrElseSafeScriptWrappedValue;
  if (!js) throw new Error("challenge carried no interpreter");
  new Function(js)();
  if (challenge.globalName) globals[challenge.globalName] = (globalThis as Record<string, unknown>)[challenge.globalName];

  const client = await BotGuardClient.create({
    program: challenge.program,
    globalName: challenge.globalName,
    globalObject: globalThis,
  });

  const webPoSignalOutput: unknown[] = [];
  const botguardResponse = await client.snapshot({ webPoSignalOutput } as never);

  const res = await fetch(`${GOOG_BASE}/$rpc/google.internal.waa.v1.Waa/GenerateIT`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json+protobuf",
      "x-goog-api-key": GOOG_API_KEY,
      "x-user-agent": "grpc-web-javascript/0.1",
    },
    body: JSON.stringify([REQUEST_KEY, botguardResponse]),
  });
  const [integrityToken, ttlSecs] = (await res.json()) as [string, number];
  if (!integrityToken) throw new Error("no integrity token returned");

  const minter = await WebPoMinter.create({ integrityToken }, webPoSignalOutput as never);
  const dispose = () => { uninstall(globals); dom.window.close(); };
  return { visitorData, ttlSecs: ttlSecs ?? 0, minter, page, dispose };
}
