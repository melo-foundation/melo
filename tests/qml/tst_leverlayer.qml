import QtQuick
import QtTest
import "../../src/qml"

// A lever step on a tint's layers (Theme.leverLive, from ThemeBackend.tintLevers): the layers
// that draw them take the step's numbers, their place's colours kept; hidden fills wait.
TestCase {
    name: "LeverLayer"

    function stackOf() {
        return Theme.layersOf({ layers: [
            { colour: "#101010", "@tint": "ground", "@place": true },
            { source: "prism", colour: "#101010", "@tint": "ground", "@at": 0, "@placeStops": 1,
              params: { angle: 10, scale: 1, speed: 0, colours: ["#101010", "#ff0000"] } },
            { source: "dither", "@tint": "ground", "@at": 1, params: { size: 1, pal: ["#262323"], set: 1 } },
            { source: "prism", colour: "#ffffff", params: { angle: 5 } }] })
    }
    function step(layers) {
        Theme.leverLive = ({ tint: "ground", src: layers.map(l => Theme.sourceOf(l)), prm: layers.map(l => Theme.styledOf(l)) })
        ++Theme.leverGen("ground").v
    }
    function cleanup() { Theme.leverLive = null }

    function test_a_layer_knows_which_of_its_tints_it_is() {
        const s = stackOf()
        compare(s[0].tintAt, -1, "the place's own layer is none of them")
        compare(s[1].tintAt, 0); compare(s[2].tintAt, 1)
        compare(s[3].tint, ""); compare(s[3].tintAt, -1)
    }
    function test_no_step_is_the_layer_itself() {
        const s = stackOf()
        for (const L of s) verify(Theme.leverLayer(L, true) === L)
    }
    function test_a_step_gives_its_numbers_and_keeps_the_places_colours() {
        const s = stackOf()
        step([{ source: "prism", params: { angle: 70, scale: 2.5, speed: 0.4, colours: ["place", "#ff0000"] } },
              { source: "dither", params: { size: 3, strength: 1.5, pal: ["#262323"], set: 1 } }])
        const p = Theme.styledOf(Theme.leverLayer(s[1], true))
        compare(p.angle, 70); compare(p.scale, 2.5); compare(p.speed, 0.4)
        compare(p.colours[0], "#101010", "the place's colour, not the step's word for it")
        const d = Theme.styledOf(Theme.leverLayer(s[2], true))
        compare(d.own.size, 3); compare(d.own.strength, 1.5); compare(d.own.set, 1)
        compare(d.own.pal[0], "#262323")
        verify(Theme.leverLayer(s[0], true) === s[0], "the place's own layer has no lever")
        verify(Theme.leverLayer(s[3], true) === s[3], "nor has a layer of no tint")
        verify(Theme.leverMoving, "a step with a moving layer runs the clock")
    }
    function test_a_lever_back_at_its_default_is_dropped() {
        const s = stackOf()
        step([{ source: "prism", params: { colours: ["place", "#ff0000"] } }, { source: "dither", params: { pal: ["#262323"] } }])
        const d = Theme.styledOf(Theme.leverLayer(s[2], true))
        compare(d.own.size, undefined); compare(d.own.set, undefined)
        compare(Theme.styledOf(Theme.leverLayer(s[1], true)).angle, Theme.styledOf(null).angle)
    }
    function test_a_layer_the_step_leaves_alone_is_itself() {
        const s = stackOf()
        step([{ source: "prism", params: { angle: 10, scale: 1, speed: 0, colours: ["place", "#ff0000"] } },
              { source: "dither", params: { size: 3, pal: ["#262323"], set: 1 } }])
        verify(Theme.leverLayer(s[1], true) === s[1], "the prism's numbers did not move")
        verify(Theme.leverLayer(s[2], true) !== s[2], "the dither's did")
    }
    function test_a_hidden_fill_waits() {
        const s = stackOf()
        step([{ source: "prism", params: { angle: 70 } }, { source: "dither", params: { size: 3 } }])
        verify(Theme.leverLayer(s[1], false) === s[1])
        compare(Theme.styledOf(Theme.leverLayer(s[1], true)).angle, 70, "and reads the step when it is shown")
    }
    function test_another_kind_or_tint_is_not_the_step() {
        const s = stackOf()
        step([{ source: "comic", params: { angle: 70 } }, { source: "dither", params: { size: 3 } }])
        verify(Theme.leverLayer(s[1], true) === s[1], "the step's first layer is another kind")
        Theme.leverLive = ({ tint: "ink", src: ["prism"], prm: [Theme.styledOf({ source: "prism", params: { angle: 70 } })] })
        verify(Theme.leverLayer(s[1], true) === s[1])
    }
}
