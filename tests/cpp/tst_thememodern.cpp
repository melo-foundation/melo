#include <QtTest>
#include <QColor>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QGuiApplication>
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
    static void copyInto(const QString& from, const QString& toDir) {
        QDir().mkpath(toDir);
        QFile::copy(from, toDir + u'/' + QFileInfo(from).fileName());
    }

private slots:
    void initTestCase() {
        QVERIFY(dir_.isValid());
        qputenv("MELO_CONFIG_DIR", dir_.path().toLocal8Bit());
        // Gel's source: the user's Translucent Aqua as a user theme, and its bar layout
        copyInto(QStringLiteral(MELO_SOURCE_DIR "/tests/cpp/data/gel/custom-translucent-aqua.json"), dir_.path() + "/themes");
        copyInto(QStringLiteral(MELO_SOURCE_DIR "/tests/cpp/data/gel/layout-1789920221837.json"), dir_.path() + "/presets/layout");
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
    void everyLegacyLookIsReproduced() {
        QFETCH(QString, colours);
        QFETCH(QString, transparency);
        QFETCH(QString, mode);
        const QJsonObject old = legacy(QString::fromLatin1(QTest::currentDataTag()));
        QVERIFY(!old.isEmpty());
        QVariantMap listed;
        for (const QVariant& v : store_->themes())
            if (v.toMap().value("id").toString() == QLatin1String("modern")) listed = v.toMap();
        QCOMPARE(listed.value("name").toString(), QStringLiteral("Modern"));
        QVERIFY(listed.value("builtIn").toBool());
        QFile f(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes/modern/theme.json"));
        QVERIFY(f.open(QIODevice::ReadOnly));
        const QJsonObject modern = QJsonDocument::fromJson(f.readAll()).object();
        QVERIFY(!ThemePresets::findPreset(ThemePresets::colourPresets(modern), colours).isEmpty());
        QVERIFY(!ThemePresets::findPreset(ThemePresets::transparencyPresets(modern), transparency).isEmpty());
        const QJsonObject worn = ThemePresets::wear(modern, colours, transparency, mode);

        const QVariantMap want = drawn(old);
        QVariantMap got = drawn(worn);
        // a light look's knob gained its ring: modernLightKnobsHaveARing
        if (mode == QLatin1String("light")) QVERIFY(!want.contains("sliderKnob") && got.remove("sliderKnob") == 1);
        QStringList keys = want.keys() + got.keys();
        keys.removeDuplicates();
        for (const QString& k : keys) {
            QVERIFY2(want.contains(k) && got.contains(k), qPrintable(k + QStringLiteral(": only on one side")));
            QVERIFY2(hexOf(want[k]) == hexOf(got[k]),
                     qPrintable(QStringLiteral("%1: %2, worn %3").arg(k, hexOf(want[k]), hexOf(got[k]))));
        }
        QCOMPARE(got["text"].toMap().value("effect"), want["text"].toMap().value("effect"));

        const QJsonObject os = old["settings"].toObject(), ws = worn["settings"].toObject();
        const double level = os["opacity"].toObject()["window"].toDouble();
        const double amount = transparency == QLatin1String("frosted") ? (1 - level) / (1 - 0.35)
                            : transparency == QLatin1String("clear")   ? (1 - level) / (1 - 0.75)
                                                                       : 1.0;
        const QJsonObject wantOp = os["opacity"].toObject();
        const QJsonObject gotOp = ThemePresets::drawnTransparency(ws, amount, true).opacity;
        QCOMPARE(gotOp.keys(), wantOp.keys());
        for (const QString& k : wantOp.keys())
            QVERIFY2(std::abs(gotOp[k].toDouble() - wantOp[k].toDouble()) < 1e-6,
                     qPrintable(QStringLiteral("opacity %1: %2, worn %3").arg(k).arg(wantOp[k].toDouble()).arg(gotOp[k].toDouble())));
        QCOMPARE(ws["fontWeight"].toInt(), os["fontWeight"].toInt());
    }

    // Hi-Fi's default preset is the file as it was: Amber on the Display tint
    void hifiAmberIsToday() {
        const QJsonObject hifi = bundled(QStringLiteral("hifi"));
        QStringList ids;
        for (const QJsonValue& v : ThemePresets::colourPresets(hifi)) {
            ids << v.toObject()["id"].toString();
            QCOMPARE(v.toObject()["mode"].toString(), QStringLiteral("dark"));
        }
        QCOMPARE(ids, (QStringList{"amber", "blue-vfd", "green-vfd"}));
        QCOMPARE(ThemePresets::defaults(hifi)["colours"].toString(), QStringLiteral("amber"));
        QVERIFY(ThemePresets::transparencyPresets(hifi).isEmpty());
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
        QCOMPARE(hexOf(amber["vfdInk"]), QStringLiteral("#ffffb444"));

        // through a real store: bundled Hi-Fi at Amber draws what the file before it drew
        store_->setActive(QStringLiteral("hifi-today"));
        QCOMPARE(store_->activeId(), QStringLiteral("hifi-today"));
        const QString todayDir = dir_.path() + "/themes/hifi-today", nowDir = QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes/hifi");
        const QVariantMap wantPal = store_->palette(), wantSet = store_->settings();
        const QVariantMap wantBar = store_->layoutDoc(wantSet["barMain"].toString());
        store_->setActive(QStringLiteral("hifi"));
        QCOMPARE(store_->activeId(), QStringLiteral("hifi"));
        QCOMPARE(store_->wornColour(), QStringLiteral("amber"));
        const QVariantMap gotPal = store_->palette(), gotSet = store_->settings();
        QVERIFY(wantPal.size() > 50);
        QStringList keys = wantPal.keys() + gotPal.keys();
        keys.removeDuplicates();
        for (const QString& k : keys) {
            const QVariant w = rooted(bare(wantPal.value(k)), todayDir), g = rooted(bare(gotPal.value(k)), nowDir);
            QVERIFY2(w == g, qPrintable(QStringLiteral("%1: %2, Hi-Fi %3").arg(k, json(w), json(g))));
        }
        keys = wantSet.keys() + gotSet.keys();
        keys.removeDuplicates();
        for (const QString& k : keys) {
            if (k == QLatin1String("barMain") || k == QLatin1String("barNp") || k == QLatin1String("barMini")) continue;
            const QVariant w = rooted(bare(wantSet.value(k)), todayDir), g = rooted(bare(gotSet.value(k)), nowDir);
            QVERIFY2(w == g, qPrintable(QStringLiteral("setting %1: %2, Hi-Fi %3").arg(k, json(w), json(g))));
        }
        QVariantMap gotBar = store_->layoutDoc(gotSet["barMain"].toString()), wantBody = wantBar;
        for (QVariantMap* m : {&gotBar, &wantBody}) { m->remove("id"); m->remove("name"); }
        QVERIFY(!wantBody.isEmpty());
        QCOMPARE(gotBar, wantBody);

        // the other two move every Display slot, the pictures following with them
        for (const char* id : {"blue-vfd", "green-vfd"}) {
            const QJsonObject p = ThemePresets::findPreset(ThemePresets::colourPresets(hifi), QLatin1String(id));
            const QString want = QColor(p["tints"].toObject()["amber"].toString()).name(QColor::HexArgb);
            const QVariantMap d = drawn(ThemePresets::wear(hifi, QLatin1String(id), {}, QStringLiteral("dark")));
            QCOMPARE(hexOf(d["accent"]), want);
            QCOMPARE(hexOf(d["vfdInk"]), want);
            QCOMPARE(hexOf(d["scrubber"].toMap()["layers"].toList()[1]), want);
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
        // Gel sets the dim ink on selected faces that the file left to Theme.qml: the words above it
        QVariantMap wantFilled = wantPal;
        if (!wantFilled.contains("textDimOnSelected")) wantFilled["textDimOnSelected"] = wantPal.value("textOnSelected");
        for (const QString& k : keys)
            QVERIFY2(bare(wantFilled.value(k)) == bare(gotPal.value(k)),
                     qPrintable(QStringLiteral("%1: %2, Gel %3").arg(k, QString::fromUtf8(QJsonDocument::fromVariant(bare(wantPal.value(k))).toJson(QJsonDocument::Compact)),
                                                                      QString::fromUtf8(QJsonDocument::fromVariant(bare(gotPal.value(k))).toJson(QJsonDocument::Compact)))));
        keys = wantSet.keys() + gotSet.keys();
        keys.removeDuplicates();
        for (const QString& k : keys) {
            if (k == QLatin1String("barMain") || k == QLatin1String("barNp") || k == QLatin1String("barMini")) {
                QCOMPARE(gotSet.value(k).toString(), QStringLiteral("gel-player"));
                continue;
            }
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
};

QTEST_MAIN(TestThemeModern)
#include "tst_thememodern.moc"
