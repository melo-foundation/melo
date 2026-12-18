import QtQuick
import QtQuick.Window
import ".."
import "appearance"

Window {
    id: win

    property string heading: ""
    property string themeScope: ""
    onThemeScopeChanged: contentItem.objectName = themeScope.length ? "scope:" + themeScope : ""
    property bool titled: true
    signal resizeStarting()
    signal titleMoveStarting(int modifiers)
    property bool resizable: false
    readonly property Item body: bodyItem
    readonly property Item titleTools: titleToolsItem
    readonly property Item titleBarItem: titleBar
    readonly property real chromeHeight: titleBar.y + titleBar.height + titleGap + (shaped ? 0 : frB)
    signal closeRequested()
    property bool hideOnClose: true
    onCloseRequested: if (hideOnClose) visible = false
    Component.onCompleted: {
        if (typeof WindowCtl !== "undefined") {
            WindowCtl.keepBufferInStep(win)
            WindowCtl.setNoEdgeTiling(win, true)
        }
        if (themeScope.length) contentItem.objectName = "scope:" + themeScope
    }

    visible: false
    color: "transparent"
    flags: Qt.Window | Qt.FramelessWindowHint
    PickHost { }

    function openWindow() {
        applyGlass()
        visible = true
        requestActivate()
    }

    readonly property real topCornerRadius: framed && !Theme.borderTitle ? Theme.windowRadius
        : Math.min(Theme.windowRadius, Theme.titleBarH / 2)
    property real shapeCutTitleL: 0
    readonly property real cutTitleL: shaped ? Math.max(frL, shapeCutTitleL) : frL
    property real shapeCutTitleR: 0
    readonly property real cutTitleR: shaped ? Math.max(frR, shapeCutTitleR) : frR
    property real shapeCutBodyL: 0
    readonly property real cutBodyL: shaped ? Math.max(frL, shapeCutBodyL) : frL
    property real shapeCutBodyR: 0
    readonly property real cutBodyR: shaped ? Math.max(frR, shapeCutBodyR) : frR
    readonly property bool shaped: shapeLoader.item && shapeLoader.item.active && shapeLoader.item.hasShape
    function readCuts() {
        if (!shaped) return
        const sh = shapeLoader.item
        const titleH = Theme.titleBarH
        shapeCutTitleL = sh.intrusion("left", 0, titleH)
        shapeCutTitleR = sh.intrusion("right", 0, titleH)
        const bodyEnd = Math.max(titleH, height - Theme.windowRadiusBottom)
        shapeCutBodyL = sh.intrusion("left", titleH, bodyEnd)
        shapeCutBodyR = sh.intrusion("right", titleH, bodyEnd)
    }
    onShapedChanged: readCuts()
    readonly property bool frameOff: (win.visibility === Window.Maximized || win.visibility === Window.FullScreen)
                                     && !Theme.borderMaximized
    readonly property real frL: frameOff ? 0 : Theme.borderLeft
    readonly property real frT: frameOff ? 0 : Theme.borderTop
    readonly property real frR: frameOff ? 0 : Theme.borderRight
    readonly property real frB: frameOff ? 0 : Theme.borderBottom
    readonly property bool framed: frL > 0 || frT > 0 || frR > 0 || frB > 0
    readonly property real frTop: frameOff || (Theme.borderTitle && titled) ? frT : Theme.frameTopUntitled(frT)
    readonly property real titleGap: Theme.borderTitle ? (titled ? frT : frTop) : 0
    readonly property real titleCap: framed && !Theme.borderTitle ? Math.max(0, Theme.windowRadius - Math.max(frL, frT)) : Theme.windowRadius

    GlassCondition { id: glass; onWantedChanged: if (win.visible) win.applyGlass() }
    function applyGlass() {
        if (typeof WindowCtl === "undefined") return
        const on = glass.wanted
        WindowCtl.setBlurRadius(Theme.windowRadius)
        WindowCtl.setBlurBehind(win, on)
    }
    Connections {
        target: typeof ThemeBackend !== "undefined" ? ThemeBackend : null
        function onThemeChanged() { if (win.visible) win.applyGlass() }
    }

    readonly property Item meloGround: groundItem
    Item {
        id: groundItem
        anchors.fill: parent
        property int groundReaders: 0
        layer.enabled: Theme.anyAdaptive && groundReaders > 0
        readonly property Item readItem: groundRead.texture
        Surface {
            anchors.fill: parent
            role: "window"
            backdrop: null
            radius: Theme.windowRadius
            topLeftRadius: win.topCornerRadius; topRightRadius: win.topCornerRadius
            bottomLeftRadius: Theme.windowRadiusBottom; bottomRightRadius: Theme.windowRadiusBottom
        }
        Surface {
            readonly property string themeScope: win.themeScope.length ? win.themeScope + ".page" : ""
            anchors.fill: parent
            anchors.topMargin: titleBar.y + titleBar.height + win.titleGap
            anchors.leftMargin: win.shaped && Theme.windowShape === null ? 0 : win.frL
            anchors.rightMargin: win.shaped && Theme.windowShape === null ? 0 : win.frR
            anchors.bottomMargin: win.shaped && Theme.windowShape === null ? 0 : win.frB
            readonly property string themeLabel: "Page"
            role: "page"
            backdrop: null
            topLeftRadius: 0; topRightRadius: 0
            bottomLeftRadius: Math.max(0, Theme.windowRadiusBottom - Math.max(win.frL, win.frB))
            bottomRightRadius: Math.max(0, Theme.windowRadiusBottom - Math.max(win.frR, win.frB))
            visible: Theme.hasPage
        }
    }
    GroundPictures { id: groundRead; base: groundItem }
    Loader {
        id: shapeLoader
        parent: win.contentItem
        anchors.fill: parent
        z: 10000000
        active: typeof WindowCtl !== "undefined"
        source: "WindowMask.qml"
        onLoaded: {
            item.shapeApplied.connect(win.readCuts)
            item.spec = Qt.binding(() => Theme.panelShapeFor(win.topCornerRadius, Theme.windowRadiusBottom))
            item.active = Qt.binding(() => item.spec !== null && win.visibility !== Window.Maximized
                                           && win.visibility !== Window.FullScreen)
        }
    }
    WindowBorder {
        anchors.fill: parent
        borderLeft: win.frL; borderTop: win.frT; borderRight: win.frR; borderBottom: win.frB
        titleHeight: Theme.borderTitle && !win.frameOff && win.titled ? titleBar.height : 0
        shape: shapeLoader.item && shapeLoader.item.active ? shapeLoader.item : null
        titleRim: win.frameOff ? 0 : Theme.borderTitleRim
        titleFade: Theme.borderTitleFade
        radiusTL: win.topCornerRadius
        radiusTR: win.topCornerRadius
        radiusBL: Theme.windowRadiusBottom; radiusBR: Theme.windowRadiusBottom
        visible: win.framed || (!win.frameOff && Theme.frameDepth > 0)
        z: 1000
    }
    TitleOutline {
        anchors.fill: parent
        z: 1000
        visible: Theme.headerGrid && !win.frameOff && titleBar.visible
        frL: win.frL; frT: win.frT; frR: win.frR
        bandH: Theme.titleBarH; ruleH: Theme.gridRule
    }

    Surface {
        id: titleBar
        readonly property string themeScope: win.themeScope.length ? win.themeScope + ".titleBar" : ""
        readonly property bool titleBand: true
        x: Theme.borderTitle ? 0 : win.frL
        y: Theme.borderTitle ? 0 : win.frTop
        width: parent.width - (Theme.borderTitle ? 0 : win.frL + win.frR)
        readonly property string themeLabel: "Title bar"
        visible: win.titled
        height: win.titled ? Theme.windowTitleH : 0
        role: "title"
        topLeftRadius: Math.min(win.titleCap, height / 2)
        topRightRadius: Math.min(win.titleCap, height / 2)
        MouseArea {
            anchors.fill: parent
            onPressed: (m) => {
                win.titleMoveStarting(m.modifiers)
                if (typeof WindowCtl !== "undefined") WindowCtl.startSystemMove(win, win)
                else win.startSystemMove()
            }
        }
        HeadingWords {
            anchors.fill: parent
            scopeName: win.themeScope.length ? win.themeScope + ".heading" : ""; label: "Window heading"
            centreOffset: (Theme.inset("title", "top") - Theme.inset("title", "bottom")) / 2
            leftMargin: (Theme.textAxis > 0 ? Theme.textAxis - inkLead : Theme.inset("title", "left")) + win.cutTitleL - (Theme.borderTitle ? 0 : win.frL)
            room: titleToolsItem.x - leftMargin
            ruleBelow: true
            text: win.heading
        }
        Item {
            id: titleToolsItem
            anchors.right: closeItem.left; anchors.rightMargin: Theme.gap(6)
            anchors.top: parent.top; anchors.bottom: parent.bottom
            anchors.topMargin: Theme.inset("title", "top"); anchors.bottomMargin: Theme.inset("title", "bottom")
            width: childrenRect.width
        }
        CloseKey {
            id: closeItem
            themeScope: win.themeScope.length ? win.themeScope + ".close" : ""
            anchors.rightMargin: (Theme.headerGrid ? 0 : Theme.inset("title", "right")) + win.cutTitleR - (Theme.borderTitle ? 0 : win.frR)
            onClicked: win.closeRequested()
        }
    }

    Item {
        id: bodyItem
        anchors.top: titleBar.bottom
        anchors.topMargin: win.titleGap
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        anchors.leftMargin: win.cutBodyL
        anchors.rightMargin: win.cutBodyR
        anchors.bottomMargin: win.shaped ? 0 : win.frB
    }

    ResizeEdges {
        window: win
        active: win.resizable
        grip: Math.max(6, win.frL)
        onStarting: win.resizeStarting()
    }

    property bool escCloses: true
    Shortcut { sequence: "Escape"; enabled: win.escCloses && win.contentItem.focus; onActivated: win.closeRequested() }
}
