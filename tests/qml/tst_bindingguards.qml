import QtQuick
import QtTest

// What melo's Qt patches must keep (patches/qtdeclarative-6.12.0-guard-dedupe.patch and
// -root-id-guard.patch): a binding re-runs for every property it read however often it
// read it, an id of another object still clears its readers when that object dies, and
// readers of the root's id still follow the root's properties. Passes on stock Qt too.
Item {
    id: top
    width: 200; height: 200
    property real v: 1

    Item {
        id: child
        width: 10
        // reads the root id: no guard on the id with the patch, its property still has one
        property real twice: top.v * 2
    }
    Item { id: doomed; width: 7 }
    property real doomedW: doomed ? doomed.width : -1

    Item { id: a; property real x2: 1 }
    Item { id: b; property real x2: 100 }
    property bool flag: false
    // the same property read three times, and a read set that changes between runs
    property real sum: a.x2 + a.x2 + (flag ? b.x2 : a.x2)
    readonly property var runs: ({ n: 0 })
    property real counted: { runs.n++; return a.x2 + a.x2 }

    property Item held: null
    property real heldW: held ? held.width : -1

    Component {
        id: sub
        Item {
            id: subRoot
            property real p: 3
            Item { id: subChild; property real q: subRoot.p + 1 }
            property real q: subChild.q
        }
    }

    TestCase {
        name: "BindingGuards"

        function test_root_id_readers_follow_the_root() {
            compare(child.twice, 2)
            top.v = 4
            compare(child.twice, 8)
        }

        function test_another_id_clears_when_destroyed() {
            compare(top.doomedW, 7)
            doomed.destroy()
            tryCompare(top, "doomedW", -1)
        }

        function init() { a.x2 = 1; b.x2 = 100; top.flag = false }

        function test_repeated_reads_still_update() {
            compare(top.sum, 3)
            a.x2 = 2
            compare(top.sum, 6)
            top.flag = true
            compare(top.sum, 104)
            b.x2 = 200
            compare(top.sum, 204)
            a.x2 = 3
            compare(top.sum, 206)
            top.flag = false
            compare(top.sum, 9)
            b.x2 = 1   // no longer read
            compare(top.sum, 9)
            a.x2 = 5
            compare(top.sum, 15)
        }

        function test_one_run_per_change() {
            const before = top.runs.n
            a.x2 = 11
            compare(top.counted, 22)
            compare(top.runs.n, before + 1)
        }

        function test_a_destroyed_object_clears_its_readers() {
            const o = Qt.createQmlObject("import QtQuick; Item { width: 9 }", top)
            top.held = o
            compare(top.heldW, 9)
            o.width = 12
            compare(top.heldW, 12)
            o.destroy()
            tryCompare(top, "heldW", -1)
        }

        function test_a_built_component_reads_its_root() {
            const o = sub.createObject(top)
            compare(o.q, 4)
            o.p = 10
            compare(o.q, 11)
            o.destroy()
            wait(0)
        }
    }
}
