import { describe, it, expect } from "vitest";
import {
  INTERCEPT_ACTIONS, EMPTY_GRANTS, validatePermissions, permissionWarnings, fsAllowGlob,
  unknownPermissionKeys, rolesNeedScrobbling,
} from "./permissions";

describe("validatePermissions", () => {
  it("rebuilds a field-by-field object and drops storage", () => {
    const { permissions, error } = validatePermissions({
      network: ["api.example.com"], storage: true, rawNetwork: true,
      intercept: ["play"], extra: 1,
    });
    expect(error).toBeNull();
    expect(permissions).toEqual({
      network: ["api.example.com"], rawNetwork: true, intercept: ["play"],
    });
    expect((permissions as any).storage).toBeUndefined();
  });
  it("rejects a non-catalog intercept action", () => {
    const { error } = validatePermissions({ intercept: ["play", "queue.add"] });
    expect(error).toMatch(/intercept/);
    expect(error).toMatch(/queue\.add/);
  });
  it("rejects a duplicate intercept action", () => {
    expect(validatePermissions({ intercept: ["play", "play"] }).error).toMatch(/duplicate/);
  });
  it("rejects a non-array intercept", () => {
    expect(validatePermissions({ intercept: "play" }).error).toMatch(/intercept/);
  });
  it("accepts an empty object", () => {
    expect(validatePermissions({}).permissions).toEqual({});
  });
  it("accepts a browserStorage site its network plays from", () => {
    const { permissions, error } = validatePermissions({
      network: ["weebtube.cc"], browserStorage: ["weebtube.cc"],
    });
    expect(error).toBeNull();
    expect(permissions.browserStorage).toEqual(["weebtube.cc"]);
  });
  it("rejects a refuse-listed browserStorage site, whatever the network lists", () => {
    const { error } = validatePermissions({
      network: ["youtube.com"], browserStorage: ["youtube.com"],
    });
    expect(error).toMatch(/can never be granted/);
  });
  it("rejects a browserStorage site the network does not play from", () => {
    const { error } = validatePermissions({
      network: ["weebtube.cc"], browserStorage: ["example.com"],
    });
    expect(error).toMatch(/not a site this plugin's network hosts play from/);
  });
});

describe("permissionWarnings", () => {
  it("names ui as in-process, not as the mini player", () => {
    const w = permissionWarnings({ capabilities: ["ui"], permissions: {} });
    expect(w.join(" ")).toMatch(/inside melo/i);
    expect(w.join(" ")).not.toMatch(/mini/i);
  });
  it("does not warn ui when the capability is absent", () => {
    const w = permissionWarnings({ capabilities: ["source"], permissions: {} });
    expect(w.join(" ")).not.toMatch(/inside melo/i);
  });
  it("names each intercept action on its own line", () => {
    const w = permissionWarnings({
      capabilities: ["ui"],
      permissions: { intercept: ["play", "toggleCompact"] },
    });
    expect(w.some((s) => /play/i.test(s) && /instead of melo/i.test(s))).toBe(true);
    expect(w.some((s) => /toggleCompact/i.test(s))).toBe(true);
    expect(w.join(" ")).not.toMatch(/hijack things/i);
  });
  it("warns rawNetwork only when declared", () => {
    expect(permissionWarnings({ capabilities: [], permissions: {} }).join(" "))
      .not.toMatch(/rawNetwork/);
    expect(permissionWarnings({ capabilities: [], permissions: { rawNetwork: true } }).join(" "))
      .toMatch(/not limited to the sites/i);
  });
  it("warns what you play for the roles that are told it", () => {
    expect(permissionWarnings({ capabilities: ["source"], permissions: {}, roles: ["stream", "catalogue"] }).join(" "))
      .not.toMatch(/what you play/i);
    for (const r of ["recommender", "matcher", "identifier", "scrobbler"] as const)
      expect(permissionWarnings({ capabilities: ["source"], permissions: {}, roles: ["stream", r] }))
        .toEqual(["Sees what you play."]);
    expect(permissionWarnings({ capabilities: ["source"], permissions: { scrobbling: true }, roles: ["stream"] }).join(" "))
      .not.toMatch(/what you play/i);
  });
  it("warns what you play for an events plugin, once", () => {
    expect(permissionWarnings({ capabilities: ["events"], permissions: {} })).toEqual(["Sees what you play."]);
    expect(permissionWarnings({ capabilities: ["source", "events"], permissions: {}, roles: ["matcher"] }))
      .toEqual(["Sees what you play."]);
  });
  it("warns browser storage only when declared, and names the sites", () => {
    expect(permissionWarnings({ capabilities: ["source"], permissions: { network: ["x.com"] } }).join(" "))
      .not.toMatch(/storage/i);
    const w = permissionWarnings({
      capabilities: ["source"],
      permissions: { network: ["weebtube.cc"], browserStorage: ["weebtube.cc"] },
    });
    expect(w.some((s) => /cookies and storage/i.test(s) && s.includes("weebtube.cc"))).toBe(true);
  });
});

describe("catalog", () => {
  it("is the spec's v3 intercept list, plus melo's chrome actions", () => {
    expect([...INTERCEPT_ACTIONS]).toEqual(
      ["play", "pause", "stop", "next", "prev", "toggleCompact",
       "toggleQueue", "toggleEq", "toggleVisualizer", "toggleSearch",
       "openSettings", "togglePin"]);
  });
  it("empty grants grant nothing", () => {
    expect(EMPTY_GRANTS).toEqual({ ui: false, rawNetwork: false, intercept: [], browserStorage: [],
                                   storageSeen: [], scrobbling: false });
    expect(EMPTY_GRANTS.scrobbling).toBe(false);
  });
});

describe("scrobbling", () => {
  it("is a known permission", () => {
    expect(unknownPermissionKeys({ scrobbling: true, storage: true })).toEqual(["storage"]);
  });
  it("is kept only when it is exactly true", () => {
    expect(validatePermissions({ scrobbling: true }).permissions).toEqual({ scrobbling: true });
    for (const v of [false, "true", 1, null, {}])
      expect(validatePermissions({ scrobbling: v }).permissions).toEqual({});
  });
  it("is needed by the scrobbler alone", () => {
    expect(rolesNeedScrobbling(["stream", "catalogue"])).toBe(false);
    expect(rolesNeedScrobbling([])).toBe(false);
    for (const r of ["recommender", "matcher", "identifier"] as const)
      expect(rolesNeedScrobbling(["stream", r])).toBe(false);
    expect(rolesNeedScrobbling(["stream", "scrobbler"])).toBe(true);
  });
});

describe("fsAllowGlob", () => {
  it("keeps the POSIX form", () => {
    expect(fsAllowGlob("/home/z/.config/melo/plugins/x", "linux"))
      .toBe("/home/z/.config/melo/plugins/x/*");
  });
  it("uses one separator on Windows", () => {
    expect(fsAllowGlob("C:\\Users\\Zoë Smith\\AppData\\Roaming\\melo\\plugins\\x", "win32"))
      .toBe("C:\\Users\\Zoë Smith\\AppData\\Roaming\\melo\\plugins\\x\\*");
    expect(fsAllowGlob("C:/Users/z/melo/plugins/x", "win32"))
      .toBe("C:\\Users\\z\\melo\\plugins\\x\\*");
  });
});

describe("browserStorage sites are plain host names", () => {
  const storage = (s: string) => validatePermissions({ network: [s], browserStorage: [s] }).error;
  it("refuses a refused site in another spelling", () => {
    for (const s of ["google.com..", "google.com.", "youtube.com。", "accounts.google.com/", "*.google.com", "google..com"])
      expect(storage(s)).toMatch(/is not a host name/);
  });
  it("still takes a plain site", () => {
    expect(storage("soundcloud.com")).toBeNull();
    expect(storage(" SoundCloud.com ")).toBeNull();
  });
});

describe("permissions.network", () => {
  it("takes host names, wildcards and address literals, nothing else", () => {
    const net = (n: unknown[]) => validatePermissions({ network: n });
    expect(net(["api.example.com", "*.sndcdn.com", "localhost", "93.184.216.34"]).error).toBeNull();
    expect(net(["0:0:0:0:0:0:0:1"]).permissions.network).toEqual(["::1"]);
    for (const bad of ["exa mple.com", "http://x.com", "x.com:443", "[::1]", "fe80::1%eth0", "*.", "a..b", "1::2::3"])
      expect(net([bad]).error, bad).toBe(`permissions.network: ${bad} is not a host name`);
  });
});

