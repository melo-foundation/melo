import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/downloads.js" as Dl

Item {
    width: 400; height: 300
    Rectangle { id: row; width: 300; height: 40; radius: 6
                MouseArea { id: rowMa; anchors.fill: parent; property int clicks: 0; onClicked: clicks++ } }
    MediaTile { id: tile; y: 60; width: 160; title_: "t"; meta_: "artist" }
    MediaTile { id: checked; x: 200; y: 60; width: 160; title_: "t"; meta_: "artist" }
    QtObject {
        id: fakeSidecar
        property bool ready: false
        signal notified(string method, var params)
        function rpc(method, params, cb) { }
    }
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
        function test_shimmers_share_one_gradient() {
            Dl.pulse(row, "\u2060artist")
            checked.videoId = "shared"
            Downloads.noteChecking({ ids: ["shared"], on: true })
            tryVerify(() => shimmerIn(checked) !== null)
            const a = shimmerIn(row), b = shimmerIn(checked)
            const sweepOf = (sh) => { for (const c of sh.children) if (c.gradient) return c.gradient; return null }
            verify(sweepOf(a) !== null)
            compare(sweepOf(a), sweepOf(b))
            compare(sweepOf(a), SkeletonClock.overlayGradient)
            Dl.pulse(row, "artist")
            Downloads.noteChecking({ ids: ["shared"], on: false })
            checked.videoId = ""
        }

        function test_checking_clears_on_remove_and_on_a_restart() {
            const was = Downloads.backend
            Downloads.backend = fakeSidecar
            try {
                Downloads.noteChecking({ ids: ["gone", "kept"], on: true })
                fakeSidecar.notified("library/delta", { tracks: { upsert: [], remove: ["gone"] } })
                compare(Object.keys(Downloads.checking), ["kept"])
                fakeSidecar.ready = true
                compare(Object.keys(Downloads.checking), [])
            } finally {
                Downloads.checking = ({})
                Downloads.backend = was
            }
        }

        function test_a_card_shimmers_while_its_add_is_checked() {
            Downloads.noteChecking({ ids: ["chk"], on: true })
            compare(shimmerIn(checked), null, "not before its id is the card's")
            checked.videoId = "chk"
            tryVerify(() => shimmerIn(checked) !== null)
            compare(shimmerIn(tile), null, "only the card checked")
            Downloads.noteChecking({ ids: ["chk"], on: false })
            tryVerify(() => shimmerIn(checked) === null, 1000)
            Downloads.noteChecking({ ids: ["chk"], on: true })
            tryVerify(() => shimmerIn(checked) !== null)
            Downloads.noteChecking({ ids: ["chk"], on: false })
            tryVerify(() => shimmerIn(checked) === null, 1000)
        }
    }
}
