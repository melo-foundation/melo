import QtQuick
import QtQuick.Controls as QQC
import ".."
import "../components"
import "../components/creatorpage.js" as CP

// Channel page, shaped like YouTube Music's artist page: banner, avatar, name,
// Subscribe, Play / Shuffle / Radio, then the shelves (creatorpage.js decides
// which). A shelf's More opens its whole list here, or a playlist in the
// playlist view. Back walks the creators opened from this page, then leaves.
// Discography mode swaps the shelves for ChannelDiscography under the same header.
HostedView {
    id: view
    // a container scope: everything on the page
    readonly property string themeScope: "channel"
    property var trackMenu: null
    // the sidecar call; a test hands in its own
    property var rpc: (method, params, cb) => sidecar.rpc(method, params, cb)
    readonly property var subs: typeof Subscriptions !== "undefined" ? Subscriptions : null
    readonly property bool hasPlayer: typeof PlayerState !== "undefined"
    signal back()
    signal openPlaylist(string playlistId, string title, var album)
    signal playlistMenu(string playlistId, string title, var album, real sceneX, real sceneY, var creator)
    signal creatorMenu(var ref, real sceneX, real sceneY)
    signal linkMenu(var creator, real sceneX, real sceneY)   // the header's ⋯: Copy link, Open in browser
    // "library-layout", shared by every list: grid | list | compact
    property string layout: "grid"
    signal changeLayout(string mode)

    // ---------- geometry: the music grids' tile math ----------
    readonly property int availW: Math.max(0, width - GridUi.padX - Theme.mainScrollGutter)
    readonly property int cols: GridUi.colsFor(availW, GridUi.growth)
    readonly property real cellW: GridUi.cellWFor(availW, GridUi.growth)

    // ---------- state ----------
    property var ref: null              // { id, name } as asked
    property var creator: null          // creator/sections' creator
    property var hdr: CP.header(null)
    property bool loading: false
    property string error: ""
    property var sections: []           // creatorpage.js sections; secModel mirrors them
    property int gen: 0                 // a reply for an older open is dropped
    property var history: []            // earlier creators of this visit, for Back
    property string mode: "page"        // "page" | "list" (a More)
    property var rawSections: []        // creator/sections' sections, for Discography
    ListModel { id: secModel }

    // Page (the shelves) or Discography (the whole list), kept as a setting
    readonly property bool hasSettings: typeof Settings !== "undefined" && Settings !== null
    property string pageMode: hasSettings && Settings.uiGet("channel-mode", "page") === "discography" ? "discography" : "page"
    readonly property bool discoShown: view.pageMode === "discography" && view.mode === "page" && view.error.length === 0
    function setPageMode(m) {
        if (m === view.pageMode) return
        view.pageMode = m
        if (view.hasSettings) Settings.uiSet("channel-mode", m)
        view.mode = "page"
        view.syncDisco()
    }
    // Discography shows the creator once it is known, skeletons until then
    function syncDisco() {
        if (view.pageMode !== "discography") return
        if (view.creator) disco.show(view.creator, view.rawSections)
        else disco.clear()
    }
    signal sectionFilled(string key)

    function sectionAt(key) { return view.sections.find((s) => s.key === key) || null }

    // the section rows, set in place so a shelf's delegate (and its skeletons) persist
    function syncSections() {
        const secs = view.sections
        for (let i = 0; i < secs.length; i++) {
            const r = { key: secs[i].key, title: secs[i].title, layout: secs[i].layout,
                        hasMore: !!secs[i].more, loading: secs[i].loading === true }
            if (i < secModel.count) secModel.set(i, r)
            else secModel.append(r)
        }
        while (secModel.count > secs.length) secModel.remove(secModel.count - 1)
        for (const s of secs) view.sectionFilled(s.key)
    }

    // push: opened from this page, so Back comes back to it
    function open(r, push) {
        if (!r || !(r.id || r.videoId)) return
        if (push && view.ref) {
            view.history = view.history.concat([{ ref: view.ref, creator: view.creator, hdr: view.hdr, about: view.about, raw: view.rawSections,
                                                  sections: view.sections, y: flick.contentY }])
        } else if (!push) view.history = []
        load(r)
    }
    function load(r) {
        const g = ++view.gen
        console.log("[channel-ui] open " + (r.id || "video " + r.videoId))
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
        view.hdr = Object.assign(CP.header(null), { name: r.name || "" })
        view.sections = CP.skeletonSections(view.cols)
        syncSections()
        flick.contentY = 0
        view.rawSections = []
        if (view.pageMode !== "discography") disco.reset()
        view.syncDisco()
        // a video's channel: found first, then opened as any other
        if (!r.id) {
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
        view.rpc("creator/sections", { id: r.id }, (res) => {
            if (g !== view.gen) return
            view.loading = false
            if (!res.ok || !res.result || !res.result.creator) {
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
            view.sections = page.sections
            // the top ten's request goes out before the shelves fill, so songs 6–10 keep
            // their skeleton places while it is out (and the columns do not re-split)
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

    // the channel's About panel: views, joined, country, links, its description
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

    // the top songs' playlist: their durations and albums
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
    // two columns of songs from the width the card shelves below gain their fifth column (GridUi.colsFor), so both change together
    readonly property int songColsFrom: 5
    readonly property bool wideSongs: view.cols >= view.songColsFrom

    // A channel tab's first page, under its sort when it has one
    function fetchTab(id, tab, sort, cb) {
        view.rpc("creator/tab", { id: id, tab: tab }, (r) => {
            if (!r.ok || !r.result) { cb(null); return }
            if (!sort) { cb(r.result); return }
            const token = CP.sortToken(r.result, sort)
            if (!token) { cb(null); return }
            view.rpc("creator/tabMore", { id: id, token: token }, (m) => cb(m.ok ? m.result : null))
        })
    }
    // a tab that fails is asked once more before its shelf goes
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

    // ViewHost: the creator on show and the way back; none while a page or a More is up
    property real restoreY: NaN
    function snapshot() {
        if (loading || view.mode !== "page" || !view.ref) return null
        return ({ cur: { ref: view.ref, creator: view.creator, hdr: view.hdr, about: view.about, raw: view.rawSections,
                         sections: view.sections }, history: view.history, y: flick.contentY })
    }
    function restore(k) {
        const h = k.cur
        ++view.gen
        view.history = k.history
        view.ref = h.ref; view.creator = h.creator; view.hdr = h.hdr; view.sections = h.sections; view.about = h.about; view.aboutLoading = false; view.rawSections = h.raw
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

    // ---------- subscribe ----------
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

    // ---------- play ----------
    readonly property var playTracks: CP.playable(view.sections)
    function playAll(shuffle) {
        const ts = view.playTracks.slice()
        if (!ts.length) return
        if (shuffle)
            for (let i = ts.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = ts[i]; ts[i] = ts[j]; ts[j] = t }
        Player.playQueue(ts, 0)
    }
    function radio() { if (view.playTracks.length) Player.startRadio(view.playTracks[0].id) }

    // a click on an item; list: the items it sits among, so a track plays from there
    function activate(item, list) {
        if (!item) return
        if (item.type === "track") {
            if (item.live) { Player.playTrackData(item.track); return }
            const ts = CP.tracksOf(list)
            const at = ts.findIndex((t) => t.id === item.track.id)
            Player.playQueue(ts, Math.max(0, at))
        } else if (item.type === "release" || item.type === "playlist") {
            view.openPlaylist(item.playlistId, item.title, item.album || null)
        } else if (item.type === "creator" || item.type === "show") {
            view.open(item.ref, true)
        }
    }
    function menuFor(item, sx, sy) {
        if (!item) return
        if (item.type === "track") { if (view.trackMenu) view.trackMenu(item.track, sx, sy) }
        else if (item.type === "release" || item.type === "playlist")
            view.playlistMenu(item.playlistId, item.title, item.album || null, sx, sy, item.creator)
        else view.creatorMenu(item.ref, sx, sy)
    }

    // ---------- More: a section's whole list ----------
    property string listTitle: ""
    property var listItems: []
    property var listMore: null         // { tab } while a tab has another page
    property string listCont: ""
    property bool listFetching: false
    ListModel { id: listModel }
    function openMore(key) {
        const sec = view.sectionAt(key)
        const m = sec ? sec.more : null
        if (!m) return
        if (m.kind === "playlist") { view.openPlaylist(m.playlistId, m.title, null); return }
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

    // headerGrid: the top bar is a row of the window's grid: Back, the modes and the layout cells
    // sharing its rules, the frame's at the sides
    readonly property bool ruled: Theme.headerGrid
    readonly property real rule: Theme.gridRule
    readonly property real cellH: Theme.ctl(26) + 2 * rule
    readonly property color ruleColour: Theme.roleColour(Theme.scoped("border", view))
    // ---------- top bar ----------
    Item {
        id: topBar
        x: view.ruled ? 0 : GridUi.padLeft
        y: view.ruled ? 0 : Theme.pageHeaderAir
        z: view.ruled ? 1 : 0
        width: view.ruled ? parent.width : Math.max(0, parent.width - GridUi.padX)
        // its tallest control; stacked, the Page / Discography strip under Back and the layout
        readonly property real rowH: view.ruled ? view.cellH : Math.max(backBtn.height, layoutTgl.height, modeBox.visible && !stacked ? modeBox.height : 0,
                                              listTitleText.text.length ? listTitleText.height : 0)
        // too narrow for Back, the strip and the layout on one line: the strip wraps to a second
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
            text: "← Back"
            ink: Theme.linkButtons ? "link" : backMa.containsMouse ? "text" : "textDim"
            // a cell of the grid's tool row speaks as its other keys do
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
        // Page / Discography
        Item {
            id: modeBox
            objectName: "channelModes"
            x: view.ruled ? (topBar.stacked ? -view.rule : layoutTgl.x + view.rule - width)
               : topBar.stacked ? 0 : layoutTgl.x - Theme.gap(12) - width
            y: view.ruled ? (topBar.stacked ? view.cellH - view.rule : 0)
               : topBar.stacked ? topBar.rowH + Theme.gap(6) : Math.round((topBar.rowH - height) / 2)
            visible: view.mode === "page"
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
                        width: implicitWidth; height: view.ruled ? view.cellH : 22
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

    // ---------- the page ----------
    Flickable {
        id: flick
        objectName: "channelPage"
        QQC.ScrollBar.vertical: flickBar
        anchors.top: topBar.bottom
        // in the grid the page runs from rule to frame; its column keeps the page inset, the banner runs past it
        anchors.topMargin: view.ruled ? 0 : Theme.pageHeaderAir
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        anchors.bottomMargin: view.ruled ? 0 : GridUi.padBottom
        anchors.leftMargin: view.ruled ? 0 : GridUi.padLeft; anchors.rightMargin: view.ruled ? 0 : GridUi.padRight
        visible: view.mode === "page" && view.pageMode === "page" && view.error.length === 0
        contentHeight: pageCol.implicitHeight + 20
        clip: true

        Column {
            id: pageCol
            x: view.ruled ? GridUi.padLeft : 0
            width: parent.width - Theme.mainScrollGutter - (view.ruled ? GridUi.padLeft + GridUi.padRight : 0)
            spacing: Theme.gap(18)

            // ---- header: ChannelHeader sits here in Page mode ----
            Item { id: pageSlot; width: parent.width; height: head.height }
            // ---- shelves ----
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
                    readonly property bool people: key === "similar"
                    // songs are rows in every layout; in list and compact every shelf is
                    readonly property bool songRows: layout === "rows"
                    readonly property bool asRows: !people && (songRows || view.layout !== "grid")
                    readonly property bool compact: view.layout === "compact"
                    width: pageCol.width
                    spacing: Theme.gap(8)
                    objectName: "section-" + key

                    // the items behind the rows, for clicks
                    property var items: []
                    ListModel { id: rowsModel }
                    function fill() {
                        const s = view.sectionAt(secCol.key)
                        if (!s) return
                        const n = s.loading ? CP.placeholderCount(s, view.cols, view.layout, view.wideSongs)
                                            : CP.shownCount(s, view.cols, view.layout, view.wideSongs)
                        secCol.items = s.loading ? [] : s.items.slice(0, n)
                        // wide, the songs past the page's five hold their places until they land
                        const pad = secCol.key === "topSongs" && view.detailsPending && view.wideSongs
                                    ? Math.max(0, CP.songsFor(true) - secCol.items.length) : 0
                        CP.applyRows(rowsModel, s.loading ? CP.placeholders(n) : secCol.items.concat(CP.placeholders(pad)))
                    }
                    Component.onCompleted: fill()
                    Connections {
                        target: view
                        function onSectionFilled(k) { if (k === secCol.key) secCol.fill() }
                        function onColsChanged() { secCol.fill() }
                        function onLayoutChanged() { secCol.fill() }
                        function onWideSongsChanged() { secCol.fill() }
                    }

                    Item {
                        width: parent.width
                        height: Theme.sp(24)
                        // `headingRule`: a rule under the heading, inside its height
                        Rectangle {
                            visible: Theme.headingRule > 0
                            anchors.bottom: parent.bottom
                            width: parent.width; height: Theme.headingRule
                            color: Theme.divider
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
                            visible: secCol.hasMore && !secCol.loading
                            text: visible ? "More" : ""
                            ink: Theme.linkButtons ? "link" : moreMa.containsMouse ? "text" : "textDim"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                            MouseArea { id: moreMa; anchors.fill: parent; anchors.margins: -Theme.gap(4)
                                        hoverEnabled: true; onClicked: view.openMore(secCol.key) }
                        }
                    }

                    // songs and episodes: numbered rows across the page, two
                    // columns of them once the page is wide and there are enough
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
                                onQueue: if (sRow.item) Player.addToQueue([sRow.item.track])
                                onOpenArtist: (r) => view.open(r, true)
                            }
                        }
                    }

                    // everything else: the grid's tiles, a row of them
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
                                    duration: cell.model.duration || 0
                                    loading: cell.model.placeholder === true
                                    tipTitle: true
                                    onClicked_: view.activate(cell.item, secCol.items)
                                    onMenu: (sx, sy) => view.menuFor(cell.item, sx, sy)
                                }
                            }
                        }
                    }

                    // Fans might also like: round avatars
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
                                // hover and focus ring the circle, as a round control's face would; no card behind it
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
    // in the grid: the scrollbar's column ruled off from the page
    Rectangle {
        visible: view.ruled && flick.visible
        x: parent.width - Theme.mainScrollGutter - view.rule
        y: flick.y
        width: view.rule; height: Math.max(0, parent.height - y)
        color: view.ruleColour
    }
    MScrollBar { readonly property string themeScope: "channel.pageScrollbar"; readonly property string themeLabel: "Page scrollbar"; id: flickBar; scroller: flick; mainWindow: true }

    // ---------- Discography: the whole discography as one list ----------
    ChannelDiscography {
        id: disco
        objectName: "channelDiscography"
        anchors.top: topBar.bottom
        // in the grid it runs from rule to frame and keeps the page inset inside (ChannelDiscography.inset)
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

    // the one header, in whichever mode is shown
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

    // ---------- a More: the whole list ----------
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
        // the layout's other view holds no delegates: it would build and keep a screenful unseen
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
                duration: lcell.model.duration || 0
                loading: lcell.model.placeholder === true
                tipTitle: true
                onClicked_: view.activate(lcell.item, view.listItems)
                onMenu: (sx, sy) => view.menuFor(lcell.item, sx, sy)
            }
        }
    }
    MScrollBar { readonly property string themeScope: "channel.listScrollbar"; readonly property string themeLabel: "List scrollbar"; id: gridBar; scroller: grid; mainWindow: true }
    // the same list as rows, in list and compact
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
        spacing: Theme.gap(2)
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
            onQueue: if (mrow.item) Player.addToQueue([mrow.item.track])
            onOpenArtist: (r) => view.open(r, true)
        }
    }
    MScrollBar { readonly property string themeScope: "channel.rowsScrollbar"; readonly property string themeLabel: "Rows scrollbar"; id: moreBar; scroller: moreList; mainWindow: true }

    WheelScroll { parent: view; target: view.mode === "list" ? (view.layout === "grid" ? grid : moreList) : view.discoShown ? disco.scroller : flick }
}
