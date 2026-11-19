import QtQuick
import ".."

// What melo draws under a plugin window's root for `"backing"`: the face of
// melo's own menus ("menu") or of its windows ("window"), following the theme
// and its opacities. `glass` is whether the compositor blurs behind it, as it
// does behind melo's own.
Surface {
    property string kind: "menu"
    readonly property bool glass: kind === "menu" ? Theme.menuBlur
                                                  : Theme.glassBlur !== "off" && Theme.translucent("window")
    readonly property real contrast: Theme.glassContrast
    readonly property real saturation: Theme.glassSaturation
    role: kind
    radius: kind === "window" ? Theme.windowRadius : Theme.radiusMd
    borderWidth: 1
    borderRole: "border"
}
