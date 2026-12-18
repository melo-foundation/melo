import QtQuick
import QtQuick.Controls as QQC
import ".."
import "attach.js" as Attach
import "downloads.js" as Dl
import "names.js" as Names

Rectangle {
    id: panel
    readonly property string themeScope: "queue"
    readonly property Item themeGround: ground
    width: 320
    color: "transparent"
    property bool mainWindow: false
    function ins(side) { return mainWindow ? Theme.mainInset("panel", side) : Theme.inset("panel", side) }
    readonly property real gutter: mainWindow ? Theme.mainScrollGutter : Theme.scrollGutter
    readonly property bool leads: GridUi.listLeads && !Theme.headerGrid
    readonly property real lead: leads ? GridUi.listLead() : 0
    readonly property real barLeft: (list.width, listBar.x, listBar.visible ? listBar.mapToItem(list, 0, 0).x : list.width)
    property real cutRight: 0

    readonly property real rowLeft: Math.max(0, panel.ins("left") - Theme.gap(6))

    property bool grounded: true
    property bool preload: false
    function settled() {
        const rows = list.contentItem.children
        for (let i = 0; i < rows.length; ++i)
            if (rows[i].settled === false) return false
        return true
    }
    Surface { id: ground; anchors.fill: parent; z: -1; role: panel.miniHost ? "window" : "panel"; overBackground: panel.mainWindow
              visible: panel.grounded }
    readonly property real rim: grounded ? Theme.rimOf(ground.r) : 0
    clip: true

    property var contextMenu: null
    property var trackMenu: null
    property var menuTail: null
    property var menuHost: null
    property bool fullWidth: false

    property bool miniHost: false
    Component.onCompleted: if (PlayerState.panelMode === 2) PlayerState.panelMode = 0
    readonly property bool hasQueue: Queue.count > 1
    readonly property bool queueMode: hasQueue && PlayerState.panelMode === 1
    readonly property bool queueTab: hasQueue || Player.radioStarting
    readonly property bool empty: list.count === 0

    function fmtDur(s) {
        if (!s) return ""
        const m = Math.floor(s / 60)
        return m + ":" + (Math.floor(s % 60) < 10 ? "0" : "") + Math.floor(s % 60)
    }

    Surface { visible: !panel.fullWidth; anchors.left: parent.left
              readonly property string themeScope: "queue.divider"
              readonly property string themeLabel: "Divider"
              width: 1; height: parent.height; role: "divider"; z: 5 }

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

        Item {
            readonly property string themeScope: "queue.tabs"
            readonly property string themeLabel: "Queue tabs"
            width: parent.width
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
                HoverHandler { id: qtHover }
                TapHandler { id: qtTap; onTapped: PlayerState.panelMode = parent.mode }
            }
            SegmentTrack { strip: qtabs; style: Theme.pageTabs }
            Row {
                id: qtabs
                anchors.fill: parent
                anchors.rightMargin: panel.cutRight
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

        Item {
            readonly property string themeScope: "queue.header"
            readonly property string themeLabel: "Queue header"
            width: parent.width
            height: Theme.wordRow(44)
            visible: panel.queueMode || Player.radioStarting
            Surface { anchors.fill: parent; z: -1; role: "panelHeader" }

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
                activeFocusOnTab: true
                Keys.onPressed: (e) => {
                    if (e.key !== Qt.Key_Space && e.key !== Qt.Key_Return && e.key !== Qt.Key_Enter) return
                    if (e.isAutoRepeat || e.modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier)) return
                    e.accepted = true; qb.clicked()
                }
                IconButton {
                    visible: !qb.words
                    anchors.centerIn: parent
                    focused: qb.activeFocus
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
                QBtn { glyph: "shuffle"; word: qsTr("shuffle"); themeScope: "queue.shuffle"; themeLabel: "Shuffle"; visible: Player.radioStarting || Queue.count - Queue.currentIndex > 2
                       onClicked: Player.shuffleQueue() }
                QBtn { glyph: "close"; word: qsTr("clear"); themeScope: "queue.clear"; themeLabel: "Clear queue"; onClicked: Player.clearQueue() }
            }
            Surface { anchors.bottom: parent.bottom; width: parent.width
                      height: 1; role: "button" }
        }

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
            interactive: count > 0
            displaced: Transition {
                NumberAnimation { properties: "y"; duration: 120; easing.type: Easing.OutCubic }
            }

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

            footer: Item {
                readonly property bool busy: panel.queueMode ? Player.queueLoading
                                                             : (Player.suggestionsLoading && list.count > 0)
                width: list.width - panel.gutter
                height: busy ? 44 : 0
                Spinner { anchors.centerIn: parent; running: parent.busy; implicitWidth: 18 }
            }

            section.property: (!panel.queueMode && !panel.hasQueue) ? "isAutoplay" : ""
            section.criteria: ViewSection.FullString
            section.delegate: Item {
                width: list.width - panel.gutter
                height: Theme.sp(26)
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
                property bool dragging: false
                property real dragOffset: 0
                z: dragging ? 2 : 0
                transform: Translate { x: panel.lead; y: row.dragOffset }
                readonly property bool sel: dragging || (panel.queueMode && model.active)
                readonly property bool faint: model.playable === false && !sel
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

                Surface {
                    visible: row.autoplayItem
                    anchors.left: parent.left
                    width: 2; height: parent.height
                    role: "accent"
                }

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

                        Item {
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
                        Skeleton {
                            width: 64; height: 36; radius: Theme.radii.small
                            anchors.verticalCenter: parent.verticalCenter
                            shimmer: false
                            Image { id: thumb; anchors.fill: parent
                                    property bool everShown: false
                                    onVisibleChanged: if (visible) everShown = true
                                    Component.onCompleted: if (visible) everShown = true
                                    source: !(visible || everShown || panel.preload) ? "" : GridUi.art(row.model.thumbnail, visible, parent, GridUi.srcOf(row.model)); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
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
                                text: Names.title(row.model) || "Loading..."
                                ink: row.faint ? "textFaint" : Theme.selInk("text", row.sel)
                                hoverSource: rowMa
                                font { pixelSize: Theme.fs(12); family: Theme.fontFamily; weight: Theme.rowWeight(row.sel, Font.Normal) }
                            }
                            ScrollText {
                                font.capitalization: Theme.contentCaps
                                id: qMeta
                                width: parent.width
                                onTextChanged: function() { Dl.pulse(row, qMeta.text) }
                                Component.onCompleted: if (text.charAt(0) === "\u2060") Dl.pulse(row, text)
                                text: Downloads.prefix(row.model.trackId) + Names.artist(row.model)
                                      + (row.model.duration > 0 ? " · " + panel.fmtDur(row.model.duration) : "")
                                ink: row.faint ? "textFaint" : Theme.selInk("textDim", row.sel)
                                hoverSource: rowMa
                                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                            }
                        }
                    }
                }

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
                                        thumbnail: row.model.thumbnail,
                                        source: row.model.source || "", pageUrl: row.model.pageUrl || "",
                                        privateLink: row.model.privateLink === true, live: row.model.live === true,
                                        songId: row.model.songId || "",
                                        channelId: row.model.channelId || "",
                                        artists: row.model.artists || [], artistIds: row.model.artistIds || [],
                                        shownTitle: row.model.shownTitle || "", shownArtist: row.model.shownArtist || "" }
                            if (row.model.playable === false) t.playable = false
                            const acts = panel.queueMode
                                ? [ { label: "Play", act: () => Player.jumpQueue(i) },
                                    { label: "Remove from queue", act: () => Player.removeFromQueue(i) } ]
                                : [ { label: "Play", act: () => Player.playSuggestion(i) } ]
                            if (panel.trackMenu) panel.trackMenu(t).forEach((a) => acts.push(a))
                            if (panel.menuTail)
                                panel.menuTail().forEach((a, k) => acts.push(k === 0 ? Object.assign({ rule: true }, a) : a))
                            panel.contextMenu.open(p.x, p.y, acts, panel.menuHost)
                            return
                        }
                        if (panel.queueMode) Player.jumpQueue(row.index)
                        else Player.playSuggestion(row.index)
                    }
                }

                MouseArea {
                    id: dragArea
                    visible: panel.queueMode
                    width: 34; height: parent.height
                    cursorShape: Qt.SizeVerCursor
                    preventStealing: true
                    property int startIdx: -1
                    property real pressY: 0
                    property real viewY: 0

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

                    function evaluate() {
                        if (startIdx < 0) return
                        let off = list.contentItem.mapFromItem(list, 0, viewY).y - pressY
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

    readonly property real emptyTop: Theme.gap(24) + ((panel.hasQueue || (panel.miniHost && PlayerState.hasTrack)) ? 32 : 0)
    component SkelHead: Item {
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
    component SkelRow: Item {
        property int n: 0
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
            Repeater {
                model: skel.rowsBuilt
                SkelRow { required property int index; n: index + 1; visible: index < skel.rows }
            }
        }
    }
    MScrollBar { id: listBar; scroller: list; edge: list; mainWindow: panel.mainWindow
                 readonly property string themeScope: "queue.scrollbar"
                 readonly property string themeLabel: "Queue scrollbar" }
    function edgeReport() {
        const r = (it) => it ? Math.round(it.mapToItem(null, it.width, 0).x * 10) / 10 : -1
        const row = list.itemAtIndex(list.indexAt(list.width / 2, list.contentY + list.height / 2))
        return "list " + r(list) + " row " + r(row) + " bar " + (listBar.visible ? r(listBar) : "off")
    }
    EmptyNote {
        id: queueEmpty
        readonly property string themeScope: "queue.empty"
        readonly property string themeLabel: text
        anchors.centerIn: undefined
        anchors.top: parent.top
        anchors.topMargin: centred ? panel.emptyTop : panel.emptyTop - Theme.gap(24) + (band ? 0 : padTop)
        anchors.horizontalCenter: centred ? parent.horizontalCenter : undefined
        visible: !panel.queueMode && list.count === 0 && !Player.suggestionsLoading && !Player.radioStarting
        text: "No suggestions available"
        gutter: panel.gutter
    }
}
