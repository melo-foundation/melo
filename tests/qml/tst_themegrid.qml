import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components/appearance"

// The theme grid: every tile's label, theme and click agree with its row after
// scrolling and reuse; wearing a theme does not reorder the tiles; the columns
// fill the width with equal gaps.
Item {
    id: scene
    width: 900; height: 700
    property var themes: {
        const out = []
        for (let i = 0; i < 96; ++i) out.push({ id: "theme-" + i, name: "Theme " + i })
        return out
    }
    ThemeGrid {
        id: grid
        width: 460
        rows: 3
        themes: scene.themes
        currentId: "theme-0"
        onPickRequested: (id) => { picked = id; grid.currentId = id }
        property string picked: ""
    }
    ThemeShelf { id: shelf; width: grid.width }
    TestCase {
        name: "ThemeGrid"
        when: windowShown

        function cells() {
            const out = []
            const kids = grid.contentItem.children
            for (let i = 0; i < kids.length; ++i)
                if (kids[i].objectName === "themeCell" && kids[i].visible) out.push(kids[i])
            return out
        }
        function agree(tag) {
            const cs = cells()
            verify(cs.length > 0, tag)
            for (const c of cs) {
                const row = scene.themes[c.index]
                compare(c.tile.themeId, row.id, tag + " id at " + c.index)
                compare(c.tile.name, row.name, tag + " name at " + c.index)
            }
        }
        function test_labels_after_scrolling_and_reuse() {
            agree("top")
            for (let k = 0; k < 20; ++k) {
                grid.contentY = Math.min(grid.contentHeight - grid.height, grid.contentY + grid.height * 0.6)
                wait(20)
                agree("scroll " + k)
            }
            grid.contentY = 0
            wait(20)
            agree("back")
        }
        function test_a_click_wears_the_tile_it_names() {
            grid.contentY = grid.cellHeight * 5
            wait(20)
            const c = cells()[2]
            const before = c.index
            c.tile.clicked()
            compare(grid.picked, scene.themes[before].id)
            // the worn theme stays where it was: nothing moved under the pointer
            wait(20)
            agree("after wearing")
            const again = cells().find(x => x.index === before)
            verify(again !== undefined)
            compare(again.tile.themeId, grid.picked)
            verify(again.tile.current)
        }
        function test_columns_fill_the_width() {
            for (const w of [320, 460, 640, 820, 1500]) {
                grid.width = w
                grid.contentY = 0
                // the cells move in the grid's polish, which a real window runs on its own clock
                waitForItemPolished(grid)
                compare(grid.cols, GridUi.colsFor(w, GridUi.growth), "width " + w)
                compare(grid.cellWidth, GridUi.cellWFor(w, GridUi.growth), "width " + w)
                verify(grid.cols * grid.cellWidth <= w)
                verify(w - grid.cols * grid.cellWidth < grid.cols, "width " + w + " leaves " + (w - grid.cols * grid.cellWidth))
                // the last column's tile ends half a gap from the edge
                const last = cells().find(c => c.index === grid.cols - 1)
                verify(last !== undefined, "width " + w)
                compare(last.x + last.tile.x + last.tile.width + grid.gap / 2, w, "width " + w)
            }
            grid.width = 460
        }
        // at one width the shelf's tiles are the grid's, so they share a bake
        function test_shelf_tiles_are_the_grids() {
            for (const w of [0, 30, 320, 460, 640, 1500]) {
                grid.width = w
                wait(10)
                compare(shelf.cols, grid.cols, "width " + w)
                compare(shelf.tileW, Math.max(1, Math.floor(grid.tileW)), "width " + w)
                compare(shelf.tileH, Math.max(1, Math.floor(grid.tileH)), "width " + w)
            }
            grid.width = 460
        }
    }
}
