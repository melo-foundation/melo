// The window background's controls. Every type answers to the same four
// (Colours, Motion, Amount, Opacity); each maps onto the option that type has
// always read, so a theme written before them keeps its look.
.pragma library

var TYPES = [
    { value: "none", label: "None" }, { value: "gradient", label: "Gradient" },
    { value: "image", label: "Image" }, { value: "orbs", label: "Orbs" },
    { value: "aurora", label: "Aurora" }, { value: "waves", label: "Waves" },
    { value: "mesh", label: "Mesh" }, { value: "bokeh", label: "Bokeh" },
    { value: "particles", label: "Particles" }, { value: "starfield", label: "Starfield" },
    { value: "vis-bars", label: "Bars" }, { value: "vis-radial", label: "Radial" },
    { value: "vis-oscilloscope", label: "Oscilloscope" } ]

// where the background draws, bottom to top; absent is On the panels
var DEPTHS = [
    { value: "underAll", label: "Under everything" }, { value: "onPanels", label: "On the panels" },
    { value: "overPage", label: "Over the page" }, { value: "overPanels", label: "Over the panels" },
    { value: "overBar", label: "Over the bar" }, { value: "overFrame", label: "Over the frame" },
    { value: "top", label: "Top" } ]
function depthOf(cfg) {
    var d = cfg && cfg.depth
    for (var i = 0; i < DEPTHS.length; ++i) if (DEPTHS[i].value === d) return d
    return "onPanels"
}
// the main window's plane for a depth: On the panels draws in the ground's
function mainPlane(depth) { return depth === "onPanels" ? "underAll" : depth }
// the mini window's four planes
function miniPlane(depth) {
    return depth === "overBar" || depth === "overFrame" || depth === "top" ? depth : "underBar"
}

function labelOf(type) {
    for (var i = 0; i < TYPES.length; ++i) if (TYPES[i].value === type) return TYPES[i].label
    return String(type)
}

// Motion: the option that sets how fast it moves; 0 is Still
var MOTION = {
    orbs:      { k: "speed", def: 1, to: 3 },
    aurora:    { k: "speed", def: 1, to: 3 },
    mesh:      { k: "speed", def: 1, to: 3 },
    bokeh:     { k: "speed", def: 1, to: 3 },
    waves:     { k: "speed", def: 1, to: 3 },
    particles: { k: "speed", def: 1, to: 3 },
    starfield: { k: "drift", def: 0.1, to: 1 }
}
// Amount: how many of it; an image's is its blur, which is a top-level key
var AMOUNT = {
    orbs:      { k: "count", def: 8, from: 1, to: 20, step: 1 },
    aurora:    { k: "bands", def: 4, from: 1, to: 8, step: 1 },
    bokeh:     { k: "count", def: 15, from: 3, to: 40, step: 1 },
    particles: { k: "count", def: 80, from: 10, to: 200, step: 5 },
    starfield: { k: "count", def: 200, from: 20, to: 400, step: 10 },
    waves:     { k: "layers", def: 4, from: 1, to: 8, step: 1 },
    image:     { k: "blur", top: true, def: 0, from: 0, to: 100, step: 1 }
}
// the colours each type drew before it had a Colours control
var LEGACY = {
    orbs: "#cc3333,#4a9eff,#4daa5c,#e06088", mesh: "#cc3333,#4a9eff,#4daa5c,#e06088",
    aurora: "#00ff88,#4a9eff,#cc3333,#e06088", bokeh: "#cc3333,#4a9eff,#e06088,#ffffff",
    waves: "#cc3333,#4a9eff,#4daa5c"
}
var STILL = ["none", "image", "gradient", "vis-bars", "vis-radial", "vis-oscilloscope"]

function typeOf(cfg) { return String((cfg && cfg.type) || "none") }

// which of the simple rows a type shows
function shows(cfg, control) {
    var t = typeOf(cfg)
    if (t === "none") return false
    switch (control) {
    case "colours": return t !== "image"
    case "motion": return MOTION[t] !== undefined
    case "amount": return AMOUNT[t] !== undefined
    case "opacity": return true
    case "image": return t === "image"
    case "direction": return t === "gradient"
    }
    return false
}

function opacityOf(cfg) { return cfg && cfg.opacity !== undefined ? Number(cfg.opacity) : 1 }

function motionSpec(cfg) { return MOTION[typeOf(cfg)] || null }
function amountSpec(cfg) { return AMOUNT[typeOf(cfg)] || null }

function optOf(cfg, k, def) {
    var o = (cfg && cfg.options) || {}
    var v = Number(o[k])
    return o[k] === undefined || isNaN(v) ? def : v
}
function get(cfg, control) {
    if (control === "opacity") return opacityOf(cfg)
    var s = control === "motion" ? motionSpec(cfg) : amountSpec(cfg)
    if (!s) return 0
    if (s.top) { var v = Number(cfg[s.k]); return cfg[s.k] === undefined || isNaN(v) ? s.def : v }
    return optOf(cfg, s.k, s.def)
}
// the background with one control set: the keys it writes, the rest kept
function patch(cfg, control, value) {
    if (control === "opacity") return { opacity: value }
    var s = control === "motion" ? motionSpec(cfg) : amountSpec(cfg)
    if (!s) return {}
    if (s.top) { var p = {}; p[s.k] = value; return p }
    var o = {}, cur = (cfg && cfg.options) || {}
    for (var k in cur) o[k] = cur[k]
    o[s.k] = value
    return { options: o }
}
function moves(cfg) {
    var s = motionSpec(cfg)
    return s !== null && get(cfg, "motion") > 0
}

// "theme" (the theme's colours) or "custom" (its own list, or what it drew before)
function colourMode(cfg) { return cfg && cfg.colours === "theme" ? "theme" : "custom" }

function split(csv) {
    return String(csv || "").split(",").map(function (s) { return s.trim() })
        .filter(function (s) { return s.length > 0 })
}
// the stops of a CSS linear-gradient, in order
function gradientColours(css) {
    var inner = String(css || "").replace(/^.*linear-gradient\(/i, "").replace(/\)\s*$/, "")
    var out = [], depth = 0, cur = ""
    for (var i = 0; i < inner.length; ++i) {
        var ch = inner[i]
        if (ch === "(") depth++
        else if (ch === ")") depth--
        if (ch === "," && depth === 0) { out.push(cur); cur = "" } else cur += ch
    }
    if (cur.trim()) out.push(cur)
    return out.filter(function (p) { return !/deg|to /i.test(p) })
              .map(function (p) { return p.replace(/\s*-?[\d.]+%\s*/, "").trim() })
              .filter(function (c) { return c.length > 0 })
}
// what a type without a `colours` key draws
function legacyColours(cfg) {
    var t = typeOf(cfg), o = (cfg && cfg.options) || {}
    if (t === "gradient") {
        var g = gradientColours(cfg.gradient)
        return g.length ? g : ["#1a2535", "#0a1018"]
    }
    if (t === "particles" || t === "vis-oscilloscope")
        return [String(o.color || (t === "particles" ? "#ffffff" : "#4a9eff"))]
    if (t === "starfield") return ["#ffffff"]
    if (t === "vis-bars") return ["#d92626", "#d9a926"]
    if (t === "vis-radial") return ["#2e9fe0", "#a62ee0"]
    var l = split(o.colors)
    return l.length ? l : split(LEGACY[t] || "#4a9eff")
}
// the colours it draws: the theme's, its own list, or its old ones
function colours(cfg, themeColours) {
    if (cfg && cfg.colours === "theme") return themeColours || []
    // a list from C++ is a sequence, not an Array
    if (cfg && cfg.colours && typeof cfg.colours === "object" && cfg.colours.length)
        return Array.prototype.slice.call(cfg.colours).map(String)
    return legacyColours(cfg)
}
function horizontal(cfg) {
    if (cfg.direction !== undefined) return cfg.direction === "horizontal"
    var m = String(cfg.gradient || "").match(/(-?[\d.]+)deg/)
    if (!m) return false
    var d = Number(m[1])
    return d > 45 && d < 135
}

// What the renderers read: the old option names, with Colours and any live
// preview folded in. A background with no `colours` key passes unchanged.
function resolve(cfg, themeColours, live) {
    var c = {}, k
    for (k in cfg) c[k] = cfg[k]
    if (live) for (k in live) {
        if (k === "options") {
            var o = {}, a = c.options || {}
            for (var j in a) o[j] = a[j]
            for (j in live.options) o[j] = live.options[j]
            c.options = o
        } else c[k] = live[k]
    }
    if (c.colours === undefined || c.colours === null) return c
    var cols = colours(c, themeColours)
    if (!cols.length) return c
    var opts = {}, cur = c.options || {}
    for (k in cur) opts[k] = cur[k]
    opts.colors = cols.join(",")
    opts.color = cols[0]
    opts.palette = cols
    c.options = opts
    if (c.type === "gradient")
        c.gradient = "linear-gradient(" + (horizontal(c) ? "90deg" : "180deg") + ", " + cols.join(", ") + ")"
    return c
}

// the theme editor's knobs, by type: background keys (top) or options
var EXTRAS = [
    { t: ["*"], k: "opacity", top: true, l: "Opacity", kind: "slider", from: 0, to: 1, step: 0.05, def: 1 },
    { t: ["gradient"], k: "direction", top: true, l: "Direction", kind: "select", def: "vertical", options: [
        { value: "vertical", label: "Vertical" }, { value: "horizontal", label: "Horizontal" } ] },
    { t: ["orbs", "aurora", "mesh", "bokeh", "waves", "particles"], k: "speed", l: "Motion", kind: "slider", from: 0, to: 3, step: 0.1, def: 1 },
    { t: ["starfield"], k: "drift", l: "Drift", kind: "slider", from: 0, to: 1, step: 0.05, def: 0.1 },
    { t: ["orbs"], k: "count", l: "Count", kind: "slider", from: 1, to: 20, step: 1, def: 8 },
    { t: ["aurora"], k: "bands", l: "Bands", kind: "slider", from: 1, to: 8, step: 1, def: 4 },
    { t: ["bokeh"], k: "count", l: "Count", kind: "slider", from: 3, to: 40, step: 1, def: 15 },
    { t: ["particles"], k: "count", l: "Count", kind: "slider", from: 10, to: 200, step: 5, def: 80 },
    { t: ["starfield"], k: "count", l: "Count", kind: "slider", from: 20, to: 400, step: 10, def: 200 },
    { t: ["waves"], k: "layers", l: "Layers", kind: "slider", from: 1, to: 8, step: 1, def: 4 },
    { t: ["image"], k: "blur", top: true, l: "Blur", kind: "slider", from: 0, to: 100, step: 1, def: 0 },
    { t: ["orbs"], k: "minSize", l: "Smallest", kind: "slider", from: 20, to: 200, step: 10, def: 60 },
    { t: ["orbs"], k: "maxSize", l: "Largest", kind: "slider", from: 50, to: 400, step: 10, def: 200 },
    { t: ["aurora"], k: "intensity", l: "Intensity", kind: "slider", from: 0.1, to: 1, step: 0.05, def: 0.6 },
    { t: ["mesh"], k: "blobSize", l: "Blob size", kind: "slider", from: 0.2, to: 1.5, step: 0.05, def: 0.6 },
    { t: ["bokeh"], k: "size", l: "Size", kind: "slider", from: 5, to: 60, step: 1, def: 20 },
    { t: ["bokeh"], k: "sizeRange", l: "Size range", kind: "slider", from: 10, to: 150, step: 5, def: 60 },
    { t: ["waves"], k: "amplitude", l: "Height", kind: "slider", from: 10, to: 150, step: 5, def: 60 },
    { t: ["waves"], k: "position", l: "Level", kind: "slider", from: 0.2, to: 0.95, step: 0.05, def: 0.7 },
    { t: ["particles"], k: "size", l: "Size", kind: "slider", from: 1, to: 6, step: 0.5, def: 2 },
    { t: ["particles"], k: "lines", l: "Connect lines", kind: "toggle", def: true },
    { t: ["particles"], k: "lineDistance", l: "Line distance", kind: "slider", from: 40, to: 300, step: 10, def: 120 },
    { t: ["starfield"], k: "twinkle", l: "Twinkle", kind: "toggle", def: true },
    { t: ["starfield"], k: "colored", l: "Coloured", kind: "toggle", def: false },
    { t: ["starfield"], k: "size", l: "Size", kind: "slider", from: 0.2, to: 3, step: 0.1, def: 0.5 },
    { t: ["starfield"], k: "sizeRange", l: "Size range", kind: "slider", from: 1, to: 6, step: 0.5, def: 2 },
    { t: ["orbs", "bokeh", "particles", "starfield"], k: "scaleMode", l: "Scale mode", kind: "select", def: "classic", options: [
        { value: "classic", label: "Classic" }, { value: "count", label: "Count" },
        { value: "size", label: "Size" }, { value: "off", label: "Off" } ] },
    { t: ["vis-bars", "vis-radial", "vis-oscilloscope"], k: "sensitivity", l: "Sensitivity", kind: "slider", from: 0.2, to: 3, step: 0.1, def: 1 },
    { t: ["vis-bars"], k: "gap", l: "Bar gap", kind: "slider", from: 0, to: 12, step: 1, def: 2 },
    { t: ["vis-bars"], k: "hueStart", l: "Hue start", kind: "slider", from: 0, to: 360, step: 5, def: 0 },
    { t: ["vis-bars"], k: "hueEnd", l: "Hue end", kind: "slider", from: 0, to: 360, step: 5, def: 60 },
    { t: ["vis-radial"], k: "rainbow", l: "Rainbow", kind: "toggle", def: false },
    { t: ["vis-radial"], k: "radius", l: "Radius", kind: "slider", from: 0.1, to: 0.5, step: 0.02, def: 0.25 },
    { t: ["vis-radial"], k: "barLength", l: "Bar length", kind: "slider", from: 0.1, to: 0.6, step: 0.02, def: 0.3 },
    { t: ["vis-radial", "vis-oscilloscope"], k: "lineWidth", l: "Line width", kind: "slider", from: 1, to: 8, step: 0.5, def: 2 },
    { t: ["image"], k: "size", top: true, l: "Fit", kind: "select", def: "cover", options: [
        { value: "cover", label: "Fill" }, { value: "contain", label: "Fit" }, { value: "stretch", label: "Stretch" } ] },
    { t: ["image"], k: "pixels", top: true, l: "Pixels", kind: "select", def: "smooth", options: [
        { value: "smooth", label: "Smooth" }, { value: "sharp", label: "Sharp" } ] },
    { t: ["*"], k: "depth", top: true, l: "Depth", kind: "select", def: "onPanels", options: DEPTHS },
    { t: ["*"], k: "scale", top: true, l: "Zoom", kind: "slider", from: 0.5, to: 3, step: 0.05, def: 1 },
    { t: ["*"], k: "positionX", top: true, l: "Position X", kind: "slider", from: -0.5, to: 0.5, step: 0.01, def: 0 },
    { t: ["*"], k: "positionY", top: true, l: "Position Y", kind: "slider", from: -0.5, to: 0.5, step: 0.01, def: 0 },
    { t: ["*"], k: "showInMini", top: true, l: "Mini player", kind: "toggle", def: true },
    { t: ["*"], k: "preserveInMini", top: true, l: "Mini keeps size", kind: "toggle", def: false, mini: true },
    { t: ["*"], k: "perModePosition", top: true, l: "Mini placement", kind: "toggle", def: false, mini: true },
    { t: ["*"], k: "miniScale", top: true, l: "Mini zoom", kind: "slider", from: 0.5, to: 3, step: 0.05, def: 1, own: true },
    { t: ["*"], k: "miniPositionX", top: true, l: "Mini position X", kind: "slider", from: -0.5, to: 0.5, step: 0.01, def: 0, own: true },
    { t: ["*"], k: "miniPositionY", top: true, l: "Mini position Y", kind: "slider", from: -0.5, to: 0.5, step: 0.01, def: 0, own: true }
]
function extraShown(e, cfg) {
    var t = typeOf(cfg)
    if (t === "none") return false
    if (e.t[0] !== "*" && e.t.indexOf(t) < 0) return false
    if (e.k === "lineDistance" && ((cfg && cfg.options) || {}).lines === false) return false
    if ((e.mini || e.own) && cfg.showInMini === false) return false
    if (e.own && cfg.perModePosition !== true) return false
    return true
}
function extraValue(e, cfg) {
    var v = e.top ? cfg[e.k] : ((cfg && cfg.options) || {})[e.k]
    return v === undefined || v === null ? e.def : v
}
function extraPatch(e, cfg, value) {
    if (e.top) { var p = {}; p[e.k] = value; return p }
    var o = {}, cur = (cfg && cfg.options) || {}
    for (var k in cur) o[k] = cur[k]
    o[e.k] = value
    return { options: o }
}
