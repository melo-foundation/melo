import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// pageTitle.fit "caps": the title's capitals are the box's height, from the font's own H, and the
// words shrink to the room they have
// ctest: melo stubs
Item {
    id: root
    width: 900; height: 400
    TitleWords { id: tw; text: "Subscriptions"; availW: 600 }
    FontMetrics { id: m; font: tw.font }
    FontMetrics { id: big; font { family: tw.font.family; weight: tw.font.weight; pixelSize: 10000; hintingPreference: Font.PreferNoHinting } }
    // a frame every vsync, for the cost check
    Rectangle { id: spinner; width: 10; height: 10; RotationAnimation on rotation { id: spin; running: false; loops: Animation.Infinite; from: 0; to: 360; duration: 400 } }
    property int relaid: 0
    Connections { target: tw; function onPensChanged() { root.relaid++ } function onFitPxChanged() { root.relaid++ } }
    // the px a title is drawn at: its font is set in points
    function drawnPx() { return tw.font.pointSize * tw.pxPerPt }
    TestCase {
        name: "TitleWords"; when: windowShown
        function cleanupTestCase() { delete Theme.ts.typeRamp; delete Theme.ts.pageTitle; Theme.tsChanged(); Theme.held = false }
        function init() { failOnWarning(/Binding loop/) }
        function test_caps_fill_the_box() {
            Theme.held = true
            Theme.ts.typeRamp = { pageTitle: { size: 76, weight: 900, "case": "upper", tracking: -2, line: 60 } }
            Theme.ts.pageTitle = { fit: "caps" }; Theme.tsChanged(); wait(50)
            verify(tw.caps)
            compare(tw.font.capitalization, Font.AllUppercase)
            fuzzyCompare(tw.capH, -m.tightBoundingRect("H").y, 1.5)
            fuzzyCompare(tw.capTop, tw.baselineOffset - tw.capH, 0.001)
            verify(tw.implicitWidth <= tw.availW + 1, "the words fit their room")
            verify(tw.fitPx < tw.rampPx, "a long title shrinks")
            tw.availW = 5000; wait(50)
            compare(tw.fitPx, tw.rampPx)
            tw.availW = 600
        }
        // the H's height is whole device px at the drawn size, and the size never passes the fit
        function test_cap_height_on_whole_device_px() {
            Theme.ts.typeRamp = { pageTitle: { size: 76, weight: 900, "case": "upper", tracking: -2, line: 60 } }
            Theme.ts.pageTitle = { fit: "caps" }; Theme.tsChanged()
            for (const w of [5000, 450, 300]) {
                tw.availW = w; wait(30)
                const dev = drawnPx() * tw.capRatio * tw.dpr
                fuzzyCompare(dev, Math.round(dev), 1e-6)
                fuzzyCompare(tw.capH * tw.dpr, dev, 1e-6)
                const most = Math.min(tw.wantPx, tw.roomPx)
                verify(drawnPx() <= most + 1e-9)
                verify(drawnPx() > most - 1 / (tw.capRatio * tw.dpr) - 1e-9, "within one device px of cap")
            }
            tw.availW = 600
        }
        // pageTitle.gap: one Text a letter, each the gap from the ink before it, the whole in its room
        function test_letters_keep_an_even_gap() {
            Theme.ts.typeRamp = { pageTitle: { size: 76, weight: 900, "case": "upper", tracking: -2, line: 60 } }
            Theme.ts.pageTitle = { fit: "caps", gap: 3 }; Theme.tsChanged(); tw.availW = 450; wait(50)
            verify(tw.lettered)
            const letters = []
            const walk = (it) => { for (const c of it.children) { if (c.objectName === "titleLetter") letters.push(c); else walk(c) } }
            walk(tw)
            compare(letters.length, "SUBSCRIPTIONS".length)
            compare(letters.map(l => l.text).join(""), "SUBSCRIPTIONS")
            const s = drawnPx() / 10000, px = 1 / tw.dpr
            for (let i = 1; i < letters.length; ++i) {
                const a = big.tightBoundingRect(letters[i - 1].text), b = big.tightBoundingRect(letters[i].text)
                const left = letters[i].pen + b.x * s
                // each left ink edge on a device px, the gap within one of 3
                fuzzyCompare(left * tw.dpr, Math.round(left * tw.dpr), 1e-6)
                fuzzyCompare(left - (letters[i - 1].pen + (a.x + a.width) * s), 3, px)
            }
            fuzzyCompare(letters[0].pen + big.tightBoundingRect(letters[0].text).x * s, 3, px)
            verify(tw.wordsW <= tw.availW + 0.01, "the letters fit their room")
            verify(tw.fitPx < tw.rampPx, "a long title shrinks")
            compare(tw.color, Qt.rgba(0, 0, 0, 0))
            // a device px past the box at the top and the bottom, clipped to it
            compare(tw.overscan, 1)
            fuzzyCompare(drawnPx() * tw.capRatio * tw.dpr, tw.capH * tw.dpr + 2, 1e-6)
            // laid out once: frames move nothing
            root.relaid = 0; spin.running = true; wait(500); spin.running = false
            compare(root.relaid, 0)
            Theme.ts.pageTitle = { fit: "caps" }; Theme.tsChanged(); wait(50)
            verify(!tw.lettered)
            tw.availW = 600
        }
        // large text makes larger titles: air at the step's size, caps up to the room it has
        function test_font_scale_reaches_the_title() {
            Theme.ts.typeRamp = { pageTitle: { size: 40, weight: 900, "case": "upper", line: 32 } }
            Theme.ts.pageTitle = true; Theme.ts.fontScale = 1; Theme.tsChanged(); wait(30)
            const air = drawnPx()
            Theme.ts.fontScale = 1.5; Theme.tsChanged(); wait(30)
            fuzzyCompare(drawnPx(), Math.round(40 * Theme.uiScale * 1.5), 1e-6)
            verify(drawnPx() > air)
            Theme.ts.pageTitle = { fit: "caps", gap: 3 }; tw.availW = 5000; Theme.tsChanged(); wait(30)
            // the letters run a device px past the box at each end
            verify(Math.abs(drawnPx() - tw.rampPx) < 3 / (tw.capRatio * tw.dpr) + 1e-9, "with room, a fitted title is the scaled step to a few device px of cap")
            delete Theme.ts.fontScale; tw.availW = 600; Theme.tsChanged(); wait(30)
        }
        // capFit: a heading's capitals are the bar's height, the room permitting
        function test_cap_fit_fills_a_height() {
            Theme.ts.pageTitle = { fit: "caps" }; Theme.tsChanged()
            tw.capFit = 24; tw.availW = 5000; wait(30)
            fuzzyCompare(tw.capH, 24, 1e-6)
            fuzzyCompare(drawnPx() * tw.capRatio, 24, 1e-6)
            tw.availW = 120; wait(30)
            verify(tw.capH < 24, "a short room shrinks it")
            verify(tw.implicitWidth <= 120 + 1)
            tw.capFit = 0; tw.availW = 600
        }
        function test_air_keeps_the_step() {
            Theme.ts.pageTitle = true; Theme.tsChanged(); wait(50)
            verify(!tw.caps)
            fuzzyCompare(drawnPx(), tw.rampPx, 1e-6)
        }
        // a lettered heading in a layered ink (a tint's layers): one fill over the letters' own
        // coverage, every letter once and where it stands; the same ink coverage as the plain ink
        function test_layered_ink_keeps_the_letters() {
            if (GraphicsInfo.api === GraphicsInfo.Software) skip("no shaders on the software scene graph")
            Theme.ts.typeRamp = { pageTitle: { size: 76, weight: 900, "case": "upper", tracking: -2, line: 60 } }
            Theme.ts.pageTitle = { fit: "caps", gap: 3 }; Theme.tsChanged(); tw.availW = 450
            const keep = Theme.p.text
            const shot = () => {
                wait(100)
                const img = grabImage(root), out = []
                for (let y = 0; y < Math.min(root.height, tw.y + tw.height + 4); ++y)
                    for (let x = 0; x < Math.min(root.width, tw.x + tw.wordsW + 8); ++x) out.push(1 - img.pixel(x, y).r)
                return out
            }
            Theme.p.text = "#000000"; Theme.pChanged()
            const plain = shot()
            // a gradient from black to black draws as black: only the coverage can differ
            Theme.p.text = { layers: [{ colour: "#000000", source: "gradient", params: { colours: ["#000000", "#000000"], speed: 0 } }] }
            Theme.pChanged()
            verify(tw.styled && tw.letterFill)
            compare(tw.twin, false)
            const layered = shot()
            let sumP = 0, sumL = 0, off = 0
            for (let i = 0; i < plain.length; ++i) { sumP += plain[i]; sumL += layered[i]; if (Math.abs(plain[i] - layered[i]) > 0.25) ++off }
            verify(sumP > 100, "the heading drew")
            fuzzyCompare(sumL / sumP, 1, 0.03)
            verify(off < plain.length * 0.002, off + " pixels apart")
            Theme.p.text = keep; Theme.pChanged()
        }
    }
}
