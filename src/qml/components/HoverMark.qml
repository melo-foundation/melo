import QtQuick
import ".."

// The hovered or keyboard-current entry's marker under Theme.hoverStyle "marker": the glyph in
// the row's left inset, so nothing beside it moves. Nothing is built in a theme without it.
Loader {
    property bool on: false
    property real fontSize: 12
    active: Theme.hoverMarker && on
    anchors.left: parent.left
    anchors.leftMargin: 2
    anchors.verticalCenter: parent.verticalCenter
    sourceComponent: InkText {
        text: Theme.hoverMarkerGlyph
        ink: "text"
        font { pixelSize: Theme.fs(fontSize); family: Theme.fontFamily }
    }
}
