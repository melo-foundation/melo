import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/views"

Item {
    id: root
    width: 900; height: 600

    property var calls: []
    property var page: null

    TestCase {
        name: "HomePartial"
        when: windowShown
        property var keep: ({})

        function initTestCase() {
            const g = Function("return this")()
            keep = { Settings: g.Settings, sidecar: g.sidecar }
            g.Settings = { loaded: true, cookieSource: "guest", cookieProfile: "Default", browser: "firefox",
                           home: "youtube", homeSource: "youtube", homeLayout: "turns", merge: "likely",
                           sendPlayback: true, sourcesFor: () => undefined, uiGet: (k, f) => f }
            g.sidecar = { ready: true, rpc: (m, p, cb) => { root.calls.push({ method: m, params: p, cb: cb }) } }
        }
        function cleanupTestCase() {
            const g = Function("return this")()
            g.Settings = keep.Settings; g.sidecar = keep.sidecar
        }
        function cleanup() { if (root.page) { root.page.destroy(); root.page = null } }

        function rows(n, from) {
            const out = []
            for (let i = 0; i < n; i++) out.push({ id: "v" + (from + i), title: "Title " + i, channel: "C", duration: 100, thumbnail: "" })
            return out
        }
        function take(method) {
            const i = root.calls.findIndex((c) => c.method === method)
            verify(i >= 0, method + " asked")
            return root.calls.splice(i, 1)[0]
        }
        function page() {
            const c = Qt.createComponent("../../src/qml/views/HomeView.qml")
            verify(c.status === Component.Ready, c.errorString())
            root.page = c.createObject(root, { width: 900, height: 600, layout: "grid" })
            verify(!root.page.shelfPage && !root.page.ytMusic, "the YouTube home")
            wait(20)
            root.calls = []
            return root.page
        }
        function find(hv, name) {
            let hit = null
            ;(function walk(it) { if (!hit && it.objectName === name) hit = it; for (let i = 0; i < it.children.length; i++) walk(it.children[i]) })(hv)
            return hit
        }
        function loaded(hv, n) {
            hv.refresh()
            take("yt/getRecommended").cb({ ok: true, result: { tracks: rows(n, 0), chips: [] } })
            compare(hv.contentCount, n)
        }

        function test_a_refresh_that_fails_keeps_the_cards() {
            const hv = page()
            loaded(hv, 6)
            hv.refresh()
            take("yt/getRecommended").cb({ ok: false, error: "timeout" })
            compare(hv.homeError, "", "no page error")
            compare(hv.contentCount, 6, "the cards stay")
            compare(hv.partError, "timeout")
            const row = find(hv, "homePartError")
            verify(row && row.visible && row.height > 0, "the part row shows")
            find(hv, "partRetry").clicked()
            take("yt/getRecommended").cb({ ok: true, result: { tracks: rows(8, 0), chips: [] } })
            compare(hv.partError, "")
            compare(hv.contentCount, 8)
        }

        function test_an_answer_a_newer_load_replaced_is_dropped() {
            const hv = page()
            hv.refresh()
            const first = take("yt/getRecommended")
            hv.refresh()
            take("yt/getRecommended").cb({ ok: true, result: { tracks: rows(6, 0), chips: [] } })
            first.cb({ ok: false, error: "timeout" })
            compare(hv.homeError, "")
            compare(hv.partError, "")
            compare(hv.contentCount, 6)
        }

        function test_nothing_loaded_is_the_page_error() {
            const hv = page()
            hv.refresh()
            take("yt/getRecommended").cb({ ok: false, error: "timeout" })
            compare(hv.homeError, "timeout")
            compare(hv.partError, "")
            compare(hv.contentCount, 0)
        }

        function test_a_chip_that_fails_shows_the_plain_feed() {
            const hv = page()
            hv.refresh()
            take("yt/getRecommended").cb({ ok: true, result: { tracks: rows(5, 0),
                chips: [{ text: "All", token: "", isSelected: true }, { text: "Music", token: "T-music", isSelected: false }] } })
            take("yt/getRecommendedByChip").cb({ ok: false, error: "timeout" })
            compare(hv.homeError, "")
            compare(hv.contentCount, 5, "the plain feed it came with")
            compare(hv.partError, "timeout")
            find(hv, "partRetry").clicked()
            const again = take("yt/getRecommendedByChip")
            compare(again.params.token, "T-music")
            again.cb({ ok: true, result: { tracks: rows(7, 10), continuation: "" } })
            compare(hv.contentCount, 7)
            compare(hv.partError, "")
        }

        function test_the_next_page_failing_keeps_the_rows() {
            const hv = page()
            hv.refresh()
            take("yt/getRecommended").cb({ ok: true, result: { tracks: rows(4, 0), chips: [] } })
            hv.continuation = "CONT-1"
            hv.loadMore()
            take("yt/recommendedContinuation").cb({ ok: false, error: "timeout" })
            verify(hv.contentCount >= 4)
            compare(hv.homeError, "")
            compare(hv.partError, "timeout")
            find(hv, "partRetry").clicked()
            compare(take("yt/recommendedContinuation").params.token, "CONT-1")
        }
    }
}
