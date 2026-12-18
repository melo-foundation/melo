import { describe, it, expect } from "vitest";
import { RpcError } from "../rpc";
import { PluginCallError, PluginUnavailableError } from "../plugins/manager";
import { searchFailure } from "./index";

const kindOf = (e: unknown) => {
  const r = searchFailure(e);
  expect(r).toBeInstanceOf(RpcError);
  return [(r.data as { kind: string }).kind, r.message];
};

describe("a plugin search that fails", () => {
  it("a setting to fill or fix is setup, naming the setting", () => {
    const r = searchFailure(new PluginCallError("Error: Jellyfin: wrong user or password.", -32000, "jf", "password"));
    expect(r).toMatchObject({ code: -32052, message: "Jellyfin: wrong user or password.", data: { kind: "setup", setting: "password" } });
  });

  it("a server or plugin that did not answer is noAnswer", () => {
    for (const m of ["Error: Subsonic: the server did not answer (ECONNREFUSED)", "search timed out", "fetch failed",
                     "Error: Jellyfin: the server sent no answer"])
      expect(kindOf(new PluginCallError(m, -32000, "p"))[0], m).toBe("noAnswer");
    expect(kindOf(new Error("search timed out"))[0]).toBe("noAnswer");
  });

  it("a server that did not answer names its host", () => {
    expect(searchFailure(new Error("fetch failed"), "127.0.0.1").data).toEqual({ kind: "noAnswer", host: "127.0.0.1" });
    expect(searchFailure(new Error("fetch failed")).data).toEqual({ kind: "noAnswer" });
    expect(searchFailure(new Error("Subsonic: HTTP 418"), "127.0.0.1").data).toEqual({ kind: "own" });
  });

  it("a plugin that stopped mid-search is crashed; one that is not running is stopped", () => {
    expect(kindOf(new PluginUnavailableError("Jellyfin stopped and is starting again. Try again in a moment.", "starting"))[0]).toBe("crashed");
    expect(kindOf(new PluginUnavailableError("Jellyfin isn't running. Check Settings → Sources.", "crashed"))[0]).toBe("stopped");
    expect(kindOf(new Error("plugin not running"))[0]).toBe("stopped");
    expect(kindOf(new Error("no source jellyfin"))[0]).toBe("stopped");
  });

  it("any other error is the plugin's own line", () => {
    expect(kindOf(new PluginCallError("Error: Subsonic: HTTP 418", -32000, "p"))).toEqual(["own", "Subsonic: HTTP 418"]);
    expect(kindOf(new PluginCallError("Error: Jellyfin: the keyring has not answered yet. Unlock it, then try again.", -32000, "p")))
      .toEqual(["own", "Jellyfin: the keyring has not answered yet. Unlock it, then try again."]);
  });
});
