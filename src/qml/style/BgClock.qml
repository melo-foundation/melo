pragma Singleton
import QtQuick

// Session clock for the GPU background shaders: AnimClock's whole ticks (the
// same buckets as BackgroundItem's absT), so the full and mini instances
// render identical frames; epoch-relative because float32 uniforms can't hold
// epoch milliseconds. 33 ms buckets where no AnimClock runs (tests).
QtObject {
    readonly property real epoch: Math.floor(Date.now() / 33) * 0.033
    readonly property bool clocked: typeof AnimClock !== "undefined" && AnimClock !== null
    function now() { return clocked ? AnimClock.seconds() : Math.floor(Date.now() / 33) * 0.033 - epoch }
}
