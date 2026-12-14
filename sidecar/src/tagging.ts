// Tagging one library track: the auto-tag button, adding a track with auto-tag
// on, and a YouTube Music track that arrives already knowing its album.
import { createHash } from "node:crypto";
import * as lib from "./library";
import * as meta from "./metadata";
import { tagServicesOf, type SettingsV2 } from "./settings";

type TagSettings = Pick<SettingsV2, "lastfmApiKey" | "tagYoutubeMusic" | "tagLastfm" | "tagMusicBrainz" | "tagDeezer"> & { ui?: Record<string, unknown> };

// The keys a YouTube Music result carries beyond the track shape
export interface MusicExtras { artists?: string[]; album?: string; albumId?: string; year?: number }

/** Split a track sent to library/addTrack into the stored track and its YouTube Music extras. */
export function splitMusicExtras(track: any): { track: any; extras: MusicExtras } {
  const { artists, album, albumId, year, ...rest } = track;
  const extras: MusicExtras = {};
  if (Array.isArray(artists) && artists.length) extras.artists = artists.map(String);
  if (typeof album === "string" && album) extras.album = album;
  if (typeof albumId === "string" && albumId) extras.albumId = albumId;
  if (Number(year) > 0) extras.year = Number(year);
  // the names stay on the track beside their channel ids, which name nobody alone
  if (extras.artists && Array.isArray(rest.artistIds) && rest.artistIds.length === extras.artists.length)
    return { track: { ...rest, artists: extras.artists }, extras };
  return { track: rest, extras };
}

// The video a library track is: a YouTube track's own id, or an imported file's linked video
export function videoIdOf(track: { id: string; youtubeId?: string; source?: string }): string | undefined {
  if (track.youtubeId) return track.youtubeId;
  if (track.source && track.source !== "youtube") return undefined;   // a plugin's track
  return /^[A-Za-z0-9_-]{11}$/.test(track.id) ? track.id : undefined;
}

/** The tags a track's own YouTube Music info gives, with no lookup; null when it has no album. */
export function carriedMetadata(track: { title: string; channel: string; thumbnail?: string }, extras?: MusicExtras): meta.TrackMetadata | null {
  if (!extras?.album) return null;
  return meta.musicMetadata({ title: track.title, artist: track.channel || (extras.artists ?? []).join(", "),
                              album: extras.album, year: extras.year, cover: track.thumbnail });
}

// Bumped when the lookup chain changes what it would find, so the next run asks again
const TAG_CHAIN_VERSION = 2;

/** What a lookup run is given for a track; the same key means the same answer, so the run is skipped. */
export function tagInputKey(track: { id: string; title: string; channel: string; duration?: number; youtubeId?: string; source?: string;
                                     downloaded?: boolean; fileName?: string },
                            mode: string, s: TagSettings): string {
  const services = tagServicesOf(s);
  const inputs = [TAG_CHAIN_VERSION, mode, track.title, track.channel, track.duration || 0, videoIdOf(track) || "",
                  services.ytmusic, services.lastfm && !!s.lastfmApiKey, services.musicbrainz, services.deezer,
                  // a file to fingerprint is a new input: a track downloaded later is asked again
                  services.acoustid && !!(track.downloaded && track.fileName)];
  return createHash("sha1").update(JSON.stringify(inputs)).digest("hex").slice(0, 16);
}

function factsOf(track: lib.LibraryTrack): meta.TrackFacts {
  return { title: track.title, channel: track.channel, duration: track.duration || undefined,
           file: () => lib.localFileOf(lib.getTrackMetadata(track.id) ?? track) };
}

/** "original" (the default) or "app": which names a track shows when YouTube Music gave both. */
export function nameScriptOf(s: { ui?: Record<string, unknown> }): meta.NameScript {
  return s.ui?.nameScript === "app" ? "app" : "original";
}

// a lookup never writes over a hand edit or a file's own tags, which may land while it waits
const AUTO_SPARES = ["manual", "file"] as const;

async function store(track: lib.LibraryTrack, result: meta.TrackMetadata, artist: string, title: string,
                     s: TagSettings, videoId?: string): Promise<boolean> {
  result = meta.chooseNames(result, nameScriptOf(s));
  if (result.albumArt) {
    let artFile = await lib.cacheAlbumArt(track.id, result.albumArt);
    if (!artFile && result.source) {
      const altUrl = await meta.lookupAlbumArt(artist, title, s.lastfmApiKey || undefined, result.source, tagServicesOf(s), videoId, factsOf(track));
      if (altUrl) {
        artFile = await lib.cacheAlbumArt(track.id, altUrl);
        if (artFile) result.albumArt = altUrl;
      }
    }
    if (artFile) result.albumArtFile = artFile;
  }
  return lib.updateTrackMetadata(track.id, result, AUTO_SPARES);
}

// "heuristic" is the local title cleanup alone; anything else is the
// YouTube Music / Last.fm / MusicBrainz / Deezer chain with the heuristic as
// fallback. Tracks edited by hand are left alone, and so are tracks a lookup
// already tagged from the same inputs. True when the track was tagged.
export async function enrichTrack(track: lib.LibraryTrack, mode: string, s: TagSettings, extras?: MusicExtras): Promise<boolean> {
  // hand edits and an imported file's own tags stay
  if (track.metadata?.source === "manual" || track.metadata?.source === "file") return false;
  const heuristic = meta.suggestMetadata(track.title, track.channel);
  if (mode === "heuristic") {
    if (!heuristic.artist && !heuristic.cleanTitle) return false;
    return lib.updateTrackMetadata(track.id, heuristic, AUTO_SPARES);
  }
  const tagInput = tagInputKey(track, mode, s);
  if (track.metadata?.tagInput === tagInput) return false;
  const artist = heuristic.artist || track.channel;
  const title = heuristic.cleanTitle || track.title;
  const services = tagServicesOf(s);
  const videoId = services.ytmusic ? videoIdOf(track) : undefined;
  const carried = videoId ? carriedMetadata(track, extras) : null;
  if (carried) {
    console.log(`[metadata] YouTube Music (carried): ${track.id} "${carried.artist}" - "${carried.cleanTitle}" [${carried.album}]`);
    carried.confidence = 1;
    const named = await meta.withOriginalNames(carried, videoId!, factsOf(track));
    return store(track, { ...named, tagInput }, artist, title, s, videoId);
  }
  const cleanChannel = track.channel.replace(/\s*-\s*Topic$/, "");
  const rawChannel = artist !== cleanChannel ? cleanChannel : undefined;
  const failuresBefore = meta.lookupFailures();
  const { value: result, held } = await meta.collectHeldBack(() =>
    meta.lookupMetadata(artist, title, s.lastfmApiKey || undefined, rawChannel, services, videoId, factsOf(track)));
  // a refused or failed request may answer next time
  const asked = meta.lookupFailures() === failuresBefore ? { tagInput } : {};
  if (result) {
    lib.setTrackReview(track.id, null);
    return store(track, { ...result, ...asked }, artist, title, s, videoId);
  }
  // the best answer under the bar waits on the review list; the track keeps the heuristic meanwhile
  lib.setTrackReview(track.id, held.length ? meta.asLiveTake(held[0], track.title) : null);
  // a lookup's earlier tags stand over a miss
  const looked = !!track.metadata?.source && track.metadata.source !== "heuristic";
  if (looked || (!heuristic.artist && !heuristic.cleanTitle)) {
    // nothing to change, but asked: the next run with these inputs skips it
    if (asked.tagInput) lib.updateTrackMetadata(track.id, { ...(track.metadata ?? { source: "heuristic" }), ...asked }, AUTO_SPARES);
    return false;
  }
  return lib.updateTrackMetadata(track.id, { ...heuristic, ...asked }, AUTO_SPARES);   // api+heuristic fallback
}

/** Accept applies the held-back answer as the track's tags; reject drops it. Either takes the track off the list. */
export async function settleReview(track: lib.LibraryTrack, accept: boolean, s: TagSettings): Promise<boolean> {
  const held = track.review?.result;
  if (!held) return false;
  lib.setTrackReview(track.id, null);
  if (!accept || track.metadata?.source === "manual") return true;
  // the same inputs stay asked, so the next run neither re-asks nor overwrites the choice
  const tagInput = track.metadata?.tagInput;
  const heuristic = meta.suggestMetadata(track.title, track.channel);
  await store(track, { ...held, ...(tagInput ? { tagInput } : {}) },
              heuristic.artist || track.channel, heuristic.cleanTitle || track.title, s, videoIdOf(track));
  return true;
}
