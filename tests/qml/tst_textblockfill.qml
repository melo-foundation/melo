import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/textblock.js" as TB

// A text block on one tint's layers takes one fill pass: the words render once in
// their own colours and one StyledFill reads each word's colour from them.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_textblockfill.qml
Item {
    id: root
    width: 240; height: 120

    // two words in their own flat colours, filled in one pass with a place-coloured layer
    Item {
        id: block
        width: 240; height: 120
        Rectangle { x: 10; y: 10; width: 100; height: 40; color: "#ff0000" }
        Rectangle { x: 130; y: 10; width: 100; height: 40; color: "#0000ff" }
        readonly property var blockStack: TB.shared(
            [{ layers: [{ source: "colour", colour: "#ff0000", tint: "t", place: true, placeStops: 0, params: {} }] },
             { layers: [{ source: "colour", colour: "#0000ff", tint: "t", place: true, placeStops: 0, params: {} }] }],
            (k) => k !== "image")
        Component.onCompleted: TB.wear(block, blockStack, Theme.textBlockEffect)
    }
    // a block on no tint's layers: no layer, no effect
    Item {
        id: plainBlock
        readonly property var blockStack: null
        onBlockStackChanged: TB.wear(plainBlock, blockStack, () => null)
    }

    TestCase {
        name: "TextBlockFill"
        when: windowShown
        readonly property var comic: ({ source: "comic", colour: "#ff0000", tint: "t", place: true, placeStops: 1,
                                        params: { colours: ["#ff0000"], speed: 0 } })
        function drawsHere(k) { return k !== "image" }

        function test_noneWithoutLayers() {
            TB.wear(plainBlock, null, () => { fail("made an effect"); return null })
            verify(!plainBlock.layer.enabled)
            compare(plainBlock.layer.effect, null)
        }
        function test_sharedStack() {
            const blue = Object.assign({}, comic, { colour: "#0000ff", params: { colours: ["#0000ff"], speed: 0 } })
            verify(TB.shared([{ layers: [comic] }, { layers: [blue] }], drawsHere) !== null)
            // a lever apart: two passes
            const faster = Object.assign({}, blue, { params: { colours: ["#0000ff"], speed: 0.3 } })
            compare(TB.shared([{ layers: [comic] }, { layers: [faster] }], drawsHere), null)
            // a stop that is not the place's must match
            const fixed = Object.assign({}, comic, { placeStops: 0 })
            const fixedBlue = Object.assign({}, blue, { placeStops: 0 })
            compare(TB.shared([{ layers: [fixed] }, { layers: [fixedBlue] }], drawsHere), null)
            // a layer not from a tint, or a picture: no block
            compare(TB.shared([{ layers: [Object.assign({}, comic, { tint: "" })] }, { layers: [blue] }], drawsHere), null)
            compare(TB.shared([{ layers: [Object.assign({}, comic, { source: "image" })] }, { layers: [Object.assign({}, blue, { source: "image" })] }], drawsHere), null)
            compare(TB.shared([{ layers: [comic] }], drawsHere), null)
            compare(TB.shared([{ layers: [Object.assign({}, comic, { blend: "multiply" })] }, { layers: [Object.assign({}, blue, { blend: "multiply" })] }], drawsHere), null)
        }

        // each word keeps its own colour under the one pass
        function test_wordsKeepTheirColours() {
            verify(block.layer.enabled)
            verify(block.layer.effect !== null)
            if (Qt.platform.pluginName === "offscreen" && GraphicsInfo.api === GraphicsInfo.Software) skip("no shaders on the software scene graph")
            let img = null
            tryVerify(() => { img = grabImage(root); return img.pixel(60, 30).r > 0.9 || img.pixel(60, 30).b > 0.9 }, 3000)
            fuzzyCompare(img.pixel(60, 30).r, 1, 0.02)
            fuzzyCompare(img.pixel(60, 30).b, 0, 0.02)
            fuzzyCompare(img.pixel(180, 30).b, 1, 0.02)
            fuzzyCompare(img.pixel(180, 30).r, 0, 0.02)
            // the stack's own colour is the first word's: the second word's blue is read from it
            // no words, nothing drawn: the window's ground
            const g = img.pixel(120, 90)
            verify(Math.abs(g.r - g.b) < 0.02 && Math.abs(g.r - g.g) < 0.02, "a fill outside the words")
        }
    }
}
