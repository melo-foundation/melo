import { VIDEO_ID, type Rating } from "./innertube";
import { cachedAccountPlaylists, patchAccountPlaylists, type AccountPlaylist } from "./account-playlists";

export type EditAction = "add" | "remove" | "rename" | "delete" | "unsave" | "create";

export interface EditRequest {
  action: EditAction;
  playlistId?: string;
  videoId?: string;
  setVideoId?: string;
  title?: string;
  videoIds?: string[];
}

export interface PlaylistSession {
  playlist: {
    create(title: string, videoIds: string[], privacy?: "PUBLIC" | "PRIVATE" | "UNLISTED"): Promise<{ success: boolean; status_code: number; playlist_id?: string }>;
  };
  actions: { execute(endpoint: string, args?: any): Promise<any> };
}

export interface EditDeps {
  key: string;
  signedIn: () => Promise<boolean>;
  session: () => Promise<PlaylistSession>;
  rate: (videoId: string, rating: Rating) => Promise<void>;
  liked: (videoId: string, rating: Rating) => void;
}

const LIKED = new Set(["LL", "LM"]);
const WATCH_LATER = "WL";

function refuse(why: string): never { throw new Error(`refused: ${why}`); }

export function editsFor(id: string, entry: AccountPlaylist | undefined): Set<EditAction> {
  if (LIKED.has(id)) return new Set(["add", "remove"]);
  if (id === WATCH_LATER) return new Set(["add", "remove"]);
  if (!entry || entry.editable === false) return new Set();
  if (entry.saved) return new Set(["unsave"]);
  return new Set(["add", "remove", "rename", "delete"]);
}

function checked(what: string, r: any): void {
  if (r?.success === false) throw new Error(`${what} ${r.status_code ?? "failed"}`);
  const st = r?.data?.status;
  if (typeof st === "string" && st !== "STATUS_SUCCEEDED") throw new Error(`${what} ${st}`);
}

const recount = (p: AccountPlaylist, d: number): AccountPlaylist => p.count >= 0 ? { ...p, count: Math.max(0, p.count + d) } : p;
const SPECIAL_HEAD = new Set(["WL", "LL", "FEhistory"]);
const ADD_CHUNK = 50;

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
      const rating = req.action === "add" ? "LIKE" : "INDIFFERENT";
      await deps.rate(vid, rating);
      deps.liked(vid, rating);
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
