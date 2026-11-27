import QtQuick
import QtTest
import "../../src/qml/components/appearance/tintlayers.js" as TL

// A tint's layers in the picker and back: the place's colour shows as the tint at
// no offset, an offset from the place as an offset from the tint; a new fill takes
// the place's colours and stands still.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_tintlayersjs.qml
TestCase {
    name: "TintLayersJs"
    readonly property var tint: ({ id: "ground", colour: "#ffffff" })
    function refAt(hex) { return { id: "ground", l: 0, dc: 0, hue: 90 } }
    function colourOf(r) { return "#eeeeee" }
    function palette(k) { return k === "comic" || k === "gradient" }

    function test_emptyIsThePlace() {
        const e = TL.toEntry([], tint, refAt, colourOf)
        compare(e.colour, "#ffffff")
        compare(e.tint.id, "ground")
        // the place's colour alone, untouched: no layers
        compare(TL.fromEntry(e, tint, [], palette).length, 0)
    }
    function test_roundTrip() {
        const layers = [{ source: "comic", params: { speed: 0, colours: ["place", "#000000"] } },
                        { source: "gradient", tint: { l: 0.1, c: 1, h: 0 } }]
        const e = TL.toEntry(layers, tint, refAt, colourOf)
        compare(e.layers.length, 2)
        compare(e.layers[0].colour, "#ffffff")
        compare(e.layers[0].params.colours[0], "#ffffff")
        compare(e.layers[0].params.tints[0].id, "ground")
        compare(e.layers[1].tint.id, "ground")
        compare(e.layers[1].colour, "#eeeeee")
        const back = TL.fromEntry(e, tint, layers, palette)
        compare(back[0].colour, undefined)
        compare(back[0].params.colours[0], "place")
        compare(back[0].params.colours[1], "#000000")
        compare(back[0].params.tints, undefined)
        compare(back[1].tint.l, 0.1)
        compare(back[1].tint.id, undefined)
    }
    // a literal stays a literal: a layer in a fixed colour
    function test_ownColourKept() {
        const back = TL.fromEntry({ layers: [{ colour: "#ff0000", source: "opal" }] }, tint, [{ source: "opal" }], palette)
        compare(back[0].colour, "#ff0000")
    }
    function test_newFillTakesPlaceAndStill() {
        const back = TL.fromEntry({ colour: "#ffffff", tint: refAt(), source: "comic" }, tint, [], palette)
        compareJson(back[0].params.colours, ["place"])
        compare(back[0].params.speed, 0)
        // a kind without a list: still only
        const opal = TL.fromEntry({ source: "agate", params: {} }, tint, [], palette)
        compare(opal[0].params.colours, undefined)
        compare(opal[0].params.speed, 0)
        // an existing layer of the same kind keeps its own
        const kept = TL.fromEntry({ source: "comic", params: { speed: 0.4, colours: [] } }, tint, [{ source: "comic" }], palette)
        compare(kept[0].params.speed, 0.4)
        compareJson(kept[0].params.colours, [])
    }
    function compareJson(a, b) { compare(JSON.stringify(a), JSON.stringify(b)) }
}
