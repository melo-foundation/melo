import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/views"
import "../../src/qml/components/searchnav.js" as Nav

Item {
    id: top
    width: 700; height: 400

    AppTabBar { id: tabs; width: 700 }
    ListModel { id: rows }
    SearchView { id: sv; y: 60; width: 700; height: 340; model: rows; layout: "list" }
    SignalSpy { id: backSpy; target: sv; signalName: "back" }

    TestCase {
        name: "SearchPage"
        when: windowShown

        function tabsOf(item, out) {
            for (const c of item.children) {
                if (c.view !== undefined && c.label !== undefined) out.push(c)
                tabsOf(c, out)
            }
            return out
        }
        function find(item, name) {
            if (item.objectName === name) return item
            for (const c of item.children) { const f = find(c, name); if (f) return f }
            return null
        }
        function shell(view) {
            return { view: view, origin: 0, playlistReturnView: 0, channelReturnView: 0, shown: "", rows: false, searches: 0,
                     text: "", filter: "", inSearch: false }
        }
        function go(s, v) {
            s.view = v
            const now = Nav.inSearch(s.view, s.playlistReturnView, s.channelReturnView)
            if (s.inSearch && !now) s.text = ""
            s.inSearch = now
            s.filter = s.text
        }
        function type(s, text) { s.text = text; s.filter = text }
        function enter(s, text, filters, fresh, sources) {
            if (text !== s.text) type(s, text)
            const want = Nav.key(text, filters || {}, sources || ["youtube"])
            const r = Nav.enter(s, want, fresh === true, s.rows, false)
            s.origin = r.origin
            go(s, r.view)
            if (r.search) { s.shown = want; s.rows = true; ++s.searches }
        }
        function back(s, hasTrack) {
            const v = Nav.backFrom(s.view, s.origin, s.playlistReturnView, hasTrack !== false)
            if (v >= 0) go(s, v)
        }
        function openPlaylist(s) {
            if (s.view !== Nav.PLAYLIST) s.playlistReturnView = s.view
            go(s, Nav.PLAYLIST)
        }

        function test_enter_opens_results_with_no_search_tab() {
            const labels = tabsOf(tabs, []).map(t => t.label)
            compare(labels, ["Home", "Library", "Subscriptions", "Now playing", "Visualizer"])
            compare(tabsOf(tabs, []).filter(t => t.view === Nav.RESULTS).length, 0)
            const s = shell(1)
            enter(s, "daft punk")
            compare(s.view, Nav.RESULTS)
            compare(s.searches, 1)
        }

        function test_a_source_turned_on_since_asks_again() {
            const s = shell(1)
            enter(s, "first light", {}, false, ["youtube", "jellyfin"])
            enter(s, "first light", {}, false, ["youtube", "jellyfin"])
            compare(s.searches, 1)
            enter(s, "first light", {}, false, ["youtube", "jellyfin", "opensubsonic"])
            compare(s.searches, 2)
            enter(s, "first light", {}, false, ["youtube", "opensubsonic"])
            compare(s.searches, 3)
        }

        function test_back_control() {
            const b = find(sv, "searchBack")
            verify(b !== null)
            compare(b.text, Theme.mark("back") + " Back")
            compare(b.themeScope, "search.back")
            verify(b.visible && b.width > 0)
            backSpy.clear()
            mouseClick(b)
            compare(backSpy.count, 1)
        }

        function test_back_returns_to_the_origin() {
            const s = shell(1)
            enter(s, "daft punk")
            back(s)
            compare(s.view, 1)
            back(s)
            compare(s.view, 1)
        }

        function test_searching_again_keeps_the_origin() {
            const s = shell(0)
            enter(s, "daft punk")
            enter(s, "justice")
            compare(s.origin, 0)
            compare(s.searches, 2)
            openPlaylist(s)
            enter(s, "air")
            compare(s.origin, 0)
            back(s)
            compare(s.view, 0)
        }

        function test_a_playlist_from_a_tab_is_an_origin() {
            const s = shell(1)
            openPlaylist(s)
            enter(s, "air")
            back(s)
            compare(s.view, Nav.PLAYLIST)
            back(s)
            compare(s.view, 1)
        }

        function test_an_origin_that_is_gone_falls_back_to_home() {
            for (const v of [Nav.NOW_PLAYING, Nav.VISUALIZER]) {
                const s = shell(v)
                enter(s, "daft punk")
                back(s, false)
                compare(s.view, Nav.HOME)
                const t = shell(v)
                enter(t, "daft punk")
                back(t, true)
                compare(t.view, v)
            }
        }

        function test_a_tab_click_leaves_and_enter_returns_without_a_search() {
            const s = shell(0)
            enter(s, "daft punk")
            go(s, 1)
            enter(s, "daft punk")
            compare(s.view, Nav.RESULTS)
            compare(s.searches, 1)
            compare(s.origin, 1)
            openPlaylist(s)
            back(s)
            compare(s.view, Nav.RESULTS)
            compare(s.searches, 1)
        }

        function test_leaving_the_results_clears_the_field_and_the_filter() {
            for (const leave of [(s) => back(s), (s) => go(s, Nav.HOME), (s) => go(s, 1)]) {
                const s = shell(1)
                enter(s, "daft punk")
                compare(s.text, "daft punk")
                leave(s)
                compare(s.text, "")
                compare(s.filter, "")
            }
            const p = shell(1)
            openPlaylist(p)
            enter(p, "air")
            back(p)
            compare(p.view, Nav.PLAYLIST)
            compare(p.text, "")
            compare(p.filter, "")
        }

        function test_a_page_opened_from_a_result_keeps_the_field() {
            const s = shell(1)
            enter(s, "daft punk")
            openPlaylist(s)
            compare(s.text, "daft punk")
            openPlaylist(s)
            compare(s.text, "daft punk")
            back(s)
            compare(s.view, Nav.RESULTS)
            compare(s.text, "daft punk")
            compare(s.filter, "daft punk")
            openPlaylist(s)
            go(s, Nav.HOME)
            compare(s.text, "")
        }

        function test_a_channel_opened_from_a_result_keeps_the_field() {
            const s = shell(1)
            enter(s, "daft punk")
            s.channelReturnView = 2; go(s, 7)
            compare(s.text, "daft punk", "the channel keeps the query")
            s.playlistReturnView = 7; go(s, 3)
            compare(s.text, "daft punk", "a playlist from that channel keeps it too")
            go(s, 7); go(s, 2)
            compare(s.text, "daft punk")
            go(s, 1)
            compare(s.text, "", "leaving for a tab clears it")
            compare(s.filter, "")
            s.channelReturnView = 1; go(s, 7)
            compare(Nav.inSearch(7, 0, 1), false)
        }

        function test_the_results_stay_for_the_same_query() {
            const s = shell(1)
            enter(s, "daft punk")
            back(s)
            compare(s.text, "")
            enter(s, "daft punk")
            compare(s.view, Nav.RESULTS)
            compare(s.searches, 1)
        }

        function test_what_runs_a_new_search() {
            const s = shell(0)
            enter(s, "daft punk")
            enter(s, "daft punk", { sort: "date" })
            compare(s.searches, 2)
            enter(s, "daft punk", { sort: "date" }, true)
            compare(s.searches, 3)
            s.rows = false
            enter(s, "daft punk", { sort: "date" })
            compare(s.searches, 4)
            compare(Nav.enter(s, s.shown, false, false, true).search, false)
        }

        function test_other_sources_run_a_new_search() {
            const s = shell(0)
            s.shown = Nav.key("daft punk", {}, ["youtube", "soundcloud"]); s.rows = true
            compare(Nav.enter(s, Nav.key("daft punk", {}, ["youtube", "soundcloud"]), false, true, false).search, false)
            compare(Nav.enter(s, Nav.key("daft punk", {}, ["ytmusic", "youtube", "soundcloud"]), false, true, false).search, true)
        }
    }
}
