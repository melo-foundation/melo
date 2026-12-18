# Writing melo plugins

The plugin API grows for the full Alpha 6 release.

Set `apiVersion` to `3`; manifests with 1, 2 or 3 load. Set `minMelo` to the version [Which melo](#which-melo) gives for each call and field you use.

## Start

1. Open **Settings → Sources → Add source… → Create source…**, fill the steps and press **Create**; see [Create source](#create-source).
2. To go further, write a [`source.json`](#definitions) by hand, or code.

A plugin is a folder holding `manifest.json`:

```
my-plugin/
  manifest.json
  source.json      # a definition
  main.js          # source and events code (ESM)
  ui/              # QML, for a ui plugin
  assets/          # any other files
```

| | Linux | Windows | with `MELO_CONFIG_DIR` |
|---|---|---|---|
| plugin folder | `~/.config/melo/plugins/<id>/` | `%USERPROFILE%\.config\melo\plugins\<id>\` | `$MELO_CONFIG_DIR/plugins/<id>/` |
| data dir | `~/.config/melo/plugin-data/<id>/` | `%USERPROFILE%\.config\melo\plugin-data\<id>\` | `$MELO_CONFIG_DIR/plugin-data/<id>/` |

1. Install a [`.meloplugin` file](#the-meloplugin-file) with **Settings → Plugins → Install plugin…**, **Settings → Sources → Add source… → Install plugin…**, or by opening it with melo. Or copy the folder into the plugin folder; **Settings → Plugins → Open folder** opens it. Or run it from its own folder with [**Load folder…**](#plugins-from-a-folder).
2. Open **Settings → Plugins**; the tab rescans the folder.
3. Turn the plugin on. A plugin with a ⚠ line needs **Enable anyway**.
4. Turn on the row under it for each `intercept` action you allow.

A folder whose `id` is a plugin melo ships does not load; melo's copy does. A `.meloplugin` with that `id` is refused: *melo ships SoundCloud; it updates with melo.* A plugin melo ships has no **Uninstall**; turn it off.

Templates in [melo-foundation/melo](https://github.com/melo-foundation/melo):

| folder | plugin |
|---|---|
| `sidecar/test-fixtures/sample-source/` | a source with events |
| `sidecar/test-fixtures/hello-ui/` | a `ui` plugin |
| `sidecar/test-fixtures/hello-intercept/` | a `ui` plugin that intercepts `play`, with a `swallowPlay` toggle |
| `plugins/vocadb/` | an `identifier` that finds songs by their copy's id, then by name |

## manifest.json

```json
{
  "id": "my-plugin",
  "name": "My Plugin",
  "version": "0.1.0",
  "apiVersion": 3,
  "author": "you",
  "minMelo": "0.6.0-preview",
  "description": "Search and play my service",
  "capabilities": ["source"],
  "entry": { "sidecar": "main.js" },
  "source": { "roles": ["stream", "catalogue"] },
  "sources": { "kind": "service" },
  "settings": [{ "key": "token", "type": "secret", "label": "Token" }],
  "permissions": { "network": ["api.example.com", "*.example-cdn.com"] }
}
```

| field | type | required | values |
|---|---|---|---|
| `id` | string | yes | letters, digits, `_` and `-`, starting with a letter or digit |
| `name` | any | yes | shown in Settings → Plugins |
| `version` | any | yes | shown beside the name; in a `.meloplugin`, SemVer `MAJOR.MINOR.PATCH` with an optional `-pre` |
| `apiVersion` | number | yes | `1`, `2` or `3`; a `ui` block needs `3` |
| `entry` | object | yes | `sidecar`, `qml`, `definition`, or a mix |
| `entry.definition` | string | | a JSON file inside the plugin folder that describes a source; needs `"source"` in `capabilities`. See [Definitions](#definitions) |
| `entry.sidecar` | string | | an ESM file inside the plugin folder that default-exports `activate(melo)` |
| `entry.qml` | string | | a QML file inside the plugin folder; needs a `ui` block. Name it `Entry.qml` |
| `author` | string | in a `.meloplugin` | a name, up to 100 characters |
| `minMelo` | string | | the oldest melo the plugin runs on, e.g. `"0.6.0-preview"`; see [Which melo](#which-melo). An older melo shows *Needs melo 0.6.0-preview or later.* and does not load it |
| `homepage` | string | | an `https://` address |
| `license` | string | | an SPDX id, e.g. `MIT` |
| `icon` | string | | a PNG inside the plugin folder, at most 512 pixels a side |
| `sources` | object | | how **Add source** lists your source; see [The sources block](#the-sources-block) |
| `description` | string | | shown under the name in Settings → Plugins |
| `capabilities` | string[] | | `"source"`, `"events"`, `"ui"`; default none |
| `source` | object | | what your source does; needs `"source"` in `capabilities`; see [The source block](#the-source-block) |
| `ui` | object | | needs `"ui"` in `capabilities`; see [The ui block](#the-ui-block) |
| `commands` | object[] | | see [Commands](#commands) |
| `settings` | object[] | | see [Settings](#settings) |
| `permissions` | object | | see [Permissions](#permissions) |

| capability | gives |
|---|---|
| `source` | `melo.registerSource` |
| `events` | `melo.player.on` |
| `ui` | QML inside melo's process |

`dsp` and `vis` are reserved and refused. Any other field is ignored.

### Which melo

Set `minMelo` to `"0.6.0-preview"` when the plugin uses any of these:

| part | needs 0.6.0-preview |
|---|---|
| manifest | `minMelo`, `homepage`, `license`, `icon`, `sources`, `entry.definition`, the `source` block |
| permissions | `server`, `scrobbling` |
| settings | `secret` and `url` rows; `connect`, `required`, `when` and `perProfile` |
| `melo` | `definition`, `instance`, `setName`, `auth.browserCookie`, `auth.approve`, `settings.get(key, account)`, `settings.set(key, value, account)` |
| `registerSource` | every handler but `search` and `resolveStream`; `download` and `video` |
| `resolveStream` | `for`, `transcode`; answer fields other than `url`, `duration`, `title`, `channel` and `video` |
| rows | every field other than `id`, `title`, `channel`, `duration` and `thumbnail` |

The rest runs on melo 0.5.0 and later. melo 0.5 does not read `minMelo`.

### The source block

`source` sets what your source does; [`sources`](#the-sources-block) sets how **Add source** lists it.

```json
"source": {
  "download": true,
  "video": false,
  "roles": ["stream", "catalogue", "recommender"],
  "quality": {
    "typical": { "codec": "aac", "bitrate": 160 },
    "streams": [{ "codec": "flac", "lossless": true }, { "codec": "mp3", "bitrate": 320 }]
  },
  "timeouts": { "match": 20000 }
}
```

| field | type | default | values |
|---|---|---|---|
| `download` | boolean | `true` | `false`: your tracks get no **Download**, **Add to Library & Download**, **Add to Playlist & Download** or player bar **Download**, and **Download All** leaves them out |
| `video` | boolean | `false` | `true` offers **Download video**; needs `download` |
| `roles` | string[] | `["stream", "catalogue"]` | see [Roles](#roles); non-empty, no repeats |
| `artistsMayBeUploaders` | boolean | `false` | `true` when your rows' `artists` can name the account that uploaded the song, not the performer |
| `keys` | string | `"uploader"` with `artistsMayBeUploaders`, else `"catalogue"` | `"catalogue"`: your ISRCs come from labels; `"uploader"`: your uploaders type them, and melo checks each with Deezer before trusting it |
| `listsQuality` | boolean | `false` | `true` when every track and row you return carries its file's `quality`; hides **Sample rate**, **Bit depth** and **Lossless** on your source's page; a pick made before still applies |
| `quality.typical` | quality | | the quality your source usually streams |
| `quality.streams` | quality[] | | every quality your source can stream |
| `scrobbler.maxAgeDays` | integer | any age | the oldest play your service takes, in days: 1 to 36500 |
| `scrobbler.batch` | integer | 1 | the most plays your service takes in one request: 1 to 1000. Over 1, melo calls `playedMany` |
| `scrobbler.minSeconds` | integer | | the shortest song your service takes, in seconds: 1 to 86400. Last.fm takes 31 |
| `search` | object | | `{ filters }`: the search filters your source applies; see [Search filters](#search-filters). Needs `catalogue` |
| `timeouts` | object | the [Timeouts](#timeouts) limit | a call's timeout in milliseconds, 1000 to 60000, keyed by a call the [Timeouts](#timeouts) table names |

A bad `scrobbler` value is dropped and logged as `[plugins] <id>: source.scrobbler: dropped …`; a `scrobbler` block on a source without the `scrobbler` role is dropped and logged.

A `quality` entry takes `codec` (required), `bitrate`, `sampleRate`, `bitDepth` and `lossless`, with the ranges of the [quality table](#quality). An entry without a `codec` or with a value out of range is dropped and logged as `[plugins] <id>: source.quality: dropped …`. A `quality` that is not an object is logged as `[plugins] <id>: source.quality must be { typical, streams }; dropped`.

### The sources block

`sources` sets how **Add source** lists your source; [`source`](#the-source-block) sets what it does.

```json
"sources": { "kind": "server", "multiInstance": true, "mayBeLocal": true }
```

| field | default | values |
|---|---|---|
| `kind` | `scrobbler` when `scrobbler` is your only role, `server` with a `server` permission, else `service` | the group **Add source** lists your source in: `service`, `server`, `scrobbler`, `folder`, `station` or `feed` |
| `multiInstance` | `false` | `true` lets the user add your source more than once; see [Instances](#instances). Not with `ui` |
| `mayBeLocal` | `false` | `true` when your streams can come from the user's own computer or local network, such as a home server |

### The ui block

```json
"capabilities": ["ui"],
"entry": { "qml": "ui/Entry.qml" },
"ui": {
  "snap": { "distance": 10 },
  "windows": [
    { "id": "main", "qml": "ui/Main.qml", "width": 320, "height": 80, "primary": true },
    { "id": "eq", "qml": "ui/Eq.qml", "width": 320, "height": 116,
      "snapTo": "main", "initial": "hidden", "shade": { "height": 14 } }
  ],
  "buttons": [{ "id": "group", "bar": "player", "command": "toggleGroup",
                "icon": "ui/group.png", "label": "My windows" }],
  "fills": [{ "id": "wave", "name": "Wave", "shader": "fills/wave.frag.qsb" }],
  "slots": { "visualizer": "ui/Vis.qml" }
}
```

A `ui` block declares at least one of `windows`, `buttons`, `fills` and `slots`. Every number in it is a whole pixel count; window sizes, minimums and steps run from 1 to 16384. Every path is inside the plugin folder and exists.

| `ui.windows[]` field | values |
|---|---|
| `id` | slug, unique in the plugin; the key in `MeloUi.window` |
| `qml` | the window's QML file |
| `width`, `height` | initial size |
| `primary` | `true` on exactly one window |
| `snapTo` | the id of the window this one docks to; no cycles |
| `initial` | `"shown"` (default) or `"hidden"` |
| `backing` | `"none"` (default), `"menu"` or `"window"`: melo draws its menu or window face, with the theme's opacity, border, radius and blur, under your root. Keep your root's background transparent |
| `shade` | `{ "height": n }`: the height `toggleShade()` collapses to |
| `resize` | `{ "axes": "v" \| "h" \| "vh", "stepH", "stepW", "minHeight", "minWidth" }`; see [Resizable windows](#resizable-windows) |

| `ui.snap` field | values |
|---|---|
| `distance` | pixels between two edges that snap; default 10, `0` turns snapping off |

| `ui.buttons[]` field | values |
|---|---|
| `id` | slug, unique in the plugin |
| `bar` | `"player"` or `"title"` |
| `command` | one of your own `commands` |
| `icon` | an image file |
| `label` | the tooltip, and the button's name where the user hides it |

A `title` button shows once the plugin is on; the user hides it on your plugin's page. The user places a `player` button with the player bar's menu › **Edit appearance** › **Layout**.

| `ui.fills[]` field | values |
|---|---|
| `id` | slug, unique in the plugin; the picker names the fill `<pluginId>.<id>` |
| `name` | the picker's label |
| `shader` | a `.qsb` file; see [Fills](#fills) |
| `colours` | `0`, `1`, `2` or `3`; default `1` |
| `base` | `true` when the shader paints the entry's colour (`colourA`); default: `colours` ≥ 1 |
| `palette` | `true` when the shader reads `pal0`…`pal5` and `palN`; default: `colours` ≥ 2 |
| `shaped` | `true` when the shader reads the glyph coverage; the picker previews it on letters |

| `ui.slots` key | the QML file for that place |
|---|---|
| `playerBar`, `titleBar`, `searchBar`, `tabBar`, `queuePanel`, `home`, `library`, `search`, `visualizer`, `background`, `eq` | see [Slots](#slots) |

## Permissions

```json
"permissions": {
  "network": ["api.example.com", "*.example.com"],
  "server": "server",
  "rawNetwork": false,
  "intercept": ["play"],
  "browserStorage": ["example.com"],
  "scrobbling": true
}
```

| key | value | grant |
|---|---|---|
| `network` | host names `fetch` may reach | none |
| `server` | the `key` of a `text` setting that holds the user's server URL | the URL the user types |
| `rawNetwork` | `true` | turning the plugin on |
| `intercept` | actions from the [catalog](#intercepts) | a row per action the user turns on |
| `browserStorage` | sites whose browser storage the plugin reads | turning the plugin on |
| `scrobbling` | `true`, for a `scrobbler` | turning the plugin on, and [**Scrobbling**](#scrobbling) on the plugin's page |

Any other key loads with the warning `manifest.json: unknown permission "<key>" — ignored, and grants nothing`. Any value other than `true` for `rawNetwork` or `scrobbling` grants nothing.

### `network`

- An entry is a host name (`api.example.com`), `*.` and a host name, or an IPv4 or IPv6 address.
- `*.example.com` covers `example.com` and every subdomain.
- A listed host reaches public addresses only: a host that resolves to a loopback, private, link-local or reserved address fails, `localhost` and `192.168.1.20` included.
- Reach a machine on the user's network with `server`.

### `server`

```json
"settings": [{ "key": "server", "type": "text", "label": "Server", "placeholder": "https://music.example.com" }],
"permissions": { "server": "server" }
```

- Name a `text` setting. A `secret` or `url` row, or no row, is a manifest error.
- The row's `default` (an `http(s)://` URL) fills its box on **Add source**'s Connect step and is stored when the user presses Next. It is never the row's value before that.
- `fetch`, `resolveStream` URLs and track images may use the host and port of the URL the user typed (`http://` or `https://`), private addresses included.
- Only that host and port: another port, or another name for the same machine, falls under `network`.
- A cloud metadata address (`169.254.169.254`, `fd00:ec2::254` and the like) is never reached.
- `melo.settings.set` and `MeloUi.settings.set` on the row are ignored.
- Turning on a plugin whose `server` is new or names another row empties that row.
- A changed URL closes the plugin's open connections to the old host.

### `rawNetwork`

- Gives `node:net`, `tls`, `dgram`, `http`, `https`, `http2`, `dns` and `WebSocket`.
- The `network` list does not apply to those sockets.
- Linux: TCP and UDP to any host; no Unix sockets.
- Windows: any internet host; no loopback, local network or named pipes.

### `browserStorage`

- A site is a host of a `network` entry (wildcard removed), or that host's registrable domain.
- A public suffix (`net`, `co.uk`, `github.io`) is a manifest error.
- These sites and their subdomains are refused: `google.com`, `accounts.google.com`, `myaccount.google.com`, `googleapis.com`, `gmail.com`, `youtube.com`, `youtu.be`, `microsoft.com`, `login.microsoftonline.com`, `live.com`, `login.live.com`, `account.microsoft.com`, `outlook.com`, `apple.com`, `appleid.apple.com`, `icloud.com`.
- Turning the plugin on asks the user to allow reading the browser named in melo's account setting, then grants every listed site.
- Read it with [`melo.auth.browserStorage`](#meloauth).

### `scrobbling`

- Declare `"scrobbling": true` on a plugin with the `scrobbler` role. On any other plugin it grants nothing.
- The user turns it on and off with **Scrobbling** on the plugin's page: its row in **Settings → Sources**, or its ⚙ in **Settings → Plugins**.
- Without the grant, melo calls none of the `scrobbler` handlers.

### Warnings

A plugin with any of these lines on its row needs **Enable anyway**:

| line | when |
|---|---|
| *Runs with melo's full authority: its own code inside melo, your files, and the network. Nothing sandboxes this grant.* | `"ui"` in `capabilities` |
| *Network access is not limited to the sites it lists.* | `rawNetwork` |
| *Reads your browser's cookies and storage for \<sites\>.* | `browserStorage` |
| *Handles \<action\> instead of melo.* | each `intercept` action |
| *Sees what you play.* | the `recommender`, `matcher`, `identifier` or `scrobbler` role, or `"events"` in `capabilities` |
| `manifest.json: unknown permission "<key>" — ignored, and grants nothing` | an unknown `permissions` key |
| `<file>: imports low-level network module (node:<mod>) — the network allowlist can't be enforced` | a `.js`, `.mjs` or `.cjs` file imports `net`, `tls`, `dgram`, `http`, `http2` or `https`, without `rawNetwork` |
| `<file>: uses eval/new Function/process.binding/process.getBuiltinModule — code can't be statically reviewed` | `eval(`, `new Function(`, `process.binding`, `process.dlopen` or `process.getBuiltinModule` in a script |
| `<file>: uses Qt.createQmlObject or loads QML from a file path — code can't be statically reviewed` | `Qt.createQmlObject(` or `Qt.createComponent("file:…")` in a `.qml` file |
| *Its folder or permissions changed since you turned it on.* | see below |

Files are scanned six folders deep.

A plugin loads turned off, with the last line, when its folder's path or `server` changed since the user turned it on, or when it added `"ui"` in `capabilities`, its first `recommender`, `matcher`, `identifier` or `scrobbler` role or `"events"` capability, a `network` host, `rawNetwork`, an `intercept` action, a `browserStorage` site or `scrobbling`. Turn it on again. A plugin that only drops one of these stays on.

A grant change restarts a running plugin.

### Enabling without Settings

Write the plugin's keys into `<config>/settings.v2.json` while melo is closed; `<config>` is `~/.config/melo`, or `$MELO_CONFIG_DIR`:

```json
"plugins": {
  "enabled": { "my-plugin": true },
  "grants": { "my-plugin": { "intercept": ["play"], "scrobbling": true } }
}
```

| key | value |
|---|---|
| `plugins.enabled.<id>` | `true`: the plugin starts at launch with `ui`, `rawNetwork` and `browserStorage` granted |
| `plugins.grants.<id>.intercept` | the `intercept` actions to grant |
| `plugins.grants.<id>.scrobbling` | `true` to grant `scrobbling` |
| `plugins.grants.<id>.ui`, `.rawNetwork`, `.browserStorage`, `.storageSeen`, `.consent`, `.consented`, `.server`, `.source` | written by melo |
| `plugins.settings.<id>.<key>` | a setting's value; a `secret` is in the system keyring |

A grant the manifest does not declare is dropped. A plugin folder added while melo runs loads turned off.

## Definitions

A source can be a JSON file instead of code. Set `entry.definition` to it; melo reads it and registers the source.

```json
"capabilities": ["source"],
"entry": { "definition": "source.json" },
"minMelo": "0.6.0-preview"
```

Worked examples in [melo-foundation/melo](https://github.com/melo-foundation/melo):

| folder | source |
|---|---|
| `sidecar/test-fixtures/definitions/internet-archive/plugin/` | the Internet Archive's Great 78 Project: no sign-in, page numbers, a stream picked from an item's files |
| `sidecar/test-fixtures/definitions/navidrome/plugin/` | a Subsonic server: the `subsonic` sign-in, offsets, a signed stream, images, check |

### `source.json`

```json
{
  "format": 1,
  "base": "{server}/rest",
  "answer": "json",
  "auth": { "type": "header", "name": "Authorization", "value": "Token {setting.token}" },
  "errors": [ … ],
  "pictures": { "path": "{base}/getCoverArt" },
  "search": { "request": { … }, "rows": { … }, "pages": { … } },
  "related": { "request": { … }, "rows": { … }, "pages": { … } },
  "stream": { … },
  "match": { "query": "{song.artist} {song.title}" },
  "played": { "request": { … } },
  "playedMany": { "request": { … } },
  "liked": { "request": { … } },
  "playing": { "request": { … } },
  "check": { "request": { … }, "account": "{setting.user}", "server": "type" },
  "requests": { "lyrics": { "request": { … } } }
}
```

| field | value |
|---|---|
| `format` | `1` |
| `base` | an address template; `{base}` in other templates |
| `answer` | how answers are read: `json` (default), `html` or `xml`; a request's own `answer` overrides it |
| `auth` | see [Sign-in](#sign-in) |
| `errors` | see [Errors](#errors) |
| `pictures` | `{ path }`: the image address melo signs; see [Images](#images) |
| `search`, `related` | a request, rows and pages |
| `stream`, `match`, `played`, `playedMany`, `liked`, `playing`, `check` | one block per call |
| `requests` | named requests for `main.js`; see [Definitions and code](#definitions-and-code) |

Each role needs its block: `catalogue` → `search`, `stream` → `stream`, `scrobbler` → `played`, `recommender` → `related`, `matcher` → `match` and `search`. `library` and `identifier` need `entry.sidecar`. A block with no role is not called. A `playing` block needs `"events"` in `capabilities`.

A fault stops the plugin from loading. Settings → Plugins shows it with its place: *source.json: search.request.url: unknown placeholder {qeury}*. An unknown field, a missing block, a `playing` block without `"events"`, a host outside `permissions.network` and a path that cannot be read are faults; see [Errors and what to do](#errors-and-what-to-do).

### Placeholders

| placeholder | value | in |
|---|---|---|
| `{server}` | the `permissions.server` row, without a trailing `/` | every template |
| `{base}` | `base`, filled | every template but `base` |
| `{setting.<key>}` | a settings row; a `perProfile` row for the scrobble's account | every template |
| `{query}` | the search words | `search` |
| `{filter.<key>}` | the chosen value of a filter `source.search.filters` declares; empty when none is chosen | `search` |
| `{page}`, `{offset}`, `{limit}`, `{cursor}` | see [Pages](#pages) | `search`, `related` |
| `{id}` | the track id | `stream` |
| `{pick.<path>}` | a field of the entry `stream.pick` chose | `stream` |
| `{row.<path>}` | a field of the row being read | `rows` |
| `{song.title}`, `{song.artist}`, `{song.artists}`, `{song.album}`, `{song.duration}`, `{song.isrc}`, `{song.mbid}` | the song melo passes | `related`, `match`, `played`, `playedMany`, `liked` |
| `{play.at}`, `{play.atSeconds}`, `{play.seconds}` | the play's time in ms and in s, and the seconds heard | `played`, `playedMany` |
| `{liked.on}` | `true` or `false` | `liked` |
| `{copy.id}` | the song's id on this source | `related` |
| `{token}` | the token the sign-in request answered | `auth.send.value` |

- In an address, each value is percent-encoded; a leading `{server}` or `{base}` is not.
- In a JSON body, a string that is one placeholder keeps the value's type: `"{play.atSeconds}"` writes a number. A field whose only placeholder has no value is left out.
- `{song.artists}` in text is the names joined with `, `.
- `{{` and `}}` write `{` and `}`.
- A `{setting.<key>}` secret the keyring has not read fails the call: *the keyring has not answered yet. Unlock it, then try again.* An empty row marked `required` fails with *no Label set.* and **Set up** opens it.

### Requests

```json
"request": {
  "method": "GET",
  "url": "{base}/search3",
  "query": { "query": "{query}", "songCount": "{limit}", "fl[]": ["identifier", "title"] },
  "headers": { "Accept": "application/json" },
  "answer": "json"
}
```

| field | value | default |
|---|---|---|
| `method` | `GET`, `POST`, `PUT`, `DELETE` | `GET` |
| `url` | `http://` or `https://` with the host written out, or starting with `{server}` or `{base}` | required |
| `query` | name → template, or a list of templates to send the name once each; an empty value is left out | |
| `headers` | name → template | |
| `body` | JSON with templates in its strings, or `{ "form": { name: template } }`; not with `GET` | |
| `answer` | `json`, `html` or `xml` | the definition's `answer` |

- A written-out host must be in `permissions.network`; `{server}` needs `permissions.server`.
- An answer over 8 MB fails the call.

### Paths

A path reads the answer. `a | b` reads the first alternative that has a value; an empty string or list has none.

JSON:

| path | reads |
|---|---|
| `a.b` | a field |
| `a.list[]` | each entry |
| `a.list[0]` | one entry, from 0 |
| `a.list[format=VBR MP3]` | the entries whose `format` is `VBR MP3` |
| `[].id` | a field of each entry of an answer that is a list |

HTML, by CSS selector:

| path | reads |
|---|---|
| `a.title` | the text of each match, spaces collapsed |
| `a.title@href` | an attribute of each match |
| `@data-id` | an attribute of the row itself |
| `.` | the row's own text |
| `> span` | a child of the row |

XML, by XPath steps: names as the document writes them (`media:content`), `/`, `//`, `*`, `.`, `..`, `@name`, `@*`, `text()`, `node()`, `[n]` from 1, and `[path='value']`. Arithmetic, `and`, `or` and functions are faults.

In a `stream` block with a `pick`, a path starting `pick.` reads the picked entry.

### Rows

```json
"rows": {
  "each": "subsonic-response.searchResult3.song[]",
  "id": "id",
  "title": "title",
  "artists": "artists[].name | artist",
  "album": "album",
  "duration": { "path": "duration", "unit": "s" },
  "thumbnail": "{base}/getCoverArt?id={row.coverArt}&size=600",
  "isrc": "isrc[0]",
  "mbid": "musicBrainzId"
}
```

| field | value |
|---|---|
| `each` | the path to the rows; a missing list reads as no rows |
| `id`, `title` | required |
| `artists` | every value the path reads; one value is a one-entry list |
| `channel` | default: `artists` joined with `, `; read on `search` rows |
| `album`, `isrc`, `mbid` | the first value |
| `duration` | `{ "path", "unit" }`: `s` (default), `ms` or `ticks` (100 ns); a number, a number as text, or `m:ss` / `h:mm:ss` |
| `thumbnail`, `pageUrl` | an address; a relative one is read against the answer's address |

A field is a path, a template (it holds a placeholder), or `{ "path", "unit", "map", "number" }`:

| key | value |
|---|---|
| `map` | answer value → value melo gets: `{ "Flac": "flac", "VBR MP3": "mp3" }`; a value not listed is left out |
| `number` | `true`: a number sent as text, `"239"`, reads as 239 |

A template whose `{row.…}` or `{pick.…}` reads nothing is left out. A row without `id` or `title` is dropped; melo's [Song rows](#song-rows) checks apply after.

### Pages

```json
"pages": { "type": "offset", "limit": 50 }
```

| `type` | fields | next page |
|---|---|---|
| `none` | `limit` | none |
| `offset` | `limit`, `total` | `{offset}` grows by `limit` |
| `page` | `limit`, `first` (`0` or `1`, default `0`), `total` | `{page}` grows by 1 |
| `cursor` | `limit`, `next` | `{cursor}` is the value at `next`; empty on the first page |
| `link` | `limit`, `next` | the address at `next`, requested as is |

- `limit`: 1 to 100, default 50; `{limit}` in every type.
- `offset` and `page` stop on a page with fewer rows than `limit`, or when `total` (a path) is reached.
- `cursor` and `link` stop when `next` reads nothing.

### Stream

An address with no request:

```json
"stream": { "url": "{base}/stream?id={id}&format=raw", "signed": true, "check": "range" }
```

A request, then a pick from its answer:

```json
"stream": {
  "request": { "url": "https://archive.org/metadata/{id}" },
  "pick": "files[format=Flac][0] | files[format=VBR MP3][0]",
  "smallest": "files[format=VBR MP3][0]",
  "url": "https://archive.org/download/{id}/{pick.name}",
  "duration": { "path": "pick.length", "unit": "s" },
  "quality": { "codec": { "path": "pick.format", "map": { "Flac": "flac", "VBR MP3": "mp3" } },
               "bitrate": { "path": "pick.bitrate", "number": true } }
}
```

An address the answer holds whole: a field of the pick, or of the search row the song came from.

```json
"stream": { "request": { "url": "https://de1.api.radio-browser.info/json/stations/byuuid/{id}" }, "pick": "[0]", "url": "{pick.url_resolved}" }
```

```json
"stream": { "url": "{row.url}" }
```

| field | value |
|---|---|
| `url` | the stream's address template; required. `{pick.<path>}` or `{row.<path>}` alone: the address as the answer writes it |
| `request` | the request whose answer `pick` and the paths read |
| `pick` | the entry to play; reading nothing fails with *the server has no such song* |
| `smallest` | the pick when melo asks `for: "listen"` or `"picture"` (a video) |
| `signed` | `true`: the sign-in's query pairs go in the address. Needs `query`, `subsonic`, or `login` sent as `query` |
| `check` | `range`: byte 0 is asked for first; a JSON or XML answer is read by the [error rules](#errors), a 404 is *no such song* |
| `duration`, `title`, `artist`, `ext`, `mime`, `pageUrl` | fields |
| `quality` | `codec`, `bitrate`, `sampleRate`, `bitDepth`, `channels`, each a field |
| `live` | `true`: every row and stream is a station; see [Live streams](#live-streams) |

- An address read whole from the answer plays from any public host, or from the server. A local or private address off the server fails with *resolveStream returned a local or private address: \<host\>*.
- `signed` and `check` apply to such an address only on a host in `permissions.network` (a `*.site` entry covers the site's hosts) or on the server. Signed on any other host, it fails with *\<host\> is not in this plugin's manifest network allowlist*; `check` is skipped there.
- An address written out keeps its host in `permissions.network`.
- `{row.<path>}` needs `search` or `related`; it takes no `request`. melo keeps the newest 2000 addresses its searches found, by id, in the plugin's storage; a song not among them fails with *search for this song again to play it*.

### Sign-in

| `type` | fields | sends |
|---|---|---|
| `none` | | nothing |
| `query` | `name`, `value` | a query pair on every request |
| `header` | `name`, `value` | a header on every request |
| `basic` | `user`, `password` | `Authorization: Basic …` |
| `login` | `request`, `token` (a path), `send`: `{ "type": "query" \| "header", "name", "value" }` with `{token}` | the sign-in request once, then its token |
| `subsonic` (the builder's **Salted token**) | `user`, `password`, `apiKey` | `apiKey` when one is typed, else `u`, `t` = md5(password + salt) and `s`, a fresh salt each request; plus `v`, `c` and `f` |
| `browser` | `site`, `key`, `kind` (`cookie` or `storage`), `send`: `{ "type": "cookie" }` or `{ "type": "header", "name", "prefix" }` | the value the user's browser holds for `site` under `key`: `Cookie: <key>=<value>`, or the header with `prefix` before it |

```json
"auth": { "type": "login",
          "request": { "method": "POST", "url": "{server}/api/login", "body": { "user": "{setting.user}", "password": "{setting.password}" } },
          "token": "auth.token",
          "send": { "type": "header", "name": "Authorization", "value": "Bearer {token}" } }
```

```json
"auth": { "type": "browser", "site": "example.com", "key": "access_token", "kind": "storage",
          "send": { "type": "header", "name": "Authorization", "prefix": "Bearer " } }
```

- A refused sign-in is not sent again until a setting changes. The call fails with the server's message, and **Set up** opens the secret row it used.
- `login`: one sign-in at a time; a 401 signs in again once. The token is kept in the plugin's storage with a hash of the server and the values sent, and goes only to the sign-in request's server.
- `browser`: `site` must be in `permissions.browserStorage`. `cookie` reads the cookie named `key` of `site` and its subdomains; `storage` reads `key` from `https://<site>`'s localStorage or sessionStorage. The value is read from the browser on every request (a Chromium-family cookie at most 60 s old, kept in memory), never stored, and goes only to `site` and its subdomains.
- `browser` with nothing to read fails with *\<name\>: not signed in to \<site\> in your browser.*; the next request reads again.
- Each secret, the token, the Subsonic token and a browser value are replaced by `…` in every message, as written and percent-encoded.

### Errors

```json
"errors": [
  { "when": { "path": "subsonic-response.status", "is": "failed" },
    "message": "subsonic-response.error.message",
    "signedOut": { "path": "subsonic-response.error.code", "in": [40, 41, 44] },
    "missing": { "path": "subsonic-response.error.code", "in": [70] } },
  { "when": { "status": [401, 403] }, "signedOut": true },
  { "when": { "status": [429] }, "retryAfter": { "header": "Retry-After" } }
]
```

| `when` | matches |
|---|---|
| `status` | one of these HTTP statuses |
| `path` | the path has a value; with `"is"`, that value; with `"missing": true`, none |
| `header` | the header is there; with `"is"`, that value; with `"missing": true`, absent |

`status` combines with `path` or `header`; `path` and `header` do not combine.

| outcome | value | a search or stream | a scrobble |
|---|---|---|---|
| none | | fails with `message` | throws; melo retries |
| `message` | a path | | |
| `signedOut` | `true` or `{ "path", "in" }` | fails; no sign-in is sent again | `{ signedOut: true }` |
| `missing` | `true` or `{ "path", "in" }` | fails with *the server has no such song* | throws |
| `rejected` | `true` or `{ "path", "in" }` | fails | `{ rejected: true }` |
| `retryAfter` | `{ "header" }` or `{ "path" }`: seconds or a date | fails | `{ retryAfter }` |

- The rules are read in order; the first match decides. A block's own `errors` are read after the shared ones.
- With no match, a status outside 200–299 fails with *<name>: the server answered 500*, and an answer that does not read as its `answer` type fails with *the answer is not JSON*.

### Scrobbles

```json
"played": {
  "request": { "method": "POST", "url": "https://api.listenbrainz.org/1/submit-listens",
               "body": { "listen_type": "single",
                         "payload": [{ "listened_at": "{play.atSeconds}",
                                       "track_metadata": { "artist_name": "{song.artist}", "track_name": "{song.title}" } }] } },
  "errors": [{ "when": { "status": [400] }, "rejected": true }]
},
"playedMany": {
  "request": { "method": "POST", "url": "https://api.listenbrainz.org/1/submit-listens",
               "body": { "listen_type": "import", "payload": { "each": "plays", "as": { "listened_at": "{play.atSeconds}" } } } }
}
```

- `{ "each": "plays", "as": … }` in a `playedMany` body writes `as` once per play. Set the batch size with `source.scrobbler.batch`.
- `liked` takes `{liked.on}`.
- With no rule that matches, a 4xx other than 401, 403, 407, 408, 425 and 429 answers `{ rejected: true }`: the play is dropped and the next one goes. 401 answers `{ signedOut: true }`, 429 `{ retryAfter }`. A refused `playedMany` sends its plays one a call.
- `playing` is sent when a song starts, with `{song.…}` from the track: its title, and its channel as the artist when it lists none. Its answer is not read. The manifest needs `"events"` in `capabilities`; without it the plugin does not load.

### Match

`match` searches with `query` (default `{song.artist} {song.title}`) through the `search` block and judges each row by melo's own rules: Exact on a shared ISRC or MusicBrainz id with agreeing titles, Likely on title, artists and length. A row without a length is no match. melo keeps the best 5.

### Check

`check` runs its request; `account` and `server` are fields that name the account and the server for the source's row. Without `check`, a `catalogue` source is checked with a search for `a`.

A refused sign-in that answers 200 is a rule: `"errors": [{ "when": { "path": "valid", "is": false }, "signedOut": true }]`.

### Images

With `pictures.path` and a `query`, `subsonic` or query-sent `login` sign-in, melo signs an image whose address is that path on that server. Any other address is refused: *not a picture on this server*.

### Definitions and code

Set both `entry.definition` and `entry.sidecar` to write some roles in code. `main.js` registers the source:

```js
export default function activate(melo) {
  const fromDefinition = melo.definition.handlers()
  melo.registerSource({
    ...fromDefinition,
    station: async (seed, { continuation }) => {
      const answer = await melo.definition.request("radio", { id: seed.copy?.id })
      return { songs: [], continuation: "" }
    },
  })
}
```

| member | returns |
|---|---|
| `melo.definition.handlers()` | the handlers the definition builds, one per block, with `id` and `name` |
| `melo.definition.request(name, values)` | `Promise` of the parsed answer of a block's request or a `requests` entry, sent with the sign-in and error rules; `values` fill its placeholders: `{ "query": "x", "song.title": "y" }` |

Without `entry.definition`, both throw *melo: this plugin has no entry.definition*. With `entry.sidecar`, a role's block may be missing; `main.js` supplies the handler.

## The `melo` object

`entry.sidecar` default-exports `activate(melo)`. Register sources and event listeners before `activate` returns or its promise resolves.

```js
export default async function activate(melo) {
  melo.registerSource({
    id: "my-plugin",
    name: "My Plugin",
    search: async (query, { continuation }) => ({ tracks: [], continuation: null }),
    resolveStream: async (trackId, { for: purpose }) => ({ url: "https://cdn.example.com/a.mp3" }),
  })
  melo.player.on("trackChanged", ({ track }) => melo.log("playing", track.title))
  const token = melo.settings.get("token")
  melo.storage.set("seen", Date.now())
}
```

| member | returns | needs |
|---|---|---|
| `registerSource(source)` | — | `"source"` in `capabilities` |
| `player.on(event, handler)` | — | `"events"` in `capabilities` |
| `settings.get(key)` | the value, else its `default`, else `undefined`; a `secret` is `undefined` until the keyring answers, then at least `""` | |
| `settings.get(key, account)` | a `perProfile` row's value for that account, else its `default`; a `secret` as above | |
| `settings.all()` | a copy of every value, `{ key: value }`, `perProfile` rows left out | |
| `settings.set(key, value)` | `Promise<void>` | |
| `settings.set(key, value, account)` | `Promise<void>`; writes a `perProfile` row for that account | |
| `settings.on("changed", (key, value, account) => {})` | —; `account` is set for a `perProfile` row | |
| `storage.get(key)` | the stored value | |
| `storage.set(key, value)` | — | |
| `auth.browserStorage(origin, key)` | `Promise<string \| null>` | `browserStorage` |
| `auth.browserStorageAll(origin, key)` | `Promise<string[]>` | `browserStorage` |
| `auth.browserCookie(origin, name)` | `Promise<string \| null>` | `browserStorage` |
| `auth.approve(url)` | `Promise<void>`; see [`melo.auth`](#meloauth) | a `network` host |
| `instance` | `{ id, name }`; see [Instances](#instances) | |
| `setName(name)` | —; a `multiInstance` copy's name before the ` · `, up to 100 characters: `Libre.fm · anna`. See [Instances](#instances) | |
| `log(...args)` | — | |
| `definition.handlers()`, `definition.request(name, values)` | see [Definitions and code](#definitions-and-code) | `entry.definition` |

Without the capability, `registerSource` and `player.on` throw `melo: registerSource needs "source" in capabilities` and `melo: player.on needs "events" in capabilities`.

### `registerSource`

| field | value |
|---|---|
| `id` | the source id; tracks route to it |
| `name` | the search chip's label; default `id` |
| `download` | overrides `source.download` |
| `video` | overrides `source.video` |
| `search`, `resolveStream`, `related`, `station`, `home`, `match`, `identify`, `played`, `playedMany`, `liked`, `playing`, `check`, `list`, `playlists`, `playlist`, `browse`, `libraries`, `artist`, `album`, `signUrl` | handlers; see [Calls melo makes](#calls-melo-makes) |

- A source id belongs to the first plugin that registers it; `youtube` is melo's. A taken id logs `[plugins] <id>: source id "<sourceId>" is taken; not registered`.
- Every source the plugin registers takes the manifest's `roles`.
- With `roles` declared, a `stream` source without `resolveStream` throws `melo: a stream source needs resolveStream`, a `catalogue` source without `search` throws `melo: a catalogue source needs search`, a `scrobbler` source without `played` throws `melo: a scrobbler source needs played`, and a `library` source without `list` throws `melo: a library source needs list`.
- Without `roles`, the same messages are logged and the source registers.

### `melo.settings`

- In `activate()` the values are the stored ones.
- A change in Settings reaches a running plugin.
- `on("changed")` runs once per key whose value changed.
- `set` on a key the manifest does not declare, on an `action` row, on the `server` row, or with a value its row does not take, changes nothing. A `perProfile` row set without `account`, or from your QML, changes nothing.
- On a melo without it, `melo.settings` is `undefined`, and `melo.settings.all` likewise:

```js
const region = melo.settings ? melo.settings.get("region") : "AUTO"
```

### `melo.storage`

JSON values in `storage.json` in the data dir (mode 600 outside Windows). `set` writes the whole file before it returns and throws when the write fails.

### `melo.auth`

```js
const token = await melo.auth.browserStorage("https://soundcloud.com", "oauth_token")
const all = await melo.auth.browserStorageAll("https://soundcloud.com", "oauth_token")
await melo.auth.approve("https://www.last.fm/api/auth/?api_key=…&token=…")
```

- `browserStorage` gives the newest value the user's browser holds for that origin's localStorage or sessionStorage under `key`, or `null`.
- `browserStorageAll` gives every distinct value across tabs, windows and both stores.
- `browserCookie` gives the cookie `name` the browser holds for the origin's host and its subdomains, the host's own first, or `null`. From Chrome, Chromium, Brave or Edge it is at most 60 s old. The log records `[plugin:<id>] browser cookie <site>: hit` or `miss`.
- Both read a copy of the browser's files, from the browser melo's account setting names.
- A private window, a missing or unreadable store, or a browser whose **Read … cookies** is off in **Settings → Personalization** gives `null` or `[]`.
- An origin outside the granted sites rejects with `melo: browser storage for <site> is not granted`; one that is not a URL rejects with `melo: <origin> is not an origin`.
- Values never reach a log. The log records each read as `[plugin:<id>] browser storage <site>: hit`, `miss` or `<n> value(s)`.
- Sign in through the site's API (a token in a `secret` setting) where it has one.
- `approve` opens an `https` page on one of your `network` hosts, or on your `server` host and port (`http` too when the user typed `http://`), in the user's browser, while your [`check`](#check) runs from **Add source**; the step shows *Waiting for <name>…*. It resolves once melo has asked the browser to open it. Any other address rejects with `melo: auth.approve takes an https:// address` or `melo: <host> is not one of this plugin's network hosts`. Raise `timeouts.check` to give the user time to approve.

### `fetch`

- `fetch` reaches `network` hosts and the `server` host and port, over `http` or `https`, every redirect included.
- At most 20 redirects. `Authorization`, `Cookie` and `Proxy-Authorization` are dropped on a redirect to another origin.
- `redirect: "manual"` returns the 3xx answer; `redirect: "error"` rejects on one.

### Node builtins

`assert`, `async_hooks`, `buffer`, `console`, `constants`, `crypto`, `diagnostics_channel`, `domain`, `events`, `fs`, `os`, `path`, `perf_hooks`, `process`, `punycode`, `querystring`, `readline`, `stream`, `string_decoder`, `sys`, `timers`, `tty`, `url`, `util`, `zlib`, and their subpaths. `rawNetwork` adds `net`, `tls`, `dgram`, `http`, `https`, `http2`, `dns` and `dns/promises`.

- `os.setPriority` throws.
- `process.kill` reaches the plugin's own process only.
- The environment holds `LANG`, `LC_ALL`, `LC_CTYPE`, `LC_MESSAGES` and `TZ`; on Windows also `SystemRoot`, `OPENSSL_CONF`, `OPENSSL_MODULES` and `OPENSSL_ENGINES`.

### Logging

`melo.log`, `console.*` and stderr go to melo's log, each line prefixed `[plugin:<id>]`.

## Calls melo makes

| call | role | returns |
|---|---|---|
| `search(query, { continuation, filters })` | `catalogue` | `{ tracks, continuation }` |
| `resolveStream(trackId, { for, transcode })` | `stream` | a [stream](#resolvestream) |
| `related(song, { continuation })` | `recommender` | `{ songs, continuation }` |
| `station(seed, { continuation })` | `recommender` | `{ songs, continuation }` |
| `home({ continuation })` | `recommender` or `library` | `{ shelves, continuation }`; see [`home`](#home) |
| `match(song, { picture })` | `matcher` | a [song row](#song-rows) with `confidence`, `{ candidates }`, or `null` |
| `identify(song)` | `identifier` | see [`identify`](#identify) |
| `played({ song, at, seconds, account })` | `scrobbler` | see [`played`, `playedMany`, `liked`](#played-playedmany-liked) |
| `playedMany(plays)` | `scrobbler` | see [`played`, `playedMany`, `liked`](#played-playedmany-liked) |
| `liked({ song, on, account })` | `scrobbler` | see [`played`, `playedMany`, `liked`](#played-playedmany-liked) |
| `playing({ song, account })` | `scrobbler` | see [`playing`](#playing) |
| `check({ account })` | any | see [`check`](#check) |
| `signUrl(url)` | any | the signed URL; see [Server images](#server-images) |
| `list({ continuation, libraries })` | `library` | `{ tracks, continuation, total }` |
| `playlists({ continuation })` | `library` | `{ playlists, continuation }` |
| `playlist(id, { continuation })` | `library` | `{ tracks, continuation }` |
| `browse({ artist, album, continuation, libraries })` | `library` | `{ artists }`, `{ albums }` or `{ tracks }`, with `continuation` |
| `libraries()` | `library` | `{ libraries }` |
| `artist(id, { continuation })` | `catalogue` or `library` | an [artist page](#artist-and-album) |
| `album(id, { continuation })` | `catalogue` or `library` | `{ title, year, thumbnail, tracks, continuation }` |

A handler may be `async`. A thrown error is the call's failure. Each call's time limit is in [Timeouts](#timeouts).

- `continuation` is `undefined` for the first page, then the value your previous page returned. Return a string of up to 8192 characters for another page, and `null` or `""` after the last.
- `picture` names an image in `artist`'s answer and the definition's `pictures`, and a video in `match`'s `{ picture }` and `resolveStream`'s `for: "picture"`.

- Start a thrown message with your source's name and `: `, as in `Jellyfin: no user set.`; your row on **Settings → Sources** shows it as *No user set.*
- When the user must fill or fix a setting, name its key: `throw Object.assign(new Error("Jellyfin: no user set."), { setting: "user" })`. A failed play and a failed search then show the message with **Set up**, which opens your source's page; **Add source**'s Test step shows it with **Back**, which returns to Connect.

### Roles

```json
"source": { "roles": ["stream", "catalogue", "recommender"] },
"permissions": { "network": ["api.example.com"] }
```

| role | register | melo calls it |
|---|---|---|
| `stream` | `resolveStream` (required) | to play, download or fingerprint your track |
| `catalogue` | `search` (required), `artist`, `album` | for each search, and for the **Versions** search of a song; `artist` and `album` when the user opens your artist or album |
| `recommender` | `related`, `station`, `home` | for Suggestions, stations and Home |
| `matcher` | `match` | to find your copy of a song |
| `identifier` | `identify` | on **Look up** in **Edit song**, on **Scan library**, when a song is added to the Library, and when any song plays, with **Look up songs automatically** on |
| `scrobbler` | `played` (required), `playedMany`, `liked`, `playing` | `played` when a play ends (half the song or 4 minutes heard), `liked` when the user likes or unlikes, `playing` when a song starts |
| `library` | `list` (required), `playlists`, `playlist`, `browse`, `libraries`, `artist`, `album`, `home` | when the user adds your source's songs to the Library, for **Add new songs**, and `home` for Home |

- A `scrobbler` needs [`scrobbling`](#scrobbling) in `permissions`, and the grant.
- A `library` source needs `stream`; without it the manifest fails with `source.roles: "library" needs "stream"`.
- melo calls a handler only for a role the manifest declares. A call for a role not declared, or a handler not registered, fails with `<sourceId> has no <call>`.

### `search`

```js
search: async (query, { continuation, filters }) => {
  const page = await api("/search", { q: query, cursor: continuation, license: filters.license })
  return { tracks: page.items.map(toTrack), continuation: page.next ?? null }
}
```

- melo keeps the first 100 `tracks`, read as [Song rows](#song-rows).
- A source with `catalogue` and no `stream` is searched while **Settings → Sources → Merge** is not **Off**; its rows play as in [Song rows](#song-rows).
- When `search` throws or times out, your source's own search tab shows `<your message>.` above its results, with **Retry**; a timeout or a server that did not answer shows `No answer from <server host>.`. **All** shows nothing.
- A **Versions** search with an empty field asks your `search` by the song's own words, then by each of its other names in turn until one answers, at most 4 searches; one typed is searched as typed. Each counts toward the source's [daily requests](#request-caps).
- `filters` holds the chosen filters your manifest declares, `{ key: value }`, on every page of the search; `{}` when none is chosen. See [Search filters](#search-filters).

### Search filters

```json
"source": {
  "roles": ["stream", "catalogue"],
  "search": {
    "filters": [
      { "key": "uploadDate", "send": { "today": "last_day", "week": "last_week", "month": "last_month", "year": "last_year" } },
      { "key": "type", "values": ["song"] },
      { "key": "license", "label": "License", "options": [
        { "value": "share", "label": "To share" },
        { "value": "commercial", "label": "To use commercially" }
      ] }
    ]
  }
}
```

Declare each filter your source applies itself. melo's own filters take these keys and values:

| `key` | values |
|---|---|
| `sort` | `views` |
| `type` | `song`, `video`, `album`, `artist`, `playlist`, `channel`, `movie` |
| `uploadDate` | `today`, `week`, `month`, `year` |
| `duration` | `short` (under 3 min), `medium` (3 to 20 min), `long` (over 20 min) |

| field | value |
|---|---|
| `key` | one of the keys above, or your own: a letter, then up to 31 letters, digits, `_` or `-` |
| `values` | the values you apply, of melo's own key; default: all of them |
| `send` | value → the text your `search` receives, up to 128 characters; default: the value itself. Without `values`, its keys are the values |
| `label` | your own filter's name in the filter row, up to 40 characters; required with your own key |
| `options` | your own filter's choices, `{ value, label }`, 1 to 50; the row adds **Any**, which sends nothing |

- Your own filters show in the filter row while your source is among the sources searched; at most 8.
- A search sends your source only the filters it declares, as `filters` in [`search`](#search) and as `{filter.<key>}` in a definition's `search.request`.
- melo applies a filter you do not declare to your rows: `duration` by `duration`, `type` `song` and `video` by `video`, and `uploadDate` by `uploaded`. A row without that field is dropped while the filter is chosen.
- When every row of a page lacks `uploaded`, or the filter is one melo cannot apply (`sort`, `type` other than `song` and `video`, another source's own filter), your source is not searched; its tab and **All** show *<name> can't filter by <filter>.* with **Clear filters**.
- A page your filters left empty goes on to the next while it returns a `continuation`, 3 empty pages in a row at most.
- A bad filter is dropped and logged as `[plugins] <id>: source.search.filters: dropped …`.

### `list`, `playlists`, `playlist`

```js
list: async ({ continuation }) => {
  const page = await api("/songs", { offset: Number(continuation) || 0, limit: 500 })
  return { tracks: page.items.map(toTrack), total: page.total, continuation: page.next ?? null }
},
playlists: async ({ continuation }) => ({ playlists: [{ id: "p1", title: "Road trip", thumbnail: "https://…", count: 42 }], continuation: null }),
playlist: async (id, { continuation }) => ({ tracks: (await api(`/playlists/${id}`)).items.map(toTrack), continuation: null }),
```

- Give the `library` role when your source holds the user's own music: a server's songs, an account's saved or liked songs and uploads.
- **Add source** then shows a **Library** step: *All* (the default) or *None*. *All* adds every song `list` returns and every playlist to the Library, and turns on **Add new songs** on your source's page.
- `list` returns every song, a page at a time, in an order that does not change between pages.
- melo keeps the first 500 `tracks` of a page, read as [Song rows](#song-rows).
- `total`: the number of songs, when your service gives it; the source's row shows *1,500 of 50,000* while songs come in.
- Each song comes in as a Library song with your copy, and joins a song the Library already holds when they match.
- **Add new songs** calls `list` every 12 hours and adds the songs it has not listed before. A song the user removed from the Library is not added again.
- A song no longer in `list` stays in the Library, as in [Turned off or removed](#turned-off-or-removed).
- **Add new songs** also reads each playlist again and replaces the melo playlist's songs and name, until the user edits that playlist in melo.
- `playlists` and `playlist` are optional; register both or neither. Each playlist comes in as a melo playlist named `title`, its songs in `playlist`'s order.
- A playlist without an `id` up to 256 characters or a `title` is dropped. Its `thumbnail` follows the [image rule](#song-rows).
- A thrown error ends the run; the songs added before it stay, and the source's page shows the message under **Library**.

### `browse`

```js
browse: async ({ artist, album, continuation }) => {
  const offset = Number(continuation) || 0
  if (album) return { tracks: (await api(`/albums/${album}/songs`)).items.map(toTrack), continuation: null }
  const page = artist ? await api(`/artists/${artist}/albums`, { offset }) : await api("/artists", { offset })
  return { [artist ? "albums" : "artists"]: page.items.map((x) => ({ id: x.id, title: x.name })),
           total: page.total, continuation: page.next ?? null }
},
```

- Register `browse` to show the artist checklist under **Add all songs**, on the Library step and on your source's page.
- With no `artist` or `album`: a page of artists. With `artist`: that artist's albums. With `album`: that album's songs, read as `list`'s.
- An artist or album row needs a string `id` up to 256 characters and a `title`; melo keeps 500 a page.
- With **Add all songs** off, an import reads the chosen albums, every album of the chosen artists, and the albums of the chosen songs, instead of `list`, and brings no playlists. Later runs bring new songs of chosen artists and albums only.

### `artist` and `album`

```js
artist: async (id) => ({
  name: "…", picture: "https://…", banner: "https://…", bio: "…", mbid: "…",
  sections: [
    { title: "Top songs", kind: "songs", items: (await api(`/artists/${id}/top`)).map(toTrack) },
    { title: "Albums", kind: "albums", items: [{ id: "al:3", title: "…", year: 2001, thumbnail: "https://…" }] },
  ],
}),
album: async (id, { continuation }) => ({ title: "…", year: 2001, thumbnail: "https://…",
                                          tracks: (await api(`/albums/${id}`)).songs.map(toTrack), continuation: null }),
```

- Register `artist` to give your artists a page: melo calls it with an `id` your rows gave in [`artists`](#song-rows), when the user opens that artist.
- `album` is the album call: melo calls it when the user opens an `albums` item from your `artist` answer. The library role's `list` is a different call.
- Each is optional and needs `catalogue` or `library` in `roles`.
- `sections`: up to 10, each `{ title, kind, items }`; `kind` is `songs`, `albums` or `artists`. A section without a `title`, with another `kind`, or with no items left is dropped.
- `songs` items are [song rows](#song-rows). `albums` items are `{ id, title, year, thumbnail }`; `artists` items are `{ id, name, picture }`. An item without a string `id` of 1 to 256 characters and a title or name is dropped.
- melo keeps 100 items a section, 5000 characters of `bio` and 500 of every other text.
- `picture` and `banner` are images; they and each `thumbnail` follow the [image rule](#song-rows).
- `mbid`: the artist's MusicBrainz ID.
- `album`'s `tracks` are read as `list`'s, 500 a page.
- A thrown error, or no answer within 10 s, shows `<your message>.` or `No answer from <your source>.` in your section of the page.

### `libraries`

```js
libraries: async () => ({ libraries: (await api("/sections")).filter((x) => x.type === "music").map((x) => ({ id: x.key, title: x.name })) }),
list: async ({ continuation, libraries }) => { /* only the songs of `libraries`, when given */ },
```

- Register `libraries` when one server holds several music libraries. With more than one, the Library step and your source's page show a row for each, ticked; at least one stays ticked.
- With some unticked, `list` and `browse` get `libraries`: the ids ticked. With every one ticked they get no `libraries`, and a library added later comes in.
- A library row needs a string `id` up to 256 characters and a `title`.

### `resolveStream`

```js
resolveStream: async (trackId, { for: purpose }) => ({
  url: "https://cdn.example.com/123.flac",
  quality: { codec: "flac", lossless: true, sampleRate: 96000, bitDepth: 24, estimated: false },
})
```

| field | value |
|---|---|
| `url` | required; see below |
| `duration` | seconds; used when above 0 |
| `title` | used when the track has none |
| `channel` | replaces the channel of your own track |
| `video` | `true` when the stream carries video; Now Playing shows it |
| `live` | `true` for a station; see [Live streams](#live-streams) |
| `pageUrl` | a public `http(s)://` web page; downloads fall back to it |
| `ext` | 2 to 5 letters or digits, e.g. `"m4a"` |
| `mime` | at most 128 characters, e.g. `"audio/flac"` |
| `quality` | see [Quality](#quality) |

`url` is one of:

- `https://` or `http://` to a public host; the `network` list does not apply to it.
- `https://` or `http://` to your `server` host and port.
- `file://` inside your plugin folder or data dir: `new URL("assets/a.wav", import.meta.url).href`.

- Any other URL fails the call with `melo: resolveStream returned …`.
- `headers` are dropped: put credentials the stream needs into the URL.
- Return a URL that stays valid for the whole track.
- `for` is `"listen"` when melo only fingerprints the stream's first two minutes: return your smallest stream. It is `"picture"` when melo shows only the stream's video, asked only of a source with `video: true`: return a stream with video. It is `"play"` otherwise.
- `transcode` is set when melo plays your copy and cannot decode the format your answer named in `quality.codec`, `ext` or `mime`: `{ codec: "flac" }` for a lossless original, else `{ codec: "opus", bitrate: 192 }` in kbps. Return the stream converted by your server, with the `ext`, `mime` and `quality` of the converted stream, or throw when your server cannot convert it.
- An answer to `transcode` in a format melo still cannot decode fails the play with `melo can't play <format>, and <name> didn't convert this song`, and a download with `Can't save this song: melo can't play <format>, and <name> didn't convert it`.
- A call that throws, times out or answers a refused URL plays the song's next copy.

#### Quality

| field | value |
|---|---|
| `codec` | 1 to 32 characters, e.g. `"opus"` |
| `bitrate` | kbps, above 0, at most 12300 |
| `sampleRate` | Hz, 8000 to 768000 |
| `bitDepth` | a whole number from 8 to 32, or 64 |
| `lossless` | `true` or `false`; `true` with an Opus, AAC, Vorbis or MP3 `codec` is dropped |
| `channels` | a whole number from 1 to 32 |
| `loudness` | integrated LUFS, -70 to 0 |
| `peak` | linear sample peak, above 0, at most 4 |
| `albumLoudness` | the album's integrated LUFS, -70 to 0 |
| `albumPeak` | the album's linear sample peak, above 0, at most 4 |
| `estimated` | `false` when the figures are the stream's own; any other value reads as `true` |

- A value outside its row is dropped.
- Convert a ReplayGain gain in dB as `loudness = -18 - gain`, an Opus `R128_TRACK_GAIN` as `-23 - gain / 256`, and a peak in dBFS as `10 ** (dB / 20)`.
- Leave out a gain your service makes up when it has no measure, such as a gain of 0 with no peak.
- An `albumLoudness` without an `albumPeak` is not used.
- Under **Settings → Sources → Play from: Auto quality**, your copies rank by `quality`: return it from `resolveStream`, list it on rows, and declare `source.quality.typical`. A copy with neither a `bitrate` nor a lossless `codec` or `lossless: true` ranks last.

### Server images

```js
signUrl: async (url) => url + "&token=" + encodeURIComponent(token)
```

- Return a `thumbnail` on your `server` host and port without credentials: `https://music.example.com/rest/getCoverArt?id=al-9&size=600`.
- melo calls `signUrl(url)` before each fetch of such an image. Return `url` with query parameters added.
- The answer is used for one fetch and never stored.
- An answer over 2048 characters, or with another scheme, host, port or path, a changed, removed or repeated parameter, user info or a fragment, fails the image with `melo: signUrl may only add query parameters`.
- Without `signUrl`, melo fetches the image as returned.

### `related` and `station`

```js
related: async (song, { continuation }) => {
  if (song.copy?.source !== "my-plugin") return { songs: [], continuation: "" }
  const offset = Number(continuation) || 0
  const r = await api(`/tracks/${song.copy.id}/related`, { offset, limit: 20 })
  return { songs: r.items.map(toRow), continuation: r.more ? String(offset + 20) : "" }
}
```

- `song` is the track whose Suggestions or station melo builds; see [The song melo passes](#the-song-melo-passes).
- Suggestions ask the sources ticked in **Settings → Sources → Suggestions from** (default: YouTube and every running recommender), as **Suggestions** sets: Follow source, In order or Unified.
- With the `stream` role, `song.copy` is your own copy of the song; melo does not ask you about a song you hold no copy of. Without it, `song.copy` is the playing copy, whatever its source.
- Under In order, answer within 4 s to come before a source below you.
- A station asks the sources ticked in **Settings → Sources → Stations from**, as **Stations** sets. **Start Song Radio** offers one on a track whose source is a recommender ticked there.
- Without `station`, a station calls `related` for the seed, then for the rows it returns. A definition has no `station`.
- A station batch asks each source up to 5 times, all within 10 s. A song already in the station is dropped.

### `match`

```js
match: async (song) => {
  const hits = await api("/search", { isrc: song.keys.find((k) => k.kind === "isrc")?.value })
  return { candidates: hits.map((h) => ({ ...toRow(h), confidence: h.isrcMatch ? 1 : 0.6 })) }
}
```

- Answer one row, `{ candidates: [row, …] }`, or `null`. Rows past the fifth candidate are dropped.
- Give each row a `confidence` from 0 to 1. A row under 0.5, or without a valid `confidence`, `id` or `title`, is ignored.
- melo reads `id`, `title`, `artists`, `duration`, `thumbnail`, `pageUrl`, `privateLink`, `video`, `quality`, `isrc`, `mbid`, `acoustid` and `musicVideo`, checked as in [Song rows](#song-rows).
- `picture: true` asks a source with `video` for its videos of the song.
- `song.aka` lists other readings of the song, `{ title, artists? }`: query each reading until one finds a row, and accept a row whose title or artist matches any reading.
- Set `musicVideo: true` on any `match` row that is a music video, not the song's recording.
- melo calls `match` while **Settings → Sources → Merge** is not **Off**, within the [request caps](#request-caps). Its time limit covers the call and its repeats.

### `home`

```js
home: async ({ continuation }) => ({
  shelves: [{ id: "recent", title: "Recently added", items: (await api("/recent")).map(toRow) }],
  continuation: "",
})
```

- melo calls `home` when **Settings → Sources → Home** is your source, or **Unified** with your source ticked in **Unified Home**.
- A shelf is `{ id, title, subtitle, items }`. `items` are [song rows](#song-rows) or albums.
- An album is `{ type: "album", id, title, artists, year, thumbnail }`; a shelf holds songs or albums, not both. melo opens an album through your `album` call.
- Give each shelf a stable `id` of 1 to 200 characters; without one, melo uses its title.
- A shelf without a `title`, or with no valid row, is left out. Shelves past the 20th and rows past the 100th are dropped.
- Return `continuation` for more shelves.

### `identify`

- `identify(song)`: answer with any of `isrc`, `mbid`, `acoustid`, `title`, `artists`, `album`, `year`, `duration`, `names`, `byCopy` and `url`, or `null`. An answer needs at least one of `isrc`, `mbid`, `acoustid`, `title`, `artists` and `album`.
- `song.copy` is the copy asked about: `{ source, id }`, such as `{ source: "youtube", id: "q_mvEsO_yiM" }`.
- `artists`: names, or `{ name, id, mbid, featured, names }`. `featured: true` credits the artist after `feat.`; `id` is your artist's id.
- `names`: the song's other names, `{ field, value, lang, kind }`. `field`: `title` or `album`; in an artist's `names`, leave it out. `lang`: a language tag (`ja`, `en`, `ja-Latn`). `kind`: `original`, `translation`, `romanization` or `alias`; an `alias` is searched and never shown.
- `year`: the release year. `duration`: the song's length in seconds. `url`: your page for the song, `http(s)://`, up to 500 characters.
- `byCopy: true`: you found the song by `song.copy`'s id. Look up takes the answer whatever its title; without it, an answer whose title and artist do not match the song is not used.
- melo calls `identify` when a track is added to the Library while **Settings → Sources → Merge** is not **Off**, on **Look up** in **Edit song**, on **Scan library**, and when a song is added to the Library or any song plays with **Look up songs automatically** on (a song outside the Library only while **Merge** is not **Off**).
- Throw on a failed request; answer `null` for a song your service does not know.

### `played`, `playedMany`, `liked`

| answer | melo |
|---|---|
| `{ rejected: true }` | drops the play or like for good |
| `{ rejected: [i, …] }` from `playedMany` | drops those plays for good; the rest are taken |
| `{ signedOut: true }` | keeps the account's plays and likes until your plugin's settings change, or 6 hours |
| `{ retry: true }` from `playedMany` | sends each play of the batch alone through `played` |
| `{ retryAfter: seconds }` | the same call again after that long, at most 6 hours, or 30 s when `seconds` is not a number of seconds; no failure is counted and a batch stays whole |
| anything else | the call is taken |
| a throw or a timeout | the same call again later: after 30 s, doubling up to 6 hours. After 5 in a row, a batch's plays go one at a time |

- When your service's limit is reached, answer `{ retryAfter: seconds }`. A service that takes plays over its limit without saying so needs your plugin to count them and answer `retryAfter` itself.
- `played({ song, at, seconds, account })`: `at` is Unix time in milliseconds; `seconds` the seconds played.
- `liked({ song, on, account })`: `on` is `true` for a like, `false` when it is removed.
- `playedMany(plays)`: each play is `{ song, at, seconds, account }`, all with the same `account`.
- `account` is the account of the profile the play or like was made on: an opaque id, the same every run. Read its sign-in with `settings.get(key, account)` from a `perProfile` row.
- A profile whose `perProfile` rows are all empty gets no plays or likes, and **Send past plays** does not offer it; its plays are offered once it has an account.
- A play can arrive twice; `at` identifies it.
- Plays go while **Settings → Sources → Send plays to <name>** is On, likes while **Send likes to <name>** is On. **Send likes to <name>** shows when your source registers `liked`.
- A song shorter than `scrobbler.minSeconds` is never sent; with no length known, the seconds played count.
- Plays as they happen go through `played`. **Send past plays** calls `playedMany`, or `played` when your plugin has no `playedMany`.
- After `{ signedOut: true }`, the scrobbler's row in **Settings → Sources** shows *<name> is signed out on this profile.* with **Set up**, which opens your plugin's page, while that profile is in use.

### `playing`

```js
melo.registerSource({ …, playing: async ({ song, account }) => { /* the service's now playing */ } })
```

- melo calls `playing` once each time a song starts, for the profile in use, with the same rules as `played`: **Send plays to <name>** On, an account on the profile, and a song no shorter than `scrobbler.minSeconds`. Stations are not sent.
- The answer is not read. A throw or a timeout is logged; the call is not made again.

### `check`

```js
melo.registerSource({ …, check: async ({ account }) => ({ ok: true, account: "anna" }) })
```

**Add source**'s Connect step runs it on **Next**, and **Settings → Sources** shows the `account` it returns on your row.

| answer | melo |
|---|---|
| `{ ok: true, account }` | *Signed in as anna*, or *Connected as anna* for a `server` source; `account` up to 200 characters |
| `{ ok: true, server }` | `server`, up to 200 characters, names the instance: `Jellyfin · Living room`. See [Instances](#instances) |
| a throw with `setting` | the message, without your name, under that row; the step stays |
| a throw whose message says *did not answer*, or a timeout | *No answer from \<host\>.* under the `server` row, plus **Add anyway** |
| any other throw | the message on the Status row; the step stays |

- Before `check`, **Next** reads the `server` row: an `http` or `https` address passes, a bare `host[:port]` is stored as `http://host[:port]`, anything else shows *Not a server address.* under the row.
- Your source's page shows the last check's error under the row it names. Its **OK** writes a changed `connect` row, then runs `check`; a failed check puts the old value back.
- Drop a cached session or token when a `connect` row changes: listen with `settings.on("changed")`. A `check` after the change signs in with the new values.

- `account` in the call is the profile's account slot for a `perProfile` row, as in [`played`](#played-playedmany-liked).
- Sign in or validate. Never send a play or *now playing*: both show on the user's public profile.
- Without `check`, a `catalogue` source is checked with `search("a")`; any answer passes. Any other source passes.

### Instances

With `"sources": { "multiInstance": true }`, the user adds your source once per server or account. Each one is an instance.

| | first instance | each further one |
|---|---|---|
| id | your plugin's `id`: `jellyfin` | `<id>.<6 letters or digits>`: `jellyfin.k3x9q2` |
| source id | the id you register | `<registered>.<the same 6>` |
| track ids melo stores | yours | `<source id>:<yours>` |
| name | your source's `name`; `<name> · <label>` once there are two | `<name> · <label>` |
| settings, secrets, data dir | its own | its own |

- Each instance runs in its own process. Write your plugin as for one server; `melo.settings` and `melo.storage` are the instance's.
- `melo.instance` is `{ id, name }`.
- `melo.setName(name)` replaces your source's `name` in the instance's name, e.g. when the user picks another server: **Add source** shows it at once. Call it after `registerSource`.
- Register one source. Any after the first is dropped and logged as `[plugins] <id>: source id "<sourceId>" is not its first; one source an instance`.
- Every id you get back is your own: `resolveStream`'s track id, and a song's `copy`.
- A song's `copy` from another instance of your plugin is left out.
- `<label>` is the user's **Name** for the instance, else `server` from your [`check`](#check), else the host of your `server` row, else `account` from your `check`, else its place: `2`; one that repeats the name is skipped.
- **Remove** on an instance's page deletes its settings, secrets, grants and data dir. Its songs keep their copies, as in [Turned off or removed](#turned-off-or-removed). A removed id is never used again.
- Turning one instance on with new permissions agrees to them for all.

### The song melo passes

```js
{ title: "…", artists: ["…"],
  uploader: "…",                                  // match only: the channel or account, when known
  duration: 215,                                  // seconds, when known
  keys: [{ kind: "isrc" | "mbid" | "acoustid", value: "…" }],
  aka: [{ title: "…", artists: ["…"] }],           // match only: other readings of the song, when known
  copy: { source: "other-source", id: "os:123", media: "sound" } }
```

| call | `keys` | `copy` |
|---|---|---|
| `related`, `station` | empty | your copy of the song asked about; without the `stream` role, the playing copy |
| `match` | the song's known keys | absent |
| `played`, `playedMany`, `liked` | keys melo can vouch for | absent |

- `uploader`: the channel or account a copy was uploaded under, without ` - Topic`, `VEVO`, `Music` or `Official`. Search with it when `artists` is empty; never treat it as an artist.
- `aka` (`match` only): the song under other names, as raw text. Each reading's `artists` are its own, else the song's. Use it as in [`match`](#match).
- Rows you answer follow the same rule under `artistsMayBeUploaders`: see [Song rows](#song-rows).


### Song rows

Every list of songs takes the same row: `tracks` from `search`, `list`, `playlist`, `browse` and `album`, and `items` of an artist's `songs` section (track rows); `songs` from `related` and `station`, and `items` of a Home shelf; and each `match` row.

```js
{ id: "myp:123",                  // your track id
  title: "…",                     // required
  artists: ["…", { name: "…", id: "ar:7", mbid: "…" }],
  channel: "…",                   // the uploading account; track rows only
  album: "…",
  duration: 215,                  // seconds
  thumbnail: "https://…",
  pageUrl: "https://…",           // the track's public web page
  privateLink: true,              // pageUrl holds a secret: a private track's link
  video: true,                    // the stream carries video
  live: true,                     // a station: see Live streams
  uploaded: "2024-05-01T10:00:00Z",  // when the track went up, ISO 8601: the Upload date filter reads it
  isrc: "USRC17607839", mbid: "…", acoustid: "…",
  quality: { codec: "flac", lossless: true, sampleRate: 96000, bitDepth: 24, estimated: false } }  // the file's
```

- A row without `title` is dropped. A track row or `match` row without a string `id` is dropped; `id` is at most 256 characters.
- A row from a source without `stream`, and a `related`, `station` or Home row without `id`, plays as the copy melo matches it to. An unmatched row is hidden while **Hide unplayable** is on and greyed while it is off.
- `title`, `album` and each artist are trimmed and cut at 500 characters; `artists` keeps its first 50.
- `channel` shows on track rows only. Put the performer in `artists`; set [`artistsMayBeUploaders`](#the-source-block) when `artists` can name the uploader.
- Each entry of `artists` is a name or `{ name, id, mbid }`. Give `id`, your artist's id, to have the name open your artist's page through [`artist`](#artist-and-album); give `mbid` when you know the artist's MusicBrainz ID.
- An `artists` entry without a `name` is dropped. An `id` that is not a string of 1 to 256 characters, or an `mbid` that is not a UUID, is ignored and the name kept.
- A name without an `id` or `mbid` opens a page of the Library's songs credited to that name.
- Images: a `thumbnail` is kept when it is `https://` to a public host or on your `server` host and port, and at most 2048 characters. Anything else, or an image on another plugin's `server`, shows a blank tile.
- `pageUrl` is kept when it is `https://` to a public host, at most 2048 characters. **Copy link** copies it; downloads fall back to it.
- Set `privateLink: true` on a row or a `resolveStream` answer whose `pageUrl` grants access by itself. That `pageUrl` never reaches Discord, another plugin's events or `MeloUi`.
- `quality` is read as in [Quality](#quality). One without a `codec`, `bitrate`, `sampleRate` or `lossless` is dropped.
- These are dropped and the row kept: a `duration` that is not above 0, an `isrc` that is not an ISRC once hyphens are removed (`USRC17607839`), an `mbid` or `acoustid` that is not a UUID, and an `uploaded` that is not a date.
- melo sets `source` to your source id and drops `youtubeId`.

## Live streams

Set `live: true` on a station's rows and its `resolveStream` answer, or `"live": true` in a definition's `stream`.

- A stream with no `duration` is also live when its server answers with `icy-*` headers, or with audio, no length and no byte ranges.
- A live row or answer has no `duration`; one given is dropped.
- melo records a live stream to disk while it plays, up to 1 GB, oldest audio dropped first; the recording is deleted when the station stops.
- A live stream is never downloaded, measured, fingerprinted, matched to other copies or scrobbled.
- ICY `StreamTitle` shows under the station's name and goes to MPRIS and Discord.

| message | fix |
|---|---|
| `A live stream can't be downloaded.` | none: stations are not downloaded |

## Downloads

- A source without `stream`, or with `download: false`, shows no download entries.
- A direct `http(s)://` URL from `resolveStream`, and each of its redirects, must reach a public host or your `server` host and port; at most 10 redirects.
- A `file://` URL is copied.
- An HLS stream (`.m3u8`, or an `mpegurl` type) downloads with `yt-dlp` from `pageUrl`. A direct download that fails retries from `pageUrl`.
- **Download video** takes the `resolveStream` URL when it returns `video: true` and is not HLS, else `pageUrl` with `yt-dlp`.
- A downloaded track plays from disk while its plugin is off or removed; see [Turned off or removed](#turned-off-or-removed).

| message | fix |
|---|---|
| `HLS stream without a pageUrl cannot be downloaded` | return `pageUrl` from `resolveStream` or the track |
| `This track has no downloadable video.` | return `video: true` or `pageUrl` |
| `This source does not support downloading.` | set `download` to `true` |

## Turned off or removed

Turning your plugin off in **Settings → Plugins**, or deleting its folder, deletes nothing that came from it:

- A downloaded track plays from its file, and a song with another copy plays from that copy.
- A song with no other copy stays in its lists; the queue skips it with *Skipped “\<title\>”: no source can play it.*, and a click shows the plugin's [player line](#errors-and-what-to-do).
- A search, Suggestions or station row with no other copy shows as an [unmatched row](#song-rows).
- Its settings, keyring secrets, grants and data dir stay. Turned on again, or its folder put back, everything plays from it again.
- A folder put back with other files or permissions loads turned off, with *Its folder or permissions changed since you turned it on.*
- A call out when the plugin is turned off, removed or exits fails at once with its player line.

## QML: `MeloUi`

A `ui` plugin's QML loads while the plugin is on. Each window's QML, and each slot's, gets two names:

- `MeloUi`: the members below.
- `Plugin`: the root object of `entry.qml`, shared by your windows.

```qml
// ui/Main.qml
import QtQuick
Rectangle {
    color: MeloUi.theme.window
    MouseArea { anchors.fill: parent; onPressed: MeloUi.window.main.startDrag() }
    Text {
        visible: MeloUi.settings.values.showTitle === true   // .values.<key> rebinds; get() does not
        color: MeloUi.theme.text
        font: MeloUi.theme.contentFont
        text: MeloUi.player.hasTrack ? MeloUi.player.title : "nothing playing"
    }
}
```

| member | properties | calls |
|---|---|---|
| `player` | `playing` `loading` `position` `duration` `title` `channel` `hasTrack` `trackId` `source` `volume` `balance` `shuffle` `repeat` | `play()` `pause()` `stop()` `next()` `prev()` `seek(s)` `setVolume(v)` `setBalance(v)` `setShuffle(on)` `setRepeat(mode)` |
| `queue` | `model` `currentIndex` `count` | `jumpTo(i)` `removeAt(i)` `move(from, to)` `clear()` |
| `suggestions` | `model` `count` | `play(i)` |
| `settings` | `values` | `get(key)` `set(key, value)` |
| `eq` | `bands` `preamp` | `setBand(i, db)` `setPreamp(db)` |
| `spectrum` | signal `updated` | `bins()` `wave()` `binCount()` `waveCount()` |
| `archives` | | `get(settingsKey)`; see [Archives](#archives) |
| `window` | `{ <id>: window }`; see [Windows](#windows) | |
| `theme` | see below | |
| `app` | | `openPluginSettings()` `setScale(x)` `exitMiniMode()` `setShellHidden(on)` `setWindowsAlwaysUp(on)` |
| `pluginId`, `pluginDir` | your id and folder | |

`player`:

- `volume` 0 to 1, `balance` −1 to 1, `repeat` `0` off, `1` one, `2` all; setters clamp.
- `source` is `"youtube"`, a built-in source (`folder`, `share`, `web`, `radio`, `podcast`) or a plugin source id.
- `stop()` pauses and seeks to 0.
- `play()`, `pause()`, `stop()`, `next()` and `prev()` skip intercepts.

`queue` and `suggestions`:

- `queue.model` roles: `trackId` `title` `channel` `duration` `thumbnail` `active` `played` `channelId` `artists` `artistIds` `source` `pageUrl` `songId` `playable` `privateLink`.
- `pageUrl` reads as events send it: without user info, query or fragment, and `""` for a [`privateLink`](#song-rows) track, a SoundCloud secret link or a page on a plugin's `server`.
- `suggestions.model` roles: `trackId` `title` `channel` `duration` `thumbnail` `active` `played` `isAutoplay`; `active` and `played` are always `false`.
- Both models are read-only. Change the queue through `MeloUi.queue`; it cannot add tracks.

`settings`:

- Bind to `values.<key>`.
- `set` shows the new value at once and rolls it back when melo refuses it.
- A `secret` in `values` is `undefined` until the keyring answers, then its value, `""` when none is set.

`eq`:

- `bands` is 10 values in dB, −24 to +12; `preamp` is dB, −12 to +12.
- A `setBand` reaches the audio and shows in melo's EQ window as **Custom**; the user's saved preset stays.
- While melo's EQ is off, your writes still reach the audio and the EQ window does not show them; turning it on applies the user's curve. melo's EQ switch leaves `preamp` alone.

`theme` (read-only, follows melo's theme):

- Colours: `window` `page` `chrome` `button` `buttonHover` `buttonPress` `border` `borderStrong` `text` `textSoft` `textDim` `textFaint` `accent` `onAccent` `accentHover` `field`. A fill or texture gives its base colour.
- `radiusSm` `radiusMd` `radiusLg` `fontFamily` `fontScale`.
- `labelCase` `contentCase`: `"none"`, `"upper"`, `"smallcaps"` or `"title"`.
- `labelFont` `contentFont`: the theme's family, weight and case at 13 px × `fontScale`. Draw labels in `labelFont`, titles and names in `contentFont`.

`app`:

- `openPluginSettings()` opens **Settings → Plugins** at your plugin's page.
- `setScale(x)` scales your window group: geometry, shapes, resize steps and snap distance; 0.5 to 4.0, clamped.
- `exitMiniMode()` hides every window your plugin owns; show them again from a command.
- `setShellHidden(true)` hides melo's own window while your windows are up; `false` shows it.
- `setWindowsAlwaysUp(true)` keeps your windows above other apps while melo is minimized; `false` minimizes them with melo.
- When your windows go away (plugin off, a settings change that rebuilds it, `exitMiniMode()`), melo shows its own window and resets both requests. Call them again once your windows are back.

Do not name a QML file `Plugin.qml` or `MeloUi.qml`: the plugin does not load.

### Windows

`MeloUi.window.<id>`:

| member | value |
|---|---|
| `id`, `x`, `y`, `width`, `height`, `visible`, `shaded` | read-only |
| `show()`, `hide()` | a hidden window keeps its QML loaded |
| `toggleShade()` | collapses to `shade.height` |
| `startDrag()` | starts a move from a press |
| `startResize()` | see [Resizable windows](#resizable-windows) |
| `setShape(polygons)` | see [Shaped windows](#shaped-windows) |

- Windows show in the full window and the mini player.
- melo sets `width` and `height` on your root item after every size change; lay out against them.
- Dragging a window carries the windows docked to it; dragging a docked window detaches it. A hidden window takes no space.
- Wayland: drag-snapping needs KWin. Under another compositor, `snapTo` applies only when melo moves the window.
- Without a compositor geometry report, windows keep the compositor's placement, undocked, and melo prints `[melo] plugin <id>: no KWin geometry report — plugin windows keep the compositor's placement (not docked)`.

### Resizable windows

```qml
MouseArea {
    x: root.width - 16; y: root.height - 16
    width: 16; height: 16
    cursorShape: Qt.SizeVerCursor
    onPressed: MeloUi.window.playlist.startResize()
}
```

- `startResize()` works on a window with a `resize` block that is not shaded. The user's drag is the only way to resize.
- `axes`: `"v"` the bottom edge, `"h"` the right edge, `"vh"` the bottom-right corner. An axis not listed keeps its declared size.
- Sizes are `minHeight + k × stepH` (widths likewise); without a minimum, the declared size is the anchor.
- Declare a `width` and `height` your own `resize` block permits. Otherwise melo opens the window at the nearest permitted size and prints `[melo] plugin <id>: window <id> declares WxH, which its own resize block does not permit — opening at WxH`.
- Windows docked below a resized window move to its new edge.

### Shaped windows

```qml
MeloUi.window.main.setShape([[5,0, 270,0, 270,115, 5,115],
                             [3,1, 272,1, 272,114, 3,114]])
```

- A polygon is a list of `{x, y}` objects, `[x, y]` pairs, or a flat `[x, y, x, y, …]`. The polygons are unioned.
- `setShape([])` makes the window rectangular again.
- Limits: 512 polygons, 8192 points a polygon, coordinates within ±32767, 32768 cost units a call. An axis-aligned rectangle costs 1; any other polygon costs ceil(points / 2) × its height in pixels.
- melo drops a polygon with an odd coordinate count, a non-numeric or infinite corner, fewer than three corners, or a cost past the budget, applies the rest, and prints `[melo] plugin <id>: window <id>: <n> of <m> shape polygons ignored (the rest still apply)`. With nothing left, the window stays rectangular.
- Call `setShape` again after `toggleShade()` or a resize.
- Draw the transparency into your images as well:

| | `setShape` sets | it leaves |
|---|---|---|
| Wayland | where clicks land | what is drawn |
| X11 | what is drawn | where clicks land |

### Slots

The user binds a slot to your plugin in **Settings → Appearance** (Mode: **Full**); a slot holds one plugin. `visualizer` and `queuePanel` draw; the other slots can be picked and show nothing.

| slot | width | height |
|---|---|---|
| `visualizer` | the view area | the view area |
| `queuePanel` | your root's `implicitWidth`, or 320 when it is 0 | melo's |

- Set `implicitWidth` on a `queuePanel` root; binding it to your own `width` loops.
- Slot QML has no window: no title bar, drag or shape. Give each slot its own file.
- Do not reach melo's objects through `parent`.

### Fills

```glsl
#version 440
layout(location = 0) in vec2 qt_TexCoord0;
layout(location = 0) out vec4 fragColor;
layout(binding = 1) uniform sampler2D mask;   // glyph coverage; 1x1 blank on a surface
layout(std140, binding = 0) uniform buf {
    mat4  qt_Matrix;
    float qt_Opacity;
    vec4  colourA;   // the entry's colour, straight rgb
    vec4  pal0, pal1, pal2, pal3, pal4, pal5;   // params.colours, up to six
    vec4  geo0;      // origin.xy, size.xy — this item in the window, px
    vec4  geo1;      // unit.xy (800 in the app, the item's own size in a preview), hasMask, 0
    vec4  par;       // line height in px on text (0 on a surface), scale, angle (degrees), speed
    float time;      // seconds, shared by every fill; your phase is time * par.w
    float palN;      // how many of pal0..pal5 are set; 0 means "your classic look"
};
void main() {
    vec2 uv = qt_TexCoord0;
    vec2 p = (geo0.xy + uv * geo0.zw) / geo1.x * par.y;   // window space, one pattern per unit
    vec3 c = /* your colour at p */ colourA.rgb;
    float cover = geo1.z > 0.5 ? texture(mask, uv).a : 1.0;
    fragColor = vec4(c, 1.0) * cover * qt_Opacity;         // premultiplied
}
```

- Use exactly this uniform block.
- Bake it: `qsb --glsl "300es,120,150" --hlsl 50 --msl 12 -o wave.frag.qsb wave.frag`.
- The fill shows in the colour picker while the plugin is on, for any ink, surface or halo.
- `par.w` (speed) runs −1 to 1; `time` pauses while the window moves or resizes.
- One pixel of `mask` is `1.0 / geo0.zw`.

### Archives

A `file` setting picks a file from a folder in your data dir. `MeloUi.archives` opens it as a zip.

```qml
// ui/Entry.qml
QtObject {
    readonly property var skin: MeloUi.archives.get("skin")   // the settings key
    readonly property var palette:
        (skin !== null && skin.ready && skin.generation >= 0) ? parse(skin.text("viscolor.txt")) : []
}
```

| member | value |
|---|---|
| `get(settingsKey)` | the archive for a `file` row, the same object each time; `null` for any other key |
| `ready` | an archive is open |
| `error` | why not |
| `names` | every entry, as stored |
| `image(name)` | an `image://` URL for `Image.source`, or `""` |
| `text(name)` | the entry's text, or `""` |
| `pixel(name, x, y)` | one pixel as `#rrggbb`, or `""` |
| `generation` | how many archives this object has opened |

- Every call takes an entry name, never a path.
- Names match case-insensitively. A name is tried as written, then with the shared leading folder removed (or, with none shared, the folder holding `main.bmp`).
- An entry that is corrupt, uses an unsupported compression method, or would take the archive past 64 MB decoded is missing.
- Read `ready` inside every binding that calls `image()` or `text()`, and `generation` inside every binding that calls `text()`; a bool of your own keeps the previous file's content when the user picks a new one.
- `Image.sourceClipRect` does nothing on these URLs. Clip an offset child:

```qml
Item {
    width: r.width; height: r.height; clip: true
    Image { x: -r.x; y: -r.y; source: a.image(sheet); smooth: false }
}
```

## QML: what melo calls

melo calls these on your `entry.qml` root.

### Commands

```json
"commands": [{ "id": "toggleGroup", "label": "Show / hide my windows" }]
```

```qml
// ui/Entry.qml
QtObject {
    function command(id) { if (id === "toggleGroup") { /* … */ } }
}
```

| field | value |
|---|---|
| `id` | a lowercase letter, then letters or digits (`toggleGroup`, `eq2`) |
| `label` | the row's name on your plugin's page |

- `command(id)` gets your id without the `<pluginId>.` prefix.
- The user binds each command on your plugin's page; **Settings → Shortcuts** lists melo's commands only.
- A gesture has one holder across melo and every plugin; binding it takes it from the previous holder. melo's defaults: `playerBar.doubleClick` runs `toggleCompact`, `titleBar.doubleClick` runs `toggleMaximize`.
- Keys fire while any melo window has focus. A key without a modifier does not fire while a text field has focus.
- A command's `default` is ignored and logged as `[plugins] <id>: command <command>: default is not used`.

### Intercepts

```qml
// ui/Entry.qml
QtObject {
    function intercept(id) {
        if (id !== "play") return
        if (MeloUi.settings.values.swallowPlay) return
        MeloUi.player.play()
    }
}
```

| action | call-through |
|---|---|
| `play`, `pause`, `stop`, `next`, `prev` | `MeloUi.player.play()` and so on |
| `toggleCompact`, `toggleQueue`, `toggleEq`, `toggleVisualizer`, `toggleSearch`, `openSettings`, `togglePin` | none |

- For each granted action melo calls `intercept(id)` and does nothing itself; the return value is ignored.
- Return without calling through to swallow the action.
- MPRIS Stop arrives as `stop`. The advance at a track's end is not `next`.
- When two plugins hold an action, the one listed last in **Settings → Plugins** gets it.
- Swallowing `toggleCompact` with no other way to expand keeps the user in compact mode until they turn off the grant.

### Actions

An `action` setting's **Run** button emits the signal named by its `key` on your root:

```json
{ "key": "resetAccent", "type": "action", "label": "Reset accent" }
```
```qml
// ui/Entry.qml
QtObject {
    signal resetAccent()
    onResetAccent: MeloUi.settings.set("accent", "green")
}
```

## Settings

`settings` is a list of rows on your plugin's page, **Settings → Plugins → ⚙**. Read the values with [`melo.settings`](#melosettings) and `MeloUi.settings.values`.

```json
"settings": [
  { "key": "server", "type": "text", "label": "Server", "placeholder": "https://music.example.com" },
  { "key": "token", "type": "secret", "label": "Token" },
  { "key": "quality", "type": "select", "label": "Quality", "default": "high",
    "options": [{ "label": "High", "value": "high" }, { "label": "Low", "value": "low" }] }
]
```

| `type` | fields | control | value |
|---|---|---|---|
| `toggle` | `default` | switch | boolean |
| `select` | `options: [{ label, value }]` (non-empty, strings), `default` | dropdown | one of the option values |
| `slider` | `from` (default 0), `to` (default 1), `step` (default 0: continuous), `default` | slider | a number from `from` to `to` |
| `text` | `placeholder`, `default` | text field | a string of up to 4096 characters |
| `secret` | `placeholder`, `default` | masked text field | a string of up to 4096 characters |
| `url` | `placeholder` (default `https://example.com`), `default` | text field | `""`, or an `http(s)://` URL with a host, no user info and no spaces, up to 4096 characters |
| `file` | `dir` (a relative path in your data dir, no `..`, default the data dir), `extensions` (e.g. `["wsz", "zip"]`) | dropdown of that folder's files, and **Open folder** | a file name |
| `action` | — | **Run** button | none; see [Actions](#actions) |

- Every row needs `key` (a slug, unique) and `label`. Other fields are dropped.
- `"connect": true` on a row other than `action` and `file` shows it on **Add source**'s Connect step, before your [`check`](#check) runs.
- `"required": true` on a `text`, `url` or `secret` row: while it is empty, your source is not searched. `"required": { "unless": "apiKey" }` exempts it while row `apiKey` has a value. A `secret` the keyring has not read yet counts as filled.
- `"when": { "key": "server", "value": "other" }` shows the row only while the earlier `select` row `server` holds `other`; an unset `select` reads as its `default`. Another `key` or `value` is a manifest error.
- `"perProfile": true` on a row other than `action` and `file` keeps one value for each profile. Your page shows and sets the profile in use's; your code reads it with `settings.get(key, account)`.
- A `perProfile` `secret` is one keyring entry per profile.
- A deleted profile's `perProfile` values are removed; a renamed profile keeps them.
- **New profile** offers a row named after your plugin once a profile has a value in one of its `perProfile` rows: one choice per distinct set of values. The new profile gets its own copy of the picked profile's values.
- A key with no stored value reads as its `default`. A `url` `default` must be a valid value; other defaults are not checked.
- A value that does not fit its row is refused; the field shows *That isn't a web address. Enter one starting with https://* (`url`), *That's too long. Shorten it.* (`text`, `secret`) or *That value didn't save.*
- A stored key the manifest no longer declares is dropped.
- Values are stored as plain text in `settings.v2.json`, except `secret`.
- A `secret` value is stored in the system keyring: Secret Service on Linux (GNOME Keyring, KWallet, KeePassXC), Credential Manager on Windows. melo moves a plain-text `secret` from `settings.v2.json` there at start.
- A `secret` is keyed to the config folder's path: a moved or renamed folder starts without them.
- With no keyring, a `secret` you enter lasts until melo quits, one already in `settings.v2.json` stays there, and the row shows *Kept until melo quits: no keyring took it. Set up a keyring, such as GNOME Keyring or KWallet.*
- A keyring that is locked, or whose prompt is dismissed or times out, is asked again when you open the plugin's page, or at most once a minute when you play, search or download from the plugin; the row shows *Not saved yet: the keyring didn't answer. Unlock it, then open this page again.*
- A `secret` is `undefined` to your plugin until the keyring answers, then `""` when none is set: test `=== undefined` before signing in, and sign in with `""` only once it is known.
- A turned-on plugin with a `secret` row starts once the keyring answers, at most 160 seconds after melo starts.
- On Windows a `secret` value holds at most 2560 bytes of UTF-8; a longer one is refused with *That's too long. Shorten it.*
- melo does not create a `file` row's folder.
- An `action` row shows while your QML is loaded.
- The page also holds a row per command, a switch per `title` button, **Sample rate** (Auto, 44.1–192 kHz), **Bit depth** (Auto, 16, 24, 32) and **Lossless** (Auto, On, Off) for a `stream` source, and [**Scrobbling**](#scrobbling) for a `scrobbler` with `scrobbling`.
- The ⚙ shows for every installed plugin. The page holds **Version** with **Export…** and **Uninstall**, then, while the plugin is on, the rows above.

## Events

```js
melo.player.on("trackChanged", ({ track }) => {})
melo.player.on("stateChanged", ({ playing, position, duration }) => {})
melo.player.on("seeked", ({ position, duration }) => {})
melo.player.on("stopped", () => {})
```

| event | payload | sent |
|---|---|---|
| `trackChanged` | `{ track }` | once a play; again during it only when a field other than `duration` changes |
| `stateChanged` | `{ playing, position, duration }` | when `playing` changes, and when a crossfade starts the next track |
| `seeked` | `{ position, duration }` | on a seek |
| `stopped` | `{}` | when no track is loaded |

`track`: `id`, `title`, `channel`, `channelId`, `duration` (seconds), `source`, `thumbnail`, `youtubeId`; `pageUrl` when the track has one; for a Library track also `album` and `albumArt`.

- `title` and `channel` are the track's own names, never the ones the Names setting shows.
- A `thumbnail`, `albumArt` or `pageUrl` on the track's source's `server` host and port is removed.
- `pageUrl` arrives without user info, query or fragment, and never for a [`privateLink`](#song-rows) track or a SoundCloud secret link (`/s-<token>`).
- Handlers run one after another; an event gets 5 s.
- A handler that throws logs `[plugin:<id>] event handler error: …`.

## The `.meloplugin` file

A ZIP of the plugin folder, at the root or under one top folder, deflate or stored, no zip64. Name it `<id>-<version>.meloplugin`.

```
manifest.json
main.js
ui/…
META-INF/checksums.json
```

`META-INF/checksums.json` lists every file outside `META-INF/` once with its SHA-256:

```json
{ "format": 1, "id": "my-plugin", "version": "0.2.0",
  "files": { "manifest.json": "9f2c…", "main.js": "41ab…" } }
```

**Export…** on the plugin's page writes one; it holds the plugin folder only, never its data, settings or secrets.

| check | limit |
|---|---|
| the file | 64 MB |
| one file, unpacked | 32 MB |
| all files, unpacked | 128 MB |
| entries | 2048 |
| folders below the plugin's root | 6 |
| a path | 255 bytes of UTF-8; no `..`, `.`, leading `/`, `\`, `:` or control character |
| `manifest.json` | 1 MB |

| refused | message |
|---|---|
| a hash, id or version that does not match, or no `checksums.json` | *The file is damaged.* |
| two paths that differ only in case | *a and A differ only in case.* |
| a link, or a Unix mode other than a file or folder | *x is a link or a special file.* |
| an ELF, PE or Mach-O file, or a `qmldir` with a `plugin` line | *x is a native library.* |
| no `manifest.json` | *Not a melo plugin.* |
| a manifest melo cannot load | the manifest's own error |
| a `version` that is not SemVer, or no `author` | *Its version must look like 0.2.0.*, *It names no author.* |
| an `id` melo ships | *melo ships \<name\>; it updates with melo.* |
| a folder named `id` already in the plugins folder | *A folder named \<id\> is already in the plugins folder.* |
| a `minMelo` newer than melo | *Needs melo \<version\> or later.* |

**Install** shows the name, version, author, `From  File`, `Signed  No` and every ⚠ line, then **Install** or **Cancel**. The plugin is installed turned off.

With the same `id` installed, the button reads **Update** (newer), **Reinstall** (same) or **Install older** (older):

- The installed folder moves to `plugin-backup/<id>/`, replacing the backup before it, and the new one takes its place.
- Its data, settings, secrets and grants stay.
- An update to a plugin that is on and asks for more shows only the new ⚠ lines; **Update** installs it and turns it on with them, **Not now** keeps the installed version.
- **Roll back** shows on the plugin's row while it fails to start after an update; it puts the backup back.
- **Uninstall** on the plugin's page deletes `plugins/<id>/` and `plugin-backup/<id>/`.

## Limits

### Timeouts

| call | limit |
|---|---|
| `search` | 10 s |
| `resolveStream` | 30 s |
| `related`, `station` | 10 s; a station batch, 10 s in all |
| `home` | 10 s |
| `match`, `identify` | 8 s |
| `played`, `liked`, `playing`, `signUrl` | 5 s |
| `event`: each event handler | 5 s |
| `check` | 15 s |
| `playedMany` | 30 s |
| `list`, `playlist` | 30 s a page |
| `playlists`, `browse` | 15 s a page |
| `libraries` | 15 s |
| `artist`, `album` | 10 s |

- A call past its limit fails with `<call> timed out`.
- `source.timeouts` sets any of these calls' limits, keyed by the call's name, from 1000 to 60000 ms.
- `melo.auth.*` and `melo.settings.set` time out after 20 s; `source.timeouts` does not change them.

### Sizes

| | limit |
|---|---|
| tracks a `search` page | 100 |
| tracks a `list`, `playlist`, `browse` or `album` page | 500 |
| rows a `related` or `station` page | 100 |
| Home shelves a page, rows a shelf | 20, 100 |
| `match` candidates | 5 |
| `continuation` | 8192 characters |
| `title`, `album`, each artist | 500 characters |
| `artists` | 50 |
| a stream source's row `id` | 256 characters |
| `thumbnail`, `pageUrl`, a signed URL | 2048 characters |
| a `text`, `secret`, `url` or `file` value | 4096 characters |

### Request caps

These apply to `match` calls and **Versions** searches, per source:

| | limit |
|---|---|
| requests in any 24 h | 1,000 |
| of those, from the background pass and pages of rows | 800 |
| background calls | one every 2 s |
| a miss, asked again | after 24 h; after 7 days in the background; after 1 min when Versions or Download opens |
| a call that fails or times out | a failed ask, never a miss: asked again after 1 min, 5 min, 15 min, then each hour |
| 3 unanswered calls in a row | the background leaves the source for 1 h, then 4 h, then 24 h; Versions and Download still ask, once a minute |

### Restarts

- A plugin process that exits is restarted up to 3 times in 60 s, then marked **crashed** until the user turns it on again.
- Until a restarted process registers its sources again, they are starting: a call fails with *\<name\> is still starting up. Try again in a moment.*
- A plugin that throws while loading, or has no default-exported `activate`, is marked **error** and not restarted.
- After a call times out, a process that does not answer melo within 3 s is killed. Its calls still out fail with `<call> timed out`, and it starts again on its next call: at once after the first kill, 10 s after the second. A third kill in 5 min marks it **crashed**. Keep long work async: a synchronous loop past its timeout gets the process killed.

### Sandbox

A plugin's `entry.sidecar` runs in its own Node process, started with `--permission` inside `melo-plugin-box`.

| | rule |
|---|---|
| files (Node) | read: the plugin folder, the data dir, melo's plugin host folder. Write: the data dir |
| files (Linux 5.13 and later, Landlock) | read: the plugin folder, melo's plugin host folder, Node's install, the system libraries. Write: the data dir |
| files (Windows AppContainer) | read: the plugin folder, melo's plugin host folder. Write: the data dir |
| processes | no child processes, worker threads or native addons; signals to its own process only |
| Linux kernel | no socket of its own without `rawNetwork`, no `io_uring`, no `ptrace` or reading another process's memory, no new namespaces |
| Windows | no network of its own without `rawNetwork`, no named pipes, no other process |
| links | a plugin folder or data dir holding a symlink or junction does not load |

- When the box is missing or cannot apply, the plugin does not start; see [Errors](#errors-and-what-to-do).
- macOS has no box: the plugin process has network access of its own. Review a plugin before you install it there.

#### QML plugins

A `ui` plugin's QML runs in its own engine inside melo, with `MeloUi` and `Plugin` as its only context properties. `Qt.labs.*`, `QtQuick.LocalStorage` and `QtQuick.Dialogs` do not import. Nothing else is contained:

- Network: any host; `network` applies to the Node process only.
- Files: `Image` and `Qt.createComponent("file:///…")` read any path.
- Native code: a directory import loads the shared object its `qmldir` names.
- melo's types: `import Melo 1.0` resolves; `Visualizer`, `VideoSurface`, `BackgroundItem`, `ParticlesItem`, `BlendRect`, `WindowShape`, `QuietTexture` and `DepthPlane` refuse to run in a plugin's engine.
- melo's window: reachable through `parent` and `Window.window.transientParent`.
- A `while(1)` in plugin QML hangs melo.
- A plugin can draw a melo-branded prompt and rename its own windows.

In AppImage builds the importable modules are the ones melo's own QML imports. See also `SECURITY.md`.

#### Network refusals

Without `rawNetwork`, a refused connection fails the `fetch` and logs `[plugin:<id>] network: refused <host:port>: <reason>`:

| reason | fix |
|---|---|
| `not in the manifest network allowlist` | add the host to `network` |
| `resolves to a local or private address` | reach a machine on the user's network with [`server`](#server) |
| `lookup failed` | check the host name |
| `connect failed` | check that the host is up |
| `too many streams` | keep at most 64 connections open |
| `bad target` | connect to a `host:port` |

## Errors and what to do

- A plugin whose manifest has an error shows *Didn't start: \<error\>. Update the plugin.* on its row and logs `[plugins] <folder> not loaded: <error>`.
- A manifest whose `apiVersion` melo does not speak ends in *Update melo.* instead.
- A missing sandbox launcher shows *Didn't start: the plugin sandbox is missing. Reinstall melo.*; a system that refuses the sandbox shows *Didn't start: this system refused the plugin sandbox. Report it.*
- A plugin that crashed too often shows *This plugin kept crashing and was stopped.*
- A plugin killed 3 times for not answering shows *This plugin stopped answering and was stopped.*

| manifest error | fix |
|---|---|
| `manifest.json missing` | add `manifest.json` to the folder |
| `manifest.json parse error: …` | fix the JSON |
| `manifest missing required field: <field> (need id/name/version/apiVersion/entry)` | add the field |
| `manifest id must be a path-safe slug ([a-z0-9_-])` | rename `id` |
| `apiVersion <n> unsupported (this melo speaks 1, 2, 3)` | set `apiVersion` to 1, 2 or 3 |
| `entry needs at least one of: sidecar, qml, definition` | add `entry.sidecar`, `entry.qml` or `entry.definition` |
| `entry.sidecar file not found: …`, `entry.definition file not found: …`, `… escapes the plugin directory: …` | point it at a file inside the folder |
| `a source plugin needs entry.sidecar or entry.definition` | add one |
| `entry.definition needs "source" in capabilities` | add `"source"` |
| `minMelo must be a version, like 0.6.0` | write a version, e.g. `0.6.0-preview` |
| `author must be a name` | a name of 1 to 100 characters |
| `homepage must be an https:// address` | use `https://` |
| `license must be an SPDX id, like MIT` | use an SPDX id |
| `icon must be a PNG at most 512 pixels a side` | resize or convert the icon |
| `sources must be { kind }`, `sources.kind must be one of service, server, scrobbler, folder, station, feed` | fix [`sources`](#the-sources-block) |
| `sources.multiInstance must be true or false`, `sources.mayBeLocal must be true or false` | use `true` or `false` |
| `sources.multiInstance needs a plugin without ui` | drop `multiInstance` or the `ui` capability |
| `capabilities: unknown capability: <x>`, `capabilities: "<x>" is reserved and not implemented` | use `source`, `events` or `ui` |
| `a source block requires "source" in capabilities` | add `"source"` |
| `source.roles: unknown role "<role>"`, `source.roles: duplicate role "<role>"`, `source.roles must be a non-empty array of roles` | list each role once |
| `source.roles: "scrobbler" needs permissions.scrobbling` | add `"scrobbling": true` |
| `source.roles: "library" needs "stream"` | add `stream` |
| `source.download must be a boolean`, `source.video must be a boolean`, `source.artistsMayBeUploaders must be a boolean`, `source.listsQuality must be a boolean`, `source.keys must be "catalogue" or "uploader"` | fix the value |
| `source.timeouts must be { … }`, `source.timeouts: unknown call "<x>"` | key it by a call in [Timeouts](#timeouts) |
| `source.timeouts.<call> must be a number of milliseconds from 1000 to 60000` | fix the value |
| `permissions.network: <entry> is not a host name` | use a host name, `*.` and a host name, or an address |
| `permissions.browserStorage: <site> is not a site this plugin's network hosts play from` | add the host to `network`, or remove the site |
| `permissions.browserStorage: <site> can never be granted`, `… is a public suffix, not a site` | remove the site |
| `permissions.intercept: unknown action: <x>` | use a [catalog](#intercepts) action |
| `permissions.server must name a text setting` | point `server` at a `text` row |
| `the ui capability requires apiVersion 3 (v2 ui.kind is not supported)` | set `apiVersion` to 3 |
| `ui declares nothing: needs windows, slots, buttons or fills` | declare one |
| `capabilities includes "ui" but there is no ui block`, `a ui block requires "ui" in capabilities` | add the other half |
| `entry.qml requires a ui block (the qml entry is the root for the declared windows)` | add a `ui` block |
| `ui.windows needs exactly one primary window (found <n>)` | set `primary` on one window |
| `ui.windows: snapTo forms a cycle: …` | break the cycle |
| `button <id>: command is not one this plugin declares: <name>` | declare the command |
| `fill <id>: shader must be a .qsb (run qsb on your .frag): …`, `fill <id>: shader file not found: …` | [bake the shader](#fills) |
| `ui.fills entries must be objects` | write each fill as `{ "id", "name", "shader" }` |
| `ui.slots: unknown slot id: <id>` | use a [slot](#slots) id |
| `command id must be a slug: <id>` | a lowercase letter, then letters or digits |
| `settings <key>: type must be one of toggle, select, slider, text, secret, url, action, file` | fix `type` |
| `settings <key>: dir must not contain a .. segment` | keep `dir` inside the data dir |
| `duplicate plugin id "<id>": also in <folders>; keep one folder` | remove the other folder (`my-plugin.bak` counts), then turn the plugin on |
| `the plugin folder contains a link (<path>); remove it to load this plugin` | replace the link with the files |
| `Needs melo <version> or later.` | update melo, or lower `minMelo` |

A [definition](#definitions)'s fault reads `<file>: <place>: <why>`; fix it at that place:

| definition fault | fix |
|---|---|
| `<file> cannot be read`, `<file> parse error: …`, `<file> is over 256 KB` | fix the file |
| `<file>: unknown field <x>`, `<file>: <place>: unknown placeholder {<x>}` | fix the name |
| `<file>: a <role> source needs <block>` | add the block |
| `<file>: a <role> source needs code: give the manifest entry.sidecar` | add `entry.sidecar`, or drop the role |
| `<file>: playing: needs "events" in the manifest's capabilities` | add `"events"` |
| `<file>: <place>: <host> is not in permissions.network` | add the host to `network` |
| `<file>: <place>: {server} needs permissions.server in the manifest` | add `permissions.server` |

At run time:

| message | where | fix |
|---|---|---|
| `[plugins] <id> failed to load: <message>` | log | fix the error `activate` threw, or `export default function activate(melo)` |
| `[plugins] <id> not started: melo-plugin-box is missing` | log | reinstall melo |
| `[plugins] <id> not started: the plugin sandbox could not be applied` | log | run melo on a kernel with seccomp |
| `[plugins] <id> not started: … contains a link (<path>); remove it to load this plugin` | log | replace the link with the files |
| `[plugins] <id> crashed too often; parked` | log | fix the crash in the `[plugin:<id>]` lines above it, then turn the plugin on |
| `[plugins] <id> stopped answering; killed, starts again on its next call` | log | end the synchronous loop that outlasts the call's timeout |
| `[plugins] <id> stopped answering 3 times in 5 min; stopped` | log | the same, then turn the plugin on |
| `<name> stopped answering. Try again in a moment.` | player | the same; the plugin starts again 10 s after its second kill |
| `melo: <host> is not in this plugin's manifest network allowlist` | `fetch` | add the host to `network` |
| `melo: <protocol> URLs are not available to this plugin` | `fetch` | use `https` |
| `melo: <module> is not available to this plugin` | import | use an allowed builtin |
| `melo: <module> is not available to this plugin (rawNetwork is not granted)` | import | declare `rawNetwork`, or use `fetch` |
| `melo: WebSocket is not available to this plugin (rawNetwork is not granted)` | `WebSocket` | declare `rawNetwork` |
| `[plugin:<id>] network: refused <host:port>: <reason>` | log | see [Network refusals](#network-refusals) |
| `melo: resolveStream returned a local or private address: <host>` | play | stream from a public host or your `server` |
| `melo: resolveStream returned a file outside the plugin's folder and data dir` | play | move the file |
| `melo: the server's name did not resolve: <host>` | play | check the user's server URL |
| `<name> is turned off. Turn it on in Settings → Sources.` | player | turn the source on |
| `<name> isn't running. Check it in Settings → Sources.` | player | read the row's error |
| `No answer from <host>.` or `No answer.` | search | answer `search` within its timeout, or raise `source.timeouts` |
| `Crashed.` | search | fix the exit in the `[plugin:<id>]` lines |
| `Not running.` | search | read the row's error |
| `<name> is still starting up. Try again in a moment.` | player | wait for `activate` to finish |
| `<name> stopped and is starting again. Try again in a moment.` | player | fix the exit in the `[plugin:<id>]` lines |
| `The plugin for <name> isn't installed.` | player | put the plugin's folder back |
| `<name> didn't answer.` | player | answer `resolveStream` within its timeout, or raise `source.timeouts` |
| `<name> is waiting for the keyring. Unlock it, then try again.` | player | unlock the system keyring |
| `<name> needs the scrobbling permission. Turn on Scrobbling in Settings → Sources.` | log | turn on [**Scrobbling**](#scrobbling) |

## Plugins from a folder

- **Settings → Plugins → Load folder…** runs the plugin in the folder you pick, the folder holding `manifest.json`. It loads turned off. Its page shows `Folder` with the path.
- **Reload** on that plugin's page reads its manifest again and starts it again; grants, settings and data stay. A manifest asking for more turns it off with the new ⚠ lines until you turn it on again.
- **Remove** on a loaded folder's page forgets it; its files stay.

### Create source

- **Create plugin…** on the Plugins tab, or **Create source…** last on **Add source…**, writes a plugin to `<id>/` in the folder you choose (default `~/melo-plugins`).
- The steps are **Connect**, then **Search**, **Suggestions**, **Stream** and **Scrobble** for the roles picked, then **Save**. Click a step already visited in the trail to go back to it; with **Edit…**, any step.
- **Connect** holds the roles, Name, Network, Sign-in with its test values, and Check.
- The roles are any mix of Search, Stream, Suggestions, Stations, Match and Scrobble, at least one. **Create scrobbler…** on **Add scrobbler…** starts with Scrobble alone.
- Scrobble adds the `scrobbler` role and the `scrobbling` permission.
- With Network **Server**, **Default address** is optional and becomes the Server row's `default`; it must be an `http(s)://` address.
- A **Default address** whose server publishes an OpenAPI description (`rel="service-desc"`, or `/openapi.json` and the usual paths) fills **Found on server** in Search and Stream; JSON only, within 5 s, at most 2 MB.
- A 401 asking for `Basic` shows **Sign-in asked** User and password, and `Bearer` Token, and sets **Sign-in** to it until you pick one. A server that asks for neither shows no row.
- Picking an address in **Found on server** fills **Address**, its search words as `{query}` and its id as `{id}`.
- **Sign-in** picks None, API key, Token, User and password, Sign-in request, Salted token (`subsonic` in `source.json`) or, with Network **Hosts**, From your browser (`browser`). The values **Try** signs in with sit under **Test sign-in**; they are not written.
- With Network **Server**, **Test server** is the first of them: Default address, or Other with its own box; with no Default address, the box alone.
- **From your browser**: pick the **Site** (a listed host, its domain, or `www.` and the domain), press **Open sign-in page**, sign in there, then press **Signed in**. Click a cookie or storage name; **Sends as** is Cookie, or Header with **Header** and **Prefix**. A browser whose reading is off reads `Reading <browser> is off.` with **Allow**.
- **Hosts** takes host names, e.g. `api.example.com *.example.com`; a pasted address gives its host.
- **Check** signs in as Add source does, once the sign-in's test values are filled. Under its **More…**, pick **Valid from**, **Account from** and **Server name from**; Valid from reading false is a refused sign-in. A failed Check ends `Check the sign-in.` or `Check the address.`
- Check and each request step take a request: **Address** with its query string, **Answer**, and under **More…** Method, Headers (one `Name: value` a line) and Body (POST and PUT). Addresses start with `{server}` or `https://`.
- Paste a working address into **Address**: the server's address becomes `{server}`, the sign-in's own pairs go, the search words become `{query}`, and on Stream the id `{id}` (on Suggestions `{copy.id}`).
- A pasted address with `u` and `t`/`s`, `p` or `apiKey` sets **Sign-in** to Salted token and fills the test user and password.
- **Try** runs as you type and on Enter in a test box (Test query, Test ID), within 60 s: `No answer within 60 s.` With **Pages** set it asks for 5 rows; without, it shows the first 256 KB. A host the plugin does not list fails; **Add host** adds it, **Add \*.\<site\>** its site's hosts.
- **Timeout** under each step's **More…** is that step's limit, 1 to 60 s; empty is melo's own limit. A Try slower than a fifth of melo's limit sets it to 3× the slowest Try's time or 2× melo's limit, whichever is higher, rounded up to a second, at most 60 s; later Tries only raise it; a value you typed stays.
- A Try slower than a Timeout you set reads `No answer within <n> s.`; **Raise to <n> s** sets 3× the Try's time and tries again.
- **Create** and **Save** write each Timeout into `source.timeouts`: Search to `search` (and `match` with Match), Suggestions to `related` (and `station` with Stations), Stream to `resolveStream`, Scrobble to `played`, `event` and `liked` (and `playedMany` above 30 s), Check to `check`. A Timeout at melo's own limit is left out.
- Each step's Try checks only that step's block; **Create** checks every step and opens the first with a problem.
- Search's address needs `{query}`, Stream's `{id}`: `Add {query} to the address.`, `Add {id} to the address.`
- Without a test value the sign-in needs, Try sends nothing and reads `No test user set.` (or password, API key, token, server); **Sign-in** goes to Connect.
- Stream and Suggestions ask for the **Test ID**, else the first row of Search's last Try; with neither, Try sends nothing and reads `Search found no songs; enter a Test ID.`
- An answer in another format than **Answer** reads `The answer is XML.` (or JSON, HTML); **Use XML** switches to it. A failed answer shows the server's own message, `Server: <message>`.
- Stream in **Address** form lists the web addresses in Search's first row under **From the answer**, audio ones first; choosing one sets the address to `{row.<path>}`.
- Stream's Try reads the stream's first 4 KB: `200 · audio/mpeg · 3.4 MB · 0:40`. An answer that is not audio, video or an HLS/DASH manifest reads `The answer is JSON, not audio.` and offers no **Play**.
- Stream's **Play** plays the Test ID's song for 10 s, then returns to the song that was playing. A failed play shows on Stream.
- A play refused for a host the plugin does not list offers **Edit plugin**.
- A JSON or XML answer fills Rows, ID, Title, Artists, Album, Length, Picture (the image) and Link by name. Type a path or template in any field (`{server}/rest/getCoverArt.view?id={row.coverArt}`), pick one from its list, or click a value in the answer. A field reads `Empty in the answer; pick another field.` or `Not in the answer.` when it finds nothing. The first three rows show as melo will show them, with the fields it dropped.
- A JSON answer with a `next`, `cursor`, `offset`, `start` or `page` field sets **Pages**, and the address takes `{cursor}`, `{offset}` or `{page}`, and `{limit}`.
- Search's fields are the song fields of every step that lists songs. Suggestions map only their **Rows**; **Different fields here** gives them their own, starting from Search's.
- Scrobble starts with a ListenBrainz body. **Now playing** takes a request sent when a song starts. Scrobble's **Try** shows the request for a song, then for one with no album and one with no artist; **Send** sends one real play, after a confirm.
- **Save** shows the plugin's name, roles, network and sign-in, the roles left to code, and the folder; **Create** writes it, and the same page shows its ID and offers Open folder, Edit code, Reload and Done.
- The ID is the name's lowercase letters, digits and dashes, a dash and 6 hex characters, e.g. `my-navidrome-3f9a1c`. It never changes.
- A role set to **Code** gets a stub in `main.js`; the others go in `source.json`.
- **Edit…** on a definition plugin's page opens its `source.json` in the same steps; **Save** writes it back and reloads the plugin. Suggestions whose fields match Search's open as Search's. **Edit code** writes `main.js` when the plugin has none and opens it.
- For `home`, `identify`, `list` or a window, add them to the plugin by hand; see [Calls melo makes](#calls-melo-makes) and [The ui block](#the-ui-block).
- **Create** adds the plugin turned on, its permissions granted, as a source and, with Scrobble, a scrobbler. Its test values (Test server, user, password, token, API key) become its settings; the plugin's folder and its export hold none. **Source** and **Scrobbler** on the same page read On; ⚙ opens its page.

**Create plugin…** writes:

```
my-service-3f9a1c/
  plugin/               the plugin: the folder Load folder… takes
    manifest.json
    source.json         the roles done by request
    main.js             one stub per role set to Code
  melo-kit/              the test kit
  test/contract.test.js
  package.json
  README.md
  .gitignore
```

- A `stream` stub throws `no stream for <id>`; every other stub answers empty.
- Run the tests with `npm test` (or `node --test`) in the folder; they need Node 22 or later and come with the folder in `melo-kit/`.
- `npm run pack`, or **Export…** on the plugin's page, writes its `.meloplugin`.

## Checking and debugging

```bash
./scripts/qmllint-plugins.sh ~/.config/melo
```

- Runs `qmllint` (`qmllint-qt6` or `qmllint`) on the `.qml` files one or two folders deep in each plugin under `<dir>/plugins/`.
- Fails on any diagnostic except `Unqualified access` on `Plugin` and `MeloUi`.
- A pass does not run your QML: binding loops, a `TypeError` in a handler, a misspelled `MeloUi` member and wrong drawing all pass. Run your QML to test it.

melo copies its stderr to `<config>/logs/melo.log`.

| from | how |
|---|---|
| plugin process | `[plugin:<id>]` lines; a load failure's stack included |
| melo about a plugin | `[plugins] <id> …` lines |
| `ui` QML | start melo with `QT_FORCE_STDERR_LOGGING=1 QT_LOGGING_RULES="qml.debug=true" melo` |

- `console.log`, `console.warn` and `console.error` from QML print as `qml: <message>`; `console.warn` and `console.error` need only `QT_FORCE_STDERR_LOGGING=1`.
- `[plugin:<id>]` lines from QML are engine diagnostics: parse errors, binding errors, `ReferenceError`.
- `QT_LOGGING_RULES="*.debug=true"` also prints `qt.qpa.*`.
