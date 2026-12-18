import QtQuick
import ".."
import "../.."

Item {
    id: scene
    objectName: "themePreview"
    width: 560; height: 350
    Component.onCompleted: Theme.held = true
    readonly property var tracks: [
        { t: "Morning Static", a: "Low Orbit", n: 1 }, { t: "Paper Lanterns", a: "Kestrel & The Tide", n: 2 },
        { t: "A Title Long Enough That It Has To Stop", a: "The Ensemble Of Many Names", n: 3 }]
    function settle() { bar.finishShown() }
    readonly property bool settled: {
        const lay = bar.shownItem as BarLayout
        return !!lay && bar.shownLayout === bar.layout && lay.ready && !bar.swapping && !bar.pending && !bar.morphing
            && lay.fade === (lay.alt ? 1 : 0) && Math.abs(bar.height - bar.settledHeight) < 0.5
    }
    readonly property real rowH: GridUi.cellHFor(page.cellW) - Theme.gap(8)
    readonly property real scrollY: 2 * Theme.pageHeaderAir + head.height + rowH > page.height ? Theme.pageHeaderAir + head.height : 0

    Rectangle {
        anchors.fill: parent
        gradient: Gradient {
            GradientStop { position: 0; color: "#4a5361" }
            GradientStop { position: 1; color: "#2d323b" }
        }
    }
    Item {
        id: windowGround
        anchors.fill: parent
        layer.enabled: Theme.anyAdaptive && Theme.adaptiveUsers > 0
        Component.onCompleted: Theme.backdrop = windowGround
        Surface { anchors.fill: parent; role: "window"; radius: Theme.windowRadius; backdrop: null }
    }
    Loader {
        id: bgLoader
        anchors.fill: parent
        z: ({ overPage: 2.5, overPanels: 2.5, overBar: 4, overFrame: 4, top: 4 })[Theme.bgDepth] || 0.5
        source: "../BackgroundLayer.qml"
        onLoaded: {
            const b = item as Item
            item.hold = true
            b.layer.enabled = true
            item.cornerTop = Qt.binding(() => Theme.windowRadius)
            item.cornerBottom = Qt.binding(() => Theme.windowRadius)
            Theme.bgOver = b
            Theme.bgOverDrawn = Qt.binding(() => b["drawn"] === true && Theme.bgDepth === "onPanels")
        }
    }
    readonly property Item bg: bgLoader.item as Item
    Column {
        anchors.fill: parent
        z: 2
        TitleBar {
            width: parent.width
            backdrop: windowGround
            radiusCap: Theme.windowRadius
            overBackground: true
            pinMode: "none"
            win: null
        }
        Surface {
            readonly property string themeScope: "header"
            width: parent.width
            height: 46 + tabs.height
            role: "chrome"
            backdrop: windowGround
            overBackground: true
            Surface {
                x: 14; y: 9; width: parent.width - 28; height: 28
                role: "input"
                borderRole: "border"; borderWidth: 1
                radius: Theme.radii.medium
                Icon { x: 9; anchors.verticalCenter: parent.verticalCenter; name: "search"; size: Theme.glyph(14); ink: "textFaint" }
                InkText { x: 30; anchors.verticalCenter: parent.verticalCenter; text: "Search"; ink: "textFaint"
                          font { pixelSize: Theme.fs(12); family: Theme.fontFamily } }
            }
            AppTabBar { id: tabs; y: 44; width: parent.width; backdrop: windowGround; ground: false }
        }
        Surface {
            id: page
            readonly property string themeScope: "page"
            width: parent.width
            height: scene.height - y - bar.settledHeight
            role: "page"
            overBackground: true
            clip: true
            readonly property real availW: width - 2 * GridUi.padLeft
            readonly property int cols: 3
            readonly property real fitW: 8 + (height - Theme.pageHeaderAir + Theme.gap(8) - 1) / (9 / 16 + GridUi.captionBand / 160)
            readonly property real cellW: Math.floor(Math.min(availW / cols, fitW))
            Item {
                id: head
                visible: scene.scrollY === 0
                x: GridUi.padLeft; y: Theme.pageHeaderAir - scene.scrollY
                width: page.availW
                height: Math.max(titleRow.height, playAll.height)
                Row {
                    id: titleRow
                    spacing: Theme.gap(10)
                    anchors.verticalCenter: parent.verticalCenter
                    InkText { text: "Library"; ink: "text"
                              readonly property string themeScope: "library.heading"
                              step: Theme.typeOn ? "heading@16" : ""
                              font { pixelSize: Theme.fs(16, "heading"); weight: Theme.fw(Theme.weightBold, "heading@16"); family: Theme.fontFamily } }
                }
                PushButton { id: playAll; readonly property string themeScope: "library.playAll"
                             intent: "pageAction"; pad: 20; label: "Play All"
                             anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter }
            }
            Grid {
                x: GridUi.padLeft + Math.floor((page.availW - page.cols * page.cellW) / 2)
                y: head.y + head.height + Theme.pageHeaderAir
                columns: page.cols
                Repeater {
                    model: scene.tracks.slice(0, page.cols)
                    Item {
                        required property var modelData
                        required property int index
                        width: page.cellW; height: GridUi.cellHFor(page.cellW)
                        MediaTile {
                            anchors.fill: parent
                            anchors.leftMargin: Theme.gap(4); anchors.rightMargin: Theme.gap(4)
                            anchors.bottomMargin: Theme.gap(8)
                            title_: modelData.t
                            meta_: modelData.a
                            duration: 240
                            selected: index === 0
                            art: Qt.resolvedUrl("preview-art/local-look-" + String(modelData.n).padStart(3, "0") + ".png")
                        }
                    }
                }
            }
        }
    }
    PlayerBar {
        id: bar
        z: 3
        width: parent.width
        anchors.bottom: parent.bottom
        layout: "barMain:" + Theme.barMain
        settleLayout: layout
        backing: Theme.backMain
        edgeRadius: Theme.windowRadius
    }
}
