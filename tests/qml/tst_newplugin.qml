import QtQuick
import QtTest
import "../../src/qml/components/newplugin.js" as NP

TestCase {
    name: "NewPlugin"

    function draft(patch) { return NP.edit(NP.start("/home/anna/melo-plugins"), patch || {}) }

    readonly property var ia: ({
        format: 1,
        errors: [{ when: { path: "error" }, message: "error" }],
        search: {
            request: { url: "https://archive.org/advancedsearch.php",
                       query: { q: "({query}) AND collection:georgeblood AND mediatype:audio", "fl[]": ["identifier", "title", "creator"],
                                rows: "{limit}", page: "{page}", output: "json" } },
            rows: { each: "response.docs[]", id: "identifier", title: "title", artists: "creator",
                    thumbnail: "https://archive.org/services/img/{row.identifier}", pageUrl: "https://archive.org/details/{row.identifier}" },
            pages: { type: "page", limit: 50, first: 1, total: "response.numFound" }
        },
        stream: {
            request: { url: "https://archive.org/metadata/{id}" },
            errors: [{ when: { path: "files", missing: true }, missing: true }],
            pick: "files[format=Flac][0] | files[format=VBR MP3][0]",
            url: "https://archive.org/download/{id}/{pick.name}",
            pageUrl: "https://archive.org/details/{id}",
            duration: { path: "pick.length", unit: "s" },
            quality: { codec: { path: "pick.format", map: { Flac: "flac", "VBR MP3": "mp3" } }, bitrate: { path: "pick.bitrate", number: true } }
        }
    })
    readonly property var iaManifest: ({ id: "great-78", name: "Great 78", source: { roles: ["catalogue", "stream"] },
                                          permissions: { network: ["archive.org"] }, settings: [] })
    readonly property var subsonic: ({
        format: 1, base: "{server}/rest",
        auth: { type: "subsonic", user: "{setting.user}", password: "{setting.password}", apiKey: "{setting.apiKey}" },
        errors: [{ when: { path: "subsonic-response.status", is: "failed" }, message: "subsonic-response.error.message",
                   signedOut: { path: "subsonic-response.error.code", "in": [40, 41, 44] } }],
        pictures: { path: "{base}/getCoverArt" },
        search: { request: { url: "{base}/search3", query: { query: "{query}", songCount: "{limit}", songOffset: "{offset}" } },
                  rows: { each: "subsonic-response.searchResult3.song[]", id: "id", title: "title", artists: "artists[].name | artist",
                          album: "album", duration: { path: "duration", unit: "s" }, thumbnail: "{base}/getCoverArt?id={row.coverArt}&size=600",
                          isrc: "isrc[0]", mbid: "musicBrainzId" },
                  pages: { type: "offset", limit: 50 } },
        stream: { request: { url: "{base}/getSong", query: { id: "{id}" } }, url: "{base}/stream?id={id}&format=raw&maxBitRate=0",
                  signed: true, check: "range", ext: "subsonic-response.song.suffix",
                  duration: { path: "subsonic-response.song.duration", unit: "s" } },
        check: { request: { url: "{base}/ping" }, account: "{setting.user}" }
    })
    readonly property var subsonicManifest: ({ id: "nd", name: "Navidrome", source: { roles: ["catalogue", "stream"] },
                                                permissions: { server: "server" },
                                                settings: [{ key: "server", type: "text" }, { key: "user", type: "text" }] })

    function test_steps() {
        compare(NP.steps(draft()), ["connect", "search", "stream", "save", "done"])
        compare(NP.steps(draft({ roles: ["scrobbler"] })), ["connect", "scrobble", "save", "done"])
        compare(NP.steps(NP.toggleRole(draft(), "suggestions", true)), ["connect", "search", "suggest", "stream", "save", "done"])
        compare(NP.next(draft({ roles: ["scrobbler"] })), "scrobble")
        compare(NP.back(draft({ step: "save" })), "stream")
        compare(NP.back(draft()), "")
        compare(NP.lastStep(draft()), "save")
        compare(NP.partsOf(draft()), ["roles", "name", "address", "signin", "check"])
        compare(NP.pageOf("roles"), "connect")
        compare(NP.partsOf(draft({ step: "save" })), ["folder"])
        compare(NP.pageOf("check"), "connect")
        compare(NP.pageOf("signin"), "connect")
        compare(NP.pageOf("search"), "search")
        const p = NP.rowProblems(draft({ step: "connect", hosts: "bad host!" }), [])
        compare([p.name, p.id, p.hosts], ["Enter a name.", undefined, "bad is not a host name."])
        compare(p["url:check.request"], undefined)
        compare(NP.rowProblems(draft({ step: "save", folder: "" , folderPicked: true }), []).folder, "Choose a folder.")
        const e = NP.fromDefinition(iaManifest, ia)
        compare(e.step, "connect")
        compare(NP.steps(e), ["connect", "search", "stream", "save", "done"])
        compare(NP.partsOf(e), ["address", "signin", "check"])
        compare(NP.partsOf(NP.edit(e, { step: "save" })), [])
    }

    function test_trail() {
        let d = NP.start("", "")
        compare(NP.trail(d).map((t) => t.label), ["Connect", "Search", "Stream", "Save"])
        compare(NP.trail(d).map((t) => t.open), [true, false, false, false])
        d = NP.edit(d, { step: "search" })
        d = NP.edit(d, { step: "connect" })
        compare(NP.trail(d).map((t) => t.open), [true, true, false, false])
        compare(NP.trail(NP.fromDefinition(iaManifest, ia)).map((t) => t.open), [true, true, true, true])
    }

    function test_check() {
        compare(server({ auth: "subsonic" }).check.request.url, "")
        compare(NP.CHECK_FIELDS.map((f) => f[1]), ["Valid from", "Account from", "Server name from"])
        compare(NP.checkFix({ error: "Navidrome: Wrong username or password" }), "signin")
        compare(NP.checkFix({ error: "X: no answer", setting: "server" }), "address")
        compare(NP.checkFix({ error: "Server: 404 Not Found" }), "address")
        compare(NP.AUTHS.map((a) => a.label), ["None", "API key", "Token", "User and password", "Sign-in request", "Salted token", "From your browser"])
        compare(NP.authsFor(draft({ network: "hosts" })).length, 7)
        compare(NP.authsFor(draft({ network: "server" })).map((a) => a.value).indexOf("browser"), -1)
        compare(NP.summary(server({ name: "Navi", auth: "subsonic" })),
                [["Name", "Navi"], ["Roles", "Search, Stream"], ["Network", "http://127.0.0.1:47489"], ["Sign-in", "Salted token"]])
        compare(NP.summary(server({ name: "Navi", auth: "subsonic", id: "navi-3f9a1c" })).pop(), ["ID", "navi-3f9a1c"])
    }

    function test_noIdUntilCreate() {
        let d = draft({ name: "Café Radio" })
        compare(d.id, "")
        compare(NP.options(d).id, undefined)
        compare(d.folder, "/home/anna/melo-plugins")
        d = NP.picked(d, "/srv/code/")
        compare(d.folder, "/srv/code")
        d = NP.edit(d, { name: "Other" })
        compare(d.folder, "/srv/code")
        compare(NP.tryAsk(d, "suggest", [{ id: "a1", title: "T", artists: ["A"] }]).song.copy.source, "draft")
    }

    function test_editKeepsId() {
        const e = NP.fromDefinition(iaManifest, ia)
        compare(e.id, "great-78")
        compare(NP.options(NP.edit(e, { name: "Other" })).id, "great-78")
        compare(NP.summary(e).pop(), ["ID", "great-78"])
    }

    function test_problemsAtTheirRows() {
        compare(NP.problem(NP.toggleRole(NP.toggleRole(draft(), "catalogue", false), "stream", false), []), "Pick a role.")
        compare(NP.problem(draft({ step: "roles", roles: ["scrobbler"] }), []), "")
        compare(NP.problem(draft({ step: "roles", roles: [] }), []), "Pick a role.")
        compare(NP.rowProblems(draft({ step: "name" }), []), { name: "Enter a name." })
        compare(NP.problem(draft({ step: "name", name: "SoundCloud" }), [{ id: "soundcloud" }]), "")
        compare(NP.rowProblems(draft({ step: "address", hosts: "api.example.com, bad_host" }), []), { hosts: "bad_host is not a host name." })
        compare(NP.problem(draft({ step: "address" }), []), "")
        compare(NP.rowProblems(draft({ step: "address", network: "server", address: "nas:4533" }), []),
                { address: "nas:4533 is not an http(s) address." })
        compare(NP.problem(NP.edit(NP.start(""), { step: "folder" }), []), "Choose a folder.")
        let d = draft({ step: "search", network: "server" })
        compare(NP.rowProblems(d, [])["url:search.request"], "Enter an address.")
        d = NP.setAt(d, "search.request", { url: "{server}/search?q={qeury}" })
        compare(NP.rowProblems(d, [])["url:search.request"], "{qeury} is not a placeholder here.")
        d = NP.setAt(d, "search.request", { url: "{server}/search", query: [{ name: "q", value: "{query}" }, { name: "", value: "x" }] })
        compare(NP.rowProblems(d, [])["url:search.request"], undefined)
        compare(NP.rowProblems(d, [])["query:search.request:1"], "Enter a name.")
        compare(NP.rowProblems(d, [])["rows.each"], "Try, then pick the list of songs.")
        compare(NP.rowProblems(NP.setAt(draft({ step: "search" }), "search.request", { url: "{server}/x" }), [])["url:search.request"],
                "{server} needs Network: Server.")
        d = NP.setAt(draft({ step: "scrobble", roles: ["scrobbler"] }), "played", { url: "https://api.example.com/1/submit", body: "{ nope" })
        verify(NP.rowProblems(d, [])["body:played"].indexOf("Not JSON") === 0)
        d = NP.setAt(d, "played", { body: "{\"t\": \"{song.title}\"}" })
        compare(NP.rowProblems(d, [])["body:played"], undefined)
        compare(NP.rowProblems(NP.setAt(d, "played", { method: "GET" }), [])["body:played"], "Pick POST or PUT for a body.")
    }

    function test_roles() {
        compare(NP.KINDS, undefined)
        compare(NP.start("").kind, undefined)
        compare(NP.options(draft({ name: "A" })).ui, "none")
        compare(NP.ROLES.map((r) => r[1]), ["Search", "Stream", "Suggestions", "Stations", "Match", "Scrobble"])
        compare(NP.start("", "scrobbler").roles, ["scrobbler"])
        compare(NP.start("").roles, ["catalogue", "stream"])
    }

    function test_signInFollowsRolesAndNetwork() {
        compare(draft().auth, "none")
        compare(draft({ roles: ["scrobbler"] }).auth, "token")
        compare(draft({ network: "server" }).auth, "password")
        compare(draft({ network: "server", auth: "token" }).auth, "token")
        const key = draft({ auth: "key" })
        compare([key.sendAs, key.authName, key.authValue], ["query", "api_key", "{setting.apiKey}"])
        compare(NP.authRows(draft({ auth: "subsonic" })).map((r) => r[0]), ["user", "password", "apiKey"])
        compare(NP.trySettings(draft({ network: "server", address: "http://nas:4533", auth: "password", trial: { password: "pw" } })),
                { server: "http://nas:4533", user: "", password: "pw" })
    }

    function test_roleOrder() {
        compare(NP.toggleRole(draft(), "scrobbler", true).roles, ["catalogue", "stream", "scrobbler"])
        compare(NP.toggleRole(NP.toggleRole(draft(), "matcher", true), "suggestions", true).roles,
                ["catalogue", "stream", "suggestions", "matcher"])
    }

    function test_definition() {
        let d = draft({ name: "Great 78", hosts: "archive.org" })
        compare(NP.options(d), { name: "Great 78", roles: ["catalogue", "stream"], ui: "none",
                                 network: "archive.org", server: "no", login: "none" })
        d = NP.setAt(d, "search.request", { url: "https://archive.org/advancedsearch.php",
                                            query: [{ name: "q", value: "{query}" }, { name: "fl[]", value: "identifier" },
                                                    { name: "fl[]", value: "title" }, { name: "output", value: "json" }] })
        compare(NP.definition(d).search, { request: { url: "https://archive.org/advancedsearch.php",
                                                      query: { q: "{query}", "fl[]": ["identifier", "title"], output: "json" } } })
        d = NP.setAt(d, "search.rows", { each: "response.docs[]", id: "identifier", title: "title", artists: "creator[0]" })
        d = NP.setAt(d, "search", { pages: "page" })
        compare(NP.definition(d).search.rows, { each: "response.docs[]", id: "identifier", title: "title", artists: "creator[0]" })
        compare(NP.definition(d).search.pages, { type: "page", limit: 50, first: 1 })
        d = NP.setAt(d, "stream", { form: "request", url: "https://archive.org/download/{id}/{pick.name}", pick: "files[0]",
                                    duration: "pick.length" })
        d = NP.setAt(d, "stream.request", { url: "https://archive.org/metadata/{id}" })
        compare(NP.definition(d).stream, { url: "https://archive.org/download/{id}/{pick.name}",
                                           request: { url: "https://archive.org/metadata/{id}" }, pick: "files[0]",
                                           duration: { path: "pick.length", unit: "s" } })
        compare(NP.options(d).login, "none")
        compare(Object.keys(NP.options(d).definition), ["format", "search", "stream"])
        compare(NP.definition(NP.setAt(d, "code", { stream: "code" })).stream, undefined)
        const tok = NP.edit(d, { auth: "token" })
        compare(NP.definition(tok).auth, { type: "header", name: "Authorization", value: "Bearer {setting.token}" })
        const sub = NP.setAt(NP.edit(draft({ network: "server" }), { auth: "subsonic" }), "stream", { url: "{server}/rest/stream?id={id}" })
        compare(NP.definition(sub).stream, { url: "{server}/rest/stream?id={id}", signed: true })
    }

    function test_suggestions() {
        let d = NP.toggleRole(NP.toggleRole(draft({ network: "server", auth: "subsonic", name: "Nd" }), "suggestions", true), "stations", true)
        compare(NP.steps(d), ["connect", "search", "suggest", "stream", "save", "done"])
        verify(NP.byRequest(d, "stations"))
        compare(NP.trail(d)[2].label, "Suggestions")
        d = NP.setAt(NP.edit(d, { step: "suggest" }), "related.request", { url: "{server}/rest/getSimilarSongs2?id={qeury}" })
        compare(NP.rowProblems(d, [])["url:related.request"], "{qeury} is not a placeholder here.")
        d = NP.setAt(d, "related.request", { url: "{server}/rest/getSimilarSongs2", query: [{ name: "id", value: "{copy.id}" }, { name: "count", value: "{limit}" }] })
        compare(NP.rowProblems(d, [])["url:related.request"], undefined)
        d = NP.pick(d, "suggest", "each", "subsonic-response.similarSongs2.song", "json")
        d = NP.pick(d, "suggest", "id", "subsonic-response.similarSongs2.song[0].id", "json")
        d = NP.pick(d, "suggest", "title", "subsonic-response.similarSongs2.song[0].title", "json")
        compare(NP.definition(d).related, { request: { url: "{server}/rest/getSimilarSongs2", query: { id: "{copy.id}", count: "{limit}" } },
                                            rows: { each: "subsonic-response.similarSongs2.song[]", id: "id", title: "title" } })
        compare(NP.tryAsk(NP.setAt(d, "related", { testId: "s1" }), "suggest", []),
                { step: "related", song: { title: "", artists: [], copy: { source: "draft", id: "s1" } } })
        compare(NP.tryAsk(d, "suggest", [{ id: "a1", title: "T", artists: ["A"] }]).song.copy, { source: "draft", id: "a1" })
        const coded = NP.setAt(d, "code", { suggestions: "code" })
        verify(!NP.byRequest(coded, "stations"))
        compare(NP.definition(coded).related, undefined)
        const m = { id: "nd", source: { roles: ["catalogue", "stream", "recommender"] }, permissions: { server: "server" }, settings: [] }
        compare(JSON.stringify(NP.definition(NP.fromDefinition(m, NP.definition(d)))), JSON.stringify(NP.definition(d)))
    }

    function test_scrobbleBody() {
        let d = NP.setAt(draft({ roles: ["scrobbler"], hosts: "api.listenbrainz.org" }), "played", {
            url: "https://api.listenbrainz.org/1/submit-listens",
            body: JSON.stringify({ listen_type: "single", payload: [{ listened_at: "{play.atSeconds}", track_metadata: { track_name: "{song.title}" } }] }) })
        compare(NP.definition(d).played.request.method, "POST")
        compare(NP.definition(d).played.request.body.payload[0].listened_at, "{play.atSeconds}")
        compare(NP.definition(d).playedMany, undefined)
        d = NP.edit(d, { many: "on" })
        compare(NP.definition(d).playedMany.request.body.payload,
                { each: "plays", as: { listened_at: "{play.atSeconds}", track_metadata: { track_name: "{song.title}" } } })
        compare(NP.tryAsk(d, "played", [{ id: "x", title: "Blue Moon", artists: ["A"], duration: 200 }]),
                { step: "played", song: { title: "Blue Moon", artists: ["A"], album: undefined, duration: 200 }, also: NP.SPARSE_SONGS })
        verify(NP.SPARSE_SONGS.some((x) => !x.album && x.artists.length === 0))
    }

    function test_treeAndPick() {
        const tree = { k: "", t: "object", p: "", c: [
            { k: "response", t: "object", p: "response", c: [
                { k: "numFound", t: "number", v: "155", p: "response.numFound" },
                { k: "docs", t: "list", p: "response.docs", n: 2, c: [
                    { k: "0", t: "object", p: "response.docs[0]", c: [
                        { k: "identifier", t: "string", v: "78_blue", p: "response.docs[0].identifier" },
                        { k: "creator", t: "list", p: "response.docs[0].creator", n: 2, c: [
                            { k: "0", t: "string", v: "CHIEMI ERI", p: "response.docs[0].creator[0]" },
                            { k: "1", t: "string", v: "Lorenz Hart", p: "response.docs[0].creator[1]" }] }] },
                    { k: "1", t: "object", p: "response.docs[1]", c: [
                        { k: "identifier", t: "string", v: "78_other", p: "response.docs[1].identifier" }] }] }] }] }
        compare(NP.treePaths(tree).map((o) => o.value), ["", "response.numFound", "response.docs[0].identifier", "response.docs[0].creator[0]"])
        compare(NP.firstValue(tree, "response.docs[]", "https://a.example/{row.identifier}.jpg"), "https://a.example/78_blue.jpg")
        compare(NP.firstValue(tree, "response.docs[]", "https://a.example/{row.nope}.jpg"), null)
        let rows = NP.flatten(tree, {})
        compare(rows.map((r) => r.key), ["response", "numFound", "docs", "0", "identifier", "creator", "1"])
        compare(rows[2], { depth: 1, key: "docs", value: "[2]", path: "response.docs", type: "list", canOpen: true, open: true, more: 0 })
        compare([rows[5].open, rows[6].open], [false, false])
        rows = NP.flatten(tree, NP.toggled({}, rows[2]))
        compare(rows.map((r) => r.key), ["response", "numFound", "docs"])
        compare(NP.fieldsFor("search", { type: "list", path: "response.docs" }, "json").map((f) => f[1]), ["Rows"])
        compare(NP.fieldsFor("search", { type: "object", path: "response.docs[0]" }, "json").map((f) => f[1]), ["Rows"])
        compare(NP.fieldsFor("search", { type: "string", path: "response.docs[0].identifier" }, "json").map((f) => f[1]),
                ["ID", "Title", "Artists", "Album", "Length", "Picture", "Link"])
        let d = NP.pick(draft(), "search", "each", "response.docs", "json")
        compare(d.search.rows.each, "response.docs[]")
        d = NP.pick(d, "search", "id", "response.docs[0].identifier", "json")
        compare(d.search.rows.id, "identifier")
        d = NP.pick(d, "search", "artists", "response.docs[0].creator[1]", "json")
        compare(d.search.rows.artists, "creator[]")
        compare(NP.firstValue(tree, d.search.rows.each, "identifier"), "78_blue")
        compare(NP.firstValue(tree, d.search.rows.each, "creator[0]"), "CHIEMI ERI")
        compare(NP.firstValue(tree, d.search.rows.each, "nothing"), null)
        compare(NP.firstValue(tree, d.search.rows.each, "nothing | identifier"), "78_blue")
        d = NP.pick(d, "stream", "pick", "files[1]", "json")
        compare(d.stream.pick, "files[1]")
        d = NP.pick(d, "stream", "duration", "files[1].length", "json")
        compare(d.stream.duration, "pick.length")
        compare(NP.rowsPath("/rss/channel/item[2]", "xml"), "/rss/channel/item")
        compare(NP.relative("/rss/channel/item", "/rss/channel/item[2]/title", "xml"), "title")
        compare(NP.rowsPath("html > body > ul > li:nth-of-type(2)", "html"), "html > body > ul > li")
        compare(NP.relative("html > body > ul > li", "html > body > ul > li:nth-of-type(2) > a@href", "html"), "> a@href")
    }

    function test_editKeepsTheDefinition() {
        for (const x of [[ia, iaManifest], [subsonic, subsonicManifest]]) {
            const d = NP.fromDefinition(x[1], x[0])
            compare(JSON.stringify(NP.definition(d), null, 2), JSON.stringify(x[0], null, 2))
        }
        const d = NP.fromDefinition(subsonicManifest, subsonic)
        compare([d.network, d.auth, d.search.rows.duration, d.stream.form, d.check.account], ["server", "subsonic", "duration", "request", "{setting.user}"])
        const changed = NP.definition(NP.setAt(d, "search.rows", { album: "" }))
        compare(changed.search.rows.album, undefined)
        compare(changed.search.rows.isrc, "isrc[0]")
        compare(changed.errors, subsonic.errors)
        const made = NP.setAt(NP.setAt(draft({ hosts: "archive.org" }), "search.request", { url: "https://archive.org/s" }),
                              "search.rows", { each: "docs[]", id: "id", title: "t" })
        compare(JSON.stringify(NP.definition(NP.fromDefinition({ source: { roles: ["catalogue", "stream"] }, permissions: { network: ["archive.org"] } },
                                                               NP.definition(made)))), JSON.stringify(NP.definition(made)))
    }

    function test_mayBeLocal() {
        compare(draft().mayBeLocal, false)
        compare(NP.options(draft({ network: "server" })).local, undefined)
        compare(NP.options(draft({ network: "server", mayBeLocal: true })).local, "yes")
        compare(NP.options(draft({ network: "hosts", hosts: "a.example", mayBeLocal: true })).local, undefined)
        compare(NP.fromDefinition(Object.assign({ sources: { mayBeLocal: true } }, subsonicManifest), subsonic).mayBeLocal, true)
        compare(NP.fromDefinition(subsonicManifest, subsonic).mayBeLocal, false)
    }

    function test_streamStatus() {
        compare(NP.streamStatus({ stream: { duration: 40 }, probe: { status: 206, type: "audio/mpeg; charset=x", bytes: 3565158 } }), "206 · audio/mpeg · 3.4 MB · 0:40")
        compare(NP.streamStatus({ stream: {}, probe: { status: 200, type: "audio/ogg", bytes: 52000 } }), "200 · audio/ogg · 51 KB")
        compare(NP.streamStatus({ probe: { error: "The stream didn't answer." } }), "")
        compare(NP.streamStatus({ status: 200 }), "")
    }

    function test_adopted() {
        const d = server({ auth: "password", trial: { user: "anna", password: "pw-secret" } })
        compare(NP.instanceSettings(d), { server: "http://127.0.0.1:47489", user: "anna", password: "pw-secret" })
        compare(NP.instanceSettings(draft({ auth: "key", trial: { apiKey: "" } })), {})
        const written = JSON.stringify(NP.options(d))
        verify(written.indexOf("pw-secret") < 0 && written.indexOf("anna") < 0)
        compare(NP.adoptGrants(draft()), null)
        compare(NP.adoptGrants(draft({ roles: ["scrobbler"] })), { scrobbling: true })
        compare(NP.adoptGrants(draft({ roles: ["catalogue", "scrobbler"] })), { scrobbling: true, source: true })
    }

    function test_testValuesShown() {
        verify(!NP.testValuesShown(draft()))
        verify(NP.testValuesShown(draft({ network: "server" })))
        for (const auth of ["key", "token", "password", "login", "subsonic"])
            verify(NP.testValuesShown(draft({ auth: auth })))
        verify(!NP.testValuesShown(draft({ hosts: "a.example.com", auth: "browser" })))
    }

    function tree(v) {
        const node = (k, x, p) => {
            if (Array.isArray(x)) return { k: k, t: "list", p: p, n: x.length, c: x.slice(0, 3).map((y, i) => node(String(i), y, p + "[" + i + "]")) }
            if (x !== null && typeof x === "object") return { k: k, t: "object", p: p, c: Object.keys(x).map((key) => node(key, x[key], p ? p + "." + key : key)) }
            return { k: k, t: typeof x === "string" ? "string" : typeof x === "number" ? "number" : typeof x === "boolean" ? "bool" : "null", v: String(x), p: p }
        }
        return node("", v, "")
    }
    readonly property var navidrome: ({ "subsonic-response": { status: "ok", version: "1.16.1", type: "navidrome", openSubsonic: true, searchResult3: { song: [
        { id: "74H4O2R1kMmKDjCQuDwOnm", parent: "5EAxjEKFkkdzpEbkRD6DZy", isDir: false, title: "Quiet Room", album: "東京の夜", artist: "テスト楽団", track: 2,
          year: 2026, genre: "Test", coverArt: "mf-74H4O2R1kMmKDjCQuDwOnm", size: 2590333, contentType: "audio/flac", suffix: "flac", duration: 40,
          bitRate: 516, path: "テスト楽団/東京の夜/02 - Quiet Room.flac", albumId: "5EAxjEKFkkdzpEbkRD6DZy", artistId: "7rpLhKGsQXJS5PQpgsHTAB",
          isrc: [], genres: [{ name: "Test" }], artists: [{ id: "7rpLhKGsQXJS5PQpgsHTAB", name: "テスト楽団" }], displayArtist: "テスト楽団",
          albumArtists: [{ id: "7rpLhKGsQXJS5PQpgsHTAB", name: "テスト楽団" }], contributors: [], moods: [] }] } } })
    readonly property var jellyfin: ({ Items: [{ Name: "Quiet Room", ServerId: "1877005e2b1748c0b95a5a95e95421aa", Id: "2c78a366ac10c88768528300851147d6",
        HasLyrics: false, Container: "flac", RunTimeTicks: 400000000, ProductionYear: 2026, IndexNumber: 2, IsFolder: false, Type: "Audio",
        UserData: { PlaybackPositionTicks: 0, PlayCount: 0, IsFavorite: false, Played: false }, Artists: ["テスト楽団"],
        ArtistItems: [{ Name: "テスト楽団", Id: "1e62777b7ee0e12427148d1daecea7e9" }], Album: "東京の夜", AlbumId: "a518e24882ad4be8c8d2c6220ff7cd14",
        AlbumArtist: "テスト楽団", AlbumArtists: [{ Name: "テスト楽団", Id: "1e62777b7ee0e12427148d1daecea7e9" }],
        ImageTags: { Primary: "716a1ffd53ae0283b683f03d83b939cb" }, MediaType: "Audio" }], TotalRecordCount: 1, StartIndex: 0 })
    readonly property var plex: ({ MediaContainer: { size: 17, Hub: [{ title: "Tracks", type: "track", hubIdentifier: "track", size: 1, Metadata: [
        { ratingKey: "4", key: "/library/metadata/4", type: "track", title: "Quiet Room", grandparentTitle: "テクノ楽団", parentTitle: "東京の夜",
          thumb: "/library/metadata/2/thumb/1796812498", duration: 40000 }] },
        { title: "Shows", type: "show", hubIdentifier: "show", size: 0 }, { title: "Artists", type: "artist", hubIdentifier: "artist", size: 0 }] } })

    function server(patch) { return draft(Object.assign({ network: "server", address: "http://127.0.0.1:47489" }, patch || {})) }

    function test_addressBox() {
        const d0 = server()
        compare(NP.splitAddress("{server}/rest/search3.view?query={query}&songCount=5"),
                { url: "{server}/rest/search3.view", query: [{ name: "query", value: "{query}" }, { name: "songCount", value: "5" }] })
        compare(NP.splitAddress("https://a.example/s?q=blue+moon&x&y=a%26b#top"),
                { url: "https://a.example/s", query: [{ name: "q", value: "blue moon" }, { name: "x", value: "" }, { name: "y", value: "a&b" }] })
        compare(NP.addressText({ url: "{server}/s", query: [{ name: "q", value: "{query}" }, { name: "y", value: "a&b" }] }), "{server}/s?q={query}&y=a%26b")
        let d = NP.typedAddress(d0, "search.request", "{server}/rest/search3.view?query=")
        compare(NP.addressText(d.search.request), "{server}/rest/search3.view?query=")
        compare(d.search.request.query, [{ name: "query", value: "" }])
        compare(NP.definition(d).search.request, { url: "{server}/rest/search3.view", query: { query: "" } })

        d = NP.pastedAddress(server({ search: Object.assign({}, d0.search, { testQuery: "" }) }), "search.request",
                             "http://127.0.0.1:47489/rest/search3.view?query=rain&u=melo&p=enc:6d656c6f&v=1.16.1&c=melo&f=json&songCount=5")
        compare(d.auth, "subsonic")
        compare(d.trial.user, "melo")
        compare(d.trial.password, "melo")
        compare(d.search.testQuery, "rain")
        compare(NP.addressText(d.search.request), "{server}/rest/search3.view?query={query}&songCount=5")
        compare(NP.definition(d).search.request, { url: "{server}/rest/search3.view", query: { query: "{query}", songCount: "5" } })
        compare(NP.pastedAddress(d, "search.request", NP.addressText(d.search.request)).search.request.query, d.search.request.query)
        compare(server().search.testQuery, "")
        d = NP.pastedAddress(server(), "search.request", "http://127.0.0.1:47489/rest/search3.view?songCount=5&query=Blue%20Moon")
        compare(d.auth, "password")
        compare(NP.addressText(d.search.request), "{server}/rest/search3.view?songCount=5&query={query}")
        compare(d.search.testQuery, "Blue Moon")
        d = NP.pastedAddress(NP.setAt(server(), "search", { testQuery: "blue moon" }), "search.request",
                             "http://127.0.0.1:47489/rest/search3.view?query=light")
        compare(NP.addressText(d.search.request), "{server}/rest/search3.view?query={query}")
        compare(d.search.testQuery, "light")
        d = NP.pastedAddress(server({ address: "http://127.0.0.1:37015" }), "search.request",
                             "http://127.0.0.1:37015/Items?searchTerm=quiet&IncludeItemTypes=Audio&Recursive=true&Limit=5")
        compare(NP.addressText(d.search.request), "{server}/Items?searchTerm={query}&IncludeItemTypes=Audio&Recursive=true&Limit=5")
        compare(d.search.testQuery, "quiet")
        compare(d.auth, "password")
        compare(NP.pastedAddress(server(), "search.request", "https://a.example/find?s=rain&n=5").search.testQuery, "rain")
        d = NP.pastedAddress(NP.setAt(server(), "search", { testQuery: "Blue Moon" }), "search.request",
                             "https://a.example/find?n=5&words=blue%20moon")
        compare(NP.addressText(d.search.request), "https://a.example/find?n=5&words={query}")
        compare(d.search.testQuery, "Blue Moon")
        d = NP.pastedAddress(server(), "search.request", "https://a.example/find?n=5&words=rain")
        compare(NP.addressText(d.search.request), "https://a.example/find?n=5&words=rain")
        compare(d.search.testQuery, "")
        d = NP.typedAddress(NP.edit(draft({ hosts: "a.example" }), { step: "search" }), "search.request", "https://a.example/s?q={query}")
        verify(!NP.tryReady(d, "search"))
        verify(NP.tryReady(NP.setAt(d, "search", { testQuery: "rain" }), "search"))
        d = NP.pastedAddress(NP.edit(server({ address: "http://127.0.0.1:39639", auth: "token" }), { sendAs: "query", authName: "X-Plex-Token" }),
                             "search.request", "http://127.0.0.1:39639/hubs/search?query=quiet&X-Plex-Token=MyNFLYw")
        compare(NP.addressText(d.search.request), "{server}/hubs/search?query={query}")
        d = NP.pastedAddress(server({ address: "", trial: { server: "http://nas.local:4533/" } }), "search.request", "http://nas.local:4533/s?q=x")
        compare(d.search.request.url, "{server}/s")
        d = NP.pastedAddress(server({ address: "http://127.0.0.1:37015" }), "stream.request",
                             "http://127.0.0.1:37015/Audio/2c78a366ac10c88768528300851147d6/universal?Container=flac", ["2c78a366ac10c88768528300851147d6"])
        compare(NP.addressText(d.stream.request), "{server}/Audio/{id}/universal?Container=flac")
        d = NP.pastedAddress(server({ auth: "subsonic" }), "related.request",
                             "http://127.0.0.1:47489/rest/getSimilarSongs2.view?id=74H4O2R1kMmKDjCQuDwOnm&count=10&u=melo&t=x&s=y", ["74H4O2R1kMmKDjCQuDwOnm"])
        compare(NP.addressText(d.related.request), "{server}/rest/getSimilarSongs2.view?id={copy.id}&count=10")
        d = NP.pastedAddress(server({ auth: "subsonic" }), "stream.url", "http://127.0.0.1:47489/rest/stream.view?id=abc&u=melo&t=x&s=y&format=raw", ["abc"])
        compare(d.stream.url, "{server}/rest/stream.view?id={id}&format=raw")
        compare(NP.addressText(NP.requestDraft({ url: "{base}/search3", query: { query: "{query}", songCount: "{limit}" } })), "{base}/search3?query={query}&songCount={limit}")
    }

    function test_headersBox() {
        let d = NP.typedHeaders(draft(), "search.request", "Accept: application/json\nX-Token: {setting.token}\n")
        compare(d.search.request.headers, [{ name: "Accept", value: "application/json" }, { name: "X-Token", value: "{setting.token}" }])
        compare(NP.headersText(d.search.request), "Accept: application/json\nX-Token: {setting.token}\n")
        compare(NP.headersText(NP.requestDraft({ url: "x", headers: { A: "1", B: "2" } })), "A: 1\nB: 2")
        d = NP.typedHeaders(draft(), "search.request", "Bad header\n")
        compare(NP.rowProblems(Object.assign({}, d, { step: "search" }), [])["header:search.request:0"], "Not a header name.")
    }

    function test_trialProblem() {
        compare(NP.trialProblem(draft(), "search"), "")
        compare(NP.trialProblem(server({ address: "" }), "search"), "No test server set.")
        compare(NP.trialProblem(server({ auth: "subsonic" }), "search"), "No test user set.")
        compare(NP.trialProblem(server({ auth: "subsonic", trial: { user: "melo" } }), "search"), "No test password set.")
        compare(NP.trialProblem(server({ auth: "subsonic", trial: { user: "melo", password: "melo" } }), "search"), "")
        compare(NP.trialProblem(server({ auth: "subsonic", trial: { apiKey: "k" } }), "search"), "")
        compare(NP.trialProblem(server({ auth: "password" }), "search"), "No test user set.")
        compare(NP.trialProblem(draft({ hosts: "a.example", auth: "key" }), "search"), "No test API key set.")
        compare(NP.trialProblem(draft({ hosts: "a.example", auth: "token" }), "check"), "No test token set.")
        compare(NP.authRows(server({ auth: "subsonic" }))[2][1], "API key (optional)")
        compare(NP.askProblem(draft(), "stream", []), "Search found no songs; enter a Test ID.")
        compare(NP.askProblem(draft(), "suggest", []), "Search found no songs; enter a Test ID.")
        compare(NP.askProblem(draft(), "stream", [{ id: "a" }]), "")
        compare(NP.askProblem(NP.setAt(draft(), "stream", { testId: "x" }), "stream", []), "")
        compare(NP.askProblem(draft(), "search", []), "")
        const d = server({ auth: "subsonic", trial: { user: "melo", password: "melo" },
                           search: Object.assign({}, draft().search, { request: NP.newRequest("GET", "{server}/rest/search3.view") }) })
        compare(NP.definition(d).auth, { type: "subsonic", user: "{setting.user}", password: "{setting.password}", apiKey: "{setting.apiKey}" })
        compare(NP.trySettings(d), { server: "http://127.0.0.1:47489", user: "melo", password: "melo", apiKey: "" })
    }

    function test_autoMap() {
        let d = NP.mapped(server({ auth: "subsonic" }), "search", tree(navidrome))
        compare(JSON.stringify(d.search.rows), JSON.stringify({ each: "subsonic-response.searchResult3.song[]", id: "id", title: "title", artists: "artists[].name | artist",
                                 album: "album", duration: "duration", thumbnail: "", pageUrl: "" }))
        compare(d.search.unit, "s")
        d = NP.mapped(server({ address: "http://127.0.0.1:37015" }), "search", tree(jellyfin))
        compare(JSON.stringify(d.search.rows), JSON.stringify({ each: "Items[]", id: "Id", title: "Name", artists: "Artists[]", album: "Album",
                                 duration: "RunTimeTicks", thumbnail: "", pageUrl: "" }))
        compare(d.search.unit, "ticks")
        d = NP.mapped(server({ address: "http://127.0.0.1:39639" }), "search", tree(plex))
        compare(d.search.rows.each, "MediaContainer.Hub[0].Metadata[]")
        compare([d.search.rows.id, d.search.rows.title, d.search.rows.artists, d.search.rows.album, d.search.rows.duration],
                ["ratingKey", "title", "grandparentTitle", "parentTitle", "duration"])
        compare(d.search.unit, "ms")
        const own = NP.setAt(server(), "search.rows", { title: "path" })
        compare(NP.mapped(own, "search", tree(navidrome)).search.rows.title, "path")
        compare(NP.autoMap(server(), "search", tree({ ok: true, list: [1, 2] })), null)
        const c = NP.fieldChoices(tree(jellyfin), "Items[]", "artists", "Artists[] | ArtistItems[].Name").map((o) => o.value)
        verify(c.indexOf("") === 0)
        verify(c.indexOf("Artists[]") > 0)
        verify(c.indexOf("ArtistItems[].Name") > 0)
        verify(c.indexOf("UserData.PlayCount") > 0)
        verify(c.indexOf("Artists[] | ArtistItems[].Name") > 0)
        compare(NP.fieldChoices(tree(plex), "", "each", "").map((o) => o.value), ["", "MediaContainer.Hub[]", "MediaContainer.Hub[0].Metadata[]"])
    }

    function test_sharedFields() {
        let d = NP.toggleRole(server({ auth: "subsonic" }), "suggestions", true)
        d = NP.typedAddress(d, "search.request", "{server}/rest/search3.view?query={query}")
        d = NP.typedAddress(d, "related.request", "{server}/rest/getSimilarSongs2.view?id={copy.id}")
        d = NP.mapped(d, "search", tree(navidrome))
        verify(NP.sharesFields(d))
        const similar = { "subsonic-response": { status: "ok", similarSongs2: { song: navidrome["subsonic-response"].searchResult3.song } } }
        d = NP.mapped(d, "suggest", tree(similar))
        compare(d.related.rows.each, "subsonic-response.similarSongs2.song[]")
        compare(d.related.rows.title, "")
        const rel = NP.definition(d).related.rows
        compare([rel.each, rel.id, rel.title, rel.artists, rel.album, rel.duration],
                ["subsonic-response.similarSongs2.song[]", "id", "title", "artists[].name | artist", "album", { path: "duration", unit: "s" }])
        d = NP.setAt(d, "search.rows", { album: "albumName" })
        compare(NP.definition(d).related.rows.album, "albumName")
        let back = NP.fromDefinition({ id: "x", name: "X", source: { roles: ["catalogue", "stream", "suggestions"] }, permissions: { server: "server" } }, NP.definition(d))
        verify(NP.sharesFields(back))
        compare(back.related.rows.each, "subsonic-response.similarSongs2.song[]")
        compare(JSON.stringify(NP.definition(back).related), JSON.stringify(NP.definition(d).related))
        d = NP.ownFields(d, true)
        verify(!NP.sharesFields(d))
        compare(d.related.rows.album, "albumName")
        d = NP.setAt(d, "related.rows", { title: "name" })
        d = NP.setAt(d, "search.rows", { title: "title2" })
        compare(NP.definition(d).related.rows.title, "name")
        compare(NP.mapped(d, "suggest", tree(similar)).related.rows.title, "name")
        back = NP.fromDefinition({ id: "x", name: "X", source: { roles: ["catalogue", "stream", "suggestions"] }, permissions: { server: "server" } }, NP.definition(d))
        verify(!NP.sharesFields(back))
        compare(back.related.rows.title, "name")
        compare(NP.definition(NP.ownFields(d, false)).related.rows.title, "title2")
        verify(!NP.sharesFields(NP.toggleRole(d, "catalogue", false)))
    }

    function test_browserSignIn() {
        let d = draft({ name: "Web", hosts: "api.music.example.com *.cdn.example.net", auth: "browser" })
        compare(NP.siteChoices(d).map((o) => o.value), ["example.com", "www.example.com", "api.music.example.com", "example.net", "www.example.net", "cdn.example.net"])
        compare(NP.siteOf("www.bbc.co.uk"), "bbc.co.uk")
        compare(NP.browserSite(d), "example.com")
        compare(NP.trialProblem(d, "search"), "No browser value picked.")
        compare(NP.rowProblems(d, []).browserKey, "Pick a name.")
        d = NP.pickName(NP.edit(d, { browserSite: "api.music.example.com" }), { name: "access_token", kind: "storage" })
        compare(NP.trialProblem(d, "search"), "")
        compare(NP.definition(d).auth, { type: "browser", site: "api.music.example.com", key: "access_token", kind: "storage", send: { type: "cookie" } })
        d = NP.edit(d, { browserSend: "header" })
        compare(NP.definition(d).auth.send, { type: "header", name: "Authorization", prefix: "Bearer " })
        d = NP.edit(d, { browserHeader: "Bad Name" })
        compare(NP.rowProblems(d, []).browserHeader, "Not a header name.")
        d = NP.edit(d, { browserHeader: "X-Session", browserPrefix: "" })
        compare(NP.definition(d).auth.send, { type: "header", name: "X-Session" })
        compare(NP.trySettings(d), {})
        const back = NP.fromDefinition({ id: "web", name: "Web", permissions: { network: ["api.music.example.com"], browserStorage: ["api.music.example.com"] },
                                         source: { roles: ["catalogue"] } }, NP.definition(d), [])
        compare([back.auth, back.browserSite, back.browserKey, back.browserKind, back.browserSend, back.browserHeader],
                ["browser", "api.music.example.com", "access_token", "storage", "header", "X-Session"])
        compare(NP.edit(draft({ hosts: "a.example.com", auth: "browser" }), { network: "server" }).auth, "password")
    }

    function test_probe() {
        compare(NP.probeAddress(server()), "http://127.0.0.1:47489")
        compare(NP.probeAddress(server({ address: "nas:4533" })), "")
        compare(NP.probeAddress(draft({ hosts: "a.example.com" })), "")
        const r = { status: 401, scheme: "Bearer", signIn: "token", api: "/openapi.json", gets: 12,
                    search: [{ label: "/Items", url: "{server}/Items?searchTerm={query}" }],
                    stream: [{ label: "/Audio/{id}/stream", url: "{server}/Audio/{id}/stream" }] }
        let d = NP.probed(draft({ network: "server", address: "http://127.0.0.1:8096" }), r)
        compare(d.auth, "token")
        verify(!d.authPicked)
        compare(NP.probed(draft({ network: "server", auth: "none" }), r).auth, "none")
        compare(NP.edit(d, { roles: ["catalogue"] }).auth, "token")
        compare(NP.signInAsked(r), "Token")
        compare(NP.signInAsked({ status: 401, scheme: "Basic", signIn: "password" }), "User and password")
        compare(NP.signInAsked({ status: 401, scheme: "MediaBrowser" }), "")
        compare(NP.signInAsked({ status: 200 }), "")
        compare(NP.foundOnServer(r, "search"), [{ label: "/Items", value: "{server}/Items?searchTerm={query}" }])
        compare(NP.foundOnServer({ search: [], stream: [] }, "search"), [])
        const found = NP.foundOnServer(r, "search")
        compare(NP.foundChoices(found).map((o) => o.label), ["Other", "/Items"])
        compare(NP.foundValue(found, "{server}/Items?searchTerm={query}"), "{server}/Items?searchTerm={query}")
        compare(NP.foundValue(found, "{server}/Items?searchTerm={query}&x=1"), "")
        d = NP.apiPicked(d, "search", "{server}/Items?searchTerm={query}")
        compare([d.search.request.url, d.search.request.query], ["{server}/Items", [{ name: "searchTerm", value: "{query}" }]])
        d = NP.apiPicked(d, "stream", "{server}/Audio/{id}/stream")
        compare(d.stream.url, "{server}/Audio/{id}/stream")
        compare(NP.probeOptions(draft({ network: "server" })).id, "draft")
    }

    function test_paging() {
        const at = (d, url) => NP.typedAddress(d, "search.request", url)
        let d = NP.withPaging(at(server(), "{server}/Items?searchTerm={query}&Limit=20"), "search",
                              tree({ Items: [{ Id: "a" }], TotalRecordCount: 300, StartIndex: 0 }))
        compare([d.search.pages, d.search.total], ["offset", "TotalRecordCount"])
        compare(NP.addressText(d.search.request), "{server}/Items?searchTerm={query}&Limit={limit}&StartIndex={offset}")
        compare(NP.definition(d).search.pages, { type: "offset", limit: 50, total: "TotalRecordCount" })
        d = NP.withPaging(at(server(), "{server}/search?q={query}"), "search", tree({ data: [{ id: "a" }], next: "https://x.example/search?page=2" }))
        compare([d.search.pages, d.search.next], ["link", "next"])
        d = NP.withPaging(at(server(), "{server}/search?q={query}"), "search", tree({ data: [{ id: "a" }], paging: { nextCursor: "abc" } }))
        compare([d.search.pages, d.search.next], ["cursor", "paging.nextCursor"])
        compare(NP.addressText(d.search.request), "{server}/search?q={query}&cursor={cursor}")
        d = NP.withPaging(at(server(), "{server}/search?q={query}&page=1"), "search", tree({ results: [{ id: "a" }], page: 1 }))
        compare([d.search.pages, NP.addressText(d.search.request)], ["page", "{server}/search?q={query}&page={page}"])
        const picked = NP.setAt(server(), "search", { pagesPicked: true })
        compare(NP.withPaging(picked, "search", tree({ next: "x" })).search.pages, "none")
        compare(NP.withPaging(server(), "search", tree({ songs: [{ id: "a" }] })).search.pages, "none")
    }

    function test_testServer() {
        let d = server()
        verify(NP.testServerShown(d))
        verify(!NP.testServerBox(d))
        compare(NP.trySettings(NP.edit(d, { trial: { server: "http://other:1" } })).server, "http://127.0.0.1:47489")
        d = NP.edit(d, { testOther: true, trial: { server: "http://other:1" } })
        verify(NP.testServerBox(d))
        compare(NP.trySettings(d).server, "http://other:1")
        compare(NP.trySettings(NP.edit(d, { trial: {} })).server, "http://127.0.0.1:47489")
        compare(NP.trySettings(NP.edit(d, { trial: { server: "jf.example.com" } })).server, "https://jf.example.com")
        compare(NP.trySettings(NP.edit(d, { trial: { server: "nas:8096" } })).server, "http://nas:8096")
        verify(NP.testServerBox(server({ address: "" })))
        verify(NP.testValuesShown(server()))
        verify(!NP.testServerShown(draft()))
    }

    function test_wildServices() {
        const audius = { data: [{ id: "YmJWK", title: "lofi", artists: null, duration: 151, permalink: "/u/lofi",
                                  artwork: { "150x150": "https://a.example/150.jpg", "480x480": "https://a.example/480.jpg" },
                                  user: { name: "Lo Kid", handle: "lokid" } }] }
        let d = NP.mapped(draft(), "search", tree(audius), "json")
        compare([d.search.rows.id, d.search.rows.artists, d.search.rows.thumbnail], ["id", "user.name", "artwork.480x480"])
        compare(d.search.unit, "s")
        verify(NP.readsNull(tree(audius), "data[]", "artists", "json"))
        verify(!NP.readsNull(tree(audius), "data[]", "title", "json"))
        const ov = { result_count: 240, page: 1, results: [
            { id: "a1", title: "Piano", creator: "benpm", duration: 10193, url: "https://cdn.freesound.org/p/1-hq.mp3",
              foreign_landing_url: "https://freesound.org/s/1", thumbnail: null },
            { id: "a2", title: "Rag", creator: "AR", duration: 72000, url: "https://x.jamendo.com/?trackid=1&format=mp32",
              foreign_landing_url: "https://jamendo.com/t/1" }] }
        d = NP.mapped(draft(), "search", tree(ov), "json")
        compare([d.search.rows.pageUrl, d.search.rows.thumbnail, d.search.unit], ["foreign_landing_url", "", "ms"])
        compare(NP.pagingOf(tree(ov)).total, "result_count")
        const ia = { response: { numFound: 155, start: 0, docs: [{ identifier: "78_a", title: "A" }] } }
        d = NP.withPaging(NP.typedAddress(draft(), "search.request", "https://archive.org/advancedsearch.php?q={query}&rows=20&page=1&output=json"), "search", tree(ia))
        compare([d.search.pages, d.search.total, NP.addressText(d.search.request)],
                ["page", "response.numFound", "https://archive.org/advancedsearch.php?q={query}&rows={limit}&page={page}&output=json"])
        const rb = [{ changeuuid: "c1", stationuuid: "s1", name: "Jazz FM", url: "https://j.example/live",
                      url_resolved: "https://j.example/live.mp3", homepage: "https://jazz.example/", favicon: "https://jazz.example/f.png" }]
        d = NP.mapped(draft(), "search", tree(rb), "json")
        compare([d.search.rows.each, d.search.rows.id, d.search.rows.title, d.search.rows.thumbnail, d.search.rows.pageUrl],
                ["[]", "stationuuid", "name", "favicon", "homepage"])
        compare(NP.firstValue(tree(rb), "[]", "name", "json"), "Jazz FM")
        compare(NP.firstValue(tree(rb), "[]", "nothing", "json"), null)
        d = NP.pick(d, "search", "stream", "[0].url_resolved", "json")
        compare(d.stream.url, "{row.url_resolved}")
    }

    function test_xmlFields() {
        const doc = (n, id, title) => ({ k: "doc " + n, t: "element", p: "/response/result/doc[" + n + "]", c: [
            { k: "str identifier", t: "element", v: id, p: "/response/result/doc[" + n + "]/str[@name='identifier']" },
            { k: "str title", t: "element", v: title, p: "/response/result/doc[" + n + "]/str[@name='title']" },
            { k: "arr creator", t: "element", p: "/response/result/doc[" + n + "]/arr[@name='creator']", c: [
                { k: "str", t: "element", v: "Chiemi Eri", p: "/response/result/doc[" + n + "]/arr[@name='creator']/str" }] }].slice(0, n === 1 ? 2 : 3) })
        const xml = { k: "", t: "element", p: "", c: [{ k: "response", t: "element", p: "/response", c: [
            { k: "result", t: "element", p: "/response/result", c: [doc(1, "78_a", "Blue Moon"), doc(2, "78_b", "Other")] }] }] }
        const d = NP.mapped(draft(), "search", xml, "xml")
        compare([d.search.rows.each, d.search.rows.id, d.search.rows.title, d.search.rows.artists],
                ["/response/result/doc", "str[@name='identifier']", "str[@name='title']", "arr[@name='creator']/str"])
        compare(NP.firstValue(xml, "/response/result/doc", "str[@name='title']", "xml"), "Blue Moon")
        compare(NP.firstValue(xml, "/response/result/doc", "int[@name='nothing']", "xml"), null)
        compare(NP.firstValue(xml, "/response/result/doc", "str[2]", "xml"), "")
    }

    function test_treeEntries() {
        const rows = NP.flatten(tree([{ id: "a", t: "x" }, { id: "b", t: "y" }, { id: "c", t: "z" }]), {})
        compare(rows.map((r) => r.key), ["0", "id", "t", "1", "2"])
        compare(rows.map((r) => r.open), [true, false, false, false, false])
    }

    function test_placeholdersRequired() {
        let d = NP.edit(draft({ name: "S", hosts: "api.example.com" }), { step: "search" })
        d = NP.typedAddress(d, "search.request", "https://api.example.com/search?q=jazz")
        compare(NP.rowProblems(d)["url:search.request"], "Add {query} to the address.")
        d = NP.typedAddress(d, "search.request", "https://api.example.com/search?q={query}")
        compare(NP.rowProblems(d)["url:search.request"], undefined)
        d = NP.setAt(NP.edit(d, { step: "stream" }), "stream", { url: "https://api.example.com/play/123" })
        compare(NP.rowProblems(d)["url:stream.url"], "Add {id} to the address.")
        d = NP.setAt(d, "stream", { url: "https://api.example.com/play/{id}" })
        compare(NP.rowProblems(d)["url:stream.url"], undefined)
        d = NP.setAt(d, "stream", { form: "request", url: "{pick.url}", pick: "[0]" })
        d = NP.typedAddress(d, "stream.request", "https://api.example.com/track/7")
        compare(NP.rowProblems(d)["url:stream.request"], "Add {id} to the address.")
        compare(NP.draftProblem(NP.edit(d, { step: "save" })).step, "search")
    }

    function test_pasteNames() {
        let d = NP.setAt(draft({ hosts: "archive.org" }), "stream", { testId: "78_blue-moon_gbia001" })
        d = NP.pastedAddress(d, "stream.url", "https://archive.org/download/78_blue-moon_gbia001/78_blue-moon_gbia001_files.xml", [])
        compare(d.stream.url, "https://archive.org/download/{id}/{id}_files.xml")
        d = NP.pastedAddress(draft({ hosts: "de1.api.radio-browser.info" }), "search.request", "https://de1.api.radio-browser.info/json/stations/byname/jazz", [])
        compare([d.search.request.url, d.search.testQuery], ["https://de1.api.radio-browser.info/json/stations/byname/{query}", "jazz"])
        d = NP.pastedAddress(NP.setAt(draft(), "search", { testQuery: "blue moon" }), "search.request", "https://x.example/find/blue%20moon/all", [])
        compare(d.search.request.url, "https://x.example/find/{query}/all")
        compare(NP.addressText({ url: "https://x.example/s", query: [{ name: "q", value: "{song.artist} {song.title}" }] }),
                "https://x.example/s?q={song.artist} {song.title}")
    }

    function test_streamFromAnswer() {
        let d = NP.edit(draft({ hosts: "api.openverse.org *.freesound.org" }), { step: "search" })
        d = NP.setAt(d, "search.rows", { each: "results[]" })
        const url = { key: "url", value: "https://cdn.freesound.org/p/1-hq.mp3", path: "results[0].url", type: "string", canOpen: false }
        verify(NP.fieldsFor("search", url, "json", d).some((f) => f[0] === "stream"))
        d = NP.pick(d, "search", "stream", url.path, "json")
        compare([d.stream.form, d.stream.url], ["address", "{row.url}"])
        compare(NP.urlProblem(d, d.stream.url, "stream.url"), "")
        compare(NP.definition(d).stream.url, "{row.url}")
        d = NP.pick(NP.edit(d, { step: "stream" }), "stream", "streamUrl", "[0].url_resolved", "json")
        compare([d.stream.form, d.stream.pick, d.stream.url], ["request", "[0]", "{pick.url_resolved}"])
        verify(NP.urlProblem(NP.setAt(d, "stream", { pick: "" }), "{pick.url}", "stream.url").length > 0)
    }

    function test_streamAnswerChoices() {
        const stations = [{ stationuuid: "u1", name: "Jazz", url: "http://www.101smoothjazz.com/101-smoothjazz.m3u",
                            url_resolved: "http://jking.cdnstream1.com/b22139_128mp3", homepage: "https://101smoothjazz.com/",
                            favicon: "", tags: "jazz", links: { listen: "https://a.example/live.aac", page: "https://a.example/" } },
                          { stationuuid: "u2", name: "Other", url_resolved: "https://b.example/x" }]
        let d = NP.setAt(NP.edit(draft({ hosts: "de1.api.radio-browser.info" }), { step: "search" }), "search.rows", { each: "[]" })
        const t = tree(stations)
        compare(NP.answerAddresses(d, t, "").map((c) => c.value),
                ["{row.url_resolved}", "{row.url}", "{row.links.listen}", "{row.homepage}", "{row.links.page}"])
        compare(NP.answerAddresses(d, t, "")[0].label, "url_resolved  http://jking.cdnstream1.com/b22139_128mp3")
        compare(NP.answerAddresses(d, t, "https://101smoothjazz.com/").map((c) => c.value).slice(0, 4),
                ["{row.homepage}", "{row.url_resolved}", "{row.url}", "{row.links.listen}"])
        compare(NP.heardAddress({ stream: { url: "https://x.example/a" }, probe: { status: 200, type: "audio/mpeg" } }), "https://x.example/a")
        compare(NP.heardAddress({ stream: { url: "https://x.example/a" }, probe: { error: "The answer is HTML, not audio." } }), "")
        const nested = tree({ meta: { links: [{ href: "https://m.example/" }] }, results: [{ id: "a", file: "https://f.example/a.ogg" }] })
        compare(NP.answerAddresses(NP.setAt(d, "search.rows", { each: "results[]" }), nested, "").map((c) => c.value), ["{row.file}"])
        compare(NP.answerAddresses(d, tree({ status: "ok" }), ""), [])
        const picked = NP.edit(NP.setAt(d, "stream", { url: "{row.url_resolved}" }), { step: "stream" })
        compare(NP.foundValue(NP.answerAddresses(picked, t, ""), picked.stream.url), "{row.url_resolved}")
        compare(NP.definition(picked).stream.url, "{row.url_resolved}")
    }

    function test_streamAddressReachesStream() {
        let d = NP.setAt(NP.edit(draft({ hosts: "de1.api.radio-browser.info" }), { step: "search" }), "search.rows", { each: "[]" })
        d = NP.pick(d, "search", "stream", "[0].url_resolved", "json")
        d = NP.edit(d, { step: NP.next(d) })
        compare([d.step, d.stream.form, d.stream.url], ["stream", "address", "{row.url_resolved}"])
        compare(NP.definition(d).stream.url, "{row.url_resolved}")
    }

    function test_hostsAndSites() {
        compare(NP.hostsTyped("https://api.audius.co/v1/tracks?q=x archive.org"), "api.audius.co archive.org")
        compare(NP.siteWildcard("archive.org", "dn721200.ca.archive.org"), "*.archive.org")
        compare(NP.siteWildcard("*.archive.org", "dn721200.ca.archive.org"), "")
        compare(NP.siteWildcard("api.audius.co", "cdn.example.net"), "")
        const sum = NP.summary(draft({ name: "A", hosts: NP.hostsTyped("https://a.example/x b.example") }))
        compare(sum.find((r) => r[0] === "Network")[1], "a.example, b.example")
    }

    function test_scrobblerStart() {
        let d = NP.start("", "scrobbler")
        compare(JSON.parse(d.played.body).payload[0].track_metadata.track_name, "{song.title}")
        d = NP.edit(d, { name: "M", network: "server", address: "http://127.0.0.1:42010" })
        d = NP.setAt(NP.setAt(d, "played", { url: "{server}/apis/listenbrainz/1/submit-listens" }), "playing", { url: "{server}/apis/listenbrainz/1/submit-listens" })
        compare(NP.definition(d).playing.request.body.listen_type, "playing_now")
        d = NP.typedAddress(d, "check.request", "{server}/apis/listenbrainz/1/validate-token")
        d = NP.checkMapped(d, tree({ code: 200, message: "Token valid.", valid: true, user_name: "anna" }))
        compare([d.check.valid, d.check.account], ["valid", "user_name"])
        compare(NP.definition(d).check.errors, [{ when: { path: "valid", is: false }, signedOut: true }])
        const back = NP.fromDefinition({ id: "m", source: { roles: ["scrobbler"] }, permissions: { server: "server" }, settings: [] }, NP.definition(d))
        compare([back.check.valid, back.playing.url], ["valid", "{server}/apis/listenbrainz/1/submit-listens"])
    }

    function test_checkAccountGuess() {
        const radio = "https://de1.api.radio-browser.info/json/stations/byname/"
        let d = draft({ hosts: "de1.api.radio-browser.info" })
        compare([d.check.request.url, d.check.account], ["", ""])
        d = NP.typedAddress(d, "check.request", radio + "jazz?limit=20")
        compare(NP.checkMapped(d, tree([{ name: "101 SMOOTH JAZZ", ok: true }])), d)
        d = NP.typedAddress(NP.setAt(d, "search", { testQuery: "jazz" }), "search.request", radio + "{query}?limit=20")
        compare(NP.checkMapped(d, tree({ name: "101 SMOOTH JAZZ", username: "x", valid: true })), d)
        d = NP.typedAddress(d, "check.request", "https://api.example.com/v1/session")
        compare(NP.checkMapped(d, tree({ name: "Session", user: { name: "anna" } })).check.account, "user.name")
        compare(NP.checkMapped(d, tree({ name: "Session" })).check.account, "")
        compare(NP.checkMapped(d, tree({ email: "anna@example.com" })).check.account, "email")
        d = NP.typedAddress(d, "check.request", "{server}/Users/Me")
        compare(NP.checkMapped(d, tree({ Name: "anna", Id: "1" })).check.account, "Name")
    }

    function test_timeoutMeasured() {
        let d = draft({ hosts: "de1.api.radio-browser.info" })
        compare([NP.timeoutMs(d, "search"), NP.timeoutText(d, "search")], [10000, "10"])
        compare(NP.measured(d, "search", 2000), d)
        compare(NP.measured(d, "search", 1200), d)
        d = NP.measured(d, "search", 3333)
        compare([d.timeouts.search, NP.timeoutText(d, "search")], [20000, "20"])
        d = NP.measured(d, "search", 8700)
        compare(d.timeouts.search, 27000)
        compare(NP.measured(d, "search", 5000).timeouts.search, 27000)
        compare(NP.measured(d, "search", 25000).timeouts.search, 60000)
        compare(NP.measured(d, "stream", 6000), d)
        compare(NP.measured(d, "stream", 6500).timeouts.stream, 60000)
        compare(NP.measured(d, "scrobble", 1000), d)
        compare(NP.measured(d, "scrobble", 1700).timeouts.scrobble, 10000)
        compare(NP.measured(d, "scrobble", 4000).timeouts.scrobble, 12000)
        compare(NP.measured(d, "check", 3000).timeouts, d.timeouts)
        compare(NP.measured(d, "check", 5100).timeouts.check, 30000)
        compare(NP.measured(d, "check", 12100).timeouts.check, 37000)
        compare(NP.measured(d, "signin", 50000), d)
        let u = NP.typedTimeout(d, "search", "12")
        compare([u.timeouts.search, u.timeoutsSet.search], [12000, true])
        compare(NP.measured(u, "search", 20000), u)
        u = NP.typedTimeout(u, "search", "")
        compare([u.timeouts.search, u.timeoutsSet.search, NP.timeoutText(u, "search")], [undefined, undefined, "10"])
        compare(NP.measured(u, "search", 5000).timeouts.search, 20000)
        for (const bad of ["0", "61", "1.5", "ten", "-3"]) {
            const w = NP.typedTimeout(d, "suggest", bad)
            compare(NP.timeoutText(w, "suggest"), bad)
            compare(NP.rowProblems(NP.edit(w, { roles: ["catalogue", "suggestions", "stream"], step: "suggest" }))["timeout:suggest"], "Enter seconds from 1 to 60.")
            compare(w.timeouts.suggest, undefined)
        }
        compare(NP.timeoutProblem("60"), "")
        compare(NP.timeoutProblem(" 1 "), "")
    }

    function test_timeoutOverLimit() {
        let d = NP.typedTimeout(draft(), "search", "5")
        const r = { status: 200, ms: 7900, took: 8200, rows: [] }
        compare([NP.overLimit(d, "search", r), NP.limitError(d, "search", r), NP.raiseTo(r)], [true, "No answer within 5 s.", 25000])
        compare(NP.limitError(draft(), "search", r), "")
        compare(NP.raiseTo({ took: 31000 }), 60000)
        compare(NP.overLimit(d, "search", { error: "No answer within 60 s.", late: 60000 }), false)
        compare(NP.overLimit(d, "search", { rows: [] }), false)
        d = NP.raised(d, "search", 25000)
        compare([d.timeouts.search, d.timeoutsSet.search, NP.limitError(d, "search", r)], [25000, true, ""])
    }

    function test_timeoutsWritten() {
        let d = draft({ name: "Radio", roles: ["catalogue", "stream", "suggestions", "stations", "matcher", "scrobbler"] })
        compare(NP.timeoutsOut(d), {})
        compare(NP.options(d).timeouts, undefined)
        d = NP.measured(d, "search", 8700)
        d = NP.measured(d, "suggest", 6000)
        d = NP.measured(d, "stream", 12500)
        d = NP.measured(d, "scrobble", 1700)
        d = NP.measured(d, "check", 9000)
        compare(NP.timeoutsOut(d), { search: 27000, match: 27000, related: 20000, station: 20000, resolveStream: 60000,
                                     played: 10000, event: 10000, liked: 10000, check: 30000 })
        compare(NP.options(d).timeouts, NP.timeoutsOut(d))
        compare(NP.probeOptions(d).timeouts, undefined)
        const fewer = NP.toggleRole(NP.toggleRole(d, "matcher", false), "scrobbler", false)
        compare(NP.timeoutsOut(fewer), { search: 27000, related: 20000, station: 20000, resolveStream: 60000, check: 30000 })
        const low = NP.typedTimeout(d, "suggest", "4")
        compare([NP.timeoutsOut(low).related, NP.timeoutsOut(low).station], [4000, undefined])
        const m = { id: "r", source: { roles: ["catalogue", "stream", "suggestions"], timeouts: { search: 27000, resolveStream: 38000, related: 4000, artist: 20000 } },
                    permissions: { network: ["de1.api.radio-browser.info"] }, settings: [] }
        const e = NP.fromDefinition(m, { format: 1, search: { request: { url: "https://de1.api.radio-browser.info/json/stations/byname/{query}" }, rows: { each: "[]", id: "stationuuid", title: "name" } } })
        compare([e.timeouts.search, e.timeouts.stream, e.timeouts.suggest, e.timeouts.check], [27000, 38000, 4000, undefined])
        compare([!!e.timeoutsSet.search, !!e.timeoutsSet.suggest], [false, true])
        compare(NP.timeoutsOut(e), { artist: 20000, search: 27000, resolveStream: 38000, related: 4000 })
        compare(NP.measured(e, "search", 12000).timeouts.search, 36000)
        compare(NP.measured(e, "search", 5000).timeouts.search, 27000)
        compare(NP.timeoutsOut(NP.typedTimeout(e, "search", "")), { artist: 20000, resolveStream: 38000, related: 4000 })
    }
}
