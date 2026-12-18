pragma ComponentBehavior: Bound
import QtQuick
import ".."

Item {
    id: hw
    z: 1
    property string text
    property real leftMargin: 0
    property real centreOffset: 0
    property real room: 1e9
    property string scopeName: ""
    property string label: "Window heading"
    readonly property bool fitted: Theme.windowHeadingCaps
    property bool ruleBelow: false
    readonly property real rule: ruleBelow && Theme.headerGrid ? Theme.gridRule : 0
    readonly property real bandH: height - 2 * rule
    property bool holdSize: false
    readonly property real needW: (fitted ? (fit.item ? (fit.item as TitleWords).fullW : 0) : plain.implicitWidth) + 2 * cellPad
    readonly property bool fits: !holdSize || room >= needW - 0.01
    readonly property real cellRight: fitted ? hw.leftMargin + (fit.item ? (fit.item as TitleWords).wordsW : 0) : plain.x + plain.implicitWidth * plain.scale
    readonly property real cellPad: Theme.ctl(9)
    readonly property real inkLead: fitted && fit.item ? (fit.item as TitleWords).inkLead : 0
    readonly property real fixedLead: fitted && Theme.windowHeadingGap >= 0 && text.length > 0
        ? Math.round(Theme.windowHeadingGap * hw.leadDpr) / hw.leadDpr : 0
    readonly property real leadDpr: GridUi.dpr > 0 ? GridUi.dpr : 1

    InkText {
        id: plain
        readonly property string themeScope: hw.scopeName
        readonly property string themeLabel: hw.label
        visible: !hw.fitted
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
            y: -capTop
            text: hw.text
        }
    }
    Rectangle {
        objectName: "titleRule"
        visible: hw.rule > 0
        z: 1
        y: hw.bandH
        width: hw.width; height: 2 * hw.rule
        color: Theme.roleColour(Theme.scoped("border", hw))
    }
}
