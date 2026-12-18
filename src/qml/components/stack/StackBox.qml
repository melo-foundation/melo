import QtQuick
import QtQuick.Effects
import "../.."
import "stack.js" as Stack

Item {
    id: sb
    property var doc: ({})
    property var surface
    property string ink: ""
    property real extraPadTop: 0
    property real extraPadRight: 0
    property real extraPadBottom: 0
    property real extraPadLeft: 0
    property real keepTop: 0
    property real keepRight: 0
    property real keepBottom: 0
    property real keepLeft: 0
    property bool root: false
    property string inheritedFold: ""
    readonly property string fold: doc && doc.fold !== undefined ? String(doc.fold) : inheritedFold
    readonly property string themeScope: !root && surface && surface.scope && doc && doc.type
                                         ? surface.scope + "." + (doc.id || doc.type) : ""

    function scaled(px) { return surface ? surface.scale(px) : px }
    readonly property var items: doc && doc.items ? doc.items : []
    readonly property var frame: {
        const b = Stack.box(doc, scaled)
        b.padTop += extraPadTop + keepTop; b.padRight += extraPadRight + keepRight
        b.padBottom += extraPadBottom + keepBottom; b.padLeft += extraPadLeft + keepLeft
        b.keepTop = keepTop; b.keepRight = keepRight; b.keepBottom = keepBottom; b.keepLeft = keepLeft
        return b
    }
    readonly property var ownSpec: Stack.spec(doc, scaled)
    readonly property string lookKey: Theme.lookRole(doc ? doc.look : undefined)
    readonly property string textKey: { const t = Theme.lookRole(doc ? doc.text : undefined); return t.length > 0 ? t : ink }
    readonly property bool arranging: !!surface && surface.arranging === true
    readonly property bool empty: items.length === 0

    property int gen: 0
    function kids() {
        const out = []
        for (let i = 0; i < rep.count; ++i) {
            const s = rep.itemAt(i) as StackSlot
            if (s) out.push({ spec: s.spec, fitW: s.fitW, fitH: s.fitH, shown: s.open && !(s.spec.replaces > 0), leaving: s.leaving, box: s.isBox, built: s.built })
        }
        return out
    }
    readonly property var kidList: { const dep = gen; return kids() }
    readonly property bool holds: Stack.holds(frame, kidList)
    readonly property bool capped: frame.dir === "across" ? ownSpec.maxH < Infinity : ownSpec.maxW < Infinity
    readonly property bool waiting: !empty && arranging && kidList.length > 0
        && kidList.every(k => !k.leaving && (!k.built || (k.fitW === 0 && k.fitH === 0)))
    readonly property bool occupied: empty || waiting ? (arranging || lookKey !== "") : (holds || capped)
    readonly property bool dragOpen: (empty || waiting) && arranging && surface.dragging === true
    readonly property var fitted: empty || waiting
        ? { w: Math.min(scaled(dragOpen ? 64 : 48) + frame.padLeft + frame.padRight, ownSpec.maxW),
            h: Math.min(scaled(dragOpen ? 28 : 24) + frame.padTop + frame.padBottom, ownSpec.maxH) }
        : Stack.fit(frame, kidList, ownSpec)
    readonly property real fitW: occupied ? fitted.w : 0
    readonly property real fitH: occupied ? fitted.h : 0
    readonly property real edgeFitH: Stack.edgeFit(kidList)
    readonly property real collapsedExtent: {
        if (arranging || !surface) return 0
        const down = frame.dir === "down"
        let e = 0
        for (const it of items) {
            if (!it || it.type !== surface.containerType || (it.items || []).length > 0 || Theme.lookRole(it.look) !== "") continue
            const s = Stack.spec(it, scaled, surface && typeof surface.boxScale === "function" ? (px) => surface.boxScale(it, px) : scaled), cap = down ? s.maxH : s.maxW, own = down ? s.height : s.width
            const l = cap < Infinity ? cap : typeof own === "number" ? own : 0
            if (l > 0) e += l + (s.gapBefore !== null ? s.gapBefore : frame.gap)
        }
        return e
    }
    property bool laid: false
    readonly property bool ready: {
        const dep = gen
        if (!laid || rep.count !== slotsModel.count) return false
        for (let i = 0; i < rep.count; ++i) { const s = rep.itemAt(i) as StackSlot; if (!s || !s.ready) return false }
        return true
    }
    property int layGen: 0

    function slotAt(i) { return rep.itemAt(i) }
    function slotCount() { return rep.count }
    function slotAtIndex(i) {
        for (let j = 0, n = 0; j < rep.count; ++j) {
            const s = rep.itemAt(j) as StackSlot
            if (!s || s.leaving) continue
            if (n++ === i) return s
        }
        return null
    }
    function slotAtPath(path) {
        let b = sb, s = null
        for (let d = 0; d < (path || []).length; ++d) {
            if (!b) return null
            s = b.slotAtIndex(path[d])
            if (!s) return null
            b = s.isBox ? s.body : null
        }
        return s
    }
    function eachSlot(fn) {
        for (let i = 0; i < rep.count; ++i) {
            const s = rep.itemAt(i) as StackSlot; if (!s) continue
            if (fn(s) === true) return true
            if (s.isBox && s.body && s.body.eachSlot(fn)) return true
        }
        return false
    }
    function laidParts() {
        const out = []
        for (let i = 0; i < rep.count; ++i) {
            const s = rep.itemAt(i) as StackSlot
            if (s && s.shown && s.width > 0) out.push({ x: s.x, y: s.y, w: s.width, h: s.fitH })
        }
        return out
    }
    function finish() {
        for (let i = 0; i < rep.count; ++i) { const s = rep.itemAt(i) as StackSlot; if (s) s.finish() }
        checkReady()
        if (laid) relayout()
    }

    StackLook { box: sb }

    ListModel { id: slotsModel }
    property bool animating: false
    Timer { id: animEnd; interval: Theme.motionMove * 2; onTriggered: sb.animating = false }
    function docItems() { return doc && doc.items ? doc.items : [] }
    function syncModel() {
        const items = docItems()
        const morph = laid || (surface ? surface.gliding === true : false)
        if (morph) { animating = true; animEnd.restart() }
        const keys = Stack.keys(items, d => surface ? surface.keyOf(d) : String(d && d.type || ""))
        const want = new Set(keys)
        const ct = surface ? surface.containerType : ""
        if (ct) {
            const keyOf = d => surface.keyOf(d)
            const subsOf = d => (d.items || []).filter(c => c && c.type === ct).map(c => Stack.keys(c.items, keyOf))
            const olds = [], news = [], leaving = []
            for (let i = 0; i < slotsModel.count; ++i) {
                const e = slotsModel.get(i), d = JSON.parse(e.docJson)
                if (d.type !== ct) continue
                if (e.leaving) leaving.push(i)
                else olds.push({ at: i, json: e.docJson, kids: Stack.keys(d.items, keyOf), subs: subsOf(d) })
            }
            items.forEach((d, i) => { if (d && d.type === ct) news.push({ key: keys[i], json: JSON.stringify(d), kids: Stack.keys(d.items, keyOf), subs: subsOf(d) }) })
            const to = Stack.pairBoxes(olds, news), given = new Set()
            olds.forEach((o, j) => { const k = to[j] >= 0 ? news[to[j]].key : "\u0000" + o.at; given.add(k); slotsModel.setProperty(o.at, "key", k) })
            for (const i of leaving) if (given.has(slotsModel.get(i).key)) slotsModel.setProperty(i, "key", "\u0000" + i)
        }
        for (let i = slotsModel.count - 1; i >= 0; --i) {
            const e = slotsModel.get(i)
            if (want.has(e.key)) { if (e.leaving) slotsModel.setProperty(i, "leaving", false); continue }
            if (!morph) { slotsModel.remove(i); continue }
            if (!e.leaving) {
                slotsModel.setProperty(i, "leaving", true)
                slotsModel.setProperty(i, "docJson", JSON.stringify(Object.assign(JSON.parse(e.docJson), { _leave: true })))
                purge.restart()
            }
        }
        let m = 0
        const added = []
        for (let i = 0; i < keys.length; ++i) {
            while (m < slotsModel.count && slotsModel.get(m).leaving) m++
            let j = -1
            for (let k = m; k < slotsModel.count; ++k) if (slotsModel.get(k).key === keys[i]) { j = k; break }
            const js = JSON.stringify(items[i])
            if (j < 0) { slotsModel.insert(m, { key: keys[i], docJson: js, leaving: false }); added.push(keys[i]) }
            else {
                if (j !== m) slotsModel.move(j, m, 1)
                if (slotsModel.get(m).docJson !== js) slotsModel.setProperty(m, "docJson", js)
            }
            m++
        }
        if (morph && added.length && arranging && surface.dragging !== true)
            for (let i = 0; i < rep.count; ++i) {
                const s = rep.itemAt(i) as StackSlot
                if (s && !s.ready && added.indexOf(slotsModel.get(i).key) >= 0) s.finish()
            }
    }
    Timer {
        id: purge
        interval: Theme.motionMove + 60
        onTriggered: {
            for (let i = slotsModel.count - 1; i >= 0; --i) if (slotsModel.get(i).leaving) slotsModel.remove(i)
            sb.later()
        }
    }
    function checkReady() {
        if (rep.count !== slotsModel.count) return
        for (let i = 0; i < rep.count; ++i) { const s = rep.itemAt(i) as StackSlot; if (!s || !s.ready) return }
        relayout()
        laid = true
    }
    Component.onCompleted: { syncModel(); if (docItems().length === 0) laid = true; checkReady() }
    onDocChanged: { syncModel(); if (docItems().length === 0) laid = true; checkReady(); later() }

    Component {
        id: edgeMaskC
        MultiEffect {
            maskEnabled: true
            maskSource: cornerMask
            maskThresholdMin: 0.5
            maskSpreadAtMin: 1.0
            Item {
                id: cornerMask
                visible: false
                anchors.fill: parent
                layer.enabled: true
                Rectangle { anchors.fill: parent; color: "#ffffff"
                            bottomLeftRadius: sb.surface ? sb.surface.edgeRadius : 0
                            bottomRightRadius: sb.surface ? sb.surface.edgeRadius : 0 }
            }
        }
    }

    Repeater {
        id: rep
        readonly property bool themeInstances: true
        model: slotsModel
        StackSlot {
            id: repSlot
            required property int index
            required property string docJson
            doc: JSON.parse(docJson)
            surface: sb.surface
            ink: sb.textKey
            atRoot: sb.root
            down: sb.frame.dir === "down"
            animating: sb.animating
            fold: sb.fold
            edgeMask: sb.root ? edgeMaskC : null
            placed: false
            onReadyChanged: sb.checkReady()
            onShownChanged: sb.shownMoved()
            onFitWChanged: sb.fitMoved(repSlot)
            onFitHChanged: sb.later()
            onSpecChanged: sb.later()
            Component.onCompleted: { sb.gen++; sb.checkReady(); sb.later() }
            Component.onDestruction: sb.gen++
        }
    }

    onWidthChanged: relayout()
    onHeightChanged: relayout()
    onFrameChanged: relayout()
    readonly property var _life: ({ alive: true, relayout: null })
    function later() {
        const life = _life
        if (!life.relayout) life.relayout = () => { if (life.alive) sb.relayout() }
        Qt.callLater(life.relayout)
    }
    Component.onDestruction: _life.alive = false
    property bool _dropping: false
    function shownMoved() { if (_dropping) return; if (laid) relayout(); else later() }
    function fitMoved(s) {
        if (s && s.placed && s.shown && s.doc.hug === true && laid && sized && visible && Theme.barResize !== "snap") {
            animating = true
            animEnd.restart()
        }
        later()
    }
    property bool dirty: false
    property bool sized: false
    onVisibleChanged: if (visible && dirty) relayout()
    function relayout() {
        if (typeof sb.kids !== "function") return
        if (!visible && laid) { dirty = true; return }
        dirty = false
        const slots = []
        for (let i = 0; i < rep.count; ++i) {
            const s = rep.itemAt(i) as StackSlot; if (!s) return
            slots.push(s)
        }
        if ((frame.dir === "across" ? width : height) > 0) {
            const dropped = Stack.drops(frame, slots.map(s => ({ spec: s.spec, fitW: s.fitW, fitH: s.fitH, shown: s.open, leaving: s.leaving, box: s.isBox })), width, height)
            _dropping = true
            slots.forEach((s, i) => { if (s.dropped !== dropped[i]) s.dropped = dropped[i] })
            _dropping = false
        }
        const ks = []
        for (const s of slots) {
            const folded = s.clipFold && !s.shown
            ks.push({ spec: s.spec, fitW: s.fitW, fitH: s.fitH, shown: s.shown || folded, leaving: s.leaving || folded, box: s.isBox })
        }
        const at = Stack.lay(frame, ks, width, height)
        at.forEach((p, i) => {
            const s = slots[i]
            if (p.out) { s.width = 0; return }
            s.instant = !sized
            if (s.shown) s.targetW = p.w
            s.width = p.w
            s.height = p.h
            s.x = p.x
            s.y = p.y
            s.placed = true
            s.instant = false
        })
        if (width > 0 && height > 0) sized = true
        layGen++
        if (surface) surface.laidOut()
    }
}
