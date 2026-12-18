#include <QtTest>
#include <QJsonArray>
#include <QJsonObject>
#include <QScopeGuard>
#include <QSet>
#include <QSignalSpy>
#include <gst/gst.h>
#include <memory>

#include "AudioEngine.h"
#include "VideoDeck.h"
#include "MeloUi.h"
#include "PcmQueue.h"
#include "PlaybackCoordinator.h"
#include "PlayerState.h"
#include "QueueModel.h"
#include "SidecarProcess.h"
#include "SettingsStore.h"
#include "SidecarService.h"
#include "SuggestionsModel.h"

class TestAdvancePolicy : public QObject {
    Q_OBJECT

    PcmQueue pcm_;
    std::unique_ptr<AudioEngine> engine_;
    SidecarService sidecar_;
    PlayerState state_;
    QueueModel queue_;
    SuggestionsModel suggestions_;
    std::unique_ptr<SettingsStore> settings_;
    std::unique_ptr<PlaybackCoordinator> coord_;

    QList<int> plays_;

    void seedQueue(int n, int startIndex) {
        QJsonArray arr;
        for (int i = 0; i < n; ++i)
            arr.append(QJsonObject{{"id", QStringLiteral("t%1").arg(i)},
                                   {"title", QStringLiteral("Track %1").arg(i)},
                                   {"duration", 100.0}});
        plays_.clear();
        suggestions_.set({}, Track());
        state_.setShuffle(false);
        state_.setRepeat(0);
        coord_->playQueue(arr, startIndex);
        plays_.clear();
    }

    void endOfTrack() {
        state_.setLoading(false);
        state_.setPosition(state_.currentTrack().duration);
        QVERIFY(QMetaObject::invokeMethod(engine_.get(), "trackEnded"));
    }

    void manualNext() { state_.setLoading(false); coord_->next(); }

private slots:
    void seedIsAlwaysFirst() {
        const auto mk = [](const QString& id) { Track t; t.id = id; return t; };

        QList<Track> a{mk("seed"), mk("b"), mk("c")};
        int startA = 0;
        PlaybackCoordinator::seedFirst(a, startA, "seed", {});
        QCOMPARE(a.size(), 3);
        QCOMPARE(a.at(0).id, QString("seed"));
        QCOMPARE(startA, 0);

        QList<Track> b{mk("x"), mk("y"), mk("seed"), mk("z")};
        int startB = 2;
        PlaybackCoordinator::seedFirst(b, startB, "seed", {});
        QCOMPARE(b.size(), 4);
        QCOMPARE(b.at(0).id, QString("seed"));
        QCOMPARE(b.count(mk("seed")), 1);
        QCOMPARE(startB, 0);

        QList<Track> c{mk("x"), mk("y")};
        int startC = 0;
        PlaybackCoordinator::seedFirst(c, startC, "seed", mk("seed"));
        QCOMPARE(c.size(), 3);
        QCOMPARE(c.at(0).id, QString("seed"));
        QCOMPARE(startC, 0);

        QList<Track> d{mk("x"), mk("y")};
        int startD = 1;
        PlaybackCoordinator::seedFirst(d, startD, "seed", mk("other"));
        QCOMPARE(d.size(), 2);
        QCOMPARE(d.at(0).id, QString("x"));
        QCOMPARE(startD, 1);

        QList<Track> e{mk("x")};
        int startE = 0;
        PlaybackCoordinator::seedFirst(e, startE, QString(), mk("x"));
        QCOMPARE(e.size(), 1);
        QCOMPARE(startE, 0);
    }

    void initTestCase() {
        qputenv("MELO_FAKE_SINK", "1");
        gst_init(nullptr, nullptr);
        engine_ = std::make_unique<AudioEngine>(pcm_);
        settings_ = std::make_unique<SettingsStore>(&sidecar_);
        coord_ = std::make_unique<PlaybackCoordinator>(engine_.get(), &sidecar_, &state_,
                                                       &queue_, &suggestions_, settings_.get());
        connect(&state_, &PlayerState::trackChanged, this,
                [this] { plays_.append(queue_.currentIndex()); });
    }

    void cleanupTestCase() { coord_.reset(); settings_.reset(); engine_.reset(); }

    void autoplayPlaysWithoutBuildingAQueue() {
        seedQueue(2, 1);
        suggestions_.set({}, Track::fromJson(QJsonObject{
            {"id", QStringLiteral("auto1")},
            {"title", QStringLiteral("Up next")},
            {"duration", 100.0}}));
        const int before = queue_.count();

        endOfTrack();

        QCOMPARE(state_.currentTrack().id, QStringLiteral("auto1"));
        QCOMPARE(queue_.count(), before);
    }

    void manualNextIntoAutoplayAlsoQueuesNothing() {
        seedQueue(2, 1);
        suggestions_.set({}, Track::fromJson(QJsonObject{
            {"id", QStringLiteral("auto2")},
            {"title", QStringLiteral("Up next")},
            {"duration", 100.0}}));
        const int before = queue_.count();

        manualNext();

        QCOMPARE(state_.currentTrack().id, QStringLiteral("auto2"));
        QCOMPARE(queue_.count(), before);
    }

    void repeatOffStopsAtTheEnd() {
        seedQueue(3, 0);
        endOfTrack();
        QCOMPARE(queue_.currentIndex(), 1);
        endOfTrack();
        QCOMPARE(queue_.currentIndex(), 2);
        QCOMPARE(plays_, (QList<int>{1, 2}));

        endOfTrack();
        QCOMPARE(queue_.currentIndex(), 2);
        QCOMPARE(plays_.size(), 2);
    }

    void repeatAllWrapsPastTheEnd() {
        seedQueue(3, 2);
        state_.setRepeat(2);
        endOfTrack();
        QCOMPARE(queue_.currentIndex(), 0);
        QCOMPARE(plays_, (QList<int>{0}));
        endOfTrack();
        QCOMPARE(queue_.currentIndex(), 1);
    }

    void repeatOneReplaysTheSameIndexAtEndOfTrack() {
        seedQueue(3, 1);
        state_.setRepeat(1);
        endOfTrack();
        QCOMPARE(queue_.currentIndex(), 1);
        endOfTrack();
        QCOMPARE(queue_.currentIndex(), 1);
        QCOMPARE(plays_, (QList<int>{1, 1}));
    }

    void manualNextOverridesRepeatOneButLeavesItInForce() {
        seedQueue(3, 0);
        state_.setRepeat(1);

        manualNext();
        QCOMPARE(queue_.currentIndex(), 1);
        manualNext();
        QCOMPARE(queue_.currentIndex(), 2);
        QCOMPARE(plays_, (QList<int>{1, 2}));

        QCOMPARE(state_.repeat(), 1);
        endOfTrack();
        QCOMPARE(queue_.currentIndex(), 2);
        QCOMPARE(plays_, (QList<int>{1, 2, 2}));
    }

    void repeatOneReplaysAQueuelessTrack() {
        state_.setShuffle(false);
        state_.setRepeat(1);
        plays_.clear();
        coord_->playTrackData(QJsonObject{{"id", QStringLiteral("solo")},
                                          {"title", QStringLiteral("Solo")}});
        QCOMPARE(queue_.count(), 0);
        plays_.clear();

        endOfTrack();
        QCOMPARE(plays_.size(), 1);
        QCOMPARE(state_.currentTrack().id, QStringLiteral("solo"));
        endOfTrack();
        QCOMPARE(plays_.size(), 2);
    }

    void manualNextStillWrapsUnderRepeatAll() {
        seedQueue(3, 2);
        state_.setRepeat(2);
        manualNext();
        QCOMPARE(queue_.currentIndex(), 0);
    }

    void shufflePlaysEveryIndexOnceBeforeAnyRepeats() {
        seedQueue(8, 0);
        state_.setShuffle(true);

        for (int i = 0; i < 7; ++i) endOfTrack();

        QCOMPARE(plays_.size(), 7);
        QSet<int> seen(plays_.begin(), plays_.end());
        seen.insert(0);
        QCOMPARE(seen.size(), 8);
        QVERIFY(!plays_.contains(0));
    }

    void shuffleWithRepeatOffStopsWhenThePoolIsExhausted() {
        seedQueue(4, 0);
        state_.setShuffle(true);

        for (int i = 0; i < 3; ++i) endOfTrack();
        QCOMPARE(plays_.size(), 3);

        endOfTrack();
        QCOMPARE(plays_.size(), 3);
    }

    void shuffleWithRepeatAllReshufflesForever() {
        seedQueue(4, 0);
        state_.setShuffle(true);
        state_.setRepeat(2);

        for (int i = 0; i < 11; ++i) endOfTrack();
        QCOMPARE(plays_.size(), 11);

        QSet<int> lap1(plays_.begin(), plays_.begin() + 3);
        lap1.insert(0);
        QCOMPARE(lap1.size(), 4);

        for (int i = 1; i < plays_.size(); ++i) QVERIFY(plays_[i] != plays_[i - 1]);
        QVERIFY(plays_[0] != 0);
    }

    void enablingShuffleStartsAFreshPool() {
        seedQueue(4, 0);
        state_.setShuffle(true);
        for (int i = 0; i < 3; ++i) endOfTrack();
        QCOMPARE(plays_.size(), 3);

        state_.setShuffle(false);
        state_.setShuffle(true);
        endOfTrack();
        QCOMPARE(plays_.size(), 4);
    }

    void theShuffleDrawIsHeldUntilItIsPlayed() {
        seedQueue(8, 0);
        state_.setShuffle(true);

        const int drawn = coord_->upcomingIndex(true);
        QVERIFY(drawn > 0);
        for (int i = 0; i < 6; ++i)
            QCOMPARE(coord_->upcomingIndex(true), drawn);

        endOfTrack();
        QCOMPARE(queue_.currentIndex(), drawn);
        QCOMPARE(plays_, (QList<int>{drawn}));

        const int again = coord_->upcomingIndex(true);
        QVERIFY(again != drawn);
        QVERIFY(again != 0);
    }

    void aHeldDrawIsDroppedWhenTheQueueChangesUnderIt() {
        seedQueue(3, 0);
        state_.setShuffle(true);
        QVERIFY(coord_->upcomingIndex(true) > 0);

        coord_->removeFromQueue(2);
        const int after = coord_->upcomingIndex(true);
        QVERIFY(after >= 0);
        QVERIFY(after < queue_.count());
        QVERIFY(after != queue_.currentIndex());
    }

    void repeatOneMakesTheUpcomingIndexTheCurrentOne() {
        seedQueue(3, 1);
        state_.setRepeat(1);
        QCOMPARE(coord_->upcomingIndex(true), 1);
        QCOMPARE(coord_->upcomingIndex(false), 2);
    }

    void playingASuggestionStartsTheNextQueueWithAFreshPool() {
        seedQueue(4, 0);
        state_.setShuffle(true);
        for (int i = 0; i < 3; ++i) endOfTrack();
        QCOMPARE(plays_.size(), 3);

        suggestions_.set({Track{QStringLiteral("sug"), QStringLiteral("Suggested"), {}, 0, {}, {}}}, Track{});
        state_.setLoading(false);
        coord_->playSuggestion(0);
        QCOMPARE(queue_.count(), 0);

        QJsonArray fresh;
        for (int i = 0; i < 4; ++i)
            fresh.append(QJsonObject{{"id", QStringLiteral("n%1").arg(i)},
                                     {"title", QStringLiteral("New %1").arg(i)}});
        coord_->addToQueue(fresh);
        QCOMPARE(queue_.count(), 5);
        plays_.clear();

        for (int i = 0; i < 4; ++i) endOfTrack();
        QCOMPARE(plays_.size(), 4);
        QSet<int> seen(plays_.begin(), plays_.end());
        QCOMPARE(seen, (QSet<int>{1, 2, 3, 4}));
    }

    void addToQueueDoesNotRaiseThePanel() {
        seedQueue(2, 0);
        state_.setShowPanel(false);
        QJsonArray one{QJsonObject{{"id", QStringLiteral("q1")}, {"title", QStringLiteral("Q1")}}};
        coord_->addToQueue(one);
        QVERIFY(!state_.showPanel());

        state_.setShowPanel(true);
        state_.setPanelMode(PlayerState::Suggestions);
        coord_->addToQueue(one);
        QVERIFY(state_.showPanel());
        QCOMPARE(state_.panelMode(), PlayerState::Queue);
    }

    void startRadioDoesNotRaiseClosedPanel() {
        auto* proc = sidecar_.findChild<SidecarProcess*>();
        QVERIFY(proc != nullptr);
        state_.setShowPanel(false);
        state_.setPanelMode(PlayerState::Suggestions);
        const int id = sidecar_.requestsInFlight() + 1;
        coord_->startRadio(QStringLiteral("seed1"));
        const QByteArray reply = QStringLiteral(
            "{\"jsonrpc\":\"2.0\",\"id\":%1,\"result\":{\"ok\":true,\"startIndex\":0,"
            "\"tracks\":[{\"id\":\"seed1\",\"title\":\"Seed\"}]}}").arg(id).toUtf8();
        emit proc->lineReceived(reply);
        QVERIFY(!state_.showPanel());
        QCOMPARE(state_.panelMode(), PlayerState::Queue);
        QCOMPARE(queue_.count(), 1);
    }

    void reorderQueueKeepsThePlayingRow() {
        seedQueue(4, 1);
        const QString playing = queue_.at(1).id;

        coord_->reorderQueue(3, 0);
        QCOMPARE(queue_.currentIndex(), 2);
        QCOMPARE(queue_.at(2).id, playing);

        coord_->reorderQueue(0, 3);
        QCOMPARE(queue_.currentIndex(), 1);
        QCOMPARE(queue_.at(1).id, playing);

        coord_->reorderQueue(1, 3);
        QCOMPARE(queue_.currentIndex(), 3);
        QCOMPARE(queue_.at(3).id, playing);
    }

    void playNextLandsAfterTheCurrentRow() {
        seedQueue(4, 1);
        const QString after = queue_.at(2).id;

        QJsonArray two;
        for (const auto& id : {"n0", "n1"})
            two.append(QJsonObject{{"id", QString(id)}, {"title", QString(id)}});
        coord_->playNext(two);

        QCOMPARE(queue_.count(), 6);
        QCOMPARE(queue_.currentIndex(), 1);
        QCOMPARE(queue_.at(2).id, QStringLiteral("n0"));
        QCOMPARE(queue_.at(3).id, QStringLiteral("n1"));
        QCOMPARE(queue_.at(4).id, after);
    }

    void repeatOneSuppressesTheRadioTopUp() {
        seedQueue(3, 1);
        state_.setRepeat(1);
        state_.setRadioActive(true);

        endOfTrack();
        QCOMPARE(queue_.currentIndex(), 1);
        QCOMPARE(plays_, (QList<int>{1}));

        state_.setRepeat(2);
        plays_.clear();
        endOfTrack();
        QCOMPARE(plays_.size(), 0);

        state_.setRadioActive(false);
    }

    void bridgeExposesBothModesAndNotifies() {
        MeloUiPlayer player(&state_, coord_.get());
        state_.setShuffle(false);
        state_.setRepeat(0);

        QSignalSpy spy(&player, &MeloUiPlayer::changed);
        state_.setShuffle(true);
        QCOMPARE(spy.count(), 1);
        QCOMPARE(player.shuffle(), true);

        state_.setRepeat(2);
        QCOMPARE(spy.count(), 2);
        QCOMPARE(player.repeat(), 2);
    }

    void bridgeClampsRepeatAndRoundTripsShuffle() {
        MeloUiPlayer player(&state_, coord_.get());

        player.setRepeat(1);
        QCOMPARE(state_.repeat(), 1);
        player.setRepeat(99);
        QCOMPARE(state_.repeat(), 2);
        player.setRepeat(-7);
        QCOMPARE(state_.repeat(), 0);

        player.setShuffle(true);
        QCOMPARE(state_.shuffle(), true);
        player.setShuffle(false);
        QCOMPARE(state_.shuffle(), false);
    }

    void init() {
        coord_->setInterceptOffer({});
        coord_->setInterceptOccupied({});
    }

    void swallowedNextDoesNotAdvance() {
        seedQueue(3, 0);
        QStringList offered;
        coord_->setInterceptOffer([&](const QString& a) {
            offered.append(a);
            return a == QStringLiteral("next");
        });
        manualNext();
        QCOMPARE(offered, QStringList{QStringLiteral("next")});
        QCOMPARE(queue_.currentIndex(), 0);
        QCOMPARE(plays_.size(), 0);
    }
    void eosDoesNotOfferNext() {
        seedQueue(3, 0);
        QStringList offered;
        coord_->setInterceptOffer([&](const QString& a) {
            offered.append(a);
            return true;
        });
        endOfTrack();
        QVERIFY(!offered.contains(QStringLiteral("next")));
        QVERIFY(!offered.contains(QStringLiteral("play")));
        QCOMPARE(queue_.currentIndex(), 1);
    }
    void swallowedPauseLeavesPlayingFlag() {
        state_.setLoading(false);
        engine_->setPaused(false);
        state_.setIsPlaying(true);
        bool offeredPause = false;
        coord_->setInterceptOffer([&](const QString& a) {
            offeredPause = a == QStringLiteral("pause");
            return true;
        });
        coord_->togglePlay();
        QVERIFY(offeredPause);
        QVERIFY(state_.isPlaying());
    }
    void aCrossfadingSkipDropsTheOutgoingVideo() {
        seedQueue(3, 0);
        settings_->setCrossfadeSeconds(2.0);
        settings_->uiSet(QStringLiteral("crossfadeOnSkip"), true);
        engine_->setVideoWanted(true);
        engine_->loadTrack(QStringLiteral("file:///nonexistent-t0.opus"), QStringLiteral("t0"));
        engine_->attachVideo(QStringLiteral("http://127.0.0.1:9/t0.webm"), false, QStringLiteral("t0"));
        QVERIFY(engine_->hasVideoDeck());
        state_.setIsPlaying(true);
        manualNext();
        QCOMPARE(queue_.currentIndex(), 1);
        QCOMPARE(engine_->hasVideoDeck(), false);
        settings_->setCrossfadeSeconds(0);
        settings_->uiSet(QStringLiteral("crossfadeOnSkip"), false);
        engine_->setVideoWanted(false);
        engine_->stop();
        state_.setIsPlaying(false);
        VideoDeck::joinAllTeardowns();
    }

    void anEndRangeEndsTheTrackWhetherOrNotSomethingFollows_data() {
        QTest::addColumn<int>("rows");
        QTest::addColumn<double>("crossfade");
        QTest::addColumn<bool>("fixed");
        QTest::newRow("last row, crossfade") << 1 << 2.0 << false;
        QTest::newRow("last row, no crossfade") << 1 << 0.0 << false;
        QTest::newRow("a row after, no crossfade") << 2 << 0.0 << false;
        QTest::newRow("a row after, crossfade, Match source") << 2 << 2.0 << false;
        QTest::newRow("a row after, crossfade, 48 kHz") << 2 << 2.0 << true;
    }
    void anEndRangeEndsTheTrackWhetherOrNotSomethingFollows() {
        QFETCH(int, rows);
        QFETCH(double, crossfade);
        QFETCH(bool, fixed);
        seedQueue(rows, 0);
        engine_->setTargetRate(fixed ? 48000 : 0);
        const auto source = qScopeGuard([this] { engine_->setTargetRate(0); });
        settings_->setCrossfadeSeconds(crossfade);
        settings_->uiSet(QStringLiteral("sponsorBlock"), true);
        state_.setLoading(false);
        state_.setIsPlaying(true);
        state_.setDuration(252.2);
        coord_->adoptSponsor(QJsonArray{QJsonObject{{"start", 222.3}, {"end", 252.2},
                                                    {"category", "music_offtopic"}, {"videoDuration", 252.2}}});
        QCOMPARE(coord_->bounds().end, 222.3);
        const auto tick = [this](double pos) {
            QVERIFY(QMetaObject::invokeMethod(engine_.get(), "positionTick", Q_ARG(double, pos), Q_ARG(double, 252.2)));
        };
        tick(219.0);
        QVERIFY(plays_.isEmpty());
        QVERIFY(state_.isPlaying());
        tick(220.5);
        if (rows > 1 && crossfade > 0 && fixed) {
            QCOMPARE(plays_, QList<int>{1});
        } else {
            QVERIFY(plays_.isEmpty());
            QVERIFY(state_.isPlaying());
            tick(222.4);
            if (rows > 1) QCOMPARE(plays_, QList<int>{1});
            else {
                QVERIFY(plays_.isEmpty());
                QVERIFY(!state_.isPlaying());
                QVERIFY(engine_->paused());
            }
        }
        settings_->setCrossfadeSeconds(0);
        settings_->uiSet(QStringLiteral("sponsorBlock"), false);
        engine_->stop();
        engine_->setPaused(false);
        state_.setIsPlaying(false);
    }
};
QTEST_MAIN(TestAdvancePolicy)
#include "tst_advancepolicy.moc"
