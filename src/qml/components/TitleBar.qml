import QtQuick
import ".."

Rectangle {
    id: titleBar
    readonly property string themeScope: "title"
    readonly property bool titleBand: true
    height: Theme.mainTitleBarH
    color: "transparent"
    property real radiusCap: Theme.windowRadius
    property real cutLeft: 0
    property real cutRight: 0
    topLeftRadius: Math.min(radiusCap, height / 2)
    topRightRadius: Math.min(radiusCap, height / 2)

    property Item backdrop: null
    property bool ground: true
    property bool overBackground: false

    Surface {
        anchors.fill: parent
        z: -1
        visible: titleBar.ground
        role: "title"
        backdrop: titleBar.backdrop
        overBackground: titleBar.overBackground
        topLeftRadius: Math.min(titleBar.radiusCap, height / 2)
        topRightRadius: Math.min(titleBar.radiusCap, height / 2)
    }

    signal searchToggle()
    signal settingsToggle()
    signal pinToggle()
    function pinPoint() {
        const p = pinBtn.mapToItem(null, 0, pinBtn.height)
        return Qt.point(Math.round(p.x), Math.round(p.y))
    }
    signal menuRequested(real x, real y)
    TapHandler {
        acceptedButtons: Qt.RightButton
        onTapped: (ev) => {
            const p = titleBar.mapToItem(null, ev.position.x, ev.position.y)
            titleBar.menuRequested(p.x, p.y)
        }
    }
    signal dragStarted()
    signal dragReleased()

    property Window win: Window.window
    property bool pinned: false
    property string pinMode: "kwin"
    property bool showAccount: false
    property var prompt: null
    signal newProfileRequested()
    property int maximizeState: 0
    readonly property Item maximizeButton: maxBtn
    property bool searchActive: false
    property bool settingsActive: false

    MouseArea {
        id: dragArea
        anchors.fill: parent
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
            else if (titleBar.win) titleBar.win.startSystemMove()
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
        leftMargin: (Theme.textAxis > 0 ? Theme.textAxis - inkLead : Theme.mainInset("title", "left")) + titleBar.cutLeft
        room: tbRow.x - (Theme.textAxis > 0 ? Theme.textAxis - fixedLead : Theme.mainInset("title", "left")) - titleBar.cutLeft
        text: "melo"
    }

    readonly property real keysW: {
        let w = 0, n = 0
        for (const c of tbRow.children)
            if (c !== acctBtn && c.visible && c.width > 0 && c.height > 0) { w += c.width; ++n }
        return w + n * tbRow.spacing
    }
    readonly property Item buttonRow: tbRow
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
        y: titleBar.grid ? 0 : Math.round((parent.height - height + Theme.mainInset("title", "top") - Theme.mainInset("title", "bottom")) / 2)
        height: titleBar.grid ? titleBar.height : implicitHeight
        anchors.rightMargin: (titleBar.grid ? 0 : Theme.mainInset("title", "right")) + titleBar.cutRight
        spacing: titleBar.grid ? 0 : Theme.gap(Theme.buttonGap)

        component TbBtn: Item {
            id: tb
            property string glyph
            readonly property string themeScope: "title." + (glyph === "restore" ? "maximize" : glyph)
            property bool active: false
            property bool onPress: false
            property bool sysHover: false
            property bool sysPress: false
            readonly property bool hot: ma.containsMouse || sysHover
            readonly property bool down: (ma.pressed && ma.containsMouse) || sysPress
            signal clicked()
            y: titleBar.grid ? 0 : Math.round((tbRow.height - height) / 2)
            readonly property string look: glyph === "minimize" || glyph === "maximize" || glyph === "restore"
                                           || glyph === "close" ? Theme.windowButtons : Theme.titleButtons
            readonly property bool words: look === "text"
            readonly property real ownW: words ? (wordKey.item ? (wordKey.item as TextKey).implicitWidth : 0) : look === "button" ? Theme.titleBtn : Theme.ctl(26)
            readonly property int edgeIndex: glyph === "close" ? 0 : glyph === "maximize" || glyph === "restore" ? 1 : glyph === "minimize" ? 2 : -1
            readonly property real edgeW: Theme.edgeColumn(edgeIndex)
            width: titleBar.grid ? (edgeW > 0 ? edgeW : glyph === "close" && Theme.closeCellW > 0 ? Theme.closeCellW
                   : Theme.gridRule + (words ? ownW + 2 * titleBar.cellPad
                     : Math.max(ownW, Number(Theme.ts.titleButtonSize) > 0 ? Theme.titleBtn : titleBar.height + Theme.ctl(6)))) : ownW
            height: titleBar.grid ? tbRow.height : look === "button" && Number(Theme.ts.titleButtonSize) > 0 ? Theme.titleBtn : Theme.ctl(20)
            CellRule {}
            Surface {
                visible: titleBar.grid
                x: Theme.gridRule; width: parent.width - x; height: parent.height
                role: !visible ? "" : tb.glyph === "close" ? (tb.hot || tb.down ? Theme.faceOf("close", tb.hot, tb.down, false) : "")
                    : tb.hot || tb.down || tb.active ? Theme.faceOf("title", tb.hot, tb.down, tb.active) : ""
            }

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
                x: titleBar.grid ? Theme.gridRule + (tb.width - Theme.gridRule - width) / 2 : 0
                y: titleBar.grid ? (tb.height - height) / 2 : 0
                name: tb.glyph; size: titleBar.grid ? Theme.cellGlyph(tb.glyph, tb.height, 13) : Theme.glyph(13)
                ink: tb.active ? (tb.look === "button" ? "titleGlyphActive" : "highlight")
                   : tb.glyph === "close" ? (tb.hot ? "closeHover" : "close")
                   : (tb.hot ? "titleGlyphHover" : "titleGlyph")
                face: tb.glyph === "close" ? "close" : "title"
                framed: tb.look === "button" && !titleBar.grid
                active: tb.active
                focused: tb.activeFocus
                hovered: tb.hot
                pressed: tb.down
                frameWidth: Theme.titleBtn; frameHeight: Theme.mainTitleBtnH
            }
            Loader {
                id: wordKey
                active: tb.words
                anchors.centerIn: parent
                anchors.horizontalCenterOffset: titleBar.grid ? Theme.gridRule / 2 : 0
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
            room: titleBar.width - heading.leftMargin - heading.needW - tbRow.anchors.rightMargin - titleBar.keysW
            readonly property string themeScope: "title.account"
            readonly property string themeLabel: "Account"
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
