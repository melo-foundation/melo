import QtQuick
import ".."

// A ruled window's title band outlined in the colour of its cell rules (titleButtonBorder), the band's contrast:
// the frame beside the band and the rule under it. Dark mode's frame already is that colour; light
// mode's dark band would otherwise run into its dark frame. Fills the window, over its border.
Item {
    id: to
    property real frL: 0
    property real frT: 0
    property real frR: 0
    // the band's height under the frame's top, and the rule under it (0: none drawn here)
    property real bandH: 0
    property real ruleH: 0
    visible: Theme.headerGrid && bandH > 0
    readonly property color ink: Theme.titleOutline
    Rectangle { width: parent.width; height: to.frT; color: to.ink }
    Rectangle { y: to.frT; width: to.frL; height: to.bandH + to.ruleH; color: to.ink }
    Rectangle { x: parent.width - to.frR; y: to.frT; width: to.frR; height: to.bandH + to.ruleH; color: to.ink }
    Rectangle { visible: to.ruleH > 0; y: to.frT + to.bandH; width: parent.width; height: to.ruleH; color: to.ink }
}
