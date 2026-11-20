#include <QFile>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QtTest>
#include "SettingsStore.h"
#include "SidecarService.h"
#include "ThemeStore.h"

// The saved settings are read from the file before the sidecar is up, so the
// window's first frame already has the saved theme, size and layout.
class TestEarlySettings : public QObject {
    Q_OBJECT

    static void writeSettings(const QString& dir, const QByteArray& body) {
        QFile f(dir + "/settings.v2.json");
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write(body);
    }

private slots:
    void theSavedThemeIsActiveBeforeTheSidecar() {
        QTemporaryDir dir;
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        store.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        QString other;
        for (const QVariant& t : store.themes()) {
            const QString id = t.toMap()["id"].toString();
            if (!id.isEmpty() && id != store.activeId()) { other = id; break; }
        }
        QVERIFY(!other.isEmpty());
        writeSettings(dir.path(), QJsonDocument(QJsonObject{
            {"version", 2}, {"ui", QJsonObject{{"activeThemeId", other}, {"windowW", 1234}}}}).toJson());

        QSignalSpy loaded(&settings, &SettingsStore::loadedChanged);
        QVERIFY(settings.loadLocal());
        QCOMPARE(loaded.count(), 1);
        QVERIFY(settings.loaded());
        QCOMPARE(store.activeId(), other);
        QCOMPARE(settings.uiGet("windowW", 0).toInt(), 1234);
    }

    // No file, or one that will not parse: nothing is loaded, and the sidecar's
    // reply stays the only way in.
    void aMissingOrBrokenFileWaitsForTheSidecar() {
        QTemporaryDir dir;
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        QVERIFY(!settings.loadLocal());
        writeSettings(dir.path(), "{ \"ui\": { \"activeThemeId\": ");
        QVERIFY(!settings.loadLocal());
        QVERIFY(!settings.loaded());
    }

    // Per-key ui deltas and FIFO RPC order on re-entrant writes: an unrelated write
    // (recentEntries, colourPickerSize) or a changed()-triggered write (customColours)
    // must never overwrite or revert a committed paletteOverrides edit.
    void uiSetSendsPerKeyDeltaAndPreservesReentrantOrder() {
        QTemporaryDir dir;
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);

        // In-process mirror of sidecar/src/settings.ts:saveSettings
        QJsonObject server{{"version", 2}, {"ui", QJsonObject{
            {"paletteOverrides", QJsonObject{{"button", "#112233"}}},
            {"customColours", QJsonObject{{"modern", QJsonObject{{"dark", QJsonObject{{"worn", true}}}}}}}
        }}};
        struct Call { QJsonObject patch; QStringList removeUi; QJsonObject snap; std::function<void(const QJsonObject&)> reply; };
        QVector<Call> sent;
        settings.setPatchTransport([&](const QJsonObject& patch, const QStringList& removeUi,
                                       std::function<void(const QJsonObject&)> reply, std::function<void()>) {
            for (auto it = patch.begin(); it != patch.end(); ++it) {
                if (it.key() == QLatin1String("ui") && it.value().isObject()) {
                    QJsonObject ui = server["ui"].toObject();
                    const QJsonObject d = it.value().toObject();
                    for (auto u = d.begin(); u != d.end(); ++u) ui[u.key()] = u.value();
                    server["ui"] = ui;
                } else {
                    server[it.key()] = it.value();
                }
            }
            if (!removeUi.isEmpty()) {
                QJsonObject ui = server["ui"].toObject();
                for (const QString& k : removeUi) ui.remove(k);
                server["ui"] = ui;
            }
            sent.push_back(Call{patch, removeUi, server, std::move(reply)});
        });
        settings.apply(server);

        // Re-entrant write inside changed() (same pattern as ThemeStore clearing customColours
        // on the first colour edit).
        bool reentered = false;
        QObject::connect(&settings, &SettingsStore::changed, &settings, [&] {
            if (!reentered && settings.uiGet("paletteOverrides").toMap().contains("card")) {
                reentered = true;
                settings.uiSet("customColours", QVariantMap{});
            }
        });

        // 1. Unrelated write sends ONLY its own ui key (never leaks paletteOverrides)
        settings.uiSet("recentEntries", QVariantList{"#aa0000"});
        QCOMPARE(sent.size(), 1);
        QCOMPARE(sent[0].patch["ui"].toObject().keys(), QStringList{"recentEntries"});

        // 2. Colour edit A triggers re-entrant customColours clear: outer RPC must be sent FIRST
        settings.uiSet("paletteOverrides", QVariantMap{{"button", "#112233"}, {"card", "#445566"}});
        QVERIFY(reentered);
        QCOMPARE(sent.size(), 3);
        QCOMPARE(sent[1].patch["ui"].toObject().keys(), QStringList{"paletteOverrides"});
        QCOMPARE(sent[2].patch["ui"].toObject().keys(), QStringList{"customColours"});

        // 3. Colour edit B arrives while earlier RPCs are still in flight
        settings.uiSet("paletteOverrides", QVariantMap{{"button", "#112233"}, {"card", "#445566"}, {"accent", "#778899"}});
        QCOMPARE(sent.size(), 4);

        // Deliver replies in order (earlier snapshots predate edit B): neither A, B, nor customColours reverts
        for (const Call& c : sent) {
            c.reply(c.snap);
            const QVariantMap over = settings.uiGet("paletteOverrides").toMap();
            QCOMPARE(over.value("button").toString(), QStringLiteral("#112233"));
            QCOMPARE(over.value("card").toString(), QStringLiteral("#445566"));
            QCOMPARE(over.value("accent").toString(), QStringLiteral("#778899"));
            QVERIFY(settings.uiGet("customColours").toMap().isEmpty());
        }
        // Final server state also has all three overrides and empty customColours
        const QJsonObject finalOver = server["ui"].toObject()["paletteOverrides"].toObject();
        QCOMPARE(finalOver.value("button").toString(), QStringLiteral("#112233"));
        QCOMPARE(finalOver.value("card").toString(), QStringLiteral("#445566"));
        QCOMPARE(finalOver.value("accent").toString(), QStringLiteral("#778899"));
        QVERIFY(server["ui"].toObject()["customColours"].toObject().isEmpty());
    }
};

QTEST_MAIN(TestEarlySettings)
#include "tst_earlysettings.moc"
