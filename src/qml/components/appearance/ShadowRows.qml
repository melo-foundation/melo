import QtQuick
import ".."
import "../.."

// Look › a surface's shadow at the reach: its layers, bottom first, each an
// offset, blur, spread and colour (theme-format.md ::shadow; at most 4).
Column {
    id: sr
    width: parent ? parent.width : 300
    property var menu: null
    property var hostWindow: null
    property var picker: null          // ColorPicker
    // the entry at the reach as written ({ layers }, or undefined unset), and where it goes;
    // `write(undefined)` resets the reach; tests swap both
    property var entry: undefined
    property var write: (e) => {}
    property bool edited: false

    readonly property int most: 4
    readonly property var layers: {
        const e = sr.entry
        if (e === null || e === undefined || typeof e !== "object" || !e.layers) return []
        const out = []
        for (let i = 0; i < e.layers.length && i < sr.most; ++i) out.push(JSON.parse(JSON.stringify(e.layers[i])))
        return out
    }
    readonly property bool none: sr.entry !== undefined && sr.entry !== null && sr.layers.length === 0
    function copy() { return JSON.parse(JSON.stringify(sr.layers)) }
    function put(list) { sr.write({ layers: list }) }
    function setField(i, k, v) {
        const l = sr.copy()
        if (i >= l.length) return
        if (v === 0) delete l[i][k]; else l[i][k] = v
        sr.put(l)
    }
    function setColour(i, c) {
        const l = sr.copy()
        if (i >= l.length) return
        if (c !== null && typeof c === "object") { l[i].colour = c.colour; if (c.tint) l[i].tint = c.tint; else delete l[i].tint }
        else { l[i].colour = String(c); delete l[i].tint }
        sr.put(l)
    }
    function addLayer() {
        const l = sr.copy()
        if (l.length >= sr.most) return
        l.push({ dy: 2, blur: 4, colour: "#40000000" })
        sr.put(l)
    }
    function removeLayer(i) { const l = sr.copy(); l.splice(i, 1); sr.put(l) }
    function moveLayer(i, d) {
        const l = sr.copy(), j = i + d
        if (j < 0 || j >= l.length) return
        const t = l[i]; l[i] = l[j]; l[j] = t
        sr.put(l)
    }
    function edit(i) {
        const L = sr.layers[i]
        if (!L || !sr.picker) return
        const start = L.tint ? ({ colour: L.colour, tint: L.tint }) : (L.colour || "#00000000")
        sr.picker.open(start, ({ tints: true, commit: (c) => sr.setColour(i, c) }))
    }
    function openAt(from, rows) {
        const p = from.mapToItem(null, 0, from.height + 2)
        sr.menu.openAt(sr.hostWindow, p.x, p.y, rows, from)
    }
    function headMenu(from) {
        const rows = [{ label: "None", check: sr.none, act: () => sr.put([]) }]
        if (sr.edited) rows.push({ label: "Reset", rule: true, act: () => sr.write(undefined) })
        sr.openAt(from, rows)
    }
    function layerMenu(from, i) {
        const rows = []
        if (i > 0) rows.push({ label: "Move down", act: () => sr.moveLayer(i, -1) })
        if (i < sr.layers.length - 1) rows.push({ label: "Move up", act: () => sr.moveLayer(i, 1) })
        rows.push({ label: "Remove", rule: rows.length > 0, act: () => sr.removeLayer(i) })
        sr.openAt(from, rows)
    }

    ARow {
        objectName: "rowShadow"
        label: "Shadow"
        edited: sr.edited
        value: sr.layers.length ? String(sr.layers.length) : "None"
        controlWidth: shAdd.implicitWidth + Theme.gap(4) + Theme.ctl(22)
        onResetRequested: (from) => { if (sr.edited) sr.openAt(from, [{ label: "Reset", act: () => sr.write(undefined) }]) }
        Row {
            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
            spacing: Theme.gap(4)
            PushButton {
                id: shAdd
                objectName: "shadowAdd"
                enabled: sr.layers.length < sr.most
                height: Theme.sp(22); label: "Add"; fontSize: 11
                onClicked: sr.addLayer()
            }
            PushButton {
                id: shMore
                objectName: "shadowMenu"
                width: Theme.ctl(22); height: Theme.sp(22); pad: 0; label: Theme.mark("more"); fontSize: 12
                onClicked: sr.headMenu(shMore)
            }
        }
    }
    Repeater {
        model: sr.layers.length
        Column {
            id: lay
            required property int index
            readonly property var shadowLayer: sr.layers[index] || ({})
            width: sr.width
            ARow {
                objectName: "shadowLayer:" + lay.index
                label: "Layer " + (lay.index + 1)
                value: String(lay.shadowLayer.colour || "")
                controlWidth: Theme.ctl(40) + Theme.ctl(22) + Theme.gap(4)
                Row {
                    anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(4)
                    Rectangle {
                        objectName: "shadowColour:" + lay.index
                        anchors.verticalCenter: parent.verticalCenter
                        width: Theme.ctl(40); height: Theme.sp(22); radius: Theme.radii.medium
                        color: lay.shadowLayer.colour ? Theme.colorOf(lay.shadowLayer.colour, "#00000000") : "transparent"
                        border.width: Theme.hairline
                        border.color: chipMa.containsMouse ? Theme.borderStrong : Theme.border
                        MouseArea { id: chipMa; anchors.fill: parent; hoverEnabled: true; onClicked: sr.edit(lay.index) }
                    }
                    PushButton {
                        id: layMore
                        objectName: "shadowLayerMenu:" + lay.index
                        width: Theme.ctl(22); height: Theme.sp(22); pad: 0; label: Theme.mark("more"); fontSize: 12
                        onClicked: sr.layerMenu(layMore, lay.index)
                    }
                }
            }
            Repeater {
                model: [ { k: "dx", l: "X", from: -32, to: 32 }, { k: "dy", l: "Y", from: -32, to: 32 },
                         { k: "blur", l: "Blur", from: 0, to: 64 }, { k: "spread", l: "Spread", from: -16, to: 16 } ]
                ARow {
                    id: num
                    required property var modelData
                    objectName: "shadow:" + lay.index + ":" + modelData.k
                    label: modelData.l
                    value: String(Math.round(numSl.live))
                    controlWidth: Theme.sp(96)
                    MSlider {
                        id: numSl
                        objectName: "shadowSlider:" + lay.index + ":" + num.modelData.k
                        anchors.fill: parent
                        from: num.modelData.from; to: num.modelData.to; step: 1
                        value: Number(lay.shadowLayer[num.modelData.k]) || 0
                        onCommitted: (v) => sr.setField(lay.index, num.modelData.k, Math.round(v))
                    }
                }
            }
        }
    }
}
