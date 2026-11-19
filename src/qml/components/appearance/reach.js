// The editor's words for the kind tree and its reaches, and the writes a
// reach makes. Pure: a backend is handed in, so a test can hand a fake.
.pragma library

// a kind's name on screen, by its node's last segment: [singular, plural]
var KIND_WORDS = {
    "Text": ["Title", "Titles"], "Soft": ["Subtitle", "Subtitles"], "Dim": ["Dim text", "Dim text"],
    "Faint": ["Faint text", "Faint text"], "OverArt": ["Text over art", "Text over art"],
    "OnAccent": ["Text on accent", "Text on accent"], "OnSelected": ["Text on selected", "Text on selected"],
    "OnActive": ["Text on active", "Text on active"], "OnTitle": ["Title bar text", "Title bar text"],
    "Danger": ["Danger", "Danger"], "Highlight": ["Highlight", "Highlights"], "CheckMark": ["Check", "Checks"],
    "Control": ["Control", "Controls"], "TitleGlyph": ["Title bar glyph", "Title bar glyphs"],
    "Close": ["Close", "Closes"], "Border": ["Border", "Borders"], "Strong": ["Strong border", "Strong borders"],
    "Window": ["Window", "Windows"], "Page": ["Page", "Pages"], "Chrome": ["Header", "Headers"],
    "Player": ["Player bar", "Player bars"], "Panel": ["Panel", "Panels"], "Dialog": ["Dialog", "Dialogs"],
    "Menu": ["Menu", "Menus"], "Toast": ["Toast", "Toasts"], "Tooltip": ["Tooltip", "Tooltips"],
    "Card": ["Card", "Cards"], "Scrollbar": ["Scrollbar", "Scrollbars"], "Title": ["Title bar", "Title bars"],
    "Header": ["Panel header", "Panel headers"], "Button": ["Button", "Buttons"], "Input": ["Field", "Fields"],
    "Skeleton": ["Loading bar", "Loading bars"], "Track": ["Track", "Tracks"], "ScrubTrack": ["Scrub track", "Scrub tracks"],
    "ToggleOff": ["Toggle", "Toggles"], "TitleButton": ["Title bar button", "Title bar buttons"],
    "CheckBox": ["Checkbox", "Checkboxes"], "Volume": ["Volume", "Volume"], "Scroll": ["Scrollbar", "Scrollbars"],
    "Fill": ["Fill", "Fills"], "Scrub": ["Scrubber", "Scrubbers"], "Graph": ["Graph", "Graphs"],
    "TabLine": ["Tab line", "Tab lines"], "Slider": ["Slider knob", "Slider knobs"], "Toggle": ["Toggle knob", "Toggle knobs"],
    "Surface": ["Surface", "Surfaces"], "Ink": ["Text", "Text"], "Line": ["Line", "Lines"], "Knob": ["Knob", "Knobs"],
    "Accent": ["Accent", "Accents"], "Control.Button": ["Button", "Buttons"]
}
// a scope's name: [singular, as a reach ("in Cards")]
var SCOPE_WORDS = {
    window: ["Window", "Windows"], mini: ["Mini player", "Mini player"], title: ["Title bar", "Title bar"],
    header: ["Header", "Header"], tabs: ["Tabs", "Tabs"], page: ["Page", "Pages"],
    pageHeader: ["Page header", "Page headers"], card: ["Card", "Cards"], row: ["Row", "Rows"],
    player: ["Player", "Player"], queue: ["Queue", "Queue"], panel: ["Panel", "Panels"],
    dialog: ["Dialog", "Dialogs"], menu: ["Menu", "Menus"], toast: ["Toast", "Toasts"],
    tooltip: ["Tooltip", "Tooltips"], settings: ["Settings", "Settings"], eq: ["Equaliser", "Equaliser"],
    picker: ["Colour picker", "Colour picker"], queueWindow: ["Queue window", "Queue window"],
    visWindow: ["Visualizer window", "Visualizer window"], videoWindow: ["Video window", "Video window"],
    onboarding: ["Setup", "Setup"], notes: ["Update notes", "Update notes"], tags: ["Metadata editor", "Metadata editor"],
    flyout: ["Playlist picker", "Playlist picker"], effect: ["Effect editor", "Effect editor"],
    home: ["Home", "Home"], library: ["Library", "Library"], search: ["Search", "Search"],
    playlist: ["Playlist", "Playlists"], np: ["Now playing", "Now playing"], channel: ["Channel", "Channels"],
    subs: ["Subscriptions", "Subscriptions"]
}

function baseNode(node) { var i = node.indexOf(":"); return i >= 0 ? node.slice(0, i) : node }
function stateOf(node) { var i = node.indexOf(":"); return i >= 0 ? node.slice(i + 1) : "" }
// words for a whole node where its last segment alone says the wrong thing
var NODE_WORDS = {
    "Knob.Scrub": ["Scrub knob", "Scrub knobs"], "Knob.Volume": ["Volume knob", "Volume knobs"],
    "Knob.Scroll": ["Scrollbar thumb", "Scrollbar thumbs"], "Accent.Fill.Volume": ["Volume fill", "Volume fills"],
    "Surface.Control.Track.Volume": ["Volume track", "Volume tracks"], "Accent.Scrub": ["Scrub fill", "Scrub fills"]
}
function kindWords(node) {
    var b = baseNode(node), segs = b.split("."), last = segs[segs.length - 1]
    if (NODE_WORDS[b] !== undefined) return NODE_WORDS[b]
    if (KIND_WORDS[last] !== undefined) return KIND_WORDS[last]
    return [last, last + "s"]
}
// one element alone: a scope with a dot ("tab.library", "bar.play"), named by
// `labels` (ThemeEdit.labelsOf: the words on it), else by its last segment
function isElement(s) { return String(s).indexOf(".") > 0 }
function scopeWords(s, labels) {
    if (isElement(s)) {
        var w = labels && labels[s] ? String(labels[s]) : ""
        if (!w.length) { var seg = s.slice(s.lastIndexOf(".") + 1); w = seg.charAt(0).toUpperCase() + seg.slice(1) }
        return [w, w + " only"]
    }
    return SCOPE_WORDS[s] !== undefined ? SCOPE_WORDS[s] : [s, s]
}
// the breadcrumb: the item's containers outermost first, then the kind
// The trail is shown kind first (crumbs reversed, laid out right to left):
// entry i > 0 is the container scopes[i - 1], innermost first
function crumbDepth(index) { return index - 1 }
function crumbs(node, scopes, labels) {
    var out = []
    for (var i = scopes.length - 1; i >= 0; --i) out.push(scopeWords(scopes[i], labels)[0])
    out.push(kindWords(node)[0])
    return out
}
// The reaches of a picked kind: everywhere, in each container outward, and
// everything in each container; an element alone reads "<element> only". The
// window is everywhere already, so it is not offered on its own.
// { label, scope, everything }
function options(node, scopes, labels) {
    var fam = familyOf(node)
    var kinds = kindWords(fam ? fam[0][0] : node)[1], out = [{ label: kinds + " everywhere", scope: "", everything: false }]
    var inner = scopes.filter(function (s) { return s !== "window" })
    for (var i = 0; i < inner.length; ++i)
        out.push({ label: isElement(inner[i]) ? scopeWords(inner[i], labels)[1] : kinds + " in " + scopeWords(inner[i], labels)[1],
                   scope: inner[i], everything: false })
    for (var j = 0; j < inner.length; ++j)
        out.push({ label: "Everything in " + scopeWords(inner[j], labels)[isElement(inner[j]) ? 0 : 1], scope: inner[j], everything: true })
    return out
}
// what a part row writes at a reach: the picked kind, or with Everything
// the class the kind is in (Surface, Ink, Line, Knob, Accent)
// Kinds an edit writes together, each with the states it has: the title
// bar's buttons and its close are one row of buttons to the eye. The first
// names the family.
var FAMILIES = [
    [["Surface.Control.TitleButton", ["", "hover", "active", "press"]], ["Surface.Control.Close", ["", "hover", "press"]]],
    [["Ink.TitleGlyph", ["", "hover", "active"]], ["Ink.Close", ["", "hover"]]]
]
function familyOf(node) {
    var b = baseNode(node)
    for (var i = 0; i < FAMILIES.length; ++i)
        for (var j = 0; j < FAMILIES[i].length; ++j) if (FAMILIES[i][j][0] === b) return FAMILIES[i]
    return null
}
// the nodes an edit of `node` writes: its family's at the same state, or itself
function membersOf(node) {
    var f = familyOf(node), st = stateOf(node)
    if (!f) return [node]
    var out = []
    for (var i = 0; i < f.length; ++i)
        if (f[i][1].indexOf(st) >= 0) out.push(f[i][0] + (st ? ":" + st : ""))
    return out
}
function selectorFor(node, reach, part) {
    if (!reach.everything) return membersOf(node).join("+")
    if (part === "edge") return "Line"
    var root = baseNode(node).split(".")[0]
    return root
}
// a winning key ("card@player", "Surface::edge") as the node it names, for
// the value column
function fromLabel(key, names) {
    if (!key) return "default"
    var at = key.indexOf("@"), scope = at >= 0 ? key.slice(at + 1) : ""
    var rest = at >= 0 ? key.slice(0, at) : key
    var pp = rest.indexOf("::"), part = pp >= 0 ? rest.slice(pp + 2) : ""
    var k = pp >= 0 ? rest.slice(0, pp) : rest
    var node = names && names[k] !== undefined ? names[k] : k
    return node + (part ? "::" + part : "") + (scope ? " @" + scope : "")
}
// the next reach outward from this one, for Push up: the next scope in the
// chain, or everywhere
function nextOut(reach, scopes) {
    if (!reach.scope) return null
    var inner = scopes.filter(function (s) { return s !== "window" })
    var i = inner.indexOf(reach.scope)
    return i >= 0 && i + 1 < inner.length ? inner[i + 1] : ""
}

// ---- writes, through a backend with ThemeStore's methods ----
function setColour(backend, node, reach, part, colour, chain) {
    backend.setNodeColour(selectorFor(node, reach, part), reach.scope, part === "face" || part === "ink" ? "" : part, colour, chain)
}
// a part's colours follow a tint (slot -1: every colour in it), nothing moving
function assign(backend, node, reach, part, tint, slot, chain) {
    backend.assignNodeTint(selectorFor(node, reach, part), reach.scope, part === "face" || part === "ink" ? "" : part, tint, slot, chain)
}
function unassign(backend, node, reach, part, slot, chain) {
    backend.unassignNodeTint(selectorFor(node, reach, part), reach.scope, part === "face" || part === "ink" ? "" : part, slot, chain)
}
function setOffsets(backend, node, reach, part, slot, offsets, chain) {
    backend.setNodeOffsets(selectorFor(node, reach, part), reach.scope, part === "face" || part === "ink" ? "" : part, slot, offsets, chain)
}
function reset(backend, node, reach, part) {
    backend.resetNode(selectorFor(node, reach, part), reach.scope, part === "face" || part === "ink" ? "" : part)
}
function value(backend, node, reach, part, chain) {
    return backend.nodeValue(selectorFor(node, reach, part), reach.scope, part === "face" || part === "ink" ? "" : part, chain)
}

// WCAG contrast of two colours
function lum(c) {
    function ch(v) { return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) }
    return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b)
}
function contrast(a, b) {
    var x = lum(a), y = lum(b)
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}
