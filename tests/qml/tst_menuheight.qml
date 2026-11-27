import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// A long list stops at maxRows rows and scrolls, opening at its ticked entry;
// a short one is as tall as its rows. The wheel needs melo's Settings, so it
// is checked in the app.
Item {
    id: root
    width: 400; height: 300

    DropMenu { id: dm }

    function rows(n, ticked) {
        const out = []
        for (let i = 0; i < n; ++i) out.push({ label: "Entry " + i, check: i === ticked, act: () => {} })
        return out
    }

    TestCase {
        name: "MenuHeight"
        when: windowShown
        function cleanup() { dm.close(); delete Theme.ts.menuRowHeight; Theme.tsChanged() }

        readonly property real insets: Theme.inset("menu", "top") + Theme.inset("menu", "bottom")
        function flick() { return findChild(dm.contentItem, "menuFlick") }
        function rowsOf() {
            const out = []
            const walk = (x) => { if (x.objectName === "menuRow") out.push(x); for (const c of x.children) walk(c) }
            walk(dm.contentItem)
            return out
        }
        // the row is wholly inside the view
        function inView(i) {
            const r = rowsOf()[i], f = flick()
            return r.y >= f.contentY - 0.5 && r.y + r.height <= f.contentY + f.height + 0.5
        }

        // the window and its rows at the list's sizes
        function settled() {
            const f = flick()
            return Math.abs(f.height - Math.min(dm.maxH, dm.listH)) < 0.5 && Math.abs(f.contentHeight - dm.listH) < 0.5
                && rowsOf().length === dm.actions.length
        }

        // menuRowHeight sets every entry's height; unset, each menu keeps its own
        function test_the_theme_sets_the_row_height() {
            compare(dm.rowH, 28)
            Theme.ts.menuRowHeight = 32; Theme.tsChanged()
            compare(dm.rowH, 32)
            dm.openAt(root.Window.window, 0, 40, root.rows(5, 2), null)
            compare(dm.height, 5 * 32 + insets)
            tryVerify(() => rowsOf().length === 5, 1000)
            for (const r of rowsOf()) compare(r.height, 32)
            dm.close()
            Theme.ts.menuRowHeight = 10; Theme.tsChanged()
            compare(dm.rowH, 20, "no shorter than 20")
            Theme.ts.menuRowHeight = 60; Theme.tsChanged()
            compare(dm.rowH, 48, "no taller than 48")
        }

        function test_a_short_list_is_as_tall_as_its_rows() {
            dm.openAt(root.Window.window, 0, 40, root.rows(5, 2), null)
            verify(!dm.scrolls)
            compare(dm.height, 5 * dm.rowH + insets)
            tryVerify(() => flick().height >= flick().contentHeight - 0.5 && !flick().interactive, 1000)
            compare(flick().contentY, 0)
            verify(!findChild(dm.contentItem, "menuBar").visible, "no scrollbar")
        }

        function test_a_long_list_stops_at_the_cap() {
            dm.openAt(root.Window.window, 0, 40, root.rows(40, -1), null)
            verify(dm.scrolls)
            compare(dm.height, dm.maxRows * dm.rowH + insets)
            verify(dm.height <= dm.screenH, "within the screen")
            tryVerify(() => flick().interactive, 1000)
            tryVerify(() => findChild(dm.contentItem, "menuBar").visible, 1000, "the scrollbar shows")
            // the rows leave the scrollbar its gutter
            const r = rowsOf()[0]
            verify(r.width <= flick().width - Theme.scrollGutter + 0.5, "row " + r.width + " of " + flick().width)
        }

        // 0: every row while the screen holds them, as QMenu
        function test_no_cap_shows_every_row() {
            dm.maxRows = 0
            dm.openAt(root.Window.window, 0, 40, root.rows(24, -1), null)
            const fits = 24 * dm.rowH + insets <= dm.screenH - Theme.gap(16)
            compare(dm.scrolls, !fits)
            if (fits) compare(dm.height, 24 * dm.rowH + insets)
            verify(dm.height <= dm.screenH, "within the screen")
            dm.close()
            dm.openAt(root.Window.window, 0, 40, root.rows(400, -1), null)
            verify(dm.scrolls, "a list taller than the screen scrolls")
            verify(dm.height <= dm.screenH)
            dm.maxRows = 16
        }

        function test_it_opens_at_the_ticked_entry() {
            dm.openAt(root.Window.window, 0, 40, root.rows(40, 30), null)
            compare(dm.hi, 30)
            tryVerify(() => settled() && inView(30), 1000, "the ticked row is in view")
            // near the middle
            const r = rowsOf()[30], mid = flick().contentY + flick().height / 2
            verify(Math.abs(r.y + r.height / 2 - mid) <= dm.rowH, "row " + r.y + " middle " + mid)
        }

        function test_the_last_entry_opens_at_the_end() {
            dm.openAt(root.Window.window, 0, 40, root.rows(40, 39), null)
            tryVerify(() => settled() && inView(39), 1000)
            compare(flick().contentY, flick().contentHeight - flick().height)
        }

        function test_the_arrows_keep_the_row_in_view() {
            dm.openAt(root.Window.window, 0, 40, root.rows(40, 0), null)
            tryVerify(settled, 1000)
            compare(flick().contentY, 0)
            for (let i = 0; i < 25; ++i) keyClick(Qt.Key_Down)
            compare(dm.hi, 25)
            verify(flick().contentY > 0)
            verify(inView(25), "row 25 at " + flick().contentY)
            for (let i = 0; i < 20; ++i) keyClick(Qt.Key_Up)
            compare(dm.hi, 5)
            verify(inView(5), "row 5 at " + flick().contentY)
            // Up from the top wraps to the end, still in view
            for (let i = 0; i < 6; ++i) keyClick(Qt.Key_Up)
            compare(dm.hi, 39)
            verify(inView(39))
        }

        function test_a_drag_scrolls() {
            dm.openAt(root.Window.window, 0, 40, root.rows(40, 0), null)
            tryVerify(settled, 1000)
            const f = flick()
            mouseDrag(f, f.width / 2, f.height - 10, 0, -f.height / 2)
            tryVerify(() => f.contentY > 0, 1000, "drag moved " + f.contentY)
        }
    }
}
