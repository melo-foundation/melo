import QtQuick
import ".."

// One selectable in a strip (view tab, chip, page tab), drawn in the theme's
// style for its kind: filled, pill, underline, segment (words only; the strip
// draws track and pill) or button. The site names the kind; no strip draws its own.
Surface {
    id: tab
    property string label
    property bool active: false
    property bool hover: false
    property bool pressed: false
    property string style: "filled"
    property real fontSize: 12
    property int weight: Theme.weightBase
    // a chip standing in for one still loading: no fill
    property bool blank: false
    property bool loading: false
    property real textOpacity: 1
    readonly property bool line: style === "underline"
    readonly property bool pill: style === "pill"
    readonly property bool segment: style === "segment"
    readonly property bool button: style === "button"
    // as wide as its words at either weight, so choosing a tab moves no other: two laid-out
    // copies, since TextMetrics comes out narrower than the drawn label
    readonly property real padL: Theme.tabPadOf("left", line ? 16 : segment ? 12 : 10)
    readonly property real padR: Theme.tabPadOf("right", line ? 16 : segment ? 12 : 10)
    implicitWidth: Math.ceil(Math.max(plainW.implicitWidth, chosenW.implicitWidth)) + padL + padR
    Text {
        id: plainW
        visible: false
        text: tab.label; textFormat: Text.PlainText
        font { pixelSize: txt.font.pixelSize; family: txt.font.family; letterSpacing: txt.font.letterSpacing
               weight: tab.weight }
    }
    Text {
        id: chosenW
        visible: false
        text: tab.label; textFormat: Text.PlainText
        font { pixelSize: txt.font.pixelSize; family: txt.font.family; letterSpacing: txt.font.letterSpacing
               weight: tab.pill ? tab.weight : Theme.weightMedium }
    }
    radius: line ? 0 : (pill ? Theme.pill(height / 2) : Theme.radiusMd)
    role: (blank || line || segment) ? ""
        : button ? Theme.faceOf("tab", hover, pressed, active, !tab.enabled, tab.activeFocus)
        : active ? "selected"
        : hover ? "hover"
        : (pill ? "button" : "")
    borderWidth: button && !blank ? 1 : 0
    borderRole: hover && !active ? "borderStrong" : "border"
    // The app's loading sweep on the pill itself; the words stay readable.
    Skeleton {
        objectName: "loading"
        anchors.fill: parent
        radius: tab.radius
        shimmer: true
        plain: true
        // the pill's own ink: a band at 0.45 sweeping over a face that is
        // otherwise the pill's; pulse and still keep a faint ground
        base: Qt.alpha(txt.resolved, sweeping ? 0 : 0.18)
        hi: Qt.alpha(txt.resolved, 0.45)
        visible: tab.loading
    }
    InkText {
        id: txt
        anchors.centerIn: parent
        text: tab.label
        opacity: tab.textOpacity
        // a pill reads as a button and keeps its words at full ink; the
        // others dim what is not chosen. SegmentTrack paints the accent under
        // its active tab, so that tab takes textOnAccent; selected ink would
        // vanish on pale accents in dark themes and dark ones in light themes.
        ink: tab.active ? (tab.segment ? "textOnAccent" : tab.line ? "text" : tab.button ? "textOnActive" : "textOnSelected")
                        : tab.pill ? "textOnButton" : Theme.btnInk(tab.hover ? "textSoft" : "textDim", tab.button)
        anchors.horizontalCenterOffset: (tab.padL - tab.padR) / 2 + (tab.button ? Theme.pressShift(tab.pressed) : 0)
        anchors.verticalCenterOffset: tab.button ? Theme.pressShift(tab.pressed) : 0
        font { pixelSize: Theme.fs(tab.fontSize); family: Theme.fontFamily
               weight: tab.active && !tab.pill ? Theme.weightMedium : tab.weight }
    }
    Surface {
        visible: tab.line && tab.active
        anchors.bottom: parent.bottom
        width: parent.width; height: 2
        role: "tabLine"
    }
}
