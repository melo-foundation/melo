import QtQuick
import QtQuick.Window
import ".."
import "appearance"
import "locales.js" as Locales
import "screenfit.js" as ScreenFit

Rectangle {
    id: root

    property var options: []
    property var rows: null
    property bool previewFont: false
    property int rowHeight: previewFont ? Theme.sp(30) : Theme.menuRow(24)
    property string value
    property string placeholder: ""
    property bool allowCustom: false
    property int popupHeight: 220
    signal picked(string v)
    signal highlighted(string v)
    readonly property bool open: popup.visible

    function labelFor(v) {
        if (rows) {
            const l = (rows.revision, rows.labelOf(v))
            return l.length ? l : v.length ? v : placeholder
        }
        for (const o of options) if (o.value === v) return o.label
        return v.length ? v : placeholder
    }

    anchors.right: parent.right
    anchors.verticalCenter: parent.verticalCenter
    width: Theme.sp(150); height: head.implicitHeight
    color: "transparent"

    signal opening()

    SelectHead {
        id: head
        anchors.fill: parent
        label: root.labelFor(root.value)
        ink: root.value.length || root.placeholder.length ? "text" : "textFaint"
        open: popup.visible
        onClicked: {
            if (Date.now() - popup.closedAt < 300) return
            root.opening(); popup.open()
        }
    }

    Window {
        id: popup
        PickHost { }
        flags: Qt.Popup | Qt.FramelessWindowHint
        color: "transparent"
        visible: false
        width: Math.max(root.width, 220, fitW) + 2 * room
        readonly property int room: Theme.popupRoom("menu", filterBox)
        property bool roomSet: false
        property real fitW: 0
        FontMetrics { id: rowFm; font.pixelSize: Theme.fs(root.previewFont ? 13 : 11); font.family: Theme.fontFamily }
        FontMetrics { id: subFm; font.pixelSize: Theme.fs(10); font.family: "monospace" }
        property var fitFor: null
        property string fitFont: ""
        property real fitInner: 0
        function fit() {
            const inner = root.rows ? root.rows.widest(rowFm.font, subFm.font) : widestOption()
            const screenW = Screen.desktopAvailableWidth > 0 ? Screen.desktopAvailableWidth - 16 : 4000
            fitW = Math.min(screenW, 8 + inner + 6 + 8 + Theme.scrollGutter + 2)
        }
        function widestOption() {
            const opts = root.options
            const font = rowFm.font.family + rowFm.font.pixelSize + subFm.font.family + subFm.font.pixelSize
            if (fitFor === opts && fitFont === font) return fitInner
            fitFor = opts; fitFont = font
            const subW = ({})
            const sub = (o) => { const t = String(o.sub || ""); return subW[t] !== undefined ? subW[t] : (subW[t] = Math.ceil(subFm.advanceWidth(t))) }
            const row = (o) => Math.ceil(rowFm.advanceWidth(String(o.label))) + sub(o)
            const cw = rowFm.averageCharacterWidth
            let top = -1, most = -1
            for (let i = 0; i < opts.length; ++i) {
                const e = String(opts[i].label).length * cw + sub(opts[i])
                if (e > most) { most = e; top = i }
            }
            let best = top >= 0 ? row(opts[top]) : 0
            for (let i = 0; i < opts.length; ++i)
                if (2 * String(opts[i].label).length * cw + sub(opts[i]) > best) best = Math.max(best, row(opts[i]))
            fitInner = best
            return best
        }
        height: filterBox.height + 4 + list.height + 2 * room

        property var model: []
        readonly property int count: root.rows ? root.rows.count : model.length
        function valueAt(i) { return root.rows ? root.rows.valueAt(i) : String(model[i].value) }
        Binding { target: typeof CommandMap !== "undefined" ? CommandMap : null; property: "popupTyping"; value: filterField.activeFocus; when: popup.visible }

        function applyGlass() {
            if (!popup.visible) return
            WindowCtl.setBlurRadius((Theme.radii.menu < 0 ? (popup.height - 2 * room) / 2 : Theme.radii.menu))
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
            if (root.rows) root.rows.filter("")
            else model = root.options
            if (!root.previewFont) fit()
            filterField.text = ""
            list.currentIndex = Math.max(0, root.rows ? root.rows.indexOf(root.value) : model.findIndex(o => o.value === root.value))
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
            if (i < 0 || i >= count) return
            root.picked(valueAt(i))
            close()
        }

        InputField {
            id: filterBox
            searchBox: true
            textInput: filterField
            restRole: "menu"; focusRole: "menu"; restEdge: "accent"; focusEdge: "accent"
            readonly property string shadow: popup.room > 0 ? "menu" : ""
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
                    if (root.rows) {
                        root.rows.filter(filterField.text)
                        list.currentIndex = popup.count ? 0 : -1
                        return
                    }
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
                Keys.onDownPressed: if (list.currentIndex < popup.count - 1) list.currentIndex++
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
                                 Math.max(root.rowHeight, popup.count * root.rowHeight))
                clip: true
                model: root.rows ? root.rows : popup.model.length
                WheelScroll { parent: list; target: list }
                currentIndex: 0
                boundsBehavior: Flickable.StopAtBounds
                onCurrentIndexChanged: if (popup.visible && currentIndex >= 0 && currentIndex < popup.count)
                                           root.highlighted(popup.valueAt(currentIndex))

                delegate: Surface {
                    readonly property var row: root.rows ? model : (popup.model[index] || ({}))
                    width: list.width; height: root.rowHeight
                    role: index === list.currentIndex ? "selected" : ""
                    Rule { role: "menuRule"; visible: Theme.headerGrid && index < list.count - 1; z: 1
                                anchors.bottom: parent.bottom; width: parent.width; height: Theme.gridRule }
                    InkText {
                        anchors { left: parent.left; leftMargin: 8; right: code.left; rightMargin: 6
                                  verticalCenter: parent.verticalCenter }
                        text: row.label
                        ink: Theme.selInk("text", index === list.currentIndex)
                        elide: Text.ElideRight
                        font { pixelSize: Theme.fs(root.previewFont ? 13 : 11)
                               family: root.previewFont && row.value
                                       ? row.value : Theme.fontFamily }
                    }
                    InkText {
                        id: code
                        anchors { right: parent.right; rightMargin: 8; verticalCenter: parent.verticalCenter }
                        text: row.sub || ""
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
                    visible: popup.count === 0
                    text: "No matches"
                    size: 11
                    gutter: 0
                }
            }
        }
    }

    Connections {
        target: popup
        function onActiveChanged() { if (!popup.active) popup.close() }
    }
    PopupScrim { host: root.Window.window; active: popup.visible; onDismissed: popup.close() }

    Connections {
        target: root.Window.window
        enabled: popup.visible
        function onActiveChanged() {
            if (root.Window.window.active && Date.now() - popup.openedAt > 250)
                popup.close()
        }
    }
}
