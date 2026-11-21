import { describe, expect, it } from "vitest";
import { chromiumOnWindows } from "./guest-cookies";

const env = { LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local", PROGRAMFILES: "C:\\Program Files",
              "PROGRAMFILES(X86)": "C:\\Program Files (x86)" };

describe("chromiumOnWindows", () => {
  it("finds Edge where Windows installs it, and its user data", () => {
    const have = new Set(["C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
                          "C:\\Users\\u\\AppData\\Local\\Microsoft\\Edge\\User Data"]);
    expect(chromiumOnWindows("edge", env, (p) => have.has(p))).toEqual({
      exe: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
      dataDir: "C:\\Users\\u\\AppData\\Local\\Microsoft\\Edge\\User Data",
    });
  });
  it("finds a per-user Brave before a machine-wide one", () => {
    const have = new Set(["C:\\Users\\u\\AppData\\Local\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
                          "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe"]);
    expect(chromiumOnWindows("Brave", env, (p) => have.has(p)).exe)
      .toBe("C:\\Users\\u\\AppData\\Local\\BraveSoftware\\Brave-Browser\\Application\\brave.exe");
  });
  it("answers nothing for a browser it does not know or one not installed", () => {
    expect(chromiumOnWindows("firefox", env, () => true)).toEqual({ exe: null, dataDir: null });
    expect(chromiumOnWindows("chrome", env, () => false)).toEqual({ exe: null, dataDir: null });
  });
});
