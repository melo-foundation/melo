import QtQuick
import ".."
import "../.."
import "elements.js" as E

// Look › Media filter: the shared stack, edited in the colour picker as a stack of filters,
// a tint layer's two ends picked as colours, roles or tints; then each target off, on the
// shared stack, or on its own (mediaFilter { layers, on }, mediaFilterArt … { layers }).
Column {
    id: mr
    width: parent ? parent.width : 300
    property var menu: null
    property var hostWindow: null
    property var picker: null          // ColorPicker
    // the theme's settings now, and where a key goes; tests swap both
    property var settings: Theme.ts
    property var write: (key, value) => AppearanceDraft.setKey(key, value)

    readonly property var targets: [ { t: "art", l: "Cover art" }, { t: "channels", l: "Channel pictures" },
                                     { t: "video", l: "Video" }, { t: "visualizer", l: "Visualizer" } ]
    // the shared entry as written; an older artTone as the layer it reads as
    readonly property var shared: {
        const mf = mr.settings.mediaFilter
        if (mf !== undefined && mf !== null) return mf
        return Theme.mediaShared() || ({ layers: [] })
    }
    function listOf(v) {
        if (v === undefined || v === null) return []
        const raw = typeof v === "object" && v.layers !== undefined ? v.layers : v
        return Theme.isList(raw) ? Array.prototype.slice.call(raw) : [raw]
    }
    readonly property var sharedLayers: mr.listOf(mr.shared)
    readonly property var on: Theme.mediaOnOf(mr.shared)
    function putShared(patch) {
        const out = Object.assign({ layers: mr.sharedLayers, on: mr.on }, patch, { onv: 2 })
        mr.write("mediaFilter", out)
        // the older keys it replaces go with the first edit
        for (const k of ["artTone", "artDark", "artLight"]) if (mr.settings[k] !== undefined) mr.write(k, null)
    }
    function modeOf(t) {
        const own = mr.settings[Theme.mediaOwnKey(t)]
        if (own !== undefined && own !== null) return "own"
        return mr.on.indexOf(t) >= 0 ? "shared" : "off"
    }
    function setMode(t, m) {
        const key = Theme.mediaOwnKey(t)
        if (m === "own") {
            mr.write(key, { layers: JSON.parse(JSON.stringify(mr.sharedLayers)) })
            if (mr.on.indexOf(t) < 0) mr.putShared({ on: mr.on.concat([t]) })
            return
        }
        mr.write(key, null)
        const on = mr.on.filter(x => x !== t)
        if (m === "shared") on.push(t)
        mr.putShared({ on: on })
    }
    // what the picker hands back as the stack's layers: filters only
    function layersFrom(entry) {
        return mr.listOf(entry).filter(l => Theme.isFilter(Theme.sourceOf(l)))
    }
    function openAt(from, rows) {
        const p = from.mapToItem(null, 0, from.height + 2)
        mr.menu.openAt(mr.hostWindow, p.x, p.y, rows, from)
    }
    // a tint end as the picker starts on it: a role by name becomes its role layer
    function endEntry(v, def) {
        if (v === undefined || v === null || v === "") return ({ kind: def })
        return typeof v === "string" && v.charAt(0) !== "#" && !Theme.isSystem(v) ? ({ kind: v }) : v
    }
    // a tint end's role, when it is one
    function endRole(v, def) {
        const e = mr.endEntry(v, def)
        return e && typeof e === "object" && typeof e.kind === "string" ? e.kind : ""
    }

    component StackRows: Column {
        id: sr
        width: mr.width
        property string tag: "shared"
        property string label: "Filter"
        property var layers: []
        property var put: (list) => {}
        ARow {
            objectName: "mediaStack:" + sr.tag
            label: sr.label
            value: sr.layers.length ? sr.layers.map(l => Theme.filterName(Theme.sourceOf(l))).join(", ") : "None"
            controlWidth: stackEdit.implicitWidth + Theme.gap(4) + Theme.ctl(22)
            Row {
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.gap(4)
                // the layer editor surfaces use, offering filters only
                PushButton {
                    id: stackEdit
                    objectName: "mediaStackEdit:" + sr.tag
                    height: Theme.sp(22); label: "Edit"; fontSize: 11
                    onClicked: if (mr.picker) mr.picker.open({ layers: sr.layers },
                        ({ filters: true, at: stackEdit, commit: (e) => sr.put(mr.layersFrom(e)) }))
                }
                PushButton {
                    id: stackMore
                    objectName: "mediaStackMenu:" + sr.tag
                    width: Theme.ctl(22); height: Theme.sp(22); pad: 0; label: "▾"; fontSize: 10
                    onClicked: mr.openAt(stackMore, [{ label: "None", check: sr.layers.length === 0, act: () => sr.put([]) }])
                }
            }
        }
        // each tint layer's two ends, picked in the colour picker as a colour, a role or a tint
        Repeater {
            model: sr.layers.length
            Column {
                id: ly
                required property int index
                readonly property var entry: sr.layers[index] || ({})
                width: sr.width
                Repeater {
                    model: Theme.sourceOf(ly.entry) === "tint" ? [ { k: "dark", l: "Dark", def: "text" }, { k: "light", l: "Light", def: "window" } ] : []
                    ARow {
                        id: end
                        required property var modelData
                        readonly property var now: ly.entry.params ? ly.entry.params[modelData.k] : undefined
                        objectName: "mediaTint:" + sr.tag + ":" + ly.index + ":" + modelData.k
                        label: sr.layers.length > 1 ? "Layer " + (ly.index + 1) + " " + modelData.l.toLowerCase() : modelData.l
                        value: mr.endRole(end.now, end.modelData.def).length ? E.roleLabel(mr.endRole(end.now, end.modelData.def)) : ""
                        controlWidth: Theme.ctl(40)
                        Rectangle {
                            objectName: "mediaTintSwatch:" + sr.tag + ":" + ly.index + ":" + end.modelData.k
                            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                            width: Theme.ctl(40); height: Theme.sp(22); radius: Theme.radii.medium
                            color: Theme.tintEndColour(end.now, end.modelData.def)
                            border.width: 1
                            border.color: endMa.containsMouse ? Theme.borderStrong : Theme.border
                            MouseArea {
                                id: endMa
                                anchors.fill: parent; hoverEnabled: true
                                onClicked: if (mr.picker) mr.picker.open(mr.endEntry(end.now, end.modelData.def),
                                    ({ roles: true, tints: true, at: parent, commit: (c) => {
                                        const l = JSON.parse(JSON.stringify(sr.layers))
                                        const p = Object.assign({}, l[ly.index].params || {})
                                        p[end.modelData.k] = c
                                        l[ly.index].params = p
                                        sr.put(l)
                                    } }))
                            }
                        }
                    }
                }
            }
        }
    }

    StackRows {
        tag: "shared"
        label: "Filter"
        layers: mr.sharedLayers
        put: (l) => mr.putShared({ layers: l })
    }
    Rectangle { width: parent.width; height: 1; color: Theme.divider }
    Repeater {
        model: mr.targets
        Column {
            id: tgt
            required property var modelData
            readonly property string mode: mr.modeOf(modelData.t)
            readonly property var modes: [ { v: "off", l: "Off" }, { v: "shared", l: "Shared" }, { v: "own", l: "Own" } ]
            width: mr.width
            ARow {
                objectName: "mediaTarget:" + tgt.modelData.t
                label: tgt.modelData.l
                value: tgt.modes.find(m => m.v === tgt.mode).l
                valueShown: false
                controlWidth: Theme.sp(96)
                PushButton {
                    id: modeBtn
                    objectName: "mediaTargetMode:" + tgt.modelData.t
                    anchors.fill: parent
                    label: tgt.modes.find(m => m.v === tgt.mode).l + " ▾"; fontSize: 11
                    onClicked: mr.openAt(modeBtn, tgt.modes.map(m => ({ label: m.l, check: m.v === tgt.mode,
                                                                        act: () => mr.setMode(tgt.modelData.t, m.v) })))
                }
            }
            StackRows {
                visible: tgt.mode === "own"
                tag: tgt.modelData.t
                label: tgt.modelData.l + " filter"
                layers: tgt.mode === "own" ? mr.listOf(mr.settings[Theme.mediaOwnKey(tgt.modelData.t)]) : []
                put: (l) => mr.write(Theme.mediaOwnKey(tgt.modelData.t), { layers: l })
            }
        }
    }
}
