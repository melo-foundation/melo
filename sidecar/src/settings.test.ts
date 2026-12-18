import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { touchesCookieIdentity, defaultSettings, autoTagEnabled, tagServicesOf, fromSaved, playSettingsOf, videoSettingsOf, sourceModesOf, type SettingsV2 } from "./settings";
import { setEnv } from "./env";
import { identitySettingsOf } from "./songs/identity";
import { tempDir } from "./test-temp";

describe("touchesCookieIdentity", () => {
  it("is true for each key that selects an identity", () => {
    expect(touchesCookieIdentity({ cookieSource: "browser" })).toBe(true);
    expect(touchesCookieIdentity({ cookieProfile: "Jazz" })).toBe(true);
    expect(touchesCookieIdentity({ browser: "chromium" })).toBe(true);
    expect(touchesCookieIdentity({ streamCookieSource: "browser" })).toBe(true);
  });

  it("is true when an identity key rides along with unrelated ones", () => {
    expect(touchesCookieIdentity({ homeSource: "youtube", cookieProfile: "rap" })).toBe(true);
  });

  it("is false for patches that leave the identity alone", () => {
    expect(touchesCookieIdentity({ homeSource: "youtube" })).toBe(false);
    expect(touchesCookieIdentity({ crossfadeSeconds: 3 })).toBe(false);
    expect(touchesCookieIdentity({ ui: { barMain: "strip" } })).toBe(false);
    expect(touchesCookieIdentity({})).toBe(false);
  });

  it("is false when the key is present but carries no value", () => {
    expect(touchesCookieIdentity({ browser: undefined })).toBe(false);
  });
});

describe("defaultSettings", () => {
  setEnv({ dataDir: "/tmp/melo-test", musicDir: "/tmp/melo-test/music",
           ytdlpPath: "/tmp/melo-test/yt-dlp", osPrefersDark: true, appVersion: "test" });

  it("opens new installs on YouTube, not YouTube Music", () => {
    expect(defaultSettings().homeSource).toBe("youtube");
  });

  it("resolves streams with the main identity", () => {
    expect(defaultSettings().streamCookieSource).toBe("same");
  });

  it("skips silence on new installs", () => {
    expect(defaultSettings().silenceSkip).toBe(true);
  });

  it("tags with every keyless service on new installs", () => {
    expect(tagServicesOf(defaultSettings())).toEqual({ ytmusic: true, musicbrainz: true, deezer: true,
                                                     acoustid: true, acoustidKey: "", acoustidUserKey: "" });
    const ui = { acoustidUserKey: " mine " } as unknown as SettingsV2["ui"];
    expect(tagServicesOf({ ...defaultSettings(), ui }).acoustidUserKey).toBe("mine");
  });

  it("loads a file with the old Last.fm keys and asks the other services", () => {
    const old = { tagLastfm: true, lastfmApiKey: "k", tagDeezer: false } as unknown as Partial<SettingsV2>;
    expect(tagServicesOf(fromSaved(old))).toEqual({ ytmusic: true, musicbrainz: true, deezer: false,
                                                    acoustid: true, acoustidKey: "", acoustidUserKey: "" });
    expect(defaultSettings()).not.toHaveProperty("tagLastfm");
    expect(defaultSettings()).not.toHaveProperty("lastfmApiKey");
  });

  it("reads a service switched off as off", () => {
    expect(tagServicesOf({ ...defaultSettings(), tagMusicBrainz: false }).musicbrainz).toBe(false);
    expect(tagServicesOf({ ...defaultSettings(), tagYoutubeMusic: false }).ytmusic).toBe(false);
  });
});

describe("autoTagEnabled", () => {
  it("is on for new", () => {
    expect(autoTagEnabled("new")).toBe(true);
  });
  it("is off for off and for nothing saved", () => {
    expect(autoTagEnabled("off")).toBe(false);
    expect(autoTagEnabled(undefined)).toBe(false);
  });
});

describe("play settings", () => {
  let root: string;
  async function restart() {
    vi.resetModules();
    const { setEnv } = await import("./env");
    setEnv({ dataDir: join(root, "data"), musicDir: join(root, "music"), ytdlpPath: "", osPrefersDark: true, appVersion: "test" });
    return import("./settings");
  }
  beforeEach(() => {
    root = tempDir("melo-play-");
    mkdirSync(join(root, "data"), { recursive: true });
    mkdirSync(join(root, "music"), { recursive: true });
  });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });

  it("play settings survive a restart", async () => {
    (await restart()).saveSettings({ playFrom: "auto", playOrder: ["youtube", "downloaded"], hideUnplayable: false });
    const s = (await restart()).loadSettings();
    expect(s.playFrom).toBe("auto");
    expect(s.playOrder).toEqual(["youtube", "downloaded"]);
    expect(s.hideUnplayable).toBe(false);
  });

  it("an older file's Download quality loads and is no setting", async () => {
    writeFileSync(join(root, "data", "settings.v2.json"), JSON.stringify({ version: 2, playFrom: "auto", downloadQuality: "low" }));
    const m = await restart();
    expect(m.loadSettings().playFrom).toBe("auto");
    expect(m.defaultSettings()).not.toHaveProperty("downloadQuality");
  });

  it("a file from before step 3 reads the defaults", async () => {
    writeFileSync(join(root, "data", "settings.v2.json"), JSON.stringify({ version: 2, homeSource: "ytmusic" }));
    const s = (await restart()).loadSettings();
    expect(s.homeSource).toBe("ytmusic");
    expect(s.playFrom).toBe("order");
    expect(s.playOrder).toBeUndefined();
    expect(s.hideUnplayable).toBe(true);
  });

  it("Artwork from survives a restart; a stored Artwork with Cover first puts YouTube last and leaves the file at the next save", async () => {
    writeFileSync(join(root, "data", "settings.v2.json"),
                  JSON.stringify({ version: 2, ui: { artOrder: ["cover", "video"], namesBy: "source", theme: "x" } }));
    let m = await restart();
    const migrated = m.loadSettings().ui as { artSources: string[] };
    expect(Object.keys(migrated).sort()).toEqual(["artSources", "theme"]);
    expect(migrated.artSources.at(-1)).toBe("youtube");
    m.saveSettings({ ui: { theme: "y" } });
    let saved = JSON.parse(readFileSync(join(root, "data", "settings.v2.json"), "utf-8")).ui;
    expect(saved).toEqual({ theme: "y", artSources: migrated.artSources });
    m.saveSettings({ ui: { artSources: ["musicbrainz", "file", "deezer"] } });
    saved = JSON.parse(readFileSync(join(root, "data", "settings.v2.json"), "utf-8")).ui;
    expect(saved).toEqual({ theme: "y", artSources: ["musicbrainz", "file", "deezer"] });
    m = await restart();
    expect(m.artSourcesStoredOf(m.loadSettings())).toEqual(["musicbrainz", "file", "deezer"]);
  });

  it("identity settings survive a restart", async () => {
    (await restart()).saveSettings({ merge: "exact", matchBySound: "always", groupInSearch: false });
    expect(identitySettingsOf((await restart()).loadSettings()))
      .toEqual({ merge: "exact", matchBySound: "always", groupInSearch: false });
  });

  it("never touched reads Likely", async () => {
    expect(identitySettingsOf({}).merge).toBe("likely");
    writeFileSync(join(root, "data", "settings.v2.json"), JSON.stringify({ version: 2, playFrom: "auto" }));
    expect(identitySettingsOf((await restart()).loadSettings()))
      .toEqual({ merge: "likely", matchBySound: "played", groupInSearch: true });
  });

  it("Home, its shelves and the suggestion modes survive a restart", async () => {
    (await restart()).saveSettings({ home: "unified", homeLayout: "grouped", suggestionsMode: "unified", stationsMode: "order",
                                     sources: { home: ["jellyfin", "youtube"] } });
    const s = (await restart()).loadSettings();
    expect(sourceModesOf(s)).toEqual({ home: "unified", homeLayout: "grouped", suggestionsMode: "unified", stationsMode: "order" });
    expect(s.sources.home).toEqual(["jellyfin", "youtube"]);
  });

  it("never touched, Home is YouTube in turn and both lists follow the source", async () => {
    writeFileSync(join(root, "data", "settings.v2.json"), JSON.stringify({ version: 2, homeSource: "ytmusic" }));
    expect(sourceModesOf((await restart()).loadSettings()))
      .toEqual({ home: "youtube", homeLayout: "turns", suggestionsMode: "follow", stationsMode: "follow" });
    const garbage = { home: 3, homeLayout: "rows", suggestionsMode: "mixed", stationsMode: null } as unknown as Partial<SettingsV2>;
    expect(sourceModesOf(garbage)).toEqual({ home: "youtube", homeLayout: "turns", suggestionsMode: "follow", stationsMode: "follow" });
    expect(fromSaved(garbage)).toMatchObject({ home: "youtube", homeLayout: "turns", suggestionsMode: "follow", stationsMode: "follow" });
  });

  it("garbage reads as the defaults", () => {
    const garbage = { merge: "yes", matchBySound: 3, groupInSearch: "no" } as unknown as Partial<SettingsV2>;
    expect(identitySettingsOf(garbage)).toEqual({ merge: "likely", matchBySound: "played", groupInSearch: true });
    expect(fromSaved(garbage)).toMatchObject({ merge: "likely", matchBySound: "played", groupInSearch: true });
  });

  describe("video", () => {
    it("video settings survive a restart", async () => {
      (await restart()).saveSettings({ videoRanking: "auto", videoOrder: ["youtube", "downloaded"],
                                       videoExtras: "play", videoLong: "map", videoArtwork: "keep" });
      expect(videoSettingsOf((await restart()).loadSettings()))
        .toEqual({ videoRanking: "auto", videoOrder: ["youtube", "downloaded"], videoExtras: "play",
                   videoLong: "map", videoArtwork: "keep" });
    });

    it("never touched reads Order and Skip", async () => {
      writeFileSync(join(root, "data", "settings.v2.json"), JSON.stringify({ version: 2, playFrom: "auto" }));
      expect(videoSettingsOf((await restart()).loadSettings()))
        .toEqual({ videoRanking: "order", videoOrder: null, videoExtras: "skip", videoLong: "skip", videoArtwork: "replace" });
    });

    it("a stored Video from is ignored", async () => {
      for (const videoFrom of ["same", "sameElseAny", "any"]) {
        writeFileSync(join(root, "data", "settings.v2.json"), JSON.stringify({ version: 2, videoFrom }));
        expect(videoSettingsOf((await restart()).loadSettings()))
          .toEqual({ videoRanking: "order", videoOrder: null, videoExtras: "skip", videoLong: "skip", videoArtwork: "replace" });
      }
    });

    it("garbage reads the defaults", () => {
      const garbage = { videoRanking: "best", videoOrder: "x", videoExtras: true, videoLong: "all",
                        videoArtwork: "drop" } as unknown as Partial<SettingsV2>;
      expect(videoSettingsOf(garbage)).toEqual({ videoRanking: "order", videoOrder: null, videoExtras: "skip",
                                                 videoLong: "skip", videoArtwork: "replace" });
      expect(videoSettingsOf({ videoOrder: ["youtube", 3] } as unknown as Partial<SettingsV2>).videoOrder).toBeNull();
    });
  });

  it("names survive a restart", async () => {
    const m = await restart();
    m.saveSettings({ ...m.namesPatch(["latin", "original", "app"]), namesReach: "fetched" });
    const s = (await restart()).loadSettings();
    expect(m.namesListOf(s)).toEqual(["latin", "original", "app"]);
    expect(m.namesReachOf(s)).toBe("fetched");
    expect(s.ui.nameScript).toBe("original");
  });

  it("the old row follows the list", async () => {
    const m = await restart();
    m.saveSettings({ names: ["app", "latin", "original"] });
    const s = (await restart()).loadSettings();
    expect(s.ui.nameScript).toBe("app");
    expect(s.ui.nameScriptSeen).toBe("app");
    expect(m.namesListOf(s)).toEqual(["app", "latin", "original"]);
    m.saveSettings({ names: ["x", "latin"] as never });
    expect((await restart()).loadSettings().names).toEqual(["latin", "original", "app"]);
    m.saveSettings({ names: null } as never);
    const reset = (await restart()).loadSettings();
    expect(reset.names).toEqual(["original", "app", "latin"]);
    expect(reset.ui.nameScript).toBe("original");
    expect(m.namesListOf(reset)).toEqual(["original", "app", "latin"]);
  });

  it("never touched follows the old row", async () => {
    const m = await restart();
    expect(m.namesListOf({})).toEqual(["original", "app", "latin"]);
    expect(m.namesListOf({ ui: { nameScript: "original" } })).toEqual(["original", "app", "latin"]);
    expect(m.namesListOf({ ui: { nameScript: "app" } })).toEqual(["app", "original", "latin"]);
    expect(m.namesReachOf({})).toBe("generated");
    writeFileSync(join(root, "data", "settings.v2.json"), JSON.stringify({ version: 2, ui: { nameScript: "app" } }));
    const s = (await restart()).loadSettings();
    expect(m.namesListOf(s)).toEqual(["app", "original", "latin"]);
    expect(m.namesReachOf(s)).toBe("generated");
  });

  it("Names on other pages: an unpicked Library only reads as Generated, a picked one stays", async () => {
    writeFileSync(join(root, "data", "settings.v2.json"), JSON.stringify({ version: 2, namesReach: "library" }));
    let m = await restart();
    expect(m.namesReachOf(m.loadSettings())).toBe("generated");
    m.saveSettings({ playFrom: "auto" });
    expect((await restart()).loadSettings().namesReach).toBe("generated");
    m = await restart();
    m.saveSettings({ namesReach: "library" });
    m = await restart();
    expect(m.namesReachOf(m.loadSettings())).toBe("library");
    m.saveSettings({ playFrom: "order" });
    expect((await restart()).loadSettings().namesReach).toBe("library");
    for (const picked of ["generated", "fetched"] as const) {
      writeFileSync(join(root, "data", "settings.v2.json"), JSON.stringify({ version: 2, namesReach: picked }));
      expect((await restart()).loadSettings().namesReach).toBe(picked);
    }
  });

  it("an older build's change wins", async () => {
    const m = await restart();
    expect(m.namesListOf({ names: ["latin", "original", "app"], ui: { nameScript: "app", nameScriptSeen: "original" } }))
      .toEqual(["app", "original", "latin"]);
    expect(m.namesListOf({ names: ["latin", "original", "app"], ui: { nameScript: "original", nameScriptSeen: "original" } }))
      .toEqual(["latin", "original", "app"]);
  });

  it("garbage reads as the default", async () => {
    const m = await restart();
    expect(m.namesListOf({ names: ["x", "app"] } as unknown as Partial<SettingsV2>)).toEqual(["app", "original", "latin"]);
    expect(m.namesListOf({ names: ["app", "app", "latin"] })).toEqual(["app", "latin", "original"]);
    expect(m.namesListOf({ names: "app" } as unknown as Partial<SettingsV2>)).toEqual(["original", "app", "latin"]);
    expect(m.namesListOf({ ui: "x" } as unknown as Partial<SettingsV2>)).toEqual(["original", "app", "latin"]);
    expect(m.namesReachOf({ namesReach: 3 } as unknown as Partial<SettingsV2>)).toBe("generated");
    expect(fromSaved({ namesReach: 3 } as unknown as Partial<SettingsV2>).namesReach).toBe("generated");
  });

  describe("plays", () => {
    it("history, scrobblers and likes survive a restart", async () => {
      (await restart()).saveSettings({ history: false, scrobblers: { lastfm: false, listenbrainz: true }, sendLikes: false,
                                       scrobblerLikes: { listenbrainz: false } });
      expect(playSettingsOf((await restart()).loadSettings()))
        .toEqual({ history: false, scrobblers: { lastfm: false, listenbrainz: true }, sendLikes: false,
                   scrobblerLikes: { listenbrainz: false } });
    });

    it("likes go to YouTube with plays off", () => {
      expect(playSettingsOf({ sendPlayback: false }).sendLikes).toBe(true);
      expect(playSettingsOf({ sendPlayback: true, sendLikes: false }).sendLikes).toBe(false);
    });

    it("never touched reads History on", async () => {
      expect(playSettingsOf({})).toEqual({ history: true, scrobblers: {}, sendLikes: true, scrobblerLikes: {} });
      writeFileSync(join(root, "data", "settings.v2.json"), JSON.stringify({ version: 2, playFrom: "auto" }));
      const s = (await restart()).loadSettings();
      expect(s.history).toBe(true);
      expect(s.scrobblers).toEqual({});
    });

    it("garbage reads as the defaults", () => {
      for (const scrobblers of ["on", [true], null, 3])
        expect(playSettingsOf({ history: "no", scrobblers, sendLikes: "no", scrobblerLikes: scrobblers } as unknown as Partial<SettingsV2>))
          .toEqual({ history: true, scrobblers: {}, sendLikes: true, scrobblerLikes: {} });
      const mixed = { history: 0, scrobblers: { lastfm: false, lb: "off", x: 1 }, scrobblerLikes: { lb: false, x: 0 } } as unknown as Partial<SettingsV2>;
      expect(playSettingsOf(mixed)).toEqual({ history: true, scrobblers: { lastfm: false }, sendLikes: true, scrobblerLikes: { lb: false } });
      expect(fromSaved(mixed)).toMatchObject({ history: true, scrobblers: { lastfm: false }, scrobblerLikes: { lb: false } });
    });
  });
});

describe("the legacy switch", () => {
  let root: string;
  const file = () => join(root, "data", "settings.v2.json");
  const saved = (): Record<string, unknown> => JSON.parse(readFileSync(file(), "utf8"));
  const write = (s: Record<string, unknown>) => writeFileSync(file(), JSON.stringify({ version: 2, ...s }));
  async function start() {
    vi.resetModules();
    const { setEnv } = await import("./env");
    setEnv({ dataDir: join(root, "data"), musicDir: join(root, "music"), ytdlpPath: "", osPrefersDark: true, appVersion: "test" });
    const legacy = await import("./legacy-login");
    return { ...legacy, settings: await import("./settings"), gc: await import("./guest-cookies") };
  }
  beforeEach(() => {
    root = tempDir("melo-legacy-");
    mkdirSync(join(root, "data"), { recursive: true });
    mkdirSync(join(root, "music"), { recursive: true });
  });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });

  it("a user who allowed a browser keeps the old rows", async () => {
    write({ cookieSource: "guest", browserAccess: { firefox: false } });
    expect((await start()).decideLegacyLogin()).toBe("used");
    expect(saved().legacyLogin).toBe("used");
  });

  it("a user on a browser identity keeps them", async () => {
    write({ cookieSource: "browser", browser: "chrome", browserAccess: {} });
    expect((await start()).decideLegacyLogin()).toBe("used");
    write({ cookieSource: "guest", streamCookieSource: "browser", browser: "chrome", browserAccess: {} });
    expect((await start()).decideLegacyLogin()).toBe("used");
  });

  it("a guest jar with a sign-in cookie counts as used", async () => {
    write({ cookieSource: "guest", cookieProfile: "Default", browserAccess: {} });
    const in1y = Math.floor(Date.now() / 1000) + 365 * 86400;
    (await start()).gc.mergeGuestCookies("Work", [
      { domain: ".youtube.com", path: "/", secure: true, expiry: in1y, name: "SAPISID", value: "x" }]);
    expect((await start()).decideLegacyLogin()).toBe("used");
  });

  it("an expired sign-in cookie alone is not used", async () => {
    write({ cookieSource: "guest", browserAccess: {} });
    mkdirSync(join(root, "data", "guest-cookies"), { recursive: true });
    writeFileSync(join(root, "data", "guest-cookies", "Work.json"), JSON.stringify([
      { domain: ".youtube.com", path: "/", secure: true, expiry: Math.floor(Date.now() / 1000) - 60, name: "SAPISID", value: "x" }]));
    expect((await start()).decideLegacyLogin()).toBe("off");
  });

  it("a fresh install gets the switch, off", async () => {
    const s = await start();
    s.gc.mergeGuestCookies("Default", [{ domain: ".youtube.com", path: "/", secure: true,
      expiry: Math.floor(Date.now() / 1000) + 86400, name: "VISITOR_INFO1_LIVE", value: "guest" }]);
    expect(s.decideLegacyLogin()).toBe("off");
    expect(saved().legacyLogin).toBe("off");
    expect((await start()).settings.loadSettings().legacyLogin).toBe("off");
  });

  it("the decision is made once", async () => {
    write({ cookieSource: "browser", browser: "chrome" });
    expect((await start()).decideLegacyLogin()).toBe("used");
    write({ ...saved(), cookieSource: "guest", browserAccess: {} });
    const s = await start();
    expect(s.decideLegacyLogin()).toBeNull();
    expect(s.settings.loadSettings().legacyLogin).toBe("used");
  });

  it("an invalid value is decided again", async () => {
    write({ cookieSource: "guest", browserAccess: {}, legacyLogin: "maybe" });
    const s = await start();
    expect(s.settings.loadSettings().legacyLogin).toBeUndefined();
    expect(s.decideLegacyLogin()).toBe("off");
    expect(saved().legacyLogin).toBe("off");
  });

  it("an older build's file keeps the key", async () => {
    write({ cookieSource: "guest", legacyLogin: "on" });
    (await start()).settings.saveSettings({ crossfadeSeconds: 3 });
    expect(saved()).toMatchObject({ legacyLogin: "on", crossfadeSeconds: 3 });
  });

  it("legacyLogin survives a restart", async () => {
    (await start()).settings.saveSettings({ legacyLogin: "on" });
    expect((await start()).settings.loadSettings().legacyLogin).toBe("on");
  });
});

describe("Discord plugin settings", () => {
  let root: string;
  beforeEach(() => {
    root = tempDir("melo-discord-");
    setEnv({ dataDir: root, musicDir: join(root, "music"), ytdlpPath: "", osPrefersDark: true, appVersion: "test" });
  });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });
  const store = (body: string) => {
    mkdirSync(join(root, "plugin-data", "discord-presence"), { recursive: true });
    writeFileSync(join(root, "plugin-data", "discord-presence", "storage.json"), body);
  };
  const withPlugin = (values: Record<string, unknown>, ui: Record<string, unknown> = {}) =>
    fromSaved({ ui, plugins: { enabled: { "discord-presence": true }, settings: { "discord-presence": values } } } as any);

  it("carry the app ID, the button and the paused choice into ui", () => {
    expect(withPlugin({ clientId: " 12345678901234567 ", showButton: false, hideWhenPaused: false }).ui)
      .toEqual({ discordAppId: "12345678901234567", discordLinkButton: false, discordWhilePaused: "show" });
  });
  it("write nothing for the plugin's defaults", () => {
    expect(withPlugin({ clientId: "", showButton: true, hideWhenPaused: true }).ui).toEqual({});
  });
  it("leave rows the user has set alone", () => {
    expect(withPlugin({ clientId: "12345678901234567", hideWhenPaused: false }, { discordWhilePaused: "hide" }).ui)
      .toEqual({ discordWhilePaused: "hide" });
  });
  it("take the app ID from the plugin's storage when its setting is blank", () => {
    store(JSON.stringify({ clientId: " 76543210987654321 " }));
    expect(withPlugin({ clientId: "" }).ui).toEqual({ discordAppId: "76543210987654321" });
    expect(withPlugin({ clientId: "12345678901234567" }).ui).toEqual({ discordAppId: "12345678901234567" });
    expect(fromSaved({ ui: {} } as any).ui).toEqual({ discordAppId: "76543210987654321" });
    expect(fromSaved({ ui: { discordAppId: "" } } as any).ui).toEqual({ discordAppId: "" });
  });
  it("read past a storage file that is not JSON", () => {
    store("{");
    expect(withPlugin({ showButton: false }).ui).toEqual({ discordLinkButton: false });
  });
  it("take a ui that is not an object as empty", () => {
    for (const ui of ["x", ["a"], null, 3])
      expect(fromSaved({ ui, plugins: { enabled: {}, settings: { "discord-presence": { showButton: false } } } } as any).ui, String(ui))
        .toEqual({ discordLinkButton: false });
  });
  it("do not turn the built-in on", () => {
    expect(withPlugin({ clientId: "12345678901234567" }).discordStatus).toBe(false);
  });
});
