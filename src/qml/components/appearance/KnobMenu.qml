import QtQuick
import ".."
import "../.."

// An arranger knob of a list too long for chips: the current one on a head, the list in a menu.
// The head is named `menu:<tag>`
ARow {
    id: km
    property var arranger: null
    property var ed: null
    property string key
    property string tag: key
    property var options: []
    property var current
    property var write: (k, v) => km.arranger.setKnob(k, v)
    readonly property var shown: options.find(o => o.v === current)
    value: ""
    valueShown: false
    controlWidth: Theme.sp(110)
    SelectHead {
        id: head
        objectName: "menu:" + km.tag
        anchors.fill: parent
        label: km.shown ? km.shown.l : ""
        menu: km.ed ? km.ed.menu : null
        onClicked: km.ed.openAt(head, km.options.map(o => ({ label: o.l, check: o.v === km.current,
                                                              act: () => km.write(km.key, o.v) })))
    }
}
