// ctest: melo stubs
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// wordHover "invert": a word's plate comes up under the pointer with the word in the ground's colour,
// and when the plate goes (hover leaves, theme changes, plate retargets/destroys, or danger/override
// toggles) the word keeps its own ink binding and never gets stuck at the ground's colour.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner -import tests/qml/stubs -input tests/qml/tst_wordplate.qml
Item {
    id: root
    width: 400; height: 200
    InkText { id: word; x: 20; y: 20; text: "settings"; ink: "text" }
    WordPlate { id: plate; word: word; ground: "window" }
    SelectTab { id: tab; x: 20; y: 60; width: 140; height: 28; label: "Subscriptions"; style: Theme.viewTabs }
    PushButton { id: linkBtn; x: 20; y: 110; label: "Delete" }
    GlyphKey { id: glyphBtn; x: 140; y: 110; width: 24; height: 20; glyph: "copy" }
    PopupModeToggle { id: modeToggle; x: 20; y: 140 }
    OverlayControls { id: overlayCtl; x: 200; y: 140; shown: true }
    Component { id: dynPlateC; WordPlate { ground: "window" } }

    TestCase {
        name: "WordPlate"; when: windowShown
        property var savedP: ({})
        function initTestCase() {
            Theme.held = true
            savedP = Object.assign({}, Theme.p)
        }
        function init() {
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, savedP)
            Theme.pChanged()
            Theme.ts.wordHover = "invert"
            delete Theme.ts.viewTabs
            delete Theme.ts.pushButtons
            Theme.tsChanged()
            plate.on = false
            word.ink = "text"
            tab.hover = false; tab.active = false
            linkBtn.danger = false; linkBtn.labelColor = "transparent"
            wait(20)
        }
        function cleanupTestCase() {
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, savedP)
            Theme.pChanged()
            for (const k of ["wordHover", "viewTabs", "pushButtons", "npText", "toggles", "transportButtons"]) delete Theme.ts[k]
            Theme.tsChanged()
            Theme.held = false
        }
        function inkTextOf(item) {
            for (const c of item.children) if (c.resolved !== undefined) return c
            return null
        }

        function test_the_word_gets_its_ink_back() {
            const own = word.color.toString()
            verify(Theme.wordInvert)
            for (let i = 0; i < 3; ++i) {
                plate.on = true; wait(10)
                verify(plate.active)
                compare(word.color.toString(), Theme.roleColour("window").toString(), "under the plate")
                plate.on = false; wait(10)
                compare(word.color.toString(), own, "the plate gone, pass " + i)
            }
            // and it still follows its ink
            word.ink = "textDim"; wait(10)
            compare(word.color.toString(), word.resolved.toString())
        }

        function test_theme_switch_while_hovered_restores_ink() {
            const txt = inkTextOf(tab)
            verify(txt !== null)
            Theme.p.window = "#161616"
            Theme.p.textSoft = "#00ff00"
            Theme.p.textDim = "#00cc00"
            Theme.pChanged()
            Theme.ts.viewTabs = "underline"
            Theme.ts.wordHover = "invert"
            Theme.tsChanged(); wait(10)

            tab.hover = true; wait(10)
            compare(txt.color.toString(), "#161616", "inverted while hovered")

            // Switch to a non-invert button theme while still hovered
            Theme.p.window = "#1c1c1c"
            Theme.p.textDim = "#70965d"
            Theme.p.textDimOnButton = "#70965d"
            Theme.pChanged()
            Theme.ts.viewTabs = "button"
            Theme.ts.wordHover = "none"
            Theme.tsChanged(); wait(10)
            compare(txt.color.toString(), "#70965d", "restored on theme switch")

            tab.hover = false; wait(10)
            Theme.p.textDimOnButton = "#a5c793"; Theme.pChanged(); wait(10)
            compare(txt.color.toString(), "#a5c793", "still follows theme palette")
        }

        function test_destroyed_and_retargeted_plate_restores_ink() {
            Theme.p.window = "#161616"; Theme.p.text = "#e0e0e0"; Theme.pChanged(); wait(10)
            const target = Qt.createQmlObject('import QtQuick; import "../../src/qml/components"; InkText { text: "temp"; ink: "text" }', root)
            const p = dynPlateC.createObject(root, { word: target, on: true })
            wait(10)
            verify(p.active)
            compare(target.color.toString(), "#161616", "inverted by dynamic plate")

            // Retarget while active
            p.word = null; wait(10)
            compare(target.color.toString(), "#e0e0e0", "retarget restores ink")

            // Re-attach and destroy while active
            p.word = target; wait(10)
            compare(target.color.toString(), "#161616", "inverted again")
            p.destroy(); wait(10)
            compare(target.color.toString(), "#e0e0e0", "destroy restores ink")

            Theme.p.text = "#70965d"; Theme.pChanged(); wait(10)
            compare(target.color.toString(), "#70965d", "still follows palette after destroy")
            target.destroy()
        }

        function test_pushbutton_danger_and_wordplate_overlap() {
            Theme.p.window = "#161616"
            Theme.p.link = "#00ff00"
            Theme.p.danger = "#ff4d4d"
            Theme.pChanged()
            Theme.ts.pushButtons = "link"
            Theme.ts.wordHover = "invert"
            Theme.tsChanged(); wait(10)

            const lbl = inkTextOf(linkBtn)
            verify(lbl !== null)
            compare(lbl.color.toString(), "#00ff00")

            mouseMove(linkBtn, linkBtn.width / 2, linkBtn.height / 2); wait(10)
            compare(lbl.color.toString(), "#161616", "inverted under hover")

            // Toggle danger on while hovered, leave hover, then toggle danger off
            linkBtn.danger = true; wait(10)
            compare(lbl.color.toString(), "#161616", "danger link still inverts under hover")
            mouseMove(root, 1, 1); wait(10)
            compare(lbl.color.toString(), "#ff4d4d", "danger colour after hover leaves")
            linkBtn.danger = false; wait(10)
            compare(lbl.color.toString(), "#00ff00", "back to link ink")

            Theme.p.link = "#70965d"; Theme.pChanged(); wait(10)
            compare(lbl.color.toString(), "#70965d", "still follows theme after overlap")
        }

        function test_twin_hides_while_plate_is_up() {
            Theme.p.window = "#161616"
            Theme.p.text = { colour: "#00ff00", blend: "screen" }
            Theme.pChanged(); wait(10)
            verify(word.twin)
            verify(word.twinPart !== null && word.twinPart.visible)
            compare(word.color.a, 0)

            plate.on = true; wait(10)
            verify(plate.active)
            verify(!word.twinPart.visible, "twin stands down under plate")
            compare(word.color.toString(), "#161616")

            plate.on = false; wait(10)
            verify(word.twinPart.visible, "twin returns when plate goes")
            compare(word.color.a, 0)

            Theme.p.text = "#70965d"; Theme.pChanged(); wait(10)
            verify(!word.twin)
            compare(word.color.toString(), "#70965d")
        }

        function test_glyph_key_inverts_full_glyph_under_word_invert() {
            const savedGlyphs = Theme.ts.glyphs
            Theme.p.window = "#000000"
            Theme.p.link = "#5fe3a8"
            Theme.pChanged()
            Theme.ts.pushButtons = "link"
            Theme.ts.wordHover = "invert"
            Theme.ts.glyphs = ({ copy: { text: "cp" } })
            Theme.tsChanged(); wait(20)

            let keyPlate = null, keyGlyph = null, wordPlate = null
            for (const c of glyphBtn.children) {
                if (c.objectName === "keyPlate") keyPlate = c
                else if (c.objectName === "keyGlyph") keyGlyph = c
                else if (c.word !== undefined && c.padX !== undefined) wordPlate = c
            }
            verify(keyPlate !== null && keyGlyph !== null)
            verify(!keyPlate.visible, "plate hidden at rest")
            compare(keyGlyph.color.toString(), "#5fe3a8")

            mouseMove(glyphBtn, glyphBtn.width / 2, glyphBtn.height / 2); wait(20)
            verify(!wordPlate || !wordPlate.active, "empty PushButton WordPlate stays inactive on GlyphKey")
            verify(keyPlate.visible, "GlyphKey hover plate shows")
            verify(keyPlate.width >= keyGlyph.contentWidth + 4 - 0.5,
                   "plate covers full text glyph width (" + keyPlate.width + " vs " + keyGlyph.contentWidth + ")")
            compare(keyPlate.color.toString(), "#5fe3a8")
            compare(keyGlyph.color.toString(), "#000000", "glyph inverted to window ground")

            mouseMove(root, 1, 1); wait(20)
            verify(!keyPlate.visible, "plate hides on hover leave")
            compare(keyGlyph.color.toString(), "#5fe3a8", "glyph restores link ink")

            if (savedGlyphs === undefined) delete Theme.ts.glyphs
            else Theme.ts.glyphs = savedGlyphs
            Theme.tsChanged()
        }

        function test_media_overlay_controls_plate_under_npText_plate() {
            let modePlate = null, ctlPlate = null
            for (const c of modeToggle.children) if (c.objectName === "modeTogglePlate") modePlate = c
            for (const c of overlayCtl.children) if (c.objectName === "overlayControlsPlate") ctlPlate = c
            verify(modePlate !== null && ctlPlate !== null)

            // Plate theme with bare toggles and bare transport glyphs: both plates show
            Theme.ts.npText = "plate"
            Theme.ts.toggles = "bracket"
            Theme.ts.transportButtons = "bare"
            Theme.tsChanged(); wait(20)
            verify(modePlate.visible, "mode toggle shows backing plate for bare toggles")
            verify(ctlPlate.visible, "overlay controls show backing plate for bare transport")

            // Framed toggles/buttons carry their own faces, so plates stay off
            Theme.ts.toggles = "segment"
            Theme.ts.transportButtons = "button"
            Theme.tsChanged(); wait(20)
            verify(!modePlate.visible, "segment toggle has its own track, no extra plate")
            verify(!ctlPlate.visible, "framed transport buttons have their own faces, no extra plate")

            // Non-plate themes show neither plate even for bare controls
            Theme.ts.npText = "plain"
            Theme.ts.toggles = "bracket"
            Theme.ts.transportButtons = "bare"
            Theme.tsChanged(); wait(20)
            verify(!modePlate.visible, "no mode plate without npText plate")
            verify(!ctlPlate.visible, "no controls plate without npText plate")
        }
    }
}
