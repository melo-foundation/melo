import QtQuick
import QtQuick.Controls
import QtQuick.Window
import ".."
import "appearance"
import "screenfit.js" as ScreenFit

// A REAL dropdown: a Qt.Popup window (xdg-popup on Wayland), so it can
// extend past its parent window's edge and the compositor constrains it to
// the screen — unlike an in-window menu, which clips at the window bounds.
// Outside clicks dismiss it via the popup grab.
// A row is { label, act } plus any of: rule (a hairline above), check (the
// choice in force), entry (a chip), picture (a theme id or
// "variant:<kind>:<preset>", drawn before the label), heading (a
// group's name, not a choice), keep (a checklist's row: picking it leaves the
// list open, rebuilt from rowsOf), sub with rows (a submenu of those rows,
// opened beside the row), glyph with glyphAct (a glyph button at the row's
// end that runs glyphAct in place of act).
Window {
    id: pop
    Component.onCompleted: contentItem.objectName = "scope:menu"   // Theme.scopeName
    PickHost { }   // the appearance editor picks in this window
    // held: a non-grabbing popup, since a grabbing one needs a real input event
    flags: (held ? Qt.ToolTip : Qt.Popup) | Qt.FramelessWindowHint
    color: "transparent"
    visible: false
    // The blur region is built from the window size at apply time and the height
    // settles a frame after show, so applying once would clip or lose the glass; it
    // follows the size.
    function applyGlass() {
        if (!pop.visible) return
        WindowCtl.setBlurRadius((Theme.radii.menu < 0 ? menuFace.height / 2 : Theme.radii.menu))
        // one send: input, blur and contrast on the face while there is room for a shadow
        if (room > 0 || roomSet) {
            WindowCtl.setShadowRoom(pop, room, Theme.menuBlur, Theme.glassContrast, Theme.glassSaturation)
            roomSet = room > 0
            return
        }
        WindowCtl.setBlurBehind(pop, Theme.menuBlur)
        WindowCtl.setBackgroundContrast(pop, Theme.menuBlur, Theme.glassContrast, Theme.glassSaturation)
    }
    // the menu inset, never negative
    function pad(side) { return Math.max(0, Theme.inset("menu", side)) }
    // the window past the face on every side, for menu::shadow
    readonly property int room: Theme.popupRoom("menu", menuFace)
    property bool roomSet: false
    onVisibleChanged: {
        applyGlass()
        // its pictures are no longer waited on
        if (!visible && pictures && typeof PreviewBaker !== "undefined" && PreviewBaker) PreviewBaker.calm()
        if (!visible && parentMenu) parentMenu.subGone()
    }
    onWidthChanged: applyGlass()
    onHeightChanged: applyGlass()
    width: 200
    // As tall as its list, up to maxRows plain rows or its screen's height, then
    // it scrolls. A menu that does not fit below its anchor is moved up onto the screen.
    readonly property real rowH: Theme.menuRow(28)
    // a picture is the theme tiles' 240x150 at this width
    readonly property int picW: Math.round(Theme.sp(64))
    readonly property int picH: Math.round(picW * 150 / 240)
    readonly property bool pictures: actions.some(a => a.picture !== undefined)
    // a style's picture shows only what it changes, at a size to read it by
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
    // a list of backgrounds only is a grid of tiles, the label under each
    function isTiles(list) { return list.length > 0 && list.every(a => a.picture !== undefined && picKind(a.picture) === "background") }
    readonly property bool tiles: isTiles(actions)
    readonly property int cols: tiles ? 3 : 1
    readonly property real tileH: picSize("variant:background:").h + Theme.gap(6) + Theme.gap(4) + Theme.sp(18) + Theme.gap(6)
    // between QComboBox's 10 rows and a Windows combo box's 30; 0: every row the screen holds, as QMenu
    property int maxRows: 16
    // the screen the menu opens over; desktopAvailableHeight spans every screen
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
    // where row i starts in the list
    function topOf(i) {
        if (tiles) return Math.floor(i / cols) * tileH
        let top = 0
        for (let k = 0; k < i; ++k) top += heightOf(actions[k])
        return top
    }
    // From the list, not from the column. The column's rows are built when
    // the model is assigned and its height follows a frame later, and the
    // compositor places a popup once, with the size it has when it is mapped.
    // never 0 high: Wayland ends melo on a zero-size popup
    height: Math.max(1, Math.min(maxH, listH) + pad("top") + pad("bottom")) + 2 * room

    property var actions: []
    // a row with a check or a submenu arrow: the column they share at the row's end
    readonly property bool trailColumn: actions.some(a => a.check === true || a.sub === true)


    // (wx, wy) are parent-window coordinates. Wayland reports parent
    // windows at 0,0 so global == window-relative there; on X11 the real
    // parent position is added.
    property double openedAt: 0
    // the head that opened it, if one did: it draws active while this shows
    property Item owner: null

    // As wide as its widest row needs, measured on the rows themselves:
    // whatever a row puts beside its label (chip, picture, check, margins,
    // the menu's insets) is the window's width less the label's. Never
    // elided; only the screen caps it. At least as wide as the field it drops
    // from, so a menu under a wide field does not hang off its left edge.
    function fitWidth(actionList) {
        if (actions !== actionList) actions = actionList
        let w = 100
        if (tiles) {
            // every tile as wide as the widest picture or label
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
            // all from one layout pass, whatever width it ran at
            const tail = row.width - label.x - label.width
            const outer = pop.contentItem.width - 2 * room - row.width - (scrolls ? Theme.scrollGutter : 0)
            w = Math.max(w, Math.ceil(label.x + label.implicitWidth + tail + outer) + 1)
        }
        if (scrolls) w += Theme.scrollGutter
        const screenW = Screen.desktopAvailableWidth > 0 ? Screen.desktopAvailableWidth - Theme.gap(16) : 4000
        return Math.max(1, Math.min(screenW, Math.max(owner && owner.width ? Math.ceil(owner.width) : 0, w))) + 2 * room
    }

    // WindowCtl, for X11's work area; a test hands in its own
    property var screenCtl: typeof WindowCtl !== "undefined" ? WindowCtl : null
    // the global point asked for, kept so a refit is placed by the same rule
    property real askX: 0
    property real askY: 0
    // the compositor keeps a Wayland popup on the screen; X11 places it as asked
    function place() {
        const p = ScreenFit.fit(pop.screenCtl, transientParent, askX, askY, width - 2 * room, height - 2 * room)
        x = p.x - room
        y = p.y - room
    }

    // a checklist's rows, asked again after a keep row is picked; set after openAt,
    // which clears it (C++ callers open with five arguments)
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
        // the arrows start on the ticked row, scrolled to the middle
        hi = actionList.findIndex(a => a.check === true)
        const top = topOf(hi)
        const viewH = Math.min(maxH, listH)
        wantY = hi < 0 ? 0 : Math.max(0, Math.min(listH - viewH, top - viewH / 2))
        settle()
        visible = true
        keys.forceActiveFocus()
        // melo's binary defines this; a test runner does not
        if (typeof MELO_FOCUS_DEBUG !== "undefined" && MELO_FOCUS_DEBUG)
            console.warn("[focus-debug] menu parent", parentWindow.x, parentWindow.y,
                        parentWindow.width + "x" + parentWindow.height, "asked", wx, wy,
                        "popup", pop.x, pop.y, pop.width + "x" + pop.height,
                        "screen", Screen.width + "x" + Screen.height)
    }
    function close() { closeSub(); visible = false }
    // ---- a submenu: another DropMenu beside its row, a popup of this one ----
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
    // the submenu closed itself (Esc, Left, a press elsewhere): the keys come back here
    function subGone() {
        if (subRow < 0) return
        subRow = -1
        if (visible) requestActivate()
    }
    // resting on a submenu row opens it, as a desktop menu's
    Timer { id: subHover; interval: 250; property int row: -1; onTriggered: pop.openSub(row, false) }
    // The opening scroll waits for the view and its rows at their new sizes: set
    // sooner, the Flickable puts it back inside the old bounds.
    property real wantY: -1
    function settle() {
        if (wantY < 0 || Math.abs(menuFlick.height - Math.min(maxH, listH)) > 0.5
                || Math.abs(menuFlick.contentHeight - listH) > 0.5) return
        menuFlick.contentY = wantY
        wantY = -1
    }
    // rows relabelled while open (an account answering) widen the menu, not elide
    onActionsChanged: if (visible) Qt.callLater(pop.refit)
    function refit() {
        if (!visible) return
        const w = Math.max(width, fitWidth(actions))
        if (w === width) return
        width = w
        place()   // wider: kept on the screen as an opening is
    }

    // the row the arrows and Enter act on; the pointer moves it too
    property int hi: -1
    // the highlighted row's theme loads its bundled font before it is picked; none at open
    property var prefetch: (id) => { if (typeof ThemeBackend !== "undefined") ThemeBackend.prefetchFont(id) }
    onHiChanged: if (visible && hi >= 0 && hi < actions.length && actions[hi].picture !== undefined)
                     prefetch(String(actions[hi].picture))
    function step(d) {
        const n = actions.length
        let i = hi < 0 ? (d > 0 ? -1 : n) : hi
        for (let k = 0; k < n; ++k) {
            i = (i + d + n) % n
            if (actions[i].heading !== true) { hi = i; show(i); return }
        }
    }
    // up and down in a grid go a row of tiles, stopping at its ends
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
        if (!a || a.heading === true) return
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

    // held open for a screenshot; a menu otherwise closes as it loses focus
    property bool held: false
    onActiveChanged: if (!active && visible && !held && !subShown) visible = false
    // the parent's ratio, which the pictures are baked at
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
        // Esc is the menu's alone, before any Shortcut of the window under it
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
            // the wheel goes at the speed the settings ask for, here as
            // everywhere else — a menu long enough to scroll is still a scroll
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
                    // a row may open a group: a hairline in a gap above it
                    readonly property bool rule: modelData.rule === true
                    readonly property bool heading: modelData.heading === true
                    readonly property bool hasPicture: modelData.picture !== undefined
                    // from the list itself: the rows are built before pop.tiles follows it
                    readonly property bool tile: pop.isTiles(pop.actions)
                    readonly property real ruleH: rule && !tile && !Theme.headerGrid ? Theme.gap(5) : 0
                    readonly property Item frame: rowFrame
                    readonly property Item label: rowLabel
                    width: tile ? Math.floor(menuColumn.width / pop.cols) : menuColumn.width
                    height: pop.heightOf(modelData)
                    // the hairline is outside the row's frame and hit area, centred in its gap
                    Rectangle { objectName: "menuRule"; visible: rowItem.rule; width: parent.width
                                height: Theme.headerGrid ? rowItem.ruleH : 1
                                y: Theme.headerGrid ? 0 : Math.floor((rowItem.ruleH - 1) / 2); color: Theme.menuRule }
                    // a list menu's rows are ruled apart, as a list's
                    // headerGrid: at the grid's weight, over the row's face; menuRules off leaves a list menu unruled
                    readonly property bool ruled: ((Theme.listMenus && Theme.menuRules) || Theme.headerGrid) && !rowItem.tile && rowItem.index < pop.actions.length - 1
                    Rectangle { objectName: "menuRowRule"; visible: rowItem.ruled; z: Theme.headerGrid ? 1 : 0
                                anchors.bottom: parent.bottom; width: parent.width; height: Theme.headerGrid ? Theme.gridRule : 1; color: Theme.menuRule }
                    Surface {
                        id: rowFrame
                        objectName: "menuRowFrame"
                        y: rowItem.ruleH
                        width: parent.width
                        height: parent.height - rowItem.ruleH - (Theme.headerGrid && rowItem.ruled ? Theme.gridRule : 0)
                        radius: (Theme.radii.menuItem < 0 ? height / 2 : Theme.radii.menuItem)
                        // the marker at the text's own inset, its column kept clear after it
                        HoverMark { on: !rowItem.heading && pop.hi === rowItem.index; anchors.leftMargin: Theme.gap(10) }
                        role: !rowItem.heading && pop.hi === rowItem.index ? (rowMa.pressed ? "hoverPress" : "hover") : ""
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
                        // the bake at the picture's size; a sketch in its
                        // colours until that lands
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
                                // an image:// url: Qt multiplies the request by the window's ratio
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
                            // a tile's label: centred under the picture with its tick
                            readonly property real tickW: rowCheck.visible ? rowCheck.width + Theme.gap(4) : 0
                            readonly property real tileW: Math.min(implicitWidth, parent.width - 2 * Theme.gap(6) - tickW)
                            anchors.top: rowItem.tile ? rowPic.bottom : undefined
                            anchors.topMargin: Theme.gap(4)
                            width: rowItem.tile ? tileW : undefined
                            height: rowItem.tile ? Theme.sp(18) : implicitHeight
                            verticalAlignment: Text.AlignVCenter
                            elide: Text.ElideRight
                            // a list menu: link words, the one in force in brackets
                            text: Theme.listMenus && !rowItem.heading && modelData.check === true ? "[" + modelData.label + "]" : modelData.label
                            ink: rowItem.heading ? "textFaint" : Theme.listMenus ? (modelData.check === true ? "text" : "link")
                                 : pop.hi === rowItem.index ? "textOnHover" : "text"
                            step: Theme.typeOn && !rowItem.heading ? "label@12" : ""
                            font { pixelSize: rowItem.heading ? Theme.fs(11) : Theme.fs(12, "label"); family: Theme.fontFamily
                                   weight: rowItem.heading ? Font.Normal : Theme.fw(Font.Normal, "label@12") }
                        }
                        // Marks the choice in force in a single-choice menu (the account menu's
                        // identities). Drawn, not a tick character: the theme's font may not carry one.
                        Icon {
                            id: rowCheck
                            objectName: "menuCheck"
                            anchors.verticalCenter: rowItem.tile ? rowLabel.verticalCenter : parent.verticalCenter
                            anchors.right: rowItem.tile ? rowLabel.left : parent.right
                            anchors.rightMargin: rowItem.tile ? Theme.gap(4) : Theme.gap(8)
                            // under hoverStyle "marker" a submenu's mark is the marker, typed
                            readonly property bool typed: modelData.sub === true && Theme.hoverMarker
                            visible: (modelData.check === true && !Theme.listMenus) || (modelData.sub === true && !typed)
                            // a glyph row keeps the column, so every glyph lines up
                            width: visible || typed || (rowGlyph.visible && pop.trailColumn) ? Math.max(Theme.ctl(10), size) : 0
                            size: modelData.sub === true ? Theme.glyph(10) : Theme.checkGlyph(rowLabel.font.pixelSize, rowLabel.font.weight)
                            name: modelData.sub === true ? "chevron" : "check"
                            // on the hovered face: its words' ink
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
                        // above the row's own hit area: a press here is the glyph's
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
                            enabled: !rowItem.heading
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

    // a submenu's parent is a menu: a press there is that menu's
    PopupScrim { host: pop.transientParent; active: pop.visible && !pop.parentMenu; onDismissed: if (!pop.held) pop.close() }
}
