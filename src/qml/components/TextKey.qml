import QtQuick
import ".."

// A key drawn as its word: no face, the word in the ink its site hands in (an
// `underline` effect on that ink underlines it), bold while it is on.
Item {
    id: key
    objectName: "textKey"
    property string word
    property string ink: "text"
    property bool active: false
    property bool pressed: false
    property real fontSize: 12
    // on, in brackets (a choice among words); as wide as the bracketed word either way
    property bool bracket: false
    // under the pointer, and the role it sits on (for Theme.wordHover "invert")
    property bool hovered: false
    property string ground: "window"
    readonly property string shownWord: bracket && active ? "[" + word + "]" : word
    // the air each side of the word, inside its hit box
    property real pad: Theme.gap(3)
    readonly property alias label: txt
    // as wide as its word at either weight, so turning it on moves nothing
    implicitWidth: Math.ceil(Math.max(txt.implicitWidth, bold.implicitWidth)) + 2 * pad
    // px from its left edge to the word's first ink, and from its right edge to the last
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
