import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/textblock.js" as TB

Item {
    id: root
    width: 240; height: 120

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
            const faster = Object.assign({}, blue, { params: { colours: ["#0000ff"], speed: 0.3 } })
            compare(TB.shared([{ layers: [comic] }, { layers: [faster] }], drawsHere), null)
            const fixed = Object.assign({}, comic, { placeStops: 0 })
            const fixedBlue = Object.assign({}, blue, { placeStops: 0 })
            compare(TB.shared([{ layers: [fixed] }, { layers: [fixedBlue] }], drawsHere), null)
            compare(TB.shared([{ layers: [Object.assign({}, comic, { tint: "" })] }, { layers: [blue] }], drawsHere), null)
            compare(TB.shared([{ layers: [Object.assign({}, comic, { source: "image" })] }, { layers: [Object.assign({}, blue, { source: "image" })] }], drawsHere), null)
            compare(TB.shared([{ layers: [comic] }], drawsHere), null)
            compare(TB.shared([{ layers: [Object.assign({}, comic, { blend: "multiply" })] }, { layers: [Object.assign({}, blue, { blend: "multiply" })] }], drawsHere), null)
        }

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
            const g = img.pixel(120, 90)
            verify(Math.abs(g.r - g.b) < 0.02 && Math.abs(g.r - g.g) < 0.02, "a fill outside the words")
        }
    }
}
