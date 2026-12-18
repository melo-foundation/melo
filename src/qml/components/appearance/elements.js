.pragma library
.import "../bgcontrols.js" as Bg

var tabStyles = [ { value: "filled", label: "Filled" }, { value: "pill", label: "Pill" },
                  { value: "underline", label: "Underline" }, { value: "segment", label: "Segment" },
                  { value: "button", label: "Button" }, { value: "bracket", label: "Brackets" } ]
var iconStyles = [ { value: "bare", label: "Bare" }, { value: "button", label: "Button" } ]
var keyStyles = iconStyles.concat([ { value: "text", label: "Text" } ])
var ART_ROLES = [ { value: "text", label: "Text" }, { value: "textDim", label: "Text dim" }, { value: "accent", label: "Accent" },
                  { value: "window", label: "Window" }, { value: "page", label: "Page" }, { value: "card", label: "Card" } ]
var separators = [ { value: "none", label: "None" }, { value: "|", label: "|" }, { value: "/", label: "/" } ]
var weights = [ { value: "100", label: "100" }, { value: "200", label: "200" }, { value: "300", label: "Light" },
                { value: "400", label: "Normal" }, { value: "500", label: "Medium" }, { value: "600", label: "Semibold" },
                { value: "700", label: "Bold" }, { value: "800", label: "800" }, { value: "900", label: "Black" } ]
var activeWeights = [ { value: "0", label: "Medium" } ].concat(weights)
var knobShapes = [ { value: "round", label: "Round" }, { value: "square", label: "Square" } ]
var volumeShapes = [ { value: "", label: "Slider" }, { value: "round", label: "Round" }, { value: "square", label: "Square" } ]
var backKinds = [ { value: "surface", label: "Surface" }, { value: "none", label: "None" },
                  { value: "floating", label: "Floating" } ]
var radiusOptions = [ { value: "", label: "Default" }, { value: "small", label: "Small" }, { value: "medium", label: "Medium" },
                      { value: "large", label: "Large" }, { value: "full", label: "Full" }, { value: "fixed", label: "Fixed" } ]
function radiusRows(kind, l) {
    return [ { k: "radii", path: [kind], l: l, kind: "select", options: radiusOptions, fixedLabel: "Fixed" },
             { k: "radii", path: [kind], l: l + " px", kind: "slider", from: 0, to: 32, step: 1, fixed: true } ]
}
var typeSteps = [ { value: "labels", label: "Labels" }, { value: "content", label: "Content" },
                  { value: "caption", label: "Caption" }, { value: "small", label: "Small" }, { value: "body", label: "Body" },
                  { value: "bodyLarge", label: "Body large" }, { value: "subtitle", label: "Subtitle" },
                  { value: "title", label: "Title" }, { value: "display", label: "Display" },
                  { value: "label", label: "Label" }, { value: "cardTitle", label: "Card title" },
                  { value: "cardMeta", label: "Card subtitle" }, { value: "rowTitle", label: "Row title" },
                  { value: "rowMeta", label: "Row subtitle" }, { value: "heading", label: "Heading" },
                  { value: "npTitle", label: "Now playing title" }, { value: "npArtist", label: "Now playing artist" },
                  { value: "barTitle", label: "Bar title" }, { value: "barArtist", label: "Bar artist" },
                  { value: "settingsLabel", label: "Settings label" }, { value: "pageTitle", label: "Page title" },
                  { value: "shelfTitle", label: "Shelf title" }, { value: "barTime", label: "Bar time" },
                  { value: "windowTitle", label: "Window title" }, { value: "placeholder", label: "Placeholder" },
                  { value: "account", label: "Account" }, { value: "sectionLabel", label: "Section label" } ]
var typeRoles = { labels: true, content: true }
function isTypeRole(step) { return typeRoles[step] === true }
var TYPE_STEP_OF = { card: "cardTitle", listRow: "rowTitle", playerBar: "barTitle", pageHeader: "heading", settingsRow: "settingsLabel" }
function typeStepOf(element) { return TYPE_STEP_OF[element] !== undefined ? TYPE_STEP_OF[element] : "body" }
var glyphStyles = [ { value: "line", label: "Line" }, { value: "heavy", label: "Heavy" }, { value: "solid", label: "Solid" } ]
var TYPE_ROWS = [
    { k: "typeRamp", l: "Type", kind: "local", options: typeSteps },
    { k: "typeRamp", path: ["$step", "size"], l: "Type size", kind: "slider", from: 6, to: 120, step: 1, when: "step" },
    { k: "typeRamp", path: ["$step", "line"], l: "Line height", kind: "slider", from: 0, to: 160, step: 1, when: "step" },
    { k: "typeRamp", path: ["$step", "weight"], l: "Type weight", kind: "select", number: true, when: "step",
      options: [ { value: "", label: "Default" } ].concat(weights) },
    { k: "typeRamp", path: ["$step", "tracking"], l: "Tracking", kind: "slider", from: -2, to: 4, step: 0.1, when: "step" },
    { k: "textCase", path: ["$step"], l: "Case", kind: "select", when: "role", options: [
        { value: "", label: "None" }, { value: "upper", label: "Upper" },
        { value: "smallcaps", label: "Small caps" }, { value: "title", label: "Title" } ] },
    { k: "typeRamp", path: ["$step", "case"], l: "Case", kind: "select", when: "step", options: [
        { value: "", label: "Default" }, { value: "none", label: "None" }, { value: "upper", label: "Upper" },
        { value: "smallcaps", label: "Small caps" }, { value: "title", label: "Title" } ] } ]
var curves = [ { value: "", label: "Default" }, { value: "outCubic", label: "Out cubic" }, { value: "outQuad", label: "Out quad" },
               { value: "inOutQuad", label: "In out quad" }, { value: "inOutCubic", label: "In out cubic" },
               { value: "outQuart", label: "Out quart" }, { value: "inOutQuart", label: "In out quart" },
               { value: "outExpo", label: "Out expo" }, { value: "outBack", label: "Out back" },
               { value: "linear", label: "Linear" }, { value: "bezier", label: "Custom" } ]
var MOTION_ROWS = [
    { k: "motion", path: ["fast"], l: "Hover time", kind: "slider", from: 0, to: 1000, step: 10, def: 120 },
    { k: "motion", path: ["move"], l: "Move time", kind: "slider", from: 0, to: 1000, step: 10, def: 180 },
    { k: "motion", path: ["swap"], l: "Swap time", kind: "slider", from: 0, to: 1000, step: 10, def: 300 },
    { k: "motion", path: ["toggle"], l: "Switch time", kind: "slider", from: 0, to: 1000, step: 10, def: 100 },
    { k: "motion", path: ["face"], l: "Face fade", kind: "slider", from: 0, to: 1000, step: 10, def: 0 },
    { k: "motion", path: ["curve"], l: "Curve", kind: "select", options: curves, custom: "Custom" },
    { k: "motion", path: ["curve"], l: "Curve points", kind: "bezier" },
    { k: "motion", path: ["faceCurve"], l: "Face curve", kind: "select", options: curves, custom: "Custom" },
    { k: "motion", path: ["faceCurve"], l: "Face curve points", kind: "bezier" },
    { k: "motion", path: ["fade"], l: "Show and hide", kind: "select", def: "fade", options: [
        { value: "fade", label: "Fade" }, { value: "cut", label: "Cut" } ] } ]

var opacityModes = [ { value: "opaque", label: "Opaque" }, { value: "master", label: "Master" },
                     { value: "custom", label: "Custom" } ]

var ELEMENTS = [
    { id: "theme", label: "Whole theme", parent: "", roles: [], keys: [
        { k: "font", l: "Font", kind: "font" },
        { k: "fontWeight", l: "Font weight", kind: "select", number: true, options: weights },
        { k: "cornerStyle", l: "Corners", kind: "select", options: [
            { value: "rounded", label: "Rounded" }, { value: "squared", label: "Squared" } ] },
        { k: "windowRadius", l: "Corner radius", kind: "slider", from: 0, to: 24, step: 1 },
        { k: "radii", path: ["small"], l: "Small corners", kind: "slider", from: 0, to: 32, step: 1, def: 2 },
        { k: "radii", path: ["medium"], l: "Medium corners", kind: "slider", from: 0, to: 32, step: 1, def: 4 },
        { k: "radii", path: ["large"], l: "Large corners", kind: "slider", from: 0, to: 32, step: 1, def: 8 },
        { k: "blur", l: "Blur", kind: "toggle" },
        { k: "focusRingWidth", l: "Focus ring width", kind: "slider", from: 1, to: 4, step: 1, def: 2 },
        { k: "focusRingOffset", l: "Focus ring gap", kind: "slider", from: -4, to: 6, step: 1, def: 1 },
        { k: "focusRingRadius", l: "Focus ring corners", kind: "slider", from: -1, to: 24, step: 1, def: -1 },
        { k: "tabularFigures", l: "Tabular figures", kind: "toggle" },
        { k: "opacityInherit", l: "Opacity inherits", kind: "toggle" },
        { k: "edgeMerge", l: "Merged edges", kind: "toggle" },
        { k: "headerGrid", l: "Ruled grid", kind: "toggle" } ].concat(TYPE_ROWS, MOTION_ROWS) },

    { id: "window", label: "Window", parent: "theme",
      roles: [ { r: "window", l: "Background" }, { r: "page", l: "Page" }, { r: "border", l: "Border" },
               { r: "windowBorder", l: "Window border" } ],
      keys: [ { k: "windowBorder", l: "Border", kind: "toggle" },
              { k: "windowBorderWidth", l: "Border width", kind: "slider", from: 1, to: 32, step: 1 },
              { k: "borderMaximized", l: "Border when maximised", kind: "toggle" },
              { k: "windowRadiusBottom", l: "Bottom corners", kind: "slider", from: -1, to: 24, step: 1 },
              { k: "pageCorners", l: "Page corners", kind: "select", options: [
                  { value: "none", label: "Square" }, { value: "bottom", label: "Bottom" },
                  { value: "all", label: "All" } ] },
              { k: "insets", sub: "page", l: "Page inset", kind: "inset" },
              { k: "insets", sub: "page", max: true, l: "Maximised inset", kind: "inset" },
              { k: "windowBorderFit", l: "Border fit", kind: "select", options: [
                  { value: "window", label: "Window" }, { value: "parts", label: "Parts" } ] },
              { k: "borderSides", l: "Side widths", kind: "toggle" },
              { k: "borderLeft", l: "Left width", kind: "slider", from: 0, to: 32, step: 1 },
              { k: "borderTop", l: "Top width", kind: "slider", from: 0, to: 32, step: 1 },
              { k: "borderRight", l: "Right width", kind: "slider", from: 0, to: 32, step: 1 },
              { k: "borderBottom", l: "Bottom width", kind: "slider", from: 0, to: 32, step: 1 },
              { k: "borderOuterWidth", l: "Outer line", kind: "slider", from: 0, to: 16, step: 1, def: 0 },
              { k: "borderInnerWidth", l: "Inner line", kind: "slider", from: 0, to: 16, step: 1, def: 0 },
              { k: "borderSoftOuter", l: "Soft outside", kind: "slider", from: 0, to: 32, step: 1, def: 0 },
              { k: "borderSoftInner", l: "Soft inside", kind: "slider", from: 0, to: 32, step: 1, def: 0 },
              { k: "borderSoftBands", l: "Soft between bands", kind: "slider", from: 0, to: 32, step: 1, def: 0 },
              { k: "borderSoftCurve", l: "Soft curve", kind: "select", options: [
                  { value: "linear", label: "Linear" }, { value: "smooth", label: "Smooth" }, { value: "glow", label: "Glow" } ] } ] },

    { id: "titleBar", label: "Title bar", parent: "window",
      roles: [ { r: "title", l: "Face" }, { r: "textOnTitle", l: "Text" }, { r: "titleGlyph", l: "Buttons" },
               { r: "titleGlyphHover", l: "Buttons hover" }, { r: "titleButton", l: "Button face" },
               { r: "titleButtonHover", l: "Button face hover" }, { r: "close", l: "Close" },
               { r: "closeHover", l: "Close hover" }, { r: "closeFace", l: "Close face" },
               { r: "closeFaceHover", l: "Close face hover" } ],
      keys: [ { k: "titleButtons", l: "Buttons", kind: "select", options: keyStyles },
              { k: "windowButtons", l: "Window buttons", kind: "select", options: keyStyles },
              { k: "windowButtonWords", path: ["minimize"], l: "Minimise word", kind: "word", placeholder: "minimise" },
              { k: "windowButtonWords", path: ["maximize"], l: "Maximise word", kind: "word", placeholder: "maximise" },
              { k: "windowButtonWords", path: ["restore"], l: "Restore word", kind: "word", placeholder: "restore" },
              { k: "windowButtonWords", path: ["close"], l: "Close word", kind: "word", placeholder: "close" },
              { k: "titleButtonSize", l: "Button size", kind: "slider", from: 0, to: 44, step: 1 },
              { k: "titleFontSize", l: "Title size", kind: "slider", from: 9, to: 20, step: 1 },
              { k: "titleFontWeight", l: "Title weight", kind: "select", number: true,
                options: [ { value: "0", label: "Default" } ].concat(weights) },
              { k: "borderTitle", l: "In the border", kind: "toggle" },
              { k: "borderTitleRim", l: "Rim in the border", kind: "slider", from: 0, to: 16, step: 1, def: 0 },
              { k: "borderTitleFade", l: "Fade in the border", kind: "toggle" },
              { k: "lockStyle", l: "Lock", kind: "select", options: [
                  { value: "glyph", label: "Glyph" }, { value: "button", label: "Title button" },
                  { value: "pill", label: "Pill" }, { value: "tab", label: "Tab" } ] },
              { k: "lockPlace", l: "Lock position", kind: "select", options: [
                  { value: "centre", label: "Top centre" }, { value: "title", label: "Title bar" },
                  { value: "left", label: "Top left" }, { value: "right", label: "Top right" } ] },
              { k: "insets", sub: "title", l: "Inset", kind: "inset" },
              { k: "insets", sub: "title", max: true, l: "Maximised inset", kind: "inset" } ] },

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
              { k: "insets", sub: "header", max: true, l: "Maximised inset", kind: "inset" },
              { k: "insets", sub: "input", l: "Field inset", kind: "inset" } ] },

    { id: "viewTabs", label: "View tabs", parent: "header",
      roles: [ { r: "chrome", l: "Track" }, { r: "tabFace", l: "Face" }, { r: "tabFaceHover", l: "Face hover" },
               { r: "tabFaceActive", l: "Active" }, { r: "textOnActive", l: "Active text" },
               { r: "tabLine", l: "Underline" }, { r: "segmentActive", l: "Segment" }, { r: "text", l: "Text" } ],
      keys: [ { k: "viewTabs", l: "Style", kind: "select", options: tabStyles },
              { k: "tabGap", l: "Gap", kind: "slider", from: 0, to: 16, step: 1 },
              { k: "tabSeparator", l: "Separator", kind: "select", options: separators },
              { k: "tabPad", path: ["left"], sides: ["left", "right"], l: "Label padding left", kind: "slider", from: -1, to: 32, step: 1, def: -1 },
              { k: "tabPad", path: ["right"], sides: ["left", "right"], l: "Label padding right", kind: "slider", from: -1, to: 32, step: 1, def: -1 },
              { k: "tabActiveWeight", l: "Chosen weight", kind: "select", number: true, options: activeWeights },
              { k: "tabHeight", l: "Height", kind: "slider", from: 16, to: 40, step: 1 },
              { k: "tabTrackPad", l: "Track padding", kind: "slider", from: 0, to: 12, step: 1 },
              { k: "underTabs", l: "Space below", kind: "slider", from: -1, to: 24, step: 0.5, def: -1 },
              { k: "wordRow", l: "Word row", kind: "slider", from: 0, to: 32, step: 1, def: 0 },
              { k: "tabLineHeight", l: "Underline height", kind: "slider", from: 1, to: 6, step: 1, def: 2 },
              { k: "tabLineInset", l: "Underline inset", kind: "slider", from: 0, to: 24, step: 1, def: 0 },
              { k: "tabLineRadius", l: "Underline corners", kind: "slider", from: 0, to: 3, step: 1, def: 0 },
              { k: "insets", sub: "tabs", l: "Inset", kind: "inset" },
              { k: "insets", sub: "tabs", max: true, l: "Maximised inset", kind: "inset" } ].concat(radiusRows("tab", "Corners")) },

    { id: "pageHeader", label: "Page header", parent: "window",
      roles: [ { r: "text", l: "Title" }, { r: "textDim", l: "Subtitle" }, { r: "highlight", l: "Highlight" } ],
      keys: [ { k: "insets", sub: "pageHeader", l: "Inset", kind: "inset" },
              { k: "pageHeaderHeight", l: "Tool row height", kind: "slider", from: 20, to: 80, step: 1, def: 40 },
              { k: "pageTitle", l: "Page titles", kind: "toggle" },
              { k: "capCentre", l: "Centre on capitals", kind: "select", options: [
                  { value: "none", label: "Off" }, { value: "caps", label: "Capitals" }, { value: "all", label: "All words" } ] },
              { k: "textAxis", l: "Text axis", kind: "slider", from: 0, to: 40, step: 1 },
              { k: "edgeColumns", path: ["0"], l: "Edge column 1", kind: "slider", from: 0, to: 120, step: 1 },
              { k: "edgeColumns", path: ["1"], l: "Edge column 2", kind: "slider", from: 0, to: 120, step: 1 },
              { k: "edgeColumns", path: ["2"], l: "Edge column 3", kind: "slider", from: 0, to: 120, step: 1 },
              { k: "pageTitle", path: ["fit"], l: "Title fit", kind: "select", options: [
                  { value: "air", label: "Air" }, { value: "caps", label: "Caps" } ] },
              { k: "pageTitle", path: ["gap"], l: "Letter gap", kind: "slider", from: 0, to: 40, step: 0.5 },
              { k: "windowHeading", path: ["fit"], l: "Heading fit", kind: "select", options: [
                  { value: "air", label: "Air" }, { value: "caps", label: "Caps" } ] },
              { k: "windowHeading", path: ["gap"], l: "Heading letter gap", kind: "slider", from: 0, to: 40, step: 0.5 },
              { k: "pageHeaderRule", l: "Rule", kind: "slider", from: 0, to: 8, step: 1, def: 0 },
              { k: "headingRule", l: "Heading rule", kind: "slider", from: 0, to: 4, step: 1, def: 0 },
              { k: "emptyText", path: ["place"], l: "Empty view", kind: "select", options: [
                  { value: "centre", label: "Centre" }, { value: "start", label: "Start" }, { value: "band", label: "Band" } ] },
              { k: "emptyText", path: ["ink"], l: "Empty view ink", kind: "select", options: [
                  { value: "text", label: "Text" }, { value: "textSoft", label: "Text soft" },
                  { value: "textDim", label: "Text dim" }, { value: "textFaint", label: "Text faint" },
                  { value: "accent", label: "Accent" }, { value: "highlight", label: "Highlight" },
                  { value: "link", label: "Link" } ] } ].concat(TYPE_ROWS) },

    { id: "chips", label: "Chips", parent: "pageHeader",
      roles: [ { r: "button", l: "Face" }, { r: "buttonActive", l: "Active" }, { r: "textOnActive", l: "Active text" },
               { r: "segmentActive", l: "Segment" } ],
      keys: [ { k: "chips", l: "Style", kind: "select", options: tabStyles },
              { k: "chipSeparator", l: "Separator", kind: "select", options: separators },
              { k: "overflowEdge", l: "Overflow edge", kind: "select", options: [
                  { value: "fade", label: "Fade" }, { value: "cut", label: "Cut" }, { value: "dither", label: "Dither" } ] },
              { k: "tabPad", path: ["left"], sides: ["left", "right"], l: "Label padding left", kind: "slider", from: -1, to: 32, step: 1, def: -1 },
              { k: "tabPad", path: ["right"], sides: ["left", "right"], l: "Label padding right", kind: "slider", from: -1, to: 32, step: 1, def: -1 } ].concat(radiusRows("chip", "Corners")) },

    { id: "card", label: "Card", parent: "window",
      roles: [ { r: "card", l: "Face" }, { r: "cardHover", l: "Face hover" }, { r: "cardPress", l: "Face press" }, { r: "cardSelected", l: "Playing face" }, { r: "cardSelectedHover", l: "Playing face hover" },
               { r: "border", l: "Border" },
               { r: "text", l: "Title" }, { r: "textDim", l: "Subtitle" }, { r: "textOnSelected", l: "Playing title" },
               { r: "textDimOnSelected", l: "Playing subtitle" }, { r: "textOverArt", l: "Text over art" },
               { r: "skeleton", l: "Loading" }, { r: "cardArt", l: "Art frame", part: "edge" },
               { r: "badge", l: "Duration badge" }, { r: "badgeInk", l: "Duration badge text" },
               { r: "mark", l: "Mark" }, { r: "markInk", l: "Mark text" }, { r: "newDot", l: "New upload dot" } ],
      keys: [ { k: "cardArtCorners", l: "Art corners", kind: "select", options: [
                  { value: "auto", label: "Auto" }, { value: "square", label: "Square" }, { value: "round", label: "Round" } ] },
              { k: "insets", sub: "cardArt", l: "Art inset", kind: "inset" },
              { k: "insets", sub: "cardText", l: "Text inset", kind: "inset" },
              { k: "cardGap", l: "Gap", kind: "slider", from: -1, to: 32, step: 1, def: -1 },
              { k: "badgePlace", l: "Badge place", kind: "select", options: [
                  { value: "right", label: "Right" }, { value: "left", label: "Left" }, { value: "caption", label: "Caption" } ] },
              { k: "badgeInset", l: "Badge inset", kind: "slider", from: 0, to: 16, step: 1, def: 4 },
              { k: "avatarShape", l: "Channel pictures", kind: "select", options: [
                  { value: "round", label: "Round" }, { value: "square", label: "Square" } ] },
              { k: "channelEdge", l: "Channel edge", kind: "slider", from: 0, to: 4, step: 1, def: 0 },
              { k: "newMark", l: "New upload", kind: "select", options: [
                  { value: "dot", label: "Dot" }, { value: "star", label: "*" } ] },
              { k: "spinner", l: "Waiting", kind: "select", options: [
                  { value: "arc", label: "Arc" }, { value: "text", label: "| / - \\" } ] },
              { k: "skeletonStyle", l: "Loading", kind: "select", options: [
                  { value: "shimmer", label: "Shimmer" }, { value: "pulse", label: "Pulse" }, { value: "still", label: "Still" } ] } ]
            .concat(radiusRows("card", "Corners"), radiusRows("badge", "Badge corners"), TYPE_ROWS) },

    { id: "listRow", label: "List row", parent: "window",
      roles: [ { r: "row", l: "Face" }, { r: "rowAlt", l: "Alternate face" }, { r: "hover", l: "Hover" }, { r: "hoverPress", l: "Hover press" }, { r: "selected", l: "Selected" }, { r: "selectedHover", l: "Selected hover" }, { r: "textOnSelected", l: "Selected text" }, { r: "textDimOnSelected", l: "Selected subtitle" },
               { r: "text", l: "Title" }, { r: "textDim", l: "Subtitle" }, { r: "highlight", l: "Highlight" } ],
      keys: [ { k: "insets", sub: "row", l: "Inset", kind: "inset" },
              { k: "rowEdge", l: "Edge sides", kind: "select", options: [
                  { value: "bottom", label: "Bottom" }, { value: "top", label: "Top" },
                  { value: "both", label: "Both" }, { value: "box", label: "Box" } ] },
              { k: "rowEdgeWidth", l: "Side width", kind: "slider", from: 1, to: 8, step: 1 },
              { k: "selectedWeight", l: "Playing weight", kind: "select", options: [
                  { value: "", label: "Default" }, { value: "regular", label: "Regular" },
                  { value: "medium", label: "Medium" }, { value: "bold", label: "Bold" } ] } ]
            .concat(radiusRows("row", "Corners"), TYPE_ROWS) },

    { id: "button", label: "Button", parent: "window",
      roles: [ { r: "button", l: "Face" }, { r: "buttonHover", l: "Hover" }, { r: "buttonPress", l: "Press" },
               { r: "buttonActive", l: "Active" }, { r: "buttonActiveHover", l: "Active hover" }, { r: "buttonDisabled", l: "Disabled" }, { r: "buttonFocus", l: "Focus" }, { r: "border", l: "Border" }, { r: "borderStrong", l: "Border hover" },
               { r: "textOnButton", l: "Text" }, { r: "textDimOnButton", l: "Subtitle" },
               { r: "primaryFace", l: "Primary" }, { r: "primaryFaceHover", l: "Primary hover" },
               { r: "primaryFacePress", l: "Primary press" }, { r: "primaryFaceFocus", l: "Primary focus" }, { r: "textOnPrimary", l: "Primary text" },
               { r: "iconFace", l: "Icon toggle" }, { r: "iconFaceHover", l: "Icon toggle hover" },
               { r: "iconFacePress", l: "Icon toggle press" }, { r: "iconFaceActive", l: "Icon toggle on" },
               { r: "iconFaceActiveHover", l: "Icon toggle on hover" }, { r: "iconFaceActivePress", l: "Icon toggle on press" },
               { r: "roundFace", l: "Round" }, { r: "roundFaceHover", l: "Round hover" },
               { r: "roundFacePress", l: "Round press" }, { r: "roundFaceDisabled", l: "Round disabled" }, { r: "roundFaceFocus", l: "Round focus" } ],
      keys: [ { k: "buttonHeight", l: "Height", kind: "slider", from: 16, to: 40, step: 1 },
              { k: "iconButtonSize", l: "Icon button size", kind: "slider", from: 18, to: 44, step: 1 },
              { k: "glyphSize", l: "Glyph size", kind: "slider", from: 8, to: 28, step: 1 },
              { k: "buttonPress", l: "Press", kind: "select", options: [
                  { value: "none", label: "None" }, { value: "face", label: "Face" }, { value: "sink", label: "Sink" } ] },
              { k: "buttonGap", l: "Gap", kind: "slider", from: 0, to: 16, step: 1 },
              { k: "toolButtons", l: "Page tools", kind: "select", options: keyStyles },
              { k: "pageActions", l: "Page actions", kind: "select", options: [
                  { value: "secondary", label: "Secondary" }, { value: "primary", label: "Primary" } ] },
              { k: "toggles", l: "Choice strips", kind: "select", options: tabStyles },
              { k: "pushButtons", l: "Buttons", kind: "select", options: [
                  { value: "framed", label: "Framed" }, { value: "link", label: "Links" } ] },
              { k: "wordDrag", l: "Word drag", kind: "select", options: [
                  { value: "vertical", label: "Up and down" }, { value: "horizontal", label: "Across" } ] },
              { k: "wordHover", l: "Word hover", kind: "select", options: [
                  { value: "none", label: "None" }, { value: "invert", label: "Invert" } ] },
              { k: "selects", l: "Dropdowns", kind: "select", options: [
                  { value: "box", label: "Box" }, { value: "word", label: "Word" } ] } ]
            .concat(radiusRows("button", "Corners"), radiusRows("iconButton", "Icon button corners")) },

    { id: "textInput", label: "Text input", parent: "header",
      roles: [ { r: "input", l: "Face" }, { r: "inputFocus", l: "Focus" }, { r: "inputDisabled", l: "Disabled" }, { r: "border", l: "Border" }, { r: "borderStrong", l: "Border focus" },
               { r: "text", l: "Text" }, { r: "textFaint", l: "Placeholder" },
               { r: "inputLine", l: "Line" }, { r: "inputFocusLine", l: "Focus line" },
               { r: "selection", l: "Selection" }, { r: "textOnSelection", l: "Selected text" } ],
      keys: [ { k: "inputFocus", l: "Focus style", kind: "select",
                options: [ { value: "edge", label: "Edge" }, { value: "underline", label: "Underline" }, { value: "ring", label: "Ring" } ] },
              { k: "searchFields", l: "Search fields", kind: "select", options: [
                  { value: "box", label: "Box" }, { value: "bare", label: "Bare" } ] },
              { k: "insets", sub: "input", l: "Inset", kind: "inset" } ].concat(radiusRows("input", "Corners")) },

    { id: "slider", label: "Slider", parent: "window",
      roles: [ { r: "sliderTrack", l: "Track" }, { r: "sliderFill", l: "Fill" }, { r: "sliderKnob", l: "Knob" } ],
      keys: [ { k: "sliderTrackHeight", l: "Track height", kind: "slider", from: 1, to: 16, step: 1 },
              { k: "sliderKnobSize", l: "Knob size", kind: "slider", from: 6, to: 24, step: 1 },
              { k: "sliderKnobShape", l: "Knob", kind: "select", options: knobShapes },
              { k: "sliderKnobAspect", l: "Knob aspect", kind: "slider", from: 0.2, to: 3, step: 0.05 },
              { k: "sliderTrackShape", l: "Track", kind: "select", options: knobShapes },
              { k: "sliderKnobInset", l: "Knob inset", kind: "slider", from: -1, to: 24, step: 0.5 } ] },

    { id: "toggle", label: "Toggle", parent: "window",
      roles: [ { r: "toggleOff", l: "Off" }, { r: "toggleOn", l: "On" }, { r: "toggleKnob", l: "Knob" },
               { r: "checkBox", l: "Box" }, { r: "checkBoxOn", l: "Box on" }, { r: "checkBoxDisabled", l: "Box disabled" }, { r: "checkMark", l: "Check" },
               { r: "checkBoxBorder", l: "Box edge" } ],
      keys: [ { k: "toggleStyle", l: "Style", kind: "select", options: [
                  { value: "switch", label: "Switch" }, { value: "checkbox", label: "Checkbox" } ] },
              { k: "toggleWidth", l: "Width", kind: "slider", from: 20, to: 72, step: 1 },
              { k: "toggleHeight", l: "Height", kind: "slider", from: 12, to: 40, step: 1 },
              { k: "toggleKnobShape", l: "Knob", kind: "select", options: knobShapes },
              { k: "checkboxRadius", l: "Box corners", kind: "slider", from: 0, to: 12, step: 1 },
              { k: "checkboxBorder", l: "Box edge", kind: "slider", from: 0, to: 4, step: 1 },
              { k: "checkWeight", l: "Check weight", kind: "slider", from: 1, to: 4, step: 0.5 },
              { k: "toggleTrackHeight", l: "Track height", kind: "slider", from: 0, to: 40, step: 1, def: 0 },
              { k: "toggleKnobSize", l: "Knob size", kind: "slider", from: 0, to: 40, step: 1, def: 0 } ] },

    { id: "scrollbar", label: "Scrollbar", parent: "window",
      roles: [ { r: "scrollbar", l: "Face" }, { r: "scrollbarTrack", l: "Track" }, { r: "scrollbarThumb", l: "Thumb" } ],
      keys: [ { k: "scrollbars", l: "Style", kind: "select", options: [
                  { value: "bar", label: "Bar" }, { value: "slider", label: "Slider" }, { value: "block", label: "Block" } ] },
              { k: "scrollbarWidth", l: "Width", kind: "slider", from: 0, to: 32, step: 1 },
              { k: "scrollbarGrip", l: "Grip", kind: "select", options: [
                  { value: "none", label: "None" }, { value: "lines", label: "Lines" } ] },
              { k: "insets", sub: "scrollbar", l: "Inset", kind: "inset" },
              { k: "insets", sub: "scrollbar", max: true, l: "Maximised inset", kind: "inset" } ] },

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
              { k: "insets", sub: "player", l: "Inset", kind: "inset" },
              { k: "insets", sub: "player", max: true, l: "Maximised inset", kind: "inset" },
              { k: "insets", sub: "miniPlayer", l: "Mini inset", kind: "inset" } ]
            .concat(radiusRows("playerFloat", "Floating corners"), TYPE_ROWS) },

    { id: "scrub", label: "Player bar · Scrub", parent: "playerBar",
      roles: [ { r: "scrubber", l: "Fill" }, { r: "scrubberTrack", l: "Track" }, { r: "scrubberKnob", l: "Knob" } ],
      keys: [ { k: "scrubberShape", l: "Shape", kind: "select", options: knobShapes },
              { k: "scrubberHover", l: "Hover", kind: "select", options: [
                  { value: "grow", label: "Grow" }, { value: "still", label: "Still" } ] },
              { k: "scrubberKnobSize", l: "Knob size", kind: "slider", from: 0, to: 24, step: 1 },
              { k: "scrubberKnobShape", l: "Knob", kind: "select", options: knobShapes },
              { k: "scrubberKnobAspect", l: "Knob aspect", kind: "slider", from: 0.2, to: 3, step: 0.05 },
              { k: "scrubberKnobInset", l: "Knob inset", kind: "slider", from: -1, to: 24, step: 0.5 } ] },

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
              { k: "pageTabGap", l: "Page tab gap", kind: "slider", from: -1, to: 16, step: 1, def: -1 },
              { k: "insets", sub: "panel", l: "Inset", kind: "inset" },
              { k: "insets", sub: "panel", max: true, l: "Maximised inset", kind: "inset" },
              { k: "insets", sub: "pageTabs", l: "Page tabs inset", kind: "inset" } ] },

    { id: "menu", label: "Menu", parent: "window",
      roles: [ { r: "menu", l: "Face" }, { r: "hover", l: "Hover" }, { r: "text", l: "Text" }, { r: "textDim", l: "Text dim" },
               { r: "menuRule", l: "Separator" }, { r: "menuSkeleton", l: "Loading" } ],
      keys: [ { k: "menuBlur", l: "Blur", kind: "toggle" },
              { k: "menuRows", l: "Entries", kind: "select", options: [
                  { value: "plain", label: "Plain" }, { value: "list", label: "List" } ] },
              { k: "menuRules", l: "Entry rules", kind: "toggle" },
              { k: "hoverStyle", l: "Hover", kind: "select", options: [
                  { value: "fill", label: "Fill" }, { value: "marker", label: "Marker" } ] },
              { k: "hoverMarker", l: "Marker", kind: "word", placeholder: ">" },
              { k: "menuRowHeight", l: "Entry height", kind: "slider", from: 20, to: 48, step: 1, def: 28 },
              { k: "insets", sub: "menu", l: "Inset", kind: "inset" } ]
            .concat(radiusRows("menu", "Corners"), radiusRows("menuItem", "Entry corners"), radiusRows("popover", "Popover corners")) },

    { id: "dialog", label: "Dialog", parent: "window",
      roles: [ { r: "dialog", l: "Face" }, { r: "border", l: "Border" }, { r: "text", l: "Text" }, { r: "scrim", l: "Scrim" } ],
      keys: [ { k: "insets", sub: "dialog", l: "Inset", kind: "inset" },
              { k: "insets", sub: "tool", l: "Tool window inset", kind: "inset" } ].concat(radiusRows("dialog", "Corners")) },

    { id: "toast", label: "Toast", parent: "window",
      roles: [ { r: "toast", l: "Face" }, { r: "text", l: "Text" } ],
      keys: [ { k: "toastFade", l: "Fade", kind: "toggle" },
              { k: "volumeToast", l: "Volume", kind: "select", options: [
                  { value: "percent", label: "Percent" }, { value: "meter", label: "Meter" } ] },
              { k: "insets", sub: "toast", l: "Inset", kind: "inset" } ].concat(radiusRows("toast", "Corners")) },

    { id: "tooltip", label: "Tooltip", parent: "window",
      roles: [ { r: "tooltip", l: "Face" }, { r: "text", l: "Text" } ],
      keys: [ { k: "insets", sub: "tooltip", l: "Inset", kind: "inset" } ].concat(radiusRows("tooltip", "Corners")) },

    { id: "settingsRow", label: "Settings row", parent: "window",
      roles: [ { r: "settingsRow", l: "Face" }, { r: "hover", l: "Hover" } ],
      keys: [ { k: "insets", sub: "settings", l: "Inset", kind: "inset" },
              { k: "insets", sub: "settingsHover", l: "Face inset", kind: "inset" },
              { k: "insets", sub: "settingsSection", l: "Section inset", kind: "inset" } ]
            .concat(radiusRows("settingsRow", "Corners"), TYPE_ROWS) },

    { id: "settingsTree", label: "Settings tree", parent: "window",
      roles: [ { r: "panel", l: "Face" }, { r: "tabFace", l: "Entry" }, { r: "tabFaceHover", l: "Entry hover" },
               { r: "tabFaceActive", l: "Open entry" }, { r: "selected", l: "Selected" }, { r: "hover", l: "Hover" },
               { r: "tabLine", l: "Underline" }, { r: "text", l: "Text" } ],
      keys: [ { k: "pageTabs", l: "Entries", kind: "select", options: tabStyles },
              { k: "pageTabGap", l: "Entry gap", kind: "slider", from: -1, to: 16, step: 1, def: -1 },
              { k: "insets", sub: "settingsTree", l: "Inset", kind: "inset" },
              { k: "insets", sub: "settingsTreeChild", l: "Group entry inset", kind: "inset" },
              { k: "insets", sub: "settingsTreeChildText", l: "Group words inset", kind: "inset" } ].concat(radiusRows("tab", "Corners")) },

    { id: "lyrics", label: "Lyrics", parent: "window",
      roles: [ { r: "lyricCurrent", l: "Current line" }, { r: "lyricRest", l: "Other lines" }, { r: "textOverArt", l: "Text over art" } ],
      keys: [ { k: "npText", l: "Words over art", kind: "select", options: [
                  { value: "art", label: "On the art" }, { value: "plate", label: "On a plate" } ] } ] },

    { id: "mediaFilter", label: "Media filter", parent: "theme", roles: [], keys: [] },
    { id: "glyphs", label: "Glyphs", parent: "theme", roles: [],
      keys: [ { k: "glyphStyle", whole: "default", path: ["default"], l: "Style", kind: "select", options: glyphStyles },
              { k: "glyphStyle", whole: "default", path: ["transport"], l: "Transport style", kind: "select", options: glyphStyles },
              { k: "glyphStyle", whole: "default", path: ["window"], l: "Window key style", kind: "select", options: glyphStyles },
              { k: "glyphStyle", whole: "default", path: ["title"], l: "Title key style", kind: "select", options: glyphStyles },
              { k: "glyphStyle", whole: "default", path: ["bar"], l: "Bar key style", kind: "select", options: glyphStyles },
              { k: "glyphStyle", whole: "default", path: ["layout"], l: "Layout key style", kind: "select", options: glyphStyles },
              { k: "glyphSize", l: "Size", kind: "slider", from: 8, to: 28, step: 1 },
              { k: "marks", path: ["caret"], l: "Caret sign", kind: "word", placeholder: "▾" },
              { k: "marks", path: ["open"], l: "Open sign", kind: "word", placeholder: "▾" },
              { k: "marks", path: ["closed"], l: "Closed sign", kind: "word", placeholder: "▸" },
              { k: "marks", path: ["forward"], l: "Forward sign", kind: "word", placeholder: "›" },
              { k: "marks", path: ["back"], l: "Back sign", kind: "word", placeholder: "‹" },
              { k: "marks", path: ["check"], l: "Tick sign", kind: "word", placeholder: "✓" },
              { k: "marks", path: ["undo"], l: "Undo sign", kind: "word", placeholder: "↶" },
              { k: "marks", path: ["redo"], l: "Redo sign", kind: "word", placeholder: "↷" },
              { k: "marks", path: ["more"], l: "More sign", kind: "word", placeholder: "⋯" },
              { k: "marks", path: ["shown"], l: "Shown sign", kind: "word", placeholder: "◉" },
              { k: "marks", path: ["hidden"], l: "Hidden sign", kind: "word", placeholder: "◎" },
              { k: "marks", path: ["ascending"], l: "Ascending sign", kind: "word", placeholder: "↑" },
              { k: "marks", path: ["descending"], l: "Descending sign", kind: "word", placeholder: "↓" } ] },

    { id: "transparency", label: "Transparency", parent: "theme", roles: [],
      keys: [ { k: "glassContrast", l: "Glass contrast", kind: "slider", from: -2, to: 2, step: 0.05 },
              { k: "glassSaturation", l: "Glass saturation", kind: "slider", from: 0, to: 2, step: 0.05 },
              { k: "videoOpacityMode", l: "Video", kind: "select", options: opacityModes },
              { k: "videoOpacity", l: "Video opacity", kind: "slider", from: 0, to: 1, step: 0.05 },
              { k: "visualizerOpacityMode", l: "Visualizer", kind: "select", options: opacityModes },
              { k: "visualizerOpacity", l: "Visualizer opacity", kind: "slider", from: 0, to: 1, step: 0.05 } ] }
]

var EDGED = [ "toggleOff", "toggleOn", "sliderTrack", "sliderKnob", "volumeTrack", "volumeKnob", "hover", "hoverPress",
              "selected", "selectedHover", "settingsRow", "mark", "row", "rowAlt", "card", "cardArt", "input", "inputFocus",
              "toast", "primaryFace" ]
var SHADOWED = [ "Surface.Card", "Surface.Menu", "Surface.Tooltip", "Surface.Dialog", "Surface.Chrome", "Surface.Player" ]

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
function chain(id) {
    var out = [], e = byId(id)
    while (e) { out.push(e.id); e = e.parent ? byId(e.parent) : null }
    return out
}

var ROLE_LABELS = {
    window: "Window", page: "Page", title: "Title bar", chrome: "Header", player: "Player bar",
    card: "Card", cardSelected: "Card selected", cardHover: "Card hover", cardPress: "Card press", cardSelectedHover: "Card selected hover", button: "Button", input: "Text input", inputDisabled: "Text input disabled", hover: "Hover",
    buttonHover: "Button hover", buttonPress: "Button press", buttonActive: "Button active", buttonActiveHover: "Button active hover",
    closeFace: "Close face", closeFaceHover: "Close face hover", titleButton: "Title bar button",
    titleButtonHover: "Title bar button hover", tabFace: "Tab face", tabFaceHover: "Tab face hover",
    tabFacePress: "Tab face press", tabFaceActive: "Tab face on", tabFaceActiveHover: "Tab face on hover", tabFaceActivePress: "Tab face on press", tabFaceFocus: "Tab face focus", roundFace: "Round button",
    roundFaceHover: "Round button hover", roundFacePress: "Round button press", roundFaceDisabled: "Round button disabled", roundFaceFocus: "Round button focus", primaryFace: "Primary button",
    primaryFaceHover: "Primary button hover", primaryFacePress: "Primary button press", primaryFaceFocus: "Primary button focus",
    textOnPrimary: "Text on primary button", iconFace: "Icon toggle", iconFaceHover: "Icon toggle hover",
    iconFacePress: "Icon toggle press", iconFaceActive: "Icon toggle on", iconFaceActiveHover: "Icon toggle on hover", iconFaceActivePress: "Icon toggle on press", selected: "Selected", selectedHover: "Selected hover", hoverPress: "Hover press", sliderTrack: "Slider track",
    sliderFill: "Slider fill", sliderKnob: "Slider knob", volumeTrack: "Volume track",
    volumeFill: "Volume fill", volumeKnob: "Volume knob", toggleOff: "Toggle off", toggleOn: "Toggle on",
    toggleKnob: "Toggle knob", checkBox: "Checkbox", checkBoxOn: "Checkbox on", checkBoxDisabled: "Checkbox disabled",
    checkBoxBorder: "Checkbox edge", scrollbar: "Scrollbar", scrollbarTrack: "Scrollbar track",
    scrollbarThumb: "Scrollbar thumb", scrubber: "Scrubber", scrubberTrack: "Scrubber track",
    scrubberKnob: "Scrubber knob", panel: "Panel", panelHeader: "Panel header", dialog: "Dialog",
    menu: "Menu", toast: "Toast", tooltip: "Tooltip", skeleton: "Loading bars", menuSkeleton: "Menu skeleton", accent: "Accent",
    accentHover: "Accent hover", accentPress: "Accent press", tabLine: "Tab underline", border: "Border", borderStrong: "Strong border",
    windowBorder: "Window border", text: "Text", textSoft: "Text soft", textDim: "Text dim",
    textFaint: "Text faint", textOverArt: "Text over art", control: "Controls", controlOff: "Controls off",
    controlHover: "Controls hover", textOnAccent: "Text on accent", textOnSelected: "Text on selected", textDimOnSelected: "Text dim on selected", textOnButton: "Text on button", textDimOnButton: "Text dim on button",
    textOnActive: "Text on active", textOnTitle: "Text on title bar", close: "Close",
    closeHover: "Close hover", titleGlyph: "Title bar glyphs", titleGlyphHover: "Title bar glyphs hover",
    highlight: "Highlight", checkMark: "Check mark", row: "Row", rowAlt: "Row alternate", settingsRow: "Settings row",
    badge: "Duration badge", badgeInk: "Duration badge text", mark: "Mark", markInk: "Mark text",
    newDot: "New upload dot", link: "Link", lyricCurrent: "Lyrics, current line", lyricRest: "Lyrics", graph: "Graph", danger: "Danger"
}
function roleLabel(r) { return ROLE_LABELS[r] !== undefined ? ROLE_LABELS[r] : r }

var BACKGROUND_ROWS = [ { k: "background", l: "Background", kind: "background" } ].concat(
    Bg.EXTRAS.map(function (e) { return { k: "background", l: e.l, kind: "bgextra", extra: e } }))
