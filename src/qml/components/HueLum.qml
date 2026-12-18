import QtQuick
import QtQuick.Window
import ".."

Item {
    id: root

    property Item backdrop
    property Item mask: null

    property real hue: 0
    property real lum: 0
    property real sat: 0

    readonly property Item ground: Theme.groundFor(backdrop, root.Window.window)
    readonly property Item src: Theme.sampled(backdrop, root.Window.window, inPicture)
    property bool inPicture: false
    function findPicture() {
        for (let p = parent; p; p = p.parent)
            if (p instanceof GroundPicture) return true
        return false
    }
    readonly property bool ready: src !== null
        && src.Window.window === root.Window.window
    function ensureLayer() {
        if (backdrop === Theme.backdrop) return
        if (src && src.layer && !src.layer.enabled) src.layer.enabled = true
    }

    property bool counted: false
    property Item countedOn: null
    function recount() {
        const want = ready && visible && ground !== null
        const live = ready && visible
        if (live !== living) { living = live; Theme.adaptiveLive += live ? 1 : -1 }
        if (want === counted && (!want || countedOn === ground)) return
        release()
        if (!want) return
        counted = true
        countedOn = ground
        Theme.holdGround(ground, 1)
    }
    function release() {
        if (!counted) return
        Theme.holdGround(countedOn, -1)
        counted = false
        countedOn = null
    }
    property bool living: false
    onReadyChanged: { recount(); updateRect() }
    onXChanged: updateRect()
    onYChanged: updateRect()
    onVisibleChanged: recount()
    Component.onDestruction: { release(); if (living) Theme.adaptiveLive -= 1 }
    onSrcChanged: { ensureLayer(); updateRect(); recount() }
    onGroundChanged: recount()
    readonly property bool direct: ready && src.layer !== undefined
                                   && src.layer.enabled === true

    property rect srcRect: Qt.rect(0, 0, 1, 1)
    function updateRect() {
        if (!ready) return
        const p = root.mapToItem(src, 0, 0)
        restPx = p.x; restPy = p.y
        if (scroller) { restCx = scroller.contentX; restCy = scroller.contentY }
        putRect(p.x, p.y)
    }
    onWidthChanged: updateRect()
    onHeightChanged: updateRect()

    property real restPx: 0
    property real restPy: 0
    property real restCx: 0
    property real restCy: 0
    function putRect(x, y) {
        if (!src) return
        const W = Math.max(1, src.width), H = Math.max(1, src.height)
        srcRect = Qt.rect(x / W, y / H, width / W, height / H)
    }
    function followContent() {
        if (!ready || !scroller) return
        putRect(restPx - (scroller.contentX - restCx), restPy - (scroller.contentY - restCy))
    }
    property Item scroller: null
    function findScroller() {
        let p = parent
        while (p) {
            if (p.flickableDirection !== undefined && p.contentY !== undefined) return p
            p = p.parent
        }
        return null
    }
    Component.onCompleted: { scroller = findScroller(); inPicture = findPicture(); blank = Theme.blankFor(Window.window); ensureLayer(); updateRect(); recount() }
    Window.onWindowChanged: { scroller = findScroller(); inPicture = findPicture(); blank = Theme.blankFor(Window.window); updateRect() }
    property Item blank: null
    Connections {
        target: Theme
        enabled: root.ready && root.visible
        function onSlowTickChanged() { root.updateRect() }
    }
    Connections {
        target: root.ready && root.visible ? root.scroller : null
        function onContentXChanged() { root.followContent() }
        function onContentYChanged() { root.followContent() }
    }

    ShaderEffect {
        id: fx
        anchors.fill: parent
        visible: root.direct
        fragmentShader: Qt.resolvedUrl("huelum.frag.qsb")
        blending: true
        property variant source: root.direct ? root.src : root.blank
        property rect srcRect: root.srcRect
        property variant mask: root.mask ? root.mask : fx.source
        property real hasMask: root.mask ? 1 : 0
        property real hue: root.hue
        property real lum: root.lum
        property real sat: root.sat
    }
}
