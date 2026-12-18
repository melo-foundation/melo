// ctest: melo stubs
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/sourcelists.js" as SL
import "../../src/qml/components/report.js" as Report
import "../../src/qml/components/newplugin.js" as NP
import "../../src/qml/components/librarypick.js" as LP
import "../../src/qml/components/downloads.js" as Dl

Item {
    id: root
    width: 200; height: 100

    TestCase {
        name: "SettingsRows"
        when: windowShown

        property var win: null
        property var before: ({})
        function initTestCase() {
            Theme.held = true
            before = Object.assign({}, Theme.p)
            const c = Qt.createComponent("../../src/qml/components/SettingsWindow.qml")
            verify(c.status === Component.Ready, c.errorString())
            win = c.createObject(null, { width: 900, height: 700 })
            verify(win !== null)
        }
        function cleanupTestCase() { win.destroy(); Theme.held = false }
        function cleanup() {
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before); Theme.pChanged()
            delete Theme.ts.insets; delete Theme.ts.radii; Theme.tsChanged(); wait(20)
        }
        function setPal(o) { Object.assign(Theme.p, o); Theme.pChanged(); wait(20) }
        function setTs(k, v) { Theme.ts[k] = v; Theme.tsChanged(); wait(20) }

        function rowOf(key) {
            let hit = null
            const walk = (it) => { if (Theme.scopeName(it) === "settings." + key) hit = it; for (const c of it.children) if (!hit) walk(c) }
            walk(win.contentItem)
            return hit
        }
        function faceOf(row) {
            for (const c of row.children) if (c.objectName === "settingsRowFace") return c
            return null
        }
        function audioRow(key) { win.tab = "audio"; wait(50); return rowOf(key) }

        function test_unset_the_row_has_no_face() {
            const f = faceOf(audioRow("crossfade"))
            verify(f !== null)
            compare(f.role, "")
            compare(f.borderRole, "")
            compare(f.radius, 0)
            compare(Theme.radii.settingsRow, 4, "the medium class, as the hover fill drew")
        }

        function test_set_the_row_draws_its_face() {
            setPal({ settingsRow: "#203040" })
            const f = faceOf(audioRow("crossfade"))
            compare(f.role, "settingsRow")
            compare(f.color, Qt.color("#203040"))
        }

        function test_a_settings_scope_reaches_the_face() {
            setPal({ "@scoped": true, "settingsRow@settings": "#405060" })
            const f = faceOf(audioRow("crossfade"))
            compare(f.role, "settingsRow")
            compare(f.color, Qt.color("#405060"))
        }

        function test_the_edge_rings_the_face() {
            setPal({ "@parts": true, settingsRow: "#203040", "settingsRow::edge": "#ff0000" })
            const f = faceOf(audioRow("crossfade"))
            compare(f.borderRole, "settingsRow::edge")
            compare(f.borderWidth, 1)
        }

        SignalSpy { id: faceSpy; target: Theme; signalName: "settingsRowFaceChanged" }
        SignalSpy { id: edgeSpy; target: Theme; signalName: "settingsRowEdgeChanged" }
        function test_an_unrelated_palette_write_notifies_nothing() {
            faceSpy.clear(); edgeSpy.clear()
            setPal({ text: "#123456" })
            compare(faceSpy.count, 0); compare(edgeSpy.count, 0)
            setPal({ settingsRow: "#203040" })
            compare(faceSpy.count, 1); compare(edgeSpy.count, 0)
            setPal({ hover: "#654321" })
            compare(faceSpy.count, 1)
        }

        function shiftRow(name) {
            win.tab = "appearance"; wait(50)
            let hit = null
            const walk = (it) => { if (it.objectName === name) hit = it; for (const c of it.children) if (!hit) walk(c) }
            walk(win.contentItem)
            return hit
        }
        function aFaceOf(row) {
            for (const c of row.children) if (c.objectName === "aRowFace") return c
            return null
        }
        function test_the_shift_sliders_unset_draw_as_before() {
            const r = shiftRow("tintShiftL:All colours")
            verify(r !== null)
            const f = aFaceOf(r)
            verify(f !== null)
            compare(f.role, ""); compare(f.borderRole, "")
            compare(f.x, 0); compare(f.y, 0); compare(f.width, r.width); compare(f.height, r.height)
            compare(f.radius, Theme.radii.medium)
        }
        function test_the_shift_sliders_are_cards_too() {
            setPal({ "@parts": true, settingsRow: "#203040", "settingsRow::edge": "#ff0000" })
            setTs("insets", { settingsHover: { left: 12, top: 2, right: 12, bottom: 2 } })
            setTs("radii", { settingsRow: 7 })
            const r = shiftRow("tintShiftL:All colours"), f = aFaceOf(r)
            compare(f.role, "settingsRow")
            compare(f.borderRole, "settingsRow::edge")
            compare(f.radius, 7)
            const g = faceOf(rowOf("allColours"))
            const pf = f.mapToItem(null, 0, 0), pg = g.mapToItem(null, 0, 0)
            compare(pf.x, pg.x, "left edges line up")
            compare(pf.x + f.width, pg.x + g.width, "right edges line up")
            compare(pf.y - (pg.y + g.height), 4, "the gap")
            const lab = shiftRow("tintShiftC:All colours")
            compare(aFaceOf(lab).mapToItem(null, 0, 0).y - (pf.y + f.height), 4)
        }

        function test_hover_replaces_the_face() {
            setPal({ settingsRow: "#203040" })
            win.show()
            const r = audioRow("crossfade"), f = faceOf(r)
            waitForRendering(r)
            mouseMove(r, 20, r.height / 2)
            tryCompare(f, "role", "hover")
            mouseMove(r, -50, -50)
            tryCompare(f, "role", "settingsRow")
            win.hide()
        }

        function test_hover_insets_space_the_faces_and_round_them() {
            setPal({ settingsRow: "#203040" })
            setTs("insets", { settingsHover: { left: 12, top: 2, right: 12, bottom: 2 } })
            const a = audioRow("gapless"), b = audioRow("prefetchNextTrack")
            const fa = faceOf(a), fb = faceOf(b)
            compare(fa.x, 12); compare(fa.y, 2)
            compare(fa.width, a.width - 24); compare(fa.height, a.height - 4)
            const gap = fb.mapToItem(null, 0, 0).y - (fa.mapToItem(null, 0, 0).y + fa.height)
            compare(gap, 4)
            compare(fa.radius, 4)
            setTs("radii", { settingsRow: 9 })
            compare(fa.radius, 9)
            setTs("radii", { settingsRow: "full" })
            compare(fa.radius, fa.height / 2)
        }
    }

    TestCase {
        name: "SettingsSources"
        when: windowShown
        readonly property int leastWidth: Theme.sp(480)
        function isLeastWidth(w) { compare(w, leastWidth, "least width") }

        function plugin(id, name, state, granted, roles) {
            return { id: id, name: name, state: state, enabled: state === "running",
                     capabilities: ["source"], permissions: { scrobbling: true }, warnings: [],
                     grants: { scrobbling: granted }, sourceRoles: roles,
                     sources: state === "running" ? [{ id: id, name: name, roles: roles }] : [] }
        }
        readonly property var rec: ["stream", "catalogue", "recommender"]
        function plugins() {
            return [plugin("soundcloud", "SoundCloud", "running", true, rec),
                    plugin("bandcamp", "Bandcamp", "running", false, ["stream", "catalogue"]),
                    plugin("radio", "Radio", "running", true, ["stream", "catalogue"]),
                    plugin("lastfm", "Last.fm", "stopped", true, rec)]
        }

        function test_b_unset_ticks_every_choice_and_a_stored_list_wins() {
            const ch = [{ id: "soundcloud", name: "SoundCloud" }]
            compare(SL.shown(undefined, ch), ["soundcloud"])
            compare(SL.shown(null, ch), ["soundcloud"])
            compare(SL.shown(["youtube", "soundcloud"], ch), ["soundcloud"])
            compare(SL.shown(["youtube"], ch), [])
            compare(SL.shown([], ch), [])
            compare(SL.shown(["lastfm"], ch), [])
        }

        property var win: null
        property var stored: ({})
        property var writes: []
        property var keep: ({})
        property var play: ({ playFrom: "order", playOrder: undefined, hideUnplayable: true })
        property var ui: ({})
        property var reports: []
        property var opened: []
        function setPlay(k, v) { const m = Object.assign({}, play); m[k] = v; play = m; win.uiGen++ }
        function setUi(k, v) { const m = Object.assign({}, ui); if (v === undefined) delete m[k]; else m[k] = v; ui = m; win.uiGen++ }
        function initTestCase() {
            const g = Function("return this")()
            keep = { Settings: g.Settings }
            const tc = this
            Report.setOpener((u) => { tc.opened = tc.opened.concat([u]) })
            g.Settings = {
                get playFrom() { return tc.play.playFrom }, set playFrom(v) { tc.setPlay("playFrom", v) },
                get homeSource() { return tc.play.homeSource ?? "ytmusic" }, set homeSource(v) { tc.setPlay("homeSource", v) },
                get home() { return tc.play.home ?? "youtube" }, set home(v) { tc.setPlay("home", v) },
                get homeLayout() { return tc.play.homeLayout === "grouped" ? "grouped" : "turns" }, set homeLayout(v) { tc.setPlay("homeLayout", v) },
                get suggestionsMode() { return tc.play.suggestionsMode ?? "follow" }, set suggestionsMode(v) { tc.setPlay("suggestionsMode", v) },
                get stationsMode() { return tc.play.stationsMode ?? "follow" }, set stationsMode(v) { tc.setPlay("stationsMode", v) },
                get hideUnplayable() { return tc.play.hideUnplayable }, set hideUnplayable(v) { tc.setPlay("hideUnplayable", v) },
                get merge() { const m = tc.play.merge; return m === "exact" || m === "off" ? m : "likely" },
                set merge(v) { tc.setPlay("merge", v) },
                get matchBySound() { return tc.play.matchBySound === "always" ? "always" : "played" },
                set matchBySound(v) { tc.setPlay("matchBySound", v) },
                get groupInSearch() { return tc.play.groupInSearch !== false }, set groupInSearch(v) { tc.setPlay("groupInSearch", v) },
                get history() { return tc.play.history !== false }, set history(v) { tc.setPlay("history", v) },
                get sendPlayback() { return tc.play.sendPlayback !== false }, set sendPlayback(v) { tc.setPlay("sendPlayback", v) },
                get sendLikes() { return tc.play.sendLikes !== false }, set sendLikes(v) { tc.setPlay("sendLikes", v) },
                get cookieSource() { return tc.play.cookieSource ?? "guest" }, set cookieSource(v) { tc.setPlay("cookieSource", v) },
                get cookieProfile() { return tc.play.cookieProfile ?? "Default" }, set cookieProfile(v) { tc.setPlay("cookieProfile", v) },
                get streamCookieSource() { return tc.play.streamCookieSource ?? "same" },
                get browser() { return tc.play.browser ?? "firefox" },
                get legacyLogin() { return tc.play.legacyLogin ?? "used" }, set legacyLogin(v) { tc.setPlay("legacyLogin", v) },
                writeReport: (k, d) => { tc.reports = tc.reports.concat([[k, d]]); return {} },
                get discordStatus() { return tc.play.discordStatus === true }, set discordStatus(v) { tc.setPlay("discordStatus", v) },
                playOrder: () => tc.play.playOrder,
                videoRanking: "order", videoLong: "skip", videoOrder: () => undefined,
                setPlayOrder: (ids) => tc.setPlay("playOrder", ids),
                refresh: () => { tc.refreshes++ },
                names: () => tc.play.names || ["original", "app", "latin"],
                setNames: (list) => tc.setPlay("names", list),
                get namesReach() { const r = tc.play.namesReach; return r === "library" || r === "fetched" ? r : "generated" },
                set namesReach(v) { tc.setPlay("namesReach", v) },
                uiGet: (k, f) => (k in tc.ui ? tc.ui[k] : f),
                uiSet: (k, v) => tc.setUi(k, v),
                uiSetMany: (o) => { const m = Object.assign({}, tc.ui, o); tc.ui = m; tc.win.uiGen++ },
                uiApply: (vals, remove) => { const m = Object.assign({}, tc.ui, vals); for (const k of remove) delete m[k]
                                             tc.ui = m; tc.win.uiGen++ },
                sourcesFor: (list) => tc.stored[list],
                setSourcesFor: (list, ids) => {
                    const m = Object.assign({}, tc.stored); m[list] = ids; tc.stored = m
                    tc.writes = tc.writes.concat([list + ":" + ids.join(",")])
                    tc.win.uiGen++
                }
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
        function findIn(root, name) {
            let hit = null
            const walk = (it) => { if (it.objectName === name) hit = it; for (const c of it.children) if (!hit) walk(c) }
            walk(root)
            return hit
        }
        function shownRowNamed(root, name) {
            let hit = null
            const walk = (it) => { if (!it.visible) return
                                   if (it.name === name && it.reserve !== undefined) hit = it
                                   for (const c of it.children) if (!hit) walk(c) }
            walk(root)
            return hit
        }
        function find(name) { return findIn(win.contentItem, name) }

        function test_e_sources_rows_flip_the_setting() {
            win.pluginList = plugins()
            win.tab = "sources"; wait(50)
            const order = []
            const walk = (it) => { const sc = Theme.scopeName(it)
                if (["settings.source", "settings.home", "settings.suggestionsMode", "settings.suggestions",
                     "settings.stationsMode", "settings.stations", "settings.search", "settings.playFrom"].indexOf(sc) >= 0 && it.visible)
                    order.push(sc)
                for (const c of it.children) walk(c) }
            walk(win.contentItem)
            compare(order, ["settings.source", "settings.playFrom", "settings.home", "settings.suggestionsMode", "settings.suggestions",
                            "settings.stationsMode", "settings.stations", "settings.search"])
            win.show(); waitForRendering(win.contentItem)
            const was = Object.assign({}, stored)
            try {
                for (const list of ["suggestions", "stations"]) {
                    const flick = find("settingsFlick")
                    flick.contentY = Math.max(0, find("sources:" + list).mapToItem(flick.contentItem, 0, 0).y - 100); wait(50)
                    let chips = find("sources:" + list)
                    compare(chips.ids, ["youtube", "soundcloud"])
                    compare(chips.names, ["YouTube Music", "SoundCloud"])
                    compare(chips.ticks, [true, true])
                    mouseClick(findIn(chips, "orderChip:youtube"))
                    compare(stored[list], ["soundcloud"])
                    wait(20)
                    chips = find("sources:" + list)
                    compare(chips.ids, ["soundcloud", "youtube"])
                    compare(chips.ticks, [true, false])
                    mouseClick(findIn(chips, "orderChip:youtube"))
                    compare(stored[list], ["soundcloud", "youtube"])
                    wait(20)
                    compare(find("sources:" + list).ticks, [true, true])
                }
            } finally { win.hide(); stored = was; find("settingsFlick").contentY = 0 }
        }

        function test_e0_suggestion_modes_flip() {
            win.tab = "sources"; wait(50)
            for (const key of ["suggestionsMode", "stationsMode"]) {
                const sel = find(key)
                verify(sel !== null, key)
                compare(sel.rows().map((r) => r.label), ["Follow source", "In order", "Unified"])
                compare(sel.label, "Follow source")
                sel.rows()[2].act()
                compare(Settings[key], "unified")
                compare(sel.label, "Unified")
                sel.rows()[1].act()
                compare(Settings[key], "order")
                compare(sel.label, "In order")
                sel.rows()[0].act()
                compare(sel.label, "Follow source")
            }
        }

        function test_e1_home_flips_and_unified_shows_its_rows() {
            const withHome = plugins().concat([{ id: "jf", name: "Jellyfin", state: "running", enabled: true, capabilities: ["source"],
                                                 permissions: {}, warnings: [], grants: {}, sourceRoles: ["stream", "library"],
                                                 sources: [{ id: "jf", name: "Jellyfin", roles: ["stream", "library"], home: true }] }])
            win.pluginList = withHome
            win.tab = "sources"; wait(50)
            try {
                const sel = find("home")
                compare(sel.rows().map((r) => r.label), ["YouTube Music", "Jellyfin", "Unified"])
                compare(sel.label, "YouTube Music")
                compare(scopes(["settings.home", "settings.homeLayout"]), ["settings.home"])
                sel.rows()[1].act()
                compare(Settings.home, "jf")
                compare(sel.label, "Jellyfin")
                sel.rows()[2].act()
                compare(Settings.home, "unified")
                compare(sel.label, "Unified")
                wait(20)
                compare(scopes(["settings.home", "settings.homeLayout"]), ["settings.home", "settings.homeLayout"])
                const chips = find("sources:home")
                compare(chips.ids, ["youtube", "jf"])
                compare(chips.names, ["YouTube Music", "Jellyfin"])
                const lay = find("homeLayout")
                compare(lay.rows().map((r) => r.label), ["In turn", "By source"])
                compare(lay.label, "In turn")
                lay.rows()[1].act()
                compare(Settings.homeLayout, "grouped")
                compare(lay.label, "By source")
                sel.rows()[0].act()
                wait(20)
                compare(scopes(["settings.homeLayout"]), [])
            } finally { setPlay("home", undefined); setPlay("homeLayout", undefined); win.pluginList = plugins() }
        }

        function test_e2_settings_keeps_its_width() {
            compare(win.navRows.filter((r) => r.kind === "section").map((r) => r.section),
                    ["general", "sources", "audio", "personalization", "appearance", "shortcuts", "plugins"])
            isLeastWidth(win.minimumWidth)
        }

        function scopes(want) {
            const out = []
            const walk = (it) => { const sc = Theme.scopeName(it)
                if (want.indexOf(sc) >= 0 && it.visible) out.push(sc)
                for (const c of it.children) walk(c) }
            walk(win.contentItem)
            return out
        }

        function test_f_play_rows_follow_stations() {
            win.pluginList = plugins()
            win.tab = "sources"; wait(50)
            compare(scopes(["settings.stations", "settings.playFrom", "settings.playOrder", "settings.hideUnplayable",
                            "settings.merge"]),
                    ["settings.playFrom", "settings.playOrder", "settings.hideUnplayable", "settings.stations",
                     "settings.merge"])
            win.tab = "general"; wait(50)
            compare(scopes(["settings.addToLibrary", "settings.addToPlaylist", "settings.downloadFolder"]),
                    ["settings.addToLibrary", "settings.addToPlaylist", "settings.downloadFolder"])
            win.tab = "sources"; wait(50)
            for (const [key, label] of [["playFrom", "Play from"], ["playOrder", "Order"],
                                        ["hideUnplayable", "Hide unplayable"]]) {
                let row = find(key)
                while (row && Theme.scopeName(row) !== "settings." + key) row = row.parent
                verify(row !== null, key)
                compare(row.name, label)
                compare(row.desc, "")
            }
        }

        function test_g_play_from_flips() {
            win.tab = "sources"; wait(50)
            const sel = find("playFrom")
            compare(sel.rows().map((r) => r.label), ["Order", "Auto quality"])
            compare(sel.label, "Order")
            sel.rows()[1].act()
            compare(Settings.playFrom, "auto")
            compare(sel.label, "Auto quality")
            wait(20)
            compare(scopes(["settings.playOrder"]), [])
            sel.rows()[0].act()
            compare(Settings.playFrom, "order")
            compare(sel.label, "Order")
            wait(20)
            compare(scopes(["settings.playOrder"]), ["settings.playOrder"])
        }

        function test_h_order_chips_drag() {
            win.pluginList = plugins()
            win.tab = "sources"; wait(50)
            find("settingsFlick").contentY = 0
            win.show(); waitForRendering(win.contentItem)
            try {
                const chips = find("playOrder")
                verify(chips !== null)
                compare(chips.ids, ["downloaded", "youtube", "soundcloud", "bandcamp", "radio"])
                compare(chips.names, ["Downloaded", "YouTube Music", "SoundCloud", "Bandcamp", "Radio"])
                const dl = findIn(chips, "orderChip:downloaded"), yt = findIn(chips, "orderChip:youtube")
                verify(dl.x < yt.x)
                const y = yt.height / 2
                mousePress(yt, yt.width / 2, y)
                for (let i = 1; i <= 8; i++) { mouseMove(yt, yt.width / 2 - i * (dl.width / 6), y); wait(10) }
                verify(yt.x < dl.x, "the held chip passes its neighbour")
                mouseRelease(yt, yt.width / 2, y)
                compare(play.playOrder.slice(0, 2), ["youtube", "downloaded"])
                wait(20)
                compare(find("playOrder").ids.slice(0, 2), ["youtube", "downloaded"])
            } finally { win.hide(); setPlay("playOrder", undefined) }
        }

        function test_h1_search_chips_tick_and_order() {
            win.pluginList = plugins()
            win.tab = "sources"; wait(50)
            win.show(); waitForRendering(win.contentItem)
            const was = Object.assign({}, stored)
            try {
                const flick = find("settingsFlick")
                flick.contentY = Math.max(0, find("sources:search").mapToItem(flick.contentItem, 0, 0).y - 100); wait(50)
                let row = find("sources:search")
                while (row && Theme.scopeName(row) !== "settings.search") row = row.parent
                compare(row.name, "Search")
                let chips = find("sources:search")
                compare(chips.ids, ["youtube", "soundcloud", "bandcamp", "radio"])
                compare(chips.names, ["YouTube Music", "SoundCloud", "Bandcamp", "Radio"])
                compare(chips.ticks, [true, true, true, true])
                setPlay("homeSource", "youtube"); wait(20)
                compare(find("sources:search").names[0], "YouTube")
                setPlay("homeSource", "ytmusic"); wait(20)
                mouseClick(findIn(find("sources:search"), "orderChip:soundcloud"))
                compare(stored.search, ["youtube", "bandcamp", "radio"])
                wait(20)
                chips = find("sources:search")
                compare(chips.ids, ["youtube", "bandcamp", "radio", "soundcloud"])
                compare(chips.ticks, [true, true, true, false])
                mouseClick(findIn(chips, "orderChip:soundcloud"))
                compare(stored.search, ["youtube", "bandcamp", "radio", "soundcloud"])
                wait(20)
                chips = find("sources:search")
                const yt = findIn(chips, "orderChip:youtube"), radio = findIn(chips, "orderChip:radio")
                const y = radio.height / 2, dx = radio.mapToItem(chips, 0, 0).x - yt.mapToItem(chips, 0, 0).x
                mousePress(radio, radio.width / 2, y)
                for (let i = 1; i <= 16; i++) { mouseMove(radio, radio.width / 2 - i * (dx + 20) / 16, y); wait(10) }
                mouseRelease(radio, radio.width / 2 - (dx + 20), y)
                compare(stored.search, ["radio", "youtube", "bandcamp", "soundcloud"])
                stored = Object.assign({}, stored, { search: ["radio"] }); win.uiGen++; wait(20)
                chips = find("sources:search")
                const n = writes.length
                mouseClick(findIn(chips, "orderChip:radio"))
                compare(stored.search, ["radio"])
                compare(writes.length, n)
            } finally { win.hide(); stored = was; setPlay("homeSource", undefined) }
        }

        function test_i_hide_unplayable_flips() {
            win.tab = "sources"; wait(50)
            find("settingsFlick").contentY = 0
            win.show(); waitForRendering(win.contentItem)
            try {
                const sw = find("hideUnplayable")
                compare(sw.checked, true)
                mouseClick(sw)
                compare(Settings.hideUnplayable, false)
                compare(sw.checked, false)
                mouseClick(sw)
                compare(Settings.hideUnplayable, true)
                compare(sw.checked, true)
            } finally { win.hide() }
        }

        function test_j2_add_choices_flip_and_stay() {
            compare(Dl.addChoice(undefined), "both")
            compare(Dl.addChoice("library"), "add")
            compare(Dl.addChoice("playlist"), "add")
            compare(Dl.addChoice("download"), "download")
            win.tab = "general"; wait(50)
            try {
                for (const [obj, key] of [["addToLibrary", "libraryDefault"], ["addToPlaylist", "playlistDefault"]]) {
                    const sel = find(obj)
                    compare(sel.rows().map((r) => r.label), ["Both", "Add only", "Add + download"])
                    compare(sel.label, "Both", obj)
                    for (const [i, v, l] of [[1, "add", "Add only"], [2, "download", "Add + download"], [0, "both", "Both"], [1, "add", "Add only"]]) {
                        sel.rows()[i].act()
                        compare(Settings.uiGet(key), v, obj)
                        wait(20)
                        compare(find(obj).label, l, obj)
                    }
                }
                const c = Qt.createComponent("../../src/qml/components/SettingsWindow.qml")
                const again = c.createObject(null, { width: 900, height: 700 })
                try {
                    again.tab = "general"; wait(50)
                    compare(findIn(again.contentItem, "addToLibrary").label, "Add only")
                    compare(findIn(again.contentItem, "addToPlaylist").label, "Add only")
                } finally { again.destroy() }
                setUi("libraryDefault", "library"); wait(20)
                compare(find("addToLibrary").label, "Add only")
            } finally { setUi("libraryDefault", undefined); setUi("playlistDefault", undefined) }
        }

        function test_j_no_download_quality_row() {
            win.tab = "audio"; wait(50)
            compare(find("downloadQuality"), null)
        }

        function test_k_order_chips_wrap_at_the_least_width() {
            const names = ["SoundCloud", "Bandcamp", "Jellyfin", "Navidrome", "Radio", "Plex", "Subsonic", "Funkwhale"]
            const streamer = (n) => ({ id: n.toLowerCase(), name: n, state: "running", enabled: true, capabilities: ["source"],
                                       permissions: {}, warnings: [], grants: {},
                                       sources: [{ id: n.toLowerCase(), name: n, roles: ["stream", "catalogue"] }] })
            win.tab = "sources"; wait(50)
            win.show(); waitForRendering(win.contentItem)
            const was = win.width
            try {
                win.width = win.minimumWidth; wait(100)
                isLeastWidth(win.minimumWidth)
                for (const n of [2, 8]) {
                    win.pluginList = names.slice(0, n).map(streamer); wait(50)
                    const chips = find("playOrder")
                    let row = chips
                    while (Theme.scopeName(row) !== "settings.playOrder") row = row.parent
                    let label = null
                    const walk = (it) => { if (it.text === "Order" && it.elide !== undefined) label = it
                                           for (const c of it.children) if (!label) walk(c) }
                    walk(row)
                    verify(!label.truncated, n + " sources: the label shows")
                    const lr = label.mapToItem(null, label.implicitWidth, 0).x
                    compare(chips.ids.length, n + 2)
                    for (const id of chips.ids) {
                        const c = findIn(chips, "orderChip:" + id), p = c.mapToItem(null, 0, 0)
                        verify(p.x >= lr, n + " sources: " + id + " clears the label")
                        verify(p.x + c.width <= win.width, n + " sources: " + id + " inside the window")
                        verify(p.y >= row.mapToItem(null, 0, 0).y && p.y + c.height <= row.mapToItem(null, 0, row.height).y,
                               n + " sources: " + id + " inside its row")
                    }
                    verify(chips.height >= Theme.btnH)
                    if (n === 8) verify(chips.height > Theme.btnH, n + " sources wrap")
                    const toggle = find("hideUnplayable")
                    const edge = toggle.mapToItem(null, toggle.width, 0).x
                    let right = 0
                    for (const id of chips.ids) {
                        const c = findIn(chips, "orderChip:" + id)
                        right = Math.max(right, c.mapToItem(null, c.width, 0).x)
                    }
                    fuzzyCompare(right, edge, 0.5, n + " sources: flush with the controls")
                }
                const flick = find("settingsFlick")
                flick.contentY = Math.max(0, find("playOrder").mapToItem(flick.contentItem, 0, 0).y - 100); wait(50)
                const chips = find("playOrder")
                const ids = chips.ids.slice()
                const last = findIn(chips, "orderChip:" + ids[ids.length - 1]), first = findIn(chips, "orderChip:" + ids[0])
                verify(last.y > first.y)
                const from = last.mapToItem(null, last.width / 2, last.height / 2)
                const to = first.mapToItem(null, last.width / 2, last.height / 2)
                const boxX = chips.mapToItem(null, 0, 0).x, boxW = chips.width
                mousePress(win.contentItem, from.x, from.y)
                for (let i = 1; i <= 10; i++) {
                    mouseMove(win.contentItem, from.x + (to.x - from.x) * i / 10, from.y + (to.y - from.y) * i / 10); wait(10)
                    compare(chips.width, boxW, "step " + i + ": the width holds")
                    compare(chips.mapToItem(null, 0, 0).x, boxX, "step " + i + ": the box holds")
                }
                mouseRelease(win.contentItem, to.x, to.y)
                compare(play.playOrder, [ids[ids.length - 1]].concat(ids.slice(0, ids.length - 1)))
                wait(20)
                const now = find("playOrder"), nid = now.ids.slice()
                const head = findIn(now, "orderChip:" + nid[0])
                let down = -1
                for (let i = 1; i < nid.length; i++) if (findIn(now, "orderChip:" + nid[i]).y > head.y) { down = i; break }
                verify(down > 0)
                const a = head.mapToItem(null, head.width / 2, head.height / 2)
                mousePress(win.contentItem, a.x, a.y)
                const spot = now.spotsOf(now.orderWith(down)).at[now.held]
                verify(spot.y > 0, "the place is on the second line")
                const b = now.mapToItem(null, spot.x + head.width / 2, spot.y + head.height / 2)
                for (let i = 1; i <= 10; i++) {
                    mouseMove(win.contentItem, a.x + (b.x - a.x) * i / 10, a.y + (b.y - a.y) * i / 10); wait(10)
                }
                mouseRelease(win.contentItem, b.x, b.y)
                const want = nid.slice(1); want.splice(down, 0, nid[0])
                compare(play.playOrder.slice(0, want.length), want)
            } finally { win.width = was; win.hide(); win.pluginList = plugins(); setPlay("playOrder", undefined) }
        }

        function rowFor(control, key) {
            let row = control
            while (row && Theme.scopeName(row) !== "settings." + key) row = row.parent
            return row
        }

        function test_m_gapless_flips() {
            win.tab = "audio"; wait(50)
            const order = []
            const keys = ["settings.outputMode", "settings.sampleRate", "settings.gapless",
                          "settings.crossfadeOnSkip", "settings.leveling", "settings.levelingTarget",
                          "settings.parametricEq", "settings.crossfeed"]
            const walk = (it) => { const sc = Theme.scopeName(it)
                                   if (keys.indexOf(sc) >= 0) order.push(sc)
                                   for (const c of it.children) walk(c) }
            walk(win.contentItem)
            compare(order, keys)
            win.show(); waitForRendering(win.contentItem)
            try {
                const sw = find("gapless")
                compare(rowFor(sw, "gapless").name, "Gapless")
                compare(sw.checked, true)
                const flick = find("settingsFlick")
                flick.contentY = Math.max(0, Math.min(flick.contentHeight - flick.height, sw.mapToItem(flick.contentItem, 0, 0).y - 40)); wait(20)
                mouseClick(sw)
                compare(Settings.uiGet("gapless", true), false)
                compare(sw.checked, false)
                mouseClick(sw)
                compare(Settings.uiGet("gapless", true), true)
                compare(sw.checked, true)
            } finally { find("settingsFlick").contentY = 0; win.hide(); setUi("gapless", undefined) }
        }

        function test_n_sample_rate_flips() {
            win.tab = "audio"; wait(50)
            try {
                const sel = find("sampleRate")
                compare(rowFor(sel, "sampleRate").name, "Sample rate")
                const labels = ["Match source", "44.1 kHz", "48 kHz", "88.2 kHz", "96 kHz", "176.4 kHz", "192 kHz"]
                const values = ["source", "44100", "48000", "88200", "96000", "176400", "192000"]
                compare(sel.rows().map((r) => r.label), labels)
                compare(Settings.uiGet("sampleRate"), undefined)
                compare(sel.label, "Match source")
                for (let i = labels.length - 1; i >= 0; --i) {
                    sel.rows()[i].act()
                    compare(Settings.uiGet("sampleRate"), values[i])
                    compare(sel.label, labels[i])
                }
                setUi("sampleRate", "garbage")
                compare(sel.label, "Match source")
                setUi("sampleRate", 96000)
                compare(sel.label, "Match source")
            } finally { setUi("sampleRate", undefined) }
        }

        function test_o_output_mode_is_windows_only() {
            win.tab = "audio"; wait(50)
            try {
                const sel = find("outputMode")
                const row = rowFor(sel, "outputMode")
                compare(row.name, "Output mode")
                compare(row.visible, Qt.platform.os === "windows")
                compare(sel.rows().map((r) => r.label), ["Shared", "Exclusive"])
                compare(sel.label, "Shared")
                sel.rows()[1].act()
                compare(Settings.uiGet("outputMode"), "exclusive")
                compare(sel.label, "Exclusive")
                sel.rows()[0].act()
                compare(Settings.uiGet("outputMode"), "shared")
                compare(sel.label, "Shared")
            } finally { setUi("outputMode", undefined) }
        }

        function test_p_memory_custom_flips() {
            win.tab = "general"; wait(50)
            const keys = ["memoryAhead", "memoryPages", "memoryWindows", "memoryMini", "memoryHelpers", "memoryReclaim",
                          "memoryCompact", "heldSongs", "heldMinutes", "heldMemoryMb", "heldDiskMb"]
            const shown = (k) => rowFor(find(k), k).visible
            win.show(); waitForRendering(win.contentItem)
            const flick = find("settingsFlick")
            const into = (c) => { wait(50)
                                  flick.contentY = Math.max(0, Math.min(flick.contentHeight - flick.height,
                                                                        c.mapToItem(flick.contentItem, 0, 0).y - 40)); wait(50)
                                  const at = c.mapToItem(flick, 0, 0)
                                  verify(at.y >= 0 && at.y + c.height <= flick.height, "on screen at " + at.y + " of " + flick.height) }
            try {
                const sel = find("memorySaver")
                compare(rowFor(sel, "memory").name, "Memory saver")
                compare(sel.rows().map((r) => r.label), ["Off", "Balanced", "Maximum", "Custom"])
                compare(sel.label, "Off")
                for (const k of keys) verify(!shown(k), k + " hidden off Custom")
                sel.rows()[2].act()
                compare(Settings.uiGet("memory"), "low")
                sel.rows()[3].act()
                compare(Settings.uiGet("memory"), "custom")
                compare(sel.label, "Custom")
                for (const k of keys) compare(Settings.uiGet(k), GridUi.memoryLevels.low[k], k)
                for (const k of keys) verify(shown(k) || (k === "memoryReclaim" && Qt.platform.os !== "linux")
                                             || k === "heldMemoryMb", k + " shown on Custom")
                verify(!shown("heldMemoryMb"), "no memory size while held on disk only")

                const pages = find("memoryPages")
                compare(rowFor(pages, "memoryPages").name, "Release hidden pages")
                compare(pages.checked, true)
                into(pages)
                mouseClick(pages)
                compare(Settings.uiGet("memoryPages"), false)
                compare(pages.checked, false)
                compare(GridUi.leverAt("custom", "memoryPages"), false)
                mouseClick(pages)
                compare(Settings.uiGet("memoryPages"), true)
                compare(pages.checked, true)

                const ahead = find("memoryAhead")
                compare(ahead.checked, false)
                into(ahead)
                mouseClick(ahead)
                compare(Settings.uiGet("memoryAhead"), true)
                compare(ahead.checked, true)

                const helpers = find("memoryHelpers")
                compare(helpers.rows().map((r) => r.label), ["Never", "When idle", "At once"])
                compare(helpers.label, "At once")
                helpers.rows()[1].act()
                compare(Settings.uiGet("memoryHelpers"), "idle")
                compare(helpers.label, "When idle")

                const held = find("heldSongs")
                compare(rowFor(held, "heldSongs").name, "Held songs")
                compare(held.rows().map((r) => r.label), ["Memory and disk", "Memory", "Disk", "Off"])
                compare(held.label, "Disk")
                held.rows()[3].act()
                compare(Settings.uiGet("heldSongs"), "off")
                for (const k of ["heldMinutes", "heldMemoryMb", "heldDiskMb"]) verify(!shown(k), k + " hidden while Off")
                held.rows()[1].act()
                verify(shown("heldMemoryMb") && !shown("heldDiskMb"))
                held.rows()[0].act()
                compare(held.label, "Memory and disk")
                verify(shown("heldMinutes") && shown("heldMemoryMb") && shown("heldDiskMb"))

                const minutes = find("heldMinutes")
                compare(minutes.rows().map((r) => r.label), ["10 min", "20 min", "30 min", "60 min"])
                compare(minutes.label, "20 min")
                minutes.rows()[3].act()
                compare(Settings.uiGet("heldMinutes"), 60)
                compare(minutes.label, "60 min")
                const mem = find("heldMemoryMb")
                compare(mem.rows().map((r) => r.label), ["16 MB", "32 MB", "64 MB", "128 MB", "256 MB"])
                mem.rows()[3].act()
                compare(Settings.uiGet("heldMemoryMb"), 128)
                compare(mem.label, "128 MB")
                const disk = find("heldDiskMb")
                compare(disk.rows().map((r) => r.label), ["256 MB", "512 MB", "1 GB", "2 GB", "4 GB"])
                compare(disk.label, "1 GB")
                disk.rows()[3].act()
                compare(Settings.uiGet("heldDiskMb"), 2048)
                compare(disk.label, "2 GB")

                sel.rows()[1].act()
                compare(Settings.uiGet("memory"), "balanced")
                for (const k of keys) verify(!shown(k), k + " hidden on Balanced")
                sel.rows()[3].act()
                compare(pages.checked, true)
                compare(ahead.checked, true)
                compare(find("heldDiskMb").label, "2 GB")
                compare(Settings.uiGet("heldMinutes"), 60)

                const c = Qt.createComponent("../../src/qml/components/SettingsWindow.qml")
                const again = c.createObject(null, { width: 900, height: 700 })
                try {
                    again.tab = "general"; wait(50)
                    compare(findIn(again.contentItem, "memorySaver").label, "Custom")
                    compare(findIn(again.contentItem, "memoryPages").checked, true)
                    compare(findIn(again.contentItem, "memoryAhead").checked, true)
                    compare(findIn(again.contentItem, "memoryHelpers").label, "When idle")
                    compare(findIn(again.contentItem, "heldSongs").label, "Memory and disk")
                    compare(findIn(again.contentItem, "heldMinutes").label, "60 min")
                    compare(findIn(again.contentItem, "heldMemoryMb").label, "128 MB")
                    compare(findIn(again.contentItem, "heldDiskMb").label, "2 GB")
                } finally { again.destroy() }
            } finally {
                flick.contentY = 0; win.hide()
                setUi("memory", undefined)
                for (const k of keys) setUi(k, undefined)
            }
        }

        function test_q_leveling_flips() {
            win.tab = "audio"; wait(50)
            try {
                const sel = find("leveling")
                compare(rowFor(sel, "leveling").name, "Volume leveling")
                compare(sel.rows().map((r) => r.label), ["Off", "Track", "Album", "Auto"])
                compare(Settings.uiGet("leveling"), undefined)
                compare(sel.label, "Auto")
                sel.rows()[0].act()
                compare(Settings.uiGet("leveling"), "off")
                compare(sel.label, "Off")
                sel.rows()[1].act()
                compare(Settings.uiGet("leveling"), "track")
                compare(sel.label, "Track")
                sel.rows()[2].act()
                compare(Settings.uiGet("leveling"), "album")
                compare(sel.label, "Album")
                sel.rows()[3].act()
                compare(Settings.uiGet("leveling"), "auto")
                compare(sel.label, "Auto")
                setUi("leveling", "garbage")
                compare(sel.label, "Auto")

                const target = find("levelingTarget")
                compare(rowFor(target, "levelingTarget").name, "Leveling target")
                compare(target.rows().map((r) => r.label), ["Quiet", "Normal", "Loud"])
                compare(Settings.uiGet("levelingTarget"), undefined)
                compare(target.label, "Normal")
                target.rows()[0].act()
                compare(Settings.uiGet("levelingTarget"), "quiet")
                compare(target.label, "Quiet")
                target.rows()[2].act()
                compare(Settings.uiGet("levelingTarget"), "loud")
                compare(target.label, "Loud")
                target.rows()[1].act()
                compare(Settings.uiGet("levelingTarget"), "normal")
                compare(target.label, "Normal")
                setUi("levelingTarget", "garbage")
                compare(target.label, "Normal")
            } finally { setUi("leveling", undefined); setUi("levelingTarget", undefined) }
        }

        function test_r_target_hides_when_leveling_is_off() {
            win.tab = "audio"; wait(50)
            try {
                const row = rowFor(find("levelingTarget"), "levelingTarget")
                compare(row.visible, true)
                find("leveling").rows()[0].act()
                compare(Settings.uiGet("leveling"), "off")
                compare(row.visible, false)
                for (const i of [1, 2, 3]) {
                    find("leveling").rows()[i].act()
                    compare(row.visible, true)
                }
            } finally { setUi("leveling", undefined) }
        }

        function test_s_crossfeed_flips() {
            win.tab = "audio"; wait(50)
            try {
                const sel = find("crossfeed")
                compare(rowFor(sel, "crossfeed").name, "Crossfeed")
                compare(sel.rows().map((r) => r.label), ["Off", "Light", "Medium", "Strong"])
                compare(Settings.uiGet("crossfeed"), undefined)
                compare(sel.label, "Off")
                for (const [i, v, label] of [[1, "light", "Light"], [2, "medium", "Medium"], [3, "strong", "Strong"], [0, "off", "Off"]]) {
                    sel.rows()[i].act()
                    compare(Settings.uiGet("crossfeed"), v)
                    compare(sel.label, label)
                }
                setUi("crossfeed", "garbage")
                compare(sel.label, "Off")
            } finally { setUi("crossfeed", undefined) }
        }

        property var portalCalls: []
        property var importAnswer: ({})
        property var editAsks: []
        function withImport(f) {
            const g = Function("return this")()
            const was = { Portal: g.Portal, Player: g.Player }
            const tc = this
            portalCalls = []; editAsks = []
            g.Portal = { openFile: (...a) => { tc.portalCalls = tc.portalCalls.concat([a]) } }
            g.Player = { importParametric: (path) => tc.importAnswer }
            const ask = (name) => { tc.editAsks = tc.editAsks.concat([name]) }
            win.parametricEditRequested.connect(ask)
            win.tab = "audio"; wait(50)
            const row = rowFor(find("parametricEq"), "parametricEq")
            try { f(find("parametricEq"), row) }
            finally {
                win.parametricEditRequested.disconnect(ask)
                g.Portal = was.Portal; g.Player = was.Player
                row.list = null
                setUi("peq", undefined); setUi("peqPresets", undefined)
            }
        }
        ListModel {
            id: hpList
            property var head: []
            property var tail: []
            property int revision: 0
            property int filters: 0
            property bool filtered: false
            property string needle: ""
            readonly property var phones: [
                { value: "autoeq:crinacle/GRAS 43AG-7 over-ear/Sennheiser HD 600", label: "Sennheiser HD 600", sub: "crinacle" },
                { value: "autoeq:oratory1990/over-ear/Sennheiser HD 650", label: "Sennheiser HD 650", sub: "oratory1990" },
                { value: "autoeq:Rtings/HMS II.3 over-ear/Sony WH-1000XM4", label: "Sony WH-1000XM4", sub: "Rtings" }]
            onHeadChanged: { revision++; rebuild() }
            onTailChanged: { revision++; rebuild() }
            property int prepares: 0
            property int releases: 0
            function prepare() { prepares++ }
            function release() { releases++ }
            function filter(text) { filtered = true; needle = text; filters++; rebuild() }
            function rebuild() {
                clear()
                const words = needle.toLowerCase().split(/\s+/).filter((w) => w.length)
                const ok = (hay) => words.every((w) => hay.toLowerCase().indexOf(w) >= 0)
                const add = (r) => append({ value: r.value, label: r.label, sub: r.sub || "" })
                for (const r of head) if (ok(r.label + " " + r.value + " " + (r.sub || ""))) add(r)
                if (filtered) for (const r of phones) if (ok(r.label + " " + r.sub)) add(r)
                for (const r of tail) if (ok(r.label + " " + r.value + " " + (r.sub || ""))) add(r)
            }
            function valueAt(i) { return i >= 0 && i < count ? get(i).value : "" }
            function indexOf(v) { for (let i = 0; i < count; ++i) if (get(i).value === v) return i; return -1 }
            function labelOf(v) {
                for (const r of head.concat(tail)) if (r.value === v) return r.label
                return v.startsWith("autoeq:") && v.split("/").length >= 3 ? v.split("/").slice(2).join("/") : ""
            }
            function widest(font, subFont) { return 300 }
            function labels() { const out = []; for (let i = 0; i < count; ++i) out.push(get(i).label); return out }
        }
        QtObject {
            id: tryPlayer
            property bool auditioning: false
            property var log: []
            function audition(t, seconds) { log = log.concat([["audition", t.id, t.source, seconds]]); auditioning = true }
            function endAudition() { log = log.concat([["end"]]); auditioning = false }
        }
        QtObject {
            id: hpPlayer
            property string parametricError: ""
            property var answer: null
            function importParametric(path) { return answer }
            function autoEqPreset(v) { return v === "autoeq:oratory1990/over-ear/Sennheiser HD 650" ? hd650Copy : ({}) }
            readonly property var hd650Copy: ({ name: "Sennheiser HD 650", preampDb: -5.6,
                                                bands: [{ type: "peak", freq: 3000, gainDb: 2.1, q: 1.4 }] })
        }
        readonly property var hd650: ({ name: "Sennheiser HD 650", preampDb: -5.6,
                                        bands: [{ type: "peak", freq: 3000, gainDb: 2.1, q: 1.4 }] })
        function popupOf(sel) { for (const o of sel.data) if (o.model !== undefined && o.commit) return o; return null }
        function typeInto(popup, text) {
            let field = null
            const walk = (it) => { if (it.cursorPosition !== undefined && it.echoMode !== undefined) field = it; for (const c of it.children) if (!field) walk(c) }
            walk(popup.contentItem)
            field.text = text
        }
        function optionFor(sel, label) { return sel.options.find((o) => o.label === label) }
        readonly property var hd600: ({ name: "HD 600", preampDb: -6.2,
                                        bands: [{ type: "lowshelf", freq: 105, gainDb: 5.5, q: 0.7 }] })

        function test_t_import_adds_and_chooses_a_preset() {
            withImport((sel, row) => {
                compare(row.name, "Parametric EQ")
                compare(sel.options.map((o) => o.label), ["Off", "Import\u2026"])
                compare(sel.labelFor(sel.value), "Off")
                sel.picked(optionFor(sel, "Import\u2026").value)
                compare(portalCalls.length, 1)
                compare(portalCalls[0].slice(0, 4), ["peq-import", "Import preset", "Text", ["*.txt"]])
                compare(Settings.uiGet("peq"), undefined, "nothing chosen until a file is")
                importAnswer = { preset: hd600 }
                win.importParametric("/home/u/HD 600.txt")
                compare(Settings.uiGet("peq"), "HD 600")
                compare(Settings.uiGet("peqPresets"), [hd600])
                compare(sel.labelFor(sel.value), "HD 600")
                compare(sel.options.map((o) => o.label), ["Off", "HD 600", "Import\u2026", "Edit\u2026", "Delete"])
                win.importParametric("/home/u/HD 600.txt")
                win.importParametric("/home/u/HD 600.txt")
                compare(Settings.uiGet("peqPresets").map((p) => p.name), ["HD 600", "HD 600 2", "HD 600 3"])
                compare(Settings.uiGet("peqPresets")[1].bands, hd600.bands)
                compare(Settings.uiGet("peq"), "HD 600 3")
                compare(sel.labelFor(sel.value), "HD 600 3")
                sel.picked(optionFor(sel, "HD 600").value)
                compare(Settings.uiGet("peq"), "HD 600")
                sel.picked(optionFor(sel, "Edit\u2026").value)
                compare(editAsks, ["HD 600"])
                compare(Settings.uiGet("peq"), "HD 600", "Edit\u2026 keeps the choice")
                sel.picked(optionFor(sel, "Off").value)
                compare(Settings.uiGet("peq"), "")
                compare(sel.labelFor(sel.value), "Off")
                compare(sel.options.map((o) => o.label).indexOf("Edit\u2026"), -1)
                setUi("peq", "Gone")
                compare(sel.labelFor(sel.value), "Off")
            })
        }

        function test_t_delete_removes_a_users_preset() {
            withImport((sel, row) => {
                setUi("peqPresets", [hd600, Object.assign({}, hd600, { name: "Mine" })])
                setUi("peq", "Mine")
                compare(sel.options.map((o) => o.label), ["Off", "HD 600", "Mine", "Import\u2026", "Edit\u2026", "Delete"])
                sel.picked(optionFor(sel, "Delete").value)
                compare(Settings.uiGet("peqPresets"), [hd600])
                compare(Settings.uiGet("peq"), "")
                compare(sel.labelFor(sel.value), "Off")
                compare(optionFor(sel, "Delete"), undefined)
            })
        }

        function test_w_parametric_eq_lists_headphones() {
            withImport((sel, row) => {
                const g = Function("return this")()
                g.Player = hpPlayer
                hpList.filtered = false; hpList.needle = ""; hpList.filters = 0
                row.list = hpList
                setUi("peqPresets", [hd600])
                compare(sel.rows, hpList)
                compare(hpList.head.map((r) => [r.label, r.sub || ""]), [["Off", ""], ["HD 600", "Imported"]])
                compare(hpList.tail.map((r) => r.label), ["Import\u2026"])
                compare(hpList.filters, 0, "nothing filtered before the list opens")
                compare(hpList.labels(), ["Off", "HD 600", "Import\u2026"])
                const popup = popupOf(sel)
                sel.opening(); popup.open()
                compare(hpList.labels(), ["Off", "HD 600", "Sennheiser HD 600", "Sennheiser HD 650", "Sony WH-1000XM4", "Import\u2026"])
                compare(popup.count, 6)
                typeInto(popup, "650")
                compare(hpList.labels(), ["Sennheiser HD 650"])
                compare(hpList.get(0).sub, "oratory1990")
                compare(popup.count, 1)
                popup.commit(0)
                compare(Settings.uiGet("peq"), "autoeq:oratory1990/over-ear/Sennheiser HD 650")
                compare(sel.labelFor(sel.value), "Sennheiser HD 650")
                compare(hpList.tail.map((r) => r.label), ["Import\u2026", "Edit\u2026"])
                setUi("peq", "autoeq:Rtings/HMS II.3 over-ear/Sony WH-1000XM4")
                compare(sel.labelFor(sel.value), "Sony WH-1000XM4")
                hpPlayer.parametricError = "Sony WH-1000XM4 (Rtings) is no longer in AutoEQ. Pick another."
                win.peqError = "x"; win.peqError = ""
                compare(row.error, "Sony WH-1000XM4 (Rtings) is no longer in AutoEQ. Pick another.")
                compare(findIn(row, "rowError").text, "Sony WH-1000XM4 (Rtings) is no longer in AutoEQ. Pick another.")
                hpPlayer.parametricError = ""
                compare(row.error, "")
                setUi("peq", "autoeq:oratory1990/over-ear/Sennheiser HD 650")
                sel.picked(win.peqEdit)
                compare(Settings.uiGet("peqPresets"), [hd600, hpPlayer.hd650Copy])
                compare(Settings.uiGet("peq"), "Sennheiser HD 650")
                compare(editAsks, ["Sennheiser HD 650"])
                setUi("peq", "autoeq:oratory1990/over-ear/Sennheiser HD 650")
                sel.picked(win.peqEdit)
                compare(Settings.uiGet("peq"), "Sennheiser HD 650 2")
                compare(editAsks, ["Sennheiser HD 650", "Sennheiser HD 650 2"])
                setUi("peqPresets", [Object.assign({}, hd600, { name: "Mine" })])
                setUi("peq", "Mine")
                compare(sel.labelFor(sel.value), "Mine")
                popup.close()
            })
        }

        function test_x_the_headphone_list_is_read_in_view() {
            withImport((sel, row) => {
                const flick = find("settingsFlick")
                const tall = win.height
                win.height = 320
                win.show(); waitForRendering(win.contentItem)
                win.hide(); wait(20)
                flick.contentY = 0
                hpList.prepares = 0; hpList.releases = 0
                row.list = hpList
                try {
                    win.show(); waitForRendering(win.contentItem)
                    verify(row.mapToItem(flick, 0, 0).y > flick.height, "the row starts below the fold")
                    compare(hpList.prepares, 0, "not read when Settings opens")
                    flick.contentY = Math.min(flick.contentHeight - flick.height, row.mapToItem(flick, 0, 0).y - 40); wait(20)
                    compare(hpList.prepares, 1, "read once on screen")
                    flick.contentY = 0; wait(20)
                    win.hide(); wait(20)
                    compare(hpList.releases, 0, "kept under Memory saver Off")
                    win.show(); waitForRendering(win.contentItem)
                    compare(hpList.prepares, 1)
                    sel.forceActiveFocus(); wait(20)
                    compare(hpList.prepares, 2, "read once focused")
                    setUi("memory", "low")
                    win.hide(); wait(20)
                    compare(hpList.releases, 1, "dropped on close under Maximum")
                } finally { setUi("memory", undefined); win.hide(); flick.contentY = 0; win.height = tall }
            })
        }

        function test_x2_the_headphone_list_waits_for_the_audio_tab() {
            withImport((sel, row) => {
                const flick = find("settingsFlick")
                win.hide(); wait(20)
                hpList.prepares = 0
                row.list = hpList
                try {
                    win.tab = "general"; wait(20)
                    win.show(); waitForRendering(win.contentItem)
                    verify(!row.visible)
                    for (const y of [0, flick.contentHeight / 2, flick.contentHeight - flick.height]) {
                        flick.contentY = Math.max(0, y); wait(20)
                        compare(hpList.prepares, 0, "not read on General at " + flick.contentY)
                    }
                    flick.contentY = 0
                    win.tab = "audio"; wait(50)
                    verify(row.mapToItem(flick, 0, 0).y < flick.height, "the row is on screen")
                    compare(hpList.prepares, 1, "read once Audio shows it")
                } finally { win.hide(); flick.contentY = 0; win.tab = "audio" }
            })
        }

        function pageRows(tab) {
            win.tab = tab; wait(50)
            let page = null
            const findPage = (it) => { if (it.shown === true && it.seen !== undefined && it.item) page = it
                                       for (const c of it.children) if (!page) findPage(c) }
            findPage(win.contentItem)
            verify(page !== null, tab)
            const out = []
            const walk = (it) => { if (it.reserve !== undefined && it.themeElement === "settingsRow") out.push(it)
                                   for (const c of it.children) walk(c) }
            walk(page.item)
            return out
        }
        readonly property var audioRows: [
            ["playbackDevice", "Playback device"], ["outputMode", "Output mode"], ["sampleRate", "Sample rate"],
            ["gapless", "Gapless"], ["prefetchNextTrack", "Prefetch next track"],
            ["crossfade", "Crossfade"], ["crossfadeOnSkip", "Crossfade on skip"], ["leveling", "Volume leveling"],
            ["levelingTarget", "Leveling target"], ["parametricEq", "Parametric EQ"], ["crossfeed", "Crossfeed"]]
        function test_z_audio_tab_holds_the_audio_rows() {
            const tab = win.navRows.find((r) => r.kind === "section" && r.section === "audio")
            compare(tab.label, "Audio")
            const rows = pageRows("audio")
            compare(rows.map((r) => [Theme.scopeName(r).slice("settings.".length), r.name]), audioRows)
            const general = pageRows("general").map((r) => r.name)
            verify(pageRows("sources").map((r) => r.name).indexOf("Video quality") >= 0)
            for (const [key, name] of audioRows) compare(general.indexOf(name), -1, name + " left General")
            compare(scopes(audioRows.map(([key]) => "settings." + key)), [], "no audio row shows on General")
        }

        function test_u_import_error_shows_on_the_row() {
            withImport((sel, row) => {
                importAnswer = { error: "Filter 1: Q is out of range in bad.txt." }
                win.importParametric("/home/u/bad.txt")
                compare(row.error, "Filter 1: Q is out of range in bad.txt.")
                compare(findIn(row, "rowError").text, "Filter 1: Q is out of range in bad.txt.")
                compare(Settings.uiGet("peq"), undefined)
                compare(Settings.uiGet("peqPresets"), undefined)
                sel.picked(optionFor(sel, "Off").value)
                compare(row.error, "")
                importAnswer = { error: "No filters in empty.txt." }
                win.importParametric("/home/u/empty.txt")
                compare(row.error, "No filters in empty.txt.")
                importAnswer = null
                win.importParametric("/home/u/odd.txt")
                compare(row.error, "Could not import odd.txt.")
                importAnswer = { preset: hd600 }
                win.importParametric("/home/u/HD 600.txt")
                compare(row.error, "")
            })
        }

        function test_p_audio_rows_fit_the_least_width() {
            win.tab = "audio"; wait(50)
            win.show(); waitForRendering(win.contentItem)
            const was = win.width
            try {
                win.width = win.minimumWidth; wait(100)
                isLeastWidth(win.minimumWidth)
                const rows = [["gapless", "Gapless"], ["sampleRate", "Sample rate"],
                              ["leveling", "Volume leveling"], ["levelingTarget", "Leveling target"],
                              ["parametricEq", "Parametric EQ"], ["crossfeed", "Crossfeed"]]
                if (Qt.platform.os === "windows") rows.push(["outputMode", "Output mode"])
                for (const [key, name] of rows) {
                    const control = find(key), row = rowFor(control, key)
                    let label = null
                    const walk = (it) => { if (it.text === name && it.elide !== undefined) label = it
                                           for (const c of it.children) if (!label) walk(c) }
                    walk(row)
                    verify(label !== null, key)
                    verify(!label.truncated, key + ": the label shows")
                    const lr = label.mapToItem(null, label.implicitWidth, 0).x
                    const p = control.mapToItem(null, 0, 0)
                    verify(p.x >= lr, key + ": the control clears the label")
                    verify(p.x + control.width <= win.width, key + ": the control is inside the window")
                }
            } finally { win.width = was; win.hide() }
        }

        function rowByKey(key) {
            let row = find(key)
            while (row && Theme.scopeName(row) !== "settings." + key) row = row.parent
            return row
        }

        function test_n4_names_chips_reorder_and_store() {
            win.tab = "sources"; wait(50)
            win.show(); waitForRendering(win.contentItem)
            try {
                const chips = find("namesOrder")
                verify(chips !== null)
                const row = rowFor(chips, "names")
                verify(row !== null)
                compare(row.name, "Names")
                compare(row.desc, "")
                compare(chips.ids, ["original", "app", "latin"])
                compare(chips.names, ["Native", "Translated", "Latin"])
                let flick = row.parent
                while (flick && flick.contentY === undefined) flick = flick.parent
                flick.contentY = Math.max(0, row.mapToItem(flick.contentItem, 0, 0).y - 100)
                wait(20)
                const latin = findIn(chips, "orderChip:latin"), orig = findIn(chips, "orderChip:original")
                const y = latin.height / 2
                mousePress(latin, latin.width / 2, y)
                for (let i = 1; i <= 12; i++) { mouseMove(latin, latin.width / 2 - i * (orig.width / 4), y); wait(10) }
                mouseRelease(latin, latin.width / 2, y)
                compare(play.names, ["latin", "original", "app"])
                wait(20)
                compare(find("namesOrder").ids, ["latin", "original", "app"])
                compare(find("namesOrder").names, ["Latin", "Native", "Translated"])
            } finally { win.hide(); setPlay("names", undefined); win.tab = "general" }
        }

        function test_n4_names_chip_moves_forward() {
            win.tab = "sources"; wait(50)
            win.show(); waitForRendering(win.contentItem)
            try {
                const chips = find("namesOrder"), row = rowFor(chips, "names")
                let flick = row.parent
                while (flick && flick.contentY === undefined) flick = flick.parent
                flick.contentY = Math.max(0, row.mapToItem(flick.contentItem, 0, 0).y - 100)
                wait(20)
                const orig = findIn(chips, "orderChip:original"), latin = findIn(chips, "orderChip:latin")
                const y = orig.height / 2
                mousePress(orig, orig.width / 2, y)
                for (let i = 1; i <= 12; i++) { mouseMove(orig, orig.width / 2 + i * (latin.width / 3), y); wait(10) }
                mouseRelease(orig, orig.width / 2 + 12 * (latin.width / 3), y)
                compare(play.names, ["app", "latin", "original"])
            } finally { win.hide(); setPlay("names", undefined); win.tab = "general" }
        }

        function test_n4_names_chips_move_by_keys() {
            win.tab = "sources"; wait(50)
            win.show(); win.requestActivate(); waitForRendering(win.contentItem)
            try {
                let chip = findIn(find("namesOrder"), "orderChip:original")
                compare(chip.activeFocusOnTab, true)
                compare(chip.Accessible.role, Accessible.Button)
                compare(chip.Accessible.name, "Native")
                chip.forceActiveFocus()
                keyClick(Qt.Key_Left, Qt.AltModifier)
                compare(play.names, undefined, "the first stays first")
                keyClick(Qt.Key_Right, Qt.AltModifier)
                compare(play.names, ["app", "original", "latin"])
                wait(20)
                chip = findIn(find("namesOrder"), "orderChip:original")
                verify(chip.activeFocus, "focus follows the chip")
                keyClick(Qt.Key_Down, Qt.AltModifier)
                compare(play.names, ["app", "latin", "original"])
                wait(20)
                keyClick(Qt.Key_Right, Qt.AltModifier)
                compare(play.names, ["app", "latin", "original"], "the last stays last")
                keyClick(Qt.Key_Up, Qt.AltModifier)
                compare(play.names, ["app", "original", "latin"])
            } finally { win.hide(); setPlay("names", undefined); win.tab = "general" }
        }

        function test_n6_details_order_chips() {
            const voca = plugin("vocadb", "VocaDB", "running", false, ["identifier"])
            const tagger = plugin("tagger", "Tagger", "running", false, ["identifier"])
            const lb = plugin("listenbrainz", "ListenBrainz", "running", true, ["scrobbler"])
            const ch = SL.detailsChoices([...plugins(), voca, tagger, lb])
            compare(SL.detailsShown(undefined, ch), ["musicbrainz", "vocadb", "ytmusic", "deezer", "acoustid", "tagger",
                                                     "youtube", "file", "soundcloud", "bandcamp", "radio"])
            const stored = ["youtube", "musicbrainz", "ytmusic", "deezer", "acoustid", "lastfm", "file"]
            compare(SL.detailsShown(stored, ch).slice(0, 4), ["youtube", "musicbrainz", "vocadb", "ytmusic"])
            compare(SL.detailsReordered(stored, SL.detailsChoices([]), 0, 5), ["musicbrainz", "ytmusic", "deezer", "acoustid", "file", "lastfm", "youtube"])
            win.tab = "sources"; wait(50)
            win.show(); waitForRendering(win.contentItem)
            try {
                const chips = find("detailsOrder")
                verify(chips !== null)
                compare(rowFor(chips, "detailsOrder").name, "Song details from")
                compare(chips.names.slice(0, 3), ["MusicBrainz", "YouTube Music", "Deezer"])
                const row = rowFor(chips, "detailsOrder")
                let flick = row.parent
                while (flick && flick.contentY === undefined) flick = flick.parent
                flick.contentY = Math.max(0, row.mapToItem(flick.contentItem, 0, 0).y - 100)
                wait(20)
                let chip = findIn(chips, "orderChip:musicbrainz")
                chip.forceActiveFocus()
                keyClick(Qt.Key_Right, Qt.AltModifier)
                compare(Settings.uiGet("detailsOrder").slice(0, 2), ["ytmusic", "musicbrainz"])
                wait(20)
                compare(find("detailsOrder").ids.slice(0, 2), ["ytmusic", "musicbrainz"])
            } finally { win.hide(); setUi("detailsOrder", undefined); win.tab = "general" }
        }

        function test_n6_no_precedence_or_art_priority() {
            const names = []
            const walk = (it) => {
                if (it.name !== undefined && it.themeKey !== undefined) names.push(String(it.name))
                for (const c of it.children) walk(c)
            }
            for (const tab of ["sources", "personalization"]) {
                win.tab = tab; wait(50)
                names.length = 0
                walk(win.contentItem)
                verify(names.indexOf(tab === "sources" ? "Artwork from" : "YouTube language") >= 0, tab)
                compare(names.indexOf("Precedence"), -1, tab)
                compare(names.indexOf("Art priority"), -1, tab)
                compare(names.indexOf("Artwork"), -1, tab)
            }
            win.tab = "general"
        }

        function test_n6_lastfm_chip_comes_from_its_plugin() {
            for (const fn of [SL.detailsChoices, SL.artSourceChoices])
                compare(fn([]).map((c) => c.id).indexOf("lastfm"), -1)
            const lfm = plugin("lastfm", "Last.fm", "running", true, ["scrobbler", "identifier"])
            const dch = SL.detailsChoices([lfm]), ach = SL.artSourceChoices([lfm])
            compare(SL.detailsShown(undefined, dch), ["musicbrainz", "ytmusic", "deezer", "acoustid", "lastfm", "youtube", "file"])
            compare(SL.artSourcesShown(undefined, ach), ["file", "youtube", "deezer", "ytmusic", "musicbrainz", "acoustid", "lastfm"])
            compare(dch.find((c) => c.id === "lastfm").name, "Last.fm")
        }

        function test_n6_artwork_sources_chips() {
            const voca = plugin("vocadb", "VocaDB", "running", false, ["identifier"])
            const tagger = plugin("tagger", "Tagger", "running", false, ["identifier"])
            const lb = plugin("listenbrainz", "ListenBrainz", "running", true, ["scrobbler"])
            const ch = SL.artSourceChoices([...plugins(), voca, tagger, lb])
            compare(SL.artSourcesShown(undefined, ch), ["file", "youtube", "deezer", "ytmusic", "musicbrainz", "vocadb", "acoustid",
                                                        "tagger", "bandcamp", "radio", "soundcloud"])
            const stored = ["musicbrainz", "file", "deezer", "ytmusic", "acoustid", "lastfm"]
            compare(SL.artSourcesShown(stored, ch).slice(0, 6), ["musicbrainz", "file", "youtube", "deezer", "ytmusic", "vocadb"])
            compare(SL.artSourcesReordered(undefined, SL.artSourceChoices([]), 0, 1),
                    ["youtube", "file", "deezer", "ytmusic", "musicbrainz", "acoustid"])
            win.tab = "sources"; wait(50)
            win.show(); win.requestActivate(); waitForRendering(win.contentItem)
            try {
                const chips = find("artSources")
                verify(chips !== null)
                const row = rowFor(chips, "artSources")
                compare(row.name, "Artwork from")
                compare(row.desc, "")
                compare(chips.names.slice(0, 5), ["Files", "YouTube", "Deezer", "YouTube Music", "MusicBrainz"])
                const rows = row.parent.children
                let at = -1
                for (let i = 0; i < rows.length; i++) if (rows[i] === row) at = i
                compare(Theme.scopeName(rows[at - 1]), "settings.namesWhilePlaying")
                compare(Theme.scopeName(rows[at + 1]), "settings.autoGeneratedLyrics")
                compare(Theme.scopeName(rows[at + 2]), "settings.tagFiles")
                let flick = row.parent
                while (flick && flick.contentY === undefined) flick = flick.parent
                flick.contentY = Math.max(0, row.mapToItem(flick.contentItem, 0, 0).y - 100)
                wait(20)
                let chip = findIn(chips, "orderChip:file")
                chip.forceActiveFocus()
                keyClick(Qt.Key_Right, Qt.AltModifier)
                compare(Settings.uiGet("artSources").slice(0, 2), ["youtube", "file"])
                wait(20)
                compare(find("artSources").ids.slice(0, 2), ["youtube", "file"])
            } finally { win.hide(); setUi("artSources", undefined); win.tab = "general" }
        }

        function test_n5_names_reach_flips() {
            win.tab = "sources"; wait(50)
            try {
                const sel = find("namesReach")
                verify(sel !== null)
                const row = rowByKey("namesReach")
                compare(row.name, "Names on other pages")
                compare(row.desc, "")
                const rows = row.parent.children
                let at = -1
                for (let i = 0; i < rows.length; i++) if (rows[i] === row) at = i
                verify(at > 2)
                compare(Theme.scopeName(rows[at - 1]), "settings.names")
                compare(Theme.scopeName(rows[at - 2]), "settings.detailsOrder")
                compare(sel.rows().map((r) => r.label), ["Library only", "Generated", "Fetched"])
                compare(sel.label, "Generated")
                sel.rows()[2].act()
                compare(Settings.namesReach, "fetched")
                compare(sel.label, "Fetched")
                sel.rows()[0].act()
                compare(Settings.namesReach, "library")
                compare(sel.label, "Library only")
            } finally { setPlay("namesReach", undefined); win.tab = "general" }
        }

        function test_l2_merge_starts_on_likely() {
            win.tab = "sources"; wait(50)
            verify(!("merge" in play))
            compare(Settings.merge, "likely")
            const sel = find("merge")
            verify(sel !== null)
            compare(sel.rows().map((r) => r.label), ["Exact only", "Likely", "Off"])
            compare(sel.label, "Likely")
        }

        function test_m_identity_rows_follow_hide_unplayable() {
            win.tab = "sources"; wait(50)
            const keys = ["hideUnplayable", "acoustidUserKey", "merge", "matchBySound", "groupInSearch", "videoQuality"]
            compare(scopes(keys.map((k) => "settings." + k)), keys.map((k) => "settings." + k))
            for (const [key, label] of [["merge", "Merge copies"], ["matchBySound", "Match by sound"],
                                        ["groupInSearch", "Group in search"], ["acoustidUserKey", "AcoustID user key"]]) {
                const row = rowByKey(key)
                verify(row !== null, key)
                compare(row.name, label)
                compare(row.desc, "")
            }
            compare(find("acoustidUserKey").placeholder, "")
            compare(find("matchBySound").rows().map((r) => r.label), ["When played", "Always"])
            compare(find("matchBySound").label, "When played")
        }

        function test_n_merge_flips() {
            win.tab = "sources"; wait(50)
            const sel = find("merge")
            try {
                sel.rows()[0].act()
                compare(Settings.merge, "exact")
                compare(sel.label, "Exact only")
                sel.rows()[1].act()
                compare(Settings.merge, "likely")
                compare(sel.label, "Likely")
            } finally { setPlay("merge", undefined) }
        }

        function test_o_match_by_sound_hides_under_off() {
            win.tab = "sources"; wait(50)
            try {
                const sel = find("matchBySound")
                sel.rows()[1].act()
                compare(Settings.matchBySound, "always")
                compare(sel.label, "Always")
                find("merge").rows()[2].act()
                compare(Settings.merge, "off")
                wait(20)
                compare(scopes(["settings.matchBySound"]), [])
                find("merge").rows()[1].act()
                wait(20)
                compare(scopes(["settings.matchBySound"]), ["settings.matchBySound"])
                compare(find("matchBySound").label, "Always")
            } finally { setPlay("merge", undefined); setPlay("matchBySound", undefined) }
        }

        function test_o2_scan_library_starts_stops_and_counts() {
            win.tab = "sources"; wait(50)
            const g = Function("return this")(), was = g.sidecar, calls = []
            let answer = { running: true, done: 0, total: 1024 }
            g.sidecar = { rpc: (m, p, cb) => { calls.push(m); cb({ ok: true, result: answer }) } }
            try {
                const btn = find("scanLibrary")
                verify(btn !== null)
                compare(rowByKey("scanLibrary").name, "Scan library")
                compare(btn.label, "Start")
                compare(rowByKey("scanLibrary").desc, "")
                btn.clicked()
                compare(calls, ["library/scanStart"])
                compare(btn.label, "Stop")
                win.readScan({ running: true, done: 312, total: 1024 })
                compare(rowByKey("scanLibrary").desc, "312 of " + Number(1024).toLocaleString(Qt.locale(), "f", 0))
                win.readScan({ running: true, done: 430, total: 678, pass: "lookup", passDone: 204, passTotal: 226, waiting: "" })
                compare(rowByKey("scanLibrary").desc, "Looking up 204 of 226")
                win.readScan({ running: true, done: 430, total: 678, pass: "lookup", passDone: 204, passTotal: 226, waiting: "machine starved" })
                compare(rowByKey("scanLibrary").desc, "Looking up 204 of 226")
                answer = { running: false, done: 312, total: 1024 }
                btn.clicked()
                compare(calls, ["library/scanStart", "library/scanStop"])
                compare(btn.label, "Start")
                compare(rowByKey("scanLibrary").desc, "")
                setPlay("merge", "off"); wait(20)
                compare(scopes(["settings.scanLibrary", "settings.scanLibraryMerges"]), ["settings.scanLibrary"])
            } finally { g.sidecar = was; win.readScan({}); setPlay("merge", undefined) }
        }

        function test_o3_scan_library_merges_flips() {
            win.tab = "sources"; wait(50)
            try {
                const sel = find("scanLibraryMerges")
                compare(rowByKey("scanLibraryMerges").name, "Scan library merges")
                compare(sel.rows().map((r) => r.label), ["Automatically", "Ask me"])
                compare(sel.label, "Automatically")
                sel.rows()[1].act()
                compare(Settings.uiGet("scanMerges", "auto"), "ask")
                compare(sel.label, "Ask me")
                sel.rows()[0].act()
                compare(Settings.uiGet("scanMerges", "auto"), "auto")
            } finally { Settings.uiApply({}, ["scanMerges"]) }
        }

        function test_o3b_on_close_during_a_scan_flips() {
            win.tab = "general"; wait(50)
            try {
                const sel = find("onCloseDuringScan")
                verify(sel !== null)
                compare(rowByKey("onCloseDuringScan").name, "When closing mid-scan")
                compare(rowByKey("onCloseDuringScan").desc, "")
                compare(sel.rows().map((r) => r.label), ["Ask", "Finish in background", "Stop"])
                compare(sel.label, "Ask")
                sel.rows()[1].act()
                compare(Settings.uiGet("closeDuringJob", "ask"), "background")
                compare(sel.label, "Finish in background")
                sel.rows()[2].act()
                compare(Settings.uiGet("closeDuringJob", "ask"), "stop")
                compare(sel.label, "Stop")
                Settings.uiSet("closeDuringJob", "background"); wait(20)
                compare(sel.label, "Finish in background")
            } finally { Settings.uiApply({}, ["closeDuringJob"]) }
        }

        function test_o3c_unfinished_scan_at_start_up_flips() {
            win.tab = "general"; win.group = "Downloads"; wait(50)
            try {
                const sel = find("unfinishedScanAtStartUp")
                verify(sel !== null)
                compare(rowByKey("unfinishedScanAtStartUp").name, "Unfinished scan from last session")
                compare(rowByKey("unfinishedScanAtStartUp").desc, "")
                compare(sel.rows().map((r) => r.label), ["Ask", "Resume", "Don't resume"])
                compare(sel.label, "Ask")
                sel.rows()[1].act()
                compare(Settings.uiGet("unfinishedJobs", "ask"), "resume")
                compare(sel.label, "Resume")
                sel.rows()[2].act()
                compare(Settings.uiGet("unfinishedJobs", "ask"), "forget")
                compare(sel.label, "Don't resume")
                Settings.uiSet("unfinishedJobs", "resume"); wait(20)
                compare(sel.label, "Resume")
            } finally { Settings.uiApply({}, ["unfinishedJobs"]); win.group = "" }
        }

        function test_o4_tag_files_runs_and_counts() {
            win.tab = "sources"; wait(50)
            const g = Function("return this")(), was = g.sidecar, calls = []
            let answer = { running: true, done: 0, total: 40 }
            g.sidecar = { rpc: (m, p, cb) => { calls.push([m, p.mode]); cb({ ok: true, result: answer }) } }
            const rowByKey = () => { let r = find("tagFilesShown"); while (r && Theme.scopeName(r) !== "settings.tagFiles") r = r.parent; return r }
            try {
                compare(rowByKey().name, "Tag files with")
                compare(rowByKey().desc, "")
                find("tagFilesShown").clicked()
                compare(calls, [["library/retagFiles", "shown"]])
                verify(find("tagFilesStop").visible)
                win.readRetag({ running: true, done: 12, total: 40 })
                compare(rowByKey().desc, "12 of 40")
                answer = { running: false, done: 12, total: 40 }
                find("tagFilesStop").clicked()
                compare(calls[1][0], "library/retagStop")
                compare(rowByKey().desc, "")
                find("tagFilesOriginal").clicked()
                compare(calls[2], ["library/retagFiles", "original"])
            } finally { g.sidecar = was; win.readRetag({}) }
        }

        function test_o5_song_rows_one_place() {
            const SONG = ["Look up songs automatically", "Look up with YouTube Music", "Look up with MusicBrainz",
                          "Look up with Deezer", "Look up with AcoustID", "AcoustID user key", "AcoustID API key", "Scan library",
                          "Merge copies", "Match by sound", "Scan library merges", "Group in search",
                          "Song details from", "Names", "Names on other pages", "Apply looked-up names", "Artwork from", "Auto-generated lyrics", "Tag files with"]
            const names = []
            const walk = (it) => {
                if (it.name !== undefined && it.themeKey !== undefined && it.visible) names.push(String(it.name))
                for (const c of it.children) walk(c)
            }
            try {
                win.tab = "sources"; wait(50)
                walk(win.contentItem)
                const at = SONG.map((n) => names.indexOf(n))
                compare(at.filter((i) => i < 0).length, 0, JSON.stringify(SONG.filter((n, i) => at[i] < 0)))
                compare(at.slice().sort((a, b) => a - b), at)
                compare(at[at.length - 1] - at[0], SONG.length - 1)
                verify(Settings.metadataAutoEnrich !== "new")
                win.tab = "personalization"; wait(50)
                names.length = 0
                walk(win.contentItem)
                compare(SONG.filter((n) => names.indexOf(n) >= 0), [])
                compare(names.filter((n) => /^Tag with|^Auto-tag/.test(n)), [])
            } finally { win.tab = "general" }
        }

        function test_p_group_in_search_flips() {
            win.tab = "sources"; wait(50)
            win.show(); waitForRendering(win.contentItem)
            try {
                const sw = find("groupInSearch")
                const flick = find("settingsFlick")
                flick.contentY = Math.max(0, sw.mapToItem(flick.contentItem, 0, 0).y - 100); wait(50)
                compare(sw.checked, true)
                mouseClick(sw)
                compare(Settings.groupInSearch, false)
                compare(sw.checked, false)
                mouseClick(sw)
                compare(Settings.groupInSearch, true)
                compare(sw.checked, true)
            } finally { win.hide(); setPlay("groupInSearch", undefined) }
        }

        function test_q_acoustid_user_key_is_kept() {
            win.tab = "sources"; wait(50)
            try {
                const inp = find("acoustidUserKey")
                compare(inp.text, "")
                inp.committed(" abc ")
                compare(Settings.uiGet("acoustidUserKey", ""), "abc")
                wait(20)
                compare(find("acoustidUserKey").text, "abc")
                setPlay("merge", "off"); wait(20)
                compare(scopes(["settings.acoustidUserKey"]), ["settings.acoustidUserKey"])
                Settings.uiSet("tagAcoustid", false); wait(20)
                compare(scopes(["settings.acoustidUserKey"]), [])
                setPlay("merge", undefined); wait(20)
                compare(scopes(["settings.acoustidUserKey"]), ["settings.acoustidUserKey"])
            } finally { setPlay("merge", undefined); ui = ({}); win.uiGen++ }
        }

        function test_q_no_last_fm_rows() {
            win.tab = "sources"; wait(50)
            const hits = []
            const walk = (it) => { const sc = Theme.scopeName(it)
                if (/last ?fm/i.test(sc)) hits.push(sc)
                for (const c of it.children) walk(c) }
            walk(win.contentItem)
            compare(hits, [])
        }

        function test_q_acoustid_api_key_follows_merge_and_tagging() {
            win.tab = "sources"; wait(50)
            try {
                compare(scopes(["settings.acoustidApiKey"]), ["settings.acoustidApiKey"])
                setPlay("merge", "off"); wait(20)
                compare(scopes(["settings.acoustidApiKey"]), ["settings.acoustidApiKey"])
                Settings.uiSet("tagAcoustid", false); wait(20)
                compare(scopes(["settings.acoustidApiKey"]), [])
                setPlay("merge", undefined); wait(20)
                compare(scopes(["settings.acoustidApiKey"]), ["settings.acoustidApiKey"])
            } finally { setPlay("merge", undefined); ui = ({}); win.uiGen++; win.tab = "sources" }
        }

        property var targets: []
        property var rpcs: []
        property bool failSet: false
        function withSidecar(fn) {
            const g = Function("return this")()
            const was = g.sidecar, tc = this
            rpcs = []
            g.sidecar = { plugins: plugins(), rescanPlugins: () => {},
                          rpc: (m, a, cb) => { tc.rpcs = tc.rpcs.concat([[m, a]])
                                               if (m === "scrobble/set" && tc.failSet) cb({ ok: false, error: "no" })
                                               else if (m.indexOf("scrobble/") === 0) cb({ ok: true, result: { targets: tc.targets } }) } }
            try { win.show(); win.tab = "audio"; wait(20); win.tab = "sources"; wait(50); fn() }
            finally { g.sidecar = was; targets = []; failSet = false; win.scrobbleTargets = []; win.hide(); play = Object.assign({}, play, { history: undefined, sendPlayback: undefined, sendLikes: undefined, cookieSource: undefined }); win.uiGen++ }
        }
        function rowOfKey(key) {
            let it = find(key)
            while (it && Theme.scopeName(it) !== "settings." + key) it = it.parent
            return it
        }
        function test_r_plays_rows_follow_acoustid() {
            targets = [{ source: "lastfm", name: "Last.fm", on: true, missed: 0 }]
            withSidecar(() => {
                compare(scopes(["settings.acoustidUserKey", "settings.history", "settings.clearHistory", "settings.playsYoutube",
                                "settings.likesYoutube", "settings.scrobble:lastfm", "settings.videoQuality", "settings.improveRecommendations"]),
                        ["settings.acoustidUserKey", "settings.videoQuality", "settings.playsYoutube", "settings.likesYoutube",
                         "settings.history", "settings.clearHistory", "settings.scrobble:lastfm"])
                for (const [key, label] of [["playsYoutube", "Send plays to YouTube"], ["likesYoutube", "Send likes to YouTube"],
                                            ["history", "History"], ["clearHistory", "Clear history"],
                                            ["scrobble:lastfm", "Send plays to Last.fm"]]) {
                    compare(rowOfKey(key).name, label, key)
                    compare(rowOfKey(key).desc, "", key)
                }
                win.tab = "personalization"; wait(50)
                compare(scopes(["settings.playsYoutube", "settings.likesYoutube", "settings.youtubeLanguage"]),
                        ["settings.youtubeLanguage"])
                win.tab = "sources"; wait(50)
                compare(find("clearHistory").label, "Clear…")
                verify(find("clearHistory").danger)
            })
        }
        function test_s_history_flips() {
            withSidecar(() => {
                const sw = find("history")
                compare(sw.checked, true)
                sw.toggled(false)
                compare(Settings.history, false)
                wait(20)
                compare(find("history").checked, false)
                find("history").toggled(true)
                compare(Settings.history, true)
            })
        }
        function test_t_clear_asks_first() {
            const g = Function("return this")()
            const was = g.History
            let cleared = 0
            g.History = { clear: () => ++cleared }
            try {
                withSidecar(() => {
                    const ask = find("winPrompt")
                    find("clearHistory").clicked()
                    verify(ask.visible)
                    compare(ask.message, "Clear history?")
                    ask.reject()
                    compare(cleared, 0)
                    find("clearHistory").clicked()
                    ask.accept()
                    compare(cleared, 1)
                })
            } finally { g.History = was }
        }
        function test_u_a_scrobbler_row_per_target() {
            targets = [{ source: "lastfm", name: "Last.fm", on: true, missed: 0 },
                       { source: "lb", name: "ListenBrainz", on: true, missed: 0 }]
            withSidecar(() => {
                compare(rpcs[rpcs.length - 1][0], "scrobble/targets")
                compare(rowOfKey("scrobble:lastfm").name, "Send plays to Last.fm")
                compare(rowOfKey("scrobble:lb").name, "Send plays to ListenBrainz")
                compare(find("scrobble:lb").checked, true)
                targets = [targets[0], { source: "lb", name: "ListenBrainz", on: false, missed: 0 }]
                find("scrobble:lb").toggled(false)
                compare(rpcs[rpcs.length - 1][0], "scrobble/set")
                compare(rpcs[rpcs.length - 1][1], { source: "lb", on: false })
                wait(20)
                compare(find("scrobble:lb").checked, false)
                failSet = true
                targets = [targets[0], { source: "lb", name: "ListenBrainz", on: true, missed: 0 }]
                const before = rpcs.length
                find("scrobble:lb").toggled(false)
                compare(rpcs.slice(before).map((c) => c[0]), ["scrobble/set", "scrobble/targets"])
                wait(20)
                compare(find("scrobble:lb").checked, true)
                failSet = false
                targets = [targets[0]]
                win.sidecarNote("scrobble/changed", {}); wait(20)
                compare(scopes(["settings.scrobble:lastfm", "settings.scrobble:lb"]), ["settings.scrobble:lastfm"])
            })
        }
        function test_v2_a_signed_out_scrobbler_says_so_on_its_row() {
            targets = [{ source: "lb", name: "ListenBrainz", on: true, missed: 0, signedOut: true },
                       { source: "lastfm", name: "Last.fm", on: true, missed: 0 }]
            withSidecar(() => {
                compare(rowOfKey("scrobble:lb").error, "ListenBrainz is signed out on this profile.")
                compare(rowOfKey("scrobble:lastfm").error, "")
                verify(!find("scrobbleSetUp:lastfm").visible)
                verify(find("scrobbleSetUp:lb").visible)
                find("scrobbleSetUp:lb").clicked(); wait(20)
                compare(win.pluginSettingsFor, "lb")
                compare(win.tab, "sources")
                win.pluginSettingsFor = ""
                targets = [{ source: "lb", name: "ListenBrainz", on: true, missed: 0 }, targets[1]]
                win.sidecarNote("scrobble/changed", {}); wait(20)
                compare(rowOfKey("scrobble:lb").error, "")
            })
        }
        function test_w_send_past_plays_shows_progress() {
            targets = [{ source: "lb", name: "ListenBrainz", on: true, missed: 1024,
                         profiles: [{ profile: "guest:A", missed: 1024, sending: true }], sending: { done: 312, total: 1024 } }]
            withSidecar(() => {
                compare(scopes(["settings.scrobble:lb", "settings.sendPast:lb", "settings.videoQuality"]),
                        ["settings.videoQuality", "settings.scrobble:lb", "settings.sendPast:lb"])
                compare(rowOfKey("sendPast:lb").name, "Send past plays")
                compare(rowOfKey("sendPast:lb").desc, "312 of " + (1024).toLocaleString(Qt.locale(), "f", 0))
                compare(find("stopPast:lb").label, "Stop")
                verify(find("stopPast:lb").visible)
                verify(!find("sendPast:lb").visible)
                find("stopPast:lb").clicked()
                compare(rpcs[rpcs.length - 1], ["scrobble/stopPast", { source: "lb" }])
                win.sidecarNote("scrobble/progress", { source: "lb", sending: { done: 313, total: 1024 } }); wait(20)
                compare(rowOfKey("sendPast:lb").desc, "313 of " + (1024).toLocaleString(Qt.locale(), "f", 0))
                targets = [{ source: "lb", name: "ListenBrainz", on: true, missed: 2, profiles: [{ profile: "guest:A", missed: 2 }] }]
                const before = rpcs.length
                win.sidecarNote("scrobble/progress", { source: "lb", sending: null }); wait(20)
                compare(rpcs.slice(before).map((c) => c[0]), ["scrobble/targets"])
                compare(rowOfKey("sendPast:lb").desc, "2")
                compare(find("sendPast:lb").label, "Send")
                verify(find("sendPast:lb").visible)
                verify(!find("stopPast:lb").visible)
            })
        }
        function test_x_send_hides_with_nothing_missed() {
            targets = [{ source: "lb", name: "ListenBrainz", on: true, missed: 0, profiles: [] },
                       { source: "lastfm", name: "Last.fm", on: false, missed: 5, profiles: [{ profile: "none", missed: 5 }] }]
            withSidecar(() => {
                compare(scopes(["settings.sendPast:lb", "settings.sendPast:lastfm"]), [])
                targets = [{ source: "lb", name: "ListenBrainz", on: true, missed: 0, profiles: [],
                             sending: { done: 3, total: 3 } }]
                win.sidecarNote("scrobble/changed", {}); wait(20)
                compare(scopes(["settings.sendPast:lb"]), ["settings.sendPast:lb"])
            })
        }
        function test_x3_send_asks_which_profiles() {
            targets = [{ source: "lb", name: "ListenBrainz", on: true, missed: 1003,
                         profiles: [{ profile: "guest:Default", missed: 1 }, { profile: "guest:Sam", missed: 1002 },
                                    { profile: "none", missed: 0 }] }]
            withSidecar(() => {
                const before = rpcs.length
                find("sendPast:lb").clicked()
                const menu = win.dropMenu
                compare(rpcs.length, before)
                const big = (1002).toLocaleString(Qt.locale(), "f", 0)
                compare(menu.actions.map((r) => r.label), ["Default · 1", "Sam · " + big, "Send"])
                compare(menu.actions.map((r) => !!r.check), [false, false, false])
                verify(menu.actions[0].keep && menu.actions[1].keep)
                verify(menu.actions[2].rule)
                verify(menu.actions[2].inert)
                menu.activate(2)
                compare(rpcs.length, before)
                menu.activate(0)
                verify(!menu.actions[2].inert)
                menu.activate(1)
                const rows = menu.rowsOf()
                compare(rows.map((r) => !!r.check), [true, true, false])
                compare(rpcs.length, before)
                rows[2].act()
                compare(rpcs[rpcs.length - 1], ["scrobble/sendPast", { source: "lb", profiles: ["guest:Default", "guest:Sam"] }])
                menu.close()
                targets = [{ source: "lb", name: "ListenBrainz", on: true, missed: 3, sending: { done: 0, total: 2 },
                             profiles: [{ profile: "guest:Default", missed: 1, sending: true }, { profile: "guest:Sam", missed: 2 }] }]
                win.sidecarNote("scrobble/changed", {}); wait(20)
                verify(find("sendPast:lb").visible && find("stopPast:lb").visible)
                find("sendPast:lb").clicked()
                compare(rpcs[rpcs.length - 1], ["scrobble/sendPast", { source: "lb", profiles: ["guest:Sam"] }])
            })
        }
        function test_u2_likes_rows_follow_plays_rows() {
            targets = [{ source: "lastfm", name: "Last.fm", on: true, missed: 3, likes: true,
                         profiles: [{ profile: "guest:A", missed: 3 }] },
                       { source: "lb", name: "ListenBrainz", on: true, missed: 0 }]
            withSidecar(() => {
                compare(scopes(["settings.scrobble:lastfm", "settings.likes:lastfm",
                                "settings.sendPast:lastfm", "settings.scrobble:lb", "settings.likes:lb", "settings.videoQuality"]),
                        ["settings.videoQuality", "settings.scrobble:lastfm",
                         "settings.likes:lastfm", "settings.sendPast:lastfm", "settings.scrobble:lb"])
                compare(scopes(["settings.playsYoutube", "settings.likesYoutube", "settings.scrobble:lastfm"]),
                        ["settings.playsYoutube", "settings.likesYoutube", "settings.scrobble:lastfm"])
                for (const [key, label] of [["likesYoutube", "Send likes to YouTube"], ["likes:lastfm", "Send likes to Last.fm"]]) {
                    compare(rowOfKey(key).name, label, key)
                    compare(rowOfKey(key).desc, "", key)
                }
                find("playsYoutube").toggled(false); wait(20)
                compare(find("likesYoutube").checked, true)
                find("likesYoutube").toggled(false)
                compare(Settings.sendLikes, false)
                wait(20)
                compare(find("likesYoutube").checked, false)
                compare(Settings.sendPlayback, false)
                setPlay("cookieSource", "none"); wait(20)
                compare(scopes(["settings.likesYoutube"]), [])
                setPlay("cookieSource", "browser"); wait(20)
                compare(scopes(["settings.likesYoutube"]), ["settings.likesYoutube"])
                compare(find("likes:lastfm").checked, true)
                targets = [Object.assign({}, targets[0], { likes: false }), targets[1]]
                find("likes:lastfm").toggled(false)
                compare(rpcs[rpcs.length - 1], ["scrobble/setLikes", { source: "lastfm", on: false }])
                wait(20)
                compare(find("likes:lastfm").checked, false)
                compare(find("scrobble:lastfm").checked, true)
            })
        }
        function test_v_youtube_row_hides_without_an_account() {
            withSidecar(() => {
                compare(scopes(["settings.playsYoutube"]), ["settings.playsYoutube"])
                compare(find("playsYoutube").checked, true)
                find("playsYoutube").toggled(false)
                compare(Settings.sendPlayback, false)
                wait(20)
                compare(find("playsYoutube").checked, false)
                setPlay("cookieSource", "none"); wait(20)
                compare(scopes(["settings.playsYoutube"]), [])
                setPlay("cookieSource", "browser"); wait(20)
                compare(scopes(["settings.playsYoutube"]), ["settings.playsYoutube"])
                win.tab = "personalization"; wait(50)
                compare(scopes(["settings.improveRecommendations", "settings.youtubeLanguage"]), ["settings.youtubeLanguage"])
                win.tab = "sources"; wait(50)
            })
        }

        function rowNamed(root, name) {
            let hit = null
            const walk = (it) => { if (it.name === name && it.reserve !== undefined) hit = it
                                   for (const c of it.children) if (!hit) walk(c) }
            walk(root)
            return hit
        }

        function test_z_folder_actions_always_show() {
            const g = Function("return this")()
            const was = g.sidecar
            const calls = []
            g.sidecar = { setPluginGrants: () => {}, setPluginEnabled: () => {}, rescanPlugins: () => {},
                          rpc: (m, a, cb) => { calls.push([m, a]); cb({ ok: true, result: { values: {}, files: [], plugins: [] } }) } }
            try {
                setUi("developerMode", false)
                win.pluginList = [{ id: "dev", name: "Dev", version: "0.1.0", state: "stopped", enabled: false, capabilities: ["source"],
                                    permissions: {}, warnings: [], grants: {}, sources: [], settings: [], devFolder: true,
                                    dir: "/home/a/dev" },
                                  { id: "inst", name: "Inst", version: "1.0.0", state: "stopped", enabled: false, capabilities: ["source"],
                                    permissions: {}, warnings: [], grants: {}, sources: [], settings: [] }]
                win.tab = "plugins"; wait(50)
                win.show(); waitForRendering(win.contentItem)
                compare(find("developerMode"), null)
                verify(find("pluginLoadFolder").visible)
                verify(find("pluginNew").visible)
                const install = find("pluginInstall"), load = find("pluginLoadFolder"), make = find("pluginNew")
                compare([install.label, load.label, make.label], ["Install plugin\u2026", "Load folder\u2026", "Create plugin\u2026"])
                const kids = install.parent.children
                compare([kids.indexOf(install), kids.indexOf(load), kids.indexOf(make)].map((i) => i - kids.indexOf(install)), [0, 1, 2])
                find("pluginSettings_inst").clicked(); wait(50)
                verify(!find("pluginReload").visible)
                verify(!rowNamed(win.contentItem, "Folder").visible)
                win.pluginSettingsFor = ""; wait(50)
                find("pluginSettings_dev").clicked(); wait(50)
                verify(find("pluginReload").visible)
                compare(rowNamed(win.contentItem, "Folder").desc, "/home/a/dev")
                compare(find("pluginUninstall").label, "Remove")
                find("pluginReload").clicked()
                compare(calls[calls.length - 1], ["plugins/reload", { id: "dev" }])
            } finally { win.hide(); g.sidecar = was; win.pluginSettingsFor = ""; win.pluginList = []; setUi("developerMode", undefined) }
        }

        function test_z_new_plugin_sheet() {
            const g = Function("return this")()
            const was = g.sidecar
            const calls = []
            const made = { id: "song-service", name: "Song Service", version: "0.1.0", state: "stopped", enabled: false,
                           capabilities: ["source"], permissions: { network: ["api.example.com"] }, warnings: [], grants: {},
                           sources: [], settings: [], devFolder: true, sourceRoles: ["catalogue", "stream"], kind: "service",
                           connect: [], dir: "/home/a/melo-plugins/song-service/plugin" }
            g.sidecar = { setPluginGrants: (id, gr) => calls.push(["grants", id, gr]),
                          setPluginEnabled: (id, on) => { calls.push(["enabled", id, on]); made.enabled = on; win.pluginList = [Object.assign({}, made)] },
                          rescanPlugins: () => {},
                          rpc: (m, a, cb) => {
                              calls.push([m, a])
                              if (m === "plugins/newPluginsFolder") cb({ ok: true, result: { dir: "/home/a/melo-plugins" } })
                              else if (m === "plugins/newPlugin") {
                                  win.pluginList = [made]
                                  cb({ ok: true, result: { id: "song-service", dir: "/home/a/melo-plugins/song-service" } })
                              } else cb({ ok: true, result: { values: {}, files: [], plugins: [] } })
                          } }
            try {
                win.pluginList = []
                win.tab = "plugins"; wait(50)
                win.show(); waitForRendering(win.contentItem)
                verify(find("pluginNew").visible)
                win.tab = "sources"; wait(50)
                win.addSource(""); wait(50)
                const fromAdd = find("wizNewPlugin"), fromFile = find("wizFromFile")
                verify(fromAdd !== null && fromAdd.visible)
                compare([fromFile.label, fromAdd.label], ["Install plugin\u2026", "Create source\u2026"])
                compare(fromFile.parent, fromAdd.parent)
                compare(rowNamed(win.contentItem, "File"), null)
                compare(rowNamed(win.contentItem, "Plugin"), null)
                fromAdd.clicked(); wait(50)
                compare(win.sheet, "newPlugin")
                compare(win.np.step, "connect")
                compare(find("npKind"), null)
                compare(rowNamed(win.contentItem, "Kind"), null)
                verify(find("npRole_catalogue").checked)
                verify(find("npRole_stream").checked)
                verify(!find("npRole_scrobbler").checked)
                compare(find("npAuth").value, "none")
                find("npRole_catalogue").toggled(false); find("npRole_stream").toggled(false); wait(20)
                find("npNext").clicked(); wait(20)
                let roleRow = find("npRole_scrobbler")
                while (roleRow && roleRow.name !== "Scrobble") roleRow = roleRow.parent
                compare(roleRow.error, "Pick a role.")
                find("npRole_catalogue").toggled(true); find("npRole_stream").toggled(true); wait(20)
                compare(roleRow.error, "")
                compare(win.np.step, "connect")
                let nameRow = find("npName")
                while (nameRow && nameRow.name !== "Name") nameRow = nameRow.parent
                compare(nameRow.error, "Enter a name.")
                find("npName").edited("Song Service"); wait(20)
                compare(find("npId"), null)
                verify(!shownRowNamed(win.contentItem, "ID"))
                find("npHosts").edited("api.example.com"); wait(20)
                find("npNext").clicked(); wait(20)
                compare(win.np.step, "search")
                find("npNext").clicked(); wait(20)
                compare(win.np.step, "search")
                compare(find("npUrl_search.request").parent.parent.error, "Enter an address.")
                find("npUrl_search.request").edited("https://api.example.com/search?q={query}"); wait(20)
                win.npSet("search.rows", { each: "results[]", id: "id", title: "name" }); wait(20)
                find("npNext").clicked(); wait(20)
                compare(win.np.step, "stream")
                find("npStreamUrl").edited("https://api.example.com/play/{id}"); wait(20)
                find("npNext").clicked(); wait(20)
                compare(win.np.step, "save")
                compare(rowNamed(win.contentItem, "Roles").visible, true)
                compare(find("npFolder").desc, "/home/a/melo-plugins")
                compare(find("npSummary_ID"), null)
                compare(find("npNext").label, "Create")
                find("npNext").clicked(); wait(50)
                compare(calls.find((c) => c[0] === "plugins/newPlugin")[1],
                        { options: { name: "Song Service", roles: ["catalogue", "stream"], ui: "none",
                                     network: "api.example.com", server: "no", login: "none",
                                     definitionText: JSON.stringify({ format: 1, search: { request: { url: "https://api.example.com/search", query: { q: "{query}" } },
                                                                        rows: { each: "results[]", id: "id", title: "name" } },
                                                   stream: { url: "https://api.example.com/play/{id}" } }) },
                          parent: "/home/a/melo-plugins" })
                compare(Settings.uiGet("developerMode", undefined), undefined)
                compare(win.np.step, "done")
                compare(win.np.id, "song-service")
                compare(find("npSummary_ID").text, "song-service")
                compare(find("npMade").desc, "/home/a/melo-plugins/song-service")
                verify(find("npOpenFolder").visible)
                verify(find("npReload").visible)
                compare(calls.filter((c) => c[0] === "enabled"), [["enabled", "song-service", true]])
                compare(calls.filter((c) => c[0] === "plugins/setSetting"), [])
                compare(calls.filter((c) => c[0] === "grants"), [])
                compare(find("npMadeAs_source").desc, "On")
                compare(find("npMadeAs_scrobbler"), null)
                compare(find("npAddSource"), null)
                find("npReload").clicked()
                compare(calls[calls.length - 1], ["plugins/reload", { id: "song-service" }])
                calls.length = 0
                win.newPlugin(""); wait(50)
                find("npRole_scrobbler").toggled(true); wait(20)
                win.npEdit({ name: "Song Service", network: "server", address: "https://music.example.com", auth: "password",
                             trial: { user: "anna", password: "pw-secret" }, folder: "/home/a/melo-plugins/song-service" }); wait(20)
                win.createPlugin(); wait(50)
                const sent = JSON.stringify(calls.find((c) => c[0] === "plugins/newPlugin")[1])
                verify(sent.indexOf("pw-secret") < 0 && sent.indexOf("anna") < 0)
                compare(calls.filter((c) => c[0] === "plugins/setSetting").map((c) => [c[1].key, c[1].value]),
                        [["server", "https://music.example.com"], ["user", "anna"], ["password", "pw-secret"]])
                compare(calls.filter((c) => c[0] === "grants"), [["grants", "song-service", { scrobbling: true, source: true }]])
                compare(calls.filter((c) => c[0] === "enabled"), [["enabled", "song-service", true]])
                verify(calls.findIndex((c) => c[0] === "enabled") < calls.findIndex((c) => c[0] === "plugins/setSetting"))
                win.cancelSheet(); wait(20)
                win.tab = "plugins"; wait(50)
                verify(find("pluginNew").visible)
                find("pluginNew").clicked(); wait(50)
                compare(win.sheet, "newPlugin")
                find("npCancel").clicked(); wait(20)
                compare(win.sheet, "")
                compare(win.np, null)
            } finally { win.hide(); g.sidecar = was; win.closeWizard(); win.cancelSheet(); win.pluginList = []
                        setUi("developerMode", undefined); win.tab = "general" }
        }

        function test_z_new_plugin_notes() {
            const g = Function("return this")()
            const was = g.sidecar
            g.sidecar = { setPluginGrants: () => {}, setPluginEnabled: () => {}, rescanPlugins: () => {},
                          rpc: (m, a, cb) => cb({ ok: true, result: { dir: "/home/a/melo-plugins", values: {}, files: [], plugins: [] } }) }
            const rowOf = (name) => { let r = find(name); while (r && r.note === undefined) r = r.parent; return r }
            const noteOf = (row) => findIn(row, "rowNote")
            try {
                win.pluginList = []
                win.tab = "plugins"; wait(50)
                win.show(); waitForRendering(win.contentItem)
                win.newPlugin(""); wait(50)
                win.npEdit({ step: "connect", network: "server" }); wait(20)
                const addr = rowOf("npAddress")
                compare(addr.name, "Default address")
                verify(!noteOf(addr).parent.visible)
                for (const url of ["https://music.example.com", "http://127.0.0.1:4533", "http://192.168.1.20:4533"]) {
                    find("npAddress").edited(url); wait(20)
                    compare(addr.note, "")
                    verify(!noteOf(addr).parent.visible)
                }
                win.npEdit({ auth: "none" }); wait(20)
                const head = find("npTestSignIn")
                verify(head.visible)
                compare(head.title, "Test sign-in")
                const server = find("npTestServerRow")
                compare(server.name, "Test server")
                compare(server.note, "")
                verify(server.y > head.y)
                win.npEdit({ auth: "password" }); wait(20)
                compare(rowOf("npTrial_user").note, "")
                compare(rowOf("npTrial_password").note, "")
                verify(rowOf("npTrial_user").y > server.y)
                verify(find("npTestServer").visible)
                compare(find("npTestServer").label, "Default address")
                verify(!find("npTrial_server").visible)
                find("npTestServer").rows()[1].act(); wait(20)
                verify(win.np.testOther)
                verify(find("npTrial_server").visible)
                find("npTrial_server").edited("http://other:4533"); wait(20)
                compare(NP.trySettings(win.np).server, "http://other:4533")
                win.npEdit({ address: "", testOther: false }); wait(20)
                verify(!find("npTestServer").visible)
                verify(find("npTrial_server").visible)
                win.npEdit({ network: "hosts", hosts: "api.example.com", auth: "key" }); wait(20)
                verify(head.visible)
                compare(rowOf("npTrial_apiKey").note, "")
                win.npEdit({ auth: "none" }); wait(20)
                verify(!head.visible)
            } finally { win.hide(); g.sidecar = was; win.cancelSheet(); win.pluginList = []; win.tab = "general" }
        }

        function test_z_new_plugin_probe() {
            const g = Function("return this")()
            const was = g.sidecar
            const probes = []
            const answer = { status: 401, scheme: "Basic", signIn: "password", api: "/openapi.json", gets: 3,
                             search: [{ label: "/rest/search3", url: "{server}/rest/search3?query={query}" }],
                             stream: [{ label: "/rest/stream/{id}", url: "{server}/rest/stream/{id}" }] }
            g.sidecar = { setPluginGrants: () => {}, setPluginEnabled: () => {}, rescanPlugins: () => {},
                          rpc: (m, a, cb) => {
                              if (m === "plugins/probe") { probes.push(a); return cb({ ok: true, result: answer }) }
                              cb({ ok: true, result: { dir: "/home/a/melo-plugins", values: {}, files: [], plugins: [] } })
                          } }
            try {
                win.pluginList = []
                win.tab = "plugins"; wait(50)
                win.show(); waitForRendering(win.contentItem)
                win.newPlugin(""); wait(50)
                win.npEdit({ step: "connect", name: "Navi", network: "server", auth: "none" }); wait(20)
                find("npAddress").edited("http://127.0.0.1:47489"); wait(20)
                tryVerify(() => probes.length === 1, 3000)
                compare(probes[0].address, "http://127.0.0.1:47489")
                compare(win.np.auth, "none")
                compare(find("npSignInAsked").name, "Sign-in asked")
                win.npReset(); win.np = NP.edit(NP.start("", ""), { step: "connect", name: "Navi", network: "server" }); wait(20)
                verify(!win.np.authPicked)
                find("npAddress").edited("http://127.0.0.1:4533"); wait(20)
                tryVerify(() => probes.length === 2, 3000)
                compare(win.np.auth, "password")
                verify(find("npSignInAsked").visible)
                compare(find("npSignInAskedValue").text, "User and password")
                win.npEdit({ step: "search" }); wait(20)
                const row = find("npFound_search.request")
                verify(row.visible)
                compare(row.name, "Found on server")
                const pick = find("npFound_search.request_pick")
                compare(pick.label, "Other")
                compare(pick.rows().map((r) => r.label), ["Other", "/rest/search3"])
                compare(find("npUrl_search.request").width, Theme.sp(360))
                pick.rows()[1].act(); wait(20)
                compare(find("npUrl_search.request").text, "{server}/rest/search3?query={query}")
                compare(pick.label, "/rest/search3")
                find("npUrl_search.request").edited("{server}/rest/search3?query={query}&songCount=5"); wait(20)
                compare(pick.label, "Other")
                win.npEdit({ step: "stream" }); wait(20)
                find("npFound_stream.url_pick").rows()[1].act(); wait(20)
                compare(win.np.stream.url, "{server}/rest/stream/{id}")
                compare(find("npFound_stream.url_pick").label, "/rest/stream/{id}")
                win.npProbe = { address: "http://127.0.0.1:4533", busy: false, r: { status: 200, search: [], stream: [] } }
                win.npEdit({ step: "connect" }); wait(20)
                verify(!find("npSignInAsked").visible)
                win.npEdit({ step: "search" }); wait(20)
                verify(!find("npFound_search.request").visible)
            } finally { win.hide(); g.sidecar = was; win.cancelSheet(); win.pluginList = []; win.tab = "general" }
        }

        function test_z_new_plugin_browser_signin() {
            const g = Function("return this")()
            const was = g.sidecar
            const opened = [], asked = []
            g.sidecar = { setPluginGrants: () => {}, setPluginEnabled: () => {}, rescanPlugins: () => {},
                          rpc: (m, a, cb) => {
                              if (m === "plugins/browserNames") { asked.push(a.site)
                                  return cb({ ok: true, result: { browser: "firefox", names: [{ name: "session", kind: "cookie" }, { name: "access_token", kind: "storage" }] } }) }
                              cb({ ok: true, result: { dir: "/home/a/melo-plugins", values: {}, files: [], plugins: [] } })
                          } }
            const open = win.npOpenUrl
            try {
                win.npOpenUrl = (u) => opened.push(u)
                win.pluginList = []
                win.tab = "plugins"; wait(50)
                win.show(); waitForRendering(win.contentItem)
                win.newPlugin(""); wait(50)
                win.npEdit({ step: "connect", name: "Web", network: "hosts", hosts: "api.music.example.com" }); wait(20)
                verify(find("npAuth").rows().some((r) => r.label === "From your browser"))
                win.npEdit({ auth: "browser" }); wait(20)
                compare(find("npBrowserSite").label, "example.com")
                find("npOpenSite").clicked(); wait(20)
                compare(opened, ["https://example.com/"])
                compare(find("npSignedIn").label, "Signed in")
                find("npSignedIn").clicked(); wait(20)
                compare(asked, ["example.com"])
                const row = find("npBrowserName_storage_access_token")
                verify(row !== null && row.visible)
                compare(row.name, "access_token")
                verify(win.npNames.r.names.every((n) => Object.keys(n).sort().join() === "kind,name"))
                find("npBrowserNameHit_storage_access_token").clicked(null); wait(20)
                compare([win.np.browserKey, win.np.browserKind], ["access_token", "storage"])
                compare(NP.definition(win.np).auth, { type: "browser", site: "example.com", key: "access_token", kind: "storage", send: { type: "cookie" } })
                win.npNames = { busy: false, r: { browser: "firefox", allow: "firefox" } }; wait(20)
                compare(find("npBrowserRow").error, "Reading Firefox is off.")
                compare(find("npSignedIn").label, "Allow")
            } finally { win.npOpenUrl = open; win.hide(); g.sidecar = was; win.cancelSheet(); win.pluginList = []; win.tab = "general" }
        }

        function test_z_new_plugin_timeout() {
            const g = Function("return this")()
            const was = g.sidecar
            let answer = null, tries = 0, waits = []
            g.sidecar = { setPluginGrants: () => {}, setPluginEnabled: () => {}, rescanPlugins: () => {},
                          rpc: (m, a, cb, ms) => {
                              if (m === "plugins/try") { tries++; waits.push(ms); cb({ ok: true, result: answer }) }
                              else cb({ ok: true, result: { dir: "/home/a/melo-plugins" } }) } }
            try {
                win.pluginList = []
                win.tab = "plugins"; wait(50)
                win.show(); waitForRendering(win.contentItem)
                win.newPlugin(""); wait(50)
                win.npEdit({ step: "search", name: "Radio", hosts: "de1.api.radio-browser.info" }); wait(20)
                win.npSet("search.request", { url: "https://de1.api.radio-browser.info/json/stations/byname/{query}" })
                win.npSet("search", { testQuery: "jazz" }); wait(20)
                const row = find("npTimeout_search"), box = find("npTimeoutBox_search")
                verify(!row.visible)
                mouseClick(find("npMore_search.request")); wait(20)
                verify(row.visible)
                compare([row.name, box.text, row.error], ["Timeout", "10", ""])
                answer = { status: 200, ms: 3200, took: 3300, rows: [] }
                win.npRun("search"); wait(20)
                compare([box.text, find("npTry_search").error], ["20", ""])
                answer = { status: 200, ms: 8100, took: 8200, rows: [] }
                win.npRun("search"); wait(20)
                compare(waits, [90000, 90000])
                compare([box.text, find("npTry_search").error], ["25", ""])
                verify(!findIn(find("npTry_search"), "npRaise_search").visible)
                box.committed("5"); wait(20)
                compare(win.np.timeouts.search, 5000)
                compare(find("npTry_search").error, "No answer within 5 s.")
                const raise = findIn(find("npTry_search"), "npRaise_search")
                verify(raise.visible)
                compare(raise.label, "Raise to 25 s")
                raise.clicked(); wait(20)
                compare([tries, win.np.timeouts.search, box.text, find("npTry_search").error], [3, 25000, "25", ""])
                box.committed("90"); wait(20)
                compare(row.error, "Enter seconds from 1 to 60.")
                find("npNext").clicked(); wait(20)
                compare(win.np.step, "search")
                box.committed(""); wait(20)
                answer = { error: "No answer within 60 s.", late: 60000 }
                win.npRun("search"); wait(20)
                compare([box.text, find("npTry_search").error], ["10", "No answer within 60 s."])
                verify(!findIn(find("npTry_search"), "npRaise_search").visible)
            } finally { win.hide(); g.sidecar = was; win.cancelSheet(); win.pluginList = []; win.tab = "general" }
        }
        function test_z_new_plugin_stream_try() {
            const g = Function("return this")()
            const was = g.sidecar
            let answer = null
            g.sidecar = { setPluginGrants: () => {}, setPluginEnabled: () => {}, rescanPlugins: () => {},
                          rpc: (m, a, cb) => cb(m === "plugins/try" ? { ok: true, result: answer } : { ok: true, result: { dir: "/home/a/melo-plugins" } }) }
            try {
                win.pluginList = []
                win.tab = "plugins"; wait(50)
                win.show(); waitForRendering(win.contentItem)
                win.newPlugin(""); wait(50)
                win.npEdit({ step: "stream", name: "Song Service", hosts: "api.example.com" }); wait(20)
                win.npSet("stream", { url: "https://api.example.com/play/{id}", testId: "a1" }); wait(20)
                answer = { stream: { url: "https://api.example.com/play/a1", duration: 40 },
                           probe: { status: 206, type: "audio/mpeg", bytes: 3400000 } }
                win.npRun("stream"); wait(20)
                compare(find("npTry_stream").name, "206 · audio/mpeg · 3.2 MB · 0:40")
                compare(find("npTry_stream").error, "")
                verify(findIn(find("npTry_stream"), "npPlay").visible)
                answer = { stream: { url: "https://api.example.com/search?q=light" }, probe: { status: 200, type: "application/json" },
                           error: "The answer is JSON, not audio. Server: Song not found" }
                win.npRun("stream"); wait(20)
                compare(find("npTry_stream").name, "200 · application/json")
                compare(find("npTry_stream").error, "The answer is JSON, not audio. Server: Song not found")
                verify(!findIn(find("npTry_stream"), "npPlay").visible)
                win.npPlayFailed("dropped", "")
                compare(find("npTry_stream").error, "The connection to Song Service dropped. Try again.")
            } finally { win.hide(); g.sidecar = was; win.cancelSheet(); win.pluginList = []; win.tab = "general" }
        }

        function test_z_new_plugin_stream_play_stop() {
            const g = Function("return this")()
            const was = g.sidecar, wasPlayer = g.Player
            g.sidecar = { setPluginGrants: () => {}, setPluginEnabled: () => {}, rescanPlugins: () => {},
                          rpc: (m, a, cb) => cb(m === "plugins/try" ? { ok: true, result: { stream: { url: "https://api.example.com/play/a1", duration: 40 },
                                                                                             probe: { status: 206, type: "audio/mpeg", bytes: 3400000 } } }
                                                                    : { ok: true, result: { dir: "/home/a/melo-plugins" } }) }
            g.Player = tryPlayer
            tryPlayer.log = []; tryPlayer.auditioning = false
            const open = () => {
                win.npEdit({ step: "stream", name: "Song Service", hosts: "api.example.com" }); wait(20)
                win.npSet("stream", { url: "https://api.example.com/play/{id}", testId: "a1" }); wait(20)
                win.npRun("stream"); wait(20)
                return findIn(find("npTry_stream"), "npPlay")
            }
            try {
                win.pluginList = []
                win.tab = "plugins"; wait(50)
                win.show(); waitForRendering(win.contentItem)
                win.newPlugin(""); wait(50)
                let play = open()
                verify(play.visible)
                compare(play.label, "Play")
                play.clicked(); wait(20)
                compare(tryPlayer.log, [["audition", "a1", NP.TRY_SOURCE, 0]])
                compare(play.label, "Stop")
                play.clicked(); wait(20)
                compare(tryPlayer.log.slice(1), [["end"]])
                compare(play.label, "Play")
                play.clicked(); wait(20)
                win.npEdit({ step: "search" }); wait(20)
                compare(tryPlayer.log.slice(2), [["audition", "a1", NP.TRY_SOURCE, 0], ["end"]])
                play = open()
                play.clicked(); wait(20)
                compare(play.label, "Stop")
                win.cancelSheet(); wait(20)
                compare(tryPlayer.log.slice(4), [["audition", "a1", NP.TRY_SOURCE, 0], ["end"]])
                verify(!tryPlayer.auditioning)
            } finally { win.hide(); g.sidecar = was; g.Player = wasPlayer; win.cancelSheet(); win.pluginList = []; win.tab = "general" }
        }

        function test_z_new_plugin_request_step() {
            const g = Function("return this")()
            const was = g.sidecar
            const tries = []
            const node = (k, x, p) => {
                if (Array.isArray(x)) return { k: k, t: "list", p: p, n: x.length, c: x.slice(0, 3).map((y, i) => node(String(i), y, p + "[" + i + "]")) }
                if (x !== null && typeof x === "object") return { k: k, t: "object", p: p, c: Object.keys(x).map((key) => node(key, x[key], p ? p + "." + key : key)) }
                return { k: k, t: typeof x === "string" ? "string" : "number", v: String(x), p: p }
            }
            const song = { id: "74H4O2R1kMmKDjCQuDwOnm", title: "Quiet Room", album: "東京の夜", artist: "テスト楽団", duration: 40,
                           coverArt: "mf-74H4O2R1kMmKDjCQuDwOnm", artists: [{ id: "7rp", name: "テスト楽団" }] }
            const answer = node("", { "subsonic-response": { status: "ok", searchResult3: { song: [song] } } }, "")
            g.sidecar = { setPluginGrants: () => {}, setPluginEnabled: () => {}, rescanPlugins: () => {},
                          rpc: (m, a, cb) => {
                              if (m !== "plugins/try") return cb({ ok: true, result: { dir: "/home/a/melo-plugins", values: {}, files: [], plugins: [] } })
                              tries.push(a)
                              const req = JSON.parse(a.options.definitionText).search.request
                              if (/\/xml$/.test(req.url) && req.answer !== "xml") return cb({ ok: true, result: { status: 200, error: "The answer is XML.", answerIs: "xml" } })
                              cb({ ok: true, result: { status: 200, kind: "json", tree: answer,
                                                       rows: a.ask.reread ? [{ id: song.id, title: song.title }] : undefined,
                                                       shown: a.ask.reread ? [{ row: { title: song.title, artists: [song.artist] }, dropped: [] }] : undefined } })
                          } }
            try {
                win.pluginList = []
                win.tab = "plugins"; wait(50)
                win.show(); waitForRendering(win.contentItem)
                win.newPlugin(""); wait(50)
                win.npEdit({ step: "search", network: "server", address: "http://127.0.0.1:47489" }); wait(20)
                const box = find("npUrl_search.request")
                compare(box.placeholder, "Address")
                compare(find("npAdd_query_search.request"), null)
                verify(find("npMore_search.request").visible)
                verify(!find("npMethod_search.request").visible)
                verify(!find("npHeaders_search.request").visible)
                compare(find("npTestQuery").text, "")
                box.edited("http://127.0.0.1:47489/rest/search3.view?query=quiet&u=melo&p=melo&v=1.16.1&c=melo&f=json&songCount=5"); wait(20)
                compare(win.np.auth, "subsonic")
                compare(box.text, "{server}/rest/search3.view?query={query}&songCount=5")
                compare(find("npTestQuery").text, "quiet")
                compare(tries.length, 0)
                tryVerify(() => tries.length >= 2, 3000)
                compare(tries[0].settings.user, "melo")
                compare(JSON.parse(tries[0].options.definitionText).auth.type, "subsonic")
                tryCompare(win.np.search.rows, "each", "subsonic-response.searchResult3.song[]")
                compare([win.np.search.rows.id, win.np.search.rows.title, win.np.search.rows.artists, win.np.search.rows.album, win.np.search.rows.duration],
                        ["id", "title", "artists[].name | artist", "album", "duration"])
                verify(tries[1].ask.reread)
                tryVerify(() => find("npShown") !== null, 2000)
                const titleBox = find("npPath_search_title")
                verify(titleBox.visible)
                compare(titleBox.text, "title")
                verify(find("npOffer_search_title").visible)
                const fieldOf = (name) => { let f = find(name); while (f && f.shows === undefined) f = f.parent; return f }
                const pic = find("npPath_search_thumbnail")
                pic.textInput.forceActiveFocus()
                pic.edited("coverArt"); wait(20)
                compare(win.np.search.rows.thumbnail, "coverArt")
                compare(fieldOf("npPath_search_thumbnail").shows, song.coverArt)
                pic.edited("cover"); wait(20)
                fieldOf("npPath_search_thumbnail").offer(); wait(20)
                verify(win.dropMenu.visible)
                compare(win.dropMenu.actions.map((a) => a.label), ["coverArt"])
                win.dropMenu.actions[0].act(); win.dropMenu.close(); wait(20)
                compare(win.np.search.rows.thumbnail, "coverArt")
                pic.edited("{server}/rest/getCoverArt.view?id={row.coverArt}"); wait(20)
                compare(win.np.search.rows.thumbnail, "{server}/rest/getCoverArt.view?id={row.coverArt}")
                compare(fieldOf("npPath_search_thumbnail").shows, "{server}/rest/getCoverArt.view?id=" + song.coverArt)
                pic.edited("{server}/rest/getCoverArt.view?id={row.nope}"); wait(20)
                compare(fieldOf("npPath_search_thumbnail").error, "Not in the answer.")
                pic.edited(""); wait(20)
                titleBox.textInput.forceActiveFocus(); wait(20)
                const before = tries.length
                find("npTestQuery").entered("quiet"); wait(20)
                compare(win.np.step, "search")
                verify(tries.length > before)
                verify(!win.npShowAll.search)
                box.edited("{server}/rest/xml"); wait(20)
                tryVerify(() => win.npTry.search && win.npTry.search.r && win.npTry.search.r.answerIs === "xml", 3000)
                compare(find("npTry_search").error, "The answer is XML.")
                const use = find("npUseKind_search")
                verify(use.visible)
                compare(use.label, "Use XML")
                use.clicked(); wait(20)
                compare(win.np.search.request.answer, "xml")
                tryVerify(() => win.npTry.search && !win.npTry.search.busy && !win.npTry.search.r.error, 2000)
                win.npTry = ({}); win.npEdit({ step: "stream" }); win.npSet("stream", { testId: "", url: "{server}/rest/stream.view?id={id}" }); wait(20)
                let sent0 = tries.length
                win.npRun("stream"); wait(20)
                compare(tries.length, sent0)
                compare(find("npTry_stream").error, "Search found no songs; enter a Test ID.")
                win.npEdit({ step: "search" }); wait(20)
                win.npEdit({ trial: {} }); wait(20)
                const sent = tries.length
                win.npRun("search"); wait(20)
                compare(tries.length, sent)
                compare(find("npTry_search").error, "No test user set.")
                find("npSignIn_search").clicked(); wait(20)
                compare(win.np.step, "connect")
            } finally { win.hide(); g.sidecar = was; win.cancelSheet(); win.pluginList = []; win.tab = "general" }
        }

        function test_z_discord_rows_follow_the_switch_and_flip() {
            win.tab = "general"; wait(50)
            const keys = ["settings.discordRichPresence", "settings.linkButton", "settings.whilePaused", "settings.discordAppID"]
            try {
                compare(scopes(keys), ["settings.discordRichPresence"])
                setPlay("discordStatus", true); wait(20)
                compare(scopes(keys), keys)
                compare(rowFor(find("discordLinkButton"), "linkButton").name, "Link button")
                compare(rowFor(find("discordWhilePaused"), "whilePaused").name, "While paused")
                compare(rowFor(find("discordAppId"), "discordAppID").name, "Discord app ID")

                const sw = find("discordLinkButton")
                compare(sw.checked, true)
                sw.toggled(false)
                compare(Settings.uiGet("discordLinkButton", true), false)
                compare(sw.checked, false)

                const sel = find("discordWhilePaused")
                compare(sel.rows().map((r) => r.label), ["Show", "Hide"])
                compare(sel.label, "Hide")
                sel.rows()[0].act()
                compare(Settings.uiGet("discordWhilePaused"), "show")
                compare(sel.label, "Show")
                sel.rows()[1].act()
                compare(Settings.uiGet("discordWhilePaused"), "hide")
                compare(sel.label, "Hide")

                const inp = find("discordAppId")
                compare(inp.text, "")
                compare(inp.placeholder, "Default")
                inp.committed(" 12345678901234567 ")
                compare(Settings.uiGet("discordAppId", ""), "12345678901234567")
                wait(20)
                compare(find("discordAppId").text, "12345678901234567")
                compare(rowFor(find("discordAppId"), "discordAppID").error, "")
                inp.committed("abc")
                wait(20)
                verify(rowFor(find("discordAppId"), "discordAppID").error.length > 0)
                inp.committed("")
                wait(20)
                compare(rowFor(find("discordAppId"), "discordAppID").error, "")

                inp.committed("12345678901234567")
                win.sidecarNote("discord/state", { refused: "12345678901234567" })
                wait(20)
                compare(rowFor(find("discordAppId"), "discordAppID").error, "Discord didn't accept that app ID.")
                inp.committed("76543210987654321")
                wait(20)
                compare(rowFor(find("discordAppId"), "discordAppID").error, "")
                win.sidecarNote("discord/state", { refused: "" })
                inp.committed("")

                setPlay("discordStatus", false); wait(20)
                compare(scopes(keys), ["settings.discordRichPresence"])
            } finally {
                setPlay("discordStatus", undefined)
                for (const k of ["discordLinkButton", "discordWhilePaused", "discordAppId"]) setUi(k, undefined)
            }
        }

        function test_l_a_window_built_late_has_the_plugins() {
            const g = Function("return this")()
            const was = g.sidecar
            g.sidecar = { plugins: plugins(), rescanPlugins: () => {} }
            let late = null
            try {
                const c = Qt.createComponent("../../src/qml/components/SettingsWindow.qml")
                late = c.createObject(null, { width: 900, height: 700 })
                verify(late !== null)
                compare(late.tab, "general")
                late.tab = "sources"
                late.show(); waitForRendering(late.contentItem)
                const chips = findIn(late.contentItem, "playOrder")
                compare(chips.ids, ["downloaded", "youtube", "soundcloud", "bandcamp", "radio"])
                for (const list of ["suggestions", "stations"]) {
                    const sel = findIn(late.contentItem, "sources:" + list)
                    verify(sel !== null && sel.parent.visible, list)
                    compare(sel.names, ["YouTube Music", "SoundCloud"])
                }
            } finally { if (late) { late.hide(); late.destroy() } g.sidecar = was }
        }

        function test_f_scrobbling_switch_flips_the_grant() {
            const g = Function("return this")()
            const was = g.sidecar, calls = []
            g.sidecar = { setPluginGrants: (id, patch) => calls.push(id + " " + JSON.stringify(patch)),
                          setPluginEnabled: (id, on) => calls.push(id + " on " + on),
                          rpc: (m, a, cb) => cb({ ok: true, result: { values: {}, files: [] } }) }
            try {
                const lb = (granted) => Object.assign(plugin("listenbrainz", "ListenBrainz", "running", granted, ["scrobbler"]),
                    { settings: [{ key: "token", label: "User token", type: "text" }] })
                win.pluginList = [lb(true)]
                win.tab = "plugins"; wait(50)
                const sw0 = find("pluginScrobbling_listenbrainz"), row0 = rowNamed(win.contentItem, "Scrobbling")
                verify(sw0 === null || !sw0.visible)
                verify(row0 === null || !row0.visible)
                const gear = find("pluginSettings_listenbrainz")
                verify(gear !== null)
                verify(gear.visible)
                gear.clicked(); wait(50)
                compare(win.pluginSettingsFor, "listenbrainz")
                const sw = find("pluginScrobbling_listenbrainz")
                verify(sw !== null)
                verify(sw.visible)
                verify(rowNamed(win.contentItem, "User token") !== null)
                const row = rowNamed(win.contentItem, "Scrobbling")
                verify(row !== null && row.visible)
                compare(row.desc, "")
                compare(sw.checked, true)
                sw.toggled(false)
                compare(sw.checked, false)
                compare(calls, [])
                find("pageOk").clicked(); wait(20)
                compare(calls, ['listenbrainz {"scrobbling":false}'])
                compare(win.pluginSettingsFor, "")
                win.pluginList = [lb(false)]; wait(20)
                find("pluginSettings_listenbrainz").clicked(); wait(50)
                compare(find("pluginScrobbling_listenbrainz").checked, false)
                find("pluginScrobbling_listenbrainz").toggled(true)
                find("pageOk").clicked(); wait(20)
                compare(calls[1], 'listenbrainz {"scrobbling":true}')
                win.pluginList = [lb(true)]; wait(20)
                find("pluginSettings_listenbrainz").clicked(); wait(50)
                compare(find("pluginScrobbling_listenbrainz").checked, true)
            } finally { g.sidecar = was; win.pluginSettingsFor = ""; win.pluginList = [] }
        }

        function test_f2_scrobbling_alone_opens_the_page() {
            const g = Function("return this")()
            const was = g.sidecar
            g.sidecar = { setPluginGrants: () => {}, setPluginEnabled: () => {},
                          rpc: (m, a, cb) => cb({ ok: true, result: { values: {}, files: [] } }) }
            try {
                const plain = { id: "plain", name: "Plain", state: "running", enabled: true, capabilities: ["source"],
                                permissions: {}, warnings: [], grants: {}, sources: [],
                                settings: [{ key: "k", label: "K", type: "text" }] }
                const withSettings = (p) => Object.assign(p, { settings: [{ key: "c", label: "C", type: "text" }] })
                win.pluginList = [plugin("listenbrainz", "ListenBrainz", "running", true, ["scrobbler"]),
                                  plugin("soundcloud", "SoundCloud", "running", true, rec),
                                  withSettings(plugin("bandcamp", "Bandcamp", "running", true, rec)), plain]
                win.tab = "plugins"; wait(50)
                verify(find("pluginSettings_listenbrainz").visible)
                verify(find("pluginSettings_soundcloud").visible)
                find("pluginSettings_listenbrainz").clicked(); wait(50)
                verify(find("pluginScrobbling_listenbrainz").visible)
                win.pluginSettingsFor = ""; wait(50)
                for (const id of ["bandcamp", "plain"]) {
                    find("pluginSettings_" + id).clicked(); wait(50)
                    compare(win.pluginSettingsFor, id)
                    const row = rowNamed(win.contentItem, "Scrobbling")
                    verify(row === null || !row.visible, id)
                    win.pluginSettingsFor = ""; wait(50)
                }
            } finally { g.sidecar = was; win.pluginSettingsFor = ""; win.pluginList = [] }
        }

        function test_v_a_secret_row_is_masked() {
            const g = Function("return this")()
            const was = g.sidecar
            g.sidecar = { setPluginGrants: () => {}, setPluginEnabled: () => {},
                          rpc: (m, a, cb) => cb({ ok: true, result: { values: { server: "http://192.168.1.5:4533",
                                                                                 password: "hunter2" }, files: [] } }) }
            try {
                const srv = { id: "srv", name: "Server", state: "running", enabled: true, capabilities: ["source"],
                              permissions: { server: "server" }, warnings: [], grants: {}, sources: [],
                              settings: [{ key: "server", label: "Server", type: "text" },
                                         { key: "password", label: "Password", type: "secret" }] }
                win.pluginList = [srv]
                win.tab = "plugins"; wait(50)
                find("pluginSettings_srv").clicked(); wait(50)
                const pw = find("pluginInput_password"), url = find("pluginInput_server")
                verify(pw !== null && pw.visible)
                compare(pw.echoMode, TextInput.Password)
                compare(pw.text, "", "the value never reaches the box")
                verify(pw.held)
                verify(pw.textInput.displayText.indexOf("hunter2") < 0)
                compare(url.echoMode, TextInput.Normal)
                compare(url.textInput.displayText, "http://192.168.1.5:4533")
                const row = rowNamed(win.contentItem, "Password")
                verify(row !== null && row.visible)
                compare(row.desc, "")
            } finally { g.sidecar = was; win.pluginSettingsFor = ""; win.pluginList = [] }
        }

        function test_v2_a_secret_row_without_a_keyring_says_so() {
            const g = Function("return this")()
            const was = g.sidecar
            let keyring = "none"
            g.sidecar = { setPluginGrants: () => {}, setPluginEnabled: () => {},
                          rpc: (m, a, cb) => cb({ ok: true, result: { values: { password: "pw" }, keyring: keyring, files: [] } }) }
            try {
                win.pluginList = [{ id: "jf", name: "Jellyfin", state: "running", enabled: true, capabilities: ["source"],
                                    permissions: {}, warnings: [], grants: {}, sources: [],
                                    settings: [{ key: "user", label: "User", type: "text" },
                                               { key: "password", label: "Password", type: "secret" }] }]
                win.tab = "plugins"; wait(50)
                find("pluginSettings_jf").clicked(); wait(50)
                compare(rowNamed(win.contentItem, "Password").note,
                        "Kept until melo quits: no keyring took it. Set up a keyring, such as GNOME Keyring or KWallet.")
                compare(rowNamed(win.contentItem, "Password").error, "")
                compare(rowNamed(win.contentItem, "User").note, "")
                keyring = "off"
                win.sidecarNote("plugins/settingsChanged", { id: "jf" })
                compare(rowNamed(win.contentItem, "Password").note, "Kept until melo quits.")
                keyring = "retry"
                win.sidecarNote("plugins/settingsChanged", { id: "jf" })
                compare(rowNamed(win.contentItem, "Password").note,
                        "Not saved yet: the keyring didn't answer. Unlock it, then open this page again.")
                keyring = "ok"
                win.sidecarNote("plugins/settingsChanged", { id: "jf" })
                compare(rowNamed(win.contentItem, "Password").note, "")
            } finally { g.sidecar = was; win.pluginSettingsFor = ""; win.pluginList = [] }
        }

        function test_v3_only_opening_the_page_asks_the_keyring_again() {
            const g = Function("return this")()
            const was = g.sidecar
            const asked = []
            g.sidecar = { setPluginGrants: () => {}, setPluginEnabled: () => {},
                          rpc: (m, a, cb) => { if (m === "plugins/getSettings") asked.push(a.ask === true)
                                               cb({ ok: true, result: { values: {}, keyring: "retry", files: [] } }) } }
            try {
                win.pluginList = [{ id: "jf", name: "Jellyfin", state: "running", enabled: true, capabilities: ["source"],
                                    permissions: {}, warnings: [], grants: {}, sources: [],
                                    settings: [{ key: "password", label: "Password", type: "secret" }] }]
                win.tab = "plugins"; wait(50)
                find("pluginSettings_jf").clicked(); wait(50)
                compare(asked, [true])
                win.sidecarNote("plugins/settingsChanged", { id: "jf" })
                compare(asked, [true, false])
            } finally { g.sidecar = was; win.pluginSettingsFor = ""; win.pluginList = [] }
        }

        function test_w_a_settings_change_refreshes_the_open_page() {
            const g = Function("return this")()
            const was = g.sidecar
            let stored = { server: "http://192.168.1.1" }
            g.sidecar = { setPluginGrants: () => {}, setPluginEnabled: () => {},
                          rpc: (m, a, cb) => cb({ ok: true, result: { values: stored, files: [] } }) }
            try {
                win.pluginList = [{ id: "srv", name: "Server", state: "running", enabled: true, capabilities: ["source"],
                                    permissions: { server: "server" }, warnings: [], grants: {}, sources: [],
                                    settings: [{ key: "server", label: "Server", type: "text" }] }]
                win.tab = "plugins"; wait(50)
                find("pluginSettings_srv").clicked(); wait(50)
                compare(find("pluginInput_server").text, "http://192.168.1.1")
                stored = {}
                win.sidecarNote("plugins/settingsChanged", { id: "other" })
                compare(find("pluginInput_server").text, "http://192.168.1.1")
                win.sidecarNote("plugins/settingsChanged", { id: "srv" })
                compare(find("pluginInput_server").text, "")
            } finally { g.sidecar = was; win.pluginSettingsFor = ""; win.pluginList = [] }
        }

        function test_f3_quality_rows_pick_and_go_back_to_the_plugin() {
            const g = Function("return this")()
            const was = g.sidecar
            g.sidecar = { setPluginGrants: () => {}, setPluginEnabled: () => {},
                          rpc: (m, a, cb) => cb({ ok: true, result: { values: {}, files: [] } }) }
            const stored = () => Settings.uiGet("sourceQuality.soundcloud", null)
            try {
                const events = { id: "plain", name: "Plain", state: "running", enabled: true, capabilities: ["events"],
                                 permissions: {}, warnings: [], grants: {}, sources: [], settings: [{ key: "k", label: "K", type: "text" }] }
                win.pluginList = [plugin("soundcloud", "SoundCloud", "running", true, rec), events,
                                  plugin("lyrics", "Lyrics", "running", true, ["catalogue", "recommender"])]
                win.tab = "plugins"; wait(50)
                find("pluginSettings_soundcloud").clicked(); wait(50)
                const rate = find("sourceSampleRate"), depth = find("sourceBitDepth"), lossless = find("sourceLossless")
                verify(rate.visible && depth.visible && lossless.visible)
                compare(rate.options.map((o) => o.label), ["Auto", "44.1 kHz", "48 kHz", "88.2 kHz", "96 kHz", "176.4 kHz", "192 kHz"])
                compare(depth.options.map((o) => o.label), ["Auto", "16", "24", "32"])
                compare(lossless.options.map((o) => o.label), ["Auto", "On", "Off"])
                for (const sel of [rate, depth, lossless]) compare(sel.label, "Auto")
                verify(rowNamed(win.contentItem, "Sample rate") !== null)
                rate.picked("44100")
                compare(stored(), null)
                wait(20)
                compare(find("sourceSampleRate").label, "44.1 kHz")
                lossless.picked("off")
                wait(20)
                compare(find("sourceLossless").label, "Off")
                find("pageOk").clicked(); wait(20)
                compare(stored(), { sampleRate: 44100, lossless: false })
                find("pluginSettings_soundcloud").clicked(); wait(50)
                compare(find("sourceSampleRate").label, "44.1 kHz")
                compare(find("sourceBitDepth").label, "Auto")
                compare(find("sourceLossless").label, "Off")
                find("sourceSampleRate").picked("")
                wait(20)
                compare(find("sourceSampleRate").label, "Auto")
                find("pageOk").clicked(); wait(20)
                compare(stored(), { lossless: false })
                find("pluginSettings_soundcloud").clicked(); wait(50)
                find("sourceLossless").picked("")
                wait(20)
                compare(find("sourceLossless").label, "Auto")
                find("pageOk").clicked(); wait(20)
                verify(!("sourceQuality.soundcloud" in ui))
                win.pluginSettingsFor = ""; wait(50)
                win.pluginList = [Object.assign(plugin("soundcloud", "SoundCloud", "starting", true, rec), { enabled: true }), events,
                                  plugin("lyrics", "Lyrics", "running", true, ["catalogue", "recommender"])]
                wait(20)
                win.openPluginSettings("soundcloud"); wait(50)
                compare(win.pluginSettingsFor, "soundcloud")
                verify(find("sourceSampleRate") !== null && find("sourceSampleRate").visible)
                for (const id of ["plain", "lyrics"]) {
                    win.pluginSettingsFor = ""; wait(50)
                    find("pluginSettings_" + id).clicked(); wait(50)
                    compare(win.pluginSettingsFor, id)
                    const none = find("sourceSampleRate")
                    verify(none === null || !none.visible, id)
                }
                win.pluginSettingsFor = ""; wait(50)
                win.pluginList = [Object.assign(plugin("soundcloud", "SoundCloud", "running", true, rec), { listsQuality: true })]
                wait(20)
                win.openPluginSettings("soundcloud"); wait(50)
                compare(win.pluginSettingsFor, "soundcloud")
                const listed = find("sourceSampleRate")
                verify(listed === null || !listed.visible)
            } finally { g.sidecar = was; win.pluginSettingsFor = ""; win.pluginList = []; ui = ({}); win.uiGen++ }
        }

        property int refreshes: 0
        function test_f3_instances_name_remove_and_another() {
            const g = Function("return this")()
            const was = g.sidecar, calls = []
            const jf = (id, name, own) => Object.assign(plugin(id, "Jellyfin · " + name, "running", false, ["stream", "catalogue"]),
                { plugin: "jellyfin", pluginName: "Jellyfin", multiInstance: true, instanceName: own || "", kind: "server",
                  version: "0.1.0", author: "melo",
                  permissions: { server: "server" }, settings: [{ key: "server", label: "Server", type: "text" }] })
            const made = Object.assign(jf("jellyfin.new000", "3"), { enabled: false, state: "stopped", sources: [] })
            const shown = (o) => o !== null && o.visible
            g.sidecar = { setPluginEnabled: (id, on) => calls.push(id + " on " + on), rescanPlugins: () => {},
                          setPluginGrants: (id, patch) => calls.push(id + " " + JSON.stringify(patch)),
                          rpc: (m, a, cb) => {
                              calls.push(m + " " + JSON.stringify(a))
                              if (m === "plugins/addInstance") cb({ ok: true, result: { id: made.id, plugins: [made] } })
                              else cb({ ok: true, result: { values: {}, files: [] } }) } }
            try {
                win.pluginList = [Object.assign(jf("jellyfin", "1"), { enabled: false }), jf("jellyfin.k3x9q2", "work", "work")]
                win.tab = "plugins"; wait(50)
                compare(find("pluginSettings_jellyfin.k3x9q2"), null)
                verify(shown(rowNamed(win.contentItem, "Jellyfin  0.1.0")))
                compare(find("pluginOn_jellyfin").checked, true)
                calls.length = 0
                find("pluginOn_jellyfin").toggled(false)
                compare(calls, ["jellyfin on false", "jellyfin.k3x9q2 on false"])
                find("pluginSettings_jellyfin").clicked(); wait(50)
                compare(rowNamed(win.contentItem, "Plugin settings"), null)
                verify(shown(find("pluginExport")))
                verify(shown(find("pluginUninstall")))
                compare(find("pluginVersion").text, "0.1.0")
                verify(shown(find("pluginVersion")))
                verify(!shown(rowNamed(win.contentItem, "Author")))
                verify(!shown(find("instanceName")))
                verify(!shown(find("pluginRemove")))
                verify(!shown(rowNamed(win.contentItem, "Server")))
                win.pluginSettingsFor = ""
                win.tab = "sources"; wait(50)
                win.openSourcePage("jellyfin.k3x9q2"); wait(50)
                verify(!shown(find("pluginExport")))
                verify(!shown(find("pluginUninstall")))
                verify(!shown(find("pluginVersion")))
                verify(!shown(rowNamed(win.contentItem, "Author")))
                verify(!shown(rowNamed(win.contentItem, "Version")))
                verify(shown(rowNamed(win.contentItem, "Server")))
                calls.length = 0
                const name = find("instanceName")
                verify(shown(name))
                compare(name.text, "Jellyfin · work")
                name.edited("Attic")
                verify(calls.every((c) => c.indexOf("renameInstance") < 0), "typing renames nothing")
                find("pageOk").clicked(); wait(20)
                verify(calls.indexOf('plugins/renameInstance {"id":"jellyfin.k3x9q2","name":"Attic"}') >= 0)
                calls.length = 0
                win.openSourcePage("jellyfin.k3x9q2"); wait(50)
                find("instanceName").edited("")
                find("pageOk").clicked(); wait(20)
                verify(calls.indexOf('plugins/renameInstance {"id":"jellyfin.k3x9q2","name":""}') >= 0)
                calls.length = 0
                win.openSourcePage("jellyfin.k3x9q2"); wait(50)
                find("instanceName").edited("Jellyfin · work")
                find("pageOk").clicked(); wait(20)
                verify(calls.every((c) => c.indexOf("renameInstance") < 0))
                win.openSourcePage("jellyfin.k3x9q2"); wait(50)
                const remove = find("pluginRemove")
                verify(shown(remove))
                remove.clicked(); wait(20)
                const ask = find("winPrompt")
                verify(ask.visible)
                ask.accept(); wait(20)
                compare(calls.pop(), 'plugins/removeInstance {"id":"jellyfin.k3x9q2"}')
                win.pluginList = [Object.assign(jf("jellyfin", "1"), { name: "Jellyfin" })]
                win.openSourcePage("jellyfin"); wait(50)
                verify(!shown(find("pluginRemove")))
                compare(find("instanceName").text, "Jellyfin")
                win.pluginSettingsFor = ""
                win.tab = "sources"
                win.addSource(""); wait(50)
                const entry = find("wizAdd_jellyfin")
                verify(entry !== null)
                compare(entry.label, "Add another")
                entry.clicked(); wait(50)
                const at = calls.indexOf('plugins/addInstance {"id":"jellyfin"}')
                verify(at >= 0)
                compare(calls[at + 1], "jellyfin.new000 on true")
                compare(win.wiz.id, "jellyfin.new000")
                compare(win.wiz.step, "connect")
                win.cancelWizard(); wait(20)
                compare(calls.pop(), 'plugins/removeInstance {"id":"jellyfin.new000"}')
                compare(refreshes, 2)
            } finally { g.sidecar = was; win.closeWizard(); win.pluginSettingsFor = ""; win.pluginList = []; win.tab = "general" }
        }

        function test_f4_plugins_page_lists_copies() {
            const g = Function("return this")()
            const was = g.sidecar, calls = []
            const jf = (id, name, own) => Object.assign(plugin(id, "Jellyfin · " + name, "running", false, ["stream", "catalogue"]),
                { plugin: "jellyfin", pluginName: "Jellyfin", multiInstance: true, instanceName: own || "", kind: "server",
                  version: "0.1.0", author: "melo", checks: true,
                  permissions: { server: "server" }, settings: [{ key: "server", label: "Server", type: "text" }] })
            const made = Object.assign(jf("jellyfin.new000", "3"), { enabled: false, state: "stopped", sources: [] })
            const lb = { id: "listenbrainz", name: "ListenBrainz", pluginName: "ListenBrainz", plugin: "listenbrainz",
                         multiInstance: true, kind: "scrobbler", state: "stopped", enabled: false, capabilities: ["source"],
                         sourceRoles: ["scrobbler"], permissions: { server: "server", scrobbling: true }, warnings: [],
                         grants: {}, sources: [], version: "0.2.0", author: "melo", connect: ["service", "token"],
                         settings: [{ key: "service", type: "select", label: "Server", connect: true, options: [] },
                                    { key: "token", type: "secret", label: "User token", connect: true }] }
            const shown = (o) => o !== null && o.visible
            g.sidecar = { setPluginEnabled: (id, on) => calls.push(id + " on " + on), rescanPlugins: () => {},
                          setPluginGrants: (id, patch) => calls.push(id + " " + JSON.stringify(patch)),
                          rpc: (m, a, cb) => {
                              calls.push(m + " " + JSON.stringify(a))
                              if (m === "plugins/addInstance") cb({ ok: true, result: { id: made.id, plugins: [made] } })
                              else cb({ ok: true, result: { values: {}, files: [] } }) } }
            try {
                win.pluginList = [jf("jellyfin", "1"), jf("jellyfin.k3x9q2", "work", "work")]
                win.tab = "plugins"; wait(50)
                win.sourceAccounts = { jellyfin: { ok: true, account: "anna" }, "jellyfin.k3x9q2": { ok: true, account: "bob" } }
                find("pluginSettings_jellyfin").clicked(); wait(50)
                const one = find("pluginCopy_jellyfin"), two = find("pluginCopy_jellyfin.k3x9q2")
                verify(shown(one)); verify(shown(two))
                compare(one.name, "Jellyfin · 1")
                compare(two.name, "Jellyfin · work")
                compare(one.desc, "anna")
                compare(two.desc, "bob")
                const add = find("pluginAddCopy")
                verify(shown(add))
                compare(add.label, "Add source…")
                verify(shown(find("pluginVersion")))
                verify(shown(find("pluginExport")))
                find("pluginCopyPage_jellyfin.k3x9q2").clicked(); wait(50)
                compare(win.tab, "sources")
                compare(win.pluginSettingsFor, "jellyfin.k3x9q2")
                verify(shown(find("instanceName")))
                verify(!shown(find("pluginCopy_jellyfin")))
                win.tab = "plugins"; wait(50)
                win.openPluginSettings("jellyfin"); wait(50)
                calls.length = 0
                find("pluginAddCopy").clicked(); wait(50)
                verify(calls.indexOf('plugins/addInstance {"id":"jellyfin"}') >= 0)
                compare(win.wiz.id, "jellyfin.new000")
                compare(win.wiz.as, "source")
                compare(win.wiz.step, "connect")
                compare(win.sheet, "addSource")
                win.cancelWizard(); wait(20)
                verify(calls.indexOf('plugins/removeInstance {"id":"jellyfin.new000"}') >= 0)
                compare(win.tab, "plugins")
                compare(win.pluginSettingsFor, "jellyfin")
                verify(shown(find("pluginAddCopy")))
                win.pluginSettingsFor = ""
                win.pluginList = [lb]
                wait(20)
                find("pluginSettings_listenbrainz").clicked(); wait(50)
                compare(win.pluginCopies, [])
                verify(!shown(find("pluginCopy_listenbrainz")))
                compare(find("pluginAddCopy").label, "Add scrobbler…")
                verify(shown(find("pluginVersion")))
                calls.length = 0
                find("pluginAddCopy").clicked(); wait(50)
                verify(calls.every((c) => c.indexOf("addInstance") < 0))
                compare(win.wiz.id, "listenbrainz")
                compare(win.wiz.as, "scrobbler")
                compare(win.wiz.step, "connect")
                win.cancelWizard(); wait(20)
                compare(win.pluginSettingsFor, "listenbrainz")
            } finally { g.sidecar = was; win.closeWizard(); win.pluginSettingsFor = ""; win.pluginList = []; win.sourceAccounts = ({})
                        win.tab = "general" }
        }

        function test_g_turning_on_asks_nothing() {
            const g = Function("return this")()
            const was = g.sidecar, calls = []
            g.sidecar = { setPluginGrants: (id, patch) => calls.push(id + " " + JSON.stringify(patch)),
                          setPluginEnabled: (id, on) => calls.push(id + " on " + on) }
            try {
                const ask = find("winPrompt")
                const off = plugin("soundcloud", "SoundCloud", "stopped", false, rec)
                win.enablePlugin(off, true)
                compare(ask.visible, false)
                win.enablePlugin(off, false)
                compare(calls, ["soundcloud on true", "soundcloud on false"])
                compare(win.askScrobbling, undefined)
            } finally { g.sidecar = was }
        }

        function shown(name) {
            let hit = null
            const walk = (it) => { if (it.objectName === name && it.visible) hit = it; for (const c of it.children) if (!hit) walk(c) }
            walk(win.contentItem)
            return hit
        }
        function builtinFolder(o) {
            return Object.assign(plugin("folder", "Music folder", "running", false, ["stream", "catalogue"]),
                { builtin: true, bundled: true, kind: "folder", connect: ["folders"],
                  settings: [{ key: "folders", type: "list", label: "Folders", add: "Add folder…", connect: true,
                               items: [{ key: "path", type: "text", label: "Folder", pick: "folder" }] }] }, o || {})
        }
        function test_g2_a_source_page_stays_on_sources() {
            const g = Function("return this")()
            const was = g.sidecar
            g.sidecar = { rpc: (m, a, cb) => cb({ ok: true, result: { values: {}, files: [] } }), rescanPlugins: () => {},
                          setPluginEnabled: () => {} }
            try {
                win.pluginList = [builtinFolder()]
                win.tab = "sources"; wait(50)
                shown("sourcePage_folder").clicked(); wait(50)
                compare(win.tab, "sources")
                compare(win.pluginSettingsFor, "folder")
                compare(shown("sourcePage_folder"), null)
                compare(shown("pluginBack"), null)
                verify(shown("pageOk") !== null)
                shown("pageCancel").clicked(); wait(50)
                compare(win.tab, "sources")
                compare(win.pluginSettingsFor, "")
                verify(shown("sourcePage_folder") !== null)
            } finally { g.sidecar = was; win.pluginSettingsFor = ""; win.pluginList = []; win.tab = "general" }
        }

        function test_g5_the_gear_centres_on_the_switch() {
            const g = Function("return this")()
            const was = g.sidecar
            g.sidecar = { rpc: (m, a, cb) => cb({ ok: true, result: { values: {}, files: [] } }), rescanPlugins: () => {},
                          setPluginEnabled: () => {} }
            const cy = (it) => it.mapToItem(null, 0, it.height / 2).y
            const glyphOf = (it) => { for (const c of it.children) if (c.objectName === "iconGlyph") return c; return null }
            try {
                win.pluginList = [builtinFolder(), plugin("soundcloud", "SoundCloud", "running", true, rec)]
                for (const ts of [{}, { pushButtons: "link" }, { buttonHeight: 40 }, { buttonHeight: 14, iconButtonSize: 14 }]) {
                    Object.assign(Theme.ts, ts); Theme.tsChanged(); wait(20)
                    for (const [tab, gearName, switchName] of [["sources", "sourcePage_folder", "sourceOn_folder"],
                                                               ["plugins", "pluginSettings_soundcloud", "pluginOn_soundcloud"]]) {
                        win.tab = tab; wait(50)
                        const gear = shown(gearName), sw = shown(switchName)
                        verify(gear !== null && sw !== null, tab)
                        fuzzyCompare(cy(gear), cy(sw), 0.5, tab + " " + JSON.stringify(ts))
                        const gl = glyphOf(gear)
                        verify(gl !== null, tab)
                        compare(gear.name, "settings")
                        verify(gl.size >= Theme.glyph(14), tab + " glyph " + gl.size)
                        compare(gear.framed, ts.pushButtons !== "link")
                    }
                    for (const k in ts) delete Theme.ts[k]
                    Theme.tsChanged(); wait(20)
                }
            } finally { g.sidecar = was; win.pluginList = []; win.tab = "general" }
        }

        function builtin(id, name, kind, settings, o) {
            return Object.assign(plugin(id, name, "stopped", false, ["stream", "catalogue"]),
                { enabled: false, builtin: true, bundled: true, kind: kind, settings: settings,
                  connect: settings.filter((f) => f.connect).map((f) => f.key) }, o || {})
        }
        readonly property var podcastRows: [{ key: "feed", type: "text", label: "Feed", placeholder: "https://example.com/feed.xml", connect: true }]
        readonly property var shareRows: [{ key: "shares", type: "list", label: "Shares", connect: true,
            items: [{ key: "address", type: "text", label: "Address", placeholder: "smb://nas/music" }, { key: "user", type: "text", label: "User" },
                    { key: "password", type: "secret", label: "Password" }] }]
        function dualPlugin(o) {
            return Object.assign(plugin("dual", "Dual", "stopped", false, ["stream", "catalogue", "scrobbler"]),
                { enabled: false, kind: "server", grants: { scrobbling: false } }, o || {})
        }
        function stubSidecar(answers, log) {
            return { setPluginEnabled: (id, on) => log.push(id + " on " + on),
                     setPluginGrants: (id, patch) => log.push(id + " grants " + JSON.stringify(patch)),
                     rescanPlugins: () => {},
                     rpc: (m, a, cb) => { log.push(m + " " + JSON.stringify(a))
                                          const r = answers[m] ? answers[m](a) : { values: {}, files: [] }
                                          cb(r && r.failed ? Object.assign({ ok: false }, r.failed) : { ok: true, result: r }) } }
        }

        function test_g3_scrobbling_is_its_own_group() {
            win.pluginList = [builtinFolder(), plugin("lb", "ListenBrainz", "running", true, ["scrobbler"]), dualPlugin()]
            win.tab = "sources"; wait(50)
            try {
                verify(shown("sourceRow_folder") !== null)
                verify(shown("sourceRow_dual") !== null)
                compare(shown("sourceRow_lb"), null)
                verify(shown("scrobblerRow_lb") !== null)
                verify(shown("scrobblerRow_dual") !== null)
                compare(shown("scrobblerRow_folder"), null)
                verify(shown("addScrobbler") !== null)
            } finally { win.pluginList = []; win.tab = "general" }
        }

        function test_g4_add_source_lists_what_can_be_added() {
            const g = Function("return this")()
            const was = g.sidecar
            g.sidecar = stubSidecar({}, [])
            try {
                win.pluginList = [builtin("radio", "Radio", "station", [], { enabled: true, state: "running" }),
                                  builtin("podcast", "Podcast", "feed", podcastRows), builtin("share", "Network share", "share", shareRows),
                                  builtinFolder({ enabled: true }), plugin("lb", "ListenBrainz", "stopped", false, ["scrobbler"])]
                win.tab = "sources"; wait(50)
                win.addSource(""); wait(50)
                compare(shown("wizAdd_radio"), null)
                compare(shown("wizAdd_lb"), null)
                compare(shown("wizAdd_podcast").label, "Add")
                compare(shown("wizAdd_folder").label, "Add")
                verify(shown("wizInlineInput_podcast_feed") !== null)
                verify(shown("wizInlineInput_share_address") !== null)
                compare(shown("wizInlineInput_share_user"), null)
                verify(shown("wizInlinePick_folder") !== null)
                win.cancelWizard()
                win.addScrobbler(""); wait(50)
                verify(shown("wizAdd_lb") !== null)
                compare(shown("wizAdd_podcast"), null)
            } finally { g.sidecar = was; win.closeWizard(); win.pluginList = []; win.tab = "general" }
        }

        function test_g5_a_feed_is_added_from_its_entry() {
            const g = Function("return this")()
            const was = g.sidecar, log = []
            g.sidecar = stubSidecar({ "plugins/setSetting": (a) => ({ values: { feed: a.value } }),
                                      "plugins/check": () => ({ ok: true, account: "Show · 3 episodes" }) }, log)
            try {
                win.pluginList = [builtin("podcast", "Podcast", "feed", podcastRows)]
                win.tab = "sources"; wait(50)
                win.addSource(""); wait(50)
                shown("wizInlineInput_podcast_feed").committed("https://example.com/show.xml"); wait(50)
                verify(log.indexOf("podcast on true") >= 0)
                verify(log.indexOf('plugins/setSetting {"id":"podcast","key":"feed","value":"https://example.com/show.xml"}') >= 0)
                verify(log.indexOf('plugins/check {"id":"podcast"}') >= 0)
                compare(win.wiz.step, play.playFrom === "order" ? "order" : "try")
            } finally { g.sidecar = was; win.closeWizard(); win.pluginList = []; win.tab = "general" }
        }

        function test_g6_a_folder_is_chosen_and_added() {
            const g = Function("return this")()
            const was = g.sidecar, wasPortal = g.Portal, log = [], asked = []
            let entries = []
            g.Portal = { openFolder: (tag, title) => asked.push(tag + " " + title) }
            g.sidecar = stubSidecar({ "plugins/getSettings": () => ({ values: { folders: [{ key: "a", path: "/m" }] } }),
                                      "plugins/setSetting": (a) => ({ values: { folders: a.value.map((e, i) => Object.assign({ key: "k" + i }, e)) } }),
                                      "plugins/check": () => ({ ok: true, account: "9 songs", entries: entries }) }, log)
            try {
                win.pluginList = [builtinFolder({ enabled: true })]
                win.tab = "sources"; wait(50)
                win.addSource(""); wait(50)
                shown("wizAdd_folder").clicked(); wait(20)
                compare(asked, ["inline:folder Folder"])
                win.inlineSet("folder", "path", "/gone"); entries = [{ key: "k1", error: "No folder at /gone." }]
                win.addInline("folder"); wait(50)
                compare(log.filter((c) => c.indexOf("plugins/setSetting") === 0),
                        ['plugins/setSetting {"id":"folder","key":"folders","value":[{"key":"a","path":"/m"},{"path":"/gone"}]}',
                         'plugins/setSetting {"id":"folder","key":"folders","value":[{"key":"a","path":"/m"}]}'])
                compare(shown("wizEntry_folder").error, "No folder at /gone.")
                compare(shown("wizEntry_folder").desc, "")
                verify(win.wiz !== null)
                entries = []
                win.inlineSet("folder", "path", "/music2")
                win.addInline("folder"); wait(50)
                compare(win.wiz, null)
                compare(win.wizSelected, "folder")
            } finally { g.sidecar = was; g.Portal = wasPortal; win.closeWizard(); win.pluginList = []; win.tab = "general" }
        }

        function test_g6b_a_share_asks_its_sign_in_once_refused() {
            const g = Function("return this")()
            const was = g.sidecar, log = []
            let answer = { ok: false, error: "Wrong user or password." }
            g.sidecar = stubSidecar({ "plugins/setSetting": (a) => ({ values: { shares: a.value.map((e) => Object.assign({ key: "s" }, e)) } }),
                                      "plugins/check": () => answer }, log)
            try {
                win.pluginList = [builtin("share", "Network share", "share", shareRows)]
                win.tab = "sources"; wait(50)
                win.addSource(""); wait(50)
                compare(shown("wizInlineInput_share_password"), null)
                shown("wizInlineInput_share_address").committed("smb://nas/music"); wait(50)
                compare(shown("wizEntry_share").error, "Wrong user or password.")
                shown("wizInlineInput_share_user").text = "anna"; wait(20)
                verify(shown("wizInlineInput_share_password") !== null)
                shown("wizInlineInput_share_password").text = "pw"; wait(20)
                answer = { ok: true, account: "7 songs", entries: [{ key: "s", value: "7 songs" }] }
                shown("wizAdd_share").clicked(); wait(50)
                compare(log.filter((c) => c.indexOf("plugins/setSetting") === 0).pop(),
                        'plugins/setSetting {"id":"share","key":"shares","value":[{"address":"smb://nas/music","user":"anna","password":"pw"}]}')
                verify(win.wiz.step !== "connect")
            } finally { g.sidecar = was; win.closeWizard(); win.pluginList = []; win.tab = "general" }
        }

        function test_g6c_a_one_entry_source_is_one_row() {
            const g = Function("return this")()
            const was = g.sidecar, log = []
            g.sidecar = stubSidecar({ "plugins/setSetting": (a) => ({ values: { shares: a.value.map((e) => Object.assign({ key: "s" }, e)) } }),
                                      "plugins/check": () => ({ ok: false, error: "Wrong user or password." }) }, log)
            try {
                win.pluginList = [builtin("share", "Network share", "share", shareRows), builtinFolder()]
                win.tab = "sources"; wait(50)
                win.addSource(""); wait(50)
                const share = shown("wizEntry_share"), folder = shown("wizEntry_folder")
                compare(share.desc, "")
                compare(folder.desc, "")
                verify(findIn(share, "wizInlineInput_share_address") !== null)
                verify(findIn(share, "wizAdd_share") !== null)
                verify(findIn(folder, "wizInlinePick_folder") !== null)
                verify(findIn(folder, "wizInlineInput_folder_path") !== null)
                for (const label of ["Address", "Folder"]) {
                    const r = rowNamed(win.contentItem, label)
                    verify(!r || !r.visible, label + " is no row of its own")
                }
                compare(shown("wizInlineInput_share_address").placeholder, "smb://nas/music")
                shown("wizInlineInput_share_address").committed("smb://nas/music"); wait(50)
                const user = shown("wizInlineInput_share_user")
                verify(user !== null)
                verify(findIn(share, "wizInlineInput_share_user") === user, "the sign-in sits in the source's row")
                verify(user.mapToItem(share, 0, 0).y > shown("wizInlineInput_share_address").mapToItem(share, 0, 0).y)
            } finally { g.sidecar = was; win.closeWizard(); win.pluginList = []; win.tab = "general" }
        }

        function typeIn(inp, s) {
            inp.textInput.forceActiveFocus()
            for (const ch of s) keyClick(ch)
            verify(inp.focused, "the box keeps focus")
        }
        function enter() { keyClick(Qt.Key_Return) }
        readonly property var serverRows: [
            { key: "server", type: "url", label: "Server", connect: true },
            { key: "user", type: "text", label: "User", connect: true }]
        function test_g8_fields_follow_what_is_typed() {
            const g = Function("return this")()
            const was = g.sidecar, log = []
            let answer = { ok: false, error: "No answer." }
            const wasUi = g.PluginUi
            g.PluginUi = { has: () => false }
            g.sidecar = stubSidecar({ "plugins/newPluginsFolder": () => ({ dir: "/home/a/melo-plugins" }),
                                      "plugins/setSetting": (a) => ({ values: { [a.key]: a.value } }),
                                      "plugins/check": () => answer }, log)
            try {
                win.pluginList = []
                win.tab = "sources"
                win.show(); win.requestActivate(); waitForRendering(win.contentItem)
                win.newPlugin(""); wait(50)
                compare(win.np.step, "connect")
                typeIn(find("npName"), "Song Service")
                compare(find("npId"), null)
                typeIn(find("npHosts"), "api.example.com")
                enter(); wait(20)
                compare(win.npError, "")
                compare(win.np.step, "search")
                win.cancelSheet(); wait(20)
                win.pluginList = [builtin("srv", "Server", "server", serverRows)]
                win.addSource(""); wait(50)
                shown("wizAdd_srv").clicked(); wait(50)
                compare(win.wiz.step, "connect")
                typeIn(shown("wizInput_server"), "https://music.example.com")
                shown("wizNext").clicked(); wait(50)
                const writes = log.filter((c) => c.indexOf("plugins/setSetting") === 0 || c.indexOf("plugins/check") === 0)
                compare(writes.slice(-2), ['plugins/setSetting {"id":"srv","key":"server","value":"https://music.example.com"}',
                                           'plugins/check {"id":"srv"}'])
                log.length = 0
                typeIn(shown("wizInput_user"), "anna")
                enter(); wait(50)
                compare(log.filter((c) => c.indexOf("plugins/setSetting") === 0 || c.indexOf("plugins/check") === 0),
                        ['plugins/setSetting {"id":"srv","key":"user","value":"anna"}', 'plugins/check {"id":"srv"}'])
                win.cancelWizard(); wait(20)
                answer = { ok: false, error: "Wrong user or password." }
                win.pluginList = [builtin("share", "Network share", "share", shareRows)]
                win.addSource(""); wait(50)
                typeIn(shown("wizInlineInput_share_address"), "smb://nas/music")
                enter(); wait(50)
                compare(shown("wizEntry_share").error, "Wrong user or password.")
                typeIn(shown("wizInlineInput_share_user"), "anna")
                typeIn(shown("wizInlineInput_share_password"), "pw")
                answer = { ok: true, account: "7 songs", entries: [{ key: "s", value: "7 songs" }] }
                log.length = 0
                enter(); wait(50)
                compare(log.filter((c) => c.indexOf("plugins/setSetting") === 0).pop(),
                        'plugins/setSetting {"id":"share","key":"shares","value":[{"address":"smb://nas/music","user":"anna","password":"pw"}]}')
                answer = { ok: false, error: "No answer." }
                win.cancelWizard(); wait(20)
                win.pluginList = [builtin("share", "Network share", "share", shareRows, { enabled: true, state: "running" })]
                win.openSourcePage("share"); wait(50)
                shown("listAdd_shares").clicked(); wait(20)
                typeIn(shown("listDraft_address"), "smb://nas/two")
                verify(shown("listAddDraft_shares").enabled, "Add follows the box")
                log.length = 0
                enter(); wait(50)
                compare(log.filter((c) => c.indexOf("plugins/setSetting") === 0),
                        ['plugins/setSetting {"id":"share","key":"shares","value":[{"address":"smb://nas/two"}]}'])
                compare(win.entryDraftOpen, false)
            } finally { win.hide(); g.sidecar = was; g.PluginUi = wasUi; win.cancelSheet(); win.closeWizard(); win.pluginSettingsFor = ""
                        win.pluginList = []; win.tab = "general" }
        }

        function test_g9_a_default_address_fills_connect() {
            const g = Function("return this")()
            const was = g.sidecar, wasUi = g.PluginUi, log = []
            g.PluginUi = { has: () => false }
            g.sidecar = stubSidecar({ "plugins/newPluginsFolder": () => ({ dir: "/home/a/melo-plugins" }),
                                      "plugins/setSetting": (a) => ({ values: { [a.key]: a.value } }),
                                      "plugins/check": () => ({ ok: false, error: "No answer." }) }, log)
            try {
                win.pluginList = []
                win.tab = "sources"; wait(50)
                win.newPlugin(""); wait(50)
                win.npEdit({ step: "connect", name: "Song Service" }); wait(20)
                verify(!shown("npAddress"))
                find("npNetwork").picked("server"); wait(20)
                const box = shown("npAddress")
                verify(box !== null)
                compare(rowNamed(win.contentItem, "Default address").visible, true)
                box.edited("nas:4533"); wait(20)
                find("npNext").clicked(); wait(20)
                compare(rowNamed(win.contentItem, "Default address").error, "nas:4533 is not an http(s) address.")
                box.edited("http://nas:4533"); wait(20)
                win.npEdit({ auth: "none" })
                find("npNext").clicked(); wait(20)
                compare(win.np.step, "search")
                compare(NP.options(win.np).address, "http://nas:4533")
                win.cancelSheet(); wait(20)
                const rows = [{ key: "server", type: "text", label: "Server", connect: true, prefill: "http://nas:4533" },
                              { key: "user", type: "text", label: "User", connect: true }]
                win.pluginList = [builtin("srv", "Server", "server", rows)]
                win.addSource(""); wait(50)
                shown("wizAdd_srv").clicked(); wait(50)
                compare(shown("wizInput_server").text, "http://nas:4533")
                log.length = 0
                shown("wizNext").clicked(); wait(50)
                compare(log.filter((c) => c.indexOf("plugins/setSetting") === 0 || c.indexOf("plugins/check") === 0),
                        ['plugins/setSetting {"id":"srv","key":"server","value":"http://nas:4533"}', 'plugins/check {"id":"srv"}'])
            } finally { win.cancelSheet(); win.closeWizard(); g.sidecar = was; g.PluginUi = wasUi; win.pluginSettingsFor = ""
                        win.pluginList = []; win.tab = "general" }
        }

        function test_g9_b_may_be_local() {
            const g = Function("return this")()
            const was = g.sidecar, wasUi = g.PluginUi
            g.PluginUi = { has: () => false }
            g.sidecar = stubSidecar({ "plugins/newPluginsFolder": () => ({ dir: "/home/a/melo-plugins" }) }, [])
            try {
                win.pluginList = []
                win.tab = "sources"; wait(50)
                win.newPlugin(""); wait(50)
                win.npEdit({ step: "connect" }); wait(20)
                verify(!shown("npMayBeLocal"))
                find("npNetwork").picked("server"); wait(20)
                const tog = shown("npMayBeLocal")
                verify(tog !== null)
                compare(rowNamed(win.contentItem, "May be local").visible, true)
                compare(tog.checked, false)
                tog.toggled(true); wait(20)
                compare(win.np.mayBeLocal, true)
                compare(tog.checked, true)
                compare(NP.options(win.np).local, "yes")
                find("npNetwork").picked("hosts"); wait(20)
                verify(!shown("npMayBeLocal"))
            } finally { win.cancelSheet(); g.sidecar = was; g.PluginUi = wasUi; win.pluginList = []; win.tab = "general" }
        }

        function serverPlugin(o) {
            return Object.assign(plugin("jf", "Jellyfin", "running", false, ["stream", "catalogue"]),
                { enabled: false, kind: "server", permissions: { server: "server" }, connect: ["server", "user", "password"],
                  settings: [{ key: "server", type: "text", label: "Server", connect: true },
                             { key: "user", type: "text", label: "User", connect: true },
                             { key: "password", type: "secret", label: "Password", connect: true }] }, o || {})
        }
        function test_g10_test_step() {
            const g = Function("return this")()
            const was = g.sidecar, wasPlayer = g.Player, log = [], played = []
            let answer = null
            const settings = { "plugins/getSettings": () => ({ values: { server: "http://nas:4533" }, files: [] }),
                               "plugin/search": (a) => answer(a) }
            const rows = (n) => ({ tracks: Array.from({ length: n }, (_, i) => ({ id: "jf:" + i, title: "Song " + i, channel: "Artist",
                                                                                  duration: 200 + i, source: "jf" })) })
            const asked = () => log.filter((l) => l.indexOf("plugin/search") === 0).length
            const shownRows = () => { const out = []
                const walk = (it) => { if (it.objectName === "wizTryRow" && it.visible) out.push(it); for (const c of it.children) walk(c) }
                walk(win.contentItem); return out }
            g.sidecar = stubSidecar(settings, log)
            g.Player = { playTrackData: (t) => played.push(t) }
            try {
                win.show()
                win.pluginList = [serverPlugin()]
                win.tab = "sources"; wait(50)
                win.addSource("jf"); wait(50)
                win.goStep("try"); wait(50)
                const trail = shown("wizTrail")
                compare(trail.current, "try")
                compare(trail.labels[trail.labels.length - 1], "Test")
                verify(trail.labels.indexOf("Connect") >= 0)
                compare(rowNamed(win.contentItem, "Test search").visible, true)
                compare(shown("wizTry").placeholder, "first light")
                verify(shown("wizTry").textInput.focus, "the box takes focus")
                compare(asked(), 0)
                compare(shown("wizTryStatus"), null)

                answer = () => ({ failed: { error: "Jellyfin: wrong user or password.", data: { kind: "setup", setting: "password" } } })
                shown("wizTry").entered("abba"); wait(50)
                compare(shown("wizTryStatus").error, "Wrong user or password.")
                const row = rowNamed(win.contentItem, "Test search"), status = shown("wizTryStatus")
                const below = status.mapToItem(row, 0, 0)
                compare(below.x, Theme.inset("settings", "left") + Theme.markerColumn)
                verify(below.y >= row.height && below.y <= row.height + Theme.gap(8), "under the Test search row: " + below.y)
                compare(shown("wizTrySetup").label, "Back")
                shown("wizTrySetup").clicked(); wait(50)
                compare(win.wiz.step, "connect")

                win.goStep("try"); wait(50)
                answer = () => ({ failed: { error: "Jellyfin: the server did not answer", data: { kind: "noAnswer" } } })
                shown("wizTry").entered("abba"); wait(50)
                compare(shown("wizTryStatus").error, "No answer from nas.")
                compare(shown("wizTrySetup"), null)
                const before = asked()
                shown("wizTryRetry").clicked(); wait(50)
                compare(asked(), before + 1)

                answer = () => rows(7)
                shown("wizTry").entered("song"); wait(50)
                compare(shown("wizTryStatus"), null)
                const found = shownRows()
                compare(found.length, 5)
                compare(found[0].title, "Song 0")
                const first = found[0].mapToItem(row, 0, 0)
                verify(first.y >= row.height && first.y <= row.height + Theme.gap(8), "rows start under the box: " + first.y)
                found[1].activated()
                compare(played.length, 1)
                compare(played[0].id, "jf:1")
                compare(played[0].source, "jf")

                answer = () => rows(0)
                shown("wizTry").entered("zzz"); wait(50)
                compare(shownRows().length, 0)
                compare(shown("wizTryStatus").text, "Nothing found.")

                let late = null
                g.sidecar = { rpc: (m, a, cb) => { if (m === "plugin/search") late = cb }, plugins: [], rescanPlugins: () => {} }
                shown("wizTry").entered("first"); wait(50)
                const held = late
                compare(shown("wizTryStatus").text, "Searching\u2026")
                compare(shown("wizTryStatus").mapToItem(row, 0, 0).y, below.y)
                shown("wizTry").entered("second"); wait(50)
                held({ ok: true, result: rows(3) }); wait(50)
                compare(shownRows().length, 0)
                compare(shown("wizTryStatus").text, "Searching\u2026")
            } finally { g.sidecar = was; g.Player = wasPlayer; win.closeWizard(); win.pluginList = []; win.tab = "general"; win.hide() }
        }

        function test_g10e_chosen_artists_albums_and_songs() {
            const g = Function("return this")()
            const was = g.sidecar, log = []
            const wasUi = g.PluginUi
            g.PluginUi = { has: () => false }
            g.sidecar = stubSidecar({ "plugins/getSettings": () => ({ values: { server: "http://nas:8096" }, files: [] }),
                                      "sources/imports": () => ({ states: [] }),
                                      "sources/browse": (a) => a.album ? { ok: true, tracks: a.album === "al1"
                                                                ? [{ id: "jf:s1", title: "Rolling" }, { id: "jf:s2", title: "Someone" }]
                                                                : [{ id: "jf:s3", title: "Hello" }] }
                                          : a.artist ? { ok: true, albums: [{ id: "al1", title: "21" }, { id: "al2", title: "25" }] }
                                          : a.continuation ? { ok: true, artists: [{ id: "ar2", title: "Björk" }] }
                                          : { ok: true, artists: [{ id: "ar1", title: "Adele" }], continuation: "p2" } }, log)
            const imports = () => log.filter((l) => l.indexOf("sources/import ") === 0)
            const lib = ["stream", "catalogue", "library"]
            const list = () => shown("libraryPickList")
            const lines = () => { const out = []; for (let i = 0; i < list().count; i++) { list().currentIndex = i; out.push(list().currentItem) } return out }
            const box = (id) => shown("libraryPick_" + id)
            const tick = (id) => box(id).checked ? "on" : box(id).mixed ? "part" : "off"
            const ids = (c) => JSON.stringify([LP.norm(c).artists.map((a) => a.id), LP.norm(c).albums.map((a) => a.id), LP.norm(c).songs.map((a) => a.id)])
            try {
                win.show()
                const plain = serverPlugin({ sourceRoles: lib, sources: [{ id: "jf", name: "Jellyfin", roles: lib }] })
                win.pluginList = [plain]
                win.tab = "sources"; wait(50)
                win.addSource("jf"); wait(50)
                win.goStep("library"); wait(50)
                compare(shown("wizAllSongs").checked, true)
                compare(list(), null)
                win.pluginList = [Object.assign({}, plain, { browses: true })]; wait(20)
                tryVerify(() => list() && list().count === 2)
                compare(list().parent.enabled, false)
                compare([tick("ar1"), tick("ar2")], ["on", "on"])
                const mark = (id) => { let m = null; const walk = (it) => { if (it.objectName === "checkMark") m = it; for (const c of it.children) if (!m) walk(c) }; walk(box(id)); return m }
                compare(mark("ar1").ink, "textFaint")
                compare(box("ar1").children.find((c) => c.objectName === "checkBoxFace").role, "checkBoxDisabled")
                compare(lines()[0].children.find((c) => c.text === "Adele").ink, "textFaint")
                compare(shown("libraryPickFind").textInput.enabled, false)
                compare(shown("libraryPickFind").role, "button")
                shown("wizAllSongs").toggled(false); wait(50)
                compare(win.wiz.library, "chosen")
                compare(list().parent.enabled, true)
                compare(box("ar1").children.find((c) => c.objectName === "checkBoxFace").role, "checkBox")
                compare(shown("libraryPickFind").role, "button")
                compare([tick("ar1"), tick("ar2")], ["off", "off"])
                compare(lines()[0].children.find((c) => c.text === "Adele").ink, "text")
                compare(lines().map((d) => d.title), ["Adele", "Björk"])
                verify(box("ar1").box)
                lines()[0].fold(); wait(50)
                compare(lines().map((d) => d.title), ["Adele", "21", "25", "Björk"])
                lines()[1].fold(); wait(50)
                compare(lines().map((d) => d.title), ["Adele", "21", "Rolling", "Someone", "25", "Björk"])
                box("jf:s1").toggled(true); wait(20)
                compare([tick("ar1"), tick("al1"), tick("jf:s1"), tick("jf:s2"), tick("al2")], ["part", "part", "on", "off", "off"])
                box("al2").toggled(true); wait(20)
                box("ar2").toggled(true); wait(20)
                compare(ids(win.wiz.chosen), '[["ar2"],["al2"],["jf:s1"]]')
                shown("libraryPickFind").edited("bj"); wait(20)
                compare(lines().map((d) => d.title), ["Björk"])
                shown("wizLibraryNext").clicked(); wait(50)
                win.finishWizard(); wait(50)
                compare(ids(ui["sourceChosen.jf"]), '[["ar2"],["al2"],["jf:s1"]]')
                compare(ui["sourceLibrary.jf"], "chosen")
                compare(ui["sourceAddNew.jf"], "on")
                compare(imports(), ['sources/import {"sourceId":"jf","mode":"all"}'])

                win.pluginList = [Object.assign({}, plain, { enabled: true, browses: true })]; wait(20)
                win.openSourcePage("jf"); wait(50)
                compare(shown("sourceAllSongs").checked, false)
                compare(shown("pageOk").label, "OK")
                tryVerify(() => list() && list().count === 2)
                compare([tick("ar1"), tick("ar2")], ["part", "on"])
                log.length = 0
                box("ar1").toggled(true); wait(20)
                compare(tick("ar1"), "on")
                compare(shown("pageOk").label, "Add")
                compare(ui["sourceChosen.jf"].artists.length, 1)
                shown("pageOk").clicked(); wait(50)
                compare(ids(ui["sourceChosen.jf"]), '[["ar2","ar1"],[],[]]')
                compare(imports(), ['sources/import {"sourceId":"jf","mode":"all"}'])
                win.openSourcePage("jf"); wait(50)
                shown("sourceAllSongs").toggled(true); wait(20)
                compare(shown("pageOk").label, "Add")
                shown("pageOk").clicked(); wait(50)
                compare(ui["sourceLibrary.jf"], "all")
                compare(ui["sourceAddNew.jf"], "on")
                compare(ids(ui["sourceChosen.jf"]), '[["ar2","ar1"],[],[]]')
                win.openSourcePage("jf"); wait(50)
                compare(shown("sourceAllSongs").checked, true)
                shown("sourceAllSongs").toggled(false); wait(50)
                tryVerify(() => list() && list().count === 2)
                compare([tick("ar1"), tick("ar2")], ["on", "on"])
                log.length = 0
                box("ar1").toggled(false); wait(20)
                box("ar2").toggled(false); wait(20)
                compare(shown("pageOk").label, "OK")
                shown("pageOk").clicked(); wait(50)
                compare(ui["sourceLibrary.jf"], "none")
                compare(ui["sourceAddNew.jf"], "off")
                compare(imports(), [])
                win.openSourcePage("jf"); wait(50)
                compare(shown("sourceAllSongs").checked, false)
            } finally { g.sidecar = was; g.PluginUi = wasUi; win.closeWizard(); win.pluginSettingsFor = ""; win.importStates = ({})
                        setUi("sourceAddNew.jf", undefined); setUi("sourceChosen.jf", undefined); setUi("sourceLibrary.jf", undefined)
                        win.pluginList = []; win.tab = "general"; win.hide() }
        }

        function test_g10g_library_mode_migrates() {
            const g = Function("return this")()
            const was = g.sidecar, log = []
            const wasUi = g.PluginUi
            g.PluginUi = { has: () => false }
            let held = 0
            g.sidecar = stubSidecar({ "plugins/getSettings": () => ({ values: { server: "http://nas:8096" }, files: [] }),
                                      "sources/imports": () => ({ states: [{ sourceId: "jf", running: false, done: 0, added: 0, held: held }] }),
                                      "sources/browse": () => ({ ok: true, artists: [] }) }, log)
            const lib = ["stream", "catalogue", "library"]
            try {
                win.show()
                win.pluginList = [serverPlugin({ sourceRoles: lib, sources: [{ id: "jf", name: "Jellyfin", roles: lib }], enabled: true, browses: true })]
                win.tab = "sources"; wait(50)
                setUi("sourceChosen.jf", { artists: [{ id: "ar1", title: "Adele" }], albums: [] })
                win.openSourcePage("jf"); wait(50)
                compare(shown("sourceAllSongs").checked, false)
                compare(shown("pageOk").label, "OK")
                shown("pageOk").clicked(); wait(50)
                compare(ui["sourceLibrary.jf"], "chosen")
                compare(ui["sourceAddNew.jf"], "on")
                compare(log.filter((l) => l.indexOf("sources/import ") === 0), [])
                setUi("sourceLibrary.jf", undefined); setUi("sourceChosen.jf", undefined)
                setUi("sourceAddNew.jf", "on")
                win.openSourcePage("jf"); wait(50)
                compare(shown("sourceAllSongs").checked, true)
                setUi("sourceAddNew.jf", "off")
                win.fetchImports(); wait(20)
                compare(shown("sourceAllSongs").checked, false)
                win.sidecarNote("sources/importState", { sourceId: "jf", running: true, done: 5, added: 5 }); wait(20)
                compare(shown("sourceAllSongs").checked, true)
                held = 1208
                win.fetchImports(); wait(20)
                compare(shown("sourceAllSongs").checked, true)
                compare(shown("sourceInLibraryValue").text, "1,208 songs")
            } finally { g.sidecar = was; g.PluginUi = wasUi; win.pluginSettingsFor = ""; win.importStates = ({})
                        setUi("sourceAddNew.jf", undefined); setUi("sourceChosen.jf", undefined); setUi("sourceLibrary.jf", undefined)
                        win.pluginList = []; win.tab = "general"; win.hide() }
        }

        function test_g10f_music_libraries() {
            const g = Function("return this")()
            const was = g.sidecar, log = []
            const wasUi = g.PluginUi
            g.PluginUi = { has: () => false }
            let libs = [{ id: "1", title: "Music" }, { id: "5", title: "Live" }, { id: "7", title: "Kids" }]
            g.sidecar = stubSidecar({ "plugins/getSettings": () => ({ values: { server: "http://plex:32400" }, files: [] }),
                                      "sources/imports": () => ({ states: [] }),
                                      "sources/libraries": () => ({ ok: true, libraries: libs }),
                                      "sources/browse": (a) => ({ ok: true, artists: [{ id: "ar" + JSON.stringify(a.libraries), title: "A" }] }) }, log)
            const imports = () => log.filter((l) => l.indexOf("sources/import ") === 0)
            const lib = ["stream", "catalogue", "library"]
            try {
                win.show()
                const plex = serverPlugin({ sourceRoles: lib, sources: [{ id: "jf", name: "Plex", roles: lib }], libraries: true, browses: true })
                win.pluginList = [plex]
                win.tab = "sources"; wait(50)
                win.addSource("jf"); wait(50)
                win.goStep("library"); wait(50)
                tryVerify(() => shown("librariesRow") !== null)
                compare(["1", "5", "7"].map((id) => shown("libraryOn_" + id).checked), [true, true, true])
                verify(shown("libraryOn_5").box)
                shown("libraryOn_5").toggled(false); wait(20)
                compare(["1", "5", "7"].map((id) => shown("libraryOn_" + id).checked), [true, false, true])
                shown("wizAllSongs").toggled(false); wait(50)
                verify(log.some((l) => l.indexOf('sources/browse {"sourceId":"jf","libraries":["1","7"]}') === 0))
                shown("wizAllSongs").toggled(true); wait(20)
                shown("wizLibraryNext").clicked(); wait(50)
                win.finishWizard(); wait(50)
                compare(JSON.stringify(LP.libraryIds(ui["sourceLibraries.jf"])), '["1","7"]')
                compare(imports(), ['sources/import {"sourceId":"jf","mode":"all"}'])

                win.pluginList = [Object.assign({}, plex, { enabled: true })]; wait(20)
                win.openSourcePage("jf"); wait(50)
                tryVerify(() => shown("librariesRow") !== null)
                compare(shown("libraryOn_5").checked, false)
                log.length = 0
                shown("libraryOn_5").toggled(true); wait(20)
                compare(shown("libraryOn_5").checked, true)
                compare(shown("pageOk").label, "Add")
                shown("pageOk").clicked(); wait(50)
                compare(ui["sourceLibraries.jf"], null)
                compare(imports(), ['sources/import {"sourceId":"jf","mode":"all"}'])
                libs = [{ id: "1", title: "Music" }]
                win.pluginList = [Object.assign({}, plex, { enabled: true, sources: [{ id: "px", name: "Plex", roles: lib }] })]; wait(20)
                win.openSourcePage("jf"); wait(100)
                compare(shown("librariesRow"), null)
            } finally { g.sidecar = was; g.PluginUi = wasUi; win.closeWizard(); win.pluginSettingsFor = ""; win.importStates = ({})
                        setUi("sourceAddNew.jf", undefined); setUi("sourceLibraries.jf", undefined); setUi("sourceChosen.jf", undefined)
                        setUi("sourceLibrary.jf", undefined); win.pluginList = []; win.tab = "general"; win.hide() }
        }

        function test_g10b_test_runs_what_connect_found() {
            const g = Function("return this")()
            const was = g.sidecar, log = []
            g.sidecar = stubSidecar({ "plugin/search": (a) => ({ tracks: [{ id: "jf:1", title: "Radio One", source: "jf" }] }) }, log)
            try {
                win.show()
                win.pluginList = [serverPlugin()]
                win.tab = "sources"; wait(50)
                win.addSource("jf"); wait(50)
                win.setWiz({ tryFirst: "radio one" })
                win.goStep("try"); wait(100)
                compare(shown("wizTry").text, "radio one")
                verify(log.some((l) => l.indexOf("plugin/search") === 0 && l.indexOf("radio one") > 0))
            } finally { g.sidecar = was; win.closeWizard(); win.pluginList = []; win.tab = "general"; win.hide() }
        }

        function test_g10d_library_step_and_rows() {
            const g = Function("return this")()
            const was = g.sidecar, log = []
            const wasUi = g.PluginUi
            g.PluginUi = { has: () => false }
            g.sidecar = stubSidecar({ "plugins/getSettings": () => ({ values: { server: "http://nas:8096" }, files: [] }),
                                      "sources/imports": () => ({ states: [] }) }, log)
            const imports = () => log.filter((l) => l.indexOf("sources/import ") === 0)
            const lib = ["stream", "catalogue", "library"]
            try {
                win.show()
                const off = serverPlugin({ sourceRoles: lib, sources: [{ id: "jf", name: "Jellyfin", roles: lib }] })
                win.pluginList = [off]
                win.tab = "sources"; wait(50)
                win.addSource("jf"); wait(50)
                compare(win.wiz.steps.indexOf("library"), win.wiz.steps.indexOf("try") - 1)
                win.goStep("library"); wait(50)
                compare(shown("wizTrail").current, "library")
                verify(shown("wizTrail").labels.indexOf("Library") >= 0)
                compare(shown("wizAllSongs").checked, true)
                shown("wizAllSongs").toggled(false); wait(20)
                compare(shown("wizAllSongs").checked, false)
                shown("wizLibraryNext").clicked(); wait(50)
                compare(win.wiz.step, "try")
                win.finishWizard(); wait(50)
                compare(imports(), [])
                compare(ui["sourceAddNew.jf"], "off")
                compare(ui["sourceLibrary.jf"], "none")
                win.pluginList = [off]; wait(20)
                win.addSource("jf"); wait(50)
                win.goStep("library"); wait(50)
                shown("wizLibraryNext").clicked(); wait(50)
                win.finishWizard(); wait(50)
                compare(imports(), ['sources/import {"sourceId":"jf","mode":"all"}'])
                compare(ui["sourceAddNew.jf"], "on")
                compare(ui["sourceLibrary.jf"], "all")

                win.pluginList = [Object.assign({}, off, { enabled: true })]; wait(20)
                win.openSourcePage("jf"); wait(50)
                compare(shown("sourceAllSongs").checked, true)
                win.sidecarNote("sources/importState", { sourceId: "jf", running: true, done: 1500, added: 1400, total: 50000 }); wait(20)
                const row = shown("sourceInLibrary")
                compare(shown("sourceInLibraryValue").text, "1,500 of 50,000")
                shown("sourceImportStop").clicked(); wait(20)
                verify(log.indexOf('sources/importStop {"sourceId":"jf"}') >= 0)
                win.sidecarNote("sources/importState", { sourceId: "jf", running: false, done: 1500, added: 1400, total: 50000, stopped: true, held: 1400 }); wait(20)
                compare(shown("sourceInLibraryValue").text, "1,400 songs")
                compare(shown("sourceImportStop"), null)
                win.sidecarNote("sources/importState", { sourceId: "jf", running: false, done: 10, added: 10, held: 1410, error: "Jellyfin: the server did not answer" }); wait(20)
                compare(row.error, "The server did not answer.")
                shown("sourceAllSongs").toggled(false); wait(20)
                compare(shown("sourceAllSongs").checked, false)
                compare(ui["sourceLibrary.jf"], "all")
                shown("pageCancel").clicked(); wait(20)
                compare(ui["sourceLibrary.jf"], "all")
                win.openSourcePage("jf"); wait(50)
                compare(shown("sourceAllSongs").checked, true)
                shown("sourceAllSongs").toggled(false); wait(20)
                shown("pageOk").clicked(); wait(50)
                compare(ui["sourceLibrary.jf"], "none")
                compare(ui["sourceAddNew.jf"], "off")
                win.openSourcePage("jf"); wait(50)
                compare(shown("sourceAllSongs").checked, false)
                log.length = 0
                shown("sourceAllSongs").toggled(true); wait(20)
                compare(shown("pageOk").label, "Add")
                shown("pageOk").clicked(); wait(50)
                compare(ui["sourceAddNew.jf"], "on")
                compare(imports(), ['sources/import {"sourceId":"jf","mode":"all"}'])
            } finally { g.sidecar = was; g.PluginUi = wasUi; win.closeWizard(); win.pluginSettingsFor = ""; win.importStates = ({})
                        setUi("sourceAddNew.jf", undefined); setUi("sourceLibrary.jf", undefined)
                        win.pluginList = []; win.tab = "general"; win.hide() }
        }

        function test_g10c_new_plugin_trail() {
            const g = Function("return this")()
            const was = g.sidecar
            g.sidecar = stubSidecar({ "plugins/newPluginsFolder": () => ({ dir: "/home/a/melo-plugins" }) }, [])
            try {
                win.show()
                win.tab = "sources"; wait(50)
                win.newPlugin(""); wait(50)
                compare(shown("npTrail").current, "connect")
                compare(shown("npTrail").labels, ["Connect", "Search", "Stream", "Save"])
                verify(!shown("npTrail_search").activeFocusOnTab)
                compare(shown("npTrail_search").color, Theme.textFaint)
                win.npEdit({ name: "Song Service", hosts: "api.example.com" })
                find("npNext").clicked(); wait(20)
                compare(win.np.step, "search")
                compare(shown("npTrail").current, "search")
                const back = shown("npTrail_connect")
                verify(back.activeFocusOnTab)
                back.forceActiveFocus(); keyClick(Qt.Key_Return); wait(20)
                compare(win.np.step, "connect")
                verify(shown("npTrail_search").activeFocusOnTab)
                mouseClick(shown("npTrail_search")); wait(20)
                compare(win.np.step, "search")
            } finally { win.cancelSheet(); g.sidecar = was; win.tab = "general"; win.hide() }
        }

        function test_g11_connect_errors_at_their_rows() {
            const g = Function("return this")()
            const was = g.sidecar, log = []
            let values = {}, answer = null
            const wasUi = g.PluginUi
            g.PluginUi = { has: () => false }
            g.sidecar = stubSidecar({ "plugins/getSettings": () => ({ values: values }),
                                      "plugins/setSetting": (a) => { values = Object.assign({}, values, { [a.key]: a.value }); return { values: values } },
                                      "plugins/check": () => answer }, log)
            try {
                win.pluginList = [serverPlugin()]
                win.tab = "sources"; wait(50)
                win.addSource("jf"); wait(50)
                compare(win.wiz.step, "connect")
                compare(shown("wizTrySetup"), null)
                verify(shown("wizNext") !== null)
                shown("wizInput_server").edited("dsfg sdfg"); wait(20)
                shown("wizNext").clicked(); wait(50)
                compare(shown("wizRow_server").error, "Not a server address.")
                compare(shown("wizStatus"), null)
                verify(log.every((c) => c.indexOf("plugins/check") !== 0))
                answer = { ok: false, error: "Jellyfin: the server did not answer (ENOTFOUND)" }
                shown("wizInput_server").edited("dsfgsdfg:8096"); wait(20)
                shown("wizNext").clicked(); wait(50)
                compare(values.server, "http://dsfgsdfg:8096")
                verify(log.indexOf('plugins/check {"id":"jf"}') >= 0)
                compare(shown("wizRow_server").error, "No answer from dsfgsdfg.")
                verify(shown("wizAddAnyway") !== null)
                answer = { ok: false, error: "Jellyfin: wrong user or password.", setting: "password" }
                shown("wizNext").clicked(); wait(50)
                compare(shown("wizRow_server").error, "")
                compare(shown("wizRow_password").error, "Wrong user or password.")
                compare(shown("wizStatus"), null)
                answer = { ok: false, error: "Jellyfin: the server answered 500" }
                shown("wizNext").clicked(); wait(50)
                compare(shown("wizStatus").error, "Jellyfin: the server answered 500")
            } finally { g.sidecar = was; g.PluginUi = wasUi; win.closeWizard(); win.pluginList = []; win.tab = "general" }
        }

        function test_g11b_try_http_after_a_guessed_https() {
            const g = Function("return this")()
            const was = g.sidecar, log = []
            let values = {}, answer = { ok: false, error: "Jellyfin: the server did not answer (ECONNREFUSED)" }
            const wasUi = g.PluginUi
            g.PluginUi = { has: () => false }
            g.sidecar = stubSidecar({ "plugins/getSettings": () => ({ values: values }),
                                      "plugins/setSetting": (a) => { values = Object.assign({}, values, { [a.key]: a.value }); return { values: values } },
                                      "plugins/check": () => answer }, log)
            try {
                win.pluginList = [serverPlugin()]
                win.tab = "sources"; wait(50)
                win.addSource("jf"); wait(50)
                shown("wizInput_server").edited("jf.example.com:8096"); wait(20)
                shown("wizNext").clicked(); wait(50)
                compare(values.server, "https://jf.example.com:8096")
                compare(shown("wizRow_server").error, "No answer from jf.example.com.")
                verify(shown("wizTryHttp") !== null)
                answer = { ok: true }
                shown("wizTryHttp").clicked(); wait(50)
                compare(values.server, "http://jf.example.com:8096")
                compare(shown("wizTryHttp"), null)
                win.closeWizard(); values = {}
                answer = { ok: false, error: "Jellyfin: the server did not answer (ECONNREFUSED)" }
                win.addSource("jf"); wait(50)
                shown("wizInput_server").edited("https://jf.example.com"); wait(20)
                shown("wizNext").clicked(); wait(50)
                verify(shown("wizAddAnyway") !== null)
                compare(shown("wizTryHttp"), null)
            } finally { g.sidecar = was; g.PluginUi = wasUi; win.closeWizard(); win.pluginList = []; win.tab = "general" }
        }

        function test_g12_a_source_page_shows_its_check_at_the_row() {
            const g = Function("return this")()
            const was = g.sidecar, log = []
            g.sidecar = stubSidecar({ "plugins/getSettings": () => ({ values: { server: "http://nas:8096" } }) }, log)
            try {
                win.pluginList = [serverPlugin({ enabled: true, checks: true })]
                win.sourceAccounts = { jf: { ok: false, error: "Jellyfin: no user set.", setting: "user" } }
                win.tab = "sources"; wait(50)
                win.openSourcePage("jf"); wait(50)
                compare(shown("pluginRow_user").error, "No user set.")
                compare(shown("pluginRow_server").error, "")
            } finally { g.sidecar = was; win.pluginSettingsFor = ""; win.sourceAccounts = ({}); win.pluginList = []; win.tab = "general" }
        }

        function test_g13_a_default_address_is_checked() {
            const g = Function("return this")()
            const was = g.sidecar, wasUi = g.PluginUi, log = []
            let values = {}
            g.PluginUi = { has: () => false }
            g.sidecar = stubSidecar({ "plugins/getSettings": () => ({ values: values }),
                                      "plugins/setSetting": (a) => { values = Object.assign({}, values, { [a.key]: a.value }); return { values: values } },
                                      "plugins/check": () => ({ ok: false, error: "Jellyfin: wrong user or password.", setting: "password" }) }, log)
            const withDefault = (d) => serverPlugin({ settings: [{ key: "server", type: "text", label: "Server", connect: true, prefill: d },
                                                                 { key: "user", type: "text", label: "User", connect: true },
                                                                 { key: "password", type: "secret", label: "Password", connect: true }] })
            try {
                win.tab = "sources"; wait(50)
                win.pluginList = [withDefault("smb://nas")]
                win.addSource("jf"); wait(50)
                compare(shown("wizInput_server").text, "smb://nas")
                shown("wizNext").clicked(); wait(50)
                compare(shown("wizRow_server").error, "Not a server address.")
                verify(log.every((c) => c.indexOf("plugins/check") !== 0))
                win.closeWizard(); wait(20)
                values = {}
                win.pluginList = [withDefault("nas:8096")]
                win.addSource("jf"); wait(50)
                shown("wizNext").clicked(); wait(50)
                compare(values.server, "http://nas:8096")
                compare(shown("wizRow_password").error, "Wrong user or password.")
            } finally { g.sidecar = was; g.PluginUi = wasUi; win.closeWizard(); win.pluginList = []; win.tab = "general" }
        }

        readonly property string hardPassword: " melo test pw+/=&%20\"' "
        function typeKeys(inp, s) {
            inp.textInput.forceActiveFocus(); inp.textInput.selectAll()
            for (const ch of s) keyClick(ch)
            compare(inp.text, s)
        }
        function passwordStub(log, checked) {
            let values = { server: "http://nas:8096", user: "melo", password: "melo" }
            return stubSidecar({ "plugins/getSettings": () => ({ values: values, keyring: "none" }),
                                 "plugins/setSetting": (a) => { values = Object.assign({}, values, { [a.key]: a.value }); return { values: values } },
                                 "plugins/check": () => { checked.push(values.password); return values.password === "melo" ? { ok: false, error: "Jellyfin: wrong user or password.", setting: "password" } : { ok: true } } }, log)
        }
        function test_g14_connect_checks_the_password_as_typed() {
            const g = Function("return this")()
            const was = g.sidecar, wasUi = g.PluginUi, log = [], checked = []
            g.PluginUi = { has: () => false }
            g.sidecar = passwordStub(log, checked)
            try {
                win.show(); win.requestActivate(); waitForRendering(win.contentItem)
                win.tab = "sources"; wait(50)
                win.pluginList = [serverPlugin()]
                win.addSource("jf"); wait(50)
                typeKeys(shown("wizInput_password"), hardPassword)
                enter(); wait(50)
                compare(checked, [hardPassword])
                verify(log.indexOf('plugins/setSetting {"id":"jf","key":"password","value":' + JSON.stringify(hardPassword) + '}') >= 0)
            } finally { g.sidecar = was; g.PluginUi = wasUi; win.closeWizard(); win.pluginList = []; win.tab = "general"; win.hide() }
        }
        function test_g15_connect_masks_a_held_password() {
            const g = Function("return this")()
            const was = g.sidecar, wasUi = g.PluginUi, log = [], checked = []
            g.PluginUi = { has: () => false }
            g.sidecar = passwordStub(log, checked)
            try {
                win.show(); win.requestActivate(); waitForRendering(win.contentItem)
                win.tab = "sources"; wait(50)
                win.pluginList = [serverPlugin()]
                win.addSource("jf"); wait(50)
                const box = shown("wizInput_password")
                compare(box.text, "")
                verify(box.held)
                box.edited("x"); box.edited("")
                compare(box.text, "")
                box.textInput.forceActiveFocus()
                enter(); wait(50)
                compare(checked, ["melo"])
                verify(!log.some((l) => l.indexOf('"key":"password"') >= 0), "nothing written: " + log)
            } finally { g.sidecar = was; g.PluginUi = wasUi; win.closeWizard(); win.pluginList = []; win.tab = "general"; win.hide() }
        }
        function test_g7_both_roles_ask_once() {
            const g = Function("return this")()
            const was = g.sidecar, log = []
            g.sidecar = stubSidecar({}, log)
            try {
                win.pluginList = [dualPlugin()]
                win.tab = "sources"; wait(50)
                win.addSource(""); wait(50)
                shown("wizAdd_dual").clicked(); wait(50)
                compare(log.slice(0, 2), ['dual grants {"source":true,"scrobbling":false}', "dual on true"])
                compare(win.wiz.step, "also")
                win.pluginList = [dualPlugin({ enabled: true, state: "running" })]; wait(20)
                const row = rowNamed(win.contentItem, "Send plays to Dual")
                verify(row !== null && row.visible)
                compare(shown("wizAlso").checked, false)
                shown("wizAlso").toggled(true)
                compare(log[log.length - 1], 'dual grants {"scrobbling":true}')
                win.cancelWizard()
                compare(log[log.length - 1], "dual on false")
                log.length = 0
                win.pluginList = [dualPlugin()]
                win.addScrobbler(""); wait(50)
                shown("wizAdd_dual").clicked(); wait(50)
                compare(log.slice(0, 2), ['dual grants {"scrobbling":true,"source":false}', "dual on true"])
                verify(rowNamed(win.contentItem, "Use Dual as a source").visible)
                win.cancelWizard(); log.length = 0
                win.pluginList = [dualPlugin({ enabled: true, state: "running" })]
                win.addScrobbler(""); wait(50)
                shown("wizAdd_dual").clicked(); wait(50)
                compare(log, ['dual grants {"scrobbling":true}'])
                compare(win.wiz, null)
            } finally { g.sidecar = was; win.closeWizard(); win.pluginList = []; win.tab = "general" }
        }

        property var signinCalls: []
        property var resetAnswer: ({ ok: true, result: {} })
        function withSignIn(fn) {
            const g = Function("return this")()
            const was = g.sidecar, tc = this
            signinCalls = []; reports = []; opened = []
            g.sidecar = { ready: true, plugins: [],
                          rpc: (m, a, cb) => { tc.signinCalls = tc.signinCalls.concat([m])
                                               if (m === "cookies/resetGuest") cb(tc.resetAnswer)
                                               else if (m === "cookies/browsers") cb({ ok: true, result: { browsers: tc.allBrowsers } })
                                               else if (m === "cookies/profiles") cb({ ok: true, result: { profiles: ["Default"] } })
                                               else if (m !== "signin/start" && m !== "signin/signOut") cb({ ok: true, result: {} }) } }
            try { win.show(); win.tab = "personalization"; wait(50); fn() }
            finally {
                g.sidecar = was; win.hide()
                AccountStore.signin = { state: "idle" }; AccountStore.signinError = null; AccountStore.signinPending = false
                AccountStore.signinFrom = null; AccountStore.status = ({}); AccountStore.profiles = []; AccountStore.browsers = []
                win.resetFail = null; resetAnswer = { ok: true, result: {} }
                play = Object.assign({}, play, { cookieSource: undefined, cookieProfile: undefined, legacyLogin: undefined })
                win.uiGen++; win.tab = "sources"
            }
        }
        function scopeRow(key) {
            let hit = null
            const walk = (it) => { if (Theme.scopeName(it) === "settings." + key) hit = it; for (const c of it.children) if (!hit) walk(c) }
            walk(win.contentItem)
            return hit
        }
        function test_za_the_youtube_account_row_says_who_is_signed_in() {
            withSignIn(() => {
                const order = []
                const walk = (it) => { const sc = Theme.scopeName(it)
                    if (sc === "settings.accountProfile" || sc === "settings.youtubeAccount") order.push(sc)
                    for (const c of it.children) walk(c) }
                walk(win.contentItem)
                compare(order, ["settings.accountProfile", "settings.youtubeAccount"])
                compare(scopeRow("youtubeAccount").name, "YouTube account")
                AccountStore.profiles = ["Default"]
                AccountStore.status = { "guest:Default": { signedIn: true, account: { name: "Ada Lovelace" } } }
                wait(20)
                compare(find("youtubeAccountValue").text, "Ada Lovelace")
                compare(find("youtubeAccountAction").label, "Sign out")
                const ask = find("winPrompt")
                find("youtubeAccountAction").clicked()
                verify(ask.visible)
                compare(ask.message, "Sign out of Ada Lovelace?")
                compare(signinCalls.filter((m) => m === "signin/signOut").length, 0)
                ask.accept()
                compare(signinCalls.filter((m) => m === "signin/signOut").length, 1)
                AccountStore.signinPending = false
                AccountStore.status = { "guest:Default": { signedIn: true, account: null } }
                wait(20)
                compare(find("youtubeAccountValue").text, "Signed in")
                AccountStore.status = { "guest:Default": { signedIn: false } }
                wait(20)
                compare(find("youtubeAccountValue").text, "Signed out")
                compare(find("youtubeAccountAction").label, "Sign in")
                find("youtubeAccountAction").clicked()
                compare(signinCalls.filter((m) => m === "signin/start").length, 1)
                setPlay("cookieSource", "browser"); wait(20)
                compare(scopes(["settings.youtubeAccount"]), [])
                setPlay("cookieSource", "none"); wait(20)
                compare(scopes(["settings.youtubeAccount"]), ["settings.youtubeAccount"])
            })
        }
        function test_zb_signing_in_shows_cancel() {
            withSignIn(() => {
                AccountStore.signin = { state: "waiting", profile: "Default", browser: "Chrome" }
                wait(20)
                compare(find("youtubeAccountValue").text, "Signing in\u2026")
                compare(find("youtubeAccountAction").label, "Cancel")
                verify(find("youtubeAccountAction").enabled)
                find("youtubeAccountAction").clicked()
                compare(signinCalls.filter((m) => m === "signin/cancel").length, 1)
                AccountStore.signin = { state: "idle" }
                AccountStore.signinPending = true
                wait(20)
                verify(!find("youtubeAccountAction").enabled)
            })
        }
        function test_zc_a_sign_in_error_shows_on_the_row_and_its_report_carries_no_cookie() {
            withSignIn(() => {
                AccountStore.signinError = { code: "crashed", browser: "Chrome", detail: "" }
                wait(20)
                compare(scopeRow("youtubeAccount").error, "Chrome closed unexpectedly. Press Sign in to try again.")
                verify(find("signinReport").visible)
                find("signinReport").clicked()
                compare(reports.length, 1)
                compare(reports[0][0], "signin")
                compare(opened.length, 1)
                verify(opened[0].indexOf("https://github.com/melo-foundation/melo/issues/new?") === 0)
                compare(Object.keys(reports[0][1]).sort(), ["browser", "code", "detail", "message"])
                compare(reports[0][1], { message: "Chrome closed unexpectedly. Press Sign in to try again.",
                                         browser: "Chrome", code: "crashed", detail: "" })
                AccountStore.signinError = { code: "timeout", browser: "Chrome", detail: "" }
                wait(20)
                verify(!find("signinReport").visible)
                setPlay("legacyLogin", "off")
                AccountStore.signinError = { code: "no-browser", browser: "", detail: "" }
                wait(20)
                compare(scopeRow("youtubeAccount").error, "Install Chromium, Chrome, Edge, Brave or Firefox, or turn on Enable legacy YouTube login.")
                setPlay("legacyLogin", "on"); wait(20)
                compare(scopeRow("youtubeAccount").error, "Install Chromium, Chrome, Edge, Brave or Firefox.")
                AccountStore.signinError = null
                wait(20)
                compare(scopeRow("youtubeAccount").error, "")
            })
        }
        function test_zd_the_legacy_switch_is_shown_only_to_users_who_never_read_cookies() {
            withSignIn(() => {
                compare(scopes(["settings.legacyLogin"]), [])
                setPlay("legacyLogin", ""); wait(20)
                compare(scopes(["settings.legacyLogin"]), [])
                for (const v of ["on", "off"]) {
                    setPlay("legacyLogin", v); wait(20)
                    compare(scopes(["settings.legacyLogin"]), ["settings.legacyLogin"], v)
                    compare(scopeRow("legacyLogin").name, "Enable legacy YouTube login")
                    compare(find("legacyLogin").checked, v === "on")
                }
            })
        }
        readonly property var cookieRows: ["settings.playbackCookies", "settings.importBrowserCookies", "settings.readFirefoxCookies",
                                           "settings.readChromeCookies", "settings.readChromiumCookies", "settings.readBraveCookies",
                                           "settings.readEdgeCookies"]
        readonly property var allBrowsers: ["firefox", "chrome", "chromium", "brave", "edge"]
        function test_ze_legacy_off_hides_the_cookie_rows() {
            withSignIn(() => {
                AccountStore.browsers = allBrowsers
                wait(20)
                compare(scopes(cookieRows), cookieRows)
                setPlay("legacyLogin", "off"); wait(20)
                compare(scopes(cookieRows), [])
            })
        }
        function test_zf_turning_legacy_on_shows_them() {
            withSignIn(() => {
                AccountStore.browsers = allBrowsers
                setPlay("legacyLogin", "off"); wait(20)
                find("legacyLogin").toggled(true)
                compare(Settings.legacyLogin, "on")
                wait(20)
                compare(find("legacyLogin").checked, true)
                compare(scopes(cookieRows), cookieRows)
                find("legacyLogin").toggled(false)
                compare(Settings.legacyLogin, "off")
                wait(20)
                compare(find("legacyLogin").checked, false)
                compare(scopes(cookieRows), [])
            })
        }
        function test_zg_reset_guest_session_shows_its_error() {
            withSignIn(() => {
                resetAnswer = { ok: false, error: "reset: EACCES", data: { code: "reset", browser: "", detail: "EACCES" } }
                const ask = find("winPrompt")
                find("resetGuestSession").clicked()
                ask.accept()
                compare(signinCalls.filter((m) => m === "cookies/resetGuest").length, 1)
                wait(20)
                compare(scopeRow("resetGuestSession").error, "Reset failed.")
                verify(find("resetGuestReport").visible)
                find("resetGuestReport").clicked()
                compare(reports.length, 1)
                compare(reports[0][0], "reset")
                compare(opened.length, 1)
                verify(opened[0].indexOf("&title=Reset%20failed%20(EACCES)") > 0)
                compare(reports[0][1], { message: "Reset failed.", browser: "", code: "reset", detail: "EACCES" })
                resetAnswer = { ok: false, error: "reset: ENOSPC", data: { code: "reset", browser: "", detail: "ENOSPC" } }
                find("resetGuestSession").clicked(); ask.accept(); wait(20)
                compare(scopeRow("resetGuestSession").error, "The disk is full. Free some space.")
                verify(!find("resetGuestReport").visible)
                resetAnswer = { ok: true, result: {} }
                find("resetGuestSession").clicked(); ask.accept(); wait(20)
                compare(scopeRow("resetGuestSession").error, "")
            })
        }
}
}
