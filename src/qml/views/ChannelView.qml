import QtQuick
import QtQuick.Controls as QQC
import ".."
import "../components"
import "../components/creatorpage.js" as CP
import "../components/names.js" as Names

HostedView {
    id: view
    readonly property string themeScope: "channel"
    property var trackMenu: null
    property var rpc: (method, params, cb) => sidecar.rpc(method, params, cb)
    readonly property var subs: typeof Subscriptions !== "undefined" ? Subscriptions : null
    readonly property bool hasPlayer: typeof PlayerState !== "undefined"
    signal back()
    signal openPlaylist(string playlistId, string title, var album)
    signal openTracks(string id, string title, var tracks)
    signal playlistMenu(string playlistId, string title, var album, real sceneX, real sceneY, var creator)
    signal creatorMenu(var ref, real sceneX, real sceneY)
    signal linkMenu(var creator, real sceneX, real sceneY)
    property string layout: "grid"
    signal changeLayout(string mode)

    readonly property int availW: Math.max(0, width - GridUi.padX - Theme.mainScrollGutter)
    readonly property int cols: GridUi.colsFor(availW, GridUi.growth)
    readonly property real cellW: GridUi.cellWFor(availW, GridUi.growth)

    property var ref: null
    property var group: null
    property string ytId: ""
    readonly property bool hasYoutube: view.ytId.length > 0 || (!!view.ref && !!view.ref.videoId)
    property var early: ({})
    property var creator: null
    property var hdr: CP.header(null)
    property bool loading: false
    property string error: ""
    property var sections: []
    property int gen: 0
    property var history: []
    property string mode: "page"
    property var rawSections: []
    ListModel { id: secModel }

    property var presses: Names.shownPresses()
    function applyShown(changes) {
        disco.applyShown(changes)
        Names.takeShown(presses, changes, showNow)
    }
    function rowPress(id, down) { Names.rowPress(presses, id, down, showNow) }
    signal shelfShown(string key, int at, var item)
    function showNow(changes) {
        const owner = view.creator ? view.creator.name : ""
        for (const c of changes) {
            for (const p of CP.showIn(view.sections, c, owner)) view.shelfShown(p.section.key, p.at, p.item)
            const places = CP.showIn([{ items: view.listItems }], c, owner)
            if (places.length) {
                view.listItems = view.listItems.slice()
                for (const p of places) listModel.set(p.at, CP.rowOf(p.item, p.at))
            }
        }
    }

    readonly property bool hasSettings: typeof Settings !== "undefined" && Settings !== null
    property string pageMode: hasSettings && Settings.uiGet("channel-mode", "page") === "discography" ? "discography" : "page"
    readonly property bool discoShown: view.pageMode === "discography" && view.mode === "page" && view.error.length === 0 && view.hasYoutube
    function setPageMode(m) {
        if (m === view.pageMode) return
        view.pageMode = m
        if (view.hasSettings) Settings.uiSet("channel-mode", m)
        view.mode = "page"
        view.syncDisco()
    }
    function syncDisco() {
        if (view.pageMode !== "discography") return
        if (view.creator) disco.show(view.creator, view.rawSections)
        else disco.clear()
    }
    signal sectionFilled(string key)

    function sectionAt(key) { return view.sections.find((s) => s.key === key) || null }

    function syncSections() {
        const secs = view.sections
        for (let i = 0; i < secs.length; i++) {
            const r = { key: secs[i].key, title: secs[i].title, layout: secs[i].layout,
                        hasMore: !!secs[i].more, loading: secs[i].loading === true,
                        sourceName: secs[i].sourceName || "", sourceHead: secs[i].sourceHead === true,
                        error: secs[i].error || "", owner: secs[i].owner || "", peopleRow: secs[i].people === true,
                        offer: secs[i].offer || "" }
            if (i < secModel.count) secModel.set(i, r)
            else secModel.append(r)
        }
        while (secModel.count > secs.length) secModel.remove(secModel.count - 1)
        for (const s of secs) view.sectionFilled(s.key)
    }

    function open(r, push) {
        if (!r || !(r.id || r.videoId || (r.artist === true && (r.owner || r.name)))) return
        if (push && view.ref) {
            view.history = view.history.concat([{ ref: view.ref, creator: view.creator, hdr: view.hdr, about: view.about, raw: view.rawSections,
                                                  sections: view.sections, y: flick.contentY, group: view.group, ytId: view.ytId }])
        } else if (!push) view.history = []
        load(r)
    }
    function load(r) {
        const g = ++view.gen
        console.log("[channel-ui] open " + (r.id || (r.videoId ? "video " + r.videoId : "artist " + (r.owner || "name"))))
        const t0 = Date.now()
        view.mode = "page"
        view.ref = r
        view.creator = null
        view.subscribed = false
        view.detailsPending = false
        view.about = null
        view.aboutLoading = false
        view.error = ""
        view.loading = true
        view.group = null
        view.early = ({})
        view.ytId = r.id || ""
        view.hdr = Object.assign(CP.header(null), { name: r.name || "" })
        view.sections = CP.skeletonSections(view.cols)
        syncSections()
        flick.contentY = 0
        view.rawSections = []
        if (view.pageMode !== "discography") disco.reset()
        view.syncDisco()
        if (!r.id && r.videoId) {
            view.rpc("creator/resolve", { videoId: r.videoId, name: r.name || "" }, (res) => {
                if (g !== view.gen) return
                const c = res.ok && res.result && res.result.id ? res.result : null
                if (c) { view.load({ id: c.id, name: c.name || r.name || "" }); return }
                view.loading = false
                view.sections = []
                syncSections()
                view.error = (res.error && (res.error.message || res.error)) || "Channel not found"
            })
            return
        }
        view.rpc("artist/page", { id: r.id || "", owner: r.owner || "", name: r.name || "", token: g },
                 (res) => view.pageLanded(g, r, res.ok && res.result ? res.result : null))
        if (r.id) view.loadYoutube(g, r.id, t0)
    }

    function pageLanded(g, r, page) {
        if (g !== view.gen) return
        view.group = page
        const lib = page ? CP.librarySection(page.library, page.name || r.name || "") : null
        const libAlbums = page ? CP.libraryAlbumSection(page.libraryAlbums) : null
        let secs = CP.withPart(view.sections, "library", "", (lib ? [lib] : []).concat(libAlbums ? [libAlbums] : [])
                                                                 .concat(CP.offerSections(page ? page.offers : [])))
        const yt = page && page.youtube ? page.youtube : view.ytId
        if (!yt) secs = CP.withPart(secs, "youtube", "", [])
        for (const slot of page ? page.slots : [])
            secs = CP.withPart(secs, "source", slot.owner, view.early[slot.owner] ? CP.slotSections(slot, view.early[slot.owner])
                                                                                   : CP.slotSkeleton(slot, view.cols))
        view.sections = secs
        if (!view.ytId && yt) { view.ytId = yt; view.loadYoutube(g, yt, Date.now()) }
        if (!yt) {
            view.loading = false
            view.hdr = Object.assign(CP.header(null), { name: (page && page.name) || r.name || "", meta: "Artist", kind: "artist" })
            for (const o in view.early) view.headFrom(view.early[o])
            if (!secs.length) view.error = "Nothing by " + (view.hdr.name || "this artist") + " here"
        }
        view.early = ({})
        syncSections()
        console.log("[channel-ui] artist " + (page ? page.group : "-") + " library=" + (lib ? lib.items.length : 0)
                    + " youtube=" + (yt || "-") + " sources=" + (page ? page.slots.map((x) => x.source).join(",") : "-"))
    }

    function artistSection(p) {
        if (!p || p.token !== view.gen) return
        if (!view.group) { const e = Object.assign({}, view.early); e[p.owner] = p; view.early = e; return }
        const slot = view.group.slots.find((x) => x.owner === p.owner)
        if (!slot) return
        view.sections = CP.withPart(view.sections, "source", p.owner, CP.slotSections(slot, p))
        if (!view.creator) view.headFrom(p)
        syncSections()
    }
    function headFrom(p) {
        if (!p || p.ok === false || view.hdr.avatar) return
        if (p.picture) view.hdr = Object.assign({}, view.hdr, { avatar: p.picture, banner: p.banner || view.hdr.banner || "" })
    }
    function retrySource(owner) {
        const slot = view.group ? view.group.slots.find((x) => x.owner === owner) : null
        if (!slot) return
        const g = view.gen
        view.sections = CP.withPart(view.sections, "source", owner, CP.slotSkeleton(slot, view.cols))
        syncSections()
        view.rpc("artist/source", { owner: owner, token: g }, (res) => {
            if (g !== view.gen) return
            view.artistSection(res.ok && res.result ? res.result : { token: g, owner: owner, ok: false })
        })
    }

    function answerOffer(owner, same) {
        if (!view.group || !view.group.owner) return
        const g = view.gen, r = view.ref
        view.rpc(same ? "artist/link" : "artist/apart", { owner: view.group.owner, with: owner }, (res) => {
            if (g !== view.gen) return
            if (same) { view.load(r); return }
            view.sections = view.sections.filter((x) => x.key !== "offer~" + owner)
            syncSections()
        })
    }

    function loadYoutube(g, id, t0) {
        view.rpc("creator/sections", { id: id }, (res) => {
            if (g !== view.gen) return
            view.loading = false
            if (!res.ok || !res.result || !res.result.creator) {
                const others = view.sections.filter((x) => CP.isLibraryKey(x.key) || CP.isSourceKey(x.key))
                if (others.length || (view.group && view.group.slots.length)) {
                    view.sections = others
                    syncSections()
                    return
                }
                view.sections = []
                syncSections()
                view.error = (res.error && (res.error.message || res.error)) || "Channel not found"
                return
            }
            const c = res.result.creator
            const page = CP.pageFor(c, res.result.sections)
            view.creator = c
            view.rawSections = res.result.sections || []
            view.hdr = page.header
            view.sections = CP.withPart(view.sections, "youtube", "", page.sections)
            view.loadDetails(g)
            syncSections()
            view.syncDisco()
            view.refreshSub()
            console.log("[channel-ui] " + c.id + " kind=" + c.kind + " sections="
                        + page.sections.map((s) => s.key + ":" + s.items.length).join(",")
                        + " tabs=" + page.tabs.join(",") + " in " + (Date.now() - t0) + "ms")
            for (const key of page.tabs) view.loadTab(g, view.sectionAt(key))
            view.loadAbout(g)
        })
    }

    property var about: null
    property bool aboutLoading: false
    function loadAbout(g) {
        view.aboutLoading = true
        view.rpc("creator/about", { id: view.creator.id }, (r) => {
            if (g !== view.gen) return
            view.aboutLoading = false
            view.about = r.ok && r.result ? (r.result.about || null) : null
        })
    }

    property bool detailsPending: false
    function loadDetails(g) {
        const sec = view.sectionAt("topSongs")
        if (!sec || !sec.more) { view.detailsPending = false; return }
        view.detailsPending = true
        view.rpc("creator/topSongs", { id: view.creator.id, limit: 10 }, (r) => {
            if (g !== view.gen) return
            view.detailsPending = false
            const more = r.ok && r.result ? CP.itemsOf(r.result.items, view.creator.name) : []
            const at = view.sections.indexOf(sec)
            if (at < 0) return
            const next = view.sections.slice()
            if (more.length) next[at] = Object.assign({}, sec, { items: CP.withMoreSongs(sec.items, more, 10) })
            view.sections = next
            view.sectionFilled("topSongs")
        })
    }
    readonly property int songColsFrom: 5
    readonly property bool wideSongs: view.cols >= view.songColsFrom

    function fetchTab(id, tab, sort, cb) {
        view.rpc("creator/tab", { id: id, tab: tab }, (r) => {
            if (!r.ok || !r.result) { cb(null); return }
            if (!sort) { cb(r.result); return }
            const token = CP.sortToken(r.result, sort)
            if (!token) { cb(null); return }
            view.rpc("creator/tabMore", { id: id, token: token }, (m) => cb(m.ok ? m.result : null))
        })
    }
    function loadTab(g, sec, again) {
        if (!sec) return
        fetchTab(view.creator.id, sec.tab, sec.sort, (page) => {
            if (g !== view.gen) return
            if (!page && !again) { view.loadTab(g, sec, true); return }
            const items = page ? CP.itemsOf(page.items, view.creator.name) : []
            console.log("[channel-ui] " + view.creator.id + " " + sec.key + ": " + (page ? items.length + " items" : "failed twice"))
            const at = view.sections.indexOf(sec)
            if (at < 0) return
            const next = view.sections.slice()
            if (!items.length) next.splice(at, 1)
            else next[at] = Object.assign({}, sec, { items: items, loading: false })
            view.sections = next
            view.syncSections()
        })
    }

    property real restoreY: NaN
    function snapshot() {
        if (loading || view.mode !== "page" || !view.ref) return null
        return ({ cur: { ref: view.ref, creator: view.creator, hdr: view.hdr, about: view.about, raw: view.rawSections,
                         sections: view.sections, group: view.group, ytId: view.ytId }, history: view.history, y: flick.contentY })
    }
    function restore(k) {
        const h = k.cur
        ++view.gen
        view.history = k.history
        view.ref = h.ref; view.creator = h.creator; view.hdr = h.hdr; view.sections = h.sections; view.about = h.about; view.aboutLoading = false; view.rawSections = h.raw
        view.group = h.group || null; view.ytId = h.ytId !== undefined ? h.ytId : (h.ref && h.ref.id) || ""
        view.loading = false; view.error = ""
        syncSections()
        view.refreshSub()
        view.syncDisco()
        restoreY = k.y
    }
    function settle() {
        if (isNaN(restoreY)) return true
        if (flick.contentHeight <= 0) return false
        flick.contentY = Math.min(restoreY, Math.max(0, flick.contentHeight - flick.height))
        restoreY = NaN
        return true
    }

    function goBack() {
        if (view.mode === "list") { view.mode = "page"; return }
        if (view.history.length) {
            const h = view.history[view.history.length - 1]
            view.history = view.history.slice(0, -1)
            ++view.gen
            view.ref = h.ref; view.creator = h.creator; view.hdr = h.hdr; view.sections = h.sections; view.about = h.about; view.aboutLoading = false; view.rawSections = h.raw
            view.group = h.group || null; view.ytId = h.ytId !== undefined ? h.ytId : (h.ref && h.ref.id) || ""
            view.loading = false; view.error = ""
            syncSections()
            view.refreshSub()
            if (view.pageMode !== "discography") disco.reset()
            view.syncDisco()
            Qt.callLater(() => flick.contentY = h.y)
            return
        }
        view.back()
    }

    property bool subscribed: false
    function refreshSub() {
        const r = CP.channelRef(view.creator)
        view.subscribed = !!(r && view.subs && view.subs.stateOf(r.id, r.otherIds).subscribed)
    }
    Connections {
        target: view.subs
        ignoreUnknownSignals: true
        function onListChanged() { view.refreshSub() }
    }
    function toggleSubscribe() {
        const r = CP.channelRef(view.creator)
        if (!r || !view.subs) return
        const ch = { id: r.id, name: r.name, avatar: r.avatar, kind: r.kind, ids: r.ids }
        if (view.subscribed) view.subs.unsubscribe(ch)
        else view.subs.subscribe(ch)
    }

    readonly property var playTracks: CP.playable(view.sections)
    function playAll(shuffle) {
        const ts = view.playTracks.slice()
        if (!ts.length) return
        if (shuffle)
            for (let i = ts.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = ts[i]; ts[i] = ts[j]; ts[j] = t }
        Player.playQueue(ts, 0)
    }
    function radio() { if (view.playTracks.length) Player.startRadio(view.playTracks[0].id) }

    function activate(item, list) {
        if (!item) return
        if (item.type === "track") {
            if (item.live) { Player.playTrackData(Names.playerTrack(item.track)); return }
            const ts = CP.tracksOf(list)
            const at = ts.findIndex((t) => t.id === item.track.id)
            Player.playQueue(ts, Math.max(0, at))
        } else if (item.type === "release" || item.type === "playlist") {
            view.openPlaylist(item.playlistId, item.title, item.album || null)
        } else if (item.type === "creator" || item.type === "show") {
            view.open(item.ref, true)
        } else if (item.type === "palbum") {
            view.openAlbum(item)
        } else if (item.type === "lalbum") {
            view.openTracks("album:" + item.album, item.title, typeof Library !== "undefined" ? Library.albumTracks(item.album) : [])
        }
    }
    function menuFor(item, sx, sy) {
        if (!item || item.type === "palbum" || item.type === "lalbum" || (item.ref && item.ref.artist)) return
        if (item.type === "track") { if (view.trackMenu) view.trackMenu(item.track, sx, sy) }
        else if (item.type === "release" || item.type === "playlist")
            view.playlistMenu(item.playlistId, item.title, item.album || null, sx, sy, item.creator)
        else view.creatorMenu(item.ref, sx, sy)
    }

    property string listTitle: ""
    property var listItems: []
    property var listMore: null
    property string listCont: ""
    property bool listFetching: false
    ListModel { id: listModel }
    function openMore(key) {
        const sec = view.sectionAt(key)
        const m = sec ? sec.more : null
        if (!m) return
        if (m.kind === "playlist") { view.openPlaylist(m.playlistId, m.title, null); return }
        if (m.kind === "items") { view.showList(m.title, sec.items); return }
        const g = view.gen
        view.mode = "list"
        view.listTitle = m.title
        view.listItems = []
        view.listCont = ""
        view.listMore = null
        view.listFetching = true
        CP.applyRows(listModel, CP.placeholders(Math.max(view.cols * 3, sec.items.length)))
        grid.positionViewAtBeginning()
        moreList.positionViewAtBeginning()
        const done = (items, cont) => {
            if (g !== view.gen || view.mode !== "list" || view.listTitle !== m.title) return
            view.listFetching = false
            view.listItems = items
            view.listCont = cont || ""
            view.listMore = cont ? m : null
            CP.applyRows(listModel, items)
            Qt.callLater(view.maybeMore)
        }
        if (m.kind === "discography") {
            view.rpc("creator/discography", { browseId: m.browseId, params: m.params, lang: view.creator.lang || "" }, (r) => {
                const rel = r.ok && r.result && r.result.releases ? Array.from(r.result.releases) : []
                done(CP.itemsOf(rel.map((x) => ({ type: "release", release: x })), view.creator.name), "")
            })
        } else {
            fetchTab(view.creator.id, m.tab, m.sort, (page) => {
                done(page ? CP.itemsOf(page.items, view.creator.name) : [], page ? page.continuation : "")
            })
        }
    }
    function showList(title, items) {
        view.mode = "list"
        view.listTitle = title
        view.listItems = items
        view.listCont = ""
        view.listMore = null
        view.listFetching = false
        CP.applyRows(listModel, items)
        grid.positionViewAtBeginning()
        moreList.positionViewAtBeginning()
    }
    function openAlbum(item) {
        const g = view.gen, title = item.title
        view.mode = "list"
        view.listTitle = title
        view.listItems = []
        view.listCont = ""
        view.listMore = null
        view.listFetching = true
        CP.applyRows(listModel, CP.placeholders(view.cols * 2))
        grid.positionViewAtBeginning()
        moreList.positionViewAtBeginning()
        view.rpc("artist/album", { source: item.source, id: item.albumId }, (r) => {
            if (g !== view.gen || view.mode !== "list" || view.listTitle !== title) return
            view.listFetching = false
            const tracks = r.ok && r.result && r.result.tracks ? Array.from(r.result.tracks) : []
            view.listItems = CP.itemsOf(tracks.map((t) => ({ type: "track", track: t })), view.hdr.name)
            CP.applyRows(listModel, view.listItems)
        })
    }
    function listMoreNow() {
        if (view.listFetching || !view.listCont.length || view.mode !== "list") return
        const g = view.gen, title = view.listTitle
        view.listFetching = true
        const from = listModel.count
        const tail = ((view.cols - from % view.cols) % view.cols) + view.cols
        for (let i = 0; i < tail; i++) listModel.append(CP.rowOf(null, from + i))
        view.rpc("creator/tabMore", { id: view.creator.id, token: view.listCont }, (r) => {
            if (g !== view.gen || view.listTitle !== title) return
            view.listFetching = false
            const items = r.ok && r.result ? CP.itemsOf(r.result.items, view.creator.name) : []
            view.listCont = items.length && r.result ? (r.result.continuation || "") : ""
            view.listItems = view.listItems.concat(items)
            CP.applyRows(listModel, items, from)
            Qt.callLater(view.maybeMore)
        })
    }
    function maybeMore() {
        const v = view.layout === "grid" ? grid : moreList
        if (v.count && ((v.contentHeight > 0 && v.contentHeight <= v.height) || v.atYEnd)) listMoreNow()
    }

    readonly property bool ruled: Theme.headerGrid
    readonly property real rule: Theme.gridRule
    readonly property real cellH: Theme.ctl(26) + 2 * rule
    readonly property color ruleColour: Theme.roleColour(Theme.scoped("border", view))
    Item {
        id: topBar
        x: view.ruled ? 0 : GridUi.padLeft
        y: view.ruled ? 0 : Theme.pageHeaderAir
        z: view.ruled ? 1 : 0
        width: view.ruled ? parent.width : Math.max(0, parent.width - GridUi.padX)
        readonly property real rowH: view.ruled ? view.cellH : Math.max(backBtn.height, layoutTgl.height, modeBox.visible && !stacked ? modeBox.height : 0,
                                              listTitleText.text.length ? listTitleText.height : 0)
        readonly property bool stacked: modeBox.visible && backBtn.implicitWidth + modeBox.width + layoutTgl.width + Theme.gap(24) > width
        height: view.ruled ? (stacked ? 2 * view.cellH - view.rule : view.cellH)
              : stacked ? rowH + Theme.gap(6) + modeBox.height : rowH
        Rectangle { visible: view.ruled; width: parent.width; height: view.rule; color: view.ruleColour }
        Rectangle { visible: view.ruled; x: -view.rule; y: parent.height - view.rule; width: parent.width + 2 * view.rule; height: view.rule; color: view.ruleColour }
        Surface {
            id: backCell
            visible: view.ruled
            x: -view.rule
            width: visible ? backBtn.implicitWidth + 2 * Theme.ctl(9) + 2 * view.rule : 0
            height: view.cellH
            role: visible ? Theme.faceOf("button", backMa.containsMouse, backMa.pressed) : ""
            borderWidth: visible ? view.rule : 0
            borderRole: "border"
        }
        WordPlate { word: backBtn; on: backMa.containsMouse }
        InkText {
            id: backBtn
            objectName: "channelBack"
            readonly property string themeScope: "channel.back"
            readonly property string themeLabel: "Back"
            x: view.ruled ? Theme.ctl(9) : 0
            y: Math.round((topBar.rowH - height) / 2)
            text: Theme.mark("back") + " " + qsTr("Back")
            ink: Theme.linkButtons ? "link" : backMa.containsMouse ? "text" : "textDim"
            step: view.ruled && Theme.typeOn ? "label@12" : ""
            font { pixelSize: Theme.fs(12, view.ruled ? "label" : ""); family: Theme.fontFamily
                   weight: view.ruled ? Theme.fw(Font.Normal, "label@12") : Font.Normal }
            MouseArea { id: backMa; anchors.fill: parent; hoverEnabled: true
                        onClicked: view.goBack() }
        }
        LayoutToggle {
            themeScope: "channel.layout"
            id: layoutTgl
            anchors.right: parent.right
            anchors.rightMargin: view.ruled ? -view.rule : 0
            cellH: view.ruled ? view.cellH : 0
            y: view.ruled ? 0 : Math.round((topBar.rowH - height) / 2)
            layout: view.layout
            onChanged_: (mode) => view.changeLayout(mode)
        }
        Item {
            id: modeBox
            objectName: "channelModes"
            x: view.ruled ? (topBar.stacked ? -view.rule : layoutTgl.x + view.rule - width)
               : topBar.stacked ? 0 : layoutTgl.x - Theme.gap(12) - width
            y: view.ruled ? (topBar.stacked ? view.cellH - view.rule : 0)
               : topBar.stacked ? topBar.rowH + Theme.gap(6) : Math.round((topBar.rowH - height) / 2)
            visible: view.mode === "page" && view.hasYoutube
            width: modeRow.width; height: view.ruled ? view.cellH : 26
            SegmentTrack { readonly property string themeScope: "channel.modes"; readonly property string themeLabel: "Page and Discography track"; strip: modeRow; style: Theme.chips; separator: Theme.chipSeparator }
            Row {
                id: modeRow
                anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.chipStrip(Theme.gap(2))
                Repeater {
                    model: [{ v: "page", l: "Page" }, { v: "discography", l: "Discography" }]
                    SelectTab {
                        required property var modelData
                        objectName: "chMode-" + modelData.v
                        label: modelData.l
                        active: view.pageMode === modelData.v
                        hover: mMa.containsMouse; pressed: mMa.pressed
                        style: Theme.chips
                        fontSize: 11
                        width: implicitWidth; height: view.ruled ? view.cellH : Theme.wordRow(22)
                        MouseArea { id: mMa; anchors.fill: parent; hoverEnabled: true
                                    onClicked: view.setPageMode(parent.modelData.v) }
                    }
                }
            }
        }
        InkText {
            id: listTitleText
            anchors.left: view.ruled ? backCell.right : backBtn.right
            anchors.leftMargin: Theme.gap(12)
            anchors.right: modeBox.left
            anchors.rightMargin: Theme.gap(12)
            y: Math.round((topBar.rowH - height) / 2)
            elide: Text.ElideRight
            text: view.mode === "list" ? view.hdr.name + " · " + view.listTitle : ""
            readonly property string themeScope: "channel.listTitle"
            readonly property string themeLabel: "List title"
            ink: "text"
            step: Theme.typeOn ? "heading@14" : ""; font { pixelSize: Theme.fs(14, "heading"); weight: Theme.fw(Theme.weightBold, "heading@14"); family: Theme.fontFamily }
        }
    }

    InkText {
        anchors.centerIn: parent
        visible: view.error.length > 0
        readonly property string themeScope: "channel.error"
        readonly property string themeLabel: "Error"
        text: view.error
        ink: "highlight"
        font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
    }

    Flickable {
        id: flick
        objectName: "channelPage"
        QQC.ScrollBar.vertical: flickBar
        anchors.top: topBar.bottom
        anchors.topMargin: view.ruled ? 0 : Theme.pageHeaderAir
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        anchors.bottomMargin: view.ruled ? 0 : GridUi.padBottom
        anchors.leftMargin: view.ruled ? 0 : GridUi.padLeft; anchors.rightMargin: view.ruled ? 0 : GridUi.padRight
        visible: view.mode === "page" && (view.pageMode === "page" || !view.hasYoutube) && view.error.length === 0
        contentHeight: pageCol.implicitHeight + 20
        clip: true

        Column {
            id: pageCol
            x: view.ruled ? GridUi.padLeft : 0
            width: parent.width - Theme.mainScrollGutter - (view.ruled ? GridUi.padLeft + GridUi.padRight : 0)
            spacing: Theme.gap(18)

            Item { id: pageSlot; width: parent.width; height: head.height }
            Repeater {
                model: secModel
                Column {
                    id: secCol
                    required property int index
                    required property string key
                    required property string title
                    required property string layout
                    required property bool hasMore
                    required property bool loading
                    required property string sourceName
                    required property bool sourceHead
                    required property string error
                    required property string owner
                    required property bool peopleRow
                    required property string offer
                    readonly property bool people: key === "similar" || peopleRow
                    readonly property bool failed: layout === "error"
                    readonly property bool overflow: {
                        const s = view.sections.find((x) => x.key === secCol.key)
                        return !!s && CP.hasMore(s, view.cols, view.layout, view.wideSongs)
                    }
                    readonly property bool songRows: layout === "rows"
                    readonly property bool asRows: !people && (songRows || view.layout !== "grid")
                    readonly property bool compact: view.layout === "compact"
                    width: pageCol.width
                    spacing: Theme.gap(8)
                    objectName: "section-" + key

                    property var items: []
                    ListModel { id: rowsModel }
                    function fill() {
                        const s = view.sectionAt(secCol.key)
                        if (!s) return
                        const n = s.loading ? CP.placeholderCount(s, view.cols, view.layout, view.wideSongs)
                                            : CP.shownCount(s, view.cols, view.layout, view.wideSongs)
                        secCol.items = s.loading ? [] : s.items.slice(0, n)
                        const pad = secCol.key === "topSongs" && view.detailsPending && view.wideSongs
                                    ? Math.max(0, CP.songsFor(true) - secCol.items.length) : 0
                        CP.applyRows(rowsModel, s.loading ? CP.placeholders(n) : secCol.items.concat(CP.placeholders(pad)))
                    }
                    function itemShown(at, item) {
                        if (at >= items.length) return
                        items = items.slice()
                        items[at] = item
                        rowsModel.set(at, CP.rowOf(item, at))
                    }
                    Component.onCompleted: fill()
                    Connections {
                        target: view
                        function onSectionFilled(k) { if (k === secCol.key) secCol.fill() }
                        function onShelfShown(k, at, item) { if (k === secCol.key) secCol.itemShown(at, item) }
                        function onColsChanged() { secCol.fill() }
                        function onLayoutChanged() { secCol.fill() }
                        function onWideSongsChanged() { secCol.fill() }
                    }

                    Row {
                        objectName: "sourceHead-" + secCol.key
                        visible: secCol.sourceHead
                        height: visible ? Theme.sp(22) : 0
                        spacing: Theme.gap(6)
                        readonly property string themeScope: "channel.source"
                        readonly property string themeLabel: "Source heading"
                        Icon { name: "source"; ink: "textDim"; size: Theme.sp(14); anchors.verticalCenter: parent.verticalCenter }
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: secCol.sourceName
                            ink: "textDim"
                            font { pixelSize: Theme.fs(12); weight: Theme.weightMedium; family: Theme.fontFamily }
                        }
                    }
                    Row {
                        objectName: "offer-" + secCol.owner
                        visible: secCol.layout === "offer"
                        height: visible ? Theme.btnH : 0
                        spacing: Theme.gap(10)
                        readonly property string themeScope: "channel.offer"
                        readonly property string themeLabel: "Same artist?"
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Same artist?"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); weight: Theme.weightMedium; family: Theme.fontFamily }
                        }
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: secCol.offer
                            ink: "textDim"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        PushButton {
                            objectName: "offerLink-" + secCol.owner
                            anchors.verticalCenter: parent.verticalCenter
                            label: "Link"
                            onClicked: view.answerOffer(secCol.owner, true)
                        }
                        PushButton {
                            objectName: "offerApart-" + secCol.owner
                            anchors.verticalCenter: parent.verticalCenter
                            label: "Not the same"
                            onClicked: view.answerOffer(secCol.owner, false)
                        }
                    }
                    Row {
                        objectName: "sourceError-" + secCol.key
                        visible: secCol.failed
                        height: visible ? Theme.btnH : 0
                        spacing: Theme.gap(10)
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            readonly property string themeScope: "channel.error"
                            text: secCol.error
                            ink: "textDim"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        PushButton {
                            objectName: "retry-" + secCol.key
                            readonly property string themeScope: "channel.retry"
                            anchors.verticalCenter: parent.verticalCenter
                            label: "Retry"
                            onClicked: view.retrySource(secCol.owner)
                        }
                    }
                    Item {
                        visible: !secCol.failed && secCol.layout !== "offer"
                        width: parent.width
                        height: visible ? Theme.sp(24) : 0
                        Rule { role: "divider";
                            visible: Theme.headingRule > 0
                            anchors.bottom: parent.bottom
                            width: parent.width; height: Theme.headingRule
                        }
                        SkeletonText {
                            font.capitalization: Theme.labelCaps
                            anchors.left: parent.left
                            anchors.right: moreBtn.left
                            anchors.verticalCenter: parent.verticalCenter
                            text: secCol.title
                            ink: "text"
                            loading: secCol.title.length === 0
                            placeholderWidth: 160; barHeight: 15
                            font { pixelSize: Theme.fs(16); weight: Theme.weightBold; family: Theme.fontFamily }
                        }
                        WordPlate { word: moreBtn; on: moreMa.containsMouse }
                        InkText {
                            id: moreBtn
                            objectName: "more-" + secCol.key
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            visible: secCol.hasMore && secCol.overflow && !secCol.loading
                            text: visible ? "More" : ""
                            ink: Theme.linkButtons ? "link" : moreMa.containsMouse ? "text" : "textDim"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                            MouseArea { id: moreMa; anchors.fill: parent; anchors.margins: -Theme.gap(4)
                                        hoverEnabled: true; onClicked: view.openMore(secCol.key) }
                        }
                    }

                    Grid {
                        id: rowGrid
                        objectName: "rows-" + secCol.key
                        visible: secCol.asRows
                        width: parent.width
                        columns: secCol.songRows ? (view.wideSongs && rowsModel.count >= 2 ? 2 : 1)
                                 : view.wideSongs ? 2 : 1
                        rows: Math.max(1, Math.ceil(rowsModel.count / columns))
                        flow: Grid.TopToBottom
                        columnSpacing: Theme.gap(16)
                        rowSpacing: Theme.gap(2)
                        readonly property real cellW: (width - (columns - 1) * columnSpacing) / columns
                        Repeater {
                            model: secCol.asRows ? rowsModel : null
                            ChannelTrackRow {
                                id: sRow
                                objectName: "row-" + secCol.key + "-" + index
                                required property int index
                                required property var model
                                readonly property var item: placeholder ? null : secCol.items[index]
                                videoId: item && item.track ? item.track.id : ""
                                width: rowGrid.cellW
                                placeholder: model.placeholder === true
                                num: secCol.songRows ? index + 1 : 0
                                seed: index + 1
                                compact: secCol.compact
                                title: model.title
                                thumbnail: model.thumbnail
                                artSource: GridUi.srcOf(model)
                                square: secCol.key === "topSongs" || (!!item && item.type !== "track")
                                artists: item && item.artists ? item.artists : []
                                byline: item ? (item.byline || item.sub || "") : ""
                                album: item && typeof item.album === "string" ? item.album : ""
                                plays: item ? (item.plays || "") : ""
                                duration: item ? (item.duration || 0) : 0
                                explicit_: !!item && item.explicit === true
                                durationLoading: secCol.key === "topSongs" && view.detailsPending
                                current: !!item && !!item.track && view.hasPlayer && PlayerState.hasTrack
                                         && PlayerState.currentTrack.id === item.track.id
                                canQueue: !!item && item.type === "track" && !item.live
                                onActivated: view.activate(sRow.item, secCol.items)
                                onMenu: (sx, sy) => view.menuFor(sRow.item, sx, sy)
                                onQueue: if (sRow.item) Player.addToQueue([Names.playerTrack(sRow.item.track)])
                                onOpenArtist: (r) => view.open(r, true)
                                onPressed_: (down) => view.rowPress(sRow.videoId, down)
                            }
                        }
                    }

                    Flow {
                        visible: !secCol.asRows && !secCol.people
                        width: parent.width
                        Repeater {
                            model: !secCol.asRows && !secCol.people ? rowsModel : null
                            Item {
                                id: cell
                                objectName: "card-" + secCol.key + "-" + index
                                required property int index
                                required property var model
                                readonly property var item: cell.model.placeholder ? null : secCol.items[index]
                                width: view.cellW
                                height: GridUi.cellHFor(view.cellW)
                                MediaTile {
                                    videoId: cell.item && cell.item.track ? cell.item.track.id : ""
                                    anchors.fill: parent
                                    anchors.leftMargin: Theme.cardPadL; anchors.rightMargin: Theme.cardPadR
                                    anchors.bottomMargin: Theme.cardPadB
                                    selected: !!cell.item && !!cell.item.track && view.hasPlayer && PlayerState.hasTrack
                                              && PlayerState.currentTrack.id === cell.item.track.id
                                    title_: cell.model.title
                                    meta_: cell.model.cardSub || ""
                                    art: cell.model.thumbnail || ""
                                    artSource: GridUi.srcOf(cell.model)
                                    duration: cell.model.duration || 0
                                    loading: cell.model.placeholder === true
                                    tipTitle: true
                                    onPressed_: (down) => view.rowPress(cell.item && cell.item.track ? cell.item.track.id : "", down)
                                    onClicked_: view.activate(cell.item, secCol.items)
                                    onMenu: (sx, sy) => view.menuFor(cell.item, sx, sy)
                                }
                            }
                        }
                    }

                    Flow {
                        visible: secCol.people
                        width: parent.width
                        Repeater {
                            model: secCol.people ? rowsModel : null
                            Item {
                                id: pcell
                                objectName: "card-" + secCol.key + "-" + index
                                required property int index
                                required property var model
                                readonly property var item: pcell.model.placeholder ? null : secCol.items[index]
                                width: view.cellW
                                height: pAv.height + pName.height + pSub.height + Theme.gap(24)
                                activeFocusOnTab: !!item
                                Keys.onReturnPressed: view.activate(pcell.item, secCol.items)
                                Keys.onSpacePressed: view.activate(pcell.item, secCol.items)
                                readonly property bool lit: pMa.containsMouse || pcell.activeFocus
                                Skeleton {
                                    picture: pImg
                                    id: pAv
                                    anchors.horizontalCenter: parent.horizontalCenter
                                    y: Theme.gap(8)
                                    width: Math.round((view.cellW - Theme.gap(8)) * 0.7); height: width
                                    radius: Theme.avatarRadius(width)
                                    shimmer: pcell.model.placeholder === true
                                    needed: pImg.status !== Image.Ready && !GridUi.held(pImg.status, pImg.implicitWidth)
                                    Image { id: pImg; anchors.fill: parent
                                            source: GridUi.channel(pcell.model.thumbnail, visible, parent); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
                                            fillMode: Image.PreserveAspectCrop; asynchronous: true
                                            sourceSize.width: GridUi.rowPx
                                            opacity: status === Image.Ready || GridUi.held(status, implicitWidth) ? 1 : 0; Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } } }
                                    Rectangle {
                                        visible: Theme.channelEdge > 0
                                        anchors.fill: parent; radius: pAv.radius
                                        color: "transparent"; border.width: Theme.channelEdge; border.color: Theme.border
                                    }
                                }
                                Rectangle {
                                    objectName: "avatarRing"
                                    anchors.centerIn: pAv
                                    width: pAv.width + Theme.gap(8); height: width
                                    radius: Theme.avatarRadius(width)
                                    color: "transparent"
                                    border.width: pcell.activeFocus ? 2 : 1.5
                                    border.color: pcell.activeFocus ? Theme.accent : Theme.borderStrong
                                    visible: pcell.lit && !!pcell.item
                                }
                                SkeletonText {
                                    font.capitalization: Theme.contentCaps
                                    id: pName
                                    anchors.top: pAv.bottom; anchors.topMargin: Theme.gap(10)
                                    x: pAv.x
                                    width: parent.width - pAv.x - Theme.gap(8)
                                    text: pcell.model.title; ink: "text"
                                    loading: pcell.model.placeholder === true
                                    hoverSource: pMa
                                    placeholderWidth: 80; barHeight: 12
                                    font { pixelSize: Theme.fs(12); weight: Theme.weightMedium; family: Theme.fontFamily
                                           underline: pcell.lit && !!pcell.item }
                                }
                                SkeletonText {
                                    font.capitalization: Theme.contentCaps
                                    id: pSub
                                    anchors.top: pName.bottom; anchors.topMargin: Theme.gap(2)
                                    x: pAv.x
                                    width: parent.width - pAv.x - Theme.gap(8)
                                    text: pcell.model.sub || ""; ink: "textDim"
                                    loading: pcell.model.placeholder === true
                                    placeholderWidth: 60; barHeight: 10
                                    font { pixelSize: Theme.fs(10); family: Theme.fontFamily }
                                }
                                MouseArea {
                                    id: pMa; anchors.fill: parent; hoverEnabled: true
                                    acceptedButtons: Qt.LeftButton | Qt.RightButton
                                    onClicked: (m) => {
                                        if (!pcell.item) return
                                        const p = pMa.mapToItem(null, m.x, m.y)
                                        if (m.button === Qt.RightButton) view.menuFor(pcell.item, p.x, p.y)
                                        else view.activate(pcell.item, secCol.items)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    Rectangle {
        visible: view.ruled && flick.visible
        x: parent.width - Theme.mainScrollGutter - view.rule
        y: flick.y
        width: view.rule; height: Math.max(0, parent.height - y)
        color: view.ruleColour
    }
    MScrollBar { readonly property string themeScope: "channel.pageScrollbar"; readonly property string themeLabel: "Page scrollbar"; id: flickBar; scroller: flick; mainWindow: true }

    ChannelDiscography {
        id: disco
        objectName: "channelDiscography"
        anchors.top: topBar.bottom
        anchors.topMargin: view.ruled ? 0 : Theme.pageHeaderAir
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        anchors.bottomMargin: view.ruled ? 0 : GridUi.padBottom
        anchors.leftMargin: view.ruled ? 0 : GridUi.padLeft; anchors.rightMargin: view.ruled ? 0 : GridUi.padRight
        visible: view.discoShown
        rpc: view.rpc
        layout: view.layout
        trackMenu: view.trackMenu
        headHeight: head.height
        onPlaylistMenu: (pid, title, album, sx, sy, creator) => view.playlistMenu(pid, title, album, sx, sy, creator)
        onOpenPlaylist: (pid, title, album) => view.openPlaylist(pid, title, album)
    }

    ChannelHeader {
        id: head
        parent: view.discoShown && disco.headSlot ? disco.headSlot : pageSlot
        bleedL: view.ruled ? GridUi.padLeft : 0
        bleedR: view.ruled ? GridUi.padRight : 0
        width: parent ? parent.width : 0
        hdr: view.hdr
        about: view.about
        aboutLoading: view.aboutLoading
        loading: view.loading
        subscribed: view.subscribed
        canSubscribe: !!view.creator && !!view.subs
        playable: view.playTracks.length
        onSubscribe: view.toggleSubscribe()
        onPlay: view.playAll(false)
        onShuffle: view.playAll(true)
        onRadio: view.radio()
        onMore: (sx, sy) => { if (view.creator) view.linkMenu(view.creator, sx, sy) }
    }

    GridView {
        id: grid
        objectName: "channelList"
        QQC.ScrollBar.vertical: gridBar
        anchors.top: topBar.bottom
        anchors.topMargin: Theme.pageHeaderAir
        anchors.bottom: parent.bottom
        anchors.bottomMargin: GridUi.padBottom
        anchors.horizontalCenter: parent.horizontalCenter
        width: view.availW + Theme.mainScrollGutter
        readonly property int slack: GridUi.slackOf(view.availW, view.cols, cellWidth)
        cellWidth: view.cellW
        cellHeight: GridUi.cellHFor(cellWidth)
        visible: view.mode === "list" && view.layout === "grid"
        model: view.layout === "grid" ? listModel : null
        clip: true
        reuseItems: true
        cacheBuffer: 400
        onAtYEndChanged: if (atYEnd && count > 0) view.listMoreNow()
        delegate: Item {
            GridView.onPooled: visible = false
            GridView.onReused: { visible = true; opacity = 1 }
            id: lcell
            objectName: "list-" + index
            required property int index
            required property var model
            readonly property var item: lcell.model.placeholder ? null : view.listItems[index]
            width: grid.cellWidth
            height: grid.cellHeight
            MediaTile {
                videoId: lcell.item && lcell.item.track ? lcell.item.track.id : ""
                anchors.fill: parent
                anchors.leftMargin: Theme.cardPadL; anchors.rightMargin: Theme.cardPadR
                anchors.bottomMargin: Theme.cardPadB
                transform: Translate { x: GridUi.slackX(lcell.index % view.cols, grid.slack) }
                selected: !!lcell.item && !!lcell.item.track && view.hasPlayer && PlayerState.hasTrack
                          && PlayerState.currentTrack.id === lcell.item.track.id
                title_: lcell.model.title
                meta_: lcell.model.cardSub || ""
                art: lcell.model.thumbnail || ""
                artSource: GridUi.srcOf(lcell.model)
                duration: lcell.model.duration || 0
                loading: lcell.model.placeholder === true
                tipTitle: true
                onPressed_: (down) => view.rowPress(lcell.item && lcell.item.track ? lcell.item.track.id : "", down)
                onClicked_: view.activate(lcell.item, view.listItems)
                onMenu: (sx, sy) => view.menuFor(lcell.item, sx, sy)
            }
        }
    }
    MScrollBar { readonly property string themeScope: "channel.listScrollbar"; readonly property string themeLabel: "List scrollbar"; id: gridBar; scroller: grid; mainWindow: true }
    ListView {
        id: moreList
        objectName: "channelListRows"
        QQC.ScrollBar.vertical: moreBar
        anchors.top: topBar.bottom
        anchors.topMargin: Theme.pageHeaderAir
        anchors.bottom: parent.bottom
        anchors.bottomMargin: GridUi.padBottom
        anchors.left: parent.left; anchors.right: parent.right
        anchors.leftMargin: GridUi.padLeft; anchors.rightMargin: GridUi.padRight
        visible: view.mode === "list" && view.layout !== "grid"
        model: view.layout !== "grid" ? listModel : null
        clip: true
        spacing: Theme.gap(2) - Theme.rowLead
        reuseItems: true
        cacheBuffer: 400
        onAtYEndChanged: if (atYEnd && count > 0) view.listMoreNow()
        delegate: ChannelTrackRow {
            id: mrow
            ListView.onPooled: visible = false
            ListView.onReused: { visible = true; opacity = 1 }
            objectName: "listrow-" + index
            required property int index
            required property var model
            readonly property var item: placeholder ? null : view.listItems[index]
            videoId: item && item.track ? item.track.id : ""
            width: Math.max(0, moreList.width - Theme.mainScrollGutter)
            placeholder: model.placeholder === true
            seed: index + 1
            compact: view.layout === "compact"
            title: model.title
            thumbnail: model.thumbnail
            artSource: GridUi.srcOf(model)
            square: !!item && item.type !== "track"
            artists: item && item.artists ? item.artists : []
            byline: item ? (item.byline || item.sub || "") : ""
            album: item && typeof item.album === "string" ? item.album : ""
            plays: item ? (item.plays || "") : ""
            duration: item ? (item.duration || 0) : 0
            explicit_: !!item && item.explicit === true
            current: !!item && !!item.track && view.hasPlayer && PlayerState.hasTrack
                     && PlayerState.currentTrack.id === item.track.id
            canQueue: !!item && item.type === "track" && !item.live
            onActivated: view.activate(mrow.item, view.listItems)
            onMenu: (sx, sy) => view.menuFor(mrow.item, sx, sy)
            onQueue: if (mrow.item) Player.addToQueue([Names.playerTrack(mrow.item.track)])
            onOpenArtist: (r) => view.open(r, true)
            onPressed_: (down) => view.rowPress(mrow.videoId, down)
        }
    }
    MScrollBar { readonly property string themeScope: "channel.rowsScrollbar"; readonly property string themeLabel: "Rows scrollbar"; id: moreBar; scroller: moreList; mainWindow: true }

    WheelScroll { parent: view; target: view.mode === "list" ? (view.layout === "grid" ? grid : moreList) : view.discoShown ? disco.scroller : flick }
}
