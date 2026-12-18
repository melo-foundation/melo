import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { repoRoot } from "./harness";

const components = join(repoRoot, "src", "qml", "components");
const read = (f: string) => readFileSync(join(components, f), "utf8");
const player = read("barstyles/BarGroup.qml");
const title = read("TitleBar.qml");
const settings = read("SettingsWindow.qml");
const main = readFileSync(join(repoRoot, "src", "qml", "Main.qml"), "utf8");

describe("the bars show plugin buttons", () => {
  it("asks BarButtons for its own bar", () => {
    expect(title).toMatch(/BarButtons\.forBar\("title"\)/);
    expect(player).toMatch(/id\.startsWith\("plugin:"\)[\s\S]{0,200}BarButtons\.all\(\)/);
  });

  it("depends on generation, or the bars never update", () => {
    for (const [name, src, call] of [["TitleBar", title, "BarButtons.forBar"],
                                     ["BarGroup", player, "BarButtons.all"]] as const) {
      const at = src.indexOf(call);
      const binding = src.slice(Math.max(0, at - 300), at);
      expect(binding, name).toMatch(/BarButtons\.generation/);
    }
  });

  it("clicks through CommandMap, not a private path", () => {
    expect(title).toMatch(/CommandMap\.invoke\(modelData\.command\)/);
    expect(player).toMatch(/CommandMap\.invoke\(b\.command\)/);
  });
});

describe("hiding a plugin button", () => {
  it("lists every button, hidden ones included", () => {
    expect(settings).toMatch(/BarButtons\.all\(\)/);
    expect(settings).toMatch(/barButtonRows/);
  });

  it("is a row on the plugin that owns the button", () => {
    expect(settings).toMatch(
      /barButtonRows\.filter\([\s\S]{0,80}pluginId === win\.pluginSettingsFor/);
    expect(settings).toMatch(/name:\s*modelData\.ownLabel/);
    expect(settings).toMatch(/ownLabel:[\s\S]{0,120}title bar[\s\S]{0,40}player bar/);
  });

  it("persists to the ui bag and is restored before the bars draw", () => {
    expect(settings).toMatch(/uiSet\("hiddenBarButtons"/);
    expect(main).toMatch(/setHiddenKeys\(Settings\.uiGet\("hiddenBarButtons"/);
  });

  it("hides by plugin AND button id", () => {
    expect(settings).toMatch(/SP\.barKey\(modelData\.pluginId,\s*modelData\.id\)/);
    expect(settings).toMatch(/r\.pluginId === b\.plugin && r\.id === b\.id/);
  });
});
