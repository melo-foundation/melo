// ctest: melo stubs
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/sourcepage.js" as SP

Item {
    id: root
    width: 200; height: 100

    TestCase {
        name: "SourcePage"
        when: windowShown

        property var win: null
        property var g: Function("return this")()
        property var wasSidecar: null
        property var wasUi: null
        property var wasSettings: null
        property var log: []
        property var store: ({})
        property var check: ({ ok: true, account: "anna" })
        property string keyring: "ok"
        property var ui: ({})
        property bool holdSettings: false
        property var held: []
        function answer(r) { const cbs = held; held = []; for (const cb of cbs) cb(r || { ok: true, result: { values: store, keyring: keyring } }) }
        function initTestCase() {
            const tc = this
            wasSettings = g.Settings
            g.Settings = { playFrom: "order", playOrder: () => undefined,
                           uiGet: (k, f) => (k in tc.ui ? tc.ui[k] : f),
                           uiSet: (k, v) => { tc.ui = Object.assign({}, tc.ui, { [k]: v }); tc.win.uiGen++ },
                           uiApply: (vals, remove) => { const m = Object.assign({}, tc.ui, vals); for (const k of remove) delete m[k]
                                                        tc.ui = m; tc.win.uiGen++ },
                           cookieProfile: "Default", cookieSource: "guest", homeSource: "ytmusic", sourcesFor: () => undefined }
            const c = Qt.createComponent("../../src/qml/components/SettingsWindow.qml")
            verify(c.status === Component.Ready, c.errorString())
            win = c.createObject(null, { width: 900, height: 700 })
            verify(win !== null)
            wasSidecar = g.sidecar; wasUi = g.PluginUi
            g.PluginUi = { has: () => false }
            g.sidecar = { setPluginEnabled: () => {}, setPluginGrants: (id, p) => tc.log.push("grants " + JSON.stringify(p)),
                          rescanPlugins: () => {},
                          rpc: (m, a, cb) => {
                              tc.log.push(m + (m === "plugins/setSetting" ? " " + a.key + "=" + JSON.stringify(a.value) : ""))
                              if (m === "plugins/getSettings") {
                                  if (tc.holdSettings) { tc.held = tc.held.concat([cb]); return }
                                  cb({ ok: true, result: { values: tc.store, keyring: tc.keyring } }); return
                              }
                              if (m === "plugins/setSetting") {
                                  tc.store = Object.assign({}, tc.store, { [a.key]: a.value })
                                  cb({ ok: true, result: { values: tc.store } }); return
                              }
                              if (m === "plugins/check") { cb({ ok: true, result: tc.check }); return }
                              cb({ ok: true, result: { values: {}, files: [] } }) } }
            win.show(); win.requestActivate(); waitForRendering(win.contentItem)
        }
        function cleanupTestCase() { win.hide(); win.destroy(); g.sidecar = wasSidecar; g.PluginUi = wasUi; g.Settings = wasSettings }
        function init() {
            win.requestActivate()
            tryVerify(() => win.active)
            log = []
            ui = ({})
            store = { server: "http://nas:8096", user: "anna", password: "pw" }
            check = { ok: true, account: "anna" }
            keyring = "ok"
        }
        function cleanup() { holdSettings = false; held = []; win.pageShapes = ({}); win.pluginSettingsFor = ""; win.sourceAccounts = ({}); win.pluginList = []; win.tab = "general"; wait(20) }

        function shown(name) {
            let hit = null
            const walk = (it) => { if (it.objectName === name && it.visible) hit = it; for (const c of it.children) if (!hit) walk(c) }
            walk(win.contentItem)
            return hit
        }
        function has(name) {
            const box = shown(name)
            verify(box !== null, name + " is shown")
            return (box.textInput !== undefined ? box.textInput : box).activeFocus
        }
        function writes() { return log.filter((c) => c.indexOf("plugins/setSetting") === 0) }

        function jellyfin(o) {
            return Object.assign({ id: "jf", name: "Jellyfin", state: "running", enabled: true, capabilities: ["source"],
                     permissions: { server: "server" }, warnings: [], grants: {}, sourceRoles: ["stream", "catalogue"],
                     sources: [{ id: "jf", name: "Jellyfin", roles: ["stream", "catalogue"] }], kind: "server",
                     checks: true, connect: ["server", "user", "password"],
                     settings: [{ key: "server", type: "text", label: "Server", connect: true },
                                { key: "user", type: "text", label: "User", connect: true },
                                { key: "password", type: "secret", label: "Password", connect: true },
                                { key: "transcode", type: "toggle", label: "Transcode" }] }, o || {})
        }
        function openJellyfin(o) {
            win.pluginList = [jellyfin(o)]
            win.tab = "sources"; wait(50)
            win.openSourcePage("jf"); wait(50)
            compare(win.pluginSettingsFor, "jf")
            log = []
        }

        function lastfm() {
            return { id: "lfm", name: "Last.fm", state: "running", enabled: true, capabilities: ["source"], permissions: {},
                     warnings: [], grants: {}, sourceRoles: ["scrobbler"], sources: [{ id: "lfm", name: "Last.fm", roles: ["scrobbler"] }],
                     kind: "scrobbler", checks: true, connect: ["apiKey", "secret"],
                     settings: [{ key: "apiKey", type: "text", label: "API key", connect: true },
                                { key: "secret", type: "secret", label: "Shared secret", connect: true }] }
        }
        function openLastfm(signedOut) {
            win.pluginList = [lastfm()]
            win.tab = "sources"; wait(50)
            win.openSourcePage("lfm"); wait(50)
            win.scrobbleTargets = [{ source: "lfm", name: "Last.fm", on: true, signedOut: signedOut || undefined }]
            wait(20)
            log = []
        }

        function test_a_signed_out_scrobbler_signs_in_from_its_page() {
            store = { apiKey: "k", secret: "s" }
            openLastfm(true)
            verify(shown("pageSignInRow") !== null)
            shown("pageSignIn").clicked(); wait(20)
            compare(log.filter((c) => c === "plugins/check").length, 1)
            compare(writes(), [], "signing in writes no settings")
            compare(win.sourceAccounts.lfm.account, "anna")
            verify(log.indexOf("scrobble/targets") >= 0)
            compare(shown("pageSignInRow"), null)
            compare(win.pluginSettingsFor, "lfm")
            win.scrobbleTargets = []
        }

        function test_a_failed_sign_in_shows_why_and_keeps_the_row() {
            store = { apiKey: "k", secret: "s" }
            check = { ok: false, error: "Last.fm: not approved in the browser" }
            openLastfm(true)
            shown("pageSignIn").clicked(); wait(20)
            compare(win.pagePhase, "")
            compare(win.pageResult.ok, false)
            verify(shown("pageSignInRow") !== null)
            win.scrobbleTargets = []
        }

        function test_a_signed_in_scrobbler_has_no_sign_in() {
            store = { apiKey: "k", secret: "s" }
            openLastfm(false)
            compare(shown("pageSignInRow"), null)
            win.scrobbleTargets = []
        }

        function test_a_source_page_has_cancel_and_ok() {
            openJellyfin()
            verify(shown("pageCancel") !== null)
            verify(shown("pageOk") !== null)
            compare(shown("pluginBack"), null)
            compare(shown("pageSaveAnyway"), null)
        }

        function test_cancel_leaves_the_stored_settings() {
            openJellyfin()
            const before = JSON.stringify(store)
            shown("pluginInput_server").edited("http://other:8096")
            shown("pluginInput_password").edited("nope")
            shown("pluginInput_server").committed("http://other:8096")
            compare(shown("pluginInput_server").text, "http://other:8096")
            compare(writes(), [], "typing writes nothing")
            shown("pageCancel").clicked(); wait(20)
            compare(win.pluginSettingsFor, "")
            compare(JSON.stringify(store), before)
            compare(writes(), [])
            compare(log.indexOf("plugins/check"), -1)
            win.openSourcePage("jf"); wait(50)
            compare(shown("pluginInput_server").text, "http://nas:8096")
        }

        function test_ok_with_a_bad_server_stops_at_server() {
            openJellyfin()
            shown("pluginInput_server").edited("smb://nas")
            shown("pageOk").clicked(); wait(20)
            compare(win.pluginSettingsFor, "jf", "the page stays")
            compare(shown("pluginRow_server").error, "Not a server address.")
            compare(writes(), [])
            compare(log.indexOf("plugins/check"), -1)
            shown("pluginInput_server").edited("nas:8096")
            compare(shown("pluginRow_server").error, "")
        }

        function test_ok_with_no_answer_offers_save_anyway() {
            openJellyfin()
            check = { ok: false, error: "Jellyfin: the server did not answer" }
            shown("pluginInput_server").edited("http://gone:8096")
            shown("pageOk").clicked(); wait(20)
            compare(win.pluginSettingsFor, "jf")
            compare(shown("pluginRow_server").error, "No answer from gone.")
            compare(store.server, "http://nas:8096", "the old server is put back")
            verify(shown("pageSaveAnyway") !== null)
            log = []
            shown("pageSaveAnyway").clicked(); wait(20)
            compare(log.indexOf("plugins/check"), -1)
            compare(store.server, "http://gone:8096")
            compare(win.pluginSettingsFor, "")
        }

        function test_ok_with_a_wrong_password_stops_at_password() {
            openJellyfin()
            check = { ok: false, error: "Jellyfin: wrong user or password.", setting: "password" }
            shown("pluginInput_password").edited("nope")
            shown("pageOk").clicked(); wait(20)
            compare(win.pluginSettingsFor, "jf")
            compare(shown("pluginRow_password").error, "Wrong user or password.")
            compare(shown("pluginRow_server").error, "")
            compare(store.password, "pw")
            compare(shown("pluginInput_password").text, "nope", "the box keeps what was typed")
            compare(shown("pageSaveAnyway"), null)
        }

        function test_ok_with_good_details_saves_and_closes() {
            openJellyfin()
            shown("pluginInput_server").edited("other:8096")
            shown("pluginInput_user").edited("bob ")
            shown("pageOk").clicked(); wait(20)
            compare(writes(), ['plugins/setSetting server="http://other:8096"', 'plugins/setSetting user="bob"'])
            verify(log.indexOf("plugins/check") > log.indexOf('plugins/setSetting user="bob"'), "checked after the writes")
            compare(store.server, "http://other:8096")
            compare(store.user, "bob")
            compare(win.pluginSettingsFor, "")
            compare(win.sourceAccounts.jf.account, "anna")
        }

        function test_ok_writes_a_switch_without_a_check() {
            openJellyfin()
            const toggle = shown("pluginToggle_transcode")
            verify(toggle !== null)
            compare(toggle.checked, false)
            toggle.toggled(true); wait(10)
            compare(toggle.checked, true, "the switch flips")
            compare(writes(), [])
            shown("pageOk").clicked(); wait(20)
            compare(writes(), ['plugins/setSetting transcode=true'])
            compare(log.indexOf("plugins/check"), -1)
            compare(win.pluginSettingsFor, "")
        }

        function test_enter_acts_as_ok() {
            openJellyfin()
            const box = shown("pluginInput_user")
            box.textInput.forceActiveFocus()
            box.textInput.selectAll()
            for (const ch of "bob") keyClick(ch)
            compare(writes(), [])
            keyClick(Qt.Key_Return); wait(20)
            compare(store.user, "bob")
            verify(log.indexOf("plugins/check") >= 0)
            compare(win.pluginSettingsFor, "")
        }

        function test_escape_cancels() {
            openJellyfin()
            const box = shown("pluginInput_user")
            box.textInput.forceActiveFocus()
            box.textInput.selectAll()
            for (const ch of "bob") keyClick(ch)
            keyClick(Qt.Key_Escape); wait(20)
            compare(win.pluginSettingsFor, "")
            verify(win.visible, "Escape closes the page, not the window")
            compare(store.user, "anna")
            compare(writes(), [])
        }

        function test_tab_ends_with_ok_then_cancel() {
            openJellyfin()
            shown("pluginInput_password").textInput.forceActiveFocus()
            keyClick(Qt.Key_Tab); wait(10)
            verify(has("pluginToggle_transcode"), "focus is on " + win.activeFocusItem)
            shown("sourceLossless").forceActiveFocus()
            keyClick(Qt.Key_Tab); wait(10)
            verify(has("pageOk"), "focus is on " + win.activeFocusItem)
            keyClick(Qt.Key_Tab); wait(10)
            verify(has("pageCancel"))
            keyClick(Qt.Key_Backtab, Qt.ShiftModifier); wait(10)
            verify(has("pageOk"))
        }

        function test_copies_ask_their_accounts() {
            const copy = (id, name) => jellyfin({ id: id, name: name, multiInstance: true, plugin: "jellyfin", pluginName: "Jellyfin" })
            win.pluginList = [copy("jf", "Jellyfin · 1"), copy("jf.k3x9q2", "Jellyfin · work"), lastfm()]
            win.tab = "plugins"; wait(50)
            log = []
            win.openPluginSettings("jf"); wait(50)
            compare(log.filter((c) => c === "plugins/check"), ["plugins/check", "plugins/check"])
            compare(shown("pluginCopy_jf").desc, "anna")
            compare(shown("pluginCopy_jf.k3x9q2").desc, "anna")
            verify(shown("pluginAddCopy") !== null)
        }

        function test_name_and_quality_wait_for_ok() {
            openJellyfin({ multiInstance: true, plugin: "jellyfin", pluginName: "Jellyfin" })
            shown("instanceName").edited("Attic")
            shown("sourceSampleRate").picked("48000"); wait(10)
            compare(shown("sourceSampleRate").label, "48 kHz")
            compare(ui, ({}))
            compare(log.filter((c) => c.indexOf("renameInstance") >= 0), [])
            shown("pageOk").clicked(); wait(20)
            compare(log.filter((c) => c.indexOf("renameInstance") >= 0).length, 1)
            compare(ui["sourceQuality.jf"], { sampleRate: 48000 })
            compare(win.pluginSettingsFor, "")
        }

        function test_a_folder_list_acts_at_once() {
            store = { folders: [{ key: "a", path: "/music" }, { key: "b", path: "/more" }] }
            const folder = { id: "folder", name: "Music folder", state: "running", enabled: true, capabilities: ["source"],
                             builtin: true, bundled: true, kind: "folder", permissions: {}, warnings: [], grants: {},
                             sourceRoles: ["stream", "catalogue"], sources: [], connect: ["folders"],
                             settings: [{ key: "folders", type: "list", label: "Folders", add: "Add folder…", connect: true,
                                          items: [{ key: "path", type: "text", label: "Folder", pick: "folder" }] }] }
            win.pluginList = [folder]
            win.tab = "sources"; wait(50)
            win.openSourcePage("folder"); wait(50)
            verify(shown("pageOk") !== null)
            verify(shown("pageCancel") !== null)
            shown("listRemove_b").clicked(); wait(20)
            compare(writes(), ['plugins/setSetting folders=[{"key":"a","path":"/music"}]'])
            compare(win.pluginSettingsFor, "folder")
            shown("pageCancel").clicked(); wait(20)
            compare(store.folders.length, 1, "Cancel does not bring a removed folder back")
        }

        function test_a_share_entry_is_checked_on_ok() {
            store = { shares: [{ key: "s", address: "smb://nas/music", user: "anna", password: "pw" }] }
            const share = { id: "share", name: "Network share", state: "running", enabled: true, capabilities: ["source"],
                            builtin: true, bundled: true, kind: "share", permissions: {}, warnings: [], grants: {},
                            sourceRoles: ["stream", "catalogue"], sources: [], connect: ["shares"],
                            settings: [{ key: "shares", type: "list", label: "Shares", connect: true,
                                         items: [{ key: "address", type: "text", label: "Address" }, { key: "user", type: "text", label: "User" },
                                                 { key: "password", type: "secret", label: "Password" }] }] }
            win.pluginList = [share]
            win.tab = "sources"; wait(50)
            win.openSourcePage("share"); wait(50)
            shown("listInput_s_password").edited("nope")
            compare(writes(), [])
            check = { ok: false, error: "Wrong user or password.", entries: [{ key: "s", error: "Wrong user or password." }] }
            shown("pageOk").clicked(); wait(20)
            compare(win.pluginSettingsFor, "share")
            compare(shown("listEntry_s").error, "Wrong user or password.")
            compare(store.shares[0].password, "pw")
            check = { ok: true, entries: [{ key: "s", value: "7 songs" }] }
            shown("pageOk").clicked(); wait(20)
            compare(store.shares[0].password, "nope")
            compare(win.pluginSettingsFor, "")
        }

        function test_a_page_shows_placeholders_until_its_settings_come() {
            holdSettings = true
            win.pluginList = [jellyfin()]
            win.tab = "sources"; wait(50)
            win.openSourcePage("jf"); wait(50)
            compare(win.pageLoad, "loading")
            verify(shown("pageCancel") !== null, "the header and its buttons show at once")
            const row = shown("pluginRow_server")
            verify(row !== null, "the row and its label show at once")
            compare(row.name, "Server")
            const skel = shown("pageSkeleton_server")
            verify(skel !== null, "the control waits as a placeholder")
            compare(shown("pluginInput_server"), null)
            verify(shown("pageSkeleton_transcode") !== null)
            compare(shown("pluginToggle_transcode"), null)
            const h = row.height, sw = skel.width, y = shown("pluginRow_transcode").y
            answer(); wait(30)
            compare(win.pageLoad, "")
            compare(shown("pageSkeleton_server"), null)
            const input = shown("pluginInput_server")
            verify(input !== null)
            compare(input.text, "http://nas:8096")
            compare(input.width, sw, "the placeholder had the box's width")
            compare(shown("pluginRow_server").height, h, "no row moves when the settings come")
            compare(shown("pluginRow_transcode").y, y)
            verify(shown("pluginToggle_transcode") !== null)
        }

        function test_a_list_waits_as_placeholder_rows() {
            store = { folders: [{ key: "a", path: "/music" }, { key: "b", path: "/more" }] }
            const folder = { id: "folder", name: "Music folder", state: "running", enabled: true, capabilities: ["source"],
                             builtin: true, bundled: true, kind: "folder", permissions: {}, warnings: [], grants: {},
                             sourceRoles: ["stream", "catalogue"], sources: [], connect: ["folders"],
                             settings: [{ key: "folders", type: "list", label: "Folders", add: "Add folder…", connect: true,
                                          items: [{ key: "path", type: "text", label: "Folder", pick: "folder" }] }] }
            win.pluginList = [folder]
            win.tab = "sources"; wait(50)
            const count = () => { let n = 0
                const walk = (it) => { if (it.objectName === "listSkeleton" && it.visible) n++; for (const c of it.children) walk(c) }
                walk(win.contentItem); return n }
            holdSettings = true
            win.openSourcePage("folder"); wait(50)
            compare(count(), 1, "one placeholder the first time")
            verify(shown("listAdd_folders") !== null, "Add folder… shows at once")
            answer(); wait(30)
            compare(count(), 0)
            verify(shown("listEntry_a") !== null)
            verify(shown("listEntry_b") !== null)
            win.pluginSettingsFor = ""; wait(20)
            win.openSourcePage("folder"); wait(50)
            compare(count(), 2, "as many as it held")
            answer(); wait(30)
        }

        function test_a_source_turned_off_shows_its_settings() {
            openJellyfin({ enabled: false, state: "stopped", checks: false })
            compare(shown("pluginInput_server").text, "http://nas:8096")
            compare(shown("pluginInput_user").text, "anna")
            verify(shown("pluginToggle_transcode") !== null)
            verify(shown("sourceSampleRate") !== null)
        }
        function test_a_source_that_failed_to_start_shows_its_settings() {
            openJellyfin({ state: "error", error: "Jellyfin: crashed on start", checks: false })
            compare(shown("pluginInput_server").text, "http://nas:8096")
            verify(shown("pluginToggle_transcode") !== null)
        }

        function test_a_failed_read_shows_the_error_and_retry() {
            holdSettings = true
            win.pluginList = [jellyfin()]
            win.tab = "sources"; wait(50)
            win.openSourcePage("jf"); wait(50)
            answer({ ok: false, error: "timeout" }); wait(30)
            const err = shown("pageLoadError")
            verify(err !== null, "the error shows")
            compare(err.message, "The settings didn't load. Try again.")
            const retry = shown("pageRetry")
            verify(retry !== null)
            const ey = err.mapToItem(null, 0, err.height / 2).y, ry = retry.mapToItem(null, 0, retry.height / 2).y
            verify(Math.abs(ey - ry) < 1, "the message and Retry on one line")
            verify(retry.mapToItem(null, 0, 0).x > err.mapToItem(null, 0, 0).x + err.width / 2, "Retry at the row's end")
            compare(shown("pluginRow_server"), null, "no rows without their settings")
            verify(shown("pageCancel") !== null)
            log = []
            shown("pageRetry").clicked(); wait(20)
            compare(log.filter((c) => c === "plugins/getSettings").length, 1)
            compare(win.pageLoad, "loading")
            compare(shown("pageLoadError"), null)
            verify(shown("pageSkeleton_server") !== null)
            answer(); wait(30)
            compare(win.pageLoad, "")
            compare(shown("pluginInput_server").text, "http://nas:8096")
        }

        function test_a_failed_refetch_keeps_the_page() {
            openJellyfin()
            holdSettings = true
            win.fetchPluginSettings(); wait(20)
            answer({ ok: false, error: "timeout" }); wait(30)
            compare(win.pageLoad, "")
            compare(shown("pluginInput_server").text, "http://nas:8096")
            compare(shown("pageLoadError"), null)
        }

        function test_plugins_tab_pages() {
            store = {}
            const lyrics = { id: "lyrics", name: "Lyrics", state: "running", enabled: true, capabilities: ["lyrics"],
                             permissions: {}, warnings: [], grants: {}, sources: [], settings: [], version: "1.0" }
            const withKey = Object.assign({}, lyrics, { id: "keyed", name: "Keyed",
                                                        settings: [{ key: "token", type: "text", label: "Token" }] })
            win.pluginList = [lyrics, withKey]
            win.tab = "plugins"; wait(50)
            win.openPluginSettings("lyrics"); wait(50)
            verify(shown("pluginBack") !== null)
            compare(shown("pageOk"), null)
            win.pluginSettingsFor = ""; wait(20)
            win.openPluginSettings("keyed"); wait(50)
            compare(shown("pluginBack"), null)
            verify(shown("pageOk") !== null)
            shown("pluginInput_token").edited("abc")
            shown("pageOk").clicked(); wait(20)
            compare(writes(), ['plugins/setSetting token="abc"'])
            compare(log.indexOf("plugins/check"), -1)
        }

        readonly property string hardPassword: " pw+/=&%20\"' é日 "
        function typeInto(name, s) {
            const box = shown(name)
            box.textInput.forceActiveFocus()
            box.textInput.selectAll()
            for (const ch of s) {
                if (ch.charCodeAt(0) < 128) keyClick(ch)
                else box.textInput.insert(box.textInput.cursorPosition, ch)
            }
            compare(box.text, s)
        }
        function test_ok_writes_the_password_as_typed() {
            openJellyfin()
            typeInto("pluginInput_password", hardPassword)
            compare(writes(), [])
            shown("pageOk").clicked(); wait(20)
            compare(writes(), ["plugins/setSetting password=" + JSON.stringify(hardPassword)])
            compare(store.password, hardPassword)
            compare(win.pluginSettingsFor, "")
            win.openSourcePage("jf"); wait(50)
            log = []
            typeInto("pluginInput_password", " x ")
            keyClick(Qt.Key_Return); wait(20)
            compare(writes(), ['plugins/setSetting password=" x "'])
        }

        function test_leaving_writes_no_half_typed_password() {
            const leave = [() => shown("pageCancel").clicked(),
                           () => keyClick(Qt.Key_Escape),
                           () => { win.tab = "general" },
                           () => { win.hide(); wait(20); win.show(); win.requestActivate(); tryVerify(() => win.active) }]
            for (let i = 0; i < leave.length; i++) {
                openJellyfin()
                typeInto("pluginInput_password", " half")
                leave[i](); wait(20)
                compare(win.pluginSettingsFor, "", "way " + i)
                compare(writes(), [], "way " + i)
                compare(store.password, "pw", "way " + i)
                compare(log.indexOf("plugins/check"), -1, "way " + i)
                win.tab = "sources"; wait(20)
                win.openSourcePage("jf"); wait(50)
                compare(shown("pluginInput_password").text, "", "way " + i)
                verify(shown("pluginInput_password").held, "way " + i)
                win.pluginSettingsFor = ""; wait(20)
            }
        }

        function test_a_wrong_password_shows_above_the_keyring_note() {
            keyring = "none"
            openJellyfin()
            const row = shown("pluginRow_password")
            const note = "Kept until melo quits: no keyring took it. Set up a keyring, such as GNOME Keyring or KWallet."
            compare(row.error, "")
            compare(row.note, note)
            check = { ok: false, error: "Jellyfin: wrong user or password.", setting: "password" }
            shown("pluginInput_password").edited("nope")
            shown("pageOk").clicked(); wait(20)
            compare(row.error, "Wrong user or password.")
            compare(row.note, note)
            const findIn = (it, name) => { if (it.objectName === name) return it
                                           for (const c of it.children) { const h = findIn(c, name); if (h) return h } return null }
            const err = findIn(row, "rowError"), nt = findIn(row, "rowNote")
            verify(err && err.visible && nt && nt.visible)
            compare(err.text, "Wrong user or password.")
            compare(nt.text, note)
            verify(nt.mapToItem(row, 0, 0).y >= err.mapToItem(row, 0, err.height).y, "the note is under the error")
            verify(row.height >= nt.mapToItem(row, 0, nt.height).y, "the row holds both lines")
        }

        function findIn(it, name) {
            if (it.objectName === name) return it
            for (const c of it.children) { const h = findIn(c, name); if (h) return h }
            return null
        }
        function mask(box) { const m = findIn(box, "heldMask"); return m && m.visible ? m.text : "" }

        function test_a_held_password_shows_a_mask() {
            store = { server: "http://nas:8096", user: "anna", password: "a much longer password" }
            openJellyfin()
            const box = shown("pluginInput_password")
            compare(box.text, "", "the value never reaches the box")
            verify(box.held)
            compare(mask(box), box.textInput.passwordCharacter.repeat(8))
            store = Object.assign({}, store, { password: "pw" })
            win.fetchPluginSettings(); wait(20)
            compare(mask(shown("pluginInput_password")), shown("pluginInput_password").textInput.passwordCharacter.repeat(8), "the same mask for any length")
        }

        function test_no_password_shows_no_mask() {
            store = { server: "http://nas:8096", user: "anna", password: "" }
            openJellyfin()
            const box = shown("pluginInput_password")
            verify(!box.held)
            compare(mask(box), "")
        }

        function test_ok_keeps_an_untouched_held_password() {
            openJellyfin()
            shown("pluginInput_user").edited("bob")
            shown("pageOk").clicked(); wait(20)
            compare(writes(), ['plugins/setSetting user="bob"'])
            compare(store.password, "pw")
        }

        function test_typing_replaces_a_held_password() {
            openJellyfin()
            typeInto("pluginInput_password", "new")
            compare(mask(shown("pluginInput_password")), "")
            for (let i = 0; i < 3; i++) keyClick(Qt.Key_Backspace)
            compare(shown("pluginInput_password").text, "")
            shown("pluginInput_server").textInput.forceActiveFocus(); wait(10)
            compare(mask(shown("pluginInput_password")), shown("pluginInput_password").textInput.passwordCharacter.repeat(8), "erased: the mask is back")
            shown("pageOk").clicked(); wait(20)
            compare(writes(), [])
            compare(store.password, "pw")
            win.openSourcePage("jf"); wait(50)
            log = []
            typeInto("pluginInput_password", "new")
            shown("pageOk").clicked(); wait(20)
            compare(writes(), ['plugins/setSetting password="new"'])
            compare(store.password, "new")
        }

        function test_a_share_entry_password_shows_a_mask() {
            store = { shares: [{ key: "s", address: "smb://nas/music", user: "anna", password: "pw" }] }
            const share = { id: "share", name: "Network share", state: "running", enabled: true, capabilities: ["source"],
                            builtin: true, bundled: true, kind: "share", permissions: {}, warnings: [], grants: {},
                            sourceRoles: ["stream", "catalogue"], sources: [], connect: ["shares"],
                            settings: [{ key: "shares", type: "list", label: "Shares", connect: true,
                                         items: [{ key: "address", type: "text", label: "Address" }, { key: "user", type: "text", label: "User" },
                                                 { key: "password", type: "secret", label: "Password" }] }] }
            win.pluginList = [share]
            win.tab = "sources"; wait(50)
            win.openSourcePage("share"); wait(50)
            const box = shown("listInput_s_password")
            compare(box.text, "")
            verify(box.held)
            compare(mask(box), box.textInput.passwordCharacter.repeat(8))
            box.edited("x"); box.edited("")
            shown("listInput_s_user").edited("bob")
            check = { ok: true, entries: [{ key: "s", value: "7 songs" }] }
            shown("pageOk").clicked(); wait(20)
            compare(store.shares[0].user, "bob")
            compare(store.shares[0].password, "pw")
        }

        function test_the_keyring_note_is_not_an_error() {
            keyring = "none"
            openJellyfin()
            const nt = findIn(shown("pluginRow_password"), "rowNote")
            verify(nt && nt.visible)
            compare(nt.ink, "textFaint")
            const glyph = findIn(shown("pluginRow_password"), "rowNoteGlyph")
            verify(!glyph || !glyph.visible, "no alert glyph")
        }

        function test_a_keyring_turned_off_says_only_kept_until_quit() {
            keyring = "off"
            openJellyfin()
            compare(shown("pluginRow_password").note, "Kept until melo quits.")
            verify(shown("pluginInput_password").held)
        }

        function test_no_held_password_has_no_keyring_note() {
            for (const k of ["off", "none"]) {
                keyring = k
                store = { server: "http://nas:8096", user: "anna", password: "" }
                openJellyfin()
                compare(shown("pluginRow_password").note, "", k)
                verify(!shown("pluginInput_password").held, k)
                compare(mask(shown("pluginInput_password")), "", k)
                typeInto("pluginInput_password", "new")
                shown("pageOk").clicked(); wait(20)
                win.openSourcePage("jf"); wait(50)
                verify(shown("pluginRow_password").note.length > 0, k)
                win.pluginSettingsFor = ""; wait(20)
            }
        }

        function test_writes_and_lists() {
            const schema = [{ key: "server", type: "text" }, { key: "shares", type: "list" }]
            const stored = { server: "http://a", shares: [{ key: "s", user: "anna" }] }
            compare(SP.writes({}, stored, schema), [])
            compare(SP.writes({ "s:server": " http://a " }, stored, schema), [])
            const d = SP.set({ "s:server": "http://b" }, SP.entryKey("shares", "s", "user"), "bob")
            compare(SP.writes(d, stored, schema), [{ key: "server", value: "http://b" }, { key: "shares", value: [{ key: "s", user: "bob" }] }])
            compare(SP.restore(SP.writes(d, stored, schema), stored, schema),
                    [{ key: "server", value: "http://a" }, { key: "shares", value: [{ key: "s", user: "anna" }] }])
            const secrets = [{ key: "password", type: "secret" },
                             { key: "shares", type: "list", items: [{ key: "user", type: "text" }, { key: "password", type: "secret" }] }]
            const st = { password: "pw", shares: [{ key: "s", user: "anna", password: "pw" }] }
            const d2 = SP.set(SP.set(SP.set({ "s:password": " a b " }, SP.entryKey("shares", "s", "password"), " c "),
                                     SP.entryKey("shares", "s", "user"), " bob "), "s:nothing", "x")
            compare(SP.writes(d2, st, secrets), [{ key: "password", value: " a b " },
                                                 { key: "shares", value: [{ key: "s", user: "bob", password: " c " }] }])
            compare(SP.typed({ "s:password": "a" }, "s:password", "", true), {})
            compare(SP.typed({}, "s:password", "", false), { "s:password": "" })
            compare(SP.typed({}, "s:password", "b", true), { "s:password": "b" })
            verify(SP.held("pw") && !SP.held("") && !SP.held(undefined))
            compare(SP.quality({ "q:sampleRate": 48000, "q:lossless": "" }, { lossless: true, bitDepth: 24 }),
                    { bitDepth: 24, sampleRate: 48000 })
        }
    }
}
