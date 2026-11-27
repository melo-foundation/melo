import QtQuick
import ".."
import "../.."

// One style's picture: only the part of melo that style changes, in the
// theme being baked (the worn theme with the style on it), at the size the
// list shows it. Runs in PreviewBaker's engine only; the player bar kinds lay
// the bar out at barW and scale it to the picture's width.
Item {
    id: sd
    objectName: "styleDetail"
    property string kind: ""
    width: 200; height: 84
    Component.onCompleted: Theme.held = true   // still frames
    function settle() { const b = barLoader.item as PlayerBar; if (b) b.finishShown() }
    readonly property bool barKind: kind === "player" || kind === "layout"
    readonly property real barW: 720
    readonly property real pad: Math.round(height * 0.12)
    function legible(b) {
        const o = Object.assign({}, b.options || {})
        if (b.type === "starfield") {
            o.scaleMode = "off"
            o.count = Math.round(Number(o.count || 200) * 0.4)
        } else if (b.type === "particles") {
            o.scaleMode = "off"
            o.count = Math.round(Number(o.count || 80) * 0.3)
            o.lineDistance = Number(o.lineDistance || 120) * 0.4
        }
        return Object.assign({}, b, { opacity: 1, options: o })
    }

    // the desk under a see-through surface: busy, so opacity reads
    Item {
        id: desk
        anchors.fill: parent
        readonly property bool busy: sd.kind === "behaviour"
        Rectangle {
            anchors.fill: parent
            gradient: Gradient {
                GradientStop { position: 0; color: "#4a5361" }
                GradientStop { position: 1; color: "#2d323b" }
            }
        }
        Repeater {
            model: desk.busy ? 9 : 0
            Rectangle {
                required property int index
                x: index * sd.width / 8 - sd.height * 0.3
                y: -sd.height * 0.2
                width: sd.width / 16; height: sd.height * 1.4
                rotation: 24
                color: ["#e8b04a", "#4ab0e8", "#e85a7a", "#7ae85a"][index % 4]
            }
        }
    }

    // ---- background: the background itself, filling the picture ----
    Loader {
        anchors.fill: parent
        active: sd.kind === "background"
        sourceComponent: Item {
            Surface { id: bgGround; anchors.fill: parent; role: "window"; backdrop: null }
            Loader {
                anchors.fill: parent
                source: "../BackgroundLayer.qml"
                // at full strength, so each type reads at this size; stars and
                // dots unshrunk, fewer, their lines shorter
                onLoaded: { item.hold = true; item.stored = Qt.binding(() => sd.legible(Theme.background)) }
            }
        }
    }

    // ---- window: a corner with its title bar and border ----
    Loader {
        anchors.fill: parent
        active: sd.kind === "window"
        sourceComponent: Item {
            Item {
                id: corner
                x: sd.pad * 1.6; y: sd.pad * 1.6
                width: sd.width * 1.5; height: sd.height * 1.5
                readonly property real r: Theme.windowRadius
                Surface { id: winGround; anchors.fill: parent; role: "window"; radius: corner.r; backdrop: null }
                Column {
                    anchors.fill: parent
                    TitleBar {
                        id: tb
                        width: parent.width
                        backdrop: winGround
                        radiusCap: corner.r
                        pinMode: "none"
                        win: null
                    }
                    Surface {
                        width: parent.width
                        height: Theme.sp(30)
                        role: "chrome"
                        backdrop: winGround
                    }
                }
                WindowBorder {
                    anchors.fill: parent
                    visible: Theme.windowBorder
                    borderLeft: Theme.borderLeft; borderTop: Theme.borderTop
                    borderRight: Theme.borderRight; borderBottom: Theme.borderBottom
                    titleHeight: Theme.borderTitle ? tb.height : 0
                    titleRim: Theme.borderTitleRim
                    titleFade: Theme.borderTitleFade
                    radiusTL: corner.r; radiusTR: corner.r; radiusBL: corner.r; radiusBR: corner.r
                    backdrop: winGround
                }
            }
        }
    }

    // ---- font weight: a title and a line of text ----
    Loader {
        anchors.fill: parent
        active: sd.kind === "type"
        sourceComponent: Surface {
            role: "page"
            backdrop: null
            Column {
                x: Theme.gap(12)
                anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.gap(2)
                InkText { font.capitalization: Theme.contentCaps; text: "Album title"; ink: "text"
                          font { pixelSize: Theme.fs(16); family: Theme.fontFamily; weight: Theme.weightMedium } }
                InkText { font.capitalization: Theme.contentCaps; text: "Artist · 12 tracks · 48 min"; ink: "textDim"
                          font { pixelSize: Theme.fs(12); family: Theme.fontFamily; weight: Theme.weightBase } }
            }
        }
    }

    // ---- controls: tabs, chips, a button, a toggle and a slider ----
    Loader {
        anchors.fill: parent
        active: sd.kind === "controls"
        sourceComponent: Surface {
            role: "page"
            backdrop: null
            Column {
                x: Theme.gap(10); y: Theme.gap(8)
                spacing: Theme.gap(6)
                Item {
                    width: tabRow.width; height: tabRow.height
                    SegmentTrack { strip: tabRow; style: Theme.viewTabs; separator: Theme.tabSeparator }
                    Row {
                        id: tabRow
                        spacing: Theme.viewTabs === "segment" ? 0 : Theme.gap(Theme.tabGap)
                        Repeater {
                            model: ["Home", "Library", "Queue"]
                            SelectTab { required property string modelData; required property int index
                                        label: modelData; active: index === 0; style: Theme.viewTabs
                                        height: Theme.tabHeight }
                        }
                    }
                }
                Row {
                    spacing: Theme.gap(8)
                    Item {
                        width: chipRow.width; height: chipRow.height
                        anchors.verticalCenter: parent.verticalCenter
                        SegmentTrack { strip: chipRow; style: Theme.chips; separator: Theme.chipSeparator }
                        Row {
                            id: chipRow
                            spacing: Theme.chips === "segment" ? 0 : Theme.gap(6)
                            Repeater {
                                model: ["All", "Mixes"]
                                SelectTab { required property string modelData; required property int index
                                            label: modelData; active: index === 0; style: Theme.chips; fontSize: 11
                                            height: Theme.sp(24) }
                            }
                        }
                    }
                    MToggle { checked: true; anchors.verticalCenter: parent.verticalCenter }
                    MSlider { width: Theme.sp(60); value: 0.6; anchors.verticalCenter: parent.verticalCenter }
                }
            }
        }
    }

    // ---- size: a cluster of rows and controls at that size ----
    Loader {
        anchors.fill: parent
        active: sd.kind === "size"
        sourceComponent: Surface {
            role: "page"
            backdrop: null
            Column {
                x: Theme.gap(10); y: Theme.gap(8)
                spacing: Theme.gap(6)
                Row {
                    spacing: Theme.gap(8)
                    Surface { width: Theme.art(36); height: width; radius: Theme.radii.small; role: "card"; backdrop: null
                              Rectangle { anchors.fill: parent; anchors.margins: 2; radius: Theme.radii.small; color: "#6c7a96" } }
                    Column {
                        anchors.verticalCenter: parent.verticalCenter
                        InkText { font.capitalization: Theme.contentCaps; text: "Track title"; ink: "text"; font { pixelSize: Theme.fs(13); family: Theme.fontFamily; weight: Theme.weightMedium } }
                        InkText { font.capitalization: Theme.contentCaps; text: "Artist"; ink: "textDim"; font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                    }
                }
                Row {
                    spacing: Theme.gap(8)
                    PushButton { label: "Play" }
                    MToggle { checked: true; anchors.verticalCenter: parent.verticalCenter }
                }
            }
        }
    }

    // ---- behaviour: the window as it is in front, then as it fades ----
    Loader {
        anchors.fill: parent
        active: sd.kind === "behaviour"
        sourceComponent: Row {
            x: sd.pad; y: sd.pad
            spacing: sd.pad
            Repeater {
                model: 2
                Surface {
                    required property int index
                    width: (sd.width - 3 * sd.pad) / 2; height: sd.height - 2 * sd.pad
                    role: "window"
                    radius: Theme.radii.large
                    backdrop: null
                    opacity: index === 1 && Theme.fadeMode !== "off" ? Theme.hoverOpacity : 1
                    Surface { width: parent.width; height: Theme.sp(14); role: "title"; backdrop: null
                              topLeftRadius: Theme.radii.large; topRightRadius: Theme.radii.large }
                    Icon { anchors.centerIn: parent; name: "play"; size: Theme.glyph(16); ink: "text" }
                    Surface { anchors.bottom: parent.bottom; width: parent.width; height: Theme.sp(12); role: "player"; backdrop: null
                              bottomLeftRadius: Theme.radii.large; bottomRightRadius: Theme.radii.large }
                }
            }
        }
    }

    // ---- player and bar layouts: the bar at full width ----
    Loader {
        id: barLoader
        active: sd.barKind
        width: sd.barW
        transform: Scale { xScale: sd.width / sd.barW; yScale: sd.width / sd.barW }
        y: barLoader.item ? Math.max(0, (sd.height - (barLoader.item as Item).height * sd.width / sd.barW) / 2) : 0
        sourceComponent: PlayerBar {
            width: sd.barW
            layout: "barMain:" + Theme.barMain
            settleLayout: layout
            backing: Theme.backMain
            edgeRadius: Theme.windowRadius
        }
    }
}
