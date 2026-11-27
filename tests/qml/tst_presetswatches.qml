import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/appearance"
import "../../src/qml/components/appearance/presetrows.js" as Rows

// A theme's presets as swatches: each draws its colours, the first largest, the
// current one marked; a click reports the id; no text on any swatch.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_presetswatches.qml
Item {
    id: root
    width: 400; height: 80
    property var picks: []
    property int adds: 0
    property var menus: []
    PresetSwatches {
        id: ps
        presets: [{ id: "dark", name: "Dark", mode: "dark", swatch: ["#202326", "#fcfcfc", "#3daee9"] },
                  { id: "midnight", name: "Midnight", mode: "dark", swatch: ["#0d1626", "#e0e8ff", "#4a9eff", "#7aa2f7"] },
                  { id: "rose", name: "Rose", mode: "dark", swatch: ["#2a1a20"] }]
        current: "dark"
        onPicked: (id) => root.picks.push(id)
        onAddRequested: root.adds++
        onMenuRequested: (id, from, point) => root.menus.push(id)
    }

    // a theme's lists, as ThemeBackend hands them over, and rows bound to them
    QtObject {
        id: worn
        property var colourPresets: []
        property var transparencyPresets: []
        property bool transparencyCustom: false
    }
    Item {
        id: modeRow
        visible: Rows.modeShown(worn.colourPresets)
    }
    Item {
        id: lightRow
        visible: Rows.swatchesShown(Rows.listOf(worn.colourPresets, "light", null))
    }
    Item {
        id: glassRow
        visible: Rows.glassShown(worn.transparencyPresets, worn.transparencyCustom)
    }

    TestCase {
        name: "PresetSwatches"
        when: windowShown
        function init() { root.picks = []; root.adds = 0; root.menus = []; ps.current = "dark"; ps.canAdd = false; ps.columns = 0 }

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

        // nothing to choose, no row: a Solid-only theme hides Transparency, one with three
        // shows it; one swatch a kind hides its row; switching themes flips each at once
        function test_rows_with_one_choice_hide() {
            const solidOnly = { colours: [{ id: "light", mode: "light" }, { id: "dark", mode: "dark" }],
                                glass: [{ id: "solid", name: "Solid" }] }
            const modern = { colours: [{ id: "system", mode: "desktop" }, { id: "dark", mode: "dark" },
                                       { id: "rose", mode: "dark" }, { id: "light", mode: "light" }, { id: "paper", mode: "light" }],
                             glass: [{ id: "solid", name: "Solid" }, { id: "frosted", name: "Frosted" }, { id: "clear", name: "Clear" }] }
            const wear = (t) => { worn.colourPresets = t.colours; worn.transparencyPresets = t.glass }
            wear(solidOnly)
            verify(!glassRow.visible, "Solid only: no Transparency row")
            verify(!lightRow.visible, "one light swatch: no Light row")
            verify(modeRow.visible, "light and dark: Mode stays")
            wear(modern)
            verify(glassRow.visible, "three transparencies: the row")
            verify(lightRow.visible)
            verify(modeRow.visible)
            wear(solidOnly)
            verify(!glassRow.visible, "back to Solid only, live")
            worn.transparencyCustom = true
            verify(glassRow.visible, "a Custom transparency keeps the way back")
            worn.transparencyCustom = false
            wear({ colours: [{ id: "a", mode: "dark" }, { id: "b", mode: "dark" }], glass: [] })
            verify(!modeRow.visible, "one kind: no Mode")
            verify(!glassRow.visible)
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

        function addButton() {
            for (const c of ps.children) if (c.objectName === "addSwatch") return c
            return null
        }
        // the + sits after the swatches only while asked for, and its room goes with it
        function test_add_shown_only_when_asked() {
            const a = addButton()
            verify(a !== null)
            verify(!a.visible)
            const s0 = swatches()
            const w = s0.length * s0[0].width + (s0.length - 1) * ps.spacing
            tryCompare(ps, "width", w)
            ps.canAdd = true
            verify(a.visible)
            const s = swatches()
            verify(a.x > s[s.length - 1].x)
            compare(a.width, s[0].width); compare(a.height, s[0].height)
            tryCompare(ps, "width", w + a.width + ps.spacing)
            compare(texts(a), 0)
        }
        // past `columns` cells the swatches wrap, the + with them
        function test_wraps_past_columns() {
            const s = swatches()
            const one = s[0].height
            ps.canAdd = true
            ps.columns = 2
            compare(ps.width, 2 * s[0].width + ps.spacing)
            tryCompare(ps, "height", 2 * one + ps.spacing)
            compare(s[2].y, s[0].y + one + ps.spacing)
            compare(addButton().y, s[2].y)
            ps.columns = 0
            tryCompare(ps, "height", one)
        }
        function test_add_click_asks_and_picks_nothing() {
            ps.canAdd = true
            waitForRendering(ps)
            mouseClick(addButton())
            compare(root.adds, 1)
            compare(root.picks, [])
        }
        function test_right_click_asks_for_the_menu_not_a_pick() {
            const s = swatches()
            mouseClick(s[2], s[2].width / 2, s[2].height / 2, Qt.RightButton)
            compare(root.menus, ["rose"])
            compare(root.picks, [])
        }
    }

    // a row lists its Custom swatch last and marks it while picked; a click on it wears it
    TestCase {
        name: "PresetRowsCustom"
        readonly property var colours: [{ id: "dark", name: "Dark", mode: "dark", swatch: ["#202326"] },
                                        { id: "light", name: "Light", mode: "light", swatch: ["#eff0f1"] }]
        property var calls: []
        function backend(picked) {
            const t = this
            return { lightPick: "light", darkPick: "dark", wornColour: "dark",
                     colourCustoms: { dark: { id: "custom", name: "Custom", mode: "dark", swatch: ["#ff0000"], picked: picked } },
                     pickCustomColours: (row) => t.calls.push("custom:" + row),
                     pickColour: (kind, id) => t.calls.push(kind + ":" + id) }
        }
        function init() { calls = [] }

        function test_custom_is_last_in_its_row_only() {
            const tb = backend(true)
            compare(Rows.listOf(colours, "dark", tb.colourCustoms).map(p => p.id), ["dark", "custom"])
            compare(Rows.listOf(colours, "light", tb.colourCustoms).map(p => p.id), ["light"])
            compare(Rows.listOf(colours, "dark").map(p => p.id), ["dark"])
        }
        function test_picked_custom_is_the_rows_pick() {
            let tb = backend(true)
            compare(Rows.pickOf(tb, "dark"), "custom")
            compare(Rows.shown(Rows.listOf(colours, "dark", tb.colourCustoms), "custom"), "Custom")
            compare(Rows.pickOf(tb, "light"), "light")
            tb = backend(false)
            compare(Rows.pickOf(tb, "dark"), "dark")
            compare(Rows.shown(colours, "dark"), "Dark")
        }
        function test_click_on_custom_wears_it() {
            const tb = backend(false)
            const list = Rows.listOf(colours, "dark", tb.colourCustoms)
            Rows.pick(tb, "dark", list, "custom")
            Rows.pick(tb, "dark", list, "dark")
            compare(calls, ["custom:dark", "dark:dark"])
        }
        // the theme editor's one list carries the Custom Settings shows for the worn row
        function test_editor_offers_the_worn_rows_custom() {
            let tb = backend(true)
            compare(Rows.wornCustom(tb, colours).name, "Custom")
            verify(Rows.wornCustom(tb, colours).picked)
            tb = backend(false)
            compare(Rows.wornCustom(tb, colours).mode, "dark")
            tb.wornColour = "light"
            compare(Rows.wornCustom(tb, colours), null)
            tb.colourCustoms = { "": { id: "custom", name: "Custom", mode: "", picked: false } }
            compare(Rows.wornCustom(tb, colours).mode, "")
            tb.colourCustoms = {}
            compare(Rows.wornCustom(tb, colours), null)
        }
    }
}
