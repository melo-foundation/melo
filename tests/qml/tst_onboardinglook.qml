import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// First run's look rows over a stand-in ThemeBackend: the built-ins as tiles,
// Mode only on a theme with both kinds, Transparency only on a theme with
// presets, and the room every row needs kept when a theme has fewer.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_onboardinglook.qml
Item {
    id: root
    width: 420; height: 700

    QtObject {
        id: tb
        readonly property var looks: ({
            modern: { colours: [{ id: "system", name: "System", mode: "desktop", swatch: ["#202020"] },
                                { id: "dark", name: "Dark", mode: "dark", swatch: ["#202326"] },
                                { id: "light", name: "Light", mode: "light", swatch: ["#fcfcfc"] }],
                      glass: [{ id: "solid", name: "Solid" }, { id: "frosted", name: "Frosted" }],
                      light: "light", dark: "dark", glassPick: "solid" },
            hifi: { colours: [{ id: "amber", name: "Amber", mode: "dark", swatch: ["#100800"] },
                              { id: "blue-vfd", name: "Blue VFD", mode: "dark", swatch: ["#000810"] }],
                    glass: [], light: "amber", dark: "amber", glassPick: "" },
            gel: { colours: [{ id: "aqua", name: "Aqua", mode: "light", swatch: ["#e0f0ff"] },
                             { id: "aqua-dark", name: "Aqua Dark", mode: "dark", swatch: ["#102030"] }],
                   glass: [{ id: "opaque", name: "Opaque" }, { id: "frosted", name: "Frosted" }],
                   light: "aqua", dark: "aqua-dark", glassPick: "opaque" }
        })
        property var themes: [{ id: "gel", name: "Gel", builtIn: true },
                              { id: "hifi", name: "Hi-Fi", builtIn: true },
                              { id: "modern", name: "Modern", builtIn: true },
                              { id: "custom-aqua", name: "Translucent Aqua", builtIn: false }]
        property string activeId: "modern"
        property string colourMode: "auto"
        property var colourPresets: looks.modern.colours
        property var transparencyPresets: looks.modern.glass
        property string lightPick: "light"
        property string darkPick: "dark"
        readonly property string wornColour: colourMode === "light" ? lightPick : darkPick
        property string wornTransparency: "solid"
        property bool colourCustom: false
        property bool transparencyCustom: false
        property var calls: []
        function setActive(id) {
            calls.push("setActive " + id)
            const l = looks[id]
            activeId = id
            colourPresets = l.colours; transparencyPresets = l.glass
            lightPick = l.light; darkPick = l.dark; wornTransparency = l.glassPick
        }
        function pickColour(kind, id) {
            calls.push("pickColour " + kind + " " + id)
            if (kind === "light") lightPick = id; else darkPick = id
        }
        function pickTransparency(id) { calls.push("pickTransparency " + id); wornTransparency = id }
        function themeResolved(id) { return ({ palette: ({}), settings: ({}) }) }
    }

    OnboardingLook {
        id: look
        width: 380
        backend: tb
    }

    TestCase {
        name: "OnboardingLook"
        when: windowShown
        function init() {
            tb.setActive("modern"); tb.colourMode = "auto"; tb.transparencyCustom = false; tb.calls = []
            waitForPolish(look)
        }

        function find(name, from) {
            let hit = null
            function walk(i) { for (const c of i.children) { if (c.objectName === name) { hit = c; return } walk(c); if (hit) return } }
            walk(from || look); return hit
        }
        // ten swatches wrap beside the label instead of squeezing it
        function test_many_swatches_keep_the_label() {
            const many = []
            for (let i = 0; i < 10; i++) many.push({ id: "d" + i, name: "D" + i, mode: "dark", swatch: ["#101010"] })
            tb.colourPresets = many.concat([{ id: "light", name: "Light", mode: "light", swatch: ["#fcfcfc"] }])
            waitForPolish(look)
            const row = find("presetRow:dark")
            verify(row)
            let label = null
            for (const c of row.children) if (c.spacing !== undefined && c.children.length === 2) label = c
            verify(label && label.width >= look.labelW - 1, "label " + (label ? label.width : "none"))
            verify(row.height > look.swatchRowH)
            verify(look.fullHeight >= look.rowH * 2 + row.height)
        }
        // a pick re-lays the column out on the next polish
        function pickTheme(id) { mouseClick(find("themeTile:" + id)); waitForPolish(look) }
        function shown(name) { const i = find(name); return !!i && i.visible }
        function tiles() {
            const out = []
            function walk(i) { for (const c of i.children) { if (c.objectName.startsWith("themeTile:")) out.push(c); walk(c) } }
            walk(look); return out
        }

        function test_the_tiles_are_the_built_ins_in_order() {
            compare(tiles().map(t => t.themeId), ["modern", "hifi", "gel"])
            verify(find("themeTile:modern").current)
        }

        function test_modern_shows_mode_both_swatch_rows_and_transparency() {
            verify(shown("presetRow:mode"))
            verify(shown("presetRow:light")); verify(shown("presetRow:dark"))
            verify(!shown("presetRow:colours"))
            verify(shown("presetRow:transparency"))
        }

        function test_hifi_hides_mode_and_transparency() {
            pickTheme("hifi")
            compare(tb.calls, ["setActive hifi"])
            verify(!shown("presetRow:mode"), "Mode shown on a one-kind theme")
            verify(shown("presetRow:colours"))
            verify(!shown("presetRow:light")); verify(!shown("presetRow:dark"))
            verify(!shown("presetRow:transparency"), "Transparency shown on a theme without presets")
        }

        function test_the_room_stays_when_a_theme_has_fewer_rows() {
            const full = look.fullHeight
            compare(look.implicitHeight, full)
            pickTheme("hifi")
            compare(look.fullHeight, full)
            verify(look.implicitHeight < full)
        }

        function test_tiles_keep_their_places_after_a_pick() {
            const xs = tiles().map(t => t.x)
            pickTheme("gel")
            compare(tiles().map(t => t.themeId), ["modern", "hifi", "gel"])
            compare(tiles().map(t => t.x), xs)
            verify(find("themeTile:gel").current)
        }

        function test_picks_go_to_the_backend() {
            pickTheme("gel")
            mouseClick(find("swatch:aqua-dark", find("presetRow:dark")))
            mouseClick(find("mode:dark"))
            compare(tb.calls, ["setActive gel", "pickColour dark aqua-dark"])
            compare(tb.colourMode, "dark")
            compare(find("presetRow:dark").value, "Aqua Dark")
            verify(find("transparency:opaque").active)
        }

        function test_picks_keep_the_swatch_rows() {
            const light = find("presetRow:light"), dark = find("presetRow:dark")
            mouseClick(find("swatch:dark", dark))
            pickTheme("gel")
            verify(find("presetRow:light") === light, "the light row was rebuilt")
            verify(find("presetRow:dark") === dark, "the dark row was rebuilt")
            compare(dark.value, "Aqua Dark")
        }

        function test_picking_the_worn_theme_again_does_nothing() {
            pickTheme("modern")
            compare(tb.calls, [])
        }

        function test_transparency_is_a_segment_per_preset() {
            verify(shown("transparencySegment"))
            verify(!shown("transparencyPick"))
            const solid = find("transparency:solid"), frosted = find("transparency:frosted")
            compare([solid.label, frosted.label], ["Solid", "Frosted"])
            verify(solid.active); verify(!frosted.active)
            mouseClick(frosted)
            compare(tb.calls, ["pickTransparency frosted"])
            verify(frosted.active); verify(!solid.active)
        }

        function test_transparency_picks_keep_the_segments() {
            const solid = find("transparency:solid"), frosted = find("transparency:frosted")
            mouseClick(frosted)
            pickTheme("gel")
            verify(find("transparency:opaque") === solid, "the first segment was rebuilt")
            verify(find("transparency:frosted") === frosted, "the second segment was rebuilt")
        }

        function test_custom_keeps_the_worn_segment_marked() {
            const row = find("presetRow:transparency")
            const h = row.height
            compare(row.value, "")
            tb.transparencyCustom = true
            compare(row.value, "Custom")
            verify(find("transparency:solid").active)
            compare(row.height, h)
        }

        function test_past_four_presets_is_a_list() {
            tb.transparencyPresets = ["a", "b", "c", "d", "e"].map((x) => ({ id: x, name: x.toUpperCase() }))
            tb.wornTransparency = "c"
            verify(shown("transparencyPick"))
            verify(!shown("transparencySegment"))
            compare(find("transparencyPick").label, "C")
            tb.transparencyCustom = true
            compare(find("transparencyPick").label, "Custom")
            compare(find("presetRow:transparency").value, "")
        }
    }
}
