.pragma library
.import "elements.js" as E
.import "reach.js" as Reach

var STATES = { hover: "hover", press: "pressed", active: "chosen", on: "chosen", selected: "selected",
               disabled: "off", off: "off", focus: "focused", playing: "playing", alternate: "alternate" }
var NOUNS = { face: "background", edge: "outline" }
function textWords(label) {
    var m = /^Text( (soft|dim|faint))?(.*)$/.exec(String(label))
    return m ? (m[2] ? cap(m[2]) + " text" : "Text") + m[3] : null
}
var GENERIC = { text: true, textSoft: true, textDim: true, textFaint: true, control: true, controlOff: true,
                controlHover: true, border: true, borderStrong: true, highlight: true, accent: true,
                accentHover: true, accentPress: true, hover: true, selected: true, selectedHover: true, hoverPress: true }

function cap(w) { return w.length ? w.charAt(0).toUpperCase() + w.slice(1) : w }

function split(label) {
    var words = String(label).split(" "), states = []
    while (words.length > 1 && STATES[words[words.length - 1].toLowerCase()] !== undefined)
        states.unshift(STATES[words.pop().toLowerCase()])
    var base = words.filter(function (w) { return w.toLowerCase() !== "face" }).join(" ")
    return { base: base.length ? base : words.join(" "), states: states }
}

function name(role, node, type, part, element) {
    var label = E.ROLE_LABELS[role]
    var sp
    var tw = label !== undefined ? textWords(label) : null
    if (tw !== null) sp = { base: tw, states: [] }
    else if (label !== undefined) sp = split(label)
    else {
        var st = Reach.stateOf(node)
        sp = { base: cap(Reach.kindWords(node)[0]),
               states: st.length ? st.split(":").map(function (s) { return STATES[s] !== undefined ? STATES[s] : s }) : [] }
    }
    var base = sp.base
    if (element && (GENERIC[role] === true || (type === "line" && label === undefined))
        && base.toLowerCase().indexOf(element.toLowerCase()) < 0)
        base = cap(element) + " " + base.toLowerCase()
    var noun = part === "edge" ? NOUNS.edge
             : type === "ink" || type === "line" ? (type === "ink" && !/text|glyph|icon|lyric|link|mark|close|control|highlight/i.test(base) ? "text" : "")
             : type === "surface" ? NOUNS.face : ""
    var out = base + (noun.length && base.toLowerCase().indexOf(noun) < 0 ? " " + noun : "")
    return out + (sp.states.length ? " (" + sp.states.join(", ") + ")" : "")
}
