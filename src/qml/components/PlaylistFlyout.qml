import QtQuick
import QtQuick.Controls as QQC
import ".."
import "screenfit.js" as ScreenFit
import "accountplaylists.js" as AP

// "Add to playlist" as a flyout rather than a modal: a search field, Create
// at the top, then the playlists filtered as you type. A Qt.Popup window like
// DropMenu, so it can extend past the app window and the compositor keeps it
// on screen; unlike DropMenu it takes focus, because it has a field to type in.
Window {
    id: pop
    flags: Qt.Popup | Qt.FramelessWindowHint
    color: "transparent"
    visible: false
    width: 260
    height: box.implicitHeight
    // X11 shortcuts would take Backspace from the field otherwise
    Binding { target: typeof CommandMap !== "undefined" ? CommandMap : null; property: "popupTyping"; value: filterField.activeFocus; when: pop.visible }

    Binding { target: pop.contentItem; property: "objectName"; value: "scope:flyout" }   // Theme.scopeName
    property var track: null
    property bool download: false
    property var prompt: null      // PromptDialog, for the new-playlist name
    property var rows: []

    // the account's lists take a track that is a YouTube video, while signed in
    readonly property bool toAccount: AccountPlaylists.signedIn && !!track && AP.videoIdOf(track).length > 0
    function rowsFor(filter) {
        const local = []
        for (let i = 0; i < Library.playlists.count; i++) local.push(Library.playlists.get(i))
        return AP.targets(local, AccountPlaylists.playlists, toAccount, filter)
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
                                gx, gy, width, height)
        x = p.x
        y = p.y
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
            if (download && !Library.isInLibrary(track.id)) Library.addTrack(track, true)
            else if (download && !Library.isDownloaded(track.id)) Library.download(track.id)
            return
        }
        Library.addTrackToPlaylist(row.id, track)   // adds to library if missing
        if (download && !Library.isDownloaded(track.id)) Library.download(track.id)
    }
    function createOnYouTube() {
        const t = track, dl = download, typed = filterField.text.trim()
        close()
        if (!prompt) return
        prompt.promptDialog("New YouTube playlist name:", typed, (name) => {
            if (!name || !name.trim()) return
            AccountPlaylists.edit({ action: "create", title: name.trim(), videoIds: [AP.videoIdOf(t)] })
            if (dl && !Library.isInLibrary(t.id)) Library.addTrack(t, true)
            else if (dl && !Library.isDownloaded(t.id)) Library.download(t.id)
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
            Library.addTrack(t, false)
            Library.createPlaylist(name.trim(), t.id)
            if (dl && !Library.isDownloaded(t.id)) Library.download(t.id)
        })
    }

    // same rule as the menus: the blur region follows the size
    function applyGlass() {
        if (!pop.visible) return
        WindowCtl.setBlurRadius(Theme.radiusMd)
        WindowCtl.setBlurBehind(pop, Theme.menuBlur)
        WindowCtl.setBackgroundContrast(pop, Theme.menuBlur, Theme.glassContrast, Theme.glassSaturation)
    }
    onVisibleChanged: applyGlass()
    onWidthChanged: applyGlass()
    onHeightChanged: applyGlass()

    Surface {
        id: box
        anchors.fill: parent
        radius: Theme.radiusMd
        role: "menu"
        borderWidth: 1
        borderRole: "border"
        implicitHeight: col.implicitHeight + 8

        Column {
            id: col
            x: 4; y: 4
            width: parent.width - 8
            spacing: Theme.gap(4)

            Surface {
                readonly property string themeScope: "flyout.filter"
                readonly property string themeLabel: "Filter field"
                width: parent.width; height: Theme.sp(26)
                radius: Theme.radiusSm
                role: filterField.activeFocus ? "inputFocus" : "input"
                borderWidth: 1
                borderRole: filterField.activeFocus ? "borderStrong" : "border"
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
                InkText {
                    anchors { left: parent.left; leftMargin: 8; verticalCenter: parent.verticalCenter }
                    visible: filterField.text.length === 0
                    text: "Find a playlist"
                    ink: "textFaint"
                    font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                }
            }

            Surface {   // create sits above the list, where it is reached first
                readonly property string themeScope: "flyout.create"
                readonly property string themeLabel: "New playlist"
                width: parent.width; height: Theme.sp(28)
                radius: Theme.radiusSm
                role: createMa.containsMouse ? "hover" : ""
                InkText {
                    anchors { left: parent.left; leftMargin: 8; verticalCenter: parent.verticalCenter }
                    text: "Create playlist"
                    ink: "text"
                    font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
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
                radius: Theme.radiusSm
                role: createYtMa.containsMouse ? "hover" : ""
                InkText {
                    anchors { left: parent.left; leftMargin: 8; verticalCenter: parent.verticalCenter }
                    text: "Create YouTube playlist"
                    ink: "text"
                    font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                }
                MouseArea { id: createYtMa; anchors.fill: parent; hoverEnabled: true
                            onClicked: pop.createOnYouTube() }
            }
            Rectangle { width: parent.width; height: 1; color: Theme.border }

            ListView {
                id: rowList
                QQC.ScrollBar.vertical: rowBar
                width: parent.width
                height: Math.min(contentHeight, 240)
                clip: true
                model: pop.rows
                WheelScroll { target: parent }
                delegate: Surface {
                    required property var modelData
                    width: ListView.view.width - Theme.scrollGutter; height: Theme.sp(modelData.header ? 22 : 28)
                    radius: Theme.radiusSm
                    role: rowMa.containsMouse && !modelData.header ? "hover" : ""
                    InkText {
                        anchors { left: parent.left; leftMargin: 8; right: cnt.left; rightMargin: 6
                                  verticalCenter: parent.verticalCenter }
                        text: modelData.title
                        elide: Text.ElideRight
                        ink: modelData.header ? "textFaint" : "text"
                        font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                    }
                    InkText {
                        id: cnt
                        anchors { right: parent.right; rightMargin: 8; verticalCenter: parent.verticalCenter }
                        text: modelData.count
                        ink: "textFaint"
                        font { pixelSize: Theme.fs(10); family: Theme.fontFamily }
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
                ink: "textFaint"
                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
            }
        }
        MScrollBar { id: rowBar; scroller: rowList; y: col.y + rowList.y
                     readonly property string themeScope: "flyout.scrollbar"
                     readonly property string themeLabel: "Scrollbar" }
    }
}
