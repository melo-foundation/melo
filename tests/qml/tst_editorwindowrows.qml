import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components/appearance"
import "../../src/qml/components/appearance/elements.js" as E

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

    // the arranger as KnobNum calls it: each write marked a preview or a commit
    QtObject {
        id: arrStub
        property var pickedItem: ({})
        property bool previewing: false
        property var calls: []
        function previewEdit(fn) { previewing = true; fn(); previewing = false }
        function setKnob(k, v) { calls.push({ k: k, v: v, preview: previewing }) }
        function setKnobs(kv) { for (const k of Object.keys(kv)) setKnob(k, kv[k]) }
        function dropEditPreview() { calls.push({ drop: true }) }
    }
    Component {
        id: knobC
        KnobNum { width: 400; arranger: arrStub; label: "Corners"; key: "corners"; lo: 0; hi: 24; value: 6 }
    }

    // a theme setting's row, over settings the test hands it
    property var theirs: ({})
    Component {
        id: keyC
        KeyRow { width: 400; menu: menuStub; themeValueOf: (k) => root.theirs[k] }
    }
    Component {
        id: shadowC
        ShadowRows { width: 400; menu: menuStub; picker: pickerStub }
    }

    Component {
        id: glyphC
        GlyphRows { width: 400; theirs: ({}) }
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
            compare(menuStub.rows.map(r => r.label), ["Own colour", "Border", "Outer line", "Inner line", "Light", "Remove"])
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
            compare(row.value, "Built-in")
            verify(!find(g, "rowGlyphTint").visible)
            g.name = "queue"
            let opened = 0
            g.opener = () => ++opened
            const entry = { vb: 24, ink: 18, fill: true, paths: ["M0 0 H24 V24 Z"] }
            g.importer = (p) => ({ ok: true, entry: entry })
            mouseClick(find(g, "glyphImport"))
            compare(opened, 1)
            g.importFrom("/x/queue.svg")
            compare(last().k, "glyphs")
            compare(JSON.stringify(last().v), JSON.stringify({ queue: entry }))
            // Own with none opens the dialog
            g.name = "eq"
            mouseClick(find(g, "glyphSource:own"))
            compare(opened, 2)
            compare(g.importFor, "eq")
            // back to the built-in
            g.name = "queue"
            g.settings = ({ glyphs: { queue: entry, play: entry } })
            compare(row.value, "Own")
            wait(50)
            mouseClick(find(g, "glyphSource:builtin"))
            compare(JSON.stringify(last().v), JSON.stringify({ play: entry }))
        }
        function test_glyph_import_error_stays_on_its_row() {
            const g = glyphRows(({}))
            g.name = "eq"
            g.opener = () => 0
            g.importer = (p) => ({ ok: false, error: "cannot read the file" })
            g.startImport()
            g.importFrom("/x/eq.svg")
            compare(root.writes.length, 0)
            verify(find(g, "rowGlyphPicture").error.indexOf("Could not import eq.svg") === 0)
            g.name = "play"
            compare(find(g, "rowGlyphPicture").error, "")
        }
        function test_glyph_image_tint_and_pixelated() {
            const g = glyphRows(({ play: { image: "data:image/png;base64,AA", tint: false } }))
            g.name = "play"
            verify(find(g, "rowGlyphTint").visible)
            compare(find(g, "rowGlyphPixelated").themeScope, "editor.glyphPixelated")
            find(g, "glyphTint").toggled(true)
            compare(JSON.stringify(last().v.play), JSON.stringify({ image: "data:image/png;base64,AA", tint: true }))
            find(g, "glyphPixelated").toggled(true)
            compare(last().v.play.smooth, false)
        }
    
        // a drag: the readout follows the handle, the bar previews, one write on release
        function drag(sl, fx) {
            mousePress(sl, sl.width * 0.2, sl.height / 2)
            mouseMove(sl, sl.width * 0.5, sl.height / 2)
            mouseMove(sl, sl.width * fx, sl.height / 2)
        }
        function test_knob_readout_follows_drag() {
            arrStub.calls = []
            const k = createTemporaryObject(knobC, root)
            const sl = find(k, "numSlider:corners")
            verify(sl !== null)
            const row = k.children[0]
            compare(row.value, "6")
            drag(sl, 0.9)
            const want = String(sl.valAt(sl.width * 0.9))
            verify(want !== "6")
            compare(row.value, want)
            verify(arrStub.calls.length > 0)
            verify(arrStub.calls.every(c => c.preview === true), "written before release")
            compare(arrStub.calls[arrStub.calls.length - 1].v, Number(want))
            mouseRelease(sl, sl.width * 0.9, sl.height / 2)
            const commits = arrStub.calls.filter(c => c.k !== undefined && !c.preview)
            compare(commits.length, 1)
            compare(commits[0].v, Number(want))
            verify(arrStub.calls.some(c => c.drop), "preview dropped")
        }
        function test_corner_size_readout_follows_drag() {
            const s = shapeRows(({ corners: [{ style: "round", size: 4 }, { style: "round", size: 4 },
                                             { style: "round", size: 4 }, { style: "round", size: 4 }] }))
            const r = find(s, "shapeCorner:1"), sl = find(s, "cornerSize:1")
            compare(r.value, "4")
            drag(sl, 0.9)
            const tx = Math.floor(sl.width * 0.9)
            compare(r.value, String(Math.round(sl.valAt(tx))))
            verify(r.value !== "4")
            compare(root.writes.length, 0)
            mouseRelease(sl, tx, sl.height / 2)
            compare(root.writes.length, 1)
            compare(String(last().v.corners[1].size), r.value)
        }
        // ---- the engine's keys: every one has a row ----
        function rowsOf(id) { return E.byId(id).keys }
        function hasRow(id, k, path) {
            return rowsOf(id).some(r => r.k === k && JSON.stringify(r.path || null) === JSON.stringify(path || null))
        }
        function test_every_engine_key_has_a_row() {
            const kinds = { card: "card", badge: "card", button: "button", iconButton: "button", input: "textInput",
                            menu: "menu", menuItem: "menu", popover: "menu", dialog: "dialog", tooltip: "tooltip",
                            toast: "toast", tab: "viewTabs", chip: "chips", row: "listRow", playerFloat: "playerBar",
                            settingsRow: "settingsRow" }
            for (const k in kinds) verify(hasRow(kinds[k], "radii", [k]), "radii." + k)
            for (const c of ["small", "medium", "large"]) verify(hasRow("theme", "radii", [c]), "radii." + c)
            for (const f of ["size", "line", "weight", "tracking", "case"]) verify(hasRow("theme", "typeRamp", ["$step", f]), "typeRamp " + f)
            for (const f of ["fast", "move", "swap", "toggle", "face", "curve", "faceCurve"]) verify(hasRow("theme", "motion", [f]), "motion." + f)
            const flat = { focusRingWidth: "theme", focusRingOffset: "theme", tabularFigures: "theme", toggleTrackHeight: "toggle",
                           toggleKnobSize: "toggle", menuRowHeight: "menu", selectedWeight: "listRow", tabLineHeight: "viewTabs",
                           tabLineInset: "viewTabs", tabLineRadius: "viewTabs", inputFocus: "textInput", pageActions: "button",
                           cardGap: "card", badgePlace: "card", badgeInset: "card", edgeMerge: "theme", headerGrid: "theme", pageTitle: "pageHeader", pageHeaderRule: "pageHeader" }
            for (const k in flat) verify(hasRow(flat[k], k), k)
            // every step of the ramp is offered
            const steps = rowsOf("theme").find(r => r.kind === "local").options.map(o => o.value)
            for (const st of ["caption", "small", "body", "bodyLarge", "subtitle", "title", "display", "label", "cardTitle", "cardMeta",
                              "rowTitle", "rowMeta", "heading", "npTitle", "npArtist", "barTitle", "barArtist", "settingsLabel",
                              "pageTitle", "shelfTitle", "barTime", "windowTitle", "placeholder", "account", "sectionLabel"])
                verify(steps.indexOf(st) >= 0, st)
            // a row is a label, its value and its options: no sentence for a label
            for (const el of E.ELEMENTS) for (const r of el.keys) verify(String(r.l).split(" ").length <= 4 && !/[.,;:]/.test(r.l), r.l)
        }
        // Look adds an "Edge width" row for the picked edge: no element row takes that name, and none repeats one
        function test_row_labels_are_distinct() {
            for (const el of E.ELEMENTS) {
                const seen = {}
                for (const r of el.keys) {
                    verify(r.l !== "Edge width", el.id + ": " + r.k)
                    // a Type row for Labels and Content never shows beside a style's row of that name
                    const name = r.l + (r.when === "role" ? "#role" : "")
                    verify(seen[name] === undefined, el.id + ": two rows " + r.l)
                    seen[name] = 1
                }
            }
            const tw = E.byId("titleBar").keys.find(r => r.k === "titleFontWeight").options.map(o => o.value)
            for (const w of ["100", "200", "300", "400", "500", "600", "700", "800", "900"]) verify(tw.indexOf(w) >= 0, "title weight " + w)
        }
        function keyRow(spec, settings) {
            return createTemporaryObject(keyC, root, { spec: spec, settings: settings, writer: root.writer })
        }
        // radii.<kind>: a class, Full, Default (unset) or Fixed px in the row after it
        function test_a_radius_row_writes_its_field() {
            root.theirs = ({})
            const spec = E.byId("card").keys.filter(r => r.k === "radii" && r.path[0] === "card")
            compare(spec.length, 2)
            let sel = keyRow(spec[0], ({ radii: { medium: 5 } }))
            const px = keyRow(spec[1], ({ radii: { medium: 5 } }))
            compare(sel.value, "Default")
            verify(!px.visible, "px only with Fixed")
            sel.openSelect(sel)
            verify(menuStub.act("Full"))
            compare(last(), ({ k: "radii", v: { medium: 5, card: "full" } }))
            sel = keyRow(spec[0], ({ radii: { medium: 5, card: "full" } }))
            compare(sel.value, "Full")
            verify(sel.edited)
            sel.openSelect(sel)
            verify(menuStub.act("Fixed"))
            compare(typeof last().v.card, "number")
            const px2 = keyRow(spec[1], ({ radii: { card: 6 } }))
            verify(px2.visible)
            compare(keyRow(spec[0], ({ radii: { card: 6 } })).value, "Fixed")
            find(px2, "keySlider:radii:card:px").committed(10)
            compare(last(), ({ k: "radii", v: { card: 10 } }))
            // Default takes the field out; the last one out takes the key out
            sel = keyRow(spec[0], ({ radii: { card: 6 } }))
            sel.openSelect(sel)
            verify(menuStub.act("Default"))
            compare(last(), ({ k: "radii", v: null }))
            // Theme puts back the theme's own
            root.theirs = ({ radii: { card: 3 } })
            sel = keyRow(spec[0], ({ radii: { card: 6 } }))
            sel.reset()
            compare(last(), ({ k: "radii", v: { card: 3 } }))
        }
        // a window key's word: typed and Enter writes windowButtonWords.<name>, cleared takes it out
        function test_window_key_words_write_and_clear() {
            root.theirs = ({})
            const spec = E.byId("titleBar").keys.filter(r => r.k === "windowButtonWords")
            compare(spec.map(r => r.path[0]).join(" "), "minimize maximize restore close")
            let row = keyRow(spec[3], ({}))
            const box = find(row, "wordField")
            verify(box && box.visible)
            const tin = box.textInput
            compare(tin.text, "")
            tin.forceActiveFocus(); tin.text = "[x]"
            compare(root.writes.length, 0, "no write per keystroke")
            tin.editingFinished()
            compare(last(), ({ k: "windowButtonWords", v: { close: "[x]" } }))
            row = keyRow(spec[0], ({ windowButtonWords: { close: "[x]" } }))
            find(row, "wordField").textInput.text = "[_]"; find(row, "wordField").textInput.editingFinished()
            compare(last(), ({ k: "windowButtonWords", v: { close: "[x]", minimize: "[_]" } }))
            row = keyRow(spec[3], ({ windowButtonWords: { close: "[x]" } }))
            const t2 = find(row, "wordField").textInput
            compare(t2.text, "[x]")
            t2.text = ""; t2.editingFinished()
            compare(last(), ({ k: "windowButtonWords", v: null }), "the last word out takes the key out")
        }
        // tabPad: a side dragged keeps the other; a number reads as both sides
        function test_tab_padding_sides() {
            root.theirs = ({})
            for (const el of ["viewTabs", "chips"]) {
                const rows = E.byId(el).keys.filter(r => r.k === "tabPad")
                compare(rows.map(r => r.path[0]), ["left", "right"], el)
            }
            const rows = E.byId("chips").keys.filter(r => r.k === "tabPad")
            const l = keyRow(rows[0], ({ tabPad: 6 }))
            compare(l.cur, 6)
            find(l, "keySlider:tabPad:left").committed(10)
            compare(last(), ({ k: "tabPad", v: { left: 10, right: 6 } }))
            const r = keyRow(rows[1], ({ tabPad: { left: 10, right: 6 } }))
            find(r, "keySlider:tabPad:right").committed(3)
            compare(last(), ({ k: "tabPad", v: { left: 10, right: 3 } }))
        }
        // the Type rows edit the step the Type row names
        function test_type_rows_edit_their_step() {
            root.theirs = ({})
            const rows = E.TYPE_ROWS
            const size = createTemporaryObject(keyC, root, { spec: rows[1], settings: ({}), writer: root.writer, typeStep: "cardTitle" })
            compare(size.value, "Default")
            find(size, "keySlider:typeRamp:$step.size").committed(15)
            compare(last(), ({ k: "typeRamp", v: { cardTitle: { size: 15 } } }))
            const cs = createTemporaryObject(keyC, root, { spec: rows.find(r => r.k === "typeRamp" && r.path && r.path[1] === "case"), settings: ({ typeRamp: { cardTitle: { size: 15 } } }),
                                                           writer: root.writer, typeStep: "cardTitle" })
            cs.openSelect(cs)
            verify(menuStub.act("Upper"))
            compare(last(), ({ k: "typeRamp", v: { cardTitle: { size: 15, case: "upper" } } }))
            compare(E.typeStepOf("card"), "cardTitle")
            compare(E.typeStepOf("theme"), "body")
            // the step row writes no key
            const step = createTemporaryObject(keyC, root, { spec: rows[0], settings: ({}), writer: root.writer, typeStep: "body" })
            compare(step.value, "Body")
            verify(!step.edited)
        }
        // Labels and Content: a Case row that reads and writes textCase.<role>, None when unset; a style's
        // own rows hide there, and the style rows hide the role's Case
        function test_labels_and_content_case() {
            root.theirs = ({})
            const steps = E.TYPE_ROWS[0].options.map(o => o.value)
            compare(steps.slice(0, 2), ["labels", "content"])
            verify(!rowsOf("theme").some(r => r.k === "textCase" && !r.when), "no Whole theme case rows")
            const roleCase = E.TYPE_ROWS.find(r => r.when === "role")
            const stepCase = E.TYPE_ROWS.find(r => r.k === "typeRamp" && r.path && r.path[1] === "case")
            const size = E.TYPE_ROWS[1]
            for (const role of ["labels", "content"]) {
                let row = createTemporaryObject(keyC, root, { spec: roleCase, settings: ({}), writer: root.writer, typeStep: role })
                verify(row.visible, role)
                compare(row.value, "None", role + " unset")
                row.openSelect(row)
                verify(menuStub.act("Upper"))
                const want = {}; want[role] = "upper"
                compare(last(), ({ k: "textCase", v: want }))
                row = createTemporaryObject(keyC, root, { spec: roleCase, settings: ({ textCase: want }), writer: root.writer, typeStep: role })
                compare(row.value, "Upper")
                row.openSelect(row)
                verify(menuStub.act("None"))
                compare(last(), ({ k: "textCase", v: null }), "None takes the key out")
                verify(!createTemporaryObject(keyC, root, { spec: size, settings: ({}), writer: root.writer, typeStep: role }).visible, role + " size")
                verify(!createTemporaryObject(keyC, root, { spec: stepCase, settings: ({}), writer: root.writer, typeStep: role }).visible, role + " step case")
            }
            verify(!createTemporaryObject(keyC, root, { spec: roleCase, settings: ({}), writer: root.writer, typeStep: "cardTitle" }).visible)
            // a select with no "" option reads its `def` when unset
            const fade = E.MOTION_ROWS.find(r => r.path[0] === "fade")
            compare(createTemporaryObject(keyC, root, { spec: fade, settings: ({}), writer: root.writer }).value, "Fade")
            const own = createTemporaryObject(keyC, root, { spec: stepCase, settings: ({}), writer: root.writer, typeStep: "cardTitle" })
            verify(own.visible)
            compare(own.value, "Default")
        }
        // motion: a bezier curve the select cannot name shows as Custom and stays
        function test_motion_rows() {
            root.theirs = ({})
            const curve = E.MOTION_ROWS.find(r => r.path[0] === "curve")
            const r = keyRow(curve, ({ motion: { curve: [0.2, 0, 0, 1], fast: 90 } }))
            compare(r.value, "Custom")
            r.openSelect(r)
            verify(menuStub.act("Linear"))
            compare(last(), ({ k: "motion", v: { curve: "linear", fast: 90 } }))
            const fast = keyRow(E.MOTION_ROWS[0], ({}))
            compare(Number(find(fast, "keySlider:motion:fast").value), 120)
        }

        // ---- a surface's shadow ----
        function shadowRows(entry, edited) {
            const s = createTemporaryObject(shadowC, root, { entry: entry, edited: edited === true })
            s.write = (e) => root.writes.push({ k: "shadow", v: e === undefined ? "reset" : JSON.parse(JSON.stringify(e)) })
            return s
        }
        function test_shadow_add_fields_colour_remove() {
            const s = shadowRows(undefined)
            compare(find(s, "rowShadow").value, "None")
            mouseClick(find(s, "shadowAdd"))
            compare(last().v.layers.length, 1)
            const one = last().v
            s.entry = one
            wait(50)
            compare(find(s, "rowShadow").value, "1")
            verify(find(s, "shadowLayer:0") !== null)
            find(s, "shadowSlider:0:blur").committed(12)
            compare(last().v.layers[0].blur, 12)
            find(s, "shadowSlider:0:dx").committed(-3)
            compare(last().v.layers[0].dx, -3)
            pickerStub.answer = ({ colour: "#80102030", tint: { id: "t1", l: 0, c: 1, h: 0 } })
            mouseClick(find(s, "shadowColour:0"))
            compare(last().v.layers[0].colour, "#80102030")
            compare(last().v.layers[0].tint.id, "t1")
            s.entry = ({ layers: [{ dy: 1, colour: "#000000" }, { dy: 8, blur: 16, colour: "#24000000" }] })
            wait(50)
            mouseClick(find(s, "shadowLayerMenu:0"))
            verify(menuStub.act("Move up"))
            compare(last().v.layers[0].dy, 8)
            mouseClick(find(s, "shadowLayerMenu:1"))
            verify(menuStub.act("Remove"))
            compare(last().v.layers.length, 1)
        }
        function test_shadow_none_reset_and_four() {
            const s = shadowRows(({ layers: [{ colour: "#000000" }] }), true)
            mouseClick(find(s, "shadowMenu"))
            verify(menuStub.act("None"))
            compare(JSON.stringify(last().v), JSON.stringify({ layers: [] }))
            mouseClick(find(s, "shadowMenu"))
            verify(menuStub.act("Reset"))
            compare(last().v, "reset")
            const four = shadowRows(({ layers: [{}, {}, {}, {}] }))
            verify(!find(four, "shadowAdd").enabled)
        }

        function test_band_width_readout_follows_drag() {
            const b = bandRows(({ bands: [{ colour: "#afd9d9", width: 2 }] }))
            const r = find(b, "band:0"), sl = find(b, "bandWidth:0")
            drag(sl, 0.9)
            compare(r.value, String(Math.round(sl.valAt(sl.width * 0.9))))
            verify(r.value !== "2")
            compare(root.writes.length, 0)
            mouseRelease(sl, sl.width * 0.9, sl.height / 2)
            compare(root.writes.length, 1)
        }

        function test_glyph_text_mode() {
            const g = glyphRows(({}))
            g.name = "play"
            mouseClick(find(g, "glyphSource:text"))
            compare(last().k, "glyphs")
            compare(JSON.stringify(last().v), JSON.stringify({ play: { text: "" } }))
            g.settings = ({ glyphs: { play: { text: ">" } } })
            compare(find(g, "rowGlyph").value, "Text")
            verify(find(g, "rowGlyphText").visible)
            verify(!find(g, "rowGlyphPicture").visible)
            const tin = find(g, "glyphTextInput")
            compare(tin.text, ">")
            tin.text = "||"; tin.editingFinished()
            compare(JSON.stringify(last().v), JSON.stringify({ play: { text: "||" } }))
            // switching to another glyph while the field is focused commits the old edit and shows the new glyph
            g.settings = ({ glyphs: { play: { text: "||" }, left: { text: "<" } } })
            tin.forceActiveFocus()
            tin.text = "U"
            g.name = "left"
            compare(JSON.stringify(last().v), JSON.stringify({ play: { text: "U" }, left: { text: "<" } }))
            compare(tin.text, "<")
            verify(!tin.activeFocus)
        }

        function test_motion_bezier_and_pageTitle_and_capCentre() {
            root.theirs = ({})
            const curveSel = E.MOTION_ROWS.find(r => r.path[0] === "curve" && r.kind === "select")
            const curvePts = E.MOTION_ROWS.find(r => r.path[0] === "curve" && r.kind === "bezier")
            // choosing Custom seeds a cubic bezier
            const s = keyRow(curveSel, ({ motion: { curve: "linear" } }))
            s.openSelect(s)
            verify(menuStub.act("Custom"))
            compare(last().v.curve, [0.33, 0, 0.67, 1])
            // editing bezier points clamps x1/x2 to 0..1 and writes 4 numbers
            const b = keyRow(curvePts, ({ motion: { curve: [0.33, 0, 0.67, 1] } }))
            verify(b.visible)
            const bin = find(b, "bezierField:motion:curve:bezier").textInput
            bin.text = "0.2, 0.1, 0.8, 1"; bin.editingFinished()
            compare(last().v.curve, [0.2, 0.1, 0.8, 1])
            // hidden when curve is a named string
            verify(!keyRow(curvePts, ({ motion: { curve: "linear" } })).visible)

            // pageTitle toggle reflects object values as On and preserves them when already On
            const ptSpec = E.byId("pageHeader").keys.find(r => r.k === "pageTitle" && r.kind === "toggle")
            const pt = keyRow(ptSpec, ({ pageTitle: { fit: "caps", gap: 3 } }))
            compare(pt.value, "On")
            verify(find(pt, "keyToggle:pageTitle").checked)
            const before = root.writes.length
            find(pt, "keyToggle:pageTitle").toggled(true)
            compare(root.writes.length, before)
            find(pt, "keyToggle:pageTitle").toggled(false)
            compare(last(), ({ k: "pageTitle", v: false }))

            // capCentre: true reads as Capitals
            const ccSpec = E.byId("pageHeader").keys.find(r => r.k === "capCentre")
            compare(keyRow(ccSpec, ({ capCentre: true })).value, "Capitals")
        }

        function test_insets_maximized_row() {
            root.theirs = ({})
            const spec = E.byId("titleBar").keys.find(r => r.k === "insets" && r.max === true)
            verify(spec !== undefined)
            const r = keyRow(spec, ({ insets: { title: { top: 5, bottom: 1 }, maximized: { title: { top: 3, bottom: 3 } } } }))
            verify(r.edited)
            r.setInset("top", 2)
            compare(last().k, "insets")
            compare(last().v.maximized.title.top, 2)
        }
    }
}
