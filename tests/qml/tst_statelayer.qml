import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// State layers as a palette recipe (docs/theme-format.md, State layers): a state face is
// the resting face with the content's colour over it. ThemeStore resolves the `kind`
// layers and composites a plain stack to `@flat` (tst_themetree); this drives the drawn
// form. Unset, every new state draws the face it drew before.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_statelayer.qml
Item {
    id: root
    width: 700; height: 460
    focus: true

    PushButton { id: btn; x: 10; y: 10; width: 100; height: 30; label: "Save" }
    PushButton { id: on; x: 120; y: 10; width: 100; height: 30; label: "On"; active: true }
    PushButton { id: rnd; x: 230; y: 10; width: 30; height: 30; label: "R"; round: true }
    PushButton { id: prim; x: 270; y: 10; width: 80; height: 30; label: "OK"; accent: true }
    SelectTab { id: tab; x: 360; y: 10; label: "Library"; style: "button"; width: 100; height: 30
                hover: tabMa.containsMouse; pressed: tabMa.pressed
                MouseArea { id: tabMa; anchors.fill: parent; hoverEnabled: true } }
    IconButton { id: ib; x: 480; y: 10; name: "settings"; framed: true; face: "icon"; ink: "text"
                 active: true; hovered: ibMa.containsMouse; pressed: ibMa.pressed
                 MouseArea { id: ibMa; anchors.fill: parent; hoverEnabled: true } }
    MediaTile { id: tile; x: 10; y: 100; width: 200; title_: "Song"; meta_: "Artist" }
    DropMenu { id: dm; held: true }
    Component { id: songComp; ChannelTrackRow { width: 300; title: "One" } }

    TestCase {
        name: "StateLayer"
        when: windowShown
        // what the faces are at rest, distinct so a wrong fallback shows
        readonly property var rest: ({ button: "#202020", buttonHover: "#808080", buttonActive: "#405060",
                                       buttonFocus: "#303030", tabFace: "#2a2a2a", card: "#181818",
                                       cardHover: "#404040", cardSelected: "#603030", hover: "#505050",
                                       selected: "#305030", text: "#e0e0e0", textOnButton: "#f0f0f0" })
        property var saved: ({})
        function initTestCase() {
            Theme.held = true
            saved = Object.assign({}, Theme.p)
            palette({})
        }
        function cleanupTestCase() {
            Theme.held = false
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, saved); Theme.pChanged()
        }
        function cleanup() {
            mouseMove(root, 690, 450); wait(20)
            root.forceActiveFocus()
            palette({})
        }
        function palette(extra) {
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, rest, extra); Theme.pChanged(); wait(20)
        }
        // the drawn form of `{ layers: [ face, { ink, opacity } ] }`, as ThemeFormat::flatStack writes it
        function over(face, ink, a) {
            const f = Qt.color(face), i = Qt.color(ink)
            const mix = (x, y) => x * (1 - a) + y * a
            const hex = (v) => ("0" + Math.round(v * 255).toString(16)).slice(-2)
            return { layers: [{ colour: face, "@kind": "face" }, { colour: ink, opacity: a, "@kind": "ink" }],
                     "@flat": "#" + hex(mix(f.r, i.r)) + hex(mix(f.g, i.g)) + hex(mix(f.b, i.b)) }
        }
        function same(a, b) { return Qt.colorEqual(Qt.color(a.toString()), Qt.color(b.toString())) }
        function face(item, name) { return name ? findChild(item, name) : item }
        // every object under an item, visual or not
        function count(item) {
            let n = 1
            const d = item.data
            if (d) for (let i = 0; i < d.length; ++i) n += count(d[i])
            return n
        }
        function menuRows() {
            const out = []
            const walk = (it) => { if (it.objectName === "menuRow") out.push(it); for (const c of it.children) walk(c) }
            walk(dm.contentItem)
            return out
        }

        // ---- unset: each new state draws what that state drew before ----------------------
        function test_unset_active_hover_keeps_the_active_face() {
            mouseMove(on, 50, 15); wait(20)
            compare(on.role, "buttonActiveHover")
            verify(same(on.color, rest.buttonActive), on.color)
            mouseMove(ib, ib.width / 2, ib.height / 2); wait(20)
            compare(face(ib, "iconFace").role, "iconFaceActiveHover")
            verify(same(face(ib, "iconFace").color, rest.buttonActive), "the icon's on face: buttonActive's chain")
        }
        function test_unset_focus_is_the_buttons() {
            tab.forceActiveFocus(); wait(20)
            const tf = face(tab, "tabFace") || tab
            compare(tf.role, "tabFaceFocus")
            verify(same(tf.color, rest.buttonFocus), "buttonFocus, not tabFace: " + tf.color)
            rnd.forceActiveFocus(); wait(20)
            compare(rnd.role, "roundFaceFocus")
            verify(same(rnd.color, rest.buttonFocus), rnd.color)
            prim.forceActiveFocus(); wait(20)
            compare(prim.role, "primaryFaceFocus")
            verify(same(prim.color, Theme.roleColour("primaryFace")), prim.color)
        }
        function test_unset_card_press_and_playing_hover() {
            const g = tile.children[0]
            mouseMove(tile, 100, 40); wait(20)
            compare(g.role, "cardHover")
            mousePress(tile, 100, 40); wait(20)
            compare(g.role, "cardPress")
            verify(same(g.color, rest.cardHover), "held: the hover face " + g.color)
            mouseRelease(tile, 100, 40); wait(20)
            tile.selected = true; wait(20)
            compare(g.role, "cardSelectedHover")
            verify(same(g.color, rest.cardSelected), "playing under the pointer: the playing face " + g.color)
            tile.selected = false
        }
        function test_unset_row_press_and_selected_hover() {
            const row = createTemporaryObject(songComp, root, { x: 300, y: 330 })
            mouseMove(row, 150, row.height / 2); wait(20)
            compare(row.role, "hover")
            mousePress(row, 150, row.height / 2); wait(20)
            compare(row.role, "hoverPress")
            verify(same(row.color, rest.hover), row.color)
            mouseRelease(row, 150, row.height / 2); wait(20)
            row.current = true; wait(20)
            compare(row.role, "selectedHover")
            verify(same(row.color, rest.selected), row.color)
        }

        // ---- the recipe -------------------------------------------------------------------------
        function test_a_button_takes_the_layer_over_its_face() {
            palette({ buttonHover: over(rest.button, rest.textOnButton, 0.08),
                      buttonActiveHover: over(rest.buttonActive, rest.textOnButton, 0.08),
                      buttonFocus: over(rest.button, rest.textOnButton, 0.10) })
            mouseMove(btn, 50, 15); wait(20)
            verify(same(btn.color, Theme.p.buttonHover["@flat"]), btn.color)
            compare(btn.blending, false, "one colour: no layer renderer")
            compare(btn.everBlended, false)
            mouseMove(on, 50, 15); wait(20)
            verify(same(on.color, Theme.p.buttonActiveHover["@flat"]), "hover over on: " + on.color)
            mouseMove(root, 690, 450); wait(20)
            btn.forceActiveFocus(); wait(20)
            verify(same(btn.color, Theme.p.buttonFocus["@flat"]), "focus: " + btn.color)
        }
        function test_tab_and_icon_states() {
            palette({ tabFaceHover: over(rest.tabFace, rest.textOnButton, 0.08),
                      tabFaceFocus: over(rest.tabFace, rest.textOnButton, 0.10),
                      iconFaceActiveHover: over(rest.buttonActive, rest.text, 0.08) })
            const tf = face(tab, "tabFace") || tab
            mouseMove(tab, 50, 15); wait(20)
            verify(same(tf.color, Theme.p.tabFaceHover["@flat"]), tf.color)
            mouseMove(root, 690, 450); wait(20)
            tab.forceActiveFocus(); wait(20)
            verify(same(tf.color, Theme.p.tabFaceFocus["@flat"]), tf.color)
            mouseMove(ib, ib.width / 2, ib.height / 2); wait(20)
            verify(same(face(ib, "iconFace").color, Theme.p.iconFaceActiveHover["@flat"]), face(ib, "iconFace").color)
        }
        function test_a_card_layer_costs_no_object() {
            const g = tile.children[0]
            const before = count(tile)
            palette({ cardHover: over(rest.card, rest.text, 0.08), cardPress: over(rest.card, rest.text, 0.10),
                      cardSelectedHover: over(rest.cardSelected, rest.text, 0.08) })
            compare(count(tile), before, "no object at rest")
            mouseMove(tile, 100, 40); wait(20)
            verify(same(g.color, Theme.p.cardHover["@flat"]), g.color)
            compare(count(tile), before, "no object under the pointer")
            mousePress(tile, 100, 40); wait(20)
            verify(same(g.color, Theme.p.cardPress["@flat"]), g.color)
            compare(count(tile), before, "no object held")
            compare(g.everBlended, false, "never the layer renderer")
            mouseRelease(tile, 100, 40); wait(20)
            tile.selected = true; wait(20)
            verify(same(g.color, Theme.p.cardSelectedHover["@flat"]), g.color)
            tile.selected = false
        }
        function test_rows_take_the_scoped_wash() {
            const wash = (a) => ({ colour: rest.text, opacity: a, "@kind": "Ink.Text" })
            palette({ "hover@row": wash(0.08), "hoverPress@row": wash(0.10), "@scoped": true })
            const row = createTemporaryObject(songComp, root, { x: 300, y: 330 })
            mouseMove(row, 150, row.height / 2); wait(20)
            fuzzyCompare(row.color.a, 0.08, 0.01)
            verify(Math.abs(row.color.r - Qt.color(rest.text).r) < 0.01, "the text's colour " + row.color)
            mousePress(row, 150, row.height / 2); wait(20)
            fuzzyCompare(row.color.a, 0.10, 0.01)
            mouseRelease(row, 150, row.height / 2); wait(20)
        }
        function test_menu_entries_take_the_scoped_wash() {
            const wash = (a) => ({ colour: rest.text, opacity: a, "@kind": "Ink.Text" })
            palette({ "hover@menu": wash(0.08), "hoverPress@menu": wash(0.10), "@scoped": true })
            // not openAt(): it reaches for WindowCtl, which lives in melo's binary
            dm.actions = [{ label: "Copy", act: () => {} }, { label: "Paste", act: () => {} }]
            dm.show()
            tryVerify(() => menuRows().length === 2)
            wait(50)
            const frame = menuRows()[0].frame
            dm.hi = 0            // as the pointer's hover sets it
            compare(frame.role, "hover")
            fuzzyCompare(frame.color.a, 0.08, 0.01)
            // a held entry: the offscreen runner sends no press to a popup window, so
            // the entry's press face is checked by scripts/bar-editor/statelayer.sh
            dm.hide()
        }
    }
}
