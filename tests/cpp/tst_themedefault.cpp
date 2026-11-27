#include <QtTest>
#include <QDir>
#include <QFile>
#include <QJsonDocument>
#include <QJsonObject>
#include <QTemporaryDir>
#include "ThemeFormat.h"
#include "SettingsStore.h"
#include "SidecarService.h"
#include "ThemeStore.h"

// A fresh install starts on Modern in its System colours with nothing
// see-through.
class TestThemeDefault : public QObject {
    Q_OBJECT
    QTemporaryDir dir_;

private slots:
    void aFreshInstallFollowsTheSystemAndIsSolid() {
        QVERIFY(dir_.isValid());
        qputenv("MELO_CONFIG_DIR", dir_.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        QCOMPARE(store.activeId(), QStringLiteral("modern"));
        const QVariantMap before = store.palette(), beforeSettings = store.settings();
        store.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        QCOMPARE(store.activeId(), QStringLiteral("modern"));
        // Modern is drawn as soon as it arrives
        QVERIFY(store.palette() != before);
        QVERIFY(store.settings() != beforeSettings);
        QCOMPARE(store.wornColour(), QStringLiteral("system"));
        QCOMPARE(store.wornTransparency(), QStringLiteral("solid"));
        // Auto, Amount 1, Transparency effects on
        QCOMPARE(store.colourMode(), QStringLiteral("auto"));
        QCOMPARE(settings.uiGet(QStringLiteral("transparencyAmount"), 1.0).toDouble(), 1.0);
        QVERIFY(settings.uiGet(QStringLiteral("transparencyEffects"), true).toBool());
        QVERIFY(!store.effectsForced());
        // so Frosted draws its opacity as authored
        store.pickTransparency(QStringLiteral("frosted"));
        const QVariantMap drawn = store.settings().value("opacity").toMap(),
                          authored = store.authoredSettings().value("opacity").toMap();
        QVERIFY(authored.value("window").toDouble() < 1);
        QCOMPARE(drawn.value("window").toDouble(), authored.value("window").toDouble());
    }

    // No palette is offered as a preset; one saved on disk by an older melo still loads
    void noBuiltInPalettePresets() {
        qputenv("MELO_CONFIG_DIR", dir_.path().toLocal8Bit());
        QDir().mkpath(dir_.path() + "/presets/palette");
        QFile f(dir_.path() + "/presets/palette/old.json");
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write(QJsonDocument(QJsonObject{{"id", "old"}, {"name", "Old"}, {"kind", "palette"},
                                          {"body", QJsonObject{{"accent", "#ff0000"}}}}).toJson());
        f.close();
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        const QVariantList ps = store.presets(QStringLiteral("palette"));
        for (const QVariant& v : ps) QVERIFY(!v.toMap()["builtIn"].toBool());
        QCOMPARE(ps.size(), 1);
        QCOMPARE(ps[0].toMap()["name"].toString(), QStringLiteral("Old"));
    }

    // Old transparency, surfaces and scheme presets and the master's keys stay
    // where they are, offered nowhere and drawing nothing.
    void retiredPresetsAndKeysAreIgnored() {
        QTemporaryDir dir;
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        for (const char* kind : {"transparency", "surfaces", "scheme"}) {
            QDir().mkpath(dir.path() + "/presets/" + kind);
            QFile f(dir.path() + "/presets/" + kind + "/old.json");
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write(QJsonDocument(QJsonObject{{"id", "old"}, {"name", "Old"}, {"kind", kind},
                                              {"body", QJsonObject{{"opacityScale", 0.4}, {"glassBlur", "always"},
                                                                   {"opacity", QJsonObject{{"window", 0.3}}}}}}).toJson());
        }
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        store.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        settings.uiSet(QStringLiteral("themeModel"), 12);   // migrated already
        const QVariantMap drawn = store.settings(), palette = store.palette();
        QTest::failOnWarning();
        settings.uiApply({{QStringLiteral("opacityScale"), 0.4}, {QStringLiteral("glassBlur"), QStringLiteral("always")}}, {});
        for (const char* kind : {"transparency", "surfaces", "scheme"}) {
            const QString k = QLatin1String(kind);
            QVERIFY2(store.presets(k).isEmpty(), kind);
            store.applyPreset(k, QStringLiteral("old"));
            for (const char* id : {"bi-tr-glass", "bi-surf-sheer", "bi-scheme-glass"}) store.applyPreset(k, QLatin1String(id));
            QVERIFY(store.matchingPreset(k).isEmpty());
            QVERIFY(store.savePreset(k, QStringLiteral("Mine")).isEmpty());
            QVERIFY2(QFile::exists(dir.path() + "/presets/" + kind + "/old.json"), kind);
        }
        QCOMPARE(store.settings(), drawn);
        QCOMPARE(store.palette(), palette);
        QCOMPARE(store.settings().value("glassBlur").toString(), QStringLiteral("off"));
        QVERIFY(!store.settings().contains("opacityScale"));
        const QString path = dir.path() + "/presets/transparency/old.json";
        QVERIFY(store.importPreset(path).isEmpty());
    }

    // Discarding the transparency part clears the modes and values with the
    // rest of it.
    void theThemeResetClearsThem() {
        qputenv("MELO_CONFIG_DIR", dir_.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        store.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        store.setThemeSetting(QStringLiteral("videoOpacityMode"), QStringLiteral("custom"));
        store.setThemeSetting(QStringLiteral("videoOpacity"), 0.3);
        store.setThemeSetting(QStringLiteral("visualizerOpacityMode"), QStringLiteral("master"));
        store.setThemeSetting(QStringLiteral("visualizerOpacity"), 0.2);
        QVERIFY(store.partDirty(QStringLiteral("transparency")));
        store.discardPart(QStringLiteral("transparency"));
        store.discardPart(QStringLiteral("surfaces"));
        for (const char* k : {"videoOpacityMode", "videoOpacity", "visualizerOpacityMode", "visualizerOpacity"})
            QVERIFY2(!settings.uiHas(QLatin1String(k)), k);
        QCOMPARE(store.settings().value("videoOpacityMode").toString(), QStringLiteral("opaque"));
        QCOMPARE(store.settings().value("visualizerOpacityMode").toString(), QStringLiteral("opaque"));
        QCOMPARE(store.settings().value("videoOpacity").toDouble(), 1.0);
        QVERIFY(!store.partDirty(QStringLiteral("transparency")));
    }

    // An older melo's visualizerBg in the user's settings becomes the mode.
    void anOldVisualizerSettingBecomesTheMode() {
        qputenv("MELO_CONFIG_DIR", dir_.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        settings.uiSet(QStringLiteral("visualizerBg"), QStringLiteral("transparent"));
        QVERIFY(!settings.uiHas(QStringLiteral("visualizerBg")));
        QCOMPARE(settings.uiGet(QStringLiteral("visualizerOpacityMode")).toString(), QStringLiteral("master"));
        QCOMPARE(store.settings().value("visualizerOpacityMode").toString(), QStringLiteral("master"));
        settings.uiSet(QStringLiteral("visualizerBg"), QStringLiteral("solid"));
        QVERIFY(!settings.uiHas(QStringLiteral("visualizerBg")));
        // a mode already set is kept
        QCOMPARE(settings.uiGet(QStringLiteral("visualizerOpacityMode")).toString(), QStringLiteral("master"));
        QVERIFY(!store.settings().contains("visualizerBg"));
    }

    // ...and in a theme file, which is rewritten without it.
    void anOldThemeFileIsMigrated() {
        QTemporaryDir dir;
        QVERIFY(dir.isValid());
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        QVERIFY(QDir().mkpath(dir.path() + "/themes"));
        auto write = [&](const char* id, const QJsonObject& s) {
            QFile f(dir.path() + "/themes/" + id + ".json");
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write(QJsonDocument(QJsonObject{{"version", ThemeFormat::kThemeVersion}, {"id", id}, {"name", id},
                                              {"palette", QJsonObject{{"window", "#101010"}}},
                                              {"settings", s}}).toJson());
        };
        write("glass", {{"opacityScale", 0.5}, {"visualizerBg", "transparent"}});
        write("solid", {{"opacityScale", 1.0}, {"visualizerBg", "solid"}});
        // no transparency part: it does not gain one
        write("bare", {{"visualizerBg", "transparent"}});
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        auto read = [&](const char* id) {
            QFile f(dir.path() + "/themes/" + id + ".json");
            return f.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(f.readAll()).object()["settings"].toObject()
                                               : QJsonObject{};
        };
        QCOMPARE(read("glass")["visualizerOpacityMode"].toString(), QStringLiteral("master"));
        QCOMPARE(read("solid")["visualizerOpacityMode"].toString(), QStringLiteral("opaque"));
        QVERIFY(!read("bare").contains("visualizerOpacityMode"));
        for (const char* id : {"glass", "solid", "bare"}) QVERIFY2(!read(id).contains("visualizerBg"), id);
        QVERIFY(!store.partsOfTheme(QStringLiteral("bare")).contains(QStringLiteral("transparency")));
        store.setActive(QStringLiteral("glass"));
        // read as v12: master drew at opacityScale 0.5 and keeps that level against a ground of 1
        QCOMPARE(store.settings().value("visualizerOpacityMode").toString(), QStringLiteral("custom"));
        QCOMPARE(store.settings().value("visualizerOpacity").toDouble(), 0.5);
    }

    // a theme's `motion.swap` is its bar swap unless it sets `barSwapMs`; one picked after a
    // theme that set it does not keep that theme's value
    void theBarSwapFollowsMotionUnlessSet() {
        QTemporaryDir dir;
        QVERIFY(dir.isValid());
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        QVERIFY(QDir().mkpath(dir.path() + "/themes"));
        auto write = [&](const char* id, const QJsonObject& s) {
            QFile f(dir.path() + "/themes/" + id + ".json");
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write(QJsonDocument(QJsonObject{{"version", ThemeFormat::kThemeVersion}, {"id", id}, {"name", id},
                                              {"palette", QJsonObject{{"window", "#101010"}}},
                                              {"settings", s}}).toJson());
        };
        write("instant", {{"barSwapMs", 0}});
        write("slow", {{"motion", QJsonObject{{"swap", 240}}}});
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        store.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        store.setActive(QStringLiteral("modern"));
        QCOMPARE(store.settings().value("barSwapMs").toInt(), 300);
        store.setActive(QStringLiteral("instant"));
        QCOMPARE(store.settings().value("barSwapMs").toInt(), 0);
        store.setActive(QStringLiteral("slow"));
        QCOMPARE(store.settings().value("barSwapMs").toInt(), 240);
        QVERIFY(!store.dirty());
        store.setActive(QStringLiteral("modern"));
        QCOMPARE(store.settings().value("barSwapMs").toInt(), 300);
    }

    // every settings or palette move is told first by applying(), so Theme.picking is set
    // before any binding re-reads a colour
    void applyingComesFirst() {
        QTemporaryDir dir;
        QVERIFY(dir.isValid());
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        store.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        store.setActive(QStringLiteral("modern"));
        QStringList seen;
        connect(&store, &ThemeStore::applying, this, [&] { seen << QStringLiteral("applying"); });
        connect(&store, &ThemeStore::settingsChanged, this, [&] { seen << QStringLiteral("settings"); });
        connect(&store, &ThemeStore::paletteMoved, this, [&] { seen << QStringLiteral("palette"); });
        store.pickColour(QStringLiteral("colours"), QStringLiteral("dark"));
        store.setActive(QStringLiteral("gel"));
        store.setThemeSetting(QStringLiteral("motion"), QVariantMap{{"face", 100}});
        QVERIFY(seen.contains("settings") && seen.contains("palette"));
        for (int i = 0; i < seen.size(); ++i)
            if (seen[i] == "settings" || seen[i] == "palette")
                QVERIFY2(i > 0 && seen[i - 1] == "applying", qPrintable(seen.join(" ")));
    }
};

QTEST_MAIN(TestThemeDefault)
#include "tst_themedefault.moc"
