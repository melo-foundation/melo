import QtQuick
import ".."
import "../.."

// An arranger knob of a length: Fit, Fill or Fixed, and the px with Fixed
Column {
    id: ks
    property var arranger: null
    property string label
    property string key
    property string tag
    readonly property var v: arranger && arranger.pickedItem ? arranger.pickedItem[key] : undefined
    width: parent ? parent.width : 300
    KnobChoice {
        arranger: ks.arranger
        label: ks.label
        key: ks.key; tag: ks.tag
        current: ks.v === "fill" ? "fill" : typeof ks.v === "number" ? "fixed" : "fit"
        options: [ { v: "fit", l: "Fit" }, { v: "fill", l: "Fill" }, { v: "fixed", l: "Fixed" } ]
        write: (k, m) => ks.arranger.setSize(k, m)
    }
    KnobNum {
        arranger: ks.arranger
        visible: typeof ks.v === "number"
        label: ks.key === "width" ? "Width" : "Height"
        key: ks.key; tag: ks.tag
        lo: 0; hi: 400
        value: typeof ks.v === "number" ? ks.v : 0
    }
}
