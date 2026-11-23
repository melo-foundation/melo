import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/downloads.js" as Dl

// A download under way shimmers its whole card or row, over it and see-through, and
// only then: no words, the item still takes its clicks.
Item {
    width: 400; height: 300
    Rectangle { id: row; width: 300; height: 40; radius: 6
                MouseArea { id: rowMa; anchors.fill: parent; property int clicks: 0; onClicked: clicks++ } }
    MediaTile { id: tile; y: 60; width: 160; title_: "t"; meta_: "artist" }
    TestCase {
        name: "DownloadShimmer"
        when: windowShown
        function shimmerIn(host) {
            for (let i = 0; i < host.children.length; ++i)
                if (host.children[i].objectName === "dlShimmer") return host.children[i]
            return null
        }
        function test_over_the_whole_item_while_downloading_and_gone_after() {
            Dl.pulse(row, "artist")
            compare(shimmerIn(row), null)
            Dl.pulse(row, "⁠artist")
            const sh = shimmerIn(row)
            verify(sh !== null)
            compare(sh.width, row.width)
            compare(sh.height, row.height)
            verify(sh.z > 0, "over the item")
            Dl.pulse(row, "⁠artist")
            let n = 0
            for (let i = 0; i < row.children.length; ++i) if (row.children[i].objectName === "dlShimmer") n++
            compare(n, 1, "one shimmer, however often the line changes")
            Dl.pulse(row, "artist")
            tryVerify(() => shimmerIn(row) === null, 1000, "gone once done")
        }
        function test_the_item_still_takes_its_clicks() {
            Dl.pulse(row, "⁠artist")
            rowMa.clicks = 0
            mouseClick(row, 20, 20)
            compare(rowMa.clicks, 1)
            Dl.pulse(row, "artist")
        }
        function test_a_card_builds_none_without_a_download() {
            compare(shimmerIn(tile), null)
        }
    }
}
