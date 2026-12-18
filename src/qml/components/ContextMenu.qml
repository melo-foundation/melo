import QtQuick
import QtQuick.Window
import ".."
import "appearance"
import "screenfit.js" as ScreenFit

Item {
    id: menuLayer
    readonly property string themeScope: "menu"
    anchors.fill: parent
    visible: false
    z: 1000

    property alias actions: menuRepeater.model
    readonly property real menuX: pop.x + room - (menuLayer.Window.window ? menuLayer.Window.window.x : 0)
    readonly property real menuY: pop.y + room - (menuLayer.Window.window ? menuLayer.Window.window.y : 0)
    readonly property Item menuItem: menuBox

    property var hostWin: null
    function pad(side) { return Math.max(0, Theme.inset("menu", side)) }
    readonly property int room: Theme.popupRoom("menu", menuBox)
    property Item owner: null
    property var extraAct: null
    function menuItemCount() { return menuRepeater.count }
    readonly property real rowH: Theme.menuRow(28)
    function ruleH(a) { return a.rule === true && !Theme.headerGrid ? Theme.gap(5) : 0 }
    readonly property real listH: {
        let h = 0
        for (const a of (menuRepeater.model || [])) h += rowH + ruleH(a)
        return h
    }
    function fitWidth(actionList) {
        const chrome = pad("left") + pad("right") + Theme.gap(10) + Theme.markerColumn + Theme.gap(8) + 2
        let w = 120
        for (const a of actionList) {
            tm.text = a.label
            let k = 0
            if (a.keys) { km.text = a.keys; k = km.advanceWidth + Theme.gap(16) }
            const mark = a.sub === true ? 10 : a.check === true ? Math.max(10, Theme.checkGlyph(tm.font.pixelSize, tm.font.weight)) + Theme.gap(6) : 0
            w = Math.max(w, tm.advanceWidth + chrome + k + mark)
        }
        const screenW = Screen.desktopAvailableWidth > 0 ? Screen.desktopAvailableWidth - Theme.gap(16) : 4000
        return Math.min(screenW, Math.ceil(w))
    }
    function open(x, y, actionList, host_, owner_, picker) {
        const host = host_ || menuLayer.Window.window
        if (!host) return
        if (extraAct && picker !== true) {
            const more = extraAct(host, x, y)
            if (more) actionList = actionList.concat([Object.assign({ rule: actionList.length > 0 }, more)])
        }
        if (!actionList || actionList.length === 0) return
        owner = owner_ === undefined ? null : owner_
        menuLayer.hostWin = host
        menuRepeater.model = actionList
        pop.width = fitWidth(actionList) + 2 * room
        pop.transientParent = host
        atX = host.x + x
        atY = host.y + y
        place()
        pop.visible = true
        visible = true
    }
    property real atX: 0
    property real atY: 0
    function place() {
        const p = ScreenFit.fit(typeof WindowCtl !== "undefined" ? WindowCtl : null, menuLayer.hostWin,
                                atX, atY, pop.width - 2 * room, pop.height - 2 * room, atX, atY)
        pop.x = p.x - room
        pop.y = p.y - room
    }
    signal subClosed()
    function close() {
        hoverSub.stop()
        subRow = -1
        if (subOpen) { subOpen = false; subClosed() }
        pop.visible = false
        visible = false
    }
    function refit() {
        if (!visible) return
        pop.width = fitWidth(menuRepeater.model) + 2 * room
        place()
    }
    function subGone() {
        if (!visible) return
        subOpen = false
        subRow = -1
        Qt.callLater(() => { if (visible && !subOpen && !menuHover.hovered) close() })
    }

    property QtObject presses: typeof UiActivity !== "undefined" ? UiActivity : null
    Connections {
        target: menuLayer.presses
        enabled: menuLayer.visible
        function onWindowPressed(window) {
            if (window !== pop && !menuLayer.subOpen) menuLayer.close()
        }
    }

    TextMetrics {
        id: tm
        font.pixelSize: Theme.fs(12, "label")
        font.family: Theme.fontFamily
        font.weight: Theme.fw(Font.Normal, "label@12")
        font.capitalization: Theme.typeOn ? Theme.step("label@12").caps : Font.MixedCase
        font.letterSpacing: Theme.typeOn ? Theme.stepTracking("label@12", Theme.fs(12, "label")) : 0
    }
    TextMetrics {
        id: km
        font.pixelSize: Theme.fs(12)
        font.family: Theme.fontFamily
    }

    property bool subOpen: false
    property int subRow: -1
    Timer {
        id: hoverSub
        interval: 250
        property var row: null
        onTriggered: if (row && row.hovered && menuLayer.subRow !== row.index) row.openSub()
    }

    Connections {
        target: menuLayer.hostWin
        enabled: menuLayer.visible
        function onActiveChanged() {
            if (!menuLayer.hostWin.active && !menuLayer.subOpen) menuLayer.close()
        }
    }

    Window {
        id: pop
        flags: Qt.ToolTip | Qt.FramelessWindowHint | Qt.WindowDoesNotAcceptFocus
        Component.onCompleted: contentItem.objectName = "scope:menu"
        PickHost { }
        color: "transparent"
        visible: false
        function applyGlass() {
            if (!pop.visible || typeof WindowCtl === "undefined") return
            WindowCtl.setBlurRadius((Theme.radii.menu < 0 ? menuBox.height / 2 : Theme.radii.menu))
            if (menuLayer.room > 0 || roomSet) {
                WindowCtl.setShadowRoom(pop, menuLayer.room, Theme.menuBlur, Theme.glassContrast, Theme.glassSaturation)
                roomSet = menuLayer.room > 0
                return
            }
            WindowCtl.setBlurBehind(pop, Theme.menuBlur)
            WindowCtl.setBackgroundContrast(pop, Theme.menuBlur, Theme.glassContrast, Theme.glassSaturation)
        }
        property bool roomSet: false
        onVisibleChanged: applyGlass()
        onWidthChanged: applyGlass()
        onHeightChanged: { if (visible) menuLayer.place(); applyGlass() }
        width: 200
        height: Math.max(1, menuLayer.listH + menuLayer.pad("top") + menuLayer.pad("bottom")) + 2 * menuLayer.room

        Surface {
            id: menuBox
            readonly property string themeElement: "menu"
            anchors.fill: parent
            anchors.margins: menuLayer.room
            readonly property string shadow: menuLayer.room > 0 ? "menu" : ""
            HoverHandler { id: menuHover }
            radius: (Theme.radii.menu < 0 ? height / 2 : Theme.radii.menu)
            role: "menu"
            borderWidth: 1
            borderRole: "border"

            Column {
                id: menuColumn
                objectName: "menuColumn"
                anchors.fill: parent
                anchors.leftMargin: menuLayer.pad("left")
                anchors.topMargin: menuLayer.pad("top")
                anchors.rightMargin: menuLayer.pad("right")
                anchors.bottomMargin: menuLayer.pad("bottom")

                Repeater {
                    id: menuRepeater
                    Item {
                        id: itemRow
                        objectName: "menuRow"
                        required property var modelData
                        required property int index
                        readonly property bool hovered: itemMa.containsMouse
                        onHoveredChanged: {
                            if (hovered && isSub) { hoverSub.row = itemRow; hoverSub.restart() }
                            else if (hoverSub.row === itemRow) hoverSub.stop()
                        }
                        readonly property bool isSub: modelData.sub === true
                        readonly property bool clicks: isSub && typeof modelData.click === "function"
                        onIsSubChanged: menuLayer.refit()
                        readonly property bool rule: modelData.rule === true
                        readonly property real ruleH: menuLayer.ruleH(modelData)
                        readonly property Item frame: itemFrame
                        width: menuColumn.width
                        height: menuLayer.rowH + ruleH
                        Rule { role: "menuRule"; objectName: "menuRule"; visible: itemRow.rule; width: parent.width
                                    height: Theme.headerGrid ? itemRow.ruleH : 1
                                    y: Theme.headerGrid ? 0 : Math.floor((itemRow.ruleH - 1) / 2) }
                        readonly property bool ruled: Theme.headerGrid && index < menuRepeater.count - 1
                        Rule { role: "menuRule"; objectName: "menuRowRule"; visible: itemRow.ruled; z: 1
                                    anchors.bottom: parent.bottom; width: parent.width; height: Theme.gridRule }
                        function openSub() {
                            hoverSub.stop()
                            const g = itemFrame.mapToItem(null, itemFrame.width, 0)
                            if (menuLayer.subOpen) menuLayer.subClosed()
                            menuLayer.subOpen = true
                            menuLayer.subRow = index
                            modelData.act(pop.x + g.x + 4, pop.y + g.y)
                        }
                        Surface {
                            id: itemFrame
                            objectName: "menuRowFrame"
                            y: itemRow.ruleH
                            width: parent.width
                            height: menuLayer.rowH - (itemRow.ruled ? Theme.gridRule : 0)
                            radius: (Theme.radii.menuItem < 0 ? height / 2 : Theme.radii.menuItem)
                            HoverMark { on: itemMa.containsMouse; anchors.leftMargin: Theme.gap(10) }
                            role: itemMa.containsMouse ? (itemMa.pressed ? "hoverPress" : "hover") : ""
                            borderWidth: Theme.stateEdges ? 1 : 0
                            borderRole: Theme.stateEdges ? Theme.stateEdgeOf(role, itemFrame) : ""
                            borderKept: Theme.stateEdgeFill && Theme.stateFillOf(itemFrame).length > 0
                            InkText {
                                id: itemLabel
                                anchors.verticalCenter: parent.verticalCenter
                                anchors.verticalCenterOffset: Theme.inkShift(this)
                                anchors.left: parent.left
                                anchors.leftMargin: Theme.gap(10) + Theme.markerColumn
                                anchors.right: keysText.visible ? keysText.left : arrow.left
                                anchors.rightMargin: keysText.visible ? Theme.gap(12) : arrow.visible && !itemRow.isSub ? Theme.gap(6) : 0
                                elide: Text.ElideRight
                                text: modelData.label
                                ink: itemMa.containsMouse ? "textOnHover" : "text"
                                step: Theme.typeOn ? "label@12" : ""; font { pixelSize: Theme.fs(12, "label"); family: Theme.fontFamily; weight: Theme.fw(Font.Normal, "label@12") }
                            }
                            InkText {
                                id: keysText
                                objectName: "menuKeys"
                                anchors.verticalCenter: parent.verticalCenter
                                anchors.right: arrow.left
                                anchors.rightMargin: Theme.gap(4)
                                visible: !!modelData.keys
                                text: modelData.keys || ""
                                ink: itemMa.containsMouse ? "textOnHover" : "textDim"
                                font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                            }
                            Icon {
                                id: arrow
                                objectName: "menuCheck"
                                anchors.verticalCenter: parent.verticalCenter
                                anchors.right: parent.right
                                anchors.rightMargin: Theme.gap(8)
                                readonly property bool typed: itemRow.isSub && Theme.hoverMarker
                                visible: (itemRow.isSub && !typed) || modelData.check === true
                                width: visible || typed ? Math.max(10, size) : 0
                                size: itemRow.isSub ? Theme.glyph(10) : Theme.checkGlyph(itemLabel.font.pixelSize, itemLabel.font.weight)
                                name: itemRow.isSub ? "chevron" : "check"
                                color: itemMa.containsMouse ? Theme.inkColour(Theme.scoped("textOnHover", arrow))
                                     : Theme.checkInRowInk && !itemRow.isSub ? itemLabel.color : Theme.textFaint
                            }
                            InkText {
                                objectName: "menuSubMark"
                                visible: arrow.typed
                                anchors.verticalCenter: parent.verticalCenter
                                anchors.right: arrow.right
                                text: Theme.hoverMarkerGlyph
                                ink: "text"
                                font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                            }
                            MouseArea {
                                id: itemMa
                                anchors.fill: parent
                                hoverEnabled: true
                                onPressed: if (itemRow.isSub && !itemRow.clicks) itemRow.openSub()
                                onClicked: {
                                    if (itemRow.isSub && !itemRow.clicks) return
                                    menuLayer.close()
                                    if (itemRow.clicks) modelData.click(); else modelData.act()
                                }
                            }
                        }
                    }
                }
            }
        }

    }

    Shortcut { sequence: "Escape"; enabled: menuLayer.visible; onActivated: menuLayer.close() }
}
