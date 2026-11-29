import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// A window's heading in its title bar (windowHeading.fit "caps"): its capitals in the band above the
// two rules under it (light, then black), the rules whole and over everything in the bar; capitals the
// room cuts short in the band's middle.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner -import tests/qml/stubs -input tests/qml/tst_headingwords.qml
Item {
    id: root
    width: 400; height: 100
    Item {
        id: bar
        width: 400; height: 24
        HeadingWords { id: hw; anchors.fill: parent; leftMargin: 8; room: 300; ruleBelow: true; text: "Equalizer" }
        // a key cell reaching the bar's foot, as the close key does
        Rectangle { id: key; x: 360; width: 40; height: bar.height; color: "red" }
    }
    TestCase {
        name: "HeadingWords"; when: windowShown
        function init() {
            Theme.held = true
            Theme.ts.headerGrid = true; Theme.ts.windowHeading = { fit: "caps", gap: 3 }
            hw.room = 300
            Theme.tsChanged(); wait(50)
        }
        function cleanupTestCase() { delete Theme.ts.headerGrid; delete Theme.ts.windowHeading; Theme.tsChanged(); Theme.held = false }
        function ruleOf() { for (const c of hw.children) if (c.objectName === "titleRule") return c; return null }
        function words() { for (const c of hw.children) if (c.item && c.item.capH !== undefined) return c; return null }
        function test_the_rules_under_the_bar_are_whole_and_on_top() {
            const r = ruleOf()
            verify(r !== null && r.visible)
            compare(r.height, 2 * Theme.gridRule)
            compare(r.y + r.height, bar.height)
            compare(r.width, bar.width)
            // over the heading and over the key that reaches the bar's foot
            verify(hw.z > key.z, "the heading's rule draws over the bar's keys")
            const w = words()
            verify(r.z > w.z, "the rule draws over the words")
            // and the capitals stay above it
            const box = w.y + w.item.y + w.item.capTop + w.item.capH
            verify(box <= r.y + 0.01, "the capitals end at the rule: " + box + " vs " + r.y)
        }
        function test_filled_capitals_meet_the_rule() {
            hw.room = 1000; wait(30)
            const w = words(), r = ruleOf()
            fuzzyCompare(w.item.capH, bar.height - 2 * Theme.gridRule, 1e-6)
            fuzzyCompare(w.y + w.item.y + w.item.capTop, 0, 1e-6)
        }
        function test_short_capitals_sit_in_the_middle() {
            hw.room = 80; wait(30)
            const w = words()
            verify(w.item.capH < bar.height - 2 * Theme.gridRule - 1)
            const top = w.y + w.item.y + w.item.capTop
            const under = (bar.height - 2 * Theme.gridRule) - (top + w.item.capH)
            verify(Math.abs(top - under) <= 1, "over " + top + ", under " + under)
        }
    }
}
