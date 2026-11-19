import QtQuick
import QtTest
import "../../src/qml/components"

// A compact row's line, shared by Home and the channel page: the meta starts
// right after the title, its bar right after the title's bar.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_compactpair.qml
Item {
    width: 900; height: 200
    Repeater {
        id: rows
        model: 6
        CompactPair { required property int index; y: index * 28; width: 700; loading: true; seed: index }
    }
    CompactPair { id: loaded; y: 180; width: 700; title: "Careless Whisper"; meta: "George Michael · Make It Big" }

    TestCase {
        name: "CompactPair"
        when: windowShown
        function test_meta_follows_its_title() {
            wait(50)
            const ends = []
            for (let i = 0; i < rows.count; i++) {
                const p = rows.itemAt(i)
                compare(p.titleItem.barWidth, p.titleItem.width, "the title bar fills its field")
                compare(p.metaItem.x, p.titleItem.width + p.spacing, "the meta starts after the title bar")
                ends.push(p.metaItem.x)
            }
            verify(new Set(ends).size > 1, "the bars vary row by row, as Home's do")
            compare(loaded.metaItem.x, loaded.titleItem.width + loaded.spacing)
            verify(loaded.titleItem.width < 300, "a loaded title takes its own width")
        }
    }
}
