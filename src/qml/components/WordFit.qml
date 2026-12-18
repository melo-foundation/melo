import QtQuick
import ".."
import "wordfit.js" as WF

QtObject {
    id: wf
    property Row strip: null
    property real room: -1
    property bool on: true
    property string separator: "none"
    property real fontSize: 13
    property real keep: -1
    readonly property TextMetrics sepM: TextMetrics {
        text: wf.separator === "none" ? "" : wf.separator
        font { pixelSize: Theme.fs(wf.fontSize, "label"); family: Theme.fontFamily }
    }
    readonly property var tabs: {
        const out = []
        if (!strip) return out
        for (const t of strip.children) if (t.visible && t.implicitWidth > 0 && t.padL !== undefined) out.push(t)
        return out
    }
    readonly property real natural: {
        let w = 0
        for (const t of tabs) w += t.implicitWidth
        return w + Math.max(0, tabs.length - 1) * (strip ? strip.spacing : 0)
    }
    readonly property var fit: on ? WF.fit(tabs, natural, room, keep >= 0 ? keep : Math.ceil(sepM.advanceWidth / 2) + Theme.gap(1))
                                  : ({ squeeze: 0, cap: -1 })
    function widthOf(t) { return WF.widthOf(t, fit) }
    function roomOf(t) { return WF.roomOf(t, fit) }
}
