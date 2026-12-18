pragma Singleton
import QtQuick
import "../components/bgcontrols.js" as Bg
import "roles.js" as Roles
import "glyphsets.js" as GlyphSets
import "../components/shadows.js" as Shadows
import QtQuick.Window

QtObject {
    id: themeRoot
    readonly property var p: typeof ThemeBackend !== "undefined" ? ThemeBackend.palette : ({})
    readonly property var ts: typeof ThemeBackend !== "undefined" ? ThemeBackend.settings : ({})
    property int paletteGen: 0
    readonly property Connections paletteWatch: Connections {
        target: typeof ThemeBackend !== "undefined" ? ThemeBackend : null
        function onPaletteChanged() { Theme.paletteGen++ }
    }
    readonly property bool rev: typeof ThemeBackend !== "undefined" && ThemeBackend !== null && ThemeBackend.paletteMoves === true
    property int keysGen: 0
    readonly property var readers: ({})
    readonly property var counters: []
    readonly property Component revComp: Component { QtObject { property int v: 0; property int stamp: 0 } }
    function counter() { const o = revComp.createObject(null); counters.push(o); return o }
    function follow(c, keys) {
        const r = readers
        for (let i = 0; i < keys.length; ++i) {
            let l = r[keys[i]]
            if (l === undefined) l = r[keys[i]] = []
            if (l.indexOf(c) < 0) l.push(c)
        }
    }
    readonly property Connections paletteMoves: Connections {
        target: Theme.rev ? ThemeBackend : null
        function onPaletteMoved(keys, all) {
            Theme.memo.pal = ThemeBackend.palette
            if (all) { ++Theme.keysGen; return }
            const id = ++Theme.memo.move
            for (let i = 0; i < keys.length; ++i) {
                const l = Theme.readers[keys[i]]
                if (l === undefined) continue
                for (let j = 0; j < l.length; ++j) if (l[j].stamp !== id) { l[j].stamp = id; ++l[j].v }
            }
        }
    }
    function pal() {
        if (!rev) return p
        if (memo.pal === null) memo.pal = p
        return memo.pal
    }
    function recording(keys) {
        return new Proxy(pal(), { get: (t, k) => {
            if (typeof k === "string" && keys.indexOf(k) < 0) keys.push(k)
            return t[k]
        } })
    }

    property Item backdrop: null
    property Item bgOver: null
    property bool bgOverDrawn: false
    function groundOf(win) {
        if (!win) return null
        if (backdrop && backdrop.Window.window === win) return backdrop
        return win.meloGround !== undefined ? win.meloGround : null
    }
    function groundFor(b, win) { return b !== null && b === backdrop ? groundOf(win) : null }
    function inkBackdrop(name, item) {
        const role = baseRole(name)
        if (role === "textOnTitle" || role === "titleGlyph" || role === "titleGlyphHover" || role === "titleGlyphActive") return null
        for (let it = item; it; it = it.parent) {
            if (it.titleBand === true) return null
            const s = scopeName(it)
            if (s === "title" || s.indexOf("title.") === 0) return null
        }
        return backdrop
    }
    function sampled(b, win, raw) {
        const g = groundFor(b, win)
        if (!g) return b
        return g.readItem && !raw ? g.readItem : g
    }
    function holdGround(g, d) {
        if (!g) return
        if (g === backdrop) adaptiveUsers += d
        else if (g.groundReaders !== undefined) g.groundReaders += d
    }
    function readable(b, win) {
        const s = sampled(b, win)
        return s !== null && !!win && s.Window.window === win
    }
    property var groundPictures: []
    function addGroundPicture(it) {
        if (groundPictures.indexOf(it) < 0) groundPictures = groundPictures.concat([it])
    }
    function dropGroundPicture(it) {
        const i = groundPictures.indexOf(it)
        if (i < 0) return
        const a = groundPictures.slice()
        a.splice(i, 1)
        groundPictures = a
    }

    property var fillCacheComp: null
    function fillCache(win) {
        if (!win || !win.contentItem) return null
        const kids = win.contentItem.children
        for (let i = 0; i < kids.length; ++i)
            if (kids[i].objectName === "fillCache") return kids[i]
        if (!fillCacheComp)
            fillCacheComp = Qt.createComponent(Qt.resolvedUrl("../components/FillCache.qml"))
        if (fillCacheComp.status !== Component.Ready) return null
        return fillCacheComp.createObject(win.contentItem)
    }
    readonly property var blankMemo: ({ win: null, item: null })
    function blankFor(win) {
        if (!win) return null
        if (blankMemo.win === win && blankMemo.item) return blankMemo.item
        const c = fillCache(win)
        blankMemo.win = win
        blankMemo.item = c ? c.blank : null
        return blankMemo.item
    }
    property int adaptiveUsers: 0
    property int adaptiveLive: 0

    readonly property bool anyAdaptive: {
        for (let i = 0; i < surfaceRoles.length; ++i)
            if (hasAdaptive(p[surfaceRoles[i]])) return true
        for (let i = 0; i < inkRoles.length; ++i)
            if (hasAdaptive(p[inkRoles[i]])) return true
        for (let i = 0; i < inkRoles.length; ++i)
            if (hasAdaptive(inkRole(inkRoles[i]).effect.colour)) return true
        return false
    }

    readonly property var tree: Roles.build()
    readonly property var surfaceRoles: tree.surfaces
    readonly property var floatingRoles: tree.floating

    function isList(x) { return x !== null && x !== undefined && typeof x === "object" && typeof x.length === "number" }
    function base(v) {
        if (v !== null && typeof v === "object" && v["@flat"] !== undefined) return v["@flat"]
        return (v !== null && typeof v === "object" && isList(v.layers) && v.layers.length)
               ? v.layers[0] : v
    }
    function colorOf(raw, fallback) {
        const v = base(raw)
        const fb = fallback !== undefined && fallback !== null ? fallback : "#000000"
        if (v === undefined || v === null) return Qt.color(fb)
        const s = String(typeof v === "object" ? (v.colour !== undefined ? v.colour : fb) : v)
        if (s.startsWith("system")) {
            const d = systemColour(s)
            if (d.length) return Qt.color(d)
        }
        if (s.length === 0 || s.indexOf(":") >= 0) return Qt.color(fb)
        return Qt.color(s)
    }
    readonly property SystemPalette desktop: SystemPalette {}
    function isSystem(s) {
        return typeof s === "string" && (s === "systemaccent" || s.startsWith("systemaccent:")
                                         || (s.startsWith("system:") && s.length > 7))
    }
    readonly property var desktopRoles: [
        { role: "accent", name: "Accent" }, { role: "accentHover", name: "Accent hover" },
        { role: "window", name: "Window" }, { role: "base", name: "Base" },
        { role: "elevated", name: "Elevated" }, { role: "overlay", name: "Overlay" },
        { role: "hover", name: "Hover" }, { role: "selected", name: "Selected" },
        { role: "border", name: "Border" }, { role: "borderStrong", name: "Strong border" },
        { role: "text", name: "Text" }, { role: "textSoft", name: "Soft text" },
        { role: "textDim", name: "Dim text" }, { role: "textFaint", name: "Faint text" }
    ]
    function desktopWords(s) {
        if (!isSystem(s)) return ""
        const role = s.startsWith("system:") ? s.slice(7) : "accent"
        const r = desktopRoles.find(d => d.role === role)
        return "desktop " + (r ? r.name.toLowerCase() : role)
    }
    function systemColour(s) {
        if (!isSystem(s)) return ""
        const accent = desktop.highlight.toString()
        if (typeof ThemeBackend !== "undefined" && ThemeBackend !== null) return ThemeBackend.systemColour(s)
        if (!s.startsWith("system:")) return accent
        const r = s.slice(7)
        return r === "accent" ? accent : r === "window" ? desktop.window.toString()
             : r === "text" ? desktop.windowText.toString() : r === "base" ? desktop.base.toString() : ""
    }
    function blendOf(raw) {
        const v = base(raw)
        return (v !== null && typeof v === "object" && v.blend) ? String(v.blend) : ""
    }
    readonly property var builtinFills: [
        { kind: "gradient", name: "gradient", base: true,  palette: true },
        { kind: "rainbow",  name: "rainbow",  base: false, palette: false },
        { kind: "prism",    name: "prism",    base: false, palette: true },
        { kind: "foil",     name: "foil",     base: true,  palette: true },
        { kind: "lava",     name: "lava",     base: true,  palette: true },
        { kind: "plasma",   name: "plasma",   base: false, palette: true },
        { kind: "metal",    name: "metal",    base: true,  palette: false },
        { kind: "fire",     name: "fire",     base: true,  palette: true },
        { kind: "aurora",   name: "aurora",   base: true,  palette: true },
        { kind: "image",    name: "image",    base: false, palette: false, image: true },
        { kind: "gloss",    name: "gloss",    base: true,  palette: false },
        { kind: "brushed",  name: "brushed",  base: true,  palette: false },
        { kind: "aero",     name: "aero",     base: true,  palette: false },
        { kind: "agate",    name: "agate",    base: true,  palette: true },
        { kind: "opal",     name: "opal",     base: true,  palette: true },
        { kind: "nebula",   name: "nebula",   base: true,  palette: true },
        { kind: "mercury",  name: "mercury",  base: true,  palette: true },
        { kind: "lucent",   name: "lucent",   base: true,  palette: true },
        { kind: "gyroid",   name: "gyroid",   base: true,  palette: true },
        { kind: "kaleido",  name: "kaleido",  base: true,  palette: true },
        { kind: "raster",   name: "raster",   base: true,  palette: true },
        { kind: "bevel",    name: "bevel",    base: true,  palette: true, shape: true },
        { kind: "contour",  name: "contour",  base: true,  palette: true, shape: true },
        { kind: "rim",      name: "rim",      base: true,  palette: true, shape: true },
        { kind: "trace",    name: "trace",    base: true,  palette: true, shape: true },
        { kind: "tidal",    name: "tidal",    base: true,  palette: true, shape: true },
        { kind: "cloud",    name: "cloud",    base: true,  palette: true },
        { kind: "toon",     name: "toon",     base: true,  palette: true, shape: true },
        { kind: "comic",    name: "comic",    base: true,  palette: true },
        { kind: "doodle",   name: "doodle",   base: true,  palette: true, shape: true },
        { kind: "dome",     name: "dome",     base: true,  palette: true, shape: true }
    ]
    readonly property var pluginFills: {
        if (typeof PluginFills === "undefined" || !PluginFills) return []
        const dep = PluginFills.generation
        return PluginFills.all()
    }
    readonly property var fills: builtinFills.concat(pluginFills)
    readonly property var styledKinds: fills.map(f => f.kind)
    function isStyled(source) { return styledKinds.indexOf(source) >= 0 }
    readonly property var filterKinds: [
        { kind: "pixelate",  name: "pixelate"  },
        { kind: "posterize", name: "posterize" },
        { kind: "threshold", name: "threshold" },
        { kind: "invert",    name: "invert"    },
        { kind: "grey",      name: "greyscale" },
        { kind: "sepia",     name: "sepia"     },
        { kind: "hueshift",  name: "hue shift" },
        { kind: "contrast",  name: "contrast"  },
        { kind: "saturate",  name: "saturate"  },
        { kind: "dither",    name: "dither"    },
        { kind: "scanlines", name: "scanlines" },
        { kind: "tint",      name: "tint"      },
        { kind: "palette",   name: "palette"   },
        { kind: "depth",     name: "depth"     }
    ]
    readonly property var filterNames: filterKinds.map(f => f.kind)
    function isFilter(source) { return filterNames.indexOf(source) >= 0 }
    function filterIndex(kind) { return filterNames.indexOf(kind) + 1 }
    function filterName(kind) { const i = filterNames.indexOf(kind); return i >= 0 ? filterKinds[i].name : kind }
    function layerAt(v, i) {
        const ls = (v !== null && typeof v === "object" && isList(v.layers)) ? v.layers : null
        return ls === null ? (i === 0 ? v : undefined) : ls[i]
    }
    function layerCount(v) {
        const ls = (v !== null && typeof v === "object" && isList(v.layers)) ? v.layers : null
        return ls === null ? 1 : ls.length
    }
    function anyStyled(v) {
        const n = layerCount(v), sk = styledKinds
        for (let i = 0; i < n; ++i) if (sk.indexOf(sourceOf(layerAt(v, i))) >= 0) return true
        return false
    }
    function anyFilter(v) {
        const n = layerCount(v), fn = filterNames
        for (let i = 0; i < n; ++i) if (fn.indexOf(sourceOf(layerAt(v, i))) >= 0) return true
        return false
    }
    function layered(v) { return anyStyled(v) || anyFilter(v) || layerTotal(v) > 1 }
    function flatOr(v) { return v !== null && typeof v === "object" && v["@flat"] !== undefined ? v["@flat"] : v }
    function layerTotal(v) {
        if (v === null || typeof v !== "object" || !isList(v.layers) || v["@flat"] !== undefined) return 1
        let n = 0
        for (let i = 0; i < v.layers.length; ++i) if (v.layers[i] !== null && v.layers[i] !== undefined) ++n
        return n || 1
    }
    function hasAdaptive(v) {
        const n = layerCount(v)
        for (let i = 0; i < n; ++i) if (sourceOf(layerAt(v, i)) === "adaptive") return true
        return false
    }
    function fillOf(kind) {
        const fs = fills
        for (let i = 0; i < fs.length; ++i) if (fs[i].kind === kind) return fs[i]
        return null
    }
    function fillIndex(kind) { const i = builtinFills.findIndex(f => f.kind === kind); return i + 1 }
    function fillShader(kind) { const f = fillOf(kind); return f && f.shader ? f.shader : "" }
    function fillBase(kind) { const f = fillOf(kind); return f ? f.base === true || (f.colours !== undefined && f.colours >= 1) : false }
    function fillPalette(kind) { const f = fillOf(kind); return f ? f.palette === true || (f.colours !== undefined && f.colours >= 2) : false }
    function fillName(kind) { const f = fillOf(kind); return f ? f.name : kind }
    function fillShape(kind) { const f = fillOf(kind); return f ? f.shape === true : false }
    readonly property var blendCodes: ["", "multiply", "screen", "darken", "lighten", "subtract",
                                       "overlay", "colour dodge", "colour burn", "hard light",
                                       "soft light", "difference", "exclusion",
                                       "hue", "saturation", "colour", "luminosity",
                                       "linear burn", "linear dodge", "linear light", "vivid light",
                                       "pin light", "hard mix", "divide", "grain extract",
                                       "grain merge", "geometric mean", "negation", "reflect",
                                       "glow", "allanon"]
    readonly property var hardwareBlends: ["", "multiply", "screen", "darken", "lighten", "subtract"]
    function blendIsHardware(name) { return hardwareBlends.indexOf(String(name || "")) >= 0 }
    function stackChains(layers) {
        for (let i = 1; i < layers.length; ++i) {
            if (isFilter(layers[i].source)) return true
            const b = String(layers[i].blend || "")
            if (b.length > 0 && (!blendIsHardware(b) || b === "darken")) return true
        }
        return false
    }
    readonly property var windowKinds: ["rainbow", "prism", "foil", "lava", "plasma", "aurora", "agate", "opal",
                                        "nebula", "mercury", "gyroid", "kaleido", "raster", "cloud", "comic"]
    function windowStill(L) {
        return L !== null && L !== undefined && windowKinds.indexOf(L.source) >= 0
            && String(L.space || "window") === "window" && String(L.mask || "all") === "all"
            && String(L.blend || "").length === 0 && layerAlpha(L) >= 1 && !fillMoves(L.source, L.params)
    }
    function windowKey(L) {
        return "w:" + JSON.stringify([L.source, String(L.colour), L.params, L.phase, L.tint, L.tintAt])
    }
    function stackPasses(v) {
        const ls = layersOf(v)
        if (!stackChains(ls)) return ls.length
        let fills = 0
        for (let i = 0; i < ls.length; ++i) if (!isFilter(ls[i].source)) ++fills
        const b = ls[0]
        const opaque = !isFilter(b.source)
                       && layerAlpha(b) >= 1
        return fills + ls.length + (opaque ? 0 : 1)
    }
    function blendIndex(name) { const i = blendCodes.indexOf(String(name || "")); return i > 0 ? i : 0 }
    readonly property var maskModes: ["all", "edge", "core"]
    readonly property var fillSpaces: ["window", "item", "scroll"]
    readonly property var fillOptionTables: ({
        image:    [{ name: "fit", label: "fit", from: 0, to: 5, step: 1, value: 0, slot: 0 },
                   { name: "anchor", label: "anchor", from: 0, to: 8, step: 1, value: 0, slot: 1 },
                   { name: "focusX", label: "focus x", from: -1, to: 1, step: 0.01, value: -1, slot: 2 },
                   { name: "focusY", label: "focus y", from: -1, to: 1, step: 0.01, value: -1, slot: 3 },
                   { name: "sliceLeft", label: "left", from: 0, to: 255, step: 1, value: 8, slot: 4 },
                   { name: "sliceTop", label: "top", from: 0, to: 255, step: 1, value: 8, slot: 5 },
                   { name: "sliceRight", label: "right", from: 0, to: 255, step: 1, value: 8, slot: 6 },
                   { name: "sliceBottom", label: "bottom", from: 0, to: 255, step: 1, value: 8, slot: 7 },
                   { name: "pixels", label: "pixels", toggle: ["smooth", "sharp"], value: 0, slot: 8 },
                   { name: "pixelScale", label: "scale", from: 0, to: 16, step: 0.05, value: 0, slot: 9 },
                   { name: "repeat", label: "repeat", toggle: ["both", "across", "down"], value: 0, slot: 10 }],
        gradient: [{ name: "repeat",   label: "repeat",   from: 0.1,  to: 4,    step: 0.05, value: 0.5,  slot: 0, when: { fit: 0 } },
                   { name: "fit",      label: "span",     toggle: ["repeat", "item", "bands"],            value: 0,    slot: 1 },
                   { name: "stop1",    label: "at 1",     from: 0,    to: 0.95, step: 0.005, value: 0,   slot: 2, when: { fit: 1 }, needsStops: true },
                   { name: "stop2",    label: "at 2",     from: 0,    to: 0.95, step: 0.005, value: 0,   slot: 3, when: { fit: 1 }, needsStops: true },
                   { name: "stop3",    label: "at 3",     from: 0,    to: 0.95, step: 0.005, value: 0,   slot: 4, when: { fit: 1 }, needsStops: true },
                   { name: "stop4",    label: "at 4",     from: 0,    to: 0.95, step: 0.005, value: 0,   slot: 5, when: { fit: 1 }, needsStops: true },
                   { name: "stop5",    label: "at 5",     from: 0,    to: 0.95, step: 0.005, value: 0,   slot: 6, when: { fit: 1 }, needsStops: true },
                   { name: "stop6",    label: "at 6",     from: 0,    to: 0.95, step: 0.005, value: 0,   slot: 7, when: { fit: 1 }, needsStops: true }],

        dome:     [{ name: "depth",    label: "depth",    from: 0,    to: 1,    step: 0.01, value: 0.9,  slot: 0 },
                   { name: "light",    label: "light",    from: 0.02, to: 1,    step: 0.01, value: 0.55, slot: 1 },
                   { name: "bias",     label: "bias",     from: 0,    to: 1,    step: 0.01, value: 0,    slot: 2 },
                   { name: "spread",   label: "spread",   from: 0.2,  to: 3,    step: 0.01, value: 1,    slot: 3 },
                   { name: "spec",     label: "shine",    from: 0,    to: 1,    step: 0.01, value: 0.12, slot: 4 },
                   { name: "gloss",    label: "tightness", from: 1,   to: 64,   step: 1,    value: 16,   slot: 5 },
                   { name: "bounce",   label: "bounce",   from: 0,    to: 1,    step: 0.01, value: 0,    slot: 6 },
                   { name: "reach",    label: "reach",    from: 0,    to: 31,   step: 0.5,  value: 0,    slot: 7 }],

        foil:     [{ name: "bands",    label: "bands",    from: 1,    to: 24,   step: 0.5,  value: 7,    slot: 0 },
                   { name: "sparkle",  label: "sparkle",  from: 0,    to: 1,    step: 0.01, value: 0.3,  slot: 1 }],
        brushed:  [{ name: "grain",    label: "grain",    from: 0,    to: 1,    step: 0.01, value: 0.22, slot: 0 },
                   { name: "fineness", label: "fineness", from: 100,  to: 2400, step: 10,   value: 900,  slot: 1 },
                   { name: "sheen",    label: "sheen",    from: 0,    to: 1,    step: 0.01, value: 0.18, slot: 2 }],
        aero:     [{ name: "horizon",  label: "horizon",  from: 0,    to: 0.95, step: 0.01, value: 0.38, slot: 0 },
                   { name: "streaks",  label: "streaks",  from: 0,    to: 1,    step: 0.01, value: 0.32, slot: 1 }],
        raster:   [{ name: "pixels",   label: "pixels",   from: 12,   to: 140,  step: 1,    value: 48,   slot: 0 },
                   { name: "trail",    label: "trail",    from: 3,    to: 48,   step: 1,    value: 18,   slot: 1 }],
        cloud:    [{ name: "puff",     label: "puff",     from: 1,    to: 14,   step: 0.1,  value: 4,    slot: 0 },
                   { name: "density",  label: "density",  from: 0,    to: 2,    step: 0.02, value: 1,    slot: 1 },
                   { name: "softness", label: "softness", from: 0.2,  to: 2,    step: 0.02, value: 1,    slot: 2 },
                   { name: "relief",   label: "relief",   from: 0,    to: 2,    step: 0.02, value: 0.55, slot: 3 },
                   { name: "light",    label: "light", unit: "°", from: 0, to: 360, step: 1, value: 0, slot: 4 },
                   { name: "billow",   label: "billow",   from: 0,    to: 2,    step: 0.02, value: 1,    slot: 5, motion: true },
                   { name: "wind",     label: "wind",     from: -2,   to: 2,    step: 0.02, value: 1,    slot: 6, motion: true },
                   { name: "shade",    label: "shade",    from: 0,    to: 1,    step: 0.02, value: 0.3,  slot: 7 }],
        lava:     [{ name: "heat",     label: "heat",     from: 0.3,  to: 0.78, step: 0.01, value: 0.52, slot: 0 }],
        plasma:   [{ name: "waves",    label: "waves",    from: 2,    to: 40,   step: 0.5,  value: 10,   slot: 0 }],
        metal:    [{ name: "horizon",  label: "horizon",  from: 0.05, to: 0.95, step: 0.01, value: 0.5,  slot: 0 },
                   { name: "sheen",    label: "sheen",    from: 0,    to: 1,    step: 0.01, value: 0.5,  slot: 1 }],
        fire:     [{ name: "reach",    label: "reach",    from: 0.6,  to: 3.2,  step: 0.05, value: 1.7,  slot: 0 }],
        aurora:   [{ name: "bands",    label: "bands",    from: 4,    to: 60,   step: 0.5,  value: 22,   slot: 0 }],
        toon:     [{ name: "ink",      label: "ink",      from: 0,    to: 4,    step: 0.05, value: 1,    slot: 0 },
                   { name: "relief",   label: "relief",   from: 0.15, to: 1.8,  step: 0.01, value: 1,    slot: 1 },
                   { name: "edge",      label: "edge",  unit: "px", from: 0.5,  to: 24,   step: 0.1,  value: 4,    slot: 3, when: { edgeAuto: 0 } },
                   { name: "edgeAuto",  label: "edge",  toggle: ["px", "auto"],                        value: 1,    slot: 4 },
                   { name: "edgeScale", label: "edge",  unit: "%",  from: 25,   to: 400,  step: 5,    value: 100,  slot: 5, when: { edgeAuto: 1 } },
                   { name: "softness", label: "softness", from: 0,    to: 1,    step: 0.02, value: 0,    slot: 2 },
                   { name: "shine",    label: "shine",    from: 0,    to: 1,    step: 0.02, value: 0.85, slot: 6 },
                   { name: "bulge",    label: "bulge",    from: 0.25, to: 3,    step: 0.05, value: 1,    slot: 7 }],
        bevel:    [{ name: "edge",      label: "edge",  unit: "px", from: 0.5,  to: 24,   step: 0.1,  value: 4,    slot: 3, when: { edgeAuto: 0 } },
                   { name: "edgeAuto",  label: "edge",  toggle: ["px", "auto"],                        value: 1,    slot: 4 },
                   { name: "edgeScale", label: "edge",  unit: "%",  from: 25,   to: 400,  step: 5,    value: 100,  slot: 5, when: { edgeAuto: 1 } },
                   { name: "height",   label: "height",   from: 0,    to: 3,    step: 0.05, value: 1,    slot: 0 },
                   { name: "shine",    label: "shine",    from: 0,    to: 2,    step: 0.01, value: 0.85, slot: 1 },
                   { name: "sharpness",label: "sharpness",from: 2,    to: 96,   step: 1,    value: 18,   slot: 2 },
                   { name: "ambient",  label: "ambient",  from: 0,    to: 1,    step: 0.01, value: 0.3,  slot: 6 },
                   { name: "inset",    label: "face", toggle: ["raised", "inset"],                  value: 0,    slot: 7 }],
        contour:  [{ name: "depth",     label: "depth", unit: "px", from: 1,    to: 128,  step: 1,    value: 31,   slot: 2, when: { depthAuto: 0 } },
                   { name: "edge",      label: "edge",  unit: "px", from: 0.5,  to: 24,   step: 0.1,  value: 4,    slot: 3, when: { edgeAuto: 0 } },
                   { name: "edgeAuto",  label: "edge",  toggle: ["px", "auto"],                        value: 1,    slot: 4 },
                   { name: "edgeScale", label: "edge",  unit: "%",  from: 25,   to: 400,  step: 5,    value: 100,  slot: 5, when: { edgeAuto: 1 } },
                   { name: "depthAuto", label: "depth", toggle: ["px", "auto"],                        value: 1,    slot: 6 },
                   { name: "depthScale",label: "depth", unit: "%",  from: 25,   to: 400,  step: 5,    value: 100,  slot: 7, when: { depthAuto: 1 } }],
        rim:      [{ name: "edge",      label: "edge",  unit: "px", from: 0.5,  to: 24,   step: 0.1,  value: 4,    slot: 3, when: { edgeAuto: 0 } },
                   { name: "edgeAuto",  label: "edge",  toggle: ["px", "auto"],                        value: 1,    slot: 4 },
                   { name: "edgeScale", label: "edge",  unit: "%",  from: 25,   to: 400,  step: 5,    value: 100,  slot: 5, when: { edgeAuto: 1 } }],
        trace:    [{ name: "edge",      label: "edge",  unit: "px", from: 0.5,  to: 24,   step: 0.1,  value: 4,    slot: 3, when: { edgeAuto: 0 } },
                   { name: "edgeAuto",  label: "edge",  toggle: ["px", "auto"],                        value: 1,    slot: 4 },
                   { name: "edgeScale", label: "edge",  unit: "%",  from: 25,   to: 400,  step: 5,    value: 100,  slot: 5, when: { edgeAuto: 1 } }],
        tidal:    [{ name: "edge",      label: "edge",  unit: "px", from: 0.5,  to: 24,   step: 0.1,  value: 4,    slot: 3, when: { edgeAuto: 0 } },
                   { name: "edgeAuto",  label: "edge",  toggle: ["px", "auto"],                        value: 1,    slot: 4 },
                   { name: "edgeScale", label: "edge",  unit: "%",  from: 25,   to: 400,  step: 5,    value: 100,  slot: 5, when: { edgeAuto: 1 } }],
        doodle:   [{ name: "edge",      label: "edge",  unit: "px", from: 0.5,  to: 24,   step: 0.1,  value: 4,    slot: 3, when: { edgeAuto: 0 } },
                   { name: "edgeAuto",  label: "edge",  toggle: ["px", "auto"],                        value: 1,    slot: 4 },
                   { name: "edgeScale", label: "edge",  unit: "%",  from: 25,   to: 400,  step: 5,    value: 100,  slot: 5, when: { edgeAuto: 1 } }],
        pixelate:  [{ name: "size",     label: "size",     from: 2,    to: 64,   step: 1,    value: 8,    slot: 0 },
                    { name: "fit",      label: "fit",      toggle: ["corner", "centre", "whole"],         value: 2,    slot: 1 }],
        posterize: [{ name: "levels",   label: "levels",   from: 2,    to: 16,   step: 1,    value: 4,    slot: 0, when: { styleNot: 3 } },
                    { name: "style",    label: "style",    toggle: ["bands", "poster", "grain", "colours"], value: 0, slot: 1 },
                    { name: "count",    label: "count",    from: 2,    to: 16,   step: 1,    value: 4,    slot: 2, when: { style: 3 } }],
        threshold: [{ name: "level",    label: "level",    from: 0.02, to: 0.98, step: 0.01, value: 0.5,  slot: 0 }],
        hueshift:  [{ name: "degrees",  label: "degrees",  from: 0,    to: 360,  step: 1,    value: 180,  slot: 0 }],
        contrast:  [{ name: "amount",   label: "amount",   from: 0,    to: 3,    step: 0.05, value: 1.5,  slot: 0 }],
        saturate:  [{ name: "amount",   label: "amount",   from: 0,    to: 3,    step: 0.05, value: 2,    slot: 0 }],
        dither:    [{ name: "size",     label: "size",     from: 1,    to: 4,    step: 1,    value: 1,    slot: 0 },
                    { name: "levels",   label: "levels",   from: 2,    to: 8,    step: 1,    value: 2,    slot: 1 },
                    { name: "strength", label: "strength", from: 0,    to: 2,    step: 0.05, value: 1,    slot: 2 },
                    { name: "pattern",  label: "pattern",  toggle: ["bayer", "noise", "dots", "blue", "diffuse"], value: 3, slot: 3, offered: [0, 3, 4] },
                    { name: "gamma",    label: "gamma",    toggle: ["sRGB", "linear"],                     value: 1,    slot: 4, when: { pattern: 4 } },
                    { name: "fit",      label: "fit",      toggle: ["corner", "centre", "whole"],         value: 2,    slot: 5 },
                    { name: "contrast", label: "contrast", from: 1,    to: 2,    step: 0.05, value: 1,    slot: 6 },
                    { name: "set",      label: "colours",  toggle: ["levels", "chosen"],                  value: 0,    slot: 7 },
                    { name: "match",    label: "match by", toggle: ["lightness", "colour", "RGB", "hue"],  value: 1,    slot: 8, when: { set: 1 } },
                    { name: "brightness", label: "brightness", from: -0.5, to: 0.5, step: 0.01, value: 0,   slot: 9 },
                    { name: "midtones", label: "midtones", from: 0.4,  to: 2.5,  step: 0.05, value: 1,    slot: 10 },
                    { name: "black",    label: "black",    from: 0,    to: 0.5,  step: 0.01, value: 0,    slot: 11, when: { autoNot: 1 } },
                    { name: "white",    label: "white",    from: 0.5,  to: 1,    step: 0.01, value: 1,    slot: 12, when: { autoNot: 1 } },
                    { name: "auto",     label: "auto levels", toggle: ["off", "on"],                      value: 0,    slot: 13 },
                    { name: "spread",   label: "spread",   from: 0,    to: 1,    step: 0.05, value: 0.8,  slot: 14, when: { pattern: 4 }, picturesOnly: true },
                    { name: "serpentine", label: "serpentine", toggle: ["off", "on"],                    value: 1,    slot: 15, when: { pattern: 4 } },
                    { name: "edges",    label: "edges",    from: 0,    to: 1,    step: 0.05, value: 1,    slot: 16, needsEdges: true }],
        scanlines: [{ name: "pitch",    label: "pitch",    from: 2,    to: 16,   step: 1,    value: 4,    slot: 0 },
                    { name: "darkness", label: "darkness", from: 0,    to: 1,    step: 0.05, value: 0.5,  slot: 1 }],
        tint:      [],
        palette:   [{ name: "count",    label: "count",  from: 2,    to: 16,   step: 1,    value: 4,    slot: 0 },
                    { name: "dither",   label: "dither",   toggle: ["none", "ordered"],                    value: 0,    slot: 1 },
                    { name: "size",     label: "size",     from: 1,    to: 8,    step: 1,    value: 1,    slot: 2, when: { dither: 1 } }],
        depth:     [{ name: "mode",     label: "mode",     toggle: ["1-bit", "CGA", "EGA / VGA", "Mac 16", "3-3-2", "web-safe", "high colour 15", "high colour 16", "custom"],
                      value: 2, slot: 0, menu: true },
                    { name: "cga",      label: "palette",  toggle: ["0 low", "0 high", "1 low", "1 high"],  value: 3,    slot: 1, when: { mode: 1 } },
                    { name: "r",        label: "bits R",   from: 1,    to: 8,    step: 1,    value: 4,    slot: 2, when: { mode: 8 } },
                    { name: "g",        label: "bits G",   from: 1,    to: 8,    step: 1,    value: 4,    slot: 3, when: { mode: 8 } },
                    { name: "b",        label: "bits B",   from: 1,    to: 8,    step: 1,    value: 4,    slot: 4, when: { mode: 8 } },
                    { name: "match",    label: "match by", toggle: ["lightness", "colour", "RGB", "hue"],  value: 1,    slot: 5, when: { mode: [0, 1, 2, 3] } }]
    })
    readonly property var rgbiColours: ["#000000", "#0000aa", "#00aa00", "#00aaaa", "#aa0000", "#aa00aa", "#aa5500", "#aaaaaa",
                                        "#555555", "#5555ff", "#55ff55", "#55ffff", "#ff5555", "#ff55ff", "#ffff55", "#ffffff"]
    readonly property var cgaSets: [[2, 4, 6], [10, 12, 14], [3, 5, 7], [11, 13, 15]]
    readonly property var macColours: ["#ffffff", "#fcf305", "#ff6402", "#dd0806", "#f20884", "#4600a5", "#0000d4", "#02abea",
                                       "#1fb714", "#006411", "#562c05", "#90713a", "#c0c0c0", "#808080", "#404040", "#000000"]
    function depthSet(own) {
        const p = own || ({})
        const opt = (k, d, lo, hi) => Math.max(lo, Math.min(hi, Math.round(p[k] !== undefined ? parseFloat(p[k]) || 0 : d)))
        const mode = opt("mode", 2, 0, 8)
        if (mode === 0) return ({ colours: ["#000000", "#ffffff"] })
        if (mode === 1) return ({ colours: ["#000000"].concat(cgaSets[opt("cga", 3, 0, 3)].map(i => rgbiColours[i])) })
        if (mode === 2) return ({ colours: rgbiColours })
        if (mode === 3) return ({ colours: macColours })
        if (mode === 5) return ({ levels: [6, 6, 6] })
        const bits = mode === 4 ? [3, 3, 2] : mode === 6 ? [5, 5, 5] : mode === 7 ? [5, 6, 5]
                   : [opt("r", 4, 1, 8), opt("g", 4, 1, 8), opt("b", 4, 1, 8)]
        return ({ levels: bits.map(b => 1 << b) })
    }
    function depthMatch(own) {
        const v = own && own.match !== undefined ? Math.round(parseFloat(own.match) || 0) : 1
        return Math.max(0, Math.min(3, v))
    }
    function ditherFed(d, above) {
        if (d === null || d === undefined || above === null || above === undefined || sourceOf(above) !== "depth") return d
        const up = styledOf(above).own, s = depthSet(up)
        const own = Object.assign({}, styledOf(d).own)
        if (s.colours) { own.set = 1; own.levels = s.colours.length; own.depthPal = s.colours; own.match = depthMatch(up) }
        else { own.set = 0; own.depthLevels = s.levels }
        return Object.assign({}, typeof d === "object" ? d : ({}), { source: "dither", params: own })
    }
    readonly property var tintEndOptions: [{ name: "dark", label: "dark", fallback: "text" },
                                           { name: "mids", label: "between", mids: true },
                                           { name: "light", label: "light", fallback: "window" }]
    readonly property int tintMidsMost: 13
    function tintMids(params) {
        const p = params && params.own && typeof params.own === "object" ? params.own : (params || ({}))
        return isList(p.mids) ? Array.prototype.slice.call(p.mids).slice(0, tintMidsMost) : []
    }
    function tintStops(params, written) {
        const p = params && params.own && typeof params.own === "object" ? params.own : (params || ({}))
        const mids = tintMids(p)
        if (mids.length === 0) return []
        const out = [tintEndColour(p.dark, "text", written)]
        for (const m of mids) out.push(tintEndColour(m, "text", written))
        out.push(tintEndColour(p.light, "window", written))
        const lum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b
        return lum(out[0]) <= lum(out[out.length - 1]) ? out : out.reverse()
    }
    function tintRampAt(params, t) {
        const p = params && params.own && typeof params.own === "object" ? params.own : (params || ({}))
        const cs = [tintEndColour(p.dark, "text", true)].concat(tintMids(p).map(m => tintEndColour(m, "text", true)),
                                                                  [tintEndColour(p.light, "window", true)])
        const x = Math.max(0, Math.min(1, t)) * (cs.length - 1), k = Math.min(Math.floor(x), cs.length - 2)
        const a = oklab(cs[k]), b = oklab(cs[k + 1]), f = x - k
        return fromOklab([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f])
    }
    function tintEndEntry(v, fallback) {
        if (v === undefined || v === null || v === "") return ({ kind: fallback })
        return typeof v === "string" && v.charAt(0) !== "#" && !isSystem(v) ? ({ kind: v }) : v
    }
    function tintEndRole(v, fallback) {
        const e = tintEndEntry(v, fallback)
        return e !== null && typeof e === "object" && typeof e.kind === "string" ? e.kind : ""
    }
    function fieldReach(layers) {
        let deep = 32
        const ls = isList(layers) ? layers : layersOf(layers)
        for (let i = 0; i < ls.length; ++i) {
            if (sourceOf(ls[i]) !== "contour") continue
            const d = contourDepth(styledOf(ls[i]))
            if (d > deep) deep = d
        }
        return deep <= 32 ? 32 : deep <= 64 ? 64 : 128
    }
    function contourDepth(pr) {
        const o = (pr && pr.own) || ({})
        const auto = o.depthAuto === undefined ? 1 : parseFloat(o.depthAuto)
        if (auto > 0.5) return 31 * (o.depthScale !== undefined ? parseFloat(o.depthScale) : 100) / 100
        return o.depth !== undefined ? parseFloat(o.depth) : 31
    }
    function fillOptions(kind) {
        const t = fillOptionTables[kind]
        return Array.isArray(t) ? t : []
    }
    function optionVec(kind, pr, from) {
        const t = fillOptions(kind), o = (pr && pr.own) || ({})
        const at = (i) => {
            for (let j = 0; j < t.length; ++j)
                if (t[j].slot === i) return parseFloat(o[t[j].name] !== undefined ? o[t[j].name] : t[j].value) || 0
            return 0
        }
        return Qt.vector4d(at(from), at(from + 1), at(from + 2), at(from + 3))
    }
    function hex2(v) { const n = Math.max(0, Math.min(255, Math.round(v))); return (n < 16 ? "0" : "") + n.toString(16) }
    function byteOf(code, i) { return parseInt(code.substr(i, 2), 16) }
    function fillHash(kind) {
        let h = 0x811c9dc5
        for (let i = 0; i < kind.length; ++i) { h ^= kind.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
        return ((h >>> 16) ^ (h & 0xffff)) & 0xffff
    }
    function fillKindOfHash(h) {
        for (let i = 0; i < pluginFills.length; ++i) if (fillHash(pluginFills[i].kind) === h) return pluginFills[i].kind
        return ""
    }
    function entryToCode(v) {
        if (v === null || v === undefined) return ""
        if (typeof v !== "object") return /^#[0-9a-fA-F]{8}$/.test(String(v)) ? layerCode(String(v)) : String(v)
        const ls = isList(v.layers) && v.layers.length > 1 ? v.layers : [v]
        let out = ls.map(layerCode).join("+")
        const e = effectOf(v)
        if (e.kind !== "off") {
            out += "e" + effectKinds.indexOf(e.kind)
                 + hex2(e.size / 8 * 255) + hex2(e.soft * 255) + hex2((e.dx + 8) / 16 * 255) + hex2((e.dy + 8) / 16 * 255)
                 + hex2(e.opacity * 255)
            if (sourceOf(e.colour) === "adaptive") out += contrastCode(e.colour)
            else {
                out += colorOf(e.colour, "#000000").toString().slice(1, 7)
                if (isStyled(sourceOf(e.colour))) out += fillCode(e.colour)
            }
        }
        return out
    }
    function layerCode(v) {
        let out = colorOf(v, "#ffffff").toString()
        if (out.length === 9 && "scpbeotnmwfk".includes(out[7])) out = "#" + out.slice(3) + "h" + out.substr(1, 2)
        const src = sourceOf(v)
        if (src === "adaptive") out += contrastCode(v)
        else if (src !== "colour") out += fillCode(v)
        const bi = blendCodes.indexOf(blendOf(v))
        if (bi > 0 && bi < 16) out += "b" + bi.toString(16)
        else if (bi >= 16) out += "n" + hex2(bi)
        const op = (v !== null && typeof v === "object" && v.opacity !== undefined)
                 ? Math.max(0, Math.min(1, parseFloat(v.opacity))) : 1
        if (op < 1) out += "o" + hex2(op * 255)
        const phase = (v !== null && typeof v === "object" && v.phase !== undefined)
                    ? Math.max(0, Math.min(1, parseFloat(v.phase))) : 0
        if (phase > 0) out += "t" + hex2(phase * 255)
        const sp = v !== null && typeof v === "object" ? fillSpaces.indexOf(String(v.space)) : -1
        if (sp > 0) out += "w" + sp.toString(16)
        const mk = v !== null && typeof v === "object" ? maskModes.indexOf(String(v.mask)) : -1
        if (mk > 0) {
            const d = (v.maskDist !== undefined) ? Math.max(0, Math.min(31.5, parseFloat(v.maskDist))) : 3
            out += "m" + mk.toString(16) + hex2(d / 31.5 * 255)
            const sf = (v.maskSoft !== undefined) ? Math.max(0, Math.min(31.5, parseFloat(v.maskSoft))) : 0
            if (sf > 0) out += "q" + hex2(sf / 31.5 * 255)
        }
        return out
    }
    function contrastCode(v) {
        const a = adaptiveOf(v)
        return "c" + hex2((a.x + 1) / 2 * 255) + hex2((a.y + 1) / 2 * 255) + hex2((a.z + 1) / 2 * 255) + hex2(a.w * 255)
    }
    readonly property var tintRoles: ["text", "textDim", "accent", "window", "page", "card"]
    function optionsCode(kind, pr) {
        if (kind === "tint") {
            const own = (pr && pr.own) || ({})
            const at = (r, d) => {
                const name = r === undefined || r === null || r === "" ? d : typeof r === "string" ? r : typeof r.kind === "string" ? r.kind : ""
                const i = tintRoles.indexOf(name)
                if (i >= 0) return hex2(i)
                return "ff" + tintEndColour(r, d).toString().slice(1, 7)
            }
            const mids = tintMids(own)
            return "k" + "0123456789abcdef".charAt(2 + mids.length) + at(own.dark, "text") + mids.map(m => at(m, "text")).join("") + at(own.light, "window")
        }
        const t = fillOptions(kind)
        if (t.length === 0) return ""
        const own = pr.own || ({})
        let out = t.length > 15 ? "k0" + hex2(t.length) : "k" + t.length.toString(16)
        for (let i = 0; i < t.length; ++i) {
            const o = t[i], w = own[o.name] !== undefined ? parseFloat(own[o.name]) : o.value
            const lo = optFrom(o), hi = optTo(o), v = isList(o.toggle) ? Math.round(w) : w
            out += hex2((v - lo) / (hi - lo) * 255)
        }
        if ((kind === "palette" || kind === "posterize" || kind === "dither") && isList(own.pal) && own.pal.length) {
            const n = Math.min(16, own.pal.length)
            out += (own.palv === 2 ? "w" : "v") + hex2(n)
            for (let i = 0; i < n; ++i) {
                const r = own.pal[i]
                if (r === undefined || r === null || r === "") { out += "fe"; continue }
                const name = typeof r === "string" ? r : typeof r.kind === "string" ? r.kind : ""
                const k = tintRoles.indexOf(name)
                out += k >= 0 ? hex2(k) : "ff" + tintEndColour(r, "text").toString().slice(1, 7)
            }
        }
        return out
    }
    function optFrom(o) { return o.from !== undefined ? o.from : 0 }
    function optTo(o) { return o.to !== undefined ? o.to : (isList(o.toggle) ? o.toggle.length - 1 : 1) }
    function fillCode(v) {
        const src = sourceOf(v), pr = styledOf(v)
        if (isFilter(src)) return "f" + hex2(filterIndex(src)) + optionsCode(src, pr)
        const idx = fillIndex(src)
        let out = idx > 0 ? "s" + hex2(idx) : "p" + ("000" + fillHash(src).toString(16)).slice(-4)
        out += hex2((pr.speed + 1) / 2 * 255) + hex2(pr.scale / 8 * 255) + hex2(pr.angle / 360 * 255)
        if (fillPalette(src)) {
            const n = Math.min(15, pr.colours.length)
            out += n.toString(16)
            const alphas = []
            let translucent = false
            for (let i = 0; i < n; ++i) {
                const col = colorOf(pr.colours[i], "#ffffff")
                const t = col.toString()
                out += t.length >= 9 ? t.slice(3, 9) : t.slice(1, 7)
                alphas.push(col.a)
                if (col.a < 0.999) translucent = true
            }
            if (translucent) {
                out += "a" + n.toString(16)
                for (let i = 0; i < n; ++i) out += hex2(alphas[i] * 255)
            }
        }
        return out + optionsCode(src, pr)
    }
    function parseFill(c, i) {
        const isHex = (x) => /^[0-9a-f]+$/.test(x)
        const sgn = (b) => Number((b / 255 * 2 - 1).toFixed(2))
        let kind, j, params
        if (c[i] === "f") {
            kind = filterKinds[byteOf(c, i + 1) - 1] ? filterKinds[byteOf(c, i + 1) - 1].kind : ""
            j = i + 3
            params = ({})
        } else {
            if (c[i] === "s") { kind = builtinFills[byteOf(c, i + 1) - 1] ? builtinFills[byteOf(c, i + 1) - 1].kind : ""; j = i + 3 }
            else { kind = fillKindOfHash(parseInt(c.substr(i + 1, 4), 16)); j = i + 5 }
            params = ({ speed: sgn(byteOf(c, j)), scale: Number((byteOf(c, j + 2) / 255 * 8).toFixed(2)),
                        angle: Math.round(byteOf(c, j + 4) / 255 * 360) })
            j += 6
            if (kind && fillPalette(kind) && isHex(c.substr(j, 1))) {
                const n = parseInt(c[j], 16); j += 1
                const cols = []
                for (let k = 0; k < n && isHex(c.substr(j, 6)); ++k) { cols.push("#" + c.substr(j, 6)); j += 6 }
                if (c[j] === "a" && isHex(c.substr(j + 1, 1))) {
                    const m = parseInt(c[j + 1], 16); j += 2
                    for (let k = 0; k < m && isHex(c.substr(j, 2)); ++k) {
                        const a = byteOf(c, j)
                        if (k < cols.length && a < 255) cols[k] = "#" + hex2(a) + cols[k].slice(1)
                        j += 2
                    }
                }
                params.colours = cols
            }
        }
        if (kind === "tint" && c[j] === "k" && isHex(c.substr(j + 1, 1)) && parseInt(c[j + 1], 16) >= 2 && isHex(c.substr(j + 2, 2))) {
            const stops = parseInt(c[j + 1], 16)
            j += 2
            const end = (d) => {
                const b = byteOf(c, j)
                if (b === 255 && isHex(c.substr(j + 2, 6))) { const v = "#" + c.substr(j + 2, 6); j += 8; return v }
                j += 2
                return tintRoles[b] || d
            }
            params.dark = end("text")
            const mids = []
            for (let k = 2; k < stops && isHex(c.substr(j, 2)); ++k) mids.push(end("text"))
            if (mids.length) params.mids = mids
            params.light = end("window")
            return ({ kind: kind, params: params, next: j })
        }
        if (c[j] === "k" && isHex(c.substr(j + 1, 1))) {
            let n = parseInt(c[j + 1], 16)
            const t = kind ? fillOptions(kind) : []
            j += 2
            if (n === 0 && isHex(c.substr(j, 2))) { n = byteOf(c, j); j += 2 }
            for (let k = 0; k < n && isHex(c.substr(j, 2)); ++k) {
                if (k < t.length) {
                    const o = t[k], lo = optFrom(o), hi = optTo(o), b = byteOf(c, j), v = lo + b / 255 * (hi - lo)
                    const near = Number(v.toFixed(o.step >= 1 || isList(o.toggle) ? 0 : 3))
                    params[o.name] = isList(o.toggle) || Math.round((near - lo) / (hi - lo) * 255) === b ? near : Number(v.toFixed(4))
                }
                j += 2
            }
        }
        if ((kind === "palette" || kind === "posterize" || kind === "dither") && (c[j] === "v" || c[j] === "w") && isHex(c.substr(j + 1, 2))) {
            if (c[j] === "w") params.palv = 2
            const n = Math.min(16, byteOf(c, j + 1)), pal = []
            j += 3
            for (let k = 0; k < n && isHex(c.substr(j, 2)); ++k) {
                const b = byteOf(c, j)
                if (b === 255 && isHex(c.substr(j + 2, 6))) { pal.push("#" + c.substr(j + 2, 6)); j += 8; continue }
                pal.push(b === 254 ? null : (tintRoles[b] || null))
                j += 2
            }
            params.pal = pal
        }
        return ({ kind: kind, params: params, next: j })
    }
    function codeToEntry(code) {
        const parts = String(code).trim().toLowerCase().split("+")
        if (parts.length === 1) return layerFromCode(parts[0])
        const ls = []
        for (const p of parts) {
            const e = layerFromCode(p)
            if (e === null) return null
            ls.push(typeof e === "string" ? ({ colour: e }) : e)
        }
        const out = ({ layers: ls })
        const last = ls[ls.length - 1]
        if (last.effect !== undefined) { out.effect = last.effect; delete last.effect }
        return out
    }
    function layerFromCode(code) {
        let c = String(code).trim().toLowerCase()
        if (c.length === 0 || c[0] !== "#") return null
        const isHex = (x) => /^[0-9a-f]+$/.test(x)
        let n = 7
        if (c.length >= 9 && isHex(c.substr(1, 8)) && !"scpbeotnmwfk".includes(c[7])) n = 9
        if (c.length < n || !isHex(c.substr(1, n - 1))) return null
        const colour = c.substr(0, n)
        if (c.length === n) return colour
        const o = ({ colour: colour })
        const sgn = (b) => Number((b / 255 * 2 - 1).toFixed(2))
        const has = (j, len) => c.length >= j + len && isHex(c.substr(j, len))
        let i = n
        const contrastAt = (j) => ({ hue: sgn(byteOf(c, j)), lum: sgn(byteOf(c, j + 2)), sat: sgn(byteOf(c, j + 4)),
                                     opacity: Number((byteOf(c, j + 6) / 255).toFixed(2)) })
        while (i < c.length) {
            const tag = c[i]
            if (tag === "c") { if (!has(i + 1, 8)) break; o.source = "adaptive"; o.amounts = contrastAt(i + 1); i += 9 }
            else if (tag === "s" || tag === "p" || tag === "f") {
                if (!has(i + 1, tag === "s" ? 8 : tag === "f" ? 2 : 10)) break
                const f = parseFill(c, i)
                if (f.kind) { o.source = f.kind; o.params = f.params }
                i = f.next
            }
            else if (tag === "b") { if (!has(i + 1, 1)) break; o.blend = blendCodes[parseInt(c[i + 1], 16)] || ""; if (!o.blend) delete o.blend; i += 2 }
            else if (tag === "n") { if (!has(i + 1, 2)) break; o.blend = blendCodes[byteOf(c, i + 1)] || ""; if (!o.blend) delete o.blend; i += 3 }
            else if (tag === "h") { if (!has(i + 1, 2) || o.colour.length !== 7) break; o.colour = "#" + c.substr(i + 1, 2) + o.colour.slice(1); i += 3 }
            else if (tag === "o") { if (!has(i + 1, 2)) break; o.opacity = Number((byteOf(c, i + 1) / 255).toFixed(2)); i += 3 }
            else if (tag === "t") { if (!has(i + 1, 2)) break; o.phase = Number((byteOf(c, i + 1) / 255).toFixed(2)); i += 3 }
            else if (tag === "w") {
                if (!has(i + 1, 1)) break
                o.space = fillSpaces[parseInt(c[i + 1], 16)] || "window"
                if (o.space === "window") delete o.space
                i += 2
            }
            else if (tag === "m") {
                if (!has(i + 1, 3)) break
                o.mask = maskModes[parseInt(c[i + 1], 16)] || "all"
                if (o.mask === "all") delete o.mask
                else o.maskDist = Number((byteOf(c, i + 2) / 255 * 31.5).toFixed(1))
                i += 4
            }
            else if (tag === "q") {
                if (!has(i + 1, 2)) break
                o.maskSoft = Number((byteOf(c, i + 1) / 255 * 31.5).toFixed(1))
                i += 3
            }
            else if (tag === "e") {
                if (!has(i + 1, 11)) break
                const kind = effectKinds[parseInt(c[i + 1], 16)] || "off"
                const e = ({ kind: kind, size: Number((byteOf(c, i + 2) / 255 * 8).toFixed(1)), soft: Number((byteOf(c, i + 4) / 255).toFixed(2)),
                             dx: Math.round(byteOf(c, i + 6) / 255 * 16 - 8), dy: Math.round(byteOf(c, i + 8) / 255 * 16 - 8),
                             opacity: Number((byteOf(c, i + 10) / 255).toFixed(2)) })
                i += 12
                if (c[i] === "c") { if (!has(i + 1, 8)) break; e.colour = ({ source: "adaptive", amounts: contrastAt(i + 1) }); i += 9 }
                else {
                    if (!has(i, 6)) break
                    e.colour = "#" + c.substr(i, 6); i += 6
                    if (c[i] === "s" || c[i] === "p") {
                        const f = parseFill(c, i)
                        if (f.kind) e.colour = ({ colour: e.colour, source: f.kind, params: f.params })
                        i = f.next
                    }
                }
                o.effect = e
            }
            else break
        }
        return Object.keys(o).length === 1 ? o.colour : o
    }
    readonly property var entryParents: tree.parent
    function stamped(entry, id) {
        const o = (entry !== null && typeof entry === "object") ? Object.assign({}, entry) : ({ colour: String(entry) })
        o.from = String(id)
        return o
    }
    function setThemeSwatch(id, name, entry) {
        if (typeof ThemeBackend === "undefined") return
        const have = ThemeBackend.themeSwatches(), list = []
        let found = false
        if (isList(have)) for (let i = 0; i < have.length; ++i) {
            if (have[i] && String(have[i].id) === String(id)) { list.push({ id: have[i].id, name: have[i].name, entry: entry }); found = true }
            else list.push(have[i])
        }
        if (!found) list.push({ id: String(id), name: String(name), entry: entry })
        ThemeBackend.setThemeSwatches(list)
        const roles = rolesFrom(id)
        for (let i = 0; i < roles.length; ++i) ThemeBackend.setPaletteColor(roles[i], stamped(entry, id))
    }
    function rolesFrom(swatchId) {
        const out = []
        if (!swatchId) return out
        for (const k in p) {
            if (k.charAt(0) === "~") continue
            const v = p[k]
            if (v !== null && typeof v === "object" && v.from !== undefined
                && String(v.from) === String(swatchId)) out.push(k)
        }
        return out
    }

    function litColour(raw) {
        if (typeof raw !== "string") return null
        const s = raw.trim()
        if (!/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(s)) return null
        return Qt.color(s)
    }
    function hexOf(c) { return c.toString() }
    function colourFromHex(t) {
        if (!/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(String(t))) return null
        return Qt.color(t)
    }
    function colourPlaces(pal) {
        const out = []
        const at = (role, path, raw) => {
            const c = litColour(raw)
            if (c !== null) out.push({ role: role, path: path, hex: hexOf(c) })
        }
        const one = (role, path, e) => {
            if (typeof e === "string") { at(role, path, e); return }
            if (e === null || typeof e !== "object") return
            at(role, path.concat(["colour"]), e.colour)
            if (e.params !== null && typeof e.params === "object" && isList(e.params.colours))
                for (let j = 0; j < e.params.colours.length; ++j)
                    at(role, path.concat(["params", "colours", j]), e.params.colours[j])
        }
        for (const role in pal) {
            if (role.charAt(0) === "~") continue
            const v = pal[role]
            if (v !== null && typeof v === "object" && isList(v.layers))
                for (let i = 0; i < v.layers.length; ++i) one(role, ["layers", i], v.layers[i])
            else one(role, [], v)
            if (v !== null && typeof v === "object" && v.effect !== null && typeof v.effect === "object")
                at(role, ["effect", "colour"], v.effect.colour)
        }
        return out
    }
    function colourGroups(pal, tolerance) {
        const tol = (tolerance === undefined || tolerance === null || isNaN(parseFloat(tolerance)))
                    ? 6 : Math.max(0, parseFloat(tolerance))
        const places = colourPlaces(pal), exact = ({}), order = []
        for (let i = 0; i < places.length; ++i) {
            const h = places[i].hex
            if (exact[h] === undefined) { exact[h] = ({ colour: h, count: 0, places: [] }); order.push(h) }
            exact[h].count++
            exact[h].places.push({ role: places[i].role, path: places[i].path })
        }
        const bycount = (a, b) => b.count - a.count || (a.colour < b.colour ? -1 : a.colour > b.colour ? 1 : 0)
        const ex = order.map(h => exact[h]).sort(bycount)
        const rgb = (h) => [parseInt(h.substr(1, 2), 16), parseInt(h.substr(3, 2), 16), parseInt(h.substr(5, 2), 16)]
        const alpha = (h) => h.length === 9 ? h.substr(7, 2).toLowerCase() : "ff"
        const out = []
        for (let i = 0; i < ex.length; ++i) {
            const g = ex[i], a = rgb(g.colour)
            let host = null
            for (let j = 0; j < out.length && host === null; ++j) {
                const b = rgb(out[j].colour)
                if (alpha(out[j].colour) === alpha(g.colour)
                    && Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol
                    && Math.abs(a[2] - b[2]) <= tol) host = out[j]
            }
            if (host === null) out.push({ colour: g.colour, count: g.count, places: g.places })
            else { host.count += g.count; host.places = host.places.concat(g.places) }
        }
        return out.sort(bycount)
    }
    function cloneValue(v) {
        if (v === null || v === undefined || typeof v !== "object") return v
        if (isList(v)) { const a = []; for (let i = 0; i < v.length; ++i) a.push(cloneValue(v[i])); return a }
        const o = {}
        for (const k in v) o[k] = cloneValue(v[k])
        return o
    }
    function recolour(pal, fromGroup, toColour) {
        const lit = litColour(toColour)
        const to = String(lit !== null ? lit : toColour)
        const out = {}
        for (const k in pal) out[k] = pal[k]
        const places = (fromGroup !== null && typeof fromGroup === "object" && isList(fromGroup.places))
                       ? fromGroup.places : []
        for (let i = 0; i < places.length; ++i) {
            const role = String(places[i].role), path = places[i].path
            if (!isList(path) || path.length === 0) { out[role] = to; continue }
            if (out[role] === pal[role]) out[role] = cloneValue(pal[role])
            let cur = out[role]
            for (let j = 0; j < path.length - 1 && cur !== null && cur !== undefined; ++j) cur = cur[path[j]]
            if (cur !== null && cur !== undefined && typeof cur === "object") cur[path[path.length - 1]] = to
        }
        return out
    }
    function entryOf(key) {
        const pl = pal()
        let k = key
        const ks = [k], ch = chainOf(key)
        for (let i = 1; i < ch.length && pl[k] === undefined; ++i) { k = ch[i]; ks.push(k) }
        let c = memo.ent[key]
        if (c === undefined) c = memo.ent[key] = counter()
        follow(c, ks)
        const dep = c.v + keysGen
        return pl[k]
    }
    function entryLabel(v) {
        const b = base(v)
        const named = b !== null && typeof b === "object" ? b.colour : b
        if (isSystem(named) && sourceOf(b) === "colour" && !layered(v))
            return desktopWords(named)
        return layersOf(v).map(l => {
            const src = sourceOf(l)
            return src === "colour" ? colorOf(l, "#000000").toString().slice(0, 7) : sourceName(src)
        }).join(" + ")
    }
    function sourceName(source) {
        return source === "adaptive" ? "contrast" : isFilter(source) ? filterName(source)
             : isStyled(source) ? fillName(source) : source
    }
    function fillImage(kind) { const f = fillOf(kind); return f ? f.image === true : false }
    function drawsInStyled(kind) { return fillShader(kind) === "" && !fillImage(kind) && kind !== "adaptive" }
    property Component blockEffect: null
    function textBlockEffect() {
        if (!blockEffect) blockEffect = Qt.createComponent(Qt.resolvedUrl("../components/TextBlockFill.qml"))
        return blockEffect
    }
    readonly property bool tintLayersAny: {
        if (typeof ThemeBackend === "undefined") return false
        const ts = ThemeBackend.tints
        if (!ts || !ts.length) return false
        for (let i = 0; i < ts.length; ++i) if (ts[i].layers && ts[i].layers.length > 0) return true
        return false
    }
    function layerAlpha(L) {
        const op = L.opacity !== undefined ? L.opacity : 1
        return fillImage(sourceOf(L)) ? op : op * colorOf(L, "#ffffff").a
    }
    readonly property var imageFits: ["tile", "cover", "contain", "stretch", "native", "9-slice"]
    readonly property var imageAnchors: ["top left", "top", "top right", "left", "centre", "right", "bottom left", "bottom", "bottom right"]
    function imageOption(params, name) {
        const option = fillOptionTables.image.find(o => o.name === name)
        if (!option) return 0
        const own = params && params.own ? params.own : (params || {})
        const raw = own[name], n = raw === null ? NaN : parseFloat(raw)
        const value = isFinite(n) ? n : option.value
        const whole = option.step >= 1 || isList(option.toggle)
        return Math.max(optFrom(option), Math.min(optTo(option), whole ? Math.round(value) : value))
    }
    function fillMoves(kind, params) {
        return params.speed !== 0 && (kind !== "image" || imageOption(params, "fit") === 0)
    }
    readonly property var driveSources: ["volume", "position", "time", "level"]
    readonly property var driveEffects: ["turn", "round", "across", "move", "frames", "cells"]
    readonly property var driveDirections: ["right", "left", "down", "up"]
    readonly property var driveAxes: ["auto", "across", "down"]
    function driveRange(effect, frames) {
        if (effect === "across" || effect === "cells") return [0, 1]
        if (effect === "move") return [[0, 0], [0.5, 0]]
        if (effect === "frames") return [0, Math.max(1, frames) - 1]
        return [-135, 135]
    }
    function driveOf(pr) {
        if (!pr || typeof pr !== "object") return null
        const own = pr.own && typeof pr.own === "object" ? pr.own : null
        const key = (k) => own && own[k] !== undefined ? own[k] : pr[k]
        let d = key("drive")
        if ((d === null || typeof d !== "object") && key("angleFrom") === "volume")
            d = { by: "volume", effect: "turn", from: key("angleMin") !== undefined ? key("angleMin") : -135,
                  to: key("angleMax") !== undefined ? key("angleMax") : 135 }
        if (d === null || d === undefined || typeof d !== "object" || driveSources.indexOf(d.by) < 0) return null
        const effect = driveEffects.indexOf(d.effect) >= 0 ? String(d.effect) : "turn"
        const num = (x, dflt) => { const n = parseFloat(x); return isFinite(n) ? n : dflt }
        const frames = Math.max(1, Math.min(256, Math.round(num(d.frames, effect === "cells" ? 3 : 2))))
        const span = driveRange(effect, frames)
        const pair = (x, dflt) => isList(x) && x.length >= 2 ? [num(x[0], dflt[0]), num(x[1], dflt[1])] : dflt
        return ({ by: String(d.by), effect: effect,
                  from: effect === "move" ? pair(d.from, span[0]) : num(d.from, span[0]),
                  to: effect === "move" ? pair(d.to, span[1]) : num(d.to, span[1]),
                  rate: num(d.rate, 1), frames: frames,
                  steps: effect === "frames" || effect === "cells" ? 0 : Math.max(0, Math.min(256, Math.round(num(d.steps, 0)))),
                  direction: driveDirections.indexOf(d.direction) >= 0 ? String(d.direction) : "right",
                  axis: driveAxes.indexOf(d.axis) >= 0 ? String(d.axis) : "auto" })
    }
    property real driveTime: 0
    function driveValue(d) {
        const clamp = (x) => Math.max(0, Math.min(1, Number(x) || 0))
        const ps = typeof PlayerState !== "undefined" ? PlayerState : null
        if (d.by === "volume") return ps ? clamp(ps.volume) : 0
        if (d.by === "position" && ps && ps.live)
            return ps.liveBehind < 5 || ps.liveWindow <= 0 ? 1 : clamp(1 - ps.liveBehind / ps.liveWindow)
        if (d.by === "position") return ps && ps.duration > 0 ? clamp(ps.position / ps.duration) : 0
        if (d.by === "level") return typeof Spectrum !== "undefined" && Spectrum ? clamp(Spectrum.level) : 0
        const turns = driveTime * d.rate
        return turns - Math.floor(turns)
    }
    function driveShape(pr) {
        const d = driveOf(pr)
        if (!d) return Qt.vector4d(0, 0, 0, 0)
        return Qt.vector4d(driveEffects.indexOf(d.effect) + 1, d.frames,
                           d.effect === "across" ? driveDirections.indexOf(d.direction) : driveAxes.indexOf(d.axis), 0)
    }
    function driveNow(pr, at) {
        const d = driveOf(pr)
        if (!d) return Qt.vector4d(0, 0, 0, 0)
        let v = at !== undefined ? at : driveValue(d)
        if (d.steps > 0) v = Math.floor(v * d.steps + 1e-6) / d.steps
        if (d.effect === "move")
            return Qt.vector4d(d.from[0] + v * (d.to[0] - d.from[0]), d.from[1] + v * (d.to[1] - d.from[1]), 0, 0)
        if (d.effect === "frames") {
            const lo = Math.max(0, Math.min(d.frames - 1, Math.round(d.from)))
            const hi = Math.max(0, Math.min(d.frames - 1, Math.round(d.to)))
            const n = Math.abs(hi - lo)
            return Qt.vector4d(lo + Math.sign(hi - lo) * Math.min(n, Math.floor(v * (n + 1))), 0, 0, 0)
        }
        const now = d.from + v * (d.to - d.from)
        if (d.effect === "round") return Qt.vector4d(Math.min(d.from, now), Math.max(d.from, now), 0, 0)
        return Qt.vector4d(now, 0, 0, 0)
    }
    function cellsLayer(surface) {
        let hit = null
        const walk = (it) => {
            if (hit || !it) return
            if (it.pal0 !== undefined && it.par2 !== undefined && Math.round(it.pal0.x) === 6
                && Math.round(it.par2.x) === 5 && it.imageGeometry !== undefined) { hit = it; return }
            for (const c of (it.children || [])) walk(c)
        }
        walk(surface)
        return hit
    }
    function cellsAt(layer, x) {
        if (!layer || layer.imageGeometry.x <= 0) return -1
        const src = layer.imageGeometry.x, box = Math.max(1, layer.imageGeometry.z)
        const zoom = 1 / Math.max(layer.par.y, 0.1)
        const cutL = Math.max(0, layer.par3.x), cutR = Math.max(0, layer.par3.z)
        const capL = cutL * zoom, capR = cutR * zoom
        const cellSrc = Math.max(src - cutL - cutR, 1)
        const centre = Math.max(box - capL - capR, 1)
        const n = Math.max(1, Math.floor(centre / (cellSrc * zoom) + 0.5))
        if (x < capL) return 0
        if (x >= box - capR) return 1
        const i = Math.max(0, Math.min(n - 1, Math.floor((x - capL) / (centre / n))))
        return (i + 0.5) / n
    }
    function drivenBy(r, by) {
        const ls = r && isList(r.layers) ? r.layers : []
        for (let i = 0; i < ls.length; ++i) {
            if (!fillImage(sourceOf(ls[i]))) continue
            const d = driveOf(ls[i].params)
            if (d && d.by === by) return true
        }
        return false
    }
    readonly property int driveFeeds: {
        let out = 0
        for (const k in p) {
            const v = p[k], n = layerCount(v)
            for (let i = 0; i < n; ++i) {
                const L = layerAt(v, i)
                if (L === null || typeof L !== "object" || !L.params || !fillImage(sourceOf(L))) continue
                const d = driveOf(L.params)
                if (d && d.by === "time") out |= 1
                if (d && d.by === "level") out |= 2
            }
        }
        return out
    }
    readonly property FrameAnimation driveTicker: FrameAnimation {
        running: (Theme.driveFeeds & 1) !== 0 && !Theme.held && Theme.shown
                 && typeof PlayerState !== "undefined" && PlayerState !== null && PlayerState.isPlaying
        onTriggered: Theme.driveTime += frameTime
    }
    function hearLevel() {
        if (typeof Spectrum !== "undefined" && Spectrum) Spectrum.request("theme-drive", (driveFeeds & 2) !== 0)
    }
    onDriveFeedsChanged: hearLevel()
    Component.onCompleted: hearLevel()
    function sourceOf(raw) {
        const v = base(raw)
        if (v === null || typeof v !== "object") return "colour"
        if (v.source === "adaptive") return "adaptive"
        if (["neon", "liquid"].indexOf(v.source) >= 0) return "colour"
        const source = ({ caustics: "agate", silk: "mercury" })[v.source] || v.source
        if (isFilter(source)) return String(source)
        return isStyled(source) ? String(source) : "colour"
    }
    readonly property var styledDefaults: ({ speed: 0.3, scale: 1, angle: 0, colours: [], src: "" })
    function listOf(x) {
        const out = []
        if (x && typeof x.length === "number") for (let i = 0; i < x.length; ++i) out.push(String(x[i]))
        return out
    }
    readonly property var styledKnown: ({ speed: 1, scale: 1, angle: 1, colours: 1, src: 1, colour2: 1, colour3: 1, own: 1 })
    function paramNum(x, d) { return (x === undefined || x === null || isNaN(parseFloat(x))) ? d : parseFloat(x) }
    function styledOf(raw) {
        const v = base(raw)
        const a = (v !== null && typeof v === "object" && v.params && typeof v.params === "object") ? v.params : ({})
        const d = styledDefaults
        let colours = listOf(a.colours)
        if (!colours.length) {
            if (a.colour2 !== undefined && a.colour2 !== null) colours.push(String(a.colour2))
            if (a.colour3 !== undefined && a.colour3 !== null) colours.push(String(a.colour3))
        }
        const own = {}, known = styledKnown
        if (a.own && typeof a.own === "object") for (const k in a.own) own[k] = a.own[k]
        for (const k in a) if (known[k] !== 1) own[k] = a[k]
        return ({ speed: Math.max(-1, Math.min(1, paramNum(a.speed, d.speed))),
                  scale: Math.max(0.1, Math.min(8, paramNum(a.scale, d.scale))),
                  angle: Math.max(0, Math.min(360, paramNum(a.angle, d.angle))),
                  colours: colours,
                  src: a.src !== undefined ? String(a.src) : d.src,
                  own: own })
    }
    property var leverLive: null
    readonly property var leverCounters: ({})
    function leverGen(id) {
        let c = leverCounters[id]
        if (c === undefined) c = leverCounters[id] = counter()
        return c
    }
    function leverLayer(L, shown) {
        if (L === null || L === undefined || !L.tint || !(L.tintAt >= 0)) return L
        const c = leverGen(L.tint)
        if (!shown) return L
        const dep = c.v, lv = leverLive
        if (lv === null || lv.tint !== L.tint || L.tintAt >= lv.prm.length || lv.src[L.tintAt] !== L.source) return L
        const was = L.params, now = lv.prm[L.tintAt], own = {}
        const lever = (v) => typeof v === "number" || typeof v === "boolean"
        let same = was.speed === now.speed && was.scale === now.scale && was.angle === now.angle
        for (const k in was.own) if (!lever(was.own[k])) own[k] = was.own[k]; else if (was.own[k] !== now.own[k]) same = false
        for (const k in now.own) if (lever(now.own[k])) { own[k] = now.own[k]; if (was.own[k] !== now.own[k]) same = false }
        if (same) return L
        return ({ params: { speed: now.speed, scale: now.scale, angle: now.angle,
                            colours: was.colours, src: was.src, own: own } })
    }
    readonly property bool leverMoving: {
        const lv = leverLive
        if (lv === null) return false
        for (let i = 0; i < lv.prm.length; ++i) if (isStyled(lv.src[i]) && fillMoves(lv.src[i], lv.prm[i])) return true
        return false
    }
    readonly property Connections leverWatch: Connections {
        target: typeof ThemeBackend !== "undefined" ? ThemeBackend : null
        ignoreUnknownSignals: true
        function onTintLevers(id, layers) {
            const was = Theme.leverLive
            Theme.leverLive = id.length ? ({ tint: id, src: layers.map(l => Theme.sourceOf(l)),
                                             prm: layers.map(l => Theme.styledOf(l)) }) : null
            if (was !== null && was.tint !== id) ++Theme.leverGen(was.tint).v
            if (id.length) ++Theme.leverGen(id).v
        }
    }
    function layersOf(v) {
        const one = (e) => ({
            source: sourceOf(e), colour: colorOf(e, "#ffffff"), params: styledOf(e),
            blend: blendOf(e), amounts: adaptiveOf(e),
            opacity: (e !== null && typeof e === "object" && e.opacity !== undefined)
                     ? Math.max(0, Math.min(1, parseFloat(e.opacity))) : 1,
            mask: (e !== null && typeof e === "object" && maskModes.indexOf(String(e.mask)) > 0) ? String(e.mask) : "all",
            maskDist: (e !== null && typeof e === "object" && e.maskDist !== undefined)
                      ? Math.max(0, Math.min(31.5, parseFloat(e.maskDist) || 0)) : 3,
            maskSoft: (e !== null && typeof e === "object" && e.maskSoft !== undefined)
                      ? Math.max(0, Math.min(31.5, parseFloat(e.maskSoft) || 0)) : 0,
            phase: (e !== null && typeof e === "object" && e.phase !== undefined)
                   ? Math.max(0, Math.min(1, parseFloat(e.phase) || 0)) : 0,
            space: (e !== null && typeof e === "object" && fillSpaces.indexOf(String(e.space)) > 0)
                   ? String(e.space) : "window",
            tint: (e !== null && typeof e === "object" && e["@tint"] !== undefined) ? String(e["@tint"]) : "",
            place: e !== null && typeof e === "object" && e["@place"] === true,
            placeStops: (e !== null && typeof e === "object" && e["@placeStops"] !== undefined) ? Number(e["@placeStops"]) : 0,
            tintAt: (e !== null && typeof e === "object" && e["@at"] !== undefined) ? Number(e["@at"]) : -1
        })
        if (v === null || typeof v !== "object" || !isList(v.layers)) return [one(v)]
        const l = []
        for (let i = 0; i < v.layers.length; ++i)
            if (v.layers[i] !== null && v.layers[i] !== undefined) l.push(one(v.layers[i]))
        return l.length ? l : [one(v)]
    }
    function entryFromLayers(layers, base) {
        const flat = (L) => {
            const e = {}
            if (base !== undefined && base !== null && typeof base === "object")
                for (const k in base) if (k !== "layers") e[k] = base[k]
            e.colour = L.colour; e.source = L.source
            const p = {}
            p.speed = L.params.speed; p.scale = L.params.scale; p.angle = L.params.angle
            if (L.params.colours && L.params.colours.length) p.colours = L.params.colours
            if (L.params.src) p.src = L.params.src
            for (const k in (L.params.own || {})) p[k] = L.params.own[k]
            e.params = p
            if (L.blend && L.blend.length) e.blend = L.blend; else delete e.blend
            if (L.opacity !== undefined && L.opacity < 1) e.opacity = L.opacity; else delete e.opacity
            if (L.mask && L.mask !== "all") {
                e.mask = L.mask; e.maskDist = L.maskDist
                if (L.maskSoft > 0) e.maskSoft = L.maskSoft; else delete e.maskSoft
            } else { delete e.mask; delete e.maskDist; delete e.maskSoft }
            if (L.phase > 0) e.phase = L.phase; else delete e.phase
            if (L.space && L.space !== "window") e.space = L.space; else delete e.space
            return e
        }
        if (!isList(layers) || layers.length === 0) return base
        if (layers.length === 1) return flat(layers[0])
        return ({ layers: layers.map(flat) })
    }
    function entryMoves(v) {
        if (!isList(v !== null && typeof v === "object" ? v.layers : null)
            && !isStyled(sourceOf(v))) return false
        const ls = layersOf(v)
        for (let i = coveredBelow(ls); i < ls.length; ++i)
            if (isStyled(ls[i].source) && fillMoves(ls[i].source, ls[i].params)) return true
        return false
    }
    function coveredBelow(ls) {
        for (let i = ls.length - 1; i > 0; --i) {
            const L = ls[i]
            if (sourceOf(L) !== "colour") continue
            if (String(L.mask === undefined ? "all" : L.mask) !== "all") continue
            if (String(L.blend || "").length > 0) continue
            if (layerAlpha(L) < 1) continue
            return i
        }
        return 0
    }
    readonly property bool anyAnimated: {
        for (const k in p) if (entryMoves(p[k])) return true
        for (let i = 0; i < inkRoles.length; ++i)
            if (entryMoves(inkRole(inkRoles[i]).effect.colour)) return true
        return false
    }
    property real clock: 0
    property bool held: false
    property int previewing: 0
    property int slowTick: 0
    readonly property bool anyPatterned: {
        for (const k in p) if (anyStyled(p[k])) return true
        for (let i = 0; i < inkRoles.length; ++i)
            if (anyStyled(inkRole(inkRoles[i]).effect.colour)) return true
        return false
    }
    readonly property Timer slowTicker: Timer { interval: 300; repeat: true
                                               running: Theme.anyPatterned || Theme.previewing > 0
                                                        || Theme.adaptiveLive > 0
                                               onTriggered: Theme.slowTick += 1 }
    readonly property string blankTex: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP4////fwAJ+wP99djxmgAAAABJRU5ErkJggg=="
    readonly property Connections layoutWatch: Connections {
        target: typeof ThemeBackend !== "undefined" ? ThemeBackend : null
        ignoreUnknownSignals: true
        function onThemesChanged() { Theme.layoutGen++ }
        function onLayoutsChanged() { Theme.layoutGen++ }
    }
    readonly property bool clockWanted: Theme.shown && (((Theme.anyAnimated || Theme.leverMoving) && Theme.movingLive > 0) || Theme.previewing > 0)
    property int movingLive: 0
    readonly property bool shown: typeof WindowCtl === "undefined" || !WindowCtl || WindowCtl.anyShown !== false
    readonly property int clockFps: typeof AnimClock !== "undefined" && AnimClock ? (AnimClock.gen, AnimClock.topFps()) : 0
    readonly property bool clockPerFrame: clockFps <= 0 || AnimClock.rate === 0 || AnimClock.rate >= (AnimClock.gen, AnimClock.displayFps())
    readonly property FrameAnimation ticker: FrameAnimation {
        running: Theme.clockWanted && Theme.clockPerFrame
        paused: running && Theme.held
        onTriggered: Theme.clock += frameTime
    }
    readonly property QtObject cappedTicker: QtObject {
        id: capped
        property double last: 0
        readonly property bool running: Theme.clockWanted && !Theme.clockPerFrame && !Theme.held
        onRunningChanged: { last = Date.now(); AnimClock.use(capped, running) }
        readonly property Connections hook: Connections {
            target: capped.running ? AnimClock : null
            function onTick() { const now = Date.now(); Theme.clock += (now - capped.last) / 1000; capped.last = now }
        }
    }
    function adaptiveOf(raw) {
        const v = base(raw)
        const a = (v !== null && typeof v === "object" && v.amounts) ? v.amounts : ({})
        const n = (x, d) => (x === undefined || isNaN(parseFloat(x))) ? d : parseFloat(x)
        return Qt.vector4d(Math.max(-1, Math.min(1, n(a.hue, 0))),
                           Math.max(-1, Math.min(1, n(a.lum, -1))),
                           Math.max(-1, Math.min(1, n(a.sat, 0))),
                           Math.max(0, Math.min(1, n(a.opacity, 1))))
    }

    readonly property var effectKinds: ["off", "glow", "outline", "shadow", "underline"]
    readonly property var effectOff: ({ kind: "off", size: 1, soft: 0, dx: 0, dy: 1,
                                        colour: "#000000", opacity: 0.75 })
    function effectOf(v, fallback) {
        const base = fallback !== undefined ? fallback : effectOff
        const e = (v !== null && typeof v === "object" && v.effect && typeof v.effect === "object")
                  ? v.effect : ({})
        const n = (x, d) => (x === undefined || x === null || isNaN(parseFloat(x))) ? d : parseFloat(x)
        const kind = effectKinds.indexOf(e.kind) >= 0 ? e.kind : base.kind
        return ({ kind: kind,
                  size: Math.max(0, Math.min(8, n(e.size, base.size))),
                  soft: Math.max(0, Math.min(1, n(e.soft, base.soft))),
                  dx: Math.max(-8, Math.min(8, n(e.dx, base.dx))),
                  dy: Math.max(-8, Math.min(8, n(e.dy, base.dy))),
                  colour: e.colour !== undefined ? e.colour : base.colour,
                  opacity: Math.max(0, Math.min(1, n(e.opacity, base.opacity))) })
    }
    function effectColour(effect, inkColour) {
        const c = effect.colour
        if (sourceOf(c) === "adaptive") return adapt(inkColour, adaptiveOf(c))
        return colorOf(c, "#000000")
    }
    function effectStyle(effect) {
        return effect.kind === "off" || effect.kind === "underline" ? Text.Normal
             : effect.kind === "outline" || effect.kind === "glow" ? Text.Outline : Text.Raised
    }

    readonly property var roleFallback: tree.def
    readonly property string opacityKey: JSON.stringify(ts.opacity !== undefined ? ts.opacity : ({}))
    readonly property var opacityMap: JSON.parse(opacityKey)
    readonly property bool opacityScoped: opacityKey.indexOf("@") >= 0
    function opacityAt(role, item, r) {
        const fb = r ? r.opacity : 1
        return opacityScoped ? opacityIn(opacityMap, role, item, fb) : fb
    }
    function opacityIn(om, role, item, fb) {
        for (let it = item; it; it = it.parent) {
            const s = scopeName(it)
            if (s) { const v = om[role + "@" + s]; if (v !== undefined) return Math.max(0, Math.min(1, Number(v))) }
        }
        return fb
    }
    readonly property real groundLevel: ts.groundLevel !== undefined ? ts.groundLevel : 1
    function modeOpacity(mode, value, master) {
        if (mode === "master") return master
        if (mode !== "custom") return 1
        const v = Number(value)
        return isNaN(v) ? 1 : Math.max(0, Math.min(1, v))
    }
    readonly property string videoOpacityMode: ts.videoOpacityMode || "opaque"
    readonly property string visualizerOpacityMode: ts.visualizerOpacityMode || "opaque"
    readonly property real videoOpacity: modeOpacity(videoOpacityMode, ts.videoOpacity, groundLevel)
    readonly property real visualizerOpacity: modeOpacity(visualizerOpacityMode, ts.visualizerOpacity, groundLevel)

    function flatColour(v, fb) {
        const c = colorOf(v, fb), b = base(v)
        const op = (b !== null && typeof b === "object" && b.opacity !== undefined)
                 ? Math.max(0, Math.min(1, parseFloat(b.opacity))) : 1
        return op < 1 ? Qt.rgba(c.r, c.g, c.b, c.a * op) : c
    }
    readonly property var roleParents: tree.parent
    function roleParent(name) { return roleParents[name] !== undefined ? roleParents[name] : "" }
    function chainOf(name) { const c = tree.chain[name]; return c !== undefined ? c : [name] }
    function resolves(name) {
        const pl = p, ch = chainOf(name)
        for (let i = 0; i < ch.length; ++i) if (pl[ch[i]] !== undefined) return true
        return roleFallback[name] !== undefined
    }

    readonly property bool scopedOn: p["@scoped"] === true
    readonly property int keyBits: {
        const pl = p
        const parts = pl["@parts"] === true
        let b = 0
        for (const k in pl) {
            const c = k.charCodeAt(0)
            if (c === 114) {
                if (k === "row" || k === "rowAlt" || k.indexOf("row@") === 0 || k.indexOf("rowAlt@") === 0) b |= 1
                else if (k.indexOf("row::edge") === 0 || k.indexOf("rowAlt::edge") === 0) b |= 2
            } else if (c === 115 && k.indexOf("settingsRow") === 0) {
                if (k.indexOf("settingsRow::edge") === 0) b |= 8
                else if (k === "settingsRow" || k.indexOf("settingsRow@") === 0) b |= 4
            } else if ((c === 109 && k.indexOf("mark") === 0) || (c === 98 && k.indexOf("badge") === 0)) {
                b |= 64
            } else if (c === 104 && (k === "headerRule" || k === "headerRule@header")) {
                b |= 256
            }
            const i = k.indexOf("::edge")
            if (i <= 0) continue
            const v = pl[k]
            const obj = v !== null && typeof v === "object"
            if (parts && obj && v.width !== undefined) b |= 128
            if ((c !== 104 && c !== 115) || stateFaces[k.slice(0, i)] !== true) continue
            const at = k.indexOf("@", i)
            if (at >= 0 && stateEdgeScopes[k.slice(at + 1).split(".")[0]] !== true) continue
            b |= 16
            if (obj && (layered(v) || v.source === "adaptive")) b |= 32
        }
        return b
    }
    readonly property bool rowFaceSet: (keyBits & 1) !== 0
    readonly property bool rowEdgeSet: (keyBits & 2) !== 0
    readonly property bool rowFaced: (keyBits & 3) !== 0
    readonly property bool settingsRowFace: (keyBits & 4) !== 0
    readonly property bool settingsRowEdge: (keyBits & 8) !== 0
    readonly property var stateEdgeScopes: ({ row: true, queue: true, menu: true, flyout: true, tabs: true,
        window: true, mini: true, header: true, page: true, panel: true, queueWindow: true, settings: true,
        home: true, library: true, search: true, playlist: true, np: true, channel: true, subs: true })
    readonly property var stateFaces: ({ hover: true, hoverPress: true, selected: true, selectedHover: true })
    readonly property bool stateEdges: (keyBits & 16) !== 0
    readonly property bool stateEdgeFill: (keyBits & 32) !== 0
    function stateEdgeOf(face, item) { return stateEdges && stateFaces[face] === true ? edgeKey(face, item) : "" }
    function stateFillOf(item) {
        if (!stateEdgeFill) return ""
        for (const f in stateFaces) {
            const k = edgeKey(f, item)
            if (k.length === 0) continue
            const v = role(k)
            if (layered(v) || v.source === "adaptive") return k
        }
        return ""
    }
    readonly property bool marksSet: (keyBits & 64) !== 0
    readonly property bool partsOn: p["@parts"] === true
    readonly property bool edgeWidthsOn: (keyBits & 128) !== 0
    readonly property bool headerRuled: (keyBits & 256) !== 0
    function scopedNames(pl) {
        const m = memo, rg = roleGen, kg = keysGen
        if (m.snPal !== pl || m.snR !== rg || m.snK !== kg) {
            const out = {}
            for (const k in pl) { const at = k.indexOf("@"); if (at > 0) out[k.slice(0, at)] = true }
            m.snPal = pl; m.snR = rg; m.snK = kg; m.sn = out
        }
        return m.sn
    }
    function scopeHas(name, scope) {
        const pl = pal(), dep = keysGen, rg = roleGen
        return pl[name + "@" + scope] !== undefined
    }
    property var inlineKeyOf: typeof ThemeBackend !== "undefined" && ThemeBackend !== null && typeof ThemeBackend.inlineKey === "function"
                              ? (v) => ThemeBackend.inlineKey(v) : (v) => ""
    function lookRole(v) {
        if (v === undefined || v === null || v === "") return ""
        if (typeof v === "string" && v.charAt(0) !== "#") return v
        return inlineKeyOf(v)
    }
    function scoped(name, item) {
        if (!scopedOn || !item) return name
        const pl = pal(), dep = keysGen
        if (scopedNames(pl)[name] !== true) return name
        for (let it = item; it; it = it.parent) {
            const s = scopeName(it)
            if (s) { const k = name + "@" + s; if (pl[k] !== undefined) return k }
        }
        return name
    }
    function rimOf(r) {
        const ls = (r !== null && r !== undefined && isList(r.layers)) ? r.layers : null
        if (ls === null) return 0
        let d = 0
        for (let i = 0; i < ls.length; ++i) {
            const l = ls[i]
            if (!l) continue
            if (l.mask !== "all") d = Math.max(d, l.maskDist + l.maskSoft)
            const own = l.params ? l.params.own : null
            if (l.source === "bevel" && own && paramNum(own.edgeAuto, 1) === 0)
                d = Math.max(d, paramNum(own.edge, 4))
        }
        return Math.ceil(d)
    }
    function edgeOf(face, item, fallback) {
        if (partsOn && face.length > 0) {
            const pl = pal(), dep = keysGen
            if (scopedOn && scopedNames(pl)[face + "::edge"] === true)
                for (let it = item; it; it = it.parent) {
                    const s = scopeName(it)
                    if (s) { const k = face + "::edge@" + s; if (pl[k] !== undefined) return k }
                }
            if (pl[face + "::edge"] !== undefined) return face + "::edge"
        }
        return scoped(fallback, item)
    }
    function edgeKey(face, item) {
        const k = edgeOf(face, item, "")
        return k.indexOf("::edge") >= 0 ? k : ""
    }
    readonly property var cardFaces: ["card", "cardHover", "cardPress", "cardSelected", "cardSelectedHover"]
    readonly property var cardArtFaces: ["cardArt"]
    readonly property var shelfCardFaces: ["card", "cardHover", "cardSelected"]
    function edgeFillOf(faces, item) {
        if (!partsOn) return ""
        for (let i = 0; i < faces.length; ++i) {
            const e = edgeKey(faces[i], item)
            if (e.length === 0) continue
            const v = role(e)
            if (layered(v) || v.source === "adaptive") return e
        }
        return ""
    }
    function edgeKind(faces, item) {
        if (!partsOn) return 0
        let k = 0
        for (let i = 0; i < faces.length; ++i) {
            const e = edgeKey(faces[i], item)
            if (e.length === 0) continue
            const v = role(e)
            if (layered(v) || v.source === "adaptive") return 2
            k = 1
        }
        return k
    }

    readonly property bool shadowsOn: p["@shadows"] === true
    function stateRole(face, st) { const n = tree.stateNode[face + ":" + st]; return n !== undefined ? n : face }
    function shadowLayers(face, item) {
        const pl = p
        if (pl["@shadows"] !== true || !face) return []
        let v = undefined
        if (scopedOn && scopedNames(pl)[face + "::shadow"] === true)
            for (let it = item; it && v === undefined; it = it.parent) {
                const s = scopeName(it)
                if (s) v = pl[face + "::shadow@" + s]
            }
        if (v === undefined) v = pl[face + "::shadow"]
        return v && isList(v.layers) ? v.layers : []
    }
    function syncShadow(s) {
        const f = Shadows.declared(s)
        Shadows.sync(s, f, f.length > 0 && shadowAny(f, s))
    }
    function shadowFamily(face) {
        const m = memo.shadowFam || (memo.shadowFam = ({}))
        let f = m[face]
        if (f === undefined) {
            f = [face]
            const ss = tree.surfaces
            for (let i = 0; i < ss.length; ++i) {
                const ch = chainOf(ss[i]), at = ch.indexOf(face)
                let states = at > 0
                for (let j = 0; j < at && states; ++j) states = tree.state[ch[j]] !== ""
                if (states) f.push(ss[i])
            }
            m[face] = f
        }
        return f
    }
    function shadowSpan(face, item) {
        const pl = p, m = memo, f = shadowFamily(face)
        let scoped = false
        if (scopedOn) { const sn = scopedNames(pl); for (let i = 0; i < f.length && !scoped; ++i) scoped = sn[f[i] + "::shadow"] === true }
        if (!scoped && m.spanPal === pl && m.spanGen === paletteGen && m.span[face] !== undefined) return m.span[face]
        let d = -1
        for (let i = 0; i < f.length; ++i) {
            const ls = shadowLayers(f[i], item)
            for (let j = 0; j < ls.length; ++j)
                d = Math.max(d, ls[j].blur + ls[j].spread + Math.max(Math.abs(ls[j].dx), Math.abs(ls[j].dy)), 0)
        }
        d = d < 0 ? -1 : Math.ceil(d)
        if (!scoped) {
            if (m.spanPal !== pl || m.spanGen !== paletteGen) { m.spanPal = pl; m.spanGen = paletteGen; m.span = ({}) }
            m.span[face] = d
        }
        return d
    }
    function popupRoom(face, item) {
        if (typeof WindowCtl !== "undefined" && WindowCtl && WindowCtl.inputClipsDrawing()) return 0
        return shadowReach(face, item)
    }
    function shadowAny(face, item) { return p["@shadows"] === true && shadowSpan(face, item) >= 0 }
    function shadowReach(face, item) { return p["@shadows"] === true ? Math.max(0, shadowSpan(face, item)) : 0 }
    function edgeWidth(key, own) {
        if (key.indexOf("::edge") < 0) return own
        const pl = pal(), dep = keysGen, v = pl[key]
        const w = v !== null && typeof v === "object" && v.width !== undefined ? Number(v.width) : NaN
        return isFinite(w) ? Math.max(1, Math.min(8, Math.round(w))) : own
    }
    function scopesOf(item) {
        const out = []
        for (let it = item; it && out.length < 16; it = it.parent)
            if (scopeName(it)) out.push(scopeName(it))
        return out
    }
    function scopeName(it) {
        const s = it.themeScope
        if (s) return String(s)
        return !it.parent && String(it.objectName).indexOf("scope:") === 0 ? String(it.objectName).slice(6) : ""
    }
    function baseRole(name) {
        if (name.indexOf("::") >= 0) return "border"
        const at = name.indexOf("@")
        return at >= 0 ? name.slice(0, at) : name
    }
    function roleFrom(pal, opacities, name) {
        const base = baseRole(name)
        const ch = pal[name] !== undefined ? [name] : chainOf(base)
        let at = 0
        while (at < ch.length - 1 && pal[ch[at]] === undefined) ++at
        const v = pal[ch[at]]
        let own = opacities[name]
        if (own === undefined && base !== name) own = opacities[base]
        if (own === undefined && pal[base] === undefined) {
            const up = chainOf(base)
            for (let i = 0; i < up.length && own === undefined; ++i) {
                own = opacities[up[i]]
                if (pal[up[i]] !== undefined) break
            }
        }
        return ({
            colour: flatColour(v, roleFallback[base] || "#000000"),
            opacity: own !== undefined ? own : 1,
            source: sourceOf(v),
            blend: blendOf(v),
            amounts: adaptiveOf(v),
            params: styledOf(v),
            layers: layersOf(flatOr(v)),
        })
    }
    readonly property var memo: ({ pal: null, snPal: null, snR: -1, snK: -1, sn: ({}), rGen: -1, kGen: -1, om: null, sk: null, gen: 0, move: 0, role: ({}), ink: ({}), ent: ({}) })
    property int roleGen: 0
    onPChanged: { memo.pal = p; if (!rev) ++roleGen }
    function invalidateRoles() { ++roleGen }
    function memoGen() {
        const m = memo, rg = roleGen, kg = keysGen, om = opacityMap, sk = styledKinds
        if (m.rGen !== rg || m.kGen !== kg || m.om !== om || m.sk !== sk) {
            m.rGen = rg; m.kGen = kg; m.om = om; m.sk = sk
            ++m.gen
        }
        return m.gen
    }
    function sigOf(v) {
        if (v === null || v === undefined) return ""
        if (typeof v !== "object") return String(v)
        if (isList(v)) {
            let s = "["
            for (let i = 0; i < v.length; ++i) s += sigOf(v[i]) + ","
            return s + "]"
        }
        const t = String(v)
        if (t !== "[object Object]" && t !== "[object V4ReferenceObject]") return t
        const ks = Object.keys(v).sort()
        let s = "{"
        for (let i = 0; i < ks.length; ++i) s += ks[i] + "=" + sigOf(v[ks[i]]) + ";"
        return s + "}"
    }
    function remember(cache, name, gen, keys, v) {
        let e = cache[name]
        if (e === undefined) e = cache[name] = ({ c: counter(), gen: -1, v: -1, sig: null, val: undefined })
        follow(e.c, keys)
        e.gen = gen; e.v = e.c.v
        const sig = sigOf(v)
        if (e.sig !== sig) { e.sig = sig; e.val = v }
        return e.val
    }
    function role(name) {
        const g = memoGen(), e = memo.role[name]
        if (e !== undefined && e.c.v === e.v && e.gen === g) return e.val
        const keys = []
        return remember(memo.role, name, g, keys, roleFrom(recording(keys), opacityMap, name))
    }
    function translucent(name) { return roleColour(name).a < 0.999 }

    function roleOfEntry(v) {
        return ({ colour: flatColour(v, "#000000"), opacity: 1, source: sourceOf(v),
                  blend: blendOf(v), amounts: adaptiveOf(v), params: styledOf(v),
                  layers: layersOf(flatOr(v)) })
    }
    function roleColour(name) {
        const r = role(name)
        return Qt.rgba(r.colour.r, r.colour.g, r.colour.b, r.colour.a * r.opacity)
    }

    readonly property color window: roleColour("window")
    readonly property color page: roleColour("page")
    readonly property bool hasPage: page.a > 0.001 || layered(entryOf("page"))
    readonly property color chrome: roleColour("chrome")
    readonly property color title: roleColour("title")
    readonly property color skeleton: roleColour("skeleton")
    readonly property color menuSkeleton: roleColour("menuSkeleton")
    readonly property color panelHeader: roleColour("panelHeader")
    readonly property color button: roleColour("button")
    readonly property color buttonHover: roleColour("buttonHover")
    readonly property color buttonPress: roleColour("buttonPress")
    readonly property color closeFace: roleColour("closeFace")
    readonly property color closeFaceHover: roleColour("closeFaceHover")
    readonly property color titleButton: roleColour("titleButton")
    readonly property color titleButtonHover: roleColour("titleButtonHover")
    readonly property color titleButtonActive: roleColour("titleButtonActive")
    readonly property color titleButtonPress: roleColour("titleButtonPress")
    readonly property color closeFacePress: roleColour("closeFacePress")
    readonly property color titleButtonBorder: roleColour("titleButtonBorder")
    readonly property color titleButtonBorderHover: roleColour("titleButtonBorderHover")
    readonly property color buttonActive: roleColour("buttonActive")
    readonly property color scrubberTrack: roleColour("scrubberTrack")
    readonly property color sliderTrack: roleColour("sliderTrack")
    readonly property color sliderFill: roleColour("sliderFill")
    readonly property color sliderKnob: roleColour("sliderKnob")
    readonly property color scrubberKnob: roleColour("scrubberKnob")
    readonly property color toggleOff: roleColour("toggleOff")
    readonly property color toggleOn: roleColour("toggleOn")
    readonly property color toggleKnob: roleColour("toggleKnob")
    readonly property color checkBox: roleColour("checkBox")
    readonly property color checkBoxOn: roleColour("checkBoxOn")
    readonly property color checkBoxHover: roleColour("checkBoxHover")
    readonly property color checkBoxOnHover: roleColour("checkBoxOnHover")
    readonly property color checkBoxBorder: roleColour("checkBoxBorder")
    readonly property color checkBoxInner: roleColour("checkBoxInner")
    readonly property color menuRule: p.menuRule !== undefined ? roleColour("menuRule") : border
    readonly property color divider: p.divider !== undefined ? roleColour("divider") : border
    function wordRow(own) { return typeof ts.wordRow === "number" && ts.wordRow > 0 ? ctl(ts.wordRow) : own }
    readonly property real hairline: headerGrid ? gridRule : 1
    readonly property color scrim: roleColour("scrim")
    readonly property color badge: p.badge !== undefined ? roleColour("badge") : Qt.rgba(0, 0, 0, 0.75)
    readonly property color badgeInk: p.badgeInk !== undefined ? roleColour("badgeInk") : "#ffffff"
    readonly property color newDot: p.newDot !== undefined ? roleColour("newDot") : accent
    readonly property color player: roleColour("player")
    readonly property color panel: roleColour("panel")
    readonly property color dialog: roleColour("dialog")
    readonly property color menu: roleColour("menu")
    readonly property color card: roleColour("card")
    readonly property color input: roleColour("input")
    readonly property color hover: roleColour("hover")
    readonly property color selected: roleColour("selected")
    readonly property color cardSelected: roleColour("cardSelected")
    readonly property color cardHover: roleColour("cardHover")
    readonly property color toast: roleColour("toast")
    readonly property color scrollbar: roleColour("scrollbar")
    readonly property color tooltip: roleColour("tooltip")

    readonly property var inkRoles: tree.inks
    readonly property string inkDefault: "#e0e0e0"
    readonly property var inkEffectFallback: ({
        textOverArt: { kind: "outline", size: 1, soft: 0, dx: 0, dy: 0,
                       colour: { source: "adaptive" }, opacity: 0.85 }
    })
    function inkFrom(pal, opacities, name) {
        const base = baseRole(name)
        const ch = pal[name] !== undefined ? [name] : chainOf(base)
        let at = 0
        while (at < ch.length - 1 && pal[ch[at]] === undefined) ++at
        const v = pal[ch[at]]
        let own = opacities[name]
        if (own === undefined && base !== name) own = opacities[base]
        if (own === undefined && pal[base] === undefined) {
            const up = chainOf(base)
            for (let i = 0; i < up.length && own === undefined; ++i) {
                own = opacities[up[i]]
                if (pal[up[i]] !== undefined) break
            }
        }
        const fb = inkEffectFallback[base] !== undefined
                 ? effectOf({ effect: inkEffectFallback[base] }) : undefined
        return ({
            colour: flatColour(v, roleFallback[base] || inkDefault),
            opacity: own !== undefined ? own : 1,
            source: sourceOf(v),
            blend: blendOf(v),
            amounts: adaptiveOf(v),
            params: styledOf(v),
            effect: effectOf(v, fb),
            layers: layersOf(v),
        })
    }
    readonly property bool selectionInked: (p, p.textDimOnSelected !== undefined || !Qt.colorEqual(textOnSelected, text))
    function selInk(ink, on) {
        if (!on) return ink
        if (ink === "text") return "textOnSelected"
        if (ink === "textDim" || (ink === "textSoft" && selectionInked)) return "textDimOnSelected"
        return ink
    }
    readonly property bool buttonInked: (p, p.textDimOnButton !== undefined || !Qt.colorEqual(textOnButton, text))
    function btnInk(ink, on) {
        if (on === false) return ink
        if (ink === "text") return "textOnButton"
        if (ink === "textDim" || (ink === "textSoft" && buttonInked)) return "textDimOnButton"
        return ink
    }
    function inkRole(name) {
        const g = memoGen(), e = memo.ink[name]
        if (e !== undefined && e.c.v === e.v && e.gen === g) return e.val
        const keys = []
        return remember(memo.ink, name, g, keys, inkFrom(recording(keys), opacityMap, name))
    }
    function inkEffectColour(name) {
        const r = inkRole(name)
        const c = r.source === "adaptive" ? adapt(roleColour("card"), r.amounts) : r.colour
        return effectColour(r.effect, c)
    }
    function inkColour(name) {
        const r = inkRole(name)
        const c = r.source === "adaptive" ? adapt(roleColour("card"), r.amounts) : r.colour
        return Qt.rgba(c.r, c.g, c.b, c.a * r.opacity)
    }

    function adapt(c, a) {
        const hue = a.x, lum = a.y, sat = a.z
        const k = 0.57735027
        const ca = Math.cos(hue * Math.PI), sa = Math.sin(hue * Math.PI)
        const dot = k * (c.r + c.g + c.b)
        const cl = (x) => Math.max(0, Math.min(1, x))
        let r = cl(c.r * ca + (k * c.b - k * c.g) * sa + k * dot * (1 - ca))
        let g = cl(c.g * ca + (k * c.r - k * c.b) * sa + k * dot * (1 - ca))
        let b = cl(c.b * ca + (k * c.g - k * c.r) * sa + k * dot * (1 - ca))
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b)
        let h = 0, sl = 0
        const l = (mx + mn) / 2, d = mx - mn
        if (d > 1e-5) {
            sl = l < 0.5 ? d / (mx + mn) : d / (2 - mx - mn)
            if (mx === r) h = (g - b) / d + (g < b ? 6 : 0)
            else if (mx === g) h = (b - r) / d + 2
            else h = (r - g) / d + 4
            h /= 6
        }
        sl = cl(sl * (1 + sat))
        const flip = l > 0.5 ? (1 - l) * (1 - l) : 1 - l * l
        const L2 = lum < 0 ? l + (1 - 2 * l) * (-lum) : l + (flip - l) * lum
        if (sl < 1e-5) return Qt.rgba(L2, L2, L2, c.a)
        const q = L2 < 0.5 ? L2 * (1 + sl) : L2 + sl - L2 * sl
        const p = 2 * L2 - q
        const h2 = (pp, qq, t) => {
            if (t < 0) t += 1
            if (t > 1) t -= 1
            if (t < 1 / 6) return pp + (qq - pp) * 6 * t
            if (t < 0.5) return qq
            if (t < 2 / 3) return pp + (qq - pp) * (2 / 3 - t) * 6
            return pp
        }
        return Qt.rgba(cl(h2(p, q, h + 1 / 3)), cl(h2(p, q, h)), cl(h2(p, q, h - 1 / 3)), c.a)
    }
    readonly property color text: inkColour("text")
    readonly property color textSoft: inkColour("textSoft")
    readonly property color textDim: inkColour("textDim")
    readonly property color textFaint: inkColour("textFaint")
    readonly property color textOverArt: inkColour("textOverArt")
    readonly property color control: inkColour("control")
    readonly property color controlOff: inkColour("controlOff")
    readonly property color controlHover: inkColour("controlHover")
    readonly property color checkMark: inkColour("checkMark")
    readonly property color textOnAccent: inkColour("textOnAccent")
    readonly property color textOnPrimary: inkColour("textOnPrimary")
    readonly property color textOnSelected: inkColour("textOnSelected")
    readonly property color textDimOnSelected: inkColour("textDimOnSelected")
    readonly property color textOnButton: inkColour("textOnButton")
    readonly property color textDimOnButton: inkColour("textDimOnButton")
    readonly property color textOnActive: inkColour("textOnActive")
    readonly property color textOnHover: inkColour("textOnHover")
    readonly property color textOnTitle: inkColour("textOnTitle")
    readonly property color close: inkColour("close")
    readonly property color closeHover: inkColour("closeHover")
    readonly property color titleGlyph: inkColour("titleGlyph")
    readonly property color titleGlyphHover: inkColour("titleGlyphHover")
    readonly property color titleGlyphActive: inkColour("titleGlyphActive")
    readonly property color highlight: inkColour("highlight")
    readonly property color link: inkColour("link")
    readonly property color markInk: inkColour("markInk")
    readonly property color lyricCurrent: inkColour("lyricCurrent")
    readonly property color lyricRest: inkColour("lyricRest")

    readonly property color accent: colorOf(p.accent, "#cc3333")
    function onFill(fill) {
        const q = Qt.color(fill)
        return (0.299 * q.r + 0.587 * q.g + 0.114 * q.b) > 0.5 ? "#000000" : "#ffffff"
    }
    readonly property color accentHover: colorOf(p.accentHover, "#dd4444")
    readonly property color scrubber: roleColour("scrubber")
    readonly property color graph: roleColour("graph")
    readonly property color tabLine: roleColour("tabLine")
    readonly property color border: colorOf(p.border, "#2a2a2a")
    readonly property color borderStrong: colorOf(p.borderStrong, "#444444")
    readonly property color danger: colorOf(p.danger, "#e05252")

    readonly property bool squared: ts.cornerStyle === "squared"
    readonly property var radiusKinds: ({ card: "large", button: "medium", iconButton: "medium", input: "medium",
                                          menu: "medium", menuItem: "small", dialog: "large", tooltip: "medium",
                                          toast: "medium", tab: "medium", chip: "full", row: "medium", badge: 2,
                                          playerFloat: "large", popover: "medium", settingsRow: "medium" })
    readonly property string radiiKey: JSON.stringify(radiiOf(ts.radii, squared))
    readonly property var radii: JSON.parse(radiiKey)
    function radiiOf(set, sq) {
        const own = set && typeof set === "object" ? set : ({})
        const px = v => typeof v === "number" && isFinite(v) ? Math.min(32, Math.max(0, v)) : undefined
        const out = { small: px(own.small) ?? 2, medium: px(own.medium) ?? 4, large: px(own.large) ?? 8 }
        const value = v => v === "full" ? -1 : (v === "small" || v === "medium" || v === "large") ? out[v] : px(v)
        for (const k in radiusKinds) out[k] = value(own[k]) ?? value(radiusKinds[k])
        if (sq) for (const k in out) if (k !== "badge" || own.badge !== undefined) out[k] = 0
        return out
    }
    readonly property real radiusSm: radii.small
    readonly property real radiusMd: radii.medium
    readonly property real radiusLg: radii.large
    function pill(r) { return squared ? 0 : r }

    readonly property string fontRequested: ts.font || "Red Hat Display"
    readonly property bool fontMissing:
        typeof ThemeBackend !== "undefined" && !ThemeBackend.hasFont(fontRequested)
    readonly property string fontFamily:
        typeof ThemeBackend !== "undefined" ? ThemeBackend.resolveFont(fontRequested)
                                            : fontRequested.split(",")[0].trim()
    readonly property real fontScale: ts.fontScale || 1
    readonly property real uiScale: ts.uiScale || 1
    function fs(base, step) {
        const r = typeOn ? typeRamp : null
        if (r && r.on) {
            const own = step ? r.sizes[step] : undefined
            if (own !== undefined) return Math.round(own * uiScale * fontScale)
            base += r.shift[bucketOf(base)]
        }
        return Math.round(base * uiScale * fontScale)
    }

    readonly property FontMetrics fmCur: FontMetrics {
        font.family: Theme.fontFamily
        font.pixelSize: Math.max(1, Math.round(12 * Theme.fontScale)) }
    readonly property FontMetrics fmRef: FontMetrics {
        font.family: "Red Hat Display"; font.pixelSize: 12 }
    readonly property real spScale: Math.max(
        1, fmRef.height > 0 ? fmCur.height / fmRef.height : fontScale)
    function sp(base) { return Math.round(base * uiScale * spScale) }
    function lineH(base, step) {
        const px = fs(base, step)
        return Math.ceil(px * (fmCur.font.pixelSize > 0 && fmCur.height > 0 ? fmCur.height / fmCur.font.pixelSize : 1.35))
    }

    readonly property real spacingScale: ts.spacingScale || 1
    readonly property real controlScale: ts.controlScale || 1
    readonly property real artScale: ts.artScale || 1
    readonly property real barScale: ts.barScale || 1

    function gap(base) { return Math.round(base * uiScale * spacingScale) }
    function ctl(base) { return Math.round(base * uiScale * controlScale) }
    function art(base) { return Math.round(base * uiScale * artScale) }
    function bar(base) { return Math.round(base * uiScale * barScale) }
    readonly property int weightBase: Math.min(900, Math.max(100, Number(ts.fontWeight) || 400))
    readonly property int weightMedium: Math.min(900, weightBase + 100)
    readonly property int weightBold: Math.min(900, weightBase + 200)
    readonly property int tabActiveWeight: Number(ts.tabActiveWeight) > 0 ? Math.min(900, Math.max(100, Number(ts.tabActiveWeight))) : weightMedium
    readonly property real titleFontSize: ts.titleFontSize !== undefined ? Number(ts.titleFontSize) : 12
    readonly property int titleWeight: Number(ts.titleFontWeight) > 0 ? Number(ts.titleFontWeight) : weightMedium

    readonly property var typeBuckets: [["caption", 11, 10], ["small", 12, 11], ["body", 14, 12], ["bodyLarge", 16, 14],
                                        ["subtitle", 20, 16], ["title", 28, 20], ["display", Infinity, 32]]
    readonly property var typeElements: ({ label: 11, cardTitle: 10, cardMeta: 9, rowTitle: 13, rowMeta: 11,
                                           heading: 16, npTitle: 19, npArtist: 14, barTitle: 13, barArtist: 11,
                                           settingsLabel: 13, pageTitle: 20, shelfTitle: 15, barTime: 11,
                                           windowTitle: 12, placeholder: 13, account: 12, sectionLabel: 10 })
    function bucketOf(n) {
        let i = 0
        while (n >= typeBuckets[i][1]) ++i
        return i
    }
    readonly property string typeRampKey: {
        const r = ts.typeRamp && typeof ts.typeRamp === "object" ? ts.typeRamp : null
        const c = ts.textCase && typeof ts.textCase === "object" ? ts.textCase : null
        return r || c ? JSON.stringify({ r: r, c: c }) : ""
    }
    readonly property var typeRamp: typeRampOf(typeRampKey)
    readonly property bool typeOn: typeRampKey.length > 0
    readonly property var typeStepNone: ({ own: 0, ref: 1, line: 0, weight: 0, tracking: 0, caps: Font.MixedCase })
    readonly property var typeContent: ({ cardTitle: true, cardMeta: true, rowTitle: true, rowMeta: true,
                                          npTitle: true, npArtist: true, barTitle: true, barArtist: true })
    readonly property int labelCaps: typeOn && typeRamp.on ? typeRamp.labelCaps : Font.MixedCase
    readonly property int contentCaps: typeOn && typeRamp.on ? typeRamp.contentCaps : Font.MixedCase
    readonly property bool caseOn: labelCaps !== Font.MixedCase || contentCaps !== Font.MixedCase
    function typeRampOf(key) {
        const both = key.length ? JSON.parse(key) : null
        if (!both || typeof both !== "object") return { on: false, shift: [], sizes: ({}), buckets: [], elements: ({}), memo: ({}),
                                                         labelCaps: Font.MixedCase, contentCaps: Font.MixedCase, none: typeStepNone }
        const own = both.r && typeof both.r === "object" ? both.r : ({})
        const tc = both.c && typeof both.c === "object" ? both.c : ({})
        const num = (v, lo, hi) => typeof v === "number" && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined
        const caps = { none: Font.MixedCase, upper: Font.AllUppercase, smallcaps: Font.SmallCaps, title: Font.Capitalize }
        const labelCaps = caps[tc.labels] ?? Font.MixedCase, contentCaps = caps[tc.content] ?? Font.MixedCase
        const fields = o => !o || typeof o !== "object" ? ({})
            : { size: num(o.size, 6, 120), line: num(o.line, 0, 160), weight: o.weight === 0 ? 0 : num(o.weight, 100, 900),
                tracking: num(o.tracking, -2, 4), caps: caps[o["case"]] }
        const buckets = typeBuckets.map(b => fields(own[b[0]]))
        const shift = buckets.map((b, i) => b.size !== undefined ? b.size - typeBuckets[i][2] : 0)
        const elements = ({}), sizes = ({})
        for (const name in typeElements) {
            elements[name] = fields(own[name])
            if (elements[name].size !== undefined) sizes[name] = elements[name].size
        }
        return { on: true, shift: shift, sizes: sizes, buckets: buckets, elements: elements, memo: ({}),
                 labelCaps: labelCaps, contentCaps: contentCaps,
                 none: { own: 0, ref: 1, line: 0, weight: 0, tracking: 0, caps: labelCaps } }
    }
    function step(key) {
        const r = typeOn ? typeRamp : null
        if (!r || !r.on) return typeStepNone
        let e = r.memo[key]
        if (e) return e
        const at = key.indexOf("@"), name = at < 0 ? key : key.slice(0, at)
        const el = r.elements[name]
        if (!el || (typeExplicit[name] && !stepSet(name))) return r.none
        const lit = at < 0 ? typeElements[name] : Number(key.slice(at + 1))
        const bi = bucketOf(lit), b = r.buckets[bi]
        const pick = (f, d) => el[f] ?? b[f] ?? d
        e = { own: el.size ?? 0, ref: el.size ?? lit + r.shift[bi], line: pick("line", 0), weight: pick("weight", 0),
              tracking: pick("tracking", 0), caps: pick("caps", typeContent[name] ? r.contentCaps : r.labelCaps) }
        r.memo[key] = e
        return e
    }
    function sizeBase(v) {
        if (typeof v === "number") return v
        for (const b of typeBuckets) if (b[0] === v) return b[2]
        return 0
    }
    function sizePx(v) {
        if (typeof v === "number") return v
        for (let i = 0; i < typeBuckets.length; ++i)
            if (typeBuckets[i][0] === v) return typeBuckets[i][2] + (typeOn && typeRamp.on ? typeRamp.shift[i] : 0)
        return 0
    }
    readonly property var typeExplicit: ({ account: true })
    function stepSet(name) {
        const e = typeOn && typeRamp.on ? typeRamp.elements[name] : null
        return !!e && Object.keys(e).some(k => e[k] !== undefined)
    }
    function fw(w, key) { if (!typeOn) return w; const e = step(key); return e.weight > 0 ? e.weight : w }
    readonly property var typeWeightless: ({ cardMeta: true, rowMeta: true, account: true })
    function applyStep(t, name, ownLine, ownMode, holder) {
        if (!name.length) return
        const first = holder.stepPx === 0
        holder.stepPx = fontPx(t.font)
        t.font.capitalization = Qt.binding(() => step(name).caps)
        t.font.letterSpacing = Qt.binding(() => stepTracking(name, holder.stepPx))
        t.lineHeightMode = Qt.binding(() => step(name).line > 0 ? Text.FixedHeight
                                            : ownMode ? ownMode() : Text.ProportionalHeight)
        t.lineHeight = Qt.binding(() => step(name).line > 0 ? stepLine(name, t.font.pixelSize) : ownLine())
        if (typeWeightless[name.split("@")[0]]) t.font.weight = Qt.binding(() => fw(Font.Normal, name))
        if (first) stepInit(t, holder)
    }
    function labelCapsOf(t) {
        if (capCentre && labelCaps === Font.AllUppercase && t.stepPx === 0) {
            capPending.push(t)
            if (capPending.length === 1) Qt.callLater(capDrain)
        }
        return labelCaps
    }
    property var capPending: []
    function capDrain() {
        const q = capPending
        capPending = []
        for (const t of q) try { if (t.stepPx === 0) stepInit(t, t) } catch (e) {}
    }
    function fontPx(f) { return f.pixelSize > 0 ? f.pixelSize : f.pointSize * 4 / 3 }
    function stepInit(t, holder) {
        holder.stepPx = fontPx(t.font)
        t.fontChanged.connect(() => { holder.stepPx = fontPx(t.font) })
        if (holder.capCentreOff === true) return
        const centre = () => {
            try {
                const d = capShift(t, holder.step)
                if (t.topPadding !== d) { t.bottomPadding = -d; t.topPadding = d }
            } catch (e) {}
        }
        const later = () => Qt.callLater(centre)
        for (const s of [t.heightChanged, t.yChanged, t.textChanged, t.fontChanged, t.lineHeightChanged, t.lineHeightModeChanged, t.lineCountChanged,
                         t.verticalAlignmentChanged, t.wrapModeChanged, capCentreChanged, typeRampChanged])
            s.connect(t, later)
        if (t.parent) t.parent.heightChanged.connect(t, later)
        later()
    }
    readonly property bool capCentre: ts.capCentre === true || ts.capCentre === "caps" || ts.capCentre === "all"
    readonly property bool capCentreAll: ts.capCentre === "all"
    function inkShift(t) {
        if (!capCentreAll || !t || t.height <= 0) return 0
        const px = fontPx(t.font), f = capFace(t.font.family, t.font.weight)
        const top = t.topPadding || 0, h = t.height - top - (t.bottomPadding || 0)
        const d = h / 2 - (t.baselineOffset - top - f.cap * px / 2)
        const r = GridUi.dpr > 0 ? GridUi.dpr : 1
        return Math.round(d * r) / r
    }
    function lineDrop(t) {
        if (!t || !t.text || !capScripts.test(t.text)) return 0
        const d = t.baselineOffset - (t.topPadding || 0) - capFace(t.font.family, t.font.weight).ascent * fontPx(t.font)
        const r = GridUi.dpr > 0 ? GridUi.dpr : 1
        return d < 0.5 ? 0 : Math.round(d * r) / r
    }
    property var capFaces: ({})
    property var inkLeads: ({})
    function inkLead(text, family, weight, px) {
        if (!text || !text.length) return 0
        const key = family + "|" + weight + "|" + text.charAt(0)
        let l = inkLeads[key]
        if (l === undefined) l = inkLeads[key] = probeFace(family, weight).tightBoundingRect(text.charAt(0)).x / 1000
        return l * px
    }
    property var inkTrails: ({})
    function inkTrail(text, family, weight, px) {
        if (!text || !text.length) return 0
        const ch = text.charAt(text.length - 1), key = family + "|" + weight + "|" + ch
        let t = inkTrails[key]
        if (t === undefined) {
            const p = probeFace(family, weight), r = p.tightBoundingRect(ch)
            t = inkTrails[key] = (p.advanceWidth(ch) - r.x - r.width) / 1000
        }
        return t * px
    }
    property var faceProbes: ({})
    function probeFace(family, weight) {
        const key = family + "|" + weight
        let p = faceProbes[key]
        if (!p) p = faceProbes[key] = faceProbeKind.createObject(themeRoot, { font: Qt.font({ family: family, weight: weight, pixelSize: 1000, hintingPreference: Font.PreferNoHinting }) })
        return p
    }
    readonly property Component faceProbeKind: Component { FontMetrics {} }
    function capFace(family, weight) {
        const key = family + "|" + weight
        let f = capFaces[key]
        if (f) return f
        const p = probeFace(family, weight)
        f = { ascent: p.ascent / 1000, descent: p.descent / 1000, cap: -p.tightBoundingRect("H").y / 1000 }
        capFaces[key] = f
        return f
    }
    readonly property var capLetters: /[A-Za-z\u00c0-\u024f]/
    readonly property var capScripts: /[^\u0000-\u024f\u2000-\u206f\u20a0-\u20cf\u2100-\u214f]/
    function capShift(t, name) {
        if (!capCentre || (name ? step(name).caps : t.font.capitalization) !== Font.AllUppercase) return 0
        const txt = t.text
        if (!txt || capScripts.test(txt) || txt.indexOf("\n") >= 0 || t.lineCount > 1) return 0
        if (!capLetters.test(txt)) return 0
        const px = t.font.pixelSize > 0 ? t.font.pixelSize : t.font.pointSize * 4 / 3
        const f = capFace(t.font.family, t.font.weight)
        const h = t.height - t.topPadding - t.bottomPadding
        if (h <= 0) return 0
        const base = t.baselineOffset - t.topPadding
        const p = t.parent, y = t.y
        const mid = p && p.height > 0 && Math.abs(y + t.height / 2 - p.height / 2) <= 0.51 ? p.height / 2 - y : h / 2
        const want = mid + f.cap * px / 2
        const d = (GridUi.dpr > 0 ? GridUi.dpr : 1)
        return Math.round((y + want) * d) / d - y - base
    }
    function stepTracking(name, px) { const e = step(name); return e.tracking * px / e.ref }
    function linePx(font, k) { return typeof ThemeBackend !== "undefined" && typeof ThemeBackend.lineHeight === "function" ? ThemeBackend.lineHeight(font) * k : 0 }
    function stepLine(name, px) { const e = step(name); return e.line > 0 ? Math.round(e.line * px / e.ref) : 0 }
    readonly property bool tabularFigures: ts.tabularFigures === true
    readonly property var figures: tabularFigures ? ({ tnum: 1 }) : ({})
    readonly property string inputFocusStyle: ts.inputFocus === "underline" || ts.inputFocus === "ring" ? ts.inputFocus : "edge"

    readonly property real hoverOpacity: ts.hoverOpacity !== undefined ? ts.hoverOpacity : 0.3
    readonly property string fadeMode: ts.fadeMode || "off"
    readonly property string miniFadeMode: ts.miniFadeMode || "off"
    readonly property bool headerCombined: ts.header === "combined"
    function headerCanCombine(availableWidth, tabsWidth) {
        return headerCombined && availableWidth >= tabsWidth + sp(160) + iconBtn + gap(4)
            + inset("header", "left") + inset("header", "right")
    }
    readonly property bool inputSelects: ts.inputSelects === true || ts.inputSelects === "on"
    readonly property string pressStyle: ts.buttonPress || "none"
    function faceOf(kind, hovered, pressed, active, disabled, focused) {
        if (kind === "close") return pressed && pressStyle !== "none" ? "closeFacePress" : (hovered ? "closeFaceHover" : "closeFace")
        if (kind === "title") {
            if (pressed === true && pressStyle !== "none") return "titleButtonPress"
            if (active === true) return "titleButtonActive"
            return hovered ? "titleButtonHover" : "titleButton"
        }
        if (kind === "tab" && disabled !== true) {
            if (pressed === true && pressStyle !== "none") return active === true ? "tabFaceActivePress" : "tabFacePress"
            if (active === true) return hovered ? "tabFaceActiveHover" : "tabFaceActive"
            if (hovered) return "tabFaceHover"
            return focused === true ? "tabFaceFocus" : "tabFace"
        }
        if (kind === "icon" && disabled !== true) {
            if (pressed === true && pressStyle !== "none") return active === true ? "iconFaceActivePress" : "iconFacePress"
            if (active === true) return hovered ? "iconFaceActiveHover" : "iconFaceActive"
            if (hovered) return "iconFaceHover"
            if (focused !== true) return "iconFace"
        }
        if (kind === "round" && disabled === true) return "roundFaceDisabled"
        if (kind === "round" && focused !== true) {
            if (pressed === true && pressStyle !== "none") return "roundFacePress"
            return hovered ? "roundFaceHover" : "roundFace"
        }
        if (kind === "round" && !(pressed === true && pressStyle !== "none") && active !== true && !hovered) return "roundFaceFocus"
        if (kind === "primary") {
            if (pressed === true && hovered && pressStyle !== "none") return "primaryFacePress"
            return hovered ? "primaryFaceHover" : focused === true ? "primaryFaceFocus" : "primaryFace"
        }
        if (kind === "accent") return hovered ? "accentHover" : "accent"
        if (kind === "select" && inputSelects) return disabled === true ? "input" : hovered ? "hover" : "input"
        if (disabled === true) return "buttonDisabled"
        if (pressed === true && pressStyle !== "none") return "buttonPress"
        if (active === true) return hovered ? "buttonActiveHover" : "buttonActive"
        if (hovered) return "buttonHover"
        return focused === true ? "buttonFocus" : "button"
    }
    function picture(src, dpr) {
        const s = src ? String(src) : ""
        if (/^[a-z][a-z0-9+.-]+:/i.test(s) && !/^(file|qrc|data|image):/i.test(s)) return ""
        if (!s.length || typeof ThemeBackend === "undefined" || ThemeBackend === null
            || typeof ThemeBackend.picture !== "function") return s
        return ThemeBackend.picture(s, dpr)
    }
    function pressShift(pressed) { return pressed === true && pressStyle === "sink" ? 1 : 0 }
    readonly property string titleButtons: ts.titleButtons || "bare"
    readonly property string windowButtons: ts.windowButtons || titleButtons
    readonly property var windowButtonWords: ts.windowButtonWords && typeof ts.windowButtonWords === "object" ? ts.windowButtonWords : ({})
    function windowWord(key, fallback) {
        const w = windowButtonWords[key]
        return typeof w === "string" && w.length > 0 ? w : fallback
    }
    readonly property string lockStyle: ts.lockStyle || "glyph"
    readonly property string lockPlace: ts.lockPlace || "centre"
    readonly property string popupFrame: ts.popupFrame || "card"
    readonly property string toolButtons: ts.toolButtons || "bare"
    readonly property string transportButtons: ts.transportButtons || "bare"
    readonly property string pageActions: ts.pageActions === "primary" ? "primary" : "secondary"
    readonly property bool linkButtons: ts.pushButtons === "link"
    readonly property bool wordSelects: ts.selects === "word"
    readonly property bool listMenus: ts.menuRows === "list"
    readonly property bool menuRules: ts.menuRules !== false
    readonly property string emptyPlace: ts.emptyText && (ts.emptyText.place === "start" || ts.emptyText.place === "band") ? ts.emptyText.place : ""
    readonly property string emptyInk: ts.emptyText && typeof ts.emptyText.ink === "string" ? ts.emptyText.ink : ""
    readonly property bool overflowCut: ts.overflowEdge === "cut"
    readonly property bool overflowDither: ts.overflowEdge === "dither"
    readonly property bool wordInvert: ts.wordHover === "invert"
    readonly property bool wordDragAcross: ts.wordDrag === "horizontal"
    readonly property bool bareSearch: ts.searchFields === "bare"
    readonly property real tabGap: ts.tabGap !== undefined ? Number(ts.tabGap) : 2
    readonly property string tabSeparator: sepOf(ts.tabSeparator)
    readonly property string chipSeparator: sepOf(ts.chipSeparator)
    function sepOf(v) { return v === "|" || v === "/" ? v : "none" }
    readonly property real pageTabGap: ts.pageTabGap !== undefined && Number(ts.pageTabGap) >= 0 ? Number(ts.pageTabGap) : tabGap
    readonly property real tabHeight: ts.tabHeight !== undefined ? Number(ts.tabHeight) : 22
    property var ownKeys: typeof ThemeBackend !== "undefined" ? ThemeBackend.ownSettingKeys : ({})
    readonly property real tabTrackPad: ts.tabTrackPad !== undefined ? Number(ts.tabTrackPad) : 4
    readonly property var tabPad: ts.tabPad !== undefined ? ts.tabPad : -1
    function tabPadOf(side, own) {
        const t = tabPad
        const v = typeof t === "number" ? t : t && t[side] !== undefined ? Number(t[side]) : -1
        return v >= 0 ? v : own
    }
    readonly property string rowEdge: ts.rowEdge || "bottom"
    readonly property real rowEdgeWidth: ts.rowEdgeWidth !== undefined ? Number(ts.rowEdgeWidth) : 1
    readonly property int pageHeaderAir: {
        const t = inset("pageHeader", "top"), b = inset("pageHeader", "bottom"), f = Math.round(3 * uiScale)
        return Math.max(f, Math.min(Math.round((t + b) / 2), Math.min(t, b) + f))
    }
    readonly property real underTabs: typeof ts.underTabs === "number" && ts.underTabs >= 0 ? ts.underTabs * uiScale : -1
    property real tabsAirBelow: 0
    property real tabsPageGap: 0
    function underTabsY(air) { return underTabs < 0 ? pageHeaderAir : Math.max(-air - tabsPageGap, Math.round((underTabs - tabsAirBelow - air) * (GridUi.dpr || 1)) / (GridUi.dpr || 1)) }
    function wordInk(family, weight, px) {
        const key = family + "|" + weight
        let k = wordInks[key]
        if (!k) {
            const p = probeFace(family, weight)
            const up = p.tightBoundingRect("Hbdfhklt"), down = p.tightBoundingRect("gjpqy")
            k = wordInks[key] = { above: -up.y / 1000, below: Math.max(down.y + down.height, p.underlinePosition + p.lineWidth) / 1000 }
        }
        return { above: k.above * px, below: k.below * px }
    }
    property var wordInks: ({})
    function wordBaseline(h, family, weight, px) {
        const f = capFace(family, weight)
        return (h - (f.ascent + f.descent) * px) / 2 + f.ascent * px
    }
    function wordAirAbove(h, family, weight, px) { return wordBaseline(h, family, weight, px) - wordInk(family, weight, px).above }
    readonly property real buttonGap: ts.buttonGap !== undefined ? Number(ts.buttonGap) : 2
    readonly property bool edgeMerge: ts.edgeMerge === true
    function stripGap(own, face) { return edgeMerge && own === 0 ? -lineW(edgeWidth(face + "::edge", 1)) : own }
    function lineW(w) { return headerGrid && w === 1 ? gridRule : w }
    function chipGap(own) { return edgeMerge && chipSeparator === "none" ? -lineW(edgeWidth("tabFace::edge", 1)) : own }
    readonly property real cardGap: ts.cardGap !== undefined && Number(ts.cardGap) >= 0 ? Number(ts.cardGap) : -1
    readonly property real cardMerge: edgeMerge && cardGap === 0 ? lineW(edgeWidth("card::edge", 1)) : 0
    readonly property real cardPadL: cardGap < 0 ? gap(4) : Math.floor(cardGap / 2)
    readonly property real cardPadR: cardGap < 0 ? gap(4) : cardGap - Math.floor(cardGap / 2) - cardMerge
    readonly property real cardPadB: cardGap < 0 ? gap(8) : cardGap - cardMerge
    function cardSpace(own) { return cardGap < 0 ? own : cardGap - cardMerge }
    readonly property var mediaTargets: ["art", "channels", "video", "visualizer"]
    readonly property var mediaOnDefault: ["art", "channels", "video", "visualizer"]
    function mediaOnOf(mf) {
        if (!mf || !isList(mf.on)) return mediaOnDefault
        const on = Array.prototype.slice.call(mf.on)
        if (mf.onv === undefined && on.length === 3 && ["art", "channels", "video"].every(t => on.indexOf(t) >= 0)) return mediaOnDefault
        return on
    }
    function mediaOwnKey(target) { return "mediaFilter" + target.charAt(0).toUpperCase() + target.slice(1) }
    function mediaStackOf(v) {
        if (v === null || v === undefined) return []
        const raw = typeof v === "object" && v.layers !== undefined ? v.layers : v
        const list = isList(raw) ? raw : [raw]
        const out = []
        for (let i = 0; i < list.length; ++i) if (isFilter(sourceOf(list[i]))) out.push(list[i])
        return out
    }
    property var mediaLive: null
    function mediaSetting(k, saved) { return !saved && mediaLive !== null && mediaLive.hasOwnProperty(k) ? mediaLive[k] : ts[k] }
    function previewMedia(k, v) {
        if (mediaLive === null) { mediaArtHeld = mediaArtCode; mediaChannelsHeld = mediaChannelsCode }
        const o = Object.assign({}, mediaLive || ({})); o[k] = v
        mediaLive = o; mediaHold = true; mediaHoldEnd.stop()
        mediaShowCodes()
    }
    function endMediaPreview() {
        mediaLive = null
        mediaShowTick.stop(); mediaShowReady = true; mediaShowDue = false
        mediaHoldEnd.restart()
    }
    readonly property bool mediaPreviewing: mediaLive !== null
    property bool mediaHold: false
    readonly property Timer mediaHoldEnd: Timer { interval: 2000; onTriggered: Theme.mediaHold = false }
    function mediaShared(saved) {
        const mf = mediaSetting("mediaFilter", saved)
        if (mf !== undefined && mf !== null) return mf
        if (ts.artTone === "grey") return { layers: [{ source: "grey" }] }
        if (ts.artTone === "tint")
            return { layers: [{ source: "tint", params: { dark: ts.artDark || "text", light: ts.artLight || "window" } }] }
        return null
    }
    function mediaLayers(target, saved) {
        const own = mediaSetting(mediaOwnKey(target), saved)
        if (own !== undefined && own !== null) return mediaStackOf(own)
        const mf = mediaShared(saved)
        if (!mf) return []
        const on = mediaOnOf(mf)
        return on.indexOf(target) >= 0 ? mediaStackOf(mf) : []
    }
    function tintEndColour(v, fallback, written) {
        const drawn = (c) => written ? c : drawnColour(c)
        if (v === undefined || v === null || v === "") return roleColour(fallback)
        if (typeof v === "string") return v.charAt(0) === "#" || isSystem(v) ? drawn(colorOf(v, "#000000")) : roleColour(v)
        if (typeof v.kind === "string") return roleColour(v.kind)
        if (v.tint && typeof ThemeBackend !== "undefined" && typeof ThemeBackend.tintColour === "function") {
            const dep = ThemeBackend.revision, dep2 = p
            return drawn(Qt.color(ThemeBackend.tintColour(v.tint, 1)))
        }
        return drawn(colorOf(v, "#000000"))
    }
    function drawnColour(c) {
        if (typeof ThemeBackend === "undefined" || !ThemeBackend.drawnColour) return c
        const dep = ThemeBackend.revision, dep2 = p
        return Qt.color(ThemeBackend.drawnColour(c.toString()))
    }
    function tintEnds(params) {
        const p = params && params.own && typeof params.own === "object" ? params.own : (params || ({}))
        const a = tintEndColour(p.dark, "text"), b = tintEndColour(p.light, "window")
        const lum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b
        return lum(a) <= lum(b) ? [a, b] : [b, a]
    }
    function paletteColours(params, written, slots) {
        const p = params && params.own && typeof params.own === "object" ? params.own : (params || ({}))
        const n = Math.max(2, Math.min(16, Math.round(p.count !== undefined ? parseFloat(p.count) : 4)))
        const pal = isList(p.pal) ? p.pal : []
        const set = (i) => i < pal.length && pal[i] !== undefined && pal[i] !== null && pal[i] !== ""
        let picked = 0
        for (let i = 0; i < n; ++i) if (set(i)) ++picked
        if (picked >= 2 || p.palv === 2) {
            const own = []
            for (let i = 0; i < n; ++i) {
                if (set(i)) own.push(tintEndColour(pal[i], "text", written))
                else if (slots) own.push(null)
            }
            return own
        }
        const a = tintEndColour(set(0) ? pal[0] : undefined, "text", written), b = tintEndColour(set(n - 1) ? pal[n - 1] : undefined, "window", written)
        const la = oklab(a), lb = oklab(b), out = []
        for (let i = 0; i < n; ++i) {
            if (set(i)) { out.push(tintEndColour(pal[i], "text", written)); continue }
            const t = i / (n - 1)
            out.push(fromOklab([la[0] + (lb[0] - la[0]) * t, la[1] + (lb[1] - la[1]) * t, la[2] + (lb[2] - la[2]) * t]))
        }
        return out
    }
    function srgbToLinear(v) { return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) }
    function linearToSrgb(v) { return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(Math.max(v, 0), 1 / 2.4) - 0.055 }
    function oklab(c) {
        const r = srgbToLinear(c.r), g = srgbToLinear(c.g), b = srgbToLinear(c.b)
        const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
        const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
        const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
        return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
                1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
                0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s]
    }
    function fromOklab(L) {
        const l = Math.pow(L[0] + 0.3963377774 * L[1] + 0.2158037573 * L[2], 3)
        const m = Math.pow(L[0] - 0.1055613458 * L[1] - 0.0638541728 * L[2], 3)
        const s = Math.pow(L[0] - 0.0894841775 * L[1] - 1.2914855480 * L[2], 3)
        const c = (v) => Math.max(0, Math.min(1, linearToSrgb(v)))
        return Qt.rgba(c(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
                       c(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
                       c(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s), 1)
    }
    function filterColours(kind, params, written, slots) {
        const p = params && params.own && typeof params.own === "object" ? params.own : (params || ({}))
        const opt = (k, d) => p[k] !== undefined ? parseFloat(p[k]) : d
        if (kind === "palette") return paletteColours(p, written, slots)
        if (kind === "tint") return tintStops(p, written)
        if (kind === "depth") { const s = depthSet(p); return s.colours ? s.colours.map(h => Qt.color(h)) : [] }
        if (kind === "dither" && isList(p.depthPal)) return p.depthPal.map(h => Qt.color(h))
        if (kind === "posterize" && Math.round(opt("style", 0)) === 3) return paletteColours({ count: opt("count", 4), pal: p.pal, palv: p.palv }, written, slots)
        if (kind === "dither" && Math.round(opt("set", 0)) === 1) return paletteColours({ count: opt("levels", 2), pal: p.pal, palv: p.palv }, written, slots)
        return []
    }
    function chosenSlots(kind, own) {
        const p = own || ({})
        const opt = (k, d) => p[k] !== undefined ? parseFloat(p[k]) : d
        const n = (v) => Math.max(2, Math.min(16, Math.round(v)))
        if (kind === "palette") return n(opt("count", 4))
        if (kind === "posterize" && Math.round(opt("style", 0)) === 3) return n(opt("count", 4))
        if (kind === "dither" && Math.round(opt("set", 0)) === 1) return n(opt("levels", 2))
        return 0
    }
    function seedChosen(kind, own) {
        const n = chosenSlots(kind, own)
        if (!n || own.palv === 2) return own
        const shown = filterColours(kind, own, true, true)
        const pal = isList(own.pal) ? Array.prototype.slice.call(own.pal) : []
        for (let i = 0; i < n; ++i) {
            const set = i < pal.length && pal[i] !== undefined && pal[i] !== null && pal[i] !== ""
            if (set || !shown[i]) continue
            while (pal.length <= i) pal.push(null)
            pal[i] = shown[i].toString()
        }
        const o = Object.assign({}, own)
        o.pal = pal; o.palv = 2
        return o
    }
    function growChosen(kind, own, from) {
        const n = chosenSlots(kind, own)
        if (n <= from || own.palv !== 2) return own
        const pal = isList(own.pal) ? Array.prototype.slice.call(own.pal) : []
        const has = (i) => i < pal.length && pal[i] !== undefined && pal[i] !== null && pal[i] !== ""
        const la = oklab(tintEndColour(has(0) ? pal[0] : undefined, "text", true)), lb = oklab(tintEndColour(undefined, "window", true))
        for (let i = from; i < n; ++i) {
            if (has(i)) continue
            const t = i / (n - 1)
            while (pal.length <= i) pal.push(null)
            pal[i] = fromOklab([la[0] + (lb[0] - la[0]) * t, la[1] + (lb[1] - la[1]) * t, la[2] + (lb[2] - la[2]) * t]).toString()
        }
        const o = Object.assign({}, own)
        o.pal = pal
        return o
    }
    readonly property var noVecs: []
    function paletteVecs(kind, raw) {
        const out = []
        const cs = filterColours(kind, raw && raw.params)
        if (cs.length === 0) return noVecs
        for (let i = 0; i < 16; ++i) {
            if (i >= cs.length) { out.push(Qt.vector4d(0, 0, 0, -1)); continue }
            const c = cs[i], L = oklab(c)
            out.push(Qt.vector4d(L[0], L[1], L[2], Math.round(c.r * 255) * 65536 + Math.round(c.g * 255) * 256 + Math.round(c.b * 255)))
        }
        return out
    }
    function filterPars(kind, raw) {
        if (kind === "tint") {
            const e = tintEnds(raw && raw.params)
            return [Qt.vector4d(e[0].r, e[0].g, e[0].b, 0), Qt.vector4d(e[1].r, e[1].g, e[1].b, 0)]
        }
        const pr = styledOf(raw)
        if (kind === "depth") {
            const s = depthSet(pr.own), m = depthMatch(pr.own)
            return s.colours ? [Qt.vector4d(0, m, 0, 0), Qt.vector4d(0, 0, 0, 0)]
                             : [Qt.vector4d(1, m, 0, 0), Qt.vector4d(s.levels[0], s.levels[1], s.levels[2], 0)]
        }
        const out = [optionVec(kind, pr, 0), optionVec(kind, pr, 4), optionVec(kind, pr, 8), optionVec(kind, pr, 12),
                     optionVec(kind, pr, 16), optionVec(kind, pr, 20)]
        const dl = pr.own.depthLevels
        if (kind === "dither" && isList(dl) && dl.length === 3)
            out[4] = Qt.vector4d(out[4].x, parseFloat(dl[0]) || 2, parseFloat(dl[1]) || 2, parseFloat(dl[2]) || 2)
        return out
    }
    readonly property var vecMemo: ({ gen: -1, rev: -1, pal: null, map: null })
    function filterVecs(kind, raw) {
        const gen = paletteGen, rev = typeof ThemeBackend !== "undefined" ? ThemeBackend.revision : 0
        const m = vecMemo, pl = p
        if (m.gen !== gen || m.rev !== rev || m.pal !== pl || m.map === null) { m.gen = gen; m.rev = rev; m.pal = pl; m.map = new Map() }
        const key = kind + JSON.stringify(raw && raw.params)
        let v = m.map.get(key)
        if (v === undefined) { v = ({ pars: filterPars(kind, raw), pal: paletteVecs(kind, raw) }); m.map.set(key, v) }
        return v
    }
    function mediaCode(target, saved) {
        const ls = mediaLayers(target, saved)
        const parts = []
        for (let i = 0; i < ls.length; ++i) {
            const k = sourceOf(ls[i]), L = k === "dither" ? ditherFed(ls[i], ls[i + 1]) : ls[i], pp = filterPars(k, L)
            const o = ls[i] && typeof ls[i] === "object" && ls[i].opacity !== undefined ? Math.max(0, Math.min(1, parseFloat(ls[i].opacity) || 0)) : 1
            const f = (x) => String(Math.round(x * 10000) / 10000)
            const fields = [filterIndex(k), f(o), f(pp[0].x), f(pp[0].y), f(pp[0].z), f(pp[0].w),
                            f(pp[1].x), f(pp[1].y), f(pp[1].z), f(pp[1].w)]
            const most = fillOptions(k).reduce((m, o) => Math.max(m, o.slot === undefined ? 0 : o.slot), 0)
            for (let b = 2; b + 1 < pp.length && most >= b * 4; b += 2)
                fields.push(f(pp[b].x), f(pp[b].y), f(pp[b].z), f(pp[b].w), f(pp[b + 1].x), f(pp[b + 1].y), f(pp[b + 1].z), f(pp[b + 1].w))
            let part = fields.join(":")
            const chosen = filterColours(k, L && L.params)
            if (chosen.length) part += "@" + chosen.map(c => c.toString().slice(1, 7)).join(",")
            parts.push(part)
        }
        return parts.join(";")
    }
    readonly property string mediaArtCode: mediaCode("art")
    readonly property string mediaChannelsCode: mediaCode("channels")
    readonly property string mediaVideoCode: mediaCode("video")
    readonly property string mediaVisualizerCode: mediaCode("visualizer")
    readonly property string mediaArtCodeShown: mediaPreviewing ? mediaArtHeld : mediaArtCode
    readonly property string mediaChannelsCodeShown: mediaPreviewing ? mediaChannelsHeld : mediaChannelsCode
    property string mediaArtHeld: ""
    property string mediaChannelsHeld: ""
    function mediaShowCodes() {
        if (mediaShowReady) {
            mediaArtHeld = mediaArtCode; mediaChannelsHeld = mediaChannelsCode
            mediaShowReady = false; mediaShowTick.restart()
        } else mediaShowDue = true
    }
    property bool mediaShowReady: true
    property bool mediaShowDue: false
    readonly property Timer mediaShowTick: Timer {
        interval: 150
        onTriggered: {
            if (Theme.mediaShowDue) { Theme.mediaShowDue = false; Theme.mediaArtHeld = Theme.mediaArtCode; Theme.mediaChannelsHeld = Theme.mediaChannelsCode; restart() }
            else Theme.mediaShowReady = true
        }
    }
    readonly property string mediaArtCodeSaved: mediaPreviewing ? mediaCode("art", true) : mediaArtCode
    readonly property string mediaChannelsCodeSaved: mediaPreviewing ? mediaCode("channels", true) : mediaChannelsCode
    readonly property bool badgeLeft: ts.badgePlace === "left"
    readonly property real badgeInset: gridRule + gap(typeof ts.badgeInset === "number" && ts.badgeInset >= 0 ? ts.badgeInset : 4)
    readonly property bool fades: !(ts.motion && ts.motion.fade === "cut")
    readonly property bool toastFade: ts.toastFade !== false && fades
    readonly property bool volumeToastMeter: ts.volumeToast === "meter"
    function volumeMeter(v) {
        const n = Math.round(v * 10)
        return "vol [" + "#".repeat(n) + "-".repeat(10 - n) + "] " + Math.round(v * 100)
    }
    readonly property bool hoverMarker: ts.hoverStyle === "marker"
    readonly property string hoverMarkerGlyph: typeof ts.hoverMarker === "string" && ts.hoverMarker.length ? ts.hoverMarker : ">"
    readonly property bool npPlates: ts.npText === "plate"
    readonly property real npPlatePad: 8
    readonly property bool badgeCaption: ts.badgePlace === "caption"
    readonly property real markerColumn: hoverMarker ? fs(12) : 0
    readonly property bool avatarSquare: ts.avatarShape === "square"
    function avatarRadius(w) { return avatarSquare ? 0 : w / 2 }
    readonly property real channelEdge: Math.max(0, Math.min(4, Number(ts.channelEdge) || 0))
    readonly property real headingRule: Math.max(0, Math.min(4, Number(ts.headingRule) || 0))
    readonly property bool newStar: ts.newMark === "star"
    readonly property bool textSpinner: ts.spinner === "text"
    readonly property real pageHeaderRule: Math.max(0, Math.min(8, Number(ts.pageHeaderRule) || 0))
    readonly property bool pageTitle: ts.pageTitle === true || (ts.pageTitle !== null && typeof ts.pageTitle === "object")
    readonly property bool pageTitleCaps: pageTitle && typeof ts.pageTitle === "object" && ts.pageTitle.fit === "caps"
    readonly property real pageTitleGap: pageTitle && typeof ts.pageTitle === "object" && typeof ts.pageTitle.gap === "number"
                                         ? Math.max(0, Math.min(40, ts.pageTitle.gap)) : -1
    readonly property bool windowHeadingCaps: ts.windowHeading !== null && typeof ts.windowHeading === "object" && ts.windowHeading.fit === "caps"
    readonly property real windowHeadingGap: ts.windowHeading !== null && typeof ts.windowHeading === "object" && typeof ts.windowHeading.gap === "number"
                                             ? Math.max(0, Math.min(40, ts.windowHeading.gap)) : -1
    readonly property bool headerGrid: ts.headerGrid === true
    readonly property var edgeColumns: {
        const v = ts.edgeColumns
        const a = Array.isArray(v) ? v : v !== null && typeof v === "object" ? [v[0], v[1], v[2]] : []
        const out = []
        for (const w of a) { if (typeof w !== "number" || w <= 0) break; out.push(w) }
        return out
    }
    readonly property real textAxis: typeof ts.textAxis === "number" && ts.textAxis > 0 ? Math.round(ts.textAxis * uiScale) : 0
    readonly property real textAxisEnd: headerGrid ? 0 : textAxis
    function edgeColumn(i) { return headerGrid && i >= 0 && i < edgeColumns.length ? ctl(edgeColumns[i]) : 0 }
    readonly property real gridRule: !headerGrid ? 0 : pageHeaderRule > 0 ? pageHeaderRule : Math.max(1, windowBorderWidth)
    function chipStrip(own) { return chips === "segment" ? 0 : headerGrid && chipSeparator === "none" ? -gridRule : chipGap(own) }
    function chipCell(own) { return headerGrid ? ctl(26) + 2 * gridRule : own }
    readonly property real buttonHeight: ts.buttonHeight !== undefined ? Number(ts.buttonHeight) : 22
    readonly property real iconButtonSize: ts.iconButtonSize !== undefined ? Number(ts.iconButtonSize) : 26
    readonly property real glyphSize: ts.glyphSize !== undefined ? Number(ts.glyphSize) : 14
    readonly property real sliderTrackHeight: ts.sliderTrackHeight !== undefined ? Number(ts.sliderTrackHeight) : 4
    readonly property real sliderKnobSize: ts.sliderKnobSize !== undefined ? Number(ts.sliderKnobSize) : 12
    readonly property string sliderKnobShape: ts.sliderKnobShape || "round"
    readonly property real sliderKnobAspect: ts.sliderKnobAspect > 0 ? Number(ts.sliderKnobAspect) : 1
    readonly property real volumeTrackHeight: ts.volumeTrackHeight > 0 ? Number(ts.volumeTrackHeight) : sliderTrackHeight
    readonly property real volumeKnobSize: ts.volumeKnobSize > 0 ? Number(ts.volumeKnobSize) : sliderKnobSize
    readonly property real volumeKnobAspect: ts.volumeKnobAspect > 0 ? Number(ts.volumeKnobAspect) : sliderKnobAspect
    readonly property string volumeKnobShape: ts.volumeKnobShape || sliderKnobShape
    readonly property string volumeTrackShape: ts.volumeTrackShape || sliderTrackShape
    readonly property real volumeKnobInset: ts.volumeKnobInset >= 0 && ts.volumeKnobInset !== undefined
                                            ? Number(ts.volumeKnobInset) : sliderKnobInset
    readonly property string sliderTrackShape: ts.sliderTrackShape || "round"
    readonly property string scrubberShape: ts.scrubberShape || "round"
    readonly property real sliderKnobInset: ts.sliderKnobInset !== undefined && Number(ts.sliderKnobInset) >= 0 ? Number(ts.sliderKnobInset) : sliderKnobSize / 2
    readonly property real scrubberKnobSize: ts.scrubberKnobSize !== undefined ? Number(ts.scrubberKnobSize) : 0
    readonly property string scrubberKnobShape: ts.scrubberKnobShape || "round"
    readonly property real scrubberKnobAspect: ts.scrubberKnobAspect > 0 ? Number(ts.scrubberKnobAspect) : 1
    readonly property bool scrubberGrow: ts.scrubberHover === undefined || ts.scrubberHover === "grow"
    readonly property real scrubberKnobInset: ts.scrubberKnobInset !== undefined && Number(ts.scrubberKnobInset) >= 0 ? Number(ts.scrubberKnobInset) : scrubberKnobSize / 2
    readonly property string scrollbars: ts.scrollbars || "bar"
    readonly property string scrollbarGrip: ts.scrollbarGrip || "none"
    readonly property real scrollbarWidth: ts.scrollbarWidth > 0 ? Number(ts.scrollbarWidth) : 0
    readonly property string skeletonStyle: ts.skeletonStyle || "shimmer"
    readonly property bool skeletonStyled: {
        const r = role("skeleton")
        return r.blend.length > 0 || r.source === "adaptive" || layered(r)
    }
    readonly property bool menuSkeletonStyled: {
        const r = role("menuSkeleton")
        return r.blend.length > 0 || r.source === "adaptive" || layered(r)
    }
    readonly property color titleOutline: headerGrid ? roleColour("titleButtonBorder") : windowBorderColor
    readonly property real closeCellW: !headerGrid ? 0 : edgeColumn(0) > 0 ? edgeColumn(0)
        : windowButtons === "text" ? 0 : gridRule + Math.max(windowButtons === "button" ? titleBtn : ctl(26), titleBarH + ctl(6))
    readonly property real scrollGutter: inset("scrollbar", "left")
        + (scrollbars === "slider" ? ctl(Math.max(sliderTrackHeight, sliderKnobSize)) + inset("scrollbar", "right")
           : scrollbars === "block" ? ctl(scrollbarWidth > 0 ? scrollbarWidth : 6) + inset("scrollbar", "right") : 0)
    readonly property real mainScrollGutter: mainInset("scrollbar", "left")
        + (scrollbars === "slider" ? ctl(Math.max(sliderTrackHeight, sliderKnobSize)) + mainInset("scrollbar", "right")
           : scrollbars === "block" ? ctl(scrollbarWidth > 0 ? scrollbarWidth : 6) + mainInset("scrollbar", "right") : 0)
    readonly property real toggleWidth: ts.toggleWidth !== undefined ? Number(ts.toggleWidth) : 36
    readonly property real toggleHeight: ts.toggleHeight !== undefined ? Number(ts.toggleHeight) : 20
    readonly property real toggleTrackHeight: ts.toggleTrackHeight > 0 ? Math.min(40, Number(ts.toggleTrackHeight)) : 0
    readonly property real toggleKnobSize: ts.toggleKnobSize > 0 ? Math.min(40, Number(ts.toggleKnobSize)) : 0
    readonly property real menuRowHeight: ts.menuRowHeight > 0 ? Math.max(20, Math.min(48, Number(ts.menuRowHeight))) : 0
    function menuRow(own) { return sp(menuRowHeight > 0 ? menuRowHeight : own) }
    readonly property int selectedWeight: ts.selectedWeight === "regular" ? weightBase
                                        : ts.selectedWeight === "medium" ? weightMedium
                                        : ts.selectedWeight === "bold" ? weightBold : -1
    function rowWeight(sel, own, key) { return sel && selectedWeight > 0 ? selectedWeight : key ? fw(own, key) : own }
    readonly property real tabLineHeight: ts.tabLineHeight > 0 ? Math.max(1, Math.min(6, Number(ts.tabLineHeight))) : 2
    readonly property real tabLineInset: ts.tabLineInset > 0 ? Math.min(24, Number(ts.tabLineInset)) : 0
    readonly property real tabLineRadius: ts.tabLineRadius > 0 ? Math.min(3, Number(ts.tabLineRadius)) : 0
    readonly property string toggleKnobShape: ts.toggleKnobShape || "round"
    readonly property string toggleStyle: ts.toggleStyle || "switch"
    readonly property real checkboxRadius: ts.checkboxRadius !== undefined ? Number(ts.checkboxRadius) : 2
    readonly property real checkboxBorder: ts.checkboxBorder !== undefined ? Number(ts.checkboxBorder) : 1
    readonly property real checkWeight: ts.checkWeight !== undefined ? Number(ts.checkWeight) : 2.5
    readonly property bool focusRingOn: p.focusRing !== undefined && p.focusRing !== null
    readonly property real focusRingWidth: clampKey(ts.focusRingWidth, 1, 4, 2)
    readonly property real focusRingOffset: clampKey(ts.focusRingOffset, -4, 6, 1)
    readonly property real focusRingRadius: Math.round(clampKey(ts.focusRingRadius, -1, 24, -1))
    function clampKey(v, lo, hi, unset) {
        const n = Number(v)
        return v === undefined || v === null || !isFinite(n) ? unset : Math.max(lo, Math.min(hi, n))
    }
    function knobRadius(shape, size) { return shape === "square" ? radii.small : size / 2 }
    function trackRadius(shape, size) { return shape === "square" ? 0 : size / 2 }
    readonly property real btnH: ctl(buttonHeight)
    readonly property real iconBtn: ctl(iconButtonSize)
    readonly property real titleBtn: Number(ts.titleButtonSize) > 0 ? ctl(Number(ts.titleButtonSize)) : iconBtn
    readonly property real titleBarH: Math.max((Number(ts.titleButtonSize) > 0 ? titleBtn : 24)
                                               + inset("title", "top") + inset("title", "bottom"),
                                               lineH(Math.max(12, titleFontSize)) + 2)
    readonly property real windowTitleH: titleBarH + (headerGrid ? 2 * gridRule : 0)
    readonly property real titleBtnH: Number(ts.titleButtonSize) > 0 ? titleBtn
                                      : Math.min(iconBtn, ctl(20) + inset("title", "top") + inset("title", "bottom"))
    readonly property real mainTitleBarH: Math.max((Number(ts.titleButtonSize) > 0 ? titleBtn : 24)
                                                   + mainInset("title", "top") + mainInset("title", "bottom"),
                                                   lineH(Math.max(12, titleFontSize)) + 2)
    readonly property real mainTitleBtnH: Number(ts.titleButtonSize) > 0 ? titleBtn
                                          : Math.min(iconBtn, ctl(20) + mainInset("title", "top") + mainInset("title", "bottom"))
    function glyph(base) { return ctl(base * glyphSize / 14) }
    readonly property string viewTabs: ts.viewTabs || "filled"
    readonly property var insetSides: ["left", "top", "right", "bottom"]
    readonly property var insetDefaults: ({
        page:    [10, 10, 10, 10],
        pageHeader: [10, 10, 10, 10],
        header:  [10, 5, 10, 5],
        tabs:    [8, 0, 8, 5],
        pageTabs: [8, 0, 8, 5],
        title:   [10, 0, 4, 0],
        player:  [0, 6, 0, 6],
        miniPlayer: [0, 6, 0, 6],
        panel:   [12, 6, 12, 6],
        row:     [6, 6, 16, 6],
        input:   [8, 0, 8, 0],
        menu:    [5, 5, 5, 5],
        dialog:  [16, 16, 16, 16],
        toast:   [10, 5, 10, 5],
        tooltip: [8, 5, 8, 5],
        settings: [16, 12, 16, 12],
        settingsHover: [0, 0, 0, 0],
        settingsSection: [16, 10, 16, 10],
        settingsTree: [8, 8, 8, 8],
        settingsTreeChild: [0, 0, 0, 0],
        settingsTreeChildText: [0, 0, 0, 0],
        tool:    [10, 10, 10, 10],
        scrollbar: [2, 2, 2, 2],
        cardArt: [0, 0, 0, 0],
        cardText: [8, 0, 8, 8]
    })
    readonly property var insetNames: Object.keys(insetDefaults)
    function sectionH(own) {
        return insetMap.settingsSection !== undefined
            ? sp(14) + inset("settingsSection", "top") + inset("settingsSection", "bottom") : sp(own)
    }
    readonly property string insetKey: JSON.stringify(ts.insets !== null && typeof ts.insets === "object" ? ts.insets : ({}))
    readonly property var insetMap: JSON.parse(insetKey)
    function insetOf(name, side) {
        const d = insetDefaults[name] || [0, 0, 0, 0], i = Math.max(0, insetSides.indexOf(side))
        const v = insetMap[name]
        if (typeof v === "number") return v
        if (v !== null && typeof v === "object" && v[side] !== undefined) return Number(v[side])
        if (name === "input" && insetMap.field !== undefined) return insetOf_(insetMap.field, side, d[i])
        if (name === "pageTabs") return insetOf("tabs", side)
        if (name === "miniPlayer") return insetOf("player", side)
        if (name === "cardArt" && ts.cardArtInset !== undefined) return Number(ts.cardArtInset)
        if (name === "cardText" && ts.cardTextInset !== undefined && side !== "top") return Number(ts.cardTextInset)
        return d[i]
    }
    readonly property var cardInsetRaw: {
        const out = ({})
        for (const name of insetNames) {
            const e = ({})
            for (const side of insetSides) e[side] = insetOf(name, side)
            out[name] = e
        }
        return out
    }
    function cardInset(name, side) {
        const e = cardInsetRaw[name]
        return e === undefined ? insetOf(name, side) : e[side]
    }
    function insetOf_(v, side, dflt) {
        if (typeof v === "number") return v
        if (v !== null && typeof v === "object" && v[side] !== undefined) return Number(v[side])
        return dflt
    }
    readonly property var insetPx: {
        const out = ({}), sc = uiScale
        for (const name of insetNames) {
            const e = ({})
            for (const side of insetSides) e[side] = Math.round(insetOf(name, side) * sc)
            out[name] = e
        }
        if (maximized) for (const name of insetMainOnly) out[name] = insetPxMax[name]
        return out
    }
    property bool maximized: false
    readonly property var insetMaxNames: ["title", "header", "tabs", "player", "page", "panel", "scrollbar"]
    readonly property var insetMainOnly: ["header", "tabs", "player", "page"]
    readonly property var insetMaxMap: insetMap.maximized !== null && typeof insetMap.maximized === "object"
                                       ? insetMap.maximized : ({})
    function insetMaxOf(name, side) {
        return insetOf_(insetMaxMap[name], side, insetOf(name, side))
    }
    function insetMaxSet(name, side) {
        const v = insetMaxMap[name]
        return typeof v === "number" || (v !== null && typeof v === "object" && v[side] !== undefined)
    }
    readonly property var insetPxMax: {
        const out = ({}), sc = uiScale
        for (const name of insetMaxNames) {
            const e = ({})
            for (const side of insetSides) e[side] = Math.round(insetMaxOf(name, side) * sc)
            out[name] = e
        }
        return out
    }
    function mainInset(name, side) {
        const e = maximized ? insetPxMax[name] : undefined
        return e === undefined ? inset(name, side) : e[side]
    }
    readonly property real rowLead: rowEdgeSet && rowEdge !== "none" ? gap(2) : 0
    function rowInset(side, by) {
        const v = inset("row", side)
        return Math.max(Math.min(v, 0), v - by)
    }
    function rowPad(side, compact) {
        const v = rowInset(side, compact ? 3 : 0)
        if (side === "top") return v + (compact ? 0 : rowLead)
        return v + (compact && rowLead > 0 && (rowEdge === "bottom" || rowEdge === "both") ? rowEdgeWidth : 0)
    }
    function inset(name, side) {
        const e = insetPx[name]
        return e === undefined ? Math.round(insetOf(name, side) * uiScale) : e[side]
    }

    readonly property var glyphDefaults: ({
        play:  { fill: true, ink: 17.0,  paths: ["M6 3.5L20 12L6 20.5V3.5Z"] },
        pause: { fill: true, ink: 18.0,  paths: ["M5 3H10V21H5Z", "M14 3H19V21H14Z"] },
        prev:  { fill: true, ink: 18.0,  paths: ["M4 3H7V21H4Z", "M20 3.5L9 12L20 20.5V3.5Z"] },
        next:  { fill: true, ink: 18.0,  paths: ["M4 3.5L15 12L4 20.5V3.5Z", "M17 3H20V21H17Z"] },
        eq:    { fill: false, ink: 24.0, paths: ["M4 21V14", "M4 10V3", "M12 21V12", "M12 8V3",
                                      "M20 21V16", "M20 12V3", "M1 14H7", "M9 8H15", "M17 16H23"] },
        queue: { fill: false, ink: 18.5, sw: 2.5, paths: ["M4 6H20", "M4 12H20", "M4 18H14"] },
        search:{ fill: false, ink: 20.0, paths: ["M11 19A8 8 0 1 0 11 3A8 8 0 0 0 11 19Z", "M21 21L16.65 16.65"] },
        close: { fill: false, ink: 14.0, paths: ["M18 6L6 18", "M6 6L18 18"] },
        check: { fill: false, ink: 16.0, paths: ["M5 13L9.5 17.5L19 7"] },
        minimize: { fill: false, ink: 16.0, paths: ["M5 12H19"] },
        maximize: { fill: false, ink: 16.0, paths: ["M5 5H19V19H5Z"] },
        restore:  { fill: false, ink: 16.0, paths: ["M5 9H15V19H5Z", "M9 9V5H19V15H15"] },
        pin:   { fill: false, ink: 20.0, paths: ["M12 17V22", "M5 17H19L17 10H7L5 17Z", "M9 10V4H15V10"] },
        lock:  { fill: false, ink: 18.0, paths: ["M5 11H19V21H5Z", "M8 11V7A4 4 0 0 1 16 7V11"] },
        minus: { fill: false, ink: 16.0, paths: ["M5 12H19"] },
        shuffle: { fill: false, ink: 20.5, paths: ["M16 3H21V8", "M4 20L21 3", "M21 16V21H16",
                                        "M15 15L21 21", "M4 4L9 9"] },
        repeat: { fill: false, ink: 24.0, paths: ["M18 1L21 4L18 7", "M3 12V8A4 4 0 0 1 7 4H21",
                                       "M6 23L3 20L6 17", "M21 12V16A4 4 0 0 1 17 20H3"] },
        repeatOne: { fill: true, ink: 24.75, paths: ["M7 2.62L6.91 2.63L6.39 2.66L6.21 2.69L5.70 2.79L5.52 2.83L5.03 3L4.86 3.07L4.39 3.30L4.24 3.39L3.80 3.68L3.66 3.79L3.26 4.14L3.14 4.26L2.79 4.66L2.68 4.80L2.39 5.24L2.30 5.39L2.07 5.86L2 6.03L1.83 6.52L1.79 6.70L1.69 7.21L1.66 7.39L1.63 7.91L1.62 8L1.62 12L1.67 12.36L1.81 12.69L2.03 12.97L2.31 13.19L2.64 13.33L3 13.38L3.36 13.33L3.69 13.19L3.97 12.97L4.19 12.69L4.33 12.36L4.38 12L4.38 8.05L4.40 7.66L4.47 7.32L4.58 7L4.73 6.69L4.92 6.40L5.15 6.15L5.40 5.92L5.69 5.73L6 5.58L6.32 5.47L6.66 5.40L7.05 5.38L8.20 5.38L8.56 5.33L8.89 5.19L9.17 4.97L9.39 4.69L9.53 4.36L9.57 4L9.53 3.64L9.39 3.31L9.17 3.03L8.89 2.81L8.56 2.67L8.20 2.62Z",
                                          "M19.62 15.95L19.60 16.34L19.53 16.68L19.42 17L19.27 17.31L19.08 17.60L18.85 17.85L18.60 18.08L18.31 18.27L18 18.42L17.68 18.53L17.34 18.60L16.95 18.62L3 18.62L2.64 18.67L2.31 18.81L2.03 19.03L1.81 19.31L1.67 19.64L1.62 20L1.67 20.36L1.81 20.69L2.03 20.97L2.31 21.19L2.64 21.33L3 21.38L17 21.38L17.09 21.37L17.61 21.34L17.79 21.31L18.30 21.21L18.48 21.17L18.97 21L19.14 20.93L19.61 20.70L19.76 20.61L20.20 20.32L20.34 20.21L20.74 19.86L20.86 19.74L21.21 19.34L21.32 19.20L21.61 18.76L21.70 18.61L21.93 18.14L22 17.97L22.17 17.48L22.21 17.30L22.31 16.79L22.34 16.61L22.37 16.09L22.38 16L22.38 14.20L22.33 13.84L22.19 13.51L21.97 13.23L21.69 13.01L21.36 12.87L21 12.82L20.64 12.87L20.31 13.01L20.03 13.23L19.81 13.51L19.67 13.84L19.62 14.20Z",
                                          "M4.94 20L6.97 17.97L7.19 17.69L7.33 17.36L7.38 17L7.33 16.64L7.19 16.31L6.97 16.03L6.69 15.81L6.36 15.67L6 15.62L5.64 15.67L5.31 15.81L5.03 16.03L2.03 19.03L1.81 19.31L1.67 19.64L1.62 20L1.67 20.36L1.81 20.69L2.03 20.97L5.03 23.97L5.31 24.19L5.64 24.33L6 24.38L6.36 24.33L6.69 24.19L6.97 23.97L7.19 23.69L7.33 23.36L7.38 23L7.33 22.64L7.19 22.31L6.97 22.03Z",
                                          "M23.20 5.93L23.04 5.13L22.77 4.36L22.41 3.63L21.96 2.95L21.42 2.33L20.80 1.79L20.12 1.34L19.39 0.98L18.62 0.71L17.82 0.55L17 0.50L16.18 0.55L15.38 0.71L14.61 0.98L13.88 1.34L13.20 1.79L12.58 2.33L12.04 2.95L11.59 3.62L11.23 4.36L10.96 5.13L10.80 5.93L10.75 6.75L10.80 7.57L10.96 8.37L11.23 9.14L11.59 9.87L12.04 10.55L12.58 11.17L13.20 11.71L13.87 12.16L14.61 12.52L15.38 12.79L16.18 12.95L17 13L17.82 12.95L18.62 12.79L19.39 12.52L20.12 12.16L20.80 11.71L21.42 11.17L21.96 10.55L22.41 9.88L22.77 9.14L23.04 8.37L23.20 7.57L23.25 6.75ZM18.50 3.20L18.50 10.30L16.40 10.30L16.40 5.80L14.90 6.80L14.40 5.30L16.40 3.20Z"] },
        filter: { fill: true, ink: 14.0, paths: ["M12 5A2 2 0 1 0 12 9A2 2 0 1 0 12 5Z",
                                      "M12 10A2 2 0 1 0 12 14A2 2 0 1 0 12 10Z",
                                      "M12 15A2 2 0 1 0 12 19A2 2 0 1 0 12 15Z"] },
        settings: { fill: false, ink: 24.0, paths: ["M9 12A3 3 0 1 0 15 12A3 3 0 1 0 9 12",
            "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"] },
        plus:  { fill: false, ink: 16.0, paths: ["M12 5V19", "M5 12H19"] },
        alert: { fill: false, ink: 23.0, paths: ["M12 3L1.5 21H22.5L12 3Z", "M12 10V14", "M12 17.5V17.6"] },
        radio: { fill: false, ink: 20.5, paths: ["M12 11A1 1 0 1 0 12 13A1 1 0 1 0 12 11Z",
                                      "M8.6 15.4a4.8 4.8 0 0 1 0-6.8",
                                      "M15.4 8.6a4.8 4.8 0 0 1 0 6.8",
                                      "M5.6 18.4a9 9 0 0 1 0-12.8",
                                      "M18.4 5.6a9 9 0 0 1 0 12.8"] },
        chevron: { fill: false, ink: 16.0, paths: ["M9 5L16 12L9 19"] },
        vis:   { fill: false, ink: 22.0, paths: ["M2 12C4 12 4 6 7 6C10 6 10 18 13 18C16 18 16 9 18 9C20 9 20 12 22 12"] },
        lyrics: { fill: false, ink: 18.0, paths: ["M12 3A3 3 0 0 0 9 6V11A3 3 0 0 0 15 11V6A3 3 0 0 0 12 3Z",
                                       "M5 11A7 7 0 0 0 19 11", "M12 18V21"] },
        volume: { fill: false, ink: 18.0, paths: ["M3.5 9H7.5L12.5 5V19L7.5 15H3.5Z", "M16 9A4 4 0 0 1 16 15", "M18.5 6.5A7.5 7.5 0 0 1 18.5 17.5"] },
        volumeMute: { fill: false, ink: 18.0, paths: ["M3.5 9H7.5L12.5 5V19L7.5 15H3.5Z", "M16 9.5L21 14.5", "M21 9.5L16 14.5"] },
        mini:  { fill: false, ink: 18.0, paths: ["M3 5H21V19H3Z", "M12 12H18V16H12Z"] },
        download: { fill: false, ink: 17.0, paths: ["M12 3V15", "M7 10L12 15L17 10", "M4 20H20"] },
        link:  { fill: false, ink: 20.0, paths: ["M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71",
                                      "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"] },
        like:  { fill: false, ink: 20.0, paths: ["M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3",
                                      "M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3z"] },
        dislike: { fill: false, ink: 20.0, paths: ["M17 2h3a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-3",
                                        "M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3z"] },
        channel: { fill: false, ink: 18.0, paths: ["M12 3A4 4 0 1 0 12 11A4 4 0 1 0 12 3Z",
                                        "M4 21V19A4 4 0 0 1 8 15H16A4 4 0 0 1 20 19V21"] },
        subscribe: { fill: false, ink: 20.0, paths: ["M18 8A6 6 0 0 0 6 8C6 15 3 17 3 17H21C21 17 18 15 18 8",
                                          "M13.73 21A2 2 0 0 1 10.27 21"] },
        layoutList:    { fill: true, vb: 14, ink: 14.0, paths: ["M0 1H14V3.5H0Z", "M0 5.75H14V8.25H0Z", "M0 10.5H14V13H0Z"] },
        layoutGrid:    { fill: true, vb: 14, ink: 14.0, paths: ["M0 0H6V6H0Z", "M8 0H14V6H8Z", "M0 8H6V14H0Z", "M8 8H14V14H8Z"] },
        layoutCompact: { fill: true, vb: 14, ink: 14.0, paths: ["M0 0.5H14V2.5H0Z", "M0 4H14V6H0Z", "M0 7.5H14V9.5H0Z", "M0 11H14V13H0Z"] },
        sidebar: { fill: false, ink: 18.0, paths: ["M3 5H21V19H3Z", "M9 5V19"] },
        revert: { fill: false, ink: 20.0, paths: ["M1 4V10H7", "M3.51 15A9 9 0 1 0 5.64 5.64L1 10"] },
        refresh: { fill: false, ink: 20.0, paths: ["M23 4V10H17", "M20.49 15A9 9 0 1 1 18.36 5.64L23 10"] },
        up:    { fill: false, ink: 16.0, paths: ["M5 15.5L12 8.5L19 15.5"] },
        left:  { fill: false, ink: 16.0, paths: ["M15.5 5L8.5 12L15.5 19"] },
        right: { fill: false, ink: 16.0, paths: ["M8.5 5L15.5 12L8.5 19"] },
        down:  { fill: false, ink: 16.0, paths: ["M5 8.5L12 15.5L19 8.5"] },
        upLeft:    { fill: false, ink: 16.0, paths: ["M9.5 19.5V9.5H19.5"] },
        upRight:   { fill: false, ink: 16.0, paths: ["M4.5 9.5H14.5V19.5"] },
        downLeft:  { fill: false, ink: 16.0, paths: ["M9.5 4.5V14.5H19.5"] },
        downRight: { fill: false, ink: 16.0, paths: ["M4.5 14.5H14.5V4.5"] },
        centre:    { fill: true, ink: 16.0, paths: ["M9 12A3 3 0 1 0 15 12A3 3 0 1 0 9 12Z"] },
        solo:  { fill: false, ink: 18.0, paths: ["M12 20A8 8 0 1 0 12 4A8 8 0 0 0 12 20Z", "M12 12.01V11.99"] },
        copy:  { fill: false, ink: 19.0, paths: ["M10 10H21V21H10Z", "M14 3H3V14"] },
        paste: { fill: false, ink: 19.0, paths: ["M9 4H5V21H19V4H15", "M9 2.5H15V6.5H9Z"] },
        swatches: { fill: false, ink: 18.0, paths: ["M4 4H20V20H4Z", "M4 12H20"] },
        keyboard: { fill: false, ink: 20.0, paths: ["M2 6H22V18H2Z", "M6 10H6.01", "M10 10H10.01", "M14 10H14.01", "M18 10H18.01", "M7 14H17"] },
        plugin: { fill: false, ink: 20.0, paths: ["M9 2V7", "M15 2V7", "M6 7H18V11A6 6 0 0 1 6 11Z", "M12 17V22"] },
        source: { fill: false, ink: 18.0, paths: ["M4 4H20V10H4Z", "M4 14H20V20H4Z", "M8 7H8.01", "M8 17H8.01"] }
    })
    readonly property var glyphParents: ({ checkBox: "check" })
    readonly property var glyphNames: Object.keys(glyphDefaults).concat(Object.keys(glyphParents))
    readonly property string glyphKey: JSON.stringify(ts.glyphs !== null && typeof ts.glyphs === "object" ? ts.glyphs : ({}))
    readonly property var glyphMap: JSON.parse(glyphKey)
    readonly property var glyphGroups: ({ transport: ["prev", "play", "pause", "next"],
                                          window: ["minimize", "maximize", "restore", "close"],
                                          title: ["search", "settings", "pin", "filter", "sidebar", "lock"],
                                          bar: ["plus", "radio", "eq", "queue", "mini", "vis", "lyrics", "volume", "volumeMute"],
                                          layout: ["layoutList", "layoutGrid", "layoutCompact"] })
    readonly property string glyphStyleKey: JSON.stringify(ts.glyphStyle !== undefined ? ts.glyphStyle : "line")
    readonly property var glyphStyleOf: {
        const v = JSON.parse(glyphStyleKey)
        const ok = (s) => s === "heavy" || s === "solid" ? s : "line"
        const out = ({})
        const all = typeof v === "string" ? ok(v) : ok(v && v["default"])
        for (const k in glyphDefaults) out[k] = all
        if (v !== null && typeof v === "object")
            for (const g in glyphGroups) if (v[g] !== undefined) for (const k of glyphGroups[g]) out[k] = ok(v[g])
        return out
    }
    readonly property var glyphTable: {
        const t = Object.assign({}, glyphDefaults)
        for (const k in t) {
            const st = glyphStyleOf[k]
            if (st === "heavy" && !t[k].fill) t[k] = Object.assign({}, t[k], { sw: GlyphSets.heavySw, cap: "square", join: "miter" })
            if (st !== "line" && GlyphSets.sets[st][k] !== undefined) t[k] = GlyphSets.sets[st][k]
        }
        Object.assign(t, glyphMap)
        for (const k in glyphParents) if (t[k] === undefined) t[k] = t[glyphParents[k]]
        return t
    }
    function glyphOf(name) { return glyphTable[name] }
    function glyphIsText(name) { const g = glyphTable[name]; return g !== undefined && typeof g.text === "string" }
    readonly property var markDefaults: ({ caret: "\u25be", open: "\u25be", closed: "\u25b8", forward: "\u203a", back: "\u2039", check: "\u2713",
                                         undo: "\u21b6", redo: "\u21b7", more: "\u22ef", shown: "\u25c9", hidden: "\u25ce",
                                         ascending: "\u2191", descending: "\u2193" })
    function mark(name) { const m = ts.marks; return m && typeof m[name] === "string" ? m[name] : markDefaults[name] }
    function markOwn(name) { const m = ts.marks; return !!m && typeof m[name] === "string" }
    function cellGlyph(name, cellH, base) {
        const st = glyphStyleOf[name]
        return st !== undefined && st !== "line" ? Math.round(cellH * 0.6 / 0.75) : glyph(base)
    }
    readonly property bool checkInRowInk: glyphStyleOf.check !== undefined && glyphStyleOf.check !== "line"
    function checkGlyph(px, weight) { return checkInRowInk ? Math.round(capFace(fontFamily, weight).cap * px / 0.75) : glyph(10) }
    readonly property string cardArtCorners: ts.cardArtCorners || "auto"
    readonly property string chips: ts.chips || "pill"
    readonly property string pageTabs: ts.pageTabs || "underline"
    readonly property string toggles: ts.toggles || "segment"
    readonly property string barMain: ts.barMain || "rows"
    readonly property string barNp: ts.barNp || "centre"
    readonly property string barMini: ts.barMini || "rows"
    readonly property string backMain: ts.backMain || "surface"
    readonly property real floatInset: ts.floatInset !== undefined ? Number(ts.floatInset) : 10
    readonly property real floatOffset: ts.floatOffset !== undefined ? Number(ts.floatOffset) : 0
    readonly property string backNp: ts.backNp || "none"
    readonly property string backMini: ts.backMini || "surface"
    readonly property string barTransition: ts.barTransition || "rise"
    readonly property string barResize: ts.barResize || "ease"
    function swapGeometry(swap, arriving, toCentre, t) {
        const away = 1 - t
        const dir = (toCentre ? 1 : -1) * (arriving ? 1 : -1)
        switch (swap) {
        case "rise":  return { x: 0, y: dir * 24 * away, s: 1 }
        case "drop":  return { x: 0, y: -dir * 24 * away, s: 1 }
        case "slide": return { x: dir * 24 * away, y: 0, s: 1 }
        case "zoom":  return { x: 0, y: 0, s: 1 + (arriving ? 0.04 : -0.04) * away }
        default:      return { x: 0, y: 0, s: 1 }
        }
    }
    function swapOverlaps(swap) { return true }
    readonly property var buttonIds: ["library", "radio", "eq", "queue", "vis", "shuffle", "repeat", "lyrics", "mini", "download", "link", "like", "dislike", "channel", "subscribe", "volume"]
    property int cellBuilds: 0
    readonly property string motionKey: JSON.stringify(motionOf(ts.motion))
    readonly property var motion: JSON.parse(motionKey)
    function motionOf(set) {
        const own = set && typeof set === "object" && !Array.isArray(set) ? set : ({})
        const ms = (v, d) => typeof v === "number" && isFinite(v) ? Math.round(Math.min(1000, Math.max(0, v))) : d
        const curve = (v, d) => {
            if (Array.isArray(v) && v.length === 4 && v.every(n => typeof n === "number" && isFinite(n))) {
                const x = n => Math.min(1, Math.max(0, n))
                return { type: Easing.BezierSpline, bezier: [x(v[0]), v[1], x(v[2]), v[3], 1, 1] }
            }
            if (typeof v === "string" && v.length > 0) {
                const t = Easing[v.charAt(0).toUpperCase() + v.slice(1)]
                if (typeof t === "number" && t < Easing.BezierSpline) return { type: t, bezier: [] }
            }
            return d
        }
        const c = curve(own.curve, { type: Easing.OutCubic, bezier: [] })
        return { fast: ms(own.fast, 120), move: ms(own.move, 180), swap: ms(own.swap, 300),
                 toggle: ms(own.toggle, 100), face: ms(own.face, 0), curve: c, faceCurve: curve(own.faceCurve, c) }
    }
    readonly property int motionFast: motion.fast
    readonly property int motionMove: motion.move
    readonly property int motionSwap: motion.swap
    readonly property int motionToggle: motion.toggle
    readonly property int motionFace: motion.face
    readonly property int motionEase: motion.curve.type
    readonly property var motionBezier: motion.curve.bezier
    readonly property int motionFaceEase: motion.faceCurve.type
    readonly property var motionFaceBezier: motion.faceCurve.bezier
    property bool picking: false
    readonly property Connections applyWatch: Connections {
        target: typeof ThemeBackend !== "undefined" ? ThemeBackend : null
        function onApplying() {
            if (Theme.picking) return
            Theme.picking = true
            Qt.callLater(() => { Theme.picking = false })
        }
    }
    readonly property int barSwapMs: {
        const v = Number(ts.barSwapMs)
        return isFinite(v) && v >= 0 ? v : motionSwap
    }
    property bool arranging: false
    property string arrangeSlot: "barMain"
    property bool editingAppearance: false
    property string inspectElement: "theme"
    property int layoutGen: 0
    function slotDoc(key, mini) {
        const dep = layoutGen
        const i = String(key).indexOf(":")
        const slot = i >= 0 ? String(key).slice(0, i) : "", id = i >= 0 ? String(key).slice(i + 1) : String(key)
        const keep = slot.length ? slot === "barMini" : mini === true
        if (slot.length && ThemeBackend.hasLayoutOverride(slot)) {
            const o = JSON.parse(JSON.stringify(ThemeBackend.layoutOverride(slot)))
            return stripMini(centred(o, keep), keep)
        }
        return stripMini(layoutDoc(id, keep), keep)
    }
    function stripMini(d, keep) {
        if (keep) return d
        const stripItems = (items) => {
            const out = items.filter(c => !c || c.mini !== true)
            for (const c of out) if (c && Array.isArray(c.items)) c.items = stripItems(c.items)
            return out
        }
        if (Array.isArray(d.items)) d.items = stripItems(d.items)
        for (const v of d.variants || []) if (Array.isArray(v.items)) v.items = stripItems(v.items)
        return d
    }
    function slotJson(key, mini) { return JSON.stringify(slotDoc(key, mini)) }
    function centred(d, mini) {
        const cs = d.centreScrub
        if (cs !== "auto" && cs !== "under" && cs !== "edge") return d
        const mode = mini && cs === "auto" ? "under" : cs
        if (mode === "under") delete d.variants
        else if (mode === "edge") for (const v of d.variants || []) v.maxWidth = 1e9
        return d
    }
    function layoutDoc(id, mini) {
        const dep = layoutGen
        return centred(JSON.parse(JSON.stringify(ThemeBackend.layoutDoc(id))), mini)
    }
    readonly property real miniHoverOpacity: ts.miniHoverOpacity !== undefined ? ts.miniHoverOpacity : 0.3
    readonly property int textStyle: effectStyle(inkRole("text").effect)
    readonly property color textStyleColor: {
        const e = inkRole("text").effect
        const q = inkEffectColour("text")
        return Qt.rgba(q.r, q.g, q.b, e.kind === "off" ? 0 : e.opacity)
    }
    readonly property color textContrast: {
        const t = Qt.color(text)
        return (0.299 * t.r + 0.587 * t.g + 0.114 * t.b) > 0.5 ? "#000000" : "#ffffff"
    }
    readonly property int overArtStyle: effectStyle(inkRole("textOverArt").effect)
    readonly property color overArtStyleColor: {
        const e = inkRole("textOverArt").effect
        const q = inkEffectColour("textOverArt")
        return Qt.rgba(q.r, q.g, q.b, e.kind === "off" ? 0 : e.opacity)
    }

    readonly property string glassBlur: ts.glassBlur || "off"
    function glassWanted(focused, hovered) {
        if (!translucent("window")) return false
        switch (glassBlur) {
        case "always": return true
        case "focus": return focused
        case "unfocus": return !focused
        case "hover": return hovered
        case "away": return !hovered
        }
        return false
    }
    readonly property bool menuBlur: ts.menuBlur === true
    readonly property real glassContrast: ts.glassContrast !== undefined ? ts.glassContrast : 1
    readonly property real glassSaturation: ts.glassSaturation !== undefined ? ts.glassSaturation : 1
    readonly property bool wantContrast:
        translucent("window") && (glassContrast !== 1 || glassSaturation !== 1)
    readonly property int glassHoverDelay: ts.glassHoverDelay !== undefined ? ts.glassHoverDelay : 0
    readonly property int hoverFadeMs: ts.hoverFadeMs !== undefined ? ts.hoverFadeMs : 180
    readonly property string backgroundKey: JSON.stringify(ts.background || ({ type: "none" }))
    readonly property var background: JSON.parse(backgroundKey)
    readonly property string bgDepth: Bg.depthOf(background)
    property var bgLive: null
    readonly property string backgroundColoursKey: {
        const dep = roleGen, d2 = p
        const out = []
        const add = (c) => {
            if (c.a < 0.05) return
            for (const o of out) if (Math.abs(o.r - c.r) + Math.abs(o.g - c.g) + Math.abs(o.b - c.b) < 0.25) return
            out.push(Qt.rgba(c.r, c.g, c.b, 1))
        }
        for (const r of ["accent", "highlight", "graph", "scrubber", "tabLine", "sliderFill", "toggleOn"]) add(roleColour(r))
        const a = roleColour("accent")
        const h = a.hslHue < 0 ? 0 : a.hslHue, s = Math.max(0.35, a.hslSaturation), l = Math.min(0.65, Math.max(0.4, a.hslLightness))
        add(Qt.hsla((h + 0.11) % 1, s, l, 1))
        add(Qt.hsla((h + 0.89) % 1, s, l, 1))
        if (out.length < 3) add(Qt.hsla(h, s * 0.6, Math.min(0.8, l + 0.2), 1))
        return JSON.stringify(out.slice(0, 4).map(c => String(c)))
    }
    readonly property var backgroundColours: JSON.parse(backgroundColoursKey)

    readonly property int systemCornerRadius:
        Qt.platform.os === "windows" && typeof WindowCtl !== "undefined" && WindowCtl && WindowCtl.systemFrame === true
            ? WindowCtl.systemCornerRadius : -1
    readonly property int themeWindowRadius: ts.windowRadius !== undefined ? ts.windowRadius : 4
    readonly property int themeWindowRadiusBottom: ts.windowRadiusBottom !== undefined && Number(ts.windowRadiusBottom) >= 0
                                                   ? Number(ts.windowRadiusBottom) : themeWindowRadius
    readonly property int windowRadius: systemCornerRadius < 0 ? themeWindowRadius
        : themeWindowRadius > 0 || themeWindowRadiusBottom > 0 ? systemCornerRadius : 0
    readonly property string pageCorners: ts.pageCorners || "none"
    readonly property string windowBorderFit: ts.windowBorderFit || "window"
    readonly property string headerGroup: ts.headerGroup || "separate"
    readonly property bool borderSides: ts.borderSides === true
    function borderSide(k) {
        if (!windowBorder) return 0
        return Number(borderSides && ts[k] !== undefined ? ts[k] : windowBorderWidth)
    }
    readonly property real borderLeft: borderSide("borderLeft")
    readonly property real borderTop: borderSide("borderTop")
    readonly property real borderRight: borderSide("borderRight")
    readonly property real borderBottom: borderSide("borderBottom")
    readonly property real borderOuterWidth: windowBorder ? Number(ts.borderOuterWidth || 0) : 0
    readonly property real borderInnerWidth: windowBorder ? Number(ts.borderInnerWidth || 0) : 0
    readonly property bool borderTitle: windowBorder && ts.borderTitle === true
    readonly property bool borderMaximized: ts.borderMaximized === true
    readonly property var windowShape: ts.windowShape && typeof ts.windowShape === "object"
                                       && ("corners" in ts.windowShape || "path" in ts.windowShape || "image" in ts.windowShape)
                                       ? ts.windowShape : null
    function roundedShape(top, bottom) {
        if (!(top > 0) && !(bottom > 0)) return null
        return { corners: [{ style: "round", size: top }, { style: "round", size: top },
                           { style: "round", size: bottom }, { style: "round", size: bottom }] }
    }
    function shapeFor(top, bottom) {
        if (windowShape) return windowShape
        return roundedShape(top, bottom)
    }
    function panelShapeFor(top, bottom) {
        if (windowShape && "corners" in windowShape) return windowShape
        return roundedShape(top, bottom)
    }
    readonly property var frameBands: {
        const dep = p, dep2 = ts
        const wf = typeof ThemeBackend !== "undefined" && ThemeBackend.drawnSetting ? ThemeBackend.drawnSetting("windowFrame") : ts.windowFrame
        const bs = wf && typeof wf === "object" ? wf.bands : null
        if (bs && bs.length > 0) {
            const out = []
            for (let i = 0; i < Math.min(8, bs.length); ++i) out.push(bs[i])
            return out
        }
        const deep = Math.max(borderLeft, borderTop, borderRight, borderBottom)
        const out = []
        if (borderOuterWidth > 0) out.push({ width: borderOuterWidth, role: "windowBorderOuter" })
        const mid = Math.max(0, deep - borderOuterWidth - borderInnerWidth)
        if (mid > 0) out.push({ width: mid, role: "windowBorder" })
        if (borderInnerWidth > 0) out.push({ width: borderInnerWidth, role: "windowBorderInner" })
        return out
    }
    readonly property real frameDepth: {
        let at = 0
        for (const b of frameBands) at += Math.max(0, Number(b.width) || 0)
        return at
    }
    function frameTopUntitled(frT) { return frT > 0 || frameDepth > 0 ? Math.max(frT, Math.ceil(frameDepth)) : frT }
    readonly property real borderSoftOuter: Math.max(0, Number(ts.borderSoftOuter || 0))
    readonly property real borderSoftInner: Math.max(0, Number(ts.borderSoftInner || 0))
    readonly property real borderSoftBands: Math.max(0, Number(ts.borderSoftBands || 0))
    readonly property string borderSoftCurve: ["linear", "smooth", "glow"].indexOf(String(ts.borderSoftCurve || "")) >= 0
                                              ? String(ts.borderSoftCurve) : "smooth"
    readonly property real borderTitleRim: borderTitle ? Math.max(0, Number(ts.borderTitleRim || 0)) : 0
    readonly property bool borderTitleFade: borderTitle && ts.borderTitleFade === true
    readonly property int windowRadiusBottom: systemCornerRadius < 0 ? themeWindowRadiusBottom : windowRadius
    readonly property bool windowBorder: ts.windowBorder === true
    readonly property color windowBorderColor: roleColour("windowBorder")
    readonly property int windowBorderWidth: ts.windowBorderWidth !== undefined ? ts.windowBorderWidth : 1
}
