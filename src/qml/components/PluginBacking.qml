import QtQuick
import ".."

Surface {
    property string kind: "menu"
    property bool focused: typeof WindowCtl !== "undefined" && WindowCtl.appActive
    property bool hovered: false
    readonly property bool glass: kind === "menu" ? Theme.menuBlur : Theme.glassWanted(focused, hovered)
    readonly property real contrast: Theme.glassContrast
    readonly property real saturation: Theme.glassSaturation
    role: kind
    radius: kind === "window" ? Theme.windowRadius : Theme.radii.medium
    borderWidth: 1
    borderRole: "border"
}
