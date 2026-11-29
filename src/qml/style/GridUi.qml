pragma Singleton
import QtQuick

// Shared tile-grid column math. Minimum tile size grows with available width
// (168 + availW*growth%), so bigger windows get bigger tiles. `growth` is
// ui.tileGrowth; grids pass it in so the setting applies live.
Item {
    visible: false
    property real growth: 4

    // The margin every view leaves (theme `insets.page`), so a grid and a list of
    // the same content get the same rect and tile size. Bindings re-evaluate when the
    // theme changes.
    readonly property int padLeft: Theme.inset("page", "left")
    readonly property int padTop: Theme.inset("page", "top")
    readonly property int padRight: Theme.inset("page", "right")
    readonly property int padBottom: Theme.inset("page", "bottom")
    // the pair a full-width box loses, which is how every view asks for it
    readonly property int padX: padLeft + padRight
    readonly property int padY: padTop + padBottom

    // Where a window stops being wide enough to put two things side by side.
    // The now-playing page and the player bar rearrange on the SAME number, so
    // they change together instead of one at a time.
    readonly property int narrowW: 820

    // Lists hold to a readable column (as Spotify and SoundCloud do); full-width
    // rows lose the eye between title and artist. Grids use the width for more tiles.
    readonly property int listMaxW: 1000
    function listW(availW) { return Math.min(availW, listMaxW) }
    // A list across its page, centred. Rows ruled apart, short of listMaxW: they start as far from
    // the page's left edge as they end from the scrollbar on the right
    readonly property bool listLeads: Theme.rowEdgeSet
    function listWidth(pageW) {
        const w = listW(Math.max(0, pageW - padX))
        return listLeads && w < listMaxW ? Math.max(0, pageW - listLead() - padRight) : w
    }
    function listX(pageW) {
        const w = listW(Math.max(0, pageW - padX))
        return listLeads && w < listMaxW ? listLead() : Math.round((pageW - w) / 2)
    }
    function listLead() { return Math.min(padLeft, Theme.mainInset("scrollbar", "left")) }

    // A thumbnail-list row grows with its column instead of staying at the
    // size a narrow window needs. 52px of row and a 64px thumb read fine at
    // 400px wide and look lost at 1000: the references use a noticeably
    // larger tile once there is room for one.
    // Both take the row's own width: given its content's, the thumbnail steps one row inset
    // (20 px in Swiss) after the height
    function rowH(w) { return w >= 760 ? 64 : 52 }
    function rowThumbW(w) { return Theme.art(w >= 760 ? 96 : 64) }

    // `g` is passed rather than read from the singleton on purpose: a binding
    // that calls a function does not depend on what the function happens to
    // read, so tile growth would stop applying live the moment the formula
    // moved in here. Callers pass GridUi.growth and stay bound to it.
    function colsFor(availW, g) {
        return Math.max(1, Math.floor(availW / (Theme.art(168) + availW * g / 100)))
    }
    // Tile math floors to device pixels, not logical ones: at 200% a logical floor
    // jumps two device px per tile every few drag steps. `dev` equals floor at 100%.
    // Main.qml pushes the window's ratio; 1 until then.
    property real dpr: 1
    function dev(v) { return Math.floor(v * dpr) / dpr }
    // A knob centred on a track must differ from it by an even number of device
    // pixels, or it sits half a pixel off (at 1.9, a 16px knob over a 6px track).
    // Sizes snap to device pixels; the knob gives or takes one to match.
    function snap(v) { return Math.max(1, Math.round(v * dpr)) / dpr }
    // a position on the nearest whole device pixel
    function onGrid(v) { return Math.round(v * dpr) / dpr }
    function knobOn(knob, track) {
        const k = Math.max(1, Math.round(knob * dpr)), t = Math.max(1, Math.round(track * dpr))
        return ((k - t) % 2 === 0 ? k : k + 1) / dpr
    }
    // where a centred child of height h starts inside a parent of height H,
    // on a whole device pixel
    function centreIn(H, h) { return Math.round((H - h) * dpr / 2) / dpr }

    function cellWFor(availW, g) {
        return Math.max(1, dev(availW / colsFor(availW, g)))
    }
    // Spreads the floor's leftover (availW % cols) a pixel per column instead of at
    // the right edge, where it breathes during a left-edge drag and shifts the last
    // column and scrollbar. The pixel goes in the gap: a wider card is taller (16:9
    // art) and captions go ragged. `slack` is in device pixels; the views compute it.
    function slackX(col, slack) { return Math.min(col, slack) / dpr }
    function slackOf(availW, cols, cellW) { return Math.round((availW - cols * cellW) * dpr) }
    // 53 is the caption band in 160px design units (MediaTile's 45px text block
    // plus padding, two title lines and one meta line), scaled with type or the third
    // line falls off the card. Read once per theme, not per tile inside cellHFor.
    // The card text's line heights over the ones 53 was set for (two title lines at 0.95 of
    // 10px, one meta line of 9px): a step's line, else the font's own at the step's size.
    readonly property int captionBand: Theme.sp(53) + captionDelta
    readonly property int captionDelta: {
        const r = Theme.typeOn ? Theme.typeRamp : null
        if (!r || !r.on) return 0
        const t = Theme.step("cardTitle@10"), m = Theme.step("cardMeta@9")
        const em = Theme.fmCur.height / Theme.fmCur.font.pixelSize
        const tl = t.line > 0 ? t.line : 0.95 * em * t.ref, ml = m.line > 0 ? m.line : em * m.ref
        return Math.round((2 * (tl - 0.95 * em * 10) + (ml - em * 9)) * Theme.uiScale * Theme.fontScale)
    }
    function cellHFor(cellW) {
        return dev((cellW - 8) * 9 / 16)
             + Math.round(captionBand * (cellW - 8) / 160 * dpr) / dpr
    }
    // Thumbnail decode size. Qt decodes at file size unless told: a 720x404 cover
    // is 1.16MB for a 274px card, and the pixmap cache held about one, so scrolling
    // back re-decoded (568ms vs 38ms once they fit). libjpeg scales during decode.
    // Must be a constant: bound to a live width it re-decodes and blanks on drag.
    property string thumbQuality: "medium"
    readonly property int cardPx: thumbQuality === "low" ? 180
                                : thumbQuality === "high" ? 720 : 360
    // Artwork goes through the cache that keeps the decoded frame. Qt holds
    // unreferenced pixmaps against a 2MB budget, so a row scrolled back into
    // view was decoded again — see ThumbImageProvider. Only http sources: a
    // local file or a data: url is already cheap and Image handles it.
    // `shown`: the Image's visible; `item`: where it sits. While the picker previews a filter,
    // only pictures on screen take it, hidden and scrolled-off ones keep the saved one.
    function art(url, shown, item) { return filtered(url, live(shown, item) ? Theme.mediaArtCodeShown : Theme.mediaArtCodeSaved, true) }
    // a channel's avatar or banner, under the theme's channel filter
    function channel(url, shown, item) { return filtered(url, live(shown, item) ? Theme.mediaChannelsCodeShown : Theme.mediaChannelsCodeSaved, true) }
    // a picture shown by its own url (Now playing, the bar, under the video), filtered as art
    function tone(url, shown, item) { return filtered(url, live(shown, item) ? Theme.mediaArtCodeShown : Theme.mediaArtCodeSaved, false) }
    function live(shown, item) {
        if (shown === false) return false
        if (!Theme.mediaPreviewing || !item) return true
        const w = item.Window.window
        if (!w) return true
        const p = item.mapToItem(null, 0, 0)
        if (p.x < w.width && p.y < w.height && p.x + item.width > 0 && p.y + item.height > 0) return true
        // Off screen: asked again on the next look, so one scrolled in takes the preview
        // without waiting for OK. Only these read it; one on screen follows the code.
        return lookTick < 0
    }
    // While a preview runs, a look every 200 ms at the pictures off screen
    property int lookTick: 0
    Timer {
        interval: 200; repeat: true
        running: Theme.mediaPreviewing
        onTriggered: GridUi.lookTick = (GridUi.lookTick + 1) % 1000000
    }
    // While a media filter previews, a picture keeps its frame until the re-filtered one is
    // decoded: retainWhileLoading, and Loading with a frame held counts as shown
    readonly property bool retain: Theme.mediaHold
    // A pixelate or a dither on the pictures: each dot a block, drawn without smoothing
    // ...and decoded at a whole fraction of their size on screen: the smallest k with
    // size / k within `base`, so k device pixels a picture pixel and the dots land whole.
    // Decoding at the device size itself (k 1) costs 2.1x the cycles a card.
    // `base` < 0: no cap (one large picture).
    function decodeSize(w, h, dpr, base) {
        const dw = Math.round(w * dpr), dh = Math.round(h * dpr)
        if (dw <= 0 || dh <= 0) return Qt.size(Math.max(base, 0), 0)
        const k = base > 0 ? Math.max(1, Math.ceil(dw / base)) : 1
        return Qt.size(Math.round(dw / k), Math.round(dh / k))
    }
    readonly property bool cellPictures: /(^|;)(1|10):/.test(Theme.mediaArtCodeShown) || /(^|;)(1|10):/.test(Theme.mediaChannelsCodeShown)
    function held(status, implicitW) { return retain && status === Image.Loading && implicitW > 0 }
    // a filtered picture always goes through the provider: it decodes and filters once
    function filtered(url, code, viaCache) {
        let u = url || ""
        if (u.length === 0) return ""
        if (u.startsWith("//")) u = "https:" + u   // YouTube's channel avatars come scheme-relative
        if (code.length) return "image://thumb/mf/" + code + "/" + u
        return viaCache && u.startsWith("http") ? "image://thumb/" + u : u
    }
    // Memory: "smooth" builds ahead and keeps everything; "balanced" builds on first
    // use; "low" also gives back what is closed
    property string memory: "smooth"
    readonly property int rowPx:  thumbQuality === "low" ? 90
                                : thumbQuality === "high" ? 360 : 180
    // Where a view's top goes when its origin moves, or NaN to leave contentY. A
    // view with its header inside keeps it at negative content y, so header reflow
    // moves originY while row 0 stays at 0. Writing contentY ends a flick in Qt (even
    // the same value), and early in a fling from the top it snaps back to the start,
    // so while `driven` (user dragging/flinging) nothing is written.
    function originHold(driven, atTop, base, originY, delta) {
        if (driven) return NaN
        if (atTop) return originY
        // the delta is owed only to a viewport looking AT the header; the rows
        // below it never moved
        if (base < 0) return Math.max(originY, base + delta)
        return NaN
    }

    // Without the app's settings — a QML test that builds a slider, which
    // reads the device grid here — the defaults stand
    readonly property bool hasSettings: typeof Settings !== "undefined" && Settings !== null
    function refresh() {
        if (!hasSettings) return
        growth = Number(Settings.uiGet("tileGrowth", 4))
        thumbQuality = String(Settings.uiGet("thumbQuality", "medium"))
        memory = String(Settings.uiGet("memory", "smooth"))
    }
    Component.onCompleted: refresh()
    Connections {
        target: GridUi.hasSettings ? Settings : null
        ignoreUnknownSignals: true
        function onChanged() { GridUi.refresh() }
    }
}
