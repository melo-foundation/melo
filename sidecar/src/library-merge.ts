import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "fs";
import { join, resolve } from "path";
import { LibraryDb } from "./library-db";
import type { LibraryData, LibraryTrack } from "./library";

export function sourceLibrary(dir: string, work: string, fromJson: (text: string) => LibraryData): string | null {
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  const path = join(work, "library.db");
  const db = join(dir, "library.db");
  if (existsSync(db)) {
    copyFileSync(db, path);
    if (existsSync(`${db}-wal`)) copyFileSync(`${db}-wal`, `${path}-wal`);
    new LibraryDb(path).close();
    return path;
  }
  const json = join(dir, "library.v2.json");
  if (!existsSync(json)) return null;
  const data = fromJson(readFileSync(json, "utf-8"));
  const made = new LibraryDb(path);
  try { made.replaceAll(data); } finally { made.close(); }
  return path;
}

const same = (a: string, b: string) =>
  process.platform === "win32" ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b);

const FILE_FIELDS = ["downloaded", "fileName", "fileQuality", "fileFrom", "levelsChecked", "levelsRev", "tagsWritten", "fileNames",
                     "peakChecked", "ownFile", "handTags"] as const;

export function downloadRules(theirFolder: string, ourFolder: string, exists: (p: string) => boolean = existsSync) {
  const shared = new Set<string>();
  const sameFolder = !!theirFolder && !!ourFolder && same(theirFolder, ourFolder);
  const files = (t: LibraryTrack) => [
    t.downloaded && t.fileName ? join(ourFolder, t.fileName) : "",
    t.videoFile ? join(ourFolder, "video", t.videoFile) : "",
    t.thumbnailFile ? join(ourFolder, "thumbs", t.thumbnailFile) : "",
    t.downloaded ? join(ourFolder, "thumbs", `${t.id}-large.jpg`) : "",
    t.metadata?.albumArtFile ? join(ourFolder, "albumart", t.metadata.albumArtFile) : "",
  ].filter((p) => p && exists(p));
  const share = (t: LibraryTrack) => { for (const p of files(t)) shared.add(p); };
  const adopt = (t: LibraryTrack): LibraryTrack => {
    if (sameFolder) { share(t); return t; }
    const out: LibraryTrack = { ...t, downloaded: false };
    for (const k of FILE_FIELDS) if (k !== "downloaded") delete out[k];
    delete out.videoFile; delete out.videoQuality; delete out.thumbnailFile;
    if (out.metadata?.albumArtFile) { out.metadata = { ...out.metadata }; delete out.metadata.albumArtFile; }
    return out;
  };
  const fill = (mine: LibraryTrack, theirs: LibraryTrack): LibraryTrack | null => {
    if (!sameFolder) return null;
    share(theirs);
    const out: LibraryTrack = { ...mine };
    let changed = false;
    const mineHas = !!(mine.downloaded && mine.fileName && exists(join(ourFolder, mine.fileName)));
    if (!mineHas && theirs.downloaded && theirs.fileName && exists(join(ourFolder, theirs.fileName))) {
      for (const k of FILE_FIELDS) {
        if (theirs[k] === undefined) delete out[k];
        else (out as unknown as Record<string, unknown>)[k] = theirs[k];
      }
      changed = true;
    }
    if (!(mine.videoFile && exists(join(ourFolder, "video", mine.videoFile)))
        && theirs.videoFile && exists(join(ourFolder, "video", theirs.videoFile))) {
      out.videoFile = theirs.videoFile;
      if (theirs.videoQuality) out.videoQuality = theirs.videoQuality; else delete out.videoQuality;
      changed = true;
    }
    return changed ? out : null;
  };
  return { adopt, fill, shared, sameFolder };
}
