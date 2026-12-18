import QtQuick
import ".."
import "appearance"
import "screenfit.js" as ScreenFit
import "sourcemenu.js" as SourceMenu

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

    property var rpc: null
    property var copy: null
    property var menu: null
    property var links: []
    property int current: -1
    property int asked: 0
    component Entry: QtObject {
        objectName: "copyLinkEntry"
        property string label: "Copy link"
        property bool sub: false
        property var act: null
    }
    readonly property Entry entry: Entry { }

    FontMetrics {
        id: fName
        readonly property bool stepped: box.grid && Theme.typeOn
        font { pixelSize: Theme.fs(12, box.grid ? "label" : ""); family: Theme.fontFamily
               weight: box.grid ? Theme.fw(Font.Normal, "label@12") : Font.Normal
               capitalization: stepped ? Theme.step("label@12").caps : Theme.labelCaps
               letterSpacing: stepped ? Theme.stepTracking("label@12", Theme.fs(12, "label")) : 0 }
    }
    function fitWidth() {
        let w = 0
        for (const l of links) w = Math.max(w, fName.advanceWidth(l.name || ""))
        return Math.ceil(Math.min(Theme.sp(420), Math.max(Theme.sp(200), w + 2 * Theme.gap(10) + 8)))
    }

    function entryFor(t) {
        const n = ++asked
        entry.sub = false
        entry.act = () => { if (copy) copy(SourceMenu.linkFor(t)) }
        if (!rpc || !t) return entry
        rpc("song/links", { track: t }, (r) => {
            if (n !== asked) return
            const rows = r && r.ok && r.result && r.result.links ? Array.from(r.result.links) : []
            if (rows.length < 2) return
            links = rows
            entry.sub = true
            entry.act = (gx, gy) => openAt(pop.menu ? pop.menu.hostWin : null, gx, gy)
        })
        return entry
    }

    function openAt(parentWindow, gx, gy) {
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
    function pick(i) {
        const l = links[i]
        close()
        if (l && copy) copy(l.url)
    }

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
    Connections {
        target: pop.menu
        function onSubClosed() { pop.close() }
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
    onVisibleChanged: { if (!visible && pop.menu) pop.menu.subGone(); applyGlass() }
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
            Keys.onUpPressed: pop.current = pop.current <= 0 ? pop.links.length - 1 : pop.current - 1
            Keys.onDownPressed: pop.current = (pop.current + 1) % pop.links.length
            Keys.onReturnPressed: if (pop.current >= 0) pop.pick(pop.current)
            Keys.onEnterPressed: if (pop.current >= 0) pop.pick(pop.current)
        }

        Column {
            id: col
            x: box.grid ? 0 : 4; y: box.grid ? 0 : 4
            width: parent.width - (box.grid ? 0 : 8)
            Repeater {
                id: rows
                model: pop.links
                Surface {
                    id: row
                    objectName: "linkRow"
                    required property var modelData
                    required property int index
                    readonly property bool lit: rowMa.containsMouse || pop.current === index
                    width: col.width; height: Theme.sp(32) + (box.grid && index < pop.links.length - 1 ? Theme.gridRule : 0)
                    Rule { role: "menuRule"; visible: box.grid && row.index < pop.links.length - 1; z: 1
                                anchors.bottom: parent.bottom; width: parent.width; height: Theme.gridRule }
                    radius: (Theme.radii.menuItem < 0 ? height / 2 : Theme.radii.menuItem)
                    role: lit ? "hover" : ""
                    borderWidth: Theme.stateEdges ? 1 : 0
                    borderRole: Theme.stateEdges ? Theme.stateEdgeOf(role, row) : ""
                    borderKept: Theme.stateEdgeFill && Theme.stateFillOf(row).length > 0
                    MouseArea { id: rowMa; anchors.fill: parent; hoverEnabled: true
                                onClicked: pop.pick(row.index) }
                    InkText {
                        objectName: "linkLabel"
                        anchors { left: parent.left; leftMargin: Theme.gap(10); right: parent.right; rightMargin: Theme.gap(10)
                                  verticalCenter: parent.verticalCenter }
                        text: row.modelData.name || ""
                        elide: Text.ElideRight
                        ink: row.lit ? "textOnHover" : "text"
                        step: box.grid && Theme.typeOn ? "label@12" : ""
                        font { pixelSize: Theme.fs(12, box.grid ? "label" : ""); family: Theme.fontFamily
                               weight: box.grid ? Theme.fw(Font.Normal, "label@12") : Font.Normal }
                    }
                }
            }
        }
    }
}
