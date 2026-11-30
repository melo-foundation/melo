import QtQuick
import ".."
import "../.."
import "elements.js" as E
import "../bgcontrols.js" as Bg

// A setting of the theme: its value and its control, by kind (elements.js).
ARow {
    id: kr
    property var spec: ({})
    property var menu: null
    property var hostWindow: null
    // the player slot a slotted row edits
    property string slot: "barMain"
    // a value kept elsewhere (a palette part's field): read and written through these
    property bool override: false
    property var overrideValue: undefined
    property bool overrideEdited: false
    signal overrideCommit(var v)
    // the type step a `$step` in a path names
    property string typeStep: "body"

    // `path`: a field inside the key's object (radii.card, typeRamp.body.size); unset is absent
    readonly property var path: {
        const p = spec.path
        if (p === undefined || p === null || typeof p.length !== "number") return null
        const out = []
        for (let i = 0; i < p.length; ++i) out.push(p[i] === "$step" ? kr.typeStep : String(p[i]))
        return out
    }
    // `sides`: a key whose number stands for each of these fields (tabPad: 6 is left and right 6)
    function spread(o) {
        // `whole`: a string standing for every field is that field of an object (glyphStyle's "heavy")
        if (typeof o === "string" && spec.whole) { const out = {}; out[spec.whole] = o; return out }
        if (typeof o !== "number" || !spec.sides) return o
        const out = {}
        for (const s of spec.sides) out[s] = o
        return out
    }
    function fieldOf(o) {
        let v = kr.spread(o)
        for (const p of kr.path) { if (v === null || v === undefined || typeof v !== "object") return undefined; v = v[p] }
        return v === null ? undefined : v
    }
    // the key's object with the field set, or taken out (and emptied parents with it)
    function withField(o, v) {
        o = kr.spread(o)
        const out = o !== null && o !== undefined && typeof o === "object" ? JSON.parse(JSON.stringify(o)) : ({})
        const stack = [out]
        let cur = out
        for (let i = 0; i < kr.path.length - 1; ++i) {
            const p = kr.path[i]
            if (cur[p] === null || cur[p] === undefined || typeof cur[p] !== "object") cur[p] = ({})
            cur = cur[p]; stack.push(cur)
        }
        const last = kr.path[kr.path.length - 1]
        if (v === undefined || v === null || v === "") delete cur[last]; else cur[last] = v
        for (let i = stack.length - 1; i > 0; --i) if (Object.keys(stack[i]).length === 0) delete stack[i - 1][kr.path[i - 1]]
        return out
    }

    readonly property string kind: String(spec.kind || "select")
    // a background knob (bgcontrols.js EXTRAS): a key of the background, or of its options
    readonly property var extra: kr.kind === "bgextra" ? spec.extra : null
    readonly property var sp: kr.extra || kr.spec
    // the control it shows
    readonly property string ctl: kr.extra ? String(kr.extra.kind) : kr.kind
    readonly property string key: spec.slotted === true ? kr.slot
                                : spec.slotted === "back" ? E.BACKS[kr.slot] : String(spec.k || "")
    // what the row reads and where it writes; tests swap them
    property var settings: typeof ThemeBackend !== "undefined" ? ThemeBackend.authoredSettings : ({})
    property var themeValueOf: (k) => ThemeBackend.themeValue(k)
    property var writer: (k, v) => AppearanceDraft.setKey(k, v)
    readonly property var cur: kr.kind === "inset" ? kr.insetNow()
                             : kr.extra ? Bg.extraValue(kr.extra, kr.settings.background || {})
                             : kr.override ? kr.overrideValue
                             : kr.kind === "local" ? kr.typeStep
                             : kr.path ? kr.fieldOf(kr.settings[kr.key]) : kr.settings[kr.key]
    readonly property var theirs: {
        const dep = kr.settings
        const v = kr.themeValueOf(kr.key)
        if (kr.extra) return Bg.extraValue(kr.extra, v || {})
        if (kr.kind === "local" || kr.override) return kr.override ? undefined : kr.cur
        if (kr.path) return kr.fieldOf(v)
        if (kr.kind !== "inset") return v
        const bag = spec.max === true ? (v !== null && typeof v === "object" ? v.maximized : undefined) : v
        const m = (bag !== null && typeof bag === "object") ? bag[spec.sub] : undefined
        return m === undefined ? null : m
    }
    property int layoutGen: 0
    Connections { target: typeof ThemeBackend !== "undefined" ? ThemeBackend : null; function onThemesChanged() { kr.layoutGen++ } function onLayoutsChanged() { kr.layoutGen++ } }
    readonly property bool arranged: (kr.settings, kr.layoutGen, kr.kind === "layout" && ThemeBackend.hasLayoutOverride(kr.key))

    edited: {
        if (kr.override) return kr.overrideEdited
        if (kr.kind === "local") return false
        if (kr.arranged) return true
        if (kr.kind === "inset") {
            const ins = kr.settings.insets
            const bag = spec.max === true ? (ins !== undefined && ins !== null ? ins.maximized : undefined) : ins
            const own = bag !== undefined && bag !== null ? bag[spec.sub] : undefined
            return own !== undefined && JSON.stringify(own) !== JSON.stringify(kr.theirs)
        }
        return JSON.stringify(kr.cur) !== JSON.stringify(kr.theirs)
    }
    label: String(spec.l || kr.key)
    function asList(v) {
        if (v === null || v === undefined || typeof v === "string" || typeof v.length !== "number") return null
        const out = []
        for (let i = 0; i < v.length; ++i) out.push(v[i])
        return out
    }
    // `fixed`: a px row shown while its select says Fixed
    // `when`: a Type row for a style ("step") or for Labels and Content ("role")
    visible: (!kr.extra || Bg.extraShown(kr.extra, kr.settings.background || {}))
             && (spec.when === undefined || (spec.when === "role") === E.isTypeRole(kr.typeStep))
             && (spec.fixed !== true || typeof kr.cur === "number")
             && (kr.kind !== "bezier" || kr.asList(kr.cur) !== null)
    error: kr.kind === "font" && Theme.fontMissing
           ? "Font \"" + Theme.fontRequested + "\" is not installed. Pick another or install it." : ""
    hint: (kr.key === "windowRadius" || kr.key === "windowRadiusBottom") && Theme.windowShape !== null
          ? "Overridden by window shape" : ""
    value: {
        const v = kr.cur
        switch (kr.ctl) {
        case "toggle": return (kr.key === "pageTitle" ? (v === true || (v !== null && typeof v === "object")) : v === true) ? "On" : "Off"
        case "slider": {
            if ((kr.path || kr.override) && kr.cur === undefined && kr.sp.def === undefined) return "Default"
            const s = Number(kr.sp.step || 1), n = Number(keySl.live)
            return isFinite(n) ? (s < 1 ? n.toFixed(2) : String(Math.round(n))) : ""
        }
        case "inset": return v.join(" · ")
        case "bezier": { const a = kr.asList(v); return a ? a.join(", ") : "" }
        case "font": return String(v || "") || "Red Hat Display"
        case "layout": {
            const dep = kr.layoutGen
            const ps = ThemeBackend.presets("layout")
            for (const p of ps) if (p.id === v) return p.name + (kr.arranged ? " · Arranged" : "")
            return String(v || "") + (kr.arranged ? " · Arranged" : "")
        }
        case "background": return Bg.labelOf(Bg.typeOf(v))
        default: return kr.labelFor(v)
        }
    }
    // a slider shows no number; every other control shows its own value
    valueShown: kr.ctl === "slider"
    controlWidth: kr.kind === "inset" ? 4 * (Theme.sp(26) + Theme.sp(13)) + 3 * Theme.sp(4)
                : kr.kind === "bezier" ? Theme.sp(130)
                : kr.ctl === "toggle" ? Theme.ctl(36) : Theme.sp(96)
    onResetRequested: (from) => {
        if (!kr.edited) return
        const p = from.mapToItem(null, 0, from.height + 2)
        kr.menu.openAt(kr.hostWindow, p.x, p.y, [{ label: "Theme", act: () => kr.reset() }], from)
    }

    // Fixed starts at the px drawn now
    function fixedFrom() {
        const r = kr.key === "radii" && kr.path ? Theme.radii[kr.path[0]] : undefined
        return typeof r === "number" && r >= 0 ? r : 4
    }
    // the row's name for tests and hooks: the key, then its structure or field
    readonly property string tag: kr.key + (spec.sub ? (spec.max === true ? ":max:" : ":") + spec.sub : "")
                                  + (kr.path ? ":" + Array.prototype.join.call(spec.path, ".") : "")
                                  + (spec.fixed === true ? ":px" : "")
                                  + (kr.kind === "bezier" ? ":bezier" : "")
    function labelFor(v) {
        const opts = kr.sp.options || []
        if (kr.key === "capCentre" && v === true) v = "caps"
        else if (kr.key === "capCentre" && v === false) v = "none"
        if (v !== null && typeof v === "object" && typeof v.length === "number" && kr.sp.custom) return String(kr.sp.custom)
        if (typeof v === "number" && kr.sp.fixedLabel) return String(kr.sp.fixedLabel)
        // unset: the row's `def` where its options have no "" of their own
        if ((v === undefined || v === null || v === "") && kr.sp.def !== undefined && !opts.some(o => o.value === "")) v = kr.sp.def
        if (v === undefined || v === null) v = ""
        for (const o of opts) if (String(o.value) === String(v)) return o.label
        return v === undefined || v === null ? "" : String(v)
    }
    function insetNow() {
        const dep = kr.settings
        const out = []
        for (const s of Theme.insetSides) out.push(spec.max === true ? Theme.insetMaxOf(spec.sub, s) : Theme.insetOf(spec.sub, s))
        return out
    }
    function parseBezier(text) {
        const a = String(text).trim().split(/[\s,]+/).map(Number)
        if (a.length !== 4 || !a.every(x => isFinite(x))) return null
        const clamp = (x) => Math.round(Math.min(1, Math.max(0, x)) * 1000) / 1000
        const round = (x) => Math.round(x * 1000) / 1000
        return [clamp(a[0]), round(a[1]), clamp(a[2]), round(a[3])]
    }
    function commit(v) {
        if (kr.extra) {
            const bg = Object.assign({}, kr.settings.background || {})
            AppearanceDraft.setKey("background", Object.assign(bg, Bg.extraPatch(kr.extra, bg, v)))
            return
        }
        // the arrangement and the slot's layout go back together
        if (kr.kind === "layout") { ThemeBackend.setSlotLayout(kr.key, v); return }
        if (kr.override) { kr.overrideCommit(v); return }
        if (kr.kind === "local") { ThemeEdit.typeStep = String(v); return }
        if (kr.path) {
            const o = kr.withField(kr.settings[kr.key], v)
            const th = kr.themeValueOf(kr.key)
            // emptied with the theme setting none: the key goes, as the theme has it
            kr.writer(kr.key, Object.keys(o).length === 0 && (th === null || th === undefined) ? null : o)
            return
        }
        kr.writer(kr.key, v)
    }
    function reset() {
        if (kr.kind === "inset") {
            const all = JSON.parse(JSON.stringify(Theme.insetMap))
            if (spec.max === true) {
                const mx = all.maximized && typeof all.maximized === "object" ? all.maximized : ({})
                if (kr.theirs === null) delete mx[spec.sub]; else mx[spec.sub] = kr.theirs
                if (Object.keys(mx).length === 0) delete all.maximized; else all.maximized = mx
            } else {
                if (kr.theirs === null) delete all[spec.sub]; else all[spec.sub] = kr.theirs
            }
            kr.writer("insets", all)
            return
        }
        kr.commit(kr.theirs)
    }
    function setInset(side, v) {
        const all = JSON.parse(JSON.stringify(Theme.insetMap)), cur = {}
        for (const s of Theme.insetSides) cur[s] = spec.max === true ? Theme.insetMaxOf(spec.sub, s) : Theme.insetOf(spec.sub, s)
        cur[side] = Math.max(-64, Math.min(64, Math.round(Number(v) || 0)))
        if (spec.max === true) {
            if (!all.maximized || typeof all.maximized !== "object") all.maximized = ({})
            all.maximized[spec.sub] = cur
        } else all[spec.sub] = cur
        kr.writer("insets", all)
    }
    function openSelect(from) {
        let opts = kr.sp.options || []
        if (kr.kind === "layout") opts = ThemeBackend.presets("layout").map(p => ({ value: p.id, label: p.name }))
        if (kr.kind === "background") opts = Bg.TYPES
        const now = kr.kind === "background" ? Bg.typeOf(kr.cur)
                  : kr.key === "capCentre" && kr.cur === true ? "caps"
                  : kr.key === "capCentre" && kr.cur === false ? "none"
                  : kr.asList(kr.cur) !== null && kr.sp.custom ? "bezier"
                  : typeof kr.cur === "number" && kr.sp.fixedLabel ? "fixed"
                  : kr.cur === undefined || kr.cur === null ? "" : String(kr.cur)
        const rows = opts.map(o => ({ label: o.label, check: String(o.value) === now,
                                      act: () => kr.kind === "background" ? (o.value !== now && kr.pickBackground("bi-bg-" + o.value))
                                                 : o.value === "fixed" ? (now !== "fixed" && kr.commit(kr.fixedFrom()))
                                                 : o.value === "bezier" ? (now !== "bezier" && kr.commit([0.33, 0, 0.67, 1]))
                                                 : kr.commit(spec.number === true && o.value !== "" ? Number(o.value) : o.value) }))
        const p = from.mapToItem(null, 0, from.height + 2)
        kr.menu.openAt(kr.hostWindow, p.x, p.y, rows, from)
    }
    function pickBackground(id) {
        const old = AppearanceDraft.current("background")
        AppearanceDraft.push({ undo: () => ThemeBackend.setThemeSetting("background", old),
                               redo: () => ThemeBackend.applyPreset("background", id) })
        ThemeBackend.applyPreset("background", id)
    }

    SelectHead {
        id: sel
        objectName: "keySelect:" + kr.tag
        visible: kr.ctl === "select" || kr.ctl === "local" || kr.kind === "layout" || kr.kind === "background"
        anchors.fill: parent
        label: kr.value
        menu: kr.menu
        onClicked: kr.openSelect(sel)
    }
    // a background knob draws as it is dragged; every slider writes once, on release
    MSlider {
        id: keySl
        objectName: "keySlider:" + kr.tag + (kr.extra ? ":" + kr.extra.k : "")
        visible: kr.ctl === "slider"
        anchors.fill: parent
        from: Number(kr.sp.from || 0); to: Number(kr.sp.to || 1); step: Number(kr.sp.step || 0)
        value: kr.cur === undefined && kr.sp.def !== undefined ? Number(kr.sp.def) : Number(kr.cur) || 0
        function snap(v) { return Number(kr.sp.step || 1) < 1 ? Math.round(v * 100) / 100 : Math.round(v) }
        onLiveChanged: if (dragging && kr.extra) Theme.bgLive = Bg.extraPatch(kr.extra, kr.settings.background || {}, snap(live))
        onDraggingChanged: if (!dragging && kr.extra) Qt.callLater(() => { Theme.bgLive = null })
        onCommitted: (v) => { kr.commit(snap(v)); if (kr.extra) Theme.bgLive = null }
    }
    MToggle {
        objectName: "keyToggle:" + kr.tag
        visible: kr.ctl === "toggle"
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        checked: kr.key === "pageTitle" ? (kr.cur === true || (kr.cur !== null && typeof kr.cur === "object")) : kr.cur === true
        onToggled: (v) => {
            if (kr.key === "pageTitle" && v && kr.cur !== null && typeof kr.cur === "object") return
            kr.commit(v)
        }
    }
    SearchSelect {
        id: fontPick
        visible: kr.kind === "font"
        anchors.fill: parent
        property var families: []
        options: families
        value: String(kr.cur || "")
        placeholder: "Red Hat Display"
        allowCustom: true
        previewFont: true
        popupHeight: 300
        onOpening: if (!families.length) families = kr.fontOptions()
        onPicked: (v) => kr.commit(v)
    }
    function fontOptions() {
        const seen = {}, out = [{ value: "", label: "Red Hat Display", sub: "default" },
                                { value: "monospace", label: "Monospace", sub: "system fixed" }]
        const fams = ThemeBackend.fontFamilies()
        for (let i = 0; i < fams.length; i++) {
            const f = fams[i]
            if (!f || seen[f] || f.charAt(0) === ".") continue
            seen[f] = true
            out.push({ value: f, label: f, sub: "" })
        }
        return out
    }
    Row {
        visible: kr.kind === "inset"
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        spacing: Theme.sp(4)
        Repeater {
            model: kr.kind === "inset" ? Theme.insetSides : []
            Row {
                id: side
                required property string modelData
                required property int index
                spacing: Theme.sp(3)
                // the side: a square with that edge drawn bold
                Item {
                    objectName: "insetSide:" + side.modelData
                    anchors.verticalCenter: parent.verticalCenter
                    width: Theme.sp(10); height: Theme.sp(10)
                    Rectangle { anchors.fill: parent; color: "transparent"; border.width: 1; border.color: Theme.textFaint }
                    Rectangle {
                        color: Theme.textSoft
                        readonly property bool vertical: side.modelData === "left" || side.modelData === "right"
                        width: vertical ? Math.max(2, Math.round(Theme.sp(2))) : parent.width
                        height: vertical ? parent.height : Math.max(2, Math.round(Theme.sp(2)))
                        x: side.modelData === "right" ? parent.width - width : 0
                        y: side.modelData === "bottom" ? parent.height - height : 0
                    }
                }
            InputField {
                textInput: tin
                focusRole: "input"
                readonly property string modelData: side.modelData
                readonly property int index: side.index
                width: Theme.sp(26); height: Theme.sp(22)
                radius: Theme.radii.medium
                TextInput {
                    id: tin
                    anchors.fill: parent
                    horizontalAlignment: TextInput.AlignHCenter
                    verticalAlignment: TextInput.AlignVCenter
                    color: Theme.text
                    selectByMouse: true
                    validator: IntValidator { bottom: -64; top: 64 }
                    font { pixelSize: Theme.fs(11); family: Theme.fontFamily; features: { "tnum": 1 } }
                    text: String(kr.cur[parent.index])
                    onEditingFinished: if (Number(text) !== kr.cur[parent.index]) kr.setInset(parent.modelData, text)
                }
            }
            }
        }
    }
    // `bezier`: four numbers [x1, y1, x2, y2], x clamped to 0..1
    InputField {
        id: bezierBox
        objectName: "bezierField:" + kr.tag
        visible: kr.kind === "bezier"
        textInput: bezierIn
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        width: Theme.sp(130); height: Theme.sp(22)
        radius: Theme.radii.medium
        readonly property string bezierNow: {
            const a = kr.kind === "bezier" ? kr.asList(kr.cur) : null
            return a ? a.join(", ") : ""
        }
        onBezierNowChanged: if (!bezierIn.activeFocus) bezierIn.text = bezierNow
        TextInput {
            id: bezierIn
            anchors.fill: parent
            anchors.leftMargin: Theme.sp(6); anchors.rightMargin: Theme.sp(6)
            verticalAlignment: TextInput.AlignVCenter
            color: Theme.text
            selectByMouse: true
            clip: true
            font { pixelSize: Theme.fs(11); family: Theme.fontFamily; features: { "tnum": 1 } }
            Component.onCompleted: text = bezierBox.bezierNow
            onEditingFinished: {
                const n = kr.parseBezier(text)
                if (n === null) { text = bezierBox.bezierNow; return }
                if (n.join(", ") !== bezierBox.bezierNow) kr.commit(n)
            }
        }
    }
    // `word`: a string field; Enter or leaving it writes, an empty one takes the entry out
    InputField {
        id: wordBox
        objectName: "wordField"
        visible: kr.kind === "word"
        textInput: wordIn
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        width: Theme.sp(96); height: Theme.sp(22)
        radius: Theme.radii.medium
        readonly property string wordNow: kr.kind === "word" && kr.cur !== undefined && kr.cur !== null ? String(kr.cur) : ""
        onWordNowChanged: if (!wordIn.activeFocus) wordIn.text = wordNow
        TextInput {
            id: wordIn
            anchors.fill: parent
            anchors.leftMargin: Theme.sp(6); anchors.rightMargin: Theme.sp(6)
            verticalAlignment: TextInput.AlignVCenter
            color: Theme.text
            selectByMouse: true
            clip: true
            font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
            Component.onCompleted: text = wordBox.wordNow
            onEditingFinished: if (text !== wordBox.wordNow) kr.commit(text)
            Text {
                anchors.fill: parent
                verticalAlignment: Text.AlignVCenter
                visible: !wordIn.text.length && !wordIn.activeFocus
                text: String(kr.spec.placeholder || "")
                color: Theme.textFaint
                font: wordIn.font
            }
        }
    }
}
