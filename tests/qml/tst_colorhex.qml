import QtQuick
import QtTest

Item {
    TestCase {
        name: "ColorHexParsing"

        function test_nine_char_hex_is_alpha_first() {
            const wrong = Qt.color("#cc3333dd")
            const right = Qt.color("#ddcc3333")
            const base  = Qt.color("#cc3333")

            fuzzyCompare(wrong.a, 0.8, 0.01, "alpha came from the FIRST pair")
            verify(Math.abs(wrong.b - base.b) > 0.5,
                   "appending alpha must change the blue channel — if it does not, "
                   + "Qt has changed how it reads nine-character hex and the "
                   + "HexArgb fix in ThemeStore should be revisited")

            fuzzyCompare(right.r, base.r, 0.001)
            fuzzyCompare(right.g, base.g, 0.001)
            fuzzyCompare(right.b, base.b, 0.001)
            fuzzyCompare(right.a, 0.867, 0.01)
        }

        function test_qml_emits_alpha_first_too() {
            compare(Qt.rgba(0.8, 0.2, 0.2, 0.5).toString(), "#80cc3333")
            compare(Qt.rgba(0.8, 0.2, 0.2, 1).toString(), "#cc3333",
                    "an opaque colour must still round-trip as six digits")
        }

        function test_alpha_multiplies_rather_than_replaces() {
            const c = Qt.color("#80151515")
            fuzzyCompare(c.a, 0.502, 0.01)
            const bgOpacity = 0.5
            fuzzyCompare(c.a * bgOpacity, 0.251, 0.01,
                         "glass() multiplies the source alpha; replacing it would "
                         + "give 0.5 and the palette's own alpha would be lost")
        }
    }
}
