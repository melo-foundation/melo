import QtQuick
import QtQuick.Controls as QQC
import ".."
import "discography.js" as Disco
import "downloads.js" as Dl
import "albumrun.js" as AlbumRun
import "names.js" as Names

Item {
    id: view
    property var trackMenu: null
    signal playlistMenu(string playlistId, string title, var album, real sceneX, real sceneY, var creator)
    signal openPlaylist(string playlistId, string title, var album)
    property var rpc: (method, params, cb) => sidecar.rpc(method, params, cb)
    property var playQueue: (...args) => Player.playQueue(...args)
    readonly property bool hasPlayer: typeof PlayerState !== "undefined"
    property Item listSlot: null
    property Item gridSlot: null
    readonly property Item headSlot: asGrid ? gridSlot : listSlot
    property real headHeight: 0
    readonly property Flickable scroller: asGrid ? cardGrid : list

    property var creator: null
    property var sections: ({})
    property var modes: []
    property string mode: ""
    property string sort: "newest"
    property string filter: "all"
    property string error: ""
    property var modeData: ({})
    property var openKeys: ({})
    property var tracksOf: ({})
    property int serial: 0
    property double now: Date.now()


    property var presses: Names.shownPresses()
    function applyShown(changes) { Names.takeShown(presses, changes, showNow) }
    function rowPress(id, down) { Names.rowPress(presses, id, down, showNow) }
    function showNow(changes) {
        for (const m in modeData) Names.showInItems(modeData[m].rows, changes, "vid")
        for (const k in tracksOf) Names.showInItems(tracksOf[k], changes, "id")
        Names.showIn(rows, changes, "vid")
        Names.showIn(cards, changes, "vid")
    }

    ListModel { id: rows }
    ListModel { id: cards }
    function put(list) {
        Disco.applyRows(rows, list)
        Disco.applyRows(cards, list.filter((r) => r.rk === "release" || r.rk === "video"))
    }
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

    function toTop() { list.contentY = list.originY; cardGrid.contentY = cardGrid.originY }
    function toList() {
        for (const v of [list, cardGrid]) {
            const bar = v.originY + view.headHeight
            if (v.contentY > bar) v.contentY = bar
        }
    }

    function clear() {
        reset()
        rows.clear(); cards.clear()
        list.forceLayout()
        view.toTop()
        view.put(skeletons("releases"))
    }
    function show(c, secList) {
        if (!c) return
        if (creator && creator.id === c.id && modes.length) return
        clear()
        const secs = {}
        for (const x of secList || []) if (!secs[x.key]) secs[x.key] = x
        sections = secs
        creator = c
        modes = Disco.modesFor(c.kind, c.sections, c.tabs)
        setMode(modes.length ? modes[0].key : "")
    }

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
    onSortChanged: if (modeData[mode] && modeData[mode].loaded) { render(); view.toList() }
    onFilterChanged: if (modeData[mode] && modeData[mode].loaded) { render(); view.toList() }

    function indexOfKey(key) {
        for (let i = 0; i < rows.count; i++) if (rows.get(i).key === key) return i
        return -1
    }
    function releaseRef(m) {
        return { browseId: m.browseId, playlistId: m.playlistId, title: m.title, type: m.type, year: m.year }
    }
    function fetchTracks(rel, cb) {
        if (tracksOf[rel.key]) { cb(tracksOf[rel.key]); return }
        const call = rel.browseId ? ["yt/getAlbum", { browseId: rel.browseId, playlistId: rel.playlistId }]
                                  : ["yt/getPlaylistTracks", { playlistId: rel.playlistId }]
        const s = serial
        rpc(call[0], call[1], (r) => {
            if (s !== view.serial) return
            const ts = r.ok && r.result && r.result.ok ? (r.result.tracks || []) : []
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
            for (let i = 0; i < Math.min(n, real.length); i++) rows.set(at + 1 + i, real[i])
            for (let i = n; i < real.length; i++) rows.insert(at + 1 + i, real[i])
            if (n > real.length) rows.remove(at + 1 + real.length, n - real.length)
        })
    }
    function releaseKey(m) { return AlbumRun.albumKey(m.playlistId, m.browseId ? { browseId: m.browseId } : null) }
    function playRelease(m, shuffle) {
        fetchTracks({ key: m.key, browseId: m.browseId, playlistId: m.playlistId }, (ts) => {
            if (ts.length) view.playQueue(shuffle ? Disco.shuffled(ts) : AlbumRun.tagged(ts, view.releaseKey(m)), 0)
        })
    }
    function playTrack(m) {
        const ts = (tracksOf[m.owner] || []).map(Names.playerTrack)
        const at = indexOfKey(m.owner)
        if (ts && ts.length) view.playQueue(at >= 0 ? AlbumRun.tagged(ts, releaseKey(rows.get(at))) : ts, Math.max(0, m.num - 1))
    }
    function playVideo(index) {
        const ts = []
        let at = 0
        for (let i = 0; i < rows.count; i++) {
            const r = rows.get(i)
            if (r.rk !== "video" || r.placeholder || !r.playable) continue
            if (i === index) at = ts.length
            ts.push(Names.playerTrack(Disco.trackOf(r)))
        }
        if (ts.length) Player.playQueue(ts, at)
    }


    readonly property bool music: creator !== null && Disco.isMusic(creator.kind)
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
    readonly property bool ruled: Theme.headerGrid
    readonly property real rule: Theme.gridRule
    readonly property color ruleColour: Theme.roleColour(Theme.scoped("border", view))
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
    component ListHead: Column {
        id: lh
        property bool forGrid: false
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
            Rectangle { visible: view.ruled; x: tb.x; width: tb.width; height: view.rule; color: view.ruleColour }
            Rectangle { visible: view.ruled; x: tb.x; y: tb.height - view.rule; width: tb.width; height: view.rule; color: view.ruleColour }
        }
    }

    ListView {
        id: list
        objectName: "creatorList"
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
                gutter: 0
            }
        }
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
            readonly property bool byOthers: trk && !!model.channel && model.channel.length > 0 && view.creator !== null
                                             && model.channel !== view.creator.name
            width: Math.max(0, list.width - Theme.mainScrollGutter)
            height: view.compact ? Theme.sp(head ? 30 : 26)
                  : head ? Theme.sp(34) : trk ? Theme.sp(byOthers ? 42 : 30) : rel ? Theme.sp(58) : Theme.sp(GridUi.rowH(width))
            readonly property string meta: rel ? Disco.releaseMeta(model)
                                         : Downloads.prefix(model.vid) + (vid ? Disco.videoMeta(model) : byOthers ? Names.artist(model) : "")
            radius: (Theme.radii.row < 0 ? height / 2 : Theme.radii.row)
            HoverMark { on: !r.head && !r.ph && !r.current && (ma.containsMouse || playMa.containsMouse) }
            role: head ? "" : current ? "selected" : ma.containsMouse || playMa.containsMouse ? "hover" : ""
            opacity: vid && !model.playable ? 0.6 : 1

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

                Icon {
                    visible: r.rel
                    anchors.verticalCenter: parent.verticalCenter
                    name: "chevron"; size: Theme.glyph(12)
                    ink: r.ph ? "textFaint" : "textDim"
                    textAs: Theme.mark(r.model.expanded ? "open" : "closed")
                    rotation: r.model.expanded && !Theme.glyphIsText("chevron") ? 90 : 0
                    Behavior on rotation { NumberAnimation { duration: 120 } }
                }
                InkText {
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
                        property bool everShown: false
                        onVisibleChanged: if (visible) everShown = true
                        Component.onCompleted: if (visible) everShown = true
                        source: !(visible || everShown) || !(r.rel || r.vid) ? "" : GridUi.art(r.model.thumbnail, visible, parent, GridUi.srcOf(r.model)); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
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
                        text: view.compact && r.meta.length ? Names.title(r.model) + "  ·  " + r.meta : Names.title(r.model)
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
                              : Downloads.prefix(r.model.vid) + (r.vid ? Disco.videoMeta(r.model) : Names.artist(r.model))
                        ink: "textDim"
                        hoverSource: ma
                        loading: r.ph && !r.trk
                        placeholderWidth: Theme.sp(80 + ((r.index * 29) % 60)); barHeight: 11
                        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                    }
                }
            }
            SkeletonValue {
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
            IconButton {
                id: playBtn
                visible: r.rel && !r.ph
                opacity: ma.containsMouse || playMa.containsMouse || activeFocus ? 1 : 0
                anchors.right: parent.right
                anchors.rightMargin: Theme.rowInset("right", 0)
                anchors.verticalCenter: parent.verticalCenter
                z: 2
                push: true
                name: "play"
                ink: "text"
                hovered: playMa.containsMouse
                pressed: playMa.pressed
                activeFocusOnTab: true
                onActivated: view.playRelease(r.model, false)
                MouseArea { id: playMa; anchors.fill: parent; hoverEnabled: true
                            onClicked: parent.activated() }
            }

            MouseArea {
                id: ma
                anchors.fill: parent
                enabled: !r.head
                hoverEnabled: true
                acceptedButtons: Qt.LeftButton | Qt.RightButton
                onPressedChanged: view.rowPress(r.model.vid || "", pressed)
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
                title_: Names.title(card.model)
                meta_: card.model.rk === "release" ? Disco.releaseMeta(card.model) : Disco.videoMeta(card.model)
                art: card.model.thumbnail || ""
                artSource: GridUi.srcOf(card.model)
                duration: card.model.rk === "video" ? (card.model.duration || 0) : 0
                loading: card.model.placeholder === true
                tipTitle: true
                onPressed_: (down) => view.rowPress(card.model.vid || "", down)
                onClicked_: if (card.model.placeholder !== true) view.cardClicked(card.model)
                onMenu: (sx, sy) => { if (card.model.placeholder !== true) view.cardMenu(card.model, sx, sy) }
            }
        }
    }
    MScrollBar { readonly property string themeScope: "channel.cardsScrollbar"; readonly property string themeLabel: "Discography cards scrollbar"; id: cardBar; scroller: cardGrid; mainWindow: true }
    WheelScroll { parent: view; target: view.scroller }
}