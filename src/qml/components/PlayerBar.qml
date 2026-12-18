import QtQuick
import QtQuick.Effects
import ".."
import "barswap.js" as Swap

Rectangle {
    id: bar
    readonly property string themeScope: "player"
    readonly property Item themeGround: groundShown.role.length ? groundShown : bar
    property string settleLayout: ""
    readonly property real settledHeight: {
        const dep = pool
        const k = settleLayout.length ? settleLayout : layout
        const it = pool[k] || shownItem
        return it ? it.barHeight : Theme.bar(77)
    }
    onSettledHeightChanged: if (typeof MELO_BAR_DEBUG !== "undefined" && MELO_BAR_DEBUG)
        console.warn("[bar] " + (mini ? "mini" : "main") + " settled=" + Math.round(settledHeight)
                     + " h=" + Math.round(height) + " layout=" + layout
                     + " shown=" + (shownItem ? shownItem.key : "none"))
    height: Swap.barHeight(swapping, holdH, morphIn, settledHeight)
    Behavior on height {
        enabled: Theme.barResize !== "snap"
        NumberAnimation { duration: Theme.barSwapMs
                          easing.type: Theme.barResize === "spring" ? Easing.OutBack : Theme.motionEase
                          easing.bezierCurve: Theme.barResize === "spring" ? [] : Theme.motionBezier
                          easing.overshoot: 1.4 }
    }
    color: "transparent"
    property string shownBacking: backing
    property string prevBacking: backing
    property real backT: 1
    onBackingChanged: {
        prevBacking = shownBacking; shownBacking = backing
        if (typeof MELO_BAR_DEBUG !== "undefined" && MELO_BAR_DEBUG)
            console.warn("[bar] backing " + prevBacking + " -> " + backing
                         + " swap=" + swap + " quiet=" + quiet + " swapping=" + swapping)
        if (swap === "none" || quiet || swapping) { backAnim.stop(); backT = 1; return }
        backAnim.restart()
    }
    readonly property bool swapping: layoutT < 1
    readonly property real groundT: Swap.groundProgress(swapping, morphIn, backT)
    onGroundTChanged: if (typeof MELO_BAR_DEBUG !== "undefined" && MELO_BAR_DEBUG)
        console.warn("[bar] ground=" + groundT.toFixed(2) + " rowsIn=" + morphIn.toFixed(2)
                     + " rowsOut=" + morphOut.toFixed(2) + " h=" + Math.round(height)
                     + " (" + Math.round(fromH) + "->" + Math.round(toH) + ")")
    NumberAnimation { id: backAnim; target: bar; property: "backT"; from: 0; to: 1
                      duration: Theme.barSwapMs; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier }
    property real edgeRadius: Theme.windowRadius
    property real cutLeft: 0
    property real cutRight: 0
    property real cutTop: 0
    property real cutBottom: 0
    property real groundLeft: 0
    property real groundTop: 0
    property real groundRight: 0
    property real groundBottom: 0
    property real otherCutLeft: cutLeft
    property real otherCutRight: cutRight
    property real otherCutTop: cutTop
    property real otherCutBottom: cutBottom
    readonly property real inset: Theme.gap(Theme.floatInset)
    readonly property real cardTop: Math.max(0, inset + Theme.gap(Theme.floatOffset))
    readonly property real cardBottom: Math.max(0, inset - Theme.gap(Theme.floatOffset))
    component Ground: Surface {
        property string kind: "surface"
        readonly property string shadow: "player"
        readonly property bool card: kind === "floating"
        anchors.fill: parent
        anchors.leftMargin: card ? bar.inset : bar.groundLeft
        anchors.rightMargin: card ? bar.inset : bar.groundRight
        anchors.bottomMargin: card ? bar.cardBottom : bar.groundBottom
        anchors.topMargin: card ? bar.cardTop : bar.groundTop
        z: -1
        role: kind === "none" ? "" : "player"
        radius: card ? (Theme.radii.playerFloat < 0 ? height / 2 : Theme.radii.playerFloat) : 0
        topLeftRadius: card ? (Theme.radii.playerFloat < 0 ? height / 2 : Theme.radii.playerFloat) : (bar.mini ? bar.edgeRadius : 0)
        topRightRadius: card ? (Theme.radii.playerFloat < 0 ? height / 2 : Theme.radii.playerFloat) : (bar.mini ? bar.edgeRadius : 0)
        bottomLeftRadius: card ? (Theme.radii.playerFloat < 0 ? height / 2 : Theme.radii.playerFloat) : bar.edgeRadius
        bottomRightRadius: card ? (Theme.radii.playerFloat < 0 ? height / 2 : Theme.radii.playerFloat) : bar.edgeRadius
    }
    Ground { kind: bar.prevBacking; opacity: 1 - bar.groundT; visible: opacity > 0.01 }
    Ground { id: groundShown; kind: bar.shownBacking; opacity: bar.groundT; visible: opacity > 0.01 }
    topLeftRadius: mini ? edgeRadius : 0
    topRightRadius: mini ? edgeRadius : 0
    bottomLeftRadius: edgeRadius
    bottomRightRadius: edgeRadius

    Surface { anchors.top: parent.top; width: parent.width; height: 1
                readonly property string themeScope: "bar.divider"
                readonly property string themeLabel: "Bar divider"
                role: "divider"; visible: !bar.mini && bar.backing === "surface" }

    signal queueToggle()
    signal intent(string key)
    signal eqToggle()
    signal volumeOpen(var key)
    signal volumeMute()
    signal signalPathOpen(var key)
    signal visToggle()
    signal lyricsToggle()
    signal dragStarted()
    signal dragReleased()
    signal neutralClick()
    property bool clickActive: false
    property bool visActive: false
    property bool visAllowed: true
    property var barMenu: null

    property string layout: "barMain:rows"
    property string backing: "surface"
    readonly property string layoutId: layout.indexOf(":") >= 0 ? layout.slice(layout.indexOf(":") + 1) : layout
    readonly property bool bare: layoutId === "centre"
    property bool customising: false
    property bool instantMoves: Qt.platform.pluginName.startsWith("wayland")
    property var clickCells: []
    function addClickCell(c) { clickCells = clickCells.concat([c]) }
    function removeClickCell(c) { clickCells = clickCells.filter((x) => x !== c) }
    function clickCellAt(from, x, y) {
        for (const c of clickCells) {
            if (!c.opens || !c.visible) continue
            const p = from.mapToItem(c, x, y)
            if (c.contains(p)) return c
        }
        return null
    }
    property real dragHold: 0
    property bool dragRow: false
    property var docOverride: null
    function buttonRect(id, target) { return shownItem ? shownItem.buttonRect(id, target) : null }
    function transportCentreX(target) { return shownItem ? shownItem.transportCentreX(target) : 0 }
    function itemRectAt(path, target) { const lay = shownItem as BarLayout; return lay ? lay.itemRectAt(path, target) : null }
    function padAt(path) { const lay = shownItem as BarLayout; return lay ? lay.padAt(path) : null }
    readonly property bool narrowVariant: shownItem ? shownItem.variant !== null : false
    signal laidOut()
    Connections { target: bar.shownItem; function onLaidOut() { bar.laidOut() } }

    property bool mini: false
    property bool miniActive: false
    property bool eqActive: false
    property bool lyricsActive: false
    property bool lyricsMissing: false
    property var pluginSources: []
    property var stationList: undefined
    property bool holdAnims: false

    function fmtTime(s) {
        if (!isFinite(s) || s <= 0) return "0:00"
        const m = Math.floor(s / 60), sec = Math.floor(s % 60)
        return m + ":" + (sec < 10 ? "0" : "") + sec
    }

    function wheelVolume(angleDeltaY) {
        const v = Math.max(0, Math.min(1,
            PlayerState.volume + (angleDeltaY > 0 ? 0.05 : -0.05)))
        Player.setVolume(v)
        volToast.show(Theme.volumeToastMeter ? Theme.volumeMeter(v) : Math.round(v * 100) + "%")
    }
    Surface {
        id: volToast
        readonly property string themeScope: "bar.volumeToast"
        readonly property string themeLabel: "Volume toast"
        function show(t) { toastText.text = t; opacity = 1; toastTimer.restart() }
        readonly property bool band: Theme.headerGrid && Theme.windowHeadingCaps && !bar.mini
        anchors.horizontalCenter: parent.horizontalCenter
        y: bar.mini ? 4 : band ? -height + Theme.gridRule : -34
        width: band ? (bandWords.item ? (bandWords.item as TitleWords).wordsW : 0) + 2 * Theme.ctl(9) + 2 * Theme.gridRule : toastText.implicitWidth + 20
        height: band ? 40 + 2 * Theme.gridRule : 24
        radius: band ? 0 : (Theme.radii.toast < 0 ? height / 2 : Theme.radii.toast)
        role: band ? "title" : "toast"
        readonly property string edgeKey: Theme.edgeKey("toast", this)
        borderWidth: band ? Theme.gridRule : edgeKey.length ? 1 : 0
        borderRole: band ? "border" : edgeKey
        opacity: 0
        visible: opacity > 0
        z: 100
        Behavior on opacity { enabled: Theme.toastFade; NumberAnimation { duration: Theme.motionFast; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier } }
        InkText { id: toastText; anchors.centerIn: parent; ink: "text"; visible: !volToast.band
               font { pixelSize: Theme.fs(12); family: Theme.fontFamily; weight: Theme.weightBase } }
        Loader {
            id: bandWords
            active: volToast.band
            x: Theme.gridRule + Theme.ctl(9)
            y: Theme.gridRule
            sourceComponent: TitleWords {
                role: "windowTitle"; base: Theme.titleFontSize; baseWeight: Theme.titleWeight
                ink: "textOnTitle"
                capFit: volToast.height - 2 * Theme.gridRule
                y: -capTop
                text: toastText.text
            }
        }
        Timer { id: toastTimer; interval: 1000; onTriggered: volToast.opacity = 0 }
    }

    MouseArea {
        id: barBody
        anchors.fill: parent
        acceptedButtons: Qt.LeftButton | Qt.RightButton
        readonly property bool instantMove: bar.instantMoves && !bar.clickActive
        property var cell: null
        property bool moved: false
        property point pressPos
        property bool moveStarted: false
        function stamp() { return new Date().toISOString().substr(11, 12) }
        property double pressedAt: 0
        property double lastClickAt: 0
        property point lastClickPos
        property int lastClickGen: -1
        property bool dblFired: false
        function fireDoubleClick() {
            lastClickAt = 0
            if (typeof CommandMap === "undefined" || !CommandMap) return
            if (bar.mini && CommandMap.commandForGesture("titleBar.doubleClick") === "toggleCompact")
                CommandMap.invoke("toggleCompact")
            else
                CommandMap.invokeGesture("playerBar.doubleClick")
        }
        function beginMove(distPx) {
            moveStarted = true
            moved = true
            if (typeof MELO_FOCUS_DEBUG !== "undefined" && MELO_FOCUS_DEBUG)
                console.warn(stamp() + " [drag] startSystemMove "
                             + Math.round(Date.now() - pressedAt) + "ms after the press, "
                             + Math.round(distPx) + "px, window.active="
                             + (Window.window ? Window.window.active : "?"))
            if (typeof WindowCtl !== "undefined") WindowCtl.startSystemMove(Window.window, Window.window)
            else Window.window.startSystemMove()
            bar.dragStarted()
        }
        onPressed: (m) => {
            pressPos = Qt.point(m.x, m.y); moveStarted = false; dblFired = false
            moved = false
            cell = m.button === Qt.LeftButton ? bar.clickCellAt(barBody, m.x, m.y) : null
            const now = Date.now()
            pressedAt = now
            if (typeof MELO_FOCUS_DEBUG !== "undefined" && MELO_FOCUS_DEBUG)
                console.warn(stamp() + " [drag] press on the bar: window.active="
                             + (Window.window ? Window.window.active : "?")
                             + " appActive=" + (typeof WindowCtl !== "undefined" ? WindowCtl.appActive : "?"))
            if (m.button === Qt.LeftButton && instantMove && !cell) {
                const gen = typeof WindowCtl !== "undefined" ? WindowCtl.moveGeneration() : 0
                const dist = Math.max(8, Application.styleHints.mouseDoubleClickDistance)
                const dbl = lastClickAt > 0 && gen === lastClickGen
                    && (now - lastClickAt) <= Application.styleHints.mouseDoubleClickInterval
                    && Math.hypot(m.x - lastClickPos.x, m.y - lastClickPos.y) <= dist
                if (dbl) {
                    dblFired = true
                    fireDoubleClick()
                } else {
                    lastClickAt = now
                    lastClickPos = Qt.point(m.x, m.y)
                    lastClickGen = gen
                    beginMove(0)
                }
            }
        }
        onClicked: (m) => {
            if (m.button === Qt.LeftButton && !moved && !dblFired && cell) { cell.activate(); return }
            if (m.button === Qt.LeftButton && !moveStarted && !dblFired) { bar.neutralClick(); return }
            if (m.button !== Qt.RightButton || !bar.barMenu) return
            const p = barBody.mapToItem(null, m.x, m.y)
            bar.barMenu(p.x, p.y, bar.Window.window)
        }
        onPositionChanged: (m) => {
            if (!(pressedButtons & Qt.LeftButton) || dblFired) return
            if (!moveStarted && pressed &&
                (Math.abs(m.x - pressPos.x) > 4 || Math.abs(m.y - pressPos.y) > 4)) {
                beginMove(Math.abs(m.x - pressPos.x) + Math.abs(m.y - pressPos.y))
            }
        }
        onReleased: {
            if (moveStarted) bar.dragReleased()
            moveStarted = false
        }
        onCanceled: moveStarted = false
        onDoubleClicked: (m) => {
            if (m.button !== Qt.LeftButton || moveStarted || dblFired) return
            fireDoubleClick()
        }
        onWheel: (w) => bar.wheelVolume(w.angleDelta.y)
    }

    property string shownLayout: layout
    property string prevLayout: layout
    property real layoutT: 1
    NumberAnimation { id: layoutAnim; target: bar; property: "layoutT"; from: 0; to: 1
                      duration: Theme.barSwapMs; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier }
    readonly property var layoutRank: ({ rows: 0, strip: 1, centre: 2 })
    function idOf(key) { const i = key.indexOf(":"); return i >= 0 ? key.slice(i + 1) : key }
    readonly property bool forward: (layoutRank[idOf(shownLayout)] ?? 0) >= (layoutRank[idOf(prevLayout)] ?? 0)
    readonly property real bareT: layoutT
    function alphaOf(side) { return side === "in" ? morphIn : side === "out" ? morphOut : 0 }
    function geoOf(side) { return side === "in" ? geoIn : side === "out" ? geoOut : geoIn }

    readonly property string swap: Theme.barTransition
    property real fromH: 0
    property real toH: 0
    property real holdH: 0
    readonly property string swapKind: {
        if (swap !== "height") return swap
        return Math.abs(toH - fromH) < 0.5 ? "fade" : (toH > fromH ? "rise" : "drop")
    }
    readonly property bool overlap: Theme.swapOverlaps(swapKind)
    readonly property real morphOut: overlap ? 1 - bareT : Math.max(0, 1 - bareT * 2)
    readonly property real morphIn: overlap ? bareT : Math.max(0, bareT * 2 - 1)
    readonly property var geoIn: Theme.swapGeometry(swapKind, true, forward, morphIn)
    readonly property var geoOut: Theme.swapGeometry(swapKind, false, forward, morphOut)
    readonly property bool blurring: swapKind === "blur" && layoutT < 1
    function blurOf(side) { return side === "in" ? 1 - morphIn : 1 - morphOut }

    property var pool: ({})
    property Item shownItem: null
    function finishShown() { const lay = shownItem as BarLayout; if (lay) lay.finish() }
    property Item leavingItem: null
    property Item pending: null
    property var warmKeys: []
    property bool quiet: false
    Component {
        id: layoutC
        BarLayout {
            property string key
            property string role: "off"
            asOther: key.indexOf(":") > 0 && bar && key.startsWith("barMini:") !== (bar.mini === true)
            property real frozenH: 0
            holdH: role === "in" && bar ? bar.dragHold : 0
            holdFloor: role === "in" && !!bar && bar.dragRow
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.bottom: parent.bottom
            height: role === "out" && frozenH > 0 ? frozenH
                  : role === "in" && bar.swapKind !== "rise" && bar.swapKind !== "drop" ? barHeight
                  : parent.height
            readonly property string docText: role === "in" && bar && bar.docOverride ? JSON.stringify(bar.docOverride)
                                            : (bar ? Theme.slotJson(key, bar.mini) : "{}")
            doc: JSON.parse(docText)
            visible: role === "in" || (role === "out" && bar.layoutT < 1)
            layer.enabled: bar.blurring && role !== "off"
            layer.effect: MultiEffect { blurEnabled: true; blurMax: 32; blur: bar.blurOf(role) }
            opacity: role === "off" ? 0 : bar.alphaOf(role)
            transform: [
                Translate { x: bar.geoOf(role).x; y: bar.geoOf(role).y },
                Scale { origin.x: width / 2; origin.y: height / 2; xScale: bar.geoOf(role).s; yScale: bar.geoOf(role).s }
            ]
        }
    }
    function rendererFor(key) {
        if (pool[key]) return pool[key]
        const keys = Object.keys(pool)
        const cap = Math.max(3, warmKeys.length + 2)
        if (keys.length >= cap) {
            const spare = (k) => { const it = pool[k]; return it !== shownItem && it !== leavingItem && it !== pending }
            const drop = keys.find(k => spare(k) && warmKeys.indexOf(k) < 0) || keys.find(spare)
            if (drop) { pool[drop].destroy(); delete pool[drop] }
        }
        const it = layoutC.createObject(morphClip, { key: key, bar: bar, width: morphClip.width })
        pool[key] = it
        pool = Object.assign({}, pool)
        return it
    }
    function bareOf(text) { const d = JSON.parse(text); delete d.id; delete d.name; return JSON.stringify(d) }
    function shapeOf(text) {
        const d = JSON.parse(text)
        const boxes = items => (items || []).filter(c => c && c.type === "panel")
                                            .map(c => Object.assign({}, c, { items: boxes(c.items) }))
        d.items = boxes(d.items)
        if (d.variants) d.variants = d.variants.map(v => v.items ? Object.assign({}, v, { items: boxes(v.items) }) : v)
        delete d.id; delete d.name
        return JSON.stringify(d)
    }
    function changeKind(fromKey, toKey) {
        if (fromKey === toKey) return "same"
        const a = Theme.slotJson(fromKey, mini), b = Theme.slotJson(toKey, mini)
        if (bareOf(a) === bareOf(b)) return "same"
        return shapeOf(a) === shapeOf(b) ? "morph" : "swap"
    }
    property bool morphing: false
    Timer { id: morphEnd; interval: Theme.motionMove * 2; onTriggered: bar.morphing = false }
    function rekey(it, key) {
        const was = it.key
        const other = pool[key]
        delete pool[was]; delete pool[key]
        it.key = key; pool[key] = it
        if (other && other !== it) { other.key = was; pool[was] = other }
        pool = Object.assign({}, pool)
        prevLayout = shownLayout; shownLayout = key
    }
    function arrive(key) {
        if (shownItem && shownItem.key === key) return
        if (shownItem && !docOverride) {
            const kind = changeKind(shownItem.key, key)
            if (kind === "same") { rekey(shownItem, key); layoutT = 1; return }
            if (kind === "morph") { morphing = true; morphEnd.restart(); rekey(shownItem, key); layoutT = 1; return }
        }
        const next = rendererFor(key)
        if (leavingItem && leavingItem !== next && leavingItem !== shownItem) leavingItem.role = "off"
        if (shownItem) {
            leavingItem = shownItem
            leavingItem.frozenH = leavingItem.height
            leavingItem.frozenEdge = leavingItem.edge
            leavingItem.frozenEdgeR = leavingItem.edgeRight
            leavingItem.role = "out"
        }
        prevLayout = shownLayout; shownLayout = key
        fromH = shownItem ? shownItem.barHeight : 0
        toH = next.barHeight
        holdH = shownItem ? height : 0
        shownItem = next; next.frozenH = 0; next.frozenEdge = -1; next.frozenEdgeR = -1; next.role = "in"
        if (!leavingItem || swap === "none" || quiet) {
            if (leavingItem && !quiet && !next.ready) next.finish()
            layoutT = 1; pending = null; return
        }
        layoutT = 0
        if (!next.ready) next.finish()
        if (next.onScreen || !(Window.window && FrameClock.exposed(Window.window.title))) {
            layoutAnim.restart()
        } else pending = next
    }
    Connections {
        target: bar.pending
        function onOnScreenChanged() {
            if (bar.pending && bar.pending.onScreen) { bar.pending = null; layoutAnim.restart() }
        }
    }
    onLayoutChanged: arrive(layout)
    Component.onCompleted: arrive(layout)
    property bool warmed: false
    function warmAll() {
        warmed = true
        for (const k of warmKeys) if (k && k.length) rendererFor(k)
    }
    onWarmKeysChanged: { if (warmed) warmAll(); pruneLater.restart() }
    function prune() {
        if (layoutAnim.running || pending) { pruneLater.restart(); return }
        let gone = false
        for (const k of Object.keys(pool)) {
            const it = pool[k]
            if (warmKeys.indexOf(k) >= 0 || it === shownItem) continue
            if (it === leavingItem) leavingItem = null
            it.destroy(); delete pool[k]; gone = true
        }
        if (gone) pool = Object.assign({}, pool)
    }
    Timer { id: pruneLater; interval: 500; onTriggered: bar.prune() }
    Timer { id: warm; interval: 300; onTriggered: bar.warmAll() }
    Connections {
        target: bar.warmed || warm.running ? null : FrameClock
        function onSwapped(title) { warm.restart() }
    }
    Item {
        id: morphClip
        anchors.fill: parent
        clip: true
    }
}
