#include "ThemeStore.h"
#include "../plugins/PluginJsGuard.h"
#include "ThemeFormat.h"
#include "ThemeAssets.h"
#include "PictureBake.h"
#include "jsvalue.h"
using ThemeFormat::kThemeVersion;
using ThemeFormat::opacityJson;
#include <QColor>
#include "SettingsStore.h"
#include "paths.h"

#include <QDateTime>
#include <QElapsedTimer>
#include <QCryptographicHash>
#include <QTimer>
#include <QDir>
#include <QFile>
#include <QUrl>
#include <QGuiApplication>
#include <QJsonArray>
#include <QJsonDocument>
#include <QPalette>
#include <QStyleHints>
#include <QEvent>
#include <QSaveFile>
#include <QFontDatabase>
#include <QImageReader>
#include <QSet>
#include <QStandardPaths>
#include <functional>
#include <optional>

// an undo step around an entry point; the ones it calls add none
struct EditStep {
    ThemeStore* s;
    explicit EditStep(ThemeStore* st) : s(st) { if (s->editDepth_++ == 0) s->pushUndo(); }
    ~EditStep() { --s->editDepth_; }
};

// ---- theme format: roles ------------------------------------------------
//
// A palette entry is a role. Each surface is named for the one thing it
// paints (ThemeFormat::surfaceRoles()) and draws through Surface.qml, so
// blends and adaptive fills work on all of them; plus ink (text textSoft
// textDim textFaint textOverArt), lines (border borderStrong), accent (accent
// accentHover) and status (danger).
//
// A surface entry is a colour string, or an object when it is more than one:
//   "#151515"
//   { "colour": "#151515", "blend": "multiply" }
//   { "source": "adaptive", "amounts": { "hue": 0, "lum": -1, "sat": 0, "opacity": 1 } }
//
// Opacity lives in settings.opacity (one number per surface role), not the
// palette, so one palette serves the solid, glass and transparent built-ins.
// settings.opacityScale is folded into every role not floating over content
// (panel, dialog, menu, toast, tooltip keep theirs; ThemeFormat::
// foldOpacityScale). The transparency schemes are presets over opacityScale
// + glassBlur + fadeMode.
//
// A user file older than kThemeMinVersion is not loaded or imported.

static QJsonObject jpal(std::initializer_list<QPair<QString, QString>> kv) {
    QJsonObject o;
    for (const auto& p : kv) o.insert(p.first, p.second);
    return o;
}

static QJsonObject defaultSettingsJson() {
    return QJsonObject{
        {"hoverOpacity", 0.3}, {"miniHoverOpacity", 0.3},
        {"fadeMode", "off"}, {"miniFadeMode", "off"},
        {"videoOpacityMode", "opaque"}, {"videoOpacity", 1.0},
        {"visualizerOpacityMode", "opaque"}, {"visualizerOpacity", 1.0},
        {"opacityScale", 1.0}, {"opacity", opacityJson(0.65)},
        {"glassBlur", "off"}, {"glassContrast", 1.0}, {"glassSaturation", 1.0},
        {"glassHoverDelay", 0}, {"hoverFadeMs", 180}, {"menuBlur", "off"},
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
static QJsonObject schemeSolid() {
    return {{"opacityScale", 1.0}, {"glassBlur", "off"},
            {"fadeMode", "off"}, {"miniFadeMode", "off"},
            {"menuOpacity", 1.0}, {"menuBlur", "off"}};
}
static QJsonObject schemeGlass() {
    return {{"opacityScale", 0.35}, {"glassBlur", "focus"},
            {"fadeMode", "focus"}, {"miniFadeMode", "focus"},
            {"menuOpacity", 0.65}, {"menuBlur", "on"}};
}
static QJsonObject schemeTransparent() {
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

static QList<QJsonObject> builtInThemes() {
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
        return withDesktopTint(QJsonObject{{"version", kThemeVersion}, {"id", id}, {"name", name},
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

// live appearance keys (the slice a theme selection copies into settings)
static const char* kAppearanceKeys[] = {
    "hoverOpacity", "miniHoverOpacity", "fadeMode", "miniFadeMode",
    "videoOpacityMode", "videoOpacity", "visualizerOpacityMode", "visualizerOpacity",
    "opacityScale", "opacity",
    "glassBlur", "glassContrast", "glassSaturation", "glassHoverDelay", "hoverFadeMs",
    "menuBlur", "cornerStyle",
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
    "barMain", "barNp", "barMini", "barTransition", "centreScrub", "barSwapMs",
    "backMain", "backNp", "backMini", "barResize", "floatInset", "floatOffset",
};

// The parts of a look. Every key in kAppearanceKeys belongs to exactly one
// part, and the palette is another, so applying one part leaves the others
// alone. scheme spans transparency and behaviour keys; it is applied and
// matched on its own without being a part.
static const char* kWindowKeys[] = {
    "cornerStyle", "windowRadius", "windowBorder", "windowBorderWidth",
    "header", "pageCorners", "windowBorderFit", "headerGroup",
    "borderSides", "borderLeft", "borderTop", "borderRight", "borderBottom", "borderOuterWidth", "borderInnerWidth", "borderSoftOuter", "borderSoftInner", "borderSoftBands", "borderSoftCurve", "borderTitle", "borderTitleRim", "borderTitleFade", "windowShape", "windowFrame", "borderMaximized", "windowRadiusBottom",
};
static const char* kTypeKeys[] = {
    "font", "fontWeight", "titleFontSize", "titleFontWeight",
};
static const char* kSurfacesKeys[] = { "opacity" };
static const char* kTransparencyKeys[] = {
    "opacityScale", "glassBlur", "glassContrast", "glassSaturation", "menuBlur",
    "videoOpacityMode", "videoOpacity", "visualizerOpacityMode", "visualizerOpacity",
};
static const char* kBehaviourKeys[] = {
    "fadeMode", "miniFadeMode", "hoverOpacity", "miniHoverOpacity",
    "glassHoverDelay", "hoverFadeMs",
};
// How a strip draws its selected one: the header's view tabs, the chips
// on the home and library pages, the page tabs of the settings window and
// the queue panel. Each takes filled, pill or underline.
static const char* kControlsKeys[] = { "viewTabs", "chips", "pageTabs", "toggles", "tabGap", "pageTabGap", "tabHeight", "tabTrackPad", "rowEdge", "rowEdgeWidth", "tabPad", "pageHeaderHeight", "buttonGap",
                                      "inputSelects", "buttonPress", "cardArtCorners", "buttonHeight", "iconButtonSize", "titleButtonSize", "glyphSize", "titleButtons", "toolButtons",
                                      "transportButtons", "lockStyle", "lockPlace", "popupFrame", "sliderTrackHeight", "sliderKnobSize", "sliderKnobShape", "sliderKnobAspect", "volumeTrackHeight", "volumeKnobSize", "volumeKnobAspect", "volumeKnobShape", "volumeTrackShape", "volumeKnobInset",
                                      "sliderTrackShape", "sliderKnobInset", "scrollbars", "scrollbarGrip", "scrollbarWidth", "skeletonStyle", "scrubberShape", "scrubberHover", "scrubberKnobSize", "scrubberKnobShape", "scrubberKnobAspect", "scrubberKnobInset", "toggleWidth", "toggleHeight", "toggleKnobShape", "toggleStyle", "checkboxRadius", "checkboxBorder", "checkWeight" };
// How far in a surface's content sits from its edge, per structure, four
// sides each: `insets` is an object keyed by structure, with the defaults in
// Theme. The card's are here too.
static const char* kInsetsKeys[] = { "insets" };
// What an icon is drawn from, per glyph name: an object in the table's own
// shape ({vb, ink, fill, sw, paths}), and a name it lacks draws the built-in
// in Theme.qml. Its own part because a set of icons travels on its own.
static const char* kGlyphsKeys[] = { "glyphs" };
// The player: the layout and the backing each place gets, how the two bars
// swap, where centre puts its scrub bar.
static const char* kPlayerKeys[] = { "barMain", "barNp", "barMini", "barTransition", "centreScrub",
                                     "backMain", "backNp", "backMini", "barResize", "barSwapMs",
                                     "floatInset", "floatOffset" };
static const char* kSchemeKeys[] = { "opacityScale", "glassBlur", "fadeMode", "miniFadeMode", "menuBlur" };
static const char* kBackgroundKeys[] = { "background" };
// How big everything is. Its own part because it is the one people change
// first and change often, and because "compact" is a choice about size, not
// about how the window is painted.
static const char* kSizeKeys[] = {
    "uiScale", "fontScale", "spacingScale", "controlScale", "artScale", "barScale",
};

static QStringList keysFor(const QString& kind) {
    QStringList out;
    auto take = [&out](auto& arr) { for (const char* k : arr) out << QLatin1String(k); };
    if (kind == QLatin1String("window")) take(kWindowKeys);
    else if (kind == QLatin1String("type")) take(kTypeKeys);
    else if (kind == QLatin1String("surfaces")) take(kSurfacesKeys);
    else if (kind == QLatin1String("transparency")) take(kTransparencyKeys);
    else if (kind == QLatin1String("behaviour")) take(kBehaviourKeys);
    else if (kind == QLatin1String("scheme")) take(kSchemeKeys);
    else if (kind == QLatin1String("background")) take(kBackgroundKeys);
    else if (kind == QLatin1String("size")) take(kSizeKeys);
    else if (kind == QLatin1String("controls")) take(kControlsKeys);
    else if (kind == QLatin1String("player")) take(kPlayerKeys);
    else if (kind == QLatin1String("insets")) take(kInsetsKeys);
    else if (kind == QLatin1String("glyphs")) take(kGlyphsKeys);
    return out;   // "palette" carries no settings keys; it is the palette object
}
// the transparency keys a file older than the video and visualizer modes has
static QStringList oldTransparencyKeys() {
    QStringList out;
    for (const QString& k : keysFor(QStringLiteral("transparency")))
        if (!k.startsWith(QLatin1String("video")) && !k.startsWith(QLatin1String("visualizer"))) out << k;
    return out;
}
static QJsonObject migratedTheme(QJsonObject t) {
    if (t.contains(QStringLiteral("settings")))
        t[QStringLiteral("settings")] = ThemeFormat::migrateSettings(
            t[QStringLiteral("settings")].toObject(), oldTransparencyKeys());
    return t;
}
static QJsonObject migratedPreset(QJsonObject p) {
    if (p.contains(QStringLiteral("body")))
        p[QStringLiteral("body")] = ThemeFormat::migrateSettings(
            p[QStringLiteral("body")].toObject(), oldTransparencyKeys());
    return p;
}

using ThemeFormat::builtInLayout;
static const char* kBuiltInLayoutIds[] = { "rows", "centre", "strip", "ministrip" };
static const char* kPresetKinds[] = {
    "palette", "window", "type", "surfaces", "transparency", "behaviour",
    "scheme", "background", "size", "controls", "player", "layout", "insets", "glyphs",
};
static bool isPresetKind(const QString& kind) {
    for (const char* k : kPresetKinds) if (kind == QLatin1String(k)) return true;
    return false;
}

bool ThemeStore::isSurfaceRole(const QString& key) { return ThemeFormat::isSurfaceRole(key); }
bool ThemeStore::isFloatingRole(const QString& key) { return ThemeFormat::isFloatingRole(key); }
QStringList ThemeStore::surfaceRoles() { return ThemeFormat::surfaceRoles(); }

static QList<QJsonObject> builtInPresets() {
    QList<QJsonObject> out;
    auto add = [&out](const QString& kind, const QString& id, const QString& name,
                      const QJsonObject& body) {
        for (const auto& p : out)
            if (p["kind"].toString() == kind && p["body"].toObject() == body) return;
        out.append(QJsonObject{{"id", id}, {"name", name}, {"kind", kind},
                               {"builtIn", true}, {"body", body}});
    };
    // One preset per background type, each a whole setup so the previous
    // background's tuning does not stay behind. All follow the starfield
    // preset's envelope (opacity, blur, scale, position, mini behaviour) plus
    // the options that mode reads.
    auto bgPreset = [](const char* type, double opacity, int blur,
                       const QJsonObject& options = {},
                       const QJsonObject& extra = {}) {
        QJsonObject cfg{{"type", QLatin1String(type)},
                        {"opacity", opacity}, {"blur", blur},
                        {"scale", 1}, {"positionX", 0}, {"positionY", 0},
                        {"perModePosition", false}, {"behindWindow", false},
                        {"showInMini", true}, {"preserveInMini", true},
                        {"miniPositionY", 0.1}};
        if (!options.isEmpty()) cfg["options"] = options;
        for (auto it = extra.begin(); it != extra.end(); ++it) cfg[it.key()] = it.value();
        return QJsonObject{{"background", cfg}};
    };
    // a type picked fresh takes the theme's colours
    const QJsonObject kTheme{{"colours", "theme"}};
    struct BgP { const char* id; const char* name; QJsonObject body; };
    const QList<BgP> kBackgrounds{
        {"none",      "None",      QJsonObject{{"background", QJsonObject{{"type", "none"}}}}},
        {"gradient",  "Gradient",  bgPreset("gradient", 0.3, 0, {}, {{"colours", "theme"}, {"direction", "vertical"}})},
        {"orbs",      "Orbs",      bgPreset("orbs", 0.5, 0,
                          {{"count", 8}, {"speed", 1}, {"minSize", 60}, {"maxSize", 200}}, kTheme)},
        {"waves",     "Waves",     bgPreset("waves", 0.45, 0,
                          {{"layers", 4}, {"amplitude", 60}, {"speed", 1}, {"position", 0.7}}, kTheme)},
        {"aurora",    "Aurora",    bgPreset("aurora", 0.5, 0,
                          {{"speed", 1}, {"bands", 4}, {"intensity", 0.6}}, kTheme)},
        {"mesh",      "Mesh",      bgPreset("mesh", 0.5, 0,
                          {{"speed", 1}, {"blobSize", 0.6}}, kTheme)},
        {"bokeh",     "Bokeh",     bgPreset("bokeh", 0.4, 0,
                          {{"speed", 1}, {"count", 15}, {"sizeRange", 60}, {"size", 20}}, kTheme)},
        {"particles", "Particles", bgPreset("particles", 0.5, 0,
                          {{"count", 80}, {"speed", 1}, {"size", 2}, {"lines", true},
                           {"lineDistance", 120}}, kTheme)},
        {"starfield", "Starfield", bgPreset("starfield", 0.35, 0,
                          {{"count", 140}, {"drift", 0.1}, {"twinkle", true}}, kTheme)},
        {"vis-bars",  "Bars",      bgPreset("vis-bars", 0.5, 0, {{"sensitivity", 1}}, kTheme)},
        {"vis-radial","Radial",    bgPreset("vis-radial", 0.5, 0,
                          {{"sensitivity", 1}, {"rainbow", false}}, kTheme)},
        {"vis-oscilloscope", "Oscilloscope", bgPreset("vis-oscilloscope", 0.6, 0, {{"sensitivity", 1}}, kTheme)},
        // no src: the picture is yours, the rest of the setup is not
        {"image",     "Image",     bgPreset("image", 1.0, 0, {}, {{"size", "cover"}})},
    };
    for (const BgP& b : kBackgrounds)
        add(QStringLiteral("background"), QStringLiteral("bi-bg-") + QLatin1String(b.id),
            QLatin1String(b.name), b.body);

    // The three schemes, as presets of their own kind. A scheme is what a
    // transparency is: how much comes through, whether it is blurred, and
    // whether the window fades.
    struct Sc { const char* id; const char* name; QJsonObject body; };
    const Sc kSchemes[] = {
        {"solid",       "Solid",       schemeSolid()},
        {"glass",       "Glass",       schemeGlass()},
        {"transparent", "Transparent", schemeTransparent()},
    };
    for (const Sc& sc : kSchemes)
        add(QStringLiteral("scheme"), QStringLiteral("bi-scheme-") + QLatin1String(sc.id),
            QLatin1String(sc.name), sc.body);

    // The named sizes. A size sets all six kSizeKeys, so an old nudge cannot
    // ride along and the picker can name the size. fontScale, artScale and
    // barScale are 1: each multiplies uiScale (art(base) = base * uiScale *
    // artScale), so they already grow with the preset; nudging one afterwards
    // un-names the preset.
    struct Sz { const char* id; const char* name; double ui, gap, ctl; };
    static const Sz kSizes[] = {
        {"compact",     "Compact",     0.90, 0.75, 0.90},
        {"default",     "Default",     1.00, 1.00, 1.00},
        {"comfortable", "Comfortable", 1.10, 1.25, 1.10},
        {"large",       "Large",       1.30, 1.30, 1.25},
    };
    for (const Sz& z : kSizes)
        add(QStringLiteral("size"), QStringLiteral("bi-size-") + QLatin1String(z.id),
            QLatin1String(z.name),
            QJsonObject{{"uiScale", z.ui}, {"spacingScale", z.gap},
                        {"controlScale", z.ctl},
                        {"fontScale", 1.0}, {"artScale", 1.0}, {"barScale", 1.0}});

    // One small set for each other section, built from the keys the section
    // owns, so every fold has somewhere to start from.
    struct KV { const char* id; const char* name; QJsonObject body; };
    const KV kWindows[] = {
        {"soft",    "Soft",    QJsonObject{{"cornerStyle", "rounded"}, {"windowRadius", 4},
                                           {"windowBorder", false}}},
        {"rounded", "Rounded", QJsonObject{{"cornerStyle", "rounded"}, {"windowRadius", 12},
                                           {"windowBorder", false}}},
        {"squared", "Squared", QJsonObject{{"cornerStyle", "squared"}, {"windowRadius", 0},
                                           {"windowBorder", false}}},
        {"framed",  "Framed",  QJsonObject{{"cornerStyle", "rounded"}, {"windowRadius", 8},
                                           {"windowBorder", true},
                                           {"windowBorderWidth", 1}}},
    };
    for (const KV& w : kWindows)
        add(QStringLiteral("window"), QStringLiteral("bi-win-") + QLatin1String(w.id), QLatin1String(w.name), w.body);
    const KV kTypes[] = {
        {"light",   "Light",   QJsonObject{{"font", "Red Hat Display"}, {"fontWeight", 300}}},
        {"regular", "Regular", QJsonObject{{"font", "Red Hat Display"}, {"fontWeight", 400}}},
        {"medium",  "Medium",  QJsonObject{{"font", "Red Hat Display"}, {"fontWeight", 500}}},
        {"bold",    "Bold",    QJsonObject{{"font", "Red Hat Display"}, {"fontWeight", 700}}},
    };
    for (const KV& t : kTypes)
        add(QStringLiteral("type"), QStringLiteral("bi-type-") + QLatin1String(t.id), QLatin1String(t.name), t.body);
    auto opac = [](double window, double chrome, double player, double card, double field, double panel) {
        return QJsonObject{{"opacity", QJsonObject{
            {"window", window}, {"chrome", chrome}, {"player", player}, {"card", card}, {"button", field},
            {"hover", card}, {"selected", card}, {"scrollbar", card},
            {"panel", panel}, {"dialog", panel}, {"menu", panel}, {"toast", panel}, {"tooltip", panel}}}};
    };
    const KV kSurfaces[] = {
        {"solid",       "Solid",       opac(1, 1, 1, 1, 1, 1)},
        {"translucent", "Translucent", opac(0.55, 0.7, 0.7, 0.8, 0.8, 0.95)},
        {"sheer",       "Sheer",       opac(0.3, 0.4, 0.5, 0.6, 0.6, 0.9)},
        {"solid-panels","Glass, solid panels", opac(0.5, 0.6, 0.6, 0.7, 0.7, 1)},
    };
    for (const KV& sf : kSurfaces)
        add(QStringLiteral("surfaces"), QStringLiteral("bi-surf-") + QLatin1String(sf.id), QLatin1String(sf.name), sf.body);
    // The menu as the schemes have it: opaque when off, 65% over a blur
    // otherwise. A mode only, so a custom video or visualizer value survives.
    const KV kTransparency[] = {
        {"off",     "Off",     QJsonObject{{"opacityScale", 1.0}, {"glassBlur", "off"}, {"glassContrast", 1.0},
                                           {"glassSaturation", 1.0}, {"menuBlur", "off"}, {"menuOpacity", 1.0},
                                           {"videoOpacityMode", "opaque"}, {"visualizerOpacityMode", "opaque"}}},
        {"glass",   "Glass",   QJsonObject{{"opacityScale", 0.5}, {"glassBlur", "focus"}, {"glassContrast", 1.2},
                                           {"glassSaturation", 1.3}, {"menuBlur", "on"}, {"menuOpacity", 0.65},
                                           {"videoOpacityMode", "opaque"}, {"visualizerOpacityMode", "master"}}},
        {"frosted", "Frosted", QJsonObject{{"opacityScale", 0.35}, {"glassBlur", "always"}, {"glassContrast", 1.3},
                                           {"glassSaturation", 1.5}, {"menuBlur", "on"}, {"menuOpacity", 0.65},
                                           {"videoOpacityMode", "master"}, {"visualizerOpacityMode", "master"}}},
        {"clear",   "Clear",   QJsonObject{{"opacityScale", 0.75}, {"glassBlur", "off"}, {"glassContrast", 1.0},
                                           {"glassSaturation", 1.0}, {"menuBlur", "on"}, {"menuOpacity", 0.65},
                                           {"videoOpacityMode", "opaque"}, {"visualizerOpacityMode", "master"}}},
    };
    for (const KV& tr : kTransparency)
        add(QStringLiteral("transparency"), QStringLiteral("bi-tr-") + QLatin1String(tr.id), QLatin1String(tr.name), tr.body);
    const KV kBehaviour[] = {
        {"steady",  "Steady",             QJsonObject{{"fadeMode", "off"}, {"miniFadeMode", "off"}, {"hoverOpacity", 0.3},
                                                      {"miniHoverOpacity", 0.3}, {"glassHoverDelay", 0}, {"hoverFadeMs", 180}}},
        {"focus",   "Fade on focus loss", QJsonObject{{"fadeMode", "focus"}, {"miniFadeMode", "focus"}, {"hoverOpacity", 0.35},
                                                      {"miniHoverOpacity", 0.35}, {"glassHoverDelay", 0}, {"hoverFadeMs", 180}}},
        {"leave",   "Fade on mouse leave", QJsonObject{{"fadeMode", "hover"}, {"miniFadeMode", "hover"}, {"hoverOpacity", 0.3},
                                                      {"miniHoverOpacity", 0.3}, {"glassHoverDelay", 250}, {"hoverFadeMs", 180}}},
    };
    for (const KV& b : kBehaviour)
        add(QStringLiteral("behaviour"), QStringLiteral("bi-beh-") + QLatin1String(b.id), QLatin1String(b.name), b.body);
    const KV kControls[] = {
        {"classic",   "Classic",    QJsonObject{{"viewTabs", "filled"}, {"chips", "pill"}, {"pageTabs", "underline"}, {"toggles", "segment"}}},
        {"filled",    "Filled",     QJsonObject{{"viewTabs", "filled"}, {"chips", "filled"}, {"pageTabs", "filled"}, {"toggles", "filled"}}},
        {"pills",     "Pills",      QJsonObject{{"viewTabs", "pill"}, {"chips", "pill"}, {"pageTabs", "pill"}, {"toggles", "pill"}}},
        {"underline", "Underlined", QJsonObject{{"viewTabs", "underline"}, {"chips", "underline"}, {"pageTabs", "underline"}, {"toggles", "underline"}}},
    };
    for (const KV& c : kControls)
        add(QStringLiteral("controls"), QStringLiteral("bi-ctl-") + QLatin1String(c.id), QLatin1String(c.name), c.body);
    const KV kPlayer[] = {
        {"classic",  "Classic",           QJsonObject{{"barMain", "rows"}, {"barNp", "centre"}, {"barMini", "rows"},
                                                      {"backMain", "surface"}, {"backNp", "none"}, {"backMini", "surface"},
                                                      {"barTransition", "rise"}, {"centreScrub", "auto"}}},
        {"centre",   "Centre everywhere", QJsonObject{{"barMain", "centre"}, {"barNp", "centre"}, {"barMini", "centre"},
                                                      {"backMain", "surface"}, {"backNp", "none"}, {"backMini", "surface"},
                                                      {"barTransition", "fade"}, {"centreScrub", "auto"}}},
        {"rows",     "Rows everywhere",   QJsonObject{{"barMain", "rows"}, {"barNp", "rows"}, {"barMini", "rows"},
                                                      {"backMain", "surface"}, {"backNp", "surface"}, {"backMini", "surface"},
                                                      {"barTransition", "none"}, {"centreScrub", "auto"}}},
        {"floating", "Floating",          QJsonObject{{"barMain", "rows"}, {"barNp", "centre"}, {"barMini", "rows"},
                                                      {"backMain", "floating"}, {"backNp", "floating"}, {"backMini", "floating"},
                                                      {"barTransition", "zoom"}, {"centreScrub", "under"}}},
        {"strip",    "Strip",             QJsonObject{{"barMain", "strip"}, {"barNp", "strip"}, {"barMini", "strip"},
                                                      {"backMain", "surface"}, {"backNp", "surface"}, {"backMini", "surface"},
                                                      {"barTransition", "fade"}, {"centreScrub", "auto"}}},
        {"ministrip", "Mini strip",       QJsonObject{{"barMain", "rows"}, {"barNp", "centre"}, {"barMini", "ministrip"},
                                                      {"backMain", "surface"}, {"backNp", "none"}, {"backMini", "surface"},
                                                      {"barTransition", "rise"}, {"centreScrub", "auto"}}},
    };
    for (const KV& p : kPlayer)
        add(QStringLiteral("player"), QStringLiteral("bi-ply-") + QLatin1String(p.id), QLatin1String(p.name), p.body);
    for (const char* lid : kBuiltInLayoutIds) {
        const QJsonObject d = builtInLayout(QLatin1String(lid));
        add(QStringLiteral("layout"), QLatin1String(lid), d["name"].toString(), d);
    }
    // No palette presets: a theme's palette laid over another leaves the roles it
    // does not name; Take › Colours on a theme is the whole recolour.
    return out;
}

// ---- store ----

ThemeStore::ThemeStore(SettingsStore* settings, QObject* parent)
    : QObject(parent), settings_(settings) {
    themesDir_ = meloConfigDir() + QStringLiteral("/themes");
    presetsDir_ = meloConfigDir() + QStringLiteral("/presets");
    // every change to the list is announced, and the next read rebuilds it
    connect(this, &ThemeStore::themesChanged, this, [this] { themesStale_ = true; });
    defaults_ = defaultSettingsJson();
    builtIns_ = builtInThemes();
    loadUserThemes();
    loadUserPresets();
    activeId_ = QStringLiteral("system");
    baker_ = new PictureBaker(PictureBake::cacheRoot(), this);
    connect(baker_, &PictureBaker::shownChanged, this, &ThemeStore::showPictures);
    // The System theme follows the desktop, so it has to be told when the
    // desktop moves. Qt raises ApplicationPaletteChange when the platform theme
    // re-reads the scheme, and colorSchemeChanged when only light/dark flips;
    // both reach the same re-resolve.
    if (qApp) qApp->installEventFilter(this);
    if (auto* hints = QGuiApplication::styleHints())
        connect(hints, &QStyleHints::colorSchemeChanged, this, [this] { applyPalette(); });
    applyPalette();
    rebuildSettings();

    // saved theme id + live appearance values arrive with the settings; any
    // later ui.* change (theme editor) re-derives the merged appearance
    connect(settings_, &SettingsStore::changed, this, [this] {
        // an older melo's visualizerBg, as the mode it means; the write
        // re-enters here with the key gone
        if (settings_->uiHas(QStringLiteral("visualizerBg"))) {
            const QJsonObject m = ThemeFormat::migrateSettings(QJsonObject{
                {"visualizerBg", QJsonValue::fromVariant(settings_->uiGet("visualizerBg"))}});
            QVariantMap set;
            if (!settings_->uiHas(QStringLiteral("visualizerOpacityMode")))
                set[QStringLiteral("visualizerOpacityMode")] = m.value(QStringLiteral("visualizerOpacityMode")).toString();
            settings_->uiApply(set, {QStringLiteral("visualizerBg")});
            return;
        }
        const QString saved = settings_->uiGet("activeThemeId", activeId_).toString();
        if (!saved.isEmpty() && saved != activeId_ && listed(saved)) {
            activeId_ = saved;
            applyPalette();
        }
        rebuildSettings();
        // a palette override arriving with the settings — from the sidecar
        // at start, or an edit — is drawn
        {
            const QVariantList edits{settings_->uiGet("paletteOverrides", QVariantMap{}),
                                     settings_->uiGet(QStringLiteral("tints"))};
            if (edits != lastPaletteEdits_ || !paletteRead_) {
                lastPaletteEdits_ = edits;
                paletteRead_ = true;
                applyPalette();
            }
        }
        // And a slot's arrangement, the same way. What draws a bar reads the
        // override through a binding that re-runs when the layouts change; the
        // overrides arrive with the settings after that binding has been
        // evaluated, so themesChanged is what makes the bar read them.
        {
            static QVariantMap lastLayouts;
            const QVariantMap over = settings_->uiGet("layoutOverrides", QVariantMap{}).toMap();
            if (over != lastLayouts) { lastLayouts = over; emit themesChanged(); }
        }
    });
}

void ThemeStore::addBundledThemes(const QString& dir) {
    const QDir root(dir);
    for (const QString& id : root.entryList(QDir::Dirs | QDir::NoDotAndDotDot, QDir::Name)) {
        QFile f(root.filePath(id + QStringLiteral("/theme.json")));
        if (!f.open(QIODevice::ReadOnly)) continue;
        QJsonObject t = migratedTheme(QJsonDocument::fromJson(f.readAll()).object());
        if (t["version"].toInt() < ThemeFormat::kThemeMinVersion || !findTheme(id).isEmpty()) continue;
        t["id"] = id;
        const QJsonObject layouts = t.take(QStringLiteral("layouts")).toObject();
        for (auto it = layouts.constBegin(); it != layouts.constEnd(); ++it) {
            if (isBuiltInLayout(it.key())) continue;
            QJsonObject body = it.value().toObject();
            body["id"] = it.key();
            builtInPresets_.append(QJsonObject{{"id", it.key()}, {"name", body["name"].toString(it.key())},
                                               {"kind", "layout"}, {"body", body}, {"builtIn", true}});
            bundledLayouts_.append(it.key());
        }
        t["builtIn"] = true;
        builtIns_.append(ThemeAssets::resolved(t, root.filePath(id)));
    }
    emit themesChanged();
}

void ThemeStore::loadUserThemes() {
    for (const ListedTheme& e : std::as_const(userThemes_)) { held_.remove(e.id); parsed_.remove(e.id); }
    userThemes_.clear();
    tintCache_.clear();
    const QDir dir(themesDir_);
    for (const QString& name : dir.entryList({"*.json"}, QDir::Files, QDir::Name)) {
        QFile f(dir.filePath(name));
        if (!f.open(QIODevice::ReadOnly)) continue;
        const QJsonObject raw = QJsonDocument::fromJson(f.readAll()).object();
        if (raw["id"].toString().isEmpty()) continue;
        f.close();
        if (raw["version"].toInt() < ThemeFormat::kThemeMinVersion) {
            std::fprintf(stderr, "[theme] skipped %s: version %d, this build reads %d\n",
                         qPrintable(name), raw["version"].toInt(), ThemeFormat::kThemeMinVersion);
            continue;
        }
        QJsonObject t = migratedTheme(raw);
        // builtIn marks the compiled-in themes: a file never sets it, and one that does loses it
        t.remove(QStringLiteral("builtIn"));
        // the layouts a theme file carries become custom layouts, and its
        // slots point at them; the file is rewritten without them
        if (t.contains("layouts")) {
            const QJsonObject layouts = t["layouts"].toObject();
            QJsonObject ts = t["settings"].toObject();
            for (auto it = layouts.constBegin(); it != layouts.constEnd(); ++it) {
                const QJsonObject body = it.value().toObject();
                const QString nid = saveLayoutDoc(body.toVariantMap(), body["name"].toString());
                for (const char* slot : {"barMain", "barNp", "barMini"})
                    if (ts[QLatin1String(slot)].toString() == it.key()) ts[QLatin1String(slot)] = nid;
            }
            t["settings"] = ts;
            t.remove(QStringLiteral("layouts"));
        }
        if (t != raw) writeUserTheme(t);
        userThemes_.append(ThemeAssets::resolved(t, ThemeAssets::assetDir(themesDir_, t["id"].toString())));
    }
}

QJsonObject ThemeStore::findTheme(const QString& id) const {
    const ListedTheme* e = listed(id);
    if (!e) return {};
    if (auto h = held_.constFind(id); h != held_.constEnd()) return *h;
    if (auto p = parsed_.find(id); p != parsed_.end()) {
        p->first = ++parseClock_;
        return p->second;
    }
    QElapsedTimer clock;
    clock.start();
    const QJsonObject t = readTheme(*e);
    if (qEnvironmentVariableIsSet("MELO_THEME_DEBUG"))
        std::fprintf(stderr, "[theme] read %s in %.1f ms\n", qPrintable(id), clock.nsecsElapsed() / 1e6);
    if (t.isEmpty()) return t;
    // the worn theme and what it points at stay; of the rest, the oldest goes
    QSet<QString> keep{activeId_};
    if (const ListedTheme* w = listed(activeId_))
        for (const QJsonValue& v : w->parts) keep.insert(v.toString());
    for (;;) {
        QString oldest;
        quint64 at = ~quint64(0);
        int others = 0;
        for (auto it = parsed_.constBegin(); it != parsed_.constEnd(); ++it) {
            if (keep.contains(it.key())) continue;
            ++others;
            if (it->first < at) { at = it->first; oldest = it.key(); }
        }
        if (others < kParsed) break;
        parsed_.remove(oldest);
    }
    parsed_.insert(id, {++parseClock_, t});
    return t;
}
void ThemeStore::putTheme(const QJsonObject& t) {
    const QString id = t["id"].toString();
    auto* e = const_cast<ListedTheme*>(listed(id));
    if (!e) {
        e = &userThemes_.emplace_back();
        e->id = id;
        e->path = themesDir_ + QLatin1Char('/') + id + QStringLiteral(".json");
    }
    e->name = t["name"].toString();
    e->parts = t["parts"].toObject();
    e->rev = ++revs_;
    e->hash = docHash(t);
    e->ownPresets = true;
    held_.insert(id, t);
    parsed_.remove(id);
}
void ThemeStore::dropTheme(const QString& id) {
    userThemes_.removeIf([&id](const ListedTheme& e) { return e.id == id; });
    held_.remove(id);
    parsed_.remove(id);
    bars_.remove(id);
}
QJsonArray ThemeStore::revsOf(const QString& id) const {
    const ListedTheme* e = listed(id);
    if (!e) return {};
    QJsonArray revs{double(e->rev)};
    for (const QJsonValue& v : e->parts) {
        const ListedTheme* p = listed(v.toString());
        revs.append(p ? double(p->rev) : -1.0);
    }
    return revs;
}
QStringList ThemeStore::barsOf(const QString& id) const {
    const QJsonArray revs = revsOf(id);
    if (auto m = bars_.constFind(id); m != bars_.constEnd() && m->first == revs) return m->second;
    const QJsonObject ts = themeSettingsOf(findTheme(id));
    QStringList out;
    for (const char* slot : {"barMain", "barNp", "barMini"}) out << ts.value(QLatin1String(slot)).toString();
    bars_.insert(id, {revs, out});
    return out;
}

QString ThemeStore::activeName() const { const ListedTheme* e = listed(activeId_); return e ? e->name : QString(); }
bool ThemeStore::activeBuiltIn() const { const ListedTheme* e = listed(activeId_); return e && e->builtIn; }

QVariantList ThemeStore::themes() const {
    if (!themesStale_) return themesCache_;
    QVariantList& out = themesCache_;
    out.clear();
    themesStale_ = false;
    auto add = [&out](const QJsonObject& t) {
        out.append(QVariantMap{{"id", t["id"].toString()}, {"name", t["name"].toString()},
                               {"builtIn", t["builtIn"].toBool()},
                               {"palette", t["palette"].toObject().toVariantMap()}});
    };
    for (const auto& t : builtIns_) add(t);
    for (const auto& t : userThemes_) add(t);
    return out;
}

// One OS colour, by role. Roles QPalette lacks are derived from the ones it
// has, lighter on a dark scheme and darker on a light one, so a surface is
// always a step away from its window.
static QColor systemRole(const QString& role) {
    const QPalette p = QGuiApplication::palette();
    const QColor window = p.color(QPalette::Window);
    const QColor text = p.color(QPalette::WindowText);
    const QColor accent = p.color(QPalette::Highlight);
    // The scheme as the palette itself reports it, not as a setting says: a
    // user with a dark scheme and a light theme file gets what they can see.
    const bool dark = window.lightness() < 128;
    // "Up" is away from the window's own lightness.
    auto step = [&](const QColor& from, int amount) {
        return dark ? from.lighter(100 + amount) : from.darker(100 + amount);
    };
    auto fade = [&](int percent) {
        QColor c = text;
        c.setAlpha(255);
        return QColor::fromHslF(c.hueF() < 0 ? 0 : c.hueF(), c.saturationF(),
                                dark ? qBound(0.0, c.lightnessF() * percent / 100.0, 1.0)
                                     : qBound(0.0, 1.0 - (1.0 - c.lightnessF()) * percent / 100.0,
                                              1.0));
    };

    if (role == QLatin1String("accent")) return accent;
    if (role == QLatin1String("accentHover")) return step(accent, 12);
    if (role == QLatin1String("text")) return text;
    if (role == QLatin1String("textSoft")) return fade(80);
    if (role == QLatin1String("textDim")) return fade(65);
    if (role == QLatin1String("textFaint")) return fade(45);
    if (role == QLatin1String("window")) return window;
    // Base is the colour lists and fields are drawn on — the header and the
    // panels here.
    if (role == QLatin1String("base")) return p.color(QPalette::Base);
    if (role == QLatin1String("elevated")) return step(window, 8);
    if (role == QLatin1String("overlay")) return step(window, 16);
    if (role == QLatin1String("hover")) return step(window, 28);
    // the current item is the one OS colour that MEANS "current"
    if (role == QLatin1String("selected")) {
        QColor c = accent; c.setAlpha(0x40); return c;
    }
    if (role == QLatin1String("border")) return p.color(QPalette::Mid);
    if (role == QLatin1String("borderStrong")) return p.color(QPalette::Midlight);
    return window;
}

// A desktop sentinel's colour now: "systemaccent[:fallback]" is the OS accent,
// "system:<role>" the System theme's role. Empty for anything else.
static QString systemSentinel(const QString& v) {
    if (v == QLatin1String("systemaccent") || v.startsWith(QLatin1String("systemaccent:")))
        return QGuiApplication::palette().color(QPalette::Highlight).name();
    if (v.startsWith(QLatin1String("system:")) && v.size() > 7)
        return systemRole(v.mid(7)).name(QColor::HexArgb);
    return {};
}

QString ThemeStore::systemColour(const QString& sentinel) const { return systemSentinel(sentinel); }
// the tints as they draw now: one whose colour is the desktop's takes it
static ThemeFormat::TintMap liveTints(const QJsonArray& tints) { return ThemeFormat::tintMap(tints, systemSentinel); }

bool ThemeStore::eventFilter(QObject* obj, QEvent* ev) {
    // One apply per change, after delivery: this app-wide filter sees the
    // event once per object, and applyPalette's themeChanged cascade sends more
    // back in, nested in the apply; applied inline, the GUI thread never leaves.
    if (ev->type() == QEvent::ApplicationPaletteChange && !paletteQueued_) {
        paletteQueued_ = true;
        QMetaObject::invokeMethod(this, [this] { paletteQueued_ = false; applyPalette(); },
                                  Qt::QueuedConnection);
    }
    return QObject::eventFilter(obj, ev);
}

// The palette in use, tokens unresolved: the theme's, through a pointer if it
// names another's, with the edits made since on top. Those are
// ui.paletteOverrides, a role to an entry, and no file holds them until Save
// as theme.
QJsonObject ThemeStore::rawPalette() const {
    QJsonObject pal = themeTree(findTheme(activeId_));
    QVariantMap over = settings_->uiGet("paletteOverrides", QVariantMap{}).toMap();
    // an override written when the role was still called `field`
    if (over.contains("field") && !over.contains("button")) { over["button"] = over.take("field"); }
    // null unsets what the theme sets: a reset at a reach the file holds
    for (auto it = over.constBegin(); it != over.constEnd(); ++it) {
        if (it.value().isNull()) pal.remove(it.key());
        else pal[it.key()] = QJsonValue::fromVariant(it.value());
    }
    return pal;
}

// the theme whose palette a theme wears: its own, or the one its pointer names
QJsonObject ThemeStore::paletteSource(const QJsonObject& theme) const {
    if (!theme["palette"].toObject().isEmpty()) return theme;
    const QString from = theme["parts"].toObject()["palette"].toString();
    const QJsonObject t = from.isEmpty() ? QJsonObject{} : findTheme(from);
    return t.isEmpty() ? theme : t;
}
QJsonObject ThemeStore::themeTree(const QJsonObject& theme) const {
    const QJsonObject pal = ThemeFormat::resolvedPalette(theme, [this](const QString& i) { return findTheme(i); });
    return ThemeFormat::flattenScopes(pal, paletteSource(theme)["scopes"].toObject());
}
// a theme's tints: the ones its author named; a theme without is without.
// Its "shift" (All colours) rides along as the tint kAllShiftId.
QJsonArray ThemeStore::baseTints(const QString& id) const {
    const QJsonObject src = paletteSource(findTheme(id));
    QJsonArray out = src["tints"].toArray();
    if (src["shift"].isObject()) out.prepend(QJsonObject{{"id", ThemeFormat::kAllShiftId}, {"shift", src["shift"]}});
    return out;
}
// what a file holds: the tints in "tints", the All colours shift as "shift"
static void writeTintsInto(QJsonObject& theme, const QJsonArray& tints) {
    QJsonArray named;
    theme.remove("shift");
    for (const QJsonValue& v : tints) {
        if (v.toObject().value("id").toString() == ThemeFormat::kAllShiftId) theme["shift"] = v.toObject().value("shift");
        else named.append(v);
    }
    theme["tints"] = named;
}
QJsonArray ThemeStore::currentTints() const {
    if (settings_->uiHas(QStringLiteral("tints")))
        return QJsonValue::fromVariant(settings_->uiGet(QStringLiteral("tints"))).toArray();
    return baseTints(activeId_);
}
// The palette QML reads, before the system tokens: the tree resolved, each
// place following a tint drawn from the tint and its offset. A theme with no
// tint refs resolves as its file says.
static QJsonObject treeResolved(const QJsonObject& raw, const QJsonArray& tints) {
    return ThemeFormat::resolveTree(raw, liveTints(tints));
}
QVariantMap ThemeStore::drawnPalette(const QJsonObject& raw, const QJsonArray& tints) {
    QVariantMap pal = tokensResolved(treeResolved(raw, tints));
    const ThemeFormat::Shift s = ThemeFormat::allShift(tints);
    if (s.none()) return pal;
    for (auto it = pal.begin(); it != pal.end(); ++it) {
        if (it.key().startsWith(QLatin1Char('@'))) continue;   // @scoped, @parts
        it.value() = ThemeFormat::shiftEntry(QJsonValue::fromVariant(it.value()), s).toVariant();
    }
    return pal;
}

// ---- pictures under the All colours shift, and pictures following a colour ----
using PictureFn = std::function<QString(const QString&, const ThemeFormat::PictureMove&)>;
// an image layer's params.src and its move, in an entry or each of its layers
static QVariant entryPictures(const QVariant& v, const PictureFn& fn) {
    if (v.typeId() != QMetaType::QVariantMap) return v;
    const auto layer = [&](const QVariant& lv) -> QVariant {
        if (lv.typeId() != QMetaType::QVariantMap) return lv;
        QVariantMap l = lv.toMap();
        if (l.value(QStringLiteral("source")).toString() != QLatin1String("image")) return lv;
        QVariantMap p = l.value(QStringLiteral("params")).toMap();
        const QString src = p.value(QStringLiteral("src")).toString();
        if (src.isEmpty()) return lv;
        const QString to = fn(src, ThemeFormat::pictureMove(QJsonObject::fromVariantMap(l)));
        if (to == src) return lv;
        p[QStringLiteral("src")] = to;
        l[QStringLiteral("params")] = p;
        return l;
    };
    QVariantMap o = v.toMap();
    if (o.contains(QStringLiteral("layers"))) {
        QVariantList ls = o.value(QStringLiteral("layers")).toList();
        bool moved = false;
        for (QVariant& l : ls) { const QVariant n = layer(l); if (n != l) { l = n; moved = true; } }
        if (!moved) return v;
        o[QStringLiteral("layers")] = ls;
        return o;
    }
    return layer(v);
}
// an untinted image glyph and an image background
static QVariantMap settingPictures(const QVariantMap& st, const PictureFn& fn) {
    QVariantMap out = st;
    const QVariantMap glyphs = st.value(QStringLiteral("glyphs")).toMap();
    QVariantMap g2 = glyphs;
    for (auto it = g2.begin(); it != g2.end(); ++it) {
        QVariantMap g = it.value().toMap();
        const QString src = g.value(QStringLiteral("image")).toString();
        if (src.isEmpty() || g.value(QStringLiteral("tint")).toBool()) continue;
        const QString to = fn(src, {});
        if (to != src) { g[QStringLiteral("image")] = to; it.value() = g; }
    }
    if (g2 != glyphs) out[QStringLiteral("glyphs")] = g2;
    QVariantMap bg = st.value(QStringLiteral("background")).toMap();
    const QString src = bg.value(QStringLiteral("src")).toString();
    if (bg.value(QStringLiteral("type")).toString() == QLatin1String("image") && !src.isEmpty()) {
        const QString to = fn(src, {});
        if (to != src) { bg[QStringLiteral("src")] = to; out[QStringLiteral("background")] = bg; }
    }
    return out;
}
QList<PictureBake::Pic> ThemeStore::pictureSources() const {
    QList<PictureBake::Pic> out;
    QSet<QString> seen;
    const PictureFn take = [&](const QString& src, const ThemeFormat::PictureMove& m) {
        if (!seen.contains(PictureBake::showKey(src, m))) { seen.insert(PictureBake::showKey(src, m)); out.append({src, m}); }
        return src;
    };
    for (auto it = lastDrawn_.constBegin(); it != lastDrawn_.constEnd(); ++it) entryPictures(it.value(), take);
    settingPictures(mergedSettings_, take);
    return out;
}
QVariantMap ThemeStore::withPictures(const QVariantMap& palette) const {
    const QHash<QString, QString>& m = baker_->shown();
    if (m.isEmpty()) return palette;
    const PictureFn swap = [&](const QString& src, const ThemeFormat::PictureMove& mv) { return m.value(PictureBake::showKey(src, mv), src); };
    QVariantMap out = palette;
    for (auto it = out.begin(); it != out.end(); ++it) it.value() = entryPictures(it.value(), swap);
    return out;
}
QVariantMap ThemeStore::withSettingPictures(const QVariantMap& st) const {
    const QHash<QString, QString>& m = baker_->shown();
    if (m.isEmpty()) return st;
    return settingPictures(st, [&](const QString& src, const ThemeFormat::PictureMove&) { return m.value(src, src); });
}
// asks for the pictures of what is drawn now; until they are baked the last
// baked set stays on screen
void ThemeStore::wantPictures() {
    if (baker_->want(pictureSources(), ThemeFormat::allShift(shownTints_))) showPictures();
}
void ThemeStore::showPictures() {
    const QVariantMap pal = withPictures(lastDrawn_);
    if (pal != resolvedPalette_) publishPalette(pal);
    const QVariantMap st = withSettingPictures(mergedSettings_);
    if (st != shownSettings_) { shownSettings_ = st; emit settingsChanged(); }
}

void ThemeStore::applyPalette() {
    shownTints_ = currentTints();
    lastDrawn_ = drawnPalette(rawPalette(), shownTints_);
    if (baker_->want(pictureSources(), ThemeFormat::allShift(shownTints_))) {
        const QVariantMap st = withSettingPictures(mergedSettings_);
        if (st != shownSettings_) { shownSettings_ = st; emit settingsChanged(); }
    }
    const QVariantMap resolved = withPictures(lastDrawn_);
    ++placesGen_;
    ++revision_;
    emit revisionChanged();
    // An apply that changes nothing emits nothing. themeChanged re-evaluates
    // every binding that reads the theme, and that cascade delivers the next
    // palette change, so the two would feed each other. The system sends this
    // event for reasons that leave our colours as they were, and those end here.
    if (resolved == resolvedPalette_) return;
    publishPalette(resolved);
}

void ThemeStore::publishPalette(const QVariantMap& next) {
    QStringList moved;
    bool keys = next.size() != resolvedPalette_.size();
    for (auto it = next.constBegin(); it != next.constEnd(); ++it) {
        const auto was = resolvedPalette_.constFind(it.key());
        if (was == resolvedPalette_.constEnd()) { keys = true; moved << it.key(); }
        else if (was.value() != it.value()) moved << it.key();
    }
    for (auto it = resolvedPalette_.constBegin(); it != resolvedPalette_.constEnd(); ++it)
        if (!next.contains(it.key())) { keys = true; moved << it.key(); }
    resolvedPalette_ = next;
    // Each moved key notifies its own readers, and a binding reading two of them
    // runs twice; keys that come or go, or most of them moving, move every reader
    // once instead. The move first, so what paletteChanged runs reads roles
    // already re-read.
    const bool all = keys || moved.size() * 2 > next.size();
    if (qEnvironmentVariableIsSet("MELO_THEME_DEBUG"))
        std::fprintf(stderr, "[theme] palette moved %d of %d keys%s\n", int(moved.size()), int(next.size()), all ? ", all" : "");
    emit paletteMoved(all ? QStringList{} : moved, all);
    emit paletteChanged();
    emit themeChanged();
}

QVariantMap ThemeStore::tokensResolved(const QJsonObject& pal) {
    // resolve "systemaccent[:fallback]" to the OS accent (portal-fed QPalette)
    const QColor osAccent = QGuiApplication::palette().color(QPalette::Highlight);
    auto isSys = [](const QString& v) {
        return v == QLatin1String("systemaccent") || v.startsWith(QLatin1String("systemaccent:"));
    };
    const bool bothAccent = isSys(pal.value("accent").toString()) && isSys(pal.value("accentHover").toString());
    auto resolveColour = [](const QString& v) -> QString {
        const QString sys = systemSentinel(v);
        return sys.isEmpty() ? v : sys;
    };
    QVariantMap resolved;
    for (auto it = pal.begin(); it != pal.end(); ++it) {
        const QJsonValue entry = it.value();
        if (entry.isBool()) { resolved.insert(it.key(), entry.toBool()); continue; }   // @scoped, @parts
        // A surface entry may be an object: its `colour` resolves like a plain
        // entry and the rest (source, blend, amounts) rides along untouched.
        if (entry.isObject()) {
            QVariantMap o = entry.toObject().toVariantMap();
            // Only what is there: a stack of layers has no colour of its own,
            // and a default would give it a white one that every reader taking
            // a single value paints.
            if (o.contains("colour")) o["colour"] = resolveColour(o.value("colour").toString());
            resolved.insert(it.key(), o);
            continue;
        }
        resolved.insert(it.key(), resolveColour(entry.toString()));
    }
    // Alpha goes first: Qt reads a nine-character colour as #AARRGGBB, so
    // "dd" appended to "#cc3333" would read as alpha cc and blue dd.
    // name(HexArgb) puts the alpha where Qt looks for it.
    if (bothAccent) {
        QColor hover = osAccent;
        hover.setAlpha(0xdd);
        resolved["accentHover"] = hover.name(QColor::HexArgb);
    }
    return resolved;
}

// the parts a theme is made of, in the order the strip shows them
static const char* kThemeParts[] = {
    "palette", "window", "type", "surfaces", "transparency", "behaviour", "size", "background", "controls", "glyphs", "player", "insets",
};
// Size and behaviour are app settings: a theme file may carry them, and
// melo neither applies nor saves them.
static bool isAppPart(const QString& part) {
    return part == QLatin1String("size") || part == QLatin1String("behaviour");
}
static const QStringList& lookParts() {
    static const QStringList out = [] {
        QStringList l;
        for (const char* p : kThemeParts) if (!isAppPart(QLatin1String(p))) l << QLatin1String(p);
        return l;
    }();
    return out;
}

// live appearance: defaults <- active theme's settings <- ui.* overrides
void ThemeStore::rebuildSettings() {
    const QJsonObject themeSettings = themeSettingsOf(findTheme(activeId_));
    if (qEnvironmentVariableIsSet("MELO_BG_DEBUG"))
        qDebug() << "[bg-debug] rebuildSettings active" << activeId_
                 << "themeHasBg" << themeSettings.contains("background")
                 << "uiHasBg" << settings_->uiHas("background")
                 << "userThemes" << userThemes_.size() << "dir" << themesDir_;
    QVariantMap out;
    for (const char* k : kAppearanceKeys) {
        const QString key = QLatin1String(k);
        if (settings_->uiHas(key)) out[key] = settings_->uiGet(key);
        else if (themeSettings.contains(key)) out[key] = themeSettings[key].toVariant();
        else if (defaults_.contains(key)) out[key] = defaults_[key].toVariant();
    }
    if (qEnvironmentVariableIsSet("MELO_THEME_DEBUG")) {
        const QVariantMap op = out.value(QStringLiteral("opacity")).toMap();
        std::fprintf(stderr, "[theme] %s  opacityScale=%.2f  glassBlur=%s  window=%.2f "
                             "chrome=%.2f card=%.2f  (opacity map: %d entries)\n",
                     qPrintable(activeId_),
                     out.value(QStringLiteral("opacityScale"), -1).toDouble(),
                     qPrintable(out.value(QStringLiteral("glassBlur")).toString()),
                     op.value(QStringLiteral("window"), -1).toDouble(),
                     op.value(QStringLiteral("chrome"), -1).toDouble(),
                     op.value(QStringLiteral("card"), -1).toDouble(), int(op.size()));
    }
    // an unsaved ground-over-background, as a theme's is
    if (settings_->uiGet(QStringLiteral("windowOverBackground"), false).toBool()) {
        QJsonObject o = QJsonObject::fromVariantMap(out);
        o[QStringLiteral("windowOverBackground")] = true;
        ThemeFormat::migrateGroundOrder(o, QJsonObject::fromVariantMap(resolvedPalette_));
        out[QStringLiteral("background")] = o.value(QStringLiteral("background")).toVariant();
    }
    // Edited: a colour override, an arranged bar, or a look key whose value
    // differs from what the theme resolves to (its own, else the default).
    // Size and behaviour are the profile's, never an edit.
    bool dirty = !settings_->uiGet("paletteOverrides", QVariantMap{}).toMap().isEmpty()
                 || anyLayoutOverride() || tintsDirty();
    for (const QString& part : lookParts()) {
        if (dirty) break;
        if (part == QLatin1String("palette")) continue;
        for (const QString& k : keysFor(part)) {
            if (!settings_->uiHas(k)) continue;
            const QJsonValue want = themeSettings.contains(k) ? themeSettings[k] : defaults_[k];
            if (QJsonValue::fromVariant(settings_->uiGet(k, {})) != want) { dirty = true; break; }
        }
    }
    if (out != mergedSettings_ || dirty != dirty_) {
        const bool settingsMoved = out != mergedSettings_;
        mergedSettings_ = out;
        dirty_ = dirty;
        if (settingsMoved) {
            wantPictures();
            const QVariantMap st = withSettingPictures(mergedSettings_);
            if (st != shownSettings_) { shownSettings_ = st; emit settingsChanged(); }
        }
        emit themeChanged();
    }
    if (qEnvironmentVariableIsSet("MELO_THEME_DEBUG"))
        std::fprintf(stderr, "[theme] rebuild %s accent=%s\n", qPrintable(activeId_),
                     qPrintable(resolvedPalette_.value(QStringLiteral("accent")).toString()));
}

QStringList ThemeStore::themeParts() const { return lookParts(); }
static QMap<QString, QStringList> keysOfParts() {
    QMap<QString, QStringList> m;
    for (const char* p : kThemeParts) m[QLatin1String(p)] = keysFor(QLatin1String(p));
    return m;
}
QStringList ThemeStore::partsOfTheme(const QString& id) const {
    const QJsonObject t = findTheme(id);
    QStringList out = ThemeFormat::partsOf(t, keysOfParts(), [this](const QString& i) { return findTheme(i); });
    out.removeIf([](const QString& p) { return isAppPart(p); });
    return out;
}
// the theme's settings with its pointers followed, its size and behaviour keys dropped
QJsonObject ThemeStore::themeSettingsOf(const QJsonObject& t) const {
    const auto lookup = [this](const QString& i) { return findTheme(i); };
    QJsonObject s = ThemeFormat::resolvedSettings(t, keysOfParts(), lookup);
    ThemeFormat::migrateGroundOrder(s, ThemeFormat::resolvedPalette(t, lookup));
    for (const char* p : {"size", "behaviour"})
        for (const QString& k : keysFor(QLatin1String(p))) s.remove(k);
    return s;
}

void ThemeStore::setActive(const QString& id) { applyThemeParts(id, themeParts()); }

// the theme's palette, edits aside
static QJsonObject themePaletteOf(const QJsonObject& theme, const std::function<QJsonObject(const QString&)>& lookup) {
    return ThemeFormat::resolvedPalette(theme, lookup);
}
bool ThemeStore::rolesDirty(const QStringList& roles, bool others) const {
    const QVariantMap over = settings_->uiGet("paletteOverrides", QVariantMap{}).toMap();
    if (over.isEmpty()) return false;
    const QJsonObject pal = themePaletteOf(findTheme(activeId_), [this](const QString& i) { return findTheme(i); });
    for (auto it = over.constBegin(); it != over.constEnd(); ++it) {
        if (roles.contains(it.key()) == others) continue;
        if (it.value().isNull() ? pal.contains(it.key()) : QJsonValue::fromVariant(it.value()) != pal.value(it.key())) return true;
    }
    return false;
}
void ThemeStore::discardRoles(const QStringList& roles, bool others) {
    EditStep step(this);
    QVariantMap over = settings_->uiGet("paletteOverrides", QVariantMap{}).toMap();
    for (auto it = over.begin(); it != over.end();) {
        if (roles.contains(it.key()) != others) it = over.erase(it); else ++it;
    }
    settings_->uiSet("paletteOverrides", over);   // applyPalette runs via changed()
    applyPalette();
}
QVariant ThemeStore::themeEntry(const QString& role) const {
    const QJsonObject pal = themePaletteOf(findTheme(activeId_), [this](const QString& i) { return findTheme(i); });
    return pal.contains(role) ? pal.value(role).toVariant() : QVariant();
}
QVariant ThemeStore::themeValue(const QString& key) const {
    const QJsonObject ts = themeSettingsOf(findTheme(activeId_));
    return (ts.contains(key) ? ts[key] : defaults_.value(key)).toVariant();
}
bool ThemeStore::partDirty(const QString& part) const {
    if (part == QLatin1String("palette")) return rolesDirty({}, true) || tintsDirty();
    if (part == QLatin1String("player") && anyLayoutOverride()) return true;
    const QJsonObject ts = themeSettingsOf(findTheme(activeId_));
    for (const QString& k : keysFor(part)) {
        if (!settings_->uiHas(k)) continue;
        const QJsonValue want = ts.contains(k) ? ts[k] : defaults_[k];
        if (QJsonValue::fromVariant(settings_->uiGet(k, {})) != want) return true;
    }
    return false;
}
void ThemeStore::discardPart(const QString& part) {
    EditStep step(this);
    if (part == QLatin1String("palette")) { discardRoles({}, true); return; }
    settings_->uiApply({}, keysFor(part));   // rebuildSettings runs via changed()
}

void ThemeStore::applyThemeParts(const QString& id, const QStringList& parts) {
    const QJsonObject theme = findTheme(id);
    if (theme.isEmpty()) return;
    const bool takePalette = parts.contains(QStringLiteral("palette"));
    if (takePalette && id == activeId_ && parts.size() == themeParts().size()) return;
    // A whole theme takes every look part, a part it lacks going to the
    // defaults; a part on its own is taken only from a theme that has it.
    // Size and behaviour are never taken.
    const QStringList has = partsOfTheme(id);
    std::optional<EditStep> step;
    if (!takePalette) step.emplace(this);
    QStringList taken, kept;
    for (const char* p : kThemeParts) {
        const QString part = QLatin1String(p);
        if (part == QLatin1String("palette")) continue;
        const bool take = !isAppPart(part) && parts.contains(part)
                          && (takePalette || has.contains(part));
        (take ? taken : kept) << keysFor(part);
    }
    // Adopt the parts taken in one RPC patch: keys the theme (or defaults)
    // defines are set, keys it lacks lose their ui override, so a background
    // cannot survive a switch to a theme without one. Kept parts have their
    // current values written first so the switch cannot replace them.
    const QJsonObject ts = merged(defaults_, themeSettingsOf(theme));
    const QJsonObject pp = ThemeFormat::partsPatch(ts, QJsonObject::fromVariantMap(mergedSettings_),
                                                   taken, takePalette ? kept : QStringList{});
    QVariantMap patch = pp["patch"].toObject().toVariantMap();
    QStringList clear;
    for (const auto& c : pp["clear"].toArray()) clear << c.toString();
    if (takePalette && has.contains(QStringLiteral("palette"))) {
        activeId_ = id;
        patch["activeThemeId"] = id;
        patch["paletteOverrides"] = QVariantMap{};   // the new theme's colours, as they are
        applyPalette();
    }
    // the swatches edited at the level of the theme go the same way the
    // palette overrides do: back to what the theme's file says
    if (takePalette) clear << QStringLiteral("themeSwatches") << QStringLiteral("tints");
    settings_->uiApply(patch, clear);   // triggers rebuildSettings via changed()
    if (takePalette) { applyPalette(); emit themeSwatchesChanged(); }
    // A theme's player replaces what each slot draws, as a layout preset's
    // does (applyPreset): an unsaved arrangement wins over the id a slot
    // names, so it is cleared or the theme's bar would never show.
    for (const QLatin1String slot : { QLatin1String("barMain"), QLatin1String("barNp"), QLatin1String("barMini") })
        if ((patch.contains(slot) || clear.contains(slot)) && hasLayoutOverride(slot)) clearLayoutOverride(slot);
    if (takePalette) clearHistory();
}

// Discard: back to the theme as its file has it — every part it has adopted
// wholesale, the palette overrides dropped
void ThemeStore::discard() {
    const QStringList parts = themeParts();
    const QString id = activeId_;
    activeId_.clear();   // so the apply is not skipped as a no-op
    applyThemeParts(id, parts);
}

// The built-in a part is identical to, if any. For a settings part the
// current merged values against the built-in's, with the defaults filling
// what it does not say; for the palette, the active theme's palette when it
// is or points at a built-in's and nothing has been edited over it.
QString ThemeStore::builtInMatching(const QString& part) const {
    if (part == QLatin1String("palette")) {
        if (!settings_->uiGet("paletteOverrides", QVariantMap{}).toMap().isEmpty() || tintsDirty()) return {};
        const QJsonObject active = findTheme(activeId_);
        const QString from = active["parts"].toObject()["palette"].toString();
        const QString id = active["builtIn"].toBool() ? activeId_ : from;
        const ListedTheme* e = id.isEmpty() ? nullptr : listed(id);
        return e && e->builtIn ? id : QString{};
    }
    const QStringList keys = keysFor(part);
    for (const ListedTheme& b : builtIns_) {
        auto c = builtInSettings_.constFind(b.id);
        if (c == builtInSettings_.constEnd() || c->first != b.rev)
            c = builtInSettings_.insert(b.id, {b.rev, themeSettingsOf(findTheme(b.id))});
        const QJsonObject& bs = c->second;
        bool has = false, same = true;
        for (const QString& k : keys) {
            if (bs.contains(k)) has = true;
            const QJsonValue want = bs.contains(k) ? bs[k] : defaults_[k];
            if (QJsonValue::fromVariant(mergedSettings_.value(k)) != want) { same = false; break; }
        }
        if (has && same) return b.id;
    }
    return {};
}

// The shelf swatches this palette's entries name, via `from` at the entry's
// top level (a stack keeps it there too, beside its layers).
static QJsonArray swatchesFor(const QJsonObject& palette, const QVariantList& shelf) {
    QSet<QString> wanted;
    for (auto it = palette.constBegin(); it != palette.constEnd(); ++it) {
        if (!it.value().isObject()) continue;
        const QString from = it.value().toObject().value("from").toString();
        if (!from.isEmpty()) wanted.insert(from);
    }
    QJsonArray out;
    if (wanted.isEmpty()) return out;
    for (const QVariant& v : shelf) {
        const QVariantMap m = v.toMap();
        if (wanted.contains(m.value("id").toString()))
            out.append(QJsonObject::fromVariantMap(m));
    }
    return out;
}

// Union by id, the first list winning. What a theme is written with: the swatches
// set at the level of the theme, then the stamped ones it does not name yet.
static QJsonArray unionById(QJsonArray a, const QJsonArray& b) {
    QSet<QString> seen;
    for (const QJsonValue& v : a) seen.insert(v.toObject().value("id").toString());
    for (const QJsonValue& v : b) {
        const QJsonObject o = v.toObject();
        const QString id = o.value("id").toString();
        if (id.isEmpty() || seen.contains(id)) continue;
        seen.insert(id);
        a.append(o);
    }
    return a;
}

QVariantList ThemeStore::themeSwatches(const QString& id) const {
    if ((id.isEmpty() || id == activeId_) && settings_->uiHas(QStringLiteral("themeSwatches")))
        return settings_->uiGet(QStringLiteral("themeSwatches")).toList();
    const QJsonObject t = findTheme(id.isEmpty() ? activeId_ : id);
    return t.value("swatches").toArray().toVariantList();
}

void ThemeStore::setThemeSwatches(const QVariantList& list) {
    EditStep step(this);
    settings_->uiSet(QStringLiteral("themeSwatches"), list);
    emit themeSwatchesChanged();
}

// What is on screen as a theme object: every look part, own values or a
// pointer to a built-in whose part is identical. A part chosen "off" is left
// out. With embedLayouts, each slot's bar travels under "layouts", an unsaved
// arrangement included.
QJsonObject ThemeStore::liveTheme(const QString& name, const QVariantMap& choices,
                                  bool embedLayouts) const {
    QJsonObject t{{"version", kThemeVersion},
                  {"name", name.isEmpty() ? activeName() + QStringLiteral(" Copy") : name}};
    QJsonObject palette, settings, parts;
    for (const QString& part : lookParts()) {
        if (choices.value(part, QStringLiteral("own")).toString() == QLatin1String("off")) continue;
        // an unsaved arrangement is never a built-in's player
        const bool arranged = part == QLatin1String("player") && anyLayoutOverride();
        const QString same = arranged ? QString() : builtInMatching(part);
        if (!same.isEmpty()) { parts[part] = same; continue; }
        if (part == QLatin1String("palette")) {
            QJsonObject scopes;
            QJsonArray tints;
            palette = savedPalette(&scopes, &tints);
            if (!scopes.isEmpty()) t["scopes"] = scopes;
            writeTintsInto(t, tints);
            continue;
        }
        for (const QString& k : keysFor(part))
            if (mergedSettings_.contains(k)) settings[k] = QJsonValue::fromVariant(mergedSettings_[k]);
    }
    if (embedLayouts && !parts.contains(QStringLiteral("player"))
        && choices.value(QStringLiteral("player"), QStringLiteral("own")).toString() != QLatin1String("off")) {
        QJsonObject layouts;
        for (const char* slot : {"barMain", "barNp", "barMini"}) {
            const QString key = QLatin1String(slot);
            const QVariantMap doc = layoutOverride(key);
            if (!doc.isEmpty()) {
                const QString lid = QStringLiteral("live-") + key;
                layouts[lid] = QJsonObject::fromVariantMap(doc);
                settings[key] = lid;
                continue;
            }
            const QString lid = settings[key].toString();
            if (lid.isEmpty() || (isBuiltInLayout(lid) && !bundledLayouts_.contains(lid)) || layouts.contains(lid)) continue;
            const QJsonObject p = findPreset(QStringLiteral("layout"), lid);
            if (!p.isEmpty()) layouts[lid] = p["body"];
        }
        if (!layouts.isEmpty()) t["layouts"] = layouts;
    }
    t["palette"] = palette;
    t["settings"] = settings;
    if (!parts.isEmpty()) t["parts"] = parts;
    const QJsonArray sw = unionById(
        QJsonArray::fromVariantList(themeSwatches()),
        swatchesFor(palette, settings_->uiGet("swatches", QVariantList{}).toList()));
    if (!sw.isEmpty()) t["swatches"] = sw;
    return t;
}

// Save as theme: what is on screen becomes a new user theme and the active
// one, and nothing is edited any more.
QString ThemeStore::saveThemeAs(const QString& name, const QVariantMap& choices) {
    if (meloRefuseFromPlugin("ThemeBackend.saveThemeAs")) return {};
    const QString shown = name.isEmpty() ? activeName() + QStringLiteral(" Copy") : name;
    if (choices.value(QStringLiteral("player"), QStringLiteral("own")).toString() == QLatin1String("own"))
        foldLayoutOverrides(QString(), shown);
    // two in one millisecond would share an id, and its pictures folder
    qint64 ms = QDateTime::currentMSecsSinceEpoch();
    while (listed(QStringLiteral("custom-%1").arg(ms))) ++ms;
    const QString id = QStringLiteral("custom-%1").arg(ms);
    QJsonObject t = liveTheme(shown, choices, false);
    t["id"] = id;
    t = adoptPictures(t);
    putTheme(t);
    writeUserTheme(t);
    emit themesChanged();
    activeId_.clear();
    applyThemeParts(id, themeParts());
    return id;
}

void ThemeStore::setThemeSetting(const QString& key, const QVariant& value) {
    const bool slot = key == QLatin1String("barMain") || key == QLatin1String("barNp") || key == QLatin1String("barMini");
    const QVariant v = unwrapJs(value);
    const bool unset = (!v.isValid() || v.isNull()) && !wornSettings().contains(key) && !defaults_.contains(key);
    // a write that changes nothing is no step
    if (!recordsSetting(key) && !(slot && storedLayoutOverride(key) && !hasLayoutOverride(key))
        && (unset ? !settings_->uiHas(key)
                  : settings_->uiHas(key) && QJsonValue::fromVariant(settings_->uiGet(key)) == QJsonValue::fromVariant(v)))
        return;
    EditStep step(this);
    settings_->uiSet(key, value);   // rebuildSettings runs via changed()
}

static QString portalPath(const QString& p) {
    return p.startsWith(QStringLiteral("file://")) ? QUrl(p).toLocalFile() : p;
}

// Save over the active theme: every look part with an edit becomes the
// theme's own, a part it lacked included; a part not edited stays as the
// file has it, pointer or own.
bool ThemeStore::saveActive() {
    if (meloRefuseFromPlugin("ThemeBackend.saveActive")) return false;
    const QString id = activeId_;
    QJsonObject t = findTheme(id);
    if (t.isEmpty() || t["builtIn"].toBool()) return false;
    foldLayoutOverrides(id, t["name"].toString());
    QJsonObject settings = t["settings"].toObject(), parts = t["parts"].toObject();
    for (const QString& part : lookParts()) {
        if (!partDirty(part)) continue;
        parts.remove(part);
        if (part == QLatin1String("palette")) {
            QJsonObject scopes;
            QJsonArray tints;
            t["palette"] = savedPalette(&scopes, &tints);
            if (scopes.isEmpty()) t.remove("scopes"); else t["scopes"] = scopes;
            writeTintsInto(t, tints);
            t["version"] = kThemeVersion;
            continue;
        }
        for (const QString& k : keysFor(part))
            if (mergedSettings_.contains(k)) settings[k] = QJsonValue::fromVariant(mergedSettings_[k]);
    }
    t["settings"] = settings;
    if (parts.isEmpty()) t.remove("parts"); else t["parts"] = parts;
    const QJsonArray sw = unionById(QJsonArray::fromVariantList(themeSwatches(id)),
                                    swatchesFor(t["palette"].toObject(),
                                                settings_->uiGet("swatches", QVariantList{}).toList()));
    if (sw.isEmpty()) t.remove("swatches"); else t["swatches"] = sw;
    t = adoptPictures(t);
    putTheme(t);
    writeUserTheme(t);
    emit themesChanged();
    // the file says what the screen does now, so the edits are no longer
    // edits: re-apply it and the overrides go, as Discard's do
    activeId_.clear();
    applyThemeParts(id, themeParts());
    return true;
}

// Export what is on screen, edits and unsaved bars included, without making a theme
bool ThemeStore::exportLive(const QString& path) {
    if (meloRefuseFromPlugin("ThemeBackend.exportLive")) return false;
    QJsonObject t = liveTheme(activeName(), {}, true);
    t["id"] = activeId_.isEmpty() ? QStringLiteral("theme") : activeId_;
    return writeExport(t, path, liveTile());
}

// A theme with local pictures or a tile goes out as one archive carrying
// them; one with neither, as its .json.
bool ThemeStore::writeExport(const QJsonObject& t, const QString& path, const QPair<QString, QByteArray>& tile) {
    QString p = portalPath(path);
    int count = 0;
    const QByteArray zip = ThemeAssets::pack(t, ThemeAssets::assetDir(themesDir_, t["id"].toString()), &count, tile.first, tile.second);
    const bool archive = count > 0 || !tile.second.isEmpty();
    const QString suffix = archive ? ThemeAssets::archiveSuffix() : QStringLiteral(".json");
    for (const QString& other : {QStringLiteral(".json"), ThemeAssets::archiveSuffix()})
        if (other != suffix && p.endsWith(other, Qt::CaseInsensitive)) p.chop(other.size());
    if (!p.endsWith(suffix, Qt::CaseInsensitive)) p += suffix;
    QSaveFile f(p);
    if (!f.open(QIODevice::WriteOnly)
        || f.write(archive ? zip : QJsonDocument(t).toJson(QJsonDocument::Indented)) < 0 || !f.commit()) {
        lastError_ = QStringLiteral("Could not write %1. Pick another folder.").arg(p);
        emit lastErrorChanged();
        return false;
    }
    return true;
}

QString ThemeStore::picture(const QString& src, double dpr) const {
    const QString path = ThemeAssets::localPath(src);
    if (!path.isEmpty()) {
        const QString hi = ThemeAssets::variant2x(path);
        if ((dpr > 1 || !QFileInfo::exists(path)) && QFileInfo::exists(hi))
            return QUrl::fromLocalFile(hi).toString();
    }
    return src;
}

QString ThemeStore::pictureColour(const QString& src, double x, double y) const {
    const QString path = ThemeAssets::localPath(picture(src, 2));
    if (path.isEmpty()) return {};
    QImageReader r(path);
    r.setAutoTransform(true);
    const QImage img = r.read();
    if (img.isNull()) return {};
    const int px = std::clamp(int(x * img.width()), 0, img.width() - 1), py = std::clamp(int(y * img.height()), 0, img.height() - 1);
    const QColor c = img.pixelColor(px, py);
    return c.alpha() < 8 ? QString() : c.name(QColor::HexRgb);
}

// the worn theme's tile when what is on screen is the theme as saved
QPair<QString, QByteArray> ThemeStore::liveTile() const {
    if (dirty_ || !tileOut_ || activeId_.isEmpty()) return {};
    return tileOut_(activeId_);
}

QString ThemeStore::exportSuffix() const {
    if (!liveTile().second.isEmpty()) return ThemeAssets::archiveSuffix();
    for (const QString& ref : ThemeAssets::pictures(liveTheme(activeName(), {}, true))) {
        const QString path = ThemeAssets::localPath(ref);
        if (!path.isEmpty() && (QFileInfo::exists(path) || QFileInfo::exists(ThemeAssets::variant2x(path))))
            return ThemeAssets::archiveSuffix();
    }
    return QStringLiteral(".json");
}

// Pictures another theme keeps are copied into this one's folder, so deleting
// that theme leaves this one whole.
QJsonObject ThemeStore::adoptPictures(const QJsonObject& t) const {
    const QString own = ThemeAssets::assetDir(themesDir_, t["id"].toString());
    if (own.isEmpty()) return t;
    const QString root = themesDir_ + QLatin1Char('/');
    return ThemeAssets::mapPictures(t, [&](const QString& ref) {
        const QString path = ThemeAssets::localPath(ref);
        if (!path.startsWith(root) || path.startsWith(own + QLatin1Char('/'))) return ref;
        const QString rest = path.mid(root.size());
        const int slash = rest.indexOf(QLatin1Char('/'));
        const QString name = slash > 0 ? ThemeAssets::cleanName(rest.mid(slash + 1)) : QString();
        if (name.isEmpty()) return ref;
        bool any = false;
        for (const QString& n : {name, ThemeAssets::variant2x(name)}) {
            const QString from = root + rest.left(slash + 1) + n, to = own + QLatin1Char('/') + n;
            if (!QFileInfo(from).isFile()) continue;
            QDir().mkpath(QFileInfo(to).absolutePath());
            QFile::remove(to);
            any = QFile::copy(from, to) || any;
        }
        return any ? QUrl::fromLocalFile(own + QLatin1Char('/') + name).toString() : ref;
    });
}

bool ThemeStore::exportTheme(const QString& id, const QString& path) {
    if (meloRefuseFromPlugin("ThemeBackend.exportTheme")) return false;
    QJsonObject t = findTheme(id.isEmpty() ? activeId_ : id);
    if (t.isEmpty()) return false;
    t.remove(QStringLiteral("builtIn"));
    // The theme travels with its swatches, for the same reason it travels with
    // its bar: on another machine the shelf they came from is not there.
    {
        const QJsonArray sw = unionById(
            QJsonArray::fromVariantList(themeSwatches(id)),
            swatchesFor(t["palette"].toObject(),
                        settings_->uiGet("swatches", QVariantList{}).toList()));
        if (!sw.isEmpty()) t["swatches"] = sw;
    }
    // The theme travels with its bar: a custom layout a slot names goes in
    // the file under "layouts", so the bar it draws arrives with it
    {
        const QJsonObject ts = t["settings"].toObject();
        QJsonObject layouts;
        for (const char* slot : {"barMain", "barNp", "barMini"}) {
            const QString lid = ts[QLatin1String(slot)].toString();
            if (lid.isEmpty() || (isBuiltInLayout(lid) && !bundledLayouts_.contains(lid)) || layouts.contains(lid)) continue;
            const QJsonObject p = findPreset(QStringLiteral("layout"), lid);
            if (!p.isEmpty()) layouts[lid] = p["body"];
        }
        if (!layouts.isEmpty()) t["layouts"] = layouts;
    }
    // the tile of the theme as saved, never of unsaved edits
    return writeExport(t, path, tileOut_ ? tileOut_(id.isEmpty() ? activeId_ : id) : QPair<QString, QByteArray>{});
}

// A file as a glyph entry, for the row that is about to write it into
// `glyphs`. The parsing is in ThemeFormat so a test can hand it a string.
QVariantMap ThemeStore::importGlyph(const QString& path) const {
    if (meloRefuseFromPlugin("ThemeBackend.importGlyph")) return {};
    QFile f(portalPath(path));
    if (!f.open(QIODevice::ReadOnly))
        return QJsonObject{{"ok", false}, {"error", QStringLiteral("cannot read the file")}}.toVariantMap();
    return ThemeFormat::importGlyphFile(portalPath(path), f.readAll()).toVariantMap();
}

QString ThemeStore::importTheme(const QString& path) {
    if (meloRefuseFromPlugin("ThemeBackend.importTheme")) return {};
    lastError_.clear();
    emit lastErrorChanged();
    const QString notTheme = QStringLiteral("Not a melo theme file. Pick a .json or %1 exported by melo.")
                                 .arg(ThemeAssets::archiveSuffix());
    QFile f(portalPath(path));
    if (!f.open(QIODevice::ReadOnly) || f.size() > qint64(64) << 20) {
        lastError_ = notTheme; emit lastErrorChanged(); return {};
    }
    const QByteArray bytes = f.readAll();
    f.close();
    // an archive carries its pictures; a loose file's sit beside it
    ThemeAssets::Bundle bundle = ThemeAssets::looksLikeArchive(bytes)
        ? ThemeAssets::readArchive(bytes) : ThemeAssets::readLoose(portalPath(path), bytes);
    if (!bundle.error.isEmpty()) {
        lastError_ = bundle.error;
        emit lastErrorChanged();
        std::fprintf(stderr, "[theme] refusing %s — %s\n", qPrintable(path), qPrintable(lastError_));
        return {};
    }
    QJsonObject t = migratedTheme(bundle.theme);
    // a theme without a palette is not one; settings may legitimately be empty
    if (t.isEmpty() || !t.contains("palette")) { lastError_ = notTheme; emit lastErrorChanged(); return {}; }
    if (t["version"].toInt() < ThemeFormat::kThemeMinVersion) {
        lastError_ = QStringLiteral("theme version %1; this build reads %2")
                         .arg(t["version"].toInt()).arg(ThemeFormat::kThemeMinVersion);
        emit lastErrorChanged();
        return {};
    }
    // the layouts it carries become custom layouts here, under fresh ids,
    // and its slots are pointed at them
    if (t.contains("layouts")) {
        const QJsonObject layouts = t["layouts"].toObject();
        QJsonObject ts = t["settings"].toObject();
        QHash<QString, QString> fresh;
        for (auto it = layouts.constBegin(); it != layouts.constEnd(); ++it) {
            const QJsonObject body = it.value().toObject();
            fresh[it.key()] = saveLayoutDoc(body.toVariantMap(), body["name"].toString());
        }
        for (const char* slot : {"barMain", "barNp", "barMini"}) {
            const QString lid = ts[QLatin1String(slot)].toString();
            if (fresh.contains(lid)) ts[QLatin1String(slot)] = fresh[lid];
        }
        t["settings"] = ts;
        t.remove(QStringLiteral("layouts"));
    }

    // Every colour has to be one: Qt.color("nope") throws in QML and the
    // property reads back #000000, so one typo'd key turns the whole UI black,
    // Settings included. Past this point it looks like a chosen colour.
    {
        const QJsonObject pal = t["palette"].toObject();
        QStringList bad;
        for (auto it = pal.constBegin(); it != pal.constEnd(); ++it) {
            // a surface object carries its colour in `colour`
            const QString v = it.value().isObject()
                ? it.value().toObject().value("colour").toString(QStringLiteral("#ffffff"))
                : it.value().toString();
            if (!it.value().isString() && !it.value().isObject()) { bad << it.key(); continue; }
            // QColor::isValidColorName covers names, #rgb/#rrggbb/#aarrggbb,
            // and rejects everything else without throwing. The built-ins'
            // "systemaccent[:colour]" and "system:<role>" resolve in applyPalette.
            const bool sys = v == QLatin1String("systemaccent")
                || (v.startsWith(QLatin1String("systemaccent:")) && QColor::isValidColorName(v.mid(13)))
                || (v.startsWith(QLatin1String("system:")) && v.size() > 7);
            if (!sys && !QColor::isValidColorName(v)) bad << (it.key() + " = " + v);
        }
        if (!bad.isEmpty()) {
            lastError_ = QStringLiteral("not a colour: %1").arg(bad.join(QStringLiteral(", ")));
            emit lastErrorChanged();
            std::fprintf(stderr, "[theme] refusing %s — %s\n",
                         qPrintable(path), qPrintable(lastError_));
            return {};
        }
    }
    // never adopt the file's id: it would collide with, and shadow, a theme
    // already here
    // two in one millisecond would share an id, and its pictures folder
    qint64 ms = QDateTime::currentMSecsSinceEpoch();
    while (listed(QStringLiteral("custom-%1").arg(ms))) ++ms;
    const QString id = QStringLiteral("custom-%1").arg(ms);
    t["id"] = id;
    t.remove(QStringLiteral("builtIn"));
    if (t["name"].toString().isEmpty()) t["name"] = QStringLiteral("Imported theme");
    {
        const QString dir = ThemeAssets::assetDir(themesDir_, id);
        QString why;
        if (!ThemeAssets::install(bundle, dir, &why)) {
            QDir(dir).removeRecursively();
            lastError_ = why;
            emit lastErrorChanged();
            return {};
        }
        t = ThemeAssets::resolved(t, dir);
    }
    userThemes_.append(t);
    writeUserTheme(t);
    if (tileIn_)
        for (auto it = bundle.tiles.constBegin(); it != bundle.tiles.constEnd(); ++it) tileIn_(id, it.key(), it.value());

    // A theme that brings a background brings a composition someone made, and
    // it would otherwise only be reachable by wearing the whole theme. Keep it
    // as a background preset under the theme's own name, so it can be put on
    // any palette and any style.
    const QJsonObject bg = t["settings"].toObject()["background"].toObject();
    if (!bg.isEmpty() && bg["type"].toString() != QLatin1String("none")) {
        const QJsonObject body{{"background", bg}};
        bool have = false;
        for (const auto& p : userPresets_)
            if (p["kind"].toString() == QLatin1String("background")
                && p["body"].toObject() == body) { have = true; break; }
        if (!have) {
            const QJsonObject preset{
                {"id", QStringLiteral("background-%1").arg(QDateTime::currentMSecsSinceEpoch())},
                {"name", t["name"].toString()},
                {"kind", QStringLiteral("background")}, {"body", body}};
            userPresets_.append(preset);
            writeUserPreset(preset);
        }
    }

    emit themesChanged();
    return id;
}

void ThemeStore::deleteTheme(const QString& id) {
    if (meloRefuseFromPlugin("ThemeBackend.deleteTheme")) return;
    for (int i = 0; i < userThemes_.size(); ++i) {
        if (userThemes_[i].id == id) {
            dropTheme(id);
            QFile::remove(themesDir_ + "/" + id + ".json");
            const QString pics = ThemeAssets::assetDir(themesDir_, id);
            if (!pics.isEmpty()) QDir(pics).removeRecursively();
            emit themesChanged();
            if (activeId_ == id) setActive(QStringLiteral("system"));
            return;
        }
    }
}

// An edit to a colour is an override, not a write to a file: the theme
// stays what it is and the look is Custom until Save as theme.
void ThemeStore::setPaletteColor(const QString& key, const QVariant& value) {
    EditStep step(this);
    QVariantMap over = settings_->uiGet("paletteOverrides", QVariantMap{}).toMap();
    // unwrapJs FIRST: the picker hands over a JS object for anything that is
    // not a plain colour, and fromVariant turns an unwrapped one into null.
    const QVariant v = QJsonValue::fromVariant(unwrapJs(value)).toVariant();
    over[key] = key.startsWith(QLatin1Char('@')) ? v : followingDesktop(v);
    settings_->uiSet("paletteOverrides", over);   // applyPalette runs via changed()
    applyPalette();
    if (qEnvironmentVariableIsSet("MELO_THEME_DEBUG"))
        std::fprintf(stderr, "[theme] set %s -> resolved (%s) %s\n", qPrintable(key),
                     resolvedPalette_.value(key).typeName(), qPrintable(resolvedPalette_.value(key).toString()));
}

void ThemeStore::setPalette(const QVariant& values) {
    EditStep step(this);
    const QVariantMap in = unwrapJs(values).toMap();
    if (in.isEmpty()) { endPreview(); return; }
    QVariantMap over = settings_->uiGet("paletteOverrides", QVariantMap{}).toMap();
    for (auto it = in.constBegin(); it != in.constEnd(); ++it) {
        const QVariant v = QJsonValue::fromVariant(unwrapJs(it.value())).toVariant();
        over[it.key()] = it.key().startsWith(QLatin1Char('@')) ? v : followingDesktop(v);
    }
    settings_->uiSet("paletteOverrides", over);
    applyPalette();
    if (qEnvironmentVariableIsSet("MELO_THEME_DEBUG"))
        std::fprintf(stderr, "[theme] set %d roles\n", int(in.size()));
}

void ThemeStore::previewPaletteColor(const QString& key, const QVariant& value) {
    if (qEnvironmentVariableIsSet("MELO_THEME_DEBUG"))
        std::fprintf(stderr, "[theme] preview %s <- %s\n", qPrintable(key),
                     QJsonDocument::fromVariant(unwrapJs(value)).toJson(QJsonDocument::Compact).constData());
    // The same resolution applyPalette does for a stored value, so a preview
    // of "systemaccent" or a surface object looks like what saving it would give.
    auto resolve = [](const QString& color) -> QString {
        const QString sys = systemSentinel(color);
        return sys.isEmpty() ? color : sys;
    };
    const QVariant v = unwrapJs(value);
    QVariantMap next = resolvedPalette_;
    if (v.userType() == QMetaType::QVariantMap) {
        QVariantMap o = v.toMap();
        // A stack has no colour of its own; a default one would give it a
        // white top-level colour that every reader taking a single value uses.
        // Resolve what is there; add nothing that was not.
        if (o.contains("colour")) o["colour"] = resolve(o.value("colour").toString());
        next[key] = o;
    } else {
        next[key] = resolve(v.toString());
    }
    // the palette moved, so the palette's own signal: the interface reads
    // paletteChanged, not themeChanged
    publishPalette(next);
}

// ---- presets: one part of a look, on its own --------------------------

void ThemeStore::loadUserPresets() {
    userPresets_.clear();
    for (const char* k : kPresetKinds) {
        const QString kind = QLatin1String(k);
        const QDir dir(presetsDir_ + "/" + kind);
        for (const QString& name : dir.entryList({"*.json"}, QDir::Files, QDir::Name)) {
            QFile f(dir.filePath(name));
            if (!f.open(QIODevice::ReadOnly)) continue;
            QJsonObject p = migratedPreset(QJsonDocument::fromJson(f.readAll()).object());
            if (p["id"].toString().isEmpty()) continue;
            p["kind"] = kind;          // the folder is the authority, not the file
            p.remove(QStringLiteral("builtIn"));
            userPresets_.append(p);
        }
    }
    if (builtInPresets_.isEmpty()) builtInPresets_ = builtInPresets();
}

void ThemeStore::writeUserPreset(const QJsonObject& in) {
    QJsonObject preset = in;
    preset.remove(QStringLiteral("builtIn"));
    const QString kind = preset["kind"].toString();
    QDir().mkpath(presetsDir_ + "/" + kind);
    QSaveFile f(presetsDir_ + "/" + kind + "/" + preset["id"].toString() + ".json");
    if (!f.open(QIODevice::WriteOnly)) return;
    f.write(QJsonDocument(preset).toJson(QJsonDocument::Indented));
    f.commit();
}

QJsonObject ThemeStore::findPreset(const QString& kind, const QString& id) const {
    for (const auto& p : userPresets_)
        if (p["kind"].toString() == kind && p["id"].toString() == id) return p;
    for (const auto& p : builtInPresets_)
        if (p["kind"].toString() == kind && p["id"].toString() == id) return p;
    return {};
}

QVariantList ThemeStore::presets(const QString& kind) const {
    QVariantList out;
    auto add = [&out, &kind](const QJsonObject& p) {
        if (p["kind"].toString() != kind) return;
        out.append(QVariantMap{{"id", p["id"].toString()}, {"name", p["name"].toString()},
                               {"builtIn", p["builtIn"].toBool()}});
    };
    for (const auto& p : builtInPresets_) add(p);
    for (const auto& p : userPresets_) add(p);
    return out;
}

QString ThemeStore::savePreset(const QString& kind, const QString& name) {
    if (meloRefuseFromPlugin("ThemeBackend.savePreset")) return {};
    const QJsonObject body = currentBody(kind);
    if (body.isEmpty()) return {};
    const QString id = kind + QStringLiteral("-%1").arg(QDateTime::currentMSecsSinceEpoch());
    const QJsonObject p{{"id", id}, {"name", name.isEmpty() ? kind : name},
                        {"kind", kind}, {"body", body}};
    userPresets_.append(p);
    writeUserPreset(p);
    emit themesChanged();
    return id;
}

// every non-floating surface at v, the floating ones left as they are: the
// master opacity, since a role's own value is absolute
QVariantMap ThemeStore::masterOpacityMap(double v) const {
    QVariantMap op = mergedSettings_.value(QStringLiteral("opacity")).toMap();
    for (const QString& r : ThemeFormat::surfaceRoles())
        if (!ThemeFormat::isFloatingRole(r)) op[r] = v;
    return op;
}
void ThemeStore::setMasterOpacity(double v) {
    EditStep step(this);
    settings_->uiApply({{QStringLiteral("opacityScale"), v},
                        {QStringLiteral("opacity"), masterOpacityMap(v)}}, {});
}

void ThemeStore::applyPreset(const QString& kind, const QString& id) {
    EditStep step(this);
    const QJsonObject p = findPreset(kind, id);
    if (p.isEmpty()) return;
    const QJsonObject body = p["body"].toObject();
    if (kind == QLatin1String("layout")) { clearLayoutOverride("barMain"); settings_->uiSet("barMain", id); return; }
    if (kind == QLatin1String("palette")) {
        settings_->uiSet("paletteOverrides", body.toVariantMap());   // the whole palette, as an override
        applyPalette();
        return;
    }
    const QVariantMap patch = presetPatch(kind, body, mergedSettings_);
    const QStringList clear;
    settings_->uiApply(patch, clear);
    // A preset that names a slot's layout replaces what that slot draws. The
    // slot's unsaved arrangement wins over the id it names, so it is cleared,
    // through clearLayoutOverride so what reads a slot is told (themesChanged,
    // which a patch does not send).
    for (const QLatin1String slot : { QLatin1String("barMain"), QLatin1String("barNp"), QLatin1String("barMini") })
        if (patch.contains(slot) && hasLayoutOverride(slot)) clearLayoutOverride(slot);
}

// A preset sets what it names and touches nothing else, not even inside its
// own section. That is also what makes matchingPreset honest: a preset holds
// when everything it asserts is true, so applying one and then matching it
// are the same question.
QVariantMap ThemeStore::presetPatch(const QString& kind, const QJsonObject& body, const QVariantMap& cur0) const {
    QVariantMap patch;
    for (const QString& k : keysFor(kind)) {
        if (!body.contains(k)) continue;
        // `background` is one object holding the type and every knob, with a
        // flat `options` bag each mode reads, so it merges: a type-only preset
        // switches the background and keeps opacity, blur, zoom and position,
        // while one saved from a real background carries every key anyway.
        if (k == QLatin1String("background")) {
            QJsonObject cur = QJsonObject::fromVariantMap(cur0.value(k).toMap());
            const QJsonObject next = body[k].toObject();
            for (auto it = next.begin(); it != next.end(); ++it) cur[it.key()] = it.value();
            patch[k] = cur.toVariantMap();
            continue;
        }
        patch[k] = body[k].toVariant();
    }
    // The master is every surface. A role's own opacity is absolute, so a
    // scale on its own moves nothing a theme has named — which is all of
    // them. The master slider writes the map; a preset carrying one does too.
    if (patch.contains(QStringLiteral("opacityScale")))
        patch[QStringLiteral("opacity")] =
            masterOpacityMap(patch.value(QStringLiteral("opacityScale")).toDouble());
    // the menu's own opacity, which a transparency or a scheme carries
    if (body.contains(QStringLiteral("menuOpacity"))) {
        QVariantMap op = patch.contains(QStringLiteral("opacity"))
            ? patch.value(QStringLiteral("opacity")).toMap()
            : cur0.value(QStringLiteral("opacity")).toMap();
        op[QStringLiteral("menu")] = body.value(QStringLiteral("menuOpacity")).toDouble();
        patch[QStringLiteral("opacity")] = op;
    }
    return patch;
}

void ThemeStore::deletePreset(const QString& kind, const QString& id) {
    if (meloRefuseFromPlugin("ThemeBackend.deletePreset")) return;
    for (int i = 0; i < userPresets_.size(); ++i) {
        if (userPresets_[i]["kind"].toString() != kind) continue;
        if (userPresets_[i]["id"].toString() != id) continue;
        QFile::remove(presetsDir_ + "/" + kind + "/" + id + ".json");
        userPresets_.removeAt(i);
        emit themesChanged();
        return;
    }
}

// the body savePreset would store, without storing it
QJsonObject ThemeStore::currentBody(const QString& kind) const {
    if (kind == QLatin1String("palette"))
        return QJsonObject::fromVariantMap(lastDrawn_);
    if (kind == QLatin1String("layout"))
        return QJsonObject::fromVariantMap(layoutDoc(mergedSettings_.value(QStringLiteral("barMain"), "rows").toString()));
    QJsonObject body;
    for (const QString& k : keysFor(kind))
        if (mergedSettings_.contains(k))
            body[k] = QJsonValue::fromVariant(mergedSettings_[k]);
    // ...and the menu's opacity, which those two set (see applyPreset)
    if (kind == QLatin1String("transparency") || kind == QLatin1String("scheme")) {
        const QVariantMap op = mergedSettings_.value(QStringLiteral("opacity")).toMap();
        if (op.contains(QStringLiteral("menu")))
            body[QStringLiteral("menuOpacity")] = op.value(QStringLiteral("menu")).toDouble();
    }
    return body;
}

bool ThemeStore::exportCurrent(const QString& kind, const QString& name,
                               const QString& path) {
    if (meloRefuseFromPlugin("ThemeBackend.exportCurrent")) return false;
    const QJsonObject body = currentBody(kind);
    if (body.isEmpty()) return false;
    const QJsonObject p{{"id", kind}, {"name", name.isEmpty() ? kind : name},
                        {"kind", kind}, {"body", body}};
    QSaveFile f(portalPath(path));
    if (!f.open(QIODevice::WriteOnly)) return false;
    f.write(QJsonDocument(p).toJson(QJsonDocument::Indented));
    return f.commit();
}

// Does everything this preset asserts still hold? A subset test, recursing
// into nested objects (`background`): a type-only preset still matches after
// an opacity change, while one saved from a real background stops matching
// when any captured key moves.
static bool holds(const QJsonObject& want, const QJsonObject& have) {
    for (auto it = want.begin(); it != want.end(); ++it) {
        const QJsonValue mine = have.value(it.key());
        if (it.value().isObject() && mine.isObject()) {
            if (!holds(it.value().toObject(), mine.toObject())) return false;
        } else if (mine != it.value()) return false;
    }
    return true;
}

// The packaged family: shipped in assets/fonts, so it is the one thing that
// is always here.
static const char* kDefaultFont = "Red Hat Display";

bool ThemeStore::hasFont(const QString& family) const {
    if (family.isEmpty()) return false;
    if (fontFamilies_.isEmpty()) {
        const QStringList all = QFontDatabase::families();
        for (const QString& f : all) fontFamilies_.insert(f);
    }
    return fontFamilies_.contains(family);
}

QString ThemeStore::resolveFont(const QString& family) const {
    return hasFont(family) ? family : QString::fromLatin1(kDefaultFont);
}

QString ThemeStore::matchingPreset(const QString& kind) const {
    // A palette preset stores the theme's RAW palette, tokens and all
    // ("systemaccent:#cc3333"), so it is compared against the raw palette in
    // use: the theme's with the overrides a picked colour writes on top.
    // resolvedPalette_ has already turned the tokens into colours and would
    // never match a built-in.
    const QJsonObject body = kind == QLatin1String("palette") ? rawPalette() : currentBody(kind);
    if (body.isEmpty()) return {};
    // A slot that has been arranged is not the layout it names, so no player
    // preset holds while one carries an unsaved arrangement: applying a preset
    // drops those, and matching one asks the same question the other way.
    if (kind == QLatin1String("player"))
        for (const QLatin1String slot : { QLatin1String("barMain"), QLatin1String("barNp"), QLatin1String("barMini") })
            if (hasLayoutOverride(slot)) return {};

    // The most specific match wins: with a bare "Starfield" and a fully
    // tuned "Midnight Stars" both holding, the one that asserts more is the
    // one you are looking at.
    QString best;
    int bestScore = -1;
    auto consider = [&](const QList<QJsonObject>& from) {
        for (const auto& p : from) {
            if (p["kind"].toString() != kind) continue;
            const QJsonObject want = p["body"].toObject();
            if (want.isEmpty() || !holds(want, body)) continue;
            int score = 0;
            for (auto it = want.begin(); it != want.end(); ++it)
                score += it.value().isObject() ? it.value().toObject().size() : 1;
            if (score > bestScore) { bestScore = score; best = p["id"].toString(); }
        }
    };
    consider(builtInPresets_);
    consider(userPresets_);      // yours wins a tie, being considered last
    return best;
}

QString ThemeStore::importPreset(const QString& path) {
    if (meloRefuseFromPlugin("ThemeBackend.importPreset")) return {};
    QFile f(portalPath(path));
    if (!f.open(QIODevice::ReadOnly)) return {};
    QJsonObject p = migratedPreset(QJsonDocument::fromJson(f.readAll()).object());
    const QString kind = p["kind"].toString();
    if (!isPresetKind(kind)) return {};
    if (p["body"].toObject().isEmpty()) return {};
    p["id"] = kind + QStringLiteral("-%1").arg(QDateTime::currentMSecsSinceEpoch());
    p.remove(QStringLiteral("builtIn"));
    if (p["name"].toString().isEmpty()) p["name"] = kind;
    userPresets_.append(p);
    writeUserPreset(p);
    emit themesChanged();
    return p["id"].toString();
}

void ThemeStore::writeUserTheme(const QJsonObject& in) {
    QJsonObject theme = ThemeAssets::relativized(
        in, ThemeAssets::assetDir(themesDir_, in["id"].toString()));
    theme.remove(QStringLiteral("builtIn"));
    tintCache_.clear();   // a pointer may name this one
    QDir().mkpath(themesDir_);
    QSaveFile f(themesDir_ + "/" + theme["id"].toString() + ".json");
    if (!f.open(QIODevice::WriteOnly)) return;
    f.write(QJsonDocument(theme).toJson(QJsonDocument::Indented));
    f.commit();
}

bool ThemeStore::isBuiltInLayout(const QString& id) const {
    for (const char* b : kBuiltInLayoutIds) if (id == QLatin1String(b)) return true;
    return bundledLayouts_.contains(id);
}

QVariantMap ThemeStore::layoutDoc(const QString& id) const {
    if (isBuiltInLayout(id) && !bundledLayouts_.contains(id)) return builtInLayout(id).toVariantMap();
    const QJsonObject p = findPreset(QStringLiteral("layout"), id);
    if (!p.isEmpty()) return p["body"].toObject().toVariantMap();
    return builtInLayout(QStringLiteral("rows")).toVariantMap();   // a slot naming a layout that is gone
}

QString ThemeStore::saveLayoutDoc(const QVariantMap& doc, const QString& name) {
    if (meloRefuseFromPlugin("ThemeBackend.saveLayoutDoc")) return {};
    const QString id = QStringLiteral("layout-%1").arg(QDateTime::currentMSecsSinceEpoch());
    QJsonObject body = QJsonObject::fromVariantMap(unwrapJs(doc).toMap());
    body["id"] = id;
    body["name"] = name.isEmpty() ? QStringLiteral("Layout") : name;
    const QJsonObject p{{"id", id}, {"name", body["name"]}, {"kind", "layout"}, {"body", body}};
    userPresets_.append(p);
    writeUserPreset(p);
    emit themesChanged();
    return id;
}

void ThemeStore::setLayoutDoc(const QString& id, const QVariantMap& doc) {
    if (meloRefuseFromPlugin("ThemeBackend.setLayoutDoc")) return;
    for (auto& p : userPresets_) {
        if (p["kind"].toString() != QLatin1String("layout") || p["id"].toString() != id) continue;
        QJsonObject body = QJsonObject::fromVariantMap(unwrapJs(doc).toMap());
        body["id"] = id;
        body["name"] = p["name"];
        p["body"] = body;
        writeUserPreset(p);
        emit themesChanged();
        return;
    }
}

QVariantMap ThemeStore::layoutOverride(const QString& slot) const {
    return settings_->uiGet("layoutOverrides", QVariantMap{}).toMap().value(slot).toMap();
}
bool ThemeStore::hasLayoutOverride(const QString& slot) const { return !layoutOverride(slot).isEmpty(); }
void ThemeStore::setLayoutOverride(const QString& slot, const QVariantMap& doc) {
    EditStep step(this);
    QVariantMap all = settings_->uiGet("layoutOverrides", QVariantMap{}).toMap();
    all[slot] = QJsonObject::fromVariantMap(unwrapJs(doc).toMap()).toVariantMap();
    settings_->uiSet("layoutOverrides", all);
    emit themesChanged();   // what draws a document re-reads it
}
void ThemeStore::clearLayoutOverride(const QString& slot) {
    EditStep step(this);
    QVariantMap all = settings_->uiGet("layoutOverrides", QVariantMap{}).toMap();
    all[slot] = QVariantMap{};   // a removal never reaches the sidecar; empty reads as none
    settings_->uiSet("layoutOverrides", all);
    emit themesChanged();
}

bool ThemeStore::anyLayoutOverride() const {
    for (const QLatin1String slot : { QLatin1String("barMain"), QLatin1String("barNp"), QLatin1String("barMini") })
        if (hasLayoutOverride(slot)) return true;
    return false;
}

// A saved theme keeps its arranged bars: it stores a slot's layout id, and
// saving re-applies the theme and drops unsaved arrangements, so each is saved
// to a layout first. Layouts are shared by every theme naming them, so one
// used by another theme (or a built-in) gets a new layout named for this one.
bool ThemeStore::layoutUsedElsewhere(const QString& layoutId, const QString& ownerThemeId) const {
    const auto names = [&](const ListedTheme& t) {
        return t.id != ownerThemeId && barsOf(t.id).contains(layoutId);
    };
    for (const ListedTheme& t : userThemes_) if (names(t)) return true;
    for (const ListedTheme& t : builtIns_) if (names(t)) return true;
    return false;
}

void ThemeStore::foldLayoutOverrides(const QString& ownerThemeId, const QString& themeName) {
    QVariantMap patch;
    QVariantMap all = settings_->uiGet("layoutOverrides", QVariantMap{}).toMap();
    for (const QLatin1String slot : { QLatin1String("barMain"), QLatin1String("barNp"), QLatin1String("barMini") }) {
        const QVariantMap doc = layoutOverride(slot);
        if (doc.isEmpty()) continue;
        QString lid = doc.value(QStringLiteral("id")).toString();
        const bool own = !lid.isEmpty() && !isBuiltInLayout(lid)
                         && !findPreset(QStringLiteral("layout"), lid).isEmpty()
                         && !layoutUsedElsewhere(lid, ownerThemeId);
        if (own) {
            setLayoutDoc(lid, doc);
        } else {
            const QString base = themeName.isEmpty() ? doc.value(QStringLiteral("name")).toString() + QStringLiteral(" Custom") : themeName;
            const QString suffix = slot == QLatin1String("barNp") ? QStringLiteral(" now playing")
                                 : slot == QLatin1String("barMini") ? QStringLiteral(" mini") : QString();
            lid = saveLayoutDoc(doc, base + suffix);
        }
        patch[slot] = lid;
        all[slot] = QVariantMap{};
    }
    if (patch.isEmpty()) return;
    patch[QStringLiteral("layoutOverrides")] = all;
    settings_->uiApply(patch, {});
    emit themesChanged();
}

QString ThemeStore::forkLayout(const QString& id, const QString& name) {
    if (meloRefuseFromPlugin("ThemeBackend.forkLayout")) return {};
    const QVariantMap doc = layoutDoc(id);
    return saveLayoutDoc(doc, name.isEmpty() ? doc.value("name").toString() + QStringLiteral(" Custom") : name);
}

void ThemeStore::renamePreset(const QString& kind, const QString& id, const QString& name) {
    if (meloRefuseFromPlugin("ThemeBackend.renamePreset")) return;
    if (name.isEmpty()) return;
    for (auto& p : userPresets_) {
        if (p["kind"].toString() != kind || p["id"].toString() != id) continue;
        p["name"] = name;
        if (kind == QLatin1String("layout")) { QJsonObject b = p["body"].toObject(); b["name"] = name; p["body"] = b; }
        writeUserPreset(p);
        emit themesChanged();
        return;
    }
}

// Export what is on the bar, saved or not, as a layout file
bool ThemeStore::exportLayoutDoc(const QVariantMap& doc, const QString& path) {
    if (meloRefuseFromPlugin("ThemeBackend.exportLayoutDoc")) return false;
    QJsonObject body = QJsonObject::fromVariantMap(unwrapJs(doc).toMap());
    const QJsonObject p{{"id", body["id"].toString().isEmpty() ? QStringLiteral("layout") : body["id"].toString()},
                        {"name", body["name"].toString().isEmpty() ? QStringLiteral("Layout") : body["name"].toString()},
                        {"kind", "layout"}, {"body", body}};
    QSaveFile f(portalPath(path));
    if (!f.open(QIODevice::WriteOnly)) return false;
    f.write(QJsonDocument(p).toJson(QJsonDocument::Indented));
    return f.commit();
}

#include "ThemeStoreTree.inc"
