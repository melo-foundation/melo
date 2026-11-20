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
// group's name, not a choice).
Window {
    id: pop
    Component.onCompleted: contentItem.objectName = "scope:menu"   // Theme.scopeName
    PickHost { }   // the appearance editor picks in this window
    // held (a dev shot), a non-grabbing popup: a grabbing one needs a real input event
    flags: (held ? Qt.ToolTip : Qt.Popup) | Qt.FramelessWindowHint
    color: "transparent"
    visible: false
    // The blur region is built from the window size at apply time and the height
    // settles a frame after show, so applying once would clip or lose the glass; it
    // follows the size.
    function applyGlass() {
        if (!pop.visible) return
        WindowCtl.setBlurRadius(Theme.radiusMd)
        WindowCtl.setBlurBehind(pop, Theme.menuBlur)
        WindowCtl.setBackgroundContrast(pop, Theme.menuBlur, Theme.glassContrast, Theme.glassSaturation)
    }
    onVisibleChanged: {
        applyGlass()
        // its pictures are no longer waited on
        if (!visible && pictures && typeof PreviewBaker !== "undefined" && PreviewBaker) PreviewBaker.calm()
    }
    onWidthChanged: applyGlass()
    onHeightChanged: applyGlass()
    width: 200
    // As tall as its list, up to the screen's height, then it scrolls. A menu
    // that does not fit below its anchor is moved up onto the screen.
    readonly property real rowH: Theme.sp(28)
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
    readonly property real maxH: Math.max(rowH * 6, Screen.desktopAvailableHeight - Theme.gap(16)
                                          - Theme.inset("menu", "top") - Theme.inset("menu", "bottom"))
    function heightOf(a) {
        return (a.heading === true ? Theme.sp(24) : a.picture !== undefined ? picSize(a.picture).h + Theme.gap(8) : rowH)
               + (a.rule === true ? Theme.gap(5) : 0)
    }
    readonly property real listH: actions.reduce((h, a) => h + heightOf(a), 0)
    // From the list, not from the column. The column's rows are built when
    // the model is assigned and its height follows a frame later, and the
    // compositor places a popup once, with the size it has when it is mapped.
    height: Math.min(maxH, listH) + Theme.inset("menu", "top") + Theme.inset("menu", "bottom")

    property var actions: []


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
        for (let i = 0; i < menuColumn.children.length; ++i) {
            const row = menuColumn.children[i], label = row.label
            if (!label) continue
            // all from one layout pass, whatever width it ran at
            const tail = row.width - label.x - label.width
            const outer = pop.contentItem.width - row.width
            w = Math.max(w, Math.ceil(label.x + label.implicitWidth + tail + outer) + 1)
        }
        if (listH > maxH) w += Theme.scrollGutter
        const screenW = Screen.desktopAvailableWidth > 0 ? Screen.desktopAvailableWidth - Theme.gap(16) : 4000
        return Math.min(screenW, Math.max(owner && owner.width ? Math.ceil(owner.width) : 0, w))
    }

    // WindowCtl, for X11's work area; a test hands in its own
    property var screenCtl: typeof WindowCtl !== "undefined" ? WindowCtl : null
    // the global point asked for, kept so a refit is placed by the same rule
    property real askX: 0
    property real askY: 0
    // the compositor keeps a Wayland popup on the screen; X11 places it as asked
    function place() {
        const p = ScreenFit.fit(pop.screenCtl, transientParent, askX, askY, width, height)
        x = p.x
        y = p.y
    }

    function openAt(parentWindow, wx, wy, actionList, owner_) {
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
        let top = 0
        for (let i = 0; i < hi; ++i) top += heightOf(actionList[i])
        const viewH = Math.min(maxH, listH)
        menuFlick.contentY = hi < 0 ? 0 : Math.max(0, Math.min(listH - viewH, top - viewH / 2))
        visible = true
        keys.forceActiveFocus()
        // melo's binary defines this; a test runner does not
        if (typeof MELO_FOCUS_DEBUG !== "undefined" && MELO_FOCUS_DEBUG)
            console.warn("[focus-debug] menu parent", parentWindow.x, parentWindow.y,
                        parentWindow.width + "x" + parentWindow.height, "asked", wx, wy,
                        "popup", pop.x, pop.y, pop.width + "x" + pop.height,
                        "screen", Screen.width + "x" + Screen.height)
    }
    function close() { visible = false }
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
    function step(d) {
        const n = actions.length
        let i = hi < 0 ? (d > 0 ? -1 : n) : hi
        for (let k = 0; k < n; ++k) {
            i = (i + d + n) % n
            if (actions[i].heading !== true) { hi = i; show(i); return }
        }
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
        close()
        a.act()
    }

    // held open by the dev harness for a shot; a menu otherwise closes as it loses focus
    property bool held: false
    onActiveChanged: if (!active && visible && !held) visible = false
    // the parent's ratio, which the pictures are baked at
    property real dpr: 1

    Item {
        id: keys
        focus: true
        Keys.onUpPressed: pop.step(-1)
        Keys.onDownPressed: pop.step(1)
        Keys.onReturnPressed: pop.activate(pop.hi)
        Keys.onEnterPressed: pop.activate(pop.hi)
        Keys.onEscapePressed: pop.close()
    }

    Surface {
        anchors.fill: parent
        radius: Theme.radiusMd
        role: "menu"
        borderWidth: 1
        borderRole: "border"

        Flickable {
            id: menuFlick
            anchors.fill: parent
            anchors.leftMargin: Theme.inset("menu", "left")
            anchors.topMargin: Theme.inset("menu", "top")
            anchors.rightMargin: Theme.inset("menu", "right")
            anchors.bottomMargin: Theme.inset("menu", "bottom")
            objectName: "menuFlick"
            clip: true
            interactive: contentHeight > height
            contentHeight: menuColumn.implicitHeight
            contentWidth: width
            // the wheel goes at the speed the settings ask for, here as
            // everywhere else — a menu long enough to scroll is still a scroll
            WheelScroll { parent: menuFlick; target: menuFlick }
            boundsBehavior: Flickable.StopAtBounds
            ScrollBar.vertical: ScrollBar { policy: parent.interactive ? ScrollBar.AsNeeded : ScrollBar.AlwaysOff }
        Column {
            id: menuColumn
            width: parent.width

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
                    readonly property real ruleH: rule ? Theme.gap(5) : 0
                    readonly property Item frame: rowFrame
                    readonly property Item label: rowLabel
                    width: menuColumn.width
                    height: pop.heightOf(modelData)
                    // the hairline is outside the row's frame and hit area, centred in its gap
                    Rectangle { objectName: "menuRule"; visible: rowItem.rule; width: parent.width; height: 1
                                y: Math.floor((rowItem.ruleH - 1) / 2); color: Theme.menuRule }
                    Surface {
                        id: rowFrame
                        objectName: "menuRowFrame"
                        y: rowItem.ruleH
                        width: parent.width
                        height: parent.height - rowItem.ruleH
                        radius: Theme.radiusSm
                        role: !rowItem.heading && pop.hi === rowItem.index ? "hover" : ""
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
                            anchors.verticalCenter: parent.verticalCenter
                            anchors.left: rowChip.right
                            anchors.leftMargin: visible ? Theme.gap(6) : 0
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
                            anchors.verticalCenter: parent.verticalCenter
                            anchors.left: rowPic.right
                            anchors.leftMargin: rowChip.visible || rowPic.visible ? Theme.gap(6) : Theme.gap(10)
                            anchors.right: rowCheck.left
                            anchors.rightMargin: Theme.gap(6)
                            elide: Text.ElideRight
                            text: modelData.label
                            ink: rowItem.heading ? "textFaint" : pop.hi === rowItem.index ? "textOnHover" : "text"
                            font { pixelSize: rowItem.heading ? Theme.fs(11) : Theme.fs(12); family: Theme.fontFamily }
                        }
                        // Marks the choice in force in a single-choice menu (the account menu's
                        // identities). Drawn, not a tick character: the theme's font may not carry one.
                        Icon {
                            id: rowCheck
                            objectName: "menuCheck"
                            anchors.verticalCenter: parent.verticalCenter
                            anchors.right: parent.right
                            anchors.rightMargin: Theme.gap(8)
                            visible: modelData.check === true
                            width: visible ? Theme.ctl(10) : 0
                            size: Theme.glyph(10)
                            name: "check"
                            color: pop.hi === rowItem.index ? Theme.text : Theme.textSoft
                        }
                        MouseArea {
                            anchors.fill: parent
                            enabled: !rowItem.heading
                            hoverEnabled: true
                            onContainsMouseChanged: if (containsMouse) pop.hi = rowItem.index
                            onClicked: pop.activate(rowItem.index)
                        }
                    }
                }
            }
        }
        }
    }

    Shortcut { sequence: "Escape"; onActivated: pop.close() }
    PopupScrim { host: pop.transientParent; active: pop.visible; onDismissed: if (!pop.held) pop.close() }
}
