import QtQuick
import Qt5Compat.GraphicalEffects
import ".."
import "accounts.js" as Accounts
import "../style/glyphsets.js" as GlyphSets

// The identity melo speaks as, in the title bar, switchable there. Every
// installed browser, every guest cookie profile, and no account; a signed-in
// browser shows which Google account it is, and the title bar shows that
// account's name and photo while it is the one in use.
Item {
    id: acct

    signal newProfileRequested()
    // the window's PromptDialog: picking a browser melo may not read asks there
    property var prompt: null

    // the list and who each account is come from AccountStore, which the
    // wizard and the settings window read too, so all three agree
    readonly property var entries: AccountStore.entries
    readonly property string title: Accounts.titleOf(acct.entries)
    readonly property string photo: Accounts.photoOf(acct.entries)
    readonly property bool busy: Accounts.busyOf(acct.entries)

    implicitHeight: Theme.ctl(20)
    // summed here, not read from the row, which lays out a frame late
    readonly property real fixedW: (avatar.visible ? avatar.width + row.spacing : 0)
        + (busyMark.visible ? busyMark.implicitWidth + row.spacing : 0) + chevron.width
        + (accountMark.visible ? accountMark.implicitWidth : 0)
    implicitWidth: Math.min(Theme.ctl(170), Theme.gap(4) + fixedW + (nameText.visible ? nameText.width + row.spacing : 0))
    // px it may take: the name elides into it, and drops below a few letters' worth
    property real room: 1e9
    readonly property real nameRoom: room - Theme.gap(4) - fixedW - row.spacing

    function choose(e) { AccountStore.choose(e, acct.prompt) }

    function menuRows() {
        const rows = acct.entries.map((e) => ({
            label: e.label, check: e.active, act: () => acct.choose(e),
        }))
        rows.push({ label: "New profile…", rule: true, act: () => acct.newProfileRequested() })
        return rows
    }
    // rows are rebuilt as statuses arrive, so a browser's account appears in
    // the open menu rather than on the next open
    onEntriesChanged: if (acctMenu.visible && acctMenu.owner === acct) acctMenu.actions = menuRows()

    Row {
        id: row
        anchors.verticalCenter: parent.verticalCenter
        anchors.left: parent.left
        spacing: Theme.gap(5)
        Item {
            id: avatar
            visible: acct.photo.length > 0
            width: visible ? Theme.ctl(16) : 0
            height: Theme.ctl(16)
            anchors.verticalCenter: parent.verticalCenter
            Image {
                id: photoImg
                anchors.fill: parent
                source: acct.photo
                sourceSize: Qt.size(64, 64)
                fillMode: Image.PreserveAspectCrop
                smooth: true
                asynchronous: true
                visible: false
            }
            Rectangle { id: photoMask; anchors.fill: parent; radius: width / 2; visible: false }
            OpacityMask { anchors.fill: parent; source: photoImg; maskSource: photoMask }
        }
        InkText {
            id: nameText
            anchors.verticalCenter: parent.verticalCenter
            visible: acct.nameRoom >= Theme.ctl(40)
            width: Math.min(Theme.ctl(130), implicitWidth, acct.nameRoom)
            elide: Text.ElideRight
            text: acct.title
            ink: "textOnTitle"
            opacity: acctMa.containsMouse ? 1 : 0.8
            Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 140 } }
            step: Theme.typeOn ? "account@" + Theme.titleFontSize : ""
            font { pixelSize: Theme.fs(Theme.titleFontSize, "account"); family: Theme.fontFamily }
            // moved by what rounding the button and the row took off its row's middle, on a device px
            transform: Translate {
                readonly property real dpr: GridUi.dpr > 0 ? GridUi.dpr : 1
                y: Math.round(((acct.parent ? acct.parent.height / 2 - acct.y : acct.height / 2) - row.y - row.height / 2) * dpr) / dpr
            }
        }
        Spinner {
            id: busyMark
            objectName: "accountBusy"
            anchors.verticalCenter: parent.verticalCenter
            running: acct.busy
            implicitWidth: Theme.ctl(11); implicitHeight: Theme.ctl(11)
            color: nameText.color
        }
        Icon {
            id: chevron
            // centred on the row it sits in, unrounded: rounding the button and the row puts it a px high
            y: (acct.parent ? acct.parent.height / 2 - acct.y : acct.height / 2) - row.y - height / 2
            visible: !Theme.glyphIsText("chevron")
            // in a glyph set's line (heavy, solid): the name's cap height, in the title glyphs' stroke
            readonly property bool setLine: Theme.glyphStyleOf.chevron !== undefined && Theme.glyphStyleOf.chevron !== "line"
            readonly property real cellH: acct.parent ? acct.parent.height : acct.height
            width: visible ? (setLine ? size * 0.75 : Theme.ctl(8)) : 0
            size: setLine ? Math.round(Theme.capFace(Theme.fontFamily, nameText.font.weight).cap * nameText.font.pixelSize / 0.75) : Theme.glyph(8)
            strokePx: setLine ? GlyphSets.heavySw * Theme.cellGlyph("search", cellH, 13) / 24 : 0
            name: "chevron"
            ink: "textOnTitle"
            opacity: setLine || acctMa.containsMouse ? 1 : 0.8
        }
        // a theme drawing its glyphs as characters: its forward mark in the name's own type
        InkText {
            id: accountMark
            objectName: "accountMark"
            anchors.verticalCenter: parent.verticalCenter
            visible: Theme.glyphIsText("chevron")
            text: Theme.mark("forward")
            ink: "textOnTitle"
            opacity: acctMa.containsMouse ? 1 : 0.8
            font { pixelSize: Theme.fs(Theme.titleFontSize, "account"); family: Theme.fontFamily }
        }
    }

    MouseArea {
        id: acctMa
        anchors.fill: parent
        hoverEnabled: true
        onClicked: acct.openMenu()
    }

    function openMenu() {
        AccountStore.refresh(true)
        const win = acct.Window.window
        if (!win) return
        const p = acct.mapToItem(null, 0, acct.height + Theme.gap(4))
        acctMenu.openAt(win, p.x, p.y, acct.menuRows(), acct)
    }

    DropMenu { id: acctMenu }
}
