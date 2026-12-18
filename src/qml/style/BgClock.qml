pragma Singleton
import QtQuick

QtObject {
    readonly property real epoch: Math.floor(Date.now() / 33) * 0.033
    readonly property bool clocked: typeof AnimClock !== "undefined" && AnimClock !== null
    function now() { return clocked ? AnimClock.seconds() : Math.floor(Date.now() / 33) * 0.033 - epoch }
}
