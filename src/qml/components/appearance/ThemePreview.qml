import QtQuick
import ".."
import "../.."

// melo in miniature for a theme's bake: the app's own title bar, header,
// tabs, cards, controls and player bar with the theme's own bar layout. It
// runs only in PreviewBaker's engine, whose ThemeBackend is the theme being
// baked, so everything here draws in that theme. Laid out at 960x600; the
// baker scales the picture to the tile.
Item {
    id: scene
    objectName: "themePreview"
    width: 960; height: 600
    Component.onCompleted: Theme.held = true   // still frames
    // the bar's rows build over idle frames; the baker asks for them now
    function settle() { bar.finishShown() }
    // the bar on its layout, built and still: the baker reads the picture once this is true
    // (bar-golden.sh's settled test, less the frame swap a baker's window never makes)
    readonly property bool settled: {
        const lay = bar.shownItem as BarLayout
        return !!lay && bar.shownLayout === bar.layout && lay.ready && !bar.swapping && !bar.pending && !bar.morphing
            && lay.fade === (lay.alt ? 1 : 0) && Math.abs(bar.height - bar.settledHeight) < 0.5
    }

    // the desk under a see-through theme
    Rectangle {
        anchors.fill: parent
        gradient: Gradient {
            GradientStop { position: 0; color: "#4a5361" }
            GradientStop { position: 1; color: "#2d323b" }
        }
    }
    // the window's ground, as Main's: what an adaptive surface samples
    Item {
        id: windowGround
        anchors.fill: parent
        layer.enabled: Theme.anyAdaptive && Theme.adaptiveUsers > 0
        Component.onCompleted: Theme.backdrop = windowGround
        Surface {
            anchors.fill: parent
            role: "window"
            radius: Theme.windowRadius
            backdrop: null
        }
    }
    // by source: the Melo module is the app's, and a test engine has none
    Loader {
        id: bgLoader
        anchors.fill: parent
        // by depth: under the panels, over them and under the bar, or over the bar
        z: ({ overPage: 2.5, overPanels: 2.5, overBar: 4, overFrame: 4, top: 4 })[Theme.bgDepth] || 0.5
        source: "../BackgroundLayer.qml"
        // the structural surfaces draw it over their fill, as Main's do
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
            id: header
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
                radius: Theme.radiusMd
                Icon { x: 9; anchors.verticalCenter: parent.verticalCenter; name: "search"; size: Theme.glyph(14); ink: "textFaint" }
                InkText { x: 30; anchors.verticalCenter: parent.verticalCenter; text: "Search"; ink: "textFaint"
                          font { pixelSize: Theme.fs(12); family: Theme.fontFamily } }
            }
            AppTabBar {
                id: tabs
                y: 44
                width: parent.width
                backdrop: windowGround
                ground: false
            }
        }
        Surface {
            readonly property string themeScope: "page"
            width: parent.width
            height: scene.height - y - bar.height
            role: "page"
            overBackground: true
            clip: true
            InkText { x: 22; y: 14; text: "Library"; ink: "text"
                      font { pixelSize: Theme.fs(20); family: Theme.fontFamily; weight: Theme.weightMedium } }
            Row {
                x: 22; y: 54
                spacing: 16
                Repeater {
                    model: [{ t: "Album title", m: "Artist · 12 tracks", sel: false }, { t: "Playing", m: "Artist", sel: true }]
                    MediaTile {
                        required property var modelData
                        width: 180; height: 230
                        title_: modelData.t
                        meta_: modelData.m
                        selected: modelData.sel
                    }
                }
                Column {
                    spacing: 14
                    PushButton { label: "Play All" }
                    PushButton { label: "Save"; accent: true }
                    MSlider { width: 180; value: 0.6 }
                    MToggle { checked: true }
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
