#include <QtTest>
#include "NextModern.h"
#include <algorithm>
#include <QColor>
#include <QDir>
#include <QFile>
#include <QGuiApplication>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QPalette>
#include <QProcess>
#include <QTemporaryDir>
#include <functional>
#include <memory>
#include "LegacyThemes.h"
#include "SettingsStore.h"
#include "SidecarService.h"
#include "ThemeFormat.h"
#include "ThemeMigration.h"
#include "ThemePresets.h"
#include "ThemeStore.h"

using ThemeMigration::kStarsId;
using Lookup = std::function<QJsonObject(const QString&)>;

// A folder that refuses new files. Windows ignores a folder's read-only flag:
// a deny entry for Everyone stops them instead.
static void setWritable(const QString& dir, bool writable) {
#ifdef Q_OS_WIN
    const QString native = QDir::toNativeSeparators(dir);
    QProcess::execute(QStringLiteral("icacls"), writable
        ? QStringList{native, QStringLiteral("/remove:d"), QStringLiteral("*S-1-1-0")}
        : QStringList{native, QStringLiteral("/deny"), QStringLiteral("*S-1-1-0:(WD,AD)")});
#else
    QFile::setPermissions(dir, writable ? QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner
                                        : QFile::ReadOwner | QFile::ExeOwner);
#endif
}

// A settings blob an older melo left behind, migrated by a real
// ThemeStore, draws what that melo drew. The before side is the old merge
// (theme <- ui, opacityScale for a surface the map lacks, glassBlur as the
// blur) through ThemeStore::drawnPalette; the after side is the store.
class TestThemeMigration : public QObject {
    Q_OBJECT

    static QJsonObject read(const QString& path) {
        QFile f(path);
        return f.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(f.readAll()).object() : QJsonObject{};
    }
    static QByteArray bytesOf(const QString& path) {
        QFile f(path);
        return f.open(QIODevice::ReadOnly) ? f.readAll() : QByteArray{};
    }
    static QJsonObject legacy(const QString& id) {
        for (const QJsonObject& t : legacyBuiltIns())
            if (t["id"].toString() == id) return t;
        return {};
    }
    static QJsonObject bundledFile(const QString& id) {
        QJsonObject t = read(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes/") + id + "/theme.json");
        t["id"] = id;
        t["builtIn"] = true;
        return t;
    }
    static QList<QJsonObject> bundled() { return {bundledFile("modern"), bundledFile("hifi")}; }
    // an older melo's parts: today's keys and the retired transparency ones
    static QMap<QString, QStringList> oldParts() {
        auto parts = ThemeStore::keysOfParts();
        parts["transparency"] << "opacityScale" << "glassBlur";
        return parts;
    }
    static QStringList lookKeys() {
        QStringList out;
        const auto parts = oldParts();
        for (auto it = parts.begin(); it != parts.end(); ++it)
            if (it.key() != QLatin1String("behaviour") && it.key() != QLatin1String("size")) out += it.value();
        return out;
    }
    // what an older melo looked a theme up in: the built-ins it had, then the files
    static Lookup oldLookup(const QList<QJsonObject>& files = {}) {
        return [files](const QString& id) -> QJsonObject {
            for (const QJsonObject& t : legacyBuiltIns()) if (t["id"].toString() == id) return t;
            for (const QJsonObject& t : bundled()) if (t["id"].toString() == id) return t;
            for (const QJsonObject& t : files) if (t["id"].toString() == id) return t;
            return {};
        };
    }
    // ui as an older melo left it after wearing `theme` whole: every look key
    // the theme or the defaults give, no palette edits
    static QVariantMap woreWhole(const QJsonObject& theme, const Lookup& lookup) {
        QVariantMap ui;
        const QJsonObject defs = defaultSettingsJson();
        const QJsonObject ts = ThemeFormat::resolvedSettings(theme, oldParts(), lookup);
        for (const QString& k : lookKeys()) {
            if (ts.contains(k)) ui[k] = ts[k].toVariant();
            else if (defs.contains(k)) ui[k] = defs[k].toVariant();
        }
        ui["activeThemeId"] = theme["id"].toString();
        ui["paletteOverrides"] = QVariantMap{};
        return ui;
    }

    // Theme.qml modeOpacity
    static double modeOpacity(const QString& mode, double value, double master) {
        if (mode == QLatin1String("master")) return master;
        return mode == QLatin1String("custom") ? std::clamp(value, 0.0, 1.0) : 1.0;
    }
    // Theme.qml roleFrom's opacity: its own, else one its chain names, else a
    // surface at `scale` (an older melo's opacityScale; 1 since v12) and the rest at 1
    static double drawnOpacity(QJsonObject op, const QVariantMap& pal, double scale, const QString& name) {
        const QString base = name.contains("::") ? QStringLiteral("border") : name.section('@', 0, 0);
        if (base != name && !op.contains(name)) {
            QString c = base;
            while (!op.contains(c) && !pal.contains(c) && !ThemeFormat::legacyParent(c).isEmpty()) c = ThemeFormat::legacyParent(c);
            if (op.contains(c)) op.insert(name, op.value(c));
        }
        QStringList chain{name};
        while (!pal.contains(chain.last()) && !ThemeFormat::legacyParent(chain.last()).isEmpty())
            chain << ThemeFormat::legacyParent(chain.last());
        if (chain.size() > 1 && !op.contains(name))
            for (const QString& c : chain)
                if (op.contains(c)) { op.insert(name, op.value(c)); break; }
        if (op.contains(name)) return op[name].toDouble();
        return ThemeFormat::isFloatingRole(base) || !ThemeFormat::isLegacySurfaceRole(base) ? 1.0 : scale;
    }
    // the same of a look this build draws: by the role tree
    static double drawnOpacityNow(const QJsonObject& op, const QVariantMap& pal, const QString& name) {
        if (name.contains("::") || name.contains('@') || ThemeFormat::nodeOf(name).isEmpty()) return op.contains(name) ? op[name].toDouble() : 1.0;
        return ThemeFormat::roleOpacity(QJsonObject::fromVariantMap(pal), op, name, false);
    }
    // an unset page or row is transparent (Theme.qml roleFallback): no opacity shows
    static bool drawsNothing(const QVariantMap& pal, const QString& name) {
        const QString base = name.contains("::") ? QStringLiteral("border") : name.section('@', 0, 0);
        if ((base != "page" && base != "row") || pal.contains(name)) return false;
        for (QString c = base; !c.isEmpty(); c = ThemeFormat::legacyParent(c)) if (pal.contains(c)) return false;
        return true;
    }
    struct Look {
        QVariantMap palette;
        QJsonObject opacity;   // the map as merged, before roleFrom reads it
        double scale = 1;      // what a surface without its own drew at
        QString glassBlur;
        bool menuBlur = false;   // an older "on" is on
        double video = 1, visualizer = 1;   // as drawn: opaque 1, master the master, custom its own
        int fontWeight = 0;
        QJsonValue background;
    };
    // what an older melo drew wearing `theme` under `ui`
    // `modern`: the look migrates to a Modern preset, where only System follows the desktop
    static Look oldLook(const QJsonObject& theme, const QVariantMap& ui, const Lookup& lookup, bool modern = false) {
        Look l;
        const QString from = theme["parts"].toObject()["palette"].toString();
        const QJsonObject src = !theme["palette"].toObject().isEmpty() || from.isEmpty() ? theme : lookup(from);
        QJsonObject raw = ThemeFormat::flattenScopes(ThemeFormat::resolvedPalette(theme, lookup), src["scopes"].toObject());
        const QVariantMap over = ui.value("paletteOverrides").toMap();
        for (auto it = over.begin(); it != over.end(); ++it) {
            if (it.value().isNull()) raw.remove(it.key());
            else raw[it.key()] = QJsonValue::fromVariant(it.value());
        }
        QJsonArray tints = src["tints"].toArray();
        if (src["shift"].isObject()) tints.prepend(QJsonObject{{"id", ThemeFormat::kAllShiftId}, {"shift", src["shift"]}});
        if (ui.contains("tints")) tints = QJsonValue::fromVariant(ui["tints"]).toArray();
        // a desktop accent worn as Modern is its fallback
        for (qsizetype i = 0; modern && i < tints.size(); ++i) {
            QJsonObject t = tints[i].toObject();
            const QString c = t["colour"].toString();
            if (c.startsWith("systemaccent:")) { t["colour"] = c.mid(13); tints[i] = t; }
        }
        l.palette = ThemeStore::drawnPalette(raw, tints);
        QJsonObject s = defaultSettingsJson();
        const QJsonObject ts = ThemeFormat::resolvedSettings(theme, oldParts(), lookup);
        for (auto it = ts.begin(); it != ts.end(); ++it) s[it.key()] = it.value();
        for (const QString& k : lookKeys()) if (ui.contains(k)) s[k] = QJsonValue::fromVariant(ui[k]);
        const double scale = s["opacityScale"].toDouble(1);
        QJsonObject op = s["opacity"].toObject();
        l.opacity = op;
        l.scale = scale;
        l.glassBlur = s["glassBlur"].toString();
        l.menuBlur = ThemeFormat::menuBlurValue(s["menuBlur"]).toBool();
        l.video = modeOpacity(s["videoOpacityMode"].toString(), s["videoOpacity"].toDouble(1), scale);
        l.visualizer = modeOpacity(s["visualizerOpacityMode"].toString(), s["visualizerOpacity"].toDouble(1), scale);
        l.fontWeight = s["fontWeight"].toInt();
        l.background = s["background"];
        return l;
    }
    static Look newLook(const ThemeStore& store) {
        Look l;
        const QVariantMap st = store.settings();
        l.palette = store.palette();
        l.opacity = QJsonObject::fromVariantMap(st.value("opacity").toMap());
        l.glassBlur = st.value("glassBlur").toString();
        l.menuBlur = ThemeFormat::menuBlurValue(QJsonValue::fromVariant(st.value("menuBlur"))).toBool();
        const double ground = st.value("groundLevel", 1).toDouble();
        l.video = modeOpacity(st.value("videoOpacityMode").toString(), st.value("videoOpacity", 1).toDouble(), ground);
        l.visualizer = modeOpacity(st.value("visualizerOpacityMode").toString(), st.value("visualizerOpacity", 1).toDouble(), ground);
        l.fontWeight = st.value("fontWeight").toInt();
        l.background = QJsonValue::fromVariant(st.value("background"));
        return l;
    }
    // one colour however it is spelled: #rrggbb is #ffrrggbb
    static QJsonValue norm(const QJsonValue& v) {
        if (v.isString()) {
            const QColor c(v.toString());
            return v.toString().startsWith(QLatin1Char('#')) && c.isValid() ? QJsonValue(c.name(QColor::HexArgb)) : v;
        }
        if (v.isObject()) {
            QJsonObject o = v.toObject();
            for (auto it = o.begin(); it != o.end(); ++it) it.value() = norm(it.value());
            return o;
        }
        if (v.isArray()) {
            QJsonArray a;
            for (const QJsonValue& x : v.toArray()) a.append(norm(x));
            return a;
        }
        return v;
    }
    static QString js(const QJsonValue& v) {
        return QString::fromUtf8(QJsonDocument(QJsonArray{v}).toJson(QJsonDocument::Compact));
    }
    // every palette key, every surface's opacity, the blur, the menu blur, the
    // modes, the master they read, the weight and the background
    // `taken`: on Modern, the roles its design picks restyle (NextModern.h)
    static void sameLook(const Look& was, const Look& is, const QString& tag, bool palette = true,
                         const QSet<QString>& taken = {}) {
        if (palette) {
            // a role as each draws it: the older look by the chain of its day
            const QJsonObject wp = QJsonObject::fromVariantMap(was.palette), ip = QJsonObject::fromVariantMap(is.palette);
            // a light look's white knob gained a ring in its borderStrong; the volume knob and the scroll thumb follow it
            const QJsonValue ring = norm(QJsonObject{{"layers", QJsonArray{"#ffffff",
                QJsonObject{{"colour", is.palette.value("borderStrong").toString()}, {"mask", "edge"}, {"maskDist", 1}}}}});
            for (const QString& k : ThemeFormat::legacyRoles()) {
                if (taken.contains(k)) continue;
                const QJsonValue a = norm(ThemeFormat::drawnEntry(wp, k, true)), b = norm(ThemeFormat::drawnEntry(ip, k));
                if ((k == QLatin1String("sliderKnob") || k == QLatin1String("volumeKnob") || k == QLatin1String("scrollbarThumb"))
                    && b == ring) continue;
                QVERIFY2(a == b, qPrintable(QStringLiteral("%1 palette %2: %3 became %4").arg(tag, k, js(a), js(b))));
            }
            QStringList keys = was.palette.keys() + is.palette.keys();
            keys.removeDuplicates();
            for (const QString& k : keys) {
                if (k.contains('@') || k.contains("::") || !ThemeFormat::nodeOf(k).isEmpty() || taken.contains(k)) continue;
                const QJsonValue a = norm(QJsonValue::fromVariant(was.palette.value(k)));
                const QJsonValue b = norm(QJsonValue::fromVariant(is.palette.value(k)));
                if (k == QLatin1String("sliderKnob") && a.isNull() && b == ring) continue;
                QVERIFY2(a == b, qPrintable(QStringLiteral("%1 palette %2: %3 became %4").arg(tag, k, js(a), js(b))));
            }
        }
        // every role at the opacity roleFrom gives it
        QStringList roles = ThemeFormat::legacyRoles() + was.palette.keys() + is.palette.keys() + was.opacity.keys() + is.opacity.keys();
        roles.removeDuplicates();
        for (const QString& r : roles) {
            // Modern had no scopes before its picks: a scoped role on it is one of them
            if ((drawsNothing(was.palette, r) && drawsNothing(is.palette, r)) || taken.contains(r)
                || (!taken.isEmpty() && r.contains(QLatin1Char('@')))) continue;
            const double a = drawnOpacity(was.opacity, was.palette, was.scale, r), b = drawnOpacityNow(is.opacity, is.palette, r);
            QVERIFY2(std::abs(a - b) < 1e-6, qPrintable(QStringLiteral("%1 opacity %2: %3 became %4").arg(tag, r).arg(a).arg(b)));
        }
        QCOMPARE(is.glassBlur, was.glassBlur);
        QCOMPARE(is.menuBlur, was.menuBlur);
        QVERIFY2(std::abs(was.video - is.video) < 1e-6, qPrintable(QStringLiteral("%1 video %2 became %3").arg(tag).arg(was.video).arg(is.video)));
        QVERIFY2(std::abs(was.visualizer - is.visualizer) < 1e-6,
                 qPrintable(QStringLiteral("%1 visualizer %2 became %3").arg(tag).arg(was.visualizer).arg(is.visualizer)));
        QCOMPARE(is.fontWeight, was.fontWeight);
        QCOMPARE(norm(is.background), norm(was.background));
    }

    // what Modern changed on purpose since the old looks: Solid draws the surfaces it left at
    // 0.65 whole; a light look draws Now playing's words in light ink, outlined
    static void approvedChanges(Look& was, const QString& transparency, const QString& mode) {
        static const QStringList content{"player", "card", "button", "hover", "selected", "scrollbar"};
        const bool oldSolid = std::all_of(content.begin(), content.end(), [&](const QString& k) {
            return std::abs(was.opacity.value(k).toDouble(-1) - 0.65) < 1e-9; });
        if (transparency == QLatin1String("solid") && oldSolid)
            for (const QString& k : content) was.opacity[k] = 1.0;
        // Modern draws no outline on its text in any transparency (d9191bb79)
        const QVariantMap oldText = was.palette.value("text").toMap();
        if (oldText.value("effect").toMap().value("kind") == QLatin1String("outline")) {
            QVariantMap bare = oldText;
            bare.remove("effect");
            was.palette["text"] = bare.size() == 1 && bare.contains("colour") ? QVariant(bare.value("colour")) : QVariant(bare);
        }
        if (mode == QLatin1String("light"))
            was.palette["textOverArt"] = QVariantMap{
                {"colour", "#ffe0e0e0"},
                {"effect", QVariantMap{{"colour", QVariantMap{{"source", "adaptive"}}}, {"dx", 0}, {"dy", 0}, {"kind", "outline"},
                                       {"opacity", 0.85}, {"size", 1}, {"soft", 0}}}};
        // a dark look on Clear: its words over art are its text with the outline at 0.85
        else if (transparency == QLatin1String("clear") && was.palette.value("text").toMap().contains("effect")) {
            QVariantMap over = was.palette.value("text").toMap(), e = over.value("effect").toMap();
            e["opacity"] = 0.85;
            over["effect"] = e;
            was.palette["textOverArt"] = over;
        }
    }

    // a melo over a fresh config: `files` in themes/, the built-ins shipped,
    // then `ui` arriving as the saved settings do
    struct Melo {
        QTemporaryDir dir;
        SidecarService sidecar;
        SettingsStore settings{&sidecar};
        std::unique_ptr<ThemeStore> store;
        explicit Melo(const QList<QJsonObject>& files = {}) {
            QDir().mkpath(dir.path() + "/themes");
            for (const QJsonObject& t : files) {
                QFile f(path(t["id"].toString()));
                if (f.open(QIODevice::WriteOnly)) f.write(QJsonDocument(t).toJson());
            }
            qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
            store = std::make_unique<ThemeStore>(&settings);
            store->addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        }
        QString path(const QString& id) const { return dir.path() + "/themes/" + id + ".json"; }
        void load(const QVariantMap& ui) { settings.apply(QJsonObject{{"ui", QJsonObject::fromVariantMap(ui)}}); }
        QVariant ui(const QString& k) const { return settings.uiGet(k); }
    };

private slots:
    void initTestCase() {
        QPalette p;
        p.setColor(QPalette::Window, QColor("#202326"));
        p.setColor(QPalette::WindowText, QColor("#fcfcfc"));
        p.setColor(QPalette::Base, QColor("#141618"));
        p.setColor(QPalette::Highlight, QColor("#3daee9"));
        p.setColor(QPalette::Mid, QColor("#3b4045"));
        p.setColor(QPalette::Midlight, QColor("#2e3236"));
        QGuiApplication::setPalette(p);
    }

    // every row of the built-ins table, worn as it was picked
    void everyBuiltInRow_data() {
        QTest::addColumn<QString>("active");
        QTest::addColumn<QString>("colours");
        QTest::addColumn<QString>("transparency");
        QTest::addColumn<QString>("mode");
        QTest::addColumn<double>("amount");
        const double glass = 0.5 / 0.65;
        QTest::newRow("system") << "modern" << "system" << "solid" << "auto" << 1.0;
        QTest::newRow("dark-default") << "modern" << "dark" << "frosted" << "dark" << 1.0;
        QTest::newRow("midnight-blue") << "modern" << "midnight" << "frosted" << "dark" << glass;
        QTest::newRow("midnight-stars") << kStarsId << "" << "" << "dark" << 1.0;
        QTest::newRow("rose") << "modern" << "rose" << "frosted" << "dark" << glass;
        QTest::newRow("dark-solid") << "modern" << "dark" << "solid" << "dark" << 1.0;
        QTest::newRow("oled-black") << "modern" << "oled-black" << "solid" << "dark" << 1.0;
        QTest::newRow("charcoal") << "modern" << "charcoal" << "solid" << "dark" << 1.0;
        QTest::newRow("forest") << "modern" << "forest" << "solid" << "dark" << 1.0;
        QTest::newRow("dark-transparent") << "modern" << "dark" << "clear" << "dark" << 1.0;
        QTest::newRow("midnight-transparent") << "modern" << "midnight" << "clear" << "dark" << 1.0;
        QTest::newRow("light") << "modern" << "light" << "solid" << "light" << 1.0;
        QTest::newRow("light-blue") << "modern" << "light-blue" << "solid" << "light" << 1.0;
        QTest::newRow("light-glass") << "modern" << "light" << "frosted" << "light" << glass;
        QTest::newRow("light-blue-glass") << "modern" << "light-blue" << "frosted" << "light" << glass;
        QTest::newRow("light-transparent") << "modern" << "light" << "clear" << "light" << 1.0;
        QTest::newRow("hifi") << "hifi" << "" << "" << "" << 1.0;
    }
    void everyBuiltInRow() { builtInRow(false); }
    // only the id: what a config that never wore it whole holds
    void everyBuiltInRowBare_data() { everyBuiltInRow_data(); }
    void everyBuiltInRowBare() { builtInRow(true); }
    void builtInRow(bool bare) {
        QFETCH(QString, active);
        QFETCH(QString, colours);
        QFETCH(QString, transparency);
        QFETCH(QString, mode);
        QFETCH(double, amount);
        const QString id = QString::fromLatin1(QTest::currentDataTag());
        const Lookup lookup = oldLookup();
        const QJsonObject old = lookup(id);
        QVERIFY(!old.isEmpty());
        const QVariantMap ui = bare ? QVariantMap{{"activeThemeId", id}} : woreWhole(old, lookup);
        Look was = oldLook(old, ui, lookup, active == QLatin1String("modern"));
        approvedChanges(was, transparency, mode);

        Melo m;
        m.load(ui);
        ThemeStore& s = *m.store;
        QCOMPARE(s.activeId(), active);
        QCOMPARE(m.ui("activeThemeId").toString(), active);
        QCOMPARE(m.ui("themeModel").toInt(), 12);
        QVERIFY(!m.settings.uiHas("opacityScale"));
        QVERIFY(!m.settings.uiHas("glassBlur"));
        // a v12 file has no glassBlur: the mode stays at its default
        const QString glass = old["settings"].toObject()["glassBlur"].toString(QStringLiteral("off"));
        QCOMPARE(m.settings.uiGet("blurMode", "focus").toString(), glass == QLatin1String("off") ? QStringLiteral("focus") : glass);
        if (!mode.isEmpty()) QCOMPARE(m.ui("colourMode").toString(), mode);
        else QVERIFY(!m.settings.uiHas("colourMode"));
        QVERIFY(std::abs(m.ui("transparencyAmount").toDouble() - amount) < 1e-9 || (amount == 1.0 && !m.settings.uiHas("transparencyAmount")));
        if (active == QLatin1String("modern")) {
            QCOMPARE(s.wornColour(), colours);
            QCOMPARE(s.wornTransparency(), transparency);
            // the other pick for Auto
            const QVariantMap picks = m.ui("themePresets").toMap().value("modern").toMap();
            const QHash<QString, QString> pair{{"dark", "light"}, {"light", "dark"}, {"midnight", "light-blue"},
                                               {"light-blue", "midnight"}, {"system", "system"}, {"rose", "light"},
                                               {"charcoal", "light"}, {"forest", "light"}, {"oled-black", "light"}};
            const QString kind = mode == QLatin1String("light") ? "light" : "dark";
            QCOMPARE(picks.value(kind).toString(), colours);
            QCOMPARE(picks.value(kind == QLatin1String("light") ? "dark" : "light").toString(), pair.value(colours));
            QCOMPARE(picks.value("transparency").toString(), transparency);
            // no transparency key left over the preset
            for (const QString& k : ThemePresets::transparencyKeys()) QVERIFY2(!m.settings.uiHas(k), qPrintable(k));
        }
        // the hi-fi's pictures are baked per store; its palette is untouched
        sameLook(was, newLook(s), id, id != QLatin1String("hifi"), active == QLatin1String("modern") ? kNextModernTaken : QSet<QString>{});
        if (QTest::currentTestFailed()) return;
        QVERIFY2(!s.dirty(), qPrintable(id));
    }

    // Dark Glass with colour, tint, master and blur edits
    void migratesEditedDarkGlass_data() {
        QTest::addColumn<QString>("theme");
        QTest::addColumn<QVariantMap>("edits");
        QTest::addColumn<QString>("transparency");
        QTest::addColumn<double>("amount");
        QTest::addColumn<bool>("custom");
        QVariantMap master;
        {
            // the master slider at 0.6: every non-floating surface at it
            QVariantMap op = QJsonObject(ThemeFormat::opacityJson(0.65)).toVariantMap();
            for (const QString& r : ThemeFormat::legacySurfaceRoles()) if (!ThemeFormat::isFloatingRole(r)) op[r] = 0.6;
            op["menu"] = 0.65;
            master = {{"opacityScale", 0.6}, {"opacity", op},
                      {"paletteOverrides", QVariantMap{{"window", "#203040"},
                                                       {"card", QVariantMap{{"colour", "#405060"}, {"blend", "multiply"}}},
                                                       {"button", QVariantMap{{"colour", "#aa5500"},
                                                                              {"tint", QVariantMap{{"id", "t1"}, {"l", 0}, {"c", 1}, {"h", 0}}}}}}},
                      {"tints", QVariantList{QVariantMap{{"id", "desktop"}, {"name", "Desktop accent"}, {"colour", "#33cc66"}},
                                             QVariantMap{{"id", "t1"}, {"name", "A"}, {"colour", "#aa5500"}}}}};
        }
        QTest::newRow("colours, tints and master") << "dark-default" << master << "frosted" << 1.0 << true;
        // Midnight Blue's map on Dark Glass is Frosted under an Amount
        const QJsonObject mb = legacy("midnight-blue")["settings"].toObject();
        QTest::newRow("map at another level") << "dark-default"
            << QVariantMap{{"opacityScale", 0.5}, {"opacity", mb["opacity"].toObject().toVariantMap()}} << "frosted" << 0.5 / 0.65 << false;
        QTest::newRow("blur off") << "dark-default" << QVariantMap{{"glassBlur", "off"}} << "frosted" << 1.0 << true;
        QTest::newRow("blur always") << "dark-default" << QVariantMap{{"glassBlur", "always"}} << "frosted" << 1.0 << false;
        QTest::newRow("menu blur off and all colours") << "dark-default"
            << QVariantMap{{"menuBlur", "off"},
                           {"tints", QVariantList{QVariantMap{{"id", "*"}, {"shift", QVariantMap{{"l", 0.05}, {"c", 1.2}, {"h", 20}}}},
                                                  QVariantMap{{"id", "desktop"}, {"name", "Desktop accent"}, {"colour", "systemaccent:#cc3333"}}}}}
            << "frosted" << 1.0 << true;
        QTest::newRow("light transparent heavier") << "light-transparent" << QVariantMap{{"fontWeight", 600}, {"glassContrast", 1.3}}
                                                   << "clear" << 1.0 << true;
        QTest::newRow("solid made see-through") << "dark-solid" << master << "solid" << 1.0 << true;
        // an old Solid with one more surface at 0.65 is an edit: it stays Solid's Custom
        QVariantMap panel = legacy("dark-solid")["settings"].toObject()["opacity"].toObject().toVariantMap();
        panel["panel"] = 0.65;
        QTest::newRow("solid with a see-through panel") << "dark-solid" << QVariantMap{{"opacity", panel}} << "solid" << 1.0 << true;
    }
    void migratesEditedDarkGlass() {
        QFETCH(QString, theme);
        QFETCH(QVariantMap, edits);
        QFETCH(QString, transparency);
        QFETCH(double, amount);
        QFETCH(bool, custom);
        const Lookup lookup = oldLookup();
        QVariantMap ui = woreWhole(lookup(theme), lookup);
        for (auto it = edits.begin(); it != edits.end(); ++it) ui[it.key()] = it.value();
        Look was = oldLook(lookup(theme), ui, lookup, true);
        // an edited map stays the edit; only the light ink is Modern's change
        approvedChanges(was, QString(), theme.startsWith(QLatin1String("light")) ? QStringLiteral("light") : QString());
        Melo m;
        m.load(ui);
        QCOMPARE(m.store->activeId(), QStringLiteral("modern"));
        QCOMPARE(m.store->wornTransparency(), transparency);
        QVERIFY2(std::abs(m.settings.uiGet("transparencyAmount", 1.0).toDouble() - amount) < 1e-9, qPrintable(m.ui("transparencyAmount").toString()));
        sameLook(was, newLook(*m.store), QString::fromLatin1(QTest::currentDataTag()), true, kNextModernTaken);
        if (QTest::currentTestFailed()) return;
        QCOMPARE(m.store->dirty(), custom);
        QCOMPARE(m.ui("blurMode").toString(), edits.value("glassBlur", "focus").toString() == QLatin1String("off")
                                                  ? QStringLiteral("focus") : edits.value("glassBlur", "focus").toString());
    }

    // its own theme, its starfield, its 0.85 content opacity at 0.5
    void midnightStarsBecomesUserTheme() {
        const Lookup lookup = oldLookup();
        QVariantMap ui = woreWhole(legacy("midnight-stars"), lookup);
        ui["fadeMode"] = "focus";
        ui["themeRecents"] = QVariantList{"midnight-stars", "rose"};
        const Look was = oldLook(legacy("midnight-stars"), ui, lookup);
        Melo m;
        m.load(ui);
        QCOMPARE(m.store->activeId(), kStarsId);
        QCOMPARE(m.store->activeName(), QStringLiteral("Midnight Stars"));
        QVERIFY(!m.store->activeBuiltIn());
        const QJsonObject file = read(m.path(kStarsId));
        QCOMPARE(file["name"].toString(), QStringLiteral("Midnight Stars"));
        QCOMPARE(file["version"].toInt(), ThemeFormat::kThemeVersion);
        QVERIFY(!file["settings"].toObject().contains("opacityScale"));
        QVERIFY(!file["settings"].toObject().contains("glassBlur"));
        QCOMPARE(file["settings"].toObject()["blur"].toBool(), true);
        QCOMPARE(file["settings"].toObject()["background"].toObject()["type"].toString(), QStringLiteral("starfield"));
        QCOMPARE(file["settings"].toObject()["opacity"].toObject()["card"].toDouble(), 0.425);
        QCOMPARE(m.ui("themeRecents").toStringList(), (QStringList{kStarsId, "modern"}));
        sameLook(was, newLook(*m.store), QStringLiteral("midnight-stars"));
        if (QTest::currentTestFailed()) return;
        QVERIFY(!m.store->dirty());
        QCOMPARE(m.ui("fadeMode").toString(), QStringLiteral("focus"));
    }

    // a user theme pointing at retired built-ins draws as it did
    void retiredPointerFrozen() {
        const QJsonObject ptr{
            {"version", 11}, {"id", "custom-ptr"}, {"name", "Pointer"}, {"palette", QJsonObject{}},
            {"parts", QJsonObject{{"palette", "dark-default"}, {"transparency", "midnight-blue"},
                                  {"type", "light"}, {"behaviour", "system"}}},
            {"settings", QJsonObject{{"windowRadius", 9},
                                     {"opacity", QJsonObject{{"window", 0.6}, {"chrome", 0.6}, {"card", 0.65}}}}}};
        const QJsonObject plain{{"version", 11}, {"id", "custom-plain"}, {"name", "Plain"},
                                {"palette", QJsonObject{{"window", "#101010"}}}, {"settings", QJsonObject{{"windowRadius", 3}}}};
        const Lookup lookup = oldLookup({ptr, plain});
        const QVariantMap ui = woreWhole(ptr, lookup);
        const Look was = oldLook(ptr, ui, lookup);
        Melo m({ptr, plain});
        const QByteArray plainBytes = bytesOf(m.path("custom-plain"));
        m.load(ui);
        QCOMPARE(m.store->activeId(), QStringLiteral("custom-ptr"));
        const QJsonObject file = read(m.path("custom-ptr"));
        const QJsonObject parts = file["parts"].toObject();
        for (const char* retired : {"dark-default", "midnight-blue", "light", "system"})
            for (auto it = parts.begin(); it != parts.end(); ++it) QVERIFY2(it.value().toString() != retired, qPrintable(it.key()));
        QCOMPARE(file["palette"].toObject()["window"].toString(), QStringLiteral("#0f0f0f"));
        QCOMPARE(file["settings"].toObject()["fontWeight"].toInt(), 500);
        QCOMPARE(file["settings"].toObject()["blur"].toBool(), true);
        QVERIFY(!file["settings"].toObject().contains("opacityScale"));
        QCOMPARE(file["settings"].toObject()["windowRadius"].toInt(), 9);
        // a file pointing at none is left as it is
        QFile f(m.path("custom-plain"));
        QVERIFY(f.open(QIODevice::ReadOnly));
        QCOMPARE(f.readAll(), plainBytes);
        sameLook(was, newLook(*m.store), QStringLiteral("custom-ptr"));
        if (QTest::currentTestFailed()) return;
        QVERIFY(!m.store->dirty());
    }

    void favouritesDeduped() {
        const QVariantMap ui{{"fontWeight", 400}, {"themeFavourites", QVariantList{"dark-default", "melo-x", "rose", "modern"}},
                             {"themeRecents", QVariantList{"light", "hifi", "system", "melo-x"}},
                             {"themePins", QVariantList{"oled-black", "charcoal"}}};
        const auto r = ThemeMigration::migrateToPresets(ui, {}, legacyBuiltIns(), bundled(), ThemeStore::keysOfParts());
        QCOMPARE(r.set.value("themeFavourites").toStringList(), (QStringList{"modern", "melo-x"}));
        QCOMPARE(r.set.value("themeRecents").toStringList(), (QStringList{"modern", "hifi", "melo-x"}));
        QCOMPARE(r.set.value("themePins").toStringList(), QStringList{"modern"});
        QCOMPARE(r.set.value("themeModel").toInt(), 12);
        // no id over look keys wore System, as an older melo did
        QVERIFY(!ThemeMigration::migrateToPresets({{"themeRecents", QVariantList{"rose"}}}, {}, legacyBuiltIns(), bundled(),
                                                  ThemeStore::keysOfParts()).set.contains("activeThemeId"));
        QCOMPARE(r.set.value("activeThemeId").toString(), QStringLiteral("modern"));
        QVERIFY(r.newThemes.isEmpty());
    }

    // the output, migrated again, changes nothing
    void idempotent_data() {
        QTest::addColumn<QString>("theme");
        QTest::newRow("light-glass") << "light-glass";
        QTest::newRow("midnight-stars") << "midnight-stars";
        QTest::newRow("custom-ptr") << "custom-ptr";
    }
    void idempotent() {
        QFETCH(QString, theme);
        const QJsonObject ptr{{"version", 11}, {"id", "custom-ptr"}, {"name", "Pointer"}, {"palette", QJsonObject{}},
                              {"parts", QJsonObject{{"palette", "rose"}, {"transparency", "dark-transparent"}}},
                              {"settings", QJsonObject{{"windowRadius", 9}}}};
        QList<QJsonObject> files{ptr};
        const Lookup lookup = oldLookup(files);
        QVariantMap ui = woreWhole(lookup(theme), lookup);
        ui["glassBlur"] = "always";
        ui["paletteOverrides"] = QVariantMap{{"window", "#123456"}};
        ui["themeFavourites"] = QVariantList{"light-glass", "modern", "custom-ptr"};
        QVariantMap op = ui["opacity"].toMap();
        op["card"] = 0.3;
        ui["opacity"] = op;
        const auto keys = ThemeStore::keysOfParts();
        const auto r1 = ThemeMigration::migrateToPresets(ui, files, legacyBuiltIns(), bundled(), keys);
        QVERIFY(!r1.set.isEmpty());
        QVariantMap ui2 = ui;
        for (auto it = r1.set.begin(); it != r1.set.end(); ++it) ui2[it.key()] = it.value();
        for (const QString& k : r1.unset) ui2.remove(k);
        for (const QJsonObject& t : r1.newThemes) {
            files.removeIf([&](const QJsonObject& f) { return f["id"] == t["id"]; });
            files << t;
        }
        QVERIFY(ThemeMigration::migrateToPresets(ui2, files, legacyBuiltIns(), bundled(), keys).set.isEmpty());
        ui2.remove("themeModel");
        const auto r2 = ThemeMigration::migrateToPresets(ui2, files, legacyBuiltIns(), bundled(), keys);
        QVariantMap again = r2.set;
        again.remove("themeModel");
        QVERIFY2(again.isEmpty(), qPrintable(again.keys().join(',')));
        QVERIFY2(r2.unset.isEmpty(), qPrintable(r2.unset.join(',')));
        QVERIFY(r2.newThemes.isEmpty());
    }

    // a file's opacityScale and glassBlur read as v12, the file left as it is
    void userFileOpacityScaleFolded() {
        QJsonObject pal = legacy("dark-solid")["palette"].toObject();
        pal["title"] = "#101820";
        const QJsonObject file{{"version", 11}, {"id", "custom-glass"}, {"name", "Glass"}, {"palette", pal},
                               {"settings", QJsonObject{{"opacityScale", 0.5}, {"glassBlur", "hover"}, {"menuBlur", "on"},
                                                        {"opacity", QJsonObject{{"window", 0.5}, {"chrome", 0.5}, {"card", 0.325},
                                                                                {"menu", 0.65}, {"panel", 1}}}}}};
        const QJsonObject folded = ThemeMigration::foldTransparency(file);
        const QJsonObject fs = folded["settings"].toObject();
        QVERIFY(!fs.contains("opacityScale"));
        QVERIFY(!fs.contains("glassBlur"));
        QCOMPARE(fs["blur"].toBool(), true);
        QCOMPARE(fs["opacity"].toObject()["player"].toDouble(), 0.5);
        QCOMPARE(fs["opacity"].toObject()["title"].toDouble(), 0.5);
        QCOMPARE(fs["opacity"].toObject()["card"].toDouble(), 0.325);
        QVERIFY(!fs["opacity"].toObject().contains("tooltip"));   // floating: its own, never the master
        // a visualizer at the master drew at opacityScale: kept there where the ground differs
        QJsonObject deeper = file;
        QJsonObject ds = deeper["settings"].toObject();
        ds["opacityScale"] = 0.65;
        ds["visualizerOpacityMode"] = "master";
        deeper["settings"] = ds;
        const QJsonObject dfs = ThemeMigration::foldTransparency(deeper)["settings"].toObject();
        QCOMPARE(dfs["visualizerOpacityMode"].toString(), QStringLiteral("custom"));
        QCOMPARE(dfs["visualizerOpacity"].toDouble(), 0.65);
        QCOMPARE(ThemeMigration::foldTransparency(file)["settings"].toObject().contains("visualizerOpacityMode"), false);

        const Lookup lookup = oldLookup({file});
        QVariantMap ui = woreWhole(file, lookup);
        const Look was = oldLook(file, ui, lookup);
        Melo m({file});
        const QByteArray bytes = bytesOf(m.path("custom-glass"));
        m.load(ui);
        QCOMPARE(m.store->activeId(), QStringLiteral("custom-glass"));
        QCOMPARE(m.ui("blurMode").toString(), QStringLiteral("hover"));
        sameLook(was, newLook(*m.store), QStringLiteral("custom-glass"));
        if (QTest::currentTestFailed()) return;
        QVERIFY(!m.store->dirty());
        QFile f(m.path("custom-glass"));
        QVERIFY(f.open(QIODevice::ReadOnly));
        QCOMPARE(f.readAll(), bytes);
    }

    // a v10 theme worn whole, its look keys carried in ui as
    // the file has them. Not Edited after migration, nor after Modern is picked.
    void frostWornWholeIsNotEdited() {
        const QString path = QStringLiteral(MELO_SOURCE_DIR "/tests/cpp/data/melo-frost-v10.json");
        if (!QFile::exists(path)) QSKIP("private fixture");
        QJsonObject file = read(path);
        QVERIFY(!file.isEmpty());
        const Lookup lookup = oldLookup({file});
        const QVariantMap ui = woreWhole(file, lookup);
        const Look was = oldLook(file, ui, lookup);
        Melo m({file});
        m.load(ui);
        QCOMPARE(m.store->activeId(), QStringLiteral("melo-frost"));
        sameLook(was, newLook(*m.store), QStringLiteral("melo-frost"));
        if (QTest::currentTestFailed()) return;
        QVERIFY(!m.store->dirty());
        QVERIFY(!m.store->colourCustom());
        QVERIFY(!m.store->transparencyCustom());
        m.store->setActive(QStringLiteral("modern"));
        QCOMPARE(m.store->activeId(), QStringLiteral("modern"));
        QVERIFY(!m.store->dirty());
        QVERIFY(!m.store->colourCustom());
        QVERIFY(!m.store->transparencyCustom());
        QCOMPARE(m.store->wornTransparency(), QStringLiteral("solid"));
    }

    // a user theme worn with the master slider moved and blur forced on
    void userThemeWearerKeepsMaster() {
        const QJsonObject file{{"version", 11}, {"id", "custom-frost"}, {"name", "Frost"},
                               {"palette", legacy("dark-default")["palette"].toObject()},
                               {"tints", legacy("dark-default")["tints"].toArray()},
                               {"settings", QJsonObject{{"opacityScale", 0.8}, {"glassBlur", "focus"},
                                                        {"opacity", QJsonObject{{"window", 0.8}, {"card", 0.52}}}}}};
        const Lookup lookup = oldLookup({file});
        QVariantMap ui = woreWhole(file, lookup);
        ui["opacityScale"] = 0.82;
        ui["opacity"] = QVariantMap{{"window", 0.6724}, {"card", 0.738}, {"chrome", 0.82}, {"menu", 0.9}, {"panel", 1}};
        ui["glassBlur"] = "always";
        const Look was = oldLook(file, ui, lookup);
        Melo m({file});
        m.load(ui);
        QCOMPARE(m.store->activeId(), QStringLiteral("custom-frost"));
        QCOMPARE(m.ui("blurMode").toString(), QStringLiteral("always"));
        sameLook(was, newLook(*m.store), QStringLiteral("custom-frost"));
        if (QTest::currentTestFailed()) return;
        QVERIFY(m.store->dirty());
    }

    // a master at opacityScale 1 over a window at 0 drew the visualizer whole:
    // so it does still, worn or not; a v12 file's master is the ground's
    void masterKeptAtTheOldLevel() {
        const QJsonObject pal = legacy("dark-solid")["palette"].toObject();
        QJsonObject op = ThemeFormat::opacityJson(0.65);
        op["window"] = 0.0;
        const QJsonObject worn{{"version", 10}, {"id", "custom-zero"}, {"name", "Zero"}, {"palette", pal},
                               {"settings", QJsonObject{{"opacityScale", 1}, {"opacity", op},
                                                        {"visualizerOpacityMode", "master"}, {"videoOpacityMode", "master"}}}};
        QJsonObject op2 = ThemeFormat::opacityJson(0.65);
        op2["window"] = 0.4;
        const QJsonObject other{{"version", 10}, {"id", "custom-unscaled"}, {"name", "Unscaled"}, {"palette", pal},
                                {"settings", QJsonObject{{"opacity", op2}, {"visualizerOpacityMode", "master"}}}};
        for (bool bare : {false, true}) {
            const Lookup lookup = oldLookup({worn, other});
            const QVariantMap ui = bare ? QVariantMap{{"activeThemeId", "custom-zero"}} : woreWhole(worn, lookup);
            const Look was = oldLook(worn, ui, lookup);
            QCOMPARE(was.visualizer, 1.0);
            Melo m({worn, other});
            m.load(ui);
            QCOMPARE(m.store->activeId(), QStringLiteral("custom-zero"));
            sameLook(was, newLook(*m.store), bare ? "custom-zero bare" : "custom-zero");
            if (QTest::currentTestFailed()) return;
            QVERIFY(!m.store->dirty());
            // not worn: drawn at 1 as before, against its window of 0.4
            const QVariantMap st = m.store->themeResolved("custom-unscaled").value("settings").toMap();
            QCOMPARE(modeOpacity(st.value("visualizerOpacityMode").toString(), st.value("visualizerOpacity", 1).toDouble(),
                                 st.value("opacity").toMap().value("window").toDouble()), 1.0);
        }
        QJsonObject v12 = other;
        v12["version"] = 12;
        QCOMPARE(ThemeMigration::foldTransparency(v12)["settings"].toObject()["visualizerOpacityMode"].toString(), QStringLiteral("master"));
    }

    // a v10 file saved with only a settings part edited says it is folded: a
    // master at its scale's level stays a master on the next load
    void aSavedOlderFileKeepsItsMaster() {
        const QJsonObject pal = legacy("dark-solid")["palette"].toObject();
        QJsonObject op = ThemeFormat::opacityJson(0.65);
        op["window"] = 0.5;
        const QJsonObject file{{"version", 10}, {"id", "custom-ten"}, {"name", "Ten"}, {"palette", pal},
                               {"settings", QJsonObject{{"opacityScale", 0.5}, {"opacity", op}, {"tabGap", 2},
                                                        {"visualizerOpacityMode", "master"}}}};
        QJsonObject saved;
        {
            Melo m({file});
            m.load({{"activeThemeId", "custom-ten"}});
            QCOMPARE(m.store->activeId(), QStringLiteral("custom-ten"));
            QCOMPARE(m.store->themeResolved("custom-ten").value("settings").toMap().value("visualizerOpacityMode").toString(),
                     QStringLiteral("master"));
            m.store->setThemeSetting(QStringLiteral("tabGap"), 4);
            QVERIFY(m.store->saveActive());
            saved = read(m.path("custom-ten"));
        }
        QCOMPARE(saved["version"].toInt(), ThemeFormat::kThemeVersion);
        QCOMPARE(saved["settings"].toObject()["tabGap"].toInt(), 4);
        Melo again({saved});
        again.load({{"activeThemeId", "custom-ten"}});
        const QVariantMap st = again.store->themeResolved("custom-ten").value("settings").toMap();
        QCOMPARE(st.value("visualizerOpacityMode").toString(), QStringLiteral("master"));
    }

    // a file newer than this build draws, and a save keeps what the build
    // does not know and the file's version; import takes it
    void aNewerThemeKeepsWhatItDoesNotKnow() {
        const int newer = ThemeFormat::kThemeVersion + 1;
        QJsonObject pal = legacy("dark-solid")["palette"].toObject();
        pal["futureRole"] = "#123456";
        const QJsonObject future{{"anything", QJsonArray{1, 2}}};
        const QJsonObject file{{"version", newer}, {"id", "custom-next"}, {"name", "Next"}, {"palette", pal},
                               {"future", future},
                               {"settings", QJsonObject{{"tabGap", 2}, {"futureSetting", 3}}}};
        Melo m({file});
        m.load({{"activeThemeId", "custom-next"}});
        QCOMPARE(m.store->activeId(), QStringLiteral("custom-next"));
        m.store->setThemeSetting(QStringLiteral("tabGap"), 4);
        m.store->setPaletteColor(QStringLiteral("text"), QStringLiteral("#ff0000"));
        QVERIFY(m.store->saveActive());
        const QJsonObject saved = read(m.path("custom-next"));
        QCOMPARE(saved["version"].toInt(), newer);
        QCOMPARE(saved["future"].toObject(), future);
        QCOMPARE(saved["settings"].toObject()["futureSetting"].toInt(), 3);
        QCOMPARE(saved["settings"].toObject()["tabGap"].toInt(), 4);
        QCOMPARE(saved["palette"].toObject()["futureRole"].toString(), QStringLiteral("#123456"));
        QCOMPARE(saved["palette"].toObject()["text"].toString(), QStringLiteral("#ff0000"));

        const QString loose = m.dir.path() + QStringLiteral("/next.json");
        QFile f(loose);
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write(QJsonDocument(file).toJson());
        f.close();
        const QString id = m.store->importTheme(loose);
        QVERIFY2(!id.isEmpty(), qPrintable(m.store->lastError()));
        const QJsonObject imported = read(m.path(id));
        QCOMPARE(imported["version"].toInt(), newer);
        QCOMPARE(imported["future"].toObject(), future);
    }

    // a v12 file already drew a master at its ground: a newer version does not fold it again
    void aVersion12FileIsNotMigratedAgain() {
        const QJsonObject v12{{"version", 12}, {"id", "custom-twelve"}, {"name", "Twelve"},
                              {"palette", QJsonObject{{"accent", "#3daee9"}}},
                              {"settings", QJsonObject{{"visualizerOpacityMode", "master"}, {"videoOpacityMode", "master"},
                                                       {"opacity", QJsonObject{{"window", 0.4}}}}}};
        QCOMPARE(ThemeMigration::foldTransparency(v12), v12);
    }

    // migrating presets holds a worn master at its old level only for a file older than v12
    void aVersion12FileWornKeepsItsMaster() {
        for (int version : {11, 12, 13}) {
            const QJsonObject file{{"version", version}, {"id", "custom-twelve"}, {"name", "Twelve"},
                                   {"palette", legacy("dark-solid")["palette"].toObject()},
                                   {"settings", QJsonObject{{"visualizerOpacityMode", "master"}, {"opacity", QJsonObject{{"window", 0.4}}}}}};
            const QVariantMap ui{{"activeThemeId", "custom-twelve"}, {"visualizerOpacityMode", "master"}};
            const auto r = ThemeMigration::migrateToPresets(ui, {file}, legacyBuiltIns(), bundled(), ThemeStore::keysOfParts());
            QCOMPARE(r.set.value("visualizerOpacityMode", "master").toString(),
                     version < 12 ? QStringLiteral("custom") : QStringLiteral("master"));
            QVERIFY(r.newThemes.isEmpty());
        }
    }

    // a file that cannot be written leaves the settings for the next start
    void unwritableThemesWait() {
        const Lookup lookup = oldLookup();
        const QVariantMap ui = woreWhole(legacy("midnight-stars"), lookup);
        Melo m;
        setWritable(m.dir.path() + "/themes", false);
        m.load(ui);
        setWritable(m.dir.path() + "/themes", true);
        QVERIFY(!QFile::exists(m.path(kStarsId)));
        QVERIFY(!m.settings.uiHas("themeModel"));
        QCOMPARE(m.ui("activeThemeId").toString(), QStringLiteral("midnight-stars"));
        QCOMPARE(m.ui("opacityScale").toDouble(), 0.5);
    }

    // a theme picked while the migration waits leaves the old look for the next start
    void pickWhileWaitingMigratesLater() {
        const Lookup lookup = oldLookup();
        const QVariantMap ui = woreWhole(legacy("midnight-stars"), lookup);
        QVariantMap saved;
        {
            Melo m;
            setWritable(m.dir.path() + "/themes", false);
            m.load(ui);
            setWritable(m.dir.path() + "/themes", true);
            QVERIFY(!m.settings.uiHas("themeModel"));
            m.store->setActive(QStringLiteral("gel"));
            QCOMPARE(m.store->activeId(), QStringLiteral("gel"));
            saved = m.settings.uiAll();
        }
        Melo next;
        next.load(saved);
        QCOMPARE(next.ui("themeModel").toInt(), ThemeMigration::kThemeModel);
        QCOMPARE(next.store->activeId(), kStarsId);
        QVERIFY(!next.settings.uiHas("migrationThemeId"));
        sameLook(oldLook(legacy("midnight-stars"), ui, lookup), newLook(*next.store), QStringLiteral("stars later"));
    }

    // a theme of the user's under the migrated id is left as it is
    void starsIdTaken() {
        const QJsonObject mine{{"version", 12}, {"id", kStarsId}, {"name", "Mine"},
                               {"palette", QJsonObject{{"window", "#102030"}}}, {"settings", QJsonObject{}}};
        const Lookup lookup = oldLookup({mine});
        QVariantMap ui = woreWhole(legacy("midnight-stars"), lookup);
        ui["themeFavourites"] = QVariantList{"midnight-stars", kStarsId};
        Melo m({mine});
        const QByteArray bytes = bytesOf(m.path(kStarsId));
        m.load(ui);
        const QString id = kStarsId + "-2";
        QCOMPARE(m.store->activeId(), id);
        QCOMPARE(m.store->activeName(), QStringLiteral("Midnight Stars"));
        QCOMPARE(m.ui("themeFavourites").toStringList(), (QStringList{id, kStarsId}));
        QFile f(m.path(kStarsId));
        QVERIFY(f.open(QIODevice::ReadOnly));
        QCOMPARE(f.readAll(), bytes);
        sameLook(oldLook(legacy("midnight-stars"), ui, lookup), newLook(*m.store), QStringLiteral("stars -2"));
    }

    // the unfocused overlay stays where it was
    // a retired look worn whole with one edit lands on the new Modern with that edit alone
    void retiredLookKeepsOnlyItsEdit() {
        const Lookup lookup = oldLookup();
        QVariantMap ui = woreWhole(legacy("dark-solid"), lookup);
        ui["font"] = "Liberation Sans";
        Melo m;
        m.load(ui);
        ThemeStore& s = *m.store;
        QCOMPARE(s.activeId(), QStringLiteral("modern"));
        QStringList kept;
        for (const QString& k : lookKeys())
            if (m.settings.uiHas(k) && !ThemePresets::transparencyKeys().contains(k)) kept << k;
        QCOMPARE(kept, QStringList{QStringLiteral("font")});
        QCOMPARE(s.settings().value("font").toString(), QStringLiteral("Liberation Sans"));
        // the picks the edit leaves alone
        QCOMPARE(s.settings().value("buttonHeight").toInt(), 32);
        QCOMPARE(s.settings().value("menuRowHeight").toInt(), 32);
        QVERIFY(s.dirty());
    }

    // a config that edited Modern before its design picks: every edit still draws over the new Modern
    void customisedModernKeepsItsEdits() {
        QVariantMap ui{{"activeThemeId", "modern"}, {"themeModel", 12},
                       {"paletteOverrides", QVariantMap{{"accent", "#ff1188"}, {"card", "#405060"}, {"buttonHover", "#445566"}}},
                       {"font", "Liberation Sans"}, {"buttonHeight", 26}, {"windowRadius", 2}};
        Melo m;
        m.load(ui);
        ThemeStore& s = *m.store;
        QCOMPARE(s.activeId(), QStringLiteral("modern"));
        const QVariantMap pal = s.palette();
        const auto hex = [&](const char* k) { return QColor(ThemeFormat::firstColour(QJsonValue::fromVariant(pal.value(k)))).name(QColor::HexArgb); };
        QCOMPARE(hex("accent"), QStringLiteral("#ffff1188"));
        QCOMPARE(hex("card"), QStringLiteral("#ff405060"));
        QCOMPARE(hex("buttonHover"), QStringLiteral("#ff445566"));
        QCOMPARE(s.settings().value("font").toString(), QStringLiteral("Liberation Sans"));
        QCOMPARE(s.settings().value("buttonHeight").toInt(), 26);
        QCOMPARE(s.settings().value("windowRadius").toInt(), 2);
        // the picks the edits leave alone
        QCOMPARE(s.settings().value("menuRowHeight").toInt(), 32);
        QVERIFY(s.dirty());
    }

    void fadeKept() {
        const Lookup lookup = oldLookup();
        QVariantMap ui = woreWhole(legacy("dark-default"), lookup);
        ui["fadeMode"] = "focus";
        ui["miniFadeMode"] = "focus";
        ui["hoverOpacity"] = 0.35;
        Melo m;
        m.load(ui);
        QCOMPARE(m.ui("fadeMode").toString(), QStringLiteral("focus"));
        QCOMPARE(m.ui("miniFadeMode").toString(), QStringLiteral("focus"));
        QCOMPARE(m.ui("hoverOpacity").toDouble(), 0.35);
        QCOMPARE(m.ui("miniHoverOpacity").toDouble(), 0.3);
        QCOMPARE(m.ui("glassHoverDelay").toInt(), 0);
        QCOMPARE(m.ui("hoverFadeMs").toInt(), 180);
        QCOMPARE(m.store->settings().value("fadeMode").toString(), QStringLiteral("focus"));
        QVERIFY(!m.store->dirty());
    }

    // An older ui.opacity replaced the theme's whole map: a role it lacked drew
    // at the master, floating ones at 1. Migrated, it draws so still.
    void partialUiOpacityFilled_data() {
        QTest::addColumn<QString>("theme");
        QTest::addColumn<QVariantMap>("edits");
        QTest::addColumn<QVariantMap>("want");
        QTest::newRow("dark glass") << "dark-default"
            << QVariantMap{{"opacityScale", 0.5}, {"opacity", QVariantMap{{"window", 0.5}, {"chrome", 0.5}, {"card", 0.3}}}}
            << QVariantMap{{"window", 0.5}, {"chrome", 0.5}, {"card", 0.3}, {"player", 0.5},
                           {"menu", 1.0}, {"toast", 1.0}, {"tooltip", 1.0}, {"panel", 1.0}, {"dialog", 1.0}};
        QTest::newRow("user theme") << "custom-partial"
            << QVariantMap{{"opacityScale", 0.8}, {"opacity", QVariantMap{{"window", 0.7}, {"card", 0.6}}}}
            << QVariantMap{{"window", 0.7}, {"card", 0.6}, {"chrome", 0.8}, {"player", 0.8}, {"menu", 1.0}, {"toast", 1.0}};
    }
    void partialUiOpacityFilled() {
        QFETCH(QString, theme);
        QFETCH(QVariantMap, edits);
        QFETCH(QVariantMap, want);
        const QJsonObject file{{"version", 11}, {"id", "custom-partial"}, {"name", "Partial"},
                               {"palette", legacy("dark-default")["palette"].toObject()},
                               {"tints", legacy("dark-default")["tints"].toArray()},
                               {"settings", QJsonObject{{"opacityScale", 0.8}, {"glassBlur", "focus"},
                                                        {"opacity", QJsonObject{{"window", 0.8}, {"chrome", 0.8}, {"card", 0.6},
                                                                                {"player", 0.6}, {"menu", 0.65}, {"toast", 0.92},
                                                                                {"panel", 1}, {"dialog", 1}, {"tooltip", 1}}}}}};
        const Lookup lookup = oldLookup({file});
        QVariantMap ui = woreWhole(lookup(theme), lookup);
        for (auto it = edits.begin(); it != edits.end(); ++it) ui[it.key()] = it.value();
        Melo m({file});
        m.load(ui);
        const QVariantMap drawn = m.store->settings().value("opacity").toMap();
        for (auto it = want.begin(); it != want.end(); ++it)
            QVERIFY2(std::abs(drawn.value(it.key()).toDouble() - it.value().toDouble()) < 1e-9,
                     qPrintable(QStringLiteral("%1: %2 drew %3").arg(it.key()).arg(it.value().toDouble()).arg(drawn.value(it.key()).toDouble())));
        // filled once: the map in ui names every role the worn map does
        const QVariantMap mine = m.ui("opacity").toMap();
        // (the surfaces format 12 listed that followed none: the rest are filled as the store draws them)
        for (const QString& r : drawn.keys())
            if (ThemeFormat::isLegacySurfaceRole(r) && ThemeFormat::legacyParent(r).isEmpty()) QVERIFY2(mine.contains(r), qPrintable(r));
    }

    // A user theme under its ui: opacityScale 0.82 over a partial map
    // that lacks buttonActive, which iconFaceActive follows. Every role draws
    // at the opacity it drew, children of a filled surface included.
    void everyRoleKeepsItsOpacity_data() {
        QTest::addColumn<bool>("uiScale");
        QTest::newRow("ui opacityScale over a partial ui map") << true;
        QTest::newRow("the file's own opacityScale") << false;
    }
    void everyRoleKeepsItsOpacity() {
        QFETCH(bool, uiScale);
        const QString path = QStringLiteral(MELO_SOURCE_DIR "/tests/cpp/data/curated-bubblegum-v10.json");
        if (!QFile::exists(path)) QSKIP("private fixture");
        QJsonObject file = read(path);
        QVERIFY(!file.isEmpty());
        if (!uiScale) {
            QJsonObject s = file["settings"].toObject();
            QJsonObject op = s["opacity"].toObject();
            for (const char* r : {"buttonActive", "cardSelected", "selected", "closeFace", "sliderTrack", "button"}) op.remove(r);
            s["opacity"] = op;
            s["opacityScale"] = 0.82;
            file["settings"] = s;
        }
        const Lookup lookup = oldLookup({file});
        QVariantMap ui = woreWhole(file, lookup);
        if (uiScale) {
            ui["opacityScale"] = 0.82;
            ui["glassBlur"] = "always";
            ui["opacity"] = QVariantMap{{"button", 0.82}, {"card", 0.738}, {"chrome", 0.82}, {"dialog", 1}, {"hover", 0.82},
                                        {"input", 0.82}, {"menu", 0.9}, {"page", 0.82}, {"panel", 1}, {"player", 0.82},
                                        {"scrollbar", 0.82}, {"selected", 0.82}, {"toast", 0.95}, {"tooltip", 1}, {"window", 0.6724}};
        } else {
            ui.remove("opacity");
            ui.remove("opacityScale");
        }
        // the old side: the map and master as merged then, the palette as drawn
        QJsonObject s = defaultSettingsJson();
        const QJsonObject ts = ThemeFormat::resolvedSettings(file, oldParts(), lookup);
        for (auto it = ts.begin(); it != ts.end(); ++it) s[it.key()] = it.value();
        for (const QString& k : lookKeys()) if (ui.contains(k)) s[k] = QJsonValue::fromVariant(ui[k]);
        const double scale = s["opacityScale"].toDouble(1);
        QVERIFY(std::abs(scale - 0.82) < 1e-9);
        const QJsonObject oldMap = s["opacity"].toObject();
        const QVariantMap oldPal = oldLook(file, ui, lookup).palette;

        Melo m({file});
        m.load(ui);
        QCOMPARE(m.store->activeId(), QStringLiteral("curated-bubblegum"));
        const QJsonObject newMap = QJsonObject::fromVariantMap(m.store->settings().value("opacity").toMap());
        const QVariantMap newPal = m.store->palette();
        QStringList roles = ThemeFormat::legacyRoles() + oldPal.keys() + newPal.keys();
        roles.removeDuplicates();
        QVERIFY(roles.contains("iconFaceActive"));
        for (const QString& r : roles) {
            const double was = drawnOpacity(oldMap, oldPal, scale, r), is = drawnOpacity(newMap, newPal, 1.0, r);
            QVERIFY2(std::abs(was - is) < 1e-6, qPrintable(QStringLiteral("%1: %2 became %3").arg(r).arg(was).arg(is)));
        }
    }
};

QTEST_MAIN(TestThemeMigration)
#include "tst_thememigration.moc"
