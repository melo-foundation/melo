import QtQuick
import "../.."
import "stack.js" as Stack

// One child of a box: a nested box or the surface's leaf, built off the frame.
// The box lays it out; this says what it measures and whether it is drawn.
Item {
    id: slot
    property var doc: ({})
    property var surface
    // the ink its words take: the enclosing box's text
    property string ink: ""
    // a child of the surface's root: `reach` applies
    property bool atRoot: false
    // its box is drawing a change to its children
    property bool animating: false
    // its box runs down: it glides in y and opens in height
    property bool down: false
    readonly property bool isBox: !!surface && doc.type === surface.containerType
    // `fold: "clip"`: hidden or shown, it closes and opens on the glide, drawn the whole way, its leaf at its
    // own width and cut at the edge; unset, a hidden one goes at once and its leaf fills it as it squeezes
    property string fold: ""
    readonly property bool clipFold: fold === "clip"
    // the width it last settled at while shown: what its leaf keeps while it closes
    property real restW: 0
    function keepRest() { if (shown && !gliding && width > 0) restW = width }
    onWidthChanged: keepRest()
    onGlidingChanged: keepRest()
    // the width its box lays it at: what its leaf takes at once while it opens or moves, so the words
    // are laid once, at the width they end at
    property real targetW: 0
    readonly property real foldW: shown ? Math.max(width, targetW) : Math.max(width, restW)
    function scaled(px) { return surface ? surface.scale(px) : px }
    // its own width and height, as the surface scales a box of its type
    function boxScaled(px) { return surface && typeof surface.boxScale === "function" ? surface.boxScale(doc, px) : scaled(px) }
    readonly property var spec: { const s = Stack.spec(doc, scaled, boxScaled); if (!atRoot) s.reach = ""; return s }
    property var _body: null
    readonly property var body: _body
    property bool _loaded: false
    readonly property bool ready: _loaded && (body === null || body.ready !== false)
    // ready once: drawn from then on, while a child arriving in it builds
    property bool built: false
    onReadyChanged: if (ready) built = true
    // `hidden`: drawn nowhere, no room, no gap
    readonly property bool open: built && doc.hidden !== true && (doc.hideUnder === undefined || (surface ? surface.width : 0) >= doc.hideUnder)
                                 && !(isBox && body && !body.occupied)
    // `dropOrder`: hidden by its box while its run overflows; `replaces`: until then
    property bool dropped: Number(doc.replaces) > 0
    readonly property bool shown: open && !dropped
    readonly property real fitW: body ? (isBox ? body.fitW : body.implicitWidth) : 0
    readonly property real fitH: body ? (isBox ? body.fitH : body.implicitHeight) : 0
    // on its way out of a morph: it squeezes to nothing, then the box drops it
    readonly property bool leaving: doc._leave === true
    // laid out once: until then not drawn, so a new child never sits at the edge for a frame
    property bool placed: true
    visible: (shown || (clipFold && gliding && built)) && width > 0 && placed
    // the one being dragged in the editor's preview: its room is held open
    opacity: doc._drag === true ? 0 : 1
    readonly property bool gliding: animating || (surface ? surface.gliding === true : false)
    // squeezing in or out, the content is cut at the edge rather than overflowing it
    clip: gliding && (width < (clipFold ? foldW : fitW) - 0.5 || (down && height < Math.min(fitH, spec.maxH) - 0.5))
    // Along its box it glides, the first placement instant; across it, it follows the box at
    // once: a glide there restarts on every frame the box itself glides, and never gets going
    Behavior on x { enabled: slot.gliding && slot.placed && !slot.down; NumberAnimation { duration: Theme.motionMove; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier } }
    // a child of a box not yet laid at a size takes its size at once: the box opens round it;
    // an edges child is the bar's width, never opened
    property bool instant: false
    Behavior on width { enabled: slot.gliding && !slot.down && !slot.instant && slot.spec.reach !== "bottom"; NumberAnimation { duration: Theme.motionMove; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier } }
    Behavior on y { enabled: slot.gliding && slot.placed && slot.down; NumberAnimation { duration: Theme.motionMove; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier } }
    Behavior on height { enabled: slot.gliding && slot.down && !slot.instant; NumberAnimation { duration: Theme.motionMove; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier } }

    // masked to the window's bottom corners; the layer is touched only on such a child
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
            // a leaf fills the slot; folding, it keeps its own width and the slot cuts it
            o.anchors.left = slot.left; o.anchors.top = slot.top; o.anchors.bottom = slot.bottom
            o.width = Qt.binding(() => slot.clipFold && slot.gliding ? slot.foldW : slot.width)
        }
        _body = o
        _loaded = true
    }
    function _load() {
        // by URL: a box holds slots, and a type cycle hangs the loader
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
    // built and laid now
    function finish() {
        if (_inc && _inc.status === Component.Loading) _inc.forceCompletion()
        if (body && typeof body.finish === "function") body.finish()
    }
    Component.onCompleted: { _load(); applyEdge() }
    Component.onDestruction: _life.alive = false
}
