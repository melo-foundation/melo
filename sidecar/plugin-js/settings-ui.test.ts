import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { repoRoot } from "./harness";

const source = readFileSync(
  join(repoRoot, "src", "qml", "components", "SettingsWindow.qml"), "utf8");
const grants = readFileSync(
  join(repoRoot, "src", "qml", "components", "plugingrants.js"), "utf8");

function between(from: string, to: string): string {
  const begin = source.indexOf(from);
  const end = source.indexOf(to, begin + from.length);
  expect(begin, `missing section ${from}`).toBeGreaterThanOrEqual(0);
  expect(end, `missing section ${to}`).toBeGreaterThan(begin);
  return source.slice(begin, end);
}

describe("plugin settings placement", () => {
  it("does not expose plugin provider selection in Appearance", () => {
    const appearance = between("// ============ APPEARANCE ============",
                               "// ============ SHORTCUTS ============");
    expect(appearance).not.toMatch(/miniModeProvider/);
    expect(appearance).not.toMatch(/name:\s*"Mini player"/);
  });

  it("keeps no mini-provider concept anywhere in Settings", () => {
    expect(source).not.toMatch(/Use as mini player/);
    expect(source).not.toMatch(/setMiniProvider/);
    expect(source).not.toMatch(/miniProvider/);
  });

  it("grants ui by enabling the plugin, not by a nested row", () => {
    const plugins = source.slice(source.indexOf("// ============ PLUGINS ============"));
    expect(plugins).toMatch(
      /label: "Enable anyway"[\s\S]*win\.enableEntry\(pluginBlock\.modelData, true\)/);
    expect(source).toMatch(/function enableEntry\(e, on\) \{[^}]*win\.enablePlugin\(p, on\)/);
    expect(source).toMatch(/function enablePlugin\(p, on\) \{[\s\S]*?sidecar\.setPluginEnabled\(p\.id, true\)/);
    expect(grants).not.toMatch(/out\.push\(\{\s*kind:\s*"ui"/);
  });

  it("draws holes a plugin actually asked for, and nothing else", () => {
    expect(grants).not.toMatch(/out\.push\(\{\s*kind:\s*"rawNetwork"/);
    expect(grants).not.toMatch(/out\.push\(\{\s*kind:\s*"browserStorage"/);
    expect(grants).toMatch(/const ic = arr\(perms\.intercept\)/);
  });
});
