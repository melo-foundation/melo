// ctest: file reads
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// A menu is as wide as its longest label needs, theme insets included: no label elides, on every
// built-in theme as it ships (monospace faces, capitals, the hover marker's column).
Item {
    id: root
    width: 600; height: 400

    DropMenu { id: drop }
    ContextMenu { id: cm }

    readonly property var labels: [
        { label: "Rename…", act: () => {} },
        { label: "Places…", act: () => {} },
        { label: "Assign by picking…", act: () => {} },
        { label: "Delete", act: () => {}, rule: true },
    ]

    TestCase {
        name: "MenuFit"
        when: windowShown

        function initTestCase() { Theme.held = true }
        function cleanup() {
            delete Theme.ts.insets
            delete Theme.ts.menuRowHeight
            delete Theme.ts.typeRamp
            Theme.tsChanged()
            cm.close()
        }
        function cleanupTestCase() { Theme.held = false }

        function labelsIn(item) {
            const out = []
            const walk = (o) => {
                for (let i = 0; i < o.children.length; i++) {
                    const c = o.children[i]
                    if (c.hasOwnProperty("truncated") && c.text && c.visible) out.push(c)
                    walk(c)
                }
            }
            walk(item)
            return out
        }

        function noneCut(item, what) {
            const ts = labelsIn(item)
            verify(ts.length >= root.labels.length, what + ": found its labels")
            for (const t of ts) verify(!t.truncated, what + ": '" + t.text + "' is cut off")
        }

        function test_drop_with_wide_insets() {
            Theme.ts.insets = { menu: { left: 22, right: 22 } }
            Theme.tsChanged()
            drop.actions = root.labels
            drop.width = drop.fitWidth(root.labels)
            // a hidden window does not size its content; a shown one fills it to its width
            drop.contentItem.width = drop.width
            wait(50)
            noneCut(drop.contentItem, "drop menu")
        }

        // taller entries: every label still fits and the menu is as tall as its rows
        function test_context_with_tall_rows() {
            Theme.ts.menuRowHeight = 32
            Theme.tsChanged()
            cm.open(10, 10, root.labels)
            wait(50)
            compare(cm.rowH, 32)
            compare(cm.listH, 4 * 32 + Theme.gap(5))
            const col = findChild(cm, "menuColumn")
            noneCut(col, "context menu")
            const rows = []
            const walk = (o) => { for (const c of o.children) { if (c.objectName === "menuRowFrame") rows.push(c); walk(c) } }
            walk(col)
            verify(rows.length >= 4, "found its entries")
            for (const r of rows) compare(r.height, 32)
        }

        // entries in a large, heavy label step, and a keys column in the plain type: nothing is cut
        function test_context_in_a_label_step() {
            Theme.ts.typeRamp = { label: { size: 18, weight: 800 } }
            Theme.tsChanged()
            const withKeys = root.labels.concat([{ label: "Remove from Library", keys: "Ctrl+Shift+Delete", act: () => {} }])
            cm.open(10, 10, withKeys)
            wait(50)
            noneCut(findChild(cm, "menuColumn"), "context menu in a label step")
        }

        function test_context_with_wide_insets() {
            Theme.ts.insets = { menu: { left: 22, right: 22 } }
            Theme.tsChanged()
            cm.open(10, 10, root.labels)
            wait(50)
            const col = findChild(cm, "menuColumn")
            verify(col, "the context menu has its column")
            noneCut(col, "context menu")
        }
    

        // every built-in theme as it ships: a context menu's and a dropdown's entries are whole
        function test_shipped_themes_data() {
            return ["modern", "gel", "hifi", "raw", "swiss", "brutalissimo", "concrete-raw", "signal"].map((t) => ({ tag: t, id: t }))
        }
        function test_shipped_themes(data) {
            const r = new XMLHttpRequest()
            r.open("GET", Qt.resolvedUrl("../../src/qml/themes/" + data.id + "/theme.json"), false)
            r.send()
            // themes that do not ship are absent from a shipped tree
            if (!r.responseText && ["raw", "signal", "concrete-raw", "swiss"].indexOf(data.id) >= 0) skip(data.id + " is not in this tree")
            const settings = JSON.parse(r.responseText).settings, saved = {}
            for (const k in settings) { saved[k] = Theme.ts[k]; Theme.ts[k] = settings[k] }
            Theme.tsChanged(); wait(50)
            const entries = root.labels.concat([{ label: "Add to Playlist & Download", sub: true, act: () => {} },
                                                { label: "Remove from Library", act: () => {} },
                                                { label: "Copy link", keys: "Ctrl+Shift+C", act: () => {} },
                                                { label: "The one in force", check: true, act: () => {} }])
            cm.open(10, 10, entries, undefined, undefined, true)
            wait(50)
            noneCut(findChild(cm, "menuColumn"), data.id + " context menu")
            cm.close()
            drop.actions = entries
            drop.width = drop.fitWidth(entries)
            drop.contentItem.width = drop.width
            wait(50)
            noneCut(drop.contentItem, data.id + " dropdown")
            for (const k in saved) { if (saved[k] === undefined) delete Theme.ts[k]; else Theme.ts[k] = saved[k] }
            Theme.tsChanged(); wait(20)
        }
    }
}
