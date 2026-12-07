import QtQuick
import QtQuick.Controls as QQC
import ".."
import "../components"
import "../components/skeletonmodel.js" as SkeletonModel
import "../components/attach.js" as Attach
import "../components/downloads.js" as Dl
import "../components/searchmerge.js" as SearchMerge
import "../components/count.js" as Count

// Search results: list / grid / compact layouts under a header of Back, the
// source chips and the LayoutToggle. Model injected from Main.
HostedView {
    id: view
    // a container scope: everything on the page
    readonly property string themeScope: "search"
    property var model: null
    property var contextMenu: null
    property var trackMenu: null    // shared Main.openTrackMenu(t, sx, sy)
    property string layout: "list"
    property bool loadingMore: false
    property bool searching: false
    // merged-search source filter: [{id,name}] incl. {id:"youtube"}; the chip
    // row shows only when >1 source exists. The owner builds the model for the
    // chosen source, so rows never hide in place.
    property var sources: [{ id: "youtube", name: "YouTube" }]
    property string sourceFilter: "all"
    readonly property int gridCols: grid.gcols
    // contentY per filter, so a chip and back returns to where it was
    property var scrollMemo: ({})
    function resetScroll() { scrollMemo = {} }
    // ViewHost: the chip and the place; the results live in Main's model
    property bool restoring: false
    property real restoreY: NaN
    function snapshot() { const v = layout === "grid" ? grid : list
                          return ({ filter: sourceFilter, memo: scrollMemo, y: v.contentY - v.originY }) }
    function restore(k) { restoring = true; sourceFilter = k.filter; restoring = false; scrollMemo = k.memo; restoreY = k.y }
    function settle() {
        if (isNaN(restoreY)) return true
        const v = layout === "grid" ? grid : list
        if (v.count > 0 && v.contentHeight <= 0) return false
        v.contentY = v.originY + Math.min(restoreY, Math.max(0, v.contentHeight - v.height))
        restoreY = NaN
        return true
    }
    function pickFilter(id) {
        if (id === sourceFilter) return
        const v = layout === "grid" ? grid : list
        scrollMemo[sourceFilter] = v.contentY - v.originY
        sourceFilter = id   // the owner rebuilds the model synchronously
        Qt.callLater(restoreScroll)
    }
    function restoreScroll() {
        const v = layout === "grid" ? grid : list
        const want = scrollMemo[sourceFilter] || 0
        const max = Math.max(0, v.contentHeight - v.height)
        v.contentY = v.originY + Math.min(want, max)
    }

    signal needMore()
    signal changeLayout(string mode)
    signal back()

    // placeholders needed to fill THIS view's viewport in the current layout
    // (shared math: grid counts always complete their rows)
    function placeholderCount() {
        return SkeletonModel.fillCount(layout, width, height, GridUi.growth,
                                     grid.gcols, grid.cellHeight)
    }

    // If a page of results doesn't overflow the viewport there's nothing to
    // scroll AND atYEnd never changes — keep fetching until it overflows.
    function maybeFillViewport() {
        if (view.searching || view.loadingMore) return
        const v = view.layout === "grid" ? grid : list
        if (v.count > 0 && v.contentHeight > 0 && v.contentHeight <= v.height)
            view.needMore()
    }
    onLoadingMoreChanged: if (!loadingMore) Qt.callLater(maybeFillViewport)

    // album: a YouTube Music album row's page and header, or null
    signal openPlaylist(string playlistId, string title, var album)
    signal playlistMenu(string playlistId, string title, var album, real sceneX, real sceneY, var creator)
    signal creatorMenu(var ref, real sceneX, real sceneY)

    function trackOf(m) {
        const t = { id: m.vid, title: m.title, channel: m.channel,
                    duration: m.duration, thumbnail: m.thumbnail,
                    source: m.src || "youtube",    // routes stream resolve by source
                    isPlaylist: m.isPlaylist === true }
        if (SearchMerge.isChannelRow(m)) return { isChannel: true, id: m.channelId, title: m.title }
        // a playlist row's albumId is its YouTube Music album page
        if (t.isPlaylist) {
            if (m.albumId) t.album = { browseId: m.albumId, artist: m.channel, kind: m.kind, year: m.year }
            if (m.channelId) t.channelId = m.channelId
            return t
        }
        // a YouTube Music song's album: adding it to the library tags it with these
        if (m.album) {
            t.album = m.album
            if (m.albumId) t.albumId = m.albumId
            if (m.year) t.year = m.year
            if (m.artists) t.artists = m.artists.split("\n")
        }
        return SkeletonModel.withIds(t, m)
    }
    function fmtDur(s) {
        if (!s) return ""
        const m = Math.floor(s / 60)
        return m + ":" + (Math.floor(s % 60) < 10 ? "0" : "") + Math.floor(s % 60)
    }
    function activate(t, mouseButton, sceneX, sceneY) {
        if (t.isChannel) {
            const ref = { id: t.id, name: t.title }
            if (mouseButton === Qt.RightButton) view.creatorMenu(ref, sceneX, sceneY)
            else CreatorNav.openCreator(ref)
            return
        }
        if (t.isPlaylist) {   // playlist result: open it, or its own menu
            if (mouseButton === Qt.RightButton)
                view.playlistMenu(t.id, t.title, t.album || null, sceneX, sceneY, { channelId: t.channelId || "", channel: t.channel })
            else view.openPlaylist(t.id, t.title, t.album || null)
            return
        }
        if (mouseButton === Qt.RightButton) {
            if (view.trackMenu) view.trackMenu(t, sceneX, sceneY)
        } else {
            Player.playTrackData(t)   // radio off, queue reset
        }
    }

    // headerGrid: the head's rows are rows of the window's grid and the content butts its rules
    readonly property bool ruled: Theme.headerGrid
    readonly property real rule: Theme.gridRule
    // pageTitle: the page's name in a box over the layout bar
    PageTitleBox {
        id: searchTitle
        readonly property string themeScope: "search.pageTitle"
        readonly property string themeLabel: "Page title"
        visible: Theme.pageTitle
        z: view.ruled ? 1 : 0
        width: parent.width
        text: qsTr("Search")
    }
    // --- layout bar ---
    Item {
        id: layoutBar
        objectName: "pageHeader"
        z: view.ruled ? 1 : 0
        readonly property real cellH: Theme.ctl(26) + 2 * view.rule
        // Measured from the page's own edge, not the page inset: the two name
        // the same visible edge, so adding them moves the block twice. It
        // follows the content column, as Home's does.
        readonly property int availW: Math.max(0, parent.width - Theme.inset("pageHeader", "left")
                                                              - Theme.inset("pageHeader", "right"))
        readonly property int colW: view.layout === "grid" ? availW : GridUi.listW(availW)
        y: view.ruled ? (Theme.pageTitle ? searchTitle.height : 0)
                     : (Theme.pageTitle ? searchTitle.height : 0) + Theme.pageHeaderAir
        // on the text axis: the page's width, Back's first ink and the layout keys' last on it
        readonly property bool onAxis: !view.ruled && Theme.textAxis > 0
        x: view.ruled || onAxis ? 0 : Theme.inset("pageHeader", "left") + Math.round((availW - colW) / 2)
        width: view.ruled || onAxis ? view.width : colW
        // its tallest control
        height: view.ruled ? cellH : Math.max(backBtn.height, sourceChips.visible ? sourceChips.height : 0, searchLayoutTgl.height)
        // in the grid: its rules, Back a cell
        Rectangle { visible: view.ruled && !Theme.pageTitle; width: parent.width; height: view.rule; color: Theme.roleColour(Theme.scoped("border", layoutBar)) }
        Rectangle { visible: view.ruled; x: -view.rule; y: parent.height - view.rule; width: parent.width + 2 * view.rule; height: view.rule
                    color: Theme.roleColour(Theme.scoped("border", layoutBar)) }
        Surface {
            id: backCell
            visible: view.ruled
            // over the chip row, which runs under the rule they share
            z: view.ruled ? 1 : 0
            x: -view.rule
            width: visible ? backBtn.implicitWidth + 2 * Theme.ctl(9) + 2 * view.rule : 0
            height: layoutBar.cellH
            role: visible ? Theme.faceOf("button", backMa.containsMouse, backMa.pressed) : ""
            borderWidth: visible ? view.rule : 0
            borderRole: "border"
        }
        InkText {
            id: backBtn
            x: view.ruled ? Theme.ctl(9) : layoutBar.onAxis ? Theme.textAxis - Theme.inkLead(text, font.family, font.weight, font.pixelSize) : 0
            objectName: "searchBack"
            readonly property string themeScope: "search.back"
            readonly property string themeLabel: "Back"
            z: view.ruled ? 1 : 0
            anchors.verticalCenter: parent.verticalCenter
            text: "← Back"
            ink: backMa.containsMouse ? "text" : "textDim"
            // a cell of the grid's tool row speaks as its other keys do
            step: view.ruled && Theme.typeOn ? "label@12" : ""
            font { pixelSize: Theme.fs(12, view.ruled ? "label" : ""); family: Theme.fontFamily
                   weight: view.ruled ? Theme.fw(Font.Normal, "label@12") : Font.Normal }
            MouseArea { id: backMa; anchors.fill: parent; hoverEnabled: true
                        onClicked: view.back() }
        }
        // source filter chips (merged search), only for more than one source: Home's chip bar
        ChipBar {
            id: sourceChips
            objectName: "sourceChips"
            anchors.left: view.ruled ? backCell.right : backBtn.right
            anchors.leftMargin: view.ruled && Theme.chipSeparator === "none" ? -view.rule : Theme.gap(12)
            anchors.right: searchLayoutTgl.left
            anchors.rightMargin: view.ruled && Theme.chipSeparator === "none" ? -view.rule : Theme.gap(8)
            anchors.verticalCenter: parent.verticalCenter
            height: view.ruled ? layoutBar.cellH : 26
            visible: view.sources.length > 1
            ruled: view.ruled
            chipScope: "search.chips"
            trackScope: "search.chipTrack"
            model: view.sources.length > 1 ? [{ id: "all", name: qsTr("All") }].concat(view.sources) : []
            chip: SelectTab {
                id: srcChip
                required property int index
                required property var modelData
                style: Theme.chips
                label: modelData.name
                active: view.sourceFilter === modelData.id
                hover: srcMa.containsMouse; pressed: srcMa.pressed
                fontSize: 11
                // the last runs to the bar's end in the grid, as Home's does
                fillTo: view.ruled && index === sourceChips.count - 1 ? sourceChips.width - sourceChips.row.x : -1
                fillAll: true
                width: implicitWidth + fillStretch
                height: sourceChips.height
                MouseArea { id: srcMa; anchors.fill: parent; hoverEnabled: true
                            onClicked: view.pickFilter(srcChip.modelData.id) }
            }
        }
        LayoutToggle {
            id: searchLayoutTgl
            themeScope: "search.layout"
            anchors.right: parent.right
            anchors.rightMargin: view.ruled ? -view.rule : layoutBar.onAxis ? Theme.textAxisEnd - inkR : 0
            anchors.verticalCenter: parent.verticalCenter
            cellH: view.ruled ? layoutBar.cellH : 0
            z: view.ruled ? 1 : 0
            layout: view.layout
            onChanged_: (mode) => view.changeLayout(mode)
        }
    }

    // --- list / compact ---
    ListView {
        id: list
        QQC.ScrollBar.vertical: listBar
        // The header sits at negative content y (originY = -headerHeight), so the top
        // is originY, not 0. When originY moves, hold the top only if already at the top;
        // otherwise leave contentY alone. `atTop` derives from contentY because the wheel
        // sets it directly without starting a movement.
        property bool atTop: true
        onContentYChanged: atTop = contentY <= originY + 1
        function toTop() {
            if (!visible || moving || dragging) return
            if (atTop || contentY < originY) contentY = originY
        }
        onVisibleChanged: toTop()
        onOriginYChanged: toTop()
        onContentHeightChanged: toTop()
        anchors.top: layoutBar.bottom
        anchors.topMargin: view.ruled ? 0 : Theme.pageHeaderAir
        anchors.bottom: parent.bottom
        anchors.bottomMargin: view.ruled ? 0 : GridUi.padBottom
        // held to a column and centred; the view carries the wheel handler
        // in the grid: from under the frame to the scrollbar's column
        width: view.ruled ? parent.width + view.rule : GridUi.listWidth(parent.width)
        x: view.ruled ? -view.rule : GridUi.listX(parent.width)
        visible: view.layout !== "grid"
        // the layout's other view holds no delegates: it would build and keep a screenful unseen
        model: view.layout !== "grid" ? view.model : null
        clip: true
        spacing: Theme.gap(2) - Theme.rowLead
        onAtYEndChanged: if (atYEnd && count > 0 && !view.searching) view.needMore()
        onCountChanged: Qt.callLater(view.maybeFillViewport)
        onHeightChanged: { toTop(); Qt.callLater(view.maybeFillViewport) }
        reuseItems: true
        cacheBuffer: 400
        // model corrections must animate, not pop: excess placeholders fade
        // out, appended pages fade in, shifted rows slide
        remove: Transition { enabled: Theme.fades; NumberAnimation { property: "opacity"; to: 0; duration: 150 } }
        add: AddFade {}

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
            id: row
            required property int index
            required property var model
            width: Math.max(0, list.width - Theme.mainScrollGutter)
            height: Theme.sp(list.compact ? 26 : GridUi.rowH(width)) + Theme.rowLead
            radius: (Theme.radii.row < 0 ? height / 2 : Theme.radii.row)
            readonly property string themeElement: "listRow"
            readonly property string themeScope: "row"
            HoverMark { on: ma.containsMouse; line: list.compact ? cTitle : sTitle }
            role: ma.containsMouse ? (ma.pressed ? "hoverPress" : "hover") : ""
            borderWidth: Theme.stateEdges ? 1 : 0
            borderRole: Theme.stateEdges ? Theme.stateEdgeOf(role, row) : ""
            borderKept: Theme.stateEdgeFill && Theme.stateFillOf(row).length > 0
            readonly property bool faced: Theme.rowFaced
            onFacedChanged: Attach.sync(row, faced, "RowFace.qml", "rowFace")
            Component.onCompleted: Attach.sync(row, faced, "RowFace.qml", "rowFace")

            // list: thumb + two-line info + duration; compact: single line
            Row {
                anchors.fill: parent
                // The inset is the list row's padding; the compact row trims it by
                // what it always sat tighter by, and never past the edge.
                anchors.topMargin: Theme.rowPad("top", list.compact)
                anchors.bottomMargin: Theme.rowPad("bottom", list.compact)
                anchors.leftMargin: Theme.inset("row", "left") + (list.compact ? 2 : 0)
                // a right-aligned value needs more air than a filled block
                anchors.rightMargin: Theme.rowInset("right", list.compact ? 8 : 0)
                spacing: list.compact ? 8 : 10

                Skeleton {
                    picture: rowImg
                    visible: !list.compact
                    width: GridUi.rowThumbW(row.width)
                    height: Math.round(width * 9 / 16); radius: Theme.radii.small
                    anchors.verticalCenter: parent.verticalCenter
                    shimmer: row.model.placeholder === true
                    Image { id: rowImg; anchors.fill: parent
                            // see MediaTile: not fetched while the page is hidden, and
                            // kept once it has been shown
                            property bool everShown: false
                            onVisibleChanged: if (visible) everShown = true
                            Component.onCompleted: if (visible) everShown = true
                            source: !(visible || everShown) ? "" : GridUi.art(row.model.thumbnail, visible, parent); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
                            fillMode: Image.PreserveAspectCrop; asynchronous: true
                            sourceSize: GridUi.cellPictures ? GridUi.decodeSize(width, height, Screen.devicePixelRatio, GridUi.rowPx) : Qt.size(GridUi.rowPx, 0)
                            opacity: status === Image.Ready || GridUi.held(status, implicitWidth) ? 1 : 0; Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } } }
                }

                // list layout: stacked title / channel (placeholder rows morph)
                Column {
                    visible: !list.compact
                    width: Math.max(0, parent.width - GridUi.rowThumbW(row.width)
                                 - 10 - srchDur.width - 10)
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(2)
                    SkeletonText { id: sTitle; width: parent.width; text: row.model.title; ink: "text"
                                   hoverSource: ma
                                   loading: row.model.placeholder === true
                                   placeholderWidth: Theme.sp(180 + ((row.index * 53) % 260)); barHeight: 13
                                   step: Theme.typeOn ? "rowTitle@13" : ""; font { pixelSize: Theme.fs(13, "rowTitle"); weight: Theme.fw(Theme.weightMedium, "rowTitle@13"); family: Theme.fontFamily } }
                    SkeletonText { id: sMeta; width: parent.width
                                   onTextChanged: function() { Dl.pulse(row, sMeta.text) }
                                   Component.onCompleted: if (text.charAt(0) === "\u2060") Dl.pulse(row, text)
                                   // views and age come down with every result
                                   text: (row.model.isPlaylist ? "" : Downloads.prefix(row.model.vid)) + row.model.channel
                                         + SkeletonModel.albumPart(row.model)
                                         + (row.model.views ? " · " + row.model.views : "")
                                         + (row.model.age ? " · " + row.model.age : "")
                                   ink: "textDim"
                                   hoverSource: ma
                                   loading: row.model.placeholder === true
                                   placeholderWidth: Theme.sp(160 + ((row.index * 29) % 60)); barHeight: 11
                                   step: Theme.typeOn ? "rowMeta@11" : ""; font { pixelSize: Theme.fs(11, "rowMeta"); family: Theme.fontFamily } }
                }
                Column {
                    id: srchDur
                    visible: !list.compact
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: 1
                    SkeletonValue {   // duration / count: morphs, never marquees
                        anchors.right: parent.right
                        width: Math.max(Theme.sp(44), textW)
                        alignRight: true
                        text: row.model.placeholder === true ? ""
                              : (!row.model.isPlaylist || row.model.duration > 0 ? view.fmtDur(row.model.duration)
                                 : row.model.videoCount > 0 ? Count.of(row.model.videoCount, "video")
                                 : SkeletonModel.playlistLabel(row.model, false))
                        loading: row.model.placeholder === true
                        placeholderWidth: 30; barHeight: 11
                        color: Theme.textSoft
                        font { pixelSize: Theme.fs(11); family: Theme.fontFamily; features: Theme.figures }
                    }
                    // source badge for non-YouTube (plugin) results
                    InkText {
                        anchors.right: parent.right
                        visible: (row.model.src || "youtube") !== "youtube"
                        text: row.model.src || ""
                        ink: "highlight"
                        font { pixelSize: Theme.fs(9); family: Theme.fontFamily }
                    }
                }

                // compact: title flexes into whatever the meta doesn't need;
                // when tight the META shrinks first, title keeps >=80px
                SkeletonText {
                    id: cTitle
                    visible: list.compact
                    anchors.verticalCenter: parent.verticalCenter
                    width: Math.max(0, Math.min(implicitWidth,
                           Math.max(80, parent.width - parent.spacing - cMeta.implicitWidth)))
                    text: row.model.title; ink: "text"
                    hoverSource: ma
                    loading: row.model.placeholder === true
                    // container width is invisible and already final when the
                    // morph measures (one tick after the flip) — safe to morph,
                    // same as HomeView's hcTitle and PlaylistView's pcTitle
                    placeholderWidth: Theme.sp(170 + ((row.index * 37) % 200)); barHeight: 13
                    step: Theme.typeOn ? "rowTitle@13" : ""; font { pixelSize: Theme.fs(13, "rowTitle"); weight: Theme.fw(Theme.weightMedium, "rowTitle@13"); family: Theme.fontFamily }
                }
                SkeletonText {
                    id: cMeta
                    // inline bar pair with the title, as HomeView and
                    // PlaylistView do. Both bars must morph: with morph off on
                    // the title its element width snaps while the meta's x
                    // follows it, which reads as the compact list jumping.
                    visible: list.compact
                    anchors.baseline: cTitle.baseline
                    width: Math.max(0, parent.width - parent.spacing - cTitle.width)
                    text: row.model.isPlaylist
                          ? row.model.channel + " · " + SkeletonModel.playlistLabel(row.model, false)
                            + (row.model.duration > 0 ? " · " + view.fmtDur(row.model.duration) : "")
                          : Downloads.prefix(row.model.vid) + row.model.channel
                            + SkeletonModel.albumPart(row.model)
                            + (row.model.duration > 0 ? " · " + view.fmtDur(row.model.duration) : "")
                    onTextChanged: function() { Dl.pulse(row, cMeta.text) }
                    Component.onCompleted: if (text.charAt(0) === "\u2060") Dl.pulse(row, text)
                    ink: "textDim"
                    hoverSource: ma
                    loading: row.model.placeholder === true
                    // varied: a constant width resolves every row in lockstep
                    placeholderWidth: Theme.sp(70 + ((row.index * 29) % 60)); barHeight: 11
                    step: Theme.typeOn ? "rowMeta@11" : ""; font { pixelSize: Theme.fs(11, "rowMeta"); family: Theme.fontFamily }
                }
            }

            MouseArea {
                id: ma
                anchors.fill: parent
                hoverEnabled: true
                onContainsMouseChanged: if (containsMouse) SponsorBlock.hover(row.model.isPlaylist ? "" : row.model.vid)
                onPressed: SponsorBlock.press(row.model.isPlaylist ? "" : row.model.vid)
                acceptedButtons: Qt.LeftButton | Qt.RightButton
                onClicked: (m) => {
                    if (row.model.placeholder === true) return
                    const p = ma.mapToItem(null, m.x, m.y)
                    view.activate(view.trackOf(row.model), m.button, p.x, p.y)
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
                 readonly property string themeScope: "search.listScrollbar"
                 readonly property string themeLabel: "Results scrollbar" }

    // --- grid (cells at least 160px wide, 16:9 thumbs) ---
    GridView {
        id: grid
        QQC.ScrollBar.vertical: gridBar
        // The header sits at negative content y (originY = -headerHeight), so the top
        // is originY, not 0. When originY moves, hold the top only if already at the top;
        // otherwise leave contentY alone. `atTop` derives from contentY because the wheel
        // sets it directly without starting a movement.
        property bool atTop: true
        onContentYChanged: atTop = contentY <= originY + 1
        function toTop() {
            if (!visible || moving || dragging) return
            if (atTop || contentY < originY) contentY = originY
        }
        onVisibleChanged: toTop()
        onOriginYChanged: toTop()
        onContentHeightChanged: toTop()
        anchors.top: layoutBar.bottom
        anchors.topMargin: view.ruled ? -view.rule : Theme.pageHeaderAir
        anchors.bottom: parent.bottom
        anchors.bottomMargin: view.ruled ? 0 : GridUi.padBottom
        // x, not an anchor: an anchor taken away mid-run leaves x where it last put it
        x: view.ruled ? -view.rule : Math.round((parent.width - width) / 2)
        readonly property int availW: view.ruled ? parent.width - Theme.mainScrollGutter
                                                : parent.width - GridUi.padX - Theme.mainScrollGutter
        readonly property int gcols: GridUi.colsFor(availW, GridUi.growth)
        cellWidth: GridUi.cellWFor(availW, GridUi.growth)
        readonly property int slack: GridUi.slackOf(availW, gcols, cellWidth)
        // the whole box, not gcols * cellWidth: the slack is handed out per
        // column below, so an exact-fit width would only move the right edge
        width: availW + Theme.mainScrollGutter
        visible: view.layout === "grid"
        model: view.layout === "grid" ? view.model : null
        clip: true
        onAtYEndChanged: if (atYEnd && count > 0 && !view.searching) view.needMore()
        onCountChanged: Qt.callLater(view.maybeFillViewport)
        onHeightChanged: { toTop(); Qt.callLater(view.maybeFillViewport) }
        reuseItems: true
        cacheBuffer: 400
        remove: Transition { enabled: Theme.fades; NumberAnimation { property: "opacity"; to: 0; duration: 150 } }
        add: AddFade {}

        // scaled fixed-design text block — see HomeView's recGrid
        cellHeight: GridUi.cellHFor(cellWidth)

        delegate: Item {
            // A pooled delegate keeps what the remove transition left on it: that
            // transition fades opacity to 0, the item is pooled still at 0, and a
            // reused item is not an added one — so the add transition never runs
            // and the card comes back invisible, text and all.
            // Hidden while pooled: a culled delegate still reads visible, and its skeletons
            // would keep the shimmer clock running at 60 fps.
            GridView.onPooled: visible = false
            GridView.onReused: { visible = true; opacity = 1 }
            id: cell
            required property int index
            readonly property real slackX: GridUi.slackX(index % grid.gcols, grid.slack)
            required property var model
            width: grid.cellWidth
            height: grid.cellHeight

            MediaTile {
                videoId: cell.model.isPlaylist ? "" : (cell.model.vid || "")
                selected: !cell.model.isPlaylist && PlayerState.hasTrack && PlayerState.currentTrack.id === cell.model.vid
                anchors.fill: parent
                anchors.leftMargin: Theme.cardPadL; anchors.rightMargin: Theme.cardPadR
                anchors.bottomMargin: Theme.cardPadB
                // The floor's leftover pixels, one per column in the gap (GridUi.slackX). A
                // Translate, not margins: margins relaid the tile every drag step (120 frames over
                // 33ms became 440); a transform only changes the node's matrix.
                transform: Translate { x: cell.slackX }
                title_: cell.model.title
                // a playlist has no runtime to badge, so its count stays in
                // the meta line where the duration would be
                meta_: cell.model.isPlaylist
                       ? cell.model.channel + " · " + SkeletonModel.playlistLabel(cell.model, true)
                       : cell.model.channel + SkeletonModel.albumPart(cell.model)
                art: cell.model.thumbnail || ""
                duration: cell.model.duration || 0
                loading: cell.model.placeholder === true
                tipTitle: true
                // activate() takes the button, so both routes go through it
                onClicked_: (sx, sy) => view.activate(view.trackOf(cell.model), Qt.LeftButton, sx, sy)
                onMenu: (sx, sy) => view.activate(view.trackOf(cell.model), Qt.RightButton, sx, sy)
            }
        }
    }
    MScrollBar { id: gridBar; scroller: grid; mainWindow: true
                 readonly property string themeScope: "search.gridScrollbar"
                 readonly property string themeLabel: "Results grid scrollbar" }

    EmptyNote {
        readonly property string themeScope: "search.empty"
        readonly property string themeLabel: "No results"
        area: centred ? view : view.layout === "grid" ? grid : list
        visible: !view.searching && (view.layout === "grid" ? grid.count : list.count) === 0
        text: "no results"
    }

    // ONE handler, on the view rather than inside a list: a handler that
    // fills a column-width list only takes the wheel while the pointer is
    // over the rows, and the margin beside them is most of a wide window.
    WheelScroll { parent: view; target: view.layout === "grid" ? grid : list }

}
