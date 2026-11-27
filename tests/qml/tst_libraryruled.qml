import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/views"

// headerGrid: Library's playlist cards lie exactly in their grid cells, sharing their rules, and the
// section's outer rule encloses exactly the cards, a short last row included.
Item {
    id: root
    width: 1100; height: 900
    LibraryView { id: lib; anchors.fill: parent; layout: "grid" }
    TestCase {
        name: "LibraryRuled"
        when: windowShown
        function initTestCase() {
            Theme.held = true
            Object.assign(Theme.ts, { headerGrid: true, pageTitle: true, pageHeaderRule: 3, edgeMerge: true, cardGap: 0 })
            Theme.tsChanged(); wait(30)
        }
        function cleanupTestCase() {
            for (const k of ["headerGrid", "pageTitle", "pageHeaderRule", "edgeMerge", "cardGap"]) delete Theme.ts[k]
            Theme.tsChanged(); Theme.held = false
        }
        function all(it, test, out) {
            out = out || []
            if (test(it)) out.push(it)
            for (const c of it.children) all(c, test, out)
            return out
        }
        function cards() { for (const d of lib.data) if (d.objectName === "playlistCards") return d; return null }
        function test_cards_lie_in_their_cells_data() {
            return [{ tag: "five", n: 5, w: 1100 }, { tag: "six narrow", n: 6, w: 700 }, { tag: "one", n: 1, w: 900 }]
        }
        function test_cards_lie_in_their_cells(data) {
            root.width = data.w
            const m = cards()
            verify(m !== null, "the playlist cards' model")
            m.clear()
            for (let i = 0; i < data.n; ++i)
                m.append({ title: "List " + i, meta: (i + 1) + " tracks", thumbnail: "", playlistId: "PL" + i, account: false })
            wait(200)
            const grids = all(lib, it => it.cardWidth !== undefined && it.cols !== undefined && it.visible && it.height > 0)
            verify(grids.length >= 1, "the section's card grid")
            const g = grids[0]
            const view = g.children.find(c => c.cellWidth !== undefined)
            const frame = g.children.find(c => c.border !== undefined && c.border.width === Theme.gridRule && c.visible)
            verify(frame !== undefined, "the section's outer rule")
            const stride = g.cardWidth + g.spacing, rowStride = g.cardHeight + g.spacing
            compare(g.spacing, -Theme.gridRule, "cards share one rule")
            let right = 0, bottom = 0
            for (let i = 0; i < data.n; ++i) {
                const c = view.itemAtIndex(i)
                verify(c !== null, "card " + i)
                const p = c.mapToItem(g, 0, 0)
                const col = i % g.cols, row = Math.floor(i / g.cols)
                fuzzyCompare(p.x, col * stride, 0.01, "card " + i + " x")
                fuzzyCompare(p.y, row * rowStride, 0.01, "card " + i + " y")
                fuzzyCompare(c.width, g.cardWidth, 0.01, "card " + i + " width")
                fuzzyCompare(c.height, g.cardHeight, 0.01, "card " + i + " height")
                right = Math.max(right, p.x + c.width); bottom = Math.max(bottom, p.y + c.height)
            }
            // the frame runs round every column and every row: a short last row ends on it
            compare(frame.x, 0); compare(frame.y, 0)
            fuzzyCompare(frame.width, Math.min(data.n, g.cols) === g.cols ? g.cols * stride - g.spacing : frame.width, 0.01)
            fuzzyCompare(frame.width, g.cols * stride - g.spacing, 0.01, "the frame spans every column")
            fuzzyCompare(frame.height, bottom, 0.01, "the frame ends on the last row")
            if (data.n >= g.cols) fuzzyCompare(right, frame.width, 0.01, "a full row ends on the frame")
        }
    }
}
