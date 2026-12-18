import { describe, it, expect, afterEach, vi } from "vitest";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { activityFor, socketPaths, createPresence, prefsOf, drainFrames, trustedSocket, oneLine, CLIENT_ID, songSwitched, streamAnswered } from "./discord";
import { tempDir } from "./test-temp";

const track = { id: "dQw4w9WgXcQ", title: "Song", channel: "Artist", duration: 200, source: "" };

function frame(op: number, obj: unknown) {
  const data = Buffer.from(JSON.stringify(obj));
  const head = Buffer.alloc(8);
  head.writeInt32LE(op, 0); head.writeInt32LE(data.length, 4);
  return Buffer.concat([head, data]);
}

function fakeDiscord(sockPath: string, { reject = false, silent = false, closeWith = "Invalid Client ID", closeCode = 4000 } = {}) {
  const got = { handshake: null as any, handshakes: 0, activities: [] as any[], closed: 0 };
  const server = net.createServer((c) => {
    let buf = Buffer.alloc(0);
    c.on("close", () => got.closed++);
    c.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 8 && buf.length >= 8 + buf.readInt32LE(4)) {
        const op = buf.readInt32LE(0), len = buf.readInt32LE(4);
        const msg = JSON.parse(buf.subarray(8, 8 + len).toString());
        buf = buf.subarray(8 + len);
        if (op === 0) {
          got.handshake = msg; got.handshakes++;
          if (silent) continue;
          if (reject) { c.write(frame(2, { code: closeCode, message: closeWith })); c.end(); }
          else { const f = frame(1, { cmd: "DISPATCH", evt: "READY", data: { user: { username: "tester" } } }); c.write(f.subarray(0, 5)); setTimeout(() => c.write(f.subarray(5)), 20); }
        } else if (op === 1 && msg.cmd === "SET_ACTIVITY") {
          got.activities.push(msg.args.activity);
          c.write(frame(1, { cmd: "SET_ACTIVITY", nonce: msg.nonce, data: msg.args.activity }));
        }
      }
    });
  });
  return new Promise<{ server: net.Server; got: typeof got }>((r) => server.listen(sockPath, () => r({ server, got })));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const win = process.platform === "win32";
const tmp = () => win ? `melo-discord-${process.pid}-${Math.random().toString(36).slice(2)}`
                      : tempDir("melo-discord-");
const sock = (dir: string) => win ? `\\\\?\\pipe\\${dir}` : path.join(dir, "discord-ipc-0");
const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

describe("discord activity", () => {
  it("is Listening, with artwork, a link and a progress bar", () => {
    const a: any = activityFor(track, true, 50, 1_000_000);
    expect(a.type).toBe(2);
    expect(a.details).toBe("Song");
    expect(a.state).toBe("Artist");
    expect(a.timestamps).toEqual({ start: 950_000, end: 1_150_000 });
    const link = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
    expect(a.assets).toEqual({ large_image: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg", large_url: link });
    expect(a.details_url).toBe(link);
    expect(a.buttons[0].url).toBe(link);
    expect(activityFor(track, false, 50)).toBeNull();
    expect(activityFor(null, true, 0)).toBeNull();
    expect((activityFor({ ...track, title: "x" }, true, 0) as any).details.length).toBe(2);
  });
  it("shows the names the Names order chose", () => {
    const a: any = activityFor({ ...track, shownTitle: "舞台性ナニカ", shownArtist: "きくお" }, true, 0);
    expect(a.details).toBe("舞台性ナニカ");
    expect(a.state).toBe("きくお");
    expect((activityFor({ ...track, shownTitle: "", shownArtist: "" }, true, 0) as any).details).toBe("Song");
  });
  it("shows a library track's album, and its cover over a local file", () => {
    const a: any = activityFor({ ...track, thumbnail: "file:///m/a.jpg", album: "Works", albumArt: "https://cdn.example.com/c.jpg" }, true, 0);
    expect(a.assets).toEqual({ large_image: "https://cdn.example.com/c.jpg", large_text: "Works",
                               large_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" });
  });
  it("links an imported file through its linked video, and one without a video not at all", () => {
    const linked: any = activityFor({ ...track, id: "local-9b2f6c1e-3d4a-4f5b-8c7d-0e1f2a3b4c5d", youtubeId: "VID12345678" }, true, 0);
    expect(linked.details_url).toBe("https://www.youtube.com/watch?v=VID12345678");
    expect(linked.assets.large_image).toBe("https://i.ytimg.com/vi/VID12345678/hqdefault.jpg");
    const plain: any = activityFor({ ...track, id: "local-9b2f6c1e-3d4a-4f5b-8c7d-0e1f2a3b4c5d", thumbnail: "file:///m/a.jpg" }, true, 0);
    expect(plain.details_url).toBeUndefined();
    expect(plain.buttons).toBeUndefined();
    expect(plain.assets).toBeUndefined();
  });
  it("never sends art from a private host, the user's server, or with a token", () => {
    const srv = { id: "s:1", title: "Song", channel: "Artist", source: "navidrome" };
    for (const thumbnail of ["http://192.168.1.5:4533/rest/getCoverArt?id=1&u=me&t=abc&s=def",
                             "https://music.example.com/rest/getCoverArt?id=1&u=me&t=abc&s=def",
                             "https://plex.example.com/photo/1.jpg?X-Plex-Token=abc",
                             "https://me:pw@cdn.example.com/a.jpg", "https://nas.lan/a.jpg", "https://localhost/a.jpg",
                             "https://8.8.8.8/a.jpg", "https://[2606:4700::1]/a.jpg"])
      expect((activityFor({ ...srv, thumbnail }, true, 0) as any).assets, thumbnail).toBeUndefined();
    const own = (_t: unknown, u: string) => !u.startsWith("https://music.example.com/");
    expect((activityFor({ ...srv, thumbnail: "https://music.example.com/covers/1.jpg" }, true, 0, Date.now(), { allowed: own }) as any).assets)
      .toBeUndefined();
    expect((activityFor({ ...srv, thumbnail: "https://cdn.example.com/a.jpg" }, true, 0, Date.now(), { allowed: own }) as any).assets)
      .toEqual({ large_image: "https://cdn.example.com/a.jpg" });
    for (const thumbnail of ["https://nas.home.arpa/a.jpg", "https://nas.local/a.jpg", "https://nas.internal/a.jpg",
                             "https://nas.lan./a.jpg"])
      expect((activityFor({ ...srv, thumbnail }, true, 0) as any).assets, thumbnail).toBeUndefined();
    expect((activityFor({ ...srv, thumbnail: "https://nas.lan/a.jpg", albumArt: "https://cdn.example.com/c.jpg" }, true, 0) as any)
      .assets.large_image).toBe("https://cdn.example.com/c.jpg");
  });
  it("keeps YouTube's own art with its query", () => {
    const art = "https://i.ytimg.com/vi/dQw4w9WgXcQ/hq720.jpg?sqp=-oaymwEcCNAFEJQDSFXyq4qpAw4IARUAAIhCGAFwAcABBg==&rs=AOn4CLBx";
    expect((activityFor({ ...track, thumbnail: art }, true, 0) as any).assets.large_image).toBe(art);
    expect((activityFor({ ...track, source: "youtube", thumbnail: art }, true, 0) as any).assets.large_image).toBe(art);
  });
  it("links a source's track to its public page, named after the source", () => {
    const sc = { id: "sc:42", title: "Track", channel: "A", duration: 100, source: "soundcloud",
                 pageUrl: "https://soundcloud.com/a/b" };
    const named = { sourceName: (id: string) => (id === "soundcloud" ? "SoundCloud" : "") };
    const a: any = activityFor(sc, true, 0, Date.now(), named);
    expect(a.buttons).toEqual([{ label: "Open on SoundCloud", url: "https://soundcloud.com/a/b" }]);
    expect(a.details_url).toBe("https://soundcloud.com/a/b");
    expect((activityFor({ ...sc, source: "bandcamp" }, true, 0, Date.now(), named) as any).buttons[0].label).toBe("Open track");
    expect((activityFor(sc, true, 0, Date.now(), { sourceName: () => "x".repeat(30) }) as any).buttons[0].label)
      .toBe("Open track");
    expect((activityFor({ ...track, pageUrl: "https://soundcloud.com/a/b" }, true, 0, Date.now(), named) as any).buttons[0])
      .toEqual({ label: "Open on YouTube", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" });
  });
  it("sends the page as a URL and measures it encoded against Discord's 512", () => {
    const sc = { id: "sc:42", title: "Track", channel: "A", source: "soundcloud" };
    expect((activityFor({ ...sc, pageUrl: "https://SoundCloud.com/a/ü b" }, true, 0) as any).buttons[0].url)
      .toBe("https://soundcloud.com/a/%C3%BC%20b");
    expect((activityFor({ ...sc, pageUrl: "https://soundcloud.com/" + "ü".repeat(100) }, true, 0) as any).buttons)
      .toBeUndefined();
  });
  it("never links a page on a private host, the user's server, with a token, or over http", () => {
    const srv = { id: "s:1", title: "Song", channel: "Artist", source: "navidrome" };
    for (const pageUrl of ["http://cdn.example.com/a", "https://music.example.com/song?id=1&t=abc",
                           "https://me:pw@music.example.com/a", "https://nas.lan/a", "https://nas.home.arpa/a",
                           "https://192.168.1.5:4533/a", "https://localhost/a", "https://example.com/a#token=abc",
                           "javascript:alert(1)", "https://example.com/" + "a".repeat(520)]) {
      const a: any = activityFor({ ...srv, pageUrl }, true, 0);
      expect(a.buttons, pageUrl).toBeUndefined();
      expect(a.details_url, pageUrl).toBeUndefined();
    }
    const own = (_t: unknown, u: string) => !u.startsWith("https://music.example.com/");
    expect((activityFor({ ...srv, pageUrl: "https://music.example.com/song/1" }, true, 0, Date.now(), { allowed: own }) as any)
      .buttons).toBeUndefined();
  });
  it("Link button off drops the button and keeps the title's link", () => {
    const a: any = activityFor(track, true, 0, Date.now(), { button: false });
    expect(a.buttons).toBeUndefined();
    expect(a.details_url).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  });
  it("While paused Show keeps the status without a progress bar", () => {
    const a: any = activityFor(track, false, 50, 1_000_000, { whilePaused: true });
    expect(a.details).toBe("Song");
    expect(a.timestamps).toBeUndefined();
    expect(activityFor(track, false, 50, 1_000_000, { whilePaused: false })).toBeNull();
    expect(activityFor(null, false, 0, 1_000_000, { whilePaused: true })).toBeNull();
  });
  it("reads its settings from ui: melo's app unless an ID is set, button on, hidden while paused", () => {
    expect(prefsOf(undefined)).toEqual({ clientId: CLIENT_ID, button: true, whilePaused: false });
    expect(prefsOf({ discordAppId: " 12345678901234567 ", discordLinkButton: false, discordWhilePaused: "show" }))
      .toEqual({ clientId: "12345678901234567", button: false, whilePaused: true });
    expect(prefsOf({ discordAppId: "", discordWhilePaused: "hide" })).toEqual({ clientId: CLIENT_ID, button: true, whilePaused: false });
    expect(prefsOf({ discordAppId: "not-an-id" }).clientId).toBe("not-an-id");
  });
  it("drops a frame with a negative or oversized length instead of looping", () => {
    const seen: unknown[] = [];
    for (const len of [-1, -8, 1048577]) {
      const head = Buffer.alloc(8);
      head.writeInt32LE(1, 0); head.writeInt32LE(len, 4);
      const r = drainFrames(head, (_op, m) => seen.push(m));
      expect(r.error, String(len)).toMatch(/frame length/);
      expect(r.rest.length).toBe(0);
    }
    const ok = drainFrames(Buffer.concat([frame(1, { evt: "READY" }), Buffer.from([1, 0, 0])]), (_op, m) => seen.push(m));
    expect(ok).toEqual({ rest: Buffer.from([1, 0, 0]), error: null });
    expect(seen).toEqual([{ evt: "READY" }]);
  });
  it("links the copy that plays when the queued track could not", () => {
    const named = { sourceName: (id: string) => (id === "soundcloud" ? "SoundCloud" : "") };
    const copy = { source: "soundcloud", id: "sc:9", pageUrl: "https://soundcloud.com/a/song" };
    const a: any = activityFor({ ...track, copy }, true, 0, Date.now(), named);
    expect(a.buttons).toEqual([{ label: "Open on SoundCloud", url: "https://soundcloud.com/a/song" }]);
    expect(a.details_url).toBe("https://soundcloud.com/a/song");
    for (const pageUrl of [undefined, "https://nas.lan/song/1"])
      expect((activityFor({ ...track, copy: { ...copy, pageUrl } }, true, 0, Date.now(), named) as any).buttons[0].label)
        .toBe("Open on YouTube");
    const own = (_t: unknown, u: string) => !u.startsWith("https://soundcloud.com/");
    expect((activityFor({ ...track, copy }, true, 0, Date.now(), { ...named, allowed: own }) as any).buttons[0].label)
      .toBe("Open on YouTube");
  });
  it("never links a SoundCloud secret link, as the track's page or as a copy's", () => {
    const named = { sourceName: () => "SoundCloud" };
    const secret = "https://soundcloud.com/alice/song/s-AbC123xyz";
    const sc = { id: "sc:42", title: "Track", channel: "A", source: "soundcloud", pageUrl: secret };
    expect((activityFor(sc, true, 0, Date.now(), named) as any).buttons).toBeUndefined();
    for (const pageUrl of ["https://soundcloud.com/alice/song/s-Ab_c-12", "https://m.soundcloud.com/alice/song/s-x_y"])
      expect((activityFor({ ...sc, pageUrl }, true, 0, Date.now(), named) as any).buttons, pageUrl).toBeUndefined();
    expect((activityFor({ ...track, copy: { source: "soundcloud", id: "sc:42", pageUrl: secret } }, true, 0, Date.now(), named) as any)
      .buttons[0].label).toBe("Open on YouTube");
    expect((activityFor({ ...sc, pageUrl: "https://soundcloud.com/alice/s-side" }, true, 0, Date.now(), named) as any).buttons[0].url)
      .toBe("https://soundcloud.com/alice/s-side");
  });
  it("never links a track or copy marked privateLink", () => {
    const named = { sourceName: () => "SoundCloud" };
    const sc = { id: "sc:42", title: "Track", channel: "A", source: "soundcloud", pageUrl: "https://soundcloud.com/a/b" };
    expect((activityFor({ ...sc, privateLink: true }, true, 0, Date.now(), named) as any).buttons).toBeUndefined();
    expect((activityFor({ ...track, copy: { source: "soundcloud", id: "sc:42", pageUrl: "https://soundcloud.com/a/b", privateLink: true } },
                        true, 0, Date.now(), named) as any).buttons[0].label).toBe("Open on YouTube");
  });
  it("trusts a socket in the runtime folder, and one elsewhere only when the user owns it", () => {
    const sock = (uid: number) => ({ uid, isSocket: () => true });
    expect(trustedSocket("/run/user/1000/discord-ipc-0", sock(0), 1000, "/run/user/1000")).toBe(true);
    expect(trustedSocket("/run/user/1000/app/com.discordapp.Discord/discord-ipc-0", sock(0), 1000, "/run/user/1000")).toBe(true);
    expect(trustedSocket("/tmp/discord-ipc-0", sock(1000), 1000, "/run/user/1000")).toBe(true);
    expect(trustedSocket("/tmp/discord-ipc-0", sock(1001), 1000, "/run/user/1000")).toBe(false);
    expect(trustedSocket("/tmp/discord-ipc-0", { uid: 1000, isSocket: () => false }, 1000, "/run/user/1000")).toBe(false);
    expect(trustedSocket("/tmp/discord-ipc-0", null, 1000, "/run/user/1000")).toBe(false);
    expect(trustedSocket("/run/user/1000x/discord-ipc-0", sock(1001), 1000, "/run/user/1000")).toBe(false);
  });
  it("logs what the socket says on one line of at most 200 characters", () => {
    expect(oneLine("a\nb\u0007c")).toBe("a\\nb\\u0007c");
    const long = oneLine("[discord] closed: " + "x".repeat(500));
    expect(long.length).toBe(200);
    expect(long.endsWith("…")).toBe(true);
  });
  it("finds native, Flatpak and Snap Discord, and the Windows pipe", () => {
    const order = socketPaths({ XDG_RUNTIME_DIR: "/run/user/1000", TMPDIR: "/var/tmp" }, "linux");
    expect(order.indexOf("/run/user/1000/snap.discord/discord-ipc-9")).toBeLessThan(order.indexOf("/var/tmp/discord-ipc-0"));
    expect(order.indexOf("/var/tmp/discord-ipc-9")).toBeLessThan(order.indexOf("/tmp/discord-ipc-0"));
    const p = socketPaths({ XDG_RUNTIME_DIR: "/run/user/1000" }, "linux");
    expect(p).toContain("/run/user/1000/discord-ipc-0");
    expect(p).toContain("/run/user/1000/app/com.discordapp.Discord/discord-ipc-0");
    expect(p).toContain("/run/user/1000/snap.discord/discord-ipc-9");
    expect(socketPaths({}, "win32")[0]).toBe("\\\\?\\pipe\\discord-ipc-0");
  });
});

describe("discord presence", () => {
  it("stays off the socket until turned on, then shows the track already playing", async () => {
    const dir = tmp();
    const { server, got } = await fakeDiscord(sock(dir));
    const p = createPresence({ minIntervalMs: 0, paths: [sock(dir)] });
    cleanup.push(() => { p.close(); server.close(); });
    p.event("trackChanged", { track });
    p.event("stateChanged", { playing: true, position: 30 });
    await sleep(150);
    expect(got.handshake).toBeNull();
    p.setEnabled(true);
    await sleep(200);
    expect(got.handshake.client_id).toBe(CLIENT_ID);
    expect(got.activities.at(-1).details).toBe("Song");
    expect(Math.abs(Date.now() - got.activities.at(-1).timestamps.start - 30_000)).toBeLessThan(1000);
  });
  it("follows pause, seek and stop; off drops the connection", async () => {
    const dir = tmp();
    const flatpak = win ? sock(dir) : path.join(dir, "app", "com.discordapp.Discord", "discord-ipc-0");
    if (!win) fs.mkdirSync(path.dirname(flatpak), { recursive: true });
    const { server, got } = await fakeDiscord(flatpak);
    const logs: string[] = [];
    const paths = win ? [sock(tmp()), flatpak] : socketPaths({ XDG_RUNTIME_DIR: dir }, "linux");
    const p = createPresence({ minIntervalMs: 0, paths, log: (m) => logs.push(m) });
    cleanup.push(() => { p.close(); server.close(); });
    p.setEnabled(true);
    p.event("trackChanged", { track: { ...track, duration: 0 } });
    p.event("stateChanged", { playing: true, position: 0, duration: 200 });
    await sleep(200);
    expect(logs).toContain("[discord] connected as tester");
    expect(got.activities.at(-1).timestamps.end - got.activities.at(-1).timestamps.start).toBe(200_000);
    p.event("seeked", { position: 100 });
    await sleep(80);
    expect(Math.abs(Date.now() - got.activities.at(-1).timestamps.start - 100_000)).toBeLessThan(1000);
    p.event("stateChanged", { playing: false, position: 100 });
    await sleep(80);
    expect(got.activities.at(-1)).toBeNull();
    p.event("stateChanged", { playing: true, position: 100 });
    p.event("stopped", {});
    await sleep(80);
    expect(got.activities.at(-1)).toBeNull();
    p.setEnabled(false);
    await sleep(80);
    expect(got.closed).toBe(1);
  });
  it("takes new shown names without starting the song again", async () => {
    const dir = tmp();
    const { server, got } = await fakeDiscord(sock(dir));
    const p = createPresence({ minIntervalMs: 0, paths: [sock(dir)] });
    cleanup.push(() => { p.close(); server.close(); });
    p.setEnabled(true);
    p.event("trackChanged", { track });
    p.event("stateChanged", { playing: true, position: 60 });
    await sleep(200);
    p.event("trackShown", { track: { ...track, shownTitle: "Shown" } });
    await sleep(80);
    expect(got.activities.at(-1).details).toBe("Shown");
    expect(Math.abs(Date.now() - got.activities.at(-1).timestamps.start - 60_000)).toBeLessThan(1000);
  });
  it("sends at most one update per interval, the last one wins", async () => {
    const dir = tmp();
    const { server, got } = await fakeDiscord(sock(dir));
    const p = createPresence({ minIntervalMs: 400, paths: [sock(dir)] });
    cleanup.push(() => { p.close(); server.close(); });
    p.setEnabled(true);
    p.event("stateChanged", { playing: true, position: 0 });
    p.event("trackChanged", { track: { ...track, title: "Song 1" } });
    await sleep(150);
    expect(got.activities.length).toBe(1);
    for (let i = 2; i <= 6; i++) p.event("trackChanged", { track: { ...track, id: "id" + i, title: "Song " + i } });
    await sleep(100);
    expect(got.activities.length).toBe(1);
    await sleep(500);
    expect(got.activities.length).toBe(2);
    expect(got.activities.at(-1).details).toBe("Song 6");
  });
  it("logs a rejected Application ID", async () => {
    const dir = tmp();
    const { server } = await fakeDiscord(sock(dir), { reject: true });
    const logs: string[] = [];
    const p = createPresence({ minIntervalMs: 0, paths: [sock(dir)], log: (m) => logs.push(m) });
    cleanup.push(() => { p.close(); server.close(); });
    p.setEnabled(true);
    p.event("trackChanged", { track });
    p.event("stateChanged", { playing: true, position: 0 });
    await sleep(200);
    expect(logs.some((l) => l.includes("Invalid Client ID") && l.includes("4000"))).toBe(true);
  });
  it("connects with a custom app ID, and moves to another one live", async () => {
    const dir = tmp();
    const { server, got } = await fakeDiscord(sock(dir));
    const p = createPresence({ minIntervalMs: 0, paths: [sock(dir)] });
    cleanup.push(() => { p.close(); server.close(); });
    p.setPrefs(prefsOf({ discordAppId: "12345678901234567" }));
    p.setEnabled(true);
    p.event("trackChanged", { track });
    p.event("stateChanged", { playing: true, position: 0 });
    await sleep(200);
    expect(got.handshake.client_id).toBe("12345678901234567");
    p.setPrefs(prefsOf({ discordAppId: "" }));
    await sleep(200);
    expect(got.closed).toBe(1);
    expect(got.handshake.client_id).toBe(CLIENT_ID);
    expect(got.activities.at(-1).details).toBe("Song");
  });
  it("an invalid app ID stays off the socket and says so once", async () => {
    const dir = tmp();
    const { server, got } = await fakeDiscord(sock(dir));
    const logs: string[] = [];
    const p = createPresence({ minIntervalMs: 0, probeBackoffMs: 0, paths: [sock(dir)], log: (m) => logs.push(m) });
    cleanup.push(() => { p.close(); server.close(); });
    p.setPrefs(prefsOf({ discordAppId: "not-an-id" }));
    p.setEnabled(true);
    p.event("trackChanged", { track });
    p.event("stateChanged", { playing: true, position: 0 });
    p.event("seeked", { position: 5 });
    await sleep(150);
    expect(got.handshake).toBeNull();
    expect(logs.filter((l) => l.includes("app ID"))).toHaveLength(1);
    p.setPrefs(prefsOf({ discordAppId: "12345678901234567" }));
    await sleep(200);
    expect(got.handshake.client_id).toBe("12345678901234567");
  });
  it("Link button and While paused change the status live", async () => {
    const dir = tmp();
    const { server, got } = await fakeDiscord(sock(dir));
    const p = createPresence({ minIntervalMs: 0, paths: [sock(dir)] });
    cleanup.push(() => { p.close(); server.close(); });
    p.setEnabled(true);
    p.event("trackChanged", { track });
    p.event("stateChanged", { playing: true, position: 0 });
    await sleep(200);
    expect(got.activities.at(-1).buttons).toHaveLength(1);
    p.setPrefs(prefsOf({ discordLinkButton: false }));
    await sleep(80);
    expect(got.activities.at(-1).buttons).toBeUndefined();
    p.setPrefs(prefsOf({ discordLinkButton: false, discordWhilePaused: "show" }));
    p.event("stateChanged", { playing: false, position: 10 });
    await sleep(80);
    expect(got.activities.at(-1).details).toBe("Song");
    expect(got.activities.at(-1).timestamps).toBeUndefined();
    p.setPrefs(prefsOf({ discordLinkButton: false, discordWhilePaused: "hide" }));
    await sleep(80);
    expect(got.activities.at(-1)).toBeNull();
  });
  it("a refused app ID is not tried again until it changes, and Settings hears so", async () => {
    const dir = tmp();
    const { server, got } = await fakeDiscord(sock(dir), { reject: true });
    const states: any[] = [];
    const p = createPresence({ minIntervalMs: 0, probeBackoffMs: 0, paths: [sock(dir)], onState: (s) => states.push(s) });
    cleanup.push(() => { p.close(); server.close(); });
    p.setPrefs(prefsOf({ discordAppId: "12345678901234567" }));
    p.setEnabled(true);
    p.event("trackChanged", { track });
    p.event("stateChanged", { playing: true, position: 0 });
    await sleep(200);
    expect(got.handshakes).toBe(1);
    expect(states.at(-1)).toEqual({ refused: "12345678901234567" });
    expect(p.state()).toEqual({ refused: "12345678901234567" });
    for (let i = 0; i < 5; i++) { p.event("seeked", { position: i }); await sleep(30); }
    expect(got.handshakes).toBe(1);
    p.setPrefs(prefsOf({ discordAppId: "76543210987654321" }));
    await sleep(200);
    expect(got.handshakes).toBe(2);
    expect(states).toContainEqual({ refused: "" });
  });
  it("any other close before READY backs off and tries the same app ID again", async () => {
    const dir = tmp();
    const { server, got } = await fakeDiscord(sock(dir), { reject: true, closeCode: 1000, closeWith: "Restarting" });
    const states: any[] = [];
    const p = createPresence({ minIntervalMs: 0, probeBackoffMs: 150, paths: [sock(dir)], onState: (s) => states.push(s) });
    cleanup.push(() => { p.close(); server.close(); });
    p.setEnabled(true);
    p.event("trackChanged", { track });
    p.event("stateChanged", { playing: true, position: 0 });
    await sleep(100);
    expect(got.handshakes).toBe(1);
    p.event("seeked", { position: 1 });
    await sleep(30);
    expect(got.handshakes).toBe(1);
    await sleep(200);
    p.event("seeked", { position: 2 });
    await sleep(100);
    expect(got.handshakes).toBe(2);
    expect(p.state()).toEqual({ refused: "" });
    expect(states).toEqual([]);
  });
  it("a socket that never says READY is dropped and not probed again before the backoff", async () => {
    const dir = tmp();
    const { server, got } = await fakeDiscord(sock(dir), { silent: true });
    const p = createPresence({ minIntervalMs: 0, probeBackoffMs: 60_000, readyTimeoutMs: 100, paths: [sock(dir)] });
    cleanup.push(() => { p.close(); server.close(); });
    p.setEnabled(true);
    p.event("trackChanged", { track });
    p.event("stateChanged", { playing: true, position: 0 });
    await sleep(250);
    expect(got.closed).toBe(1);
    p.event("seeked", { position: 5 });
    await sleep(100);
    expect(got.handshakes).toBe(1);
  });
  it("logs a close message on one line", async () => {
    const dir = tmp();
    const { server } = await fakeDiscord(sock(dir), { reject: true, closeWith: "bad\nline " + "y".repeat(400) });
    const logs: string[] = [];
    const p = createPresence({ minIntervalMs: 0, paths: [sock(dir)], log: (m) => logs.push(m) });
    cleanup.push(() => { p.close(); server.close(); });
    p.setEnabled(true);
    p.event("trackChanged", { track });
    p.event("stateChanged", { playing: true, position: 0 });
    await sleep(200);
    const closed = logs.find((l) => l.startsWith("[discord] closed"))!;
    expect(closed).not.toContain("\n");
    expect(closed.length).toBeLessThanOrEqual(200);
  });
  it("links the copy that plays when the queued track could not", async () => {
    const dir = tmp();
    const { server, got } = await fakeDiscord(sock(dir));
    const p = createPresence({ minIntervalMs: 0, paths: [sock(dir)], sourceName: () => "SoundCloud" });
    cleanup.push(() => { p.close(); server.close(); });
    p.setEnabled(true);
    const page = "https://soundcloud.com/a/song";
    const answer = (tried: string[]) => ({ ok: true, tried,
      copy: { key: "soundcloud:sc:9", kind: "stream", source: "soundcloud", id: "sc:9", pageUrl: page } });
    p.copyPlayed(track, answer([]));
    p.event("trackChanged", { track });
    p.event("stateChanged", { playing: true, position: 0 });
    await sleep(200);
    expect(got.activities.at(-1).buttons[0].label).toBe("Open on YouTube");
    p.copyPlayed(track, answer(["youtube:dQw4w9WgXcQ"]));
    await sleep(80);
    expect(got.activities.at(-1).buttons[0]).toEqual({ label: "Open on SoundCloud", url: page });
    p.copyPlayed(track, { ok: true, tried: ["youtube:dQw4w9WgXcQ"], copy: { key: "downloaded:dQw4w9WgXcQ", kind: "file" } });
    await sleep(80);
    expect(got.activities.at(-1).buttons[0].label).toBe("Open on YouTube");
  });
  it("an answer it cannot read is passed over", () => {
    const logs: string[] = [];
    const p = createPresence({ paths: [], log: (m) => logs.push(m) });
    const bad = { get copy() { throw new Error("boom"); } };
    expect(() => p.copyPlayed(track, bad)).not.toThrow();
    expect(logs.some((l) => l.includes("boom"))).toBe(true);
  });
  it("with no Discord running, does not probe again before the backoff", async () => {
    const dir = tmp();
    const p = createPresence({ minIntervalMs: 0, probeBackoffMs: 60_000, paths: [sock(dir)] });
    p.setEnabled(true);
    p.event("stateChanged", { playing: true, position: 0 });
    p.event("trackChanged", { track });
    await sleep(100);
    const { server, got } = await fakeDiscord(sock(dir));
    cleanup.push(() => { p.close(); server.close(); });
    p.event("seeked", { position: 5 });
    await sleep(100);
    expect(got.handshake).toBeNull();
  });
});

describe("a copy switch and Discord", () => {
  const track = { id: "abc", title: "Song" };
  const stub = () => ({ copyPlayed: vi.fn() });

  it("a play's answer is told at once; a switch's is not", () => {
    const d = stub();
    streamAnswered(d, track, { ok: true, copy: { key: "youtube:abc" } }, undefined, () => {});
    expect(d.copyPlayed).toHaveBeenCalledTimes(1);
    streamAnswered(d, track, { ok: true, copy: { key: "downloaded:abc" } }, "youtube:abc", () => {});
    expect(d.copyPlayed).toHaveBeenCalledTimes(1);
  });

  it("song/switched tells the copy heard, with the copies tried", () => {
    const d = stub();
    songSwitched(d, track, { copy: { key: "soundcloud:1", kind: "stream" }, tried: ["youtube:abc", 3] }, () => {});
    expect(d.copyPlayed).toHaveBeenCalledWith(track, { copy: { key: "soundcloud:1", kind: "stream" }, tried: ["youtube:abc"] });
  });

  it("a presence that throws never fails the call", () => {
    const d = { copyPlayed: () => { throw new Error("gone"); } };
    const log = vi.fn();
    expect(() => songSwitched(d, track, {}, log)).not.toThrow();
    expect(log).toHaveBeenCalled();
  });
});
