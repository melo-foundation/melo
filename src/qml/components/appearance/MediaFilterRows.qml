import QtQuick
import ".."
import "../.."

// Look › Media filter: the shared stack, edited in the colour picker as a stack of filters
// and shown live as it moves; then each target off, on the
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
    component StackRows: Column {
        id: sr
        width: mr.width
        property string tag: "shared"
        property string label: "Filter"
        property var layers: []
        property var put: (list) => {}
        // the picker's value as it moves, shown on every target before OK
        property var live: (list) => {}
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
                    onClicked: {
                        if (!mr.picker) return
                        const start = ({ layers: sr.layers })
                        mr.picker.open(start, ({ filters: true, at: stackEdit,
                            preview: (e) => e === start ? Theme.endMediaPreview() : sr.live(mr.layersFrom(e)),
                            commit: (e) => { sr.put(mr.layersFrom(e)); Theme.endMediaPreview() } }))
                    }
                }
                PushButton {
                    id: stackMore
                    objectName: "mediaStackMenu:" + sr.tag
                    width: Theme.ctl(22); height: Theme.sp(22); pad: 0; label: Theme.mark("more"); fontSize: 12
                    onClicked: mr.openAt(stackMore, [{ label: "None", check: sr.layers.length === 0, act: () => sr.put([]) }])
                }
            }
        }
    }

    StackRows {
        tag: "shared"
        label: "Filter"
        layers: mr.sharedLayers
        put: (l) => mr.putShared({ layers: l })
        live: (l) => Theme.previewMedia("mediaFilter", { layers: l, on: mr.on })
    }
    Rule { role: "divider"; width: parent.width; height: Theme.hairline }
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
                live: (l) => Theme.previewMedia(Theme.mediaOwnKey(tgt.modelData.t), { layers: l })
            }
        }
    }
}
