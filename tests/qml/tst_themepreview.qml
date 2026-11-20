import QtQuick
import QtTest
import "../../src/qml/components/appearance"

// A tile with no bake shows the sketch at once, in the theme it names and not
// the one worn: its window, card and accent are the theme's colours, a stack
// by its bottom layer.
Item {
    id: scene
    width: 600; height: 400

    ThemeSketch {
        id: sketch
        x: 10; y: 10; width: 240; height: 150
        resolved: ({ palette: { window: "#203040", card: { layers: [{ colour: "#ff0000" }, { colour: "#00ff00" }] },
                                accent: { colour: "#0000ff", source: "gradient" }, player: "#101010" },
                     settings: { cornerStyle: "squared" } })
    }
    ThemeTile {
        id: tile
        x: 300; y: 10
        themeId: "nowhere"
        name: "Nowhere"
    }

    // a bake drawn at the settled size in pixels, whatever size it was baked at
    ThemeTile {
        id: shown
        x: 10; y: 200
        themeId: "nowhere"
        name: "Shown"
        tileW: 216; tileH: 135
        dpr: 2
        url: Qt.resolvedUrl("../fixtures/tile-960x600.png")
    }

    TestCase {
        name: "ThemeSketch"
        when: windowShown

        function test_the_sketch_is_the_themes_colours() {
            compare(String(sketch.window), "#203040")
            compare(sketch.colourOf("card", ""), "#ff0000")
            compare(sketch.colourOf("accent", ""), "#0000ff")
            compare(sketch.colourOf("title", "#123456"), "#123456")
            waitForRendering(scene)
            const img = grabImage(scene)
            const c = Qt.color(img.pixel(Math.floor(15 * img.width / scene.width), Math.floor(160 * img.height / scene.height) - 3))
            verify(Math.abs(c.r - 0x10 / 255) < 0.02, "bar pixel " + c)
        }
        function test_a_bake_is_scaled_to_the_tile() {
            const img = findChild(shown, "tileImage")
            verify(shown.baked)
            tryCompare(img, "status", Image.Ready)
            compare(img.width, 216)
            compare(img.height, 135)
            compare(img.sourceSize.width, 432)
            compare(img.sourceSize.height, 270)
            compare(img.implicitWidth, 432)
            compare(findChild(shown, "tileSketch").active, false)
        }
        // a new size not baked yet (the interface size moving) keeps the theme's
        // last picture; another theme's miss is still the sketch
        function test_a_miss_at_a_new_size_keeps_the_last_picture() {
            const t = heldC.createObject(scene, { url: Qt.resolvedUrl("../fixtures/tile-960x600.png") })
            const img = findChild(t, "tileImage")
            tryCompare(img, "status", Image.Ready)
            t.tileW = 270; t.bakeW = 270; t.url = ""
            verify(t.baked)
            compare(findChild(t, "tileSketch").active, false)
            compare(img.status, Image.Ready)
            t.themeId = "elsewhere"
            verify(!t.baked)
            compare(findChild(t, "tileSketch").active, true)
            t.destroy()
        }
        function test_a_miss_shows_the_sketch_at_once() {
            // no PreviewStore here, so nothing is baked: the sketch is the tile
            verify(!tile.baked)
            const sk = findChild(tile, "tileSketch")
            verify(sk !== null)
            compare(sk.status, Loader.Ready)
            compare(sk.item.objectName, "themeSketch")
        }
    }
    Component { id: heldC; ThemeTile { x: 300; y: 200; themeId: "nowhere"; name: "Held"; dpr: 2 } }
}
