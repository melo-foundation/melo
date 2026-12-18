import QtQuick
import ".."

HoverHandler {
    property bool focused: typeof WindowCtl !== "undefined" && WindowCtl.appActive
    readonly property bool wanted: Theme.glassWanted(focused, hovered)
}
