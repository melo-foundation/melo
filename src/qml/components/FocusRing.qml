import QtQuick
import ".."

// The theme's focus ring round its parent: `focusRing`, focusRingWidth wide,
// focusRingOffset outside the box. Built by focusring.js on the first focus.
Surface {
    id: ring
    objectName: "focusRing"
    // the control has focus
    property bool focused: false
    // a text field: any focus shows it, not the keyboard's alone
    property bool always: false
    // the box it rings, centred on the parent: the parent's own unless the site sizes it
    property real boxWidth: parent ? parent.width : 0
    property real boxHeight: parent ? parent.height : 0
    property real boxRadius: 0
    // what says the focus came from the keyboard; none (a test, a preview) is any focus
    property var modality: typeof UiActivity !== "undefined" ? UiActivity : null
    readonly property bool byKeys: always || modality === null || modality.keyFocus === true
    readonly property real reach: Theme.focusRingOffset + Theme.focusRingWidth

    anchors.centerIn: parent
    width: boxWidth + 2 * reach
    height: boxHeight + 2 * reach
    radius: Math.max(0, boxRadius + reach)
    visible: Theme.focusRingOn && focused && byKeys
    role: ""
    borderRole: "focusRing"
    borderWidth: Theme.focusRingWidth
}
