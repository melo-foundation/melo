import QtQuick
import ".."

// The hovered or keyboard-current entry's marker under Theme.hoverStyle "marker": the glyph in
// the row's left inset, so nothing beside it moves. Nothing is built in a theme without it.
Loader {
    property bool on: false
    property real fontSize: 12
    // the line of words the marker sits on, on its baseline; null: centred
    property Item line: null
    active: Theme.hoverMarker && on
    anchors.left: parent.left
    anchors.leftMargin: 2
    anchors.verticalCenter: line ? undefined : parent.verticalCenter
    y: !line || !item ? 0 : (line.y, line.parent.y, line.height, parent.height,
        Math.round((line.mapToItem(parent, 0, line.baselineOffset).y - (item as Item).baselineOffset) * (GridUi.dpr || 1)) / (GridUi.dpr || 1))
    sourceComponent: InkText {
        text: Theme.hoverMarkerGlyph
        ink: "text"
        font { pixelSize: Theme.fs(fontSize); family: Theme.fontFamily }
    }
}
