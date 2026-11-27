import QtQuick
import QtQuick.Controls as QQC
import ".."
import "discography.js" as Disco
import "downloads.js" as Dl

// The channel page's Discography mode: the whole discography as one list of
// releases that open in place to their tracks, newest first; a channel's
// uploads by month. ChannelView hands it the creator and its sections, and
// its header, which sits at the top of this list.
Item {
    id: view
    property var trackMenu: null      // Main.openTrackMenu(t, sx, sy)
    // a release or playlist row's menu: Main.openPlaylistMenu
    signal playlistMenu(string playlistId, string title, var album, real sceneX, real sceneY, var creator)
    signal openPlaylist(string playlistId, string title, var album)
    // the sidecar call; a test hands in its own
    property var rpc: (method, params, cb) => sidecar.rpc(method, params, cb)
    readonly property bool hasPlayer: typeof PlayerState !== "undefined"
    // the slot the channel's header goes in, and how tall it is
    property Item listSlot: null
    property Item gridSlot: null
    readonly property Item headSlot: asGrid ? gridSlot : listSlot
    property real headHeight: 0
    readonly property Flickable scroller: asGrid ? cardGrid : list

    property var creator: null
    property var sections: ({})       // key -> section
    property var modes: []
    property string mode: ""
    property string sort: "newest"
    property string filter: "all"
    property string error: ""
    // per mode: { rows, continuation, loaded, failed }
    property var modeData: ({})
    property var openKeys: ({})
    property var tracksOf: ({})
    property int serial: 0             // a newer creator drops older replies
    property double now: Date.now()

    ListModel { id: rows }
    // the grid's cards: the releases and videos of `rows`, no headings or tracks
    ListModel { id: cards }
    function put(list) {
        Disco.applyRows(rows, list)
        Disco.applyRows(cards, list.filter((r) => r.rk === "release" || r.rk === "video"))
    }
    // "library-layout": list | compact rows, or grid cards
    property string layout: "list"
    readonly property bool compact: layout === "compact"
    readonly property bool asGrid: layout === "grid"

    function reset() {
        serial++
        creator = null; sections = ({}); modes = []; mode = ""; error = ""
        modeData = ({}); openKeys = ({}); tracksOf = ({})
        sort = "newest"; filter = "all"
        now = Date.now()
    }

    // the header in view; a new order or mode keeps the toolbar in view
    function toTop() { list.contentY = list.originY; cardGrid.contentY = cardGrid.originY }
    function toList() {
        for (const v of [list, cardGrid]) {
            const bar = v.originY + view.headHeight
            if (v.contentY > bar) v.contentY = bar
        }
    }

    // skeletons while the creator loads
    function clear() {
        reset()
        rows.clear(); cards.clear()
        list.forceLayout()
        view.toTop()
        view.put(skeletons("releases"))
    }
    // the creator and creator/sections' sections, as ChannelView has them
    function show(c, secList) {
        if (!c) return
        if (creator && creator.id === c.id && modes.length) return
        clear()
        const secs = {}
        for (const x of secList || []) if (!secs[x.key]) secs[x.key] = x
        sections = secs
        creator = c
        modes = Disco.modesFor(c.kind, c.sections, c.tabs)
        console.log("[creator-ui] " + c.kind + " " + c.name + " modes=" + modes.map((m) => m.key).join(","))
        setMode(modes.length ? modes[0].key : "")
    }
    // ---- modes ----

    function skeletons(m) {
        const n = Math.max(6, Math.ceil(Math.max(list.height, 600) / Theme.sp(60)))
        const out = [Disco.row({ rk: "head", key: "skel:head", placeholder: true })]
        for (let i = 0; i < n; i++)
            out.push(Disco.row({ rk: m === "releases" || m === "playlists" || m === "podcasts" ? "release" : "video",
                                 key: "skel:" + i, placeholder: true }))
        return out
    }

    function setMode(m) {
        mode = m
        const d = modeData[m]
        if (d && d.loaded) { render(); view.toList(); return }
        view.put(skeletons(m))
        view.toList()
        if (!d) loadMode(m)
    }

    function store(m, d) {
        const all = Object.assign({}, modeData)
        all[m] = d
        modeData = all
        console.log("[creator-ui] " + m + " items=" + d.rows.length + (d.failed ? " failed" : "")
                    + (d.continuation ? " more" : ""))
        if (mode === m) render()
    }

    function sectionRows(key) {
        const sec = sections[key]
        return sec ? Disco.itemRows(sec.items) : []
    }

    function loadMode(m) {
        const s = serial
        const c = creator
        modeData[m] = { rows: [], continuation: "", loaded: false }
        if (m === "releases" && Disco.isMusic(c.kind)) {
            // both lists whole, then shown at once, so nothing reorders under the reader
            const got = { albums: null, singles: null }
            const done = () => {
                if (s !== view.serial || got.albums === null || got.singles === null) return
                view.store(m, { rows: Disco.releaseRows(got.albums, got.singles), continuation: "", loaded: true })
            }
            for (const k of ["albums", "singles"]) {
                const sec = sections[k]
                const items = sec ? sec.items.filter((i) => i.type === "release").map((i) => i.release) : []
                if (sec && sec.more && sec.more.browseId && sec.more.browseId.startsWith("MPAD")) {
                    rpc("creator/discography", { browseId: sec.more.browseId, params: sec.more.params, lang: c.lang || "" }, (r) => {
                        const all = r.ok && r.result ? (r.result.releases || []) : []
                        got[k] = all.length ? all : items
                        done()
                    })
                } else got[k] = items
            }
            done()
            return
        }
        if (c.kind === "podcast" && (m === "episodes" || (m === "podcasts" && sections.podcasts))) {
            store(m, { rows: sectionRows(m), continuation: "", loaded: true })
            return
        }
        if ((c.tabs || []).indexOf(m === "releases" ? "releases" : m) < 0) {
            // a Topic channel has no tabs: YouTube Music's own Videos shelf
            store(m, { rows: sectionRows(m), continuation: "", loaded: true })
            return
        }
        rpc("creator/tab", { id: c.id, tab: m }, (r) => {
            if (s !== view.serial) return
            if (!r.ok || !r.result) { view.store(m, { rows: [], continuation: "", loaded: true, failed: true }); return }
            view.store(m, { rows: Disco.itemRows(r.result.items), continuation: r.result.continuation || "", loaded: true })
            Qt.callLater(view.maybeMore)
        })
    }

    property bool fetchingMore: false
    function loadMore() {
        const d = modeData[mode]
        if (fetchingMore || !d || !d.loaded || !d.continuation) return
        fetchingMore = true
        const s = serial, m = mode
        rpc("creator/tabMore", { id: creator.id, token: d.continuation }, (r) => {
            view.fetchingMore = false
            if (s !== view.serial) return
            const more = r.ok && r.result ? Disco.itemRows(r.result.items) : []
            const seen = {}
            for (const x of d.rows) seen[x.key] = true
            view.store(m, { rows: d.rows.concat(more.filter((x) => !seen[x.key])),
                            continuation: more.length ? (r.result.continuation || "") : "", loaded: true })
            Qt.callLater(view.maybeMore)
        })
    }
    // atYEnd fires only on a change: a page that does not fill the view asks again
    function maybeMore() {
        const v = view.asGrid ? cardGrid : list
        if (v.count > 0 && (v.contentHeight <= v.height || v.atYEnd)) loadMore()
    }

    function shownRows() {
        const d = modeData[mode]
        if (!d) return []
        const base = mode === "releases" && Disco.isMusic(creator.kind)
                   ? Disco.releaseList(d.rows, sort, filter)
                   : Disco.withMonths(d.rows, now, "")
        return Disco.withTracks(base, openKeys, tracksOf)
    }
    function render() {
        view.put(shownRows())
        const d = modeData[mode]
        view.empty = !!(d && d.loaded) && rows.count === 0
        view.failed = !!(d && d.failed)
    }
    property bool empty: false
    property bool failed: false
    // a new order starts from its top
    onSortChanged: if (modeData[mode] && modeData[mode].loaded) { render(); view.toList() }
    onFilterChanged: if (modeData[mode] && modeData[mode].loaded) { render(); view.toList() }

    // ---- releases ----

    function indexOfKey(key) {
        for (let i = 0; i < rows.count; i++) if (rows.get(i).key === key) return i
        return -1
    }
    function releaseRef(m) {
        return { browseId: m.browseId, playlistId: m.playlistId, title: m.title, type: m.type, year: m.year }
    }
    // a release's tracks, cached for the page
    function fetchTracks(rel, cb) {
        if (tracksOf[rel.key]) { cb(tracksOf[rel.key]); return }
        const call = rel.browseId ? ["yt/getAlbum", { browseId: rel.browseId, playlistId: rel.playlistId }]
                                  : ["yt/getPlaylistTracks", { playlistId: rel.playlistId }]
        const s = serial, t0 = Date.now()
        rpc(call[0], call[1], (r) => {
            if (s !== view.serial) return
            const ts = r.ok && r.result && r.result.ok ? (r.result.tracks || []) : []
            console.log("[creator-ui] tracks " + rel.key + " n=" + ts.length + " in " + (Date.now() - t0) + "ms")
            tracksOf[rel.key] = ts.map((t) => Object.assign({}, t, { source: "youtube" }))
            cb(tracksOf[rel.key])
        })
    }
    function toggle(index) {
        const m = rows.get(index)
        const key = m.key
        if (openKeys[key]) {
            delete openKeys[key]
            let n = 0
            while (index + 1 + n < rows.count && rows.get(index + 1 + n).owner === key) n++
            rows.setProperty(index, "expanded", false)
            if (n) rows.remove(index + 1, n)
            return
        }
        openKeys[key] = true
        rows.setProperty(index, "expanded", true)
        const cached = tracksOf[key]
        const first = cached ? Disco.trackRows(key, cached) : Disco.skeletonTracks(key, Disco.guessTracks(m.type))
        for (let i = 0; i < first.length; i++) rows.insert(index + 1 + i, first[i])
        if (cached) return
        const rel = { key: key, browseId: m.browseId, playlistId: m.playlistId }
        fetchTracks(rel, (ts) => {
            if (!view.openKeys[key]) return
            const at = view.indexOfKey(key)
            if (at < 0) return
            let n = 0
            while (at + 1 + n < rows.count && rows.get(at + 1 + n).owner === key) n++
            const real = Disco.trackRows(key, ts)
            // skeletons become their tracks in place; the rest goes in or out after them
            for (let i = 0; i < Math.min(n, real.length); i++) rows.set(at + 1 + i, real[i])
            for (let i = n; i < real.length; i++) rows.insert(at + 1 + i, real[i])
            if (n > real.length) rows.remove(at + 1 + real.length, n - real.length)
        })
    }
    function playRelease(m, shuffle) {
        fetchTracks({ key: m.key, browseId: m.browseId, playlistId: m.playlistId }, (ts) => {
            if (ts.length) Player.playQueue(shuffle ? Disco.shuffled(ts) : ts, 0)
        })
    }
    function playTrack(m) {
        const ts = tracksOf[m.owner]
        if (ts && ts.length) Player.playQueue(ts, Math.max(0, m.num - 1))
    }
    // the playable uploads on screen, from this one
    function playVideo(index) {
        const ts = []
        let at = 0
        for (let i = 0; i < rows.count; i++) {
            const r = rows.get(i)
            if (r.rk !== "video" || r.placeholder || !r.playable) continue
            if (i === index) at = ts.length
            ts.push(Disco.trackOf(r))
        }
        if (ts.length) Player.playQueue(ts, at)
    }


    readonly property bool music: creator !== null && Disco.isMusic(creator.kind)
    // ---------- toolbar: what is listed, and how ----------
    component Chip: SelectTab {
        property string value
        property string current
        signal pick(string v)
        active: current === value
        hover: chipMa.containsMouse; pressed: chipMa.pressed
        style: Theme.chips
        fontSize: 11
        width: implicitWidth; height: Theme.chipCell(22)
        MouseArea { id: chipMa; anchors.fill: parent; hoverEnabled: true; onClicked: parent.pick(parent.value) }
    }
    // headerGrid: the page runs to the frame; the toolbar is a ruled row of cells, the cards butt it
    readonly property bool ruled: Theme.headerGrid
    readonly property real rule: Theme.gridRule
    readonly property color ruleColour: Theme.roleColour(Theme.scoped("border", view))
    // the channel's header keeps the page inset
    readonly property real inset: ruled ? GridUi.padLeft : 0
    component Toolbar: Flow {
        id: toolbar
        spacing: view.ruled ? -view.rule : Theme.gap(14)

        Item {
            width: modeRow.width; height: Theme.chipCell(26)
            visible: view.modes.length > 1
            SegmentTrack { strip: modeRow; style: Theme.chips; separator: Theme.chipSeparator }
            Row {
                id: modeRow
                objectName: "modeRow"
                anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.chipStrip(Theme.gap(2))
                Repeater {
                    model: view.modes
                    Chip { required property var modelData
                           objectName: "discoMode-" + modelData.key
                           value: modelData.key; label: modelData.label; current: view.mode
                           onPick: (v) => view.setMode(v) }
                }
            }
        }
        Item {
            width: sortRow.width; height: Theme.chipCell(26)
            visible: view.mode === "releases" && view.music
            SegmentTrack { strip: sortRow; style: Theme.chips; separator: Theme.chipSeparator }
            Row {
                id: sortRow
                objectName: "sortRow"
                anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.chipStrip(Theme.gap(2))
                Chip { value: "newest"; label: "Newest"; current: view.sort; onPick: (v) => view.sort = v }
                Chip { value: "oldest"; label: "Oldest"; current: view.sort; onPick: (v) => view.sort = v }
                Chip { value: "type"; label: "Type"; current: view.sort; onPick: (v) => view.sort = v }
            }
        }
        Item {
            width: filterRow.width; height: Theme.chipCell(26)
            visible: view.mode === "releases" && view.music
            SegmentTrack { strip: filterRow; style: Theme.chips; separator: Theme.chipSeparator }
            Row {
                id: filterRow
                objectName: "filterRow"
                anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.chipStrip(Theme.gap(2))
                Chip { value: "all"; label: "All"; current: view.filter; onPick: (v) => view.filter = v }
                Chip { value: "albums"; label: "Albums"; current: view.filter; onPick: (v) => view.filter = v }
                Chip { value: "singles"; label: "Singles"; current: view.filter; onPick: (v) => view.filter = v }
            }
        }
    }
    // the list's header: the channel's header, then the toolbar
    component ListHead: Column {
        id: lh
        property bool forGrid: false
        // in the grid the cards' header sits under the frame's rule: its own inset is that much more
        readonly property real shift: view.ruled && forGrid ? view.rule : 0
        spacing: view.ruled ? 0 : Theme.gap(14)
        bottomPadding: view.ruled ? (forGrid ? -view.rule : 0) : Theme.gap(10)
        Item {
            width: parent.width
            height: view.headHeight + (view.ruled ? Theme.gap(14) : 0)
            Item {
                id: slot
                x: view.inset + lh.shift
                width: parent.width - 2 * view.inset - lh.shift
                height: view.headHeight
                Component.onCompleted: if (lh.forGrid) view.gridSlot = slot; else view.listSlot = slot
            }
        }
        Item {
            width: parent.width; height: tb.height
            Toolbar { id: tb; x: view.ruled && !lh.forGrid ? -view.rule : 0; width: parent.width + (view.ruled ? view.rule * (lh.forGrid ? 1 : 2) : 0) }
            // in the grid the toolbar's row runs between two rules, frame to frame
            Rectangle { visible: view.ruled; x: tb.x; width: tb.width; height: view.rule; color: view.ruleColour }
            Rectangle { visible: view.ruled; x: tb.x; y: tb.height - view.rule; width: tb.width; height: view.rule; color: view.ruleColour }
        }
    }

    // ---------- the list ----------
    ListView {
        id: list
        objectName: "creatorList"
        // the header sits at negative content y; while at the top, the top
        // follows it as the header grows (as SearchView's lists do)
        property bool atTop: true
        onContentYChanged: atTop = contentY <= originY + 1
        function holdTop() { if (visible && !moving && !dragging && (atTop || contentY < originY)) contentY = originY }
        onOriginYChanged: holdTop()
        onContentHeightChanged: { holdTop(); if (!view.fetchingMore) Qt.callLater(view.maybeMore) }
        onVisibleChanged: holdTop()
        QQC.ScrollBar.vertical: listBar
        anchors.fill: parent
        visible: !view.asGrid
        header: ListHead { width: list.width - Theme.mainScrollGutter }
        // the empty and failed states, under the header
        footer: Item {
            width: list.width - Theme.mainScrollGutter
            height: emptyText.visible ? Theme.sp(80) : 0
            EmptyNote {
                id: emptyText
                visible: view.error.length > 0 || view.empty
                text: view.error.length ? view.error
                    : view.failed ? "Couldn't load"
                    : view.mode === "releases" ? "No releases" : "Nothing here"
                fault: view.error.length > 0 || view.failed
                ink: fault ? "highlight" : "textFaint"
                size: 12
                // the footer already stops at the scroll column
                gutter: 0
            }
        }
        // the layout's other view holds no delegates: it would build and keep a screenful unseen
        model: view.asGrid ? null : rows
        clip: true
        spacing: Theme.gap(2)
        reuseItems: true
        cacheBuffer: 400
        boundsBehavior: Flickable.StopAtBounds
        onAtYEndChanged: if (atYEnd && count > 0) view.loadMore()

        delegate: Surface {
            id: r
            objectName: "discoRow-" + index
            // pooled at whatever a transition left; back at full on reuse
            ListView.onPooled: visible = false
            ListView.onReused: { visible = true; opacity = 1 }
            required property int index
            required property var model
            readonly property string rk: model.rk
            readonly property bool head: rk === "head"
            readonly property bool rel: rk === "release"
            readonly property bool trk: rk === "track"
            readonly property bool vid: rk === "video"
            readonly property bool ph: model.placeholder === true
            readonly property bool current: (trk || vid) && view.hasPlayer && PlayerState.hasTrack
                                            && PlayerState.currentTrack.id === model.vid
            // a track by others than the creator names them on a second line
            readonly property bool byOthers: trk && !!model.channel && model.channel.length > 0 && view.creator !== null
                                             && model.channel !== view.creator.name
            width: Math.max(0, list.width - Theme.mainScrollGutter)
            height: view.compact ? Theme.sp(head ? 30 : 26)
                  : head ? Theme.sp(34) : trk ? Theme.sp(byOthers ? 42 : 30) : rel ? Theme.sp(58) : Theme.sp(GridUi.rowH(width))
            // compact: one line, the release's or video's meta after its title
            readonly property string meta: rel ? Disco.releaseMeta(model)
                                         : Downloads.prefix(model.vid) + (vid ? Disco.videoMeta(model) : byOthers ? model.channel : "")
            radius: (Theme.radii.row < 0 ? height / 2 : Theme.radii.row)
            HoverMark { on: !r.head && !r.ph && !r.current && (ma.containsMouse || playMa.containsMouse) }
            role: head ? "" : current ? "selected" : ma.containsMouse || playMa.containsMouse ? "hover" : ""
            opacity: vid && !model.playable ? 0.6 : 1

            // heading: a year, a type or a month
            SkeletonText {
                font.capitalization: Theme.labelCaps
                visible: r.head
                anchors.left: parent.left
                anchors.leftMargin: Theme.inset("row", "left")
                anchors.bottom: parent.bottom
                anchors.bottomMargin: Theme.gap(4)
                width: Math.max(0, parent.width - Theme.gap(16))
                text: r.head ? r.model.label : ""
                ink: "textSoft"
                loading: r.head && r.ph
                placeholderWidth: Theme.sp(60); barHeight: 13
                font { pixelSize: Theme.fs(13); weight: Theme.weightBold; family: Theme.fontFamily }
            }

            Row {
                visible: !r.head
                anchors.fill: parent
                anchors.leftMargin: Theme.inset("row", "left") + (r.trk ? Theme.sp(30) : 0)
                anchors.rightMargin: Theme.rowInset("right", 0)
                anchors.topMargin: r.trk ? 0 : Theme.rowInset("top", 0)
                anchors.bottomMargin: r.trk ? 0 : Theme.rowInset("bottom", 0)
                spacing: Theme.gap(10)

                Icon {   // an open release points down
                    visible: r.rel
                    anchors.verticalCenter: parent.verticalCenter
                    name: "chevron"; size: Theme.glyph(12)
                    ink: r.ph ? "textFaint" : "textDim"
                    rotation: r.model.expanded ? 90 : 0
                    Behavior on rotation { NumberAnimation { duration: 120 } }
                }
                InkText {   // track number
                    visible: r.trk
                    width: Theme.sp(22)
                    anchors.verticalCenter: parent.verticalCenter
                    horizontalAlignment: Text.AlignRight
                    text: r.trk ? r.model.num : ""
                    ink: r.current ? "highlight" : "textFaint"
                    font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                }
                Skeleton {
                    picture: artImg
                    id: art
                    visible: (r.rel || r.vid) && !view.compact
                    readonly property real side: r.rel ? Theme.sp(44) : GridUi.rowThumbW(r.width)
                    width: side
                    height: r.rel ? side : Math.round(side * 9 / 16)
                    radius: Theme.radii.small
                    anchors.verticalCenter: parent.verticalCenter
                    shimmer: r.ph
                    Image {
                        id: artImg
                        anchors.fill: parent
                        // not fetched while the page is hidden, kept once shown (see MediaTile)
                        property bool everShown: false
                        onVisibleChanged: if (visible) everShown = true
                        Component.onCompleted: if (visible) everShown = true
                        source: !(visible || everShown) || !(r.rel || r.vid) ? "" : GridUi.art(r.model.thumbnail, visible, parent); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
                        fillMode: Image.PreserveAspectCrop; asynchronous: true
                        sourceSize: GridUi.cellPictures ? GridUi.decodeSize(width, height, Screen.devicePixelRatio, GridUi.rowPx) : Qt.size(GridUi.rowPx, 0)
                        opacity: status === Image.Ready || GridUi.held(status, implicitWidth) ? 1 : 0
                        Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } }
                    }
                }
                Column {
                    anchors.verticalCenter: parent.verticalCenter
                    width: Math.max(0, parent.width - x - value.width - (r.rel ? playBtn.width + Theme.gap(10) : 0) - Theme.gap(10))
                    spacing: Theme.gap(2)
                    SkeletonText {
                        font.capitalization: Theme.contentCaps
                        width: parent.width
                        text: view.compact && r.meta.length ? r.model.title + "  ·  " + r.meta : r.model.title
                        ink: r.current ? "highlight" : "text"
                        hoverSource: ma
                        loading: r.ph
                        placeholderWidth: Theme.sp(150 + ((r.index * 53) % 200)); barHeight: r.trk ? 12 : 13
                        font { pixelSize: Theme.fs(r.trk ? 12 : 13); weight: r.trk ? Theme.weightBase : Theme.weightMedium
                               family: Theme.fontFamily }
                    }
                    SkeletonText {
                        font.capitalization: Theme.contentCaps
                        id: dMeta
                        visible: !view.compact && (!r.trk || r.byOthers)
                        width: parent.width
                        onTextChanged: function() { Dl.pulse(r, dMeta.text) }
                        Component.onCompleted: if (text.charAt(0) === "\u2060") Dl.pulse(r, text)
                        text: r.rel ? Disco.releaseMeta(r.model)
                              : Downloads.prefix(r.model.vid) + (r.vid ? Disco.videoMeta(r.model) : r.model.channel)
                        ink: "textDim"
                        hoverSource: ma
                        loading: r.ph && !r.trk
                        placeholderWidth: Theme.sp(80 + ((r.index * 29) % 60)); barHeight: 11
                        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                    }
                }
            }
            SkeletonValue {   // duration, right-aligned
                id: value
                visible: r.trk || r.vid
                anchors.right: parent.right
                anchors.rightMargin: Theme.rowInset("right", 0)
                anchors.verticalCenter: parent.verticalCenter
                width: visible ? Math.max(Theme.sp(38), textW) : 0
                alignRight: true
                text: r.ph ? "" : r.model.live ? "Live" : Disco.fmtDur(r.model.duration)
                loading: r.ph
                placeholderWidth: 30; barHeight: 11
                color: Theme.textSoft
                font { pixelSize: Theme.fs(11); family: Theme.fontFamily; features: Theme.figures }
            }
            IconButton {   // play a release whole
                id: playBtn
                visible: r.rel && !r.ph
                opacity: ma.containsMouse || playMa.containsMouse ? 1 : 0
                anchors.right: parent.right
                anchors.rightMargin: Theme.rowInset("right", 0)
                anchors.verticalCenter: parent.verticalCenter
                z: 2
                // a bare glyph where push buttons are link words
                framed: !Theme.linkButtons
                name: "play"
                ink: "text"
                hovered: playMa.containsMouse
                pressed: playMa.pressed
                MouseArea { id: playMa; anchors.fill: parent; hoverEnabled: true
                            onClicked: view.playRelease(r.model, false) }
            }

            MouseArea {
                id: ma
                anchors.fill: parent
                enabled: !r.head
                hoverEnabled: true
                acceptedButtons: Qt.LeftButton | Qt.RightButton
                onClicked: (m) => {
                    if (r.ph) return
                    const p = ma.mapToItem(null, m.x, m.y)
                    if (r.rel) {
                        if (m.button === Qt.RightButton) {
                            const album = r.model.browseId ? { browseId: r.model.browseId, kind: r.model.type,
                                                               year: r.model.year, artist: view.creator ? view.creator.name : "" } : null
                            view.playlistMenu(r.model.playlistId, r.model.title, album, p.x, p.y,
                                              { channelId: r.model.channelId || (view.creator ? view.creator.id : ""),
                                                channel: view.creator ? view.creator.name : "" })
                        } else view.toggle(r.index)
                        return
                    }
                    const t = Disco.trackOf(r.model)
                    if (m.button === Qt.RightButton) { if (view.trackMenu) view.trackMenu(t, p.x, p.y); return }
                    if (r.trk) view.playTrack(r.model)
                    else if (r.model.playable) view.playVideo(r.index)
                }
            }
        }
    }
    MScrollBar { readonly property string themeScope: "channel.discographyScrollbar"; readonly property string themeLabel: "Discography scrollbar"; id: listBar; scroller: list; mainWindow: true }

    // ---------- grid: releases and videos as cards ----------
    function releaseAlbum(m) {
        return m.browseId ? { browseId: m.browseId, kind: m.type, year: m.year, artist: view.creator ? view.creator.name : "" } : null
    }
    function cardClicked(m) {
        if (m.rk === "release") view.openPlaylist(m.playlistId, m.title, view.releaseAlbum(m))
        else if (m.playable) { const i = view.indexOfKey(m.key); if (i >= 0) view.playVideo(i) }
    }
    function cardMenu(m, sx, sy) {
        if (m.rk === "release")
            view.playlistMenu(m.playlistId, m.title, view.releaseAlbum(m), sx, sy,
                              { channelId: m.channelId || (view.creator ? view.creator.id : ""),
                                channel: view.creator ? view.creator.name : "" })
        else if (view.trackMenu) view.trackMenu(Disco.trackOf(m), sx, sy)
    }
    readonly property int gridAvailW: Math.max(0, width - Theme.mainScrollGutter)
    GridView {
        id: cardGrid
        objectName: "creatorCards"
        // the header sits at negative content y; while at the top, the top
        // follows it as the header grows (as SearchView's lists do)
        property bool atTop: true
        onContentYChanged: atTop = contentY <= originY + 1
        function holdTop() { if (visible && !moving && !dragging && (atTop || contentY < originY)) contentY = originY }
        onOriginYChanged: holdTop()
        onContentHeightChanged: holdTop()
        onVisibleChanged: holdTop()
        QQC.ScrollBar.vertical: cardBar
        anchors.fill: parent
        anchors.leftMargin: view.ruled ? -view.rule : 0
        visible: view.asGrid
        readonly property int cols: GridUi.colsFor(view.gridAvailW, GridUi.growth)
        cellWidth: GridUi.cellWFor(view.gridAvailW, GridUi.growth)
        cellHeight: GridUi.cellHFor(cellWidth)
        readonly property int slack: GridUi.slackOf(view.gridAvailW, cols, cellWidth)
        header: ListHead { forGrid: true; width: view.gridAvailW }
        model: view.asGrid ? cards : null
        clip: true
        reuseItems: true
        cacheBuffer: 400
        boundsBehavior: Flickable.StopAtBounds
        onAtYEndChanged: if (atYEnd && count > 0) view.loadMore()
        delegate: Item {
            id: card
            GridView.onPooled: visible = false
            GridView.onReused: { visible = true; opacity = 1 }
            objectName: "discoCard-" + index
            required property int index
            required property var model
            width: cardGrid.cellWidth
            height: cardGrid.cellHeight
            MediaTile {
                videoId: card.model.vid || ""
                anchors.fill: parent
                anchors.leftMargin: Theme.cardPadL; anchors.rightMargin: Theme.cardPadR
                anchors.bottomMargin: Theme.cardPadB
                transform: Translate { x: GridUi.slackX(card.index % cardGrid.cols, cardGrid.slack) }
                selected: card.model.rk === "video" && view.hasPlayer && PlayerState.hasTrack
                          && PlayerState.currentTrack.id === card.model.vid
                title_: card.model.title
                meta_: card.model.rk === "release" ? Disco.releaseMeta(card.model) : Disco.videoMeta(card.model)
                art: card.model.thumbnail || ""
                duration: card.model.rk === "video" ? (card.model.duration || 0) : 0
                loading: card.model.placeholder === true
                tipTitle: true
                onClicked_: if (card.model.placeholder !== true) view.cardClicked(card.model)
                onMenu: (sx, sy) => { if (card.model.placeholder !== true) view.cardMenu(card.model, sx, sy) }
            }
        }
    }
    MScrollBar { readonly property string themeScope: "channel.cardsScrollbar"; readonly property string themeLabel: "Discography cards scrollbar"; id: cardBar; scroller: cardGrid; mainWindow: true }
    WheelScroll { parent: view; target: view.scroller }
}