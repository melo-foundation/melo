import QtQuick
import QtQuick.Controls as QQC
import ".."
import "appearance"
import "screenfit.js" as ScreenFit
import "accountplaylists.js" as AP

// "Add to playlist" as a flyout rather than a modal: a search field, Create
// at the top, then the playlists filtered as you type. A Qt.Popup window like
// DropMenu, so it can extend past the app window and the compositor keeps it
// on screen; unlike DropMenu it takes focus, because it has a field to type in.
Window {
    id: pop
    PickHost { }   // the appearance editor picks in this window
    flags: Qt.Popup | Qt.FramelessWindowHint
    color: "transparent"
    visible: false
    width: 260 + 2 * room
    height: Math.max(1, box.implicitHeight) + 2 * room
    // the window past the face on every side, for menu::shadow
    readonly property int room: Theme.popupRoom("menu", box)
    property bool roomSet: false
    // X11 shortcuts would take Backspace from the field otherwise
    Binding { target: typeof CommandMap !== "undefined" ? CommandMap : null; property: "popupTyping"; value: filterField.activeFocus; when: pop.visible }

    Binding { target: pop.contentItem; property: "objectName"; value: "scope:flyout" }   // Theme.scopeName
    property var track: null
    property bool download: false
    property var prompt: null      // PromptDialog, for the new-playlist name
    property var rows: []
    property var library: typeof Library !== "undefined" ? Library : null

    // the account's lists take a track that is a YouTube video, while signed in
    readonly property bool toAccount: AccountPlaylists.signedIn && !!track && AP.videoIdOf(track).length > 0
    function rowsFor(filter) {
        // every playlist: Library.playlists is narrowed by the Library filter
        return AP.targets(library ? library.allPlaylists() : [], AccountPlaylists.playlists, toAccount, filter)
    }
    function firstPick() {
        for (const r of rows) if (!r.header) return r
        return null
    }
    // gx/gy are already global: the menu is its own window and hands over the
    // screen position of the row's right edge
    function openAt(parentWindow, gx, gy, t, dl) {
        track = t; download = dl
        rows = rowsFor("")
        filterField.text = ""
        transientParent = parentWindow
        const p = ScreenFit.fit(typeof WindowCtl !== "undefined" ? WindowCtl : null, parentWindow,
                                gx, gy, width - 2 * room, height - 2 * room)
        x = p.x - room
        y = p.y - room
        visible = true
        filterField.forceActiveFocus()
    }
    function close() { visible = false }

    // clicking away closes it. X11 may never make the flyout the focus window, so
    // it closes once neither it nor its window is active, on a press in any other
    // melo window, and when its window changes size or place.
    property QtObject presses: typeof UiActivity !== "undefined" ? UiActivity : null
    function closeIfAway() {
        if (visible && !active && !(transientParent && transientParent.active)) visible = false
    }
    onActiveChanged: Qt.callLater(closeIfAway)
    Connections {
        target: pop.transientParent
        enabled: pop.visible
        function onActiveChanged() { Qt.callLater(pop.closeIfAway) }
        function onWidthChanged() { pop.close() }
        function onHeightChanged() { pop.close() }
        function onXChanged() { pop.close() }
        function onYChanged() { pop.close() }
    }
    Connections {
        target: pop.presses
        enabled: pop.visible
        function onWindowPressed(window) { if (window !== pop) pop.close() }
    }

    function pick(row) {
        close()
        if (row.account) {
            AccountPlaylists.edit({ action: "add", playlistId: row.id, videoId: AP.videoIdOf(track), track: track })
            if (download && !pop.library.isInLibrary(track.id)) pop.library.addTrack(track, true)
            else if (download && !pop.library.isDownloaded(track.id)) pop.library.download(track.id)
            return
        }
        pop.library.addTrackToPlaylist(row.id, track)   // adds to library if missing
        if (download && !pop.library.isDownloaded(track.id)) pop.library.download(track.id)
    }
    function createOnYouTube() {
        const t = track, dl = download, typed = filterField.text.trim()
        close()
        if (!prompt) return
        prompt.promptDialog("New YouTube playlist name:", typed, (name) => {
            if (!name || !name.trim()) return
            AccountPlaylists.edit({ action: "create", title: name.trim(), videoIds: [AP.videoIdOf(t)] })
            if (dl && !pop.library.isInLibrary(t.id)) pop.library.addTrack(t, true)
            else if (dl && !pop.library.isDownloaded(t.id)) pop.library.download(t.id)
        })
    }
    function createNew() {
        const t = track, dl = download, typed = filterField.text.trim()
        close()
        if (!prompt) return
        // what was typed to search for a playlist is the name it was looked
        // for by, so it is the name to offer
        prompt.promptDialog("New playlist name:", typed, (name) => {
            if (!name || !name.trim()) return
            pop.library.addTrack(t, false)
            pop.library.createPlaylist(name.trim(), t.id)
            if (dl && !pop.library.isDownloaded(t.id)) pop.library.download(t.id)
        })
    }

    // same rule as the menus: the blur region follows the size
    function applyGlass() {
        if (!pop.visible) return
        WindowCtl.setBlurRadius((Theme.radii.popover < 0 ? box.height / 2 : Theme.radii.popover))
        // one send: input, blur and contrast on the face while there is room for a shadow
        if (room > 0 || roomSet) {
            WindowCtl.setShadowRoom(pop, room, Theme.menuBlur, Theme.glassContrast, Theme.glassSaturation)
            roomSet = room > 0
            return
        }
        WindowCtl.setBlurBehind(pop, Theme.menuBlur)
        WindowCtl.setBackgroundContrast(pop, Theme.menuBlur, Theme.glassContrast, Theme.glassSaturation)
    }
    onVisibleChanged: applyGlass()
    onWidthChanged: applyGlass()
    onHeightChanged: applyGlass()

    Surface {
        id: box
        anchors.fill: parent
        anchors.margins: pop.room
        readonly property string shadow: pop.room > 0 ? "menu" : ""
        radius: (Theme.radii.popover < 0 ? height / 2 : Theme.radii.popover)
        role: "menu"
        borderWidth: 1
        borderRole: "border"
        // headerGrid: a menu of the grid: its entries ruled cells that butt the frame, the menu's words
        // and inverted hover (the `menu` scope)
        readonly property bool grid: Theme.headerGrid
        readonly property string themeScope: grid ? "menu" : ""
        implicitHeight: col.implicitHeight + (grid ? 0 : 8)
        component Words: InkText {
            property real size: 12
            step: box.grid && Theme.typeOn ? "label@" + size : ""
            font { pixelSize: Theme.fs(size, box.grid ? "label" : ""); family: Theme.fontFamily
                   weight: box.grid ? Theme.fw(Font.Normal, "label@" + size) : Font.Normal }
        }
        component RowRule: Rule { role: "menuRule";
            visible: box.grid
            anchors.bottom: parent.bottom; width: parent.width; height: Theme.gridRule; z: 1
        }

        Column {
            id: col
            x: box.grid ? 0 : 4; y: box.grid ? 0 : 4
            width: parent.width - (box.grid ? 0 : 8)
            spacing: box.grid ? 0 : Theme.gap(4)

            InputField {
                searchBox: true
                textInput: filterField
                readonly property string themeScope: "flyout.filter"
                readonly property string themeLabel: "Filter field"
                width: parent.width; height: Theme.sp(26) + (box.grid ? Theme.gridRule : 0)
                radius: Theme.radii.small
                TextInput {
                    id: filterField
                    anchors.fill: parent
                    anchors.leftMargin: Theme.gap(8); anchors.rightMargin: Theme.gap(8)
                    verticalAlignment: TextInput.AlignVCenter
                    color: Theme.text
                    clip: true
                    font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                    onTextChanged: function() { pop.rows = pop.rowsFor(filterField.text.trim()) }
                    Keys.onEscapePressed: pop.close()
                    Keys.onReturnPressed: pop.firstPick() ? pop.pick(pop.firstPick()) : pop.createNew()
                    Keys.onEnterPressed: pop.firstPick() ? pop.pick(pop.firstPick()) : pop.createNew()
                }
                Words {
                    anchors { left: parent.left; leftMargin: 8; verticalCenter: parent.verticalCenter }
                    visible: filterField.text.length === 0
                    text: "Find a playlist"
                    ink: "textFaint"
                    size: 11
                }
            }

            Surface {   // create sits above the list, where it is reached first
                readonly property string themeScope: "flyout.create"
                readonly property string themeLabel: "New playlist"
                width: parent.width; height: Theme.sp(28)
                radius: (Theme.radii.menuItem < 0 ? height / 2 : Theme.radii.menuItem)
                role: createMa.containsMouse ? "hover" : ""
                RowRule {}
                Words {
                    anchors { left: parent.left; leftMargin: 8; verticalCenter: parent.verticalCenter }
                    anchors.verticalCenterOffset: box.grid ? -Theme.gridRule / 2 : 0
                    text: "Create playlist"
                    ink: box.grid && createMa.containsMouse ? "textOnHover" : "text"
                }
                MouseArea { id: createMa; anchors.fill: parent; hoverEnabled: true
                            onClicked: pop.createNew() }
            }
            Surface {
                readonly property string themeScope: "flyout.createYouTube"
                readonly property string themeLabel: "New YouTube playlist"
                objectName: "createYouTube"
                visible: pop.toAccount
                width: parent.width; height: visible ? Theme.sp(28) : 0
                radius: (Theme.radii.menuItem < 0 ? height / 2 : Theme.radii.menuItem)
                role: createYtMa.containsMouse ? "hover" : ""
                RowRule {}
                Words {
                    anchors { left: parent.left; leftMargin: 8; verticalCenter: parent.verticalCenter }
                    anchors.verticalCenterOffset: box.grid ? -Theme.gridRule / 2 : 0
                    text: "Create YouTube playlist"
                    ink: box.grid && createYtMa.containsMouse ? "textOnHover" : "text"
                }
                MouseArea { id: createYtMa; anchors.fill: parent; hoverEnabled: true
                            onClicked: pop.createOnYouTube() }
            }
            // the group's break; in the grid the rule under the row above is that break
            Rule { role: "divider"; visible: !box.grid; width: parent.width; height: 1 }

            ListView {
                id: rowList
                QQC.ScrollBar.vertical: rowBar
                width: parent.width
                height: Math.min(contentHeight, 240)
                clip: true
                model: pop.rows
                WheelScroll { target: parent }
                delegate: Surface {
                    id: fRow
                    required property var modelData
                    required property int index
                    // in the grid the rows run to the frame while nothing scrolls
                    width: ListView.view.width - (box.grid && !rowBar.visible ? 0 : Theme.scrollGutter); height: Theme.sp(modelData.header ? 22 : 28) + (box.grid ? Theme.gridRule : 0)
                    radius: (Theme.radii.menuItem < 0 ? height / 2 : Theme.radii.menuItem)
                    role: rowMa.containsMouse && !modelData.header ? "hover" : ""
                    borderWidth: Theme.stateEdges ? 1 : 0
                    borderRole: Theme.stateEdges ? Theme.stateEdgeOf(role, fRow) : ""
                    borderKept: Theme.stateEdgeFill && Theme.stateFillOf(fRow).length > 0
                    RowRule { visible: box.grid && index < fRow.ListView.view.count - 1 }
                    Words {
                        anchors { left: parent.left; leftMargin: 8; right: cnt.left; rightMargin: 6
                                  verticalCenter: parent.verticalCenter }
                        anchors.verticalCenterOffset: box.grid ? -Theme.gridRule / 2 : 0
                        text: modelData.title
                        elide: Text.ElideRight
                        ink: modelData.header ? "textFaint" : box.grid && rowMa.containsMouse ? "textOnHover" : "text"
                    }
                    Words {
                        id: cnt
                        anchors { right: parent.right; rightMargin: 8; verticalCenter: parent.verticalCenter }
                        anchors.verticalCenterOffset: box.grid ? -Theme.gridRule / 2 : 0
                        text: modelData.count
                        ink: box.grid && rowMa.containsMouse ? "textOnHover" : "textFaint"
                        size: 10
                    }
                    MouseArea { id: rowMa; anchors.fill: parent; hoverEnabled: !modelData.header
                                enabled: !modelData.header
                                onClicked: pop.pick(modelData) }
                }
            }
            InkText {
                readonly property string themeScope: "flyout.noMatch"
                readonly property string themeLabel: "No match"
                visible: pop.rows.length === 0 && filterField.text.length > 0
                x: 8
                text: "No match"
                ink: Theme.emptyInk.length ? Theme.emptyInk : "textFaint"
                step: Theme.stepSet("placeholder") ? "placeholder@11" : ""
                font { pixelSize: Theme.stepSet("placeholder") ? Theme.fs(11, "placeholder") : Theme.fs(11); family: Theme.fontFamily
                       weight: Theme.stepSet("placeholder") ? Theme.fw(Font.Normal, "placeholder@11") : Font.Normal }
            }
        }
        MScrollBar { id: rowBar; scroller: rowList; y: col.y + rowList.y
                     readonly property string themeScope: "flyout.scrollbar"
                     readonly property string themeLabel: "Scrollbar" }
    }
}
