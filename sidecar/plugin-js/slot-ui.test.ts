import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { repoRoot } from "./harness";
import { SLOT_IDS } from "../src/plugins/ui-manifest";

const main = readFileSync(join(repoRoot, "src", "qml", "Main.qml"), "utf8");

describe("the visualizer slot", () => {
  it("is a place the shell can find by name", () => {
    expect(main).toContain('objectName: "meloSlot:visualizer"');
  });

  it("sizes whatever the shell parents into it", () => {
    const at = main.indexOf('objectName: "meloSlot:visualizer"');
    const gate = main.slice(at, at + 1600);
    expect(gate).toContain("function fit()");
    expect(gate).toContain("onWidthChanged: fit()");
    expect(gate).toContain("onHeightChanged: fit()");
    expect(gate).toContain("onChildrenChanged: fit()");
  });

  it("hides melo's own visualiser while a plugin fills it", () => {
    expect(main).toMatch(/vizSlotFilled:\s*[\s\S]{0,120}SlotMap\.qmlFor\("visualizer"\)/);
    const viz = main.slice(main.indexOf("sourceComponent: Visualizer"));
    expect(viz.slice(0, 900)).toContain("!root.vizSlotFilled");
  });

  it("re-evaluates when the binding changes", () => {
    expect(main).toMatch(/vizSlotFilled:\s*[\s\S]{0,60}SlotMap\.generation/);
  });

  it("names a slot the catalog actually has", () => {
    expect(SLOT_IDS).toContain("visualizer");
  });

  it("only draws where melo's own visualiser draws", () => {
    const at = main.indexOf('objectName: "meloSlot:visualizer"');
    const gate = main.slice(at, at + 1200);
    expect(gate).toMatch(/visible:[\s\S]{0,120}PlayerState\.view === 4/);
    expect(gate).toMatch(/visible:[\s\S]{0,120}!root\.miniPlayer/);
  });
});

describe("the queuePanel slot", () => {
  it("is a place the shell can find by name", () => {
    expect(main).toContain('objectName: "meloSlot:queuePanel"');
    expect(SLOT_IDS).toContain("queuePanel");
  });

  it("takes its width from the occupant, falling back to melo's own", () => {
    const at = main.indexOf('objectName: "meloSlot:queuePanel"');
    const gate = main.slice(at, at + 1100);
    expect(gate).toMatch(/kid\.implicitWidth > 0/);
    expect(gate).toContain("queuePanelLoader.width");
  });

  it("does not write width back to the occupant", () => {
    const at = main.indexOf('objectName: "meloSlot:queuePanel"');
    const fit = main.slice(main.indexOf("function fit()", at), at + 1400);
    expect(fit).toContain("children[i].height = height");
    expect(fit).not.toContain("children[i].width");
  });

  it("keeps the strip melo's height", () => {
    const at = main.indexOf('objectName: "meloSlot:queuePanel"');
    const gate = main.slice(at, at + 1100);
    expect(gate).toContain("anchors.top: parent.top");
    expect(gate).toContain("anchors.bottom: parent.bottom");
  });

  it("hides melo's own queue while a plugin fills it", () => {
    expect(main).toMatch(/queuePanelWanted:\s*!queueSlotFilled/);
    const at = main.indexOf("id: queuePanelLoader");
    expect(main.slice(at, at + 400)).toContain("visible: root.queuePanelShown");
    expect(main).toMatch(/queueSlotFilled:\s*[\s\S]{0,120}SlotMap\.qmlFor\("queuePanel"\)/);
  });
});
