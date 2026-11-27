import QtQuick
import ".."

// What melo draws under a plugin window's root for `"backing"`: the face of
// melo's own menus ("menu") or of its windows ("window"), following the theme
// and its opacities. `glass` is whether the compositor blurs behind it, by the
// rule melo's own follow (Theme.glassWanted). `hovered` is set by the host from
// the window's own enter and leave, which the plugin's items cannot swallow.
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
