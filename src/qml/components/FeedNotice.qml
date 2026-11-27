import QtQuick
import ".."

// A feed item's place after Not interested or Don't recommend channel: what
// YouTube says, and Undo where it gave an undo token. Built on the delegate
// (Attach) only while it has a notice. The host gives `notice`, `noticeUndo`,
// `noticeCard` (a card, else a row), `noticeInset` (inside a grid cell's
// margins) and `undoFeedback()`.
Item {
    id: n
    objectName: "feedNotice"
    readonly property var host: parent
    readonly property bool card: !!host && host.noticeCard === true
    readonly property bool inset: !!host && host.noticeInset === true
    anchors.fill: parent
    // the rec grid tile's margins
    anchors.leftMargin: inset ? Theme.gap(4) : 0
    anchors.rightMargin: inset ? Theme.gap(4) : 0
    anchors.bottomMargin: inset ? Theme.gap(8) : 0
    z: 5

    // the item under it neither plays nor opens its menu
    MouseArea { anchors.fill: parent; hoverEnabled: true; acceptedButtons: Qt.AllButtons }

    Surface {
        id: ground
        visible: n.card
        anchors.fill: parent
        radius: (Theme.radii.card < 0 ? height / 2 : Theme.radii.card)
        role: "card"
        // MediaTile's edge, where the theme names one
        borderRole: Theme.edgeKey("card", ground)
        borderWidth: borderRole.length > 0 ? 1 : 0
        readonly property string themeElement: "card"
        readonly property string themeScope: "card"
    }

    readonly property real gap: Theme.gap(8)
    readonly property real block: say.height + (undo.visible ? gap + undo.height : 0)

    InkText {
        id: say
        objectName: "feedNoticeText"
        text: n.host ? n.host.notice : ""
        ink: "textDim"
        elide: Text.ElideRight
        wrapMode: n.card ? Text.WordWrap : Text.NoWrap
        maximumLineCount: n.card ? 3 : 1
        horizontalAlignment: n.card ? Text.AlignHCenter : Text.AlignLeft
        font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
        x: n.card ? n.gap : Theme.inset("row", "left")
        width: n.card ? n.width - 2 * n.gap
                      : Math.max(0, n.width - x - Theme.rowInset("right", 0) - (undo.visible ? undo.width + n.gap : 0))
        y: n.card ? Math.round((n.height - n.block) / 2) : Math.round((n.height - height) / 2)
    }
    PushButton {
        id: undo
        objectName: "feedNoticeUndo"
        visible: !!n.host && n.host.noticeUndo.length > 0
        label: "Undo"
        x: n.card ? Math.round((n.width - width) / 2) : n.width - width - Theme.rowInset("right", 0)
        y: n.card ? say.y + say.height + n.gap : Math.round((n.height - height) / 2)
        onClicked: if (n.host) n.host.undoFeedback()
    }
}
