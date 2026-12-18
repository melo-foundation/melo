#pragma once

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
    "focusRingWidth", "focusRingOffset", "focusRingRadius",
    "glyphs", "glyphStyle", "marks",
    "barMain", "barNp", "barMini", "barTransition", "barSwapMs",
    "backMain", "backNp", "backMini", "barResize", "floatInset", "floatOffset",
    "splash", "startSound",
};

[[maybe_unused]] static const char* kUnsetKeys[] = { "radii", "motion", "typeRamp", "textCase", "tabularFigures", "inputFocus", "focusRingWidth", "focusRingOffset", "focusRingRadius", "splash", "startSound", "pageActions", "pushButtons", "selects", "menuRows", "menuRules", "emptyText", "overflowEdge", "wordHover", "wordDrag", "searchFields", "npText", "hoverStyle", "hoverMarker", "toastFade", "volumeToast", "avatarShape", "channelEdge", "headingRule", "newMark", "spinner", "toggleTrackHeight", "toggleKnobSize", "menuRowHeight", "selectedWeight", "tabLineHeight", "tabLineInset", "tabLineRadius",
                                                    "tabSeparator", "chipSeparator", "tabActiveWeight", "underTabs", "wordRow", "windowButtons", "windowButtonWords",
                                                    "cardGap", "edgeMerge", "mediaFilter", "mediaFilterArt", "mediaFilterChannels", "mediaFilterVideo", "mediaFilterVisualizer", "badgePlace", "badgeInset", "pageHeaderRule", "pageTitle", "windowHeading", "headerGrid", "capCentre", "edgeColumns", "textAxis", "glyphStyle", "marks" };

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
[[maybe_unused]] static const char* kControlsKeys[] = { "viewTabs", "chips", "pageTabs", "toggles", "tabGap", "tabSeparator", "chipSeparator", "tabActiveWeight", "pageTabGap", "tabHeight", "tabTrackPad", "underTabs", "wordRow", "rowEdge", "rowEdgeWidth", "tabPad", "pageHeaderHeight", "buttonGap", "cardGap", "edgeMerge", "mediaFilter", "mediaFilterArt", "mediaFilterChannels", "mediaFilterVideo", "mediaFilterVisualizer", "badgePlace", "badgeInset", "pageHeaderRule", "pageTitle", "windowHeading", "headerGrid", "capCentre", "edgeColumns", "textAxis",
                                      "inputSelects", "inputFocus", "buttonPress", "cardArtCorners", "buttonHeight", "iconButtonSize", "titleButtonSize", "glyphSize", "titleButtons", "windowButtons", "windowButtonWords", "toolButtons",
                                      "transportButtons", "pageActions", "pushButtons", "selects", "menuRows", "menuRules", "emptyText", "overflowEdge", "wordHover", "wordDrag", "searchFields", "npText", "hoverStyle", "hoverMarker", "toastFade", "volumeToast", "avatarShape", "channelEdge", "headingRule", "newMark", "spinner", "lockStyle", "lockPlace", "popupFrame", "sliderTrackHeight", "sliderKnobSize", "sliderKnobShape", "sliderKnobAspect", "volumeTrackHeight", "volumeKnobSize", "volumeKnobAspect", "volumeKnobShape", "volumeTrackShape", "volumeKnobInset",
                                      "sliderTrackShape", "sliderKnobInset", "scrollbars", "scrollbarGrip", "scrollbarWidth", "skeletonStyle", "scrubberShape", "scrubberHover", "scrubberKnobSize", "scrubberKnobShape", "scrubberKnobAspect", "scrubberKnobInset", "toggleWidth", "toggleHeight", "toggleKnobShape", "toggleStyle", "checkboxRadius", "checkboxBorder", "checkWeight", "focusRingWidth", "focusRingOffset", "focusRingRadius", "motion", "toggleTrackHeight", "toggleKnobSize", "menuRowHeight", "selectedWeight", "tabLineHeight", "tabLineInset", "tabLineRadius" };
[[maybe_unused]] static const char* kInsetsKeys[] = { "insets" };
[[maybe_unused]] static const char* kGlyphsKeys[] = { "glyphs", "glyphStyle", "marks" };
[[maybe_unused]] static const char* kPlayerKeys[] = { "barMain", "barNp", "barMini", "barTransition",
                                     "backMain", "backNp", "backMini", "barResize", "barSwapMs",
                                     "floatInset", "floatOffset" };
[[maybe_unused]] static const char* kBackgroundKeys[] = { "background" };
[[maybe_unused]] static const char* kStartupKeys[] = { "splash", "startSound" };
[[maybe_unused]] static const char* kSizeKeys[] = {
    "uiScale", "fontScale", "spacingScale", "controlScale", "artScale", "barScale",
};

[[maybe_unused]] static const char* kBorderKeys[] = {
    "windowBorder", "windowBorderWidth", "borderSides", "borderLeft", "borderTop", "borderRight", "borderBottom",
    "borderOuterWidth", "borderInnerWidth", "borderSoftOuter", "borderSoftInner", "borderSoftBands", "borderSoftCurve",
    "windowFrame", "borderMaximized", "rowEdge", "rowEdgeWidth", "checkboxBorder",
};

[[maybe_unused]] static const char* kThemeParts[] = {
    "palette", "window", "type", "surfaces", "transparency", "behaviour", "size", "background", "controls", "glyphs", "player", "insets", "startup",
};
