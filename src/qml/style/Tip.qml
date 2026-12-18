pragma Singleton
import QtQuick

QtObject {
    id: tip
    property var impl: null
    function show(text, item, window) { if (impl) impl.showFor(text, item, window) }
    function hide(item) { if (impl) impl.hideFor(item) }
    property Item pending: null
    property var pendingCall: null
    readonly property Timer delay: Timer {
        interval: 500
        onTriggered: { const f = tip.pendingCall; const live = tip.pending !== null
                       tip.pending = null; tip.pendingCall = null; if (live && f) f() }
    }
    function later(item, f) { pending = item; pendingCall = f; delay.restart() }
    function cancel(item) { if (pending === item) { delay.stop(); pending = null; pendingCall = null } }
}
