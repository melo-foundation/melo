import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components/unifiedhome.js" as UH

Item {
    id: root
    width: 900; height: 700

    TestCase {
        name: "UnifiedHomePlan"
        readonly property var two: [{ title: "A1", items: [{}] }, { title: "A2", items: [{}] }]

        function keys(slots) { return slots.map((s) => s.key + ":" + s.kind) }

        function test_skeletons_until_a_source_answers() {
            compare(keys(UH.plan(["youtube", "jf"], {}, "turns", null)),
                    ["youtube#0:skeleton", "jf#0:skeleton", "youtube#1:skeleton", "jf#1:skeleton"])
        }

        function test_in_turn_takes_one_shelf_per_source_per_pass() {
            const a = { youtube: { shelves: two.concat([{ title: "A3" }]) }, jf: { shelves: [{ title: "J1" }] } }
            compare(keys(UH.plan(["youtube", "jf"], a, "turns", null)),
                    ["youtube#0:shelf", "jf#0:shelf", "youtube#1:shelf", "youtube#2:shelf"])
        }

        function test_by_source_groups_each_sources_shelves() {
            const a = { youtube: { shelves: two }, jf: { shelves: [{ title: "J1" }] } }
            compare(keys(UH.plan(["jf", "youtube"], a, "grouped", null)), ["jf#0:shelf", "youtube#0:shelf", "youtube#1:shelf"])
        }

        function test_a_failed_source_is_one_error_slot_and_melo_leads_and_ends() {
            const a = { youtube: { error: "offline" }, jf: { shelves: [{ title: "J1" }] } }
            const p = UH.plan(["youtube", "jf"], a, "turns", { lead: [{ title: "Listen again" }], tail: [{ title: "Most played" }] })
            compare(keys(p), ["melo:lead0:shelf", "youtube#0:error", "jf#0:shelf", "melo:tail0:shelf"])
            compare(p[1].error, "offline")
        }

        function test_apply_keeps_rows_whose_key_stays() {
            const m = Qt.createQmlObject("import QtQuick; ListModel {}", root)
            UH.apply(m, UH.plan(["youtube", "jf"], {}, "turns", null), () => true)
            compare(m.count, 4)
            const answered = UH.plan(["youtube", "jf"], { jf: { shelves: [{ title: "J1" }, { title: "J2" }, { title: "J3" }] } }, "turns", null)
            UH.apply(m, answered, (k) => k.indexOf("jf") === 0)
            const got = []
            for (let i = 0; i < m.count; i++) got.push(m.get(i).key + "@" + m.get(i).rev)
            compare(got, ["youtube#0@0", "jf#0@1", "youtube#1@0", "jf#1@1", "jf#2@0"])
            UH.apply(m, UH.plan(["youtube", "jf"], { youtube: { shelves: [] }, jf: { shelves: [{ title: "J1" }] } }, "turns", null),
                     () => false)
            compare(m.count, 1)
            compare(m.get(0).key, "jf#0")
            m.destroy()
        }

        function test_strapline_names_the_source_on_unified() {
            compare(UH.strapline({ strapline: "anna" }, "YouTube Music", true), "YouTube Music · anna")
            compare(UH.strapline({}, "Jellyfin", true), "Jellyfin")
            compare(UH.strapline({ strapline: "anna" }, "YouTube Music", false), "anna")
        }
    }

    property var calls: []
    property var page: null
    property var settings: ({ home: "unified", homeLayout: "turns", homeSource: "ytmusic", list: ["youtube", "jf"] })
    TestCase {
        name: "UnifiedHomePage"
        when: windowShown
        property var keep: ({})

        function initTestCase() {
            const g = Function("return this")()
            keep = { Settings: g.Settings, sidecar: g.sidecar }
            g.Settings = {
                loaded: true, cookieSource: "guest", cookieProfile: "Default", browser: "firefox",
                get home() { return root.settings.home }, get homeLayout() { return root.settings.homeLayout },
                get homeSource() { return root.settings.homeSource }, merge: "likely",
                sourcesFor: (l) => l === "home" ? root.settings.list : undefined,
                uiGet: (k, f) => f
            }
            g.sidecar = { ready: true, rpc: (m, p, cb) => { root.calls = root.calls.concat([{ m: m, p: p, cb: cb }]) } }
            const c = Qt.createComponent("../../src/qml/views/HomeView.qml")
            verify(c.status === Component.Ready, c.errorString())
            root.page = c.createObject(root, { width: 900, height: 700, layout: "grid",
                pluginSources: [{ id: "jf", name: "Jellyfin", roles: ["stream", "library"], home: true }] })
            verify(root.page !== null)
        }
        function cleanupTestCase() {
            root.page.destroy()
            const g = Function("return this")()
            g.Settings = keep.Settings; g.sidecar = keep.sidecar
        }
        function answer(m, source, result) {
            const c = root.calls.filter((x) => x.m === m && (source === undefined || x.p.source === source))
            verify(c.length > 0, m + " " + source)
            c[c.length - 1].cb(result)
            wait(30)
        }
        function shelves() {
            const v = findChild(root.page, "unifiedShelves")
            const out = []
            for (let i = 0; i < v.count; i++) out.push(v.itemAtIndex(i))
            return out
        }
        function song(i, src) { return { kind: "song", videoId: "s" + i, title: "Song " + i, channel: "A", thumbnail: "", source: src } }

        function test_a_the_page_asks_each_source_and_shows_skeletons() {
            wait(50)
            root.calls = []
            root.page.refresh(); wait(50)
            const asked = root.calls.filter((x) => x.m === "home/source").map((x) => x.p.source)
            compare(asked, ["youtube", "jf"])
            verify(root.calls.some((x) => x.m === "home/melo"))
            const v = findChild(root.page, "unifiedShelves")
            verify(v.visible)
            compare(v.count, 4)
            verify(shelves()[0].slot.kind === "skeleton")
        }

        function test_b_an_answer_fills_its_slots_and_leaves_the_others_as_they_were() {
            answer("home/melo", undefined, { ok: true, result: { shelves: [] } })
            const before = shelves()
            answer("home/source", "jf", { ok: true, result: { shelves: [
                { id: "jf:recent", source: "jf", title: "Recently added", items: [song(1, "jf"), song(2, "jf")] },
                { id: "jf:random", source: "jf", title: "Random", items: [song(3, "jf")] },
                { id: "jf:played", source: "jf", title: "Most played", items: [song(4, "jf")] }] } })
            const after = shelves()
            compare(after.length, 5)
            verify(after[0] === before[0], "YouTube's first skeleton stays the same object")
            verify(after[1] === before[1], "Jellyfin's first slot is filled in place")
            verify(after[2] === before[2])
            compare(after[1].slot.shelf.title, "Recently added")
            compare(after[1].straplineText, "Jellyfin")
            compare(after[4].slot.shelf.title, "Most played")
        }

        function test_c_a_failed_source_shows_its_error_with_retry() {
            answer("home/source", "youtube", { ok: false, error: "No answer from YouTube." })
            const s = shelves()
            compare(s[0].slot.kind, "error")
            const retry = findChild(s[0], "shelfRetry")
            verify(retry !== null && retry.visible)
            const n = root.calls.length
            retry.clicked()
            wait(30)
            compare(root.calls.slice(n).map((x) => x.p.source), ["youtube"])
            compare(shelves()[0].slot.kind, "skeleton")
        }

        function test_c2_a_source_album_card_opens_as_that_source_album() {
            const opened = []
            const on = (pid, title, album) => opened.push([pid, title, album.source, album.albumId])
            root.page.openPlaylist.connect(on)
            root.page.homeItemClick({ kind: "album", videoId: "", playlistId: "", albumId: "al1", source: "jf", title: "One", channel: "A" })
            root.page.openPlaylist.disconnect(on)
            compare(opened, [["srcalbum:jf:al1", "One", "jf", "al1"]])
        }

        function test_d_by_source_regroups_and_one_plugin_is_its_own_page() {
            answer("home/source", "youtube", { ok: true, result: { shelves: [
                { id: "youtube:qp", source: "youtube", title: "Quick picks", items: [song(9)] }] } })
            root.settings = Object.assign({}, root.settings, { homeLayout: "grouped" })
            Settings.changed && Settings.changed()
            root.page.relayShelves(); wait(30)
            compare(shelves().map((d) => d.slot.shelf.title), ["Quick picks", "Recently added", "Random", "Most played"])
            root.settings = Object.assign({}, root.settings, { home: "jf" })
            root.page.refresh(); wait(50)
            const asked = root.calls.filter((x) => x.m === "home/source").map((x) => x.p.source)
            compare(asked[asked.length - 1], "jf")
            verify(!root.calls.slice(-3).some((x) => x.m === "home/melo"))
        }
    }
}
