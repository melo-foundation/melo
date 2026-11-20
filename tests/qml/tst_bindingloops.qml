import QtQuick
import QtTest

// `melo --smoke` fails on a binding loop. Never name Theme statically here: its first
// read has to happen inside a test, where failOnWarning sees it.
Item {
    id: top
    width: 200; height: 120

    TestCase {
        name: "BindingLoops"
        function make(body) {
            return Qt.createQmlObject('import QtQuick; import "../../src/qml"; import "../../src/qml/components"; '
                                      + body, top, Qt.resolvedUrl("tst_bindingloops.qml"))
        }

        function test_1_themeFirstRead() {
            failOnWarning(/Binding loop/)
            const o = make('QtObject { readonly property bool a: Theme.anyAdaptive; readonly property bool b: Theme.anyAnimated }')
            verify(o !== null)
            o.destroy()
        }

        function test_2_framedWindow() {
            failOnWarning(/Binding loop/)
            const t = make('QtObject { function frame(on) { Theme.ts.windowBorder = on; Theme.tsChanged(); return Theme.borderRight } }')
            compare(t.frame(true), 1)
            const w = make('MeloWindow { width: 160; height: 100 }')
            verify(w !== null)
            compare(w.cutTitleR, 1)
            w.destroy()
            t.frame(false)
            t.destroy()
        }
    }
}
