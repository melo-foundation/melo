import { INTERCEPT_ACTIONS } from "./permissions";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { writeFileSync, mkdirSync, rmSync, readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { validateUi, validateSettings, SLOT_IDS } from "./ui-manifest";
import { tempDir } from "../test-temp";

let root: string, dir: string;
beforeEach(() => {
  root = tempDir("melo-ui-");
  dir = join(root, "plugin");
  mkdirSync(join(dir, "ui"), { recursive: true });
  writeFileSync(join(dir, "ui/Main.qml"), "import QtQuick\nItem {}\n");
  writeFileSync(join(dir, "ui/Eq.qml"), "import QtQuick\nItem {}\n");
  writeFileSync(join(dir, "ui/icon.png"), "");
  writeFileSync(join(dir, "ui/wave.frag.qsb"), "");
  writeFileSync(join(dir, "ui/wave.frag"), "");
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

const qsb = "ui/wave.frag.qsb", frag = "ui/wave.frag";
const win = { id: "main", qml: "ui/Main.qml", width: 275, height: 116, primary: true };

describe("validateUi", () => {
  it("keeps a window's backing, drops none, and refuses anything else", () => {
    expect(validateUi({ windows: [{ ...win, backing: "menu" }] }, dir, 3).ui!.windows[0].backing).toBe("menu");
    expect(validateUi({ windows: [{ ...win, backing: "window" }] }, dir, 3).ui!.windows[0].backing).toBe("window");
    expect(validateUi({ windows: [{ ...win, backing: "none" }] }, dir, 3).ui!.windows[0].backing).toBeUndefined();
    expect(validateUi({ windows: [win] }, dir, 3).ui!.windows[0].backing).toBeUndefined();
    expect(validateUi({ windows: [{ ...win, backing: "glass" }] }, dir, 3).error)
      .toBe("window main: backing must be one of: none, menu, window");
  });
  it("accepts a minimal single-window block", () => {
    const r = validateUi({ windows: [win] }, dir, 3);
    expect(r.error).toBeNull();
    expect(r.ui!.windows).toHaveLength(1);
    expect(r.ui!.windows[0].primary).toBe(true);
    expect((r.ui as any).kind).toBeUndefined();
  });
  it("accepts the three-window rig with snapTo and resize", () => {
    const r = validateUi({
      snap: { distance: 10 },
      windows: [win,
        { id: "eq", qml: "ui/Eq.qml", width: 275, height: 116, snapTo: "main", initial: "hidden" }],
    }, dir, 3);
    expect(r.error).toBeNull();
    expect(r.ui!.snap!.distance).toBe(10);
    expect(r.ui!.windows[1].snapTo).toBe("main");
  });
  it("rejects a ui block on apiVersion 1", () => {
    const r = validateUi({ windows: [win] }, dir, 1);
    expect(r.error).toMatch(/apiVersion 3/);
  });
  it("rejects a ui block on apiVersion 2", () => {
    const r = validateUi({ windows: [win] }, dir, 2);
    expect(r.error).toMatch(/apiVersion 3/);
  });
  it("rejects a v3 ui.kind block", () => {
    expect(validateUi({ kind: "miniMode", windows: [win] }, dir, 3).error).toMatch(/kind/);
  });
  it("rejects zero windows", () => {
    expect(validateUi({ windows: [] }, dir, 3).error).toMatch(/window/);
  });
  it("rejects a window qml path escaping the plugin dir", () => {
    writeFileSync(join(dir, "..", "evil.qml"), "import QtQuick\nItem {}\n");
    const bad = { ...win, qml: "../evil.qml" };
    expect(validateUi({ windows: [bad] }, dir, 3).error).toMatch(/escapes/);
  });
  it("rejects a window qml file that does not exist", () => {
    const bad = { ...win, qml: "ui/Missing.qml" };
    expect(validateUi({ windows: [bad] }, dir, 3).error).toMatch(/not found/);
  });
  it("rejects duplicate window ids", () => {
    const r = validateUi({ windows: [win, { ...win }] }, dir, 3);
    expect(r.error).toMatch(/duplicate/);
  });
  it("rejects snapTo naming a window that does not exist", () => {
    const bad = { id: "eq", qml: "ui/Eq.qml", width: 275, height: 116, snapTo: "ghost" };
    expect(validateUi({ windows: [win, bad] }, dir, 3).error).toMatch(/snapTo/);
  });
  it("rejects a window that snaps to itself", () => {
    const r = validateUi({ windows: [{ ...win, snapTo: "main" }] }, dir, 3);
    expect(r.error).toMatch(/cycle/);
    expect(r.error).toContain("main -> main");
  });
  it("rejects a two-window snapTo cycle", () => {
    const r = validateUi({ windows: [
      { ...win, snapTo: "eq" },
      { id: "eq", qml: "ui/Eq.qml", width: 275, height: 116, snapTo: "main" },
    ] }, dir, 3);
    expect(r.error).toMatch(/cycle/);
    expect(r.error).toContain("main -> eq -> main");
  });
  it("rejects a three-window snapTo cycle", () => {
    const r = validateUi({ windows: [
      { ...win, snapTo: "eq" },
      { id: "eq", qml: "ui/Eq.qml", width: 275, height: 116, snapTo: "pl" },
      { id: "pl", qml: "ui/Eq.qml", width: 275, height: 116, snapTo: "main" },
    ] }, dir, 3);
    expect(r.error).toMatch(/cycle/);
    expect(r.error).toContain("main -> eq -> pl -> main");
  });
  it("accepts a deep acyclic snapTo chain", () => {
    const r = validateUi({ windows: [
      win,
      { id: "eq", qml: "ui/Eq.qml", width: 275, height: 116, snapTo: "main" },
      { id: "pl", qml: "ui/Eq.qml", width: 275, height: 116, snapTo: "eq" },
    ] }, dir, 3);
    expect(r.error).toBeNull();
    expect(r.ui!.windows).toHaveLength(3);
  });
  it("accepts a snapTo naming a window declared later in the array", () => {
    const r = validateUi({ windows: [
      { id: "eq", qml: "ui/Eq.qml", width: 275, height: 116, snapTo: "main" },
      win,
    ] }, dir, 3);
    expect(r.error).toBeNull();
    expect(r.ui!.windows[0].snapTo).toBe("main");
  });
  it("accepts two windows snapping to the same target", () => {
    const r = validateUi({ windows: [
      win,
      { id: "eq", qml: "ui/Eq.qml", width: 275, height: 116, snapTo: "main" },
      { id: "pl", qml: "ui/Eq.qml", width: 275, height: 232, snapTo: "main" },
    ] }, dir, 3);
    expect(r.error).toBeNull();
    expect(r.ui!.windows.map((w) => w.snapTo)).toEqual([undefined, "main", "main"]);
  });
  it("rejects a negative snap distance", () => {
    const r = validateUi({ snap: { distance: -5 }, windows: [win] }, dir, 3);
    expect(r.error).toMatch(/snap\.distance/);
  });
  it("accepts a zero snap distance", () => {
    const r = validateUi({ snap: { distance: 0 }, windows: [win] }, dir, 3);
    expect(r.error).toBeNull();
    expect(r.ui!.snap!.distance).toBe(0);
  });
  it("rejects a zero shade height", () => {
    const bad = { ...win, shade: { height: 0 } };
    expect(validateUi({ windows: [bad] }, dir, 3).error).toMatch(/shade\.height/);
  });
  it("rejects a zero resize step", () => {
    const bad = { ...win, resize: { axes: "v", stepH: 0 } };
    expect(validateUi({ windows: [bad] }, dir, 3).error).toMatch(/resize\.stepH/);
  });
  it("rejects a negative resize minimum", () => {
    const bad = { ...win, resize: { axes: "vh", minWidth: -1 } };
    expect(validateUi({ windows: [bad] }, dir, 3).error).toMatch(/resize\.minWidth/);
  });
  it("keeps valid geometry rather than dropping it", () => {
    const w = { ...win, shade: { height: 14 }, resize: { axes: "vh", stepH: 29, minWidth: 275 } };
    const r = validateUi({ snap: { distance: 10 }, windows: [w] }, dir, 3);
    expect(r.error).toBeNull();
    expect(r.ui!.windows[0].shade!.height).toBe(14);
    expect(r.ui!.windows[0].resize).toEqual({ axes: "vh", stepH: 29, minWidth: 275 });
  });
  it("requires exactly one primary window", () => {
    const two = { id: "eq", qml: "ui/Eq.qml", width: 275, height: 116, primary: true };
    expect(validateUi({ windows: [win, two] }, dir, 3).error).toMatch(/primary/);
  });
});

describe("ui.buttons", () => {
  const btn = { id: "group", bar: "player", command: "toggleGroup",
                icon: "ui/icon.png", label: "Winamp" };

  it("accepts a button on each bar", () => {
    for (const bar of ["player", "title"]) {
      const r = validateUi({ windows: [win], buttons: [{ ...btn, bar }] }, dir, 3);
      expect(r.error, bar).toBeNull();
      expect(r.ui!.buttons![0].bar).toBe(bar);
    }
  });
  it("is optional", () => {
    const r = validateUi({ windows: [win] }, dir, 3);
    expect(r.error).toBeNull();
    expect(r.ui!.buttons).toBeUndefined();
  });
  it("takes as many as the plugin declares", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ ...btn, id: `b${i}` }));
    const r = validateUi({ windows: [win], buttons: many }, dir, 3);
    expect(r.error).toBeNull();
    expect(r.ui!.buttons).toHaveLength(12);
  });
  it("names an unknown bar", () => {
    const r = validateUi({ windows: [win], buttons: [{ ...btn, bar: "sidebar" }] }, dir, 3);
    expect(r.ui).toBeNull();
    expect(r.error).toMatch(/sidebar/);
  });
  it("rejects a duplicate button id", () => {
    const r = validateUi({ windows: [win], buttons: [btn, btn] }, dir, 3);
    expect(r.ui).toBeNull();
    expect(r.error).toMatch(/group/);
  });
  it("rejects an icon that escapes the plugin directory", () => {
    writeFileSync(join(dir, "..", "outside.png"), "");
    const r = validateUi({ windows: [win], buttons: [{ ...btn, icon: "../outside.png" }] }, dir, 3);
    expect(r.ui).toBeNull();
    expect(r.error).toMatch(/escapes/);
  });
  it("rejects an icon that is not there", () => {
    const r = validateUi({ windows: [win], buttons: [{ ...btn, icon: "ui/nope.png" }] }, dir, 3);
    expect(r.ui).toBeNull();
    expect(r.error).toMatch(/not found/);
  });
  it("requires a label, which is the tooltip and the name in the hide list", () => {
    const r = validateUi({ windows: [win], buttons: [{ ...btn, label: "" }] }, dir, 3);
    expect(r.ui).toBeNull();
    expect(r.error).toMatch(/label/);
  });
  it("requires a command", () => {
    const r = validateUi({ windows: [win], buttons: [{ ...btn, command: "" }] }, dir, 3);
    expect(r.ui).toBeNull();
    expect(r.error).toMatch(/command/);
  });
});

describe("ui.slots", () => {
  it("accepts a slot whose qml is inside the plugin", () => {
    const r = validateUi({ windows: [win], slots: { eq: "ui/Eq.qml" } }, dir, 3);
    expect(r.error).toBeNull();
    expect(r.ui!.slots!.eq).toBe("ui/Eq.qml");
  });
  it("is optional, and absent means the plugin offers no slot", () => {
    const r = validateUi({ windows: [win] }, dir, 3);
    expect(r.error).toBeNull();
    expect(r.ui!.slots).toBeUndefined();
  });
  it("names an unknown slot id", () => {
    const r = validateUi({ windows: [win], slots: { eqq: "ui/Eq.qml" } }, dir, 3);
    expect(r.ui).toBeNull();
    expect(r.error).toMatch(/eqq/);
  });
  it("rejects qml that escapes the plugin directory", () => {
    writeFileSync(join(dir, "..", "Outside.qml"), "import QtQuick\nItem {}\n");
    const r = validateUi({ windows: [win], slots: { eq: "../Outside.qml" } }, dir, 3);
    expect(r.ui).toBeNull();
    expect(r.error).toMatch(/escapes/);
  });
  it("rejects qml that is not there", () => {
    const r = validateUi({ windows: [win], slots: { eq: "ui/Nope.qml" } }, dir, 3);
    expect(r.ui).toBeNull();
    expect(r.error).toMatch(/not found/);
  });
  it("rejects a slot whose value is not a path", () => {
    const r = validateUi({ windows: [win], slots: { eq: 7 } }, dir, 3);
    expect(r.ui).toBeNull();
    expect(r.error).toMatch(/eq/);
  });
  it("rejects slots that is not an object", () => {
    const r = validateUi({ windows: [win], slots: ["eq"] }, dir, 3);
    expect(r.ui).toBeNull();
    expect(r.error).toMatch(/ui\.slots/);
  });
  it("accepts every id in the catalog", () => {
    for (const id of SLOT_IDS) {
      const r = validateUi({ windows: [win], slots: { [id]: "ui/Eq.qml" } }, dir, 3);
      expect(r.error, id).toBeNull();
    }
  });
});

describe("validateSettings", () => {
  it("accepts the documented field types", () => {
    const r = validateSettings([
      { key: "skin", type: "file", label: "Skin", dir: "skins", extensions: ["wsz"] },
      { key: "doubleSize", type: "toggle", label: "Double size", default: false },
      { key: "scroll", type: "select", label: "Title scrolling",
        options: [{ label: "Always", value: "always" }], default: "always" },
    ]);
    expect(r.error).toBeNull();
    expect(r.settings).toHaveLength(3);
  });
  it("keeps perProfile on a row that holds a value", () => {
    const r = validateSettings([
      { key: "token", type: "secret", label: "User token", perProfile: true },
      { key: "go", type: "action", label: "Go", perProfile: true },
      { key: "user", type: "text", label: "User", perProfile: "yes" },
    ]);
    expect(r.settings.map((f) => f.perProfile)).toEqual([true, undefined, undefined]);
  });
  it("keeps when on a row shown for one choice of an earlier select", () => {
    const pick = { key: "server", type: "select", label: "Server", options: [{ label: "A", value: "a" }, { label: "Other", value: "other" }] };
    const r = validateSettings([pick, { key: "address", type: "text", label: "Address", when: { key: "server", value: "other" } }]);
    expect(r.error).toBeNull();
    expect(r.settings[1].when).toEqual({ key: "server", value: "other" });
    expect(validateSettings([pick, { key: "x", type: "text", label: "X", when: { key: "server", value: "b" } }]).error)
      .toBe("settings x: when.value must be one of server's options");
    expect(validateSettings([{ key: "x", type: "text", label: "X", when: { key: "server", value: "a" } }, pick]).error)
      .toBe("settings x: when.key must name an earlier select row");
    expect(validateSettings([pick, { key: "x", type: "text", label: "X", when: "server" }]).error)
      .toBe("settings x: when must be { key, value }");
  });
  it("rejects an unknown field type", () => {
    expect(validateSettings([{ key: "x", type: "colorwheel", label: "X" }]).error).toMatch(/type/);
  });
  it("rejects duplicate keys", () => {
    expect(validateSettings([
      { key: "a", type: "toggle", label: "A" },
      { key: "a", type: "toggle", label: "B" },
    ]).error).toMatch(/duplicate/);
  });
  it("rejects a select with no options", () => {
    expect(validateSettings([{ key: "a", type: "select", label: "A" }]).error).toMatch(/options/);
  });
  it("rejects a null option entry without throwing", () => {
    const r = validateSettings([{ key: "a", type: "select", label: "A", options: [null] }]);
    expect(r.error).toMatch(/option/);
  });
  it("rejects options given as bare strings", () => {
    const r = validateSettings([{ key: "a", type: "select", label: "A", options: ["always"] }]);
    expect(r.error).toMatch(/option/);
    expect(r.settings).toHaveLength(0);
  });
  it("rejects an option whose label or value is not a string", () => {
    expect(validateSettings([{ key: "a", type: "select", label: "A",
      options: [{ label: "Always", value: 1 }] }]).error).toMatch(/option/);
    expect(validateSettings([{ key: "a", type: "select", label: "A",
      options: [{ value: "always" }] }]).error).toMatch(/option/);
  });
  it("rejects a file dir that escapes the plugin's data folder", () => {
    for (const bad of ["../../../home/someone/.ssh", "skins/../../..", "..",
                       "a/../../b", "..\\..\\windows"]) {
      const r = validateSettings([{ key: "skin", type: "file", label: "Skin", dir: bad }]);
      expect(r.error).toMatch(/\.\. segment/);
      expect(r.settings).toHaveLength(0);
    }
  });
  it("rejects an absolute file dir", () => {
    for (const bad of ["/etc", "\\\\server\\share", "C:\\Users"]) {
      expect(validateSettings([{ key: "skin", type: "file", label: "Skin", dir: bad }]).error)
        .toMatch(/relative/);
    }
  });
  it("rejects a non-string file dir", () => {
    expect(validateSettings([{ key: "skin", type: "file", label: "Skin", dir: 7 }]).error)
      .toMatch(/dir must be a string/);
  });
  it("accepts a nested relative file dir, and an absent one", () => {
    const r = validateSettings([
      { key: "skin", type: "file", label: "Skin", dir: "skins/classic" },
      { key: "other", type: "file", label: "Other" },
    ]);
    expect(r.error).toBeNull();
    expect(r.settings[0].dir).toBe("skins/classic");
    expect(r.settings[1].dir).toBe("");
  });
  it("accepts a name that merely starts with dots", () => {
    const r = validateSettings([{ key: "skin", type: "file", label: "Skin", dir: "..equalizer" }]);
    expect(r.error).toBeNull();
    expect(r.settings[0].dir).toBe("..equalizer");
  });
  it("drops a desc field rather than honouring it", () => {
    const r = validateSettings([{ key: "a", type: "toggle", label: "A", desc: "explanatory prose" }]);
    expect(r.error).toBeNull();
    expect((r.settings[0] as unknown as Record<string, unknown>).desc).toBeUndefined();
  });
});

describe("a ui block without windows", () => {
  it("is fine when it declares slots", () => {
    const r = validateUi({ slots: { visualizer: "ui/Eq.qml" } }, dir, 3);
    expect(r.error).toBeNull();
    expect(r.ui!.windows ?? []).toHaveLength(0);
    expect(r.ui!.slots).toEqual({ visualizer: "ui/Eq.qml" });
  });

  it("is fine when it declares only buttons", () => {
    const r = validateUi({ buttons: [{ id: "b", bar: "player", label: "B",
                                       command: "c", icon: "ui/icon.png" }] }, dir, 3);
    expect(r.error).toBeNull();
  });

  it("is an error when it declares nothing at all", () => {
    const r = validateUi({}, dir, 3);
    expect(r.ui).toBeNull();
    expect(r.error).toMatch(/declares nothing/);
  });

  it("needs no primary window when there are no windows", () => {
    const r = validateUi({ slots: { queuePanel: "ui/Eq.qml" } }, dir, 3);
    expect(r.error).toBeNull();
  });

  it("still needs exactly one primary when windows are declared", () => {
    const r = validateUi({ windows: [{ ...win, id: "a", primary: false },
                                     { ...win, id: "b", primary: false }] }, dir, 3);
    expect(r.error).toMatch(/exactly one primary/);
  });
});

describe("a real multi-window manifest", () => {
  const winampDir = join(dirname(fileURLToPath(import.meta.url)),
                         "..", "..", "..", "tests", "fixtures", "skin-plugin");
  const shipped = JSON.parse(readFileSync(join(winampDir, "manifest.json"), "utf8"));

  it("is on disk where both readers look for it", () => {
    expect(shipped.id).toBe("skin-fixture");
    expect(shipped.capabilities).toContain("ui");
    expect(shipped.apiVersion).toBe(3);
    expect(shipped.ui.kind).toBeUndefined();
  });

  it("passes validateUi with its own files resolved from its own directory", () => {
    const r = validateUi(shipped.ui, winampDir, shipped.apiVersion);
    expect(r.error).toBeNull();
    expect(r.ui!.windows.map((w) => w.id)).toEqual(["main", "eq", "playlist"]);
  });

  it("ships a bar button bound to one of its own commands", () => {
    const { ui, error } = validateUi(shipped.ui, winampDir, shipped.apiVersion);
    expect(error).toBeNull();
    const b = ui!.buttons![0];
    expect(b.bar).toBe("player");
    expect(b.label.length).toBeGreaterThan(0);
    expect(shipped.commands.map((c: { id: string }) => c.id)).toContain(b.command);
  });

  it("asks for an intercept melo's catalog has", () => {
    expect(shipped.permissions.intercept).toEqual(["toggleEq"]);
    for (const a of shipped.permissions.intercept)
      expect(INTERCEPT_ACTIONS as readonly string[]).toContain(a);
  });

  it("declares the main <- eq <- playlist chain the shell positions", () => {
    const { ui } = validateUi(shipped.ui, winampDir, shipped.apiVersion);
    const [main, eq, pl] = ui!.windows;
    expect(main.primary).toBe(true);
    expect(main.snapTo).toBeUndefined();
    expect(eq.snapTo).toBe("main");
    expect(pl.snapTo).toBe("eq");
    expect(eq.initial).toBe("hidden");
    expect(pl.initial).toBe("hidden");
  });

  it("declares only whole pixels, which is the reading the shell will make", () => {
    const { ui } = validateUi(shipped.ui, winampDir, shipped.apiVersion);
    const nums: number[] = [ui!.snap!.distance];
    for (const w of ui!.windows) {
      nums.push(w.width, w.height);
      if (w.shade) nums.push(w.shade.height);
      if (w.resize)
        for (const k of ["stepH", "stepW", "minHeight", "minWidth"] as const)
          if (w.resize[k] !== undefined) nums.push(w.resize[k]!);
    }
    for (const n of nums) expect(Number.isInteger(n)).toBe(true);
    expect(ui!.windows.map((w) => [w.width, w.height]))
      .toEqual([[275, 116], [275, 116], [275, 232]]);
    expect(ui!.windows[0].shade!.height).toBe(14);
    expect(ui!.windows[2].resize).toEqual({ axes: "vh", stepW: 25, stepH: 29,
                                           minWidth: 275, minHeight: 116 });
  });

  it("declares a settings schema melo's Settings page can build", () => {
    const r = validateSettings(shipped.settings);
    expect(r.error).toBeNull();
    expect(r.settings).toHaveLength(7);
    expect(r.settings[0]).toEqual({ key: "skin", type: "file", label: "Skin",
                                    dir: "skins", extensions: ["wsz"] });
    expect(r.settings[1].key).toBe("scale");
    expect(r.settings[1].type).toBe("slider");
    const hide = r.settings!.find((f) => f.key === "hideShell")!;
    expect(hide.type).toBe("toggle");
    expect(hide.default).toBe(false);
    const up = r.settings!.find((f) => f.key === "alwaysUp")!;
    expect(up.type).toBe("toggle");
    expect(up.default).toBe(false);
  });
});

describe("geometry numbers are whole pixels", () => {
  const w = (over: Record<string, unknown>) =>
    validateUi({ windows: [{ ...win, ...over }] }, dir, 3).error;

  it("rejects a fractional width or height", () => {
    expect(w({ width: 275.5 })).toMatch(/width and height must be whole pixels from 1 to 16384/);
    expect(w({ height: 116.25 })).toMatch(/width and height must be whole pixels from 1 to 16384/);
  });
  it("rejects a size outside the range an int can carry", () => {
    expect(w({ width: 2147483648 })).toMatch(/whole pixels/);
    expect(w({ height: 1e300 })).toMatch(/whole pixels/);
  });
  it("rejects a window size, minimum or step past 16384", () => {
    expect(w({ width: 16385 })).toMatch(/from 1 to 16384/);
    expect(w({ height: 2147483647 })).toMatch(/from 1 to 16384/);
    expect(w({ shade: { height: 16385 } })).toMatch(/shade.height/);
    expect(w({ resize: { axes: "v", stepH: 2147483647 } })).toMatch(/resize.stepH/);
    expect(w({ resize: { axes: "h", minWidth: 16385 } })).toMatch(/resize.minWidth/);
    expect(w({ width: 16384, height: 16384, resize: { axes: "vh", stepH: 16384, minWidth: 16384 } })).toBeNull();
  });
  it("still accepts the sizes a real skin declares", () => {
    expect(w({ width: 275, height: 116 })).toBeNull();
    expect(w({ width: 1, height: 1 })).toBeNull();
  });
  it("still accepts a fractional slider range, which is not window geometry", () => {
    const r = validateSettings([
      { key: "gain", type: "slider", label: "Gain", from: 0, to: 1, step: 0.1 }]);
    expect(r.error).toBeNull();
    expect(r.settings[0].step).toBe(0.1);
    expect(r.settings[0].to).toBe(1);
  });
  it("rejects a fractional shade height, step, minimum and snap distance", () => {
    expect(w({ shade: { height: 14.5 } })).toMatch(/shade\.height must be a whole pixel count from 1/);
    expect(w({ resize: { axes: "v", stepH: 29.5 } })).toMatch(/resize\.stepH must be a whole pixel count from 1/);
    expect(w({ resize: { axes: "v", minHeight: 116.5 } }))
      .toMatch(/resize\.minHeight must be a whole pixel count from 1/);
    expect(validateUi({ snap: { distance: 10.5 }, windows: [win] }, dir, 3).error)
      .toMatch(/snap\.distance must be a non-negative whole/);
    expect(validateUi({ snap: { distance: 0 }, windows: [win] }, dir, 3).error)
      .toBeNull();
  });

  describe("fills", () => {
    it("accepts a baked shader inside the plugin dir", () => {
      const r = validateUi({ fills: [{ id: "wave", name: "Wave", shader: qsb, colours: 2, shaped: true }] }, dir, 3);
      expect(r.error).toBeNull();
      expect(r.ui!.fills![0]).toEqual({ id: "wave", name: "Wave", shader: qsb, colours: 2, base: true, palette: true, shaped: true });
    });
    it("is enough on its own", () => {
      expect(validateUi({ fills: [{ id: "w", name: "W", shader: qsb }] }, dir, 3).ui!.fills![0].colours).toBe(1);
    });
    it("wants a .qsb, not a .frag", () => {
      expect(validateUi({ fills: [{ id: "w", name: "W", shader: frag }] }, dir, 3).error).toMatch(/qsb/);
    });
    it("names a missing or escaping shader", () => {
      expect(validateUi({ fills: [{ id: "w", name: "W", shader: "nope.qsb" }] }, dir, 3).error).toMatch(/not found/);
      expect(validateUi({ fills: [{ id: "w", name: "W", shader: "../x.qsb" }] }, dir, 3).error).toMatch(/escapes/);
    });
    it("rejects a bad colour count and a duplicate id", () => {
      expect(validateUi({ fills: [{ id: "w", name: "W", shader: qsb, colours: 4 }] }, dir, 3).error).toMatch(/colours/);
      expect(validateUi({ fills: [{ id: "w", name: "W", shader: qsb }, { id: "w", name: "W2", shader: qsb }] }, dir, 3).error).toMatch(/duplicate/);
    });
  });
});

describe("ui ids that cannot be printed", () => {
  const unprintable = { toString: 1 };
  it("are named as JSON instead of throwing", () => {
    expect(validateUi({ windows: [{ ...win, id: unprintable }] }, dir, 3).error).toContain('{"toString":1}');
    expect(validateUi({ windows: [win], buttons: [{ id: unprintable }] }, dir, 3).error).toContain('{"toString":1}');
    expect(validateUi({ windows: [win], buttons: [{ id: "b", bar: unprintable }] }, dir, 3).error).toContain('{"toString":1}');
    expect(validateUi({ windows: [win], fills: [{ id: unprintable }] }, dir, 3).error).toContain('{"toString":1}');
    expect(validateSettings([{ key: unprintable, type: "toggle", label: "x" }]).error).toContain('{"toString":1}');
  });
});
