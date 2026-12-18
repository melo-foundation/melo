import QtQuick
import QtTest
import "../../src/qml/components/addsource.js" as AS

TestCase {
    name: "AddSource"

    function src(id, o) {
        return Object.assign({ id: id, name: id, capabilities: ["source"], enabled: false, state: "stopped",
                               warnings: [], permissions: {}, connect: [], sourceRoles: ["stream", "catalogue"],
                               kind: "service", sources: [] }, o || {})
    }

    function test_groups() {
        const gs = AS.groups([src("SoundCloud"), src("Jellyfin", { kind: "server" }),
                              src("ListenBrainz", { kind: "scrobbler", sourceRoles: ["scrobbler"] }),
                              src("Radio", { kind: "station" }), src("Pods", { kind: "feed" }),
                              src("skin", { capabilities: ["ui"] })], "")
        compare(gs.map((g) => g.title), ["Services", "Your server", "Radio and podcasts"])
        compare(AS.groups([src("folder", { kind: "folder" }), src("share", { kind: "share" })], "")[0],
                { title: "On this computer", items: [{ id: "folder", name: "folder", word: "Folder", act: "steps", label: "Add" },
                                                     { id: "share", name: "share", word: "Share", act: "steps", label: "Add" }] })
        compare(gs[1].items, [{ id: "Jellyfin", name: "Jellyfin", word: "Server", act: "steps", label: "Add" }])
        compare(gs[2].items.map((i) => i.word), ["Station", "Feed"])
        compare(AS.groups([src("SoundCloud"), src("Jellyfin")], "jelly")[0].items.map((i) => i.id), ["Jellyfin"])
    }

    function test_webPage() {
        const rows = [{ key: "address", type: "text", label: "Address" }]
        const web = src("web", { name: "Web page", kind: "page", connect: ["pages"], sourceRoles: ["stream", "catalogue", "library"],
                                 settings: [{ key: "pages", type: "list", connect: true, items: rows }] })
        compare(AS.groups([src("SoundCloud"), web], ""), [
            { title: "Services", items: [{ id: "SoundCloud", name: "SoundCloud", word: "Service", act: "steps", label: "Add" }] },
            { title: "On the web", items: [{ id: "web", name: "Web page", word: "Page", act: "steps", label: "Add" }] }])
        compare(AS.inline(web), { list: "pages", rows: rows })
        compare(AS.steps(web, "first"), ["source", "connect", "library", "try"])
        compare(AS.status(web, "checking", null), "Reading…")
        compare(AS.status(web, "done", { ok: true, account: "Music · 868 songs" }), "Music · 868 songs")
        compare(AS.status(web, "done", { ok: false, error: "No music found on this page." }), "No music found on this page.")
        const added = Object.assign({}, web, { enabled: true })
        compare(AS.groups([added], "")[0].items, [{ id: "web", name: "Web page", word: "Page", act: "further", label: "Add" }])
    }

    function test_scrobblerGroups() {
        const lb = src("ListenBrainz", { kind: "scrobbler", sourceRoles: ["scrobbler"] })
        const gs = AS.groups([src("SoundCloud"), lb, src("Jellyfin", { kind: "server", sourceRoles: ["stream", "scrobbler"] })],
                             "", "scrobbler")
        compare(gs.map((g) => g.title), ["Services", "Your server"])
        compare(gs[0].items, [{ id: "ListenBrainz", name: "ListenBrainz", word: "Scrobbler", act: "steps", label: "Add" }])
        verify(!AS.searchShown([lb], "scrobbler"))
    }

    function test_addedLeaveTheList() {
        const ps = [src("SoundCloud", { enabled: true }), src("Radio", { kind: "station", enabled: true }),
                    src("Pods", { kind: "feed" }), src("folder", { kind: "folder", enabled: true, connect: ["folders"],
                    settings: [{ key: "folders", type: "list", connect: true, items: [{ key: "path", type: "text" }] }] })]
        const ids = []
        for (const g of AS.groups(ps, "")) for (const i of g.items) ids.push(i)
        compare(ids, [{ id: "folder", name: "folder", word: "Folder", act: "further", label: "Add" },
                      { id: "Pods", name: "Pods", word: "Feed", act: "steps", label: "Add" }])
        compare(AS.groups([src("lb", { kind: "scrobbler", sourceRoles: ["scrobbler"], enabled: true })], "", "scrobbler"), [])
    }

    function test_bothRolesOfferTheOther() {
        const dual = (id, o) => src(id, Object.assign({ kind: "server", sourceRoles: ["stream", "catalogue", "scrobbler"],
                                                        grants: { scrobbling: false } }, o || {}))
        compare(AS.groups([dual("jf", { enabled: true })], "", "scrobbler")[0].items,
                [{ id: "jf", name: "jf", word: "Server", act: "also", label: "Add" }])
        compare(AS.groups([dual("jf", { enabled: true })], "", "source"), [])
        compare(AS.groups([dual("jf", { enabled: true, grants: { scrobbling: true, source: false } })], "", "source")[0].items,
                [{ id: "jf", name: "jf", word: "Server", act: "also", label: "Add" }])
        const inst = (id, o) => dual(id, Object.assign({ plugin: "jellyfin", pluginName: "Jellyfin", multiInstance: true,
                                                         name: "Jellyfin · " + id }, o || {}))
        compare(AS.groups([inst("jellyfin", { enabled: true }), inst("jellyfin.b", { enabled: true, grants: { scrobbling: true } })],
                          "", "scrobbler")[0].items,
                [{ id: "jellyfin", name: "Jellyfin", word: "Server", act: "another", label: "Add another" },
                 { id: "jellyfin", name: "Jellyfin · jellyfin", word: "Server", act: "also", label: "Add" }])
        compare(AS.groups([inst("jellyfin", { enabled: true })], "", "scrobbler")[0].items[0],
                { id: "jellyfin", name: "Jellyfin", word: "Server", act: "another", label: "Add" })
    }

    function test_searchFieldPastEight() {
        const many = []
        for (let i = 0; i < 8; i++) many.push(src("s" + i))
        verify(!AS.searchShown(many))
        many.push(src("s8"))
        verify(AS.searchShown(many))
    }

    function test_steps() {
        compare(AS.steps(src("lb", { warnings: ["Sees what you play."], connect: ["token"], sourceRoles: ["scrobbler"] }), "order"),
                ["source", "permissions", "connect", "send"])
        compare(AS.steps(src("jf", { permissions: { server: "url" } }), "order"),
                ["source", "connect", "order", "try"])
        compare(AS.steps(src("jf", { permissions: { server: "url" } }), "auto"), ["source", "connect", "try"])
        compare(AS.steps(src("sc", { permissions: { browserStorage: ["soundcloud.com"] }, sourceRoles: ["catalogue"] }), "order"),
                ["source", "connect", "try"])
        compare(AS.steps(src("x", { sourceRoles: ["recommender"] }), "order"), ["source"])
        compare(AS.steps(src("x", { kind: "scrobbler", sourceRoles: ["scrobbler"], warnings: ["Sees what you play."] }), "order"),
                ["source", "permissions", "send"])
        const lf = src("lastfm", { kind: "scrobbler", sourceRoles: ["scrobbler", "identifier"], connect: ["apiKey", "secret"],
                                   warnings: ["Sees what you play."] })
        compare(AS.steps(lf, "order", false, "scrobbler"), ["source", "permissions", "connect", "also", "send"])
        compare(AS.steps(lf, "order", false, "source"), ["source", "permissions", "connect", "also"])
    }

    function test_libraryStep() {
        const lib = ["stream", "catalogue", "library"]
        compare(AS.steps(src("jf", { kind: "server", permissions: { server: "url" }, sourceRoles: lib }), "order"),
                ["source", "connect", "order", "library", "try"])
        compare(AS.steps(src("jf", { kind: "server", permissions: { server: "url" }, sourceRoles: lib }), "auto"),
                ["source", "connect", "library", "try"])
        compare(AS.steps(src("folder", { kind: "folder", connect: ["folders"], sourceRoles: lib }), "order"),
                ["source", "connect", "order", "library", "try"])
        compare(AS.steps(src("sc", { connect: ["token"], sourceRoles: lib }), "auto"), ["source", "connect", "library", "try"])
        compare(AS.steps(src("jf", { kind: "server", permissions: { server: "url" }, sourceRoles: lib.concat(["scrobbler"]) }), "order", false, "scrobbler"),
                ["source", "connect", "also", "send"])
        compare(AS.trail(["source", "connect", "library", "try"], "source").map((t) => t.label), ["Connect", "Library", "Test"])
        const steps = ["source", "connect", "library", "try"]
        compare(AS.imported({ steps: steps }), { mode: "all", library: "all", addNew: "on", chosen: null })
        compare(AS.imported({ steps: steps, library: "all" }), { mode: "all", library: "all", addNew: "on", chosen: null })
        const chosen = { artists: [{ id: "a", title: "Adele" }], albums: [], songs: [] }
        compare(AS.imported({ steps: ["library"], library: "chosen", chosen: chosen }), { mode: "all", library: "chosen", addNew: "on", chosen: chosen })
        compare(AS.imported({ steps: ["library"], library: "chosen" }), { mode: "", library: "none", addNew: "off", chosen: null })
        compare(AS.imported({ steps: ["source", "connect", "try"] }), null)
        compare(AS.imported(null), null)
    }

    function test_importLine() {
        compare(AS.importLine(null), { text: "", error: "", running: false })
        compare(AS.importLine({ running: true, done: 0, added: 0 }), { text: "Adding…", error: "", running: true })
        compare(AS.importLine({ running: true, done: 1500, added: 1400, total: 50000 }), { text: "1,500 of 50,000", error: "", running: true })
        compare(AS.importLine({ running: true, done: 1500, added: 1400 }), { text: "1,500", error: "", running: true })
        compare(AS.importLine({ running: false, done: 1208, added: 1 }), { text: "1 added", error: "", running: false })
        compare(AS.importLine({ running: false, done: 1208, added: 1200 }), { text: "1,200 added", error: "", running: false })
        compare(AS.importLine({ running: false, done: 300, added: 300, stopped: true }), { text: "300 added", error: "", running: false })
        compare(AS.importLine({ running: false, done: 200, added: 200, error: "Jellyfin: the server did not answer" }, "Jellyfin"),
                { text: "200 added", error: "The server did not answer.", running: false })
    }

    function test_libraryStatus() {
        compare(AS.libraryStatus(null), { text: "", error: "", running: false })
        compare(AS.libraryStatus({ running: false, done: 0, added: 0, held: 0 }), { text: "No songs", error: "", running: false })
        compare(AS.libraryStatus({ running: false, done: 0, added: 0, held: 1 }), { text: "1 song", error: "", running: false })
        compare(AS.libraryStatus({ running: false, done: 9, added: 9, held: 1208 }), { text: "1,208 songs", error: "", running: false })
        compare(AS.libraryStatus({ running: true, done: 500, added: 500, total: 1208 }), { text: "500 of 1,208", error: "", running: true })
        compare(AS.libraryStatus({ running: true, done: 0, added: 0 }), { text: "Adding\u2026", error: "", running: true })
        compare(AS.libraryStatus({ running: false, done: 2, added: 2, held: 2, error: "Jellyfin: the server did not answer" }, "Jellyfin"),
                { text: "2 songs", error: "The server did not answer.", running: false })
    }

    function test_nextAndBack() {
        const l = ["source", "permissions", "send"]
        compare(AS.next(l, "source"), "permissions")
        compare(AS.next(l, "send"), "")
        compare(AS.back(l, "send"), "permissions")
        compare(AS.back(l, "source"), "")
    }

    function test_undo() {
        const l = ["source", "permissions", "connect", "order", "send", "try"]
        compare(AS.undo(l, "source", { staged: "/s" }), ["discard"])
        compare(AS.undo(l, "permissions", { turnedOn: true }), ["off"])
        compare(AS.undo(l, "permissions", { turnedOn: true, installedHere: true }), ["uninstall"])
        compare(AS.undo(l, "connect", { turnedOn: true, connectSet: ["token"] }), ["off", "clearConnect"])
        compare(AS.undo(l, "connect", { turnedOn: true, connectSet: [] }), ["off"])
        compare(AS.undo(l, "send", { turnedOn: true, connectSet: ["token"] }),
                ["off", "clearConnect", "restoreOrder", "restoreSend"])
        compare(AS.undo(["source", "send"], "send", { turnedOn: true }), ["off", "restoreSend"])
    }

    function test_status() {
        const jf = src("jf", { kind: "server" }), lb = src("lb", { kind: "scrobbler" })
        compare(AS.status(jf, "checking", null), "Connecting…")
        compare(AS.status(lb, "checking", null), "Checking…")
        compare(AS.status(jf, "done", { ok: true, account: "anna" }), "Connected as anna")
        compare(AS.status(lb, "done", { ok: true, account: "anna" }), "Signed in as anna")
        compare(AS.status(lb, "done", { ok: false, error: "Invalid token" }), "Invalid token")
        const lbs = src("listenbrainz", { kind: "scrobbler", permissions: { server: "server" }, connect: ["service", "server", "token"] })
        compare(AS.status(lbs, "checking", null), "Checking…")
        compare(AS.status(lbs, "done", { ok: true, account: "anna" }), "Signed in as anna")
        compare(AS.status(src("lastfm", { name: "Last.fm", kind: "scrobbler" }), "approving", null), "Waiting for Last.fm…")
        compare(AS.status(src("lastfm", { name: "Libre.fm", kind: "scrobbler", multiInstance: true }), "approving", null),
                "Waiting for Libre.fm…")
        compare(AS.connectAction(src("sc", { permissions: { browserStorage: ["soundcloud.com"] } })), "Sign in")
        compare(AS.status(src("folder", { kind: "folder" }), "checking", null), "Reading…")
        compare(AS.status(src("folder", { kind: "folder" }), "done", { ok: true, account: "3,912 songs" }), "3,912 songs")
        compare(AS.connectAction(src("folder", { kind: "folder", connect: ["path"] })), "Next")
        compare(AS.connectAction(src("lb", { kind: "scrobbler", connect: ["token"] })), "Next")
        verify(AS.addAnyway({ ok: false, error: "Jellyfin: the server did not answer" }))
        verify(AS.addAnyway({ ok: false, error: "No answer." }))
        verify(!AS.addAnyway({ ok: false, error: "Jellyfin: wrong user or password" }))
        verify(!AS.addAnyway({ ok: true }))
    }

    function test_serverAddress() {
        compare(AS.serverAddress("https://jf.example.com"), "https://jf.example.com")
        compare(AS.serverAddress(" http://192.168.1.10:8096/jellyfin "), "http://192.168.1.10:8096/jellyfin")
        compare(AS.serverAddress("192.168.1.10:8096"), "http://192.168.1.10:8096")
        compare(AS.serverAddress("nas"), "http://nas")
        compare(AS.serverAddress("nas.local/music"), "http://nas.local/music")
        compare(AS.serverAddress("[fd00::1]:4533"), "http://[fd00::1]:4533")
        for (const local of ["10.0.0.5", "172.16.0.1", "172.31.255.255", "127.0.0.1:8096", "169.254.3.4", "localhost:4533",
                             "jf.localhost", "nas.home.arpa", "[::1]:8096", "[fe80::1]", "[fc00::2]", "[fd12:3456::1]"])
            compare(AS.serverAddress(local), "http://" + local, local)
        compare(AS.serverAddress("jf.example.com"), "https://jf.example.com")
        compare(AS.serverAddress("jf.example.com:8920/jellyfin"), "https://jf.example.com:8920/jellyfin")
        for (const pub of ["8.8.8.8", "172.32.0.1", "172.15.0.1", "192.169.1.1", "11.0.0.1", "[2001:db8::1]:443", "[fd::1]", "[fe7f::1]", "nas.lan.example.org"])
            compare(AS.serverAddress(pub), "https://" + pub, pub)
        compare(AS.serverAddress("http://jf.example.com"), "http://jf.example.com")
        compare(AS.hostOf("jf.example.com:8096"), "jf.example.com")
        for (const bad of ["ftp://nas", "http://", "http:// nas", "nas:port", "a b", "user@nas", "nas:99999"])
            compare(AS.serverAddress(bad), null, bad)
        compare(AS.serverAddress(""), "")
        for (const ts of ["100.64.0.1", "100.101.102.103:8096", "100.127.255.255"])
            compare(AS.serverAddress(ts), "http://" + ts, ts)
        for (const pub of ["100.63.255.255", "100.128.0.1", "nas.tail1234.ts.net"])
            compare(AS.serverAddress(pub), "https://" + pub, pub)
    }

    function test_httpGuess() {
        compare(AS.httpGuess("jf.example.com:8096/jf"), "http://jf.example.com:8096/jf")
        compare(AS.httpGuess(" nas.tail1234.ts.net "), "http://nas.tail1234.ts.net")
        for (const none of ["https://jf.example.com", "http://jf.example.com", "nas", "192.168.1.10", "100.100.1.1", "a b", ""])
            compare(AS.httpGuess(none), "", none)
    }

    function test_connectErrors() {
        const jf = src("jf", { name: "Jellyfin · 2", kind: "server", permissions: { server: "server" } })
        const values = { server: "http://dsfgsdfg:8096" }
        compare(AS.connectErrors(jf, null, values), { rows: {}, status: "" })
        compare(AS.connectErrors(jf, { ok: true }, values), { rows: {}, status: "" })
        compare(AS.connectErrors(jf, { ok: false, error: "Jellyfin: wrong user or password.", setting: "password" }, values),
                { rows: { password: "Wrong user or password." }, status: "" })
        compare(AS.connectErrors(jf, { ok: false, error: "Not a server address.", setting: "server" }, values),
                { rows: { server: "Not a server address." }, status: "" })
        compare(AS.connectErrors(jf, { ok: false, error: "Jellyfin: the server did not answer (ENOTFOUND)" }, values),
                { rows: { server: "No answer from dsfgsdfg." }, status: "" })
        compare(AS.connectErrors(jf, { ok: false, error: "No answer." }, values),
                { rows: { server: "No answer from dsfgsdfg." }, status: "" })
        compare(AS.connectErrors(jf, { ok: false, error: "Jellyfin: the server answered 500" }, values),
                { rows: {}, status: "Jellyfin: the server answered 500" })
        compare(AS.connectErrors(jf, { ok: false, error: "Jellyfin: no user set.", setting: "user" }, values, ["server"]),
                { rows: {}, status: "Jellyfin: no user set." })
    }

    function test_tryError() {
        const sub = src("sub", { name: "Subsonic · nas", kind: "server", permissions: { server: "server" } })
        const values = { server: "http://gsdfgdsfg:4533" }
        compare(AS.tryError(sub, "Subsonic: the server did not answer (ENOTFOUND)", { kind: "noAnswer" }, values),
                { text: "No answer from gsdfgdsfg.", fix: "retry" })
        compare(AS.tryError(sub, "timeout", {}, {}), { text: "No answer.", fix: "retry" })
        compare(AS.tryError(sub, "Subsonic: no user set.", { kind: "setup", setting: "user" }, values),
                { text: "No user set.", fix: "setup" })
        compare(AS.tryError(sub, "Subsonic stopped and is starting again. Try again in a moment.", { kind: "crashed" }, values),
                { text: "Crashed.", fix: "retry" })
        compare(AS.tryError(sub, "Subsonic isn't running.", { kind: "stopped" }, values), { text: "Not running.", fix: "setup" })
        compare(AS.tryError(sub, "Subsonic: HTTP 418", { kind: "own" }, values), { text: "HTTP 418.", fix: "retry" })
    }

    function test_trail() {
        compare(AS.trail(["source", "permissions", "connect", "order", "try"], "source").map((t) => t.label),
                ["Permissions", "Connect", "Order", "Test"])
        compare(AS.trail(["source", "connect", "also", "try"], "source").map((t) => t.label), ["Connect", "Scrobbling", "Test"])
        compare(AS.trail(["source", "connect", "also", "send"], "scrobbler").map((t) => t.label), ["Connect", "Source", "Send"])
        compare(AS.trail(["source"], "source"), [])
        compare(AS.trail(["source", "connect"], "source")[0].step, "connect")
    }

    function test_rowShown() {
        const schema = [{ key: "server", type: "select", default: "lb", options: [{ value: "lb" }, { value: "other" }] },
                        { key: "address", type: "text", when: { key: "server", value: "other" } },
                        { key: "token", type: "secret" }]
        verify(!AS.rowShown(schema[1], {}, schema))
        verify(AS.rowShown(schema[1], { server: "other" }, schema))
        verify(!AS.rowShown(schema[1], { server: "lb" }, schema))
        verify(AS.rowShown(schema[2], {}, schema))
    }

    function test_moved() {
        compare(AS.moved(["downloaded", "youtube", "jf"], "jf", -1), ["downloaded", "jf", "youtube"])
        compare(AS.moved(["downloaded", "youtube", "jf"], "jf", 1), ["downloaded", "youtube", "jf"])
        compare(AS.moved(["jf", "youtube"], "jf", -1), ["jf", "youtube"])
    }

    function test_tryStatus() {
        compare(AS.tryStatus("searching"), "Searching…")
        compare(AS.tryStatus("done", 12), "")
        compare(AS.tryStatus("done", 0), "Nothing found.")
        compare(AS.tryStatus("error", 0, "the server did not answer"), "the server did not answer")
    }

    function test_connectRows() {
        const pathRow = { key: "path", type: "text", label: "Folder", pick: "folder" }
        const schema = [{ key: "folders", type: "list", label: "Folders", connect: true, items: [pathRow] },
                        { key: "token", type: "secret", label: "Token", connect: true },
                        { key: "other", type: "text", label: "Other" }]
        compare(AS.connectRows(schema, ["folders", "token"]),
                [Object.assign({ draftOf: "folders" }, pathRow), schema[1]])
        compare(AS.listOf(schema, ["folders", "token"]), schema[0])
        compare(AS.listOf(schema, ["token"]), null)
    }

    function test_withDraft() {
        compare(AS.withDraft([], { path: "/a" }), [{ path: "/a" }])
        compare(AS.withDraft([{ key: "k", path: "/x" }, { key: "m", path: "/y" }], { path: "/a" }),
                [{ key: "k", path: "/a" }, { key: "m", path: "/y" }])
        compare(AS.withDraft([{ key: "k", path: "/x" }], {}), [{ key: "k", path: "/x" }])
        compare(AS.draftOf([{ key: "k", address: "smb://a/m", user: "u", password: "p" }]),
                { address: "smb://a/m", user: "u", password: "p" })
        compare(AS.draftOf([]), {})
    }

    function jf(id, o) {
        return src(id, Object.assign({ name: "Jellyfin · " + id, plugin: "jellyfin", pluginName: "Jellyfin",
                                       multiInstance: true, kind: "server" }, o || {}))
    }
    function test_instancesAreOneEntry() {
        const ps = [jf("jellyfin", { enabled: false }), jf("jellyfin.k3x9q2", { enabled: true }), src("SoundCloud")]
        compare(AS.groups(ps, "")[1].items, [{ id: "jellyfin", name: "Jellyfin", word: "Server", act: "another", label: "Add another" }])
        compare(AS.groups(ps, "jelly")[0].items.length, 1)
        compare(AS.groups([jf("jellyfin")], "")[0].items, [{ id: "jellyfin", name: "Jellyfin", word: "Server", act: "steps", label: "Add" }])
    }
    function test_picked() {
        const ps = [jf("jellyfin", { enabled: true }), src("sc", { enabled: true }), src("off")]
        compare(AS.picked(ps, "jellyfin", false, { act: "another" }), "another")
        compare(AS.picked(ps, "off", false, { act: "steps" }), "steps")
        compare(AS.picked(ps, "off", true, { act: "steps" }), "steps")
        compare(AS.picked(ps, "jellyfin", false, { act: "also" }), "also")
        compare(AS.picked(ps, "jellyfin", false, { act: "further" }), "further")
        compare(AS.picked(ps, "jellyfin", true, { act: "another" }), "steps")
        const two = [jf("jellyfin", { enabled: true }), jf("jellyfin.k3x9q2", { enabled: false })]
        compare(AS.picked(two, "jellyfin.k3x9q2", false, null), "steps")
        compare(AS.picked(two, "jellyfin", false, null), "page")
    }
    function test_copyItem() {
        const p = jf("jellyfin")
        compare(AS.copyItem(p, [{ id: "jellyfin" }]), { id: "jellyfin", act: "another" })
        compare(AS.copyItem(p, []), { id: "jellyfin", act: "steps" })
    }
    function test_anotherSkipsPermissions() {
        const p = jf("jellyfin.k3x9q2", { warnings: ["Sees what you play."], permissions: { server: "server" } })
        compare(AS.steps(p, "order", true), ["source", "connect", "order", "try"])
        compare(AS.undo(["source", "connect"], "connect", { turnedOn: true, another: true, connectSet: ["server"] }),
                ["removeInstance"])
    }

    function test_stepsByRole() {
        const dual = src("jf", { kind: "server", permissions: { server: "server" }, sourceRoles: ["stream", "catalogue", "scrobbler"] })
        compare(AS.steps(dual, "order", false, "source"), ["source", "connect", "also", "order", "try"])
        compare(AS.steps(dual, "order", false, "scrobbler"), ["source", "connect", "also", "send"])
        compare(AS.alsoRole("source"), "scrobbler")
        compare(AS.alsoRole("scrobbler"), "source")
    }

    function test_inline() {
        const folder = src("folder", { kind: "folder", connect: ["folders"], settings: [{ key: "folders", type: "list", connect: true,
                       items: [{ key: "path", type: "text", pick: "folder" }] }] })
        compare(AS.inline(folder), { list: "folders", rows: [{ key: "path", type: "text", pick: "folder" }] })
        const share = src("share", { kind: "share", connect: ["shares"], settings: [{ key: "shares", type: "list", connect: true,
                      items: [{ key: "address", type: "text" }, { key: "user", type: "text" }, { key: "password", type: "secret" }] }] })
        compare(AS.inline(share).rows.length, 3)
        const pod = src("podcast", { kind: "feed", connect: ["feed"], settings: [{ key: "feed", type: "text", connect: true },
                                                                              { key: "other", type: "text" }] })
        compare(AS.inline(pod), { list: "", rows: [{ key: "feed", type: "text", connect: true }] })
        compare(AS.inline(src("jf", { connect: ["server", "user"], settings: [{ key: "server", type: "text" }, { key: "user", type: "text" }] })), null)
        compare(AS.inline(Object.assign({}, pod, { warnings: ["Sees what you play."] })), null)
        compare(AS.inline(src("sc", { permissions: { browserStorage: ["soundcloud.com"] } })), null)
        compare(AS.inline(src("sc")), null)
        compare(AS.inline(src("x", { connect: ["on"], settings: [{ key: "on", type: "toggle" }] })), null)
        verify(!AS.rowAsked(1, null, {}, AS.inline(share).rows))
        verify(AS.rowAsked(0, null, {}, AS.inline(share).rows))
        verify(AS.rowAsked(2, { ok: false, error: "Wrong user or password." }, {}, AS.inline(share).rows))
        verify(!AS.rowAsked(2, { ok: false, error: "No answer from nas." }, {}, AS.inline(share).rows))
        verify(AS.rowAsked(1, null, { user: "anna" }, AS.inline(share).rows))
    }

    function test_appended() {
        compare(AS.appended([], "path", { path: "/a" }), [{ path: "/a" }])
        compare(AS.appended([{ key: "k", path: "/a" }], "path", { path: "/b" }), [{ key: "k", path: "/a" }, { path: "/b" }])
        compare(AS.appended([{ key: "k", address: "smb://a/m" }], "address", { address: "smb://a/m", user: "u" }),
                [{ key: "k", address: "smb://a/m", user: "u" }])
    }

    function test_stationSearch() {
        const radio = src("radio", { kind: "station" })
        verify(AS.stationSearch(radio, "jazz fm"))
        verify(!AS.stationSearch(radio, "https://radio.example.com/stream"))
        verify(!AS.stationSearch(radio, "kexp.org/live"))
        verify(!AS.stationSearch(radio, ""))
        verify(!AS.stationSearch(src("podcast", { kind: "feed" }), "jazz"))
    }
}
