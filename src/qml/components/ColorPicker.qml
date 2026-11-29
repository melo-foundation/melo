import QtQuick
import QtQuick.Window
import ".."
import "appearance"
import "appearance/elements.js" as E
import "appearance/tintlayers.js" as TL

// The colour picker window: SV square, hue and alpha strips, code, old/new preview,
// and the layer stack where the caller allows it.
// open(entry, ctx) is the only way in: ctx.commit(value) on OK, ctx.preview(value)
// on every change, nothing on cancel; ctx.blend and ctx.adaptive say what this
// entry may become. A window so it can own the entry's state and host popups,
// which an overlay inside a modal cannot.
MeloWindow {
    id: picker
    themeScope: "picker"
    title: filtersOnly ? "melo filter" : "melo colour"
    heading: filtersOnly ? "Filter" : "Colour"
    // single: one plain colour (a tint), compact, dropped beside what opened it
    property bool single: false
    property var tintInfo: null
    // the picker holds a tint's own layers: no place to opt out
    property bool tintStack: false
    // A tint opened here has two views, as a fill picker has Solid and Gradient: Colour (its
    // colour and shift) and Layers (the stack its places draw). Both write on OK only.
    property bool tintLayers: false
    property bool tintModesOk: false
    property var tintColourOpen: null   // the Colour view's ctx, to go back to
    readonly property bool tintModes: single && tintInfo !== null && tintModesOk && typeof ThemeBackend !== "undefined"
    // the compact one-colour popup; a tint's Layers view takes the stack's layout in the same window
    readonly property bool compact: single && !tintLayers
    // Nothing is written until OK, and Cancel puts the tint back as it was: each view keeps
    // its value in tintEdit, and the preview shows them all.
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
            // the stack as it opened, written back: untouched, the tint's own layers go back as they were,
            // not with the levers the picker fills in (open and OK changes nothing)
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
    // a tint's two views are a window of their own: its Layers view opens the fill gallery,
    // which a popup would close on. Set while hidden, in open().
    property bool popupKind: single
    flags: popupKind ? (Qt.Popup | Qt.FramelessWindowHint)
                     : (Qt.Dialog | Qt.FramelessWindowHint)   // a child of settings: above it, no taskbar entry
    onCloseRequested: picker.reject()
    minimumWidth: Theme.sp(300)
    // a floor, not the content: content that grows scrolls inside rather than resizing the window
    minimumHeight: Math.round(chromeHeight + Theme.ctl(220))

    property real hue: 0          // 0..1
    property real sat: 1
    property real val: 1
    property real alpha: 1
    // "" for an ordinary colour; otherwise the palette entry is a blend mode
    // and the colour below is its SOURCE, not the surface's appearance.
    property string blendMode: ""
    // A plain colour with no blend is stored as the colour string. Source and blend
    // are separate lists because inverting and multiplying compose. Adaptive covers
    // invert (hue 0, lum -1, sat 0) plus hue shifts and flips away from mid-grey;
    // BlendItem keeps invert for the converter only.
    // Order: sources, fills, then filters, which draw nothing of their own and are
    // offered only where there is something under them.
    readonly property var sourceModes: filtersOnly ? Theme.filterNames
                                       : ["colour", "adaptive"].concat(Theme.styledKinds).concat(Theme.filterNames)
    // ctx.filters: a stack of filters alone (the media filter), every layer one, the bottom one too
    property bool filtersOnly: false
    // what a stack of filters alone is shown over: a picture, as the media filter's are
    readonly property var filterSample: ({ colour: "#ffffff", source: "image",
                                           params: ({ src: Qt.resolvedUrl("appearance/preview-art/filter-sample.jpg").toString(), fit: 1 }) })
    function overSample(e) {
        if (!filtersOnly) return e
        const ls = e !== null && typeof e === "object" && Theme.isList(e.layers) ? Array.prototype.slice.call(e.layers) : [e]
        return ({ layers: [filterSample].concat(ls) })
    }
    // Every hardware factor BlendItem implements. Pinned against it by
    // tst_themekeys: a mode offered here that it does not have draws nothing.
    readonly property var blendModes: ["normal", "multiply", "screen",
                                       "darken", "lighten", "subtract"]
    // Per layer: the bottom layer's blend is the entry's, against the window, which
    // nothing captures, so only the six GPU blend factors BlendRect implements. Higher
    // layers blend in stackblend.frag and get every mode, at an offscreen pass each.
    readonly property var blendChoices: layerAt > 0
        ? ["normal"].concat(Theme.blendCodes.slice(1)) : blendModes
    // Simple mode only dyes: a plain colour takes the colour, a stack or opal is
    // re-tinted and keeps its kind, so visiting in Simple never flattens anything.
    // Re-read once settings load; they arrive after the window is built.
    property bool advancedPref: typeof Settings !== "undefined"
                                ? (Settings.loaded, Settings.uiGet("pickerAdvanced", false) === true) : false
    // An entry Simple cannot edit does not get the Simple view. Dyeing needs a
    // layer with a base colour; an entry that is only contrast has none, and
    // a square that changes nothing is worse than the controls it replaced.
    readonly property bool canDye: {
        const ls = layers.length ? layers : [originalRaw]
        for (let i = 0; i < ls.length; ++i) {
            const src = Theme.sourceOf(ls[i])
            if (src === "colour" || Theme.fillBase(src)) return true
        }
        return false
    }
    readonly property bool advanced: advancedPref || !canDye || tintLayers
    // The last five entries made or applied, newest first, one of each: what
    // a swatch's right-click offers. Kept by value across sessions, and read
    // when asked, not bound: a var bound to a Settings read is evaluated once
    // at creation, before the file is in, and never again.
    property var recents: []          // the store itself where there is no Settings (a test)
    function recentList() {
        const v = typeof Settings !== "undefined" ? Settings.uiGet("recentEntries", []) : recents
        return Theme.isList(v) ? v : []
    }
    function remember(v) {
        const code = Theme.entryToCode(v)
        if (!code) return
        // by index: what Settings hands back is a QVariantList, which has a
        // length and no iterator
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
    // the first layer a dye would land on, so the wheel is never showing a
    // colour that changes nothing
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
        // A layer with no colour has no alpha either: the strip that carries
        // it belongs to the colour, so its own opacity is the only way to
        // fade a rainbow, an adaptive surface or a filter, whether or not
        // anything is stacked with it. A tint's layers have their own Opacity row.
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
    // An adaptive surface takes its colours from the backdrop, so it has no
    // source colour to choose: the swatch, the strips and the hex field would
    // all be controls that change nothing, and they hide.
    readonly property bool styled: Theme.isStyled(sourceMode)
    // A filter changes the layers under it and has nothing of its own: no
    // colour, no levers, no anchor, no blend — only its options.
    readonly property bool isFilterKind: Theme.isFilter(sourceMode)
    // the wheel shows whenever there is a colour to edit: a plain colour, a
    // base, or a stop of the palette
    readonly property bool needsColour: sourceMode === "colour" || hasBase || stops.length > 0 || endEdit !== null
    // a styled fill's levers
    property real stSpeed: 0.3
    property real stScale: 1
    property real stAngle: 0
    property string stSrc: ""
    // A kind's own options for the selected layer, as edited. Held here rather
    // than read back out of the stored layer, so what the sliders say and what
    // gets written cannot drift, and so a kind whose options this build has
    // never heard of still rides through untouched.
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
        // a toggle holds one of its choices
        const tog = Theme.fillOptions(sourceMode).some(o => o.name === name && Theme.isList(o.toggle))
        const val = tog ? Math.round(parseFloat(v)) : Number(parseFloat(v).toFixed(3))
        // A value already held is not a change. The slider's value is bound to
        // this and its live signal writes back through here, so echoing an
        // unchanged number would return a new `stOwn` object, re-evaluate the
        // binding, and go round again.
        if (optionOf(name) === val) return
        const before = Theme.seedChosen(sourceMode, stOwn)
        const o = ({})
        for (const k in before) o[k] = before[k]
        o[name] = val
        // chosen colours switched on, or more slots: what they show is stored as picks
        stOwn = Theme.growChosen(sourceMode, Theme.seedChosen(sourceMode, o), Theme.chosenSlots(sourceMode, before))
        livePreview()
    }
    // a row's name column, so the sliders under one another start together
    readonly property real rowLabelWidth: Theme.sp(72)
    readonly property var settingsWindow: fillSettings
    readonly property var fillSelectWindow: fillSelect
    // A tint's two ends, each a colour, a role or a tint, picked in a colour picker of their own
    function tintEnd(name) { return stOwn[name] }
    // a tint's colours between its ends, evenly spaced: + adds one where the ramp is now, so
    // nothing moves until it is edited; - takes the last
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
    // One of a filter's colours on the wheel, in this window: a tint end ({ name: "dark",
    // fallback: "text" }) or one of the chosen colours ({ name: "pal", index }). The wheel, the
    // role and the tint rows then edit it, and each change is written back as it happens: a
    // role by name, a colour following a tint, or a colour.
    property var endEdit: null
    onSourceModeChanged: {
        endEdit = null
        // a tint's new fill starts still, in its own colours (Natural): no palette is seeded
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
    // A palette filter's colours: each a colour, a role or a tint, unset ones on the ramp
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
    // The wheel edits one colour. A kind with a base shows the entry's colour as the
    // first swatch; a palette kind shows one swatch per stop (+ adds, − drops the
    // chosen one), or the kind's classic look with no stops.
    readonly property bool hasBase: sourceMode === "colour" || Theme.fillBase(sourceMode)
    readonly property bool hasPalette: Theme.fillPalette(sourceMode)
    // Tints (ctx.tints): each colour of the selected layer may follow one,
    // {id, l, c, h} or a grey's {id, l, dc, hue}; null follows none. A tinted
    // colour is written with its tint, so it keeps following it.
    property bool tintable: false
    property var baseRef: null
    property var stopRefs: []
    property bool wholePart: false       // the target is every colour of the part
    property string wholeTint: ""          // what All colours took last: a tint, or "" (own)
    // the colour field, hue, alpha and code: only for a colour of its own
    readonly property bool ownControls: !wholePart && editRef === null
    function refAt(i) { return i < 0 ? baseRef : (stopRefs[i] || null) }
    function target(i) { wholePart = false; editColour(i) }
    function targetAll() { wholePart = true; wholeTint = "" }
    // the tint itself, in a picker of its own; this one shows the new colour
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
    // What "Colour from" follows now: a palette key or role (editable: its own colour, everywhere it is used),
    // a tint (editable), the desktop (fixed), or own (the colour above is the slot's)
    readonly property var source: {
        const dep = typeof ThemeBackend !== "undefined" ? ThemeBackend.revision : 0
        if (paletteKey !== "") return { kind: "key", name: paletteKey, colour: Theme.colorOf(Theme.entryOf(paletteKey), Theme.roleColour(paletteKey)), editable: true }
        if (roleNow) return { kind: "role", name: layerRole, colour: roleShown(layerRole), editable: true }
        const t = editRef || wholeTint.length ? tintById(wholePart ? wholeTint : (editRef ? String(editRef.id) : "")) : null
        if (t) return { kind: "tint", name: String(t.id), colour: t.colour, editable: true }
        if (desktopNow !== "") return { kind: "desktop", name: "", colour: current, editable: false }
        return { kind: "own", name: "", colour: current, editable: false }
    }
    // the followed palette key or role itself, in a picker of its own, live and undoable; this one follows it
    property var sourcePicker: null
    // where a source's colour goes: the theme's palette, undoable; tests swap them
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
    // the selected place's opt-out from its tint's layers, on its ref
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
    // the selected colour follows a tint from where it is now: nothing moves
    // With the layer itself selected (not one of its stops), its stops with a
    // colour of their own follow too: the layer is the thing chosen.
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
    // the selected colour is a desktop colour itself, no tint between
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
    // the desktop colour the selected colour is, "" for none
    readonly property string desktopNow: desktopEntry.length > 0 && editing < 0 && editRef === null
                                         && current.toString() === desktopHex ? desktopEntry : ""
    // An image layer follows a tint through its modifiable colour (params.from):
    // the picture's pixels near it move as the tint moves (Photoshop's Replace
    // Color). The layer's colour is that colour, so nothing moves until the tint does.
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
    // an offset moved: the colour is the tint's at that offset
    function setOffset(key, v) {
        const was = editRef
        const r = Object.assign({}, editRef); r[key] = v
        setEditRef(r)
        // the layer moves as one: its stops on the same tint by the same amount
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
    // every colour of every layer with a colour of its own follows the tint;
    // greys stay as they are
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
    property var stops: []                        // the palette, strings
    property int editing: -1                      // -1: the base colour, else a stop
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
        if (stops.length >= 6) return
        stopRefs = stopRefs.slice(0, stops.length).concat([null])
        const st = stops.slice(); st.push(stops.length ? stops[stops.length - 1] : current.toString()); stops = st
        editColour(stops.length - 1); livePreview()
    }
    // Natural: the fill's own colours, its palette cleared
    readonly property bool natural: hasPalette && stops.length === 0
    // the layer is marked Natural: stored so, or chosen here; never added to a layer opened without it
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
    // Where a stop sits is what it means: a gradient's stops are read in
    // order, so moving one is an edit of the palette, not of a colour. The
    // selected stop's colour lives on the wheel rather than in `stops`, so it
    // is written back before the swap or the move would drop it.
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
    // hue, luminosity, saturation: -1..1 each, and only adaptive reads them.
    property real adHue: 0
    property real adLum: -1
    property real adSat: 0
    // 0..1, and the one amount a hardware mode could never have: half an
    // invert is not a blend factor, but half an adapted colour alpha-overed
    // onto the backdrop is just alpha.
    property real adOpacity: 1
    // The stack. Everything above is the SELECTED layer's working state, the
    // way `stops` and `editing` are one palette stop's: the other layers are
    // kept as entries and the selected one is written back into the list
    // whenever the selection moves. Bottom to top, as they are drawn.
    property var layers: []
    property int layerAt: 0
    readonly property int layerCount: Math.max(1, layers.length)
    // A layer's own opacity, and only where a second layer makes it mean
    // something: with one layer the colour's own alpha already is this.
    property real layerOpacity: 1
    // 0..1 of a turn, so two layers of one kind are not the same picture
    property real layerPhase: 0
    // Where the layer draws: the whole shape, a band within `layerMaskDist` px of
    // the edge, or everything beyond that band.
    property string layerMask: "all"
    property real layerMaskDist: 3
    // how far the band's edge fades; 0 is a hard line
    property real layerMaskSoft: 0
    // What the pattern is anchored to: the window (the default), this item,
    // or the content of whatever is scrolling it.
    property string layerSpace: "window"
    // View state, never committed: a layer switched off to see what it does,
    // or every other layer switched off to see only it.
    property var muted: []
    property int soloAt: -1
    function layerShown(i) { return soloAt >= 0 ? i === soloAt : !muted[i] }
    function toggleMute(i) {
        if (soloAt >= 0) soloAt = -1
        const m = muted.slice(); m[i] = !m[i]; muted = m
        livePreview()
    }
    function toggleSolo() { soloAt = soloAt === layerAt ? -1 : layerAt; livePreview() }

    // the selected layer written back into the list
    function layerEntries() {
        const out = layers.slice()
        if (out.length === 0) return [layerValue()]
        out[Math.max(0, Math.min(out.length - 1, layerAt))] = layerValue()
        // A stack is usually shades of one idea, so a dye re-tints every layer
        // that has a base colour and leaves the rest alone. Dyeing only the
        // selected one would leave the others contradicting it. A layer that
        // follows a role or a tint keeps following it.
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
    // A layer arrives still. Speed 0 by default is the whole mitigation for
    // having no cap: a stack costs what it costs, but the expensive part of it
    // is asked for rather than handed over.
    function addLayer() {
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
    // ctx.own: places inside the reach with a colour of their own, and whether OK covers them:
    // { label, value, options, index }; OK hands the chosen index to the commit after the value
    property var ownChoice: null
    property int ownIndex: 0
    property var cb: null
    // Called on every change while open. Optional: unset means no preview, not the
    // commit callback per mouse move (for the palette, a theme file write per frame).
    property var previewCb: null
    property var originalRaw: ""
    // ctx.skipUnchanged: OK with the value as it opened commits nothing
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
    // Blend modes apply to a SURFACE that draws through Surface.qml. A
    // gradient stop, a visualiser colour or a palette entry nothing has
    // converted yet cannot be one, and offering the chips there would be a
    // control that does nothing — so the caller says whether they apply.
    property bool blendable: false
    // Source only: the entry can be a colour or adaptive but has no blend
    // axis — the text style, which Qt draws as one colour.
    property bool adaptable: false

    readonly property color current: Qt.hsva(hue, sat, val, alpha)
    // The same colour at full strength, for the strips: an alpha ramp drawn in
    // the colour it is ramping, and a hue bar that does not fade out with it.
    readonly property color opaque: Qt.hsva(hue, sat, val, 1)

    // One load path. `entry` is a colour string or an entry object; `ctx` is
    // { commit, preview, blend, adaptive }. Every field is set or reset here
    // and the code box lets go of focus as part of it, so nothing survives
    // from the entry opened before this one.
    property bool loading: false
    function load(entry, ctx) {
        // Let go of the field first, and ignore what that emits. Losing focus
        // emits editingFinished, which re-applies whatever text the box is
        // holding — the previous entry's code, or something half-typed — and
        // it lands on the entry being loaded rather than the one it came from.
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
        // Layers are kept as written, so options this build does not know survive a round
        // trip. Theme.isList: an entry from the settings store carries a QVariantList,
        // which is not an Array.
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
        // Through Theme.colorOf, not split(): the third field of "blend:adaptive:0,-1,0"
        // is numbers, and Qt.color() of it warns on every open. White when a blend entry
        // names no source.
        original = Theme.colorOf(raw, "#ffffff")
        loading = false
        syncHex(true)
    }
    // One layer onto the controls. load and every selection change go through
    // this, so the two cannot drift: what a layer is, is what these fields say.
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
        // a volume turn written as `angleFrom` is saved back as a drive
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
        // From the layer being opened, not from `original`, which is still the
        // PREVIOUS entry here. The styled fill's base reads baseKept, so
        // `original` would carry the previous role's colour into this one.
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
    // A layer `{ kind, opacity }` draws a role's entry. It stays one until the
    // wheel moves off the role's colour.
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
    // a role or a node, as it draws now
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
    // A desktop sentinel stays one until the base colour is moved off it, so the
    // role keeps following the desktop.
    property string desktopEntry: ""
    property string desktopHex: ""
    function baseOut(c) {
        const h = c.toString()
        return desktopEntry.length > 0 && h === desktopHex ? desktopEntry : h
    }
    // A plain colour stays a string, anything more is an object: the v2 grammar
    // ("blend:multiply:adaptive:h,l,s,a") makes Qt.color() return invalid and stops
    // the settings window rendering. The halo belongs to the entry, not a layer.
    function layerValue() {
        // a tint is a colour: its picker's Colour view writes the colour alone, never a layer's
        // opacity, blend or mask (they would be lost on reopen)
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
            // A kind's own options ride back out, including ones this build has
            // no controls for, so opening a role here cannot flatten what a
            // later build wrote.
            for (const k in stOwn) o.params[k] = stOwn[k]
            const rs = liveStops.map((c, i) => stopRefs[i] || null)
            if (rs.some(r => r !== null)) o.params.tints = rs
            // a palette fill with none draws its own colours, and says so: a tint's layer keeps them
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
    // The whole entry: the stack, written flat when it has one layer, with the entry's
    // halo and swatch stamp put back around it. Blend rides on each layer; the bottom
    // layer's is the entry's (BlendSurface reads it through Theme.blendOf).
    function entryOf(ls) {
        const eff = (originalRaw !== null && typeof originalRaw === "object" && originalRaw.effect)
                    ? originalRaw.effect : undefined
        const fr = entryFrom.length > 0 ? entryFrom : undefined
        // an edge's width is the entry's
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
    // What the interface shows while the picker is open. A muted layer is
    // missing from this and present in what is committed: it is a way of
    // seeing what a layer does, not an edit.
    function previewValue() {
        // A/B: what was there when this opened, on the real surface rather
        // than in a 20px swatch. `originalRaw` is kept for Cancel anyway —
        // this only makes it visible.
        if (comparing) return originalRaw
        return entryOf(layerEntries().filter((e, i) => layerShown(i)))
    }
    property bool comparing: false
    // The theme swatch this role uses, if any; drawing ignores it. The shelf uses it
    // to follow swatch changes, so a hand edit here clears it. A personal-shelf
    // swatch is applied by value and never stamps.
    property string entryFrom: ""
    // ctx.keys: the entry may be a palette key instead, committed by name
    // through ctx.commitKey on OK; "" is Own. Chosen on the Colour from row.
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
    // Coalesced: a drag across the SV square emits a change per mouse move,
    // and repainting the whole interface that often is wasted work even when
    // nothing is written to disk.
    // Started, never restarted: a drag that does not pause still previews every 30 ms.
    Timer {
        id: previewTick
        interval: 30
        onTriggered: if (picker.previewCb) picker.sendPreview(picker.previewValue())
    }
    function livePreview() {
        if (!loading) entryFrom = ""   // an edit by hand: no longer the swatch's
        if (!loading) paletteKey = ""
        if (!loading && editRef) {
            const r = ThemeBackend.tintRef(String(editRef.id), current.toString())
            // a ref with its own alpha takes the picked alpha there
            if (r.ref && editRef.a !== undefined) r.ref.a = current.a
            // a place's opt-out from its tint's layers stays as the colour moves
            if (r.ref && editRef.layers === false) r.ref.layers = false
            if (r.ref) setEditRef(r.ref)
        }
        if (!loading && endEdit !== null) writeEnd()
        syncHex(); if (previewCb) previewTick.start()
    }
    // Drop the code box's focus before syncing: syncHex skips a focused field, and
    // editingFinished would re-apply the pasted text when focus finally left.
    function fromLever() { hexInput.focus = false; syncHex(true); livePreview() }

    function accept() {
        // the code box's text as it stands, an input method's uncommitted text included
        if (hexInput.activeFocus) {
            // qmllint disable missing-property
            if (Qt.inputMethod) Qt.inputMethod.commit()
            // qmllint enable missing-property
            if (!loading && hexInput.text !== hexOf(current) && applyText(hexInput.text)) livePreview()
        }
        // a preview still due would land after the commit
        previewTick.stop()
        const pv = previewCb
        previewCb = null
        const key = paletteKey, kf = keyCb
        const f = key.length ? null : cb; cb = null; keyCb = null
        // read before close(): closing drops focus from hexInput, whose editingFinished would re-apply text
        const v = f ? currentValue() : null
        const own = ownChoice !== null ? ownIndex : -1
        picker.close()
        if (key.length && key !== openedKey && kf) kf(key)
        if (!f) return
        // nothing moved: what was there before the picker opened stays, drawn as it was
        if (skipUnchanged && valueText(v) === openedText && (own < 0 || own === ownChoice.index)) { if (typeof ThemeBackend !== "undefined" && ThemeBackend) ThemeBackend.endPreview(); return }
        // a filter stack OK'd with nothing moved writes nothing: the preview goes back instead
        if (filtersOnly && openedValue.length && JSON.stringify(v) === openedValue) {
            if (pv) pv(originalRaw)
            return
        }
        remember(v)
        f(v, own)
    }
    property bool previewSent: false
    // the picker this one was opened from (Colour from), or null; var: a ColorPicker property here is a cycle
    property var openedFrom: null
    // a sibling picker in the same window (e.g. role picker vs tint picker): opening this
    // one drops the other's uncommitted preview so two live previews cannot race or revert each other
    property var peer: null
    function sendPreview(v) {
        // the value as it opened draws as the store does: Cancel and OK leave it so
        const same = skipUnchanged && valueText(v) === openedText
                     && (ownChoice === null || ownIndex === ownChoice.index)
                     && typeof ThemeBackend !== "undefined" && ThemeBackend
        previewSent = !same
        if (same) ThemeBackend.endPreview()
        else previewCb(v)
    }
    // A theme preview goes by drawing the store again: the opened value sent back
    // through the preview would draw it at the reach as if written there.
    function putBack() {
        if (typeof ThemeBackend !== "undefined" && ThemeBackend && typeof ThemeBackend.endPreview === "function"
            && ThemeBackend.endPreview()) {
            // a picker opened from another: that one's preview is drawn again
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
        // Put back what was showing before the picker opened. Neither commit
        // callback ran, so this is the only thing that changed.
        if (previewCb) putBack()
        previewCb = null
        cb = null
        keyCb = null
    }
    // #RRGGBB, or #AARRGGBB with alpha (Qt's order, which Copy writes, so a Paste
    // lands here); opaque colours stay six digits. `force` for a load: the field may
    // still have focus from the previous entry, and the guard below would keep that
    // entry's colour in the box.
    function hexOf(c) { return c.toString() }
    // A colour or null. Qt.color() on a string that is not a colour warns and
    // comes back invalid, so what can be one is decided here first.
    function hexTo(t) {
        if (!/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(t)) return null
        return Qt.color(t)
    }
    function syncHex(force) {
        if (!force && hexInput.activeFocus) return   // the field is being typed in
        hexInput.text = hexOf(current)
        hexInput.cursorPosition = 0
    }
    // A hidden editor IS the clipboard: QML has none of its own, and WindowCtl
    // only writes to it.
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
    // A bare hex dyes, a code replaces. Typing a colour into a box surrounded
    // by a fill's controls changes the colour and keeps the fill. A whole code
    // sets everything; it arrives by Paste rather than by typing.
    function applyText(text) {
        let t = String(text).trim()
        if (t.length > 0 && t[0] !== "#" && /^[0-9a-f]/i.test(t)) t = "#" + t
        // Length tells them apart. Both start with '#', and the longest colour
        // a person types is #AARRGGBB, nine characters, so anything longer
        // is a code and anything up to it is the colour on the wheel: the
        // selected stop's, or the layer's own.
        if (t.length <= 9) {
            const hc = hexTo(t)
            if (hc === null) return false
            loadOnWheel(hc)
            entryFrom = ""   // typed: the role's own, as an edit by hand is
            syncHex()   // a no-op while the field has focus, which is while it is typed in
            return true
        }
        const v = Theme.codeToEntry(t)
        if (v === null) return false
        if (typeof v === "string") {
            const c = Qt.color(v); if (c.valid === false) return false
            loadOnWheel(c)
            entryFrom = ""   // typed or pasted: the role's own, as an edit by hand is
            syncHex()   // a no-op while the field has focus, which is while it is typed in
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
        // nested or sibling pickers drop their uncommitted preview first
        if (tintPicker && (tintPicker.visible || tintPicker.previewCb)) tintPicker.reject()
        if (sourcePicker && (sourcePicker.visible || sourcePicker.previewCb)) sourcePicker.reject()
        if (peer && (peer.visible || peer.previewCb)) peer.reject()
        // another swatch while one is open: the open one's uncommitted colour goes back first
        if (previewCb) {
            previewTick.stop()
            putBack()
            previewCb = null
            cb = null
        }
        picker.tintStack = !!(ctx && ctx.tintStack)
        picker.tintLayers = false
        // set tint state before load()/openedText so layerValue() never reads stale tintInfo from a previous open
        tintInfo = ctx && ctx.tint ? ctx.tint : null
        // a tint's own colour (not a scope's): Colour and Layers
        tintModesOk = tintInfo !== null && !(ctx && ctx.layers === false)
        tintColourOpen = tintInfo !== null ? ({ entry: entry, ctx: ctx }) : null
        tintEdit = ({})
        if (!visible) picker.popupKind = single && !(ctx && ctx.tint && ctx.layers !== false && typeof ThemeBackend !== "undefined")
        picker.load(entry, ctx)
        openedText = skipUnchanged ? valueText(currentValue()) : ""
        if (tintModes) wireTintView()
        // what OK would write with nothing moved, for a filter stack
        openedValue = filtersOnly ? JSON.stringify(currentValue()) : ""
        // blurred behind, the tint popup too
        applyGlass()
        if (single) {
            // its content's size, beside the control that opened it; the
            // compositor keeps a popup on screen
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
    // One size while open. It is set as it opens, to the largest of what the entry needs then
    // and what the view can grow to (every filter's options with the colour controls on one of
    // its colours; a fill's levers, palette and colour), and follows the content only while
    // the first layout settles: a width set in open() reaches the gallery a polish later, so
    // the first measurement is a column too narrow. After that what grows scrolls inside.
    property bool userSized: false
    property bool settling: false
    Timer { id: settleEnd; interval: 300; onTriggered: picker.settling = false }
    readonly property real viewFloor: filtersOnly ? filterWindowNeeds : openMode === "layers" ? Theme.sp(620) : 0
    // The Filter window's height: its tallest filter with every option showing, in the right
    // column; or the stack with a colour on the wheel, in the left
    function filterRows(k) {
        return k === "tint" ? Theme.tintEndOptions.length
             : Theme.fillOptions(k).length + (k === "palette" || k === "posterize" || k === "dither" ? 1 : 0)
    }
    readonly property int filterRowsMost: Theme.filterNames.reduce((m, k) => Math.max(m, filterRows(k)), 0)
    readonly property real filterWindowNeeds: {
        // the kind, its levers (a filter's opacity), its options
        // room for two levers: a second layer adds phase to opacity
        const nl = Math.max(2, levers.length)
        const leverRows = nl * Theme.ctl(24) + (nl - 1) * Theme.gap(4)
        const right = Theme.ctl(28) + 2 * dialog.gap + leverRows + filterRowsMost * Theme.ctl(24) + Math.max(0, filterRowsMost - 1) * Theme.gap(2)
        // the colour controls: four rows of source keys at most, the field, hue, alpha and code
        const colour = 4 * Theme.ctl(22) + 3 * Theme.gap(4) + Theme.ctl(104) + 2 * Theme.ctl(14) + Theme.ctl(24) + 4 * dialog.gap
        const left = Theme.ctl(24) + Theme.gap(10) + colour + Theme.gap(6)
        return Math.ceil(chromeHeight + Math.max(right, left) + footer.height + dialog.gap + dialog.pad + dialog.padB)
    }
    // What we last asked for, not a flag around the assignment. A window's
    // height is set through the platform and comes back as a resize event, so
    // the notification lands well after any flag has been cleared, and every
    // fit would be read as someone dragging the frame.
    property real fitted: -1
    function fitHeight() {
        const sh = Screen.desktopAvailableHeight > 0 ? Screen.desktopAvailableHeight - Theme.gap(24) : 100000
        fitted = Math.min(sh, Math.max(minimumHeight, Math.round(chromeHeight + dialog.fullHeight), Math.round(viewFloor)))
        height = fitted
    }
    // Each view has its own size: a plain colour, a tint, and a fill with
    // layers. The size kept is the one someone dragged that view to, else
    // the width it is laid out for and the height its content needs.
    readonly property string sizeMode: compact ? "tint" : showSources ? "layers" : "plain"
    // the view the window is sized for: the larger one where Simple and Advanced both apply,
    // so switching between them changes nothing about the window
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
    // Coalesced: a drag on the frame resizes per motion event, and the point
    // is the size it is let go at.
    onWidthChanged: if (visible) sizeKeep.restart()
    onHeightChanged: {
        if (visible && Math.abs(height - fitted) > 1) userSized = true   // a drag on the frame
        if (visible) sizeKeep.restart()
    }
    Timer {
        id: sizeKeep
        interval: 400
        onTriggered: {
            if (typeof Settings === "undefined") return
            const was = Settings.uiGet("colourPickerSize", null)
            // by view; a size from before views had their own is dropped
            const all = was && typeof was === "object" && was.w === undefined ? Object.assign({}, was) : ({})
            // only a height someone chose: one this fitted would stop it fitting again
            all[picker.openMode] = ({ w: Math.round(picker.width), h: picker.userSized ? Math.round(picker.height) : 0 })
            Settings.uiSet("colourPickerSize", all)
        }
    }
    onVisibleChanged: {
        Theme.previewing += visible ? 1 : -1
        // a popup closed by a click elsewhere: as Cancel
        if (!visible && single && cb) reject()
    }
    // A popup does not dismiss itself: it is its own window, so a click inside
    // this one is not an outside click as far as the popup grab is concerned.
    // This eats the first press anywhere while it is open, as a menu does, and
    // losing focus closes it too.
    MouseArea {
        anchors.fill: parent
        z: 500
        visible: pickerMenu.visible
        onPressed: pickerMenu.close()
    }
    // a grace period: opening the popup itself shuffles activation
    onActiveChanged: if (!active && pickerMenu.visible
                         && Date.now() - pickerMenu.openedAt > 200) pickerMenu.close()
    // The window this was opened from closing takes it along, with the
    // preview put back — an orphan picker over the main window commits to a
    // settings page nobody can see.
    Connections {
        target: picker.visible ? picker.transientParent : null
        function onVisibleChanged() { if (!picker.transientParent.visible) picker.reject() }
    }

    ChoiceStrip {
        id: modeRow
        objectName: "pickerMode"
        parent: picker.titleTools
        anchors.verticalCenter: parent.verticalCenter
        // hidden where Simple could not edit the entry anyway
        visible: picker.canDye && !picker.compact && !picker.tintModes && (picker.blendable || picker.adaptable)
        model: ["simple", "advanced"]
        prefix: "pickerMode_"
        value: picker.advanced ? "advanced" : "simple"
        fontSize: 9
        rowHeight: Theme.ctl(18)
        onPicked: (choice) => picker.setAdvanced(choice === "advanced")
    }
    // Everything below the title bar. Only a container: the picker's own
    // state is on the window, which is what a call site holds.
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
        // From the width, not the height. The height is derived from this, so
        // reading the height here would make the two define each other.
        readonly property bool compact: body.width < Theme.sp(420)
        // What everything needs, which is what the window is asked to be —
        // and NOT what the body has, which is whatever is left after the
        // footer once someone has dragged the window taller.
        readonly property real bodyNeeds: Math.max(layerPane.implicitHeight,
            picker.showSources ? railRows.implicitHeight + Theme.gap(8) + railTools.implicitHeight : 0)
        readonly property real fullHeight: bodyNeeds + footer.height + gap + pad + padB
                                           + (picker.tintModes ? tintModeRow.height + gap : 0)
        // a tint's Layers view follows its content (a fill's levers come and go), as the
        // Filter window fits its tallest; the screen caps it, and only then it scrolls
        onFullHeightChanged: if (picker.visible && !picker.userSized && (picker.settling || picker.tintLayers)) picker.fitHeight()

        // Anchored, not a column: the window can be dragged taller, and the footer
        // belongs at the bottom with the body taking what is between.
        Item {
            id: pickCol
            anchors.fill: parent
            anchors.leftMargin: Theme.inset("tool", "left"); anchors.rightMargin: Theme.inset("tool", "right")
            anchors.topMargin: dialog.pad; anchors.bottomMargin: dialog.padB

            // Colour and adjustment controls share a row; the footer is outside both. The
            // stack goes down the left, top layer first, since upper rows draw over lower
            // ones; the selected layer's properties, colour included, go down the right.
            // a tint: its colour, or the layers its places draw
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
                // the Filter window's left column is the stack and the picture it makes
                readonly property real railW: picker.filtersOnly ? Theme.sp(236) : picker.showSources ? Theme.sp(112) : 0

                // Stack actions sit at the foot of the rail, where they stay put while layers
                // are added and removed.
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
                                // the format is bottom-to-top; the list is not
                                readonly property int at: picker.layerCount - 1 - index
                                objectName: "pickerLayer_" + at
                                readonly property bool on: picker.layerAt === at
                                readonly property bool off: !picker.layerShown(at)
                                width: railRows.width
                                height: Theme.ctl(24)
                                // A selected row is the selected surface only, as in every melo
                                // list; the theme decides the look.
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
                                    // a filter is shown over what it filters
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
                    // the Filter window: the sample picture through the whole stack, or the
                    // colour on the wheel while one of a filter's colours is edited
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

                // The selected layer's controls, scrolled when they outgrow the window: the
                // window keeps the size it opened at whatever is selected or opened in it
                Flickable {
                    id: paneScroll
                    objectName: "pickerPaneScroll"
                    x: editorBody.railW + (picker.showSources ? Theme.gap(10) : 0)
                    width: parent.width - x
                    height: parent.height
                    contentWidth: width
                    contentHeight: layerPane.implicitHeight
                    interactive: contentHeight > height + 0.5
                    boundsBehavior: Flickable.StopAtBounds
                    clip: interactive
                    Column {
                        id: layerPane
                        width: paneScroll.width
                        spacing: dialog.gap

                                // ---- this layer's fill: what it is, and the way to change it ----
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
                                    // Only where there is something to set. Most kinds have only
                                    // the three levers every kind understands, and a button that
                                    // opens an empty window is worse than no button.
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

                                // ---- which colour the wheel edits: the base, then the palette's stops ----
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
                                        // a colour that follows a tint: a dot in the tint's colour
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
                                            // follows a tint: a dot in its colour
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
                                    // every colour of the part, greys left as they are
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
                                    // the fill's own colours: no palette
                                    PushButton { objectName: "chipNatural"; visible: picker.hasPalette; height: Theme.ctl(24); fontSize: 10
                                                 label: "Natural"; active: picker.natural; onClicked: picker.setNatural() }
                                    Repeater {
                                        model: picker.stops.length
                                        Swatch { required property int index; objectName: "chip" + (index + 1); at: index; tag: String(index + 1) }
                                    }
                                    // a stop at the end of the row has nowhere to move: the key is off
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

                        // The colour controls: here, or in the Filter window's left column, where they
                        // take the preview's place while one of a filter's colours is on the wheel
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

                        // ---- the places inside the reach with their own colour: covered or kept ----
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

                        // ---- where the selected colour comes from: its own, or a tint ----
                        Flow {
                            id: sourceRow
                            objectName: "pickerSource"
                            width: parent.width
                            spacing: Theme.gap(4)
                            // the role button's own test, not its visible: that is false while this row is hidden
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
                                             // off the desktop: the colour it is now, its own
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
                            // a role (ctx.roles): the selected layer draws that role's entry
                            PushButton {
                                id: roleHead
                                objectName: "fromRole"
                                visible: picker.roleable && !picker.wholePart && picker.editing < 0
                                height: Theme.ctl(22); fontSize: 10
                                active: picker.roleNow
                                label: (active ? E.roleLabel(picker.layerRole) : "Role") + "  " + Theme.mark("caret")
                                onClicked: {
                                    const p = roleHead.mapToItem(null, 0, roleHead.height + 2)
                                    pickerMenu.openAt(picker, p.x, p.y, picker.roleChoices(), roleHead)
                                }
                            }
                            // a palette entry by name (ctx.keys): the whole entry, so the base colour only
                            PushButton {
                                id: pkHead
                                objectName: "paletteKey"
                                visible: picker.paletteKeys.length > 0 && !picker.wholePart && picker.editing < 0
                                height: Theme.ctl(22); fontSize: 10
                                active: picker.paletteKey !== ""
                                label: (active ? picker.paletteKey : "Palette") + "  " + Theme.mark("caret")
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
                                label: (active ? Theme.desktopWords(picker.desktopNow).replace(/^d/, "D") : "Desktop") + "  " + Theme.mark("caret")
                                onClicked: {
                                    const p = fromDesktop.mapToItem(null, 0, fromDesktop.height + 2)
                                    pickerMenu.openAt(picker, p.x, p.y, swatchShelf.desktopSwatches.map(d => ({
                                        label: d.name, entry: d.entry,
                                        check: Theme.desktopWords(d.entry) === Theme.desktopWords(picker.desktopNow),
                                        act: () => picker.followDesktop(d.entry) })), fromDesktop)
                                }
                            }
                            // what the slot draws from now: a followed source opens its own picker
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
                        // a place on a tint with layers draws them or its own entry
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
                        // ---- a colour from a tint: the tint, the offsets, the colour they give ----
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
                            // the selected colour against its tint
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
                            // the colour this gives, to read, not to set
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
                        // ---- a picture following a tint: the colour in it that moves, and the range round it ----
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
                            // the picture to pick from, its pixels square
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
                        // ---- SV square: hue base + white->transparent + transparent->black ----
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
                            Rectangle {   // cursor ring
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

                        // ---- hue strip ----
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
                            Rectangle {   // cursor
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

                        // ---- alpha strip ----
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
                            Rectangle {   // cursor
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
                        InputField {   // the colour as hex, beside the colour it is
                            textInput: hexInput
                            // ...and gone where there is no colour: a rainbow, an
                            // adaptive surface and a filter have none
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
                                // any change while it has focus, not only textEdited: text an input method commits
                                // (Wayland's text-input) can arrive without it
                                onTextChanged: if (hexInput.activeFocus && !picker.loading && hexInput.text !== picker.hexOf(picker.current)
                                                   && picker.applyText(hexInput.text)) picker.livePreview()
                                onEditingFinished: {
                                    if (picker.loading) return
                                    // not fromLever: focus is already leaving, and taking
                                    // it again here would emit editingFinished a second time
                                    if (picker.applyText(text)) { picker.syncHex(true); picker.livePreview() }
                                    else picker.syncHex()
                                }
                                Keys.onReturnPressed: picker.accept()   // accept takes the field's text first
                                Keys.onEscapePressed: picker.reject()
                            }
                        }

                        // a tint: its name, how many places follow it, its own shift
                        Column {
                            id: tintInfoCol
                            objectName: "pickerTintInfo"
                            width: parent.width
                            spacing: Theme.gap(4)
                            visible: picker.single && picker.tintInfo !== null
                            readonly property var live: picker.tintInfo ? picker.tintById(picker.tintInfo.id) : null
                            Row {
                                spacing: Theme.gap(8)
                                InkText { text: tintInfoCol.live ? tintInfoCol.live.name : ""; ink: "text"
                                          font { pixelSize: Theme.fs(12); family: Theme.fontFamily; weight: Theme.weightMedium } }
                                InkText { text: tintInfoCol.live ? tintInfoCol.live.places + " places" : ""; ink: "textDim"
                                          font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                            }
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
                        // a tint: the desktop's colours, one click to follow one
                        Column {
                            id: tintDesktop
                            objectName: "pickerDesktopColours"
                            width: parent.width
                            spacing: Theme.gap(4)
                            visible: tintInfoCol.visible && !picker.tintLayers
                            // the desktop role the entry follows, "" for its own colour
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

                        // ---- the picture, for the image fill ----
                        Row {
                            width: parent.width
                            spacing: Theme.gap(8)
                            visible: (picker.blendable || picker.adaptable) && Theme.fillImage(picker.sourceMode)
                            PushButton {
                                width: Theme.ctl(80)
                                label: "Choose…"
                                onClicked: Portal.openFile("picker-image", "Choose image", "Images",
                                                           ["*.png", "*.jpg", "*.jpeg", "*.webp", "*.bmp", "*.gif"], false)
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

                // ---- a fill's levers ----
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

                        // ---- a filter's own options, in the window's own column ----
                        FillOptionRows {
                            objectName: "pickerFilterOptions"
                            width: parent.width
                            visible: picker.isFilterKind && options.length > 0
                            editor: picker
                            labelWidth: picker.rowLabelWidth
                            valueWidth: Theme.gap(34)
                            menu: pickerMenu
                        }

                        // ---- what the pattern is anchored to. Only for a kind that has
                        // a pattern: a flat colour and a contrast look the same wherever
                        // they are measured from.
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

                        // ---- a tint's layer: its opacity, a row as Lightness and Saturation are ----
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

                        // ---- where this layer draws: all of the shape, a band at its
                        // edge, or everything inside that band. The distance is measured
                        // from the drawn coverage, so it follows a glyph or a rounded
                        // corner rather than the item's rectangle.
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

                        // ---- blend, as a select: the list is too long for a row of chips.
                        // The call site says whether the entry may blend against what is behind it; a
                        // layer above the bottom blends against the layers under it instead.
                        Item {
                            objectName: "pickerBlends"
                            width: parent.width
                            height: Theme.ctl(24)
                            // and a filter has no blend: it replaces what is under it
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
                                InkText {
                                    id: blArrow
                                    anchors.right: parent.right; anchors.rightMargin: Theme.gap(6)
                                    anchors.verticalCenter: parent.verticalCenter
                                    text: Theme.mark("caret"); ink: "textFaint"
                                    font { pixelSize: Theme.fs(9); family: Theme.fontFamily }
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

            // The code can pan horizontally while editing; the dialog itself
            // never scrolls, and confirmation stays beside the field.
            Row {
                id: footer
                objectName: "pickerFooter"
                anchors.bottom: parent.bottom
                anchors.left: parent.left
                anchors.right: parent.right
                spacing: dialog.gap
            // The layer keys, under the rail and in the footer's row: one key height and
            // frame with the keys on the right
            Row {
                id: railKeys
                objectName: "pickerLayerTools"
                visible: picker.showSources
                width: visible ? editorBody.railW : 0
                spacing: Theme.gap(3)
                // nothing to add, drop, move or solo: the key is off, because one that
                // lights up under the pointer promises a press that does nothing
                component LTool: GlyphKey { width: (railKeys.width - Theme.gap(12)) / 5 }
                LTool { objectName: "pickerLayerAdd"; glyph: "plus"; onGo: picker.addLayer() }
                LTool { objectName: "pickerLayerDrop"; glyph: "minus"
                        on: picker.layerCount > 1; onGo: picker.removeLayer() }
                // up the list is up the stack: the arrows mean what they point at
                LTool { objectName: "pickerLayerUp"; glyph: "up"
                        on: picker.layerAt < picker.layerCount - 1; onGo: picker.moveLayer(1) }
                LTool { objectName: "pickerLayerDown"; glyph: "down"
                        on: picker.layerAt > 0; onGo: picker.moveLayer(-1) }
                LTool { objectName: "pickerLayerSolo"; glyph: "solo"
                        on: picker.soloAt === picker.layerAt; onGo: picker.toggleSolo() }
            }
            // the tools keep the right; the stack's cost sits on the keys' line, at the options' column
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
                // the original and the new colour as one swatch, split down the middle, as Photoshop's
                // picker pairs them; held, the original stands in for the new to compare
                component Half: Rectangle {
                    property string tipText
                    width: Theme.ctl(18); height: parent.height
                    HoverHandler { id: halfHover; onHoveredChanged: hovered ? Tip.later(parent, () => Tip.show(parent.tipText, parent, parent.Window.window)) : (Tip.cancel(parent), Tip.hide(parent)) }
                }
                component CodeTool: GlyphKey { width: Math.round(Theme.btnH * 1.15) }
                // The whole entry, where its length costs nothing: the box
                // beside these holds a colour, and a stack of fills with their
                // own options does not fit in a text box anyone can read.
                CodeTool { objectName: "pickerCopy"; glyph: "copy"; tip: "Copy colour"; onGo: picker.copyEntry() }
                CodeTool { objectName: "pickerPaste"; glyph: "paste"; tip: "Paste colour"; onGo: picker.pasteEntry() }
                // the swatch shelf: a stack is a lot of work to build, and this
                // moves one between roles
                // not in a tint's popup: a tint is one colour, the shelf holds whole surfaces, and
                // the shelf taking the focus would close the popup under it
                CodeTool {
                    id: swatchKey
                    objectName: "pickerSwatches"
                    visible: !picker.single
                    glyph: "swatches"; tip: "Swatches"
                    onGo: swatchShelf.openBeside(swatchKey)
                }
                // Held, not toggled. Comparing is a glance, and a toggle you
                // can walk away from leaves the interface showing a value
                // nobody chose.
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

    // The gallery, beside this rather than inside it: a window can host
    // another.
    // a menu of its own: the settings window's belongs to the settings window
    DropMenu { id: pickerMenu }
    FillSelect { id: fillSelect; objectName: "fillSelect"; picker: picker; transientParent: picker }
    FillSettings { id: fillSettings; objectName: "fillSettings"; picker: picker; transientParent: picker }
    SwatchShelf { id: swatchShelf; objectName: "swatchShelf"; picker: picker; transientParent: picker }
    onVisibleChanged: if (!visible) {
        fillSelect.visible = false; fillSettings.visible = false; swatchShelf.visible = false
    }

}
}
