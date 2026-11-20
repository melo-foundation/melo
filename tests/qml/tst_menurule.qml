import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// A group's hairline sits in a gap between rows: the row after it draws its
// highlight at a plain row's size, below the hairline, and the gap hovers nothing.
Item {
    id: root
    width: 400; height: 300

    DropMenu { id: dm; held: true }
    ContextMenu { id: cm }

    readonly property var rows: [
        { label: "Copy link", act: () => {} },
        { label: "Add to Library", act: () => {} },
        { label: "Go to channel", act: () => {}, rule: true },
        { label: "Subscribe", act: () => {} },
    ]

    TestCase {
        name: "MenuRule"
        when: windowShown

        function cleanup() { cm.close(); dm.close() }

        function rowsOf(col) {
            const out = []
            for (let i = 0; i < col.children.length; ++i)
                if (col.children[i].width > 0 && col.children[i].height > 0) out.push(col.children[i])
            return out
        }
        // the row itself or a descendant
        function find(item, pred) {
            if (pred(item)) return item
            for (let i = 0; i < item.children.length; ++i) {
                const r = find(item.children[i], pred)
                if (r) return r
            }
            return null
        }
        function hovered(item) { return find(item, o => o.role === "hover") }
        function ruleOf(item) {
            return find(item, o => o.visible && o.height === 1 && o.color !== undefined
                                   && Qt.colorEqual(o.color, Theme.menuRule))
        }
        function topIn(o, col) { return o.mapToItem(col, 0, 0).y }

        function checkFrames(col) {
            const rs = rowsOf(col)
            compare(rs.length, root.rows.length)
            const rowH = Theme.sp(28)
            // a plain row
            mouseMove(rs[1], rs[1].width / 2, rs[1].height / 2)
            const plain = hovered(rs[1])
            verify(plain, "a plain row hovers")
            compare(plain.height, rowH)
            // the row after the hairline
            const after = rs[2]
            mouseMove(after, after.width / 2, after.height - rowH / 2)
            const hl = hovered(after)
            verify(hl, "the row after the hairline hovers")
            compare(hl.height, plain.height, "its highlight is a plain row's height")
            const rule = ruleOf(after)
            verify(rule, "the hairline is drawn")
            verify(topIn(hl, col) >= topIn(rule, col) + 1, "the highlight clears the hairline: "
                   + topIn(hl, col) + " vs " + topIn(rule, col))
            // the hairline is centred in its gap
            const gapTop = topIn(rs[1], col) + rs[1].height
            const gapH = topIn(hl, col) - gapTop
            verify(gapH > 1, "there is a gap")
            verify(Math.abs((topIn(rule, col) - gapTop) - (gapH - 1) / 2) <= 0.5, "the hairline is centred")
            return rs
        }

        function test_context_menu_highlight_excludes_the_hairline() {
            cm.open(10, 10, root.rows)
            const col = findChild(cm, "menuColumn")
            tryVerify(() => rowsOf(col).length === root.rows.length, 1000, "the rows are laid out")
            const rs = checkFrames(col)
            // into the gap from a plain row: nothing hovers
            mouseMove(rs[1], rs[1].width / 2, rs[1].height / 2)
            mouseMove(rs[2], rs[2].width / 2, 1)
            for (const r of rs) verify(!hovered(r), "the gap hovers nothing")
        }

        function test_drop_menu_highlight_excludes_the_hairline() {
            dm.openAt(root.Window.window, 10, 10, root.rows)
            verify(dm.visible)
            dm.contentItem.width = dm.width
            wait(50)
            const col = find(dm.contentItem, o => o.objectName === "" && o.children.length === root.rows.length + 1
                                                  && o.children[0].hasOwnProperty("modelData"))
            verify(col, "found the column")
            const rs = checkFrames(col)
            mouseMove(rs[1], rs[1].width / 2, rs[1].height / 2)
            compare(dm.hi, 1)
            mouseMove(rs[2], rs[2].width / 2, 1)
            compare(dm.hi, 1, "the gap does not take the highlight")
        }
    }
}
