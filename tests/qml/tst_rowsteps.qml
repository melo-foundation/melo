import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/views"

// A list row's height, thumbnail and words step at one width: a thumbnail stepping on its content's
// width steps a row inset after the height, and a window widened through that band shows tall rows
// with small thumbnails.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_rowsteps.qml
Item {
    id: root
    width: 700; height: 600

    function rpc(method, params, cb) {}
    HomeView { id: hv; width: root.width; height: root.height; layout: "list"; rpc: root.rpc }

    TestCase {
        name: "RowSteps"
        when: windowShown

        function all(test) {
            const out = []
            ;(function walk(it) { if (test(it)) out.push(it); for (let i = 0; i < it.children.length; i++) walk(it.children[i]) })(hv)
            return out
        }
        function firstRow() {
            return all((it) => it.themeElement === "listRow" && it.visible && it.model && it.model.vid === "vid0000001x")[0]
        }
        function thumbOf(r) {
            let t = null
            ;(function walk(it) { if (!t && it !== r && it.picture !== undefined && it.shimmer !== undefined) t = it
                                  for (let i = 0; i < it.children.length; i++) walk(it.children[i]) })(r)
            return t
        }

        function test_height_and_thumbnail_step_at_one_width() {
            hv.flow = null
            hv.handleBatch([1, 2, 3].map((i) => ({ id: "vid000000" + i + "x", title: "T" + i, channel: "C",
                                                   duration: 60, thumbnail: "" })), "")
            wait(50)
            verify(Theme.inset("row", "left") + Theme.rowInset("right", 0) > 0, "the row has insets")
            let tallAt = -1, bigAt = -1
            for (let w = 700; w <= 900; ++w) {
                root.width = w
                const r = firstRow(); verify(r, "a row at " + w)
                const t = thumbOf(r); verify(t, "a thumbnail at " + w)
                const tall = r.height > Theme.sp(52) + Theme.rowLead + 0.5
                const big = t.width > Theme.art(64) + 0.5
                if (tall && tallAt < 0) tallAt = w
                if (big && bigAt < 0) bigAt = w
                compare(big, tall, "window " + w + ": height " + r.height + ", thumbnail " + t.width)
            }
            verify(tallAt > 0, "the rows step inside the sweep")
            compare(bigAt, tallAt)
        }
    }
}
