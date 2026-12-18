import { parentPort, workerData } from "worker_threads";
import { setUpFetch } from "./proxy";
import { failureDetail } from "./net-error";
import { createMinter } from "./potoken-minter";

export type ToWorker = { id: number; binding: string };
export type FromWorker =
  | { ready: true; visitorData: string; ttlSecs: number; page: string }
  | { ready: false; error: string }
  | { id: number; token?: string; error?: string };

setUpFetch();

const port = parentPort!;
createMinter((workerData as { cookie: string }).cookie).then(
  ({ visitorData, ttlSecs, minter, page }) => {
    port.postMessage({ ready: true, visitorData, ttlSecs, page } satisfies FromWorker);
    port.on("message", (msg: ToWorker) => {
      minter.mintAsWebsafeString(msg.binding).then(
        (token) => port.postMessage({ id: msg.id, token } satisfies FromWorker),
        (e) => port.postMessage({ id: msg.id, error: failureDetail(e) } satisfies FromWorker),
      );
    });
  },
  (e) => port.postMessage({ ready: false, error: failureDetail(e) } satisfies FromWorker),
);
