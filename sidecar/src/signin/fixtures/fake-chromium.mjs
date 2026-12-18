import { readFileSync, writeFileSync } from "fs";
import net from "net";

if (process.env.FAKE_ARGV_OUT) writeFileSync(process.env.FAKE_ARGV_OUT, JSON.stringify(process.argv.slice(2)));
const script = process.env.FAKE_CDP_SCRIPT ? JSON.parse(readFileSync(process.env.FAKE_CDP_SCRIPT, "utf8")) : [];
const silent = script.some((s) => s.silent);
const term = script.find((s) => s.term !== undefined)?.term;
if (term === "ignore") process.on("SIGTERM", () => {});
else if (typeof term === "number") process.on("SIGTERM", () => setTimeout(() => process.exit(0), term));

let cookies = [];
const page = { targetId: "page-1", type: "page", title: "", url: "https://accounts.google.com/ServiceLogin", attached: false };
let pages = [page];
let discovering = false;
let pipeClosed = false;

const out = new net.Socket({ fd: 4, readable: false, writable: true });
out.on("error", () => {});
const send = (msg) => { out.write(JSON.stringify(msg) + "\0"); };
const event = (method, params) => { if (discovering) send({ method, params }); };

for (const step of script) {
  if (typeof step.at !== "number") continue;
  setTimeout(() => {
    if (step.cookies) cookies = step.cookies;
    if (step.target) { page.url = step.target.url; if (pages.length) event("Target.targetInfoChanged", { targetInfo: { ...page } }); }
    if (step.closePages) { for (const p of pages) event("Target.targetDestroyed", { targetId: p.targetId }); pages = []; }
    if (step.closePipe) { pipeClosed = true; input.destroy(); out.destroy(); }
    if (typeof step.exit === "number") process.exit(step.exit);
  }, step.at);
}

let buf = "";
const input = new net.Socket({ fd: 3, readable: true, writable: false });
input.setEncoding("utf8");
input.on("data", (chunk) => {
  const parts = (buf + chunk).split("\0");
  buf = parts.pop();
  for (const m of parts) {
    if (silent) continue;
    const msg = JSON.parse(m);
    switch (msg.method) {
      case "Browser.getVersion":
        send({ id: msg.id, result: { product: "FakeChromium/1.0", protocolVersion: "1.3" } });
        break;
      case "Target.setDiscoverTargets":
        send({ id: msg.id, result: {} });
        discovering = !!msg.params?.discover;
        for (const p of pages) event("Target.targetCreated", { targetInfo: { ...p } });
        break;
      case "Storage.getCookies":
        send({ id: msg.id, result: { cookies } });
        break;
      case "Browser.close":
        send({ id: msg.id, result: {} });
        setTimeout(() => process.exit(0), 20);
        break;
      default:
        send({ id: msg.id, error: { code: -32601, message: `'${msg.method}' wasn't found` } });
    }
  }
});
input.on("end", () => { if (!pipeClosed) process.exit(0); });
setInterval(() => {}, 1000);
