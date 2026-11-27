pragma ComponentBehavior: Bound
import QtQuick
import ".."

// A window's heading in its title bar: the plain words, or under `windowHeading.fit` "caps" the
// words' capitals filling the bar from its top edge to its bottom (TitleWords), straight on the bar
// with no rule of its own. The caller fills the bar with it and gives the words' left edge and their room.
// A window's own (not the main one's) draws the grid's rule under its bar, the heading above it.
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
    // a window of its own: the rule under its bar, as the main window's search row draws one
    property bool ruleBelow: false
    readonly property real rule: ruleBelow && Theme.headerGrid ? Theme.gridRule : 0
    // a wordmark: always at its full size, hidden when its room is short (what sits beside it gives way first)
    property bool holdSize: false
    // the room the words take at their full size, with a cell's pad either side
    readonly property real needW: (fitted ? (fit.item ? (fit.item as TitleWords).wordsW : 0) : plain.implicitWidth) + 2 * cellPad
    readonly property bool fits: !holdSize || room >= needW - 0.01
    // where the heading's words end
    readonly property real cellRight: fitted ? hw.leftMargin + (fit.item ? (fit.item as TitleWords).wordsW : 0) : plain.x + plain.implicitWidth
    readonly property real cellPad: Theme.ctl(9)
    // its first ink's distance from leftMargin (for textAxis)
    readonly property real inkLead: fitted && fit.item ? (fit.item as TitleWords).inkLead : 0

    InkText {
        id: plain
        readonly property string themeScope: hw.scopeName
        readonly property string themeLabel: hw.label
        visible: !hw.fitted && hw.fits
        anchors.verticalCenter: parent.verticalCenter
        anchors.verticalCenterOffset: hw.centreOffset
        x: hw.leftMargin
        text: hw.text
        ink: "textOnTitle"
        step: Theme.typeOn ? "windowTitle@" + Theme.titleFontSize : ""
        font { pixelSize: Theme.fs(Theme.titleFontSize, "windowTitle"); family: Theme.fontFamily; weight: Theme.fw(Theme.titleWeight, "windowTitle@" + Theme.titleFontSize) }
    }
    Loader {
        id: fit
        active: hw.fitted
        visible: hw.fits
        x: hw.leftMargin
        // the box: the bar above its rule; capitals the room cuts short sit in its middle
        readonly property real boxH: hw.height - hw.rule
        readonly property real dpr: GridUi.dpr > 0 ? GridUi.dpr : 1
        y: item ? Math.round(Math.max(0, (boxH - (item as TitleWords).capH) / 2) * dpr) / dpr : 0
        sourceComponent: TitleWords {
            readonly property string themeScope: hw.scopeName
            readonly property string themeLabel: hw.label
            role: "windowTitle"; base: Theme.titleFontSize; baseWeight: Theme.titleWeight
            ink: "textOnTitle"
            capFit: hw.height - hw.rule
            availW: hw.holdSize ? 1e9 : Math.max(0, hw.room - 2 * hw.cellPad)
            // the cap tops on the bar's top edge, the baseline on its bottom one
            y: -capTop
            text: hw.text
        }
    }
    Rectangle {
        objectName: "titleRule"
        visible: hw.rule > 0
        z: 1
        y: hw.height - hw.rule
        width: hw.width; height: hw.rule
        color: Theme.roleColour(Theme.scoped("border", hw))
    }
}
