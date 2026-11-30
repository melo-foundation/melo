// The editor's words for the kind tree and its reaches, and the writes a
// reach makes. Pure: a backend is handed in, so a test can hand a fake.
.pragma library

// a kind's name on screen, by its node's last segment (its label in roles.js): [singular, plural]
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
    "Accent": ["Accent", "Accents"], "Control.Button": ["Button", "Buttons"],
    "Primary": ["Primary button", "Primary buttons"], "OnPrimary": ["Text on primary", "Text on primary"], "Icon": ["Icon toggle", "Icon toggles"], "Round": ["Round button", "Round buttons"],
    "Mark": ["Mark", "Marks"], "Link": ["Link", "Links"], "NewDot": ["New upload dot", "New upload dots"],
    "Lyric": ["Lyrics", "Lyrics"], "LyricRest": ["Lyrics at rest", "Lyrics at rest"], "Colour": ["Accent", "Accents"],
    "Hover": ["Hover face", "Hover faces"], "Selected": ["Selected face", "Selected faces"]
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
    "Knob.Scrub": ["Scrub knob", "Scrub knobs"], "Knob.Slider.Volume": ["Volume knob", "Volume knobs"],
    "Knob.Slider.Scroll": ["Scrollbar thumb", "Scrollbar thumbs"], "Accent.Colour.Fill.Volume": ["Volume fill", "Volume fills"],
    "Surface.Control.Button.Track.Volume": ["Volume track", "Volume tracks"], "Accent.Colour.Scrub": ["Scrub fill", "Scrub fills"]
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
// the states a kind has in the tree (`parents`: ThemeBackend.nodeParents): rest
// first, then each state, then the states on a state ("active:hover")
function statesOf(parents, base) {
    var one = [""], two = []
    for (var n in parents)
        if (n.indexOf(base + ":") === 0) {
            var st = n.slice(base.length + 1)
            if (st.indexOf(":") < 0) one.push(st); else two.push(st)
        }
    return one.concat(two)
}
function stateWords(s) { var w = s.split(":").join(" "); return w.length ? w.charAt(0).toUpperCase() + w.slice(1) : "Rest" }
// an ::edge entry with its width set, or taken out (undefined); a colour stays a colour
function edgeWithWidth(base, w) {
    var e = base !== null && typeof base === "object" ? JSON.parse(JSON.stringify(base)) : { colour: String(base) }
    if (w === undefined) delete e.width; else e.width = w
    var keys = Object.keys(e)
    return keys.length === 1 && keys[0] === "colour" && typeof e.colour === "string" ? e.colour : e
}
// the breadcrumb: the item's containers outermost first, then the kind; a
// scope nested in itself (the bar's panels) is one crumb, its innermost
function crumbAt(scopes) {
    var out = []
    for (var i = 0; i < scopes.length; ++i) if (scopes.indexOf(scopes[i]) === i) out.push(i)
    return out
}
// The trail is shown kind first (crumbs reversed, laid out right to left):
// entry i > 0 is a container, at its index in `scopes` (innermost first)
function crumbDepth(index, scopes) { return crumbAt(scopes)[index - 1] }
function crumbs(node, scopes, labels) {
    var out = [], at = crumbAt(scopes)
    for (var i = at.length - 1; i >= 0; --i) out.push(scopeWords(scopes[at[i]], labels)[0])
    out.push(kindWords(node)[0])
    return out
}
// The reaches of a picked kind: everywhere, in each container outward, and
// everything in each container; an element alone reads "<element> only". The
// window is everywhere already, so it is not offered on its own.
// { label, scope, everything }
// the containers a reach can name, innermost first: the window is everywhere, and
// a scope nested in itself (the bar's panels) is one
function innerScopes(scopes) {
    return scopes.filter(function (s, i) { return s !== "window" && scopes.indexOf(s) === i })
}
function options(node, scopes, labels) {
    var fam = familyOf(node)
    var kinds = kindWords(fam ? fam[0][0] : node)[1], out = [{ label: kinds + " everywhere", scope: "", everything: false }]
    var inner = innerScopes(scopes)
    for (var i = 0; i < inner.length; ++i)
        out.push({ label: isElement(inner[i]) ? scopeWords(inner[i], labels)[1] : kinds + " in " + scopeWords(inner[i], labels)[1],
                   scope: inner[i], everything: false })
    for (var j = 0; j < inner.length; ++j)
        out.push({ label: "Everything in " + scopeWords(inner[j], labels)[isElement(inner[j]) ? 0 : 1], scope: inner[j], everything: true })
    return out
}
// the reach a pick starts at: its innermost container (the element alone, or
// its kind in that container), else everywhere
function ownIndex(scopes) { return innerScopes(scopes).length ? 1 : 0 }
// The rows a pick shows: a surface its face and edge (edge first when the edge was
// picked), words their ink alone; the surface behind words is its own pick
function partRows(part, edged, node) {
    if (part === "ink") return [{ l: "Text", node: node, part: "ink" }]
    if (part === "edge" && edged) return [{ l: "Edge", node: node, part: "edge" }, { l: "Face", node: node, part: "face" }]
    return edged ? [{ l: "Face", node: node, part: "face" }, { l: "Edge", node: node, part: "edge" }] : [{ l: "Face", node: node, part: "face" }]
}
// the settings.opacity key a surface's Opacity writes at a reach: the role everywhere,
// "<role>@<scope>" in a scope; "" for words (their opacity is their ink's alpha) and Everything
function opacityKey(role, part, reach) {
    if (part === "ink" || reach.everything || !role) return ""
    return reach.scope ? role + "@" + reach.scope : role
}
// what a part row writes at a reach: the picked kind, or with Everything
// the class the kind is in (Surface, Ink, Line, Knob, Accent)
// Kinds an edit writes together, each with the states it has: the title
// bar's buttons and its close are one row of buttons to the eye. The first
// names the family.
var FAMILIES = [
    [["Surface.Control.Button.TitleButton", ["", "hover", "active", "press"]], ["Surface.Control.Button.Close", ["", "hover", "press"]]],
    [["Ink.Dim.TitleGlyph", ["", "hover", "active"]], ["Ink.Dim.Close", ["", "hover"]]]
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
    var inner = innerScopes(scopes)
    var i = inner.indexOf(reach.scope)
    return i >= 0 && i + 1 < inner.length ? inner[i + 1] : ""
}

// ---- writes, through a backend with ThemeStore's methods ----
// places inside a reach with their own entry for the kind: [{scope, key, colour}]
function ownInside(backend, node, reach, part, chain) {
    return backend.ownInside(selectorFor(node, reach, part), reach.scope, part === "face" || part === "ink" ? "" : part, chain)
}
// a label for the places with their own colour: count or names
function ownLabel(own, labels) {
    if (own.length === 0) return ""
    if (own.length === 1) return scopeWords(own[0].scope, labels)[0]
    return String(own.length)
}
function setColour(backend, node, reach, part, colour, chain, coverInside) {
    backend.setNodeColour(selectorFor(node, reach, part), reach.scope, part === "face" || part === "ink" ? "" : part, colour, chain, 0, coverInside || false)
}
// a part's colours follow a tint (slot -1: every colour in it), nothing moving
function assign(backend, node, reach, part, tint, slot, chain, coverInside) {
    backend.assignNodeTint(selectorFor(node, reach, part), reach.scope, part === "face" || part === "ink" ? "" : part, tint, slot, chain, coverInside || false)
}
function unassign(backend, node, reach, part, slot, chain) {
    backend.unassignNodeTint(selectorFor(node, reach, part), reach.scope, part === "face" || part === "ink" ? "" : part, slot, chain)
}
function setOffsets(backend, node, reach, part, slot, offsets, chain, coverInside) {
    backend.setNodeOffsets(selectorFor(node, reach, part), reach.scope, part === "face" || part === "ink" ? "" : part, slot, offsets, chain, coverInside || false)
}
function setTintLayers(backend, node, reach, part, slot, on, chain, coverInside) {
    backend.setNodeTintLayers(selectorFor(node, reach, part), reach.scope, part === "face" || part === "ink" ? "" : part, slot, on, chain, coverInside || false)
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
