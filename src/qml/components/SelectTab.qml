import QtQuick
import ".."
import "focusring.js" as FocusRings

Surface {
    id: tab
    property string label
    property bool active: false
    property bool hover: false
    property bool pressed: false
    property string style: "filled"
    property real fontSize: 12
    property int weight: Theme.weightBase
    property bool blank: false
    property bool loading: false
    property real textOpacity: 1
    readonly property bool line: style === "underline"
    readonly property bool pill: style === "pill"
    readonly property bool segment: style === "segment"
    readonly property bool button: style === "button"
    readonly property bool bracket: style === "bracket"
    readonly property string words: bracket && active ? "[" + label + "]" : label
    property real padLeft: -1
    readonly property real padL: padLeft >= 0 ? padLeft : Theme.tabPadOf("left", line ? 16 : segment ? 12 : 10)
    readonly property real padR: Theme.tabPadOf("right", line ? 16 : segment ? 12 : 10)
    implicitWidth: Math.ceil(Math.max(plainW.implicitWidth, chosenW.implicitWidth)) + padL + padR
    property real squeeze: 0
    property real textRoom: -1
    readonly property real inkL: txt.x + Theme.inkLead(txt.text, txt.font.family, txt.font.weight, txt.font.pixelSize)
    readonly property real naturalInkL: (implicitWidth - txt.implicitWidth + padL - padR) / 2
                                        + Theme.inkLead(txt.text, txt.font.family, txt.font.weight, txt.font.pixelSize)
    readonly property real inkR: width - txt.x - txt.width + Theme.inkTrail(txt.text, txt.font.family, txt.font.weight, txt.font.pixelSize)
    readonly property real inkLeft: txt.x + (txt.horizontalAlignment === Text.AlignHCenter ? (txt.width - txt.contentWidth) / 2 : 0)
    readonly property real inkRight: inkLeft + txt.contentWidth
    readonly property real wordsBaseline: txt.y + txt.baselineOffset
    property real fillTo: -1
    property real fillStretch: 0
    property bool fillAll: false
    property real fitW: implicitWidth
    function fillFit() {
        const left = fillTo >= 0 ? Math.max(0, Math.round(fillTo - (x + fitW))) : 0
        const want = fillAll || left < fitW ? left : 0
        if (want !== fillStretch) fillStretch = want
    }
    onFillToChanged: Qt.callLater(fillFit)
    onXChanged: if (fillTo >= 0) Qt.callLater(fillFit)
    onImplicitWidthChanged: if (fillTo >= 0) Qt.callLater(fillFit)
    onFitWChanged: if (fillTo >= 0) Qt.callLater(fillFit)
    Text {
        id: plainW
        visible: false
        text: tab.label; textFormat: Text.PlainText
        font { pixelSize: txt.font.pixelSize; family: txt.font.family; letterSpacing: txt.font.letterSpacing
               capitalization: txt.font.capitalization; weight: Theme.fw(tab.weight, "label@" + tab.fontSize) }
    }
    Text {
        id: chosenW
        visible: false
        text: tab.bracket ? "[" + tab.label + "]" : tab.label; textFormat: Text.PlainText
        font { pixelSize: txt.font.pixelSize; family: txt.font.family; letterSpacing: txt.font.letterSpacing
               capitalization: txt.font.capitalization; weight: Theme.fw(tab.pill ? tab.weight : Theme.tabActiveWeight, "label@" + tab.fontSize) }
    }
    radius: line ? 0 : (pill ? Theme.pill(height / 2) : (Theme.radii.tab < 0 ? height / 2 : Theme.radii.tab))
    role: (blank || line || segment || bracket) ? ""
        : button ? Theme.faceOf("tab", hover, pressed, active, !tab.enabled, tab.activeFocus)
        : active ? "selected"
        : hover ? "hover"
        : (pill ? "button" : "")
    readonly property bool ringed: !(blank || line || segment || bracket)
    borderWidth: ringed && (button || Theme.stateEdges) ? (button && Theme.headerGrid ? Theme.gridRule : 1) : 0
    borderRole: button ? (hover && !active ? "borderStrong" : "border")
        : ringed && Theme.stateEdges ? Theme.stateEdgeOf(role, tab) : ""
    borderKept: !button && Theme.stateEdgeFill && Theme.stateFillOf(tab).length > 0
    FaceFade on color {}
    onActiveFocusChanged: if (activeFocus && Theme.focusRingOn && FocusRings.byKeys(typeof UiActivity !== "undefined" ? UiActivity : null)) FocusRings.sync(tab, () => tab.activeFocus, () => tab.radius)
    WordPlate { word: txt; on: (tab.bracket || tab.line) && tab.hover && !tab.active }
    InkText {
        id: txt
        anchors.centerIn: parent
        text: tab.words
        width: tab.textRoom >= 0 ? tab.textRoom : implicitWidth
        elide: tab.textRoom >= 0 ? Text.ElideRight : Text.ElideNone
        horizontalAlignment: tab.textRoom >= 0 ? Text.AlignHCenter : Text.AlignLeft
        opacity: tab.textOpacity * (sheen.item ? (sheen.item as TextSheen).inkScale : 1)
        ink: tab.active ? (tab.segment ? "textOnAccent" : tab.line || tab.bracket ? "text" : tab.button ? "textOnActive" : "textOnSelected")
                        : tab.bracket ? "link" : tab.pill ? "textOnButton" : Theme.btnInk(tab.hover ? "textSoft" : "textDim", tab.button)
        anchors.horizontalCenterOffset: (tab.padL - tab.padR) / 2 + (tab.button ? Theme.pressShift(tab.pressed) : 0)
        anchors.verticalCenterOffset: tab.button ? Theme.pressShift(tab.pressed) : 0
        step: Theme.typeOn ? "label@" + tab.fontSize : ""; font { pixelSize: Theme.fs(tab.fontSize, "label"); family: Theme.fontFamily
               weight: Theme.fw(tab.active && !tab.pill ? Theme.tabActiveWeight : tab.weight, "label@" + tab.fontSize) }
    }
    Loader {
        id: sheen
        objectName: "loading"
        active: tab.loading
        source: "TextSheen.qml"
        onLoaded: (item as TextSheen).label = txt
    }
    Surface {
        visible: tab.line && tab.active
        anchors.bottom: parent.bottom
        x: Theme.tabLineInset
        width: parent.width - 2 * Theme.tabLineInset; height: Theme.tabLineHeight
        radius: Theme.tabLineRadius
        role: "tabLine"
    }
}
