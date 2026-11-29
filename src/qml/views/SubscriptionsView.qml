import QtQuick
import QtQuick.Controls as QQC
import Qt5Compat.GraphicalEffects
import ".."
import "../components"
import "../components/subsfeed.js" as SF
import "../components/attach.js" as Attach
import "../components/downloads.js" as Dl

// Subscriptions page: a two-pane reader. Left, All, the identity's groups and
// its channels, each with a new count; right, the selection's uploads as
// compact rows, newest first, new ones marked. Groups and seen state are
// Subscriptions.reader's (local, per identity). Narrow, the left pane folds
// into a menu on the header; the header's sidebar button folds it at any width.
HostedView {
    id: view
    // a container scope: everything on the page
    readonly property string themeScope: "subs"
    property var contextMenu: null
    property var trackMenu: null
    property var prompt: null
    // "library-layout", shared by every list: list | compact rows, or grid cards
    property string layout: "list"
    signal changeLayout(string mode)
    readonly property bool compact: layout === "compact"
    // the store and the sidecar call; a test hands in its own
    property var subs: typeof Subscriptions !== "undefined" ? Subscriptions : null
    // the ↻ button and its shortcut: off while a refresh runs
    readonly property bool canRefresh: !!subs && !subs.refreshing && subs.count > 0
    function refresh() { if (canRefresh) subs.refreshFeed(true) }
    readonly property var reader: subs ? subs.reader : null
    property var rpc: (method, params, cb) => sidecar.rpc(method, params, cb || (() => {}))
    property var nav: typeof CreatorNav !== "undefined" ? CreatorNav : null
    property var player: typeof Player !== "undefined" ? Player : null
    // the clock the ages read; ticks once a minute while shown
    property double now: Date.now()
    Timer { interval: 60000; repeat: true; running: view.visible; onTriggered: view.now = Date.now() }
    // shown: the clock, Videos, and a refresh of what is due
    onVisibleChanged: if (visible) {
        now = Date.now()
        if (reader) reader.setFilter("videos")
        if (subs && subs.count > 0) subs.refreshFeed(false)
    }

    property var settings: typeof Settings !== "undefined" ? Settings : null
    // folded by hand at any width, or by a window too narrow for the pane
    property bool paneFolded: false
    // ViewHost: the fold and the place; the feed lives in Subscriptions
    property real restoreY: NaN
    function snapshot() { return ({ folded: paneFolded, y: (layout === "grid" ? cardGrid : list).contentY }) }
    function restore(k) { paneFolded = k.folded; restoreY = k.y }
    function settle() {
        if (isNaN(restoreY)) return true
        const v = layout === "grid" ? cardGrid : list
        if (v.count > 0 && v.contentHeight <= 0) return false
        v.contentY = Math.max(v.originY, Math.min(restoreY, v.originY + v.contentHeight - v.height))
        restoreY = NaN
        return true
    }
    function readFold() { paneFolded = !!settings && settings.uiGet("subsPaneFolded", false) === true }
    function setFolded(on) { paneFolded = on; if (settings) settings.uiSet("subsPaneFolded", on) }
    Component.onCompleted: readFold()
    Connections { target: view.settings; function onChanged() { view.readFold() } }
    readonly property bool tight: width < Theme.sp(660)
    readonly property bool narrow: tight || paneFolded
    readonly property real paneW: narrow ? 0 : Theme.sp(250)
    // reactive on every count change and selection change
    readonly property int selNew: reader ? (reader.newTotal, reader.newIn(reader.selection)) : 0
    // the channel the selection is, or ""
    readonly property string selectedChannel: reader && reader.selection.startsWith("c:") ? reader.selection.slice(2) : ""
    // a short line after an import or an add, cleared after a while
    property string notice: ""
    Timer { id: noticeOff; interval: 4000; onTriggered: view.notice = "" }
    function say(s) { notice = s; noticeOff.restart() }

    function play(tracks, shuffle) {
        if (!tracks || !tracks.length || !player) return
        const ts = tracks.slice()
        if (shuffle)
            for (let i = ts.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = ts[i]; ts[i] = ts[j]; ts[j] = t }
        player.playQueue(ts, 0)
    }
    // Play All's menu, as the Library's; New Only while the selection has new uploads
    function playAllActs() {
        const acts = [
            { label: "In Order", act: () => view.play(view.reader.playAllTracks(view.reader.selection)) },
            { label: "Shuffle", act: () => view.play(view.reader.playAllTracks(view.reader.selection), true) },
        ]
        if (view.selNew > 0)
            acts.push({ label: "New Only", rule: true, act: () => view.play(view.reader.newTracks(view.reader.selection)) })
        return acts
    }
    function playRow(index, row) {
        if (!SF.playable(row)) return
        play(reader.shownTracks(index))
    }
    // playing a new upload anywhere marks it seen
    Connections {
        target: typeof PlayerState !== "undefined" ? PlayerState : null
        function onTrackChanged() {
            const t = PlayerState.currentTrack
            if (view.reader && t && t.id && view.reader.isNew(t.id)) view.reader.markSeen(t.id)
        }
    }

    function menuCtx() {
        return {
            reader: view.reader, subs: view.subs, nav: view.nav, signedIn: view.subs.signedIn,
            rpc: (m, p) => view.rpc(m, p, (r) => { if (!r.ok) view.say("Not saved · try again") }),
            play: (ts, shuffle) => view.play(ts, shuffle),
            newGroup: (cid) => view.newGroup(cid),
            copy: (t) => { if (typeof WindowCtl !== "undefined") WindowCtl.copyToClipboard(t) },
            openUrl: (u) => Qt.openUrlExternally(u),
            rename: (gid, name) => view.renameGroup(gid, name),
        }
    }
    function newGroup(channelId) {
        if (!prompt) return
        prompt.promptDialog("New group", "", (n) => {
            if (n === null || n === undefined) return
            const id = reader.createGroup(n)
            if (!id) { view.say(n.trim().length ? "Name taken · pick another" : ""); return }
            if (channelId) reader.addToGroup(id, channelId)
        })
    }
    function renameGroup(groupId, name) {
        if (!prompt) return
        prompt.promptDialog("Rename group", name, (n) => {
            if (n === null || n === undefined) return
            if (!reader.renameGroup(groupId, n) && n.trim().length) view.say("Name taken · pick another")
        })
    }
    function openSideMenu(row, sx, sy) {
        if (!contextMenu) return
        if (row.kind === "channel" || row.kind === "member") contextMenu.open(sx, sy, SF.channelActs(row, menuCtx()))
        else if (row.kind === "group") contextMenu.open(sx, sy, SF.groupActs(row, reader.groupAt(row.groupId), menuCtx()))
        else if (row.kind === "all") contextMenu.open(sx, sy, SF.allActs(row, menuCtx()))
    }
    // the narrow layout's picker: every row of the left pane as one menu
    function openPicker(sx, sy) {
        const acts = []
        const m = reader.sidebar
        for (let i = 0; i < m.count; i++) {
            const r = m.get(i)
            if (r.kind === "head") continue
            acts.push({ label: (r.kind === "member" ? "    " : "") + r.label + (r.count > 0 ? "  " + r.count : ""),
                        check: reader.selection === r.key,
                        rule: i > 0 && m.get(i - 1).kind === "head", act: () => reader.select(r.key) })
        }
        contextMenu.open(sx, sy, acts, undefined, undefined, true)
    }

    function importList() {
        if (typeof Portal === "undefined") return
        Portal.openFile("subs-import", "Import subscriptions", "Subscriptions", ["*.json", "*.csv", "*.txt"], false)
    }
    function exportList() {
        if (typeof Portal === "undefined") return
        Portal.saveFile("subs-export", "Export subscriptions", "melo-subscriptions.json", "Subscriptions", ["*.json"])
    }
    Connections {
        target: typeof Portal !== "undefined" ? Portal : null
        function onPicked(tag, paths) {
            if (!paths.length) return
            if (tag === "subs-import")
                view.rpc("subs/importFile", { path: paths[0] }, (r) => {
                    view.say(r.ok ? "Added " + r.result.added : "Import failed · pick a melo, Takeout, NewPipe or FreeTube export")
                    if (r.ok && r.result.added > 0) view.subs.refreshFeed(false)
                })
            else if (tag === "subs-export")
                view.rpc("subs/exportFile", { path: paths[0] }, (r) => view.say(r.ok ? "Exported" : "Export failed · pick another folder"))
        }
    }

    // headerGrid: the title, the head and chip rows and the channel pane are cells of the
    // window's grid, sharing its rules
    readonly property bool ruled: Theme.headerGrid
    readonly property real rule: Theme.gridRule
    readonly property real cellH: Theme.ctl(26) + 2 * rule
    readonly property color ruleColour: Theme.roleColour(Theme.scoped("border", view))
    // pageTitle: the page's name in a box over both panes
    PageTitleBox {
        id: subsTitle
        readonly property string themeScope: "subs.pageTitle"
        readonly property string themeLabel: "Page title"
        visible: Theme.pageTitle
        z: 1
        width: parent.width
        text: qsTr("Subscriptions")
        count: view.subs && view.subs.count > 0 ? view.subs.count + (view.subs.count === 1 ? " channel" : " channels") : ""
    }
    readonly property real titleH: Theme.pageTitle ? subsTitle.height : 0
    // a push button, in the grid a cell from rule to rule
    component CellKey: PushButton {
        height: view.ruled ? view.cellH : implicitHeight
        radius: view.ruled ? 0 : (Theme.radii.button < 0 ? height / 2 : Theme.radii.button)
        borderWidth: view.ruled ? view.rule : link ? 0 : primary ? (primaryEdge.length > 0 ? 1 : 0) : 1
        pad: view.ruled ? 28 : 16
    }
    // the rule between the channel pane and the feed
    Rectangle {
        visible: view.ruled && pane.visible
        z: 1
        x: pane.x + pane.width
        y: view.titleH
        width: view.rule; height: Math.max(0, parent.height - y)
        color: view.ruleColour
    }

    // ---------- left pane ----------
    Item {
        id: pane
        visible: !view.narrow
        width: view.paneW
        anchors.top: parent.top
        anchors.topMargin: view.titleH + (view.ruled ? view.rule : 0)
        anchors.bottom: parent.bottom
        anchors.left: parent.left
        anchors.leftMargin: view.ruled ? 0 : Theme.inset("pageHeader", "left")

        ListView {
            id: side
            objectName: "subsSidebar"
            QQC.ScrollBar.vertical: sideBar
            anchors.top: parent.top
            // level with the header's first row; under the tabs, by the first row's face 1 px inside it
            anchors.topMargin: view.titleH > 0 ? Theme.pageHeaderAir : Theme.underTabsY(1)
            anchors.bottom: paneFoot.top
            anchors.bottomMargin: Theme.gap(6)
            width: parent.width
            clip: true
            // wheel only: a press and drag moves a channel, not the list
            interactive: false
            model: view.reader ? view.reader.sidebar : null
            reuseItems: true
            cacheBuffer: 300

            delegate: Item {
                id: srow
                ListView.onPooled: visible = false
                ListView.onReused: { visible = true; opacity = 1 }
                required property int index
                required property var model
                readonly property string kind: model.kind
                readonly property bool head: kind === "head"
                readonly property bool picked: view.reader && view.reader.selection === model.key
                width: side.width - Theme.mainScrollGutter
                height: head ? Theme.sp(30) : Theme.sp(30)
                objectName: "side:" + model.key

                // groups take channels and other groups
                DropArea {
                    id: drop
                    anchors.fill: parent
                    keys: srow.kind === "group" ? ["melo-channel", "melo-group"] : []
                    // the only drag source is the ghost
                    onDropped: (d) => {
                        if (ghost.dragKind === "channel") {
                            if (!view.reader.addToGroup(srow.model.groupId, ghost.channelId)) view.say("Already in " + srow.model.label)
                        } else if (ghost.dragKind === "group") {
                            view.reader.moveGroup(ghost.groupId, view.reader.groupAt(srow.model.groupId))
                        }
                        d.accept()
                    }
                }

                Surface {
                    anchors.fill: parent
                    anchors.topMargin: 1; anchors.bottomMargin: 1
                    visible: !srow.head
                    radius: (Theme.radii.row < 0 ? height / 2 : Theme.radii.row)
                    HoverMark { on: sma.containsMouse && !srow.picked }
                    role: drop.containsDrag ? "selected" : srow.picked ? "selected" : sma.containsMouse ? "hover" : ""
                    borderWidth: drop.containsDrag ? 1 : 0
                    borderRole: "borderStrong"
                }

                // a heading: Groups (with New group) or Channels
                Item {
                    visible: srow.head
                    anchors.fill: parent
                    // `headingRule`: a rule under the heading
                    Rule { role: "divider";
                        visible: Theme.headingRule > 0
                        anchors.bottom: parent.bottom
                        width: parent.width; height: Theme.headingRule
                    }
                    InkText {
                        anchors.left: parent.left
                        anchors.leftMargin: Theme.gap(8) + Theme.markerColumn
                        anchors.bottom: parent.bottom
                        anchors.bottomMargin: Theme.gap(5)
                        text: srow.model.label.toUpperCase()
                        ink: "textFaint"
                        font { pixelSize: Theme.fs(10); weight: Theme.weightBold; family: Theme.fontFamily; letterSpacing: 0.5 }
                    }
                    IconButton {
                        visible: srow.model.key === "head:groups"
                        objectName: "newGroup"
                        anchors.right: parent.right
                        anchors.rightMargin: Theme.gap(6)
                        anchors.bottom: parent.bottom
                        anchors.bottomMargin: Theme.gap(3)
                        name: "plus"; size: Theme.glyph(12)
                        ink: ngMa.containsMouse ? "text" : "textFaint"
                        MouseArea { id: ngMa; anchors.fill: parent; anchors.margins: -4; hoverEnabled: true
                                    onClicked: view.newGroup("") }
                    }
                    InkText {
                        visible: srow.model.key === "head:channels"
                        anchors.right: parent.right
                        anchors.rightMargin: Theme.gap(10)
                        anchors.bottom: parent.bottom
                        anchors.bottomMargin: Theme.gap(5)
                        text: srow.model.count
                        ink: "textFaint"
                        font { pixelSize: Theme.fs(10); family: Theme.fontFamily }
                    }
                }

                readonly property bool chan: kind === "channel" || kind === "member"
                // a group's chevron: its channels shown under it, or not
                Icon {
                    id: chev
                    objectName: "groupOpen"
                    visible: srow.kind === "group"
                    x: Theme.gap(4) + Theme.markerColumn
                    anchors.verticalCenter: parent.verticalCenter
                    name: "chevron"; size: Theme.glyph(10)
                    ink: "textFaint"
                    textAs: Theme.mark(srow.model.expanded ? "open" : "closed")
                    rotation: srow.model.expanded && !Theme.glyphIsText("chevron") ? 90 : 0
                    Behavior on rotation { NumberAnimation { duration: 120 } }
                }
                Item {
                    id: avatar
                    visible: srow.chan
                    x: Theme.gap(8) + (srow.kind === "member" ? Theme.gap(14) : 0) + Theme.markerColumn
                    width: Theme.ctl(20); height: width
                    anchors.verticalCenter: parent.verticalCenter
                    Rectangle { anchors.fill: parent; radius: Theme.avatarRadius(width); color: Theme.border }
                    InkText {
                        anchors.centerIn: parent
                        text: srow.model.label.length ? srow.model.label[0].toUpperCase() : ""
                        ink: "textDim"
                        font { pixelSize: Theme.fs(10); weight: Theme.weightBold; family: Theme.fontFamily }
                    }
                    Image {
                        id: avImg
                        anchors.fill: parent
                        source: srow.chan ? GridUi.channel(srow.model.avatar, true) : ""; retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
                        sourceSize: Qt.size(64, 64)
                        fillMode: Image.PreserveAspectCrop
                        asynchronous: true
                        visible: false
                    }
                    Rectangle { id: avMask; anchors.fill: parent; radius: Theme.avatarRadius(width); visible: false }
                    OpacityMask {
                        anchors.fill: parent; source: avImg; maskSource: avMask
                        visible: avImg.status === Image.Ready || GridUi.held(avImg.status, avImg.implicitWidth)
                    }
                    // `channelEdge`: a rule round the picture
                    Rectangle {
                        visible: Theme.channelEdge > 0
                        anchors.fill: parent; radius: Theme.avatarRadius(width)
                        color: "transparent"; border.width: Theme.channelEdge; border.color: Theme.border
                    }
                }
                InkText {
                    font.capitalization: Theme.contentCaps
                    visible: !srow.head
                    anchors.left: parent.left
                    anchors.leftMargin: srow.chan ? avatar.x + avatar.width + Theme.gap(8)
                                      : (srow.kind === "group" ? Theme.gap(18) : Theme.gap(8)) + Theme.markerColumn
                    anchors.right: badge.shown ? badge.left : parent.right
                    anchors.rightMargin: badge.shown ? Theme.gap(6) : Theme.gap(10)
                    anchors.verticalCenter: parent.verticalCenter
                    elide: Text.ElideRight
                    text: srow.model.label
                    ink: srow.model.hidden ? "textFaint" : srow.picked ? "textOnSelected" : "text"
                    font { pixelSize: Theme.fs(12); family: Theme.fontFamily
                           weight: srow.model.count > 0 || srow.kind === "all" ? Theme.weightMedium : Theme.weightBase }
                }
                InkText {
                    id: badge
                    anchors.right: parent.right
                    anchors.rightMargin: Theme.gap(10)
                    anchors.verticalCenter: parent.verticalCenter
                    readonly property bool shown: !srow.head && srow.model.count > 0
                    visible: shown
                    text: srow.model.count
                    ink: "highlight"
                    font { pixelSize: Theme.fs(11); weight: Theme.weightBold; family: Theme.fontFamily }
                }

                // a click selects; a press that moves drags a channel into a
                // group or a group to a new place. One MouseArea does both: a
                // DragHandler beside it would take its presses.
                MouseArea {
                    id: sma
                    anchors.fill: parent
                    enabled: !srow.head
                    hoverEnabled: true
                    preventStealing: true
                    acceptedButtons: Qt.LeftButton | Qt.RightButton
                    readonly property bool draggable: srow.kind === "channel" || srow.kind === "group"
                    property point pressAt
                    property bool dragging: false
                    property bool dragged: false
                    onPressed: (m) => { pressAt = Qt.point(m.x, m.y); dragging = false; dragged = false }
                    onPositionChanged: (m) => {
                        if (!pressed || !draggable || !(m.buttons & Qt.LeftButton)) return
                        const p = sma.mapToItem(null, m.x, m.y)
                        if (!dragging && Math.hypot(m.x - pressAt.x, m.y - pressAt.y) >= Theme.sp(8)) {
                            dragging = true
                            dragged = true
                            ghost.begin(srow.model, p)
                        }
                        if (dragging) ghost.follow(p)
                    }
                    onReleased: if (dragging) { dragging = false; ghost.end() }
                    onCanceled: if (dragging) { dragging = false; ghost.cancel() }
                    onClicked: (m) => {
                        if (dragged) return
                        if (m.button === Qt.LeftButton && srow.kind === "group" && m.x < Theme.gap(18) + Theme.markerColumn) {
                            view.reader.setGroupOpen(srow.model.groupId, !srow.model.expanded)
                            return
                        }
                        if (m.button === Qt.RightButton) {
                            const p = sma.mapToItem(null, m.x, m.y)
                            view.openSideMenu(srow.model, p.x, p.y)
                        } else {
                            view.reader.select(srow.model.key)
                            // a group opens or closes on any click, as a folder does in VS Code's explorer
                            if (srow.kind === "group") view.reader.setGroupOpen(srow.model.groupId, !srow.model.expanded)
                        }
                    }
                }
            }
            WheelScroll { parent: side; target: side }
        }
        MScrollBar { readonly property string themeScope: "subs.sidebarScrollbar"; readonly property string themeLabel: "Channels scrollbar"; id: sideBar; scroller: side; mainWindow: true }

        // in the grid: cells across the pane's foot, from the frame to the pane's rule
        Column {
            id: paneFoot
            anchors.bottom: parent.bottom
            anchors.bottomMargin: view.ruled ? -view.rule : GridUi.padBottom
            x: view.ruled ? -view.rule : 0
            width: view.ruled ? parent.width + 2 * view.rule : parent.width - Theme.mainScrollGutter
            spacing: view.ruled ? -view.rule : Theme.gap(4)
            CellKey { readonly property string themeScope: "subs.addChannel"; objectName: "addChannel"; width: parent.width; label: "Add channel"; onClicked: addPanel.open() }
            Row {
                width: parent.width
                spacing: view.ruled ? -view.rule : Theme.gap(4)
                CellKey { readonly property string themeScope: "subs.import"; width: (parent.width - parent.spacing) / 2; label: "Import…"; onClicked: view.importList() }
                CellKey { readonly property string themeScope: "subs.export"; width: (parent.width - parent.spacing) / 2; label: "Export…"
                             enabled: view.subs && view.subs.count > 0; onClicked: view.exportList() }
            }
        }
    }

    // the dragged channel or group, under the pointer
    Surface {
        id: ghost
        objectName: "subsGhost"
        readonly property string themeScope: "subs.ghost"
        readonly property string themeLabel: "Dragged channel"
        parent: view
        z: 100
        visible: Drag.active
        width: Math.min(Theme.sp(200), gLabel.implicitWidth + Theme.gap(20))
        height: Theme.sp(26)
        radius: Theme.radii.medium
        role: "selected"
        borderWidth: 1
        borderRole: "borderStrong"
        property string dragKind: ""
        property string channelId: ""
        property string groupId: ""
        property string label: ""
        Drag.keys: [dragKind === "group" ? "melo-group" : "melo-channel"]
        Drag.hotSpot.x: width / 2
        Drag.hotSpot.y: height / 2
        function follow(scenePos) {
            const p = view.mapFromItem(null, scenePos.x, scenePos.y)
            x = p.x - width / 2
            y = p.y - height / 2
        }
        function begin(row, scenePos) {
            dragKind = row.kind
            channelId = row.channelId || ""
            groupId = row.groupId || ""
            label = row.label
            follow(scenePos)
            Drag.active = true
        }
        function end() {
            if (!Drag.active) return
            Drag.drop()
            Drag.active = false
        }
        function cancel() { Drag.cancel(); Drag.active = false }
        InkText {
            font.capitalization: Theme.contentCaps
            id: gLabel
            readonly property string themeScope: "subs.ghostLabel"
            readonly property string themeLabel: "Dragged channel name"
            anchors.centerIn: parent
            width: Math.min(implicitWidth, parent.width - Theme.gap(12))
            elide: Text.ElideRight
            text: ghost.label
            ink: "textOnSelected"
            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
        }
    }

    // ---------- right pane ----------
    Item {
        id: main
        anchors.top: parent.top
        anchors.topMargin: view.titleH
        anchors.bottom: parent.bottom
        // the conditions, never `visible`: on a hidden page every item reads invisible, and
        // the cards would be laid out (and their pictures decoded) again at each hide and show
        anchors.left: view.narrow ? parent.left : pane.right
        anchors.leftMargin: view.ruled ? (view.narrow ? 0 : view.rule) : view.narrow ? Theme.inset("pageHeader", "left") : Theme.gap(12)
        anchors.right: parent.right
        anchors.rightMargin: view.ruled ? 0 : Theme.inset("pageHeader", "right")

        Item {
            id: head
            objectName: "pageHeader"
            y: view.ruled ? 0 : view.titleH > 0 ? Theme.pageHeaderAir : Theme.underTabsY(1)
            z: view.ruled ? 1 : 0
            width: parent.width
            // its tallest control; in the grid a row of cells from its top rule to its bottom one
            height: view.ruled ? view.cellH : Math.max(view.tight ? 0 : paneToggle.height, view.narrow ? picker.height : 0,
                             view.narrow ? 0 : titleRow.height, actions.height)
            Rectangle { visible: view.ruled && !Theme.pageTitle; x: -view.rule; width: parent.width + 2 * view.rule; height: view.rule; color: view.ruleColour }
            Rectangle { visible: view.ruled; x: -view.rule; y: parent.height - view.rule; width: parent.width + 2 * view.rule; height: view.rule; color: view.ruleColour }

            // hidden while the window is too narrow: there is no pane to unfold
            Surface {
                id: paneToggle
                objectName: "subsPaneToggle"
                readonly property string themeScope: "subs.paneToggle"
                readonly property string themeLabel: "Channel list"
                readonly property bool framed: Theme.toolButtons === "button"
                visible: !view.tight
                anchors.left: parent.left
                anchors.leftMargin: view.ruled ? -view.rule : 0
                anchors.verticalCenter: parent.verticalCenter
                width: view.ruled ? view.cellH : framed ? Theme.iconBtn : Theme.ctl(26); height: width
                radius: (Theme.radii.iconButton < 0 ? height / 2 : Theme.radii.iconButton)
                role: framed || view.ruled ? Theme.faceOf("icon", ptMa.containsMouse, ptMa.pressed, false) : ptMa.containsMouse ? "hover" : ""
                borderWidth: view.ruled ? view.rule : framed ? 1 : 0
                borderRole: ptMa.containsMouse ? "borderStrong" : "border"
                Icon {
                    anchors.centerIn: parent
                    anchors.horizontalCenterOffset: Theme.pressShift(ptMa.pressed)
                    anchors.verticalCenterOffset: Theme.pressShift(ptMa.pressed)
                    name: "sidebar"; size: Theme.glyph(14)
                    ink: Theme.btnInk(ptMa.containsMouse ? "text" : "textDim", paneToggle.framed)
                }
                MouseArea { id: ptMa; anchors.fill: parent; hoverEnabled: true
                            onClicked: view.setFolded(!view.paneFolded) }
            }

            PushButton {
                readonly property string themeScope: "subs.picker"
                readonly property string themeLabel: "Channel picker"
                id: picker
                objectName: "subsPicker"
                visible: view.narrow
                anchors.left: view.tight ? parent.left : paneToggle.right
                anchors.leftMargin: view.ruled ? -view.rule : view.tight ? 0 : Theme.gap(6)
                anchors.verticalCenter: parent.verticalCenter
                height: view.ruled ? view.cellH : implicitHeight
                borderWidth: view.ruled ? view.rule : link ? 0 : primary ? (primaryEdge.length > 0 ? 1 : 0) : 1
                // up to the actions; a long name ends in an ellipsis
                width: Math.min(implicitWidth, Math.max(0, actions.x - x - Theme.gap(10)))
                label: (view.reader ? view.reader.selectionLabel : "") + (view.selNew > 0 ? "  " + view.selNew : "")
                onClicked: { const p = picker.mapToItem(null, 0, picker.height); view.openPicker(p.x, p.y) }
            }
            Row {
                id: titleRow
                visible: !view.narrow
                anchors.left: paneToggle.right
                anchors.leftMargin: Theme.gap(10)
                anchors.right: actions.left
                anchors.rightMargin: Theme.gap(10)
                anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.gap(10)
                InkText {
                    id: titleText
                    objectName: "subsTitle"
                    readonly property string themeScope: "subs.title"
                    readonly property string themeLabel: "Selection title"
                    width: Math.min(implicitWidth, parent.width)
                    elide: Text.ElideRight
                    text: view.reader ? view.reader.selectionLabel : ""
                    ink: "text"
                    step: Theme.typeOn ? "heading@16" : ""; font { pixelSize: Theme.fs(16, "heading"); weight: Theme.fw(Theme.weightBold, "heading@16"); family: Theme.fontFamily }
                }
            }
            Row {
                id: actions
                anchors.right: parent.right
                // on the text axis: the refresh's last ink there, from the frame's right edge
                anchors.rightMargin: view.ruled ? -view.rule
                    : Theme.textAxisEnd > 0 ? Theme.textAxisEnd - Theme.inset("pageHeader", "right") - refreshKey.inkR : 0
                anchors.verticalCenter: parent.verticalCenter
                // link words have no frame to part them: more air between them; cells share their rules
                spacing: view.ruled ? -view.rule : Theme.linkButtons ? Theme.gap(14) : Theme.gap(6)
                // As a toolbar overflows (KDE's, macOS's, Chrome's): the actions that do not fit
                // fold into a ⋯ menu, least used first; the layout and refresh stay. The picker or
                // title keeps 110 px.
                readonly property real room: head.width - (view.tight ? 0 : paneToggle.width + Theme.gap(6))
                                             - Theme.sp(110) - Theme.gap(10)
                readonly property bool wantAdd: view.narrow
                readonly property bool wantGo: view.selectedChannel.length > 0 && !!view.nav
                readonly property bool wantPlay: (view.layout === "grid" ? cardGrid.count : list.count) > 0
                // how many of [Mark all seen, Go to channel, Add channel, Play All] are folded
                readonly property int folded: {
                    const items = [[markBtn, true], [goBtn, wantGo], [addNarrowBtn, wantAdd], [playAllBtn, wantPlay]]
                    let w = layoutKeys.width + refreshKey.width + spacing
                    for (const [b, want] of items) if (want) w += b.implicitWidth + spacing
                    if (w <= room) return 0
                    w += overflowBtn.implicitWidth + spacing
                    let n = 0
                    while (n < items.length && w > room) {
                        if (items[n][1]) w -= items[n][0].implicitWidth + spacing
                        n++
                    }
                    return n
                }
                function foldedActs() {
                    const acts = []
                    if (wantPlay && folded > 3) acts.push({ label: "Play All", act: () => view.play(view.reader.playAllTracks(view.reader.selection)) },
                                                          { label: "Shuffle All", act: () => view.play(view.reader.playAllTracks(view.reader.selection), true) })
                    if (wantAdd && folded > 2) acts.push({ label: "Add channel", act: () => addPanel.open() })
                    if (wantGo && folded > 1) acts.push({ label: "Go to channel", act: () => view.nav.openCreator({ id: view.selectedChannel, name: view.reader.selectionLabel }) })
                    acts.push({ label: "Mark all seen", act: () => view.reader.markSelectionSeen() })
                    return acts
                }
                CellKey { id: addNarrowBtn; readonly property string themeScope: "subs.addChannelNarrow"; objectName: "addChannelNarrow"
                             visible: actions.wantAdd && actions.folded <= 2; label: "Add channel"; onClicked: addPanel.open() }
                CellKey {
                    id: goBtn
                    readonly property string themeScope: "subs.goToChannel"
                    objectName: "goToChannel"
                    visible: actions.wantGo && actions.folded <= 1
                    label: "Go to channel"
                    onClicked: view.nav.openCreator({ id: view.selectedChannel, name: view.reader.selectionLabel })
                }
                CellKey {
                    id: playAllBtn
                    readonly property string themeScope: "subs.playAll"
                    intent: "pageAction"
                    objectName: "playAll"
                    visible: actions.wantPlay && actions.folded <= 3
                    label: "Play All"
                    onClicked: {
                        const p = playAllBtn.mapToItem(null, 0, playAllBtn.height)
                        view.contextMenu.open(p.x, p.y, view.playAllActs(), undefined, undefined, true)
                    }
                }
                CellKey {
                    id: markBtn
                    readonly property string themeScope: "subs.markAllSeen"
                    objectName: "markAllSeen"
                    visible: actions.folded === 0
                    enabled: view.reader && view.reader.newInSelection > 0
                    label: "Mark all seen"
                    onClicked: view.reader.markSelectionSeen()
                }
                CellKey {
                    id: overflowBtn
                    readonly property string themeScope: "subs.more"
                    readonly property string themeLabel: "More actions"
                    objectName: "subsOverflow"
                    visible: actions.folded > 0
                    label: Theme.mark("more")
                    onClicked: {
                        const p = overflowBtn.mapToItem(null, 0, overflowBtn.height)
                        view.contextMenu.open(p.x, p.y, actions.foldedActs(), undefined, undefined, true)
                    }
                }
                LayoutToggle {
                    id: layoutKeys
                    themeScope: "subs.layout"
                    anchors.verticalCenter: parent.verticalCenter
                    cellH: view.ruled ? view.cellH : 0
                    layout: view.layout
                    onChanged_: (mode) => view.changeLayout(mode)
                }
                // Home's; off while a refresh runs
                RefreshKey {
                    id: refreshKey
                    themeScope: "subs.refresh"
                    anchors.verticalCenter: parent.verticalCenter
                    cellH: view.ruled ? view.cellH : 0
                    on: view.canRefresh
                    onClicked: view.refresh()
                }
            }
        }

        // filter and sort chips, and the feed's live state
        Item {
            id: chips
            anchors.top: head.bottom
            anchors.topMargin: view.ruled ? -view.rule : Theme.pageHeaderAir
            z: view.ruled ? 1 : 0
            width: parent.width
            // too narrow for both strips and a word of status between: the sort goes under the filters
            readonly property bool wrapped: filterRow.width + sortRow.width + Theme.gap(24) + Theme.sp(60) > width
            height: view.ruled ? (wrapped ? 2 * view.cellH - view.rule : view.cellH)
                  : wrapped ? filterRow.height + Theme.gap(6) + sortRow.height : Math.max(filterRow.height, sortRow.height)
            Rectangle { visible: view.ruled; x: -view.rule; y: parent.height - view.rule; width: parent.width + 2 * view.rule; height: view.rule; color: view.ruleColour }
            component Chip: SelectTab {
                id: chip
                property string value
                property var pick: null
                property bool on: false
                active: on
                hover: cma.containsMouse; pressed: cma.pressed
                style: Theme.chips
                fontSize: 11
                width: implicitWidth; height: view.ruled ? view.cellH : Theme.wordRow(22)
                MouseArea { id: cma; anchors.fill: parent; hoverEnabled: true; onClicked: chip.pick(chip.value) }
            }
            SegmentTrack { readonly property string themeScope: "subs.filterTrack"; readonly property string themeLabel: "Filter track"; strip: filterRow; style: Theme.chips; separator: Theme.chipSeparator }
            Row {
                id: filterRow
                objectName: "subsFilters"
                spacing: Theme.chipStrip(Theme.gap(2))
                // cells butt the pane's rule; words parted by a separator keep their air
                x: view.ruled && Theme.chipSeparator === "none" ? -view.rule : 0
                // y, not an anchor: an anchor taken away mid-run leaves y where it last put it
                y: chips.wrapped || view.ruled ? 0 : Math.round((parent.height - height) / 2)
                Repeater {
                    model: [{ v: "all", l: "All" }, { v: "videos", l: "Videos" }, { v: "shorts", l: "Shorts" }, { v: "live", l: "Live" }]
                    Chip { required property var modelData
                           objectName: "filter:" + modelData.v
                           value: modelData.v; label: modelData.l
                           on: view.reader && view.reader.filter === modelData.v
                           pick: (v) => view.reader.setFilter(v) }
                }
            }
            InkText {
                objectName: "subsStatus"
                readonly property string themeScope: "subs.status"
                readonly property string themeLabel: "Feed status"
                anchors.left: chips.wrapped ? parent.left : filterRow.right
                anchors.leftMargin: chips.wrapped ? 0 : Theme.gap(12)
                anchors.right: sortRow.left
                anchors.rightMargin: Theme.gap(12)
                anchors.verticalCenter: chips.wrapped ? sortRow.verticalCenter : parent.verticalCenter
                elide: Text.ElideRight
                text: view.notice.length ? view.notice
                      : !view.subs ? ""
                      : view.subs.refreshing && view.subs.notLoaded > 0 ? view.subs.notLoaded + " loading…"
                      : SF.updated(view.subs.updatedAt, view.now)
                ink: "textFaint"
                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
            }
            SegmentTrack { readonly property string themeScope: "subs.sortTrack"; readonly property string themeLabel: "Sort track"; strip: sortRow; style: Theme.chips; separator: Theme.chipSeparator }
            Row {
                id: sortRow
                anchors.right: parent.right
                // on the text axis as the actions above: the last word's ink there
                anchors.rightMargin: view.ruled && Theme.chipSeparator === "none" ? -view.rule
                    : !view.ruled && Theme.textAxisEnd > 0 && sortRep.count > 1
                      ? Theme.textAxisEnd - Theme.inset("pageHeader", "right") - (sortRep.itemAt(1) as SelectTab).inkR : 0
                y: view.ruled ? (chips.wrapped ? view.cellH - view.rule : 0)
                   : chips.wrapped ? filterRow.height + Theme.gap(6) : Math.round((parent.height - height) / 2)
                spacing: Theme.chipStrip(Theme.gap(2))
                Repeater {
                    id: sortRep
                    model: [{ v: "newest", l: "Newest" }, { v: "oldest", l: "Oldest" }]
                    Chip { required property var modelData
                           objectName: "sort:" + modelData.v
                           value: modelData.v; label: modelData.l
                           on: view.reader && view.reader.sort === modelData.v
                           pick: (v) => view.reader.setSort(v) }
                }
            }
        }

        // what went wrong with the last refresh, and the way out
        Item {
            id: banner
            anchors.top: chips.bottom
            readonly property bool failed: !!view.subs && !view.subs.refreshing && (view.subs.outage || view.subs.failedCount > 0)
            anchors.topMargin: failed ? Theme.gap(6) : 0
            width: parent.width
            visible: failed
            height: failed ? 30 : 0
            InkText {
                readonly property string themeScope: "subs.failure"
                readonly property string themeLabel: "Refresh failure"
                anchors.left: parent.left
                anchors.verticalCenter: parent.verticalCenter
                anchors.right: retry.left
                anchors.rightMargin: Theme.gap(8)
                elide: Text.ElideRight
                text: !view.subs ? "" : view.subs.outage ? "YouTube feeds not reachable · showing saved uploads"
                      : view.subs.failedCount + (view.subs.failedCount === 1 ? " channel" : " channels") + " failed to load"
                ink: "highlight"
                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
            }
            PushButton { readonly property string themeScope: "subs.retry"; id: retry; anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                         label: "Retry"; onClicked: view.subs.refreshFeed(true) }
        }

        ListView {
            id: list
            objectName: "subsItems"
            QQC.ScrollBar.vertical: listBar
            anchors.top: banner.bottom
            anchors.topMargin: view.ruled ? 0 : Theme.pageHeaderAir
            anchors.bottom: parent.bottom
            anchors.bottomMargin: view.ruled ? 0 : GridUi.padBottom
            width: parent.width
            visible: view.layout !== "grid"
            clip: true
            spacing: Theme.gap(2)
            reuseItems: true
            cacheBuffer: 400
            // the layout's other view holds no delegates: it would build and keep a screenful unseen
            model: view.reader && view.layout !== "grid" ? view.reader.items : null

            delegate: Surface {
                id: row
                // pooled at whatever it was released at: see PlaylistView's rows
                ListView.onPooled: visible = false
                ListView.onReused: { visible = true; opacity = 1 }
                required property int index
                required property var model
                readonly property bool active: typeof PlayerState !== "undefined" && PlayerState.hasTrack
                                               && PlayerState.currentTrack.id === model.videoId
                readonly property bool playable: !model.upcoming && !model.membersOnly
                // the row under the pointer, its queue button too: the + is part of the row
                readonly property bool hovered: rma.containsMouse || qma.containsMouse
                width: Math.max(0, list.width - Theme.mainScrollGutter)
                height: Theme.sp(view.compact ? 26 : 48)
                readonly property string themeElement: "listRow"
                readonly property string themeScope: "row"
                radius: (Theme.radii.row < 0 ? height / 2 : Theme.radii.row)
                HoverMark { on: row.hovered }
                role: active ? (row.hovered ? "selectedHover" : "selected") : row.hovered ? (rma.pressed ? "hoverPress" : "hover") : ""
                borderWidth: Theme.stateEdges ? 1 : 0
                borderRole: Theme.stateEdges ? Theme.stateEdgeOf(role, row) : ""
                borderKept: Theme.stateEdgeFill && Theme.stateFillOf(row).length > 0
                readonly property bool faced: Theme.rowFaced
                onFacedChanged: Attach.sync(row, faced, "RowFace.qml", "rowFace")
                Component.onCompleted: Attach.sync(row, faced, "RowFace.qml", "rowFace")

                Rectangle {
                    id: dot
                    objectName: "newDot"
                    x: Theme.gap(6) + Theme.markerColumn
                    anchors.verticalCenter: parent.verticalCenter
                    width: Theme.ctl(7); height: width; radius: width / 2
                    color: Theme.newStar ? "transparent" : Theme.newDot
                    visible: row.model.isNew
                    // `newMark` "star": a typed * in the dot's place
                    Text {
                        visible: Theme.newStar
                        anchors.centerIn: parent
                        text: "*"
                        color: Theme.newDot
                        font { pixelSize: Theme.fs(13); family: Theme.fontFamily; weight: Theme.weightBold }
                    }
                }
                Skeleton {
                    picture: thumbImg
                    id: thumb
                    visible: !view.compact
                    x: dot.x + dot.width + Theme.gap(8)
                    anchors.verticalCenter: parent.verticalCenter
                    height: parent.height - Theme.gap(8)
                    width: view.compact ? 0 : Math.round(height * 16 / 9)
                    radius: Theme.radii.small
                    shimmer: false
                    opacity: row.playable ? 1 : 0.5
                    Image {
                        id: thumbImg
                        anchors.fill: parent
                        source: GridUi.art(row.model.thumbnail, visible, parent); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
                        fillMode: Image.PreserveAspectCrop; asynchronous: true
                        sourceSize: GridUi.cellPictures ? GridUi.decodeSize(width, height, Screen.devicePixelRatio, GridUi.rowPx) : Qt.size(GridUi.rowPx, 0)
                        opacity: status === Image.Ready || GridUi.held(status, implicitWidth) ? 1 : 0
                        Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } }
                    }
                }
                // compact: one line, title then channel · age
                Item {
                    anchors.left: thumb.right
                    anchors.leftMargin: view.compact ? 0 : Theme.gap(10)
                    anchors.right: tail.left
                    anchors.rightMargin: Theme.gap(10)
                    anchors.verticalCenter: parent.verticalCenter
                    height: view.compact ? rowTitle.height : rowTitle.height + Theme.gap(2) + rowMeta.height
                    // the title's own run, measured apart: a width bound to its own implicitWidth loops
                    TextMetrics { id: rowTitleRun; text: rowTitle.text; font: rowTitle.font }
                    InkText {
                        id: rowTitle
                        width: view.compact ? Math.min(Math.ceil(rowTitleRun.advanceWidth), parent.width * 0.7) : parent.width
                        elide: Text.ElideRight
                        text: row.model.title
                        ink: row.playable ? "text" : "textDim"
                        step: Theme.typeOn ? "rowTitle@13" : ""; font { pixelSize: Theme.fs(13, "rowTitle"); family: Theme.fontFamily
                               weight: Theme.fw(row.model.isNew ? Theme.weightMedium : Theme.weightBase, "rowTitle@13") }
                    }
                    InkText {
                        id: rowMeta
                        x: view.compact ? rowTitle.width + Theme.gap(10) : 0
                        y: view.compact ? rowTitle.baselineOffset - baselineOffset : rowTitle.height + Theme.gap(2)
                        width: Math.max(0, parent.width - x)
                        elide: Text.ElideRight
                        text: Downloads.prefix(row.model.videoId) + row.model.channel + " · " + SF.age(row.model.publishedAt, view.now)
                        onTextChanged: function(text) { Dl.pulse(row, text) }
                        Component.onCompleted: if (text.charAt(0) === "\u2060") Dl.pulse(row, text)
                        ink: "textDim"
                        step: Theme.typeOn ? "rowMeta@11" : ""; font { pixelSize: Theme.fs(11, "rowMeta"); family: Theme.fontFamily }
                    }
                }
                Row {
                    id: tail
                    z: 1   // over the row's MouseArea, so the queue button takes its own click
                    anchors.right: parent.right
                    anchors.rightMargin: Theme.gap(10)
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(8)
                    Surface {
                        id: markBox
                        objectName: "marks"
                        readonly property string text: SF.marks(row.model).join(" · ")
                        visible: text.length > 0
                        anchors.verticalCenter: parent.verticalCenter
                        width: mk.implicitWidth + Theme.gap(10); height: Theme.sp(18)
                        radius: Theme.radii.small
                        role: Theme.marksSet ? "mark" : "button"
                        // a mark has an edge only where the theme gives it one
                        borderWidth: Theme.marksSet && Theme.edgeKey("mark", markBox).length === 0 ? 0 : 1
                        borderRole: "border"
                        InkText { id: mk; anchors.centerIn: parent; text: markBox.text
                                  ink: Theme.marksSet ? "markInk" : row.model.live ? "highlight" : "textDim"
                                  font { pixelSize: Theme.fs(10); weight: Theme.weightMedium; family: Theme.fontFamily } }
                    }
                    Item {
                        // the queue button over the duration while hovered
                        anchors.verticalCenter: parent.verticalCenter
                        width: Math.max(Theme.sp(40), durText.implicitWidth)
                        height: Theme.ctl(22)
                        InkText {
                            id: durText
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            visible: !row.hovered || !row.playable
                            text: SF.duration(row.model.duration)
                            ink: "textSoft"
                            font { pixelSize: Theme.fs(11); family: Theme.fontFamily; features: Theme.figures }
                        }
                        Surface {
                            objectName: "queueRow"
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            visible: row.playable && row.hovered
                            width: Theme.ctl(22); height: width; radius: width / 2
                            role: qma.containsMouse ? "hover" : ""
                            Icon { anchors.centerIn: parent; name: "plus"; size: Theme.glyph(12)
                                   ink: qma.containsMouse ? "text" : "textFaint" }
                            MouseArea {
                                id: qma
                                anchors.fill: parent
                                hoverEnabled: true
                                onClicked: {
                                    if (!view.player) return
                                    view.player.addToQueue([view.reader.trackOf(row.model)])
                                    view.reader.markSeen(row.model.videoId)
                                }
                            }
                        }
                    }
                }
                MouseArea {
                    id: rma
                    anchors.fill: parent
                    hoverEnabled: true
                    acceptedButtons: Qt.LeftButton | Qt.RightButton
                    onClicked: (m) => {
                        if (m.button === Qt.RightButton) {
                            const p = rma.mapToItem(null, m.x, m.y)
                            if (view.trackMenu) view.trackMenu(view.reader.trackOf(row.model), p.x, p.y)
                        } else {
                            view.playRow(row.index, row.model)
                        }
                    }
                }
            }
            WheelScroll { parent: list; target: list }
        }
        Rectangle {
            visible: view.ruled
            x: parent.width - Theme.mainScrollGutter - view.rule
            y: chips.y + chips.height - view.rule
            width: view.rule; height: Math.max(0, parent.height - y)
            color: view.ruleColour
        }
        MScrollBar { readonly property string themeScope: "subs.feedScrollbar"; readonly property string themeLabel: "Feed scrollbar"; id: listBar; scroller: list; mainWindow: true }

        // grid: the same uploads as cards, new ones dotted
        GridView {
            id: cardGrid
            objectName: "subsCards"
            QQC.ScrollBar.vertical: cardBar
            anchors.top: banner.bottom
            anchors.topMargin: view.ruled ? -view.rule : Theme.pageHeaderAir
            anchors.bottom: parent.bottom
            anchors.bottomMargin: view.ruled ? 0 : GridUi.padBottom
            // in the grid from under the pane's rule (or the frame) to the scrollbar's column
            x: view.ruled ? -view.rule : 0
            width: parent.width + (view.ruled ? view.rule : 0)
            visible: view.layout === "grid"
            readonly property int availW: Math.max(0, width - Theme.mainScrollGutter - (view.ruled ? view.rule : 0))
            readonly property int cols: GridUi.colsFor(availW, GridUi.growth)
            cellWidth: GridUi.cellWFor(availW, GridUi.growth)
            cellHeight: GridUi.cellHFor(cellWidth)
            readonly property int slack: GridUi.slackOf(availW, cols, cellWidth)
            clip: true
            reuseItems: true
            cacheBuffer: 400
            model: view.reader && view.layout === "grid" ? view.reader.items : null
            delegate: Item {
                id: card
                GridView.onPooled: visible = false
                GridView.onReused: { visible = true; opacity = 1 }
                objectName: "subsCard-" + index
                required property int index
                required property var model
                readonly property bool playable: !model.upcoming && !model.membersOnly
                width: cardGrid.cellWidth
                height: cardGrid.cellHeight
                MediaTile {
                    videoId: card.model.videoId || ""
                    id: tile
                    anchors.fill: parent
                    anchors.leftMargin: Theme.cardPadL; anchors.rightMargin: Theme.cardPadR
                    anchors.bottomMargin: Theme.cardPadB
                    transform: Translate { x: GridUi.slackX(card.index % cardGrid.cols, cardGrid.slack) }
                    opacity: card.playable ? 1 : 0.6
                    selected: typeof PlayerState !== "undefined" && PlayerState.hasTrack
                              && PlayerState.currentTrack.id === card.model.videoId
                    title_: card.model.title
                    meta_: card.model.channel + " · " + SF.age(card.model.publishedAt, view.now)
                    art: card.model.thumbnail || ""
                    duration: card.model.duration || 0
                    tipTitle: true
                    onClicked_: view.playRow(card.index, card.model)
                    onMenu: (sx, sy) => { if (view.trackMenu) view.trackMenu(view.reader.trackOf(card.model), sx, sy) }
                }
                Rectangle {
                    objectName: "newDot"
                    visible: card.model.isNew
                    x: Theme.gap(12); y: Theme.gap(8)
                    width: Theme.newStar ? starText.implicitWidth + Theme.gap(6) : Theme.ctl(9); height: Theme.newStar ? starText.implicitHeight : width
                    radius: Theme.newStar ? 0 : width / 2
                    // a typed * sits on a solid plate of `window`, never on the picture
                    color: Theme.newStar ? Theme.window : Theme.newDot
                    border.width: 1; border.color: Theme.newStar ? Theme.border : Theme.card
                    Text {
                        id: starText
                        visible: Theme.newStar
                        anchors.centerIn: parent
                        text: "*"
                        color: Theme.newDot
                        font { pixelSize: Theme.fs(13); family: Theme.fontFamily; weight: Theme.weightBold }
                    }
                }
            }
            WheelScroll { parent: cardGrid; target: cardGrid }
        }
        MScrollBar { readonly property string themeScope: "subs.cardsScrollbar"; readonly property string themeLabel: "Cards scrollbar"; id: cardBar; scroller: cardGrid; mainWindow: true }

        // the empty, loading and nothing-here states
        EmptyNote {
            id: subsEmpty
            objectName: "subsEmpty"
            area: list
            readonly property string mode: !view.subs ? ""
                : view.subs.count === 0 ? "none"
                : (view.layout === "grid" ? cardGrid.count : list.count) > 0 ? ""
                : view.subs.feed.count === 0 && view.subs.refreshing ? "loading"
                : view.subs.feed.count === 0 ? "nofeed" : "filtered"
            visible: mode.length > 0
            lead: Spinner { running: subsEmpty.leadShown; width: Theme.ctl(22); height: width }
            leadShown: mode === "loading"
            lineName: "subsEmptyText"
            lineScope: "subs.emptyText"
            lineLabel: "Empty state"
            text: mode === "none" ? "No subscriptions"
                : mode === "loading" ? "Loading…"
                : mode === "nofeed" ? "No uploads" : "Nothing here"
            Row {
                anchors.horizontalCenter: subsEmpty.centred ? parent.horizontalCenter : undefined
                visible: parent.mode === "none"
                spacing: Theme.linkButtons ? Theme.gap(14) : Theme.gap(6)
                PushButton { readonly property string themeScope: "subs.emptyAdd"; label: "Add channel"; onClicked: addPanel.open() }
                PushButton { readonly property string themeScope: "subs.emptyImport"; label: "Import…"; onClicked: view.importList() }
            }
        }
    }

    // ---------- Add channel ----------
    Item {
        id: addPanel
        objectName: "addPanel"
        anchors.fill: parent
        visible: false
        z: 200
        property var results: []
        property string status: ""
        property bool busy: false
        property int seq: 0
        function open() {
            results = []; status = ""; busy = false
            addInput.text = ""
            visible = true
            addInput.forceActiveFocus()
        }
        function close() { visible = false; seq++ }
        function find() {
            const t = addInput.text.trim()
            if (!t.length) return
            busy = true; status = "Searching…"; results = []
            const my = ++seq
            view.rpc("subs/find", { text: t }, (r) => {
                if (my !== addPanel.seq) return
                busy = false
                if (!r.ok) { status = "Search failed · check the connection and try again"; return }
                const found = r.result.channels || []
                if (found.length === 1 && !found[0].name) {   // an id or a handle: that channel
                    view.subs.subscribe({ id: found[0].id, name: "" })
                    view.say("Adding channel…")
                    addPanel.close()
                    return
                }
                results = found
                status = found.length ? "" : "No channels found"
            })
        }
        Rectangle { anchors.fill: parent; objectName: "scrim"; color: Theme.scrim
                    MouseArea { anchors.fill: parent; onClicked: addPanel.close() } }
        Surface {
            anchors.centerIn: parent
            width: Math.min(Theme.sp(460), parent.width - 40)
            height: addCol.implicitHeight + Theme.inset("dialog", "top") + Theme.inset("dialog", "bottom")
            radius: (Theme.radii.dialog < 0 ? height / 2 : Theme.radii.dialog)
            role: "dialog"
            readonly property string themeScope: "subs.addDialog"
            readonly property string themeLabel: "Add channel dialog"
            borderWidth: 1
            borderRole: "border"
            MouseArea { anchors.fill: parent }
            Column {
                id: addCol
                anchors.verticalCenter: parent.verticalCenter
                anchors.left: parent.left; anchors.right: parent.right
                anchors.leftMargin: Theme.inset("dialog", "left"); anchors.rightMargin: Theme.inset("dialog", "right")
                spacing: Theme.gap(10)
                InkText { readonly property string themeScope: "subs.addTitle"; readonly property string themeLabel: "Add channel title"; text: "Add channel"; ink: "text"
                          font { pixelSize: Theme.fs(13); weight: Theme.weightBold; family: Theme.fontFamily } }
                Row {
                    width: parent.width
                    spacing: Theme.gap(6)
                    InputField {
                        searchBox: true
                        textInput: addInput
                        focusRole: "input"
                        width: parent.width - findBtn.width - parent.spacing
                        height: 28
                        radius: (Theme.radii.input < 0 ? height / 2 : Theme.radii.input)
                        readonly property string themeScope: "subs.addInput"
                        readonly property string themeLabel: "Channel address field"
                        TextInput {
                            id: addInput
                            objectName: "addInput"
                            anchors.fill: parent
                            anchors.leftMargin: Theme.gap(8); anchors.rightMargin: Theme.gap(8)
                            verticalAlignment: TextInput.AlignVCenter
                            color: Theme.text
                            clip: true
                            font { pixelSize: Theme.fs(13); family: Theme.fontFamily }
                            onAccepted: addPanel.find()
                            Keys.onEscapePressed: addPanel.close()
                        }
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            x: Theme.gap(8)
                            visible: !addInput.text.length
                            text: "@handle, URL or name"
                            readonly property string themeScope: "subs.addHint"
                            readonly property string themeLabel: "Channel address hint"
                            ink: "textFaint"
                            step: Theme.typeOn ? "placeholder@12" : ""
                            font { pixelSize: Theme.fs(12, "placeholder"); family: Theme.fontFamily; weight: Theme.fw(Font.Normal, "placeholder@12") }
                        }
                    }
                    PushButton { readonly property string themeScope: "subs.find"; id: findBtn; label: "Find"; accent: true; enabled: !addPanel.busy; onClicked: addPanel.find() }
                }
                InkText {
                    readonly property string themeScope: "subs.addStatus"
                    readonly property string themeLabel: "Search status"
                    visible: addPanel.status.length > 0
                    width: parent.width
                    wrapMode: Text.Wrap
                    text: addPanel.status
                    ink: Theme.emptyInk.length ? Theme.emptyInk : "textDim"
                    step: Theme.stepSet("placeholder") ? "placeholder@12" : ""
                    font { pixelSize: Theme.stepSet("placeholder") ? Theme.fs(12, "placeholder") : Theme.fs(12); family: Theme.fontFamily
                           weight: Theme.stepSet("placeholder") ? Theme.fw(Font.Normal, "placeholder@12") : Font.Normal }
                }
                Repeater {
                    model: addPanel.results
                    Item {
                        required property var modelData
                        required property int index
                        readonly property bool already: !!view.subs && (view.subs.count, view.subs.isSubscribed(modelData.id))
                        width: addCol.width
                        height: Theme.sp(40)
                        Image {
                            id: resAv
                            width: Theme.ctl(30); height: width
                            anchors.verticalCenter: parent.verticalCenter
                            source: GridUi.channel(parent.modelData.avatar, visible, parent); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
                            sourceSize: Qt.size(64, 64)
                            fillMode: Image.PreserveAspectCrop; asynchronous: true
                        }
                        Column {
                            anchors.left: resAv.right; anchors.leftMargin: Theme.gap(10)
                            anchors.right: subBtn.left; anchors.rightMargin: Theme.gap(10)
                            anchors.verticalCenter: parent.verticalCenter
                            InkText { font.capitalization: Theme.contentCaps; width: parent.width; elide: Text.ElideRight; text: modelData.name; ink: "text"
                                      font { pixelSize: Theme.fs(12); weight: Theme.weightMedium; family: Theme.fontFamily } }
                            InkText { font.capitalization: Theme.contentCaps; width: parent.width; elide: Text.ElideRight; text: modelData.subtitle; ink: "textFaint"
                                      font { pixelSize: Theme.fs(10); family: Theme.fontFamily } }
                        }
                        PushButton {
                            id: subBtn
                            objectName: "result" + parent.index
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            enabled: !parent.already
                            label: parent.already ? "Subscribed" : "Subscribe"
                            onClicked: {
                                view.subs.subscribe({ id: parent.modelData.id, name: parent.modelData.name, avatar: parent.modelData.avatar })
                                view.say("Adding " + parent.modelData.name + "…")
                            }
                        }
                    }
                }
                Row {
                    anchors.right: parent.right
                    PushButton { readonly property string themeScope: "subs.close"; label: "Close"; pad: 24; onClicked: addPanel.close() }
                }
            }
        }
    }
}
