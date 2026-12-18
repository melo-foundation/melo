import QtQuick
import QtQuick.Controls as QQC
import ".."
import "../components"
import "../components/skeletonmodel.js" as SkeletonModel
import "../components/report.js" as Report
import "../components/errortext.js" as ErrorText
import "../components/attach.js" as Attach
import "../components/accountplaylists.js" as AP
import "../components/downloads.js" as Dl
import "../components/albumrun.js" as AlbumRun
import "../components/names.js" as Names

HostedView {
    id: view
    readonly property string themeScope: "playlist"
    property var contextMenu: null
    property var trackMenu: null
    property string layout: "list"
    signal changeLayout(string mode)
    signal back()

    property string playlistId
    readonly property bool feed: playlistId === "FEhistory"
    property string playlistTitle
    property string playlistSubtitle: ""
    property bool loading: false
    function warmFirstRows() {
        const ids = []
        for (let i = 0; i < Math.min(plModel.count, 8); i++) ids.push(plModel.get(i).vid)
        SponsorBlock.warm(ids)
    }
    property var rpc: (method, params, cb) => sidecar.rpc(method, params, cb)

    property var presses: Names.shownPresses()
    function applyShown(changes) { Names.takeShown(presses, changes, showNow) }
    function rowPress(id, down) { Names.rowPress(presses, id, down, showNow) }
    function showNow(changes) { Names.showIn(plModel, changes, "vid") }
    property var playQueue: (...args) => Player.playQueue(...args)
    property bool syncing: false
    property string plError
    property bool plErrorSync: false

    property bool inLibrary: false
    function refreshInLibrary() { inLibrary = Library.hasPlaylist(playlistId) }
    onPlaylistIdChanged: refreshInLibrary()
    Connections {
        target: Library
        function onCountsChanged() { view.refreshInLibrary() }
    }
    readonly property bool albumList: playlistId.startsWith("album:")
    readonly property bool webPage: playlistId.startsWith("webpage:")
    property bool pageAdded: false
    function addPage() {
        const id = playlistId
        view.rpc("web/addPage", { address: id.slice(8) }, (r) => {
            if (view.playlistId === id && r.ok && r.result && r.result.ok) view.pageAdded = true
        })
    }
    readonly property bool canSync: inLibrary && !albumList && !accountEntry && !playlistId.startsWith("local-")
    readonly property bool fromLibrary: inLibrary || albumList || accountEntry !== null
    readonly property var accountEntry: {
        const list = typeof AccountPlaylists !== "undefined" ? AccountPlaylists.playlists : []
        for (const p of list) if (p.playlistId === playlistId) return p
        return null
    }
    readonly property string removalMode: AP.removal(accountEntry, inLibrary)

    function removeOnYouTube(index) {
        const m = plModel.get(index)
        const row = SkeletonModel.toRow({ id: m.vid, title: m.title, channel: m.channel, duration: m.duration,
            thumbnail: m.thumbnail, views: m.views, age: m.age, channelId: m.channelId, setVideoId: m.setVideoId,
            shownTitle: m.shownTitle, shownArtist: m.shownArtist, shownAlbum: m.shownAlbum })
        const pid = playlistId, vid = m.vid, sv = m.setVideoId || undefined
        plModel.remove(index)
        AccountPlaylists.edit({ action: "remove", playlistId: pid, videoId: vid, setVideoId: sv },
            (ok) => { if (!ok && view.playlistId === pid) plModel.insert(Math.min(index, plModel.count), row) })
    }
    Connections {
        target: typeof AccountPlaylists !== "undefined" ? AccountPlaylists : null
        function onTrackAdded(pid, track) {
            if (pid !== view.playlistId || view.loading || view.listCursor.length) return
            for (let i = 0; i < plModel.count; i++) if (plModel.get(i).vid === track.id) return
            plModel.append(SkeletonModel.toRow(track))
        }
    }

    function expectedMax(id) {
        if (!id || !id.startsWith("RD")) return 0
        if (/^RD(AMPL|CLAK|GM|EM|TM)/.test(id)) return 0
        const seed = id.startsWith("RDAMVM") ? id.slice(6)
                   : id.startsWith("RDMM")   ? id.slice(4)
                                             : id.slice(2)
        return seed.length === 11 ? 20 : 0
    }

    function placeholderCount() {
        const fill = SkeletonModel.fillCount(layout, width, height, GridUi.growth,
                                             grid.gcols, grid.cellHeight)
        const max = expectedMax(playlistId)
        return max > 0 ? Math.min(fill, max) : fill
    }

    ListModel { id: plModel }

    readonly property bool hasSettings: typeof Settings !== "undefined"
    function hiddenIds() {
        if (!hasSettings) return []
        const all = Settings.uiGet("hiddenTracks", {}) || {}
        return all[playlistId] || []
    }
    function hideTrack(vid) {
        if (!hasSettings) return
        const all = Settings.uiGet("hiddenTracks", {}) || {}
        const ids = (all[playlistId] || []).slice()
        if (ids.indexOf(vid) === -1) ids.push(vid)
        all[playlistId] = ids
        Settings.uiSet("hiddenTracks", all)
        dropTrack(vid)
    }
    function shown(tracks) {
        const h = hiddenIds()
        if (!h.length) return tracks || []
        return (tracks || []).filter((t) => h.indexOf(t.id) === -1)
    }
    function dropTrack(vid) {
        for (let i = 0; i < plModel.count; i++) {
            if (plModel.get(i).vid === vid) { plModel.remove(i); return }
        }
    }

    function fmtDur(s) {
        if (!s) return ""
        const m = Math.floor(s / 60)
        return m + ":" + (Math.floor(s % 60) < 10 ? "0" : "") + Math.floor(s % 60)
    }
    function rowTrack(m) {
        return SkeletonModel.withIds({ id: m.vid, title: m.title, channel: m.channel,
                                       duration: m.duration, thumbnail: m.thumbnail,
                                       source: m.src || "youtube", pageUrl: m.pageUrl || "",
                                       privateLink: m.privateLink === true }, m)
    }
    function allTracks() {
        const out = []
        for (let i = 0; i < plModel.count; i++) {
            const m = plModel.get(i)
            if (m.placeholder !== true) out.push(rowTrack(m))
        }
        return out
    }
    function allPlaces() {
        const out = []
        for (let i = 0; i < plModel.count; i++) if (plModel.get(i).placeholder !== true) out.push(i)
        return out
    }

    property double openedAt: 0
    property int seededCount: 0
    property string listCursor: ""
    property bool fetchingMore: false
    property var moreFlow: null

    function albumSubtitle(a) {
        if (!a) return ""
        return [a.artist || "", a.kind || "", a.year ? String(a.year) : ""].filter((s) => s.length).join(" · ")
    }

    property var openArgs: null
    property real restoreY: NaN
    function snapshot() {
        if (loading || fetchingMore || syncing) return null
        const rows = []
        for (let i = 0; i < plModel.count; i++) rows.push(JSON.parse(JSON.stringify(plModel.get(i))))
        return ({ openArgs: openArgs, id: playlistId, title: playlistTitle, subtitle: playlistSubtitle,
                  rows: rows.filter((r) => r.placeholder !== true), cursor: listCursor, error: plError, pageAdded: pageAdded,
                  errorSync: plErrorSync, y: (layout === "grid" ? grid : list).contentY })
    }
    function restore(k) {
        openArgs = k.openArgs; playlistId = k.id; playlistTitle = k.title; playlistSubtitle = k.subtitle
        listCursor = k.cursor; plError = k.error; plErrorSync = k.errorSync; pageAdded = k.pageAdded === true
        plModel.clear()
        for (const r of k.rows) plModel.append(r)
        restoreY = k.y
    }
    function settle() {
        if (isNaN(restoreY)) return true
        const v = layout === "grid" ? grid : list
        if (v.count > 0 && v.contentHeight <= 0) return false
        v.contentY = Math.max(v.originY, Math.min(restoreY, v.originY + v.contentHeight - v.height))
        restoreY = NaN
        return true
    }
    function open(id, title, initialTracks, album) {
        openArgs = [id, title, album]
        openedAt = Date.now()
        listCursor = ""
        fetchingMore = false
        moreFlow = null
        const changed = id !== playlistId
        playlistId = id
        console.log("[playlist-ui] open id=" + id + " inLibrary=" + view.inLibrary
                    + " layout=" + view.layout + (album && album.browseId ? " album=" + album.browseId : ""))
        playlistTitle = title || ""
        playlistSubtitle = albumSubtitle(album)
        plError = ""; plErrorSync = false
        if (changed) pageAdded = false
        if (changed) {
            plModel.clear()
            list.forceLayout()
            grid.forceLayout()
            list.positionViewAtBeginning()
            grid.positionViewAtBeginning()
        }
        if (initialTracks && initialTracks.length > 0) {
            SkeletonModel.apply(plModel, view.shown(initialTracks))
            loading = false
            console.log("[list-ui] " + id + " source=caller tracks=" + plModel.count
                        + " skeletons=0 in " + (Date.now() - openedAt) + "ms")
            return
        }
        loading = true
        seededCount = placeholderCount()
        SkeletonModel.seed(plModel, seededCount)
        const byAlbum = !!(album && album.browseId)
        const bySource = !!(album && album.source && album.albumId)
        const call = bySource ? ["artist/album", { source: album.source, id: album.albumId }]
                   : byAlbum ? ["yt/getAlbum", { browseId: album.browseId, playlistId: id }]
                             : ["yt/getPlaylistTracks", { playlistId: id }]
        view.rpc(call[0], call[1], (r) => {
            if (view.playlistId !== id) return
            if (bySource && r.ok && r.result) r = { ok: true, result: { ok: true, tracks: r.result.tracks || [], title: r.result.title || "" } }
            loading = false
            if (r.ok && r.result && r.result.ok) {
                const n = (r.result.tracks || []).length
                view.listCursor = r.result.cursor || ""
                if (view.webPage) view.pageAdded = r.result.added === true
                if (byAlbum && r.result.kind !== undefined)
                    view.playlistSubtitle = view.albumSubtitle({ artist: r.result.artist || album.artist,
                        kind: r.result.kind || album.kind, year: r.result.year || album.year })
                SkeletonModel.apply(plModel, view.shown(r.result.tracks))
                console.log("[list-ui] " + id + " tracks=" + n
                            + " skeletons=" + view.seededCount
                            + (view.seededCount > n ? " (trimmed " + (view.seededCount - n) + ")"
                             : view.seededCount < n ? " (appended " + (n - view.seededCount) + ")" : " (exact)")
                            + " layout=" + view.layout
                            + " in " + (Date.now() - view.openedAt) + "ms")
                if (r.result.title && !view.playlistTitle.length)
                    view.playlistTitle = r.result.title
            } else {
                plModel.clear()
                plError = (r.result && r.result.error) || r.error || "Failed to load playlist"
            }
        })
    }

    function loadMore() {
        if (fetchingMore || loading || !listCursor.length) return
        fetchingMore = true
        moreFlow = SkeletonModel.beginAppend(plModel, SkeletonModel.paginationTail(
            layout, width, plModel.count, GridUi.growth))
        const forId = playlistId
        const t0 = Date.now()
        view.rpc("yt/getPlaylistMore", { cursor: listCursor, count: 40 }, (r) => {
            if (view.playlistId !== forId) return
            view.fetchingMore = false
            if (!r.ok || !r.result || !r.result.ok) {
                SkeletonModel.acceptBatch(plModel, view.moreFlow, [], false)
                view.listCursor = ""
                return
            }
            const rows = r.result.tracks || []
            view.listCursor = rows.length ? (r.result.cursor || "") : ""
            SkeletonModel.acceptBatch(plModel, view.moreFlow, rows, false)
            console.log("[list-ui] " + forId + " +" + rows.length + " rows total=" + plModel.count
                        + " more=" + (view.listCursor.length ? "yes" : "no")
                        + " in " + (Date.now() - t0) + "ms")
        })
    }

    function maybeFillViewport() {
        if (loading || fetchingMore || !listCursor.length) return
        const v = layout === "grid" ? grid : list
        if (v.count === 0) return
        if ((v.contentHeight > 0 && v.contentHeight <= v.height) || v.atYEnd) loadMore()
    }
    onFetchingMoreChanged: if (!fetchingMore) Qt.callLater(maybeFillViewport)
    onLoadingChanged: if (!loading) { Qt.callLater(maybeFillViewport); warmFirstRows() }

    function playAt(index) {
        if (loading) return
        const ts = allTracks().map(Names.playerTrack)
        if (playlistId.startsWith("RD")) Player.playMixAt(ts, index, playlistId, listCursor)
        else view.playQueue(AlbumRun.tagged(ts, AlbumRun.albumKey(playlistId, openArgs ? openArgs[2] : null),
                                            allPlaces()),
                            index, view.fromLibrary)
    }

    function saveToLibrary(download) {
        const ts = allTracks()
        if (!ts.length) return
        const thumb = ts[0].thumbnail || ""
        sidecar.rpc("library/addPlaylist",
            { playlistId: playlistId, title: playlistTitle, thumbnail: thumb, tracks: ts },
            (r) => {
                if (download && r.ok) Library.downloadAll(ts.filter(Dl.wanted).map((t) => t.id))
            })
    }

    function copyToMelo(download) {
        const title = playlistTitle, shownNow = allTracks()
        if (feed) { AccountPlaylists.copyToMelo(title, shownNow, download); return }
        AccountPlaylists.tracksOf(playlistId, (ts) =>
            AccountPlaylists.copyToMelo(title, ts.length ? view.shown(ts) : shownNow, download))
    }

    function sync() {
        if (syncing) return
        syncing = true
        const meta = Library.playlistMeta(playlistId)
        sidecar.rpc("yt/getPlaylistTracks", { playlistId: playlistId }, (r) => {
            if (r.ok && r.result && r.result.ok) {
                SkeletonModel.apply(plModel, view.shown(r.result.tracks))
                sidecar.rpc("library/addPlaylist",
                    { playlistId: view.playlistId, title: meta.title || view.playlistTitle,
                      thumbnail: meta.thumbnail || "", tracks: view.allTracks() },
                    () => { view.syncing = false })
            } else {
                view.syncing = false
                view.plErrorSync = true
                view.plError = (r.result && r.result.error) || r.error || "Sync failed"
            }
        })
    }

    Item {
        id: header
        objectName: "pageHeader"
        readonly property string themeScope: "pageHeader"
        readonly property int availW: Math.max(0, parent.width - Theme.inset("pageHeader", "left")
                                                              - Theme.inset("pageHeader", "right"))
        readonly property int colW: view.layout === "grid" ? availW : GridUi.listW(availW)
        y: Theme.pageHeaderAir
        x: Theme.inset("pageHeader", "left") + Math.round((availW - colW) / 2)
        width: colW
        height: Math.max(backBtn.height, titleText.height, subText.visible ? subText.height : 0,
                         actions.height, layoutTgl.height)

        InkText {
            id: backBtn
            readonly property string themeScope: "playlist.back"
            readonly property string themeLabel: "Back"
            anchors.verticalCenter: parent.verticalCenter
            text: Theme.mark("back") + " " + qsTr("Back")
            ink: backMa.containsMouse ? "text" : "textDim"
            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
            MouseArea { id: backMa; anchors.fill: parent; hoverEnabled: true
                        onClicked: view.back() }
        }
        ScrollText {
            id: titleText
            readonly property string themeScope: "playlist.title"
            readonly property string themeLabel: "Playlist title"
            readonly property real room: Math.max(0, actions.x - Theme.gap(12) - x)
            anchors.left: backBtn.right
            anchors.leftMargin: Theme.gap(12)
            width: subText.visible ? Math.min(implicitWidth, Math.max(room / 2, room - subText.implicitWidth - Theme.gap(10)))
                                   : room
            anchors.verticalCenter: parent.verticalCenter
            text: view.playlistTitle
            ink: "text"
            step: Theme.typeOn ? "heading@14" : ""; font { pixelSize: Theme.fs(14, "heading"); weight: Theme.fw(Theme.weightBold, "heading@14"); family: Theme.fontFamily }
        }
        InkText {
            id: subText
            readonly property string themeScope: "playlist.subtitle"
            readonly property string themeLabel: "Playlist subtitle"
            objectName: "playlistSubtitle"
            visible: view.playlistSubtitle.length > 0
            anchors.left: titleText.right
            anchors.leftMargin: Theme.gap(10)
            width: Math.max(0, titleText.room - titleText.width - Theme.gap(10))
            anchors.verticalCenter: parent.verticalCenter
            text: view.playlistSubtitle
            elide: Text.ElideRight
            ink: "textDim"
            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
        }
        Row {
            id: actions
            anchors.right: layoutTgl.left
            anchors.rightMargin: Theme.gap(10)
            anchors.verticalCenter: parent.verticalCenter
            spacing: Theme.gap(6)
            PushButton { visible: view.webPage && !view.pageAdded && !view.loading && plModel.count > 0
                         objectName: "playlistAddPage"
                         readonly property string themeScope: "playlist.addPage"
                         readonly property string themeLabel: "Add page"
                         intent: "pageAction"
                         label: "Add page"
                         onClicked: view.addPage() }
            PushButton { visible: (view.accountEntry || !view.inLibrary && !view.albumList && !view.feed) && !view.webPage
                                  && !view.loading && plModel.count > 0
                         readonly property string themeScope: "playlist.save"
                         intent: "pageAction"
                         label: view.accountEntry ? "Copy to melo" : "Save"
                         onClicked: view.accountEntry ? view.copyToMelo(false) : view.saveToLibrary(false) }
            PushButton { visible: (view.accountEntry || !view.inLibrary && !view.albumList && !view.feed) && !view.webPage
                                  && !view.loading && plModel.count > 0
                         readonly property string themeScope: "playlist.saveDownload"
                         label: view.accountEntry ? "Copy to melo & Download" : "Save + Download"
                         onClicked: view.accountEntry ? view.copyToMelo(true) : view.saveToLibrary(true) }
            PushButton { visible: view.canSync
                         readonly property string themeScope: "playlist.sync"
                         readonly property string themeLabel: "Sync"
                         enabled: !view.syncing
                         label: view.syncing ? "Syncing…" : "Sync"
                         onClicked: view.sync() }
        }
        LayoutToggle {
            id: layoutTgl
            themeScope: "playlist.layout"
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            layout: view.layout
            onChanged_: (mode) => view.changeLayout(mode)
        }
    }

    readonly property var plFail: !view.plError.length ? null
        : view.plErrorSync ? ErrorText.playlistSync(view.plError) : ErrorText.playlist(view.plError)
    InlineError {
        objectName: "playlistError"
        readonly property string themeScope: "playlist.error"
        readonly property string themeLabel: "Playlist error"
        anchors.centerIn: parent
        width: implicitWidth; height: implicitHeight
        centred: true
        message: view.plFail ? view.plFail.text : ""
        actions: !view.plFail ? []
            : (view.plFail.fix === "retry" ? [{ id: "retry", label: "Try again" }] : [])
              .concat(view.plFail.report ? [{ id: "report", label: "Report…" }] : [])
        onTriggered: (id) => {
            if (id === "report") {
                Report.send(Settings, "playlist", view.plErrorSync ? "sync" : "",
                            { message: view.plFail.text, error: view.plError })
                return
            }
            if (view.plErrorSync) { view.plError = ""; view.plErrorSync = false; view.sync() }
            else if (view.openArgs) view.open(view.openArgs[0], view.openArgs[1], null, view.openArgs[2])
        }
    }

    ListView {
        id: list
        QQC.ScrollBar.vertical: listBar
        property bool atTop: true
        onContentYChanged: atTop = contentY <= originY + 1
        function toTop() {
            if (!visible || moving || dragging) return
            if (atTop || contentY < originY) contentY = originY
        }
        onVisibleChanged: toTop()
        onOriginYChanged: toTop()
        onContentHeightChanged: toTop()
        anchors.top: header.bottom
        anchors.topMargin: Theme.pageHeaderAir
        anchors.bottom: parent.bottom
        anchors.bottomMargin: GridUi.padBottom
        width: GridUi.listWidth(parent.width)
        x: GridUi.listX(parent.width)
        visible: view.layout !== "grid"
        model: view.layout !== "grid" ? plModel : null
        clip: true
        spacing: Theme.gap(2) - Theme.rowLead
        reuseItems: true
        cacheBuffer: 400
        onAtYEndChanged: if (atYEnd && count > 0) view.loadMore()
        remove: Transition { enabled: Theme.fades; NumberAnimation { property: "opacity"; to: 0; duration: 150 } }
        add: AddFade {}

        readonly property bool compact: view.layout === "compact"

        delegate: Surface {
            ListView.onPooled: visible = false
            ListView.onReused: { visible = true; opacity = 1 }
            id: row
            required property int index
            required property var model
            readonly property bool active: PlayerState.hasTrack
                                           && PlayerState.currentTrack.id === model.vid
            width: Math.max(0, list.width - Theme.mainScrollGutter)
            height: Theme.sp(list.compact ? 26 : GridUi.rowH(width)) + Theme.rowLead
            radius: (Theme.radii.row < 0 ? height / 2 : Theme.radii.row)
            readonly property string themeElement: "listRow"
            readonly property string themeScope: "row"
            HoverMark { on: ma.containsMouse; line: list.compact ? pcTitle : plTitle }
            role: active ? (ma.containsMouse ? "selectedHover" : "selected") : ma.containsMouse ? (ma.pressed ? "hoverPress" : "hover") : ""
            borderWidth: Theme.stateEdges ? 1 : 0
            borderRole: Theme.stateEdges ? Theme.stateEdgeOf(role, row) : ""
            borderKept: Theme.stateEdgeFill && Theme.stateFillOf(row).length > 0
            readonly property bool faced: Theme.rowFaced
            onFacedChanged: Attach.sync(row, faced, "RowFace.qml", "rowFace")
            Component.onCompleted: Attach.sync(row, faced, "RowFace.qml", "rowFace")

            Row {
                anchors.fill: parent
                anchors.topMargin: Theme.rowPad("top", list.compact)
                anchors.bottomMargin: Theme.rowPad("bottom", list.compact)
                anchors.leftMargin: Theme.inset("row", "left") + (list.compact ? 2 : 0)
                anchors.rightMargin: Theme.rowInset("right", list.compact ? 8 : 0)
                spacing: list.compact ? 8 : 10

                InkText {
                    id: plIdx
                    width: Math.max(Theme.sp(20), implicitWidth)
                    anchors.verticalCenter: parent.verticalCenter
                    horizontalAlignment: Text.AlignRight
                    text: row.index + 1
                    ink: row.active ? "highlight" : "textFaint"
                    font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                }
                Skeleton {
                    id: plThumb
                    picture: rowImg
                    visible: !list.compact
                    width: GridUi.rowThumbW(row.width)
                    height: Math.round(width * 9 / 16); radius: Theme.radii.small
                    anchors.verticalCenter: parent.verticalCenter
                    shimmer: row.model.placeholder === true
                    Image { id: rowImg; anchors.fill: parent
                            property bool everShown: false
                            onVisibleChanged: if (visible) everShown = true
                            Component.onCompleted: if (visible) everShown = true
                            source: !(visible || everShown) ? "" : GridUi.art(row.model.thumbnail, visible, parent, GridUi.srcOf(row.model)); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
                            fillMode: Image.PreserveAspectCrop; asynchronous: true
                            sourceSize: GridUi.cellPictures ? GridUi.decodeSize(width, height, Screen.devicePixelRatio, GridUi.rowPx) : Qt.size(GridUi.rowPx, 0)
                            opacity: status === Image.Ready || GridUi.held(status, implicitWidth) ? 1 : 0; Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } } }
                }
                Column {
                    visible: !list.compact
                    width: Math.max(0, parent.width - plIdx.width - plThumb.width - plDur.width - 3 * parent.spacing)
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(2)
                    SkeletonText { id: plTitle; width: parent.width; text: Names.title(row.model); ink: Theme.selInk("text", row.active)
                                   hoverSource: ma
                                   loading: row.model.placeholder === true
                                   placeholderWidth: Theme.sp(180 + ((row.index * 53) % 260)); barHeight: 13
                                   step: Theme.typeOn ? "rowTitle@13" : ""; font { pixelSize: Theme.fs(13, "rowTitle"); weight: Theme.rowWeight(row.active, Theme.weightMedium, "rowTitle@13"); family: Theme.fontFamily } }
                    SkeletonText { id: pMeta; width: parent.width
                                   onTextChanged: function() { Dl.pulse(row, pMeta.text) }
                                   Component.onCompleted: if (text.charAt(0) === "\u2060") Dl.pulse(row, text)
                                   text: Downloads.prefix(row.model.vid) + Names.artist(row.model)
                                         + (row.model.views ? " · " + row.model.views : "")
                                         + (row.model.age ? " · " + row.model.age : "")
                                   ink: Theme.selInk("textDim", row.active)
                                   hoverSource: ma
                                   loading: row.model.placeholder === true
                                   placeholderWidth: Theme.sp(160 + ((row.index * 29) % 60)); barHeight: 11
                                   step: Theme.typeOn ? "rowMeta@11" : ""; font { pixelSize: Theme.fs(11, "rowMeta"); family: Theme.fontFamily } }
                }
                SkeletonValue {
                    id: plDur
                    visible: !list.compact
                    anchors.verticalCenter: parent.verticalCenter
                    width: Math.max(Theme.sp(34), textW)
                    alignRight: true
                    text: row.model.placeholder === true ? "" : view.fmtDur(row.model.duration)
                    loading: row.model.placeholder === true
                    placeholderWidth: 30; barHeight: 11
                    color: Theme.inkColour(Theme.selInk("textSoft", row.active))
                    font { pixelSize: Theme.fs(11); family: Theme.fontFamily; features: Theme.figures }
                }

                SkeletonText {
                    id: pcTitle
                    visible: list.compact
                    anchors.verticalCenter: parent.verticalCenter
                    width: Math.max(0, Math.min(implicitWidth,
                           Math.max(80, parent.width - 22 - parent.spacing * 2 - pcMeta.implicitWidth)))
                    text: Names.title(row.model); ink: Theme.selInk("text", row.active)
                    hoverSource: ma
                    loading: row.model.placeholder === true
                    placeholderWidth: Theme.sp(170 + ((row.index * 37) % 200)); barHeight: 13
                    step: Theme.typeOn ? "rowTitle@13" : ""; font { pixelSize: Theme.fs(13, "rowTitle"); weight: Theme.rowWeight(row.active, Theme.weightMedium, "rowTitle@13"); family: Theme.fontFamily }
                }
                SkeletonText {
                    id: pcMeta
                    visible: list.compact
                    anchors.baseline: pcTitle.baseline
                    width: Math.max(0, parent.width - 22 - parent.spacing * 2 - pcTitle.width)
                    text: Downloads.prefix(row.model.vid) + Names.artist(row.model)
                          + (row.model.duration > 0 ? " · " + view.fmtDur(row.model.duration) : "")
                    onTextChanged: function() { Dl.pulse(row, pcMeta.text) }
                    Component.onCompleted: if (text.charAt(0) === "\u2060") Dl.pulse(row, text)
                    ink: Theme.selInk("textDim", row.active)
                    hoverSource: ma
                    loading: row.model.placeholder === true
                    placeholderWidth: Theme.sp(70 + ((row.index * 29) % 60)); barHeight: 11
                    step: Theme.typeOn ? "rowMeta@11" : ""; font { pixelSize: Theme.fs(11, "rowMeta"); family: Theme.fontFamily }
                }
            }

            Surface {
                id: rmBtn
                visible: row.model.placeholder !== true && !view.albumList
                         && (ma.containsMouse || rmMa.containsMouse)
                anchors.right: parent.right
                anchors.rightMargin: Theme.gap(8)
                anchors.verticalCenter: parent.verticalCenter
                width: Theme.ctl(22); height: Theme.ctl(22); radius: 11
                role: rmMa.containsMouse ? "hover" : ""
                z: 2
                Icon { anchors.centerIn: parent; name: "close"; size: Theme.glyph(12)
                       ink: rmMa.containsMouse ? "text" : "textFaint" }
                MouseArea {
                    id: rmMa
                    anchors.fill: parent
                    hoverEnabled: true
                    onClicked: {
                        if (view.removalMode === "youtube" || view.removalMode === "unlike") {
                            view.removeOnYouTube(row.index)
                        } else if (view.removalMode === "library") {
                            Library.removeTrackFromPlaylist(view.playlistId, row.model.vid)
                            view.dropTrack(row.model.vid)
                        } else {
                            view.hideTrack(row.model.vid)
                        }
                    }
                }
            }

            MouseArea {
                id: ma
                anchors.fill: parent
                hoverEnabled: true
                onContainsMouseChanged: if (containsMouse) SponsorBlock.hover(row.model.vid)
                onPressed: SponsorBlock.press(row.model.vid)
                onPressedChanged: view.rowPress(row.model.vid, pressed)
                acceptedButtons: Qt.LeftButton | Qt.RightButton
                onClicked: (m) => {
                    if (row.model.placeholder === true) return
                    const p = ma.mapToItem(null, m.x, m.y)
                    if (m.button === Qt.RightButton) {
                        if (view.trackMenu) view.trackMenu(view.rowTrack(row.model), p.x, p.y, view.fromLibrary)
                    } else {
                        view.playAt(row.index)
                    }
                }
            }
        }
    }
    MScrollBar { id: listBar; scroller: list; mainWindow: true
                 readonly property string themeScope: "playlist.listScrollbar"
                 readonly property string themeLabel: "Playlist scrollbar" }

    GridView {
        id: grid
        QQC.ScrollBar.vertical: gridBar
        property bool atTop: true
        onContentYChanged: atTop = contentY <= originY + 1
        function toTop() {
            if (!visible || moving || dragging) return
            if (atTop || contentY < originY) contentY = originY
        }
        onVisibleChanged: toTop()
        onOriginYChanged: toTop()
        onContentHeightChanged: toTop()
        anchors.top: header.bottom
        anchors.topMargin: Theme.pageHeaderAir
        anchors.bottom: parent.bottom
        anchors.bottomMargin: GridUi.padBottom
        anchors.horizontalCenter: parent.horizontalCenter
        readonly property int availW: parent.width - GridUi.padX - Theme.mainScrollGutter
        readonly property int gcols: GridUi.colsFor(availW, GridUi.growth)
        cellWidth: GridUi.cellWFor(availW, GridUi.growth)
        readonly property int slack: GridUi.slackOf(availW, gcols, cellWidth)
        width: availW + Theme.mainScrollGutter
        visible: view.layout === "grid"
        model: view.layout === "grid" ? plModel : null
        clip: true
        reuseItems: true
        cacheBuffer: 400
        onAtYEndChanged: if (atYEnd && count > 0) view.loadMore()
        remove: Transition { enabled: Theme.fades; NumberAnimation { property: "opacity"; to: 0; duration: 150 } }
        add: AddFade {}

        cellHeight: GridUi.cellHFor(cellWidth)

        delegate: Item {
            GridView.onPooled: visible = false
            GridView.onReused: { visible = true; opacity = 1 }
            id: cell
            required property int index
            readonly property real slackX: GridUi.slackX(index % grid.gcols, grid.slack)
            required property var model
            width: grid.cellWidth
            height: grid.cellHeight

            MediaTile {
                videoId: cell.model.vid || ""
                selected: PlayerState.hasTrack && PlayerState.currentTrack.id === cell.model.vid
                anchors.fill: parent
                anchors.leftMargin: Theme.cardPadL; anchors.rightMargin: Theme.cardPadR
                anchors.bottomMargin: Theme.cardPadB
                transform: Translate { x: cell.slackX }
                title_: Names.title(cell.model)
                meta_: Names.artist(cell.model)
                art: cell.model.thumbnail || ""
                artSource: GridUi.srcOf(cell.model)
                duration: cell.model.duration || 0
                loading: cell.model.placeholder === true
                tipTitle: true
                onPressed_: (down) => view.rowPress(cell.model.vid, down)
                onClicked_: view.playAt(cell.index)
                onMenu: (sx, sy) => {
                    if (view.trackMenu) view.trackMenu(view.rowTrack(cell.model), sx, sy, view.fromLibrary)
                }
            }
        }
    }
    MScrollBar { id: gridBar; scroller: grid; mainWindow: true
                 readonly property string themeScope: "playlist.gridScrollbar"
                 readonly property string themeLabel: "Playlist grid scrollbar" }

    WheelScroll { parent: view; target: view.layout === "grid" ? grid : list }

}
