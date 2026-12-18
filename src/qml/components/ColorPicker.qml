import QtQuick
import QtQuick.Window
import ".."
import "appearance"
import "appearance/elements.js" as E
import "appearance/tintlayers.js" as TL

MeloWindow {
    id: picker
    themeScope: "picker"
    title: filtersOnly ? "melo filter" : "melo colour"
    heading: filtersOnly ? "Filter" : "Colour"
    property bool single: false
    property var tintInfo: null
    property bool tintStack: false
    property bool tintLayers: false
    property bool tintModesOk: false
    property var tintColourOpen: null
    readonly property bool tintModes: single && tintInfo !== null && tintModesOk && typeof ThemeBackend !== "undefined"
    readonly property bool compact: single && !tintLayers
    property var tintEdit: ({})
    property var tintLayersOut: null
    function tintEditWith(k, v) { const e = Object.assign({}, tintEdit); e[k] = v; tintEdit = e; return e }
    function wireTintView() {
        const id = String(tintInfo.id), key = tintLayers ? "layers" : "colour"
        const conv = tintLayers ? tintLayersOut : (v) => v
        const after = tintColourOpen && tintColourOpen.ctx && tintColourOpen.ctx.afterCommit ? tintColourOpen.ctx.afterCommit : null
        cb = (v) => { ThemeBackend.setTintEdit(id, tintEditWith(key, conv(v))); if (after) after(v) }
        previewCb = (v) => ThemeBackend.previewTintEdit(id, tintEditWith(key, conv(v)))
    }
    function setTintMode(layers) {
        if (layers === tintLayers || !tintInfo) return
        previewTick.stop()
        tintEditWith(tintLayers ? "layers" : "colour", tintLayers ? tintLayersOut(currentValue()) : currentValue())
        const info = tintInfo, back = tintColourOpen
        const t = tintById(String(info.id)) || info
        const id = String(t.id)
        tintLayers = layers
        if (layers) {
            const saved = t.layers || []
            const before = tintEdit.layers !== undefined ? tintEdit.layers : saved
            const write = (v) => TL.fromEntry(v, t, saved, (k) => Theme.fillPalette(k))
            const refAt = (hex) => { const r = ThemeBackend.tintRef(id, String(hex)); return r && r.ref ? r.ref : null }
            tintStack = true
            load(TL.toEntry(before, t, refAt, (r) => ThemeBackend.tintColour(r, 1)), ({ blend: true, adaptive: true, tints: true }))
            const opened = JSON.stringify(write(currentValue()))
            tintLayersOut = (v) => { const w = write(v); return JSON.stringify(w) === opened ? before : w }
        } else {
            tintStack = false
            const c = back && back.ctx ? Object.assign({}, back.ctx) : ({})
            delete c.commit; delete c.preview
            load(tintEdit.colour !== undefined ? tintEdit.colour : String(t.entry || t.colour), c)
        }
        tintInfo = info
        wireTintView()
        sizeForMode()
        ThemeBackend.previewTintEdit(id, tintEdit)
    }
    property bool popupKind: single
    flags: popupKind ? (Qt.Popup | Qt.FramelessWindowHint)
                     : (Qt.Dialog | Qt.FramelessWindowHint)
    onCloseRequested: picker.reject()
    readonly property real railW: filtersOnly ? Theme.sp(236) : showSources ? Theme.sp(112) : 0
    minimumWidth: Math.max(Theme.sp(300), railW <= 0 ? 0 : Math.ceil(Theme.inset("tool", "left") + Theme.inset("tool", "right")
                           + railW + Theme.gap(10) + rowLabelWidth + Theme.gap(8) + Theme.ctl(60) + Theme.gap(8) + Theme.gap(34)))
    minimumHeight: Math.round(chromeHeight + Theme.ctl(220))

    property real hue: 0
    property real sat: 1
    property real val: 1
    property real alpha: 1
    property string blendMode: ""
    readonly property var sourceModes: filtersOnly ? Theme.filterNames
                                       : ["colour", "adaptive"].concat(Theme.styledKinds).concat(Theme.filterNames)
    property bool filtersOnly: false
    readonly property var filterSample: ({ colour: "#ffffff", source: "image",
                                           params: ({ src: Qt.resolvedUrl("appearance/preview-art/filter-sample.jpg").toString(), fit: 1 }) })
    function overSample(e) {
        if (!filtersOnly) return e
        const ls = e !== null && typeof e === "object" && Theme.isList(e.layers) ? Array.prototype.slice.call(e.layers) : [e]
        return ({ layers: [filterSample].concat(ls) })
    }
    readonly property var blendModes: ["normal", "multiply", "screen",
                                       "darken", "lighten", "subtract"]
    readonly property var blendChoices: layerAt > 0
        ? ["normal"].concat(Theme.blendCodes.slice(1)) : blendModes
    property bool advancedPref: typeof Settings !== "undefined"
                                ? (Settings.loaded, Settings.uiGet("pickerAdvanced", false) === true) : false
    readonly property bool canDye: {
        const ls = layers.length ? layers : [originalRaw]
        for (let i = 0; i < ls.length; ++i) {
            const src = Theme.sourceOf(ls[i])
            if (src === "colour" || Theme.fillBase(src)) return true
        }
        return false
    }
    readonly property bool advanced: advancedPref || !canDye || tintLayers
    property var recents: []
    function recentList() {
        const v = typeof Settings !== "undefined" ? Settings.uiGet("recentEntries", []) : recents
        return Theme.isList(v) ? v : []
    }
    function remember(v) {
        const code = Theme.entryToCode(v)
        if (!code) return
        const out = [v], was = recentList()
        for (let i = 0; i < was.length && out.length < 5; ++i)
            if (Theme.entryToCode(was[i]) !== code) out.push(was[i])
        recents = out
        if (typeof Settings !== "undefined") Settings.uiSet("recentEntries", out)
    }
    function setAdvanced(on) {
        advancedPref = on
        if (typeof Settings !== "undefined") Settings.uiSet("pickerAdvanced", on)
    }
    function firstDyeable() {
        for (let i = 0; i < layers.length; ++i) {
            if (roleOf(layers[i]).length) continue
            const src = Theme.sourceOf(layers[i])
            if (src === "colour" || Theme.fillBase(src)) return i
        }
        return 0
    }
    onAdvancedChanged: if (!advanced && !loading) selectLayer(firstDyeable())

    readonly property bool showSources: advanced && (blendable || adaptable || filtersOnly)
    readonly property var levers: !advanced ? [] : (sourceMode === "adaptive" ? [
        { key: "adHue", label: "hue", from: -1, to: 1, step: 0.05 },
        { key: "adLum", label: "light", from: -1, to: 1, step: 0.05 },
        { key: "adSat", label: "sat", from: -1, to: 1, step: 0.05 },
        { key: "adOpacity", label: "alpha", from: 0, to: 1, step: 0.05 }
    ] : styled ? [
        { key: "stSpeed", label: "speed", from: -1, to: 1, step: 0.005 },
        { key: "stScale", label: sourceMode === "image" ? (imageFit === 5 ? "borders" : "zoom")
                              : sourceMode === "tidal" ? "size" : Theme.fillShape(sourceMode) ? "width" : "scale",
          inverse: sourceMode === "image", from: sourceMode === "image" ? 0.125 : 0.1,
          to: sourceMode === "image" ? 10 : 8, step: sourceMode === "image" ? 0.025 : 0.05 },
        { key: "stAngle", label: sourceMode === "tidal" ? "tilt" : ["contour", "trace", "doodle"].includes(sourceMode) ? "phase"
                                : Theme.fillShape(sourceMode) ? "light" : "angle", from: 0, to: 360, step: 1 }
    ] : []).concat((layerCount > 1 || !needsColour) && !tintLayers
        ? [{ key: "layerOpacity", label: "opacity", from: 0, to: 1, step: 0.01 }] : [])
     .concat(layerCount > 1
        ? [{ key: "layerPhase", label: "phase", from: 0, to: 1, step: 0.01 }] : [])
     .concat(advanced && layerMask !== "all"
        ? [{ key: "layerMaskDist", label: "band", from: 0.5, to: 31.5, step: 0.1 },
           { key: "layerMaskSoft", label: "soft", from: 0, to: 16, step: 0.5 }] : [])
     .filter(o => sourceMode !== "image" || (imageFit === 0 || !["stSpeed", "layerPhase"].includes(o.key))
                  && (imageFit !== 5 || o.key !== "stAngle"))
    property string sourceMode: "colour"
    readonly property int imageFit: sourceMode === "image" ? optionOf("fit") : 0
    readonly property bool styled: Theme.isStyled(sourceMode)
    readonly property bool isFilterKind: Theme.isFilter(sourceMode)
    readonly property bool needsColour: sourceMode === "colour" || hasBase || stops.length > 0 || endEdit !== null
    property real stSpeed: 0.3
    property real stScale: 1
    property real stAngle: 0
    property string stSrc: ""
    property var stOwn: ({})
    function optionOf(name) {
        if (sourceMode === "image") return Theme.imageOption(stOwn, name)
        const t = Theme.fillOptions(sourceMode)
        for (let i = 0; i < t.length; ++i)
            if (t[i].name === name)
                return stOwn[name] !== undefined ? parseFloat(stOwn[name]) : t[i].value
        return 0
    }
    function setOption(name, v) {
        const tog = Theme.fillOptions(sourceMode).some(o => o.name === name && Theme.isList(o.toggle))
        const val = tog ? Math.round(parseFloat(v)) : Number(parseFloat(v).toFixed(3))
        if (optionOf(name) === val) return
        const before = Theme.seedChosen(sourceMode, stOwn)
        const o = ({})
        for (const k in before) o[k] = before[k]
        o[name] = val
        stOwn = Theme.growChosen(sourceMode, Theme.seedChosen(sourceMode, o), Theme.chosenSlots(sourceMode, before))
        livePreview()
    }
    readonly property real rowLabelWidth: Theme.sp(72)
    readonly property var settingsWindow: fillSettings
    readonly property var fillSelectWindow: fillSelect
    function tintEnd(name) { return stOwn[name] }
    function tintMid(i) { const m = Theme.tintMids(stOwn); return i < m.length ? m[i] : undefined }
    function addTintMid() {
        const m = Theme.tintMids(stOwn)
        if (m.length >= Theme.tintMidsMost) return
        const n = m.length + 3, at = m.length + 1
        const o = Object.assign({}, stOwn)
        o.mids = m.concat([Theme.tintRampAt(stOwn, at / (n - 1)).toString()])
        if (endEdit !== null && endEdit.name === "mid") endEdit = null
        stOwn = o
        livePreview()
    }
    function removeTintMid() {
        const m = Theme.tintMids(stOwn)
        if (!m.length) return
        const o = Object.assign({}, stOwn)
        if (m.length > 1) o.mids = m.slice(0, -1); else delete o.mids
        if (endEdit !== null && endEdit.name === "mid" && endEdit.index >= m.length - 1) endEdit = null
        stOwn = o
        livePreview()
    }
    function setTintEnd(name, v) {
        const o = Object.assign({}, stOwn)
        if (v === undefined || v === null) delete o[name]; else o[name] = v
        stOwn = o
        livePreview()
    }
    property var endEdit: null
    onSourceModeChanged: {
        endEdit = null
        if (!tintStack || loading || !tintInfo) return
        stSpeed = 0
    }
    function endValue(e) { return e.name === "pal" ? paletteAt(e.index) : e.name === "mid" ? tintMid(e.index) : tintEnd(e.name) }
    function endShown(e) {
        if (e.name === "mid") return Theme.tintEndColour(tintMid(e.index), "text", true)
        if (e.name !== "pal") return Theme.tintEndColour(tintEnd(e.name), e.fallback, true)
        const cs = Theme.filterColours(sourceMode, stOwn, true, true)
        return e.index < cs.length && cs[e.index] ? cs[e.index] : Qt.color("#808080")
    }
    function editEnd(e) {
        const v = endValue(e)
        loading = true
        endEdit = e
        loadOnWheel(endShown(e))
        layerRole = v === undefined || v === null || v === "" ? (e.name === "pal" || e.name === "mid" ? "" : e.fallback) : Theme.tintEndRole(v, "")
        if (layerRole.length) { const rc = roleShown(layerRole); loadOnWheel(rc) }
        roleHex = current.toString()
        baseRef = v !== null && typeof v === "object" && v.tint && typeof v.tint === "object" ? v.tint : null
        desktopEntry = ""
        loading = false
        syncHex(true)
    }
    function writeEnd() {
        const e = endEdit
        const v = roleNow ? layerRole : baseRef ? ({ colour: current.toString(), tint: baseRef }) : current.toString()
        const o = Object.assign({}, e.name === "pal" ? Theme.seedChosen(sourceMode, stOwn) : stOwn)
        if (e.name === "pal") {
            const pal = Theme.isList(o.pal) ? Array.prototype.slice.call(o.pal) : []
            while (pal.length <= e.index) pal.push(null)
            pal[e.index] = v
            o.pal = pal
        } else if (e.name === "mid") {
            const mids = Theme.tintMids(o)
            if (e.index >= mids.length) return
            mids[e.index] = v
            o.mids = mids
        } else o[e.name] = v
        stOwn = o
    }
    function paletteAt(i) { const pal = Theme.isList(stOwn.pal) ? stOwn.pal : []; return i < pal.length ? pal[i] : undefined }
    function setPaletteAt(i, v) {
        const seeded = Theme.seedChosen(sourceMode, stOwn)
        const pal = Theme.isList(seeded.pal) ? Array.prototype.slice.call(seeded.pal) : []
        while (pal.length <= i) pal.push(null)
        pal[i] = v === undefined ? null : v
        while (pal.length && (pal[pal.length - 1] === null || pal[pal.length - 1] === undefined)) pal.pop()
        const o = Object.assign({}, seeded)
        if (pal.length) o.pal = pal; else delete o.pal
        stOwn = o
        livePreview()
    }
    readonly property bool hasBase: sourceMode === "colour" || Theme.fillBase(sourceMode)
    readonly property bool hasPalette: Theme.fillPalette(sourceMode)
    property bool tintable: false
    property var baseRef: null
    property var stopRefs: []
    property bool wholePart: false
    property string wholeTint: ""
    readonly property bool ownControls: !wholePart && editRef === null
    function refAt(i) { return i < 0 ? baseRef : (stopRefs[i] || null) }
    function target(i) { wholePart = false; editColour(i) }
    function targetAll() { wholePart = true; wholeTint = "" }
    property var tintPicker: null
    function editTint(id, at) {
        const t = tintById(id)
        if (!t) return
        if (!tintPicker) tintPicker = Qt.createComponent("ColorPicker.qml").createObject(picker, { transientParent: picker, openedFrom: picker, single: true })
        const refreshParent = () => {
            const unchanged = skipUnchanged && valueText(currentValue()) === openedText
            const r = editRef
            if (r) {
                const col = ThemeBackend.tintColour(r, alpha)
                if (col.length) { const was = loading; loading = true; loadOnWheel(Qt.color(col)); loading = was; syncHex(true) }
            }
            if (unchanged) openedText = valueText(currentValue())
            else if (previewCb) sendPreview(previewValue())
        }
        tintPicker.open(String(t.entry || t.colour), ({ at: at, tint: t,
            preview: (c) => ThemeBackend.previewTint(String(id), String(c)),
            commit: (c) => { ThemeBackend.setTint(String(id), String(c)); refreshParent() },
            afterCommit: refreshParent }))
    }
    readonly property var editRef: editing < 0 ? baseRef : (stopRefs[editing] || null)
    readonly property var source: {
        const dep = typeof ThemeBackend !== "undefined" ? ThemeBackend.revision : 0
        if (paletteKey !== "") return { kind: "key", name: paletteKey, colour: Theme.colorOf(Theme.entryOf(paletteKey), Theme.roleColour(paletteKey)), editable: true }
        if (roleNow) return { kind: "role", name: layerRole, colour: roleShown(layerRole), editable: true }
        const t = editRef || wholeTint.length ? tintById(wholePart ? wholeTint : (editRef ? String(editRef.id) : "")) : null
        if (t) return { kind: "tint", name: String(t.id), colour: t.colour, editable: true }
        if (desktopNow !== "") return { kind: "desktop", name: "", colour: current, editable: false }
        return { kind: "own", name: "", colour: current, editable: false }
    }
    property var sourcePicker: null
    property var sourceWrite: (k, c) => AppearanceDraft.setRole(k, c)
    property var sourcePreview: (k, c) => ThemeBackend.previewPaletteColor(k, c)
    function editSource(at) {
        const s = source
        if (!s.editable) return
        if (s.kind === "tint") { editTint(s.name, at); return }
        const k = s.name, followed = s.kind
        const start = Theme.entryOf(k) !== undefined ? Theme.entryOf(k) : s.colour.toString()
        if (!sourcePicker) sourcePicker = Qt.createComponent("ColorPicker.qml").createObject(picker, { transientParent: picker, openedFrom: picker, single: true })
        sourcePicker.open(start, ({ at: at, adaptive: true,
            preview: (c) => sourcePreview(k, c),
            commit: (c) => {
                sourceWrite(k, c)
                if (followed === "key") chooseKey(k); else followRole(k)
            } }))
    }
    function tintsList() { return typeof ThemeBackend !== "undefined" ? ThemeBackend.tints : [] }
    function tintById(id) { const ts = tintsList(); for (let i = 0; i < ts.length; ++i) if (ts[i].id === id) return ts[i]; return null }
    function placeLayers(on) {
        if (!editRef) return
        const r = Object.assign({}, editRef)
        if (on) delete r.layers; else r.layers = false
        setEditRef(r)
        syncHex(); if (previewCb) previewTick.start()
    }
    function setEditRef(r) {
        if (editing < 0) baseRef = r
        else { const a = stopRefs.slice(); while (a.length <= editing) a.push(null); a[editing] = r; stopRefs = a }
    }
    function followTint(id) {
        if (wholePart) { wholeTint = id; tintWholePart(id); return }
        if (pictureTintable) { followPicture(id); return }
        const layerWide = editing < 0 && stops.length > 0
        if (!id.length) {
            setEditRef(null)
            if (layerWide) stopRefs = stops.map(() => null)
            livePreview(); return
        }
        const r = ThemeBackend.tintRef(id, current.toString())
        if (!r.ref) return
        desktopEntry = ""
        setEditRef(r.ref)
        if (layerWide) stopRefs = stops.map((c, i) => { const q = ThemeBackend.tintRef(id, String(c)); return q.ref && !q.grey ? q.ref : (stopRefs[i] || null) })
        livePreview()
    }
    function followDesktop(entry) {
        hexInput.focus = false
        setEditRef(null)
        const was = loading; loading = true
        loadOnWheel(Theme.colorOf(entry, current.toString()))
        loading = was
        desktopEntry = String(entry)
        desktopHex = current.toString()
        syncHex(true); livePreview()
    }
    readonly property string desktopNow: desktopEntry.length > 0 && editing < 0 && editRef === null
                                         && current.toString() === desktopHex ? desktopEntry : ""
    readonly property bool pictureTintable: tintable && sourceMode === "image"
    readonly property string pictureFrom: stOwn.from !== undefined ? String(stOwn.from) : ""
    readonly property real pictureRange: stOwn.range !== undefined ? Number(stOwn.range) : 0.35
    function followPicture(id) {
        if (!id.length) {
            setEditRef(null)
            const o = Object.assign({}, stOwn); delete o.from; delete o.range; stOwn = o
            livePreview(); return
        }
        const t = tintById(id)
        setPictureColour(pictureFrom.length ? pictureFrom : (t ? String(t.colour) : current.toString()), id)
    }
    function setPictureColour(hex, id) {
        const c = Qt.color(hex)
        const opaque = Qt.rgba(c.r, c.g, c.b, 1).toString()
        const r = ThemeBackend.tintRef(id, opaque)
        if (!r.ref) return
        desktopEntry = ""
        setEditRef(r.ref)
        const was = loading; loading = true; loadOnWheel(Qt.rgba(c.r, c.g, c.b, alpha)); loading = was
        const o = Object.assign({}, stOwn); o.from = opaque; stOwn = o
        syncHex(true); livePreview()
    }
    function setOffset(key, v) {
        const was = editRef
        const r = Object.assign({}, editRef); r[key] = v
        setEditRef(r)
        if (editing < 0 && stops.length) {
            const old = Number(was[key] !== undefined ? was[key] : (key === "c" ? 1 : 0))
            const st = stops.slice(), rs = stopRefs.slice()
            for (let i = 0; i < rs.length; ++i) {
                if (!rs[i] || rs[i].id !== was.id) continue
                const q = Object.assign({}, rs[i])
                const cur = Number(q[key] !== undefined ? q[key] : (key === "c" ? 1 : 0))
                q[key] = key === "c" ? (old > 0 ? cur * v / old : v) : cur + (v - old)
                rs[i] = q
                const c = ThemeBackend.tintColour(q, Qt.color(st[i]).a)
                if (c.length) st[i] = c
            }
            stopRefs = rs; stops = st
        }
        const c = ThemeBackend.tintColour(r, alpha)
        if (c.length) { const was = loading; loading = true; loadOnWheel(Qt.color(c)); loading = was }
        syncHex(true)
        if (previewCb) previewTick.start()
    }
    function tintWholePart(id) {
        const ls = layerEntries()
        const refOf = (c) => { const r = ThemeBackend.tintRef(id, String(c)); return r.ref && !r.grey ? r.ref : null }
        for (let i = 0; i < ls.length; ++i) {
            let o = typeof ls[i] === "string" ? ({ colour: ls[i] }) : Object.assign({}, ls[i])
            const base = refOf(Theme.colorOf(o, "#ffffff").toString())
            if (id.length && base) o.tint = base
            else if (!id.length) delete o.tint
            if (o.params && Theme.isList(o.params.colours)) {
                o.params = Object.assign({}, o.params)
                const cs = Array.prototype.slice.call(o.params.colours)
                const rs = cs.map(c => id.length ? refOf(c) : null)
                if (rs.some(r => r !== null)) o.params.tints = rs; else delete o.params.tints
            }
            ls[i] = Object.keys(o).length === 1 && o.colour !== undefined ? o.colour : o
        }
        layers = ls
        loadLayer(ls[layerAt])
        syncHex(true); livePreview()
    }
    property var stops: []
    property int editing: -1
    property string baseKept: "#ffffff"
    readonly property int colourCount: (hasBase ? 1 : 0) + stops.length
    readonly property bool twoColours: hasPalette || (hasBase && stops.length > 0)
    function loadOnWheel(c) {
        hue = c.hsvHue < 0 ? 0 : c.hsvHue; sat = c.hsvSaturation; val = c.hsvValue; alpha = c.a
    }
    function editColour(i) {
        if (i === editing) return
        if (editing < 0) baseKept = current.toString()
        else { const st = stops.slice(); st[editing] = current.toString(); stops = st }
        editing = i
        loadOnWheel(Theme.colorOf(i < 0 ? baseKept : stops[i], "#ffffff"))
        syncHex()
    }
    function addStop() {
        if (!hasPalette || stops.length >= 6) return
        stopRefs = stopRefs.slice(0, stops.length).concat([null])
        const st = stops.slice(); st.push(stops.length ? stops[stops.length - 1] : current.toString()); stops = st
        editColour(stops.length - 1); livePreview()
    }
    readonly property bool natural: hasPalette && stops.length === 0
    property bool naturalMarked: false
    function setNatural() {
        naturalMarked = true
        if (stops.length === 0) { livePreview(); return }
        stops = []; stopRefs = []; editing = -1
        loadOnWheel(Theme.colorOf(baseKept, "#ffffff"))
        syncHex(); livePreview()
    }
    function removeStop() {
        if (editing < 0 || stops.length === 0) return
        const st = stops.slice(); st.splice(editing, 1); stops = st
        const rs = stopRefs.slice(); rs.splice(editing, 1); stopRefs = rs
        editing = st.length ? Math.min(editing, st.length - 1) : -1
        loadOnWheel(Theme.colorOf(editing < 0 ? baseKept : st[editing], "#ffffff"))
        syncHex(); livePreview()
    }
    function moveStop(d) {
        const j = editing + d
        if (editing < 0 || j < 0 || j >= stops.length) return
        const st = stops.slice()
        st[editing] = current.toString()
        const was = st[j]; st[j] = st[editing]; st[editing] = was
        stops = st
        const rs = stopRefs.slice(); while (rs.length < st.length) rs.push(null)
        const wr = rs[j]; rs[j] = rs[editing]; rs[editing] = wr; stopRefs = rs
        editing = j
        livePreview()
    }
    readonly property color colour1: editing < 0 ? current : Theme.colorOf(baseKept, "#ffffff")
    function stopColour(i) { return editing === i ? current : Theme.colorOf(stops[i], "#ffffff") }
    readonly property var liveStops: { const out = []; for (let i = 0; i < stops.length; ++i) out.push(stopColour(i).toString()); return out }
    readonly property var liveParams: ({ speed: stSpeed, scale: stScale, angle: stAngle, colours: liveStops, src: stSrc })
    property real adHue: 0
    property real adLum: -1
    property real adSat: 0
    property real adOpacity: 1
    property var layers: []
    property int layerAt: 0
    readonly property int layerCount: Math.max(1, layers.length)
    property real layerOpacity: 1
    property real layerPhase: 0
    property string layerMask: "all"
    property real layerMaskDist: 3
    property real layerMaskSoft: 0
    property string layerSpace: "window"
    property var muted: []
    property int soloAt: -1
    function layerShown(i) { return soloAt >= 0 ? i === soloAt : !muted[i] }
    function toggleMute(i) {
        if (soloAt >= 0) soloAt = -1
        const m = muted.slice(); m[i] = !m[i]; muted = m
        livePreview()
    }
    function toggleSolo() { soloAt = soloAt === layerAt ? -1 : layerAt; livePreview() }

    function layerEntries() {
        const out = layers.slice()
        if (out.length === 0) return [layerValue()]
        out[Math.max(0, Math.min(out.length - 1, layerAt))] = layerValue()
        if (!advanced) {
            const c = baseOut(current)
            for (let i = 0; i < out.length; ++i) {
                if (i === layerAt || roleOf(out[i]).length || tintRefOf(out[i]) !== null) continue
                const src = Theme.sourceOf(out[i])
                if (src !== "colour" && !Theme.fillBase(src)) continue
                if (typeof out[i] === "string") { out[i] = c; continue }
                const o = Object.assign({}, out[i]); o.colour = c; out[i] = o
            }
        }
        return out
    }
    function selectLayer(i) {
        if (i === layerAt || i < 0 || i >= layerCount) return
        const ls = layerEntries()
        layers = ls; layerAt = i
        loadLayer(ls[i])
        syncHex(true)
    }
    function addLayer() {
        if (compact) return
        const ls = layerEntries()
        ls.push(filtersOnly ? ({ source: "grey" })
                            : ({ colour: current.toString(), source: "colour", params: ({ speed: 0, scale: 1, angle: 0 }) }))
        layers = ls
        muted = muted.slice(0, ls.length - 1).concat([false])
        layerAt = ls.length - 1
        loadLayer(ls[layerAt])
        syncHex(true); livePreview()
    }
    function removeLayer() {
        if (layerCount <= 1) return
        const ls = layerEntries(); ls.splice(layerAt, 1)
        const m = muted.slice(); m.splice(layerAt, 1)
        layers = ls; muted = m
        layerAt = Math.min(layerAt, ls.length - 1)
        loadLayer(ls[layerAt])
        syncHex(true); livePreview()
    }
    function moveLayer(d) {
        const to = layerAt + d
        if (layerCount < 2 || to < 0 || to >= layerCount) return
        const ls = layerEntries(), m = muted.slice()
        const e = ls[layerAt]; ls[layerAt] = ls[to]; ls[to] = e
        const b = m[layerAt]; m[layerAt] = m[to]; m[to] = b
        layers = ls; muted = m; layerAt = to
        livePreview()
    }

    property color original: "#000000"
    property var ownChoice: null
    property int ownIndex: 0
    property var cb: null
    property var previewCb: null
    property var originalRaw: ""
    property bool skipUnchanged: false
    property string openedText: ""
    function valueText(v) {
        const sorted = (x) => {
            if (x === null || x === undefined || typeof x !== "object") return x
            if (Theme.isList(x)) return Array.prototype.map.call(x, sorted)
            const o = {}
            Object.keys(x).sort().forEach(k => { if (x[k] !== undefined) o[k] = sorted(x[k]) })
            return o
        }
        return JSON.stringify(sorted(v === undefined ? null : v))
    }
    property string openedValue: ""
    property bool blendable: false
    property bool adaptable: false

    readonly property color current: Qt.hsva(hue, sat, val, alpha)
    readonly property color opaque: Qt.hsva(hue, sat, val, 1)

    property bool loading: false
    function load(entry, ctx) {
        loading = true
        hexInput.focus = false
        const c = ctx || ({})
        const raw = entry
        originalRaw = raw
        previewSent = false
        cb = c.commit !== undefined ? c.commit : null
        previewCb = c.preview !== undefined ? c.preview : null
        blendable = c.blend === true
        skipUnchanged = c.skipUnchanged === true
        ownChoice = c.own ? c.own : null
        ownIndex = ownChoice ? ownChoice.index : 0
        adaptable = c.adaptive === true
        tintable = (c.tints === true || c.filters === true) && typeof ThemeBackend !== "undefined"
        roleable = c.roles === true || c.filters === true
        filtersOnly = c.filters === true
        paletteKeys = Theme.isList(c.keys) ? Array.prototype.slice.call(c.keys) : []
        paletteKey = paletteKeys.length && typeof c.key === "string" ? c.key : ""
        openedKey = paletteKey
        keyCb = c.commitKey !== undefined ? c.commitKey : null
        wholePart = false
        layers = (raw !== null && typeof raw === "object" && Theme.isList(raw.layers) && raw.layers.length)
                 ? Array.prototype.slice.call(raw.layers)
                 : filtersOnly && !(raw !== null && typeof raw === "object" && Theme.isFilter(Theme.sourceOf(raw)))
                 ? [({ source: "grey" })] : [raw]
        muted = layers.map(() => false)
        soloAt = -1
        layerAt = advanced ? 0 : firstDyeable()
        entryFrom = (raw !== null && typeof raw === "object" && raw.from !== undefined)
                    ? String(raw.from) : ""
        loadLayer(layers[layerAt])
        original = Theme.colorOf(raw, "#ffffff")
        loading = false
        syncHex(true)
    }
    function loadLayer(raw) {
        const was = loading
        loading = true
        naturalMarked = raw !== null && typeof raw === "object" && raw.natural === true
        endEdit = null
        blendMode = Theme.blendOf(raw) || "normal"
        sourceMode = Theme.sourceOf(raw)
        const amt = Theme.adaptiveOf(raw)
        adHue = amt.x; adLum = amt.y; adSat = amt.z; adOpacity = amt.w
        const st = Theme.styledOf(raw)
        stSpeed = st.speed; stScale = st.scale; stAngle = st.angle; stSrc = st.src
        const own = Object.assign({}, st.own); delete own.tints
        if (own.angleFrom !== undefined) {
            const d = Theme.driveOf(own)
            if (d) own.drive = ({ by: d.by, effect: d.effect, from: d.from, to: d.to })
            delete own.angleFrom; delete own.angleMin; delete own.angleMax
        }
        stOwn = own
        stops = st.colours.slice(); editing = -1
        baseRef = raw !== null && typeof raw === "object" && raw.tint && typeof raw.tint === "object" ? raw.tint : null
        const pr = raw !== null && typeof raw === "object" && raw.params ? raw.params.tints : null
        stopRefs = stops.map((c, i) => pr && Theme.isList(pr) && pr[i] && typeof pr[i] === "object" ? pr[i] : null)
        layerOpacity = (raw !== null && typeof raw === "object" && raw.opacity !== undefined)
                       ? Math.max(0, Math.min(1, parseFloat(raw.opacity))) : 1
        layerPhase = (raw !== null && typeof raw === "object" && raw.phase !== undefined)
                     ? Math.max(0, Math.min(1, parseFloat(raw.phase))) : 0
        const lm = Theme.layersOf(raw)[0]
        layerMask = lm.mask; layerMaskDist = lm.maskDist; layerMaskSoft = lm.maskSoft; layerSpace = lm.space
        baseKept = Theme.colorOf(raw, "#ffffff").toString()
        const cur = Theme.colorOf(raw, "#ffffff")
        hue = cur.hsvHue < 0 ? 0 : cur.hsvHue
        sat = cur.hsvSaturation
        val = cur.hsvValue
        alpha = cur.a
        const named = raw !== null && typeof raw === "object" ? raw.colour : raw
        desktopEntry = Theme.isSystem(named) ? named : ""
        desktopHex = current.toString()
        layerRole = roleOf(raw)
        if (layerRole.length) {
            const rc = roleShown(layerRole)
            hue = rc.hsvHue < 0 ? 0 : rc.hsvHue; sat = rc.hsvSaturation; val = rc.hsvValue; alpha = rc.a
        }
        roleHex = current.toString()
        loading = was
    }
    property string layerRole: ""
    property string roleHex: ""
    property bool roleable: false
    readonly property bool roleNow: layerRole.length > 0 && current.toString() === roleHex
    function tintRefOf(raw) {
        return raw !== null && typeof raw === "object" && raw.tint !== null && typeof raw.tint === "object" ? raw.tint : null
    }
    function roleOf(raw) {
        return raw !== null && typeof raw === "object" && typeof raw.kind === "string" ? raw.kind : ""
    }
    function roleShown(k) {
        const names = typeof ThemeBackend !== "undefined" ? ThemeBackend.nodeNames : null
        let r = k
        if (names && names[k] === undefined)
            for (const n in names) if (String(names[n]) === k) { r = n; break }
        return Theme.roleColour(r)
    }
    function followRole(k) {
        if (k.length) {
            const rc = roleShown(k)
            loading = true
            hue = rc.hsvHue < 0 ? 0 : rc.hsvHue; sat = rc.hsvSaturation; val = rc.hsvValue; alpha = rc.a
            loading = false
            layerRole = k; roleHex = current.toString()
        } else layerRole = ""
        syncHex(true); livePreview()
    }
    function roleChoices() {
        const names = typeof ThemeBackend !== "undefined" ? ThemeBackend.nodeNames : ({})
        return Object.keys(names).sort((a, b) => E.roleLabel(a).localeCompare(E.roleLabel(b)))
                     .map(r => ({ label: E.roleLabel(r), check: picker.roleNow && picker.layerRole === r, act: () => picker.followRole(r) }))
    }
    property string desktopEntry: ""
    property string desktopHex: ""
    function baseOut(c) {
        const h = c.toString()
        return desktopEntry.length > 0 && h === desktopHex ? desktopEntry : h
    }
    function layerValue() {
        if (tintInfo !== null && !tintLayers) return baseOut(current)
        if (roleNow && !isFilterKind) return layerOpacity < 1 ? ({ kind: layerRole, opacity: Number(layerOpacity.toFixed(3)) }) : ({ kind: layerRole })
        if (sourceMode === "colour" && layerOpacity >= 1 && layerPhase <= 0
            && blendMode === "normal" && layerMask === "all" && layerSpace === "window")
            return baseRef ? ({ colour: baseOut(current), tint: baseRef }) : baseOut(current)
        const o = ({ colour: baseOut(colour1) })
        if (baseRef && !isFilterKind && (needsColour || sourceMode === "image")) o.tint = baseRef
        if (blendMode !== "normal") o.blend = blendMode
        if (layerOpacity < 1) o.opacity = Number(layerOpacity.toFixed(2))
        if (layerPhase > 0) o.phase = Number(layerPhase.toFixed(2))
        if (layerMask !== "all") {
            o.mask = layerMask; o.maskDist = Number(layerMaskDist.toFixed(1))
            if (layerMaskSoft > 0) o.maskSoft = Number(layerMaskSoft.toFixed(1))
        }
        if (layerSpace !== "window") o.space = layerSpace
        if (styled) {
            o.source = sourceMode
            o.params = ({ speed: Number(stSpeed.toFixed(3)), scale: Number(stScale.toFixed(2)),
                          angle: Math.round(stAngle), colours: liveStops })
            if (Theme.fillImage(sourceMode)) o.params.src = stSrc
            for (const k in stOwn) o.params[k] = stOwn[k]
            const rs = liveStops.map((c, i) => stopRefs[i] || null)
            if (rs.some(r => r !== null)) o.params.tints = rs
            if (hasPalette && liveStops.length === 0) {
                delete o.params.colours
                if (naturalMarked) o.natural = true
            }
        }
        if (sourceMode === "adaptive") {
            o.source = "adaptive"
            o.amounts = ({ hue: Number(adHue.toFixed(2)), lum: Number(adLum.toFixed(2)),
                           sat: Number(adSat.toFixed(2)), opacity: Number(adOpacity.toFixed(2)) })
        }
        if (isFilterKind) {
            o.source = sourceMode
            o.params = ({})
            for (const k in stOwn) o.params[k] = stOwn[k]
        }
        return o
    }
    function entryOf(ls) {
        const eff = (originalRaw !== null && typeof originalRaw === "object" && originalRaw.effect)
                    ? originalRaw.effect : undefined
        const fr = entryFrom.length > 0 ? entryFrom : undefined
        const wd = (originalRaw !== null && typeof originalRaw === "object" && originalRaw.width !== undefined)
                   ? originalRaw.width : undefined
        if (ls.length === 0) return "#00000000"
        if (ls.length === 1) {
            const v = ls[0]
            if (eff === undefined && fr === undefined && wd === undefined) return v
            const o = typeof v === "string" ? ({ colour: v }) : Object.assign({}, v)
            if (eff !== undefined) o.effect = eff
            if (fr !== undefined) o.from = fr
            if (wd !== undefined) o.width = wd
            return o
        }
        const o = ({ layers: ls })
        if (eff !== undefined) o.effect = eff
        if (fr !== undefined) o.from = fr
        if (wd !== undefined) o.width = wd
        return o
    }
    function currentValue() { return entryOf(layerEntries()) }
    function previewValue() {
        if (comparing) return originalRaw
        return entryOf(layerEntries().filter((e, i) => layerShown(i)))
    }
    property bool comparing: false
    property string entryFrom: ""
    property var paletteKeys: []
    property string paletteKey: ""
    property string openedKey: ""
    property var keyCb: null
    function chooseKey(k) {
        if (k.length) {
            const e = Theme.entryOf(k)
            if (e !== undefined) applySwatch("", e, false)
        }
        paletteKey = k
    }
    function keyChoices() {
        return paletteKeys.map(k => ({ label: k, check: paletteKey === k, act: () => chooseKey(k) }))
    }
    function applySwatch(id, entry, stamp) {
        loading = true
        hexInput.focus = false
        layers = (entry !== null && typeof entry === "object" && Theme.isList(entry.layers) && entry.layers.length)
                 ? Array.prototype.slice.call(entry.layers) : [entry]
        muted = layers.map(() => false)
        layerAt = advanced ? 0 : firstDyeable()
        loadLayer(layers[layerAt])
        syncHex(true); livePreview()
        entryFrom = stamp === false ? "" : String(id)
        paletteKey = ""
        loading = false
    }
    onComparingChanged: if (previewCb) sendPreview(previewValue())
    Timer {
        id: previewTick
        interval: 30
        onTriggered: if (picker.previewCb) picker.sendPreview(picker.previewValue())
    }
    function livePreview() {
        if (!loading) entryFrom = ""
        if (!loading) paletteKey = ""
        if (!loading && editRef) {
            const r = ThemeBackend.tintRef(String(editRef.id), current.toString())
            if (r.ref && editRef.a !== undefined) r.ref.a = current.a
            if (r.ref && editRef.layers === false) r.ref.layers = false
            if (r.ref) setEditRef(r.ref)
        }
        if (!loading && endEdit !== null) writeEnd()
        syncHex(); if (previewCb) previewTick.start()
    }
    function fromLever() { hexInput.focus = false; syncHex(true); livePreview() }

    function accept() {
        if (hexInput.activeFocus) {
            // qmllint disable missing-property
            if (Qt.inputMethod) Qt.inputMethod.commit()
            // qmllint enable missing-property
            if (!loading && hexInput.text !== hexOf(current) && applyText(hexInput.text)) livePreview()
        }
        previewTick.stop()
        const pv = previewCb
        previewCb = null
        const key = paletteKey, kf = keyCb
        const f = key.length ? null : cb; cb = null; keyCb = null
        const v = f ? currentValue() : null
        const own = ownChoice !== null ? ownIndex : -1
        picker.close()
        if (key.length && key !== openedKey && kf) kf(key)
        if (!f) return
        if (skipUnchanged && valueText(v) === openedText && (own < 0 || own === ownChoice.index)) { if (typeof ThemeBackend !== "undefined" && ThemeBackend) ThemeBackend.endPreview(); return }
        if (filtersOnly && openedValue.length && JSON.stringify(v) === openedValue) {
            if (pv) pv(originalRaw)
            return
        }
        remember(v)
        f(v, own)
    }
    property bool previewSent: false
    property var openedFrom: null
    property var peer: null
    function sendPreview(v) {
        const same = skipUnchanged && valueText(v) === openedText
                     && (ownChoice === null || ownIndex === ownChoice.index)
                     && typeof ThemeBackend !== "undefined" && ThemeBackend
        previewSent = !same
        if (same) ThemeBackend.endPreview()
        else previewCb(v)
    }
    function putBack() {
        if (typeof ThemeBackend !== "undefined" && ThemeBackend && typeof ThemeBackend.endPreview === "function"
            && ThemeBackend.endPreview()) {
            const up = openedFrom
            if (up && up.previewCb) up.sendPreview(up.previewValue())
            return
        }
        if (!previewSent) return
        if (tintModes) ThemeBackend.previewTintEdit(String(tintInfo.id), ({}))
        else previewCb(originalRaw)
    }
    function reject() {
        if (tintPicker && (tintPicker.visible || tintPicker.previewCb)) tintPicker.reject()
        if (sourcePicker && (sourcePicker.visible || sourcePicker.previewCb)) sourcePicker.reject()
        picker.close()
        previewTick.stop()
        if (previewCb) putBack()
        previewCb = null
        cb = null
        keyCb = null
    }
    function hexOf(c) { return c.toString() }
    function hexTo(t) {
        if (!/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(t)) return null
        return Qt.color(t)
    }
    function syncHex(force) {
        if (!force && hexInput.activeFocus) return
        hexInput.text = hexOf(current)
        hexInput.cursorPosition = 0
    }
    TextEdit { id: clip; visible: false; width: 0; height: 0 }
    function copyEntry() {
        const v = currentValue()
        clip.text = typeof v === "string" ? v : Theme.entryToCode(v)
        clip.selectAll(); clip.copy(); clip.deselect()
    }
    function pasteEntry() {
        clip.text = ""
        clip.paste()
        if (applyText(clip.text)) { syncHex(true); livePreview() }
    }
    function applyText(text) {
        let t = String(text).trim()
        if (t.length > 0 && t[0] !== "#" && /^[0-9a-f]/i.test(t)) t = "#" + t
        if (t.length <= 9) {
            const hc = hexTo(t)
            if (hc === null) return false
            loadOnWheel(hc)
            entryFrom = ""
            syncHex()
            return true
        }
        const v = Theme.codeToEntry(t)
        if (v === null) return false
        if (typeof v === "string") {
            const c = Qt.color(v); if (c.valid === false) return false
            loadOnWheel(c)
            entryFrom = ""
            syncHex()
            return true
        }
        const was = loading
        loading = true
        const ls = Theme.isList(v.layers) && v.layers.length ? Array.prototype.slice.call(v.layers) : [v]
        layers = ls; layerAt = 0; muted = ls.map(() => false)
        loadLayer(ls[0])
        if (v.effect !== undefined)
            originalRaw = Object.assign({}, typeof originalRaw === "object" && originalRaw ? originalRaw : {},
                                        ({ effect: v.effect }))
        loading = was
        entryFrom = ""
        syncHex()
        return true
    }

    function open(entry, ctx) {
        if (tintPicker && (tintPicker.visible || tintPicker.previewCb)) tintPicker.reject()
        if (sourcePicker && (sourcePicker.visible || sourcePicker.previewCb)) sourcePicker.reject()
        if (peer && (peer.visible || peer.previewCb)) peer.reject()
        if (previewCb) {
            previewTick.stop()
            putBack()
            previewCb = null
            cb = null
        }
        picker.tintStack = !!(ctx && ctx.tintStack)
        picker.tintLayers = false
        tintInfo = ctx && ctx.tint ? ctx.tint : null
        tintModesOk = tintInfo !== null && !(ctx && ctx.layers === false)
        tintColourOpen = tintInfo !== null ? ({ entry: entry, ctx: ctx }) : null
        tintEdit = ({})
        if (!visible) picker.popupKind = single && !(ctx && ctx.tint && ctx.layers !== false && typeof ThemeBackend !== "undefined")
        picker.load(entry, ctx)
        openedText = skipUnchanged ? valueText(currentValue()) : ""
        if (tintModes) wireTintView()
        openedValue = filtersOnly ? JSON.stringify(currentValue()) : ""
        applyGlass()
        if (single) {
            sizeForMode()
            const at = ctx && ctx.at ? ctx.at : null
            const host = at && at.Window.window ? at.Window.window : transientParent
            if (at && host) {
                transientParent = host
                const p = at.mapToItem(null, at.width + Theme.gap(6), 0)
                const sw = Screen.desktopAvailableWidth, sh = Screen.desktopAvailableHeight
                x = Math.max(0, Math.min(host.x + p.x, sw > 0 ? sw - width : host.x + p.x))
                y = Math.max(0, Math.min(host.y + p.y, sh > 0 ? sh - height : host.y + p.y))
            }
            visible = true
            requestActivate()
            return
        }
        sizeForMode()
        visible = true
        requestActivate()
    }
    property bool userSized: false
    property bool settling: false
    Timer { id: settleEnd; interval: 300; onTriggered: picker.settling = false }
    readonly property real viewFloor: filtersOnly ? filterWindowNeeds : openMode === "layers" ? Theme.sp(620) : 0
    function filterRows(k) {
        return k === "tint" ? Theme.tintEndOptions.length
             : Theme.fillOptions(k).length + (k === "palette" || k === "posterize" || k === "dither" ? 1 : 0)
    }
    readonly property int filterRowsMost: Theme.filterNames.reduce((m, k) => Math.max(m, filterRows(k)), 0)
    readonly property real filterWindowNeeds: {
        const nl = Math.max(2, levers.length)
        const leverRows = nl * Theme.ctl(24) + (nl - 1) * Theme.gap(4)
        const right = Theme.ctl(28) + 2 * dialog.gap + leverRows + filterRowsMost * Theme.ctl(24) + Math.max(0, filterRowsMost - 1) * Theme.gap(2)
        const colour = 4 * Theme.ctl(22) + 3 * Theme.gap(4) + Theme.ctl(104) + 2 * Theme.ctl(14) + Theme.ctl(24) + 4 * dialog.gap
        const left = Theme.ctl(24) + Theme.gap(10) + colour + Theme.gap(6)
        return Math.ceil(chromeHeight + Math.max(right, left) + footer.height + dialog.gap + dialog.pad + dialog.padB)
    }
    property real fitted: -1
    function fitHeight() {
        const sh = Screen.desktopAvailableHeight > 0 ? Screen.desktopAvailableHeight - Theme.gap(24) : 100000
        fitted = Math.min(sh, Math.max(minimumHeight, Math.round(chromeHeight + dialog.fullHeight), Math.round(viewFloor)))
        height = fitted
    }
    readonly property string sizeMode: compact ? "tint" : showSources ? "layers" : "plain"
    readonly property string openMode: filtersOnly ? "filters" : !compact && canDye && (blendable || adaptable) ? "layers" : sizeMode
    function sizeForMode() {
        const all = typeof Settings !== "undefined" ? Settings.uiGet("colourPickerSize", null) : null
        const kept = all && typeof all === "object" && all[openMode] ? all[openMode] : null
        const sw = Screen.desktopAvailableWidth > 0 ? Screen.desktopAvailableWidth - Theme.gap(24) : 100000
        width = Math.min(sw, kept && kept.w > 0 ? Math.max(minimumWidth, kept.w)
                                                : Math.round(Theme.sp(openMode === "filters" ? 620 : openMode === "layers" ? 460 : 300)))
        userSized = !!(kept && kept.h > 0)
        settling = true; settleEnd.restart()
        if (userSized) height = Math.max(minimumHeight, kept.h)
        else fitHeight()
    }
    onWidthChanged: if (visible) sizeKeep.restart()
    onHeightChanged: {
        if (visible && Math.abs(height - fitted) > 1) userSized = true
        if (visible) sizeKeep.restart()
    }
    Timer {
        id: sizeKeep
        interval: 400
        onTriggered: {
            if (typeof Settings === "undefined") return
            const was = Settings.uiGet("colourPickerSize", null)
            const all = was && typeof was === "object" && was.w === undefined ? Object.assign({}, was) : ({})
            all[picker.openMode] = ({ w: Math.round(picker.width), h: picker.userSized ? Math.round(picker.height) : 0 })
            Settings.uiSet("colourPickerSize", all)
        }
    }
    onVisibleChanged: {
        Theme.previewing += visible ? 1 : -1
        if (!visible && single && cb) reject()
    }
    MouseArea {
        anchors.fill: parent
        z: 500
        visible: pickerMenu.visible
        onPressed: pickerMenu.close()
    }
    onActiveChanged: if (!active && pickerMenu.visible
                         && Date.now() - pickerMenu.openedAt > 200) pickerMenu.close()
    Connections {
        target: picker.visible ? picker.transientParent : null
        function onVisibleChanged() { if (!picker.transientParent.visible) picker.reject() }
    }

    ChoiceStrip {
        id: modeRow
        objectName: "pickerMode"
        parent: picker.titleTools
        anchors.verticalCenter: parent.verticalCenter
        visible: picker.canDye && !picker.compact && !picker.tintModes && (picker.blendable || picker.adaptable)
        model: ["simple", "advanced"]
        prefix: "pickerMode_"
        value: picker.advanced ? "advanced" : "simple"
        fontSize: 9
        rowHeight: Theme.ctl(18)
        onPicked: (choice) => picker.setAdvanced(choice === "advanced")
    }
    Item {
        id: body
        objectName: "pickerBody"
        parent: picker.body
        anchors.fill: parent

    Item {
        id: dialog
        objectName: "colourPickerDialog"
        anchors.fill: parent
        readonly property real pad: Theme.inset("tool", "top")
        readonly property real padB: Theme.inset("tool", "bottom")
        readonly property real gap: Theme.gap(6)
        readonly property real logicalWidth: body.width
        readonly property bool compact: body.width < Theme.sp(420)
        readonly property real bodyNeeds: Math.max(layerPane.implicitHeight,
            picker.showSources ? railRows.implicitHeight + Theme.gap(8) + railTools.implicitHeight : 0)
        readonly property real fullHeight: bodyNeeds + footer.height + gap + pad + padB
                                           + (picker.tintModes ? tintModeRow.height + gap : 0)
        onFullHeightChanged: if (picker.visible && !picker.userSized && (picker.settling || picker.tintLayers)) picker.fitHeight()

        Item {
            id: pickCol
            anchors.fill: parent
            anchors.leftMargin: Theme.inset("tool", "left"); anchors.rightMargin: Theme.inset("tool", "right")
            anchors.topMargin: dialog.pad; anchors.bottomMargin: dialog.padB

            ChoiceStrip {
                id: tintModeRow
                objectName: "pickerTintMode"
                anchors.top: parent.top
                anchors.left: parent.left; anchors.right: parent.right
                fill: true
                visible: picker.tintModes
                model: ["Colour", "Layers"]
                prefix: "pickerTintMode_"
                value: picker.tintLayers ? "Layers" : "Colour"
                onPicked: (choice) => picker.setTintMode(choice === "Layers")
            }
            Item {
                id: editorBody
                objectName: "pickerEditor"
                anchors.top: tintModeRow.visible ? tintModeRow.bottom : parent.top
                anchors.topMargin: tintModeRow.visible ? dialog.gap : 0
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.bottom: footer.top
                anchors.bottomMargin: dialog.gap
                readonly property real railW: picker.railW

                Item {
                    id: layerRail
                    objectName: "pickerLayers"
                    width: editorBody.railW
                    height: editorBody.height
                    visible: picker.showSources
                    Column {
                        id: railRows
                        anchors.top: parent.top
                        anchors.left: parent.left
                        anchors.right: parent.right
                        spacing: Theme.gap(2)
                        Repeater {
                            model: picker.layerCount
                            Item {
                                id: lrow
                                required property int index
                                readonly property int at: picker.layerCount - 1 - index
                                objectName: "pickerLayer_" + at
                                readonly property bool on: picker.layerAt === at
                                readonly property bool off: !picker.layerShown(at)
                                width: railRows.width
                                height: Theme.ctl(24)
                                Surface {
                                    anchors.fill: parent
                                    radius: Theme.radii.small
                                    role: lrow.on ? "selected" : (lrowMa.containsMouse ? "hover" : "")
                                }
                                EntryChip {
                                    id: lface
                                    anchors.left: parent.left; anchors.leftMargin: Theme.gap(3)
                                    anchors.verticalCenter: parent.verticalCenter
                                    width: Theme.ctl(26); height: Theme.ctl(16)
                                    entry: picker.overSample(lrow.on ? picker.layerValue() : picker.layers[lrow.at])
                                    under: lrow.at > 0 ? picker.layerEntries()[lrow.at - 1] : null
                                    fallback: picker.colour1
                                    opacity: lrow.off ? 0.25 : 1
                                }
                                InkText {
                                    anchors.left: lface.right; anchors.leftMargin: Theme.gap(5)
                                    anchors.right: lmute.left; anchors.rightMargin: Theme.gap(4)
                                    anchors.verticalCenter: parent.verticalCenter
                                    elide: Text.ElideRight
                                    text: Theme.sourceName(Theme.sourceOf(
                                        lrow.on ? picker.layerValue() : picker.layers[lrow.at]))
                                    ink: lrow.on ? "textOnSelected" : "textDim"
                                    opacity: lrow.off ? 0.4 : 1
                                    font { pixelSize: Theme.fs(10); family: Theme.fontFamily }
                                }
                                MouseArea {
                                    id: lrowMa
                                    anchors.fill: parent; hoverEnabled: true
                                    onClicked: picker.selectLayer(lrow.at)
                                }
                                Rectangle {
                                    id: lmute
                                    objectName: "pickerLayerMute_" + lrow.at
                                    visible: picker.layerCount > 1
                                    anchors.right: parent.right; anchors.rightMargin: Theme.gap(5)
                                    anchors.verticalCenter: parent.verticalCenter
                                    width: Theme.ctl(7); height: width; radius: width / 2
                                    color: lrow.off ? "transparent"
                                         : (picker.soloAt === lrow.at ? Theme.accent : Theme.textDim)
                                    border.color: Theme.border
                                    MouseArea {
                                        anchors.fill: parent; anchors.margins: -Theme.gap(4)
                                        onClicked: picker.toggleMute(lrow.at)
                                    }
                                }
                            }
                        }
                    }
                    EntryChip {
                        objectName: "pickerFilterPreview"
                        visible: picker.filtersOnly && picker.endEdit === null
                        anchors.top: railRows.bottom; anchors.topMargin: Theme.gap(10)
                        anchors.left: parent.left
                        width: parent.width
                        height: Math.max(0, Math.min(width, railTools.y - y - Theme.gap(6)))
                        entry: picker.overSample(picker.currentValue())
                        fallback: picker.colour1
                    }
                    Flickable {
                        id: filterColourHost
                        objectName: "pickerFilterColour"
                        visible: picker.filtersOnly && picker.endEdit !== null
                        anchors.top: railRows.bottom; anchors.topMargin: Theme.gap(10)
                        anchors.left: parent.left; anchors.right: parent.right
                        anchors.bottom: railTools.top; anchors.bottomMargin: Theme.gap(6)
                        contentWidth: width
                        contentHeight: colourBlock.implicitHeight
                        interactive: contentHeight > height + 0.5
                        boundsBehavior: Flickable.StopAtBounds
                        clip: interactive
                    }
                    Column {
                        id: railTools
                        anchors.bottom: parent.bottom
                        anchors.left: parent.left
                        anchors.right: parent.right
                        spacing: Theme.gap(2)
                    }
                }

                Flickable {
                    id: paneScroll
                    objectName: "pickerPaneScroll"
                    readonly property real ringRoom: Theme.focusRingOn ? Math.max(0, Theme.focusRingOffset + Theme.focusRingWidth) + 1 : 1
                    x: editorBody.railW + (picker.showSources ? Theme.gap(10) : 0) - ringRoom
                    width: parent.width - x + ringRoom
                    height: parent.height
                    contentWidth: width
                    contentHeight: layerPane.implicitHeight
                    interactive: contentHeight > height + 0.5
                    boundsBehavior: Flickable.StopAtBounds
                    clip: interactive
                    Column {
                        id: layerPane
                        x: paneScroll.ringRoom
                        width: paneScroll.width - 2 * paneScroll.ringRoom
                        spacing: dialog.gap

                                Surface {
                                    id: fillRow
                                    objectName: "pickerFill"
                                    width: parent.width
                                    height: Theme.ctl(28)
                                    radius: Theme.radii.small
                                    role: Theme.faceOf("button", fillMa.containsMouse, fillMa.pressed)
                                    borderWidth: 1
                                    borderRole: fillSelect.visible ? "accent"
                                              : fillMa.containsMouse ? "borderStrong" : "border"
                                    visible: picker.showSources
                                    readonly property int shift: Theme.pressShift(fillMa.pressed)
                                    EntryChip {
                                        id: fillFace
                                        anchors.left: parent.left; anchors.leftMargin: Theme.gap(5) + fillRow.shift
                                        anchors.verticalCenter: parent.verticalCenter
                                        width: Theme.ctl(34); height: Theme.ctl(18)
                                        entry: picker.layerValue()
                                        under: picker.layerAt > 0 ? picker.layerEntries()[picker.layerAt - 1] : null
                                        fallback: picker.colour1
                                    }
                                    InkText {
                                        objectName: "pickerFillName"
                                        anchors.left: fillFace.right; anchors.leftMargin: Theme.gap(8)
                                        anchors.right: fillCog.visible ? fillCog.left : fillArrow.left
                                        anchors.rightMargin: Theme.gap(8)
                                        anchors.verticalCenter: parent.verticalCenter
                                        anchors.verticalCenterOffset: fillRow.shift
                                        elide: Text.ElideRight
                                        text: Theme.sourceName(picker.sourceMode)
                                        ink: Theme.btnInk("text")
                                        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                                    }
                                    Text {
                                        id: fillArrow
                                        anchors.right: parent.right; anchors.rightMargin: Theme.gap(8) - fillRow.shift
                                        anchors.verticalCenter: parent.verticalCenter
                                        anchors.verticalCenterOffset: fillRow.shift
                                        text: Theme.mark("forward")
                                        color: Theme.textDim
                                        font { pixelSize: Theme.fs(13); family: Theme.fontFamily }
                                    }
                                    MouseArea {
                                        id: fillMa
                                        anchors.fill: parent; hoverEnabled: true
                                        onClicked: fillSelect.visible ? fillSelect.visible = false : fillSelect.openBeside()
                                    }
                                    Surface {
                                        id: fillCog
                                        objectName: "pickerFillSettings"
                                        visible: !picker.isFilterKind && Theme.fillOptions(picker.sourceMode).length > 0
                                        anchors.right: fillArrow.left; anchors.rightMargin: Theme.gap(6)
                                        anchors.verticalCenter: parent.verticalCenter
                                        width: Theme.ctl(22); height: Theme.ctl(20)
                                        radius: Theme.radii.small
                                        role: Theme.faceOf("button", cogMa.containsMouse, cogMa.pressed)
                                        borderWidth: 1
                                        borderRole: fillSettings.visible ? "accent"
                                                  : cogMa.containsMouse ? "borderStrong" : "border"
                                        Icon { anchors.centerIn: parent; name: "settings"; size: Theme.glyph(11)
                                               anchors.horizontalCenterOffset: Theme.pressShift(cogMa.pressed)
                                               anchors.verticalCenterOffset: Theme.pressShift(cogMa.pressed)
                                               ink: Theme.btnInk("textDim") }
                                        MouseArea {
                                            id: cogMa
                                            anchors.fill: parent; hoverEnabled: true
                                            onClicked: fillSettings.visible ? fillSettings.visible = false
                                                                            : fillSettings.openBeside()
                                        }
                                    }
                                }

                                Flow {
                                    id: palette
                                    objectName: "paletteStops"
                                    width: parent.width
                                    spacing: Theme.gap(4)
                                    visible: picker.advanced && !picker.isFilterKind && (picker.twoColours || (picker.tintable && picker.layerCount > 1))
                                    readonly property int tools: (picker.hasPalette && picker.stops.length < 6 ? 1 : 0)
                                                               + (picker.hasPalette && picker.editing >= 0 ? 3 : 0)
                                    readonly property real swatchW: Math.min(Theme.ctl(40),
                                        (width - tools * Theme.ctl(24) - Math.max(0, picker.colourCount + tools - 1) * spacing) / Math.max(1, picker.colourCount))
                                    component Swatch: Rectangle {
                                        id: swc
                                        property int at: -1
                                        property string tag: ""
                                        readonly property bool on: !picker.wholePart && picker.editing === at
                                        readonly property var ref: picker.refAt(at)
                                        readonly property var refTint: ref ? picker.tintById(ref.id) : null
                                        width: Math.max(parent.swatchW, chipRow.implicitWidth + Theme.gap(10)); height: Theme.ctl(24)
                                        radius: Theme.radii.small
                                        color: at < 0 ? picker.colour1 : picker.stopColour(at)
                                        border.color: on ? Theme.accent : Theme.border
                                        border.width: on ? 2 : 1
                                        Row {
                                            id: chipRow
                                            anchors.centerIn: parent
                                            spacing: Theme.gap(3)
                                            Text {
                                                anchors.verticalCenter: parent.verticalCenter
                                                text: swc.tag
                                                color: Theme.onFill(swc.color)
                                                font { pixelSize: Theme.fs(11); family: Theme.fontFamily; weight: Theme.weightMedium; capitalization: Theme.labelCaps }
                                            }
                                            Rectangle {
                                                anchors.verticalCenter: parent.verticalCenter
                                                visible: swc.refTint !== null
                                                width: 7; height: 7; radius: 3.5
                                                color: swc.refTint ? swc.refTint.colour : "transparent"
                                                border.width: 1; border.color: Theme.onFill(swc.color)
                                            }
                                        }
                                        MouseArea { anchors.fill: parent; onClicked: picker.target(parent.at) }
                                    }
                                    Rectangle {
                                        objectName: "chipAll"
                                        visible: picker.tintable
                                        width: allText.implicitWidth + Theme.gap(12); height: Theme.ctl(24)
                                        radius: Theme.radii.small
                                        color: Theme[Theme.faceOf("button", allMa.containsMouse, false)]
                                        border.color: picker.wholePart ? Theme.accent : Theme.border
                                        border.width: picker.wholePart ? 2 : 1
                                        InkText { id: allText; anchors.centerIn: parent; text: "All colours"; ink: Theme.btnInk("text")
                                                  font { pixelSize: Theme.fs(11); family: Theme.fontFamily; weight: Theme.weightMedium } }
                                        MouseArea { id: allMa; anchors.fill: parent; hoverEnabled: true; onClicked: picker.targetAll() }
                                    }
                                    Swatch { objectName: "chipBase"; visible: picker.hasBase; at: -1; tag: "base" }
                                    PushButton { objectName: "chipNatural"; visible: picker.hasPalette; height: Theme.ctl(24); fontSize: 10
                                                 label: "Natural"; active: picker.natural; onClicked: picker.setNatural() }
                                    Repeater {
                                        model: picker.stops.length
                                        Swatch { required property int index; objectName: "chip" + (index + 1); at: index; tag: String(index + 1) }
                                    }
                                    component Tool: GlyphKey { width: Theme.ctl(24); height: Theme.ctl(24) }
                                    Tool {
                                        objectName: "stopLeft"
                                        visible: picker.hasPalette && picker.editing >= 0
                                        enabled: picker.editing > 0
                                        glyph: "left"; onGo: picker.moveStop(-1)
                                    }
                                    Tool {
                                        objectName: "stopRight"
                                        visible: picker.hasPalette && picker.editing >= 0
                                        enabled: picker.editing >= 0 && picker.editing < picker.stops.length - 1
                                        glyph: "right"; onGo: picker.moveStop(1)
                                    }
                                    Tool { visible: picker.hasPalette && picker.stops.length < 6; glyph: "plus"; onGo: picker.addStop() }
                                    Tool { visible: picker.hasPalette && picker.editing >= 0; glyph: "minus"; onGo: picker.removeStop() }
                                }

                        Item {
                            id: colourSlot
                            width: parent.width
                            height: picker.filtersOnly ? 0 : colourBlock.implicitHeight
                            visible: height > 0
                        Column {
                            id: colourBlock
                            parent: picker.filtersOnly ? filterColourHost.contentItem : colourSlot
                            width: parent ? parent.width : 0
                            spacing: dialog.gap

                        Column {
                            objectName: "pickerOwn"
                            width: parent.width
                            visible: picker.ownChoice !== null
                            spacing: Theme.gap(4)
                            InkText { width: parent.width; wrapMode: Text.Wrap; ink: "textDim"
                                      text: picker.ownChoice ? picker.ownChoice.label : ""
                                      font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                            InkText { width: parent.width; wrapMode: Text.Wrap
                                      text: picker.ownChoice ? picker.ownChoice.value : ""
                                      font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                            Flow {
                                width: parent.width
                                spacing: Theme.gap(4)
                                Repeater {
                                    model: picker.ownChoice ? picker.ownChoice.options : []
                                    PushButton {
                                        required property int index
                                        required property var modelData
                                        objectName: "own:" + index
                                        height: Theme.ctl(22); fontSize: 10
                                        label: modelData
                                        active: picker.ownIndex === index
                                        onClicked: { picker.ownIndex = index; picker.livePreview() }
                                    }
                                }
                            }
                        }

                        Flow {
                            id: sourceRow
                            objectName: "pickerSource"
                            width: parent.width
                            spacing: Theme.gap(4)
                            visible: (!picker.isFilterKind || picker.endEdit !== null)
                                     && (tinting || picker.paletteKeys.length > 0 || (picker.roleable && !picker.wholePart && picker.editing < 0))
                            readonly property bool tinting: picker.tintable && (picker.needsColour || picker.pictureTintable)
                            readonly property string from: picker.wholePart ? picker.wholeTint : (picker.editRef ? String(picker.editRef.id) : "")
                            InkText { text: "Colour from"; ink: "textDim"; height: Theme.ctl(22); verticalAlignment: Text.AlignVCenter
                                      font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                            PushButton { objectName: "fromOwn"; height: Theme.ctl(22); fontSize: 10; label: "Own"
                                         active: sourceRow.from === "" && (picker.wholePart || picker.desktopNow === "") && picker.paletteKey === "" && !picker.roleNow
                                         onClicked: {
                                             if (picker.roleNow) picker.followRole("")
                                             if (picker.paletteKey !== "") picker.chooseKey("")
                                             if (picker.desktopNow !== "") { picker.desktopEntry = ""; picker.livePreview() }
                                             picker.followTint("")
                                         } }
                            Repeater {
                                model: sourceRow.tinting ? picker.tintsList() : []
                                PushButton {
                                    required property var modelData
                                    objectName: "from:" + modelData.name
                                    height: Theme.ctl(22); fontSize: 10
                                    label: modelData.name + "   "
                                    active: sourceRow.from === String(modelData.id) && picker.paletteKey === ""
                                    onClicked: picker.followTint(String(modelData.id))
                                    Rectangle { anchors.right: parent.right; anchors.rightMargin: Theme.gap(5); anchors.verticalCenter: parent.verticalCenter
                                                width: Theme.ctl(10); height: Theme.ctl(10); radius: 2
                                                color: parent.modelData.colour; border.width: 1; border.color: Theme.border }
                                }
                            }
                            PushButton {
                                id: roleHead
                                objectName: "fromRole"
                                visible: picker.roleable && !picker.wholePart && picker.editing < 0
                                height: Theme.ctl(22); fontSize: 10
                                active: picker.roleNow
                                label: active ? E.roleLabel(picker.layerRole) : "Role"; caret: true
                                onClicked: {
                                    const p = roleHead.mapToItem(null, 0, roleHead.height + 2)
                                    pickerMenu.openAt(picker, p.x, p.y, picker.roleChoices(), roleHead)
                                }
                            }
                            PushButton {
                                id: pkHead
                                objectName: "paletteKey"
                                visible: picker.paletteKeys.length > 0 && !picker.wholePart && picker.editing < 0
                                height: Theme.ctl(22); fontSize: 10
                                active: picker.paletteKey !== ""
                                label: active ? picker.paletteKey : "Palette"; caret: true
                                onClicked: {
                                    const p = pkHead.mapToItem(null, 0, pkHead.height + 2)
                                    pickerMenu.openAt(picker, p.x, p.y, picker.keyChoices(), pkHead)
                                }
                            }
                            PushButton {
                                id: fromDesktop
                                objectName: "fromDesktop"
                                visible: sourceRow.tinting && !picker.wholePart && !picker.pictureTintable && picker.editing < 0
                                height: Theme.ctl(22); fontSize: 10
                                active: picker.desktopNow !== "" && picker.paletteKey === ""
                                label: active ? Theme.desktopWords(picker.desktopNow).replace(/^d/, "D") : "Desktop"; caret: true
                                onClicked: {
                                    const p = fromDesktop.mapToItem(null, 0, fromDesktop.height + 2)
                                    pickerMenu.openAt(picker, p.x, p.y, swatchShelf.desktopSwatches.map(d => ({
                                        label: d.name, entry: d.entry,
                                        check: Theme.desktopWords(d.entry) === Theme.desktopWords(picker.desktopNow),
                                        act: () => picker.followDesktop(d.entry) })), fromDesktop)
                                }
                            }
                            Rectangle {
                                id: sourceSwatch
                                objectName: "sourceSwatch"
                                readonly property bool editable: picker.source.editable
                                width: Theme.ctl(22); height: Theme.ctl(22); radius: Theme.radii.small
                                color: picker.source.colour
                                border.width: editable && swMa.containsMouse ? 2 : 1
                                border.color: editable && swMa.containsMouse ? Theme.borderStrong : Theme.border
                                MouseArea { id: swMa; anchors.fill: parent; enabled: sourceSwatch.editable; hoverEnabled: true
                                            cursorShape: sourceSwatch.editable ? Qt.PointingHandCursor : Qt.ArrowCursor
                                            onClicked: picker.editSource(sourceSwatch) }
                            }
                            PushButton { objectName: "fromNew"; visible: sourceRow.tinting; height: Theme.ctl(22); fontSize: 10; label: "New tint…"
                                         onClicked: picker.followTint(ThemeBackend.addTint(picker.pictureTintable && picker.pictureFrom.length
                                                                                           ? picker.pictureFrom : picker.current.toString(), "")) }
                        }
                        Row {
                            id: tintLayersRow
                            objectName: "pickerTintLayers"
                            readonly property var t: picker.editRef && !picker.wholePart && picker.editing < 0 && !picker.tintStack
                                                     ? picker.tintById(String(picker.editRef.id)) : null
                            readonly property bool on: !picker.editRef || picker.editRef.layers !== false
                            visible: t !== null && t.layers !== undefined && t.layers.length > 0
                            spacing: Theme.gap(4)
                            InkText { text: "Tint layers"; ink: "textDim"; height: Theme.ctl(22); verticalAlignment: Text.AlignVCenter
                                      font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                            PushButton { objectName: "tintLayersOn"; height: Theme.ctl(22); fontSize: 10; label: "On"
                                         active: tintLayersRow.on; onClicked: picker.placeLayers(true) }
                            PushButton { objectName: "tintLayersOff"; height: Theme.ctl(22); fontSize: 10; label: "Off"
                                         active: !tintLayersRow.on; onClicked: picker.placeLayers(false) }
                        }
                        Column {
                            objectName: "pickerTinted"
                            width: parent.width
                            spacing: Theme.gap(6)
                            visible: picker.tintable && (picker.needsColour || picker.pictureTintable) && !picker.ownControls
                                     && (picker.editRef !== null || picker.wholeTint.length > 0)
                            Row {
                                spacing: Theme.gap(6)
                                readonly property var t: picker.tintById(picker.wholePart ? picker.wholeTint : (picker.editRef ? picker.editRef.id : ""))
                                Rectangle { anchors.verticalCenter: parent.verticalCenter; width: Theme.ctl(22); height: Theme.ctl(22); radius: Theme.radii.small
                                            color: parent.t ? parent.t.colour : "transparent"; border.width: 1; border.color: Theme.border }
                                InkText { anchors.verticalCenter: parent.verticalCenter; text: parent.t ? parent.t.name : ""; ink: "text"
                                          font { pixelSize: Theme.fs(12); family: Theme.fontFamily; weight: Theme.weightMedium } }
                                InkText { anchors.verticalCenter: parent.verticalCenter; text: parent.t ? parent.t.colour : ""; ink: "textDim"
                                          font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                                PushButton { objectName: "editTint"; anchors.verticalCenter: parent.verticalCenter; height: Theme.ctl(22); fontSize: 10
                                             label: "Edit tint…"; onClicked: picker.editTint(String(parent.t.id), this) }
                            }
                            Repeater {
                                model: picker.editRef === null || picker.wholePart ? [] : (picker.editRef.dc !== undefined
                                       ? [{ k: "l", t: "Lightness", f: -0.6, to: 0.6, st: 0.01 }, { k: "dc", t: "Saturation", f: -0.2, to: 0.2, st: 0.002 }]
                                       : [{ k: "l", t: "Lightness", f: -0.6, to: 0.6, st: 0.01 }, { k: "c", t: "Saturation", f: 0, to: 3, st: 0.02 },
                                          { k: "h", t: "Hue shift", f: -180, to: 180, st: 1 }])
                                Row {
                                    required property var modelData
                                    objectName: "tintOffset:" + modelData.k
                                    width: parent.width
                                    height: Theme.ctl(22)
                                    spacing: Theme.gap(6)
                                    readonly property real v: Number(picker.editRef[modelData.k] !== undefined ? picker.editRef[modelData.k]
                                                                     : (modelData.k === "c" ? 1 : 0))
                                    InkText { width: Theme.sp(70); anchors.verticalCenter: parent.verticalCenter; text: parent.modelData.t; ink: "textDim"
                                              font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                                    MSlider { width: parent.width - Theme.sp(70) - Theme.sp(48) - 2 * Theme.gap(6); anchors.verticalCenter: parent.verticalCenter
                                              from: parent.modelData.f; to: parent.modelData.to; step: parent.modelData.st; value: parent.v
                                              rest: parent.modelData.k === "c" ? 1 : 0
                                              onLiveChanged: if (dragging) picker.setOffset(parent.modelData.k, live)
                                              onCommitted: (x) => picker.setOffset(parent.modelData.k, x) }
                                    InkText { width: Theme.sp(48); anchors.verticalCenter: parent.verticalCenter; horizontalAlignment: Text.AlignRight; ink: "text"
                                              text: parent.modelData.k === "c" ? "×" + parent.v.toFixed(2)
                                                    : parent.modelData.k === "h" ? (parent.v >= 0 ? "+" : "") + Math.round(parent.v) + "°"
                                                    : (parent.v >= 0 ? "+" : "") + parent.v.toFixed(parent.modelData.k === "dc" ? 3 : 2)
                                              font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                                }
                            }
                            Row {
                                objectName: "tintResult"
                                visible: !picker.wholePart
                                spacing: Theme.gap(6)
                                Rectangle { anchors.verticalCenter: parent.verticalCenter; width: Theme.ctl(40); height: Theme.ctl(22); radius: Theme.radii.small
                                            color: picker.current; border.width: 1; border.color: Theme.border }
                                InkText { anchors.verticalCenter: parent.verticalCenter; text: picker.current.toString(); ink: "textDim"
                                          font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                            }
                        }
                        Column {
                            id: picCol
                            objectName: "pickerPictureColour"
                            width: parent.width
                            spacing: Theme.gap(6)
                            visible: picker.pictureTintable && picker.editRef !== null && !picker.wholePart
                            property bool picking: false
                            onVisibleChanged: if (!visible) picking = false
                            Row {
                                width: parent.width
                                height: Theme.ctl(22)
                                spacing: Theme.gap(6)
                                InkText { width: Theme.sp(70); anchors.verticalCenter: parent.verticalCenter; text: "Colour"; ink: "textDim"
                                          font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                                Rectangle { objectName: "pictureFromSwatch"; anchors.verticalCenter: parent.verticalCenter
                                            width: Theme.ctl(40); height: Theme.ctl(22); radius: Theme.radii.small
                                            color: picker.pictureFrom.length ? picker.pictureFrom : "transparent"
                                            border.width: 1; border.color: Theme.border }
                                InkText { anchors.verticalCenter: parent.verticalCenter; text: picker.pictureFrom; ink: "textDim"
                                          font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                                PushButton { objectName: "pictureFromPick"; anchors.verticalCenter: parent.verticalCenter
                                             height: Theme.ctl(22); fontSize: 10; label: "Pick"
                                             active: picCol.picking; onClicked: picCol.picking = !picCol.picking }
                            }
                            Surface {
                                objectName: "pictureFromSample"
                                visible: picCol.picking
                                width: parent.width
                                height: Theme.ctl(96)
                                role: "input"; borderRole: "border"; borderWidth: 1
                                radius: Theme.radii.small
                                clip: true
                                Image {
                                    id: sample
                                    anchors.fill: parent
                                    anchors.margins: Theme.gap(3)
                                    fillMode: Image.PreserveAspectFit
                                    smooth: false
                                    asynchronous: true
                                    source: picCol.picking && typeof ThemeBackend !== "undefined" ? ThemeBackend.picture(picker.stSrc, 2) : ""
                                }
                                MouseArea {
                                    anchors.fill: parent
                                    cursorShape: Qt.CrossCursor
                                    enabled: sample.status === Image.Ready
                                    onClicked: (m) => {
                                        const p = mapToItem(sample, m.x, m.y)
                                        const fx = (p.x - (sample.width - sample.paintedWidth) / 2) / sample.paintedWidth
                                        const fy = (p.y - (sample.height - sample.paintedHeight) / 2) / sample.paintedHeight
                                        if (fx < 0 || fx > 1 || fy < 0 || fy > 1) return
                                        const c = ThemeBackend.pictureColour(picker.stSrc, fx, fy)
                                        if (!c.length) return
                                        picker.setPictureColour(c, String(picker.editRef.id))
                                        picCol.picking = false
                                    }
                                }
                            }
                            Row {
                                objectName: "pictureRange"
                                width: parent.width
                                height: Theme.ctl(22)
                                spacing: Theme.gap(6)
                                InkText { width: Theme.sp(70); anchors.verticalCenter: parent.verticalCenter; text: "Range"; ink: "textDim"
                                          font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                                MSlider { width: parent.width - Theme.sp(70) - Theme.sp(48) - 2 * Theme.gap(6); anchors.verticalCenter: parent.verticalCenter
                                          from: 0.05; to: 1; step: 0.01; value: picker.pictureRange
                                          onLiveChanged: if (dragging) picker.setOption("range", live)
                                          onCommitted: (x) => picker.setOption("range", x) }
                                InkText { width: Theme.sp(48); anchors.verticalCenter: parent.verticalCenter; horizontalAlignment: Text.AlignRight; ink: "text"
                                          text: picker.pictureRange.toFixed(2)
                                          font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                            }
                        }
                        Rectangle {
                            id: svBox
                            objectName: "saturationValue"
                            visible: picker.needsColour && picker.ownControls
                            width: parent.width
                            height: Theme.ctl(dialog.compact ? 72 : 104)
                            radius: Theme.radii.small
                            color: Qt.hsva(picker.hue, 1, 1, 1)
                            Rectangle {
                                anchors.fill: parent
                                radius: parent.radius
                                gradient: Gradient {
                                    orientation: Gradient.Horizontal
                                    GradientStop { position: 0.0; color: "#ffffff" }
                                    GradientStop { position: 1.0; color: "transparent" }
                                }
                            }
                            Rectangle {
                                anchors.fill: parent
                                radius: parent.radius
                                gradient: Gradient {
                                    GradientStop { position: 0.0; color: "transparent" }
                                    GradientStop { position: 1.0; color: "#000000" }
                                }
                            }
                            Rectangle {
                                x: picker.sat * parent.width - 6
                                y: (1 - picker.val) * parent.height - 6
                                width: Theme.ctl(12); height: Theme.ctl(12); radius: 6
                                color: "transparent"
                                border.color: picker.val > 0.6 && picker.sat < 0.5 ? "#000000" : "#ffffff"
                                border.width: 2
                            }
                            MouseArea {
                                anchors.fill: parent
                                function pick(m) {
                                    picker.sat = Math.max(0, Math.min(1, m.x / width))
                                    picker.val = Math.max(0, Math.min(1, 1 - m.y / height))
                                    picker.fromLever()
                                }
                                onPressed: (m) => pick(m)
                                onPositionChanged: (m) => { if (pressed) pick(m) }
                            }
                        }

                        Rectangle {
                            objectName: "hueStrip"
                            visible: picker.needsColour && picker.ownControls
                            width: parent.width
                            height: Theme.ctl(14)
                            radius: Theme.radii.small
                            gradient: Gradient {
                                orientation: Gradient.Horizontal
                                GradientStop { position: 0/6;   color: "#ff0000" }
                                GradientStop { position: 1/6;   color: "#ffff00" }
                                GradientStop { position: 2/6;   color: "#00ff00" }
                                GradientStop { position: 3/6;   color: "#00ffff" }
                                GradientStop { position: 4/6;   color: "#0000ff" }
                                GradientStop { position: 5/6;   color: "#ff00ff" }
                                GradientStop { position: 1.0;   color: "#ff0000" }
                            }
                            Rectangle {
                                x: picker.hue * parent.width - 2
                                width: 4; height: parent.height
                                color: "transparent"
                                border.color: "#ffffff"; border.width: 1.5
                            }
                            MouseArea {
                                anchors.fill: parent
                                function pick(m) {
                                    picker.hue = Math.max(0, Math.min(0.999, m.x / width))
                                    picker.fromLever()
                                }
                                onPressed: (m) => pick(m)
                                onPositionChanged: (m) => { if (pressed) pick(m) }
                            }
                        }

                        Item {
                            objectName: "alphaStrip"
                            visible: picker.needsColour && picker.ownControls
                            width: parent.width
                            height: Theme.ctl(14)
                            InkText {
                                id: alphaPct
                                anchors.right: parent.right
                                anchors.verticalCenter: parent.verticalCenter
                                text: Math.round(picker.alpha * 100) + "%"
                                ink: "textDim"
                                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                            }
                            Checker { anchors.fill: parent; anchors.rightMargin: alphaPct.width + Theme.gap(8) }
                            Rectangle {
                                id: alphaBar
                                anchors.fill: parent
                                anchors.rightMargin: alphaPct.width + Theme.gap(8)
                                radius: Theme.radii.small
                                gradient: Gradient {
                                    orientation: Gradient.Horizontal
                                    GradientStop { position: 0.0; color: Qt.rgba(picker.opaque.r, picker.opaque.g, picker.opaque.b, 0) }
                                    GradientStop { position: 1.0; color: Qt.rgba(picker.opaque.r, picker.opaque.g, picker.opaque.b, 1) }
                                }
                            }
                            Rectangle {
                                x: alphaBar.x + picker.alpha * alphaBar.width - 2
                                width: 4; height: parent.height
                                color: "transparent"
                                border.color: "#ffffff"; border.width: 1.5
                            }
                            MouseArea {
                                anchors.fill: alphaBar
                                function pick(m) {
                                    picker.alpha = Math.max(0, Math.min(1, m.x / width))
                                    picker.fromLever()
                                }
                                onPressed: (m) => pick(m)
                                onPositionChanged: (m) => { if (pressed) pick(m) }
                            }
                        }
                        InputField {
                            textInput: hexInput
                            visible: picker.needsColour && picker.ownControls
                            width: parent.width
                            height: Theme.ctl(24)
                            radius: Theme.radii.medium
                            TextInput {
                                id: hexInput
                                objectName: "pickerCode"
                                anchors.fill: parent
                                anchors.leftMargin: Theme.gap(8); anchors.rightMargin: Theme.gap(8)
                                verticalAlignment: TextInput.AlignVCenter
                                color: Theme.text
                                font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                                clip: true
                                selectByMouse: true
                                onTextChanged: if (hexInput.activeFocus && !picker.loading && hexInput.text !== picker.hexOf(picker.current)
                                                   && picker.applyText(hexInput.text)) picker.livePreview()
                                onEditingFinished: {
                                    if (picker.loading) return
                                    if (picker.applyText(text)) { picker.syncHex(true); picker.livePreview() }
                                    else picker.syncHex()
                                }
                                Keys.onReturnPressed: picker.accept()
                                Keys.onEscapePressed: picker.reject()
                            }
                        }

                        Column {
                            id: tintInfoCol
                            objectName: "pickerTintInfo"
                            width: parent.width
                            spacing: Theme.gap(4)
                            visible: picker.single && picker.tintInfo !== null
                            readonly property var live: picker.tintInfo ? picker.tintById(picker.tintInfo.id) : null
                            InkText { text: tintInfoCol.live ? tintInfoCol.live.name : ""; ink: "text"
                                      font { pixelSize: Theme.fs(12); family: Theme.fontFamily; weight: Theme.weightMedium } }
                            TintShiftRows { width: parent.width; controlWidth: Theme.sp(110); menu: pickerMenu
                                            tint: Object.assign({}, tintInfoCol.live || ({}), picker.tintEdit.shift ? ({ shift: picker.tintEdit.shift }) : ({}))
                                            write: picker.tintModes ? (sh) => ThemeBackend.previewTintEdit(String(picker.tintInfo.id), picker.tintEditWith("shift", sh)) : null
                                            visible: !picker.tintLayers }
                            Loader {
                                width: parent.width
                                active: picker.tintLayers
                                visible: active
                                sourceComponent: TintLayerRows {
                                    tint: Object.assign({}, tintInfoCol.live || ({}), picker.tintEdit)
                                    controlWidth: Theme.sp(190)
                                    write: (k, v) => { picker.tintEditWith(k, v); if (picker.previewCb) picker.sendPreview(picker.previewValue()) }
                                }
                            }
                        }
                        Column {
                            id: tintDesktop
                            objectName: "pickerDesktopColours"
                            width: parent.width
                            spacing: Theme.gap(4)
                            visible: tintInfoCol.visible && !picker.tintLayers
                            readonly property string following: {
                                const v = picker.currentValue()
                                const s = typeof v === "string" ? v : (v && typeof v.colour === "string" ? v.colour : "")
                                return !Theme.isSystem(s) ? "" : s.startsWith("system:") ? s.slice(7) : "accent"
                            }
                            InkText {
                                text: "desktop"
                                ink: "textFaint"
                                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                            }
                            Grid {
                                id: tintDesktopGrid
                                width: parent.width
                                columns: 3
                                columnSpacing: Theme.gap(4); rowSpacing: Theme.gap(4)
                                Repeater {
                                    model: tintDesktop.visible ? swatchShelf.desktopSwatches : []
                                    Item {
                                        id: tdsw
                                        required property var modelData
                                        readonly property string role: modelData.entry.startsWith("system:") ? modelData.entry.slice(7) : "accent"
                                        readonly property bool current: tintDesktop.following === role
                                        objectName: "pickerDesktop_" + modelData.name
                                        width: (tintDesktopGrid.width - (tintDesktopGrid.columns - 1) * tintDesktopGrid.columnSpacing) / tintDesktopGrid.columns
                                        height: Theme.ctl(22) + Theme.fs(12) + Theme.gap(2)
                                        Item {
                                            id: tdswFace
                                            anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
                                            height: Theme.ctl(22)
                                            Checker { anchors.fill: parent }
                                            EntryChip { anchors.fill: parent; entry: tdsw.modelData.entry }
                                            Rectangle {
                                                anchors.fill: parent
                                                color: "transparent"; radius: Theme.radii.small
                                                border.width: tdsw.current ? 2 : 1
                                                border.color: tdsw.current ? Theme.text : tdswMa.containsMouse ? Theme.accent : Theme.border
                                            }
                                            MouseArea {
                                                id: tdswMa
                                                anchors.fill: parent; hoverEnabled: true
                                                onClicked: picker.applySwatch("", tdsw.modelData.entry, false)
                                            }
                                        }
                                        InkText {
                                            anchors.top: tdswFace.bottom; anchors.topMargin: 1
                                            width: parent.width
                                            elide: Text.ElideRight
                                            horizontalAlignment: Text.AlignHCenter
                                            text: tdsw.modelData.name
                                            ink: tdsw.current ? "text" : "textDim"
                                            font { pixelSize: Theme.fs(10); family: Theme.fontFamily }
                                        }
                                    }
                                }
                            }
                        }
                        }
                        }
                        EntryChip {
                            width: parent.width; height: Theme.ctl(100)
                            visible: !picker.needsColour && !picker.filtersOnly
                            entry: picker.overSample(picker.currentValue())
                            fallback: picker.colour1
                        }

                        Row {
                            width: parent.width
                            spacing: Theme.gap(8)
                            visible: (picker.blendable || picker.adaptable) && Theme.fillImage(picker.sourceMode)
                            PushButton {
                                width: Theme.ctl(80)
                                label: "Choose…"
                                onClicked: Portal.openFile("picker-image", "Choose image", "Images",
                                                           ["*.png", "*.jpg", "*.jpeg", "*.webp", "*.bmp", "*.gif", "*.svg", "*.svgz"], false)
                            }
                            InkText {
                                font.capitalization: Theme.contentCaps
                                anchors.verticalCenter: parent.verticalCenter
                                width: parent.width - Theme.ctl(80) - Theme.gap(8)
                                elide: Text.ElideMiddle
                                text: picker.stSrc.length > 0 ? decodeURIComponent(picker.stSrc.split("/").pop()) : ""
                                ink: "textDim"
                                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                            }
                        }
                        Connections {
                            target: typeof Portal !== "undefined" ? Portal : null
                            function onPicked(tag, paths) {
                                if (tag !== "picker-image" || paths.length === 0) return
                                const p = String(paths[0])
                                picker.stSrc = p.startsWith("file:") ? p : WindowCtl.fileUrl(p)
                                picker.livePreview()
                            }
                        }

                        Column {
                            id: leverCol
                            width: parent.width
                            spacing: Theme.gap(4)
                            visible: picker.showSources && picker.levers.length > 0
                            Repeater {
                                model: picker.levers
                                Item {
                                    id: stRow
                                    required property var modelData
                                    objectName: "pickerLever_" + modelData.key
                                    readonly property real amount: modelData.inverse ? 1 / picker[modelData.key] : picker[modelData.key]
                                    function apply(v) { picker[modelData.key] = modelData.inverse ? 1 / v : v; picker.livePreview() }
                                    width: parent.width
                                    height: Theme.ctl(24)
                                    InkText {
                                        id: stName
                                        anchors.verticalCenter: parent.verticalCenter
                                        anchors.left: parent.left
                                        width: picker.rowLabelWidth
                                        text: stRow.modelData.label
                                        ink: "textDim"
                                        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                                    }
                                    InkText {
                                        id: stVal
                                        anchors.verticalCenter: parent.verticalCenter
                                        anchors.right: parent.right
                                        width: Theme.gap(34)
                                        horizontalAlignment: Text.AlignRight
                                        text: stRow.modelData.key === "stSpeed" && stRow.amount === 0 ? "still"
                                            : stRow.modelData.key === "stAngle" ? Math.round(stRow.amount) + "°"
                                            : stRow.modelData.key === "stSpeed" ? String(Number(stRow.amount.toFixed(3))) : stRow.amount.toFixed(2)
                                        ink: "textDim"
                                        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                                    }
                                    MSlider {
                                        anchors.verticalCenter: parent.verticalCenter
                                        anchors.left: stName.right
                                        anchors.leftMargin: Theme.gap(8)
                                        anchors.right: stVal.left
                                        anchors.rightMargin: Theme.gap(8)
                                        from: stRow.modelData.from
                                        to: stRow.modelData.to
                                        step: stRow.modelData.step
                                        value: stRow.amount
                                        onLiveChanged: stRow.apply(live)
                                        onCommitted: (v) => stRow.apply(v)
                                    }
                                }
                            }
                        }

                        FillOptionRows {
                            objectName: "pickerFilterOptions"
                            width: parent.width
                            visible: picker.isFilterKind && options.length > 0
                            editor: picker
                            labelWidth: picker.rowLabelWidth
                            valueWidth: Theme.gap(34)
                            menu: pickerMenu
                        }

                        Item {
                            objectName: "pickerSpace"
                            width: parent.width
                            height: Math.max(Theme.ctl(24), spStrip.implicitHeight)
                            visible: picker.advanced && picker.styled && !(picker.sourceMode === "image" && picker.imageFit === 5)
                            InkText {
                                id: spName
                                anchors.verticalCenter: parent.verticalCenter
                                width: Theme.gap(50)
                                text: "space"
                                ink: "textDim"
                                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                            }
                            ChoiceStrip {
                                id: spStrip
                                anchors.left: spName.right
                                anchors.leftMargin: Theme.gap(8)
                                anchors.right: parent.right
                                anchors.verticalCenter: parent.verticalCenter
                                fill: true
                                fontSize: 9
                                model: Theme.fillSpaces
                                prefix: "pickerSpace_"
                                value: picker.layerSpace
                                onPicked: (choice) => { picker.layerSpace = choice; picker.livePreview() }
                            }
                        }

                        Row {
                            objectName: "pickerLayerOpacity"
                            visible: picker.tintLayers
                            width: parent.width
                            height: Theme.ctl(22)
                            spacing: Theme.gap(6)
                            InkText { width: Theme.sp(70); anchors.verticalCenter: parent.verticalCenter; text: "Opacity"; ink: "textDim"
                                      font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                            MSlider { objectName: "pickerLayerOpacitySlider"
                                      width: parent.width - Theme.sp(70) - Theme.sp(48) - 2 * Theme.gap(6); anchors.verticalCenter: parent.verticalCenter
                                      from: 0; to: 1; step: 0.01; value: picker.layerOpacity; rest: 1
                                      onLiveChanged: if (dragging) { picker.layerOpacity = live; picker.livePreview() }
                                      onCommitted: (x) => { picker.layerOpacity = x; picker.livePreview() } }
                            InkText { width: Theme.sp(48); anchors.verticalCenter: parent.verticalCenter; horizontalAlignment: Text.AlignRight; ink: "text"
                                      text: picker.layerOpacity.toFixed(2)
                                      font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                        }

                        Item {
                            objectName: "pickerMask"
                            width: parent.width
                            height: Math.max(Theme.ctl(24), mkStrip.implicitHeight)
                            visible: picker.advanced && picker.showSources && !picker.filtersOnly
                            InkText {
                                id: mkName
                                anchors.verticalCenter: parent.verticalCenter
                                width: Theme.gap(50)
                                text: "mask"
                                ink: "textDim"
                                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                            }
                            ChoiceStrip {
                                id: mkStrip
                                anchors.left: mkName.right
                                anchors.leftMargin: Theme.gap(8)
                                anchors.right: parent.right
                                anchors.verticalCenter: parent.verticalCenter
                                fill: true
                                fontSize: 9
                                model: Theme.maskModes
                                prefix: "pickerMask_"
                                value: picker.layerMask
                                onPicked: (choice) => { picker.layerMask = choice; picker.livePreview() }
                            }
                        }

                        Item {
                            objectName: "pickerBlends"
                            width: parent.width
                            height: Theme.ctl(24)
                            visible: (picker.blendable || picker.layerAt > 0) && !picker.isFilterKind
                            InkText {
                                id: blName
                                anchors.verticalCenter: parent.verticalCenter
                                width: Theme.gap(50)
                                text: "blend"
                                ink: "textDim"
                                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                            }
                            Surface {
                                objectName: "pickerBlendSelect"
                                anchors.left: blName.right
                                anchors.leftMargin: Theme.gap(8)
                                anchors.right: parent.right
                                anchors.verticalCenter: parent.verticalCenter
                                height: Theme.ctl(20)
                                radius: Theme.radii.small
                                role: "input"
                                borderWidth: 1
                                borderRole: blMa.containsMouse ? "accent" : "border"
                                InkText {
                                    anchors.left: parent.left; anchors.leftMargin: Theme.gap(8)
                                    anchors.right: blArrow.left; anchors.rightMargin: Theme.gap(4)
                                    anchors.verticalCenter: parent.verticalCenter
                                    elide: Text.ElideRight
                                    text: picker.blendMode
                                    ink: "text"
                                    font { pixelSize: Theme.fs(10); family: Theme.fontFamily }
                                }
                                Caret {
                                    id: blArrow
                                    anchors.right: parent.right; anchors.rightMargin: Theme.gap(6)
                                    anchors.verticalCenter: parent.verticalCenter
                                    ink: "textDim"; fontSize: 10
                                }
                                MouseArea {
                                    id: blMa
                                    anchors.fill: parent; hoverEnabled: true
                                    onClicked: {
                                        const p = blMa.mapToItem(null, 0, parent.height + 2)
                                        pickerMenu.openAt(picker, p.x, p.y, picker.blendChoices.map(m =>
                                            ({ label: m, act: () => { picker.blendMode = m; picker.livePreview() } })))
                                    }
                                }
                            }
                        }



        
                    }
                }
            }

            Row {
                id: footer
                objectName: "pickerFooter"
                anchors.bottom: parent.bottom
                anchors.left: parent.left
                anchors.right: parent.right
                spacing: dialog.gap
            Row {
                id: railKeys
                objectName: "pickerLayerTools"
                visible: picker.showSources
                width: visible ? editorBody.railW : 0
                spacing: Theme.gap(3)
                component LTool: GlyphKey { width: (railKeys.width - Theme.gap(12)) / 5 }
                LTool { objectName: "pickerLayerAdd"; glyph: "plus"; onGo: picker.addLayer() }
                LTool { objectName: "pickerLayerDrop"; glyph: "minus"
                        on: picker.layerCount > 1; onGo: picker.removeLayer() }
                LTool { objectName: "pickerLayerUp"; glyph: "up"
                        on: picker.layerAt < picker.layerCount - 1; onGo: picker.moveLayer(1) }
                LTool { objectName: "pickerLayerDown"; glyph: "down"
                        on: picker.layerAt > 0; onGo: picker.moveLayer(-1) }
                LTool { objectName: "pickerLayerSolo"; glyph: "solo"
                        on: picker.soloAt === picker.layerAt; onGo: picker.toggleSolo() }
            }
            Item {
                width: parent.width - actions.width - railKeys.width - dialog.gap * (railKeys.visible ? 2 : 1)
                height: Theme.btnH
                InkText {
                    objectName: "pickerCost"
                    x: picker.showSources ? Theme.gap(10) - dialog.gap : 0
                    anchors.verticalCenter: parent.verticalCenter
                    visible: picker.showSources && picker.layerCount > 1
                    text: Theme.stackPasses(picker.currentValue()) + " passes"
                    ink: "textFaint"
                    font { pixelSize: Theme.fs(10); family: Theme.fontFamily }
                }
            }
            Row {
                id: actions
                spacing: Theme.gap(4)
                component Half: Rectangle {
                    property string tipText
                    width: Theme.ctl(18); height: parent.height
                    HoverHandler { id: halfHover; onHoveredChanged: hovered ? Tip.later(parent, () => Tip.show(parent.tipText, parent, parent.Window.window)) : (Tip.cancel(parent), Tip.hide(parent)) }
                }
                component CodeTool: GlyphKey { width: Math.round(Theme.btnH * 1.15) }
                CodeTool { objectName: "pickerCopy"; glyph: "copy"; tip: "Copy colour"; onGo: picker.copyEntry() }
                CodeTool { objectName: "pickerPaste"; glyph: "paste"; tip: "Paste colour"; onGo: picker.pasteEntry() }
                CodeTool {
                    id: swatchKey
                    objectName: "pickerSwatches"
                    visible: !picker.single
                    glyph: "swatches"; tip: "Swatches"
                    onGo: swatchShelf.openBeside(swatchKey)
                }
                Item {
                    objectName: "pickerCompare"
                    visible: picker.needsColour
                    width: Theme.ctl(36); height: Theme.btnH
                    Checker { anchors.fill: parent }
                    Row {
                        anchors.fill: parent
                        Half {
                            objectName: "pickerBefore"; tipText: "Original"; color: picker.original
                            MouseArea {
                                anchors.fill: parent
                                onPressed: { Tip.hide(parent); picker.comparing = true }
                                onReleased: picker.comparing = false
                                onCanceled: picker.comparing = false
                            }
                        }
                        Half { objectName: "pickerAfter"; tipText: "New"; color: picker.current }
                    }
                    Rectangle {
                        anchors.fill: parent
                        color: "transparent"; radius: Theme.radii.small
                        border.color: Theme.borderStrong
                    }
                }
                PushButton {
                    objectName: "pickerAccept"
                    width: Theme.ctl(44)
                    label: "OK"; accent: true; fontSize: 12
                    onClicked: picker.accept()
                }
            }
            }
        }
    }

    DropMenu { id: pickerMenu }
    FillSelect { id: fillSelect; objectName: "fillSelect"; picker: picker; transientParent: picker }
    FillSettings { id: fillSettings; objectName: "fillSettings"; picker: picker; transientParent: picker }
    SwatchShelf { id: swatchShelf; objectName: "swatchShelf"; picker: picker; transientParent: picker }
    onVisibleChanged: if (!visible) {
        fillSelect.visible = false; fillSettings.visible = false; swatchShelf.visible = false
    }

}
}
