import QtQuick
import QtQuick.Window
import QtTest
import "../../src/qml"
import "../../src/qml/components"

Item {
    id: scene
    width: 120; height: 120
    Glyph {
        id: glyph
        name: "play"; size: 64; color: "#ff0000"
        glyphs: ({ play: { image: Qt.resolvedUrl("data/glyph-soft.png").toString(), tint: true } })
    }
    TestCase {
        name: "GlyphTint"; when: windowShown
        function test_alpha_is_coverage() {
            if (scene.GraphicsInfo.api === GraphicsInfo.Software) skip("needs an RHI backend")
            const fx = findChild(glyph, "glyphTint")
            tryVerify(() => fx !== null && fx.visible)
            wait(100)
            const win = scene.Window.window
            win.color = "black"; const img = grabImage(glyph)
            const cy = Math.floor(img.height / 2), cx = Math.floor(img.width / 2)
            const reds = []
            for (let x = cx; x < img.width; ++x) reds.push(img.red(x, cy))
            verify(reds[0] > 240, "inside: " + reds[0])
            verify(reds[reds.length - 1] < 10, "outside: " + reds[reds.length - 1])
            for (let k = 0; k < reds.length; ++k) {
                const want = 255 * Math.max(0, Math.min(1, (19.5 - k) / 6))
                verify(Math.abs(reds[k] - want) <= 10, "at " + k + ": " + reds[k] + " for " + Math.round(want)
                       + " " + JSON.stringify(reds))
            }
            compare(img.green(cx, cy), 0, "the ink, not the picture's colour")
        }
    }
}
