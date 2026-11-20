import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/views"
import "../../src/qml/components/searchnav.js" as Nav

// Search results are a page reached from the field and left with Back, not a tab.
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
        // the shell's state, run through Enter and Back as Main runs it
        function shell(view) { return { view: view, origin: 0, playlistReturnView: 0, shown: "", rows: false, searches: 0 } }
        function enter(s, text, filters, fresh) {
            const want = Nav.key(text, filters || {})
            const r = Nav.enter(s, want, fresh === true, s.rows, false)
            s.view = r.view; s.origin = r.origin
            if (r.search) { s.shown = want; s.rows = true; ++s.searches }
        }
        function back(s, hasTrack) {
            const v = Nav.backFrom(s.view, s.origin, s.playlistReturnView, hasTrack !== false)
            if (v >= 0) s.view = v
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

        function test_back_control() {
            const b = find(sv, "searchBack")
            verify(b !== null)
            compare(b.text, "← Back")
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
            back(s)   // nothing to go back to from a tab
            compare(s.view, 1)
        }

        function test_searching_again_keeps_the_origin() {
            const s = shell(0)
            enter(s, "daft punk")
            enter(s, "justice")
            compare(s.origin, 0)
            compare(s.searches, 2)
            // a playlist opened from the results, then a search from it
            s.playlistReturnView = Nav.RESULTS; s.view = Nav.PLAYLIST
            enter(s, "air")
            compare(s.origin, 0)
            back(s)
            compare(s.view, 0)
        }

        function test_a_playlist_from_a_tab_is_an_origin() {
            const s = shell(Nav.PLAYLIST)
            s.playlistReturnView = 1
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
            s.view = 1   // the Library tab
            enter(s, "daft punk")
            compare(s.view, Nav.RESULTS)
            compare(s.searches, 1)
            compare(s.origin, 1)
            // Back from a playlist opened from a result
            s.playlistReturnView = Nav.RESULTS; s.view = Nav.PLAYLIST
            back(s)
            compare(s.view, Nav.RESULTS)
            compare(s.searches, 1)
        }

        function test_what_runs_a_new_search() {
            const s = shell(0)
            enter(s, "daft punk")
            enter(s, "daft punk", { sort: "date" })
            compare(s.searches, 2)
            enter(s, "daft punk", { sort: "date" }, true)   // a retry
            compare(s.searches, 3)
            s.rows = false   // nothing came back
            enter(s, "daft punk", { sort: "date" })
            compare(s.searches, 4)
            // still loading: the search in flight answers it
            compare(Nav.enter(s, s.shown, false, false, true).search, false)
        }
    }
}
