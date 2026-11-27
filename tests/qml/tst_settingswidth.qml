// ctest: melo stubs
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// The Settings window's least width depends on nothing that follows the window's width: held at its
// least width on a ruled theme (the last tab run on to the frame), it stays put; the last tab ends at the frame.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -import tests/qml/stubs -input tests/qml/tst_settingswidth.qml
Item {
    width: 200; height: 100
    TestCase {
        name: "SettingsWidth"; when: windowShown
        property var win: null
        function initTestCase() {
            Theme.held = true
            const c = Qt.createComponent("../../src/qml/components/SettingsWindow.qml")
            verify(c.status === Component.Ready, c.errorString())
            win = c.createObject(null, { width: 900, height: 700 })
            win.visible = true
        }
        function cleanupTestCase() {
            win.destroy()
            for (const k of ["headerGrid", "scrollbars", "edgeColumns", "windowButtons"]) delete Theme.ts[k]
            Theme.tsChanged(); Theme.held = false
        }
        function test_least_width_holds_data() {
            return [{ tag: "edge columns", s: { headerGrid: true, scrollbars: "block", edgeColumns: [33, 33, 33] } },
                    { tag: "framed keys", s: { headerGrid: true, scrollbars: "block", windowButtons: "button" } }]
        }
        function test_least_width_holds(d) {
            for (const k in d.s) Theme.ts[k] = d.s[k]
            Theme.tsChanged(); wait(100)
            const seen = []
            for (let i = 0; i < 20; ++i) {
                win.width = win.minimumWidth
                wait(40)
                seen.push(win.minimumWidth)
            }
            compare(new Set(seen.slice(5)).size, 1, "least width over 15 layouts: " + seen.join(" "))
        }
        // the last tab takes a box's worth of leftover (less than its own width) up to the frame; a longer
        // remainder stays the row's empty band
        function test_last_tab_reaches_the_frame() {
            Theme.ts.headerGrid = true; Theme.ts.scrollbars = "block"; Theme.ts.edgeColumns = [33, 33, 33]
            Theme.tsChanged(); wait(100)
            for (const w of [win.minimumWidth, win.minimumWidth + 60, win.minimumWidth + 400]) {
                win.width = w; wait(120)
                let last = null, bar = null
                const walk = (it) => { if (it.key === "plugins" && it.fillStretch !== undefined) last = it; if (it.themeScope === "settings.tabs") bar = it; for (const c of it.children) walk(c) }
                walk(win.contentItem)
                verify(last && bar)
                const own = last.mapToItem(bar, last.implicitWidth, 0).x
                const left = bar.width + Theme.gridRule - own
                const right = last.mapToItem(bar, last.width, 0).x
                if (left < last.implicitWidth) compare(Math.round(right), Math.round(bar.width + Theme.gridRule), "a box's worth at " + w)
                else compare(last.fillStretch, 0, "a band at " + w)
            }
        }
    }
}
