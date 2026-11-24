import { describe, expect, it } from "vitest";
import { boxedCommand } from "./box-win";

describe("Windows plugin box", () => {
  const p = { node: "C:\\m\\app\\node.exe", distDir: "C:\\m\\app\\sidecar", pluginDir: "C:\\d\\plugins\\x", dataDir: "C:\\d\\plugin-data\\x" };

  it("grants reads on the host and the plugin, a write on the data dir, then runs node", () => {
    const { command, args } = boxedCommand("C:\\m\\app\\melo-plugin-box.exe", "x", p, false, ["--permission", "host.mjs"]);
    expect(command).toBe("C:\\m\\app\\melo-plugin-box.exe");
    expect(args).toEqual(["run", "x", "--read", p.distDir, "--read", p.pluginDir, "--write", p.dataDir,
                          "--", p.node, "--preserve-symlinks", "--preserve-symlinks-main", "--permission", "host.mjs"]);
  });

  it("gives a rawNetwork plugin the internet capability only", () => {
    expect(boxedCommand("b", "x", p, true, []).args.slice(0, 3)).toEqual(["run", "x", "--internet"]);
  });
});
