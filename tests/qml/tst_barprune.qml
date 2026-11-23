// ctest: melo stubs
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// The player bar keeps a renderer per layout it may swap to. Layouts the warm list stops
// naming (a theme switch) are dropped once no swap uses them; the shown one stays.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -import tests/qml/stubs -input tests/qml/tst_barprune.qml
Item {
    id: root
    width: 900; height: 200
    PlayerBar { id: bar; width: 900; height: 90; layout: "barMain:" + Theme.barMain }

    TestCase {
        name: "BarPrune"
        when: windowShown
        function test_layouts_no_longer_warmed_go() {
            tryVerify(() => bar.shownItem !== null, 3000)
            const shown = bar.shownItem.key
            bar.rendererFor("barMain:gone-a"); bar.rendererFor("barNp:gone-b")
            bar.warmKeys = ["barMain:gone-a", "barNp:gone-b"]
            wait(800)
            verify(bar.pool["barMain:gone-a"] !== undefined, "warmed: kept")
            bar.warmKeys = [shown]
            tryVerify(() => Object.keys(bar.pool).length === 1, 3000, "only the shown one left: " + Object.keys(bar.pool))
            compare(Object.keys(bar.pool)[0], shown)
            verify(bar.shownItem !== null && bar.shownItem.key === shown, "the shown renderer is untouched")
        }
    }
}
