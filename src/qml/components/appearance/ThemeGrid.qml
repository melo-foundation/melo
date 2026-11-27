import QtQuick
import QtQuick.Window
import ".."
import "../.."

// The themes as melo in each, in the order the list has them (the worn one
// stays where it is, marked): columns and cells by the music grids' rule
// (GridUi). Arrows wear the theme they land on after 200 ms, Esc goes back to
// the one worn before, Enter keeps it.
GridView {
    id: grid
    objectName: "themeGrid"
    property var themes: []           // [{id, name}]
    property string currentId: ""
    property bool dirty: false
    property real gap: 10
    // px: the tiles are ruled cells that share their rules (no gap); 0 the plain tiles
    property real ruled: 0
    // pins on the tiles (ThemeTile.pinnable)
    property bool pinnable: false
    property var pins: []
    signal pinToggled(string id)
    // a tile's menu: below `at`, or at (x, y) in `at` when a right-click asked
    signal menuRequested(string id, Item at, var point)
    property int rows: 3              // how many rows show before it scrolls
    // what a tile's click and the arrows ask for; the caller decides how to wear it
    signal pickRequested(string id)
    signal browse(string id)          // an arrow landed: wear it now, no questions
    // the gap is inside the cell: half on each side of the tile
    readonly property int cols: GridUi.colsFor(width, GridUi.growth)
    cellWidth: GridUi.cellWFor(width, GridUi.growth)
    readonly property int slack: GridUi.slackOf(width, cols, cellWidth)
    // ruled: a tile's picture inside its rules, the cell one rule short of the tile so neighbours share it
    readonly property real tileW: Math.max(1, cellWidth - (ruled > 0 ? ruled : gap))
    readonly property real tileH: Math.round(tileW * 150 / 240)
    cellHeight: ruled > 0 ? tileH + Theme.sp(22) + 2 * ruled : tileH + Theme.sp(22) + gap
    // room above the first row for a tile's outline (ThemeTile.ring), inside the clip
    readonly property int ring: ruled > 0 ? 0 : 2
    topMargin: ring
    height: Math.min(cellHeight * rows - gap, Math.ceil(count / cols) * cellHeight) + ring
    clip: true
    // a wheel over the grid scrolls it before the page around it (WheelScroll)
    readonly property bool takesWheel: true
    WheelScroll { parent: grid; target: grid }
    reuseItems: true
    boundsBehavior: Flickable.StopAtBounds
    keyNavigationEnabled: true
    model: grid.themes
    readonly property real dpr: grid.Window.window ? grid.Window.window.devicePixelRatio : 1
    // the tile size the images are scaled to; moves only once the size settles
    property int bakeW: 0
    property int bakeH: 0
    function settled() {
        if (grid.tileW >= 40) { grid.bakeW = Math.floor(grid.tileW); grid.bakeH = Math.floor(grid.tileH) }
    }
    // the width settles over a few layouts; only the last size is drawn
    Timer { id: settle; interval: 300; onTriggered: grid.settled() }
    onTileWChanged: settle.restart()
    property string wornBefore: ""
    property bool browsing: false
    delegate: Item {
        id: cellD
        objectName: "themeCell"
        required property var modelData
        required property int index
        readonly property alias tile: tileD
        width: grid.cellWidth
        height: grid.cellHeight
        GridView.onReused: cellD.opacity = 1
    ThemeTile {
        id: tileD
        x: (grid.ruled > 0 ? 0 : grid.gap / 2) + GridUi.slackX(cellD.index % grid.cols, grid.slack)
        ruled: grid.ruled
        // ruled: the column's share of the slack widens the tile, so it still ends on the next one's rule
        readonly property real slackW: GridUi.slackX(cellD.index % grid.cols + 1, grid.slack) - GridUi.slackX(cellD.index % grid.cols, grid.slack)
        readonly property var modelData: cellD.modelData
        readonly property int index: cellD.index
        themeId: modelData.id
        name: modelData.name
        current: modelData.id === grid.currentId
        selected: grid.currentIndex === index && grid.activeFocus
        tileW: grid.ruled > 0 ? grid.tileW + slackW : Math.floor(grid.tileW)
        tileH: Math.floor(grid.tileH)
        dpr: grid.dpr
        bakeW: grid.bakeW > 0 ? grid.bakeW : tileW
        bakeH: grid.bakeH > 0 ? grid.bakeH : tileH
        pinnable: grid.pinnable
        pinned: grid.pins.indexOf(String(modelData.id)) >= 0
        onPinClicked: grid.pinToggled(String(modelData.id))
        onMenuClicked: (at) => grid.menuRequested(String(modelData.id), at, null)
        onMenuAt: (x, y) => grid.menuRequested(String(modelData.id), tileD, Qt.point(x, y))
        // the id first: moving currentIndex scrolls the view, which can hand this
        // delegate to another row before the next line runs
        onClicked: { const id = String(modelData.id); const at = index; grid.pickRequested(id); grid.currentIndex = at; grid.forceActiveFocus() }
    }
    }
    onCurrentIndexChanged: if (activeFocus && browsing) browseTimer.restart()
    // the arrows, and Esc while browsing, are the grid's: not the player's seek or the window's close
    Keys.onShortcutOverride: (e) => e.accepted = e.key === Qt.Key_Left || e.key === Qt.Key_Right || e.key === Qt.Key_Up
                                                 || e.key === Qt.Key_Down || (e.key === Qt.Key_Escape && grid.browsing)
    Keys.onPressed: (e) => {
        if (e.key === Qt.Key_Left || e.key === Qt.Key_Right || e.key === Qt.Key_Up || e.key === Qt.Key_Down) {
            if (!grid.browsing) { grid.wornBefore = grid.currentId; grid.browsing = true }
        } else if (e.key === Qt.Key_Escape && grid.browsing) {
            browseTimer.stop(); grid.browsing = false
            if (grid.currentId !== grid.wornBefore) grid.browse(grid.wornBefore)
            e.accepted = true
        } else if ((e.key === Qt.Key_Return || e.key === Qt.Key_Enter) && grid.browsing) {
            browseTimer.stop(); grid.browsing = false
            const t = grid.themes[grid.currentIndex]
            if (t && t.id !== grid.currentId) grid.pickRequested(t.id)
            e.accepted = true
        }
    }
    Timer {
        id: browseTimer
        interval: 200
        // a theme with edits is not browsed away from: the pick asks
        onTriggered: {
            const t = grid.themes[grid.currentIndex]
            if (t && t.id !== grid.currentId && !grid.dirty) grid.browse(t.id)
        }
    }
}
