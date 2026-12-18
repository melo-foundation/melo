pragma Singleton
import QtQuick

QtObject {
    id: draft

    readonly property int depth: (ThemeBackend.dirty, ThemeBackend.revision, ThemeBackend.editCount())
    readonly property bool canUndo: ThemeBackend.canUndo
    readonly property bool canRedo: ThemeBackend.canRedo
    function push(step) { }
    function undo() { ThemeBackend.undo() }
    function redo() { ThemeBackend.redo() }
    function clear() { }

    function overrideOf(role) {
        const o = Settings.uiGet("paletteOverrides", ({})) || ({})
        return o[role]
    }
    function restoreRole(role, old) {
        if (old === undefined) ThemeBackend.discardRoles([role], false)
        else ThemeBackend.setPaletteColor(role, old)
    }
    function setRole(role, value) {
        const old = overrideOf(role)
        push({ undo: () => restoreRole(role, old), redo: () => ThemeBackend.setPaletteColor(role, value) })
        ThemeBackend.setPaletteColor(role, value)
    }
    function resetRole(role) {
        const old = overrideOf(role)
        if (old === undefined) return
        push({ undo: () => ThemeBackend.setPaletteColor(role, old), redo: () => ThemeBackend.discardRoles([role], false) })
        ThemeBackend.discardRoles([role], false)
    }
    function setRoles(patch) {
        const olds = ({})
        for (const r in patch) olds[r] = overrideOf(r)
        const back = () => {
            const set = ({}), drop = []
            for (const r in olds) { if (olds[r] === undefined) drop.push(r); else set[r] = olds[r] }
            if (drop.length) ThemeBackend.discardRoles(drop, false)
            if (Object.keys(set).length) ThemeBackend.setPalette(set)
        }
        push({ undo: back, redo: () => ThemeBackend.setPalette(patch) })
        ThemeBackend.setPalette(patch)
    }
    function current(key) {
        const v = ThemeBackend.authoredSetting(key)
        return v === undefined ? undefined : JSON.parse(JSON.stringify(v))
    }
    function setKey(key, value) {
        const old = current(key)
        if (JSON.stringify(old) === JSON.stringify(value)) return
        push({ undo: () => ThemeBackend.setThemeSetting(key, old), redo: () => ThemeBackend.setThemeSetting(key, value) })
        ThemeBackend.setThemeSetting(key, value)
    }
    function layoutChanged(slot, before, after) { }

    function themeName(id) {
        for (const t of ThemeBackend.themes) if (t.id === id) return t.name
        return id
    }
    function editCount() {
        return draft.depth === 1 ? "1 edit" : draft.depth > 1 ? draft.depth + " edits" : "the edits"
    }
    function pick(id, dlg, then, from) {
        if (id === ThemeBackend.activeId) { cancelReady(); if (then) then(); return }
        if (!ThemeBackend.dirty) { wear(id, then, from); return }
        const n = draft.depth
        const msg = ThemeBackend.activeName + " has " + (n > 0 ? (n === 1 ? "1 unsaved edit." : n + " unsaved edits.") : "unsaved edits.")
        const labels = ThemeBackend.activeBuiltIn ? ["Save as…", "Discard", "Cancel"] : ["Save", "Save as…", "Discard", "Cancel"]
        dlg.ask(msg, labels, (i) => {
            const what = labels[i]
            if (what === "Save") { ThemeBackend.saveActive(); wear(id, then, from) }
            else if (what === "Save as…") saveAs(dlg, () => wear(id, then, from))
            else if (what === "Discard") wear(id, then, from)
        })
    }
    function wear(id, then, from) {
        whenReady(id, "Wearing", () => { ThemeBackend.setActive(id); clear(); if (then) then() }, from)
    }

    property string readying: ""
    property string readyVerb: ""
    property string readyFrom: ""
    property int readyDone: 0
    property int readyTotal: 0
    property var readyThen: null
    property var loading: []
    property var held: []
    readonly property Component warmer: Component { Image { visible: false; asynchronous: true; cache: true } }
    function whenReady(id, verb, then, from) {
        for (const im of loading) im.destroy()
        loading = []
        readyThen = null
        const want = []
        for (const p of ThemeBackend.wearPictures(id)) {
            const url = String(p.url)
            if (!/^file:/i.test(url) || /\.(svgz?|pdf)$/i.test(url.split(/[?#]/)[0])) continue
            want.push(p.size === "natural" ? { source: url }
                      : { source: url, sourceSize: Qt.size(p.size === "native" ? 0 : 1024, 0) })
        }
        readying = id
        readyVerb = verb
        readyFrom = from || "tile"
        readyDone = 0
        readyTotal = want.length
        readyThen = then
        loading = want.map(props => {
            const im = warmer.createObject(null, props) as Image
            im.statusChanged.connect(settle)
            return im
        })
        settle()
    }
    function cancelReady() {
        for (const im of loading) im.destroy()
        loading = []
        readyThen = null
        readying = ""
        readyTotal = 0
    }
    function settle() {
        const done = loading.filter(im => im.status !== Image.Loading).length
        readyDone = done
        if (done < loading.length || !readyThen) return
        const then = readyThen, old = held
        readyThen = null
        held = loading
        loading = []
        readying = ""
        readyTotal = 0
        then()
        for (const im of old) im.destroy()
    }
    readonly property bool canSave: ThemeBackend.dirty && !ThemeBackend.activeBuiltIn
    function save() {
        if (!canSave) return false
        const ok = ThemeBackend.saveActive()
        if (ok) clear()
        return ok
    }
    function saveColours(dlg, row) {
        if (ThemeBackend.colourPresets.length === 0) return
        ThemeBackend.pickCustomColours(row || "")
        if (!ThemeBackend.colourCustom) return
        const from = ThemeBackend.colourPresets.find(p => p.id === ThemeBackend.wornColour)
        const base = (from ? String(from.name) : "Custom").replace(/ \d+$/, "")
        dlg.promptMode("Save colours", base + " 2", ThemeBackend.drawnKind(), (name, mode) => {
            if (name === null) return
            const n = String(name).trim()
            if (!n.length) { dlg.error("Name is empty. Type a name."); return }
            ThemeBackend.saveColourPreset(n, mode)
            if (!ThemeBackend.dirty) clear()
        })
    }
    function saveAs(dlg, then) {
        const base = ThemeBackend.activeName.replace(/ \d+$/, "")
        dlg.promptMode("Save as", base + " 2", ThemeBackend.drawnKind(), (name, mode) => {
            if (name === null) return
            const n = String(name).trim()
            if (!n.length) { dlg.error("Name is empty. Type a name."); return }
            ThemeBackend.saveThemeAs(n, ({ mode: mode }))
            clear()
            if (then) then()
        })
    }
    function isBuiltIn(id) {
        for (const t of ThemeBackend.themes) if (t.id === id) return t.builtIn === true
        return true
    }
    function rename(id, dlg) {
        dlg.prompt("Rename", themeName(id), (name) => {
            if (name === null) return
            const n = String(name).trim()
            if (!n.length) { dlg.error("Name is empty. Type a name."); return }
            ThemeBackend.renameTheme(id, n)
        })
    }
    function discard(dlg) {
        if (!ThemeBackend.dirty) return
        dlg.ask("Discard " + editCount() + " to " + ThemeBackend.activeName + "?", ["Discard", "Cancel"], (i) => {
            if (i === 0) { ThemeBackend.discard(); clear() }
        })
    }
    readonly property var partLabels: ({ palette: "Colours", window: "Window", type: "Font", surfaces: "Surfaces",
                                         transparency: "Transparency", background: "Background", controls: "Controls",
                                         glyphs: "Glyphs", player: "Player bar", insets: "Spacing", borders: "Borders",
                                         startup: "Startup" })
    function takeableParts() {
        const l = ThemeBackend.themeParts().slice()
        l.splice(l.indexOf("window") + 1, 0, "borders")
        return l
    }
    function editedOf(id) { return id === ThemeBackend.activeId ? ThemeBackend.editedParts(id) : [] }
    function tileRows(id, dlg, takeParts, favourite, toggleFavourite) {
        const edited = editedOf(id)
        const rows = [edited.length ? { label: "Revert", act: () => pick(id, dlg, () => ThemeBackend.revertTheme(id)) }
                                    : { label: "Wear whole theme", act: () => pick(id, dlg) }]
        const recording = ThemeBackend.recordAdvanced
        if (!recording) rows.push({ label: "Take parts…", act: () => takeParts(id) })
        const has = recording ? [] : ThemeBackend.partsOfTheme(id)
        const parts = recording ? [] : takeableParts().filter(p => has.indexOf(p) >= 0 || edited.indexOf(p) >= 0)
        if (parts.length) rows.push({ label: "Take", heading: true, rule: true })
        for (const p of parts) {
            const take = (part) => () => whenReady(id, "Taking", () => ThemeBackend.endTakeParts(true, id, [part]))
            const palettes = p === "palette" ? ThemeBackend.colourPresetsOf(id) : []
            const row = palettes.length > 1
                ? { label: partLabels[p], sub: true, rows: palettes.map(c => ({ label: String(c.name), act: take("palette:" + c.id) })) }
                : { label: partLabels[p] || p, act: has.indexOf(p) >= 0 ? take(p) : () => ThemeBackend.revertPart(id, p) }
            if (edited.indexOf(p) >= 0) { row.glyph = "revert"; row.glyphAct = () => ThemeBackend.revertPart(id, p) }
            rows.push(row)
        }
        rows.push({ label: favourite ? "Unfavourite" : "Favourite", rule: true, act: () => toggleFavourite(id) })
        if (!isBuiltIn(id)) rows.push({ label: "Rename…", act: () => rename(id, dlg) })
        return rows
    }
}
