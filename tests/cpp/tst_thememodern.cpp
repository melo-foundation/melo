#include <functional>
#include <QtTest>
#include "NextModern.h"
#include <cmath>
#include <QColor>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QGuiApplication>
#include <QImage>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QPalette>
#include <QTemporaryDir>
#include "LegacyThemes.h"
#include "SettingsStore.h"
#include "SidecarService.h"
#include "ThemeFormat.h"
#include "ThemePresets.h"
#include "ThemeStore.h"

// Modern worn with each old built-in's colours, transparency and mode draws
// that built-in exactly: every palette key to the 8-bit #aarrggbb, every
// opacity, the font weight and the text effect. A real ThemeStore over a temp
// MELO_CONFIG_DIR, under a fixed desktop palette.
class TestThemeModern : public QObject {
    Q_OBJECT

    QTemporaryDir dir_;
    SidecarService* sidecar_ = nullptr;
    SettingsStore* settings_ = nullptr;
    ThemeStore* store_ = nullptr;

    static QJsonObject legacy(const QString& id) {
        for (const QJsonObject& t : legacyBuiltIns())
            if (t["id"].toString() == id) return t;
        return {};
    }
    // every role at the opacity each store draws it: a map names what the other leaves to the chain
    static QString opacityDiffers(const QVariantMap& wantPal, const QVariantMap& wantSet, const QVariantMap& gotPal, const QVariantMap& gotSet) {
        const QJsonObject wp = QJsonObject::fromVariantMap(wantPal), gp = QJsonObject::fromVariantMap(gotPal);
        const QJsonObject wo = QJsonObject::fromVariantMap(wantSet.value("opacity").toMap()), go = QJsonObject::fromVariantMap(gotSet.value("opacity").toMap());
        for (const QString& r : ThemeFormat::legacyRoles()) {
            const double w = ThemeFormat::roleOpacity(wp, wo, r, false), g = ThemeFormat::roleOpacity(gp, go, r, false);
            if (std::abs(w - g) > 1e-9) return QStringLiteral("opacity of %1: %2, now %3").arg(r).arg(w).arg(g);
        }
        return {};
    }
    static QVariantMap drawn(const QJsonObject& theme) {
        const QJsonObject raw = ThemeFormat::flattenScopes(theme["palette"].toObject(), theme["scopes"].toObject());
        return ThemeStore::drawnPalette(raw, theme["tints"].toArray());
    }
    // an entry's colour as Qt reads it: a string, or an object's `colour`
    static QString hexOf(const QVariant& v) {
        const QString s = v.typeId() == QMetaType::QVariantMap ? v.toMap().value("colour").toString() : v.toString();
        const QColor c(s);
        return c.isValid() ? c.name(QColor::HexArgb) : QStringLiteral("<%1>").arg(s);
    }
    static QJsonObject bundled(const QString& id) {
        QFile f(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes/%1/theme.json").arg(id));
        return f.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(f.readAll()).object() : QJsonObject{};
    }
    // a drawn value with its tint refs dropped: what reaches the screen
    static QVariant bare(const QVariant& v) {
        if (v.typeId() == QMetaType::QVariantMap) {
            QVariantMap m = v.toMap();
            m.remove(QStringLiteral("tint"));
            m.remove(QStringLiteral("tints"));
            for (auto it = m.begin(); it != m.end(); ++it) it.value() = bare(it.value());
            // a plain colour that followed a tint draws as that colour
            if (m.size() == 1 && m.contains(QStringLiteral("colour"))) return m.value(QStringLiteral("colour"));
            return m;
        }
        if (v.typeId() == QMetaType::QVariantList) {
            QVariantList l = v.toList();
            for (QVariant& x : l) x = bare(x);
            return l;
        }
        if (v.typeId() == QMetaType::QString) {
            const QColor c(v.toString());
            if (v.toString().startsWith(u'#') && c.isValid()) return c.name(QColor::HexArgb);
        }
        return v;
    }
    // a Gel look's frame bands 1-3 as drawn, worn through a real store
    QStringList gelBands(const QString& id, const QString& mode) {
        store_->setActive(QStringLiteral("gel"));
        store_->setColourMode(mode);
        store_->pickColour(mode, id);
        return shownBands();
    }
    // the worn frame's three middle bands; a band naming a role draws the palette's
    QStringList shownBands() const {
        const QVariantList bs = store_->drawnSetting(QStringLiteral("windowFrame")).toMap().value("bands").toList();
        QStringList out;
        for (int i = 1; i <= 3; ++i) {
            const QVariantMap b = bs.value(i).toMap();
            out << hexOf(b.contains("role") ? store_->palette().value(b.value("role").toString()) : b.value("colour"));
        }
        return out;
    }
    // an entry with its pictures as drawn: a picture above the bottom layer draws no colour,
    // and one following a colour it has not moved from draws as it is
    static QVariant unmoved(const QVariant& v) {
        if (v.typeId() != QMetaType::QVariantMap) return v;
        QVariantMap m = v.toMap();
        QVariantList ls = m.value(QStringLiteral("layers")).toList();
        for (qsizetype i = 1; i < ls.size(); ++i) {
            QVariantMap l = ls[i].toMap();
            if (l.value(QStringLiteral("source")).toString() != QLatin1String("image")) continue;
            if (ThemeFormat::pictureMove(QJsonObject::fromVariantMap(l)).none()) {
                QVariantMap p = l.value(QStringLiteral("params")).toMap();
                p.remove(QStringLiteral("from"));
                p.remove(QStringLiteral("range"));
                l[QStringLiteral("params")] = p;
            }
            l.remove(QStringLiteral("colour"));
            ls[i] = l;
        }
        if (!ls.isEmpty()) m[QStringLiteral("layers")] = ls;
        return m;
    }
    // every string with a theme's folder written as "@": two copies of one picture compare equal
    static QVariant rooted(const QVariant& v, const QString& dir) {
        if (v.typeId() == QMetaType::QVariantMap) {
            QVariantMap m = v.toMap();
            for (auto it = m.begin(); it != m.end(); ++it) it.value() = rooted(it.value(), dir);
            return m;
        }
        if (v.typeId() == QMetaType::QVariantList) {
            QVariantList l = v.toList();
            for (QVariant& x : l) x = rooted(x, dir);
            return l;
        }
        if (v.typeId() == QMetaType::QString) return QString(v.toString()).replace(dir, QStringLiteral("@"));
        return v;
    }
    static QString json(const QVariant& v) {
        return QString::fromUtf8(QJsonDocument::fromVariant(QVariantMap{{"v", v}}).toJson(QJsonDocument::Compact));
    }
    static bool haveGelSource() {
        return QFile::exists(QStringLiteral(MELO_SOURCE_DIR "/tests/cpp/data/gel/custom-translucent-aqua.json"))
            && QFile::exists(QStringLiteral(MELO_SOURCE_DIR "/tests/cpp/data/gel/layout-1789920221837.json"));
    }
    static void copyInto(const QString& from, const QString& toDir) {
        QDir().mkpath(toDir);
        QFile::copy(from, toDir + u'/' + QFileInfo(from).fileName());
    }

    void legacyLook(const QJsonObject& modern, const QSet<QString>& taken) {
        QFETCH(QString, colours);
        QFETCH(QString, transparency);
        QFETCH(QString, mode);
        QJsonObject old = legacy(QString::fromLatin1(QTest::currentDataTag()));
        QVERIFY(!old.isEmpty());
        // only System follows the desktop: a legacy look's desktop accent is reproduced at its fallback
        QJsonArray oldTints = old["tints"].toArray();
        for (qsizetype i = 0; i < oldTints.size(); ++i) {
            QJsonObject t = oldTints[i].toObject();
            const QString c = t["colour"].toString();
            if (c.startsWith(QLatin1String("systemaccent:"))) { t["colour"] = c.mid(13); oldTints[i] = t; }
        }
        if (!oldTints.isEmpty()) old["tints"] = oldTints;
        QVERIFY(!ThemePresets::findPreset(ThemePresets::colourPresets(modern), colours).isEmpty());
        QVERIFY(!ThemePresets::findPreset(ThemePresets::transparencyPresets(modern), transparency).isEmpty());
        const QJsonObject worn = ThemePresets::wear(modern, colours, transparency, mode);

        const QVariantMap want = drawn(old), got = drawn(worn);
        // a light look's knob gained its ring
        if (mode == QLatin1String("light")) QVERIFY(!want.contains("sliderKnob") && got.contains("sliderKnob"));
        // every role as each draws it: the legacy look by the chain of its day
        const QJsonObject wj = QJsonObject::fromVariantMap(want), gj = QJsonObject::fromVariantMap(got);
        QStringList moved;
        for (const QString& k : ThemeFormat::legacyRoles()) {
            if (taken.contains(k)) continue;
            // the ring reaches the volume knob and the scroll thumb, which follow the slider knob
            if (mode == QLatin1String("light") && (k == QLatin1String("sliderKnob") || k == QLatin1String("volumeKnob")
                                                 || k == QLatin1String("scrollbarThumb"))) continue;
            // a light look's words over art are the dark looks' light ink: modernLightWordsOverArtAreLight
            if (mode == QLatin1String("light") && k == QLatin1String("textOverArt")) continue;
            const QVariant w = ThemeFormat::drawnEntry(wj, k, true).toVariant(), g = ThemeFormat::drawnEntry(gj, k).toVariant();
            if (hexOf(w) != hexOf(g)) moved << QStringLiteral("%1: %2, worn %3").arg(k, hexOf(w), hexOf(g));
        }
        QVERIFY2(moved.isEmpty(), qPrintable(moved.join(QStringLiteral("; "))));
        if (taken.isEmpty()) QCOMPARE(got["text"].toMap().value("effect"), want["text"].toMap().value("effect"));
        else QVERIFY(!got["text"].toMap().contains("effect"));

        const QJsonObject os = old["settings"].toObject(), ws = worn["settings"].toObject();
        const double level = os["opacity"].toObject()["window"].toDouble();
        const double amount = transparency == QLatin1String("frosted") ? (1 - level) / (1 - 0.35)
                            : transparency == QLatin1String("clear")   ? (1 - level) / (1 - 0.75)
                                                                       : 1.0;
        QJsonObject wantOp = os["opacity"].toObject();
        // Solid draws every surface the old looks left at 0.65 whole: modernSolidIsWhole
        if (transparency == QLatin1String("solid"))
            for (auto it = wantOp.begin(); it != wantOp.end(); ++it)
                if (std::abs(it.value().toDouble() - 0.65) < 1e-9) it.value() = 1.0;
        const QJsonObject gotOp = ThemePresets::drawnTransparency(ws, amount, true).opacity;
        // every role at the opacity each draws it: the legacy look by the chain of its day
        const QJsonObject wantRaw = ThemeFormat::flattenScopes(old["palette"].toObject(), old["scopes"].toObject());
        const QJsonObject gotRaw = ThemeFormat::flattenScopes(worn["palette"].toObject(), worn["scopes"].toObject());
        for (const QString& k : wantOp.keys())
            QVERIFY2(gotOp.contains(k) && std::abs(gotOp[k].toDouble() - wantOp[k].toDouble()) < 1e-6,
                     qPrintable(QStringLiteral("opacity %1: %2, worn %3").arg(k).arg(wantOp[k].toDouble()).arg(gotOp[k].toDouble())));
        for (const QString& r : ThemeFormat::legacyRoles()) {
            if (taken.contains(r)) continue;
            const double w = ThemeFormat::legacyRoleOpacity(wantRaw, wantOp, r), g = ThemeFormat::roleOpacity(gotRaw, gotOp, r, false);
            QVERIFY2(std::abs(w - g) < 1e-6, qPrintable(QStringLiteral("opacity of %1: %2, worn %3").arg(r).arg(w).arg(g)));
        }
        QCOMPARE(ws["fontWeight"].toInt(), os["fontWeight"].toInt());
    }

private slots:
    void initTestCase() {
        QVERIFY(dir_.isValid());
        qputenv("MELO_CONFIG_DIR", dir_.path().toLocal8Bit());
        // Optional source theme fixture and its bar layout, when present in the tree
        if (haveGelSource()) {
            copyInto(QStringLiteral(MELO_SOURCE_DIR "/tests/cpp/data/gel/custom-translucent-aqua.json"), dir_.path() + "/themes");
            copyInto(QStringLiteral(MELO_SOURCE_DIR "/tests/cpp/data/gel/layout-1789920221837.json"), dir_.path() + "/presets/layout");
        }
        // Hi-Fi as it was before its presets, a user theme with its pictures beside it
        QDir().mkpath(dir_.path() + "/themes");
        QFile::copy(QStringLiteral(MELO_SOURCE_DIR "/tests/cpp/data/hifi-today/theme.json"), dir_.path() + "/themes/hifi-today.json");
        const QDir pics(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes/hifi/pictures"));
        for (const QString& f : pics.entryList(QDir::Files)) copyInto(pics.filePath(f), dir_.path() + "/themes/hifi-today/pictures");
        QPalette p;
        p.setColor(QPalette::Window, QColor("#202326"));
        p.setColor(QPalette::WindowText, QColor("#fcfcfc"));
        p.setColor(QPalette::Base, QColor("#141618"));
        p.setColor(QPalette::Highlight, QColor("#3daee9"));
        p.setColor(QPalette::Mid, QColor("#3b4045"));
        p.setColor(QPalette::Midlight, QColor("#2e3236"));
        QGuiApplication::setPalette(p);
        sidecar_ = new SidecarService(this);
        settings_ = new SettingsStore(sidecar_, this);
        store_ = new ThemeStore(settings_, this);
        store_->addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
    }

    void everyLegacyLookIsReproduced_data() {
        QTest::addColumn<QString>("colours");
        QTest::addColumn<QString>("transparency");
        QTest::addColumn<QString>("mode");
        QTest::newRow("system") << "system" << "solid" << "dark";
        QTest::newRow("dark-default") << "dark" << "frosted" << "dark";
        QTest::newRow("midnight-blue") << "midnight" << "frosted" << "dark";
        QTest::newRow("rose") << "rose" << "frosted" << "dark";
        QTest::newRow("dark-solid") << "dark" << "solid" << "dark";
        QTest::newRow("oled-black") << "oled-black" << "solid" << "dark";
        QTest::newRow("charcoal") << "charcoal" << "solid" << "dark";
        QTest::newRow("forest") << "forest" << "solid" << "dark";
        QTest::newRow("dark-transparent") << "dark" << "clear" << "dark";
        QTest::newRow("midnight-transparent") << "midnight" << "clear" << "dark";
        QTest::newRow("light") << "light" << "solid" << "light";
        QTest::newRow("light-blue") << "light-blue" << "solid" << "light";
        QTest::newRow("light-glass") << "light" << "frosted" << "light";
        QTest::newRow("light-blue-glass") << "light-blue" << "frosted" << "light";
        QTest::newRow("light-transparent") << "light" << "clear" << "light";
    }
    // Modern Classic, today's Modern kept as a theme file: every legacy look exactly
    void classicReproducesEveryLegacyLook_data() { everyLegacyLookIsReproduced_data(); }
    void classicReproducesEveryLegacyLook() {
        QFile f(QStringLiteral(MELO_SOURCE_DIR "/extras/themes/modern-classic/theme.json"));
        QVERIFY(f.open(QIODevice::ReadOnly));
        legacyLook(QJsonDocument::fromJson(f.readAll()).object(), {});
    }
    // the next Modern: every preset keeps its colours on every role its picks leave alone
    void everyLegacyLookIsReproduced() {
        QVariantMap listed;
        for (const QVariant& v : store_->themes())
            if (v.toMap().value("id").toString() == QLatin1String("modern")) listed = v.toMap();
        QCOMPARE(listed.value("name").toString(), QStringLiteral("Modern"));
        QVERIFY(listed.value("builtIn").toBool());
        QFile f(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes/modern/theme.json"));
        QVERIFY(f.open(QIODevice::ReadOnly));
        legacyLook(QJsonDocument::fromJson(f.readAll()).object(), kNextModernTaken);
    }
    // the picks as drawn: a hover is the rest face with its ink over it; Settings and the player bar
    // draw today's Modern (Modern Classic) in every look
    void modernStatesAndTodaysSettingsAndBar() {
        const QJsonObject modern = bundled(QStringLiteral("modern"));
        QFile f(QStringLiteral(MELO_SOURCE_DIR "/extras/themes/modern-classic/theme.json"));
        QVERIFY(f.open(QIODevice::ReadOnly));
        const QJsonObject classic = QJsonDocument::fromJson(f.readAll()).object();
        for (const QJsonValue& v : ThemePresets::colourPresets(modern)) {
            const QString id = v.toObject()["id"].toString();
            const QString mode = v.toObject()["mode"].toString() == QLatin1String("light") ? "light" : "dark";
            const QVariantMap pal = drawn(ThemePresets::wear(modern, id, QStringLiteral("solid"), mode));
            const QJsonObject was = QJsonObject::fromVariantMap(drawn(ThemePresets::wear(classic, id, QStringLiteral("solid"), mode)));
            const QVariantList hover = pal.value("buttonHover").toMap().value("layers").toList();
            QVERIFY2(hover.size() == 2, qPrintable(id));
            QCOMPARE(hover[1].toMap().value("@kind").toString(), QStringLiteral("textOnButton"));
            for (const char* scope : {"settings", "player"})
                for (const char* r : {"buttonHover", "cardHover", "checkBoxHover", "checkBox", "toggleKnobOn", "sliderKnob"}) {
                    const QString k = QLatin1String(r) + QLatin1Char('@') + QLatin1String(scope);
                    QVERIFY2(pal.contains(k), qPrintable(id + QLatin1Char(' ') + k));
                    const QVariant today = ThemeFormat::drawnEntry(was, QLatin1String(r)).toVariant();
                    QVERIFY2(hexOf(pal.value(k)) == hexOf(today) || pal.value(k).toMap().contains("layers"),
                             qPrintable(id + QLatin1Char(' ') + k + QLatin1Char(' ') + hexOf(pal.value(k)) + QStringLiteral(" was ") + hexOf(today)));
                }
            QVERIFY2(!pal.contains("settingsRow"), qPrintable(id));
        }
        const QJsonObject s = modern["settings"].toObject();
        QCOMPARE(s["transportButtons"].toString(), QStringLiteral("bare"));
        QCOMPARE(s["scrubberKnobSize"].toInt(), 0);
        QVERIFY(!modern["scopes"].toObject().contains("player") || !modern["scopes"].toObject()["player"].toObject().contains("button"));
    }

    // every look's slider knob is Fluent's thumb: the accent in a 4 px ring of the look's ground
    void modernKnobsAreTheRingedAccent() {
        const QJsonObject modern = bundled(QStringLiteral("modern"));
        int looks = 0;
        for (const QJsonValue& v : ThemePresets::colourPresets(modern)) {
            const QString id = v.toObject()["id"].toString(), mode = v.toObject()["mode"].toString();
            for (const QString& worn : mode == QLatin1String("desktop") ? QStringList{"light", "dark"} : QStringList{mode}) {
                const QJsonObject theme = ThemePresets::wear(modern, id, QStringLiteral("solid"), worn);
                const QVariantMap pal = drawn(theme);
                const QString at = id + QLatin1Char(' ') + worn;
                const QVariantList ls = pal.value("sliderKnob").toMap().value("layers").toList();
                QVERIFY2(ls.size() == 2, qPrintable(at));
                const QVariantMap thumb = ls[1].toMap();
                QCOMPARE(thumb.value("mask").toString(), QStringLiteral("core"));
                QCOMPARE(thumb.value("maskDist").toDouble(), 4.0);
                QVERIFY2(hexOf(thumb) == hexOf(pal.value("accent")),
                         qPrintable(QStringLiteral("%1: thumb %2, accent %3").arg(at, hexOf(thumb), hexOf(pal.value("accent")))));
                ++looks;
            }
        }
        QCOMPARE(looks, 19);
    }

    // a light look's words over art are Dark's light text with the adaptive outline; a dark look's follow its text;
    // every look's outline over art is 0.85
    void modernLightWordsOverArtAreLight() {
        const QJsonObject modern = bundled(QStringLiteral("modern"));
        const QString darkText = hexOf(drawn(legacy(QStringLiteral("dark-solid"))).value("text"));
        int lit = 0;
        for (const QJsonValue& v : ThemePresets::colourPresets(modern)) {
            const QString id = v.toObject()["id"].toString(), mode = v.toObject()["mode"].toString();
            for (const QString& worn : mode == QLatin1String("desktop") ? QStringList{"light", "dark"} : QStringList{mode}) {
                for (const QString& tr : {QStringLiteral("solid"), QStringLiteral("clear")}) {
                    const QVariantMap pal = drawn(ThemePresets::wear(modern, id, tr, worn));
                    const QString at = id + QLatin1Char(' ') + worn + QLatin1Char(' ') + tr;
                    if (worn == QLatin1String("dark")) {
                        // Clear's text outline stays off the words over art: they keep their own at 0.85
                        const bool outlined = pal.value("text").toMap().contains("effect");
                        QVERIFY2(pal.contains("textOverArt") == outlined, qPrintable(at));
                        if (!outlined) continue;
                        QVERIFY2(hexOf(pal.value("textOverArt")) == hexOf(pal.value("text")),
                                 qPrintable(QStringLiteral("%1: %2, text %3").arg(at, hexOf(pal.value("textOverArt")), hexOf(pal.value("text")))));
                    } else {
                        QVERIFY2(hexOf(pal.value("textOverArt")) == darkText,
                                 qPrintable(QStringLiteral("%1: %2").arg(at, hexOf(pal.value("textOverArt")))));
                        ++lit;
                    }
                    const QVariantMap e = pal.value("textOverArt").toMap().value("effect").toMap();
                    QCOMPARE(e.value("kind").toString(), QStringLiteral("outline"));
                    QCOMPARE(e.value("colour").toMap().value("source").toString(), QStringLiteral("adaptive"));
                    QCOMPARE(e.value("opacity").toDouble(), 0.85);
                }
            }
        }
        QCOMPARE(lit, 18);
    }

    // Solid draws every surface whole but the toast
    void modernSolidIsWhole() {
        const QJsonObject modern = bundled(QStringLiteral("modern"));
        const QJsonObject op = ThemePresets::findPreset(ThemePresets::transparencyPresets(modern), QStringLiteral("solid"))["opacity"].toObject();
        QVERIFY(!op.isEmpty());
        for (auto it = op.begin(); it != op.end(); ++it)
            QVERIFY2(it.value().toDouble() == (it.key() == QLatin1String("toast") ? 0.92 : 1.0), qPrintable(it.key()));
        QCOMPARE(modern["settings"].toObject()["opacity"].toObject(), op);
    }

    // every Modern look has its pair of the other kind, and each added one reads on Solid:
    // words 4.5:1, edges and glyphs 3:1; High Contrast's words 7:1, edges 4.5:1
    void modernAddedLooksPairAndRead() {
        const QJsonObject modern = bundled(QStringLiteral("modern"));
        const QJsonArray cps = ThemePresets::colourPresets(modern);
        const QList<QPair<QString, QString>> pairs{
            {"dark", "light"}, {"midnight", "light-blue"}, {"rose", "rose-light"}, {"charcoal", "light-grey"},
            {"forest", "forest-light"}, {"oled-black", "light"}, {"slate", "slate-light"},
            {"sepia-dark", "sepia"}, {"high-contrast-dark", "high-contrast"}};
        QStringList paired{"system"};
        for (const auto& [dark, light] : pairs) {
            QCOMPARE(ThemePresets::findPreset(cps, dark)["mode"].toString(), QStringLiteral("dark"));
            QCOMPARE(ThemePresets::findPreset(cps, light)["mode"].toString(), QStringLiteral("light"));
            paired << dark << light;
        }
        for (const QJsonValue& v : cps) QVERIFY2(paired.contains(v.toObject()["id"].toString()), qPrintable(v.toObject()["id"].toString()));

        struct Pair { const char* ink; const char* ground; double floor; };
        const Pair floors[] = {
            {"text", "window", 4.5}, {"text", "card", 4.5}, {"text", "menu", 4.5}, {"text", "button", 4.5},
            {"text", "hover", 4.5}, {"textOnSelected", "selected", 4.5}, {"textOnTitle", "title", 4.5},
            {"textSoft", "window", 4.5}, {"textSoft", "card", 4.5}, {"textDim", "window", 4.5}, {"textDim", "card", 4.5},
            {"textDim", "menu", 4.5}, {"textFaint", "window", 4.5}, {"textFaint", "card", 4.5},
            {"highlight", "window", 4.5}, {"highlight", "card", 4.5}, {"textOnAccent", "accent", 4.5},
            {"control", "button", 3}, {"border", "window", 3}, {"border", "card", 3}, {"borderStrong", "window", 3},
            {"tabLine", "window", 3}, {"sliderFill", "sliderTrack", 3},
        };
        for (const char* id : {"rose-light", "light-grey", "forest-light", "slate", "slate-light", "sepia",
                               "sepia-dark", "high-contrast", "high-contrast-dark"}) {
            const QJsonObject p = ThemePresets::findPreset(cps, QLatin1String(id));
            QVERIFY2(!p.isEmpty(), id);
            const bool hc = QLatin1String(id).startsWith(QLatin1String("high-contrast"));
            const QVariantMap pal = drawn(ThemePresets::wear(modern, QLatin1String(id), QStringLiteral("solid"), p["mode"].toString()));
            // an unset slot as Theme.qml follows it
            const QHash<QString, QString> follows{{"textOnSelected", "text"}, {"textOnTitle", "textDim"}, {"title", "chrome"},
                                                  {"control", "textSoft"}, {"tabLine", "accent"}, {"sliderFill", "accent"},
                                                  {"sliderTrack", "button"}, {"highlight", "accent"}};
            // the accent tint is the look's own colour
            QVERIFY2(!ThemeFormat::isDesktopColour(p["tints"].toObject()["desktop"].toString()), id);
            std::function<ThemeFormat::Rgb(const QString&)> at = [&](const QString& k) {
                if (pal.contains(k)) return colourAt(pal, k);
                if (k == QLatin1String("textOnAccent")) return ThemeFormat::parseHex(QStringLiteral("#ffffff"));
                return at(follows.value(k));
            };
            for (const Pair& f : floors) {
                const double floor = !hc ? f.floor : f.floor > 4 ? 7 : 4.5;
                const double r = wcag(at(QLatin1String(f.ink)), at(QLatin1String(f.ground)));
                QVERIFY2(r >= floor, qPrintable(QStringLiteral("%1: %2 on %3 %4").arg(QLatin1String(id), QLatin1String(f.ink), QLatin1String(f.ground)).arg(r)));
            }
        }
    }

    // Hi-Fi's default preset is the file as it was: Amber on the Display tint
    void hifiAmberIsToday() {
        const QJsonObject hifi = bundled(QStringLiteral("hifi"));
        QStringList ids;
        for (const QJsonValue& v : ThemePresets::colourPresets(hifi))
            ids << v.toObject()["id"].toString() + ":" + v.toObject()["mode"].toString();
        QCOMPARE(ids, (QStringList{"amber:dark", "amber-light:light", "blue-vfd:dark", "blue-vfd-light:light",
                                   "green-vfd:dark", "green-vfd-light:light"}));
        QCOMPARE(ThemePresets::defaults(hifi), (QJsonObject{{"colours", "amber"}, {"light", "amber-light"},
                                                            {"dark", "amber"}, {"transparency", "opaque"}}));
        QJsonObject display;
        for (const QJsonValue& v : hifi["tints"].toArray())
            if (v.toObject()["id"].toString() == QLatin1String("amber")) display = v.toObject();
        QCOMPARE(display["name"].toString(), QStringLiteral("Display"));
        QCOMPARE(display["colour"].toString(), QStringLiteral("#ffb444"));

        const QJsonObject worn = ThemePresets::wear(hifi, QStringLiteral("amber"), {}, QStringLiteral("dark"));
        QCOMPARE(worn["tints"], hifi["tints"]);
        QCOMPARE(bare(drawn(worn)), bare(drawn(hifi)));
        const QVariantMap amber = drawn(worn);
        QCOMPARE(hexOf(amber["accent"]), QStringLiteral("#ffffb444"));
        QCOMPARE(hexOf(amber["own.vfdInk"]), QStringLiteral("#ffffb444"));

        // through a real store: bundled Hi-Fi at Amber draws what the file before it drew
        store_->setColourMode(QStringLiteral("dark"));
        store_->setActive(QStringLiteral("hifi-today"));
        QCOMPARE(store_->activeId(), QStringLiteral("hifi-today"));
        const QString todayDir = dir_.path() + "/themes/hifi-today", nowDir = QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes/hifi");
        const QVariantMap wantPal = store_->palette(), wantSet = store_->settings();
        const QVariantMap wantBar = store_->layoutDoc(wantSet["barMain"].toString());
        store_->setActive(QStringLiteral("hifi"));
        QCOMPARE(store_->activeId(), QStringLiteral("hifi"));
        QCOMPARE(store_->wornColour(), QStringLiteral("amber"));
        QVariantMap gotPal = store_->palette();
        const QVariantMap gotSet = store_->settings();
        // Hi-Fi's own keys are own.<key>; the file before it named them bare
        for (const QString& k : gotPal.keys())
            if (k.startsWith(QLatin1String("own."))) gotPal[k.mid(4)] = gotPal.take(k);
        QVERIFY(wantPal.size() > 50);
        // A key as each draws it: its own entry, else the nearest up its chain. The file before
        // is pinned as it loads, so the two hold different keys and draw the same.
        const auto drawnKey = [](const QVariantMap& pal, const QString& k) {
            if (pal.contains(k) || ThemeFormat::nodeOf(k).isEmpty()) return pal.value(k);
            return ThemeFormat::drawnEntry(QJsonObject::fromVariantMap(pal), k).toVariant();
        };
        QStringList keys = wantPal.keys() + gotPal.keys();
        keys.removeDuplicates();
        for (const QString& k : keys) {
            if (k == QLatin1String("vfdDim")) continue;  // gone with the display panel
            if (k.contains(QLatin1Char('@')) || k.contains(QLatin1String("::"))) continue;   // by scope chain, below
            QVariant w = rooted(bare(unmoved(drawnKey(wantPal, k))), todayDir);
            const QVariant g = rooted(bare(unmoved(drawnKey(gotPal, k))), nowDir);
            // re-cut to the display's height: the picture 80x96, its bottom slice 16
            if (k == QLatin1String("vfd")) {
                const auto slice = [](const QVariant& v) { return v.toMap()["layers"].toList().value(1).toMap()["params"].toMap()["sliceBottom"]; };
                QCOMPARE(slice(g).toInt(), 16);
                QVariantMap wm = w.toMap();
                QVariantList layers = wm["layers"].toList();
                QVariantMap layer = layers.value(1).toMap(), params = layer["params"].toMap();
                params["sliceBottom"] = 16; layer["params"] = params; layers[1] = layer; wm["layers"] = layers;
                w = wm;
                QCOMPARE(QImage(nowDir + QStringLiteral("/pictures/display.png")).size(), QSize(80, 96));
            }
            QVERIFY2(w == g, qPrintable(QStringLiteral("%1: %2, Hi-Fi %3").arg(k, json(w), json(g))));
        }
        // every role in every scope chain an item reads it in (scripts/theme-tree/drawn-pairs.json), its states with it
        {
            QFile f(QStringLiteral(MELO_SOURCE_DIR "/scripts/theme-tree/drawn-pairs.json"));
            QVERIFY(f.open(QIODevice::ReadOnly));
            const QJsonArray pairs = QJsonDocument::fromJson(f.readAll()).array();
            QVERIFY(pairs.size() > 1000);
            const auto in = [&](const QVariantMap& pal, const QString& key, const QStringList& chain) {
                const bool edge = key.endsWith(QLatin1String("::edge"));
                for (const QString& sc : chain)
                    if (pal.contains(key + QLatin1Char('@') + sc)) return pal.value(key + QLatin1Char('@') + sc);
                return edge ? pal.value(key) : drawnKey(pal, key);
            };
            for (const QJsonValue& v : pairs) {
                const QString key = v.toArray()[0].toString();
                const QStringList chain = v.toArray()[1].toString().split(QLatin1Char('<'));
                // a card's own edge under the pointer came from the component; the scope's is compared
                if (key == QLatin1String("cardHover::edge") && !chain.contains(QStringLiteral("card"))) continue;
                if (ThemeFormat::nodeOf(key.section(QLatin1String("::"), 0, 0)).isEmpty()) continue;   // a theme's own key: above
                const QVariant w = rooted(bare(unmoved(in(wantPal, key, chain))), todayDir);
                const QVariant g = rooted(bare(unmoved(in(gotPal, key, chain))), nowDir);
                QVERIFY2(w == g, qPrintable(QStringLiteral("%1 in %2: %3, Hi-Fi %4").arg(key, chain.join('<'), json(w), json(g))));
            }
        }
        keys = wantSet.keys() + gotSet.keys();
        keys.removeDuplicates();
        for (const QString& k : keys) {
            if (k == QLatin1String("barMain") || k == QLatin1String("barNp") || k == QLatin1String("barMini")) continue;
            if (k == QLatin1String("opacity")) { QVERIFY2(opacityDiffers(wantPal, wantSet, gotPal, gotSet).isEmpty(), qPrintable(opacityDiffers(wantPal, wantSet, gotPal, gotSet))); continue; }
            // Hi-Fi's opacity follows the role tree
            if (k == QLatin1String("opacityInherit")) { QVERIFY(gotSet.value(k).toBool()); continue; }
            const QVariant w = rooted(bare(wantSet.value(k)), todayDir), g = rooted(bare(gotSet.value(k)), nowDir);
            QVERIFY2(w == g, qPrintable(QStringLiteral("setting %1: %2, Hi-Fi %3").arg(k, json(w), json(g))));
        }
        QVERIFY(!wantBar.isEmpty());
        const QVariantMap gotBar = store_->layoutDoc(gotSet["barMain"].toString());
        // built from stacks: one edge panel the bar's height, the display only as tall as its three lines
        QCOMPARE(hifi["bars"].toObject()["hifi-deck"].toObject()["name"].toString(), QStringLiteral("Hi-Fi — Deck"));
        const QVariantMap deck = hifi["bars"].toObject()["hifi-deck"].toObject()["doc"].toObject().toVariantMap();
        QVERIFY(!deck.contains("rows"));
        const QVariantMap group = deck["items"].toList()[0].toMap();
        QCOMPARE(group["reach"].toString(), QStringLiteral("bottom"));
        QCOMPARE(group["height"].toInt(), 100);
        const QVariantMap panel = group["items"].toList()[0].toMap()["items"].toList()[0].toMap();
        QCOMPARE(panel["type"].toString(), QStringLiteral("panel"));
        QCOMPARE(panel["look"].toString(), QStringLiteral("own.vfd"));
        QCOMPARE(panel["text"].toString(), QStringLiteral("own.vfdInk"));
        QCOMPARE(panel["dir"].toString(), QStringLiteral("down"));
        QCOMPARE(panel["height"].toInt(), 54);
        QCOMPARE(panel["items"].toList().size(), qsizetype(3));
        QCOMPARE(gotBar["items"], deck["items"]);

        // the other two move every Display slot, the pictures following with them
        for (const char* id : {"blue-vfd", "green-vfd"}) {
            const QJsonObject p = ThemePresets::findPreset(ThemePresets::colourPresets(hifi), QLatin1String(id));
            const QString want = QColor(p["tints"].toObject()["amber"].toString()).name(QColor::HexArgb);
            const QVariantMap d = drawn(ThemePresets::wear(hifi, QLatin1String(id), {}, QStringLiteral("dark")));
            QCOMPARE(hexOf(d["accent"]), want);
            QCOMPARE(hexOf(d["own.vfdInk"]), want);
            QCOMPARE(hexOf(d["scrubber"].toMap()["layers"].toList()[1]), want);
        }
    }

    // WCAG 2 contrast of two drawn colours
    static double contrast(const QVariant& a, const QVariant& b) {
        auto lum = [](const QVariant& v) {
            const QColor c(hexOf(v));
            auto lin = [](double x) { return x <= 0.04045 ? x / 12.92 : std::pow((x + 0.055) / 1.055, 2.4); };
            return 0.2126 * lin(c.redF()) + 0.7152 * lin(c.greenF()) + 0.0722 * lin(c.blueF());
        };
        const double x = lum(a), y = lum(b);
        return (std::max(x, y) + 0.05) / (std::min(x, y) + 0.05);
    }

    // Each Hi-Fi display colour comes light too: a silver chassis, the display
    // still lit on its dark window, the words on the chassis dark
    void hifiLightIsSilverWithLitDisplays() {
        const QJsonObject hifi = bundled(QStringLiteral("hifi"));
        const QJsonArray cps = ThemePresets::colourPresets(hifi);
        for (const char* id : {"amber", "blue-vfd", "green-vfd"}) {
            const QJsonObject dark = ThemePresets::findPreset(cps, QLatin1String(id));
            const QJsonObject light = ThemePresets::findPreset(cps, QLatin1String(id) + QStringLiteral("-light"));
            QCOMPARE(light["name"].toString(), dark["name"].toString() + QStringLiteral(" Light"));
            QCOMPARE(light["tints"].toObject()["amber"], dark["tints"].toObject()["amber"]);
            const QString display = QColor(dark["tints"].toObject()["amber"].toString()).name(QColor::HexArgb);
            const QVariantMap pal = drawn(ThemePresets::wear(hifi, light["id"].toString(), QStringLiteral("opaque"), QStringLiteral("light")));
            const QVariant window = pal["window"], page = pal["page"].toMap()["layers"].toList()[0];
            QVERIFY(ThemeFormat::lchOf(ThemeFormat::parseHex(hexOf(window))).L > 0.75);
            QCOMPARE(hexOf(pal["own.vfdInk"]), display);
            QCOMPARE(hexOf(pal["scrubber"].toMap()["layers"].toList()[1]), display);
            QCOMPARE(hexOf(pal["own.vfd"].toMap()["layers"].toList()[1]), QStringLiteral("#ff050404"));
            for (const char* k : {"text", "textSoft", "textDim", "textFaint", "highlight", "lyricCurrent", "danger"}) {
                QVERIFY2(contrast(pal[QLatin1String(k)], window) >= 4.5, qPrintable(QStringLiteral("%1 %2 on window: %3").arg(QLatin1String(id), QLatin1String(k)).arg(contrast(pal[QLatin1String(k)], window))));
                QVERIFY2(contrast(pal[QLatin1String(k)], page) >= 4.5, qPrintable(QStringLiteral("%1 %2 on page: %3").arg(QLatin1String(id), QLatin1String(k)).arg(contrast(pal[QLatin1String(k)], page))));
            }
            for (const char* k : {"border", "tabLine", "newDot", "graph"})
                QVERIFY2(contrast(pal[QLatin1String(k)], window) >= 3, qPrintable(QStringLiteral("%1 %2").arg(QLatin1String(id), QLatin1String(k))));
            // the keys are silver (#d1d1d2): their words are dark
            QCOMPARE(hexOf(pal["textOnButton"]), QStringLiteral("#ff1a1c1f"));
            QVERIFY(contrast(pal["textOnButton"], QStringLiteral("#d1d1d2")) >= 4.5);
        }
    }

    // Every key picture follows the Keys tint from its face: unmoved at each preset's own
    // Keys, moved with the tint
    void hifiKeysFollowTheKeysTint() {
        const QJsonObject hifi = bundled(QStringLiteral("hifi"));
        QJsonObject keys;
        for (const QJsonValue& v : hifi["tints"].toArray())
            if (v.toObject()["id"].toString() == QLatin1String("keys")) keys = v.toObject();
        QCOMPARE(keys["name"].toString(), QStringLiteral("Keys"));
        QCOMPARE(keys["colour"].toString(), QStringLiteral("#444445"));
        static const QRegularExpression keyPicture(
            QStringLiteral("^pictures/(light/)?(aux|icon|key|play|round|tab|tb|tbn|tog|tr)-(rest|hover|press)\\.png$"));
        const auto keyLayers = [](const QVariantMap& pal) {
            QList<QVariantMap> out;
            for (auto it = pal.cbegin(); it != pal.cend(); ++it)
                for (const QVariant& l : it.value().toMap().value(QStringLiteral("layers")).toList()) {
                    const QString src = l.toMap().value(QStringLiteral("params")).toMap().value(QStringLiteral("src")).toString();
                    if (keyPicture.match(src).hasMatch()) out << l.toMap();
                }
            return out;
        };
        const QJsonArray cps = ThemePresets::colourPresets(hifi);
        for (const QJsonValue& pv : cps) {
            const QJsonObject p = pv.toObject();
            const bool light = p["mode"].toString() == QLatin1String("light");
            const QString face = light ? QStringLiteral("#d1d1d2") : QStringLiteral("#444445");
            QCOMPARE(p["tints"].toObject()["keys"].toString(), face);
            const QJsonObject worn = ThemePresets::wear(hifi, p["id"].toString(), QStringLiteral("opaque"), p["mode"].toString());
            const QList<QVariantMap> refs = keyLayers(
                ThemeFormat::flattenScopes(worn["palette"].toObject(), worn["scopes"].toObject()).toVariantMap());
            QVERIFY2(refs.size() >= 60, qPrintable(p["id"].toString()));
            for (const QVariantMap& l : refs)
                QCOMPARE(l.value(QStringLiteral("tint")).toMap().value(QStringLiteral("id")).toString(), QStringLiteral("keys"));
            const QList<QVariantMap> layers = keyLayers(drawn(worn));
            QVERIFY(layers.size() >= refs.size());
            for (const QVariantMap& l : layers) {
                QCOMPARE(l.value(QStringLiteral("params")).toMap().value(QStringLiteral("from")).toString(), face);
                QVERIFY2(ThemeFormat::pictureMove(QJsonObject::fromVariantMap(l)).none(),
                         qPrintable(p["id"].toString() + " " + l.value(QStringLiteral("colour")).toString()));
            }
            // a red Keys moves every key picture's face to red
            const QJsonObject red = ThemePresets::withColours(worn, QJsonObject{{"tints", QJsonObject{{"keys", "#b03030"}}}});
            for (const QVariantMap& l : keyLayers(drawn(red))) {
                QCOMPARE(QColor(l.value(QStringLiteral("colour")).toString()).name(), QStringLiteral("#b03030"));
                QVERIFY(!ThemeFormat::pictureMove(QJsonObject::fromVariantMap(l)).none());
            }
        }
    }

    // Opaque is the file; Frosted lets the chassis through and keeps the title bar,
    // keys, card windows and lit rows nearly solid, the floating surfaces solid
    void hifiTransparency() {
        const QJsonObject hifi = bundled(QStringLiteral("hifi"));
        const QJsonArray tps = ThemePresets::transparencyPresets(hifi);
        QCOMPARE(tps.size(), 2);
        const QJsonObject opaque = ThemePresets::findPreset(tps, QStringLiteral("opaque"));
        const QJsonObject settings = hifi["settings"].toObject();
        for (const QString& k : ThemePresets::transparencyKeys()) QCOMPARE(opaque[k], settings[k]);
        const QJsonObject frosted = ThemePresets::findPreset(tps, QStringLiteral("frosted"));
        QCOMPARE(frosted["name"].toString(), QStringLiteral("Frosted"));
        QVERIFY(frosted["blur"].toBool());
        const QJsonObject op = frosted["opacity"].toObject();
        QCOMPARE(op.keys(), settings["opacity"].toObject().keys());
        QCOMPARE(op["window"].toDouble(), 0.35);
        QVERIFY(op["title"].toDouble() >= 0.6);
        for (const char* k : {"card", "cardSelected", "button", "buttonActive", "hover", "selected", "scrubberTrack"})
            QVERIFY2(op[QLatin1String(k)].toDouble() >= 0.9, k);
        for (const char* k : {"panel", "dialog", "tooltip"}) QCOMPARE(op[QLatin1String(k)].toDouble(), 1.0);
        // the words still read over the darkest ground a busy desktop gave the
        // light chassis and the lightest it gave the dark one, at 3840x2160 blurred
        const QJsonArray cps = ThemePresets::colourPresets(hifi);
        for (const QJsonValue& v : cps) {
            const QString id = v.toObject()["id"].toString(), mode = v.toObject()["mode"].toString();
            const QString ground = mode == QLatin1String("light") ? QStringLiteral("#a0a2a6") : QStringLiteral("#58565c");
            const QVariantMap pal = drawn(ThemePresets::wear(hifi, id, QStringLiteral("frosted"), mode));
            for (const char* k : {"text", "textSoft", "textDim", "textFaint", "highlight", "lyricCurrent"})
                QVERIFY2(contrast(pal[QLatin1String(k)], ground) >= 4.5,
                         qPrintable(QStringLiteral("%1 %2: %3").arg(id, QLatin1String(k)).arg(contrast(pal[QLatin1String(k)], ground))));
        }
    }

    // Gel worn with its defaults draws the Translucent Aqua it was made from:
    // every palette slot, every setting, the bar layout, through a real store
    void gelOwnPresetIsTheFile() {
        const QJsonObject gel = bundled(QStringLiteral("gel"));
        QVERIFY(!gel.isEmpty());
        QCOMPARE(gel["version"].toInt(), ThemeFormat::kThemeVersion);
        QVERIFY(!gel["settings"].toObject().contains("opacityScale"));
        QVERIFY(!gel["settings"].toObject().contains("glassBlur"));
        const QJsonObject def = ThemePresets::defaults(gel);
        QCOMPARE(def, (QJsonObject{{"colours", "aqua"}, {"transparency", "opaque"}, {"light", "aqua"}, {"dark", "aqua-dark"}}));
        QStringList tintIds;
        for (const QJsonValue& v : gel["tints"].toArray()) tintIds << v.toObject()["id"].toString();
        QCOMPARE(tintIds, (QStringList{"aqua", "silver", "display", "field"}));
        const QJsonObject gp = gel["palette"].toObject();
        QCOMPARE(ThemeFormat::tintsOf(gp["title"]), QStringList{"aqua"});
        QCOMPARE(ThemeFormat::tintsOf(gp["button"]), QStringList{"silver"});
        QCOMPARE(ThemeFormat::tintsOf(gp["scrubber"]), QStringList{"display"});
        QCOMPARE(ThemeFormat::tintsOf(gp["input"]), QStringList{"field"});
        // every colour follows a tint but the red close button, danger, words over art and the clear borders
        const QStringList own{"close", "closeHover", "closeFace", "closeFaceHover", "closeFacePress", "danger",
                              "textOverArt", "titleButtonBorder", "titleButtonBorderHover"};
        for (auto it = gp.begin(); it != gp.end(); ++it) {
            if (own.contains(it.key())) continue;
            for (int i = 0; i < ThemeFormat::slotCount(it.value()); ++i)
                QVERIFY2(!ThemeFormat::slotRef(it.value(), i).isEmpty(), qPrintable(QStringLiteral("%1 slot %2").arg(it.key()).arg(i)));
        }
        QStringList cp, tp;
        for (const QJsonValue& v : ThemePresets::colourPresets(gel)) cp << v.toObject()["id"].toString();
        for (const QJsonValue& v : ThemePresets::transparencyPresets(gel)) tp << v.toObject()["id"].toString();
        QVERIFY(cp.size() >= 7);
        QCOMPARE(cp.mid(0, 3), (QStringList{"aqua", "graphite", "aqua-dark"}));
        QCOMPARE(tp, (QStringList{"opaque", "frosted"}));

        if (!haveGelSource()) QSKIP("Gel's source theme is not in this tree");
        store_->setColourMode(QStringLiteral("light"));
        store_->setActive(QStringLiteral("custom-translucent-aqua"));
        QCOMPARE(store_->activeId(), QStringLiteral("custom-translucent-aqua"));
        const QVariantMap wantPal = store_->palette(), wantSet = store_->settings();
        const QVariantMap wantBar = store_->layoutDoc(wantSet["barMain"].toString());
        store_->setActive(QStringLiteral("gel"));
        QCOMPARE(store_->activeId(), QStringLiteral("gel"));
        QCOMPARE(store_->wornColour(), QStringLiteral("aqua"));
        QCOMPARE(store_->wornTransparency(), QStringLiteral("opaque"));
        const QVariantMap gotPal = store_->palette(), gotSet = store_->settings();

        QStringList keys = wantPal.keys() + gotPal.keys();
        keys.removeDuplicates();
        // the file as it is on disk: what the load pinned is drawn, not held
        QFile aquaFile(QStringLiteral(MELO_SOURCE_DIR "/tests/cpp/data/gel/custom-translucent-aqua.json"));
        QVERIFY(aquaFile.open(QIODevice::ReadOnly));
        const QJsonObject aquaPalette = QJsonDocument::fromJson(aquaFile.readAll()).object()["palette"].toObject();
        // Gel sets the dim ink on selected faces that the file left to Theme.qml: the words above it
        QVariantMap wantFilled = wantPal;
        for (const QString& k : wantPal.keys())
            if (!ThemeFormat::nodeOf(k).isEmpty() && !aquaPalette.contains(k)) wantFilled.remove(k);
        if (!wantFilled.contains("textDimOnSelected")) wantFilled["textDimOnSelected"] = wantPal.value("textOnSelected");
        // and lights its rails and knobs along their run, the scrollbar's from the slider's
        auto litAlong = [](QVariant e, double angle) {
            QVariantMap o = e.toMap();
            QVariantList ls = o.value("layers").toList();
            for (QVariant& l : ls) {
                QVariantMap lm = l.toMap();
                if (lm.value("source").toString() != QLatin1String("bevel")) continue;
                QVariantMap pm = lm.value("params").toMap();
                pm["angle"] = angle;
                lm["params"] = pm;
                l = lm;
            }
            o["layers"] = ls;
            return QVariant(o);
        };
        // the scrollbar Aqua's: a raised gel thumb, its shine a gradient across it, in a white channel
        {
            QVariantMap o = litAlong(wantPal.value("buttonActive"), 45).toMap();
            QVariantList ls = o.value("layers").toList();
            const ThemeFormat::Rgb core = ThemeFormat::parseHex(ls.size() > 1 ? ls[1].toMap().value("colour").toString() : QString());
            for (QVariant& l : ls) {
                QVariantMap lm = l.toMap();
                const QString src = lm.value("source").toString();
                if (src == QLatin1String("bevel")) {
                    QVariantMap pm = lm.value("params").toMap();
                    pm["inset"] = 0;
                    lm["params"] = pm;
                } else if (src == QLatin1String("gloss") && core.ok) {
                    const ThemeFormat::Lch c = ThemeFormat::lchOf(core);
                    auto stop = [&](double dL, double kC) {
                        return ThemeFormat::toHex(ThemeFormat::fromLch({std::clamp(c.L + dL, 0.0, 1.0), c.C * kC, c.h}, 1));
                    };
                    lm = QVariantMap{{"colour", stop(0.1, 0.5)}, {"mask", "core"}, {"maskDist", lm.value("maskDist")},
                                     {"opacity", 0.7}, {"source", "gradient"}, {"space", "item"},
                                     {"params", QVariantMap{{"angle", 0}, {"fit", 1}, {"scale", 1}, {"speed", 0},
                                                            {"colours", QVariantList{stop(-0.08, 1.2), stop(0.12, 0.45), stop(0.02, 1.1),
                                                                                     stop(-0.04, 1.25), stop(0.04, 1)}}}}};
                }
                l = lm;
            }
            o["layers"] = ls;
            wantFilled["scrollbarThumb"] = o;
        }
        wantFilled["scrollbarTrack"] = litAlong(wantPal.value("input"), 45);
        for (const char* k : {"sliderKnob", "sliderTrack", "scrubberKnob", "scrubberTrack"})
            wantFilled[QLatin1String(k)] = litAlong(wantPal.value(QLatin1String(k)), 315);
        // and stands the primary button raised on the accent, sunk only while held
        if (!wantFilled.contains("primaryFace")) {
            QVariantMap o = wantPal.value("accent").toMap();
            QVariantList ls = o.value("layers").toList();
            for (QVariant& l : ls) {
                QVariantMap lm = l.toMap();
                if (lm.value("source").toString() != QLatin1String("bevel")) continue;
                QVariantMap pm = lm.value("params").toMap();
                pm["inset"] = 0;
                lm["params"] = pm;
                l = lm;
            }
            o["layers"] = ls;
            wantFilled["primaryFace"] = o;
        }
        // and draws the frame's own bands from roles: a band the colour of windowBorder from it,
        // the other from windowBorderLight
        QVariantList wantBands = wantSet.value("windowFrame").toMap().value("bands").toList();
        for (QVariant& b : wantBands) {
            QVariantMap bm = b.toMap();
            const QVariant c = bm.take("colour");
            if (!c.isValid()) continue;
            const QString role = bare(c) == bare(wantPal.value("windowBorder")) ? QStringLiteral("windowBorder") : QStringLiteral("windowBorderLight");
            if (role == QLatin1String("windowBorderLight")) wantFilled[role] = c;
            bm["role"] = role;
            b = bm;
        }
        if (!wantFilled.contains("primaryFacePress")) wantFilled["primaryFacePress"] = wantPal.value("accent");
        // and gives the card under the pointer the card's layers, each moved as the button's on hover
        if (!wantFilled.contains("cardHover")) {
            QVariantMap o = wantPal.value("card").toMap();
            QVariantList ls = o.value("layers").toList();
            const QVariantList from = wantPal.value("button").toMap().value("layers").toList();
            const QVariantList to = wantPal.value("buttonHover").toMap().value("layers").toList();
            for (int i = 0; i < ls.size() && i < from.size() && i < to.size(); ++i) {
                QVariantMap lm = ls[i].toMap();
                const ThemeFormat::Rgb c = ThemeFormat::parseHex(lm.value("colour").toString());
                const ThemeFormat::Lch a = ThemeFormat::lchOf(ThemeFormat::parseHex(from[i].toMap().value("colour").toString()));
                const ThemeFormat::Lch b = ThemeFormat::lchOf(ThemeFormat::parseHex(to[i].toMap().value("colour").toString()));
                ThemeFormat::Lch m = ThemeFormat::lchOf(c);
                m.L = b.L >= a.L ? 1 - (1 - m.L) * (1 - b.L) / (1 - a.L) : m.L * b.L / a.L;
                m.C = std::max(0.0, m.C + b.C - a.C);
                m.h = b.h;
                lm["colour"] = ThemeFormat::toHex(ThemeFormat::fromLch(m, c.a));
                ls[i] = lm;
            }
            o["layers"] = ls;
            wantFilled["cardHover"] = o;
        }
        const auto drawnKey = [](const QVariantMap& pal, const QString& k) {
            if (pal.contains(k) || ThemeFormat::nodeOf(k).isEmpty()) return pal.value(k);
            return ThemeFormat::drawnEntry(QJsonObject::fromVariantMap(pal), k).toVariant();
        };
        // the file by the chain of its day, Gel by the tree
        const auto drawnWant = [&](const QString& k) {
            if (wantFilled.contains(k) || ThemeFormat::nodeOf(k).isEmpty()) return wantFilled.value(k);
            return ThemeFormat::drawnEntry(QJsonObject::fromVariantMap(wantFilled), k, true).toVariant();
        };
        for (const QString& k : keys)
            QVERIFY2(bare(drawnWant(k)) == bare(drawnKey(gotPal, k)),
                     qPrintable(QStringLiteral("%1: %2, Gel %3").arg(k, QString::fromUtf8(QJsonDocument::fromVariant(bare(wantPal.value(k))).toJson(QJsonDocument::Compact)),
                                                                      QString::fromUtf8(QJsonDocument::fromVariant(bare(gotPal.value(k))).toJson(QJsonDocument::Compact)))));
        keys = wantSet.keys() + gotSet.keys();
        keys.removeDuplicates();
        // the thumb fills its channel, as Aqua's does
        QCOMPARE(gotSet.value("scrollbarWidth").toInt(), 14);
        // and centres the title bar's contents below the frame's 4 px rim: 5/1, maximised 3/3
        {
            QVariantMap insets = wantSet.value("insets").toMap(), title = insets.value("title").toMap();
            title["top"] = 5;
            title["bottom"] = 1;
            insets["title"] = title;
            insets["maximized"] = QVariantMap{{"title", QVariantMap{{"top", 3}, {"bottom", 3}}}};
            QCOMPARE(bare(gotSet.value("insets")), bare(insets));
        }
        for (const QString& k : keys) {
            if (k == QLatin1String("scrollbarWidth") || k == QLatin1String("insets")) continue;
            if (k == QLatin1String("font")) {
                QCOMPARE(gotSet.value(k).toString(), QStringLiteral("Liberation Sans, Noto Sans, Red Hat Display"));
                continue;
            }
            if (k == QLatin1String("barMain") || k == QLatin1String("barNp") || k == QLatin1String("barMini")) {
                QCOMPARE(gotSet.value(k).toString(), QStringLiteral("gel-player"));
                continue;
            }
            if (k == QLatin1String("opacity")) {
                QVERIFY2(opacityDiffers(wantPal, wantSet, gotPal, gotSet).isEmpty(), qPrintable(opacityDiffers(wantPal, wantSet, gotPal, gotSet)));
                continue;
            }
            if (k == QLatin1String("windowFrame")) {
                QCOMPARE(bare(gotSet.value(k).toMap().value("bands")), bare(wantBands));
                continue;
            }
            // Gel's opacity follows the role tree
            if (k == QLatin1String("opacityInherit")) { QVERIFY(gotSet.value(k).toBool()); continue; }
            QVERIFY2(bare(wantSet.value(k)) == bare(gotSet.value(k)),
                     qPrintable(QStringLiteral("setting %1: %2, Gel %3").arg(k, QString::fromUtf8(QJsonDocument::fromVariant(QVariantMap{{"v", wantSet.value(k)}}).toJson(QJsonDocument::Compact)),
                                                                              QString::fromUtf8(QJsonDocument::fromVariant(QVariantMap{{"v", gotSet.value(k)}}).toJson(QJsonDocument::Compact)))));
        }
        QVariantMap gotBar = store_->layoutDoc(QStringLiteral("gel-player"));
        QVariantMap wantBody = wantBar;
        for (QVariantMap* m : {&gotBar, &wantBody}) { m->remove("id"); m->remove("name"); }
        QVERIFY(!wantBody.isEmpty());
        QCOMPARE(gotBar, wantBody);
        store_->setColourMode(QStringLiteral("auto"));
    }

    // a drawn entry's colour, or one of its layers'
    static ThemeFormat::Rgb colourAt(const QVariantMap& pal, const QString& key, int layer = -1) {
        const QVariant v = pal.value(key);
        if (layer < 0) return ThemeFormat::parseHex(hexOf(v));
        return ThemeFormat::parseHex(hexOf(v.toMap().value("layers").toList().value(layer)));
    }
    static double wcag(const ThemeFormat::Rgb& a, const ThemeFormat::Rgb& b) {
        auto lin = [](double v) { return v <= 0.04045 ? v / 12.92 : std::pow((v + 0.055) / 1.055, 2.4); };
        auto lum = [&](const ThemeFormat::Rgb& c) { return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b); };
        const double x = lum(a), y = lum(b);
        return (std::max(x, y) + 0.05) / (std::min(x, y) + 0.05);
    }

    // every light look has a dark one, and each dark one reads: words 4.5:1, glyphs and edges 3:1
    void gelDarkPresetsAreLegible() {
        const QJsonObject gel = bundled(QStringLiteral("gel"));
        const QJsonArray cps = ThemePresets::colourPresets(gel);
        QStringList light, dark;
        for (const QJsonValue& v : cps)
            (v.toObject()["mode"].toString() == QLatin1String("dark") ? dark : light) << v.toObject()["id"].toString();
        for (const QString& id : light) QVERIFY2(dark.contains(id + QStringLiteral("-dark")), qPrintable(id));
        QCOMPARE(dark.size(), light.size());
        struct Pair { const char* ink; const char* ground; int layer; double floor; };
        const Pair pairs[] = {
            {"text", "window", -1, 4.5}, {"text", "page", 1, 4.5}, {"text", "card", 1, 4.5}, {"text", "input", 1, 4.5},
            {"text", "button", 1, 4.5}, {"textDim", "window", -1, 4.5}, {"textDim", "card", 1, 4.5},
            {"text", "cardHover", 1, 4.5}, {"textDim", "cardHover", 1, 4.5},
            {"textFaint", "page", 1, 4.5}, {"highlight", "page", 1, 4.5}, {"textOnTitle", "title", -1, 4.5},
            {"textOnActive", "buttonActive", 1, 4.5}, {"textOnSelected", "selected", -1, 4.5},
            {"control", "button", 1, 3}, {"controlOff", "button", 1, 3}, {"titleGlyph", "titleButton", 1, 3},
            {"border", "window", -1, 3}, {"border", "card", 1, 3},
        };
        for (const QString& id : dark) {
            const QVariantMap pal = drawn(ThemePresets::withColours(gel, ThemePresets::findPreset(cps, id)));
            for (const Pair& p : pairs) {
                const double r = wcag(colourAt(pal, QLatin1String(p.ink)), colourAt(pal, QLatin1String(p.ground), p.layer));
                QVERIFY2(r >= p.floor, qPrintable(QStringLiteral("%1: %2 on %3 %4").arg(id, QLatin1String(p.ink), QLatin1String(p.ground)).arg(r)));
            }
            // the primary button wears the dark accent: raised at rest, sunk while held
            const QVariantList accent = pal.value("accent").toMap().value("layers").toList();
            const QVariantList face = pal.value("primaryFace").toMap().value("layers").toList();
            const QVariantList held = pal.value("primaryFacePress").toMap().value("layers").toList();
            QVERIFY(!accent.isEmpty());
            QCOMPARE(face.size(), accent.size());
            QCOMPARE(held.size(), accent.size());
            for (int i = 0; i < accent.size(); ++i) {
                QCOMPARE(hexOf(face[i]), hexOf(accent[i]));
                QCOMPARE(hexOf(held[i]), hexOf(accent[i]));
            }
            QCOMPARE(face[0].toMap().value("params").toMap().value("inset").toInt(), 0);
            QCOMPARE(held[0].toMap().value("params").toMap().value("inset").toInt(), 1);
        }
    }

    // every colour of a drawn palette, by where it sits
    static void coloursOf(const QVariant& v, const QString& at, QHash<QString, QString>& out) {
        if (v.typeId() == QMetaType::QVariantMap) {
            const QVariantMap m = v.toMap();
            if (m.contains("colour")) out[at] = m.value("colour").toString();
            const QVariantList ls = m.value("layers").toList();
            for (int i = 0; i < ls.size(); ++i) coloursOf(ls[i], at + QStringLiteral("/layers/%1").arg(i), out);
            const QVariantList cs = m.value("params").toMap().value("colours").toList();
            for (int i = 0; i < cs.size(); ++i) out[at + QStringLiteral("/params/colours/%1").arg(i)] = cs[i].toString();
        } else if (v.typeId() == QMetaType::QString) {
            out[at] = v.toString();
        }
    }

    // a dark look of another hue draws no cyan its light look does not
    void gelDarkLooksKeepTheirHue() {
        const QJsonObject gel = bundled(QStringLiteral("gel"));
        const QJsonArray cps = ThemePresets::colourPresets(gel);
        auto cyan = [](const QString& hex) {
            const ThemeFormat::Rgb c = ThemeFormat::parseHex(hex);
            if (!c.ok || c.a == 0) return false;
            const ThemeFormat::Lch l = ThemeFormat::lchOf(c);
            return l.C >= 0.02 && l.h >= 170 && l.h <= 240;
        };
        for (const QJsonValue& v : cps) {
            const QString id = v.toObject()["id"].toString();
            if (v.toObject()["mode"].toString() != QLatin1String("dark") || id == QLatin1String("aqua-dark")) continue;
            const QString lightId = id.chopped(5);
            QHash<QString, QString> light, dark;
            const QVariantMap lp = drawn(ThemePresets::withColours(gel, ThemePresets::findPreset(cps, lightId)));
            const QVariantMap dp = drawn(ThemePresets::withColours(gel, v.toObject()));
            for (auto it = lp.begin(); it != lp.end(); ++it) coloursOf(it.value(), it.key(), light);
            for (auto it = dp.begin(); it != dp.end(); ++it) coloursOf(it.value(), it.key(), dark);
            QVERIFY(!dark.isEmpty());
            for (auto it = dark.begin(); it != dark.end(); ++it)
                QVERIFY2(!cyan(it.value()) || cyan(light.value(it.key())),
                         qPrintable(QStringLiteral("%1 %2: %3, light %4").arg(id, it.key(), it.value(), light.value(it.key()))));
        }
    }

    // a dark look's knobs: the bevel above the face, so both edges show on the dark ground
    void gelDarkKnobsShowBothEdges() {
        const QJsonObject gel = bundled(QStringLiteral("gel"));
        const QJsonArray cps = ThemePresets::colourPresets(gel);
        for (const QJsonValue& v : cps) {
            if (v.toObject()["mode"].toString() != QLatin1String("dark")) continue;
            const QVariantMap pal = drawn(ThemePresets::withColours(gel, v.toObject()));
            for (const char* k : {"sliderKnob", "scrubberKnob", "toggleKnob", "scrollbar", "scrollbarThumb"}) {
                const double edge = ThemeFormat::lchOf(colourAt(pal, QLatin1String(k), 0)).L;
                const double face = ThemeFormat::lchOf(colourAt(pal, QLatin1String(k), 1)).L;
                QVERIFY2(edge - face > 0.1, qPrintable(QStringLiteral("%1 %2: %3 over %4").arg(v.toObject()["id"].toString(), QLatin1String(k)).arg(edge).arg(face)));
            }
        }
    }

    // Gel's card under the pointer keeps the card's bevel and edge in every look, and lights up
    void gelCardHoverKeepsTheBevel() {
        const QJsonObject gel = bundled(QStringLiteral("gel"));
        const QJsonArray cps = ThemePresets::colourPresets(gel);
        QVERIFY(!cps.isEmpty());
        for (const QJsonValue& v : cps) {
            const QString id = v.toObject()["id"].toString();
            const QVariantMap pal = drawn(ThemePresets::withColours(gel, v.toObject()));
            const QVariantList card = pal.value("card").toMap().value("layers").toList();
            const QVariantList hover = pal.value("cardHover").toMap().value("layers").toList();
            QVERIFY2(hover.size() == card.size() && card.size() == 2, qPrintable(id));
            for (int i = 0; i < card.size(); ++i) {
                QVariantMap c = card[i].toMap(), h = hover[i].toMap();
                QVERIFY2(colourAt(pal, "cardHover", i).ok, qPrintable(id));
                QVERIFY2(h.value("colour") != c.value("colour"), qPrintable(QStringLiteral("%1 layer %2").arg(id).arg(i)));
                for (QVariantMap* m : {&c, &h}) { m->remove("colour"); m->remove("params"); m->remove("tints"); }
                QVERIFY2(h == c, qPrintable(QStringLiteral("%1 layer %2").arg(id).arg(i)));
                QCOMPARE(card[i].toMap().value("params").toMap().value("edge"), hover[i].toMap().value("params").toMap().value("edge"));
            }
            QCOMPARE(hover[0].toMap().value("source").toString(), QStringLiteral("bevel"));
            // the face lifts off the card in a light look, as a button's does
            if (v.toObject()["mode"].toString() != QLatin1String("light")) continue;
            const double cardL = ThemeFormat::lchOf(colourAt(pal, "card", 1)).L, hoverL = ThemeFormat::lchOf(colourAt(pal, "cardHover", 1)).L;
            QVERIFY2(hoverL > cardL, qPrintable(QStringLiteral("%1: %2 over %3").arg(id).arg(hoverL).arg(cardL)));
        }
    }

    // Gel's knobs and rails lit along their run, so across it a knob reads centred on its rail
    void gelKnobsLitAlongTheRun() {
        const QJsonObject pal = bundled(QStringLiteral("gel"))["palette"].toObject();
        const QList<QPair<const char*, double>> want{{"sliderKnob", 315}, {"sliderTrack", 315},
            {"scrubberKnob", 315}, {"scrubberTrack", 315}, {"scrollbarThumb", 45}, {"scrollbarTrack", 45}};
        for (const auto& [k, angle] : want) {
            const QJsonArray ls = pal[QLatin1String(k)].toObject()["layers"].toArray();
            QVERIFY2(!ls.isEmpty(), k);
            for (const QJsonValue& l : ls)
                if (l.toObject()["source"].toString() == QLatin1String("bevel"))
                    QCOMPARE(l.toObject()["params"].toObject()["angle"].toDouble(), angle);
        }
    }

    // a dark look's title buttons sit a step above the bar, as light Aqua's sit a step below it
    void gelDarkTitleButtonsAreGlass() {
        const QJsonObject gel = bundled(QStringLiteral("gel"));
        const QJsonArray cps = ThemePresets::colourPresets(gel);
        const QVariantMap aqua = drawn(ThemePresets::withColours(gel, ThemePresets::findPreset(cps, QStringLiteral("aqua"))));
        auto L = [](const ThemeFormat::Rgb& c) { return ThemeFormat::lchOf(c).L; };
        QVERIFY(L(colourAt(aqua, "titleButton", 1)) < L(colourAt(aqua, "title")));
        for (const QJsonValue& v : cps) {
            if (v.toObject()["mode"].toString() != QLatin1String("dark")) continue;
            const QVariantMap pal = drawn(ThemePresets::withColours(gel, v.toObject()));
            const QString id = v.toObject()["id"].toString();
            QVERIFY2(L(colourAt(pal, "titleButton", 1)) > L(colourAt(pal, "title")) + 0.05, qPrintable(id));
            QVERIFY2(L(colourAt(pal, "titleButtonHover", 1)) > L(colourAt(pal, "titleButton", 1)), qPrintable(id));
            QVERIFY2(L(colourAt(pal, "titleButtonPress", 1)) < L(colourAt(pal, "titleButton", 1)), qPrintable(id));
            QCOMPARE(hexOf(pal.value("titleGlyph")), hexOf(aqua.value("titleGlyph")));
        }
    }

    // every Gel look draws the frame bands listed below
    void gelBandsDrawAsBefore() {
        const QHash<QString, QPair<QString, QString>> want{
            {"aqua", {"#d0eaea", "#afd9d9"}},           {"graphite", {"#e4e4e4", "#d0d0d0"}},
            {"aqua-dark", {"#17333c", "#002731"}},      {"blueberry", {"#d7e5f9", "#bad2f0"}},
            {"strawberry", {"#f8dcde", "#eec2c6"}},     {"lime", {"#dbe9d4", "#c1d8b6"}},
            {"grape", {"#e9dff5", "#d7c7ea"}},          {"graphite-dark", {"#2f2f2f", "#232323"}},
            {"blueberry-dark", {"#1d3147", "#072145"}}, {"strawberry-dark", {"#442428", "#3e0e19"}},
            {"lime-dark", {"#24351b", "#122900"}},      {"grape-dark", {"#352942", "#2a163e"}}};
        const QJsonArray cps = ThemePresets::colourPresets(bundled(QStringLiteral("gel")));
        QCOMPARE(cps.size(), want.size());
        for (const QJsonValue& v : cps) {
            const QString id = v.toObject()["id"].toString();
            QVERIFY2(want.contains(id), qPrintable(id));
            const auto [edge, mid] = want.value(id);
            const QStringList got = gelBands(id, v.toObject()["mode"].toString());
            const QStringList exp{QColor(edge).name(QColor::HexArgb), QColor(mid).name(QColor::HexArgb), QColor(edge).name(QColor::HexArgb)};
            QVERIFY2(got == exp, qPrintable(id + ": " + got.join(' ')));
        }
        store_->setColourMode(QStringLiteral("auto"));
    }
    // moving Gel's tint moves the frame's bands with it, in every look
    void gelBandsFollowTheTint() {
        const QJsonObject gelPalette = bundled(QStringLiteral("gel"))["palette"].toObject();
        for (const QJsonValue& v : ThemePresets::colourPresets(bundled(QStringLiteral("gel")))) {
            const QString id = v.toObject()["id"].toString(), mode = v.toObject()["mode"].toString();
            const QStringList before = gelBands(id, mode);
            const QString was = v.toObject()["tints"].toObject()["aqua"].toString();
            store_->setTint(QStringLiteral("aqua"), QStringLiteral("#c03030"));
            const QStringList moved = shownBands();
            const QVariantList authored = store_->settings().value("windowFrame").toMap().value("bands").toList();
            for (int i = 1; i <= 3; ++i) {
                // the band names a role, and the role follows the tint
                const QString role = authored.value(i).toMap().value("role").toString();
                QCOMPARE(ThemeFormat::tintsOf(gelPalette[role]), QStringList{"aqua"});
                QVERIFY2(moved[i - 1] != before[i - 1], qPrintable(QStringLiteral("%1 band %2").arg(id).arg(i)));
            }
            store_->setTint(QStringLiteral("aqua"), was);
            QCOMPARE(shownBands(), before);
        }
        store_->setColourMode(QStringLiteral("auto"));
    }

    // Aqua Dark's display fills stand off its window as far as Aqua's do off the light one
    void gelAquaDarkDisplayFillsMatchAqua() {
        const QJsonObject gel = bundled(QStringLiteral("gel"));
        const QJsonArray cps = ThemePresets::colourPresets(gel);
        const QVariantMap light = drawn(ThemePresets::withColours(gel, ThemePresets::findPreset(cps, QStringLiteral("aqua"))));
        const QVariantMap dark = drawn(ThemePresets::withColours(gel, ThemePresets::findPreset(cps, QStringLiteral("aqua-dark"))));
        auto L = [](const QVariantMap& pal, const char* k) {
            return ThemeFormat::lchOf(ThemeFormat::parseHex(hexOf(pal.value(QLatin1String(k))))).L;
        };
        for (const char* k : {"scrubber", "sliderFill", "toggleOn"}) {
            const double lightGap = L(light, "window") - L(light, k), darkGap = L(dark, k) - L(dark, "window");
            QVERIFY2(std::abs(lightGap - darkGap) < 0.02, qPrintable(QStringLiteral("%1: %2 vs %3").arg(QLatin1String(k)).arg(lightGap).arg(darkGap)));
        }
    }

    // Frosted keeps the title bar's gloss: the title sits over the chrome and window
    void gelFrostedKeepsTheTitleBar() {
        const QJsonObject gel = bundled(QStringLiteral("gel"));
        const QJsonObject op = ThemePresets::findPreset(ThemePresets::transparencyPresets(gel), QStringLiteral("frosted"))["opacity"].toObject();
        QCOMPARE(op["window"].toDouble(), 0.35);
        QCOMPARE(op["title"].toDouble(), 0.6);
    }
};

QTEST_MAIN(TestThemeModern)
#include "tst_thememodern.moc"
