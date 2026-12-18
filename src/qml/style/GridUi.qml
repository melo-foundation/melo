pragma Singleton
import QtQuick

Item {
    visible: false
    property real growth: 4

    readonly property int padLeft: Theme.inset("page", "left")
    readonly property int padTop: Theme.inset("page", "top")
    readonly property int padRight: Theme.inset("page", "right")
    readonly property int padBottom: Theme.inset("page", "bottom")
    readonly property int padX: padLeft + padRight
    readonly property int padY: padTop + padBottom

    readonly property int narrowW: 820

    readonly property int listMaxW: 1000
    function listW(availW) { return Math.min(availW, listMaxW) }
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

    function rowH(w) { return w >= 760 ? 64 : 52 }
    function rowThumbW(w) { return Theme.art(w >= 760 ? 96 : 64) }

    function colsFor(availW, g) {
        return Math.max(1, Math.floor(availW / (Theme.art(168) + availW * g / 100)))
    }
    property real dpr: 1
    function dev(v) { return Math.floor(v * dpr) / dpr }
    function snap(v) { return Math.max(1, Math.round(v * dpr)) / dpr }
    function onGrid(v) { return Math.round(v * dpr) / dpr }
    function knobOn(knob, track) {
        const k = Math.max(1, Math.round(knob * dpr)), t = Math.max(1, Math.round(track * dpr))
        return ((k - t) % 2 === 0 ? k : k + 1) / dpr
    }
    function centreIn(H, h) { return Math.round((H - h) * dpr / 2) / dpr }

    function cellWFor(availW, g) {
        return Math.max(1, dev(availW / colsFor(availW, g)))
    }
    function slackX(col, slack) { return Math.min(col, slack) / dpr }
    function slackOf(availW, cols, cellW) { return Math.round((availW - cols * cellW) * dpr) }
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
    property string thumbQuality: "medium"
    readonly property int cardPx: thumbQuality === "low" ? 180
                                : thumbQuality === "high" ? 720 : 360
    function art(url, shown, item, src) { return filtered(url, live(shown, item) ? Theme.mediaArtCodeShown : Theme.mediaArtCodeSaved, true, src) }
    function channel(url, shown, item) { return filtered(url, live(shown, item) ? Theme.mediaChannelsCodeShown : Theme.mediaChannelsCodeSaved, true) }
    function tone(url, shown, item, src) { return filtered(url, live(shown, item) ? Theme.mediaArtCodeShown : Theme.mediaArtCodeSaved, false, src) }
    function live(shown, item) {
        if (shown === false) return false
        if (!Theme.mediaPreviewing || !item) return true
        const w = item.Window.window
        if (!w) return true
        const p = item.mapToItem(null, 0, 0)
        if (p.x < w.width && p.y < w.height && p.x + item.width > 0 && p.y + item.height > 0) return true
        return lookTick < 0
    }
    property int lookTick: 0
    Timer {
        interval: 200; repeat: true
        running: Theme.mediaPreviewing
        onTriggered: GridUi.lookTick = (GridUi.lookTick + 1) % 1000000
    }
    readonly property bool retain: Theme.mediaHold
    function decodeSize(w, h, dpr, base) {
        const dw = Math.round(w * dpr), dh = Math.round(h * dpr)
        if (dw <= 0 || dh <= 0) return Qt.size(Math.max(base, 0), 0)
        const k = base > 0 ? Math.max(1, Math.ceil(dw / base)) : 1
        return Qt.size(Math.round(dw / k), Math.round(dh / k))
    }
    readonly property bool cellPictures: /(^|;)(1|10):/.test(Theme.mediaArtCodeShown) || /(^|;)(1|10):/.test(Theme.mediaChannelsCodeShown)
    function held(status, implicitW) { return retain && status === Image.Loading && implicitW > 0 }
    function filtered(url, code, viaCache, src) {
        let u = url || ""
        if (u.length === 0) return ""
        if (u.startsWith("//")) u = "https:" + u
        const s = src || ""
        const server = u.startsWith("http") && ((s.length > 0 && s !== "youtube") || !viaCache) && serverPicture(u)
        const own = server && /^[A-Za-z0-9._-]+$/.test(s) ? "src/" + s + "/" : ""
        if (code.length) return "image://thumb/" + own + "mf/" + code + "/" + u
        return u.startsWith("http") && (viaCache || server) ? "image://thumb/" + own + u : u
    }
    function srcOf(row) { return row ? (row.src || row.source || "") : "" }
    property var signer: typeof PictureSigner !== "undefined" ? PictureSigner : null
    function serverPicture(u) { return !!signer && signer.revision >= 0 && signer.signs(u) }
    function plain(url, src) { return filtered(url, "", false, src) }
    property string memory: "smooth"
    readonly property var memoryLevels: ({
        smooth:   { memoryAhead: true,  memoryPages: false, memoryWindows: false, memoryMini: false, memoryHelpers: "keep",
                    memoryReclaim: false, memoryCompact: false,
                    heldSongs: "both", heldMinutes: 20, heldMemoryMb: 64, heldDiskMb: 1024 },
        balanced: { memoryAhead: false, memoryPages: false, memoryWindows: false, memoryMini: false, memoryHelpers: "idle",
                    memoryReclaim: false, memoryCompact: false,
                    heldSongs: "both", heldMinutes: 20, heldMemoryMb: 16, heldDiskMb: 1024 },
        low:      { memoryAhead: false, memoryPages: true,  memoryWindows: true,  memoryMini: true,  memoryHelpers: "soon",
                    memoryReclaim: true,  memoryCompact: true,
                    heldSongs: "disk", heldMinutes: 20, heldMemoryMb: 16, heldDiskMb: 1024 }
    })
    function leverAt(level, key) {
        const set = memoryLevels[level]
        if (set) return set[key]
        const v = typeof Settings !== "undefined" && Settings !== null ? Settings.uiGet(key, undefined) : undefined
        const d = memoryLevels.smooth[key]
        return v === undefined || v === null || typeof v !== typeof d ? d : v
    }
    function lever(key) { return leverAt(memory, key) }
    function applyLevers() {
        buildAhead = lever("memoryAhead")
        releasePages = lever("memoryPages")
        releaseClosed = lever("memoryWindows")
        releaseMain = lever("memoryMini")
    }
    onMemoryChanged: applyLevers()
    property bool buildAhead: true
    property bool releasePages: false
    property bool releaseClosed: false
    property bool releaseMain: false
    readonly property int rowPx:  thumbQuality === "low" ? 90
                                : thumbQuality === "high" ? 360 : 180
    function originHold(driven, atTop, base, originY, delta) {
        if (driven) return NaN
        if (atTop) return originY
        if (base < 0) return Math.max(originY, base + delta)
        return NaN
    }

    readonly property bool hasSettings: typeof Settings !== "undefined" && Settings !== null
    function refresh() {
        if (!hasSettings) return
        growth = Number(Settings.uiGet("tileGrowth", 4))
        thumbQuality = String(Settings.uiGet("thumbQuality", "medium"))
        memory = String(Settings.uiGet("memory", "smooth"))
        applyLevers()
    }
    Component.onCompleted: refresh()
    Connections {
        target: GridUi.hasSettings ? Settings : null
        ignoreUnknownSignals: true
        function onChanged() { GridUi.refresh() }
    }
}
