// The files a new plugin starts as, by path: create-melo-plugin writes them, and melo's Create plugin… writes the same.
// No file system here; the caller writes. With a definition, source.json carries the roles it has blocks for, and
// main.js holds only the roles it leaves to code.
import { createHash } from "node:crypto";

export const ROLES = ["catalogue", "stream", "recommender", "matcher", "identifier", "scrobbler", "library"];
// the roles Create plugin… offers, by the words it gives
export const ASKED = ["catalogue", "stream", "suggestions", "stations", "matcher", "scrobbler"];
export const UIS = ["none", "window", "fill", "slot"];
export const LOGINS = ["none", "password", "token"];

// a word the caller may give for a role: the role, and the calls it stubs
const WORDS = {
  catalogue: ["catalogue", ["search"]], search: ["catalogue", ["search"]],
  stream: ["stream", ["resolveStream"]],
  recommender: ["recommender", ["related", "station"]],
  suggestions: ["recommender", ["related"]], stations: ["recommender", ["station"]], home: ["recommender", ["home"]],
  matcher: ["matcher", ["match"]], match: ["matcher", ["match"]],
  identifier: ["identifier", ["identify"]], identify: ["identifier", ["identify"]],
  scrobbler: ["scrobbler", ["played", "playedMany", "liked"]],
  library: ["library", ["list"]],
};

const STUBS = {
  search: `    // { tracks: [{ id, title, channel, duration, thumbnail }], continuation }; continuation null after the last page;
    // filters: the chosen search filters the manifest's source.search.filters declares, { key: value }
    search: async (query, { continuation, filters }) => ({ tracks: [], continuation: null }),`,
  resolveStream: `    // { url } of the track's audio
    resolveStream: async (trackId, { for: purpose }) => { throw new Error(\`no stream for \${trackId}\`) },`,
  related: `    // { songs, continuation }; continuation "" after the last page
    related: async (song, { continuation }) => ({ songs: [], continuation: "" }),`,
  station: `    station: async (seed, { continuation }) => ({ songs: [], continuation: "" }),`,
  home: `    // { shelves: [{ id, title, items }], continuation }; items are song rows or albums
    home: async ({ continuation }) => ({ shelves: [], continuation: "" }),`,
  match: `    // a song row with confidence, { candidates: [row, …] }, or null
    match: async (song, { picture }) => null,`,
  identify: `    // { isrc, mbid, acoustid, title, artists, album, year, duration, names, byCopy }, any of them, or null
    identify: async (song) => null,`,
  played: `    // {} when taken; { retryAfter: seconds }, { signedOut: true } or { rejected: true } otherwise
    played: async ({ song, at, seconds, account }) => ({}),`,
  playedMany: `    // each play as played takes it, all with one account; { rejected: [i, …] } drops those, { retry: true } sends each alone
    playedMany: async (plays) => ({}),`,
  liked: `    // on: true for a like, false when it is removed
    liked: async ({ song, on, account }) => ({}),`,
  list: `    // { tracks, continuation, total }: every song the user holds; continuation null after the last page
    list: async ({ continuation }) => ({ tracks: [], continuation: null }),`,
};
const CALLS = Object.keys(STUBS);

/** The id a name suggests: lowercase letters, digits and dashes. */
export function idFromName(name) {
  return String(name ?? "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64).replace(/-+$/, "");
}

const canonical = (v) => Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
  : v && typeof v === "object" ? `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`
  : JSON.stringify(v ?? null);

/**
 * A new plugin's id: its name's slug, then hex of a SHA-256 over its manifest, definition, author and creation time;
 * 6 hex characters, more while `taken(id)`. A name with no a–z or 0–9 gives the hash alone.
 */
export function newId(options, { taken = () => false, at = Date.now() } = {}) {
  const o = normalize({ ...options, id: "x" });
  const { id: _, ...m } = manifest(o);
  const hex = createHash("sha256").update(canonical({ manifest: m, definition: o.definition, author: o.author, created: at })).digest("hex");
  // room for 16 hex characters within 64
  const slug = idFromName(options?.name).slice(0, 47).replace(/-+$/, "");
  for (let n = 6; n <= hex.length; n++) {
    const id = (slug ? `${slug}-` : "") + hex.slice(0, n);
    if (id.length > 64) break;
    if (!taken(id)) return id;
  }
  throw new Error("No free id.");
}

/** Why `id` cannot name a new plugin, or "". `taken`: the ids melo has. */
export function idProblem(id, taken = []) {
  const s = String(id ?? "");
  if (!s) return "Enter an ID.";
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(s)) return "Use a–z, 0–9, - and _.";
  if (s.length > 64) return "Use 64 characters or fewer.";
  if (taken.includes(s)) return `${s} is taken.`;
  return "";
}

/** Why `text` cannot be Server's default address, or "". */
export function addressProblem(text) {
  const s = String(text ?? "").trim();
  if (!s) return "";
  let u = null;
  try { u = /\s/.test(s) ? null : new URL(s); } catch { u = null; }
  return u && (u.protocol === "http:" || u.protocol === "https:") && u.hostname && !u.username && !u.password
    ? "" : `${s} is not an http(s) address.`;
}

// the definition block each role's calls come from; a role without its block is stubbed in main.js
// a station walks related, so a related block covers it
const BLOCKS = { search: "search", resolveStream: "stream", related: "related", station: "related", match: "match", played: "played",
                 playedMany: "playedMany", liked: "liked" };
const BLOCK_ROLES = [["search", "catalogue"], ["stream", "stream"], ["related", "recommender"], ["match", "matcher"], ["played", "scrobbler"]];
// the melo that first runs definitions: raise it with a format change
export const DEFINITION_MIN_MELO = "0.6.0-preview";

/** Every placeholder a definition's strings name. */
function placeholders(def) {
  const out = new Set();
  const walk = (v) => {
    if (typeof v === "string") for (const m of v.replace(/\{\{|\}\}/g, "").matchAll(/\{([^{}]+)\}/g)) out.add(m[1].trim());
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(def);
  return out;
}

/** The hosts a definition's written-out addresses reach. */
export function definitionHosts(def) {
  const out = new Set();
  const walk = (v, key) => {
    if (typeof v === "string" && (key === "url" || key === "path" || key === "base")) {
      const m = /^https?:\/\/([^/?#:{]+)/i.exec(v);
      if (m) out.add(m[1].toLowerCase());
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(def, "");
  return [...out];
}

const SECRET_KEY = /pass|secret|token|key/i;
const labelOf = (key) => key === "apiKey" ? "API key" : key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());

/** The options as a flat, checked set: roles in melo's order, the calls to stub, the UI and the sign-in rows. */
export function normalize(o) {
  const def = o.definition && typeof o.definition === "object" && !Array.isArray(o.definition) ? o.definition : null;
  const given = Array.isArray(o.roles) ? o.roles : String(o.roles ?? "").split(/[\s,]+/);
  // without roles, a definition's blocks name them
  const words = (given.filter(Boolean).length || !def ? given : BLOCK_ROLES.filter(([b]) => def[b]).map(([, r]) => r)).filter(Boolean);
  const roles = new Set(), calls = new Set();
  for (const w of words) {
    const hit = WORDS[w];
    if (!hit) throw new Error(`unknown role: ${w}`);
    roles.add(hit[0]);
    for (const c of hit[1]) if (!def || !(BLOCKS[c] && def[BLOCKS[c]])) calls.add(c);
  }
  const ui = o.ui || "none";
  if (!UIS.includes(ui)) throw new Error(`unknown UI: ${ui}`);
  if (!roles.size && ui === "none") throw new Error("a plugin needs a role or a UI");
  if (roles.has("library") && !roles.has("stream")) throw new Error('"library" needs "stream"');
  const named = def ? placeholders(def) : new Set();
  const server = o.server === "yes" || o.server === true || named.has("server") || named.has("base") && /\{server\}/.test(def?.base ?? "");
  const login = o.login || (def ? "none" : server ? "password" : "none");
  if (!LOGINS.includes(login)) throw new Error(`unknown sign-in: ${login}`);
  const id = String(o.id ?? "");
  const why = idProblem(id);
  if (why) throw new Error(`id: ${why}`);
  const network = [...new Set([...(Array.isArray(o.network) ? o.network : String(o.network ?? "").split(/[\s,]+/)).filter(Boolean),
                                ...(def ? definitionHosts(def) : [])])];
  const keys = [...named].filter((n) => n.startsWith("setting.")).map((n) => n.slice(8)).filter((k) => k !== "server");
  const address = server ? String(o.address ?? "").trim() : "";
  const local = server && (o.local === "yes" || o.local === true);
  const bad = addressProblem(address);
  if (bad) throw new Error(`address: ${bad}`);
  // a browser sign-in reads its site, and only it
  const browserStorage = def?.auth?.type === "browser" && typeof def.auth.site === "string" ? [def.auth.site] : [];
  // a www. site is the page the user signs in on: its host joins the network list, as browserStorage needs
  if (browserStorage[0]?.startsWith("www.") && !network.includes(browserStorage[0])) network.push(browserStorage[0]);
  const timeouts = timeoutsOf(o.timeouts);
  return { name: String(o.name ?? id), id, author: o.author || "you", roles: ROLES.filter((r) => roles.has(r)),
           calls: CALLS.filter((c) => calls.has(c)), ui, server, local, login, network, address, definition: def, keys, browserStorage, timeouts };
}

// source.timeouts: whole milliseconds from 1000 to 60000 by call; melo's manifest check names the calls
function timeoutsOf(t) {
  if (t === undefined || t === null) return {};
  if (typeof t !== "object" || Array.isArray(t)) throw new Error("timeouts: { call: milliseconds }");
  const out = {};
  for (const [call, ms] of Object.entries(t)) {
    if (!Number.isInteger(ms) || ms < 1000 || ms > 60000) throw new Error(`timeouts.${call}: milliseconds from 1000 to 60000`);
    out[call] = ms;
  }
  return out;
}

/** main.js for a definition plugin that hands roles to code: the definition's handlers, each replaceable. */
export function definitionMain(name) {
  return `// ${name}: source.json's handlers; replace one to write it in code
export default function activate(melo) {
  melo.registerSource({
    ...melo.definition.handlers(),
  })
}
`;
}

function mainJs(o) {
  const lines = o.calls.map((c) => STUBS[c]);
  if (o.definition) return `// ${o.name}: source.json's handlers, and the roles it leaves to code
export default function activate(melo) {
  melo.registerSource({
    ...melo.definition.handlers(),
${lines.join("\n")}
  })
}
`;
  lines.push(`    // signs in or reaches the server; never plays. { ok: true, account }, or throw the text to show
    check: async ({ account }) => ({ ok: true }),`);
  return `// ${o.name}
export default function activate(melo) {
  melo.registerSource({
    id: ${JSON.stringify(o.id)},
    name: ${JSON.stringify(o.name)},
${lines.join("\n")}
  })
}
`;
}

function settingsRows(o) {
  const rows = [];
  if (o.server) rows.push({ key: "server", type: "text", label: "Server", placeholder: "https://music.example.com",
                            ...(o.address ? { default: o.address } : {}), connect: true });
  if (o.login === "password") rows.push({ key: "user", type: "text", label: "User", connect: true },
                                        { key: "password", type: "secret", label: "Password", connect: true });
  if (o.login === "token") rows.push({ key: "token", type: "secret", label: "Token", connect: true });
  for (const key of o.keys ?? []) {
    if (rows.some((r) => r.key === key)) continue;
    rows.push({ key, type: SECRET_KEY.test(key) ? "secret" : "text", label: labelOf(key), connect: true });
  }
  return rows;
}

function manifest(o) {
  const source = o.roles.length > 0, ui = o.ui !== "none";
  const code = source && (!o.definition || o.calls.length > 0);
  const m = {
    id: o.id, name: o.name, version: "0.1.0", apiVersion: 3, author: o.author, description: "",
    ...(o.definition ? { minMelo: DEFINITION_MIN_MELO } : {}),
    // a now-playing request hears the player's track changes
    capabilities: [...(source ? ["source"] : []), ...(o.definition?.playing ? ["events"] : []), ...(ui ? ["ui"] : [])],
    entry: { ...(o.definition ? { definition: "source.json" } : {}), ...(code ? { sidecar: "main.js" } : {}),
             ...(ui ? { qml: "ui/Entry.qml" } : {}) },
    ...(source ? { source: { roles: o.roles, ...(Object.keys(o.timeouts ?? {}).length ? { timeouts: o.timeouts } : {}) } } : {}),
    ...(o.local ? { sources: { mayBeLocal: true } } : {}),
    permissions: { network: o.network,
                   ...(o.browserStorage?.length ? { browserStorage: o.browserStorage } : {}),
                   ...(o.roles.includes("scrobbler") ? { scrobbling: true } : {}),
                   ...(o.server ? { server: "server" } : {}) },
    settings: settingsRows(o),
  };
  if (o.ui === "window") m.ui = { windows: [{ id: "main", qml: "ui/Window.qml", width: 400, height: 300, primary: true }] };
  if (o.ui === "fill") m.ui = { fills: [{ id: "fill", name: o.name, shader: "ui/fill.frag.qsb" }] };
  if (o.ui === "slot") m.ui = { slots: { visualizer: "ui/Slot.qml" } };
  return m;
}

const CONTRACT = `// Every role melo calls, as melo calls it.
import { test } from "node:test"
import assert from "node:assert/strict"
import { checkPlugin } from "../melo-kit/melo-kit.mjs"

test("melo takes every answer", async () => {
  assert.deepEqual(await checkPlugin(new URL("../plugin", import.meta.url).pathname), [])
})
`;
const LOADS = `// The manifest, as melo reads it.
import { test } from "node:test"
import assert from "node:assert/strict"
import { loadPlugin } from "../melo-kit/melo-kit.mjs"

test("melo loads it", () => {
  assert.ok(loadPlugin(new URL("../plugin", import.meta.url).pathname))
})
`;

// a fill's shader: melo's uniform block, painting the entry's colour; baked to ui/fill.frag.qsb with qsb
const FILL = `#version 440
layout(location = 0) in vec2 qt_TexCoord0;
layout(location = 0) out vec4 fragColor;
layout(binding = 1) uniform sampler2D mask;
layout(std140, binding = 0) uniform buf {
    mat4  qt_Matrix;
    float qt_Opacity;
    vec4  colourA;
    vec4  pal0, pal1, pal2, pal3, pal4, pal5;
    vec4  geo0;
    vec4  geo1;
    vec4  par;
    float time;
    float palN;
};
void main() {
    vec2 uv = qt_TexCoord0;
    float cover = geo1.z > 0.5 ? texture(mask, uv).a : 1.0;
    fragColor = vec4(colourA.rgb, 1.0) * cover * qt_Opacity;
}
`;
const BAKE = 'qsb --glsl "300es,120,150" --hlsl 50 --msl 12 -o plugin/ui/fill.frag.qsb plugin/ui/fill.frag';

// melo's test kit, written into melo-kit/ beside plugin/; outside test/, where node --test would run its files
export const KIT_FILES = ["melo-kit.mjs", "melo-plugin-host.mjs", "melo-plugin-definition.mjs", "melo-plugin-markup.mjs"];

/**
 * Every file of the new plugin's folder, by path relative to it. The plugin itself is `plugin/`. `options.kit`: the
 * test kit's files by name (KIT_FILES), as the caller read them.
 */
export function scaffold(options) {
  const o = normalize(options);
  const f = {};
  f["plugin/manifest.json"] = JSON.stringify(manifest(o), null, 2) + "\n";
  if (o.definition) f["plugin/source.json"] = JSON.stringify(o.definition, null, 2) + "\n";
  if (o.roles.length && (!o.definition || o.calls.length)) f["plugin/main.js"] = mainJs(o);
  if (o.ui !== "none") {
    f["plugin/ui/Entry.qml"] = "import QtQuick\nItem {}\n";
    if (o.ui === "window") f["plugin/ui/Window.qml"] = "import QtQuick\nItem {}\n";
    if (o.ui === "slot") f["plugin/ui/Slot.qml"] = "import QtQuick\nItem {}\n";
    if (o.ui === "fill") f["plugin/ui/fill.frag"] = FILL;
  }
  f["test/contract.test.js"] = o.roles.length ? CONTRACT : LOADS;
  for (const name of KIT_FILES) if (typeof options?.kit?.[name] === "string") f[`melo-kit/${name}`] = options.kit[name];
  f["package.json"] = JSON.stringify({
    name: o.id, version: "0.1.0", private: true, type: "module",
    scripts: { test: "node --test", pack: "node melo-kit/melo-kit.mjs pack plugin",
               dev: "node -e \"console.log(require('path').resolve('plugin'))\"",
               ...(o.ui === "fill" ? { bake: BAKE } : {}) },
  }, null, 2) + "\n";
  f["README.md"] = `# ${o.name}

\`\`\`
${o.ui === "fill" ? "npm run bake\n" : ""}npm test
npm run pack
\`\`\`

Run it in melo: **Settings → Plugins → Load folder…**, then pick the folder \`npm run dev\` prints.
`;
  f[".gitignore"] = "*.meloplugin\n";
  return f;
}
