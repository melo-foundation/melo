import QtQuick
import QtTest
import "../../src/qml/components/appearance/editorwin.js" as W

// The editor window's rail and pin: which panel opens, what the rail marks, how wide the window is.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_editorwin.qml
TestCase {
    name: "EditorWin"

    function test_pin_keeps_layers_and_opens_the_last_panel() { const s = W.pin({ panel: "layers", pinned: false, last: "layout" }); compare(s.panel, "layout"); verify(s.pinned) }
    function test_layers_while_pinned_unpins() { const s = W.railClick("layers", { panel: "look", pinned: true, last: "look" }); verify(!s.pinned); compare(s.panel, "layers") }
    function test_a_panel_click_keeps_the_pin() { const s = W.railClick("theme", { panel: "look", pinned: true, last: "look" }); verify(s.pinned); compare(s.last, "theme") }
    function test_rail_marks() { const s = { panel: "look", pinned: true, last: "look" }; compare(W.railMark("look", s), "filled"); compare(W.railMark("layers", s), "outlined"); compare(W.railMark("theme", s), "") }
    function test_width() { compare(W.widthFor(380, 220, true), 600); compare(W.widthFor(600, 220, false), 380) }
    function test_restore_drops_nonsense() { compare(W.restore({ panel: "x", pinned: true }).panel, "look"); compare(W.restore({ panel: "layers", pinned: true, last: "theme" }).panel, "theme"); compare(W.restore(null).panel, "look") }

    function test_layers_unpinned_keeps_the_last() {
        const s = W.railClick("layers", { panel: "theme", pinned: false, last: "theme" })
        compare(JSON.stringify(s), JSON.stringify({ panel: "layers", pinned: false, last: "theme" }))
    }
    function test_glyphs_is_a_panel_the_pin_opens_beside() {
        const s = W.railClick("glyphs", { panel: "look", pinned: true, last: "look" })
        compare(JSON.stringify(s), JSON.stringify({ panel: "glyphs", pinned: true, last: "glyphs" }))
        compare(W.pin({ panel: "layers", pinned: false, last: "glyphs" }).panel, "glyphs")
        compare(JSON.stringify(W.restore({ panel: "glyphs", pinned: false, last: "glyphs" })), JSON.stringify({ panel: "glyphs", pinned: false, last: "glyphs" }))
    }
    // its own size: the saved one when it holds numbers, else the defaults; within the minimum and the screen
    function test_sizeFor() {
        compare(JSON.stringify(W.sizeFor(null, 380, 640, 320, 360, 1920, 1000)), JSON.stringify({ w: 380, h: 640 }))
        compare(JSON.stringify(W.sizeFor({ w: 500, h: 700 }, 380, 640, 320, 360, 1920, 1000)), JSON.stringify({ w: 500, h: 700 }))
        compare(JSON.stringify(W.sizeFor({ w: "x", h: -4 }, 380, 640, 320, 360, 1920, 1000)), JSON.stringify({ w: 380, h: 640 }))
        compare(JSON.stringify(W.sizeFor({ w: 100, h: 5000 }, 380, 640, 320, 360, 1920, 1000)), JSON.stringify({ w: 320, h: 1000 }))
        compare(JSON.stringify(W.sizeFor(null, 380, 640, 320, 360, 0, 0)), JSON.stringify({ w: 380, h: 640 }), "no screen known")
    }
    function test_restore_keeps_a_good_state() {
        compare(JSON.stringify(W.restore({ panel: "layers", pinned: false, last: "layout" })), JSON.stringify({ panel: "layers", pinned: false, last: "layout" }))
        compare(JSON.stringify(W.restore({ panel: "theme", pinned: "yes", last: "layers" })), JSON.stringify({ panel: "theme", pinned: false, last: "look" }))
    }
}
