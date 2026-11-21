#include "LegacyThemes.h"
#include "ThemeFormat.h"

#include <QJsonArray>

using ThemeFormat::kThemeVersion;
using ThemeFormat::opacityJson;

static QJsonObject jpal(std::initializer_list<QPair<QString, QString>> kv) {
    QJsonObject o;
    for (const auto& p : kv) o.insert(p.first, p.second);
    return o;
}

QJsonObject defaultSettingsJson() {
    return QJsonObject{
        {"hoverOpacity", 0.3}, {"miniHoverOpacity", 0.3},
        {"fadeMode", "off"}, {"miniFadeMode", "off"},
        {"videoOpacityMode", "opaque"}, {"videoOpacity", 1.0},
        {"visualizerOpacityMode", "opaque"}, {"visualizerOpacity", 1.0},
        {"opacityScale", 1.0}, {"opacity", opacityJson(0.65)}, {"opacityInherit", false},
        {"glassBlur", "off"}, {"glassContrast", 1.0}, {"glassSaturation", 1.0},
        {"glassHoverDelay", 0}, {"hoverFadeMs", 180}, {"menuBlur", false},
        {"cornerStyle", "rounded"}, {"header", "stacked"},
        {"windowRadius", 4}, {"pageCorners", "none"}, {"windowBorderFit", "window"}, {"headerGroup", "separate"},
        {"borderSides", false}, {"borderLeft", 1}, {"borderTop", 1}, {"borderRight", 1}, {"borderBottom", 1},
        {"borderOuterWidth", 0}, {"borderInnerWidth", 0}, {"borderSoftOuter", 0}, {"borderSoftInner", 0}, {"borderSoftBands", 0}, {"borderSoftCurve", "smooth"}, {"borderTitle", false}, {"borderTitleRim", 0}, {"borderTitleFade", false}, {"windowShape", QJsonObject{}}, {"windowFrame", QJsonObject{}}, {"borderMaximized", false},
        {"windowRadiusBottom", -1},
        {"windowBorder", false}, {"windowBorderWidth", 1},
        {"font", "Red Hat Display"}, {"uiScale", 1}, {"fontScale", 1},
        {"spacingScale", 1}, {"controlScale", 1}, {"artScale", 1}, {"barScale", 1},
        {"fontWeight", 400}, {"titleFontSize", 12}, {"titleFontWeight", 0},
        {"viewTabs", "filled"}, {"chips", "pill"}, {"pageTabs", "underline"}, {"toggles", "segment"},
        {"tabGap", 2}, {"pageTabGap", -1}, {"tabHeight", 22}, {"tabTrackPad", 4}, {"rowEdge", "bottom"}, {"rowEdgeWidth", 1}, {"tabPad", -1}, {"pageHeaderHeight", 40}, {"buttonGap", 2}, {"inputSelects", false}, {"buttonHeight", 22}, {"iconButtonSize", 26}, {"titleButtonSize", 0}, {"glyphSize", 14}, {"buttonPress", "none"},
        {"sliderTrackHeight", 4}, {"sliderKnobSize", 12}, {"sliderKnobShape", "round"}, {"sliderKnobAspect", 1}, {"volumeTrackHeight", 0}, {"volumeKnobSize", 0}, {"volumeKnobAspect", 0}, {"volumeKnobShape", ""}, {"volumeTrackShape", ""}, {"volumeKnobInset", -1}, {"sliderTrackShape", "round"}, {"scrollbars", "bar"}, {"scrollbarGrip", "none"}, {"scrollbarWidth", 0}, {"skeletonStyle", "shimmer"}, {"scrubberShape", "round"}, {"scrubberHover", "grow"}, {"scrubberKnobSize", 0}, {"scrubberKnobShape", "round"}, {"scrubberKnobAspect", 1},
        {"toggleWidth", 36}, {"toggleHeight", 20}, {"toggleKnobShape", "round"}, {"toggleStyle", "switch"}, {"checkboxRadius", 2}, {"checkboxBorder", 1}, {"checkWeight", 2.5},
        {"titleButtons", "bare"}, {"toolButtons", "bare"}, {"transportButtons", "bare"},
        {"lockStyle", "glyph"}, {"lockPlace", "centre"}, {"popupFrame", "card"},
        {"cardArtCorners", "auto"}, {"insets", QJsonObject{}}, {"glyphs", QJsonObject{}},
        // Every theme lever needs a default here (background is a part of
        // its own, the knob insets are in Controls), or picking a built-in
        // keeps whatever the last theme had. -1 on the insets is "auto", the
        // knob-size derivation Theme.qml does.
        {"background", QJsonObject{{"type", "none"}}},
        {"sliderKnobInset", -1}, {"scrubberKnobInset", -1},
        {"barMain", "rows"}, {"barNp", "centre"}, {"barMini", "rows"}, {"barTransition", "rise"},
        {"barSwapMs", 300},
        {"backMain", "surface"}, {"backNp", "none"}, {"backMini", "surface"},
        {"centreScrub", "auto"}, {"barResize", "ease"},
        {"floatInset", 10}, {"floatOffset", 0},
        // melo's own splash and sound
        {"splash", QJsonObject{}}, {"startSound", QJsonObject{}},
    };
}

static QJsonObject merged(const QJsonObject& base, const QJsonObject& over) {
    QJsonObject out = base;
    for (auto it = over.begin(); it != over.end(); ++it) out.insert(it.key(), it.value());
    return out;
}

// The transparency schemes (Solid, Glass, Transparent) are their own preset
// kind, so a theme switches between them in one click and the chip names the
// current one. A menu is opaque on Solid and 65% over a blur otherwise;
// `menuOpacity` is not a setting but is written into the opacity map
// (withMenuOpacity for built-ins, applyPreset for presets).
QJsonObject schemeSolid() {
    return {{"opacityScale", 1.0}, {"glassBlur", "off"},
            {"fadeMode", "off"}, {"miniFadeMode", "off"},
            {"menuOpacity", 1.0}, {"menuBlur", "off"}};
}
QJsonObject schemeGlass() {
    return {{"opacityScale", 0.35}, {"glassBlur", "focus"},
            {"fadeMode", "focus"}, {"miniFadeMode", "focus"},
            {"menuOpacity", 0.65}, {"menuBlur", "on"}};
}
QJsonObject schemeTransparent() {
    return {{"opacityScale", 0.75}, {"glassBlur", "off"},
            {"fadeMode", "focus"}, {"miniFadeMode", "focus"},
            {"menuOpacity", 0.65}, {"menuBlur", "on"}};
}
// `menuOpacity` into the opacity map, where a menu reads it
static QJsonObject withMenuOpacity(QJsonObject settings) {
    if (!settings.contains(QStringLiteral("menuOpacity"))) return settings;
    QJsonObject op = settings.value(QStringLiteral("opacity")).toObject();
    op[QStringLiteral("menu")] = settings.value(QStringLiteral("menuOpacity")).toDouble();
    settings[QStringLiteral("opacity")] = op;
    settings.remove(QStringLiteral("menuOpacity"));
    return settings;
}

// A built-in's "systemaccent:#x" accent as a tint of that colour, accent and
// accentHover following it; accentHover at alpha 0xdd.
static QJsonObject withDesktopTint(QJsonObject theme) {
    QJsonObject pal = theme["palette"].toObject();
    const QString accent = pal["accent"].toString();
    if (!accent.startsWith(QLatin1String("systemaccent:"))) return theme;
    const QString fb = accent.mid(13);
    const QString id = QStringLiteral("desktop");
    const QJsonObject ref{{"id", id}, {"l", 0}, {"c", 1}, {"h", 0}};
    pal["accent"] = QJsonObject{{"colour", fb}, {"tint", ref}};
    if (pal["accentHover"].toString().startsWith(QLatin1String("systemaccent")))
        pal["accentHover"] = QJsonObject{{"colour", QStringLiteral("#dd") + fb.mid(1)}, {"tint", ref}};
    theme["palette"] = pal;
    theme["tints"] = QJsonArray{QJsonObject{{"id", id}, {"name", "Desktop accent"}, {"colour", accent}}};
    return theme;
}

QList<QJsonObject> legacyBuiltIns() {
    const QJsonObject defs = defaultSettingsJson();
    // A built-in carries every part, melo's defaults under its own scheme,
    // so picking one is a whole reset.
    // the see-through ones' visualizer follows the master
    const QJsonObject masterVis{{"visualizerOpacityMode", "master"}};
    const QJsonObject glassy = merged(merged(defs, schemeGlass()), masterVis);
    const QJsonObject solid = merged(defs, schemeSolid());
    const QJsonObject transparent = merged(merged(defs, schemeTransparent()), masterVis);
    const QJsonObject lightDefs{{"fontWeight", 500}};

    const QJsonObject darkPalette = jpal({
        {"window", "#0f0f0f"}, {"chrome", "#151515"}, {"player", "#1a1a1a"},
        {"panel", "#151515"}, {"dialog", "#1a1a1a"}, {"menu", "#222222"},
        {"card", "#1a1a1a"}, {"button", "#222222"}, {"hover", "#333333"},
        {"selected", "#333333"}, {"toast", "#222222"}, {"scrollbar", "#333333"},
        {"tooltip", "#222222"}, {"text", "#e0e0e0"}, {"textSoft", "#aaaaaa"},
        {"textDim", "#888888"}, {"textFaint", "#666666"}, {"accent", "systemaccent:#cc3333"},
        {"accentHover", "systemaccent:#dd4444"}, {"border", "#2a2a2a"}, {"borderStrong", "#444444"},
        {"highlight", "#e05252"}});
    const QJsonObject lightPalette = jpal({
        {"window", "#f5f5f5"}, {"chrome", "#ebebeb"}, {"player", "#e0e0e0"},
        {"panel", "#ebebeb"}, {"dialog", "#e0e0e0"}, {"menu", "#d6d6d6"},
        {"card", "#e0e0e0"}, {"button", "#d6d6d6"}, {"hover", "#c8c8c8"},
        {"selected", "#c8c8c8"}, {"toast", "#d6d6d6"}, {"scrollbar", "#c8c8c8"},
        {"tooltip", "#d6d6d6"}, {"text", "#1a1a1a"}, {"textSoft", "#666666"},
        {"textDim", "#555555"}, {"textFaint", "#888888"}, {"accent", "systemaccent:#cc3333"},
        {"accentHover", "systemaccent:#b82a2a"}, {"border", "#d0d0d0"}, {"borderStrong", "#b0b0b0"}});
    // The OS's colours: every value is a sentinel resolved in applyPalette()
    // from QGuiApplication::palette(), which the platform theme fills from the
    // desktop (kdeglobals on Plasma, the portal elsewhere), so this theme
    // follows light/dark without storing a colour. Derivations: systemRole().
    const QJsonObject systemPalette = jpal({
        {"window", "system:window"}, {"chrome", "system:base"}, {"player", "system:elevated"},
        {"panel", "system:base"}, {"dialog", "system:elevated"}, {"menu", "system:overlay"},
        {"card", "system:elevated"}, {"button", "system:overlay"}, {"hover", "system:hover"},
        {"selected", "system:selected"}, {"toast", "system:overlay"}, {"scrollbar", "system:hover"},
        {"tooltip", "system:overlay"}, {"text", "system:text"}, {"textSoft", "system:textSoft"},
        {"textDim", "system:textDim"}, {"textFaint", "system:textFaint"}, {"accent", "system:accent"},
        {"accentHover", "system:accentHover"}, {"border", "system:border"}, {"borderStrong", "system:borderStrong"}});
    const QJsonObject midnightPalette = jpal({
        {"window", "#0a1018"}, {"chrome", "#0e1520"}, {"player", "#131c28"},
        {"panel", "#0e1520"}, {"dialog", "#131c28"}, {"menu", "#1a2535"},
        {"card", "#131c28"}, {"button", "#1a2535"}, {"hover", "#283848"},
        {"selected", "#283848"}, {"toast", "#1a2535"}, {"scrollbar", "#283848"},
        {"tooltip", "#1a2535"}, {"text", "#d8e0ec"}, {"textSoft", "#99a5b4"},
        {"textDim", "#7a8899"}, {"textFaint", "#566070"}, {"accent", "#4a9eff"},
        {"accentHover", "#6ab0ff"}, {"border", "#1e2a3a"}, {"borderStrong", "#334466"},
        {"textOnAccent", "#0a1018"}});
    const QJsonObject lightBluePalette = jpal({
        {"window", "#eef2f8"}, {"chrome", "#e4eaf2"}, {"player", "#d8e0ec"},
        {"panel", "#e4eaf2"}, {"dialog", "#d8e0ec"}, {"menu", "#ccd6e4"},
        {"card", "#d8e0ec"}, {"button", "#ccd6e4"}, {"hover", "#b8c8dc"},
        {"selected", "#b8c8dc"}, {"toast", "#ccd6e4"}, {"scrollbar", "#b8c8dc"},
        {"tooltip", "#ccd6e4"}, {"text", "#1a2030"}, {"textSoft", "#607080"},
        {"textDim", "#506070"}, {"textFaint", "#8090a0"}, {"accent", "#2870cc"},
        {"accentHover", "#1e5caa"}, {"border", "#c0cce0"}, {"borderStrong", "#a0b4cc"},
        {"highlight", "#1e5caa"}});

    // the see-through built-ins keep their words legible with an outline on
    // the text ink: adaptive, so it is the words' own inverse on any palette
    auto outlined = [](const QJsonObject& palette) {
        QJsonObject pal = palette;
        const QJsonValue tv = pal["text"];
        QJsonObject text = tv.isObject() ? tv.toObject() : QJsonObject{{"colour", tv.toString()}};
        text["effect"] = QJsonObject{{"kind", "outline"}, {"size", 1.0}, {"soft", 0.0},
                                     {"dx", 0.0}, {"dy", 0.0}, {"opacity", 0.75},
                                     {"colour", QJsonObject{{"source", "adaptive"}}}};
        pal["text"] = text;
        return pal;
    };
    auto mk = [](const QString& id, const QString& name, const QJsonObject& palette,
                 const QJsonObject& settings) {
        // as the last format before the role tree drew them: a state follows the generic hover
        return withDesktopTint(QJsonObject{{"version", ThemeFormat::kRoleTreeVersion - 1}, {"id", id}, {"name", name},
                           {"palette", palette},
                           // the scheme's master, folded into the map it has to
                           // reach — see ThemeFormat::foldOpacityScale
                           {"settings", ThemeFormat::foldOpacityScale(withMenuOpacity(settings))},
                           {"builtIn", true}});
    };

    return {
        // Follows the desktop. First in the list because people look for it
        // by name. Solid, like the desktop it follows, and the default a fresh
        // install starts on, so first run does not open see-through.
        mk("system", "System", systemPalette, solid),
        // dark glassy
        mk("dark-default", "Dark Glass", darkPalette, glassy),
        mk("midnight-blue", "Midnight Blue", midnightPalette,
           merged(glassy, {{"opacityScale", 0.5}})),
        mk("midnight-stars", "Midnight Stars", midnightPalette,
           merged(glassy, {
               {"opacityScale", 0.5}, {"opacity", opacityJson(0.85)},
               {"background", QJsonObject{
                   {"type", "starfield"}, {"opacity", 0.35}, {"blur", 11},
                   {"scale", 1}, {"positionX", 0}, {"positionY", 0},
                   {"perModePosition", false}, {"behindWindow", false},
                   {"showInMini", true}, {"preserveInMini", true}, {"miniPositionY", 0.1},
                   {"options", QJsonObject{
                       {"colors", "#56b0c2,#4a9eff,#4daa5c"},
                       {"count", 140}, {"layers", 2},
                       {"speed", 1}, {"amplitude", 25}}}}}})),
        mk("rose", "Rose", jpal({
        {"window", "#150a10"}, {"chrome", "#1c0e15"}, {"player", "#22141c"},
        {"panel", "#1c0e15"}, {"dialog", "#22141c"}, {"menu", "#2e1a24"},
        {"card", "#22141c"}, {"button", "#2e1a24"}, {"hover", "#402838"},
        {"selected", "#402838"}, {"toast", "#2e1a24"}, {"scrollbar", "#402838"},
        {"tooltip", "#2e1a24"}, {"text", "#ece0e4"}, {"textSoft", "#b4909a"},
        {"textDim", "#99808a"}, {"textFaint", "#705060"}, {"accent", "#e06088"},
        {"accentHover", "#e880a0"}, {"border", "#301a24"}, {"borderStrong", "#503040"},
        {"textOnAccent", "#150a10"}}),
           merged(glassy, {{"opacityScale", 0.5}})),
        // dark solid
        mk("dark-solid", "Dark", darkPalette, solid),
        mk("oled-black", "OLED Black", jpal({
        {"window", "#000000"}, {"chrome", "#080808"}, {"player", "#0e0e0e"},
        {"panel", "#080808"}, {"dialog", "#0e0e0e"}, {"menu", "#161616"},
        {"card", "#0e0e0e"}, {"button", "#161616"}, {"hover", "#222222"},
        {"selected", "#222222"}, {"toast", "#161616"}, {"scrollbar", "#222222"},
        {"tooltip", "#161616"}, {"text", "#e0e0e0"}, {"textSoft", "#999999"},
        {"textDim", "#777777"}, {"textFaint", "#555555"}, {"accent", "#cc3333"},
        {"accentHover", "#dd4444"}, {"border", "#1a1a1a"}, {"borderStrong", "#333333"},
        {"highlight", "#e05252"}}),
           solid),
        mk("charcoal", "Charcoal", jpal({
        {"window", "#1c1a18"}, {"chrome", "#222018"}, {"player", "#2a2820"},
        {"panel", "#222018"}, {"dialog", "#2a2820"}, {"menu", "#343028"},
        {"card", "#2a2820"}, {"button", "#343028"}, {"hover", "#443e34"},
        {"selected", "#443e34"}, {"toast", "#343028"}, {"scrollbar", "#443e34"},
        {"tooltip", "#343028"}, {"text", "#d8d0c8"}, {"textSoft", "#a89888"},
        {"textDim", "#908880"}, {"textFaint", "#686058"}, {"accent", "#e07838"},
        {"accentHover", "#e89050"}, {"border", "#302c24"}, {"borderStrong", "#504838"},
        {"textOnAccent", "#1c1a18"}}),
           solid),
        mk("forest", "Forest", jpal({
        {"window", "#0c120c"}, {"chrome", "#101810"}, {"player", "#162016"},
        {"panel", "#101810"}, {"dialog", "#162016"}, {"menu", "#1e2a1e"},
        {"card", "#162016"}, {"button", "#1e2a1e"}, {"hover", "#2c3c2c"},
        {"selected", "#2c3c2c"}, {"toast", "#1e2a1e"}, {"scrollbar", "#2c3c2c"},
        {"tooltip", "#1e2a1e"}, {"text", "#d8e4d8"}, {"textSoft", "#98b090"},
        {"textDim", "#80987a"}, {"textFaint", "#58705a"}, {"accent", "#4daa5c"},
        {"accentHover", "#60c070"}, {"border", "#1e2c1e"}, {"borderStrong", "#385038"},
        {"textOnAccent", "#0c120c"}}),
           solid),
        // dark transparent
        mk("dark-transparent", "Dark Transparent", outlined(darkPalette), transparent),
        mk("midnight-transparent", "Blue Transparent", outlined(midnightPalette), transparent),
        // light
        mk("light", "Light", lightPalette, merged(solid, lightDefs)),
        mk("light-blue", "Light Blue", lightBluePalette, merged(solid, lightDefs)),
        mk("light-glass", "Light Glass", lightPalette,
           merged(merged(glassy, {{"opacityScale", 0.5}}), lightDefs)),
        mk("light-blue-glass", "Light Blue Glass", lightBluePalette,
           merged(merged(glassy, {{"opacityScale", 0.5}}), lightDefs)),
        mk("light-transparent", "Light Transparent", outlined(lightPalette),
           merged(transparent, lightDefs)),
    };
}
