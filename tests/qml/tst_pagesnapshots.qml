import QtQuick
import QtTest
import "../../src/qml/views"

// A page Low gives back is shown again as it was: what its snapshot() keeps, restore()
// puts back on a new one, without a fetch.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_pagesnapshots.qml
Item {
    id: root
    width: 700; height: 500
    property int fetches: 0
    function rpc(m, p, cb) { fetches++ }
    Component { id: playlistC; PlaylistView { anchors.fill: parent; layout: "list"; rpc: root.rpc } }
    ListModel { id: results }
    Component { id: searchC; SearchView { anchors.fill: parent; layout: "list"; model: results
                                          sources: [{ id: "youtube", name: "YouTube" }, { id: "sc", name: "SC" }] } }

    TestCase {
        name: "PageSnapshots"
        when: windowShown

        function tracks(n) { const out = []; for (let i = 0; i < n; i++) out.push({ id: "v" + i, title: "T" + i, channel: "C", duration: 60, thumbnail: "" }); return out }

        function test_a_playlist_comes_back_whole() {
            const a = createTemporaryObject(playlistC, root)
            a.open("PL_A", "Mix A", tracks(30))
            a.listCursor = "CURSOR"
            waitForRendering(a)
            const k = a.snapshot()
            verify(k !== null)
            a.destroy(); wait(20)
            const before = root.fetches
            const b = createTemporaryObject(playlistC, root)
            b.restore(k)
            compare(b.playlistId, "PL_A"); compare(b.playlistTitle, "Mix A"); compare(b.listCursor, "CURSOR")
            waitForRendering(b)
            verify(b.settle())
            compare(root.fetches, before, "nothing fetched")
        }

        function test_a_playlist_still_loading_is_not_kept() {
            const a = createTemporaryObject(playlistC, root)
            a.open("PL_B", "B", null)   // asks the sidecar, so it is loading
            verify(a.loading)
            compare(a.snapshot(), null)
        }

        function test_search_keeps_its_chip_without_asking_again() {
            for (let i = 0; i < 20; i++) results.append({ vid: "v" + i, title: "T" + i, channel: "C", duration: 60, thumbnail: "" })
            const a = createTemporaryObject(searchC, root)
            a.sourceFilter = "sc"
            const k = a.snapshot()
            a.destroy(); wait(20)
            const b = createTemporaryObject(searchC, root)
            let changes = 0
            b.sourceFilterChanged.connect(() => { if (!b.restoring) changes++ })
            b.restore(k)
            compare(b.sourceFilter, "sc")
            compare(changes, 0, "the owner is not asked to filter again")
        }
    }
}
