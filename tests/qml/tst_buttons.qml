import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/barstyles"

// Every button takes the theme's button height, faceOf()'s faces and its sink.
// An off button reacts to nothing, since a lit face promises a click; the
// primary keeps its accent while held; an on button, already picked, does not
// hover.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_buttons.qml
Item {
    width: 500; height: 240

    PushButton { id: plain; label: "Save" }
    PushButton { id: off;   y: 50; label: "Save"; enabled: false }
    PushButton { id: prim;  y: 100; label: "OK"; accent: true }
    PushButton { id: chosen; x: 200; label: "Grid"; active: true }
    PushButton { id: del; x: 200; y: 50; label: "Delete"; danger: true }
    PushButton { id: pageAct; x: 420; y: 100; label: "Play all"; intent: "pageAction" }
    PushButton { id: pageOff; x: 420; y: 130; label: "Refresh"; intent: "pageAction"; enabled: false }
    PushButton { id: roundBtn; x: 300; y: 100; label: "↻"; round: true; width: 28 }
    PushButton { id: roundOff; x: 340; y: 100; label: "↻"; round: true; width: 28; enabled: false }
    // no PlayerState in the test runner, so this one has no track: disabled
    TransportButton { id: tb; y: 150; which: "play" }
    TransportButton { id: pill; x: 60; y: 150; which: "prev"; disc: true; pillW: 35; pillH: 13
                      width: implicitWidth; height: implicitHeight }
    // a tab strip in the button style, a dropdown's head, a bare icon that is on
    SelectTab { id: tab; objectName: "tab1"; x: 300; y: 0; label: "Library"; style: "button"; width: implicitWidth; height: Theme.btnH
                hover: tabMa.containsMouse; pressed: tabMa.pressed
                MouseArea { id: tabMa; anchors.fill: parent; hoverEnabled: true } }
    Item { id: fakeMenu; property bool visible_: false; property Item owner: null; visible: visible_ }
    TransportButton { id: disc; x: 120; y: 150; which: "play"; disc: true }
    TransportButton { id: vdisc; x: 170; y: 150; which: "play"; disc: true; role: "vfd"; glyphInk: "highlight" }
    TransportButton { id: wide; x: 220; y: 150; which: "next"; pillW: 60; width: implicitWidth; height: implicitHeight }
    // a disc on a face that is not the accent, bare and inside a scope that sets its words
    TransportButton { id: paleDisc; x: 260; y: 150; which: "play"; disc: true; role: "button" }
    Item { x: 300; y: 150; width: 40; height: 40
           readonly property string themeScope: "bar.play"
           TransportButton { id: scopedDisc; which: "play"; disc: true; role: "button" } }
    SelectTab { id: ftab; x: 420; y: 200; label: "Focus"; style: "button"; width: implicitWidth; height: Theme.btnH }
    SelectHead { id: head; x: 300; y: 60; label: "Pick"; menu: fakeMenu }
    IconButton { id: pin; x: 300; y: 120; name: "pin"; active: true }
    IconButton { id: pinFramed; x: 350; y: 120; name: "pin"; active: true; framed: true }
    IconButton { id: gear; x: 400; y: 120; name: "settings"; framed: true; face: "icon"; ink: "text" }
    LayoutToggle { id: lay; x: 300; y: 170; layout: "grid" }

    TestCase {
        name: "Buttons"
        when: windowShown

        function set(k, v) { Theme.ts[k] = v; Theme.tsChanged(); wait(20) }
        function cleanup() {
            for (const k of ["buttonPress", "buttonHeight", "controlScale", "transportButtons", "toolButtons", "pageActions"])
                delete Theme.ts[k]
            Theme.tsChanged(); wait(20)
        }
        function find(item, name) {
            for (const c of item.children) {
                if (c.objectName === name) return c
                const deep = find(c, name)
                if (deep !== null) return deep
            }
            return null
        }
        function labelOffset(btn) { return find(btn, "btnLabel").anchors.horizontalCenterOffset }

        // ---- the size ----
        function test_a_loading_tab_shimmers_its_words() {
            const sheen = find(tab, "loading")
            verify(sheen !== null)
            verify(sheen.item === null)        // nothing built while not loading
            tab.loading = true
            verify(sheen.item !== null)
            const band = find(sheen.item, "sheenBand")
            verify(band.visible)
            // the band covers the words, inside the box
            const label = sheen.item.label
            verify(band.x <= label.x && band.x + band.width >= label.x + label.width)
            compare(label.opacity, 1)
            tab.loading = false
            verify(sheen.item === null)
        }

        function test_a_loading_tab_puts_no_wash_on_its_box() {
            const role = tab.role
            tab.loading = true
            compare(tab.role, role)
            compare(find(tab, "skeletonGround"), null)
            // the only thing drawn is the words, smaller than the box
            const band = find(find(tab, "loading").item, "sheenBand")
            verify(band.width < tab.width)
            verify(band.height < tab.height)
            tab.loading = false
        }

        function test_a_loading_tab_follows_the_skeleton_style_data() {
            return [{ tag: "pulse", style: "pulse" }, { tag: "still", style: "still" }]
        }
        function test_a_loading_tab_follows_the_skeleton_style(d) {
            Theme.ts.skeletonStyle = d.style; Theme.tsChanged(); wait(20)
            tab.loading = true
            const sheen = find(tab, "loading").item
            verify(!find(sheen, "sheenBand").visible)
            if (d.style === "still") compare(sheen.label.opacity, sheen.rest)
            else { wait(400); verify(sheen.label.opacity < 1 && sheen.label.opacity >= sheen.rest - 0.01) }
            tab.loading = false
            compare(find(tab, "loading").item, null)
            delete Theme.ts.skeletonStyle; Theme.tsChanged(); wait(20)
        }

        function test_a_button_is_the_height_the_theme_gives_buttons() {
            compare(plain.height, Theme.btnH)
            compare(Theme.btnH, 22)     // the default
            set("buttonHeight", 30)
            compare(Theme.btnH, 30)
            compare(plain.height, 30)
            compare(prim.height, 30)
            // pixels at ×1 control scale, like everything clickable
            set("controlScale", 2)
            compare(plain.height, 60)
        }

        // ---- the press ----
        function test_a_held_button_takes_the_press_face_and_sinks() {
            set("buttonPress", "sink")
            compare(plain.role, "button")
            compare(labelOffset(plain), 0)
            mousePress(plain, plain.width / 2, plain.height / 2)
            wait(20)
            compare(plain.held, true)
            compare(plain.role, "buttonPress")
            compare(labelOffset(plain), 1)
            mouseRelease(plain, plain.width / 2, plain.height / 2)
            wait(20)
            compare(plain.held, false)
            compare(labelOffset(plain), 0)
        }

        // ---- off means off ----
        function test_a_disabled_button_takes_no_face_and_does_not_sink() {
            set("buttonPress", "sink")
            mouseMove(off, off.width / 2, off.height / 2)
            wait(20)
            compare(off.hovered, false)
            compare(off.role, "buttonDisabled")
            mousePress(off, off.width / 2, off.height / 2)
            wait(20)
            compare(off.held, false)
            compare(off.role, "buttonDisabled", "a disabled button must not take the press face")
            compare(labelOffset(off), 0, "a disabled button must not sink")
            mouseRelease(off, off.width / 2, off.height / 2)
            wait(20)
        }

        // disabled and keyboard focus have faces of their own, which follow the rest face
        function test_disabled_and_focus_faces() {
            compare(Theme.faceOf("button", true, true, true, true, true), "buttonDisabled")
            compare(Theme.faceOf("button", false, false, false, false, true), "buttonFocus")
            compare(Theme.faceOf("button", true, false, false, false, true), "buttonHover")
            compare(Theme.faceOf("button", false, false, true, false, true), "buttonActive")
            compare(Theme.faceOf("button", false, false, false), "button")
            compare(Theme.roleParents.buttonDisabled, "button")
            compare(Theme.roleParents.buttonFocus, "button")
            compare(Theme.roleParents.inputFocus, "input")
            const face = findChild(tb, "transportButton")
            compare(findChild(face, "iconFace").role, "buttonDisabled", "no track: the transport is off")
            ftab.forceActiveFocus()
            compare(ftab.role, "tabFaceFocus")
            compare(ftab.color, Theme.roleColour("buttonFocus"))
            ftab.focus = false
            compare(ftab.role, "tabFace")
        }

        // the disc's press face and glyph ink; a framed key may be wider than high
        function test_disc_press_face_glyph_ink_and_wide_keys() {
            compare(disc.pressRole, "accentPress")
            compare(Theme.chainOf("accentPress"), ["accentPress", "accentHover", "accent"])
            compare(vdisc.hoverRole, "vfd", "no vfdHover, none derived: the face itself")
            compare(vdisc.pressRole, vdisc.hoverRole, "a face with no press of its own keeps its hover")
            compare(findChild(disc, "transportButton").ink, "textOnAccent")
            compare(findChild(vdisc, "transportButton").ink, "highlight")
            compare(findChild(vdisc, "transportButton").color, Theme.inkColour("highlight"))
            set("transportButtons", "button")
            const face = findChild(findChild(wide, "transportButton"), "iconFace")
            compare(wide.implicitHeight, wide.size)
            compare(face.width, 60)
            compare(face.height, wide.size)
        }

        // the disc's words: textOnAccent on an accent face or where the button's scope sets it, else textOnButton
        function test_a_disc_glyph_reads_on_its_face() {
            const before = Object.assign({}, Theme.p)
            Theme.p.accent = "#cc3333"; Theme.p.button = "#f0f0f0"
            Theme.p.textOnAccent = "#ffffff"; Theme.p.textOnButton = "#202020"
            Theme.pChanged(); wait(20)
            compare(findChild(disc, "transportButton").ink, "textOnAccent", "accent face")
            compare(findChild(paleDisc, "transportButton").ink, "textOnButton", "a face that is not the accent")
            compare(findChild(paleDisc, "transportButton").color, Qt.color("#202020"))
            compare(findChild(scopedDisc, "transportButton").ink, "textOnButton", "the scope sets nothing")
            Theme.p["@scoped"] = true; Theme.p["textOnAccent@bar.play"] = "#d4d5d1"
            Theme.pChanged(); wait(20)
            compare(findChild(scopedDisc, "transportButton").ink, "textOnAccent", "the scope sets the words")
            compare(findChild(paleDisc, "transportButton").ink, "textOnButton")
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before)
            Theme.pChanged(); wait(20)
        }

        // ---- the primary one ----
        function test_the_accent_keeps_its_colour_while_it_is_held() {
            set("buttonPress", "sink")
            mousePress(prim, prim.width / 2, prim.height / 2)
            wait(20)
            compare(prim.held, true)
            compare(prim.role, "primaryFacePress")
            compare(Theme.roleColour("primaryFacePress"), Theme.roleColour("accentHover"), "unset, held is the hover accent")
            compare(labelOffset(prim), 1, "the accent still sinks")
            mouseRelease(prim, prim.width / 2, prim.height / 2)
            wait(20)
            compare(labelOffset(prim), 0)
        }

        // a primary push button takes the primary faces and words: the accent's until set
        function test_a_primary_button_takes_the_primary_faces() {
            mouseMove(plain, -50, -50); wait(20)
            compare(prim.role, "primaryFace")
            compare(find(prim, "btnLabel").ink, "textOnPrimary")
            compare(find(prim, "btnLabel").color, Theme.textOnAccent)
            mouseMove(prim, prim.width / 2, prim.height / 2); wait(20)
            compare(prim.role, "primaryFaceHover")
            mouseMove(plain, -50, -50); wait(20)
            compare(Theme.faceOf("primary", false, true), "primaryFace", "held off the button, no press face")
            set("buttonPress", "none")
            compare(Theme.faceOf("primary", true, true), "primaryFaceHover")
            const before = Object.assign({}, Theme.p)
            Theme.p.accent = "#cc3333"; Theme.p.textOnAccent = "#000000"
            Theme.p.primaryFace = "#123456"; Theme.p.textOnPrimary = "#fedcba"
            Theme.pChanged(); wait(20)
            compare(prim.color, Qt.color("#123456"))
            compare(find(prim, "btnLabel").color, Qt.color("#fedcba"))
            compare(Theme.textOnAccent, Qt.color("#000000"), "the accent's words keep their own")
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before)
            Theme.pChanged(); wait(20)
        }

        // a page's main action is a plain button until the theme makes page actions primary
        function test_a_page_action_is_primary_only_where_the_theme_says() {
            mouseMove(plain, -50, -50); wait(20)
            compare(Theme.pageActions, "secondary")
            compare(pageAct.role, "button")
            compare(pageAct.ink, "textOnButton")
            set("pageActions", "primary")
            compare(pageAct.role, "primaryFace")
            compare(pageAct.ink, "textOnPrimary")
            compare(del.role, "button", "a button that is no page action stays")
            mouseMove(pageAct, pageAct.width / 2, pageAct.height / 2); wait(20)
            compare(pageAct.role, "primaryFaceHover")
            set("buttonPress", "face")
            mousePress(pageAct, pageAct.width / 2, pageAct.height / 2); wait(20)
            compare(pageAct.role, "primaryFacePress", "held")
            mouseRelease(pageAct, pageAct.width / 2, pageAct.height / 2); wait(20)
            mouseMove(plain, -50, -50); wait(20)
            // one that cannot be pressed is a plain disabled button
            compare(pageOff.role, "buttonDisabled")
            compare(pageOff.ink, "textOnButton")
            set("pageActions", "secondary")
            compare(pageAct.role, "button")
            compare(pageOff.role, "buttonDisabled")
        }

        // primaryFace::edge rings the primary button, at rest and under the pointer; unset, no ring
        function test_a_primary_button_takes_its_edge() {
            mouseMove(plain, -50, -50); wait(20)
            compare(prim.borderWidth, 0, "unset: no ring")
            const before = Object.assign({}, Theme.p)
            Theme.p["@parts"] = true
            Theme.p["primaryFace::edge"] = "#ff0000"
            Theme.pChanged(); wait(20)
            compare(prim.borderWidth, 1)
            compare(prim.borderColor, Qt.color("#ff0000"))
            mouseMove(prim, prim.width / 2, prim.height / 2); wait(20)
            compare(prim.role, "primaryFaceHover")
            compare(prim.borderColor, Qt.color("#ff0000"), "the hover face keeps the edge")
            mouseMove(plain, -50, -50); wait(20)
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before)
            Theme.pChanged(); wait(20)
            compare(prim.borderWidth, 0)
        }

        // ---- on is already the answer ----
        function test_an_active_button_does_not_hover() {
            compare(chosen.role, "buttonActive")
            compare(chosen.borderRole, "border")
            mouseMove(chosen, chosen.width / 2, chosen.height / 2)
            wait(20)
            compare(chosen.hovered, true, "the pointer is on it")
            compare(chosen.role, "buttonActiveHover")
            compare(chosen.color, Theme.roleColour("buttonActive"), "the chosen one does not light up until a theme says")
            compare(chosen.borderRole, "border", "nor does its edge")
            // and it still sinks, because a press is what the hand is doing now
            set("buttonPress", "sink")
            mousePress(chosen, chosen.width / 2, chosen.height / 2)
            wait(20)
            compare(chosen.role, "buttonPress")
            compare(labelOffset(chosen), 1)
            mouseRelease(chosen, chosen.width / 2, chosen.height / 2)
            wait(20)
            compare(chosen.role, "buttonActiveHover")
            // park the pointer off it again for the tests that follow
            mouseMove(plain, -50, -50)
            wait(20)
        }

        // ---- a danger button's label is the danger colour ----
        function test_a_danger_button_takes_the_danger_colour() {
            compare(find(del, "btnLabel").color, Theme.danger)
            compare(del.role, "button", "the face is a button's")
            compare(find(plain, "btnLabel").color, Theme.text)
        }

        // a round button takes the round faces: at rest, under the pointer, held
        function test_a_round_button_takes_the_round_faces() {
            set("buttonPress", "sink")
            compare(roundBtn.role, "roundFace")
            mouseMove(roundBtn, roundBtn.width / 2, roundBtn.height / 2); wait(20)
            compare(roundBtn.role, "roundFaceHover")
            mousePress(roundBtn, roundBtn.width / 2, roundBtn.height / 2); wait(20)
            compare(roundBtn.role, "roundFacePress")
            mouseRelease(roundBtn, roundBtn.width / 2, roundBtn.height / 2); wait(20)
            mouseMove(plain, -50, -50); wait(20)
            compare(roundBtn.role, "roundFace")
        }

        // off, a round button takes its own disabled face, the button's until set
        function test_a_disabled_round_button_takes_its_own_face() {
            compare(roundOff.role, "roundFaceDisabled")
            mouseMove(roundOff, roundOff.width / 2, roundOff.height / 2); wait(20)
            compare(roundOff.role, "roundFaceDisabled")
            mouseMove(plain, -50, -50); wait(20)
            compare(Theme.roleColour("roundFaceDisabled"), Theme.roleColour("buttonDisabled"))
            compare(Theme.faceOf("round", false, false, false, false, true), "roundFaceFocus")
            compare(Theme.roleColour("roundFaceFocus"), Theme.roleColour("buttonFocus"))
        }

        // an icon toggle takes the icon faces: off, under the pointer, held, on
        function test_an_icon_toggle_takes_the_icon_faces() {
            set("buttonPress", "sink"); set("toolButtons", "button")
            const list = find(lay, "layout-list"), grid = find(lay, "layout-grid")
            compare(grid.role, "iconFaceActive")
            compare(list.role, "iconFace")
            mouseMove(list, list.width / 2, list.height / 2); wait(20)
            compare(list.role, "iconFaceHover")
            mousePress(list, list.width / 2, list.height / 2); wait(20)
            compare(list.role, "iconFacePress")
            mouseRelease(list, list.width / 2, list.height / 2); wait(20)
            mouseMove(plain, -50, -50); wait(20)
            lay.layout = "grid"
            compare(find(gear, "iconFace").role, "iconFace")
            compare(find(gear, "iconGlyph").ink, "textOnButton")
            gear.active = true
            compare(find(gear, "iconFace").role, "iconFaceActive")
            gear.active = false
            compare(Theme.faceOf("icon", true, false, false, true), "buttonDisabled")
        }

        // ---- a tab drawn as a button is a button ----
        function test_a_tab_in_the_button_style_takes_the_press() {
            set("buttonPress", "sink")
            compare(tab.role, "tabFace")
            mousePress(tab, tab.width / 2, tab.height / 2); wait(20)
            compare(tab.role, "tabFacePress", "held, it takes the press face")
            compare(tab.pressed, true)
            mouseRelease(tab, tab.width / 2, tab.height / 2); wait(20)
            mouseMove(plain, -50, -50); wait(20)
        }

        // ---- a dropdown's head is active while its list shows ----
        function test_a_dropdown_head_is_active_while_its_menu_is_open() {
            compare(find(head, "selFace").role, "button")
            fakeMenu.owner = head; fakeMenu.visible_ = true; wait(20)
            compare(find(head, "selFace").role, "buttonActive")
            compare(find(head, "selFace").borderRole, "border")
            fakeMenu.owner = null; wait(20)
            compare(find(head, "selFace").role, "button", "another head's menu is not this one's")
            fakeMenu.visible_ = false
        }

        // ---- an icon that is on: the active face when framed, nothing bare ----
        function test_an_active_icon_takes_the_active_face_only_when_framed() {
            compare(find(pin, "iconFace").visible, false, "bare: the glyph alone says it")
            compare(find(pinFramed, "iconFace").visible, true)
            compare(find(pinFramed, "iconFace").role, "buttonActive")
            compare(find(pinFramed, "iconFace").borderRole, "border")
        }

        // ---- the transport with nothing to play ----
        function test_a_transport_with_no_track_does_not_react() {
            set("transportButtons", "button")
            set("buttonPress", "sink")
            compare(tb.enabled_, false)
            const face = find(tb, "iconFace")
            const glyph = find(tb, "iconGlyph")
            verify(face !== null && glyph !== null)
            const rest = glyph.mapToItem(tb, glyph.width / 2, glyph.height / 2)
            mousePress(tb, tb.width / 2, tb.height / 2)
            wait(20)
            // its MouseArea IS pressed — the click is guarded inside — and the
            // face and the glyph must ignore that
            compare(tb.held, false)
            compare(face.role, "buttonDisabled", "a transport with no track must not take the press face")
            const held = glyph.mapToItem(tb, glyph.width / 2, glyph.height / 2)
            compare(Math.round(held.x), Math.round(rest.x))
            compare(Math.round(held.y), Math.round(rest.y))
            mouseRelease(tb, tb.width / 2, tb.height / 2)
            wait(20)
        }

        // ---- a transport as a pill ----
        // `w` and `h` give a transport a silhouette of its own; the disc under
        // it rounds to the shorter side, so 35 x 13 is a capsule, not a circle
        // words on a button face take the button's inks: text until a theme sets them
        function test_button_words_take_the_button_inks() {
            compare(find(plain, "btnLabel").ink, "textOnButton")
            compare(find(plain, "btnLabel").color, Theme.text)
            compare(find(head, "selLabel").ink, "textOnButton")
            const before = Object.assign({}, Theme.p)
            Theme.p.text = "#eeeeee"; Theme.p.textDim = "#888888"; Theme.p.window = "#000000"
            Theme.p.textOnButton = "#101010"
            Theme.pChanged(); wait(20)
            compare(find(plain, "btnLabel").color, Qt.color("#101010"))
            compare(find(head, "selLabel").color, Qt.color("#101010"))
            // unset, the secondary words are the dim text: a theme that inks buttons says its dim words too
            compare(Theme.inkFrom(Theme.p, ({}), "textDimOnButton"), Theme.inkFrom(Theme.p, ({}), "textDim"))
            compare(Theme.btnInk("textSoft"), "textDimOnButton")
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before)
            Theme.pChanged(); wait(20)
            compare(Theme.btnInk("textSoft"), "textSoft", "unset, the soft words stay soft")
            compare(Theme.inkFrom(({ textDim: "#777777" }), ({}), "textDimOnButton").colour.toString(), "#777777")
        }
        function test_a_transport_with_a_width_and_height_is_a_pill() {
            compare(pill.implicitWidth, 35)
            compare(pill.implicitHeight, 13)
            compare(pill.children[0].radius, 6.5)
            // without them a disc stays as wide as it is tall
            compare(tb.implicitWidth, tb.implicitHeight)
        }
    }
}
