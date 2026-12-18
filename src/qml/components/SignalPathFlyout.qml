import QtQuick
import ".."
import "appearance"
import "screenfit.js" as ScreenFit

Window {
    id: pop
    PickHost { }
    objectName: "signalPathFlyout"
    flags: Qt.Popup | Qt.FramelessWindowHint
    color: "transparent"
    visible: false
    width: 1
    height: 1
    readonly property int room: Theme.popupRoom("menu", box)
    property bool roomSet: false
    Binding { target: pop.contentItem; property: "objectName"; value: "scope:flyout" }

    property var source: null
    property var reader: null
    property var rows: []
    property var at: null

    function entry(t, current, win) {
        if (!t || !current || current.id !== t.id || !source || source.hasSignalPath !== true) return null
        return { label: "Signal path", sub: true, act: (gx, gy) => pop.openAt(win, gx, gy) }
    }
    function openFor(key) {
        if (!key || !key.Window.window) return
        if (visible) { close(); return }
        if (dismissed && Date.now() - dismissedAt < 1000) { dismissed = false; return }
        dismissed = false
        openedFor = key
        const g = key.mapToGlobal(0, 0)
        show(key.Window.window, { x: Math.round(g.x), y: Math.round(g.y) - Theme.gap(6), up: true })
    }
    function openAt(parentWindow, gx, gy) { openedFor = null; show(parentWindow, { x: gx, y: gy, up: false }) }
    function show(parentWindow, spot) {
        if (!source || source.hasSignalPath !== true) return
        transientParent = parentWindow
        at = spot
        rows = source.signalPath
        sync()
        visible = true
        if (reader && typeof reader.readSignalPath === "function") reader.readSignalPath()
        keys.forceActiveFocus()
    }
    function close() { visible = false }
    property bool dismissed: false
    property double dismissedAt: 0
    property Item openedFor: null

    Connections {
        target: pop.visible ? pop.source : null
        function onSignalPathChanged() {
            const rs = pop.source.signalPath
            if (!rs || !rs.length) return
            pop.rows = rs
            pop.sync()
        }
    }
    readonly property bool playing: !!source && source.hasTrack === true
    onPlayingChanged: if (!playing) close()
    function sync() {
        const rs = rows || []
        for (let i = 0; i < rs.length; i++) {
            const r = { label: String(rs[i].label || ""), value: String(rs[i].value || "") }
            if (i >= lines.count) lines.append(r)
            else if (lines.get(i).label !== r.label || lines.get(i).value !== r.value) lines.set(i, r)
        }
        if (lines.count > rs.length) lines.remove(rs.length, lines.count - rs.length)
        place()
    }
    ListModel { id: lines }

    readonly property real rowH: Theme.sp(24)
    readonly property real pad: Theme.gap(10)
    property real labelW: 0
    function widthOf(row, key) { return row ? Number(row[key]) || 0 : 0 }
    function fitWidth() {
        let lw = 0, vw = 0
        for (let i = 0; i < rowsRep.count; i++) {
            lw = Math.max(lw, widthOf(rowsRep.itemAt(i), "labelWidth"))
            vw = Math.max(vw, widthOf(rowsRep.itemAt(i), "valueWidth"))
        }
        labelW = Math.ceil(lw)
        const tp = transientParent as Window
        const on = tp && tp.screen ? tp.screen : pop.screen
        const sw = on && on.width > 0 ? on.width : 1e6
        const most = sw - 2 * Theme.gap(8) - 2 * room
        return Math.ceil(Math.min(most, 2 * pad + (box.grid ? 0 : 8) + labelW + Theme.gap(16) + vw + 1))
    }
    function faceHeight() {
        const n = lines.count
        return n * rowH + (box.grid ? (n - 1) * Theme.gridRule : 8)
    }
    function place() {
        if (!at) return
        const w = fitWidth(), h = faceHeight()
        const p = ScreenFit.fit(typeof WindowCtl !== "undefined" ? WindowCtl : null, transientParent,
                                at.x, at.up ? at.y - h : at.y, w, h)
        setGeometry(p.x - room, p.y - room, w + 2 * room, h + 2 * room)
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
        function onWindowPressed(window, at) {
            if (window === pop) return
            const k = pop.openedFor
            pop.dismissed = !!k && !!at && k.Window.window === window && k.contains(k.mapFromGlobal(at.x, at.y))
            pop.dismissedAt = Date.now()
            pop.close()
        }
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

        Item {
            id: keys
            objectName: "pathKeys"
            focus: true
            Keys.onEscapePressed: pop.close()
        }
        readonly property string step: grid && Theme.typeOn ? "label@12" : ""

        Column {
            id: col
            x: box.grid ? 0 : 4; y: box.grid ? 0 : 4
            width: parent.width - (box.grid ? 0 : 8)
            Repeater {
                id: rowsRep
                model: lines
                Item {
                    id: row
                    objectName: "pathRow"
                    readonly property real labelWidth: lab.implicitWidth
                    readonly property real valueWidth: val.implicitWidth
                    onLabelWidthChanged: if (pop.visible) Qt.callLater(pop.place)
                    onValueWidthChanged: if (pop.visible) Qt.callLater(pop.place)
                    required property string label
                    required property string value
                    required property int index
                    width: col.width; height: pop.rowH + (box.grid && index < lines.count - 1 ? Theme.gridRule : 0)
                    Rule { role: "menuRule"; visible: box.grid && row.index < lines.count - 1
                           anchors.bottom: parent.bottom; width: parent.width; height: Theme.gridRule }
                    InkText {
                        id: lab
                        objectName: "pathLabel"
                        x: pop.pad; width: pop.labelW
                        height: pop.rowH
                        verticalAlignment: Text.AlignVCenter
                        text: row.label
                        ink: "textSoft"
                        step: box.step
                        font { pixelSize: Theme.fs(12, box.grid ? "label" : ""); family: Theme.fontFamily
                               weight: box.grid ? Theme.fw(Font.Normal, "label@12") : Font.Normal }
                    }
                    InkText {
                        id: val
                        objectName: "pathValue"
                        x: pop.pad + pop.labelW + Theme.gap(16)
                        width: Math.max(0, row.width - x - pop.pad)
                        height: pop.rowH
                        verticalAlignment: Text.AlignVCenter
                        text: row.value
                        elide: Text.ElideRight
                        ink: "text"
                        step: box.step
                        font { pixelSize: Theme.fs(12, box.grid ? "label" : ""); family: Theme.fontFamily; features: Theme.figures
                               weight: box.grid ? Theme.fw(Font.Normal, "label@12") : Font.Normal }
                    }
                }
            }
        }
    }
}
