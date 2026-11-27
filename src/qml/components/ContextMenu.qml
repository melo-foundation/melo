import QtQuick
import QtQuick.Window
import ".."
import "appearance"
import "screenfit.js" as ScreenFit

// Context menu driven by open(x, y, actions:[{label, act}]); a row's `keys` is its bound shortcut, shown at its right.
// A real window (xdg-popup on Wayland) so it can extend past the app window, but
// non-grabbing (ToolTip, not Popup): a popup grab swallows the press that
// dismisses it, so right-clicking another row would take two clicks. Presses in
// melo's windows and clicks outside the app close it (see the Connections below).
Item {
    id: menuLayer
    readonly property string themeScope: "menu"
    anchors.fill: parent
    // NB: an explicit flag, NOT "visible: pop.visible" — a child of an
    // invisible parent reads back visible=false, which deadlocks the layer
    // closed no matter what open() sets.
    visible: false
    z: 1000

    property alias actions: menuRepeater.model
    // test hooks: menu position in host-window coordinates
    readonly property real menuX: pop.x + room - (menuLayer.Window.window ? menuLayer.Window.window.x : 0)
    readonly property real menuY: pop.y + room - (menuLayer.Window.window ? menuLayer.Window.window.y : 0)
    readonly property Item menuItem: menuBox   // tests click the popup directly

    // `hostWin` is the window the coordinates belong to. It is the layer's own
    // window everywhere except the mini player, whose bar is a SEPARATE
    // toplevel, and its coordinates against the main window would put the menu
    // a whole window away from the cursor.
    property var hostWin: null
    // the menu inset, as a dropdown's: never negative
    function pad(side) { return Math.max(0, Theme.inset("menu", side)) }
    // the window past the face on every side, for menu::shadow
    readonly property int room: Theme.popupRoom("menu", menuBox)
    property Item owner: null   // the head that opened it, if one did
    // (host, x, y) -> one more row for the end of every menu, or null
    property var extraAct: null
    function menuItemCount() { return menuRepeater.count }
    readonly property real rowH: Theme.menuRow(28)
    // headerGrid: a group's break is the one full-weight rule under the row above it, flush, no gap
    function ruleH(a) { return a.rule === true && !Theme.headerGrid ? Theme.gap(5) : 0 }
    // the height from the list: a Column's is 0 until its next polish, after the window is shown
    readonly property real listH: {
        let h = 0
        for (const a of (menuRepeater.model || [])) h += rowH + ruleH(a)
        return h
    }
    // A row's label sits between the same margins the row draws with, so it never
    // elides unless it is wider than the cap.
    function fitWidth(actionList) {
        // the hover marker's column sits before the label, as the rows draw it
        const chrome = pad("left") + pad("right") + Theme.gap(10) + Theme.markerColumn + Theme.gap(8) + 2
        let w = 120
        for (const a of actionList) {
            tm.text = a.label
            let k = 0
            if (a.keys) { km.text = a.keys; k = km.advanceWidth + Theme.gap(16) }
            // a submenu row gives up its right end to the chevron, a checked one to the tick, a bound one to its keys
            const mark = a.sub === true ? 10 : a.check === true ? Math.max(10, Theme.checkGlyph(tm.font.pixelSize, tm.font.weight)) + Theme.gap(6) : 0
            w = Math.max(w, tm.advanceWidth + chrome + k + mark)
        }
        // as wide as its widest entry, up to the screen
        const screenW = Screen.desktopAvailableWidth > 0 ? Screen.desktopAvailableWidth - Theme.gap(16) : 4000
        return Math.min(screenW, Math.ceil(w))
    }
    // picker: a list opened by a button, not a right-click, so no extra entries
    function open(x, y, actionList, host_, owner_, picker) {
        const host = host_ || menuLayer.Window.window
        if (!host) return
        if (extraAct && picker !== true) {
            const more = extraAct(host, x, y)
            if (more) actionList = actionList.concat([Object.assign({ rule: actionList.length > 0 }, more)])
        }
        // no rows, no menu
        if (!actionList || actionList.length === 0) return
        owner = owner_ === undefined ? null : owner_
        menuLayer.hostWin = host
        menuRepeater.model = actionList
        pop.width = fitWidth(actionList) + 2 * room
        pop.transientParent = host
        // host-window content coords -> global (Wayland reports the host at
        // 0,0, so this is a no-op there; X11 adds the real position)
        atX = host.x + x
        atY = host.y + y
        place()
        pop.visible = true
        visible = true
    }
    property real atX: 0
    property real atY: 0
    // the pointer, kept on screen: a menu that does not fit opens to its left or above it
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
    // A panel hung off a row has closed. A press on the menu closes the panel
    // before the menu sees it, so the menu stays while the pointer is on it
    // (another row was picked, as QMenu switches submenus) and goes otherwise.
    function subGone() {
        if (!visible) return
        subOpen = false
        subRow = -1
        Qt.callLater(() => { if (visible && !subOpen && !menuHover.hovered) close() })
    }

    // A press in any melo window but the menu closes it before that window gets it,
    // so a right-click on another row re-opens in one click. melo's windows go
    // active together, so activation never sees these presses.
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
        // measured as the entries draw: a theme's label step sizes and weights them
        font.pixelSize: Theme.fs(12, "label")
        font.family: Theme.fontFamily
        font.weight: Theme.fw(Font.Normal, "label@12")
        // ...and cases and tracks them, or capitals elide
        font.capitalization: Theme.typeOn ? Theme.step("label@12").caps : Font.MixedCase
        font.letterSpacing: Theme.typeOn ? Theme.stepTracking("label@12", Theme.fs(12, "label")) : 0
    }
    // the keys column draws in the plain type
    TextMetrics {
        id: km
        font.pixelSize: Theme.fs(12)
        font.family: Theme.fontFamily
    }

    // clicks outside the app deactivate the host window (the menu itself never
    // takes focus)
    // set while a submenu is up: it is a focus-taking popup, so the host
    // window goes inactive and the rule below would shut the menu under it
    property bool subOpen: false
    property int subRow: -1   // the row whose panel is up
    // resting on a › row opens its panel, the delay QMenu's styles use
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
        Component.onCompleted: contentItem.objectName = "scope:menu"   // Theme.scopeName
        PickHost { }
        color: "transparent"
        visible: false
        // Optional glass backing; the radius is set per call because the window blur
        // shares it with the main window's. The blur region is built from the window size
        // at apply time and the height settles a frame after show, so applying once would
        // clip or lose the glass; it follows the size.
        function applyGlass() {
            if (!pop.visible || typeof WindowCtl === "undefined") return
            WindowCtl.setBlurRadius((Theme.radii.menu < 0 ? menuBox.height / 2 : Theme.radii.menu))
            // one send: input, blur and contrast on the face while there is room for a shadow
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
            role: "menu"   // theme's context menu opacity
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
                        // an entry carrying `sub` opens a panel beside the menu
                        // and leaves it standing, rather than acting and closing
                        readonly property bool isSub: modelData.sub === true
                        // a row may open a group: a hairline in a gap above it, as DropMenu
                        readonly property bool rule: modelData.rule === true
                        readonly property real ruleH: menuLayer.ruleH(modelData)
                        readonly property Item frame: itemFrame
                        width: menuColumn.width
                        height: menuLayer.rowH + ruleH
                        // the hairline is outside the row's frame and hit area, centred in its gap
                        Rectangle { objectName: "menuRule"; visible: itemRow.rule; width: parent.width
                                    height: Theme.headerGrid ? itemRow.ruleH : 1
                                    y: Theme.headerGrid ? 0 : Math.floor((itemRow.ruleH - 1) / 2); color: Theme.menuRule }
                        // headerGrid: the rows ruled apart at the grid's weight, the last on the frame
                        readonly property bool ruled: Theme.headerGrid && index < menuRepeater.count - 1
                        Rectangle { objectName: "menuRowRule"; visible: itemRow.ruled; z: 1
                                    anchors.bottom: parent.bottom; width: parent.width; height: Theme.gridRule; color: Theme.menuRule }
                        // the panel hangs off the menu's right edge, level with
                        // the row it belongs to
                        function openSub() {
                            hoverSub.stop()
                            const g = itemFrame.mapToItem(null, itemFrame.width, 0)
                            // one panel at a time: the open one goes first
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
                            // the marker at the text's own inset, its column kept clear after it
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
                                // a row without keys runs to the chevron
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
                                // sized by its own text: a width bound to implicitWidth loops when a
                                // row built hidden lays its text out late, as it shows
                                text: modelData.keys || ""
                                ink: itemMa.containsMouse ? "textOnHover" : "textDim"
                                font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                            }
                            // a drawn chevron, not a character: the font may not carry one,
                            // and an indicator that sometimes fails to render is worse than none
                            Icon {
                                id: arrow
                                objectName: "menuCheck"
                                anchors.verticalCenter: parent.verticalCenter
                                anchors.right: parent.right
                                anchors.rightMargin: Theme.gap(8)
                                // under hoverStyle "marker" a submenu's mark is the marker, typed
                                readonly property bool typed: itemRow.isSub && Theme.hoverMarker
                                visible: (itemRow.isSub && !typed) || modelData.check === true
                                width: visible || typed ? Math.max(10, size) : 0
                                size: itemRow.isSub ? Theme.glyph(10) : Theme.checkGlyph(itemLabel.font.pixelSize, itemLabel.font.weight)
                                name: itemRow.isSub ? "chevron" : "check"
                                // on the hovered face: its words' ink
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
                                // a › row opens on the press: the press has just closed
                                // the open panel, and the panel is back in the same pass
                                onPressed: if (itemRow.isSub) itemRow.openSub()
                                onClicked: {
                                    if (itemRow.isSub) return
                                    menuLayer.close()
                                    modelData.act()
                                }
                            }
                        }
                    }
                }
            }
        }

    }

    // host-side: the menu window never has focus, so this is THE Escape path
    Shortcut { sequence: "Escape"; enabled: menuLayer.visible; onActivated: menuLayer.close() }
}
