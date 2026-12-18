import { describe, it, expect, vi } from "vitest";
import { RpcError } from "../rpc";

let fail: Error = new Error("unset");
vi.mock("../plugins/manager", async (orig) => {
  const real = await orig<typeof import("../plugins/manager")>();
  return {
    ...real,
    pluginResolveStream: async () => { throw fail; },
    sourceStatus: () => ({ pluginId: "nb" }),
    sourceCapabilities: () => ({ running: true, download: true, video: false, name: "Nimbus" }),
    listPlugins: () => [],
  };
});

describe("a plugin's stream that fails", () => {
  it("its own error is its line, without the \"Error: \" its host adds", async () => {
    const { PluginCallError } = await import("../plugins/manager");
    fail = new PluginCallError("Error: Track not found on the server.", -32000, "nb");
    const H = await import("./index");
    const e = await H.pluginStream("nb", "t1").catch((x) => x);
    expect(e).toBeInstanceOf(RpcError);
    expect(e).toMatchObject({ message: "Track not found on the server.", plugin: "Nimbus" });
  });

  it("a setting the plugin needs is -32052 naming the setting", async () => {
    const { PluginCallError } = await import("../plugins/manager");
    fail = new PluginCallError("Error: Jellyfin: no user set.", -32000, "nb", "user");
    const H = await import("./index");
    const e = await H.pluginStream("nb", "t1").catch((x) => x);
    expect(e).toBeInstanceOf(RpcError);
    expect(e).toMatchObject({ code: -32052, message: "Jellyfin: no user set.", data: { setting: "user" }, plugin: "Nimbus" });
  });

  it("melo's check of its answer is a named line, not a stack", async () => {
    fail = new Error("melo: resolveStream returned a local or private address: 10.0.0.1");
    const H = await import("./index");
    const e = await H.pluginStream("nb", "t1").catch((x) => x);
    expect(e).toBeInstanceOf(RpcError);
    expect(e).toMatchObject({ message: "melo: resolveStream returned a local or private address: 10.0.0.1", plugin: "Nimbus" });
  });
});
