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

        function test_no_ids_no_links() {
            verify(!unlinked.linked)
            verify(!unlinked.showing)
            compare(unlinked.pick(unlinked, 5, 5), null)
        }
    }
}
