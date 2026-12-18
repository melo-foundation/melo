#include <QtTest>
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSignalSpy>
#include <QDir>
#include <QTemporaryDir>
#include <gst/gst.h>
#include <memory>

#include "AudioEngine.h"
#include "MeloUi.h"
#include "NetworkMetered.h"
#include "PcmQueue.h"
#include "PlaybackCoordinator.h"
#include "PlayerState.h"
#include "QueueModel.h"
#include "SettingsStore.h"
#include "SidecarService.h"
#include "SuggestionsModel.h"

class TestPluginStation : public QObject {
    Q_OBJECT

    QTemporaryDir dir_;
    QString log_;
    PcmQueue pcm_;
    std::unique_ptr<AudioEngine> engine_;
    std::unique_ptr<SidecarService> sidecar_;
    PlayerState state_;
    QueueModel queue_;
    SuggestionsModel suggestions_;
    std::unique_ptr<SettingsStore> settings_;
    std::unique_ptr<PlaybackCoordinator> coord_;

    QList<QJsonObject> requests(const QString& method) const {
        QList<QJsonObject> out;
        QFile f(log_);
        if (!f.open(QIODevice::ReadOnly)) return out;
        for (const QByteArray& l : f.readAll().split('\n')) {
            const QJsonObject o = QJsonDocument::fromJson(l).object();
            if (o["m"].toString() == method) out << o["p"].toObject();
        }
        return out;
    }
    int asked(const QString& method, const QString& id) const {
        int n = 0;
        for (const auto& p : requests(method))
            n += p["track"].toObject()["id"].toString() == id || p["videoId"].toString() == id;
        return n;
    }
    QString autoplay() const { return suggestions_.autoplayTrack().id; }
    QStringList queueIds() const {
        QStringList out;
        for (int i = 0; i < queue_.count(); ++i) out << queue_.at(i).id;
        return out;
    }
    static QJsonObject sc(const QString& id) {
        return {{"id", id}, {"title", id}, {"channel", "Artist"}, {"duration", 100.0}, {"source", "soundcloud"}};
    }
    void playPlugin(const QString& id) { coord_->playTrackData(sc(id)); }
    void startStation(const QString& id) { coord_->startStation(sc(id).toVariantMap()); }

private slots:
    void initTestCase() {
        QVERIFY(dir_.isValid());
        const QString bundle = QStringLiteral(MELO_FAKE_SIDECAR);
        QVERIFY(QFile::exists(bundle));
        log_ = dir_.filePath("requests.log");
        qputenv("MELO_SIDECAR", bundle.toLocal8Bit());
        qputenv("MELO_FAKE_LOG", log_.toLocal8Bit());
        qputenv("MELO_CONFIG_DIR", dir_.filePath("cfg").toLocal8Bit());
        qputenv("MELO_FAKE_SINK", "1");
        QVERIFY(QDir().mkdir(dir_.filePath("run"), QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner));
        qputenv("XDG_RUNTIME_DIR", dir_.filePath("run").toLocal8Bit());
        gst_init(nullptr, nullptr);
        engine_ = std::make_unique<AudioEngine>(pcm_);
        sidecar_ = std::make_unique<SidecarService>();
        settings_ = std::make_unique<SettingsStore>(sidecar_.get());
        coord_ = std::make_unique<PlaybackCoordinator>(engine_.get(), sidecar_.get(), &state_,
                                                       &queue_, &suggestions_, settings_.get());
        sidecar_->start();
        QTRY_VERIFY_WITH_TIMEOUT(sidecar_->ready(), 10000);
        QTRY_VERIFY_WITH_TIMEOUT(settings_->loaded(), 5000);
    }
    void cleanup() { state_.setShuffle(false); }
    void cleanupTestCase() { coord_.reset(); settings_.reset(); sidecar_.reset(); engine_.reset(); }

    void theNetworkMeteredFlagIsSent() {
        NetworkMetered m(sidecar_.get());
        QTRY_VERIFY(!requests("net/metered").isEmpty());
        const QJsonObject p = requests("net/metered").last();
        QVERIFY(p["metered"].isBool());
        QCOMPARE(p["metered"].toBool(), NetworkMetered::metered());
    }

    void aPluginsQmlWritesItsOwnSettingsByTheirOwnCall() {
        MeloUiSettings bridge(QStringLiteral("srv"), sidecar_.get());
        bridge.set(QStringLiteral("server"), QStringLiteral("http://10.0.0.1"));
        QTRY_COMPARE(requests("plugins/setOwnSetting").size(), 1);
        const QJsonObject p = requests("plugins/setOwnSetting").last();
        QCOMPARE(p["id"].toString(), QString("srv"));
        QCOMPARE(p["key"].toString(), QString("server"));
        QVERIFY(requests("plugins/setSetting").isEmpty());
    }

    void aSecretNotificationStaysOutOfQml() {
        QSignalSpy all(sidecar_.get(), &SidecarService::notified);
        QSignalSpy secrets(sidecar_.get(), &SidecarService::secretsNotified);
        sidecar_->call(QStringLiteral("test/secret"), {});
        QTRY_COMPARE(secrets.size(), 1);
        QCOMPARE(secrets.at(0).at(0).toString(), QString("secrets/set"));
        for (const auto& n : all) QVERIFY(!n.at(0).toString().startsWith("secrets/"));
    }

    void aPluginTrackGetsSuggestions() {
        coord_->playQueue(QJsonArray{sc("sc1"), sc("sc2")}, 0);
        QTRY_COMPARE(autoplay(), QString("sc1_s1"));
        QCOMPARE(suggestions_.count(), 4);
        QCOMPARE(suggestions_.at(1).id, QString("sc1_s2"));
        QCOMPARE(suggestions_.at(1).source, QString("soundcloud"));
        QVERIFY(!coord_->suggestionsLoading());
        const QJsonObject p = requests("source/related").last();
        const QJsonObject track = p["track"].toObject();
        QCOMPARE(track["id"].toString(), QString("sc1"));
        QCOMPARE(track["source"].toString(), QString("soundcloud"));
        QCOMPARE(track["title"].toString(), QString("sc1"));
        QCOMPARE(track["channel"].toString(), QString("Artist"));
        QCOMPARE(track["duration"].toDouble(), 100.0);
        QVERIFY(!p.contains("continuation"));
        QCOMPARE(p["exclude"].toArray(), (QJsonArray{"sc1", "sc2"}));
        QCOMPARE(asked("yt/getNext", "sc1"), 0);

        coord_->playSuggestion(0);
        QTRY_COMPARE(autoplay(), QString("sc1_s1_s1"));
        QCOMPARE(requests("source/related").last()["exclude"].toArray(), (QJsonArray{"sc1"}));
    }

    void aPluginTracksSuggestionsPage() {
        playPlugin("more1");
        QTRY_COMPARE(autoplay(), QString("more1_s1"));
        QVERIFY(coord_->suggestionsHaveMore());
        coord_->loadMoreSuggestions();
        QTRY_COMPARE(suggestions_.count(), 6);
        QCOMPARE(suggestions_.at(5).id, QString("more1_s6"));
        QCOMPARE(autoplay(), QString("more1_s1"));
        QVERIFY(!coord_->suggestionsHaveMore());
        const QJsonObject p = requests("source/related").last();
        QCOMPARE(p["continuation"].toString(), QString("c:more1"));
        QCOMPARE(p["track"].toObject()["id"].toString(), QString("more1"));
        QVERIFY(p["exclude"].isArray());
    }

    void suggestionsNoSourceAnswersKeepThePreviousRows() {
        playPlugin("sc3");
        QTRY_COMPARE(autoplay(), QString("sc3_s1"));
        playPlugin("fail1");
        QTRY_COMPARE(asked("source/related", "fail1"), 1);
        QTRY_VERIFY(!coord_->suggestionsLoading());
        QCOMPARE(autoplay(), QString("sc3_s1"));
        QCOMPARE(suggestions_.count(), 4);
    }

    void anImportWithoutAVideoGetsNone() {
        const int before = requests("source/related").size();
        const int next = requests("yt/getNext").size();
        coord_->playTrackData(QJsonObject{{"id", "local-abc"}, {"title", "x"}, {"duration", 100.0}});
        QTest::qWait(200);
        QCOMPARE(requests("source/related").size(), before);
        QCOMPARE(requests("yt/getNext").size(), next);
    }

    void aYouTubeTrackStillUsesGetNext() {
        const int before = requests("source/related").size();
        coord_->playTrackData(QJsonObject{{"id", "ytv1"}, {"title", "ytv1"}, {"duration", 100.0}});
        QTRY_COMPARE(autoplay(), QString("ytv1_r1"));
        QCOMPARE(asked("yt/getNext", "ytv1"), 1);
        coord_->playTrackData(QJsonObject{{"id", "local-linked"}, {"title", "x"}, {"duration", 100.0},
                                          {"youtubeId", "ytv2"}});
        QTRY_COMPARE(autoplay(), QString("ytv2_r1"));
        QCOMPARE(requests("source/related").size(), before);
    }

    void aYouTubeTrackTakesTheSuggestionsMode() {
        settings_->setSuggestionsMode("order");
        QTRY_COMPARE(settings_->suggestionsMode(), QString("order"));
        coord_->playTrackData(QJsonObject{{"id", "morechip1"}, {"title", "Mixed"}, {"channel", "Someone"}, {"duration", 100.0}});
        QTRY_COMPARE(autoplay(), QString("morechip1_s1"));
        QCOMPARE(asked("yt/getNext", "morechip1"), 1);
        QVERIFY(requests("yt/getNext").last()["suggest"].toBool());
        const QJsonObject asked = requests("source/related").last()["track"].toObject();
        QCOMPARE(asked["source"].toString(), QString("youtube"));
        QCOMPARE(asked["title"].toString(), QString("Mixed"));
        QCOMPARE(state_.trackInfo()["published"].toString(), QString("info morechip1"));
        QCOMPARE(coord_->suggestionChips().size(), 2);
        coord_->loadMoreSuggestions();
        QTRY_COMPARE(requests("source/related").last()["continuation"].toString(), QString("c:morechip1"));
        QTRY_COMPARE(suggestions_.count(), 6);
        QCOMPARE(requests("yt/nextContinuation").size(), 0);

        settings_->setSuggestionsMode("follow");
        QTRY_COMPARE(settings_->suggestionsMode(), QString("follow"));
        const int before = requests("source/related").size();
        coord_->playTrackData(QJsonObject{{"id", "ytf1"}, {"title", "ytf1"}, {"duration", 100.0}});
        QTRY_COMPARE(autoplay(), QString("ytf1_r1"));
        QCOMPARE(requests("source/related").size(), before);
    }

    void aYouTubeRadioTakesTheStationsMode() {
        settings_->setStationsMode("unified");
        QTRY_COMPARE(settings_->stationsMode(), QString("unified"));
        coord_->playTrackData(QJsonObject{{"id", "ytst1"}, {"title", "Seed"}, {"duration", 100.0}});
        const int radios = requests("radio/start").size();
        coord_->startRadio("ytst1");
        QTRY_COMPARE(queue_.count(), 6);
        QCOMPARE(queueIds().mid(0, 2), (QStringList{"ytst1", "ytst1_st1"}));
        const QJsonObject seed = requests("source/station").last()["track"].toObject();
        QCOMPARE(seed["id"].toString(), QString("ytst1"));
        QCOMPARE(seed["source"].toString(), QString("youtube"));
        QCOMPARE(seed["title"].toString(), QString("Seed"));
        QCOMPARE(requests("radio/start").size(), radios);
        settings_->setStationsMode("follow");
        QTRY_COMPARE(settings_->stationsMode(), QString("follow"));
        coord_->startRadio("ytst2");
        QTRY_COMPARE(requests("radio/start").size(), radios + 1);
        QTRY_COMPARE(queue_.at(0).id, QString("ytst2"));
        QTRY_VERIFY(!coord_->radioStarting());
    }

    void aStationStartsWithItsSeed() {
        playPlugin("seed1");
        const auto resolves = [this] {
            int n = 0;
            for (const auto& p : requests("song/stream")) n += p["track"].toObject()["id"].toString() == "seed1";
            return n;
        };
        QTRY_COMPARE(resolves(), 1);
        startStation("seed1");
        QVERIFY(state_.radioActive());
        QVERIFY(coord_->radioStarting());
        QTRY_COMPARE(queue_.count(), 6);
        QCOMPARE(queueIds().mid(0, 3), (QStringList{"seed1", "seed1_st1", "seed1_st2"}));
        QCOMPARE(queue_.currentIndex(), 0);
        QVERIFY(!coord_->radioStarting());
        QCOMPARE(state_.panelMode(), int(PlayerState::Queue));
        QCOMPARE(requests("source/station").last()["track"].toObject()["id"].toString(), QString("seed1"));
        QCOMPARE(requests("source/station").last()["track"].toObject()["source"].toString(), QString("soundcloud"));
        QCOMPARE(asked("radio/start", "seed1"), 0);
        QTest::qWait(100);
        QCOMPARE(resolves(), 1);
    }

    void aStationTopsUpFromItsSource() {
        playPlugin("seed2");
        startStation("seed2");
        QTRY_COMPARE(queue_.count(), 6);
        const int batches = requests("radio/nextBatch").size();
        QVERIFY(coord_->queueHasMore());
        coord_->loadMoreQueue();
        QTRY_COMPARE(queue_.count(), 11);
        QCOMPARE(queue_.at(10).id, QString("seed2_st10"));
        const QJsonObject p = requests("source/stationMore").last();
        QCOMPARE(p["continuation"].toString(), QString("c1:seed2"));
        QCOMPARE(p["count"].toInt(), 20);
        QCOMPARE(requests("radio/nextBatch").size(), batches);
        QVERIFY(state_.radioActive());
    }

    void aStationAdvancesPastItsLastRow() {
        playPlugin("seed3");
        startStation("seed3");
        QTRY_COMPARE(queue_.count(), 6);
        const int nexts = requests("radio/next").size();
        coord_->jumpQueue(5);
        QCOMPARE(state_.currentTrack().id, QString("seed3_st5"));
        coord_->next();
        QTRY_COMPARE(state_.currentTrack().id, QString("seed3_st6"));
        QCOMPARE(queue_.currentIndex(), 6);
        QCOMPARE(requests("radio/next").size(), nexts);
        QVERIFY(state_.radioActive());
    }

    void aStationWhosePluginGoesAwayStops() {
        playPlugin("goesaway1");
        startStation("goesaway1");
        QTRY_COMPARE(queue_.count(), 6);
        QSignalSpy failed(coord_.get(), &PlaybackCoordinator::radioFailed);
        coord_->loadMoreQueue();
        QTRY_COMPARE(failed.size(), 1);
        QCOMPARE(failed.at(0).at(0).toString(),
                 QString("SoundCloud is turned off. Turn it on in Settings → Sources."));
        QCOMPARE(failed.at(0).at(1).toInt(), -32050);
        QCOMPARE(queue_.count(), 6);
        QVERIFY(!state_.radioActive());
        const int more = requests("source/stationMore").size();
        coord_->loadMoreQueue();
        QTest::qWait(200);
        QCOMPARE(requests("source/stationMore").size(), more);
        QCOMPARE(queue_.count(), 6);
    }

    void aStationThatCannotStartSaysWhy() {
        coord_->playQueue(QJsonArray{sc("gone1"), sc("other1")}, 0);
        QSignalSpy failed(coord_.get(), &PlaybackCoordinator::radioFailed);
        startStation("gone1");
        QTRY_COMPARE(failed.size(), 1);
        QCOMPARE(failed.at(0).at(1).toInt(), -32050);
        QVERIFY(failed.at(0).at(0).toString().startsWith("SoundCloud is turned off."));
        QVERIFY(!state_.radioActive());
        QVERIFY(!coord_->radioStarting());
        QCOMPARE(queueIds(), (QStringList{"gone1", "other1"}));
    }

    void aStationWithNothingToPlayKeepsItsCode() {
        for (const QString& seed : {QStringLiteral("nothing1"), QStringLiteral("nosource1")}) {
            coord_->playQueue(QJsonArray{sc(seed), sc("other2")}, 0);
            QSignalSpy failed(coord_.get(), &PlaybackCoordinator::radioFailed);
            startStation(seed);
            QTRY_COMPARE(failed.size(), 1);
            QCOMPARE(failed.at(0).at(1).toInt(), -32051);
            QVERIFY(!state_.radioActive());
            QVERIFY(!coord_->radioStarting());
            QCOMPARE(queueIds(), (QStringList{seed, "other2"}));
        }
    }

    void aStationOfOnlySeenSongsStopsQuietly() {
        playPlugin("empty1");
        startStation("empty1");
        QTRY_COMPARE(queue_.count(), 6);
        QSignalSpy failed(coord_.get(), &PlaybackCoordinator::radioFailed);
        const int more = requests("source/stationMore").size();
        for (int i = 1; i <= 3; ++i) {
            coord_->loadMoreQueue();
            QTRY_COMPARE(requests("source/stationMore").size(), more + i);
            QTRY_VERIFY(!coord_->queueLoading());
        }
        QVERIFY(!state_.radioActive());
        coord_->loadMoreQueue();
        QTest::qWait(200);
        QCOMPARE(requests("source/stationMore").size(), more + 3);
        QCOMPARE(failed.size(), 0);
        QCOMPARE(queue_.count(), 6);
    }

    void aStationOfOnlyUnplayableSongsStopsQuietly_data() {
        QTest::addColumn<bool>("hide");
        QTest::addColumn<int>("rows");
        QTest::newRow("hide on") << true << 6;
        QTest::newRow("hide off") << false << 21;
    }
    void aStationOfOnlyUnplayableSongsStopsQuietly() {
        QFETCH(bool, hide);
        QFETCH(int, rows);
        settings_->setHideUnplayable(hide);
        QTRY_COMPARE(settings_->hideUnplayable(), hide);
        const QString seed = hide ? "unplay1" : "unplay2";
        playPlugin(seed);
        startStation(seed);
        QTRY_COMPARE(queue_.count(), 6);
        const int more = requests("source/stationMore").size();
        for (int i = 1; i <= 3; ++i) {
            coord_->loadMoreQueue();
            QTRY_COMPARE(requests("source/stationMore").size(), more + i);
            QTRY_VERIFY(!coord_->queueLoading());
        }
        QVERIFY(!state_.radioActive());
        QCOMPARE(queue_.count(), rows);
        settings_->setHideUnplayable(true);
        QTRY_VERIFY(settings_->hideUnplayable());
    }

    void aSpentStationEndsWithItsRows() {
        playPlugin("short1");
        startStation("short1");
        QTRY_COMPARE(queue_.count(), 6);
        QVERIFY(!state_.radioActive());
        const int more = requests("source/stationMore").size();
        const int batches = requests("radio/nextBatch").size();
        coord_->loadMoreQueue();
        QTest::qWait(200);
        QCOMPARE(requests("source/stationMore").size(), more);
        QCOMPARE(requests("radio/nextBatch").size(), batches);
    }

    void songRadioEndsTheStation() {
        playPlugin("seed4");
        startStation("seed4");
        QTRY_COMPARE(queue_.count(), 6);
        coord_->startRadio("ytseed");
        QTRY_COMPARE(queue_.at(0).id, QString("ytseed"));
        QVERIFY(state_.radioActive());
        const int more = requests("source/stationMore").size();
        const int batches = requests("radio/nextBatch").size();
        coord_->loadMoreQueue();
        QTRY_COMPARE(requests("radio/nextBatch").size(), batches + 1);
        QCOMPARE(requests("source/stationMore").size(), more);
        QTRY_VERIFY(!coord_->queueLoading());
    }

    void aLateBatchOfAnEndedStationLetsTheNewOneAdvance() {
        playPlugin("lag1");
        startStation("lag1");
        QTRY_COMPARE(queue_.count(), 6);
        coord_->loadMoreQueue();
        QTRY_COMPARE(requests("source/stationMore").last()["continuation"].toString(), QString("c1:lag1"));
        startStation("seed8");
        QTRY_COMPARE(queue_.at(0).id, QString("seed8"));
        QTRY_COMPARE(queue_.count(), 6);
        coord_->jumpQueue(5);
        coord_->next();
        QTRY_COMPARE(state_.currentTrack().id, QString("seed8_st6"));
        QCOMPARE(requests("source/stationMore").last()["continuation"].toString(), QString("c1:seed8"));
        QVERIFY(!queueIds().contains("lag1_st6"));
    }

    void aLateSongRadioBatchLetsTheStationAdvance() {
        coord_->startRadio("ytlate");
        QTRY_COMPARE(queue_.at(0).id, QString("ytlate"));
        const int batches = requests("radio/nextBatch").size();
        coord_->loadMoreQueue();
        QTRY_COMPARE(requests("radio/nextBatch").size(), batches + 1);
        playPlugin("seed9");
        startStation("seed9");
        QTRY_COMPARE(queue_.count(), 6);
        coord_->jumpQueue(5);
        coord_->next();
        QTRY_COMPARE(state_.currentTrack().id, QString("seed9_st6"));
        QVERIFY(!queueIds().contains("yb1"));
        QVERIFY(state_.radioActive());
    }

    void aShuffledStationFetchesWhenEveryRowIsDrawn() {
        playPlugin("shuf1");
        startStation("shuf1");
        QTRY_COMPARE(queue_.count(), 6);
        state_.setShuffle(true);
        const int more = requests("source/stationMore").size();
        for (int i : {5, 4, 3, 2, 1}) coord_->jumpQueue(i);
        QCOMPARE(queue_.currentIndex(), 1);
        QCOMPARE(requests("source/stationMore").size(), more);
        coord_->next();
        QTRY_VERIFY(queue_.count() > 6);
        QTRY_VERIFY(queue_.currentIndex() >= 6);
        QVERIFY(state_.currentTrack().id.startsWith("shuf1_st"));
        QCOMPARE(requests("source/stationMore").last()["continuation"].toString(), QString("c1:shuf1"));
        QVERIFY(state_.radioActive());
    }

    void aNewPlayDropsAStationStillStarting() {
        playPlugin("slow1");
        startStation("slow1");
        coord_->playQueue(QJsonArray{sc("q1"), sc("q2")}, 0);
        QVERIFY(!state_.radioActive());
        QTest::qWait(600);
        QCOMPARE(queueIds(), (QStringList{"q1", "q2"}));
        QVERIFY(!state_.radioActive());
        QVERIFY(!coord_->radioStarting());
    }
};

QTEST_MAIN(TestPluginStation)
#include "tst_pluginstation.moc"
