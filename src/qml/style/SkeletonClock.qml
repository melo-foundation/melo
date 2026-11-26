pragma Singleton
import QtQuick
import "../components/sheen.js" as Sh

// One sweep and one breath for every placeholder, so rows that appear at
// different moments move together. Runs while a placeholder counts itself in.
QtObject {
    id: clock
    property int sweepers: 0
    property int pulsers: 0
    property real sheen: -0.3
    property real breath: 1
    readonly property NumberAnimation sweep: NumberAnimation {
        target: clock; property: "sheen"
        running: clock.sweepers > 0
        loops: Animation.Infinite
        from: -0.3; to: 1.3
        duration: 1500
        easing.type: Easing.InOutQuad
    }
    // One sweep gradient for every placeholder, its stops moved once a frame: stops of
    // each skeleton's own made garbage per skeleton per frame, a GC cycle every 1.5 s.
    // The role's colour, the sheen a step lighter at the same alpha, and the edge the
    // sheen fades to: the role's colour, or the sheen's at no alpha over a styled fill.
    readonly property color base: Theme.skeleton
    readonly property color hi: {
        const l = Qt.lighter(Qt.rgba(base.r, base.g, base.b, 1), 1.45)
        return Qt.rgba(l.r, l.g, l.b, Math.min(1, base.a * 1.15))
    }
    readonly property color edge: Theme.skeletonStyled ? Qt.rgba(hi.r, hi.g, hi.b, 0) : base
    readonly property Gradient gradient: Gradient {
        orientation: Gradient.Horizontal
        // the band slides off an edge whole (sheen.js); past the end stops the gradient pads
        GradientStop { position: Sh.pos(clock.sheen, -1); color: Sh.mix(clock.edge, clock.hi, Sh.weight(clock.sheen, -1)) }
        GradientStop { position: Sh.pos(clock.sheen, 0); color: Sh.mix(clock.edge, clock.hi, Sh.weight(clock.sheen, 0)) }
        GradientStop { position: Sh.pos(clock.sheen, 1); color: Sh.mix(clock.edge, clock.hi, Sh.weight(clock.sheen, 1)) }
    }
    readonly property SequentialAnimation pulse: SequentialAnimation {
        running: clock.pulsers > 0
        loops: Animation.Infinite
        NumberAnimation { target: clock; property: "breath"; from: 1; to: 0.45; duration: 700; easing.type: Easing.InOutQuad }
        NumberAnimation { target: clock; property: "breath"; from: 0.45; to: 1; duration: 700; easing.type: Easing.InOutQuad }
        // a pulse that stops mid-breath leaves the grounds dim
        onRunningChanged: if (!running) clock.breath = 1
    }
}
