import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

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

        property bool inStep: false
        property int relaidInside: 0
        function watch(l) {
            let t = null
            for (const c of l.children) if (c.elide !== undefined && c.lineCount !== undefined) t = c
            verify(t, "label")
            t.elideModeChanged.connect(() => { if (inStep) ++relaidInside })
            return t
        }
        function step(f) { inStep = true; f(); inStep = false }
        function init() { relaidInside = 0; inStep = false }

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

        function test_builtUnderPointer() {
            mouseMove(root, 30, 5)
            const l = createTemporaryObject(rowLabel, root, { text: root.longTitle })
            watch(l)
            mouseMove(root, 31, 5)
            tryCompare(l, "scrolling", true)
            compare(relaidInside, 0)
        }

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

        function test_reElidesLiveOnResize() {
            const l = createTemporaryObject(rowLabel, root, { text: "Mid length title here" })
            const t = watch(l)
            const full = t.implicitWidth
            for (const w of [full + 20, full - 30, full + 5, 40, full + 40, full - 1]) {
                l.width = w
                compare(t.width, w)
                compare(t.truncated, t.implicitWidth > w)
            }
        }

        function test_resizedUnderPointer() {
            const l = createTemporaryObject(rowLabel, root, { text: "Mid length title here" })
            const t = watch(l)
            mouseMove(root, 30, 5)
            mouseMove(root, 31, 5)
            for (let i = 0; i < 10; ++i) {
                step(() => { l.width = 60 })
                tryCompare(l, "scrolling", true)
                compare(t.truncated, false)
                step(() => { l.width = t.implicitWidth + 20 })
                tryCompare(l, "scrolling", false)
                compare(t.truncated, false)
                compare(t.width, l.width)
            }
            compare(relaidInside, 0)
        }
    }
}
