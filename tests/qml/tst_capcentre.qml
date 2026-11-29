import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// capCentre: a label set in capitals sits on its cap height, the same space over the cap tops as
// under the baseline; mixed case, other scripts and an unset key keep the line box.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner -import tests/qml/stubs -input tests/qml/tst_capcentre.qml
Item {
    id: root
    width: 600; height: 200
    Rectangle { anchors.fill: parent; color: "black" }
    // a cell 40 px high with its label centred in it, as a tab or a chip does
    Item {
        id: cell
        x: 10; y: 20; width: 300; height: 40
        InkText { id: label; x: 10; anchors.verticalCenter: parent.verticalCenter; text: "Library"; color: "white"
                  step: Theme.typeOn ? "label@14" : ""; font { pixelSize: Theme.fs(14, "label"); family: "Inter Display"; weight: 700 } }
    }
    // a row's mixed-case words, moved by Theme.inkShift as a Settings row or menu entry is
    Item {
        id: row
        x: 10; y: 100; width: 300; height: 40
        InkText { id: words; x: 10; anchors.verticalCenter: parent.verticalCenter; anchors.verticalCenterOffset: Theme.inkShift(words)
                  text: "THEME"; color: "white"; font { pixelSize: 24; family: "Liberation Mono" } }
    }
    FontMetrics { id: big; font { family: "Inter Display"; weight: 700; pixelSize: 1000 } }
    TestCase {
        name: "CapCentre"; when: windowShown
        function cleanupTestCase() { delete Theme.ts.typeRamp; delete Theme.ts.capCentre; Theme.tsChanged(); Theme.held = false }
        function set(caps, on) {
            Theme.held = true
            Theme.ts.typeRamp = { label: caps ? { "case": "upper" } : { weight: 700 } }
            if (on) Theme.ts.capCentre = true; else delete Theme.ts.capCentre
            Theme.tsChanged(); wait(30)
        }
        // the cap tops and baseline of the drawn label, in cell px
        function inkRows() {
            const img = grabImage(root)
            let top = -1, bot = -1
            for (let y = cell.y; y < cell.y + cell.height; ++y)
                for (let x = cell.x + 10; x < cell.x + 200; ++x) if (img.pixel(x, y).r > 0.5) { if (top < 0) top = y; bot = y }
            return [top - cell.y, cell.y + cell.height - 1 - bot]
        }
        // capCentre "all": a row's words sit with as much space over their cap tops as under their
        // baseline, to a device px; unset, inkShift is 0
        function test_all_centres_a_rows_words() {
            delete Theme.ts.capCentre; Theme.tsChanged(); wait(30)
            compare(Theme.inkShift(words), 0)
            Theme.ts.capCentre = "all"; Theme.tsChanged(); wait(30)
            const img = grabImage(root)
            let top = -1, bot = -1
            for (let y = row.y; y < row.y + row.height; ++y)
                for (let x = row.x + 10; x < row.x + 200; ++x) if (img.pixel(x, y).r > 0.5) { if (top < 0) top = y; bot = y }
            verify(top >= 0)
            verify(Math.abs((top - row.y) - (row.y + row.height - 1 - bot)) <= 1, (top - row.y) + " over, " + (row.y + row.height - 1 - bot) + " under")
            delete Theme.ts.capCentre; Theme.tsChanged(); wait(30)
        }
        function test_capitals_centre_on_their_cap_height() {
            set(true, true)
            compare(label.topPadding, -label.bottomPadding)
            const capH = -big.tightBoundingRect("H").y / 1000 * label.font.pixelSize
            const base = label.mapToItem(cell, 0, label.baselineOffset).y
            fuzzyCompare(base - capH / 2, cell.height / 2, 0.5)
            // a cell whose half leaves the label's box on a half px: anchors round it, the shift does not
            cell.height = 41; wait(20)
            const base2 = label.mapToItem(cell, 0, label.baselineOffset).y
            fuzzyCompare(base2 - capH / 2, cell.height / 2, 0.5)
            cell.height = 40; wait(20)
            compare(base, Math.round(base), "the baseline on a whole px")
            const [over, under] = inkRows()
            verify(Math.abs(over - under) <= 1, "space over the caps " + over + ", under the baseline " + under)
            compare(label.height, label.implicitHeight)
        }
        // built before it has a box (a chip filled in later): no shift until it has one, then the right one
        Component { id: lateC; Item { width: 200; height: 40
            property alias label: l
            InkText { id: l; anchors.verticalCenter: parent.verticalCenter; color: "white"
                      step: "label@14"; font { pixelSize: 14; family: "Inter Display"; weight: 700 } } } }
        function test_late_words_get_the_right_shift() {
            set(true, true)
            const it = createTemporaryObject(lateC, root)
            compare(it.label.topPadding, 0)
            it.label.text = "Vocaloid"; wait(20)
            const capH = -big.tightBoundingRect("H").y / 1000 * 14
            const base = it.label.mapToItem(it, 0, it.label.baselineOffset).y
            fuzzyCompare(base - capH / 2, 20, 0.5)
        }
        // a capitals title that wraps (a card's, two lines) keeps its line box: the subtitle under it
        // stays clear of its second line
        Component { id: cardC; Column { width: 120; spacing: 1
            property alias title: tt
            property alias meta: mm
            ScrollText { id: tt; width: parent.width; maxLines: 2; lineHeight: 0.95; text: "A title long enough that it has to stop"
                         step: "label@14"; font { pixelSize: 14; family: "Inter Display"; weight: 700 } }
            ScrollText { id: mm; width: parent.width; text: "The Ensemble Of Many Names"
                         step: "label@14"; font { pixelSize: 12; family: "Inter Display" } } } }
        function test_a_wrapped_title_keeps_its_line_box() {
            set(true, true)
            const card = createTemporaryObject(cardC, root)
            wait(50)
            let label = null
            const find = (it) => { for (const c of it.children) { if (c.lineCount !== undefined && c.text === card.title.text) label = c; find(c) } }
            find(card.title)
            verify(label !== null)
            compare(label.lineCount, 2)
            compare(label.topPadding, 0)
            compare(label.bottomPadding, 0)
            const titleBottom = card.title.mapToItem(card, 0, card.title.height).y
            verify(titleBottom <= card.meta.mapToItem(card, 0, 0).y + 0.01, "the subtitle sits below the title")
            // its last line's baseline sits inside its own box
            verify(label.mapToItem(card.title, 0, label.contentHeight).y <= card.title.height + 0.5)
        }
        function test_unset_or_mixed_case_keeps_the_line_box() {
            set(true, false)
            compare(label.topPadding, 0); compare(label.bottomPadding, 0)
            set(false, true)
            compare(label.topPadding, 0)
        }
        function test_other_scripts_keep_the_line_box() {
            set(true, true)
            label.text = "音楽"; wait(20)
            compare(label.topPadding, 0)
            label.text = "Mix 🎵"; wait(20)
            compare(label.topPadding, 0)
            // back in capitals, centred again (a face whose hinted ascent already does it needs no shift)
            label.text = "Library"; wait(20)
            const capH = -big.tightBoundingRect("H").y / 1000 * label.font.pixelSize
            const base = label.mapToItem(cell, 0, label.baselineOffset).y
            fuzzyCompare(base - capH / 2, cell.height / 2, 0.5)
            compare(base, Math.round(base), "the baseline on a whole px")
        }
    }
}
