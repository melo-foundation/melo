import { readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { DatabaseSync } from "node:sqlite";

const argv = process.argv.slice(2);
if (process.env.FAKE_ARGV_OUT) writeFileSync(process.env.FAKE_ARGV_OUT, JSON.stringify(argv));
const script = process.env.FAKE_FF_SCRIPT ? JSON.parse(readFileSync(process.env.FAKE_FF_SCRIPT, "utf8")) : [];
const at = argv.indexOf("--profile");
const profile = at >= 0 ? argv[at + 1] : undefined;
if (!profile) process.exit(2);

const in1y = Math.floor(Date.now() / 1000) + 365 * 86400;
let db;
function open() {
  if (db) return db;
  db = new DatabaseSync(join(profile, "cookies.sqlite"));
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; PRAGMA user_version = 16;
    CREATE TABLE IF NOT EXISTS moz_cookies (id INTEGER PRIMARY KEY, originAttributes TEXT NOT NULL DEFAULT '',
      name TEXT, value TEXT, host TEXT, path TEXT, expiry INTEGER, lastAccessed INTEGER, creationTime INTEGER,
      isSecure INTEGER, isHttpOnly INTEGER, inBrowserElement INTEGER DEFAULT 0, sameSite INTEGER DEFAULT 0,
      schemeMap INTEGER DEFAULT 0, isPartitionedAttributeSet INTEGER DEFAULT 0,
      CONSTRAINT moz_uniqueid UNIQUE (name, host, path, originAttributes))`);
  return db;
}

for (const step of script) {
  if (typeof step.at !== "number") continue;
  setTimeout(() => {
    if (step.cookies) {
      const ins = open().prepare(`INSERT OR REPLACE INTO moz_cookies (originAttributes, name, value, host, path, expiry,
        lastAccessed, creationTime, isSecure, isHttpOnly) VALUES (?, ?, ?, ?, '/', ?, 0, 0, 1, 1)`);
      for (const c of step.cookies) ins.run(c.originAttributes ?? "", c.name, c.value, c.host, (c.expiry ?? in1y) * 1000);
    }
    if (step.remove) for (const name of step.remove) open().prepare("DELETE FROM moz_cookies WHERE name = ?").run(name);
    if (typeof step.exit === "number") process.exit(step.exit);
  }, step.at);
}

process.on("SIGTERM", () => process.exit(143));
setInterval(() => {}, 1000);
