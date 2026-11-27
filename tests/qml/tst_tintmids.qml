import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// A tint's colours between its ends: its stops, its theme code, and the row that adds and takes them.
Item {
    id: root
    width: 320; height: 200

    // the colour picker as FillOptionRows reads it, its mid buttons as ColorPicker's
    QtObject {
        id: editor
        property string sourceMode: "tint"
        property var stOwn: ({ dark: "#000000", light: "#ffffff" })
        property var endEdit: null
        function optionOf(name) { return 0 }
        function setOption(name, v) { }
        function tintEnd(name) { return stOwn[name] }
        function editEnd(e) { endEdit = e }
        function addTintMid() {
            const m = Theme.tintMids(stOwn), n = m.length + 3
            const o = Object.assign({}, stOwn); o.mids = m.concat([Theme.tintRampAt(stOwn, (m.length + 1) / (n - 1)).toString()]); stOwn = o
        }
        function removeTintMid() {
            const m = Theme.tintMids(stOwn), o = Object.assign({}, stOwn)
            if (m.length > 1) o.mids = m.slice(0, -1); else delete o.mids
            stOwn = o
        }
    }
    FillOptionRows { id: rows; width: 300; editor: editor }

    TestCase {
        name: "TintMids"
        when: windowShown
        function hexes(cs) { return cs.map(c => Qt.color(c).toString()) }

        function test_two_ends_draw_as_before() {
            compare(Theme.filterColours("tint", { dark: "#000000", light: "#ffffff" }, true).length, 0)
        }
        function test_stops_darker_end_first() {
            compare(hexes(Theme.filterColours("tint", { dark: "#000080", mids: ["#ff8000"], light: "#ffffe0" }, true)),
                    ["#000080", "#ff8000", "#ffffe0"])
            // a light dark end turns the whole ramp round, the colours between with it
            compare(hexes(Theme.filterColours("tint", { dark: "#ffffe0", mids: ["#ff8000", "#008000"], light: "#000080" }, true)),
                    ["#000080", "#008000", "#ff8000", "#ffffe0"])
        }
        function test_code_round_trip() {
            const entry = { layers: [{ colour: "#1a1a1a" }, { source: "tint", params: { dark: "text", mids: ["#ff8000", "accent"], light: "#ffffe0" } }] }
            const code = Theme.entryToCode(entry)
            verify(code.indexOf("k4") >= 0, code)
            const back = Theme.layersOf(Theme.codeToEntry(code))[1], own = Theme.styledOf(back).own
            compare(own.dark, "text")
            compare(own.mids, ["#ff8000", "accent"])
            compare(own.light, "#ffffe0")
            compare(Theme.entryToCode(Theme.codeToEntry(code)), code)
            // a two-colour code reads as it always has
            const two = Theme.styledOf(Theme.layersOf(Theme.codeToEntry(Theme.entryToCode(
                { layers: [{ colour: "#1a1a1a" }, { source: "tint", params: { dark: "text", light: "window" } }] })))[1]).own
            verify(two.mids === undefined)
        }
        function test_a_new_colour_between_is_the_ramp_there() {
            const mid = Theme.tintRampAt({ dark: "#000000", light: "#ffffff" }, 0.5)
            const ends = Theme.tintRampAt({ dark: "#000000", light: "#ffffff" }, 0)
            compare(ends.toString(), "#000000")
            // OKLab's middle of black and white: lightness one half, a mid grey
            verify(Math.abs(mid.r - mid.g) < 0.01 && mid.r > 0.35 && mid.r < 0.45, mid.toString())
        }
        function test_the_row_adds_and_takes() {
            const add = findChild(rows, "tintMidAdd"), take = findChild(rows, "tintMidRemove")
            verify(add !== null && take !== null)
            verify(add.visible); verify(!take.visible)
            editor.addTintMid(); editor.addTintMid()
            wait(30)
            compare(Theme.tintMids(editor.stOwn).length, 2)
            verify(take.visible)
            const sw = findChild(rows, "tintMid_1")
            verify(sw !== null)
            mouseClick(sw)
            compare(editor.endEdit.name, "mid"); compare(editor.endEdit.index, 1)
            editor.removeTintMid(); editor.removeTintMid()
            verify(editor.stOwn.mids === undefined)
        }
    }
}
