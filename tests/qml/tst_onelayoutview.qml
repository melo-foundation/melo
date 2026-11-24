import QtQuick
import QtTest
import "../../src/qml/views"

// A page builds delegates only in the view its layout shows; switching the
// layout fills the other view within the frame that shows it.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_onelayoutview.qml
Item {
    id: rootItem
    width: 700; height: 500

    ListModel { id: m }
    SearchView { id: sv; anchors.fill: parent; model: m; layout: "grid" }

    TestCase {
        name: "OneLayoutView"
        when: windowShown

        function initTestCase() {
            for (let i = 0; i < 40; i++)
                m.append({ vid: "v" + i, title: "Title " + i, channel: "Channel", duration: 200, thumbnail: "" })
        }
        function views() {
            const out = []
            const walk = (it) => { for (const c of it.children) { if ("reuseItems" in c && "cacheBuffer" in c) out.push(c); walk(c) } }
            walk(sv)
            return out
        }
        function shown(want) { return views().filter((v) => v.visible === want) }

        function test_only_the_shown_view_builds() {
            tryVerify(() => shown(true).length === 1 && shown(true)[0].count === 40)
            const hidden = shown(false)
            verify(hidden.length >= 1)
            for (const v of hidden) compare(v.count, 0, "the hidden view holds no rows")
        }

        function test_switch_fills_in_the_same_frame() {
            sv.layout = "list"
            // no wait: the view the switch shows is filled before the next frame is drawn
            const now = shown(true)
            compare(now.length, 1)
            compare(now[0].count, 40)
            waitForRendering(sv)
            verify(now[0].contentItem.children.length > 1, "delegates built")
            for (const v of shown(false)) compare(v.count, 0)
            sv.layout = "grid"
            compare(shown(true)[0].count, 40)
        }
    }
}
