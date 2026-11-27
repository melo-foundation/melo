import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// The shared text field: face and edge by focus as each site drew them; `inputFocus`
// underline grows a line from the middle, ring falls back to the edge without a
// focusRing; `selection` and `textOnSelection` replace Qt's colours only when set.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_inputfield.qml
Item {
    id: root
    width: 400; height: 200

    InputField { id: f; x: 10; y: 10; width: 200; height: 28; textInput: fIn
        TextInput { id: fIn; anchors.fill: parent; text: "hello world" } }
    InputField { id: still; x: 10; y: 50; width: 200; height: 28; textInput: stillIn; focusRole: "button"; restRole: "button"
        TextInput { id: stillIn; anchors.fill: parent } }
    InputField { id: own; x: 10; y: 90; width: 200; height: 28; textInput: ownIn
        TextInput { id: ownIn; anchors.fill: parent; selectionColor: "#123456"; selectedTextColor: "#654321" } }
    TextInput { id: plain; x: 10; y: 130; width: 200; height: 20 }
    Item { id: elsewhere; x: 300; width: 10; height: 10; focus: true }

    TestCase {
        name: "InputField"
        when: windowShown
        property var savedP: null

        function initTestCase() { savedP = Object.assign({}, Theme.p) }
        function cleanup() {
            elsewhere.forceActiveFocus()
            delete Theme.ts.inputFocus; Theme.tsChanged()
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, savedP); Theme.pChanged()
            wait(20)
        }
        function setTs(k, v) { Theme.ts[k] = v; Theme.tsChanged(); wait(20) }
        function setP(k, v) { Theme.p[k] = v; Theme.pChanged(); wait(20) }
        function find(item, name) {
            for (const c of item.children) {
                if (c.objectName === name) return c
                const d = find(c, name); if (d) return d
            }
            return null
        }

        // edge (default): today's input → inputFocus face, border → borderStrong edge, no lines
        function test_edge_is_todays_field() {
            compare(Theme.inputFocusStyle, "edge")
            compare(f.role, "input"); compare(f.borderRole, "border"); compare(f.borderWidth, 1)
            verify(find(f, "inputFocusLine") === null)
            verify(find(f, "inputLine") === null)
            fIn.forceActiveFocus()
            compare(f.role, "inputFocus"); compare(f.borderRole, "borderStrong")
            elsewhere.forceActiveFocus()
            compare(f.role, "input"); compare(f.borderRole, "border")
        }
        // a site whose face does not change on focus keeps it
        function test_a_still_face_stays() {
            stillIn.forceActiveFocus()
            compare(still.role, "button"); compare(still.borderRole, "borderStrong")
        }
        // the focus outline takes inputFocus::edge where the theme sets one
        function test_the_focus_edge_is_inputFocus_edge() {
            Theme.p["@parts"] = true
            setP("inputFocus::edge", "#00ff00")
            fIn.forceActiveFocus(); wait(20)
            compare(f.borderColor, Qt.color("#00ff00"))
            stillIn.forceActiveFocus(); wait(20)
            compare(still.role, "button")
            compare(still.borderColor, Qt.color("#00ff00"))
            // the face's own ::edge does not hide it
            setP("button::edge", "#ff0000")
            setP("input::edge", "#ff0000")
            compare(still.borderColor, Qt.color("#00ff00"))
            fIn.forceActiveFocus(); wait(20)
            compare(f.borderColor, Qt.color("#00ff00"))
            elsewhere.forceActiveFocus(); wait(20)
            compare(still.borderColor, Qt.color("#ff0000"), "at rest: the face's own")
            compare(f.borderColor, Qt.color("#ff0000"))
            delete Theme.p["inputFocus::edge"]; Theme.pChanged(); wait(20)
            stillIn.forceActiveFocus(); wait(20)
            compare(still.borderColor, Qt.color("#ff0000"), "unset: as before")
        }

        // underline: the edge stays at rest; a 2 px line grows from the middle over motion.move
        function test_underline_grows_from_the_middle() {
            setTs("inputFocus", "underline")
            compare(Theme.inputFocusStyle, "underline")
            const line = find(f, "inputFocusLine")
            verify(line !== null)
            compare(line.width, 0); verify(!line.visible)
            compare(line.height, 2)
            fIn.forceActiveFocus()
            compare(f.borderRole, "border")
            compare(f.role, "inputFocus")
            wait(Math.max(16, Theme.motionMove / 3))
            verify(line.width > 0 && line.width < f.width, "midway: " + line.width)
            fuzzyCompare(line.x + line.width / 2, f.width / 2, 1)
            tryCompare(line, "width", f.width, Theme.motionMove + 500)
            compare(line.y + line.height, f.height)
            elsewhere.forceActiveFocus()
            tryCompare(line, "width", 0, Theme.motionMove + 500)
        }
        // the focus line is the accent until inputFocusLine is set
        function test_the_focus_line_follows_the_accent() {
            setTs("inputFocus", "underline")
            setP("accent", "#cc3333")
            fIn.forceActiveFocus()
            const line = find(f, "inputFocusLine")
            tryCompare(line, "width", f.width, Theme.motionMove + 500)
            compare(line.color, Qt.color("#cc3333"))
            setP("inputFocusLine", "#3366ff")
            compare(line.color, Qt.color("#3366ff"))
        }
        // the 1 px rest line is drawn only while inputLine is set, under any focus style
        function test_the_rest_line_is_set_or_none() {
            setTs("inputFocus", "underline")
            verify(find(f, "inputLine") === null, "unset: not built")
            setP("inputLine", "#808080")
            const l2 = find(f, "inputLine")
            verify(l2 !== null && l2.visible)
            compare(l2.height, 1); compare(l2.width, f.width)
            compare(l2.color, Qt.color("#808080"))
            setTs("inputFocus", "edge")
            const l3 = find(f, "inputLine")
            verify(l3 !== null && l3.visible)
            verify(find(f, "inputFocusLine") === null)
        }

        // ring without a focusRing role: the edge's borderStrong
        function test_ring_falls_back_to_the_edge() {
            setTs("inputFocus", "ring")
            fIn.forceActiveFocus()
            compare(f.borderRole, "borderStrong")
            verify(find(f, "inputFocusLine") === null)
        }

        // ring with a focusRing: the ring on any focus, the edge stays at rest
        function test_ring_draws_the_focus_ring() {
            setTs("inputFocus", "ring")
            setP("focusRing", "#ff8800")
            compare(f.focusStyle, "ring")
            fIn.forceActiveFocus(); wait(20)
            compare(f.borderRole, "border")
            compare(f.role, "inputFocus")
            const ring = find(f, "focusRing")
            verify(ring !== null)
            verify(ring.always)
            verify(ring.visible)
            elsewhere.forceActiveFocus(); wait(20)
            verify(!ring.visible)
        }

        // selection: Qt's own until the palette sets it
        function test_selection_is_qts_until_set() {
            compare(fIn.selectionColor, plain.selectionColor)
            compare(fIn.selectedTextColor, plain.selectedTextColor)
            setP("selection", "#ff00ff")
            setP("textOnSelection", "#00ffff")
            compare(fIn.selectionColor, Qt.color("#ff00ff"))
            compare(fIn.selectedTextColor, Qt.color("#00ffff"))
            delete Theme.p.selection; delete Theme.p.textOnSelection; Theme.pChanged(); wait(20)
            compare(fIn.selectionColor, plain.selectionColor)
        }
        // a site's own selection colours stay until the palette sets them
        function test_a_sites_own_selection_stays() {
            compare(ownIn.selectionColor, Qt.color("#123456"))
            compare(ownIn.selectedTextColor, Qt.color("#654321"))
            setP("selection", "#ff00ff")
            compare(ownIn.selectionColor, Qt.color("#ff00ff"))
            delete Theme.p.selection; Theme.pChanged(); wait(20)
            compare(ownIn.selectionColor, Qt.color("#123456"))
        }
    }
}
