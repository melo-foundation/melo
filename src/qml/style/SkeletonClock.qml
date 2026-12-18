pragma Singleton
import QtQuick
import "../components/sheen.js" as Sh

QtObject {
    id: clock
    property int sweepers: 0
    property int menuSweepers: 0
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
    readonly property color base: Theme.skeleton
    readonly property color hi: {
        const l = Qt.lighter(Qt.rgba(base.r, base.g, base.b, 1), 1.45)
        return Qt.rgba(l.r, l.g, l.b, Math.min(1, base.a * 1.15))
    }
    readonly property color edge: Theme.skeletonStyled ? Qt.rgba(hi.r, hi.g, hi.b, 0) : base
    readonly property Gradient gradient: Gradient {
        orientation: Gradient.Horizontal
        GradientStop { position: Sh.pos(clock.sheen, -1); color: Sh.mix(clock.edge, clock.hi, Sh.weight(clock.sheen, -1)) }
        GradientStop { position: Sh.pos(clock.sheen, 0); color: Sh.mix(clock.edge, clock.hi, Sh.weight(clock.sheen, 0)) }
        GradientStop { position: Sh.pos(clock.sheen, 1); color: Sh.mix(clock.edge, clock.hi, Sh.weight(clock.sheen, 1)) }
    }
    readonly property color menuBase: Theme.menuSkeleton
    readonly property color menuHi: {
        const l = Qt.lighter(Qt.rgba(menuBase.r, menuBase.g, menuBase.b, 1), 1.45)
        return Qt.rgba(l.r, l.g, l.b, Math.min(1, menuBase.a * 1.15))
    }
    readonly property color menuEdge: Theme.menuSkeletonStyled ? Qt.rgba(menuHi.r, menuHi.g, menuHi.b, 0) : menuBase
    readonly property Gradient menuGradient: Gradient {
        orientation: Gradient.Horizontal
        GradientStop { position: Sh.pos(clock.menuSweepers > 0 ? clock.sheen : -0.3, -1)
                       color: Sh.mix(clock.menuEdge, clock.menuHi, Sh.weight(clock.menuSweepers > 0 ? clock.sheen : -0.3, -1)) }
        GradientStop { position: Sh.pos(clock.menuSweepers > 0 ? clock.sheen : -0.3, 0)
                       color: Sh.mix(clock.menuEdge, clock.menuHi, Sh.weight(clock.menuSweepers > 0 ? clock.sheen : -0.3, 0)) }
        GradientStop { position: Sh.pos(clock.menuSweepers > 0 ? clock.sheen : -0.3, 1)
                       color: Sh.mix(clock.menuEdge, clock.menuHi, Sh.weight(clock.menuSweepers > 0 ? clock.sheen : -0.3, 1)) }
    }
    property int overlaySweepers: 0
    readonly property color overlayHi: {
        const l = Qt.lighter(Qt.rgba(base.r, base.g, base.b, 1), 1.45)
        return Qt.rgba(l.r, l.g, l.b, 0.35)
    }
    readonly property color overlayEdge: Qt.rgba(overlayHi.r, overlayHi.g, overlayHi.b, 0)
    readonly property Gradient overlayGradient: Gradient {
        orientation: Gradient.Horizontal
        GradientStop { position: Sh.pos(clock.overlaySweepers > 0 ? clock.sheen : -0.3, -1)
                       color: Sh.mix(clock.overlayEdge, clock.overlayHi, Sh.weight(clock.overlaySweepers > 0 ? clock.sheen : -0.3, -1)) }
        GradientStop { position: Sh.pos(clock.overlaySweepers > 0 ? clock.sheen : -0.3, 0)
                       color: Sh.mix(clock.overlayEdge, clock.overlayHi, Sh.weight(clock.overlaySweepers > 0 ? clock.sheen : -0.3, 0)) }
        GradientStop { position: Sh.pos(clock.overlaySweepers > 0 ? clock.sheen : -0.3, 1)
                       color: Sh.mix(clock.overlayEdge, clock.overlayHi, Sh.weight(clock.overlaySweepers > 0 ? clock.sheen : -0.3, 1)) }
    }
    readonly property SequentialAnimation pulse: SequentialAnimation {
        running: clock.pulsers > 0
        loops: Animation.Infinite
        NumberAnimation { target: clock; property: "breath"; from: 1; to: 0.45; duration: 700; easing.type: Easing.InOutQuad }
        NumberAnimation { target: clock; property: "breath"; from: 0.45; to: 1; duration: 700; easing.type: Easing.InOutQuad }
        onRunningChanged: if (!running) clock.breath = 1
    }
}
