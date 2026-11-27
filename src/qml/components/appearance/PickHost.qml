import QtQuick
import QtQuick.Window
import ".."
import "../.."
import "pick.js" as PickJs
import "outline.js" as Painted
import "reach.js" as Reach

// The appearance editor's overlay in one window: the thing under the pointer
// while picking, the picked thing, and what a hovered row reaches, each
// outlined where it is painted. One per melo window, declared at the window's
// root so it sits in its content item over everything else.
Item {
    id: host
    objectName: "pickHost"
    anchors.fill: parent
    z: 10000
    enabled: false
    // over the editor and what it opens too, outlining what an edit reaches there; picking stays in melo's windows
    visible: ThemeEdit.open || ThemeEdit.outlineRoles.length > 0 || ThemeEdit.placesOutline.length > 0
    readonly property var win: host.Window.window
    readonly property bool editorOwned: {
        const ed = typeof PickBridge !== "undefined" && PickBridge ? PickBridge.editor : null
        for (let x = host.win; x; x = x.transientParent) if (x === ed) return true
        return false
    }
    readonly property Item scene: win ? win.contentItem : null
    property Item hoverItem: null

    // every kind item under a scene point, topmost first, without repeats
    function stackAt(x, y) {
        if (!scene) return []
        const items = PickJs.itemsAt(scene, x, y, [host])
        const out = []
        for (let i = 0; i < items.length; ++i) {
            const k = ThemeEdit.kindItemOf(items[i])
            if (k && out.indexOf(k) < 0 && PickJs.pickable(k)) out.push(k)
        }
        return PickJs.withBox(items, PickJs.glyphsUnder(out, ThemeEdit.isGlyph, host.faceOf))
    }
    function faceOf(g) { return PickJs.faceOf(g, ThemeEdit.surfaceOf) }
    // the stack under the pointer and the one of it Tab has reached
    property var stack: []
    property int stackIndex: -1
    property point hoverPos: Qt.point(-1, -1)
    // a second click on the same spot takes the next one down
    function pickAt(x, y, clicks) {
        const s = stackAt(x, y)
        return s.length ? s[(Math.max(1, clicks) - 1) % s.length] : null
    }
    // The pick a click makes, `clicks` its count on the spot: a glyph with no face
    // stands for its button on the first, is its own on the second
    function pickHere(x, y, clicks) {
        const s = stackAt(x, y), n = Math.max(1, clicks)
        const lone = s.length > 0 && ThemeEdit.isGlyph(s[0]) && host.faceOf(s[0]) === null
        const it = !s.length ? null : lone ? s[Math.max(0, n - 2) % s.length] : s[(n - 1) % s.length]
        ThemeEdit.pick(it, host.win, host.edgeAt(it, x, y), !(lone && n === 1))
    }
    // a press on a surface's border picks its edge: within the border and two
    // pixels, never more than a sixth of the surface
    function edgeAt(item, x, y) {
        if (!item || !ThemeEdit.isSurface(item) || item.borderWidth <= 0 || !scene) return false
        const p = scene.mapToItem(item, x, y)
        const d = Math.min(p.x, p.y, item.width - p.x, item.height - p.y)
        return d >= -1 && d <= Math.min(item.borderWidth + 2, Math.min(item.width, item.height) / 6)
    }
    property bool hoverEdge: false
    function rectOf(item) { return Painted.rectOf(item, host) }
    function onScreen(i) { const r = host.rectOf(i); return r.width > 0 && r.height > 0 }
    // what a reach paints here: items drawing the roles inside the scope, or
    // with no roles every kind item inside it
    function countFor(roles, scope) {
        if (!scene || host.editorOwned) return 0
        return PickJs.drawingAny(scene, roles, [host], 2000)
            .filter(i => (scope === "" || Theme.scopesOf(i).indexOf(scope) >= 0) && host.onScreen(i)).length
    }
    function countInScope(scope) {
        if (!scene || host.editorOwned) return 0
        let n = 0
        const visit = (it) => {
            if (!it.visible || it.opacity <= 0 || it === host) return
            if (ThemeEdit.kindItemOf(it) === it && Theme.scopesOf(it).indexOf(scope) >= 0 && host.onScreen(it)) ++n
            const kids = it.children || []
            for (let i = 0; i < kids.length; ++i) visit(kids[i])
        }
        visit(scene)
        return n
    }
    Component.onCompleted: ThemeEdit.hosts.push(host)
    Component.onDestruction: { const i = ThemeEdit.hosts.indexOf(host); if (i >= 0) ThemeEdit.hosts.splice(i, 1) }

    Connections {
        target: typeof PickBridge !== "undefined" ? PickBridge : null
        function onHover(w, pos) {
            const s = w === host.win && pos.x >= 0 ? host.stackAt(pos.x, pos.y) : []
            host.stackIndex = PickJs.keptIndex(host.stack, s, host.stackIndex)
            host.stack = s
            host.hoverPos = pos
            host.hoverItem = s.length ? s[host.stackIndex] : null
            host.hoverEdge = host.hoverItem !== null && host.edgeAt(host.hoverItem, pos.x, pos.y)
        }
        function onCycle(w, step) {
            if (w !== host.win || host.stack.length < 2) return
            host.stackIndex = PickJs.stepIndex(host.stack.length, host.stackIndex, step)
            host.hoverItem = host.stack[host.stackIndex]
            host.hoverEdge = false
        }
        function onChoose(w) {
            if (w !== host.win || !host.hoverItem) return
            ThemeEdit.pick(host.hoverItem, w, host.hoverEdge)
        }
        function onPressed(w, pos, clicks) {
            if (w !== host.win) return
            // what Tab reached, else the click count's step down the stack
            if (clicks <= 1 && host.stackIndex > 0 && host.hoverItem) ThemeEdit.pick(host.hoverItem, w, host.edgeAt(host.hoverItem, pos.x, pos.y))
            else host.pickHere(pos.x, pos.y, clicks)
        }
        function onEnded() { host.hoverItem = null; host.stack = []; host.stackIndex = -1 }
    }

    // the items a hovered row reaches, in this window. Walked from a handler, never
    // a binding: a binding over the tree re-walks at every item built in the window
    // (28 s to open the tint popup with its row hovered).
    property var reach: []
    readonly property int reachCount: reach.length
    function refreshReach() {
        const hovered = ThemeEdit.outlineRoles.length > 0
        const sc = hovered ? ThemeEdit.outlineScope : ""
        const r = !host.visible || !scene ? []
                  : hovered ? PickJs.drawingAny(scene, ThemeEdit.outlineRoles, [host], 300)
                                  .filter(i => (sc === "" || Theme.scopesOf(i).indexOf(sc) >= 0) && host.onScreen(i))
                  : ThemeEdit.placesOutline.filter(i => host.holds(i) && host.onScreen(i))
        if (r.length !== reach.length || r.some((x, i) => x !== reach[i])) {
            // a place around another is outlined without the wash, so washes never stack
            const rs = r.map(i => host.rectOf(i)), holds = new Set()
            for (let i = 0; i < r.length; ++i) for (let j = 0; j < r.length; ++j) {
                const a = rs[i], b = rs[j]
                if (i !== j && b.x >= a.x && b.y >= a.y && b.x + b.width <= a.x + a.width && b.y + b.height <= a.y + a.height
                    && b.width * b.height < a.width * a.height) { holds.add(r[i]); break }
            }
            reachHolds = holds
            reach = r
        }
    }
    property var reachHolds: new Set()
    // an item shown in this window
    function holds(it) {
        for (let x = it; x; x = x.parent) if (x === scene) return true
        return false
    }
    Connections {
        target: ThemeEdit
        function onOutlineRolesChanged() { host.refreshReach() }
        function onOutlineScopeChanged() { host.refreshReach() }
        function onPlacesOutlineChanged() { host.refreshReach() }
    }
    onSceneChanged: refreshReach()
    // a window shown under a hovered row, once its content is built; each second for what scrolls in
    Connections {
        target: host.win
        function onVisibleChanged() { if (host.win.visible) Qt.callLater(host.refreshReach) }
    }
    Timer {
        interval: 1000; repeat: true
        running: host.visible && (ThemeEdit.outlineRoles.length > 0 || ThemeEdit.placesOutline.length > 0)
        onTriggered: host.refreshReach()
    }

    // what an edit at the chosen reach changes, in this window: refreshed when
    // the pick or the reach moves, and each second for what scrolls in
    property var selection: []
    function refreshSelection() {
        if (!host.visible || !scene || !ThemeEdit.item || !ThemeEdit.open) { host.selection = []; return }
        const sc = ThemeEdit.selScope
        let all = []
        if (ThemeEdit.selAll) {
            const visit = (it) => {
                if (all.length >= 400 || !it.visible || it.opacity <= 0 || it === host) return
                if (ThemeEdit.kindItemOf(it) === it && Theme.scopesOf(it).indexOf(sc) >= 0) all.push(it)
                const kids = it.children || []
                for (let i = 0; i < kids.length; ++i) visit(kids[i])
            }
            visit(scene)
        } else if (ThemeEdit.selRoles.length) {
            all = PickJs.drawingAny(scene, ThemeEdit.selRoles, [host], 400)
                .filter(i => (sc === "" || Theme.scopesOf(i).indexOf(sc) >= 0))
        }
        host.selection = all.filter(i => i !== host.picked && host.onScreen(i))
    }
    Connections {
        target: ThemeEdit
        function onSelGenChanged() { host.refreshSelection() }
    }
    onVisibleChanged: { host.refreshReach(); host.refreshSelection() }
    Timer {
        interval: 1000; repeat: true
        running: host.visible && ThemeEdit.item !== null
        onTriggered: host.refreshSelection()
    }

    // re-measured every frame an outline shows: what they follow scrolls,
    // resizes and animates without telling anyone
    property int tick: 0
    FrameAnimation {
        running: host.visible && (host.hoverItem !== null || host.picked !== null || host.reach.length > 0 || host.selection.length > 0)
        onTriggered: host.tick++
    }
    readonly property Item picked: ThemeEdit.item && ThemeEdit.window === host.win ? ThemeEdit.item : null

    component Outline: Rectangle {
        property Item target: null
        property bool strong: false
        // a tint's places: thicker, the innermost over a wash of the accent
        property bool places: false
        property bool wash: false
        readonly property rect r: (host.tick, target ? host.rectOf(target) : Qt.rect(0, 0, 0, 0))
        visible: target !== null && r.width > 0 && r.height > 0
        x: r.x; y: r.y; width: r.width; height: r.height
        color: wash ? Qt.alpha(Theme.accent, 0.16) : "transparent"
        border.width: places ? 2 : 1
        border.color: Theme.accent
        opacity: strong || places ? 1 : 0.85
        // a second line inside, so the outline reads on a face the accent matches
        Rectangle {
            anchors.fill: parent; anchors.margins: parent.border.width
            visible: parent.width > 4 && parent.height > 4
            color: "transparent"
            border.width: 1
            border.color: Theme.accent.hslLightness > 0.5 ? "#99000000" : "#99ffffff"
        }
    }
    Repeater {
        objectName: "selectionOutlines"
        model: host.selection
        Outline { required property var modelData; target: modelData; opacity: 0.6 }
    }
    Repeater {
        model: host.reach
        Outline { required property var modelData; target: modelData; places: ThemeEdit.outlineRoles.length === 0
                  wash: places && !host.reachHolds.has(modelData) }
    }
    // a bar pick is outlined by the arranger alone, in the window it shows in
    Outline {
        objectName: "pickedOutline"
        target: ThemeEdit.layoutPick.length > 0 && ThemeEdit.layoutWindow === host.win ? null : host.picked
        strong: true; border.width: 2
    }
    Outline { target: host.hoverItem !== host.picked && !host.editorOwned ? host.hoverItem : null }

    Rectangle {
        id: badge
        objectName: "pickBadge"
        readonly property Item at: host.editorOwned ? null : host.hoverItem
        readonly property rect r: (host.tick, at ? host.rectOf(at) : Qt.rect(0, 0, 0, 0))
        visible: at !== null && r.width > 0
        x: Math.max(0, Math.min(host.width - width, r.x))
        // above, else below, else inside the top of something the window's size
        y: r.y >= height + 2 ? r.y - height - 2 : r.y + r.height + 2 + height <= host.height ? r.y + r.height + 2 : Math.max(0, r.y) + 2
        width: badgeText.implicitWidth + Theme.gap(12)
        height: badgeText.implicitHeight + Theme.gap(6)
        radius: Theme.radii.medium
        color: Theme.accent
        Text {
            id: badgeText
            anchors.centerIn: parent
            text: {
                const it = badge.at
                if (!it) return ""
                const sc = Theme.scopesOf(it)
                return ThemeEdit.nodeOf(ThemeEdit.roleOf(it)) + (host.hoverEdge ? " · Edge" : "") + (sc.length ? " @" + sc[0] : "")
                       + (host.stack.length > 1 ? "  " + (host.stackIndex + 1) + " of " + host.stack.length : "")
            }
            color: Theme.textOnAccent
            font { pixelSize: Theme.fs(11); family: Theme.fontFamily; weight: Theme.weightMedium; capitalization: Theme.labelCaps }
        }
    }
}
