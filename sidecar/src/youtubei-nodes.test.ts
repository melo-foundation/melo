import { describe, it, expect } from "vitest";
import { Parser, YTNodes } from "youtubei.js";

// Nodes YouTube sends that an older youtubei.js failed to parse, from users' logs.
describe("youtubei.js parses", () => {
  it("a ToggleFormField (playlist pages; 17.2.0 threw on it)", () => {
    const node = Parser.parseItem({
      toggleFormFieldRenderer: {
        label: { runs: [{ text: "Show unavailable videos" }] },
        toggled: false,
      },
    }, YTNodes.ToggleFormField);
    expect(node?.label.toString()).toBe("Show unavailable videos");
  });
});
