// ctest: melo stubs
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// A settings row as a card: `settingsRow` gives its fill a face at rest and
// `settingsRow::edge` an edge, `settingsHover` insets space the faces apart,
// `radii.settingsRow` rounds them. Unset, the row has no face.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -import tests/qml/stubs -input tests/qml/tst_settingsrows.qml
Item {
    id: root
    width: 200; height: 100

    TestCase {
        name: "SettingsRows"
        when: windowShown

        property var win: null
        property var before: ({})
        function initTestCase() {
            Theme.held = true
            before = Object.assign({}, Theme.p)
            const c = Qt.createComponent("../../src/qml/components/SettingsWindow.qml")
            verify(c.status === Component.Ready, c.errorString())
            win = c.createObject(null, { width: 900, height: 700 })
            verify(win !== null)
        }
        function cleanupTestCase() { win.destroy(); Theme.held = false }
        function cleanup() {
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before); Theme.pChanged()
            delete Theme.ts.insets; delete Theme.ts.radii; Theme.tsChanged(); wait(20)
        }
        function setPal(o) { Object.assign(Theme.p, o); Theme.pChanged(); wait(20) }
        function setTs(k, v) { Theme.ts[k] = v; Theme.tsChanged(); wait(20) }

        function rowOf(key) {
            let hit = null
            const walk = (it) => { if (Theme.scopeName(it) === "settings." + key) hit = it; for (const c of it.children) if (!hit) walk(c) }
            walk(win.contentItem)
            return hit
        }
        function faceOf(row) {
            for (const c of row.children) if (c.objectName === "settingsRowFace") return c
            return null
        }

        function test_unset_the_row_has_no_face() {
            const f = faceOf(rowOf("crossfade"))
            verify(f !== null)
            compare(f.role, "")
            compare(f.borderRole, "")
            compare(f.radius, 0)
            compare(Theme.radii.settingsRow, 4, "the medium class, as the hover fill drew")
        }

        function test_set_the_row_draws_its_face() {
            setPal({ settingsRow: "#203040" })
            const f = faceOf(rowOf("crossfade"))
            compare(f.role, "settingsRow")
            compare(f.color, Qt.color("#203040"))
        }

        function test_a_settings_scope_reaches_the_face() {
            setPal({ "@scoped": true, "settingsRow@settings": "#405060" })
            const f = faceOf(rowOf("crossfade"))
            compare(f.role, "settingsRow")
            compare(f.color, Qt.color("#405060"))
        }

        function test_the_edge_rings_the_face() {
            setPal({ "@parts": true, settingsRow: "#203040", "settingsRow::edge": "#ff0000" })
            const f = faceOf(rowOf("crossfade"))
            compare(f.borderRole, "settingsRow::edge")
            compare(f.borderWidth, 1)
        }

        // the gate is two bools: a palette write that moves neither notifies nothing
        SignalSpy { id: faceSpy; target: Theme; signalName: "settingsRowFaceChanged" }
        SignalSpy { id: edgeSpy; target: Theme; signalName: "settingsRowEdgeChanged" }
        function test_an_unrelated_palette_write_notifies_nothing() {
            faceSpy.clear(); edgeSpy.clear()
            setPal({ text: "#123456" })
            compare(faceSpy.count, 0); compare(edgeSpy.count, 0)
            setPal({ settingsRow: "#203040" })
            compare(faceSpy.count, 1); compare(edgeSpy.count, 0)
            setPal({ hover: "#654321" })
            compare(faceSpy.count, 1)
        }

        // the All colours shift sliders: the same face, lined up with the rows' faces
        function shiftRow(name) {
            win.tab = "appearance"; wait(50)
            let hit = null
            const walk = (it) => { if (it.objectName === name) hit = it; for (const c of it.children) if (!hit) walk(c) }
            walk(win.contentItem)
            return hit
        }
        function aFaceOf(row) {
            for (const c of row.children) if (c.objectName === "aRowFace") return c
            return null
        }
        function test_the_shift_sliders_unset_draw_as_before() {
            const r = shiftRow("tintShiftL:All colours")
            verify(r !== null)
            const f = aFaceOf(r)
            verify(f !== null)
            compare(f.role, ""); compare(f.borderRole, "")
            compare(f.x, 0); compare(f.y, 0); compare(f.width, r.width); compare(f.height, r.height)
            compare(f.radius, Theme.radii.medium)
        }
        function test_the_shift_sliders_are_cards_too() {
            setPal({ "@parts": true, settingsRow: "#203040", "settingsRow::edge": "#ff0000" })
            setTs("insets", { settingsHover: { left: 12, top: 2, right: 12, bottom: 2 } })
            setTs("radii", { settingsRow: 7 })
            const r = shiftRow("tintShiftL:All colours"), f = aFaceOf(r)
            compare(f.role, "settingsRow")
            compare(f.borderRole, "settingsRow::edge")
            compare(f.radius, 7)
            const g = faceOf(rowOf("allColours"))
            const pf = f.mapToItem(null, 0, 0), pg = g.mapToItem(null, 0, 0)
            compare(pf.x, pg.x, "left edges line up")
            compare(pf.x + f.width, pg.x + g.width, "right edges line up")
            compare(pf.y - (pg.y + g.height), 4, "the gap")
            const lab = shiftRow("tintShiftC:All colours")
            compare(aFaceOf(lab).mapToItem(null, 0, 0).y - (pf.y + f.height), 4)
        }

        function test_hover_replaces_the_face() {
            setPal({ settingsRow: "#203040" })
            win.show()
            const r = rowOf("crossfade"), f = faceOf(r)
            waitForRendering(r)
            mouseMove(r, 20, r.height / 2)
            tryCompare(f, "role", "hover")
            mouseMove(r, -50, -50)
            tryCompare(f, "role", "settingsRow")
            win.hide()
        }

        function test_hover_insets_space_the_faces_and_round_them() {
            setPal({ settingsRow: "#203040" })
            setTs("insets", { settingsHover: { left: 12, top: 2, right: 12, bottom: 2 } })
            const a = rowOf("prefetchNextTrack"), b = rowOf("playbackDevice")
            const fa = faceOf(a), fb = faceOf(b)
            compare(fa.x, 12); compare(fa.y, 2)
            compare(fa.width, a.width - 24); compare(fa.height, a.height - 4)
            const gap = fb.mapToItem(null, 0, 0).y - (fa.mapToItem(null, 0, 0).y + fa.height)
            compare(gap, 4)
            compare(fa.radius, 4)
            setTs("radii", { settingsRow: 9 })
            compare(fa.radius, 9)
            setTs("radii", { settingsRow: "full" })
            compare(fa.radius, fa.height / 2)
        }

        // a plugin row's ⚙ shares the switch's centre and draws the settings icon at the theme's icon size,
        // framed and as a link, with buttons taller and shorter than the switch
        function shown(name) {
            let hit = null
            const walk = (it) => { if (it.objectName === name && it.visible) hit = it; for (const c of it.children) if (!hit) walk(c) }
            walk(win.contentItem)
            return hit
        }
        function test_the_gear_centres_on_the_switch() {
            const cy = (it) => it.mapToItem(null, 0, it.height / 2).y
            const glyphOf = (it) => { for (const c of it.children) if (c.objectName === "iconGlyph") return c; return null }
            try {
                win.pluginList = [{ id: "soundcloud", name: "SoundCloud", version: "1.0.0", state: "running", enabled: true,
                                    settings: [{ key: "clientId", type: "string", label: "Client ID" }],
                                    capabilities: [], permissions: {}, warnings: [], grants: {} }]
                win.tab = "plugins"; wait(50)
                for (const ts of [{}, { pushButtons: "link" }, { buttonHeight: 40 }, { buttonHeight: 14, iconButtonSize: 14 }]) {
                    Object.assign(Theme.ts, ts); Theme.tsChanged(); wait(20)
                    const gear = shown("pluginSettings_soundcloud"), sw = shown("pluginOn_soundcloud")
                    verify(gear !== null && sw !== null)
                    fuzzyCompare(cy(gear), cy(sw), 0.5, JSON.stringify(ts))
                    const gl = glyphOf(gear)
                    verify(gl !== null)
                    compare(gear.name, "settings")
                    verify(gl.size >= Theme.glyph(14), "glyph " + gl.size)
                    compare(gear.framed, ts.pushButtons !== "link")
                    for (const k in ts) delete Theme.ts[k]
                    Theme.tsChanged(); wait(20)
                }
            } finally { win.pluginList = []; win.tab = "general" }
        }
    }
}
