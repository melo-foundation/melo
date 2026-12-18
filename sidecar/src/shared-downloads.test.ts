import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { SHARED_LIST, isSharedDownload, loadSharedDownloads, removeOwnFile, resetSharedDownloadsForTest } from "./shared-downloads";

describe("a preview's shared downloads", () => {
  let base = "", data = "", dl = "";
  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), "melo-shared-"));
    data = join(base, "cfg"); dl = join(base, "Music", "melo");
    mkdirSync(data, { recursive: true });
    mkdirSync(join(dl, "thumbs"), { recursive: true });
    writeFileSync(join(dl, "a.opus"), "a");
    writeFileSync(join(dl, "thumbs", "a.jpg"), "t");
  });
  afterEach(() => { resetSharedDownloadsForTest(); rmSync(base, { recursive: true, force: true }); });

  it("nothing is shared without an import", () => {
    expect(loadSharedDownloads(data, dl)).toBe(0);
    removeOwnFile(join(dl, "a.opus"));
    expect(existsSync(join(dl, "a.opus"))).toBe(false);
  });

  it("nothing is shared after Start fresh", () => {
    writeFileSync(join(data, "import.json"), JSON.stringify({ result: "declined" }));
    expect(loadSharedDownloads(data, dl)).toBe(0);
  });

  it("the files there at the import stay; later ones are the preview's own", () => {
    writeFileSync(join(data, "import.json"), JSON.stringify({ result: "imported", from: "/home/u/.config/melo" }));
    expect(loadSharedDownloads(data, dl)).toBe(2);
    expect(JSON.parse(readFileSync(join(data, SHARED_LIST), "utf-8"))).toHaveLength(2);
    writeFileSync(join(dl, "b.opus"), "b");
    expect(loadSharedDownloads(data, dl)).toBe(2);
    expect(isSharedDownload(join(dl, "a.opus"))).toBe(true);
    expect(isSharedDownload(join(dl, ".", "thumbs", "a.jpg"))).toBe(true);
    expect(isSharedDownload(join(dl, "b.opus"))).toBe(false);
    removeOwnFile(join(dl, "a.opus"));
    removeOwnFile(join(dl, "thumbs", "a.jpg"));
    removeOwnFile(join(dl, "b.opus"));
    expect(existsSync(join(dl, "a.opus"))).toBe(true);
    expect(existsSync(join(dl, "thumbs", "a.jpg"))).toBe(true);
    expect(existsSync(join(dl, "b.opus"))).toBe(false);
    expect(() => removeOwnFile(join(dl, "gone.opus"))).toThrow();
  });
});
