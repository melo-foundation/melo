import QtQuick

// ScrollText's marquee, built on its first hover: it opens with a pause, so building
// it in the turn `scrolling` flips draws nothing late.
SequentialAnimation {
    id: m
    required property ScrollText host
    required property Item label
    // Not while the window is being resized: animation frames lag the compositor's
    // configure and it stretches the last buffer (PlaybackCoordinator stops position
    // updates for the same reason). Player is guarded so the component loads alone,
    // as in tests.
    running: host.scrolling && !(typeof Player !== "undefined" && Player.uiFrozen)
    loops: Animation.Infinite
    // its own, not the host's: that one is still 0 in the turn this is built
    readonly property int ms: host.scrolling ? Math.max(4, (host.overflow + 8) / 30) * 1000 : 0
    onRunningChanged: if (!running) label.x = 0
    PauseAnimation { duration: m.ms * 0.15 }
    NumberAnimation { target: m.label; property: "x"; to: -(m.host.overflow + 8)
                      duration: m.ms * 0.30; easing.type: Easing.InOutQuad }
    PauseAnimation { duration: m.ms * 0.10 }
    NumberAnimation { target: m.label; property: "x"; to: 0
                      duration: m.ms * 0.30; easing.type: Easing.InOutQuad }
    PauseAnimation { duration: m.ms * 0.15 }
}
