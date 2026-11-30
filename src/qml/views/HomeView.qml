import QtQuick
import QtQuick.Window
import QtQuick.Controls as QQC
import Qt5Compat.GraphicalEffects
import ".."
import "../components"
import "../components/skeletonmodel.js" as SkeletonModel
import "../components/homeempty.js" as HomeEmpty
import "../components/report.js" as Report
import "../components/errortext.js" as ErrorText
import "../components/attach.js" as Attach
import "../components/feedfeedback.js" as FeedFeedback
import "../components/downloads.js" as Dl

// Home: YouTube source = topic chips + recommended feed
// with continuations; YouTube Music source = mood chips + shelves of
// playlists, albums and songs, the next shelves loaded as the page scrolls.
HostedView {
    id: view
    // a container scope: everything on the page
    readonly property string themeScope: "home"
    property var contextMenu: null
    property var trackMenu: null
    property string layout: "list"
    signal changeLayout(string mode)
    // album: a YouTube Music album's page, or null
    signal openPlaylist(string playlistId, string title, var album)
    // extra: menu rows after the playlist's own
    signal playlistMenu(string playlistId, string title, var album, real sceneX, real sceneY, var creator, var extra)
    // a Not interested, Don't recommend channel or Undo that YouTube refused; retry sends it again
    signal feedbackFailed(string error, bool undo, var retry)
    property var rpc: (m, p, cb) => sidecar.rpc(m, p, cb)

    readonly property bool ytMusic: Settings.homeSource !== "youtube"

    // YTM section cards share the rec-grid tile geometry (same column
    // math, same reserve, same scaled text block) — they are tiles.
    // Subtract the scrollbar's column, as the rec grid does: without it a row is a column short.
    readonly property int ytAvailW: (ruled ? width : width - GridUi.padX) - Theme.mainScrollGutter
    readonly property int ytCols: GridUi.colsFor(ytAvailW, GridUi.growth)
    readonly property real ytCellW: GridUi.cellWFor(ytAvailW, GridUi.growth)

    // In-place chip model: placeholders morph into the real chips (delegates
    // persist across the swap, so width/color animate instead of jumping)
    ListModel { id: chipModel }
    readonly property var chipPhW: [42, 60, 56, 50, 72, 48, 64, 78, 58, 96, 84]   // real-chip-ish spread
    function resetChipPlaceholders() {
        chipModel.clear()
        topUpChipPlaceholders()
    }
    // placeholder chips across the whole bar, and more of them when it widens
    // while they are still up
    function topUpChipPlaceholders() {
        let used = 0
        for (let i = 0; i < chipModel.count; i++) {
            if (chipModel.get(i).placeholder !== true) return
            used += chipModel.get(i).phW + chipRow.spacing
        }
        const want = Math.max(chipBar.width, 1)
        while (used < want || chipModel.count < chipPhW.length) {
            const w = chipPhW[chipModel.count % chipPhW.length]
            chipModel.append({ text: "", token: "", isSelected: false, placeholder: true, phW: w })
            used += w + chipRow.spacing
        }
    }
    function applyChips(cs) {
        for (let i = 0; i < cs.length; i++) {
            const c = { text: cs[i].text, token: cs[i].token,
                        isSelected: cs[i].isSelected === true, placeholder: false, phW: 0 }
            if (i < chipModel.count) chipModel.set(i, c)
            else chipModel.append(c)
        }
        while (chipModel.count > cs.length) chipModel.remove(chipModel.count - 1)
    }
    property string activeChipToken: ""
    property var sections: []
    property bool loadingMain: false
    property bool loadingChip: false
    property bool loadingMore: false
    property string continuation: ""
    property string homeError: ""
    property bool loadedOnce: false
    // the log says how Home ended; MELO_SMOKE_HOME quits on it (CI)
    readonly property bool homeShown: loadedOnce && !loadingMain && !loadingChip && homeError === ""
                                      && (recModel.count > 0 || sections.length > 0)
    function homeLog(line) {
        if (typeof WindowCtl !== "undefined") WindowCtl.logLine("[home] " + line)
        if (typeof MELO_SMOKE_HOME !== "undefined" && MELO_SMOKE_HOME) Qt.callLater(Qt.quit)
    }
    onHomeShownChanged: if (homeShown) homeLog("loaded: " + (sections.length ? sections.length + " shelves" : recModel.count + " cards"))
    onHomeErrorChanged: if (homeError.length) homeLog("failed: " + homeError)
    // emptyNow is a new object on every Settings `changed` (a window move writes two)
    onEmptyLineChanged: if (emptyLine) homeLog("empty: " + emptyLine)
    // Whether the current identity is signed in, as AccountStore holds it.
    // Account-only rows and the paused-history empty state need it.
    property bool signedIn: Likes.signedIn
    function refreshAuth() { AccountStore.askActive(false) }

    ListModel { id: recModel }

    // The playing track's id, "" with none: read once here, so a delegate's mark
    // is one string compare. Collections never match it.
    property string playingId: typeof PlayerState !== "undefined" && PlayerState.hasTrack
                               ? PlayerState.currentTrack.id : ""
    function isPlaying(vid) { return view.playingId !== "" && vid === view.playingId }

    // One empty state for both sources, outside either source's view, so an
    // empty YouTube feed shows it too.
    readonly property int contentCount: ytMusic ? sections.length : recModel.count
    readonly property string emptyLine: emptyNow ? emptyNow.line : ""
    readonly property var emptyNow: HomeEmpty.emptyState({
        loadedOnce: view.loadedOnce,
        loading: view.loadingMain || view.loadingChip || view.loadingMore,
        error: view.homeError,
        count: view.contentCount,
        cookieSource: Settings.cookieSource,
        sendPlayback: Settings.sendPlayback,
        signedIn: view.signedIn,
    })

    function fmtDur(s) {
        if (!s) return ""
        const m = Math.floor(s / 60)
        return m + ":" + (Math.floor(s % 60) < 10 ? "0" : "") + Math.floor(s % 60)
    }

    // priority order: All, Music, Mixes, then the rest
    function orderChips(cs) {
        const priority = ["all", "music", "mixes"]
        const buckets = [null, null, null], rest = []
        for (const c of cs) {
            const i = priority.indexOf(c.text.toLowerCase())
            if (i !== -1) buckets[i] = c
            else rest.push(c)
        }
        return buckets.filter(Boolean).concat(rest)
    }

    // Batches route through the load-flow state machine while placeholders
    // remain (they get consumed in place; leftovers trigger the next page);
    // once resolved, plain appends with the view's add-transition take over.
    property var flow: null
    function handleBatch(arr, cont) {
        continuation = cont || ""
        const hasMore = continuation.length > 0
        if (flow) {
            const wantMore = SkeletonModel.acceptBatch(recModel, flow, arr, hasMore)
            if (wantMore) { Qt.callLater(fetchNextPage) }
            else flow = null
        } else {
            for (const t of arr) recModel.append(SkeletonModel.toRow(t))
        }
    }
    function fetchNextPage() {
        if (!continuation.length || loadingMore) return
        loadingMore = true
        sidecar.rpc("yt/recommendedContinuation", { token: continuation }, (r) => {
            loadingMore = false
            if (r.ok && r.result) handleBatch(r.result.tracks || [], r.result.continuation)
            else { continuation = ""; if (flow) { SkeletonModel.acceptBatch(recModel, flow, [], false); flow = null } }
        })
    }

    // placeholders needed to fill THIS view's viewport in the current layout
    // (shared math: grid counts always complete their rows)
    function placeholderCount() {
        return SkeletonModel.fillCount(layout, width, height, GridUi.growth,
                                     recGrid.cols, recGrid.cellHeight)
    }

    // enough placeholder shelves to fill the page, each a full row of cards
    // (or a handful of rows in list and compact)
    function placeholderSections() {
        const cards = []
        const perShelf = layout === "grid" ? Math.max(1, ytCols) : 4
        for (let i = 0; i < perShelf; i++)
            cards.push({ kind: "playlist", playlistId: "", videoId: "", title: "", description: "",
                         channel: "", thumbnail: "", placeholder: true })
        const shelfH = layout === "grid" ? GridUi.cellHFor(ytCellW) + 40
                     : perShelf * Theme.sp(layout === "compact" ? 26 : 54) + 40
        const n = Math.max(2, Math.ceil(Math.max(height, 1) / shelfH))
        const out = []
        for (let i = 0; i < n; i++) out.push({ title: "", placeholder: true, items: cards })
        return out
    }
    function sectionsArePlaceholders() {
        return sections.length > 0 && sections[0].placeholder === true
    }

    // A resize can open space the load never planned for. The skeletons are
    // counted for the window as it was when the load began, and the check for
    // another page otherwise runs only on scroll and on a batch landing, so
    // growing the window (full screen) would leave the new space blank.
    function viewportChanged() {
        if (!loadedOnce) return
        if (chipModel.count > 0) topUpChipPlaceholders()
        if (ytMusic) {
            if (loadingMain && sectionsArePlaceholders()) {
                const next = placeholderSections()
                if (next.length !== sections.length || next[0].items.length !== sections[0].items.length)
                    sections = next
            }
            ytmMaybeMore()
            return
        }
        topUpSkeletons()
        maybeFillViewport()
    }
    // more placeholders while a load's are still unfilled; the flow consumes
    // them like its own and asks for another page for any the batch leaves
    function topUpSkeletons() {
        if (!flow) return
        if (!loadingMain && !loadingChip) return   // a pagination tail fills its own row
        const want = placeholderCount()
        if (want > recModel.count) SkeletonModel.addBlanks(recModel, want - recModel.count)
    }

    function refresh() {
        if (!sidecar.ready) return
        loadedOnce = true
        loadingMain = true
        refreshAuth()
        homeError = ""; activeChipToken = ""; continuation = ""
        resetChipPlaceholders()
        sections = []
        flow = SkeletonModel.beginLoad(recModel, placeholderCount())
        if (ytMusic) {
            loadMusicHome("")
        } else {
            sidecar.rpc("yt/getRecommended", { count: 30 }, (r) => {
                if (!r.ok || !r.result) {
                    loadingMain = false
                    homeError = r.error || "Failed to load recommendations"
                    // Take the skeletons down with it. The placeholders were
                    // seeded before the call; left up, the error draws over a
                    // grid of loading cards that will never fill. The chip
                    // path trims them the same way.
                    if (flow) { SkeletonModel.acceptBatch(recModel, flow, [], false); flow = null }
                    else recModel.clear()
                    return
                }
                const ordered = orderChips(r.result.chips || [])
                view.applyChips(ordered)
                // auto-select the Music chip when present. The loading state
                // must stay up UNBROKEN until the chip content arrives:
                // flipping loadingMain off before loadingChip on shows one
                // empty frame between the two skeleton phases.
                const music = ordered.find((c) => c.text.toLowerCase() === "music")
                if (music && music.token) {
                    view.activeChipToken = music.token
                    loadChip(music.token)
                } else {
                    handleBatch(r.result.tracks || [], "")
                    loadingMain = false
                }
            })
        }
    }

    // ---------- YouTube Music ----------
    // The whole home, not its first page: YouTube Music sends two or three shelves
    // and a continuation token, and the rest loads on scroll. A mood chip opens that
    // mood's home. Songs and albums show alongside playlists.
    property string ytmContinuation: ""
    function musicChips(cs) {
        return (cs || []).map((c) => ({ text: c.text, token: c.params, isSelected: c.isSelected === true }))
    }
    function loadMusicHome(params) {
        loadingMain = true
        ytmContinuation = ""
        sections = placeholderSections()
        sidecar.rpc("yt/getHome", params ? { params: params } : {}, (r) => {
            loadingMain = false
            if (r.ok && r.result && r.result.sections) {
                view.sections = r.result.sections
                view.ytmContinuation = r.result.continuation || ""
                // the plain home's chips stay while a mood's home is open
                if (!params) view.applyChips(view.musicChips(r.result.chips))
                Qt.callLater(view.ytmMaybeMore)
            } else {
                view.sections = []
                if (!params) view.applyChips([])
                homeError = r.error || "Failed to load home"
            }
        })
    }
    function ytmMore() {
        if (!ytmContinuation.length || loadingMore) return
        loadingMore = true
        const token = ytmContinuation
        sidecar.rpc("yt/homeContinuation", { token: token }, (r) => {
            loadingMore = false
            if (token !== view.ytmContinuation) return   // a chip or a refresh replaced the page
            if (r.ok && r.result) {
                view.sections = view.sections.concat(r.result.sections || [])
                view.ytmContinuation = r.result.continuation || ""
                Qt.callLater(view.ytmMaybeMore)
            } else view.ytmContinuation = ""
        })
    }
    // more while the page does not fill the view or the end is near
    function ytmMaybeMore() {
        if (!ytMusic || !ytmContinuation.length) return
        const f = ytmFlick
        if (f.contentHeight <= f.height + 200 || f.contentY + f.height >= f.contentHeight - 600) ytmMore()
    }
    // a song card's byline gains its album when the byline leaves it out
    function cardSub(it) {
        const d = it.description || view.kindLabel(it.kind)
        const a = it.kind === "song" ? SkeletonModel.albumPart(it) : ""
        return a && d.indexOf(it.album) < 0 ? d + a : d
    }
    function kindLabel(kind) {
        return ({ playlist: "Playlist", album: "Album", artist: "Artist", song: "Song", episode: "Episode" })[kind] || ""
    }
    // a playlist, an album (from its page) or an artist (as its radio) opens
    // in the playlist view; a song or an episode plays, as a YouTube track does
    function homeItemClick(it) {
        if (it.kind === "song" || it.kind === "episode") view.tileClick(view.homeSongTile(it))
        else view.openPlaylist(it.playlistId, it.title, view.homeAlbum(it))
    }
    // "Single • Artist": the label leads an album card's byline
    function homeAlbum(it) {
        return it.browseId ? { browseId: it.browseId, kind: (it.description || "").split(" • ")[0] } : null
    }
    function homeItemMenu(it, sx, sy) {
        const extra = view.feedbackActs(it.feedback, "ytmusic", view.homeKey(it))
        if (it.kind === "song") view.tileMenu(view.homeSongTile(it), sx, sy, extra)
        // an episode's menu ends on its podcast, as YouTube Music's does
        else if (it.kind === "episode") {
            if (view.trackMenu) view.trackMenu(view.tileTrack(view.homeSongTile(it)), sx, sy, (it.showId
                ? [{ label: "Go to podcast", rule: true, act: () => view.openPlaylist(it.showId, it.channel, null) }] : []).concat(extra))
        }
        // an artist card is its own channel; an album's or playlist's is its byline's
        else view.playlistMenu(it.playlistId, it.title, view.homeAlbum(it), sx, sy,
                               { channelId: it.channelId || "", artistIds: it.artistIds || [],
                                 artists: it.kind === "artist" ? [] : (it.artists || []),
                                 channel: it.kind === "artist" ? it.title : it.channel }, extra)
    }
    function homeKey(it) { return it.videoId || it.browseId || it.playlistId || it.channelId || "" }

    // ---------- Not interested / Don't recommend channel ----------
    // As YouTube does it: the item stays where it is, its place saying what YouTube
    // answered, with Undo. A YouTube row keeps it in the model; a YouTube Music
    // item, which is shelf data, in ytmNotices by homeKey.
    property var ytmNotices: ({})
    function feedbackActs(fb, service, key) {
        // YouTube hands guests these tokens too; they need an account
        if (!key || !view.signedIn) return []
        return FeedFeedback.menuActs(fb, (e) => view.sendFeedback(e, service, key))
    }
    function sendFeedback(e, service, key) {
        view.rpc("yt/feedback", { token: e.token, service: service }, (r) => {
            if (!r.ok) { view.feedbackFailed(r.error || "", false, () => view.sendFeedback(e, service, key)); return }
            view.setNotice(service, key, e.notice, e.undo)
        })
    }
    function undoFeedback(service, key, undo) {
        view.rpc("yt/feedback", { token: undo, service: service }, (r) => {
            if (!r.ok) { view.feedbackFailed(r.error || "", true, () => view.undoFeedback(service, key, undo)); return }
            view.setNotice(service, key, "", "")
        })
    }
    function setNotice(service, key, notice, undo) {
        if (service === "ytmusic") { ytmNotices = FeedFeedback.withNotice(ytmNotices, key, notice, undo); return }
        for (let i = 0; i < recModel.count; i++) {
            if (recModel.get(i).vid !== key) continue
            recModel.setProperty(i, "notice", notice)
            recModel.setProperty(i, "noticeUndo", undo || "")
        }
    }
    function homeSongTile(it) {
        return { vid: it.videoId, title: it.title, channel: it.channel, duration: it.duration || 0, thumbnail: it.thumbnail,
                 album: it.album || "", albumId: it.albumId || "", year: it.year || 0, artists: it.artists || [],
                 channelId: it.channelId || "", artistIds: it.artistIds || [] }
    }

    function loadChip(token) {
        loadingChip = true
        continuation = ""
        sidecar.rpc("yt/getRecommendedByChip", { token: token }, (r) => {
            if (r.ok && r.result) {
                handleBatch(r.result.tracks || [], r.result.continuation)
                if (r.result.chips && r.result.chips.length) view.applyChips(orderChips(r.result.chips))
            } else if (flow) {
                SkeletonModel.acceptBatch(recModel, flow, [], false)
                flow = null
            }
            loadingChip = false
            loadingMain = false
        })
    }

    function chipClick(chip) {
        if (ytMusic) {
            if (loadingMain || chip.placeholder === true) return
            activeChipToken = chip.token === activeChipToken ? "" : chip.token
            loadMusicHome(activeChipToken)
            return
        }
        if (loadingChip || chip.placeholder === true) return
        if (chip.isSelected && activeChipToken === "") return
        flow = SkeletonModel.beginLoad(recModel, placeholderCount())   // morph when the chip loads
        if (chip.isSelected) {   // "All": back to the plain feed
            activeChipToken = ""
            loadingChip = true
            continuation = ""
            sidecar.rpc("yt/getRecommended", { count: 30 }, (r) => {
                loadingChip = false
                if (r.ok && r.result) handleBatch(r.result.tracks || [], "")
                else if (flow) { SkeletonModel.acceptBatch(recModel, flow, [], false); flow = null }
            })
        } else {
            activeChipToken = chip.token
            loadChip(chip.token)
        }
    }

    // pagination tail: complete the grid's partial row + one full row
    // (small by design — batches always over-fill it, so no trims)
    function paginationTail() {
        return SkeletonModel.paginationTail(layout, width, recModel.count, GridUi.growth, recGrid.cols)
    }
    function loadMore() {
        if (flow) return   // the flow drives its own follow-up fetches
        if (loadingMain || loadingChip || loadingMore) return
        if (!continuation.length) return
        // staged: the partial row now, the full row on the next turn — see
        // SkeletonModel.beginAppend
        const tail = paginationTail()
        flow = SkeletonModel.beginAppend(recModel, tail, SkeletonModel.paginationChunk(tail))
        if (flow.rest > 0) tailStage.enabled = true
        fetchNextPage()
    }
    // The second stage lands on the next frameSwapped, so the first chunk is on
    // screen first. Not a timer (a guess at frame rate), and not idle: these fill
    // space being scrolled into.
    Connections {
        id: tailStage
        enabled: false
        // through the view, not on the Connections: the Window attached
        // property only resolves on an Item
        target: view.Window.window
        function onFrameSwapped() {
            tailStage.enabled = false
            if (!view.flow || view.flow.rest <= 0) return
            SkeletonModel.addBlanks(recModel, view.flow.rest)
            view.flow.rest = 0
        }
    }

    function maybeFillViewport() {
        if (loadingMain || loadingChip || loadingMore || flow) return
        const v = view.layout === "grid" ? recGrid : recList
        if (v.count === 0) return
        // short content OR parked at/near the end when a batch lands —
        // atYEnd doesn't re-FIRE if it never went false, so pagination
        // would stall for anyone sitting at the bottom
        if ((v.contentHeight > 0 && v.contentHeight <= v.height) || v.atYEnd) loadMore()
    }
    // a load that ends without a page after it (its batch over-filled the
    // skeletons) checks too, or a window grown during it is never filled
    onLoadingMoreChanged: if (!loadingMore) Qt.callLater(maybeFillViewport)
    onLoadingMainChanged: if (!loadingMain) Qt.callLater(maybeFillViewport)
    onLoadingChipChanged: if (!loadingChip) Qt.callLater(maybeFillViewport)

    function tileTrack(m) {
        const t = { id: m.vid, title: m.title, channel: m.channel,
                    duration: m.duration, thumbnail: m.thumbnail }
        // a YouTube Music song's album: adding it to the library tags it with these
        if (m.album) {
            t.album = m.album
            if (m.albumId) t.albumId = m.albumId
            if (m.year) t.year = m.year
            if (m.artists && m.artists.length) t.artists = m.artists
        }
        return SkeletonModel.withIds(t, m)

    }
    function tileClick(m) {
        if (m.vid.startsWith("RD")) view.openPlaylist(m.vid, m.title, null)
        else Player.playTrackData(view.tileTrack(m))
    }
    // extra: a YouTube Music song's feedback rows; a feed row brings its own
    function tileMenu(m, sx, sy, extra) {
        const fb = extra !== undefined ? extra : view.feedbackActs(m.feedback, "youtube", m.vid)
        if (!m.vid.startsWith("RD")) {
            if (view.trackMenu) view.trackMenu(view.tileTrack(m), sx, sy, fb)
            return
        }
        // a mix is not a track: it has no library, no metadata and nothing to
        // queue until it is opened, so it gets its own short menu
        if (!view.contextMenu) return
        view.contextMenu.open(sx, sy, [
            { label: "Open", act: () => view.openPlaylist(m.vid, m.title, null) },
            { label: "Play", act: () => Player.startRadioPlaylist(m.vid) },
            { label: "Copy link", act: () => WindowCtl.copyToClipboard(
                        "https://www.youtube.com/playlist?list=" + m.vid) },
        ].concat(fb))
    }

    // First load waits for BOTH the sidecar AND the settings: the saved
    // layout arrives with the settings, and seeding skeletons before it is
    // known renders them in the wrong layout. Deferred a tick so the
    // settings handlers (which set the layout) run first.
    function maybeFirstLoad() {
        if (loadedOnce) return
        if (store && store.saved && store.saved.key === storeKey) { restoreFeed(store.saved); return }
        if (sidecar.ready && Settings.loaded) { Qt.callLater(refresh); return }
        if (Settings.loaded) Qt.callLater(seedWarmup)
    }
    // Skeletons before the sidecar is up. refresh() returns at the top until
    // the sidecar is ready, which on a cold profile is ten seconds of PO-token
    // prewarm and yt-dlp download; without this the page is blank meanwhile.
    // beginLoad reseeds, so refresh() doing it again later is not a second set.
    function seedWarmup() {
        if (loadedOnce || !Settings.loaded) return
        if (width <= 0 || height <= 0) return
        if (recModel.count > 0 || sections.length > 0) return
        if (chipModel.count === 0) resetChipPlaceholders()
        if (ytMusic) sections = placeholderSections()
        else flow = SkeletonModel.beginLoad(recModel, placeholderCount())
    }
    onWidthChanged: { if (!loadedOnce) seedWarmup(); Qt.callLater(viewportChanged) }
    onHeightChanged: Qt.callLater(viewportChanged)
    onLayoutChanged: Qt.callLater(viewportChanged)
    Connections {
        target: sidecar
        function onReadyChanged() { view.maybeFirstLoad() }
    }
    Connections {
        target: Settings
        function onLoadedChanged() { view.maybeFirstLoad() }
    }
    onYtMusicChanged: if (loadedOnce) refresh()
    // An identity switch reloads the feed: chips and recommendations belong to the
    // session. Settings has one `changed` for every key, so the switch is detected
    // by value.
    readonly property string identity:
        Settings.cookieSource + "\u0000" + Settings.cookieProfile + "\u0000" + Settings.browser
    // Deferred a turn: SettingsStore::patch emits `changed` before sending
    // settings/set, so an inline refresh puts yt/getRecommended on the wire first and
    // gets the old identity's feed. After callLater, settings/set is queued first and
    // the sidecar answers in order.
    onIdentityChanged: if (loadedOnce) Qt.callLater(refresh)
    Component.onCompleted: maybeFirstLoad()

    // ---------- the feed kept across a rebuild ----------
    // A HomeFeedStore outside the page: what this page showed is left there when it is
    // destroyed and shown again by the next Home page, which then fetches nothing.
    property var store: null
    readonly property string storeKey: (ytMusic ? "ytmusic" : "youtube") + "\u0000" + identity
    function rowsOf(m) {
        const out = []
        for (let i = 0; i < m.count; i++) out.push(JSON.parse(JSON.stringify(m.get(i))))
        return out
    }
    function saveFeed() {
        if (!store) return
        // a first load or a chip still loading has nothing whole to keep
        if (!loadedOnce || loadingMain || loadingChip || (ytMusic && sectionsArePlaceholders())) { store.saved = null; return }
        const v = ytMusic ? ytmFlick : (layout === "grid" ? recGrid : recList)
        store.saved = {
            key: storeKey, layout: layout,
            // a page still arriving keeps its continuation and drops its placeholders
            rows: rowsOf(recModel).filter((r) => r.placeholder !== true),
            chips: rowsOf(chipModel), sections: sections,
            activeChipToken: activeChipToken, continuation: continuation, ytmContinuation: ytmContinuation,
            ytmNotices: ytmNotices, homeError: homeError, contentY: v.contentY,
        }
    }
    function restoreFeed(k) {
        loadedOnce = true
        homeError = k.homeError
        activeChipToken = k.activeChipToken
        continuation = k.continuation
        ytmContinuation = k.ytmContinuation
        ytmNotices = k.ytmNotices
        chipModel.clear()
        for (const c of k.chips) chipModel.append(c)
        recModel.clear()
        for (const r of k.rows) recModel.append(r)
        sections = k.sections
        restoreY = k.layout === layout ? k.contentY : 0
    }
    // the place it was left at, set once the view has laid the rows out
    property real restoreY: -1
    function placeRestored() {
        if (restoreY < 0) return
        const v = ytMusic ? ytmFlick : (layout === "grid" ? recGrid : recList)
        v.contentY = Math.min(restoreY, Math.max(0, v.contentHeight - v.height))
        restoreY = -1
    }
    Component.onDestruction: saveFeed()
    // ViewHost: the feed goes to the store, and the place comes back once the rows are laid out
    function snapshot() { saveFeed(); return ({}) }
    function settle() {
        if (restoreY < 0) return true
        // an empty feed has no place to come back to and never lays out a height
        if (contentCount === 0) { restoreY = -1; return true }
        const v = ytMusic ? ytmFlick : (layout === "grid" ? recGrid : recList)
        if (v.contentHeight <= 0) return false
        placeRestored()
        return true
    }

    // ---------- toolbar: refresh + chip bar + layout toggle ----------
    // The page header spans its insets, so a pick in the air around the row
    // finds the element that sets it.
    Item {
        id: toolbarBox
        objectName: "pageHeader"
        // its rules over the content's top cells, which share them
        z: view.ruled ? 1 : 0
        width: parent.width
        height: view.ruled ? view.titleH + toolbar.height
              : view.titleH + view.toolbarTop + toolbar.height + Theme.pageHeaderAir
    }
    // headerGrid: the title and the tool row are rows of the window's grid, their cells
    // butting the frame and sharing one rule with the tabs above and each other
    readonly property bool ruled: Theme.headerGrid
    // the tool row's air over the first thing it draws: faced chips' edge, else the refresh word's ink
    readonly property real toolbarAir: chipBar.visible && Theme.chips !== "underline" && Theme.chips !== "bracket"
        ? (toolbar.height - chipBar.height) / 2
        : Theme.wordAirAbove(toolbar.height, Theme.fontFamily, Theme.weightBase, Theme.fs(12, "label"))
    // under the title its air; first under the tabs, Theme.underTabsY
    readonly property real toolbarTop: titleH > 0 ? Theme.pageHeaderAir : Theme.underTabsY(toolbarAir)
    readonly property real rule: Theme.gridRule
    // `pageTitle`: the page's name over its tool row, built only while the theme asks
    // the title and the air round it, above the tool row's own air; in the grid, its rule over it
    readonly property real titleH: !homeTitle.item ? 0 : (ruled ? rule : 0)
        + (homeTitle.words.caps ? homeTitle.words.capH : Theme.pageHeaderAir + homeTitle.lineH + Theme.pageHeaderAir)
    Loader {
        id: homeTitle
        parent: toolbarBox
        active: Theme.pageTitle
        // one line of text keeps its font's height whatever its line height says: a `line`
        // below it trims the air above and below the words evenly
        readonly property TitleWords words: item as TitleWords
        readonly property real lineH: !words ? 0 : words.lineHeightMode === Text.FixedHeight ? Math.min(words.lineHeight, words.height) : words.height
        x: Theme.textAxis > 0 ? Theme.textAxis - (words ? words.inkLead : 0) : Theme.inset("pageHeader", "left") + (view.ruled ? view.rule : 0)
        y: !words ? 0 : words.caps ? (view.ruled ? view.rule : 0) - words.capTop
           : (view.ruled ? view.rule : 0) + Theme.pageHeaderAir - Math.round((words.height - lineH) / 2)
        sourceComponent: TitleWords {
            objectName: "homeTitle"
            readonly property string themeScope: "pageTitle"
            availW: view.width - 2 * Theme.inset("pageHeader", "left") - (view.ruled ? 2 * view.rule : 0)
            text: qsTr("Home")
        }
    }
    // `pageHeaderRule`: the title and the tool row each in a ruled box, one rule between them
    Loader {
        parent: toolbarBox
        anchors.fill: parent
        active: Theme.pageHeaderRule > 0 || view.ruled
        visible: active   // an empty one over the row would take its picks
        sourceComponent: Item {
            objectName: "pageHeaderRules"
            readonly property real w: view.ruled ? view.rule : Theme.pageHeaderRule
            readonly property color c: Theme.roleColour(Theme.scoped("border", toolbarBox))
            // in the grid each box runs under the frame at the sides: the frame is its rule there
            readonly property real out: view.ruled ? w : 0
            Rectangle {
                visible: view.titleH > 0
                x: -parent.out
                width: parent.width + 2 * parent.out; height: view.titleH + (view.ruled ? parent.w : 0)
                color: "transparent"; border.width: parent.w; border.color: parent.c
            }
            Rectangle {
                x: -parent.out
                y: view.titleH > 0 && !view.ruled ? view.titleH - parent.w : view.titleH
                width: parent.width + 2 * parent.out; height: parent.height - y
                color: "transparent"; border.width: parent.w; border.color: parent.c
            }
        }
    }
    Item {
        id: toolbar
        parent: toolbarBox
        // The chips follow the list's column. The heading block is measured from the
        // page's own edge, not plus the page inset (both name the same edge).
        readonly property int availW: Math.max(0, view.width - Theme.inset("pageHeader", "left")
                                                            - Theme.inset("pageHeader", "right"))
        readonly property int colW: view.layout === "grid" ? availW : GridUi.listW(availW)
        // in the grid: the row's cells, from its top rule to its bottom one
        readonly property real cellH: Theme.ctl(26) + 2 * view.rule
        y: view.ruled ? view.titleH : view.titleH + view.toolbarTop
        // on the text axis: the page's width, the refresh's first ink and the layout keys' last on it
        readonly property bool onAxis: !view.ruled && Theme.textAxis > 0
        x: view.ruled || onAxis ? 0 : Theme.inset("pageHeader", "left") + Math.round((availW - colW) / 2)
        width: view.ruled || onAxis ? view.width : colW
        // its tallest control; the chips' height held while they load, so the row never jumps
        height: view.ruled ? cellH : Math.max(refreshBtn.height, chipBar.height, layoutTgl.height)

        RefreshKey {
            id: refreshBtn
            themeScope: "home.refresh"
            name: ""
            anchors.verticalCenter: parent.verticalCenter
            x: view.ruled ? -view.rule : toolbar.onAxis ? Theme.textAxis - inkL : 0
            cellH: view.ruled ? toolbar.cellH : 0
            // over the chip row, which runs under the rule they share: a scrolled chip never covers it
            z: view.ruled ? 1 : 0
            onClicked: view.refresh()
        }

        Flickable {   // chip bar: horizontal drag-scroll with momentum
            id: chipBar
            objectName: "chipBar"
            anchors.left: refreshBtn.right
            anchors.leftMargin: view.ruled && Theme.chipSeparator === "none" ? -view.rule : Theme.gap(8)
            anchors.right: layoutTgl.left
            anchors.rightMargin: view.ruled && Theme.chipSeparator === "none" ? -view.rule : Theme.gap(8)
            anchors.verticalCenter: parent.verticalCenter
            height: view.ruled ? toolbar.cellH : 26
            visible: chipModel.count > 0
            contentWidth: chipRow.width
            flickableDirection: Flickable.HorizontalFlick
            clip: true

            readonly property bool fadeLeft: contentX > 2
            readonly property bool fadeRight: contentX < contentWidth - width - 2
            // Theme.overflowEdge: "cut" clips hard with a rule, the others mask the edge
            layer.enabled: (fadeLeft || fadeRight) && !Theme.overflowCut
            // OpacityMask, not MultiEffect: MultiEffect's mask is an alpha threshold (at
            // maskThresholdMin 0 nothing is cut), while OpacityMask multiplies by alpha.
            layer.effect: OpacityMask { maskSource: Theme.overflowDither ? chipDither : chipMask }
            SegmentTrack { strip: chipRow; style: Theme.chips; separator: Theme.chipSeparator
                           readonly property string themeScope: "home.chipTrack"
                           readonly property string themeLabel: "Chip track" }
            Row {
                id: chipRow
                readonly property string themeScope: "home.chips"
                readonly property string themeLabel: "Chips"
                spacing: Theme.chipStrip(Theme.gap(6))
                Repeater {
                    model: chipModel
                    SelectTab {
                        id: chipItem
                        required property int index
                        required property string text
                        required property string token
                        required property bool isSelected
                        required property bool placeholder
                        required property int phW
                        style: Theme.chips
                        label: text
                        active: !placeholder && (view.activeChipToken === ""
                            ? isSelected : token === view.activeChipToken)
                        hover: chMa.containsMouse; pressed: chMa.pressed
                        blank: placeholder
                        fontSize: 11
                        // the last runs to the bar's end in the grid, so a row shorter than the bar
                        // ends at the layout keys with no empty cell; a longer row scrolls
                        fillTo: view.ruled && index === chipModel.count - 1 ? chipBar.width - chipRow.x : -1
                        fillAll: true
                        width: (placeholder ? phW : implicitWidth) + fillStretch
                        Behavior on width { NumberAnimation { duration: 180; easing.type: Easing.OutCubic } }
                        height: chipBar.height
                        textOpacity: placeholder ? 0 : 1
                        Behavior on textOpacity { NumberAnimation { duration: 180 } }
                        Skeleton {
                            anchors.fill: parent; radius: chipItem.radius
                            opacity: chipItem.placeholder ? 1 : 0
                            visible: opacity > 0
                            Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 180 } }
                        }
                        MouseArea { id: chMa; anchors.fill: parent; hoverEnabled: true
                                    onClicked: view.chipClick({ text: chipItem.text, token: chipItem.token,
                                                                isSelected: chipItem.isSelected,
                                                                placeholder: chipItem.placeholder }) }
                    }
                }
            }
        }

        // The chips fade their own alpha; a translucent Theme.window over them would
        // tint, not hide. A plain Rectangle: MultiEffect makes the texture itself, and a
        // layer of its own left nothing to sample. Stops bind through the id because
        // `parent` inside a Gradient is the Gradient, which gave NaN.
        Rectangle {
            id: chipMask
            width: chipBar.width
            height: chipBar.height
            visible: false
            // A long linear ramp dims a wide band of chips instead of ending
            // them: short, and weighted so most of the alpha is gone in the
            // first few pixels.
            readonly property real edge: Math.min(0.09, 12 / Math.max(1, width))
            gradient: Gradient {
                orientation: Gradient.Horizontal
                GradientStop { position: 0.0
                               color: chipBar.fadeLeft ? "#00ffffff" : "#ffffffff" }
                GradientStop { position: chipMask.edge * 0.45
                               color: chipBar.fadeLeft ? "#a0ffffff" : "#ffffffff" }
                GradientStop { position: chipMask.edge; color: "#ffffffff" }
                GradientStop { position: 1 - chipMask.edge; color: "#ffffffff" }
                GradientStop { position: 1 - chipMask.edge * 0.45
                               color: chipBar.fadeRight ? "#a0ffffff" : "#ffffffff" }
                GradientStop { position: 1.0
                               color: chipBar.fadeRight ? "#00ffffff" : "#ffffffff" }
            }
        }

        // `overflowEdge` "dither": the same band as the fade, its alpha an ordered (Bayer 4x4)
        // pattern of whole pixels, so the chips break up into the ground with no soft alpha
        Canvas {
            id: chipDither
            width: chipBar.width
            height: chipBar.height
            visible: false
            readonly property bool on: Theme.overflowDither
            readonly property real band: Math.min(chipMask.edge * width, 12)
            onWidthChanged: if (on) requestPaint()
            onHeightChanged: if (on) requestPaint()
            onOnChanged: if (on) requestPaint()
            Connections { target: chipBar; function onFadeLeftChanged() { chipDither.requestPaint() }
                                           function onFadeRightChanged() { chipDither.requestPaint() } }
            onPaint: {
                const ctx = getContext("2d")
                ctx.reset()
                ctx.fillStyle = "#ffffff"
                const b = Math.max(1, Math.round(band)), w = Math.round(width), h = Math.round(height)
                ctx.fillRect(b, 0, Math.max(0, w - 2 * b), h)
                const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
                for (let x = 0; x < b; x++) {
                    // how much of the column stays, 0 at the very edge to 1 at the band's end
                    const keep = (x + 0.5) / b
                    for (let y = 0; y < h; y++) {
                        const t = (bayer[(y % 4) * 4 + (x % 4)] + 0.5) / 16
                        if (!chipBar.fadeLeft || keep > t) ctx.fillRect(x, y, 1, 1)
                        if (!chipBar.fadeRight || keep > t) ctx.fillRect(w - 1 - x, y, 1, 1)
                    }
                }
            }
        }
        // `overflowEdge` "cut": a hard edge, a 1 px rule where the chips are clipped
        // in the grid the refresh cell's rule is that cut
        Rectangle { visible: Theme.overflowCut && !view.ruled && chipBar.visible && chipBar.fadeLeft; x: chipBar.x; y: chipBar.y
                    width: 1; height: chipBar.height; color: Theme.border }
        Rectangle { visible: Theme.overflowCut && !view.ruled && chipBar.visible && chipBar.fadeRight; x: chipBar.x + chipBar.width - 1; y: chipBar.y
                    width: 1; height: chipBar.height; color: Theme.border }

        LayoutToggle {
            id: layoutTgl
            themeScope: "home.layout"
            anchors.right: parent.right
            anchors.rightMargin: view.ruled ? -view.rule : toolbar.onAxis ? Theme.textAxisEnd - inkR : 0
            anchors.verticalCenter: parent.verticalCenter
            cellH: view.ruled ? toolbar.cellH : 0
            z: view.ruled ? 1 : 0
            layout: view.layout
            onChanged_: (mode) => view.changeLayout(mode)
        }
    }

    // homeError is the backend's line; the words are errortext.js's
    readonly property var homeFail: view.homeError.length ? ErrorText.home(view.homeError) : null
    InlineError {
        objectName: "homeError"
        readonly property string themeScope: "home.error"
        readonly property string themeLabel: "Home error"
        anchors.centerIn: parent
        width: implicitWidth; height: implicitHeight
        centred: true
        message: view.homeFail ? view.homeFail.text : ""
        actions: !view.homeFail ? []
            : [{ id: "retry", label: "Try again" }].concat(view.homeFail.report ? [{ id: "report", label: "Report…" }] : [])
        onTriggered: (id) => {
            if (id === "retry") view.refresh()
            else Report.send(Settings, "home", view.ytMusic ? "music" : "youtube",
                             { message: view.homeFail.text, error: view.homeError })
        }
    }

    // ---------- YouTube: recommended list / compact ----------
    ListView {
        id: recList
        QQC.ScrollBar.vertical: recListBar
        anchors.top: toolbarBox.bottom
        anchors.bottom: parent.bottom
        anchors.bottomMargin: view.ruled ? 0 : GridUi.padBottom
        // held to a column and centred; the view carries the wheel handler
        // in the grid: from under the frame to the scrollbar's column
        width: view.ruled ? parent.width + view.rule : GridUi.listWidth(parent.width)
        x: view.ruled ? -view.rule : GridUi.listX(parent.width)
        visible: !view.ytMusic && view.layout !== "grid"
        // the layout's other view holds no delegates: it would build and keep a screenful unseen
        model: !view.ytMusic && view.layout !== "grid" ? recModel : null
        clip: true
        spacing: Theme.gap(2) - Theme.rowLead
        onAtYEndChanged: if (atYEnd && count > 0) view.loadMore()   // loadMore guards loading states
        // prefetch EARLY: spawn the skeleton tail while approaching the end
        // instead of only at the hard stop (atYEnd alone also stalled when
        // it never re-fired — loadMore guards make retriggers free)
        readonly property bool nearEnd:
            contentHeight > height && contentY + height >= contentHeight - height
        onNearEndChanged: if (nearEnd && count > 0) view.loadMore()
        onCountChanged: Qt.callLater(view.maybeFillViewport)
        onHeightChanged: Qt.callLater(view.maybeFillViewport)
        // Pooled, because a resize or scroll releases delegates and each rebuilt one
        // rebuilds its fill chain (15ms of polish a frame on a bevelled theme vs 1ms
        // pooled). Each delegate's onReused resets what the remove transition left.
        reuseItems: true
        cacheBuffer: 400
        remove: Transition { enabled: Theme.fades; NumberAnimation { property: "opacity"; to: 0; duration: 150 } }
        add: AddFade { enabled: view.loadedOnce }

        readonly property bool compact: view.layout === "compact"

        delegate: Surface {
            // A pooled delegate keeps what the remove transition left on it: that
            // transition fades opacity to 0, the item is pooled still at 0, and a
            // reused item is not an added one — so the add transition never runs
            // and the card comes back invisible, text and all.
            // Hidden while pooled: a culled delegate still reads visible, and its skeletons
            // would keep the shimmer clock running at 60 fps.
            ListView.onPooled: visible = false
            ListView.onReused: { visible = true; opacity = 1 }
            id: rrow
            required property int index
            required property var model
            width: Math.max(0, recList.width - Theme.mainScrollGutter)
            height: Theme.sp(recList.compact ? 26 : GridUi.rowH(width)) + Theme.rowLead
            readonly property string themeElement: "listRow"
            readonly property string themeScope: "row"
            radius: (Theme.radii.row < 0 ? height / 2 : Theme.radii.row)
            readonly property bool sel: view.isPlaying(model.vid)
            HoverMark { on: rma.containsMouse; line: recList.compact ? rPair.titleItem : rrowTitle }
            role: sel ? (rma.containsMouse ? "selectedHover" : "selected") : rma.containsMouse ? (rma.pressed ? "hoverPress" : "hover") : ""
            borderWidth: Theme.stateEdges ? 1 : 0
            borderRole: Theme.stateEdges ? Theme.stateEdgeOf(role, rrow) : ""
            borderKept: Theme.stateEdgeFill && Theme.stateFillOf(rrow).length > 0
            readonly property bool faced: Theme.rowFaced
            onFacedChanged: Attach.sync(rrow, faced, "RowFace.qml", "rowFace")
            Component.onCompleted: {
                Attach.sync(rrow, faced, "RowFace.qml", "rowFace")
                if (notice.length > 0) Attach.sync(rrow, true, "FeedNotice.qml", "feedNotice")
            }
            // FeedNotice's host
            readonly property string notice: model.notice || ""
            readonly property string noticeUndo: model.noticeUndo || ""
            onNoticeChanged: Attach.sync(rrow, notice.length > 0, "FeedNotice.qml", "feedNotice")
            function undoFeedback() { view.undoFeedback("youtube", model.vid, noticeUndo) }

            Row {
                visible: rrow.notice.length === 0
                anchors.fill: parent
                // The inset is the list row's padding; the compact row trims it,
                // never past the edge.
                anchors.topMargin: Theme.rowPad("top", recList.compact)
                anchors.bottomMargin: Theme.rowPad("bottom", recList.compact)
                anchors.leftMargin: Theme.inset("row", "left") + (recList.compact ? 2 : 0)
                // a right-aligned value needs more air than a filled block
                anchors.rightMargin: Theme.rowInset("right", recList.compact ? 8 : 0)
                spacing: recList.compact ? 8 : 10

                Skeleton {
                    picture: rrowImg
                    visible: !recList.compact
                    width: GridUi.rowThumbW(rrow.width)
                    height: Math.round(width * 9 / 16); radius: Theme.radii.small
                    anchors.verticalCenter: parent.verticalCenter
                    shimmer: rrow.model.placeholder === true
                    Image { id: rrowImg; anchors.fill: parent
                            // see MediaTile: not fetched while the page is hidden, and
                            // kept once it has been shown
                            property bool everShown: false
                            onVisibleChanged: if (visible) everShown = true
                            Component.onCompleted: if (visible) everShown = true
                            source: !(visible || everShown) ? "" : GridUi.art(rrow.model.thumbnail, visible, parent); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
                            fillMode: Image.PreserveAspectCrop; asynchronous: true
                            // Pinned, never the item's width: a live width re-decodes and
                            // blanks on every drag step. 180 is a quarter of a ~720px
                            // source, which libjpeg scales during decode.
                            sourceSize: GridUi.cellPictures ? GridUi.decodeSize(width, height, Screen.devicePixelRatio, GridUi.rowPx) : Qt.size(GridUi.rowPx, 0)
                            opacity: status === Image.Ready || GridUi.held(status, implicitWidth) ? 1 : 0; Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } } }
                }
                Column {
                    visible: !recList.compact
                    width: Math.max(0, parent.width - GridUi.rowThumbW(rrow.width)
                                 - 10 - recDur.width - 10)
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(2)
                    SkeletonText { id: rrowTitle; width: parent.width; text: rrow.model.title; ink: Theme.selInk("text", rrow.sel)
                                   hoverSource: rma
                                   loading: rrow.model.placeholder === true
                                   placeholderWidth: Theme.sp(180 + ((rrow.index * 53) % 260)); barHeight: 13
                                   step: Theme.typeOn ? "rowTitle@13" : ""; font { pixelSize: Theme.fs(13, "rowTitle"); weight: Theme.rowWeight(rrow.sel, Theme.weightMedium, "rowTitle@13"); family: Theme.fontFamily } }
                    SkeletonText { id: rrowMeta; width: parent.width
                                   onTextChanged: function() { Dl.pulse(rrow, rrowMeta.text) }
                                   Component.onCompleted: if (text.charAt(0) === "\u2060") Dl.pulse(rrow, text)
                                   text: Downloads.prefix(rrow.model.vid) + rrow.model.channel
                                         + SkeletonModel.albumPart(rrow.model)
                                         + (rrow.model.views ? " · " + rrow.model.views : "")
                                         + (rrow.model.age ? " · " + rrow.model.age : "")
                                   ink: Theme.selInk("textDim", rrow.sel)
                                   hoverSource: rma
                                   loading: rrow.model.placeholder === true
                                   placeholderWidth: Theme.sp(160 + ((rrow.index * 29) % 60)); barHeight: 11
                                   step: Theme.typeOn ? "rowMeta@11" : ""; font { pixelSize: Theme.fs(11, "rowMeta"); family: Theme.fontFamily } }
                }
                SkeletonValue {   // duration: morphs like the title/channel bars
                    id: recDur
                    visible: !recList.compact
                    anchors.verticalCenter: parent.verticalCenter
                    width: Math.max(Theme.sp(34), textW)
                    alignRight: true
                    text: rrow.model.placeholder === true ? "" : view.fmtDur(rrow.model.duration)
                    loading: rrow.model.placeholder === true
                    placeholderWidth: 30; barHeight: 11
                    color: Theme.inkColour(Theme.selInk("textSoft", rrow.sel))
                    font { pixelSize: Theme.fs(11); family: Theme.fontFamily; features: Theme.figures }
                }

                CompactPair {
                    id: rPair
                    visible: recList.compact
                    width: parent.width
                    onMetaChanged: function() { Dl.pulse(rrow, rPair.meta) }
                    Component.onCompleted: if (meta.charAt(0) === "\u2060") Dl.pulse(rrow, meta)
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: parent.spacing
                    title: rrow.model.title
                    meta: Downloads.prefix(rrow.model.vid) + rrow.model.channel
                          + SkeletonModel.albumPart(rrow.model)
                          + (rrow.model.duration > 0 ? " · " + view.fmtDur(rrow.model.duration) : "")
                    titleInk: Theme.selInk("text", rrow.sel)
                    metaInk: Theme.selInk("textDim", rrow.sel)
                    hoverSource: rma
                    loading: rrow.model.placeholder === true
                    seed: rrow.index
                }
            }

            MouseArea {
                id: rma
                anchors.fill: parent
                hoverEnabled: true
                acceptedButtons: Qt.LeftButton | Qt.RightButton
                onClicked: (m) => {
                    if (rrow.model.placeholder === true) return
                    const p = rma.mapToItem(null, m.x, m.y)
                    if (m.button === Qt.RightButton) view.tileMenu(rrow.model, p.x, p.y)
                    else view.tileClick(rrow.model)
                }
            }
        }
    }
    // in the grid: the scrollbar's column ruled off from the rows
    Rectangle {
        visible: view.ruled && (recList.visible || recGrid.visible || ytmFlick.visible)
        x: parent.width - Theme.mainScrollGutter - view.rule
        y: toolbarBox.y + toolbarBox.height - view.rule
        width: view.rule; height: Math.max(0, parent.height - y)
        color: Theme.roleColour(Theme.scoped("border", view))
    }
    MScrollBar { id: recListBar; scroller: recList; mainWindow: true
                 readonly property string themeScope: "home.listScrollbar"
                 readonly property string themeLabel: "Home scrollbar" }

    // ---------- YouTube: recommended grid ----------
    GridView {
        id: recGrid

        QQC.ScrollBar.vertical: recGridBar
        // When originY moves, hold the top only if the view is AT the top;
        // anywhere else contentY is left alone, so what is on screen does not
        // move. `atTop` comes from contentY because the wheel sets contentY
        // directly and never starts a movement.
        property bool atTop: true
        onContentYChanged: atTop = contentY <= originY + 1
        function toTop() {
            if (!visible || moving || dragging) return
            if (atTop || contentY < originY) contentY = originY
        }
        onVisibleChanged: toTop()
        onOriginYChanged: toTop()
        onContentHeightChanged: toTop()
        anchors.top: toolbarBox.bottom
        // in the grid the cards' top rules are the tool row's, their left the frame's
        anchors.topMargin: view.ruled ? -view.rule : 0
        anchors.bottom: parent.bottom
        anchors.bottomMargin: view.ruled ? 0 : GridUi.padBottom
        // left-pinned, not centred — see LibraryView's grid (centring shimmied
        // the whole grid by ±cols/2 px per resize step)
        anchors.left: parent.left
        anchors.leftMargin: view.ruled ? -view.rule : GridUi.padLeft
        // the last card's rule, its merge overhang, is the scrollbar column's
        readonly property int availW: view.ruled ? parent.width - Theme.mainScrollGutter
                                                : parent.width - GridUi.padX - Theme.mainScrollGutter
        readonly property int cols: GridUi.colsFor(availW, GridUi.growth)
        cellWidth: GridUi.cellWFor(availW, GridUi.growth)
        readonly property int slack: GridUi.slackOf(availW, cols, cellWidth)
        // the whole box, not cols * cellWidth: the slack is handed out per
        // column below, so an exact-fit width would only move the right edge
        width: availW + Theme.mainScrollGutter
        visible: !view.ytMusic && view.layout === "grid"
        model: !view.ytMusic && view.layout === "grid" ? recModel : null
        clip: true
        onAtYEndChanged: if (atYEnd && count > 0) view.loadMore()   // loadMore guards loading states
        // prefetch EARLY: spawn the skeleton tail while approaching the end
        // instead of only at the hard stop (atYEnd alone also stalled when
        // it never re-fired — loadMore guards make retriggers free)
        readonly property bool nearEnd:
            contentHeight > height && contentY + height >= contentHeight - height
        onNearEndChanged: if (nearEnd && count > 0) view.loadMore()
        onCountChanged: Qt.callLater(view.maybeFillViewport)
        onHeightChanged: { toTop(); Qt.callLater(view.maybeFillViewport) }
        reuseItems: true
        cacheBuffer: 400
        remove: Transition { enabled: Theme.fades; NumberAnimation { property: "opacity"; to: 0; duration: 150 } }
        add: AddFade { enabled: view.loadedOnce }

        // text block is a fixed 144px design transform-scaled with the tile
        // (see tscale in the delegate) — reserve its SCALED height
        cellHeight: GridUi.cellHFor(cellWidth)

        delegate: Item {
            // A pooled delegate keeps what the remove transition left on it: that
            // transition fades opacity to 0, the item is pooled still at 0, and a
            // reused item is not an added one — so the add transition never runs
            // and the card comes back invisible, text and all.
            // Hidden while pooled: a culled delegate still reads visible, and its skeletons
            // would keep the shimmer clock running at 60 fps.
            GridView.onReused: { rcell.pooled = false; visible = true; opacity = 1 }
            // A pooled item's bindings still fire, so tracking the cell size walked every
            // pooled tile per resize step (+17% drag cost once scrolled). Pooling drops the
            // binding; reuse restores it.
            GridView.onPooled: { rcell.pooled = true; visible = false }
            id: rcell
            property bool pooled: false
            required property int index
            required property var model
            // GUARDED like the two below, and for the same reason: it reads
            // the grid's slack, so an unguarded binding would walk the whole
            // pool on every step of a drag.
            property real slackX: 0
            Binding on slackX { when: !rcell.pooled
                                value: GridUi.slackX(rcell.index % recGrid.cols, recGrid.slack)
                                restoreMode: Binding.RestoreNone }
            Binding on width { when: !rcell.pooled; value: recGrid.cellWidth
                               restoreMode: Binding.RestoreNone }
            Binding on height { when: !rcell.pooled; value: recGrid.cellHeight
                                restoreMode: Binding.RestoreNone }

            // FeedNotice's host
            readonly property string notice: model.notice || ""
            readonly property string noticeUndo: model.noticeUndo || ""
            readonly property bool noticeCard: true
            readonly property bool noticeInset: true
            onNoticeChanged: Attach.sync(rcell, notice.length > 0, "FeedNotice.qml", "feedNotice")
            Component.onCompleted: if (notice.length > 0) Attach.sync(rcell, true, "FeedNotice.qml", "feedNotice")
            function undoFeedback() { view.undoFeedback("youtube", model.vid, noticeUndo) }

            MediaTile {
                videoId: rcell.model.vid || ""
                visible: rcell.notice.length === 0
                anchors.fill: parent
                anchors.leftMargin: Theme.cardPadL; anchors.rightMargin: Theme.cardPadR
                anchors.bottomMargin: Theme.cardPadB
                // The floor's leftover pixels, one per column in the gap (GridUi.slackX). A
                // Translate, not margins: margins relaid the tile every drag step (120 frames over
                // 33ms became 440); a transform only changes the node's matrix.
                transform: Translate { x: rcell.slackX }
                title_: rcell.model.title
                meta_: rcell.model.channel + SkeletonModel.albumPart(rcell.model)
                art: rcell.model.thumbnail || ""
                duration: rcell.model.duration || 0
                loading: rcell.model.placeholder === true
                selected: view.isPlaying(rcell.model.vid)
                tipTitle: true
                onClicked_: view.tileClick(rcell.model)
                onMenu: (sx, sy) => view.tileMenu(rcell.model, sx, sy)
            }
        }
    }
    MScrollBar { id: recGridBar; scroller: recGrid; mainWindow: true
                 readonly property string themeScope: "home.gridScrollbar"
                 readonly property string themeLabel: "Home grid scrollbar" }

    // ---------- YouTube Music: mix sections ----------
    Flickable {
        id: ytmFlick
        QQC.ScrollBar.vertical: ytmFlickBar
        anchors.top: toolbarBox.bottom
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        // in the grid, as the rec grid: the bands' top rule is the tool row's, their left the frame's
        anchors.topMargin: view.ruled ? -view.rule : 0
        anchors.bottomMargin: view.ruled ? 0 : GridUi.padBottom
        anchors.leftMargin: view.ruled ? -view.rule : GridUi.padLeft
        anchors.rightMargin: view.ruled ? 0 : GridUi.padRight
        visible: view.ytMusic
        contentHeight: ytmCol.implicitHeight + 20
        onContentYChanged: view.ytmMaybeMore()
        clip: true

        Column {
            id: ytmCol
            width: view.ruled ? view.ytAvailW + view.rule : parent.width - Theme.mainScrollGutter
            // in the grid the bands and the cards share their rules
            spacing: view.ruled ? -view.rule : Theme.gap(8)

            Repeater {
                model: view.sections
                Column {
                    id: secCol
                    required property var modelData
                    readonly property bool secPh: modelData.placeholder === true
                    // a shelf of songs (Quick picks) is a list, not cards
                    readonly property bool songShelf: !secPh && modelData.items.length > 0
                                                      && modelData.items.every((i) => i.kind === "song")
                    // podcast episodes are wide rows, as YouTube Music's Podcasts shelves are
                    readonly property bool episodeShelf: !secPh && modelData.items.length > 0
                                                         && modelData.items.every((i) => i.kind === "episode")
                    // in the grid every layout runs frame to frame, as Library's list
                    width: view.layout === "grid" || view.ruled ? ytmCol.width : GridUi.listW(ytmCol.width)
                    x: view.ruled ? 0 : Math.round((ytmCol.width - width) / 2)
                    spacing: view.ruled ? -view.rule : Theme.gap(6)

                    // in the grid: a band ruled above and below, as Library's sections, the
                    // strapline before the title
                    Item {
                        visible: view.ruled
                        width: parent.width
                        height: visible ? Math.max(26, Math.round(bandTitle.implicitHeight) + 12) : 0
                        Rectangle { width: parent.width; height: view.rule
                                    color: Theme.roleColour(Theme.scoped("border", view)) }
                        Rectangle { y: parent.height - view.rule; width: parent.width; height: view.rule
                                    color: Theme.roleColour(Theme.scoped("border", view)) }
                        Row {
                            anchors.verticalCenter: parent.verticalCenter
                            anchors.verticalCenterOffset: view.rule / 2
                            x: view.rule + Theme.inset("pageHeader", "left")
                            width: parent.width - x - Theme.inset("pageHeader", "right")
                            spacing: Theme.gap(6)
                            InkText { id: bandStrap; visible: !secCol.secPh && text !== ""
                                      anchors.baseline: bandTitle.baseline
                                      text: view.ruled ? secCol.modelData.strapline || "" : ""; ink: "textFaint"
                                      font { pixelSize: Theme.fs(11); weight: Theme.weightBold
                                             family: Theme.fontFamily; letterSpacing: 0.5; capitalization: Theme.labelCaps } }
                            // the shelf's title at its own size, as off the grid
                            SkeletonText { id: bandTitle
                                           width: Math.min(implicitWidth, parent.width - (bandStrap.visible ? bandStrap.width + parent.spacing : 0))
                                           text: secCol.secPh || !view.ruled ? "" : secCol.modelData.title
                                           ink: "text"; loading: secCol.secPh && view.ruled
                                           placeholderWidth: 180; barHeight: 15
                                           step: Theme.typeOn ? "shelfTitle@15" : ""
                                           font { pixelSize: Theme.fs(15, "shelfTitle"); weight: Theme.fw(Theme.weightBold, "shelfTitle@15")
                                                  family: Theme.fontFamily; capitalization: Theme.labelCaps } }
                        }
                    }
                    // the header's strapline sits over the title, as YouTube Music's does
                    Column {
                        visible: !view.ruled
                        width: parent.width
                        spacing: Theme.gap(1)
                        InkText { font.capitalization: Theme.contentCaps; objectName: "shelfStrapline"
                               visible: !secCol.secPh && text !== ""
                               width: parent.width; elide: Text.ElideRight
                               text: secCol.modelData.strapline || ""; ink: "textFaint"
                               font { pixelSize: Theme.fs(10); family: Theme.fontFamily } }
                        SkeletonText { width: parent.width; text: secCol.secPh ? "" : secCol.modelData.title
                                       ink: "text"
                                       loading: secCol.secPh
                                       placeholderWidth: 180; barHeight: 15
                                       step: Theme.typeOn ? "shelfTitle@15" : ""
                                       font { pixelSize: Theme.fs(15, "shelfTitle"); weight: Theme.fw(Theme.weightBold, "shelfTitle@15"); family: Theme.fontFamily } }
                    }

                    // Songs are rows in every layout, several abreast on the grid
                    // as YouTube Music lays Quick picks; in list and compact every
                    // shelf is rows, as the YouTube feed's are
                    Grid {
                        id: songGrid
                        readonly property bool asRows: secCol.songShelf || secCol.episodeShelf || view.layout !== "grid"
                        readonly property bool compact: view.layout === "compact"
                        visible: asRows
                        width: parent.width
                        columns: view.layout === "grid" ? Math.max(1, Math.floor(width / Theme.ctl(secCol.episodeShelf ? 440 : 300))) : 1
                        columnSpacing: Theme.gap(8)
                        rowSpacing: Theme.gap(2)
                        Repeater {
                            model: songGrid.asRows ? secCol.modelData.items : []
                            Surface {
                                id: sRow
                                required property var modelData
                                required property int index
                                readonly property bool ph: modelData.placeholder === true
                                readonly property bool song: modelData.kind === "song"
                                readonly property bool episode: modelData.kind === "episode"
                                width: (songGrid.width - (songGrid.columns - 1) * songGrid.columnSpacing) / songGrid.columns
                                height: songGrid.compact ? Theme.sp(26)
                                      : song ? Theme.ctl(48) : episode ? Theme.ctl(84) : Theme.sp(GridUi.rowH(width))
                                readonly property string themeElement: "listRow"
                                readonly property string themeScope: "row"
                                radius: (Theme.radii.row < 0 ? height / 2 : Theme.radii.row)
                                readonly property bool sel: (song || episode) && view.isPlaying(modelData.videoId)
                                HoverMark { on: sMa.containsMouse && !ph }
                                role: sel ? (sMa.containsMouse ? "selectedHover" : "selected") : !ph && sMa.containsMouse ? (sMa.pressed ? "hoverPress" : "hover") : ""
                                borderWidth: Theme.stateEdges ? 1 : 0
                                borderRole: Theme.stateEdges ? Theme.stateEdgeOf(role, sRow) : ""
                                borderKept: Theme.stateEdgeFill && Theme.stateFillOf(sRow).length > 0
                                readonly property bool faced: Theme.rowFaced
                                onFacedChanged: Attach.sync(sRow, faced, "RowFace.qml", "rowFace")
                                Component.onCompleted: {
                                    Attach.sync(sRow, faced, "RowFace.qml", "rowFace")
                                    if (notice.length > 0) Attach.sync(sRow, true, "FeedNotice.qml", "feedNotice")
                                }
                                // FeedNotice's host
                                readonly property var noticed: ph ? null : (view.ytmNotices[view.homeKey(modelData)] || null)
                                readonly property string notice: noticed ? noticed.notice : ""
                                readonly property string noticeUndo: noticed ? noticed.undo : ""
                                onNoticeChanged: Attach.sync(sRow, notice.length > 0, "FeedNotice.qml", "feedNotice")
                                function undoFeedback() { view.undoFeedback("ytmusic", view.homeKey(modelData), noticeUndo) }
                                readonly property string sub: song ? modelData.channel + SkeletonModel.albumPart(modelData)
                                                              : episode ? modelData.channel
                                                              : (modelData.description || view.kindLabel(modelData.kind))
                                Skeleton {
                                    id: sArt
                                    visible: !songGrid.compact && sRow.notice.length === 0
                                    x: Theme.gap(4)
                                    anchors.verticalCenter: parent.verticalCenter
                                    height: sRow.song || sRow.episode ? parent.height - Theme.gap(8) : Math.round(width * 9 / 16)
                                    width: sRow.song ? height : sRow.episode ? Math.round(height * 16 / 9) : GridUi.rowThumbW(sRow.width)
                                    radius: Theme.radii.small
                                    shimmer: sRow.ph
                                    Image { anchors.fill: parent
                                            source: sRow.ph ? "" : GridUi.art(sRow.modelData.thumbnail, visible, parent); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
                                            fillMode: Image.PreserveAspectCrop; asynchronous: true
                                            sourceSize: GridUi.cellPictures ? GridUi.decodeSize(width, height, Screen.devicePixelRatio, sRow.song ? 96 : GridUi.rowPx) : Qt.size(sRow.song ? 96 : GridUi.rowPx, 0)
                                            opacity: status === Image.Ready || GridUi.held(status, implicitWidth) ? 1 : 0; Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } } }
                                    // an episode's played part, along the picture's foot
                                    Rectangle { objectName: "episodeProgress"; visible: sRow.episode && (sRow.modelData.progress || 0) > 0
                                                anchors.left: parent.left; anchors.bottom: parent.bottom
                                                height: 3; color: Theme.accent
                                                width: parent.width * Math.min(100, sRow.modelData.progress || 0) / 100 }
                                }
                                Column {
                                    visible: !songGrid.compact && sRow.notice.length === 0
                                    anchors.left: sArt.right; anchors.leftMargin: Theme.gap(8)
                                    anchors.right: parent.right; anchors.rightMargin: Theme.gap(6)
                                    anchors.verticalCenter: parent.verticalCenter
                                    spacing: 1
                                    SkeletonText { width: parent.width
                                                   text: sRow.ph ? "" : sRow.modelData.title; ink: Theme.selInk("text", sRow.sel)
                                                   hoverSource: sMa; loading: sRow.ph
                                                   placeholderWidth: Theme.sp(160 + ((sRow.index * 53) % 200)); barHeight: 12
                                                   step: Theme.typeOn ? "rowTitle@12" : ""; font { pixelSize: Theme.fs(12, "rowTitle"); weight: Theme.rowWeight(sRow.sel, Theme.weightMedium, "rowTitle@12"); family: Theme.fontFamily } }
                                    SkeletonText { width: parent.width
                                                   text: sRow.ph ? "" : sRow.sub; ink: Theme.selInk("textDim", sRow.sel)
                                                   hoverSource: sMa; loading: sRow.ph
                                                   placeholderWidth: Theme.sp(90 + ((sRow.index * 29) % 60)); barHeight: 10
                                                   step: Theme.typeOn ? "rowMeta@11" : ""; font { pixelSize: Theme.fs(11, "rowMeta"); family: Theme.fontFamily } }
                                    // an episode's date and length, then its description
                                    Repeater {
                                        model: sRow.episode ? [sRow.modelData.description || "", sRow.modelData.snippet || ""] : []
                                        InkText { font.capitalization: Theme.contentCaps; required property string modelData
                                                  width: parent.width; text: modelData; ink: "textFaint"
                                                  elide: Text.ElideRight; maximumLineCount: 1
                                                  font { pixelSize: Theme.fs(10); family: Theme.fontFamily } }
                                    }
                                }
                                Row {
                                    visible: songGrid.compact && sRow.notice.length === 0
                                    anchors.fill: parent
                                    // ruled, the cell the eye sees runs from the gap above to the row's
                                    // bottom rule: the line sits in its middle
                                    anchors.topMargin: Theme.rowLead > 0 && !Theme.rowFaceSet ? -songGrid.rowSpacing : 0
                                    anchors.bottomMargin: Theme.rowLead > 0 && Theme.rowEdge === "bottom" ? Theme.rowEdgeWidth : 0
                                    anchors.leftMargin: Theme.inset("row", "left") + 2
                                    anchors.rightMargin: Theme.rowInset("right", 8)
                                    spacing: 8
                                    SkeletonText {
                                        id: sTitle
                                        anchors.verticalCenter: parent.verticalCenter
                                        width: Math.max(0, Math.min(implicitWidth,
                                               Math.max(80, parent.width - parent.spacing - sMeta.implicitWidth)))
                                        text: sRow.ph ? "" : sRow.modelData.title; ink: Theme.selInk("text", sRow.sel)
                                        hoverSource: sMa; loading: sRow.ph
                                        placeholderWidth: Theme.sp(170 + ((sRow.index * 37) % 200)); barHeight: 13
                                        step: Theme.typeOn ? "rowTitle@13" : ""; font { pixelSize: Theme.fs(13, "rowTitle"); weight: Theme.rowWeight(sRow.sel, Theme.weightMedium, "rowTitle@13"); family: Theme.fontFamily } }
                                    SkeletonText {
                                        id: sMeta
                                        anchors.verticalCenter: parent.verticalCenter
                                        width: Math.max(0, parent.width - parent.spacing - sTitle.width)
                                        text: sRow.ph ? "" : sRow.sub; ink: Theme.selInk("textDim", sRow.sel)
                                        hoverSource: sMa; loading: sRow.ph
                                        placeholderWidth: Theme.sp(70 + ((sRow.index * 29) % 60)); barHeight: 11
                                        step: Theme.typeOn ? "rowMeta@11" : ""; font { pixelSize: Theme.fs(11, "rowMeta"); family: Theme.fontFamily } }
                                }
                                MouseArea {
                                    id: sMa; anchors.fill: parent; hoverEnabled: true
                                    acceptedButtons: Qt.LeftButton | Qt.RightButton
                                    onClicked: (m) => {
                                        if (sRow.ph) return
                                        if (m.button !== Qt.RightButton) { view.homeItemClick(sRow.modelData); return }
                                        const p = sMa.mapToItem(null, m.x, m.y)
                                        view.homeItemMenu(sRow.modelData, p.x, p.y)
                                    }
                                }
                            }
                        }
                    }
                    Flow {
                        visible: !songGrid.asRows
                        width: parent.width
                        spacing: Theme.cardSpace(Theme.gap(8))
                        Repeater {
                            model: songGrid.asRows ? [] : secCol.modelData.items
                            Surface {
                                id: pCard
                                required property var modelData
                                readonly property bool ph: modelData.placeholder === true
                                readonly property string themeElement: "card"
                                readonly property string themeScope: "card"
                                // in the grid: the columns fill to the scrollbar's rule, sharing theirs, as Library's cards
                                width: view.ruled && view.layout === "grid" ? view.ytAvailW / view.ytCols + view.rule
                                     : view.ytCellW - (Theme.cardGap < 0 ? 8 : Math.max(0, Theme.cardSpace(0)))
                                height: GridUi.cellHFor(width + 8)
                                radius: (Theme.radii.card < 0 ? height / 2 : Theme.radii.card)
                                readonly property bool sel: modelData.kind === "song" && view.isPlaying(modelData.videoId)
                                role: sel ? "cardSelected" : !ph && pMa.containsMouse ? "cardHover" : "card"
                                clip: true
                                // as MediaTile: the edge and the picture's frame, built only where the theme sets them
                                readonly property string edge: (frames & 3) === 0 ? ""
                                    : Theme.edgeKey(role, pCard) || Theme.edgeKey("card", pCard)
                                readonly property var faces: Theme.shelfCardFaces
                                // a plain colour a bare ring, a fill in any state the full Surface (Attach.frames)
                                readonly property int frames: Theme.partsOn ? Theme.edgeKind(Theme.shelfCardFaces, pCard)
                                                              + 4 * Theme.edgeKind(Theme.cardArtFaces, pCard) : 0
                                property int framesBuilt: 0
                                onFramesChanged: framesBuilt = Attach.frames(pCard, framesBuilt, frames)
                                readonly property Item artBox: pThumb
                                Component.onCompleted: {
                                    if (frames) framesBuilt = Attach.frames(pCard, framesBuilt, frames)
                                    if (notice.length > 0) Attach.sync(pCard, true, "FeedNotice.qml", "feedNotice")
                                }
                                // FeedNotice's host
                                readonly property var noticed: ph ? null : (view.ytmNotices[view.homeKey(modelData)] || null)
                                readonly property string notice: noticed ? noticed.notice : ""
                                readonly property string noticeUndo: noticed ? noticed.undo : ""
                                readonly property bool noticeCard: true
                                onNoticeChanged: Attach.sync(pCard, notice.length > 0, "FeedNotice.qml", "feedNotice")
                                function undoFeedback() { view.undoFeedback("ytmusic", view.homeKey(modelData), noticeUndo) }
                                readonly property real unit: width / 160
                                function ins(name, side) { return (Theme.ts, Theme.cardInset(name, side) * unit) }
                                readonly property real artIn: ins("cardArt", "left")
                                Skeleton {
                                    picture: pThumbImg
                                    id: pThumb
                                    visible: pCard.notice.length === 0
                                    x: pCard.ins("cardArt", "left")
                                    y: pCard.ins("cardArt", "top")
                                    width: parent.width - x - pCard.ins("cardArt", "right")
                                    height: GridUi.dev(width * 9 / 16)
                                    radius: Theme.cardArtCorners === "square" ? 0 : Theme.cardArtCorners === "round" ? pCard.radius
                                          : pCard.artIn > 0 ? Theme.radii.small : pCard.radius
                                    bottomRadius: pCard.artIn > 0 ? radius : 0
                                    shimmer: pCard.ph
                                    Image { id: pThumbImg; anchors.fill: parent
                                            // see MediaTile: not fetched while the page is hidden, and
                                            // kept once it has been shown
                                            property bool everShown: false
                                            onVisibleChanged: if (visible) everShown = true
                                            Component.onCompleted: if (visible) everShown = true
                                            source: !(visible || everShown) ? "" : GridUi.art(pCard.modelData.thumbnail, visible, parent); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
                                            fillMode: Image.PreserveAspectCrop; asynchronous: true
                                            sourceSize: GridUi.cellPictures ? GridUi.decodeSize(width, height, Screen.devicePixelRatio, GridUi.rowPx) : Qt.size(GridUi.rowPx, 0)
                                            opacity: status === Image.Ready || GridUi.held(status, implicitWidth) ? 1 : 0; Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } } }
                                }
                                // same fixed-design scaled text block as the rec grid
                                Item {
                                    visible: pCard.notice.length === 0
                                    readonly property real tscale: parent.width / 160
                                    x: pCard.ins("cardText", "left")
                                    anchors.top: pThumb.bottom
                                    anchors.topMargin: pCard.ins("cardText", "top")
                                    width: (pCard.width - x - pCard.ins("cardText", "right")) / tscale
                                    height: Math.max(20, (pCard.height - pThumb.y - pThumb.height - anchors.topMargin - pCard.ins("cardText", "bottom")) / tscale)
                                    scale: tscale
                                    transformOrigin: Item.TopLeft
                                    Column {
                                        anchors.verticalCenter: parent.verticalCenter
                                        anchors.verticalCenterOffset: 3
                                        width: parent.width
                                        spacing: 1
                                        SkeletonText { width: parent.width
                                                       text: pCard.ph ? "" : pCard.modelData.title
                                                       ink: Theme.selInk("text", pCard.sel)
                                                       loading: pCard.ph
                                                       tip: true; hoverSource: pMa; maxLines: 2; lineHeight: 0.95
                                                       morph: false; placeholderWidth: 108; barHeight: 9; barOffset: -1
                                                       step: Theme.typeOn ? "cardTitle@10" : ""; font { pixelSize: Theme.fs(10, "cardTitle"); weight: Theme.fw(Theme.weightMedium, "cardTitle@10"); family: Theme.fontFamily } }
                                        SkeletonText { width: parent.width
                                                       text: pCard.ph ? "" : view.cardSub(pCard.modelData)
                                                       ink: Theme.selInk("textDim", pCard.sel)
                                                       loading: pCard.ph
                                                       morph: false; placeholderWidth: 72; barHeight: 8
                                                       step: Theme.typeOn ? "cardMeta@9" : ""; font { pixelSize: Theme.fs(9, "cardMeta"); family: Theme.fontFamily } }
                                    }
                                }
                                MouseArea {
                                    id: pMa; anchors.fill: parent; hoverEnabled: true
                                    acceptedButtons: Qt.LeftButton | Qt.RightButton
                                    onClicked: (m) => {
                                        if (pCard.ph) return
                                        if (m.button !== Qt.RightButton) { view.homeItemClick(pCard.modelData); return }
                                        const p = pMa.mapToItem(null, m.x, m.y)
                                        view.homeItemMenu(pCard.modelData, p.x, p.y)
                                    }
                                }
                            }
                        }
                    }
                }
            }

        }
    }
    MScrollBar { id: ytmFlickBar; scroller: ytmFlick; mainWindow: true
                 readonly property string themeScope: "home.shelfScrollbar"
                 readonly property string themeLabel: "Home shelves scrollbar" }

    EmptyNote {
        id: homeEmpty
        readonly property string themeScope: "home.empty"
        readonly property string themeLabel: "Empty home"
        area: centred ? view : view.ytMusic ? ytmFlick : view.layout === "grid" ? recGrid : recList
        spacing: Theme.gap(14)
        visible: view.emptyNow !== null
        text: view.emptyNow ? view.emptyNow.line : ""
        ink: "textDim"
        size: 15
        Row {
            anchors.horizontalCenter: homeEmpty.centred ? parent.horizontalCenter : undefined
            spacing: Theme.gap(8)
            visible: !!(view.emptyNow && view.emptyNow.actions)
            PushButton {
                readonly property string themeScope: "home.historySettings"
                label: "Open history settings"
                accent: true
                onClicked: Qt.openUrlExternally("https://myaccount.google.com/activitycontrols")
            }
            PushButton {
                readonly property string themeScope: "home.guestProfile"
                label: "Use a guest profile"
                onClicked: Settings.cookieSource = "guest"
            }
        }
    }

    // ONE handler, on the view rather than inside a list: a handler that
    // fills a column-width list only takes the wheel while the pointer is
    // over the rows, and the margin beside them is most of a wide window.
    WheelScroll { parent: view; target: view.ytMusic ? ytmFlick : (view.layout === "grid" ? recGrid : recList) }

}
