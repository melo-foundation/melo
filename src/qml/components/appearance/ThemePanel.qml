import QtQuick
import QtQuick.Window
import ".."
import "../.."
import "presetrows.js" as PresetRows
import "editorwin.js" as W

// The whole theme: its colour and transparency presets, advanced entries, tints,
// the shift over every colour, and its splash and startup sound.
Flickable {
    id: tp
    // a Find choice's row: scrolled to and marked
    Connections { target: ThemeEdit; function onRevealGenChanged() { if (tp.visible) ThemeEdit.flash(W.reveal(tp, ThemeEdit.reveal)) } }
    property var ed: null
    objectName: "panel:theme"
    visible: ThemeEdit.panel === "theme"
    contentHeight: body.implicitHeight + Theme.gap(12)
    clip: true
    boundsBehavior: Flickable.StopAtBounds

    readonly property bool allShifted: { const s = ThemeBackend.allShift; return s.hmode === "set" || s.l !== 0 || s.c !== 1 || s.h % 360 !== 0 }

    // ---- presets: the worn one's acts ----
    function presetOf(list, id) {
        for (const p of list) if (p.id === id) return p
        return null
    }
    function askName(title, initial, then) {
        tp.ed.dlg.prompt(title, initial, (name) => {
            if (name === null) return
            const n = String(name).trim()
            if (!n.length) { tp.ed.dlg.error("Name is empty. Type a name."); return }
            then(n)
        })
    }
    function colourMenu(from) {
        const id = ThemeBackend.wornColour, p = tp.presetOf(ThemeBackend.colourPresets, id)
        const own = p !== null && !p.builtIn
        const kind = p && (p.mode === "light" || p.mode === "dark" || p.mode === "desktop") ? p.mode
                   : ThemeBackend.colourMode === "light" ? "light" : "dark"
        const rows = [{ label: "Save as preset…", act: () => tp.askName("Save as preset", p ? p.name + " 2" : ThemeBackend.activeName, (n) => {
            const kinds = kind === "light" ? ["Light", "Dark", "Desktop"]
                        : kind === "desktop" ? ["Desktop", "Light", "Dark"]
                        : ["Dark", "Light", "Desktop"]
            // after the key that accepted the name, or it answers this too
            Qt.callLater(() => tp.ed.dlg.ask("Preset mode?", kinds.concat(["Cancel"]), (i) => {
                if (i < 3) tp.afterPreset(ThemeBackend.saveColourPreset(n, kinds[i].toLowerCase()), n) }))
        }) }]
        if (own && ThemeBackend.colourCustom) rows.push({ label: "Update preset", act: () => ThemeBackend.updatePreset("colours", id) })
        if (own) {
            rows.push({ label: "Rename…", rule: true, act: () => tp.askName("Rename preset", p.name, (n) => ThemeBackend.renamePreset("colours", id, n)) })
            rows.push({ label: "Light", check: p.mode === "light", act: () => ThemeBackend.setPresetMode(id, "light") })
            rows.push({ label: "Dark", check: p.mode === "dark", act: () => ThemeBackend.setPresetMode(id, "dark") })
            rows.push({ label: "Desktop", check: p.mode === "desktop", act: () => ThemeBackend.setPresetMode(id, "desktop") })
        }
        if (p && !ThemeBackend.activeBuiltIn) rows.push({ label: "Set as default", rule: !own, act: () => ThemeBackend.setDefaultPreset("colours", id) })
        if (own) rows.push({ label: "Delete", rule: true, act: () => tp.deletePreset("colours", p) })
        tp.ed.openAt(from, rows)
    }
    function transparencyMenu(from) {
        const id = ThemeBackend.wornTransparency, p = tp.presetOf(ThemeBackend.transparencyPresets, id)
        const own = p !== null && !p.builtIn
        const rows = [{ label: "Save as preset…", act: () => tp.askName("Save as preset", p ? p.name + " 2" : ThemeBackend.activeName,
                                                                        (n) => tp.afterPreset(ThemeBackend.saveTransparencyPreset(n), n)) }]
        if (own && ThemeBackend.transparencyCustom) rows.push({ label: "Update preset", act: () => ThemeBackend.updatePreset("transparency", id) })
        if (own) rows.push({ label: "Rename…", rule: true, act: () => tp.askName("Rename preset", p.name, (n) => ThemeBackend.renamePreset("transparency", id, n)) })
        if (p && !ThemeBackend.activeBuiltIn) rows.push({ label: "Set as default", rule: !own, act: () => ThemeBackend.setDefaultPreset("transparency", id) })
        if (own) rows.push({ label: "Delete", rule: true, act: () => tp.deletePreset("transparency", p) })
        tp.ed.openAt(from, rows)
    }
    function afterPreset(id, name) { if (!id || !id.length) tp.ed.say("Could not save " + name + ".") }
    function deletePreset(kind, p) {
        tp.ed.dlg.ask("Delete " + p.name + "?", ["Delete", "Cancel"], (i) => { if (i === 0) ThemeBackend.deletePreset(kind, p.id) })
    }
    function pickPreset(kind, id) {
        if (kind === "transparency") { ThemeBackend.pickTransparency(id); return }
        const p = tp.presetOf(ThemeBackend.colourPresets, id)
        const mode = p && (p.mode === "light" || p.mode === "dark") ? p.mode
                   : ThemeBackend.colourMode === "light" ? "light" : "dark"
        ThemeBackend.pickColour(mode, id)
    }
    // ---- custom palette keys (own.*) ----
    property bool ownExpanded: false
    readonly property var ownKeys: (ThemeBackend.revision, ThemeBackend.palette,
                                    typeof ThemeBackend.ownKeys === "function" ? ThemeBackend.ownKeys() : [])
    function addOwnKey() {
        tp.askName("New custom key", "accent2", (n) => {
            const clean = n.replace(/^own\./, "").replace(/[@:\s/]+/g, "")
            if (!clean.length) { tp.ed.dlg.error("Key name is invalid."); return }
            const key = "own." + clean
            if (tp.ownKeys.indexOf(key) >= 0) { tp.ed.dlg.error(key + " already exists."); return }
            ThemeBackend.setPaletteColor(key, Theme.roleColour("accent").toString())
            tp.ownExpanded = true
        })
    }
    function editOwnKey(key) {
        const cur = Theme.entryOf(key)
        tp.ed.picker.open(cur !== undefined ? cur : "#808080", ({
            adaptive: true, tints: true, blend: true, roles: true,
            preview: (c) => ThemeBackend.previewPaletteColor(key, c),
            commit: (c) => ThemeBackend.setPaletteColor(key, c)
        }))
    }
    function ownKeyMenu(from, key) {
        const rows = [{ label: "Edit…", act: () => tp.editOwnKey(key) },
                      { label: "Rename…", act: () => tp.askName("Rename custom key", key.slice(4), (n) => {
                          const clean = n.replace(/^own\./, "").replace(/[@:\s/]+/g, "")
                          if (!clean.length) return
                          if (!ThemeBackend.renameOwnKey(key, "own." + clean)) tp.ed.say("Could not rename " + key + ".")
                      }) }]
        if (!/(Hover|Press)$/.test(key)) {
            if (tp.ownKeys.indexOf(key + "Hover") < 0)
                rows.push({ label: "Add Hover state", rule: true, act: () => ThemeBackend.setPaletteColor(key + "Hover", Theme.entryOf(key) || "#808080") })
            if (tp.ownKeys.indexOf(key + "Press") < 0)
                rows.push({ label: "Add Press state", act: () => ThemeBackend.setPaletteColor(key + "Press", Theme.entryOf(key) || "#808080") })
        }
        rows.push({ label: "Delete", rule: true, act: () => ThemeBackend.removeOwnKey(key) })
        tp.ed.openAt(from, rows)
    }
    // the colour list's Custom, as Settings shows it among the swatches
    readonly property var colourCustom: PresetRows.wornCustom(ThemeBackend, ThemeBackend.colourPresets)
    function presetSelect(from, kind) {
        const list = kind === "transparency" ? ThemeBackend.transparencyPresets : ThemeBackend.colourPresets
        const custom = kind === "transparency" ? null : tp.colourCustom
        const worn = custom && custom.picked ? "" : kind === "transparency" ? ThemeBackend.wornTransparency : ThemeBackend.wornColour
        const rows = list.map((p, i) => ({ label: String(p.name), check: p.id === worn,
                                           rule: i > 0 && !p.builtIn && list[i - 1].builtIn,
                                           act: () => tp.pickPreset(kind, p.id) }))
        if (custom) rows.push({ label: String(custom.name), check: custom.picked === true, rule: true,
                                act: () => ThemeBackend.pickCustomColours(String(custom.mode || "")) })
        tp.ed.openAt(from, rows)
    }

    // ---- startup: the splash and the startup sound (theme-format.md, startup) ----
    readonly property var splash: { const v = ThemeBackend.authoredSettings.splash; return v && typeof v === "object" ? v : ({}) }
    readonly property var startSound: { const v = ThemeBackend.authoredSettings.startSound; return v && typeof v === "object" ? v : ({}) }
    function fileName(ref) { return decodeURIComponent(String(ref).split("/").pop()) }
    function splashLabel() {
        const l = tp.splash.look
        if (typeof l === "string" && l.length) return l
        if (l && typeof l === "object") return tp.followsTheme ? "Theme colours" : "Custom"
        if (typeof tp.splash.image === "string" && tp.splash.image.length) return tp.fileName(tp.splash.image)
        return "melo's"
    }
    // Custom: the lockup in a copy of the theme's entries now, each then the user's to change
    function colourLook() {
        const p = ThemeBackend.palette
        return { name: "theme", cut: true, parts: { tile: p.accent || "#3060ff", glyph: p.text || "#ffffff", wordmark: p.text || "#ffffff" } }
    }
    // Theme colours: the parts name palette roles and follow them
    readonly property var themeParts: ({ tile: "accent", glyph: "text", wordmark: "text" })
    function themeLook() {
        const parts = {}
        for (const k in tp.themeParts) parts[k] = { role: tp.themeParts[k] }
        return { name: "theme", cut: true, parts: parts }
    }
    readonly property bool followsTheme: {
        const l = tp.splash.look
        if (!l || typeof l !== "object" || !l.parts || l.masks) return false
        const ks = Object.keys(l.parts)
        return ks.length > 0 && ks.every((k) => l.parts[k] && l.parts[k].role === tp.themeParts[k])
    }
    // an own look: its parts' entries and masks (SplashScene.qml)
    readonly property var ownLook: tp.splash.look && typeof tp.splash.look === "object" ? tp.splash.look : null
    readonly property var splashParts: [{ id: "tile", label: "Tile" }, { id: "glyph", label: "Glyph" },
                                        { id: "wordmark", label: "Wordmark" }, { id: "top", label: "Top" }]
    function editLook(fn) {
        const look = JSON.parse(JSON.stringify(tp.ownLook || {}))
        if (!look.parts) look.parts = {}
        fn(look)
        if (look.masks && !Object.keys(look.masks).length) delete look.masks
        AppearanceDraft.setKey("splash", tp.sized({ look: look }))
    }
    function partEntry(part) {
        const e = tp.ownLook && tp.ownLook.parts ? tp.ownLook.parts[part] : undefined
        // a part naming a role draws that role's entry
        if (e && typeof e === "object" && typeof e.role === "string") return (ThemeBackend.palette, Theme.entryOf(e.role))
        return e !== undefined ? e : part === "top" ? "#00000000" : "#ffffff"
    }
    function maskOf(part) {
        const m = tp.ownLook && tp.ownLook.masks ? tp.ownLook.masks[part] : null
        return m && typeof m.image === "string" ? m.image : ""
    }
    function editPart(part) {
        tp.ed.picker.open(tp.partEntry(part), ({
            adaptive: true, tints: true, blend: true, roles: true,
            commit: (c) => tp.editLook((l) => { l.parts[part] = c })
        }))
    }
    function partMenu(from, part) {
        const cur = tp.ownLook && tp.ownLook.parts ? tp.ownLook.parts[part] : null
        const curRole = cur && typeof cur === "object" && typeof cur.role === "string" ? cur.role : ""
        const rows = [{ label: "Mask…", act: () => Portal.openFile("editor-splash-mask:" + part, "Splash mask", "Images",
                                                                   ["*.png", "*.webp", "*.svg"], false) },
                      { label: "melo's mask", check: !tp.maskOf(part).length,
                        act: () => tp.editLook((l) => { if (l.masks) delete l.masks[part] }) }]
        if (part === "glyph") rows.push({ label: "Shown", rule: true, check: tp.ownLook && !tp.ownLook.cut,
                                          act: () => tp.editLook((l) => { l.cut = !l.cut }) })
        rows.push({ label: "Follow role", heading: true, rule: true })
        for (const r of [["accent", "Accent"], ["text", "Text"], ["textDim", "Text dim"], ["window", "Window"], ["card", "Card"]])
            rows.push({ label: r[1], check: curRole === r[0], act: () => tp.editLook((l) => { l.parts[part] = { role: r[0] } }) })
        tp.ed.openAt(from, rows)
    }
    function splashMenu(from) {
        const rows = [{ label: "melo's", check: tp.splashLabel() === "melo's", act: () => AppearanceDraft.setKey("splash", {}) },
                      { label: "Theme colours", check: tp.followsTheme, act: () => AppearanceDraft.setKey("splash", tp.sized({ look: tp.themeLook() })) },
                      { label: "Custom", check: tp.ownLook !== null && !tp.followsTheme, act: () => AppearanceDraft.setKey("splash", tp.sized({ look: tp.colourLook() })) }]
        const named = typeof tp.splash.look === "string" ? tp.splash.look : ""
        if (named.length) rows.push({ label: "Copy of " + named, act: () => {
            const l = ThemeBackend.splashLook(named)
            if (l && l.parts) AppearanceDraft.setKey("splash", tp.sized({ look: { name: "theme", cut: l.cut === true, parts: l.parts } }))
        } })
        rows.push({ label: "Picture…", act: () => Portal.openFile("editor-splash", "Splash picture", "Images",
                                                                 ["*.png", "*.webp", "*.jpg", "*.jpeg", "*.gif", "*.bmp", "*.svg"], false) })
        ThemeBackend.splashLooks().forEach((n, i) => rows.push({ label: n, rule: i === 0, check: tp.splash.look === n,
                                                                 act: () => AppearanceDraft.setKey("splash", tp.sized({ look: n })) }))
        tp.ed.openAt(from, rows)
    }
    // the splash's size: 100% is the picture at half its pixels, a look at 560x200
    readonly property var splashScales: [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]
    readonly property real splashScale: typeof tp.splash.scale === "number" && tp.splash.scale > 0 ? tp.splash.scale : 1
    // a new splash keeps the size picked
    function sized(o) {
        if (tp.literal) o.size = JSON.parse(JSON.stringify(tp.literal))
        else if (tp.splash.size === "actual" && o.image) o.size = "actual"
        else if (tp.splashScale !== 1) o.scale = tp.splashScale
        return o
    }
    function scaleMenu(from) {
        const rows = tp.splashScales.map((k) => ({ label: Math.round(k * 100) + "%",
            check: !tp.literal && !tp.actual && Math.abs(tp.splashScale - k) < 0.001,
            act: () => {
                const sp = JSON.parse(JSON.stringify(tp.splash))
                delete sp.size
                if (k === 1) delete sp.scale; else sp.scale = k
                AppearanceDraft.setKey("splash", sp)
            } }))
        // a picture one picture pixel to a device pixel, as image viewers' actual size
        if (tp.isPicture) rows.push({ label: "Actual pixels", rule: true, check: tp.actual, act: () => {
            const sp = JSON.parse(JSON.stringify(tp.splash))
            delete sp.scale
            sp.size = "actual"
            AppearanceDraft.setKey("splash", sp)
        } })
        tp.ed.openAt(from, rows)
    }
    // A literal size, in logical px (before the display scale) or device px (after it):
    // it takes the place of scale. The natural size: a picture's half pixels, a look's 560 x 200.
    Image { id: natImg; visible: false; asynchronous: false; source: typeof tp.splash.image === "string" ? tp.splash.image : "" }
    readonly property bool isPicture: typeof tp.splash.image === "string" && tp.splash.image.length > 0 && !tp.splash.look
    readonly property size pictureSize: natImg.status === Image.Ready && natImg.implicitWidth > 0
                                        ? Qt.size(natImg.implicitWidth, natImg.implicitHeight) : Qt.size(1120, 400)
    readonly property size natural: tp.isPicture ? Qt.size(tp.pictureSize.width / 2, tp.pictureSize.height / 2) : Qt.size(560, 200)
    readonly property var literal: { const v = tp.splash.size; return v && typeof v === "object" && v.w > 0 && v.h > 0 ? v : null }
    readonly property bool actual: tp.splash.size === "actual" && tp.isPicture
    readonly property real dpr: Screen.devicePixelRatio > 0 ? Screen.devicePixelRatio : 1
    // the unit the fields show: the literal size's, else the one last picked
    property string unitPick: "px"
    readonly property string sizeUnit: tp.literal ? (tp.literal.unit === "device" ? "device" : "px") : tp.unitPick
    readonly property size shownSize: {
        const k = tp.sizeUnit === "device" ? tp.dpr : 1
        if (tp.literal) return Qt.size(tp.literal.w, tp.literal.h)
        if (tp.actual) return Qt.size(Math.round(tp.pictureSize.width / tp.dpr * k), Math.round(tp.pictureSize.height / tp.dpr * k))
        return Qt.size(Math.round(tp.natural.width * tp.splashScale * k), Math.round(tp.natural.height * tp.splashScale * k))
    }
    // W and H move together until unlinked; a size off the natural aspect starts unlinked
    property bool sizeLinked: true
    onLiteralChanged: if (tp.literal) tp.sizeLinked = Math.abs(tp.literal.w / tp.literal.h - tp.natural.width / tp.natural.height) < 0.02
    function writeSize(w, h, unit) {
        const sp = JSON.parse(JSON.stringify(tp.splash))
        delete sp.scale
        sp.size = unit === "device" ? { w: w, h: h, unit: "device" } : { w: w, h: h }
        AppearanceDraft.setKey("splash", sp)
    }
    function setSide(side, text) {
        const n = Math.round(Number(String(text).trim()))
        if (!(n >= 16 && n <= 8192)) return false
        const ar = tp.natural.width / tp.natural.height
        let w = tp.shownSize.width, h = tp.shownSize.height
        if (side === "w") { w = n; if (tp.sizeLinked) h = Math.max(16, Math.round(n / ar)) }
        else { h = n; if (tp.sizeLinked) w = Math.max(16, Math.round(n * ar)) }
        tp.writeSize(w, h, tp.sizeUnit)
        return true
    }
    // the same size in the other unit
    function setUnit(unit) {
        if (unit === tp.sizeUnit) return
        const k = unit === "device" ? tp.dpr : 1 / tp.dpr
        const w = Math.round(tp.shownSize.width * k), h = Math.round(tp.shownSize.height * k)
        tp.unitPick = unit
        if (tp.literal) tp.writeSize(w, h, unit)
    }
    function unitMenu(from) {
        tp.ed.openAt(from, [{ label: "px", check: tp.sizeUnit === "px", act: () => tp.setUnit("px") },
                            { label: "device px", check: tp.sizeUnit === "device", act: () => tp.setUnit("device") }])
    }
    function soundMenu(from) {
        tp.ed.openAt(from, [{ label: "melo's", act: () => AppearanceDraft.setKey("startSound", {}) },
                            { label: "File…", act: () => Portal.openFile("editor-start-sound", "Startup sound", "Sounds",
                                                                         ["*.ogg", "*.oga", "*.opus", "*.mp3", "*.flac", "*.wav"], false) }])
    }
    Connections {
        target: typeof Portal !== "undefined" ? Portal : null
        function onPicked(tag, paths) {
            const mask = String(tag).indexOf("editor-splash-mask:") === 0 ? String(tag).slice(19) : ""
            if ((tag !== "editor-splash" && tag !== "editor-start-sound" && !mask.length) || !paths.length) return
            const r = ThemeBackend.startupFile(paths[0]) || ({})
            if (!r.ok) { tp.ed.say("Could not use " + tp.fileName(paths[0]) + ": " + String(r.error || "unreadable")); return }
            if (mask.length) tp.editLook((l) => { if (!l.masks) l.masks = {}; l.masks[mask] = { image: r.ref } })
            else if (tag === "editor-splash") AppearanceDraft.setKey("splash", tp.sized({ image: r.ref }))
            else AppearanceDraft.setKey("startSound", { src: r.ref })
        }
    }

    Column {
        id: body
        width: tp.width

        ARow {
            objectName: "rowColourPreset"
            label: "Colours"
            valueShown: false
            controlWidth: Theme.sp(150) + Theme.gap(4) + Theme.ctl(22)
            Row {
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.gap(4)
                SelectHead {
                    id: colourSel
                    objectName: "editorColourPreset"
                    width: Theme.sp(150); height: Theme.sp(24)
                    enabled: ThemeBackend.colourPresets.length > 0
                    label: (tp.colourCustom && tp.colourCustom.picked ? tp.colourCustom
                            : tp.presetOf(ThemeBackend.colourPresets, ThemeBackend.wornColour) || { name: "None" }).name
                    menu: tp.ed.menu
                    onClicked: tp.presetSelect(colourSel, "colours")
                }
                PushButton {
                    id: colourMore
                    objectName: "editorColourPresetMenu"
                    width: Theme.ctl(22); height: Theme.sp(22); pad: 0; label: Theme.mark("more"); fontSize: 12
                    onClicked: tp.colourMenu(colourMore)
                }
            }
        }
        AdvancedEntries {
            visible: ThemeBackend.colourPresets.length > 0
            menu: tp.ed.menu
            hostWindow: tp.ed
            names: tp.ed.names
        }
        ARow {
            objectName: "rowTransparencyPreset"
            label: "Transparency"
            edited: ThemeBackend.transparencyCustom
            valueShown: false
            controlWidth: Theme.sp(150) + Theme.gap(4) + Theme.ctl(22)
            Row {
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.gap(4)
                SelectHead {
                    id: transSel
                    objectName: "editorTransparencyPreset"
                    width: Theme.sp(150); height: Theme.sp(24)
                    enabled: ThemeBackend.transparencyPresets.length > 0
                    label: (tp.presetOf(ThemeBackend.transparencyPresets, ThemeBackend.wornTransparency) || { name: "None" }).name
                    menu: tp.ed.menu
                    onClicked: tp.presetSelect(transSel, "transparency")
                }
                PushButton {
                    id: transMore
                    objectName: "editorTransparencyPresetMenu"
                    width: Theme.ctl(22); height: Theme.sp(22); pad: 0; label: Theme.mark("more"); fontSize: 12
                    onClicked: tp.transparencyMenu(transMore)
                }
            }
        }

        Repeater {
            model: ThemeBackend.themeOptions
            ARow {
                id: optRow
                required property var modelData
                objectName: "editorOption:" + modelData.id
                label: String(modelData.name)
                valueShown: false
                controlWidth: optSeg.width
                SegmentPick {
                    id: optSeg
                    key: "editorOption:" + optRow.modelData.id
                    anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                    options: optRow.modelData.values
                    value: optRow.modelData.value
                    onPicked: (v) => ThemeBackend.pickOption(optRow.modelData.id, v)
                }
            }
        }

        Rule { role: "divider"; width: parent.width; height: Theme.hairline }
        TintRows {
            width: body.width
            ed: tp.ed
        }
        // custom palette keys (`own.<name>`)
        ARow {
            objectName: "rowOwnKeys"
            label: "Custom keys"
            value: String(tp.ownKeys.length)
            controlWidth: ownBtns.implicitWidth
            Row {
                id: ownBtns
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.gap(4)
                PushButton {
                    objectName: "ownKeyAdd"
                    height: Theme.sp(22); label: "Add"; fontSize: 11
                    onClicked: tp.addOwnKey()
                }
                PushButton {
                    objectName: "ownKeysExpand"
                    visible: tp.ownKeys.length > 0
                    width: Theme.ctl(22); height: Theme.sp(22); pad: 0
                    label: Theme.mark(tp.ownExpanded ? "open" : "closed"); fontSize: 10
                    onClicked: tp.ownExpanded = !tp.ownExpanded
                }
            }
        }
        Repeater {
            model: tp.ownExpanded ? tp.ownKeys : []
            ARow {
                id: okRow
                required property string modelData
                objectName: "ownKey:" + modelData
                label: modelData.slice(4)
                value: ""
                valueShown: false
                controlWidth: Theme.ctl(40) + Theme.gap(4) + Theme.ctl(22)
                Row {
                    anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(4)
                    Surface {
                        objectName: "ownSwatch:" + okRow.modelData
                        width: Theme.ctl(40); height: Theme.sp(22); radius: Theme.radii.medium
                        role: Theme.faceOf("button", okMa.containsMouse, okMa.pressed)
                        borderWidth: Theme.hairline
                        borderRole: okMa.containsMouse ? "borderStrong" : "border"
                        EntryChip {
                            anchors.centerIn: parent
                            width: Theme.ctl(24); height: Theme.ctl(12)
                            entry: (ThemeBackend.palette, Theme.entryOf(okRow.modelData))
                            fallback: "#808080"
                        }
                        MouseArea { id: okMa; anchors.fill: parent; hoverEnabled: true; onClicked: tp.editOwnKey(okRow.modelData) }
                    }
                    PushButton {
                        id: okMore
                        objectName: "ownMenu:" + okRow.modelData
                        width: Theme.ctl(22); height: Theme.sp(22); pad: 0
                        label: Theme.mark("more"); fontSize: 12
                        onClicked: tp.ownKeyMenu(okMore, okRow.modelData)
                    }
                }
            }
        }
        // over every colour, tinted or not
        ARow {
            objectName: "tint:All colours"
            label: "All colours"
            edited: tp.allShifted
            controlWidth: resetAll.implicitWidth
            PushButton {
                id: resetAll
                objectName: "allShiftReset"
                visible: tp.allShifted
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                height: Theme.sp(22); label: "Reset"; fontSize: 11
                onClicked: ThemeBackend.setAllShift(0, 1, 0)
            }
        }
        TintShiftRows { all: true; menu: tp.ed.menu }

        Rule { role: "divider"; width: parent.width; height: Theme.hairline }
        ARow {
            objectName: "rowMediaFilter"
            label: "Media filter"
            value: Theme.mediaArtCode.length || Theme.mediaVideoCode.length || Theme.mediaChannelsCode.length
                   || Theme.mediaVisualizerCode.length ? "On" : "None"
            controlWidth: mfEdit.implicitWidth
            PushButton {
                id: mfEdit
                objectName: "editMediaFilter"
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                height: Theme.sp(22); label: "Edit"; fontSize: 11
                onClicked: { ThemeEdit.clear(); ThemeEdit.element = "mediaFilter"; tp.ed.showIn("look", "mediaFilterRows") }
            }
        }
        ARow {
            objectName: "rowSplash"
            label: "Splash"
            valueShown: false
            controlWidth: Theme.sp(150)
            SelectHead {
                id: splashSel
                objectName: "editorSplash"
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                width: Theme.sp(150); height: Theme.sp(24)
                label: tp.splashLabel()
                menu: tp.ed.menu
                onClicked: tp.splashMenu(splashSel)
            }
        }
        ARow {
            objectName: "rowSplashSize"
            visible: tp.splashLabel() !== "melo's"
            label: "Size"
            valueShown: false
            controlWidth: Theme.sp(56) * 2 + Theme.sp(14) + Theme.ctl(22) * 2 + Theme.sp(76) + Theme.gap(4) * 5
            Row {
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.gap(4)
                Repeater {
                    model: ["w", "h"]
                    Row {
                        id: sideRow
                        required property string modelData
                        required property int index
                        spacing: Theme.gap(4)
                        InkText {
                            visible: sideRow.index === 1
                            anchors.verticalCenter: parent.verticalCenter
                            text: "×"; ink: "textSoft"
                            font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                        }
                        Surface {
                            width: Theme.sp(56); height: Theme.sp(24)
                            radius: Theme.radiusMd
                            role: "input"; borderWidth: Theme.hairline
                            borderRole: sideIn.activeFocus ? "borderStrong" : "border"
                            TextInput {
                                id: sideIn
                                objectName: "editorSplash" + (sideRow.modelData === "w" ? "W" : "H")
                                anchors.fill: parent
                                anchors.leftMargin: Theme.gap(6); anchors.rightMargin: Theme.gap(6)
                                verticalAlignment: TextInput.AlignVCenter
                                horizontalAlignment: TextInput.AlignRight
                                color: Theme.text
                                clip: true
                                selectByMouse: true
                                inputMethodHints: Qt.ImhDigitsOnly
                                validator: IntValidator { bottom: 0; top: 8192 }
                                font { pixelSize: Theme.fs(11); family: Theme.fontFamily; features: { "tnum": 1 } }
                                readonly property int shown: sideRow.modelData === "w" ? tp.shownSize.width : tp.shownSize.height
                                text: String(shown)
                                onShownChanged: if (!activeFocus) text = String(shown)
                                onEditingFinished: if (!tp.setSide(sideRow.modelData, text)) text = String(shown)
                            }
                        }
                    }
                }
                IconButton {
                    objectName: "editorSplashLink"
                    anchors.verticalCenter: parent.verticalCenter
                    frameWidth: Theme.ctl(22); frameHeight: Theme.sp(22)
                    name: "link"
                    size: Theme.glyph(12)
                    framed: true
                    active: tp.sizeLinked
                    hovered: linkHit.containsMouse
                    pressed: linkHit.pressed
                    MouseArea { id: linkHit; anchors.fill: parent; hoverEnabled: true; onClicked: tp.sizeLinked = !tp.sizeLinked }
                }
                SelectHead {
                    id: unitSel
                    objectName: "editorSplashUnit"
                    anchors.verticalCenter: parent.verticalCenter
                    width: Theme.sp(76); height: Theme.sp(24)
                    label: tp.sizeUnit === "device" ? "device px" : "px"
                    menu: tp.ed.menu
                    onClicked: tp.unitMenu(unitSel)
                }
                PushButton {
                    id: scaleSel
                    objectName: "editorSplashSize"
                    width: Theme.ctl(22); height: Theme.sp(22); pad: 0
                    label: Theme.mark("caret"); fontSize: 10
                    onClicked: tp.scaleMenu(scaleSel)
                }
            }
        }
        Repeater {
            model: tp.ownLook ? tp.splashParts : []
            ARow {
                id: partRow
                required property var modelData
                objectName: "splashPart:" + modelData.id
                label: modelData.label
                value: tp.maskOf(modelData.id).length ? tp.fileName(tp.maskOf(modelData.id)) : ""
                controlWidth: Theme.ctl(40) + Theme.gap(4) + Theme.ctl(22)
                Row {
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(4)
                    Surface {
                        objectName: "splashSwatch:" + partRow.modelData.id
                        width: Theme.ctl(40); height: Theme.sp(22); radius: Theme.radiusMd
                        role: Theme.faceOf("button", pswMa.containsMouse, pswMa.pressed)
                        borderWidth: Theme.hairline
                        borderRole: pswMa.containsMouse ? "borderStrong" : "border"
                        EntryChip {
                            anchors.centerIn: parent
                            width: Theme.ctl(24); height: Theme.ctl(12)
                            entry: tp.partEntry(partRow.modelData.id)
                        }
                        MouseArea { id: pswMa; anchors.fill: parent; hoverEnabled: true; onClicked: tp.editPart(partRow.modelData.id) }
                    }
                    PushButton {
                        id: partMore
                        objectName: "splashMenu:" + partRow.modelData.id
                        width: Theme.ctl(22); height: Theme.sp(22); pad: 0
                        label: Theme.mark("more"); fontSize: 12
                        onClicked: tp.partMenu(partMore, partRow.modelData.id)
                    }
                }
            }
        }
        ARow {
            objectName: "rowStartSound"
            label: "Startup sound"
            valueShown: false
            controlWidth: Theme.sp(150)
            SelectHead {
                id: soundSel
                objectName: "editorStartSound"
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                width: Theme.sp(150); height: Theme.sp(24)
                label: typeof tp.startSound.src === "string" && tp.startSound.src.length ? tp.fileName(tp.startSound.src) : "melo's"
                menu: tp.ed.menu
                onClicked: tp.soundMenu(soundSel)
            }
        }
    }
}
