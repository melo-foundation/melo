import { describe, it, expect, beforeEach } from "vitest";
import { join } from "node:path";
import { setEnv } from "./env";
import {
  storeAccountPlaylists, cachedAccountPlaylists, forgetAccountPlaylistsForTest, accountPlaylists, READ_GAP_MS, type AccountPlaylist,
} from "./account-playlists";
import { editAccountPlaylist, type EditDeps, type PlaylistSession } from "./account-edit";
import { tempDir } from "./test-temp";

const KEY = "browser:firefox";
const OWN = "PLfakeownplaylist0000000000000001", SAVED = "PLfakesavedplaylist000000000000002";
const VID = "fakevideo01", VID2 = "fakevideo02";
const pl = (playlistId: string, more: Partial<AccountPlaylist> = {}): AccountPlaylist =>
  ({ playlistId, title: playlistId, thumbnail: "", count: 3, subtitle: "", ...more });
const LIST = [pl("WL"), pl("LL"), pl("FEhistory", { editable: false, count: -1 }), pl(OWN, { title: "Road Trip" }),
              pl(SAVED, { saved: true }), pl("LM", { count: -1 })];

describe("account playlist edits", () => {
  let calls: any[];
  let likedCalls: any[];
  let answer: (endpoint: string) => any;
  let signedIn: boolean;
  const session: PlaylistSession = {
    playlist: {
      create: async (title, ids, privacy) => { calls.push(["playlist.create", title, ids, privacy]); return answer("create"); },
    },
    actions: { execute: async (endpoint, args) => { calls.push(["execute", endpoint, args]); return answer(endpoint); } },
  };
  const deps = (): EditDeps => ({
    key: KEY,
    signedIn: async () => signedIn,
    session: async () => session,
    rate: async (videoId, rating) => { calls.push(["rate", videoId, rating]); const a = answer("rate"); if (a instanceof Error) throw a; },
    liked: (videoId, rating) => { likedCalls.push([videoId, rating]); },
  });
  const edit = (req: any) => editAccountPlaylist(req, deps());
  const ids = () => cachedAccountPlaylists(KEY)!.playlists.map((p) => p.playlistId);
  const entry = (id: string) => cachedAccountPlaylists(KEY)!.playlists.find((p) => p.playlistId === id);

  beforeEach(() => {
    const dir = tempDir("melo-ae-");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
    forgetAccountPlaylistsForTest();
    storeAccountPlaylists(KEY, LIST, 5_000);
    calls = [];
    likedCalls = [];
    signedIn = true;
    answer = (e) => e === "create" ? { success: true, status_code: 200, playlist_id: "PLnew" }
                                   : { success: true, status_code: 200, data: { status: "STATUS_SUCCEEDED" } };
  });

  it("an edit to Liked videos is rated on YouTube and kept as melo's like", async () => {
    await edit({ action: "add", playlistId: "LL", videoId: VID });
    await edit({ action: "remove", playlistId: "LM", videoId: VID2 });
    expect(likedCalls).toEqual([[VID, "LIKE"], [VID2, "INDIFFERENT"]]);
    await edit({ action: "add", playlistId: OWN, videoId: VID });
    answer = (e) => e === "rate" ? new Error("like 403") : { success: true };
    await expect(edit({ action: "add", playlistId: "LL", videoId: VID2 })).rejects.toThrow(/403/);
    expect(likedCalls.length).toBe(2);
  });

  it("adds a track to an own playlist and to Watch later", async () => {
    await edit({ action: "add", playlistId: OWN, videoId: VID });
    await edit({ action: "add", playlistId: "WL", videoId: VID2 });
    expect(calls).toEqual([
      ["execute", "browse/edit_playlist", { playlistId: OWN, actions: [{ action: "ACTION_ADD_VIDEO", addedVideoId: VID }] }],
      ["execute", "browse/edit_playlist", { playlistId: "WL", actions: [{ action: "ACTION_ADD_VIDEO", addedVideoId: VID2 }] }]]);
    expect(entry(OWN)!.count).toBe(4);
  });

  it("removes the one row its set video id names, else the video by id", async () => {
    await edit({ action: "remove", playlistId: OWN, videoId: VID, setVideoId: "SETfake01" });
    await edit({ action: "remove", playlistId: "WL", videoId: VID2 });
    expect(calls).toEqual([
      ["execute", "browse/edit_playlist", { playlistId: OWN, actions: [{ action: "ACTION_REMOVE_VIDEO", setVideoId: "SETfake01" }] }],
      ["execute", "browse/edit_playlist", { playlistId: "WL", actions: [{ action: "ACTION_REMOVE_VIDEO_BY_VIDEO_ID", removedVideoId: VID2 }] }]]);
    expect(entry(OWN)!.count).toBe(2);
  });

  it("renames and deletes an own playlist", async () => {
    await edit({ action: "rename", playlistId: OWN, title: "  Night Drive " });
    expect(entry(OWN)!.title).toBe("Night Drive");
    await edit({ action: "delete", playlistId: OWN });
    expect(calls).toEqual([
      ["execute", "browse/edit_playlist", { playlistId: OWN, actions: [{ action: "ACTION_SET_PLAYLIST_NAME", playlistName: "Night Drive" }] }],
      ["execute", "playlist/delete", { playlistId: OWN }]]);
    expect(ids()).not.toContain(OWN);
  });

  it("Liked videos and Liked music take a like or its removal, never a playlist edit", async () => {
    await edit({ action: "add", playlistId: "LL", videoId: VID });
    await edit({ action: "remove", playlistId: "LM", videoId: VID2, setVideoId: "SETfake02" });
    expect(calls).toEqual([["rate", VID, "LIKE"], ["rate", VID2, "INDIFFERENT"]]);
    await expect(edit({ action: "rename", playlistId: "LL", title: "x" })).rejects.toThrow(/refused/);
    await expect(edit({ action: "delete", playlistId: "LM" })).rejects.toThrow(/refused/);
    expect(calls.length).toBe(2);
  });

  it("a saved playlist takes only its removal from the library", async () => {
    for (const req of [{ action: "add", videoId: VID }, { action: "remove", videoId: VID }, { action: "rename", title: "x" }, { action: "delete" }])
      await expect(edit({ ...req, playlistId: SAVED })).rejects.toThrow(/refused/);
    expect(calls).toEqual([]);
    await edit({ action: "unsave", playlistId: SAVED });
    expect(calls).toEqual([["execute", "like/removelike", { target: { playlistId: SAVED } }]]);
    expect(ids()).not.toContain(SAVED);
    await expect(edit({ action: "unsave", playlistId: OWN })).rejects.toThrow(/refused/);
  });

  it("History (editable false) takes nothing, nor does a playlist the account's list does not hold", async () => {
    for (const action of ["add", "remove", "rename", "delete", "unsave"])
      await expect(edit({ action, playlistId: "FEhistory", videoId: VID, title: "x" })).rejects.toThrow(/refused/);
    await expect(edit({ action: "add", playlistId: "PLstranger", videoId: VID })).rejects.toThrow(/refused/);
    await expect(edit({ action: "bogus", playlistId: OWN })).rejects.toThrow(/refused/);
    await expect(edit({ action: "add", playlistId: OWN, videoId: "bad id" })).rejects.toThrow(/refused/);
    expect(calls).toEqual([]);
  });

  it("signed out: nothing is sent", async () => {
    signedIn = false;
    await expect(edit({ action: "add", playlistId: "WL", videoId: VID })).rejects.toThrow(/401/);
    await expect(edit({ action: "create", title: "x" })).rejects.toThrow(/401/);
    expect(calls).toEqual([]);
  });

  it("creates a private playlist with the track, listed after Watch later, Liked videos and History", async () => {
    expect(await edit({ action: "create", title: " Fresh ", videoIds: [VID, "junk"] })).toEqual({ ok: true, playlistId: "PLnew", added: 1 });
    expect(calls).toEqual([["playlist.create", "Fresh", [VID], "PRIVATE"]]);
    expect(ids()).toEqual(["WL", "LL", "FEhistory", "PLnew", OWN, SAVED, "LM"]);
    expect(entry("PLnew")).toMatchObject({ title: "Fresh", count: 1 });
    await expect(edit({ action: "create", title: "  " })).rejects.toThrow(/refused/);
  });

  it("an upload of 120 videos: created with the first 50, the rest added 50 at a time", async () => {
    const vids = Array.from({ length: 120 }, (_, i) => "fakevid" + String(i).padStart(4, "0"));
    expect(await edit({ action: "create", title: "Big", videoIds: vids })).toEqual({ ok: true, playlistId: "PLnew", added: 120 });
    const add = (from: number, to: number) => ["execute", "browse/edit_playlist",
      { playlistId: "PLnew", actions: vids.slice(from, to).map((v) => ({ action: "ACTION_ADD_VIDEO", addedVideoId: v })) }];
    expect(calls).toEqual([["playlist.create", "Big", vids.slice(0, 50), "PRIVATE"], add(50, 100), add(100, 120)]);
    expect(entry("PLnew")!.count).toBe(120);
  });

  it("an upload that fails part way says how far it got and keeps the playlist listed", async () => {
    const vids = Array.from({ length: 70 }, (_, i) => "fakevid" + String(i).padStart(4, "0"));
    const ok = answer;
    answer = (e) => e === "browse/edit_playlist" ? { success: false, status_code: 500 } : ok(e);
    await expect(edit({ action: "create", title: "Big", videoIds: vids })).rejects.toThrow(/added 50 of 70; 500/);
    expect(entry("PLnew")!.count).toBe(50);
  });

  it("a refusal from YouTube is the call's error and leaves the list as it was", async () => {
    answer = () => ({ success: true, status_code: 200, data: { status: "STATUS_FAILED" } });
    await expect(edit({ action: "rename", playlistId: OWN, title: "x" })).rejects.toThrow(/rename STATUS_FAILED/);
    answer = () => { throw new Error("Request failed with status code 401"); };
    await expect(edit({ action: "delete", playlistId: OWN })).rejects.toThrow(/401/);
    answer = () => new Error("like 403");
    await expect(edit({ action: "add", playlistId: "LL", videoId: VID })).rejects.toThrow(/403/);
    answer = () => ({ success: false, status_code: 400, data: {} });
    await expect(edit({ action: "create", title: "x" })).rejects.toThrow(/create 400/);
    expect(cachedAccountPlaylists(KEY)).toEqual({ at: 5_000, playlists: LIST });
  });

  it("after an edit the next fresh ask reads again, inside the 60 s gap", async () => {
    let reads = 0;
    const d = { signedIn: async () => true, read: async () => { reads++; return LIST; }, now: () => 5_000 + 1_000 };
    await accountPlaylists(KEY, true, d);
    expect(reads).toBe(0);
    await edit({ action: "rename", playlistId: OWN, title: "Night Drive" });
    expect((await accountPlaylists(KEY, false, d)).playlists.find((p) => p.playlistId === OWN)!.title).toBe("Night Drive");
    await accountPlaylists(KEY, true, d);
    expect(reads).toBe(1);
    expect(READ_GAP_MS).toBeGreaterThan(1_000);
  });

  it("a read begun before an edit landed does not replace the edited list", async () => {
    let release!: () => void;
    const d = { signedIn: async () => true, now: () => 999_999_999,
                read: () => new Promise<AccountPlaylist[]>((res) => { release = () => res(LIST); }) };
    const pending = accountPlaylists(KEY, true, d);
    await new Promise((r) => setTimeout(r, 2));
    await edit({ action: "delete", playlistId: OWN });
    release();
    const r = await pending;
    expect(r.at).toBe(0);
    expect(r.playlists.map((p) => p.playlistId)).not.toContain(OWN);
    expect(ids()).not.toContain(OWN);
  });
});
