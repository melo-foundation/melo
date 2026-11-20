import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components/appearance"

// The theme editor's window rows: each control exists, writes its theme key
// and clears it.
Item {
    id: root
    width: 420; height: 900

    // DropMenu's openAt, keeping the rows for the test to act on
    QtObject {
        id: menuStub
        property var rows: []
        function openAt(host, x, y, rows, from) { menuStub.rows = rows }
        function act(label) {
            for (const r of menuStub.rows) if (r.label === label) { r.act(); return true }
            return false
        }
    }
    property var writes: []
    function writer(k, v) { root.writes.push({ k: k, v: JSON.parse(JSON.stringify(v === undefined ? null : v)) }) }
    function last() { return root.writes[root.writes.length - 1] }

    Component {
        id: shapeC
        ShapeRows { width: 400; menu: menuStub; theirs: ({}) }
    }

    // ColorPicker's open, answering with a colour at once
    QtObject {
        id: pickerStub
        property var answer: "#123456"
        property var opened: null
        function open(entry, ctx) { pickerStub.opened = entry; ctx.commit(pickerStub.answer) }
    }
    property var roleWrites: []
    Component {
        id: bandC
        BandRows { width: 400; menu: menuStub; picker: pickerStub; theirs: ({}) }
    }

    Component {
        id: glyphC
        GlyphRows { width: 400; menu: menuStub; theirs: ({}) }
    }

    TestCase {
        name: "EditorWindowRows"
        when: windowShown

        function find(it, name) {
            if (!it) return null
            if (it.objectName === name) return it
            for (const c of it.children) { const f = find(c, name); if (f) return f }
            return null
        }
        function init() { root.writes = []; menuStub.rows = [] }

        function shapeRows(spec) {
            const s = createTemporaryObject(shapeC, root, { settings: ({ windowShape: spec }) })
            s.writer = root.writer
            return s
        }

        function test_shape_kind_writes_and_clears() {
            const s = shapeRows(({}))
            const row = find(s, "rowWindowShape")
            verify(row !== null)
            compare(row.themeScope, "editor.windowShape")
            compare(row.value, "None")
            mouseClick(find(s, "shapeKind"))
            compare(menuStub.rows.map(r => r.label), ["None", "Corners", "Path", "Image"])
            verify(menuStub.act("Corners"))
            compare(last().k, "windowShape")
            compare(last().v.corners.length, 4)
            // a path, then cleared
            s.settings = ({ windowShape: { path: "M0 0 H10 V10 Z", box: [10, 10], slice: [1, 1, 1, 1] } })
            compare(row.value, "Path")
            mouseClick(find(s, "shapeKind"))
            verify(menuStub.act("None"))
            compare(last().v, ({}))
        }
        function test_shape_corners() {
            const s = shapeRows(({ corners: [{ style: "cut", size: 6 }, { style: "cut", size: 6 },
                                             { style: "square", size: 0 }, { style: "square", size: 0 }] }))
            const r = find(s, "shapeCorner:2")
            verify(r !== null)
            mouseClick(find(s, "cornerStyle:2"))
            verify(menuStub.act("Round"))
            compare(last().v.corners[2], ({ style: "round", size: 0 }))
            compare(last().v.corners[0], ({ style: "cut", size: 6 }))
            find(s, "cornerSize:1").committed(12)
            compare(last().v.corners[1], ({ style: "cut", size: 12 }))
        }
        function test_shape_path_box_slice_fit() {
            const s = shapeRows(({ path: "M0 0 H200 V160 H0 Z", box: [120, 60], slice: [10, 10, 10, 10] }))
            verify(find(s, "shapeEditor").visible)
            verify(find(s, "rowShapeBox").visible)
            verify(!find(s, "rowShapeScale").visible)
            compare(find(s, "rowShapeSlice").themeScope, "editor.shapeSlice")
            const box = find(s, "shapeNums:box")
            compare(box.text, "120 60")
            box.text = "200 160"; box.editingFinished()
            compare(last().v.box, [200, 160])
            const sl = find(s, "shapeNums:slice")
            sl.text = "90, 44, 90, 40"; sl.editingFinished()
            compare(last().v.slice, [90, 44, 90, 40])
            // a wrong count writes nothing and puts the value back
            const n = root.writes.length
            sl.text = "1 2"; sl.editingFinished()
            compare(root.writes.length, n)
            compare(sl.text, "10 10 10 10")
            mouseClick(find(s, "shapeFit"))
            verify(menuStub.act("Keep edges"))
            compare(last().v.fit, "crop")
            compare(last().v.path, "M0 0 H200 V160 H0 Z")
            // the path, typed
            find(s, "shapeEditor").changed({ path: "M0 0 H5 V5 Z", box: [5, 5] })
            compare(last().v.path, "M0 0 H5 V5 Z")
        }
        function test_shape_image_scale() {
            const s = shapeRows(({ image: "", slice: [0, 0, 0, 0], scale: 1 }))
            verify(!find(s, "rowShapeBox").visible)
            verify(find(s, "rowShapeScale").visible)
            const sc = find(s, "shapeNums:scale")
            sc.text = "2"; sc.editingFinished()
            compare(last().v.scale, 2)
            compare(last().v.image, "")
        }
        function test_shape_reset_to_theme() {
            const s = shapeRows(({ corners: [{ style: "cut", size: 6 }, { style: "cut", size: 6 },
                                             { style: "round", size: 0 }, { style: "round", size: 0 }] }))
            const row = find(s, "rowWindowShape")
            verify(row.edited)
            row.resetRequested(row)
            verify(menuStub.act("Theme"))
            compare(last().v, ({}))
        }

        function bandRows(frame) {
            const b = createTemporaryObject(bandC, root, { settings: ({ windowFrame: frame }) })
            b.writer = root.writer
            b.roleWriter = (r, c) => root.roleWrites.push({ r: r, c: c })
            return b
        }
        function test_bands_add_and_clear() {
            const b = bandRows(({}))
            const head = find(b, "rowFrameBands")
            verify(head !== null)
            compare(head.themeScope, "editor.frameBands")
            verify(!find(b, "bandsClear").visible)
            mouseClick(find(b, "bandsAdd"))
            compare(last().k, "windowFrame")
            compare(last().v.bands.length, 1)
            compare(last().v.bands[0].width, 2)
            b.settings = ({ windowFrame: last().v })
            verify(find(b, "band:0") !== null)
            verify(find(b, "bandsClear").visible)
            wait(50)
            mouseClick(find(b, "bandsClear"))
            compare(JSON.stringify(last().v), "{}")
        }
        function test_bands_width_colour_role_remove() {
            // gel's: a role, a tinted colour, a plain colour
            const tinted = { colour: "#d0eaea", tint: { id: "aqua", l: 0.096, c: 0.634, h: 0.343 } }
            const b = bandRows(({ bands: [{ role: "windowBorderOuter", width: 2 }, { colour: tinted, width: 2 },
                                          { colour: "#afd9d9", width: 2 }] }))
            compare(find(b, "band:0").value, "2 · Outer line")
            find(b, "bandWidth:2").committed(5)
            compare(last().v.bands[2], ({ width: 5, colour: "#afd9d9" }))
            // the tint ref stays as written
            compare(last().v.bands[1], ({ width: 2, colour: tinted }))
            compare(last().v.bands[0], ({ width: 2, role: "windowBorderOuter" }))
            // an own colour, from the picker, tint and all
            pickerStub.answer = ({ colour: "#ff0000", tint: { id: "aqua", l: 0, c: 1, h: 0 } })
            mouseClick(find(b, "bandColour:2"))
            compare(pickerStub.opened, "#afd9d9")
            compare(last().v.bands[2].colour, ({ colour: "#ff0000", tint: { id: "aqua", l: 0, c: 1, h: 0 } }))
            // a band that follows a role edits the role
            const n = root.writes.length
            pickerStub.answer = "#00ff00"
            mouseClick(find(b, "bandColour:0"))
            compare(root.writes.length, n)
            compare(root.roleWrites[root.roleWrites.length - 1], ({ r: "windowBorderOuter", c: "#00ff00" }))
            // follow a role, then own colour again, then remove
            mouseClick(find(b, "bandMenu:2"))
            compare(menuStub.rows.map(r => r.label), ["Own colour", "Border", "Outer line", "Inner line", "Remove"])
            verify(menuStub.act("Inner line"))
            compare(JSON.stringify(last().v.bands[2]), JSON.stringify({ width: 2, role: "windowBorderInner" }))
            mouseClick(find(b, "bandMenu:1"))
            verify(menuStub.act("Remove"))
            compare(last().v.bands.length, 2)
            compare(last().v.bands[1], ({ width: 2, colour: "#afd9d9" }))
        }
        function test_bands_stop_at_eight() {
            const l = []
            for (let i = 0; i < 8; ++i) l.push({ width: 1, colour: "#000000" })
            const b = bandRows(({ bands: l }))
            verify(!find(b, "bandsAdd").enabled)
            b.add()
            compare(root.writes.length, 0)
        }

        function glyphRows(map) {
            const g = createTemporaryObject(glyphC, root, { settings: ({ glyphs: map }) })
            g.writer = root.writer
            return g
        }
        function test_glyph_import_writes_and_clears() {
            const g = glyphRows(({}))
            const row = find(g, "rowGlyph")
            verify(row !== null)
            compare(row.themeScope, "editor.glyph")
            verify(!find(g, "glyphReset").visible)
            verify(!find(g, "rowGlyphTint").visible)
            g.chosen = "queue"
            let opened = 0
            g.opener = () => ++opened
            const entry = { vb: 24, ink: 18, fill: true, paths: ["M0 0 H24 V24 Z"] }
            g.importer = (p) => ({ ok: true, entry: entry })
            mouseClick(find(g, "glyphImport"))
            compare(opened, 1)
            g.importFrom("/x/queue.svg")
            compare(last().k, "glyphs")
            compare(JSON.stringify(last().v), JSON.stringify({ queue: entry }))
            // back to the built-in
            g.settings = ({ glyphs: { queue: entry, play: entry } })
            verify(find(g, "glyphReset").visible)
            wait(50)
            mouseClick(find(g, "glyphReset"))
            compare(JSON.stringify(last().v), JSON.stringify({ play: entry }))
        }
        function test_glyph_import_error_stays_on_its_row() {
            const g = glyphRows(({}))
            g.chosen = "eq"
            g.opener = () => 0
            g.importer = (p) => ({ ok: false, error: "cannot read the file" })
            g.startImport()
            g.importFrom("/x/eq.svg")
            compare(root.writes.length, 0)
            verify(find(g, "rowGlyph").error.indexOf("Could not import eq.svg") === 0)
            g.chosen = "play"
            compare(find(g, "rowGlyph").error, "")
        }
        function test_glyph_image_tint_and_pixelated() {
            const g = glyphRows(({ play: { image: "data:image/png;base64,AA", tint: false } }))
            verify(find(g, "rowGlyphTint").visible)
            compare(find(g, "rowGlyphPixelated").themeScope, "editor.glyphPixelated")
            find(g, "glyphTint").toggled(true)
            compare(JSON.stringify(last().v.play), JSON.stringify({ image: "data:image/png;base64,AA", tint: true }))
            find(g, "glyphPixelated").toggled(true)
            compare(last().v.play.smooth, false)
        }
    }
}
