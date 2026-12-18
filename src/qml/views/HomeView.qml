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
import "../components/names.js" as Names
import "../components/unifiedhome.js" as UH
import "../components/sourcemenu.js" as SM

HostedView {
    id: view
    readonly property string themeScope: "home"
    property var contextMenu: null
    property var trackMenu: null
    property string layout: "list"
    signal changeLayout(string mode)
    signal openPlaylist(string playlistId, string title, var album)
    signal playlistMenu(string playlistId, string title, var album, real sceneX, real sceneY, var creator, var extra)
    signal feedbackFailed(string error, bool undo, var retry)
    property var rpc: (m, p, cb) => sidecar.rpc(m, p, cb)

    property var presses: Names.shownPresses()
    function applyShown(changes) { Names.takeShown(presses, changes, showNow) }
    function rowPress(id, down) { Names.rowPress(presses, id, down, showNow) }
    signal shelfShown(int section, var places)
    function showNow(changes) {
        Names.showIn(recModel, changes, "vid")
        for (let s = 0; s < sections.length; s++) {
            const places = Names.showInItems(sections[s].items || [], changes, "videoId")
            if (places.length) view.shelfShown(s, places)
        }
    }

    readonly property string homeMode: (typeof Settings !== "undefined" && Settings.home) || "youtube"
    readonly property bool shelfPage: homeMode !== "youtube"
    readonly property bool unifiedPage: homeMode === "unified"
    readonly property bool ytMusic: !shelfPage && Settings.homeSource !== "youtube"

    readonly property int ytAvailW: (ruled ? width : width - GridUi.padX) - Theme.mainScrollGutter
    readonly property int ytCols: GridUi.colsFor(ytAvailW, GridUi.growth)
    readonly property real ytCellW: GridUi.cellWFor(ytAvailW, GridUi.growth)

    ListModel { id: chipModel }
    readonly property var chipPhW: [42, 60, 56, 50, 72, 48, 64, 78, 58, 96, 84]
    function resetChipPlaceholders() {
        chipModel.clear()
        topUpChipPlaceholders()
    }
    function topUpChipPlaceholders() {
        let used = 0
        for (let i = 0; i < chipModel.count; i++) {
            if (chipModel.get(i).placeholder !== true) return
            used += chipModel.get(i).phW + chipBar.row.spacing
        }
        const want = Math.max(chipBar.width, 1)
        while (used < want || chipModel.count < chipPhW.length) {
            const w = chipPhW[chipModel.count % chipPhW.length]
            chipModel.append({ text: "", token: "", isSelected: false, placeholder: true, phW: w })
            used += w + chipBar.row.spacing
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
    property string partError: ""
    property var partRetry: null
    property int loadGen: 0
    onPartErrorChanged: if (partError.length && typeof WindowCtl !== "undefined") WindowCtl.logLine("[home] part failed: " + partError)
    readonly property bool homeShown: loadedOnce && !loadingMain && !loadingChip && homeError === ""
                                      && (recModel.count > 0 || sections.length > 0)
    function homeLog(line) {
        if (typeof WindowCtl !== "undefined") WindowCtl.logLine("[home] " + line)
        if (typeof MELO_SMOKE_HOME !== "undefined" && MELO_SMOKE_HOME) Qt.callLater(Qt.quit)
    }
    onHomeShownChanged: if (homeShown) homeLog("loaded: " + (sections.length ? sections.length + " shelves" : recModel.count + " cards"))
    onHomeErrorChanged: if (homeError.length) homeLog("failed: " + homeError)
    onEmptyLineChanged: if (emptyLine) homeLog("empty: " + emptyLine)
    property bool signedIn: Likes.signedIn
    function refreshAuth() { AccountStore.askActive(false) }

    ListModel { id: recModel }

    property string playingId: typeof PlayerState !== "undefined" && PlayerState.hasTrack
                               ? PlayerState.currentTrack.id : ""
    function isPlaying(vid) { return view.playingId !== "" && vid === view.playingId }

    readonly property int contentCount: shelfPage ? slotModel.count : ytMusic ? sections.length : recModel.count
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
        partError = ""
        const token = continuation, gen = loadGen
        sidecar.rpc("yt/recommendedContinuation", { token: token }, (r) => {
            loadingMore = false
            if (gen !== view.loadGen) return
            if (r.ok && r.result) handleBatch(r.result.tracks || [], r.result.continuation)
            else {
                continuation = ""
                if (flow) { SkeletonModel.acceptBatch(recModel, flow, [], false); flow = null }
                view.partFailed(r.error, () => { view.continuation = token; view.loadMore() })
            }
        })
    }

    function placeholderCount() {
        return SkeletonModel.fillCount(layout, width, height, GridUi.growth,
                                     recGrid.cols, recGrid.cellHeight)
    }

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

    function viewportChanged() {
        if (!loadedOnce || shelfPage) return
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
    function topUpSkeletons() {
        if (!flow) return
        if (!loadingMain && !loadingChip) return
        const want = placeholderCount()
        if (want > recModel.count) SkeletonModel.addBlanks(recModel, want - recModel.count)
    }

    function refresh() {
        if (!sidecar.ready) return
        if (shelfPage) { shelfLoad(); return }
        const before = shownFeed()
        const gen = ++loadGen
        partError = ""
        loadedOnce = true
        loadingMain = true
        refreshAuth()
        homeError = ""; activeChipToken = ""; continuation = ""
        resetChipPlaceholders()
        sections = []
        flow = SkeletonModel.beginLoad(recModel, placeholderCount())
        if (ytMusic) {
            loadMusicHome("", before)
        } else {
            sidecar.rpc("yt/getRecommended", { count: 30 }, (r) => {
                if (gen !== view.loadGen) return
                if (view.shelfPage) { loadingMain = false; return }
                if (!r.ok || !r.result) {
                    loadingMain = false
                    if (view.loadFailed(before, r.error, view.refresh)) return
                    homeError = r.error || "Failed to load recommendations"
                    if (flow) { SkeletonModel.acceptBatch(recModel, flow, [], false); flow = null }
                    else recModel.clear()
                    return
                }
                const ordered = orderChips(r.result.chips || [])
                view.applyChips(ordered)
                const music = ordered.find((c) => c.text.toLowerCase() === "music")
                if (music && music.token) {
                    view.activeChipToken = music.token
                    loadChip(music.token, r.result.tracks || [], gen, before)
                } else {
                    handleBatch(r.result.tracks || [], "")
                    loadingMain = false
                }
            })
        }
    }

    property var pluginSources: []
    readonly property var shelfStore: ({ answers: {}, slots: {}, melo: null, gen: 0, asking: {} })
    ListModel { id: slotModel }
    function shelfSources() {
        const mode = (typeof Settings !== "undefined" && Settings.home) || "youtube"
        if (mode !== "unified") return [mode]
        const ch = SM.listChoices("home", pluginSources, true, Settings.homeSource)
        return SM.listOn(Settings.sourcesFor("home"), ch)
    }
    function sourceName(id) {
        if (id === "melo") return ""
        if (id === "youtube") return Settings.homeSource === "ytmusic" ? "YouTube Music" : "YouTube"
        const s = (pluginSources || []).find((x) => x.id === id)
        return s ? String(s.name || id) : id
    }
    function slotOf(key) { return shelfStore.slots[key] || null }
    readonly property var skeletonShelf: UH.skeleton(layout === "grid" ? Math.max(1, ytCols) : 4)
    function replan() {
        const st = shelfStore
        const unified = Settings.home === "unified"
        const slots = UH.plan(shelfSources(), st.answers, unified ? Settings.homeLayout : "grouped", unified ? st.melo : null)
        const old = st.slots, next = {}
        for (const sl of slots) next[sl.key] = sl
        st.slots = next
        UH.apply(slotModel, slots, (k) => !old[k] || old[k].kind !== next[k].kind || old[k].shelf !== next[k].shelf
                                            || old[k].error !== next[k].error)
    }
    function shelfAsk(src, continuation) {
        const st = shelfStore, gen = st.gen
        if (!continuation) delete st.answers[src]
        st.asking[src] = true
        if (!continuation) replan()
        view.rpc("home/source", continuation ? { source: src, continuation: continuation } : { source: src }, (r) => {
            if (gen !== st.gen) return
            delete st.asking[src]
            if (!r.ok || !r.result) {
                if (!continuation) st.answers[src] = { error: String(r.error || "No answer.") }
                else st.answers[src].continuation = ""
            } else {
                const was = continuation && st.answers[src] && st.answers[src].shelves ? st.answers[src].shelves : []
                st.answers[src] = { shelves: was.concat(r.result.shelves || []), continuation: r.result.continuation || "" }
            }
            replan()
            Qt.callLater(view.shelfMaybeMore)
        })
    }
    function shelfLoad() {
        loadedOnce = true
        const st = shelfStore
        st.gen++
        st.answers = {}; st.asking = {}; st.melo = null
        applyChips([])
        homeError = ""
        if (Settings.home === "unified") {
            const gen = st.gen
            view.rpc("home/melo", {}, (r) => {
                if (gen !== st.gen) return
                const all = r.ok && r.result ? r.result.shelves || [] : []
                st.melo = { lead: all.filter((x) => x.place === "lead"), tail: all.filter((x) => x.place === "tail") }
                replan()
            })
        }
        for (const src of shelfSources()) shelfAsk(src)
        replan()
    }
    function relayShelves() {
        if (!shelfPage) return
        for (const src of shelfSources())
            if (!(src in shelfStore.answers) && !shelfStore.asking[src]) shelfAsk(src)
        replan()
    }
    function shelfMaybeMore() {
        if (!shelfPage) return
        const f = unifiedList
        if (f.contentHeight > f.height + 200 && f.contentY + f.height < f.contentHeight - 600) return
        const st = shelfStore
        for (const src of shelfSources()) {
            const a = st.answers[src]
            if (a && a.continuation && !st.asking[src]) { shelfAsk(src, a.continuation); return }
        }
    }

    property string ytmContinuation: ""
    function musicChips(cs) {
        return (cs || []).map((c) => ({ text: c.text, token: c.params, isSelected: c.isSelected === true }))
    }
    function loadMusicHome(params, before) {
        const gen = ++loadGen
        partError = ""
        loadingMain = true
        ytmContinuation = ""
        sections = placeholderSections()
        sidecar.rpc("yt/getHome", params ? { params: params } : {}, (r) => {
            if (gen !== view.loadGen) return
            loadingMain = false
            if (view.shelfPage) return
            if (!(r.ok && r.result && r.result.sections)
                && view.loadFailed(before, r.error, params ? () => { view.activeChipToken = params; view.loadMusicHome(params, view.shownFeed()) }
                                                           : view.refresh)) return
            if (r.ok && r.result && r.result.sections) {
                view.sections = r.result.sections
                view.ytmContinuation = r.result.continuation || ""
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
        partError = ""
        loadingMore = true
        const token = ytmContinuation
        sidecar.rpc("yt/homeContinuation", { token: token }, (r) => {
            loadingMore = false
            if (token !== view.ytmContinuation) return
            if (r.ok && r.result) {
                view.sections = view.sections.concat(r.result.sections || [])
                view.ytmContinuation = r.result.continuation || ""
                Qt.callLater(view.ytmMaybeMore)
            } else {
                view.ytmContinuation = ""
                view.partFailed(r.error, () => { view.ytmContinuation = token; view.ytmMore() })
            }
        })
    }
    function ytmMaybeMore() {
        if (!ytMusic || !ytmContinuation.length) return
        const f = ytmFlick
        if (f.contentHeight <= f.height + 200 || f.contentY + f.height >= f.contentHeight - 600) ytmMore()
    }
    function cardSub(it) {
        const d = it.description || view.kindLabel(it.kind)
        const a = it.kind === "song" ? SkeletonModel.albumPart(it) : ""
        return a && d.indexOf(it.album) < 0 ? d + a : d
    }
    function kindLabel(kind) {
        return ({ playlist: "Playlist", album: "Album", artist: "Artist", song: "Song", episode: "Episode" })[kind] || ""
    }
    function homeItemClick(it) {
        if (it.kind === "song" || it.kind === "episode" || it.kind === "video") view.tileClick(view.homeSongTile(it))
        else if (it.kind === "album" && it.source && it.albumId)
            view.openPlaylist("srcalbum:" + it.source + ":" + it.albumId, it.title,
                              { source: it.source, albumId: it.albumId, artist: it.channel || "", kind: "Album", year: it.year || 0 })
        else view.openPlaylist(it.playlistId, it.title, view.homeAlbum(it))
    }
    function homeAlbum(it) {
        return it.browseId ? { browseId: it.browseId, kind: (it.description || "").split(" • ")[0] } : null
    }
    function homeItemMenu(it, sx, sy) {
        if (it.kind === "album" && it.source) return
        const extra = view.feedbackActs(it.feedback, "ytmusic", view.homeKey(it))
        if (it.kind === "song" || it.kind === "video") view.tileMenu(view.homeSongTile(it), sx, sy, extra)
        else if (it.kind === "episode") {
            if (view.trackMenu) view.trackMenu(view.tileTrack(view.homeSongTile(it)), sx, sy, (it.showId
                ? [{ label: "Go to podcast", rule: true, act: () => view.openPlaylist(it.showId, it.channel, null) }] : []).concat(extra))
        }
        else view.playlistMenu(it.playlistId, it.title, view.homeAlbum(it), sx, sy,
                               { channelId: it.channelId || "", artistIds: it.artistIds || [],
                                 artists: it.kind === "artist" ? [] : (it.artists || []),
                                 channel: it.kind === "artist" ? it.title : it.channel }, extra)
    }
    function homeKey(it) { return it.videoId || it.browseId || it.playlistId || it.channelId || "" }

    property var ytmNotices: ({})
    function feedbackActs(fb, service, key) {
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
                 channelId: it.channelId || "", artistIds: it.artistIds || [],
                 shownTitle: it.shownTitle || "", shownArtist: it.shownArtist || "", shownAlbum: it.shownAlbum || "",
                 source: it.source || "", pageUrl: it.pageUrl || "", playable: it.playable }
    }

    function loadChip(token, fallback, gen, before) {
        loadingChip = true
        continuation = ""
        const g = gen === undefined ? ++loadGen : gen
        const retry = () => view.chipClick({ token: token, isSelected: false, placeholder: false })
        sidecar.rpc("yt/getRecommendedByChip", { token: token }, (r) => {
            if (g !== view.loadGen) return
            if (view.shelfPage) { loadingChip = false; loadingMain = false; return }
            if (r.ok && r.result) {
                handleBatch(r.result.tracks || [], r.result.continuation)
                if (r.result.chips && r.result.chips.length) view.applyChips(orderChips(r.result.chips))
            } else if (fallback && fallback.length) {
                view.activeChipToken = ""
                handleBatch(fallback, "")
                view.partFailed(r.error, retry)
            } else if (!view.loadFailed(before, r.error, retry) && flow) {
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
            const before = shownFeed()
            activeChipToken = chip.token === activeChipToken ? "" : chip.token
            loadMusicHome(activeChipToken, before)
            return
        }
        if (loadingChip || chip.placeholder === true) return
        if (chip.isSelected && activeChipToken === "") return
        const before = shownFeed()
        const gen = ++loadGen
        partError = ""
        flow = SkeletonModel.beginLoad(recModel, placeholderCount())
        if (chip.isSelected) {
            activeChipToken = ""
            loadingChip = true
            continuation = ""
            sidecar.rpc("yt/getRecommended", { count: 30 }, (r) => {
                if (gen !== view.loadGen) return
                loadingChip = false
                if (r.ok && r.result) handleBatch(r.result.tracks || [], "")
                else if (!view.loadFailed(before, r.error, () => view.chipClick(chip)) && flow) {
                    SkeletonModel.acceptBatch(recModel, flow, [], false); flow = null
                }
            })
        } else {
            activeChipToken = chip.token
            loadChip(chip.token, null, gen, before)
        }
    }

    function paginationTail() {
        return SkeletonModel.paginationTail(layout, width, recModel.count, GridUi.growth, recGrid.cols)
    }
    function loadMore() {
        if (flow) return
        if (loadingMain || loadingChip || loadingMore) return
        if (!continuation.length) return
        const tail = paginationTail()
        flow = SkeletonModel.beginAppend(recModel, tail, SkeletonModel.paginationChunk(tail))
        if (flow.rest > 0) tailStage.enabled = true
        fetchNextPage()
    }
    Connections {
        id: tailStage
        enabled: false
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
        if ((v.contentHeight > 0 && v.contentHeight <= v.height) || v.atYEnd) loadMore()
    }
    onLoadingMoreChanged: if (!loadingMore) Qt.callLater(maybeFillViewport)
    onLoadingMainChanged: if (!loadingMain) Qt.callLater(maybeFillViewport)
    onLoadingChipChanged: if (!loadingChip) Qt.callLater(maybeFillViewport)

    function tileTrack(m) {
        const t = SkeletonModel.tileTrack(m)
        if (m.source) t.source = m.source
        if (m.pageUrl) t.pageUrl = m.pageUrl
        return t
    }
    function tileClick(m) {
        if (m.vid.startsWith("RD")) view.openPlaylist(m.vid, m.title, null)
        else Player.playTrackData(Names.playerTrack(view.tileTrack(m)))
    }
    function tileMenu(m, sx, sy, extra) {
        const fb = extra !== undefined ? extra : view.feedbackActs(m.feedback, "youtube", m.vid)
        if (!m.vid.startsWith("RD")) {
            if (view.trackMenu) view.trackMenu(view.tileTrack(m), sx, sy, fb)
            return
        }
        if (!view.contextMenu) return
        view.contextMenu.open(sx, sy, [
            { label: "Open", act: () => view.openPlaylist(m.vid, m.title, null) },
            { label: "Play", act: () => Player.startRadioPlaylist(m.vid) },
            { label: "Copy link", act: () => WindowCtl.copyToClipboard(
                        "https://www.youtube.com/playlist?list=" + m.vid) },
        ].concat(fb))
    }

    function maybeFirstLoad() {
        if (loadedOnce) return
        if (!shelfPage && store && store.saved && store.saved.key === storeKey) { restoreFeed(store.saved); return }
        if (sidecar.ready && Settings.loaded) { Qt.callLater(refresh); return }
        if (Settings.loaded) Qt.callLater(seedWarmup)
    }
    function seedWarmup() {
        if (loadedOnce || !Settings.loaded) return
        if (width <= 0 || height <= 0) return
        if (recModel.count > 0 || sections.length > 0) return
        if (shelfPage) { replan(); return }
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
    onHomeModeChanged: if (loadedOnce) { if (shelfPage) applyChips([]); Qt.callLater(refresh) }
    Connections {
        target: typeof Settings !== "undefined" ? Settings : null
        ignoreUnknownSignals: true
        function onChanged() { if (view.shelfPage && view.loadedOnce) Qt.callLater(view.relayShelves) }
    }
    onPluginSourcesChanged: if (shelfPage && loadedOnce) Qt.callLater(relayShelves)
    readonly property string identity:
        Settings.cookieSource + "\u0000" + Settings.cookieProfile + "\u0000" + Settings.browser
    onIdentityChanged: if (loadedOnce) Qt.callLater(refresh)
    Component.onCompleted: maybeFirstLoad()

    property var store: null
    readonly property string storeKey: (ytMusic ? "ytmusic" : "youtube") + "\u0000" + identity
    function rowsOf(m) {
        const out = []
        for (let i = 0; i < m.count; i++) out.push(JSON.parse(JSON.stringify(m.get(i))))
        return out
    }
    function saveFeed() {
        if (!store) return
        if (!loadedOnce || loadingMain || loadingChip || (ytMusic && sectionsArePlaceholders())) { store.saved = null; return }
        store.saved = feedState()
    }
    function feedState() {
        const v = ytMusic ? ytmFlick : (layout === "grid" ? recGrid : recList)
        return {
            key: storeKey, layout: layout,
            rows: rowsOf(recModel).filter((r) => r.placeholder !== true),
            chips: rowsOf(chipModel), sections: sections,
            activeChipToken: activeChipToken, continuation: continuation, ytmContinuation: ytmContinuation,
            ytmNotices: ytmNotices, homeError: homeError, contentY: v.contentY,
        }
    }
    function shownFeed() {
        return loadedOnce && !loadingMain && !loadingChip && contentCount > 0 && homeError === ""
               && !(ytMusic && sectionsArePlaceholders()) ? feedState() : null
    }
    function partFailed(raw, retry) {
        const e = String(raw || "No answer.")
        if (contentCount === 0) { homeError = e; return }
        partRetry = retry
        partError = e
    }
    function loadFailed(before, raw, retry) {
        if (!before) return false
        flow = null
        restoreFeed(before)
        Qt.callLater(placeRestored)
        partFailed(raw, retry)
        return true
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
    property real restoreY: -1
    function placeRestored() {
        if (restoreY < 0) return
        const v = ytMusic ? ytmFlick : (layout === "grid" ? recGrid : recList)
        v.contentY = Math.min(restoreY, Math.max(0, v.contentHeight - v.height))
        restoreY = -1
    }
    Component.onDestruction: saveFeed()
    function snapshot() { saveFeed(); return ({}) }
    function settle() {
        if (restoreY < 0) return true
        if (contentCount === 0) { restoreY = -1; return true }
        const v = ytMusic ? ytmFlick : (layout === "grid" ? recGrid : recList)
        if (v.contentHeight <= 0) return false
        placeRestored()
        return true
    }

    Item {
        id: toolbarBox
        objectName: "pageHeader"
        z: view.ruled ? 1 : 0
        width: parent.width
        height: view.ruled ? view.titleH + toolbar.height
              : view.titleH + view.toolbarTop + toolbar.height + Theme.pageHeaderAir
    }
    readonly property bool ruled: Theme.headerGrid
    readonly property real toolbarAir: chipBar.visible && Theme.chips !== "underline" && Theme.chips !== "bracket"
        ? (toolbar.height - chipBar.height) / 2
        : Theme.wordAirAbove(toolbar.height, Theme.fontFamily, Theme.weightBase, Theme.fs(12, "label"))
    readonly property real toolbarTop: titleH > 0 ? Theme.pageHeaderAir : Theme.underTabsY(toolbarAir)
    readonly property real rule: Theme.gridRule
    readonly property real titleH: !homeTitle.item ? 0 : (ruled ? rule : 0)
        + (homeTitle.words.caps ? homeTitle.words.capH : Theme.pageHeaderAir + homeTitle.lineH + Theme.pageHeaderAir)
    Loader {
        id: homeTitle
        parent: toolbarBox
        active: Theme.pageTitle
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
    Loader {
        parent: toolbarBox
        anchors.fill: parent
        active: Theme.pageHeaderRule > 0 || view.ruled
        visible: active
        sourceComponent: Item {
            objectName: "pageHeaderRules"
            readonly property real w: view.ruled ? view.rule : Theme.pageHeaderRule
            readonly property color c: Theme.roleColour(Theme.scoped("border", toolbarBox))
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
        readonly property int availW: Math.max(0, view.width - Theme.inset("pageHeader", "left")
                                                            - Theme.inset("pageHeader", "right"))
        readonly property int colW: view.layout === "grid" ? availW : GridUi.listW(availW)
        readonly property real cellH: Theme.ctl(26) + 2 * view.rule
        y: view.ruled ? view.titleH : view.titleH + view.toolbarTop
        readonly property bool onAxis: !view.ruled && Theme.textAxis > 0
        x: view.ruled || onAxis ? 0 : Theme.inset("pageHeader", "left") + Math.round((availW - colW) / 2)
        width: view.ruled || onAxis ? view.width : colW
        height: view.ruled ? cellH : Math.max(refreshBtn.height, chipBar.height, layoutTgl.height)

        RefreshKey {
            id: refreshBtn
            themeScope: "home.refresh"
            name: ""
            anchors.verticalCenter: parent.verticalCenter
            x: view.ruled ? -view.rule : toolbar.onAxis ? Theme.textAxis - inkL : 0
            cellH: view.ruled ? toolbar.cellH : 0
            z: view.ruled ? 1 : 0
            onClicked: view.refresh()
        }

        ChipBar {
            id: chipBar
            objectName: "chipBar"
            anchors.left: refreshBtn.right
            anchors.leftMargin: view.ruled && Theme.chipSeparator === "none" ? -view.rule : Theme.gap(8)
            anchors.right: layoutTgl.left
            anchors.rightMargin: view.ruled && Theme.chipSeparator === "none" ? -view.rule : Theme.gap(8)
            anchors.verticalCenter: parent.verticalCenter
            height: view.ruled ? toolbar.cellH : 26
            visible: chipModel.count > 0
            ruled: view.ruled
            chipScope: "home.chips"
            trackScope: "home.chipTrack"
            model: chipModel
            chip: SelectTab {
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
                fillTo: view.ruled && index === chipModel.count - 1 ? chipBar.width - chipBar.row.x : -1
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

    Item {
        id: partRow
        objectName: "homePartError"
        readonly property string themeScope: "home.partError"
        readonly property string themeLabel: "Home part error"
        readonly property bool shown: view.partError.length > 0 && !view.shelfPage && view.contentCount > 0
        readonly property var fail: shown ? ErrorText.homePart(view.partError) : null
        anchors.top: toolbarBox.bottom
        width: parent.width
        height: shown ? Math.max(Theme.ctl(48), partText.implicitHeight + Theme.gap(12)) : 0
        visible: shown
        InkText {
            id: partText
            anchors.left: parent.left; anchors.leftMargin: Theme.inset("pageHeader", "left")
            anchors.right: partRetryBtn.left; anchors.rightMargin: Theme.gap(10)
            anchors.verticalCenter: parent.verticalCenter
            text: partRow.fail ? partRow.fail.text : ""
            ink: "textDim"; elide: Text.ElideRight
            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
        }
        PushButton {
            id: partRetryBtn
            objectName: "partRetry"
            readonly property string themeScope: "home.shelfRetry"
            anchors.right: parent.right; anchors.rightMargin: Theme.inset("pageHeader", "right")
            anchors.verticalCenter: parent.verticalCenter
            label: "Retry"
            onClicked: {
                const retry = view.partRetry
                view.partError = ""
                if (retry) retry()
            }
        }
    }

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

    ListView {
        id: recList
        QQC.ScrollBar.vertical: recListBar
        anchors.top: partRow.bottom
        anchors.bottom: parent.bottom
        anchors.bottomMargin: view.ruled ? 0 : GridUi.padBottom
        width: view.ruled ? parent.width + view.rule : GridUi.listWidth(parent.width)
        x: view.ruled ? -view.rule : GridUi.listX(parent.width)
        visible: !view.shelfPage && !view.ytMusic && view.layout !== "grid"
        model: !view.shelfPage && !view.ytMusic && view.layout !== "grid" ? recModel : null
        clip: true
        spacing: Theme.gap(2) - Theme.rowLead
        onAtYEndChanged: if (atYEnd && count > 0) view.loadMore()
        readonly property bool nearEnd:
            contentHeight > height && contentY + height >= contentHeight - height
        onNearEndChanged: if (nearEnd && count > 0) view.loadMore()
        onCountChanged: Qt.callLater(view.maybeFillViewport)
        onHeightChanged: Qt.callLater(view.maybeFillViewport)
        reuseItems: true
        cacheBuffer: 400
        remove: Transition { enabled: Theme.fades; NumberAnimation { property: "opacity"; to: 0; duration: 150 } }
        add: AddFade { enabled: view.loadedOnce }

        readonly property bool compact: view.layout === "compact"

        delegate: Surface {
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
            readonly property string notice: model.notice || ""
            readonly property string noticeUndo: model.noticeUndo || ""
            onNoticeChanged: Attach.sync(rrow, notice.length > 0, "FeedNotice.qml", "feedNotice")
            function undoFeedback() { view.undoFeedback("youtube", model.vid, noticeUndo) }

            Row {
                visible: rrow.notice.length === 0
                anchors.fill: parent
                anchors.topMargin: Theme.rowPad("top", recList.compact)
                anchors.bottomMargin: Theme.rowPad("bottom", recList.compact)
                anchors.leftMargin: Theme.inset("row", "left") + (recList.compact ? 2 : 0)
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
                            property bool everShown: false
                            onVisibleChanged: if (visible) everShown = true
                            Component.onCompleted: if (visible) everShown = true
                            source: !(visible || everShown) ? "" : GridUi.art(rrow.model.thumbnail, visible, parent, GridUi.srcOf(rrow.model)); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
                            fillMode: Image.PreserveAspectCrop; asynchronous: true
                            sourceSize: GridUi.cellPictures ? GridUi.decodeSize(width, height, Screen.devicePixelRatio, GridUi.rowPx) : Qt.size(GridUi.rowPx, 0)
                            opacity: status === Image.Ready || GridUi.held(status, implicitWidth) ? 1 : 0; Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } } }
                }
                Column {
                    visible: !recList.compact
                    width: Math.max(0, parent.width - GridUi.rowThumbW(rrow.width)
                                 - 10 - recDur.width - 10)
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(2)
                    SkeletonText { id: rrowTitle; width: parent.width; text: Names.title(rrow.model); ink: Theme.selInk("text", rrow.sel)
                                   hoverSource: rma
                                   loading: rrow.model.placeholder === true
                                   placeholderWidth: Theme.sp(180 + ((rrow.index * 53) % 260)); barHeight: 13
                                   step: Theme.typeOn ? "rowTitle@13" : ""; font { pixelSize: Theme.fs(13, "rowTitle"); weight: Theme.rowWeight(rrow.sel, Theme.weightMedium, "rowTitle@13"); family: Theme.fontFamily } }
                    SkeletonText { id: rrowMeta; width: parent.width
                                   onTextChanged: function() { Dl.pulse(rrow, rrowMeta.text) }
                                   Component.onCompleted: if (text.charAt(0) === "\u2060") Dl.pulse(rrow, text)
                                   text: Downloads.prefix(rrow.model.vid) + Names.artist(rrow.model)
                                         + SkeletonModel.albumPart(rrow.model)
                                         + (rrow.model.views ? " · " + rrow.model.views : "")
                                         + (rrow.model.age ? " · " + rrow.model.age : "")
                                   ink: Theme.selInk("textDim", rrow.sel)
                                   hoverSource: rma
                                   loading: rrow.model.placeholder === true
                                   placeholderWidth: Theme.sp(160 + ((rrow.index * 29) % 60)); barHeight: 11
                                   step: Theme.typeOn ? "rowMeta@11" : ""; font { pixelSize: Theme.fs(11, "rowMeta"); family: Theme.fontFamily } }
                }
                SkeletonValue {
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
                    title: Names.title(rrow.model)
                    meta: Downloads.prefix(rrow.model.vid) + Names.artist(rrow.model)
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
                onPressedChanged: view.rowPress(rrow.model.vid, pressed)
                onClicked: (m) => {
                    if (rrow.model.placeholder === true) return
                    const p = rma.mapToItem(null, m.x, m.y)
                    if (m.button === Qt.RightButton) view.tileMenu(rrow.model, p.x, p.y)
                    else view.tileClick(rrow.model)
                }
            }
        }
    }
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

    GridView {
        id: recGrid

        QQC.ScrollBar.vertical: recGridBar
        property bool atTop: true
        onContentYChanged: atTop = contentY <= originY + 1
        function toTop() {
            if (!visible || moving || dragging) return
            if (atTop || contentY < originY) contentY = originY
        }
        onVisibleChanged: toTop()
        onOriginYChanged: toTop()
        onContentHeightChanged: toTop()
        anchors.top: partRow.bottom
        anchors.topMargin: view.ruled ? -view.rule : 0
        anchors.bottom: parent.bottom
        anchors.bottomMargin: view.ruled ? 0 : GridUi.padBottom
        anchors.left: parent.left
        anchors.leftMargin: view.ruled ? -view.rule : GridUi.padLeft
        readonly property int availW: view.ruled ? parent.width - Theme.mainScrollGutter
                                                : parent.width - GridUi.padX - Theme.mainScrollGutter
        readonly property int cols: GridUi.colsFor(availW, GridUi.growth)
        cellWidth: GridUi.cellWFor(availW, GridUi.growth)
        readonly property int slack: GridUi.slackOf(availW, cols, cellWidth)
        width: availW + Theme.mainScrollGutter
        visible: !view.shelfPage && !view.ytMusic && view.layout === "grid"
        model: !view.shelfPage && !view.ytMusic && view.layout === "grid" ? recModel : null
        clip: true
        onAtYEndChanged: if (atYEnd && count > 0) view.loadMore()
        readonly property bool nearEnd:
            contentHeight > height && contentY + height >= contentHeight - height
        onNearEndChanged: if (nearEnd && count > 0) view.loadMore()
        onCountChanged: Qt.callLater(view.maybeFillViewport)
        onHeightChanged: { toTop(); Qt.callLater(view.maybeFillViewport) }
        reuseItems: true
        cacheBuffer: 400
        remove: Transition { enabled: Theme.fades; NumberAnimation { property: "opacity"; to: 0; duration: 150 } }
        add: AddFade { enabled: view.loadedOnce }

        cellHeight: GridUi.cellHFor(cellWidth)

        delegate: Item {
            GridView.onReused: { rcell.pooled = false; visible = true; opacity = 1 }
            GridView.onPooled: { rcell.pooled = true; visible = false }
            id: rcell
            property bool pooled: false
            required property int index
            required property var model
            property real slackX: 0
            Binding on slackX { when: !rcell.pooled
                                value: GridUi.slackX(rcell.index % recGrid.cols, recGrid.slack)
                                restoreMode: Binding.RestoreNone }
            Binding on width { when: !rcell.pooled; value: recGrid.cellWidth
                               restoreMode: Binding.RestoreNone }
            Binding on height { when: !rcell.pooled; value: recGrid.cellHeight
                                restoreMode: Binding.RestoreNone }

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
                transform: Translate { x: rcell.slackX }
                title_: Names.title(rcell.model)
                meta_: Names.artist(rcell.model) + SkeletonModel.albumPart(rcell.model)
                art: rcell.model.thumbnail || ""
                artSource: GridUi.srcOf(rcell.model)
                duration: rcell.model.duration || 0
                loading: rcell.model.placeholder === true
                selected: view.isPlaying(rcell.model.vid)
                tipTitle: true
                onPressed_: (down) => view.rowPress(rcell.model.vid, down)
                onClicked_: view.tileClick(rcell.model)
                onMenu: (sx, sy) => view.tileMenu(rcell.model, sx, sy)
            }
        }
    }
    MScrollBar { id: recGridBar; scroller: recGrid; mainWindow: true
                 readonly property string themeScope: "home.gridScrollbar"
                 readonly property string themeLabel: "Home grid scrollbar" }

    Flickable {
        id: ytmFlick
        QQC.ScrollBar.vertical: ytmFlickBar
        anchors.top: partRow.bottom
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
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
            spacing: view.ruled ? -view.rule : Theme.gap(8)

            Repeater {
                model: view.sections
                ShelfColumn {
                    required property int index
                    required property var modelData
                    shelf: modelData
                    place: index
                    areaW: ytmCol.width
                }
            }

        }
    }
    ListView {
        id: unifiedList
        objectName: "unifiedShelves"
        QQC.ScrollBar.vertical: unifiedBar
        anchors.top: toolbarBox.bottom
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        anchors.topMargin: view.ruled ? -view.rule : 0
        anchors.bottomMargin: view.ruled ? 0 : GridUi.padBottom
        anchors.leftMargin: view.ruled ? -view.rule : GridUi.padLeft
        anchors.rightMargin: view.ruled ? 0 : GridUi.padRight
        visible: view.shelfPage
        model: view.shelfPage ? slotModel : null
        clip: true
        reuseItems: true
        spacing: view.ruled ? -view.rule : Theme.gap(8)
        onContentYChanged: view.shelfMaybeMore()
        readonly property real shelfW: view.ruled ? view.ytAvailW + view.rule : width - Theme.mainScrollGutter
        delegate: Item {
            id: slotItem
            required property string key
            required property int rev
            readonly property var slot: (rev, view.slotOf(key))
            readonly property bool failed: !!slot && slot.kind === "error"
            readonly property string straplineText: slot && slot.kind === "shelf"
                ? UH.strapline(slot.shelf, view.sourceName(slot.source), view.unifiedPage && slot.source !== "melo") : ""
            width: unifiedList.shelfW
            height: failed ? errorRow.height : shelfCol.height
            ListView.onReused: opacity = 1
            ShelfColumn {
                id: shelfCol
                visible: !slotItem.failed
                areaW: slotItem.width
                shelf: slotItem.slot && slotItem.slot.kind === "shelf"
                       ? Object.assign({}, slotItem.slot.shelf, { strapline: slotItem.straplineText }) : view.skeletonShelf
            }
            Item {
                id: errorRow
                visible: slotItem.failed
                width: parent.width
                height: Math.max(Theme.ctl(48), errorText.implicitHeight + Theme.gap(12))
                InkText {
                    id: errorText
                    anchors.left: parent.left; anchors.leftMargin: Theme.inset("pageHeader", "left")
                    anchors.right: retryBtn.left; anchors.rightMargin: Theme.gap(10)
                    anchors.verticalCenter: parent.verticalCenter
                    text: slotItem.failed ? UH.errorLine(view.sourceName(slotItem.slot.source), slotItem.slot.error) : ""
                    ink: "textDim"; elide: Text.ElideRight
                    font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                }
                PushButton {
                    id: retryBtn
                    objectName: "shelfRetry"
                    readonly property string themeScope: "home.shelfRetry"
                    anchors.right: parent.right; anchors.rightMargin: Theme.inset("pageHeader", "right")
                    anchors.verticalCenter: parent.verticalCenter
                    visible: slotItem.failed
                    label: "Retry"
                    onClicked: view.shelfAsk(slotItem.slot.source)
                }
            }
        }
    }
    MScrollBar { id: unifiedBar; scroller: unifiedList; mainWindow: true
                 readonly property string themeScope: "home.unifiedScrollbar"
                 readonly property string themeLabel: "Home shelves page scrollbar" }

    MScrollBar { id: ytmFlickBar; scroller: ytmFlick; mainWindow: true
                 readonly property string themeScope: "home.shelfScrollbar"
                 readonly property string themeLabel: "Home shelves scrollbar" }

    EmptyNote {
        id: homeEmpty
        readonly property string themeScope: "home.empty"
        readonly property string themeLabel: "Empty home"
        area: centred ? view : view.shelfPage ? unifiedList : view.ytMusic ? ytmFlick : view.layout === "grid" ? recGrid : recList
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

    WheelScroll { parent: view; target: view.shelfPage ? unifiedList : view.ytMusic ? ytmFlick : (view.layout === "grid" ? recGrid : recList) }


    component ShelfColumn: Column {
        id: secCol
        property var shelf: ({ items: [] })
        property int place: -1
        property real areaW: 0
        readonly property string strap: shelf.strapline || ""
        function itemShown(places) {
            for (const rep of [songRep, cardRep])
                for (let i = 0; i < rep.count; i++) {
                    const d = rep.itemAt(i)
                    for (const p of places) if (d.modelData.videoId === p.item.videoId) d.modelData = p.item
                }
        }
        Connections {
            target: view
            function onShelfShown(section, places) { if (section === secCol.place) secCol.itemShown(places) }
        }
        readonly property bool secPh: shelf.placeholder === true
        readonly property bool songShelf: !secPh && shelf.items.length > 0
                                          && shelf.items.every((i) => i.kind === "song")
        readonly property bool episodeShelf: !secPh && shelf.items.length > 0
                                             && shelf.items.every((i) => i.kind === "episode")
        width: view.layout === "grid" || view.ruled ? areaW : GridUi.listW(areaW)
        x: view.ruled ? 0 : Math.round((areaW - width) / 2)
        spacing: view.ruled ? -view.rule : Theme.gap(6)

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
                          text: view.ruled ? secCol.strap : ""; ink: "textFaint"
                          font { pixelSize: Theme.fs(11); weight: Theme.weightBold
                                 family: Theme.fontFamily; letterSpacing: 0.5; capitalization: Theme.labelCaps } }
                SkeletonText { id: bandTitle
                               width: Math.min(implicitWidth, parent.width - (bandStrap.visible ? bandStrap.width + parent.spacing : 0))
                               text: secCol.secPh || !view.ruled ? "" : secCol.shelf.title
                               ink: "text"; loading: secCol.secPh && view.ruled
                               placeholderWidth: 180; barHeight: 15
                               step: Theme.typeOn ? "shelfTitle@15" : ""
                               font { pixelSize: Theme.fs(15, "shelfTitle"); weight: Theme.fw(Theme.weightBold, "shelfTitle@15")
                                      family: Theme.fontFamily; capitalization: Theme.labelCaps } }
            }
        }
        Column {
            visible: !view.ruled
            width: parent.width
            spacing: Theme.gap(1)
            InkText { font.capitalization: Theme.contentCaps; objectName: "shelfStrapline"
                   visible: !secCol.secPh && text !== ""
                   width: parent.width; elide: Text.ElideRight
                   text: secCol.strap; ink: "textFaint"
                   font { pixelSize: Theme.fs(10); family: Theme.fontFamily } }
            SkeletonText { width: parent.width; text: secCol.secPh ? "" : secCol.shelf.title
                           ink: "text"
                           loading: secCol.secPh
                           placeholderWidth: 180; barHeight: 15
                           step: Theme.typeOn ? "shelfTitle@15" : ""
                           font { pixelSize: Theme.fs(15, "shelfTitle"); weight: Theme.fw(Theme.weightBold, "shelfTitle@15"); family: Theme.fontFamily } }
        }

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
                id: songRep
                model: songGrid.asRows ? secCol.shelf.items : []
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
                    readonly property var noticed: ph ? null : (view.ytmNotices[view.homeKey(modelData)] || null)
                    readonly property string notice: noticed ? noticed.notice : ""
                    readonly property string noticeUndo: noticed ? noticed.undo : ""
                    onNoticeChanged: Attach.sync(sRow, notice.length > 0, "FeedNotice.qml", "feedNotice")
                    function undoFeedback() { view.undoFeedback("ytmusic", view.homeKey(modelData), noticeUndo) }
                    readonly property string sub: song ? Names.artist(modelData) + SkeletonModel.albumPart(modelData)
                                                  : episode ? Names.artist(modelData)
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
                                source: sRow.ph ? "" : GridUi.art(sRow.modelData.thumbnail, visible, parent, GridUi.srcOf(sRow.modelData)); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
                                fillMode: Image.PreserveAspectCrop; asynchronous: true
                                sourceSize: GridUi.cellPictures ? GridUi.decodeSize(width, height, Screen.devicePixelRatio, sRow.song ? 96 : GridUi.rowPx) : Qt.size(sRow.song ? 96 : GridUi.rowPx, 0)
                                opacity: status === Image.Ready || GridUi.held(status, implicitWidth) ? 1 : 0; Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } } }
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
                                       text: sRow.ph ? "" : Names.title(sRow.modelData); ink: Theme.selInk("text", sRow.sel)
                                       hoverSource: sMa; loading: sRow.ph
                                       placeholderWidth: Theme.sp(160 + ((sRow.index * 53) % 200)); barHeight: 12
                                       step: Theme.typeOn ? "rowTitle@12" : ""; font { pixelSize: Theme.fs(12, "rowTitle"); weight: Theme.rowWeight(sRow.sel, Theme.weightMedium, "rowTitle@12"); family: Theme.fontFamily } }
                        SkeletonText { width: parent.width
                                       text: sRow.ph ? "" : sRow.sub; ink: Theme.selInk("textDim", sRow.sel)
                                       hoverSource: sMa; loading: sRow.ph
                                       placeholderWidth: Theme.sp(90 + ((sRow.index * 29) % 60)); barHeight: 10
                                       step: Theme.typeOn ? "rowMeta@11" : ""; font { pixelSize: Theme.fs(11, "rowMeta"); family: Theme.fontFamily } }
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
                            text: sRow.ph ? "" : Names.title(sRow.modelData); ink: Theme.selInk("text", sRow.sel)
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
                        onPressedChanged: view.rowPress(sRow.song ? sRow.modelData.videoId : "", pressed)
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
                id: cardRep
                model: songGrid.asRows ? [] : secCol.shelf.items
                Surface {
                    id: pCard
                    required property var modelData
                    readonly property bool ph: modelData.placeholder === true
                    readonly property string themeElement: "card"
                    readonly property string themeScope: "card"
                    width: view.ruled && view.layout === "grid" ? view.ytAvailW / view.ytCols + view.rule
                         : view.ytCellW - (Theme.cardGap < 0 ? 8 : Math.max(0, Theme.cardSpace(0)))
                    height: GridUi.cellHFor(width + 8)
                    radius: (Theme.radii.card < 0 ? height / 2 : Theme.radii.card)
                    readonly property bool sel: modelData.kind === "song" && view.isPlaying(modelData.videoId)
                    role: sel ? "cardSelected" : !ph && pMa.containsMouse ? "cardHover" : "card"
                    clip: true
                    readonly property string edge: (frames & 3) === 0 ? ""
                        : Theme.edgeKey(role, pCard) || Theme.edgeKey("card", pCard)
                    readonly property var faces: Theme.shelfCardFaces
                    readonly property int frames: Theme.partsOn ? Theme.edgeKind(Theme.shelfCardFaces, pCard)
                                                  + 4 * Theme.edgeKind(Theme.cardArtFaces, pCard) : 0
                    property int framesBuilt: 0
                    onFramesChanged: framesBuilt = Attach.frames(pCard, framesBuilt, frames)
                    readonly property Item artBox: pThumb
                    Component.onCompleted: {
                        if (frames) framesBuilt = Attach.frames(pCard, framesBuilt, frames)
                        if (notice.length > 0) Attach.sync(pCard, true, "FeedNotice.qml", "feedNotice")
                    }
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
                                property bool everShown: false
                                onVisibleChanged: if (visible) everShown = true
                                Component.onCompleted: if (visible) everShown = true
                                source: !(visible || everShown) ? "" : GridUi.art(pCard.modelData.thumbnail, visible, parent, GridUi.srcOf(pCard.modelData)); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
                                fillMode: Image.PreserveAspectCrop; asynchronous: true
                                sourceSize: GridUi.cellPictures ? GridUi.decodeSize(width, height, Screen.devicePixelRatio, GridUi.rowPx) : Qt.size(GridUi.rowPx, 0)
                                opacity: status === Image.Ready || GridUi.held(status, implicitWidth) ? 1 : 0; Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } } }
                    }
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
                                           text: pCard.ph ? "" : Names.title(pCard.modelData)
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
                        onPressedChanged: view.rowPress(pCard.modelData.kind === "song" ? pCard.modelData.videoId : "", pressed)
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
