import QtQuick
import ".."
import "appearance"
import "screenfit.js" as ScreenFit
import "creatormenu.js" as CreatorMenu

Window {
    id: pop
    PickHost { }
    flags: Qt.Popup | Qt.FramelessWindowHint
    color: "transparent"
    visible: false
    width: 260
    height: Math.max(1, box.implicitHeight) + 2 * room
    readonly property int room: Theme.popupRoom("menu", box)
    property bool roomSet: false
    Binding { target: pop.contentItem; property: "objectName"; value: "scope:flyout" }

    property var creators: []
    property var store: null
    property var nav: null
    property int current: -1
    property int stamp: 0
    Connections {
        target: pop.store
        ignoreUnknownSignals: true
        function onListChanged() { pop.stamp++ }
    }
    function channel(c) { return !!c && /^UC[\w-]{22}$/.test(c.id || "") }
    function subscribed(c) { return pop.stamp >= 0 && pop.channel(c) && CreatorMenu.isSubscribed(store, c) }

    TextMetrics { id: tm; font.pixelSize: Theme.fs(12); font.family: Theme.fontFamily }
    TextMetrics { id: bm; font.pixelSize: Theme.fs(11); font.family: Theme.fontFamily; text: "Subscribed" }
    function fitWidth() {
        let w = 0
        for (const c of creators) { tm.text = c.name; w = Math.max(w, tm.advanceWidth) }
        const btn = store ? bm.advanceWidth + 24 + Theme.gap(8) : 0
        return Math.ceil(Math.min(Theme.sp(420), Math.max(Theme.sp(200), w + btn + Theme.gap(10) + Theme.gap(6) + 8)))
    }

    function openAt(parentWindow, gx, gy, cs) {
        creators = cs
        current = -1
        width = fitWidth() + 2 * room
        transientParent = parentWindow
        const p = ScreenFit.fit(typeof WindowCtl !== "undefined" ? WindowCtl : null, parentWindow,
                                gx, gy, width - 2 * room, height - 2 * room)
        x = p.x - room
        y = p.y - room
        visible = true
        keys.forceActiveFocus()
    }
    function close() { visible = false }
    function go(i) {
        const c = creators[i]
        close()
        if (c && nav) nav.openCreator(c)
    }
    function toggle(i) { if (pop.channel(creators[i])) CreatorMenu.toggleSubscription(store, creators[i]) }

    property QtObject presses: typeof UiActivity !== "undefined" ? UiActivity : null
    function closeIfAway() {
        if (visible && !active && !(transientParent && transientParent.active)) visible = false
    }
    onActiveChanged: Qt.callLater(closeIfAway)
    Connections {
        target: pop.transientParent
        enabled: pop.visible
        function onActiveChanged() { Qt.callLater(pop.closeIfAway) }
        function onWidthChanged() { pop.close() }
        function onHeightChanged() { pop.close() }
        function onXChanged() { pop.close() }
        function onYChanged() { pop.close() }
    }
    Connections {
        target: pop.presses
        enabled: pop.visible
        function onWindowPressed(window) { if (window !== pop) pop.close() }
    }

    function applyGlass() {
        if (!pop.visible || typeof WindowCtl === "undefined") return
        WindowCtl.setBlurRadius((Theme.radii.popover < 0 ? box.height / 2 : Theme.radii.popover))
        if (room > 0 || roomSet) {
            WindowCtl.setShadowRoom(pop, room, Theme.menuBlur, Theme.glassContrast, Theme.glassSaturation)
            roomSet = room > 0
            return
        }
        WindowCtl.setBlurBehind(pop, Theme.menuBlur)
        WindowCtl.setBackgroundContrast(pop, Theme.menuBlur, Theme.glassContrast, Theme.glassSaturation)
    }
    onVisibleChanged: applyGlass()
    onWidthChanged: applyGlass()
    onHeightChanged: applyGlass()

    Surface {
        id: box
        anchors.fill: parent
        anchors.margins: pop.room
        readonly property string shadow: pop.room > 0 ? "menu" : ""
        radius: (Theme.radii.popover < 0 ? height / 2 : Theme.radii.popover)
        role: "menu"
        borderWidth: 1
        borderRole: "border"
        readonly property bool grid: Theme.headerGrid
        readonly property string themeScope: grid ? "menu" : ""
        implicitHeight: col.implicitHeight + (grid ? 0 : 8)

        Item {
            id: keys
            focus: true
            Keys.onEscapePressed: pop.close()
            Keys.onUpPressed: pop.current = pop.current <= 0 ? pop.creators.length - 1 : pop.current - 1
            Keys.onDownPressed: pop.current = (pop.current + 1) % pop.creators.length
            Keys.onReturnPressed: if (pop.current >= 0) pop.go(pop.current)
            Keys.onEnterPressed: if (pop.current >= 0) pop.go(pop.current)
            Keys.onSpacePressed: if (pop.current >= 0 && pop.store) pop.toggle(pop.current)
        }

        Column {
            id: col
            x: box.grid ? 0 : 4; y: box.grid ? 0 : 4
            width: parent.width - (box.grid ? 0 : 8)
            Repeater {
                id: rows
                model: pop.creators
                Surface {
                    id: row
                    objectName: "channelRow"
                    required property var modelData
                    required property int index
                    readonly property bool on: pop.subscribed(modelData)
                    readonly property bool lit: rowMa.containsMouse || subBtn.hovered || pop.current === index
                    width: col.width; height: Theme.sp(32) + (box.grid && index < pop.creators.length - 1 ? Theme.gridRule : 0)
                    Rule { role: "menuRule"; visible: box.grid && row.index < pop.creators.length - 1; z: 1
                                anchors.bottom: parent.bottom; width: parent.width; height: Theme.gridRule }
                    radius: (Theme.radii.menuItem < 0 ? height / 2 : Theme.radii.menuItem)
                    role: lit ? "hover" : ""
                    borderWidth: Theme.stateEdges ? 1 : 0
                    borderRole: Theme.stateEdges ? Theme.stateEdgeOf(role, row) : ""
                    borderKept: Theme.stateEdgeFill && Theme.stateFillOf(row).length > 0
                    MouseArea { id: rowMa; anchors.fill: parent; hoverEnabled: true
                                onClicked: pop.go(row.index) }
                    InkText {
                        anchors { left: parent.left; leftMargin: Theme.gap(10); right: subBtn.left; rightMargin: Theme.gap(8)
                                  verticalCenter: parent.verticalCenter }
                        text: row.modelData.name
                        elide: Text.ElideRight
                        ink: row.lit ? "textOnHover" : "text"
                        step: box.grid && Theme.typeOn ? "label@12" : ""
                        font { pixelSize: Theme.fs(12, box.grid ? "label" : ""); family: Theme.fontFamily
                               weight: box.grid ? Theme.fw(Font.Normal, "label@12") : Font.Normal }
                    }
                    PushButton {
                        id: subBtn
                        objectName: "channelSubscribe"
                        visible: !!pop.store && pop.channel(row.modelData)
                        anchors { right: parent.right; rightMargin: box.grid ? 0 : Theme.gap(6); verticalCenter: parent.verticalCenter }
                        height: box.grid ? row.height : Math.min(Theme.btnH, row.height - 6)
                        label: row.on ? "Subscribed" : "Subscribe"
                        pad: 24
                        accent: !row.on
                        active: row.on
                        onClicked: pop.toggle(row.index)
                    }
                }
            }
        }
    }
}
