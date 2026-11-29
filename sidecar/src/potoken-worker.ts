// The BotGuard session in a worker thread (dist/melo-potoken.mjs), used on Memory Balanced and Low:
// jsdom, the BotGuard VM and the minter live and die with the thread, so ending it gives
// their memory back (in process, none of it returns).

import { parentPort, workerData } from "worker_threads";
import { setUpFetch } from "./proxy";
import { createMinter } from "./potoken-minter";

export type ToWorker = { id: number; binding: string };
export type FromWorker =
  | { ready: true; visitorData: string; ttlSecs: number; page: string }
  | { ready: false; error: string }
  | { id: number; token?: string; error?: string };

// each thread has its own dispatcher: the proxy and the header limit again
setUpFetch();

const port = parentPort!;
createMinter((workerData as { cookie: string }).cookie).then(
  ({ visitorData, ttlSecs, minter, page }) => {
    port.postMessage({ ready: true, visitorData, ttlSecs, page } satisfies FromWorker);
    port.on("message", (msg: ToWorker) => {
      minter.mintAsWebsafeString(msg.binding).then(
        (token) => port.postMessage({ id: msg.id, token } satisfies FromWorker),
        (e) => port.postMessage({ id: msg.id, error: String(e).split("\n")[0] } satisfies FromWorker),
      );
    });
  },
  (e) => port.postMessage({ ready: false, error: String(e).split("\n")[0] } satisfies FromWorker),
);
