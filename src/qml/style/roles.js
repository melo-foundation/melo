// The role tree: every node a palette may set, once. docs/theme-format.md has the rules.
// id: the file key. parent: the node an unset one draws from. type: what is painted.
// state: a state of its parent, the part. default: the colour when nothing up the chain is set.
// follows: unset, it draws that node's chain instead of its own.
// floating: Amount leaves it. group: nothing paints it. ThemeRoles.inc is generated from
// this array (scripts/theme-tree/gen.py); a row is one line of JSON.
.pragma library
var NODES = [
{"id": "Surface", "parent": "", "group": true, "label": "Surface"},
{"id": "Surface.Control", "parent": "Surface", "group": true, "label": "Control"},
{"id": "button", "parent": "Surface.Control", "type": "surface", "label": "Button", "default": "#222222"},
{"id": "buttonHover", "parent": "button", "type": "surface", "state": "hover"},
{"id": "buttonPress", "parent": "button", "type": "surface", "state": "press"},
{"id": "buttonActive", "parent": "button", "type": "surface", "state": "active"},
{"id": "buttonActiveHover", "parent": "buttonActive", "type": "surface", "state": "hover", "follows": "buttonActive"},
{"id": "input", "parent": "button", "type": "surface", "label": "Input"},
{"id": "checkBox", "parent": "input", "type": "surface", "label": "CheckBox"},
{"id": "checkBoxOn", "parent": "checkBox", "type": "surface", "state": "on"},
{"id": "checkBoxOnHover", "parent": "checkBoxOn", "type": "surface", "state": "hover"},
{"id": "checkBoxHover", "parent": "checkBox", "type": "surface", "state": "hover"},
{"id": "inputFocus", "parent": "input", "type": "surface", "state": "focus"},
{"id": "skeleton", "parent": "button", "type": "surface", "label": "Skeleton", "default": "#333333"},
{"id": "sliderTrack", "parent": "button", "type": "surface", "label": "Track"},
{"id": "volumeTrack", "parent": "sliderTrack", "type": "surface", "label": "Volume"},
{"id": "scrollbarTrack", "parent": "sliderTrack", "type": "surface", "label": "Scroll"},
{"id": "scrubberTrack", "parent": "button", "type": "surface", "label": "ScrubTrack"},
{"id": "toggleOff", "parent": "button", "type": "surface", "label": "ToggleOff"},
{"id": "titleButton", "parent": "button", "type": "surface", "label": "TitleButton"},
{"id": "titleButtonHover", "parent": "titleButton", "type": "surface", "state": "hover"},
{"id": "titleButtonActive", "parent": "titleButton", "type": "surface", "state": "active"},
{"id": "titleButtonPress", "parent": "titleButton", "type": "surface", "state": "press"},
{"id": "closeFace", "parent": "button", "type": "surface", "label": "Close"},
{"id": "closeFaceHover", "parent": "closeFace", "type": "surface", "state": "hover"},
{"id": "closeFacePress", "parent": "closeFace", "type": "surface", "state": "press"},
{"id": "tabFace", "parent": "button", "type": "surface", "label": "Tab"},
{"id": "tabFaceHover", "parent": "tabFace", "type": "surface", "state": "hover"},
{"id": "tabFacePress", "parent": "tabFace", "type": "surface", "state": "press"},
{"id": "tabFaceActive", "parent": "tabFace", "type": "surface", "state": "active"},
{"id": "tabFaceActiveHover", "parent": "tabFaceActive", "type": "surface", "state": "hover", "follows": "tabFaceActive"},
{"id": "tabFaceActivePress", "parent": "tabFaceActive", "type": "surface", "state": "press", "follows": "tabFacePress"},
{"id": "tabFaceFocus", "parent": "tabFace", "type": "surface", "state": "focus", "follows": "buttonFocus"},
{"id": "roundFace", "parent": "button", "type": "surface", "label": "Round"},
{"id": "roundFaceHover", "parent": "roundFace", "type": "surface", "state": "hover"},
{"id": "roundFacePress", "parent": "roundFace", "type": "surface", "state": "press"},
{"id": "roundFaceDisabled", "parent": "roundFace", "type": "surface", "state": "disabled"},
{"id": "roundFaceFocus", "parent": "roundFace", "type": "surface", "state": "focus", "follows": "buttonFocus"},
{"id": "iconFace", "parent": "button", "type": "surface", "label": "Icon"},
{"id": "iconFaceHover", "parent": "iconFace", "type": "surface", "state": "hover"},
{"id": "iconFacePress", "parent": "iconFace", "type": "surface", "state": "press"},
{"id": "iconFaceActive", "parent": "iconFace", "type": "surface", "state": "active"},
{"id": "iconFaceActiveHover", "parent": "iconFaceActive", "type": "surface", "state": "hover", "follows": "iconFaceActive"},
{"id": "iconFaceActivePress", "parent": "iconFaceActive", "type": "surface", "state": "press", "follows": "iconFacePress"},
{"id": "buttonDisabled", "parent": "button", "type": "surface", "state": "disabled"},
{"id": "buttonFocus", "parent": "button", "type": "surface", "state": "focus"},
{"id": "window", "parent": "Surface", "type": "surface", "label": "Window", "default": "#0f0f0f"},
{"id": "page", "parent": "Surface", "type": "surface", "label": "Page", "default": "#00000000"},
{"id": "chrome", "parent": "Surface", "type": "surface", "label": "Chrome", "default": "#151515"},
{"id": "title", "parent": "chrome", "type": "surface", "label": "Title", "default": "#151515"},
{"id": "player", "parent": "Surface", "type": "surface", "label": "Player", "default": "#1a1a1a"},
{"id": "panel", "parent": "Surface", "type": "surface", "label": "Panel", "default": "#151515", "floating": true},
{"id": "panelHeader", "parent": "panel", "type": "surface", "label": "Header", "default": "#151515"},
{"id": "dialog", "parent": "Surface", "type": "surface", "label": "Dialog", "default": "#1a1a1a", "floating": true},
{"id": "menu", "parent": "Surface", "type": "surface", "label": "Menu", "default": "#222222", "floating": true},
{"id": "toast", "parent": "Surface", "type": "surface", "label": "Toast", "default": "#222222", "floating": true},
{"id": "tooltip", "parent": "Surface", "type": "surface", "label": "Tooltip", "default": "#222222", "floating": true},
{"id": "card", "parent": "Surface", "type": "surface", "label": "Card", "default": "#1a1a1a"},
{"id": "cardSelected", "parent": "card", "type": "surface", "state": "playing"},
{"id": "cardHover", "parent": "card", "type": "surface", "state": "hover"},
{"id": "cardPress", "parent": "card", "type": "surface", "state": "press"},
{"id": "cardSelectedHover", "parent": "cardSelected", "type": "surface", "state": "hover", "follows": "cardSelected"},
{"id": "scrollbar", "parent": "Surface", "type": "surface", "label": "Scrollbar", "default": "#333333"},
{"id": "hover", "parent": "Surface", "type": "surface", "label": "Hover", "default": "#333333"},
{"id": "hoverPress", "parent": "hover", "type": "surface", "state": "press"},
{"id": "selected", "parent": "Surface", "type": "surface", "label": "Selected", "default": "#333333"},
{"id": "selectedHover", "parent": "selected", "type": "surface", "state": "hover", "follows": "selected"},
{"id": "row", "parent": "Surface", "type": "surface", "label": "Row", "default": "#00000000"},
{"id": "rowAlt", "parent": "row", "type": "surface", "state": "alt"},
{"id": "settingsRow", "parent": "Surface", "type": "surface", "label": "SettingsRow", "default": "#00000000"},
{"id": "cardArt", "parent": "Surface", "type": "surface", "label": "Art"},
{"id": "badge", "parent": "Surface", "type": "surface", "label": "Badge", "default": "#bf000000"},
{"id": "mark", "parent": "badge", "type": "surface", "label": "Mark"},
{"id": "scrim", "parent": "Surface", "type": "surface", "label": "Scrim", "default": "#80000000", "floating": true},
{"id": "Ink", "parent": "", "group": true, "label": "Text"},
{"id": "badgeInk", "parent": "Ink", "type": "ink", "label": "Badge", "default": "#ffffff"},
{"id": "markInk", "parent": "badgeInk", "type": "ink", "label": "Mark"},
{"id": "text", "parent": "Ink", "type": "ink", "label": "Body", "default": "#e0e0e0"},
{"id": "textOnHover", "parent": "text", "type": "ink", "label": "OnHover"},
{"id": "lyricCurrent", "parent": "text", "type": "ink", "label": "Lyric"},
{"id": "textOverArt", "parent": "text", "type": "ink", "label": "OverArt"},
{"id": "textOnSelected", "parent": "text", "type": "ink", "label": "OnSelected"},
{"id": "textOnActive", "parent": "textOnSelected", "type": "ink", "label": "OnActive"},
{"id": "textOnButton", "parent": "text", "type": "ink", "label": "OnButton"},
{"id": "textSoft", "parent": "Ink", "type": "ink", "label": "Soft", "default": "#aaaaaa"},
{"id": "control", "parent": "textSoft", "type": "ink", "label": "Control"},
{"id": "controlHover", "parent": "control", "type": "ink", "state": "hover"},
{"id": "controlOff", "parent": "control", "type": "ink", "state": "off"},
{"id": "textDim", "parent": "Ink", "type": "ink", "label": "Dim", "default": "#888888"},
{"id": "lyricRest", "parent": "textDim", "type": "ink", "label": "LyricRest"},
{"id": "textDimOnSelected", "parent": "textDim", "type": "ink", "label": "DimOnSelected"},
{"id": "textDimOnButton", "parent": "textDim", "type": "ink", "label": "DimOnButton"},
{"id": "textOnTitle", "parent": "textDim", "type": "ink", "label": "OnTitle"},
{"id": "close", "parent": "textDim", "type": "ink", "label": "Close"},
{"id": "closeHover", "parent": "close", "type": "ink", "state": "hover"},
{"id": "titleGlyph", "parent": "textDim", "type": "ink", "label": "TitleGlyph"},
{"id": "titleGlyphHover", "parent": "titleGlyph", "type": "ink", "state": "hover"},
{"id": "titleGlyphActive", "parent": "titleGlyph", "type": "ink", "state": "active"},
{"id": "textFaint", "parent": "Ink", "type": "ink", "label": "Faint", "default": "#666666"},
{"id": "textOnAccent", "parent": "Ink", "type": "ink", "label": "OnAccent", "default": "#ffffff"},
{"id": "textOnSelection", "parent": "Ink", "type": "ink", "label": "OnSelection"},
{"id": "textOnPrimary", "parent": "textOnAccent", "type": "ink", "label": "OnPrimary"},
{"id": "danger", "parent": "Ink", "type": "ink", "label": "Danger"},
{"id": "Line", "parent": "", "group": true, "label": "Line"},
{"id": "border", "parent": "Line", "type": "line", "label": "Border"},
{"id": "menuRule", "parent": "border", "type": "line", "label": "MenuRule"},
{"id": "divider", "parent": "border", "type": "line", "label": "Divider"},
{"id": "titleButtonBorder", "parent": "border", "type": "line", "label": "TitleButton"},
{"id": "titleButtonBorderHover", "parent": "titleButtonBorder", "type": "line", "state": "hover"},
{"id": "borderStrong", "parent": "Line", "type": "line", "label": "Strong"},
{"id": "windowBorder", "parent": "borderStrong", "type": "line", "label": "Window"},
{"id": "windowBorderInner", "parent": "windowBorder", "type": "line", "label": "Inner"},
{"id": "windowBorderOuter", "parent": "windowBorder", "type": "line", "label": "Outer"},
{"id": "windowBorderLight", "parent": "windowBorder", "type": "line", "label": "Light"},
{"id": "checkBoxBorder", "parent": "borderStrong", "type": "line", "label": "CheckBox"},
{"id": "checkBoxInner", "parent": "Line", "type": "line", "label": "CheckBoxInner"},
{"id": "inputLine", "parent": "Line", "type": "line", "label": "InputLine"},
{"id": "focusRing", "parent": "Line", "type": "line", "label": "FocusRing"},
{"id": "headerRule", "parent": "Line", "type": "line", "label": "HeaderRule"},
{"id": "Knob", "parent": "", "group": true, "label": "Knob"},
{"id": "sliderKnob", "parent": "Knob", "type": "knob", "label": "Slider", "default": "#ffffff"},
{"id": "volumeKnob", "parent": "sliderKnob", "type": "knob", "label": "Volume"},
{"id": "scrollbarThumb", "parent": "sliderKnob", "type": "knob", "label": "Scroll"},
{"id": "toggleKnob", "parent": "Knob", "type": "knob", "label": "Toggle", "default": "#ffffff"},
{"id": "toggleKnobOn", "parent": "toggleKnob", "type": "knob", "state": "on"},
{"id": "toggleKnobOff", "parent": "toggleKnob", "type": "knob", "state": "off"},
{"id": "scrubberKnob", "parent": "Knob", "type": "knob", "label": "Scrub", "default": "#ffffff"},
{"id": "Accent", "parent": "", "group": true, "label": "Accent"},
{"id": "selection", "parent": "Accent", "type": "accent", "label": "Selection"},
{"id": "accent", "parent": "Accent", "type": "accent", "label": "Colour"},
{"id": "primaryFace", "parent": "accent", "type": "accent", "label": "Primary"},
{"id": "primaryFaceHover", "parent": "primaryFace", "type": "accent", "state": "hover"},
{"id": "primaryFacePress", "parent": "primaryFace", "type": "accent", "state": "press"},
{"id": "primaryFaceFocus", "parent": "primaryFace", "type": "accent", "state": "focus"},
{"id": "newDot", "parent": "accent", "type": "accent", "label": "NewDot", "default": "#cc3333"},
{"id": "accentHover", "parent": "accent", "type": "accent", "state": "hover"},
{"id": "accentPress", "parent": "accent", "type": "accent", "state": "press"},
{"id": "sliderFill", "parent": "accent", "type": "accent", "label": "Fill"},
{"id": "volumeFill", "parent": "sliderFill", "type": "accent", "label": "Volume"},
{"id": "toggleOn", "parent": "accent", "type": "accent", "label": "ToggleOn"},
{"id": "checkMark", "parent": "toggleOn", "type": "ink", "label": "CheckMark"},
{"id": "scrubber", "parent": "accent", "type": "accent", "label": "Scrub", "default": "#cc3333"},
{"id": "graph", "parent": "accent", "type": "accent", "label": "Graph", "default": "#cc3333"},
{"id": "tabLine", "parent": "accent", "type": "accent", "label": "TabLine", "default": "#cc3333"},
{"id": "segmentActive", "parent": "accent", "type": "accent", "label": "Segment"},
{"id": "inputFocusLine", "parent": "accent", "type": "line", "label": "InputFocusLine"},
{"id": "highlight", "parent": "accent", "type": "ink", "label": "Highlight", "default": "#cc3333"},
{"id": "link", "parent": "highlight", "type": "ink", "label": "Link"}
]

// The table as lookups, built once. chain: the ids an unset node draws from, itself first:
// a state's part at rest, the same state of the part's parent, that parent, and up to the
// groups; press tries hover first. ThemeTree.cpp chainOf is the same rule.
function build() {
    var row = {}, stateNode = {}, i, n
    for (i = 0; i < NODES.length; ++i) {
        n = NODES[i]
        row[n.id] = n
        if (n.state) stateNode[n.parent + ":" + n.state] = n.id
    }
    function chainOf(id) {
        var out = [], carried = [], r = row[id], part = id, k
        function add(x) { if (x !== undefined && out.indexOf(x) < 0) out.push(x) }
        add(id)
        if (r.follows) return out.concat(chainOf(r.follows))
        if (r.state) {
            carried.push(r.state)
            if (r.state === "press") carried.push("hover")
            part = r.parent
            for (k = 0; k < carried.length; ++k) add(stateNode[part + ":" + carried[k]])
            add(part)
        }
        for (var guard = 0; guard < 32; ++guard) {
            var up = row[part].parent
            if (!up) break
            for (k = 0; k < carried.length; ++k) add(stateNode[up + ":" + carried[k]])
            add(up)
            part = up
        }
        return out
    }
    // stateNode: "<part>:<state>" to its role; state: a role's state, "" at rest
    var t = { chain: {}, parent: {}, type: {}, def: {}, roles: [], surfaces: [], inks: [], floating: [],
              stateNode: stateNode, state: {} }
    for (i = 0; i < NODES.length; ++i) {
        n = NODES[i]
        if (n.group) continue
        var ch = chainOf(n.id), roles = []
        for (var j = 0; j < ch.length; ++j) {
            var c = row[ch[j]]
            if (c.group) break
            roles.push(c.id)
            if (t.def[n.id] === undefined && c["default"] !== undefined) t.def[n.id] = c["default"]
        }
        t.chain[n.id] = roles
        t.type[n.id] = n.type
        t.state[n.id] = n.state || ""
        if (!row[n.parent].group) t.parent[n.id] = n.parent
        t.roles.push(n.id)
        if (n.type === "surface") t.surfaces.push(n.id)
        if (n.type === "ink") t.inks.push(n.id)
        if (n.floating) t.floating.push(n.id)
    }
    return t
}
