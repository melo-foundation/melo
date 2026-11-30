// imports are prepended by tst_themefuzz: QtQuick, src/qml, its components and appearance
// The theme fuzzer's hands in the editor: the colour picker opened as the editor opens it
// (LookPanel.editColour, TintRows.editTint, MediaFilterRows' Edit), driven by its own
// functions, and what it shows read back as plain JSON.
Item {
    id: drv
    ColorPicker { id: picker; objectName: "fuzzPicker"; peer: tintPicker }
    ColorPicker { id: tintPicker; objectName: "fuzzTintPicker"; single: true; peer: picker }
    property var active: null
    property string target: ""      // node | tint | media
    property var where: ({})

    // keys sorted, so two values compare by their text
    function sorted(v) {
        if (v === null || v === undefined || typeof v !== "object") return v
        if (Theme.isList(v)) return Array.prototype.map.call(v, sorted)
        const o = {}
        Object.keys(v).sort().forEach(k => { if (v[k] !== undefined) o[k] = sorted(v[k]) })
        return o
    }
    function text(v) { return JSON.stringify(sorted(v === undefined ? null : v)) }
    function plain(v) { return v === undefined ? null : JSON.parse(JSON.stringify(v)) }

    function openNode(sel, scope, part) {
        const v = ThemeBackend.nodeValue(sel, scope, part)
        const start = v.refs !== undefined && v.refs !== null ? v.refs
                    : v.entry !== undefined && v.entry !== null ? v.entry
                    : v.colour && v.colour.length ? v.colour : part === "edge" ? "#808080" : "#808080"
        active = picker; target = "node"; where = ({ sel: sel, scope: scope, part: part })
        picker.open(start, ({ adaptive: true, blend: true, tints: true, skipUnchanged: true,
            preview: (c) => ThemeBackend.previewNode(sel, scope, part, -1, c),
            commit: (c) => ThemeBackend.setNode(sel, scope, part, c) }))
        return true
    }
    function tintById(id) { const ts = ThemeBackend.tints; for (let i = 0; i < ts.length; ++i) if (String(ts[i].id) === id) return ts[i]; return null }
    function openTint(id, layers) {
        const t = tintById(id)
        if (!t) return false
        active = tintPicker; target = "tint"; where = ({ id: id, layers: layers })
        tintPicker.open(String(t.entry || t.colour), ({ tint: t, layers: true,
            preview: (c) => ThemeBackend.previewTint(id, String(c), ""),
            commit: (c) => ThemeBackend.setTint(id, String(c)) }))
        if (layers) tintPicker.setTintMode(true)
        return true
    }
    function mediaLayers() {
        const mf = Theme.ts.mediaFilter
        const sh = mf !== undefined && mf !== null ? mf : (Theme.mediaShared() || ({ layers: [] }))
        const raw = typeof sh === "object" && sh.layers !== undefined ? sh.layers : sh
        return Theme.isList(raw) ? Array.prototype.slice.call(raw) : [raw]
    }
    function openMedia() {
        const start = ({ layers: mediaLayers() })
        const on = Theme.mediaOnOf(Theme.ts.mediaFilter !== undefined && Theme.ts.mediaFilter !== null ? Theme.ts.mediaFilter : (Theme.mediaShared() || ({ layers: [] })))
        const from = (e) => {
            const raw = e !== null && typeof e === "object" && e.layers !== undefined ? e.layers : [e]
            return Array.prototype.slice.call(raw).filter(l => Theme.isFilter(Theme.sourceOf(l)))
        }
        active = picker; target = "media"; where = ({})
        picker.open(start, ({ filters: true,
            preview: (e) => e === start ? Theme.endMediaPreview() : Theme.previewMedia("mediaFilter", { layers: from(e), on: on }),
            commit: (e) => { ThemeBackend.setThemeSetting("mediaFilter", ({ layers: from(e), on: on, onv: 2 })); Theme.endMediaPreview() } }))
        return true
    }
    function reopen() {
        if (target === "node") return openNode(where.sel, where.scope, where.part)
        if (target === "tint") return openTint(where.id, where.layers)
        if (target === "media") return openMedia()
        return false
    }

    // what the picker shows: its value, and for a tint its view and Apply and Position
    function shown() {
        const p = active
        if (!p) return "null"
        const out = { value: plain(p.currentValue()) }
        if (target === "tint") {
            out.view = p.tintLayers ? "layers" : "colour"
            const t = tintById(where.id) || ({})
            const e = Object.assign({}, t, p.tintEdit)
            if (p.tintLayers) { out.apply = e.apply || "follow"; out.position = e.position || "replace" }
        }
        return text(out)
    }
    // the preview the picker's timer would send now
    function flush() { const p = active; if (p && p.previewCb) p.sendPreview(p.previewValue()) }
    // reopened as it was left: a tint in the view OK was pressed in
    function ok() { const p = active; if (!p) return; if (target === "tint") where = ({ id: where.id, layers: p.tintLayers }); p.accept() }
    function cancel() { const p = active; if (p) p.reject() }
    // A code is quantised and carries no tints, but a pasted code copied again is the same code
    function codeStable() {
        const p = active
        const v = p.currentValue()
        if (typeof v === "string") return ""
        const c1 = Theme.entryToCode(v)
        const c2 = Theme.entryToCode(Theme.codeToEntry(c1))
        return c1 === c2 ? "" : c1 + "  ->  " + c2
    }
    // the part the picker opened on is set somewhere, not a fallback
    function openedSet() { return target !== "node" || String(ThemeBackend.nodeValue(where.sel, where.scope, where.part).from || "").length > 0 }

    // one of the picker's own actions; false when it does not apply here
    function act(a) {
        const p = active
        if (!p) return false
        const n = a.n
        if (n === "selectLayer") { if (p.compact || p.layerCount < 2) return false; p.selectLayer(a.i % p.layerCount); return true }
        if (n === "addLayer") { if (p.compact || p.layerCount >= 6) return false; p.addLayer(); return true }
        if (n === "removeLayer") { if (p.compact || p.layerCount < 2) return false; p.removeLayer(); return true }
        if (n === "moveLayer") { if (p.compact || p.layerCount < 2) return false; p.moveLayer(a.d); return true }
        if (n === "source") {
            if (p.compact) return false
            const modes = p.sourceModes
            let k = modes[a.i % modes.length]
            if (p.layerAt === 0 && !p.filtersOnly && Theme.isFilter(k)) return false
            p.sourceMode = k; p.livePreview(); return true
        }
        if (n === "option") {
            if (p.compact) return false
            const t = Theme.fillOptions(p.sourceMode)
            if (!t.length) return false
            const o = t[a.i % t.length]
            const lo = o.from !== undefined ? o.from : 0, hi = o.to !== undefined ? o.to : 1
            p.setOption(o.name, lo + (hi - lo) * a.f); return true
        }
        if (n === "editColour") { const c = p.stops.length; p.editColour(c ? (a.i % (c + 1)) - 1 : -1); return true }
        if (n === "addStop") { if (p.compact || !p.hasPalette) return false; p.addStop(); return true }
        if (n === "removeStop") { if (p.compact || !p.hasPalette) return false; if (p.editing < 0) { if (!p.stops.length) return false; p.editColour(a.i % p.stops.length) } p.removeStop(); return true }
        if (n === "wheel") { if (!p.needsColour) return false; p.loadOnWheel(Qt.color(a.hex)); p.livePreview(); return true }
        if (n === "opacity") { if (p.compact) return false; p.layerOpacity = a.f; p.livePreview(); return true }
        if (n === "blend") { if (p.compact || !p.blendable) return false; const b = p.blendChoices; p.blendMode = b[a.i % b.length]; p.livePreview(); return true }
        if (n === "mask") { if (p.compact) return false; p.layerMask = ["all", "edge", "core"][a.i % 3]; p.livePreview(); return true }
        if (n === "followTint") {
            if (!p.tintable) return false
            const ts = ThemeBackend.tints
            p.followTint(a.i < ts.length ? String(ts[a.i].id) : ""); return true
        }
        if (n === "followDesktop") {
            if (!p.needsColour) return false
            p.followDesktop(a.i % 2 ? "system:window" : "systemaccent:#3060ff"); return true
        }
        if (n === "placeLayers") { if (!p.editRef) return false; p.placeLayers(a.on); return true }
        if (n === "palAt") {
            if (p.sourceMode !== "palette" && p.sourceMode !== "dither" && p.sourceMode !== "posterize") return false
            p.setPaletteAt(a.i % 6, a.hex === "" ? null : a.hex); return true
        }
        if (n === "tintEnd") {
            if (p.sourceMode !== "tint") return false
            p.setTintEnd(a.i % 2 ? "light" : "dark", a.hex === "" ? undefined : a.hex); return true
        }
        if (n === "tintMode") { if (target !== "tint") return false; p.setTintMode(a.on); return true }
        if (n === "tintApply" || n === "tintPosition") {
            if (target !== "tint" || !p.tintLayers) return false
            const vs = n === "tintApply" ? ["follow", "forced", "always"] : ["replace", "under", "over"]
            p.tintEditWith(n === "tintApply" ? "apply" : "position", vs[a.i % 3])
            if (p.previewCb) p.sendPreview(p.previewValue())
            return true
        }
        if (n === "paste") {
            const v = p.currentValue()
            if (typeof v === "string") return false
            p.applyText(Theme.entryToCode(v)); p.syncHex(true); p.livePreview(); return true
        }
        return false
    }
    // Nested "Edit tint…" from inside a role picker: edits the followed tint and accepts it
    function editNestedTint(hex) {
        if (!picker.editRef) return ""
        picker.editTint(String(picker.editRef.id), null)
        if (!picker.tintPicker) return ""
        picker.tintPicker.loadOnWheel(Qt.color(hex))
        picker.tintPicker.livePreview()
        picker.tintPicker.accept()
        return picker.current.toString()
    }
    function pickerOpen() { return picker.visible || !!picker.previewCb }
    function tintPickerOpen() { return tintPicker.visible || !!tintPicker.previewCb }
}
