import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/appearance"

// A theme's presets as swatches: each draws its colours, the first largest, the
// current one marked; a click reports the id; no text on any swatch.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_presetswatches.qml
Item {
    id: root
    width: 400; height: 80
    property var picks: []
    PresetSwatches {
        id: ps
        presets: [{ id: "dark", name: "Dark", mode: "dark", swatch: ["#202326", "#fcfcfc", "#3daee9"] },
                  { id: "midnight", name: "Midnight", mode: "dark", swatch: ["#0d1626", "#e0e8ff", "#4a9eff", "#7aa2f7"] },
                  { id: "rose", name: "Rose", mode: "dark", swatch: ["#2a1a20"] }]
        current: "dark"
        onPicked: (id) => root.picks.push(id)
    }

    TestCase {
        name: "PresetSwatches"
        when: windowShown
        function init() { root.picks = []; ps.current = "dark" }

        function swatches() {
            const out = []
            function walk(i) { for (const c of i.children) { if (c.objectName.startsWith("swatch:")) out.push(c); walk(c) } }
            walk(ps); return out
        }
        function texts(item) {
            let n = 0
            function walk(i) { for (const c of i.children) { if (String(c).indexOf("Text") >= 0) n++; walk(c) } }
            walk(item); return n
        }
        function colours(item) {
            const out = []
            function walk(i) { for (const c of i.children) { if (c.objectName === "swatchColour") out.push(c); walk(c) } }
            walk(item); return out
        }

        function test_one_swatch_a_preset_in_order() {
            const s = swatches()
            compare(s.length, 3)
            compare(s.map(x => x.objectName), ["swatch:dark", "swatch:midnight", "swatch:rose"])
        }

        function test_click_reports_the_id_and_does_not_mark_itself() {
            const s = swatches()
            mouseClick(s[1])
            compare(root.picks, ["midnight"])
            verify(s[0].current); verify(!s[1].current)   // the owner moves `current`
            ps.current = "midnight"
            verify(s[1].current); verify(!s[0].current); verify(!s[2].current)
        }

        function test_the_first_colour_is_largest() {
            const c = colours(swatches()[1])
            compare(c.length, 4)
            verify(Qt.colorEqual(c[0].color, "#0d1626"))
            for (let i = 1; i < c.length; ++i)
                verify(c[0].width * c[0].height > c[i].width * c[i].height)
            compare(colours(swatches()[2]).length, 1)
        }

        function test_no_text_on_a_swatch() {
            for (const s of swatches()) compare(texts(s), 0)
            compare(texts(ps), 0)
        }

        function test_name_is_the_tooltip() {
            compare(swatches()[1].tip, "Midnight")
        }
    }
}
