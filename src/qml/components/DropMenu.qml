import QtQuick
import QtQuick.Controls
import QtQuick.Window
import ".."
import "appearance"
import "screenfit.js" as ScreenFit

Window {
    id: pop
    Component.onCompleted: contentItem.objectName = "scope:menu"
    PickHost { }
    flags: (held ? Qt.ToolTip : Qt.Popup) | Qt.FramelessWindowHint
    color: "transparent"
    visible: false
    function applyGlass() {
        if (!pop.visible) return
        WindowCtl.setBlurRadius((Theme.radii.menu < 0 ? menuFace.height / 2 : Theme.radii.menu))
        if (room > 0 || roomSet) {
            WindowCtl.setShadowRoom(pop, room, Theme.menuBlur, Theme.glassContrast, Theme.glassSaturation)
            roomSet = room > 0
            return
        }
        WindowCtl.setBlurBehind(pop, Theme.menuBlur)
        WindowCtl.setBackgroundContrast(pop, Theme.menuBlur, Theme.glassContrast, Theme.glassSaturation)
    }
    function pad(side) { return Math.max(0, Theme.inset("menu", side)) }
    readonly property int room: Theme.popupRoom("menu", menuFace)
    property bool roomSet: false
    onVisibleChanged: {
        applyGlass()
        if (!visible && pictures && typeof PreviewBaker !== "undefined" && PreviewBaker) PreviewBaker.calm()
        if (!visible && parentMenu) parentMenu.subGone()
    }
    onWidthChanged: applyGlass()
    onHeightChanged: applyGlass()
    width: 200
    readonly property real rowH: Theme.menuRow(28)
    readonly property int picW: Math.round(Theme.sp(64))
    readonly property int picH: Math.round(picW * 150 / 240)
    readonly property bool pictures: actions.some(a => a.picture !== undefined)
    function picKind(pic) { const s = String(pic); return s.startsWith("variant:") ? s.split(":")[1] : "" }
    function picSize(pic) {
        switch (picKind(pic)) {
        case "": return { w: picW, h: picH }
        case "player": case "layout": return { w: Theme.sp(420), h: Theme.sp(52) }
        case "type": return { w: Theme.sp(220), h: Theme.sp(56) }
        case "background": return { w: Theme.sp(150), h: Theme.sp(84) }
        default: return { w: Theme.sp(200), h: Theme.sp(84) }
        }
    }
    function isTiles(list) { return list.length > 0 && list.every(a => a.picture !== undefined && picKind(a.picture) === "background") }
    readonly property bool tiles: isTiles(actions)
    readonly property int cols: tiles ? 3 : 1
    readonly property real tileH: picSize("variant:background:").h + Theme.gap(6) + Theme.gap(4) + Theme.sp(18) + Theme.gap(6)
    property int maxRows: 16
    readonly property real screenH: {
        const g = screenCtl && transientParent ? screenCtl.availableGeometry(transientParent) : null
        return g && g.height > 0 ? g.height : pop.Screen.height > 0 ? pop.Screen.height : Screen.desktopAvailableHeight
    }
    readonly property real maxH: {
        const fit = Math.max(rowH * 6, screenH - Theme.gap(16) - pad("top") - pad("bottom"))
        return maxRows > 0 ? Math.min(rowH * maxRows, fit) : fit
    }
    readonly property bool scrolls: listH > maxH
    function heightOf(a) {
        if (tiles) return tileH
        return (a.heading === true ? Theme.sp(24) : a.picture !== undefined ? picSize(a.picture).h + Theme.gap(8) : rowH)
               + (a.rule === true && !Theme.headerGrid ? Theme.gap(5) : 0)
    }
    readonly property real listH: tiles ? Math.ceil(actions.length / cols) * tileH
                                        : actions.reduce((h, a) => h + heightOf(a), 0)
    function topOf(i) {
        if (tiles) return Math.floor(i / cols) * tileH
        let top = 0
        for (let k = 0; k < i; ++k) top += heightOf(actions[k])
        return top
    }
    height: Math.max(1, Math.min(maxH, listH) + pad("top") + pad("bottom")) + 2 * room

    property var actions: []
    readonly property bool trailColumn: actions.some(a => a.check === true || a.sub === true)


    property double openedAt: 0
    property Item owner: null

    function fitWidth(actionList) {
        if (actions !== actionList) actions = actionList
        let w = 100
        if (tiles) {
            let t = picSize("variant:background:").w
            for (let i = 0; i < menuColumn.children.length; ++i) {
                const label = menuColumn.children[i].label
                if (label) t = Math.max(t, Math.ceil(label.implicitWidth) + Theme.ctl(10) + Theme.gap(4))
            }
            w = cols * (t + 2 * Theme.gap(6)) + Math.ceil(pop.contentItem.width - 2 * room - menuColumn.width - (scrolls ? Theme.scrollGutter : 0)) + 1
        }
        else for (let i = 0; i < menuColumn.children.length; ++i) {
            const row = menuColumn.children[i], label = row.label
            if (!label) continue
            const tail = row.width - label.x - label.width
            const outer = pop.contentItem.width - 2 * room - row.width - (scrolls ? Theme.scrollGutter : 0)
            w = Math.max(w, Math.ceil(label.x + label.implicitWidth + tail + outer) + 1)
        }
        if (scrolls) w += Theme.scrollGutter
        const screenW = Screen.desktopAvailableWidth > 0 ? Screen.desktopAvailableWidth - Theme.gap(16) : 4000
        return Math.max(1, Math.min(screenW, Math.max(owner && owner.width ? Math.ceil(owner.width) : 0, w))) + 2 * room
    }

    property var screenCtl: typeof WindowCtl !== "undefined" ? WindowCtl : null
    property real askX: 0
    property real askY: 0
    function place() {
        const p = ScreenFit.fit(pop.screenCtl, transientParent, askX, askY, width - 2 * room, height - 2 * room)
        x = p.x - room
        y = p.y - room
    }

    property var rowsOf: null
    function openAt(parentWindow, wx, wy, actionList, owner_) {
        rowsOf = null
        transientParent = parentWindow
        dpr = parentWindow.devicePixelRatio || 1
        actions = actionList
        owner = owner_ === undefined ? null : owner_
        openedAt = Date.now()
        width = fitWidth(actionList)
        askX = parentWindow.x + wx
        askY = parentWindow.y + wy
        place()
        hi = actionList.findIndex(a => a.check === true)
        const top = topOf(hi)
        const viewH = Math.min(maxH, listH)
        wantY = hi < 0 ? 0 : Math.max(0, Math.min(listH - viewH, top - viewH / 2))
        settle()
        visible = true
        keys.forceActiveFocus()
        if (typeof MELO_FOCUS_DEBUG !== "undefined" && MELO_FOCUS_DEBUG)
            console.warn("[focus-debug] menu parent", parentWindow.x, parentWindow.y,
                        parentWindow.width + "x" + parentWindow.height, "asked", wx, wy,
                        "popup", pop.x, pop.y, pop.width + "x" + pop.height,
                        "screen", Screen.width + "x" + Screen.height)
    }
    function close() { closeSub(); visible = false }
    property var parentMenu: null
    property int subRow: -1
    readonly property var sub: subLoader.item
    readonly property bool subShown: subRow >= 0 && sub !== null && sub.visible
    Loader { id: subLoader; active: false; source: "DropMenu.qml" }
    function openSub(i, focusIt) {
        const a = actions[i]
        if (!a || a.sub !== true) return
        subHover.stop()
        if (subShown && subRow === i) { if (focusIt) sub.focusFirst(); return }
        closeSub()
        subLoader.active = true
        const r = menuColumn.children[i]
        if (!r || !sub) return
        const at = r.frame.mapToItem(pop.contentItem, r.frame.width, 0)
        sub.parentMenu = pop
        subRow = i
        sub.openAt(pop, at.x + pad("right"), at.y - pad("top"), a.rows || [])
        sub.hi = -1
        if (focusIt) sub.focusFirst()
    }
    function closeSub() {
        subHover.stop()
        const i = subRow
        subRow = -1
        if (i >= 0 && sub && sub.visible) { sub.visible = false; if (visible) requestActivate() }
    }
    function focusFirst() { hi = -1; step(1) }
    function subGone() {
        if (subRow < 0) return
        subRow = -1
        if (visible) requestActivate()
    }
    Timer { id: subHover; interval: 250; property int row: -1; onTriggered: pop.openSub(row, false) }
    property real wantY: -1
    function settle() {
        if (wantY < 0 || Math.abs(menuFlick.height - Math.min(maxH, listH)) > 0.5
                || Math.abs(menuFlick.contentHeight - listH) > 0.5) return
        menuFlick.contentY = wantY
        wantY = -1
    }
    onActionsChanged: if (visible) Qt.callLater(pop.refit)
    function refit() {
        if (!visible) return
        const w = Math.max(width, fitWidth(actions))
        if (w === width) return
        width = w
        place()
    }

    property int hi: -1
    property var prefetch: (id) => { if (typeof ThemeBackend !== "undefined") ThemeBackend.prefetchFont(id) }
    onHiChanged: if (visible && hi >= 0 && hi < actions.length && actions[hi].picture !== undefined)
                     prefetch(String(actions[hi].picture))
    function step(d) {
        const n = actions.length
        let i = hi < 0 ? (d > 0 ? -1 : n) : hi
        for (let k = 0; k < n; ++k) {
            i = (i + d + n) % n
            if (actions[i].heading !== true && actions[i].inert !== true) { hi = i; show(i); return }
        }
    }
    function stepRow(d) {
        if (!tiles) { step(d); return }
        if (hi < 0) { step(d); return }
        const j = hi + d * cols
        if (j >= 0 && j < actions.length) { hi = j; show(j) }
    }
    function show(i) {
        const r = menuColumn.children[i]
        if (!r) return
        if (r.y < menuFlick.contentY) menuFlick.contentY = r.y
        else if (r.y + r.height > menuFlick.contentY + menuFlick.height) menuFlick.contentY = r.y + r.height - menuFlick.height
    }
    function activate(i) {
        const a = actions[i]
        if (!a || a.heading === true || a.inert === true) return
        if (a.sub === true) { openSub(i, true); return }
        if (a.keep === true) {
            a.act()
            if (rowsOf) actions = rowsOf()
            return
        }
        close()
        if (parentMenu) parentMenu.close()
        a.act()
    }

    property bool held: false
    onActiveChanged: if (!active && visible && !held && !subShown) visible = false
    property real dpr: 1

    Item {
        id: keys
        focus: true
        Keys.onUpPressed: pop.stepRow(-1)
        Keys.onDownPressed: pop.stepRow(1)
        Keys.onLeftPressed: if (pop.tiles) pop.step(-1); else if (pop.parentMenu) pop.close()
        Keys.onRightPressed: if (pop.tiles) pop.step(1); else if (pop.hi >= 0) pop.openSub(pop.hi, true)
        Keys.onReturnPressed: pop.activate(pop.hi)
        Keys.onEnterPressed: pop.activate(pop.hi)
        Keys.onEscapePressed: pop.close()
        Keys.onShortcutOverride: (e) => e.accepted = e.key === Qt.Key_Escape
    }

    Surface {
        id: menuFace
        readonly property string themeElement: "menu"
        anchors.fill: parent
        anchors.margins: pop.room
        readonly property string shadow: pop.room > 0 ? "menu" : ""
        radius: (Theme.radii.menu < 0 ? height / 2 : Theme.radii.menu)
        role: "menu"
        borderWidth: 1
        borderRole: "border"

        Flickable {
            id: menuFlick
            anchors.fill: parent
            anchors.leftMargin: pad("left")
            anchors.topMargin: pad("top")
            anchors.rightMargin: pad("right")
            anchors.bottomMargin: pad("bottom")
            objectName: "menuFlick"
            clip: true
            interactive: contentHeight > height
            contentHeight: menuColumn.implicitHeight
            onHeightChanged: pop.settle()
            onContentHeightChanged: pop.settle()
            contentWidth: width
            WheelScroll { parent: menuFlick; target: menuFlick }
            boundsBehavior: Flickable.StopAtBounds
            ScrollBar.vertical: menuBar
        Grid {
            id: menuColumn
            width: parent.width - (pop.scrolls ? Theme.scrollGutter : 0)
            columns: pop.cols

            Repeater {
                model: pop.actions
                Item {
                    id: rowItem
                    objectName: "menuRow"
                    required property var modelData
                    required property int index
                    readonly property bool rule: modelData.rule === true
                    readonly property bool heading: modelData.heading === true
                    readonly property bool inert: modelData.inert === true
                    readonly property bool hasPicture: modelData.picture !== undefined
                    readonly property bool tile: pop.isTiles(pop.actions)
                    readonly property real ruleH: rule && !tile && !Theme.headerGrid ? Theme.gap(5) : 0
                    readonly property Item frame: rowFrame
                    readonly property Item label: rowLabel
                    width: tile ? Math.floor(menuColumn.width / pop.cols) : menuColumn.width
                    height: pop.heightOf(modelData)
                    Rule { role: "menuRule"; objectName: "menuRule"; visible: rowItem.rule; width: parent.width
                                height: Theme.headerGrid ? rowItem.ruleH : 1
                                y: Theme.headerGrid ? 0 : Math.floor((rowItem.ruleH - 1) / 2) }
                    readonly property bool ruled: ((Theme.listMenus && Theme.menuRules) || Theme.headerGrid) && !rowItem.tile && rowItem.index < pop.actions.length - 1
                    Rule { role: "menuRule"; objectName: "menuRowRule"; visible: rowItem.ruled; z: Theme.headerGrid ? 1 : 0
                                anchors.bottom: parent.bottom; width: parent.width; height: Theme.headerGrid ? Theme.gridRule : 1 }
                    Surface {
                        id: rowFrame
                        objectName: "menuRowFrame"
                        y: rowItem.ruleH
                        width: parent.width
                        height: parent.height - rowItem.ruleH - (Theme.headerGrid && rowItem.ruled ? Theme.gridRule : 0)
                        radius: (Theme.radii.menuItem < 0 ? height / 2 : Theme.radii.menuItem)
                        HoverMark { on: !rowItem.heading && !rowItem.inert && pop.hi === rowItem.index; anchors.leftMargin: Theme.gap(10) }
                        role: !rowItem.heading && !rowItem.inert && pop.hi === rowItem.index ? (rowMa.pressed ? "hoverPress" : "hover") : ""
                        borderWidth: Theme.stateEdges ? 1 : 0
                        borderRole: Theme.stateEdges ? Theme.stateEdgeOf(role, rowFrame) : ""
                        borderKept: Theme.stateEdgeFill && Theme.stateFillOf(rowFrame).length > 0
                        EntryChip {
                            id: rowChip
                            visible: modelData.entry !== undefined
                            anchors.verticalCenter: parent.verticalCenter
                            anchors.left: parent.left
                            anchors.leftMargin: Theme.gap(8)
                            width: visible ? Theme.ctl(16) : 0; height: Theme.ctl(16)
                            entry: modelData.entry
                        }
                        Item {
                            id: rowPic
                            objectName: "menuPicture"
                            visible: rowItem.hasPicture
                            anchors.verticalCenter: rowItem.tile ? undefined : parent.verticalCenter
                            anchors.left: rowItem.tile ? parent.left : rowChip.right
                            anchors.leftMargin: rowItem.tile ? Math.round((parent.width - width) / 2) : visible ? Theme.gap(6) : 0
                            anchors.top: rowItem.tile ? parent.top : undefined
                            anchors.topMargin: Theme.gap(6)
                            readonly property var size: rowItem.hasPicture ? pop.picSize(modelData.picture) : ({ w: 0, h: 0 })
                            readonly property string kind: rowItem.hasPicture ? pop.picKind(modelData.picture) : ""
                            width: visible ? size.w : 0; height: size.h
                            clip: true
                            readonly property string themeId: rowItem.hasPicture ? String(modelData.picture) : ""
                            readonly property string url: visible ? PreviewCache.image(themeId, pop.dpr, size.w, size.h) : ""
                            Image {
                                objectName: "menuPictureImage"
                                anchors.fill: parent
                                visible: rowPic.url.length > 0
                                source: rowPic.url
                                sourceSize: Qt.size(rowPic.size.w, rowPic.size.h)
                                asynchronous: false
                                smooth: true
                            }
                            Loader {
                                objectName: "menuPictureSketch"
                                readonly property bool whole: rowPic.kind.length === 0
                                width: whole ? 240 : rowPic.width; height: whole ? 150 : rowPic.height
                                transform: Scale { xScale: rowPic.kind.length === 0 ? rowPic.width / 240 : 1
                                                   yScale: rowPic.kind.length === 0 ? rowPic.height / 150 : 1 }
                                active: rowPic.visible && rowPic.url.length === 0
                                sourceComponent: whole ? themeSketch : styleSketch
                            }
                            Component {
                                id: themeSketch
                                ThemeSketch { resolved: typeof ThemeBackend !== "undefined" ? ThemeBackend.themeResolved(rowPic.themeId) : ({}) }
                            }
                            Component {
                                id: styleSketch
                                StyleSketch { kind: rowPic.kind
                                              resolved: typeof ThemeBackend !== "undefined" ? ThemeBackend.themeResolved(rowPic.themeId) : ({}) }
                            }
                            Rectangle { anchors.fill: parent; color: "transparent"; border.width: 1; border.color: Theme.border; radius: 2 }
                        }
                        InkText {
                            id: rowLabel
                            anchors.verticalCenter: rowItem.tile ? undefined : parent.verticalCenter
                            anchors.verticalCenterOffset: rowItem.tile ? 0 : Theme.inkShift(this)
                            anchors.left: rowItem.tile ? parent.left : rowPic.right
                            anchors.leftMargin: rowItem.tile ? Math.round((parent.width - tileW + tickW) / 2)
                                              : rowChip.visible || rowPic.visible ? Theme.gap(6) : Theme.gap(10) + Theme.markerColumn
                            anchors.right: rowItem.tile ? undefined : rowGlyph.left
                            anchors.rightMargin: Theme.gap(6)
                            readonly property real tickW: rowCheck.visible ? rowCheck.width + Theme.gap(4) : 0
                            readonly property real tileW: Math.min(implicitWidth, parent.width - 2 * Theme.gap(6) - tickW)
                            anchors.top: rowItem.tile ? rowPic.bottom : undefined
                            anchors.topMargin: Theme.gap(4)
                            width: rowItem.tile ? tileW : undefined
                            height: rowItem.tile ? Theme.sp(18) : implicitHeight
                            verticalAlignment: Text.AlignVCenter
                            elide: Text.ElideRight
                            text: Theme.listMenus && !rowItem.heading && modelData.check === true ? "[" + modelData.label + "]" : modelData.label
                            ink: rowItem.heading || rowItem.inert ? "textFaint" : Theme.listMenus ? (modelData.check === true ? "text" : "link")
                                 : pop.hi === rowItem.index ? "textOnHover" : "text"
                            step: Theme.typeOn && !rowItem.heading ? "label@12" : ""
                            font { pixelSize: rowItem.heading ? Theme.fs(11) : Theme.fs(12, "label"); family: Theme.fontFamily
                                   weight: rowItem.heading ? Font.Normal : Theme.fw(Font.Normal, "label@12") }
                        }
                        Icon {
                            id: rowCheck
                            objectName: "menuCheck"
                            anchors.verticalCenter: rowItem.tile ? rowLabel.verticalCenter : parent.verticalCenter
                            anchors.right: rowItem.tile ? rowLabel.left : parent.right
                            anchors.rightMargin: rowItem.tile ? Theme.gap(4) : Theme.gap(8)
                            readonly property bool typed: modelData.sub === true && Theme.hoverMarker
                            visible: (modelData.check === true && !Theme.listMenus) || (modelData.sub === true && !typed)
                            width: visible || typed || (rowGlyph.visible && pop.trailColumn) ? Math.max(Theme.ctl(10), size) : 0
                            size: modelData.sub === true ? Theme.glyph(10) : Theme.checkGlyph(rowLabel.font.pixelSize, rowLabel.font.weight)
                            name: modelData.sub === true ? "chevron" : "check"
                            color: pop.hi === rowItem.index ? Theme.inkColour(Theme.scoped("textOnHover", rowCheck))
                                 : Theme.checkInRowInk && modelData.sub !== true ? rowLabel.color : Theme.textSoft
                        }
                        InkText {
                            objectName: "menuSubMark"
                            visible: rowCheck.typed && !rowItem.tile
                            anchors.verticalCenter: parent.verticalCenter
                            anchors.right: rowCheck.right
                            text: Theme.hoverMarkerGlyph
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        Item {
                            id: rowGlyph
                            objectName: "menuGlyph"
                            z: 1
                            visible: typeof modelData.glyph === "string" && !rowItem.tile
                            anchors.verticalCenter: parent.verticalCenter
                            anchors.right: rowCheck.left
                            anchors.rightMargin: visible ? Theme.gap(4) : 0
                            width: visible ? Theme.ctl(18) : 0; height: Theme.ctl(18)
                            Surface { anchors.fill: parent; radius: Theme.radii.small; role: glyphHit.containsMouse ? "buttonHover" : ""; visible: glyphHit.containsMouse }
                            Icon {
                                anchors.centerIn: parent
                                size: Theme.glyph(11)
                                name: rowGlyph.visible ? modelData.glyph : ""
                                color: glyphHit.containsMouse || pop.hi === rowItem.index ? Theme.text : Theme.textSoft
                            }
                            MouseArea {
                                id: glyphHit
                                anchors.fill: parent
                                hoverEnabled: true
                                onContainsMouseChanged: if (containsMouse) { pop.hi = rowItem.index; subHover.stop(); pop.closeSub() }
                                onClicked: {
                                    const a = modelData.glyphAct
                                    pop.close()
                                    if (pop.parentMenu) pop.parentMenu.close()
                                    if (a) a()
                                }
                            }
                        }
                        MouseArea {
                            id: rowMa
                            anchors.fill: parent
                            enabled: !rowItem.heading && !rowItem.inert
                            hoverEnabled: true
                            onContainsMouseChanged: {
                                if (!containsMouse) return
                                pop.hi = rowItem.index
                                if (modelData.sub === true) { subHover.row = rowItem.index; subHover.restart() }
                                else { subHover.stop(); pop.closeSub() }
                            }
                            onClicked: pop.activate(rowItem.index)
                        }
                    }
                }
            }
        }
        }
        MScrollBar { id: menuBar; objectName: "menuBar"; scroller: menuFlick; edge: menuFlick
                     policy: pop.scrolls ? ScrollBar.AsNeeded : ScrollBar.AlwaysOff }
    }

    PopupScrim { host: pop.transientParent; active: pop.visible && !pop.parentMenu; onDismissed: if (!pop.held) pop.close() }
}
