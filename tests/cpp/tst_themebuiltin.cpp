#include "shippedthemes.h"
#include <QtTest>
#include <QColor>
#include <QDir>
#include <cmath>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QUrl>
#include <functional>
#include <QJsonDocument>
#include <QJsonObject>
#include <QJSEngine>
#include <QTemporaryDir>
#include "SettingsStore.h"
#include "SidecarService.h"
#include "ThemeAssets.h"
#include "ThemeFormat.h"
#include "ThemePresets.h"
#include "BuiltInLooks.h"
#include "ThemeStore.h"
#include "ThemeParts.h"

// builtIn marks the bundled themes and presets only: files in themes/
// never carry it, older files that do load and lose it, and a forged true
// never makes a user theme built in. A real ThemeStore over a temp MELO_CONFIG_DIR.
class TestThemeBuiltIn : public QObject {
    Q_OBJECT

    QTemporaryDir dir_;
    SidecarService* sidecar_ = nullptr;
    SettingsStore* settings_ = nullptr;
    ThemeStore* store_ = nullptr;
    QString fresh_;

    QString themes() const { return dir_.path() + "/themes"; }
    static QJsonObject read(const QString& path) {
        QFile f(path);
        if (!f.open(QIODevice::ReadOnly)) return {};
        const QByteArray bytes = f.readAll();
        // an export is an archive; read its theme.json
        return ThemeAssets::looksLikeArchive(bytes) ? ThemeAssets::readArchive(bytes).theme
                                                    : QJsonDocument::fromJson(bytes).object();
    }
    static void write(const QString& path, const QJsonObject& o) {
        QFile f(path);
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write(QJsonDocument(o).toJson());
    }
    static QJsonObject theme(const QString& id, const QJsonValue& builtIn) {
        QJsonObject t{{"version", ThemeFormat::kThemeVersion}, {"id", id}, {"name", id},
                      {"palette", QJsonObject{{"window", "#101010"}}}, {"settings", QJsonObject{}}};
        if (!builtIn.isUndefined()) t["builtIn"] = builtIn;
        return t;
    }
    QVariantMap listed(const QString& id) const {
        for (const QVariant& v : store_->themes())
            if (v.toMap().value("id").toString() == id) return v.toMap();
        return {};
    }

private slots:
    // the default theme leads the built-ins; the rest follow by name
    void modernLeadsTheBuiltIns() {
        QStringList ids;
        for (const QVariant& v : store_->themes())
            if (v.toMap().value("builtIn").toBool()) ids << v.toMap().value("id").toString();
        QCOMPARE(ids.value(0), QStringLiteral("modern"));
        QStringList rest = ids.mid(1), sorted = rest;
        sorted.sort();
        QCOMPARE(rest, sorted);
    }

    void initTestCase() {
        QVERIFY(dir_.isValid());
        qputenv("MELO_CONFIG_DIR", dir_.path().toLocal8Bit());
        QVERIFY(QDir().mkpath(themes()));
        write(themes() + "/old.json", theme("old", false));
        write(themes() + "/forged.json", theme("forged", true));
        write(themes() + "/plain.json", theme("plain", QJsonValue::Undefined));
        QJsonObject over = theme("over", QJsonValue::Undefined);
        over["settings"] = QJsonObject{{"windowOverBackground", true}, {"opacity", QJsonObject{{"window", 0.5}}},
                                       {"background", QJsonObject{{"type", "starfield"}, {"opacity", 0.6}}}};
        write(themes() + "/over.json", over);
        QJsonObject stars = theme("stars", QJsonValue::Undefined);
        stars["settings"] = QJsonObject{{"background", QJsonObject{{"type", "starfield"}, {"opacity", 0.35}}}};
        write(themes() + "/stars.json", stars);
        QJsonObject square = theme("square", QJsonValue::Undefined);
        square["settings"] = QJsonObject{{"cornerStyle", "squared"}, {"windowRadius", 0}};
        write(themes() + "/square.json", square);
        QJsonObject round = theme("round", QJsonValue::Undefined);
        round["settings"] = QJsonObject{{"cornerStyle", "rounded"}, {"windowRadius", 8}};
        write(themes() + "/round.json", round);
        sidecar_ = new SidecarService(this);
        settings_ = new SettingsStore(sidecar_, this);
        store_ = new ThemeStore(settings_, this);
        fresh_ = store_->activeId();
        store_->addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
    }

    // the built-ins are the themes shipped beside the QML;
    // a fresh store wears Modern
    void builtInsAreModernAndBundled() {
        QStringList ids;
        for (const QVariant& v : store_->themes())
            if (v.toMap().value("builtIn").toBool()) ids << v.toMap().value("id").toString();
        ids.sort();
        QCOMPARE(ids, shippedThemes({"brutalissimo", "concrete-raw", "gel", "hifi", "modern", "raw", "signal", "swiss"}));
        QCOMPARE(fresh_, QStringLiteral("modern"));
        QCOMPARE(store_->activeId(), QStringLiteral("modern"));
        // a retired id is no theme: not listed, and wearing it changes nothing
        QVERIFY(listed(QStringLiteral("dark-default")).isEmpty());
        store_->setActive(QStringLiteral("dark-default"));
        QCOMPARE(store_->activeId(), QStringLiteral("modern"));
    }

    void listedThemesCarryTheirModifiedDate() {
        for (const QVariant& v : store_->themes()) {
            const QVariantMap theme = v.toMap();
            QVERIFY2(theme.value("modified").toLongLong() > 0, qPrintable(theme.value("id").toString()));
        }
    }

    // a saved activeThemeId naming a retired built-in, read at startup, leaves Modern worn
    void aRetiredIdAtStartupWearsModern() {
        QTemporaryDir dir;
        QVERIFY(dir.isValid());
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        QFile f(dir.path() + "/settings.v2.json");
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write(QJsonDocument(QJsonObject{{"version", 2}, {"ui", QJsonObject{{"activeThemeId", "dark-default"}}}}).toJson());
        f.close();
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        store.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        QVERIFY(settings.loadLocal());
        QCOMPARE(store.activeId(), QStringLiteral("modern"));
        QCOMPARE(store.activeName(), QStringLiteral("Modern"));
        qputenv("MELO_CONFIG_DIR", dir_.path().toLocal8Bit());
    }

    void olderFilesLoadAndLoseIt() {
        for (const char* id : {"old", "forged", "plain"}) {
            const QVariantMap t = listed(QLatin1String(id));
            QVERIFY2(!t.isEmpty(), id);
            QVERIFY2(!t.value("builtIn").toBool(), id);
            const QJsonObject f = read(themes() + "/" + id + ".json");
            QCOMPARE(f["name"].toString(), QLatin1String(id));
            QVERIFY2(!f.contains("builtIn"), id);
        }
    }

    void aForgedOneIsStillAUserTheme() {
        store_->setActive(QStringLiteral("forged"));
        QVERIFY(!store_->activeBuiltIn());
        store_->deleteTheme(QStringLiteral("forged"));
        QCOMPARE(store_->activeId(), QStringLiteral("modern"));   // deleting the worn one wears Modern
        QVERIFY(listed(QStringLiteral("forged")).isEmpty());
        QVERIFY(!QFile::exists(themes() + "/forged.json"));
    }

    void saveAsWritesNone() {
        store_->setActive(QStringLiteral("old"));
        const QString id = store_->saveThemeAs(QStringLiteral("Saved"), {});
        QVERIFY(!id.isEmpty());
        const QJsonObject f = read(themes() + "/" + id + ".json");
        QCOMPARE(f["name"].toString(), QStringLiteral("Saved"));
        QVERIFY(!f.contains("builtIn"));
    }

    void exportsCarryNone() {
        QVERIFY(listed(QStringLiteral("modern")).value("builtIn").toBool());
        QVERIFY(store_->exportTheme(QStringLiteral("modern"), dir_.path() + "/dark-export.melotheme"));
        QVERIFY(!read(dir_.path() + "/dark-export.melotheme").contains("builtIn"));
        // a file from an older melo, with the key, imports as a user theme
        const QString path = dir_.path() + "/old-export.json";
        write(path, theme("exported", true));
        const QString id = store_->importTheme(path);
        QVERIFY(!id.isEmpty());
        QVERIFY(!listed(id).value("builtIn").toBool());
        QVERIFY(!read(themes() + "/" + id + ".json").contains("builtIn"));
    }

    // every built-in exports to a file that imports, system colours and all
    void builtInsRoundTrip() {
        int n = 0;
        for (const QVariant& v : store_->themes()) {
            const QVariantMap t = v.toMap();
            if (!t.value("builtIn").toBool()) continue;
            const QString id = t.value("id").toString();
            const QString path = dir_.path() + "/rt-" + id + ThemeAssets::archiveSuffix();
            QVERIFY2(store_->exportTheme(id, path), qPrintable(id));
            const QJsonObject out = read(path);
            QVERIFY2(!out.isEmpty(), qPrintable(path));
            const QString back = store_->importTheme(path);
            QVERIFY2(!back.isEmpty(), qPrintable(id + ": " + store_->lastError()));
            QCOMPARE(read(themes() + "/" + back + ".json")["palette"], out["palette"]);
            ++n;
        }
        QVERIFY(n >= 2);
    }

    // no theme carries the old ground order once loaded; one that set it keeps its look
    void theGroundOrderIsMigrated() {
        int withBg = 0;
        for (const QVariant& v : store_->themes()) {
            const QString id = v.toMap().value("id").toString();
            const QVariantMap st = store_->themeResolved(id).value("settings").toMap();
            QVERIFY2(!st.contains("windowOverBackground"), qPrintable(id));
            if (st.value("background").toMap().value("type").toString() != QLatin1String("none")) ++withBg;
        }
        QVERIFY(withBg >= 2);   // the two below
        const QVariantMap bg = store_->themeResolved(QStringLiteral("over")).value("settings").toMap().value("background").toMap();
        QCOMPARE(bg.value("type").toString(), QStringLiteral("starfield"));
        QVERIFY(qAbs(bg.value("opacity").toDouble() - 0.3) < 1e-6);
        // a theme with a background and no ground order keeps its opacity
        QCOMPARE(store_->themeResolved(QStringLiteral("stars")).value("settings").toMap()
                     .value("background").toMap().value("opacity").toDouble(), 0.35);
        // worn and saved, the key is gone and the look kept
        store_->setActive(QStringLiteral("over"));
        const QString id = store_->saveThemeAs(QStringLiteral("Over saved"), {});
        const QJsonObject saved = read(themes() + "/" + id + ".json")["settings"].toObject();
        QVERIFY(!saved.contains("windowOverBackground"));
        QVERIFY(qAbs(saved["background"].toObject()["opacity"].toDouble() - 0.3) < 1e-6);
    }

    void aWrongColourIsStillRefused() {
        const QString path = dir_.path() + "/bad.json";
        for (const char* c : {"nope", "system:", "systemaccent:nope"}) {
            QJsonObject t = theme("bad", QJsonValue::Undefined);
            t["palette"] = QJsonObject{{"window", QLatin1String(c)}};
            write(path, t);
            QVERIFY2(store_->importTheme(path).isEmpty(), c);
        }
    }

    void presetsWriteNone() {
        store_->setActive(QStringLiteral("old"));
        const QString path = dir_.path() + "/palette-export.json";
        QVERIFY(store_->exportCurrent(QStringLiteral("palette"), QStringLiteral("P"), path));
        QJsonObject p = read(path);
        QVERIFY(!p.contains("builtIn"));
        // a preset file from an older melo, with the key, imports the same
        p["builtIn"] = true;
        write(path, p);
        const QString id = store_->importPreset(path);
        QVERIFY(!id.isEmpty());
        QVERIFY(!read(dir_.path() + "/presets/palette/" + id + ".json").contains("builtIn"));
    }

    // the file carries the name it was exported under; a failed write says so
    void presetExportNamesAndFails() {
        store_->setActive(QStringLiteral("old"));
        const QString path = dir_.path() + "/named.json";
        QVERIFY(store_->exportCurrent(QStringLiteral("palette"), QStringLiteral("Midnight"), path));
        QCOMPARE(read(path)["name"].toString(), QStringLiteral("Midnight"));
        const QString bad = dir_.path() + "/missing/dir/x.json";
        QVERIFY(!store_->exportCurrent(QStringLiteral("palette"), QStringLiteral("Midnight"), bad));
        QVERIFY(store_->lastError().contains(QStringLiteral("Could not write")));
    }

    // The error look (ErrorPanel) reads on every built-in: its words on the
    // dialog face made opaque, its buttons' words on their faces over it, the
    // Hi-Fi's playing row is a dark lit strip in every preset: its position number reads on it
    void hifiPlayingRowNumberReads() {
        const auto base = [](const QVariant& v, const auto& self) -> QColor {
            if (v.typeId() == QMetaType::QString) return QColor(v.toString());
            const QVariantMap m = v.toMap();
            if (m.contains("layers")) return self(m.value("layers").toList().value(0), self);
            return self(m.value("colour"), self);
        };
        const auto lum = [](const QColor& c) {
            const auto lin = [](double x) { return x <= 0.04045 ? x / 12.92 : std::pow((x + 0.055) / 1.055, 2.4); };
            return lin(c.redF()) * 0.2126 + lin(c.greenF()) * 0.7152 + lin(c.blueF()) * 0.0722;
        };
        const QString was = store_->activeId();
        store_->setActive(QStringLiteral("hifi"));
        int n = 0;
        for (const QVariant& v : store_->colourPresets()) {
            const QVariantMap preset = v.toMap();
            const QString id = preset.value("id").toString(), mode = preset.value("mode").toString();
            for (const char* glass : {"opaque", "frosted"}) {
                store_->setColourMode(mode);
                store_->pickColour(mode, id);
                store_->pickTransparency(QLatin1String(glass));
                const QVariantMap pal = store_->palette();
                const QColor row = base(pal.value("selected@queue"), base);
                const QVariant ink = pal.contains("highlight@queue") ? pal.value("highlight@queue") : pal.value("highlight");
                const double a = lum(base(ink, base)), b = lum(row);
                const double ratio = (std::max(a, b) + 0.05) / (std::min(a, b) + 0.05);
                QVERIFY2(ratio >= 4.5, qPrintable(QStringLiteral("%1 %2: the number is %3:1 on the playing row")
                                                      .arg(id, QLatin1String(glass)).arg(ratio, 0, 'f', 2)));
                ++n;
            }
        }
        QCOMPARE(n, 12);
        store_->setActive(was);
    }

    // main button's on its primary face, the alert glyph in danger.
    void errorLookReadsOnEveryBuiltIn() {
        const auto colourOf = [](const QVariant& v, const auto& self) -> QColor {
            if (v.typeId() == QMetaType::QString) {
                const QString s = v.toString();
                const int colon = s.lastIndexOf(QLatin1Char(':'));
                return QColor(colon >= 0 ? s.mid(colon + 1) : s);
            }
            const QVariantMap m = v.toMap();
            if (m.contains("layers")) return self(m.value("layers").toList().value(0), self);
            return self(m.value("colour"), self);
        };
        const auto lum = [](const QColor& c) {
            const auto lin = [](double x) { return x <= 0.04045 ? x / 12.92 : std::pow((x + 0.055) / 1.055, 2.4); };
            return lin(c.redF()) * 0.2126 + lin(c.greenF()) * 0.7152 + lin(c.blueF()) * 0.0722;
        };
        const auto contrast = [&](const QColor& a, const QColor& b) {
            const double x = lum(a), y = lum(b);
            return (qMax(x, y) + 0.05) / (qMin(x, y) + 0.05);
        };
        const auto over = [](const QColor& top, const QColor& under) {
            const double a = top.alphaF();
            return QColor::fromRgbF(top.redF() * a + under.redF() * (1 - a), top.greenF() * a + under.greenF() * (1 - a),
                                    top.blueF() * a + under.blueF() * (1 - a));
        };
        int checked = 0;
        const auto check = [&](const QString& name) {
            const QVariantMap p = store_->palette();
            QColor face = colourOf(p.value("dialog"), colourOf); face.setAlphaF(1);
            const QColor text = colourOf(p.value("text"), colourOf);
            const QColor button = over(colourOf(p.value("button"), colourOf), face);
            // errorui.js mainInk: words read on a flat primary face (the accent unless set); a
            // picture face keeps textOnPrimary where the theme sets one, else reads on the accent
            const QVariant pf = p.value("primaryFace");
            const bool picture = pf.toMap().contains("layers") && pf.toMap().value("layers").toList().size() > 1;
            const QColor accent = over(colourOf(p.value(p.contains("primaryFace") && !picture ? "primaryFace" : "accent"), colourOf), face);
            // errorui.js inkOn and glyphOn, the rules ErrorPanel draws with
            const QColor white("#ffffff"), dark = QColor::fromRgbF(0.08, 0.08, 0.08);
            const QColor onAccent = contrast(white, accent) >= 4.5 || contrast(white, accent) >= contrast(dark, accent) ? white : dark;
            const QColor danger0 = p.contains("danger") ? colourOf(p.value("danger"), colourOf) : QColor("#e05252");
            QColor danger = danger0;
            const double toward = lum(face) > 0.18 ? 0 : 1;
            for (int i = 1; i <= 10 && contrast(danger, face) < 3; ++i) {
                const double k = i / 10.0;
                danger = QColor::fromRgbF(danger0.redF() + (toward - danger0.redF()) * k,
                                          danger0.greenF() + (toward - danger0.greenF()) * k,
                                          danger0.blueF() + (toward - danger0.blueF()) * k);
            }
            const auto need = [&](const char* what, double v, double min) {
                QVERIFY2(v >= min, qPrintable(QString("%1: %2 %3 < %4").arg(name, what).arg(v, 0, 'f', 2).arg(min)));
            };
            need("text on face", contrast(text, face), 4.5);
            need("text on button", contrast(text, button), 4.5);
            if (!(picture && p.contains("textOnPrimary")))
                need("main button", contrast(onAccent, accent), 4.5);
            need("alert glyph", contrast(danger, face), 3.0);
            ++checked;
        };
        // every built-in, in each of its colour presets under each transparency preset
        for (const QVariant& tv : store_->themes()) {
            const QVariantMap t = tv.toMap();
            if (!t.value("builtIn").toBool()) continue;
            store_->setActive(t.value("id").toString());
            const QString name = t.value("name").toString();
            const QVariantList colours = store_->colourPresets(), glass = store_->transparencyPresets();
            if (colours.isEmpty()) { check(name); continue; }
            for (const QVariant& cv : colours) {
                const QString cid = cv.toMap().value("id").toString(), mode = cv.toMap().value("mode").toString();
                store_->setColourMode(mode == QLatin1String("desktop") ? QStringLiteral("auto") : mode);
                store_->pickColour(mode == QLatin1String("desktop") ? QStringLiteral("dark") : mode, cid);
                QCOMPARE(store_->wornColour(), cid);
                if (glass.isEmpty()) check(name + " " + cid);
                for (const QVariant& gv : glass) {
                    store_->pickTransparency(gv.toMap().value("id").toString());
                    check(name + " " + cid + " " + gv.toMap().value("id").toString());
                }
            }
        }
        store_->setColourMode(QStringLiteral("auto"));
        QVERIFY(checked >= 28);   // Modern 9 x 3 and Hi-Fi
    }

    // themes() is cached: a save and a delete still show in the next read
    void themesListFollowsSaveAndDelete() {
        const int before = store_->themes().size();
        QCOMPARE(store_->themes().size(), before);
        const QString id = store_->saveThemeAs(QStringLiteral("Cached"), {});
        QVERIFY(!id.isEmpty());
        QCOMPARE(store_->themes().size(), before + 1);
        QCOMPARE(listed(id).value("name").toString(), QStringLiteral("Cached"));
        store_->deleteTheme(id);
        QCOMPARE(store_->themes().size(), before);
        QVERIFY(listed(id).isEmpty());
    }

    // The themes shipped in melo-qml/themes are built in, their pictures
    // resolve beside them, and the bar they name is a built-in layout.
    // a built-in's own tints, palette refs and transparency keys are its default presets'
    void ownValuesAreTheDefaultPresets_data() {
        QTest::addColumn<QString>("id");
        for (const QString& id : shippedThemes({"modern", "gel", "hifi", "raw", "swiss", "brutalissimo", "concrete-raw", "signal"})) QTest::newRow(qPrintable(id)) << id;
    }
    void ownValuesAreTheDefaultPresets() {
        QFETCH(QString, id);
        const QJsonObject t = read(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes/") + id + "/theme.json");
        const QJsonObject def = ThemePresets::defaults(t);
        const QJsonObject cp = ThemePresets::findPreset(ThemePresets::colourPresets(t), def.value("colours").toString());
        const QJsonObject tp = ThemePresets::findPreset(ThemePresets::transparencyPresets(t), def.value("transparency").toString());
        QVERIFY(!cp.isEmpty());
        QVERIFY(!tp.isEmpty());
        const QJsonObject worn = ThemePresets::withTransparency(ThemePresets::withColours(t, cp), tp);
        QCOMPARE(worn["tints"], t["tints"]);
        QCOMPARE(worn["palette"], t["palette"]);
        QCOMPARE(worn["scopes"], t["scopes"]);
        for (const QString& k : ThemePresets::transparencyKeys())
            QVERIFY2(worn["settings"].toObject()[k] == t["settings"].toObject()[k], qPrintable(k));
    }
    // Swiss's and Brutalissimo's title words and glyphs follow a tint, never its layers: a textured
    // Paper forced onto every place leaves them one flat colour, readable on the bar
    void titleInksFollowTheirTintWithoutLayers_data() {
        QTest::addColumn<QString>("id");
        QTest::addColumn<QString>("preset");
        for (const QString& id : shippedThemes({"swiss", "brutalissimo"})) {
            const QJsonObject t = read(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes/") + id + "/theme.json");
            for (const QJsonValue& value : ThemePresets::colourPresets(t)) {
                const QString preset = value.toObject()["id"].toString();
                QTest::newRow(qPrintable(id + "/" + preset)) << id << preset;
            }
        }
    }
    void titleInksFollowTheirTintWithoutLayers() {
        QFETCH(QString, id);
        QFETCH(QString, preset);
        const QJsonObject t = read(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes/") + id + "/theme.json");
        QJsonObject worn = ThemePresets::withColours(t, ThemePresets::findPreset(ThemePresets::colourPresets(t), preset));
        const QJsonObject paper{{"apply", "forced"},
                                {"layers", QJsonArray{QJsonObject{{"source", "nebula"}}, QJsonObject{{"source", "dither"}}}}};
        worn = ThemePresets::withColours(worn, QJsonObject{{"tints", QJsonObject{{"ground", paper}, {"ink", paper}}}});
        const QJsonObject flat = ThemeFormat::flattenScopes(worn["palette"].toObject(), worn["scopes"].toObject());
        const QJsonObject drawn = ThemeFormat::resolveTree(flat, ThemeFormat::tintMap(worn["tints"].toArray()));
        const auto colourOf = [](const QJsonValue& v) {
            const QJsonValue c = v.isObject() ? v.toObject()["colour"] : v;
            return QColor(c.toString());
        };
        const auto lum = [](const QColor& c) {
            const auto lin = [](double x) { return x <= 0.04045 ? x / 12.92 : std::pow((x + 0.055) / 1.055, 2.4); };
            return lin(c.redF()) * 0.2126 + lin(c.greenF()) * 0.7152 + lin(c.blueF()) * 0.0722;
        };
        QStringList roles{"textOnTitle", "titleGlyph", "titleGlyphHover", "titleGlyphActive", "close"};
        for (const QString& role : roles) {
            const QJsonValue e = drawn[role];
            QVERIFY2(!(e.isObject() && e.toObject().contains("layers")), qPrintable(role + " took the tint's layers"));
            QVERIFY2(!(e.isObject() && e.toObject()["source"].toString() == QLatin1String("adaptive")), qPrintable(role));
        }
        // the bar's flat colour: its bottom layer when it carries a fill of its own, a see-through
        // one blended over the colour beneath it, as it is drawn
        QJsonValue bar = drawn["title"];
        QColor under = colourOf(bar);
        while (bar.isObject() && bar.toObject().contains("layers")) {
            under = colourOf(bar);
            bar = bar.toObject()["layers"].toArray().at(0);
        }
        QColor barColour = colourOf(bar);
        // a layer stack without a colour of its own sits on its tint's colour
        if (!under.isValid() && bar.isObject()) {
            const QString tintId = bar.toObject()["@tint"].toString();
            for (const QJsonValue& tv : worn["tints"].toArray())
                if (tv.toObject()["id"].toString() == tintId) under = colourOf(tv.toObject()["colour"]);
        }
        if (barColour.alphaF() < 1 && under.isValid()) {
            const double a = barColour.alphaF();
            barColour = QColor::fromRgbF(barColour.redF() * a + under.redF() * (1 - a), barColour.greenF() * a + under.greenF() * (1 - a),
                                         barColour.blueF() * a + under.blueF() * (1 - a));
        }
        const double x = lum(colourOf(drawn["textOnTitle"])), y = lum(barColour);
        const double r = (qMax(x, y) + 0.05) / (qMin(x, y) + 0.05);
        QVERIFY2(r >= 4.5, qPrintable(QStringLiteral("textOnTitle on title: %1").arg(r, 0, 'f', 2)));
        QCOMPARE(drawn["closeHover"].toString(), QStringLiteral("#ff4d4d"));
    }
    // each built-in is what the generators' shared normaliser writes
    void builtInsAreNormalised_data() { ownValuesAreTheDefaultPresets_data(); }
    void builtInsAreNormalised() {
        QFETCH(QString, id);
        QFile f(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes/") + id + "/theme.json");
        QVERIFY(f.open(QIODevice::ReadOnly));
        const QByteArray bytes = f.readAll();
        QStringList problems;
        const QJsonObject t = ThemeFormat::normalisedBuiltIn(QJsonDocument::fromJson(bytes).object(), &problems);
        QVERIFY2(problems.isEmpty(), qPrintable(problems.join("; ")));
        QVERIFY2(QJsonDocument(t).toJson(QJsonDocument::Indented) == bytes, "not as theme-normalise writes it");
    }
    // the looks shipped for the picker are the built-ins' own; when they move, paste the printed table into BuiltInLooks.h
    void shippedLooksMatchTheThemes() {
        const QJsonObject want = QJsonDocument::fromJson(QByteArray(kBuiltInLooks)).object();
        QJsonObject have;
        for (const char* id : {"brutalissimo", "gel", "hifi", "modern"})
            have[QLatin1String(id)] = QJsonObject::fromVariantMap(store_->resolvedLook(QLatin1String(id)));
        if (have != want) qWarning().noquote() << "BuiltInLooks.h:" << QJsonDocument(have).toJson(QJsonDocument::Compact);
        QCOMPARE(have, want);
    }

    // the shelf's square trait (themeprefs.js kindOf) reads themeLook: shipped, worn, resolved and cached
    void shelfSquareTraitReadsThemeLook() {
        QFile src(QStringLiteral(MELO_SOURCE_DIR "/src/qml/components/appearance/themeprefs.js"));
        QVERIFY(src.open(QIODevice::ReadOnly));
        QJSEngine js;
        const QJSValue ok = js.evaluate(QString::fromUtf8(src.readAll()).remove(QStringLiteral(".pragma library")));
        QVERIFY2(!ok.isError(), qPrintable(ok.toString()));
        const auto square = [&](const char* id) {
            const QJSValue look = js.toScriptValue(store_->themeLook(QLatin1String(id)));
            return js.globalObject().property("kindOf").call({look}).property("square").toBool();
        };
        QVERIFY(square("brutalissimo"));
        if (shippedTheme(QStringLiteral("swiss"))) QVERIFY(square("swiss"));
        QVERIFY(square("gel"));
        QVERIFY(!square("hifi"));
        QCOMPARE(store_->activeId(), QStringLiteral("modern"));
        QVERIFY(!square("modern"));
        QVERIFY(square("square"));
        QVERIFY(!square("round"));
        // a second read comes from the look cache
        QVERIFY(square("square"));
        QVERIFY(!square("round"));
    }

    void bundledThemesAreBuiltIn() {
        store_->addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        const QVariantMap hifi = listed(QStringLiteral("hifi"));
        QCOMPARE(hifi.value("name").toString(), QStringLiteral("Hi-Fi"));
        QVERIFY(hifi.value("builtIn").toBool());
        const QJsonObject t = QJsonObject::fromVariantMap(store_->themeResolved(QStringLiteral("hifi")));
        const QString bar = t["settings"].toObject()["barMain"].toString();
        QVERIFY(store_->isBuiltInLayout(bar));
        QCOMPARE(store_->layoutName(bar), QStringLiteral("Hi-Fi — Deck"));
        QVERIFY(!store_->layoutDoc(bar).value("items").toList().isEmpty());
        // every picture the theme names is a file beside it
        int pictures = 0;
        std::function<void(const QJsonValue&)> walk = [&](const QJsonValue& v) {
            if (v.isObject()) for (const QJsonValue& x : v.toObject()) walk(x);
            else if (v.isArray()) for (const QJsonValue& x : v.toArray()) walk(x);
            else if (v.toString().startsWith(QLatin1String("file:"))) {
                ++pictures;
                QVERIFY2(QFileInfo::exists(QUrl(v.toString()).toLocalFile()), qPrintable(v.toString()));
            }
        };
        walk(t);
        QVERIFY(pictures > 20);
        // a second call adds nothing
        const int n = store_->themes().size();
        store_->addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        QCOMPARE(store_->themes().size(), n);
    }
    // Concrete/Raw: Swiss's table, settings and looks, with Raw's accent on the words that
    // act, its underlined links, its words for keys and a bar of words in Swiss's ruled cells
    void concreteRawIsConcreteWithRawsParts() {
        SKIP_UNLESS_SHIPPED("concrete-raw");
        SKIP_UNLESS_SHIPPED("swiss");
        const auto file = [](const QString& t) { return read(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes/") + t + "/theme.json"); };
        const QJsonObject t = file(QStringLiteral("concrete-raw")), c = file(QStringLiteral("swiss"));
        QCOMPARE(t["name"].toString(), QStringLiteral("Concrete/Raw"));
        // settings: Swiss's, but the keys as words and the bar
        const QJsonObject ts = t["settings"].toObject(), cs = c["settings"].toObject();
        // the shared-rule grid, grey art, ruled HOME and capitals come from Swiss; its bar's time at 800
        QJsonObject ramp = cs["typeRamp"].toObject();
        ramp["barTime"] = QJsonObject{{"weight", 800}};
        // and its own title bar and 2 px checkbox ring
        const QJsonObject crossed{{"titleButtons", "text"}, {"toolButtons", "text"}, {"windowButtons", "button"}, {"wordHover", "invert"},
                                  {"barMain", "concrete-raw-bar"}, {"barNp", "concrete-raw-bar"}, {"barMini", "concrete-raw-bar-mini"},
                                  {"typeRamp", ramp}, {"titleButtonSize", 0}, {"checkboxBorder", 2}};
        QCOMPARE(ts["typeRamp"].toObject()["pageTitle"].toObject()["size"].toInt(), 76);
        QStringList keys = ts.keys() + cs.keys();
        keys.removeDuplicates();
        for (const QString& k : keys) {
            // Swiss's edge columns stay Swiss's: its words would stretch the window keys
            if (k == QLatin1String("edgeColumns")) { QVERIFY(!ts.contains(k)); continue; }
            QVERIFY2(ts[k] == (crossed.contains(k) ? crossed[k] : cs[k]), qPrintable(k));
        }
        // palette: Swiss's, but Raw's accent on the words that act and the window keys' ring
        const QStringList accented{"link", "highlight", "scrubber", "graph", "newDot", "lyricCurrent"};
        const QJsonObject tp = t["palette"].toObject(), cp = c["palette"].toObject();
        keys = tp.keys() + cp.keys();
        keys.removeDuplicates();
        for (const QString& k : keys) {
            if (accented.contains(k)) {
                QCOMPARE(tp[k].toObject()["colour"].toString(), QStringLiteral("#0000ee"));
                QCOMPARE(tp[k].toObject()["tint"].toObject()["id"].toString(), QStringLiteral("accent"));
            } else if (!k.startsWith(QLatin1String("titleButtonBorder"))) {
                // Swiss's chosen faces follow its Accent, Ink's colour in Light and Dark: the same colour
                const bool same = tp[k] == cp[k] || (tp[k].isObject() && cp[k].isObject()
                                  && tp[k].toObject()["colour"] == cp[k].toObject()["colour"]);
                QVERIFY2(same, qPrintable(k));
            }
        }
        // Swiss's tints and looks, and Raw's accent in each
        QStringList tints;
        for (const QJsonValue& v : t["tints"].toArray()) tints << v.toObject()["id"].toString();
        QCOMPARE(tints, (QStringList{"ground", "ink", "accent", "title"}));
        const QJsonArray looks = t["presets"].toObject()["colours"].toArray();
        QCOMPARE(looks.size(), 2);
        for (const QJsonValue& v : looks) {
            const QJsonObject p = v.toObject();
            const QJsonObject base = ThemePresets::findPreset(ThemePresets::colourPresets(c), p["id"].toString());
            QVERIFY2(!base.isEmpty(), qPrintable(p["id"].toString()));
            QCOMPARE(p["tints"].toObject()["ground"], base["tints"].toObject()["ground"]);
            QCOMPARE(p["tints"].toObject()["ink"], base["tints"].toObject()["ink"]);
            QCOMPARE(p["tints"].toObject()["accent"].toString(),
                     p["id"].toString() == QLatin1String("light") ? QStringLiteral("#0000ee") : QStringLiteral("#ffd400"));
        }
        // Swiss's scopes stay; Raw's links join them
        const QJsonObject sc = t["scopes"].toObject(), cc = c["scopes"].toObject();
        for (auto it = cc.constBegin(); it != cc.constEnd(); ++it)
            for (const QString& k : it.value().toObject().keys()) {
                // a card's faces are plain: their rule is the merged ::edge, not a masked layer
                if (it.key() == QLatin1String("card") && (k == QLatin1String("card") || k == QLatin1String("cardSelected") || k == QLatin1String("hover"))) {
                    QVERIFY2(sc["card"].toObject()[k] == tp[k == QLatin1String("hover") ? QStringLiteral("cardHover") : k], qPrintable("card/" + k));
                    continue;
                }
                // the title keys are Raw's links, checked below; page titles are Swiss's palettes' own
                if (it.key().startsWith(QLatin1String("title.")) || it.key() == QLatin1String("pageTitle")) continue;
                QVERIFY2(sc[it.key()].toObject()[k] == it.value().toObject()[k], qPrintable(it.key() + "/" + k));
            }
        const auto at = [&](const QString& scope, const QString& role) { return sc[scope].toObject()[role].toObject(); };
        for (const auto& [scope, role] : {std::pair{"card", "text"}, {"bar.title", "text"}, {"player", "control"},
                                          {"home.layout", "textDim"}, {"home.refresh", "textDim"}, {"search.filters", "textDim"}}) {
            QVERIFY2(at(scope, role)["colour"].toString() == QLatin1String("#0000ee"), scope);
            QVERIFY2(at(scope, role)["effect"].toObject()["kind"].toString() == QLatin1String("underline"), scope);
        }
        for (const char* scope : {"title.search", "title.settings", "title.pin"}) {
            QVERIFY2(at(scope, "titleGlyph")["colour"].toString() == QLatin1String("#f2f2f2"), scope);
            QVERIFY2(at(scope, "titleGlyph")["effect"].toObject()["kind"].toString() == QLatin1String("underline"), scope);
        }
        // the chosen layout word is plain ink
        QCOMPARE(at("home.layout", "highlight")["colour"].toString(), QStringLiteral("#0a0a0a"));
        QVERIFY(!at("home.layout", "highlight").contains("effect"));
        // the bar: Swiss's ruled cells, each key its word in its own cell
        const QJsonObject doc = t["bars"].toObject()["concrete-raw-bar"].toObject()["doc"].toObject();
        QCOMPARE(doc["height"].toInt(), 65);
        QStringList words;
        std::function<void(const QJsonObject&, const QJsonObject&)> walk = [&](const QJsonObject& it, const QJsonObject& parent) {
            const QString type = it["type"].toString();
            if (QStringList{"prev", "play", "next", "button"}.contains(type)) {
                QVERIFY2(it["show"].toString() == QLatin1String("word"), qPrintable(type));
                QVERIFY2(parent["look"].toString() == QLatin1String("card"), qPrintable(type));
                words << (type == QLatin1String("button") ? it["id"].toString() : type);
            }
            for (const QJsonValue& v : it["items"].toArray()) walk(v.toObject(), it);
        };
        walk(doc, {});
        QCOMPARE(words, (QStringList{"prev", "play", "next", "radio", "eq", "queue", "vis", "mini"}));
    }
    // Concrete/Raw: in each look, the words on every inverted face, the links and the title
    // bar's words read at 4.5:1 or more
    void concreteRawWordsReadOnTheirFaces_data() {
        QTest::addColumn<QString>("look");
        QTest::newRow("light") << "light";
        QTest::newRow("dark") << "dark";
    }
    void concreteRawWordsReadOnTheirFaces() {
        QFETCH(QString, look);
        SKIP_UNLESS_SHIPPED("concrete-raw");
        const QJsonObject t = read(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes/concrete-raw/theme.json"));
        const QJsonObject worn = ThemePresets::withColours(t, ThemePresets::findPreset(ThemePresets::colourPresets(t), look));
        const QJsonObject p = worn["palette"].toObject(), sc = worn["scopes"].toObject();
        const auto colourOf = [&](const QString& key) {
            const int a = key.indexOf(QLatin1Char('@'));
            const QString role = a < 0 ? key : key.left(a), scope = a < 0 ? QString() : key.mid(a + 1);
            QJsonValue v = sc[scope].toObject().contains(role) ? sc[scope].toObject()[role] : p[role];
            while (v.isObject() && v.toObject().contains("layers")) v = v.toObject()["layers"].toArray().at(0);
            return QColor(v.isObject() ? v.toObject()["colour"].toString() : v.toString());
        };
        const auto lum = [](const QColor& c) {
            const auto lin = [](double x) { return x <= 0.04045 ? x / 12.92 : std::pow((x + 0.055) / 1.055, 2.4); };
            return lin(c.redF()) * 0.2126 + lin(c.greenF()) * 0.7152 + lin(c.blueF()) * 0.0722;
        };
        const QList<std::pair<const char*, const char*>> pairs{
            {"textOnActive", "buttonActive"}, {"textOnActive", "tabFaceActive"}, {"textOnActive", "iconFaceActive"},
            {"textOnAccent", "accent"}, {"textOnPrimary", "primaryFace"}, {"checkMark", "checkBoxOn"},
            {"textOnSelected", "selected"}, {"textDimOnSelected", "selected"}, {"highlight@row", "selected"},
            {"textOnSelected@card", "cardSelected"}, {"textDimOnSelected@card", "cardSelected"}, {"badgeInk", "badge"},
            {"text@toast", "toast"}, {"textDim@toast", "toast"}, {"text@tooltip", "tooltip"}, {"textDim@tooltip", "tooltip"},
            {"textOnTitle", "title"}, {"titleGlyph@title.search", "title"}, {"textOnTitle@title.account", "title"},
            {"link", "window"}, {"text@card", "card@card"}, {"text@card", "hover@card"}, {"text@bar.title", "card"},
            {"control@player", "card"}, {"textDim@home.refresh", "window"}};
        for (const auto& [ink, face] : pairs) {
            const double x = lum(colourOf(ink)), y = lum(colourOf(face));
            const double r = (qMax(x, y) + 0.05) / (qMin(x, y) + 0.05);
            QVERIFY2(r >= 4.5, qPrintable(QStringLiteral("%1 on %2: %3").arg(ink, face).arg(r, 0, 'f', 2)));
        }
    }
    // A cross is its base's table with the other's parts: every setting the base writes, but
    // the crossed ones; its tints and presets; then each crossed part, drawn in the default look
    void crossesCarryTheirParts_data() {
        QTest::addColumn<QString>("id");
        QTest::addColumn<QString>("base");
        QTest::addColumn<QJsonObject>("settings");
        QTest::addColumn<QJsonObject>("parts");
        const QJsonObject rules{{"windowBorderWidth", 5}, {"rowEdgeWidth", 2}, {"checkboxBorder", 2}, {"checkWeight", 3},
                                {"sliderTrackHeight", 10}, {"sliderKnobSize", 14}, {"volumeTrackHeight", 10}};
        QJsonObject rawConcrete = rules;
        rawConcrete["barMain"] = "brutalissimo-bar"; rawConcrete["barNp"] = "brutalissimo-bar"; rawConcrete["barMini"] = "brutalissimo-bar";
        rawConcrete["windowButtons"] = "text";
        // rows of words a line and a half; as much air under the tabs as over them
        rawConcrete["underTabs"] = 6; rawConcrete["tabHeight"] = 18; rawConcrete["buttonHeight"] = 18; rawConcrete["wordRow"] = 18;
        // chosen and playing in bold ink on the paper
        rawConcrete["selectedWeight"] = "bold";
        // Raw's 1 px rules and frame
        rawConcrete["windowBorderWidth"] = 1;
        rawConcrete["rowEdgeWidth"] = 1;
        rawConcrete["checkWeight"] = 2;
        // controls as words
        rawConcrete["toggles"] = "bracket"; rawConcrete["pushButtons"] = "link"; rawConcrete["selects"] = "word";
        rawConcrete["menuRows"] = "list"; rawConcrete["menuRules"] = false; rawConcrete["searchFields"] = "bare";
        rawConcrete["badgePlace"] = "caption"; rawConcrete["npText"] = "plate";
        rawConcrete["hoverStyle"] = "marker"; rawConcrete["hoverMarker"] = ">";
        rawConcrete["toastFade"] = false; rawConcrete["volumeToast"] = "meter";
        rawConcrete["motion"] = QJsonObject{{"fade", "cut"}};
        // chips and sort keys as words between | rules, as its tabs; the head's ink on one line each side;
        // Subscriptions and channels: square ruled pictures, ruled headings, a typed * and spinner
        rawConcrete["chips"] = "underline"; rawConcrete["chipSeparator"] = "|"; rawConcrete["textAxis"] = 8;
        rawConcrete["avatarShape"] = "square"; rawConcrete["channelEdge"] = 1;
        rawConcrete["headingRule"] = 1; rawConcrete["newMark"] = "star"; rawConcrete["spinner"] = "text";
        // ticks and meters: a picture box, no knobs
        rawConcrete["checkboxBorder"] = 0; rawConcrete["scrubberKnobSize"] = 0; rawConcrete["volumeKnobSize"] = 0;
        rawConcrete["volumeTrackHeight"] = 14; rawConcrete["glyphs"] = QJsonObject{{"checkBox", QJsonObject{{"image", "pictures/check.png"}, {"tint", true}}}};
        // every sign and glyph in plain characters (the glyphs: crossesCarryTheirParts)
        rawConcrete["marks"] = QJsonObject{{"caret", "v"}, {"open", "v"}, {"closed", ">"}, {"forward", ">"}, {"back", "<"}, {"check", "x"},
                                           {"undo", "<-"}, {"redo", "->"}, {"more", "..."}, {"shown", "[x]"}, {"hidden", "[ ]"},
                                           {"ascending", "^"}, {"descending", "v"}};
        rawConcrete["windowButtonWords"] = QJsonObject{{"minimize", "[_]"}, {"maximize", "[^]"}, {"restore", "[=]"}, {"close", "[x]"}};
        QTest::newRow("brutalissimo") << "brutalissimo" << "raw" << rawConcrete
            << QJsonObject{{"/palette/title", "#0a0a0a"}, {"/palette/cardSelected", "#ffffff"},
                           {"/palette/selected", "#ffffff"}, {"/palette/textOnSelected", "#000000"},
                           {"/palette/scrubberTrack/layers/1/params/drive/effect", "cells"},
                           {"/palette/volumeTrack/layers/1/params/src", "pictures/volume.png"},
                           {"/scopes/title.search/titleGlyph/effect/kind", "underline"},
                           {"/scopes/card/textOnSelected", "#000000"}, {"/palette/accent", "#0000ee"},
                           {"/palette/tabFaceActive", "#ffffff"}, {"/bars/brutalissimo-bar/doc/height", 58},
                           {"/palette/mark", "#00000000"}};
        QTest::newRow("concrete-raw") << "concrete-raw" << "swiss"
            << QJsonObject{{"titleButtons", "text"}, {"toolButtons", "text"}, {"windowButtons", "button"}, {"wordHover", "invert"},
                           {"barMain", "concrete-raw-bar"}, {"barNp", "concrete-raw-bar"}, {"barMini", "concrete-raw-bar-mini"},
                           {"edgeMerge", true}, {"cardGap", 0}, {"pageTitle", QJsonObject{{"fit", "caps"}, {"gap", 3}}}, {"windowHeading", QJsonObject{{"fit", "caps"}, {"gap", 3}}}, {"capCentre", true}, {"textAxis", 8},
                           {"badgePlace", "left"}, {"badgeInset", 0}, {"pageHeaderRule", 3}, {"headerGrid", true},
                           {"titleButtonSize", 0}, {"checkboxBorder", 2}}
            << QJsonObject{{"/palette/link", "#0000ee"}, {"/palette/scrubber", "#0000ee"}, {"/palette/accent", "#0a0a0a"},
                           {"/scopes/card/text/effect/kind", "underline"}, {"/scopes/card/textOnSelected", "#f2f2f2"},
                           {"/scopes/bar.title/text/colour", "#0000ee"}, {"/bars/concrete-raw-bar/doc/height", 65},
                           {"/palette/card::edge/width", 3}};
    }
    void crossesCarryTheirParts() {
        QFETCH(QString, id);
        QFETCH(QString, base);
        QFETCH(QJsonObject, settings);
        QFETCH(QJsonObject, parts);
        if (!shippedTheme(id) || !shippedTheme(base)) QSKIP("a cross or its base is not in this tree");
        const auto file = [](const QString& t) { return read(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes/") + t + "/theme.json"); };
        const QJsonObject t = file(id), b = file(base);
        QCOMPARE(t["id"].toString(), id);
        if (id == QLatin1String("brutalissimo")) {
            // Its card frames use Raw's one-pixel default; a width here makes a random state thicker.
            const QJsonObject palette = t["palette"].toObject();
            for (const char* key : {"card::edge", "cardArt::edge", "cardHover::edge", "cardSelected::edge"})
                QVERIFY2(!palette[key].toObject().contains("width"), key);
        }
        const QJsonObject ts = t["settings"].toObject(), bs = b["settings"].toObject();
        QStringList keys = ts.keys() + bs.keys();
        keys.removeDuplicates();
        for (const QString& k : keys) {
            if (k == QLatin1String("insets")) continue;
            // Concrete/Raw's type ramp is its own (concreteRawIsConcreteWithRawsParts)
            if (id == QLatin1String("concrete-raw") && k == QLatin1String("typeRamp")) continue;
            // and its edge columns are Swiss's alone
            if (id == QLatin1String("concrete-raw") && k == QLatin1String("edgeColumns")) { QVERIFY(!ts.contains(k)); continue; }
            // Brutalissimo draws every glyph as characters, its check box as Raw's picture
            if (id == QLatin1String("brutalissimo") && k == QLatin1String("glyphs")) {
                const QJsonObject g = ts[k].toObject();
                QCOMPARE(g["checkBox"], settings[k].toObject()["checkBox"]);
                for (auto it = g.constBegin(); it != g.constEnd(); ++it)
                    if (it.key() != QLatin1String("checkBox")) QVERIFY2(it.value().toObject()["text"].isString(), qPrintable(it.key()));
                QVERIFY(g.size() > 40);
                continue;
            }
            const QJsonValue want = settings.contains(k) ? settings[k] : bs[k];
            QVERIFY2(ts[k] == want, qPrintable(k));
        }
        // every look the base has, and the base's tints
        QStringList looks, baseLooks, tints;
        // Light and Dark: the shipped themes' colour schemes are their own
        const auto lightDark = [](const QString& l) { return l == QLatin1String("light") || l == QLatin1String("dark"); };
        for (const QJsonValue& p : t["presets"].toObject()["colours"].toArray()) if (lightDark(p.toObject()["id"].toString())) looks << p.toObject()["id"].toString();
        for (const QJsonValue& p : b["presets"].toObject()["colours"].toArray()) if (lightDark(p.toObject()["id"].toString())) baseLooks << p.toObject()["id"].toString();
        QCOMPARE(looks, baseLooks);
        for (const QJsonValue& v : t["tints"].toArray()) tints << v.toObject()["id"].toString();
        for (const QJsonValue& v : b["tints"].toArray()) QVERIFY2(tints.contains(v.toObject()["id"].toString()), qPrintable(id));
        for (auto it = parts.constBegin(); it != parts.constEnd(); ++it) {
            QJsonValue v = t;
            for (const QString& step : it.key().split(QLatin1Char('/'), Qt::SkipEmptyParts))
                v = v.isArray() ? v.toArray().at(step.toInt()) : v.toObject().value(step);
            // a slot is drawn as its colour
            if (v.isObject() && v.toObject().contains("colour")) v = v.toObject()["colour"];
            QVERIFY2(v == it.value(), qPrintable(it.key() + QStringLiteral(" = ") + QString::fromUtf8(QJsonDocument(QJsonArray{v}).toJson(QJsonDocument::Compact))));
        }
    }
    // Signal is Raw's table in a 5 px hazard frame with framed keys and its own ruled bar, its on and playing in
    // yellow with black words; in both looks every colour it draws is grey or that yellow
    void signalIsRawInYellow() {
        SKIP_UNLESS_SHIPPED("signal");
        const auto file = [](const QString& t) { return read(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes/") + t + "/theme.json"); };
        const QJsonObject t = file(QStringLiteral("signal")), b = file(QStringLiteral("raw"));
        QCOMPARE(t["id"].toString(), QStringLiteral("signal"));
        const QJsonObject crossed{{"edgeMerge", true}, {"overflowEdge", "cut"}, {"windowBorderWidth", 5}, {"rowEdgeWidth", 2}, {"checkboxBorder", 2}, {"checkWeight", 3},
                                  {"sliderTrackHeight", 10}, {"sliderKnobSize", 14}, {"volumeTrackHeight", 10},
                                  {"viewTabs", "button"}, {"chips", "button"}, {"pageTabs", "button"},
                                  {"tabSeparator", "/"}, {"chipSeparator", "/"}, {"tabGap", 8},
                                  {"barMain", "signal-bar"}, {"barNp", "signal-bar"}, {"barMini", "signal-bar-mini"},
                                  {"windowButtons", "button"}, {"tabHeight", 26}, {"menuRowHeight", 28}, {"underTabs", 6}};
        // framed window keys, not Raw's bracketed words
        QVERIFY(!t["settings"].toObject().contains("windowButtonWords"));
        const QJsonObject ts = t["settings"].toObject(), bs = b["settings"].toObject();
        QStringList keys = ts.keys() + bs.keys();
        keys.removeDuplicates();
        for (const QString& k : keys) {
            if (k == QLatin1String("insets") || k == QLatin1String("windowButtonWords")) continue;
            QVERIFY2(ts[k] == (crossed.contains(k) ? crossed[k] : bs[k]), qPrintable(k));
        }
        QCOMPARE(ts["font"].toString(), QStringLiteral("Liberation Mono"));
        QCOMPARE(ts["toolButtons"].toString(), QStringLiteral("text"));
        const QJsonObject parts{{"/palette/accent", "#ffd400"}, {"/palette/cardSelected", "#ffd400"},
                                {"/palette/selected", "#ffd400"}, {"/palette/buttonActive", "#ffd400"},
                                {"/palette/tabFaceActive", "#ffd400"}, {"/palette/textOnSelected", "#000000"},
                                {"/palette/textOnActive", "#000000"}, {"/palette/scrubber", "#ffd400"},
                                {"/palette/title", "#0a0a0a"}, {"/palette/titleGlyph", "#ffd400"},
                                {"/palette/link", "#000000"}, {"/palette/card::edge/width", 2},
                                {"/palette/scrubberTrack/layers/1/maskDist", 3},
                                {"/scopes/title.search/titleGlyph/effect/kind", "underline"},
                                {"/scopes/card/text/effect/kind", "underline"}, {"/scopes/card/textOnSelected", "#000000"},
                                {"/scopes/toast/text", "#000000"}, {"/bars/signal-bar/doc/height", 65}};
        for (auto it = parts.constBegin(); it != parts.constEnd(); ++it) {
            QJsonValue v = t;
            for (const QString& step : it.key().split(QLatin1Char('/'), Qt::SkipEmptyParts))
                v = v.isArray() ? v.toArray().at(step.toInt()) : v.toObject().value(step);
            if (v.isObject() && v.toObject().contains("colour")) v = v.toObject()["colour"];
            QVERIFY2(v == it.value(), qPrintable(it.key()));
        }
        // the one colour: grey, or the yellow's hue; danger is a warning, not an accent
        const auto own = [](const QColor& c) {
            const int s = c.hsvSaturation(), h = c.hsvHue();
            return c.alpha() == 0 || s < 8 || (h >= 48 && h <= 52);
        };
        std::function<void(const QString&, const QVariant&)> walk = [&](const QString& at, const QVariant& v) {
            if (v.typeId() == QMetaType::QString) {
                const QColor c(v.toString());
                if (c.isValid()) QVERIFY2(own(c), qPrintable(at + " " + v.toString()));
            } else if (v.typeId() == QMetaType::QVariantMap) {
                const QVariantMap m = v.toMap();
                for (auto it = m.constBegin(); it != m.constEnd(); ++it)
                    if (it.key() != QLatin1String("tint")) walk(at + "/" + it.key(), it.value());
            } else if (v.typeId() == QMetaType::QVariantList) {
                const QVariantList l = v.toList();
                for (int i = 0; i < l.size(); ++i) walk(at + "/" + QString::number(i), l[i]);
            }
        };
        SKIP_UNLESS_SHIPPED("signal");
        store_->setActive(QStringLiteral("signal"));
        int looks = 0;
        for (const QVariant& cv : store_->colourPresets()) {
            const QString cid = cv.toMap().value("id").toString();
            store_->setColourMode(cid);
            store_->pickColour(cid, cid);
            QCOMPARE(store_->wornColour(), cid);
            QVariantMap p = store_->palette();
            p.remove(QStringLiteral("danger"));
            walk(cid, p);
            ++looks;
        }
        store_->setColourMode(QStringLiteral("auto"));
        QCOMPARE(looks, 2);
    }
    // Take > Colours from one built-in onto another: every line the palette draws is the
    // taken theme's, and no setting the wearer keeps holds a colour of its own
    void takenColoursDrawEveryEdge_data() {
        QTest::addColumn<QString>("wearer");
        QTest::addColumn<QString>("source");
        const QStringList ids = shippedThemes({"brutalissimo", "concrete-raw", "gel", "hifi", "modern", "raw", "signal", "swiss"});
        for (const QString& w : ids)
            for (const QString& s : ids)
                if (w != s) QTest::newRow(qPrintable(w + QStringLiteral("<") + s)) << w << s;
    }
    void takenColoursDrawEveryEdge() {
        QFETCH(QString, wearer);
        QFETCH(QString, source);
        store_->setActive(wearer);
        store_->discard();
        const QVariantMap theirs = store_->themePalette(source);
        store_->endTakeParts(true, source, {QStringLiteral("palette")});
        const QVariantMap took = store_->palette();
        int lines = 0;
        for (const QString& k : ThemeFormat::legacyRoles()) {
            if (ThemeFormat::roleType(k) != QLatin1String("line")) continue;
            ++lines;
            QVERIFY2(took.value(k) == theirs.value(k), qPrintable(k));
        }
        QVERIFY(lines > 5);
        for (auto it = theirs.constBegin(); it != theirs.constEnd(); ++it)
            if (it.key().contains(QLatin1String("::"))) QVERIFY2(took.value(it.key()) == it.value(), qPrintable(it.key()));
        for (auto it = took.constBegin(); it != took.constEnd(); ++it)
            if (it.key().contains(QLatin1String("::"))) QVERIFY2(theirs.contains(it.key()), qPrintable(it.key()));
        const QRegularExpression hex(QStringLiteral("^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$"));
        QStringList own;
        std::function<void(const QString&, const QVariant&)> walk = [&](const QString& at, const QVariant& v) {
            if (v.typeId() == QMetaType::QVariantMap) {
                const QVariantMap m = v.toMap();
                for (auto it = m.constBegin(); it != m.constEnd(); ++it) walk(at + QLatin1Char('/') + it.key(), it.value());
            } else if (v.typeId() == QMetaType::QVariantList) {
                const QVariantList l = v.toList();
                for (int i = 0; i < l.size(); ++i) walk(at + QLatin1Char('/') + QString::number(i), l[i]);
            } else if (hex.match(v.toString()).hasMatch()) {
                own << at + QLatin1Char('=') + v.toString();
            }
        };
        for (const char* k : kAppearanceKeys) walk(QLatin1String(k), store_->drawnSetting(QLatin1String(k)));
        QVERIFY2(own.isEmpty(), qPrintable(own.join(QLatin1Char(' '))));
        // the frame's bands name roles the taken palette sets
        for (const QVariant& b : store_->drawnSetting(QStringLiteral("windowFrame")).toMap().value("bands").toList())
            QVERIFY(!b.toMap().value("role").toString().isEmpty());
        store_->setActive(QStringLiteral("modern"));
    }
    // A Gel look other than Aqua draws nothing in Aqua's cyan: no tinted colour above near-black
    // at 180-215 degrees
    void gelLooksDrawTheirOwnHue() {
        store_->setActive(QStringLiteral("gel"));
        const QRegularExpression hex(QStringLiteral("^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$"));
        const auto cyan = [](double h) { return h >= 180 && h <= 215; };
        int looks = 0;
        for (const QVariant& v : store_->colourPresets()) {
            const QVariantMap p = v.toMap();
            const QString id = p.value("id").toString(), mode = p.value("mode").toString();
            store_->setColourMode(mode);
            store_->pickColour(mode, id);
            QCOMPARE(store_->wornColour(), id);
            const QVariantMap pal = store_->palette();
            if (id.startsWith(QLatin1String("aqua"))) continue;   // Aqua's own cyan
            ++looks;
            QStringList stray;
            std::function<void(const QString&, const QVariant&)> walk = [&](const QString& at, const QVariant& x) {
                if (x.typeId() == QMetaType::QVariantMap) {
                    const QVariantMap m = x.toMap();
                    for (auto it = m.constBegin(); it != m.constEnd(); ++it) walk(at + QLatin1Char('/') + it.key(), it.value());
                } else if (x.typeId() == QMetaType::QVariantList) {
                    const QVariantList l = x.toList();
                    for (int i = 0; i < l.size(); ++i) walk(at + QLatin1Char('/') + QString::number(i), l[i]);
                } else if (hex.match(x.toString()).hasMatch()) {
                    const ThemeFormat::Lch c = ThemeFormat::lchOf(ThemeFormat::parseHex(x.toString()));
                    if (c.L >= 0.2 && c.C >= 0.01 && cyan(c.h)) stray << at + QLatin1Char('=') + x.toString();
                }
            };
            for (auto it = pal.constBegin(); it != pal.constEnd(); ++it) walk(it.key(), it.value());
            QVERIFY2(stray.isEmpty(), qPrintable(id + QStringLiteral(": ") + stray.join(QLatin1Char(' '))));
        }
        QVERIFY(looks >= 9);
        store_->setColourMode(QStringLiteral("auto"));
        store_->setActive(QStringLiteral("modern"));
    }

    // extras/themes/swiss imports cleanly as a user theme with its bars
    void extrasSwissImportsCleanly() {
        const QString id = store_->importTheme(QStringLiteral(MELO_SOURCE_DIR "/extras/themes/swiss/theme.json"));
        QVERIFY2(!id.isEmpty(), qPrintable(store_->lastError()));
        QCOMPARE(listed(id).value("name").toString(), QStringLiteral("Swiss"));
        QVERIFY(!listed(id).value("builtIn").toBool());
        store_->setActive(id);
        QCOMPARE(store_->activeId(), id);
        QCOMPARE(store_->settings().value("font").toString(), QStringLiteral("Inter Display"));
        store_->deleteTheme(id);
        QCOMPARE(store_->activeId(), QStringLiteral("modern"));
    }
};

QTEST_MAIN(TestThemeBuiltIn)
#include "tst_themebuiltin.moc"
