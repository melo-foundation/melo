import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { pathToFileURL } from "url";
import { baseOf } from "./folder";
import { makeShareSource, mountedPath, parseShare, shareSource, type ShareDeps } from "./share";
import { tempDir } from "../test-temp";

const gvfs = "/run/user/1000/gvfs";

describe("a network share's address", () => {
  it("reads smb:// addresses and Windows paths", () => {
    expect(parseShare("smb://nas/music/flac")).toEqual({ server: "nas", share: "music", rest: "flac" });
    expect(parseShare("smb://anna@nas.local/Music")).toEqual({ server: "nas.local", share: "Music", rest: "", user: "anna" });
    expect(parseShare("\\\\nas\\music\\flac")).toEqual({ server: "nas", share: "music", rest: "flac" });
    expect(parseShare("https://nas/dav")).toBeNull();
    expect(parseShare("smb://nas")).toBeNull();
  });

  it("finds the desktop's GVfs mount of it", () => {
    const names = ["smb-share:server=other,share=x", "smb-share:server=nas,share=music,user=anna"];
    expect(mountedPath(parseShare("smb://nas/music/flac")!, { gvfs, list: () => names }))
      .toBe(`${gvfs}/smb-share:server=nas,share=music,user=anna/flac`);
    expect(mountedPath(parseShare("smb://nas/MUSIC")!, { gvfs, list: () => names }))
      .toBe(`${gvfs}/smb-share:server=nas,share=music,user=anna`);
    expect(mountedPath(parseShare("smb://nas/video")!, { gvfs, list: () => names })).toBeNull();
  });
});

function deps(o: Partial<ShareDeps> = {}): ShareDeps & { ran: string[][] } {
  const ran: string[][] = [];
  let mounted = false;
  return {
    ran, platform: "linux", gvfs, isDir: (p) => p.startsWith(gvfs) || p === "/media/nas",
    list: () => mounted ? ["smb-share:server=nas,share=music"] : [],
    run: async (cmd, args, input) => { ran.push([cmd, ...args, ...(input ? [`<${input}`] : [])]);
      if (cmd === "gio") { mounted = true; return { code: 0, out: "" } }
      return { code: 1, out: "" } },
    has: (cmd) => cmd === "gio",
    ...o,
  };
}

describe("a network share", () => {
  it("mounts through the desktop and reads the folder there", async () => {
    const d = deps();
    const path = await shareSource.resolve({ address: "smb://nas/music", user: "anna", password: "pw" }, d);
    expect(path).toBe(`${gvfs}/smb-share:server=nas,share=music`);
    expect(d.ran).toEqual([["gio", "mount", "smb://nas/music", "<anna\nWORKGROUP\npw\n"]]);
  });

  it("uses a mount the desktop already has, without mounting", async () => {
    const d = deps({ list: () => ["smb-share:server=nas,share=music"] });
    expect(await shareSource.resolve({ address: "smb://nas/music" }, d)).toBe(`${gvfs}/smb-share:server=nas,share=music`);
    expect(d.ran).toEqual([]);
  });

  it("takes a mounted folder or a Windows share path as it is", async () => {
    expect(await shareSource.resolve({ address: "/media/nas" }, deps())).toBe("/media/nas");
    const win = deps({ platform: "win32", isDir: (p) => p === "\\\\nas\\music" });
    expect(await shareSource.resolve({ address: "\\\\nas\\music" }, win)).toBe("\\\\nas\\music");
  });

  it("mounts through KIO where GVfs is missing", async () => {
    const d = deps({ has: (c) => c === "busctl", run: async (cmd, args) => {
      d.ran.push([cmd, ...args]);
      return { code: 0, out: 's "/run/user/1000/kio-fuse-AbC/smb/nas/music"\n' } } });
    expect(await shareSource.resolve({ address: "smb://nas/music", user: "anna" }, d)).toBe("/run/user/1000/kio-fuse-AbC/smb/nas/music");
    expect(d.ran[0]).toEqual(["busctl", "--user", "call", "org.kde.KIOFuse", "/org/kde/KIOFuse", "org.kde.KIOFuse.VFS",
                              "mountUrl", "s", "smb://anna@nas/music"]);
  });

  it("says what failed", async () => {
    await expect(shareSource.resolve({ address: "" }, deps())).rejects.toThrow("Enter the share's address.");
    await expect(shareSource.resolve({ address: "ftp://x/y" }, deps())).rejects.toThrow("Enter an smb:// address or a folder.");
    await expect(shareSource.resolve({ address: "smb://nas/music" }, deps({ has: () => false })))
      .rejects.toThrow("Open smb://nas/music in your file manager, then try again.");
    const refused = deps({ run: async () => ({ code: 2, out: "gio: smb://nas/music: Permission denied" }) });
    await expect(shareSource.resolve({ address: "smb://nas/music", user: "a", password: "b" }, refused))
      .rejects.toThrow("Network share: Permission denied");
  });
});

describe("a network share's pictures", () => {
  it("come from its covers and the folder it landed on", async () => {
    const root = tempDir("melo-share-");
    try {
      const data = join(root, "data");
      const src = makeShareSource({ dataDir: () => data, readTags: async () => ({}), watch: false },
                                  () => deps({ isDir: (p) => p === root }));
      const s = { shares: [{ key: "a", address: root, user: "", password: "" }] };
      expect(src.pictures!(s)).toEqual([join(data, "covers")]);
      await src.check!(s);
      expect(src.pictures!(s)).toEqual([join(data, "covers"), root]);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

describe("a network share with no desktop mount", () => {
  const login = { server: "nas", share: "music", user: "anna", password: "pw", domain: "" };
  it("goes to melo-smb when GVfs cannot mount it", async () => {
    const d = deps({ smb: "/opt/melo/melo-smb", run: async (cmd) => ({ code: 2, out: "gio: smb://nas/music: Operation not supported" }) });
    expect(await shareSource.resolve({ address: "smb://nas/music/flac", user: "anna", password: "pw" }, d))
      .toEqual({ smb: login, rest: "flac" });
  });

  it("goes to melo-smb when neither GVfs nor KIO is there, with the address's port", async () => {
    const d = deps({ smb: "/opt/melo/melo-smb", has: () => false });
    expect(await shareSource.resolve({ address: "smb://anna@127.0.0.1:4450/music", password: "pw" }, d))
      .toEqual({ smb: { ...login, server: "127.0.0.1:4450" }, rest: "" });
  });

  it("still prefers the desktop's mount", async () => {
    const d = deps({ smb: "/opt/melo/melo-smb" });
    expect(await shareSource.resolve({ address: "smb://nas/music" }, d)).toBe(`${gvfs}/smb-share:server=nas,share=music`);
  });
});

describe("a network share source of several shares", () => {
  let root: string, a: string, b: string, data: string;
  beforeEach(() => {
    root = tempDir("melo-shares-");
    a = join(root, "a"); b = join(root, "b"); data = join(root, "data");
    mkdirSync(a); mkdirSync(b);
    writeFileSync(join(a, "one.mp3"), "1");
    writeFileSync(join(a, "two.mp3"), "2");
    writeFileSync(join(b, "three.flac"), "3");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const local = (): ShareDeps => ({ ...deps({ has: () => false }), isDir: (p) => p === a || p === b });
  const make = () => makeShareSource({ dataDir: () => data, readTags: async () => ({}), watch: false }, local);
  const two = () => ({ shares: [{ key: "a", address: a, user: "", password: "" }, { key: "b", address: b, user: "", password: "" }] });

  it("reads each share, with its song count", async () => {
    const src = make();
    expect(await src.check!(two())).toEqual({ ok: true, account: "3 songs",
      entries: [{ key: "a", value: "2 songs" }, { key: "b", value: "1 song" }] });
    const ids = ((await src.search!("", two(), {})) as any).tracks.map((t: any) => t.id);
    expect(ids).toEqual([`share:${baseOf(a)}/one.mp3`, `share:${baseOf(a)}/two.mp3`, `share:${baseOf(b)}/three.flac`]);
    expect(await src.resolveStream!(`share:${baseOf(b)}/three.flac`, two())).toEqual({ url: pathToFileURL(join(b, "three.flac")).href });
  });

  it("names a share that cannot be reached on its entry", async () => {
    const src = make();
    const s = { shares: [two().shares[0], { key: "c", address: "smb://nas/music", user: "", password: "" }] };
    expect(await src.check!(s)).toEqual({ ok: true, account: "2 songs",
      entries: [{ key: "a", value: "2 songs" }, { key: "c", error: "Open smb://nas/music in your file manager, then try again." }] });
    await expect(src.check!({ shares: [] })).rejects.toThrow("Enter the share's address.");
  });

  it("drops a removed share's songs, which no longer play", async () => {
    const src = make();
    await src.check!(two());
    const left = { shares: [two().shares[0]] };
    expect(await src.check!(left)).toMatchObject({ account: "2 songs" });
    await expect(src.resolveStream!(`${b}/three.flac`, left)).rejects.toThrow("No folder in Network share holds this song.");
  });

  it("keeps the ids of the share from before lists", async () => {
    const src = make();
    const s = { shares: [{ key: "", address: a, user: "", password: "" }] };
    await src.check!(s);
    expect(((await src.search!("", s, {})) as any).tracks.map((t: any) => t.id)).toEqual(["share:one.mp3", "share:two.mp3"]);
    expect(await src.resolveStream!("share:one.mp3", s)).toEqual({ url: pathToFileURL(join(a, "one.mp3")).href });
  });
});
