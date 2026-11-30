import QtQuick
import QtQuick.Window
import ".."
import "layoutstate.js" as LayoutState

// The queue, the visualizer or the video in a window of its own. Where KWin can
// set its opacity it stays mapped from its first open to quit, and open means opacity 1
// and input, as melo and melo-mini swap: it never animates. Elsewhere it is
// shown and hidden. Its place, size, controls, keep-above and whether it is open
// are kept under "window.<kind>".
MeloWindow {
    id: dw
    required property string kind              // "queue" | "vis" | "video"
    readonly property bool mapped: WindowCtl.canPlaceWindows
    // the window and its graphics exist from its first open: ~33 MB of VRAM each
    property bool built: false
    // f once the window is mapped, closed and click-through: at once, or on its first frame
    property var _whenBuilt: null
    function whenBuilt(f) {
        if (settled || !mapped) { f(); return }
        _whenBuilt = f
        if (mapped && !open) WindowCtl.setInputEnabled(dw, false)
        built = true
    }
    property bool open: false
    // the player controls over the picture: this window's choice, else the default
    property string defaultControls: "bar"
    property string controls: ""
    readonly property bool overlay: kind !== "queue" && (controls || defaultControls) === "over"
    // a resize takes the pointer, so hover reads false: held through it, or every fade
    // that follows hover animates mid-resize
    property bool resizing: false
    property bool hovered: false
    Binding on hovered { value: dw.open && hover.hovered; when: !dw.resizing; restoreMode: Binding.RestoreNone }
    // set by a Ctrl+drag; let go next to the bar, the window asks to go back under it.
    // Every move or resize sets it afresh, so a drag whose end KWin never reported arms no later one
    property bool reattachArmed: false
    function startMove(ctrl) {
        reattachArmed = ctrl
        if (typeof WindowCtl !== "undefined") WindowCtl.startSystemMove(dw, dw)
        else startSystemMove()
    }
    onTitleMoveStarting: (mods) => reattachArmed = (mods & Qt.ControlModifier) !== 0
    onResizeStarting: reattachArmed = false
    // armed by whoever waits on this window's next frame (a swap)
    property bool awaitingFrame: false
    signal frameShown()
    signal reattachRequested()
    // Low: given back after its close; the owner may delete it
    signal released()
    // emitted when a mapped window hides while the app is focused, so the shell can return activation
    signal closed()
    // a right click anywhere in the window, at (x, y) in its coordinates
    signal menuRequested(real x, real y)

    title: "melo-" + kind
    heading: kind === "queue" ? "Queue" : kind === "vis" ? "Visualizer" : "Video"
    themeScope: kind + "Window"
    titled: Theme.popupFrame === "title"
    resizable: true
    minimumWidth: 240
    minimumHeight: 120
    width: 420
    height: 400
    hideOnClose: false
    // Stay non-activating while mapped-but-closed so background prebuilding never steals focus
    flags: Qt.Window | Qt.FramelessWindowHint | (mapped && !open ? Qt.WindowDoesNotAcceptFocus : 0)
    visible: mapped && built
    onCloseRequested: hide()
    // nothing drawn while closed, under the compositor's opacity 0 as well
    Binding { target: dw.contentItem; property: "opacity"; value: dw.open ? 1 : 0 }
    // Closed, it renders nothing at all once its first frame is in: a sibling committing frames
    // makes KWin stretch the window being resized (docs/mini-player-windowing.md §3), ~57 fps before
    readonly property bool paused: mapped && settled && !open && !awaitingFrame
    onPausedChanged: WindowCtl.holdFrames(dw, paused)

    readonly property string key: "window." + kind
    function prefs() {
        const p = Settings.uiGet(key, null)
        return p && typeof p === "object" ? p : ({})
    }
    function remember(fields) { Settings.uiSet(key, Object.assign({}, prefs(), fields)) }
    function restore() {
        const p = prefs()
        if (p.w > 0 && p.h > 0) { width = p.w; height = p.h }
        controls = p.controls === "bar" || p.controls === "over" ? p.controls : ""
        keepAbove = p.above === true
    }
    // made at its first open on Low: its saved place and choices from the start.
    // On KWin, mark click-through before visible ever flips so the first commit
    // carries an off-surface input region and never catches the pointer.
    Component.onCompleted: {
        restore()
        if (mapped && !open) WindowCtl.setInputEnabled(dw, false)
    }
    function setControls(c) { controls = c; remember({ controls: c }) }
    // above the other windows, remembered; applied whenever it opens
    property bool keepAbove: false
    function setKeepAbove(on) { keepAbove = on; remember({ above: on }); WindowCtl.setWindowKeepAbove(dw, on) }

    property bool clickThrough: false
    function reveal(on, wait) {
        WindowCtl.setInputEnabled(dw, on && !clickThrough)
        WindowCtl.setWindowOpacities([{ title: dw.title, opacity: on ? 1 : 0 }], wait !== false)
        if (on && !clickThrough) dw.requestActivate()
    }
    // open where it was left
    function show() {
        if (open) return
        if (mapped && !settled) {
            WindowCtl.setInputEnabled(dw, false)
            built = true
            reopenPending = true
            return
        }
        open = true
        if (!mapped) {
            // X11 without KWin: Qt places it, at its saved place if that is on a screen
            const s = prefs()
            if (x11Places && s.x !== undefined && s.y !== undefined) {
                const at = LayoutState.onScreen(s.x, s.y, width, height, Array.prototype.map.call(Qt.application.screens,
                    r => ({ x: r.virtualX, y: r.virtualY, width: r.width, height: r.height })))
                if (at) { x = at.x; y = at.y }
            }
            openWindow()
            return
        }
        applyGlass()
        const p = prefs()
        if (p.x !== undefined && p.y !== undefined) WindowCtl.moveWindows([{ title: dw.title, x: p.x, y: p.y }])
        else WindowCtl.placePopupWindowBeside(dw.title)
        if (keepAbove) WindowCtl.setWindowKeepAbove(dw, true)
        WindowCtl.raisePopupWindow(dw.title)
        // shown once its content is drawn, as Chrome holds a page until its first paint
        revealHeld = true
        revealHold.start()
    }
    // whether the content can be shown: the queue's rows and thumbnails
    property var contentReady: () => true
    property bool revealHeld: false
    // a frame drawn since it opened: until then the compositor holds an empty one
    property bool drawnOpen: false
    Timer {   // checks each frame; once drawn, shown anyway after 300 ms (1 s undrawn)
        id: revealHold
        interval: 16
        repeat: true
        property double since: 0
        onRunningChanged: if (running) since = Date.now()
        onTriggered: {
            const ms = Date.now() - since
            if ((dw.drawnOpen && (dw.contentReady() || ms >= 300)) || ms >= 1000) {
                stop()
                dw.revealHeld = false
                dw.reveal(true)
            }
        }
    }
    // open at start: waits for the first frame, before which KWin cannot place it
    property bool reopenPending: false
    function reopen() {
        if (settled || !mapped) show()
        else { WindowCtl.setInputEnabled(dw, false); built = true; reopenPending = true }
    }
    // whether it is open, kept with its place; off while melo quits
    property bool recordOpen: false
    onOpenChanged: {
        if (open) drawnOpen = false
        if (recordOpen) remember({ open: open })
        holdRelease()
    }
    // Low: closed for 10 s, the window gives back its surface and graphics; its next open is a first open
    property bool releaseClosed: false
    onReleaseClosedChanged: holdRelease()
    function holdRelease() {
        if (!open && built && releaseClosed && mapped) releaseTimer.restart()
        else releaseTimer.stop()
    }
    Timer {
        id: releaseTimer
        interval: 10000
        onTriggered: {
            if (dw.open || !dw.built || !dw.releaseClosed) return
            dw.built = false
            dw.settled = false
            Qt.callLater(() => { if (!dw.visible) WindowCtl.releaseWindow(dw); dw.released() })
        }
    }
    function hide() {
        if (!open) return
        const wasFocused = active || (typeof WindowCtl !== "undefined" && WindowCtl.appActive)
        revealHold.stop()
        revealHeld = false
        // Mark click-through and hide on KWin before open=false tears down the content
        // (and asynchronously so closing never stalls a simultaneous drag).
        if (mapped) reveal(false, false)
        open = false
        if (mapped) {
            if (wasFocused) closed()
        } else {
            visible = false
        }
    }
    // KWin's report after a user move or resize
    function reported(x, y, w, h, nearBar) {
        if (MELO_GEOM_DEBUG) {
            const c = WindowCtl.cursorPos()
            console.warn("[detach] " + Date.now() + " " + kind + " end cursor " + c.x + "," + c.y + " window " + x + "," + y)
        }
        remember({ x: x, y: y, w: w, h: h })
        const back = reattachArmed && nearBar
        reattachArmed = false
        if (back) reattachRequested()
    }

    // closed and click-through from its first frame, once the surface exists
    property bool settled: false
    onFrameSwapped: {
        if (!settled) {
            settled = true
            if (mapped && !open) reveal(false, false)
            if (reopenPending) { reopenPending = false; show() }
            if (_whenBuilt) { const f = _whenBuilt; _whenBuilt = null; f() }
            return
        }
        if (open) drawnOpen = true
        // shown on the frame its content is ready in, not at the hold's next check
        if (revealHeld && open && contentReady()) {
            revealHold.stop()
            revealHeld = false
            reveal(true)
        }
        if (awaitingFrame) {
            awaitingFrame = false
            frameShown()
        }
    }
    readonly property bool x11Places: !mapped && Qt.platform.pluginName === "xcb"
    onWidthChanged: sizeSave.restart()
    onHeightChanged: sizeSave.restart()
    onXChanged: if (x11Places) sizeSave.restart()
    onYChanged: if (x11Places) sizeSave.restart()
    Timer {   // without KWin there is no report: the size is kept, and on X11 the place
        id: sizeSave
        interval: 400
        onTriggered: {
            if (!dw.open) return
            if (dw.x11Places) dw.remember({ x: dw.x, y: dw.y, w: dw.width, h: dw.height })
            else if (!WindowCtl.kwinAvailable()) dw.remember({ w: dw.width, h: dw.height })
        }
    }
    Item {   // under the content: a drag the content leaves moves the window
        parent: dw.body
        anchors.fill: parent
        z: -1
        enabled: dw.kind !== "queue"
        readonly property bool instantMove: dw.kind === "video" && Qt.platform.pluginName.startsWith("wayland")
        MouseArea {
            anchors.fill: parent
            enabled: parent.instantMove
            acceptedButtons: Qt.LeftButton
            onPressed: (m) => dw.startMove((m.modifiers & Qt.ControlModifier) !== 0)
        }
        DragHandler {
            target: null
            enabled: !parent.instantMove
            dragThreshold: 4
            acceptedModifiers: Qt.NoModifier
            onActiveChanged: if (active) dw.startMove(false)
        }
    }
    // on the body, not an item over it: one over the content takes its hover (the visualizer's gear)
    HoverHandler { id: hover; parent: dw.body }
    // the queue has no rows: a drag anywhere moves it
    property bool listEmpty: false
    Item {   // the queue's list scrolls with a drag: it moves from its top edge, or its title bar
        parent: dw.body
        width: parent.width
        height: dw.listEmpty ? parent.height : 44
        // under the header: over it, it would take the tabs' and buttons' presses
        z: -1
        enabled: dw.kind === "queue" && (!dw.titled || dw.listEmpty)
        DragHandler {
            target: null
            dragThreshold: 4
            acceptedModifiers: Qt.NoModifier
            // never from an item: a press a tab or a button took stays theirs, however far it wanders
            grabPermissions: PointerHandler.CanTakeOverFromHandlersOfDifferentType | PointerHandler.ApprovesTakeOverByAnything
            onActiveChanged: if (active) dw.startMove(false)
        }
    }
    // the window's menu: over the picture; under the queue, whose rows have their own
    Item {
        parent: dw.body
        anchors.fill: parent
        z: dw.kind === "queue" ? -1 : 30
        TapHandler {
            acceptedButtons: Qt.RightButton
            onTapped: (ev) => {
                const g = parent.mapToItem(null, ev.position.x, ev.position.y)
                dw.menuRequested(g.x, g.y)
            }
        }
    }
    TapHandler {   // and on the title bar
        parent: dw.titleBarItem
        acceptedButtons: Qt.RightButton
        onTapped: (ev) => {
            const g = parent.mapToItem(null, ev.position.x, ev.position.y)
            dw.menuRequested(g.x, g.y)
        }
    }
    Item {   // over it: Ctrl+drag, let go next to the bar, goes back under it
        parent: dw.body
        anchors.fill: parent
        z: 30
        DragHandler {
            target: null
            dragThreshold: 4
            acceptedModifiers: Qt.ControlModifier
            grabPermissions: PointerHandler.CanTakeOverFromAnything   // a queue row holds its press
            onActiveChanged: if (active) dw.startMove(true)
        }
    }
    // the playing track's failure, when this is the window in use
    property bool failShown: false
    property var failChoices: []
    property bool failBusy: false
    property bool failStale: false
    signal failAnswered(string action)
    PlayFailDialog {
        parent: dw.contentItem
        z: 9500
        shown: dw.failShown && dw.open
        cause: PlayerState.failCause
        reason: PlayerState.failReason
        source: PlayerState.failSource
        sourceName: PlayerState.failSourceName
        choices: dw.failChoices
        busy: dw.failBusy
        stale: dw.failStale
        onAnswered: (a) => dw.failAnswered(a)
    }
}
