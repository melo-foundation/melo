import QtQuick
import QtQuick.Window
import ".."
import "../.."
import "themeprefs.js" as Prefs

// One row of themes across the page: the worn one, then the favourites, then
// the recently worn, as many as fit, then built-ins (Prefs.fill) to the end of
// the row. Cells are the All themes grid's (GridUi, the gap inside the cell),
// so at the same width the two share their bakes.
Item {
    id: shelf
    objectName: "themeShelf"
    property string currentId: ""
    property real gap: 10
    readonly property int cols: GridUi.colsFor(width, GridUi.growth)
    readonly property real cellW: GridUi.cellWFor(width, GridUi.growth)
    readonly property int slack: GridUi.slackOf(width, cols, cellW)
    readonly property real tileW: Math.max(1, Math.floor(cellW - gap))
    // as ThemeGrid rounds it, or the two keys differ by a pixel
    readonly property real tileH: Math.max(1, Math.floor(Math.round((cellW - gap) * 150 / 240)))
    // settings changes and theme list changes move it
    property int prefsGen: 0
    Connections {
        target: typeof Settings !== "undefined" ? Settings : null
        function onChanged() { shelf.prefsGen++ }
    }
    // themes' looks, each read when first needed and kept until the themes
    // change, so an edit to the worn theme does not reshuffle the row
    // (a box, so the cache is written without moving a binding)
    readonly property var kindBox: ({ kinds: ({}) })
    Connections {
        target: typeof ThemeBackend !== "undefined" ? ThemeBackend : null
        function onThemesChanged() { shelf.kindBox.kinds = ({}) }
    }
    function kindsFor(themes) {
        const k = shelf.kindBox.kinds
        for (const t of themes) if (!k[t.id]) k[t.id] = Prefs.kindOf(ThemeBackend.themeLook(t.id))
        return k
    }
    // short of a row, built-ins top it up; the same themes keep their places
    readonly property var shown: {
        const dep = shelf.prefsGen
        // plain copies: the list's entries re-read the live list, so steady() saw a rename as no change
        const all = typeof ThemeBackend !== "undefined"
                  ? ThemeBackend.themes.map(t => ({ id: t.id, name: t.name, builtIn: t.builtIn })) : []
        const base = Prefs.shelf(all, shelf.currentId, typeof Settings !== "undefined" ? Settings : null).slice(0, shelf.cols)
        const kinds = base.length >= shelf.cols ? ({}) : shelf.kindsFor(all.filter(t => t.builtIn).concat(base))
        const row = base.length >= shelf.cols ? base
            : base.concat(Prefs.fill(all, base.map(t => String(t.id)), kinds, shelf.cols - base.length))
        const out = Prefs.steady(shelf.rowBox.row, row)
        shelf.rowBox.row = out
        return out
    }
    // the row last shown (a box, so writing it moves no binding)
    readonly property var rowBox: ({ row: [] })
    signal pickRequested(string id)
    // a tile's menu at (point) in `at`
    signal menuRequested(string id, Item at, var point)
    height: tileH + Theme.sp(22)

    Repeater {
        model: shelf.shown
        ThemeTile {
            id: shelfTile
            required property var modelData
            required property int index
            x: index * shelf.cellW + shelf.gap / 2 + GridUi.slackX(index, shelf.slack)
            themeId: String(modelData.id)
            name: String(modelData.name)
            current: themeId === shelf.currentId
            tileW: shelf.tileW
            tileH: shelf.tileH
            dpr: shelf.dpr
            bakeW: shelf.bakeW > 0 ? shelf.bakeW : tileW
            bakeH: shelf.bakeH > 0 ? shelf.bakeH : tileH
            onClicked: shelf.pickRequested(themeId)
            onMenuAt: (x, y) => shelf.menuRequested(themeId, shelfTile, Qt.point(x, y))
        }
    }
    readonly property real dpr: shelf.Window.window ? shelf.Window.window.devicePixelRatio : 1
    // the tile size the images are scaled to; moves only once the size settles
    property int bakeW: 0
    property int bakeH: 0
    // the width settles over a few layouts; only the last size is drawn
    Timer { id: settle; interval: 300; onTriggered: if (shelf.tileW >= 40) { shelf.bakeW = shelf.tileW; shelf.bakeH = shelf.tileH } }
    onTileWChanged: settle.restart()
}
