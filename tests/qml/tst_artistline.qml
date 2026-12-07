import QtQuick
import QtTest
import "../../src/qml/components"

// A row's "artists · album" line: hovered, the name under the pointer is
// underlined and picked; the album and the gaps pick nothing.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_artistline.qml
Item {
    id: rootItem
    width: 600; height: 100

    ArtistLine {
        id: line
        width: 500
        names: ["George Michael", "Elton John"]
        ids: ["UCR1LVH-teuA3-Kfy576TYSw", "UCs_7L0XsMQg8ApPSBdabNJQ"]
        suffix: " · Twenty Five"
        font.pixelSize: 12
    }
    ArtistLine {
        id: unlinked
        y: 40
        width: 500
        names: ["Uploader"]
        ids: []
        active: true
        font.pixelSize: 12
    }
    // a Latin name before a CJK album: the album's fallback font is taller than the name's
    ArtistLine {
        id: mixed
        y: 70
        width: 500
        names: ["ki-you"]
        ids: ["UCnU78ubdSBEWy6tYi6NegZA"]
        suffix: " \u00b7 \u541b\u306e\u30b3\u30b3\u30ed\u3092\u30cf\u30c3\u30ad\u30f3\u30b0"
        font.pixelSize: 11
        font.family: "Liberation Mono, monospace"
    }
    // what a row draws at rest: the same line as one label
    ScrollText {
        id: restLine
        y: 70
        width: 500
        text: mixed.plain
        font: mixed.font
    }

    TestCase {
        name: "ArtistLine"
        when: windowShown

        function test_plain_until_hovered() {
            line.active = false
            verify(!line.showing)
            compare(line.pick(line, 5, 5), null)
            compare(line.plain, "George Michael, Elton John · Twenty Five")
        }

        function test_names_are_picked_on_hover() {
            line.active = true
            tryVerify(() => line.showing, 1000)
            wait(20)
            compare(line.pick(line, 5, 5), { id: "UCR1LVH-teuA3-Kfy576TYSw", name: "George Michael" })
            line.track(line, 5, 5)
            compare(line.hot, 0)
            // the second name sits after the first and its comma
            let x = 0
            for (; x < 400 && line.indexAt(line, x, 5) !== 1; x += 2) {}
            verify(x < 400, "Elton John found")
            compare(line.pick(line, x + 2, 5).name, "Elton John")
            compare(line.pick(line, 480, 5), null, "the album is not a link")
            line.active = false
            compare(line.hot, -1)
        }

        // hovered, every piece sits on the rest line's baseline: the album does not drop
        function test_pieces_keep_the_baseline() {
            mixed.active = false
            const base = restLine.mapToItem(mixed, 0, restLine.baselineOffset).y
            mixed.active = true
            tryVerify(() => mixed.showing, 1000)
            wait(20)
            let n = 0
            for (const k of mixed.children[1].item.children) {
                if (!k.visible || k.text === undefined) continue
                compare(k.mapToItem(mixed, 0, k.baselineOffset).y, base, "baseline of \"" + k.text + "\"")
                n++
            }
            compare(n, 2)
            mixed.active = false
        }

        function test_no_ids_no_links() {
            verify(!unlinked.linked)
            verify(!unlinked.showing)
            compare(unlinked.pick(unlinked, 5, 5), null)
        }
    }
}
