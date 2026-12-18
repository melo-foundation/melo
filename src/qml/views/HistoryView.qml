import QtQuick
import QtQuick.Controls as QQC
import ".."
import "../components"
import "../components/attach.js" as Attach
import "../components/history.js" as H

HostedView {
    id: view
    readonly property string themeScope: "history"
    property var store: null
    property var play: (t) => Player.playTrackData(t)
    property var trackMenu: null
    property string layout: "list"
    property var sources: []
    signal back()

    readonly property var rows: store ? store.rows : null
    readonly property bool compact: layout === "compact"

    function snapshot() { return ({ y: list.contentY - list.originY }) }
    property real restoreY: NaN
    function restore(k) { restoreY = k.y }
    function settle() {
        if (isNaN(restoreY)) return true
        if (list.count > 0 && list.contentHeight <= 0) return false
        list.contentY = list.originY + Math.min(restoreY, Math.max(0, list.contentHeight - list.height))
        restoreY = NaN
        return true
    }

    function pickProfile(key) {
        if (!store || store.profile === key) return
        store.profile = key
        list.contentY = list.originY
    }
    function openMenu(index, sx, sy) {
        if (!view.trackMenu || !store) return
        const id = rows.get(index).id
        view.trackMenu(store.trackAt(index), sx, sy,
                       [{ label: "Remove from history", rule: true, act: () => view.store.remove(id) }])
    }

    Item {
        id: pageHead
        objectName: "pageHeader"
        readonly property string themeScope: "pageHeader"
        readonly property int availW: Math.max(0, parent.width - Theme.inset("pageHeader", "left")
                                                              - Theme.inset("pageHeader", "right"))
        readonly property int colW: GridUi.listW(availW)
        y: Theme.pageHeaderAir
        x: Theme.inset("pageHeader", "left") + Math.round((availW - colW) / 2)
        width: colW
        height: Math.max(backBtn.height, titleText.height, profileChips.visible ? profileChips.height : 0)

        InkText {
            id: backBtn
            readonly property string themeScope: "history.back"
            readonly property string themeLabel: "Back"
            anchors.verticalCenter: parent.verticalCenter
            text: Theme.mark("back") + " " + qsTr("Back")
            ink: backMa.containsMouse ? "text" : "textDim"
            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
            MouseArea { id: backMa; anchors.fill: parent; hoverEnabled: true
                        onClicked: view.back() }
        }
        InkText {
            id: titleText
            readonly property string themeScope: "history.title"
            readonly property string themeLabel: "History title"
            anchors.left: backBtn.right
            anchors.leftMargin: Theme.gap(12)
            anchors.verticalCenter: parent.verticalCenter
            text: "History"
            ink: "text"
            step: Theme.typeOn ? "heading@14" : ""; font { pixelSize: Theme.fs(14, "heading"); weight: Theme.fw(Theme.weightBold, "heading@14"); family: Theme.fontFamily }
        }
        ChipBar {
            id: profileChips
            objectName: "historyProfiles"
            readonly property var profiles: view.store ? view.store.profiles : []
            anchors.left: titleText.right
            anchors.leftMargin: Theme.gap(16)
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            height: 26
            visible: profiles.length > 1
            chipScope: "history.chips"
            trackScope: "history.chipTrack"
            model: profiles.length > 1
                   ? [{ key: "", name: qsTr("All") }].concat(profiles.map((k) => ({ key: k, name: H.profileName(k) })))
                   : []
            chip: SelectTab {
                id: profChip
                required property int index
                required property var modelData
                style: Theme.chips
                label: modelData.name
                active: (view.store ? view.store.profile : "") === modelData.key
                hover: profMa.containsMouse; pressed: profMa.pressed
                fontSize: 11
                width: implicitWidth
                height: profileChips.height
                MouseArea { id: profMa; anchors.fill: parent; hoverEnabled: true
                            onClicked: view.pickProfile(profChip.modelData.key) }
            }
        }
    }

    ListView {
        id: list
        objectName: "historyList"
        QQC.ScrollBar.vertical: listBar
        anchors.top: pageHead.bottom
        anchors.topMargin: Theme.pageHeaderAir
        anchors.bottom: parent.bottom
        anchors.bottomMargin: GridUi.padBottom
        width: GridUi.listWidth(parent.width)
        x: GridUi.listX(parent.width)
        model: view.rows
        clip: true
        spacing: Theme.gap(2) - Theme.rowLead
        reuseItems: true
        cacheBuffer: 400
        onAtYEndChanged: if (atYEnd && count > 0 && view.store && view.store.more) view.store.loadMore()

        section.property: "group"
        section.criteria: ViewSection.FullString
        section.delegate: Item {
            id: head
            objectName: "historySection"
            required property string section
            readonly property string label: section
            width: Math.max(0, list.width - Theme.mainScrollGutter)
            height: Theme.sp(26)
            Surface { anchors.fill: parent; z: -1; role: "panelHeader" }
            InkText {
                anchors.left: parent.left; anchors.bottom: parent.bottom
                anchors.leftMargin: Theme.inset("row", "left"); anchors.bottomMargin: Theme.gap(4)
                text: head.label
                ink: "textFaint"
                font { pixelSize: Theme.fs(11); weight: Theme.weightBold
                       family: Theme.fontFamily; letterSpacing: 0.5 }
            }
        }

        delegate: Surface {
            ListView.onPooled: visible = false
            ListView.onReused: { visible = true; opacity = 1 }
            id: row
            objectName: "historyRow"
            required property int index
            required property var model
            width: Math.max(0, list.width - Theme.mainScrollGutter)
            height: Theme.sp(view.compact ? 26 : GridUi.rowH(width)) + Theme.rowLead
            radius: (Theme.radii.row < 0 ? height / 2 : Theme.radii.row)
            readonly property string themeElement: "listRow"
            readonly property string themeScope: "row"
            readonly property string meta: row.model.artist
                + " · " + H.sourceName(row.model.source, view.sources)
                + (row.model.when ? " · " + row.model.when : "")
            HoverMark { on: ma.containsMouse; line: view.compact ? cTitle : rowTitle }
            role: ma.containsMouse ? (ma.pressed ? "hoverPress" : "hover") : ""
            borderWidth: Theme.stateEdges ? 1 : 0
            borderRole: Theme.stateEdges ? Theme.stateEdgeOf(role, row) : ""
            borderKept: Theme.stateEdgeFill && Theme.stateFillOf(row).length > 0
            readonly property bool faced: Theme.rowFaced
            onFacedChanged: Attach.sync(row, faced, "RowFace.qml", "rowFace")
            Component.onCompleted: Attach.sync(row, faced, "RowFace.qml", "rowFace")

            Row {
                anchors.fill: parent
                anchors.topMargin: Theme.rowPad("top", view.compact)
                anchors.bottomMargin: Theme.rowPad("bottom", view.compact)
                anchors.leftMargin: Theme.inset("row", "left") + (view.compact ? 2 : 0)
                anchors.rightMargin: Theme.rowInset("right", view.compact ? 8 : 0)
                spacing: view.compact ? 8 : 10

                Skeleton {
                    id: thumb
                    picture: rowImg
                    visible: !view.compact
                    width: GridUi.rowThumbW(row.width)
                    height: Math.round(width * 9 / 16); radius: Theme.radii.small
                    anchors.verticalCenter: parent.verticalCenter
                    shimmer: false
                    Image { id: rowImg; anchors.fill: parent
                            property bool everShown: false
                            onVisibleChanged: if (visible) everShown = true
                            Component.onCompleted: if (visible) everShown = true
                            source: !(visible || everShown) ? "" : GridUi.art(row.model.thumbnail, visible, parent, GridUi.srcOf(row.model)); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
                            fillMode: Image.PreserveAspectCrop; asynchronous: true
                            sourceSize: GridUi.cellPictures ? GridUi.decodeSize(width, height, Screen.devicePixelRatio, GridUi.rowPx) : Qt.size(GridUi.rowPx, 0)
                            opacity: status === Image.Ready || GridUi.held(status, implicitWidth) ? 1 : 0; Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } } }
                }
                Column {
                    visible: !view.compact
                    width: Math.max(0, parent.width - thumb.width - parent.spacing)
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(2)
                    ScrollText { id: rowTitle; width: parent.width; text: row.model.title; ink: "text"
                                 hoverSource: ma
                                 step: Theme.typeOn ? "rowTitle@13" : ""; font { pixelSize: Theme.fs(13, "rowTitle"); weight: Theme.rowWeight(false, Theme.weightMedium, "rowTitle@13"); family: Theme.fontFamily } }
                    ScrollText { width: parent.width; text: row.meta; ink: "textDim"
                                 hoverSource: ma
                                 step: Theme.typeOn ? "rowMeta@11" : ""; font { pixelSize: Theme.fs(11, "rowMeta"); family: Theme.fontFamily } }
                }

                ScrollText {
                    id: cTitle
                    visible: view.compact
                    anchors.verticalCenter: parent.verticalCenter
                    width: Math.max(0, Math.min(implicitWidth,
                           Math.max(80, parent.width - parent.spacing - cMeta.implicitWidth)))
                    text: row.model.title; ink: "text"
                    hoverSource: ma
                    step: Theme.typeOn ? "rowTitle@13" : ""; font { pixelSize: Theme.fs(13, "rowTitle"); weight: Theme.rowWeight(false, Theme.weightMedium, "rowTitle@13"); family: Theme.fontFamily }
                }
                ScrollText {
                    id: cMeta
                    visible: view.compact
                    anchors.baseline: cTitle.baseline
                    width: Math.max(0, parent.width - parent.spacing - cTitle.width)
                    text: row.meta; ink: "textDim"
                    hoverSource: ma
                    step: Theme.typeOn ? "rowMeta@11" : ""; font { pixelSize: Theme.fs(11, "rowMeta"); family: Theme.fontFamily }
                }
            }

            MouseArea {
                id: ma
                anchors.fill: parent
                hoverEnabled: true
                acceptedButtons: Qt.LeftButton | Qt.RightButton
                onClicked: (m) => {
                    if (!view.store) return
                    if (m.button === Qt.RightButton) {
                        const p = ma.mapToItem(null, m.x, m.y)
                        view.openMenu(row.index, p.x, p.y)
                    } else if (view.play) view.play(view.store.trackAt(row.index))
                }
            }
        }
    }
    MScrollBar { id: listBar; scroller: list; mainWindow: true
                 readonly property string themeScope: "history.scrollbar"
                 readonly property string themeLabel: "History scrollbar" }

    EmptyNote {
        objectName: "historyEmpty"
        readonly property string themeScope: "history.empty"
        readonly property string themeLabel: "No plays"
        area: centred ? view : list
        visible: (!view.rows || view.rows.count === 0) && !(view.store && view.store.loading)
        text: "No plays"
    }
}
