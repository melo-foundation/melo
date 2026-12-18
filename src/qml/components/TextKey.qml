import QtQuick
import ".."

Item {
    id: key
    objectName: "textKey"
    property string word
    property string ink: "text"
    property bool active: false
    property bool pressed: false
    property real fontSize: 12
    property bool bracket: false
    property bool hovered: false
    property string ground: "window"
    readonly property string shownWord: bracket && active ? "[" + word + "]" : word
    property real pad: Theme.gap(3)
    readonly property alias label: txt
    implicitWidth: Math.ceil(Math.max(txt.implicitWidth, bold.implicitWidth)) + 2 * pad
    readonly property real inkL: (width - txt.implicitWidth) / 2 + Theme.inkLead(txt.text, txt.font.family, txt.font.weight, txt.font.pixelSize)
    readonly property real inkR: (width - txt.implicitWidth) / 2 + Theme.inkTrail(txt.text, txt.font.family, txt.font.weight, txt.font.pixelSize)
    implicitHeight: txt.implicitHeight
    Text {
        id: bold
        visible: false
        text: key.bracket ? "[" + key.word + "]" : key.word; textFormat: Text.PlainText
        font { pixelSize: txt.font.pixelSize; family: txt.font.family; letterSpacing: txt.font.letterSpacing
               capitalization: txt.font.capitalization; weight: Theme.weightBold }
    }
    WordPlate { word: txt; on: key.hovered && !key.active; ground: key.ground }
    InkText {
        id: txt
        anchors.centerIn: parent
        anchors.horizontalCenterOffset: Theme.pressShift(key.pressed)
        anchors.verticalCenterOffset: Theme.pressShift(key.pressed)
        text: key.shownWord
        ink: key.ink
        step: Theme.typeOn ? "label@" + key.fontSize : ""
        font { pixelSize: Theme.fs(key.fontSize, "label"); family: Theme.fontFamily
               weight: key.active ? Theme.weightBold : Theme.weightBase }
    }
}
