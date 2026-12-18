import QtQuick
import QtQuick.Controls as QQC
import ".."
import "../components"
import "../components/attach.js" as Attach
import "../components/accountplaylists.js" as AP
import "../components/history.js" as H
import "../components/downloads.js" as Dl
import "../components/sourcemenu.js" as SourceMenu
import "../components/albumrun.js" as AlbumRun
import "../components/textblock.js" as TB
import "../components/count.js" as Count

HostedView {
    id: view
    readonly property string themeScope: "library"
    property var contextMenu: null
    property var trackMenu: null
    property var prompt: null
    property var pluginSources: []
    function toDownload(ts) {
        return ts.filter((t) => Dl.downloadable(t, (s) => SourceMenu.downloadsFrom(s, view.pluginSources),
                                                (id) => Library.songStreams(id)))
    }
    property string layout: "list"
    signal changeLayout(string mode)

    property bool playlistsCollapsed: Settings.uiGet("libPlaylistsCollapsed", false) === true
    property bool albumsCollapsed: Settings.uiGet("libAlbumsCollapsed", false) === true
    property bool reviewCollapsed: Settings.uiGet("libReviewCollapsed", false) === true
    onReviewCollapsedChanged: Settings.uiSet("libReviewCollapsed", reviewCollapsed)
    property var reviewItems: []
    function refreshReview() {
        if (!sidecar.ready) return
        sidecar.rpc("metadata/reviewList", {}, (r) => { if (r.ok) view.reviewItems = r.result || [] })
    }
    function deltaTouchesReview(d) {
        const tr = (d && d.tracks) || {}
        const listed = new Set(view.reviewItems.map((x) => x.id))
        for (const t of tr.upsert || []) if (t.review || listed.has(t.id)) return true
        for (const id of tr.remove || []) if (listed.has(id)) return true
        return false
    }
    function settleReview(id, accept) {
        view.reviewItems = view.reviewItems.filter((x) => x.id !== id)
        sidecar.rpc("metadata/review", { videoId: id, accept: accept }, () => {})
    }
    Connections {
        target: sidecar
        function onReadyChanged() { view.refreshReview() }
        function onNotified(method, params) {
            if (method === "library/changed" || (method === "library/delta" && view.deltaTouchesReview(params)))
                reviewLater.restart()
        }
    }
    Timer { id: reviewLater; interval: 150; onTriggered: view.refreshReview() }
    onPlaylistsCollapsedChanged: Settings.uiSet("libPlaylistsCollapsed", playlistsCollapsed)
    onAlbumsCollapsedChanged: Settings.uiSet("libAlbumsCollapsed", albumsCollapsed)
    property string hoveredTrackId: ""
    signal openPlaylist(string playlistId, string title, var tracks)
    signal openHistory()
    signal importFiles()

    ListModel { id: plCards; objectName: "playlistCards" }
    readonly property var historyRows: typeof History !== "undefined" && History ? History.rows : null
    function syncCards() {
        const local = []
        for (let i = 0; i < Library.playlists.count; i++) local.push(Library.playlists.get(i))
        const hist = historyRows ? H.card(historyRows.count > 0 ? historyRows.get(0) : null) : null
        AP.sync(plCards, AP.merged(local, AccountPlaylists.playlists, Library.filter, hist))
    }
    Connections {
        target: view.historyRows
        function onCountChanged() { Qt.callLater(view.syncCards) }
        function onModelReset() { Qt.callLater(view.syncCards) }
    }
    Connections {
        target: Library.playlists
        function onCountChanged() { Qt.callLater(view.syncCards) }
        function onDataChanged() { Qt.callLater(view.syncCards) }
        function onModelReset() { Qt.callLater(view.syncCards) }
    }
    Connections {
        target: AccountPlaylists
        function onPlaylistsChanged() { Qt.callLater(view.syncCards) }
    }
    Connections {
        target: Library
        function onViewChanged() { cardFilter.restart() }
    }
    Timer { id: cardFilter; interval: 120; onTriggered: view.syncCards() }
    Component.onCompleted: { syncCards(); refreshReview() }
    onVisibleChanged: if (visible) AccountPlaylists.refresh(true)

    function accountTracks(pid, cb) {
        sidecar.rpc("yt/getPlaylistTracks", { playlistId: pid }, (r) => {
            const ts = r.ok && r.result && r.result.ok ? (r.result.tracks || []) : []
            cb(ts.map((t) => Object.assign({}, t, { source: "youtube" })))
        })
    }

    signal createProfile(var list)

    function openCardMenu(model, sx, sy) {
        if (!view.contextMenu) return
        const card = { playlistId: model.playlistId, title: model.title, link: model.link, account: model.account,
                       kind: model.kind, empty: model.empty }
        const pid = card.playlistId, title = card.title
        const pts = card.account ? [] : Library.playlistTracks(pid)
        const nd = view.toDownload(pts)
        const tracksThen = (f) => card.account ? view.accountTracks(pid, f) : f(pts)
        const play = (ts) => { if (ts.length) Player.playQueue(ts, -1, true) }
        const key = AlbumRun.albumKey(pid, null)
        const toMelo = (dl) => AccountPlaylists.tracksOf(pid, (ts) => AccountPlaylists.copyToMelo(title, ts, dl))
        const entry = {
            play: { label: "Play", act: () => tracksThen((ts) => play(AlbumRun.tagged(ts, key))) },
            shuffle: { label: "Play (Shuffled)", act: () => tracksThen((ts) => play(view.shuffled(ts))) },
            download: nd.length ? { label: "Download All (" + nd.length + ")", act: () => Library.downloadAll(nd.map((x) => x.id)) } : null,
            copyToMelo: { label: "Copy to melo", act: () => toMelo(false) },
            copyToMeloDownload: { label: "Copy to melo & Download", act: () => toMelo(true) },
            rename: { label: "Rename Playlist", act: () => view.prompt.promptDialog("New playlist name:", title, (n) => {
                if (!n || !n.trim() || n.trim() === title) return
                if (card.account) AccountPlaylists.edit({ action: "rename", playlistId: pid, title: n.trim() })
                else Library.renamePlaylist(pid, n.trim())
            }) },
            delete: { label: "Delete Playlist", act: () => view.prompt.confirmDialog("Delete \u201c" + title + "\u201d from YouTube?",
                (ok) => { if (ok === true) AccountPlaylists.edit({ action: "delete", playlistId: pid }) }) },
            unsave: { label: "Remove from Library", act: () => AccountPlaylists.edit({ action: "unsave", playlistId: pid }) },
            deleteLocal: { label: "Delete Playlist Only", act: () => Library.removePlaylist(pid) },
            copyToYouTube: { label: "Copy to YouTube", act: () => AccountPlaylists.copyToYouTube(title, pts) },
            copy: { label: "Copy link", act: () => WindowCtl.copyToClipboard(card.link) },
            fromPlaylist: { label: "Create profile from playlist", act: () => view.createProfile(card.account
                ? { title: title, playlistId: pid }
                : { title: title, tracks: pts.map((x) => ({ id: x.id, youtubeId: x.youtubeId || "", duration: x.duration || 0 })) }) },
        }
        const acts = AP.cardActions(card, AccountPlaylists.signedIn).map((id) => entry[id]).filter((e) => !!e)
        if (acts.length) view.contextMenu.open(sx, sy, acts)
    }

    MouseArea {
        z: -1
        anchors.fill: parent
        acceptedButtons: Qt.RightButton
        onClicked: (m) => {
            if (!view.contextMenu) return
            const all = Library.playAllTracks(false)
            const nd = view.toDownload(all)
            const acts = [{ label: "Import Files…", act: () => view.importFiles() }]
            if (all.length) {
                acts.push({ label: "Play All", rule: true, act: () => Player.playQueue(all, -1, true) })
                acts.push({ label: "Shuffle All", act: () => Player.playQueue(Library.playAllTracks(true), -1, true) })
            }
            if (nd.length)
                acts.push({ label: "Download All (" + nd.length + ")", act: () => Library.downloadAll(nd.map((t) => t.id)) })
            acts.push({ label: "New Playlist…", rule: true, act: () =>
                view.prompt.promptDialog("New playlist name:", "", (n) => { if (n && n.trim()) Library.createPlaylist(n.trim()) }) })
            if (AccountPlaylists.signedIn)
                acts.push({ label: "New YouTube Playlist…", act: () =>
                    view.prompt.promptDialog("New YouTube playlist name:", "", (n) => {
                        if (n && n.trim()) AccountPlaylists.edit({ action: "create", title: n.trim(), videoIds: [] }) }) })
            const p = mapToItem(null, m.x, m.y)
            view.contextMenu.open(p.x, p.y, acts)
        }
    }

    function fmtAdded(ms) {
        if (!ms) return ""
        const d = new Date(ms)
        if (isNaN(d.getTime())) return ""
        const days = Math.floor((Date.now() - ms) / 86400000)
        if (days < 0) return ""
        if (days === 0) return "Today"
        if (days === 1) return "Yesterday"
        if (days < 7) return days + " days ago"
        if (d.getFullYear() === new Date().getFullYear())
            return d.toLocaleDateString(Qt.locale(), "d MMM")
        return d.toLocaleDateString(Qt.locale(), "MMM yyyy")
    }

    function fmtDur(s) {
        if (!s) return ""
        const m = Math.floor(s / 60)
        return m + ":" + (Math.floor(s % 60) < 10 ? "0" : "") + Math.floor(s % 60)
    }
    function rowTrack(m) {
        const own = Library.playable(m.trackId)
        const t = { id: m.trackId, title: own.title || m.title, channel: own.channel || m.channel,
                    shownTitle: own.shownTitle || "", shownArtist: own.shownArtist || "",
                    duration: m.duration, thumbnail: m.thumbnail,
                    source: m.source || "", pageUrl: m.pageUrl || "", privateLink: m.privateLink === true, live: m.live === true,
                    songId: m.songId || "",
                    channelId: m.channelId || "", channelName: m.channelName || "",
                    artists: m.artists || [], artistIds: m.artistIds || [],
                    songSources: m.songSources || [], songVideoId: m.songVideoId || "",
                    songFile: own.songFile === true,
                    songRow: Library.oneRowPerSong }
        if (typeof m.copyCount === "number") t.copyCount = m.copyCount
        return t
    }
    function shuffled(arr) {
        const a = arr.slice()
        for (let i = a.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1))
            const tmp = a[i]; a[i] = a[j]; a[j] = tmp
        }
        return a
    }
    function openRowMenu(m, sceneX, sceneY) {
        if (view.trackMenu) view.trackMenu(rowTrack(m), sceneX, sceneY)
    }
    function isActive(m) {
        return PlayerState.hasTrack && PlayerState.currentTrack.id === m.trackId
    }

    readonly property int gridAvailW: ruled ? width - Theme.mainScrollGutter : width - GridUi.padX - Theme.mainScrollGutter
    readonly property bool ruled: Theme.headerGrid
    readonly property real rule: Theme.gridRule
    readonly property int cardAvailW: layout === "grid" ? gridAvailW
                                                        : GridUi.listW(gridAvailW)
    readonly property int gridCols: GridUi.colsFor(cardAvailW, GridUi.growth)
    readonly property real gridCellW: GridUi.cellWFor(cardAvailW, GridUi.growth)

    function activeView() { return layout === "grid" ? grid : list }
    property real restoreY: NaN
    function snapshot() { return ({ y: activeView().contentY }) }
    function restore(k) { restoreY = k.y }
    function settle() {
        if (isNaN(restoreY)) return true
        const v = activeView()
        if (v.contentHeight <= 0) return false
        v.contentY = Math.max(v.originY, Math.min(restoreY, v.originY + v.contentHeight - v.height))
        restoreY = NaN
        return true
    }

    property real toggleCY: NaN
    function beginToggle() {
        const v = activeView()
        toggleCY = v ? v.contentY : NaN
    }

    Component {
        id: libHeader
        Item {
            width: parent ? parent.width : view.width - 20
            height: cardHead.height
        }
    }
    readonly property Flickable scroller: layout === "grid" ? grid : list
    readonly property real cardTop: scroller.headerItem ? scroller.contentY - scroller.headerItem.y : 0
    readonly property real cardW: ruled && layout === "grid" ? gridAvailW / gridCols - Theme.cardPadL - Theme.cardPadR
                                                             : gridCellW - Theme.cardPadL - Theme.cardPadR
    readonly property real cardH: GridUi.cellHFor(gridCellW)

    Column {
        id: cardHead
        parent: view.scroller.headerItem
        width: parent ? parent.width : 0
        spacing: view.ruled ? -view.rule : Theme.gap(4)

        component SectionTitle: Item {
            id: sectionTitle
            property string label
            property bool collapsed: false
            property bool collapsible: true
            property bool ruledBelow: true
            signal toggled()
            width: parent.width
            height: view.ruled ? 26 : Theme.wordRow(26)
            Rectangle { visible: view.ruled; x: -view.rule; width: parent.width + 2 * view.rule; height: view.rule
                        color: Theme.roleColour(Theme.scoped("border", view)) }
            Rectangle { visible: view.ruled && parent.ruledBelow; x: -view.rule; y: parent.height - view.rule
                        width: parent.width + 2 * view.rule; height: view.rule
                        color: Theme.roleColour(Theme.scoped("border", view)) }
            readonly property real lead: Math.max(0, Math.floor((height - labelRow.height) / 2))
            Row {
                id: labelRow
                spacing: Theme.gap(6)
                anchors.verticalCenter: parent.verticalCenter
                x: view.ruled ? view.rule + Theme.inset("pageHeader", "left") : 0
                InkText { text: parent.parent.label; ink: "textFaint"
                       font { pixelSize: Theme.fs(11); weight: Theme.weightBold
                              family: Theme.fontFamily; letterSpacing: 0.5 } }
                Icon { visible: parent.parent.collapsible
                       name: "chevron"; size: Theme.glyph(14); strokeWidth: 2.5
                       ink: "textFaint"
                       anchors.verticalCenter: parent.verticalCenter
                       textAs: Theme.mark(sectionTitle.collapsed ? "closed" : "open")
                       rotation: sectionTitle.collapsed || Theme.glyphIsText("chevron") ? 0 : 90
                       Behavior on rotation { NumberAnimation { duration: 120 } } }
            }
            MouseArea { anchors.fill: parent; enabled: parent.collapsible
                        onClicked: parent.toggled() }
        }
        component Cards: CardGrid {
            x: view.layout === "grid" ? Theme.cardPadL : 0
            width: parent.width - x
            spacing: Theme.cardPadL + Theme.cardPadR
            cardWidth: view.cardW
            cardHeight: view.cardH
            viewTop: view.cardTop - y
            viewHeight: view.scroller.height
            Rectangle {
                visible: view.ruled && parent.rows > 0
                z: 2
                width: parent.cols * (parent.cardWidth + parent.spacing) - parent.spacing
                height: parent.height
                color: "transparent"
                border.width: view.rule; border.color: Theme.roleColour(Theme.scoped("border", view))
            }
        }
        component Card: MediaTile {
            GridView.onReused: opacity = 1
            width: view.cardW
            height: view.ruled ? view.cardH : implicitHeight
        }

        SectionTitle {
            id: reviewTitle
            label: "REVIEW · " + view.reviewItems.length
            visible: view.reviewItems.length > 0
            collapsed: view.reviewCollapsed
            onToggled: {
                view.beginToggle()
                view.reviewCollapsed = !view.reviewCollapsed
            }
        }
        ReviewList {
            width: parent.width
            visible: view.reviewItems.length > 0 && !view.reviewCollapsed
            items: view.reviewItems
            onSettled: (id, accepted) => view.settleReview(id, accepted)
        }

        SectionTitle {
            label: "PLAYLISTS"
            visible: plCards.count > 0
            id: playlistsTitle
            collapsed: view.playlistsCollapsed
            onToggled: {
                if (MELO_LIB_DEBUG) WindowCtl.logLine("[lib] --- toggle playlists -> " + !view.playlistsCollapsed + " cy=" + view.activeView().contentY.toFixed(1) + " ---")
                view.beginToggle()
                view.playlistsCollapsed = !view.playlistsCollapsed
            }
        }
        Cards {
            id: playlistCards
            visible: plCards.count > 0 && !view.playlistsCollapsed
            model: plCards
            delegate: Card {
                required property var model
                title_: model.title
                meta_: model.meta
                art: model.thumbnail
                artSource: model.artSource || ""
                onClicked_: model.kind === "history" && !model.account ? view.openHistory()
                    : view.openPlaylist(model.playlistId, model.title,
                                        model.account ? null : Library.playlistTracks(model.playlistId))
                onMenu: (sx, sy) => view.openCardMenu(model, sx, sy)
            }
        }

        SectionTitle {
            label: "ALBUMS"
            visible: Library.albums.count > 0
            id: albumsTitle
            collapsed: view.albumsCollapsed
            onToggled: {
                if (MELO_LIB_DEBUG) WindowCtl.logLine("[lib] --- toggle albums -> " + !view.albumsCollapsed + " cy=" + view.activeView().contentY.toFixed(1) + " ---")
                view.beginToggle()
                view.albumsCollapsed = !view.albumsCollapsed
            }
        }
        Cards {
            id: albumCards
            visible: Library.albums.count > 0 && !view.albumsCollapsed
            model: Library.albums
            delegate: Card {
                required property var model
                title_: model.label || model.album
                meta_: model.artist + " · " + Count.of(model.trackCount, "track")
                art: model.art
                artSource: model.artSource || ""
                onClicked_: view.openPlaylist("album:" + model.album, model.label || model.album,
                                              Library.albumTracks(model.album))
                onMenu: (sx, sy) => {
                    if (!view.contextMenu) return
                    const alb = model.album, albLabel = model.label || model.album
                    const ts = Library.albumTracks(alb)
                    view.contextMenu.open(sx, sy, [
                        { label: "Play", act: () => { if (ts.length) Player.playQueue(ts, -1, true) } },
                        { label: "Play (Shuffled)", act: () => {
                            const s = view.shuffled(ts)
                            if (s.length) Player.playQueue(s, -1, true)
                        } },
                        { label: "Remove All Tracks from Library", act: () => {
                            view.prompt.confirmDialog(
                                "Remove all " + ts.length + " tracks in \"" + albLabel + "\" from library?",
                                (ok) => {
                                    if (ok !== true) return
                                    const hasDl = ts.some((x) => x.downloaded)
                                    const doRemove = (del) =>
                                        ts.forEach((x) => Library.removeTrack(x.id, del === true))
                                    if (hasDl)
                                        view.prompt.confirmDialog("Also delete downloaded audio files?", doRemove)
                                    else
                                        doRemove(false)
                                })
                        } },
                    ])
                }
            }
        }

        SectionTitle {
            label: "TRACKS"
            collapsible: false
            ruledBelow: view.layout !== "grid"
            visible: plCards.count > 0 || Library.albums.count > 0 || view.reviewItems.length > 0
        }
    }

    readonly property real contentAir: ruled ? -rule : Math.max(0, Theme.pageHeaderAir
        - (plCards.count > 0 || Library.albums.count > 0 || view.reviewItems.length > 0 ? playlistsTitle.lead : 0))

    Item {
        id: libHead
        objectName: "pageHeader"
        readonly property int availW: Math.max(0, parent.width - Theme.inset("pageHeader", "left")
                                                              - Theme.inset("pageHeader", "right"))
        readonly property int colW: view.layout === "grid" ? availW : GridUi.listW(availW)
        y: view.ruled ? 0 : Theme.underTabsY(libTitle.visible ? libTitle.inkTop
            : titleRow.y + libHeading.baselineOffset - Theme.wordInk(libHeading.font.family, libHeading.font.weight, Theme.fontPx(libHeading.font)).above)
        readonly property bool onAxis: !view.ruled && Theme.textAxis > 0
        x: view.ruled || onAxis ? 0 : Theme.inset("pageHeader", "left") + Math.round((availW - colW) / 2)
        width: view.ruled || onAxis ? view.width : colW
        height: libHeadCol.height
        z: view.ruled ? 1 : 0
        readonly property real cellH: Theme.ctl(26) + 2 * view.rule
        Column {
            id: libHeadCol
            width: parent.width
            spacing: view.ruled ? 0 : Theme.pageHeaderAir
            PageTitleBox {
                id: libTitle
                readonly property string themeScope: "library.pageTitle"
                readonly property string themeLabel: "Page title"
                visible: Theme.pageTitle
                width: parent.width
                text: qsTr("Library")
                PushButton {
                    id: playAllBig
                    readonly property string themeScope: "library.playAll"
                    intent: "pageAction"
                    visible: Theme.pageTitle && Library.totalCount > 0
                    y: view.ruled ? 0 : Math.round((parent.height - height) / 2)
                    height: view.ruled ? libTitle.cellH : implicitHeight
                    width: view.ruled ? libLayoutTgl.width : implicitWidth
                    radius: view.ruled ? 0 : (Theme.radii.button < 0 ? height / 2 : Theme.radii.button)
                    borderWidth: view.ruled ? view.rule : link ? 0 : primary ? (primaryEdge.length > 0 ? 1 : 0) : 1
                    pad: view.ruled ? 12 : 20
                    label: "Play All"
                    onClicked: {
                        const p = playAllBig.mapToItem(null, 0, playAllBig.height)
                        view.contextMenu.open(p.x, p.y, [
                            { label: "In Order", act: () => Player.playQueue(Library.playAllTracks(false), -1, true) },
                            { label: "Shuffle", act: () => Player.playQueue(Library.playAllTracks(true), -1, true) },
                        ], undefined, undefined, true)
                    }
                }
            }
            Item {
                visible: !Theme.pageTitle
                width: parent.width
                height: view.ruled ? libHead.cellH - view.rule : Math.max(titleRow.height, playAllBtn.height)
                Row {
                    id: titleRow
                    spacing: Theme.gap(10)
                    x: view.ruled ? view.rule + Theme.inset("pageHeader", "left")
                     : libHead.onAxis ? Theme.textAxis - Theme.inkLead(libHeading.text, libHeading.font.family, libHeading.font.weight, libHeading.font.pixelSize) : 0
                    anchors.verticalCenter: parent.verticalCenter
                    InkText { id: libHeading; text: "Library"; ink: "text"
                           readonly property string themeScope: "library.heading"
                           readonly property string themeLabel: "Library heading"
                           step: Theme.typeOn ? "heading@16" : ""; font { pixelSize: Theme.fs(16, "heading"); weight: Theme.fw(Theme.weightBold, "heading@16"); family: Theme.fontFamily } }
                }
                PushButton {
                    id: playAllBtn
                    readonly property string themeScope: "library.playAll"
                    intent: "pageAction"
                    anchors.right: parent.right
                    anchors.rightMargin: view.ruled ? -view.rule : libHead.onAxis ? Theme.textAxisEnd - inkR : 0
                    y: view.ruled ? 0 : Math.round((parent.height - height) / 2)
                    height: view.ruled ? parent.height + view.rule : implicitHeight
                    width: view.ruled ? libLayoutTgl.width : implicitWidth
                    radius: view.ruled ? 0 : (Theme.radii.button < 0 ? height / 2 : Theme.radii.button)
                    borderWidth: view.ruled ? view.rule : link ? 0 : primary ? (primaryEdge.length > 0 ? 1 : 0) : 1
                    visible: Library.totalCount > 0
                    pad: view.ruled ? 12 : 20
                    label: "Play All"
                    onClicked: {
                        const p = playAllBtn.mapToItem(null, 0, playAllBtn.height)
                        view.contextMenu.open(p.x, p.y, [
                            { label: "In Order", act: () => Player.playQueue(Library.playAllTracks(false), -1, true) },
                            { label: "Shuffle", act: () => Player.playQueue(Library.playAllTracks(true), -1, true) },
                        ], undefined, undefined, true)
                    }
                }
            }

            Item {
                width: parent.width
                height: view.ruled ? libHead.cellH : Math.max(sortRow.height, libLayoutTgl.height)
                Rectangle { visible: view.ruled && !Theme.pageTitle; width: parent.width; height: view.rule
                            color: Theme.roleColour(Theme.scoped("border", libHead)) }
                Rectangle { visible: view.ruled; x: -view.rule; y: parent.height - view.rule; width: parent.width + 2 * view.rule; height: view.rule
                            color: Theme.roleColour(Theme.scoped("border", libHead)) }
                SegmentTrack { strip: sortRow; style: Theme.chips; separator: Theme.chipSeparator
                               readonly property string themeScope: "library.sortTrack"
                               readonly property string themeLabel: "Sort track" }
                Row {
                    id: sortRow
                    readonly property string themeScope: "library.sort"
                    readonly property string themeLabel: "Sort"
                    spacing: Theme.chipStrip(Theme.gap(2))
                    anchors.verticalCenter: parent.verticalCenter
                    x: view.ruled && Theme.chipSeparator === "none" ? -view.rule
                     : libHead.onAxis && firstSort ? Theme.textAxis - firstSort.inkL : 0
                    component SortBtn: SelectTab {
                        id: sortBtn
                        property string key
                        property string name
                        readonly property string themeScope: "library.sort." + key
                        readonly property string themeLabel: "Sort by " + name
                        active: Library.sortKey === key
                        hover: sbMa.containsMouse; pressed: sbMa.pressed
                        style: Theme.chips
                        label: name + (active ? " " + Theme.mark(Library.sortAsc ? "ascending" : "descending") : "")
                        fontSize: 11
                        squeeze: sortFit.fit.squeeze
                        textRoom: sortFit.roomOf(sortBtn)
                        width: sortFit.widthOf(sortBtn) + fillStretch; height: view.ruled ? libHead.cellH : Theme.wordRow(22)
                        MouseArea { id: sbMa; anchors.fill: parent; hoverEnabled: true
                                    onClicked: {
                                        if (Library.sortKey === parent.key) Library.setSort(parent.key, !Library.sortAsc)
                                        else Library.setSort(parent.key, parent.key === "title" || parent.key === "channel")
                                    } }
                    }
                    SortBtn { id: firstSort; key: "addedAt"; name: "Date" }
                    SortBtn { key: "title"; name: "Title" }
                    SortBtn { key: "channel"; name: "Artist" }
                    SortBtn { key: "duration"; name: "Duration"; fillTo: view.ruled ? libLayoutTgl.x + view.rule - sortRow.x : -1 }
                }
                WordFit {
                    id: sortFit
                    strip: sortRow
                    on: !view.ruled && (Theme.chipSeparator !== "none" || Theme.chips === "underline" || Theme.chips === "bracket")
                    function measure() {
                        room = libLayoutTgl.x - (libHead.onAxis && firstSort ? Theme.textAxis - firstSort.naturalInkL : sortRow.x) - Theme.gap(8)
                    }
                    readonly property var roomInputs: [libLayoutTgl.x, libHead.onAxis, Theme.textAxis, firstSort ? firstSort.naturalInkL : 0, sortRow.x, Theme.gap(8)]
                    onRoomInputsChanged: Qt.callLater(measure)
                    Component.onCompleted: measure()
                    separator: Theme.chipSeparator
                    fontSize: 11
                }
                LayoutToggle {
                    id: libLayoutTgl
                    themeScope: "library.layout"
                    anchors.right: parent.right
                    anchors.rightMargin: view.ruled ? -view.rule : libHead.onAxis ? Theme.textAxisEnd - inkR : 0
                    anchors.verticalCenter: parent.verticalCenter
                    cellH: view.ruled ? libHead.cellH : 0
                    layout: view.layout
                    onChanged_: (mode) => view.changeLayout(mode)
                }
            }
        }
    }

    ListView {
        id: list
        QQC.ScrollBar.vertical: listBar
        width: view.ruled ? parent.width + view.rule : GridUi.listWidth(parent.width)
        x: view.ruled ? -view.rule : GridUi.listX(parent.width)
        y: libHead.y + libHead.height + view.contentAir
        height: Math.max(0, parent.height - y - (view.ruled ? 0 : GridUi.padBottom))
        visible: view.layout !== "grid"
        model: view.layout !== "grid" ? Library.tracks : null
        clip: true
        spacing: Theme.gap(2) - Theme.rowLead
        property bool atTop: true
        property real lastOriginY: 0
        onContentYChanged: atTop = contentY <= originY + 1
        onOriginYChanged: {
            const d = originY - lastOriginY
            lastOriginY = originY
            if (!visible) { if (atTop) contentY = originY; return }
            if (MELO_LIB_DEBUG)
                WindowCtl.logLine("[lib] originY " + (originY - d).toFixed(1) + " -> "
                    + originY.toFixed(1) + " (d=" + d.toFixed(1) + ")"
                    + " cy=" + contentY.toFixed(1) + " atTop=" + atTop
                    + " pays=" + (contentY < 0) + " moving=" + moving + " drag=" + dragging
                    + " ch=" + contentHeight.toFixed(1) + " h=" + height.toFixed(1))
            const toggling = !isNaN(view.toggleCY)
            const base = toggling ? view.toggleCY : contentY
            view.toggleCY = NaN
            const want = GridUi.originHold(!toggling && (moving || dragging), atTop, base, originY, d)
            if (!isNaN(want)) contentY = want
        }
        function holdView() {
            if (!visible || moving || dragging) return
            if (atTop || contentY < originY) contentY = originY
        }
        onVisibleChanged: holdView()
        onContentHeightChanged: holdView()


        headerPositioning: ListView.InlineHeader
        header: libHeader
        reuseItems: true
        cacheBuffer: 400

        readonly property bool compact: view.layout === "compact"

        delegate: Surface {
            ListView.onReused: opacity = 1
            id: row
            required property int index
            required property var model
            width: Math.max(0, list.width - Theme.mainScrollGutter)
            height: Theme.sp(list.compact ? 26 : GridUi.rowH(width)) + Theme.rowLead
            readonly property string themeElement: "listRow"
            readonly property string themeScope: "row"
            radius: (Theme.radii.row < 0 ? height / 2 : Theme.radii.row)
            readonly property bool sel: view.isActive(model)
            readonly property string dlPrefix: Downloads.prefix(model.trackId)
                                               || (model.downloading ? "\u2060" : "")
            HoverMark { on: ma.containsMouse; line: list.compact ? cTitle : rowTitle }
            role: sel ? (ma.containsMouse ? "selectedHover" : "selected")
                 : ma.containsMouse ? (ma.pressed ? "hoverPress" : "hover") : ""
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

                Skeleton {
                    picture: rowImg
                    visible: !list.compact
                    width: GridUi.rowThumbW(row.width)
                    height: Math.round(width * 9 / 16); radius: Theme.radii.small
                    anchors.verticalCenter: parent.verticalCenter
                    shimmer: false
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
                    width: Math.max(0, parent.width - GridUi.rowThumbW(row.width)
                                       - parent.spacing - rowRight.width - 6)
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(2)
                    id: rowText
                    readonly property var blockStack: Theme.tintLayersAny
                        ? TB.shared([rowTitle.inkRole, rowMeta.inkRole], Theme.drawsInStyled) : null
                    onBlockStackChanged: TB.wear(rowText, blockStack, Theme.textBlockEffect)
                    ScrollText { id: rowTitle; blockHost: rowText
                                 width: parent.width; text: row.model.title; ink: Theme.selInk("text", row.sel)
                                 hoverSource: ma
                                 step: Theme.typeOn ? "rowTitle@13" : ""; font { pixelSize: Theme.fs(13, "rowTitle"); weight: Theme.rowWeight(row.sel, Theme.weightMedium, "rowTitle@13"); family: Theme.fontFamily } }
                    Item {
                        width: parent.width
                        height: rowMeta.height
                        ScrollText {
                            id: rowMeta
                            blockHost: rowText
                            width: parent.width
                            visible: !rowLinks.showing
                            text: row.dlPrefix + row.model.channel
                                  + (row.model.album ? " · " + row.model.album : "")
                            ink: Theme.selInk("textDim", row.sel)
                            onTextChanged: function() { Dl.pulse(row, rowMeta.text) }
                            Component.onCompleted: {
                                if (text.charAt(0) === "\u2060") Dl.pulse(row, text)
                                if (rowText.blockStack !== null) TB.wear(rowText, rowText.blockStack, Theme.textBlockEffect)
                            }
                            hoverSource: ma
                            step: Theme.typeOn ? "rowMeta@11" : ""; font { pixelSize: Theme.fs(11, "rowMeta"); family: Theme.fontFamily }
                        }
                        ArtistLine {
                            id: rowLinks
                            width: parent.width
                            anchors.baseline: rowMeta.baseline
                            plainShown: false
                            active: ma.containsMouse
                            names: row.model.artists || []
                            ids: row.model.artistIds || []
                            suffix: row.model.album ? " · " + row.model.album : ""
                            step: rowMeta.step
                            font.pixelSize: Theme.fs(11, "rowMeta"); font.family: Theme.fontFamily
                        }
                    }
                }
                Row {
                    id: rowRight
                    visible: !list.compact
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(10)
                    InkText {
                        anchors.verticalCenter: parent.verticalCenter
                        visible: row.width >= 760 && text.length > 0
                        text: view.fmtAdded(row.model.addedAt)
                        ink: Theme.selInk("textSoft", row.sel)
                        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                    }
                    InkText {
                        anchors.verticalCenter: parent.verticalCenter
                        horizontalAlignment: Text.AlignRight
                        width: Math.max(Theme.sp(40), implicitWidth)
                        text: view.fmtDur(row.model.duration)
                        ink: Theme.selInk("textSoft", row.sel)
                        font { pixelSize: Theme.fs(11); family: Theme.fontFamily; features: Theme.figures }
                    }
                }

                ScrollText {
                    id: cTitle
                    visible: list.compact
                    anchors.verticalCenter: parent.verticalCenter
                    width: Math.max(0, Math.min(implicitWidth,
                           Math.max(80, parent.width - parent.spacing - cMeta.implicitWidth)))
                    text: row.model.title; ink: Theme.selInk("text", row.sel)
                    hoverSource: ma
                    step: Theme.typeOn ? "rowTitle@13" : ""; font { pixelSize: Theme.fs(13, "rowTitle"); weight: Theme.rowWeight(row.sel, Theme.weightMedium, "rowTitle@13"); family: Theme.fontFamily }
                }
                ScrollText {
                    id: cMeta
                    visible: list.compact
                    anchors.baseline: cTitle.baseline
                    width: Math.max(0, parent.width - parent.spacing - cTitle.width)
                    text: row.dlPrefix + row.model.channel
                          + (row.model.duration > 0 ? " · " + view.fmtDur(row.model.duration) : "")
                    ink: Theme.selInk("textDim", row.sel)
                    onTextChanged: function() { Dl.pulse(row, cMeta.text) }
                    Component.onCompleted: if (text.charAt(0) === "\u2060") Dl.pulse(row, text)
                    step: Theme.typeOn ? "rowMeta@11" : ""; font { pixelSize: Theme.fs(11, "rowMeta"); family: Theme.fontFamily }
                }
            }

            MouseArea {
                id: ma
                anchors.fill: parent
                hoverEnabled: true
                acceptedButtons: Qt.LeftButton | Qt.RightButton
                onPressed: SponsorBlock.press(row.model.trackId)
                onContainsMouseChanged: {
                    if (containsMouse) SponsorBlock.hover(row.model.trackId)
                    if (containsMouse) view.hoveredTrackId = row.model.trackId
                    else if (view.hoveredTrackId === row.model.trackId) view.hoveredTrackId = ""
                }
                cursorShape: rowLinks.hot >= 0 ? Qt.PointingHandCursor : Qt.ArrowCursor
                onPositionChanged: (m) => rowLinks.track(ma, m.x, m.y)
                onClicked: (m) => {
                    const ref = m.button === Qt.LeftButton ? rowLinks.pick(ma, m.x, m.y) : null
                    if (ref) { if (typeof CreatorNav !== "undefined") CreatorNav.openCreator(ref); return }
                    const p = ma.mapToItem(null, m.x, m.y)
                    if (m.button === Qt.RightButton) view.openRowMenu(row.model, p.x, p.y)
                    else Player.playTrackData(view.rowTrack(row.model))
                }
            }
        }
    }
    Rectangle {
        visible: view.ruled
        x: parent.width - Theme.mainScrollGutter - view.rule
        y: list.y
        width: view.rule; height: Math.max(0, parent.height - y)
        color: Theme.roleColour(Theme.scoped("border", view))
    }
    MScrollBar { id: listBar; scroller: list; mainWindow: true
                 readonly property string themeScope: "library.listScrollbar"
                 readonly property string themeLabel: "Library scrollbar" }

    GridView {
        id: grid

        QQC.ScrollBar.vertical: gridBar
        y: libHead.y + libHead.height + view.contentAir
        height: Math.max(0, parent.height - y - (view.ruled ? 0 : GridUi.padBottom))
        x: view.ruled ? -view.rule : GridUi.padLeft
        readonly property int cols: view.gridCols
        cellWidth: view.gridCellW
        readonly property int slack: GridUi.slackOf(view.gridAvailW, cols, cellWidth)
        cellHeight: GridUi.cellHFor(cellWidth)
        width: view.gridAvailW + Theme.mainScrollGutter
        visible: view.layout === "grid"
        model: view.layout === "grid" ? Library.tracks : null
        clip: true
        reuseItems: true
        cacheBuffer: 400
        property bool atTop: true
        property real lastOriginY: 0
        onContentYChanged: atTop = contentY <= originY + 1
        onOriginYChanged: {
            const d = originY - lastOriginY
            lastOriginY = originY
            if (!visible) { if (atTop) contentY = originY; return }
            if (MELO_LIB_DEBUG)
                WindowCtl.logLine("[lib] originY " + (originY - d).toFixed(1) + " -> "
                    + originY.toFixed(1) + " (d=" + d.toFixed(1) + ")"
                    + " cy=" + contentY.toFixed(1) + " atTop=" + atTop
                    + " pays=" + (contentY < 0) + " moving=" + moving + " drag=" + dragging
                    + " ch=" + contentHeight.toFixed(1) + " h=" + height.toFixed(1))
            const toggling = !isNaN(view.toggleCY)
            const base = toggling ? view.toggleCY : contentY
            view.toggleCY = NaN
            const want = GridUi.originHold(!toggling && (moving || dragging), atTop, base, originY, d)
            if (!isNaN(want)) contentY = want
        }
        function holdView() {
            if (!visible || moving || dragging) return
            if (atTop || contentY < originY) contentY = originY
        }
        onVisibleChanged: holdView()
        onContentHeightChanged: holdView()


        header: libHeader

        delegate: Item {
            GridView.onReused: opacity = 1
            id: cell
            required property int index
            required property var model
            readonly property real slackX: GridUi.slackX(index % grid.cols, grid.slack)
            width: grid.cellWidth
            height: grid.cellHeight

            MediaTile {
                videoId: cell.model.trackId || ""
                selected: view.isActive(cell.model)
                id: gcell
                anchors.fill: parent
                anchors.leftMargin: Theme.cardPadL; anchors.rightMargin: Theme.cardPadR
                anchors.bottomMargin: Theme.cardPadB
                transform: Translate { x: cell.slackX }
                title_: cell.model.title
                meta_: cell.model.channel
                art: cell.model.thumbnail || ""
                artSource: GridUi.srcOf(cell.model)
                duration: cell.model.duration || 0
                tipTitle: true
                onHoveredChanged: {
                    if (hovered) view.hoveredTrackId = cell.model.trackId
                    else if (view.hoveredTrackId === cell.model.trackId) view.hoveredTrackId = ""
                }
                onClicked_: Player.playTrackData(view.rowTrack(cell.model))
                onMenu: (sx, sy) => view.openRowMenu(cell.model, sx, sy)
            }
        }
    }
    MScrollBar { id: gridBar; scroller: grid; mainWindow: true
                 readonly property string themeScope: "library.gridScrollbar"
                 readonly property string themeLabel: "Library grid scrollbar" }

    EmptyNote {
        readonly property string themeScope: "library.noResults"
        readonly property string themeLabel: "No results"
        area: centred ? view : view.scroller
        floor: view.scroller.y
        visible: Library.totalCount > 0
                 && Library.tracks.count === 0
                 && plCards.count === 0
                 && Library.albums.count === 0
        text: "No results"
        ink: "textDim"
        size: 16
        weight: Theme.weightMedium
    }

    EmptyNote {
        id: libEmpty
        readonly property string themeScope: "library.empty"
        readonly property string themeLabel: "Library is empty"
        area: centred ? view : view.scroller
        floor: view.scroller.y
        visible: Library.totalCount === 0 && plCards.count === 0
        spacing: Theme.gap(6)
        text: "Library is empty"
        ink: "textDim"
        size: 16
        weight: Theme.weightMedium
        InkText {
            anchors.horizontalCenter: libEmpty.centred ? parent.horizontalCenter : undefined
            text: "right-click a search result to add it"
            ink: "textFaint"
            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
        }
    }

    WheelScroll { parent: view; target: view.layout === "grid" ? grid : list }

}
