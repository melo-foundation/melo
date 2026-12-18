import QtQuick
import "../barstyles"
import "../.."

NpBarScrub {
    required property var host
    implicitWidth: host.doc.fitMax !== undefined
                   ? Math.min((host.layout ? host.layout.width : 0) - 2 * host.scaled(host.doc.fitMargin || 0), host.scaled(host.doc.fitMax))
                   : host.scaled(200)
    implicitHeight: host.scaled(24)
    trackH: host.scaled(host.doc.track !== undefined ? host.doc.track : 6)
    hoverH: host.doc.hover !== undefined ? host.scaled(host.doc.hover) : trackH + host.scaled(2)
    trackRadius: Theme.scrubberShape === "square" ? 0 : host.doc.corners !== undefined ? host.scaled(host.doc.corners) : -1
    showTimes: false
    showBubble: host.doc.bubble !== false
    alignBottom: host.doc.edge === true
    readonly property bool ownKnob: typeof host.doc.knob === "number" && host.doc.knob >= 0
    knobSize: ownKnob ? Math.min(48, host.doc.knob) : Theme.scrubberKnobSize
    knobInset: ownKnob ? knobSize / 2 : Theme.scrubberKnobInset
    trackRole: host.doc.trackRole || "scrubberTrack"
    glide: host.doc.glide === true
    holdAnims: host.bar ? host.bar.holdAnims === true : false
}
