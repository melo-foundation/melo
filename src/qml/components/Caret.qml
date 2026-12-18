import QtQuick
import ".."

Item {
    id: c
    property string ink: "textDim"
    property real fontSize: 11
    readonly property bool asText: Theme.markOwn("caret") || Theme.glyphIsText("down")
    implicitWidth: asText ? mark.implicitWidth : glyph.width
    implicitHeight: asText ? mark.implicitHeight : glyph.height
    InkText {
        id: mark
        visible: c.asText
        anchors.centerIn: parent
        text: Theme.mark("caret"); ink: c.ink
        font { pixelSize: Theme.fs(c.fontSize, "label"); family: Theme.fontFamily }
    }
    Icon {
        id: glyph
        objectName: "caretGlyph"
        visible: !c.asText
        anchors.centerIn: parent
        name: "down"; ink: c.ink; size: Math.round(Theme.fs(c.fontSize, "label") * 0.8)
    }
}
