#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QtTest>
#include "SettingsStore.h"
#include "SidecarService.h"
#include "ThemeStore.h"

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

    void qmlCanRemoveAUiKey() {
        QVERIFY(SettingsStore::staticMetaObject.indexOfMethod("uiApply(QVariantMap,QStringList)") >= 0);
    }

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

    void uiSetSendsPerKeyDeltaAndPreservesReentrantOrder() {
        QTemporaryDir dir;
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);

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

        bool reentered = false;
        QObject::connect(&settings, &SettingsStore::changed, &settings, [&] {
            if (!reentered && settings.uiGet("paletteOverrides").toMap().contains("card")) {
                reentered = true;
                settings.uiSet("customColours", QVariantMap{});
            }
        });

        settings.uiSet("recentEntries", QVariantList{"#aa0000"});
        QCOMPARE(sent.size(), 1);
        QCOMPARE(sent[0].patch["ui"].toObject().keys(), QStringList{"recentEntries"});

        settings.uiSet("paletteOverrides", QVariantMap{{"button", "#112233"}, {"card", "#445566"}});
        QVERIFY(reentered);
        QCOMPARE(sent.size(), 3);
        QCOMPARE(sent[1].patch["ui"].toObject().keys(), QStringList{"paletteOverrides"});
        QCOMPARE(sent[2].patch["ui"].toObject().keys(), QStringList{"customColours"});

        settings.uiSet("paletteOverrides", QVariantMap{{"button", "#112233"}, {"card", "#445566"}, {"accent", "#778899"}});
        QCOMPARE(sent.size(), 4);

        for (const Call& c : sent) {
            c.reply(c.snap);
            const QVariantMap over = settings.uiGet("paletteOverrides").toMap();
            QCOMPARE(over.value("button").toString(), QStringLiteral("#112233"));
            QCOMPARE(over.value("card").toString(), QStringLiteral("#445566"));
            QCOMPARE(over.value("accent").toString(), QStringLiteral("#778899"));
            QVERIFY(settings.uiGet("customColours").toMap().isEmpty());
        }
        const QJsonObject finalOver = server["ui"].toObject()["paletteOverrides"].toObject();
        QCOMPARE(finalOver.value("button").toString(), QStringLiteral("#112233"));
        QCOMPARE(finalOver.value("card").toString(), QStringLiteral("#445566"));
        QCOMPARE(finalOver.value("accent").toString(), QStringLiteral("#778899"));
        QVERIFY(server["ui"].toObject()["customColours"].toObject().isEmpty());
    }

    void historyReadsOnUnlessOff() {
        QTemporaryDir dir;
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        QVector<QJsonObject> sent;
        settings.setPatchTransport([&](const QJsonObject& patch, const QStringList&,
                                       std::function<void(const QJsonObject&)>, std::function<void()>) {
            sent.push_back(patch);
        });
        settings.apply(QJsonObject{{"version", 2}});
        QVERIFY(settings.history());
        settings.apply(QJsonObject{{"version", 2}, {"history", "no"}});
        QVERIFY(settings.history());
        settings.setHistory(false);
        QCOMPARE(sent.size(), 1);
        QCOMPARE(sent[0], (QJsonObject{{"history", false}}));
        QVERIFY(!settings.history());
    }

    void sendLikesReadsOnUnlessOff() {
        QTemporaryDir dir;
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        QVector<QJsonObject> sent;
        settings.setPatchTransport([&](const QJsonObject& patch, const QStringList&,
                                       std::function<void(const QJsonObject&)>, std::function<void()>) {
            sent.push_back(patch);
        });
        settings.apply(QJsonObject{{"version", 2}, {"sendPlayback", false}});
        QVERIFY(settings.sendLikes());
        settings.apply(QJsonObject{{"version", 2}, {"sendLikes", "no"}});
        QVERIFY(settings.sendLikes());
        settings.setSendLikes(false);
        QCOMPARE(sent.size(), 1);
        QCOMPARE(sent[0], (QJsonObject{{"sendLikes", false}}));
        QVERIFY(!settings.sendLikes());
        QVERIFY(settings.sendPlayback());
    }

    void videoSettingsReadGarbageAsTheDefaults() {
        QTemporaryDir dir;
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        QVector<QJsonObject> sent;
        settings.setPatchTransport([&](const QJsonObject& patch, const QStringList&,
                                       std::function<void(const QJsonObject&)>, std::function<void()>) {
            sent.push_back(patch);
        });
        settings.apply(QJsonObject{{"version", 2}});
        QCOMPARE(settings.property("videoRanking").toString(), QString("order"));
        QCOMPARE(settings.property("videoExtras").toString(), QString("skip"));
        QCOMPARE(settings.property("videoLong").toString(), QString("skip"));
        QCOMPARE(settings.property("videoArtwork").toString(), QString("replace"));
        QVERIFY(!settings.videoOrder().isValid());
        settings.apply(QJsonObject{{"version", 2}, {"videoRanking", "best"},
                                   {"videoOrder", "x"}, {"videoExtras", true}, {"videoLong", "all"},
                                   {"videoArtwork", "drop"}});
        QCOMPARE(settings.property("videoRanking").toString(), QString("order"));
        QCOMPARE(settings.property("videoExtras").toString(), QString("skip"));
        QCOMPARE(settings.property("videoLong").toString(), QString("skip"));
        QCOMPARE(settings.property("videoArtwork").toString(), QString("replace"));
        QVERIFY(!settings.videoOrder().isValid());

        QSignalSpy changed(&settings, &SettingsStore::changed);
        QVERIFY(settings.setProperty("videoRanking", QString("auto")));
        QVERIFY(settings.setProperty("videoExtras", QString("play")));
        settings.setVideoOrder({"youtube", "downloaded"});
        QVERIFY(settings.setProperty("videoLong", QString("map")));
        QVERIFY(settings.setProperty("videoArtwork", QString("keep")));
        QCOMPARE(changed.count(), 5);
        QCOMPARE(sent.size(), 5);
        QCOMPARE(sent[4]["videoArtwork"].toString(), QString("keep"));
        QCOMPARE(settings.property("videoArtwork").toString(), QString("keep"));
        QCOMPARE(sent[3]["videoLong"].toString(), QString("map"));
        QCOMPARE(settings.property("videoLong").toString(), QString("map"));
        QCOMPARE(sent[2]["videoOrder"].toArray(), (QJsonArray{"youtube", "downloaded"}));
        QCOMPARE(settings.property("videoRanking").toString(), QString("auto"));
        QCOMPARE(settings.property("videoExtras").toString(), QString("play"));
        QCOMPARE(settings.videoOrder().toStringList(), (QStringList{"youtube", "downloaded"}));

        writeSettings(dir.path(), QJsonDocument(QJsonObject{{"version", 2}, {"videoFrom", "same"},
            {"videoRanking", "auto"}, {"videoOrder", QJsonArray{"niconico"}}, {"videoExtras", "play"}, {"videoLong", "map"},
            {"videoArtwork", "keep"}}).toJson());
        SettingsStore again(&sidecar);
        QVERIFY(again.loadLocal());
        QVERIFY(!again.property("videoFrom").isValid());
        QCOMPARE(again.property("videoRanking").toString(), QString("auto"));
        QCOMPARE(again.property("videoExtras").toString(), QString("play"));
        QCOMPARE(again.property("videoArtwork").toString(), QString("keep"));
        QCOMPARE(again.property("videoLong").toString(), QString("map"));
        QCOMPARE(again.videoOrder().toStringList(), QStringList{"niconico"});
    }

    void homeAndTheSuggestionModesAreReadAfterARestart() {
        QTemporaryDir dir;
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        QVector<QJsonObject> sent;
        settings.setPatchTransport([&](const QJsonObject& patch, const QStringList&,
                                       std::function<void(const QJsonObject&)>, std::function<void()>) {
            sent.push_back(patch);
        });
        settings.apply(QJsonObject{{"version", 2}, {"suggestionsMode", "mixed"}});
        QCOMPARE(settings.property("home").toString(), QString("youtube"));
        QCOMPARE(settings.property("homeLayout").toString(), QString("turns"));
        QCOMPARE(settings.property("suggestionsMode").toString(), QString("follow"));
        QCOMPARE(settings.property("stationsMode").toString(), QString("follow"));

        settings.setProperty("home", "unified");
        settings.setProperty("homeLayout", "grouped");
        settings.setProperty("suggestionsMode", "unified");
        settings.setProperty("stationsMode", "order");
        settings.setSourcesFor("home", {"jellyfin", "youtube"});
        QCOMPARE(sent.size(), 5);
        QCOMPARE(sent[0]["home"].toString(), QString("unified"));
        QCOMPARE(sent[3]["stationsMode"].toString(), QString("order"));
        QCOMPARE(sent[4]["sources"].toObject()["home"].toArray(), (QJsonArray{"jellyfin", "youtube"}));
        QCOMPARE(settings.property("suggestionsMode").toString(), QString("unified"));

        writeSettings(dir.path(), QJsonDocument(QJsonObject{{"version", 2}, {"home", "unified"}, {"homeLayout", "grouped"},
            {"suggestionsMode", "order"}, {"stationsMode", "unified"},
            {"sources", QJsonObject{{"home", QJsonArray{"youtube"}}}}}).toJson());
        SettingsStore again(&sidecar);
        QVERIFY(again.loadLocal());
        QCOMPARE(again.property("home").toString(), QString("unified"));
        QCOMPARE(again.property("homeLayout").toString(), QString("grouped"));
        QCOMPARE(again.property("suggestionsMode").toString(), QString("order"));
        QCOMPARE(again.property("stationsMode").toString(), QString("unified"));
        QCOMPARE(again.sourcesFor("home").toStringList(), QStringList{"youtube"});
    }

    void aSourceListIsStoredWholeAndReadAfterARestart() {
        QTemporaryDir dir;
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        QVector<QJsonObject> sent;
        settings.setPatchTransport([&](const QJsonObject& patch, const QStringList&,
                                       std::function<void(const QJsonObject&)>, std::function<void()>) {
            sent.push_back(patch);
        });
        settings.apply(QJsonObject{{"version", 2}, {"sources", QJsonObject{{"stations", QJsonArray{"youtube"}}}}});
        QVERIFY(!settings.sourcesFor("suggestions").isValid());
        QCOMPARE(settings.sourcesFor("stations").toStringList(), QStringList{"youtube"});

        settings.setSourcesFor("suggestions", {"soundcloud", "youtube"});
        QCOMPARE(sent.size(), 1);
        const QJsonObject src = sent[0]["sources"].toObject();
        QCOMPARE(src["suggestions"].toArray(), (QJsonArray{"soundcloud", "youtube"}));
        QCOMPARE(src["stations"].toArray(), QJsonArray{"youtube"});
        QCOMPARE(settings.sourcesFor("suggestions").toStringList(), (QStringList{"soundcloud", "youtube"}));
        settings.setSourcesFor("stations", {});
        QVERIFY(settings.sourcesFor("stations").isValid());
        QVERIFY(settings.sourcesFor("stations").toStringList().isEmpty());
        settings.setSourcesFor("search", {"soundcloud", "ytmusic"});
        QCOMPARE(sent.last()["sources"].toObject()["search"].toArray(), (QJsonArray{"soundcloud", "ytmusic"}));
        QCOMPARE(sent.last()["sources"].toObject()["suggestions"].toArray(), (QJsonArray{"soundcloud", "youtube"}));
        QCOMPARE(settings.sourcesFor("search").toStringList(), (QStringList{"soundcloud", "ytmusic"}));

        writeSettings(dir.path(), QJsonDocument(QJsonObject{{"version", 2},
            {"sources", QJsonObject{{"suggestions", QJsonArray{"soundcloud"}}}}}).toJson());
        SettingsStore again(&sidecar);
        QVERIFY(again.loadLocal());
        QCOMPARE(again.sourcesFor("suggestions").toStringList(), QStringList{"soundcloud"});
        QVERIFY(!again.sourcesFor("stations").isValid());

        writeSettings(dir.path(), QJsonDocument(QJsonObject{{"version", 2},
            {"sources", QJsonObject{{"search", QJsonArray{"youtube", "ytmusic"}}}}}).toJson());
        SettingsStore third(&sidecar);
        QVERIFY(third.loadLocal());
        QCOMPARE(third.sourcesFor("search").toStringList(), (QStringList{"youtube", "ytmusic"}));
    }

    void namesSurviveRestart() {
        QTemporaryDir dir;
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        QJsonObject server{{"version", 2}};
        QVector<QJsonObject> sent;
        settings.setPatchTransport([&](const QJsonObject& patch, const QStringList&,
                                       std::function<void(const QJsonObject&)> reply, std::function<void()>) {
            sent.push_back(patch);
            for (auto it = patch.begin(); it != patch.end(); ++it) {
                if (it.key() != QLatin1String("ui")) { server[it.key()] = it.value(); continue; }
                QJsonObject ui = server["ui"].toObject();
                const QJsonObject d = it.value().toObject();
                for (auto u = d.begin(); u != d.end(); ++u) ui[u.key()] = u.value();
                server["ui"] = ui;
            }
            writeSettings(dir.path(), QJsonDocument(server).toJson());
            reply(server);
        });
        settings.apply(server);
        QCOMPARE(settings.names().toStringList(), (QStringList{"original", "app", "latin"}));
        QCOMPARE(settings.namesReach(), QStringLiteral("generated"));
        settings.apply(QJsonObject{{"version", 2}, {"namesReach", "library"}});
        QCOMPARE(settings.namesReach(), QStringLiteral("generated"));
        settings.apply(QJsonObject{{"version", 2}, {"namesReach", "library"}, {"namesReachPicked", true}});
        QCOMPARE(settings.namesReach(), QStringLiteral("library"));
        settings.apply(QJsonObject{{"version", 2}, {"ui", QJsonObject{{"nameScript", "app"}}}});
        QCOMPARE(settings.names().toStringList(), (QStringList{"app", "original", "latin"}));
        settings.apply(server);

        settings.setNames({"latin", "original", "app"});
        QCOMPARE(sent.size(), 1);
        QCOMPARE(sent[0]["names"].toArray(), (QJsonArray{"latin", "original", "app"}));
        QCOMPARE(sent[0]["ui"].toObject()["nameScript"].toString(), QStringLiteral("original"));
        QCOMPARE(sent[0]["ui"].toObject()["nameScriptSeen"].toString(), QStringLiteral("original"));
        settings.setNamesReach(QStringLiteral("fetched"));
        QCOMPARE(sent.size(), 2);
        QCOMPARE(sent[1]["namesReach"].toString(), QStringLiteral("fetched"));
        QVERIFY(sent[1]["namesReachPicked"].toBool());
        QCOMPARE(settings.names().toStringList(), (QStringList{"latin", "original", "app"}));
        QCOMPARE(settings.namesReach(), QStringLiteral("fetched"));
        settings.setNames({"latin", "latin", "bogus"});
        QCOMPARE(sent[2]["names"].toArray(), (QJsonArray{"latin", "original", "app"}));
        QCOMPARE(settings.names().toStringList(), (QStringList{"latin", "original", "app"}));
        settings.setNames({"app", "latin"});
        QCOMPARE(sent[3]["names"].toArray(), (QJsonArray{"app", "latin", "original"}));
        QCOMPARE(sent[3]["ui"].toObject()["nameScript"].toString(), QStringLiteral("app"));

        SettingsStore again(&sidecar);
        QVERIFY(again.loadLocal());
        QCOMPARE(again.names().toStringList(), (QStringList{"app", "latin", "original"}));
        QCOMPARE(again.namesReach(), QStringLiteral("fetched"));

        QJsonObject ui = server["ui"].toObject();
        ui["nameScript"] = "original";
        server["ui"] = ui;
        server["namesReach"] = "elsewhere";
        writeSettings(dir.path(), QJsonDocument(server).toJson());
        SettingsStore older(&sidecar);
        QVERIFY(older.loadLocal());
        QCOMPARE(older.names().toStringList(), (QStringList{"original", "app", "latin"}));
        QCOMPARE(older.namesReach(), QStringLiteral("generated"));
    }

    void aStaleReplyKeepsTheNewerNames() {
        QTemporaryDir dir;
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        QJsonObject server{{"version", 2}};
        struct Call { QJsonObject snap; std::function<void(const QJsonObject&)> reply; };
        QVector<Call> sent;
        settings.setPatchTransport([&](const QJsonObject& patch, const QStringList&,
                                       std::function<void(const QJsonObject&)> reply, std::function<void()>) {
            for (auto it = patch.begin(); it != patch.end(); ++it) {
                if (it.key() != QLatin1String("ui")) { server[it.key()] = it.value(); continue; }
                QJsonObject ui = server["ui"].toObject();
                const QJsonObject d = it.value().toObject();
                for (auto u = d.begin(); u != d.end(); ++u) ui[u.key()] = u.value();
                server["ui"] = ui;
            }
            sent.push_back(Call{server, std::move(reply)});
        });
        settings.apply(server);
        settings.setNames({"latin", "original", "app"});
        settings.setNames({"original", "latin", "app"});
        QCOMPARE(sent.size(), 2);
        sent[0].reply(sent[0].snap);
        QCOMPARE(settings.names().toStringList(), (QStringList{"original", "latin", "app"}));
        sent[1].reply(sent[1].snap);
        QCOMPARE(settings.names().toStringList(), (QStringList{"original", "latin", "app"}));
        settings.apply(QJsonObject{{"version", 2}, {"names", QJsonArray{"latin", "original", "app"}},
                                   {"ui", sent[1].snap["ui"]}});
        QCOMPARE(settings.names().toStringList(), (QStringList{"latin", "original", "app"}));
    }

    void legacyLoginSurvivesARestart() {
        QTemporaryDir dir;
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        QVector<QJsonObject> sent;
        settings.setPatchTransport([&](const QJsonObject& patch, const QStringList&,
                                       std::function<void(const QJsonObject&)>, std::function<void()>) {
            sent.push_back(patch);
        });
        settings.apply(QJsonObject{{"version", 2}});
        QCOMPARE(settings.legacyLogin(), QString());
        settings.apply(QJsonObject{{"version", 2}, {"legacyLogin", "off"}});
        QCOMPARE(settings.property("legacyLogin").toString(), QStringLiteral("off"));
        QVERIFY(settings.setProperty("legacyLogin", QStringLiteral("on")));
        QCOMPARE(sent.size(), 1);
        QCOMPARE(sent[0], (QJsonObject{{"legacyLogin", "on"}}));
        QCOMPARE(settings.legacyLogin(), QStringLiteral("on"));

        writeSettings(dir.path(), QJsonDocument(QJsonObject{{"version", 2}, {"legacyLogin", "on"}}).toJson());
        SettingsStore again(&sidecar);
        QVERIFY(again.loadLocal());
        QCOMPARE(again.legacyLogin(), QStringLiteral("on"));
    }
};

QTEST_MAIN(TestEarlySettings)
#include "tst_earlysettings.moc"
