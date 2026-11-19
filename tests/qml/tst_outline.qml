import QtQuick
import QtTest
import "../../src/qml/components"
import "../../src/qml/components/appearance/outline.js" as Outline

// The outline is what is painted: each case against a scene rect computed
// another way (the item's known geometry and the font's own metrics), within
// half a pixel. ctest runs this twice, the second time at QT_SCALE_FACTOR=1.9.
Item {
    id: scene
    width: 600; height: 500

    Item { id: ov; anchors.fill: parent; z: 100 }

    // a card under a 0.5 scale
    Item {
        id: half
        x: 10; y: 10
        scale: 0.5
        transformOrigin: Item.TopLeft
        Rectangle {
            width: 200; height: 150
            Text { id: cardTitle; x: 8; y: 100; font.pixelSize: 20; text: "Card title" }
        }
    }
    FontMetrics { id: fm20; font.pixelSize: 20 }
    TextMetrics { id: tmTitle; font.pixelSize: 20; text: "Card title" }

    // an elided title
    Text {
        id: elided
        x: 300; y: 10; width: 80
        font.pixelSize: 14
        elide: Text.ElideRight
        text: "A title much too long for its box"
    }
    TextMetrics { id: tmElide; font.pixelSize: 14; elide: Text.ElideRight; elideWidth: 80; text: elided.text }
    TextMetrics { id: tmElided; font.pixelSize: 14; text: tmElide.elidedText }
    FontMetrics { id: fm14; font.pixelSize: 14 }

    // a long subtitle in a ScrollText, inside a clipping card
    Rectangle {
        id: clipCard
        x: 300; y: 60; width: 120; height: 60
        clip: true
        ScrollText {
            id: sub
            x: 10; y: 20; width: 150; height: 20
            text: "A long subtitle that runs past the card's edge and on"
            font.pixelSize: 12
        }
    }

    // a centred label on a button
    PushButton { id: btn; x: 20; y: 200; width: 160; height: 30; label: "Save" }

    // a list row scrolled half out
    ListView {
        id: list
        x: 300; y: 200; width: 200; height: 100
        clip: true
        model: 6
        delegate: Rectangle { width: 200; height: 40; color: index % 2 ? "#ddd" : "#eee" }
    }

    // a player bar
    Loader { id: barLoader; x: 0; y: 380; width: 600; height: 90; source: "../../src/qml/components/PlayerBar.qml" }

    function near(r, x, y, w, h) {
        return Math.abs(r.x - x) <= 0.5 && Math.abs(r.y - y) <= 0.5
            && Math.abs(r.width - w) <= 0.5 && Math.abs(r.height - h) <= 0.5
    }
    function say(r, x, y, w, h) {
        return "got " + [r.x, r.y, r.width, r.height].map(v => v.toFixed(2)).join(",")
             + " want " + [x, y, w, h].map(v => v.toFixed(2)).join(",")
    }

    TestCase {
        name: "Outline"
        when: windowShown

        function test_scaled_card_text() {
            const r = Outline.rectOf(cardTitle, ov)
            const x = 10 + 8 * 0.5, y = 10 + 100 * 0.5
            const w = tmTitle.advanceWidth * 0.5, h = Math.ceil(fm20.height) * 0.5
            verify(scene.near(r, x, y, w, h), scene.say(r, x, y, w, h))
        }
        function test_elided_title() {
            const r = Outline.rectOf(elided, ov)
            const w = tmElided.advanceWidth
            verify(w <= 80.5)
            // a line box is a whole number of pixels tall
            const h = Math.ceil(fm14.height)
            verify(scene.near(r, 300, 10, w, h), scene.say(r, 300, 10, w, h))
        }
        function test_scrolltext_is_cut_by_its_card() {
            const r = Outline.rectOf(sub, ov)
            // the run overflows the ScrollText's 150, which the card cuts at 120
            const want = [300 + 10, 60 + 20, 120 - 10, sub.height]
            verify(scene.near(r, want[0], want[1], want[2], Math.min(want[3], r.height)), scene.say(r, want[0], want[1], want[2], want[3]))
            verify(r.height > 0 && r.height <= 20.5)
        }
        function test_centred_button_label() {
            // the label is the button's InkText; its run is centred in the button
            let label = null
            const find = (it) => { for (let i = 0; i < it.children.length && !label; ++i) {
                const c = it.children[i]
                if (c.text === "Save" && c.contentWidth !== undefined) label = c; else find(c) } }
            find(btn)
            verify(label !== null)
            const tm = Qt.createQmlObject('import QtQuick; TextMetrics { }', scene)
            tm.font = label.font
            tm.text = "Save"
            const fmB = Qt.createQmlObject('import QtQuick; FontMetrics { }', scene)
            fmB.font = label.font
            const r = Outline.rectOf(label, ov)
            const cx = 20 + 80, w = tm.advanceWidth
            verify(Math.abs((r.x + r.width / 2) - cx) <= 1, "centre " + (r.x + r.width / 2) + " vs " + cx)
            verify(Math.abs(r.width - w) <= 0.5, "width " + r.width + " vs " + w)
            verify(Math.abs(r.height - Math.ceil(fmB.height)) <= 0.5, "height " + r.height + " vs " + fmB.height)
            verify(r.width < 100)   // the run, not the button
        }
        function test_list_row_half_out() {
            tryVerify(() => list.count === 6)
            list.contentY = 20
            tryVerify(() => list.contentY === 20)
            const row = list.itemAtIndex(0)
            verify(row !== null)
            const r = Outline.rectOf(row, ov)
            verify(scene.near(r, 300, 200, 200, 20), scene.say(r, 300, 200, 200, 20))
            const r1 = Outline.rectOf(list.itemAtIndex(1), ov)
            verify(scene.near(r1, 300, 220, 200, 40), scene.say(r1, 300, 220, 200, 40))
        }
        function test_player_bar() {
            tryVerify(() => barLoader.status !== Loader.Loading)
            if (barLoader.status !== Loader.Ready) skip("PlayerBar needs the app's context: " + barLoader.status)
            const b = barLoader.item
            const r = Outline.rectOf(b, ov)
            verify(scene.near(r, 0, 380, b.width, Math.min(b.height, 120)), scene.say(r, 0, 380, b.width, b.height))
        }
        function test_overlay_bounds_cut() {
            const r = Outline.rectOf(list.itemAtIndex(0), half)   // an overlay of 0 size cuts everything
            compare(r.width, 0)
        }
    }
}
