pragma Singleton
import QtQuick

// The draft: every appearance commit goes through here so it can be undone,
// and the theme-level acts (pick, save, save as, discard) ask before an edit
// is lost. A dialog is passed in by the window asking: { ask(msg, labels,
// cb(index)), prompt(msg, initial, cb(text|null)), promptMode(msg, initial,
// mode, cb(text|null, mode)) }.
QtObject {
    id: draft

    // ---- undo ------------------------------------------------------------
    // ThemeStore's: one step per commit wherever it came from (the editor,
    // Settings, the arranger); a switch, Save and Discard clear it
    readonly property int depth: (ThemeBackend.dirty, ThemeBackend.revision, ThemeBackend.editCount())
    readonly property bool canUndo: ThemeBackend.canUndo
    readonly property bool canRedo: ThemeBackend.canRedo
    function push(step) { }
    function undo() { ThemeBackend.undo() }
    function redo() { ThemeBackend.redo() }
    function clear() { }

    // ---- commits -----------------------------------------------------------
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
    // many roles in one write, one step (a colour group)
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
    // a slot's arrangement, before and after one change on the bar
    function layoutChanged(slot, before, after) { }

    // ---- the theme ---------------------------------------------------------
    function themeName(id) {
        for (const t of ThemeBackend.themes) if (t.id === id) return t.name
        return id
    }
    function editCount() {
        return draft.depth === 1 ? "1 edit" : draft.depth > 1 ? draft.depth + " edits" : "the edits"
    }
    // picking the active theme again does nothing; with edits, it asks
    function pick(id, dlg, then) {
        if (id === ThemeBackend.activeId) { if (then) then(); return }
        if (!ThemeBackend.dirty) { ThemeBackend.setActive(id); clear(); if (then) then(); return }
        const n = draft.depth
        const msg = ThemeBackend.activeName + " has " + (n > 0 ? (n === 1 ? "1 unsaved edit." : n + " unsaved edits.") : "unsaved edits.")
        const labels = ThemeBackend.activeBuiltIn ? ["Save as…", "Discard", "Cancel"] : ["Save", "Save as…", "Discard", "Cancel"]
        dlg.ask(msg, labels, (i) => {
            const what = labels[i]
            if (what === "Save") { ThemeBackend.saveActive(); ThemeBackend.setActive(id); clear() }
            else if (what === "Save as…") saveAs(dlg, () => { ThemeBackend.setActive(id); clear(); if (then) then() })
            else if (what === "Discard") { ThemeBackend.setActive(id); clear() }
            else return
            if (then && what !== "Save as…") then()
        })
    }
    // Save writes a user theme's edits; Custom colours are saved as a swatch (saveColours)
    readonly property bool canSave: ThemeBackend.dirty && !ThemeBackend.activeBuiltIn
    function save() {
        if (!canSave) return false
        const ok = ThemeBackend.saveActive()
        if (ok) clear()
        return ok
    }
    // a row's Custom colours become a named Light or Dark swatch; row "" is the worn one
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
    // ---- a theme tile's menu ----------------------------------------------
    readonly property var partLabels: ({ palette: "Colours", window: "Window", type: "Font", surfaces: "Surfaces",
                                         transparency: "Transparency", background: "Background", controls: "Controls",
                                         glyphs: "Glyphs", player: "Player bar", insets: "Spacing", borders: "Borders",
                                         startup: "Startup" })
    // the parts a tile offers, Borders after Window
    function takeableParts() {
        const l = ThemeBackend.themeParts().slice()
        l.splice(l.indexOf("window") + 1, 0, "borders")
        return l
    }
    // a theme's edited parts, on its own tile only: the worn theme is the one with edits
    function editedOf(id) { return id === ThemeBackend.activeId ? ThemeBackend.editedParts(id) : [] }
    // wear it (Revert once edited: as shipped), take several parts (takeParts(id)),
    // take one part now, its revert glyph when edited; favourite it, rename your own
    function tileRows(id, dlg, takeParts, favourite, toggleFavourite) {
        const edited = editedOf(id)
        const rows = [edited.length ? { label: "Revert", act: () => pick(id, dlg, () => ThemeBackend.revertTheme(id)) }
                                    : { label: "Wear whole theme", act: () => pick(id, dlg) }]
        // a recording is single-element edits: no Take while it runs
        const recording = ThemeBackend.recordAdvanced
        if (!recording) rows.push({ label: "Take parts…", act: () => takeParts(id) })
        const has = recording ? [] : ThemeBackend.partsOfTheme(id)
        const parts = recording ? [] : takeableParts().filter(p => has.indexOf(p) >= 0 || edited.indexOf(p) >= 0)
        if (parts.length) rows.push({ label: "Take", heading: true, rule: true })
        for (const p of parts) {
            const take = (part) => () => ThemeBackend.endTakeParts(true, id, [part])
            // two or more palettes: Colours opens them, its default first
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
