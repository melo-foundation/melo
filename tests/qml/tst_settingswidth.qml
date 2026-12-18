// ctest: melo stubs
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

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
            for (const k of ["headerGrid", "scrollbars", "edgeColumns", "windowButtons", "fontScale"]) delete Theme.ts[k]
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
        function test_tree_fits_at_large_font_scales_data() {
            return [{ tag: "plain 1", s: {}, scale: 1 }, { tag: "plain 1.5", s: {}, scale: 1.5 }, { tag: "plain 2", s: {}, scale: 2 },
                    { tag: "ruled 2", s: { headerGrid: true, scrollbars: "block", edgeColumns: [33, 33, 33] }, scale: 2 }]
        }
        function test_tree_fits_at_large_font_scales(d) {
            for (const k of ["headerGrid", "scrollbars", "edgeColumns", "windowButtons"]) delete Theme.ts[k]
            for (const k in d.s) Theme.ts[k] = d.s[k]
            Theme.tsChanged(); wait(100)
            const plain = win.navWidth
            Theme.ts.fontScale = d.scale
            Theme.tsChanged(); wait(100)
            if (d.scale > 1) verify(win.navWidth > plain, "the tree follows the type: " + plain + " to " + win.navWidth)
            win.width = win.autoWidth; wait(120)
            verify(!win.narrow, "the tree shows at the width the window opens at")
            for (const s of ["general", "sources", "audio", "personalization", "appearance", "shortcuts"]) {
                win.tab = s; wait(50)
                const entries = []
                const walk = (it) => { if (String(it.objectName).indexOf("nav:") === 0 && it.visible) entries.push(it); for (const c of it.children) walk(c) }
                walk(win.contentItem)
                verify(entries.length >= 7, s)
                for (const e of entries) {
                    let words = null
                    const find = (it) => { if (it.text === e.modelData.label && it.truncated !== undefined) words = it; for (const c of it.children) if (!words) find(c) }
                    find(e)
                    verify(words && !words.truncated, e.modelData.label + " not cut at " + d.tag)
                }
            }
            win.width = Math.floor(win.navWidth + Theme.sp(400)) - 1; wait(120)
            verify(win.narrow)
            let menu = null, tree = null
            const walk2 = (it) => { if (it.objectName === "settingsTreeMenu") menu = it; if (it.objectName === "settingsTree") tree = it; for (const c of it.children) walk2(c) }
            walk2(win.contentItem)
            verify(menu.visible && !tree.visible)
            win.tab = "general"
            delete Theme.ts.fontScale; Theme.tsChanged(); wait(50)
        }
        function test_edges_resize_and_the_size_is_kept() {
            const edges = []
            for (const c of win.contentItem.children)
                if (c.cursorShape === Qt.SizeHorCursor || c.cursorShape === Qt.SizeVerCursor
                    || c.cursorShape === Qt.SizeFDiagCursor || c.cursorShape === Qt.SizeBDiagCursor) edges.push(c)
            compare(edges.length, 8)
            const g = Function("return this")()
            const ui = {}
            g.Settings = { uiGet: (k, d) => ui[k] !== undefined ? ui[k] : d, uiSet: (k, v) => { ui[k] = v } }
            const c = Qt.createComponent("../../src/qml/components/SettingsWindow.qml")
            const w = c.createObject(null)
            try {
                w.visible = true
                tryVerify(() => w.width === w.autoWidth, 1000, w.width + " " + w.autoWidth)
                const chosen = Math.round(w.autoWidth + 60)
                w.sizeChosen = true
                w.width = chosen; w.height = 450
                tryVerify(() => { const s = ui.settingsSize; return s && s.w === chosen && s.h === 450 }, 2000)
                w.destroy()
                const w2 = c.createObject(null)
                compare(w2.width, chosen)
                compare(w2.height, 450)
                const auto1 = w2.autoWidth
                Theme.ts.fontScale = 1.5; Theme.tsChanged(); wait(100)
                verify(w2.autoWidth !== auto1)
                compare(w2.width, chosen)
                delete Theme.ts.fontScale; Theme.tsChanged(); wait(50)
                w2.destroy()
                ui.settingsSize = { w: 50, h: 50 }
                const w3 = c.createObject(null)
                compare(w3.width, w3.minimumWidth)
                compare(w3.height, w3.minimumHeight)
                w3.destroy()
            } finally { delete g.Settings }
        }
        function entry(name) {
            let hit = null
            const walk = (it) => { if (it.objectName === name && it.visible) hit = it; for (const c of it.children) if (!hit) walk(c) }
            walk(win.contentItem)
            return hit
        }
        function wordsOf(e) {
            let hit = null
            const walk = (it) => { if (it.text === e.modelData.label && it.truncated !== undefined) hit = it; for (const c of it.children) if (!hit) walk(c) }
            walk(e)
            return hit
        }
        function test_group_entries_follow_the_tree_child_insets() {
            win.width = win.autoWidth; win.tab = "general"; win.group = ""; wait(120)
            const sec = entry("nav:general"), kid = entry("nav:general:Downloads")
            verify(sec && kid)
            const at = (it, x) => it.mapToItem(win.contentItem, x, 0).x
            compare(at(kid, 0), at(sec, 0))
            compare(at(kid, kid.width), at(sec, sec.width))
            compare(kid.height, sec.height)
            fuzzyCompare(at(wordsOf(kid), 0), at(wordsOf(sec), 0), 0.5)
            const tree = entry("settingsTree")
            fuzzyCompare(at(sec, 0) - at(tree, 0), at(tree, tree.width) - win.navEdge - at(sec, sec.width), 0.5)
            Theme.ts.insets = { settingsTreeChild: { left: 20, top: 3, right: 4, bottom: 3 }, settingsTreeChildText: { left: 6 } }
            Theme.tsChanged(); wait(120)
            fuzzyCompare(at(kid, 0) - at(sec, 0), 20 * Theme.uiScale, 0.5)
            fuzzyCompare(at(sec, sec.width) - at(kid, kid.width), 4 * Theme.uiScale, 0.5)
            fuzzyCompare(kid.height, sec.height - 6 * Theme.uiScale, 0.5)
            fuzzyCompare(at(wordsOf(kid), 0) - at(wordsOf(sec), 0), 6 * Theme.uiScale, 0.5)
            delete Theme.ts.insets; Theme.tsChanged(); wait(50)
        }
    }
}