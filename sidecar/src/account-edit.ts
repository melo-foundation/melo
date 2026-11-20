// Edits to the signed-in account's playlists, on the main identity's YouTube.js
// session. The account's last read list says what each playlist takes:
// History nothing, a saved one only unsaving, Liked videos / Liked music a
// like or its removal, Watch later and the account's own adding and removing.
//
// Only create goes through YouTube.js's PlaylistManager: in 18.3 its delete,
// setName and removeFromLibrary send malformed requests, and addVideos drops
// the answer's status. The rest go through session.actions with the bodies
// YouTube's own clients send.
import { VIDEO_ID, type Rating } from "./innertube";
import { cachedAccountPlaylists, patchAccountPlaylists, type AccountPlaylist } from "./account-playlists";

export type EditAction = "add" | "remove" | "rename" | "delete" | "unsave" | "create";

export interface EditRequest {
  action: EditAction;
  playlistId?: string;
  videoId?: string;
  setVideoId?: string;   // the row's own id in the playlist: removes that row, not every copy
  title?: string;
  videoIds?: string[];   // create: the videos it starts with
}

/** The parts of a YouTube.js Innertube the edits use. */
export interface PlaylistSession {
  playlist: {
    create(title: string, videoIds: string[], privacy?: "PUBLIC" | "PRIVATE" | "UNLISTED"): Promise<{ success: boolean; status_code: number; playlist_id?: string }>;
  };
  actions: { execute(endpoint: string, args?: any): Promise<any> };
}

export interface EditDeps {
  key: string;                                   // the identity, for its list
  signedIn: () => Promise<boolean>;
  session: () => Promise<PlaylistSession>;
  rate: (videoId: string, rating: Rating) => Promise<void>;
}

const LIKED = new Set(["LL", "LM"]);
const WATCH_LATER = "WL";

function refuse(why: string): never { throw new Error(`refused: ${why}`); }

/** What a playlist takes, by the account's list: none, rating, track edits, or all owner edits. */
export function editsFor(id: string, entry: AccountPlaylist | undefined): Set<EditAction> {
  if (LIKED.has(id)) return new Set(["add", "remove"]);
  if (id === WATCH_LATER) return new Set(["add", "remove"]);
  if (!entry || entry.editable === false) return new Set();
  if (entry.saved) return new Set(["unsave"]);
  return new Set(["add", "remove", "rename", "delete"]);
}

// an answer YouTube did not carry out is the call's error
function checked(what: string, r: any): void {
  if (r?.success === false) throw new Error(`${what} ${r.status_code ?? "failed"}`);
  const st = r?.data?.status;
  if (typeof st === "string" && st !== "STATUS_SUCCEEDED") throw new Error(`${what} ${st}`);
}

const recount = (p: AccountPlaylist, d: number): AccountPlaylist => p.count >= 0 ? { ...p, count: Math.max(0, p.count + d) } : p;
const SPECIAL_HEAD = new Set(["WL", "LL", "FEhistory"]);
// videos per create or edit_playlist call; an upload goes in steps of 50
const ADD_CHUNK = 50;

/** One edit; resolves once YouTube has taken it, else throws saying why. */
export async function editAccountPlaylist(req: EditRequest, deps: EditDeps): Promise<{ ok: true; playlistId?: string; added?: number }> {
  if (!(await deps.signedIn().catch(() => false))) throw new Error("401: not signed in");
  const id = String(req.playlistId ?? "");

  if (req.action === "create") {
    const title = String(req.title ?? "").trim();
    if (!title) refuse("no title");
    const ids = (req.videoIds ?? []).map(String).filter((v) => VIDEO_ID.test(v));
    const yt = await deps.session();
    const r = await yt.playlist.create(title, ids.slice(0, ADD_CHUNK), "PRIVATE");
    if (!r?.playlist_id) throw new Error(`create ${r?.status_code ?? "failed"}`);
    const made: AccountPlaylist = { playlistId: r.playlist_id, title, thumbnail: ids[0] ? `https://i.ytimg.com/vi/${ids[0]}/hqdefault.jpg` : "",
                                    count: Math.min(ids.length, ADD_CHUNK), subtitle: "" };
    // where YouTube lists it: after Watch later, Liked videos and History
    patchAccountPlaylists(deps.key, (list) => {
      let at = 0;
      while (at < list.length && SPECIAL_HEAD.has(list[at].playlistId)) at++;
      list.splice(at, 0, made);
      return list;
    });
    for (let i = ADD_CHUNK; i < ids.length; i += ADD_CHUNK) {
      const chunk = ids.slice(i, i + ADD_CHUNK);
      checked(`create: added ${i} of ${ids.length};`, await yt.actions.execute("browse/edit_playlist",
        { playlistId: r.playlist_id, actions: chunk.map((v) => ({ action: "ACTION_ADD_VIDEO", addedVideoId: v })) }));
      patchAccountPlaylists(deps.key, (list) => list.map((p) => p.playlistId === r.playlist_id ? { ...p, count: i + chunk.length } : p));
    }
    return { ok: true, playlistId: r.playlist_id, added: ids.length };
  }

  if (!id) refuse("no playlist");
  const entry = cachedAccountPlaylists(deps.key)?.playlists.find((p) => p.playlistId === id);
  if (!editsFor(id, entry).has(req.action)) refuse(`${req.action} on ${id}`);

  if (req.action === "add" || req.action === "remove") {
    const vid = String(req.videoId ?? "");
    if (!VIDEO_ID.test(vid)) refuse("not a video id");
    const d = req.action === "add" ? 1 : -1;
    if (LIKED.has(id)) {
      await deps.rate(vid, req.action === "add" ? "LIKE" : "INDIFFERENT");
    } else {
      const yt = await deps.session();
      const sv = String(req.setVideoId ?? "");
      const act = req.action === "add" ? { action: "ACTION_ADD_VIDEO", addedVideoId: vid }
                : sv ? { action: "ACTION_REMOVE_VIDEO", setVideoId: sv }
                : { action: "ACTION_REMOVE_VIDEO_BY_VIDEO_ID", removedVideoId: vid };
      checked(req.action, await yt.actions.execute("browse/edit_playlist", { playlistId: id, actions: [act] }));
    }
    patchAccountPlaylists(deps.key, (list) => list.map((p) => p.playlistId === id ? recount(p, d) : p));
    return { ok: true };
  }

  const yt = await deps.session();
  if (req.action === "rename") {
    const title = String(req.title ?? "").trim();
    if (!title) refuse("no title");
    checked("rename", await yt.actions.execute("browse/edit_playlist",
      { playlistId: id, actions: [{ action: "ACTION_SET_PLAYLIST_NAME", playlistName: title }] }));
    patchAccountPlaylists(deps.key, (list) => list.map((p) => p.playlistId === id ? { ...p, title } : p));
  } else if (req.action === "delete") {
    checked("delete", await yt.actions.execute("playlist/delete", { playlistId: id }));
    patchAccountPlaylists(deps.key, (list) => list.filter((p) => p.playlistId !== id));
  } else {
    checked("unsave", await yt.actions.execute("like/removelike", { target: { playlistId: id } }));
    patchAccountPlaylists(deps.key, (list) => list.filter((p) => p.playlistId !== id));
  }
  return { ok: true };
}
