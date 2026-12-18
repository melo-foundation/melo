export type AnswerKind = "json" | "html" | "xml";
export const ANSWER_KINDS: readonly AnswerKind[] = ["json", "html", "xml"];
export const METHODS = ["GET", "POST", "PUT", "DELETE"] as const;

export interface RequestDef {
  method?: typeof METHODS[number];
  url: string;
  query?: Record<string, string | string[]>;
  headers?: Record<string, string>;
  body?: unknown;
  answer?: AnswerKind;
}

export interface FieldObj {
  path: string;
  unit?: "s" | "ms" | "ticks";
  map?: Record<string, string>;
  number?: true;
}
export type Field = string | FieldObj | null;

export const ROW_FIELDS = ["id", "title", "artists", "album", "duration", "thumbnail", "pageUrl", "isrc", "mbid", "channel"] as const;
export type RowsDef = { each: string } & Partial<Record<typeof ROW_FIELDS[number], Field>>;

export const PAGE_TYPES = ["none", "offset", "page", "cursor", "link"] as const;
export interface PagesDef {
  type: typeof PAGE_TYPES[number];
  limit?: number;
  first?: 0 | 1;
  total?: string;
  next?: string;
}

export interface Cond { path: string; in?: unknown[]; is?: unknown }
export interface ErrorRule {
  when: { status?: number[]; header?: string; path?: string; is?: unknown; missing?: true };
  message?: string;
  signedOut?: true | Cond;
  missing?: true | Cond;
  rejected?: true | Cond;
  retryAfter?: { header?: string; path?: string };
}

export type AuthDef =
  | { type: "none" }
  | { type: "query"; name: string; value: string }
  | { type: "header"; name: string; value: string }
  | { type: "basic"; user: string; password: string }
  | { type: "login"; request: RequestDef; token: string; send: { type: "query" | "header"; name: string; value: string } }
  | { type: "subsonic"; user?: string; password?: string; apiKey?: string }
  | { type: "browser"; site: string; key: string; kind: BrowserKind; send: BrowserSend };

export type BrowserKind = "cookie" | "storage";
export const BROWSER_KINDS: readonly BrowserKind[] = ["cookie", "storage"];
export type BrowserSend = { type: "cookie" } | { type: "header"; name: string; prefix?: string };

export interface ListDef { request: RequestDef; rows: RowsDef; pages?: PagesDef; errors?: ErrorRule[] }

export const QUALITY_FIELDS = ["codec", "bitrate", "sampleRate", "bitDepth", "channels"] as const;
export interface StreamDef {
  url: string;
  signed?: boolean;
  check?: "range";
  request?: RequestDef;
  pick?: string;
  smallest?: string;
  ext?: Field; mime?: Field; duration?: Field; title?: Field; artist?: Field; pageUrl?: Field;
  live?: boolean;
  quality?: Partial<Record<typeof QUALITY_FIELDS[number], Field>>;
  errors?: ErrorRule[];
}

export interface CallDef { request: RequestDef; errors?: ErrorRule[] }
export interface CheckDef extends CallDef { account?: Field; server?: Field }
export interface MatchDef { query?: string }

export interface Definition {
  format: 1;
  base?: string;
  answer?: AnswerKind;
  auth?: AuthDef;
  errors?: ErrorRule[];
  pictures?: { path: string };
  search?: ListDef;
  related?: ListDef;
  stream?: StreamDef;
  match?: MatchDef;
  played?: CallDef;
  playedMany?: CallDef;
  liked?: CallDef;
  playing?: CallDef;
  check?: CheckDef;
  requests?: Record<string, CallDef>;
}

export const REQUEST_BLOCKS = ["search", "related", "stream", "played", "playedMany", "liked", "playing", "check"] as const;

export const SONG_PLACEHOLDERS = ["song.title", "song.artist", "song.artists", "song.album", "song.duration", "song.isrc", "song.mbid"];
export const PLAY_PLACEHOLDERS = ["play.at", "play.atSeconds", "play.seconds"];
export const PAGE_PLACEHOLDERS = ["page", "offset", "limit", "cursor"];
