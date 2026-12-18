import { createInterface } from "readline";
import { appendFileSync } from "fs";
const log = process.env.MELO_FAKE_LOG;
const fake = { plays: [], failPage: false, failProfiles: false, slowPage: null };
const write = (o) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\n");
const reply = (id, body) => write({ id, ...body });
const notice = (method, params) => write({ method, params });
const closed = { error: { code: -32000, message: "the library is not open" } };
const newestFirst = (a, b) => b.at - a.at || b.id - a.id;
const entry = (id, at, profile) => ({
  id, at, profile, songId: `song:v${id}`, copy: `youtube:v${id}`, source: "youtube", seconds: 120,
  track: { id: `v${id}`, title: `Song ${id}`, channel: "Channel", artists: id % 2 ? ["A", "B"] : [],
           thumbnail: `https://i.ytimg.com/vi/v${id}/hq.jpg`, songId: `song:v${id}`, duration: 200 },
});
const page = (p) => {
  let rows = [...fake.plays].sort(newestFirst);
  const b = p.before;
  if (b) rows = rows.filter((r) => r.at < b.at || (r.at === b.at && r.id < b.id));
  if (typeof p.profile === "string" && p.profile) rows = rows.filter((r) => r.profile === p.profile);
  const limit = typeof p.limit === "number" ? p.limit : 200;
  return { rows: rows.slice(0, limit), more: rows.length > limit };
};
createInterface({ input: process.stdin }).on("line", (line) => {
  const msg = JSON.parse(line);
  appendFileSync(log, JSON.stringify({ m: msg.method, p: msg.params ?? {} }) + "\n");
  if (msg.id === undefined) return;
  const p = msg.params ?? {};
  switch (msg.method) {
    case "history/page": {
      const answer = () => reply(msg.id, fake.failPage ? closed : { result: page(p) });
      const slow = fake.slowPage;
      if (slow && slow.profile === (typeof p.profile === "string" ? p.profile : "")) return setTimeout(answer, slow.ms);
      return answer();
    }
    case "history/profiles":
      return reply(msg.id, fake.failProfiles ? closed
        : { result: { profiles: [...new Set(fake.plays.map((r) => r.profile))].sort() } });
    case "history/clear": {
      const removed = fake.plays.length;
      fake.plays = [];
      notice("history/cleared", { removed });
      return reply(msg.id, { result: { removed } });
    }
    case "history/remove": {
      const had = fake.plays.some((r) => r.id === p.id);
      fake.plays = fake.plays.filter((r) => r.id !== p.id);
      if (had) notice("history/removed", { id: p.id });
      return reply(msg.id, { result: { removed: had } });
    }
    case "fake/set": Object.assign(fake, p); return reply(msg.id, { result: {} });
    case "fake/rename":
      for (const r of fake.plays) if (r.profile === p.from) r.profile = p.to;
      notice("history/renamed", { from: p.from, to: p.to });
      return reply(msg.id, { result: {} });
    case "fake/seed":
      for (let i = 0; i < p.count; i++) fake.plays.push(entry((p.first ?? 1) + i, p.at - i * (p.step ?? 60000), p.profile ?? "none"));
      return reply(msg.id, { result: {} });
    case "fake/add": {
      const e = entry(p.id, p.at, p.profile ?? "none");
      fake.plays.push(e);
      notice("history/added", { entry: e });
      return reply(msg.id, { result: {} });
    }
    case "fake/drop": fake.plays = fake.plays.filter((r) => r.id !== p.id); return reply(msg.id, { result: {} });
    case "fake/edit":
      for (const r of fake.plays) if (r.id === p.id) { r.songId = p.songId; r.track = { ...r.track, songId: p.songId }; }
      return reply(msg.id, { result: {} });
    case "fake/notify": notice(p.method, p.params ?? {}); return reply(msg.id, { result: {} });
    case "fake/libraryOpen": notice("library/changed", {}); return reply(msg.id, { result: {} });
    default: return reply(msg.id, { result: {} });
  }
});
