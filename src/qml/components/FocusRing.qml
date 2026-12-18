import QtQuick
import ".."

Surface {
    id: ring
    objectName: "focusRing"
    property bool focused: false
    property bool always: false
    property real boxWidth: parent ? parent.width : 0
    property real boxHeight: parent ? parent.height : 0
    property real boxRadius: 0
    property var modality: typeof UiActivity !== "undefined" ? UiActivity : null
    readonly property bool byKeys: always || modality === null || modality.keyFocus === true
    readonly property real reach: Theme.focusRingOffset + Theme.focusRingWidth

    anchors.centerIn: parent
    width: boxWidth + 2 * reach
    height: boxHeight + 2 * reach
    radius: Theme.focusRingRadius >= 0 ? Theme.focusRingRadius : Math.max(0, boxRadius + reach)
    visible: Theme.focusRingOn && focused && byKeys
    role: ""
    borderRole: "focusRing"
    borderWidth: Theme.focusRingWidth
}
