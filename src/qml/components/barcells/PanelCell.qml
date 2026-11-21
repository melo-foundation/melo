import QtQuick
import QtQuick.Shapes
import ".."
import "../.."
import "../barplate.js" as Plate

// A panel: rows of cells inside its padding, stacked from the top, and a look
// behind them. No look builds no look item.
Item {
    id: pc
    required property var host
    readonly property var doc: host.doc
    readonly property string lookKey: Theme.lookRole(host.doc.look)
    // the ink its words take: its own `text`, else the enclosing panel's
    readonly property string textKey: { const t = Theme.lookRole(host.doc.text); return t.length > 0 ? t : host.ink }
    function px(k, d) { return doc[k] !== undefined ? Number(doc[k]) : d }
    readonly property real padTop: Theme.bar(px("padTop", px("pad", 0)))
    readonly property real padRight: Theme.bar(px("padRight", px("pad", 0)))
    readonly property real padBottom: Theme.bar(px("padBottom", px("pad", 0)))
    readonly property real padLeft: Theme.bar(px("padLeft", px("pad", 0)))
    readonly property real inset: px("inset", 0)
    readonly property real insetTop: px("insetTop", inset)
    readonly property real insetRight: px("insetRight", inset)
    readonly property real insetBottom: px("insetBottom", inset)
    readonly property real insetLeft: px("insetLeft", inset)
    readonly property string shape: ["round", "stadium", "circles"].indexOf(doc.shape) >= 0 ? doc.shape : "rect"
    readonly property real rowGap: Theme.bar(px("rowGap", 4))
    readonly property var rowDocs: doc.rows || []
    readonly property bool arranging: !!(host.bar && host.bar.customising === true)
    // no cells in any row: room to drop into while arranging, nothing after
    readonly property bool empty: rowDocs.every(r => (r.cells || []).length === 0)

    // A sum over the rows is evaluated before they exist; each bumps this once built.
    property int gen: 0
    readonly property bool holds: {
        const dep = gen
        for (let i = 0; i < rows.count; ++i) { const r = rows.itemAt(i) as BarRow; if (r && r.shownCells.length > 0) return true }
        return false
    }
    // takes room in its row: a shown cell inside, or empty with a look or while arranging
    readonly property bool occupied: holds || (empty && (arranging || lookKey !== ""))
    readonly property bool ready: {
        const dep = gen
        if (rows.count !== rowDocs.length) return false
        for (let i = 0; i < rows.count; ++i) { const r = rows.itemAt(i) as BarRow; if (!r || !r.laid) return false }
        return true
    }
    function heights() {
        const hs = []
        for (let i = 0; i < rows.count; ++i) { const r = rows.itemAt(i) as BarRow; hs.push(r && !r.onEdge ? r.usedH : 0) }
        return hs
    }
    readonly property real stack: {
        const dep = gen, shown = heights().filter(h => h > 0)
        return shown.reduce((a, h) => a + h, 0) + Math.max(0, shown.length - 1) * rowGap
    }
    // an edge row's own height is the least the panel is
    readonly property real edgeH: {
        const dep = gen
        let h = 0
        for (let i = 0; i < rows.count; ++i) { const r = rows.itemAt(i) as BarRow; if (r && r.onEdge) h = Math.max(h, r.usedH) }
        return h
    }
    readonly property real widest: {
        const dep = gen
        let w = 0
        for (let i = 0; i < rows.count; ++i) { const r = rows.itemAt(i) as BarRow; if (r) w = Math.max(w, r.pad + r.naturalW + r.padRight) }
        return w
    }
    // the stacked rows' y: from padTop, a gap between two rows that are there
    readonly property var ys: {
        const dep = gen, hs = heights()
        const out = []
        let y = padTop
        for (let i = 0; i < hs.length; ++i) { out.push(y); if (hs[i] > 0) y += hs[i] + rowGap }
        return out
    }
    implicitWidth: !occupied ? 0 : doc.w > 0 ? Theme.bar(doc.w) : empty ? Theme.bar(48) : padLeft + widest + padRight
    implicitHeight: {
        if (!occupied) return 0
        if (doc.h > 0) return Theme.bar(doc.h)
        const inner = Math.max(stack, edgeH)
        return padTop + (inner > 0 || !empty ? inner : Theme.bar(24)) + padBottom
    }

    function rowAt(i) { return rows.itemAt(i) }
    function rowCount() { return rows.count }
    function finish() { for (let i = 0; i < rows.count; ++i) { const r = rows.itemAt(i) as BarRow; if (r) r.finish() } }
    function eachCell(fn) {
        for (let i = 0; i < rows.count; ++i) { const r = rows.itemAt(i) as BarRow; if (r && r.eachCell(fn)) return true }
        return false
    }

    Loader {
        z: -1
        active: pc.lookKey !== ""
        sourceComponent: pc.shape === "circles" ? plateC : boxC
    }
    Component {
        id: boxC
        Surface {
            objectName: "panelLook"
            x: pc.insetLeft
            y: pc.insetTop
            width: pc.width - pc.insetLeft - pc.insetRight
            height: pc.height - pc.insetTop - pc.insetBottom
            role: pc.lookKey
            radius: pc.shape === "rect" ? 0
                  : pc.shape === "stadium" ? Math.min(width, height) / 2
                  : pc.doc.corners !== undefined ? Math.max(0, Number(pc.doc.corners)) : Theme.radiusMd
        }
    }
    // circles: one round each cell of its rows, `inset` negative grows them
    Component {
        id: plateC
        Shape {
            id: plate
            objectName: "panelPlate"
            width: pc.width
            height: pc.height
            preferredRendererType: Shape.CurveRenderer
            readonly property var parts: {
                const dep = pc.gen, out = []
                for (let i = 0; i < rows.count; ++i) {
                    const r = rows.itemAt(i) as BarRow; if (!r) continue
                    const lg = r.layGen
                    for (const c of r.shownCells) out.push({ x: r.x + c.x, y: r.y + c.y, w: c.width, h: c.implicitHeight })
                }
                return out
            }
            readonly property real grow: -pc.inset
            readonly property string outline: Plate.path(parts, { pad: grow, neck: pc.px("neck", 0),
                                                                 drop: pc.px("drop", 0), tail: pc.px("tail", 0) })
            readonly property real rampTop: parts.reduce((a, p) => Math.min(a, p.y), Infinity) - grow
            readonly property real rampBottom: parts.reduce((a, p) => Math.max(a, p.y + p.h), -Infinity) + grow
            readonly property var roleR: Theme.role(pc.lookKey)
            readonly property var stops: (roleR && roleR.source === "gradient" && roleR.params
                                          && roleR.params.colours) ? roleR.params.colours : []
            readonly property color flat: roleR ? Qt.rgba(roleR.colour.r, roleR.colour.g, roleR.colour.b,
                                                          roleR.colour.a * roleR.opacity)
                                                : "transparent"
            ShapePath {
                strokeWidth: 0
                strokeColor: "transparent"
                fillColor: plate.stops.length === 0 ? plate.flat : "white"
                fillGradient: plate.stops.length === 0 ? null : plateRamp
                PathSvg { path: plate.outline }
            }
            // every stop the role has, where the role puts it
            readonly property var ramp: {
                const cols = [plate.flat].concat(plate.stops)
                const prm = plate.roleR && plate.roleR.params ? plate.roleR.params : ({})
                const n = plate.stops.length
                const out = []
                let was = 0
                for (let i = 0; i < cols.length; ++i) {
                    let at = 0
                    if (i > 0) {
                        const key = Number(prm["stop" + i])
                        at = Math.max(key > 0 ? key : i / n, was)
                    }
                    was = at
                    out.push({ at: at, c: cols[i] })
                }
                return out
            }
            function rampAt(i) { return ramp[Math.min(i, ramp.length - 1)] }
            LinearGradient {
                id: plateRamp
                x1: 0; y1: isFinite(plate.rampTop) ? plate.rampTop : 0
                x2: 0; y2: isFinite(plate.rampBottom) ? plate.rampBottom : 0
                GradientStop { position: plate.rampAt(0).at; color: plate.rampAt(0).c }
                GradientStop { position: plate.rampAt(1).at; color: plate.rampAt(1).c }
                GradientStop { position: plate.rampAt(2).at; color: plate.rampAt(2).c }
                GradientStop { position: plate.rampAt(3).at; color: plate.rampAt(3).c }
                GradientStop { position: plate.rampAt(4).at; color: plate.rampAt(4).c }
                GradientStop { position: plate.rampAt(5).at; color: plate.rampAt(5).c }
                GradientStop { position: plate.rampAt(6).at; color: plate.rampAt(6).c }
            }
        }
    }

    // one entry a row, grown and shrunk at the end: a count change rebuilds no row that stays
    ListModel { id: rowsModel }
    function syncRows() {
        const n = rowDocs.length
        while (rowsModel.count > n) rowsModel.remove(rowsModel.count - 1)
        while (rowsModel.count < n) rowsModel.append({ n: rowsModel.count })
    }
    onRowDocsChanged: syncRows()
    Component.onCompleted: syncRows()

    Repeater {
        id: rows
        // the panel's rows: each an element of its own
        readonly property bool themeInstances: true
        model: rowsModel
        BarRow {
            required property int index
            doc: pc.rowDocs[index] || ({ cells: [] })   // a row on its way out
            bar: pc.host.bar
            layout: pc.host.layout
            panel: pc
            ink: pc.textKey
            // a row's own side pads stand in from the panel's, raw px as a bar row's
            x: pc.padLeft + pad
            width: pc.width - pc.padLeft - pc.padRight - pad - padRight
            // an edge row stands on the panel's bottom, as tall as its padding leaves
            y: onEdge ? pc.padTop : (pc.ys[index] || 0)
            height: onEdge ? Math.max(0, pc.height - pc.padTop - pc.padBottom) : usedH
            Component.onCompleted: pc.gen++
        }
    }
}
