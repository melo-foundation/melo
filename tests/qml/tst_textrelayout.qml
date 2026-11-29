import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// A label is never laid out again from inside its own layout: Qt 6.12 then reads lines the inner
// layout cleared and crashes in QQuickTextPrivate::positionInlineImages.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner -import tests/qml/stubs -input tests/qml/tst_textrelayout.qml
Item {
    id: root
    width: 400; height: 300
    MouseArea { id: rowMa; anchors.fill: parent; hoverEnabled: true }
    Component {
        id: rowLabel
        ScrollText { width: 120; hoverSource: rowMa; font.pixelSize: 12 }
    }
    readonly property string longTitle: "A Mysterious Phone Call / Ver.Chogakusei, and a long tail of words"

    TestCase {
        name: "TextRelayout"; when: windowShown

        // set while a step runs: an elide switched then came from inside the label's layout
        property bool inStep: false
        property int relaidInside: 0
        function watch(l) {
            let t = null
            for (const c of l.children) if (c.elide !== undefined && c.lineCount !== undefined) t = c
            verify(t, "label")
            t.elideModeChanged.connect(() => { if (inStep) ++relaidInside })
            return t
        }
        // one change to the label's text or font; its layout runs before the change returns
        function step(f) { inStep = true; f(); inStep = false }
        function init() { relaidInside = 0; inStep = false }

        // a hovered label scrolling a long title is handed one that fits, and back: the marquee
        // follows a turn later, never from inside the label's layout
        function test_titleChangesUnderPointer() {
            const l = createTemporaryObject(rowLabel, root, { text: root.longTitle })
            const t = watch(l)
            mouseMove(root, 30, 5)
            mouseMove(root, 31, 5)
            tryCompare(l, "scrolling", true)
            for (let i = 0; i < 20; ++i) {
                step(() => { l.text = "Short " + i })
                tryCompare(l, "scrolling", false)
                compare(t.elide, Text.ElideRight)
                step(() => { l.text = root.longTitle + " " + i })
                tryCompare(l, "scrolling", true)
                compare(t.elide, Text.ElideNone)
                compare(t.truncated, false)
            }
            compare(relaidInside, 0)
        }

        // built under the pointer: it scrolls on the next pointer move
        function test_builtUnderPointer() {
            mouseMove(root, 30, 5)
            const l = createTemporaryObject(rowLabel, root, { text: root.longTitle })
            watch(l)
            mouseMove(root, 31, 5)
            tryCompare(l, "scrolling", true)
            compare(relaidInside, 0)
        }

        // the font grows and shrinks under the pointer
        function test_fontChangesUnderPointer() {
            const l = createTemporaryObject(rowLabel, root, { text: "Mid length title here" })
            watch(l)
            mouseMove(root, 30, 5)
            mouseMove(root, 31, 5)
            for (let i = 0; i < 10; ++i) {
                step(() => { l.font.pixelSize = 16 })
                tryCompare(l, "scrolling", true)
                step(() => { l.font.pixelSize = 8 })
                tryCompare(l, "scrolling", false)
            }
            compare(relaidInside, 0)
        }
    }
}
