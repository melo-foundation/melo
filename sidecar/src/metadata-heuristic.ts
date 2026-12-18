import type { LearnedNames } from "./names/sources";
import type { SongKey } from "./songs/model";
import { channelArtistNames } from "./tag-match";

export interface TrackMetadata {
  artist?: string;
  cleanTitle?: string;
  album?: string;
  albumArt?: string;
  albumArtFile?: string;
  customArtFile?: string;
  year?: number;
  genre?: string;
  albumArtist?: string;
  trackNumber?: number;
  discNumber?: number;
  artSource?: "album" | "custom" | "thumbnail" | "default";
  source?: "manual" | "file" | "heuristic" | "ytmusic" | "lastfm" | "musicbrainz" | "deezer" | "acoustid" | (string & {});
  confidence?: number;
  names?: { original: NameSet; app: NameSet };
  tagInput?: string;
  isrc?: string;
  learned?: LearnedNames;
  keys?: SongKey[];
  page?: string;
  duration?: number;
}

export type MetadataPatch = { [K in keyof TrackMetadata]?: TrackMetadata[K] | null };

export function patchMetadata(prev: TrackMetadata | undefined, patch: MetadataPatch): TrackMetadata {
  const out: Record<string, unknown> = { ...(prev ?? {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (k === "learned" || k === "keys" || k === "page") continue;
    if (v === null) delete out[k];
    else if (v !== undefined) out[k] = v;
  }
  return out as TrackMetadata;
}

export interface NameSet { artist?: string; cleanTitle?: string; album?: string }
export type NameScript = "original" | "app";

export function chooseNames<T extends TrackMetadata>(m: T, script: NameScript): T {
  const n = m.names?.[script];
  if (!n) return m;
  const out = { ...m };
  for (const k of ["artist", "cleanTitle", "album"] as const) if (n[k]) out[k] = n[k];
  return out;
}

const VIDEO_TAG = /^(?:(?:official|original|animated|full|new|music|lyrics?|hd|4k)\s*)*(?:music\s*video|video|audio|m\/?v|pv|visuali[sz]er|lyrics?|clip|videoclip)(?:\s*(?:hd|4k))?$/i;
export const isVideoTag = (inner: string): boolean => VIDEO_TAG.test(inner.trim());

export function stripTags(title: string): string {
  return title
    .replace(/[\[(（［]([^\[\]()（）［］]*)[\])）］]/g, (m, inner: string) => isVideoTag(inner) ? "" : m)
    .replace(/[\u3010][^\u3011]*[\u3011]/g, "")
    .replace(/\[(?:MV|PV|Official\s*(?:Video|Music\s*Video|Audio|Lyric\s*Video)|Lyric(?:s)?\s*Video|Audio|HD|HQ|4K|Full|Sub\s*\w+|CC|EN|JP|歌ってみた|うたってみた|COVER|cover)\]/gi, "")
    .replace(/\[(?:Touhou|Toho)\s+(?:MV|PV)\]/gi, "")
    .replace(/\[\d+[pkfsFPS]+\]/gi, "")
    .replace(/\((?:Official\s*(?:Video|Music\s*Video|Audio|Lyric\s*Video)|Lyric(?:s)?\s*Video|Audio|MV|PV|cover|カバー|歌ってみた|うたってみた|Short\s*Ver\.?|Full\s*Ver\.?|Sub\s*\w+|Original|1Chorus)\)/gi, "")
    .replace(/\/[^/]+\((?:Original|1Chorus|Short|Full|cover|カバー)\)\s*$/gi, "")
    .replace(/[\uff1a：][^：\uff1a]+\((?:Original|1Chorus|Short|Full|cover|カバー)\)\s*$/gi, "")
    .replace(/\{[^}]*(?:sub|lyrics?|eng|esp|jp)\s*[^}]*\}/gi, "")
    .replace(/\s*[（(]Vo[:：][^）)]+[）)]/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function parseTopicChannel(channel: string): string | null {
  const m = channel.match(/^(.+?)\s*-\s*Topic$/);
  return m ? m[1].trim() : null;
}

export function cleanChannelAsArtist(channel: string): string {
  const vtuberMatch = channel.match(/^(.+?)\s*Ch[.。]\s*(.+)/);
  if (vtuberMatch) {
    const before = vtuberMatch[1].trim();
    const after = vtuberMatch[2].trim();
    if (/hololive|nijisanji|holostars/i.test(after)) return before;
    return after;
  }

  return channel
    .replace(/\s*VEVO$/i, "")
    .replace(/\s*Music$/i, "")
    .replace(/\s*Official$/i, "")
    .trim();
}

export function splitTitle(title: string): { artist: string; songTitle: string; slash?: boolean } | null {
  const dashMatch = title.match(/^(.+?)\s+[-–—]\s+(.+)/);
  if (dashMatch && dashMatch[1].length > 0 && dashMatch[2].length > 0) {
    return {
      artist: dashMatch[1].trim(),
      songTitle: dashMatch[2].trim(),
    };
  }
  const fwSlash = title.indexOf("\uFF0F");
  if (fwSlash > 0 && fwSlash < title.length - 1) {
    return {
      artist: title.slice(0, fwSlash).trim(),
      songTitle: title.slice(fwSlash + 1).trim(),
      slash: true,
    };
  }
  const slashIdx = title.indexOf(" / ");
  if (slashIdx > 0 && slashIdx < title.length - 3) {
    return {
      artist: title.slice(0, slashIdx).trim(),
      songTitle: title.slice(slashIdx + 3).trim(),
      slash: true,
    };
  }
  const pipeIdx = title.indexOf(" | ");
  if (pipeIdx > 0 && pipeIdx < title.length - 3) {
    return {
      artist: title.slice(0, pipeIdx).trim(),
      songTitle: title.slice(pipeIdx + 3).trim(),
    };
  }
  return null;
}

function extractBracketArtist(title: string): string | null {
  const fwMatches = title.match(/[\u3010]([^\u3011]+)[\u3011]/g) || [];
  for (const m of fwMatches) {
    const inner = m.slice(1, -1).trim();
    if (isVideoTag(inner)) continue;
    if (/^(?:(?:Toho|Touhou|東方)\s*(?:MV|PV|Vocal|ボーカル|ヴォーカル))/i.test(inner)) continue;
    if (/^(?:公式|COVER|カバー|オリジナル楽曲|FullMV|遅刻組|影絵)$/i.test(inner)) continue;
    if (/^(?:東方|Touhou|Toho)$/i.test(inner)) continue;
    if (/^第\d+回/.test(inner)) continue;
    if (/^(?:maimai|chunithm|チュウニズム|SDVX|beatmania|IIDX|jubeat|ongeki|オンゲキ|プロセカ)\b/i.test(inner)) continue;
    const embedded = inner.match(/^(?:(?:東方|Touhou|Toho)\s+)?(\S+)/i);
    if (embedded) {
      const candidate = embedded[1].replace(/[（(][^）)]*[）)]$/, "").trim();
      if (/^(?:東方|Touhou|Toho|MV|PV|HD|4K|第\d)$/i.test(candidate)) continue;
      if (candidate.length > 1) return candidate;
    }
  }
  const sqMatches = title.match(/\[([^\]]+)\]/g) || [];
  for (const m of sqMatches) {
    const inner = m.slice(1, -1).trim();
    if (isVideoTag(inner)) continue;
    if (/^(?:MV|PV|Official|Lyric|Audio|HD|HQ|4K|Full|Sub|CC|EN|JP|Toho|Touhou|\d+[pkfsFPS])/i.test(inner)) continue;
    if (/^(?:歌ってみた|うたってみた|COVER|cover)$/i.test(inner)) continue;
    if (inner.length > 1 && inner.length < 40) return inner;
  }
  return null;
}

const VOICE_SYNTHS = new Set([
  "初音ミク", "鏡音リン", "鏡音レン", "鏡音リン・レン", "巡音ルカ", "MEIKO", "KAITO", "GUMI", "Megpoid", "IA", "OИE",
  "flower", "v flower", "重音テト", "亞北ネル", "弱音ハク", "音街ウナ", "歌愛ユキ", "猫村いろは", "神威がくぽ", "がくぽ", "Lily",
  "MAYU", "結月ゆかり", "紲星あかり", "琴葉茜", "琴葉葵", "琴葉茜・葵", "東北きりたん", "東北ずん子", "東北イタコ", "ずんだもん",
  "四国めたん", "春日部つむぎ", "雨晴はう", "冥鳴ひまり", "可不", "星界", "裏命", "狐子", "羽累", "小春六花", "夏色花梨",
  "花隈千冬", "足立レイ", "知声", "鳴花ヒメ", "鳴花ミコト", "ナースロボ_タイプT", "波音リツ", "桃音モモ", "欲音ルコ", "健音テイ",
  "Fukase", "kokone", "心華", "洛天依", "言和", "乐正绫", "Xin Hua", "Luo Tianyi",
  "Hatsune Miku", "Kagamine Rin", "Kagamine Len", "Kagamine Rin & Len", "Megurine Luka", "Kasane Teto",
  "Akita Neru", "Yowane Haku", "Otomachi Una", "Kaai Yuki", "Nekomura Iroha", "Kamui Gakupo", "Gackpoid", "Yuzuki Yukari",
  "Kizuna Akari", "Kotonoha Akane", "Kotonoha Aoi", "Tohoku Kiritan", "Tohoku Zunko", "Zundamon", "Shikoku Metan",
  "Kasukabe Tsumugi", "KAFU", "Kafu", "SEKAI", "Sekai", "RIME", "Rime", "COKO", "Coko", "Koharu Rikka", "Natsuki Karin",
  "Hanakuma Chifuyu", "Adachi Rei", "Chis-A", "Namine Ritsu", "Momone Momo", "Yokune Ruko", "Sukone Tei",
].map((n) => n.toLowerCase()));

const plain = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const SYNTHS = new Set([...VOICE_SYNTHS].map(plain));

export function isVoiceSynth(name: string): boolean {
  const n = name.trim().replace(/\s*(?:[（(][^）)]*[）)]|\[[^\]]*\]|【[^】]*】)\s*$/u, "").trim();
  return SYNTHS.has(plain(n)) || SYNTHS.has(plain(n.replace(/\s*(?:sv|cv|ai|nt|v[2-6]x?|english|eng)(?:\s+[\p{L}\p{N}]+)?\s*$/iu, "")));
}

const CREDIT_SEP = /\s*(?:[/&\u00d7,\u3001\uff0f\u30fb\uff06+]|\s+x\s+|feat\.|ft\.|\sfeat\s)\s*/i;
const FEATURING = /feat\.|ft\.|\sfeat\s/i;
const VOCAL_CREDIT = /^(?:feat\.?|ft\.|vo(?:cals?)?\.?\s*[:：]|vo\.|歌\s*[:：]|歌唱\s*[:：])\s*/i;

const creditParts = (s: string) => s.split(CREDIT_SEP).map((p) => p.trim()).filter(Boolean);
function uploaderNames(who: string[]): Set<string> {
  return new Set(who.flatMap((w) => [w, ...creditParts(w), ...channelArtistNames(w)]).map(plain).filter(Boolean));
}

const COVER_TAIL = /\s*[(（]?(?:cover(?:ed)?(?:\s+by)?|カバー|歌ってみた)[)）]?\s*$/i;

export function namesPeople(side: string, who: string[], lead = false): boolean {
  const s = side.trim().replace(COVER_TAIL, "") || side.trim(), known = uploaderNames(who);
  const person = (p: string) => known.has(plain(p)) || isVoiceSynth(p);
  if (person(s) || VOCAL_CREDIT.test(s)) return true;
  const parts = creditParts(s);
  if (lead) return parts.length > 1 && person(parts[0]);
  return FEATURING.test(s) || (parts.length > 1 && parts.some(person));
}

function creditedArtist(side: string, who: string[], uploader: string): string {
  return uploaderNames(who).has(plain(side)) ? side.trim() : uploader || side.trim();
}

function readSlash(left: string, right: string, whole: string, who: string[]): { title: string; credited?: string } {
  if (FEATURING.test(left) && FEATURING.test(right)) return { title: whole };
  if (namesPeople(right, who)) return { title: withTranslation(left, right, who), credited: right };
  if (namesPeople(left, who, true)) return { title: right, credited: left };
  return { title: whole };
}

function withTranslation(title: string, credits: string, who: string[]): string {
  const m = credits.match(/[（(]([^（）()]+)[）)]\s*$/);
  const inner = m?.[1].split(/\s+\/\s+|\s*\uff0f\s*/);
  if (!inner || inner.length !== 2) return title;
  const [t, c] = inner.map((x) => x.trim());
  if (!t || !namesPeople(c, who) || namesPeople(t, who) || plain(title).includes(plain(t))) return title;
  return `${title} (${t})`;
}

function readBareSlash(title: string, who: string[]): { title: string } | null {
  const at = title.indexOf("/");
  if (at <= 0 || at !== title.lastIndexOf("/") || at >= title.length - 1) return null;
  const left = title.slice(0, at).trim(), right = title.slice(at + 1).trim();
  const whole = new Set(who.map(plain).filter(Boolean));
  const credits = (x: string) => onlySingers(x) || FEATURING.test(x) || whole.has(plain(x)) || isVoiceSynth(x)
    || creditParts(x.replace(COVER_TAIL, "")).every(isVoiceSynth);
  if (left && right && credits(right) && !credits(left)) return { title: left };
  return null;
}

function titleOf(side: string, who: string[]): string {
  const inner = splitTitle(side);
  return inner?.slash ? readSlash(inner.artist, inner.songTitle, side, who).title : side;
}

const onlySingers = (side: string) => VOCAL_CREDIT.test(side.trim()) || creditParts(side).every(isVoiceSynth);

const VIDEO_WORDS = /\s*\b(?:Official\s+)?(?:Music\s+Video|Lyric\s+Video|MV|PV|Video|Audio)\s*$/i;

export function suggestMetadata(title: string, channel: string, uploader = ""): TrackMetadata {
  const bracketHint = extractBracketArtist(title);
  const cleaned = stripTags(title);
  const topicArtist = parseTopicChannel(channel);

  const channelArtist = cleanChannelAsArtist(channel);

  if (topicArtist) {
    const split = splitTitle(cleaned);
    if (split?.slash) {
      const who = [topicArtist, channel, uploader];
      const read = readSlash(split.artist, split.songTitle, cleaned, who);
      return { artist: read.credited ? creditedArtist(read.credited, who, topicArtist) : topicArtist,
               cleanTitle: read.title, source: "heuristic" };
    }
    if (split) {
      if (split.songTitle === topicArtist || split.songTitle === channel
        || split.songTitle.startsWith(topicArtist) || split.songTitle.startsWith(channel)) {
        return { artist: topicArtist, cleanTitle: split.artist, source: "heuristic" };
      }
      return {
        artist: split.artist,
        cleanTitle: split.songTitle,
        source: "heuristic",
      };
    }
    return {
      artist: topicArtist,
      cleanTitle: cleaned,
      source: "heuristic",
    };
  }

  const who = [channel, channelArtist, uploader];
  const split = splitTitle(cleaned);
  slashed: if (split) {
    if (/\s+Lyrics?\s*$/i.test(split.songTitle)) {
      const strippedArtist = split.songTitle.replace(/\s+Lyrics?\s*$/i, "").trim();
      return { artist: strippedArtist, cleanTitle: split.artist, source: "heuristic" };
    }
    if (/^(?:off\s*vocal(?:\s*ver(?:sion)?\.?)?|instrumental(?:\s*ver(?:sion)?\.?)?|karaoke(?:\s*ver(?:sion)?\.?)?|カラオケ|オフボーカル|inst\.?)\s*$/i.test(split.songTitle)) {
      return { artist: channelArtist, cleanTitle: split.artist, source: "heuristic" };
    }
    if (split.songTitle === channel || split.songTitle === channelArtist
      || (channelArtist.length > 2 && /^[\s,（(]/.test(split.songTitle.slice(channelArtist.length))
          && split.songTitle.startsWith(channelArtist))
      || (uploaderNames(who).has(plain(split.songTitle)) && !uploaderNames(who).has(plain(split.artist)))) {
      return { artist: channelArtist, cleanTitle: titleOf(split.artist, who), source: "heuristic" };
    }
    const inner = splitTitle(split.songTitle);
    if (inner?.slash && uploaderNames(who).has(plain(inner.artist)) && !uploaderNames(who).has(plain(split.artist)))
      return { artist: inner.artist, cleanTitle: split.artist, source: "heuristic" };
    const noiseMatch = split.artist.match(/^(?:(?:Toho|Touhou|東方)\s*(?:MV|PV)|MV|PV)\s*$/i)
      || split.artist.match(/^(IOSYS)\s*McDonald['\u2019]?s?\s*Ad\s*$/i)
      || split.artist.match(/^Hakurei\s+(?:Reitai|Flash)\s+\w+$/i);
    if (noiseMatch) {
      const embeddedArtist = noiseMatch[1] || null;
      const resplit = splitTitle(split.songTitle);
      if (resplit) {
        if (resplit.songTitle === channel || resplit.songTitle === channelArtist) {
          return { artist: channelArtist, cleanTitle: resplit.artist, source: "heuristic" };
        }
        return { artist: resplit.artist, cleanTitle: resplit.songTitle, source: "heuristic" };
      }
      const rightWords = split.songTitle.split(/\s+/);
      const firstWord = rightWords[0];
      if (!embeddedArtist && rightWords.length > 1 && firstWord.length > 2
          && /^[A-Za-z]/.test(firstWord) && !/^(?:The|A|An|My|In|On|At|To|Of|For|And|But|Or|So|No|Up|It|He|She|We|Do|If)$/i.test(firstWord)) {
        const restTitle = rightWords.slice(1).join(" ");
        return { artist: firstWord, cleanTitle: restTitle, source: "heuristic" };
      }
      const artist = embeddedArtist || channelArtist;
      return { artist, cleanTitle: split.songTitle, source: "heuristic" };
    }
    if (split.slash) {
      const read = readSlash(split.artist, split.songTitle, cleaned, who);
      if (!read.credited) break slashed;
      return { artist: creditedArtist(read.credited, who, channelArtist), cleanTitle: read.title, source: "heuristic" };
    }
    if (onlySingers(split.songTitle) && !uploaderNames(who).has(plain(split.artist))) return { artist: channelArtist, cleanTitle: split.artist, source: "heuristic" };
    return {
      artist: split.artist,
      cleanTitle: split.songTitle,
      source: "heuristic",
    };
  }

  const quoted = cleaned.match(/^([^「『」』]*)[「『]([^「『」』]+)[」』]([^「『」』]*)$/);
  if (quoted) {
    const rest = `${quoted[1]} ${quoted[3]}`.replace(VIDEO_WORDS, "").trim();
    if (!rest || uploaderNames(who).has(plain(rest)))
      return { artist: rest || channelArtist, cleanTitle: quoted[2].trim(), source: "heuristic" };
  }

  const bare = readBareSlash(cleaned, who);
  if (bare) return { artist: channelArtist, cleanTitle: bare.title, source: "heuristic" };

  const bracketArtist = cleaned.match(/^\[([^\]]+)\]\s*(.+)/);
  if (bracketArtist) {
    const tag = bracketArtist[1].trim();
    const rest = bracketArtist[2].trim();
    if (!/^(?:MV|PV|HD|HQ|4K|Full|Official|Lyric|Sub|CC|EN|JP|Touhou|Toho)/i.test(tag)) {
      return { artist: tag, cleanTitle: rest, source: "heuristic" };
    }
  }

  if (cleaned !== title || channelArtist !== channel || bracketHint) {
    const artist = bracketHint || channelArtist;
    return {
      artist,
      cleanTitle: cleaned,
      source: "heuristic",
    };
  }

  return { source: "heuristic" };
}

export function cleanForQuery(artist: string, title: string): { artist: string; title: string } {
  let a = artist;
  let t = title;

  a = a.replace(/^@/, "");
  a = a.replace(/\s*\(CV[:：]\s*[^)]+\)/gi, "").trim();
  a = a.replace(/\s+[([]?(?:feat\.?|ft\.?)\s+.+$/i, "").trim();
  a = a.replace(/\s*\/\s*.+$/, "").trim();
  a = a.replace(/[・·]\s*.+$/, "").trim();

  t = t.replace(/\s*\[[^\]]*\]\s*/g, " ").trim();
  t = t.replace(/\s*\((?:feat\.?|ft\.?)\s+[^)]+\)/gi, "").trim();
  t = t.replace(/\s*\(CV[:：]\s*[^)]+\)/gi, "").trim();
  t = t.replace(/\s*\((?:Lyrics?|Visuali[sz]er?|Official\s+[^)]*(?:Video|Audio)|Official\s*(?:Music\s*)?(?:Video|Audio)|Music\s*Video|Performance\s*Video|Full\s*(?:Ver\.?|Version)?|Short\s*(?:Ver\.?|Version)?|Studio\s*(?:Ver(?:sion)?\.?)?|Live\s+(?:at|in|from|Version)\b[^)]*|(?:\d+K\s+|HD\s+)?Remaster(?:ed)?[^)]*|Acoustic(?:\s*Ver(?:sion)?\.?)?|Unplugged|Demo|Radio(?:\s*(?:Edit|Ver(?:sion)?))?|Extended(?:\s*(?:Ver(?:sion)?|Mix))?|Album\s*Track|HD|HQ|High\s*Quality|AC3[^)]*|Stereo|Uncensored!?|Cover\s+by\s+[^)]*|Prod\.?\s+by\s+[^)]*|Theme\s+for\s+[^)]*|From\s+[^)]*|WSHH[^)]*|cover|カバー)\)/gi, "").trim();
  t = t.replace(/\s*\(\d{4}\)/g, "").trim();
  t = t.replace(/\s*\([^)]*,\s*\d{4}\)\s*$/g, "").trim();
  t = t.replace(/\s*\((?:Nerissa\s+Ravencroft|[^)]{1,20}(?:9さい|さん))\)/gi, "").trim();
  t = t.replace(/\s*\(Full\s*\/\s*\d+[kK]\)/g, "").trim();
  t = t.replace(/[\u{1F300}-\u{1F9FF}]+/gu, " ").trim();
  t = t.replace(/[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]+/g, (m) =>
    String.fromCharCode(...[...m].map((c) => c.charCodeAt(0) - 0xFEE0)),
  );
  t = t.replace(/[\u300C\u300E]([^\u300D\u300F]+)[\u300D\u300F]/g, "$1").trim();
  t = t.replace(/\s+PV\s*$/i, "").trim();
  t = t.replace(/\s*(?:SV|CV)\s*$/i, "").trim();
  t = t.replace(/\s+(?:English|Romaji|EN|JP)\s*(?:&\s*(?:English|Romaji|EN|JP)\s*)?(?:subs?|lyrics?)\s*$/gi, "").trim();
  t = t.replace(/\s+\b(?:feat\.?|ft\.)\s*.+$/i, "").trim();
  t = t.replace(/\s+Lyrics?\s*$/i, "").trim();
  t = t.replace(/\s*"[^"]*(?:subs?|lyrics?|sub\s*\w+)[^"]*"\s*$/gi, "").trim();
  t = t.replace(/[/／]\s*歌唱[:：][^)）]*/g, "").trim();
  t = t.replace(/[（(]原曲[:：][^）)]*[）)]/g, "").trim();
  t = t.replace(/\s*[\u226A\u300A].*?[\u226B\u300B]/g, "").trim();
  t = t.replace(/^[）)]+\s*/, "").replace(/\s*[）)]+$/, "").trim();
  t = t.replace(/[\u201C\u201D\u201E""]/g, "").trim();
  t = t.replace(/\s*-\s*Official\s*-\s*\d{4}\s*$/gi, "").trim();
  t = t.replace(/\s*-\s*(?:HQ|HD|HIGH\s+DEFINITION|Watch\s+In\s+High\s+Quality)\s*$/gi, "").trim();
  t = t.replace(/\s+(?:HQ|HD)\s*\d*[pkK]?\s*$/gi, "").trim();
  t = t.replace(/\s+(?:(?:Jazz|Piano|Guitar|Violin|Acoustic|Orchestral?|Big\s+Band|Latin\s+Jazz(?:\s+Fusion)?)\s+)?(?:Cover|Arrangement)\s*$/gi, "").trim();
  t = t.replace(/\s*[-–—]\s*(?:off\s*vocal(?:\s*ver(?:sion)?\.?)?|instrumental(?:\s*ver(?:sion)?\.?)?|karaoke|カラオケ|オフボーカル|inst\.?)\s*$/i, "").trim();
  t = t.replace(/\s*[（(](?:off\s*vocal(?:\s*ver(?:sion)?\.?)?|instrumental(?:\s*ver(?:sion)?\.?)?|karaoke|カラオケ|オフボーカル|inst\.?)[）)]/gi, "").trim();
  t = t.replace(/\s{2,}/g, " ").trim();

  return { artist: a || artist, title: t || title };
}
