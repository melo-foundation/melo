import type { LibraryTrack } from "../library";
import type { LibraryDb, MergeRecord, StoredCopy } from "../library-db";
import type { SongLink } from "./model";

export interface SongStore extends Pick<LibraryDb, "songOfCopy" | "copiesOfSong" | "putCopy" | "dropCopy" | "keysOfSong"
  | "moveKeys" | "moveNames" | "logMerge" | "lastMergeOf" | "setApart" | "songData" | "setSongData" | "dropSongData" | "leads" | "dropLeads"
  | "moveVideoData" | "carryCustom" | "tx"> {
  tracksOfSong(songId: string): LibraryTrack[];
  setSongOf(trackIds: string[], songId: string, link: SongLink | null): void;
  now(): number;
}

const ownKey = (t: LibraryTrack) => `${t.source || "youtube"}:${t.id}`;
const fileKey = (t: LibraryTrack) => `downloaded:${t.id}`;
const storedKey = (c: { source: string; id: string }) => `${c.source}:${c.id}`;

function recordingShift(fromData: Record<string, unknown>, intoData: Record<string, unknown>, from: string, into: string,
                        s: SongStore): number | undefined {
  if (typeof intoData.leadRef !== "string") return 0;
  const intoLeads = s.leads(into), fromLeads = s.leads(from);
  const ref = fromData.leadRef;
  if (typeof ref === "string" && intoLeads.has(ref)) return (fromLeads.get(ref)?.lead ?? 0) - intoLeads.get(ref)!.lead;
  for (const [copy, { lead }] of fromLeads) {
    const there = intoLeads.get(copy);
    if (there) return lead - there.lead;
  }
  return undefined;
}

export function mergeSongs(into: string, from: string, link: SongLink, s: SongStore): MergeRecord {
  if (into === from) throw new Error(`${into} cannot merge with itself`);
  return s.tx(() => {
    const at = s.now();
    const tracks = s.tracksOfSong(from);
    const copies = s.copiesOfSong(from);
    const keys = s.keysOfSong(from);
    const fromData = s.songData(from), intoData = s.songData(into);
    for (const c of copies) s.putCopy({ ...c, songId: into });
    s.moveKeys(from, into);
    s.moveVideoData(from, into, recordingShift(fromData, intoData, from, into, s));
    s.moveNames(from, into);
    s.carryCustom(from, into, true);
    if (Object.keys(fromData).some((k) => !(k in intoData))) s.setSongData(into, { ...fromData, ...intoData });
    s.dropSongData(from);
    const r = { at, into, from, tracks: tracks.map((t) => ({ id: t.id, link: t.songLink ?? null })),
                copies: copies.map(storedKey), keys, fromData };
    const id = s.logMerge(r);
    s.setSongOf(tracks.map((t) => t.id), into, link);
    return { id, ...r };
  });
}

function soleMerge(songId: string, trackId: string, copyKey: string, s: SongStore): MergeRecord | undefined {
  let song = songId, before = Infinity;
  for (let m = s.lastMergeOf(song, copyKey, before); m; m = s.lastMergeOf(song, copyKey, before)) {
    if (m.tracks.length === 1 && m.tracks[0].id === trackId) return m;
    song = m.from; before = m.id;
  }
  return undefined;
}

export function separateCopy(songId: string, copyKey: string, s: SongStore): { songId: string } {
  return s.tx(() => {
    const tracks = s.tracksOfSong(songId), copies = s.copiesOfSong(songId);
    const track = tracks.find((t) => ownKey(t) === copyKey || fileKey(t) === copyKey);
    const copy = track ? undefined : copies.find((c) => storedKey(c) === copyKey);
    if (!track && !copy) throw new Error(`${copyKey} is not a copy of ${songId}`);
    if (tracks.length + copies.length < 2) return { songId };

    const at = s.now();
    const leaving = track ? [ownKey(track), fileKey(track)] : [copyKey];
    let to: string, toData: Record<string, unknown> = {}, along: StoredCopy[] = [], link: SongLink | null = null;
    if (track) {
      const m = soleMerge(songId, track.id, copyKey, s);
      if (m && !s.tracksOfSong(m.from).length && !s.copiesOfSong(m.from).length) {
        to = m.from; toData = m.fromData; link = m.tracks[0].link;
        along = copies.filter((c) => m.copies.includes(storedKey(c)));
      } else to = `song:${track.id}@${at}`;
    } else {
      s.dropCopy(copy!.source, copy!.id);
      to = `song:${copy!.id}@${at}`;
    }
    for (const c of along) { s.putCopy({ ...c, songId: to }); leaving.push(storedKey(c)); }
    for (const k of leaving) { s.moveKeys(songId, to, k); s.moveNames(songId, to, k); }
    s.carryCustom(songId, to, false);
    s.dropLeads(songId, leaving);

    const { playFrom, ...rest } = s.songData(songId);
    if (typeof playFrom === "string" && leaving.includes(playFrom)) {
      s.setSongData(songId, rest);
      if (track && toData.playFrom === undefined) toData = { ...toData, playFrom };
    }
    if (track && Object.keys(toData).length) s.setSongData(to, toData);

    const gone = [leaving[0], ...along.map(storedKey)];
    const left = [...tracks.filter((t) => t !== track).map(ownKey),
                  ...copies.filter((c) => c !== copy && !along.includes(c)).map(storedKey)];
    for (const a of gone) for (const b of left) s.setApart(a, b, at);
    if (track) s.setSongOf([track.id], to, link);
    return { songId: to };
  });
}
