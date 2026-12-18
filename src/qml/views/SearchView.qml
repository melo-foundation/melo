import QtQuick
import QtQuick.Controls as QQC
import ".."
import "../components"
import "../components/skeletonmodel.js" as SkeletonModel
import "../components/attach.js" as Attach
import "../components/downloads.js" as Dl
import "../components/searchmerge.js" as SearchMerge
import "../components/names.js" as Names
import "../components/count.js" as Count

HostedView {
    id: view
    readonly property string themeScope: "search"
    property var model: null
    property var contextMenu: null
    property var trackMenu: null
    property string layout: "list"
    property bool loadingMore: false
    property bool searching: false
    property var sources: [{ id: "youtube", name: "YouTube" }]
    property string sourceFilter: "all"
    readonly property int gridCols: grid.gcols
    property var scrollMemo: ({})
    function resetScroll() { scrollMemo = {} }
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
        sourceFilter = id
        Qt.callLater(restoreScroll)
    }
    function restoreScroll() {
        const v = layout === "grid" ? grid : list
        const want = scrollMemo[sourceFilter] || 0
        const max = Math.max(0, v.contentHeight - v.height)
        v.contentY = v.originY + Math.min(want, max)
    }

    signal needMore()
    signal sourceFix(string sourceId, string fix)
    property var notices: ({})
    property string skipLine: ""
    readonly property var notice: sourceFilter !== "all" ? (notices ? (notices[sourceFilter] || null) : null)
                                  : skipLine ? ({ text: skipLine, fix: "filters" }) : null
    property string pastedLine: ""
    signal changeLayout(string mode)
    signal back()

    function placeholderCount() {
        return SkeletonModel.fillCount(layout, width, height, GridUi.growth,
                                     grid.gcols, grid.cellHeight)
    }

    function maybeFillViewport() {
        if (view.searching || view.loadingMore) return
        const v = view.layout === "grid" ? grid : list
        if (v.count > 0 && v.contentHeight > 0 && v.contentHeight <= v.height)
            view.needMore()
    }
    onLoadingMoreChanged: if (!loadingMore) Qt.callLater(maybeFillViewport)

    signal openPlaylist(string playlistId, string title, var album)
    signal playlistMenu(string playlistId, string title, var album, real sceneX, real sceneY, var creator)
    signal creatorMenu(var ref, real sceneX, real sceneY)

    property var presses: Names.shownPresses()
    function applyShown(changes) { Names.takeShown(presses, changes, rowShown) }
    function rowPress(id, down) { Names.rowPress(presses, id, down, rowShown) }
    signal rowShown(var changes)

    function trackOf(m) {
        const t = { id: m.vid, title: m.title, channel: m.channel,
                    duration: m.duration, thumbnail: m.thumbnail,
                    source: m.src || "youtube",
                    pageUrl: m.pageUrl || "", privateLink: m.privateLink === true, songId: m.songId || "",
                    live: m.live === true,
                    isPlaylist: m.isPlaylist === true }
        if (SearchMerge.isChannelRow(m)) return { isChannel: true, id: m.channelId, title: m.title }
        if (t.isPlaylist) {
            if (m.albumId) t.album = { browseId: m.albumId, artist: m.channel, kind: m.kind, year: m.year }
            if (m.channelId) t.channelId = m.channelId
            return t
        }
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
        if (t.isPlaylist) {
            if (mouseButton === Qt.RightButton)
                view.playlistMenu(t.id, t.title, t.album || null, sceneX, sceneY, { channelId: t.channelId || "", channel: t.channel })
            else view.openPlaylist(t.id, t.title, t.album || null)
            return
        }
        if (mouseButton === Qt.RightButton) {
            if (view.trackMenu) view.trackMenu(t, sceneX, sceneY)
        } else {
            Player.playTrackData(Names.playerTrack(t))
        }
    }

    readonly property bool ruled: Theme.headerGrid
    readonly property real rule: Theme.gridRule
    PageTitleBox {
        id: searchTitle
        readonly property string themeScope: "search.pageTitle"
        readonly property string themeLabel: "Page title"
        visible: Theme.pageTitle
        z: view.ruled ? 1 : 0
        width: parent.width
        text: qsTr("Search")
    }
    Item {
        id: layoutBar
        objectName: "pageHeader"
        z: view.ruled ? 1 : 0
        readonly property real cellH: Theme.ctl(26) + 2 * view.rule
        readonly property int availW: Math.max(0, parent.width - Theme.inset("pageHeader", "left")
                                                              - Theme.inset("pageHeader", "right"))
        readonly property int colW: view.layout === "grid" ? availW : GridUi.listW(availW)
        y: view.ruled ? (Theme.pageTitle ? searchTitle.height : 0)
                     : (Theme.pageTitle ? searchTitle.height : 0) + Theme.pageHeaderAir
        readonly property bool onAxis: !view.ruled && Theme.textAxis > 0
        x: view.ruled || onAxis ? 0 : Theme.inset("pageHeader", "left") + Math.round((availW - colW) / 2)
        width: view.ruled || onAxis ? view.width : colW
        height: view.ruled ? cellH : Math.max(backBtn.height, sourceChips.visible ? sourceChips.height : 0, searchLayoutTgl.height)
        Rectangle { visible: view.ruled && !Theme.pageTitle; width: parent.width; height: view.rule; color: Theme.roleColour(Theme.scoped("border", layoutBar)) }
        Rectangle { visible: view.ruled; x: -view.rule; y: parent.height - view.rule; width: parent.width + 2 * view.rule; height: view.rule
                    color: Theme.roleColour(Theme.scoped("border", layoutBar)) }
        Surface {
            id: backCell
            visible: view.ruled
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
            text: Theme.mark("back") + " " + qsTr("Back")
            ink: backMa.containsMouse ? "text" : "textDim"
            step: view.ruled && Theme.typeOn ? "label@12" : ""
            font { pixelSize: Theme.fs(12, view.ruled ? "label" : ""); family: Theme.fontFamily
                   weight: view.ruled ? Theme.fw(Font.Normal, "label@12") : Font.Normal }
            MouseArea { id: backMa; anchors.fill: parent; hoverEnabled: true
                        onClicked: view.back() }
        }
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

    readonly property int resultCount: layout === "grid" ? grid.count : list.count
    InlineError {
        id: sourceNotice
        objectName: "sourceNotice"
        readonly property string themeScope: "search.sourceError"
        readonly property string themeLabel: "Source error"
        message: view.notice && view.resultCount > 0 ? String(view.notice.text || "") : ""
        actions: !view.notice ? []
               : view.notice.fix === "setup" ? [{ id: "setup", label: qsTr("Set up") }]
               : view.notice.fix === "retry" ? [{ id: "retry", label: qsTr("Retry") }]
               : view.notice.fix === "filters" ? [{ id: "filters", label: qsTr("Clear filters") }] : []
        x: view.layout === "grid" ? grid.x + Theme.cardPadL + (view.ruled ? view.rule : 0)
                                  : list.x + Theme.inset("row", "left") + (view.ruled ? view.rule : 0)
        y: layoutBar.y + layoutBar.height + (view.ruled ? Theme.gap(8) : Theme.pageHeaderAir)
        width: Math.max(0, Math.min(implicitWidth, view.width - x - Theme.mainScrollGutter))
        height: visible ? implicitHeight : 0
        onTriggered: (id) => view.sourceFix(view.sourceFilter, id)
    }
    readonly property real resultsTop: sourceNotice.visible ? sourceNotice.y + sourceNotice.height + Theme.gap(8)
                                                            : layoutBar.y + layoutBar.height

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
        objectName: "searchList"
        y: view.resultsTop + (sourceNotice.visible || view.ruled ? 0 : Theme.pageHeaderAir)
        height: Math.max(0, parent.height - y - (view.ruled ? 0 : GridUi.padBottom))
        width: view.ruled ? parent.width + view.rule : GridUi.listWidth(parent.width)
        x: view.ruled ? -view.rule : GridUi.listX(parent.width)
        visible: view.layout !== "grid"
        model: view.layout !== "grid" ? view.model : null
        clip: true
        spacing: Theme.gap(2) - Theme.rowLead
        onAtYEndChanged: if (atYEnd && count > 0 && !view.searching) view.needMore()
        onCountChanged: Qt.callLater(view.maybeFillViewport)
        onHeightChanged: { toTop(); Qt.callLater(view.maybeFillViewport) }
        reuseItems: true
        cacheBuffer: 400
        remove: Transition { enabled: Theme.fades; NumberAnimation { property: "opacity"; to: 0; duration: 150 } }
        add: AddFade {}

        readonly property bool compact: view.layout === "compact"

        delegate: Surface {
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

            Row {
                anchors.fill: parent
                anchors.topMargin: Theme.rowPad("top", list.compact)
                anchors.bottomMargin: Theme.rowPad("bottom", list.compact)
                anchors.leftMargin: Theme.inset("row", "left") + (list.compact ? 2 : 0)
                                    + (row.model.grouped === true ? Theme.gap(24) : 0)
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
                                 - 10 - srchDur.width - 10)
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(2)
                    SkeletonText { id: sTitle; width: parent.width; text: Names.title(row.model); ink: SkeletonModel.ink(row.model, "text")
                                   hoverSource: ma
                                   loading: row.model.placeholder === true
                                   placeholderWidth: Theme.sp(180 + ((row.index * 53) % 260)); barHeight: 13
                                   step: Theme.typeOn ? "rowTitle@13" : ""; font { pixelSize: Theme.fs(13, "rowTitle"); weight: Theme.fw(Theme.weightMedium, "rowTitle@13"); family: Theme.fontFamily } }
                    SkeletonText { id: sMeta; width: parent.width
                                   onTextChanged: function() { Dl.pulse(row, sMeta.text) }
                                   Component.onCompleted: if (text.charAt(0) === "\u2060") Dl.pulse(row, text)
                                   text: (row.model.isPlaylist ? "" : Downloads.prefix(row.model.vid)) + Names.artist(row.model)
                                         + SkeletonModel.albumPart(row.model)
                                         + (row.model.views ? " · " + row.model.views : "")
                                         + (row.model.age ? " · " + row.model.age : "")
                                   ink: SkeletonModel.ink(row.model, "textDim")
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
                    SkeletonValue {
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
                    InkText {
                        anchors.right: parent.right
                        visible: (row.model.src || "youtube") !== "youtube"
                        text: row.model.src || ""
                        ink: "highlight"
                        font { pixelSize: Theme.fs(9); family: Theme.fontFamily }
                    }
                }

                SkeletonText {
                    id: cTitle
                    visible: list.compact
                    anchors.verticalCenter: parent.verticalCenter
                    width: Math.max(0, Math.min(implicitWidth,
                           Math.max(80, parent.width - parent.spacing - cMeta.implicitWidth)))
                    text: Names.title(row.model); ink: SkeletonModel.ink(row.model, "text")
                    hoverSource: ma
                    loading: row.model.placeholder === true
                    placeholderWidth: Theme.sp(170 + ((row.index * 37) % 200)); barHeight: 13
                    step: Theme.typeOn ? "rowTitle@13" : ""; font { pixelSize: Theme.fs(13, "rowTitle"); weight: Theme.fw(Theme.weightMedium, "rowTitle@13"); family: Theme.fontFamily }
                }
                SkeletonText {
                    id: cMeta
                    visible: list.compact
                    anchors.baseline: cTitle.baseline
                    width: Math.max(0, parent.width - parent.spacing - cTitle.width)
                    text: row.model.isPlaylist
                          ? Names.artist(row.model) + " · " + SkeletonModel.playlistLabel(row.model, false)
                            + (row.model.duration > 0 ? " · " + view.fmtDur(row.model.duration) : "")
                          : Downloads.prefix(row.model.vid) + Names.artist(row.model)
                            + SkeletonModel.albumPart(row.model)
                            + (row.model.duration > 0 ? " · " + view.fmtDur(row.model.duration) : "")
                    onTextChanged: function() { Dl.pulse(row, cMeta.text) }
                    Component.onCompleted: if (text.charAt(0) === "\u2060") Dl.pulse(row, text)
                    ink: SkeletonModel.ink(row.model, "textDim")
                    hoverSource: ma
                    loading: row.model.placeholder === true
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
                onPressedChanged: view.rowPress(row.model.isPlaylist ? "" : row.model.vid, pressed)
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
        objectName: "searchGrid"
        y: view.resultsTop + (sourceNotice.visible ? 0 : view.ruled ? -view.rule : Theme.pageHeaderAir)
        height: Math.max(0, parent.height - y - (view.ruled ? 0 : GridUi.padBottom))
        x: view.ruled ? -view.rule : Math.round((parent.width - width) / 2)
        readonly property int availW: view.ruled ? parent.width - Theme.mainScrollGutter
                                                : parent.width - GridUi.padX - Theme.mainScrollGutter
        readonly property int gcols: GridUi.colsFor(availW, GridUi.growth)
        cellWidth: GridUi.cellWFor(availW, GridUi.growth)
        readonly property int slack: GridUi.slackOf(availW, gcols, cellWidth)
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
                videoId: cell.model.isPlaylist ? "" : (cell.model.vid || "")
                selected: !cell.model.isPlaylist && PlayerState.hasTrack && PlayerState.currentTrack.id === cell.model.vid
                faint: cell.model.playable === false
                anchors.fill: parent
                anchors.leftMargin: Theme.cardPadL; anchors.rightMargin: Theme.cardPadR
                anchors.bottomMargin: Theme.cardPadB
                transform: Translate { x: cell.slackX }
                title_: Names.title(cell.model)
                meta_: cell.model.isPlaylist
                       ? Names.artist(cell.model) + " · " + SkeletonModel.playlistLabel(cell.model, true)
                       : Names.artist(cell.model) + SkeletonModel.albumPart(cell.model)
                art: cell.model.thumbnail || ""
                artSource: GridUi.srcOf(cell.model)
                duration: cell.model.duration || 0
                loading: cell.model.placeholder === true
                tipTitle: true
                onPressed_: (down) => view.rowPress(cell.model.isPlaylist ? "" : cell.model.vid, down)
                onClicked_: (sx, sy) => view.activate(view.trackOf(cell.model), Qt.LeftButton, sx, sy)
                onMenu: (sx, sy) => view.activate(view.trackOf(cell.model), Qt.RightButton, sx, sy)
            }
        }
    }
    MScrollBar { id: gridBar; scroller: grid; mainWindow: true
                 readonly property string themeScope: "search.gridScrollbar"
                 readonly property string themeLabel: "Results grid scrollbar" }

    EmptyNote {
        id: searchEmpty
        readonly property string themeScope: "search.empty"
        readonly property string themeLabel: "No results"
        readonly property string fix: view.notice ? String(view.notice.fix || "") : ""
        lineName: "searchEmptyLine"
        area: view.layout === "grid" ? grid : list
        visible: !view.searching && view.resultCount === 0
        text: view.notice ? String(view.notice.text || "") : view.pastedLine || "no results"
        fault: !!view.notice || !!view.pastedLine
        ink: fault ? "textDim" : "textFaint"
        PushButton {
            objectName: "searchEmpty_" + searchEmpty.fix
            anchors.horizontalCenter: searchEmpty.centred ? parent.horizontalCenter : undefined
            visible: searchEmpty.fix === "setup" || searchEmpty.fix === "retry" || searchEmpty.fix === "filters"
            label: searchEmpty.fix === "setup" ? qsTr("Set up") : searchEmpty.fix === "filters" ? qsTr("Clear filters") : qsTr("Retry")
            onClicked: view.sourceFix(view.sourceFilter, searchEmpty.fix)
        }
    }

    WheelScroll { parent: view; target: view.layout === "grid" ? grid : list }

}
