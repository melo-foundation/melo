import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tempDir } from "../test-temp";

const methods = new Map<string, (p: any) => any>();
vi.mock("../rpc", async (orig) => ({
  ...(await orig<typeof import("../rpc")>()),
  method: (name: string, fn: (p: any) => any) => { methods.set(name, fn); },
  notify: () => {},
  log: () => {},
}));

let noCookies = false;
let whileFetching: (() => void) | null = null;
async function fakeFetch(input: unknown): Promise<Response> {
  const url = String(input instanceof Request ? input.url : input);
  if (whileFetching) { const f = whileFetching; whileFetching = null; f(); }
  if (new URL(url).hostname === "www.youtube.com" && noCookies) return new Response("");
  if (new URL(url).hostname === "www.youtube.com")
    return new Response("", { headers: [
      ["set-cookie", "VISITOR_INFO1_LIVE=MELO-SENTINEL-GUEST; Domain=.youtube.com; Path=/; Max-Age=15552000; Secure"],
      ["set-cookie", "YSC=MELO-SENTINEL-YSC; Domain=.youtube.com; Path=/; Secure"],
    ] });
  throw new TypeError("no network in tests");
}

let root = "", data = "";
const call = async (name: string, p: unknown = {}) => await methods.get(name)!(p);
const jar = (profile: string): any[] => JSON.parse(readFileSync(join(data, "guest-cookies", `${profile}.json`), "utf8"));
const hasJar = (profile: string) => existsSync(join(data, "guest-cookies", `${profile}.json`));
const signedIn = (profile: string) => jar(profile).some((c) => c.name === "SAPISID");
const LB = [{ key: "token", type: "secret", label: "User token", perProfile: true },
            { key: "region", type: "text", label: "Region", perProfile: true }];
let store: typeof import("../plugins/settings-store");
let accountSlot: typeof import("../plugins/accounts").accountSlot;
let gc: typeof import("../guest-cookies");
let secrets: typeof import("../plugins/secrets");
const lb = (profile: string) => store.pluginSettings("lbfake", LB as any, accountSlot("lbfake", `guest:${profile}`));
const setLb = (profile: string, key: string, value: string) =>
  store.setPluginSetting("lbfake", LB as any, key, value, accountSlot("lbfake", `guest:${profile}`));

function plugin(id: string, name: string, settings: object[]) {
  const dir = join(data, "plugins", id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({
    id, name, version: "1.0.0", apiVersion: 3, capabilities: ["source"], entry: { sidecar: "main.js" }, settings }));
  writeFileSync(join(dir, "main.js"), "export default function activate() {}\n");
}

beforeAll(async () => {
  root = tempDir("melo-psi-");
  data = join(root, "data");
  mkdirSync(data, { recursive: true });
  plugin("lbfake", "LB Fake", LB);
  plugin("plain", "Plain", [{ key: "server", type: "text", label: "Server" }]);
  plugin("nobody", "Nobody", [{ key: "token", type: "secret", label: "Token", perProfile: true }]);
  writeFileSync(join(data, "settings.v2.json"), JSON.stringify({ version: 2, cookieSource: "guest", cookieProfile: "Src" }));
  vi.stubGlobal("fetch", fakeFetch);
  const { setEnv } = await import("../env");
  setEnv({ dataDir: data, musicDir: join(root, "music"), ytdlpPath: "", osPrefersDark: true, appVersion: "test" });
  const lib = await import("../library");
  lib.initLibrary(join(root, "music"));
  const { registerHandlers } = await import("./index");
  registerHandlers();
  const plug = await import("../plugins/manager");
  store = await import("../plugins/settings-store");
  accountSlot = (await import("../plugins/accounts")).accountSlot;
  gc = await import("../guest-cookies");
  secrets = await import("../plugins/secrets");
  secrets.connectKeyring(() => {});
  secrets.askKeyring({});
  store.takeKeyring({}, "ok", []);
  plug.initPlugins({ pluginsDir: join(data, "plugins"), pluginDataRoot: join(data, "plugin-data"), box: null, hostPath: "",
                     enabled: {}, grants: {}, onChanged: () => {},
                     settingsFor: (id, schema) => store.pluginSettings(id, schema), profileSettingsFor: store.profileSettings,
                     setSettingFor: store.setPluginSetting });
  const in1y = Math.floor(Date.now() / 1000) + 365 * 86400;
  for (const p of ["Src", "Twin", "Other", "Guest"]) await call("cookies/create", { name: p });
  gc.mergeGuestCookies("Src", [{ domain: ".youtube.com", path: "/", secure: true, expiry: in1y, name: "SAPISID", value: "MELO-SENTINEL-SID" }]);
  setLb("Src", "token", "MELO-SENTINEL-tok-src"); setLb("Src", "region", "EU");
  setLb("Twin", "token", "MELO-SENTINEL-tok-src"); setLb("Twin", "region", "EU");
  setLb("Other", "token", "MELO-SENTINEL-tok-other");
}, 60000);
afterAll(async () => {
  const plug = await import("../plugins/manager");
  await plug._resetForTests();
  const lib = await import("../library");
  await lib.videoProbesSettled();
  lib.closeLibrary();
  vi.unstubAllGlobals();
  rmSync(root, { recursive: true, force: true });
});

describe("a plugin's sign-ins offered to a new profile", () => {
  it("lists each plugin with per-profile rows once per distinct account, by profile, and no value", async () => {
    const r = await call("cookies/signInSources");
    expect(r).toEqual({ services: [{ service: "lbfake", name: "LB Fake",
                                     accounts: [{ label: "Other", from: "Other" }, { label: "Src", from: "Src" }] }] });
    expect(JSON.stringify(r)).not.toContain("MELO-SENTINEL");
  });
});

describe("a new profile's sign-ins, one per service", () => {
  it("each service copies from its own pick, in the sidecar", async () => {
    await call("cookies/create", { name: "Copy", signIns: [{ service: "youtube", from: "Src" }, { service: "lbfake", from: "Other" }] });
    expect(signedIn("Copy")).toBe(true);
    expect(lb("Copy")).toEqual({ token: "MELO-SENTINEL-tok-other" });
    await call("cookies/create", { name: "Copy 2", signIns: [{ service: "lbfake", from: "Src" }] });
    expect(signedIn("Copy 2")).toBe(false);
    expect(lb("Copy 2")).toEqual({ token: "MELO-SENTINEL-tok-src", region: "EU" });
  });

  it("a copy stays independent: signing out of one profile never signs out the other", async () => {
    await call("cookies/create", { name: "Copy 3", signIns: [{ service: "youtube", from: "Src" }, { service: "lbfake", from: "Src" }] });
    setLb("Copy 3", "token", "");
    expect(lb("Src").token).toBe("MELO-SENTINEL-tok-src");
    await call("signin/signOut", { profile: "Copy 3" });
    expect(signedIn("Src")).toBe(true);
    setLb("Src", "token", "");
    expect(lb("Copy 2").token).toBe("MELO-SENTINEL-tok-src");
    await call("signin/signOut", { profile: "Src" });
    expect(signedIn("Copy")).toBe(true);
    setLb("Src", "token", "MELO-SENTINEL-tok-src");
  });

  it("No sign-in for every service makes a fresh guest with no plugin account, as before", async () => {
    await call("cookies/create", { name: "Plain" });
    await call("cookies/create", { name: "Plain 2", signIns: [] });
    for (const p of ["Plain", "Plain 2"]) {
      expect(jar(p).map((c) => c.name).sort()).toEqual(["VISITOR_INFO1_LIVE", "YSC"]);
      expect(lb(p)).toEqual({ token: "" });
    }
  });

  it("a pick that is not signed in, a service without sign-in or a service twice is refused and makes nothing", async () => {
    const refused = async (signIns: unknown, text: string) => {
      await expect(call("cookies/create", { name: "Bad", signIns })).rejects.toThrow(text);
      expect(existsSync(join(data, "guest-cookies", "Bad.json"))).toBe(false);
      expect(lb("Bad")).toEqual({ token: "" });
    };
    await refused([{ service: "lbfake", from: "Guest" }], "Guest is not signed in to LB Fake");
    await refused([{ service: "youtube", from: "Src" }, { service: "lbfake", from: "Guest" }], "Guest is not signed in to LB Fake");
    await refused([{ service: "youtube", from: "Guest" }], "Guest is not signed in");
    await refused([{ service: "youtube", from: "Guest" }, { service: "lbfake", from: "Src" }], "Guest is not signed in");
    await refused([{ service: "plain", from: "Src" }], "plain has no sign-in");
    await refused([{ service: "lbfake", from: "Src" }, { service: "lbfake", from: "Other" }], "lbfake is picked twice");
    await refused([{ service: "lbfake", from: "../x" }], gc.BAD_PROFILE_NAME);
    await refused("Src", "signIns is not a list");
  });
});

describe("a new profile's sign-ins, refused or undone", () => {
  it("a taken name is refused with plugin picks and copies nothing", async () => {
    const before = lb("Guest");
    await expect(call("cookies/create", { name: "guest", signIns: [{ service: "lbfake", from: "Src" }] }))
      .rejects.toThrow("A profile named Guest exists");
    expect(lb("Guest")).toEqual(before);
    expect(lb("guest")).toEqual({ token: "" });
  });

  it("with no YouTube pick and no fresh cookies, the profile still has a jar, so it is listed and its name taken", async () => {
    noCookies = true;
    try { await call("cookies/create", { name: "Bare", signIns: [{ service: "lbfake", from: "Src" }] }); }
    finally { noCookies = false; }
    expect(hasJar("Bare")).toBe(true);
    expect(gc.listProfiles()).toContain("Bare");
    expect(lb("Bare")).toEqual({ token: "MELO-SENTINEL-tok-src", region: "EU" });
    await expect(call("cookies/create", { name: "bare" })).rejects.toThrow("A profile named Bare exists");
  });

  it("a pick signed out while the profile is made is undone: no profile, nothing copied", async () => {
    whileFetching = () => setLb("Other", "token", "");
    try {
      await expect(call("cookies/create", { name: "Late", signIns: [{ service: "lbfake", from: "Other" }] }))
        .rejects.toThrow("Other is not signed in to LB Fake");
    } finally { whileFetching = null; setLb("Other", "token", "MELO-SENTINEL-tok-other"); }
    expect(hasJar("Late")).toBe(false);
    expect(gc.listProfiles()).not.toContain("Late");
    expect(lb("Late")).toEqual({ token: "" });
  });

  it("a plugin with a secret row is refused while the keyring has not answered, not half copied", async () => {
    secrets.connectKeyring(() => {});
    expect(secrets.keyringAnswered()).toBe(false);
    await expect(call("cookies/create", { name: "Early", signIns: [{ service: "lbfake", from: "Src" }] }))
      .rejects.toThrow("LB Fake's sign-in is in the keyring, which has not answered yet");
    expect(hasJar("Early")).toBe(false);
    expect(store.pluginSettings("lbfake", LB as any, accountSlot("lbfake", "guest:Early")).region).toBeUndefined();
  });
});
