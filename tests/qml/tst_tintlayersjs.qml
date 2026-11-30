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
    function palette(k) { return k === "comic" || k === "gradient" || k === "prism" }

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
    // a new fill starts still in its own colours: no list, and no mark added here; a stored mark
    // stays through OK and a reopen, and a list the user set stays
    function test_newFillIsNaturalAndStill() {
        const back = TL.fromEntry({ colour: "#ffffff", tint: refAt(), source: "prism" }, tint, [], palette)
        compare(back[0].natural, undefined)
        compare(back[0].params.colours, undefined)
        compare(back[0].params.speed, 0)
        const opal = TL.fromEntry({ source: "agate", params: {} }, tint, [], palette)
        compare(opal[0].params.colours, undefined)
        compare(opal[0].params.speed, 0)
        // an existing layer of the same kind keeps its own speed; an empty list is dropped
        const kept = TL.fromEntry({ source: "comic", params: { speed: 0.4, colours: [] } }, tint, [{ source: "comic" }], palette)
        compare(kept[0].params.speed, 0.4)
        compare(kept[0].params.colours, undefined)
        // a stored Natural mark: through a reopen and OK, still Natural, never the place
        const stored = [{ source: "prism", natural: true, params: { speed: 0 } }]
        const again = TL.fromEntry(TL.toEntry(stored, tint, refAt, colourOf), tint, stored, palette)
        compare(again[0].natural, true)
        compare(again[0].params.colours, undefined)
        // a list the user set is kept
        const set = TL.fromEntry({ source: "prism", params: { speed: 0, colours: ["#ff0000", "#00ff00"] } }, tint, back, palette)
        compareJson(set[0].params.colours, ["#ff0000", "#00ff00"])
    }
    // open and OK with nothing moved writes the layers back as they were
    function test_openAndOkChangesNothing() {
        const stored = [{ colour: "#268f93", source: "comic" }]
        const back = TL.fromEntry(TL.toEntry(stored, tint, refAt, colourOf), tint, stored, palette)
        compare(back[0].natural, undefined)
        compare(back[0].colour, "#268f93")
        compare(back[0].source, "comic")
    }
    // a layer offset from a grey tint keeps its chroma and hue
    function test_greyOffsetKeepsItsHue() {
        const r = { id: "ground", l: 0.2485, dc: 0.105, hue: 248.9 }
        const back = TL.fromEntry({ source: "comic", colour: "#05487b", tint: r, params: { speed: 0 } }, tint, [{ source: "comic" }], palette)
        compareJson(back[0].tint, { l: 0.2485, dc: 0.105, hue: 248.9 })
        const e = TL.toEntry(back, tint, refAt, colourOf)
        compareJson(e.tint, { id: "ground", l: 0.2485, dc: 0.105, hue: 248.9 })
    }
    // a fixed-colour layer collapses to its string, matching ColorPicker's currentValue()
    function test_plainFixedLayerNormalisesToString() {
        const e = TL.toEntry([{}, { colour: "#0a0a0a" }], tint, refAt, colourOf)
        compare(e.layers[1], "#0a0a0a")
    }
    function compareJson(a, b) { compare(JSON.stringify(a), JSON.stringify(b)) }
}
