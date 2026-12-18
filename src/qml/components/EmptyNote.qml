import QtQuick
import ".."

Column {
    id: en
    property Item area: parent
    property string text
    property string ink: "textFaint"
    property int size: 13
    property int weight: Font.Normal
    property bool fault: false
    property alias line: words
    property string lineName: ""
    property string lineScope: ""
    property string lineLabel: ""
    property Item lead: null
    property bool leadShown: false
    onLeadChanged: if (lead) lead.parent = leadSlot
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
    readonly property bool stepped: Theme.stepSet("placeholder")
    readonly property real wordsPx: stepped ? Theme.fs(en.size, "placeholder") : Theme.fs(en.size)
    readonly property int wordsWeight: stepped ? Theme.fw(en.weight, "placeholder@" + en.size) : en.weight
    readonly property bool wordsUpper: stepped && Theme.typeOn && Theme.step("placeholder@" + en.size).caps === Font.AllUppercase
    readonly property real padLeft: band && Theme.textAxis > 0
        ? Theme.textAxis - Theme.inkLead(wordsUpper ? en.text.toUpperCase() : en.text, Theme.fontFamily, wordsWeight, wordsPx)
        : band ? Theme.gridRule + Theme.inset("pageHeader", "left") : Theme.inset("row", "left")
    readonly property real padTop: Theme.inset("row", "top")
    readonly property real childX: band ? padLeft : 0
    property real gutter: Theme.mainScrollGutter
    property real floor: 0
    anchors.centerIn: centred ? area : undefined
    anchors.verticalCenterOffset: centred ? Math.max(0, floor - (area.height - height) / 2) : 0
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
        Rectangle {
            visible: en.band
            anchors.bottom: parent.bottom
            width: parent.width; height: Math.max(1, Theme.gridRule)
            color: Theme.roleColour(Theme.scoped("border", en))
        }
    }
}
