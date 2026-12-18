#include <QtTest>
#include <QScopeGuard>
#include <QSignalSpy>
#include <QDataStream>
#include <QDir>
#include <QProcess>
#include <QRegularExpression>
#include <QFile>
#include <QUrl>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QTemporaryDir>
#include <gst/gst.h>
#include <algorithm>
#include <iterator>
#include <memory>

#include "AudioEngine.h"
#include "LogCapture.h"
#include "PcmQueue.h"
#include "PlaybackCoordinator.h"
#include "PlayerState.h"
#include "QueueModel.h"
#include "SettingsStore.h"
#include "SidecarService.h"
#include "SuggestionsModel.h"
#include "SourceDeck.h"
#include "VideoDeck.h"
#include "RpcClient.h"
#include "SyncMap.h"
#include "AvSync.h"
#include <QRandomGenerator>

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
            if (r["m"].toString() == "song/stream" && r["p"].toObject()["track"].toObject()["id"].toString() == id)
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
        QTRY_VERIFY_WITH_TIMEOUT(done, 10000);
    }
    void ticks(double from, int n = 4) {
        for (int i = 0; i < n; ++i) {
            QVERIFY(QMetaObject::invokeMethod(engine_.get(), "positionTick",
                                              Q_ARG(double, from + i), Q_ARG(double, 100.0)));
            QTest::qWait(60);
        }
    }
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
    void freshPlayer() {
        coord_.reset();
        engine_.reset();
        engine_ = std::make_unique<AudioEngine>(pcm_);
        coord_ = std::make_unique<PlaybackCoordinator>(engine_.get(), sidecar_.get(), &state_,
                                                       &queue_, &suggestions_, settings_.get());
    }
    QString heardDir() const { return dir_.filePath("run/melo-heard"); }
    QStringList heardFiles() const { return QDir(heardDir()).entryList(QDir::Files); }
    QList<QJsonObject> heardRequests(const QString& copy) const {
        QList<QJsonObject> out;
        for (const auto& r : requests())
            if (r["m"].toString() == "song/heard" && r["p"].toObject()["copy"].toString() == copy) out << r;
        return out;
    }
    bool heard() {
        pcm_.drain([](const float*, std::size_t) {});
        QTest::qWait(400);
        std::size_t floats = 0;
        pcm_.drain([&floats](const float*, std::size_t n) { floats += n; });
        return floats > 0;
    }
    void crossfadeOnSkip(double seconds) {
        freshPlayer();
        settings_->setCrossfadeSeconds(seconds);
        settings_->uiSet(QStringLiteral("crossfadeOnSkip"), seconds > 0);
        QTRY_COMPARE_WITH_TIMEOUT(settings_->crossfadeSeconds(), seconds, 3000);
        QTRY_COMPARE_WITH_TIMEOUT(settings_->uiGet("crossfadeOnSkip", false).toBool(), seconds > 0, 3000);
    }
    void setHide(bool on) {
        settings_->setHideUnplayable(on);
        QTRY_COMPARE_WITH_TIMEOUT(settings_->hideUnplayable(), on, 3000);
    }
    static QJsonObject pluginSong(const QString& id) {
        return {{"id", id}, {"title", "Song " + id}, {"duration", 30.0}, {"source", "fakesrc"}};
    }
    QStringList queueIds() const {
        QStringList out;
        for (int i = 0; i < queue_.count(); ++i) out << queue_.at(i).id;
        return out;
    }
    bool rowPlayable(int row) const {
        return queue_.data(queue_.index(row), queue_.roleNames().key("playable")).toBool();
    }
    void playFails(const QStringList& ids, int start = 0) {
        QJsonArray arr;
        for (const auto& id : ids) arr.append(track(id));
        coord_->playQueue(arr, start);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 5000);
    }

    QList<QJsonObject> plays(const QString& method) const {
        QList<QJsonObject> out;
        for (const auto& r : requests())
            if (r["m"].toString() == "plays/" + method) out << r["p"].toObject();
        return out;
    }
    QList<QJsonObject> playsAdded(const QString& trackId) const {
        QList<QJsonObject> out;
        for (const auto& p : plays("add"))
            if (p["track"].toObject()["id"].toString() == trackId) out << p;
        return out;
    }
    QList<QJsonObject> playsOf(const QString& method, const QString& key) const {
        QList<QJsonObject> out;
        for (const auto& p : plays(method))
            if (p["key"].toString() == key) out << p;
        return out;
    }
    qsizetype logIndex(const QString& method, const QString& key) const {
        const QList<QJsonObject> all = requests();
        for (qsizetype i = 0; i < all.size(); ++i)
            if (all[i]["m"].toString() == "plays/" + method && all[i]["p"].toObject()["key"].toString() == key) return i;
        return -1;
    }
    void countFast() { coord_->setPlayRulesForTest(PlayCount::Rules{4, 1}); }
    void loadPaused(const QString& id) {
        freshPlayer();
        countFast();
        coord_->playQueue(QJsonArray{track(id)}, 0);
        QVERIFY(state_.loading());
        coord_->togglePlay();
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading(), 5000);
        QVERIFY(engine_->paused());
    }
    void tick(double pos) {
        QVERIFY(QMetaObject::invokeMethod(engine_.get(), "positionTick", Q_ARG(double, pos), Q_ARG(double, 100.0)));
    }
    static QJsonArray albumRows(const QStringList& ids) {
        QJsonArray out;
        for (int i = 0; i < ids.size(); ++i)
            out.append(QJsonObject{{"id", ids[i]}, {"title", "Track " + ids[i]}, {"duration", 6.0},
                                   {"albumKey", "ytm:L"}, {"albumIndex", i}});
        return out;
    }

    void prefetchNext(const QString& a, const QString& b) {
        freshPlayer();
        coord_->playQueue(QJsonArray{track(a), track(b)}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        ticks(1, 2);
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests(b).size(), 1, 5000);
        QTest::qWait(300);
    }

    static bool writeWav(const QString& path, const QVector<qint16>& pcm) {
        QFile f(path);
        if (!f.open(QIODevice::WriteOnly)) return false;
        const quint32 bytes = quint32(pcm.size() * 2), rate = 8000;
        QDataStream d(&f);
        d.setByteOrder(QDataStream::LittleEndian);
        f.write("RIFF"); d << quint32(36 + bytes); f.write("WAVEfmt ");
        d << quint32(16) << quint16(1) << quint16(1) << rate << quint32(rate * 2) << quint16(2) << quint16(16);
        f.write("data");
        d << bytes;
        for (qint16 v : pcm) d << v;
        return true;
    }
    static QVector<qint16> bursts(quint32 seed, double seconds) {
        QRandomGenerator g(seed);
        QVector<qint16> out;
        const int n = int(seconds * 8000);
        while (out.size() < n) {
            const int on = 400 + int(g.bounded(2000)), off = 160 + int(g.bounded(1040));
            const double level = 4000 + g.bounded(20000);
            for (int i = 0; i < on && out.size() < n; ++i) out << qint16((g.generateDouble() * 2 - 1) * level);
            for (int i = 0; i < off && out.size() < n; ++i) out << qint16(0);
        }
        return out;
    }
    QList<QJsonObject> pictureAsks(const QString& id) const {
        QList<QJsonObject> out;
        for (const auto& r : requests())
            if (r["m"].toString() == "song/picture" && r["p"].toObject()["track"].toObject()["id"].toString() == id)
                out << r["p"].toObject();
        return out;
    }
    QList<QJsonObject> sent(const QString& method) const {
        QList<QJsonObject> out;
        for (const auto& r : requests())
            if (r["m"].toString() == method) out << r["p"].toObject();
        return out;
    }
    auto extrasPlay() {
        settings_->setVideoExtras(QStringLiteral("play"));
        [&] { QTRY_COMPARE_WITH_TIMEOUT(settings_->videoExtras(), QString("play"), 3000); }();
        return qScopeGuard([this] {
            settings_->setVideoExtras(QStringLiteral("skip"));
            QTRY_COMPARE_WITH_TIMEOUT(settings_->videoExtras(), QString("skip"), 3000);
        });
    }
    QJsonObject skitPicture(const QString& id) {
        QJsonObject p = picture("link:youtube:" + id, mapOf({{0, 4, 0}, {4, 0, 9}}), "link");
        p["extras"] = "$quiet";
        return p;
    }

    static QJsonArray mapOf(std::initializer_list<std::array<double, 3>> segs) {
        QJsonArray a;
        for (const auto& s : segs) a.append(QJsonObject{{"from", s[0]}, {"to", s[1]}, {"videoAt", s[2]}});
        return a;
    }
    static QJsonObject picture(const QString& key, const QJsonArray& map, const QString& kind = QStringLiteral("copy")) {
        return {{"ok", true}, {"key", key}, {"kind", kind}, {"source", "youtube"}, {"name", "YouTube"}, {"url", "$clip"},
                {"map", map}};
    }
    bool showsMap(const QJsonArray& map) const {
        return engine_->hasVideoDeck() && engine_->videoMap().toJson() == SyncMap::fromJson(map).toJson();
    }
    bool showsOneSegmentAt(double videoAt) const {
        const SyncMap map = engine_->videoMap();
        const auto& segs = map.segments();
        return engine_->hasVideoDeck() && segs.size() == 1 && segs[0].from == 0 && segs[0].to <= segs[0].from
               && std::abs(segs[0].videoAt - videoAt) < 1e-6;
    }
    void pictureChanged(const QString& songId) {
        bool done = false;
        auto* c = sidecar_->call("fake/notice", {{"method", "song/pictureChanged"}, {"params", QJsonObject{{"songId", songId}}}});
        connect(c, &RpcCall::finished, this, [&done] { done = true; });
        QTRY_VERIFY_WITH_TIMEOUT(done, 3000);
    }
    void videoOn() {
        state_.setVideoSupported(true);
        state_.setVideoWanted(false);
        state_.setVideoWanted(true);
    }
    void videoOff() {
        coord_->stop();
        state_.setVideoWanted(false);
        fakeSet({{"pictures", QJsonObject{}}, {"videoUrl", ""}, {"pictureDelayMs", 0}, {"copyAs", QJsonObject{}},
                 {"offsets", QJsonObject{}}, {"pickMap", QJsonArray{}}, {"measuredNotice", false}, {"httpDelayMs", 0}});
        VideoDeck::joinAllTeardowns();
    }

    void shiftSet(const QJsonObject& o) {
        bool done = false;
        auto* c = sidecar_->call("fake/shift", o);
        connect(c, &RpcCall::finished, this, [&done] { done = true; });
        QTRY_VERIFY_WITH_TIMEOUT(done, 3000);
    }
    QList<QJsonObject> opens() const {
        QList<QJsonObject> out;
        for (const auto& r : requests()) if (r["m"].toString() == "timeshift/open") out << r["p"].toObject();
        return out;
    }
    void playStation(const QString& id) {
        freshPlayer();
        shiftSet({{"start", 0.0}, {"edge", 60.0}, {"title", ""}, {"grow", false}});
        coord_->playQueue(QJsonArray{QJsonObject{{"id", id}, {"title", "Jazz FM"}, {"source", "fakesrc"}, {"live", true}}}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && state_.live(), 10000);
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
        QVERIFY(QDir().mkdir(dir_.filePath("run"), QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner));
        qputenv("XDG_RUNTIME_DIR", dir_.filePath("run").toLocal8Bit());
        qputenv("MELO_FAKE_MUXED_URL", QUrl::fromLocalFile(dir_.filePath("muxed.ts")).toString().toLocal8Bit());
        struct Fixture { const char* name; quint32 secs, rate; };
        for (const auto& [name, secs, rate] : {Fixture{"SHORT", 2, 8000}, Fixture{"LONG", 6, 8000}, Fixture{"QUIET", 30, 8000},
                                               Fixture{"LP", 6, 48000}}) {
            const QString wav = dir_.filePath(QString::fromLatin1(name) + ".wav");
            QFile f(wav);
            QVERIFY(f.open(QIODevice::WriteOnly));
            const quint32 bytes = rate * 2 * secs;
            QDataStream d(&f);
            d.setByteOrder(QDataStream::LittleEndian);
            f.write("RIFF"); d << quint32(36 + bytes); f.write("WAVEfmt ");
            d << quint32(16) << quint16(1) << quint16(1) << rate << quint32(rate * 2) << quint16(2) << quint16(16);
            f.write("data"); d << bytes;
            f.write(QByteArray(int(bytes), '\0'));
            qputenv(QByteArray("MELO_FAKE_") + name + "_URL", QUrl::fromLocalFile(wav).toString().toLocal8Bit());
        }
        const QVector<qint16> noise = bursts(7, 30);
        QVERIFY(writeWav(dir_.filePath("NOISE.wav"), noise));
        QVERIFY(writeWav(dir_.filePath("NOISEV.wav"), bursts(11, 3) + noise));
        qputenv("MELO_FAKE_NOISE_URL", QUrl::fromLocalFile(dir_.filePath("NOISE.wav")).toString().toLocal8Bit());
        qputenv("MELO_FAKE_NOISEV_URL", QUrl::fromLocalFile(dir_.filePath("NOISEV.wav")).toString().toLocal8Bit());
        QVERIFY(writeWav(dir_.filePath("NOISEF.wav"), bursts(13, 60) + noise));
        qputenv("MELO_FAKE_NOISEF_URL", QUrl::fromLocalFile(dir_.filePath("NOISEF.wav")).toString().toLocal8Bit());
        QVERIFY(writeWav(dir_.filePath("TAIL.wav"), noise + bursts(9, 15)));
        qputenv("MELO_FAKE_TAIL_URL", QUrl::fromLocalFile(dir_.filePath("TAIL.wav")).toString().toLocal8Bit());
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
    void cleanupTestCase() {
        coord_.reset();
        settings_.reset();
        sidecar_.reset();
        engine_.reset();
        SourceDeck::joinAllTeardowns();
        VideoDeck::joinAllTeardowns();
    }
    void init() { state_.clearFailure(); state_.setError(QString()); }

    void causeForEveryCode() {
        QCOMPARE(PlayerState::failCauseFor(-32040), QString("guestWall"));
        QCOMPARE(PlayerState::failCauseFor(-32041), QString("browserWall"));
        QCOMPARE(PlayerState::failCauseFor(-32042), QString("region"));
        QCOMPARE(PlayerState::failCauseFor(-32043), QString("ageRestricted"));
        QCOMPARE(PlayerState::failCauseFor(-32044), QString("ageRefused"));
        QCOMPARE(PlayerState::failCauseFor(-32050), QString("pluginUnavailable"));
        QCOMPARE(PlayerState::failCauseFor(-32052), QString("pluginSetup"));
        QCOMPARE(PlayerState::failCauseFor(-32020), QString("dropped"));
        QCOMPARE(PlayerState::failCauseFor(-32030), QString("network"));
        QCOMPARE(PlayerState::failCauseFor(-32001), QString("network"));
        QCOMPARE(PlayerState::failCauseFor(-32002), QString("network"));
        QCOMPARE(PlayerState::failCauseFor(0), QString("other"));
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
        state_.setIsPlaying(true);
        playFails({id});
        QCOMPARE(state_.failCause(), cause);
        QCOMPARE(state_.failReason(), reason);
        QVERIFY(!state_.loading());
        QVERIFY(!state_.isPlaying());
        QCOMPARE(state_.currentTrack().id, id);
        QVERIFY(state_.error().isEmpty());
        QCOMPARE(state_.failSource(), QString("youtube"));
        QCOMPARE(state_.failSourceName(), QString("YouTube"));
        QCOMPARE(state_.failTrack(), id);
        coord_->answerFailure("dismiss");
        QVERIFY(state_.failTrack().isEmpty());
    }

    void aNewPlayClearsTheFailedTrack() {
        freshPlayer();
        playFails({"network1"});
        QCOMPARE(state_.failTrack(), QString("network1"));
        coord_->playQueue(QJsonArray{track("quiet30")}, 0);
        QVERIFY(state_.failTrack().isEmpty());
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QVERIFY(state_.failTrack().isEmpty());
        coord_->stop();
    }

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
        QTRY_COMPARE(state_.failCause(), QString("guestWall"));
    }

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
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 10000);
        QCOMPARE(state_.failCause(), QString("dropped"));
        coord_->answerFailure("dismiss");
    }

    void anExpiredUrlResolvesAfreshAndPlaysOn() {
        freshPlayer();
        fakeSet({{"expired", false}});
        coord_->playQueue(QJsonArray{track("quiet900"), track("slowexpire1")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        ticks(1, 2);
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("slowexpire1").size(), 1, 5000);
        coord_->jumpQueue(1);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading()
                                 && state_.currentTrack().id == QString("slowexpire1"), 10000);
        QTest::qWait(500);
        QCOMPARE(streamRequests("slowexpire1").size(), 2);
        fakeSet({{"expired", true}});
        coord_->seek(12);
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("slowexpire1").size(), 3, 10000);
        QCOMPARE(streamRequests("slowexpire1").last()["fresh"].toBool(), true);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QTest::qWait(1000);
        QVERIFY2(state_.failCause().isEmpty(), qPrintable(state_.failCause()));
        QVERIFY2(state_.position() >= 11.0, qPrintable(QString::number(state_.position())));
        fakeSet({{"expired", false}});
        coord_->stop();
    }

    void aStreamRefusedTwiceSaysYouTubeRefusedIt() {
        freshPlayer();
        fakeSet({{"expired", false}});
        coord_->playQueue(QJsonArray{track("expire2")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        fakeSet({{"expired", "all"}});
        coord_->seek(12);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 10000);
        QCOMPARE(streamRequests("expire2").size(), 2);
        QCOMPARE(state_.failCause(), QString("other"));
        QCOMPARE(state_.failReason(), QString("YouTube refused the stream."));
        fakeSet({{"expired", false}});
        coord_->answerFailure("retry");
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("expire2").size(), 3, 5000);
        QCOMPARE(streamRequests("expire2").last()["fresh"].toBool(), true);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QVERIFY2(state_.position() >= 11.0, qPrintable(QString::number(state_.position())));
        coord_->stop();
    }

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
        QVERIFY2(f.open(QIODevice::ReadOnly | QIODevice::Text), qPrintable(r.value("path").toString()));
        const QString text = QString::fromUtf8(f.readAll());
        QVERIFY(f.fileName().startsWith(dir_.filePath("cfg/reports/playback-")));
        QVERIFY2(text.contains("track: broken1\n"), qPrintable(text));
        QVERIFY2(text.contains("fast streams: 1 of 3 · walled 2\n"), qPrintable(text));
        QFile readme(dir_.filePath("cfg/reports/README.txt"));
        QVERIFY(readme.open(QIODevice::ReadOnly | QIODevice::Text));
        const QString how = QString::fromUtf8(readme.readAll());
        QVERIFY2(how.contains("https://github.com/melo-foundation/melo/issues/new?template=bug_report.yml"), qPrintable(how));
        QVERIFY(how.contains("newest .txt file"));
        QVERIFY(how.contains("\"Report file\" box"));
        QVERIFY(how.contains("https://discord.gg/T2jHMX6AcG"));
        QVERIFY(how.contains("tokens are removed"));
        QVERIFY(how.contains("\"Steps to reproduce\""));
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

    void anEarlyEndWithoutTheRelaysWordAdvances() {
        freshPlayer();
        QJsonArray arr{track("short1"), track("unavailable9")};
        coord_->playQueue(arr, 0);
        QTRY_COMPARE_WITH_TIMEOUT(queue_.currentIndex(), 1, 10000);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 5000);
        QCOMPARE(state_.failCause(), QString("other"));
        coord_->answerFailure("dismiss");
    }

    void theRelaysWordJustAfterTheEndCounts() {
        freshPlayer();
        QSignalSpy ended(engine_.get(), &AudioEngine::trackEnded);
        QJsonArray arr{track("short2"), track("unavailable9")};
        coord_->playQueue(arr, 0);
        QTRY_COMPARE_WITH_TIMEOUT(ended.count(), 1, 10000);
        QCOMPARE(queue_.currentIndex(), 0);
        emit sidecar_->streamDropped(QStringLiteral("file:///another"), 1);
        QVERIFY(state_.failCause().isEmpty());
        emit sidecar_->streamDropped(qEnvironmentVariable("MELO_FAKE_SHORT_URL"), 4321);
        QCOMPARE(state_.failCause(), QString("dropped"));
        QCOMPARE(state_.failReason(), QString("There was a problem with playback."));
        QCOMPARE(state_.currentTrack().id, QString("short2"));
        coord_->answerFailure("retry");
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 1.2, 5000);
        QTRY_COMPARE_WITH_TIMEOUT(queue_.currentIndex(), 1, 10000);
        QTRY_COMPARE_WITH_TIMEOUT(state_.failCause(), QString("other"), 5000);
        coord_->answerFailure("dismiss");
    }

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

    void playAfterTheQueueRanOutStartsItAgain() {
        freshPlayer();
        QJsonArray arr{track("whole1")};
        coord_->playQueue(arr, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying(), 10000);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.isPlaying(), 10000);
        QVERIFY(state_.failCause().isEmpty());
        QCOMPARE(streamRequests("whole1").size(), 1);
        coord_->togglePlay();
        QTRY_COMPARE(streamRequests("whole1").size(), 2);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying(), 10000);
        coord_->stop();
    }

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

    void aShownNameRidesBesideTheOriginal() {
        freshPlayer();
        QJsonObject t = track("whole12");
        t["title"] = "Histrionic";
        t["channel"] = "Kikuo";
        t["shownTitle"] = QString::fromUtf8("舞台性ナニカ");
        t["shownArtist"] = QString::fromUtf8("きくお");
        coord_->playQueue(QJsonArray{t}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("whole12").size(), 1, 5000);
        const QJsonObject sent = streamRequests("whole12").first()["track"].toObject();
        QCOMPARE(sent["title"].toString(), QStringLiteral("Histrionic"));
        QCOMPARE(sent["channel"].toString(), QStringLiteral("Kikuo"));
        QCOMPARE(state_.currentTrack().title, QStringLiteral("Histrionic"));
        QCOMPARE(state_.trackTitle(), t["shownTitle"].toString());
        QCOMPARE(state_.trackChannel(), t["shownArtist"].toString());
        QJsonObject event;
        QTRY_VERIFY([&] {
            for (const auto& r : requests()) {
                const auto p = r["p"].toObject();
                if (r["m"].toString() == "player/event" && p["type"].toString() == "trackChanged"
                    && p["payload"].toObject()["track"].toObject()["id"].toString() == "whole12")
                    event = p["payload"].toObject()["track"].toObject();
            }
            return !event.isEmpty();
        }());
        QCOMPARE(event["title"].toString(), QStringLiteral("Histrionic"));
        QCOMPARE(event["channel"].toString(), QStringLiteral("Kikuo"));
        QCOMPARE(event["shownTitle"].toString(), t["shownTitle"].toString());
        QCOMPARE(event["shownArtist"].toString(), t["shownArtist"].toString());
        coord_->stop();
    }

    QList<QJsonObject> events(const QString& type, const QString& id) const {
        QList<QJsonObject> out;
        for (const auto& r : requests()) {
            const auto p = r["p"].toObject();
            if (r["m"].toString() == "player/event" && p["type"].toString() == type
                && p["payload"].toObject()["track"].toObject()["id"].toString() == id)
                out << p["payload"].toObject()["track"].toObject();
        }
        return out;
    }
    void aShownNameChangeIsNoNewTrack() {
        freshPlayer();
        QJsonObject t = track("whole13");
        t["title"] = "Histrionic";
        coord_->playQueue(QJsonArray{t}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(events("trackChanged", "whole13").size(), 1, 5000);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading(), 5000);
        coord_->refreshTrack({{"id", "whole13"}, {"shownTitle", QString::fromUtf8("舞台性ナニカ")}});
        QTRY_COMPARE(events("trackShown", "whole13").size(), 1);
        QCOMPARE(events("trackShown", "whole13").first()["shownTitle"].toString(), QString::fromUtf8("舞台性ナニカ"));
        QCOMPARE(events("trackChanged", "whole13").size(), 1);
        coord_->stop();
    }

    void newNamesShowAtOnceAsASwap() {
        freshPlayer();
        settings_->uiSet(QStringLiteral("namesWhilePlaying"), QStringLiteral("now"));
        coord_->playQueue(QJsonArray{track("whole21")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading(), 5000);
        QList<bool> swaps;
        auto c = connect(&state_, &PlayerState::trackChanged, this, [&] { swaps << state_.namesSwapping(); });
        coord_->showNames("whole21", QStringLiteral("Proper Title"), QStringLiteral("Proper Artist"));
        disconnect(c);
        QCOMPARE(swaps, QList<bool>{true});
        QVERIFY(!state_.namesSwapping());
        QCOMPARE(state_.trackTitle(), QStringLiteral("Proper Title"));
        QCOMPARE(state_.trackChannel(), QStringLiteral("Proper Artist"));
        QTRY_COMPARE(events("trackShown", "whole21").size(), 1);
        QCOMPARE(events("trackChanged", "whole21").size(), 1);
        coord_->stop();
    }

    void newNamesWaitForTheNextPlay() {
        freshPlayer();
        settings_->uiSet(QStringLiteral("namesWhilePlaying"), QStringLiteral("after"));
        QTRY_COMPARE_WITH_TIMEOUT(settings_->uiGet("namesWhilePlaying").toString(), QStringLiteral("after"), 3000);
        coord_->playQueue(QJsonArray{track("whole18"), track("whole19")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading(), 5000);
        int changes = 0;
        auto c = connect(&state_, &PlayerState::trackChanged, this, [&] { ++changes; });
        coord_->showNames("whole18", QStringLiteral("Proper Title"), QStringLiteral("Proper Artist"));
        coord_->refreshTrack({{"id", "whole18"}, {"shownTitle", QStringLiteral("Library Title")}}, true);
        QCOMPARE(changes, 0);
        QCOMPARE(state_.trackTitle(), QStringLiteral("Track whole18"));
        QCOMPARE(queue_.data(queue_.index(0), QueueModel::ShownTitleRole).toString(), QStringLiteral("Proper Title"));
        QTest::qWait(200);
        QCOMPARE(events("trackShown", "whole18").size(), 0);
        disconnect(c);
        coord_->jumpQueue(0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.trackTitle(), QStringLiteral("Library Title"), 5000);
        coord_->stop();
        settings_->uiSet(QStringLiteral("namesWhilePlaying"), QStringLiteral("now"));
    }

    void namesTheUserChangesShowAtOnce() {
        freshPlayer();
        settings_->uiSet(QStringLiteral("namesWhilePlaying"), QStringLiteral("after"));
        QTRY_COMPARE_WITH_TIMEOUT(settings_->uiGet("namesWhilePlaying").toString(), QStringLiteral("after"), 3000);
        coord_->playQueue(QJsonArray{track("whole20")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading(), 5000);
        coord_->showNames("whole20", QStringLiteral("Held"), QString());
        QCOMPARE(state_.trackTitle(), QStringLiteral("Track whole20"));
        coord_->showNamesNow();
        QCOMPARE(state_.trackTitle(), QStringLiteral("Held"));
        coord_->refreshTrack({{"id", "whole20"}, {"shownTitle", QStringLiteral("Edited")}}, true);
        QCOMPARE(state_.trackTitle(), QStringLiteral("Edited"));
        coord_->stop();
        settings_->uiSet(QStringLiteral("namesWhilePlaying"), QStringLiteral("now"));
    }

    void aShownNameSentWhileLoadingStays() {
        freshPlayer();
        coord_->playQueue(QJsonArray{track("whole16")}, 0);
        QVERIFY(state_.loading());
        coord_->refreshTrack({{"id", "whole16"}, {"shownTitle", QString::fromUtf8("舞台性ナニカ")}});
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading(), 5000);
        QCOMPARE(state_.currentTrack().shownTitle, QString::fromUtf8("舞台性ナニカ"));
        QTRY_VERIFY(state_.isPlaying());
        QTest::qWait(200);
        const auto shown = events("trackShown", "whole16");
        QCOMPARE(shown.size(), 1);
        QCOMPARE(shown.first()["shownTitle"].toString(), QString::fromUtf8("舞台性ナニカ"));
        coord_->stop();
    }

    QString told(const QString& id) const {
        for (const auto& r : requests()) {
            const auto p = r["p"].toObject();
            if (r["m"].toString() != "player/event" || p["type"].toString() != "trackChanged") continue;
            const auto t = p["payload"].toObject()["track"].toObject();
            if (t["id"].toString() == id) return t.contains("pageUrl") ? t["pageUrl"].toString() : QStringLiteral("(none)");
        }
        return {};
    }
    void expectTold(const QJsonObject& t, const QString& want) {
        freshPlayer();
        coord_->playQueue(QJsonArray{t}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying(), 10000);
        QTRY_COMPARE(told(t["id"].toString()), want);
        coord_->stop();
    }
    QJsonObject paged(const char* id, const QString& page, bool priv = false) {
        QJsonObject t = track(id);
        t["pageUrl"] = page;
        if (priv) t["privateLink"] = true;
        return t;
    }

    void aPlayTellsPluginsOfItsPage() {
        expectTold(paged("whole7", "https://soundcloud.com/a/b"), "https://soundcloud.com/a/b");
        expectTold(paged("whole8", "https://me:pw@soundcloud.com/a/b?in=x#t=1"), "https://soundcloud.com/a/b");
    }
    void aPlayNeverTellsAPrivateLink() {
        expectTold(paged("whole9", "https://soundcloud.com/a/b", true), "(none)");
        expectTold(paged("whole10", "https://soundcloud.com/a/b/s-Tok_3n"), "(none)");
        const QJsonObject restored = Track::fromJson(Track::fromJson(paged("whole11", "https://soundcloud.com/a/c", true)).toJson()).toJson();
        QCOMPARE(restored["privateLink"].toBool(), true);
        expectTold(restored, "(none)");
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
            if (r["m"].toString() == "song/stream" && streamAt < 0) streamAt = i;
        }
        QVERIFY(setAt >= 0);
        QVERIFY(setAt < streamAt);
        QCOMPARE(streamRequests("guestwall4").last()["fresh"].toBool(), true);
    }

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
        QCOMPARE(state_.failCause(), QString("guestWall"));
    }

    void videoForTheNextTrackFollowsTheQueueNowPlaying() {
        freshPlayer();
        state_.setVideoSupported(true);
        state_.setVideoWanted(true);
        coord_->playQueue(QJsonArray{track("short000001"), track("short000002")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("short000001"), 5000);
        for (int i = 0; i < 6; ++i) {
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
            if (all[i]["m"].toString() == QLatin1String("song/picture"))
                asked << all[i]["p"].toObject()["track"].toObject()["id"].toString();
        qInfo() << "video asked after the new queue:" << asked;
        QVERIFY2(!asked.contains("short000002"), qPrintable("the old queue's next was asked: " + asked.join(",")));
        QVERIFY(asked.contains("short000003"));
    }

    void aPictureThatDiesIsAskedForOnceMore() {
        freshPlayer();
        fakeSet({{"videoUrl", "file:///nonexistent/melo-video.webm"}, {"videoDelayMs", 0}});
        state_.setVideoSupported(true);
        state_.setVideoWanted(false);
        state_.setVideoWanted(true);
        coord_->playQueue(QJsonArray{track("quiet20")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(pictureAsks("quiet20").size(), 2, 5000);
        QTest::qWait(1500);
        QCOMPARE(pictureAsks("quiet20").size(), 2);
        QVERIFY(state_.isPlaying());
        coord_->stop();
        state_.setVideoWanted(false);
        fakeSet({{"videoUrl", ""}});
        VideoDeck::joinAllTeardowns();
    }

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
        QTRY_COMPARE_WITH_TIMEOUT(pictureAsks("quiet22").size(), 1, 3000);
        coord_->next();
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("quiet22"), 5000);
        ticks(1);
        QTRY_VERIFY_WITH_TIMEOUT(!streamRequests("quiet23").isEmpty(), 3000);
        QTRY_COMPARE_WITH_TIMEOUT(pictureAsks("quiet23").size(), 1, 3000);
        coord_->stop();
        state_.setVideoWanted(false);
        fakeSet({{"videoDelayMs", 0}});
    }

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
        QTRY_COMPARE_WITH_TIMEOUT(pictureAsks("quiet25").size(), 1, 3000);
        QTest::qWait(500);
        coord_->next();
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == QString("quiet25") && !state_.loading(), 5000);
        QVERIFY(engine_->hasVideoDeck());
        QTest::qWait(500);
        QCOMPARE(pictureAsks("quiet25").size(), 1);
        coord_->stop();
        state_.setVideoWanted(false);
        settings_->setSilenceSkip(false);
        fakeSet({{"videoUrl", ""}, {"silenceDelayMs", 0}});
        VideoDeck::joinAllTeardowns();
    }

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
        QCOMPARE(pictureAsks("quiet26").size(), 1);
        state_.setVideoWanted(false);
        QTest::qWait(300);
        QVERIFY(engine_->hasVideoDeck());
        QTRY_VERIFY_WITH_TIMEOUT(!engine_->hasVideoDeck(), 2000);
        QVERIFY(state_.isPlaying());
        coord_->stop();
        fakeSet({{"videoUrl", ""}});
        VideoDeck::joinAllTeardowns();
    }

    void pluginVideoComesFromTheAudioDeck() {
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
        state_.setVideoWanted(false);
        state_.setVideoWanted(true);
        coord_->playQueue(QJsonArray{pluginTrack("pv1")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->videoFromAudioDeck(), 5000);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->muxedFramesIn() > 5, 5000);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->videoView().main != nullptr, 5000);
        QCOMPARE(streamRequests("pv1").size(), 1);
        QCOMPARE(pictureAsks("pv1").size(), 0);

        state_.setVideoWanted(false);
        QVERIFY(!engine_->videoFromAudioDeck());
        QTest::qWait(200);
        const uint64_t off = engine_->muxedFramesIn();
        QTest::qWait(800);
        QCOMPARE(engine_->muxedFramesIn(), off);
        QVERIFY(state_.isPlaying());
        state_.setVideoWanted(true);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->muxedFramesIn() > off, 3000);
        QCOMPARE(streamRequests("pv1").size(), 1);
        coord_->stop();

        freshPlayer();
        coord_->playQueue(QJsonArray{pluginTrack("pa1")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying(), 10000);
        QTest::qWait(300);
        QVERIFY(!engine_->hasVideoDeck());
        QVERIFY(!engine_->videoFromAudioDeck());
        coord_->stop();

        freshPlayer();
        coord_->playQueue(QJsonArray{track("short9")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(pictureAsks("short9").size(), 1, 5000);
        coord_->stop();
        state_.setVideoWanted(false);
    }

    void pluginUnavailableFailureSurfacesCauseAndName() {
        freshPlayer();
        state_.setSourceNames({{"soundcloud", "SoundCloud"}});
        QJsonArray arr{QJsonObject{{"id", "poff1"}, {"title", "Off Track"}, {"duration", 30.0}, {"source", "soundcloud"}}};
        coord_->playQueue(arr, 0);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 5000);
        QCOMPARE(state_.failCause(), QString("pluginUnavailable"));
        QCOMPARE(state_.failSource(), QString("soundcloud"));
        QCOMPARE(state_.failSourceName(), QString("SoundCloud"));
        QVERIFY(!state_.loading());
        QVERIFY(!state_.isPlaying());
        coord_->answerFailure("dismiss");
    }

    void pluginEmptyStreamUrlFailsCleanly() {
        freshPlayer();
        state_.setSourceNames({{"fakesrc", "Fake"}});
        QJsonArray arr{QJsonObject{{"id", "pempty1"}, {"title", "Empty"}, {"duration", 30.0}, {"source", "fakesrc"}}};
        coord_->playQueue(arr, 0);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 5000);
        QCOMPARE(state_.failCause(), QString("other"));
        QCOMPARE(state_.failSource(), QString("fakesrc"));
        QVERIFY(!state_.loading());
        coord_->answerFailure("dismiss");
    }

    void pluginTrackWithSavedVideoPlaysLocalVideo() {
        const QString clipUrl = videoClip();
        if (clipUrl.isEmpty()) QSKIP("could not generate local test clip");
        const QString clipPath = QUrl(clipUrl).toLocalFile();
        fakeSet({{"videoUrl", clipUrl},
                 {"pictures", QJsonObject{{"pa9", QJsonArray{picture("file:" + clipPath, mapOf({{0, 0, 0}}), "file")}}}}});
        freshPlayer();
        state_.setVideoSupported(true);
        state_.setVideoWanted(false);
        state_.setVideoWanted(true);
        QJsonArray arr{QJsonObject{{"id", "pa9"}, {"title", "With Vid"}, {"duration", 10.0}, {"source", "fakesrc"}}};
        coord_->playQueue(arr, 0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->hasVideoDeck(), 5000);
        QCOMPARE(pictureAsks("pa9").size(), 1);
        coord_->stop();
        state_.setVideoWanted(false);
        fakeSet({{"videoUrl", ""}});
    }

    void playAsksForTheSongStream() {
        freshPlayer();
        coord_->playQueue(QJsonArray{track("whole17")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("whole17").size(), 1, 5000);
        const QJsonObject p = streamRequests("whole17").first();
        QCOMPARE(p["track"].toObject()["title"].toString(), QString("Track whole17"));
        QVERIFY(!p.contains("exclude"));
        QVERIFY(!p.contains("pick"));
        QCOMPARE(asks("yt/getStream", "videoId", "whole17"), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying(), 10000);
        coord_->stop();
    }

    void aCopyThatFailsToPlayFallsBackToTheNext() {
        freshPlayer();
        coord_->playQueue(QJsonArray{track("twocopy1")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("twocopy1").size(), 3, 10000);
        const auto asked = streamRequests("twocopy1");
        QVERIFY(!asked[0].contains("exclude"));
        QVERIFY(!asked[1].contains("exclude"));
        QCOMPARE(asked[1]["fresh"].toBool(), true);
        QCOMPARE(asked[2]["exclude"].toArray(), (QJsonArray{"youtube:twocopy1"}));
        QCOMPARE(asked[0]["fast"].toBool(), true);
        QVERIFY(!asked[1].contains("fast"));
        QVERIFY(!asked[2].contains("fast"));
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying(), 10000);
        QTest::qWait(300);
        QVERIFY2(state_.failCause().isEmpty(), qPrintable(state_.failReason()));
        QCOMPARE(state_.currentTrack().id, QString("twocopy1"));
        QCOMPARE(streamRequests("twocopy1").size(), 3);
        coord_->stop();
    }

    void aDroppedStreamFallsBackWhenACopyRemains() {
        freshPlayer();
        coord_->playQueue(QJsonArray{track("dropcopy1")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("dropcopy1").size(), 2, 15000);
        QCOMPARE(streamRequests("dropcopy1").last()["exclude"].toArray(), (QJsonArray{"youtube:dropcopy1"}));
        QVERIFY2(state_.position() >= 4.0, qPrintable(QString::number(state_.position())));
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() >= 4.0, 5000);
        QVERIFY2(state_.failCause().isEmpty(), qPrintable(state_.failReason()));
        coord_->stop();
    }

    void aPluginStreamCutShortIsAskedAgainThenTheNextCopy() {
        freshPlayer();
        coord_->playQueue(QJsonArray{pluginSong("pcut1")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("pcut1").size(), 3, 15000);
        const auto asked = streamRequests("pcut1");
        QCOMPARE(asked[1]["fresh"].toBool(), true);
        QVERIFY(!asked[1].contains("exclude"));
        QCOMPARE(asked[2]["exclude"].toArray(), (QJsonArray{"fakesrc:pcut1"}));
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QCOMPARE(queue_.currentIndex(), 0);
        QVERIFY2(state_.failCause().isEmpty(), qPrintable(state_.failReason()));
        coord_->stop();
    }

    void aPluginStreamCutShortOnceGoesOnFromThere() {
        freshPlayer();
        coord_->playQueue(QJsonArray{pluginSong("pcutfresh1")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("pcutfresh1").size(), 2, 15000);
        QCOMPARE(streamRequests("pcutfresh1").last()["fresh"].toBool(), true);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() > 2.5, 10000);
        QCOMPARE(queue_.currentIndex(), 0);
        QVERIFY2(state_.failCause().isEmpty(), qPrintable(state_.failReason()));
        coord_->stop();
    }

    void aPluginStreamCutShortWithNoCopyLeftMovesOn() {
        freshPlayer();
        coord_->playQueue(QJsonArray{pluginSong("pcutone1"), track("unavailable9")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(queue_.currentIndex(), 1, 15000);
        QCOMPARE(streamRequests("pcutone1").size(), 2);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 5000);
        QCOMPARE(state_.currentTrack().id, QString("unavailable9"));
        coord_->answerFailure("dismiss");
    }

    void theLastCopyFailingShowsTheFailure() {
        freshPlayer();
        coord_->playQueue(QJsonArray{track("broken2")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 10000);
        QCOMPARE(state_.failCause(), QString("dropped"));
        QCOMPARE(state_.failReason(), QString("There was a problem with playback."));
        const auto asked = streamRequests("broken2");
        QCOMPARE(asked.size(), 2);
        for (const auto& p : asked) QVERIFY(!p.contains("exclude"));
        coord_->answerFailure("dismiss");
    }

    void aDecksSeveralErrorsGetOneRetry() {
        freshPlayer();
        coord_->playQueue(QJsonArray{track("retryonce1")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("retryonce1").size(), 2, 10000);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QTest::qWait(500);
        const auto asked = streamRequests("retryonce1");
        QCOMPARE(asked.size(), 2);
        QCOMPARE(asked[1]["fresh"].toBool(), true);
        QVERIFY(!asked[1].contains("exclude"));
        QVERIFY2(state_.failCause().isEmpty(), qPrintable(state_.failReason()));
        QVERIFY(state_.isPlaying());
        coord_->stop();
    }

    void aSingleCopyGetsItsRetryThenTheDialog() {
        freshPlayer();
        bool failed = false;
        int startedAfter = 0;
        QObject watch;
        connect(&state_, &PlayerState::failureChanged, &watch, [&] { if (!state_.failCause().isEmpty()) failed = true; });
        connect(&state_, &PlayerState::isPlayingChanged, &watch, [&] { if (failed && state_.isPlaying()) ++startedAfter; });
        coord_->playQueue(QJsonArray{track("broken3")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 10000);
        QTest::qWait(600);
        QCOMPARE(startedAfter, 0);
        QVERIFY(!state_.isPlaying());
        QCOMPARE(state_.failCause(), QString("dropped"));
        const auto asked = streamRequests("broken3");
        QCOMPARE(asked.size(), 2);
        QCOMPARE(asked[1]["fresh"].toBool(), true);
        coord_->answerFailure("dismiss");
    }

    void aFallbackThatCannotResolveShowsTheLastFailure_data() {
        QTest::addColumn<QString>("id");
        QTest::addColumn<double>("resumeAt");
        QTest::addColumn<QString>("cause");
        QTest::addColumn<QString>("reason");
        QTest::addColumn<int>("code");
        QTest::addColumn<QString>("source");
        QTest::newRow("ok:false") << "dropfail1" << 4.0 << "other" << "weebtube: your pass expired" << 0 << "weebtube";
        QTest::newRow("rpc error") << "fallerr1" << 0.0 << "pluginUnavailable"
                                   << "SoundCloud is turned off. Turn it on in Settings → Sources." << -32050 << "soundcloud";
    }
    void aFallbackThatCannotResolveShowsTheLastFailure() {
        QFETCH(QString, id);
        QFETCH(double, resumeAt);
        QFETCH(QString, cause);
        QFETCH(QString, reason);
        QFETCH(int, code);
        QFETCH(QString, source);
        freshPlayer();
        coord_->playQueue(QJsonArray{track(id)}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 15000);
        QCOMPARE(streamRequests(id).last()["exclude"].toArray(), (QJsonArray{"youtube:" + id}));
        QCOMPARE(state_.failCause(), cause);
        QCOMPARE(state_.failReason(), reason);
        QCOMPARE(state_.failSource(), source);
        QCOMPARE(coord_->lastFailure().value("code").toInt(), code);
        const qsizetype before = streamRequests(id).size();
        double furthest = state_.position();
        QMetaObject::Connection watch = connect(&state_, &PlayerState::positionChanged, this,
                                                [&] { furthest = std::max(furthest, state_.position()); });
        coord_->answerFailure("retry");
        QTRY_VERIFY_WITH_TIMEOUT(streamRequests(id).size() > before, 5000);
        disconnect(watch);
        const QJsonObject again = streamRequests(id).at(before);
        QVERIFY(!again.contains("exclude"));
        QVERIFY(!again.contains("pick"));
        QVERIFY2(furthest >= resumeAt, qPrintable(QString::number(furthest)));
        coord_->stop();
        coord_->answerFailure("dismiss");
    }

    void aFailedCopyIsNamedByItsOwnSource() {
        const QString id = "dropbroke2";
        freshPlayer();
        fakeSet({{"copyAs", QJsonObject{{id, "fakesrc:" + id}}}});
        coord_->playQueue(QJsonArray{track(id)}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 20000);
        QCOMPARE(state_.failCause(), QString("dropped"));
        QCOMPARE(state_.failSource(), QString("fakesrc"));
        coord_->stop();
        coord_->answerFailure("dismiss");
        fakeSet({{"copyAs", QJsonObject{}}});
    }

    void retryAfterAFallbackStartsFromTheTopCopy() {
        const QString id = "dropbroke1";
        freshPlayer();
        coord_->playQueue(QJsonArray{track(id)}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 20000);
        const auto asked = streamRequests(id);
        QCOMPARE(asked.size(), 3);
        QCOMPARE(asked[1]["exclude"].toArray(), (QJsonArray{"youtube:" + id}));
        QCOMPARE(asked[2]["fresh"].toBool(), true);
        QCOMPARE(state_.failCause(), QString("dropped"));
        coord_->answerFailure("retry");
        QVERIFY2(state_.position() >= 4.0, qPrintable(QString::number(state_.position())));
        QTRY_VERIFY_WITH_TIMEOUT(streamRequests(id).size() >= 4, 5000);
        const QJsonObject again = streamRequests(id).at(3);
        QVERIFY2(!again.contains("exclude"), qPrintable(QJsonDocument(again).toJson(QJsonDocument::Compact)));
        QVERIFY(!again.contains("pick"));
        coord_->stop();
        coord_->answerFailure("dismiss");
    }

    void playFromAsksForThatCopyThisTimeOnly() {
        freshPlayer();
        coord_->playFrom(track("short1").toVariantMap(), "downloaded:short1");
        QTRY_VERIFY_WITH_TIMEOUT(!streamRequests("short1").isEmpty()
                                 && streamRequests("short1").last()["pick"].toString() == "downloaded:short1", 5000);
        QCOMPARE(state_.currentTrack().id, QString("short1"));
        const qsizetype before = streamRequests("short1").size();
        coord_->playTrackData(track("short1"));
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("short1").size(), before + 1, 5000);
        QVERIFY(!streamRequests("short1").last().contains("pick"));
        coord_->stop();
    }

    void playFromOnThePlayingTrackKeepsItsPlace() {
        freshPlayer();
        coord_->playQueue(QJsonArray{track("quiet40"), track("quiet41")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        coord_->seek(3.0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() >= 3.0, 5000);
        coord_->playFrom(track("quiet40").toVariantMap(), "downloaded:quiet40");
        QVERIFY2(state_.position() >= 3.0 && state_.position() < 4.0, qPrintable(QString::number(state_.position())));
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("quiet40").size(), 2, 5000);
        QCOMPARE(streamRequests("quiet40").last()["pick"].toString(), QString("downloaded:quiet40"));
        QCOMPARE(queue_.count(), 2);
        QCOMPARE(queue_.currentIndex(), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() >= 2.5, 5000);
        coord_->stop();
    }

    void playFromOnTheSongPlayingKeepsItsPlace() {
        freshPlayer();
        QJsonObject a = track("quiet44"), b = track("quiet45");
        a["songId"] = "song:quiet44"; b["songId"] = "song:quiet44";
        coord_->setSongOf([](const QString& id) { return id == "quiet44" || id == "quiet45" ? QString("song:quiet44") : QString(); });
        coord_->playQueue(QJsonArray{a, track("quiet46")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        coord_->seek(3.0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() >= 3.0, 5000);
        coord_->playFrom(b.toVariantMap(), "downloaded:quiet45");
        QVERIFY2(state_.position() >= 3.0 && state_.position() < 4.0, qPrintable(QString::number(state_.position())));
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("quiet44").size(), 2, 5000);
        QCOMPARE(streamRequests("quiet44").last()["pick"].toString(), QString("downloaded:quiet45"));
        QVERIFY(streamRequests("quiet45").isEmpty());
        QCOMPARE(state_.currentTrack().id, QString("quiet44"));
        QCOMPARE(queue_.count(), 2);
        QCOMPARE(queue_.currentIndex(), 0);
        QCOMPARE(queue_.at(queue_.currentIndex()).id, QString("quiet44"));
        coord_->setSongOf(nullptr);
        coord_->stop();
    }

    void aPickedCopyThatFailsLeavesThePlayingOneOn_data() {
        QTest::addColumn<QString>("pick");
        QTest::newRow("answer") << "downloaded:unavailable7";
        QTest::newRow("deck") << "downloaded:broken7";
    }
    void aPickedCopyThatFailsLeavesThePlayingOneOn() {
        QFETCH(QString, pick);
        freshPlayer();
        coord_->playQueue(QJsonArray{track("quiet30")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() > 0.5, 10000);
        const qsizetype asked = streamRequests("quiet30").size();
        coord_->playFrom(track("quiet30").toVariantMap(), pick);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 8000);
        QCOMPARE(state_.failTrack(), QString("quiet30"));
        QCOMPARE(streamRequests("quiet30").size(), asked + 1);
        QCOMPARE(streamRequests("quiet30").last()["from"].toString(), QString("youtube:quiet30"));
        QCOMPARE(state_.currentTrack().id, QString("quiet30"));
        QCOMPARE(state_.playingFrom(), QString("YouTube"));
        QVERIFY(state_.isPlaying());
        QVERIFY(!engine_->paused());
        const double now = engine_->position();
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() > now + 0.5, 3000);
        coord_->answerFailure("dismiss");
        QVERIFY(state_.isPlaying());
        coord_->stop();
    }

    void aSwitchToAnUnmeasuredCopyKeepsTheLevel() {
        freshPlayer();
        fakeSet({{"levels", QJsonObject{{"youtube:quiet700", QJsonObject{{"loudness", -6}, {"peak", 0.9}}}}}});
        const auto reset = qScopeGuard([&] { fakeSet({{"levels", QJsonObject{}}}); });
        coord_->playQueue(QJsonArray{track("quiet700")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() > 0.5, 10000);
        QVERIFY2(std::abs(engine_->currentGainDb() + 8) < 1e-6, qPrintable(QString::number(engine_->currentGainDb())));
        coord_->playFrom(track("quiet700").toVariantMap(), "soundcloud:quiet700");
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingFrom(), QString("soundcloud"), 10000);
        QTRY_VERIFY_WITH_TIMEOUT(!engine_->switchingCopy(), 5000);
        QTest::qWait(300);
        QVERIFY2(std::abs(engine_->currentGainDb() + 8) < 1e-6, qPrintable(QString::number(engine_->currentGainDb())));
        coord_->stop();
    }

    void aClickMovesToTheBetterCopyOnceItIsReady() {
        freshPlayer();
        fakeSet({{"upgrade", QJsonObject{{"quiet701", "downloaded:quiet701"}}}});
        const auto reset = qScopeGuard([&] { fakeSet({{"upgrade", QJsonObject{}}}); });
        coord_->playQueue(QJsonArray{track("quiet701")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("quiet701").size(), 2, 10000);
        QCOMPARE(streamRequests("quiet701").first()["fast"].toBool(), true);
        QCOMPARE(streamRequests("quiet701").last()["pick"].toString(), QString("downloaded:quiet701"));
        QCOMPARE(streamRequests("quiet701").last()["from"].toString(), QString("youtube:quiet701"));
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingFrom(), QString("Downloaded"), 10000);
        QVERIFY2(state_.failCause().isEmpty(), qPrintable(state_.failReason()));
        QVERIFY(state_.isPlaying());
        QCOMPARE(streamRequests("quiet701").size(), 2);
        coord_->stop();
    }

    void aBetterCopyThatFailsIsDroppedSilently() {
        freshPlayer();
        fakeSet({{"upgrade", QJsonObject{{"quiet702", "downloaded:unavailable702"}}}});
        const auto reset = qScopeGuard([&] { fakeSet({{"upgrade", QJsonObject{}}}); });
        coord_->playQueue(QJsonArray{track("quiet702")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("quiet702").size(), 2, 10000);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() > 1.0, 10000);
        QTest::qWait(300);
        QVERIFY2(state_.failCause().isEmpty(), qPrintable(state_.failReason()));
        QCOMPARE(state_.playingFrom(), QString("YouTube"));
        coord_->stop();
    }

    void aPrefetchedPlayMovesToTheBetterCopy() {
        fakeSet({{"upgrade", QJsonObject{{"quiet704", "downloaded:quiet704"}}}});
        const auto reset = qScopeGuard([&] { fakeSet({{"upgrade", QJsonObject{}}}); });
        prefetchNext("quiet703", "quiet704");
        coord_->next();
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("quiet704").size(), 2, 10000);
        QCOMPARE(streamRequests("quiet704").last()["pick"].toString(), QString("downloaded:quiet704"));
        QCOMPARE(streamRequests("quiet704").last()["from"].toString(), QString("youtube:quiet704"));
        QCOMPARE(streamRequests("quiet704").last()["upgrade"].toBool(), true);
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingFrom(), QString("Downloaded"), 10000);
        QVERIFY2(state_.failCause().isEmpty(), qPrintable(state_.failReason()));
        coord_->stop();
    }

    void aGaplessJoinMovesToTheBetterCopy() {
        freshPlayer();
        fakeSet({{"upgrade", QJsonObject{{"lp502", "downloaded:lp502"}}}});
        const auto reset = qScopeGuard([&] { fakeSet({{"upgrade", QJsonObject{}}}); });
        QSignalSpy joined(engine_.get(), &AudioEngine::joined);
        coord_->playQueue(albumRows({"lp501", "lp502"}), 0);
        QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 10000);
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("lp502").size(), 2, 5000);
        QCOMPARE(streamRequests("lp502").last()["pick"].toString(), QString("downloaded:lp502"));
        QCOMPARE(streamRequests("lp502").last()["upgrade"].toBool(), true);
        coord_->stop();
    }

    void aPickAnsweredWithAnotherCopyFails() {
        freshPlayer();
        fakeSet({{"pickAs", QJsonObject{{"downloaded:quiet31", "youtube:quiet99"}}}});
        const auto reset = qScopeGuard([&] { fakeSet({{"pickAs", QJsonObject{}}}); });
        coord_->playQueue(QJsonArray{track("quiet31")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() > 0.5, 10000);
        coord_->playFrom(track("quiet31").toVariantMap(), "downloaded:quiet31");
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 8000);
        QCOMPARE(state_.playingFrom(), QString("YouTube"));
        QVERIFY(state_.isPlaying());
        QVERIFY(!engine_->switchingCopy());
        const double now = engine_->position();
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() > now + 0.5, 3000);
        coord_->answerFailure("dismiss");
        coord_->stop();
    }

    void aRetriedPickInAPauseKeepsThePlace() {
        freshPlayer();
        coord_->playQueue(QJsonArray{track("quiet32")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        coord_->seek(3.0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() >= 3.0, 5000);
        coord_->playFrom(track("quiet32").toVariantMap(), "downloaded:unavailable8");
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 8000);
        coord_->togglePlay();
        QVERIFY(!state_.isPlaying());
        const qsizetype asked = streamRequests("quiet32").size();
        coord_->answerFailure("retry");
        QVERIFY2(state_.position() >= 3.0, qPrintable(QString::number(state_.position())));
        QVERIFY(!state_.isPlaying());
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("quiet32").size(), asked + 1, 5000);
        QCOMPARE(streamRequests("quiet32").last()["pick"].toString(), QString("downloaded:unavailable8"));
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 8000);
        coord_->answerFailure("dismiss");
        coord_->stop();
    }

    void playFromWithAStaleSongPlaysNext() {
        freshPlayer();
        QJsonObject a = track("quiet47"), b = track("quiet48");
        a["songId"] = "song:quiet47"; b["songId"] = "song:quiet47";
        coord_->setSongOf([](const QString& id) { return id == "quiet48" ? QString("song:quiet48") : QString("song:quiet47"); });
        coord_->playQueue(QJsonArray{a, track("quiet49")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        coord_->seek(3.0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() >= 3.0, 5000);
        coord_->playFrom(b.toVariantMap(), "downloaded:quiet48");
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("quiet48").size(), 1, 5000);
        QCOMPARE(queue_.count(), 3);
        QCOMPARE(queue_.currentIndex(), 1);
        QVERIFY(state_.position() < 1.0);
        coord_->setSongOf(nullptr);
        coord_->stop();
    }

    void aPrefetchOfAnotherCopyIsNotUsed() {
        freshPlayer();
        coord_->playQueue(QJsonArray{track("quiet42"), track("quiet43")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        ticks(1, 2);
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("quiet43").size(), 1, 5000);
        QTest::qWait(300);
        coord_->playFrom(track("quiet43").toVariantMap(), "downloaded:quiet43");
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("quiet43").size(), 2, 5000);
        QCOMPARE(streamRequests("quiet43").last()["pick"].toString(), QString("downloaded:quiet43"));
        QCOMPARE(state_.currentTrack().id, QString("quiet43"));
        QCOMPARE(queue_.at(queue_.currentIndex()).id, QString("quiet43"));
        QCOMPARE(queue_.currentIndex(), 1);
        coord_->stop();
    }

    void aRankingChangeDropsThePrefetch() {
        prefetchNext("quiet50", "quiet51");
        if (QTest::currentTestFailed()) return;
        settings_->setGroupInSearch(false);
        QTRY_COMPARE_WITH_TIMEOUT(settings_->groupInSearch(), false, 3000);
        coord_->next();
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("quiet51"), 5000);
        QTest::qWait(200);
        QCOMPARE(streamRequests("quiet51").size(), 1);
        settings_->setGroupInSearch(true);
        coord_->stop();

        prefetchNext("quiet52", "quiet53");
        if (QTest::currentTestFailed()) return;
        settings_->setPlayFrom("auto");
        QTRY_COMPARE_WITH_TIMEOUT(settings_->playFrom(), QString("auto"), 3000);
        coord_->next();
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("quiet53").size(), 2, 5000);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("quiet53"), 5000);
        coord_->stop();

        prefetchNext("quiet54", "quiet55");
        if (QTest::currentTestFailed()) return;
        settings_->setPlayOrder({"youtube", "downloaded"});
        QTRY_VERIFY_WITH_TIMEOUT(settings_->playOrder().isValid(), 3000);
        coord_->next();
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("quiet55").size(), 2, 5000);
        coord_->stop();

        prefetchNext("quiet56", "quiet57");
        if (QTest::currentTestFailed()) return;
        coord_->dropPrefetch();
        coord_->next();
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("quiet57").size(), 2, 5000);
        coord_->stop();
        settings_->setPlayFrom("order");
        QTRY_COMPARE_WITH_TIMEOUT(settings_->playFrom(), QString("order"), 3000);
    }

    void theBarNamesTheCopyThatPlays() {
        freshPlayer();
        QStringList seen;
        auto c = connect(&state_, &PlayerState::playingCopyChanged, this, [&] { seen << state_.playingQuality(); });
        const auto done = qScopeGuard([&] { disconnect(c); });
        coord_->playQueue(QJsonArray{track("quiet70")}, 0);
        QCOMPARE(state_.playingFrom(), QString());
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QCOMPARE(state_.playingFrom(), QString("YouTube"));
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingQuality(), QString("WAV 16-bit 8 kHz mono"), 5000);
        seen.removeAll(QString());
        QCOMPARE(seen.first(), QString("Opus ~130 kbps"));
        seen.clear();
        coord_->playFrom(track("quiet70").toVariantMap(), "downloaded:quiet70");
        QCOMPARE(state_.playingFrom(), QString("YouTube"));
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingFrom(), QString("Downloaded"), 5000);
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingQuality(), QString("WAV 16-bit 8 kHz mono"), 5000);
        QVERIFY2(seen.contains(QString("FLAC 44.1 kHz")), qPrintable(seen.join('|')));
        coord_->stop();
    }
    void aPluginCopyWithNoQualityShowsWhatItDecodes() {
        freshPlayer();
        coord_->playQueue(QJsonArray{pluginSong("pa70")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QCOMPARE(state_.playingFrom(), QString("FakeTube"));
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingQuality(), QString("WAV 16-bit 8 kHz mono"), 5000);
        coord_->stop();
    }
    void theBarFollowsAFallback() {
        freshPlayer();
        coord_->playQueue(QJsonArray{track("twocopy7")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("twocopy7").size(), 3, 10000);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QCOMPARE(state_.playingFrom(), QString("Downloaded"));
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingQuality(), QString("WAV 16-bit 8 kHz mono"), 5000);
        coord_->stop();
    }
    void theBarTakesAPrefetchedCopy() {
        freshPlayer();
        coord_->playQueue(QJsonArray{track("quiet71"), pluginSong("pa71")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        ticks(1, 2);
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("pa71").size(), 1, 5000);
        QTest::qWait(300);
        QCOMPARE(state_.playingFrom(), QString("YouTube"));
        coord_->next();
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("pa71"), 5000);
        QCOMPARE(state_.playingFrom(), QString("FakeTube"));
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingQuality(), QString("WAV 16-bit 8 kHz mono"), 5000);
        QCOMPARE(streamRequests("pa71").size(), 1);
        coord_->stop();
    }
    void aSameCopyRetryKeepsTheLabel() {
        freshPlayer();
        QStringList seen;
        auto c = connect(&state_, &PlayerState::playingCopyChanged, this, [&] { seen << state_.playingFrom(); });
        coord_->playQueue(QJsonArray{track("retryonce7")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("retryonce7").size(), 2, 10000);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        disconnect(c);
        QCOMPARE(state_.playingFrom(), QString("YouTube"));
        const qsizetype first = seen.indexOf("YouTube");
        QVERIFY(first >= 0);
        QVERIFY2(!seen.mid(first).contains(QString()), qPrintable(seen.join('|')));
        coord_->stop();
    }
    void aFailureClearsTheCopy() {
        freshPlayer();
        coord_->playQueue(QJsonArray{track("quiet72")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QCOMPARE(state_.playingFrom(), QString("YouTube"));
        coord_->playTrackData(track("network7"));
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 5000);
        QCOMPARE(state_.playingFrom(), QString());
        QCOMPARE(state_.playingQuality(), QString());
        coord_->answerFailure("dismiss");
    }

    void libraryPlayAllKeepsUnplayableRowsAndSkipsThem() {
        freshPlayer();
        coord_->setStreamSources({});
        coord_->playQueue(QJsonArray{track("short11"), pluginSong("pu1"), track("short12")}, 0);
        QCOMPARE(queueIds(), (QStringList{"short11", "short12"}));
        coord_->stop();

        freshPlayer();
        coord_->setStreamSources({});
        coord_->playQueue(QJsonArray{track("short13"), pluginSong("pu1"), track("short14")}, 0, true);
        QCOMPARE(queueIds(), (QStringList{"short13", "pu1", "short14"}));
        QVERIFY(rowPlayable(0));
        QVERIFY(!rowPlayable(1));
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("short14"), 10000);
        QCOMPARE(queue_.currentIndex(), 2);
        QCOMPARE(state_.error(), QString("Skipped \u201cSong pu1\u201d: no source can play it."));
        QVERIFY(state_.failCause().isEmpty());
        QVERIFY(streamRequests("pu1").isEmpty());
        coord_->stop();

        setHide(false);
        freshPlayer();
        coord_->setStreamSources({});
        coord_->playQueue(QJsonArray{track("short21"), pluginSong("pu1"), track("short22")}, 0);
        QCOMPARE(queueIds(), (QStringList{"short21", "pu1", "short22"}));
        coord_->stop();
        setHide(true);
    }

    void addingALibrarySongThatCannotPlayAddsIt() {
        freshPlayer();
        coord_->setStreamSources({});
        coord_->playQueue(QJsonArray{track("short23")}, 0);
        coord_->addToQueue(QJsonArray{pluginSong("pu8")}, true);
        coord_->playNext(QJsonArray{pluginSong("pu9")}, true);
        QCOMPARE(queueIds(), (QStringList{"short23", "pu9", "pu8"}));
        QVERIFY(!rowPlayable(1));
        coord_->stop();
    }

    void libraryPlayAllStartsAtTheFirstRowThatCanPlay() {
        freshPlayer();
        coord_->setStreamSources({});
        coord_->playQueue(QJsonArray{pluginSong("pu10"), track("short24"), track("short25")}, -1, true);
        QCOMPARE(queueIds(), (QStringList{"pu10", "short24", "short25"}));
        QCOMPARE(queue_.currentIndex(), 1);
        QCOMPARE(state_.currentTrack().id, QString("short24"));
        QCOMPARE(state_.error(), QString("Skipped \u201cSong pu10\u201d: no source can play it."));
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("short24").size(), 1, 5000);
        QVERIFY(streamRequests("pu10").isEmpty());
        QVERIFY(state_.failCause().isEmpty());
        coord_->stop();
        state_.setError(QString());

        coord_->playQueue(QJsonArray{pluginSong("pu10"), track("short24")}, 0, true);
        QCOMPARE(state_.currentTrack().id, QString("pu10"));
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("pu10").size(), 1, 5000);
        QVERIFY(state_.error().isEmpty());
        coord_->stop();
    }

    void shufflePassingOverARowWarnsOnce() {
        freshPlayer();
        coord_->setStreamSources({});
        state_.setShuffle(true);
        coord_->playQueue(QJsonArray{track("short26"), pluginSong("pu11")}, 0, true);
        QCOMPARE(queueIds(), (QStringList{"short26", "pu11"}));
        QTRY_COMPARE_WITH_TIMEOUT(state_.error(), QString("Skipped \u201cSong pu11\u201d: no source can play it."), 10000);
        QCOMPARE(state_.currentTrack().id, QString("short26"));
        QVERIFY(streamRequests("pu11").isEmpty());
        state_.setError(QString());
        coord_->next();
        QVERIFY(state_.error().isEmpty());
        state_.setShuffle(false);
        coord_->stop();
    }

    void aClickedUnplayableLibraryRowPlaysAsToday() {
        freshPlayer();
        coord_->setStreamSources({});
        coord_->playQueue(QJsonArray{track("short15"), pluginSong("pu2"), track("short16")}, 1);
        QCOMPARE(state_.currentTrack().id, QString("pu2"));
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("pu2").size(), 1, 5000);
        QCOMPARE(queueIds(), (QStringList{"short15", "pu2", "short16"}));
        QCOMPARE(queue_.currentIndex(), 1);
        QVERIFY(state_.error().isEmpty());
        coord_->stop();
    }

    void addingToTheQueueLeavesOutUnplayableRows() {
        freshPlayer();
        coord_->setStreamSources({});
        coord_->playQueue(QJsonArray{track("short17")}, 0);
        coord_->addToQueue(QJsonArray{pluginSong("pu5"), track("short18")});
        coord_->playNext(QJsonArray{pluginSong("pu6"), QJsonObject{{"id", "nocopy:00ff"}, {"title", "Gone"}, {"playable", false}}});
        QCOMPARE(queueIds(), (QStringList{"short17", "short18"}));
        coord_->setStreamSources({"fakesrc"});
        coord_->addToQueue(QJsonArray{pluginSong("pu7")});
        QCOMPARE(queueIds(), (QStringList{"short17", "short18", "pu7"}));
        coord_->stop();
    }

    void queueingOnlyUnplayableRowsSaysWhy() {
        freshPlayer();
        coord_->setStreamSources({});
        coord_->playQueue(QJsonArray{track("short21")}, 0);
        coord_->addToQueue(QJsonArray{pluginSong("pu10")});
        QCOMPARE(queueIds(), (QStringList{"short21"}));
        QCOMPARE(state_.error(), QString("No source can play \u201cSong pu10\u201d."));
        state_.setError(QString());
        coord_->playNext(QJsonArray{pluginSong("pu11")});
        QCOMPARE(queueIds(), (QStringList{"short21"}));
        QCOMPARE(state_.error(), QString("No source can play \u201cSong pu11\u201d."));
        coord_->stop();
    }

    void aSourceTurnedOffMidQueueIsSkipped() {
        freshPlayer();
        coord_->setStreamSources({"fakesrc"});
        coord_->playQueue(QJsonArray{track("short19"), pluginSong("pu3"), track("short20")}, 0);
        QCOMPARE(queueIds(), (QStringList{"short19", "pu3", "short20"}));
        QVERIFY(rowPlayable(1));
        coord_->setStreamSources({});
        QVERIFY(!rowPlayable(1));
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("short20"), 10000);
        QCOMPARE(state_.error(), QString("Skipped \u201cSong pu3\u201d: no source can play it."));
        coord_->stop();
    }

    void aMarkedRowPlaysOnceItsSourceIsOn() {
        freshPlayer();
        coord_->setStreamSources({"fakesrc"});
        QJsonObject marked = pluginSong("pm1");
        marked["playable"] = false;
        QJsonObject catalogue{{"id", "pm2"}, {"title", "Song pm2"}, {"source", "catonly"}, {"playable", false}};
        const QJsonObject gone{{"id", "nocopy:0c0d"}, {"title", "Gone"}, {"source", "fakesrc"}, {"playable", false}};
        suggestions_.set({Track::fromJson(marked), Track::fromJson(catalogue), Track::fromJson(gone)}, Track{});
        const int role = suggestions_.roleNames().key("playable");
        QVERIFY(suggestions_.data(suggestions_.index(0), role).toBool());
        QVERIFY(!suggestions_.data(suggestions_.index(1), role).toBool());
        QVERIFY(!suggestions_.data(suggestions_.index(2), role).toBool());
        coord_->playSuggestion(0);
        QCOMPARE(state_.currentTrack().id, QString("pm1"));
        QVERIFY(state_.error().isEmpty());
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("pm1").size(), 1, 5000);
        coord_->playNext(QJsonArray{catalogue, marked});
        QVERIFY(rowPlayable(queue_.currentIndex() + 1));
        coord_->setStreamSources({});
        QVERIFY(!suggestions_.data(suggestions_.index(0), role).toBool());
        coord_->stop();
        state_.setError(QString());
        coord_->setStreamSources({"fakesrc"});
        coord_->playTrackData(catalogue);
        QCOMPARE(state_.error(), QString("No source can play \u201cSong pm2\u201d."));
        QVERIFY(streamRequests("pm2").isEmpty());
        suggestions_.clear();
        state_.setError(QString());
    }

    void clickingAnUnplayableRowWarns() {
        freshPlayer();
        setHide(false);
        coord_->setStreamSources({});
        coord_->playQueue(QJsonArray{track("quiet50"), pluginSong("pu4")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        coord_->jumpQueue(1);
        QCOMPARE(state_.currentTrack().id, QString("quiet50"));
        QCOMPARE(queue_.currentIndex(), 0);
        QCOMPARE(state_.error(), QString("No source can play \u201cSong pu4\u201d."));
        state_.setError(QString());
        const QJsonObject gone{{"id", "nocopy:0a0b"}, {"title", "Gone"}, {"playable", false}};
        coord_->playTrackData(gone);
        QCOMPARE(state_.currentTrack().id, QString("quiet50"));
        QCOMPARE(queueIds(), (QStringList{"quiet50", "pu4"}));
        QCOMPARE(state_.error(), QString("No source can play \u201cGone\u201d."));
        state_.setError(QString());
        suggestions_.set({Track::fromJson(gone)}, Track{});
        coord_->playSuggestion(0);
        QCOMPARE(state_.currentTrack().id, QString("quiet50"));
        QCOMPARE(state_.error(), QString("No source can play \u201cGone\u201d."));
        QVERIFY(state_.isPlaying());
        QVERIFY(streamRequests("pu4").isEmpty());
        QVERIFY(streamRequests("nocopy:0a0b").isEmpty());
        suggestions_.clear();
        coord_->stop();
        setHide(true);
    }

    void albumRowsInOrderAreARun() {
        auto row = [](const QString& id, const QString& key, int at = -1) {
            QJsonObject o = track(id);
            o["albumKey"] = key;
            o["albumIndex"] = at >= 0 ? at : QString(id).remove("alb").toInt() - 1;
            return Track::fromJson(o);
        };
        queue_.setQueue({row("alb1", "A"), row("alb2", "A"), row("alb3", "B")}, 0);
        QVERIFY(coord_->inAlbumOrder(0, 1));
        QVERIFY(!coord_->inAlbumOrder(1, 2));
        QVERIFY(!coord_->inAlbumOrder(1, 0));
        state_.setRepeat(PlayerState::RepeatAll);
        QVERIFY(!coord_->inAlbumOrder(2, 0));
        state_.setRepeat(PlayerState::RepeatOff);
        state_.setShuffle(true);
        QVERIFY(!coord_->inAlbumOrder(0, 1));
        state_.setShuffle(false);
        queue_.setQueue({row("alb1", "A"), row("alb2", "A"), row("alb3", "A"), row("alb4", "A")}, 0);
        coord_->shuffleQueue();
        QVERIFY(!coord_->inAlbumOrder(0, 1));
        queue_.setQueue({row("alb1", "A"), row("alb2", "A"), row("alb3", "A")}, 0);
        coord_->reorderQueue(2, 1);
        QVERIFY(!coord_->inAlbumOrder(0, 1));
        QVERIFY(!coord_->inAlbumOrder(1, 2));
        queue_.setQueue({Track::fromJson(track("x1")), Track::fromJson(track("x2"))}, 0);
        QVERIFY(!coord_->inAlbumOrder(0, 1));
        queue_.setQueue({row("alb1", "A"), row("alb2", "A"), row("alb1", "A"), row("alb2", "A")}, 0);
        QVERIFY(coord_->inAlbumOrder(0, 1));
        QVERIFY(!coord_->inAlbumOrder(1, 2));
        QVERIFY(coord_->inAlbumOrder(2, 3));
        queue_.setQueue({row("alb1", "A"), row("alb2", "A"), row("alb3", "A"), row("x1", "")}, 0);
        coord_->reorderQueue(1, 3);
        QVERIFY(!coord_->inAlbumOrder(0, 1));
        queue_.clear();
    }

    void aCopyThatWantsListeningSendsWhatItHeard() {
        freshPlayer();
        fakeSet({{"listen", QJsonArray{"short1"}}});
        coord_->playQueue(QJsonArray{track("short1")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(heardRequests("youtube:short1").size(), 1, 10000);
        const QJsonObject r = heardRequests("youtube:short1").first();
        QCOMPARE(r["p"].toObject()["track"].toObject()["id"].toString(), QString("short1"));
        const QString file = r["p"].toObject()["file"].toString();
        QVERIFY2(file.startsWith(heardDir() + QStringLiteral("/listen-%1-").arg(QCoreApplication::applicationPid()))
                 && file.endsWith(".wav"), qPrintable(file));
        QVERIFY(r["exists"].toBool());
        QCOMPARE(r["p"].toObject()["duration"].toDouble(), 100.0);
        QVERIFY(r["p"].toObject().contains("from"));
        QVERIFY2(r["p"].toObject()["from"].toDouble() < 0.1, qPrintable(QString::number(r["p"].toObject()["from"].toDouble())));
        QVERIFY2(r["bytes"].toInt() > 44 + 2 * 48000 * 19 / 10, qPrintable(QString::number(r["bytes"].toInt())));
        QTest::qWait(300);
        QCOMPARE(heardRequests("youtube:short1").size(), 1);
        QVERIFY(heardFiles().isEmpty());
        fakeSet({{"listen", QJsonArray{}}});
        coord_->stop();
    }

    void aSeekBeforeTheEndSendsNothing() {
        freshPlayer();
        fakeSet({{"listen", QJsonArray{"quiet70"}}});
        coord_->playQueue(QJsonArray{track("quiet70")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QTRY_COMPARE_WITH_TIMEOUT(heardFiles().size(), 1, 5000);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() > 0.5, 5000);
        coord_->seek(10);
        QTRY_VERIFY_WITH_TIMEOUT(heardFiles().isEmpty(), 5000);
        QTest::qWait(500);
        QVERIFY(heardRequests("youtube:quiet70").isEmpty());
        coord_->playQueue(QJsonArray{track("quiet70")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(heardFiles().size(), 1, 10000);
        coord_->playQueue(QJsonArray{track("quiet71")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(heardFiles().isEmpty(), 5000);
        QTest::qWait(300);
        QVERIFY(heardRequests("youtube:quiet70").isEmpty());
        fakeSet({{"listen", QJsonArray{}}});
        coord_->stop();
    }

    void aTrimmedEndSendsWhatItHeard() {
        freshPlayer();
        fakeSet({{"listen", QJsonArray{"quiet74"}}});
        coord_->playQueue(QJsonArray{track("quiet74")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QTRY_COMPARE_WITH_TIMEOUT(heardFiles().size(), 1, 5000);
        coord_->adoptSilence(0, 2.0);
        QTRY_COMPARE_WITH_TIMEOUT(heardRequests("youtube:quiet74").size(), 1, 10000);
        const QJsonObject r = heardRequests("youtube:quiet74").first();
        QVERIFY(r["exists"].toBool());
        QVERIFY2(r["bytes"].toInt() > 44 + 48000 * 2, qPrintable(QString::number(r["bytes"].toInt())));
        fakeSet({{"listen", QJsonArray{}}});
        coord_->stop();
    }

    void aRecordingTheSidecarAnsweredIsDeleted() {
        freshPlayer();
        fakeSet({{"listen", QJsonArray{"whole11", "whole12"}}, {"heardKeeps", true}});
        coord_->playQueue(QJsonArray{track("whole11")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(heardRequests("youtube:whole11").size(), 1, 10000);
        QVERIFY(heardRequests("youtube:whole11").first()["exists"].toBool());
        QTRY_VERIFY_WITH_TIMEOUT(heardFiles().isEmpty(), 3000);
        fakeSet({{"heardFails", true}});
        coord_->playQueue(QJsonArray{track("whole12")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(heardRequests("youtube:whole12").size(), 1, 10000);
        QTRY_VERIFY_WITH_TIMEOUT(heardFiles().isEmpty(), 3000);
        fakeSet({{"listen", QJsonArray{}}, {"heardKeeps", false}, {"heardFails", false}});
        coord_->stop();
    }

    void aStreamWithoutItsLengthSendsNone() {
        freshPlayer();
        fakeSet({{"listen", QJsonArray{"whole13"}}, {"noDuration", QJsonArray{"whole13"}}});
        coord_->playQueue(QJsonArray{track("whole13")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(heardRequests("youtube:whole13").size(), 1, 10000);
        QVERIFY(!heardRequests("youtube:whole13").first()["p"].toObject().contains("duration"));
        fakeSet({{"listen", QJsonArray{}}, {"noDuration", QJsonArray{}}});
        coord_->stop();
    }

    void aPlayWithoutALengthSendsTheDecoders() {
        freshPlayer();
        const auto lengths = [this](const QString& copy) {
            QList<QJsonObject> out;
            for (const auto& r : requests())
                if (r["m"].toString() == "song/length" && r["p"].toObject()["copy"].toString() == copy) out << r["p"].toObject();
            return out;
        };
        fakeSet({{"noDuration", QJsonArray{"whole14"}}});
        coord_->playQueue(QJsonArray{QJsonObject{{"id", "whole14"}, {"title", "Track whole14"}}}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(lengths("youtube:whole14").size(), 1, 10000);
        QVERIFY(lengths("youtube:whole14").first()["duration"].toDouble() > 0);
        QCOMPARE(lengths("youtube:whole14").first()["track"].toObject()["id"].toString(), QString("whole14"));
        QTest::qWait(500);
        QCOMPARE(lengths("youtube:whole14").size(), 1);
        coord_->playQueue(QJsonArray{track("whole15")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("whole15"), 10000);
        QTest::qWait(500);
        QCOMPARE(lengths("youtube:whole15").size(), 0);
        fakeSet({{"noDuration", QJsonArray{}}});
        coord_->stop();
    }

    void anAuditionGoesBackToTheSongWhereItWas() {
        freshPlayer();
        coord_->playQueue(QJsonArray{track("quiet801"), track("quiet802"), track("quiet803")}, 1);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() > 2.0, 10000);
        const double at = std::max(engine_->position(), state_.position());
        coord_->audition(track("quiet811"), 1.5);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("quiet811"), 10000);
        QCOMPARE(queueIds(), (QStringList{"quiet801", "quiet802", "quiet803"}));
        QCOMPARE(queue_.currentIndex(), 1);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("quiet802"), 10000);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        const double back = std::max(engine_->position(), state_.position());
        QVERIFY2(back >= at - 0.5 && back < at + 3.0, qPrintable(QStringLiteral("%1 then %2").arg(at).arg(back)));
        QCOMPARE(queueIds(), (QStringList{"quiet801", "quiet802", "quiet803"}));
        QCOMPARE(queue_.currentIndex(), 1);
        coord_->stop();
    }

    void anUntimedAuditionPlaysUntilEnded() {
        freshPlayer();
        coord_->playQueue(QJsonArray{track("quiet806")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() > 2.0, 10000);
        const double at = std::max(engine_->position(), state_.position());
        QSignalSpy changed(coord_.get(), &PlaybackCoordinator::auditioningChanged);
        coord_->audition(track("quiet815"), 0);
        QVERIFY(coord_->auditioning());
        QCOMPARE(changed.size(), 1);
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == QString("quiet815") && state_.isPlaying() && !state_.loading(), 10000);
        QTest::qWait(2500);
        QCOMPARE(state_.currentTrack().id, QString("quiet815"));
        QVERIFY(state_.isPlaying());
        coord_->endAudition();
        QVERIFY(!coord_->auditioning());
        QCOMPARE(changed.size(), 2);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("quiet806"), 10000);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        const double back = std::max(engine_->position(), state_.position());
        QVERIFY2(back >= at - 0.5 && back < at + 3.0, qPrintable(QStringLiteral("%1 then %2").arg(at).arg(back)));
        coord_->endAudition();
        QCOMPARE(changed.size(), 2);
        coord_->stop();
    }

    void anAuditionOverNothingLeavesThePlayerEmpty() {
        freshPlayer();
        state_.setTrack(Track{});
        coord_->audition(track("quiet814"), 1.0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("quiet814"), 10000);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.hasTrack(), 10000);
        QVERIFY(!state_.isPlaying());
        QCOMPARE(state_.duration(), 0.0);
        QTest::qWait(800);
        QVERIFY(!state_.hasTrack());
        QVERIFY(!state_.isPlaying());
    }

    void anAuditionKeepsThePauseAndGivesWayToAPlay() {
        freshPlayer();
        coord_->playQueue(QJsonArray{track("quiet804")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() > 1.0, 10000);
        coord_->togglePlay();
        QTRY_VERIFY_WITH_TIMEOUT(!state_.isPlaying(), 5000);
        coord_->audition(track("quiet812"), 1.0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("quiet812"), 10000);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("quiet804"), 10000);
        QTest::qWait(500);
        QVERIFY(!state_.isPlaying());
        coord_->audition(track("quiet813"), 1.0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("quiet813"), 10000);
        coord_->playQueue(QJsonArray{track("quiet805")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("quiet805"), 10000);
        QTest::qWait(1500);
        QCOMPARE(state_.currentTrack().id, QString("quiet805"));
        coord_->stop();
    }

    void anAuditionIsNoPlayAndNoEvent() {
        freshPlayer();
        const int from = requests().size();
        coord_->playQueue(QJsonArray{pluginSong("pl901")}, 0);
        const auto plays = [this, from](const QString& m) {
            QList<QJsonObject> out;
            const auto all = requests();
            for (int i = from; i < all.size(); ++i) if (all[i]["m"].toString() == m) out << all[i]["p"].toObject();
            return out;
        };
        QTRY_COMPARE_WITH_TIMEOUT(plays("plays/add").size(), 1, 15000);
        const QString key = plays("plays/add").first()["key"].toString();
        const int eventsBefore = requests().size();
        coord_->audition(track("quiet831"), 1.0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("quiet831"), 10000);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("pl901"), 10000);
        QCOMPARE(plays("plays/end").size(), 0);
        QTRY_COMPARE_WITH_TIMEOUT(plays("plays/end").size(), 1, 15000);
        QCOMPARE(plays("plays/end").first()["key"].toString(), key);
        QVERIFY2(plays("plays/end").first()["seconds"].toDouble() > 4.5 && plays("plays/end").first()["seconds"].toDouble() < 7.5,
                 qPrintable(QString::number(plays("plays/end").first()["seconds"].toDouble())));
        for (const QString m : {"plays/add", "plays/progress", "plays/end"})
            for (const auto& p : plays(m)) QVERIFY(!p["copy"].toString().contains("quiet831"));
        const auto all = requests();
        int again = 0;
        for (int i = eventsBefore; i < all.size(); ++i) {
            if (all[i]["m"].toString() != "player/event") continue;
            const QJsonObject p = all[i]["p"].toObject();
            QVERIFY2(!QJsonDocument(p).toJson().contains("quiet831"), QJsonDocument(p).toJson().constData());
            if (p["type"].toString() == "trackChanged") ++again;
        }
        QCOMPARE(again, 0);
        coord_->stop();
    }

    void anotherMelosRecordingIsLeftAlone() {
        freshPlayer();
        fakeSet({{"listen", QJsonArray{"quiet77"}}});
        const QString theirs = heardDir() + QStringLiteral("/listen-%1-1.wav").arg(QCoreApplication::applicationPid());
        {
            QFile f(theirs);
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write("theirs");
        }
        coord_->playQueue(QJsonArray{track("quiet77")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() > 1.0, 10000);
        QTest::qWait(300);
        QFile f(theirs);
        QVERIFY(f.open(QIODevice::ReadOnly));
        QCOMPARE(f.readAll(), QByteArray("theirs"));
        f.close();
        coord_->stop();
        QTest::qWait(300);
        QVERIFY(QFile::exists(theirs));
        QVERIFY(heardRequests("youtube:quiet77").isEmpty());
        QFile::remove(theirs);
        fakeSet({{"listen", QJsonArray{}}});
    }

    void aPlayStartingInTheIntroIsHeardFromThere() {
        freshPlayer();
        fakeSet({{"listen", QJsonArray{"quiet75", "quiet76"}}});
        coord_->playQueue(QJsonArray{track("quiet75")}, 0);
        coord_->adoptSilence(3, 6);
        QTRY_COMPARE_WITH_TIMEOUT(heardRequests("youtube:quiet75").size(), 1, 15000);
        const int bytes = heardRequests("youtube:quiet75").first()["bytes"].toInt();
        const double from = heardRequests("youtube:quiet75").first()["p"].toObject()["from"].toDouble();
        QVERIFY2(std::abs(from - 3.0) < 0.1, qPrintable(QString::number(from)));
        QVERIFY2(bytes > 44 + 96000 * 25 / 10 && bytes < 44 + 96000 * 35 / 10, qPrintable(QString::number(bytes)));
        coord_->playQueue(QJsonArray{track("quiet76")}, 0);
        coord_->adoptSilence(15, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() > 15.5, 10000);
        QTest::qWait(300);
        QVERIFY(heardFiles().isEmpty());
        coord_->stop();
        QTest::qWait(300);
        QVERIFY(heardRequests("youtube:quiet76").isEmpty());
        fakeSet({{"listen", QJsonArray{}}});
    }

    void recordingsOfAGoneMeloAreSwept() {
        QVERIFY(QDir().mkpath(heardDir()));
        QFile::setPermissions(heardDir(), QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner);
        QProcess gone;
        gone.start(QStringLiteral("true"));
        QVERIFY(gone.waitForFinished(5000));
        const qint64 dead = gone.processId() > 0 ? gone.processId() : 999999999;
        const auto plant = [this](const QString& name) {
            QFile f(heardDir() + u'/' + name);
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write("x");
        };
        const QString theirs = QStringLiteral("listen-%1-1.wav").arg(dead);
        const QString mine = QStringLiteral("listen-%1-99.wav").arg(QCoreApplication::applicationPid());
        const QString running = QStringLiteral("listen-1-1.wav");
        plant(theirs); plant(mine); plant(running); plant(QStringLiteral("notes.txt"));
        QFile writing(heardDir() + u'/' + running);
        QVERIFY(writing.open(QIODevice::Append));
        PlaybackCoordinator::sweepHeard();
        writing.close();
        const QStringList left = heardFiles();
        QVERIFY2(!left.contains(theirs), qPrintable(left.join(',')));
        QVERIFY(left.contains(mine) && left.contains(running) && left.contains("notes.txt"));
        for (const QString& f : {mine, running, QStringLiteral("notes.txt")}) QFile::remove(heardDir() + u'/' + f);
    }

    void aPrefetchAsksToWaitForMatches() {
        prefetchNext("quiet72", "quiet73");
        QCOMPARE(streamRequests("quiet73").first()["prefetch"].toBool(), true);
        QVERIFY(!streamRequests("quiet73").first().contains("fast"));
        QVERIFY(!streamRequests("quiet72").first().contains("prefetch"));
        coord_->stop();
    }

    void segmentsFollowThePlayingCopy() {
        settings_->uiSet(QStringLiteral("sponsorBlock"), true);
        const QJsonArray seg{QJsonObject{{"start", 40.0}, {"end", 50.0}, {"category", "sponsor"}}};
        const QJsonArray early{QJsonObject{{"start", 10.0}, {"end", 20.0}, {"category", "sponsor"}}};
        fakeSet({{"segments", QJsonObject{{"quiet80", seg}, {"quiet81", seg}, {"quiet82", seg}, {"quiet83", early}}}});
        freshPlayer();
        coord_->playQueue(QJsonArray{track("quiet80")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QTRY_COMPARE_WITH_TIMEOUT(coord_->sponsorRanges().size(), 1, 3000);
        for (const int delay : {0, 600}) {
            const QString id = delay ? QStringLiteral("quiet82") : QStringLiteral("quiet81");
            fakeSet({{"copyAs", QJsonObject{{id, "fakesrc:sc" + id}}}, {"segmentsDelayMs", delay}});
            freshPlayer();
            coord_->playQueue(QJsonArray{track(id)}, 0);
            QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
            QTest::qWait(900);
            QVERIFY2(coord_->sponsorRanges().isEmpty(), qPrintable(id));
        }
        fakeSet({{"copyAs", QJsonObject{{"pq84", "youtube:quiet83"}}}, {"segmentsDelayMs", 0}});
        freshPlayer();
        coord_->playQueue(QJsonArray{pluginSong("pq84")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QTRY_COMPARE_WITH_TIMEOUT(coord_->sponsorRanges().size(), 1, 3000);
        QCOMPARE(asks("sponsorblock/segments", "videoId", "quiet83"), 1);
        coord_->stop();
        fakeSet({{"copyAs", QJsonObject{}}, {"segments", QJsonObject{}}});
        settings_->uiSet(QStringLiteral("sponsorBlock"), false);
    }

    void aPrefetchedCopyBringsItsOwnSegments() {
        settings_->uiSet(QStringLiteral("sponsorBlock"), true);
        const QJsonArray seg{QJsonObject{{"start", 40.0}, {"end", 50.0}, {"category", "sponsor"}}};
        fakeSet({{"segments", QJsonObject{{"quiet86", seg}, {"quiet88", seg}}},
                 {"copyAs", QJsonObject{{"quiet86", "fakesrc:sc86"}}}});
        prefetchNext("quiet85", "quiet86");
        QCOMPARE(asks("sponsorblock/segments", "videoId", "quiet86"), 0);
        coord_->next();
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == "quiet86" && state_.isPlaying() && !state_.loading(), 10000);
        QTest::qWait(500);
        QVERIFY(coord_->sponsorRanges().isEmpty());
        QCOMPARE(asks("sponsorblock/segments", "videoId", "quiet86"), 0);
        prefetchNext("quiet87", "quiet88");
        QTRY_COMPARE_WITH_TIMEOUT(asks("sponsorblock/segments", "videoId", "quiet88"), 1, 3000);
        coord_->next();
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == "quiet88" && state_.isPlaying() && !state_.loading(), 10000);
        QTRY_COMPARE_WITH_TIMEOUT(coord_->sponsorRanges().size(), 1, 3000);
        coord_->stop();
        fakeSet({{"copyAs", QJsonObject{}}, {"segments", QJsonObject{}}});
        settings_->uiSet(QStringLiteral("sponsorBlock"), false);
    }

    void aCopyOfAnotherSourceKeepsTheTracksArtist() {
        const auto withArtist = [](const QString& id) { QJsonObject o = track(id); o["channel"] = "Artist"; return o; };
        fakeSet({{"copyAs", QJsonObject{{"quiet90", "fakesrc:sc90"}, {"quiet93", "fakesrc:sc93"}}},
                 {"channels", QJsonObject{{"quiet90", "Uploader"}, {"quiet91", "Artist - Topic"}, {"quiet93", "Uploader"}}}});
        freshPlayer();
        coord_->playQueue(QJsonArray{withArtist("quiet90")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QCOMPARE(state_.currentTrack().channel, QString("Artist"));
        freshPlayer();
        coord_->playQueue(QJsonArray{withArtist("quiet91")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QCOMPARE(state_.currentTrack().channel, QString("Artist - Topic"));
        freshPlayer();
        coord_->playQueue(QJsonArray{withArtist("quiet92"), withArtist("quiet93")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        ticks(1, 2);
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("quiet93").size(), 1, 5000);
        QTest::qWait(300);
        coord_->next();
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == "quiet93" && state_.isPlaying() && !state_.loading(), 10000);
        QCOMPARE(streamRequests("quiet93").size(), 1);
        QCOMPARE(state_.currentTrack().channel, QString("Artist"));
        coord_->stop();
        fakeSet({{"copyAs", QJsonObject{}}, {"channels", QJsonObject{}}});
    }

    void aPluginTrackWithAYouTubeCopyIsPlayable() {
        freshPlayer();
        coord_->setStreamSources({});
        QJsonObject pa = pluginSong("pa1");
        QVERIFY(!coord_->isPlayable(Track::fromJson(pa)));
        pa["songSources"] = QJsonArray{"fakesrc", "youtube"};
        QVERIFY(coord_->isPlayable(Track::fromJson(pa)));
        pa["playable"] = false;
        QVERIFY(coord_->isPlayable(Track::fromJson(pa)));
        pa["songSources"] = QJsonArray{"fakesrc", "othersrc"};
        QVERIFY(!coord_->isPlayable(Track::fromJson(pa)));
        coord_->setStreamSources({"othersrc"});
        QVERIFY(coord_->isPlayable(Track::fromJson(pa)));
        coord_->setStreamSources({});
        QVERIFY(!coord_->isPlayable(Track::fromJson(pa)));
        pa["songFile"] = true;
        QVERIFY(coord_->isPlayable(Track::fromJson(pa)));
        QCOMPARE(Track::fromJson(pa).toJson().value("songFile").toBool(), true);
        freshPlayer();
    }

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
        QCOMPARE(heard(), crossfade > 0);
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

    void aHeldLoadStaysHeldThroughRetryAndFallback() {
        crossfadeOnSkip(2);
        const QJsonArray rows{track("quiet70"), track("quiet71"), track("slowtwocopy1")};
        coord_->playQueue(rows, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        coord_->playQueue(rows, 2);
        coord_->togglePlay();
        QVERIFY(!state_.isPlaying());
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingFrom(), QString("Downloaded"), 15000);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading(), 5000);
        QVERIFY(streamRequests("slowtwocopy1").size() >= 3);
        QTest::qWait(500);
        QCOMPARE(state_.currentTrack().id, QString("slowtwocopy1"));
        QVERIFY(state_.failCause().isEmpty());
        QVERIFY(!state_.isPlaying());
        QVERIFY(engine_->paused());
        QVERIFY(!heard());
        coord_->togglePlay();
        QVERIFY(state_.isPlaying());
        QVERIFY(heard());
        coord_->stop();
        crossfadeOnSkip(0);
    }

    void aPausedTracksRetryStaysPaused() {
        freshPlayer();
        coord_->playQueue(QJsonArray{track("slowtwocopy2")}, 0);
        QVERIFY(state_.loading());
        QVERIFY(state_.isPlaying());
        coord_->pauseBuiltin();
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingFrom(), QString("Downloaded"), 15000);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading(), 5000);
        QTest::qWait(500);
        QVERIFY(!state_.isPlaying());
        QVERIFY(!heard());
        coord_->stop();
    }

    void aHeldLoadFallingBackToAnotherSourceStaysPaused() {
        fakeSet({{"copyAs", QJsonObject{{"twocopy3", "fakesrc:sc3"}}}});
        freshPlayer();
        coord_->playQueue(QJsonArray{track("slowtwocopy3")}, 0);
        QVERIFY(state_.loading());
        coord_->togglePlay();
        QVERIFY(!state_.isPlaying());
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingFrom(), QString("FakeTube"), 15000);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading(), 5000);
        QVERIFY(streamRequests("slowtwocopy3").size() >= 3);
        QTest::qWait(500);
        QVERIFY(state_.failCause().isEmpty());
        QVERIFY(!state_.isPlaying());
        QVERIFY(engine_->paused());
        QVERIFY(!heard());
        coord_->togglePlay();
        QVERIFY(state_.isPlaying());
        QVERIFY(heard());
        coord_->stop();
        fakeSet({{"copyAs", QJsonObject{}}});
    }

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

    void aNextWithNoTargetDropsTheHeldOutgoingTrack() {
        crossfadeOnSkip(2);
        const QJsonArray rows{track("quiet76"), track("slow5")};
        coord_->playQueue(rows, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        coord_->playQueue(rows, 1);
        coord_->togglePlay();
        QVERIFY(engine_->hasDeck());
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

    void aHeldTrackPlayedOnSurvivesALaterStreamError() {
        crossfadeOnSkip(2);
        const QJsonArray rows{track("quiet77"), track("quiet78"), track("slowdropcopy1")};
        coord_->playQueue(rows, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        coord_->playQueue(rows, 2);
        coord_->togglePlay();
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading(), 5000);
        QVERIFY(!state_.isPlaying());
        coord_->togglePlay();
        QVERIFY(state_.isPlaying());
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingFrom(), QString("Downloaded"), 15000);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading(), 5000);
        QTest::qWait(300);
        QVERIFY(state_.failCause().isEmpty());
        QVERIFY(state_.isPlaying());
        QVERIFY(!engine_->paused());
        QVERIFY(heard());
        coord_->stop();
        crossfadeOnSkip(0);
    }

    void aClickFromPauseReportsTheNewSong() {
        freshPlayer();
        coord_->playQueue(QJsonArray{track("quiet79")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        ticks(10, 2);
        coord_->togglePlay();
        QVERIFY(!state_.isPlaying());
        QVERIFY(state_.position() >= 10);
        const int before = requests().size();
        QJsonObject next = track("slow8");
        next["duration"] = 222.0;
        coord_->playTrackData(next);
        QVERIFY(state_.isPlaying());
        QJsonObject event;
        QTRY_VERIFY_WITH_TIMEOUT([&] {
            const auto all = requests();
            for (int i = before; i < all.size(); ++i) {
                const QJsonObject p = all[i]["p"].toObject();
                if (all[i]["m"].toString() == "player/event" && p["type"].toString() == "stateChanged"
                    && p["payload"].toObject()["playing"].toBool()) { event = p["payload"].toObject(); return true; }
            }
            return false;
        }(), 3000);
        QCOMPARE(event["position"].toDouble(), 0.0);
        QCOMPARE(event["duration"].toDouble(), 222.0);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading(), 5000);
        coord_->stop();
    }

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
        QTest::qWait(1500);
        QCOMPARE(state_.currentTrack().id, QString("quiet81"));
        QVERIFY(state_.isPlaying());
        QVERIFY(engine_->hasDeck());
        QVERIFY(heard());
        fakeSet({{"radioDelayMs", 0}});
        coord_->stop();
    }

    void aPlayHeardPastHalfIsAddedOnceAndEnded() {
        freshPlayer();
        countFast();
        const double before = double(QDateTime::currentMSecsSinceEpoch());
        coord_->playQueue(QJsonArray{track("lp10")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(playsAdded("lp10").size(), 1, 10000);
        const QJsonObject add = playsAdded("lp10").first();
        const QString key = add["key"].toString();
        QVERIFY2(key.startsWith(QString::number(QCoreApplication::applicationPid()) + "-"), qPrintable(key));
        QCOMPARE(add["copy"].toString(), QString("youtube:lp10"));
        QCOMPARE(add["track"].toObject()["title"].toString(), QString("Track lp10"));
        QVERIFY2(add["seconds"].toDouble() >= 3, qPrintable(QString::number(add["seconds"].toDouble())));
        QCOMPARE(add["duration"].toDouble(), 6.0);
        QVERIFY2(add["at"].toDouble() >= before && add["at"].toDouble() < before + 2500,
                 qPrintable(QString::number(add["at"].toDouble() - before)));
        QTRY_COMPARE_WITH_TIMEOUT(playsOf("end", key).size(), 1, 8000);
        const QJsonObject end = playsOf("end", key).first();
        QVERIFY2(end["seconds"].toDouble() >= 3, qPrintable(QString::number(end["seconds"].toDouble())));
        QCOMPARE(end["copy"].toString(), QString("youtube:lp10"));
        QTest::qWait(500);
        QCOMPARE(playsAdded("lp10").size(), 1);
        QCOMPARE(playsOf("end", key).size(), 1);
    }

    void aSeekPastHalfIsNotAPlay() {
        freshPlayer();
        countFast();
        coord_->playQueue(QJsonArray{track("lp11")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() >= 0.5, 5000);
        const qsizetype ends = plays("end").size();
        coord_->seek(5);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.isPlaying(), 8000);
        QTest::qWait(500);
        QVERIFY(playsAdded("lp11").isEmpty());
        QCOMPARE(plays("end").size(), ends);
    }

    void aCrossfadeEndsOnePlayAndStartsTheNext() {
        crossfadeOnSkip(2);
        countFast();
        QSignalSpy joined(engine_.get(), &AudioEngine::joined);
        coord_->playQueue(QJsonArray{track("lp12"), track("lp13")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(playsAdded("lp13").size(), 1, 15000);
        QCOMPARE(playsAdded("lp12").size(), 1);
        const QString first = playsAdded("lp12").first()["key"].toString();
        const QString second = playsAdded("lp13").first()["key"].toString();
        QVERIFY(first != second);
        QCOMPARE(playsOf("end", first).size(), 1);
        QVERIFY(logIndex("end", first) < logIndex("add", second));
        QTRY_COMPARE_WITH_TIMEOUT(playsOf("end", second).size(), 1, 8000);
        QCOMPARE(joined.size(), 0);
        crossfadeOnSkip(0);
    }

    void aGaplessJoinEndsOnePlayAndStartsTheNext() {
        freshPlayer();
        countFast();
        QSignalSpy joined(engine_.get(), &AudioEngine::joined);
        coord_->playQueue(albumRows({"lp14", "lp15"}), 0);
        QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 10000);
        QTRY_COMPARE_WITH_TIMEOUT(playsAdded("lp15").size(), 1, 8000);
        QCOMPARE(playsAdded("lp14").size(), 1);
        const QString first = playsAdded("lp14").first()["key"].toString();
        const QString second = playsAdded("lp15").first()["key"].toString();
        QVERIFY(first != second);
        QCOMPARE(playsOf("end", first).size(), 1);
        QVERIFY(logIndex("end", first) < logIndex("add", second));
        QTRY_COMPARE_WITH_TIMEOUT(playsOf("end", second).size(), 1, 8000);
    }

    void aCopySwitchIsOnePlay() {
        freshPlayer();
        countFast();
        coord_->playQueue(QJsonArray{track("lp16")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() >= 2.0, 5000);
        const double switched = double(QDateTime::currentMSecsSinceEpoch());
        coord_->playFrom(state_.currentTrack().toJson().toVariantMap(), "soundcloud:sc1");
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("lp16").size(), 2, 5000);
        QCOMPARE(streamRequests("lp16").last()["pick"].toString(), QString("soundcloud:sc1"));
        QTRY_COMPARE_WITH_TIMEOUT(playsAdded("lp16").size(), 1, 10000);
        const QString key = playsAdded("lp16").first()["key"].toString();
        QVERIFY(playsAdded("lp16").first()["at"].toDouble() < switched);
        QTRY_COMPARE_WITH_TIMEOUT(playsOf("end", key).size(), 1, 10000);
        QCOMPARE(playsOf("end", key).first()["copy"].toString(), QString("soundcloud:sc1"));
        QVERIFY2(playsOf("end", key).first()["seconds"].toDouble() >= 4.5,
                 qPrintable(QString::number(playsOf("end", key).first()["seconds"].toDouble())));
        QTest::qWait(300);
        QCOMPARE(playsAdded("lp16").size(), 1);
    }

    void aFallbackIsOnePlay() {
        freshPlayer();
        coord_->setPlayRulesForTest(PlayCount::Rules{8, 1});
        coord_->playQueue(QJsonArray{track("dropcopy5")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("dropcopy5").size(), 2, 15000);
        QCOMPARE(streamRequests("dropcopy5").last()["exclude"].toArray(), (QJsonArray{"youtube:dropcopy5"}));
        QTRY_COMPARE_WITH_TIMEOUT(playsAdded("dropcopy5").size(), 1, 6000);
        const QString key = playsAdded("dropcopy5").first()["key"].toString();
        coord_->playTrackData(track("quiet90"));
        QTRY_COMPARE_WITH_TIMEOUT(playsOf("end", key).size(), 1, 5000);
        QCOMPARE(playsOf("end", key).first()["copy"].toString(), QString("youtube:dropcopy5"));
        QVERIFY(playsOf("end", key).first()["seconds"].toDouble() >= 8);
        QCOMPARE(playsAdded("dropcopy5").size(), 1);
        coord_->stop();
    }

    void repeatOneCountsEachLoop() {
        freshPlayer();
        countFast();
        state_.setRepeat(PlayerState::RepeatOne);
        const auto off = qScopeGuard([this] { state_.setRepeat(PlayerState::RepeatOff); });
        coord_->playTrackData(track("lp17"));
        QTRY_COMPARE_WITH_TIMEOUT(playsAdded("lp17").size(), 2, 20000);
        const QString first = playsAdded("lp17").at(0)["key"].toString();
        const QString second = playsAdded("lp17").at(1)["key"].toString();
        QVERIFY(first != second);
        QCOMPARE(playsOf("end", first).size(), 1);
        QVERIFY(logIndex("end", first) < logIndex("add", second));
        coord_->stop();
    }

    void aFailedPlayEndsIt() {
        freshPlayer();
        countFast();
        coord_->playQueue(QJsonArray{track("dropfail5")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(playsAdded("dropfail5").size(), 1, 10000);
        const QString key = playsAdded("dropfail5").first()["key"].toString();
        QVERIFY(playsOf("end", key).isEmpty());
        QTRY_VERIFY_WITH_TIMEOUT(!state_.failCause().isEmpty(), 15000);
        QTRY_COMPARE_WITH_TIMEOUT(playsOf("end", key).size(), 1, 3000);
        QVERIFY(playsOf("end", key).first()["seconds"].toDouble() >= 4);
        coord_->answerFailure("dismiss");
    }

    void pausedPlaysSendNoProgress() {
        freshPlayer();
        countFast();
        coord_->setPlayProgressMs(200);
        coord_->playQueue(QJsonArray{track("quiet91")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(playsAdded("quiet91").size(), 1, 10000);
        const QString key = playsAdded("quiet91").first()["key"].toString();
        QTRY_VERIFY_WITH_TIMEOUT(playsOf("progress", key).size() >= 2, 3000);
        const QJsonObject p = playsOf("progress", key).last();
        QVERIFY(p["seconds"].toDouble() >= 4);
        QCOMPARE(p["copy"].toString(), QString("youtube:quiet91"));
        QCOMPARE(p["track"].toObject()["id"].toString(), QString("quiet91"));
        QCOMPARE(p["at"].toDouble(), playsAdded("quiet91").first()["at"].toDouble());
        QCOMPARE(p["duration"].toDouble(), 100.0);
        coord_->togglePlay();
        QVERIFY(engine_->paused());
        QTest::qWait(300);
        const qsizetype sent = playsOf("progress", key).size();
        QTest::qWait(1500);
        QCOMPARE(playsOf("progress", key).size(), sent);
        QVERIFY(playsOf("end", key).isEmpty());
        coord_->stop();
    }

    void aVersionsSwitchToAnotherTrackOfTheSongIsOnePlay() {
        freshPlayer();
        countFast();
        QJsonObject a = track("lp18"), b = track("lp19");
        a["songId"] = "song:lp18";
        b["songId"] = "song:lp18";
        coord_->setSongOf([](const QString& id) { return id == "lp18" || id == "lp19" ? QString("song:lp18") : QString(); });
        const auto unset = qScopeGuard([this] { coord_->setSongOf(nullptr); });
        coord_->playQueue(QJsonArray{a}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() >= 2.0, 5000);
        const double switched = double(QDateTime::currentMSecsSinceEpoch());
        coord_->playFrom(b.toVariantMap(), "soundcloud:sc3");
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("lp18").size(), 2, 5000);
        QCOMPARE(streamRequests("lp18").last()["pick"].toString(), QString("soundcloud:sc3"));
        QTRY_COMPARE_WITH_TIMEOUT(playsAdded("lp18").size(), 1, 10000);
        const QString key = playsAdded("lp18").first()["key"].toString();
        QVERIFY(playsAdded("lp18").first()["at"].toDouble() < switched);
        QTRY_COMPARE_WITH_TIMEOUT(playsOf("end", key).size(), 1, 10000);
        QCOMPARE(playsOf("end", key).first()["copy"].toString(), QString("soundcloud:sc3"));
        QVERIFY2(playsOf("end", key).first()["seconds"].toDouble() >= 4.5,
                 qPrintable(QString::number(playsOf("end", key).first()["seconds"].toDouble())));
        QVERIFY(playsAdded("lp19").isEmpty());
    }

    void aSkippedStartIsNotHeard() {
        loadPaused("quiet92");
        coord_->adoptSilence(1.5, 0);
        for (const double p : {0.25, 0.5, 0.75, 1.0}) tick(p);
        for (int i = 0; i <= 15; ++i) tick(1.5 + 0.25 * i);
        QTest::qWait(300);
        QVERIFY(playsAdded("quiet92").isEmpty());
        tick(5.5);
        QTRY_COMPARE_WITH_TIMEOUT(playsAdded("quiet92").size(), 1, 3000);
        QCOMPARE(playsAdded("quiet92").first()["seconds"].toDouble(), 4.0);
        coord_->stop();
    }

    void shortSeeksAreNotHeard() {
        loadPaused("quiet93");
        double pos = 1.0;
        tick(pos);
        for (int i = 0; i < 8; ++i) {
            pos += 0.9;
            coord_->seek(pos);
            tick(pos);
        }
        QTest::qWait(300);
        QVERIFY(playsAdded("quiet93").isEmpty());
        for (int i = 1; i <= 16; ++i) tick(pos + 0.25 * i);
        QTRY_COMPARE_WITH_TIMEOUT(playsAdded("quiet93").size(), 1, 3000);
        QVERIFY(qAbs(playsAdded("quiet93").first()["seconds"].toDouble() - 4.0) < 1e-6);
        coord_->stop();
    }

    void aRestartedSidecarIsToldOfTheOpenPlay() {
        loadPaused("quiet94");
        for (int i = 0; i <= 16; ++i) tick(1.0 + 0.25 * i);
        QTRY_COMPARE_WITH_TIMEOUT(playsAdded("quiet94").size(), 1, 3000);
        const QJsonObject add = playsAdded("quiet94").first();
        emit sidecar_->readyChanged();
        QTRY_COMPARE_WITH_TIMEOUT(playsAdded("quiet94").size(), 2, 3000);
        const QJsonObject again = playsAdded("quiet94").last();
        QCOMPARE(again["key"].toString(), add["key"].toString());
        QCOMPARE(again["at"].toDouble(), add["at"].toDouble());
        QCOMPARE(again["copy"].toString(), QString("youtube:quiet94"));
        coord_->playTrackData(track("quiet95"));
        const QString key = add["key"].toString();
        QTRY_COMPARE_WITH_TIMEOUT(playsOf("end", key).size(), 1, 3000);
        const QJsonObject end = playsOf("end", key).first();
        QCOMPARE(end["track"].toObject()["id"].toString(), QString("quiet94"));
        QCOMPARE(end["at"].toDouble(), add["at"].toDouble());
        QCOMPARE(end["duration"].toDouble(), 100.0);
        QCOMPARE(end["seconds"].toDouble(), 4.0);
        coord_->stop();
    }

    void aCopySwitchKeepsOneYouTubeSession() {
        freshPlayer();
        fakeSet({{"reportAs", QJsonObject{{"lp20", "short1"}}}});
        coord_->playQueue(QJsonArray{track("lp20")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() >= 1.0, 5000);
        QTRY_COMPARE_WITH_TIMEOUT(asks("report/playback", "videoId", "short1"), 1, 3000);
        coord_->playFrom(state_.currentTrack().toJson().toVariantMap(), "soundcloud:sc1");
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("lp20").size(), 2, 5000);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading() && state_.isPlaying(), 5000);
        QTest::qWait(300);
        QCOMPARE(asks("report/playback", "videoId", "short1"), 1);
        QCOMPARE(asks("report/playback", "videoId", "lp20"), 0);
        fakeSet({{"reportAs", QJsonObject{{"quiet196", "short1"}}}});
        coord_->playTrackData(track("quiet196"));
        QTRY_COMPARE_WITH_TIMEOUT(asks("report/playback", "videoId", "short1"), 2, 5000);
        coord_->stop();
    }

    void aPluginTrackWithAYouTubeCopyReportsIt() {
        freshPlayer();
        coord_->setStreamSources({"fakesrc"});
        const auto unsetSources = qScopeGuard([this] { coord_->setStreamSources({}); });
        fakeSet({{"reportAs", QJsonObject{{"pq20", "abcdefghijk"}}}});
        coord_->playTrackData(pluginSong("pq20"));
        QTRY_COMPARE_WITH_TIMEOUT(asks("report/playback", "videoId", "abcdefghijk"), 1, 5000);
        QCOMPARE(asks("report/playback", "videoId", "pq20"), 0);
        coord_->stop();
    }

    void aPrefetchedPlayReportsAsItsAnswerSays() {
        fakeSet({{"reportAs", QJsonObject{{"quiet199", "prefetched1"}}}});
        prefetchNext("quiet198", "quiet199");
        coord_->next();
        QTRY_COMPARE_WITH_TIMEOUT(asks("report/playback", "videoId", "prefetched1"), 1, 5000);
        QCOMPARE(streamRequests("quiet199").size(), 1);
        QCOMPARE(asks("report/playback", "videoId", "quiet199"), 0);
        coord_->stop();
    }

    void aCopySwitchToAnotherVideoMovesTheSession() {
        freshPlayer();
        fakeSet({{"cpn", true}, {"reportAs", QJsonObject{{"quiet140", "videoXxxxxx"}}},
                 {"reportAsPick", QJsonObject{{"youtube:quiet141", "videoYyyyyy"}}}});
        coord_->playQueue(QJsonArray{track("quiet140")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() >= 1.0, 5000);
        QTRY_COMPARE_WITH_TIMEOUT(asks("report/delayplay", "videoId", "videoXxxxxx"), 1, 3000);
        QTest::qWait(600);
        QCOMPARE(asks("report/watchtime", "videoId", "videoXxxxxx"), 0);
        coord_->playFrom(state_.currentTrack().toJson().toVariantMap(), "youtube:quiet141");
        QTRY_COMPARE_WITH_TIMEOUT(asks("report/playback", "videoId", "videoYyyyyy"), 1, 5000);
        QCOMPARE(asks("report/watchtime", "videoId", "videoXxxxxx"), 1);
        QCOMPARE(asks("report/playback", "videoId", "videoXxxxxx"), 1);
        coord_->stop();
        fakeSet({{"cpn", false}});
    }

    void aCopySwitchReportsEachVideoOnce() {
        freshPlayer();
        fakeSet({{"cpn", false}, {"keepReporting", true}, {"reportAs", QJsonObject{{"quiet142", "videoAaaaaa"}}},
                 {"reportAsPick", QJsonObject{{"youtube:quiet143", "videoBbbbbb"}}}});
        coord_->playQueue(QJsonArray{track("quiet142")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() >= 1.0, 5000);
        QTRY_COMPARE_WITH_TIMEOUT(asks("report/playback", "videoId", "videoAaaaaa"), 1, 3000);
        coord_->playFrom(state_.currentTrack().toJson().toVariantMap(), "youtube:quiet143");
        QTRY_COMPARE_WITH_TIMEOUT(asks("report/playback", "videoId", "videoBbbbbb"), 1, 5000);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading() && state_.isPlaying(), 5000);
        coord_->playFrom(state_.currentTrack().toJson().toVariantMap(), "soundcloud:sc1");
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("quiet142").size(), 3, 5000);
        const QJsonObject third = streamRequests("quiet142").last();
        QCOMPARE(third["reporting"].toString(), QString("videoBbbbbb"));
        QCOMPARE(third["reported"].toArray(), (QJsonArray{"videoAaaaaa", "videoBbbbbb"}));
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading() && state_.isPlaying(), 5000);
        QTest::qWait(300);
        QCOMPARE(asks("report/playback", "videoId", "videoAaaaaa"), 1);
        QCOMPARE(asks("report/playback", "videoId", "videoBbbbbb"), 1);
        coord_->playTrackData(track("quiet144"));
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("quiet144").size(), 1, 5000);
        QVERIFY(!streamRequests("quiet144").first().contains("reporting"));
        coord_->stop();
        fakeSet({{"keepReporting", false}});
    }

    void aGaplessJoinReportsAsItsAnswerSays() {
        freshPlayer();
        fakeSet({{"reportAs", QJsonObject{{"lp22", "joinedVideo"}}}});
        QSignalSpy joined(engine_.get(), &AudioEngine::joined);
        coord_->playQueue(albumRows({"lp21", "lp22"}), 0);
        QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 10000);
        QTRY_COMPARE_WITH_TIMEOUT(asks("report/playback", "videoId", "joinedVideo"), 1, 3000);
        QCOMPARE(asks("report/playback", "videoId", "lp22"), 0);
        coord_->stop();
    }

    void sendPlaybackOffMidPlayEndsTheSession() {
        freshPlayer();
        fakeSet({{"cpn", true}, {"reportAs", QJsonObject{{"quiet145", "videoZzzzzz"}}}});
        const auto on = qScopeGuard([this] { settings_->setSendPlayback(true); });
        coord_->playQueue(QJsonArray{track("quiet145")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() >= 1.0, 5000);
        QTRY_COMPARE_WITH_TIMEOUT(asks("report/delayplay", "videoId", "videoZzzzzz"), 1, 3000);
        settings_->setSendPlayback(false);
        QTRY_VERIFY_WITH_TIMEOUT(!settings_->sendPlayback(), 3000);
        const qsizetype off = requests().size();
        coord_->playFrom(state_.currentTrack().toJson().toVariantMap(), "soundcloud:sc1");
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading() && state_.isPlaying(), 5000);
        coord_->playTrackData(track("quiet146"));
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading() && state_.isPlaying(), 5000);
        coord_->stop();
        QTest::qWait(300);
        const QList<QJsonObject> after = requests().mid(off);
        for (const auto& r : after) QVERIFY2(!r["m"].toString().startsWith("report/"), qPrintable(r["m"].toString()));
        fakeSet({{"cpn", false}});
    }

    QList<QJsonObject> watchtimes(const QString& video) const {
        QList<QJsonObject> out;
        for (const auto& r : requests())
            if (r["m"].toString() == "report/watchtime" && r["p"].toObject()["videoId"].toString() == video) out << r["p"].toObject();
        return out;
    }
    void reportingPlay(const QJsonArray& rows, const QString& video) {
        freshPlayer();
        fakeSet({{"cpn", true}, {"reportAs", QJsonObject{{rows.first().toObject()["id"].toString(), video}}}});
        coord_->playQueue(rows, 0);
        QTRY_COMPARE_WITH_TIMEOUT(asks("report/delayplay", "videoId", video), 1, 5000);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() >= 1.0, 5000);
    }

    void stopSendsTheTimeHeard() {
        reportingPlay(QJsonArray{track("quiet150")}, "videoStop01");
        QTest::qWait(300);
        QVERIFY(watchtimes("videoStop01").isEmpty());
        coord_->stop();
        QTRY_COMPARE_WITH_TIMEOUT(watchtimes("videoStop01").size(), 1, 3000);
        const QJsonObject w = watchtimes("videoStop01").first();
        QCOMPARE(w["st"].toDouble(), 0.0);
        QVERIFY2(w["et"].toDouble() >= 1.0 && w["et"].toDouble() < 5.0, qPrintable(QString::number(w["et"].toDouble())));
        QCOMPARE(w["cpn"].toString(), QString("cpn-videoStop01"));
        fakeSet({{"cpn", false}});
    }

    void aForwardSeekIsNotWatched() {
        reportingPlay(QJsonArray{track("quiet151")}, "videoSeek01");
        coord_->seek(20);
        QTRY_COMPARE_WITH_TIMEOUT(watchtimes("videoSeek01").size(), 1, 3000);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() >= 21.0, 5000);
        coord_->stop();
        QTRY_COMPARE_WITH_TIMEOUT(watchtimes("videoSeek01").size(), 2, 3000);
        double watched = 0;
        for (const auto& w : watchtimes("videoSeek01")) watched += w["et"].toDouble() - w["st"].toDouble();
        QVERIFY2(watched < 5.0, qPrintable(QString::number(watched)));
        QVERIFY(watchtimes("videoSeek01").last()["st"].toDouble() >= 20.0);
        fakeSet({{"cpn", false}});
    }

    void theQueueEndSendsTheTimeHeard() {
        reportingPlay(QJsonArray{track("lp23")}, "videoEnd001");
        QTRY_VERIFY_WITH_TIMEOUT(!state_.isPlaying(), 10000);
        QTRY_COMPARE_WITH_TIMEOUT(watchtimes("videoEnd001").size(), 1, 3000);
        const double end = watchtimes("videoEnd001").first()["et"].toDouble();
        QVERIFY2(end >= 5.9, qPrintable(QString::number(end)));
        fakeSet({{"cpn", false}});
    }

    void aCopyBackToAHeardVideoKeepsTheSession() {
        reportingPlay(QJsonArray{track("quiet152")}, "videoAgain1");
        fakeSet({{"reportAsPick", QJsonObject{{"youtube:quiet153", "videoAgain2"}, {"youtube:quiet152", "videoAgain1"}}}});
        coord_->playFrom(state_.currentTrack().toJson().toVariantMap(), "youtube:quiet153");
        QTRY_COMPARE_WITH_TIMEOUT(asks("report/delayplay", "videoId", "videoAgain2"), 1, 5000);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading() && engine_->position() >= 1.0, 5000);
        coord_->playFrom(state_.currentTrack().toJson().toVariantMap(), "youtube:quiet152");
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("quiet152").size(), 3, 5000);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.loading() && state_.isPlaying(), 5000);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() >= 2.0, 5000);
        QCOMPARE(asks("report/playback", "videoId", "videoAgain1"), 1);
        const qsizetype pings = watchtimes("videoAgain2").size();
        coord_->stop();
        QTRY_VERIFY_WITH_TIMEOUT(watchtimes("videoAgain2").size() > pings, 3000);
        QCOMPARE(watchtimes("videoAgain2").last()["cpn"].toString(), QString("cpn-videoAgain2"));
        fakeSet({{"cpn", false}, {"reportAsPick", QJsonObject{}}});
    }

    void sendPlaybackOffReportsNothing() {
        freshPlayer();
        settings_->setSendPlayback(false);
        QTRY_VERIFY_WITH_TIMEOUT(!settings_->sendPlayback(), 3000);
        const auto on = qScopeGuard([this] { settings_->setSendPlayback(true); });
        fakeSet({{"reportAs", QJsonObject{{"quiet197", "zyxwvutsrqp"}}}});
        coord_->playTrackData(track("quiet197"));
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 5000);
        QTest::qWait(500);
        QCOMPARE(asks("report/playback", "videoId", "zyxwvutsrqp"), 0);
        QCOMPARE(asks("report/playback", "videoId", "quiet197"), 0);
        coord_->stop();
    }

    void quitSendsTheTimeHeard() {
        reportingPlay(QJsonArray{track("quiet154")}, "videoQuit01");
        QVERIFY(watchtimes("videoQuit01").isEmpty());
        const double at = engine_->position();
        coord_->quitting();
        QTRY_COMPARE_WITH_TIMEOUT(watchtimes("videoQuit01").size(), 1, 3000);
        const double et = watchtimes("videoQuit01").first()["et"].toDouble();
        QVERIFY2(et >= at - 0.02, qPrintable(QStringLiteral("et %1, deck at %2").arg(et).arg(at)));
        fakeSet({{"cpn", false}});
        coord_->stop();
    }

    void anotherSourcesCopyKeepsTheSongsPicture() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        const QJsonArray map = mapOf({{0, 0, 0.5}});
        fakeSet({{"videoUrl", clip}, {"copyAs", QJsonObject{{"quiet301", "fakesrc:sc301"}}},
                 {"pictures", QJsonObject{{"quiet301", QJsonArray{picture("youtube:quiet301", map)}}}}});
        freshPlayer();
        coord_->setOffline(false);
        videoOn();
        coord_->playQueue(QJsonArray{track("quiet301")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(showsMap(map), 5000);
        QCOMPARE(pictureAsks("quiet301").size(), 1);
        const QJsonObject ask = pictureAsks("quiet301").first();
        QCOMPARE(ask["sound"].toString(), QString("fakesrc:sc301"));
        QCOMPARE(ask["maxHeight"].toInt(), 720);
        QVERIFY(ask["codecs"].isArray());
        QCOMPARE(ask["offline"].toBool(), false);
        QVERIFY(!ask.contains("incoming"));
        coord_->setOffline(true);
        QTRY_VERIFY_WITH_TIMEOUT(!engine_->hasVideoDeck(), 5000);
        QCOMPARE(pictureAsks("quiet301").size(), 2);
        QCOMPARE(pictureAsks("quiet301").last()["offline"].toBool(), true);
        coord_->setOffline(false);
        QTRY_VERIFY_WITH_TIMEOUT(showsMap(map), 5000);
        QCOMPARE(pictureAsks("quiet301").size(), 3);
        videoOff();
    }

    void aStoredVideoFromIsIgnored() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        const QJsonArray map = mapOf({{0, 0, 0.5}});
        for (const auto& [stored, id] : {std::pair{"same", QStringLiteral("quiet391")}, std::pair{"any", QStringLiteral("quiet392")}}) {
            QJsonObject fresh;
            auto* c = sidecar_->call("settings/set", {{"patch", QJsonObject{{"videoFrom", stored}}}});
            connect(c, &RpcCall::finished, this, [&fresh](const QJsonValue& r) { fresh = r.toObject(); });
            QTRY_VERIFY_WITH_TIMEOUT(!fresh.isEmpty(), 3000);
            settings_->apply(fresh);
            fakeSet({{"videoUrl", clip}, {"copyAs", QJsonObject{{id, "fakesrc:sc" + id}}},
                     {"pictures", QJsonObject{{id, QJsonArray{picture("youtube:" + id, map)}}}}});
            freshPlayer();
            coord_->setOffline(false);
            videoOn();
            coord_->playQueue(QJsonArray{track(id)}, 0);
            QTRY_VERIFY_WITH_TIMEOUT(showsMap(map), 5000);
            QCOMPARE(pictureAsks(id).first()["sound"].toString(), "fakesrc:sc" + id);
            videoOff();
        }
        fakeSet({{"copyAs", QJsonObject{}}});
    }

    void aVideoVersionPlaysFromItsStartWithItsOwnPicture() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        const QJsonArray own = mapOf({{0, 0, 0}});
        fakeSet({{"videoUrl", clip}, {"pictures", QJsonObject{{"quiet380", QJsonArray{picture("link:youtube:quiet381", own, "link")}}}}});
        freshPlayer();
        coord_->setOffline(false);
        coord_->playQueue(QJsonArray{track("quiet380"), track("quiet382")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        videoOn();
        coord_->seek(3.0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() >= 3.0, 5000);
        coord_->playFrom(track("quiet380").toVariantMap(), "link:youtube:quiet381");
        QVERIFY(!engine_->switchingCopy());
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("quiet380").size(), 2, 5000);
        QCOMPARE(streamRequests("quiet380").last()["pick"].toString(), QString("link:youtube:quiet381"));
        QVERIFY(!streamRequests("quiet380").last().contains("from"));
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QVERIFY2(engine_->position() < 2.0, qPrintable(QString::number(engine_->position())));
        QCOMPARE(queue_.count(), 2);
        QCOMPARE(queue_.currentIndex(), 0);
        QTRY_VERIFY_WITH_TIMEOUT(!pictureAsks("quiet380").isEmpty()
                                 && pictureAsks("quiet380").last()["sound"].toString() == "link:youtube:quiet381", 5000);
        QTRY_VERIFY_WITH_TIMEOUT(showsMap(own), 5000);
        coord_->seek(3.0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() >= 3.0, 5000);
        coord_->playFrom(track("quiet380").toVariantMap(), "youtube:quiet380");
        QVERIFY(!engine_->switchingCopy());
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("quiet380").size(), 3, 5000);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QVERIFY2(engine_->position() < 2.0, qPrintable(QString::number(engine_->position())));
        videoOff();
    }

    void videoExtrasPlayTheSkitInTheVideosOwnSound() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        const auto play = extrasPlay();
        const QJsonObject pic = skitPicture("quiet384");
        fakeSet({{"videoUrl", clip}, {"pictures", QJsonObject{{"quiet383", QJsonArray{pic}}}}});
        freshPlayer();
        coord_->setOffline(false);
        videoOn();
        coord_->playQueue(QJsonArray{track("quiet383")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(showsMap(pic["map"].toArray()), 5000);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() > 5.0 && std::abs(state_.position() - 4.0) < 1e-6, 8000);
        QVERIFY(showsOneSegmentAt(0));
        QVERIFY(engine_->position() < 9.0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.position() > 4.5 && engine_->position() < 8.0, 12000);
        QVERIFY(showsMap(pic["map"].toArray()));
        QVERIFY(state_.isPlaying());
        QCOMPARE(streamRequests("quiet383").size(), 1);
        videoOff();
    }

    void videoExtrasPlayAnIntroFromItsStart() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        const auto play = extrasPlay();
        LogCapture log;
        QJsonObject pic = picture("link:youtube:quiet390", mapOf({{0, 20, 4}}), "link");
        pic["extras"] = "$quiet";
        fakeSet({{"videoUrl", clip}, {"pictures", QJsonObject{{"webquiet389", QJsonArray{pic}}}}});
        freshPlayer();
        coord_->setOffline(false);
        videoOn();
        int heard = 0, back = 0;
        const auto c = connect(engine_.get(), &AudioEngine::copyAudible, this, [&](const QString&, const QString& copy) {
            if (copy.startsWith(QLatin1String("extras:"))) ++heard;
            else if (heard) ++back;
        });
        coord_->playQueue(QJsonArray{track("webquiet389")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(back == 1 && !engine_->switchingCopy(), 15000);
        QTRY_VERIFY_WITH_TIMEOUT(state_.position() > 0.5, 5000);
        fakeSet({{"videoUrl", clip}, {"pictures", QJsonObject{{"webquiet389", QJsonArray{pic}}}}, {"httpDelayMs", 800}});
        coord_->seek(0.0);
        QTRY_COMPARE_WITH_TIMEOUT(heard, 2, 10000);
        disconnect(c);
        const QString text = QString::fromUtf8(log.text());
        QList<double> from;
        qsizetype at = 0;
        static const QRegularExpression started(R"(\[copy\] (?:new copy from|\S+ cuts to its loaded copy at) ([\d.]+) s)");
        for (qsizetype plays; (plays = text.indexOf(QLatin1String("extras: the video's own sound plays"), at)) >= 0;
             at = plays + 1) {
            double last = -1;
            for (auto m = started.globalMatch(text.mid(at, plays - at)); m.hasNext();) last = m.next().captured(1).toDouble();
            from << last;
        }
        QVERIFY2(from.size() == 2 && from[0] >= 0 && from[0] < 0.5 && from[1] >= 0 && from[1] < 0.5,
                 qPrintable(text.right(3000)));
        videoOff();
    }

    void aSeekInsideVideoExtrasLoadsTheSongThere() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        const auto play = extrasPlay();
        const QJsonObject pic = skitPicture("quiet386");
        fakeSet({{"videoUrl", clip}, {"pictures", QJsonObject{{"quiet385", QJsonArray{pic}}}}});
        freshPlayer();
        coord_->setOffline(false);
        videoOn();
        coord_->playQueue(QJsonArray{track("quiet385")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() > 4.5 && std::abs(state_.position() - 4.0) < 1e-6, 10000);
        coord_->seek(12.0);
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("quiet385").size(), 2, 5000);
        QCOMPARE(streamRequests("quiet385").last()["pick"].toString(), QString("youtube:quiet385"));
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() >= 12.0 && std::abs(state_.position() - engine_->position()) < 1.0, 5000);
        videoOff();
    }

    void videoExtrasSkipKeepsTheSongsSound() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        const QJsonObject pic = skitPicture("quiet388");
        fakeSet({{"videoUrl", clip}, {"pictures", QJsonObject{{"quiet387", QJsonArray{pic}}}}});
        freshPlayer();
        coord_->setOffline(false);
        videoOn();
        coord_->playQueue(QJsonArray{track("quiet387")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(showsMap(pic["map"].toArray()), 5000);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() > 5.5, 10000);
        QVERIFY(std::abs(state_.position() - engine_->position()) < 1.0);
        QVERIFY(!engine_->switchingCopy());
        QVERIFY(showsMap(pic["map"].toArray()));
        videoOff();
    }

    void aPicturesDelayMovesItsMapAndIsKept() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        QJsonObject shown = picture("youtube:lead310", mapOf({{0, 0, 1.3}}));
        shown["delay"] = 20;
        fakeSet({{"videoUrl", clip}, {"pictures", QJsonObject{{"quiet310", QJsonArray{shown}}}}});
        freshPlayer();
        videoOn();
        coord_->playQueue(QJsonArray{track("quiet310")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(showsOneSegmentAt(1.3), 5000);
        QCOMPARE(coord_->shownPicture()["key"].toString(), QString("youtube:lead310"));
        QCOMPARE(coord_->shownPicture()["delayMs"].toInt(), 20);
        const qsizetype before = sent("song/pictureDelay").size();
        coord_->setPictureDelay(70);
        QVERIFY(showsOneSegmentAt(1.35));
        QTRY_COMPARE_WITH_TIMEOUT(sent("song/pictureDelay").size(), before + 1, 3000);
        QCOMPARE(sent("song/pictureDelay").last()["key"].toString(), QString("youtube:lead310"));
        QCOMPARE(sent("song/pictureDelay").last()["ms"].toInt(), 70);
        QCOMPARE(coord_->shownPicture()["delayMs"].toInt(), 70);
        coord_->fileDelayChanged("quiet310", 500, 0);
        QVERIFY(showsOneSegmentAt(1.35));
        videoOff();
    }

    void anUnmappedLinkIsMappedOnceAndAttached() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        const QString link = "link:youtube:mv302";
        QJsonObject measuring = picture(link, {}, "link");
        measuring.remove("map");
        measuring["measure"] = QJsonObject{{"what", "map"}, {"audio", "$noisev"}, {"against", link}};
        const QJsonArray map = mapOf({{0, 30, 3}});
        fakeSet({{"videoUrl", clip}, {"pictures", QJsonObject{{"noise302", QJsonArray{measuring, picture(link, map, "link")}}}}});
        freshPlayer();
        videoOn();
        coord_->playQueue(QJsonArray{track("noise302")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(sent("song/videoMap").size(), 1, 15000);
        const QJsonObject built = sent("song/videoMap").first();
        QCOMPARE(built["link"].toString(), link);
        QCOMPARE(built["sound"].toString(), QString("youtube:noise302"));
        const QJsonArray segs = built["map"].toArray();
        QVERIFY2(segs.size() == 1, qPrintable(QJsonDocument(segs).toJson(QJsonDocument::Compact)));
        QVERIFY2(std::abs(segs[0].toObject()["videoAt"].toDouble() - 3.0) < 0.05,
                 qPrintable(QJsonDocument(segs).toJson(QJsonDocument::Compact)));
        QVERIFY(!built.contains("unmatchedFrom"));
        QTRY_VERIFY_WITH_TIMEOUT(showsMap(map), 5000);
        QTest::qWait(800);
        QCOMPARE(pictureAsks("noise302").size(), 2);
        QCOMPARE(sent("song/videoMap").size(), 1);
        videoOff();
    }

    void aVideoTooLongIsSentAsAVerdict() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        const QString link = "link:youtube:mv311";
        QJsonObject measuring = picture(link, {}, "link");
        measuring.remove("map");
        measuring["measure"] = QJsonObject{{"what", "map"}, {"audio", "$noisev"}, {"against", link}, {"maxVideo", 20}};
        fakeSet({{"videoUrl", clip}, {"pictures", QJsonObject{{"noise311", QJsonArray{measuring}}}}});
        const qsizetype before = sent("song/videoMap").size();
        freshPlayer();
        videoOn();
        coord_->playQueue(QJsonArray{track("noise311")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(sent("song/videoMap").size(), before + 1, 15000);
        const QJsonObject verdict = sent("song/videoMap").last();
        QCOMPARE(verdict["link"].toString(), link);
        QCOMPARE(verdict["sound"].toString(), QString("youtube:noise311"));
        QVERIFY(verdict["tooLong"].toBool());
        QVERIFY(verdict["map"].toArray().isEmpty());
        videoOff();

        measuring["measure"] = QJsonObject{{"what", "map"}, {"audio", "$noisev"}, {"against", link}, {"maxVideo", 0}};
        fakeSet({{"videoUrl", clip}, {"pictures", QJsonObject{{"noise312", QJsonArray{measuring}}}}});
        freshPlayer();
        videoOn();
        coord_->playQueue(QJsonArray{track("noise312")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(sent("song/videoMap").size(), before + 2, 15000);
        const QJsonObject built = sent("song/videoMap").last();
        QVERIFY(!built.contains("tooLong"));
        QCOMPARE(built["map"].toArray().size(), 1);
        videoOff();
    }

    void anOlderMapPlaysWhileItIsBuiltAgain() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        const QString link = "link:youtube:mv308";
        const QJsonArray old = mapOf({{0, 30, 3}});
        QJsonObject rebuilding = picture(link, old, "link");
        rebuilding["measure"] = QJsonObject{{"what", "map"}, {"audio", "$noisev"}, {"against", link}};
        fakeSet({{"videoUrl", clip}, {"pictures", QJsonObject{{"noise308", QJsonArray{rebuilding}}}}});
        const qsizetype before = sent("song/videoMap").size();
        freshPlayer();
        videoOn();
        coord_->playQueue(QJsonArray{track("noise308")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(showsMap(old), 5000);
        QTRY_COMPARE_WITH_TIMEOUT(sent("song/videoMap").size(), before + 1, 15000);
        QCOMPARE(sent("song/videoMap").last()["link"].toString(), link);
        QVERIFY(showsMap(old));
        QTest::qWait(800);
        QCOMPARE(sent("song/videoMap").size(), before + 1);
        videoOff();
    }

    void aRepeatOneLoopsOnTheMapThatChangedMidSong() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        freshPlayer();
        countFast();
        state_.setRepeat(PlayerState::RepeatOne);
        const auto off = qScopeGuard([this] { state_.setRepeat(PlayerState::RepeatOff); });
        const QJsonArray a = mapOf({{0, 0, 1}}), b = mapOf({{0.5, 0, 0}});
        fakeSet({{"videoUrl", clip}, {"pictures", QJsonObject{{"lp321", QJsonArray{picture("youtube:lp321", a)}}}}});
        videoOn();
        coord_->playQueue(QJsonArray{track("lp321")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(showsMap(a), 5000);
        fakeSet({{"pictures", QJsonObject{{"lp321", QJsonArray{picture("youtube:lp321", b)}}}}});
        pictureChanged("song:lp321");
        QTRY_VERIFY_WITH_TIMEOUT(showsMap(b), 5000);
        QVERIFY(engine_->position() < 4.0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() > 4.5, 8000);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() < 1.0, 8000);
        QStringList bad;
        bool sawPicture = false;
        QElapsedTimer t;
        t.start();
        while (t.elapsed() < 3000 && !(sawPicture && engine_->position() > 1.0)) {
            const VideoView v = engine_->videoView();
            if (v.uncovered) bad << QStringLiteral("artwork at %1").arg(engine_->position(), 0, 'f', 2);
            sawPicture = sawPicture || v.main != nullptr;
            QTest::qWait(10);
        }
        QVERIFY2(sawPicture && bad.isEmpty(), qPrintable(bad.join(", ")));
        QVERIFY2(showsMap(b), qPrintable(QJsonDocument(engine_->videoMap().toJson()).toJson(QJsonDocument::Compact)));
        videoOff();
    }

    void aQueueJumpStartsOnAHeadAtTheVideosStart() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        freshPlayer();
        const QJsonArray b = mapOf({{0.5, 0, 0}});
        fakeSet({{"videoUrl", clip}, {"pictures", QJsonObject{{"lp322", QJsonArray{picture("youtube:lp322", mapOf({{0, 0, 1}}))}},
                                                              {"lp323", QJsonArray{picture("youtube:lp323", b)}}}}});
        videoOn();
        coord_->playQueue(QJsonArray{track("lp322"), track("ten324"), track("lp323")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->hasVideoDeck(), 5000);
        coord_->jumpQueue(2);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("lp323"), 5000);
        QStringList bad;
        bool sawPicture = false;
        QElapsedTimer t;
        t.start();
        while (t.elapsed() < 5000 && !(sawPicture && engine_->position() > 1.0)) {
            const VideoView v = engine_->videoView();
            if (v.uncovered) bad << QStringLiteral("artwork at %1").arg(engine_->position(), 0, 'f', 2);
            sawPicture = sawPicture || (v.main != nullptr && showsMap(b));
            QTest::qWait(10);
        }
        QVERIFY2(sawPicture && bad.isEmpty(), qPrintable(bad.join(", ")));
        videoOff();
    }

    void anUnmatchedTailIsSentWithTheMap() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        const QString link = "link:youtube:mv306";
        QJsonObject measuring = picture(link, {}, "link");
        measuring.remove("map");
        measuring["measure"] = QJsonObject{{"what", "map"}, {"audio", "$noisev"}, {"against", link}};
        const QJsonArray map = mapOf({{0, 30, 3}});
        fakeSet({{"videoUrl", clip}, {"pictures", QJsonObject{{"tail306", QJsonArray{measuring, picture(link, map, "link")}}}}});
        const qsizetype before = sent("song/videoMap").size();
        freshPlayer();
        videoOn();
        coord_->playQueue(QJsonArray{track("tail306")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(sent("song/videoMap").size(), before + 1, 15000);
        const QJsonObject built = sent("song/videoMap").last();
        const QJsonArray segs = built["map"].toArray();
        QVERIFY2(segs.size() == 1 && std::abs(segs[0].toObject()["to"].toDouble() - 30) < 0.1,
                 qPrintable(QJsonDocument(segs).toJson(QJsonDocument::Compact)));
        QVERIFY2(built.contains("unmatchedFrom"), qPrintable(QStringLiteral("15 s of the song's sound past the map, and no note: %1")
                 .arg(QString::fromUtf8(QJsonDocument(built).toJson(QJsonDocument::Compact)))));
        QVERIFY2(std::abs(built["unmatchedFrom"].toDouble() - 30) < 0.1,
                 qPrintable(QString::number(built["unmatchedFrom"].toDouble())));
        videoOff();
    }

    void aPictureWithAnUnknownLeadIsMeasuredOnce() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        QJsonObject measuring = picture("youtube:other303", {});
        measuring.remove("map");
        measuring["measure"] = QJsonObject{{"what", "lead"}, {"audio", "$noisev"}, {"against", "youtube:other303"}};
        const QJsonArray map = mapOf({{0, 0, 3}});
        fakeSet({{"videoUrl", clip}, {"pictures", QJsonObject{{"noise303", QJsonArray{measuring, picture("youtube:other303", map)}}}}});
        freshPlayer();
        videoOn();
        const qsizetype before = sent("song/measured").size();
        coord_->playQueue(QJsonArray{track("noise303")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(sent("song/measured").size(), before + 1, 15000);
        const QJsonObject m = sent("song/measured").last();
        QCOMPARE(m["a"].toString(), QString("youtube:noise303"));
        QCOMPARE(m["b"].toString(), QString("youtube:other303"));
        QCOMPARE(m["how"].toString(), QString("window"));
        QVERIFY2(std::abs(m["offset"].toDouble() - 3.0) < 0.05, qPrintable(QString::number(m["offset"].toDouble())));
        QTRY_VERIFY_WITH_TIMEOUT(showsMap(map), 5000);
        QTest::qWait(500);
        QCOMPARE(pictureAsks("noise303").size(), 2);
        QCOMPARE(sent("song/measured").size(), before + 1);
        videoOff();
    }

    void aLeadAgainstAMappedVideoSearchesAroundTheMap() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        const QString link = "link:youtube:mv309";
        QJsonObject measuring = picture(link, {}, "link");
        measuring.remove("map");
        measuring["measure"] = QJsonObject{{"what", "lead"}, {"audio", "$noisef"}, {"against", link},
                                           {"map", mapOf({{0, 30, 60}})}};
        fakeSet({{"videoUrl", clip}, {"pictures", QJsonObject{{"noise309", QJsonArray{measuring}}}}});
        const qsizetype before = sent("song/measured").size();
        freshPlayer();
        videoOn();
        coord_->playQueue(QJsonArray{track("noise309")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(sent("song/measured").size(), before + 1, 15000);
        const QJsonObject m = sent("song/measured").last();
        QCOMPARE(m["b"].toString(), link);
        QVERIFY(m.contains("at"));
        QVERIFY2(std::abs(m["offset"].toDouble() - 60.0) < 0.05, qPrintable(QString::number(m["offset"].toDouble())));
        videoOff();
    }

    void aLeadThatIsNotMeasuredIsNotStored() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        QJsonObject measuring = picture("youtube:other307", {});
        measuring.remove("map");
        measuring["measure"] = QJsonObject{{"what", "lead"}, {"audio", "$quiet"}, {"against", "youtube:other307"}};
        fakeSet({{"videoUrl", clip}, {"pictures", QJsonObject{{"noise307", QJsonArray{measuring, picture("youtube:other307", mapOf({{0, 0, 3}}))}}}}});
        const qsizetype before = sent("song/measured").size();
        freshPlayer();
        videoOn();
        coord_->playQueue(QJsonArray{track("noise307")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(pictureAsks("noise307").size(), 1, 5000);
        QTest::qWait(4000);
        QCOMPARE(sent("song/measured").size(), before);
        QVERIFY(!engine_->hasVideoDeck());
        videoOff();
    }

    void autoSyncOfAnUncertainMatchGivesNoDelay() {
        for (const char* f : {"vp8enc", "opusenc", "webmmux", "wavparse"}) {
            GstElementFactory* e = gst_element_factory_find(f);
            if (!e) QSKIP("an encoder or muxer is missing");
            gst_object_unref(e);
        }
        const QVector<qint16> noise = bursts(7, 30);
        QVector<qint16> once = bursts(11, 3) + noise;
        QVector<qint16> twice = once;
        twice.resize(40 * 8000, 0);
        std::copy(noise.begin() + 9 * 8000, noise.begin() + 24 * 8000, std::back_inserter(twice));
        const auto webm = [&](const QString& name, const QVector<qint16>& sound) {
            const QString wav = dir_.filePath(name + ".wav"), out = dir_.filePath(name + ".webm");
            if (!writeWav(wav, sound)) return QString();
            GError* err = nullptr;
            GstElement* p = gst_parse_launch(QStringLiteral(
                "webmmux name=m ! filesink location=\"%1\" "
                "filesrc location=\"%2\" ! wavparse ! audioconvert ! audioresample ! opusenc ! m. "
                "videotestsrc num-buffers=620 ! video/x-raw,width=64,height=36,framerate=10/1 ! vp8enc deadline=1 ! m.")
                .arg(out, wav).toUtf8().constData(), &err);
            if (!p || err) return QString();
            gst_element_set_state(p, GST_STATE_PLAYING);
            GstBus* bus = gst_element_get_bus(p);
            GstMessage* msg = gst_bus_timed_pop_filtered(bus, 60 * GST_SECOND, GstMessageType(GST_MESSAGE_EOS | GST_MESSAGE_ERROR));
            const bool ok = msg && GST_MESSAGE_TYPE(msg) == GST_MESSAGE_EOS;
            if (msg) gst_message_unref(msg);
            gst_object_unref(bus);
            gst_element_set_state(p, GST_STATE_NULL);
            gst_object_unref(p);
            return ok ? out : QString();
        };
        const QString onceFile = webm(QStringLiteral("v319"), once), twiceFile = webm(QStringLiteral("v320"), twice);
        if (onceFile.isEmpty() || twiceFile.isEmpty()) QSKIP("could not write the test videos");
        freshPlayer();
        coord_->setTrackVideo([&](const QString& id) {
            PlaybackCoordinator::TrackVideo v;
            if (id == QLatin1String("noise319")) { v.path = onceFile; v.linked = true; }
            if (id == QLatin1String("noise320")) { v.path = twiceFile; v.linked = true; }
            return v;
        });
        QSignalSpy done(coord_.get(), &PlaybackCoordinator::videoSyncDone);
        coord_->autoSyncVideo("noise319");
        QTRY_COMPARE_WITH_TIMEOUT(done.size(), 1, 20000);
        QVERIFY2(done.last().at(1).toBool(), qPrintable(done.last().at(3).toString()));
        QVERIFY2(std::abs(done.last().at(2).toInt() - 3000) <= 10, qPrintable(done.last().at(2).toString()));
        coord_->autoSyncVideo("noise320");
        QTRY_COMPARE_WITH_TIMEOUT(done.size(), 2, 20000);
        QVERIFY(!done.last().at(1).toBool());
        QCOMPARE(done.last().at(2).toInt(), 0);
        QCOMPARE(done.last().at(3).toString(), QString("no certain match"));
        coord_->stop();
    }

    void aCopySwitchKeepsThePictureAndStoresTheLead() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        fakeSet({{"videoUrl", clip}, {"offsets", QJsonObject{{"downloaded:quiet304", 1.3}}}, {"measuredNotice", true},
                 {"pictures", QJsonObject{{"quiet304", QJsonArray{picture("youtube:quiet304", mapOf({{0, 0, 0}})),
                                                                  picture("youtube:quiet304", mapOf({{0, 0, -1.3}}))}}}}});
        freshPlayer();
        videoOn();
        coord_->playQueue(QJsonArray{track("quiet304")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->hasVideoDeck() && state_.isPlaying() && engine_->position() > 0.5, 8000);
        const QString deck = engine_->videoDeckName();
        const qsizetype before = sent("song/measured").size();
        fakeSet({{"pictureDelayMs", 1500}});
        coord_->playFrom(track("quiet304").toVariantMap(), "downloaded:quiet304");
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingFrom(), QString("Downloaded"), 10000);
        QTRY_COMPARE_WITH_TIMEOUT(sent("song/measured").size(), before + 1, 3000);
        const QJsonObject m = sent("song/measured").last();
        QCOMPARE(m["a"].toString(), QString("youtube:quiet304"));
        QCOMPARE(m["b"].toString(), QString("downloaded:quiet304"));
        QCOMPARE(m["how"].toString(), QString("switch"));
        QVERIFY2(std::abs(m["offset"].toDouble() - 1.3) < 0.1, qPrintable(QString::number(m["offset"].toDouble())));
        QVERIFY2(showsOneSegmentAt(-1.3), qPrintable(QJsonDocument(engine_->videoMap().toJson()).toJson(QJsonDocument::Compact)));
        QTRY_COMPARE_WITH_TIMEOUT(pictureAsks("quiet304").size(), 3, 3000);
        QCOMPARE(pictureAsks("quiet304").at(1)["sound"].toString(), QString("downloaded:quiet304"));
        QCOMPARE(pictureAsks("quiet304").last()["sound"].toString(), QString("downloaded:quiet304"));
        QTest::qWait(2000);
        QCOMPARE(pictureAsks("quiet304").size(), 3);
        QVERIFY(showsOneSegmentAt(-1.3));
        QCOMPARE(engine_->videoDeckName(), deck);
        videoOff();
    }

    void aCopySwitchMidAskAsksAgainInTheNewCopysTime() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        const QString key = "youtube:quiet314";
        fakeSet({{"videoUrl", clip}, {"offsets", QJsonObject{{"downloaded:quiet314", 1.3}}},
                 {"pictures", QJsonObject{{"quiet314", QJsonArray{picture(key, mapOf({{0, 0, 0}})), picture(key, mapOf({{0, 0, 0.7}})),
                                                                  picture(key, mapOf({{0, 0, -0.6}}))}}}}});
        freshPlayer();
        videoOn();
        coord_->playQueue(QJsonArray{track("quiet314")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(showsOneSegmentAt(0) && state_.isPlaying() && engine_->position() > 0.5, 8000);
        const QString deck = engine_->videoDeckName();
        fakeSet({{"pictureDelayMs", 3000}});
        pictureChanged("song:quiet314");
        QTRY_COMPARE_WITH_TIMEOUT(pictureAsks("quiet314").size(), 2, 3000);
        QElapsedTimer t;
        t.start();
        coord_->playFrom(track("quiet314").toVariantMap(), "downloaded:quiet314");
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingFrom(), QString("Downloaded"), 3000);
        QVERIFY2(t.elapsed() < 2500, qPrintable(QString::number(t.elapsed())));
        QTRY_COMPARE_WITH_TIMEOUT(pictureAsks("quiet314").size(), 3, 5000);
        QCOMPARE(pictureAsks("quiet314").last()["sound"].toString(), QString("downloaded:quiet314"));
        QTRY_VERIFY_WITH_TIMEOUT(showsOneSegmentAt(-0.6), 5000);
        QCOMPARE(engine_->videoDeckName(), deck);
        videoOff();
    }

    void aSwitchAsksForTheNewCopysPicture() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        fakeSet({{"videoUrl", clip}, {"offsets", QJsonObject{{"downloaded:quiet315", 1.3}}},
                 {"pictures", QJsonObject{{"quiet315", QJsonArray{picture("youtube:quiet315", mapOf({{0, 0, 0}})),
                                                                  picture("downloaded:quiet315", mapOf({{0, 0, 0.25}}), "file")}}}}});
        freshPlayer();
        videoOn();
        coord_->playQueue(QJsonArray{track("quiet315")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(showsOneSegmentAt(0) && state_.isPlaying() && engine_->position() > 0.5, 8000);
        coord_->playFrom(track("quiet315").toVariantMap(), "downloaded:quiet315");
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingFrom(), QString("Downloaded"), 10000);
        QTRY_COMPARE_WITH_TIMEOUT(pictureAsks("quiet315").size(), 2, 3000);
        QCOMPARE(pictureAsks("quiet315").last()["sound"].toString(), QString("downloaded:quiet315"));
        QTRY_VERIFY_WITH_TIMEOUT(showsOneSegmentAt(0.25), 5000);
        videoOff();
    }

    void thisTimesPickReattachesAndEndsWithThePlay() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        const QJsonArray own = mapOf({{0, 0, 0}}), picked = mapOf({{0, 0, 2}});
        fakeSet({{"videoUrl", clip}, {"pickMap", picked},
                 {"pictures", QJsonObject{{"quiet305", QJsonArray{picture("youtube:quiet305", own)}},
                                          {"quiet306", QJsonArray{picture("youtube:quiet306", own)}}}}});
        freshPlayer();
        videoOn();
        coord_->playQueue(QJsonArray{track("quiet305"), track("quiet306")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(showsMap(own), 8000);
        coord_->pictureFrom(track("quiet305").toVariantMap(), "link:youtube:mv305", false);
        QTRY_VERIFY_WITH_TIMEOUT(showsMap(picked), 5000);
        QCOMPARE(pictureAsks("quiet305").last()["pick"].toString(), QString("link:youtube:mv305"));
        coord_->pictureFrom(track("quiet305").toVariantMap(), "youtube:quiet305", true);
        QTRY_COMPARE_WITH_TIMEOUT(sent("song/pictureKeep").size(), 1, 3000);
        QCOMPARE(sent("song/pictureKeep").first()["key"].toString(), QString("youtube:quiet305"));
        coord_->playTrackData(track("quiet306"));
        QTRY_COMPARE_WITH_TIMEOUT(pictureAsks("quiet306").size(), 1, 5000);
        QVERIFY(!pictureAsks("quiet306").first().contains("pick"));
        const qsizetype asked = pictureAsks("quiet305").size();
        coord_->playTrackData(track("quiet305"));
        QTRY_COMPARE_WITH_TIMEOUT(pictureAsks("quiet305").size(), asked + 1, 5000);
        QVERIFY(!pictureAsks("quiet305").last().contains("pick"));
        videoOff();
    }

    void theNextTracksPictureComesPreparedWithItsMap() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        const QJsonArray first = mapOf({{0, 0, 0}}), next = mapOf({{0, 3, 1}, {3, 6, 5}});
        fakeSet({{"videoUrl", clip},
                 {"pictures", QJsonObject{{"lp307", QJsonArray{picture("youtube:lp307", first)}},
                                          {"lp308", QJsonArray{picture("youtube:lp308", next)}},
                                          {"lp309", QJsonArray{picture("youtube:lp309", first)}},
                                          {"lp310", QJsonArray{picture("youtube:lp310", next)}}}}});
        const auto noOldFrame = [this](const QString& old, const QString& now) {
            for (int i = 0; i < 40; ++i) {
                const VideoView v = engine_->videoView();
                if (v.main && v.trackId == old && state_.currentTrack().id == now)
                    return false;
                QTest::qWait(10);
            }
            return true;
        };
        freshPlayer();
        videoOn();
        QSignalSpy joined(engine_.get(), &AudioEngine::joined);
        coord_->playQueue(albumRows({"lp307", "lp308"}), 0);
        QTRY_COMPARE_WITH_TIMEOUT(pictureAsks("lp308").size(), 1, 8000);
        QVERIFY(pictureAsks("lp308").first()["incoming"].toBool());
        QCOMPARE(pictureAsks("lp308").first()["sound"].toString(), QString("youtube:lp308"));
        QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 12000);
        QVERIFY(noOldFrame("lp307", "lp308"));
        QTRY_VERIFY_WITH_TIMEOUT(showsMap(next), 3000);
        QCOMPARE(pictureAsks("lp308").size(), 1);
        coord_->stop();
        crossfadeOnSkip(2);
        videoOn();
        coord_->playQueue(QJsonArray{track("lp309"), track("lp310")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(pictureAsks("lp310").size(), 1, 8000);
        QVERIFY(pictureAsks("lp310").first()["incoming"].toBool());
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("lp310"), 12000);
        QVERIFY(noOldFrame("lp309", "lp310"));
        QTRY_VERIFY_WITH_TIMEOUT(showsMap(next), 5000);
        QCOMPARE(pictureAsks("lp310").size(), 1);
        crossfadeOnSkip(0);
        videoOff();
    }

    void aStaleAnswerAttachesNothing() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        fakeSet({{"videoUrl", clip}, {"pictureDelayMs", 1200},
                 {"pictures", QJsonObject{{"quiet311", QJsonArray{picture("youtube:quiet311", mapOf({{0, 0, 0}}))}},
                                          {"quiet312", QJsonArray{QJsonObject{{"ok", false}}}}}}});
        freshPlayer();
        videoOn();
        coord_->playQueue(QJsonArray{track("quiet311"), track("quiet312")}, 0);
        QTRY_COMPARE_WITH_TIMEOUT(pictureAsks("quiet311").size(), 1, 5000);
        coord_->next();
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == "quiet312" && !state_.loading(), 5000);
        QTRY_COMPARE_WITH_TIMEOUT(pictureAsks("quiet312").size(), 1, 3000);
        QTest::qWait(2000);
        QVERIFY(!engine_->hasVideoDeck());
        fakeSet({{"pictures", QJsonObject{{"quiet312", QJsonArray{picture("youtube:quiet312", mapOf({{0, 0, 0.4}}))}}}},
                 {"pickMap", mapOf({{0, 0, 2}})}});
        coord_->videoSourceChanged("quiet312");
        QTRY_COMPARE_WITH_TIMEOUT(pictureAsks("quiet312").size(), 2, 3000);
        fakeSet({{"pictureDelayMs", 0}});
        coord_->pictureFrom(track("quiet312").toVariantMap(), "link:youtube:mv312", false);
        QTRY_VERIFY_WITH_TIMEOUT(showsOneSegmentAt(2), 3000);
        QTest::qWait(1500);
        QVERIFY(showsOneSegmentAt(2));
        videoOff();
    }

    void aChangedPictureIsAskedForAgain() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        const QJsonArray before = mapOf({{0, 0, 0}}), after = mapOf({{0, 0, 1.5}});
        fakeSet({{"videoUrl", clip},
                 {"pictures", QJsonObject{{"quiet313", QJsonArray{picture("youtube:quiet313", before),
                                                                  picture("youtube:quiet313", after), QJsonObject{{"ok", false}}}}}}});
        freshPlayer();
        videoOn();
        coord_->playQueue(QJsonArray{track("quiet313")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(showsMap(before), 8000);
        const QString deck = engine_->videoDeckName();
        const auto notice = [this] {
            bool done = false;
            auto* c = sidecar_->call("fake/notice", {{"method", "song/pictureChanged"},
                                                     {"params", QJsonObject{{"songId", "song:quiet313"}}}});
            connect(c, &RpcCall::finished, this, [&done] { done = true; });
            QTRY_VERIFY_WITH_TIMEOUT(done, 3000);
        };
        notice();
        QTRY_VERIFY_WITH_TIMEOUT(showsMap(after), 5000);
        QCOMPARE(engine_->videoDeckName(), deck);
        QCOMPARE(pictureAsks("quiet313").size(), 2);
        notice();
        QTRY_VERIFY_WITH_TIMEOUT(!engine_->hasVideoDeck(), 5000);
        QCOMPARE(pictureAsks("quiet313").size(), 3);
        auto* c = sidecar_->call("fake/notice", {{"method", "song/pictureChanged"}, {"params", QJsonObject{{"songId", "song:other"}}}});
        Q_UNUSED(c);
        QTest::qWait(500);
        QCOMPARE(pictureAsks("quiet313").size(), 3);
        videoOff();
    }

    void artworkVideosAsksThePictureAgain() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        const QJsonArray map = mapOf({{0, 0, 0}});
        fakeSet({{"videoUrl", clip},
                 {"pictures", QJsonObject{{"quiet320", QJsonArray{picture("link:youtube:mv320", map, "link"),
                                                                  picture("youtube:quiet320", map)}}}}});
        freshPlayer();
        videoOn();
        coord_->playQueue(QJsonArray{track("quiet320")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(showsOneSegmentAt(0), 8000);
        QCOMPARE(pictureAsks("quiet320").size(), 1);
        const auto restore = qScopeGuard([this] {
            settings_->setVideoArtwork(QStringLiteral("replace"));
            settings_->setVideoRanking(QStringLiteral("order"));
        });
        settings_->setVideoArtwork(QStringLiteral("keep"));
        QTRY_COMPARE_WITH_TIMEOUT(pictureAsks("quiet320").size(), 2, 3000);
        settings_->setVideoRanking(QStringLiteral("auto"));
        QTest::qWait(500);
        QCOMPARE(pictureAsks("quiet320").size(), 2);
        settings_->setVideoArtwork(QStringLiteral("replace"));
        QTRY_COMPARE_WITH_TIMEOUT(pictureAsks("quiet320").size(), 3, 3000);
        videoOff();
    }

    void autoSyncMapsALinkAtNormalPriority() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        const QString link = "link:youtube:noise317";
        fakeSet({{"videoUrl", clip}, {"pictures", QJsonObject{{"noise317", QJsonArray{picture(link, mapOf({{0, 0, 0}}), "link")}}}}});
        freshPlayer();
        videoOn();
        coord_->playQueue(QJsonArray{track("noise317")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(showsOneSegmentAt(0), 8000);
        QSignalSpy done(coord_.get(), &PlaybackCoordinator::videoSyncDone);
        const int idle = avsync::idleStreamThreads();
        coord_->autoSyncVideo("noise317");
        QTRY_COMPARE_WITH_TIMEOUT(done.size(), 1, 15000);
        QVERIFY2(done.first().at(1).toBool(), qPrintable(done.first().at(3).toString()));
        QCOMPARE(sent("song/videoMap").last()["link"].toString(), link);
        QCOMPARE(avsync::idleStreamThreads(), idle);
        videoOff();
    }

    void autoSyncFollowsLongVideos() {
        settings_->setVideoLong(QStringLiteral("skip"));
        QTRY_COMPARE_WITH_TIMEOUT(settings_->videoLong(), QString("skip"), 3000);
        QCOMPARE(coord_->autoSyncMaxVideo(), 20.0 * 60);
        settings_->setVideoLong(QStringLiteral("map"));
        QTRY_COMPARE_WITH_TIMEOUT(settings_->videoLong(), QString("map"), 3000);
        QCOMPARE(coord_->autoSyncMaxVideo(), 0.0);
        settings_->setVideoLong(QStringLiteral("skip"));
        QTRY_COMPARE_WITH_TIMEOUT(settings_->videoLong(), QString("skip"), 3000);
    }

    void aTrackChangeStopsAnAutoSync() {
        const QString clip = videoClip();
        if (clip.isEmpty()) QSKIP("vp8enc/webmmux missing: cannot make a test clip");
        const QString link = "link:youtube:webnoise318";
        fakeSet({{"videoUrl", clip}, {"httpDelayMs", 3000},
                 {"pictures", QJsonObject{{"noise318", QJsonArray{picture(link, mapOf({{0, 0, 0}}), "link")}}}}});
        freshPlayer();
        videoOn();
        coord_->playQueue(QJsonArray{track("noise318"), track("quiet318")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(showsOneSegmentAt(0), 8000);
        QSignalSpy done(coord_.get(), &PlaybackCoordinator::videoSyncDone);
        const qsizetype maps = sent("song/videoMap").size();
        coord_->autoSyncVideo("noise318");
        QTRY_COMPARE_WITH_TIMEOUT(asks("yt/getStream", "videoId", "webnoise318"), 1, 3000);
        QTest::qWait(300);
        coord_->next();
        QTRY_COMPARE_WITH_TIMEOUT(done.size(), 1, 2000);
        QVERIFY(!done.first().at(1).toBool());
        QTest::qWait(3000);
        QCOMPARE(sent("song/videoMap").size(), maps);
        videoOff();
    }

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

    void aPickOfThePlayingCopyDoesNothing() {
        freshPlayer();
        coord_->playQueue(QJsonArray{track("quiet620")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        const qsizetype asked = streamRequests("quiet620").size();
        coord_->playFrom(track("quiet620").toVariantMap(), "youtube:quiet620");
        QTest::qWait(300);
        QCOMPARE(streamRequests("quiet620").size(), asked);
        QVERIFY(state_.isPlaying() && !state_.loading());
        coord_->stop();
    }

    void aStationPlaysFromItsRecording() {
        settings_->setSilenceSkip(true);
        playStation("live1");
        QCOMPARE(state_.duration(), 0.0);
        QVERIFY(state_.currentTrack().live);
        QTRY_VERIFY_WITH_TIMEOUT(std::abs(state_.liveWindow() - 60) < 0.5, 3000);
        QVERIFY(state_.liveBehind() < 5);
        shiftSet({{"title", "Artist - Song"}});
        QTRY_COMPARE_WITH_TIMEOUT(state_.streamTitle(), QString("Artist - Song"), 3000);
        QCOMPARE(state_.trackChannel(), QString("Artist - Song"));
        QCOMPARE(state_.trackTitle(), QString("Jazz FM"));
        QCOMPARE(asks("audio/detectSilence", "videoId", "live1"), 0);
        for (const auto& r : requests())
            QVERIFY(r["m"].toString() != "song/length" || r["p"].toObject()["track"].toObject()["id"].toString() != "live1");
        settings_->setSilenceSkip(false);
        coord_->stop();
    }

    void aStationSeeksInsideItsRecording() {
        playStation("live2");
        const qsizetype before = opens().size();
        coord_->seek(10);
        QTRY_COMPARE_WITH_TIMEOUT(opens().size(), before + 1, 3000);
        QCOMPARE(opens().last()["from"].toDouble(), 10.0);
        QTRY_VERIFY_WITH_TIMEOUT(std::abs(state_.liveBehind() - 50) < 2, 3000);
        coord_->seek(500);
        QTRY_COMPARE_WITH_TIMEOUT(opens().size(), before + 2, 3000);
        QVERIFY(!opens().last().contains("from"));
        coord_->seek(10);
        QTRY_COMPARE_WITH_TIMEOUT(opens().size(), before + 3, 3000);
        coord_->goLive();
        QTRY_COMPARE_WITH_TIMEOUT(opens().size(), before + 4, 3000);
        QVERIFY(!opens().last().contains("from"));
        QTRY_VERIFY_WITH_TIMEOUT(state_.liveBehind() < 5, 3000);
        coord_->stop();
    }

    void aStationResumesWhereItWasPaused() {
        playStation("live3");
        coord_->seek(20);
        QTRY_VERIFY_WITH_TIMEOUT(std::abs(state_.liveBehind() - 40) < 2 && state_.isPlaying(), 3000);
        QTest::qWait(300);
        coord_->togglePlay();
        QVERIFY(!state_.isPlaying());
        const double place = state_.position();
        shiftSet({{"edge", 90.0}});
        QTRY_VERIFY_WITH_TIMEOUT(state_.liveBehind() > 65, 3000);
        const qsizetype before = opens().size();
        coord_->togglePlay();
        QTRY_COMPARE_WITH_TIMEOUT(opens().size(), before + 1, 3000);
        QVERIFY2(std::abs(opens().last()["from"].toDouble() - place) < 1.5, qPrintable(QString::number(opens().last()["from"].toDouble())));
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying(), 3000);
        coord_->togglePlay();
        shiftSet({{"start", 80.0}, {"edge", 200.0}});
        QTRY_VERIFY_WITH_TIMEOUT(state_.liveBehind() > 100, 3000);
        coord_->togglePlay();
        QTRY_COMPARE_WITH_TIMEOUT(opens().size(), before + 2, 3000);
        QVERIFY(!opens().last().contains("from"));
        coord_->stop();
    }

    void aStationsPlaceHoldsStillWhilePlaying() {
        playStation("live5");
        shiftSet({{"grow", true}});
        auto watch = [this](int ms, double& lo, double& hi, QSet<double>& windows) {
            lo = 1e9; hi = -1;
            QElapsedTimer t; t.start();
            while (t.elapsed() < ms) {
                QTest::qWait(250);
                lo = std::min(lo, state_.liveBehind()); hi = std::max(hi, state_.liveBehind());
                windows.insert(state_.liveWindow());
            }
        };
        double lo, hi;
        QSet<double> windows;
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && state_.liveBehind() < 5, 3000);
        watch(3500, lo, hi, windows);
        QVERIFY2(hi < 5 && lo == hi, qPrintable(QString("live behind %1 … %2").arg(lo).arg(hi)));
        coord_->seek(20);
        QTRY_VERIFY_WITH_TIMEOUT(state_.liveBehind() >= 35 && state_.isPlaying() && !state_.loading(), 3000);
        QTest::qWait(500);
        windows.clear();
        watch(4000, lo, hi, windows);
        QVERIFY2(lo == hi && lo == std::round(lo), qPrintable(QString("behind %1 … %2").arg(lo).arg(hi)));
        QVERIFY2(windows.size() == 1, qPrintable(QString("%1 spans").arg(windows.size())));
        coord_->togglePlay();
        double last = state_.liveBehind();
        for (int i = 0; i < 12; ++i) {
            QTest::qWait(250);
            QVERIFY2(state_.liveBehind() >= last, qPrintable(QString("%1 after %2").arg(state_.liveBehind()).arg(last)));
            last = state_.liveBehind();
        }
        QVERIFY(last > lo + 1);
        coord_->stop();
    }

    void aStreamFoundLiveLaterBecomesAStation() {
        freshPlayer();
        coord_->playQueue(QJsonArray{QJsonObject{{"id", "lateliv1"}, {"title", "Unmarked"}, {"source", "fakesrc"}}}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QTRY_VERIFY_WITH_TIMEOUT(state_.live(), 3000);
        QVERIFY(state_.currentTrack().live);
        QVERIFY(state_.isPlaying());
        coord_->stop();
    }
    void aTrackWithALengthIsNeverAStation() {
        freshPlayer();
        coord_->playQueue(QJsonArray{QJsonObject{{"id", "lateliv2"}, {"title", "Transcode"}, {"source", "fakesrc"}, {"duration", 30.0}}}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading(), 10000);
        QTest::qWait(1500);
        QVERIFY(!state_.live());
        coord_->playQueue(QJsonArray{QJsonObject{{"id", "marked1"}, {"title", "Said live"}, {"source", "fakesrc"}, {"duration", 30.0}}}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == "marked1" && state_.isPlaying() && !state_.loading(), 10000);
        QVERIFY(!state_.live());
        QVERIFY(!state_.currentTrack().live);
        coord_->stop();
    }

    void leavingAStationClosesItsRecording() {
        playStation("live4");
        int closes = 0;
        coord_->playQueue(QJsonArray{track("quiet640")}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == "quiet640" && !state_.loading(), 10000);
        QVERIFY(!state_.live());
        for (const auto& r : requests())
            if (r["m"].toString() == "timeshift/close" && r["p"].toObject()["source"].toString() == "http://station.example/live4") ++closes;
        QCOMPARE(closes, 1);
        coord_->stop();
    }
};

QTEST_MAIN(TestPlayFailure)
#include "tst_playfailure.moc"
