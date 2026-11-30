pragma ComponentBehavior: Bound
import QtQuick
import ".."

// A window's heading in its title bar: the plain words, or under `windowHeading.fit` "caps" the
// words' capitals filling the bar from its top edge to its bottom (TitleWords), straight on the bar
// with no rule of its own. The caller fills the bar with it and gives the words' left edge and their room.
// A window's own (not the main one's) draws the grid's two rules under its bar (Theme.windowTitleH):
// the band's light rule, then the black one, the heading above them.
Item {
    id: hw
    // its rule over the bar's keys, which reach the bar's foot
    z: 1
    property string text
    property real leftMargin: 0
    // the plain words' offset from the bar's middle
    property real centreOffset: 0
    // px the words may take
    property real room: 1e9
    property string scopeName: ""
    property string label: "Window heading"
    readonly property bool fitted: Theme.windowHeadingCaps
    // a window of its own: the rules under its bar, as the main window's title and search row draw them
    property bool ruleBelow: false
    readonly property real rule: ruleBelow && Theme.headerGrid ? Theme.gridRule : 0
    // the band's height: the bar above its two rules
    readonly property real bandH: height - 2 * rule
    // a wordmark: at its full size while its room holds it (what sits beside it gives way first), then
    // shrunk to the room; never hidden
    property bool holdSize: false
    // the room the words take at their full size, with a cell's pad either side
    readonly property real needW: (fitted ? (fit.item ? (fit.item as TitleWords).fullW : 0) : plain.implicitWidth) + 2 * cellPad
    readonly property bool fits: !holdSize || room >= needW - 0.01
    // where the heading's words end
    readonly property real cellRight: fitted ? hw.leftMargin + (fit.item ? (fit.item as TitleWords).wordsW : 0) : plain.x + plain.implicitWidth * plain.scale
    readonly property real cellPad: Theme.ctl(9)
    // its first ink's distance from leftMargin (for textAxis)
    readonly property real inkLead: fitted && fit.item ? (fit.item as TitleWords).inkLead : 0
    // ...where it does not follow the fitted size (lettered words): what a room may be measured from
    // read from the theme, not fit.item: the Loader building its words mid-switch would re-enter the room
    readonly property real fixedLead: fitted && Theme.windowHeadingGap >= 0 && text.length > 0
        ? Math.round(Theme.windowHeadingGap * hw.leadDpr) / hw.leadDpr : 0
    readonly property real leadDpr: GridUi.dpr > 0 ? GridUi.dpr : 1

    InkText {
        id: plain
        readonly property string themeScope: hw.scopeName
        readonly property string themeLabel: hw.label
        visible: !hw.fitted
        // short of room: scaled down from its left edge
        transformOrigin: Item.Left
        scale: hw.fits || implicitWidth <= 0 ? 1 : Math.max(0, hw.room - 2 * hw.cellPad) / implicitWidth
        anchors.verticalCenter: parent.verticalCenter
        anchors.verticalCenterOffset: hw.centreOffset - hw.rule
        x: hw.leftMargin
        text: hw.text
        ink: "textOnTitle"
        step: Theme.typeOn ? "windowTitle@" + Theme.titleFontSize : ""
        font { pixelSize: Theme.fs(Theme.titleFontSize, "windowTitle"); family: Theme.fontFamily; weight: Theme.fw(Theme.titleWeight, "windowTitle@" + Theme.titleFontSize) }
    }
    Loader {
        id: fit
        active: hw.fitted
        x: hw.leftMargin
        // the box: the bar above its rule; capitals the room cuts short sit in its middle
        readonly property real boxH: hw.bandH
        readonly property real dpr: GridUi.dpr > 0 ? GridUi.dpr : 1
        y: item ? Math.round(Math.max(0, (boxH - (item as TitleWords).capH) / 2) * dpr) / dpr : 0
        sourceComponent: TitleWords {
            readonly property string themeScope: hw.scopeName
            readonly property string themeLabel: hw.label
            role: "windowTitle"; base: Theme.titleFontSize; baseWeight: Theme.titleWeight
            ink: "textOnTitle"
            capFit: hw.bandH
            availW: hw.holdSize && hw.fits ? 1e9 : Math.max(0, hw.room - 2 * hw.cellPad)
            // the cap tops on the bar's top edge, the baseline on its bottom one
            y: -capTop
            text: hw.text
        }
    }
    // the light rule is TitleOutline's, drawn over this one
    Rectangle {
        objectName: "titleRule"
        visible: hw.rule > 0
        z: 1
        y: hw.bandH
        width: hw.width; height: 2 * hw.rule
        color: Theme.roleColour(Theme.scoped("border", hw))
    }
}
