import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/barstyles"

// `titleButtons` puts the title bar's window buttons on a framed face; `bare`
// (default) is the icon alone. The icon does not move between the two.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_iconbuttons.qml
Item {
    id: root
    width: 600; height: 240
    TitleBar { id: title; width: 600 }
    LayoutToggle { id: lay; x: 10; y: 60; layout: "grid" }
    // the bar's buttons and the transport sit in `player`
    Item { id: bar; x: 200; y: 60; width: 300; height: 60
           readonly property string themeScope: "player" }
    Component { id: transportC; TransportButton {} }

    TestCase {
        name: "IconButtons"
        when: windowShown
        property var savedP: ({})
        function initTestCase() {
            savedP = Object.assign({}, Theme.p)
            // the transport reacts only with a track
            Function("return this")().PlayerState = { hasTrack: true, isPlaying: false }
            Function("return this")().Player = { next() {}, previous() {}, togglePlay() {} }
        }
        function cleanup() {
            mouseMove(root, root.width - 2, root.height - 2); wait(20)
            for (const k of ["titleButtons", "toolButtons", "transportButtons", "buttonPress"]) delete Theme.ts[k]
            Theme.tsChanged()
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, savedP); Theme.pChanged(); wait(20)
        }
        // the flat-button recipe (docs/theme-format.md, Flat buttons), as ThemeStore draws it
        function flat(extra) {
            Object.assign(Theme.p, { "@parts": true, "@scoped": true, button: "#202020", buttonHover: "#808080",
                                     buttonPress: "#909090", buttonActive: "#405060", accent: "#3060ff",
                                     titleButton: "#00000000", titleButtonHover: "#808080", titleButtonPress: "#909090",
                                     titleButtonActive: "#405060", titleButtonBorder: "#00000000", titleButtonBorderHover: "#ff0000",
                                     closeFace: "#00000000", closeFaceHover: "#808080", closeFacePress: "#909090",
                                     iconFace: "#00000000", iconFaceHover: "#808080", iconFacePress: "#909090",
                                     iconFaceActive: "#405060", "iconFace::edge": "#00000000", "iconFaceHover::edge": "#ff0000",
                                     "button@player": "#00000000", "buttonHover@player": "#808080",
                                     "buttonPress@player": "#909090", "buttonActive@player": "#405060",
                                     "button::edge@player": "#00000000", "buttonHover::edge@player": "#ff0000",
                                     "buttonPress::edge@player": "#ff0000", "buttonActive::edge@player": "#00000000" }, extra || {})
            Theme.pChanged()
            Theme.ts.titleButtons = "button"; Theme.ts.toolButtons = "button"; Theme.ts.transportButtons = "button"
            Theme.ts.buttonPress = "face"; Theme.tsChanged(); wait(20)
        }
        function same(a, b) { return Qt.colorEqual(a, Qt.color(b)) }
        function bareFace(s) { return s.color.a === 0 && (s.borderWidth === 0 || s.borderColor.a === 0) }
        function set(v) { Theme.ts.titleButtons = v; Theme.tsChanged(); wait(20) }

        function buttons() {   // every IconButton in the title bar, in order
            const out = []
            function walk(it) {
                for (const c of it.children) {
                    if (c.objectName === "titleButton") out.push(c)
                    else walk(c)
                }
            }
            walk(title)
            return out
        }
        function faceOf(b) {
            for (const c of b.children) if (c.objectName === "iconFace") return c
            return null
        }
        function glyphOf(b) {
            for (const c of b.children) if (c.objectName === "iconGlyph") return c
            return null
        }
        function centreOf(b) {
            const g = glyphOf(b)
            return g.mapToItem(title, g.width / 2, g.height / 2)
        }

        // A held button sinks: the glyph moves a pixel down and right while
        // the mouse is down and comes back when it is let go.
        function test_sink_moves_the_glyph_while_it_is_held() {
            const b = buttons()[0]
            const rest = centreOf(b)
            Theme.ts.buttonPress = "sink"; Theme.tsChanged(); wait(20)
            compare(Math.round(centreOf(b).x), Math.round(rest.x), "nothing moves until it is pressed")
            mousePress(b, b.width / 2, b.height / 2)
            wait(20)
            const held = centreOf(b)
            compare(Math.round(held.x - rest.x), 1)
            compare(Math.round(held.y - rest.y), 1)
            mouseRelease(b, b.width / 2, b.height / 2)
            wait(20)
            const back = centreOf(b)
            compare(Math.round(back.x), Math.round(rest.x))
            compare(Math.round(back.y), Math.round(rest.y))
            delete Theme.ts.buttonPress; Theme.tsChanged(); wait(20)
        }

        // A gap of nought is nought: two framed faces touch. The button's
        // box is its face when it has one, so nothing but buttonGap separates
        // them.
        function test_button_gap_is_the_whole_gap() {
            Theme.ts.titleButtons = "button"; Theme.ts.buttonGap = 0; Theme.tsChanged(); wait(20)
            const bs = buttons()
            const a = faceOf(bs[bs.length - 2]), b = faceOf(bs[bs.length - 1])
            const ar = a.mapToItem(null, a.width, 0), bl = b.mapToItem(null, 0, 0)
            compare(Math.round(bl.x - ar.x), 0, "the faces touch")
            Theme.ts.buttonGap = 6; Theme.tsChanged(); wait(20)
            const ar2 = a.mapToItem(null, a.width, 0), bl2 = b.mapToItem(null, 0, 0)
            compare(Math.round(bl2.x - ar2.x), Theme.gap(6))
            delete Theme.ts.buttonGap; delete Theme.ts.titleButtons; Theme.tsChanged(); wait(20)
        }

        function test_bare_draws_no_face() {
            const bs = buttons()
            verify(bs.length >= 6)   // search settings pin minimize maximize close
            for (const b of bs) {
                compare(b.framed, false)
                compare(faceOf(b).visible, false)
                compare(b.width, b.size)   // the icon's own size, as it was
            }
        }

        function test_button_gives_every_icon_a_face_and_moves_none() {
            const bs = buttons()
            const before = bs.map(centreOf)
            set("button")
            for (let i = 0; i < bs.length; ++i) {
                const b = bs[i]
                compare(b.framed, true)
                compare(faceOf(b).visible, true)
                compare(b.width, b.frameWidth)
                compare(b.height, b.frameHeight)
                // the bar is 24 high and the face must fit in it
                verify(b.height <= title.height)
                const now = centreOf(b)
                compare(Math.round(now.x), Math.round(before[i].x))
                compare(Math.round(now.y), Math.round(before[i].y))
            }
            // and back
            set("bare")
            for (let i = 0; i < bs.length; ++i) {
                compare(faceOf(bs[i]).visible, false)
                const now = centreOf(bs[i])
                compare(Math.round(now.x), Math.round(before[i].x))
                compare(Math.round(now.y), Math.round(before[i].y))
            }
        }

        // ---- flat buttons: the button style with a clear rest face ----
        function test_a_flat_title_button_shows_its_face_only_under_the_pointer() {
            flat()
            const b = buttons()[0], f = faceOf(b)
            verify(bareFace(f), "no face and no edge at rest")
            mouseMove(b, b.width / 2, b.height / 2); wait(20)
            verify(same(f.color, "#808080"), "the hover face")
            verify(same(f.borderColor, "#ff0000"), "the hover frame")
            mousePress(b, b.width / 2, b.height / 2); wait(20)
            verify(same(f.color, "#909090"), "the press face")
            mouseRelease(b, -1, -1); wait(20)
            // the close button too
            const bs = buttons(), c = bs[bs.length - 1], cf = faceOf(c)
            compare(c.face, "close")
            mouseMove(root, root.width - 2, root.height - 2); wait(20)
            verify(bareFace(cf), "close: no face and no edge at rest")
            mouseMove(c, c.width / 2, c.height / 2); wait(20)
            verify(same(cf.color, "#808080"), "close: the hover face")
            verify(same(cf.borderColor, "#ff0000"), "close: the hover frame")
        }
        function test_a_flat_tool_button_shows_its_face_only_under_the_pointer() {
            flat()
            const list = findChild(lay, "layout-list")
            verify(bareFace(list), "no face and no edge at rest")
            verify(same(findChild(lay, "layout-grid").color, "#405060"), "the chosen one keeps its face")
            mouseMove(list, list.width / 2, list.height / 2); wait(20)
            verify(same(list.color, "#808080"), "the hover face")
            verify(same(list.borderColor, "#ff0000"), "the hover frame")
            mousePress(list, list.width / 2, list.height / 2); wait(20)
            verify(same(list.color, "#909090"), "the press face")
            mouseRelease(list, -1, -1); wait(20)
        }
        function test_a_flat_transport_button_shows_its_face_only_under_the_pointer() {
            flat()
            const t = createTemporaryObject(transportC, bar, { which: "next" })
            const g = findChild(t, "transportButton"), f = faceOf(g)
            compare(g.framed, true)
            verify(bareFace(f), "no face and no edge at rest")
            mouseMove(t, t.width / 2, t.height / 2); wait(20)
            verify(same(f.color, "#808080"), "the hover face")
            verify(same(f.borderColor, "#ff0000"), "the hover frame")
            mousePress(t, t.width / 2, t.height / 2); wait(20)
            verify(same(f.color, "#909090"), "the press face")
            verify(same(f.borderColor, "#ff0000"), "the press frame")
            mouseRelease(t, -1, -1); wait(20)
        }
        // the play disc keeps its disc, bare, framed and flat
        function test_the_play_disc_keeps_its_disc_data() {
            return [ { tag: "bare", flat: false, style: "bare" }, { tag: "button", flat: false, style: "button" },
                     { tag: "flat", flat: true, style: "button" } ]
        }
        function test_the_play_disc_keeps_its_disc(d) {
            if (d.flat) flat()
            else { Theme.p.accent = "#3060ff"; Theme.pChanged(); Theme.ts.transportButtons = d.style; Theme.tsChanged(); wait(20) }
            const t = createTemporaryObject(transportC, bar, { which: "play", disc: true })
            let disc = null
            for (const c of t.children) if (c.radius !== undefined && c.role !== undefined && c.visible) disc = c
            verify(disc !== null, "a disc is drawn")
            verify(same(disc.color, "#3060ff"), "on the accent")
            compare(findChild(t, "transportButton").framed, false, "no frame under the disc")
        }
    }
}
