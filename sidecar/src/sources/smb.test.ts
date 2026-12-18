import { describe, it, expect } from "vitest";
import { EventEmitter } from "events";
import { PassThrough } from "stream";
import { smbMessage, smbTree, startSmb, type SmbLogin } from "./smb";

const login: SmbLogin = { server: "nas:4450", share: "music", user: "anna", password: "pw", domain: "" };

function fakeSpawn(answer: string, seen: { stdin: string; killed: boolean }) {
  return () => {
    const p = new EventEmitter() as any;
    p.stdin = new PassThrough();
    p.stdout = new PassThrough();
    p.stderr = new PassThrough();
    p.stdin.on("data", (b: Buffer) => { seen.stdin += b; });
    p.kill = () => { seen.killed = true; p.emit("exit", null); return true; };
    setTimeout(() => p.stdout.write(answer + "\n"), 1);
    return p;
  };
}

describe("melo-smb", () => {
  it("hands the helper the share and the sign-in, and serves through its address", async () => {
    const seen = { stdin: "", killed: false };
    const h = await startSmb("/bin/melo-smb", login, fakeSpawn("ready 4321 abc", seen));
    expect(seen.stdin).toBe("nas:4450\nmusic\nanna\npw\n\n");
    expect(h.origin).toBe("http://127.0.0.1:4321");
    expect(h.base).toBe("http://127.0.0.1:4321/abc");
    h.stop();
    expect(seen.killed).toBe(true);
  });

  it("splits a DOMAIN\\user sign-in", async () => {
    const seen = { stdin: "", killed: false };
    (await startSmb("/bin/melo-smb", { ...login, user: "CORP\\anna" }, fakeSpawn("ready 1 ab", seen))).stop();
    expect(seen.stdin).toBe("nas:4450\nmusic\nanna\npw\nCORP\n");
  });

  it("says what failed, the way the wizard shows it", async () => {
    const seen = { stdin: "", killed: false };
    const fails = (line: string) => startSmb("/bin/melo-smb", login, fakeSpawn(line, seen));
    await expect(fails("error auth Session setup failed")).rejects.toThrow("Wrong user or password.");
    await expect(fails("error unreachable Socket connect failed with 111")).rejects.toThrow("No answer from nas:4450.");
    await expect(fails("error noshare Tree Connect failed")).rejects.toThrow("nas:4450 has no share music.");
    await expect(fails("error other disk on fire")).rejects.toThrow("Network share: disk on fire");
    expect(smbMessage("missing", "x", login)).toBe("Network share: x");
  });

  it("walks the share for audio files below the folder, encoding each part of a path", async () => {
    const dirs: Record<string, unknown[]> = {
      "flac": [{ name: "Band", dir: true, size: 0, mtime: 1 }, { name: "a #1.mp3", dir: false, size: 5, mtime: 2 },
               { name: "cover.jpg", dir: false, size: 9, mtime: 3 }],
      "flac/Band": [{ name: "テ.flac", dir: false, size: 7, mtime: 4 }],
    };
    const asked: string[] = [];
    const fetchFn = (async (url: string) => {
      asked.push(url);
      const dir = decodeURIComponent(url.replace("http://127.0.0.1:1/t/ls/", ""));
      return new Response(JSON.stringify(dirs[dir] ?? []), { status: 200 });
    }) as unknown as typeof fetch;
    const tree = smbTree(() => Promise.resolve({ origin: "http://127.0.0.1:1", base: "http://127.0.0.1:1/t", stop() {} }),
                         "flac", login, fetchFn);
    expect(await tree.files()).toEqual([{ rel: "Band/テ.flac", size: 7, mtime: 4 }, { rel: "a #1.mp3", size: 5, mtime: 2 }]);
    expect(asked).toEqual(["http://127.0.0.1:1/t/ls/flac", "http://127.0.0.1:1/t/ls/flac/Band"]);
    expect(await tree.locate("a #1.mp3")).toBe("http://127.0.0.1:1/t/f/flac/a%20%231.mp3");
  });

  it("turns a failed listing into the wizard's message", async () => {
    const fetchFn = (async () => new Response("auth Session setup failed\n", { status: 403 })) as unknown as typeof fetch;
    const tree = smbTree(() => Promise.resolve({ origin: "o", base: "o/t", stop() {} }), "", login, fetchFn);
    await expect(tree.files()).rejects.toThrow("Wrong user or password.");
  });
});
