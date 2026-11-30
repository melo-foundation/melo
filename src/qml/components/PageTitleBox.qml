import QtQuick
import ".."

// A top-level page's name under `pageTitle`, in the pageTitle step, with what the page counts
// beside it and its own cells (`ends`, e.g. Play All) at the right; ruled in `border` at
// pageHeaderRule. Under headerGrid it is a row of the window's grid: its rule over it, its
// sides under the frame, its bottom rule the next row's, the end cells from rule to rule.
Item {
    id: box
    property string text
    property string count: ""
    property string countScope: ""
    default property alias ends: endRow.data
    readonly property bool grid: Theme.headerGrid
    readonly property real rule: grid ? Theme.gridRule : Theme.pageHeaderRule
    readonly property real out: grid ? rule : 0
    readonly property real air: Theme.pageHeaderAir
    // one line keeps its font's height whatever its line height says: a `line` below it trims
    // the air above and below the words evenly
    readonly property real lineH: title.lineHeightMode === Text.FixedHeight ? Math.min(title.lineHeight, title.height) : title.height
    // the cells at the right span the box from its top rule through its bottom one
    readonly property real cellH: height + (grid ? rule : 0)
    // the box's air over its title's ink
    readonly property real inkTop: title.y + title.baselineOffset
        - Theme.wordInk(title.font.family, title.font.weight, Theme.fontPx(title.font)).above
    // fit "caps": the box's inside is the capitals' height, no air
    implicitHeight: (grid ? rule : 0) + (title.caps ? title.capH : air + lineH + air)
    height: implicitHeight

    Rectangle {
        objectName: "pageTitleRule"
        visible: box.rule > 0
        x: -box.out
        width: parent.width + 2 * box.out; height: parent.height + (box.grid ? box.rule : 0)
        color: "transparent"; border.width: box.rule; border.color: Theme.roleColour(Theme.scoped("border", box))
    }
    readonly property real letteredLead: Theme.pageTitleGap >= 0 && box.text.length > 0
        ? Math.round(Theme.pageTitleGap * (GridUi.dpr > 0 ? GridUi.dpr : 1)) / (GridUi.dpr > 0 ? GridUi.dpr : 1) : 0
    TitleWords {
        id: title
        objectName: "pageTitle"
        // every page's title: a theme colours them all here
        readonly property string themeScope: "pageTitle"
        x: Theme.textAxis > 0 ? Theme.textAxis - inkLead : Theme.inset("pageHeader", "left") + (box.grid ? box.rule : 0)
        y: caps ? (box.grid ? box.rule : 0) - capTop : (box.grid ? box.rule : 0) + box.air - Math.round((height - box.lineH) / 2)
        // from the axis less a lead the fit cannot move: a sized title's lead follows its fitted size; read
        // from the theme, not the title, whose inkLead a style switch re-evaluates through its fitted size
        readonly property real room: Math.max(0, endRow.x - (Theme.textAxis > 0 ? Theme.textAxis - box.letteredLead : x) - Theme.gap(10) - (countText.visible ? countText.implicitWidth + Theme.gap(10) : 0))
        availW: room
        width: Math.min(wordsW, room)
        elide: Text.ElideRight
        text: box.text
    }
    InkText {
        id: countText
        readonly property string themeScope: box.countScope
        readonly property string themeLabel: "Count"
        // in the grid the count is a cell at the box's end
        visible: box.count.length > 0 && !box.grid
        x: title.x + title.width + Theme.gap(10)
        y: title.y + title.baselineOffset - baselineOffset
        text: box.count
        ink: "textFaint"
        step: Theme.typeOn ? "label@11" : ""
        font { pixelSize: Theme.fs(11, "label"); family: Theme.fontFamily }
    }
    Row {
        id: endRow
        anchors.right: parent.right
        anchors.rightMargin: -box.out
        y: box.grid ? 0 : Math.round((box.height - height) / 2)
        height: box.grid ? box.cellH : implicitHeight
        spacing: box.grid ? -box.rule : Theme.gap(6)
        // the count as a cell of the grid, in the label step, before the page's own cells
        Surface {
            objectName: "pageCount"
            readonly property string themeScope: box.countScope
            readonly property string themeLabel: "Count"
            visible: box.grid && box.count.length > 0
            width: visible ? countCell.implicitWidth + 2 * Theme.ctl(12) + 2 * box.rule : 0
            height: box.cellH
            borderWidth: visible ? box.rule : 0
            borderRole: "border"
            InkText {
                id: countCell
                anchors.centerIn: parent
                text: box.count
                ink: "textDim"
                step: Theme.typeOn ? "label@11" : ""
                font { pixelSize: Theme.fs(11, "label"); family: Theme.fontFamily; weight: Theme.fw(Font.Normal, "label@11") }
            }
        }
    }
}
