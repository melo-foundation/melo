import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components/appearance"

// Light · Dark · Auto: the value's segment active, a click reports its mode;
// the selection draws in segmentActive, the accent until set.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_modesegment.qml
Item {
    width: 300; height: 60
    property var picks: []
    ModeSegment { id: m; value: "auto"; onPicked: (v) => picks.push(v) }

    TestCase {
        name: "ModeSegment"
        when: windowShown
        function init() { m.value = "auto"; picks = [] }
        function segs() {
            const out = []
            function walk(i) { for (const c of i.children) { if (c.objectName.startsWith("mode:")) out.push(c); walk(c) } }
            walk(m); return out
        }

        function test_three_segments_in_order() {
            const s = segs()
            compare(s.map(x => x.objectName), ["mode:light", "mode:dark", "mode:auto"])
            compare(s.map(x => x.label), ["Light", "Dark", "Auto"])
            verify(s[2].active); verify(!s[0].active); verify(!s[1].active)
        }

        function pill() {
            function walk(i) {
                for (const c of i.children) {
                    if (c.role === "segmentActive" || c.role === "accent") return c
                    const d = walk(c); if (d) return d
                }
                return null
            }
            return walk(m)
        }
        function test_the_selection_draws_in_segmentActive() {
            const p = pill()
            verify(p !== null)
            const before = Object.assign({}, Theme.p)
            Theme.p.accent = "#cc3333"; Theme.pChanged(); wait(20)
            compare(p.color, Qt.color("#cc3333"), "unset: the accent")
            Theme.p.segmentActive = "#00ff00"; Theme.pChanged(); wait(20)
            compare(p.role, "segmentActive")
            compare(p.color, Qt.color("#00ff00"))
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before); Theme.pChanged(); wait(20)
        }

        function test_click_reports_the_mode() {
            const s = segs()
            mouseClick(s[1])
            compare(picks, ["dark"])
            m.value = "dark"
            verify(s[1].active); verify(!s[2].active)
        }
    }
}
