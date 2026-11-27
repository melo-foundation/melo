pragma ComponentBehavior: Bound
import QtQuick
import ".."

// A window's heading in its title bar: the plain words, or under `windowHeading.fit` "caps" the
// words' capitals filling the bar from its top edge to its bottom (TitleWords), straight on the bar
// with no rule of its own. The caller fills the bar with it and gives the words' left edge and their room.
Item {
    id: hw
    property string text
    property real leftMargin: 0
    // the plain words' offset from the bar's middle
    property real centreOffset: 0
    // px the words may take
    property real room: 1e9
    property string scopeName: ""
    property string label: "Window heading"
    readonly property bool fitted: Theme.windowHeadingCaps
    // where the heading's words end
    readonly property real cellRight: fitted ? hw.leftMargin + (fit.item ? (fit.item as TitleWords).wordsW : 0) : plain.x + plain.implicitWidth
    readonly property real cellPad: Theme.ctl(9)

    InkText {
        id: plain
        readonly property string themeScope: hw.scopeName
        readonly property string themeLabel: hw.label
        visible: !hw.fitted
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
        x: hw.leftMargin
        sourceComponent: TitleWords {
            readonly property string themeScope: hw.scopeName
            readonly property string themeLabel: hw.label
            role: "windowTitle"; base: Theme.titleFontSize; baseWeight: Theme.titleWeight
            ink: "textOnTitle"
            capFit: hw.height
            availW: Math.max(0, hw.room - 2 * hw.cellPad)
            // the cap tops on the bar's top edge, the baseline on its bottom one
            y: -capTop
            text: hw.text
        }
    }
}
