import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/views"

// Home's feed outlives the page: a Home page destroyed leaves its rows, chips, continuation
// and place in a HomeFeedStore, and the next Home page shows them without fetching.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_homefeedstore.qml
Item {
    id: root
    width: 900; height: 600

    HomeFeedStore { id: feedStore }
    Component { id: homeComp; HomeView { anchors.fill: parent; layout: "grid"; store: feedStore } }
    // a sidecar that counts what is asked of it and answers nothing
    QtObject { id: sidecar; property bool ready: false; property int calls: 0; function rpc(m, p, cb) { calls++ } }

    TestCase {
        name: "HomeFeedStore"
        when: windowShown

        function row(i) { return { id: "v" + i, title: "Title " + i, channel: "Channel", duration: 100 + i, thumbnail: "" } }

        function test_a_rebuilt_page_shows_the_same_feed() {
            const hv = createTemporaryObject(homeComp, root)
            if (hv.ytMusic) skip("the YouTube home is what this checks")
            hv.loadedOnce = true
            const rows = []; for (let i = 0; i < 60; i++) rows.push(row(i))
            hv.handleBatch(rows, "CONT-1")
            hv.applyChips([{ text: "All", token: "", isSelected: false }, { text: "Music", token: "T-music", isSelected: true }])
            hv.activeChipToken = "T-music"
            waitForRendering(hv)
            // its place: scrolled down
            let grid = null
            ;(function walk(it) { if (!grid && "cellWidth" in it && "reuseItems" in it && it.visible) grid = it; for (let i = 0; i < it.children.length; i++) walk(it.children[i]) })(hv)
            grid.contentY = 400
            hv.saveFeed()
            verify(feedStore.saved !== null, "saved")
            hv.destroy(); wait(50)

            const calls = sidecar.calls
            const again = createTemporaryObject(homeComp, root)
            compare(again.loadedOnce, true, "shown from the store")
            compare(again.contentCount, 60)
            compare(again.continuation, "CONT-1")
            compare(again.activeChipToken, "T-music")
            compare(sidecar.calls, calls, "nothing fetched")
            waitForRendering(again)
            again.placeRestored()
            let g2 = null
            ;(function walk(it) { if (!g2 && "cellWidth" in it && "reuseItems" in it && it.visible) g2 = it; for (let i = 0; i < it.children.length; i++) walk(it.children[i]) })(again)
            compare(Math.round(g2.contentY), 400, "the same place")
        }

        function test_a_page_still_loading_keeps_nothing() {
            const hv = createTemporaryObject(homeComp, root)
            hv.loadedOnce = true
            hv.loadingMain = true
            hv.saveFeed()
            compare(feedStore.saved, null)
        }

        function test_an_empty_feed_comes_back_settled() {
            feedStore.saved = null
            const hv = createTemporaryObject(homeComp, root)
            if (hv.ytMusic) skip("the YouTube home is what this checks")
            hv.loadedOnce = true
            hv.saveFeed()
            verify(feedStore.saved !== null, "an empty feed is kept")
            hv.destroy(); wait(20)
            const again = createTemporaryObject(homeComp, root)
            compare(again.contentCount, 0)
            verify(again.settle(), "no rows: nothing to wait for")
        }

        function test_another_source_or_identity_is_not_restored() {
            const hv = createTemporaryObject(homeComp, root)
            hv.loadedOnce = true
            hv.handleBatch([row(1), row(2)], "")
            // destroyed, it leaves its feed; then the identity or the source changes
            hv.destroy(); wait(20)
            verify(feedStore.saved !== null)
            feedStore.saved = Object.assign({}, feedStore.saved, { key: "someone else" })
            const again = createTemporaryObject(homeComp, root)
            compare(again.loadedOnce, false)
            compare(again.contentCount, 0)
        }
    }
}
