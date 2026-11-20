import QtQuick
import ".."

// A melo window's blur condition (Theme.glassWanted): melo focused, the pointer
// over this window. A child of the window.
HoverHandler {
    property bool focused: typeof WindowCtl !== "undefined" && WindowCtl.appActive
    readonly property bool wanted: Theme.glassWanted(focused, hovered)
}
