import QtQuick
import QtQuick.Controls as QQC
import ".."
import "attach.js" as Attach
import "downloads.js" as Dl

// Right-side queue panel:
// page tabs, edge-to-edge 48px rows (64x36 thumbs), right-aligned header
// with icon buttons, AUTOPLAY/SUGGESTIONS section labels when no queue,
// removal via the right-click menu or the row's hover close button.
Rectangle {
    id: panel
    readonly property string themeScope: "queue"
    readonly property Item themeGround: ground
    width: 320
    color: "transparent"   // the ground is the Surface below
    // the main window's panel takes the maximised panel and scrollbar insets
    property bool mainWindow: false
    function ins(side) { return mainWindow ? Theme.mainInset("panel", side) : Theme.inset("panel", side) }
    readonly property real gutter: mainWindow ? Theme.mainScrollGutter : Theme.scrollGutter
    // rows ruled apart (GridUi.listLeads, outside the ruled grid): as far from the panel's left edge
    // as they end from the scrollbar
    readonly property bool leads: GridUi.listLeads && !Theme.headerGrid
    readonly property real lead: leads ? GridUi.listLead() : 0
    readonly property real barLeft: (list.width, listBar.x, listBar.visible ? listBar.mapToItem(list, 0, 0).x : list.width)
    // what the window's shape covers on the right: the grounds run under it,
    // the tabs, buttons, rows and scrollbar stop short of it
    property real cutRight: 0

    // A row sits closer in than the header does (6 against the header's 12)
    // because its thumbnail carries an edge of its own. It keeps that half
    // step as the inset moves.
    readonly property real rowLeft: Math.max(0, panel.ins("left") - Theme.gap(6))

    // The panel's ground as a role, so a theme can blend or adapt it like any
    // other surface rather than only colour it.
    // in the popup it is the window's ground, glass and all;
    // over the main window's page it is a panel, which the master leaves solid
    // false: the window it sits in draws that ground; a second one over it doubles its opacity
    property bool grounded: true
    // thumbnails load while the panel is hidden, so it opens with them drawn
    property bool preload: false
    // every row in the list built, with its thumbnail loaded or failed
    function settled() {
        const rows = list.contentItem.children
        for (let i = 0; i < rows.length; ++i)
            if (rows[i].settled === false) return false
        return true
    }
    Surface { id: ground; anchors.fill: parent; z: -1; role: panel.miniHost ? "window" : "panel"; overBackground: panel.mainWindow
              visible: panel.grounded }
    // the ground's edge band: the rows stop above it
    readonly property real rim: grounded ? Theme.rimOf(ground.r) : 0
    clip: true
    // no corners or outline of its own: the popup and the queue window draw the
    // theme's corners and frame round it

    property var contextMenu: null   // ContextMenu instance from Main
    property var creatorMenu: null   // (track) -> Go to channel and Subscribe entries
    property var menuTail: null      // returns the host's entries, after each row's own
    property var menuHost: null      // the window the rows are in, when not the menu's own
    property bool fullWidth: false   // mini queue popup: spans the bar, no side border

    // the mini popup has no app tab bar, so now playing lives here for it;
    // in full mode it is a main view instead
    property bool miniHost: false
    // A stored panelMode of 2 names a Now playing tab this panel no longer
    // has; map it to Suggestions.
    Component.onCompleted: if (PlayerState.panelMode === 2) PlayerState.panelMode = 0
    readonly property bool hasQueue: Queue.count > 1
    readonly property bool queueMode: hasQueue && PlayerState.panelMode === 1
    // the Queue tab: a queue, or a radio's on its way
    readonly property bool queueTab: hasQueue || Player.radioStarting
    // no rows to scroll or drag
    readonly property bool empty: list.count === 0

    function fmtDur(s) {
        if (!s) return ""
        const m = Math.floor(s / 60)
        return m + ":" + (Math.floor(s % 60) < 10 ? "0" : "") + Math.floor(s % 60)
    }

    // full-window mode: left divider from the view it overlays. In the mini
    // popup (fullWidth) the rounded card shape defines the top edge — no line
    // (a straight line clipped by the rounded corners read as broken).
    Surface { visible: !panel.fullWidth; anchors.left: parent.left
              readonly property string themeScope: "queue.divider"
              readonly property string themeLabel: "Divider"
              width: 1; height: parent.height; role: "divider"; z: 5 }

    // A Row or a Column lays out no hidden child, and the panel starts hidden in the popup
    // under the bar; shown in its own window it would keep those places, the list over the
    // tabs and the tabs on each other. Each showing and each move lays them out again.
    function relayout() {
        const walk = (o) => {
            if (typeof o.forceLayout === "function") o.forceLayout()
            for (let i = 0; i < o.children.length; i++) walk(o.children[i])
        }
        if (visible) walk(panel)
    }
    onVisibleChanged: Qt.callLater(relayout)
    onWindowChanged: Qt.callLater(relayout)
    Column {
        anchors.fill: parent

        // tabs: in the style the theme gives page tabs
        Item {
            readonly property string themeScope: "queue.tabs"
            readonly property string themeLabel: "Queue tabs"
            width: parent.width
            // at least the tabs and a segment track's pad around them
            readonly property real trackPad: Theme.pageTabs === "segment" ? Theme.tabTrackPad : 0
            height: Math.max(Theme.wordRow(Theme.sp(32)), Theme.tabHeight + 2 * trackPad)
            visible: panel.hasQueue || (panel.miniHost && PlayerState.hasTrack) || Player.radioStarting
            Surface { anchors.fill: parent; z: -1; role: "panelHeader" }

            component QTab: SelectTab {
                property int mode: 0
                property string themeScope
                property string themeLabel: label + " tab"
                active: PlayerState.panelMode === mode
                hover: qtHover.hovered; pressed: qtTap.pressed
                style: Theme.pageTabs
                fontSize: 12
                height: line ? parent.height : Theme.tabHeight
                anchors.verticalCenter: parent.verticalCenter
                // handlers, not a MouseArea: a drag past the threshold goes on to the window's move
                HoverHandler { id: qtHover }
                TapHandler { id: qtTap; onTapped: PlayerState.panelMode = parent.mode }
            }
            SegmentTrack { strip: qtabs; style: Theme.pageTabs }
            Row {
                id: qtabs
                anchors.fill: parent
                anchors.rightMargin: panel.cutRight
                // underlined tabs share the strip; filled ones and pills sit
                // at their own width from the left, segments on their track
                readonly property bool full: Theme.pageTabs === "underline"
                readonly property int tabs: panel.queueTab ? 2 : 1
                anchors.leftMargin: full ? 0 : Theme.gap(8) + parent.trackPad
                spacing: (full || Theme.pageTabs === "segment") ? 0 : Theme.gap(2)
                QTab { label: "Suggestions"; themeScope: "queue.suggestions"; mode: 0; width: parent.full ? parent.width / parent.tabs : implicitWidth }
                QTab { label: Player.radioStarting ? "Queue" : "Queue (" + Queue.count + ")"; mode: 1
                       themeScope: "queue.queue"; themeLabel: "Queue tab"
                       visible: panel.queueTab
                       width: !panel.queueTab ? 0 : parent.full ? parent.width / parent.tabs : implicitWidth }
            }
        }

        // queue header: count + icon buttons, right-aligned
        Item {
            readonly property string themeScope: "queue.header"
            readonly property string themeLabel: "Queue header"
            width: parent.width
            height: Theme.wordRow(44)
            visible: panel.queueMode || Player.radioStarting
            Surface { anchors.fill: parent; z: -1; role: "panelHeader" }

            // the panel's own tools: framed icon buttons, the square the theme gives them; words
            // where the theme's tools are words
            component QBtn: Item {
                id: qb
                property string glyph
                property string word
                property string themeScope
                property string themeLabel
                signal clicked()
                readonly property bool words: Theme.toolButtons === "text"
                width: words ? (qbWord.item ? (qbWord.item as TextKey).implicitWidth : 0) : Theme.iconBtn
                height: words ? Theme.wordRow(Theme.iconBtn) : Theme.iconBtn
                Loader {
                    id: qbWord
                    active: qb.words
                    anchors.centerIn: parent
                    sourceComponent: TextKey {
                        word: qb.word
                        ink: qbMa.containsMouse ? "textSoft" : "textDim"
                        hovered: qbMa.containsMouse
                        pressed: qbMa.pressed && qbMa.containsMouse
                    }
                }
                IconButton {
                    visible: !qb.words
                    anchors.centerIn: parent
                    framed: true
                    name: qb.glyph; size: Theme.glyph(14)
                    ink: qbMa.containsMouse ? "text" : "textSoft"
                    hovered: qbMa.containsMouse; pressed: qbMa.pressed
                }
                MouseArea { id: qbMa; anchors.fill: parent; hoverEnabled: true
                            onClicked: qb.clicked() }
            }
            Row {
                anchors.right: parent.right
                anchors.rightMargin: panel.ins("right") + panel.cutRight
                anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.gap(8)
                Skeleton {
                    visible: Player.radioStarting
                    anchors.verticalCenter: parent.verticalCenter
                    width: Theme.sp(40); height: 10; radius: 3
                }
                InkText {
                    readonly property string themeScope: "queue.position"
                    readonly property string themeLabel: "Position"
                    visible: !Player.radioStarting
                    anchors.verticalCenter: parent.verticalCenter
                    text: (Queue.currentIndex + 1) + " / " + Queue.count
                    ink: "textDim"
                    font { pixelSize: Theme.fs(12); family: Theme.fontFamily; features: Theme.figures }
                }
                // a radio's queue comes with more than enough to shuffle
                QBtn { glyph: "shuffle"; word: qsTr("shuffle"); themeScope: "queue.shuffle"; themeLabel: "Shuffle"; visible: Player.radioStarting || Queue.count - Queue.currentIndex > 2
                       onClicked: Player.shuffleQueue() }
                QBtn { glyph: "close"; word: qsTr("clear"); themeScope: "queue.clear"; themeLabel: "Clear queue"; onClicked: Player.clearQueue() }
            }
            Surface { anchors.bottom: parent.bottom; width: parent.width
                      height: 1; role: "button" }
        }

        // YouTube Music's Up next chips: All, Discover and the moods
        Item {
            id: chipBar
            readonly property string themeScope: "queue.suggestions.chips"
            readonly property string themeLabel: "Suggestion chips"
            readonly property var chips: Player.suggestionChips || []
            width: parent.width
            height: Theme.sp(26) + 2 * Theme.gap(6) + (Theme.chips === "segment" ? 2 * Theme.tabTrackPad : 0)
            visible: !panel.queueMode && chips.length > 0
            Surface { anchors.fill: parent; z: -1; role: "panelHeader" }
            Flickable {
                id: chipFlick
                anchors.fill: parent
                anchors.leftMargin: panel.ins("left"); anchors.rightMargin: panel.ins("right") + panel.cutRight
                contentWidth: chipRow.width + 2 * chipTrack.pad
                contentHeight: height
                flickableDirection: Flickable.HorizontalFlick
                boundsBehavior: Flickable.StopAtBounds
                interactive: contentWidth > width
                clip: true
                SegmentTrack { id: chipTrack; strip: chipRow; style: Theme.chips; separator: Theme.chipSeparator }
                Row {
                    id: chipRow
                    x: Theme.chips === "segment" ? chipTrack.pad : 0
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.chipStrip(Theme.gap(6))
                    Repeater {
                        model: chipBar.chips
                        SelectTab {
                            id: qChip
                            required property int index
                            required property var modelData
                            style: Theme.chips
                            label: modelData.label
                            active: index === Player.suggestionChip
                            loading: index === Player.suggestionChipLoading
                            hover: qChipMa.containsMouse; pressed: qChipMa.pressed
                            fontSize: 11
                            width: implicitWidth
                            height: Theme.sp(26)
                            MouseArea { id: qChipMa; anchors.fill: parent; hoverEnabled: true
                                        onClicked: Player.pickSuggestionChip(qChip.index) }
                        }
                    }
                }
            }
        }

        ListView {
            id: list
            QQC.ScrollBar.vertical: listBar
            width: parent.width - panel.cutRight
            height: parent.height - y - panel.rim
            clip: true
            model: panel.queueMode ? Queue : Suggestions
            // no rows: a drag goes through to what is under the list (the queue window's move)
            interactive: count > 0
            // the rows a drag passes slide out of its way; the dragged row
            // itself takes its new slot instantly (no `move` transition) —
            // the handler's offset already carries it across the swap
            displaced: Transition {
                NumberAnimation { properties: "y"; duration: 120; easing.type: Easing.OutCubic }
            }

            // Reaching the end of the QUEUE should extend the mix, same as the
            // playlist view. atYEnd only fires on a change, so short content or
            // sitting at the bottom also has to be handled explicitly.
            function maybeLoadMore() {
                if (count === 0) return
                const more = panel.queueMode ? Player.queueHasMore()
                                             : Player.suggestionsHaveMore()
                if (!more) return
                if (!((contentHeight > 0 && contentHeight <= height) || atYEnd)) return
                if (panel.queueMode) Player.loadMoreQueue()
                else Player.loadMoreSuggestions()
            }
            onAtYEndChanged: if (atYEnd) maybeLoadMore()
            onCountChanged: Qt.callLater(maybeLoadMore)
            WheelScroll { target: list }

            // the next page is coming: say so under the last row
            footer: Item {
                readonly property bool busy: panel.queueMode ? Player.queueLoading
                                                             : (Player.suggestionsLoading && list.count > 0)
                width: list.width - panel.gutter
                height: busy ? 44 : 0
                Spinner { anchors.centerIn: parent; running: parent.busy; implicitWidth: 18 }
            }

            // AUTOPLAY / SUGGESTIONS section labels — only when no queue
            section.property: (!panel.queueMode && !panel.hasQueue) ? "isAutoplay" : ""
            section.criteria: ViewSection.FullString
            section.delegate: Item {
                width: list.width - panel.gutter
                height: Theme.sp(26)
                // the header rows of a panel with no queue: what the tab strip
                // is once there is one
                Surface { anchors.fill: parent; z: -1; role: "panelHeader" }
                InkText {
                    anchors.left: parent.left; anchors.bottom: parent.bottom
                    anchors.leftMargin: panel.ins("left"); anchors.bottomMargin: Theme.gap(4)
                    text: section === "true" ? "AUTOPLAY" : "SUGGESTIONS"
                    ink: "textFaint"
                    font { pixelSize: Theme.fs(11); weight: Theme.weightBold
                           family: Theme.fontFamily; letterSpacing: 0.5 }
                }
            }

            delegate: Surface {
                id: row
                required property int index
                required property var model
                readonly property bool autoplayItem: !panel.queueMode && !panel.hasQueue
                                                     && (model.isAutoplay === true)
                width: panel.leads ? Math.max(0, panel.barLeft - 2 * panel.lead) : list.width - panel.gutter
                height: 48
                // a dragged row rides above its neighbours and follows the
                // cursor; the rows it passes settle into place behind it
                property bool dragging: false
                property real dragOffset: 0
                z: dragging ? 2 : 0
                // ListView places its rows' x itself: the lead is a translation
                transform: Translate { x: panel.lead; y: row.dragOffset }
                readonly property bool sel: dragging || (panel.queueMode && model.active)
                HoverMark { on: rowMa.containsMouse }
                role: sel ? (rowMa.containsMouse && !dragging ? "selectedHover" : "selected")
                     : (autoplayItem || rowMa.containsMouse) ? (rowMa.pressed ? "hoverPress" : "hover")
                     : ""
                borderWidth: Theme.stateEdges ? 1 : 0
                borderRole: Theme.stateEdges ? Theme.stateEdgeOf(role, row) : ""
                borderKept: Theme.stateEdgeFill && Theme.stateFillOf(row).length > 0
                readonly property bool faced: Theme.rowFaced
                onFacedChanged: Attach.sync(row, faced, "RowFace.qml", "rowFace")
                Component.onCompleted: Attach.sync(row, faced, "RowFace.qml", "rowFace")
                opacity: (panel.queueMode && model.played && !dragging) ? 0.5 : 1

                Surface {   // autoplay accent edge
                    visible: row.autoplayItem
                    anchors.left: parent.left
                    width: 2; height: parent.height
                    role: "accent"
                }

                // The row's content builds off the frame: the suggestions land
                // as one list, and twenty rows built in the frame they land in
                // take 80–200 ms of it. Until it is ready the row wears the
                // skeleton the loading rows wear.
                Row {
                    visible: content.status !== Loader.Ready
                    anchors.fill: parent
                    anchors.leftMargin: panel.rowLeft + (panel.queueMode ? 24 + Theme.gap(10) : 0)
                    anchors.rightMargin: panel.ins("right")
                    anchors.topMargin: panel.ins("top"); anchors.bottomMargin: panel.ins("bottom")
                    spacing: Theme.gap(10)
                    Skeleton { width: 64; height: 36; radius: Theme.radii.small; anchors.verticalCenter: parent.verticalCenter }
                    Column {
                        anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.gap(6)
                        Skeleton { width: 150; height: 10; radius: 3 }
                        Skeleton { width: 90; height: 8; radius: 3 }
                    }
                }
                Loader {
                    id: content
                    anchors.fill: parent
                    asynchronous: true
                    sourceComponent: rowContent
                }
                // built, and its thumbnail drawn in full or failed
                property bool thumbSettled: false
                readonly property bool settled: content.status === Loader.Ready && thumbSettled
                Component {
                    id: rowContent
                    Row {
                        Binding {
                            target: row; property: "thumbSettled"
                            value: thumb.status === Image.Ready ? thumb.opacity === 1 : thumb.status !== Image.Loading
                        }
                        anchors.fill: parent
                        anchors.leftMargin: panel.rowLeft; anchors.rightMargin: panel.ins("right")
                        anchors.topMargin: panel.ins("top"); anchors.bottomMargin: panel.ins("bottom")
                        spacing: Theme.gap(10)

                        Item {   // queue position, and the reorder grip on hover
                            visible: panel.queueMode
                            width: 24
                            height: parent.height
                            anchors.verticalCenter: parent.verticalCenter
                            InkText {
                                anchors.right: parent.right
                                anchors.verticalCenter: parent.verticalCenter
                                visible: !rowMa.containsMouse
                                text: row.index + 1
                                ink: model.active ? "highlight" : "textFaint"
                                font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                            }
                            // the reorder grip, so the drag zone is visible
                            Grid {
                                anchors.right: parent.right
                                anchors.verticalCenter: parent.verticalCenter
                                visible: rowMa.containsMouse
                                columns: 2; rowSpacing: 3; columnSpacing: 3
                                Repeater {
                                    model: 6
                                    Rectangle { width: Theme.ctl(2); height: Theme.ctl(2); radius: 1
                                                color: Theme.textFaint }
                                }
                            }
                        }
                        Skeleton {   // thumb 64x36
                            width: 64; height: 36; radius: Theme.radii.small
                            anchors.verticalCenter: parent.verticalCenter
                            shimmer: false
                            Image { id: thumb; anchors.fill: parent
                                    // see MediaTile: not fetched while the page is hidden, unless
                                    // the panel preloads, and kept once it has been shown
                                    property bool everShown: false
                                    onVisibleChanged: if (visible) everShown = true
                                    Component.onCompleted: if (visible) everShown = true
                                    source: !(visible || everShown || panel.preload) ? "" : GridUi.art(row.model.thumbnail, visible, parent); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
                                    fillMode: Image.PreserveAspectCrop; asynchronous: true
                                    sourceSize: GridUi.cellPictures ? GridUi.decodeSize(width, height, Screen.devicePixelRatio, GridUi.rowPx) : Qt.size(GridUi.rowPx, 0)
                                    opacity: status === Image.Ready || GridUi.held(status, implicitWidth) ? 1 : 0; Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } } }
                        }
                        Column {
                            width: Math.max(0, parent.width - (panel.queueMode ? 24 + 10 : 0) - 64 - 10)
                            anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.gap(2)
                            ScrollText {
                                font.capitalization: Theme.contentCaps
                                width: parent.width
                                text: row.model.title || "Loading..."
                                ink: Theme.selInk("text", row.sel)
                                hoverSource: rowMa
                                font { pixelSize: Theme.fs(12); family: Theme.fontFamily; weight: Theme.rowWeight(row.sel, Font.Normal) }
                            }
                            ScrollText {
                                font.capitalization: Theme.contentCaps
                                id: qMeta
                                width: parent.width
                                onTextChanged: function() { Dl.pulse(row, qMeta.text) }
                                Component.onCompleted: if (text.charAt(0) === "\u2060") Dl.pulse(row, text)
                                text: Downloads.prefix(row.model.trackId) + row.model.channel
                                      + (row.model.duration > 0 ? " · " + panel.fmtDur(row.model.duration) : "")
                                ink: Theme.selInk("textDim", row.sel)
                                hoverSource: rowMa
                                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                            }
                        }
                    }
                }

                // take this row out of the queue. Above rowMa so the click
                // does not fall through and jump playback to it; its own hover
                // is part of the visible test, or it would vanish when aimed at
                Surface {
                    id: rmBtn
                    visible: panel.queueMode && (rowMa.containsMouse || rmMa.containsMouse)
                    anchors.right: parent.right
                    anchors.rightMargin: Theme.gap(8)
                    anchors.verticalCenter: parent.verticalCenter
                    width: Theme.ctl(22); height: Theme.ctl(22); radius: 11
                    role: rmMa.containsMouse ? "hover" : ""
                    z: 3
                    Icon { anchors.centerIn: parent; name: "close"; size: Theme.glyph(12)
                           ink: rmMa.containsMouse ? "text" : "textFaint" }
                    MouseArea {
                        id: rmMa
                        anchors.fill: parent
                        hoverEnabled: true
                        onClicked: Player.removeFromQueue(row.index)
                    }
                }

                MouseArea {
                    id: rowMa
                    anchors.fill: parent
                    hoverEnabled: true
                    onContainsMouseChanged: if (containsMouse) SponsorBlock.hover(row.model.trackId || row.model.vid || row.model.videoId)
                    onPressed: SponsorBlock.press(row.model.trackId || row.model.vid || row.model.videoId)
                    acceptedButtons: Qt.LeftButton | Qt.RightButton
                    onClicked: (m) => {
                        if (m.button === Qt.RightButton) {
                            if (!panel.contextMenu) return
                            const p = rowMa.mapToItem(null, m.x, m.y)
                            const i = row.index
                            const t = { id: row.model.trackId, title: row.model.title,
                                        channel: row.model.channel, duration: row.model.duration,
                                        thumbnail: row.model.thumbnail, channelId: row.model.channelId || "",
                                        artists: row.model.artists || [], artistIds: row.model.artistIds || [] }
                            const acts = panel.queueMode
                                ? [ { label: "Play", act: () => Player.jumpQueue(i) },
                                    { label: "Remove from queue", act: () => Player.removeFromQueue(i) } ]
                                : [ { label: "Play", act: () => Player.playSuggestion(i) },
                                    { label: "Add to next up", act: () => Player.playNext([t]) },
                                    { label: "Add to Queue", act: () => Player.addToQueue([t]) } ]
                            for (const e of Likes.menuEntries(t)) acts.push(e)
                            if (t.id && !String(t.id).startsWith("local-"))
                                acts.push({ label: "Copy link",
                                            act: () => WindowCtl.copyToClipboard(
                                                "https://www.youtube.com/watch?v=" + t.id) })
                            if (panel.creatorMenu) panel.creatorMenu(t).forEach((a) => acts.push(a))
                            if (panel.menuTail)
                                panel.menuTail().forEach((a, k) => acts.push(k === 0 ? Object.assign({ rule: true }, a) : a))
                            panel.contextMenu.open(p.x, p.y, acts, panel.menuHost)
                            return
                        }
                        if (panel.queueMode) Player.jumpQueue(row.index)
                        else Player.playSuggestion(row.index)
                    }
                }

                // drag reorder (queue mode): vertical drag on the index column
                MouseArea {
                    id: dragArea
                    visible: panel.queueMode
                    width: 34; height: parent.height
                    cursorShape: Qt.SizeVerCursor
                    // the list is a Flickable and a reorder drag is vertical:
                    // without this it hands the grab to the scroll every time
                    preventStealing: true
                    property int startIdx: -1
                    // the press point lives in the LIST's coordinates: this
                    // MouseArea travels with the row, so measuring inside it
                    // moves the origin on every reorder and the drag jumps
                    property real pressY: 0
                    // cursor height within the viewport, kept so the drag can
                    // be re-evaluated while the content scrolls under a still
                    // cursor
                    property real viewY: 0

                    // reaching a slot off-screen should not mean letting go:
                    // near either edge the list scrolls, faster the closer the
                    // cursor is to it
                    readonly property real band: 56
                    readonly property real edgeSpeed: {
                        if (startIdx < 0) return 0
                        if (viewY < band) return -Math.min(14, (band - viewY) / 4)
                        if (viewY > list.height - band)
                            return Math.min(14, (viewY - (list.height - band)) / 4)
                        return 0
                    }
                    Timer {
                        interval: 16; repeat: true
                        running: dragArea.edgeSpeed !== 0
                        onTriggered: {
                            const maxY = Math.max(0, list.contentHeight - list.height)
                            list.contentY = Math.max(0, Math.min(maxY,
                                                     list.contentY + dragArea.edgeSpeed))
                            dragArea.evaluate()
                        }
                    }

                    // swap once the row is more than half over its neighbour,
                    // carrying the origin with it so the row keeps tracking
                    // the cursor across the swap
                    function evaluate() {
                        if (startIdx < 0) return
                        let off = list.contentItem.mapFromItem(list, 0, viewY).y - pressY
                        // Swap no further than the viewport's edge: a cursor far above the list
                        // would swap the row off screen, where ListView destroys the delegate and
                        // the drag's grab with it. The edge scroll reveals the next row for the
                        // next tick.
                        const top = list.indexAt(4, list.contentY + 1)
                        const bot = list.indexAt(4, list.contentY + list.height - 1)
                        const lo = top < 0 ? 0 : top
                        const hi = bot < 0 ? Queue.count - 1 : bot
                        while (off > row.height / 2 && startIdx < Math.min(Queue.count - 1, hi)) {
                            Player.reorderQueue(startIdx, startIdx + 1)
                            startIdx++; pressY += row.height; off -= row.height
                        }
                        while (off < -row.height / 2 && startIdx > lo) {
                            Player.reorderQueue(startIdx, startIdx - 1)
                            startIdx--; pressY -= row.height; off += row.height
                        }
                        // once the row is at an end, extra cursor travel must
                        // not carry it out of the list and under the clip —
                        // it read as the drag dropping
                        const minOff = -row.y
                        const maxOff = Math.max(minOff,
                                                list.contentHeight - row.height - row.y)
                        row.dragOffset = Math.max(minOff, Math.min(maxOff, off))
                    }

                    onPressed: (m) => {
                        startIdx = row.index
                        viewY = mapToItem(list, m.x, m.y).y
                        pressY = list.contentItem.mapFromItem(list, 0, viewY).y
                        row.dragOffset = 0
                        row.dragging = true
                    }
                    onPositionChanged: (m) => {
                        if (startIdx < 0) return
                        viewY = mapToItem(list, m.x, m.y).y
                        evaluate()
                    }
                    function endDrag() {
                        startIdx = -1
                        row.dragging = false
                        row.dragOffset = 0
                    }
                    onReleased: endDrag()
                    onCanceled: endDrag()
                }
            }
        }

    }

    // While suggestions load, the list's own shape in skeleton: with no queue,
    // the AUTOPLAY label, its row, the SUGGESTIONS label and rows, as they land.
    // The empty message is only for a fetch that finished with nothing.
    readonly property real emptyTop: Theme.gap(24) + ((panel.hasQueue || (panel.miniHost && PlayerState.hasTrack)) ? 32 : 0)
    component SkelHead: Item {   // the section delegate's band and label
        property string label
        visible: skel.heads
        width: parent.width; height: Theme.sp(26)
        Surface { anchors.fill: parent; role: "panelHeader" }
        InkText {
            anchors.left: parent.left; anchors.bottom: parent.bottom
            anchors.leftMargin: panel.ins("left"); anchors.bottomMargin: Theme.gap(4)
            text: parent.label
            ink: "textFaint"
            font { pixelSize: Theme.fs(11); weight: Theme.weightBold
                   family: Theme.fontFamily; letterSpacing: 0.5 }
        }
    }
    component SkelRow: Item {    // a row's height, insets and thumb
        property int n: 0            // a radio's queue rows show their number
        width: parent.width; height: 48
        InkText {
            visible: skel.radio
            x: panel.rowLeft; width: 24
            anchors.verticalCenter: parent.verticalCenter
            horizontalAlignment: Text.AlignRight
            text: parent.n
            ink: "textFaint"
            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
        }
        Row {
            anchors.fill: parent
            // a radio's queue rows carry their number column
            anchors.leftMargin: panel.rowLeft + (skel.radio ? 24 + Theme.gap(10) : 0)
            anchors.rightMargin: panel.ins("right")
            anchors.topMargin: panel.ins("top"); anchors.bottomMargin: panel.ins("bottom")
            spacing: Theme.gap(10)
            Skeleton { width: 64; height: 36; radius: Theme.radii.small; anchors.verticalCenter: parent.verticalCenter }
            Column {
                anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.gap(6)
                Skeleton { width: 150; height: 10; radius: 3 }
                Skeleton { width: 90; height: 8; radius: 3 }
            }
        }
    }
    // A radio starting covers the list it replaces; rows fill the panel's height.
    Item {
        id: skel
        readonly property string themeScope: "queue.loading"
        readonly property string themeLabel: "Loading"
        readonly property bool radio: Player.radioStarting
        readonly property bool heads: !panel.hasQueue && !radio
        readonly property int rows: Math.max(0, Math.ceil((height - (heads ? 2 * Theme.sp(26) + 48 : 0)) / 48))
        property int rowsBuilt: 0
        onRowsChanged: if (rows > rowsBuilt) rowsBuilt = rows
        Component.onCompleted: rowsBuilt = rows
        y: list.y
        width: list.width - panel.gutter
        height: list.height
        clip: true
        visible: radio || (!panel.queueMode && list.count === 0 && Player.suggestionsLoading)
        Surface { anchors.fill: parent; role: "panel"; visible: skel.radio }
        Column {
            width: parent.width
            SkelHead { label: "AUTOPLAY" }
            SkelRow { visible: skel.heads }
            SkelHead { label: "SUGGESTIONS" }
            // The rows the height takes are shown; the most it has taken are built, so a
            // height drag shows and hides rows instead of building them (1,572 skeletons a drag).
            Repeater {
                model: skel.rowsBuilt
                SkelRow { required property int index; n: index + 1; visible: index < skel.rows }
            }
        }
    }
    // the Column sits at the panel's origin, so the list's x and y are the panel's
    MScrollBar { id: listBar; scroller: list; edge: list; mainWindow: panel.mainWindow
                 readonly property string themeScope: "queue.scrollbar"
                 readonly property string themeLabel: "Queue scrollbar" }
    // MELO_GEOM_DEBUG: right edges in window coordinates, for the per-frame trace
    function edgeReport() {
        const r = (it) => it ? Math.round(it.mapToItem(null, it.width, 0).x * 10) / 10 : -1
        const row = list.itemAtIndex(list.indexAt(list.width / 2, list.contentY + list.height / 2))
        return "list " + r(list) + " row " + r(row) + " bar " + (listBar.visible ? r(listBar) : "off")
    }
    // at the panel's top, centred; under emptyText as an empty view's
    EmptyNote {
        id: queueEmpty
        readonly property string themeScope: "queue.empty"
        readonly property string themeLabel: text
        anchors.centerIn: undefined
        anchors.top: parent.top
        // the queue's own heading row stays above it
        anchors.topMargin: centred ? panel.emptyTop : panel.emptyTop - Theme.gap(24) + (band ? 0 : padTop)
        anchors.horizontalCenter: centred ? parent.horizontalCenter : undefined
        visible: !panel.queueMode && list.count === 0 && !Player.suggestionsLoading && !Player.radioStarting
        text: "No suggestions available"
        gutter: panel.gutter
    }
}
