// The things on screen a theme styles, each with the roles it draws and the
// keys it owns. An item names its element with `property string themeElement`.
// Role rows: { r: role, l: label }. Key rows: { k: key, l: label, kind, … }
// where kind is select (options), slider (from, to, step), toggle, inset
// (sub: the structure in `insets`), layout (a slot's bar) or font.
.pragma library
.import "../bgcontrols.js" as Bg

var tabStyles = [ { value: "filled", label: "Filled" }, { value: "pill", label: "Pill" },
                  { value: "underline", label: "Underline" }, { value: "segment", label: "Segment" },
                  { value: "button", label: "Button" } ]
var iconStyles = [ { value: "bare", label: "Bare" }, { value: "button", label: "Button" } ]
var knobShapes = [ { value: "round", label: "Round" }, { value: "square", label: "Square" } ]
var volumeShapes = [ { value: "", label: "Slider" }, { value: "round", label: "Round" }, { value: "square", label: "Square" } ]
var backKinds = [ { value: "surface", label: "Surface" }, { value: "none", label: "None" },
                  { value: "floating", label: "Floating" } ]
var opacityModes = [ { value: "opaque", label: "Opaque" }, { value: "master", label: "Master" },
                     { value: "custom", label: "Custom" } ]

var ELEMENTS = [
    { id: "theme", label: "Whole theme", parent: "", roles: [], keys: [
        { k: "font", l: "Font", kind: "font" },
        { k: "fontWeight", l: "Font weight", kind: "select", number: true, options: [
            { value: "300", label: "Light" }, { value: "400", label: "Normal" },
            { value: "500", label: "Medium" }, { value: "600", label: "Semibold" } ] },
        { k: "cornerStyle", l: "Corners", kind: "select", options: [
            { value: "rounded", label: "Rounded" }, { value: "squared", label: "Squared" } ] },
        { k: "windowRadius", l: "Corner radius", kind: "slider", from: 0, to: 24, step: 1 },
        { k: "blur", l: "Blur", kind: "toggle" } ] },

    { id: "window", label: "Window", parent: "theme",
      roles: [ { r: "window", l: "Ground" }, { r: "page", l: "Page" }, { r: "border", l: "Border" },
               { r: "windowBorder", l: "Window border" } ],
      keys: [ { k: "windowBorder", l: "Border", kind: "toggle" },
              { k: "windowBorderWidth", l: "Border width", kind: "slider", from: 1, to: 32, step: 1 },
              { k: "borderMaximized", l: "Border when maximised", kind: "toggle" },
              { k: "windowRadiusBottom", l: "Bottom corners", kind: "slider", from: -1, to: 24, step: 1 },
              { k: "pageCorners", l: "Page corners", kind: "select", options: [
                  { value: "none", label: "Square" }, { value: "bottom", label: "Bottom" },
                  { value: "all", label: "All" } ] },
              { k: "insets", sub: "page", l: "Page inset", kind: "inset" } ] },

    { id: "titleBar", label: "Title bar", parent: "window",
      roles: [ { r: "title", l: "Face" }, { r: "textOnTitle", l: "Text" }, { r: "titleGlyph", l: "Buttons" },
               { r: "titleGlyphHover", l: "Buttons hover" }, { r: "titleButton", l: "Button face" },
               { r: "titleButtonHover", l: "Button face hover" }, { r: "close", l: "Close" },
               { r: "closeHover", l: "Close hover" }, { r: "closeFace", l: "Close face" },
               { r: "closeFaceHover", l: "Close face hover" } ],
      keys: [ { k: "titleButtons", l: "Buttons", kind: "select", options: iconStyles },
              { k: "titleButtonSize", l: "Button size", kind: "slider", from: 0, to: 44, step: 1 },
              { k: "titleFontSize", l: "Title size", kind: "slider", from: 9, to: 20, step: 1 },
              { k: "titleFontWeight", l: "Title weight", kind: "select", number: true, options: [
                  { value: "0", label: "Medium" }, { value: "400", label: "Normal" },
                  { value: "600", label: "Semibold" }, { value: "700", label: "Bold" } ] },
              { k: "borderTitle", l: "In the border", kind: "toggle" },
              { k: "lockStyle", l: "Lock", kind: "select", options: [
                  { value: "glyph", label: "Glyph" }, { value: "button", label: "Title button" },
                  { value: "pill", label: "Pill" }, { value: "tab", label: "Tab" } ] },
              { k: "lockPlace", l: "Lock position", kind: "select", options: [
                  { value: "centre", label: "Top centre" }, { value: "title", label: "Title bar" },
                  { value: "left", label: "Top left" }, { value: "right", label: "Top right" } ] },
              { k: "insets", sub: "title", l: "Inset", kind: "inset" } ] },

    { id: "header", label: "Header", parent: "window",
      roles: [ { r: "chrome", l: "Face" }, { r: "input", l: "Search field" }, { r: "text", l: "Text" },
               { r: "textDim", l: "Text dim" }, { r: "border", l: "Border" }, { r: "borderStrong", l: "Border hover" } ],
      keys: [ { k: "header", l: "Layout", kind: "select", options: [
                  { value: "stacked", label: "Stacked" }, { value: "combined", label: "Combined" } ] },
              { k: "headerGroup", l: "Surfaces", kind: "select", options: [
                  { value: "separate", label: "Separate" }, { value: "titleSearch", label: "Title and search" },
                  { value: "searchTabs", label: "Search and tabs" }, { value: "all", label: "One surface" } ] },
              { k: "inputSelects", l: "Dropdowns", kind: "toggle" },
              { k: "insets", sub: "header", l: "Inset", kind: "inset" },
              { k: "insets", sub: "input", l: "Field inset", kind: "inset" } ] },

    { id: "viewTabs", label: "View tabs", parent: "header",
      roles: [ { r: "chrome", l: "Track" }, { r: "tabFace", l: "Face" }, { r: "tabFaceHover", l: "Face hover" },
               { r: "tabFaceActive", l: "Active" }, { r: "textOnActive", l: "Active text" },
               { r: "tabLine", l: "Underline" }, { r: "text", l: "Text" } ],
      keys: [ { k: "viewTabs", l: "Style", kind: "select", options: tabStyles },
              { k: "tabGap", l: "Gap", kind: "slider", from: 0, to: 16, step: 1 },
              { k: "tabHeight", l: "Height", kind: "slider", from: 16, to: 40, step: 1 },
              { k: "tabTrackPad", l: "Track padding", kind: "slider", from: 0, to: 12, step: 1 },
              { k: "insets", sub: "tabs", l: "Inset", kind: "inset" } ] },

    { id: "pageHeader", label: "Page header", parent: "window",
      roles: [ { r: "text", l: "Title" }, { r: "textDim", l: "Subtitle" }, { r: "highlight", l: "Highlight" } ],
      keys: [ { k: "insets", sub: "pageHeader", l: "Inset", kind: "inset" } ] },

    { id: "chips", label: "Chips", parent: "pageHeader",
      roles: [ { r: "button", l: "Face" }, { r: "buttonActive", l: "Active" }, { r: "textOnActive", l: "Active text" } ],
      keys: [ { k: "chips", l: "Style", kind: "select", options: tabStyles } ] },

    { id: "card", label: "Card", parent: "window",
      roles: [ { r: "card", l: "Face" }, { r: "cardHover", l: "Face hover" }, { r: "cardSelected", l: "Playing face" },
               { r: "border", l: "Border" },
               { r: "text", l: "Title" }, { r: "textDim", l: "Subtitle" }, { r: "textOnSelected", l: "Playing title" },
               { r: "textDimOnSelected", l: "Playing subtitle" }, { r: "textOverArt", l: "Text over art" },
               { r: "skeleton", l: "Loading" } ],
      keys: [ { k: "cardArtCorners", l: "Art corners", kind: "select", options: [
                  { value: "auto", label: "Auto" }, { value: "square", label: "Square" }, { value: "round", label: "Round" } ] },
              { k: "insets", sub: "cardArt", l: "Art inset", kind: "inset" },
              { k: "insets", sub: "cardText", l: "Text inset", kind: "inset" },
              { k: "skeletonStyle", l: "Loading", kind: "select", options: [
                  { value: "shimmer", label: "Shimmer" }, { value: "pulse", label: "Pulse" }, { value: "still", label: "Still" } ] } ] },

    { id: "listRow", label: "List row", parent: "window",
      roles: [ { r: "row", l: "Face" }, { r: "rowAlt", l: "Alternate face" }, { r: "hover", l: "Hover" }, { r: "selected", l: "Selected" }, { r: "textOnSelected", l: "Selected text" }, { r: "textDimOnSelected", l: "Selected subtitle" },
               { r: "text", l: "Title" }, { r: "textDim", l: "Subtitle" }, { r: "highlight", l: "Highlight" } ],
      keys: [ { k: "insets", sub: "row", l: "Inset", kind: "inset" },
              { k: "rowEdge", l: "Edge sides", kind: "select", options: [
                  { value: "bottom", label: "Bottom" }, { value: "top", label: "Top" },
                  { value: "both", label: "Both" }, { value: "box", label: "Box" } ] },
              { k: "rowEdgeWidth", l: "Edge width", kind: "slider", from: 1, to: 8, step: 1 } ] },

    { id: "button", label: "Button", parent: "window",
      roles: [ { r: "button", l: "Face" }, { r: "buttonHover", l: "Hover" }, { r: "buttonPress", l: "Press" },
               { r: "buttonActive", l: "Active" }, { r: "buttonDisabled", l: "Disabled" }, { r: "buttonFocus", l: "Focus" }, { r: "border", l: "Border" }, { r: "borderStrong", l: "Border hover" },
               { r: "textOnButton", l: "Text" }, { r: "textDimOnButton", l: "Subtitle" },
               { r: "primaryFace", l: "Primary" }, { r: "primaryFaceHover", l: "Primary hover" },
               { r: "primaryFacePress", l: "Primary press" }, { r: "textOnPrimary", l: "Primary text" },
               { r: "iconFace", l: "Icon toggle" }, { r: "iconFaceHover", l: "Icon toggle hover" },
               { r: "iconFacePress", l: "Icon toggle press" }, { r: "iconFaceActive", l: "Icon toggle on" },
               { r: "roundFace", l: "Round" }, { r: "roundFaceHover", l: "Round hover" },
               { r: "roundFacePress", l: "Round press" }, { r: "roundFaceDisabled", l: "Round disabled" } ],
      keys: [ { k: "buttonHeight", l: "Height", kind: "slider", from: 16, to: 40, step: 1 },
              { k: "iconButtonSize", l: "Icon button size", kind: "slider", from: 18, to: 44, step: 1 },
              { k: "glyphSize", l: "Glyph size", kind: "slider", from: 8, to: 28, step: 1 },
              { k: "buttonPress", l: "Press", kind: "select", options: [
                  { value: "none", label: "None" }, { value: "face", label: "Face" }, { value: "sink", label: "Sink" } ] },
              { k: "buttonGap", l: "Gap", kind: "slider", from: 0, to: 16, step: 1 },
              { k: "toolButtons", l: "Page tools", kind: "select", options: iconStyles },
              { k: "toggles", l: "Choice strips", kind: "select", options: tabStyles } ] },

    { id: "textInput", label: "Text input", parent: "header",
      roles: [ { r: "input", l: "Face" }, { r: "inputFocus", l: "Focus" }, { r: "border", l: "Border" }, { r: "borderStrong", l: "Border focus" },
               { r: "text", l: "Text" }, { r: "textFaint", l: "Placeholder" } ],
      keys: [ { k: "insets", sub: "input", l: "Inset", kind: "inset" } ] },

    { id: "slider", label: "Slider", parent: "window",
      roles: [ { r: "sliderTrack", l: "Track" }, { r: "sliderFill", l: "Fill" }, { r: "sliderKnob", l: "Knob" } ],
      keys: [ { k: "sliderTrackHeight", l: "Track height", kind: "slider", from: 1, to: 16, step: 1 },
              { k: "sliderKnobSize", l: "Knob size", kind: "slider", from: 6, to: 24, step: 1 },
              { k: "sliderKnobShape", l: "Knob", kind: "select", options: knobShapes },
              { k: "sliderKnobAspect", l: "Knob aspect", kind: "slider", from: 0.2, to: 3, step: 0.05 },
              { k: "sliderTrackShape", l: "Track", kind: "select", options: knobShapes },
              { k: "sliderKnobInset", l: "Knob inset", kind: "slider", from: -12, to: 24, step: 0.5 } ] },

    { id: "toggle", label: "Toggle", parent: "window",
      roles: [ { r: "toggleOff", l: "Off" }, { r: "toggleOn", l: "On" }, { r: "toggleKnob", l: "Knob" },
               { r: "checkBox", l: "Box" }, { r: "checkBoxOn", l: "Box on" }, { r: "checkMark", l: "Check" },
               { r: "checkBoxBorder", l: "Box edge" } ],
      keys: [ { k: "toggleStyle", l: "Style", kind: "select", options: [
                  { value: "switch", label: "Switch" }, { value: "checkbox", label: "Checkbox" } ] },
              { k: "toggleWidth", l: "Width", kind: "slider", from: 20, to: 72, step: 1 },
              { k: "toggleHeight", l: "Height", kind: "slider", from: 12, to: 40, step: 1 },
              { k: "toggleKnobShape", l: "Knob", kind: "select", options: knobShapes },
              { k: "checkboxRadius", l: "Box corners", kind: "slider", from: 0, to: 12, step: 1 },
              { k: "checkboxBorder", l: "Box edge", kind: "slider", from: 0, to: 4, step: 1 },
              { k: "checkWeight", l: "Check weight", kind: "slider", from: 1, to: 4, step: 0.5 } ] },

    { id: "scrollbar", label: "Scrollbar", parent: "window",
      roles: [ { r: "scrollbar", l: "Face" }, { r: "scrollbarTrack", l: "Track" }, { r: "scrollbarThumb", l: "Thumb" } ],
      keys: [ { k: "scrollbars", l: "Style", kind: "select", options: [
                  { value: "bar", label: "Bar" }, { value: "slider", label: "Slider" } ] },
              { k: "scrollbarWidth", l: "Width", kind: "slider", from: 0, to: 32, step: 1 },
              { k: "scrollbarGrip", l: "Grip", kind: "select", options: [
                  { value: "none", label: "None" }, { value: "lines", label: "Lines" } ] },
              { k: "insets", sub: "scrollbar", l: "Inset", kind: "inset" } ] },

    { id: "playerBar", label: "Player bar", parent: "window", arrange: true,
      roles: [ { r: "player", l: "Face" }, { r: "control", l: "Controls" }, { r: "controlHover", l: "Controls hover" },
               { r: "controlOff", l: "Controls off" }, { r: "accent", l: "Accent" }, { r: "textOnAccent", l: "Text on accent" } ],
      keys: [ { k: "barMain", l: "Layout", kind: "layout", slotted: true },
              { k: "backMain", l: "Backing", kind: "select", options: backKinds, slotted: "back" },
              { k: "floatInset", l: "Floating inset", kind: "slider", from: 0, to: 24, step: 1 },
              { k: "floatOffset", l: "Floating offset", kind: "slider", from: -12, to: 12, step: 1 },
              { k: "barTransition", l: "Transition", kind: "select", options: [
                  { value: "rise", label: "Rise" }, { value: "drop", label: "Drop" },
                  { value: "height", label: "By height" }, { value: "slide", label: "Slide" },
                  { value: "zoom", label: "Zoom" }, { value: "fade", label: "Fade" },
                  { value: "blur", label: "Blur" }, { value: "none", label: "None" } ] },
              { k: "barResize", l: "Height change", kind: "select", options: [
                  { value: "ease", label: "Ease" }, { value: "spring", label: "Spring" }, { value: "snap", label: "Snap" } ] },
              { k: "barSwapMs", l: "Transition speed", kind: "slider", from: 0, to: 800, step: 20 },
              { k: "transportButtons", l: "Transport glyphs", kind: "select", options: iconStyles },
              { k: "centreScrub", l: "Centre scrub", kind: "select", options: [
                  { value: "auto", label: "Auto" }, { value: "under", label: "Under" }, { value: "edge", label: "Window edge" } ] },
              { k: "insets", sub: "player", l: "Inset", kind: "inset" },
              { k: "insets", sub: "miniPlayer", l: "Mini inset", kind: "inset" } ] },

    { id: "scrub", label: "Player bar · Scrub", parent: "playerBar",
      roles: [ { r: "scrubber", l: "Fill" }, { r: "scrubberTrack", l: "Track" }, { r: "scrubberKnob", l: "Knob" } ],
      keys: [ { k: "scrubberShape", l: "Shape", kind: "select", options: knobShapes },
              { k: "scrubberHover", l: "Hover", kind: "select", options: [
                  { value: "grow", label: "Grow" }, { value: "still", label: "Still" } ] },
              { k: "scrubberKnobSize", l: "Knob size", kind: "slider", from: 0, to: 24, step: 1 },
              { k: "scrubberKnobShape", l: "Knob", kind: "select", options: knobShapes },
              { k: "scrubberKnobAspect", l: "Knob aspect", kind: "slider", from: 0.2, to: 3, step: 0.05 },
              { k: "scrubberKnobInset", l: "Knob inset", kind: "slider", from: -12, to: 24, step: 0.5 } ] },

    { id: "volume", label: "Player bar · Volume", parent: "playerBar",
      roles: [ { r: "volumeTrack", l: "Track" }, { r: "volumeFill", l: "Fill" }, { r: "volumeKnob", l: "Knob" } ],
      keys: [ { k: "volumeTrackHeight", l: "Track height", kind: "slider", from: 0, to: 160, step: 1 },
              { k: "volumeKnobSize", l: "Knob size", kind: "slider", from: 0, to: 32, step: 1 },
              { k: "volumeKnobShape", l: "Knob", kind: "select", options: volumeShapes },
              { k: "volumeTrackShape", l: "Track", kind: "select", options: volumeShapes },
              { k: "volumeKnobAspect", l: "Knob aspect", kind: "slider", from: 0, to: 3, step: 0.05 },
              { k: "volumeKnobInset", l: "Knob inset", kind: "slider", from: -1, to: 24, step: 1 } ] },

    { id: "queuePanel", label: "Queue panel", parent: "window",
      roles: [ { r: "panel", l: "Face" }, { r: "panelHeader", l: "Header" }, { r: "border", l: "Border" } ],
      keys: [ { k: "popupFrame", l: "Detached popup", kind: "select", options: [
                  { value: "card", label: "Card" }, { value: "title", label: "Title bar" } ] },
              { k: "pageTabs", l: "Page tabs", kind: "select", options: tabStyles },
              { k: "insets", sub: "panel", l: "Inset", kind: "inset" } ] },

    { id: "menu", label: "Menu", parent: "window",
      roles: [ { r: "menu", l: "Face" }, { r: "hover", l: "Hover" }, { r: "text", l: "Text" }, { r: "textDim", l: "Text dim" } ],
      keys: [ { k: "menuBlur", l: "Blur", kind: "select", options: [
                  { value: "off", label: "Off" }, { value: "on", label: "On" } ] },
              { k: "insets", sub: "menu", l: "Inset", kind: "inset" } ] },

    { id: "dialog", label: "Dialog", parent: "window",
      roles: [ { r: "dialog", l: "Face" }, { r: "border", l: "Border" }, { r: "text", l: "Text" } ],
      keys: [ { k: "insets", sub: "dialog", l: "Inset", kind: "inset" },
              { k: "insets", sub: "tool", l: "Tool window inset", kind: "inset" } ] },

    { id: "toast", label: "Toast", parent: "window",
      roles: [ { r: "toast", l: "Face" }, { r: "text", l: "Text" } ],
      keys: [ { k: "insets", sub: "toast", l: "Inset", kind: "inset" } ] },

    { id: "tooltip", label: "Tooltip", parent: "window",
      roles: [ { r: "tooltip", l: "Face" }, { r: "text", l: "Text" } ],
      keys: [ { k: "insets", sub: "tooltip", l: "Inset", kind: "inset" } ] },

    { id: "glyphs", label: "Glyphs", parent: "theme", roles: [],
      keys: [ { k: "glyphSize", l: "Size", kind: "slider", from: 8, to: 28, step: 1 } ] },

    { id: "transparency", label: "Transparency", parent: "theme", roles: [],
      keys: [ { k: "glassContrast", l: "Glass contrast", kind: "slider", from: -2, to: 2, step: 0.05 },
              { k: "glassSaturation", l: "Glass saturation", kind: "slider", from: 0, to: 2, step: 0.05 },
              { k: "videoOpacityMode", l: "Video", kind: "select", options: opacityModes },
              { k: "videoOpacity", l: "Video opacity", kind: "slider", from: 0, to: 1, step: 0.05 },
              { k: "visualizerOpacityMode", l: "Visualizer", kind: "select", options: opacityModes },
              { k: "visualizerOpacity", l: "Visualizer opacity", kind: "slider", from: 0, to: 1, step: 0.05 } ] }
]

// the player bar's Layout row: which slot it arranges
var SLOTS = [ { value: "barMain", label: "Main" }, { value: "barNp", label: "Now playing" },
              { value: "barMini", label: "Mini player" } ]
var BACKS = { barMain: "backMain", barNp: "backNp", barMini: "backMini" }

function byId(id) {
    for (var i = 0; i < ELEMENTS.length; ++i) if (ELEMENTS[i].id === id) return ELEMENTS[i]
    return null
}
function labelOf(id) {
    var e = byId(id)
    return e ? e.label : id
}
// the element and its parents, nearest first
function chain(id) {
    var out = [], e = byId(id)
    while (e) { out.push(e.id); e = e.parent ? byId(e.parent) : null }
    return out
}

// a role's name where it is shown on its own ("follows Selected")
var ROLE_LABELS = {
    window: "Window", page: "Page", title: "Title bar", chrome: "Header", player: "Player bar",
    card: "Card", cardSelected: "Card selected", cardHover: "Card hover", button: "Button", input: "Text input", hover: "Hover",
    buttonHover: "Button hover", buttonPress: "Button press", buttonActive: "Button active",
    closeFace: "Close face", closeFaceHover: "Close face hover", titleButton: "Title bar button",
    titleButtonHover: "Title bar button hover", tabFace: "Tab face", tabFaceHover: "Tab face hover",
    tabFacePress: "Tab face press", tabFaceActive: "Tab face on", roundFace: "Round button",
    roundFaceHover: "Round button hover", roundFacePress: "Round button press", roundFaceDisabled: "Round button disabled", primaryFace: "Primary button",
    primaryFaceHover: "Primary button hover", primaryFacePress: "Primary button press",
    textOnPrimary: "Text on primary button", iconFace: "Icon toggle", iconFaceHover: "Icon toggle hover",
    iconFacePress: "Icon toggle press", iconFaceActive: "Icon toggle on", selected: "Selected", sliderTrack: "Slider track",
    sliderFill: "Slider fill", sliderKnob: "Slider knob", volumeTrack: "Volume track",
    volumeFill: "Volume fill", volumeKnob: "Volume knob", toggleOff: "Toggle off", toggleOn: "Toggle on",
    toggleKnob: "Toggle knob", checkBox: "Checkbox", checkBoxOn: "Checkbox on",
    checkBoxBorder: "Checkbox edge", scrollbar: "Scrollbar", scrollbarTrack: "Scrollbar track",
    scrollbarThumb: "Scrollbar thumb", scrubber: "Scrubber", scrubberTrack: "Scrubber track",
    scrubberKnob: "Scrubber knob", panel: "Panel", panelHeader: "Panel header", dialog: "Dialog",
    menu: "Menu", toast: "Toast", tooltip: "Tooltip", skeleton: "Loading bars", accent: "Accent",
    accentHover: "Accent hover", accentPress: "Accent press", tabLine: "Tab underline", border: "Border", borderStrong: "Border hover",
    windowBorder: "Window border", text: "Text", textSoft: "Text soft", textDim: "Text dim",
    textFaint: "Text faint", textOverArt: "Text over art", control: "Controls", controlOff: "Controls off",
    controlHover: "Controls hover", textOnAccent: "Text on accent", textOnSelected: "Text on selected", textDimOnSelected: "Text dim on selected", textOnButton: "Text on button", textDimOnButton: "Text dim on button",
    textOnActive: "Text on active", textOnTitle: "Text on title bar", close: "Close",
    closeHover: "Close hover", titleGlyph: "Title bar glyphs", titleGlyphHover: "Title bar glyphs hover",
    highlight: "Highlight", checkMark: "Check mark", row: "Row", rowAlt: "Row alternate",
    badge: "Duration badge", badgeInk: "Duration badge text", mark: "Mark", markInk: "Mark text",
    newDot: "New upload dot", link: "Link", lyricCurrent: "Lyrics, current line", lyricRest: "Lyrics", graph: "Graph", danger: "Danger"
}
function roleLabel(r) { return ROLE_LABELS[r] !== undefined ? ROLE_LABELS[r] : r }

// the window ground's bottom layer: the background, then its own knobs
var BACKGROUND_ROWS = [ { k: "background", l: "Background", kind: "background" } ].concat(
    Bg.EXTRAS.map(function (e) { return { k: "background", l: e.l, kind: "bgextra", extra: e } }))
