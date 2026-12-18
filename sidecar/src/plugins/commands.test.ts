import { describe, it, expect } from "vitest";
import { validateCommands, GESTURE_IDS } from "./commands";

describe("validateCommands", () => {
  it("empty / omitted is no commands", () => {
    expect(validateCommands(undefined).commands).toEqual([]);
    expect(validateCommands(undefined).error).toBeNull();
  });
  it("accepts Winamp's five", () => {
    const raw = [
      { id: "toggleGroup", label: "Show / hide Winamp", default: "" },
      { id: "toggleMain", label: "Winamp: main window", default: "" },
      { id: "toggleEq", label: "Winamp: equaliser", default: "" },
      { id: "togglePlaylist", label: "Winamp: playlist", default: "" },
      { id: "toggleShade", label: "Winamp: shade", default: "" },
    ];
    const r = validateCommands(raw);
    expect(r.error).toBeNull();
    expect(r.commands).toHaveLength(5);
  });
  it("loads a default as none, whatever it names, with a note", () => {
    const r = validateCommands([
      { id: "a", label: "A", default: "playerBar.doubleClick" },
      { id: "b", label: "B", default: "KeyQ" },
      { id: "c", label: "C", default: 5 },
      { id: "d", label: "D", default: "" },
    ]);
    expect(r.error).toBeNull();
    expect(r.commands).toEqual([{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" }, { id: "d", label: "D" }]);
    expect(r.notes).toEqual(["command a: default is not used", "command b: default is not used", "command c: default is not used"]);
  });
  it("exports the exact gesture catalog", () => {
    expect(GESTURE_IDS).toEqual([
      "playerBar.doubleClick",
      "titleBar.doubleClick",
    ]);
  });
  it("rejects duplicate command ids", () => {
    const r = validateCommands([
      { id: "toggleGroup", label: "First" },
      { id: "toggleGroup", label: "Second" },
    ]);
    expect(r.error).toMatch(/duplicate.*toggleGroup/i);
  });
});
