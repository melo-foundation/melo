import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// wordHover "invert": a word's plate comes up under the pointer with the word in the ground's colour,
// and when the plate goes the word has its own ink again, every time.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner -import tests/qml/stubs -input tests/qml/tst_wordplate.qml
Item {
    width: 300; height: 100
    InkText { id: word; x: 20; y: 20; text: "settings"; ink: "text" }
    WordPlate { id: plate; word: word; ground: "window" }
    TestCase {
        name: "WordPlate"; when: windowShown
        function initTestCase() { Theme.held = true; Theme.ts.wordHover = "invert"; Theme.tsChanged(); wait(30) }
        function cleanupTestCase() { delete Theme.ts.wordHover; Theme.tsChanged(); Theme.held = false }
        function test_the_word_gets_its_ink_back() {
            const own = word.color.toString()
            verify(Theme.wordInvert)
            for (let i = 0; i < 3; ++i) {
                plate.on = true; wait(10)
                verify(plate.active)
                compare(word.color.toString(), Theme.roleColour("window").toString(), "under the plate")
                plate.on = false; wait(10)
                compare(word.color.toString(), own, "the plate gone, pass " + i)
            }
            // and it still follows its ink
            word.ink = "textDim"; wait(10)
            compare(word.color.toString(), word.resolved.toString())
        }
    }
}
