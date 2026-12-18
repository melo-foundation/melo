import QtQuick

SequentialAnimation {
    id: m
    required property ScrollText host
    required property Item label
    running: host.scrolling && !(typeof Player !== "undefined" && Player.uiFrozen)
    loops: Animation.Infinite
    readonly property int ms: host.scrolling ? Math.max(4, (host.overflow + 8) / 30) * 1000 : 0
    onRunningChanged: if (!running) label.x = 0
    signal looped()
    PauseAnimation { duration: m.ms * 0.15 }
    NumberAnimation { target: m.label; property: "x"; to: -(m.host.overflow + 8)
                      duration: m.ms * 0.30; easing.type: Easing.InOutQuad }
    PauseAnimation { duration: m.ms * 0.10 }
    NumberAnimation { target: m.label; property: "x"; to: 0
                      duration: m.ms * 0.30; easing.type: Easing.InOutQuad }
    PauseAnimation { duration: m.ms * 0.15 }
    ScriptAction { script: m.looped() }
}
