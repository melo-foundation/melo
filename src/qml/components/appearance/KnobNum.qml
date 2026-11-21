import QtQuick
import ".."
import "../.."
import "../bararrange.js" as B

// An arranger knob of a number: its slider's range always holds the value the document has
Item {
    id: kn
    property var arranger: null
    property string label
    property string key
    property string tag: key
    property real lo: 0
    property real hi: 100
    property real step: 1
    property real value: 0
    property var write: (k, v) => kn.arranger.setKnob(k, v)
    objectName: "num:" + tag
    readonly property var rg: B.range(lo, hi, value)
    function snap(v) { return Math.round(v / step) * step }
    width: parent ? parent.width : 300
    height: row.height
    ARow {
        id: row
        label: kn.label
        value: String(Math.round(sl.live * 10) / 10)
        controlWidth: Theme.sp(130)
        // a drag draws on the bar as it goes and writes once, on release
        MSlider {
            id: sl
            objectName: "numSlider:" + kn.tag
            anchors.fill: parent
            from: kn.rg.from; to: kn.rg.to; step: kn.step
            value: kn.value
            onLiveChanged: if (dragging && kn.arranger) kn.arranger.previewEdit(() => kn.write(kn.key, kn.snap(live)))
            onDraggingChanged: if (!dragging && kn.arranger) Qt.callLater(kn.arranger.dropEditPreview)
            onCommitted: (v) => { kn.write(kn.key, kn.snap(v)); if (kn.arranger) kn.arranger.dropEditPreview() }
        }
    }
}
