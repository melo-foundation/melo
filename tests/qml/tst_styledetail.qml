import QtQuick
import QtTest
import "../../src/qml/components/appearance"

// The Transparency picture's text sits inside its card and its menu, at the
// list's size and smaller.
Item {
    id: scene
    width: 400; height: 200

    StyleDetail { id: big; kind: "transparency"; width: 200; height: 84 }
    StyleDetail { id: small; y: 100; kind: "transparency"; width: 160; height: 64 }

    TestCase {
        name: "StyleDetail"
        when: windowShown

        function texts(it, out) {
            if (it.text !== undefined && it.font !== undefined && it.visible) out.push(it)
            for (const c of it.children) texts(c, out)
            return out
        }
        function inside(sd) {
            const t = texts(sd, [])
            verify(t.length >= 4, "texts " + t.length)
            for (const x of t) {
                let box = x.parent
                while (box.role === undefined) box = box.parent
                const r = x.mapToItem(box, 0, 0)
                verify(r.y >= 0 && r.y + x.contentHeight <= box.height + 0.5,
                       "\"" + x.text + "\" at " + r.y + "+" + x.contentHeight + " in " + box.height)
                const s = x.mapToItem(sd, 0, 0)
                verify(s.y >= 0 && s.y + x.contentHeight <= sd.height + 0.5, "\"" + x.text + "\" leaves the picture")
            }
        }
        function test_the_text_fits_its_frames() {
            waitForRendering(scene)
            inside(big)
            inside(small)
        }
        // the card's label is not at its bottom edge
        function test_the_card_label_is_centred() {
            const card = texts(big, []).find(x => x.text === "Card")
            verify(card)
            let box = card.parent
            while (box.role === undefined) box = box.parent
            const mid = card.mapToItem(box, 0, card.height / 2).y
            verify(Math.abs(mid - box.height / 2) < 1.5, "label centre " + mid + " of " + box.height)
        }
    }
}
