import QtQuick

Item {
    id: notice
    visible: false

    property bool active: true
    property bool wanted: false
    property bool available: true
    property bool suppressed: false
    property bool busy: false
    property int delay: 1000

    property bool off: false
    property bool shown: false
    readonly property bool due: active && wanted && !available && !suppressed && !off && !shown

    signal showRequested()
    signal dontShowAgain()

    function dismiss(forever) {
        if (!forever) return
        off = true
        dontShowAgain()
    }

    onAvailableChanged: if (available) shown = false
    onDueChanged: if (due) timer.restart(); else timer.stop()

    Timer {
        id: timer
        interval: notice.delay
        onTriggered: {
            if (!notice.due) return
            if (notice.busy) { restart(); return }
            notice.shown = true
            notice.showRequested()
        }
    }
}
