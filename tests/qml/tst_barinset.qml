import QtQuick
import QtTest
import "../../src/qml"

// The player bar's controls sit as far from the window's sides in the mini player
// as in the full window at the same width, whatever the corner radius: a switch
// moves nothing sideways.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -import tests/qml/stubs -input tests/qml/tst_barinset.qml
// ctest: melo stubs
Item {
    width: 200; height: 100

    TestCase {
        name: "BarInset"
        when: windowShown

        property var main: null
        property var saved: ({})
        function initTestCase() {
            saved = Object.assign({}, Theme.ts)
            const c = Qt.createComponent("../../src/qml/Main.qml")
            verify(c.status === Component.Ready, c.errorString())
            main = c.createObject(null)
            verify(main !== null)
        }
        function cleanupTestCase() {
            for (const k in Theme.ts) if (saved[k] === undefined) delete Theme.ts[k]
            Object.assign(Theme.ts, saved)
            Theme.tsChanged()
            if (main) main.destroy()
        }
        function find(it, name) {
            if (!it) return null
            if (it.objectName === name) return it
            for (const c of it.children) { const f = find(c, name); if (f) return f }
            return null
        }
        function barNamed(name) {
            for (const o of [main].concat(main.data)) {
                if (!o || o.contentItem === undefined) continue
                const b = find(o.contentItem, name)
                if (b) return { bar: b, win: o }
            }
            return null
        }
        function test_the_bar_keeps_its_insets_across_a_switch_data() {
            return [{ tag: "square", r: 0 }, { tag: "4", r: 4 }, { tag: "8", r: 8 }, { tag: "16", r: 16 }]
        }
        function typeOf(o) { return String(o).split("(")[0].split("_QML")[0] }
        function shapes(it, out) {
            if (!it) return out
            if (typeOf(it) === "WindowShape") out.push(it)
            for (const c of it.children) shapes(c, out)
            return out
        }
        // the window's shape cuts each end of the bar by its bottom corners: the same
        // corners on both windows, or the controls move sideways on a switch
        function test_the_bar_keeps_its_insets_across_a_switch(d) {
            Theme.ts.windowRadius = d.r
            if (d.b !== undefined) Theme.ts.windowRadiusBottom = d.b
            else delete Theme.ts.windowRadiusBottom
            Theme.tsChanged()
            const full = barNamed("playerBar"), mini = barNamed("miniBar")
            verify(full !== null && mini !== null)
            const sm = shapes(main.contentItem, []), sn = shapes(mini.win.contentItem, [])
            verify(sm.length > 0 && sn.length > 0, "no window shapes")
            const bottom = (s) => s.spec && s.spec.corners ? s.spec.corners[2].size + "/" + s.spec.corners[3].size : "square"
            compare(bottom(sn[0]), bottom(sm[0]))
            compare(mini.bar.edgeRadius, full.bar.edgeRadius)
        }
    }
}
