#include "ThemeStore.h"
#include "BuiltInLooks.h"
#include "ThemeParts.h"
#include "../plugins/PluginJsGuard.h"
#include "ThemeFormat.h"
#include "LegacyThemes.h"
#include "ThemePresets.h"
#include "ThemeMigration.h"
#include "ThemeAssets.h"
#include "PictureBake.h"
#include "BundledFonts.h"
#include "jsvalue.h"
using ThemeFormat::kThemeVersion;
#include <QColor>
#include "SettingsStore.h"
#include "paths.h"

#include <QDateTime>
#include <QFontMetricsF>
#include <QtMath>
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
#if QT_VERSION >= QT_VERSION_CHECK(6, 10, 0)
#include <QAccessibilityHints>
#endif
#include <algorithm>
#include <QEvent>
#include <QSaveFile>
#include <QFontDatabase>
#include <QElapsedTimer>
#include <QFutureWatcher>
#include <QPromise>
#include <QThreadPool>
#include <QImageReader>
#include <QSet>
#include <QRegularExpression>
#include <QFileInfo>
#include <QStandardPaths>
#include <functional>
#include <optional>
#include <tuple>

// a palette's own art: a media filter edit while a palette is worn is that palette's, Record or not
static bool paletteSetting(const QString& key) { return key.startsWith(QLatin1String("mediaFilter")); }

// an import, read on importPool_ and applied on the GUI thread
struct ThemeStore::ImportRead {
    ThemeAssets::Bundle bundle;   // its pictures already written to `staged`
    QString staged;               // exists when the theme brought pictures
    QString installError;
    bool unreadable = false;
};

struct ThemeStore::ImportJob {
    int ticket = 0;
    QString path, staged;
    bool cancelled = false;
    QFutureWatcher<ImportRead>* watcher = nullptr;
};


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
// A file's retired transparency keys are read as v12 on load
// (ThemeMigration::foldTransparency).
//
// A user file older than kThemeMinVersion is not loaded or imported.

static QJsonObject merged(const QJsonObject& base, const QJsonObject& over) {
    QJsonObject out = base;
    for (auto it = over.begin(); it != over.end(); ++it) out.insert(it.key(), it.value());
    return out;
}

// a colour preset's stash dropped; a transparency preset of the same id keeps its own
static void dropColourEdits(QVariantMap& stash, const QString& id) {
    QVariantMap e = stash.value(id).toMap();
    for (const char* k : {"paletteOverrides", "tints", "advanced"}) e.remove(QLatin1String(k));
    if (e.isEmpty()) stash.remove(id); else stash[id] = e;
}

// ui.opacity may name some surfaces only; the rest are `under`'s
static QJsonValue uiOver(const SettingsStore* s, const QString& k, const QJsonValue& under) {
    const QJsonValue v = QJsonValue::fromVariant(s->uiGet(k));
    if (k != QLatin1String("opacity") || !v.isObject() || !under.isObject()) return v;
    QJsonObject m = under.toObject();
    const QJsonObject o = v.toObject();
    for (auto it = o.begin(); it != o.end(); ++it) m[it.key()] = it.value();
    return m;
}

static QStringList keysFor(const QString& kind) {
    QStringList out;
    auto take = [&out](auto& arr) { for (const char* k : arr) out << QLatin1String(k); };
    if (kind == QLatin1String("window")) take(kWindowKeys);
    else if (kind == QLatin1String("type")) take(kTypeKeys);
    else if (kind == QLatin1String("surfaces")) take(kSurfacesKeys);
    else if (kind == QLatin1String("transparency")) take(kTransparencyKeys);
    else if (kind == QLatin1String("behaviour")) take(kBehaviourKeys);
    else if (kind == QLatin1String("background")) take(kBackgroundKeys);
    else if (kind == QLatin1String("size")) take(kSizeKeys);
    else if (kind == QLatin1String("controls")) take(kControlsKeys);
    else if (kind == QLatin1String("player")) take(kPlayerKeys);
    else if (kind == QLatin1String("insets")) take(kInsetsKeys);
    else if (kind == QLatin1String("glyphs")) take(kGlyphsKeys);
    else if (kind == QLatin1String("startup")) take(kStartupKeys);
    else if (kind == QLatin1String("borders")) take(kBorderKeys);
    return out;   // "palette" carries no settings keys; it is the palette object
}
// the transparency keys a file older than the video and visualizer modes has
static QStringList oldTransparencyKeys() {
    QStringList out{QStringLiteral("opacityScale"), QStringLiteral("glassBlur")};
    for (const QString& k : keysFor(QStringLiteral("transparency")))
        if (!k.startsWith(QLatin1String("video")) && !k.startsWith(QLatin1String("visualizer"))) out << k;
    return out;
}
// Built-ins renamed after they shipped: a saved pick, a list, a user theme's parts and a bar
// slot may still name the old id
static QString renamedTheme(const QString& id) {
    if (id == QLatin1String("concrete")) return QStringLiteral("swiss");
    if (id == QLatin1String("raw-concrete")) return QStringLiteral("brutalissimo");
    return id;
}
static QString renamedLayout(const QString& id) {
    if (id == QLatin1String("concrete-bar")) return QStringLiteral("swiss-bar");
    if (id == QLatin1String("concrete-bar-mini")) return QStringLiteral("swiss-bar-mini");
    if (id == QLatin1String("raw-concrete-bar")) return QStringLiteral("brutalissimo-bar");
    return id;
}
// the ui keys that name a renamed built-in or its bar, under the new names; empty when none do
static QVariantMap renamedThemeKeys(const SettingsStore* settings) {
    QVariantMap set;
    for (const char* key : {"activeThemeId", "migrationThemeId"}) {
        const QString k = QLatin1String(key), v = settings->uiGet(k).toString();
        if (settings->uiHas(k) && renamedTheme(v) != v) set[k] = renamedTheme(v);
    }
    for (const char* key : {"themeFavourites", "themeRecents", "themePins"}) {
        const QString k = QLatin1String(key);
        if (!settings->uiHas(k)) continue;
        const QStringList list = settings->uiGet(k).toStringList();
        QStringList out;
        for (const QString& t : list) if (!out.contains(renamedTheme(t))) out << renamedTheme(t);
        if (out != list) set[k] = out;
    }
    // per-theme maps: the old id's entry moves to the new id unless the new id has one
    for (const char* key : {"themePresets", "customColours", "presetEdits"}) {
        const QString k = QLatin1String(key);
        QVariantMap m = settings->uiGet(k, QVariantMap{}).toMap();
        bool moved = false;
        for (const QString& old : {QStringLiteral("concrete"), QStringLiteral("raw-concrete")}) {
            if (!m.contains(old)) continue;
            const QVariant v = m.take(old);
            if (!m.contains(renamedTheme(old))) m[renamedTheme(old)] = v;
            moved = true;
        }
        if (moved) set[k] = m;
    }
    for (const char* key : {"barMain", "barNp", "barMini"}) {
        const QString k = QLatin1String(key), v = settings->uiGet(k).toString();
        if (settings->uiHas(k) && renamedLayout(v) != v) set[k] = renamedLayout(v);
    }
    for (const char* key : {"barEdits", "layoutOverrides"}) {
        const QString k = QLatin1String(key);
        QVariantMap m = settings->uiGet(k, QVariantMap{}).toMap();
        bool moved = false;
        for (auto it = m.begin(); it != m.end(); ++it) {
            QVariantMap e = it.value().toMap();
            const QString id = e.value(QStringLiteral("id")).toString();
            if (renamedLayout(id) == id) continue;
            e[QStringLiteral("id")] = renamedLayout(id);
            it.value() = e;
            moved = true;
        }
        if (moved) set[k] = m;
    }
    return set;
}

static QJsonObject migratedTheme(QJsonObject t) {
    if (t.contains(QStringLiteral("settings")))
        t[QStringLiteral("settings")] = ThemeFormat::migrateSettings(
            t[QStringLiteral("settings")].toObject(), oldTransparencyKeys());
    // presets as today's: pointers from the theme, menuBlur a bool
    if (t.contains(QStringLiteral("presets"))) {
        QJsonObject presets = ThemeFormat::migratePresets(t[QStringLiteral("presets")].toObject());
        if (presets.contains(QStringLiteral("colours"))) presets[QStringLiteral("colours")] = ThemePresets::colourPresets(t);
        if (presets.contains(QStringLiteral("transparency"))) presets[QStringLiteral("transparency")] = ThemePresets::transparencyPresets(t);
        t[QStringLiteral("presets")] = presets;
    }
    return t;
}
static QJsonObject migratedPreset(QJsonObject p) {
    if (p.contains(QStringLiteral("body"))) {
        p[QStringLiteral("body")] = ThemeFormat::migrateSettings(p[QStringLiteral("body")].toObject(), oldTransparencyKeys());
    }
    return p;
}

using ThemeFormat::builtInLayout;
static bool sameJson(const QJsonValue& a, const QJsonValue& b);
// A theme's `bars` entry: { "name", "doc" }, or a document holding its own name
// a theme file's bar: a `bars` entry holding its `doc` is format 13; the document itself, or a `layouts` entry, older
struct BarEntry { QString name; QJsonObject doc; int format = 0; };
static BarEntry barEntry(const QString& key, const QJsonValue& v, bool fromBars) {
    const QJsonObject o = v.toObject();
    if (o.value(QLatin1String("doc")).isObject())
        return {o.value(QLatin1String("name")).toString(key), o.value(QLatin1String("doc")).toObject(), fromBars ? ThemeFormat::kLayoutFormat : 0};
    return {o.value(QLatin1String("name")).toString(key), o};
}
// a layout preset file's kind: "bar", or "layout" as an older format-13 file has it
static bool isBarKind(const QString& k) { return k == QLatin1String("bar") || k == QLatin1String("layout"); }
static QString defaultSlotLayout(const QString& slot) {
    return slot == QLatin1String("barNp") ? QStringLiteral("centre") : QStringLiteral("rows");
}
static const char* kBuiltInLayoutIds[] = { "rows", "centre", "strip", "ministrip" };
static const char* kPresetKinds[] = {
    "palette", "window", "type", "behaviour", "background", "size", "controls", "player", "layout", "insets", "glyphs",
};
// the editor's preset kinds, a theme's presets.colours and presets.transparency
static bool isThemePresetKind(const QString& kind) {
    return kind == QLatin1String("colours") || kind == QLatin1String("transparency");
}
// the presets.default slots a kind owns
static QStringList slotsOf(const QString& kind) {
    return kind == QLatin1String("colours")
        ? QStringList{QStringLiteral("colours"), QStringLiteral("light"), QStringLiteral("dark")}
        : QStringList{QStringLiteral("transparency")};
}
static QJsonArray presetsOfKind(const QJsonObject& theme, const QString& kind) {
    if (kind == QLatin1String("colours")) return ThemePresets::colourPresets(theme);
    if (kind == QLatin1String("transparency")) return ThemePresets::transparencyPresets(theme);
    return theme.value(QStringLiteral("presets")).toObject().value(kind).toArray();
}
static qsizetype presetIndex(const QJsonArray& list, const QString& id) {
    for (qsizetype i = 0; i < list.size(); ++i)
        if (list[i].toObject().value("id").toString() == id) return i;
    return -1;
}
static QString escapedPointer(QString key) {
    key.replace(QLatin1Char('~'), QStringLiteral("~0"));
    key.replace(QLatin1Char('/'), QStringLiteral("~1"));
    return key;
}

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
        add(QStringLiteral("layout"), QLatin1String(lid), ThemeFormat::builtInLayoutName(QLatin1String(lid)), d);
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
    importPool_ = std::make_unique<QThreadPool>();
    importPool_->setMaxThreadCount(1);   // imports run one after another
    QDir(themesDir_ + QStringLiteral("/.importing")).removeRecursively();   // a quit mid-import's
    // a theme file rewritten may bring other presets
    connect(this, &ThemeStore::themesChanged, this, &ThemeStore::presetsChanged, Qt::QueuedConnection);
    // the live keys only: the frozen defaults still carry retired ones
    const QJsonObject frozen = defaultSettingsJson();
    for (const char* k : kAppearanceKeys)
        if (frozen.contains(QLatin1String(k))) defaults_[QLatin1String(k)] = frozen.value(QLatin1String(k));
    // the built-ins are the themes shipped beside the QML (addBundledThemes)
    loadUserThemes();
    loadUserPresets();
    activeId_ = QStringLiteral("modern");
    baker_ = new PictureBaker(PictureBake::cacheRoot(), this);
    connect(baker_, &PictureBaker::shownChanged, this, &ThemeStore::showPictures);
    // Desktop colours follow the desktop, so the store has to be told when
    // it moves. Qt raises ApplicationPaletteChange when the platform theme
    // re-reads the scheme, and colorSchemeChanged when only light/dark flips;
    // both reach the same re-resolve.
    if (qApp) qApp->installEventFilter(this);
    // Under Auto a flip wears the other pick, as picking it would.
    if (auto* hints = QGuiApplication::styleHints()) {
        connect(hints, &QStyleHints::colorSchemeChanged, this, [this] {
            if (colourMode() == QLatin1String("auto")) wearPicks({}, false, false);
            rewear();
            applyPalette();
            rebuildSettings();
        });
#if QT_VERSION >= QT_VERSION_CHECK(6, 10, 0)
        // high contrast asks for no transparency: drawn as Transparency effects Off
        const QAccessibilityHints* a11y = hints->accessibility();
        highContrast_ = a11y->contrastPreference() == Qt::ContrastPreference::HighContrast;
        effectsForced_ = highContrast_ || osReduced_;
        connect(a11y, &QAccessibilityHints::contrastPreferenceChanged, this, [this](Qt::ContrastPreference p) {
            highContrast_ = p == Qt::ContrastPreference::HighContrast;
            updateEffectsForced();
        });
#endif
    }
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
        // an older melo's centreScrub, onto the edit of each slot drawing Centre;
        // the write re-enters here with the key gone
        if (settings_->uiHas(QStringLiteral("centreScrub"))) {
            const QString mode = settings_->uiGet(QStringLiteral("centreScrub")).toString();
            QVariantMap set;
            if (mode == QLatin1String("under") || mode == QLatin1String("edge")) {
                const QString saved = settings_->uiGet("activeThemeId", activeId_).toString();
                const QJsonObject ts = themeSettingsOf(findTheme(saved));
                QVariantMap bySlot;
                for (const char* s : {"barMain", "barNp", "barMini"}) {
                    const QString slot = QLatin1String(s);
                    const QVariantMap edit = storedEdit(slot);
                    QString id = settings_->uiGet(slot).toString();
                    if (id.isEmpty()) id = ts.value(slot).toString();
                    if (id.isEmpty()) id = defaultSlotLayout(slot);
                    const bool centre = edit.isEmpty() ? id == QLatin1String("centre")
                                                       : edit.value(QStringLiteral("id")).toString() == QLatin1String("centre");
                    if (!centre) continue;
                    QVariantMap doc = edit.isEmpty() ? layoutDoc(QStringLiteral("centre")) : layoutOverride(slot);
                    doc[QStringLiteral("centreScrub")] = mode;
                    bySlot[slot] = doc;
                }
                if (!bySlot.isEmpty()) set = editsPatch(bySlot);
            }
            settings_->uiApply(set, {QStringLiteral("centreScrub")});
            return;
        }
        // an older melo's look as Modern with presets, once; the write re-enters
        // here with ui.themeModel set
        if (settings_->uiGet(QStringLiteral("themeModel"), 0).toInt() < ThemeMigration::kThemeModel
            && !migrationFailed_ && listed(QStringLiteral("modern"))) {
            if (migrateModel()) return;
            migrationFailed_ = true;
            // the next start migrates the look worn now, whatever is picked meanwhile
            if (!settings_->uiHas(QStringLiteral("migrationThemeId")) && settings_->uiHas(QStringLiteral("activeThemeId"))) {
                settings_->uiSet(QStringLiteral("migrationThemeId"), settings_->uiGet(QStringLiteral("activeThemeId")));
                return;   // re-enters with the key set
            }
        }
        // an older melo's menuBlur "on" or "off" as a bool, after the model migration
        // has read it; the write re-enters here
        if (settings_->uiGet(QStringLiteral("menuBlur")).typeId() == QMetaType::QString) {
            settings_->uiSet(QStringLiteral("menuBlur"), settings_->uiGet(QStringLiteral("menuBlur")).toString() == QLatin1String("on"));
            return;
        }
        // a built-in's old id, once; the write re-enters here with the new ones
        if (const QVariantMap renamed = renamedThemeKeys(settings_); !renamed.isEmpty()) {
            settings_->uiApply(renamed, {});
            return;
        }
        const QString saved = settings_->uiGet("activeThemeId", activeId_).toString();
        if (!saved.isEmpty() && saved != activeId_ && listed(saved)) {
            activeId_ = saved;
            applyPalette();
        }
        // picks, the mode and Transparency effects arrive here too
        rewear();
        // colour edits kept from before the role tree: what followed an edited role, said, once
        if (settings_->uiGet(QStringLiteral("roleTree"), 0).toInt() < ThemeFormat::kRoleTreeVersion) {
            QVariantMap set{{QStringLiteral("roleTree"), ThemeFormat::kRoleTreeVersion}};
            const QVariantMap over = settings_->uiGet(QStringLiteral("paletteOverrides"), QVariantMap{}).toMap();
            const QVariantMap uiOp = settings_->uiGet(QStringLiteral("opacity"), QVariantMap{}).toMap();
            if ((!over.isEmpty() || !uiOp.isEmpty()) && !wornTheme().isEmpty()) {
                const QString wornId = wornTheme().value(QStringLiteral("id")).toString();
                const QStringList pins = wornTheme().value(QStringLiteral("builtIn")).toBool()
                    ? ThemeFormat::builtInPins(wornId) : pinnedKeys_.value(wornId);
                const ThemeFormat::RoleTreeEdits e = ThemeFormat::editsForRoleTree(
                    themeTree(wornTheme()), pins, QJsonObject::fromVariantMap(over),
                    wornSettings().value(QStringLiteral("opacity")).toObject(), QJsonObject::fromVariantMap(uiOp));
                if (qEnvironmentVariableIsSet("MELO_THEME_DEBUG"))
                    std::fprintf(stderr, "[theme] role tree edits for %s: palette %s opacity %s\n", qPrintable(wornId),
                                 QJsonDocument(e.palette).toJson(QJsonDocument::Compact).constData(),
                                 QJsonDocument(e.opacity).toJson(QJsonDocument::Compact).constData());
                if (!e.palette.isEmpty()) {
                    QVariantMap next = over;
                    for (auto it = e.palette.constBegin(); it != e.palette.constEnd(); ++it) next[it.key()] = it.value().toVariant();
                    set[QStringLiteral("paletteOverrides")] = next;
                }
                if (!e.opacity.isEmpty()) {
                    QVariantMap next = uiOp;
                    for (auto it = e.opacity.constBegin(); it != e.opacity.constEnd(); ++it) next[it.key()] = it.value().toVariant();
                    set[QStringLiteral("opacity")] = next;
                }
            }
            settings_->uiApply(set, {});
            return;
        }
        rebuildSettings();
        // the write re-enters here with the stashes folded
        if (foldPresetEdits()) return;
        if (desktopColoursOnSlots()) return;
        // an edit is the worn slot's Custom now: the one kept there goes
        if (colourCustom()) {
            QVariantMap customs = settings_->uiGet(QStringLiteral("customColours"), QVariantMap{}).toMap();
            QVariantMap ours = customs.value(activeId_).toMap();
            if (ours.remove(customKey(wornKind()))) {
                if (ours.isEmpty()) customs.remove(activeId_); else customs[activeId_] = ours;
                settings_->uiSet(QStringLiteral("customColours"), customs);
                return;
            }
        }
        refreshCustoms();
        // a palette or tint edit arriving with the settings (from the sidecar at start, or an
        // edit) is drawn
        {
            const QVariantList edits{settings_->uiGet("paletteOverrides", QVariantMap{}),
                                     settings_->uiGet(QStringLiteral("tints"))};
            if (edits != lastPaletteEdits_ || !paletteRead_) {
                lastPaletteEdits_ = edits;
                paletteRead_ = true;
                applyPalette();
            }
        }
        // And a slot's arrangement, the same way: every write of one, an edit's,
        // an undo's or the sidecar's, is announced here. Not as themesChanged:
        // that re-keys every theme's tile, 90 ms a scrub change on Hi-Fi's alone.
        {
            const QVariantList over = storedEdits();
            if (over != lastLayouts_ || !layoutsRead_) {
                lastLayouts_ = over;
                syncInline();
                ++layoutsGen_;
                emit layoutsChanged();
                // the first is the settings' arrival: what reads the profile re-reads it
                if (!layoutsRead_) { layoutsRead_ = true; announceThemes(); }
            }
        }
    });
}

static QByteArray docHash(const QJsonObject& t) {
    return QCryptographicHash::hash(QJsonDocument(t).toJson(QJsonDocument::Compact), QCryptographicHash::Sha1);
}

// A quit mid-import waits for the picture being checked, then drops the import.
ThemeStore::~ThemeStore() {
    importQueue_.clear();
    if (importJob_) importJob_->watcher->cancel();
    importPool_->waitForDone();
    if (importJob_) QDir(importJob_->staged).removeRecursively();
}

void ThemeStore::addBundledThemes(const QString& dir) {
    const QDir root(dir);
    splashDir_ = QFileInfo(dir).absolutePath() + QStringLiteral("/splash");
    // the default theme leads the list, the rest by name
    QStringList ids = root.entryList(QDir::Dirs | QDir::NoDotAndDotDot, QDir::Name);
    if (ids.removeOne(QStringLiteral("modern"))) ids.prepend(QStringLiteral("modern"));
    for (const QString& id : std::as_const(ids)) {
        QFile f(root.filePath(id + QStringLiteral("/theme.json")));
        if (!f.open(QIODevice::ReadOnly)) continue;
        QJsonObject t = ThemeMigration::upToFormat(migratedTheme(QJsonDocument::fromJson(f.readAll()).object()));
        if (t["version"].toInt() < ThemeFormat::kThemeMinVersion || listed(id)) continue;
        t["id"] = id;
        // an older file's layouts, then its bars
        QJsonObject layouts = t.take(QStringLiteral("layouts")).toObject();
        const QJsonObject bars = t.take(QStringLiteral("bars")).toObject();
        for (auto it = bars.constBegin(); it != bars.constEnd(); ++it) layouts[it.key()] = it.value();
        for (auto it = layouts.constBegin(); it != layouts.constEnd(); ++it) {
            if (isBuiltInLayout(it.key())) continue;
            const BarEntry e = barEntry(it.key(), it.value(), bars.contains(it.key()));
            const QJsonObject body = ThemeFormat::stackLayout(ThemeAssets::resolved(e.doc, root.filePath(id)), e.format);
            builtInPresets_.append(QJsonObject{{"id", it.key()}, {"name", e.name},
                                               {"kind", "layout"}, {"body", body}, {"builtIn", true}});
            bundledLayouts_.append(it.key());
        }
        t["builtIn"] = true;
        const QJsonValue shipped = t.value(QStringLiteral("presets"));
        loadThemePresets(t);
        builtIns_.append(ListedTheme{id, t["name"].toString(), root.filePath(id), true, t["parts"].toObject(), ++revs_, docHash(t),
                                     t.value(QStringLiteral("presets")) != shipped});
    }
    announceThemes();
    // the worn theme may be one of them
    rewear();
    rebuildSettings();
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
        // a file copied in by hand is held to the import's limits
        if (const QString why = ThemeAssets::checkStructure(raw); !why.isEmpty()) {
            std::fprintf(stderr, "[theme] skipped %s: %s\n", qPrintable(name), qPrintable(why));
            continue;
        }
        QJsonObject t = migratedTheme(raw);
        // builtIn marks the compiled-in themes: a file never sets it, and one that does loses it
        t.remove(QStringLiteral("builtIn"));
        // the bars (an older file's layouts) a theme file carries become custom
        // layouts, and its slots point at them; the file is rewritten without them
        if (t.contains("layouts") || t.contains("bars")) {
            QJsonObject layouts = t["layouts"].toObject();
            const QJsonObject bars = t["bars"].toObject();
            for (auto it = bars.constBegin(); it != bars.constEnd(); ++it) layouts[it.key()] = it.value();
            QJsonObject ts = t["settings"].toObject();
            const QString pics = ThemeAssets::assetDir(themesDir_, t["id"].toString());
            for (auto it = layouts.constBegin(); it != layouts.constEnd(); ++it) {
                const BarEntry e = barEntry(it.key(), it.value(), bars.contains(it.key()));
                const QJsonObject body = ThemeAssets::resolved(e.doc, pics);
                const QString nid = addLayout(body, e.name, e.format);
                for (const char* slot : {"barMain", "barNp", "barMini"})
                    if (ts[QLatin1String(slot)].toString() == it.key()) ts[QLatin1String(slot)] = nid;
            }
            t["settings"] = ts;
            t.remove(QStringLiteral("layouts"));
            t.remove(QStringLiteral("bars"));
        }
        t = centreScrubMoved(t);
        const bool moved = t != raw;
        if (moved) writeUserTheme(t, true);
        // read as v12 here; the file says so at its next save
        {
            QStringList pinned;
            t = ThemeMigration::upToFormat(t, &pinned);
            if (!pinned.isEmpty()) pinnedKeys_[t.value(QStringLiteral("id")).toString()] = pinned;
        }
        const QString id = t["id"].toString();
        userThemes_.append(ListedTheme{id, t["name"].toString(), dir.filePath(name), false, t["parts"].toObject(), ++revs_, docHash(t), false});
        // a file this load rewrote is kept as read: reading it again would redo the move
        if (moved) held_.insert(id, ThemeAssets::resolved(t, ThemeAssets::assetDir(themesDir_, id)));
    }
}

// the files as they are, before any reading of them as today's
bool ThemeStore::migrateModel() {
    QList<QJsonObject> files;
    const QDir dir(themesDir_);
    for (const QString& name : dir.entryList({"*.json"}, QDir::Files, QDir::Name)) {
        QFile f(dir.filePath(name));
        if (!f.open(QIODevice::ReadOnly)) continue;
        const QJsonObject t = QJsonDocument::fromJson(f.readAll()).object();
        if (!t["id"].toString().isEmpty() && t["version"].toInt() >= ThemeFormat::kThemeMinVersion) files << t;
    }
    QVariantMap ui = settings_->uiAll();
    const QString was = QStringLiteral("migrationThemeId");
    if (ui.contains(was)) ui[QStringLiteral("activeThemeId")] = ui.take(was);
    QList<QJsonObject> builtIns;
    for (const ListedTheme& e : std::as_const(builtIns_)) builtIns << findTheme(e.id);
    ThemeMigration::MigrationResult r = ThemeMigration::migrateToPresets(ui, files, legacyBuiltIns(), builtIns, keysOfParts());
    if (settings_->uiHas(was)) {
        r.unset << was;
        if (!r.set.contains(QStringLiteral("activeThemeId")))
            r.set[QStringLiteral("activeThemeId")] = ui.value(QStringLiteral("activeThemeId"));
    }
    bool written = true;
    for (const QJsonObject& t : r.newThemes) written = writeUserTheme(t) && written;
    if (!r.newThemes.isEmpty()) {
        loadUserThemes();
        announceThemes();
    }
    if (qEnvironmentVariableIsSet("MELO_THEME_DEBUG"))
        std::fprintf(stderr, "[theme] migrated %s: set %s; unset %s; %d theme files\n",
                     qPrintable(settings_->uiGet("activeThemeId").toString()), qPrintable(QStringList(r.set.keys()).join(',')),
                     qPrintable(r.unset.join(',')), int(r.newThemes.size()));
    if (!written) {
        std::fprintf(stderr, "[theme] migration waits: a theme file in %s could not be written\n", qPrintable(themesDir_));
        return false;
    }
    settings_->uiApply(r.set, r.unset);   // re-enters changed() with themeModel set
    return true;
}

const ThemeStore::ListedTheme* ThemeStore::listed(const QString& asked) const {
    const QString id = renamedTheme(asked);
    for (const ListedTheme& e : builtIns_) if (e.id == id) return &e;
    for (const ListedTheme& e : userThemes_) if (e.id == id) return &e;
    return nullptr;
}
// a theme's document as loading made it
QJsonObject ThemeStore::readTheme(const ListedTheme& e) const {
    QFile f(e.builtIn ? e.path + QStringLiteral("/theme.json") : e.path);
    if (!f.open(QIODevice::ReadOnly)) return {};
    QJsonObject t = migratedTheme(QJsonDocument::fromJson(f.readAll()).object());
    if (e.builtIn) {
        t = ThemeMigration::upToFormat(t);
        t["id"] = e.id;
        t.remove(QStringLiteral("layouts"));
        t.remove(QStringLiteral("bars"));
        t["builtIn"] = true;
        loadThemePresets(t);
        return ThemeAssets::resolved(t, e.path);
    }
    t.remove(QStringLiteral("builtIn"));
    t = ThemeMigration::upToFormat(t);
    return ThemeAssets::resolved(t, ThemeAssets::assetDir(themesDir_, e.id));
}
QJsonObject ThemeStore::findTheme(const QString& asked) const {
    const QString id = renamedTheme(asked);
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

// every change to the list is announced, and the next read rebuilds it
void ThemeStore::announceThemes() {
    themesStale_ = true;
    ++themesGen_;
    emit themesChanged();
}
QVariantList ThemeStore::themes() const {
    if (!themesStale_) return themesCache_;
    QVariantList& out = themesCache_;
    out.clear();
    themesStale_ = false;
    // Names and file dates only: a theme's colours are read through themeResolved(), and a
    // palette per theme here would hold 4 MB from the first read.
    auto add = [&out](const ListedTheme& t) {
        const QString path = t.builtIn ? t.path + QStringLiteral("/theme.json") : t.path;
        out.append(QVariantMap{{"id", t.id}, {"name", t.name}, {"builtIn", t.builtIn},
                               {"modified", QFileInfo(path).lastModified().toMSecsSinceEpoch()}});
    };
    for (const auto& t : builtIns_) add(t);
    for (const auto& t : userThemes_) add(t);
    return out;
}

// One OS colour, by role. Roles QPalette lacks are derived from the ones it
// has, lighter on a dark scheme and darker on a light one, so a surface is
// always a step away from its window.
// "Up" is away from the window's own lightness.
static QColor stepAway(const QColor& from, int amount, bool dark) {
    return dark ? from.lighter(100 + amount) : from.darker(100 + amount);
}
static QColor systemRole(const QString& role) {
    const QPalette p = QGuiApplication::palette();
    const QColor window = p.color(QPalette::Window);
    const QColor text = p.color(QPalette::WindowText);
    const QColor accent = p.color(QPalette::Highlight);
    // The scheme as the palette itself reports it, not as a setting says: a
    // user with a dark scheme and a light theme file gets what they can see.
    const bool dark = window.lightness() < 128;
    auto step = [&](const QColor& from, int amount) { return stepAway(from, amount, dark); };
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
        // the swatches show desktop colours too
        // under Auto with no scheme reported, the palette's lightness is the flip
        QMetaObject::invokeMethod(this, [this] {
                paletteQueued_ = false;
                if (colourMode() == QLatin1String("auto")) wearPicks({}, false, false);
                rewear();
                applyPalette();
                rebuildSettings();
                emit presetsChanged();
            },
                                  Qt::QueuedConnection);
    }
    return QObject::eventFilter(obj, ev);
}

// a `~` key is a bar's inline look, drawn from its layout: never a palette entry
static bool isInlineKey(const QString& k) { return k.startsWith(QLatin1Char('~')); }

// The palette in use, tokens unresolved: the theme's, through a pointer if it
// names another's, with the edits made since on top. Those are
// ui.paletteOverrides, a role to an entry, and no file holds them until Save
// as theme.
QJsonObject ThemeStore::rawPalette() const {
    QJsonObject pal = themeTree(wornTheme());
    QVariantMap over = settings_->uiGet("paletteOverrides", QVariantMap{}).toMap();
    // an override written when the role was still called `field`
    if (over.contains("field") && !over.contains("button")) { over["button"] = over.take("field"); }
    // null unsets what the theme sets: a reset at a reach the file holds
    for (auto it = over.constBegin(); it != over.constEnd(); ++it) {
        if (it.value().isNull()) pal.remove(it.key());
        else pal[it.key()] = QJsonValue::fromVariant(it.value());
    }
    for (const QString& k : pal.keys()) if (isInlineKey(k)) pal.remove(k);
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
static QJsonArray tintsOf(const QJsonObject& src) {
    QJsonArray out = src["tints"].toArray();
    if (src["shift"].isObject()) out.prepend(QJsonObject{{"id", ThemeFormat::kAllShiftId}, {"shift", src["shift"]}});
    return out;
}
QJsonArray ThemeStore::baseTints(const QString& id) const {
    return tintsOf(paletteSource(id == activeId_ ? wornTheme() : findTheme(id)));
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
    const QVariantMap st = withSettingPictures(drawnSettings_);
    if (st != shownSettings_) { shownSettings_ = st; emit applying(); emit settingsChanged(); }
}

// a stack of plain colours draws as one colour: no layer renderer
static QVariant flattened(const QVariant& v) {
    if (v.typeId() != QMetaType::QVariantMap || !v.toMap().contains(QStringLiteral("layers"))) return v;
    return ThemeFormat::flatStack(QJsonValue::fromVariant(v)).toVariant();
}
// What a palette and its tints draw, its pictures swapped in: a commit and a
// picker's preview of the same value draw the same bytes.
QVariantMap ThemeStore::drawFrom(const QJsonObject& raw, const QJsonArray& tints) {
    // the palette is drawn afresh, ending any lever step shown over the last one
    if (!leverTint_.isEmpty()) { leverTint_.clear(); emit tintLevers(QString(), {}); }
    shownTints_ = tints;
    lastDrawn_ = drawnPalette(withInline(raw), tints);
    deriveInlineHovers(lastDrawn_);
    for (auto it = lastDrawn_.begin(); it != lastDrawn_.end(); ++it) it.value() = flattened(it.value());
    if (baker_->want(pictureSources(), ThemeFormat::allShift(shownTints_))) {
        const QVariantMap st = withSettingPictures(drawnSettings_);
        if (st != shownSettings_) { shownSettings_ = st; emit applying(); emit settingsChanged(); }
    }
    return withPictures(lastDrawn_);
}
void ThemeStore::applyPalette() {
    previewShown_ = false;
    const QVariantMap resolved = drawFrom(rawPalette(), currentTints());
    refreshCustoms();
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
    // an inline key that comes or goes moves only its own readers: no reader enumerates them
    const auto counts = [](const QString& k) { return !k.startsWith(QLatin1Char('~')); };
    bool keys = false;
    for (auto it = next.constBegin(); it != next.constEnd(); ++it) {
        const auto was = resolvedPalette_.constFind(it.key());
        if (was == resolvedPalette_.constEnd()) { keys = keys || counts(it.key()); moved << it.key(); }
        else if (was.value() != it.value()) moved << it.key();
    }
    for (auto it = resolvedPalette_.constBegin(); it != resolvedPalette_.constEnd(); ++it)
        if (!next.contains(it.key())) { keys = keys || counts(it.key()); moved << it.key(); }
    resolvedPalette_ = next;
    syncGlassBlur();
    // Each moved key notifies its own readers, and a binding reading two of them
    // runs twice; keys that come or go, or most of them moving, move every reader
    // once instead. The move first, so what paletteChanged runs reads roles
    // already re-read.
    const bool all = keys || moved.size() * 2 > next.size();
    if (qEnvironmentVariableIsSet("MELO_THEME_DEBUG"))
        std::fprintf(stderr, "[theme] palette moved %d of %d keys%s\n", int(moved.size()), int(next.size()), all ? ", all" : "");
    emit applying();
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
            // a layer, stop or halo may hold a desktop colour too
            QVariantMap o = ThemeFormat::withDesktopColours(entry, systemSentinel).toObject().toVariantMap();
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

// live appearance: defaults <- worn theme's settings <- ui.* overrides, then
// drawn under Amount, Transparency effects and Blur
void ThemeStore::rebuildSettings() {
    const QJsonObject themeSettings = wornSettings();
    if (qEnvironmentVariableIsSet("MELO_BG_DEBUG"))
        qDebug() << "[bg-debug] rebuildSettings active" << activeId_
                 << "themeHasBg" << themeSettings.contains("background")
                 << "uiHasBg" << settings_->uiHas("background")
                 << "userThemes" << userThemes_.size() << "dir" << themesDir_;
    QVariantMap out, base, own;
    const QJsonObject baseSettings = wornBaseSettings();
    for (const char* k : kAppearanceKeys) {
        const QString key = QLatin1String(k);
        if (themeSettings.contains(key) || settings_->uiHas(key)) own[key] = true;
        const QJsonValue drawnV = themeSettings.contains(key) ? themeSettings[key] : defaults_.value(key);
        const QJsonValue baseV = baseSettings.contains(key) ? baseSettings[key] : defaults_.value(key);
        if (settings_->uiHas(key)) {
            out[key] = uiOver(settings_, key, drawnV).toVariant();
            base[key] = uiOver(settings_, key, baseV).toVariant();
        } else {
            if (!drawnV.isUndefined()) out[key] = drawnV.toVariant();
            if (!baseV.isUndefined()) base[key] = baseV.toVariant();
        }
    }
    // a palette's own art reads as the palette draws it: its editor shows, and writes, the palette's
    if (!wornColour().isEmpty())
        for (const char* k : kAppearanceKeys) {
            const QString key = QLatin1String(k);
            if (!paletteSetting(key)) continue;
            if (out.contains(key)) base[key] = out.value(key); else base.remove(key);
        }
    // x- keys are a theme's own: carried through, ui over the theme
    const auto carry = [](QVariantMap& to, const QString& key, const QJsonValue& v) {
        if (key.startsWith(QLatin1String("x-")) && !v.isUndefined() && !v.isNull()) to[key] = v.toVariant();
    };
    for (auto it = themeSettings.constBegin(); it != themeSettings.constEnd(); ++it) carry(out, it.key(), it.value());
    for (auto it = baseSettings.constBegin(); it != baseSettings.constEnd(); ++it) carry(base, it.key(), it.value());
    const QVariantMap ui = settings_->uiAll();
    for (auto it = ui.constBegin(); it != ui.constEnd(); ++it) {
        carry(out, it.key(), QJsonValue::fromVariant(it.value()));
        carry(base, it.key(), QJsonValue::fromVariant(it.value()));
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
    const bool colCustom = colourCustom();
    const bool trCustom = transparencyCustom();
    bool dirty = colCustom || anyLayoutOverride();
    for (const QString& part : lookParts()) {
        if (dirty) break;
        if (part == QLatin1String("palette")) continue;
        for (const QString& k : keysFor(part)) {
            if (!settings_->uiHas(k)) continue;
            const QJsonValue want = themeSettings.contains(k) ? themeSettings[k] : defaults_.value(k);
            if (uiOver(settings_, k, want) != want) { dirty = true; break; }
        }
    }
    const QVariantMap drawn = withDrawn(out);
    if (qEnvironmentVariableIsSet("MELO_THEME_DEBUG")) {
        // as drawn
        const QVariantMap op = drawn.value(QStringLiteral("opacity")).toMap();
        std::fprintf(stderr, "[theme] %s  ground=%.2f  glassBlur=%s  window=%.2f "
                             "chrome=%.2f card=%.2f  (opacity map: %d entries)\n",
                     qPrintable(activeId_),
                     drawn.value(QStringLiteral("groundLevel"), -1).toDouble(),
                     qPrintable(drawn.value(QStringLiteral("glassBlur")).toString()),
                     op.value(QStringLiteral("window"), -1).toDouble(),
                     op.value(QStringLiteral("chrome"), -1).toDouble(),
                     op.value(QStringLiteral("card"), -1).toDouble(), int(op.size()));
    }
    const ListedTheme* active = listed(activeId_);
    const QString name = active ? active->name : QString();
    const bool builtIn = active && active->builtIn;
    // Active theme identity and custom flags notify on themeChanged too, so switching
    // between two themes with identical palettes and settings still notifies readers.
    const bool metaMoved = activeId_ != announcedId_ || name != announcedName_ || builtIn != announcedBuiltIn_
                           || colCustom != colourCustom_ || trCustom != transparencyCustom_;
    if (out != mergedSettings_ || drawn != drawnSettings_ || dirty != dirty_ || base != authoredBase_ || own != ownKeys_ || metaMoved) {
        const bool ownMoved = own != ownKeys_;
        ownKeys_ = own;
        const bool settingsMoved = out != mergedSettings_ || drawn != drawnSettings_ || base != authoredBase_;
        // authoredSettings notifies on settingsChanged too, so a move of it alone still tells its readers
        const bool authoredMoved = recordAdvanced_ ? out != mergedSettings_ : base != authoredBase_;
        mergedSettings_ = out;
        authoredBase_ = base;
        drawnSettings_ = drawn;
        dirty_ = dirty;
        announcedId_ = activeId_;
        announcedName_ = name;
        announcedBuiltIn_ = builtIn;
        colourCustom_ = colCustom;
        transparencyCustom_ = trCustom;
        if (settingsMoved) {
            wantPictures();
            const QVariantMap st = withSettingPictures(drawnSettings_);
            const bool shownMoved = st != shownSettings_;
            shownSettings_ = st;
            if (shownMoved || authoredMoved || ownMoved) { emit applying(); emit settingsChanged(); }
        } else if (ownMoved) {
            emit applying();
            emit settingsChanged();
        }
        emit themeChanged();
    }
    if (qEnvironmentVariableIsSet("MELO_THEME_DEBUG"))
        std::fprintf(stderr, "[theme] rebuild %s accent=%s\n", qPrintable(activeId_),
                     qPrintable(resolvedPalette_.value(QStringLiteral("accent")).toString()));
    // a slot may name another layout now
    syncInline();
}

QStringList ThemeStore::themeParts() const { return lookParts(); }
QMap<QString, QStringList> ThemeStore::keysOfParts() {
    QMap<QString, QStringList> m;
    for (const char* p : kThemeParts) m[QLatin1String(p)] = keysFor(QLatin1String(p));
    return m;
}
QStringList ThemeStore::partsOfTheme(const QString& id) const {
    const QJsonObject t = findTheme(id);
    QStringList out = ThemeFormat::partsOf(t, keysOfParts(), [this](const QString& i) { return findTheme(i); });
    out.removeIf([](const QString& p) { return isAppPart(p); });
    // Borders sits after Window
    if (hasBorders(t)) {
        const qsizetype w = lookParts().indexOf(QStringLiteral("window"));
        qsizetype at = 0;
        while (at < out.size() && lookParts().indexOf(out[at]) <= w) ++at;
        out.insert(at, QStringLiteral("borders"));
    }
    return out;
}
// the theme's settings with its pointers followed, its size and behaviour keys dropped
QJsonObject ThemeStore::themeSettingsOf(const QJsonObject& t) const {
    const auto lookup = [this](const QString& i) { return findTheme(i); };
    QJsonObject s = ThemeFormat::resolvedSettings(t, keysOfParts(), lookup);
    ThemeFormat::migrateGroundOrder(s, ThemeFormat::resolvedPalette(t, lookup));
    for (const char* p : {"size", "behaviour"})
        for (const QString& k : keysFor(QLatin1String(p))) s.remove(k);
    // the bar's swap takes the theme's `motion.swap` unless the theme sets its own
    const QJsonValue swap = s.value(QLatin1String("motion")).toObject().value(QLatin1String("swap"));
    if (!s.contains(QLatin1String("barSwapMs")) && swap.isDouble())
        s[QLatin1String("barSwapMs")] = std::clamp(swap.toDouble(), 0.0, 1000.0);
    return s;
}

void ThemeStore::setActive(const QString& id) { applyThemeParts(renamedTheme(id), themeParts()); }

// the theme's palette, edits aside
static QJsonObject themePaletteOf(const QJsonObject& theme, const std::function<QJsonObject(const QString&)>& lookup) {
    return ThemeFormat::resolvedPalette(theme, lookup);
}
bool ThemeStore::rolesDirty(const QStringList& roles, bool others) const {
    const QVariantMap over = settings_->uiGet("paletteOverrides", QVariantMap{}).toMap();
    if (over.isEmpty()) return false;
    const QJsonObject pal = themePaletteOf(wornTheme(), [this](const QString& i) { return findTheme(i); });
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
    const QJsonObject pal = themePaletteOf(wornTheme(), [this](const QString& i) { return findTheme(i); });
    return pal.contains(role) ? pal.value(role).toVariant() : QVariant();
}
QVariant ThemeStore::themeValue(const QString& key) const {
    const QJsonObject ts = wornSettings();
    return (ts.contains(key) ? ts[key] : defaults_.value(key)).toVariant();
}
bool ThemeStore::partDirty(const QString& part) const {
    if (part == QLatin1String("palette")) return rolesDirty({}, true) || tintsDirty();
    if (part == QLatin1String("player") && anyLayoutOverride()) return true;
    if (part == QLatin1String("borders") && rolesDirty(borderOverrides())) return true;
    const QJsonObject ts = wornSettings();
    for (const QString& k : keysFor(part)) {
        if (!settings_->uiHas(k)) continue;
        const QJsonValue want = ts.contains(k) ? ts[k] : defaults_.value(k);
        if (uiOver(settings_, k, want) != want) return true;
    }
    return false;
}
void ThemeStore::discardPart(const QString& part) {
    EditStep step(this);
    if (part == QLatin1String("palette")) { discardRoles({}, true); return; }
    // the player's arranged bars go with it
    if (part == QLatin1String("player"))
        for (const QLatin1String slot : { QLatin1String("barMain"), QLatin1String("barNp"), QLatin1String("barMini") })
            if (storedLayoutOverride(slot)) clearLayoutOverride(slot);
    settings_->uiApply({}, keysFor(part));   // rebuildSettings runs via changed()
}

void ThemeStore::applyThemeParts(const QString& id, const QStringList& parts) {
    const QJsonObject theme = findTheme(id);
    if (theme.isEmpty()) return;
    const bool takePalette = parts.contains(QStringLiteral("palette"));
    if (!takePalette && recordAdvanced_) return;   // Take parts waits while recording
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
    // A theme taken whole is worn in its presets: its keys are cleared, not
    // written, so a pick or a flip can move them.
    const QJsonObject ts = takePalette ? QJsonObject{} : merged(defaults_, themeSettingsOf(theme));
    const QJsonObject pp = ThemeFormat::partsPatch(ts, QJsonObject::fromVariantMap(mergedSettings_),
                                                   taken, takePalette ? kept : QStringList{});
    QVariantMap patch = pp["patch"].toObject().toVariantMap();
    QStringList clear;
    for (const auto& c : pp["clear"].toArray()) clear << c.toString();
    if (takePalette) {
        // Custom colours stay with the theme left, and the arriving one is worn
        // in its presets with its Custom one pick away
        QVariantMap customs = settings_->uiGet(QStringLiteral("customColours"), QVariantMap{}).toMap();
        const QVariantMap had = customs;
        const QString from = activeId_.isEmpty() ? QString() : wornColour();
        if (activeId_ != id && !from.isEmpty() && colourCustom()) {
            QVariantMap c{{QStringLiteral("from"), from}};
            const QVariantMap over = settings_->uiGet(QStringLiteral("paletteOverrides"), QVariantMap{}).toMap();
            if (!over.isEmpty()) c[QStringLiteral("paletteOverrides")] = over;
            if (settings_->uiHas(QStringLiteral("tints"))) c[QStringLiteral("tints")] = settings_->uiGet(QStringLiteral("tints"));
            const QJsonValue adv = presetEdits().value(from).toObject().value(QStringLiteral("advanced"));
            if (adv.isArray()) c[QStringLiteral("advanced")] = adv.toVariant();
            QVariantMap ours = customs.value(activeId_).toMap();
            ours[customKey(wornKind())] = c;
            customs[activeId_] = ours;
        }
        QVariantMap theirs = customs.value(id).toMap();
        for (auto it = theirs.begin(); it != theirs.end(); ++it) {
            QVariantMap c = it.value().toMap();
            c.remove(QStringLiteral("worn"));
            it.value() = c;
        }
        if (!theirs.isEmpty()) customs[id] = theirs;
        if (customs != had) patch[QStringLiteral("customColours")] = customs;
    }
    if (takePalette && has.contains(QStringLiteral("palette"))) {
        // the edits kept per preset go with the edits: a switch and Discard drop them
        QVariantMap edits = settings_->uiGet(QStringLiteral("presetEdits"), QVariantMap{}).toMap();
        if (edits.contains(id) || edits.contains(activeId_)) {
            edits.remove(id);
            edits.remove(activeId_);
            patch[QStringLiteral("presetEdits")] = edits;
        }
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
        if ((patch.contains(slot) || clear.contains(slot)) && storedLayoutOverride(slot)) clearLayoutOverride(slot);
    if (takePalette) clearHistory();
}

// Discard: back to the theme as its file has it — every part it has adopted
// wholesale, the palette overrides dropped
void ThemeStore::discard() {
    const QStringList parts = themeParts();
    const QString id = activeId_;
    // the theme's Custom colours go with its edits
    QVariantMap customs = settings_->uiGet(QStringLiteral("customColours"), QVariantMap{}).toMap();
    if (customs.remove(id)) settings_->uiSet(QStringLiteral("customColours"), customs);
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
        // a colour preset is worn over the file's palette, so it is not that palette
        if (!ThemePresets::colourPresets(active).isEmpty()) return {};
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
            const QJsonValue want = bs.contains(k) ? bs[k] : defaults_.value(k);
            const QJsonValue have = mergedSettings_.contains(k) ? QJsonValue::fromVariant(mergedSettings_.value(k))
                                                                : QJsonValue(QJsonValue::Undefined);
            if (have != want) { same = false; break; }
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
// out. With embedLayouts, each slot's bar travels under "bars", an unsaved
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
        QJsonObject bars;
        for (const char* slot : {"barMain", "barNp", "barMini"}) {
            const QString key = QLatin1String(slot);
            const QVariantMap doc = layoutOverride(key);
            if (hasLayoutOverride(key)) {
                const QString lid = QStringLiteral("live-") + key;
                bars[lid] = QJsonObject{{"name", layoutName(slotLayoutId(key))}, {"doc", QJsonObject::fromVariantMap(doc)}};
                settings[key] = lid;
                continue;
            }
            const QString lid = settings[key].toString();
            if (lid.isEmpty() || (isBuiltInLayout(lid) && !bundledLayouts_.contains(lid)) || bars.contains(lid)) continue;
            const QJsonObject p = findPreset(QStringLiteral("layout"), lid);
            if (!p.isEmpty()) bars[lid] = QJsonObject{{"name", p["name"]}, {"doc", ThemeFormat::stackLayout(p["body"].toObject(), ThemeFormat::kLayoutFormat)}};
        }
        if (!bars.isEmpty()) t["bars"] = bars;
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
    const QString chosen = choices.value(QStringLiteral("mode")).toString();
    const bool lightOrDark = chosen == QLatin1String("light") || chosen == QLatin1String("dark");
    const QString kind = lightOrDark ? chosen : wornKind();
    QVariantMap patch;
    if (choices.value(QStringLiteral("palette"), QStringLiteral("own")).toString() != QLatin1String("off")) {
        if (!ThemePresets::colourPresets(findTheme(activeId_)).isEmpty()) {
            carryPresets(t, shown, kind);
            // the copy offers both kinds: the one saved is worn
            if (wornKind() != kind) patch[QStringLiteral("colourMode")] = kind;
        } else if (lightOrDark) {
            // saved as Light or Dark: its colours are one preset of that kind
            t["presets"] = QJsonObject{{"colours", QJsonArray{QJsonObject{{"id", kind}, {"name", shown}, {"mode", kind}}}},
                                       {"default", QJsonObject{{"colours", kind}, {kind, kind}}}};
        }
    }
    t = adoptPictures(t);
    putTheme(t);
    writeUserTheme(t);
    announceThemes();
    if (!patch.isEmpty()) settings_->uiApply(patch, {});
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
    // ...nor is one the worn palette's entries already draw
    if (recordsSetting(key)) {
        const auto now = mergedSettings_.constFind(key);
        if ((!v.isValid() || v.isNull()) ? now == mergedSettings_.constEnd()
                                         : now != mergedSettings_.constEnd() && QJsonValue::fromVariant(*now) == QJsonValue::fromVariant(v))
            return;
    }
    EditStep step(this);
    // a slot's arrangement identical to its old layout would read as Custom on the new one
    if (slot && storedLayoutOverride(key) && !hasLayoutOverride(key))
        clearLayoutOverride(key);
    if (recordsSetting(key)) { recordSettings({{key, v}}); return; }
    // nothing, for a key the theme and the defaults leave unset: the override goes
    if (unset) {
        settings_->uiApply({}, {key});
        return;
    }
    settings_->uiSet(key, value);   // rebuildSettings runs via changed()
}

// size and behaviour are the user's, never a theme's
bool ThemeStore::recordsSetting(const QString& key) const {
    return (recordAdvanced_ || paletteSetting(key)) && !wornColour().isEmpty() && !keysFor(QStringLiteral("size")).contains(key)
           && !keysFor(QStringLiteral("behaviour")).contains(key);
}

// A map-valued key records only the roles that differ, merged into the entry in
// force that sets only that key. Opacity is diffed against the authored map the
// row copied and gives up only those roles in ui; any other key leaves ui whole.
void ThemeStore::recordSettings(const QVariantMap& values) {
    QJsonArray list = wornAdvanced();
    const QJsonObject drawnByTheme = merged(defaults_, wornSettings());
    const QJsonObject preAdvanced = merged(defaults_, wornBaseSettings());
    const QString tr = advancedTransparency(), mode = wornKind();
    QVariantMap patch;
    QStringList clear;
    for (auto it = values.constBegin(); it != values.constEnd(); ++it) {
        const QString& key = it.key();
        const bool roles = key == QLatin1String("opacity");
        const QJsonValue v = QJsonValue::fromVariant(it.value());
        const QJsonValue cur = roles ? QJsonValue::fromVariant(authoredSettings().value(key)) : drawnByTheme.value(key);
        if (!v.isObject() || !cur.isObject()) { recordInto(list, key, v); clear << key; continue; }
        const QJsonObject want = v.toObject(), now = cur.toObject();
        QJsonObject diff;
        QStringList gone;
        for (auto r = want.begin(); r != want.end(); ++r)
            if (now.value(r.key()) != r.value()) diff[r.key()] = r.value();
        for (auto r = now.begin(); r != now.end(); ++r)
            if (!want.contains(r.key())) gone << r.key();
        for (const QString& r : gone)
            recordInto(list, QStringLiteral("/settings/") + escapedPointer(key) + QLatin1Char('/') + escapedPointer(r), QJsonValue());
        if (roles) {
            if (settings_->uiHas(key)) {
                QVariantMap ui = settings_->uiGet(key).toMap();
                for (auto r = diff.begin(); r != diff.end(); ++r) ui.remove(r.key());
                for (const QString& r : gone) ui.remove(r);
                if (ui.isEmpty()) clear << key; else patch[key] = ui;
            }
        } else {
            clear << key;
        }
        if (diff.isEmpty()) continue;
        bool done = false;
        for (qsizetype i = list.size() - 1; i >= 0 && !done; --i) {
            QJsonObject e = list[i].toObject();
            if (!ThemePresets::holds(e.value(QStringLiteral("when")).toObject(), tr, mode, effectsOn())) continue;
            QJsonObject set = e.value(QStringLiteral("set")).toObject();
            const QString ptr = QStringLiteral("/settings/") + escapedPointer(key);
            if (set.size() != 1 || !set.value(ptr).isObject() || !e.value(QStringLiteral("add")).toObject().isEmpty()
                || !e.value(QStringLiteral("remove")).toArray().isEmpty()) continue;
            // a role back at its value before the entries leaves the entry; an emptied entry goes
            const QJsonObject pre = preAdvanced.value(key).toObject();
            QJsonObject m = set.value(ptr).toObject();
            for (auto r = diff.begin(); r != diff.end(); ++r) {
                if (pre.value(r.key()) == r.value()) m.remove(r.key());
                else m[r.key()] = r.value();
            }
            if (m.isEmpty()) {
                list.removeAt(i);
            } else {
                set[ptr] = m;
                e[QStringLiteral("set")] = set;
                list[i] = e;
            }
            done = true;
        }
        if (!done) {
            const QJsonObject pre = preAdvanced.value(key).toObject();
            for (auto r = diff.begin(); r != diff.end();)
                r = pre.value(r.key()) == r.value() ? diff.erase(r) : r + 1;
            if (!diff.isEmpty()) list.append(QJsonObject{{QStringLiteral("set"), QJsonObject{{QStringLiteral("/settings/") + escapedPointer(key), diff}}}});
        }
    }
    writeAdvanced(list, patch, clear);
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
    // Custom colours become a preset of their own; the one they were made on stays
    if (colourCustom() && !ThemePresets::colourPresets(t).isEmpty()) {
        saveCustomAsPreset();
        t = findTheme(id);
    }
    foldLayoutOverrides(id, t["name"].toString());
    // Never the drawn values: transparency edits over a worn preset are that
    // preset's, and the theme's own keys take only what was edited over them.
    QJsonObject settings = t.value("settings").toObject(), parts = t.value("parts").toObject();
    QJsonObject presets = t.value("presets").toObject();
    QJsonArray colours = presets.value("colours").toArray(), glass = presets.value("transparency").toArray();
    const qsizetype cAt = presetIndex(colours, wornColour()), tAt = presetIndex(glass, wornTransparency());
    const QJsonObject def = ThemePresets::defaults(t);
    if (cAt >= 0) {
        // All colours is the theme's, never a preset's; a borrowed palette's stays the lender's
        QJsonValue shift;
        for (const QJsonValue& v : currentTints())
            if (v.toObject().value("id").toString() == ThemeFormat::kAllShiftId) shift = v.toObject().value("shift");
        const QJsonValue had = t.contains("shift") ? t.value("shift") : paletteSource(t).value("shift");
        if (shift != had) {
            if (shift.isObject()) t["shift"] = shift; else t.remove("shift");
        }
    }
    QJsonObject glassBody;
    const QStringList glassKeys = ThemePresets::transparencyKeys();
    if (tAt >= 0 && transparencyCustom()) {
        QJsonObject p = glass[tAt].toObject();
        glassBody = currentTransparencyBody();
        for (auto it = glassBody.constBegin(); it != glassBody.constEnd(); ++it) p[it.key()] = it.value();
        glass[tAt] = p;
        presets["transparency"] = glass;
        if (def.value("transparency").toString() != p.value("id").toString()) glassBody = {};
    }
    if (!presets.isEmpty()) t["presets"] = presets;
    const QJsonObject own = merged(defaults_, themeSettingsOf(t));
    for (const QString& part : lookParts()) {
        if (!partDirty(part)) continue;
        if (part == QLatin1String("palette")) {
            if (cAt >= 0) continue;
            parts.remove(part);
            QJsonObject scopes;
            QJsonArray tints;
            t["palette"] = savedPalette(&scopes, &tints);
            if (scopes.isEmpty()) t.remove("scopes"); else t["scopes"] = scopes;
            writeTintsInto(t, tints);
            continue;
        }
        parts.remove(part);
        for (const QString& k : keysFor(part)) {
            if (tAt >= 0 && glassKeys.contains(k)) continue;
            if (settings_->uiHas(k)) settings[k] = uiOver(settings_, k, own.value(k));
            else if (own.contains(k)) settings[k] = own.value(k);
        }
    }
    // the default transparency preset's values are the theme's own too
    for (auto it = glassBody.constBegin(); it != glassBody.constEnd(); ++it) settings[it.key()] = it.value();
    t["settings"] = settings;
    if (parts.isEmpty()) t.remove("parts"); else t["parts"] = parts;
    const QJsonArray sw = unionById(QJsonArray::fromVariantList(themeSwatches(id)),
                                    swatchesFor(t["palette"].toObject(),
                                                settings_->uiGet("swatches", QVariantList{}).toList()));
    if (sw.isEmpty()) t.remove("swatches"); else t["swatches"] = sw;
    t = adoptPictures(t);
    putTheme(t);
    writeUserTheme(t);
    announceThemes();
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
    // with presets: the worn ones carry the edits and are the file's own values
    QJsonObject theme = lenderInlined(findTheme(activeId_));
    QJsonObject presets = theme.value("presets").toObject();
    if (!presets.isEmpty()) {
        QJsonArray colours = presets.value("colours").toArray(), glass = presets.value("transparency").toArray();
        const qsizetype cAt = presetIndex(colours, wornColour()), tAt = presetIndex(glass, wornTransparency());
        if (cAt >= 0 && colourCustom()) {
            QJsonObject p = colours[cAt].toObject();
            for (const char* k : {"tints", "refs", "advanced"}) p.remove(QLatin1String(k));
            const QJsonObject body = currentColourBody();
            for (auto it = body.constBegin(); it != body.constEnd(); ++it) p[it.key()] = it.value();
            colours[cAt] = p;
            presets["colours"] = colours;
        }
        if (tAt >= 0 && transparencyCustom()) {
            QJsonObject p = glass[tAt].toObject();
            const QJsonObject body = currentTransparencyBody();
            for (auto it = body.constBegin(); it != body.constEnd(); ++it) p[it.key()] = it.value();
            glass[tAt] = p;
            presets["transparency"] = glass;
        }
        theme["presets"] = presets;
        theme = exported(theme);
        t["presets"] = theme.value("presets");
        QJsonObject parts = t.value("parts").toObject();
        // drawn values carry the advanced entries, which the importer applies again
        const QString lender = theme.value("parts").toObject().value("palette").toString();
        const bool borrows = theme.value("palette").toObject().isEmpty() && !lender.isEmpty();
        if (cAt >= 0 && (borrows || (!parts.contains("palette") && !theme.value("palette").toObject().isEmpty()))) {
            for (const char* k : {"palette", "scopes", "tints"}) {
                if (theme.contains(QLatin1String(k))) t[QLatin1String(k)] = theme.value(QLatin1String(k));
                else t.remove(QLatin1String(k));
            }
            // a borrowed palette goes out as its pointer, the lender's shift the lender's
            if (borrows) {
                parts["palette"] = lender;
                t["parts"] = parts;
                if (!theme.contains("shift") && t.value("shift") == paletteSource(theme).value("shift")) t.remove("shift");
            }
        }
        QJsonObject settings = t.value("settings").toObject();
        const QVariantMap authored = authoredBase_;
        for (auto it = settings.begin(); it != settings.end(); ++it)
            if (authored.contains(it.key()) && !QStringList{"barMain", "barNp", "barMini"}.contains(it.key()))
                it.value() = QJsonValue::fromVariant(authored.value(it.key()));
        if (tAt >= 0 && !parts.contains("transparency") && !parts.contains("surfaces")) {
            const QJsonObject own = theme.value("settings").toObject();
            for (const QString& k : ThemePresets::transparencyKeys()) {
                if (own.contains(k)) settings[k] = own.value(k);
                else settings.remove(k);
            }
        }
        t["settings"] = settings;
    }
    return writeExport(t, path, liveTile());
}

// Export is always one archive: theme.json, its pictures and its tile.
bool ThemeStore::writeExport(const QJsonObject& t, const QString& path, const QPair<QString, QByteArray>& tile) {
    QString p = portalPath(path);
    const QString suffix = ThemeAssets::archiveSuffix();
    if (p.endsWith(QStringLiteral(".json"), Qt::CaseInsensitive)) p.chop(5);
    if (!p.endsWith(suffix, Qt::CaseInsensitive)) p += suffix;
    const QByteArray zip = ThemeAssets::pack(t, ThemeAssets::assetDir(themesDir_, t["id"].toString()), nullptr, tile.first, tile.second);
    QSaveFile f(p);
    if (!f.open(QIODevice::WriteOnly) || f.write(zip) < 0 || !f.commit()) {
        lastError_ = QStringLiteral("Could not write %1. Pick another folder.").arg(p);
        emit lastErrorChanged();
        return false;
    }
    return true;
}

QString ThemeStore::picture(const QString& src, double dpr) const {
    if (src.startsWith(QLatin1String("data:"), Qt::CaseInsensitive)) {
        auto it = pictureOk_.constFind(src);
        if (it == pictureOk_.constEnd()) it = pictureOk_.insert(src, ThemeAssets::checkDataUrl(src).isEmpty());
        return *it ? src : QString();
    }
    // a theme picture never comes from the network: file, qrc and image only
    if (!ThemeAssets::localScheme(src)) return {};
    const QString path = ThemeAssets::localPath(src);
    if (path.isEmpty()) return src;
    const QString hi = ThemeAssets::variant2x(path);
    const bool useHi = (dpr > 1 || !QFileInfo::exists(path)) && QFileInfo::exists(hi);
    const QString file = useHi ? hi : path;
    // a file copied in by hand is checked as an import is, once per path
    if (QFileInfo::exists(file)) {
        auto it = pictureOk_.constFind(file);
        if (it == pictureOk_.constEnd()) {
            const QString why = ThemeAssets::checkPictureFile(file);
            if (!why.isEmpty()) std::fprintf(stderr, "[theme] picture refused: %s\n", qPrintable(why));
            it = pictureOk_.insert(file, why.isEmpty());
        }
        if (!*it) return {};
    }
    return useHi ? QUrl::fromLocalFile(hi).toString() : src;
}

QString ThemeStore::pictureColour(const QString& src, double x, double y) const {
    const QString path = ThemeAssets::localPath(picture(src, 2));
    if (path.isEmpty()) return {};
    QImageReader r(path);
    if (!ThemeAssets::pin(r, path)) return {};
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
    // the file under "bars", so the bar it draws arrives with it
    {
        const QJsonObject ts = t["settings"].toObject();
        QJsonObject bars;
        for (const char* slot : {"barMain", "barNp", "barMini"}) {
            const QString lid = ts[QLatin1String(slot)].toString();
            if (lid.isEmpty() || (isBuiltInLayout(lid) && !bundledLayouts_.contains(lid)) || bars.contains(lid)) continue;
            const QJsonObject p = findPreset(QStringLiteral("layout"), lid);
            if (!p.isEmpty()) bars[lid] = QJsonObject{{"name", p["name"]}, {"doc", ThemeFormat::stackLayout(p["body"].toObject(), ThemeFormat::kLayoutFormat)}};
        }
        // a file carrying bars is format 13, whatever version it was saved at
        if (!bars.isEmpty()) {
            t["bars"] = bars;
            t["version"] = std::max(t["version"].toInt(), kThemeVersion);
        }
    }
    t = exported(lenderInlined(t));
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

QStringList ThemeStore::splashLooks() const {
    QFile f(splashDir_ + QStringLiteral("/looks.json"));
    QStringList out;
    if (splashDir_.isEmpty() || !f.open(QIODevice::ReadOnly)) return out;
    for (const QJsonValue& v : QJsonDocument::fromJson(f.readAll()).array())
        out << v.toObject().value(QStringLiteral("name")).toString();
    return out;
}

QVariantMap ThemeStore::splashLook(const QString& name) const {
    QFile f(splashDir_ + QStringLiteral("/looks.json"));
    if (splashDir_.isEmpty() || !f.open(QIODevice::ReadOnly)) return {};
    for (const QJsonValue& v : QJsonDocument::fromJson(f.readAll()).array())
        if (v.toObject().value(QStringLiteral("name")).toString() == name) return v.toObject().toVariantMap();
    return {};
}

QVariantMap ThemeStore::startupFile(const QString& path) const {
    if (meloRefuseFromPlugin("ThemeBackend.startupFile")) return {};
    const QString p = portalPath(path);
    QFile f(p);
    if (!f.open(QIODevice::ReadOnly))
        return QJsonObject{{"ok", false}, {"error", QStringLiteral("cannot read the file")}}.toVariantMap();
    const QByteArray bytes = f.read(ThemeAssets::kMaxPictureBytes + 1);
    const QString name = QFileInfo(p).fileName();
    const QString why = ThemeAssets::checkAsset(name, bytes);
    if (!why.isEmpty()) return QJsonObject{{"ok", false}, {"error", why}}.toVariantMap();
    // A copy under the themes folder: Save copies it into the theme's own
    // (adoptPictures), so the theme keeps it when the original moves.
    const QString clean = ThemeAssets::cleanName(name);
    const QString staged = themesDir_ + QStringLiteral("/.picked/") + clean;
    QDir().mkpath(QFileInfo(staged).absolutePath());
    QSaveFile out(staged);
    if (clean.isEmpty() || !out.open(QIODevice::WriteOnly) || out.write(bytes) != bytes.size() || !out.commit())
        return QJsonObject{{"ok", false}, {"error", QStringLiteral("cannot copy the file")}}.toVariantMap();
    return QJsonObject{{"ok", true}, {"ref", QUrl::fromLocalFile(staged).toString()}}.toVariantMap();
}

// ---- import: read and checked on importPool_, applied on the GUI thread ----

QString ThemeStore::stagingDir(int seq) const {
    return themesDir_ + QStringLiteral("/.importing/") + QString::number(seq);
}

// Touches no GUI object: it runs on importPool_.
ThemeStore::ImportRead ThemeStore::readImport(const QString& file, const QString& staged,
                                              const std::function<bool(int, int)>& step) {
    ImportRead r;
    r.staged = staged;
    QFile f(file);
    if (!f.open(QIODevice::ReadOnly) || f.size() > qint64(64) << 20) { r.unreadable = true; return r; }
    const QByteArray bytes = f.readAll();
    f.close();
    // an archive carries its pictures; a loose file's sit beside it
    r.bundle = ThemeAssets::looksLikeArchive(bytes)
        ? ThemeAssets::readArchive(bytes, step) : ThemeAssets::readLoose(file, bytes, step);
    if (!r.bundle.error.isEmpty() || r.bundle.stopped) return r;
    if (!ThemeAssets::install(r.bundle, staged, &r.installError)) QDir(staged).removeRecursively();
    r.bundle.pictures.clear();   // on disk now
    return r;
}

QString ThemeStore::importTheme(const QString& path) {
    if (meloRefuseFromPlugin("ThemeBackend.importTheme")) return {};
    return applyImport(path, readImport(portalPath(path), stagingDir(++importSeq_), {}));
}

int ThemeStore::startImport(const QString& path) {
    if (meloRefuseFromPlugin("ThemeBackend.startImport")) return 0;
    const int ticket = ++importSeq_;
    importQueue_.append({ticket, path});
    nextImport();
    return ticket;
}

void ThemeStore::cancelImport(int ticket) {
    if (meloRefuseFromPlugin("ThemeBackend.cancelImport")) return;
    for (qsizetype i = 0; i < importQueue_.size(); ++i)
        if (importQueue_[i].first == ticket) { importQueue_.removeAt(i); return; }
    if (!importJob_ || importJob_->ticket != ticket || importJob_->cancelled) return;
    importJob_->cancelled = true;
    importJob_->watcher->cancel();
    importTicket_ = importDone_ = importTotal_ = 0;
    emit importProgressChanged();
}

void ThemeStore::nextImport() {
    if (importJob_ || importQueue_.isEmpty()) return;
    const auto [ticket, path] = importQueue_.takeFirst();
    importJob_ = std::make_unique<ImportJob>();
    importJob_->ticket = ticket;
    importJob_->path = path;
    importJob_->staged = stagingDir(ticket);
    auto* w = new QFutureWatcher<ImportRead>(this);
    importJob_->watcher = w;
    const auto progress = [this, w] {
        if (!importJob_ || importJob_->watcher != w || importJob_->cancelled) return;
        importDone_ = w->progressValue();
        importTotal_ = w->progressMaximum();
        emit importProgressChanged();
    };
    connect(w, &QFutureWatcherBase::progressRangeChanged, this, progress);
    connect(w, &QFutureWatcherBase::progressValueChanged, this, progress);
    connect(w, &QFutureWatcherBase::finished, this, &ThemeStore::importRead);
    auto promise = std::make_shared<QPromise<ImportRead>>();
    w->setFuture(promise->future());
    importTicket_ = ticket;
    importDone_ = importTotal_ = 0;
    emit importProgressChanged();
    promise->start();
    importPool_->start([promise, file = portalPath(path), staged = importJob_->staged] {
        const auto step = [&promise](int done, int total) {
            if (promise->isCanceled()) return false;
            if (done == 0) promise->setProgressRange(0, total);
            promise->setProgressValue(done);
            return true;
        };
        ImportRead r = readImport(file, staged, step);
        if (!promise->isCanceled()) promise->addResult(std::move(r));
        promise->finish();
    });
}

void ThemeStore::importRead() {
    const std::unique_ptr<ImportJob> job = std::move(importJob_);
    if (!job) return;
    job->watcher->disconnect(this);
    job->watcher->deleteLater();
    const QFuture<ImportRead> f = job->watcher->future();
    if (job->cancelled || f.isCanceled() || f.resultCount() == 0) {
        QDir(job->staged).removeRecursively();
        if (importTicket_) {
            importTicket_ = importDone_ = importTotal_ = 0;
            emit importProgressChanged();
        }
    } else {
        // one step on this thread, so the theme arrives whole
        QElapsedTimer applying;
        applying.start();
        const QString id = applyImport(job->path, f.result());
        std::fprintf(stderr, "[theme] import %d applied in %lld ms\n", job->ticket, qint64(applying.elapsed()));
        importTicket_ = importDone_ = importTotal_ = 0;
        emit importProgressChanged();
        if (id.isEmpty()) emit importFailed(job->ticket, lastError_);
        else emit importFinished(job->ticket, id);
    }
    nextImport();
}

QString ThemeStore::applyImport(const QString& path, ImportRead&& r) {
    lastError_.clear();
    emit lastErrorChanged();
    const auto fail = [&](const QString& why) {
        if (!r.staged.isEmpty()) QDir(r.staged).removeRecursively();
        lastError_ = why;
        emit lastErrorChanged();
        return QString();
    };
    const QString notTheme = QStringLiteral("Not a melo theme file. Pick a .json or %1 exported by melo.")
                                 .arg(ThemeAssets::archiveSuffix());
    if (r.unreadable) return fail(notTheme);
    if (r.bundle.stopped) return fail({});
    const ThemeAssets::Bundle& bundle = r.bundle;
    if (!bundle.error.isEmpty()) {
        std::fprintf(stderr, "[theme] refusing %s — %s\n", qPrintable(path), qPrintable(bundle.error));
        return fail(bundle.error);
    }
    QJsonObject t = ThemeMigration::inlineRetired(migratedTheme(bundle.theme), legacyBuiltIns(), keysOfParts());
    t = ThemeMigration::upToFormat(t);
    // a theme without a palette is not one; settings may legitimately be empty
    if (t.isEmpty() || !t.contains("palette")) return fail(notTheme);
    if (t["version"].toInt() < ThemeFormat::kThemeMinVersion)
        return fail(QStringLiteral("theme version %1; this build reads %2")
                        .arg(t["version"].toInt()).arg(ThemeFormat::kThemeMinVersion));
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
            const QString why = QStringLiteral("not a colour: %1").arg(bad.join(QStringLiteral(", ")));
            std::fprintf(stderr, "[theme] refusing %s — %s\n", qPrintable(path), qPrintable(why));
            return fail(why);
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
        if (!r.installError.isEmpty()) return fail(r.installError);
        if (QFileInfo::exists(r.staged)) {
            if (QFileInfo::exists(dir)) QDir(dir).removeRecursively();
            if (dir.isEmpty() || !QDir().rename(r.staged, dir)) return fail(QStringLiteral("Could not write the theme's pictures."));
            QDir().rmdir(QFileInfo(r.staged).absolutePath());
        }
        t = ThemeAssets::resolved(t, dir);
    }
    // the bars (an older file's layouts) it carries become custom layouts
    // here, under fresh ids, with their pictures, and its slots are pointed at them
    if (t.contains("layouts") || t.contains("bars")) {
        QJsonObject layouts = t["layouts"].toObject();
        const QJsonObject bars = t["bars"].toObject();
        for (auto it = bars.constBegin(); it != bars.constEnd(); ++it) layouts[it.key()] = it.value();
        QJsonObject ts = t["settings"].toObject();
        QHash<QString, QString> fresh;
        trustedPictures_ = ThemeAssets::assetDir(themesDir_, id);   // checked as they were read
        for (auto it = layouts.constBegin(); it != layouts.constEnd(); ++it) {
            const BarEntry e = barEntry(it.key(), it.value(), bars.contains(it.key()));
            // a bundled theme's bar, unchanged, stays that bar
            if (bundledLayouts_.contains(it.key())
                && findPreset(QStringLiteral("layout"), it.key()).value("body").toObject() == ThemeFormat::stackLayout(e.doc, e.format)) {
                fresh[it.key()] = it.key();
                continue;
            }
            fresh[it.key()] = addLayout(e.doc, e.name, e.format);
        }
        trustedPictures_.clear();
        for (const char* slot : {"barMain", "barNp", "barMini"}) {
            const QString lid = ts[QLatin1String(slot)].toString();
            if (fresh.contains(lid)) ts[QLatin1String(slot)] = fresh[lid];
        }
        t["settings"] = ts;
        t.remove(QStringLiteral("layouts"));
        t.remove(QStringLiteral("bars"));
    }
    t = centreScrubMoved(t);
    putTheme(t);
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

    announceThemes();
    return id;
}

void ThemeStore::deleteTheme(const QString& id) {
    if (meloRefuseFromPlugin("ThemeBackend.deleteTheme")) return;
    for (int i = 0; i < userThemes_.size(); ++i) {
        if (userThemes_[i].id == id) {
            dropTheme(id);
            QFile::remove(themesDir_ + "/" + id + ".json");
            QVariantMap customs = settings_->uiGet(QStringLiteral("customColours"), QVariantMap{}).toMap();
            if (customs.remove(id)) settings_->uiSet(QStringLiteral("customColours"), customs);
            const QString pics = ThemeAssets::assetDir(themesDir_, id);
            if (!pics.isEmpty()) QDir(pics).removeRecursively();
            announceThemes();
            if (activeId_ == id) setActive(QStringLiteral("modern"));
            return;
        }
    }
}

// An edit to a colour is an override, not a write to a file: the theme
// stays what it is and the look is Custom until Save as theme.
void ThemeStore::setPaletteColor(const QString& key, const QVariant& value) {
    if (isInlineKey(key)) { endPreview(); return; }
    // unwrapJs FIRST: the picker hands over a JS object for anything that is
    // not a plain colour, and fromVariant turns an unwrapped one into null.
    const QVariant v = QJsonValue::fromVariant(unwrapJs(value)).toVariant();
    if (overridesHold({{key, v}})) { endPreview(); return; }
    EditStep step(this);
    QVariantMap over = settings_->uiGet("paletteOverrides", QVariantMap{}).toMap();
    over[key] = v;
    if (recordPalette({{key, over.value(key)}})) return;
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
    QVariantMap set;
    for (auto it = in.constBegin(); it != in.constEnd(); ++it) {
        if (isInlineKey(it.key())) continue;
        const QVariant v = QJsonValue::fromVariant(unwrapJs(it.value())).toVariant();
        over[it.key()] = set[it.key()] = v;
    }
    if (set.isEmpty()) { endPreview(); return; }
    if (recordPalette(set)) return;
    settings_->uiSet("paletteOverrides", over);
    applyPalette();
    if (qEnvironmentVariableIsSet("MELO_THEME_DEBUG"))
        std::fprintf(stderr, "[theme] set %d roles\n", int(in.size()));
}

void ThemeStore::previewPaletteColor(const QString& key, const QVariant& value) {
    previewPalette(QVariantMap{{key, unwrapJs(value)}});
}
// drawn as setPalette's write would be; a null unsets the key
void ThemeStore::previewPalette(const QVariant& values) {
    const QVariantMap in = unwrapJs(values).toMap();
    QJsonObject raw = rawPalette();
    for (auto it = in.constBegin(); it != in.constEnd(); ++it) {
        if (isInlineKey(it.key())) continue;
        if (qEnvironmentVariableIsSet("MELO_THEME_DEBUG"))
            std::fprintf(stderr, "[theme] preview %s <- %s\n", qPrintable(it.key()),
                         QJsonDocument::fromVariant(unwrapJs(it.value())).toJson(QJsonDocument::Compact).constData());
        const QJsonValue e = QJsonValue::fromVariant(unwrapJs(it.value()));
        if (e.isNull() || e.isUndefined()) raw.remove(it.key());
        else raw[it.key()] = e;
    }
    showPreview(raw, currentTints());
}
// a preview drawn by showPreview goes, the store drawn as it is; false when none is
bool ThemeStore::endPreview() {
    if (!previewShown_) return false;
    applyPalette();
    return true;
}

// ---- presets: one part of a look, on its own --------------------------

// A saved layout is presets/bar/<id>.json, its pictures in presets/bar/<id>/.
// An older melo's is presets/layout/<id>.json: read while no bar file has its
// id, never written.
static QString barFolder() { return QStringLiteral("bar"); }
static QString oldLayoutFolder() { return QStringLiteral("layout"); }
static QString layoutPictureDir(const QString& presetsDir, const QString& id, const QString& folder = barFolder()) {
    return ThemeAssets::assetDir(presetsDir + QLatin1Char('/') + folder, id);
}
static bool sameOrFree(const QString& from, const QString& to) {
    if (!QFileInfo::exists(to)) return true;
    QFile a(from), b(to);
    return a.open(QIODevice::ReadOnly) && b.open(QIODevice::ReadOnly) && a.readAll() == b.readAll();
}
// Only what an imported theme's picture may be is copied: a picture, at most 16 MB.
// One under `trusted` passed the import's checks already.
static bool isPictureFile(const QString& path, const QString& trusted = {}) {
    const QFileInfo fi(path);
    if (!fi.isFile() || fi.size() > ThemeAssets::kMaxPictureBytes) return false;
    if (!trusted.isEmpty() && path.startsWith(trusted + QLatin1Char('/'))) return true;
    QFile f(path);
    return f.open(QIODevice::ReadOnly) && ThemeAssets::checkPicture(path, f.readAll()).isEmpty();
}
// Pictures kept anywhere else are copied into `dir`, so the layout outlives where they came from.
static QJsonObject ownedPictures(const QJsonObject& body, const QString& dir, const QString& trusted = {}) {
    if (dir.isEmpty()) return body;
    const QString root = dir + QLatin1Char('/');
    return ThemeAssets::mapPictures(body, [&](const QString& ref) {
        const QString path = ThemeAssets::localPath(ref);
        if (path.isEmpty() || path.startsWith(root)) return ref;
        const QString hi = ThemeAssets::variant2x(path);
        const bool has1 = isPictureFile(path, trusted), has2 = isPictureFile(hi, trusted);
        if (!has1 && !has2) return ref;
        const QFileInfo fi(path);
        const QString stem = QStringLiteral("pictures/") + fi.completeBaseName();
        const QString ext = fi.suffix().isEmpty() ? QString() : QLatin1Char('.') + fi.suffix();
        for (int i = 1; i < 1000; ++i) {
            const QString name = ThemeAssets::cleanName(i == 1 ? stem + ext : stem + QLatin1Char('-') + QString::number(i) + ext);
            if (name.isEmpty()) return ref;
            const QString to = root + name, to2 = ThemeAssets::variant2x(to);
            if (!(has1 ? sameOrFree(path, to) : !QFileInfo::exists(to)) || !(has2 ? sameOrFree(hi, to2) : !QFileInfo::exists(to2))) continue;
            bool any = false;
            for (const auto& [from, dest, ok] : {std::tuple{path, to, has1}, std::tuple{hi, to2, has2}}) {
                if (!ok) continue;
                QDir().mkpath(QFileInfo(dest).absolutePath());
                if (QFileInfo::exists(dest)) { any = true; continue; }
                any = QFile::copy(from, dest) || any;
            }
            return any ? QUrl::fromLocalFile(to).toString() : ref;
        }
        return ref;
    });
}

void ThemeStore::loadUserPresets() {
    userPresets_.clear();
    for (const char* k : kPresetKinds) {
        const QString kind = QLatin1String(k);
        if (kind == QLatin1String("layout")) {
            QSet<QString> seen;
            for (const QString& folder : {barFolder(), oldLayoutFolder()}) {
                const QDir dir(presetsDir_ + QLatin1Char('/') + folder);
                const bool now = folder == barFolder();
                for (const QString& name : dir.entryList({"*.json"}, QDir::Files, QDir::Name)) {
                    QFile f(dir.filePath(name));
                    if (!f.open(QIODevice::ReadOnly)) continue;
                    const QJsonObject o = QJsonDocument::fromJson(f.readAll()).object();
                    const QString id = o["id"].toString();
                    const QJsonObject body = o[now ? QLatin1String("doc") : QLatin1String("body")].toObject();
                    // an id names its own file and nothing else
                    if (!ThemeAssets::plainId(id) || id + QStringLiteral(".json") != name || body.isEmpty() || seen.contains(id)) continue;
                    seen.insert(id);
                    QJsonObject p{{"id", id}, {"name", o["name"]}, {"kind", kind}, {"body", ThemeFormat::stackLayout(body, now ? ThemeFormat::kLayoutFormat : 0)}};
                    if (now && o["format"].toInt() > ThemeFormat::kLayoutFormat) p["format"] = o["format"];
                    userPresets_.append(ThemeAssets::resolved(p, layoutPictureDir(presetsDir_, id, folder)));
                }
            }
            continue;
        }
        const QDir dir(presetsDir_ + "/" + kind);
        for (const QString& name : dir.entryList({"*.json"}, QDir::Files, QDir::Name)) {
            QFile f(dir.filePath(name));
            if (!f.open(QIODevice::ReadOnly)) continue;
            QJsonObject p = migratedPreset(QJsonDocument::fromJson(f.readAll()).object());
            if (!ThemeAssets::plainId(p["id"].toString()) || p["id"].toString() + QStringLiteral(".json") != name) continue;
            p["kind"] = kind;          // the folder is the authority, not the file
            p.remove(QStringLiteral("builtIn"));
            userPresets_.append(p);
        }
    }
    if (builtInPresets_.isEmpty()) builtInPresets_ = builtInPresets();
}

// a layout preset as its file: { id, name, kind, format, doc }; a newer file keeps its format
static QJsonObject layoutFile(const QJsonObject& preset) {
    return {{"id", preset["id"]}, {"name", preset["name"]}, {"kind", "bar"},
            {"format", std::max(preset["format"].toInt(), ThemeFormat::kLayoutFormat)},
            {"doc", ThemeFormat::stackLayout(preset["body"].toObject(), ThemeFormat::kLayoutFormat)}};
}
void ThemeStore::writeUserPreset(const QJsonObject& in) {
    QJsonObject preset = in;
    preset.remove(QStringLiteral("builtIn"));
    // the id is a file name: a path in it writes nothing
    if (!ThemeAssets::plainId(preset["id"].toString())) return;
    QString kind = preset["kind"].toString();
    if (kind == QLatin1String("layout")) {
        // an older file's pictures are copied into the new folder
        const QString dir = layoutPictureDir(presetsDir_, preset["id"].toString());
        preset["body"] = ownedPictures(preset["body"].toObject(), dir);
        preset = ThemeAssets::relativized(layoutFile(preset), dir);
        kind = barFolder();
    }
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
    // a layout keeps its pictures in its own folder
    if (kind == QLatin1String("layout")) return saveLayoutDoc(body.toVariantMap(), name);
    const QString id = kind + QStringLiteral("-%1").arg(QDateTime::currentMSecsSinceEpoch());
    const QJsonObject p{{"id", id}, {"name", name.isEmpty() ? kind : name},
                        {"kind", kind}, {"body", body}};
    userPresets_.append(p);
    writeUserPreset(p);
    announceThemes();
    return id;
}

void ThemeStore::applyPreset(const QString& kind, const QString& id) {
    EditStep step(this);
    const QJsonObject p = findPreset(kind, id);
    if (p.isEmpty()) return;
    const QJsonObject body = p["body"].toObject();
    if (kind == QLatin1String("layout")) { setSlotLayout(QStringLiteral("barMain"), id); return; }
    if (kind == QLatin1String("palette")) {
        settings_->uiSet("paletteOverrides", body.toVariantMap());   // the whole palette, as an override
        applyPalette();
        return;
    }
    // over the authored settings, so no advanced result is copied in as an edit
    const QVariantMap patch = presetPatch(kind, body, authoredSettings());
    QVariantMap own, recorded;
    for (auto it = patch.constBegin(); it != patch.constEnd(); ++it)
        (recordsSetting(it.key()) ? recorded : own)[it.key()] = it.value();
    if (!own.isEmpty()) settings_->uiApply(own, {});
    if (!recorded.isEmpty()) recordSettings(recorded);
    // A preset that names a slot's layout replaces what that slot draws. The
    // slot's unsaved arrangement wins over the id it names, so it is cleared.
    for (const QLatin1String slot : { QLatin1String("barMain"), QLatin1String("barNp"), QLatin1String("barMini") })
        if (patch.contains(slot) && storedLayoutOverride(slot)) clearLayoutOverride(slot);
    // a player preset's centreScrub is each Centre slot's document's
    if (kind == QLatin1String("player") && body.contains(QStringLiteral("centreScrub"))) {
        const QString mode = body.value(QStringLiteral("centreScrub")).toString();
        QVariantMap bySlot;
        for (const QLatin1String slot : { QLatin1String("barMain"), QLatin1String("barNp"), QLatin1String("barMini") }) {
            if (slotLayoutId(slot) != QLatin1String("centre")) continue;
            QVariantMap doc = storedLayoutOverride(slot) ? layoutOverride(slot) : layoutDoc(QStringLiteral("centre"));
            if (doc.value(QStringLiteral("centreScrub")).toString() == mode) continue;
            doc[QStringLiteral("centreScrub")] = mode;
            bySlot[slot] = doc;
        }
        if (!bySlot.isEmpty()) settings_->uiSetMany(editsPatch(bySlot));   // the settings handler announces it
    }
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
    return patch;
}

void ThemeStore::deletePreset(const QString& kind, const QString& id) {
    if (meloRefuseFromPlugin("ThemeBackend.deletePreset")) return;
    if (isThemePresetKind(kind) && presetIndex(presetsOfKind(findTheme(activeId_), kind), id) >= 0) {
        if (!userPreset(kind, id)) return;
        EditStep step(this);
        const QJsonObject theme = findTheme(activeId_);
        QJsonArray list = presetsOfKind(theme, kind);
        list.removeAt(presetIndex(list, id));
        // only its own kind's slots: a transparency preset may share an id with a colour one
        const QStringList kindSlots = slotsOf(kind);
        // a default that named it names none; the theme's own then decides
        QJsonObject def = ThemePresets::defaults(theme);
        for (const QString& k : kindSlots) if (def.value(k).toString() == id) def.remove(k);
        if (theme.value("builtIn").toBool()) {
            QFile::remove(presetsDir_ + QLatin1Char('/') + kind + QLatin1Char('/') + activeId_ + QLatin1Char('/') + id + QStringLiteral(".json"));
            userThemePresets_.remove(kind + QLatin1Char('/') + activeId_ + QLatin1Char('/') + id);
        }
        // a pick that named it takes the default of its kind; the edits worn over it stay
        QVariantMap picks = settings_->uiGet(QStringLiteral("themePresets"), QVariantMap{}).toMap();
        QVariantMap mine = picks.value(activeId_).toMap();
        for (const QString& k : mine.keys()) {
            if (!kindSlots.contains(k) || mine.value(k).toString() != id) continue;
            if (presetIndex(list, def.value(k).toString()) >= 0) mine[k] = def.value(k).toString();
            else mine.remove(k);
        }
        if (mine.isEmpty()) picks.remove(activeId_); else picks[activeId_] = mine;
        QVariantMap all = settings_->uiGet(QStringLiteral("presetEdits"), QVariantMap{}).toMap();
        QVariantMap edits = all.value(activeId_).toMap();
        if (kind == QLatin1String("colours")) {
            dropColourEdits(edits, id);
        } else {
            QVariantMap e = edits.value(id).toMap();
            e.remove(QStringLiteral("transparency"));
            if (e.isEmpty()) edits.remove(id); else edits[id] = e;
        }
        if (edits.isEmpty()) all.remove(activeId_); else all[activeId_] = edits;
        settings_->uiApply({{QStringLiteral("themePresets"), picks}, {QStringLiteral("presetEdits"), all}}, {});
        writePresets(kind, list, def, true);
        return;
    }
    for (int i = 0; i < userPresets_.size(); ++i) {
        if (userPresets_[i]["kind"].toString() != kind) continue;
        if (userPresets_[i]["id"].toString() != id) continue;
        // the id is a file name: a path in it removes nothing on disk
        const bool plain = ThemeAssets::plainId(id), layout = kind == QLatin1String("layout");
        if (plain && !layout) QFile::remove(presetsDir_ + "/" + kind + "/" + id + ".json");
        // a layout's file and pictures, and an older melo's
        if (plain && layout)
            for (const QString& folder : {barFolder(), oldLayoutFolder()}) {
                QFile::remove(presetsDir_ + QLatin1Char('/') + folder + QLatin1Char('/') + id + QStringLiteral(".json"));
                if (const QString pics = layoutPictureDir(presetsDir_, id, folder); !pics.isEmpty()) QDir(pics).removeRecursively();
            }
        userPresets_.removeAt(i);
        announceThemes();
        return;
    }
}

// the body savePreset would store, without storing it; none for a kind no longer offered
QJsonObject ThemeStore::currentBody(const QString& kind) const {
    if (!isPresetKind(kind)) return {};
    if (kind == QLatin1String("palette")) {
        QJsonObject body = QJsonObject::fromVariantMap(lastDrawn_);
        for (const QString& k : body.keys()) if (k.startsWith(QLatin1Char('~'))) body.remove(k);
        return body;
    }
    if (kind == QLatin1String("layout"))
        return QJsonObject::fromVariantMap(layoutDoc(mergedSettings_.value(QStringLiteral("barMain"), "rows").toString()));
    if (kind == QLatin1String("player")) {
        // the player keys, and the Now playing slot's centreScrub as a player preset gives it
        QJsonObject body;
        for (const QString& k : keysFor(kind))
            if (mergedSettings_.contains(k)) body[k] = QJsonValue::fromVariant(mergedSettings_[k]);
        const QString np = QStringLiteral("barNp");
        const QVariantMap doc = storedLayoutOverride(np) ? layoutOverride(np) : layoutDoc(slotLayoutId(np));
        body[QStringLiteral("centreScrub")] = doc.value(QStringLiteral("centreScrub"), QStringLiteral("auto")).toString();
        return body;
    }
    QJsonObject body;
    for (const QString& k : keysFor(kind))
        if (mergedSettings_.contains(k))
            body[k] = QJsonValue::fromVariant(mergedSettings_[k]);
    return body;
}

bool ThemeStore::exportCurrent(const QString& kind, const QString& name,
                               const QString& path) {
    if (meloRefuseFromPlugin("ThemeBackend.exportCurrent")) return false;
    const QString shown = name.isEmpty() ? kind : name;
    const auto fail = [this](const QString& why) { lastError_ = why; emit lastErrorChanged(); return false; };
    const QJsonObject body = currentBody(kind);
    if (body.isEmpty()) return fail(QStringLiteral("%1 has nothing to export.").arg(shown));
    // a layout goes with its pictures
    if (kind == QLatin1String("layout")) {
        return exportLayoutDoc(body.toVariantMap(), path, name, mergedSettings_.value(QStringLiteral("barMain"), "rows").toString())
            || fail(QStringLiteral("Could not write %1. Pick another folder.").arg(portalPath(path)));
    }
    const QJsonObject p{{"id", kind}, {"name", shown}, {"kind", kind}, {"body", body}};
    const QString file = portalPath(path);
    QSaveFile f(file);
    if (!f.open(QIODevice::WriteOnly) || f.write(QJsonDocument(p).toJson(QJsonDocument::Indented)) < 0 || !f.commit())
        return fail(QStringLiteral("Could not write %1. Pick another folder.").arg(file));
    return true;
}

QString ThemeStore::presetSuffix(const QString& kind) const {
    return kind == QLatin1String("layout") ? layoutSuffix(currentBody(kind).toVariantMap()) : QStringLiteral(".json");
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

// `family` is a theme's `font`: one family, or a list the first available of wins
static QString pickFont(QSet<QString>& cache, const QString& family) {
    return ThemeFormat::pickFont(family, [&cache](const QString& f) {
        if (cache.isEmpty()) {
            const QStringList all = QFontDatabase::families();
            for (const QString& a : all) cache.insert(a);
        }
        return cache.contains(f) || BundledFonts::isBundled(f);
    }, family.contains(QLatin1String("monospace"), Qt::CaseInsensitive)
           ? QFontDatabase::systemFont(QFontDatabase::FixedFont).family() : QString());
}

bool ThemeStore::hasFont(const QString& family) const {
    return !pickFont(fontFamilies_, family).isEmpty();
}

double ThemeStore::lineHeight(const QFont& font) const {
    // QQuickText rounds a line up, as QTextLine does
    static QHash<QFont, double> seen;
    auto it = seen.constFind(font);
    if (it != seen.constEnd()) return *it;
    if (seen.size() > 256) seen.clear();
    return seen[font] = qCeil(QFontMetricsF(font).height());
}

QString ThemeStore::resolveFont(const QString& family, bool load) const {
    const QString f = pickFont(fontFamilies_, family);
    if (f.isEmpty()) return QString::fromLatin1(kDefaultFont);
    // a bundled family registers on first use, unless the system has it
    if (load && !fontFamilies_.contains(f) && BundledFonts::isBundled(f) && BundledFonts::ensure(f))
        fontFamilies_.insert(f);
    return f;
}

void ThemeStore::loadWornFont() const {
    resolveFont(shownSettings_.value(QStringLiteral("font")).toString());
}

void ThemeStore::prefetchFont(const QString& id) const {
    if (id.isEmpty() || fontPrefetched_.contains(id)) return;
    fontPrefetched_.insert(id);
    QJsonObject s;
    if (id.startsWith(QLatin1String("variant:"))) {
        const QStringList p = id.split(QLatin1Char(':'));
        if (p.size() == 3 && p[1] != QLatin1String("layout")) s = findPreset(p[1], p[2]).value("body").toObject();
    } else {
        const QJsonObject t = findTheme(id);
        if (t.isEmpty()) return;
        s = ThemeFormat::resolvedSettings(t, keysOfParts(), [this](const QString& i) { return findTheme(i); });
    }
    const QString font = s.value(QStringLiteral("font")).toString();
    if (!font.isEmpty()) resolveFont(font);
}

QStringList ThemeStore::fontFamilies() const {
    QStringList all = QFontDatabase::families();
    for (const auto& fp : BundledFonts::onDemand())
        if (BundledFonts::isBundled(fp.first)) all << fp.first;
    all.sort(Qt::CaseInsensitive);
    all.removeDuplicates();
    return all;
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
        for (const QLatin1String slot : { QLatin1String("barMain"), QLatin1String("barNp"), QLatin1String("barMini") }) {
            if (!hasLayoutOverride(slot)) continue;
            // an arrangement other than the centreScrub a player preset gives
            QJsonObject o = QJsonObject::fromVariantMap(layoutOverride(slot)), d = QJsonObject::fromVariantMap(layoutDoc(slotLayoutId(slot)));
            o.remove(QStringLiteral("centreScrub"));
            d.remove(QStringLiteral("centreScrub"));
            if (!sameJson(o, d)) return {};
        }

    // The most specific match wins: with a bare "Starfield" and a fully
    // tuned "Midnight Stars" both holding, the one that asserts more is the
    // one you are looking at.
    QString best;
    int bestScore = -1;
    auto consider = [&](const QList<QJsonObject>& from) {
        for (const auto& p : from) {
            if (p["kind"].toString() != kind) continue;
            // currentBody reads a layout as stacks, so its preset is read the same way
            const QJsonObject want = kind == QLatin1String("layout") ? ThemeFormat::stackLayout(p["body"].toObject(), ThemeFormat::kLayoutFormat)
                                                                     : p["body"].toObject();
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

QString ThemeStore::importPreset(const QString& path, const QString& expectKind) {
    if (meloRefuseFromPlugin("ThemeBackend.importPreset")) return {};
    lastError_.clear();
    emit lastErrorChanged();
    const auto refuse = [&](const QString& why) {
        lastError_ = why;
        emit lastErrorChanged();
        std::fprintf(stderr, "[theme] refusing %s — %s\n", qPrintable(path), qPrintable(lastError_));
        return QString();
    };
    // an archive is only ever a layout; so is a .melolayout, and whatever the layout menu imports
    const QString notLayout = QStringLiteral("Not a melo layout. Pick a .json or .melolayout exported by melo.");
    const bool named = expectKind == QLatin1String("layout") || path.endsWith(QLatin1String(".melolayout"), Qt::CaseInsensitive);
    QFile f(portalPath(path));
    if (!f.open(QIODevice::ReadOnly)) return refuse(QStringLiteral("Could not read %1.").arg(path));
    if (f.size() > qint64(64) << 20) return refuse(named ? notLayout : QStringLiteral("Not a melo preset."));
    const QByteArray bytes = f.readAll();
    f.close();
    // a layout comes as JSON, or as an archive with its pictures; a loose one's sit beside it
    const bool zip = ThemeAssets::looksLikeArchive(bytes);
    ThemeAssets::Bundle bundle;
    if (zip) bundle = ThemeAssets::readArchive(bytes);
    else if (bytes.size() > ThemeAssets::kMaxThemeBytes)
        return refuse(QStringLiteral("The file is over %1 MB. Pick a .json exported by melo.").arg(ThemeAssets::kMaxThemeBytes >> 20));
    else bundle.theme = QJsonDocument::fromJson(bytes).object();
    if (const QString why = ThemeAssets::checkStructure(bundle.theme); !why.isEmpty()) return refuse(why);
    const bool layout = zip || named || isBarKind(bundle.theme["kind"].toString());
    const QString bad = layout ? notLayout : QStringLiteral("Not a melo preset.");
    if (!zip && isBarKind(bundle.theme["kind"].toString()))
        bundle = ThemeAssets::readLoose(portalPath(path), bytes);
    if (bundle.theme["kind"].toString() == QLatin1String("bar")) bundle.theme["kind"] = QStringLiteral("layout");
    // the archive reader's own refusal names a theme
    if (zip && bundle.error.startsWith(QLatin1String("Not a melo theme"))) return refuse(notLayout);
    if (!bundle.error.isEmpty()) return refuse(bundle.error);
    QJsonObject p = migratedPreset(bundle.theme);
    const QString kind = p["kind"].toString();
    if (!isPresetKind(kind) || (layout && kind != QLatin1String("layout"))
        || (!expectKind.isEmpty() && kind != expectKind)) return refuse(bad);
    // a layout is its doc, or an older melo's body, as stacks
    if (kind == QLatin1String("layout")) {
        const QJsonObject body = p.contains(QStringLiteral("doc")) ? p["doc"].toObject() : p["body"].toObject();
        const QJsonValue format = p["format"];
        // a file with a doc is format 13 or newer; one with a body older
        const int from = p.contains(QStringLiteral("doc")) ? std::max(format.toInt(), ThemeFormat::kLayoutFormat) : format.toInt();
        p = QJsonObject{{"name", p["name"]}, {"kind", kind}, {"body", body.isEmpty() ? body : ThemeFormat::stackLayout(body, from)}};
        if (format.toInt() > ThemeFormat::kLayoutFormat) p["format"] = format;
    }
    if (p["body"].toObject().isEmpty()) return refuse(bad);
    // a preset brings no picture from outside itself
    if (kind != QLatin1String("layout")) p = ThemeAssets::withoutLocal(p);
    qint64 ms = QDateTime::currentMSecsSinceEpoch();
    while (!findPreset(kind, kind + QStringLiteral("-%1").arg(ms)).isEmpty()) ++ms;
    p["id"] = kind + QStringLiteral("-%1").arg(ms);
    p.remove(QStringLiteral("builtIn"));
    if (p["name"].toString().isEmpty()) p["name"] = kind;
    if (kind == QLatin1String("layout")) {
        const QString dir = layoutPictureDir(presetsDir_, p["id"].toString());
        QString why;
        if (!ThemeAssets::install(bundle, dir, &why)) {
            QDir(dir).removeRecursively();
            lastError_ = why;
            emit lastErrorChanged();
            return {};
        }
        p = ThemeAssets::resolved(p, dir);
    }
    userPresets_.append(p);
    writeUserPreset(p);
    announceThemes();
    return p["id"].toString();
}

bool ThemeStore::writeUserTheme(const QJsonObject& in, bool asIs) {
    // every save is today's format, or the file's newer one; what is saved was folded when it was read
    QJsonObject theme = ThemeAssets::relativized(in, ThemeAssets::assetDir(themesDir_, in["id"].toString()));
    theme.remove(QStringLiteral("builtIn"));
    if (!asIs) theme["version"] = std::max(in["version"].toInt(), kThemeVersion);
    tintCache_.clear();   // a pointer may name this one
    QDir().mkpath(themesDir_);
    QSaveFile f(themesDir_ + "/" + theme["id"].toString() + ".json");
    if (!f.open(QIODevice::WriteOnly)) return false;
    f.write(QJsonDocument(theme).toJson(QJsonDocument::Indented));
    return f.commit();
}

// Format 13: centreScrub is a bar document's. A theme setting of `under` or
// `edge` moves onto a saved copy of Centre that each slot naming `centre` draws.
QJsonObject ThemeStore::centreScrubMoved(QJsonObject t) {
    QJsonObject ts = t["settings"].toObject();
    if (!ts.contains(QStringLiteral("centreScrub"))) return t;
    const QString mode = ts.take(QStringLiteral("centreScrub")).toString();
    if (mode == QLatin1String("under") || mode == QLatin1String("edge")) {
        QString copy;
        for (const char* slot : {"barMain", "barNp", "barMini"}) {
            if (ts[QLatin1String(slot)].toString() != QLatin1String("centre")) continue;
            if (copy.isEmpty()) {
                QVariantMap doc = layoutDoc(QStringLiteral("centre"));
                doc[QStringLiteral("centreScrub")] = mode;
                copy = saveLayoutDoc(doc, QStringLiteral("Centre"));
            }
            if (!copy.isEmpty()) ts[QLatin1String(slot)] = copy;
        }
    }
    t["settings"] = ts;
    return t;
}

bool ThemeStore::isBuiltInLayout(const QString& id) const {
    for (const char* b : kBuiltInLayoutIds) if (id == QLatin1String(b)) return true;
    return bundledLayouts_.contains(id);
}

// older files' rows are read as stacks; a save writes the stacks to a file of its own
QVariantMap ThemeStore::layoutDoc(const QString& id) const {
    if (isBuiltInLayout(id) && !bundledLayouts_.contains(id)) return ThemeFormat::stackLayout(builtInLayout(id), ThemeFormat::kLayoutFormat).toVariantMap();
    const QJsonObject p = findPreset(QStringLiteral("layout"), id);
    if (!p.isEmpty()) return ThemeFormat::stackLayout(p["body"].toObject(), ThemeFormat::kLayoutFormat).toVariantMap();
    return ThemeFormat::stackLayout(builtInLayout(QStringLiteral("rows")), ThemeFormat::kLayoutFormat).toVariantMap();   // a slot naming a layout that is gone
}

QString ThemeStore::saveLayoutDoc(const QVariantMap& doc, const QString& name) {
    return addLayout(QJsonObject::fromVariantMap(unwrapJs(doc).toMap()), name, ThemeFormat::kLayoutFormat);
}
QString ThemeStore::addLayout(const QJsonObject& doc, const QString& name, int format) {
    if (meloRefuseFromPlugin("ThemeBackend.saveLayoutDoc")) return {};
    // two in one millisecond would share an id, and its pictures folder
    qint64 ms = QDateTime::currentMSecsSinceEpoch();
    while (!findPreset(QStringLiteral("layout"), QStringLiteral("layout-%1").arg(ms)).isEmpty()) ++ms;
    const QString id = QStringLiteral("layout-%1").arg(ms);
    const QJsonObject body = ThemeFormat::stackLayout(ownedPictures(doc, layoutPictureDir(presetsDir_, id), trustedPictures_), format);
    const QJsonObject p{{"id", id}, {"name", name.isEmpty() ? QStringLiteral("Layout") : name}, {"kind", "layout"}, {"body", body}};
    userPresets_.append(p);
    writeUserPreset(p);
    announceThemes();
    return id;
}

void ThemeStore::setLayoutDoc(const QString& id, const QVariantMap& doc) {
    if (meloRefuseFromPlugin("ThemeBackend.setLayoutDoc")) return;
    for (auto& p : userPresets_) {
        if (p["kind"].toString() != QLatin1String("layout") || p["id"].toString() != id) continue;
        p["body"] = ThemeFormat::stackLayout(ownedPictures(QJsonObject::fromVariantMap(unwrapJs(doc).toMap()), layoutPictureDir(presetsDir_, id), trustedPictures_), ThemeFormat::kLayoutFormat);
        writeUserPreset(p);
        announceThemes();
        return;
    }
}

QVariantMap ThemeStore::storedEdit(const QString& slot) const {
    const QVariantMap edits = settings_->uiGet(QStringLiteral("barEdits"), QVariantMap{}).toMap();
    if (edits.contains(slot)) return edits.value(slot).toMap();
    return settings_->uiGet(QStringLiteral("layoutOverrides"), QVariantMap{}).toMap().value(slot).toMap();
}
QVariantList ThemeStore::storedEdits() const {
    return {settings_->uiGet(QStringLiteral("barEdits"), QVariantMap{}), settings_->uiGet(QStringLiteral("layoutOverrides"), QVariantMap{})};
}
// an older melo reads ui.layoutOverrides, so each slot written there is emptied:
// it draws that slot's layout instead of a stacked document it cannot read
QVariantMap ThemeStore::editsPatch(const QVariantMap& bySlot) const {
    QVariantMap edits = settings_->uiGet(QStringLiteral("barEdits"), QVariantMap{}).toMap();
    QVariantMap old = settings_->uiGet(QStringLiteral("layoutOverrides"), QVariantMap{}).toMap();
    for (auto it = bySlot.constBegin(); it != bySlot.constEnd(); ++it) {
        edits[it.key()] = it.value();
        old[it.key()] = QVariantMap{};
    }
    return {{QStringLiteral("barEdits"), edits}, {QStringLiteral("layoutOverrides"), old}};
}
QVariantMap ThemeStore::layoutOverride(const QString& slot) const {
    const QVariantMap o = storedEdit(slot);
    // ui.barEdits is format 13; ui.layoutOverrides older
    const bool now = settings_->uiGet(QStringLiteral("barEdits"), QVariantMap{}).toMap().contains(slot);
    return o.isEmpty() ? o : ThemeFormat::stackLayout(QJsonObject::fromVariantMap(o), now ? ThemeFormat::kLayoutFormat : 0).toVariantMap();
}
// JSON equality with every number compared as a double: a document written
// back from QML carries 100.0 where the file has 100.
static bool sameJson(const QJsonValue& a, const QJsonValue& b) {
    if (a.isDouble() && b.isDouble()) return a.toDouble() == b.toDouble();
    if (a.type() != b.type()) return false;
    if (a.isObject()) {
        const QJsonObject x = a.toObject(), y = b.toObject();
        if (x.size() != y.size()) return false;
        for (auto it = x.begin(); it != x.end(); ++it)
            if (!y.contains(it.key()) || !sameJson(it.value(), y.value(it.key()))) return false;
        return true;
    }
    if (a.isArray()) {
        const QJsonArray x = a.toArray(), y = b.toArray();
        if (x.size() != y.size()) return false;
        for (qsizetype i = 0; i < x.size(); ++i) if (!sameJson(x[i], y[i])) return false;
        return true;
    }
    return a == b;
}
QString ThemeStore::slotLayoutId(const QString& slot) const {
    const QString v = mergedSettings_.value(slot).toString();
    return v.isEmpty() ? defaultSlotLayout(slot) : v;
}
QString ThemeStore::themeSlotLayoutId(const QString& slot) const {
    const QString v = themeValue(slot).toString();
    return v.isEmpty() ? defaultSlotLayout(slot) : v;
}
bool ThemeStore::storedLayoutOverride(const QString& slot) const { return !layoutOverride(slot).isEmpty(); }
bool ThemeStore::hasLayoutOverride(const QString& slot) const {
    const QVariantMap o = layoutOverride(slot);
    if (o.isEmpty()) return false;
    return !sameJson(QJsonObject::fromVariantMap(o), QJsonObject::fromVariantMap(layoutDoc(slotLayoutId(slot))));
}
bool ThemeStore::layoutSlotDirty(const QString& slot) const {
    return hasLayoutOverride(slot) || slotLayoutId(slot) != themeSlotLayoutId(slot);
}
void ThemeStore::setSlotLayout(const QString& slot, const QString& id) {
    const bool own = id == themeSlotLayoutId(slot);
    const bool keyClear = !own || !settings_->uiHas(slot) || recordsSetting(slot);
    if (!storedLayoutOverride(slot) && slotLayoutId(slot) == id && keyClear) return;   // no step for nothing
    EditStep step(this);
    if (storedLayoutOverride(slot)) clearLayoutOverride(slot);
    // a recording takes the pick as its entry; outside one, the theme's own is no key
    if (own && !recordsSetting(slot)) settings_->uiApply({}, {slot});
    else setThemeSetting(slot, id);
    syncInline();
}
void ThemeStore::resetLayoutSlot(const QString& slot) { setSlotLayout(slot, themeSlotLayoutId(slot)); }
void ThemeStore::setLayoutOverride(const QString& slot, const QVariantMap& doc) {
    EditStep step(this);
    const QJsonObject o = QJsonObject::fromVariantMap(unwrapJs(doc).toMap());
    // the layout itself is no override
    const QVariantMap edit = sameJson(o, QJsonObject::fromVariantMap(layoutDoc(slotLayoutId(slot)))) ? QVariantMap{} : o.toVariantMap();
    settings_->uiSetMany(editsPatch({{slot, edit}}));   // the settings handler announces it
}
void ThemeStore::clearLayoutOverride(const QString& slot) {
    EditStep step(this);
    // a removal never reaches the sidecar; empty reads as none
    settings_->uiSetMany(editsPatch({{slot, QVariantMap{}}}));   // the settings handler announces it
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
    bool dropped = false;
    QVariantMap all;   // the slots whose edit goes
    for (const QLatin1String slot : { QLatin1String("barMain"), QLatin1String("barNp"), QLatin1String("barMini") }) {
        const QVariantMap doc = layoutOverride(slot);
        if (doc.isEmpty()) continue;
        if (!hasLayoutOverride(slot)) { all[slot] = QVariantMap{}; dropped = true; continue; }
        QString lid = slotLayoutId(slot);
        const bool own = !lid.isEmpty() && !isBuiltInLayout(lid)
                         && !findPreset(QStringLiteral("layout"), lid).isEmpty()
                         && !layoutUsedElsewhere(lid, ownerThemeId);
        if (own) {
            setLayoutDoc(lid, doc);
        } else {
            const QString base = themeName.isEmpty() ? layoutName(lid) + QStringLiteral(" Custom") : themeName;
            const QString suffix = slot == QLatin1String("barNp") ? QStringLiteral(" now playing")
                                 : slot == QLatin1String("barMini") ? QStringLiteral(" mini") : QString();
            lid = saveLayoutDoc(doc, base + suffix);
        }
        patch[slot] = lid;
        all[slot] = QVariantMap{};
    }
    if (patch.isEmpty() && !dropped) return;
    patch.insert(editsPatch(all));
    settings_->uiApply(patch, {});
    announceThemes();
}

QString ThemeStore::forkLayout(const QString& id, const QString& name) {
    if (meloRefuseFromPlugin("ThemeBackend.forkLayout")) return {};
    return saveLayoutDoc(layoutDoc(id), name.isEmpty() ? layoutName(id) + QStringLiteral(" Custom") : name);
}

void ThemeStore::renamePreset(const QString& kind, const QString& id, const QString& name) {
    if (meloRefuseFromPlugin("ThemeBackend.renamePreset")) return;
    if (name.isEmpty()) return;
    if (isThemePresetKind(kind) && presetIndex(presetsOfKind(findTheme(activeId_), kind), id) >= 0) {
        if (!userPreset(kind, id) || name.trimmed().isEmpty()) return;
        const QJsonArray list = presetsOfKind(findTheme(activeId_), kind);
        QJsonObject p = list[presetIndex(list, id)].toObject();
        p["name"] = name.trimmed();
        storePreset(kind, p, list);
        return;
    }
    for (auto& p : userPresets_) {
        if (p["kind"].toString() != kind || p["id"].toString() != id) continue;
        p["name"] = name;
        writeUserPreset(p);
        announceThemes();
        return;
    }
}

// a layout document as the file it exports as
static QJsonObject layoutPreset(const QVariantMap& doc, const QString& name = {}, const QString& id = {}) {
    return layoutFile({{"id", id.isEmpty() ? QStringLiteral("layout") : id}, {"name", name.isEmpty() ? QStringLiteral("Layout") : name},
                       {"body", QJsonObject::fromVariantMap(unwrapJs(doc).toMap())}});
}
QString ThemeStore::layoutName(const QString& id) const {
    const QJsonObject p = findPreset(QStringLiteral("layout"), id);
    if (!p.isEmpty()) return p["name"].toString(id);
    const QString n = ThemeFormat::builtInLayoutName(id);
    return n.isEmpty() ? id : n;
}
QString ThemeStore::layoutSuffix(const QVariantMap& doc) const {
    const QJsonObject p = layoutPreset(doc);
    int pictures = 0;
    ThemeAssets::pack(p, layoutPictureDir(presetsDir_, p["id"].toString()), &pictures);
    return pictures > 0 ? QStringLiteral(".melolayout") : QStringLiteral(".json");
}
// Export what is on the bar, saved or not, as a layout file or archive
bool ThemeStore::exportLayoutDoc(const QVariantMap& doc, const QString& path, const QString& name, const QString& id) {
    if (meloRefuseFromPlugin("ThemeBackend.exportLayoutDoc")) return false;
    const QJsonObject p = layoutPreset(doc, name, id);
    // one naming a local picture goes as an archive with it
    int pictures = 0;
    const QByteArray zip = ThemeAssets::pack(p, layoutPictureDir(presetsDir_, p["id"].toString()), &pictures);
    QSaveFile f(portalPath(path));
    if (!f.open(QIODevice::WriteOnly)) return false;
    f.write(pictures > 0 ? zip : QJsonDocument(ThemeAssets::withoutLocal(p)).toJson(QJsonDocument::Indented));
    return f.commit();
}

// ---- inline looks and inks ------------------------------------------------------
// a document's inline values under their keys
static QJsonObject inlineOf(const QVariantMap& doc) {
    QJsonObject out;
    for (const QJsonValue& v : ThemeFormat::inlineValues(QJsonObject::fromVariantMap(doc)))
        out.insert(ThemeFormat::inlineKey(v), v);
    return out;
}
QString ThemeStore::inlineKey(const QVariant& v) const {
    const QJsonValue j = QJsonValue::fromVariant(unwrapJs(v));
    return ThemeFormat::isInlineValue(j) ? ThemeFormat::inlineKey(j) : QString();
}
void ThemeStore::registerInline(const QVariant& v) {
    const QJsonValue j = QJsonValue::fromVariant(unwrapJs(v));
    if (!ThemeFormat::isInlineValue(j)) return;
    const QString k = ThemeFormat::inlineKey(j);
    if (inline_.contains(k) || previewInline_.contains(k)) return;
    previewInline_.insert(k, j);
    // only the new key is drawn; the rest of the palette stands
    lastDrawn_[k] = flattened(drawnPalette(QJsonObject{{k, j}}, shownTints_).value(k));
    if (baker_->want(pictureSources(), ThemeFormat::allShift(shownTints_))) { showPictures(); return; }
    QVariantMap next = resolvedPalette_;
    next[k] = withPictures(QVariantMap{{k, lastDrawn_.value(k)}}).value(k);
    publishPalette(next);
}
void ThemeStore::dropInlinePreviews() {
    if (previewInline_.isEmpty()) return;
    previewInline_.clear();
    applyPalette();
}
QJsonObject ThemeStore::withInline(QJsonObject raw) const {
    for (const auto* set : {&inline_, &previewInline_})
        for (auto it = set->constBegin(); it != set->constEnd(); ++it) raw.insert(it.key(), it.value());
    return raw;
}
bool ThemeStore::refreshInline() {
    // the slots' documents are read only when what names them moved: 0.7 ms on Hi-Fi
    const QStringList ids{slotLayoutId(QStringLiteral("barMain")), slotLayoutId(QStringLiteral("barNp")),
                          slotLayoutId(QStringLiteral("barMini"))};
    const QVariant over = storedEdits();
    if (ids == inlineIds_ && over == inlineOver_ && quint64(themesGen_) == inlineGen_) return false;
    inlineIds_ = ids;
    inlineOver_ = over;
    inlineGen_ = quint64(themesGen_);
    QHash<QString, QJsonValue> next;
    QHash<QString, QString> hovers;
    QJsonObject docs;
    for (const char* s : {"barMain", "barNp", "barMini"}) {
        const QString slot = QLatin1String(s);
        // a stored override identical to the layout holds the same values
        const QVariantMap doc = storedLayoutOverride(slot) ? layoutOverride(slot) : layoutDoc(slotLayoutId(slot));
        docs.insert(slot, QJsonObject::fromVariantMap(doc));
        const QJsonObject vals = inlineOf(doc);
        for (auto it = vals.constBegin(); it != vals.constEnd(); ++it) next.insert(it.key(), it.value());
        for (const QJsonValue& f : ThemeFormat::facesWithoutHover(QJsonObject::fromVariantMap(doc)))
            hovers.insert(ThemeFormat::faceKey(f) + QStringLiteral("Hover"),
                          ThemeFormat::isInlineValue(f) ? ThemeFormat::inlineKey(f) : f.toString());
    }
    QSet<QString> was;
    for (const auto* set : {&inline_, &previewInline_})
        for (auto it = set->constBegin(); it != set->constEnd(); ++it) was.insert(it.key());
    for (auto it = inlineHovers_.constBegin(); it != inlineHovers_.constEnd(); ++it) was.insert(it.key());
    QSet<QString> now;
    for (auto it = next.constBegin(); it != next.constEnd(); ++it) now.insert(it.key());
    for (auto it = hovers.constBegin(); it != hovers.constEnd(); ++it) now.insert(it.key());
    inline_ = next;
    inlineHovers_ = hovers;
    // a preview stands until a layout document moves, not past any settings write
    if (docs != inlineDocs_) { previewInline_.clear(); inlineDocs_ = docs; }
    for (auto it = previewInline_.constBegin(); it != previewInline_.constEnd(); ++it) now.insert(it.key());
    return was != now;
}
// A face's derived hover, drawn under ~<face>Hover, is the face a step away from
// the window, as the desktop accent's hover is (systemRole: 12); its press follows
// the hover. A palette face only takes it where the theme has no hover of its own.
void ThemeStore::deriveInlineHovers(QVariantMap& drawn) const {
    if (inlineHovers_.isEmpty()) return;
    const QVariant w = drawn.value(QStringLiteral("window"));
    const QColor window(w.typeId() == QMetaType::QVariantMap ? w.toMap().value(QStringLiteral("colour")).toString() : w.toString());
    const bool dark = window.isValid() ? window.lightness() < 128 : QGuiApplication::palette().color(QPalette::Window).lightness() < 128;
    const auto step = [dark](const QVariant& c) -> QVariant {
        const QColor col(c.toString());
        return col.isValid() ? QVariant(stepAway(col, 12, dark).name(QColor::HexArgb)) : c;
    };
    const auto stepEntry = [&](const QVariant& e) -> QVariant {
        if (e.typeId() != QMetaType::QVariantMap) return step(e);
        QVariantMap o = e.toMap();
        if (o.contains(QStringLiteral("colour"))) o[QStringLiteral("colour")] = step(o.value(QStringLiteral("colour")));
        return o;
    };
    for (auto it = inlineHovers_.constBegin(); it != inlineHovers_.constEnd(); ++it) {
        if (!drawn.contains(it.value())) continue;
        if (!it.value().startsWith(QLatin1Char('~')) && drawn.contains(it.value() + QStringLiteral("Hover"))) continue;
        const QVariant face = drawn.value(it.value());
        QVariant out = stepEntry(face);
        if (face.typeId() == QMetaType::QVariantMap && face.toMap().value(QStringLiteral("layers")).typeId() == QMetaType::QVariantList) {
            QVariantMap o = out.toMap();
            QVariantList layers = o.value(QStringLiteral("layers")).toList();
            for (QVariant& l : layers) l = stepEntry(l);
            o[QStringLiteral("layers")] = layers;
            out = o;
        }
        drawn[it.key()] = out;
    }
}
void ThemeStore::syncInline() {
    if (refreshInline()) applyPalette();
}

#include "ThemeStoreTree.inc"

// ---- colour and transparency presets ------------------------------------------
// The worn theme is the active one in its picks: ui.themePresets.<id> holds the
// light, dark and transparency picks, ui.colourMode which kind is worn. The
// worn preset's edited advanced entries are in ui.presetEdits.<id>.<preset>,
// with transparency edits left behind; colour edits left behind are the
// slot's Custom in ui.customColours (wearPicks).

static QString schemeKind() {
    const QStyleHints* h = QGuiApplication::styleHints();
    const Qt::ColorScheme s = h ? h->colorScheme() : Qt::ColorScheme::Unknown;
    if (s == Qt::ColorScheme::Dark) return QStringLiteral("dark");
    if (s == Qt::ColorScheme::Light) return QStringLiteral("light");
    // an unknown scheme is what the palette looks like, as systemRole reads it
    return QGuiApplication::palette().color(QPalette::Window).lightness() < 128 ? QStringLiteral("dark")
                                                                               : QStringLiteral("light");
}
static QString otherKind(const QString& kind) {
    return kind == QLatin1String("light") ? QStringLiteral("dark") : QStringLiteral("light");
}
// The pick of a kind: yours; a fresh wearer's default colours when they suit
// the kind; the default pick; the other kind's; the default; the first.
static QString pickIn(const QJsonObject& theme, const QVariantMap& picks, const QString& kind) {
    const QJsonArray list = ThemePresets::colourPresets(theme);
    if (list.isEmpty()) return {};
    const QJsonObject def = ThemePresets::defaults(theme);
    const auto modeOf = [&](const QString& id) { return ThemePresets::findPreset(list, id).value("mode").toString(); };
    const auto has = [&](const QString& id) { return !ThemePresets::findPreset(list, id).isEmpty(); };
    const QString other = otherKind(kind);
    // a theme with one kind wears that kind's pick in either mode
    const auto offers = [&](const QString& k) {
        for (const QJsonValue& v : list) {
            const QString m = v.toObject().value("mode").toString();
            if (m == k) return true;
        }
        return false;
    };
    if (!offers(kind) && offers(other)) return pickIn(theme, picks, other);
    if (has(picks.value(kind).toString())) return picks.value(kind).toString();
    if (!picks.contains(QStringLiteral("light")) && !picks.contains(QStringLiteral("dark"))) {
        const QString c = def.value(QStringLiteral("colours")).toString();
        if (has(c) && (modeOf(c) == QLatin1String("desktop") || modeOf(c) == kind)) return c;
    }
    for (const QString& c : {def.value(kind).toString(), picks.value(other).toString(), def.value(other).toString(),
                             def.value(QStringLiteral("colours")).toString()})
        if (has(c)) return c;
    return list.first().toObject().value("id").toString();
}
static QString transparencyIn(const QJsonObject& theme, const QVariantMap& picks) {
    const QJsonArray list = ThemePresets::transparencyPresets(theme);
    if (list.isEmpty()) return {};
    for (const QString& t : {picks.value(QStringLiteral("transparency")).toString(),
                             ThemePresets::defaults(theme).value(QStringLiteral("transparency")).toString()})
        if (!ThemePresets::findPreset(list, t).isEmpty()) return t;
    return list.first().toObject().value("id").toString();
}
// the ui transparency keys a pick clears and Custom compares
static QStringList uiTransparencyKeys() { return ThemePresets::transparencyKeys(); }
// an option's worn value: yours, else the theme's default, else its first
static QJsonObject optionValueIn(const QJsonObject& option, const QJsonObject& theme, const QVariantMap& picks) {
    const QJsonArray values = option.value(QStringLiteral("values")).toArray();
    const QString id = option.value(QStringLiteral("id")).toString();
    for (const QString& v : {picks.value(QStringLiteral("options")).toMap().value(id).toString(),
                             ThemePresets::defaults(theme).value(QStringLiteral("options")).toObject().value(id).toString()})
        for (const QJsonValue& x : values)
            if (!v.isEmpty() && x.toObject().value(QStringLiteral("id")).toString() == v) return x.toObject();
    return values.isEmpty() ? QJsonObject{} : values.first().toObject();
}
static QJsonArray themeOptionsOf(const QJsonObject& theme) {
    return theme.value(QStringLiteral("presets")).toObject().value(QStringLiteral("options")).toArray();
}

QString ThemeStore::colourMode() const {
    const QString m = settings_->uiGet(QStringLiteral("colourMode"), QStringLiteral("auto")).toString();
    return m == QLatin1String("light") || m == QLatin1String("dark") ? m : QStringLiteral("auto");
}
QString ThemeStore::wornKind() const {
    const QString m = colourMode();
    return m == QLatin1String("auto") ? schemeKind() : m;
}
static QVariantMap picksOf(const SettingsStore* s, const QString& id) {
    return s->uiGet(QStringLiteral("themePresets"), QVariantMap{}).toMap().value(id).toMap();
}

// Saving what is on screen under a fixed light/dark mode: drop advanced entries
// gated on the other mode and remove a matching mode gate so the saved preset
// draws the same look under its new mode.
static void retargetAdvancedMode(QJsonObject& body, const QString& fromKind, const QString& toKind) {
    if (toKind != QLatin1String("light") && toKind != QLatin1String("dark")) return;
    const QJsonArray adv = body.value(QStringLiteral("advanced")).toArray();
    if (adv.isEmpty()) return;
    QJsonArray out;
    for (const QJsonValue& v : adv) {
        QJsonObject e = v.toObject();
        QJsonObject when = e.value(QStringLiteral("when")).toObject();
        const QString wm = when.value(QStringLiteral("mode")).toString();
        if (!wm.isEmpty()) {
            if (wm != fromKind) continue;
            when.remove(QStringLiteral("mode"));
            if (when.isEmpty()) e.remove(QStringLiteral("when"));
            else e[QStringLiteral("when")] = when;
        }
        out.append(e);
    }
    if (out.isEmpty()) body.remove(QStringLiteral("advanced"));
    else body[QStringLiteral("advanced")] = out;
}

// Save as from a theme with colour presets keeps every one over the same
// palette; colours edited on screen become one more, named as the copy.
// Transparency presets come along, the worn one with its edits.
void ThemeStore::carryPresets(QJsonObject& t, const QString& name, const QString& kind) const {
    const QJsonObject src = lenderInlined(findTheme(activeId_));
    // All colours is the theme's, never a preset's: the live one stays
    const QJsonValue shift = t.value("shift");
    t["palette"] = src.value("palette").toObject();
    for (const char* k : {"scopes", "tints"}) {
        if (src.contains(QLatin1String(k))) t[QLatin1String(k)] = src.value(QLatin1String(k));
        else t.remove(QLatin1String(k));
    }
    if (shift.isObject()) t["shift"] = shift; else t.remove("shift");
    QJsonObject parts = t.value("parts").toObject();
    const QString lender = src.value("parts").toObject().value("palette").toString();
    if (lender.isEmpty()) parts.remove("palette"); else parts["palette"] = lender;
    if (parts.isEmpty()) t.remove("parts"); else t["parts"] = parts;

    QJsonObject presets = src.value("presets").toObject();
    QJsonArray colours = ThemePresets::colourPresets(src);
    QJsonObject def = ThemePresets::defaults(src);
    const QVariantMap picks = picksOf(settings_, activeId_);
    for (const QString& k : {QStringLiteral("light"), QStringLiteral("dark")}) {
        const QString p = picks.value(k).toString();
        if (!p.isEmpty() && !ThemePresets::findPreset(colours, p).isEmpty()) def[k] = p;
        else if (ThemePresets::findPreset(colours, def.value(k).toString()).isEmpty()) {
            const QString fb = pickIn(src, picks, k);
            if (!fb.isEmpty()) def[k] = fb;
        }
    }
    const QJsonObject worn = ThemePresets::findPreset(colours, wornColour());
    QString own = worn.value("id").toString();
    if (colourCustom() || worn.isEmpty() || worn.value("mode").toString() != kind) {
        QJsonObject body = currentColourBody();
        retargetAdvancedMode(body, wornKind(), kind);
        own = freePresetId(QStringLiteral("colours"), name);
        body["id"] = own;
        body["name"] = name;
        body["mode"] = kind;
        colours.append(body);
    }
    def["colours"] = own;
    def[kind] = own;
    presets["colours"] = colours;
    QJsonArray glass = ThemePresets::transparencyPresets(src);
    const qsizetype tAt = presetIndex(glass, wornTransparency());
    if (tAt >= 0) {
        def["transparency"] = wornTransparency();
        if (transparencyCustom()) {
            QJsonObject p = glass[tAt].toObject();
            const QJsonObject body = currentTransparencyBody();
            for (auto it = body.constBegin(); it != body.constEnd(); ++it) p[it.key()] = it.value();
            glass[tAt] = p;
            presets["transparency"] = glass;
        }
    }
    presets["default"] = def;
    t["presets"] = presets;

    // the settings keys the presets write: a part pointer stops at its first own key
    QSet<QString> written, advanced;
    for (const QJsonValue& v : glass)
        for (const QString& k : ThemePresets::transparencyKeys())
            if (v.toObject().contains(k)) written.insert(k);
    const auto setting = [](const QString& ptr) {
        static const QString at = QStringLiteral("/settings/");
        return ptr.startsWith(at) ? ptr.mid(at.size()).section(QLatin1Char('/'), 0, 0) : QString();
    };
    for (const QJsonValue& p : colours) {
        for (const QJsonValue& e : p.toObject().value("advanced").toArray()) {
            const QJsonObject o = e.toObject();
            QStringList ptrs = o.value("set").toObject().keys() + o.value("add").toObject().keys();
            for (const QJsonValue& r : o.value("remove").toArray()) ptrs << r.toString();
            for (const QString& ptr : ptrs)
                if (const QString k = setting(ptr); !k.isEmpty()) advanced.insert(k);
        }
    }
    written.unite(advanced);
    QJsonObject settings = t.value("settings").toObject();
    parts = t.value("parts").toObject();
    const QMap<QString, QStringList> partKeys = keysOfParts();
    for (auto it = partKeys.constBegin(); it != partKeys.constEnd(); ++it) {
        const QString lender = parts.value(it.key()).toString();
        if (it.key() == QLatin1String("palette") || lender.isEmpty()) continue;
        if (std::none_of(it.value().begin(), it.value().end(), [&](const QString& k) { return written.contains(k); })) continue;
        const QJsonObject own = themeSettingsOf(findTheme(lender));
        for (const QString& k : it.value()) if (own.contains(k)) settings[k] = own.value(k);
        parts.remove(it.key());
    }
    // drawn values carry the worn preset's advanced entries: the copy takes the values under them
    const QJsonObject under = merged(defaults_, wornBaseSettings());
    for (const QString& k : advanced) {
        if (!settings.contains(k) || settings_->uiHas(k)) continue;
        if (under.contains(k)) settings[k] = under.value(k); else settings.remove(k);
    }
    t["settings"] = settings;
    if (parts.isEmpty()) t.remove("parts"); else t["parts"] = parts;
}

QJsonObject ThemeStore::lenderInlined(QJsonObject theme) const {
    QJsonObject parts = theme.value("parts").toObject();
    const QJsonObject src = paletteSource(theme);
    if (src == theme || src.value("builtIn").toBool()) return theme;
    theme["palette"] = src.value("palette");
    for (const char* k : {"scopes", "tints", "shift"})
        if (!theme.contains(QLatin1String(k)) && src.contains(QLatin1String(k))) theme[QLatin1String(k)] = src.value(QLatin1String(k));
    parts.remove("palette");
    if (parts.isEmpty()) theme.remove("parts"); else theme["parts"] = parts;
    return theme;
}

QJsonObject ThemeStore::exported(const QJsonObject& theme) const {
    const QVariantMap picks = picksOf(settings_, theme.value("id").toString());
    const QJsonArray colours = ThemePresets::colourPresets(theme);
    const QJsonObject def = ThemePresets::defaults(theme);
    const auto slotPick = [&](const QString& k) {
        const QString p = picks.value(k).toString();
        if (!p.isEmpty() && !ThemePresets::findPreset(colours, p).isEmpty()) return p;
        const QString d = def.value(k).toString();
        if (!d.isEmpty() && !ThemePresets::findPreset(colours, d).isEmpty()) return d;
        return pickIn(theme, picks, k);
    };
    QJsonObject worn;
    const auto put = [&worn](const char* k, const QString& v) { if (!v.isEmpty()) worn[QLatin1String(k)] = v; };
    put("colours", pickIn(theme, picks, wornKind()));
    put("light", slotPick(QStringLiteral("light")));
    put("dark", slotPick(QStringLiteral("dark")));
    put("transparency", transparencyIn(theme, picks));
    QJsonObject out = ThemePresets::wornAsOwn(theme, worn, merged(defaults_, themeSettingsOf(theme)));
    // transparency drawn from a pointer: the file's own keys stay as they are
    const QJsonObject parts = theme.value("parts").toObject();
    if (parts.contains("transparency") || parts.contains("surfaces")) {
        const QJsonObject was = theme.value("settings").toObject();
        QJsonObject settings = out.value("settings").toObject();
        for (const QString& k : ThemePresets::transparencyKeys()) {
            if (was.contains(k)) settings[k] = was.value(k); else settings.remove(k);
        }
        if (settings.isEmpty() && !theme.contains("settings")) out.remove("settings"); else out["settings"] = settings;
    }
    return out;
}
QString ThemeStore::pickOf(const QString& kind) const {
    return pickIn(findTheme(activeId_), picksOf(settings_, activeId_), kind);
}
QString ThemeStore::transparencyPickOf() const {
    return transparencyIn(findTheme(activeId_), picksOf(settings_, activeId_));
}
QString ThemeStore::wornColour() const { return pickOf(wornKind()); }
QString ThemeStore::wornTransparency() const { return transparencyPickOf(); }
bool ThemeStore::effectsOn() const {
    return settings_->uiGet(QStringLiteral("transparencyEffects"), true).toBool() && !effectsForced_;
}
void ThemeStore::setOsReducedTransparency(bool reduced) {
    if (reduced == osReduced_) return;
    osReduced_ = reduced;
    updateEffectsForced();
}
void ThemeStore::updateEffectsForced() {
    const bool forced = highContrast_ || osReduced_;
    if (forced == effectsForced_) return;
    effectsForced_ = forced;
    rewear();
    rebuildSettings();
}
QJsonObject ThemeStore::presetEdits() const {
    return QJsonObject::fromVariantMap(
        settings_->uiGet(QStringLiteral("presetEdits"), QVariantMap{}).toMap().value(activeId_).toMap());
}

QString ThemeStore::wornKey() const {
    const QJsonValue adv = presetEdits().value(wornColour()).toObject().value(QStringLiteral("advanced"));
    return QStringList{activeId_, QString::number(themesGen_), colourMode(), wornKind(), lightPick(), darkPick(),
                       wornColour(), wornTransparency(), effectsOn() ? QStringLiteral("1") : QStringLiteral("0"),
                       QString::fromUtf8(QJsonDocument(QJsonObject::fromVariantMap(
                           picksOf(settings_, activeId_).value(QStringLiteral("options")).toMap())).toJson(QJsonDocument::Compact)),
                       effectsForced_ ? QStringLiteral("1") : QStringLiteral("0"),
                       adv.isArray() ? QString::fromUtf8(QJsonDocument(adv.toArray()).toJson(QJsonDocument::Compact))
                                     : QString()}
        .join(QLatin1Char('|'));
}

// theme -> transparency preset -> colour preset -> its advanced entries, which
// see Solid while Transparency effects is off
QJsonObject ThemeStore::wornTheme() const {
    const QString key = wornKey();
    if (key == wornAt_) return wornCache_;
    QJsonObject t = wornBase();
    const QString cid = wornColour(), tid = wornTransparency();
    const QJsonObject cp = ThemePresets::findPreset(ThemePresets::colourPresets(t), cid);
    if (!cp.isEmpty()) {
        const QJsonObject edits = presetEdits().value(cid).toObject();
        const QJsonArray adv = edits.contains(QStringLiteral("advanced")) ? edits.value(QStringLiteral("advanced")).toArray()
                                                                           : cp.value(QStringLiteral("advanced")).toArray();
        t = ThemePresets::withAdvanced(t, adv, tid, wornKind(), merged(defaults_, wornBaseSettings()), effectsOn());
    }
    // then each option's worn value, its `set` and `remove` as one advanced entry
    QJsonArray picked;
    const QVariantMap picks = picksOf(settings_, activeId_);
    for (const QJsonValue& o : themeOptionsOf(t)) {
        QJsonObject e = optionValueIn(o.toObject(), t, picks);
        e.remove(QStringLiteral("id"));
        e.remove(QStringLiteral("name"));
        if (!e.isEmpty()) picked.append(e);
    }
    if (!picked.isEmpty())
        t = ThemePresets::withAdvanced(t, picked, tid, wornKind(), merged(defaults_, wornBaseSettings()), effectsOn());
    wornAt_ = key;
    wornCache_ = t;
    return t;
}

// the worn theme before advanced entries: what a preset's body is measured against
QJsonObject ThemeStore::wornBase() const {
    const QString key = wornKey();
    if (key == baseAt_) return baseCache_;
    QJsonObject t = findTheme(activeId_);
    // a palette that points at another theme's is drawn from a copy of it, so a
    // preset's pointer into /palette lands on that palette; the file keeps the pointer
    const QJsonObject src = paletteSource(t);
    if (src != t) {
        t["palette"] = src.value("palette");
        for (const char* k : {"scopes", "tints", "shift"})
            if (!t.contains(QLatin1String(k)) && src.contains(QLatin1String(k))) t[QLatin1String(k)] = src.value(QLatin1String(k));
    }
    const QString cid = wornColour(), tid = wornTransparency();
    const QJsonObject tp = ThemePresets::findPreset(ThemePresets::transparencyPresets(t), tid);
    const QJsonObject cp = ThemePresets::findPreset(ThemePresets::colourPresets(t), cid);
    if (!tp.isEmpty()) t = ThemePresets::withTransparency(t, tp);
    if (!cp.isEmpty()) t = ThemePresets::withColours(t, cp);
    baseAt_ = key;
    baseCache_ = t;
    baseSettings_ = themeSettingsOf(t);
    return t;
}
QJsonObject ThemeStore::wornBaseSettings() const {
    (void)wornBase();
    return baseSettings_;
}
QJsonObject ThemeStore::wornSettings() const {
    const QString key = wornKey();
    if (key != wornSettingsAt_) {
        wornSettings_ = themeSettingsOf(wornTheme());
        wornSettingsAt_ = key;
    }
    return wornSettings_;
}

void ThemeStore::rewear() {
    const QString key = wornKey();
    lastWornColour_ = wornColour();
    lastWornTheme_ = activeId_;
    lastWornKind_ = wornKind();
    if (key == lastWorn_) return;
    lastWorn_ = key;
    applyPalette();
    emit presetsChanged();
}

// the tints a palette's slots follow
static QSet<QString> followedTints(const QJsonObject& tree) {
    QSet<QString> out;
    for (auto it = tree.constBegin(); it != tree.constEnd(); ++it) {
        if (it.key().startsWith(QLatin1Char('@')) || it->isNull()) continue;
        const int n = ThemeFormat::slotCount(it.value());
        for (int i = 0; i < n; ++i) {
            const QString t = ThemeFormat::slotRef(it.value(), i).value("id").toString();
            if (!t.isEmpty()) out.insert(t);
        }
    }
    return out;
}

QVariantList ThemeStore::colourPresets() const {
    const QString key = activeId_ + QLatin1Char('|') + QString::number(themesGen_) + QLatin1Char('|')
                        + QString::number(QGuiApplication::palette().cacheKey()) + QLatin1Char('|') + schemeKind();
    if (key == presetsAt_) return presetsCache_;
    const QJsonObject theme = findTheme(activeId_);
    const bool builtIn = theme.value("builtIn").toBool();
    QVariantList& out = presetsCache_;
    out.clear();
    presetsAt_ = key;
    for (const QJsonValue& v : ThemePresets::colourPresets(theme)) {
        const QJsonObject p = v.toObject();
        const QJsonObject worn = ThemePresets::withColours(theme, p);
        const QSet<QString> used = followedTints(themeTree(worn));
        const QJsonArray tints = worn.value("tints").toArray();
        const ThemeFormat::TintMap live = liveTints(tints);
        QVariantList swatch;
        for (const QJsonValue& t : tints) {
            const QString id = t.toObject().value("id").toString();
            const auto at = live.constFind(id);
            if (used.contains(id) && at != live.constEnd()) swatch << ThemeFormat::toHex(at->colour);
        }
        out << QVariantMap{{"id", p.value("id").toString()}, {"name", p.value("name").toString()},
                           {"mode", p.value("mode").toString()}, {"swatch", swatch},
                           {"builtIn", builtIn && !userPreset(QStringLiteral("colours"), p.value("id").toString())}};
    }
    return out;
}
QVariantList ThemeStore::transparencyPresets() const {
    const QJsonObject theme = findTheme(activeId_);
    QVariantList out;
    for (const QJsonValue& v : ThemePresets::transparencyPresets(theme))
        out << QVariantMap{{"id", v.toObject().value("id").toString()}, {"name", v.toObject().value("name").toString()},
                           {"builtIn", theme.value("builtIn").toBool()
                                           && !userPreset(QStringLiteral("transparency"), v.toObject().value("id").toString())}};
    return out;
}

QVariantList ThemeStore::themeOptions() const {
    const QJsonObject theme = findTheme(activeId_);
    const QVariantMap picks = picksOf(settings_, activeId_);
    QVariantList out;
    for (const QJsonValue& v : themeOptionsOf(theme)) {
        const QJsonObject o = v.toObject();
        QVariantList values;
        for (const QJsonValue& x : o.value(QStringLiteral("values")).toArray()) {
            // media: the choice sets or removes the media filter, over the palette's own art
            bool media = false;
            const QJsonObject set = x.toObject().value(QStringLiteral("set")).toObject();
            for (auto it = set.constBegin(); it != set.constEnd(); ++it)
                media = media || it.key().startsWith(QLatin1String("/settings/mediaFilter"));
            for (const QJsonValue& r : x.toObject().value(QStringLiteral("remove")).toArray())
                media = media || r.toString().startsWith(QLatin1String("/settings/mediaFilter"));
            values << QVariantMap{{"value", x.toObject().value("id").toString()}, {"label", x.toObject().value("name").toString()},
                                  {"media", media}};
        }
        out << QVariantMap{{"id", o.value("id").toString()}, {"name", o.value("name").toString()}, {"values", values},
                           {"value", optionValueIn(o, theme, picks).value("id").toString()}};
    }
    return out;
}
void ThemeStore::pickOption(const QString& option, const QString& value) {
    bool known = false;
    for (const QJsonValue& v : themeOptionsOf(findTheme(activeId_)))
        if (v.toObject().value("id").toString() == option)
            for (const QJsonValue& x : v.toObject().value("values").toArray())
                known = known || x.toObject().value("id").toString() == value;
    if (!known) return;
    EditStep step(this);
    QVariantMap all = settings_->uiGet(QStringLiteral("themePresets"), QVariantMap{}).toMap();
    QVariantMap mine = all.value(activeId_).toMap();
    QVariantMap options = mine.value(QStringLiteral("options")).toMap();
    if (options.value(option).toString() == value) return;
    options[option] = value;
    mine[QStringLiteral("options")] = options;
    all[activeId_] = mine;
    settings_->uiApply(QVariantMap{{QStringLiteral("themePresets"), all}}, {});   // rewears via changed()
}

// the theme offers Light and Dark rows: then each keeps its own Custom
static bool offersBothKinds(const QJsonObject& theme) {
    bool light = false, dark = false;
    for (const QJsonValue& v : ThemePresets::colourPresets(theme)) {
        const QString m = v.toObject().value("mode").toString();
        light = light || m == QLatin1String("light");
        dark = dark || m == QLatin1String("dark");
    }
    return light && dark;
}
QString ThemeStore::customKey(const QString& kind) const {
    if (!offersBothKinds(findTheme(activeId_))) return QStringLiteral("colours");
    return kind == QLatin1String("light") ? QStringLiteral("light") : QStringLiteral("dark");
}
QVariantMap ThemeStore::customsOf(const QString& themeId) const {
    return settings_->uiGet(QStringLiteral("customColours"), QVariantMap{}).toMap().value(themeId).toMap();
}
// the tints a tree follows, in list order, as drawn under the All colours shift
static QVariantList swatchOf(const QJsonObject& tree, const QJsonArray& tints) {
    const QSet<QString> used = followedTints(tree);
    const ThemeFormat::TintMap live = liveTints(tints);
    const ThemeFormat::Shift shift = ThemeFormat::allShift(tints);
    QVariantList out;
    for (const QJsonValue& t : tints) {
        const QString id = t.toObject().value("id").toString();
        const auto at = live.constFind(id);
        if (!used.contains(id) || at == live.constEnd()) continue;
        out << ThemeFormat::toHex(shift.none() ? at->colour : ThemeFormat::shiftColour(at->colour, shift));
    }
    return out;
}
QVariantMap ThemeStore::colourCustoms() const {
    QVariantMap out;
    const QJsonObject theme = findTheme(activeId_);
    const QJsonArray presets = ThemePresets::colourPresets(theme);
    if (presets.isEmpty()) return out;
    const QString worn = customKey(wornKind());
    const auto entry = [](const QString& key, const QVariantList& swatch, bool picked) {
        const QString row = key == QLatin1String("colours") ? QString() : key;
        return QVariantMap{{"id", "custom"}, {"name", "Custom"}, {"mode", row}, {"swatch", swatch}, {"picked", picked}};
    };
    const bool live = colourCustom();
    if (live) out[worn == QLatin1String("colours") ? QString() : worn] = entry(worn, swatchOf(rawPalette(), currentTints()), true);
    const QVariantMap ours = customsOf(activeId_);
    for (auto it = ours.constBegin(); it != ours.constEnd(); ++it) {
        if (live && it.key() == worn) continue;
        const QVariantMap c = it.value().toMap();
        const QJsonObject p = ThemePresets::findPreset(presets, c.value(QStringLiteral("from")).toString());
        const QJsonObject wornThere = p.isEmpty() ? theme : ThemePresets::withColours(theme, p);
        QJsonObject tree = themeTree(wornThere);
        const QVariantMap over = c.value(QStringLiteral("paletteOverrides")).toMap();
        for (auto o = over.constBegin(); o != over.constEnd(); ++o) {
            if (o.value().isNull()) tree.remove(o.key());
            else tree[o.key()] = QJsonValue::fromVariant(o.value());
        }
        const QJsonArray tints = c.contains(QStringLiteral("tints"))
            ? QJsonValue::fromVariant(c.value(QStringLiteral("tints"))).toArray()
            : wornThere.value("tints").toArray();
        out[it.key() == QLatin1String("colours") ? QString() : it.key()] =
            entry(it.key(), swatchOf(tree, tints), it.key() != worn && c.value(QStringLiteral("worn")).toBool());
    }
    return out;
}
// An older melo kept colour edits per preset in ui.presetEdits. Each slot's
// newest becomes its Custom: none while the slot has live edits, else the
// stash of the row's pick, else the first; the presets are left as they are.
bool ThemeStore::foldPresetEdits() {
    QVariantMap all = settings_->uiGet(QStringLiteral("presetEdits"), QVariantMap{}).toMap();
    const QString worn = wornColour();
    const auto isStash = [&](const QString& theme, const QString& preset, const QVariantMap& e) {
        return e.contains(QStringLiteral("paletteOverrides")) || e.contains(QStringLiteral("tints"))
               || (e.contains(QStringLiteral("advanced")) && (theme != activeId_ || preset != worn));
    };
    bool any = false;
    for (auto t = all.constBegin(); t != all.constEnd() && !any; ++t) {
        const QVariantMap mine = t.value().toMap();
        for (auto e = mine.constBegin(); e != mine.constEnd() && !any; ++e) any = isStash(t.key(), e.key(), e.value().toMap());
    }
    if (!any) return false;
    QVariantMap customs = settings_->uiGet(QStringLiteral("customColours"), QVariantMap{}).toMap();
    const QJsonArray presets = ThemePresets::colourPresets(findTheme(activeId_));
    const QString wornSlot = customKey(wornKind());
    QMap<QString, QStringList> bySlot;
    const QVariantMap active = all.value(activeId_).toMap();
    for (auto e = active.constBegin(); e != active.constEnd(); ++e) {
        const QJsonObject p = ThemePresets::findPreset(presets, e.key());
        if (p.isEmpty() || !isStash(activeId_, e.key(), e.value().toMap())) continue;
        const QString mode = p.value("mode").toString();
        const QString kind = mode == QLatin1String("light") || mode == QLatin1String("dark") ? mode
                           : lightPick() == e.key() ? QStringLiteral("light")
                           : darkPick() == e.key() ? QStringLiteral("dark") : wornKind();
        bySlot[customKey(kind)] << e.key();
    }
    QVariantMap ours = customs.value(activeId_).toMap();
    for (auto it = bySlot.constBegin(); it != bySlot.constEnd(); ++it) {
        const QString slot = it.key();
        if (ours.contains(slot) || (slot == wornSlot && colourCustom())) continue;
        const QString pick = slot == QLatin1String("colours") ? worn : pickOf(slot);
        const QString chosen = it.value().contains(pick) ? pick : it.value().first();
        QVariantMap c{{QStringLiteral("from"), chosen}};
        const QVariantMap e = active.value(chosen).toMap();
        for (const char* k : {"paletteOverrides", "tints", "advanced"})
            if (e.contains(QLatin1String(k))) c[QLatin1String(k)] = e.value(QLatin1String(k));
        if (slot != wornSlot && chosen == pick) c[QStringLiteral("worn")] = true;
        ours[slot] = c;
    }
    if (!ours.isEmpty()) customs[activeId_] = ours;
    // every stash goes; the worn preset's advanced edits are live and stay
    for (auto t = all.begin(); t != all.end();) {
        QVariantMap m = t.value().toMap();
        for (auto e = m.begin(); e != m.end();) {
            QVariantMap x = e.value().toMap();
            if (isStash(t.key(), e.key(), x)) {
                x.remove(QStringLiteral("paletteOverrides"));
                x.remove(QStringLiteral("tints"));
                if (t.key() != activeId_ || e.key() != worn) x.remove(QStringLiteral("advanced"));
            }
            if (x.isEmpty()) e = m.erase(e); else { e.value() = x; ++e; }
        }
        if (m.isEmpty()) t = all.erase(t); else { t.value() = m; ++t; }
    }
    settings_->uiApply({{QStringLiteral("presetEdits"), all}, {QStringLiteral("customColours"), customs}}, {});
    return true;
}

bool ThemeStore::desktopColoursOnSlots() {
    if (settings_->uiGet(QStringLiteral("tintsModel"), 0).toInt() >= 3) return false;
    const QString tintsKey = QStringLiteral("tints"), overKey = QStringLiteral("paletteOverrides");
    // a theme as `preset` draws it: its palette and tints
    const auto worn = [this](const QJsonObject& theme, const QJsonObject& preset) {
        const QJsonObject src = paletteSource(theme);
        return ThemePresets::withColours(QJsonObject{{"palette", src.value("palette")}, {"tints", src.value("tints")}}, preset);
    };
    QVariantMap set;
    QStringList unset;
    const QJsonObject active = findTheme(activeId_);
    if (settings_->uiHas(tintsKey) || settings_->uiHas(overKey)) {
        const QJsonObject preset = ThemePresets::findPreset(ThemePresets::colourPresets(active), wornColour());
        const QJsonArray mine = currentTints();
        const QJsonObject over = QJsonObject::fromVariantMap(settings_->uiGet(overKey, QVariantMap{}).toMap());
        const ThemePresets::Stored kept = ThemePresets::desktopColoursOnSlots(mine, over, worn(active, preset), preset, systemSentinel);
        if (kept.tints == baseTints(activeId_)) { if (settings_->uiHas(tintsKey)) unset << tintsKey; }
        else if (kept.tints != mine) set[tintsKey] = kept.tints.toVariantList();
        if (kept.overrides != over) set[overKey] = kept.overrides.toVariantMap();
    }
    QVariantMap customs = settings_->uiGet(QStringLiteral("customColours"), QVariantMap{}).toMap();
    bool customsMoved = false;
    for (auto t = customs.begin(); t != customs.end(); ++t) {
        const QJsonObject theme = findTheme(t.key());
        const QJsonArray list = ThemePresets::colourPresets(theme);
        QVariantMap rows = t.value().toMap();
        for (auto r = rows.begin(); r != rows.end(); ++r) {
            QVariantMap c = r.value().toMap();
            if (!c.contains(tintsKey) && !c.contains(overKey)) continue;
            const QJsonObject preset = ThemePresets::findPreset(list, c.value(QStringLiteral("from")).toString());
            const QJsonObject w = worn(theme, preset);
            const QJsonArray mine = c.contains(tintsKey) ? QJsonValue::fromVariant(c.value(tintsKey)).toArray() : w.value("tints").toArray();
            const QJsonObject over = QJsonObject::fromVariantMap(c.value(overKey).toMap());
            const ThemePresets::Stored kept = ThemePresets::desktopColoursOnSlots(mine, over, w, preset, systemSentinel);
            if (kept.tints == mine && kept.overrides == over) continue;
            if (c.contains(tintsKey) || kept.tints != mine) c[tintsKey] = kept.tints.toVariantList();
            if (c.contains(overKey) || !kept.overrides.isEmpty()) c[overKey] = kept.overrides.toVariantMap();
            r.value() = c;
            customsMoved = true;
        }
        t.value() = rows;
    }
    if (customsMoved) set[QStringLiteral("customColours")] = customs;
    const bool moved = !set.isEmpty() || !unset.isEmpty();
    set[QStringLiteral("tintsModel")] = 3;
    settings_->uiApply(set, unset);
    if (moved) applyPalette();
    return true;
}

QString ThemeStore::drawnKind() const {
    const QVariant w = resolvedPalette_.value(QStringLiteral("window"));
    const QColor c(w.typeId() == QMetaType::QVariantMap ? w.toMap().value(QStringLiteral("colour")).toString() : w.toString());
    return c.isValid() && c.lightness() >= 128 ? QStringLiteral("light") : QStringLiteral("dark");
}

void ThemeStore::refreshCustoms() {
    if (customsShown_.isEmpty() && !colourCustom() && customsOf(activeId_).isEmpty()) return;
    const QVariantMap now = colourCustoms();
    if (now == customsShown_) return;
    customsShown_ = now;
    emit colourCustomsChanged();
}

bool ThemeStore::colourCustom() const {
    return !settings_->uiGet(QStringLiteral("paletteOverrides"), QVariantMap{}).toMap().isEmpty() || tintsDirty()
           || presetEdits().value(wornColour()).toObject().contains(QStringLiteral("advanced"));
}
bool ThemeStore::transparencyCustom() const {
    const QJsonObject ts = wornSettings();
    for (const QString& k : uiTransparencyKeys()) {
        if (!settings_->uiHas(k)) continue;
        const QJsonValue want = ts.contains(k) ? ts[k] : defaults_.value(k);
        if (uiOver(settings_, k, want) != want) return true;
    }
    return false;
}

// Custom colours are edits: left by a pick or a flip they wait in
// ui.customColours.<id>.<slot> as { from, paletteOverrides, tints, advanced,
// worn }, worn while that slot's row still picks Custom; arriving at a slot
// whose Custom is worn puts its edits back. The presets stay as their files have them.
void ThemeStore::wearPicks(const QVariantMap& patch, bool leave, bool recordUndo) {
    const QJsonObject theme = findTheme(activeId_);
    QVariantMap picks = patch.contains(QStringLiteral("themePresets"))
        ? patch.value(QStringLiteral("themePresets")).toMap()
        : settings_->uiGet(QStringLiteral("themePresets"), QVariantMap{}).toMap();
    const QString mode = patch.value(QStringLiteral("colourMode"), colourMode()).toString();
    const QString kindAfter = mode == QLatin1String("auto") ? schemeKind() : mode;
    const bool same = lastWornTheme_ == activeId_;
    const QString before = same ? lastWornColour_ : wornColour();
    const QString beforeKey = customKey(same && !lastWornKind_.isEmpty() ? lastWornKind_ : wornKind());
    const QString afterKey = customKey(kindAfter);
    QString after = pickIn(theme, picks.value(activeId_).toMap(), kindAfter);
    QVariantMap out = patch;
    QStringList clear;
    const QString overKey = QStringLiteral("paletteOverrides"), tintsKey = QStringLiteral("tints"),
                  advKey = QStringLiteral("advanced"), customKeyName = QStringLiteral("customColours");
    QVariantMap all = settings_->uiGet(QStringLiteral("presetEdits"), QVariantMap{}).toMap();
    QVariantMap mine = all.value(activeId_).toMap();
    QVariantMap customs = patch.contains(customKeyName) ? patch.value(customKeyName).toMap()
                                                        : settings_->uiGet(customKeyName, QVariantMap{}).toMap();
    QVariantMap ours = customs.value(activeId_).toMap();
    const QVariantMap over = settings_->uiGet(overKey, QVariantMap{}).toMap();
    const QVariant adv = mine.value(before).toMap().value(advKey);
    const bool live = !over.isEmpty() || settings_->uiHas(tintsKey) || adv.isValid();
    const bool moving = before != after || beforeKey != afterKey || leave;
    bool cleared = false;
    if (moving && live && !before.isEmpty()) {
        QVariantMap c{{QStringLiteral("from"), before}};
        if (!over.isEmpty()) c[overKey] = over;
        if (settings_->uiHas(tintsKey)) c[tintsKey] = settings_->uiGet(tintsKey);
        if (adv.isValid()) c[advKey] = adv;
        // left by a flip, it is still its row's pick
        if (beforeKey != afterKey) c[QStringLiteral("worn")] = true;
        ours[beforeKey] = c;
        QVariantMap e = mine.value(before).toMap();
        e.remove(advKey);
        if (e.isEmpty()) mine.remove(before); else mine[before] = e;
        cleared = true;
    }
    const QVariantMap arrive = ours.value(afterKey).toMap();
    if (arrive.value(QStringLiteral("worn")).toBool() && (moving || !live)) {
        const QString from = arrive.value(QStringLiteral("from")).toString();
        if (from != after && !ThemePresets::findPreset(ThemePresets::colourPresets(theme), from).isEmpty()) {
            QVariantMap p = picks.value(activeId_).toMap();
            const QString m = ThemePresets::findPreset(ThemePresets::colourPresets(theme), from).value("mode").toString();
            if (m == QLatin1String("desktop")) { p[QStringLiteral("light")] = from; p[QStringLiteral("dark")] = from; }
            else p[m == QLatin1String("light") || m == QLatin1String("dark") ? m : kindAfter] = from;
            picks[activeId_] = p;
            out[QStringLiteral("themePresets")] = picks;
            after = from;
        }
        out[overKey] = arrive.value(overKey).toMap();
        if (arrive.contains(tintsKey)) out[tintsKey] = arrive.value(tintsKey); else clear << tintsKey;
        QVariantMap e = mine.value(after).toMap();
        if (arrive.contains(advKey)) e[advKey] = arrive.value(advKey); else e.remove(advKey);
        if (e.isEmpty()) mine.remove(after); else mine[after] = e;
        ours.remove(afterKey);
    } else if (cleared) {
        out[overKey] = QVariantMap{};
        clear << tintsKey;
    }
    if (mine.isEmpty()) all.remove(activeId_); else all[activeId_] = mine;
    if (all != settings_->uiGet(QStringLiteral("presetEdits"), QVariantMap{}).toMap())
        out[QStringLiteral("presetEdits")] = all;
    if (ours.isEmpty()) customs.remove(activeId_); else customs[activeId_] = ours;
    if (customs != settings_->uiGet(customKeyName, QVariantMap{}).toMap()) out[customKeyName] = customs;
    else out.remove(customKeyName);
    for (auto it = out.begin(); it != out.end();) {
        if (settings_->uiHas(it.key()) && settings_->uiGet(it.key()) == it.value()) it = out.erase(it);
        else ++it;
    }
    for (qsizetype i = clear.size() - 1; i >= 0; --i)
        if (!settings_->uiHas(clear[i])) clear.removeAt(i);
    if (out.isEmpty() && clear.isEmpty()) return;
    std::optional<EditStep> step;
    if (recordUndo) step.emplace(this);
    settings_->uiApply(out, clear);   // rewears via changed()
    rewear();
    // tints come and go without moving the worn key
    applyPalette();
    rebuildSettings();
}

void ThemeStore::setColourMode(const QString& mode) {
    if (mode != QLatin1String("light") && mode != QLatin1String("dark") && mode != QLatin1String("auto")) return;
    if (mode == colourMode() && settings_->uiHas(QStringLiteral("colourMode"))) return;
    wearPicks({{QStringLiteral("colourMode"), mode}});
}

void ThemeStore::pickColour(const QString& kind, const QString& id) {
    const QJsonObject p = ThemePresets::findPreset(ThemePresets::colourPresets(findTheme(activeId_)), id);
    if (p.isEmpty()) return;
    QVariantMap all = settings_->uiGet(QStringLiteral("themePresets"), QVariantMap{}).toMap();
    QVariantMap mine = all.value(activeId_).toMap();
    const QString mode = p.value("mode").toString();
    if (mode == QLatin1String("desktop")) {
        mine[QStringLiteral("light")] = id;
        mine[QStringLiteral("dark")] = id;
    } else {
        mine[mode == QLatin1String("light") || mode == QLatin1String("dark") ? mode : kind] = id;
    }
    all[activeId_] = mine;
    QVariantMap patch{{QStringLiteral("themePresets"), all}};
    // a pick of the kind not worn switches Mode to it, Auto included, unless
    // the theme has one kind
    if (wornKind() != kind && (kind == QLatin1String("light") || kind == QLatin1String("dark"))) {
        bool light = false, dark = false;
        for (const QJsonValue& v : ThemePresets::colourPresets(findTheme(activeId_))) {
            light = light || v.toObject().value("mode").toString() == QLatin1String("light");
            dark = dark || v.toObject().value("mode").toString() == QLatin1String("dark");
        }
        if (light && dark) patch[QStringLiteral("colourMode")] = kind;
    }
    // the row picks the preset now, not its Custom
    QVariantMap customs = settings_->uiGet(QStringLiteral("customColours"), QVariantMap{}).toMap();
    QVariantMap ours = customs.value(activeId_).toMap();
    QStringList rows{customKey(mode == QLatin1String("light") || mode == QLatin1String("dark") ? mode : kind)};
    if (mode == QLatin1String("desktop")) rows << customKey(otherKind(rows.first()));
    for (const QString& r : rows) {
        QVariantMap c = ours.value(r).toMap();
        if (!c.remove(QStringLiteral("worn"))) continue;
        ours[r] = c;
    }
    if (ours.isEmpty()) customs.remove(activeId_); else customs[activeId_] = ours;
    patch[QStringLiteral("customColours")] = customs;
    wearPicks(patch, id == wornColour() && colourCustom());
}

void ThemeStore::pickCustomColours(const QString& row) {
    const QJsonObject theme = findTheme(activeId_);
    const QString key = customKey(row.isEmpty() ? wornKind() : row);
    QVariantMap customs = settings_->uiGet(QStringLiteral("customColours"), QVariantMap{}).toMap();
    QVariantMap ours = customs.value(activeId_).toMap();
    QVariantMap c = ours.value(key).toMap();
    if (c.isEmpty() || (key == customKey(wornKind()) && colourCustom())) return;
    c[QStringLiteral("worn")] = true;
    ours[key] = c;
    customs[activeId_] = ours;
    QVariantMap patch{{QStringLiteral("customColours"), customs}};
    const QString from = c.value(QStringLiteral("from")).toString();
    const QJsonObject p = ThemePresets::findPreset(ThemePresets::colourPresets(theme), from);
    const QString mode = p.value("mode").toString();
    // the slot's kind: its row's, or on a one-kind theme the preset's
    const QString kind = key != QLatin1String("colours") ? key
                       : mode == QLatin1String("light") || mode == QLatin1String("dark") ? mode : wornKind();
    if (!p.isEmpty()) {
        QVariantMap all = settings_->uiGet(QStringLiteral("themePresets"), QVariantMap{}).toMap();
        QVariantMap mine = all.value(activeId_).toMap();
        if (mode == QLatin1String("desktop")) { mine[QStringLiteral("light")] = from; mine[QStringLiteral("dark")] = from; }
        else mine[kind] = from;
        all[activeId_] = mine;
        patch[QStringLiteral("themePresets")] = all;
    }
    if (key != QLatin1String("colours") && wornKind() != key) patch[QStringLiteral("colourMode")] = key;
    wearPicks(patch);
}

// leaving a transparency preset stashes its edits under
// ui.presetEdits.<id>.<preset>.transparency, arriving puts its own back; the
// worn one picked again drops them
void ThemeStore::pickTransparency(const QString& id) {
    if (ThemePresets::findPreset(ThemePresets::transparencyPresets(findTheme(activeId_)), id).isEmpty()) return;
    const QString before = wornTransparency(), stashKey = QStringLiteral("transparency");
    QVariantMap all = settings_->uiGet(QStringLiteral("themePresets"), QVariantMap{}).toMap();
    QVariantMap mine = all.value(activeId_).toMap();
    mine[QStringLiteral("transparency")] = id;
    all[activeId_] = mine;
    QVariantMap patch{{QStringLiteral("themePresets"), all}};
    QStringList clear = uiTransparencyKeys();
    QVariantMap edits = settings_->uiGet(QStringLiteral("presetEdits"), QVariantMap{}).toMap();
    QVariantMap theirs = edits.value(activeId_).toMap();
    const auto put = [&theirs, &stashKey](const QString& p, QVariantMap e, const QVariantMap& keys) {
        if (keys.isEmpty()) e.remove(stashKey); else e[stashKey] = keys;
        if (e.isEmpty()) theirs.remove(p); else theirs[p] = e;
    };
    if (before != id) {
        QVariantMap leave;
        for (const QString& k : uiTransparencyKeys())
            if (settings_->uiHas(k)) leave[k] = settings_->uiGet(k);
        if (!before.isEmpty()) put(before, theirs.value(before).toMap(), leave);
        const QVariantMap back = theirs.value(id).toMap().value(stashKey).toMap();
        for (auto it = back.constBegin(); it != back.constEnd(); ++it) {
            patch[it.key()] = it.value();
            clear.removeAll(it.key());
        }
    }
    put(id, theirs.value(id).toMap(), {});
    if (theirs.isEmpty()) edits.remove(activeId_); else edits[activeId_] = theirs;
    if (edits != settings_->uiGet(QStringLiteral("presetEdits"), QVariantMap{}).toMap())
        patch[QStringLiteral("presetEdits")] = edits;
    for (auto it = patch.begin(); it != patch.end();) {
        if (settings_->uiHas(it.key()) && settings_->uiGet(it.key()) == it.value()) it = patch.erase(it);
        else ++it;
    }
    for (qsizetype i = clear.size() - 1; i >= 0; --i)
        if (!settings_->uiHas(clear[i])) clear.removeAt(i);
    if (patch.isEmpty() && clear.isEmpty()) return;
    EditStep step(this);
    settings_->uiApply(patch, clear);   // rewears via changed()
}

// ---- the editor's presets ----------------------------------------------------
// A user theme keeps its presets in its file; a built-in's user-made ones live
// in <presets>/<kind>/<themeId>/<id>.json as {id, name, kind, body}, listed
// after its own. Built-in presets are never renamed, moved or deleted.

void ThemeStore::loadThemePresets(QJsonObject& t) const {
    const QString id = t.value("id").toString();
    QJsonObject presets = t.value("presets").toObject();
    bool any = false;
    for (const QString& kind : {QStringLiteral("colours"), QStringLiteral("transparency")}) {
        const QDir dir(presetsDir_ + QLatin1Char('/') + kind + QLatin1Char('/') + id);
        QJsonArray list = presets.value(kind).toArray();
        static const QRegularExpression idRe(QStringLiteral("^[a-z0-9-]+$"));
        for (const QString& name : dir.entryList({"*.json"}, QDir::Files, QDir::Name)) {
            QFile f(dir.filePath(name));
            if (!f.open(QIODevice::ReadOnly)) continue;
            const QJsonObject o = QJsonDocument::fromJson(f.readAll()).object();
            const QString pid = o.value("id").toString();
            // an id names its own file and nothing else
            if (!idRe.match(pid).hasMatch() || pid + QStringLiteral(".json") != name || presetIndex(list, pid) >= 0) continue;
            QJsonObject body = o.value("body").toObject();
            if (kind == QLatin1String("colours")) body = ThemePresets::desktopColoursInPreset(body, t, systemSentinel);
            body["id"] = pid;
            body["name"] = o.value("name").toString(pid);
            list.append(body);
            userThemePresets_.insert(kind + QLatin1Char('/') + id + QLatin1Char('/') + pid);
            any = true;
        }
        if (!list.isEmpty()) presets[kind] = list;
        // the default slots the user moved onto their own presets
        QFile df(dir.filePath(QStringLiteral("_default.json")));
        if (df.open(QIODevice::ReadOnly)) {
            const QJsonObject d = QJsonDocument::fromJson(df.readAll()).object();
            QJsonObject def = presets.value("default").toObject();
            for (auto it = d.constBegin(); it != d.constEnd(); ++it)
                if (slotsOf(kind).contains(it.key()) && presetIndex(list, it.value().toString()) >= 0) { def[it.key()] = it.value(); any = true; }
            presets["default"] = def;
        }
    }
    if (any) t["presets"] = presets;
}

bool ThemeStore::userPreset(const QString& kind, const QString& id) const {
    const QJsonObject theme = findTheme(activeId_);
    if (presetIndex(presetsOfKind(theme, kind), id) < 0) return false;
    return !theme.value("builtIn").toBool()
           || userThemePresets_.contains(kind + QLatin1Char('/') + activeId_ + QLatin1Char('/') + id);
}

QString ThemeStore::freePresetId(const QString& kind, const QString& name) const {
    QString base;
    for (const QChar c : name.toLower()) {
        if ((c >= QLatin1Char('a') && c <= QLatin1Char('z')) || (c >= QLatin1Char('0') && c <= QLatin1Char('9'))) base += c;
        else if (!base.endsWith(QLatin1Char('-'))) base += QLatin1Char('-');
    }
    while (base.endsWith(QLatin1Char('-'))) base.chop(1);
    while (base.startsWith(QLatin1Char('-'))) base.remove(0, 1);
    if (base.isEmpty()) base = QStringLiteral("preset");
    const QJsonArray list = presetsOfKind(findTheme(activeId_), kind);
    QString id = base;
    for (int n = 2; presetIndex(list, id) >= 0; ++n) id = base + QStringLiteral("-%1").arg(n);
    return id;
}

void ThemeStore::writePresets(const QString& kind, const QJsonArray& list, const QJsonObject& def, bool withDef) {
    const ListedTheme* e = listed(activeId_);
    if (!e) return;
    const bool builtIn = e->builtIn;
    QJsonObject t = findTheme(activeId_);
    QJsonObject presets = t.value("presets").toObject();
    if (list.isEmpty()) presets.remove(kind); else presets[kind] = list;
    if (withDef && def.isEmpty()) presets.remove("default");
    else if (withDef) presets["default"] = def;
    if (withDef && builtIn) {
        // the slots that name the user's own presets, beside their files
        QJsonObject mine;
        for (auto it = def.constBegin(); it != def.constEnd(); ++it)
            if (slotsOf(kind).contains(it.key())
                && userThemePresets_.contains(kind + QLatin1Char('/') + activeId_ + QLatin1Char('/') + it.value().toString()))
                mine[it.key()] = it.value();
        const QString path = presetsDir_ + QLatin1Char('/') + kind + QLatin1Char('/') + activeId_ + QStringLiteral("/_default.json");
        if (mine.isEmpty()) QFile::remove(path);
        else {
            QDir().mkpath(QFileInfo(path).path());
            QSaveFile f(path);
            if (f.open(QIODevice::WriteOnly)) { f.write(QJsonDocument(mine).toJson(QJsonDocument::Indented)); f.commit(); }
        }
    }
    if (presets.isEmpty()) t.remove("presets"); else t["presets"] = presets;
    putTheme(t);
    if (!builtIn) writeUserTheme(t);
    announceThemes();
    rewear();
    rebuildSettings();
}

void ThemeStore::storePreset(const QString& kind, const QJsonObject& preset, QJsonArray list, const QJsonObject& def) {
    const QString id = preset.value("id").toString();
    const qsizetype at = presetIndex(list, id);
    if (at >= 0) list[at] = preset; else list.append(preset);
    if (findTheme(activeId_).value("builtIn").toBool()) {
        QJsonObject body = preset;
        body.remove("id");
        body.remove("name");
        const QString dir = presetsDir_ + QLatin1Char('/') + kind + QLatin1Char('/') + activeId_;
        QDir().mkpath(dir);
        QSaveFile f(dir + QLatin1Char('/') + id + QStringLiteral(".json"));
        if (f.open(QIODevice::WriteOnly)) {
            f.write(QJsonDocument(QJsonObject{{"id", id}, {"name", preset.value("name")}, {"kind", kind}, {"body", body}})
                        .toJson(QJsonDocument::Indented));
            f.commit();
        }
        userThemePresets_.insert(kind + QLatin1Char('/') + activeId_ + QLatin1Char('/') + id);
    }
    writePresets(kind, list, def, !def.isEmpty());
}

// the palette key's place in the theme document: a scoped key under `scopes`
QString ThemeStore::pointerOf(const QString& key) {
    if (key.startsWith(QLatin1Char('@')))
        return QStringLiteral("/scopes/") + escapedPointer(key.mid(1)) + QStringLiteral("/tints");
    const ThemeFormat::Selector s = ThemeFormat::parseSelector(key);
    if (s.scope.isEmpty()) return QStringLiteral("/palette/") + escapedPointer(key);
    return QStringLiteral("/scopes/") + escapedPointer(s.scope) + QLatin1Char('/')
           + escapedPointer(ThemeFormat::selectorKey(s.key, s.part, {}));
}

QJsonArray ThemeStore::wornAdvanced() const {
    const QString id = wornColour();
    const QJsonObject edits = presetEdits().value(id).toObject();
    if (edits.contains(QStringLiteral("advanced"))) return ThemePresets::currentAdvanced(edits.value(QStringLiteral("advanced")).toArray());
    return ThemePresets::findPreset(ThemePresets::colourPresets(findTheme(activeId_)), id)
        .value(QStringLiteral("advanced")).toArray();
}

QString ThemeStore::advancedTransparency() const { return wornTransparency(); }

void ThemeStore::writeAdvanced(const QJsonArray& list, QVariantMap patch, const QStringList& clear) {
    const QString id = wornColour();
    const QJsonArray own = ThemePresets::findPreset(ThemePresets::colourPresets(findTheme(activeId_)), id)
                               .value(QStringLiteral("advanced")).toArray();
    QVariantMap all = settings_->uiGet(QStringLiteral("presetEdits"), QVariantMap{}).toMap();
    QVariantMap mine = all.value(activeId_).toMap();
    QVariantMap e = mine.value(id).toMap();
    if (list == own) e.remove(QStringLiteral("advanced")); else e[QStringLiteral("advanced")] = list.toVariantList();
    if (e.isEmpty()) mine.remove(id); else mine[id] = e;
    if (mine.isEmpty()) all.remove(activeId_); else all[activeId_] = mine;
    patch[QStringLiteral("presetEdits")] = all;
    settings_->uiApply(patch, clear);
    rewear();
    applyPalette();
    rebuildSettings();
}

void ThemeStore::recordInto(QJsonArray& list, const QString& ptr, const QJsonValue& v, bool drop) const {
    const QString tr = advancedTransparency(), mode = wornKind();
    for (qsizetype i = list.size() - 1; i >= 0; --i) {
        QJsonObject e = list[i].toObject();
        if (!ThemePresets::holds(e.value(QStringLiteral("when")).toObject(), tr, mode, effectsOn())) continue;
        const QJsonObject set = e.value(QStringLiteral("set")).toObject();
        const QJsonArray rm = e.value(QStringLiteral("remove")).toArray();
        const bool only = e.value(QStringLiteral("add")).toObject().isEmpty()
                          && ((set.size() == 1 && set.contains(ptr) && rm.isEmpty())
                              || (set.isEmpty() && rm.size() == 1 && rm[0].toString() == ptr));
        if (!only) continue;
        if (drop || (v.isNull() && !set.isEmpty())) { list.removeAt(i); return; }
        e.remove(QStringLiteral("set"));
        e.remove(QStringLiteral("remove"));
        if (v.isNull()) e[QStringLiteral("remove")] = QJsonArray{ptr};
        else e[QStringLiteral("set")] = QJsonObject{{ptr, v}};
        list[i] = e;
        return;
    }
    if (drop) return;
    list.append(v.isNull() ? QJsonObject{{"remove", QJsonArray{ptr}}} : QJsonObject{{"set", QJsonObject{{ptr, v}}}});
}

bool ThemeStore::recordPalette(const QVariantMap& set, const QStringList& unset) {
    if (!recordAdvanced_ || wornColour().isEmpty()) return false;
    QJsonArray list = wornAdvanced();
    QVariantMap over = settings_->uiGet(QStringLiteral("paletteOverrides"), QVariantMap{}).toMap();
    for (auto it = set.constBegin(); it != set.constEnd(); ++it) {
        recordInto(list, pointerOf(it.key()), QJsonValue::fromVariant(it.value()));
        over.remove(it.key());
    }
    for (const QString& k : unset) {
        recordInto(list, pointerOf(k), QJsonValue(), true);
        over.remove(k);
    }
    writeAdvanced(list, {{QStringLiteral("paletteOverrides"), over}});
    return true;
}

void ThemeStore::setRecordAdvanced(bool on) {
    if (on == recordAdvanced_) return;
    recordAdvanced_ = on;
    emit recordAdvancedChanged();
    // what the editors read switches between the authored and the recorded settings
    emit applying();
    emit settingsChanged();
}

QVariantList ThemeStore::advancedEntries() const {
    const QString tr = advancedTransparency(), mode = wornKind();
    QVariantList out;
    const QJsonArray list = wornAdvanced();
    for (qsizetype i = 0; i < list.size(); ++i) {
        QVariantMap m = list[i].toObject().toVariantMap();
        m[QStringLiteral("index")] = int(i);
        m[QStringLiteral("holds")] = ThemePresets::holds(list[i].toObject().value(QStringLiteral("when")).toObject(), tr, mode, effectsOn());
        out << m;
    }
    return out;
}

bool ThemeStore::advancedAt(const QJsonArray& list, int index, const QVariantMap& entry) {
    if (index < 0 || index >= list.size()) return false;
    if (entry.isEmpty()) return true;
    QVariantMap e = unwrapJs(entry).toMap();
    e.remove(QStringLiteral("index"));
    e.remove(QStringLiteral("holds"));
    return QJsonObject::fromVariantMap(e) == list[index].toObject();
}

void ThemeStore::setAdvancedWhen(int index, const QVariantMap& when, const QVariantMap& entry) {
    QJsonArray list = wornAdvanced();
    if (!advancedAt(list, index, entry)) return;
    const QVariantMap in = unwrapJs(when).toMap();
    QJsonObject w;
    const QVariant t = in.value(QStringLiteral("transparency"));
    if (t.typeId() == QMetaType::QString && !t.toString().isEmpty()) w["transparency"] = t.toString();
    else if (t.canConvert<QVariantList>() && t.typeId() != QMetaType::QString) {
        QJsonArray ids;
        for (const QVariant& v : t.toList()) if (!v.toString().isEmpty() && !ids.contains(v.toString())) ids << v.toString();
        if (ids.size() == 1) w["transparency"] = ids[0];
        else if (!ids.isEmpty()) w["transparency"] = ids;
    }
    const QString mode = in.value(QStringLiteral("mode")).toString();
    if (mode == QLatin1String("light") || mode == QLatin1String("dark")) w["mode"] = mode;
    if (in.contains(QStringLiteral("effects")) && in.value(QStringLiteral("effects")).typeId() == QMetaType::Bool)
        w["effects"] = in.value(QStringLiteral("effects")).toBool();
    QJsonObject e = list[index].toObject();
    if (w.isEmpty()) e.remove(QStringLiteral("when")); else e[QStringLiteral("when")] = w;
    list[index] = e;
    EditStep step(this);
    writeAdvanced(list);
}

void ThemeStore::removeAdvanced(int index, const QVariantMap& entry) {
    QJsonArray list = wornAdvanced();
    if (!advancedAt(list, index, entry)) return;
    list.removeAt(index);
    EditStep step(this);
    writeAdvanced(list);
}

void ThemeStore::removeAdvancedPointer(int index, const QString& op, const QString& pointer, const QVariantMap& entry) {
    QJsonArray list = wornAdvanced();
    if (!advancedAt(list, index, entry)) return;
    QJsonObject e = list[index].toObject();
    bool changed = false;
    if (op == QLatin1String("set") || op == QLatin1String("add")) {
        QJsonObject m = e.value(op).toObject();
        if (m.contains(pointer)) {
            m.remove(pointer);
            if (m.isEmpty()) e.remove(op); else e[op] = m;
            changed = true;
        }
    } else if (op == QLatin1String("remove")) {
        QJsonArray arr = e.value(QStringLiteral("remove")).toArray();
        QJsonArray next;
        for (const QJsonValue& v : arr) {
            if (!changed && v.toString() == pointer) { changed = true; continue; }
            next.append(v);
        }
        if (changed) {
            if (next.isEmpty()) e.remove(QStringLiteral("remove")); else e[QStringLiteral("remove")] = next;
        }
    }
    if (!changed) return;
    const bool empty = e.value(QStringLiteral("set")).toObject().isEmpty()
                    && e.value(QStringLiteral("add")).toObject().isEmpty()
                    && e.value(QStringLiteral("remove")).toArray().isEmpty();
    if (empty) list.removeAt(index); else list[index] = e;
    EditStep step(this);
    writeAdvanced(list);
}

QStringList ThemeStore::ownKeys() const {
    const QJsonObject pal = rawPalette();
    QStringList out;
    for (auto it = pal.constBegin(); it != pal.constEnd(); ++it) {
        const QString k = it.key();
        if (k.startsWith(ThemeFormat::kOwnPrefix) && !k.contains(QLatin1Char('@')) && !k.contains(QLatin1String("::")))
            out << k;
    }
    out.sort();
    return out;
}

bool ThemeStore::renameOwnKey(const QString& from, const QString& to) {
    if (!from.startsWith(ThemeFormat::kOwnPrefix) || !to.startsWith(ThemeFormat::kOwnPrefix) || from == to) return false;
    if (to.size() <= ThemeFormat::kOwnPrefix.size() || to.contains(QLatin1Char('@')) || to.contains(QLatin1String("::"))) return false;
    const QJsonObject raw = rawPalette();
    if (!raw.contains(from) || raw.contains(to)) return false;
    const QJsonObject base = themeTree(wornTheme());
    EditStep step(this);
    QVariantMap set{{to, raw.value(from).toVariant()}};
    QStringList unset;
    if (base.contains(from)) set[from] = QVariant();
    else unset << from;
    writeOverrides(set, unset);
    return true;
}

void ThemeStore::removeOwnKey(const QString& key) {
    if (!key.startsWith(ThemeFormat::kOwnPrefix)) return;
    const QJsonObject raw = rawPalette();
    if (!raw.contains(key)) return;
    const QJsonObject base = themeTree(wornTheme());
    EditStep step(this);
    QVariantMap set;
    QStringList unset;
    if (base.contains(key)) set[key] = QVariant();
    else unset << key;
    writeOverrides(set, unset);
}

// What is on screen as a colour preset over the theme: every tint it has, the
// worn preset's refs with each palette edit following a tint as a ref of its
// own, and anything else (a fill, a scope's tints, an added tint) as an
// advanced entry after the worn preset's.
QJsonObject ThemeStore::currentColourBody() const {
    const QJsonObject theme = findTheme(activeId_);
    const QJsonObject cp = ThemePresets::findPreset(ThemePresets::colourPresets(theme), wornColour());
    // the tints as the preset gives them, a borrowed palette's included, and as
    // its advanced entries leave them: a tint still at the latter is unedited
    QHash<QString, QJsonObject> base, drawn;
    for (const QJsonValue& v : wornBase().value("tints").toArray()) base.insert(v.toObject().value("id").toString(), v.toObject());
    for (const QJsonValue& v : wornTheme().value("tints").toArray()) drawn.insert(v.toObject().value("id").toString(), v.toObject());
    // the theme's own tints: one the preset takes away and the edits keep is the preset's again
    const QJsonValue ownList = theme.contains("tints") ? theme.value("tints") : paletteSource(theme).value("tints");
    QSet<QString> own, kept;
    QHash<QString, QJsonObject> ownTint;
    for (const QJsonValue& v : ownList.toArray()) {
        own.insert(v.toObject().value("id").toString());
        ownTint.insert(v.toObject().value("id").toString(), v.toObject());
    }
    QJsonArray adv = wornAdvanced();
    QJsonObject tints;
    for (const QJsonValue& v : currentTints()) {
        QJsonObject t = v.toObject();
        const QString id = t.value("id").toString();
        if (id == ThemeFormat::kAllShiftId) continue;
        kept.insert(id);
        if (base.contains(id) || (own.contains(id) && !drawn.contains(id))) {
            if (drawn.value(id) == t) t = base.value(id);
            // colour always; shift, layers, apply, position and name where they differ from the
            // theme's: a preset goes on the theme, never on the preset worn now
            const QJsonObject was = ownTint.value(id);
            QJsonObject e{{"colour", t.value("colour")}};
            if (t.contains("shift")) e["shift"] = t.value("shift");
            for (auto f = t.constBegin(); f != t.constEnd(); ++f)
                if (f.key() != QLatin1String("id") && !e.contains(f.key()) && was.value(f.key()) != f.value()) e[f.key()] = f.value();
            for (auto f = was.constBegin(); f != was.constEnd(); ++f)
                if (f.key() != QLatin1String("id") && !t.contains(f.key())) e[f.key()] = QJsonValue::Null;
            tints[id] = e.size() == 1 ? e.value("colour") : QJsonValue(e);
        } else if (drawn.contains(id)) {
            // a tint the preset adds: all of it
            t.remove("id");
            tints[id] = t;
        } else {
            adv.append(QJsonObject{{"add", QJsonObject{{"/tints/-", t}}}});
        }
    }
    for (const QString& id : own)
        if (!kept.contains(id)) tints[id] = QJsonValue::Null;
    QJsonObject refs = cp.value("refs").toObject();
    const QJsonObject tree = themeTree(wornTheme());
    const auto advSets = [&adv](const QString& ptr) {
        for (const QJsonValue& e : adv) if (e.toObject().value("set").toObject().contains(ptr)) return true;
        return false;
    };
    const QVariantMap over = settings_->uiGet(QStringLiteral("paletteOverrides"), QVariantMap{}).toMap();
    for (auto it = over.constBegin(); it != over.constEnd(); ++it) {
        const QString ptr = pointerOf(it.key());
        const QJsonValue v = QJsonValue::fromVariant(it.value());
        if (!it.key().startsWith(QLatin1Char('@')) && v.isObject() && v.toObject().value("tint").isObject()
            && tree.contains(it.key()) && !advSets(ptr)) {
            const auto bare = [](const QJsonValue& x) {
                QJsonObject o = x.isObject() ? x.toObject() : QJsonObject{};
                o.remove("tint");
                o.remove("colour");
                return o;
            };
            if (bare(v) == bare(tree.value(it.key()))) {
                refs[ptr] = v.toObject().value("tint");
                continue;
            }
        }
        recordInto(adv, ptr, v);
    }
    QJsonObject body{{"tints", tints}};
    if (!refs.isEmpty()) body["refs"] = refs;
    if (!adv.isEmpty()) body["advanced"] = adv;
    return body;
}

QJsonObject ThemeStore::currentTransparencyBody() const {
    const QJsonObject own = merged(defaults_, wornBaseSettings());
    QJsonObject body;
    for (const QString& k : uiTransparencyKeys()) {
        if (settings_->uiHas(k)) body[k] = uiOver(settings_, k, own.value(k));
        else if (own.contains(k)) body[k] = own.value(k);
    }
    return body;
}

void ThemeStore::settleColourEdits(const QString& leftId, QVariantMap patch) {
    QJsonObject shift;
    if (settings_->uiHas(QStringLiteral("tints")))
        for (const QJsonValue& v : currentTints())
            if (v.toObject().value("id").toString() == ThemeFormat::kAllShiftId) shift = v.toObject();
    QVariantMap all = settings_->uiGet(QStringLiteral("presetEdits"), QVariantMap{}).toMap();
    QVariantMap mine = all.value(activeId_).toMap();
    dropColourEdits(mine, leftId);
    if (mine.isEmpty()) all.remove(activeId_); else all[activeId_] = mine;
    patch[QStringLiteral("presetEdits")] = all;
    patch[QStringLiteral("paletteOverrides")] = QVariantMap{};
    settings_->uiApply(patch, {QStringLiteral("tints")});
    rewear();
    applyPalette();
    rebuildSettings();
    // All colours is the user's, never a preset's: it stays an edit
    if (!shift.isEmpty()) {
        QJsonArray list = baseTints(activeId_);
        if (!list.isEmpty() && list[0].toObject().value("id").toString() == ThemeFormat::kAllShiftId) list[0] = shift;
        else list.prepend(shift);
        writeTints(list);
    }
}

QString ThemeStore::saveColourPreset(const QString& name, const QString& mode) {
    if (meloRefuseFromPlugin("ThemeBackend.saveColourPreset")) return {};
    const QString n = name.trimmed();
    const QJsonObject theme = findTheme(activeId_);
    if (n.isEmpty() || theme.isEmpty()) return {};
    const QString kind = mode == QLatin1String("light") ? QStringLiteral("light")
                       : mode == QLatin1String("desktop") ? QStringLiteral("desktop")
                       : QStringLiteral("dark");
    EditStep step(this);
    const QString left = wornColour();
    QJsonObject body = currentColourBody();
    if (kind != QLatin1String("desktop")) retargetAdvancedMode(body, wornKind(), kind);
    QJsonArray list = ThemePresets::colourPresets(theme);
    QJsonObject def = ThemePresets::defaults(theme);
    if (list.isEmpty()) {
        // the theme's own look stays wearable beside it
        const QString own = freePresetId(QStringLiteral("colours"), theme.value("name").toString());
        list.append(QJsonObject{{"id", own}, {"name", theme.value("name").toString()}, {"mode", wornKind()}});
        def["colours"] = own;
        if (theme.value("builtIn").toBool()) storePreset(QStringLiteral("colours"), list[0].toObject(), {}, def);
    }
    QString id = freePresetId(QStringLiteral("colours"), n);
    for (int k = 2; presetIndex(list, id) >= 0; ++k) id = freePresetId(QStringLiteral("colours"), n) + QStringLiteral("-%1").arg(k);
    body["id"] = id;
    body["name"] = n;
    body["mode"] = kind;
    storePreset(QStringLiteral("colours"), body, list, def);
    QVariantMap picks = settings_->uiGet(QStringLiteral("themePresets"), QVariantMap{}).toMap();
    QVariantMap mine = picks.value(activeId_).toMap();
    if (kind == QLatin1String("desktop")) {
        mine[QStringLiteral("light")] = id;
        mine[QStringLiteral("dark")] = id;
    } else {
        mine[kind] = id;
    }
    picks[activeId_] = mine;
    QVariantMap patch{{QStringLiteral("themePresets"), picks}};
    // it stays worn: Mode moves to its kind, Auto included, as a pick in the other row does
    if (kind != QLatin1String("desktop") && wornKind() != kind && offersBothKinds(findTheme(activeId_)))
        patch[QStringLiteral("colourMode")] = kind;
    settleColourEdits(left, patch);
    return id;
}

QString ThemeStore::saveCustomAsPreset() {
    const QJsonObject p = ThemePresets::findPreset(ThemePresets::colourPresets(findTheme(activeId_)), wornColour());
    // Midnight 2 after Midnight, Midnight 3 after Midnight 2
    static const QRegularExpression counted(QStringLiteral(" \\d+$"));
    const QString base = p.value("name").toString(QStringLiteral("Custom")).remove(counted);
    QStringList names;
    for (const QVariant& v : colourPresets()) names << v.toMap().value("name").toString();
    QString name;
    for (int n = 2; name.isEmpty() || names.contains(name); ++n) name = base + QStringLiteral(" %1").arg(n);
    const QString slot = customKey(wornKind());
    const QString mode = p.value("mode").toString();
    return saveColourPreset(name, slot != QLatin1String("colours") ? slot
                                  : mode == QLatin1String("light") || mode == QLatin1String("dark") ? mode : wornKind());
}

QString ThemeStore::saveTransparencyPreset(const QString& name) {
    if (meloRefuseFromPlugin("ThemeBackend.saveTransparencyPreset")) return {};
    const QString n = name.trimmed();
    const QJsonObject theme = findTheme(activeId_);
    if (n.isEmpty() || theme.isEmpty()) return {};
    EditStep step(this);
    QJsonObject body = currentTransparencyBody();
    QJsonArray list = ThemePresets::transparencyPresets(theme);
    QJsonObject def = ThemePresets::defaults(theme);
    if (list.isEmpty()) {
        QJsonObject own{{"id", freePresetId(QStringLiteral("transparency"), theme.value("name").toString())},
                        {"name", theme.value("name").toString()}};
        const QJsonObject ts = merged(defaults_, themeSettingsOf(theme));
        for (const QString& k : uiTransparencyKeys()) if (ts.contains(k)) own[k] = ts.value(k);
        def["transparency"] = own.value("id");
        list.append(own);
        if (theme.value("builtIn").toBool()) storePreset(QStringLiteral("transparency"), own, {}, def);
    }
    QString id = freePresetId(QStringLiteral("transparency"), n);
    for (int k = 2; presetIndex(list, id) >= 0; ++k) id = freePresetId(QStringLiteral("transparency"), n) + QStringLiteral("-%1").arg(k);
    body["id"] = id;
    body["name"] = n;
    storePreset(QStringLiteral("transparency"), body, list, def);
    QVariantMap picks = settings_->uiGet(QStringLiteral("themePresets"), QVariantMap{}).toMap();
    QVariantMap mine = picks.value(activeId_).toMap();
    mine[QStringLiteral("transparency")] = id;
    picks[activeId_] = mine;
    settings_->uiApply({{QStringLiteral("themePresets"), picks}}, uiTransparencyKeys());
    rewear();
    rebuildSettings();
    return id;
}

void ThemeStore::updatePreset(const QString& kind, const QString& id) {
    if (meloRefuseFromPlugin("ThemeBackend.updatePreset")) return;
    if (!userPreset(kind, id)) return;
    const QJsonObject theme = findTheme(activeId_);
    const QJsonArray list = presetsOfKind(theme, kind);
    QJsonObject p = list[presetIndex(list, id)].toObject();
    EditStep step(this);
    if (kind == QLatin1String("colours")) {
        if (wornColour() != id) return;
        const QJsonObject body = currentColourBody();
        for (const char* k : {"tints", "refs", "advanced"}) p.remove(QLatin1String(k));
        for (auto it = body.constBegin(); it != body.constEnd(); ++it) p[it.key()] = it.value();
        storePreset(kind, p, list);
        settleColourEdits(id, {});
        return;
    }
    if (wornTransparency() != id) return;
    const QJsonObject body = currentTransparencyBody();
    for (auto it = body.constBegin(); it != body.constEnd(); ++it) p[it.key()] = it.value();
    storePreset(kind, p, list);
    settings_->uiApply({}, uiTransparencyKeys());
    rewear();
    rebuildSettings();
}

void ThemeStore::setPresetMode(const QString& id, const QString& mode) {
    if (mode != QLatin1String("light") && mode != QLatin1String("dark") && mode != QLatin1String("desktop")) return;
    if (!userPreset(QStringLiteral("colours"), id)) return;
    const QJsonArray list = ThemePresets::colourPresets(findTheme(activeId_));
    QJsonObject p = list[presetIndex(list, id)].toObject();
    if (p.value("mode").toString() == mode) return;
    EditStep step(this);
    const bool worn = wornColour() == id;
    p["mode"] = mode;
    storePreset(QStringLiteral("colours"), p, list);
    QVariantMap picks = settings_->uiGet(QStringLiteral("themePresets"), QVariantMap{}).toMap();
    QVariantMap mine = picks.value(activeId_).toMap();
    if (mode == QLatin1String("desktop")) {
        mine[QStringLiteral("light")] = id;
        mine[QStringLiteral("dark")] = id;
    } else {
        for (const QString& k : {QStringLiteral("light"), QStringLiteral("dark")})
            if (k != mode && mine.value(k).toString() == id) mine.remove(k);
        mine[mode] = id;
    }
    picks[activeId_] = mine;
    QVariantMap patch{{QStringLiteral("themePresets"), picks}};
    // it stays worn: Mode follows it, as a pick in the other row does
    if (worn && mode != QLatin1String("desktop") && colourMode() != QLatin1String("auto")) patch[QStringLiteral("colourMode")] = mode;
    wearPicks(patch, false, false);
}

void ThemeStore::setDefaultPreset(const QString& kind, const QString& id) {
    if (meloRefuseFromPlugin("ThemeBackend.setDefaultPreset")) return;
    const QJsonObject theme = findTheme(activeId_);
    if (!isThemePresetKind(kind) || theme.value("builtIn").toBool()) return;
    const QJsonArray list = presetsOfKind(theme, kind);
    const qsizetype at = presetIndex(list, id);
    if (at < 0) return;
    QJsonObject def = ThemePresets::defaults(theme);
    if (kind == QLatin1String("transparency")) {
        def["transparency"] = id;
    } else {
        def["colours"] = id;
        const QString m = list[at].toObject().value("mode").toString();
        if (m == QLatin1String("light") || m == QLatin1String("dark")) def[m] = id;
        else { def["light"] = id; def["dark"] = id; }
    }
    writePresets(kind, list, def, true);
}

// Effective alpha of a resolved palette entry, matching Theme.qml's flatColour/translucent.
static double entryAlpha(const QVariant& v) {
    if (v.typeId() == QMetaType::QString) {
        const ThemeFormat::Rgb c = ThemeFormat::parseHex(v.toString());
        return c.ok ? c.a : 1.0;
    }
    if (v.typeId() != QMetaType::QVariantMap) return 1.0;
    const QVariantMap m = v.toMap();
    if (m.contains(QStringLiteral("@flat"))) return entryAlpha(m.value(QStringLiteral("@flat")));
    if (m.value(QStringLiteral("layers")).typeId() == QMetaType::QVariantList) {
        const QVariantList ls = m.value(QStringLiteral("layers")).toList();
        if (!ls.isEmpty()) return entryAlpha(ls.first());
    }
    double a = 1.0;
    if (m.contains(QStringLiteral("colour"))) {
        const ThemeFormat::Rgb c = ThemeFormat::parseHex(m.value(QStringLiteral("colour")).toString());
        if (c.ok) a = c.a;
    }
    if (m.contains(QStringLiteral("opacity")))
        a *= std::clamp(m.value(QStringLiteral("opacity")).toDouble(), 0.0, 1.0);
    return a;
}

static bool windowPaletteTranslucent(const QVariantMap& palette) {
    const double a = palette.contains(QStringLiteral("window"))
        ? entryAlpha(palette.value(QStringLiteral("window"))) : 1.0;
    return a < 0.999;
}

QString ThemeStore::drawnGlassBlur(bool presetBlur) const {
    // An authored-translucent theme with blur off (e.g. Modern on its Clear transparency) or an explicit blur override keeps blur off.
    const bool explicitOff = settings_->uiHas(QStringLiteral("blur"))
        || wornSettings().value(QStringLiteral("opacity")).toObject().value(QStringLiteral("window")).toDouble(1.0) < 1.0;
    const bool blurOn = presetBlur
        || (effectsOn() && !explicitOff && windowPaletteTranslucent(resolvedPalette_));
    if (!blurOn) return QStringLiteral("off");
    static const QStringList kModes{"always", "focus", "unfocus", "hover", "away", "off"};
    QString mode = settings_->uiGet(QStringLiteral("blurMode"), QStringLiteral("focus")).toString();
    return kModes.contains(mode) ? mode : QStringLiteral("focus");
}

void ThemeStore::syncGlassBlur() {
    if (mergedSettings_.isEmpty()) return;
    const bool presetBlur = effectsOn() && mergedSettings_.value(QStringLiteral("blur"), false).toBool();
    const QString want = drawnGlassBlur(presetBlur);
    if (drawnSettings_.value(QStringLiteral("glassBlur")).toString() == want
        && shownSettings_.value(QStringLiteral("glassBlur")).toString() == want)
        return;
    drawnSettings_[QStringLiteral("glassBlur")] = want;
    shownSettings_[QStringLiteral("glassBlur")] = want;
    emit applying();
    emit settingsChanged();
}

// the worn transparency under Amount and Transparency effects, and the Blur mode
QVariantMap ThemeStore::withDrawn(const QVariantMap& m) const {
    // A surface the palette sets but the map does not name is opaque: filled
    // here, so QML reads every role from the map.
    QJsonObject op = QJsonObject::fromVariantMap(m.value(QStringLiteral("opacity")).toMap());
    const QJsonObject pal = rawPalette();
    // or, where the theme says opacityInherit, as see-through as the nearest role above it the map names
    const bool inherit = m.value(QStringLiteral("opacityInherit")).toBool();
    QJsonObject filled = op;
    for (const QString& r : ThemeFormat::surfaceRoles())
        if (!ThemeFormat::isFloatingRole(r) && !op.contains(r) && pal.contains(r) && !pal.value(r).isNull())
            filled[r] = inherit ? ThemeFormat::roleOpacity(pal, op, r, true) : 1.0;
    op = filled;
    QJsonObject s{{"opacity", op}, {"menuBlur", QJsonValue::fromVariant(m.value(QStringLiteral("menuBlur")))},
                  {"blur", m.value(QStringLiteral("blur"), false).toBool()}};
    const double amount = std::clamp(settings_->uiGet(QStringLiteral("transparencyAmount"), 1.0).toDouble(), 0.0, 2.0);
    const ThemePresets::Drawn d = ThemePresets::drawnTransparency(s, amount, effectsOn());
    QVariantMap out = m;
    if (m.contains(QStringLiteral("opacity")) || !op.isEmpty()) out[QStringLiteral("opacity")] = d.opacity.toVariantMap();
    out[QStringLiteral("groundLevel")] = d.ground;
    out[QStringLiteral("glassBlur")] = drawnGlassBlur(d.blur);
    out[QStringLiteral("menuBlur")] = d.menuBlur;
    return out;
}
