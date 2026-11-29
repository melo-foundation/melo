#pragma once
// The settings keys of a theme, by part: the store's and the generators' normaliser's
// one list. Size and behaviour are app settings (isAppPart).

// live appearance keys (the slice a theme selection copies into settings)
[[maybe_unused]] static const char* kAppearanceKeys[] = {
    "hoverOpacity", "miniHoverOpacity", "fadeMode", "miniFadeMode",
    "videoOpacityMode", "videoOpacity", "visualizerOpacityMode", "visualizerOpacity",
    "opacity", "opacityInherit",
    "glassContrast", "glassSaturation", "glassHoverDelay", "hoverFadeMs", "motion",
    "menuBlur", "blur", "cornerStyle", "radii",
    "font", "uiScale", "fontScale", "fontWeight", "titleFontSize", "titleFontWeight", "typeRamp", "textCase", "tabularFigures",
    "spacingScale", "controlScale", "artScale", "barScale",
    "windowRadius", "windowBorder", "windowBorderWidth",
    "header", "pageCorners", "windowBorderFit", "headerGroup",
    "borderSides", "borderLeft", "borderTop", "borderRight", "borderBottom", "borderOuterWidth", "borderInnerWidth", "borderSoftOuter", "borderSoftInner", "borderSoftBands", "borderSoftCurve", "borderTitle", "borderTitleRim", "borderTitleFade", "windowShape", "windowFrame", "borderMaximized", "windowRadiusBottom",
    "background",
    "viewTabs", "chips", "pageTabs", "toggles", "tabGap", "tabSeparator", "chipSeparator", "tabActiveWeight", "pageTabGap", "tabHeight", "tabTrackPad", "underTabs", "wordRow", "rowEdge", "rowEdgeWidth", "tabPad", "pageHeaderHeight", "buttonGap", "cardGap", "edgeMerge", "mediaFilter", "mediaFilterArt", "mediaFilterChannels", "mediaFilterVideo", "mediaFilterVisualizer", "badgePlace", "badgeInset", "pageHeaderRule", "pageTitle", "windowHeading", "headerGrid", "capCentre", "edgeColumns", "textAxis", "inputSelects", "inputFocus", "buttonHeight", "iconButtonSize", "titleButtonSize", "glyphSize", "buttonPress",
    "sliderTrackHeight", "sliderKnobSize", "sliderKnobShape", "sliderKnobAspect", "sliderTrackShape", "volumeTrackHeight", "volumeKnobSize", "volumeKnobAspect", "volumeKnobShape", "volumeTrackShape", "volumeKnobInset", "sliderKnobInset", "scrollbars", "scrollbarGrip", "scrollbarWidth", "skeletonStyle", "scrubberShape", "scrubberHover", "scrubberKnobSize", "scrubberKnobShape", "scrubberKnobAspect", "scrubberKnobInset", "toggleWidth", "toggleHeight", "toggleKnobShape", "toggleStyle", "checkboxRadius", "checkboxBorder", "checkWeight",
    "toggleTrackHeight", "toggleKnobSize", "menuRowHeight", "selectedWeight", "tabLineHeight", "tabLineInset", "tabLineRadius",
    "titleButtons", "windowButtons", "windowButtonWords", "toolButtons", "transportButtons", "pageActions", "pushButtons", "selects", "menuRows", "menuRules", "emptyText", "overflowEdge", "wordHover", "wordDrag", "searchFields", "npText", "hoverStyle", "hoverMarker", "toastFade", "volumeToast", "avatarShape", "channelEdge", "headingRule", "newMark", "spinner", "lockStyle", "lockPlace", "popupFrame", "cardArtCorners", "insets",
    "focusRingWidth", "focusRingOffset",
    "glyphs", "glyphStyle", "marks",
    "barMain", "barNp", "barMini", "barTransition", "barSwapMs",
    "backMain", "backNp", "backMini", "barResize", "floatInset", "floatOffset",
    "splash", "startSound",
};

// appearance keys a built-in leaves unset: their defaults live in Theme.qml (the startup
// part: melo's own splash and sound), so a theme without them keeps its tile key
[[maybe_unused]] static const char* kUnsetKeys[] = { "radii", "motion", "typeRamp", "textCase", "tabularFigures", "inputFocus", "focusRingWidth", "focusRingOffset", "splash", "startSound", "pageActions", "pushButtons", "selects", "menuRows", "menuRules", "emptyText", "overflowEdge", "wordHover", "wordDrag", "searchFields", "npText", "hoverStyle", "hoverMarker", "toastFade", "volumeToast", "avatarShape", "channelEdge", "headingRule", "newMark", "spinner", "toggleTrackHeight", "toggleKnobSize", "menuRowHeight", "selectedWeight", "tabLineHeight", "tabLineInset", "tabLineRadius",
                                                    "tabSeparator", "chipSeparator", "tabActiveWeight", "underTabs", "wordRow", "windowButtons", "windowButtonWords",
                                                    "cardGap", "edgeMerge", "mediaFilter", "mediaFilterArt", "mediaFilterChannels", "mediaFilterVideo", "mediaFilterVisualizer", "badgePlace", "badgeInset", "pageHeaderRule", "pageTitle", "windowHeading", "headerGrid", "capCentre", "edgeColumns", "textAxis", "glyphStyle", "marks" };

// The parts of a look. Every key in kAppearanceKeys belongs to exactly one
// part, and the palette is another, so applying one part leaves the others
// alone.
[[maybe_unused]] static const char* kWindowKeys[] = {
    "cornerStyle", "radii", "windowRadius", "windowBorder", "windowBorderWidth",
    "header", "pageCorners", "windowBorderFit", "headerGroup",
    "borderSides", "borderLeft", "borderTop", "borderRight", "borderBottom", "borderOuterWidth", "borderInnerWidth", "borderSoftOuter", "borderSoftInner", "borderSoftBands", "borderSoftCurve", "borderTitle", "borderTitleRim", "borderTitleFade", "windowShape", "windowFrame", "borderMaximized", "windowRadiusBottom",
};
[[maybe_unused]] static const char* kTypeKeys[] = {
    "font", "fontWeight", "titleFontSize", "titleFontWeight", "typeRamp", "textCase", "tabularFigures",
};
[[maybe_unused]] static const char* kSurfacesKeys[] = { "opacity", "opacityInherit" };
[[maybe_unused]] static const char* kTransparencyKeys[] = {
    "blur", "glassContrast", "glassSaturation", "menuBlur",
    "videoOpacityMode", "videoOpacity", "visualizerOpacityMode", "visualizerOpacity",
};
[[maybe_unused]] static const char* kBehaviourKeys[] = {
    "fadeMode", "miniFadeMode", "hoverOpacity", "miniHoverOpacity",
    "glassHoverDelay", "hoverFadeMs",
};
// How a strip draws its selected one: the header's view tabs, the chips
// on the home and library pages, the page tabs of the settings window and
// the queue panel. Each takes filled, pill or underline.
[[maybe_unused]] static const char* kControlsKeys[] = { "viewTabs", "chips", "pageTabs", "toggles", "tabGap", "tabSeparator", "chipSeparator", "tabActiveWeight", "pageTabGap", "tabHeight", "tabTrackPad", "underTabs", "wordRow", "rowEdge", "rowEdgeWidth", "tabPad", "pageHeaderHeight", "buttonGap", "cardGap", "edgeMerge", "mediaFilter", "mediaFilterArt", "mediaFilterChannels", "mediaFilterVideo", "mediaFilterVisualizer", "badgePlace", "badgeInset", "pageHeaderRule", "pageTitle", "windowHeading", "headerGrid", "capCentre", "edgeColumns", "textAxis",
                                      "inputSelects", "inputFocus", "buttonPress", "cardArtCorners", "buttonHeight", "iconButtonSize", "titleButtonSize", "glyphSize", "titleButtons", "windowButtons", "windowButtonWords", "toolButtons",
                                      "transportButtons", "pageActions", "pushButtons", "selects", "menuRows", "menuRules", "emptyText", "overflowEdge", "wordHover", "wordDrag", "searchFields", "npText", "hoverStyle", "hoverMarker", "toastFade", "volumeToast", "avatarShape", "channelEdge", "headingRule", "newMark", "spinner", "lockStyle", "lockPlace", "popupFrame", "sliderTrackHeight", "sliderKnobSize", "sliderKnobShape", "sliderKnobAspect", "volumeTrackHeight", "volumeKnobSize", "volumeKnobAspect", "volumeKnobShape", "volumeTrackShape", "volumeKnobInset",
                                      "sliderTrackShape", "sliderKnobInset", "scrollbars", "scrollbarGrip", "scrollbarWidth", "skeletonStyle", "scrubberShape", "scrubberHover", "scrubberKnobSize", "scrubberKnobShape", "scrubberKnobAspect", "scrubberKnobInset", "toggleWidth", "toggleHeight", "toggleKnobShape", "toggleStyle", "checkboxRadius", "checkboxBorder", "checkWeight", "focusRingWidth", "focusRingOffset", "motion", "toggleTrackHeight", "toggleKnobSize", "menuRowHeight", "selectedWeight", "tabLineHeight", "tabLineInset", "tabLineRadius" };
// How far in a surface's content sits from its edge, per structure, four
// sides each: `insets` is an object keyed by structure, with the defaults in
// Theme. The card's are here too.
[[maybe_unused]] static const char* kInsetsKeys[] = { "insets" };
// What an icon is drawn from, per glyph name: an object in the table's own
// shape ({vb, ink, fill, sw, paths}), and a name it lacks draws the built-in
// in Theme.qml. Its own part because a set of icons travels on its own.
[[maybe_unused]] static const char* kGlyphsKeys[] = { "glyphs", "glyphStyle", "marks" };
// The player: the layout and the backing each place gets, how the two bars
// swap.
[[maybe_unused]] static const char* kPlayerKeys[] = { "barMain", "barNp", "barMini", "barTransition",
                                     "backMain", "backNp", "backMini", "barResize", "barSwapMs",
                                     "floatInset", "floatOffset" };
[[maybe_unused]] static const char* kBackgroundKeys[] = { "background" };
// What a launch shows and plays before the window: the splash and the startup
// sound, files carried with the theme (docs/theme-format.md, startup).
[[maybe_unused]] static const char* kStartupKeys[] = { "splash", "startSound" };
// How big everything is. Its own part because it is the one people change
// first and change often, and because "compact" is a choice about size, not
// about how the window is painted.
[[maybe_unused]] static const char* kSizeKeys[] = {
    "uiScale", "fontScale", "spacingScale", "controlScale", "artScale", "barScale",
};

// Borders: the window's frame and the elements' edges, taken and put back on
// their own; a slice across window and controls, not a part of the format
[[maybe_unused]] static const char* kBorderKeys[] = {
    "windowBorder", "windowBorderWidth", "borderSides", "borderLeft", "borderTop", "borderRight", "borderBottom",
    "borderOuterWidth", "borderInnerWidth", "borderSoftOuter", "borderSoftInner", "borderSoftBands", "borderSoftCurve",
    "windowFrame", "borderMaximized", "rowEdge", "rowEdgeWidth", "checkboxBorder",
};

// the parts a theme is made of, in the order the strip shows them
[[maybe_unused]] static const char* kThemeParts[] = {
    "palette", "window", "type", "surfaces", "transparency", "behaviour", "size", "background", "controls", "glyphs", "player", "insets", "startup",
};
