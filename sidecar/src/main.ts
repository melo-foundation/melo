console.log = console.info = console.warn = console.debug = console.error =
  (...a: unknown[]) => process.stderr.write(a.map(String).join(" ") + "\n");

import { method, run, log, notify, onRequest } from "./rpc";
import { initPlugins, listPlugins, releaseHeldPlugins } from "./plugins/manager";
import { clearStaging } from "./plugins/install";
import { builtinSources } from "./sources/builtins";
import { pluginSettings, profileSettings, setPluginSetting, clearPluginSetting, offerSecrets } from "./plugins/settings-store";
import { connectKeyring, keyringState, onKeyringSettled } from "./plugins/secrets";
import { hasSecret } from "./plugins/ui-manifest";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { setEnv, type SidecarEnv } from "./env";
import { registerHandlers, pluginSettingsMoved } from "./handlers";
import { initLibrary, backfillLargeArt, backfillVideoQuality } from "./library";
import { loadSettings, proxySettingsOf, saveSettings } from "./settings";
import { readBrowserStorage, readBrowserStorageAll } from "./browser-storage";
import { browserCookieValue } from "./plugins/browser-signin";
import { migrateProfiles } from "./guest-cookies";
import { ensureYtdlp, maybeUpdateYtdlp, downloadYtdlp, startYtdlpUpdates } from "./ytdlp";
import { reapOrphans, sweepStale } from "./ytdlp-proc";
import { sweepTimeshift } from "./timeshift";
import { sweepHeld } from "./stream-relay";
import { sweepSignInDirs, windowsStarts } from "./signin/profile-dir";
import { decideLegacyLogin } from "./legacy-login";
import { warmStreamSession } from "./streams";
import { warmPoTokenSession, warmReleasedPoTokenSession } from "./potoken";
import { queueAhead } from "./tokens-ahead";
import { applyPlan, describePlan, planFor, setUpFetch, undiciVersion } from "./proxy";
import { startClientVersionRefresh } from "./client-version";
import { SIDECAR_VERSION } from "./version";


let initialized = false;

setUpFetch();
console.error(`[proxy] undici ${undiciVersion() || "none"}`);

method("initialize", (params: SidecarEnv & { ytdlpSeedPath?: string; pluginBoxPath?: string; processStarts?: unknown }) => {
  if (initialized) return { sidecarVersion: SIDECAR_VERSION, capabilities: [] };
  setEnv(params);
  const proxy = proxySettingsOf(loadSettings()), plan = planFor(proxy.proxy, proxy.proxyUrl);
  applyPlan(plan);
  log(`[proxy] ${describePlan(plan)}`);
  const starts = process.platform === "win32" ? windowsStarts(params.processStarts) : undefined;
  const reaped = reapOrphans(params.ytdlpPath), swept = sweepStale() + sweepSignInDirs(undefined, undefined, undefined, undefined, starts)
    + sweepTimeshift() + sweepHeld();
  if (reaped || swept) log(`[init] ended ${reaped} leftover yt-dlp runs, removed ${swept} leftover folders`);

  const was = loadSettings().cookieProfile;
  const { moved, profile } = migrateProfiles(was);
  if (profile !== was) saveSettings({ cookieProfile: profile });
  if (moved.size) log(`[init] renamed profiles: ${[...moved].map(([a, b]) => `${a} -> ${b}`).join(", ")}`);

  const legacy = decideLegacyLogin();
  if (legacy) log(`[init] legacy login: ${legacy}`);

  const settings = loadSettings();
  initLibrary(settings.downloadPath);

  const haveYtdlp = ensureYtdlp(params.ytdlpSeedPath);
  if (haveYtdlp) void maybeUpdateYtdlp();
  else void downloadYtdlp();
  startYtdlpUpdates();
  startClientVersionRefresh();
  warmStreamSession();
  warmPoTokenSession();
  onRequest((name, params) => {
    if (name === "yt/getStream" || name === "yt/getNext" || name === "yt/getVideoStream") return;
    if (name === "sponsorblock/warm" && (params as { upcoming?: unknown } | undefined)?.upcoming) return;
    if (name === "potoken/warm" || name === "sponsorblock/warm" || name.startsWith("yt/") || name.startsWith("creator/") || name.startsWith("radio/")) warmReleasedPoTokenSession(name);
  });
  setTimeout(() => { void backfillLargeArt().then(() => backfillVideoQuality()); }, 20000).unref();

  registerHandlers();
  method("potoken/warm", () => ({}));
  method("potoken/ahead", (p: { ids?: unknown; current?: unknown }) => { queueAhead(p?.ids, p?.current); return {}; });

  const bundleDir = dirname(fileURLToPath(import.meta.url));
  connectKeyring((m, p) => notify(m, p));
  onKeyringSettled(() => releaseHeldPlugins());
  let scanned = false;
  const askForSecrets = () => { if (scanned) offerSecrets(listPlugins()); };
  initPlugins({
    pluginsDir: join(params.dataDir, "plugins"),
    builtins: builtinSources(params.dataDir, params.appVersion),
    devFolders: settings.plugins?.devFolders ?? [],
    saveDevFolders: (devFolders) => {
      const s = loadSettings();
      saveSettings({ plugins: { ...(s.plugins ?? { enabled: {} }), devFolders } });
    },
    appVersion: params.appVersion,
    bundledDir: join(bundleDir, "plugins"),
    pluginDataRoot: join(params.dataDir, "plugin-data"),
    hostPath: join(bundleDir, "melo-plugin-host.mjs"),
    box: process.platform === "linux" || process.platform === "win32" ? (params.pluginBoxPath ?? "") : null,
    enabled: settings.plugins?.enabled ?? {},
    grants: settings.plugins?.grants ?? {},
    onChanged: () => { notify("plugins/changed", { plugins: listPlugins() }); askForSecrets(); },
    settingsFor: (id, schema) => pluginSettings(id, schema),
    profileSettingsFor: profileSettings,
    setSettingFor: setPluginSetting,
    clearSettingFor: clearPluginSetting,
    onSettingsChanged: (id) => { notify("plugins/settingsChanged", { id }); pluginSettingsMoved(id); },
    onPictureServers: (servers) => notify("plugins/pictureServers", { servers }),
    onApprove: (id, url) => notify("plugins/approve", { id, url }),
    secretsPending: (rows) => keyringState() === "waiting" && hasSecret(rows),
    saveGrants: (grants) => {
      const s = loadSettings();
      saveSettings({ plugins: { ...(s.plugins ?? { enabled: {} }), grants } });
    },
    instances: settings.plugins?.instances ?? {},
    retired: settings.plugins?.retired ?? {},
    saveInstances: (instances, retired) => {
      const s = loadSettings();
      saveSettings({ plugins: { ...(s.plugins ?? { enabled: {} }), instances, retired } });
    },
    sources: settings.plugins?.sources ?? {},
    saveSources: (sources) => {
      const s = loadSettings();
      saveSettings({ plugins: { ...(s.plugins ?? { enabled: {} }), sources } });
    },
    readBrowserStorage: async (origin, key) => {
      const browser = loadSettings().browser;
      return browser ? readBrowserStorage(browser, origin, key) : null;
    },
    readBrowserStorageAll: async (origin, key) => {
      const browser = loadSettings().browser;
      return browser ? readBrowserStorageAll(browser, origin, key) : [];
    },
    readBrowserCookie: async (origin, name) => browserCookieValue(loadSettings().browser, origin, name),
  });

  clearStaging(params.dataDir);
  scanned = true;
  askForSecrets();
  initialized = true;
  log(`[init] sidecar ${SIDECAR_VERSION} ready (dataDir=${params.dataDir}, ytdlp=${haveYtdlp}, ffmpeg=${params.ffmpegPath || "PATH"})`);
  return {
    sidecarVersion: SIDECAR_VERSION,
    capabilities: ["radio", "cookies", "silence"],
    ytdlpAvailable: haveYtdlp,
  };
});

run();
log("[sidecar] started, awaiting initialize");
