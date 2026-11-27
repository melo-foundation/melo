import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components/appearance"

// A segment per option, the value's active, a click reports its value, and a
// new list of as many options keeps every segment.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_segmentpick.qml
Item {
    width: 400; height: 60
    property var picks: []
    SegmentPick {
        id: s
        key: "glass"
        value: "solid"
        onPicked: (v) => picks.push(v)
    }

    TestCase {
        name: "SegmentPick"
        when: windowShown
        function init() {
            s.options = [{ value: "solid", label: "Solid" }, { value: "frosted", label: "Frosted" },
                         { value: "clear", label: "Clear" }]
            s.value = "solid"; picks = []
            waitForPolish(s)
        }
        function segs() {
            const out = []
            function walk(i) { for (const c of i.children) { if (c.objectName.startsWith("glass:")) out.push(c); walk(c) } }
            walk(s); return out
        }

        function test_a_segment_per_option_in_order() {
            const g = segs()
            compare(g.map(x => x.objectName), ["glass:solid", "glass:frosted", "glass:clear"])
            compare(g.map(x => x.label), ["Solid", "Frosted", "Clear"])
            verify(g[0].active); verify(!g[1].active); verify(!g[2].active)
        }

        function test_click_reports_the_value() {
            const g = segs()
            mouseClick(g[2])
            compare(picks, ["clear"])
            s.value = "clear"
            verify(g[2].active); verify(!g[0].active)
        }

        function test_a_new_list_of_as_many_keeps_the_segments() {
            const before = segs()
            s.options = [{ value: "opaque", label: "Opaque" }, { value: "frosted", label: "Frosted" },
                         { value: "clear", label: "Clear" }]
            const after = segs()
            for (let i = 0; i < 3; ++i) verify(after[i] === before[i], "segment " + i + " was rebuilt")
            compare(after[0].objectName, "glass:opaque")
            compare(after[0].label, "Opaque")
        }

        function test_a_shorter_list_drops_the_last_segment() {
            s.options = [{ value: "opaque", label: "Opaque" }, { value: "frosted", label: "Frosted" }]
            s.value = "frosted"
            const g = segs()
            compare(g.map(x => x.objectName), ["glass:opaque", "glass:frosted"])
            verify(g[1].active)
        }
        // headerGrid with framed toggles: the segments are ruled cells, each sharing its neighbour's
        // rule and as tall as a button; unset, they stand apart
        function test_ruled_cells_share_their_rules() {
            const was = { g: Theme.ts.headerGrid, t: Theme.ts.toggles }
            Theme.ts.toggles = "button"; Theme.tsChanged(); wait(30)
            waitForPolish(s)
            compare(segs()[1].x - (segs()[0].x + segs()[0].width), Theme.gap(2))
            Theme.ts.headerGrid = true; Theme.tsChanged(); wait(30)
            waitForPolish(s)
            const g = segs()
            verify(Theme.gridRule > 0)
            for (let i = 1; i < g.length; ++i) fuzzyCompare(g[i].x, g[i - 1].x + g[i - 1].width - Theme.gridRule, 0.001)
            for (const x of g) compare(x.height, Theme.btnH)
            if (was.g === undefined) delete Theme.ts.headerGrid; else Theme.ts.headerGrid = was.g
            if (was.t === undefined) delete Theme.ts.toggles; else Theme.ts.toggles = was.t
            Theme.tsChanged(); wait(30)
        }
    }
}
