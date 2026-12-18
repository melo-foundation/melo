export type SongKeyKind = "isrc" | "mbid" | "acoustid";
export interface SongKey { kind: SongKeyKind; value: string }

export type KeyHow = "declared" | "sound" | "inferred" | "deezer";
export const trustedHow = (how: KeyHow): boolean => how === "declared" || how === "sound";
export interface StoredKey extends SongKey { how: KeyHow; copy: string }
