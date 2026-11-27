import QtQuick
import ".."

// An empty state: its line, then what the site adds (buttons, a second line) as children, centred
// in `area` as the site sets them; under the theme's emptyText at the area's top-left ("start") or
// with the line in a ruled band across its top ("band"), in the placeholder step and emptyText.ink.
// A child centres itself with anchors bound to `centred`; off centre the note places it.
Column {
    id: en
    // the parent, or a sibling: what the note centres in or starts at
    property Item area: parent
    property string text
    // the site's own look, kept while emptyText is unset
    property string ink: "textFaint"
    property int size: 13
    property int weight: Font.Normal
    // an error keeps the site's ink
    property bool fault: false
    property alias line: words
    // the line's own name and theme scope, for tests and the editor
    property string lineName: ""
    property string lineScope: ""
    property string lineLabel: ""
    // an item above the line (a spinner), shown while leadShown
    property Item lead: null
    property bool leadShown: false
    onLeadChanged: if (lead) lead.parent = leadSlot
    // off centre each child starts at childX, the line's cell at 0: set once the centring anchors are
    // gone, as a released anchor leaves its item where it was
    function placeKids() {
        if (centred) return
        for (let i = 0; i < children.length; ++i) children[i].x = children[i] === cell ? 0 : childX
    }
    onPlaceChanged: Qt.callLater(placeKids)
    onChildXChanged: Qt.callLater(placeKids)
    Component.onCompleted: placeKids()
    readonly property string place: Theme.emptyPlace
    readonly property bool centred: place === ""
    readonly property bool band: place === "band"
    // where the words start: a row's inset into the area, or in a band the page header's
    // on the window's text axis (Theme.textAxis), by the first letter's ink, when the theme sets one
    // the words' font from its sources: read back from the words, it looped through their step
    readonly property bool stepped: Theme.stepSet("placeholder")
    readonly property real wordsPx: stepped ? Theme.fs(en.size, "placeholder") : Theme.fs(en.size)
    readonly property int wordsWeight: stepped ? Theme.fw(en.weight, "placeholder@" + en.size) : en.weight
    readonly property bool wordsUpper: stepped && Theme.typeOn && Theme.step("placeholder@" + en.size).caps === Font.AllUppercase
    readonly property real padLeft: band && Theme.textAxis > 0
        ? Theme.textAxis - Theme.inkLead(wordsUpper ? en.text.toUpperCase() : en.text, Theme.fontFamily, wordsWeight, wordsPx)
        : band ? Theme.gridRule + Theme.inset("pageHeader", "left") : Theme.inset("row", "left")
    readonly property real padTop: Theme.inset("row", "top")
    // a child's x: under "band" in line with the words
    readonly property real childX: band ? padLeft : 0
    // the scroll column at the parent's right a band stops at, on its rule: a main view's by default
    property real gutter: Theme.mainScrollGutter
    // a band runs across the parent from the frame to the scroll column, at the area's top
    anchors.centerIn: centred ? area : undefined
    anchors.left: centred ? undefined : band ? parent.left : area.left
    anchors.top: centred ? undefined : area.top
    anchors.leftMargin: band ? 0 : padLeft
    anchors.topMargin: band ? 0 : padTop
    width: band ? parent.width - gutter : implicitWidth
    spacing: Theme.gap(10)

    Item {
        id: leadSlot
        visible: en.lead !== null && en.leadShown
        anchors.horizontalCenter: en.centred ? parent.horizontalCenter : undefined
        width: en.lead ? en.lead.width : 0
        height: en.lead ? en.lead.height : 0
    }
    Item {
        id: cell
        anchors.horizontalCenter: en.centred ? parent.horizontalCenter : undefined
        width: en.band ? en.width : words.width
        height: en.band ? Theme.sp(26) + Math.max(1, Theme.gridRule) : words.height
        InkText {
            id: words
            objectName: en.lineName
            readonly property string themeScope: en.lineScope
            readonly property string themeLabel: en.lineLabel
            x: en.band ? en.padLeft : 0
            anchors.verticalCenter: en.band ? parent.verticalCenter : undefined
            text: en.text
            ink: Theme.emptyInk.length && !en.fault ? Theme.emptyInk : en.ink
            step: Theme.stepSet("placeholder") ? "placeholder@" + en.size : ""
            font { pixelSize: en.stepped ? Theme.fs(en.size, "placeholder") : Theme.fs(en.size); family: Theme.fontFamily; weight: en.wordsWeight }
        }
        // the band's rule, frame to the scroll column's rule, as a section band's
        Rectangle {
            visible: en.band
            anchors.bottom: parent.bottom
            width: parent.width; height: Math.max(1, Theme.gridRule)
            color: Theme.roleColour(Theme.scoped("border", en))
        }
    }
}
