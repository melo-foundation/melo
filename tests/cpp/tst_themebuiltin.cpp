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
        sidecar_ = new SidecarService(this);
        settings_ = new SettingsStore(sidecar_, this);
        store_ = new ThemeStore(settings_, this);
        fresh_ = store_->activeId();
        store_->addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
    }

    // the built-ins are the themes shipped beside the QML, Modern, Hi-Fi, Gel, Raw and Concrete; a fresh store wears Modern
    void builtInsAreModernAndBundled() {
        QStringList ids;
        for (const QVariant& v : store_->themes())
            if (v.toMap().value("builtIn").toBool()) ids << v.toMap().value("id").toString();
        ids.sort();
        QCOMPARE(ids, (QStringList{"concrete", "gel", "hifi", "modern", "raw"}));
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

    // main button's on the accent, the alert glyph in danger.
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
            const QColor accent = over(colourOf(p.value("accent"), colourOf), face);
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
        for (const char* id : {"modern", "gel", "hifi"}) QTest::newRow(id) << QString::fromLatin1(id);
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
        for (const char* id : {"concrete", "gel", "hifi", "modern", "raw"})
            have[QLatin1String(id)] = QJsonObject::fromVariantMap(store_->resolvedLook(QLatin1String(id)));
        if (have != want) qWarning().noquote() << "BuiltInLooks.h:" << QJsonDocument(have).toJson(QJsonDocument::Compact);
        QCOMPARE(have, want);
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
    // Take > Colours from one built-in onto another: every line the palette draws is the
    // taken theme's, and no setting the wearer keeps holds a colour of its own
    void takenColoursDrawEveryEdge_data() {
        QTest::addColumn<QString>("wearer");
        QTest::addColumn<QString>("source");
        const QStringList ids{"concrete", "gel", "hifi", "modern", "raw"};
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
};

QTEST_MAIN(TestThemeBuiltIn)
#include "tst_themebuiltin.moc"
