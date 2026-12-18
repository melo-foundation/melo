import { rmSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { builtHelper } from "./mecab-testing";
import { loadReader, Readings } from "./readings";
import zhKo from "./fixtures/names-zh-ko.json";
import { tempDir } from "../test-temp";

const GUNJOU = "群青";

let dir = "";
beforeAll(async () => {
  dir = tempDir("melo-readings-");
  await build({ entryPoints: [join(__dirname, "other.ts")], outfile: join(dir, "melo-readings.cjs"), bundle: true,
                platform: "node", format: "cjs", logLevel: "error" });
}, 30_000);
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

const HELPER = builtHelper();

function readings(dictDir: string, log: string[]) {
  const load = () => loadReader(join(dir, "melo-readings.cjs"));
  return new Readings({ level: () => "smooth", mecab: () => HELPER && { bin: HELPER.bin, dictDir }, load,
                        log: (m) => log.push(m) });
}

describe("the other scripts' bundle, as built", () => {
  it("reads Chinese, Korean and other scripts as the fixture says, and again once dropped", async () => {
    const r = new Readings({ level: () => "smooth", mecab: () => undefined, load: () => loadReader(join(dir, "melo-readings.cjs")),
                             log: () => {} });
    const items = zhKo.map((n) => ({ text: n.text, lang: n.lang as "zh" | "ko" | "other" }));
    expect(await r.read(items)).toEqual(zhKo.map((n) => n.reading));
    r.stop();
    expect(r.warm()).toBe(false);
    expect(await r.read(items)).toEqual(zhKo.map((n) => n.reading));
    r.stop();
  }, 30_000);
});

(HELPER ? describe : describe.skip)("the other scripts' bundle and the MeCab helper, as built", () => {
  it("read with the dictionary they are told", async () => {
    const log: string[] = [];
    const r = readings(HELPER!.dictDir, log);
    expect(await r.read([{ text: GUNJOU, lang: "ja" }, { text: GUNJOU, lang: "zh" }]))
      .toEqual([{ kana: "\u3050\u3093\u3058\u3087\u3046", latin: "Gunjou" }, { latin: "Qun Qing" }]);
    expect(r.warm()).toBe(true);
    expect(log).toEqual([]);
    r.stop();
  }, 30_000);

  it("a missing dictionary reads Japanese as none and says so", async () => {
    const log: string[] = [];
    const r = readings(join(dir, "nowhere"), log);
    expect(await r.read([{ text: GUNJOU, lang: "ja" }, { text: GUNJOU, lang: "zh" }])).toEqual([null, { latin: "Qun Qing" }]);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatch(/^\[readings\] dictionary: .*nowhere/);
    r.stop();
  }, 30_000);
});
