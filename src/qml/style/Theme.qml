pragma Singleton
import QtQuick
import "../components/bgcontrols.js" as Bg
import "roles.js" as Roles
import "glyphsets.js" as GlyphSets
import "../components/shadows.js" as Shadows
import QtQuick.Window

// Theme singleton over ThemeBackend (C++ ThemeStore: resolved palette and
// merged settings). Components use only this, never ThemeBackend directly.
// Format v3: a palette entry is a role (see the top of ThemeStore.cpp). role(name)
// gives the whole role for Surface.qml; the same-named property gives the colour
// with opacity folded in, for plain Rectangles.
QtObject {
    id: themeRoot
    readonly property var p: typeof ThemeBackend !== "undefined" ? ThemeBackend.palette : ({})
    readonly property var ts: typeof ThemeBackend !== "undefined" ? ThemeBackend.settings : ({})
    // Bumped on palette change to end Surface/BlendSurface latches; otherwise a
    // theme that styled every role leaves its chains, hidden but still walked, in one
    // that styles none (Dark Glass after a bevelled theme: 354 vs 232ms polish/drag).
    property int paletteGen: 0
    readonly property Connections paletteWatch: Connections {
        target: typeof ThemeBackend !== "undefined" ? ThemeBackend : null
        function onPaletteChanged() { Theme.paletteGen++ }
    }
    // One counter per resolved role, ink and entry, moved when a palette key it
    // was read from moves (ThemeStore.paletteMoved). role(), inkRole() and
    // entryOf() depend on their counter and not on `p`, so an edit re-runs only
    // the bindings of what it moved: one role, 5,000 bindings to its own few.
    // keysGen moves when keys come or go: every reader runs once.
    // Without them (a test runner, the preview baker) `p` is the dependency.
    readonly property bool rev: typeof ThemeBackend !== "undefined" && ThemeBackend !== null && ThemeBackend.paletteMoves === true
    property int keysGen: 0
    // key -> the counters read from it; the counters, held here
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
            // the new palette, before anything re-reads a role from it
            Theme.memo.pal = ThemeBackend.palette
            // every reader reads keysGen (memoGen), so all of them run once
            if (all) { ++Theme.keysGen; return }
            // each counter once, however many of its keys moved
            const id = ++Theme.memo.move
            for (let i = 0; i < keys.length; ++i) {
                const l = Theme.readers[keys[i]]
                if (l === undefined) continue
                for (let j = 0; j < l.length; ++j) if (l[j].stamp !== id) { l[j].stamp = id; ++l[j].v }
            }
        }
    }
    // the palette, read without depending on it
    function pal() {
        if (!rev) return p
        if (memo.pal === null) memo.pal = p
        return memo.pal
    }
    // the palette as roleFrom reads it, noting each key it reads
    function recording(keys) {
        return new Proxy(pal(), { get: (t, k) => {
            if (typeof k === "string" && keys.indexOf(k) < 0) keys.push(k)
            return t[k]
        } })
    }

    // Default backdrop for adaptive surfaces: Main sets it once to the background
    // layer. A ShaderEffectSource reads only its own window, so Surface checks the
    // window and the settings, EQ and metadata windows fall back to hardware inversion.
    property Item backdrop: null
    // The main window's background layer, which the structural surfaces that
    // ask for it (Surface.overBackground) draw over their fill. Main sets it.
    property Item bgOver: null
    property bool bgOverDrawn: false
    // A reader of `backdrop` holds its window's ground: this one in Main's window,
    // MeloWindow's meloGround in another, none in a window without one. It samples
    // the ground's readItem (GroundPictures).
    function groundOf(win) {
        if (!win) return null
        if (backdrop && backdrop.Window.window === win) return backdrop
        return win.meloGround !== undefined ? win.meloGround : null
    }
    function groundFor(b, win) { return b !== null && b === backdrop ? groundOf(win) : null }
    // Title inks, and any contrast ink on a title band (an item with titleBand), invert the
    // painted bar and button faces, not the window's ground.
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
    // raw: the ground's own layer, for a reader inside one of its pictures
    function sampled(b, win, raw) {
        const g = groundFor(b, win)
        if (!g) return b
        return g.readItem && !raw ? g.readItem : g
    }
    // Main's ground counts its readers in adaptiveUsers, a window's on itself
    function holdGround(g, d) {
        if (!g) return
        if (g === backdrop) adaptiveUsers += d
        else if (g.groundReaders !== undefined) g.groundReaders += d
    }
    function readable(b, win) {
        const s = sampled(b, win)
        return s !== null && !!win && s.Window.window === win
    }
    // Pictures drawn over a ground (page panel, video, art), which readers over them
    // sample through GroundPictures.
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

    // One fill cache per window, registered here. Shared masks and edge fields are
    // layers, whose textures belong to the window they render in, so the cache is an
    // item under each contentItem (FillCache.qml). The window's child list is the
    // register, not a Map: V4 holds QObject wrappers weakly, so a collected wrapper
    // returns as a new object and a Map keyed on it misses and builds a second cache.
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
    // A texture in `win` for a ShaderEffect sampler with nothing to read: Qt warns
    // "Texture tN is not assigned a valid texture provider" for a null one.
    readonly property var blankMemo: ({ win: null, item: null })
    function blankFor(win) {
        if (!win) return null
        if (blankMemo.win === win && blankMemo.item) return blankMemo.item
        const c = fillCache(win)
        blankMemo.win = win
        blankMemo.item = c ? c.blank : null
        return blankMemo.item
    }
    // Adaptive readers on screen. `anyAdaptive` is about the palette; a role used
    // only by a menu would otherwise run the offscreen pass every frame. HueLum is the
    // only backdrop sampler, so it holds while ready and visible.
    property int adaptiveUsers: 0
    property int adaptiveLive: 0    // every adaptive reader on screen, whatever it reads

    // Whether any layer of any role is adaptive (not just the bottom one: an
    // adaptive layer over a plain colour still reads the ground). The ground texture
    // costs a full-window offscreen pass a theme that adapts nothing should not pay.
    readonly property bool anyAdaptive: {
        for (let i = 0; i < surfaceRoles.length; ++i)
            if (hasAdaptive(p[surfaceRoles[i]])) return true
        for (let i = 0; i < inkRoles.length; ++i)
            if (hasAdaptive(p[inkRoles[i]])) return true
        // an ink's halo, the over-artwork outline's default included
        for (let i = 0; i < inkRoles.length; ++i)
            if (hasAdaptive(inkRole(inkRoles[i]).effect.colour)) return true
        return false
    }

    // The role table (roles.js), as lookups: chain, parent, type, def, and the lists below.
    readonly property var tree: Roles.build()
    // every role a Surface draws with an opacity of its own
    readonly property var surfaceRoles: tree.surfaces
    // Floating over content rather than over the desktop: these keep their
    // own opacity under Amount, or a translucent theme would put the view's
    // own text through the panel covering it.
    readonly property var floatingRoles: tree.floating

    // ---- reading an entry -------------------------------------------------
    // An entry is a colour string or an object; these answer the same for either.
    // Where only one value can be had, a stack stands for its bottom layer (~130 plain
    // Texts take only a colour); whole-stack drawers ask for `layers`. Layers from C++
    // are a QVariantList, which fails Array.isArray, hence isList.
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
        // Qt.color throws on anything that is not a colour, and a throwing
        // binding takes down everything downstream of it — so a value that
        // cannot be one is the fallback, not an exception.
        if (s.length === 0 || s.indexOf(":") >= 0) return Qt.color(fb)
        return Qt.color(s)
    }
    // The desktop's palette; its change re-runs whatever read a sentinel.
    readonly property SystemPalette desktop: SystemPalette {}
    function isSystem(s) {
        return typeof s === "string" && (s === "systemaccent" || s.startsWith("systemaccent:")
                                         || (s.startsWith("system:") && s.length > 7))
    }
    // the desktop roles melo reads, by their names on screen (ThemeFormat::desktopRoleName)
    readonly property var desktopRoles: [
        { role: "accent", name: "Accent" }, { role: "accentHover", name: "Accent hover" },
        { role: "window", name: "Window" }, { role: "base", name: "Base" },
        { role: "elevated", name: "Elevated" }, { role: "overlay", name: "Overlay" },
        { role: "hover", name: "Hover" }, { role: "selected", name: "Selected" },
        { role: "border", name: "Border" }, { role: "borderStrong", name: "Strong border" },
        { role: "text", name: "Text" }, { role: "textSoft", name: "Soft text" },
        { role: "textDim", name: "Dim text" }, { role: "textFaint", name: "Faint text" }
    ]
    // a desktop colour in words: "desktop strong border"; "" for any other value
    function desktopWords(s) {
        if (!isSystem(s)) return ""
        const role = s.startsWith("system:") ? s.slice(7) : "accent"
        const r = desktopRoles.find(d => d.role === role)
        return "desktop " + (r ? r.name.toLowerCase() : role)
    }
    // "systemaccent[:x]" or "system:<role>" as the colour it is now, or ""
    function systemColour(s) {
        if (!isSystem(s)) return ""
        const accent = desktop.highlight.toString()   // the dependency
        if (typeof ThemeBackend !== "undefined" && ThemeBackend !== null) return ThemeBackend.systemColour(s)
        if (!s.startsWith("system:")) return accent
        const r = s.slice(7)
        return r === "accent" ? accent : r === "window" ? desktop.window.toString()
             : r === "text" ? desktop.windowText.toString() : r === "base" ? desktop.base.toString() : ""
    }
    // A stack's blend is its bottom layer's: that layer meets the surface's
    // backdrop, which BlendSurface applies. Upper layers blend inside the fill renderer.
    function blendOf(raw) {
        const v = base(raw)
        return (v !== null && typeof v === "object" && v.blend) ? String(v.blend) : ""
    }
    // "colour", "adaptive", or a styled kind
    // THE FILLS: melo's own in styled.frag, by index, and any a plugin ships
    // as a .qsb of its own, named "<pluginId>.<fillId>". Each kind declares
    // whether it reads the base colour and/or the editable palette.
    readonly property var builtinFills: [
        // base: the kind paints the entry's own colour. palette: the kind takes a list
        // of colours; with none it reverts to its classic look (prism = cosine rainbow,
        // aurora = green/violet, fire = gold to white). The shader draws the first six stops.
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
        // Appended, never reordered: a fill's place here is its code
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
    // Filters: kinds that draw nothing, only change the layers under them (an
    // adjustment layer / backdrop-filter). Append only: a filter's index is its code.
    // Options live in fillOptionTables.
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
    // 1-based, the branch in stackblend.frag; 0 is no filter
    function filterIndex(kind) { return filterNames.indexOf(kind) + 1 }
    function filterName(kind) { const i = filterNames.indexOf(kind); return i >= 0 ? filterKinds[i].name : kind }
    // Whether any layer has a given source (`source` is only the bottom layer's).
    // Asked of every role, so these allocate nothing: going through layersOf() filled
    // the JS heap and triggered GUI-thread GC.
    function layerAt(v, i) {
        const ls = (v !== null && typeof v === "object" && isList(v.layers)) ? v.layers : null
        return ls === null ? (i === 0 ? v : undefined) : ls[i]
    }
    function layerCount(v) {
        const ls = (v !== null && typeof v === "object" && isList(v.layers)) ? v.layers : null
        return ls === null ? 1 : ls.length
    }
    // the kind lists are read once: each read inside a binding is another guard
    function anyStyled(v) {
        const n = layerCount(v), sk = styledKinds
        for (let i = 0; i < n; ++i) if (sk.indexOf(sourceOf(layerAt(v, i))) >= 0) return true
        return false
    }
    // Does this need the layer renderer (layered, below). A fill does, and so
    // does a stack of plain colours — nothing else composites them, and the
    // flat Rectangle a surface falls back to can only paint one colour.
    function anyFilter(v) {
        const n = layerCount(v), fn = filterNames
        for (let i = 0; i < n; ++i) if (fn.indexOf(sourceOf(layerAt(v, i))) >= 0) return true
        return false
    }
    // counted, not built: asked of every surface on every palette change
    function layered(v) { return anyStyled(v) || anyFilter(v) || layerTotal(v) > 1 }
    // layersOf(v).length
    // a stack of plain colours as the colour it composites to; any other entry as it is
    function flatOr(v) { return v !== null && typeof v === "object" && v["@flat"] !== undefined ? v["@flat"] : v }
    function layerTotal(v) {
        // a stack of plain colours, composited when the palette resolved (ThemeFormat::flatStack)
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
    // 1-based index into styled.frag for a built-in, 0 for a plugin's own shader
    function fillIndex(kind) { const i = builtinFills.findIndex(f => f.kind === kind); return i + 1 }
    function fillShader(kind) { const f = fillOf(kind); return f && f.shader ? f.shader : "" }
    function fillBase(kind) { const f = fillOf(kind); return f ? f.base === true || (f.colours !== undefined && f.colours >= 1) : false }
    function fillPalette(kind) { const f = fillOf(kind); return f ? f.palette === true || (f.colours !== undefined && f.colours >= 2) : false }
    function fillName(kind) { const f = fillOf(kind); return f ? f.name : kind }
    function fillShape(kind) { const f = fillOf(kind); return f ? f.shape === true : false }
    // An entry as one hex code, and back. Letter tags past f separate segments;
    // every lever is a byte.
    //   #RRGGBB[AA]                          colour
    //   sKKSSCCAA[RRGGBB]                    fill: kind, speed, scale, angle, colour2 when the kind takes one
    //   fKK                                  a filter, by its place in filterKinds; no levers
    //   kN<byte per option>                  the kind's own options, in its table's order, each
    //                                        a byte across the option's range
    //   pHHHHSSCCAA[RRGGBB]                  a plugin's fill: HHHH is the 16-bit hash of "pluginId.fillId"
    //   cHHLLSSAA                            contrast: hue, lum, sat, opacity
    //   bK                                   blend: 1 multiply 2 screen 3 darken 4 lighten 5 subtract
    //   oAA                                  this layer's opacity
    //   tAA                                  this layer's phase, 0..1 of a turn
    //   mKAA                                 this layer's mask: kind (1 edge, 2 core), band in px
    //   wK                                   what the pattern is anchored to (1 item, 2 scroll)
    //   +                                    the next layer, bottom to top
    //   eKSSFFXXYYAA(RRGGBB|cHHLLSSAA)       effect: kind (1 glow 2 outline 3 shadow), size, soft, dx, dy,
    //                                        opacity, then its colour or a contrast — once, after the stack
    // Only Copy/Paste read codes, so length is unconstrained. A code from a newer melo
    // (unknown tag, truncated segment) keeps what parsed before it; a malformed
    // colour is rejected.
    // Bytes: signed levers (speed, contrast amounts) are (v + 1) / 2; dx, dy are
    // (v + 8) / 16; scale and size are v / 8; angle is v / 360; opacity and softness
    // are v. A plugin fill decodes only where the plugin is installed, else reads as
    // its colour. An image fill's path is not in the code.
    // Append only: the index is what a saved code carries, and stackblend.frag's mode
    // numbers are these indices. The first six are hardware blend factors; the rest
    // read the destination, which in a stack means compositing the layers below first.
    readonly property var blendCodes: ["", "multiply", "screen", "darken", "lighten", "subtract",
                                       "overlay", "colour dodge", "colour burn", "hard light",
                                       "soft light", "difference", "exclusion",
                                       "hue", "saturation", "colour", "luminosity",
                                       // past the W3C set: Krita's and GIMP's, one line each
                                       "linear burn", "linear dodge", "linear light", "vivid light",
                                       "pin light", "hard mix", "divide", "grain extract",
                                       "grain merge", "geometric mean", "negation", "reflect",
                                       "glow", "allanon"]
    // The six a BlendRect can do on its own. The rest need stackblend.frag,
    // and so only exist between the layers of a stack — never between an entry
    // and the window behind it, which nothing captures.
    readonly property var hardwareBlends: ["", "multiply", "screen", "darken", "lighten", "subtract"]
    function blendIsHardware(name) { return hardwareBlends.indexOf(String(name || "")) >= 0 }
    // Does this stack need the compositing chain. a mode past the blend
    // factors has to read what is under it, and so does darken — it is a Min
    // blend, which BlendRect refuses for a texture. One definition, because
    // the renderer and the number the picker shows must not drift apart.
    function stackChains(layers) {
        for (let i = 1; i < layers.length; ++i) {
            if (isFilter(layers[i].source)) return true   // it reads what is under it
            const b = String(layers[i].blend || "")
            if (b.length > 0 && (!blendIsHardware(b) || b === "darken")) return true
        }
        return false
    }
    // The kinds styled.frag draws from a place in the window alone: no edge, size or uv of the item
    readonly property var windowKinds: ["rainbow", "prism", "foil", "lava", "plasma", "aurora", "agate", "opal",
                                        "nebula", "mercury", "gyroid", "kaleido", "raster", "cloud", "comic"]
    // A layer that is the same picture for every item at one place in the window, and still:
    // a window's one texture of it can stand for each item's own (FillCache.fill)
    function windowStill(L) {
        return L !== null && L !== undefined && windowKinds.indexOf(L.source) >= 0
            && String(L.space || "window") === "window" && String(L.mask || "all") === "all"
            && String(L.blend || "").length === 0 && layerAlpha(L) >= 1 && !fillMoves(L.source, L.params)
    }
    function windowKey(L) {
        return "w:" + JSON.stringify([L.source, String(L.colour), L.params, L.phase, L.tint, L.tintAt])
    }
    // Draw cost of one instance of a stack: alpha-over and blend-factor layers are
    // one draw each; the chain is a render target per rung (a filter rung one pass,
    // a fill rung two). Inks instantiate per label, so this multiplies by label count.
    function stackPasses(v) {
        const ls = layersOf(v)
        if (!stackChains(ls)) return ls.length
        let fills = 0
        for (let i = 0; i < ls.length; ++i) if (!isFilter(ls[i].source)) ++fills
        // The bottom layer has no rung: its own texture is what the first
        // rung composites onto, so a rung there would copy it. Except when
        // its own alpha has to be applied first, which only a rung can do.
        const b = ls[0]
        const opaque = !isFilter(b.source)
                       && layerAlpha(b) >= 1
        return fills + ls.length + (opaque ? 0 : 1)
    }
    function blendIndex(name) { const i = blendCodes.indexOf(String(name || "")); return i > 0 ? i : 0 }
    // the whole shape, a band at its edge, or everything inside that band
    readonly property var maskModes: ["all", "edge", "core"]
    // What the pattern is anchored to:
    //   window  one pattern across the window; moving items slide across it (default)
    //   item    restarts in each item
    //   scroll  one pattern across the scrolled content; items keep their slice
    readonly property var fillSpaces: ["window", "item", "scroll"]
    // A kind's own options: what each of the eight par2/par3 floats means for that
    // kind (name, label, range, default, slot). The picker builds its settings from
    // this table. A kind that declares none pays for two zeroed uniforms.
    readonly property var fillOptionTables: ({
        image:    [{ name: "fit", label: "fit", from: 0, to: 5, step: 1, value: 0, slot: 0 },
                   { name: "anchor", label: "anchor", from: 0, to: 8, step: 1, value: 0, slot: 1 },
                   // -1 follows the anchor; an explicit point stays there as zoom changes.
                   { name: "focusX", label: "focus x", from: -1, to: 1, step: 0.01, value: -1, slot: 2 },
                   { name: "focusY", label: "focus y", from: -1, to: 1, step: 0.01, value: -1, slot: 3 },
                   { name: "sliceLeft", label: "left", from: 0, to: 255, step: 1, value: 8, slot: 4 },
                   { name: "sliceTop", label: "top", from: 0, to: 255, step: 1, value: 8, slot: 5 },
                   { name: "sliceRight", label: "right", from: 0, to: 255, step: 1, value: 8, slot: 6 },
                   { name: "sliceBottom", label: "bottom", from: 0, to: 255, step: 1, value: 8, slot: 7 },
                   // appended: older codes stop before these and read their defaults.
                   // Sharp samples the nearest source pixel; a scale above 0 draws tiles and
                   // native at that many px per source pixel (0 keeps the 800px tile unit)
                   { name: "pixels", label: "pixels", toggle: ["smooth", "sharp"], value: 0, slot: 8 },
                   { name: "pixelScale", label: "scale", from: 0, to: 16, step: 0.05, value: 0, slot: 9 },
                   { name: "repeat", label: "repeat", toggle: ["both", "across", "down"], value: 0, slot: 10 }],
        // Stop positions across the item; 0 is even spacing. Placed stops let a ramp
        // hold then fall (an XP caption bar), which even stops cannot express; two stops
        // at one place make a hard line.
        gradient: [{ name: "repeat",   label: "repeat",   from: 0.1,  to: 4,    step: 0.05, value: 0.5,  slot: 0, when: { fit: 0 } },
                   { name: "fit",      label: "span",     toggle: ["repeat", "item", "bands"],            value: 0,    slot: 1 },
                   { name: "stop1",    label: "at 1",     from: 0,    to: 0.95, step: 0.005, value: 0,   slot: 2, when: { fit: 1 }, needsStops: true },
                   { name: "stop2",    label: "at 2",     from: 0,    to: 0.95, step: 0.005, value: 0,   slot: 3, when: { fit: 1 }, needsStops: true },
                   { name: "stop3",    label: "at 3",     from: 0,    to: 0.95, step: 0.005, value: 0,   slot: 4, when: { fit: 1 }, needsStops: true },
                   { name: "stop4",    label: "at 4",     from: 0,    to: 0.95, step: 0.005, value: 0,   slot: 5, when: { fit: 1 }, needsStops: true },
                   { name: "stop5",    label: "at 5",     from: 0,    to: 0.95, step: 0.005, value: 0,   slot: 6, when: { fit: 1 }, needsStops: true },
                   { name: "stop6",    label: "at 6",     from: 0,    to: 0.95, step: 0.005, value: 0,   slot: 7, when: { fit: 1 }, needsStops: true }],

        // A lit dome: colours land by angle from the light, first at the lit pole,
        // last on the unlit side, both ends holding (a broad highlight and a flat far
        // side). With no colours the entry's own colour is lit.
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
        // Ink (outline) and relief (cel shadow) are independent; lower relief is a
        // deeper shadow, never another black edge. Both default to 1. Edge is auto (share
        // of the smaller side * scale * percentage) or px. `toggle` options are bytes;
        // `when` picks visible rows. Append only, so older codes' bytes still land.
        toon:     [{ name: "ink",      label: "ink",      from: 0,    to: 4,    step: 0.05, value: 1,    slot: 0 },
                   { name: "relief",   label: "relief",   from: 0.15, to: 1.8,  step: 0.01, value: 1,    slot: 1 },
                   { name: "edge",      label: "edge",  unit: "px", from: 0.5,  to: 24,   step: 0.1,  value: 4,    slot: 3, when: { edgeAuto: 0 } },
                   { name: "edgeAuto",  label: "edge",  toggle: ["px", "auto"],                        value: 1,    slot: 4 },
                   { name: "edgeScale", label: "edge",  unit: "%",  from: 25,   to: 400,  step: 5,    value: 100,  slot: 5, when: { edgeAuto: 1 } },
                   // Append, even when using a vacant earlier uniform slot:
                   // compact codes store options in TABLE order, not slot order.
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
        // ...and how far in from the edge a contour's rings reach: auto is the
        // field's usual 31px, times the percentage; the field is measured as
        // far as either asks, up to 128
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
        // THE FILTERS. A filter is nothing but its options.
        pixelate:  [{ name: "size",     label: "size",     from: 2,    to: 64,   step: 1,    value: 8,    slot: 0 },
                    { name: "fit",      label: "fit",      toggle: ["corner", "centre", "whole"],         value: 2,    slot: 1 }],
        // posterize: bands of OKLab lightness; poster also bands chroma and hue, grain breaks
        // the edges with blue noise, colours takes the nearest of the chosen colours (`pal`)
        posterize: [{ name: "levels",   label: "levels",   from: 2,    to: 16,   step: 1,    value: 4,    slot: 0, when: { styleNot: 3 } },
                    { name: "style",    label: "style",    toggle: ["bands", "poster", "grain", "colours"], value: 0, slot: 1 },
                    { name: "count",    label: "count",    from: 2,    to: 16,   step: 1,    value: 4,    slot: 2, when: { style: 3 } }],
        threshold: [{ name: "level",    label: "level",    from: 0.02, to: 0.98, step: 0.01, value: 0.5,  slot: 0 }],
        hueshift:  [{ name: "degrees",  label: "degrees",  from: 0,    to: 360,  step: 1,    value: 180,  slot: 0 }],
        contrast:  [{ name: "amount",   label: "amount",   from: 0,    to: 3,    step: 0.05, value: 1.5,  slot: 0 }],
        saturate:  [{ name: "amount",   label: "amount",   from: 0,    to: 3,    step: 0.05, value: 2,    slot: 0 }],
        // dither: cells of `size` px, lifted by `contrast`, reduced to `levels` a channel or to
        // that many chosen colours (`pal`); diffusion is error diffusion where it can run (a
        // picture at decode: Ostromoukhov's shares by level) and blue noise where it cannot (the shaders)
        dither:    [{ name: "size",     label: "size",     from: 1,    to: 4,    step: 1,    value: 1,    slot: 0 },
                    { name: "levels",   label: "levels",   from: 2,    to: 8,    step: 1,    value: 2,    slot: 1 },
                    // strength: the texture, TIP's "Nearest (bias)" spread; at 1 a tone breaks up only
                    // within a set's count of its nearest colour, so flat ground stays flat; 2 dithers every tone
                    { name: "strength", label: "strength", from: 0,    to: 2,    step: 0.05, value: 1,    slot: 2 },
                    // noise and dots stay for themes that name them; the window offers the rest
                    { name: "pattern",  label: "pattern",  toggle: ["bayer", "noise", "dots", "blue", "diffuse"], value: 3, slot: 3, offered: [0, 3, 4] },
                    // the light diffusion carries its error in; ordered offsets the colour as stored, as TIP does
                    { name: "gamma",    label: "gamma",    toggle: ["sRGB", "linear"],                     value: 1,    slot: 4, when: { pattern: 4 } },
                    { name: "fit",      label: "fit",      toggle: ["corner", "centre", "whole"],         value: 2,    slot: 5 },
                    { name: "contrast", label: "contrast", from: 1,    to: 2,    step: 0.05, value: 1,    slot: 6 },
                    { name: "set",      label: "colours",  toggle: ["levels", "chosen"],                  value: 0,    slot: 7 },
                    // which chosen colour is nearest: lightness alone, OKLab, sRGB, or OKLab with hue counted twice
                    { name: "match",    label: "match by", toggle: ["lightness", "colour", "RGB", "hue"],  value: 1,    slot: 8, when: { set: 1 } },
                    // tone before the reduction: levels, a midtone curve, an offset; auto levels
                    // stretch each picture by its own 1st and 99th percentile (art only)
                    { name: "brightness", label: "brightness", from: -0.5, to: 0.5, step: 0.01, value: 0,   slot: 9 },
                    { name: "midtones", label: "midtones", from: 0.4,  to: 2.5,  step: 0.05, value: 1,    slot: 10 },
                    { name: "black",    label: "black",    from: 0,    to: 0.5,  step: 0.01, value: 0,    slot: 11, when: { autoNot: 1 } },
                    { name: "white",    label: "white",    from: 0.5,  to: 1,    step: 0.01, value: 1,    slot: 12, when: { autoNot: 1 } },
                    { name: "auto",     label: "auto levels", toggle: ["off", "on"],                      value: 0,    slot: 13 },
                    // error diffusion's share of the error passed on, and back and forth along rows
                    // pictures only: a surface and the video draw diffusion as blue noise
                    { name: "spread",   label: "spread",   from: 0,    to: 1,    step: 0.05, value: 0.8,  slot: 14, when: { pattern: 4 }, picturesOnly: true },
                    { name: "serpentine", label: "serpentine", toggle: ["off", "on"],                    value: 1,    slot: 15, when: { pattern: 4 } },
                    // outlines kept: the dither or the carried error eased where the picture has an edge;
                    // a ramp has no edge for it to act on
                    { name: "edges",    label: "edges",    from: 0,    to: 1,    step: 0.05, value: 1,    slot: 16, needsEdges: true }],
        scanlines: [{ name: "pitch",    label: "pitch",    from: 2,    to: 16,   step: 1,    value: 4,    slot: 0 },
                    { name: "darkness", label: "darkness", from: 0,    to: 1,    step: 0.05, value: 0.5,  slot: 1 }],
        tint:      [],
        // its colours are `pal`, beside these: see paletteColours
        palette:   [{ name: "count",    label: "count",  from: 2,    to: 16,   step: 1,    value: 4,    slot: 0 },
                    { name: "dither",   label: "dither",   toggle: ["none", "ordered"],                    value: 0,    slot: 1 },
                    { name: "size",     label: "size",     from: 1,    to: 8,    step: 1,    value: 1,    slot: 2, when: { dither: 1 } }],
        // depth: an old display's colours (depthSet); the rung reads filterPars' vectors, not these slots
        depth:     [{ name: "mode",     label: "mode",     toggle: ["1-bit", "CGA", "EGA / VGA", "Mac 16", "3-3-2", "web-safe", "high colour 15", "high colour 16", "custom"],
                      value: 2, slot: 0, menu: true },
                    { name: "cga",      label: "palette",  toggle: ["0 low", "0 high", "1 low", "1 high"],  value: 3,    slot: 1, when: { mode: 1 } },
                    { name: "r",        label: "bits R",   from: 1,    to: 8,    step: 1,    value: 4,    slot: 2, when: { mode: 8 } },
                    { name: "g",        label: "bits G",   from: 1,    to: 8,    step: 1,    value: 4,    slot: 3, when: { mode: 8 } },
                    { name: "b",        label: "bits B",   from: 1,    to: 8,    step: 1,    value: 4,    slot: 4, when: { mode: 8 } },
                    { name: "match",    label: "match by", toggle: ["lightness", "colour", "RGB", "hue"],  value: 1,    slot: 5, when: { mode: [0, 1, 2, 3] } }]
    })
    // The IBM PC's 16 RGBI colours as the 5153 shows them, brown's green halved; EGA's default
    // palette and VGA's default DAC (6-bit 0x2a, 0x15: x255/63) are the same.
    // Source: IBM CGA, EGA and VGA Technical References; Wikipedia, "Color Graphics Adapter".
    readonly property var rgbiColours: ["#000000", "#0000aa", "#00aa00", "#00aaaa", "#aa0000", "#aa00aa", "#aa5500", "#aaaaaa",
                                        "#555555", "#5555ff", "#55ff55", "#55ffff", "#ff5555", "#ff55ff", "#ffff55", "#ffffff"]
    // CGA 320x200: colour 0 (black) and three of rgbiColours; palette 0 low, 0 high, 1 low, 1 high.
    // Source: IBM CGA Technical Reference, colour select register bits 4 and 5.
    readonly property var cgaSets: [[2, 4, 6], [10, 12, 14], [3, 5, 7], [11, 13, 15]]
    // The Macintosh 4-bit system palette, each 16-bit channel's high byte.
    // Source: Apple 'clut' resource 4 (System 7); Wikipedia, "List of software palettes".
    readonly property var macColours: ["#ffffff", "#fcf305", "#ff6402", "#dd0806", "#f20884", "#4600a5", "#0000d4", "#02abea",
                                       "#1fb714", "#006411", "#562c05", "#90713a", "#c0c0c0", "#808080", "#404040", "#000000"]
    // A depth layer's set: `colours` for a fixed palette, else `levels` a channel, 2^bits; the
    // shaders take each channel to its nearest level, k x 255 / (levels - 1).
    // Web-safe: 6 a channel, 00 33 66 99 cc ff. Source: Netscape's 216-colour cube; Wikipedia, "Web colors".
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
    // A dither directly under a depth dithers to the depth's set: its colours, or its levels a channel
    function ditherFed(d, above) {
        if (d === null || d === undefined || above === null || above === undefined || sourceOf(above) !== "depth") return d
        const up = styledOf(above).own, s = depthSet(up)
        const own = Object.assign({}, styledOf(d).own)
        if (s.colours) { own.set = 1; own.levels = s.colours.length; own.depthPal = s.colours; own.match = depthMatch(up) }
        else { own.set = 0; own.depthLevels = s.levels }
        return Object.assign({}, typeof d === "object" ? d : ({}), { source: "dither", params: own })
    }
    // tint's two ends and the colours between them: a colour, a role or a tint each, in the fill cog
    // beside the other filters' options
    readonly property var tintEndOptions: [{ name: "dark", label: "dark", fallback: "text" },
                                           { name: "mids", label: "between", mids: true },
                                           { name: "light", label: "light", fallback: "window" }]
    // at most 13 between the ends: fifteen colours, what a code's one hex digit counts
    readonly property int tintMidsMost: 13
    function tintMids(params) {
        const p = params && params.own && typeof params.own === "object" ? params.own : (params || ({}))
        return isList(p.mids) ? Array.prototype.slice.call(p.mids).slice(0, tintMidsMost) : []
    }
    // A tint's colours with colours between its ends, evenly spaced over lightness, the darker end
    // first; [] for a two-colour tint (uses the two-end path)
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
    // The tint's own colour at `t` (0 its dark end, 1 its light), blended in OKLab between the
    // neighbouring stops: what a new colour between the ends starts as, so adding one moves nothing
    function tintRampAt(params, t) {
        const p = params && params.own && typeof params.own === "object" ? params.own : (params || ({}))
        const cs = [tintEndColour(p.dark, "text", true)].concat(tintMids(p).map(m => tintEndColour(m, "text", true)),
                                                                  [tintEndColour(p.light, "window", true)])
        const x = Math.max(0, Math.min(1, t)) * (cs.length - 1), k = Math.min(Math.floor(x), cs.length - 2)
        const a = oklab(cs[k]), b = oklab(cs[k + 1]), f = x - k
        return fromOklab([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f])
    }
    // a tint end as the colour picker starts on it: a role by name becomes its role layer
    function tintEndEntry(v, fallback) {
        if (v === undefined || v === null || v === "") return ({ kind: fallback })
        return typeof v === "string" && v.charAt(0) !== "#" && !isSystem(v) ? ({ kind: v }) : v
    }
    // the role a tint end follows, "" for a colour or a tint
    function tintEndRole(v, fallback) {
        const e = tintEndEntry(v, fallback)
        return e !== null && typeof e === "object" && typeof e.kind === "string" ? e.kind : ""
    }
    // How far in the edge field has to be measured for a stack: 32, the
    // field's usual reach, or the deepest contour in it rounded up to 64 or
    // 128 — the scan past 32 costs, so only a stack that asks pays.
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
    // how deep a contour's rings go, in pixels: what the shader computes too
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
    // Four of a kind's slots as a vector, from `from`: the table says which
    // slot each option takes, and an option a params object does not name is
    // at its default. What par2 and par3 are made of, for a fill's shader and
    // a filter rung alike.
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
    function fillHash(kind) {   // FNV-1a, 16 bits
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
        // The halo is the entry's, not a layer's — it is drawn around the
        // stack, so it is written once, after it.
        const e = effectOf(v)
        if (e.kind !== "off") {
            out += "e" + effectKinds.indexOf(e.kind)
                 + hex2(e.size / 8 * 255) + hex2(e.soft * 255) + hex2((e.dx + 8) / 16 * 255) + hex2((e.dy + 8) / 16 * 255)
                 + hex2(e.opacity * 255)
            // the effect's colour takes the entry's own grammar: contrast, or
            // a colour with a fill after it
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
        // #aarrggbb whose eighth character is a tag letter reads back as #aarrgg and a tag:
        // written as #rrggbb, its alpha after an h
        if (out.length === 9 && "scpbeotnmwfk".includes(out[7])) out = "#" + out.slice(3) + "h" + out.substr(1, 2)
        const src = sourceOf(v)
        if (src === "adaptive") out += contrastCode(v)
        else if (src !== "colour") out += fillCode(v)
        // A nibble holds fifteen. `b` is what every saved code already uses and
        // its meaning cannot change, so the modes past it take `n` and a byte.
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
    // A kind's own options, a byte each across the option's range, in the
    // order its table declares — which is append-only, so an older code reads
    // the options it has and leaves the rest at their defaults.
    // tint's two roles in a code: a byte each, its place here (elements.js ART_ROLES' order)
    readonly property var tintRoles: ["text", "textDim", "accent", "window", "page", "card"]
    function optionsCode(kind, pr) {
        if (kind === "tint") {
            const own = (pr && pr.own) || ({})
            // a role among tintRoles as its byte; any other end as ff and the colour it is now
            const at = (r, d) => {
                const name = r === undefined || r === null || r === "" ? d : typeof r === "string" ? r : typeof r.kind === "string" ? r.kind : ""
                const i = tintRoles.indexOf(name)
                if (i >= 0) return hex2(i)
                return "ff" + tintEndColour(r, d).toString().slice(1, 7)
            }
            // the count, then dark, the colours between, light
            const mids = tintMids(own)
            return "k" + "0123456789abcdef".charAt(2 + mids.length) + at(own.dark, "text") + mids.map(m => at(m, "text")).join("") + at(own.light, "window")
        }
        const t = fillOptions(kind)
        if (t.length === 0) return ""
        const own = pr.own || ({})
        // a count over fifteen: "k0" and the count as a byte
        let out = t.length > 15 ? "k0" + hex2(t.length) : "k" + t.length.toString(16)
        for (let i = 0; i < t.length; ++i) {
            // a toggle is one of its choices: a value between them is written as the nearest
            const o = t[i], w = own[o.name] !== undefined ? parseFloat(own[o.name]) : o.value
            const lo = optFrom(o), hi = optTo(o), v = isList(o.toggle) ? Math.round(w) : w
            out += hex2((v - lo) / (hi - lo) * 255)
        }
        // a palette's colours: "v" ("w" once stored as picks, `palv` 2), a count byte, then a role
        // byte, ff and the colour, or fe for an empty one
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
    // an option's range; a toggle has none written down and runs 0 to its last choice
    function optFrom(o) { return o.from !== undefined ? o.from : 0 }
    function optTo(o) { return o.to !== undefined ? o.to : (isList(o.toggle) ? o.toggle.length - 1 : 1) }
    function fillCode(v) {
        const src = sourceOf(v), pr = styledOf(v)
        // a filter has no levers: its kind, then its options
        if (isFilter(src)) return "f" + hex2(filterIndex(src)) + optionsCode(src, pr)
        const idx = fillIndex(src)
        let out = idx > 0 ? "s" + hex2(idx) : "p" + ("000" + fillHash(src).toString(16)).slice(-4)
        out += hex2((pr.speed + 1) / 2 * 255) + hex2(pr.scale / 8 * 255) + hex2(pr.angle / 360 * 255)
        // the palette: a count nibble, then a colour per stop. Six digits of
        // RGB, always: a colour with alpha prints as #aarrggbb, and its
        // first six digits, `aarrgg`, are a different colour.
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
            // ...and the alphas after them, only when one of them has any, so
            // every code ever written still reads as what it says. A build
            // that predates this stops at the tag and keeps the colours.
            if (translucent) {
                out += "a" + n.toString(16)
                for (let i = 0; i < n; ++i) out += hex2(alphas[i] * 255)
            }
        }
        return out + optionsCode(src, pr)
    }
    // a fill segment at i: its kind and params, and where it ends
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
                // an alpha per stop, if the code carries them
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
        // the kind's own options, if the code carries them and this build
        // knows the kind: read as many as both sides have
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
                    // on the step when that writes the same byte back, else as written: a slider
                    // narrower than 255 steps has bytes between its steps (sharpness: 120 is 46.2)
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
        // the halo parsed onto the last layer is the stack's: hoist it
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
        // enough characters left, and all of them hex: a segment cut short is
        // read as the end of what this build understands, not as NaN levers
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
            // the colour's alpha, for a #aarrggbb that layerCode writes as #rrggbb and h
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
            // how far the band's edge fades; written only when it does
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
                    if (c[i] === "s" || c[i] === "p") {   // the halo's colour is a fill
                        const f = parseFill(c, i)
                        if (f.kind) e.colour = ({ colour: e.colour, source: f.kind, params: f.params })
                        i = f.next
                    }
                }
                o.effect = e
            }
            else break   // a tag from a newer melo: keep what came before it
        }
        return Object.keys(o).length === 1 ? o.colour : o
    }
    // Roles added after themes were written follow a parent until a theme gives
    // them their own. Editors must start a new entry from the inherited entry, not the
    // flat colour, or the fill or contrast is lost.
    readonly property var entryParents: tree.parent
    // Which roles came from a swatch. `from` is inert provenance — an entry
    // whose stamp names nothing still renders — and rolesFrom is what reads
    // it, so setThemeSwatch can rewrite every role stamped with a swatch.
    // an entry as a role holds it: the value, and which swatch it uses
    function stamped(entry, id) {
        const o = (entry !== null && typeof entry === "object") ? Object.assign({}, entry) : ({ colour: String(entry) })
        o.from = String(id)
        return o
    }
    // A theme swatch is written, and every role using it with it — the one
    // place that happens, whichever window asked. An id the theme does not
    // hold yet is added under the name given.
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
            if (k.charAt(0) === "~") continue   // a bar's inline look, not a role
            const v = p[k]
            if (v !== null && typeof v === "object" && v.from !== undefined
                && String(v.from) === String(swatchId)) out.push(k)
        }
        return out
    }

    // ---- the palette as the colours it is made of ---------------------------
    // Simple mode edits colours, not roles: these find every literal colour (role,
    // stack layer, fill stop, ink halo) and group equal values. Groups are computed
    // each time and never stored, so editing one writes colours and stamps nothing.

    // A literal, or nothing. Qt's own order: a palette's 8-digit hex is
    // #AARRGGBB (applyPalette writes system colours with HexArgb), and a
    // sentinel — "systemaccent", "system:window" — is not a literal at all
    // and must be left where it is rather than folded into a group.
    function litColour(raw) {
        if (typeof raw !== "string") return null
        const s = raw.trim()
        if (!/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(s)) return null
        return Qt.color(s)
    }
    // colour ⇄ hex, in Qt's order — #AARRGGBB when there is an alpha — the
    // order the entry code, the palette and the picker's box all use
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
        const one = (role, path, e) => {   // one layer, or a whole flat entry
            if (typeof e === "string") { at(role, path, e); return }
            if (e === null || typeof e !== "object") return
            at(role, path.concat(["colour"]), e.colour)
            if (e.params !== null && typeof e.params === "object" && isList(e.params.colours))
                for (let j = 0; j < e.params.colours.length; ++j)
                    at(role, path.concat(["params", "colours", j]), e.params.colours[j])
        }
        for (const role in pal) {
            if (role.charAt(0) === "~") continue   // a bar's inline look: group recolour skips it
            const v = pal[role]
            // A STACK'S OWN colour/params ARE DEAD: layersOf reads the layers
            // and nothing else, so counting the entry's leftover fields would
            // report places no renderer ever looks at.
            if (v !== null && typeof v === "object" && isList(v.layers))
                for (let i = 0; i < v.layers.length; ++i) one(role, ["layers", i], v.layers[i])
            else one(role, [], v)
            // an ink's halo is a colour of the ENTRY, not of a layer
            if (v !== null && typeof v === "object" && v.effect !== null && typeof v.effect === "object")
                at(role, ["effect", "colour"], v.effect.colour)
        }
        return out
    }
    // Groups, most-used first: exact values, then near-equals folded into the
    // commonest (`tolerance` per channel 0..255, default 6). Alpha is not folded.
    // Greedy against the group colour, not transitive, so a ramp stays a ramp.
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
        // ties broken by hex, so the answer does not depend on the order the
        // palette happens to be written in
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
    // A palette out of c++ IS QVariantMap/QVariantList — array-like, and not
    // ours to write into. A recoloured palette is built as plain JS.
    function cloneValue(v) {
        if (v === null || v === undefined || typeof v !== "object") return v
        if (isList(v)) { const a = []; for (let i = 0; i < v.length; ++i) a.push(cloneValue(v[i])); return a }
        const o = {}
        for (const k in v) o[k] = cloneValue(v[k])
        return o
    }
    // Writes `toColour` (a colour, or a string in Qt's order) to every place the
    // group lists. Object places keep other fields; `from` stamps are left for the
    // swatch section.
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
            if (out[role] === pal[role]) out[role] = cloneValue(pal[role])   // once per role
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
    // what a source is called on screen: "adaptive" is the file's word, contrast the user's
    // an entry in a few words: its kinds bottom-up, a plain colour by its hex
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
    // reads the glyph coverage itself (an edge, a level), so a swatch of it says nothing
    function fillImage(kind) { const f = fillOf(kind); return f ? f.image === true : false }
    // a kind styled.frag draws, so a text block's one pass can (TextBlockFill)
    function drawsInStyled(kind) { return fillShader(kind) === "" && !fillImage(kind) && kind !== "adaptive" }
    // a text block's one-pass effect (TextBlockFill), made once and held: layer.effect does not keep it
    property Component blockEffect: null
    function textBlockEffect() {
        if (!blockEffect) blockEffect = Qt.createComponent(Qt.resolvedUrl("../components/TextBlockFill.qml"))
        return blockEffect
    }
    // a tint carries layers: only then does a text block look for one pass
    readonly property bool tintLayersAny: {
        if (typeof ThemeBackend === "undefined") return false
        const ts = ThemeBackend.tints
        if (!ts || !ts.length) return false
        for (let i = 0; i < ts.length; ++i) if (ts[i].layers && ts[i].layers.length > 0) return true
        return false
    }
    // A layer's strength: its opacity times its colour's alpha, except a picture, whose
    // colour is only the fallback and never hides it.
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
        // A fitted picture is pinned; only tiles scroll. Retain its saved
        // speed so switching back to tiles restores the old motion.
        return params.speed !== 0 && (kind !== "image" || imageOption(params, "fit") === 0)
    }
    // A picture layer's drive, `params.drive`: a value (`by`) that sets how the layer is drawn
    // (`effect`). Index + 1 is what the image shader reads.
    readonly property var driveSources: ["volume", "position", "time", "level"]
    readonly property var driveEffects: ["turn", "round", "across", "move", "frames", "cells"]
    readonly property var driveDirections: ["right", "left", "down", "up"]
    readonly property var driveAxes: ["auto", "across", "down"]
    // what each effect's range is when the drive does not name one
    function driveRange(effect, frames) {
        if (effect === "across" || effect === "cells") return [0, 1]
        if (effect === "move") return [[0, 0], [0.5, 0]]
        if (effect === "frames") return [0, Math.max(1, frames) - 1]
        return [-135, 135]
    }
    // The drive, whole, or null for none. `angleFrom: "volume"` with `angleMin`/`angleMax`
    // reads as a volume turn. Takes styledOf's params or a params object's own keys.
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
                  // whole steps of 1/steps; 0 is none
                  steps: effect === "frames" || effect === "cells" ? 0 : Math.max(0, Math.min(256, Math.round(num(d.steps, 0)))),
                  direction: driveDirections.indexOf(d.direction) >= 0 ? String(d.direction) : "right",
                  axis: driveAxes.indexOf(d.axis) >= 0 ? String(d.axis) : "auto" })
    }
    // Seconds of playback for `time`, advanced each frame while playing.
    property real driveTime: 0
    // the value a drive reads, 0 … 1
    function driveValue(d) {
        const clamp = (x) => Math.max(0, Math.min(1, Number(x) || 0))
        const ps = typeof PlayerState !== "undefined" ? PlayerState : null
        if (d.by === "volume") return ps ? clamp(ps.volume) : 0
        if (d.by === "position") return ps && ps.duration > 0 ? clamp(ps.position / ps.duration) : 0
        if (d.by === "level") return typeof Spectrum !== "undefined" && Spectrum ? clamp(Spectrum.level) : 0
        const turns = driveTime * d.rate
        return turns - Math.floor(turns)
    }
    // What the image shader reads: the effect (1-based), the frame count, and the
    // direction (across) or the strip's axis (frames). Zero for none.
    function driveShape(pr) {
        const d = driveOf(pr)
        if (!d) return Qt.vector4d(0, 0, 0, 0)
        return Qt.vector4d(driveEffects.indexOf(d.effect) + 1, d.frames,
                           d.effect === "across" ? driveDirections.indexOf(d.direction) : driveAxes.indexOf(d.axis), 0)
    }
    // ...and the drive now: degrees for turn, the lit arc's two ends for round, the
    // revealed share for across, the offset in box fractions for move, the frame for
    // frames. `at` stands in for the source's value.
    function driveNow(pr, at) {
        const d = driveOf(pr)
        if (!d) return Qt.vector4d(0, 0, 0, 0)
        let v = at !== undefined ? at : driveValue(d)
        // a step lights once the value reaches it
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
    // Does any picture layer of this resolved role take a drive from `by`.
    // A `cells` meter drawn on `surface` (its picture layer), or null: found once, on a press
    // or as the pointer comes in, never in a binding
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
    // The value a pointer at `x` (px along the meter) sets on a `cells` meter, as imagefill
    // draws it: on the left cap 0, on the right cap 1, on a cell the middle of that cell's
    // share, so the cell under the pointer is the one lit. -1 without a meter.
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
    // The per-frame sources the palette reads: 1 time, 2 level.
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
    // the audio level is analysed only while a layer reads it
    function hearLevel() {
        if (typeof Spectrum !== "undefined" && Spectrum) Spectrum.request("theme-drive", (driveFeeds & 2) !== 0)
    }
    onDriveFeedsChanged: hearLevel()
    Component.onCompleted: hearLevel()
    function sourceOf(raw) {
        const v = base(raw)
        if (v === null || typeof v !== "object") return "colour"
        if (v.source === "adaptive") return "adaptive"
        if (["neon", "liquid"].indexOf(v.source) >= 0) return "colour"   // written as a source once
        // The two retired materials use their replacements, including in
        // saved theme JSON. Their numeric slots (and opal/nebula's) stay put.
        const source = ({ caustics: "agate", silk: "mercury" })[v.source] || v.source
        if (isFilter(source)) return String(source)
        return isStyled(source) ? String(source) : "colour"
    }
    // A styled fill's levers: speed (0 is still), scale, angle in degrees,
    // and the palette stops for kinds that take them.
    readonly property var styledDefaults: ({ speed: 0.3, scale: 1, angle: 0, colours: [], src: "" })
    // a list however it arrived — a JS array, or a QVariantList from C++,
    // which is array-like without being an Array
    function listOf(x) {
        const out = []
        if (x && typeof x.length === "number") for (let i = 0; i < x.length; ++i) out.push(String(x[i]))
        return out
    }
    // params keys styledOf reads itself; any other rides along in `own`
    readonly property var styledKnown: ({ speed: 1, scale: 1, angle: 1, colours: 1, src: 1, colour2: 1, colour3: 1, own: 1 })
    function paramNum(x, d) { return (x === undefined || x === null || isNaN(parseFloat(x))) ? d : parseFloat(x) }
    // asked of every layer of every role on a palette change: no closures, one pass a list
    function styledOf(raw) {
        const v = base(raw)
        const a = (v !== null && typeof v === "object" && v.params && typeof v.params === "object") ? v.params : ({})
        const d = styledDefaults
        // the palette: a list, or the colour2 / colour3 pair themes wrote before it was one
        let colours = listOf(a.colours)
        if (!colours.length) {
            if (a.colour2 !== undefined && a.colour2 !== null) colours.push(String(a.colour2))
            if (a.colour3 !== undefined && a.colour3 !== null) colours.push(String(a.colour3))
        }
        // Unknown `params` keys ride along so a newer melo's options survive an older
        // picker. Params already normalised by layersOf carry `own`, which is merged, not
        // nested as own.own.
        const own = {}, known = styledKnown
        if (a.own && typeof a.own === "object") for (const k in a.own) own[k] = a.own[k]
        for (const k in a) if (known[k] !== 1) own[k] = a[k]
        return ({ speed: Math.max(-1, Math.min(1, paramNum(a.speed, d.speed))),   // negative runs backwards
                  scale: Math.max(0.1, Math.min(8, paramNum(a.scale, d.scale))),
                  angle: Math.max(0, Math.min(360, paramNum(a.angle, d.angle))),
                  colours: colours,
                  src: a.src !== undefined ? String(a.src) : d.src,
                  own: own })
    }
    // A lever step on a tint's layers (ThemeBackend.tintLevers): only numbers in their params
    // moved, so the layers that draw them take the numbers here and no palette is published.
    // Only shown fills follow each step; a hidden one reads the step when it is next shown, and
    // the palette holds the final values from the commit on.
    property var leverLive: null              // { tint, src: [kind], prm: [styled params] }
    readonly property var leverCounters: ({})   // tint id -> its counter (revComp)
    function leverGen(id) {
        let c = leverCounters[id]
        if (c === undefined) c = leverCounters[id] = counter()
        return c
    }
    // a layer as drawn now: itself, or its params under the step when it is one of the tint's
    function leverLayer(L, shown) {
        if (L === null || L === undefined || !L.tint || !(L.tintAt >= 0)) return L
        const c = leverGen(L.tint)
        if (!shown) return L
        const dep = c.v, lv = leverLive
        if (lv === null || lv.tint !== L.tint || L.tintAt >= lv.prm.length || lv.src[L.tintAt] !== L.source) return L
        const was = L.params, now = lv.prm[L.tintAt], own = {}
        const lever = (v) => typeof v === "number" || typeof v === "boolean"
        // the layer itself while the step leaves its numbers where they are: nothing downstream runs
        let same = was.speed === now.speed && was.scale === now.scale && was.angle === now.angle
        for (const k in was.own) if (!lever(was.own[k])) own[k] = was.own[k]; else if (was.own[k] !== now.own[k]) same = false
        for (const k in now.own) if (lever(now.own[k])) { own[k] = now.own[k]; if (was.own[k] !== now.own[k]) same = false }
        if (same) return L
        return ({ params: { speed: now.speed, scale: now.scale, angle: now.angle,
                            colours: was.colours, src: was.src, own: own } })
    }
    // a step with a moving layer runs the clock, as a palette with one does
    readonly property bool leverMoving: {
        const lv = leverLive
        if (lv === null) return false
        for (let i = 0; i < lv.prm.length; ++i) if (isStyled(lv.src[i]) && fillMoves(lv.src[i], lv.prm[i])) return true
        return false
    }
    readonly property Connections leverWatch: Connections {
        target: typeof ThemeBackend !== "undefined" ? ThemeBackend : null
        ignoreUnknownSignals: true   // a baker's backend has no levers
        function onTintLevers(id, layers) {
            const was = Theme.leverLive
            Theme.leverLive = id.length ? ({ tint: id, src: layers.map(l => Theme.sourceOf(l)),
                                             prm: layers.map(l => Theme.styledOf(l)) }) : null
            if (was !== null && was.tint !== id) ++Theme.leverGen(was.tint).v
            if (id.length) ++Theme.leverGen(id).v
        }
    }
    // An entry as a list of layers, bottom-up. An entry without layers is one
    // layer; per-layer opacity and blend default to the entry's, so flat entries keep
    // their meaning.
    function layersOf(v) {
        const one = (e) => ({
            source: sourceOf(e), colour: colorOf(e, "#ffffff"), params: styledOf(e),
            blend: blendOf(e), amounts: adaptiveOf(e),
            opacity: (e !== null && typeof e === "object" && e.opacity !== undefined)
                     ? Math.max(0, Math.min(1, parseFloat(e.opacity))) : 1,
            // MASK MODE: the whole shape, a band within `maskDist` px of its
            // edge, or everything beyond that band. The distance field is
            // built for the shape-aware kinds anyway, so a layer of any kind
            // can be confined to a rim or an interior.
            mask: (e !== null && typeof e === "object" && maskModes.indexOf(String(e.mask)) > 0) ? String(e.mask) : "all",
            maskDist: (e !== null && typeof e === "object" && e.maskDist !== undefined)
                      ? Math.max(0, Math.min(31.5, parseFloat(e.maskDist) || 0)) : 3,
            // ...and how far its edge fades: 0 is a one-pixel edge
            maskSoft: (e !== null && typeof e === "object" && e.maskSoft !== undefined)
                      ? Math.max(0, Math.min(31.5, parseFloat(e.maskSoft) || 0)) : 0,
            // Where this layer is in the cycle. Two layers of one kind draw
            // the same picture at speed 0 and move together above it; this is
            // how one of them is somewhere else. 0..1 is a full turn.
            phase: (e !== null && typeof e === "object" && e.phase !== undefined)
                   ? Math.max(0, Math.min(1, parseFloat(e.phase) || 0)) : 0,
            space: (e !== null && typeof e === "object" && fillSpaces.indexOf(String(e.space)) > 0)
                   ? String(e.space) : "window",
            // a tint's layer (ThemeTree): its id, whether its colour is the place's,
            // and which stops are; a text block's one pass reads those from the words
            tint: (e !== null && typeof e === "object" && e["@tint"] !== undefined) ? String(e["@tint"]) : "",
            place: e !== null && typeof e === "object" && e["@place"] === true,
            placeStops: (e !== null && typeof e === "object" && e["@placeStops"] !== undefined) ? Number(e["@placeStops"]) : 0,
            // ...and which of the tint's layers it is (-1: the place's own): a lever step finds it
            tintAt: (e !== null && typeof e === "object" && e["@at"] !== undefined) ? Number(e["@at"]) : -1
        })
        if (v === null || typeof v !== "object" || !isList(v.layers)) return [one(v)]
        // A layer may be a bare colour string, as a plain colour is written
        // everywhere else in this format; one() takes it like any other layer.
        const l = []
        for (let i = 0; i < v.layers.length; ++i)
            if (v.layers[i] !== null && v.layers[i] !== undefined) l.push(one(v.layers[i]))
        return l.length ? l : [one(v)]
    }
    // AND BACK. A stack of one is written flat — the shape every existing theme
    // has — so a file only grows a `layers` list once there is a second layer
    // in it. Nothing churns for entries nobody has layered.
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
    // Does any layer of this move. `sourceOf` and `styledOf` answer for the
    // bottom layer, which is what everything that takes one value needs —
    // but a still colour under a moving fill is a moving entry, and asking
    // only the bottom would leave a theme animated in an upper layer frozen.
    function entryMoves(v) {
        // A flat colour moves nothing, and answering that needed no stack
        // built. anyAnimated asks this of every role and every ink effect, and
        // layersOf() materialises the whole entry to do it — for a palette of
        // plain colours, which is most of them, that is pure garbage.
        if (!isList(v !== null && typeof v === "object" ? v.layers : null)
            && !isStyled(sourceOf(v))) return false
        const ls = layersOf(v)
        // ...and a layer nobody can see is not one: an animation under an
        // opaque cover would keep the whole app repainting at sixty frames a
        // second for a picture that never reaches the screen.
        for (let i = coveredBelow(ls); i < ls.length; ++i)
            if (isStyled(ls[i].source) && fillMoves(ls[i].source, ls[i].params)) return true
        return false
    }
    // Index of the topmost layer that fully covers those below (a full-alpha plain
    // colour; all layers share one mask), or 0. Blends above read the cover, so this
    // is exact. StyledFill draws from here up.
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
    // one clock for every moving fill, ticking only while one is on screen
    readonly property bool anyAnimated: {
        for (const k in p) if (entryMoves(p[k])) return true
        // an ink's halo colour moves too
        for (let i = 0; i < inkRoles.length; ++i)
            if (entryMoves(inkRole(inkRoles[i]).effect.colour)) return true
        return false
    }
    // seconds, advanced by the animation driver — one step per rendered
    // frame, whatever the display's rate. A timer gives 30 uneven steps a
    // second, which reads as stutter.
    property real clock: 0
    // Bound to Main's drag flag: frames rendered during a move or resize lag the
    // compositor's configure and get stretched. Every moving fill and the picker's
    // live tiles pause on it.
    property bool held: false
    // a picker showing moving previews wants the clock even in a still theme
    property int previewing: 0
    // a few times a second, for the things that need refreshing but not
    // every frame (where a fill sits in the window)
    property int slowTick: 0
    // The tick runs only if some fill reads it (or the picker previews); flat
    // palettes would wake the JS engine three times a second for nothing. Not gated
    // on the window: `held` covers drags, and an unheard tick is only a property write.
    readonly property bool anyPatterned: {
        for (const k in p) if (anyStyled(p[k])) return true
        // an ink's halo carries its own entry
        for (let i = 0; i < inkRoles.length; ++i)
            if (anyStyled(inkRole(inkRoles[i]).effect.colour)) return true
        return false
    }
    // ...and while anything adapts. An adaptive layer is not a styled kind,
    // and HueLum re-maps where it sits on this tick, as a fill does.
    readonly property Timer slowTicker: Timer { interval: 300; repeat: true
                                               running: Theme.anyPatterned || Theme.previewing > 0
                                                        || Theme.adaptiveLive > 0
                                               onTriggered: Theme.slowTick += 1 }
    // A 1x1 opaque white PNG for fill samplers with nothing to bind (mask, field,
    // picture); the scene graph keeps one texture per source per window.
    readonly property string blankTex: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP4////fwAJ+wP99djxmgAAAABJRU5ErkJggg=="
    readonly property Connections layoutWatch: Connections {
        target: typeof ThemeBackend !== "undefined" ? ThemeBackend : null
        // a baker's backend has no layoutsChanged
        ignoreUnknownSignals: true
        function onThemesChanged() { Theme.layoutGen++ }
        function onLayoutsChanged() { Theme.layoutGen++ }
    }
    // Held during a drag: the clock stays where the drag found it.
    // Every frame while the animation rate is the display's; capped below it,
    // a timer at that rate. Both add the time that passed, so a switch between
    // them neither jumps nor changes the speed.
    // Only while a moving layer is on screen in a shown window.
    readonly property bool clockWanted: Theme.shown && (((Theme.anyAnimated || Theme.leverMoving) && Theme.movingLive > 0) || Theme.previewing > 0)
    // FillLayers that bind the clock now: moving, visible and of non-zero size
    property int movingLive: 0
    // a melo window is shown: not minimised, on another desktop or locked
    readonly property bool shown: typeof WindowCtl === "undefined" || !WindowCtl || WindowCtl.anyShown !== false
    readonly property int clockFps: typeof AnimClock !== "undefined" && AnimClock ? (AnimClock.gen, AnimClock.topFps()) : 0
    readonly property bool clockPerFrame: clockFps <= 0 || AnimClock.rate === 0 || AnimClock.rate >= (AnimClock.gen, AnimClock.displayFps())
    readonly property FrameAnimation ticker: FrameAnimation {
        running: Theme.clockWanted && Theme.clockPerFrame
        paused: running && Theme.held
        onTriggered: Theme.clock += frameTime
    }
    // AnimClock's one ticker: the backgrounds tick on it too, in the same turn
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
    // hue, luminosity, saturation (-1..1) and strength (0..1) as a vector4d.
    // Defaults to a plain inversion at full strength.
    function adaptiveOf(raw) {
        const v = base(raw)
        const a = (v !== null && typeof v === "object" && v.amounts) ? v.amounts : ({})
        const n = (x, d) => (x === undefined || isNaN(parseFloat(x))) ? d : parseFloat(x)
        return Qt.vector4d(Math.max(-1, Math.min(1, n(a.hue, 0))),
                           Math.max(-1, Math.min(1, n(a.lum, -1))),
                           Math.max(-1, Math.min(1, n(a.sat, 0))),
                           Math.max(0, Math.min(1, n(a.opacity, 1))))
    }

    // An ink's halo, drawn beneath its words; every field has a default. ScrollText
    // renders it as a dilation or blur; a plain Text maps it to Qt's 1px style.
    // kind: off | glow | outline | shadow | underline; size and dx/dy in logical pixels.
    // underline is a line under the words, drawn by the text itself: no halo.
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
    // the effect's colour, resolved: a colour, or adaptive against the ink
    // itself — a halo is there to contrast with its own words, and the default
    // amounts are their inverse
    function effectColour(effect, inkColour) {
        const c = effect.colour
        if (sourceOf(c) === "adaptive") return adapt(inkColour, adaptiveOf(c))
        return colorOf(c, "#000000")
    }
    // Qt's own style, for a plain Text: the nearest 1px thing to the effect
    function effectStyle(effect) {
        return effect.kind === "off" || effect.kind === "underline" ? Text.Normal
             : effect.kind === "outline" || effect.kind === "glow" ? Text.Outline : Text.Raised
    }

    // ---- roles --------------------------------------------------------------
    // the colour of a role when nothing up its chain is set
    readonly property var roleFallback: tree.def
    // Stable until its content changes. `ts` is a new map on every settings
    // write, so an object read straight out of it would be a new object every
    // time, and every role — so every surface — would re-resolve on a change
    // to the window radius. A string only notifies when it differs.
    readonly property string opacityKey: JSON.stringify(ts.opacity !== undefined ? ts.opacity : ({}))
    readonly property var opacityMap: JSON.parse(opacityKey)
    // the map names a role in a scope ("card@home"): only then does a surface walk its scopes for it
    readonly property bool opacityScoped: opacityKey.indexOf("@") >= 0
    // A surface's opacity: the innermost of its scopes the map names it in, else its
    // resolved role's (`r`)
    function opacityAt(role, item, r) {
        const fb = r ? r.opacity : 1
        return opacityScoped ? opacityIn(opacityMap, role, item, fb) : fb
    }
    // pure, for tests: `om` an opacity map, `fb` the value without a scoped key
    function opacityIn(om, role, item, fb) {
        for (let it = item; it; it = it.parent) {
            const s = scopeName(it)
            if (s) { const v = om[role + "@" + s]; if (v !== undefined) return Math.max(0, Math.min(1, Number(v))) }
        }
        return fb
    }
    // the ground's drawn level, which "master" video and visualizer take
    readonly property real groundLevel: ts.groundLevel !== undefined ? ts.groundLevel : 1
    // A mode's opacity: "opaque" 1, "master" the master, "custom" its own value.
    function modeOpacity(mode, value, master) {
        if (mode === "master") return master
        if (mode !== "custom") return 1
        const v = Number(value)
        return isNaN(v) ? 1 : Math.max(0, Math.min(1, v))
    }
    readonly property string videoOpacityMode: ts.videoOpacityMode || "opaque"
    readonly property string visualizerOpacityMode: ts.visualizerOpacityMode || "opaque"
    // what the video and the visualizer draw at (settings.videoOpacity and
    // settings.visualizerOpacity are the custom values)
    readonly property real videoOpacity: modeOpacity(videoOpacityMode, ts.videoOpacity, groundLevel)
    readonly property real visualizerOpacity: modeOpacity(visualizerOpacityMode, ts.visualizerOpacity, groundLevel)

    // An entry as one colour, its layer opacity folded into alpha, for everything
    // that cannot draw layers (colorOf alone would draw a 50% layer at full). The
    // layer renderer never reads this, so opacity is not applied twice.
    function flatColour(v, fb) {
        const c = colorOf(v, fb), b = base(v)
        const op = (b !== null && typeof b === "object" && b.opacity !== undefined)
                 ? Math.max(0, Math.min(1, parseFloat(b.opacity))) : 1
        return op < 1 ? Qt.rgba(c.r, c.g, c.b, c.a * op) : c
    }
    // the role each one follows until a palette sets it: a state its part, a part the role above it
    readonly property var roleParents: tree.parent
    function roleParent(name) { return roleParents[name] !== undefined ? roleParents[name] : "" }
    // the roles an unset one draws from, itself first (roles.js)
    function chainOf(name) { const c = tree.chain[name]; return c !== undefined ? c : [name] }
    // whether a role draws a colour of its own, here or up its chain, rather than roleFrom's black
    function resolves(name) {
        const pl = p, ch = chainOf(name)
        for (let i = 0; i < ch.length; ++i) if (pl[ch[i]] !== undefined) return true
        return roleFallback[name] !== undefined
    }

    // ---- scopes ---------------------------------------------------------------
    // A container names itself with `themeScope`; an item's scopes are its
    // ancestors' names, innermost first. The palette carries <role>@<scope> for
    // a role a scope changes and <role>::edge[@scope] where a node sets the edge
    // (ThemeFormat::resolveTree), and @scoped / @parts when it has any. Asked
    // in a binding that already reads p, so a palette with none costs nothing.
    // set once per palette, so the check in every face and ink is a bool
    readonly property bool scopedOn: p["@scoped"] === true
    // the parts the palette names, one pass a palette write; an int, so a write that moves
    // none notifies nothing: row face 1, row edge 2, settings row face 4, edge 8, a state
    // edge 16, a fill among them 32, a mark or badge 64, an edge width 128, header rule 256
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
            // a state edge counts unscoped or in a scope that holds such a site (stateEdgeScopes)
            if ((c !== 104 && c !== 115) || stateFaces[k.slice(0, i)] !== true) continue
            const at = k.indexOf("@", i)
            if (at >= 0 && stateEdgeScopes[k.slice(at + 1).split(".")[0]] !== true) continue
            b |= 16
            if (obj && (layered(v) || v.source === "adaptive")) b |= 32
        }
        return b
    }
    // a list row's resting face and its edge are built only while the palette has them
    readonly property bool rowFaceSet: (keyBits & 1) !== 0
    readonly property bool rowEdgeSet: (keyBits & 2) !== 0
    readonly property bool rowFaced: (keyBits & 3) !== 0
    // a settings row's resting face and its edge, likewise
    readonly property bool settingsRowFace: (keyBits & 4) !== 0
    readonly property bool settingsRowEdge: (keyBits & 8) !== 0
    // the containers a list row, queue row, menu entry, flyout row or strip tab sits in
    readonly property var stateEdgeScopes: ({ row: true, queue: true, menu: true, flyout: true, tabs: true,
        window: true, mini: true, header: true, page: true, panel: true, queueWindow: true, settings: true,
        home: true, library: true, search: true, playlist: true, np: true, channel: true, subs: true })
    readonly property var stateFaces: ({ hover: true, hoverPress: true, selected: true, selectedHover: true })
    // rows, menu entries and tabs ring their hover and selected faces with that face's ::edge
    // while the palette sets one, a fill among them
    readonly property bool stateEdges: (keyBits & 16) !== 0
    readonly property bool stateEdgeFill: (keyBits & 32) !== 0
    // the ::edge key a row, menu entry or tab draws in its state `face`, else ""
    function stateEdgeOf(face, item) { return stateEdges && stateFaces[face] === true ? edgeKey(face, item) : "" }
    // the first state edge at `item` that is a fill, else "": its ring is built at rest with it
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
    // the small marks (Live, Short, a song's E) are badges once the palette sets a mark or a badge
    readonly property bool marksSet: (keyBits & 64) !== 0
    readonly property bool partsOn: p["@parts"] === true
    // any ::edge entry with its own `width`: off, a ring takes its caller's width without a lookup
    readonly property bool edgeWidthsOn: (keyBits & 128) !== 0
    // the header's rule is built only while the palette names it, unscoped or in `header`
    readonly property bool headerRuled: (keyBits & 256) !== 0
    // the names a scope sets ("name" of "name@scope"), once a palette: a name no
    // scope sets skips the walk up the parents (72,000 steps a Hi-Fi pick)
    function scopedNames(pl) {
        const m = memo, rg = roleGen, kg = keysGen
        if (m.snPal !== pl || m.snR !== rg || m.snK !== kg) {
            const out = {}
            for (const k in pl) { const at = k.indexOf("@"); if (at > 0) out[k.slice(0, at)] = true }
            m.snPal = pl; m.snR = rg; m.snK = kg; m.sn = out
        }
        return m.sn
    }
    // whether the drawn palette sets `name` for one scope
    function scopeHas(name, scope) {
        const pl = pal(), dep = keysGen, rg = roleGen
        return pl[name + "@" + scope] !== undefined
    }
    // a bar look or ink as a palette key: a key as is, an inline value ("#rrggbb", an entry) by its key
    property var inlineKeyOf: typeof ThemeBackend !== "undefined" && ThemeBackend !== null && typeof ThemeBackend.inlineKey === "function"
                              ? (v) => ThemeBackend.inlineKey(v) : (v) => ""
    function lookRole(v) {
        if (v === undefined || v === null || v === "") return ""
        if (typeof v === "string" && v.charAt(0) !== "#") return v
        return inlineKeyOf(v)
    }
    function scoped(name, item) {
        if (!scopedOn || !item) return name
        // which keys exist: keysGen moves when they do
        const pl = pal(), dep = keysGen
        if (scopedNames(pl)[name] !== true) return name
        for (let it = item; it; it = it.parent) {
            const s = scopeName(it)
            if (s) { const k = name + "@" + s; if (pl[k] !== undefined) return k }
        }
        return name
    }
    // How far a resolved role's edge reaches in: its deepest edge or core band, or a
    // bevel's set edge. What scrolls over the surface stops there.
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
    // the edge of a face role: a node's ::edge first, else the component's own role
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
    // a face's own ::edge key where the theme sets one, else ""
    function edgeKey(face, item) {
        const k = edgeOf(face, item, "")
        return k.indexOf("::edge") >= 0 ? k : ""
    }
    // the faces a card draws its edge in, rest and states
    readonly property var cardFaces: ["card", "cardHover", "cardPress", "cardSelected", "cardSelectedHover"]
    readonly property var cardArtFaces: ["cardArt"]
    // a shelf card has no press or selected-hover face
    readonly property var shelfCardFaces: ["card", "cardHover", "cardSelected"]
    // the first ::edge of a face family that is a fill or adaptive, else ""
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
    // the ::edge a face family draws over all its states: 0 none, 1 plain colours only (a bare
    // ring), 2 a fill or adaptive in any state (the full Surface, its fill chain kept built)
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

    // ---- shadows: <face>::shadow[@scope], clamped by ThemeFormat::shadowOf ------------
    readonly property bool shadowsOn: p["@shadows"] === true
    // a face's role in a state ("hover", "playing"), else the face
    function stateRole(face, st) { const n = tree.stateNode[face + ":" + st]; return n !== undefined ? n : face }
    // the layers a face's shadow draws in this item's scopes, [] for none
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
    // a Surface's shadow built or dropped for the palette (shadows.js): here, so a Surface
    // imports no script of its own
    function syncShadow(s) {
        const f = Shadows.declared(s)
        Shadows.sync(s, f, f.length > 0 && shadowAny(f, s))
    }
    // a face and the states it draws in: cardHover and cardSelected for card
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
    // a face's reach over its states, -1 for no layer in any: once a palette for a face no
    // scope changes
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
    // how far a popup grows round its face for that face's shadow; none where an input region
    // clips drawing (WindowCtl.inputClipsDrawing)
    function popupRoom(face, item) {
        if (typeof WindowCtl !== "undefined" && WindowCtl && WindowCtl.inputClipsDrawing()) return 0
        return shadowReach(face, item)
    }
    // whether a face or any of its states has a shadow
    function shadowAny(face, item) { return p["@shadows"] === true && shadowSpan(face, item) >= 0 }
    // how far past the face its shadow reaches in any state: blur + spread + max(|dx|, |dy|)
    function shadowReach(face, item) { return p["@shadows"] === true ? Math.max(0, shadowSpan(face, item)) : 0 }
    // an ::edge entry's `width`, whole px 1 … 8 (ThemeFormat clamps it too); without one, own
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
    // an item's own scope: `themeScope`, or a window's content item named "scope:<name>"
    function scopeName(it) {
        const s = it.themeScope
        if (s) return String(s)
        return !it.parent && String(it.objectName).indexOf("scope:") === 0 ? String(it.objectName).slice(6) : ""
    }
    // the legacy role a scoped or part key stands for
    function baseRole(name) {
        if (name.indexOf("::") >= 0) return "border"   // an edge is a line
        const at = name.indexOf("@")
        return at >= 0 ? name.slice(0, at) : name
    }
    // Pure, so tests can hand it a palette and an opacity map instead of a
    // running app.
    function roleFrom(pal, opacities, name) {
        // a scoped or part key reads its role's chain, opacity and default
        const base = baseRole(name)
        // up the chain to the first role the palette sets
        const ch = pal[name] !== undefined ? [name] : chainOf(base)
        let at = 0
        while (at < ch.length - 1 && pal[ch[at]] === undefined) ++at
        const v = pal[ch[at]]
        // a role's own opacity is absolute; one the palette leaves unset takes the
        // first its chain names, up to the role it draws; a role without one is solid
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
            // The whole stack, for what can draw one. The four fields above
            // are the bottom layer of it, which is what everything that takes
            // a single colour gets. A flat stack draws as its one colour.
            layers: layersOf(flatOr(v)),
        })
    }
    // ---- the memo -----------------------------------------------------------
    // Within a generation a name resolves once; across generations an unchanged role
    // keeps its object, so a palette write does not re-run every Surface, InkText,
    // ScrollText and Icon. State is mutated in place: reassigning a property would
    // notify and re-run the bindings the memo keeps still.
    // An entry holds the counter its role follows: a hit is the same generation
    // and the same count. `pal` is the palette as of the last paletteMoved, set
    // by a handler so no binding depends on `p`.
    readonly property var memo: ({ pal: null, snPal: null, snR: -1, snK: -1, sn: ({}), rGen: -1, kGen: -1, om: null, sk: null, gen: 0, move: 0, role: ({}), ink: ({}), ent: ({}) })
    // Without revisions (a test runner) p is a new object on every write, so
    // identity is the generation; `gen` below is bumped by hand for a test that
    // mutates Theme.p in place.
    property int roleGen: 0
    onPChanged: { memo.pal = p; if (!rev) ++roleGen }
    // for a caller that mutates the palette without a signal
    function invalidateRoles() { ++roleGen }
    // Compares the parts rather than building a key: this runs on every role() and
    // inkRole() call, and a fresh string each time feeds GUI-thread GC.
    // Two ints and two identities: every role() and inkRole() binding depends on what
    // this reads (12 us a call, 35 ms a pick). A handler bumping roleGen when one of
    // them changes is a binding loop: their first read runs inside a role() reader.
    function memoGen() {
        const m = memo, rg = roleGen, kg = keysGen, om = opacityMap, sk = styledKinds
        if (m.rGen !== rg || m.kGen !== kg || m.om !== om || m.sk !== sk) {
            m.rGen = rg; m.kGen = kg; m.om = om; m.sk = sk
            ++m.gen
        }
        return m.gen
    }
    // A resolved role as text, so "unchanged" is a string compare. Colours and
    // vectors carry their own stable toString; a plain object does not, and is
    // walked by sorted key.
    function sigOf(v) {
        if (v === null || v === undefined) return ""
        if (typeof v !== "object") return String(v)
        if (isList(v)) {
            let s = "["
            for (let i = 0; i < v.length; ++i) s += sigOf(v[i]) + ","
            return s + "]"
        }
        // C++ maps stringify as "[object V4ReferenceObject]" and must be walked too;
        // returning the constant signs every nested entry alike, leaving the memo stale.
        const t = String(v)
        if (t !== "[object Object]" && t !== "[object V4ReferenceObject]") return t
        const ks = Object.keys(v).sort()
        let s = "{"
        for (let i = 0; i < ks.length; ++i) s += ks[i] + "=" + sigOf(v[ks[i]]) + ";"
        return s + "}"
    }
    // a resolved value kept: an unchanged one keeps its object
    function remember(cache, name, gen, keys, v) {
        let e = cache[name]
        if (e === undefined) e = cache[name] = ({ c: counter(), gen: -1, v: -1, sig: null, val: undefined })
        follow(e.c, keys)
        e.gen = gen; e.v = e.c.v
        const sig = sigOf(v)
        if (e.sig !== sig) { e.sig = sig; e.val = v }
        return e.val
    }
    // The hit path allocates nothing: a `() => roleFrom(...)` closure per call
    // would mean thousands a second during a resize, and GC drops frames.
    function role(name) {
        const g = memoGen(), e = memo.role[name]
        if (e !== undefined && e.c.v === e.v && e.gen === g) return e.val
        const keys = []
        return remember(memo.role, name, g, keys, roleFrom(recording(keys), opacityMap, name))
    }
    // Is there anything to blur behind. The compositor's effect only shows
    // where the surface is see-through, so every glass decision asks this
    // rather than asking a setting: a role's own opacity, or the palette
    // colour's own alpha, makes a surface see-through with the master at 1.
    function translucent(name) { return roleColour(name).a < 0.999 }

    // An entry resolved the way a role is, for a colour that is not in the
    // palette at all — a frame band's own. The same four fields every
    // single-colour consumer reads, and the stack for what can draw one.
    function roleOfEntry(v) {
        return ({ colour: flatColour(v, "#000000"), opacity: 1, source: sourceOf(v),
                  blend: blendOf(v), amounts: adaptiveOf(v), params: styledOf(v),
                  layers: layersOf(flatOr(v)) })
    }
    // the colour with its opacity folded in: what a surface paints when it is
    // not blending
    function roleColour(name) {
        const r = role(name)
        return Qt.rgba(r.colour.r, r.colour.g, r.colour.b, r.colour.a * r.opacity)
    }

    // the surfaces, as colours
    readonly property color window: roleColour("window")
    readonly property color page: roleColour("page")
    // whether a page is drawn at all: a colour, or a fill with none
    readonly property bool hasPage: page.a > 0.001 || layered(entryOf("page"))
    readonly property color chrome: roleColour("chrome")
    readonly property color title: roleColour("title")
    readonly property color skeleton: roleColour("skeleton")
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
    // A CONTROL'S PARTS. The track and the toggle's off face are surfaces and
    // take the master opacity as the button does; the fill and the knobs are
    // marks — accent, white — and do not, so they are colours, like accent.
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
    // the hairlines between parts, as border unless set
    readonly property color divider: p.divider !== undefined ? roleColour("divider") : border
    // `wordRow`: px of a row of words (sort keys, layout words, a section's heading); unset, each its own
    function wordRow(own) { return typeof ts.wordRow === "number" && ts.wordRow > 0 ? ctl(ts.wordRow) : own }
    // the editor's dividers and outlines: the grid's rule under headerGrid, else 1 px
    readonly property real hairline: headerGrid ? gridRule : 1
    // the dim behind a modal
    readonly property color scrim: roleColour("scrim")
    // a card's duration badge and its words
    readonly property color badge: p.badge !== undefined ? roleColour("badge") : Qt.rgba(0, 0, 0, 0.75)
    readonly property color badgeInk: p.badgeInk !== undefined ? roleColour("badgeInk") : "#ffffff"
    // a new upload's dot
    readonly property color newDot: p.newDot !== undefined ? roleColour("newDot") : accent
    // `player`, not `bar`: Theme.bar() is the player bar's SIZE function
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

    // ---- ink ----------------------------------------------------------------
    // Named by prominence. Same shape as a surface role, but only ScrollText honours
    // source or blend; plain Text takes the colour with opacity in its alpha. Ink
    // opacity never takes the master's; the window fade handles that.
    readonly property var inkRoles: tree.inks
    // an ink with no default up its chain is the text's
    readonly property string inkDefault: "#e0e0e0"
    // Over artwork the halo is on by default: the over-artwork ink's default
    // effect is an adaptive outline, the inverse of the words, which a theme
    // can change or turn off.
    readonly property var inkEffectFallback: ({
        textOverArt: { kind: "outline", size: 1, soft: 0, dx: 0, dy: 0,
                       colour: { source: "adaptive" }, opacity: 0.85 }
    })
    // An unset ink is its chain's nearest set one, effect and opacity with it: textOverArt
    // follows text, source included, so an adaptive `text` adapts over art too.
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
    // The ink for words on a selected face (the playing row, card and queue entry):
    // text takes textOnSelected, textDim textDimOnSelected, and textSoft that too once
    // the theme inks selection apart from text.
    readonly property bool selectionInked: (p, p.textDimOnSelected !== undefined || !Qt.colorEqual(textOnSelected, text))
    function selInk(ink, on) {
        if (!on) return ink
        if (ink === "text") return "textOnSelected"
        if (ink === "textDim" || (ink === "textSoft" && selectionInked)) return "textDimOnSelected"
        return ink
    }
    // The ink for words on a button face: the same mapping onto textOnButton and
    // textDimOnButton.
    readonly property bool buttonInked: (p, p.textDimOnButton !== undefined || !Qt.colorEqual(textOnButton, text))
    function btnInk(ink, on) {
        if (on === false) return ink
        if (ink === "text") return "textOnButton"
        if (ink === "textDim" || (ink === "textSoft" && buttonInked)) return "textDimOnButton"
        return ink
    }
    function inkRole(name) {   // same hit path, same reason — see role()
        const g = memoGen(), e = memo.ink[name]
        if (e !== undefined && e.c.v === e.v && e.gen === g) return e.val
        const keys = []
        return remember(memo.ink, name, g, keys, inkFrom(recording(keys), opacityMap, name))
    }
    // the ink's effect colour, resolved against the ink's own colour
    function inkEffectColour(name) {
        const r = inkRole(name)
        const c = r.source === "adaptive" ? adapt(roleColour("card"), r.amounts) : r.colour
        return effectColour(r.effect, c)
    }
    function inkColour(name) {
        const r = inkRole(name)
        // An adaptive ink still has to be a colour for ~130 plain Texts: they get the
        // shader's arithmetic against a flat backdrop (card), and ScrollText adapts per
        // pixel.
        const c = r.source === "adaptive" ? adapt(roleColour("card"), r.amounts) : r.colour
        return Qt.rgba(c.r, c.g, c.b, c.a * r.opacity)
    }

    // huelum.frag, in JS, for the readers that cannot run it. Keep the two in
    // step: the same hue rotation about the grey axis, the same Rec709
    // luminance, and the same "negative inverts, positive flips away from
    // mid-grey" rule. tst_paletteroles pins them against each other.
    function adapt(c, a) {
        const hue = a.x, lum = a.y, sat = a.z
        const k = 0.57735027
        const ca = Math.cos(hue * Math.PI), sa = Math.sin(hue * Math.PI)
        const dot = k * (c.r + c.g + c.b)
        // cross((k,k,k), c) — the order matters, and getting it backwards
        // rotates the hue the wrong way. tst_blendmodes compares this against
        // the shader and caught exactly that.
        const cl = (x) => Math.max(0, Math.min(1, x))
        let r = cl(c.r * ca + (k * c.b - k * c.g) * sa + k * dot * (1 - ca))
        let g = cl(c.g * ca + (k * c.r - k * c.b) * sa + k * dot * (1 - ca))
        let b = cl(c.b * ca + (k * c.g - k * c.r) * sa + k * dot * (1 - ca))
        // HSL, so lightness moves with hue and saturation kept — see huelum.frag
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
    // What reads on a colour the theme did not choose (a picker swatch): black or
    // white by its luminance. The theme's accent takes textOnAccent.
    function onFill(fill) {
        const q = Qt.color(fill)
        return (0.299 * q.r + 0.587 * q.g + 0.114 * q.b) > 0.5 ? "#000000" : "#ffffff"
    }
    readonly property color accentHover: colorOf(p.accentHover, "#dd4444")
    // the seek bar's played fill: its own key, following accent until set
    readonly property color scrubber: roleColour("scrubber")
    // the equaliser's curve and nodes
    readonly property color graph: roleColour("graph")
    // the active tab's underline, in the settings window and the queue panel
    readonly property color tabLine: roleColour("tabLine")
    readonly property color border: colorOf(p.border, "#2a2a2a")
    readonly property color borderStrong: colorOf(p.borderStrong, "#444444")
    // Failure, distinct from accent: accent is a theme's identity and several
    // palettes make it green or blue, which is the wrong colour for "this
    // did not work".
    readonly property color danger: colorOf(p.danger, "#e05252")

    // "squared" corner style zeroes every radius app-wide
    readonly property bool squared: ts.cornerStyle === "squared"
    // each kind's class when `radii` leaves it unset
    readonly property var radiusKinds: ({ card: "large", button: "medium", iconButton: "medium", input: "medium",
                                          menu: "medium", menuItem: "small", dialog: "large", tooltip: "medium",
                                          toast: "medium", tab: "medium", chip: "full", row: "medium", badge: 2,
                                          playerFloat: "large", popover: "medium", settingsRow: "medium" })
    // class or kind -> px, -1 for full. `ts` is a new map on every settings write: the
    // resolved string notifies only when a radius differs, so no site re-runs on other edits
    readonly property string radiiKey: JSON.stringify(radiiOf(ts.radii, squared))
    readonly property var radii: JSON.parse(radiiKey)
    function radiiOf(set, sq) {
        const own = set && typeof set === "object" ? set : ({})
        const px = v => typeof v === "number" && isFinite(v) ? Math.min(32, Math.max(0, v)) : undefined
        const out = { small: px(own.small) ?? 2, medium: px(own.medium) ?? 4, large: px(own.large) ?? 8 }
        const value = v => v === "full" ? -1 : (v === "small" || v === "medium" || v === "large") ? out[v] : px(v)
        for (const k in radiusKinds) out[k] = value(own[k]) ?? value(radiusKinds[k])
        // squared zeroes all but an unset badge, which keeps its fixed 2
        if (sq) for (const k in out) if (k !== "badge" || own.badge !== undefined) out[k] = 0
        return out
    }
    readonly property real radiusSm: radii.small
    readonly property real radiusMd: radii.medium
    readonly property real radiusLg: radii.large
    // pills (chips, toggles, round buttons); callers pass their height/2
    function pill(r) { return squared ? 0 : r }

    // font: numeric CSS weights map directly onto Qt6's 1-1000 scale.
    // A named family may be missing on this machine; Qt would substitute silently,
    // so fall back to the shipped font.
    readonly property string fontRequested: ts.font || "Red Hat Display"
    readonly property bool fontMissing:
        typeof ThemeBackend !== "undefined" && !ThemeBackend.hasFont(fontRequested)
    readonly property string fontFamily:
        typeof ThemeBackend !== "undefined" ? ThemeBackend.resolveFont(fontRequested)
                                            : fontRequested.split(",")[0].trim()
    readonly property real fontScale: ts.fontScale || 1
    // ONE scale for the whole interface, and a text OFFSET on top of it.
    // uiScale moves everything — type, rows, controls, icons, thumbnails, the
    // player bar. fontScale then moves only the type, relative to that, for
    // people who want the words bigger than the furniture.
    readonly property real uiScale: ts.uiScale || 1
    // `step` names an element step (typeRamp); its own size wins over the site's literal
    function fs(base, step) {
        // typeOn first, so an unset ramp reads only a bool; r.on, as either may update first
        const r = typeOn ? typeRamp : null
        if (r && r.on) {
            const own = step ? r.sizes[step] : undefined
            if (own !== undefined) return Math.round(own * uiScale * fontScale)
            base += r.shift[bucketOf(base)]
        }
        return Math.round(base * uiScale * fontScale)
    }

    // sp() sizes the space text needs (row heights, columns) with the text. Families
    // differ at the same pixelSize (Poppins is a third taller than Red Hat Display at
    // 12px), so the ratio is measured against the font literals were picked for.
    // Measured at the text offset only: sp() applies uiScale itself.
    readonly property FontMetrics fmCur: FontMetrics {
        font.family: Theme.fontFamily
        font.pixelSize: Math.max(1, Math.round(12 * Theme.fontScale)) }
    readonly property FontMetrics fmRef: FontMetrics {
        font.family: "Red Hat Display"; font.pixelSize: 12 }
    // Never below 1: the literals sp() replaced are hand-tuned MINIMUMS —
    // room for an icon, a thumbnail, a border — not measurements of the type.
    // A short font is free to leave more air; it does not get to shrink a row.
    readonly property real spScale: Math.max(
        1, fmRef.height > 0 ? fmCur.height / fmRef.height : fontScale)
    function sp(base) { return Math.round(base * uiScale * spScale) }
    // rendered line height of text at fs(base, step), so fixed-height chrome
    // bands grow when fontScale or a tall face exceeds their floor
    function lineH(base, step) {
        const px = fs(base, step)
        return Math.ceil(px * (fmCur.font.pixelSize > 0 && fmCur.height > 0 ? fmCur.height / fmCur.font.pixelSize : 1.35))
    }

    // Offsets on the interface size, each ×1 by default, so a thing can be
    // bigger or smaller than everything else without leaving the scale.
    // sp() is not one of them: it is the room TEXT needs, so it answers to
    // the type, not to a preference about furniture.
    readonly property real spacingScale: ts.spacingScale || 1
    readonly property real controlScale: ts.controlScale || 1
    readonly property real artScale: ts.artScale || 1
    readonly property real barScale: ts.barScale || 1

    // gaps, padding, page margins
    function gap(base) { return Math.round(base * uiScale * spacingScale) }
    // buttons, toggles, icons — the things you click
    function ctl(base) { return Math.round(base * uiScale * controlScale) }
    // thumbnails and tiles
    function art(base) { return Math.round(base * uiScale * artScale) }
    // the player bar
    function bar(base) { return Math.round(base * uiScale * barScale) }
    readonly property int weightBase: Math.min(900, Math.max(100, Number(ts.fontWeight) || 400))
    readonly property int weightMedium: Math.min(900, weightBase + 100)
    readonly property int weightBold: Math.min(900, weightBase + 200)
    // a chosen tab's or chip's words; 0 or unset is weightMedium
    readonly property int tabActiveWeight: Number(ts.tabActiveWeight) > 0 ? Math.min(900, Math.max(100, Number(ts.tabActiveWeight))) : weightMedium
    // The title bar's words: their size before the scales, and their weight;
    // 0 is medium
    readonly property real titleFontSize: ts.titleFontSize !== undefined ? Number(ts.titleFontSize) : 12
    readonly property int titleWeight: Number(ts.titleFontWeight) > 0 ? Number(ts.titleFontWeight) : weightMedium

    // Type ramp (typeRamp). Size steps bucket fs() literals: [name, below, base].
    readonly property var typeBuckets: [["caption", 11, 10], ["small", 12, 11], ["body", 14, 12], ["bodyLarge", 16, 14],
                                        ["subtitle", 20, 16], ["title", 28, 20], ["display", Infinity, 32]]
    // element steps and the literal a site names when it gives none (`name@literal`)
    readonly property var typeElements: ({ label: 11, cardTitle: 10, cardMeta: 9, rowTitle: 13, rowMeta: 11,
                                           heading: 16, npTitle: 19, npArtist: 14, barTitle: 13, barArtist: 11,
                                           settingsLabel: 13, pageTitle: 20, shelfTitle: 15, barTime: 11,
                                           windowTitle: 12, placeholder: 13, account: 12, sectionLabel: 10 })
    function bucketOf(n) {
        let i = 0
        while (n >= typeBuckets[i][1]) ++i
        return i
    }
    // a string, so a theme change that leaves the ramp and textCase alone re-runs no fs() binding
    readonly property string typeRampKey: {
        const r = ts.typeRamp && typeof ts.typeRamp === "object" ? ts.typeRamp : null
        const c = ts.textCase && typeof ts.textCase === "object" ? ts.textCase : null
        return r || c ? JSON.stringify({ r: r, c: c }) : ""
    }
    readonly property var typeRamp: typeRampOf(typeRampKey)
    // the cheap test text components make first: a ramp or a textCase is set
    readonly property bool typeOn: typeRampKey.length > 0
    readonly property var typeStepNone: ({ own: 0, ref: 1, line: 0, weight: 0, tracking: 0, caps: Font.MixedCase })
    // element steps whose words are content (textCase.content); every other step is a label
    readonly property var typeContent: ({ cardTitle: true, cardMeta: true, rowTitle: true, rowMeta: true,
                                          npTitle: true, npArtist: true, barTitle: true, barArtist: true })
    // textCase: the case of text with no step case of its own; typed text keeps its own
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
        // a step's own fields; undefined where it sets none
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
    // An element step at a site, `name` or `name@literal`: the bucket of the site's literal,
    // then the element's own fields. Resolved once per ramp change and key.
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
    // A bar cell's `size`: px, or a size step's name. sizeBase gives a step's base, for text that fs() then
    // moves; sizePx the size the step draws at, for a cell that is not text. 0 for anything else.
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
    // a site's own weight unless its step sets one
    // steps a site takes only where the ramp names them, not from their literal's bucket
    readonly property var typeExplicit: ({ account: true })
    // the ramp names this element step itself: a site new to the ramp takes it only then
    function stepSet(name) {
        const e = typeOn && typeRamp.on ? typeRamp.elements[name] : null
        return !!e && Object.keys(e).some(k => e[k] !== undefined)
    }
    function fw(w, key) { if (!typeOn) return w; const e = step(key); return e.weight > 0 ? e.weight : w }
    // elements whose sites set no weight: the step's weight is applied to the text itself
    readonly property var typeWeightless: ({ cardMeta: true, rowMeta: true, account: true })
    // A text's step bindings, installed when its site's step is set (sites bind it to typeOn),
    // so an unset ramp costs no binding. Once in they stay: with the ramp off they give the
    // plain values. Tracking follows holder.stepPx, written once a font change is laid out: a
    // binding on fontInfo writes the font from inside Qt's own layout, which crashes Qt 6.12.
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
        // after the bindings: their first writes are not changes the hooks need to see
        if (first) stepInit(t, holder)
    }
    // textCase.labels for an unstepped InkText; one in capitals under capCentre is hooked for it once,
    // after the binding that asked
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
        for (const t of q) try { if (t.stepPx === 0) stepInit(t, t) } catch (e) {}   // gone before its turn
    }
    function fontPx(f) { return f.pixelSize > 0 ? f.pixelSize : f.pointSize * 4 / 3 }
    // Once per text, from its first step or, unstepped, the first time it draws in capitals:
    // holder.stepPx follows the font, and capCentre hooks the text
    function stepInit(t, holder) {
        holder.stepPx = fontPx(t.font)
        t.fontChanged.connect(() => { holder.stepPx = fontPx(t.font) })
        if (holder.capCentreOff === true) return
        // capCentre: a capitals label moved inside its own box so its cap height, not its line box,
        // sits in the middle; the paddings cancel, so its size and its parent's layout stay. Set,
        // not bound: the shift reads the box the paddings sit in. After the event that asked: a size
        // change arrives from inside Qt's own text layout, and a padding written there lays the text
        // out again inside it (Qt 6.12 crashes in positionInlineImages, as with tracking above)
        const centre = () => {
            try {
                const d = capShift(t, holder.step)
                if (t.topPadding !== d) { t.bottomPadding = -d; t.topPadding = d }
            } catch (e) {}   // the text went before its turn came
        }
        const later = () => Qt.callLater(centre)
        for (const s of [t.heightChanged, t.yChanged, t.textChanged, t.fontChanged, t.lineHeightChanged, t.lineHeightModeChanged, t.lineCountChanged,
                         t.verticalAlignmentChanged, t.wrapModeChanged, capCentreChanged, typeRampChanged])
            s.connect(t, later)
        if (t.parent) t.parent.heightChanged.connect(t, later)
        later()
    }
    // `capCentre`: every single-line label drawn in capitals (its step's case or textCase upper)
    // centred on its cap height in whole device px; mixed case, other scripts and emoji keep the line box
    readonly property bool capCentre: ts.capCentre === true || ts.capCentre === "caps" || ts.capCentre === "all"
    // capCentre "all": a row's single line of words in mixed case sits on its capitals too, moved
    // inkShift(font) down from its line box's middle
    readonly property bool capCentreAll: ts.capCentre === "all"
    // read from the text as laid out: its box's middle less its capitals' middle (its own baseline,
    // its paddings taken off), on a device px
    function inkShift(t) {
        if (!capCentreAll || !t || t.height <= 0) return 0
        const px = fontPx(t.font), f = capFace(t.font.family, t.font.weight)
        const top = t.topPadding || 0, h = t.height - top - (t.bottomPadding || 0)
        const d = h / 2 - (t.baselineOffset - top - f.cap * px / 2)
        const r = GridUi.dpr > 0 ? GridUi.dpr : 1
        return Math.round(d * r) / r
    }
    // px a line's baseline sits below its own font's ascent, on a device px. A fallback face (CJK,
    // symbols) brings its taller ascent into the line and drops it 4 px at 12 px; the ink is lifted
    // by this so every row's words share the Latin baseline
    function lineDrop(t) {
        if (!t || !t.text || !capScripts.test(t.text)) return 0
        const d = t.baselineOffset - (t.topPadding || 0) - capFace(t.font.family, t.font.weight).ascent * fontPx(t.font)
        const r = GridUi.dpr > 0 ? GridUi.dpr : 1
        return d < 0.5 ? 0 : Math.round(d * r) / r
    }
    // a face's ascent, descent and capital H per px, measured once a face at 1000 px
    property var capFaces: ({})
    // the side bearing of a text's first letter at px: how far its ink starts right of the Text's x
    // The probe's font is set whole and each answer kept: a field write (font.family = …) reads the
    // font first, so every binding that measured hung on the probe and looped
    property var inkLeads: ({})
    function inkLead(text, family, weight, px) {
        if (!text || !text.length) return 0
        const key = family + "|" + weight + "|" + text.charAt(0)
        let l = inkLeads[key]
        if (l === undefined) { probeFace(family, weight); l = inkLeads[key] = capProbe.tightBoundingRect(text.charAt(0)).x / 1000 }
        return l * px
    }
    // the side bearing past a text's last letter at px: how far its ink ends left of its advance
    property var inkTrails: ({})
    function inkTrail(text, family, weight, px) {
        if (!text || !text.length) return 0
        const ch = text.charAt(text.length - 1), key = family + "|" + weight + "|" + ch
        let t = inkTrails[key]
        if (t === undefined) {
            probeFace(family, weight)
            const r = capProbe.tightBoundingRect(ch)
            t = inkTrails[key] = (capProbe.advanceWidth(ch) - r.x - r.width) / 1000
        }
        return t * px
    }
    function probeFace(family, weight) {
        capProbe.font = Qt.font({ family: family, weight: weight, pixelSize: 1000, hintingPreference: Font.PreferNoHinting })
    }
    readonly property FontMetrics capProbe: FontMetrics { font.pixelSize: 1000; font.hintingPreference: Font.PreferNoHinting }
    function capFace(family, weight) {
        const key = family + "|" + weight
        let f = capFaces[key]
        if (f) return f
        probeFace(family, weight)
        f = { ascent: capProbe.ascent / 1000, descent: capProbe.descent / 1000, cap: -capProbe.tightBoundingRect("H").y / 1000 }
        capFaces[key] = f
        return f
    }
    readonly property var capLetters: /[A-Za-z\u00c0-\u024f]/
    readonly property var capScripts: /[^\u0000-\u024f\u2000-\u206f\u20a0-\u20cf\u2100-\u214f]/
    // px a label is moved down so its capitals are centred in it, the baseline on a device px
    // a stepped text reads its step's case (memoised), an unstepped one its font's
    function capShift(t, name) {
        if (!capCentre || (name ? step(name).caps : t.font.capitalization) !== Font.AllUppercase) return 0
        const txt = t.text
        // one line only: a wrapped label's box is its lines', and centring one line in it moves the rest
        // over whatever sits below (a card title over its artist)
        if (!txt || capScripts.test(txt) || txt.indexOf("\n") >= 0 || t.lineCount > 1) return 0
        // words only: times and counts have no capitals to centre and keep their line box
        if (!capLetters.test(txt)) return 0
        const px = t.font.pixelSize > 0 ? t.font.pixelSize : t.font.pointSize * 4 / 3
        const f = capFace(t.font.family, t.font.weight)
        const h = t.height - t.topPadding - t.bottomPadding
        // not laid out yet: no box to centre in (its height arrives with a change of its own)
        if (h <= 0) return 0
        // the baseline in the box as the Text laid it out: a hinted face rounds its ascent, so the
        // unhinted probe's is up to a px off (Windows' FreeType, full hinting)
        const base = t.baselineOffset - t.topPadding
        // the baseline where the capitals' middle is the box's; a label centred in its parent (to
        // the half px anchors round to) takes the parent's middle, so that rounding goes too
        const p = t.parent, y = t.y
        const mid = p && p.height > 0 && Math.abs(y + t.height / 2 - p.height / 2) <= 0.51 ? p.height / 2 - y : h / 2
        const want = mid + f.cap * px / 2
        const d = (GridUi.dpr > 0 ? GridUi.dpr : 1)
        // on a device px of the parent, which sits on one
        return Math.round((y + want) * d) / d - y - base
    }
    // a step's tracking and line height for text drawn at px
    function stepTracking(name, px) { const e = step(name); return e.tracking * px / e.ref }
    // px of a line of `font` alone, times k; 0 without the backend or under the preview baker
    function linePx(font, k) { return typeof ThemeBackend !== "undefined" && typeof ThemeBackend.lineHeight === "function" ? ThemeBackend.lineHeight(font) * k : 0 }
    function stepLine(name, px) { const e = step(name); return e.line > 0 ? Math.round(e.line * px / e.ref) : 0 }
    // times and counts draw tabular figures when the theme asks
    readonly property bool tabularFigures: ts.tabularFigures === true
    readonly property var figures: tabularFigures ? ({ tnum: 1 }) : ({})
    // a text field's focus: `edge` (borderStrong), `underline` (a line from the middle), `ring`
    readonly property string inputFocusStyle: ts.inputFocus === "underline" || ts.inputFocus === "ring" ? ts.inputFocus : "edge"

    // theme settings surfaced for QML (hover fade, mini)
    readonly property real hoverOpacity: ts.hoverOpacity !== undefined ? ts.hoverOpacity : 0.3
    // fade trigger: "off" | "hover" (mouse away) | "focus" (window inactive)
    readonly property string fadeMode: ts.fadeMode || "off"
    readonly property string miniFadeMode: ts.miniFadeMode || "off"
    // the search row and the tab row, one under the other or one row
    readonly property bool headerCombined: ts.header === "combined"
    function headerCanCombine(availableWidth, tabsWidth) {
        // Reserve a usable field as well as the filter button. A combined
        // theme at the default 400px width otherwise loses search entirely
        // and puts the filter button over the last tab.
        return headerCombined && availableWidth >= tabsWidth + sp(160) + iconBtn + gap(4)
            + inset("header", "left") + inset("header", "right")
    }
    // What a framed control's face is. a push button, a chip and an option
    // chip are buttons; a dropdown is a button unless the theme draws it as
    // an input. One answer for every framed control.
    readonly property bool inputSelects: ts.inputSelects === true || ts.inputSelects === "on"
    // What a held button does: nothing, take the `buttonPress` face, or take
    // it and move its content a pixel down and right. Not named `buttonPress`
    // here because that is the colour property of the role of the same name —
    // the setting picks the look, the role paints it.
    readonly property string pressStyle: ts.buttonPress || "none"
    // `active` is a button that is ON — the chosen layout, the open filter
    // row, the selected tab. Held still wins over it: press is what the hand
    // is doing now.
    // `disabled` and `focused` (keyboard focus) take buttonDisabled and buttonFocus,
    // which follow `button` until set
    function faceOf(kind, hovered, pressed, active, disabled, focused) {
        if (kind === "close") return pressed && pressStyle !== "none" ? "closeFacePress" : (hovered ? "closeFaceHover" : "closeFace")
        // The title bar's other buttons have faces of their own, which follow
        // the button's until a theme gives them a title bar's look
        if (kind === "title") {
            if (pressed === true && pressStyle !== "none") return "titleButtonPress"
            if (active === true) return "titleButtonActive"
            return hovered ? "titleButtonHover" : "titleButton"
        }
        // A tab's or chip's face is a choice that can be on, so it has faces of
        // its own, which follow the button's until a theme sets them
        if (kind === "tab" && disabled !== true) {
            if (pressed === true && pressStyle !== "none") return active === true ? "tabFaceActivePress" : "tabFacePress"
            if (active === true) return hovered ? "tabFaceActiveHover" : "tabFaceActive"
            if (hovered) return "tabFaceHover"
            return focused === true ? "tabFaceFocus" : "tabFace"
        }
        // an icon toggle (a page's layout, the search filters, the visualizer's
        // settings) has faces of its own, which follow the button's until set
        if (kind === "icon" && disabled !== true) {
            if (pressed === true && pressStyle !== "none") return active === true ? "iconFaceActivePress" : "iconFacePress"
            if (active === true) return hovered ? "iconFaceActiveHover" : "iconFaceActive"
            if (hovered) return "iconFaceHover"
            if (focused !== true) return "iconFace"
        }
        // a round button (an icon in a disc) has faces of its own, which
        // follow the button's until a theme sets them
        if (kind === "round" && disabled === true) return "roundFaceDisabled"
        if (kind === "round" && focused !== true) {
            if (pressed === true && pressStyle !== "none") return "roundFacePress"
            return hovered ? "roundFaceHover" : "roundFace"
        }
        if (kind === "round" && !(pressed === true && pressStyle !== "none") && active !== true && !hovered) return "roundFaceFocus"
        // A primary push button has faces of its own, which follow the accent's.
        // Held, it never greys: the press face follows accentHover until set.
        if (kind === "primary") {
            if (pressed === true && hovered && pressStyle !== "none") return "primaryFacePress"
            return hovered ? "primaryFaceHover" : focused === true ? "primaryFaceFocus" : "primaryFace"
        }
        if (kind === "accent") return hovered ? "accentHover" : "accent"
        // a dropdown drawn as an input keeps the input's face: it is a field,
        // and a field does not sink
        if (kind === "select" && inputSelects) return disabled === true ? "input" : hovered ? "hover" : "input"
        if (disabled === true) return "buttonDisabled"
        if (pressed === true && pressStyle !== "none") return "buttonPress"
        // On is already the answer. a button that is the current choice does
        // not light up under the pointer: hover says "this is what you would
        // pick", and there is nothing to pick — the chosen layout, the open
        // filter row, a tab in the button style all stay put.
        if (active === true) return hovered ? "buttonActiveHover" : "buttonActive"
        if (hovered) return "buttonHover"
        return focused === true ? "buttonFocus" : "button"
    }
    // The picture to load for a `src` at a device ratio: its @2x when there is one and
    // the ratio is above 1. Qt sizes an @2x file at half its pixels, so cuts stay the 1x's.
    function picture(src, dpr) {
        const s = src ? String(src) : ""
        // never the network: a scheme but file, qrc, data and image draws nothing
        if (/^[a-z][a-z0-9+.-]+:/i.test(s) && !/^(file|qrc|data|image):/i.test(s)) return ""
        // a preview's stand-in backend has no lookup
        if (!s.length || typeof ThemeBackend === "undefined" || ThemeBackend === null
            || typeof ThemeBackend.picture !== "function") return s
        return ThemeBackend.picture(s, dpr)
    }
    // how far a held button's content moves, in px — 0 unless the theme sinks
    function pressShift(pressed) { return pressed === true && pressStyle === "sink" ? 1 : 0 }
    // Whether a bare icon sits on a button face, per place: the title bar's
    // window buttons, a page's tools, the transport and the bar's buttons.
    // `bare` is the icon alone, the default.
    readonly property string titleButtons: ts.titleButtons || "bare"
    // minimise, maximise and close, in every window: unset takes titleButtons
    readonly property string windowButtons: ts.windowButtons || titleButtons
    // the words windowButtons `text` draws: minimize, maximize, restore, close; a key left unset draws its default
    readonly property var windowButtonWords: ts.windowButtonWords && typeof ts.windowButtonWords === "object" ? ts.windowButtonWords : ({})
    function windowWord(key, fallback) {
        const w = windowButtonWords[key]
        return typeof w === "string" && w.length > 0 ? w : fallback
    }
    // The click-through lock: glyph | button | pill | tab, at centre | title | left | right
    readonly property string lockStyle: ts.lockStyle || "glyph"
    readonly property string lockPlace: ts.lockPlace || "centre"
    // the queue, visualizer and video windows: card | title (a title bar with close)
    readonly property string popupFrame: ts.popupFrame || "card"
    readonly property string toolButtons: ts.toolButtons || "bare"
    readonly property string transportButtons: ts.transportButtons || "bare"
    // a page's main action (Play all, Save, Refresh): secondary | primary
    readonly property string pageActions: ts.pageActions === "primary" ? "primary" : "secondary"
    // push buttons: framed faces, or bare link words (danger ones in `danger`)
    readonly property bool linkButtons: ts.pushButtons === "link"
    // a dropdown's head: a framed box, or its value as a link word with a ▾
    readonly property bool wordSelects: ts.selects === "word"
    // a menu's rows: plain, or a list: ruled apart, link words, the chosen one in brackets
    readonly property bool listMenus: ts.menuRows === "list"
    // a list menu's rule between two entries: on unless the theme turns it off
    readonly property bool menuRules: ts.menuRules !== false
    // an empty state's words (emptyText): centred (unset), at the view's top-left ("start") or in a
    // ruled band across its top ("band"); `ink` their ink, unset the site's own
    readonly property string emptyPlace: ts.emptyText && (ts.emptyText.place === "start" || ts.emptyText.place === "band") ? ts.emptyText.place : ""
    readonly property string emptyInk: ts.emptyText && typeof ts.emptyText.ink === "string" ? ts.emptyText.ink : ""
    // a scrolling row's clipped edge: fade (unset), cut (a hard edge and a 1 px rule) or dither
    readonly property bool overflowCut: ts.overflowEdge === "cut"
    readonly property bool overflowDither: ts.overflowEdge === "dither"
    // a word control under the pointer: as it is, or on a plate of its ink (wordHover "invert")
    readonly property bool wordInvert: ts.wordHover === "invert"
    // a word that is a value (the bar's "vol 72") drags up and down, or across ("horizontal")
    readonly property bool wordDragAcross: ts.wordDrag === "horizontal"
    // search fields: boxed like any field, or bare words
    readonly property bool bareSearch: ts.searchFields === "bare"
    // the air between two tabs, in spacing units; none between segments
    readonly property real tabGap: ts.tabGap !== undefined ? Number(ts.tabGap) : 2
    // a mark between two view tabs, and between two chips: none | "|" | "/"
    readonly property string tabSeparator: sepOf(ts.tabSeparator)
    readonly property string chipSeparator: sepOf(ts.chipSeparator)
    function sepOf(v) { return v === "|" || v === "/" ? v : "none" }
    // the settings window's page tabs; below 0 they take tabGap
    readonly property real pageTabGap: ts.pageTabGap !== undefined && Number(ts.pageTabGap) >= 0 ? Number(ts.pageTabGap) : tabGap
    // the tabs' height in the filled, pill and segment styles — the header's,
    // the settings window's and the queue's — and a segment track's padding
    // around the tabs it holds
    readonly property real tabHeight: ts.tabHeight !== undefined ? Number(ts.tabHeight) : 22
    // the look keys the theme or a ui override sets, each true; a key absent here is the default
    property var ownKeys: typeof ThemeBackend !== "undefined" ? ThemeBackend.ownSettingKeys : ({})
    readonly property real tabTrackPad: ts.tabTrackPad !== undefined ? Number(ts.tabTrackPad) : 4
    // a tab's and a chip's label padding, px a side: n or { left, right }; below 0 each style's own
    readonly property var tabPad: ts.tabPad !== undefined ? ts.tabPad : -1
    function tabPadOf(side, own) {
        const t = tabPad
        const v = typeof t === "number" ? t : t && t[side] !== undefined ? Number(t[side]) : -1
        return v >= 0 ? v : own
    }
    // where a list row's ::edge draws: bottom | top | both | box, and how wide
    readonly property string rowEdge: ts.rowEdge || "bottom"
    readonly property real rowEdgeWidth: ts.rowEdgeWidth !== undefined ? Number(ts.rowEdgeWidth) : 1
    // the air above a page header's first row, between its rows and below its last:
    // the mean of the pageHeader top and bottom insets, at most 3 past the smaller, at least 3
    readonly property int pageHeaderAir: {
        const t = inset("pageHeader", "top"), b = inset("pageHeader", "bottom"), f = Math.round(3 * uiScale)
        return Math.max(f, Math.min(Math.round((t + b) / 2), Math.min(t, b) + f))
    }
    // `underTabs`: px from the view tabs' visible bottom (their words, or their faces) to the visible
    // top of a page's first row; unset, the row's box sits pageHeaderAir under the bar
    readonly property real underTabs: typeof ts.underTabs === "number" && ts.underTabs >= 0 ? ts.underTabs * uiScale : -1
    // Main writes the px from the tabs' visible bottom to the top of the page under them, and from the bar's bottom
    property real tabsAirBelow: 0
    property real tabsPageGap: 0
    // the y of a page's first row under the tabs, given the air its box has above what it draws;
    // never so high that what it draws reaches into the bar
    function underTabsY(air) { return underTabs < 0 ? pageHeaderAir : Math.max(-air - tabsPageGap, Math.round((underTabs - tabsAirBelow - air) * (GridUi.dpr || 1)) / (GridUi.dpr || 1)) }
    // a line of words' ink above and below its baseline at px: ascenders, descenders and an underline
    function wordInk(family, weight, px) {
        const key = family + "|" + weight
        let k = wordInks[key]
        if (!k) {
            probeFace(family, weight)
            const up = capProbe.tightBoundingRect("Hbdfhklt"), down = capProbe.tightBoundingRect("gjpqy")
            k = wordInks[key] = { above: -up.y / 1000, below: Math.max(down.y + down.height, capProbe.underlinePosition + capProbe.lineWidth) / 1000 }
        }
        return { above: k.above * px, below: k.below * px }
    }
    property var wordInks: ({})
    // where one line of words centred in a box h tall puts its baseline: its line box's middle
    function wordBaseline(h, family, weight, px) {
        const f = capFace(family, weight)
        return (h - (f.ascent + f.descent) * px) / 2 + f.ascent * px
    }
    // the box's air above such words' ink
    function wordAirAbove(h, family, weight, px) { return wordBaseline(h, family, weight, px) - wordInk(family, weight, px).above }
    // between two icon buttons in a group: the title bar's window buttons,
    // a page's layout toggle. The player bar's are in its layout.
    readonly property real buttonGap: ts.buttonGap !== undefined ? Number(ts.buttonGap) : 2
    // butted neighbours share one rule: a strip with no gap, and cards at cardGap 0, overlap by their ::edge width
    readonly property bool edgeMerge: ts.edgeMerge === true
    // a strip's spacing: `own`, or at 0 under edgeMerge minus the width of `face`'s ::edge
    function stripGap(own, face) { return edgeMerge && own === 0 ? -lineW(edgeWidth(face + "::edge", 1)) : own }
    // a 1 px line under headerGrid is the grid's rule
    function lineW(w) { return headerGrid && w === 1 ? gridRule : w }
    // chips have no gap key: under edgeMerge they butt and share their ::edge, unless a separator stands between them
    function chipGap(own) { return edgeMerge && chipSeparator === "none" ? -lineW(edgeWidth("tabFace::edge", 1)) : own }
    // px between two cards, across and down; below 0 each grid's own
    readonly property real cardGap: ts.cardGap !== undefined && Number(ts.cardGap) >= 0 ? Number(ts.cardGap) : -1
    readonly property real cardMerge: edgeMerge && cardGap === 0 ? lineW(edgeWidth("card::edge", 1)) : 0
    // a card's margins in its grid cell, left, right and bottom: by default gap(4), gap(4), gap(8)
    readonly property real cardPadL: cardGap < 0 ? gap(4) : Math.floor(cardGap / 2)
    readonly property real cardPadR: cardGap < 0 ? gap(4) : cardGap - Math.floor(cardGap / 2) - cardMerge
    readonly property real cardPadB: cardGap < 0 ? gap(8) : cardGap - cardMerge
    // the space between two cards a Flow or Row lays out: `own` unless cardGap is set
    function cardSpace(own) { return cardGap < 0 ? own : cardGap - cardMerge }
    // The media filter: filter layers over cover art, channel pictures, video and the
    // visualizer. `mediaFilter` { layers, on } is the shared stack and where it applies;
    // `mediaFilterArt` `…Channels` `…Video` `…Visualizer` { layers } replace it for one.
    // An older artTone (grey, tint with artDark and artLight) reads as one layer.
    readonly property var mediaTargets: ["art", "channels", "video", "visualizer"]
    readonly property var mediaOnDefault: ["art", "channels", "video", "visualizer"]
    // A saved `on` equal to the old default, written before `onv` 2, is the default: the
    // visualizer joins it. Every write since carries `onv` 2 and stays as saved.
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
    // A media filter key as the picker previews it, else as saved
    property var mediaLive: null
    function mediaSetting(k, saved) { return !saved && mediaLive !== null && mediaLive.hasOwnProperty(k) ? mediaLive[k] : ts[k] }
    function previewMedia(k, v) {
        // what pictures show until the first tick: what they show now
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
    // a preview running: what bindings over many pictures read, so a tick does not wake them
    readonly property bool mediaPreviewing: mediaLive !== null
    // pictures keep their frame while a re-filtered one decodes, through the last one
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
    // the filter layers one target draws through, bottom first
    function mediaLayers(target, saved) {
        const own = mediaSetting(mediaOwnKey(target), saved)
        if (own !== undefined && own !== null) return mediaStackOf(own)
        const mf = mediaShared(saved)
        if (!mf) return []
        const on = mediaOnOf(mf)
        return on.indexOf(target) >= 0 ? mediaStackOf(mf) : []
    }
    // tint's two ends as colours, the darker first: a dark preset's light ink never
    // turns a picture into its negative
    // One end of a tint: a role by name, a role layer { kind }, a colour following a tint
    // ({ colour, tint }), or a colour; unset is `fallback`'s role. As drawn: a role is under the
    // All colours shift already, a colour and a tint's place take it here; `written`, before
    // the shift, as the colour editors show and write it.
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
    // a colour under the All colours shift shown now
    function drawnColour(c) {
        if (typeof ThemeBackend === "undefined" || !ThemeBackend.drawnColour) return c
        // a saved shift bumps the revision; a previewed one moves only the palette
        const dep = ThemeBackend.revision, dep2 = p
        return Qt.color(ThemeBackend.drawnColour(c.toString()))
    }
    function tintEnds(params) {
        // as written, or as layersOf normalised it (unknown keys under `own`)
        const p = params && params.own && typeof params.own === "object" ? params.own : (params || ({}))
        const a = tintEndColour(p.dark, "text"), b = tintEndColour(p.light, "window")
        const lum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b
        return lum(a) <= lum(b) ? [a, b] : [b, a]
    }
    // A palette layer's colours, `count` of them: each a role, a colour or a tint as a tint's
    // ends are, unset ones an even OKLab ramp between the first and the last (Ink, Paper)
    // Picked colours are the set, as a fixed palette is in didder and TIP: with `palv` 2 every slot
    // is its own stored colour and an empty one adds nothing. Older saves read as they were drawn:
    // two picks or more are the set, fewer fill the unset slots with the even OKLab ramp, until
    // seedChosen stores that once. `slots`: every slot, an empty one null, for the swatch row.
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
    // a palette's colours as the shaders take them, sixteen: rgb packed into one float (r 65536 +
    // g 256 + b, exact in a float) beside each colour's OKLab
    // the chosen colours a filter layer draws with: a palette's, posterize's colours style,
    // a dither to chosen colours; [] for the rest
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
    // a kind's chosen-colour slots: 0 unless it draws to chosen colours
    function chosenSlots(kind, own) {
        const p = own || ({})
        const opt = (k, d) => p[k] !== undefined ? parseFloat(p[k]) : d
        const n = (v) => Math.max(2, Math.min(16, Math.round(v)))
        if (kind === "palette") return n(opt("count", 4))
        if (kind === "posterize" && Math.round(opt("style", 0)) === 3) return n(opt("count", 4))
        if (kind === "dither" && Math.round(opt("set", 0)) === 1) return n(opt("levels", 2))
        return 0
    }
    // What an older save draws, stored once as real picks (`palv` 2): no colour changes, and from
    // then on no slot follows another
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
    // slots from `from` up, new to the set, start as real picks on the ramp from the first to paper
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
    // a filter layer's eight floats: its options, or tint's two colours
    function filterPars(kind, raw) {
        if (kind === "tint") {
            const e = tintEnds(raw && raw.params)
            return [Qt.vector4d(e[0].r, e[0].g, e[0].b, 0), Qt.vector4d(e[1].r, e[1].g, e[1].b, 0)]
        }
        const pr = styledOf(raw)
        // depth: x 0 the nearest of its colours, matched by y; 1 par3's levels a channel
        if (kind === "depth") {
            const s = depthSet(pr.own), m = depthMatch(pr.own)
            return s.colours ? [Qt.vector4d(0, m, 0, 0), Qt.vector4d(0, 0, 0, 0)]
                             : [Qt.vector4d(1, m, 0, 0), Qt.vector4d(s.levels[0], s.levels[1], s.levels[2], 0)]
        }
        const out = [optionVec(kind, pr, 0), optionVec(kind, pr, 4), optionVec(kind, pr, 8), optionVec(kind, pr, 12),
                     optionVec(kind, pr, 16), optionVec(kind, pr, 20)]
        // a dither fed by a depth: its levels a channel in par6's yzw
        const dl = pr.own.depthLevels
        if (kind === "dither" && isList(dl) && dl.length === 3)
            out[4] = Qt.vector4d(out[4].x, parseFloat(dl[0]) || 2, parseFloat(dl[1]) || 2, parseFloat(dl[2]) || 2)
        return out
    }
    // A filter rung's options and palette vectors, worked out once for every rung with the same
    // kind and params under one palette: a tint's filter layer is the same on each of its places
    // (57 rungs a lever step on Modern's Ground).
    readonly property var vecMemo: ({ gen: -1, rev: -1, pal: null, map: null })
    function filterVecs(kind, raw) {
        // read on a hit too: a rung follows the palette through these
        const gen = paletteGen, rev = typeof ThemeBackend !== "undefined" ? ThemeBackend.revision : 0
        const m = vecMemo, pl = p
        if (m.gen !== gen || m.rev !== rev || m.pal !== pl || m.map === null) { m.gen = gen; m.rev = rev; m.pal = pl; m.map = new Map() }
        const key = kind + JSON.stringify(raw && raw.params)
        let v = m.map.get(key)
        if (v === undefined) { v = ({ pars: filterPars(kind, raw), pal: paletteVecs(kind, raw) }); m.map.set(key, v) }
        return v
    }
    // A target's stack as one string ThumbImageProvider and the video read: per layer
    // "<kind index>:<opacity>:<eight floats>" (sixteen for a kind with more options), ";" between
    // layers; "" is no filter.
    function mediaCode(target, saved) {
        const ls = mediaLayers(target, saved)
        const parts = []
        for (let i = 0; i < ls.length; ++i) {
            const k = sourceOf(ls[i]), L = k === "dither" ? ditherFed(ls[i], ls[i + 1]) : ls[i], pp = filterPars(k, L)
            const o = ls[i] && typeof ls[i] === "object" && ls[i].opacity !== undefined ? Math.max(0, Math.min(1, parseFloat(ls[i].opacity) || 0)) : 1
            const f = (x) => String(Math.round(x * 10000) / 10000)
            const fields = [filterIndex(k), f(o), f(pp[0].x), f(pp[0].y), f(pp[0].z), f(pp[0].w),
                            f(pp[1].x), f(pp[1].y), f(pp[1].z), f(pp[1].w)]
            // a kind with more than eight options (dither) adds eight more at a time
            const most = fillOptions(k).reduce((m, o) => Math.max(m, o.slot === undefined ? 0 : o.slot), 0)
            for (let b = 2; b + 1 < pp.length && most >= b * 4; b += 2)
                fields.push(f(pp[b].x), f(pp[b].y), f(pp[b].z), f(pp[b].w), f(pp[b + 1].x), f(pp[b + 1].y), f(pp[b + 1].z), f(pp[b + 1].w))
            let part = fields.join(":")
            // a palette's colours after "@", RRGGBB each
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
    // What decoded pictures take while the picker previews: at most one re-filter a 150 ms,
    // the last value always following; the video and visualizer codes move every tick
    readonly property string mediaArtCodeShown: mediaPreviewing ? mediaArtHeld : mediaArtCode
    readonly property string mediaChannelsCodeShown: mediaPreviewing ? mediaChannelsHeld : mediaChannelsCode
    property string mediaArtHeld: ""
    property string mediaChannelsHeld: ""
    // previewMedia's: the codes now, or at the tick's end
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
    // as saved, whatever the picker previews: what hidden pictures keep
    readonly property string mediaArtCodeSaved: mediaPreviewing ? mediaCode("art", true) : mediaArtCode
    readonly property string mediaChannelsCodeSaved: mediaPreviewing ? mediaCode("channels", true) : mediaChannelsCode
    // a card's duration badge in its picture's bottom left corner, else the bottom right
    readonly property bool badgeLeft: ts.badgePlace === "left"
    // `badgeInset`: px from the picture's visible corner to the badge (4); 0 sits it flush, on a ruled grid's rules
    readonly property real badgeInset: gridRule + gap(typeof ts.badgeInset === "number" && ts.badgeInset >= 0 ? ts.badgeInset : 4)
    // things fade in and out, or cut: motion.fade "cut" shows and hides at once everywhere a
    // fade lives (a picture still shows its placeholder until it is ready, then cuts in)
    readonly property bool fades: !(ts.motion && ts.motion.fade === "cut")
    // toasts fade in and out, or appear and go at once
    readonly property bool toastFade: ts.toastFade !== false && fades
    // the volume toast: "72%", or the bar meters' "vol [#######---] 72"
    readonly property bool volumeToastMeter: ts.volumeToast === "meter"
    function volumeMeter(v) {
        const n = Math.round(v * 10)
        return "vol [" + "#".repeat(n) + "-".repeat(10 - n) + "] " + Math.round(v * 100)
    }
    // a hovered or keyboard-current entry: its `hover` fill, or a marker glyph in its left inset
    readonly property bool hoverMarker: ts.hoverStyle === "marker"
    readonly property string hoverMarkerGlyph: typeof ts.hoverMarker === "string" && ts.hoverMarker.length ? ts.hoverMarker : ">"
    // Now playing's words over the picture: on it, or on a solid plate of `window`
    readonly property bool npPlates: ts.npText === "plate"
    readonly property real npPlatePad: 8
    // the duration on the card's meta line instead, with no badge over the picture
    readonly property bool badgeCaption: ts.badgePlace === "caption"
    // the hover marker's column, kept clear at a row's left so the marker never sits on its words
    readonly property real markerColumn: hoverMarker ? fs(12) : 0
    // a channel's picture: round (unset), or square
    readonly property bool avatarSquare: ts.avatarShape === "square"
    function avatarRadius(w) { return avatarSquare ? 0 : w / 2 }
    // px of `border` round a channel's picture and banner; 0 none
    readonly property real channelEdge: Math.max(0, Math.min(4, Number(ts.channelEdge) || 0))
    // px of `divider` under a shelf's heading; 0 none
    readonly property real headingRule: Math.max(0, Math.min(4, Number(ts.headingRule) || 0))
    // a new upload's mark: the dot, or a typed *
    readonly property bool newStar: ts.newMark === "star"
    // indeterminate progress: the turning arc, or a typed | / - \
    readonly property bool textSpinner: ts.spinner === "text"
    // px of rule round a page's title and its tool row, in `border`; 0 none
    readonly property real pageHeaderRule: Math.max(0, Math.min(8, Number(ts.pageHeaderRule) || 0))
    // every top-level page's name in the pageTitle step over its tool row
    readonly property bool pageTitle: ts.pageTitle === true || (ts.pageTitle !== null && typeof ts.pageTitle === "object")
    // `pageTitle.fit` "caps": the capitals span the title box, cap tops on its top rule, baseline on its bottom one
    readonly property bool pageTitleCaps: pageTitle && typeof ts.pageTitle === "object" && ts.pageTitle.fit === "caps"
    // `pageTitle.gap`: px between one letter's ink and the next, each letter set on its own; -1 off
    readonly property real pageTitleGap: pageTitle && typeof ts.pageTitle === "object" && typeof ts.pageTitle.gap === "number"
                                         ? Math.max(0, Math.min(40, ts.pageTitle.gap)) : -1
    // `windowHeading`: a window's heading (the main window's "melo") as pageTitle sets a page's,
    // `fit` "caps" filling its title bar, `gap` its letters' spacing
    readonly property bool windowHeadingCaps: ts.windowHeading !== null && typeof ts.windowHeading === "object" && ts.windowHeading.fit === "caps"
    readonly property real windowHeadingGap: ts.windowHeading !== null && typeof ts.windowHeading === "object" && typeof ts.windowHeading.gap === "number"
                                             ? Math.max(0, Math.min(40, ts.windowHeading.gap)) : -1
    // the title bar's keys, the search row, the tabs and a page's head as one grid of cells that
    // butt the window frame and each other and share one rule, gridRule px in `border`
    readonly property bool headerGrid: ts.headerGrid === true
    // `edgeColumns`: [px, ...], right to left, the pitch (rule to rule) of the right-most cells of
    // the title bar, the search row, the tool row and the player bar, so their rules run down the
    // window as columns: close, the filter key, compact and mini on the first; maximise and grid on
    // the second; minimise and list on the third. Under headerGrid only.
    // (an object of "0", "1", "2" as the editor's rows write it reads the same)
    readonly property var edgeColumns: {
        const v = ts.edgeColumns
        const a = Array.isArray(v) ? v : v !== null && typeof v === "object" ? [v[0], v[1], v[2]] : []
        const out = []
        for (const w of a) { if (typeof w !== "number" || w <= 0) break; out.push(w) }
        return out
    }
    // `textAxis`: px from the frame's inside edge to every row's first ink (the title bar's heading,
    // the search icon or words, the first tab's word, a page's big title, the tool row's first key):
    // one flush-left line down the window; 0 when unset
    readonly property real textAxis: typeof ts.textAxis === "number" && ts.textAxis > 0 ? Math.round(ts.textAxis * uiScale) : 0
    // off the grid, textAxis again from the frame's inside right edge to every head row's last ink
    // (the filters key, the layout keys)
    readonly property real textAxisEnd: headerGrid ? 0 : textAxis
    // the i-th column's pitch from the right, 0 when it has none
    function edgeColumn(i) { return headerGrid && i >= 0 && i < edgeColumns.length ? ctl(edgeColumns[i]) : 0 }
    readonly property real gridRule: !headerGrid ? 0 : pageHeaderRule > 0 ? pageHeaderRule : Math.max(1, windowBorderWidth)
    // a chip strip's spacing: segments touch; under headerGrid cells share one rule unless a separator parts them
    function chipStrip(own) { return chips === "segment" ? 0 : headerGrid && chipSeparator === "none" ? -gridRule : chipGap(own) }
    // a chip's height: its own, or under headerGrid a cell of a ruled row, rule to rule
    function chipCell(own) { return headerGrid ? ctl(26) + 2 * gridRule : own }
    // The sizes a button is made of, in pixels at ×1 control scale: a push
    // button's height, a framed icon button's square, and a glyph's size —
    // each then scaled by the control size like everything clickable
    readonly property real buttonHeight: ts.buttonHeight !== undefined ? Number(ts.buttonHeight) : 22
    readonly property real iconButtonSize: ts.iconButtonSize !== undefined ? Number(ts.iconButtonSize) : 26
    readonly property real glyphSize: ts.glyphSize !== undefined ? Number(ts.glyphSize) : 14
    // A slider and a toggle are made of sizes too, in the same pixels at ×1
    // control scale: the rail, the knob on it, the toggle's track.
    readonly property real sliderTrackHeight: ts.sliderTrackHeight !== undefined ? Number(ts.sliderTrackHeight) : 4
    readonly property real sliderKnobSize: ts.sliderKnobSize !== undefined ? Number(ts.sliderKnobSize) : 12
    readonly property string sliderKnobShape: ts.sliderKnobShape || "round"
    // A thumb need not be round: a capsule — a seek thumb wider than it is
    // tall, a volume thumb standing upright — is a shape a circle cannot take
    // at any size. Width divided by height; 1 is square.
    readonly property real sliderKnobAspect: ts.sliderKnobAspect > 0 ? Number(ts.sliderKnobAspect) : 1
    // The volume rail is its own control, sized apart from the sliders in
    // Settings, so a volume thumb cut to a sprite's proportions changes no
    // other slider. 0 (or "") here follows the slider.
    readonly property real volumeTrackHeight: ts.volumeTrackHeight > 0 ? Number(ts.volumeTrackHeight) : sliderTrackHeight
    readonly property real volumeKnobSize: ts.volumeKnobSize > 0 ? Number(ts.volumeKnobSize) : sliderKnobSize
    readonly property real volumeKnobAspect: ts.volumeKnobAspect > 0 ? Number(ts.volumeKnobAspect) : sliderKnobAspect
    readonly property string volumeKnobShape: ts.volumeKnobShape || sliderKnobShape
    readonly property string volumeTrackShape: ts.volumeTrackShape || sliderTrackShape
    readonly property real volumeKnobInset: ts.volumeKnobInset >= 0 && ts.volumeKnobInset !== undefined
                                            ? Number(ts.volumeKnobInset) : sliderKnobInset
    readonly property string sliderTrackShape: ts.sliderTrackShape || "round"
    readonly property string scrubberShape: ts.scrubberShape || "round"
    // Where the knob sits at 0% AND 100%: its centre, in pixels from the
    // rail's end, inward. Unset it is half the knob, so the knob just fits
    // inside the rail; 0 puts its centre on the end, and a
    // negative number hangs it past.
    readonly property real sliderKnobInset: ts.sliderKnobInset !== undefined && Number(ts.sliderKnobInset) >= 0 ? Number(ts.sliderKnobInset) : sliderKnobSize / 2
    // The seek bar's knob is its own: a size (0 is none, the default), a
    // shape, a rest, and the `scrubberKnob` colour — a
    // slider and a seek bar are different graphics
    readonly property real scrubberKnobSize: ts.scrubberKnobSize !== undefined ? Number(ts.scrubberKnobSize) : 0
    readonly property string scrubberKnobShape: ts.scrubberKnobShape || "round"
    readonly property real scrubberKnobAspect: ts.scrubberKnobAspect > 0 ? Number(ts.scrubberKnobAspect) : 1
    // whether the seek bar thickens under the pointer
    readonly property bool scrubberGrow: ts.scrubberHover === undefined || ts.scrubberHover === "grow"
    readonly property real scrubberKnobInset: ts.scrubberKnobInset !== undefined && Number(ts.scrubberKnobInset) >= 0 ? Number(ts.scrubberKnobInset) : scrubberKnobSize / 2
    // What a scrollbar is: the thin pill that fades when idle, or a slider —
    // the slider's rail the whole way, its knob as the thumb, always shown — or a
    // block: a square `scrollbarThumb` on a `scrollbarTrack` column, always shown
    readonly property string scrollbars: ts.scrollbars || "bar"
    // The ridges on the thumb, as the scrollbars of that era carried: three
    // lines across its middle, in the control ink, drawn only where there is
    // room for them. `none` is the default.
    readonly property string scrollbarGrip: ts.scrollbarGrip || "none"
    // how thick the whole thing is; 0 takes the slider's sizes
    readonly property real scrollbarWidth: ts.scrollbarWidth > 0 ? Number(ts.scrollbarWidth) : 0
    // a loading placeholder: a sheen sweeping across, the whole thing
    // breathing, or still
    readonly property string skeletonStyle: ts.skeletonStyle || "shimmer"
    // Whether the skeleton role needs a surface — what Surface.blending
    // would say of it — answered once here. Asked by a closure in each of
    // the several hundred skeletons live at once, with a GridView building
    // and dropping dozens mid-drag, it would be most of a resize's polish time.
    readonly property bool skeletonStyled: {
        const r = role("skeleton")
        return r.blend.length > 0 || r.source === "adaptive" || layered(r)
    }
    // Room beside a scroller's bar: the scrollbar inset's left gap, plus for a
    // slider (always-present rail) the rail and its right inset. The thin bar overlays
    // the content.
    // a block's column is its own thickness
    // the band's rules: the same colour as the rules between its cells, whatever colour its words take
    readonly property color titleOutline: headerGrid ? roleColour("titleButtonBorder") : windowBorderColor
    // the close key's cell in a ruled title bar, its rule included: the edge column, else a glyph key's
    // own (the bar's height and a little, or its button); 0 for a word, which sizes itself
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
    // 0: the track is toggleHeight, the knob toggleHeight less 4
    readonly property real toggleTrackHeight: ts.toggleTrackHeight > 0 ? Math.min(40, Number(ts.toggleTrackHeight)) : 0
    readonly property real toggleKnobSize: ts.toggleKnobSize > 0 ? Math.min(40, Number(ts.toggleKnobSize)) : 0
    // a menu entry's height, 20 … 48; 0: each menu's own
    readonly property real menuRowHeight: ts.menuRowHeight > 0 ? Math.max(20, Math.min(48, Number(ts.menuRowHeight))) : 0
    function menuRow(own) { return sp(menuRowHeight > 0 ? menuRowHeight : own) }
    // the playing row's title weight; -1: the row's own
    readonly property int selectedWeight: ts.selectedWeight === "regular" ? weightBase
                                        : ts.selectedWeight === "medium" ? weightMedium
                                        : ts.selectedWeight === "bold" ? weightBold : -1
    function rowWeight(sel, own, key) { return sel && selectedWeight > 0 ? selectedWeight : key ? fw(own, key) : own }
    // the underline tab's line: height 1 … 6, inset 0 … 24 a side, corners 0 … 3
    readonly property real tabLineHeight: ts.tabLineHeight > 0 ? Math.max(1, Math.min(6, Number(ts.tabLineHeight))) : 2
    readonly property real tabLineInset: ts.tabLineInset > 0 ? Math.min(24, Number(ts.tabLineInset)) : 0
    readonly property real tabLineRadius: ts.tabLineRadius > 0 ? Math.min(3, Number(ts.tabLineRadius)) : 0
    readonly property string toggleKnobShape: ts.toggleKnobShape || "round"
    readonly property string toggleStyle: ts.toggleStyle || "switch"
    readonly property real checkboxRadius: ts.checkboxRadius !== undefined ? Number(ts.checkboxRadius) : 2
    readonly property real checkboxBorder: ts.checkboxBorder !== undefined ? Number(ts.checkboxBorder) : 1
    readonly property real checkWeight: ts.checkWeight !== undefined ? Number(ts.checkWeight) : 2.5
    // the keyboard focus ring: drawn only while the palette sets `focusRing`
    readonly property bool focusRingOn: p.focusRing !== undefined && p.focusRing !== null
    readonly property real focusRingWidth: clampKey(ts.focusRingWidth, 1, 4, 2)
    readonly property real focusRingOffset: clampKey(ts.focusRingOffset, -4, 6, 1)
    function clampKey(v, lo, hi, unset) {
        const n = Number(v)
        return v === undefined || v === null || !isFinite(n) ? unset : Math.max(lo, Math.min(hi, n))
    }
    // A knob's shape is its own key, not the corner style's business: a theme
    // that squares every corner can still want a round knob to grab, and
    // `squared` folding it back would leave the key with nothing to do.
    function knobRadius(shape, size) { return shape === "square" ? radii.small : size / 2 }
    // a rail squared is square: at 4px there is no small radius to speak of
    function trackRadius(shape, size) { return shape === "square" ? 0 : size / 2 }
    readonly property real btnH: ctl(buttonHeight)
    readonly property real iconBtn: ctl(iconButtonSize)
    // the title bar's buttons, square; 0 is the icon button size
    readonly property real titleBtn: Number(ts.titleButtonSize) > 0 ? ctl(Number(ts.titleButtonSize)) : iconBtn
    // ...and how tall the face is: the size when a theme names one, or no
    // taller than the bar leaves
    // A title bar's height: its insets round 24, or round the buttons when a
    // theme sizes them, so a title bar can be as short as its buttons are
    readonly property real titleBarH: Math.max((Number(ts.titleButtonSize) > 0 ? titleBtn : 24)
                                               + inset("title", "top") + inset("title", "bottom"),
                                               lineH(Math.max(12, titleFontSize)) + 2)
    // a window's own title bar (Settings, the EQ, every MeloWindow): the band, then under headerGrid
    // its light rule and the black rule, as the main window's band, light rule and search row's top rule
    readonly property real windowTitleH: titleBarH + (headerGrid ? 2 * gridRule : 0)
    readonly property real titleBtnH: Number(ts.titleButtonSize) > 0 ? titleBtn
                                      : Math.min(iconBtn, ctl(20) + inset("title", "top") + inset("title", "bottom"))
    // the main window's title bar, which takes the maximised title inset
    readonly property real mainTitleBarH: Math.max((Number(ts.titleButtonSize) > 0 ? titleBtn : 24)
                                                   + mainInset("title", "top") + mainInset("title", "bottom"),
                                                   lineH(Math.max(12, titleFontSize)) + 2)
    readonly property real mainTitleBtnH: Number(ts.titleButtonSize) > 0 ? titleBtn
                                          : Math.min(iconBtn, ctl(20) + mainInset("title", "top") + mainInset("title", "bottom"))
    function glyph(base) { return ctl(base * glyphSize / 14) }
    readonly property string viewTabs: ts.viewTabs || "filled"
    // Content inset from a surface's edge, per structure and side, in interface
    // pixels. A theme gives one number or {left, top, right, bottom}. uiScale moves
    // them; the spacing preference does not.
    readonly property var insetSides: ["left", "top", "right", "bottom"]
    readonly property var insetDefaults: ({
        page:    [10, 10, 10, 10],   // the views' content from the page edge
        // A view's heading block — its title, source line and tool row —
        // measured from the page's own edge, never added to `page`: one
        // visible edge takes one inset, or setting both moved the block
        // twice. Top and bottom give one air around and between its rows: pageHeaderAir.
        pageHeader: [10, 10, 10, 10],
        header:  [10, 5, 10, 5],     // the search row's field and toggle
        tabs:    [8, 0, 8, 5],       // the tab bar's first tab from its left; below, the air above it (header bottom + tabs top)
        pageTabs: [8, 0, 8, 5],      // the settings window's tab strip; unset, it takes `tabs`
        title:   [10, 0, 4, 0],      // a title bar's label and buttons
        player:  [0, 6, 0, 6],       // added to the bar layout's own pad and top
        miniPlayer: [0, 6, 0, 6],    // the mini player's bar; unset, it takes `player`
        panel:   [12, 6, 12, 6],     // the queue panel's rows and header
        row:     [6, 6, 16, 6],      // a list row's thumbnail and text; the
                                     // right holds a right-aligned duration
        input:   [8, 0, 8, 0],       // a text input's text from its box
        menu:    [5, 5, 5, 5],       // a menu's rows from its edge
        dialog:  [16, 16, 16, 16],   // a dialog's body
        toast:   [10, 5, 10, 5],     // a toast's words
        tooltip: [8, 5, 8, 5],       // a tooltip's words
        settings: [16, 12, 16, 12],  // a settings row's label and control from the row's edge
        settingsHover: [0, 0, 0, 0], // the row's hover fill from the row's edge
        settingsSection: [16, 10, 16, 10], // a Settings section heading's line from its band's edge; set, the band is that line's height
        tool:    [10, 10, 10, 10],   // a tool window's body: the picker, the gallery, the shelf, the equaliser
        scrollbar: [2, 2, 2, 2],     // left: the content from the bar; right: the bar from the page or panel edge, 0 flush, negative past it; top, bottom: from the scroller's
        // A card's, in units of a 160-WIDE TILE — a card is laid out in those
        // and drawn at its width, so these scale with it, not with uiScale
        cardArt: [0, 0, 0, 0],       // the picture from the card's edge
        cardText: [8, 0, 8, 8]       // the text from the left, the picture, the right, the bottom
    })
    readonly property var insetNames: Object.keys(insetDefaults)
    // a Settings section heading's band: the site's own height, or under insets.settingsSection a 14 px line and that inset
    function sectionH(own) {
        return insetMap.settingsSection !== undefined
            ? sp(14) + inset("settingsSection", "top") + inset("settingsSection", "bottom") : sp(own)
    }
    readonly property string insetKey: JSON.stringify(ts.insets !== null && typeof ts.insets === "object" ? ts.insets : ({}))
    readonly property var insetMap: JSON.parse(insetKey)
    function insetOf(name, side) {   // unscaled, as the theme says it
        const d = insetDefaults[name] || [0, 0, 0, 0], i = Math.max(0, insetSides.indexOf(side))
        const v = insetMap[name]
        if (typeof v === "number") return v
        if (v !== null && typeof v === "object" && v[side] !== undefined) return Number(v[side])
        if (name === "input" && insetMap.field !== undefined) return insetOf_(insetMap.field, side, d[i])   // its first name
        if (name === "pageTabs") return insetOf("tabs", side)
        if (name === "miniPlayer") return insetOf("player", side)
        // the card's first cut was one number each, under its own keys
        if (name === "cardArt" && ts.cardArtInset !== undefined) return Number(ts.cardArtInset)
        if (name === "cardText" && ts.cardTextInset !== undefined && side !== "top") return Number(ts.cardTextInset)
        return d[i]
    }
    // A card's inset in tile units, for MediaTile to scale. Cards scale with the
    // card, not uiScale, so they cannot read insetPx; memoised like it (a per-call
    // walk was 18,550 calls in a four-second drag).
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
    // Resolved once per theme, not per call: inset() has ~190 binding sites and was
    // the busiest function during a resize (~5,000 calls/s). `insetOf` remains for
    // the unscaled values settings rows show.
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
    // The main window's, set by Main: maximised or fullscreen. `insets.maximized`
    // gives these names their maximised values; a name without one keeps its own.
    property bool maximized: false
    readonly property var insetMaxNames: ["title", "header", "tabs", "player", "page", "panel", "scrollbar"]
    // only the main window draws these, so inset() switches them; title,
    // scrollbar and panel are drawn by other windows too, and the main
    // window's uses of them read mainInset()
    readonly property var insetMainOnly: ["header", "tabs", "player", "page"]
    readonly property var insetMaxMap: insetMap.maximized !== null && typeof insetMap.maximized === "object"
                                       ? insetMap.maximized : ({})
    function insetMaxOf(name, side) {   // unscaled; unset is the normal value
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
    // an inset as the main window draws it: the maximised value while maximised
    function mainInset(name, side) {
        const e = maximized ? insetPxMax[name] : undefined
        return e === undefined ? inset(name, side) : e[side]
    }
    // A list row's inset in the compact layout: tighter by `by`, and never
    // past what the theme asked for; a negative inset (rows bleeding over the
    // edge) is kept.
    // rows ruled apart take their list's 2 px gap into their top, so a filled face (playing, hover)
    // meets the rule above; the pitch and the words stay where they were
    readonly property real rowLead: rowEdgeSet && rowEdge !== "none" ? gap(2) : 0
    function rowInset(side, by) {
        const v = inset("row", side)
        return Math.max(Math.min(v, 0), v - by)
    }
    // A list row's padding above and below its words. Compact and ruled, the line sits in the
    // middle of the cell the eye sees, from the row's lead to its bottom rule (3 px in Swiss)
    function rowPad(side, compact) {
        const v = rowInset(side, compact ? 3 : 0)
        if (side === "top") return v + (compact ? 0 : rowLead)
        return v + (compact && rowLead > 0 && (rowEdge === "bottom" || rowEdge === "both") ? rowEdgeWidth : 0)
    }
    function inset(name, side) {
        const e = insetPx[name]
        return e === undefined ? Math.round(insetOf(name, side) * uiScale) : e[side]
    }

    // Glyph definitions: viewBox (24 unless given), `ink` extent, fill or stroke,
    // path data. Here so a theme's `glyphs` setting (same shape, keyed by name) can
    // replace one; missing names draw the built-in.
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
        // repeat-one: repeat's loop drawn filled at its stroke weight, a corner badge with a knocked-out 1
        // (Spotify's small repeat-one)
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
        // broadcast: a source with two pairs of waves off it (song radio)
        radio: { fill: false, ink: 20.5, paths: ["M12 11A1 1 0 1 0 12 13A1 1 0 1 0 12 11Z",
                                      "M8.6 15.4a4.8 4.8 0 0 1 0-6.8",
                                      "M15.4 8.6a4.8 4.8 0 0 1 0 6.8",
                                      "M5.6 18.4a9 9 0 0 1 0-12.8",
                                      "M18.4 5.6a9 9 0 0 1 0 12.8"] },
        chevron: { fill: false, ink: 16.0, paths: ["M9 5L16 12L9 19"] },   // right; rotate for down
        vis:   { fill: false, ink: 22.0, paths: ["M2 12C4 12 4 6 7 6C10 6 10 18 13 18C16 18 16 9 18 9C20 9 20 12 22 12"] },
        lyrics: { fill: false, ink: 18.0, paths: ["M12 3A3 3 0 0 0 9 6V11A3 3 0 0 0 15 11V6A3 3 0 0 0 12 3Z",
                                       "M5 11A7 7 0 0 0 19 11", "M12 18V21"] },
        // the main window with the mini player in its corner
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
        // a person, for the creator's page
        channel: { fill: false, ink: 18.0, paths: ["M12 3A4 4 0 1 0 12 11A4 4 0 1 0 12 3Z",
                                        "M4 21V19A4 4 0 0 1 8 15H16A4 4 0 0 1 20 19V21"] },
        subscribe: { fill: false, ink: 20.0, paths: ["M18 8A6 6 0 0 0 6 8C6 15 3 17 3 17H21C21 17 18 15 18 8",
                                          "M13.73 21A2 2 0 0 1 10.27 21"] },
        // layout glyphs use a 14x14 viewBox
        layoutList:    { fill: true, vb: 14, ink: 14.0, paths: ["M0 1H14V3.5H0Z", "M0 5.75H14V8.25H0Z", "M0 10.5H14V13H0Z"] },
        layoutGrid:    { fill: true, vb: 14, ink: 14.0, paths: ["M0 0H6V6H0Z", "M8 0H14V6H8Z", "M0 8H6V14H0Z", "M8 8H14V14H8Z"] },
        layoutCompact: { fill: true, vb: 14, ink: 14.0, paths: ["M0 0.5H14V2.5H0Z", "M0 4H14V6H0Z", "M0 7.5H14V9.5H0Z", "M0 11H14V13H0Z"] },
        // a window with its left pane: a page's sidebar shown or folded
        sidebar: { fill: false, ink: 18.0, paths: ["M3 5H21V19H3Z", "M9 5V19"] },
        // back to how it was shipped
        revert: { fill: false, ink: 20.0, paths: ["M1 4V10H7", "M3.51 15A9 9 0 1 0 5.64 5.64L1 10"] },
        // a stack's keys: a layer up or down, shown alone; an entry copied, pasted, kept as a swatch
        up:    { fill: false, ink: 16.0, paths: ["M5 15.5L12 8.5L19 15.5"] },
        left:  { fill: false, ink: 16.0, paths: ["M15.5 5L8.5 12L15.5 19"] },
        right: { fill: false, ink: 16.0, paths: ["M8.5 5L15.5 12L8.5 19"] },
        down:  { fill: false, ink: 16.0, paths: ["M5 8.5L12 15.5L19 8.5"] },
        solo:  { fill: false, ink: 18.0, paths: ["M12 20A8 8 0 1 0 12 4A8 8 0 0 0 12 20Z", "M12 12.01V11.99"] },
        copy:  { fill: false, ink: 19.0, paths: ["M10 10H21V21H10Z", "M14 3H3V14"] },
        // paste: a clipboard, a board with its clip, as Material, SF Symbols and Fluent draw it
        paste: { fill: false, ink: 19.0, paths: ["M9 4H5V21H19V4H15", "M9 2.5H15V6.5H9Z"] },
        swatches: { fill: false, ink: 18.0, paths: ["M4 4H20V20H4Z", "M4 12H20"] }
    })
    // a glyph that draws another until a theme gives it its own
    readonly property var glyphParents: ({ checkBox: "check" })
    readonly property var glyphNames: Object.keys(glyphDefaults).concat(Object.keys(glyphParents))
    // Held as a string, as the insets are: `ts` is a new map on every settings
    // write, so reading the object out of it would re-draw every icon in the
    // window whenever anything at all was set.
    readonly property string glyphKey: JSON.stringify(ts.glyphs !== null && typeof ts.glyphs === "object" ? ts.glyphs : ({}))
    readonly property var glyphMap: JSON.parse(glyphKey)
    // `glyphStyle`: line (the built-ins) · heavy (every stroke at the set's weight, square caps,
    // mitred joins, its own redraws) · solid (filled silhouettes); one for every glyph, or one per
    // glyph group ({ "default", "transport", "window", "title", "bar", "layout" }); a theme's own
    // `glyphs` over either
    readonly property var glyphGroups: ({ transport: ["prev", "play", "pause", "next"],
                                          window: ["minimize", "maximize", "restore", "close"],
                                          title: ["search", "settings", "pin", "filter", "sidebar", "lock"],
                                          bar: ["plus", "radio", "eq", "queue", "mini", "vis", "lyrics", "volume", "volumeMute"],
                                          layout: ["layoutList", "layoutGrid", "layoutCompact"] })
    readonly property string glyphStyleKey: JSON.stringify(ts.glyphStyle !== undefined ? ts.glyphStyle : "line")
    // a glyph name -> its style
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
    // the theme draws this glyph as characters (`glyphs` { "text" })
    function glyphIsText(name) { const g = glyphTable[name]; return g !== undefined && typeof g.text === "string" }
    // `marks`: the small signs drawn as characters: a select's caret, a fold's open and closed sign,
    // a forward and back arrow, a tick, undo, redo, more, a layer shown or hidden, a sort's direction;
    // unset, each its own
    readonly property var markDefaults: ({ caret: "\u25be", open: "\u25be", closed: "\u25b8", forward: "\u203a", back: "\u2039", check: "\u2713",
                                         undo: "\u21b6", redo: "\u21b7", more: "\u22ef", shown: "\u25c9", hidden: "\u25ce",
                                         ascending: "\u2191", descending: "\u2193" })
    function mark(name) { const m = ts.marks; return m && typeof m[name] === "string" ? m[name] : markDefaults[name] }
    // a ruled cell's glyph in a set's line (heavy, solid): its ink (3/4 of its size) 60% of the cell's
    // height, as the player bar's; a line glyph at the site's own size
    function cellGlyph(name, cellH, base) {
        const st = glyphStyleOf[name]
        return st !== undefined && st !== "line" ? Math.round(cellH * 0.6 / 0.75) : glyph(base)
    }
    // a menu's check in a set's line: the label's cap height, in the row's ink
    readonly property bool checkInRowInk: glyphStyleOf.check !== undefined && glyphStyleOf.check !== "line"
    function checkGlyph(px, weight) { return checkInRowInk ? Math.round(capFace(fontFamily, weight).cap * px / 0.75) : glyph(10) }
    // the picture's corners — auto is the card's at the edge and small inside it
    readonly property string cardArtCorners: ts.cardArtCorners || "auto"
    readonly property string chips: ts.chips || "pill"
    readonly property string pageTabs: ts.pageTabs || "underline"
    readonly property string toggles: ts.toggles || "segment"
    // THE PLAYER: which layout each place gets (rows, centre, strip), on which
    // backing (the player surface, none, or a floating card), how the two
    // swap, and where centre puts its scrub bar
    readonly property string barMain: ts.barMain || "rows"
    readonly property string barNp: ts.barNp || "centre"
    readonly property string barMini: ts.barMini || "rows"
    readonly property string backMain: ts.backMain || "surface"
    // the floating card: its margin from the bar's edges, and how far it sits
    // below (+) or above (-) the middle — px, before the spacing scale
    readonly property real floatInset: ts.floatInset !== undefined ? Number(ts.floatInset) : 10
    readonly property real floatOffset: ts.floatOffset !== undefined ? Number(ts.floatOffset) : 0
    readonly property string backNp: ts.backNp || "none"
    readonly property string backMini: ts.backMini || "surface"
    readonly property string barTransition: ts.barTransition || "rise"
    // how the bar's height changes: ease, spring (an overshoot), snap (a cut)
    readonly property string barResize: ts.barResize || "ease"
    // Side geometry at progress t (0 away, 1 at rest): x, y px and scale.
    // `toCentre` sets direction so arrivals come from the same side whichever layout;
    // tying the sign to the layout reversed one on the way back. Pure, for tests.
    function swapGeometry(swap, arriving, toCentre, t) {
        const away = 1 - t
        const dir = (toCentre ? 1 : -1) * (arriving ? 1 : -1)
        switch (swap) {
        case "rise":  return { x: 0, y: dir * 24 * away, s: 1 }
        case "drop":  return { x: 0, y: -dir * 24 * away, s: 1 }
        case "slide": return { x: dir * 24 * away, y: 0, s: 1 }
        case "zoom":  return { x: 0, y: 0, s: 1 + (arriving ? 0.04 : -0.04) * away }
        default:      return { x: 0, y: 0, s: 1 }   // fade, blur, none
        }
    }
    // the two sides' opacity: every swap overlaps — the leaving side fades as
    // the arriving one comes, each with its travel. Taking turns left the
    // bar empty in the middle, which read as a flash.
    function swapOverlaps(swap) { return true }
    // THE BUTTONS a bar can hold, melo's own; a plugin's is "plugin:<pluginId>.<id>"
    readonly property var buttonIds: ["library", "radio", "eq", "queue", "vis", "shuffle", "repeat", "lyrics", "mini", "download", "link", "like", "dislike", "channel", "subscribe", "volume"]
    // instrumentation: how many bar cells have been built since start
    property int cellBuilds: 0
    // Motion (`motion`): fast for state under the pointer, move for position/size changes,
    // swap for one thing replacing another (bar height, layout swap, backing fade), toggle
    // a switch's knob, face a control face's colour on a state change (0: at once).
    // Resolved to a string so only a motion change notifies
    readonly property string motionKey: JSON.stringify(motionOf(ts.motion))
    readonly property var motion: JSON.parse(motionKey)
    function motionOf(set) {
        const own = set && typeof set === "object" && !Array.isArray(set) ? set : ({})
        const ms = (v, d) => typeof v === "number" && isFinite(v) ? Math.round(Math.min(1000, Math.max(0, v))) : d
        // a Qt easing name (`outCubic`) or [x1, y1, x2, y2], x in 0 … 1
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
    // a site binds both: easing.type and easing.bezierCurve ([] unless a bezier)
    readonly property int motionEase: motion.curve.type
    readonly property var motionBezier: motion.curve.bezier
    readonly property int motionFaceEase: motion.faceCurve.type
    readonly property var motionFaceBezier: motion.faceCurve.bezier
    // True from a palette or settings apply to the next event-loop turn: a face
    // fade runs on a state change, never on a pick (ThemeBackend.applying)
    property bool picking: false
    readonly property Connections applyWatch: Connections {
        target: typeof ThemeBackend !== "undefined" ? ThemeBackend : null
        function onApplying() {
            if (Theme.picking) return
            Theme.picking = true
            Qt.callLater(() => { Theme.picking = false })
        }
    }
    // the bar's swap, its ground and its height take this; unset, the swap token
    readonly property int barSwapMs: {
        const v = Number(ts.barSwapMs)
        return isFinite(v) && v >= 0 ? v : motionSwap
    }
    // ARRANGING: the main window's bar is being arranged by hand, for a
    // slot; the bar draws that slot's layout and takes the handles
    property bool arranging: false
    property string arrangeSlot: "barMain"
    // Edit appearance: the inspector is docked and the window is pickable;
    // inspectElement is the element id from elements.js, "theme" for none
    property bool editingAppearance: false
    property string inspectElement: "theme"
    // bumped when a layout is saved or rewritten, so a binding on a
    // document re-reads it: the store's lookup is a method, not a property
    property int layoutGen: 0
    // A SLOT'S DOCUMENT by key "slot:id": the slot's unsaved override if it
    // has one, else the layout the id names; mini as layoutDoc
    function slotDoc(key, mini) {
        const dep = layoutGen
        const i = String(key).indexOf(":")
        const slot = i >= 0 ? String(key).slice(0, i) : "", id = i >= 0 ? String(key).slice(i + 1) : String(key)
        // Keyed on slot, not instance: the mini bar renders the main slot's document
        // during the toggle handover, so instance-keyed stripping of mini-only cells or
        // the centre rewrite would apply to the wrong document for a frame.
        const keep = slot.length ? slot === "barMini" : mini === true
        if (slot.length && ThemeBackend.hasLayoutOverride(slot)) {
            const o = JSON.parse(JSON.stringify(ThemeBackend.layoutOverride(slot)))
            return stripMini(centred(o, keep), keep)
        }
        return stripMini(layoutDoc(id, keep), keep)
    }
    // `"mini": true` keeps a cell out of every document but the mini slot's, so
    // the visualizer differs by document and morphs in like any other cell. Nothing
    // here knows what a visualizer is.
    function stripMini(d, keep) {
        if (keep) return d
        // items at any depth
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
    // a document's narrow variants kept, dropped or forced per its centreScrub;
    // in the mini player auto means under
    function centred(d, mini) {
        const cs = d.centreScrub
        if (cs !== "auto" && cs !== "under" && cs !== "edge") return d
        const mode = mini && cs === "auto" ? "under" : cs
        if (mode === "under") delete d.variants
        else if (mode === "edge") for (const v of d.variants || []) v.maxWidth = 1e9
        return d
    }
    // A layout's document, ready to draw
    function layoutDoc(id, mini) {
        const dep = layoutGen
        return centred(JSON.parse(JSON.stringify(ThemeBackend.layoutDoc(id))), mini)
    }
    readonly property real miniHoverOpacity: ts.miniHoverOpacity !== undefined ? ts.miniHoverOpacity : 0.3
    // The plain readers' style. Twenty-odd labels bind style/styleColor to
    // these; they follow the `text` ink's effect as Qt's nearest 1px style.
    // Anything that names an ink through ScrollText gets the real effect.
    readonly property int textStyle: effectStyle(inkRole("text").effect)
    readonly property color textStyleColor: {
        const e = inkRole("text").effect
        const q = inkEffectColour("text")
        return Qt.rgba(q.r, q.g, q.b, e.kind === "off" ? 0 : e.opacity)
    }
    // What contrasts with the text — dark under light text, light under dark.
    // For anything drawing text over a picture it did not choose, where the
    // background is unknown at design time and a fixed black scrim is only
    // right for half the palettes.
    readonly property color textContrast: {
        const t = Qt.color(text)
        return (0.299 * t.r + 0.587 * t.g + 0.114 * t.b) > 0.5 ? "#000000" : "#ffffff"
    }
    // Over artwork: the over-artwork ink's effect, as Qt's 1px style for the
    // plain readers (NpWords); on by default, see inkEffectFallback.
    readonly property int overArtStyle: effectStyle(inkRole("textOverArt").effect)
    readonly property color overArtStyleColor: {
        const e = inkRole("textOverArt").effect
        const q = inkEffectColour("textOverArt")
        return Qt.rgba(q.r, q.g, q.b, e.kind === "off" ? 0 : e.opacity)
    }

    readonly property string glassBlur: ts.glassBlur || "off"
    // Blur behind a melo window: glassBlur's condition on melo being focused and
    // the pointer being over that window. The window's own alpha, not the master:
    // a theme can be see-through through a role's opacity alone.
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
    // blur behind the context and drop menus (their own windows)
    readonly property bool menuBlur: ts.menuBlur === true
    // KWin background-contrast knobs (backdrop modulation under the blur).
    // Contrast and saturation only: intensity and frost are not read by any
    // current KWin.
    readonly property real glassContrast: ts.glassContrast !== undefined ? ts.glassContrast : 1
    readonly property real glassSaturation: ts.glassSaturation !== undefined ? ts.glassSaturation : 1
    // Contrast is not blur: they are two compositor effects, and this holds
    // with the blur setting off, which is the default. Translucency is still required, because the
    // effect acts on what is BEHIND the window and an opaque window hides it.
    readonly property bool wantContrast:
        translucent("window") && (glassContrast !== 1 || glassSaturation !== 1)
    readonly property int glassHoverDelay: ts.glassHoverDelay !== undefined ? ts.glassHoverDelay : 0
    readonly property int hoverFadeMs: ts.hoverFadeMs !== undefined ? ts.hoverFadeMs : 180
    // animated/static theme background (BackgroundLayer renders it).
    // {type, gradient, src, opacity, blur, options{...}}
    readonly property string backgroundKey: JSON.stringify(ts.background || ({ type: "none" }))
    readonly property var background: JSON.parse(backgroundKey)
    // where the background draws (Bg.DEPTHS)
    readonly property string bgDepth: Bg.depthOf(background)
    // a background slider's value while it is dragged, over `background`;
    // the setting is written once, on release
    property var bgLive: null
    // The colours a background set to Theme takes: the accent family as drawn
    // (tints and All colours included), up to four, topped up with the
    // accent turned 40 degrees each way.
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

    // window chrome
    // Windows draws the window corners (setSystemFrame): 11 rounds them at its own
    // radius or not at all, 10 never; every melo window follows, the mini player included
    readonly property int systemCornerRadius:
        Qt.platform.os === "windows" && typeof WindowCtl !== "undefined" && WindowCtl && WindowCtl.systemFrame === true
            ? WindowCtl.systemCornerRadius : -1
    readonly property int themeWindowRadius: ts.windowRadius !== undefined ? ts.windowRadius : 4
    readonly property int themeWindowRadiusBottom: ts.windowRadiusBottom !== undefined && Number(ts.windowRadiusBottom) >= 0
                                                   ? Number(ts.windowRadiusBottom) : themeWindowRadius
    readonly property int windowRadius: systemCornerRadius < 0 ? themeWindowRadius
        : themeWindowRadius > 0 || themeWindowRadiusBottom > 0 ? systemCornerRadius : 0
    // which corners of the page surface take the window's radius: none, bottom, all
    readonly property string pageCorners: ts.pageCorners || "none"
    // the window border around the whole window, or around the window above a
    // detached bar and the bar apart: window, parts
    readonly property string windowBorderFit: ts.windowBorderFit || "window"
    // which header rows share one surface: separate, all, titleSearch, searchTabs
    readonly property string headerGroup: ts.headerGroup || "separate"
    // Window border (WindowBorder): windowBorder-role band round the window or each
    // part; width all round or per side; outer and inner lines; whether the title bar
    // runs over it; whether maximised keeps it. All widths are 0 while off.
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
    // The window's shape (WindowShapeItem): a theme's own — corners, an SVG
    // path or an image, see WindowShapeItem.h — or, without one, the rounded
    // corners a window actually draws. null is a plain rectangle, which needs
    // no mask at all.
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
    // A path or an image is the player's shape alone. a cut worth having takes
    // a bite out of the window, and the player has a layout that can move out
    // of its way; a settings row cannot, so the row is the bite. Corners take
    // no row with them, so a theme's corners are every window's.
    function panelShapeFor(top, bottom) {
        if (windowShape && "corners" in windowShape) return windowShape
        return roundedShape(top, bottom)
    }
    // The frame's bands, outermost first: the theme's own list — each
    // { width, colour } or { width, role } — or the three the outer line, the
    // band and the inner line describe. The widths are one set for the whole
    // window; a side with less depth than their total shows the inner ones.
    readonly property var frameBands: {
        // A list from the settings is not a JS array — it arrives as Qt's own
        // list and Array.isArray says no — so it is read by length
        // as drawn: a band's own colour under the All colours shift, as the palette's are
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
    // how deep the frame is, over all its bands
    readonly property real frameDepth: {
        let at = 0
        for (const b of frameBands) at += Math.max(0, Number(b.width) || 0)
        return at
    }
    // the top of a frame with no title in it is drawn at least frameDepth deep, whatever borderTop says
    function frameTopUntitled(frT) { return frT > 0 || frameDepth > 0 ? Math.max(frT, Math.ceil(frameDepth)) : frT }
    // How soft the frame's own edges are, in px: the outer one at the window's
    // rim, the inner one where it gives way to what it frames. The edges
    // between the bands stay hard.
    readonly property real borderSoftOuter: Math.max(0, Number(ts.borderSoftOuter || 0))
    readonly property real borderSoftInner: Math.max(0, Number(ts.borderSoftInner || 0))
    readonly property real borderSoftBands: Math.max(0, Number(ts.borderSoftBands || 0))
    readonly property string borderSoftCurve: ["linear", "smooth", "glow"].indexOf(String(ts.borderSoftCurve || "")) >= 0
                                              ? String(ts.borderSoftCurve) : "smooth"
    // how much of the band runs up beside a title bar in the border
    readonly property real borderTitleRim: borderTitle ? Math.max(0, Number(ts.borderTitleRim || 0)) : 0
    // ...and whether the rest of the band fades in beside the title's foot
    readonly property bool borderTitleFade: borderTitle && ts.borderTitleFade === true
    readonly property int windowRadiusBottom: systemCornerRadius < 0 ? themeWindowRadiusBottom : windowRadius
    readonly property bool windowBorder: ts.windowBorder === true
    // the window border is the palette role windowBorder; it follows
    // borderStrong unless a theme gives it its own
    readonly property color windowBorderColor: roleColour("windowBorder")
    readonly property int windowBorderWidth: ts.windowBorderWidth !== undefined ? ts.windowBorderWidth : 1
}
