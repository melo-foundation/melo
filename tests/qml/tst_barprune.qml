// ctest: melo stubs
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

Item {
    id: root
    width: 900; height: 200
    PlayerBar { id: bar; width: 900; height: 90; layout: "barMain:" + Theme.barMain }

    TestCase {
        name: "BarPrune"
        when: windowShown
        function test_the_bar_carries_the_plugin_sources() {
            verify(Array.isArray(bar.pluginSources))
            compare(bar.pluginSources.length, 0)
        }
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
