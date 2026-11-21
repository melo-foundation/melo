import QtQuick
import QtQuick.Window
import ".."
import "appearance"

// A melo window's frame: border and insets, the window's shape and its edge cuts,
// the ground, the title bar with close, and the glass. EqWindow, SettingsWindow
// and Main each carry their own copy of this frame.
// Content goes in `body`, inside the frame and the cuts. No default-property alias
// redirects the frame's own children: in QML it also swallows the declaring
// file's own children.
Window {
    id: win

    property string heading: ""
    // the scope everything in this window sits in (Theme.scopeName)
    property string themeScope: ""
    onThemeScopeChanged: contentItem.objectName = themeScope.length ? "scope:" + themeScope : ""
    // false: no title bar, the body runs up to the frame
    property bool titled: true
    // a resize from this window's own edges is starting: what animates holds still through it
    signal resizeStarting()
    // a move from the title bar is starting, with the keys held at the press
    signal titleMoveStarting(int modifiers)
    // edges that resize the window
    property bool resizable: false
    readonly property Item body: bodyItem
    // a window's own controls in the title bar, left of the close
    readonly property Item titleTools: titleToolsItem
    readonly property Item titleBarItem: titleBar
    // the frame and title bar around `body`, for a window that sizes to its content
    readonly property real chromeHeight: titleBar.y + titleBar.height + titleGap + (shaped ? 0 : frB)
    // the close in the title bar and Escape; hides unless the window says otherwise
    signal closeRequested()
    // false: the window decides what closing means (one that stays mapped)
    property bool hideOnClose: true
    onCloseRequested: if (hideOnClose) visible = false
    Component.onCompleted: {
        if (typeof WindowCtl !== "undefined") WindowCtl.keepBufferInStep(win)
        if (themeScope.length) contentItem.objectName = "scope:" + themeScope
    }

    visible: false
    color: "transparent"
    flags: Qt.Window | Qt.FramelessWindowHint
    PickHost { }   // the appearance editor picks in this window

    function openWindow() {
        applyGlass()
        visible = true
        requestActivate()
    }

    // A rounded corner is at most half its rectangle's height, so the title bar
    // draws less than the window radius when it is short; the ground and the
    // border above it follow what it draws, or the bar pokes past their curve
    readonly property real topCornerRadius: framed && !Theme.borderTitle ? Theme.windowRadius
        : Math.min(Theme.windowRadius, Theme.titleBarH / 2)
    // What the window's shape cuts from each edge (WindowShapeItem.intrusion):
    // the title bar's ends, and the body under it
    property real shapeCutTitleL: 0
    readonly property real cutTitleL: shaped ? Math.max(frL, shapeCutTitleL) : frL
    property real shapeCutTitleR: 0
    readonly property real cutTitleR: shaped ? Math.max(frR, shapeCutTitleR) : frR
    property real shapeCutBodyL: 0
    readonly property real cutBodyL: shaped ? Math.max(frL, shapeCutBodyL) : frL
    property real shapeCutBodyR: 0
    readonly property real cutBodyR: shaped ? Math.max(frR, shapeCutBodyR) : frR
    readonly property bool shaped: shapeLoader.item && shapeLoader.item.active && shapeLoader.item.hasShape
    // the shape's own cuts; the frame joins by binding, as a handler writing a cut is a binding loop
    function readCuts() {
        if (!shaped) return
        const sh = shapeLoader.item
        const titleH = Theme.titleBarH
        shapeCutTitleL = sh.intrusion("left", 0, titleH)
        shapeCutTitleR = sh.intrusion("right", 0, titleH)
        // above the bottom corners: a rounded corner is the shape's to clip, not a side to clear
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
    // a frame with no title in it draws all its bands at the top, deeper than a thin top side
    // (10 px of bands over a 4 px top, say): what it frames starts below them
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

    // This window's ground, as Main's: what its adaptive readers sample, a layer
    // only while one is on screen. Its own surfaces read nothing: a source that
    // contains its reader is a loop.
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
        Surface {   // the page below the title bar, as the main window's below its header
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
    Loader {   // the window's shape (WindowMask)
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
    WindowBorder {   // the window frame and border; with the title in it, round the title too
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

    Surface {   // title bar
        id: titleBar
        readonly property string themeScope: win.themeScope.length ? win.themeScope + ".titleBar" : ""
        x: Theme.borderTitle ? 0 : win.frL
        y: Theme.borderTitle ? 0 : win.frTop
        width: parent.width - (Theme.borderTitle ? 0 : win.frL + win.frR)
        readonly property string themeLabel: "Title bar"
        visible: win.titled
        height: win.titled ? Theme.titleBarH : 0
        role: "title"
        topLeftRadius: Math.min(win.titleCap, height / 2)
        topRightRadius: Math.min(win.titleCap, height / 2)
        MouseArea { anchors.fill: parent; onPressed: (m) => { win.titleMoveStarting(m.modifiers); win.startSystemMove() } }
        InkText {
            anchors.verticalCenter: parent.verticalCenter
            anchors.verticalCenterOffset: (Theme.inset("title", "top") - Theme.inset("title", "bottom")) / 2
            anchors.left: parent.left
            anchors.leftMargin: Theme.inset("title", "left") + win.cutTitleL - (Theme.borderTitle ? 0 : win.frL)
            readonly property string themeScope: win.themeScope.length ? win.themeScope + ".heading" : ""
            readonly property string themeLabel: "Window heading"
            text: win.heading
            ink: "textOnTitle"
            font { pixelSize: Theme.fs(Theme.titleFontSize); family: Theme.fontFamily; weight: Theme.titleWeight }
        }
        Item {
            id: titleToolsItem
            anchors.right: closeItem.left; anchors.rightMargin: Theme.gap(6)
            anchors.top: parent.top; anchors.bottom: parent.bottom
            anchors.topMargin: Theme.inset("title", "top"); anchors.bottomMargin: Theme.inset("title", "bottom")
            width: childrenRect.width
        }
        Item {
            id: closeItem
            readonly property string themeScope: win.themeScope.length ? win.themeScope + ".close" : ""
            readonly property string themeLabel: "Close"
            anchors.right: parent.right
            anchors.rightMargin: Theme.inset("title", "right") + win.cutTitleR - (Theme.borderTitle ? 0 : win.frR)
            // on whole pixels, as the main window's buttons are
            y: Math.round((parent.height - height + Theme.inset("title", "top") - Theme.inset("title", "bottom")) / 2)
            width: Theme.titleButtons === "button" ? Theme.titleBtn : Theme.ctl(26)
            height: Theme.titleButtons === "button" && Number(Theme.ts.titleButtonSize) > 0 ? Theme.titleBtn : Theme.ctl(20)
            IconButton {   // the same close as the main window's: its inks, its frame, its press
                anchors.centerIn: parent; name: "close"; size: Theme.glyph(13)
                ink: closeMa.containsMouse ? "closeHover" : "close"
                face: "close"; framed: Theme.titleButtons === "button"
                hovered: closeMa.containsMouse; pressed: closeMa.pressed
                frameWidth: Theme.titleBtn; frameHeight: Theme.titleBtnH }
            MouseArea { id: closeMa; anchors.fill: parent; hoverEnabled: true
                        onClicked: win.closeRequested() }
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

    Repeater {   // the resize edges and corners
        model: win.resizable ? [Qt.LeftEdge, Qt.RightEdge, Qt.TopEdge, Qt.BottomEdge,
                                Qt.LeftEdge | Qt.TopEdge, Qt.RightEdge | Qt.TopEdge,
                                Qt.LeftEdge | Qt.BottomEdge, Qt.RightEdge | Qt.BottomEdge] : []
        MouseArea {
            required property int modelData
            readonly property bool l: (modelData & Qt.LeftEdge) !== 0
            readonly property bool r: (modelData & Qt.RightEdge) !== 0
            readonly property bool t: (modelData & Qt.TopEdge) !== 0
            readonly property bool b: (modelData & Qt.BottomEdge) !== 0
            readonly property real grip: Math.max(6, win.frL)
            readonly property real corner: 14
            x: l ? 0 : r ? win.width - width : corner
            y: t ? 0 : b ? win.height - height : corner
            width: (l || r) ? ((t || b) ? corner : grip) : win.width - 2 * corner
            height: (t || b) ? ((l || r) ? corner : grip) : win.height - 2 * corner
            z: (l || r) && (t || b) ? 2001 : 2000
            cursorShape: (l && t) || (r && b) ? Qt.SizeFDiagCursor
                       : (r && t) || (l && b) ? Qt.SizeBDiagCursor
                       : (l || r) ? Qt.SizeHorCursor : Qt.SizeVerCursor
            onPressed: { win.resizeStarting(); win.startSystemResize(modelData) }
        }
    }

    // false where the window answers Esc itself
    property bool escCloses: true
    // only while this window has the keys: Qt counts every window of a transient family active
    Shortcut { sequence: "Escape"; enabled: win.escCloses && win.contentItem.focus; onActivated: win.closeRequested() }
}
