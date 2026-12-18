import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFileSync, rmSync } from "fs";
import { join } from "path";
import { readFileTags } from "../file-tags";
import { makeShareSource, type ShareDeps } from "./share";
import { tempDir } from "../test-temp";

const bin = process.env.MELO_SMB_BIN ?? "", state = process.env.MELO_SMB_STATE ?? "";
const env: Record<string, string> = {};
if (state) for (const line of readFileSync(join(state, "smb.env"), "utf8").split("\n")) {
  const m = /^(\w+)=(.*)$/.exec(line);
  if (m) env[m[1]] = m[2].replace(/\\(.)/g, "$1");
}

const noMount = (): ShareDeps => ({ platform: "linux", gvfs: "/nonexistent", isDir: () => false, list: () => [],
  run: async () => ({ code: 1, out: "" }), has: () => false, smb: bin });

describe.skipIf(!bin || !state)("a real network share through melo-smb", () => {
  let data: string;
  const make = () => makeShareSource({ dataDir: () => data, readTags: readFileTags, watch: false }, noMount);
  const first = () => ({ key: "m", address: env.SMB_ADDRESS, user: env.SMB_USER, password: env.SMB_PASSWORD });
  const second = () => ({ key: "j", address: env.SMB_ADDRESS2, user: env.SMB_USER2, password: env.SMB_PASSWORD2 });
  const good = () => ({ shares: [first()] });
  const with1 = (o: Record<string, string>) => ({ shares: [{ ...first(), ...o }] });
  beforeAll(() => { data = tempDir("melo-share-live-"); });
  afterAll(() => rmSync(data, { recursive: true, force: true }));

  it("connects, indexes by tags, searches and streams with seeking", async () => {
    const src = make();
    expect(await src.check!(good())).toMatchObject({ ok: true, account: "7 songs" });
    const hit = ((await src.search!("copper", good(), {})) as any).tracks;
    expect(hit.map((t: any) => [t.title, t.channel, t.album])).toEqual([["Copper Wire", "Melo Test Band", "Harness"]]);
    const jp = ((await src.search!("東京", good(), {})) as any).tracks;
    expect(jp.length).toBe(2);
    const { url } = await src.resolveStream!(hit[0].id, good()) as { url: string };
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]+\/f\/Melo%20Test%20Band\/Harness\/02%20Copper%20Wire\.mp3$/);
    expect(src.origins!(good())).toEqual([new URL(url).origin]);
    const r = await fetch(url, { headers: { Range: "bytes=4096-8191" } });
    expect(r.status).toBe(206);
    const want = readFileSync(join(state, "media/music/Melo Test Band/Harness/02 Copper Wire.mp3")).subarray(4096, 8192);
    expect(Buffer.from(await r.arrayBuffer()).equals(want)).toBe(true);
    src.start!(null);
  }, 120000);

  it("a folder inside the share", async () => {
    const src = make();
    const address = env.SMB_ADDRESS + "/" + encodeURIComponent("テスト楽団");
    expect(await src.check!(with1({ address }))).toMatchObject({ ok: true, account: "2 songs" });
    src.start!(null);
  }, 60000);

  it("a wrong password, a missing share and a server that is down", async () => {
    await expect(make().check!(with1({ password: "wrong" }))).rejects.toThrow("Wrong user or password.");
    await expect(make().check!(with1({ address: env.SMB_ADDRESS.replace(/music$/, "video") })))
      .rejects.toThrow(`${env.SMB_HOST} has no share video.`);
    await expect(make().check!(with1({ address: "smb://127.0.0.1:1/music" }))).rejects.toThrow("No answer from 127.0.0.1:1.");
  }, 60000);

  it("two shares, each with its own sign-in and melo-smb", async () => {
    const src = make();
    const both = { shares: [first(), second()] };
    expect(await src.check!(both)).toEqual({ ok: true, account: "9 songs",
      entries: [{ key: "m", value: "7 songs" }, { key: "j", value: "2 songs" }] });
    expect(new Set(src.origins!(both)).size).toBe(2);
    const jp = ((await src.search!("東京", both, {})) as any).tracks.filter((t: any) => t.id.startsWith(env.SMB_ADDRESS2 + "/"));
    expect(jp.length).toBe(2);
    const { url } = await src.resolveStream!(jp[0].id, both) as { url: string };
    expect((await fetch(url, { headers: { Range: "bytes=0-15" } })).status).toBe(206);
    const wrong = { shares: [first(), { ...second(), password: env.SMB_PASSWORD }] };
    expect((await src.check!(wrong) as any).entries[1]).toEqual({ key: "j", error: "Wrong user or password." });
    await src.check!({ shares: [first()] });
    expect(src.origins!({ shares: [first()] }).length).toBe(1);
    src.start!(null);
  }, 120000);
});
