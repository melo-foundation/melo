import QtQuick
import ".."

// The library's review list: one column per field, current against suggested,
// a changed field highlighted, then the score and Accept / Reject. It sits in the
// library view's header, which the view builds: no element scope of its own.
Column {
    id: reviewList
    // tracks held for review: { id, artist, title, album, year, suggested: TrackMetadata }
    property var items: []
    signal settled(string id, bool accepted)
    readonly property var fields: ["artist", "title", "album", "year"]
    spacing: Theme.gap(10)
    readonly property real lineH: Theme.ctl(20)
    readonly property real labelW: Theme.ctl(76)
    readonly property real yearW: Theme.ctl(40)
    readonly property real scoreW: Theme.ctl(40)
    readonly property real btnsW: Theme.ctl(140)
    readonly property real gapW: Theme.gap(8)
    readonly property real textW: Math.max(0, width - labelW - yearW - scoreW - btnsW - 5 * gapW)
    readonly property var cols: [labelW, textW * 0.28, textW * 0.4, textW * 0.32, yearW]
    component Cell: InkText {
        font.capitalization: Theme.contentCaps
        property int col: 0
        property bool changed: false
        width: reviewList.cols[col]
        height: reviewList.lineH
        verticalAlignment: Text.AlignVCenter
        elide: Text.ElideRight
        maximumLineCount: 1
        font { pixelSize: Theme.fs(11); family: Theme.fontFamily
               weight: changed ? Theme.weightBold : Theme.weightBase }
    }
    Row {
        spacing: reviewList.gapW
        Repeater {
            model: ["", "Artist", "Title", "Album", "Year"]
            delegate: Cell { required property string modelData
                             required property int index
                             col: index; text: modelData; ink: "textFaint" }
        }
        Cell { width: reviewList.scoreW; text: "Score"; ink: "textFaint" }
    }
    Repeater {
        model: reviewList.items
        delegate: Column {
            id: reviewItem
            required property var modelData
            readonly property var sug: modelData.suggested || {}
            readonly property var now: [modelData.artist || "", modelData.title || "", modelData.album || "",
                                        modelData.year ? String(modelData.year) : ""]
            readonly property var next: [sug.artist || "", sug.cleanTitle || "", sug.album || "", sug.year ? String(sug.year) : ""]
            width: parent.width
            spacing: 0
            Row {
                spacing: reviewList.gapW
                Cell { col: 0; text: "Now"; ink: "textFaint" }
                Repeater {
                    model: 4
                    delegate: Cell { required property int index
                                     objectName: "now-" + reviewList.fields[index]
                                     col: index + 1; ink: "textDim"
                                     text: reviewItem.now[index] || "–" }
                }
            }
            Item {
                width: parent.width
                height: Math.max(sugRow.height, reviewBtns.height)
                Row {
                    id: sugRow
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: reviewList.gapW
                    Cell { col: 0; text: "Suggested"; ink: "textFaint" }
                    Repeater {
                        model: 4
                        delegate: Cell { required property int index
                                         objectName: "suggested-" + reviewList.fields[index]
                                         col: index + 1
                                         changed: reviewItem.next[index] !== "" && reviewItem.next[index] !== reviewItem.now[index]
                                         ink: changed ? "highlight" : "text"
                                         text: reviewItem.next[index] || "–" }
                    }
                    Cell { objectName: "reviewScore"; width: reviewList.scoreW
                           text: Math.round((reviewItem.sug.confidence || 0) * 100) + "%"; ink: "textDim" }
                }
                Row {
                    id: reviewBtns
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(6)
                    PushButton { objectName: "reviewAccept"; label: "Accept"; pad: 16
                                 onClicked: reviewList.settled(reviewItem.modelData.id, true) }
                    PushButton { objectName: "reviewReject"; label: "Reject"; pad: 16
                                 onClicked: reviewList.settled(reviewItem.modelData.id, false) }
                }
            }
        }
    }
}
