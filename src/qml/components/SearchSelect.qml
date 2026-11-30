import QtQuick
import QtQuick.Window
import ".."
import "appearance"
import "locales.js" as Locales
import "screenfit.js" as ScreenFit

// SSelect with a filter box, for lists too long to scan (locales). Closed it looks
// like SSelect; open, typing filters, Enter takes the highlighted row, Up/Down
// move, Escape cancels.
// The popup reparents to the window's contentItem and positions from mapToItem,
// since settings rows sit in a clipping Flickable. DropMenu cannot host it: it
// takes a flat action list with no filter field or keyboard focus.
Rectangle {
    id: root

    property var options: []          // [{ value, label, sub }]
    // Draw each row in the family it names. For picking a typeface, the list
    // IS the preview — a column of identical labels tells you nothing about
    // what you are choosing.
    property bool previewFont: false
    property int rowHeight: previewFont ? Theme.sp(30) : Theme.menuRow(24)
    property string value
    property string placeholder: ""
    property bool allowCustom: false
    property int popupHeight: 220
    signal picked(string v)
    // the row under the pointer or the arrows while open, "" once it closes
    signal highlighted(string v)
    readonly property bool open: popup.visible

    function labelFor(v) {
        for (const o of options) if (o.value === v) return o.label
        return v.length ? v : placeholder
    }

    anchors.right: parent.right
    anchors.verticalCenter: parent.verticalCenter
    width: Theme.sp(150); height: head.implicitHeight
    color: "transparent"   // the head draws the face

    // for options that are expensive to gather and pointless to gather early
    signal opening()

    SelectHead {
        id: head
        anchors.fill: parent
        label: root.labelFor(root.value)
        ink: root.value.length || root.placeholder.length ? "text" : "textFaint"
        open: popup.visible
        // A click on the control while the popup is open deactivates the
        // popup, which closes it, and then lands here: without this it
        // opens again, and the control cannot be closed by the thing that
        // opened it.
        onClicked: {
            if (Date.now() - popup.closedAt < 300) return
            root.opening(); popup.open()
        }
    }

    // ---- popup ----
    // A real popup window, like DropMenu and PlaylistFlyout: menu glass is per
    // surface, and the compositor keeps it on screen rather than clamping it to the
    // app window. Focus-taking, for the field.
    Window {
        id: popup
        PickHost { }
        flags: Qt.Popup | Qt.FramelessWindowHint
        color: "transparent"
        visible: false
        width: Math.max(root.width, 220, fitW) + 2 * room
        // the window past the faces on every side, for menu::shadow
        readonly property int room: Theme.popupRoom("menu", filterBox)
        property bool roomSet: false
        // the widest row as the rows lay it out: label, its code, both margins
        property real fitW: 0
        TextMetrics { id: rowTm; font.pixelSize: Theme.fs(root.previewFont ? 13 : 11); font.family: Theme.fontFamily }
        TextMetrics { id: subTm; font.pixelSize: Theme.fs(10); font.family: "monospace" }
        function fit() {
            let w = 0
            for (const o of root.options) {
                rowTm.text = String(o.label); subTm.text = String(o.sub || "")
                w = Math.max(w, 8 + Math.ceil(rowTm.advanceWidth) + 6 + Math.ceil(subTm.advanceWidth) + 8 + Theme.scrollGutter + 2)
            }
            const screenW = Screen.desktopAvailableWidth > 0 ? Screen.desktopAvailableWidth - 16 : 4000
            fitW = Math.min(screenW, w)
        }
        height: filterBox.height + 4 + list.height + 2 * room

        property var model: []
        // X11 shortcuts would take Backspace from the field otherwise
        Binding { target: typeof CommandMap !== "undefined" ? CommandMap : null; property: "popupTyping"; value: filterField.activeFocus; when: popup.visible }

        function applyGlass() {
            if (!popup.visible) return
            WindowCtl.setBlurRadius((Theme.radii.menu < 0 ? (popup.height - 2 * room) / 2 : Theme.radii.menu))
            // one send: input, blur and contrast on the face while there is room for a shadow
            if (room > 0 || roomSet) {
                WindowCtl.setShadowRoom(popup, room, Theme.menuBlur, Theme.glassContrast, Theme.glassSaturation)
                roomSet = room > 0
                return
            }
            WindowCtl.setBlurBehind(popup, Theme.menuBlur)
            WindowCtl.setBackgroundContrast(popup, Theme.menuBlur, Theme.glassContrast, Theme.glassSaturation)
        }
        onVisibleChanged: applyGlass()
        onWidthChanged: applyGlass()
        onHeightChanged: applyGlass()

        property double openedAt: 0

        function open() {
            openedAt = Date.now()
            model = root.options
            if (!root.previewFont) fit()
            filterField.text = ""
            list.currentIndex = Math.max(0, model.findIndex(o => o.value === root.value))
            // right-aligned under the control. Window coords -> global: on
            // Wayland the host reports 0,0 and this is a no-op; on X11 it adds
            // the real position. The compositor does the rest of the fitting,
            // so a list for a low row is not clamped to the app window.
            const host = root.Window.window
            const below = root.mapToItem(null, root.width, root.height + 4)
            popup.transientParent = host
            const m = popup.room, fw = popup.width - 2 * m, fh = popup.height - 2 * m
            const p = ScreenFit.fit(typeof WindowCtl !== "undefined" ? WindowCtl : null, host,
                                    host.x + below.x - fw, host.y + below.y, fw, fh,
                                    undefined, host.y + below.y - root.height - 8)
            popup.x = p.x - m
            popup.y = p.y - m
            visible = true
            filterField.forceActiveFocus()
            list.positionViewAtIndex(list.currentIndex, ListView.Center)
        }
        property double closedAt: 0
        function close() { if (visible) { closedAt = Date.now(); root.highlighted("") } visible = false }
        function commit(i) {
            if (i < 0 || i >= model.length) return
            root.picked(model[i].value)
            close()
        }

        InputField {
            id: filterBox
            searchBox: true
            textInput: filterField
            restRole: "menu"; focusRole: "menu"; restEdge: "accent"; focusEdge: "accent"
            readonly property string shadow: popup.room > 0 ? "menu" : ""
            // over the list below it, and the list's shadow
            z: 1
            x: popup.room; y: popup.room
            width: parent.width - 2 * popup.room; height: Theme.sp(26)
            radius: (Theme.radii.input < 0 ? height / 2 : Theme.radii.input)
            TextInput {
                id: filterField
                anchors.fill: parent
                anchors.leftMargin: Theme.inset("input", "left")
                anchors.rightMargin: Theme.inset("input", "right")
                verticalAlignment: TextInput.AlignVCenter
                color: Theme.text
                clip: true
                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                onTextChanged: function() {
                    const out = Locales.filter(root.options, filterField.text)
                    const raw = filterField.text.trim()
                    if (root.allowCustom && raw.length > 0 && !out.some(o => String(o.value).toLowerCase() === raw.toLowerCase()))
                        out.push({ value: raw, label: raw, sub: "custom" })
                    popup.model = out
                    list.currentIndex = popup.model.length ? 0 : -1
                }
                Keys.onEscapePressed: popup.close()
                Keys.onReturnPressed: popup.commit(list.currentIndex)
                Keys.onEnterPressed: popup.commit(list.currentIndex)
                Keys.onDownPressed: if (list.currentIndex < popup.model.length - 1) list.currentIndex++
                Keys.onUpPressed: if (list.currentIndex > 0) list.currentIndex--
            }
            InkText {
                anchors { left: parent.left; leftMargin: Theme.inset("input", "left")
                          verticalCenter: parent.verticalCenter }
                visible: filterField.text.length === 0
                text: "Search"
                ink: "textFaint"
                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
            }
        }

        Surface {
            readonly property string shadow: popup.room > 0 ? "menu" : ""
            anchors { top: filterBox.bottom; topMargin: 4 }
            x: popup.room
            width: parent.width - 2 * popup.room
            height: list.height
            radius: (Theme.radii.menu < 0 ? height / 2 : Theme.radii.menu)
            role: "menu"
            borderWidth: 1
            borderRole: "border"

            ListView {
                id: list
                width: parent.width
                height: Math.min(root.popupHeight,
                                 Math.max(root.rowHeight, popup.model.length * root.rowHeight))
                clip: true
                model: popup.model
                WheelScroll { parent: list; target: list }
                currentIndex: 0
                boundsBehavior: Flickable.StopAtBounds
                onCurrentIndexChanged: if (popup.visible && currentIndex >= 0 && currentIndex < popup.model.length)
                                           root.highlighted(String(popup.model[currentIndex].value))

                delegate: Surface {
                    width: list.width; height: root.rowHeight
                    role: index === list.currentIndex ? "selected" : ""
                    // headerGrid: the rows ruled apart at the grid's weight
                    Rule { role: "menuRule"; visible: Theme.headerGrid && index < list.count - 1; z: 1
                                anchors.bottom: parent.bottom; width: parent.width; height: Theme.gridRule }
                    InkText {
                        anchors { left: parent.left; leftMargin: 8; right: code.left; rightMargin: 6
                                  verticalCenter: parent.verticalCenter }
                        text: modelData.label
                        ink: Theme.selInk("text", index === list.currentIndex)
                        elide: Text.ElideRight
                        font { pixelSize: Theme.fs(root.previewFont ? 13 : 11)
                               family: root.previewFont && modelData.value
                                       ? modelData.value : Theme.fontFamily }
                    }
                    InkText {
                        id: code
                        anchors { right: parent.right; rightMargin: 8; verticalCenter: parent.verticalCenter }
                        text: modelData.sub || ""
                        ink: index === list.currentIndex && Theme.selectionInked ? "textDimOnSelected" : "textFaint"
                        font { pixelSize: Theme.fs(10); family: "monospace" }
                    }
                    MouseArea {
                        anchors.fill: parent; hoverEnabled: true
                        onEntered: list.currentIndex = index
                        onClicked: popup.commit(index)
                    }
                }
                EmptyNote {
                    visible: popup.model.length === 0
                    text: "No matches"
                    size: 11
                    gutter: 0
                }
            }
        }
    }

    // Two close signals, because this popup takes focus: clicking another app
    // deactivates it (the first); clicking the host moves focus without the
    // compositor telling a Qt.Popup that already has the keyboard, so the host going
    // active while the list is up is the outside click (the second).
    Connections {
        target: popup
        function onActiveChanged() { if (!popup.active) popup.close() }
    }
    PopupScrim { host: root.Window.window; active: popup.visible; onDismissed: popup.close() }

    Connections {
        target: root.Window.window
        enabled: popup.visible
        function onActiveChanged() {
            // not the press that opened it: on some compositors the host is
            // still coming back active as the popup maps
            if (root.Window.window.active && Date.now() - popup.openedAt > 250)
                popup.close()
        }
    }
}
