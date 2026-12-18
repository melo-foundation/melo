import QtQuick
import QtQuick.Effects
import QtQuick.Shapes
import Melo 1.0
import ".."
import "../.."
import "../overlay.js" as Overlay
import "sleeve.js" as Sleeve
import "../downloads.js" as Dl
import "timelinks.js" as TL

Item {
    id: s
    property var np
    clip: true

    readonly property bool shaderOk: (typeof MELO_HAS_GL !== "undefined") && MELO_HAS_GL

    readonly property bool loading: !PlayerState.hasTrack

    property real phase: 0
    property bool live: false
    Behavior on phase {
        enabled: !s.live
        NumberAnimation { duration: 640; easing.type: Easing.InOutCubic }
    }

    readonly property real away: 1 - Math.abs(2 * (phase - Math.floor(phase)) - 1)
    readonly property bool blurring: away > 0.02
    function settle() { live = false; phase = Math.round(phase) }
    onAwayChanged: if (away > 0.06 && np && np.showWords) np.showWords = false
    function stepBy(dy) {
        if (Math.abs(phase - Math.round(phase)) > 0.02) return
        const at = Math.round(phase)
        phase = dy < 0 ? Math.min(2, at + 1) : Math.max(0, at - 1)
    }
    readonly property real p: Math.min(1, phase)
    readonly property real q: Math.max(0, Math.min(1, phase - 1))
    function lerp(a, b) { return a + (b - a) * s.p }
    readonly property real late: Math.max(0, (p - 0.5) / 0.5)
    readonly property real leaving: Math.max(0, 1 - q * 2.2)

    readonly property real sleeveW: Math.min(width * 0.32, height * 0.44, 300)
    readonly property real rigW: sleeveW * 1.6
    readonly property bool stacked: width < GridUi.narrowW
    readonly property real sleeveCover: Sleeve.cover(s.p, s.videoIn)
    property real videoIn: videoSurf.hasFrame && (s.shaderOk || s.p < 0.5) ? 1 : 0
    Behavior on videoIn { enabled: s.settled; NumberAnimation { duration: 300 } }
    property bool settled: false
    Timer { id: settleTimer; interval: 80; onTriggered: s.settled = true }
    onVisibleChanged: { settled = false; if (visible) settleTimer.restart() }
    Component.onCompleted: {
        readVideoFit()
        if (visible) settleTimer.restart()
    }
    property bool overlayForced: false
    readonly property bool clearNow: Overlay.clear(s.videoIn > 0.99, s.p < 0.5 && PlayerState.videoWanted,
                                                   UiActivity.idle, s.overlayForced)
    property bool clearAtPress: false
    Connections {
        target: UiActivity
        function onInputWoke() { s.clearAtPress = s.clearNow; s.overlayForced = false }
    }
    function toggleOverlay() {
        const hidden = s.clearAtPress
        s.overlayForced = Overlay.afterClick(hidden)
        if (hidden) UiActivity.wake()
    }
    property real videoClear: s.clearNow ? 1 : 0
    Behavior on videoClear { NumberAnimation { duration: 400 } }
    readonly property bool hideCursor: s.visible && s.videoClear > 0.99 && videoHover.hovered && UiActivity.idle
    onHideCursorChanged: UiActivity.setWindowCursorHidden(s.Window.window, hideCursor)
    Component.onDestruction: if (hideCursor) UiActivity.setWindowCursorHidden(s.Window.window, false)
    readonly property real pageX: GridUi.padLeft + 34
    readonly property real sleeveX: stacked ? (width - rigW) / 2 : pageX
    readonly property real sleeveY: stacked
        ? GridUi.padTop + 18
        : Math.max(GridUi.padTop + 14,
                   Math.min((height - sleeveW) / 2, height - sleeveW - 150))

    property string videoFit: "fill"
    function readVideoFit() { videoFit = String(Settings.uiGet("videoFit", "fill")) }
    Connections { target: Settings; function onChanged() { s.readVideoFit() } }
    GroundPicture {
        anchors.fill: parent
        visible: videoSurf.opacity > 0.01
        VideoSurface {
            id: videoSurf
            anchors.fill: parent
            fit: s.videoFit
            filter: Theme.mediaVideoCode
            fillMix: Math.min(1, s.p * 2)
            running: s.np.showVideo && PlayerState.hasVideo && s.visible && PlayerState.videoWanted
            frozen: Player.uiFrozen
            opacity: s.videoIn * Theme.videoOpacity
            visible: videoSurf.opacity > 0.01
            layer.enabled: s.shaderOk && visible
            layer.effect: s.shaderOk ? groundBlur : null
            Component {
                id: groundBlur
                MultiEffect { blurEnabled: true; blur: s.p; blurMax: 64; autoPaddingEnabled: false }
            }
            HoverHandler { id: videoHover }
            TapHandler {
                acceptedButtons: Qt.LeftButton
                gesturePolicy: TapHandler.ReleaseWithinBounds
                enabled: s.videoIn > 0.5 && s.p < 0.5
                onTapped: s.toggleOverlay()
            }
            TapHandler {
                acceptedButtons: Qt.RightButton
                enabled: s.videoIn > 0.5 && s.p < 0.5 && s.np.videoMenu !== null
                onTapped: (ev) => {
                    const g = s.mapToItem(null, ev.position.x, ev.position.y)
                    s.np.videoMenu(g.x, g.y)
                }
            }
        }
        Rectangle {
            anchors.fill: parent
            color: Qt.alpha(Theme.page.a > 0.05 ? Theme.page : Theme.window, 1)
            opacity: s.p * 0.75 * s.videoIn * Theme.videoOpacity
            visible: opacity > 0.01
        }
    }

    Repeater {
        model: disc.visible ? 3 : 0
        Rectangle {
            required property int index
            readonly property real k: index + 1
            x: disc.x - k * 1.5
            y: disc.y + k * 3.5
            width: disc.width + k * 3
            height: disc.height + k * 3
            radius: width / 2
            color: Qt.rgba(0, 0, 0, 0.20 - index * 0.055)
        }
    }

    Item {
        id: disc
        width: s.sleeveW * 0.94
        height: width
        readonly property real baseX: s.sleeveX + (classicPane.coverX - s.sleeveX) * s.q
        readonly property real baseY: s.sleeveY + (classicPane.coverY - s.sleeveY) * s.q
        readonly property real tucked: baseX + (s.sleeveW - width) / 2
        readonly property real out: baseX + s.sleeveW * 0.62
        readonly property real emerge: Sleeve.emerge(s.p, s.q)
        x: tucked + (out - tucked) * emerge
        y: baseY + (s.sleeveW - height) / 2
        visible: s.p > 0.3 && emerge > 0.001

        property real spinDeg: 0
        NumberAnimation on spinDeg {
            running: true
            paused: !PlayerState.isPlaying || !disc.visible
            loops: Animation.Infinite
            from: 0; to: 360; duration: 6000
        }

        Rectangle {
            id: discBody
            anchors.fill: parent
            radius: width / 2
            color: "#09090b"
            rotation: disc.spinDeg
            Repeater {
                model: 46
                Rectangle {
                    required property int index
                    readonly property real t: index / 45
                    anchors.centerIn: parent
                    width: parent.width * (0.96 - t * 0.52)
                    height: width
                    radius: width / 2
                    color: "transparent"
                    border.width: 1
                    border.color: (index % 12 === 4) ? Qt.rgba(1, 1, 1, 0.10)
                                                     : Qt.rgba(1, 1, 1, 0.032)
                }
            }

            Shape {
                id: groove
                anchors.fill: parent
                preferredRendererType: Shape.CurveRenderer
                readonly property real r: disc.width / 2
                visible: r >= 8
                transform: Scale { xScale: groove.r; yScale: groove.r }
                ShapePath {
                    strokeColor: Qt.rgba(1, 1, 1, 0.042)
                    strokeWidth: 1 / Math.max(1, groove.r)
                    fillColor: "transparent"
                    PathPolyline {
                        path: {
                            const r0 = 0.44, r1 = 0.955
                            const turns = 46
                            const steps = turns * 36
                            const pts = []
                            for (let i = 0; i <= steps; i++) {
                                const f = i / steps
                                const th = f * turns * 2 * Math.PI
                                const rr = r1 - (r1 - r0) * f
                                pts.push(Qt.point(1 + rr * Math.cos(th),
                                                  1 + rr * Math.sin(th)))
                            }
                            return pts
                        }
                    }
                }
            }

            ShaderEffect {
                visible: s.shaderOk
                anchors.fill: parent
                rotation: -disc.spinDeg
                fragmentShader: Qt.resolvedUrl("vinyl.frag.qsb")
                blending: true
                property real spin: disc.spinDeg * Math.PI / 180
                property real lightAngle: -140 * Math.PI / 180
                property real pitch: 34.0
                property real gain: 0.22
                property real specExp: 13
                property real grooveAmt: 0.25
                property real fresnel: 0.70
                property real dust: 0.02
                property real env: 0.48
            }

            Shape {
                visible: !s.shaderOk
                anchors.fill: parent
                preferredRendererType: Shape.CurveRenderer
                ShapePath {
                    strokeColor: Qt.rgba(1, 1, 1, 0.055)
                    strokeWidth: 3.0
                    fillColor: "transparent"
                    capStyle: ShapePath.RoundCap
                    PathAngleArc {
                        centerX: disc.width / 2
                        centerY: disc.height / 2
                        radiusX: disc.width * 0.455
                        radiusY: disc.width * 0.455
                        startAngle: 14
                        sweepAngle: 46
                    }
                }
                ShapePath {
                    strokeColor: Qt.rgba(1, 1, 1, 0.04)
                    strokeWidth: 2.0
                    fillColor: "transparent"
                    capStyle: ShapePath.RoundCap
                    PathAngleArc {
                        centerX: disc.width / 2
                        centerY: disc.height / 2
                        radiusX: disc.width * 0.437
                        radiusY: disc.width * 0.437
                        startAngle: 128
                        sweepAngle: 31
                    }
                }
                ShapePath {
                    strokeColor: Qt.rgba(1, 1, 1, 0.032)
                    strokeWidth: 4.0
                    fillColor: "transparent"
                    capStyle: ShapePath.RoundCap
                    PathAngleArc {
                        centerX: disc.width / 2
                        centerY: disc.height / 2
                        radiusX: disc.width * 0.412
                        radiusY: disc.width * 0.412
                        startAngle: 209
                        sweepAngle: 58
                    }
                }
                ShapePath {
                    strokeColor: Qt.rgba(1, 1, 1, 0.048)
                    strokeWidth: 2.5
                    fillColor: "transparent"
                    capStyle: ShapePath.RoundCap
                    PathAngleArc {
                        centerX: disc.width / 2
                        centerY: disc.height / 2
                        radiusX: disc.width * 0.396
                        radiusY: disc.width * 0.396
                        startAngle: 297
                        sweepAngle: 24
                    }
                }
                ShapePath {
                    strokeColor: Qt.rgba(1, 1, 1, 0.028)
                    strokeWidth: 3.5
                    fillColor: "transparent"
                    capStyle: ShapePath.RoundCap
                    PathAngleArc {
                        centerX: disc.width / 2
                        centerY: disc.height / 2
                        radiusX: disc.width * 0.371
                        radiusY: disc.width * 0.371
                        startAngle: 71
                        sweepAngle: 37
                    }
                }
                ShapePath {
                    strokeColor: Qt.rgba(1, 1, 1, 0.036)
                    strokeWidth: 2.0
                    fillColor: "transparent"
                    capStyle: ShapePath.RoundCap
                    PathAngleArc {
                        centerX: disc.width / 2
                        centerY: disc.height / 2
                        radiusX: disc.width * 0.344
                        radiusY: disc.width * 0.344
                        startAngle: 243
                        sweepAngle: 43
                    }
                }
                ShapePath {
                    strokeColor: Qt.rgba(1, 1, 1, 0.03)
                    strokeWidth: 3.0
                    fillColor: "transparent"
                    capStyle: ShapePath.RoundCap
                    PathAngleArc {
                        centerX: disc.width / 2
                        centerY: disc.height / 2
                        radiusX: disc.width * 0.318
                        radiusY: disc.width * 0.318
                        startAngle: 162
                        sweepAngle: 27
                    }
                }
                ShapePath {
                    strokeColor: Qt.rgba(1, 1, 1, 0.026)
                    strokeWidth: 2.5
                    fillColor: "transparent"
                    capStyle: ShapePath.RoundCap
                    PathAngleArc {
                        centerX: disc.width / 2
                        centerY: disc.height / 2
                        radiusX: disc.width * 0.291
                        radiusY: disc.width * 0.291
                        startAngle: 334
                        sweepAngle: 52
                    }
                }
            }

            Rectangle {
                anchors.centerIn: parent
                width: parent.width * 0.30; height: width
                radius: width / 2
                color: "#1a1a20"
            }
            Image {
                id: labelArt
                source: GridUi.plain(s.np.art, s.np.src)
                asynchronous: true
                visible: false
            }
            Shape {
                id: labelDisc
                objectName: "labelDisc"
                anchors.fill: parent
                visible: labelArt.status === Image.Ready
                opacity: 0.88
                preferredRendererType: Shape.CurveRenderer
                readonly property real d: width * 0.30
                readonly property real dpr: GridUi.dpr > 0 ? GridUi.dpr : 1
                readonly property real sw: Math.max(1, labelArt.sourceSize.width)
                readonly property real sh: Math.max(1, labelArt.sourceSize.height)
                readonly property real k: d / Math.min(sw, sh) * dpr
                ShapePath {
                    strokeWidth: -1
                    fillColor: "#1a1a20"
                    fillItem: labelArt
                    fillTransform: Qt.matrix4x4(labelDisc.k, 0, 0, (labelDisc.width - labelDisc.sw / labelDisc.dpr * labelDisc.k) / 2,
                                                0, labelDisc.k, 0, (labelDisc.height - labelDisc.sh / labelDisc.dpr * labelDisc.k) / 2,
                                                0, 0, 1, 0, 0, 0, 0, 1)
                    PathAngleArc {
                        centerX: labelDisc.width / 2; centerY: labelDisc.height / 2
                        radiusX: labelDisc.d / 2; radiusY: labelDisc.d / 2
                        startAngle: 0; sweepAngle: 360
                    }
                }
            }

            Shape {
                anchors.fill: parent
                preferredRendererType: Shape.CurveRenderer
                ShapePath {
                    strokeColor: "#0c0c0f"
                    strokeWidth: disc.width * 0.068
                    fillColor: "transparent"
                    PathAngleArc {
                        centerX: disc.width / 2; centerY: disc.height / 2
                        radiusX: disc.width * 0.184; radiusY: disc.width * 0.184
                        startAngle: 0; sweepAngle: 360
                    }
                }
            }
            Rectangle {
                anchors.centerIn: parent
                width: parent.width * 0.306; height: width
                radius: width / 2
                color: "transparent"
                border.width: 1
                border.color: Qt.rgba(1, 1, 1, 0.14)
            }
            Rectangle {
                anchors.centerIn: parent
                width: parent.width * 0.340; height: width
                radius: width / 2
                color: "transparent"
                border.width: 1
                border.color: Qt.rgba(Theme.accent.r, Theme.accent.g,
                                      Theme.accent.b, 0.45)
            }
            Rectangle {
                anchors.centerIn: parent
                width: parent.width * 0.034; height: width
                radius: width / 2
                color: "#000000"
            }
        }
        Shape {
            visible: !s.shaderOk
            anchors.fill: parent
            preferredRendererType: Shape.CurveRenderer
            ShapePath {
                strokeWidth: 0
                fillColor: "transparent"
                fillRule: ShapePath.OddEvenFill
                fillGradient: ConicalGradient {
                    centerX: disc.width / 2
                    centerY: disc.height / 2
                    angle: -140
                    GradientStop { position: 0.00; color: "#1affffff" }
                    GradientStop { position: 0.11; color: "#00ffffff" }
                    GradientStop { position: 0.39; color: "#00ffffff" }
                    GradientStop { position: 0.50; color: "#12ffffff" }
                    GradientStop { position: 0.61; color: "#00ffffff" }
                    GradientStop { position: 0.89; color: "#00ffffff" }
                    GradientStop { position: 1.00; color: "#1affffff" }
                }
                PathAngleArc {
                    centerX: disc.width / 2; centerY: disc.height / 2
                    radiusX: disc.width / 2 - 1; radiusY: disc.width / 2 - 1
                    startAngle: 0; sweepAngle: 360
                }
                PathMove { x: disc.width / 2 + disc.width * 0.168; y: disc.height / 2 }
                PathAngleArc {
                    centerX: disc.width / 2; centerY: disc.height / 2
                    radiusX: disc.width * 0.168; radiusY: disc.width * 0.168
                    startAngle: 0; sweepAngle: 360
                }
            }
        }
        Rectangle {
            anchors.fill: parent
            radius: width / 2
            color: "transparent"
            border.width: 1
            border.color: Qt.rgba(1, 1, 1, 0.15)
        }
        Rectangle {
            anchors.fill: parent
            radius: width / 2
            gradient: Gradient {
                orientation: Gradient.Horizontal
                GradientStop { position: 0.00; color: "#73000000" }
                GradientStop { position: 0.22; color: "#26000000" }
                GradientStop { position: 0.48; color: "#00000000" }
                GradientStop { position: 1.00; color: "#00000000" }
            }
        }
    }

    Repeater {
        model: 4
        Rectangle {
            required property int index
            readonly property real k: index + 1
            readonly property real spread: 1.8
            x: artBox.x - k * spread
            y: artBox.y + k * 4
            width: artBox.width + k * spread * 2
            height: artBox.height + k * spread
            radius: artBox.radius + 3
            opacity: s.p
            color: Qt.rgba(0, 0, 0, 0.20 - index * 0.045)
        }
    }

    GroundPicture {
        anchors.fill: parent
        groundOrder: 2
    Rectangle {
        id: artBox
        x: s.lerp(0, s.sleeveX) + (classicPane.coverX - s.sleeveX) * s.q
        y: s.lerp(0, s.sleeveY) + (classicPane.coverY - s.sleeveY) * s.q
        width: s.lerp(s.width, s.sleeveW) + (classicPane.coverW - s.sleeveW) * s.q
        height: s.lerp(s.height, s.sleeveW) + (classicPane.coverW - s.sleeveW) * s.q
        radius: Theme.radii.large * s.q
        color: Qt.alpha(Theme.card, Theme.card.a * s.sleeveCover)
        clip: true
        Skeleton {
            anchors.fill: parent
            radius: artBox.radius
            shimmer: PlayerState.loading || s.loading
            opacity: s.loading ? 1 : s.sleeveCover
            visible: (s.loading || !artImg.shown) && opacity > 0.01
        }
        Image {
            id: artImg
            anchors.fill: parent
            source: GridUi.tone(s.np.art, visible, parent, s.np.src); smooth: !GridUi.cellPictures
            property url readySource: ""
            retainWhileLoading: GridUi.retain || source === readySource
            readonly property bool shown: status === Image.Ready
                || status === Image.Loading && implicitWidth > 0 && retainWhileLoading
            sourceSize: Qt.size(-1, -1)
            Binding on sourceSize {
                when: GridUi.cellPictures && Math.abs(s.phase - Math.round(s.phase)) < 0.001
                value: GridUi.decodeSize(artImg.width, artImg.height, Screen.devicePixelRatio, -1)
                restoreMode: Binding.RestoreNone
            }
            Binding on sourceSize {
                when: !GridUi.cellPictures
                value: Qt.size(-1, -1)
                restoreMode: Binding.RestoreNone
            }
            fillMode: Image.PreserveAspectCrop
            asynchronous: true
            opacity: shown ? s.sleeveCover : 0
            onStatusChanged: if (status === Image.Ready || status === Image.Error) {
                if (status === Image.Ready) readySource = source
                console.info("[np-art] poster", status === Image.Ready ? "ready" : "error", source,
                             sourceSize.width + "x" + sourceSize.height, "box",
                             Math.round(width * Screen.devicePixelRatio) + "x" + Math.round(height * Screen.devicePixelRatio))
            }
        }
        Image {
            anchors.fill: parent
            readonly property bool waiting: s.np.lowArt.length > 0 && artImg.status !== Image.Ready
                                            && artImg.readySource !== artImg.source
            source: waiting ? GridUi.tone(s.np.lowArt, visible, parent, s.np.src) : ""
            smooth: !GridUi.cellPictures
            fillMode: Image.PreserveAspectCrop
            asynchronous: true
            visible: waiting && status === Image.Ready
            opacity: s.sleeveCover
        }
        Item {
            anchors.fill: parent
            opacity: s.p
            visible: opacity > 0.01 && !s.loading

            Rectangle {
                anchors.fill: parent
                rotation: 18
                gradient: Gradient {
                    GradientStop { position: 0.00; color: "#00ffffff" }
                    GradientStop { position: 0.30; color: "#0dffffff" }
                    GradientStop { position: 0.44; color: "#00ffffff" }
                    GradientStop { position: 1.00; color: "#00ffffff" }
                }
            }
            Rectangle {
                anchors.fill: parent
                gradient: Gradient {
                    GradientStop { position: 0.00; color: "#2b000000" }
                    GradientStop { position: 0.22; color: "#00000000" }
                    GradientStop { position: 0.80; color: "#00000000" }
                    GradientStop { position: 1.00; color: "#3d000000" }
                }
            }
            Rectangle {
                anchors { left: parent.left; top: parent.top; bottom: parent.bottom }
                width: parent.width * 0.055
                gradient: Gradient {
                    orientation: Gradient.Horizontal
                    GradientStop { position: 0.00; color: "#59000000" }
                    GradientStop { position: 0.55; color: "#1a000000" }
                    GradientStop { position: 0.80; color: "#14ffffff" }
                    GradientStop { position: 1.00; color: "#00ffffff" }
                }
            }
            Rectangle {
                anchors { right: parent.right; top: parent.top; bottom: parent.bottom }
                width: parent.width * 0.085
                gradient: Gradient {
                    orientation: Gradient.Horizontal
                    GradientStop { position: 0.00; color: "#00000000" }
                    GradientStop { position: 0.70; color: "#40000000" }
                    GradientStop { position: 1.00; color: "#8c000000" }
                }
            }
            Rectangle { width: parent.width; height: 1; anchors.top: parent.top
                        color: Qt.rgba(1, 1, 1, 0.18) }
            Rectangle { width: parent.width; height: 1; anchors.bottom: parent.bottom
                        color: Qt.rgba(0, 0, 0, 0.70) }
        }

    }
    }

    readonly property real bigPx: width > 900 ? 52 : 32
    readonly property real curPx: lerp(bigPx, 22) - 3 * q
    readonly property real stage1Y: sleeveY + sleeveW + 26
    readonly property real swapW: 0.6
    function swapAt(t) {
        return Math.max(0, Math.min(1, (t - (0.5 - swapW / 2)) / swapW))
    }
    readonly property real swap01: swapAt(p)
    readonly property real handover: swapAt(q)

    readonly property real classicTextX: classicPane.metaX
        + (classicPane.metaW - classic.titleW) / 2
    readonly property real headX: lerp(pageX, sleeveX)
    readonly property real textTargetX: headX + (classicTextX - headX) * q

    component TypeBlock: Item {
        id: tb
        property real px: 22
        property real subPx: 13
        property real boxW: 200
        property int align: Text.AlignLeft
        property real subCentre: 0
        property bool showMeta: false
        readonly property Item wordBackdrop: Theme.backdrop
        readonly property real k: s.curPx / px
        readonly property NameSwap titleSwap: NameSwap { label: title; text: s.np.title }
        readonly property NameSwap subSwap: NameSwap { label: sub; text: s.np.shownChannel }
        readonly property real titleTop: title.y
        readonly property real titleW: title.contentW
        readonly property real textX: align === Text.AlignHCenter
            ? x + (boxW - titleW) / 2 * k : x
        transformOrigin: Item.TopLeft
        scale: k
        width: boxW
        height: sub.y + sub.height
        visible: opacity > 0.01
        layer.enabled: s.blurring
        layer.effect: MultiEffect { blurEnabled: true; blur: s.away; blurMax: 24 }

        Surface {
            objectName: "npPlate"
            readonly property string themeScope: "np.plate"
            readonly property string themeLabel: "Words plate"
            visible: Theme.npPlates
            readonly property real w: Math.min(parent.boxW, Math.max(parent.titleW, sub.width, meta.visible ? meta.implicitWidth : 0))
            x: (parent.align === Text.AlignHCenter ? (parent.boxW - w) / 2 : 0) - Theme.npPlatePad
            y: -Theme.npPlatePad
            width: w + 2 * Theme.npPlatePad
            height: sub.y + sub.height + 2 * Theme.npPlatePad
            role: "window"
        }

        ScrollText {
            font.capitalization: Theme.contentCaps
            id: meta
            readonly property string themeScope: "np.details"
            readonly property string themeLabel: "Track details"
            keepTwin: true
            width: parent.width
            horizontalAlignment: parent.align
            visible: parent.showMeta && text.length > 0
            text: s.np.metaLine
            ink: "textOverArt"
            backdrop: parent.wordBackdrop
            opacity: 0.8
            tip: true
            font { pixelSize: Theme.fs(11); family: Theme.fontFamily; weight: Theme.weightBase; letterSpacing: 0.6 }
        }
        ScrollText {
            id: title
            readonly property string themeScope: "np.title"
            readonly property string themeLabel: "Track title"
            keepTwin: true
            backdrop: parent.wordBackdrop
            y: meta.visible ? meta.implicitHeight + 6 : 0
            width: parent.width
            maxLines: 2
            lineHeight: 1.04
            horizontalAlignment: parent.align
            text: parent.titleSwap.shown
            ink: "textOverArt"
            font { pixelSize: Theme.fs(parent.px, "npTitle"); family: Theme.fontFamily; capitalization: Theme.step("npTitle@" + parent.px).caps
                   weight: Theme.fw(Theme.weightBold, "npTitle@" + parent.px)
                   letterSpacing: -0.023 * parent.px }
        }
        ScrollText {
            id: sub
            readonly property string themeScope: "np.artist"
            readonly property string themeLabel: "Artist"
            readonly property real titleLeft: parent.align === Text.AlignHCenter
                                              ? (parent.boxW - parent.titleW) / 2 : 0
            y: title.y + title.height + 4
            x: Math.max(0, titleLeft + (parent.titleW - width) / 2 * parent.subCentre)
            width: Math.min(implicitWidth, parent.boxW)
            text: parent.subSwap.shown
            Behavior on y {
                enabled: tb.titleSwap.running
                NumberAnimation { duration: Theme.motionSwap; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier }
            }
            onTextChanged: function() { Dl.pulse(sub, sub.text) }
            Component.onCompleted: if (text.charAt(0) === "\u2060") Dl.pulse(sub, text)
            ink: "textOverArt"
            backdrop: parent.wordBackdrop
            opacity: 0.8
            tip: true
            step: Theme.typeOn ? "npArtist@" + parent.subPx : ""; font { pixelSize: Theme.fs(parent.subPx, "npArtist"); family: Theme.fontFamily; weight: Theme.fw(Theme.weightBase, "npArtist@" + parent.subPx) }
        }

    }

    readonly property real anchorY:
        lerp(s.height - GridUi.padBottom - 24 - (poster.height - poster.titleTop) * poster.k, stage1Y)
        + (classicPane.metaY - stage1Y) * q

    TypeBlock {
        id: poster
        px: s.bigPx
        subPx: 16
        boxW: s.stacked ? s.width - 2 * s.pageX : Math.max(160, side.x - s.headX - 24)
        showMeta: true
        x: s.headX
        y: s.anchorY - titleTop * k
        opacity: (1 - s.swap01) * (1 - s.videoClear)
    }
    TypeBlock {
        id: record
        px: 22
        subPx: 13
        subCentre: s.q
        boxW: Math.max(160, Math.min(s.width - s.sleeveX - GridUi.padRight - 30, 460,
                                     s.stacked ? Infinity : side.x - s.headX - 24))
        x: s.textTargetX
        y: s.anchorY - titleTop * k
        opacity: s.swap01 * (1 - s.handover)
    }
    TypeBlock {
        id: classic
        px: 19
        subPx: 14
        subCentre: 1
        boxW: classicPane.metaW
        align: Text.AlignHCenter
        x: s.textTargetX - (boxW - titleW) / 2 * k
        y: s.anchorY - titleTop * k
        opacity: s.handover
    }

    Item {
        id: side
        x: s.stacked ? GridUi.padLeft + 14 : s.sleeveX + s.rigW + 46
        y: s.stacked ? s.anchorY + record.height * record.k + 22 : GridUi.padTop + 36
        width: s.stacked ? s.width - 2 * (GridUi.padLeft + 14)
                         : s.width - x - GridUi.padRight - 30
        height: s.height - y - GridUi.padBottom - 20
        opacity: s.late * s.leaving
        visible: opacity > 0.01 && width > 150 && height > 80

        Surface {
            objectName: "npColumnPlate"
            readonly property string themeScope: "np.columnPlate"
            readonly property string themeLabel: "Column plate"
            visible: Theme.npPlates
            x: -Theme.npPlatePad
            y: -Theme.npPlatePad
            width: parent.width + 2 * Theme.npPlatePad
            height: sideBody.y + (s.np.tab === 1 ? sideBody.height : Math.min(infoCol.implicitHeight, sideBody.height))
                    + 2 * Theme.npPlatePad
            role: "window"
        }
        NpToggle { id: sideToggle; np: s.np }
        SelectTab {
            id: sideVideo
            readonly property string themeScope: "np.video"
            x: sideToggle.width + Theme.gap(10)
            y: (sideToggle.height - height) / 2
            height: line ? sideToggle.height : sideToggle.height - 8
            style: Theme.toggles === "segment" ? "pill" : Theme.toggles
            active: s.np.showVideo
            loading: s.np.showVideo && (PlayerState.videoPending || PlayerState.loading) && !PlayerState.hasVideo
            hover: sideVideoMa.containsMouse; pressed: sideVideoMa.pressed
            label: "Video"
            fontSize: 11
            weight: Theme.weightMedium
            width: implicitWidth
            textOpacity: s.np.showVideo && !PlayerState.hasVideo && !PlayerState.videoPending && !PlayerState.loading ? 0.45 : 1
            visible: PlayerState.videoSupported
            MouseArea {
                id: sideVideoMa
                anchors.fill: parent
                hoverEnabled: true
                onClicked: s.np.showVideo = !s.np.showVideo
            }
        }
        Item {
            id: sideBody
            y: sideToggle.height + 20
            width: parent.width
            height: parent.height - y

            Flickable {
                id: infoFlick
                anchors.fill: parent
                visible: s.np.tab === 0
                contentHeight: infoCol.implicitHeight
                clip: true
                WheelScroll { target: infoFlick; chain: s.stepBy }
                Column {
                    id: infoCol
                    width: infoFlick.width
                    spacing: 18
                    NpFacts { np: s.np; width: parent.width; loading: s.loading }
                    Column {
                        visible: s.loading
                        width: parent.width
                        spacing: 7
                        Repeater {
                            model: 4
                            Skeleton {
                                required property int index
                                width: parent.width * [0.94, 0.88, 0.96, 0.52][index]
                                height: 9
                                radius: 3
                            }
                        }
                    }
                    InkText {
                        font.capitalization: Theme.contentCaps
                        readonly property string themeScope: "np.description"
                        readonly property string themeLabel: "Description"
                        width: parent.width
                        visible: !s.loading && text.length > 0
                        wrapMode: Text.Wrap
                        lineHeight: 1.45
                        textFormat: Text.StyledText
                        linkColor: Theme.link
                        text: TL.linkTimes(s.np.description, PlayerState.duration)
                        onLinkActivated: (link) => { const t = TL.seconds(link); if (t >= 0) Player.seek(t) }
                        property bool overLink: false
                        onLinkHovered: (link) => overLink = link.length > 0
                        ink: "text"
                        font { pixelSize: Theme.fs(12); family: Theme.fontFamily; weight: Theme.weightBase }
                        HoverHandler { cursorShape: parent.overLink ? Qt.PointingHandCursor : Qt.ArrowCursor }
                    }
                }
            }
            NpWords {
                anchors.fill: parent
                visible: s.np.tab === 1
                np: s.np
                fontSize: 16
                chain: s.stepBy
            }
            InkText {
                readonly property string themeScope: "np.noLyrics"
                readonly property string themeLabel: "No lyrics message"
                visible: s.np.tab === 1 && !s.np.loading && s.np.emptyBody.length > 0
                text: s.np.emptyBody
                ink: Theme.emptyInk.length ? Theme.emptyInk : "text"
                step: Theme.stepSet("placeholder") ? "placeholder@13" : ""
                font { pixelSize: Theme.stepSet("placeholder") ? Theme.fs(13, "placeholder") : Theme.fs(13); family: Theme.fontFamily
                       weight: Theme.stepSet("placeholder") ? Theme.fw(Theme.weightBase, "placeholder@13") : Theme.weightBase }
            }
            Spinner { running: s.np.tab === 1 && s.np.loading }
        }
    }

    readonly property real atEnds: Math.max(Math.max(0, 1 - p / 0.3),
                                            Math.max(0, (q - 0.7) / 0.3))

    readonly property real posterWords: Math.max(0, 1 - p / 0.3) * (1 - q)
                                        * (np.showWords ? 1 : 0)
    PosterWords {
        anchors.fill: parent
        np: s.np
        titleTop: s.anchorY
        opacity: s.posterWords * (s.np.hasWords ? 1 : 0)
        visible: opacity > 0.01
    }

    Surface {
        objectName: "npTogglePlate"
        readonly property string themeScope: "np.togglePlate"
        readonly property string themeLabel: "Toggles plate"
        visible: Theme.npPlates && (wordsBtn.visible || videoBtn.visible) && !wordsBtn.ringed
        opacity: s.atEnds * (1 - s.videoClear)
        readonly property Item first: wordsBtn.visible ? wordsBtn : videoBtn
        readonly property Item last: videoBtn.visible ? videoBtn : wordsBtn
        x: first.x - Theme.npPlatePad
        y: first.y - Theme.npPlatePad / 2
        width: last.x + last.width - first.x + 2 * Theme.npPlatePad
        height: first.height + Theme.npPlatePad
        role: "window"
    }
    SelectTab {
        id: wordsBtn
        readonly property string themeScope: "np.lyrics"
        readonly property string themeLabel: "Lyrics"
        x: s.pageX
        y: 26
        height: 30
        style: Theme.toggles === "segment" ? "pill" : Theme.toggles
        active: s.np.showWords
        hover: wordsMa.containsMouse; pressed: wordsMa.pressed
        loading: s.np.loading
        label: s.np.noLyrics ? "No lyrics" : "Lyrics"
        fontSize: 11
        weight: Theme.weightMedium
        width: implicitWidth
        opacity: s.atEnds * (1 - s.videoClear)
        textOpacity: s.np.noLyrics ? 0.45 : 1
        visible: opacity > 0.01 && s.np.vid.length > 0
        MouseArea {
            id: wordsMa
            anchors.fill: parent
            hoverEnabled: true
            enabled: !s.np.noLyrics
            onClicked: s.np.showWords = !s.np.showWords
        }
    }

    SelectTab {
        id: videoBtn
        readonly property string themeScope: "np.video"
        x: wordsBtn.visible ? wordsBtn.x + wordsBtn.width + Theme.gap(6) : s.pageX
        y: 26
        height: 30
        style: Theme.toggles === "segment" ? "pill" : Theme.toggles
        active: s.np.showVideo
        loading: s.np.showVideo && (PlayerState.videoPending || PlayerState.loading) && !PlayerState.hasVideo
        hover: videoMa.containsMouse; pressed: videoMa.pressed
        label: "Video"
        fontSize: 11
        weight: Theme.weightMedium
        width: implicitWidth
        opacity: s.atEnds * (1 - s.videoClear)
        textOpacity: s.np.showVideo && !PlayerState.hasVideo && !PlayerState.videoPending && !PlayerState.loading ? 0.45 : 1
        visible: opacity > 0.01 && s.np.vid.length > 0 && PlayerState.videoSupported
        MouseArea {
            id: videoMa
            anchors.fill: parent
            hoverEnabled: true
            onClicked: s.np.showVideo = !s.np.showVideo
        }
    }

    property point sceneAt: Qt.point(0, 0)
    Connections {
        target: Theme.npPlates && morePlate.visible && typeof FrameClock !== "undefined" ? FrameClock : null
        function onSyncing() {
            const q = s.mapToItem(null, 0, 0)
            if (q.x !== s.sceneAt.x || q.y !== s.sceneAt.y) s.sceneAt = q
        }
    }
    function devicePx(v, o) { const d = Screen.devicePixelRatio; return Math.round((v + o) * d) / d - o }
    Surface {
        id: morePlate
        objectName: "npMorePlate"
        readonly property string themeScope: "np.morePlate"
        readonly property string themeLabel: "Arrow plate"
        visible: Theme.npPlates && s.moreShown > 0.044
        opacity: s.moreShown
        width: 30
        height: 30
        x: s.devicePx(s.width - 18 - width, s.sceneAt.x)
        y: s.devicePx((s.height - height) / 2, s.sceneAt.y)
        role: "window"
    }
    component InkOutline: Shape {
        property string t
        visible: false
        ShapePath { fillColor: "black"; strokeColor: "transparent"; PathText { text: Theme.npPlates ? t : ""; font: more.font } }
    }
    InkOutline { id: inkCap; t: "H" }
    InkOutline { id: inkCapUnder; t: "H_" }
    InkOutline { id: inkMoreUnder; t: more.text + "_" }
    InkOutline { id: inkMore; t: more.text }
    QtObject {
        id: moreInk
        readonly property real top: inkMoreUnder.boundingRect.height - (inkCapUnder.boundingRect.height - inkCap.boundingRect.height)
        readonly property real cx: inkMore.boundingRect.x + inkMore.boundingRect.width / 2
        readonly property real cy: inkMore.boundingRect.height / 2 - top
    }
    readonly property real moreShown: (1 - s.p) * (1 - s.q) * (1 - s.videoClear)
    readonly property string moreKeyInk: {
        const st = Theme.toggles === "segment" ? "pill" : Theme.toggles
        return st === "bracket" ? "link" : st === "pill" ? "textOnButton" : Theme.btnInk("textDim", st === "button")
    }
    Shape {
        objectName: "npMoreArrow"
        readonly property string themeScope: "np.more"
        readonly property string themeLabel: "Classic page arrow"
        visible: morePlate.visible
        opacity: s.moreShown
        preferredRendererType: Shape.CurveRenderer
        ShapePath {
            fillColor: Theme.inkColour(s.moreKeyInk)
            strokeColor: "transparent"
            fillRule: ShapePath.WindingFill
            PathText {
                x: morePlate.x + morePlate.width / 2 - moreInk.cx
                y: morePlate.y + (morePlate.height - inkMore.boundingRect.height) / 2
                text: Theme.npPlates ? more.text : ""
                font: more.font
            }
        }
    }
    InkText {
        id: more
        readonly property string themeScope: "np.more"
        readonly property string themeLabel: "Classic page arrow"
        anchors.right: parent.right
        anchors.rightMargin: 26
        anchors.verticalCenter: parent.verticalCenter
        opacity: s.moreShown * 0.45
        visible: !Theme.npPlates && opacity > 0.02
        text: Theme.mark("back")
        ink: "textOverArt"
        font { pixelSize: Theme.fs(30); family: Theme.fontFamily; weight: Theme.weightBase }
    }

    Classic {
        id: classicPane
        np: s.np
        width: s.width
        height: s.height
        coverVisible: false
        metaVisible: false
        opacity: s.handover
        visible: opacity > 0.01
    }

    DragHandler {
        target: null
        enabled: !Theme.arranging
        xAxis.enabled: true
        yAxis.enabled: false
        property real from: 0
        onActiveChanged: {
            if (active) { s.live = true; from = s.phase }
            else s.settle()
        }
        onTranslationChanged: if (active)
            s.phase = Math.max(0, Math.min(2, from - translation.x / (s.width * 0.55)))
    }
    WheelHandler {
        acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
        enabled: !Theme.arranging && Math.abs(s.phase - Math.round(s.phase)) < 0.02
        onWheel: (e) => s.stepBy(e.angleDelta.y !== 0 ? e.angleDelta.y : -e.angleDelta.x)
    }
}
