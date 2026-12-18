import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import * as esbuild from "esbuild";
import pkg from "../package.json";
import { SIDECAR_VERSION } from "./version";

describe("the sidecar's version", () => {
  it("package.json is CMakeLists.txt's release", () => {
    const cmake = readFileSync(join(__dirname, "..", "..", "CMakeLists.txt"), "utf8");
    expect(pkg.version).toBe(/project\(melo VERSION ([0-9.]+)/.exec(cmake)![1]);
  });
  it("is package.json's without a build's", () => {
    expect(SIDECAR_VERSION).toBe(pkg.version);
  });
  it("is the build's MELO_VERSION, pre-release suffix included", async () => {
    const out = await esbuild.build({
      entryPoints: [join(__dirname, "version.ts")], bundle: true, write: false, format: "esm", platform: "node",
      define: { __MELO_VERSION__: JSON.stringify("0.6.0-preview") },
    });
    const url = "data:text/javascript;base64," + Buffer.from(out.outputFiles[0].text).toString("base64");
    expect((await import(url)).SIDECAR_VERSION).toBe("0.6.0-preview");
  });
});
