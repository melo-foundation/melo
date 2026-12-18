import QtQuick
import QtQuick.Effects
import QtQuick.Window
import Melo 1.0
import ".."
import "bgcontrols.js" as Bg

Item {
    id: root
    property var stored: Theme.background
    readonly property string configKey: JSON.stringify(Bg.resolve(stored || ({ type: "none" }),
                                                                  Theme.backgroundColours, Theme.bgLive))
    readonly property var config: JSON.parse(configKey)
    readonly property string type: config.type || "none"
    readonly property real bgOpacity: config.opacity !== undefined ? config.opacity : 1
    readonly property bool shown: bgOpacity > 0.001
    readonly property real bgBlur: config.blur !== undefined ? config.blur : 0

    readonly property real _blurRefPx: 1080
    readonly property real blurWantPx: {
        if (bgBlur <= 0) return 0
        const shortest = Math.min(Math.max(1, renderW), Math.max(1, renderH))
        return Math.max(1, bgBlur * shortest / _blurRefPx)
    }

    readonly property var opts: config.options || ({})
    property bool miniMode: false
    property bool hold: false
    readonly property bool drawn: shown && type !== "none"
    property real cornerTop: 0
    property real cornerBottom: 0
    property real renderW: width
    property real renderH: height
    property real renderX: 0
    property real renderY: 0
    readonly property bool _perMode: config.perModePosition === true && miniMode
    readonly property real cfgScale: _perMode ? (config.miniScale !== undefined ? config.miniScale : 1)
                                              : (config.scale !== undefined ? config.scale : 1)
    readonly property real cfgPosX: _perMode ? (config.miniPositionX !== undefined ? config.miniPositionX : 0)
                                             : (config.positionX !== undefined ? config.positionX : 0)
    readonly property real cfgPosY: _perMode ? (config.miniPositionY !== undefined ? config.miniPositionY : 0)
                                             : (config.positionY !== undefined ? config.positionY : 0)
    readonly property real cfgCropX: _perMode ? (config.miniCropX !== undefined ? config.miniCropX : 0.5)
                                              : (config.cropX !== undefined ? config.cropX : 0.5)
    readonly property real cfgCropY: _perMode ? (config.miniCropY !== undefined ? config.miniCropY : 0.5)
                                              : (config.cropY !== undefined ? config.cropY : 0.5)
    function cropOffset(box, drawn, point) {
        const over = box - drawn
        return Math.max(Math.min(0, over),
               Math.min(Math.max(0, over), box / 2 - point * drawn))
    }
    clip: true

    readonly property real focusX: 0.5 - cfgPosX
    readonly property real focusY: 0.5 - cfgPosY

    Item {
        id: imgBox
        x: root.renderX; y: root.renderY; width: root.renderW; height: root.renderH
        transform: [
            Scale { origin.x: root.focusX * imgBox.width; origin.y: root.focusY * imgBox.height
                    xScale: root.cfgScale; yScale: root.cfgScale },
            Translate { x: root.cfgPosX * imgBox.width; y: root.cfgPosY * imgBox.height }
        ]
        visible: root.type === "image" && img.source !== "" && root.shown
        opacity: root.bgOpacity

        Item {
            id: imgCrop
            anchors.fill: parent
            clip: true
            readonly property real srcW: Math.max(1, img.sourceSize.width)
            readonly property real srcH: Math.max(1, img.sourceSize.height)
            readonly property real coverScale: root.config.size === "contain"
                ? Math.min(width / srcW, height / srcH)
                : Math.max(width / srcW, height / srcH)
            readonly property bool stretch: root.config.size === "stretch"
            readonly property real drawW: stretch ? width : srcW * coverScale
            readonly property real drawH: stretch ? height : srcH * coverScale
            layer.enabled: imgBox.smallBlur
            layer.effect: MultiEffect {
                blurEnabled: true
                blur: 1.0
                blurMax: Math.max(2, Math.min(64, Math.round(root.blurWantPx)))
            }
            Image {
                id: img
                readonly property string wanted: root.type === "image" && root.config.src
                    ? Theme.picture(root.config.src, Window.window ? Window.window.devicePixelRatio : 1) : ""
                readonly property var anim: wanted.length && typeof AnimatedImages !== "undefined" && AnimatedImages
                                            ? AnimatedImages.track(wanted) : null
                readonly property bool showing: root.visible && root.shown && !root.hold && Window.window !== null
                                                && Window.window.visible && Window.window.visibility !== Window.Minimized
                onShowingChanged: if (anim) anim.use(this, showing)
                onAnimChanged: if (anim) anim.use(this, showing); else if (typeof AnimatedImages !== "undefined" && AnimatedImages) AnimatedImages.drop(this)
                Component.onDestruction: if (anim) anim.drop(this)
                readonly property string shown: anim ? anim.source : wanted
                function request() {
                    asynchronous = shown.indexOf("image://anim/") !== 0 && !(anim && anim.moves)
                    source = shown
                }
                onShownChanged: request()
                Component.onCompleted: request()
                width: imgCrop.drawW
                height: imgCrop.drawH
                fillMode: Image.Stretch
                x: root.cropOffset(imgCrop.width, width, root.cfgCropX)
                y: root.cropOffset(imgCrop.height, height, root.cfgCropY)
                cache: true
                smooth: root.config.pixels !== "sharp"
            }
        }
        readonly property real kSmallBlur: 64
        readonly property bool wantBlur:
            (typeof MELO_HAS_GL === "undefined" || MELO_HAS_GL) && root.blurWantPx > 0.5
        readonly property bool smallBlur: wantBlur && root.blurWantPx <= kSmallBlur

        KawaseBlur {
            id: imgBlur
            anchors.fill: parent
            sourceItem: imgCrop
            radius: (imgBox.wantBlur && !imgBox.smallBlur)
                    ? root.blurWantPx * (43 / 64) : 0
        }
    }

    Rectangle {
        id: grad
        x: root.renderX; y: root.renderY; width: root.renderW; height: root.renderH
        transform: [
            Scale { origin.x: root.focusX * grad.width; origin.y: root.focusY * grad.height
                    xScale: root.cfgScale; yScale: root.cfgScale },
            Translate { x: root.cfgPosX * grad.width; y: root.cfgPosY * grad.height }
        ]
        visible: root.type === "gradient" && root.shown
        opacity: root.bgOpacity
        gradient: Gradient {
            orientation: root.gradParsed.vertical ? Gradient.Vertical : Gradient.Horizontal
            GradientStop { position: root.gradStop(0).pos; color: root.gradStop(0).color }
            GradientStop { position: root.gradStop(1).pos; color: root.gradStop(1).color }
            GradientStop { position: root.gradStop(2).pos; color: root.gradStop(2).color }
            GradientStop { position: root.gradStop(3).pos; color: root.gradStop(3).color }
            GradientStop { position: root.gradStop(4).pos; color: root.gradStop(4).color }
            GradientStop { position: root.gradStop(5).pos; color: root.gradStop(5).color }
        }
    }
    readonly property var gradParsed: type === "gradient" ? parseCssGradient(String(config.gradient || ""))
                                                           : ({ vertical: true, stops: [{ pos: 0, color: "#000000" }] })
    function gradStop(i) {
        const st = gradParsed.stops
        return st[Math.min(i, st.length - 1)]
    }

    function parseCssGradient(s) {
        const inner = s.replace(/^.*linear-gradient\(/i, "").replace(/\)\s*$/, "")
        const parts = splitTopLevel(inner)
        let vertical = true
        let start = 0
        if (parts.length && /deg|to /i.test(parts[0])) {
            const m = parts[0].match(/([\d.]+)deg/)
            const deg = m ? Number(m[1]) : 180
            vertical = !(deg > 45 && deg < 135)
            start = 1
        }
        const cs = parts.slice(start)
        const stops = []
        for (let i = 0; i < cs.length; i++) {
            const t = cs[i].trim()
            const pm = t.match(/(-?[\d.]+)%/)
            const color = t.replace(/\s*-?[\d.]+%\s*/, "").trim()
            const pos = pm ? Number(pm[1]) / 100 : (cs.length > 1 ? i / (cs.length - 1) : 0)
            if (color) stops.push({ pos: Math.max(0, Math.min(1, pos)), color: color })
        }
        if (!stops.length) stops.push({ pos: 0, color: "#000000" }, { pos: 1, color: "#111111" })
        return { vertical: vertical, stops: stops }
    }
    function splitTopLevel(s) {
        const out = []; let depth = 0, cur = ""
        for (const ch of s) {
            if (ch === "(") depth++
            else if (ch === ")") depth--
            if (ch === "," && depth === 0) { out.push(cur); cur = "" }
            else cur += ch
        }
        if (cur.trim()) out.push(cur)
        return out
    }

    readonly property var animatedTypes: ["orbs","waves","aurora","mesh","bokeh","particles","starfield",
                                          "vis-bars","vis-radial","vis-oscilloscope"]
    readonly property bool animated: animatedTypes.indexOf(type) >= 0
    readonly property var shaderTypes: ["orbs","aurora","mesh","bokeh"]
    readonly property bool shaderType: shaderTypes.indexOf(type) >= 0
    readonly property var paintedTypes: ["waves", "starfield", "vis-bars", "vis-radial", "vis-oscilloscope"]

    property real tNow: 0
    readonly property bool ticking: root.shaderType && root.shown && root.visible && !root.hold && Bg.moves(root.config)
    onTickingChanged: {
        if (BgClock.clocked) AnimClock.use(root, ticking)
        if (ticking) root.tNow = BgClock.now()
    }
    Connections {
        target: root.ticking && BgClock.clocked ? AnimClock : null
        function onTick() { root.tNow = BgClock.now() }
    }
    Timer {
        interval: 33; repeat: true
        running: root.ticking && !BgClock.clocked
        onTriggered: root.tNow = BgClock.now()
    }
    function bgColors(def) {
        return String(root.opts.colors || def).split(",")
            .map((s) => s.trim()).filter((s) => s.length > 0)
    }
    function colAt(arr, i) { return i < arr.length ? arr[i] : "transparent" }
    function optN(name, def) {
        const v = Number(root.opts[name])
        return isNaN(v) ? def : v
    }

    Loader {
        x: root.renderX; y: root.renderY; width: root.renderW; height: root.renderH
        transform: [
            Scale { origin.x: root.renderW/2; origin.y: root.renderH/2
                    xScale: root.cfgScale; yScale: root.cfgScale },
            Translate { x: root.cfgPosX * root.renderW; y: root.cfgPosY * root.renderH }
        ]
        opacity: root.bgOpacity
        visible: root.shown
        active: root.shaderType
        sourceComponent: root.type === "orbs" ? orbsComp
                       : root.type === "aurora" ? auroraComp
                       : root.type === "mesh" ? meshComp : bokehComp
    }
    component BgShader: ShaderEffect {
        anchors.fill: parent
        property real time: root.tNow
        property real resW: root.renderW
        property real resH: root.renderH
        readonly property string scaleMode: String(root.opts.scaleMode || "classic")
        readonly property real areaRatio: (root.renderW * root.renderH) / 2073600
        function effCount(base) {
            return (scaleMode === "size" || scaleMode === "off") ? base
                 : Math.max(1, Math.round(base * Math.sqrt(areaRatio)))
        }
        property var pal: []
        property int nColors: pal.length
        property color c0: root.colAt(pal, 0)
        property color c1: root.colAt(pal, 1)
        property color c2: root.colAt(pal, 2)
        property color c3: root.colAt(pal, 3)
        property color c4: root.colAt(pal, 4)
        property color c5: root.colAt(pal, 5)
        property color c6: root.colAt(pal, 6)
        property color c7: root.colAt(pal, 7)
    }
    Component {
        id: orbsComp
        BgShader {
            fragmentShader: Qt.resolvedUrl("../shaders/orbs.frag.qsb")
            pal: root.bgColors("#cc3333,#4a9eff,#4daa5c,#e06088")
            property real speed: root.optN("speed", 1) * 0.2
            property real count: root.optN("count", 8)
            property real minSize: root.optN("minSize", 60)
            property real maxSize: root.optN("maxSize", 200)
            property real ss: (scaleMode === "count" || scaleMode === "off")
                              ? 1 : Math.pow(areaRatio, 0.25)
            property real n: effCount(count)
        }
    }
    Component {
        id: auroraComp
        BgShader {
            fragmentShader: Qt.resolvedUrl("../shaders/aurora.frag.qsb")
            pal: root.bgColors("#00ff88,#4a9eff,#cc3333,#e06088")
            property real speed: root.optN("speed", 1) * 0.2
            property real bands: root.optN("bands", 4)
            property real intensity: root.optN("intensity", 0.6)
        }
    }
    Component {
        id: meshComp
        BgShader {
            fragmentShader: Qt.resolvedUrl("../shaders/mesh.frag.qsb")
            pal: root.bgColors("#cc3333,#4a9eff,#4daa5c,#e06088")
            property real speed: root.optN("speed", 1) * 0.2
            property real blobSize: root.optN("blobSize", 0.6)
        }
    }
    Component {
        id: bokehComp
        BgShader {
            fragmentShader: Qt.resolvedUrl("../shaders/bokeh.frag.qsb")
            pal: root.bgColors("#cc3333,#4a9eff,#e06088,#ffffff")
            property real speed: root.optN("speed", 1) * 0.2
            property real count: root.optN("count", 15)
            property real sizeRange: root.optN("sizeRange", 60)
            property real baseSize: root.optN("size", 20)
            property real ss: (scaleMode === "count" || scaleMode === "off")
                              ? 1 : Math.pow(areaRatio, 0.25)
            property real n: effCount(count)
        }
    }
    readonly property bool isVis: type === "vis-bars" || type === "vis-radial" || type === "vis-oscilloscope"
    function syncSpectrum() {
        if (typeof Spectrum !== "undefined") Spectrum.request("background", isVis)
    }
    onIsVisChanged: syncSpectrum()
    Component.onCompleted: syncSpectrum()
    ParticlesItem {
        x: root.renderX; y: root.renderY; width: root.renderW; height: root.renderH
        transform: [
            Scale { origin.x: root.renderW/2; origin.y: root.renderH/2
                    xScale: root.cfgScale; yScale: root.cfgScale },
            Translate { x: root.cfgPosX * root.renderW; y: root.cfgPosY * root.renderH }
        ]
        visible: root.type === "particles" && root.shown
        opacity: root.bgOpacity
        config: root.type === "particles" ? root.config : ({ type: "none" })
        hold: root.hold
    }

    BackgroundItem {
        id: canvas
        x: root.renderX; y: root.renderY; width: root.renderW; height: root.renderH
        transform: [
            Scale { origin.x: canvas.width/2; origin.y: canvas.height/2
                    xScale: root.cfgScale; yScale: root.cfgScale },
            Translate { x: root.cfgPosX * canvas.width; y: root.cfgPosY * canvas.height }
        ]
        visible: root.paintedTypes.indexOf(root.type) >= 0 && root.shown
        opacity: root.bgOpacity
        config: root.shaderType || root.type === "particles" ? ({ type: "none" }) : root.config
        hold: root.hold
    }
}
