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

    readonly property string kind: String(spec.kind || "select")
    // a background knob (bgcontrols.js EXTRAS): a key of the background, or of its options
    readonly property var extra: kr.kind === "bgextra" ? spec.extra : null
    readonly property var sp: kr.extra || kr.spec
    // the control it shows
    readonly property string ctl: kr.extra ? String(kr.extra.kind) : kr.kind
    readonly property string key: spec.slotted === true ? kr.slot
                                : spec.slotted === "back" ? E.BACKS[kr.slot] : String(spec.k || "")
    readonly property var settings: ThemeBackend.settings
    readonly property var cur: kr.kind === "inset" ? kr.insetNow()
                             : kr.extra ? Bg.extraValue(kr.extra, kr.settings.background || {}) : kr.settings[kr.key]
    readonly property var theirs: {
        const dep = kr.settings
        const v = ThemeBackend.themeValue(kr.key)
        if (kr.extra) return Bg.extraValue(kr.extra, v || {})
        if (kr.kind !== "inset") return v
        const m = (v !== null && typeof v === "object") ? v[spec.sub] : undefined
        return m === undefined ? null : m
    }
    property int layoutGen: 0
    Connections { target: ThemeBackend; function onThemesChanged() { kr.layoutGen++ } }
    readonly property bool arranged: (kr.settings, kr.layoutGen, kr.kind === "layout" && ThemeBackend.hasLayoutOverride(kr.key))

    edited: {
        if (kr.arranged) return true
        if (kr.kind === "inset") {
            const own = kr.settings.insets !== undefined && kr.settings.insets !== null ? kr.settings.insets[spec.sub] : undefined
            return own !== undefined && JSON.stringify(own) !== JSON.stringify(kr.theirs)
        }
        return JSON.stringify(kr.cur) !== JSON.stringify(kr.theirs)
    }
    label: String(spec.l || kr.key)
    visible: !kr.extra || Bg.extraShown(kr.extra, kr.settings.background || {})
    error: kr.kind === "font" && Theme.fontMissing
           ? "Font \"" + Theme.fontRequested + "\" is not installed. Pick another or install it." : ""
    value: {
        const v = kr.cur
        switch (kr.ctl) {
        case "toggle": return v === true ? "On" : "Off"
        case "slider": case "opacity": {
            const s = Number(kr.sp.step || 1), n = Number(v)
            return isFinite(n) ? (s < 1 ? n.toFixed(2) : String(Math.round(n))) : ""
        }
        case "inset": return v.join(" · ")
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
    valueShown: kr.ctl === "slider" || kr.kind === "opacity"
    controlWidth: kr.kind === "inset" ? 4 * (Theme.sp(26) + Theme.sp(13)) + 3 * Theme.sp(4) : kr.ctl === "toggle" ? Theme.ctl(36) : Theme.sp(96)
    onResetRequested: (from) => {
        if (!kr.edited) return
        const p = from.mapToItem(null, 0, from.height + 2)
        kr.menu.openAt(kr.hostWindow, p.x, p.y, [{ label: "Theme", act: () => kr.reset() }], from)
    }

    function labelFor(v) {
        const opts = kr.sp.options || []
        for (const o of opts) if (String(o.value) === String(v)) return o.label
        return v === undefined || v === null ? "" : String(v)
    }
    function insetNow() {
        const dep = kr.settings
        const out = []
        for (const s of Theme.insetSides) out.push(Theme.insetOf(spec.sub, s))
        return out
    }
    function commit(v) {
        if (kr.kind === "opacity") { AppearanceDraft.setMaster(v); return }
        if (kr.extra) {
            const bg = Object.assign({}, kr.settings.background || {})
            AppearanceDraft.setKey("background", Object.assign(bg, Bg.extraPatch(kr.extra, bg, v)))
            return
        }
        if (kr.kind === "layout" && ThemeBackend.hasLayoutOverride(kr.key)) {
            // the arrangement and the slot's layout go back together
            const slot = kr.key, before = ThemeBackend.layoutOverride(slot), old = AppearanceDraft.current(slot)
            AppearanceDraft.push({ undo: () => { ThemeBackend.setThemeSetting(slot, old); ThemeBackend.setLayoutOverride(slot, before) },
                                   redo: () => { ThemeBackend.clearLayoutOverride(slot); ThemeBackend.setThemeSetting(slot, v) } })
            ThemeBackend.clearLayoutOverride(slot)
            ThemeBackend.setThemeSetting(slot, v)
            return
        }
        AppearanceDraft.setKey(kr.key, v)
    }
    function reset() {
        if (kr.kind === "inset") {
            const all = Object.assign({}, Theme.insetMap)
            if (kr.theirs === null) delete all[spec.sub]; else all[spec.sub] = kr.theirs
            AppearanceDraft.setKey("insets", all)
            return
        }
        kr.commit(kr.theirs)
    }
    function setInset(side, v) {
        const all = Object.assign({}, Theme.insetMap), cur = {}
        for (const s of Theme.insetSides) cur[s] = Theme.insetOf(spec.sub, s)
        cur[side] = Math.max(-64, Math.min(64, Math.round(Number(v) || 0)))
        all[spec.sub] = cur
        AppearanceDraft.setKey("insets", all)
    }
    function openSelect(from) {
        let opts = kr.sp.options || []
        if (kr.kind === "layout") opts = ThemeBackend.presets("layout").map(p => ({ value: p.id, label: p.name }))
        if (kr.kind === "background") opts = Bg.TYPES
        const now = kr.kind === "background" ? Bg.typeOf(kr.cur) : String(kr.cur)
        const rows = opts.map(o => ({ label: o.label, check: String(o.value) === now,
                                      act: () => kr.kind === "background" ? (o.value !== now && kr.pickBackground("bi-bg-" + o.value))
                                                 : kr.commit(spec.number === true ? Number(o.value) : o.value) }))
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
        visible: kr.ctl === "select" || kr.kind === "layout" || kr.kind === "background"
        anchors.fill: parent
        label: kr.value
        menu: kr.menu
        onClicked: kr.openSelect(sel)
    }
    MSlider {
        visible: kr.ctl === "slider" || kr.kind === "opacity"
        anchors.fill: parent
        from: Number(kr.sp.from || 0); to: Number(kr.sp.to || 1); step: Number(kr.sp.step || 0)
        value: Number(kr.cur) || 0
        onCommitted: (v) => kr.commit(Number(kr.sp.step || 1) < 1 ? Math.round(v * 100) / 100 : Math.round(v))
    }
    MToggle {
        visible: kr.ctl === "toggle"
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        checked: kr.cur === true
        onToggled: (v) => kr.commit(v)
    }
    SearchSelect {
        id: fontPick
        visible: kr.kind === "font"
        anchors.fill: parent
        property var families: []
        options: families
        value: String(kr.cur || "")
        placeholder: "Red Hat Display"
        previewFont: true
        popupHeight: 300
        onOpening: if (!families.length) families = kr.fontOptions()
        onPicked: (v) => kr.commit(v)
    }
    function fontOptions() {
        const seen = {}, out = [{ value: "", label: "Red Hat Display", sub: "default" }]
        const fams = Qt.fontFamilies()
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
            Surface {
                readonly property string modelData: side.modelData
                readonly property int index: side.index
                width: Theme.sp(26); height: Theme.sp(22)
                radius: Theme.radiusMd
                role: "input"; borderWidth: 1
                borderRole: tin.activeFocus ? "borderStrong" : "border"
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
}
