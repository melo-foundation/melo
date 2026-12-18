import QtQuick
import ".."
import "videodelay.js" as VideoDelay
import "errortext.js" as ErrorText
import "report.js" as Report

Column {
    id: row
    property string trackId
    property bool picture: false
    property color face: Theme.roleColour("menu")
    property int shownGen: 0
    Connections { target: row.picture ? Player : null; function onShownPictureChanged() { row.shownGen++ } }
    readonly property var info: row.picture ? (row.shownGen, Player.shownPicture()) : (Library.videoGen, Library.videoInfo(trackId))
    readonly property int offsetMs: !info ? 0 : row.picture ? (info.delayMs || 0) : (info.offsetMs || 0)
    readonly property bool typing: field.activeFocus
    property bool syncing: false
    property string syncError: ""
    spacing: Theme.gap(4)

    function set(ms) {
        if (row.picture) Player.setPictureDelay(VideoDelay.clamp(ms))
        else Library.setVideoOffset(trackId, VideoDelay.clamp(ms))
    }
    function commitTyped() {
        const v = VideoDelay.parse(field.text)
        if (v !== null) set(v)
        field.text = VideoDelay.format(row.offsetMs)
    }
    onTrackIdChanged: { syncing = false; syncError = "" }
    onOffsetMsChanged: if (!field.activeFocus) field.text = VideoDelay.format(offsetMs)
    Component.onCompleted: field.text = VideoDelay.format(offsetMs)

    Connections {
        target: Player
        function onVideoSyncDone(id, ok, ms, error) {
            if (id !== row.trackId) return
            row.syncing = false
            row.syncError = ok ? "" : error
        }
    }

    Item {
        readonly property string themeScope: "videoDelay.row"
        readonly property string themeLabel: "Audio delay"
        width: row.width
        height: Theme.sp(26)
        InkText {
            id: lbl
            anchors.left: parent.left
            anchors.verticalCenter: parent.verticalCenter
            text: "Audio delay"
            ink: "textDim"
            font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
        }
        Row {
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            spacing: Theme.gap(4)
            PushButton { objectName: "delayLess"; glyph: "minus"; label: "Less"; pad: 18; onClicked: row.set(row.offsetMs - VideoDelay.STEP) }
            InputField {
                textInput: field
                width: Theme.sp(84); height: Theme.btnH
                radius: Theme.radii.medium
                TextInput {
                    id: field
                    objectName: "delayField"
                    anchors.fill: parent
                    anchors.leftMargin: Theme.gap(6); anchors.rightMargin: Theme.gap(6)
                    horizontalAlignment: TextInput.AlignRight
                    verticalAlignment: TextInput.AlignVCenter
                    color: Theme.text
                    clip: true
                    selectByMouse: true
                    font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                    onAccepted: { row.commitTyped(); focus = false }
                    onActiveFocusChanged: if (!activeFocus) row.commitTyped()
                    Keys.onEscapePressed: { text = VideoDelay.format(row.offsetMs); focus = false }
                    Keys.onUpPressed: row.set(row.offsetMs + VideoDelay.STEP)
                    Keys.onDownPressed: row.set(row.offsetMs - VideoDelay.STEP)
                }
            }
            PushButton { objectName: "delayMore"; glyph: "plus"; label: "More"; pad: 18; onClicked: row.set(row.offsetMs + VideoDelay.STEP) }
            PushButton {
                objectName: "delayAuto"
                visible: !row.picture
                label: row.syncing ? "Syncing…" : "Auto"
                enabled: !row.syncing
                onClicked: { row.syncing = true; row.syncError = ""; Player.autoSyncVideo(row.trackId) }
            }
        }
    }
    InlineError {
        readonly property string themeScope: "videoDelay.error"
        readonly property string themeLabel: "Auto sync error"
        readonly property var t: row.syncError.length ? ErrorText.videoSync(row.syncError) : null
        objectName: "syncError"
        width: Math.min(implicitWidth, row.width); height: visible ? implicitHeight : 0
        face: row.face
        message: t ? t.text : ""
        actions: !t ? [] : (t.fix === "retry" ? [{ id: "retry", label: "Try again" }] : [])
                           .concat(t.report ? [{ id: "report", label: "Report\u2026" }] : [])
        onTriggered: (id) => {
            if (id === "report") { Report.send(Settings, "videoSync", "", { message: t.text, error: row.syncError }); return }
            row.syncing = true; row.syncError = ""; Player.autoSyncVideo(row.trackId)
        }
    }
}
