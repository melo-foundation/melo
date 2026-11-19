// A tint's places named as a person would: "Page title text", "Player bar
// background", "Tab outline (chosen)". Pure: roles and labels in, words out.
.pragma library
.import "elements.js" as E
.import "reach.js" as Reach

// a state word in a role's label, in the words the list uses
var STATES = { hover: "hover", press: "pressed", active: "chosen", on: "chosen", selected: "selected",
               disabled: "off", off: "off", focus: "focused", playing: "playing", alternate: "alternate" }
// what a part is called on its own
var NOUNS = { face: "background", edge: "outline" }
// the text family's labels read the way round people say them: "Text dim on button" -> "Dim text on button"
function textWords(label) {
    var m = /^Text( (soft|dim|faint))?(.*)$/.exec(String(label))
    return m ? (m[2] ? cap(m[2]) + " text" : "Text") + m[3] : null
}
// labels that name a colour rather than a thing: the element they sit in leads
var GENERIC = { text: true, textSoft: true, textDim: true, textFaint: true, control: true, controlOff: true,
                controlHover: true, border: true, borderStrong: true, highlight: true, accent: true,
                accentHover: true, accentPress: true, hover: true, selected: true, selectedHover: true, hoverPress: true }

function cap(w) { return w.length ? w.charAt(0).toUpperCase() + w.slice(1) : w }

// a role's label split into the thing and its states: "Tab face on hover" -> { base: "Tab", states: ["chosen", "hover"] }
function split(label) {
    var words = String(label).split(" "), states = []
    while (words.length > 1 && STATES[words[words.length - 1].toLowerCase()] !== undefined)
        states.unshift(STATES[words.pop().toLowerCase()])
    var base = words.filter(function (w) { return w.toLowerCase() !== "face" }).join(" ")
    return { base: base.length ? base : words.join(" "), states: states }
}

// The words for a role (or a node with no label) drawn as `part` ("face", "edge"
// or "" for an ink or a line); `type` the role's type (Theme.tree.type), `element`
// the label of the element it sits in, "" none.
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
