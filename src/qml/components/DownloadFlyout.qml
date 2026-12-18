import QtQuick
import ".."
import "appearance"
import "screenfit.js" as ScreenFit
import "sourcemenu.js" as SourceMenu
import "errortext.js" as ErrorText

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

    property var track: null
    property var rpc: null
    property var library: null
    property var rows: SourceMenu.downloadRows(null)
    property bool loaded: false
    property string error: ""
    property int expected: 2
    property int current: -1
    property int asked: 0
    property int opened: 0
    property bool asking: false
    readonly property bool seeking: loaded && asking && visible
    property var at: null

    readonly property string status: error.length ? error : loaded ? "" : "loading…"
    readonly property real rowH: Theme.sp(32)

    function adv(fm, text) { return fm.font && text ? fm.advanceWidth(text) + 1 : 0 }
    FontMetrics {
        id: fName
        readonly property bool stepped: box.grid && Theme.typeOn
        font { pixelSize: Theme.fs(12, box.grid ? "label" : ""); family: Theme.fontFamily
               weight: box.grid ? Theme.fw(Font.Normal, "label@12") : Font.Normal
               capitalization: stepped ? Theme.step("label@12").caps : Theme.labelCaps
               letterSpacing: stepped ? Theme.stepTracking("label@12", Theme.fs(12, "label")) : 0 }
    }
    FontMetrics { id: f11; font { pixelSize: Theme.fs(11); family: Theme.fontFamily; capitalization: Theme.labelCaps } }
    FontMetrics { id: fTitle; font { pixelSize: Theme.fs(11); family: Theme.fontFamily; capitalization: Theme.contentCaps } }
    FontMetrics { id: f12; font { pixelSize: Theme.fs(12); family: Theme.fontFamily; capitalization: Theme.labelCaps } }
    function qualityText(r) { return r.quality ? (r.title ? " · " : "") + r.quality : "" }
    readonly property real labelW: {
        let w = 0
        for (const r of rows) w = Math.max(w, adv(fName, r.label))
        return Math.ceil(w)
    }
    function fitWidth() {
        let v = 0
        for (const r of rows) v = Math.max(v, adv(fTitle, r.title) + adv(f11, qualityText(r)))
        const w = Math.max(labelW + Theme.gap(10) + v, adv(f12, status)) + 2 * Theme.gap(10) + 8
        return Math.ceil(Math.min(Theme.sp(420), Math.max(Theme.sp(200), w)))
    }
    function faceHeight() {
        const n = loaded ? rows.length + (seeking ? 1 : 0) + (status.length ? 1 : 0) : Math.max(1, expected)
        return n * rowH + (box.grid ? (n - 1) * Theme.gridRule : 8)
    }

    function openAt(parentWindow, gx, gy, t, count) {
        track = t
        rows = SourceMenu.downloadRows(null)
        loaded = false
        error = ""
        expected = Math.max(1, count || 1)
        current = -1
        opened++
        asking = false
        transientParent = parentWindow
        at = { x: gx, y: gy }
        place()
        visible = true
        keys.forceActiveFocus()
        read({ ask: true })
    }
    function place() {
        width = fitWidth() + 2 * room
        const p = ScreenFit.fit(typeof WindowCtl !== "undefined" ? WindowCtl : null, transientParent,
                                at.x, at.y, width - 2 * room, faceHeight())
        x = p.x - room
        y = p.y - room
    }
    function read(o) {
        const n = ++asked, g = opened
        if (!rpc || !track) return
        rpc("song/copies", Object.assign({ track: track }, o || {}), (r) => {
            if (o && o.wait && g === opened) {
                asking = false
                if (n !== asked || !(r && r.ok)) { read(); return }
            }
            if (n !== asked) return
            const res = r && r.ok && r.result && r.result.copies ? r.result : null
            if (o && o.ask && res && res.asking === true) {
                asking = true
                read({ wait: true })
            }
            error = res ? "" : ErrorText.copies(r && r.error).text
            if (res) rows = loaded ? stable(rows, SourceMenu.downloadRows(res)) : SourceMenu.downloadRows(res)
            loaded = true
            if (current >= rows.length) current = rows.length - 1
            if (visible) place()
        })
    }
    function stable(was, fresh) {
        const by = {}
        for (const r of fresh) by[r.copy] = r
        const out = was.filter((r) => by[r.copy] !== undefined).map((r) => by[r.copy])
        for (const r of fresh) if (!was.some((o) => o.copy === r.copy)) out.push(r)
        return out
    }
    function close() { visible = false }
    function pick(i) {
        const r = rows[i], t = track
        close()
        if (r && t && library) library.download(t.id, r.copy)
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
    onVisibleChanged: { if (!visible) { asked++; opened++ } applyGlass() }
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
        implicitHeight: pop.faceHeight()

        Item {
            id: keys
            focus: true
            Keys.onEscapePressed: pop.close()
            Keys.onUpPressed: if (pop.rows.length) pop.current = pop.current <= 0 ? pop.rows.length - 1 : pop.current - 1
            Keys.onDownPressed: if (pop.rows.length) pop.current = (pop.current + 1) % pop.rows.length
            Keys.onReturnPressed: if (pop.current >= 0) pop.pick(pop.current)
            Keys.onEnterPressed: if (pop.current >= 0) pop.pick(pop.current)
        }

        Column {
            id: col
            x: box.grid ? 0 : 4; y: box.grid ? 0 : 4
            width: parent.width - (box.grid ? 0 : 8)
            Repeater {
                model: pop.rows
                Surface {
                    id: row
                    objectName: "downloadRow"
                    required property var modelData
                    required property int index
                    readonly property bool lit: rowMa.containsMouse || pop.current === index
                    readonly property bool ruled: box.grid && index > 0
                    width: col.width; height: pop.rowH + (ruled ? Theme.gridRule : 0)
                    Rule { role: "menuRule"; visible: row.ruled; z: 1
                           anchors.top: parent.top; width: parent.width; height: Theme.gridRule }
                    radius: (Theme.radii.menuItem < 0 ? height / 2 : Theme.radii.menuItem)
                    role: lit ? "hover" : ""
                    borderWidth: Theme.stateEdges ? 1 : 0
                    borderRole: Theme.stateEdges ? Theme.stateEdgeOf(role, row) : ""
                    borderKept: Theme.stateEdgeFill && Theme.stateFillOf(row).length > 0
                    MouseArea { id: rowMa; anchors.fill: parent; hoverEnabled: true
                                onClicked: pop.pick(row.index) }
                    InkText {
                        objectName: "downloadLabel"
                        anchors { left: parent.left; leftMargin: Theme.gap(10); verticalCenter: parent.verticalCenter
                                  verticalCenterOffset: row.ruled ? Theme.gridRule / 2 : 0 }
                        width: pop.labelW
                        text: row.modelData.label
                        elide: Text.ElideRight
                        ink: row.lit ? "textOnHover" : "text"
                        step: box.grid && Theme.typeOn ? "label@12" : ""
                        font { pixelSize: Theme.fs(12, box.grid ? "label" : ""); family: Theme.fontFamily
                               weight: box.grid ? Theme.fw(Font.Normal, "label@12") : Font.Normal }
                    }
                    readonly property real valueRoom: width - 3 * Theme.gap(10) - pop.labelW
                    InkText {
                        id: quality
                        objectName: "downloadQuality"
                        anchors { right: parent.right; rightMargin: Theme.gap(10); verticalCenter: parent.verticalCenter
                                  verticalCenterOffset: row.ruled ? Theme.gridRule / 2 : 0 }
                        width: pop.adv(f11, text)
                        text: pop.qualityText(row.modelData)
                        ink: box.grid && row.lit ? "textOnHover" : "textFaint"
                        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                    }
                    InkText {
                        id: title
                        objectName: "downloadTitle"
                        anchors { right: quality.left; verticalCenter: quality.verticalCenter }
                        width: Math.max(0, Math.min(pop.adv(fTitle, text), row.valueRoom - quality.width))
                        text: row.modelData.title || ""
                        elide: Text.ElideRight
                        ink: box.grid && row.lit ? "textOnHover" : "textFaint"
                        font { pixelSize: Theme.fs(11); family: Theme.fontFamily; capitalization: Theme.contentCaps }
                    }
                }
            }
            Item {
                id: seekRow
                objectName: "downloadSeeking"
                visible: pop.seeking
                width: col.width; height: pop.rowH + (box.grid ? Theme.gridRule : 0)
                readonly property real qualityW: pop.adv(f11, pop.qualityText(pop.rows[pop.rows.length - 1] || {}))
                Rule { role: "menuRule"; visible: box.grid; anchors.top: parent.top; width: parent.width; height: Theme.gridRule }
                component Piece: Skeleton {
                    skeletonRole: "menuSkeleton"
                    y: (seekRow.height - height) / 2 + (box.grid ? Theme.gridRule / 2 : 0)
                    radius: Theme.radii.small
                }
                Piece { objectName: "downloadSeekLabel"; x: Theme.gap(10); width: pop.labelW; height: Theme.fs(12) }
                Piece { objectName: "downloadSeekQuality"; x: seekRow.width - Theme.gap(10) - width
                        width: Math.max(seekRow.qualityW, Theme.sp(60)); height: Theme.fs(11) }
            }
            Item {
                id: waitRow
                readonly property string themeScope: "flyout.copyWait"
                readonly property string themeLabel: "Copies status"
                visible: pop.status.length > 0
                width: col.width; height: pop.rowH + (box.grid ? Theme.gridRule : 0)
                Rule { role: "menuRule"; visible: box.grid; anchors.top: parent.top; width: parent.width; height: Theme.gridRule }
                InkText {
                    objectName: "downloadStatus"
                    x: Theme.gap(10)
                    width: parent.width - 2 * x
                    anchors.bottom: parent.bottom
                    height: pop.rowH
                    verticalAlignment: Text.AlignVCenter
                    elide: Text.ElideRight
                    text: pop.status
                    ink: Theme.emptyInk.length ? Theme.emptyInk : "textFaint"
                    font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                }
            }
        }
    }
}
