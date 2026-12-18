// ctest: melo stubs
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/settingsindex.js" as SI
import "../../src/qml/components/settingstree.js" as Tree

Item {
    width: 200; height: 100

    TestCase {
        id: tc
        name: "SettingsSearch"
        when: windowShown

        property var win: null
        property var keep: ({})
        property var vals: ({})
        property var ui: ({})
        function setVal(k, v) { const m = Object.assign({}, vals); m[k] = v; vals = m; if (win) win.uiGen++ }
        function initTestCase() {
            const g = Function("return this")()
            keep = { Settings: g.Settings }
            g.Settings = {
                playFrom: "order", home: "youtube", homeSource: "ytmusic", homeLayout: "turns", suggestionsMode: "follow",
                stationsMode: "follow", hideUnplayable: true, matchBySound: "played", groupInSearch: true, history: true,
                sendPlayback: true, sendLikes: true, cookieSource: "guest", cookieProfile: "Default", streamCookieSource: "same",
                browser: "firefox", legacyLogin: "used", discordStatus: false, videoRanking: "order", videoLong: "skip",
                namesReach: "generated",
                get merge() { return tc.vals.merge || "likely" }, set merge(v) { tc.setVal("merge", v) },
                get proxy() { return tc.vals.proxy || "system" }, set proxy(v) { tc.setVal("proxy", v) },
                get proxyUrl() { return tc.vals.proxyUrl || "" }, set proxyUrl(v) { tc.setVal("proxyUrl", v) },
                playOrder: () => undefined, videoOrder: () => undefined, setPlayOrder: () => {}, refresh: () => {},
                names: () => ["original", "app", "latin"], setNames: () => {},
                uiGet: (k, f) => (k in tc.ui ? tc.ui[k] : f),
                uiSet: (k, v) => { const m = Object.assign({}, tc.ui); m[k] = v; tc.ui = m; tc.win.uiGen++ },
                sourcesFor: (list) => undefined, setSourcesFor: () => {}
            }
            Theme.held = true
            const c = Qt.createComponent("../../src/qml/components/SettingsWindow.qml")
            verify(c.status === Component.Ready, c.errorString())
            win = c.createObject(null, { width: 900, height: 700 })
            verify(win !== null)
        }
        function cleanupTestCase() {
            win.destroy()
            Function("return this")().Settings = keep.Settings
            Theme.held = false
        }
        function cleanup() { win.query = ""; win.pluginList = []; win.tab = "general"; win.hide(); wait(20) }

        function find(name) {
            let hit = null
            const walk = (it) => { if (it.objectName === name) hit = it; for (const c of it.children) if (!hit) walk(c) }
            walk(win.contentItem)
            return hit
        }
        function all(name) {
            const out = []
            const walk = (it) => { if (it.objectName === name && it.visible) out.push(it); for (const c of it.children) walk(c) }
            walk(win.contentItem)
            return out
        }
        function labels(q) { return SI.results(q, [], () => true).map((e) => e.tab + ":" + e.label) }

        function test_the_index_is_every_row() {
            const byTarget = {}
            for (const e of SI.entries().concat(win.searchExtra())) if (e.target) byTarget[e.target] = e
            for (const t of ["general", "sources", "audio", "personalization", "appearance"]) {
                win.tab = t; wait(50)
                const seen = {}
                const walk = (it) => {
                    if (it.themeElement === "settingsRow") {
                        const key = it.themeScope.length ? it.themeScope.slice("settings.".length) : ""
                        const target = key.length && key.indexOf(":") < 0 ? key
                                     : byTarget["obj:" + it.objectName] !== undefined ? "obj:" + it.objectName : ""
                        if (target.length) {
                            seen[target] = true
                            const e = byTarget[target]
                            verify(e !== undefined, t + " row " + target + " (" + it.name + ") is not in settingsindex.js")
                            compare(e.tab, t, target)
                            if (target !== "amount" && String(it.name).length) compare(e.label, String(it.name), target)
                        } else if (key.length === 0 && String(it.name).length && it.objectName !== "searchResult")
                            fail(t + " row \"" + it.name + "\" has neither a themeKey nor an objectName the index can name")
                    }
                    for (const c of it.children) walk(c)
                }
                const pages = []
                const findPages = (it) => { if (it.shown === true && it.seen !== undefined) pages.push(it); else for (const c of it.children) findPages(c) }
                findPages(win.contentItem)
                compare(pages.length, 1, t)
                walk(pages[0])
                for (const e of SI.entries()) if (e.tab === t && e.target.indexOf("obj:presetRow:") !== 0) verify(seen[e.target] === true, t + ": no row " + e.target)
            }
        }

        function test_labels_groups_options_and_synonyms_find_rows() {
            compare(labels("proxy"), ["general:Proxy", "general:Proxy URL"])
            compare(labels("vpn"), ["general:Proxy", "general:Proxy URL"])
            verify(labels("lyrics").indexOf("sources:Auto-generated lyrics") >= 0)
            verify(labels("tag").indexOf("sources:Look up with MusicBrainz") >= 0)
            verify(labels("lookup").indexOf("sources:Tag files with") >= 0)
            verify(labels("scrobble").indexOf("sources:Add scrobbler") >= 0)
            verify(labels("listenbrainz").indexOf("sources:Add scrobbler") >= 0)
            verify(labels("appearance").indexOf("appearance:Theme") >= 0)
            compare(labels("nightly"), ["general:yt-dlp channel"])
            for (const l of ["Add to Library", "Add to Playlist", "Download folder", "Download all", "Import local files"])
                verify(labels("downloads").indexOf("general:" + l) >= 0, l)
            for (const q of ["quit", "exit", "close", "background"])
                verify(labels(q).indexOf("general:When closing mid-scan") >= 0, q)
            for (const q of ["resume", "startup", "quit"])
                verify(labels(q).indexOf("general:Unfinished scan from last session") >= 0, q)
            compare(labels("video fit"), ["sources:Video fit"])
            compare(labels("xyzzy"), [])
            const tabs = labels("colour").map((s) => s.split(":")[0])
            for (let i = 1; i < tabs.length; ++i) verify(SI.tabAt(tabs[i - 1]) <= SI.tabAt(tabs[i]), tabs.join())
        }

        function test_a_row_this_build_lacks_is_not_offered() {
            const none = SI.results("updates", [], () => false).map((e) => e.label)
            compare(none.indexOf("Check automatically"), -1)
            const has = SI.results("updates", [], () => true).map((e) => e.label)
            verify(has.indexOf("Check automatically") >= 0)
        }

        function test_results_show_under_their_tabs_and_pages_hide() {
            win.show(); waitForRendering(win.contentItem)
            win.query = "download"; wait(50)
            const rows = all("searchResult")
            verify(rows.length >= 5)
            compare(rows[0].name, "Download folder")
            for (const k of ["skipSilence", "proxy"]) {
                let hit = null
                const walk = (it) => { if (it.themeScope === "settings." + k && it.visible) hit = it; for (const c of it.children) if (!hit) walk(c) }
                walk(win.contentItem)
                compare(hit, null, k)
            }
            verify(!find("searchEmpty").visible)
            win.query = "xyzzy"; wait(20)
            verify(find("searchEmpty").visible)
            compare(all("searchResult").length, 0)
        }

        function test_keys_move_enter_jumps_and_lights_the_row() {
            win.show(); win.requestActivate(); waitForRendering(win.contentItem)
            win.tab = "audio"; wait(20)
            keyClick(Qt.Key_F, Qt.ControlModifier); wait(20)
            const field = find("settingsSearch")
            verify(field.activeFocus, "Ctrl+F focuses the field")
            keyClick(Qt.Key_P); keyClick(Qt.Key_R); keyClick(Qt.Key_O); keyClick(Qt.Key_X); keyClick(Qt.Key_Y); wait(20)
            compare(win.query, "proxy")
            compare(win.searchAt, 0)
            verify(all("searchResult")[0].flashed)
            keyClick(Qt.Key_Down); wait(20)
            compare(win.searchAt, 1)
            verify(all("searchResult")[1].flashed)
            keyClick(Qt.Key_Up); wait(20)
            compare(win.searchAt, 0)
            keyClick(Qt.Key_Return); wait(150)
            compare(win.query, "")
            compare(win.tab, "general")
            compare(win.group, "Connection")
            compare(win.paneTitle, "General · Connection")
            verify(win.flashedRow !== null)
            compare(win.flashedRow.themeScope, "settings.proxy")
            verify(win.flashedRow.flashed)
            tryCompare(win.flashedRow, "flashed", false, 3000)
        }

        function test_esc_clears_the_query() {
            win.show(); win.requestActivate(); waitForRendering(win.contentItem)
            const field = find("settingsSearch")
            field.forceActiveFocus()
            keyClick(Qt.Key_E); keyClick(Qt.Key_Q); wait(20)
            compare(win.query, "eq")
            keyClick(Qt.Key_Escape); wait(20)
            compare(win.query, "")
            compare(field.text, "")
        }

        function test_a_hidden_row_lands_on_its_switch() {
            win.show(); waitForRendering(win.contentItem)
            win.query = "proxy url"; wait(20)
            compare(win.searchResults.length, 1)
            win.searchJump(win.searchResults[0]); wait(150)
            compare(win.tab, "general")
            compare(win.flashedRow.themeScope, Settings.proxy === "custom" ? "settings.proxyURL" : "settings.proxy")
        }

        function test_a_click_jumps() {
            win.show(); waitForRendering(win.contentItem)
            win.query = "lyrics"; wait(50)
            const r = all("searchResult")[0]
            compare(r.name, "Auto-generated lyrics")
            mouseClick(r); wait(150)
            compare(win.tab, "sources")
            compare(win.group, "Names and tags")
            compare(win.flashedRow.themeScope, "settings.autoGeneratedLyrics")
        }

        function test_every_row_is_in_a_tree_group() {
            for (const e of SI.entries()) {
                const groups = Tree.section(e.tab).groups
                verify(groups.indexOf(e.group) >= 0, e.target + ": " + e.tab + " has no group " + e.group)
            }
        }
        function test_a_moved_row_lands_in_its_new_group() {
            win.show(); waitForRendering(win.contentItem)
            win.query = "send plays to youtube"; wait(20)
            const e = win.searchResults[0]
            compare([e.tab, e.group], ["sources", "Plays"])
            win.searchJump(e); wait(150)
            compare([win.tab, win.group], ["sources", "Plays"])
            compare(win.flashedRow.themeScope, "settings.playsYoutube")
        }

        function test_plugins_and_shortcuts_are_found() {
            const g = Function("return this")(), was = g.sidecar
            g.sidecar = { rpc: () => {}, rescanPlugins: () => {}, pluginSettings: () => {} }
            try {
            win.pluginList = [{ id: "lfm", name: "Last.fm", state: "running", enabled: true, capabilities: ["source"],
                                permissions: {}, warnings: [], grants: {}, sourceRoles: ["scrobbler"],
                                sources: [{ id: "lfm", name: "Last.fm", roles: ["scrobbler"] }], kind: "scrobbler",
                                settings: [{ key: "apiKey", type: "text", label: "API key" }] },
                              { id: "tools", name: "Toolbox", state: "running", enabled: true, capabilities: ["ui"],
                                permissions: {}, warnings: [], grants: {}, settings: [] }]
            win.query = "last.fm"; wait(20)
            const lfm = win.searchResults.find((e) => e.label === "Last.fm")
            verify(lfm !== undefined)
            compare(lfm.tab, "sources")
            compare(lfm.go.plugin, "lfm")
            win.query = "api key"; wait(20)
            const key = win.searchResults.find((e) => e.group === "Last.fm")
            verify(key !== undefined)
            compare(key.label, "API key")
            win.query = "toolbox"; wait(20)
            compare(win.searchResults.map((e) => e.tab + ":" + e.label), ["plugins:Toolbox"])
            win.searchJump(win.searchResults[0]); wait(50)
            compare(win.tab, "plugins")
            compare(win.pluginSettingsFor, "tools")
            win.pluginSettingsFor = ""
            const sc = win.editorShortcutRows[0]
            win.query = sc.label; wait(20)
            const hit = win.searchResults.find((e) => e.tab === "shortcuts" && e.label === sc.label)
            verify(hit !== undefined)
            win.searchJump(hit); wait(150)
            compare(win.tab, "shortcuts")
            compare(win.flashedRow.name, sc.label)
            } finally { g.sidecar = was }
        }
    }
}
