// melo sidecar entry: JSON-RPC 2.0 over stdio (NDJSON). stdout=protocol, stderr=logs.

// The modules console.log freely and stdout is the protocol channel.
// Route ALL console output to stderr.
console.log = console.info = console.warn = console.debug = console.error =
  (...a: unknown[]) => process.stderr.write(a.map(String).join(" ") + "\n");

import { method, run, log, notify, onRequest } from "./rpc";
import { initPlugins, listPlugins } from "./plugins/manager";
import { pluginSettings, setPluginSetting } from "./plugins/settings-store";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { setEnv, type SidecarEnv } from "./env";
import { registerHandlers } from "./handlers";
import { initLibrary, backfillLargeArt } from "./library";
import { loadSettings, saveSettings } from "./settings";
import { readBrowserStorage, readBrowserStorageAll } from "./browser-storage";
import { migrateProfiles } from "./guest-cookies";
import { ensureYtdlp, maybeUpdateYtdlp, downloadYtdlp, startYtdlpUpdates } from "./ytdlp";
import { reapOrphans, sweepStale } from "./ytdlp-proc";
import { warmStreamSession } from "./streams";
import { warmPoTokenSession, warmReleasedPoTokenSession } from "./potoken";
import { queueAhead } from "./tokens-ahead";
import { setUpFetch, undiciVersion } from "./proxy";
import { startClientVersionRefresh } from "./client-version";

const SIDECAR_VERSION = "0.5.0";

let initialized = false;

if (setUpFetch()) console.error("[proxy] HTTP(S)_PROXY carries melo's requests");
console.error(`[proxy] undici ${undiciVersion() || "none"}`);

method("initialize", (params: SidecarEnv & { ytdlpSeedPath?: string; pluginBoxPath?: string }) => {
  if (initialized) return { sidecarVersion: SIDECAR_VERSION, capabilities: [] };
  setEnv(params);
  // what an earlier sidecar left when it was killed: yt-dlp runs still going,
  // and temporary folders, cookie dumps among them
  const reaped = reapOrphans(params.ytdlpPath), swept = sweepStale();
  if (reaped || swept) log(`[init] ended ${reaped} leftover yt-dlp runs, removed ${swept} leftover folders`);

  // profile names from before names were checked: renamed once, and the
  // setting follows its profile
  const was = loadSettings().cookieProfile;
  const { moved, profile } = migrateProfiles(was);
  if (profile !== was) saveSettings({ cookieProfile: profile });
  if (moved.size) log(`[init] renamed profiles: ${[...moved].map(([a, b]) => `${a} -> ${b}`).join(", ")}`);

  const settings = loadSettings();
  initLibrary(settings.downloadPath);

  const haveYtdlp = ensureYtdlp(params.ytdlpSeedPath);
  if (haveYtdlp) void maybeUpdateYtdlp();
  // the packages ship without yt-dlp; requests that need it wait for this
  else void downloadYtdlp();
  startYtdlpUpdates();
  startClientVersionRefresh();
  warmStreamSession();   // player fetch + decipher prep before the first click
  warmPoTokenSession();  // ~2s of BotGuard setup, off the first play's path
  onRequest((name, params) => {
    // a play and what it asks for by itself need no warm-up: held tokens, or a mint of its own
    if (name === "yt/getStream" || name === "yt/getNext" || name === "yt/getVideoStream") return;
    if (name === "sponsorblock/warm" && (params as { upcoming?: unknown } | undefined)?.upcoming) return;
    if (name === "potoken/warm" || name === "sponsorblock/warm" || name.startsWith("yt/") || name.startsWith("creator/") || name.startsWith("radio/")) warmReleasedPoTokenSession(name);
  });
  // off the start's path, after the warm-ups
  setTimeout(() => { void backfillLargeArt(); }, 20000).unref();

  registerHandlers();
  method("potoken/warm", () => ({}));
  method("potoken/ahead", (p: { ids?: unknown; current?: unknown }) => { queueAhead(p?.ids, p?.current); return {}; });

  // plugins: scan the plugin dir + spawn enabled ones (host bundle sits beside
  // this bundle). onChanged pushes the fresh list to Qt.
  const bundleDir = dirname(fileURLToPath(import.meta.url));
  initPlugins({
    pluginsDir: join(params.dataDir, "plugins"),
    pluginDataRoot: join(params.dataDir, "plugin-data"),
    hostPath: join(bundleDir, "melo-plugin-host.mjs"),
    // Linux and Windows run every plugin process inside melo-plugin-box; macOS has no box yet
    box: process.platform === "linux" || process.platform === "win32" ? (params.pluginBoxPath ?? "") : null,
    enabled: settings.plugins?.enabled ?? {},
    grants: settings.plugins?.grants ?? {},
    onChanged: () => notify("plugins/changed", { plugins: listPlugins() }),
    settingsFor: pluginSettings,
    setSettingFor: setPluginSetting,
    onSettingsChanged: (id) => notify("plugins/settingsChanged", { id }),
    saveGrants: (grants) => {
      const s = loadSettings();
      saveSettings({ plugins: { ...(s.plugins ?? { enabled: {} }), grants } });
    },
    // the browser melo's settings name, resolved the way the cookie read is
    readBrowserStorage: async (origin, key) => {
      const browser = loadSettings().browser;
      return browser ? readBrowserStorage(browser, origin, key) : null;
    },
    readBrowserStorageAll: async (origin, key) => {
      const browser = loadSettings().browser;
      return browser ? readBrowserStorageAll(browser, origin, key) : [];
    },
  });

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
