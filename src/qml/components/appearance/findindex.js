// The editor's Find: every themeable thing as an entry, by its label and the
// words it answers to. Pure: the editor hands in what is on screen, and
// tests run the same code directly.
.pragma library
.import "elements.js" as E
.import "reach.js" as Reach
.import "glyphgroups.js" as Glyphs
.import "../barkeys.js" as BarKeys

// the words each part answers to besides its label
var WORDS = {
    edge: "edge border outline stroke frame", shadow: "shadow drop", radius: "corner corners radius rounding",
    font: "font type typeface text", glyph: "glyph icon symbol", inset: "inset padding margin",
    effect: "effect glow halo outline underline", startup: "startup splash sound launch", title: "title caption",
    colour: "colour color", size: "size height width", words: "window words word close minimise maximise restore"
}
// an entry: { value, label, sub, keys, target, go }; go says what choosing it does
function entry(value, label, sub, keys, target, go) {
    return { value: value, label: label, sub: sub, keys: keys, target: target, go: go }
}
// the words a key row answers to, by its key
function keyWords(k, row) {
    var w = []
    if (/radi|[Cc]orner/.test(k) || /[Cc]orner/.test(row.l || "")) w.push(WORDS.radius)
    if (/^font|[Ff]ont|typeRamp|Weight$/.test(k)) w.push(WORDS.font)
    if (/[Bb]order|[Ee]dge|[Ff]rame/.test(k)) w.push(WORDS.edge)
    if (/[Gg]lyph|Buttons$|icon/.test(k)) w.push(WORDS.glyph)
    if (/^title/.test(k)) w.push(WORDS.title)
    if (/Height$|Size$|Width$|Scale$/.test(k)) w.push(WORDS.size)
    if (row.kind === "inset" || /Inset$/.test(k)) w.push(WORDS.inset)
    if (/^badge/.test(k)) w.push("badge duration length time")
    if (row.kind === "word") w.push(WORDS.words)
    return w.join(" ")
}
// a role's name: its own label, and the kind's words
function roleName(r, nodeOf) {
    var kw = Reach.kindWords(nodeOf(r))
    return { label: E.ROLE_LABELS[r] !== undefined ? E.ROLE_LABELS[r] : kw[0], words: kw.join(" ") }
}
// the element each role is listed under, built once
var ROLE_ELEMENT = (function () {
    var m = {}
    for (var i = 0; i < E.ELEMENTS.length; ++i) {
        var rs = E.ELEMENTS[i].roles || []
        for (var j = 0; j < rs.length; ++j) if (m[rs[j].r] === undefined) m[rs[j].r] = E.ELEMENTS[i].id
    }
    return m
})()
function elementOfRole(r) { return ROLE_ELEMENT[r] !== undefined ? ROLE_ELEMENT[r] : "" }
var EDGED = (function () { var m = {}; for (var i = 0; i < E.EDGED.length; ++i) m[E.EDGED[i]] = true; return m })()
function edged(r) { return EDGED[r] === true }

// where a key row is revealed: KeyRow's objectName in Look ("key:<tag>")
function rowTag(row) {
    return "key:" + row.k + (row.sub ? (row.max === true ? ":max:" : ":") + row.sub : "")
           + (row.path ? ":" + row.path.join(".") : "") + (row.kind === "bezier" ? ":bezier" : "")
}

// The tables Find is built from: the role tree (Theme.tree, roles.js build()) as
// { roles, type, state, parent }, nodeOf(role) its node, every glyph name. The editor
// and tests both call this, then statics() and screen().
function model(tree, nodeOf, glyphs) {
    var rest = {}, stateName = {}, family = {}
    for (var i = 0; i < tree.roles.length; ++i) {
        var r = tree.roles[i], x = r, st = []
        while (tree.state[x] && tree.parent[x] !== undefined) { st.unshift(tree.state[x]); x = tree.parent[x] }
        rest[r] = x; stateName[r] = st.join(":")
        ;(family[x] = family[x] || []).push(r)
    }
    var shadowed = tree.roles.filter(function (r) { return E.SHADOWED.indexOf(nodeOf(r)) >= 0 })
    return { roles: tree.roles, typeOf: function (r) { return tree.type[r] }, nodeOf: nodeOf, glyphs: glyphs,
             shadowed: shadowed, rest: rest, stateName: stateName, family: family }
}

// a kind's parts Find lists: an edge where it draws one (`drawsEdge`) or takes one, a
// shadow where it casts one, an effect on words
function parts(m, role, drawsEdge) {
    var t = m.typeOf(role)
    return { edge: t !== "ink" && t !== "line" && (drawsEdge === true || edged(role)),
             shadow: m.shadowed.indexOf(role) >= 0, ink: t === "ink" }
}
// What is on screen, as a click on it would pick it, and its parts beside it.
// kinds: [{ key, role, label, where, count, element, scopes, edge, shadow, ink }], one per kind and scope
function screen(m, kinds) {
    var out = []
    for (var i = 0; i < kinds.length; ++i) {
        var k = kinds[i], nm = roleName(k.role, m.nodeOf)
        var place = k.label + (k.where.length ? " · " + k.where : "")
        var base = [k.role, m.nodeOf(k.role), nm.label, nm.words, k.element, k.element ? "#" + k.element : "", k.scopes || ""].join(" ")
        out.push(entry(k.key, place, String(k.count), base, "role:" + k.role, { kind: "item", key: k.key }))
        if (k.edge) {
            out.push(entry(k.key + "::edge", "Edge · " + place, String(k.count), base + " " + WORDS.edge, "edge:" + k.role,
                           { kind: "item", key: k.key, edge: true, reveal: "partEdge" }))
            // its states' edges, through the State row
            var fam = m.family[m.rest[k.role]] || []
            for (var f = 0; f < fam.length; ++f) {
                var s = fam[f]
                if (s === k.role || !m.stateName[s].length) continue
                var sn = roleName(s, m.nodeOf)
                out.push(entry(k.key + "::edge:" + s, "Edge · " + place + " · " + Reach.stateWords(m.stateName[s]), String(k.count),
                               base + " " + s + " " + sn.label + " " + WORDS.edge, "edge:" + s,
                               { kind: "item", key: k.key, edge: true, state: m.stateName[s], reveal: "partEdge" }))
            }
        }
        if (k.shadow)
            out.push(entry(k.key + "::shadow", "Shadow · " + place, String(k.count), base + " " + WORDS.shadow, "shadow:" + k.role,
                           { kind: "item", key: k.key, reveal: "shadowRows" }))
        if (k.ink)
            out.push(entry(k.key + "::effect", "Effect · " + place, String(k.count), base + " " + WORDS.effect, "effect:" + k.role,
                           { kind: "item", key: k.key, reveal: "rowEffect" }))
    }
    return out
}
// Everything else, by name: each role at the element listing it, its edge, shadow and
// effect, every element's rows, the panels' rows, glyphs and bar items. The same for
// a whole editor session; an entry with `covers` steps aside for an on-screen one.
function statics(m) {
    var out = []
    for (var r = 0; r < m.roles.length; ++r) {
        var id = m.roles[r], n = roleName(id, m.nodeOf), el = elementOfRole(id), t = m.typeOf(id)
        var where = el.length ? " · " + E.labelOf(el) : ""
        var keys = [id, m.nodeOf(id), n.words, E.roleLabel(id), el, t === "line" ? WORDS.edge : "", WORDS.colour].join(" ")
        out.push(cover(entry("role:" + id, n.label + where, "", keys, "role:" + id, { kind: "role", role: id, element: el })))
        if (t !== "ink" && t !== "line" && edged(id))
            out.push(cover(entry("edge:" + id, "Edge · " + n.label + where, "", keys + " " + WORDS.edge, "edge:" + id,
                                 { kind: "role", role: id, element: el, part: "edge", reveal: "partEdge" })))
        if (m.shadowed.indexOf(id) >= 0)
            out.push(cover(entry("shadow:" + id, "Shadow · " + n.label + where, "", keys + " " + WORDS.shadow, "shadow:" + id,
                                 { kind: "role", role: id, element: el, reveal: "shadowRows" })))
        if (t === "ink")
            out.push(cover(entry("effect:" + id, "Effect · " + n.label + where, "", keys + " " + WORDS.effect, "effect:" + id,
                                 { kind: "role", role: id, element: el, reveal: "rowEffect" })))
    }
    return out.concat(rows(m))
}
function cover(o) { o.covers = o.target; return o }
// The list Find shows: the whole theme, what is on screen, then the rest by name
function merge(stat, scr) {
    var shown = {}
    for (var i = 0; i < scr.length; ++i) shown[scr[i].target] = true
    var out = [entry("@theme", E.labelOf("theme"), "", "whole theme presets colours transparency", "theme", { kind: "theme" })].concat(scr)
    for (var j = 0; j < stat.length; ++j) if (!stat[j].covers || !shown[stat[j].covers]) out.push(stat[j])
    return out
}
function build(m, kinds) { return merge(statics(m), screen(m, kinds)) }

function rows(m) {
    var out = []
    // every element's rows; the type ramp once per step, under the element that edits it
    for (var e = 0; e < E.ELEMENTS.length; ++e) {
        var elt = E.ELEMENTS[e], krs = elt.keys || []
        for (var j = 0; j < krs.length; ++j) {
            var row = krs[j]
            if (row.k === "typeRamp" || row.when || row.kind === "bezier") continue
            var target = row.kind === "inset" ? (row.max === true ? "key:insets.maximized." : "key:insets.") + row.sub
                       : row.path && (row.k === "radii" || row.k === "motion") ? "key:" + row.k + "." + row.path[0] : "key:" + row.k
            var go = row.kind === "layout" ? { kind: "panel", panel: "layout" }
                   : { kind: "element", element: elt.id, reveal: rowTag(row) }
            var side = row.path && row.k !== "radii" && row.k !== "motion" ? ":" + row.path.join(".") : ""
            out.push(entry(target + "@" + elt.id + side + (row.fixed ? ":px" : ""), row.l + " · " + elt.label, "",
                           [row.k, row.sub || "", row.path ? row.path.join(" ") : "", keyWords(row.k, row)].join(" "), target, go))
        }
    }
    for (var s = 0; s < E.typeSteps.length; ++s) {
        var st = E.typeSteps[s], owner = "theme"
        for (var o in E.TYPE_STEP_OF) if (E.TYPE_STEP_OF[o] === st.value) owner = o
        out.push(entry("key:typeRamp." + st.value, st.label + " type · " + E.labelOf(owner), "", "typeRamp " + st.value + " " + WORDS.font
                       + (E.isTypeRole(st.value) ? " textCase case capitals uppercase" : ""),
                       "key:typeRamp." + st.value, { kind: "element", element: owner, step: st.value, reveal: "key:typeRamp" }))
        // Labels and Content are where textCase is edited
        if (E.isTypeRole(st.value))
            out.push(entry("key:textCase:" + st.value, st.label + " case · " + E.labelOf(owner), "", "textCase case capitals uppercase " + st.value,
                           "key:textCase", { kind: "element", element: owner, step: st.value, reveal: "key:typeRamp" }))
    }
    // the window's own rows, the Theme panel's, the Layout panel's slots and the Glyphs panel
    var more = [
        ["key:background", "Background · Window", "background picture image wallpaper", { kind: "role", role: "window", element: "window", reveal: "bgKey:type" }],
        ["key:windowShape", "Shape · Window", "windowShape shape corners outline", { kind: "element", element: "window", reveal: "shapeRows" }],
        ["key:windowFrame", "Frame bands · Window", "windowFrame frame bands " + WORDS.edge, { kind: "element", element: "window", reveal: "bandRows" }],
        ["key:opacity", "Opacity · Window", "opacity transparency alpha", { kind: "role", role: "window", element: "window", reveal: "rowOpacity" }],
        ["key:splash", "Splash · Theme", "splash " + WORDS.startup, { kind: "panel", panel: "theme", reveal: "rowSplash" }],
        ["key:startSound", "Startup sound · Theme", "startSound " + WORDS.startup, { kind: "panel", panel: "theme", reveal: "rowStartSound" }],
        ["key:colourPreset", "Colour preset · Theme", "colour color preset palette", { kind: "panel", panel: "theme", reveal: "rowColourPreset" }],
        ["key:transparencyPreset", "Transparency preset · Theme", "transparency preset glass", { kind: "panel", panel: "theme", reveal: "rowTransparencyPreset" }],
        ["key:glyphs", "Glyphs", "glyphs " + WORDS.glyph, { kind: "panel", panel: "glyphs" }],
        ["key:mediaFilter", "Media filter · Theme", "mediaFilter mediaFilterArt mediaFilterChannels mediaFilterVideo mediaFilterVisualizer media filter picture cover art thumbnail avatar banner channel video visualizer tint grey",
         { kind: "element", element: "mediaFilter", reveal: "mediaFilterRows" }],
        ["key:mediaFilterArt", "Cover art · Media filter", "mediaFilterArt cover art thumbnail picture filter", { kind: "element", element: "mediaFilter", reveal: "mediaFilterRows" }],
        ["key:mediaFilterChannels", "Channel pictures · Media filter", "mediaFilterChannels channel avatar banner picture filter", { kind: "element", element: "mediaFilter", reveal: "mediaFilterRows" }],
        ["key:mediaFilterVideo", "Video · Media filter", "mediaFilterVideo video filter", { kind: "element", element: "mediaFilter", reveal: "mediaFilterRows" }],
        ["key:mediaFilterVisualizer", "Visualizer · Media filter", "mediaFilterVisualizer visualizer filter", { kind: "element", element: "mediaFilter", reveal: "mediaFilterRows" }]
    ]
    var parts = [["tile", "Tile"], ["glyph", "Glyph"], ["wordmark", "Wordmark"], ["top", "Top"]]
    for (var p = 0; p < parts.length; ++p)
        more.push(["key:splash." + parts[p][0], "Splash " + parts[p][1].toLowerCase() + " · Theme", "splash " + parts[p][0] + " " + WORDS.startup,
                   { kind: "panel", panel: "theme", reveal: "splashPart:" + parts[p][0] + "|rowSplash" }])
    for (var sl = 0; sl < E.SLOTS.length; ++sl) {
        more.push(["key:" + E.SLOTS[sl].value, E.SLOTS[sl].label + " layout · Player bar", "layout bar arrange " + E.SLOTS[sl].value, { kind: "panel", panel: "layout" }])
        var back = E.BACKS[E.SLOTS[sl].value]
        more.push(["key:" + back, E.SLOTS[sl].label + " backing · Player bar", "backing back " + back, { kind: "panel", panel: "layout" }])
    }
    for (var q = 0; q < more.length; ++q) out.push(entry(more[q][0], more[q][1], "", more[q][2], more[q][0], more[q][3]))
    // every glyph, and every item the bar can hold
    for (var g = 0; g < m.glyphs.length; ++g) {
        var gn = m.glyphs[g], gl = Glyphs.label(gn)
        out.push(entry("glyph:" + gn, gl + " glyph", "", gn + " " + WORDS.glyph, "glyph:" + gn, { kind: "glyph", glyph: gn }))
    }
    var cells = [BarKeys.CELL_LABELS, BarKeys.BUTTON_LABELS]
    for (var c = 0; c < cells.length; ++c)
        for (var cid in cells[c])
            out.push(entry("bar:" + cid, cells[c][cid] + " · Player bar", "", "bar player " + cid, "bar:" + cid, { kind: "bar", id: cid }))
    return out
}
