import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/skeletonmodel.js" as SkeletonModel
import "../../src/qml/views"

// The shimmer clock runs while a skeleton is on screen and stops once none is:
// a view's placeholders removed into its delegate pool stop counting.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_skeletonclock.qml
Item {
    id: rootItem
    width: 900; height: 600

    ListModel { id: m }
    SearchView { id: sv; anchors.fill: parent; model: m; layout: "grid" }

    Item {
        id: host
        width: 100; height: 20
        Skeleton { id: lone; anchors.fill: parent; visible: false }
    }

    TestCase {
        name: "SkeletonClock"
        when: windowShown

        function cleanup() { m.clear(); lone.visible = false; host.visible = true; wait(400) }

        function idle() {
            tryCompare(SkeletonClock, "sweepers", 0, 2000)
            verify(!SkeletonClock.sweep.running, "the clock stops with nothing on screen")
        }

        function test_a_lone_skeleton_runs_the_clock_while_shown() {
            idle()
            lone.visible = true
            compare(SkeletonClock.sweepers, 1)
            verify(SkeletonClock.sweep.running)
            host.visible = false
            idle()
            host.visible = true
            verify(SkeletonClock.sweep.running, "back on screen, back on")
        }

        function test_placeholders_removed_into_the_pool_stop_the_clock_data() {
            return [{ tag: "grid", layout: "grid" }, { tag: "list", layout: "list" }]
        }
        function test_placeholders_removed_into_the_pool_stop_the_clock(data) {
            sv.layout = data.layout
            idle()
            SkeletonModel.addBlanks(m, 12)
            tryVerify(() => SkeletonClock.sweepers > 0, 2000, "placeholders on screen count in")
            verify(SkeletonClock.sweep.running)
            // the load came back empty: the placeholders fade out into the pool
            m.clear()
            idle()
            // and the pooled delegates count in again when reused
            SkeletonModel.addBlanks(m, 12)
            tryVerify(() => SkeletonClock.sweepers > 0, 2000, "reused placeholders count in")
            verify(SkeletonClock.sweep.running)
        }
    }
}
