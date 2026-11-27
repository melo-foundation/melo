import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// A slider, a toggle and a tab are themed. Each part is a role a theme can
// paint and a size it can set; the defaults are a 4px rail, a 12px knob and a
// 36×20 toggle.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_controls.qml
Item {
    width: 400; height: 200

    MSlider { id: sld; width: 150; from: 0; to: 100; value: 50 }
    MToggle { id: tog; y: 40 }
    MScrollBar { id: bar; x: 380; height: 100; size: 0.3; orientation: Qt.Vertical }
    SelectTab { id: tab; y: 80; label: "Library"; style: "button"; width: implicitWidth; height: Theme.btnH }

    TestCase {
        name: "Controls"
        when: windowShown

        function set(k, v) { Theme.ts[k] = v; Theme.tsChanged(); wait(20) }
        function unset(k) { delete Theme.ts[k]; Theme.tsChanged(); wait(20) }
        function part(item, name) {
            for (const c of item.children) if (c.objectName === name) return c
            return null
        }

        function cleanup() {
            for (const k of ["sliderTrackHeight", "sliderKnobSize", "sliderKnobShape", "sliderTrackShape", "sliderKnobInset", "scrollbars", "scrubberShape", "scrubberHover", "scrubberKnobSize", "scrubberKnobShape", "scrubberKnobInset",
                             "toggleWidth", "toggleHeight", "toggleTrackHeight", "toggleKnobSize", "toggleKnobShape", "toggleStyle", "checkboxRadius", "checkboxBorder", "checkWeight",
                             "controlScale", "buttonPress"]) delete Theme.ts[k]
            Theme.tsChanged(); wait(20)
        }

        function test_the_slider_is_the_sizes_it_always_had() {
            compare(part(sld, "sliderTrack").height, 4)
            compare(part(sld, "sliderFill").height, 4)
            compare(part(sld, "sliderKnob").width, 12)
            compare(part(sld, "sliderKnob").height, 12)
            compare(part(sld, "sliderKnob").radius, 6)
            // half the track is filled at the middle of the range
            compare(part(sld, "sliderFill").width, 75)
        }

        function test_the_slider_takes_its_sizes_from_the_theme() {
            set("sliderTrackHeight", 8)
            compare(part(sld, "sliderTrack").height, 8)
            compare(part(sld, "sliderFill").height, 8)
            set("sliderKnobSize", 20)
            compare(part(sld, "sliderKnob").width, 20)
            compare(part(sld, "sliderKnob").radius, 10)
            // pixels at ×1 control scale: the control size moves them
            set("controlScale", 2)
            compare(part(sld, "sliderTrack").height, 16)
            compare(part(sld, "sliderKnob").width, 40)
        }

        function test_a_square_knob_is_square() {
            compare(part(sld, "sliderKnob").radius, 6)
            set("sliderKnobShape", "square")
            compare(part(sld, "sliderKnob").radius, Theme.radiusSm)
            unset("sliderKnobShape")
            compare(part(sld, "sliderKnob").radius, 6)
        }

        function test_the_toggle_is_the_size_it_always_had() {
            compare(tog.width, 36); compare(tog.height, 20)
            const knob = part(tog, "toggleKnob")
            compare(knob.width, 16); compare(knob.height, 16)
            compare(knob.radius, 8)
            compare(knob.y, 2); tryCompare(knob, "x", 2)
        }

        function test_the_toggle_takes_its_size_and_shape_from_the_theme() {
            set("toggleWidth", 60); set("toggleHeight", 30)
            compare(tog.width, 60); compare(tog.height, 30)
            const knob = part(tog, "toggleKnob")
            compare(knob.width, 26, "the knob is the track less 2px a side")
            set("toggleKnobShape", "square")
            compare(knob.radius, Theme.radiusSm)
        }

        function test_the_track_squares_on_its_own_key() {
            compare(part(sld, "sliderTrack").radius, 2)
            set("sliderTrackShape", "square")
            compare(part(sld, "sliderTrack").radius, 0)
            compare(part(sld, "sliderFill").radius, 0)
            compare(part(sld, "sliderKnob").radius, 6, "the knob keeps its own shape")
        }

        // F10: a track thinner than its knob, centred on it (Breeze: 18 over 12)
        function test_the_toggle_track_and_knob_take_their_own_sizes() {
            set("toggleTrackHeight", 12); set("toggleKnobSize", 18)
            compare(tog.width, 36); compare(tog.height, 12)
            compare(tog.radius, 6)
            const knob = part(tog, "toggleKnob")
            compare(knob.width, 18); compare(knob.height, 18)
            compare(knob.y, -3, "centred on the track")
            tryCompare(knob, "x", 0)
            tog.checked = true
            tryCompare(knob, "x", 36 - 18)
            tog.checked = false
            tryCompare(knob, "x", 0)
            const hit = tog.children.find(c => c.hasOwnProperty("containsMouse"))
            verify(hit.height >= 18, "the whole knob takes the click")
            set("controlScale", 2)
            compare(tog.height, 24); compare(knob.width, 36)
            unset("controlScale"); set("toggleKnobSize", 40)
            compare(knob.width, 36, "no wider than the track")
            tog.checked = true
            tryCompare(knob, "x", 0)
            verify(knob.x + knob.width <= tog.width)
            tog.checked = false
        }
        function test_the_knob_alone_takes_its_size() {
            set("toggleKnobSize", 10)
            compare(tog.height, 20)
            const knob = part(tog, "toggleKnob")
            compare(knob.width, 10)
            compare(knob.y, 5)
            tryCompare(knob, "x", 5)
            unset("toggleKnobSize"); set("toggleTrackHeight", 14)
            compare(tog.height, 14)
            compare(knob.width, 16, "the knob stays toggleHeight less 4")
            compare(knob.y, -1)
        }
        function test_a_checkbox_keeps_its_box() {
            set("toggleTrackHeight", 12); set("toggleKnobSize", 18); set("toggleStyle", "checkbox")
            compare(tog.width, 20); compare(tog.height, 20)
        }
        // the knob's on and off faces follow toggleKnob until set
        function test_the_knob_has_an_on_and_an_off_face() {
            const knob = part(tog, "toggleKnob")
            const before = Object.assign({}, Theme.p)
            Theme.p.toggleKnob = "#808080"; Theme.pChanged(); wait(20)
            compare(knob.color, Qt.color("#808080"))
            tog.checked = true; wait(20)
            compare(knob.color, Qt.color("#808080"))
            Theme.p.toggleKnobOn = "#00ff00"; Theme.pChanged(); wait(20)
            compare(knob.color, Qt.color("#00ff00"))
            tog.checked = false; wait(20)
            compare(knob.color, Qt.color("#808080"))
            Theme.p.toggleKnobOff = "#0000ff"; Theme.pChanged(); wait(20)
            compare(knob.color, Qt.color("#0000ff"))
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before); Theme.pChanged(); wait(20)
        }
        // each part's own ::edge rings it; none is built while unset
        function test_toggle_and_slider_parts_take_their_own_edges() {
            const track = part(sld, "sliderTrack"), fill = part(sld, "sliderFill"), knob = part(sld, "sliderKnob")
            for (const s of [tog, track, knob]) { compare(s.borderWidth, 0); compare(s.borderRole, "") }
            compare(fill.face.borderWidth, 0)
            const before = Object.assign({}, Theme.p)
            Theme.p["@parts"] = true
            Theme.p["toggleOff::edge"] = "#ff0000"
            Theme.p["sliderTrack::edge"] = "#00ff00"
            Theme.p["sliderKnob::edge"] = "#0000ff"
            Theme.pChanged(); wait(20)
            compare(tog.borderRole, "toggleOff::edge"); compare(tog.borderWidth, 1)
            compare(tog.borderColor, Qt.color("#ff0000"))
            tog.checked = true; wait(20)
            compare(tog.borderWidth, 0, "toggleOn has none of its own")
            Theme.p["toggleOn::edge"] = "#ffff00"; Theme.pChanged(); wait(20)
            compare(tog.borderRole, "toggleOn::edge"); compare(tog.borderWidth, 1)
            tog.checked = false; wait(20)
            compare(track.borderRole, "sliderTrack::edge"); compare(track.borderWidth, 1)
            compare(fill.face.borderRole, "sliderTrack::edge", "the fill wears the track's edge")
            compare(fill.face.borderWidth, 1)
            compare(knob.borderRole, "sliderKnob::edge"); compare(knob.borderWidth, 1)
            compare(knob.borderColor, Qt.color("#0000ff"))
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before); Theme.pChanged(); wait(20)
            compare(tog.borderWidth, 0); compare(track.borderWidth, 0); compare(knob.borderWidth, 0)
        }

        function test_a_scrollbar_can_be_a_slider() {
            const thumb = part(bar.contentItem, "scrollThumb")
            compare(thumb.role, "scrollbar")
            verify(!bar.background.visible)
            fuzzyCompare(thumb.opacity, 0.35, 0.01)
            set("scrollbars", "slider"); set("sliderTrackHeight", 8); set("sliderKnobSize", 14)
            // A scrollbar has its own parts, which follow the slider's until
            // a theme gives them their own — a volume thumb cut as a small
            // capsule is not what a page-long scrollbar wants to be.
            compare(thumb.role, "scrollbarThumb")
            compare(bar.background.role, "scrollbarTrack"); verify(bar.background.visible)
            compare(Theme.roleColour("scrollbarThumb"), Theme.roleColour("sliderKnob"),
                    "and with none of its own it IS the slider's")
            compare(thumb.width, 14, "the thumb is the slider's knob")
            compare(bar.implicitWidth, 14 + 4, "the control is as thick as the wider part")
            compare(bar.background.width, 8, "the rail is the track, not the padded box")
            compare(bar.background.x, bar.leftPadding + 3, "centred in the knob's width")
            compare(Theme.scrollGutter, 2 + 14 + 2)
            tryCompare(thumb, "opacity", 1)
            // a knob narrower than the rail is still the knob's width
            set("sliderTrackHeight", 16); set("sliderKnobSize", 10)
            compare(thumb.width, 10, "not stretched to the rail")
            compare(thumb.x, 3, "centred in the rail's width")
            compare(bar.background.width, 16)
            set("sliderTrackShape", "square")
            compare(bar.background.radius, 0)
            set("sliderKnobShape", "square")
            compare(thumb.radius, Theme.radiusSm, "the thumb takes the knob's shape")
        }

        function test_the_knob_rests_where_the_theme_says() {
            const knob = part(sld, "sliderKnob"), fill = part(sld, "sliderFill")
            sld.value = 0
            compare(knob.x, 0, "unset: the knob just inside the rail")
            compare(fill.width, 6, "the fill ends under the knob's centre")
            set("sliderKnobInset", 0)
            compare(knob.x, -6, "0: its centre on the rail's end")
            compare(fill.width, 0)
            sld.value = 100
            compare(knob.x, 150 - 6)
            compare(fill.width, 150)
            set("sliderKnobInset", 10)
            compare(knob.x, 140 - 6)
            compare(fill.width, 140)
            compare(sld.valAt(140), 100); compare(sld.valAt(10), 0)
            compare(sld.valAt(75), 50)
            sld.value = 50
        }

        function test_a_scrollbar_keeps_the_theme_s_inset() {
            compare(bar.leftPadding, 2); compare(bar.implicitWidth, 8)
            compare(Theme.scrollGutter, 2, "the thin bar: the content clears only the gap")
            Theme.ts.insets = { scrollbar: { left: 5, right: 6, top: 1, bottom: 3 } }; Theme.tsChanged(); wait(20)
            compare(bar.leftPadding, 5); compare(bar.rightPadding, 6)
            compare(bar.topPadding, 1); compare(bar.bottomPadding, 3)
            compare(bar.implicitWidth, 4 + 11)
            compare(Theme.scrollGutter, 5)
            set("scrollbars", "slider"); set("sliderTrackHeight", 8); set("sliderKnobSize", 8)
            compare(Theme.scrollGutter, 5 + 8 + 6, "a slider: the gap, the wider part and its right inset")
            delete Theme.ts.insets; Theme.tsChanged(); wait(20)
        }

        function test_a_focused_slider_keeps_its_knob_colour() {
            const knob = part(sld, "sliderKnob")
            sld.forceActiveFocus()
            compare(knob.borderWidth, 0, "the ring is not on the knob")
            compare(knob.role, "sliderKnob")
            const ring = knob.children.find(c => c.borderRole === "sliderFill")
            verify(ring && ring.visible, "the ring sits around it, in the slider's fill")
        }

        function test_the_knob_travels_to_the_far_side_when_it_is_on() {
            const knob = part(tog, "toggleKnob")
            tryCompare(knob, "x", 2)
            tog.checked = true
            tryCompare(knob, "x", tog.width - knob.width - 2)   // it slides
            tog.checked = false
            wait(150)
        }

        // The roles are what a theme paints. A track is a button face, a
        // fill is the accent, and each follows until a theme says otherwise.
        function test_every_part_names_a_role() {
            compare(part(sld, "sliderTrack").role, "sliderTrack")
            compare(part(sld, "sliderFill").role, "sliderFill")
            compare(part(sld, "sliderKnob").role, "sliderKnob")
            compare(part(tog, "toggleKnob").role, "toggleKnobOff")
            compare(tog.role, "toggleOff")
            tog.checked = true; wait(20)
            compare(tog.role, "toggleOn")
            compare(part(tog, "toggleKnob").role, "toggleKnobOn")
            tog.checked = false; wait(20)
        }

        // A checkbox is a toggleHeight square with its own four faces, an
        // outline and a check drawn in the checkMark ink.
        function test_a_checkbox_takes_its_faces_and_sizes() {
            set("toggleStyle", "checkbox")
            compare(tog.width, 20); compare(tog.height, 20)
            const face = part(tog, "checkBoxFace")
            verify(face.visible)
            compare(tog.role, "", "the box is the face's, not the track's")
            compare(face.width, 20); compare(face.height, 20)
            compare(face.role, "checkBox")
            compare(face.borderRole, "checkBoxBorder"); compare(face.borderWidth, 1)
            compare(face.radius, 2)
            const mark = part(face, "checkMark")
            verify(!mark.visible)
            compare(mark.ink, "checkMark"); compare(mark.name, "checkBox")
            fuzzyCompare(mark.strokeWidth, 2.5, 0.001)
            tog.checked = true; wait(20)
            compare(face.role, "checkBoxOn"); verify(mark.visible)
            mouseMove(tog, 5, 5); wait(20)
            compare(face.role, "checkBoxOnHover")
            tog.checked = false; wait(20)
            compare(face.role, "checkBoxHover")
            mouseMove(tog, tog.width + 300, 150); wait(20)
            compare(face.role, "checkBox")
            set("checkboxRadius", 6); set("checkboxBorder", 2); set("checkWeight", 3.5)
            compare(face.radius, 6); compare(face.borderWidth, 2)
            fuzzyCompare(mark.strokeWidth, 3.5, 0.001)
            set("checkboxRadius", 12)
            compare(face.radius, 10, "no rounder than a circle")
            set("checkboxBorder", 0)
            compare(face.borderWidth, 0)
            // the check glyph is the check until a theme draws its own
            compare(Theme.glyphOf("checkBox").paths, Theme.glyphDefaults.check.paths)
            verify(Theme.glyphNames.indexOf("checkBox") >= 0)
            set("glyphs", { checkBox: { fill: false, paths: ["M4 4L20 20"] } })
            compare(Theme.glyphOf("checkBox").paths, ["M4 4L20 20"])
            unset("glyphs")
        }
        // the inner ring is classic's second band: none unless the palette names it,
        // and on a snapped box it is as many whole device pixels as the outline
        function test_the_inner_ring_is_absent_until_set() {
            set("toggleStyle", "checkbox")
            const face = part(tog, "checkBoxFace"), inner = part(face, "checkBoxInner")
            verify(!inner.visible, "unset: no inner ring")
            compare(inner.borderRole, "")
            set("toggleHeight", 13)
            inner.set = true; GridUi.dpr = 1.9; wait(20)
            verify(inner.visible)
            compare(inner.borderRole, "checkBoxInner")
            const whole = (v) => Math.abs(v * 1.9 - Math.round(v * 1.9)) < 0.001
            compare(Math.round(face.borderWidth * 1.9), 2)
            compare(Math.round(inner.borderWidth * 1.9), 2, "two device px, as the outline")
            verify(whole(inner.x) && whole(inner.y) && whole(inner.width), "inside the outline on whole device px")
            compare(Math.round(inner.x * 1.9), 2)
            compare(Math.round(inner.width * 1.9), Math.round(face.width * 1.9) - 4)
            set("checkboxBorder", 0)
            verify(!inner.visible, "no outline, no inner ring")
            inner.set = Qt.binding(() => Theme.p.checkBoxInner !== undefined); GridUi.dpr = 1; wait(20)
        }
        // on the device grid: whole device pixels for the box, its outline and its check
        function test_a_checkbox_sits_on_the_device_grid() {
            set("toggleStyle", "checkbox"); set("toggleHeight", 13)
            const face = part(tog, "checkBoxFace"), mark = part(face, "checkMark")
            for (const d of [1.25, 1.5, 1.9, 2]) {
                GridUi.dpr = d; wait(10)
                const dev = (v) => Math.abs(v * d - Math.round(v * d)) < 0.001
                verify(dev(face.width), "box " + d + " " + face.width)
                verify(dev(face.borderWidth), "outline " + d)
                verify(face.borderWidth * d >= 1, "never under a device pixel")
                verify(dev(mark.size) && dev(mark.x), "check " + d)
            }
            GridUi.dpr = 1
        }
        function test_the_check_mark_follows_the_toggles_on_colour() {
            verify(Theme.inkRoles.indexOf("checkMark") >= 0)
            const pal = { accent: "#cc3333", text: "#e0e0e0" }
            compare(Theme.inkFrom(pal, {}, "checkMark").colour.toString(), "#cc3333")
            pal.toggleOn = "#112233"
            compare(Theme.inkFrom(pal, {}, "checkMark").colour.toString(), "#112233")
            pal.checkMark = "#445566"
            compare(Theme.inkFrom(pal, {}, "checkMark").colour.toString(), "#445566")
        }
        // a role two steps from the one set follows it, entry and opacity
        function test_a_checkbox_face_follows_up_the_chain() {
            const pal = { button: "#202020", input: "#303030" }
            compare(Theme.roleFrom(pal, {}, "checkBoxOnHover").colour.toString(), "#303030")
            const op = { input: 0.5 }
            fuzzyCompare(Theme.roleFrom(pal, op, "checkBoxOnHover").opacity, 0.5, 0.001)
            pal.checkBoxOn = "#405060"
            compare(Theme.roleFrom(pal, {}, "checkBoxOnHover").colour.toString(), "#405060")
            compare(Theme.roleFrom(pal, {}, "checkBoxHover").colour.toString(), "#303030")
        }

        // A tab in the button style has a button's look through faces of its
        // own: off at rest, hover under the pointer, on when it is chosen.
        function test_a_button_tab_takes_a_buttons_faces() {
            compare(tab.role, "tabFace")
            compare(tab.borderWidth, 1)
            compare(tab.radius, Theme.radiusMd)
            tab.hover = true
            compare(tab.role, "tabFaceHover")
            compare(tab.borderRole, "borderStrong")
            tab.active = true
            // chosen already: the pointer changes neither face nor border until a theme sets one
            compare(tab.role, "tabFaceActiveHover")
            compare(tab.color, Theme.roleColour("tabFaceActive"))
            compare(tab.borderRole, "border")
            tab.hover = false
            compare(tab.role, "tabFaceActive")
            set("buttonPress", "face")
            tab.pressed = true
            compare(tab.role, "tabFaceActivePress", "held and chosen is its own face")
            compare(tab.color, Theme.roleColour("tabFacePress"))
            tab.active = false
            compare(tab.role, "tabFacePress", "held wins")
            compare(Theme.faceOf("icon", false, true, true), "iconFaceActivePress", "an icon toggle held and on")
            compare(Theme.roleColour("iconFaceActivePress"), Theme.roleColour("iconFacePress"))
            tab.pressed = false; tab.active = false
        }

        // a tab's faces are a button's until a theme sets them
        function test_tab_faces_follow_the_buttons() {
            const pal = { button: "#202020", buttonActive: "#404040" }
            compare(Theme.roleFrom(pal, {}, "tabFace").colour.toString(), "#202020")
            compare(Theme.roleFrom(pal, {}, "tabFaceActive").colour.toString(), "#404040")
            pal.tabFace = "#123456"
            compare(Theme.roleFrom(pal, {}, "tabFace").colour.toString(), "#123456")
            compare(Theme.roleFrom(pal, {}, "button").colour.toString(), "#202020")
        }

        // a round button's faces are a button's until a theme sets them
        function test_round_faces_follow_the_buttons() {
            const pal = { button: "#202020", buttonHover: "#303030" }
            compare(Theme.roleFrom(pal, {}, "roundFace").colour.toString(), "#202020")
            compare(Theme.roleFrom(pal, {}, "roundFaceHover").colour.toString(), "#303030")
            compare(Theme.roleFrom(pal, {}, "roundFaceDisabled").colour.toString(), "#202020")
            pal.buttonDisabled = "#101010"
            compare(Theme.roleFrom(pal, {}, "roundFaceDisabled").colour.toString(), "#101010")
            pal.roundFaceDisabled = "#654321"
            compare(Theme.roleFrom(pal, {}, "roundFaceDisabled").colour.toString(), "#654321")
            compare(Theme.roleFrom(pal, {}, "buttonDisabled").colour.toString(), "#101010")
            pal.roundFace = "#123456"
            compare(Theme.roleFrom(pal, {}, "roundFace").colour.toString(), "#123456")
            compare(Theme.roleFrom(pal, {}, "button").colour.toString(), "#202020")
        }

        // a primary button's faces and words are the accent's until a theme sets them
        function test_primary_faces_follow_the_accent() {
            const pal = { accent: "#cc3333", accentHover: "#dd4444", textOnAccent: "#101010" }
            compare(Theme.roleFrom(pal, {}, "primaryFace").colour.toString(), "#cc3333")
            compare(Theme.roleFrom(pal, {}, "primaryFaceHover").colour.toString(), "#dd4444")
            compare(Theme.roleFrom(pal, {}, "primaryFacePress").colour.toString(), "#dd4444")
            compare(Theme.inkFrom(pal, {}, "textOnPrimary").colour.toString(), "#101010")
            compare(Theme.inkFrom(pal, { textOnAccent: 0.5 }, "textOnPrimary").opacity, 0.5)
            pal.accentPress = "#ee5555"
            compare(Theme.roleFrom(pal, {}, "primaryFacePress").colour.toString(), "#ee5555")
            pal.primaryFace = "#123456"; pal.textOnPrimary = "#fedcba"
            compare(Theme.roleFrom(pal, {}, "primaryFace").colour.toString(), "#123456")
            compare(Theme.inkFrom(pal, {}, "textOnPrimary").colour.toString(), "#fedcba")
            compare(Theme.roleFrom(pal, {}, "accent").colour.toString(), "#cc3333")
            compare(Theme.inkFrom(pal, {}, "textOnAccent").colour.toString(), "#101010")
        }

        // an icon toggle's faces are a button's until a theme sets them
        function test_icon_faces_follow_the_buttons() {
            const pal = { button: "#202020", buttonHover: "#303030", buttonPress: "#404040", buttonActive: "#505050" }
            compare(Theme.roleFrom(pal, {}, "iconFace").colour.toString(), "#202020")
            compare(Theme.roleFrom(pal, {}, "iconFaceHover").colour.toString(), "#303030")
            compare(Theme.roleFrom(pal, {}, "iconFacePress").colour.toString(), "#404040")
            compare(Theme.roleFrom(pal, {}, "iconFaceActive").colour.toString(), "#505050")
            pal.iconFaceActive = "#123456"
            compare(Theme.roleFrom(pal, {}, "iconFaceActive").colour.toString(), "#123456")
            compare(Theme.roleFrom(pal, {}, "buttonActive").colour.toString(), "#505050")
        }

        // marks, links and the new dot follow the badge, the highlight and the accent until set
        function test_marks_links_and_dots_follow_their_parents() {
            const pal = { accent: "#cc3333", badge: "#050404", badgeInk: "#ffb444" }
            compare(Theme.roleFrom(pal, {}, "mark").colour.toString(), "#050404")
            compare(Theme.inkFrom(pal, {}, "markInk").colour.toString(), "#ffb444")
            compare(Theme.roleFrom(pal, {}, "newDot").colour.toString(), "#cc3333")
            compare(Theme.inkFrom(pal, {}, "link").colour.toString(), "#cc3333")
            pal.highlight = "#00aa00"
            compare(Theme.inkFrom(pal, {}, "link").colour.toString(), "#00aa00")
            compare(Theme.inkFrom({}, {}, "markInk").colour.toString(), "#ffffff", "white, as the badge's words")
            pal.mark = "#111111"; pal.markInk = "#222222"; pal.newDot = "#333333"; pal.link = "#444444"
            compare(Theme.roleFrom(pal, {}, "mark").colour.toString(), "#111111")
            compare(Theme.inkFrom(pal, {}, "markInk").colour.toString(), "#222222")
            compare(Theme.roleFrom(pal, {}, "newDot").colour.toString(), "#333333")
            compare(Theme.inkFrom(pal, {}, "link").colour.toString(), "#444444")
            compare(Theme.inkFrom(pal, {}, "highlight").colour.toString(), "#00aa00")
        }

        // and the other styles are untouched by it
        function test_the_older_styles_frame_nothing() {
            for (const s of ["filled", "pill", "underline", "segment"]) {
                tab.style = s
                compare(tab.borderWidth, 0, s)
            }
            tab.style = "button"
        }
    }
}
