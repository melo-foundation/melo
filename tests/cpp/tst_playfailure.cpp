#include <QtTest>
#include <QSignalSpy>
#include <QDataStream>
#include <QDir>
#include <QFile>
#include <QUrl>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QScopeGuard>
#include <QTemporaryDir>
#include <gst/gst.h>
#include <memory>

#include "AudioEngine.h"
#include "PcmQueue.h"
#include "PlaybackCoordinator.h"
#include "PlayerState.h"
#include "QueueModel.h"
#include "SettingsStore.h"
#include "SidecarService.h"
#include "SuggestionsModel.h"
#include "VideoDeck.h"
#include "RpcClient.h"

// A track that cannot be loaded: the real PlaybackCoordinator against a fake
// sidecar (tests/cpp/data) that answers yt/getStream by video id and logs every request. Checks
// the failure the dialog shows, that nothing plays on, and what each answer asks.

class TestPlayFailure : public QObject {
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

    // every request the fake got, in order: {m, p}
    QList<QJsonObject> requests() const {
        QList<QJsonObject> out;
        QFile f(log_);
        if (!f.open(QIODevice::ReadOnly)) return out;
        for (const QByteArray& l : f.readAll().split('\n'))
            if (!l.trimmed().isEmpty()) out << QJsonDocument::fromJson(l).object();
        return out;
    }
    QList<QJsonObject> streamRequests(const QString& id) const {
        QList<QJsonObject> out;
        for (const auto& r : requests())
            if (r["m"].toString() == "yt/getStream" && r["p"].toObject()["videoId"].toString() == id)
                out << r["p"].toObject();
        return out;
    }
    static QJsonObject track(const QString& id) {
        return {{"id", id}, {"title", "Track " + id}, {"duration", 100.0}};
    }
    int asks(const QString& method, const QString& key, const QString& id) const {
        int n = 0;
        for (const auto& r : requests())
            if (r["m"].toString() == method && r["p"].toObject()[key].toString() == id) ++n;
        return n;
    }
    void fakeSet(const QJsonObject& o) {
        bool done = false;
        auto* c = sidecar_->call("fake/set", o);
        connect(c, &RpcCall::finished, this, [&done] { done = true; });
        QTRY_VERIFY_WITH_TIMEOUT(done, 3000);
    }
    // ticks as the engine sends them while the track plays, from `from` s
    void ticks(double from, int n = 4) {
        for (int i = 0; i < n; ++i) {
            QVERIFY(QMetaObject::invokeMethod(engine_.get(), "positionTick",
                                              Q_ARG(double, from + i), Q_ARG(double, 100.0)));
            QTest::qWait(60);
        }
    }
    // 10 s of VP8, 160x90
    QString videoClip() {
        const QString path = dir_.filePath("clip.webm");
        if (QFile::exists(path)) return QUrl::fromLocalFile(path).toString();
        GError* err = nullptr;
        GstElement* p = gst_parse_launch(qPrintable(QString(
            "videotestsrc num-buffers=250 pattern=ball ! video/x-raw,width=160,height=90,framerate=25/1 "
            "! vp8enc deadline=1 ! webmmux ! filesink location=\"%1\"").arg(path)), &err);
        if (!p || err) return {};
        gst_element_set_state(p, GST_STATE_PLAYING);
        GstBus* bus = gst_element_get_bus(p);
        GstMessage* m = gst_bus_timed_pop_filtered(bus, 20 * GST_SECOND,
            GstMessageType(GST_MESSAGE_EOS | GST_MESSAGE_ERROR));
        const bool ok = m && GST_MESSAGE_TYPE(m) == GST_MESSAGE_EOS;
        if (m) gst_message_unref(m);
        gst_object_unref(bus);
        gst_element_set_state(p, GST_STATE_NULL); gst_object_unref(p);
        return ok ? QUrl::fromLocalFile(path).toString() : QString();
    }
    // A fresh engine for each test that plays audio: after a 2 s file ends right after a seek
    // or a stop, the next deck in the same engine can stall before its first buffer.
    void freshPlayer() {
        coord_.reset();
        engine_.reset();
        engine_ = std::make_unique<AudioEngine>(pcm_);
        coord_ = std::make_unique<PlaybackCoordinator>(engine_.get(), sidecar_.get(), &state_,
                                                       &queue_, &suggestions_, settings_.get());
    }
    // a deck is heard when the mixer's output reaches the visualizer tap within 400 ms;
    // the position cannot tell, since a paused deck still buffers ahead
    bool heard() {
        pcm_.drain([](const float*, std::size_t) {});
        QTest::qWait(400);
        std::size_t floats = 0;
        pcm_.drain([&floats](const float*, std::size_t n) { floats += n; });
        return floats > 0;
    }
    // a fresh player with this crossfade, used on a click too
    void crossfadeOnSkip(double seconds) {
        freshPlayer();
        settings_->setCrossfadeSeconds(seconds);
        settings_->uiSet(QStringLiteral("crossfadeOnSkip"), seconds > 0);
        QTRY_COMPARE_WITH_TIMEOUT(settings_->crossfadeSeconds(), seconds, 3000);
        QTRY_COMPARE_WITH_TIMEOUT(settings_->uiGet("crossfadeOnSkip", false).toBool(), seconds > 0, 3000);
    }
    void playFails(const QStringList& ids, int start = 0) {
        QJsonArray arr;
        for (const auto& id : ids) arr.append(track(id));
        coord_->playQueue(arr, start);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 5000);
    }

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
        // built by pluginVideoComesFromTheAudioDeck; the fake sidecar reads it at start
        qputenv("MELO_FAKE_MUXED_URL", QUrl::fromLocalFile(dir_.filePath("muxed.ts")).toString().toLocal8Bit());
        // silence, 8 kHz mono 16-bit: 2 s for the short and whole tracks, 6 s for a fresh
        // resolve of the short ones, so Retry's seek lands inside the audio; 45 s outlasts a watchtime ping
        for (const auto& [name, secs] : {std::pair{"SHORT", 2u}, std::pair{"LONG", 6u}, std::pair{"QUIET", 30u},
                                         std::pair{"HUSH", 45u}}) {
            const QString wav = dir_.filePath(QString::fromLatin1(name) + ".wav");
            QFile f(wav);
            QVERIFY(f.open(QIODevice::WriteOnly));
            const quint32 rate = 8000, bytes = rate * 2 * secs;
            QDataStream d(&f);
            d.setByteOrder(QDataStream::LittleEndian);
            f.write("RIFF"); d << quint32(36 + bytes); f.write("WAVEfmt ");
            d << quint32(16) << quint16(1) << quint16(1) << rate << quint32(rate * 2) << quint16(2) << quint16(16);
            f.write("data"); d << bytes;
            f.write(QByteArray(int(bytes), '\0'));
            qputenv(QByteArray("MELO_FAKE_") + name + "_URL", QUrl::fromLocalFile(wav).toString().toLocal8Bit());
        }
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
    void cleanupTestCase() { coord_.reset(); settings_.reset(); sidecar_.reset(); engine_.reset(); }
    void init() { state_.clearFailure(); state_.setError(QString()); }

    void causeForEveryCode() {
        QCOMPARE(PlayerState::failCauseFor(-32040), QString("guestWall"));
        QCOMPARE(PlayerState::failCauseFor(-32041), QString("browserWall"));
        QCOMPARE(PlayerState::failCauseFor(-32042), QString("region"));
        QCOMPARE(PlayerState::failCauseFor(-32020), QString("dropped"));    // melo's own: the stream dropped
        QCOMPARE(PlayerState::failCauseFor(-32030), QString("network"));
        QCOMPARE(PlayerState::failCauseFor(-32001), QString("network"));   // RpcClient's timeout
        QCOMPARE(PlayerState::failCauseFor(-32002), QString("network"));   // the sidecar died
        QCOMPARE(PlayerState::failCauseFor(0), QString("other"));          // ok:false
        QCOMPARE(PlayerState::failCauseFor(-32000), QString("other"));
    }

    void failureCarriesCauseAndReason_data() {
        QTest::addColumn<QString>("id");
        QTest::addColumn<QString>("cause");
        QTest::addColumn<QString>("reason");
        QTest::newRow("guest wall") << "guestwall1" << "guestWall" << "YouTube is refusing guest playback from this address.";
        QTest::newRow("browser wall") << "browserwall1" << "browserWall"
                                      << "YouTube is refusing playback from this address, even with your browser's account.";
        QTest::newRow("network") << "network1" << "network" << "Network error";
        QTest::newRow("other") << "unavailable1" << "other" << "This video is unavailable";
    }
    void failureCarriesCauseAndReason() {
        QFETCH(QString, id);
        QFETCH(QString, cause);
        QFETCH(QString, reason);
        state_.setIsPlaying(true);   // the track before was playing
        playFails({id});
        QCOMPARE(state_.failCause(), cause);
        QCOMPARE(state_.failReason(), reason);
        QVERIFY(!state_.loading());
        QVERIFY(!state_.isPlaying());          // the bar does not claim it plays
        QCOMPARE(state_.currentTrack().id, id);   // stays on the track
        QVERIFY(state_.error().isEmpty());      // the dialog, not the fading card
        QCOMPARE(state_.failSource(), QString("youtube"));     // a bare id is YouTube
        QCOMPARE(state_.failSourceName(), QString("YouTube"));
    }

    // a plugin track's resolve fails: the plugin's own line reaches the dialog
    // state intact and the failure names the plugin's source, never YouTube
    void aPluginFailureKeepsItsOwnLineAndSource() {
        freshPlayer();
        state_.setSourceNames({{"fakesrc", "weebtube"}});
        QJsonArray arr{QJsonObject{{"id", "pf1"}, {"title", "Ep 1"}, {"duration", 30.0}, {"source", "fakesrc"}}};
        coord_->playQueue(arr, 0);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 10000);
        QCOMPARE(state_.failCause(), QString("other"));
        QCOMPARE(state_.failReason(), QString("weebtube: your pass expired — reload the episode in weebtube.cc"));
        QCOMPARE(state_.failSource(), QString("fakesrc"));
        QCOMPARE(state_.failSourceName(), QString("weebtube"));
        QVERIFY(!state_.failReason().contains("YouTube"));
        coord_->answerFailure("dismiss");
    }

    // with no sources map (plugins not yet listed), the name falls back to the id
    void aPluginFailureFallsBackToTheSourceId() {
        freshPlayer();
        state_.setSourceNames({});
        QJsonArray arr{QJsonObject{{"id", "pf2"}, {"title", "Ep 2"}, {"duration", 30.0}, {"source", "wt"}}};
        coord_->playQueue(arr, 0);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 10000);
        QCOMPARE(state_.failSource(), QString("wt"));
        QCOMPARE(state_.failSourceName(), QString("wt"));
        coord_->answerFailure("dismiss");
    }

    void retryAsksAgainFresh() {
        playFails({"guestwall2"});
        QCOMPARE(streamRequests("guestwall2").size(), 1);
        QVERIFY(!streamRequests("guestwall2").first().contains("fresh"));
        coord_->answerFailure("retry");
        QTRY_COMPARE(streamRequests("guestwall2").size(), 2);
        QCOMPARE(streamRequests("guestwall2").last()["fresh"].toBool(), true);
        QTRY_COMPARE(state_.failCause(), QString("guestWall"));   // still walled: shown again
    }

    // the relay gave up on the stream: the network failure on the same track, not the
    // next one, at where it stopped; Retry resumes there
    void aStreamTheRelayDroppedIsANetworkFailure() {
        freshPlayer();
        QJsonArray arr{track("dropped1"), track("unavailable9")};
        coord_->playQueue(arr, 0);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 10000);
        QCOMPARE(state_.failCause(), QString("dropped"));
        QCOMPARE(state_.failReason(), QString("There was a problem with playback."));
        QCOMPARE(queue_.currentIndex(), 0);
        QCOMPARE(state_.currentTrack().id, QString("dropped1"));
        QVERIFY(!state_.isPlaying());
        coord_->answerFailure("retry");
        QVERIFY2(state_.position() >= 1.0, qPrintable(QString::number(state_.position())));
        QTRY_COMPARE(streamRequests("dropped1").size(), 2);
        QCOMPARE(streamRequests("dropped1").last()["fresh"].toBool(), true);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 10000);   // dropped again
        QCOMPARE(state_.failCause(), QString("dropped"));
        coord_->answerFailure("dismiss");
    }

    // a stream that errors on its fresh resolve too: the plain network failure, and a
    // report that carries what the log line does
    void aStreamThatFailsTwiceSaysSoPlainly() {
        freshPlayer();
        coord_->playQueue(QJsonArray{track("broken1")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 10000);
        QCOMPARE(state_.failCause(), QString("dropped"));
        QCOMPARE(state_.failReason(), QString("There was a problem with playback."));
        QCOMPARE(sidecar_->streamStats(), QString("1 of 3 · walled 2"));
        QDir().mkpath(dir_.filePath("cfg/logs"));
        QFile lf(dir_.filePath("cfg/logs/melo.log"));
        QVERIFY(lf.open(QIODevice::WriteOnly));
        lf.write("[melo] an earlier line\n[melo] the line before the failure\n");
        lf.close();
        const QVariantMap r = settings_->writeReport("playback", coord_->lastFailure());
        QFile f(r.value("path").toString());
        // Text: the report has the platform's line endings, CRLF on Windows
        QVERIFY2(f.open(QIODevice::ReadOnly | QIODevice::Text), qPrintable(r.value("path").toString()));
        const QString text = QString::fromUtf8(f.readAll());
        QVERIFY(f.fileName().startsWith(dir_.filePath("cfg/reports/playback-")));
        QVERIFY2(text.contains("track: broken1\n"), qPrintable(text));
        QVERIFY2(text.contains("fast streams: 1 of 3 · walled 2\n"), qPrintable(text));
        // README.txt beside it: where the file goes and that the secrets are out
        QFile readme(dir_.filePath("cfg/reports/README.txt"));
        QVERIFY(readme.open(QIODevice::ReadOnly | QIODevice::Text));
        const QString how = QString::fromUtf8(readme.readAll());
        QVERIFY2(how.contains("https://github.com/melo-foundation/melo/issues/new?template=bug_report.yml"), qPrintable(how));
        QVERIFY(how.contains("newest .txt file"));
        QVERIFY(how.contains("\"Report file\" box"));
        QVERIFY(how.contains("https://discord.gg/T2jHMX6AcG"));
        QVERIFY(how.contains("tokens are removed"));
        QVERIFY(how.contains("\"Steps to reproduce\""));
        // a detail is redacted as the log is
        const QVariantMap r2 = settings_->writeReport("redact", {{"url", "https://rr1.googlevideo.com/videoplayback?sig=abc"},
                                                                   {"header", "Cookie: SAPISID=secret123"}});
        QFile f2(r2.value("path").toString());
        QVERIFY(f2.open(QIODevice::ReadOnly | QIODevice::Text));
        const QString text2 = QString::fromUtf8(f2.readAll());
        QVERIFY2(!text2.contains("secret123") && !text2.contains("googlevideo.com/videoplayback"), qPrintable(text2));
        QVERIFY(text.contains("cause: dropped\n"));
        QVERIFY(text.contains("kind: playback\n"));
        QVERIFY(text.contains("--- last 2 lines of melo.log ---\n[melo] an earlier line\n[melo] the line before the failure"));
        QVERIFY(text.contains("code: -32020\n"));
        QVERIFY(text.contains("relay: ok\n"));
        QVERIFY(!text.contains("pipelineError: -\n"));
        QVERIFY(r.value("folder").toString().startsWith("file://"));
        coord_->answerFailure("dismiss");
    }

    // an end well short of the listed length with no word from the relay is the real end
    // under a wrong length: it moves on
    void anEarlyEndWithoutTheRelaysWordAdvances() {
        freshPlayer();
        QJsonArray arr{track("short1"), track("unavailable9")};
        coord_->playQueue(arr, 0);
        QTRY_COMPARE_WITH_TIMEOUT(queue_.currentIndex(), 1, 10000);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 5000);
        QCOMPARE(state_.failCause(), QString("other"));   // unavailable9's own failure
        coord_->answerFailure("dismiss");
    }

    // the relay's word can arrive just after the end: it still counts
    void theRelaysWordJustAfterTheEndCounts() {
        freshPlayer();
        QSignalSpy ended(engine_.get(), &AudioEngine::trackEnded);
        QJsonArray arr{track("short2"), track("unavailable9")};
        coord_->playQueue(arr, 0);
        QTRY_COMPARE_WITH_TIMEOUT(ended.count(), 1, 10000);
        QCOMPARE(queue_.currentIndex(), 0);
        emit sidecar_->streamDropped(QStringLiteral("file:///another"), 1);   // not this stream
        QVERIFY(state_.failCause().isEmpty());
        emit sidecar_->streamDropped(qEnvironmentVariable("MELO_FAKE_SHORT_URL"), 4321);
        QCOMPARE(state_.failCause(), QString("dropped"));
        QCOMPARE(state_.failReason(), QString("There was a problem with playback."));
        QCOMPARE(state_.currentTrack().id, QString("short2"));
        // Retry plays again from where it stopped
        coord_->answerFailure("retry");
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 1.2, 5000);
        QTRY_COMPARE_WITH_TIMEOUT(queue_.currentIndex(), 1, 10000);   // no word this time: it moves on
        QTRY_COMPARE_WITH_TIMEOUT(state_.failCause(), QString("other"), 5000);
        coord_->answerFailure("dismiss");
    }

    // the player reconnected after the relay gave up and the stream flowed again: its end is real
    void aStreamThatFlowsAgainEndsNormally() {
        freshPlayer();
        const QString url = qEnvironmentVariable("MELO_FAKE_SHORT_URL");
        QJsonArray arr{track("short3"), track("unavailable9")};
        coord_->playQueue(arr, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying(), 10000);
        emit sidecar_->streamDropped(url, 4321);
        emit sidecar_->streamResumed(url);
        QTRY_COMPARE_WITH_TIMEOUT(queue_.currentIndex(), 1, 10000);
        QTRY_COMPARE_WITH_TIMEOUT(state_.failCause(), QString("other"), 5000);
        coord_->answerFailure("dismiss");
    }

    // the queue ran out: play starts the last track again
    void playAfterTheQueueRanOutStartsItAgain() {
        freshPlayer();
        QJsonArray arr{track("whole1")};
        coord_->playQueue(arr, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying(), 10000);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.isPlaying(), 10000);   // played to its end
        QVERIFY(state_.failCause().isEmpty());
        QCOMPARE(streamRequests("whole1").size(), 1);
        coord_->togglePlay();
        QTRY_COMPARE(streamRequests("whole1").size(), 2);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying(), 10000);
        coord_->stop();
    }

    // Plugins hear one trackChanged per play: the resolve's length alone is not a new track.
    void aPlayTellsPluginsOfItsTrackOnce() {
        freshPlayer();
        QJsonArray arr{track("whole6")};
        coord_->playQueue(arr, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying(), 10000);
        QTRY_COMPARE(state_.duration(), 2.0);
        QTest::qWait(300);
        int told = 0;
        for (const auto& r : requests())
            if (r["m"].toString() == "player/event" && r["p"].toObject()["type"].toString() == "trackChanged"
                && r["p"].toObject()["payload"].toObject()["track"].toObject()["id"].toString() == "whole6")
                ++told;
        QCOMPARE(told, 1);
        coord_->stop();
    }

    void skipPlaysTheNextTrack() {
        playFails({"unavailable2", "guestwall3"});
        QCOMPARE(queue_.currentIndex(), 0);
        coord_->answerFailure("skip");
        QCOMPARE(queue_.currentIndex(), 1);
        QTRY_COMPARE(state_.currentTrack().id, QString("guestwall3"));
        QTRY_COMPARE(streamRequests("guestwall3").size(), 1);
    }

    void browserAnswerSwitchesCookiesThenRetries() {
        playFails({"guestwall4"});
        const int before = requests().size();
        coord_->answerFailure("browser");
        QTRY_COMPARE(streamRequests("guestwall4").size(), 2);
        const auto after = requests().mid(before);
        int setAt = -1, streamAt = -1;
        for (int i = 0; i < after.size(); ++i) {
            const auto& r = after[i];
            if (r["m"].toString() == "settings/set"
                && r["p"].toObject()["patch"].toObject()["streamCookieSource"].toString() == "browser") setAt = i;
            if (r["m"].toString() == "yt/getStream" && streamAt < 0) streamAt = i;
        }
        QVERIFY(setAt >= 0);
        QVERIFY(setAt < streamAt);
        QCOMPARE(streamRequests("guestwall4").last()["fresh"].toBool(), true);
    }

    // a test instance keeps its own yt-dlp: an update never touches the user's binary
    void configDirKeepsItsOwnYtdlp() {
        QString path;
        for (const auto& r : requests())
            if (r["m"].toString() == "initialize") path = r["p"].toObject()["ytdlpPath"].toString();
#ifdef Q_OS_WIN
        QCOMPARE(path, dir_.filePath("cfg/bin/yt-dlp.exe"));
#else
        QCOMPARE(path, dir_.filePath("cfg/bin/yt-dlp"));
#endif
    }

    void updateAnswerPullsNightlyThenRetries() {
        playFails({"browserwall2"});
        coord_->answerFailure("update");
        QTRY_COMPARE(streamRequests("browserwall2").size(), 2);
        bool asked = false;
        for (const auto& r : requests())
            if (r["m"].toString() == "ytdlp/setChannel" && r["p"].toObject()["channel"].toString() == "nightly") asked = true;
        QVERIFY(asked);
        QCOMPARE(streamRequests("browserwall2").last()["fresh"].toBool(), true);
    }

    void dismissOnlyCloses() {
        playFails({"network2"});
        coord_->answerFailure("dismiss");
        QVERIFY(state_.failCause().isEmpty());
        QTest::qWait(200);
        QCOMPARE(streamRequests("network2").size(), 1);
        QCOMPARE(state_.currentTrack().id, QString("network2"));
    }

    // A walled prefetch stays silent and is asked once, not on every tick.
    void prefetchFailureIsSilentAndNotRepeated() {
        playFails({"guestwall5", "unavailable3"});
        for (int i = 0; i < 6; ++i) {
            QVERIFY(QMetaObject::invokeMethod(engine_.get(), "positionTick",
                                              Q_ARG(double, 1.0 + i), Q_ARG(double, 100.0)));
            QTest::qWait(60);
        }
        QTRY_COMPARE(streamRequests("unavailable3").size(), 1);
        QTest::qWait(200);
        QCOMPARE(streamRequests("unavailable3").size(), 1);
        QCOMPARE(state_.failCause(), QString("guestWall"));   // the playing track's, untouched
    }

    // A plays with video wanted and A's next is prefetched, video goes off (Now Playing
    // left), a new queue B starts, video comes back on: A's next is not asked for as B's.
    void videoForTheNextTrackFollowsTheQueueNowPlaying() {
        freshPlayer();
        state_.setVideoSupported(true);
        state_.setVideoWanted(true);
        coord_->playQueue(QJsonArray{track("short000001"), track("short000002")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("short000001"), 5000);
        for (int i = 0; i < 6; ++i) {   // near the end: the next track is prefetched
            QVERIFY(QMetaObject::invokeMethod(engine_.get(), "positionTick",
                                              Q_ARG(double, 90.0 + i), Q_ARG(double, 100.0)));
            QTest::qWait(60);
        }
        QTRY_VERIFY_WITH_TIMEOUT(!streamRequests("short000002").isEmpty(), 3000);
        state_.setVideoWanted(false);
        QTest::qWait(100);
        const qsizetype before = requests().size();
        coord_->playQueue(QJsonArray{track("short000003"), track("short000004")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("short000003"), 5000);
        state_.setVideoWanted(true);
        QTest::qWait(300);
        QStringList asked;
        const auto all = requests();
        for (qsizetype i = before; i < all.size(); ++i)
            if (all[i]["m"].toString() == QLatin1String("yt/getVideoStream")) asked << all[i]["p"].toObject()["videoId"].toString();
        qInfo() << "video asked after the new queue:" << asked;
        QVERIFY2(!asked.contains("short000002"), qPrintable("the old queue's next was asked: " + asked.join(",")));
        QVERIFY(asked.contains("short000003"));
    }

    // A picture that dies on the playing track is asked for once more, and only once.
    void aPictureThatDiesIsAskedForOnceMore() {
        freshPlayer();
        fakeSet({{"videoUrl", "file:///nonexistent/melo-video.webm"}, {"videoDelayMs", 0}});
        state_.setVideoSupported(true);
        state_.setVideoWanted(false);
        state_.setVideoWanted(true);
        coord_->playQueue(QJsonArray{track("quiet20")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(asks("yt/getVideoStream", "videoId", "quiet20"), 2, 5000);
        QTest::qWait(1500);
        QCOMPARE(asks("yt/getVideoStream", "videoId", "quiet20"), 2);
        QVERIFY(state_.isPlaying());
        coord_->stop();
        state_.setVideoWanted(false);
        fakeSet({{"videoUrl", ""}});
        VideoDeck::joinAllTeardowns();
    }

    // The next track's picture answering after that track already started does
    // not stop the track after it from being prepared.
    void aLateAnswerForTheNextPictureDoesNotBlockTheOneAfter() {
        freshPlayer();
        fakeSet({{"videoUrl", ""}, {"videoDelayMs", 1500}});
        state_.setVideoSupported(true);
        state_.setVideoWanted(false);
        state_.setVideoWanted(true);
        coord_->playQueue(QJsonArray{track("quiet21"), track("quiet22"), track("quiet23")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("quiet21"), 5000);
        state_.setLoading(false);
        ticks(1);
        QTRY_COMPARE_WITH_TIMEOUT(asks("yt/getVideoStream", "videoId", "quiet22"), 1, 3000);
        coord_->next();   // before quiet22's picture answers
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("quiet22"), 5000);
        ticks(1);
        QTRY_VERIFY_WITH_TIMEOUT(!streamRequests("quiet23").isEmpty(), 3000);
        QTRY_COMPARE_WITH_TIMEOUT(asks("yt/getVideoStream", "videoId", "quiet23"), 1, 1000);
        coord_->stop();
        state_.setVideoWanted(false);
        fakeSet({{"videoDelayMs", 0}});
    }

    // Next pressed while the next track's silence scan is still running takes the
    // slow path; the picture prepared for it is used, not asked for again.
    void aPreparedPictureSurvivesTheSlowPath() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        freshPlayer();
        settings_->setSilenceSkip(true);
        fakeSet({{"videoUrl", clip}, {"videoDelayMs", 0}, {"silenceDelayMs", 4000}});
        state_.setVideoSupported(true);
        state_.setVideoWanted(false);
        state_.setVideoWanted(true);
        coord_->playQueue(QJsonArray{track("quiet24"), track("quiet25")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("quiet24"), 5000);
        state_.setLoading(false);
        ticks(1);
        QTRY_COMPARE_WITH_TIMEOUT(asks("yt/getVideoStream", "videoId", "quiet25"), 1, 3000);
        QTest::qWait(500);   // the prepared deck prerolls
        coord_->next();
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == QString("quiet25") && !state_.loading(), 5000);
        QVERIFY(engine_->hasVideoDeck());
        QTest::qWait(500);
        QCOMPARE(asks("yt/getVideoStream", "videoId", "quiet25"), 1);
        coord_->stop();
        state_.setVideoWanted(false);
        settings_->setSilenceSkip(false);
        fakeSet({{"videoUrl", ""}, {"silenceDelayMs", 0}});
        VideoDeck::joinAllTeardowns();
    }

    // Video hidden for less than the release delay keeps its deck and is not asked for
    // again; hidden for the whole delay, the deck goes.
    void hiddenVideoIsReleasedAfterTheDelay() {
        QCOMPARE(PlaybackCoordinator::kVideoReleaseMs, 60000);
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        freshPlayer();
        coord_->setVideoReleaseMs(600);
        fakeSet({{"videoUrl", clip}, {"videoDelayMs", 0}});
        state_.setVideoSupported(true);
        state_.setVideoWanted(false);
        state_.setVideoWanted(true);
        coord_->playQueue(QJsonArray{track("quiet26")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->hasVideoDeck(), 5000);
        state_.setVideoWanted(false);
        QTest::qWait(300);
        state_.setVideoWanted(true);
        QTest::qWait(600);
        QVERIFY(engine_->hasVideoDeck());
        QCOMPARE(asks("yt/getVideoStream", "videoId", "quiet26"), 1);
        state_.setVideoWanted(false);
        QTest::qWait(300);
        QVERIFY(engine_->hasVideoDeck());
        QTRY_VERIFY_WITH_TIMEOUT(!engine_->hasVideoDeck(), 2000);
        QVERIFY(state_.isPlaying());
        coord_->stop();
        fakeSet({{"videoUrl", ""}});
        VideoDeck::joinAllTeardowns();
    }

    // A plugin's video: true stream is one download: its audio deck decodes the
    // picture, nothing asks for a second stream, and with video off the picture
    // is not decoded. Without video: true there is no picture; YouTube still asks.
    void pluginVideoComesFromTheAudioDeck() {
        // 30 s of H.264 + MP3 in MPEG-TS, a keyframe every 10 frames
        const QString ts = dir_.filePath("muxed.ts");
        GError* err = nullptr;
        GstElement* enc = gst_parse_launch(qPrintable(QString(
            "videotestsrc num-buffers=750 ! video/x-raw,width=320,height=240,framerate=25/1 ! "
            "openh264enc gop-size=10 ! h264parse ! mpegtsmux name=m ! filesink location=%1 "
            "audiotestsrc num-buffers=1300 ! audioconvert ! lamemp3enc ! mpegaudioparse ! m.").arg(ts)), &err);
        if (!enc) QSKIP("no openh264enc or lamemp3enc to build the muxed stream");
        gst_element_set_state(enc, GST_STATE_PLAYING);
        GstMessage* done = gst_bus_timed_pop_filtered(gst_element_get_bus(enc), 20 * GST_SECOND,
                                                      GstMessageType(GST_MESSAGE_EOS | GST_MESSAGE_ERROR));
        const bool ok = done && GST_MESSAGE_TYPE(done) == GST_MESSAGE_EOS;
        if (done) gst_message_unref(done);
        gst_element_set_state(enc, GST_STATE_NULL);
        gst_object_unref(enc);
        if (!ok) QSKIP("the muxed stream could not be encoded");

        auto pluginTrack = [](const QString& id) {
            return QJsonObject{{"id", id}, {"title", "Track " + id}, {"duration", 30.0}, {"source", "fakesrc"}};
        };
        freshPlayer();
        state_.setVideoSupported(true);
        state_.setVideoWanted(false);   // the fresh engine hears only a change
        state_.setVideoWanted(true);
        coord_->playQueue(QJsonArray{pluginTrack("pv1")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->videoFromAudioDeck(), 5000);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->muxedFramesIn() > 5, 5000);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->videoView().main != nullptr, 5000);
        QCOMPARE(asks("plugin/resolveStream", "trackId", "pv1"), 1);
        QCOMPARE(asks("yt/getVideoStream", "videoId", "pv1"), 0);

        // video off: the compressed picture stops at the gate
        state_.setVideoWanted(false);
        QVERIFY(!engine_->videoFromAudioDeck());
        QTest::qWait(200);
        const uint64_t off = engine_->muxedFramesIn();
        QTest::qWait(800);
        QCOMPARE(engine_->muxedFramesIn(), off);
        QVERIFY(state_.isPlaying());
        // and back on: decoding resumes from the next keyframe, no new fetch
        state_.setVideoWanted(true);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->muxedFramesIn() > off, 3000);
        QCOMPARE(asks("plugin/resolveStream", "trackId", "pv1"), 1);
        coord_->stop();

        freshPlayer();
        coord_->playQueue(QJsonArray{pluginTrack("pa1")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying(), 10000);
        QTest::qWait(300);
        QVERIFY(!engine_->hasVideoDeck());
        QVERIFY(!engine_->videoFromAudioDeck());
        QCOMPARE(asks("yt/getVideoStream", "videoId", "pa1"), 0);
        coord_->stop();

        freshPlayer();
        coord_->playQueue(QJsonArray{track("short9")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(asks("yt/getVideoStream", "videoId", "short9"), 1, 5000);
        coord_->stop();
        state_.setVideoWanted(false);
    }
    // Next while the new track's suggestions load: the old list's autoplay is this track, which is not played again
    void aStaleAutoplayIsNotPlayedAgain() {
        fakeSet({{"next", QJsonObject{{"quiet600", "quiet601"}, {"quiet601", "quiet602"}}},
                 {"nextDelayMs", QJsonObject{{"quiet601", 3000}}}});
        freshPlayer();
        coord_->playTrackData(track("quiet600"));
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QTRY_COMPARE_WITH_TIMEOUT(suggestions_.autoplayTrack().id, QString("quiet601"), 3000);
        coord_->next();
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("quiet601"), 3000);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading(), 10000);
        const qsizetype asked = streamRequests("quiet601").size();
        coord_->next();
        QTest::qWait(300);
        QCOMPARE(streamRequests("quiet601").size(), asked);
        QCOMPARE(state_.currentTrack().id, QString("quiet601"));
        coord_->stop();
    }

    // the previous track's autoplay is not prefetched while this track's suggestions load
    void aLoadingListsAutoplayIsNotPrefetched() {
        fakeSet({{"next", QJsonObject{{"quiet610", "quiet619"}, {"quiet611", "quiet612"}}},
                 {"nextDelayMs", QJsonObject{{"quiet611", 2000}}}});
        freshPlayer();
        coord_->playQueue(QJsonArray{track("quiet610"), track("quiet611")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QTRY_COMPARE_WITH_TIMEOUT(suggestions_.autoplayTrack().id, QString("quiet619"), 3000);
        coord_->next();
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == "quiet611" && !state_.loading(), 10000);
        ticks(1, 2);
        QTest::qWait(300);
        QVERIFY(streamRequests("quiet619").isEmpty());
        QTRY_COMPARE_WITH_TIMEOUT(suggestions_.autoplayTrack().id, QString("quiet612"), 3000);
        ticks(3, 2);
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("quiet612").size(), 1, 3000);
        coord_->stop();
    }
    // a click made while a track plays, then Pause before the click's stream comes:
    // what is heard stops, and the clicked track starts paused
    void aPauseWhileATrackLoadsHolds_data() {
        QTest::addColumn<double>("crossfade");
        QTest::newRow("crossfade on skip") << 2.0;
        QTest::newRow("hard cut") << 0.0;
    }
    void aPauseWhileATrackLoadsHolds() {
        QFETCH(double, crossfade);
        crossfadeOnSkip(crossfade);
        const QJsonArray rows{track("quiet60"), track("quiet61"), track("slow1")};
        coord_->playQueue(rows, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QVERIFY(heard());
        coord_->playQueue(rows, 2);
        QVERIFY(state_.loading());
        QCOMPARE(heard(), crossfade > 0);   // a crossfade's outgoing track plays on
        coord_->togglePlay();
        QVERIFY(!state_.isPlaying());
        QVERIFY(!heard());
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading(), 5000);
        QCOMPARE(state_.currentTrack().id, QString("slow1"));
        QTest::qWait(300);
        QVERIFY(!state_.isPlaying());
        QVERIFY(engine_->paused());
        QVERIFY(!heard());
        coord_->togglePlay();
        QVERIFY(state_.isPlaying());
        QVERIFY(heard());
        coord_->stop();
        crossfadeOnSkip(0);
    }

    // Pause then Play while the click's stream resolves: the outgoing track carries on
    // and the clicked one starts playing
    void aPlayAfterThatPauseStartsTheTrack_data() { aPauseWhileATrackLoadsHolds_data(); }
    void aPlayAfterThatPauseStartsTheTrack() {
        QFETCH(double, crossfade);
        crossfadeOnSkip(crossfade);
        const QJsonArray rows{track("quiet62"), track("quiet63"), track("slow2")};
        coord_->playQueue(rows, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QVERIFY(heard());
        coord_->playQueue(rows, 2);
        QVERIFY(state_.loading());
        coord_->togglePlay();
        QVERIFY(!state_.isPlaying());
        QVERIFY(!heard());
        coord_->togglePlay();
        QVERIFY(state_.isPlaying());
        QVERIFY(!engine_->paused());
        QCOMPARE(heard(), crossfade > 0);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading(), 5000);
        QCOMPARE(state_.currentTrack().id, QString("slow2"));
        QVERIFY(state_.isPlaying());
        QVERIFY(!engine_->paused());
        QVERIFY(heard());
        coord_->stop();
        crossfadeOnSkip(0);
    }

    // Pause in one action for a load started while nothing plays: the bar's button, or a
    // pause from MPRIS or a plugin (pauseBuiltin, asked only while playing)
    void aLoadStartedWhilePausedPausesInOneAction_data() {
        QTest::addColumn<bool>("builtin");
        QTest::newRow("toggle") << false;
        QTest::newRow("pauseBuiltin") << true;
    }
    void aLoadStartedWhilePausedPausesInOneAction() {
        QFETCH(bool, builtin);
        freshPlayer();
        const QJsonArray rows{track("quiet72"), track("quiet73"), track("slow3")};
        coord_->playQueue(rows, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        coord_->togglePlay();
        QVERIFY(!state_.isPlaying());
        coord_->playQueue(rows, 2);
        QVERIFY(state_.loading());
        QVERIFY(state_.isPlaying());
        if (builtin) coord_->pauseBuiltin();
        else coord_->togglePlay();
        QVERIFY(!state_.isPlaying());
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading(), 5000);
        QCOMPARE(state_.currentTrack().id, QString("slow3"));
        QTest::qWait(300);
        QVERIFY(!state_.isPlaying());
        QVERIFY(!heard());
        coord_->stop();
    }

    // Stop while a click loads: nothing heard, the track waits paused at its start
    void aStopWhileATrackLoadsHolds() {
        crossfadeOnSkip(2);
        const QJsonArray rows{track("quiet74"), track("quiet75"), track("slow4")};
        coord_->playQueue(rows, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        coord_->playQueue(rows, 2);
        coord_->stop();
        QVERIFY(!state_.isPlaying());
        QVERIFY(!heard());
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading(), 5000);
        QCOMPARE(state_.currentTrack().id, QString("slow4"));
        QTest::qWait(300);
        QVERIFY(!state_.isPlaying());
        QVERIFY(!heard());
        QCOMPARE(state_.position(), 0.0);
        coord_->togglePlay();
        QVERIFY(heard());
        coord_->stop();
        crossfadeOnSkip(0);
    }

    // Next with nothing after it while a held load resolves: the outgoing track goes, and
    // Play starts the track the bar names
    void aNextWithNoTargetDropsTheHeldOutgoingTrack() {
        crossfadeOnSkip(2);
        const QJsonArray rows{track("quiet76"), track("slow5")};
        coord_->playQueue(rows, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        coord_->playQueue(rows, 1);
        coord_->togglePlay();
        QVERIFY(engine_->hasDeck());   // the outgoing track, held
        coord_->next();
        QVERIFY(!state_.loading());
        QCOMPARE(state_.currentTrack().id, QString("slow5"));
        QVERIFY(!state_.isPlaying());
        QVERIFY(!engine_->hasDeck());
        coord_->togglePlay();
        QVERIFY(state_.loading());
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("slow5").size(), 2, 3000);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading(), 5000);
        QVERIFY(state_.isPlaying());
        QVERIFY(heard());
        coord_->stop();
        crossfadeOnSkip(0);
    }

    // Pause while Update yt-dlp runs: the track it retries starts paused
    void aPauseDuringTheUpdateHolds() {
        freshPlayer();
        coord_->playQueue(QJsonArray{track("wallonce1")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.failCause(), QString("guestWall"), 5000);
        fakeSet({{"channelDelayMs", 1000}});
        coord_->answerFailure("update");
        QVERIFY(state_.loading());
        QVERIFY(state_.isPlaying());
        coord_->togglePlay();
        QVERIFY(!state_.isPlaying());
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("wallonce1").size(), 2, 5000);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading(), 5000);
        QTest::qWait(300);
        QVERIFY(state_.failCause().isEmpty());
        QVERIFY(!state_.isPlaying());
        QVERIFY(!heard());
        fakeSet({{"channelDelayMs", 0}});
        coord_->stop();
    }

    // Next during a load with only radio left, then a click before radio answers:
    // radio's empty answer leaves the clicked song playing
    void aClickBeforeRadioAnswersKeepsPlaying() {
        freshPlayer();
        coord_->playQueue(QJsonArray{track("quiet80"), track("slow9")}, 1);
        QVERIFY(state_.loading());
        state_.setRadioActive(true);
        fakeSet({{"radioDelayMs", 1000}});
        coord_->next();
        coord_->playQueue(QJsonArray{track("quiet81")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QTRY_VERIFY_WITH_TIMEOUT(asks("radio/next", "", "") > 0, 3000);
        QTest::qWait(1500);   // radio has answered
        QCOMPARE(state_.currentTrack().id, QString("quiet81"));
        QVERIFY(state_.isPlaying());
        QVERIFY(engine_->hasDeck());
        QVERIFY(heard());
        fakeSet({{"radioDelayMs", 0}});
        state_.setRadioActive(false);
        coord_->stop();
    }

    // Off mid-play ends the session at once: no 30 s ping after it, nor a final one at the next song
    void sendPlaybackOffMidPlayEndsTheSession() {
        freshPlayer();
        fakeSet({{"cpn", true}});
        const auto on = qScopeGuard([this] { settings_->setSendPlayback(true); });
        coord_->playQueue(QJsonArray{track("hush1450001")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() >= 1.0, 5000);
        QTRY_COMPARE_WITH_TIMEOUT(asks("report/delayplay", "videoId", "hush1450001"), 1, 3000);
        settings_->setSendPlayback(false);
        QTRY_VERIFY_WITH_TIMEOUT(!settings_->sendPlayback(), 3000);
        const qsizetype off = requests().size();
        QTest::qWait(31000);
        QVERIFY(state_.isPlaying());
        coord_->playTrackData(track("hush1460001"));
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading() && state_.isPlaying(), 5000);
        coord_->stop();
        QTest::qWait(300);
        const QList<QJsonObject> after = requests().mid(off);
        for (const auto& r : after) QVERIFY2(!r["m"].toString().startsWith("report/"), qPrintable(r["m"].toString()));
        fakeSet({{"cpn", false}});
    }
};

QTEST_MAIN(TestPlayFailure)
#include "tst_playfailure.moc"
