import QtQuick
import ".."
import "focusring.js" as FocusRings

// A push button: a word on a framed face, or on the primary face when it is the one a
// dialog wants pressed. Sites give the word and the click; height, faces and press
// live here. Disabled, the faces do not light up under the pointer either, since
// that would promise a press that will not happen.
Surface {
    id: root
    property string label
    property bool round: false         // an icon in a disc: the round faces
    property bool accent: false        // the primary one: the primary faces
    // "pageAction": a page's main action, primary where the theme's pageActions says, while it can be pressed
    property string intent: ""
    readonly property bool primary: accent || (intent === "pageAction" && enabled && Theme.pageActions === "primary")
    property bool active: false        // this one is ON
    // a bare link word: no face or edge (Theme.pushButtons "link"); a round one keeps its disc
    readonly property bool link: Theme.linkButtons && !round
    property string ink: link ? (!enabled ? "controlOff" : active ? "text" : "link") : primary ? "textOnPrimary" : (active ? "textOnActive" : "textOnButton")
    // Delete, reset: the label in the danger colour. `danger` is a colour
    // role, not an ink, so it binds the label's color.
    property bool danger: false
    // a site that must pick the words' colour itself (ErrorPanel's main button)
    property color labelColor: "transparent"
    property real fontSize: 11
    property real pad: 16              // the word's air, both sides together
    signal clicked()

    readonly property bool hovered: root.enabled && ma.containsMouse
    readonly property bool held: root.enabled && ma.pressed && ma.containsMouse
    readonly property int shift: link ? 0 : Theme.pressShift(held)

    implicitWidth: lbl.implicitWidth + (link ? 0 : pad)
    // px from its right edge to its word's last ink
    readonly property real inkR: (width - lbl.width) / 2 + Theme.inkTrail(lbl.text, lbl.font.family, lbl.font.weight, lbl.font.pixelSize)
    implicitHeight: Theme.btnH
    radius: (Theme.radii.button < 0 ? height / 2 : Theme.radii.button)
    role: link ? "" : primary ? Theme.faceOf("primary", hovered, held, false, false, root.activeFocus)
                 : Theme.faceOf(round ? "round" : "button", hovered, held, active, !root.enabled, root.activeFocus)
    // the primary one has an edge only where the theme sets primaryFace::edge; a
    // framed one takes the border that reacts, and one already on does not react
    readonly property string primaryEdge: primary ? Theme.edgeKey("primaryFace", root) : ""
    borderWidth: link ? 0 : primary ? (primaryEdge.length > 0 ? 1 : 0) : 1
    borderRole: primary ? primaryEdge : hovered && !active ? "borderStrong" : "border"
    // `motion.face`: the face fades on a state change
    FaceFade on color {}
    onActiveFocusChanged: if (activeFocus && Theme.focusRingOn && FocusRings.byKeys(typeof UiActivity !== "undefined" ? UiActivity : null)) FocusRings.sync(root, () => root.activeFocus, () => root.radius)

    WordPlate { word: lbl; on: root.link && root.hovered && !root.active }
    InkText {
        id: lbl
        objectName: "btnLabel"
        anchors.centerIn: parent
        anchors.horizontalCenterOffset: root.shift
        anchors.verticalCenterOffset: root.shift
        // a link word that is on reads as a choice: in brackets
        text: root.link && root.active ? "[" + root.label + "]" : root.label
        // never wider than the button: a long word ends in an ellipsis
        width: Math.min(implicitWidth, Math.max(0, root.width - (root.link ? 0 : root.pad)))
        elide: Text.ElideRight
        ink: root.ink
        step: Theme.typeOn ? "label@" + root.fontSize : ""; font { pixelSize: Theme.fs(root.fontSize, "label"); family: Theme.fontFamily; weight: Theme.fw(Font.Normal, "label@" + root.fontSize) }
        Binding { target: lbl; property: "color"; value: Theme.danger; when: root.danger }
        Binding { target: lbl; property: "color"; value: root.labelColor; when: root.labelColor.a > 0 && !root.danger }
    }
    MouseArea {
        id: ma
        anchors.fill: parent
        hoverEnabled: true
        onClicked: root.clicked()
    }
}
