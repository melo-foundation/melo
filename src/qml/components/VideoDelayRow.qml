import QtQuick
import ".."
import "videodelay.js" as VideoDelay
import "errortext.js" as ErrorText
import "report.js" as Report

// A linked video's audio delay: label, value (typed), nudges, Auto. Changes
// apply at once, playing or not; the editor and Now Playing's video menu share it.
Column {
    id: row
    property string trackId
    property color face: Theme.roleColour("menu")
    readonly property var info: (Library.videoGen, Library.videoInfo(trackId))
    readonly property int offsetMs: info && info.offsetMs ? info.offsetMs : 0
    readonly property bool typing: field.activeFocus
    property bool syncing: false
    property string syncError: ""
    spacing: Theme.gap(4)

    function set(ms) { Library.setVideoOffset(trackId, VideoDelay.clamp(ms)) }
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
            PushButton { objectName: "delayLess"; label: "−"; pad: 18; onClicked: row.set(row.offsetMs - VideoDelay.STEP) }
            Surface {
                width: Theme.sp(84); height: Theme.btnH
                radius: Theme.radiusMd
                role: field.activeFocus ? "inputFocus" : "input"
                borderWidth: 1
                borderRole: field.activeFocus ? "borderStrong" : "border"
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
            PushButton { objectName: "delayMore"; label: "+"; pad: 18; onClicked: row.set(row.offsetMs + VideoDelay.STEP) }
            PushButton {
                objectName: "delayAuto"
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
