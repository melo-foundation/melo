import QtQuick
import ".."

// Custom draggable title bar: app name left; search, settings, pin, min/max/close right.
Rectangle {
    id: titleBar
    readonly property string themeScope: "title"
    readonly property bool titleBand: true
    height: Theme.mainTitleBarH
    // Transparent, with the ground drawn by Surface behind everything else —
    // that is what lets a theme make the header a blend mode rather than a
    // colour. See Theme.blendOf.
    color: "transparent"
    // the most its top corners may round: the window's, or what a frame leaves
    property real radiusCap: Theme.windowRadius
    // What the window's shape eats into this bar, per end: a title bar in a
    // window cut at its corners moves its words and its buttons clear of the
    // cut instead of letting it take them
    property real cutLeft: 0
    property real cutRight: 0
    topLeftRadius: Math.min(radiusCap, height / 2)
    topRightRadius: Math.min(radiusCap, height / 2)

    // The window's ground (its colour with the background composited), which
    // adaptive chrome samples in place of the framebuffer. The background layer
    // alone would invert what is under the window, and with no background set that
    // is transparent black, which inverts to white.
    property Item backdrop: null
    // its own surface, unless a surface shared with the rows below is drawn
    property bool ground: true
    property bool overBackground: false

    Surface {
        anchors.fill: parent
        z: -1
        visible: titleBar.ground
        role: "title"
        backdrop: titleBar.backdrop
        overBackground: titleBar.overBackground
        // TOP corners only: a plain radius rounds all four and draws a second
        // curved edge across the bottom of the header. No more than half the
        // bar's height, which is all a corner can be.
        topLeftRadius: Math.min(titleBar.radiusCap, height / 2)
        topRightRadius: Math.min(titleBar.radiusCap, height / 2)
    }

    signal searchToggle()
    signal settingsToggle()
    signal pinToggle()
    // where the window menu opens: the pin's bottom-left, in window coordinates
    function pinPoint() {
        const p = pinBtn.mapToItem(null, 0, pinBtn.height)
        return Qt.point(Math.round(p.x), Math.round(p.y))
    }
    // a right click on the bar itself, in window coordinates
    signal menuRequested(real x, real y)
    TapHandler {
        acceptedButtons: Qt.RightButton
        onTapped: (ev) => {
            const p = titleBar.mapToItem(null, ev.position.x, ev.position.y)
            titleBar.menuRequested(p.x, p.y)
        }
    }
    signal dragStarted()
    signal dragReleased()   // release seen = no compositor grab = no real move

    property Window win: Window.window
    property bool pinned: false
    // WindowCtl.pinMode: "kwin" and "flag" toggle, "menu" opens the
    // compositor's window menu on the press, "none" hides the pin
    property string pinMode: "kwin"
    // Only the main window carries the account control; the settings, eq and
    // mini title bars use the same component and must not grow one.
    property bool showAccount: false
    property var prompt: null   // the window's PromptDialog, for the account menu
    signal newProfileRequested()
    // Windows' state of the maximize button it hit-tests itself: 0, 1 hovered, 2 pressed
    property int maximizeState: 0
    readonly property Item maximizeButton: maxBtn
    property bool searchActive: false     // search bar shown
    property bool settingsActive: false   // settings window open

    MouseArea {   // drag anywhere not on a button
        id: dragArea
        anchors.fill: parent
        // Wayland: start the move on press so the compositor grabs before the
        // cursor can run ahead of the window; a stationary second press within
        // the double-click window skips the move so onDoubleClicked fires.
        // X11/Windows: wait for 4px so a modal move loop never eats double-click.
        readonly property bool instantMove: Qt.platform.pluginName.startsWith("wayland")
        property point origin
        property bool moving: false
        property double pressedAt: 0
        property double lastClickAt: 0
        property point lastClickPos
        property int lastClickGen: -1
        property bool dblFired: false
        function stamp() { return new Date().toISOString().substr(11, 12) }
        function fireDoubleClick() {
            dragArea.lastClickAt = 0
            if (typeof CommandMap !== "undefined" && CommandMap)
                CommandMap.invokeGesture("titleBar.doubleClick")
        }
        function beginMove() {
            dragArea.moving = true
            if (typeof MELO_FOCUS_DEBUG !== "undefined" && MELO_FOCUS_DEBUG)
                console.warn(dragArea.stamp() + " [drag] startSystemMove "
                             + Math.round(Date.now() - dragArea.pressedAt) + "ms after the press, active="
                             + (titleBar.win ? titleBar.win.active : "?"))
            if (typeof WindowCtl !== "undefined") WindowCtl.startSystemMove(titleBar.win, titleBar.win)
            else if (titleBar.win) titleBar.win.startSystemMove()   // compositor takes the grab first
            titleBar.dragStarted()
        }
        onPressed: (m) => {
            dragArea.origin = Qt.point(m.x, m.y); dragArea.moving = false; dragArea.dblFired = false
            const now = Date.now()
            dragArea.pressedAt = now
            if (typeof MELO_FOCUS_DEBUG !== "undefined" && MELO_FOCUS_DEBUG)
                console.warn(stamp() + " [drag] press on the title bar: window.active="
                             + (titleBar.win ? titleBar.win.active : "?"))
            if (dragArea.instantMove) {
                const gen = typeof WindowCtl !== "undefined" ? WindowCtl.moveGeneration() : 0
                const dist = Math.max(8, Application.styleHints.mouseDoubleClickDistance)
                const dbl = dragArea.lastClickAt > 0 && gen === dragArea.lastClickGen
                    && (now - dragArea.lastClickAt) <= Application.styleHints.mouseDoubleClickInterval
                    && Math.hypot(m.x - dragArea.lastClickPos.x, m.y - dragArea.lastClickPos.y) <= dist
                if (dbl) {
                    dragArea.dblFired = true
                    dragArea.fireDoubleClick()
                } else {
                    dragArea.lastClickAt = now
                    dragArea.lastClickPos = Qt.point(m.x, m.y)
                    dragArea.lastClickGen = gen
                    dragArea.beginMove()
                }
            }
        }
        onPositionChanged: (m) => {
            if (dragArea.moving || dragArea.dblFired || !pressed) return
            if (Math.abs(m.x - dragArea.origin.x) < 4
                && Math.abs(m.y - dragArea.origin.y) < 4) return
            dragArea.beginMove()
        }
        onReleased: {
            if (dragArea.moving) titleBar.dragReleased()
            dragArea.moving = false
        }
        onCanceled: dragArea.moving = false
        onDoubleClicked: {
            if (dragArea.moving || dragArea.dblFired) return
            dragArea.fireDoubleClick()
        }
    }

    HeadingWords {
        id: heading
        anchors.fill: parent
        holdSize: true
        scopeName: "title.name"; label: "Window title"
        centreOffset: (Theme.mainInset("title", "top") - Theme.mainInset("title", "bottom")) / 2
        // on the window's text axis when the theme sets one, its first ink there
        leftMargin: (Theme.textAxis > 0 ? Theme.textAxis - inkLead : Theme.mainInset("title", "left")) + titleBar.cutLeft
        // from the axis less a lead the fit cannot move: a sized title's lead follows its fitted size
        room: tbRow.x - (Theme.textAxis > 0 ? Theme.textAxis - fixedLead : Theme.mainInset("title", "left")) - titleBar.cutLeft
        text: "melo"
    }

    // the row's width less the account's, summed from the others: from the row's own width it would feed back
    readonly property real keysW: {
        let w = 0, n = 0
        for (const c of tbRow.children)
            if (c !== acctBtn && c.visible && c.width > 0 && c.height > 0) { w += c.width; ++n }
        return w + n * tbRow.spacing
    }
    // where the buttons start, for what sits beside them (the click-through lock)
    readonly property Item buttonRow: tbRow
    // headerGrid: the account and each key a cell of the bar's height, a rule on its left,
    // the last butting the frame
    readonly property bool grid: Theme.headerGrid
    readonly property real cellPad: Theme.ctl(9)
    component CellRule: Rectangle {
        visible: titleBar.grid
        width: Theme.gridRule; height: tbRow.height
        color: Theme.roleColour(Theme.scoped("titleButtonBorder", titleBar))
    }
    Row {
        id: tbRow
        anchors.right: parent.right
        // On whole pixels: centring a button in a bar whose height differs
        // from it by an odd number puts the faces and their glyphs on a half
        // pixel, which softens a pixel-drawn glyph
        y: titleBar.grid ? 0 : Math.round((parent.height - height + Theme.mainInset("title", "top") - Theme.mainInset("title", "bottom")) / 2)
        height: titleBar.grid ? titleBar.height : implicitHeight
        anchors.rightMargin: (titleBar.grid ? 0 : Theme.mainInset("title", "right")) + titleBar.cutRight
        spacing: titleBar.grid ? 0 : Theme.gap(Theme.buttonGap)

        component TbBtn: Item {
            id: tb
            property string glyph
            // each button its own scope, so a theme can colour one alone
            readonly property string themeScope: "title." + (glyph === "restore" ? "maximize" : glyph)
            property bool active: false
            // fire on the press: the window menu needs that press's serial
            property bool onPress: false
            // hovered or pressed where only the window system sees the pointer
            property bool sysHover: false
            property bool sysPress: false
            readonly property bool hot: ma.containsMouse || sysHover
            // held only while the pointer is on it, as a native button: dragged off, face and ink go
            // back to rest together (a release there does not fire)
            readonly property bool down: (ma.pressed && ma.containsMouse) || sysPress
            signal clicked()
            // centred in a row the account makes taller than the keys, on a whole pixel
            y: titleBar.grid ? 0 : Math.round((tbRow.height - height) / 2)
            // minimise, maximise and close take windowButtons; the rest titleButtons
            readonly property string look: glyph === "minimize" || glyph === "maximize" || glyph === "restore"
                                           || glyph === "close" ? Theme.windowButtons : Theme.titleButtons
            readonly property bool words: look === "text"
            // As wide as its face when it has one, so the gap between two is
            // the theme's buttonGap and nothing else; bare, the 26 hit box; a word, its word
            readonly property real ownW: words ? (wordKey.item ? (wordKey.item as TextKey).implicitWidth : 0) : look === "button" ? Theme.titleBtn : Theme.ctl(26)
            // a window key on one of the theme's edge columns: that pitch, its rule on the column's line
            readonly property int edgeIndex: glyph === "close" ? 0 : glyph === "maximize" || glyph === "restore" ? 1 : glyph === "minimize" ? 2 : -1
            readonly property real edgeW: Theme.edgeColumn(edgeIndex)
            // close takes the theme's close cell, the column the page's scrollbar lines up under
            width: titleBar.grid ? (edgeW > 0 ? edgeW : glyph === "close" && Theme.closeCellW > 0 ? Theme.closeCellW
                   : Theme.gridRule + (words ? ownW + 2 * titleBar.cellPad
                     // a theme that sizes its title keys has them square
                     : Math.max(ownW, Number(Theme.ts.titleButtonSize) > 0 ? Theme.titleBtn : titleBar.height + Theme.ctl(6)))) : ownW
            height: titleBar.grid ? tbRow.height : look === "button" && Number(Theme.ts.titleButtonSize) > 0 ? Theme.titleBtn : Theme.ctl(20)
            // a cell: its rule, and its face under the pointer, held or on
            CellRule {}
            Surface {
                visible: titleBar.grid
                x: Theme.gridRule; width: parent.width - x; height: parent.height
                role: !visible ? "" : tb.glyph === "close" ? (tb.hot || tb.down ? Theme.faceOf("close", tb.hot, tb.down, false) : "")
                    : tb.hot || tb.down || tb.active ? Theme.faceOf("title", tb.hot, tb.down, tb.active) : ""
            }

            // The window is frameless, so these ARE the window controls —
            // there is no system titlebar behind them to fall back on. Without
            // a role and a name, a screen-reader user could not close melo.
            property string a11yName: glyph === "minimize" ? "Minimise"
                                    : glyph === "maximize" ? "Maximise"
                                    : glyph === "restore" ? "Restore"
                                    : glyph === "close" ? "Close"
                                    : glyph === "pin" ? "Always on top"
                                    : glyph === "search" ? "Search"
                                    : glyph === "settings" ? "Settings" : glyph
            activeFocusOnTab: true
            Accessible.role: Accessible.Button
            Accessible.name: tb.a11yName
            Accessible.checkable: tb.glyph === "pin" && !tb.onPress
            Accessible.checked: tb.active
            Accessible.onPressAction: tb.clicked()
            Keys.onPressed: (e) => {
                if (e.key === Qt.Key_Space || e.key === Qt.Key_Return
                    || e.key === Qt.Key_Enter) { tb.clicked(); e.accepted = true }
            }
            Rectangle {
                anchors.fill: parent
                radius: Theme.radii.small
                color: "transparent"
                border.color: Theme.accent
                border.width: 2
                visible: tb.activeFocus && !Theme.focusRingOn
            }

            IconButton {
                objectName: "titleButton"
                visible: !tb.words
                anchors.centerIn: titleBar.grid ? undefined : parent
                // a cell: centred in what is right of its rule, unrounded (anchors round the half first)
                x: titleBar.grid ? Theme.gridRule + (tb.width - Theme.gridRule - width) / 2 : 0
                y: titleBar.grid ? (tb.height - height) / 2 : 0
                name: tb.glyph; size: titleBar.grid ? Theme.cellGlyph(tb.glyph, tb.height, 13) : Theme.glyph(13)
                // on: the words' ink on an active face, the highlight alone when bare
                ink: tb.active ? (tb.look === "button" ? "titleGlyphActive" : "highlight")
                   : tb.glyph === "close" ? (tb.hot ? "closeHover" : "close")
                   : (tb.hot ? "titleGlyphHover" : "titleGlyph")
                face: tb.glyph === "close" ? "close" : "title"
                framed: tb.look === "button" && !titleBar.grid
                active: tb.active
                focused: tb.activeFocus
                hovered: tb.hot
                pressed: tb.down
                // the button's own box: the bar is 24 high, so a ctl(26)
                // square face would not fit in it
                frameWidth: Theme.titleBtn; frameHeight: Theme.mainTitleBtnH
            }
            Loader {
                id: wordKey
                active: tb.words
                anchors.centerIn: parent
                anchors.horizontalCenterOffset: titleBar.grid ? Theme.gridRule / 2 : 0
                // a cell is its rule plus an even interior: rounding the odd whole would put the key half a px right
                anchors.alignWhenCentered: !titleBar.grid
                sourceComponent: TextKey {
                    word: tb.glyph === "minimize" ? Theme.windowWord("minimize", qsTr("minimise"))
                        : tb.glyph === "maximize" ? Theme.windowWord("maximize", qsTr("maximise"))
                        : tb.glyph === "restore" ? Theme.windowWord("restore", qsTr("restore"))
                        : tb.glyph === "close" ? Theme.windowWord("close", qsTr("close"))
                        : tb.glyph === "search" ? qsTr("search") : tb.glyph === "settings" ? qsTr("settings")
                        : tb.glyph === "pin" ? qsTr("pin") : tb.glyph
                    ink: tb.active ? "highlight"
                       : tb.glyph === "close" ? (tb.hot ? "closeHover" : "close")
                       : (tb.hot ? "titleGlyphHover" : "titleGlyph")
                    active: tb.active
                    hovered: tb.hot && tb.glyph !== "close"
                    ground: "title"
                    pressed: tb.down
                    fontSize: Theme.titleFontSize
                }
            }
            MouseArea {
                id: ma
                anchors.fill: parent
                hoverEnabled: true
                onPressed: if (tb.onPress) tb.clicked()
                onClicked: if (!tb.onPress) tb.clicked()
            }
        }

        // Plugin buttons come FIRST in the row, so melo's own search / settings
        // / pin stay by the window corner. The row grows leftward into the
        // title, which elides.
        Repeater {
            model: {
                if (typeof BarButtons === "undefined" || !BarButtons) return []
                const dep = BarButtons.generation
                return BarButtons.forBar("title")
            }
            delegate: Item {
                required property var modelData
                width: Theme.ctl(26); height: Theme.ctl(20)
                Image {
                    anchors.centerIn: parent
                    width: Theme.ctl(14); height: Theme.ctl(14)
                    fillMode: Image.PreserveAspectFit
                    smooth: true
                    source: modelData.icon
                    opacity: tbPluginMa.containsMouse ? 1 : 0.7
                    Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 140 } }
                }
                MouseArea {
                    id: tbPluginMa
                    anchors.fill: parent
                    hoverEnabled: true
                    onClicked: CommandMap.invoke(modelData.command)
                }
            }
        }
        CellRule { visible: titleBar.grid && titleBar.showAccount }
        Item { visible: titleBar.grid && titleBar.showAccount; width: titleBar.cellPad; height: 1 }
        AccountButton {
            id: acctBtn
            // the room left by the wordmark at its full size and the keys: the name gives way first
            room: titleBar.width - heading.leftMargin - heading.needW - tbRow.anchors.rightMargin - titleBar.keysW
            readonly property string themeScope: "title.account"
            readonly property string themeLabel: "Account"
            // the Row skips it hidden; a width bound to implicitWidth could loop
            visible: titleBar.showAccount
            anchors.verticalCenter: parent.verticalCenter
            prompt: titleBar.prompt
            onNewProfileRequested: titleBar.newProfileRequested()
        }
        Item { visible: titleBar.grid && titleBar.showAccount; width: titleBar.cellPad; height: 1 }
        TbBtn { glyph: "search"; active: titleBar.searchActive; onClicked: titleBar.searchToggle() }
        TbBtn { glyph: "settings"; active: titleBar.settingsActive; onClicked: titleBar.settingsToggle() }
        TbBtn {
            id: pinBtn
            glyph: "pin"
            visible: titleBar.pinMode !== "none"
            onPress: titleBar.pinMode === "menu"
            active: titleBar.pinned && !onPress
            onClicked: titleBar.pinToggle()
        }
        TbBtn { glyph: "minimize"; onClicked: titleBar.win.showMinimized() }
        TbBtn {
            id: maxBtn
            sysHover: titleBar.maximizeState > 0
            sysPress: titleBar.maximizeState === 2
            glyph: titleBar.win && titleBar.win.visibility === Window.Maximized
                   ? "restore" : "maximize"
            onClicked: typeof WindowCtl !== "undefined" ? WindowCtl.toggleMaximized(titleBar.win)
                       : titleBar.win.visibility === Window.Maximized ? titleBar.win.showNormal() : titleBar.win.showMaximized()
        }
        TbBtn { glyph: "close"; onClicked: titleBar.win.close() }
    }
}
