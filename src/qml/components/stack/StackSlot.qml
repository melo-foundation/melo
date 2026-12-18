import QtQuick
import "../.."
import "stack.js" as Stack

Item {
    id: slot
    property var doc: ({})
    property var surface
    property string ink: ""
    property bool atRoot: false
    property bool animating: false
    property bool down: false
    readonly property bool isBox: !!surface && doc.type === surface.containerType
    property string fold: ""
    readonly property bool clipFold: fold === "clip"
    property real restW: 0
    function keepRest() { if (shown && !gliding && width > 0) restW = width }
    onWidthChanged: keepRest()
    onGlidingChanged: keepRest()
    property real targetW: 0
    readonly property real foldW: shown ? Math.max(width, targetW) : Math.max(width, restW)
    function scaled(px) { return surface ? surface.scale(px) : px }
    function boxScaled(px) { return surface && typeof surface.boxScale === "function" ? surface.boxScale(doc, px) : scaled(px) }
    readonly property var spec: { const s = Stack.spec(doc, scaled, boxScaled); if (!atRoot) s.reach = ""; return s }
    property var _body: null
    readonly property var body: _body
    property bool _loaded: false
    readonly property bool ready: _loaded && (body === null || body.ready !== false)
    property bool built: false
    onReadyChanged: if (ready) built = true
    readonly property bool open: built && doc.hidden !== true && (doc.hideUnder === undefined || (surface ? surface.width : 0) >= doc.hideUnder)
                                 && !(isBox && body && !body.occupied)
    property bool dropped: Number(doc.replaces) > 0
    readonly property bool shown: open && !dropped
    readonly property real fitW: body ? (isBox ? body.fitW : body.implicitWidth) : 0
    readonly property real fitH: body ? (isBox ? body.fitH : body.implicitHeight) : 0
    readonly property bool leaving: doc._leave === true
    property bool placed: true
    visible: (shown || (clipFold && gliding && built)) && width > 0 && placed
    opacity: doc._drag === true ? 0 : 1
    readonly property bool gliding: animating || (surface ? surface.gliding === true : false)
    clip: gliding && (width < (clipFold ? foldW : fitW) - 0.5 || (down && height < Math.min(fitH, spec.maxH) - 0.5))
    Behavior on x { enabled: slot.gliding && slot.placed && !slot.down; NumberAnimation { duration: Theme.motionMove; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier } }
    property bool instant: false
    Behavior on width { enabled: slot.gliding && !slot.down && !slot.instant && slot.spec.reach !== "bottom"; NumberAnimation { duration: Theme.motionMove; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier } }
    Behavior on y { enabled: slot.gliding && slot.placed && slot.down; NumberAnimation { duration: Theme.motionMove; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier } }
    Behavior on height { enabled: slot.gliding && slot.down && !slot.instant; NumberAnimation { duration: Theme.motionMove; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier } }

    property Component edgeMask: null
    readonly property bool edged: spec.reach === "bottom" && !!surface && surface.edgeRadius > 0 && edgeMask !== null
    property bool _layered: false
    function applyEdge() {
        if (!edged && !_layered) return
        _layered = true
        layer.effect = edged ? edgeMask : null
        layer.enabled = edged
    }
    onEdgedChanged: applyEdge()

    property var _inc: null
    readonly property var _life: ({ alive: true })
    function _adopt(o) {
        if (!_life.alive) { o.destroy(); return }
        if (isBox) {
            o.anchors.fill = slot
            o.doc = Qt.binding(() => slot.doc)
            o.surface = Qt.binding(() => slot.surface)
            o.ink = Qt.binding(() => slot.ink)
            o.inheritedFold = Qt.binding(() => slot.fold)
        } else {
            o.anchors.left = slot.left; o.anchors.top = slot.top; o.anchors.bottom = slot.bottom
            o.width = Qt.binding(() => slot.clipFold && slot.gliding ? slot.foldW : slot.width)
        }
        _body = o
        _loaded = true
    }
    function _load() {
        const c = isBox ? Qt.createComponent(Qt.resolvedUrl("StackBox.qml"))
                        : surface ? surface.leaf(doc) : null
        if (!c) { _loaded = true; return }
        const inc = c.incubateObject(slot, isBox ? { doc: doc, surface: surface, ink: ink } : { host: slot }, Qt.Asynchronous)
        if (!inc) { _loaded = true; return }
        _inc = inc
        const life = _life
        if (inc.status === Component.Ready) _adopt(inc.object)
        else inc.onStatusChanged = function (st) {
            if (!life.alive) { if (st === Component.Ready) inc.object.destroy(); return }
            if (st === Component.Ready) _adopt(inc.object)
            else if (st === Component.Error) _loaded = true
        }
    }
    function finish() {
        if (_inc && _inc.status === Component.Loading) _inc.forceCompletion()
        if (body && typeof body.finish === "function") body.finish()
    }
    Component.onCompleted: { _load(); applyEdge() }
    Component.onDestruction: _life.alive = false
}
