#pragma once
// The settings keys of a theme, by part: the store's, the generators' normaliser's and
// scripts/theme-tables.py's one list. Size and behaviour are app settings (isAppPart).

// live appearance keys (the slice a theme selection copies into settings)
[[maybe_unused]] static const char* kAppearanceKeys[] = {
    "hoverOpacity", "miniHoverOpacity", "fadeMode", "miniFadeMode",
    "videoOpacityMode", "videoOpacity", "visualizerOpacityMode", "visualizerOpacity",
    "opacity", "opacityInherit",
    "glassContrast", "glassSaturation", "glassHoverDelay", "hoverFadeMs",
    "menuBlur", "blur", "cornerStyle",
    "font", "uiScale", "fontScale", "fontWeight", "titleFontSize", "titleFontWeight",
    "spacingScale", "controlScale", "artScale", "barScale",
    "windowRadius", "windowBorder", "windowBorderWidth",
    "header", "pageCorners", "windowBorderFit", "headerGroup",
    "borderSides", "borderLeft", "borderTop", "borderRight", "borderBottom", "borderOuterWidth", "borderInnerWidth", "borderSoftOuter", "borderSoftInner", "borderSoftBands", "borderSoftCurve", "borderTitle", "borderTitleRim", "borderTitleFade", "windowShape", "windowFrame", "borderMaximized", "windowRadiusBottom",
    "background",
    "viewTabs", "chips", "pageTabs", "toggles", "tabGap", "pageTabGap", "tabHeight", "tabTrackPad", "rowEdge", "rowEdgeWidth", "tabPad", "pageHeaderHeight", "buttonGap", "inputSelects", "buttonHeight", "iconButtonSize", "titleButtonSize", "glyphSize", "buttonPress",
    "sliderTrackHeight", "sliderKnobSize", "sliderKnobShape", "sliderKnobAspect", "sliderTrackShape", "volumeTrackHeight", "volumeKnobSize", "volumeKnobAspect", "volumeKnobShape", "volumeTrackShape", "volumeKnobInset", "sliderKnobInset", "scrollbars", "scrollbarGrip", "scrollbarWidth", "skeletonStyle", "scrubberShape", "scrubberHover", "scrubberKnobSize", "scrubberKnobShape", "scrubberKnobAspect", "scrubberKnobInset", "toggleWidth", "toggleHeight", "toggleKnobShape", "toggleStyle", "checkboxRadius", "checkboxBorder", "checkWeight",
    "titleButtons", "toolButtons", "transportButtons", "lockStyle", "lockPlace", "popupFrame", "cardArtCorners", "insets",
    "glyphs",
    "barMain", "barNp", "barMini", "barTransition", "barSwapMs",
    "backMain", "backNp", "backMini", "barResize", "floatInset", "floatOffset",
    "splash", "startSound",
};

// The parts of a look. Every key in kAppearanceKeys belongs to exactly one
// part, and the palette is another, so applying one part leaves the others
// alone.
[[maybe_unused]] static const char* kWindowKeys[] = {
    "cornerStyle", "windowRadius", "windowBorder", "windowBorderWidth",
    "header", "pageCorners", "windowBorderFit", "headerGroup",
    "borderSides", "borderLeft", "borderTop", "borderRight", "borderBottom", "borderOuterWidth", "borderInnerWidth", "borderSoftOuter", "borderSoftInner", "borderSoftBands", "borderSoftCurve", "borderTitle", "borderTitleRim", "borderTitleFade", "windowShape", "windowFrame", "borderMaximized", "windowRadiusBottom",
};
[[maybe_unused]] static const char* kTypeKeys[] = {
    "font", "fontWeight", "titleFontSize", "titleFontWeight",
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
[[maybe_unused]] static const char* kControlsKeys[] = { "viewTabs", "chips", "pageTabs", "toggles", "tabGap", "pageTabGap", "tabHeight", "tabTrackPad", "rowEdge", "rowEdgeWidth", "tabPad", "pageHeaderHeight", "buttonGap",
                                      "inputSelects", "buttonPress", "cardArtCorners", "buttonHeight", "iconButtonSize", "titleButtonSize", "glyphSize", "titleButtons", "toolButtons",
                                      "transportButtons", "lockStyle", "lockPlace", "popupFrame", "sliderTrackHeight", "sliderKnobSize", "sliderKnobShape", "sliderKnobAspect", "volumeTrackHeight", "volumeKnobSize", "volumeKnobAspect", "volumeKnobShape", "volumeTrackShape", "volumeKnobInset",
                                      "sliderTrackShape", "sliderKnobInset", "scrollbars", "scrollbarGrip", "scrollbarWidth", "skeletonStyle", "scrubberShape", "scrubberHover", "scrubberKnobSize", "scrubberKnobShape", "scrubberKnobAspect", "scrubberKnobInset", "toggleWidth", "toggleHeight", "toggleKnobShape", "toggleStyle", "checkboxRadius", "checkboxBorder", "checkWeight" };
// How far in a surface's content sits from its edge, per structure, four
// sides each: `insets` is an object keyed by structure, with the defaults in
// Theme. The card's are here too.
[[maybe_unused]] static const char* kInsetsKeys[] = { "insets" };
// What an icon is drawn from, per glyph name: an object in the table's own
// shape ({vb, ink, fill, sw, paths}), and a name it lacks draws the built-in
// in Theme.qml. Its own part because a set of icons travels on its own.
[[maybe_unused]] static const char* kGlyphsKeys[] = { "glyphs" };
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
