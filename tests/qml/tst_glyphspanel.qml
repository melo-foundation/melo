import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/appearance"
import "../../src/qml/components/appearance/glyphgroups.js" as G

// The editor's Glyphs panel: every glyph once in its group, the search, the
// own marker, the selection's rows, the cell menu, a drop and a pick.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_glyphspanel.qml
Item {
    id: root
    width: 420; height: 1400

    // the editor's ContextMenu, keeping the rows for the test to act on
    QtObject {
        id: menuStub
        property var rows: []
        function open(x, y, rows, host) { menuStub.rows = rows }
        function act(label) {
            for (const r of menuStub.rows) if (r.label === label) { r.act(); return true }
            return false
        }
    }
    property var writes: []
    function last() { return root.writes[root.writes.length - 1] }

    Component {
        id: panelC
        GlyphsPanel { width: 400; height: 1400; menu: menuStub }
    }
    Component {
        id: iconC
        Icon { name: "lyrics"; ink: "text" }
    }

    TestCase {
        name: "GlyphsPanel"
        when: windowShown

        function find(it, name) {
            if (!it) return null
            if (it.objectName === name) return it
            for (const c of it.children) { const f = find(c, name); if (f) return f }
            return null
        }
        function cells(it) {
            const out = []
            const walk = (x) => { if (String(x.objectName).indexOf("glyphCell:") === 0) out.push(x.objectName.slice(10))
                                  for (const c of x.children) walk(c) }
            walk(it)
            return out
        }
        function panel(map) {
            ThemeEdit.panel = "glyphs"
            ThemeEdit.glyph = "play"
            const p = createTemporaryObject(panelC, root)
            p.rows.settings = ({ glyphs: map })
            p.rows.theirs = ({})
            p.rows.writer = (k, v) => root.writes.push({ k: k, v: JSON.parse(JSON.stringify(v === undefined ? null : v)) })
            return p
        }
        function init() { root.writes = []; menuStub.rows = [] }
        function cleanup() { ThemeEdit.panel = "look"; ThemeEdit.glyph = "play" }

        function test_every_glyph_once() {
            const p = panel(({}))
            const got = cells(p)
            compare(got.length, Theme.glyphNames.length)
            compare(got.slice().sort().join(" "), Theme.glyphNames.slice().sort().join(" "))
            verify(got.indexOf("checkBox") >= 0)
            compare(p.groups.map(g => g.name), ["Playback", "Window", "Pages", "Layout"])
        }
        function test_unlisted_names_join_a_group() {
            const gs = G.groups(["play", "newOne", "toggle"], "", ({ toggle: "pin" }))
            compare(JSON.stringify(gs), JSON.stringify([{ name: "Playback", glyphs: ["play"] },
                                                        { name: "Window", glyphs: ["toggle"] },
                                                        { name: "Pages", glyphs: ["newOne"] }]))
        }
        function test_search_filters() {
            const p = panel(({}))
            p.filter = "layout"
            compare(cells(p), ["layoutList", "layoutGrid", "layoutCompact"])
            compare(p.groups.map(g => g.name), ["Layout"])
            p.filter = "Check"
            compare(cells(p), ["check", "checkBox"])
            // by the label as the tooltip reads it
            p.filter = "layout l"
            compare(cells(p), ["layoutList"])
            p.filter = ""
            compare(cells(p).length, Theme.glyphNames.length)
        }
        function test_own_marker_follows_the_map() {
            const p = panel(({ pause: { fill: true, paths: ["M0 0H24V24Z"] } }))
            verify(find(p, "glyphOwn:pause").visible)
            verify(!find(p, "glyphOwn:play").visible)
            p.rows.settings = ({ glyphs: { play: { fill: true, paths: ["M0 0H24V24Z"] } } })
            verify(find(p, "glyphOwn:play").visible)
            verify(!find(p, "glyphOwn:pause").visible)
        }
        function test_select_shows_its_rows() {
            const p = panel(({ eq: { image: "data:image/png;base64,AA" } }))
            mouseClick(find(p, "glyphCell:eq"))
            compare(ThemeEdit.glyph, "eq")
            compare(p.rows.name, "eq")
            compare(find(p, "glyphName").text, "Eq")
            compare(find(p, "rowGlyph").value, "Own")
            verify(find(p, "rowGlyphTint").visible)
            mouseClick(find(p, "glyphCell:layoutGrid"))
            compare(find(p, "glyphName").text, "Layout grid")
            compare(find(p, "rowGlyph").value, "Built-in")
            verify(!find(p, "rowGlyphTint").visible)
        }
        function test_menu_built_in_clears_the_entry() {
            const e = { fill: true, paths: ["M0 0H24V24Z"] }
            const p = panel(({ next: e, prev: e }))
            mouseClick(find(p, "glyphCell:next"), 5, 5, Qt.RightButton)
            compare(ThemeEdit.glyph, "next")
            compare(menuStub.rows.map(r => r.label), ["Import…", "Built-in"])
            verify(menuStub.act("Built-in"))
            compare(last().k, "glyphs")
            compare(JSON.stringify(last().v), JSON.stringify({ prev: e }))
            // nothing of its own: Import… only
            mouseClick(find(p, "glyphCell:shuffle"), 5, 5, Qt.RightButton)
            compare(menuStub.rows.map(r => r.label), ["Import…"])
            let opened = 0
            p.rows.opener = () => ++opened
            verify(menuStub.act("Import…"))
            compare(opened, 1)
            compare(p.rows.importFor, "shuffle")
        }
        function test_a_drop_imports_for_its_cell() {
            const p = panel(({}))
            const entry = { vb: 24, ink: 18, fill: true, paths: ["M0 0 H24 V24 Z"] }
            let read = ""
            p.rows.importer = (path) => { read = path; return ({ ok: true, entry: entry }) }
            verify(p.dropOn("radio", "file:///x/radio.svg"))
            compare(read, "file:///x/radio.svg")
            compare(ThemeEdit.glyph, "radio")
            compare(JSON.stringify(last().v), JSON.stringify({ radio: entry }))
            // a file that is not a picture: the error on its Picture row, nothing written
            p.rows.importer = (path) => ({ ok: false, error: "not an SVG or a picture" })
            verify(!p.dropOn("vis", "file:///x/notes%20v2.txt"))
            compare(root.writes.length, 1)
            verify(find(p, "rowGlyphPicture").error.indexOf("Could not import notes v2.txt") === 0)
        }
        function test_a_pick_on_a_glyph_selects_it() {
            const p = panel(({}))
            const icon = createTemporaryObject(iconC, root)
            ThemeEdit.pick(icon, null)
            compare(ThemeEdit.glyph, "lyrics")
            compare(p.rows.name, "lyrics")
            ThemeEdit.clear()
            compare(ThemeEdit.glyph, "lyrics")
        }
    }
}
