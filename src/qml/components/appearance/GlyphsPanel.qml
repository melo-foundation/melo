import QtQuick
import ".."
import "../.."
import "glyphgroups.js" as G

// Every glyph of the theme as it draws them, grouped; the selected one's rows
// under the grid. A file dropped on a cell imports it for that glyph.
Flickable {
    id: gp
    // the editor's ContextMenu
    property var menu: null
    objectName: "panel:glyphs"
    visible: ThemeEdit.panel === "glyphs"
    contentHeight: body.implicitHeight + Theme.gap(12)
    clip: true
    boundsBehavior: Flickable.StopAtBounds

    property alias filter: search.text
    readonly property var groups: G.groups(Theme.glyphNames, gp.filter, Theme.glyphParents)
    readonly property alias rows: glyphRows
    readonly property real cell: Theme.ctl(30)

    // a cell taken leaves the search: Ctrl+Z is the theme's again
    function select(n) { ThemeEdit.glyph = n; if (search.activeFocus) search.focus = false }
    // a cell menu's entries: Built-in only for a glyph of the theme's own
    function menuActs(n) {
        const acts = [{ label: "Import…", act: () => glyphRows.startImport(n) }]
        if (glyphRows.hasOwn(n)) acts.push({ label: "Built-in", act: () => glyphRows.setGlyph(n, undefined) })
        return acts
    }
    // the cell's menu at a point in the panel's window
    function openMenu(n, wx, wy) {
        gp.select(n)
        if (gp.menu) gp.menu.open(wx, wy, gp.menuActs(n), gp.Window.window)
    }
    // a file dropped on a cell: that glyph, selected, imports it
    function dropOn(n, url) {
        gp.select(n)
        return glyphRows.importInto(n, String(url))
    }

    Column {
        id: body
        width: gp.width
        spacing: Theme.gap(4)

        Item {
            width: body.width; height: Theme.ctl(24)
            InkText {
                anchors.left: parent.left; anchors.leftMargin: Theme.gap(6)
                anchors.verticalCenter: parent.verticalCenter
                text: "Glyphs"
                ink: "textDim"
                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
            }
        }
        Surface {
            x: Theme.gap(6)
            width: body.width - Theme.gap(12)
            height: Theme.ctl(26)
            radius: Theme.radiusSm
            role: search.activeFocus ? "inputFocus" : "input"
            borderWidth: 1
            borderRole: search.activeFocus ? "borderStrong" : "border"
            TextInput {
                id: search
                objectName: "glyphSearch"
                anchors.fill: parent
                anchors.leftMargin: Theme.gap(8); anchors.rightMargin: Theme.gap(8)
                verticalAlignment: TextInput.AlignVCenter
                color: Theme.text
                font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                clip: true
                selectByMouse: true
            }
            InkText {
                anchors.left: parent.left; anchors.leftMargin: Theme.gap(8)
                anchors.verticalCenter: parent.verticalCenter
                visible: search.text.length === 0
                text: "Search"
                ink: "textFaint"
                font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
            }
        }

        Repeater {
            model: gp.groups
            Column {
                id: grp
                required property var modelData
                objectName: "glyphGroup:" + modelData.name
                x: Theme.gap(6)
                width: body.width - Theme.gap(12)
                spacing: Theme.gap(2)
                InkText {
                    topPadding: Theme.gap(4)
                    text: grp.modelData.name
                    ink: "textFaint"
                    font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                }
                Flow {
                    width: grp.width
                    spacing: Theme.gap(4)
                    Repeater {
                        model: grp.modelData.glyphs
                        Item {
                            id: gcell
                            required property string modelData
                            readonly property string glyph: modelData
                            readonly property bool on: ThemeEdit.glyph === gcell.glyph
                            readonly property bool own: glyphRows.map[gcell.glyph] !== undefined
                            readonly property bool dropOver: cellDrop.containsDrag
                            objectName: "glyphCell:" + gcell.glyph
                            width: gp.cell; height: gp.cell
                            Surface {
                                anchors.fill: parent
                                radius: Theme.radiusMd
                                role: gcellMa.containsMouse ? "hover" : "input"
                            }
                            Icon {
                                anchors.centerIn: parent
                                name: gcell.glyph; ink: "text"; size: Theme.glyph(16)
                            }
                            Rectangle {
                                objectName: "glyphOwn:" + gcell.glyph
                                visible: gcell.own
                                x: parent.width - width - 3; y: 3
                                width: 5; height: 5; radius: 2.5
                                color: Theme.accent
                            }
                            // the selection's ring; a file held over the cell rings it too
                            Rectangle {
                                anchors.fill: parent
                                anchors.margins: gcell.dropOver ? -2 : 0
                                visible: gcell.on || gcell.dropOver
                                radius: Theme.radiusMd
                                color: "transparent"
                                border.width: gcell.dropOver ? 2 : 1
                                border.color: Theme.accent
                            }
                            MouseArea {
                                id: gcellMa
                                anchors.fill: parent
                                hoverEnabled: true
                                acceptedButtons: Qt.LeftButton | Qt.RightButton
                                onPressed: { tipDelay.stop(); Tip.hide(gcell) }
                                onClicked: (m) => {
                                    if (m.button === Qt.RightButton) {
                                        const p = gcell.mapToItem(null, m.x, m.y)
                                        gp.openMenu(gcell.glyph, p.x, p.y)
                                    } else gp.select(gcell.glyph)
                                }
                                onContainsMouseChanged: {
                                    if (containsMouse) tipDelay.restart()
                                    else { tipDelay.stop(); Tip.hide(gcell) }
                                }
                            }
                            DropArea {
                                id: cellDrop
                                anchors.fill: parent
                                keys: ["text/uri-list"]
                                onEntered: (d) => { if (d.hasUrls) d.accept(Qt.CopyAction); else d.accepted = false }
                                onDropped: (d) => {
                                    if (!d.hasUrls || !d.urls.length) return
                                    d.accept(Qt.CopyAction)
                                    gp.dropOn(gcell.glyph, d.urls[0])
                                }
                            }
                            Timer {
                                id: tipDelay
                                interval: 500
                                onTriggered: if (gcellMa.containsMouse) Tip.show(G.label(gcell.glyph), gcell, gcell.Window.window)
                            }
                            Component.onDestruction: Tip.hide(gcell)
                        }
                    }
                }
            }
        }

        Rectangle { width: body.width; height: 1; color: Theme.border }
        Row {
            x: Theme.gap(6)
            spacing: Theme.gap(10)
            Surface {
                objectName: "glyphLarge"
                width: Theme.ctl(56); height: width
                radius: Theme.radiusMd
                role: "input"
                borderWidth: 1
                borderRole: "border"
                Icon {
                    anchors.centerIn: parent
                    name: ThemeEdit.glyph; ink: "text"; size: Theme.glyph(30)
                }
            }
            InkText {
                objectName: "glyphName"
                anchors.verticalCenter: parent.verticalCenter
                text: G.label(ThemeEdit.glyph)
                ink: "text"
                font { pixelSize: Theme.fs(13); family: Theme.fontFamily; weight: Theme.weightMedium }
            }
        }
        GlyphRows {
            id: glyphRows
            objectName: "glyphRows"
            width: body.width
            name: ThemeEdit.glyph
        }
    }
}
