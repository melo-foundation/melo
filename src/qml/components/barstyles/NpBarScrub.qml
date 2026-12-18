import QtQuick
import QtQuick.Window
import ".."
import "../.."

Item {
    id: root
    property real trackH: 6
    property real hoverH: 9
    property bool showTimes: true
    property bool showTotal: true
    property bool showBubble: true
    property string trackRole: "scrubberTrack"
    property string timeInk: "textSoft"
    property int timeSize: 12
    property bool alignBottom: false
    property real trackRadius: -1
    property bool glide: false
    readonly property bool gliding: glide && visible && Window.window !== null && Theme.shown
    onGlidingChanged: if (!gliding) { wAnim.stop(); fill.width = fill.targetW }
    property bool holdAnims: false
    readonly property bool active: pMa.containsMouse || pMa.scrubbing
    property real knobSize: Theme.scrubberKnobSize
    property real knobInset: Theme.scrubberKnobInset
    readonly property bool hasKnob: knobSize > 0
    readonly property real inset: hasKnob ? Theme.ctl(knobInset) : 0

    implicitHeight: 24
    readonly property real span: spanNow()
    function spanNow() { return PlayerState.live ? PlayerState.liveWindow : PlayerState.duration }
    readonly property real livePos: PlayerState.liveBehind < 5 ? span : Math.max(0, span - PlayerState.liveBehind)
    function placeAt(p) { return PlayerState.live ? Math.max(0, PlayerState.position + PlayerState.liveBehind - (span - p)) : p }
    readonly property string liveText: PlayerState.liveBuffering === true && PlayerState.isPlaying ? qsTr("Buffering")
        : PlayerState.liveBehind >= 5 ? "\u2212" + fmt(PlayerState.liveBehind) : "Live"

    function fmt(s) {
        if (!isFinite(s) || s <= 0) return "0:00"
        const m = Math.floor(s / 60), sec = Math.floor(s % 60)
        return m + ":" + (sec < 10 ? "0" : "") + sec
    }

    InkText {
        id: elapsed
        visible: root.showTimes
        anchors.left: parent.left
        anchors.verticalCenter: parent.verticalCenter
        width: visible ? Math.max(Theme.sp(36), implicitWidth) : 0
        horizontalAlignment: Text.AlignHCenter
        text: PlayerState.live && !pMa.scrubbing ? root.liveText
              : PlayerState.live ? "\u2212" + root.fmt(Math.max(0, root.span - pMa.scrubPos))
              : root.fmt(pMa.scrubbing ? pMa.scrubPos : PlayerState.position)
        ink: pMa.scrubbing ? "text" : root.timeInk
        font { pixelSize: Theme.fs(root.timeSize); family: Theme.fontFamily; features: Theme.figures; weight: Theme.weightBase }
    }
    InkText {
        id: total
        visible: root.showTimes && root.showTotal && !PlayerState.live
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        width: visible ? Math.max(Theme.sp(36), implicitWidth) : 0
        horizontalAlignment: Text.AlignHCenter
        text: root.fmt(PlayerState.duration)
        ink: root.timeInk
        font { pixelSize: Theme.fs(root.timeSize); family: Theme.fontFamily; features: Theme.figures; weight: Theme.weightBase }
    }

    Surface {
        id: track
        anchors.left: elapsed.right
        anchors.leftMargin: root.showTimes ? 8 : 0
        anchors.right: total.left
        anchors.rightMargin: root.showTimes ? 8 : 0
        y: root.alignBottom ? root.height - height : GridUi.centreIn(root.height, height)
        height: GridUi.snap(root.active && Theme.scrubberGrow ? root.hoverH : root.trackH)
        radius: root.trackRadius >= 0 ? root.trackRadius : root.alignBottom ? 0 : height / 2
        objectName: "scrubTrack"
        role: root.trackRole
        onWidthChanged: { wAnim.stop(); fill.width = fill.targetW }
        Behavior on height { NumberAnimation { duration: Theme.motionFast; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier } }

        readonly property real shownPos: pMa.scrubbing ? pMa.scrubPos
                                       : pMa.pendingSeek >= 0 ? pMa.pendingSeek
                                       : PlayerState.live ? root.livePos
                                       : PlayerState.position

        Surface {
            id: fill
            height: parent.height
            radius: parent.radius
            role: "scrubber"
            readonly property real valueW: root.span > 0
                   ? root.inset + (track.width - 2 * root.inset) * Math.min(1, track.shownPos / root.span)
                   : PlayerState.live ? track.width : 0
            readonly property bool whole: Theme.drivenBy(fill.r, "position")
            readonly property real targetW: whole ? track.width : valueW
            Binding { target: fill; property: "width"; value: fill.targetW; when: !root.gliding
                      restoreMode: Binding.RestoreNone }
            property bool settling: false
            Timer { id: settleTimer; interval: 400; onTriggered: fill.settling = false }
            function settle() { settling = true; settleTimer.restart() }
            Connections {
                target: PlayerState
                function onTrackChanged() { fill.settle(); wAnim.stop(); fill.width = fill.targetW }
            }
            Connections {
                target: typeof Player !== "undefined" ? Player : null
                ignoreUnknownSignals: true
                function onSeeked() { fill.settle(); wAnim.stop(); fill.width = fill.targetW }
            }
            onTargetWChanged: {
                if (!root.gliding) return
                const d = targetW - width
                if (!root.holdAnims && !pMa.scrubbing && !settling && pMa.pendingSeek < 0
                    && d > 0 && d < track.width * 0.08) {
                    wAnim.stop(); glideW = width; wAnim.to = targetW; wAnim.start()
                } else {
                    wAnim.stop(); width = targetW
                }
            }
            onSettlingChanged: if (settling) { wAnim.stop(); width = targetW }
            property real glideW: 0
            readonly property real halfPx: 0.5 / Math.max(1, typeof WindowCtl === "undefined" || !WindowCtl ? 1
                                                         : (WindowCtl.dprGeneration, WindowCtl.dprOf(fill.Window.window)))
            onGlideWChanged: if (wAnim.running && Math.abs(glideW - width) >= halfPx) width = glideW
            NumberAnimation { id: wAnim; target: fill; property: "glideW"; duration: 250
                              onFinished: fill.width = fill.glideW }
        }
        Connections {
            target: root
            function onHoldAnimsChanged() { if (root.holdAnims) { wAnim.stop(); fill.width = fill.targetW } }
        }
        Surface {
            objectName: "scrubKnob"
            visible: root.hasKnob
            y: (parent.height - height) / 2
            x: GridUi.onGrid(Math.max(0, Math.min(parent.width - width, (fill.whole ? fill.valueW : fill.width) - width / 2)))
            height: GridUi.knobOn(Theme.ctl(root.knobSize), parent.height)
            width: GridUi.snap(height * Theme.scrubberKnobAspect)
            radius: Theme.knobRadius(Theme.scrubberKnobShape, Math.min(width, height))
            role: "scrubberKnob"
        }

        Surface {
            visible: root.showBubble && root.active && root.span > 0
            x: Math.max(0, Math.min(parent.width - width,
               (pMa.scrubbing ? pMa.scrubX : pMa.mouseX) - width / 2))
            y: -26
            width: bubbleText.implicitWidth + 12
            height: 20
            radius: Theme.radii.medium
            role: "tooltip"
            InkText {
                id: bubbleText
                anchors.centerIn: parent
                text: PlayerState.live ? "\u2212" + root.fmt(Math.max(0, root.span - (pMa.scrubbing ? pMa.scrubPos : pMa.posAt(pMa.mouseX))))
                      : root.fmt(pMa.scrubbing ? pMa.scrubPos : pMa.posAt(pMa.mouseX))
                ink: "text"
                font { pixelSize: Theme.fs(11); family: Theme.fontFamily; features: Theme.figures; weight: Theme.weightBase }
            }
        }

        MouseArea {
            id: pMa
            objectName: "scrubArea"
            anchors.fill: parent
            readonly property real padTop: root.alignBottom
                ? Math.max(0, Math.min(8, root.height - track.height))
                : Math.max(0, Math.min(8, (root.height - track.height) / 2))
            readonly property real padBottom: root.alignBottom
                ? 0
                : Math.max(0, Math.min(8, (root.height - track.height) / 2))
            anchors.topMargin: -padTop
            anchors.bottomMargin: -padBottom
            hoverEnabled: true
            property bool scrubbing: false
            property real scrubPos: 0
            property real scrubX: 0
            property real pendingSeek: -1
            Connections {
                target: PlayerState
                function onPositionChanged() { pMa.landed() }
                function onLiveChanged() { pMa.landed() }
                function onTrackChanged() { pMa.pendingSeek = -1 }
            }
            function landed() {
                if (pendingSeek >= 0 && Math.abs((PlayerState.live ? root.livePos : PlayerState.position) - pendingSeek) < 1.5)
                    pendingSeek = -1
            }
            Timer { id: seekTimeout; interval: 1200; onTriggered: pMa.pendingSeek = -1 }
            onPendingSeekChanged: if (pendingSeek < 0) fill.settle()
            property var meter: null
            onEntered: meter = Theme.cellsLayer(track)
            function posAt(x) {
                const span = root.spanNow()
                if (span <= 0) return 0
                const c = Theme.cellsAt(meter, x)
                return (c >= 0 ? c : Math.max(0, Math.min(1, (x - root.inset) / Math.max(1, track.width - 2 * root.inset)))) * span
            }
            onPressed: (m) => {
                meter = Theme.cellsLayer(track)
                if (root.spanNow() <= 0) { m.accepted = false; return }
                scrubbing = true; scrubX = m.x; scrubPos = posAt(m.x)
            }
            onPositionChanged: (m) => {
                if (!scrubbing) return
                scrubX = m.x; scrubPos = posAt(m.x)
            }
            onReleased: {
                if (!scrubbing) return
                scrubbing = false
                pendingSeek = scrubPos
                seekTimeout.restart()
                Player.seek(root.placeAt(scrubPos))
            }
            onCanceled: scrubbing = false
        }
    }
}
