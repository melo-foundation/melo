import QtQuick
import QtQuick.Window
import ".."
import "../.."
import "themeprefs.js" as Prefs

Item {
    id: shelf
    objectName: "themeShelf"
    property string currentId: ""
    property real gap: 10
    readonly property int cols: GridUi.colsFor(width, GridUi.growth)
    readonly property real cellW: GridUi.cellWFor(width, GridUi.growth)
    readonly property int slack: GridUi.slackOf(width, cols, cellW)
    readonly property real tileW: Math.max(1, Math.floor(cellW - gap))
    readonly property real tileH: Math.max(1, Math.floor(Math.round((cellW - gap) * 150 / 240)))
    property int prefsGen: 0
    Connections {
        target: typeof Settings !== "undefined" ? Settings : null
        function onChanged() { shelf.prefsGen++ }
    }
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
    readonly property var shown: {
        const dep = shelf.prefsGen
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
    readonly property var rowBox: ({ row: [] })
    signal pickRequested(string id)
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
    property int bakeW: 0
    property int bakeH: 0
    Timer { id: settle; interval: 300; onTriggered: if (shelf.tileW >= 40) { shelf.bakeW = shelf.tileW; shelf.bakeH = shelf.tileH } }
    onTileWChanged: settle.restart()
}
