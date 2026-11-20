import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// Settings > Appearance > Blur: when each melo window asks for blur, by mode,
// melo's focus and the pointer over the window.
Item {
    id: top
    width: 200; height: 120
    Item {
        id: pad
        x: 100; width: 100; height: 120
        GlassCondition { id: cond; focused: false }
    }
    PluginBacking { id: backing; kind: "window"; focused: false }
    MeloWindow {
        id: win
        width: 100; height: 100
        property int glassed: 0
        function applyGlass() { ++glassed }
    }

    TestCase {
        name: "GlassWanted"
        when: windowShown
        function setMode(m) { Theme.ts.glassBlur = m; Theme.tsChanged() }
        function init() {
            Theme.p.window = "#80202020"; Theme.pChanged()
            setMode("focus")
        }
        function cleanupTestCase() {
            delete Theme.p.window; delete Theme.ts.glassBlur
            Theme.pChanged(); Theme.tsChanged()
            win.visible = false
        }

        function test_modes_data() {
            // [mode, focused, hovered] -> wanted
            const rows = [
                ["off", true, true, false], ["off", false, false, false],
                ["always", true, true, true], ["always", false, false, true],
                ["focus", true, false, true], ["focus", false, true, false],
                ["unfocus", true, true, false], ["unfocus", false, false, true],
                ["hover", false, true, true], ["hover", true, false, false],
                ["away", true, true, false], ["away", false, false, true]]
            return rows.map(r => ({ tag: r.slice(0, 3).join(" "), mode: r[0], focused: r[1], hovered: r[2], wanted: r[3] }))
        }
        function test_modes(d) {
            setMode(d.mode)
            compare(Theme.glassWanted(d.focused, d.hovered), d.wanted)
        }

        function test_an_opaque_window_asks_for_none() {
            Theme.p.window = "#202020"; Theme.pChanged()
            setMode("always")
            verify(!Theme.glassWanted(true, true))
        }

        function test_the_pointer_over_the_window_is_hovered() {
            setMode("hover")
            mouseMove(top, 20, 60)
            tryCompare(cond, "hovered", false)
            verify(!cond.wanted)
            mouseMove(top, 150, 60)
            tryCompare(cond, "hovered", true)
            verify(cond.wanted)
            setMode("away")
            verify(!cond.wanted)
            mouseMove(top, 20, 60)
        }

        function test_focus_moves_the_condition() {
            setMode("focus")
            cond.focused = false
            verify(!cond.wanted)
            cond.focused = true
            verify(cond.wanted)
            setMode("unfocus")
            verify(!cond.wanted)
            cond.focused = false
        }

        // a plugin window's backing follows the mode as melo's own windows do
        function test_a_plugin_backing_follows_the_mode() {
            backing.focused = false; backing.hovered = false
            setMode("focus")
            verify(!backing.glass)
            backing.focused = true
            verify(backing.glass)
            setMode("hover")
            verify(!backing.glass)
            backing.hovered = true
            verify(backing.glass)
            setMode("off")
            verify(!backing.glass)
            backing.focused = false; backing.hovered = false
        }

        // a shown window asks again when its condition moves, not only when it opens
        function test_a_shown_window_follows_its_condition() {
            setMode("always")
            win.visible = true
            const before = win.glassed
            setMode("off")
            verify(win.glassed > before)
            const shown = win.glassed
            win.visible = false
            setMode("always")
            compare(win.glassed, shown, "a hidden window asks when it opens")
        }
    }
}
