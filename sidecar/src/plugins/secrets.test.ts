import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { existsSync, mkdirSync, readFileSync, rmSync } from "fs";
import { join } from "path";
import type { SettingsField } from "./ui-manifest";
import { tempDir } from "../test-temp";

let root: string, dir: string;
beforeEach(async () => {
  root = tempDir("melo-secret-");
  dir = join(root, "data");
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(root, "music"), { recursive: true });
  vi.resetModules();
  const { setEnv } = await import("../env");
  setEnv({ dataDir: dir, musicDir: join(root, "music"), ytdlpPath: "", osPrefersDark: true, appVersion: "test" });
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

const rows: SettingsField[] = [
  { key: "server", type: "text", label: "Server" },
  { key: "password", type: "secret", label: "Password" },
];
const plugins = [{ id: "jf", settings: rows }];
const onDisk = () => readFileSync(join(dir, "settings.v2.json"), "utf8");

async function connected() {
  const store = await import("./settings-store");
  const secrets = await import("./secrets");
  const sent: [string, Record<string, unknown>][] = [];
  secrets.connectKeyring((m, p) => sent.push([m, p]));
  return { ...store, ...secrets, sent };
}

describe("a plugin's secret", () => {
  it("goes to the keyring, never to the settings file", async () => {
    const s = await connected();
    s.askKeyring(s.plainSecrets(plugins));
    s.takeKeyring({}, "ok", []);
    s.setPluginSetting("jf", rows, "server", "https://music.example.com");
    s.setPluginSetting("jf", rows, "password", "hunter2");
    expect(onDisk()).not.toContain("hunter2");
    expect(onDisk()).toContain("music.example.com");
    expect(s.pluginSettings("jf", rows)).toEqual({ server: "https://music.example.com", password: "hunter2" });
    expect(s.sent).toEqual([["secrets/load", { migrate: {} }], ["secrets/set", { account: "jf/password", value: "hunter2" }]]);
  });

  it("is read from the keyring's answer", async () => {
    const s = await connected();
    s.askKeyring({});
    s.takeKeyring({ "jf/password": "from-keyring" }, "ok", []);
    expect(s.pluginSettings("jf", rows).password).toBe("from-keyring");
  });

  it("an empty value clears it from the keyring", async () => {
    const s = await connected();
    s.askKeyring({});
    s.takeKeyring({ "jf/password": "pw" }, "ok", []);
    s.setPluginSetting("jf", rows, "password", "");
    expect(s.pluginSettings("jf", rows)).toEqual({ password: "" });
    expect(s.sent.at(-1)).toEqual(["secrets/set", { account: "jf/password", value: "" }]);
  });

  it("written while the keyring is read keeps the newer value", async () => {
    const s = await connected();
    s.askKeyring({});
    s.setPluginSetting("jf", rows, "password", "newer");
    s.takeKeyring({ "jf/password": "older" }, "ok", []);
    expect(s.pluginSettings("jf", rows).password).toBe("newer");
  });
});

describe("a plain-text secret from an older build", () => {
  async function olderBuild() {
    const { saveSettings } = await import("../settings");
    saveSettings({ plugins: { enabled: {}, grants: {}, settings: { jf: { server: "https://m.example.com", password: "plain" } } } });
  }

  it("is offered to the keyring, and leaves the file once the keyring holds it", async () => {
    await olderBuild();
    const s = await connected();
    expect(s.plainSecrets(plugins)).toEqual({ "jf/password": "plain" });
    s.askKeyring(s.plainSecrets(plugins));
    expect(s.sent[0]).toEqual(["secrets/load", { migrate: { "jf/password": "plain" } }]);
    s.takeKeyring({ "jf/password": "plain" }, "ok", ["jf/password"]);
    expect(onDisk()).not.toContain("plain");
    expect(readFileSync(join(dir, "settings.v2.json.bak"), "utf8")).not.toContain("plain");
    expect(JSON.parse(onDisk()).plugins.settings.jf).toEqual({ server: "https://m.example.com" });
    expect(s.pluginSettings("jf", rows)).toEqual({ server: "https://m.example.com", password: "plain" });
  });

  it("stays in the file when no keyring took it, until it is changed", async () => {
    await olderBuild();
    const s = await connected();
    s.askKeyring(s.plainSecrets(plugins));
    s.takeKeyring({ "jf/password": "plain" }, "none", []);
    expect(s.keyringState()).toBe("none");
    expect(s.pluginSettings("jf", rows).password).toBe("plain");
    expect(onDisk()).toContain("plain");
    s.setPluginSetting("jf", rows, "password", "typed");
    expect(s.pluginSettings("jf", rows).password).toBe("typed");
    expect(onDisk()).not.toContain("plain");
    expect(readFileSync(join(dir, "settings.v2.json.bak"), "utf8")).not.toContain("plain");
    expect(onDisk()).not.toContain("typed");
  });

  it("reads as before while the keyring has not answered", async () => {
    await olderBuild();
    const s = await connected();
    s.askKeyring(s.plainSecrets(plugins));
    expect(s.pluginSettings("jf", rows).password).toBe("plain");
  });
});

describe("the log", () => {
  it("never carries a secret", async () => {
    const out: string[] = [];
    const spy = vi.spyOn(process.stderr, "write").mockImplementation((c: any) => { out.push(String(c)); return true; });
    try {
      const s = await connected();
      s.askKeyring({});
      s.takeKeyring({ "jf/password": "kept-pw" }, "ok", []);
      s.setPluginSetting("jf", rows, "password", "typed-pw");
      s.takeKeyring({}, "none", []);
    } finally { spy.mockRestore(); }
    expect(out.join("")).not.toMatch(/kept-pw|typed-pw/);
  });
});

describe("the keyring's answer", () => {
  it("settles a wait, once", async () => {
    const s = await connected();
    let settled = 0;
    s.onKeyringSettled(() => settled++);
    expect(s.keyringState()).toBe("waiting");
    s.askKeyring({});
    s.takeKeyring({}, "ok", []);
    expect(s.keyringState()).toBe("ok");
    s.takeKeyring({}, "ok", []);
    expect(settled).toBe(1);
  });

  it("not coming within the Qt side's worst case, five 5 s calls and a 2-minute prompt, settles as retry", async () => {
    vi.useFakeTimers();
    try {
      const s = await connected();
      let settled = 0;
      s.onKeyringSettled(() => settled++);
      s.askKeyring({});
      vi.advanceTimersByTime(150_000);
      expect(settled).toBe(0);
      vi.advanceTimersByTime(15_000);
      expect(settled).toBe(1);
      expect(s.keyringState()).toBe("retry");
    } finally { vi.useRealTimers(); }
  });

  it("retry: a secret's settings page asks again", async () => {
    const s = await connected();
    s.askKeyring({});
    s.takeKeyring({ "jf/password": "pw" }, "retry", []);
    expect(s.keyringState()).toBe("retry");
    expect(s.pluginSettings("jf", rows).password).toBe("pw");
    s.askAgain({ now: true });
    expect(s.sent.at(-1)).toEqual(["secrets/load", { migrate: {} }]);
    s.takeKeyring({ "jf/password": "pw" }, "ok", []);
    s.askAgain({ now: true });
    expect(s.sent.filter(([m]) => m === "secrets/load")).toHaveLength(2);
  });
});

describe("asking the keyring", () => {
  it("waits for a turned-on plugin with a secret row, and offers each plugin's plain text once", async () => {
    const { saveSettings } = await import("../settings");
    saveSettings({ plugins: { enabled: {}, grants: {}, settings: {
      jf: { password: "a" }, plex: { token: "b" } } } });
    const s = await connected();
    const plex: SettingsField[] = [{ key: "token", type: "secret", label: "Token" }];
    const list = (jf: boolean, px: boolean) => [
      { id: "jf", enabled: jf, settings: rows }, { id: "plex", enabled: px, settings: plex },
      { id: "plain", enabled: true, settings: [{ key: "x", type: "text" as const, label: "X" }] }];
    s.offerSecrets(list(false, false));
    expect(s.sent).toEqual([]);
    s.offerSecrets(list(true, false));
    expect(s.sent).toEqual([["secrets/load", { migrate: { "jf/password": "a" } }]]);
    s.offerSecrets(list(true, false));
    s.offerSecrets(list(true, true));
    expect(s.sent).toEqual([["secrets/load", { migrate: { "jf/password": "a" } }],
                            ["secrets/load", { migrate: { "plex/token": "b" } }]]);
  });
});

describe("a secret not read yet", () => {
  it("is absent while the keyring has not answered, and empty once it has", async () => {
    const s = await connected();
    s.askKeyring({});
    expect(s.pluginSettings("jf", rows)).toEqual({});
    s.takeKeyring({}, "retry", []);
    expect(s.pluginSettings("jf", rows)).toEqual({});
    s.takeKeyring({}, "ok", []);
    expect(s.pluginSettings("jf", rows)).toEqual({ password: "" });
  });

  it("is empty without a keyring, and known from an older build's file", async () => {
    const { saveSettings } = await import("../settings");
    const s = await connected();
    s.askKeyring({});
    saveSettings({ plugins: { enabled: {}, grants: {}, settings: { jf: { password: "plain" } } } });
    expect(s.pluginSettings("jf", rows)).toEqual({ password: "plain" });
    saveSettings({ plugins: { enabled: {}, grants: {}, settings: {} } });
    s.takeKeyring({}, "none", []);
    expect(s.pluginSettings("jf", rows)).toEqual({ password: "" });
  });
});

describe("a per-profile secret", () => {
  const lb: SettingsField[] = [{ key: "token", type: "secret", label: "User token", perProfile: true }];

  it("set before the keyring held it moves there, one entry per account, and leaves the file", async () => {
    const { saveSettings } = await import("../settings");
    saveSettings({ plugins: { enabled: {}, grants: {}, settings: { lb: { "token@aaaa": "tok-a", "token@bbbb": "tok-b" } } } });
    const s = await connected();
    expect(s.plainSecrets([{ id: "lb", settings: lb }])).toEqual({ "lb/token@aaaa": "tok-a", "lb/token@bbbb": "tok-b" });
    s.offerSecrets([{ id: "lb", enabled: true, settings: lb }]);
    expect(s.sent).toEqual([["secrets/load", { migrate: { "lb/token@aaaa": "tok-a", "lb/token@bbbb": "tok-b" } }]]);
    s.takeKeyring({ "lb/token@aaaa": "tok-a", "lb/token@bbbb": "tok-b" }, "ok", ["lb/token@aaaa", "lb/token@bbbb"]);
    expect(onDisk()).not.toContain("tok-a");
    expect(onDisk()).not.toContain("tok-b");
    expect(s.pluginSettings("lb", lb, "aaaa")).toEqual({ token: "tok-a" });
    expect(s.profileSettings("lb", lb)).toEqual({ accounts: { aaaa: { token: "tok-a" }, bbbb: { token: "tok-b" } },
                                                 blank: { token: "" } });
  });

  it("is written to the keyring under its account, never the file", async () => {
    const s = await connected();
    s.askKeyring({});
    s.takeKeyring({}, "ok", []);
    s.setPluginSetting("lb", lb, "token", "tok-c", "cccc");
    expect(existsSync(join(dir, "settings.v2.json")) ? onDisk() : "").not.toContain("tok-c");
    expect(s.sent.at(-1)).toEqual(["secrets/set", { account: "lb/token@cccc", value: "tok-c" }]);
    expect(s.profileSettings("lb", lb).accounts).toEqual({ cccc: { token: "tok-c" } });
  });

  it("is absent, never empty, until the keyring answers: no one reads as signed out", async () => {
    const s = await connected();
    s.askKeyring({});
    expect(s.pluginSettings("lb", lb, "aaaa")).toEqual({});
    expect(s.profileSettings("lb", lb)).toEqual({ accounts: {}, blank: {} });
    s.takeKeyring({ "lb/token@aaaa": "tok-a" }, "ok", []);
    expect(s.pluginSettings("lb", lb, "dddd")).toEqual({ token: "" });
    expect(s.profileSettings("lb", lb)).toEqual({ accounts: { aaaa: { token: "tok-a" } }, blank: { token: "" } });
  });
});

describe("an account set for a profile", () => {
  const lb: SettingsField[] = [{ key: "token", type: "secret", label: "User token", perProfile: true }];

  it("is a per-profile row with a value; unknown until the keyring answers; any profile without such rows has one", async () => {
    const s = await connected();
    s.askKeyring({});
    expect(s.accountSet("lb", lb, "aaaa")).toBeUndefined();
    s.takeKeyring({ "lb/token@aaaa": "tok-a" }, "ok", []);
    expect(s.accountSet("lb", lb, "aaaa")).toBe(true);
    expect(s.accountSet("lb", lb, "bbbb")).toBe(false);
    s.setPluginSetting("lb", lb, "token", "", "aaaa");
    expect(s.accountSet("lb", lb, "aaaa")).toBe(false);
    expect(s.accountSet("jf", rows, "aaaa")).toBe(true);
  });
});

describe("a profile deleted or renamed", () => {
  const lb: SettingsField[] = [{ key: "token", type: "secret", label: "User token", perProfile: true },
                               { key: "region", type: "text", label: "Region", perProfile: true }];

  it("deleted, takes its accounts' values with it: a new profile of the same name starts with none", async () => {
    const s = await connected();
    const { accountSlot } = await import("./accounts");
    s.askKeyring({});
    s.takeKeyring({}, "ok", []);
    const alice = accountSlot("lb", "guest:Alice");
    s.setPluginSetting("lb", lb, "token", "tok-alice", alice);
    s.setPluginSetting("lb", lb, "region", "EU", alice);
    s.dropProfileSettings([{ id: "lb", settings: lb }], "guest:Alice");
    expect(s.sent.at(-1)).toEqual(["secrets/set", { account: `lb/token@${alice}`, value: "" }]);
    expect(s.pluginSettings("lb", lb, accountSlot("lb", "guest:Alice"))).toEqual({ token: "" });
    expect(s.profileSettings("lb", lb).accounts).toEqual({});
  });

  it("renamed, keeps its accounts' values under the new name", async () => {
    const s = await connected();
    const { accountSlot } = await import("./accounts");
    s.askKeyring({});
    s.takeKeyring({}, "ok", []);
    const old = accountSlot("lb", "guest:Old"), neu = accountSlot("lb", "guest:New");
    s.setPluginSetting("lb", lb, "token", "tok-old", old);
    s.setPluginSetting("lb", lb, "region", "EU", old);
    s.moveProfileSettings([{ id: "lb", settings: lb }], "guest:Old", "guest:New");
    expect(s.pluginSettings("lb", lb, neu)).toEqual({ token: "tok-old", region: "EU" });
    expect(s.pluginSettings("lb", lb, old)).toEqual({ token: "" });
    expect(s.sent.slice(-2)).toEqual([["secrets/set", { account: `lb/token@${neu}`, value: "tok-old" }],
                                      ["secrets/set", { account: `lb/token@${old}`, value: "" }]]);
  });
});

describe("a profile deleted or renamed before the keyring answers", () => {
  const lb: SettingsField[] = [{ key: "token", type: "secret", label: "User token", perProfile: true }];
  const plugins = [{ id: "lb", settings: lb }];

  it("deleted: the keyring's old token never reaches a new profile of the same name", async () => {
    const s = await connected();
    const { accountSlot } = await import("./accounts");
    const alice = accountSlot("lb", "guest:Alice");
    s.askKeyring({});
    s.dropProfileSettings(plugins, "guest:Alice");
    expect(s.sent.at(-1)).toEqual(["secrets/set", { account: `lb/token@${alice}`, value: "" }]);
    s.takeKeyring({ [`lb/token@${alice}`]: "tok-old" }, "ok", []);
    s.replayProfileMoves(plugins);
    expect(s.pluginSettings("lb", lb, accountSlot("lb", "guest:Alice"))).toEqual({ token: "" });
    expect(s.accountSet("lb", lb, alice)).toBe(false);
  });

  it("renamed: the token moves once the keyring answers", async () => {
    const s = await connected();
    const { accountSlot } = await import("./accounts");
    const old = accountSlot("lb", "guest:Old"), neu = accountSlot("lb", "guest:New");
    s.askKeyring({});
    s.moveProfileSettings(plugins, "guest:Old", "guest:New");
    s.takeKeyring({ [`lb/token@${old}`]: "tok-old" }, "ok", []);
    s.replayProfileMoves(plugins);
    expect(s.pluginSettings("lb", lb, neu)).toEqual({ token: "tok-old" });
    expect(s.pluginSettings("lb", lb, old)).toEqual({ token: "" });
    s.setPluginSetting("lb", lb, "token", "tok-again", old);
    s.replayProfileMoves(plugins);
    expect(s.pluginSettings("lb", lb, old)).toEqual({ token: "tok-again" });
  });

  it("deleted, then a quit before the answer: a new profile of the same name gets a new slot and no token", async () => {
    const s = await connected();
    const { accountSlot } = await import("./accounts");
    const alice = accountSlot("lb", "guest:Alice");
    s.askKeyring({});
    s.dropProfileSettings(plugins, "guest:Alice");
    vi.resetModules();
    (await import("../env")).setEnv({ dataDir: dir, musicDir: join(root, "music"), ytdlpPath: "", osPrefersDark: true,
                                      appVersion: "test" });
    const next = await connected();
    const slot = (await import("./accounts")).accountSlot("lb", "guest:Alice");
    expect(slot).not.toBe(alice);
    next.askKeyring({});
    next.takeKeyring({ [`lb/token@${alice}`]: "tok-old" }, "ok", []);
    next.replayProfileMoves(plugins);
    expect(next.pluginSettings("lb", lb, slot)).toEqual({ token: "" });
    expect(next.accountSet("lb", lb, slot)).toBe(false);
  });

  it("renamed, then a quit before the answer: the token moves at the next run's answer", async () => {
    const s = await connected();
    const { accountSlot } = await import("./accounts");
    const old = accountSlot("lb", "guest:Old"), neu = accountSlot("lb", "guest:New");
    s.askKeyring({});
    s.moveProfileSettings(plugins, "guest:Old", "guest:New");
    vi.resetModules();
    (await import("../env")).setEnv({ dataDir: dir, musicDir: join(root, "music"), ytdlpPath: "", osPrefersDark: true,
                                      appVersion: "test" });
    const next = await connected();
    const accounts = await import("./accounts");
    expect(accounts.accountSlot("lb", "guest:New")).toBe(neu);
    expect(accounts.accountSlot("lb", "guest:Old")).not.toBe(old);
    next.askKeyring({});
    next.takeKeyring({ [`lb/token@${old}`]: "tok-old" }, "ok", []);
    next.replayProfileMoves(plugins);
    expect(next.pluginSettings("lb", lb, neu)).toEqual({ token: "tok-old" });
    expect(next.pluginSettings("lb", lb, old)).toEqual({ token: "" });
    expect(onDisk()).not.toContain("tok-old");
  });

  it("a delete after a rename, both before the answer, leaves nothing under either name", async () => {
    const s = await connected();
    const { accountSlot } = await import("./accounts");
    const old = accountSlot("lb", "guest:Old"), neu = accountSlot("lb", "guest:New");
    s.askKeyring({});
    s.moveProfileSettings(plugins, "guest:Old", "guest:New");
    s.dropProfileSettings(plugins, "guest:New");
    s.takeKeyring({ [`lb/token@${old}`]: "tok-old" }, "ok", []);
    s.replayProfileMoves(plugins);
    expect(s.pluginSettings("lb", lb, neu)).toEqual({ token: "" });
    expect(s.pluginSettings("lb", lb, old)).toEqual({ token: "" });
  });
});
