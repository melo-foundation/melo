#pragma once
#include <QObject>
#include <QHash>
#include <QJsonArray>
#include <QJsonObject>
#include <QTimer>
#include <QElapsedTimer>
#include <QList>
#include <QSet>
#include <QVariantList>
#include <QVariantMap>
#include "LiveScale.h"
#include <atomic>
#include <functional>
#include <memory>
#include <optional>
#include "Track.h"
#include "SkipBounds.h"
#include "PlayCount.h"
#include "AudioSettings.h"
#include "SyncMap.h"

class AudioEngine;
class SidecarService;
class PlayerState;
class QueueModel;
class SuggestionsModel;
class SettingsStore;
struct SignalPath;

enum class Transition { Cut, Crossfade, Gapless };

class PlaybackCoordinator : public QObject {
    Q_OBJECT
public:
    static constexpr int kVideoReleaseMs = 60000;
    PlaybackCoordinator(AudioEngine* engine, SidecarService* sidecar, PlayerState* state,
                        QueueModel* queue, SuggestionsModel* suggestions, SettingsStore* settings,
                        QObject* parent = nullptr);
    ~PlaybackCoordinator() override;

    Q_INVOKABLE void playTrackData(const QJsonObject& track);
    Q_INVOKABLE void playFrom(const QVariantMap& track, const QString& copyKey);
    Q_INVOKABLE void refreshTrack(const QVariantMap& fresh, bool midPlay = false);
    Q_INVOKABLE void showNames(const QString& id, const QString& shownTitle, const QString& shownArtist);
    Q_INVOKABLE void showNamesNow();
    Q_INVOKABLE void playQueue(const QJsonArray& tracks, int startIndex, bool fromLibrary = false);
    Q_INVOKABLE void setStreamSources(const QStringList& ids);
    Q_INVOKABLE void dropPrefetch();
    static void sweepHeard();
    void setIsDownloaded(std::function<bool(const QString& id)> fn) { isDownloaded_ = std::move(fn); }
    void setOutputName(const QString& name);
    void setSongOf(std::function<QString(const QString& id)> fn) { songOf_ = std::move(fn); }
    void setNetworkHolds(std::function<bool()> metered, std::function<bool()> downloading) {
        metered_ = std::move(metered);
        downloading_ = std::move(downloading);
    }
    bool isPlayable(const Track& t) const;
    bool inAlbumOrder(int from, int to) const;
    Transition transitionTo(int nextIndex, int nextRate) const;
    int armRefusals() const { return armRefusals_; }
    void adoptJoined(const QString& trackId);
    Q_INVOKABLE void next();
    Q_INVOKABLE void previous();
    Q_INVOKABLE void togglePlay();
    Q_INVOKABLE void readSignalPath();
    Q_INVOKABLE void stop();
    Q_INVOKABLE void audition(const QJsonObject& track, double seconds);
    Q_INVOKABLE void endAudition();
    bool auditioning() const { return audition_.on; }
    Q_INVOKABLE double trackStart() const { return bounds().start; }
    void setVideoReleaseMs(int ms) { videoGraceTimer_.setInterval(ms); }
    void setPlayRulesForTest(PlayCount::Rules r) { count_ = PlayCounter(r); }
    void quitting();
    void setPlayProgressMs(int ms) { playProgress_.setInterval(ms); }
    Q_INVOKABLE void answerFailure(const QString& action);
    Q_INVOKABLE QVariantMap lastFailure() const { return lastFailure_; }
    void setInterceptOffer(std::function<bool(const QString& action)> fn);
    void setTrackExtras(std::function<QVariantMap(const QString& id)> fn) { trackExtras_ = std::move(fn); }
    void setInterceptOccupied(std::function<bool(const QString& action)> fn);
    struct TrackVideo { QString path; double offsetSeconds = 0; bool linked = false; QString audioUrl; QString source; };
    void setTrackVideo(std::function<TrackVideo(const QString& id)> fn) { trackVideo_ = std::move(fn); }
    void videoSourceChanged(const QString& id);
    Q_INVOKABLE void autoSyncVideo(const QString& id);
    double autoSyncMaxVideo() const;
    Q_INVOKABLE void checkVideo(const QVariantMap& track, const QString& key);
    void fileDelayChanged(const QString& id, int ms, int previousMs);
    Q_INVOKABLE QVariantMap shownPicture() const;
    Q_INVOKABLE void setPictureDelay(int ms);
    Q_INVOKABLE void pictureFrom(const QVariantMap& track, const QString& key, bool keep);
    void setOffline(bool offline);
    void playBuiltin();
    void pauseBuiltin();
    void stopBuiltin();
    void nextBuiltin();
    void previousBuiltin();
    Q_INVOKABLE void seek(double seconds);
    Q_INVOKABLE void goLive();
    Q_INVOKABLE void skipTo(double seconds);
    Q_INVOKABLE void setVolume(double v);
    Q_INVOKABLE void setBalance(double v);
    Q_INVOKABLE void setEqBand(int band, double db);
    Q_INVOKABLE void applyEqConfig(const QVariantMap& eq);
    Q_INVOKABLE QVariantList eqBands() const;
    Q_INVOKABLE double preamp() const;
    Q_INVOKABLE void setPreamp(double db);
    Q_INVOKABLE QVariantMap importParametric(const QString& path) const;
    Q_INVOKABLE QVariantMap autoEqPreset(const QString& value) const;
    Q_PROPERTY(bool queueLoading READ queueLoading NOTIFY loadingMoreChanged)
    Q_PROPERTY(bool suggestionsLoading READ suggestionsLoading NOTIFY loadingMoreChanged)
    Q_PROPERTY(bool radioStarting READ radioStarting NOTIFY loadingMoreChanged)
    Q_PROPERTY(bool uiFrozen READ uiFrozen NOTIFY uiFrozenChanged)
    Q_PROPERTY(QString parametricError READ parametricError NOTIFY parametricErrorChanged)
    Q_PROPERTY(bool auditioning READ auditioning NOTIFY auditioningChanged)
    QString parametricError() const { return parametricError_; }
    bool uiFrozen() const { return uiFrozen_; }
    Q_INVOKABLE void setUiFrozen(bool frozen) {
        if (uiFrozen_ == frozen) return;
        uiFrozen_ = frozen;
        emit uiFrozenChanged();
    }
    Q_INVOKABLE void jumpQueue(int index);
    Q_INVOKABLE void addToQueue(const QJsonArray& tracks, bool fromLibrary = false);
    Q_INVOKABLE void playNext(const QJsonArray& tracks, bool fromLibrary = false);
    Q_INVOKABLE void removeFromQueue(int index);
    Q_INVOKABLE void reorderQueue(int from, int to);
    Q_INVOKABLE void shuffleQueue();
    Q_INVOKABLE void clearQueue();
    Q_INVOKABLE void loadMoreQueue();
    Q_INVOKABLE bool queueHasMore() const;
    Q_INVOKABLE void loadMoreSuggestions();
    Q_INVOKABLE bool suggestionsHaveMore() const { return !suggestionsCursor_.isEmpty(); }
    bool queueLoading() const { return mixFetching_ || radioFetching_; }
    bool suggestionsLoading() const { return suggestionsFetching_; }
    bool radioStarting() const { return radioStarting_; }
    Q_INVOKABLE void playSuggestion(int index);

    Q_PROPERTY(QVariantList suggestionChips READ suggestionChips NOTIFY suggestionChipsChanged)
    Q_PROPERTY(int suggestionChip READ suggestionChip NOTIFY suggestionChipsChanged)
    Q_PROPERTY(int suggestionChipLoading READ suggestionChipLoading NOTIFY suggestionChipsChanged)
    QVariantList suggestionChips() const;
    int suggestionChip() const { return chipIndex_; }
    int suggestionChipLoading() const { return chipLoading_; }
    Q_INVOKABLE void pickSuggestionChip(int index);
    void adoptChipList(const QJsonObject& result);
    void setSuggestionChips(const QJsonArray& chips, const QString& videoId);
    Q_INVOKABLE void startRadio(const QString& videoId, const QVariantMap& track = {});
    Q_INVOKABLE void startStation(const QVariantMap& seed);
    Q_INVOKABLE void startRadioPlaylist(const QString& playlistId, int startIndex = -1,
                                        const QString& seedId = {});

    static void seedFirst(QList<Track>& q, int& start,
                          const QString& seedId, const Track& fallback);
    Q_INVOKABLE void playMixAt(const QJsonArray& tracks, int startIndex,
                               const QString& playlistId, const QString& cursor);

    int upcomingIndex(bool honorRepeatOne, QString* skipped = nullptr);

    Q_PROPERTY(QVariantList sponsorRanges READ sponsorRanges NOTIFY sponsorRangesChanged)
    QVariantList sponsorRanges() const { return sponsorMid_; }
    SkipBounds::Bounds bounds(double duration = -1) const;
    void adoptSilence(double start, double end);
    void adoptSponsor(const QJsonArray& segments);

signals:
    void parametricErrorChanged();
    void auditioningChanged();
    void sponsorRangesChanged();
    void loadingMoreChanged();
    void suggestionChipsChanged();
    void uiFrozenChanged();
    void eqChanged();
    void seeked(double seconds);
    void radioFailed(const QString& reason, int code);
    void videoSyncDone(const QString& id, bool ok, int ms, const QString& error);
    void videoChecked(const QString& id, const QString& key, const QString& state, const QString& error);
    void shownPictureChanged();

private:
    enum class PlayIntent { UserSelect, Advance };
    std::function<bool(const QString& id)> isDownloaded_;
    std::function<QString(const QString& id)> songOf_;
    QSet<QString> streamSources_;
    bool streamSourcesKnown_ = false;
    QList<Track> admitted(const QList<Track>& rows, int keep = -1, int* keepAt = nullptr, bool all = false) const;
    int playableFrom(const QList<Track>& rows, int from) const;
    bool markedUnplayable(const Track& t) const;
    bool anotherCopyPlays(const Track& t) const;
    void refuseUnplayable(const Track& t);
    void warnSkipped(const QString& title);
    bool offer(const QString& action);
    void beginAudio(PlayIntent intent);
    void playOrPauseBuiltin();
    bool loadPaused_ = false;
    void holdLoad(bool paused);
    void dropOutgoing();
    void playTrack(const Track& t, int forceCrossfade = -1,
                   PlayIntent intent = PlayIntent::Advance, bool fresh = false,
                   bool keepCopies = false);
    void failPlay(const Track& t, int code, const QString& reason, const QString& source = QString());
    QString playingSourceOf(const Track& t) const;
    QString prefetchFailedId_;
    void onStreamResolved(const Track& t, quint64 gen, const QJsonObject& res, bool wantCrossfade,
                          PlayIntent intent);
    void fetchSuggestions(const QString& videoId, bool keepInfo = false);
    void onPositionTick(double pos, double dur);
    quint64 beginTrack(const Track& t, bool* videoPrefetchedMatches = nullptr, bool keepStart = false);
    double adoptPrefetched(const Track& t, const QJsonObject& pf, quint64 gen, double joinedFrom = -1,
                           const LevelInput* armedLevel = nullptr);
    int streamErrorStreak_ = 0;
    QString errorRetryId_;
    QString playingCopy_;
    QString playingKey_;
    QString labelTrackId_;
    QString labelSource_, labelName_;
    QJsonObject labelQuality_;
    QString labelDeck_;
    void showMeasured();
    QJsonObject shownQuality(const SignalPath& p) const;
    void showPath();
    QString outputName_;
    QStringList copyExclude_;
    bool copiesLeft_ = false;
    QString pickCopy_;
    struct CopySwitch { quint64 gen = 0, play = 0; Track track; QJsonObject answer; QString deck, pick; DeckSpec spec;
                        double offset = 0; LevelInput level; bool upgrade = false, held = false; };
    CopySwitch copySwitch_;
    QSet<QString> betterTried_;
    quint64 switchGen_ = 0;
    QString switchFailedPick_;
    void switchCopy(const Track& t, const QString& pick, bool upgrade = false);
    void onSwitchResolved(const Track& t, const QJsonObject& res);
    void adoptSwitch(const QString& deck, std::optional<double> soundOffset = std::nullopt);
    void loadSwitch();
    void resumeNextLoadAt(double at);
    double resumeFrom_ = -1;
    void keepPickThroughRetry(double& at);
    void failSwitch(Track t, int code, const QString& reason, const QString& source = QString());
    LevelInput switchLevel(const Track& t, const QJsonObject& quality) const;
    QString heldDeck_;
    void correctHeldLevel();
    void fallBack(const Track& t, double at);
    bool fallingBack_ = false;
    void failResolve(const Track& t, int code, const QString& reason, const QString& source = QString());
    quint64 deckGen_ = 0;
    quint64 handledGen_ = ~quint64(0);
    void listenIfAsked(const Track& t, const QJsonObject& res, double startAt);
    quint64 listenSeq_ = 0;
    void adoptCopy(const Track& t, const QJsonObject& res, const LevelInput* armedLevel = nullptr);
    LevelInput levelIn_, runFirstIn_;
    bool levelInRun_ = false;
    double levelDb_ = 0;
    LevelInput levelInputOf(const QJsonObject& quality, int row, bool inRun) const;
    double levelGainDb(const LevelInput& in, bool inRun, const LevelInput& first) const;
    void adoptLevel(const Track& t, const QJsonObject& quality, const LevelInput* known);
    struct DeckCopy { Track track; QString key, rev; };
    QList<std::pair<QString, DeckCopy>> deckCopies_;
    quint64 deckCopySeq_ = 0;
    QString deckCopy(const Track& t, const QJsonObject& answer);
    void dropDeckCopy(const QString& token);
    void reportLoudness(const QString& trackId, double lufs, double peak, const QString& token, double seconds, bool whole);
    void keepLoudness(const Track& t, const QString& key, const QString& rev, double lufs, double peak, bool ahead = false,
                      double estimateSeconds = 0);
    std::function<bool()> metered_, downloading_;
    QSet<QString> unmeasurable_;
    void measureAhead(const Track& t, const QJsonObject& answer, const std::shared_ptr<QJsonObject>& ready);
    QStringList failedCopies() const;
    void onTrackEnded();
    void onEngineEnded();
    void streamLost(double at);
    bool pluginStreamCut(double at);
    static QString playbackProblem() { return QStringLiteral("There was a problem with playback."); }
    QString streamUrl_;
    bool streamDropped_ = false;
    qint64 droppedAt_ = -1;
    void setStreamUrl(const QString& url) { streamUrl_ = url; streamDropped_ = false; droppedAt_ = -1; }
    QString lastPipelineError_;
    QVariantMap lastFailure_;
    QTimer endHold_;
    struct Shift { bool on = false; QString source; double from = 0, at = 0, rate = 16000, start = 0, edge = 0; };
    Shift shift_;
    LiveScale scale_;
    LiveStall stall_;
    void watchLiveStall();
    quint64 shiftGen_ = 0;
    QSet<QString> lateLive_;
    QTimer shiftPoll_;
    QTimer liveRetry_;
    int liveRetries_ = 0;
    void adoptLive(const Track& t, const QJsonObject& answer);
    void endLive();
    double livePlace() const;
    void showLive(bool ask = false);
    void readLiveAt(double at, const char* why);
    void liveFailed(const char* why);
    struct Audition { bool on = false; bool hadTrack = false; Track song; double at = 0; bool paused = false; quint64 play = 0;
                      QString id; };
    Audition audition_;
    bool auditionStarting_ = false;
    bool auditionKeep_ = false;
    bool auditionBack_ = false;
    QTimer auditionEnd_;
    void emptyPlayer();
    double endHoldAt_ = 0;
    double resumeAt_ = -1;
    QString resumeId_;
    bool queueEnded_ = false;
    void advance(bool viaCrossfade);
    void advanceTo(bool cfOnSkip, bool waited);
    static constexpr int kSuggestWaitMs = 12000;
    QTimer suggestWait_;
    QMetaObject::Connection suggestLanded_;
    void stopSuggestWait();

    int drawShuffleIndex();
    void resetShufflePool();
    void requestPrefetch();
    void prefetchSuggestions(const Track& next);
    void sendTokensAhead();
    QTimer tokensAheadTimer_;
    QJsonObject tokensAheadSent_;
    void pushHistory();
    static constexpr double kArmWithin = 30;
    static constexpr double kDisarmMargin = 5;
    int armDrops_ = 0;
    int armRefusals_ = 0;
    struct Armed {
        QString id;
        Track track;
        int index = -1;
        quint64 gen = 0;
        bool run = false;
        double start = 0;
        double endSent = -1;
        LevelInput level;
        QString copy;
    };
    Armed armed_;
    void armIfDue(double pos, const SkipBounds::Bounds& b, double dur);
    void sendArmedEnd(const SkipBounds::Bounds& b, double dur);
    void checkArmed();
    void disarm();
    bool gaplessOn() const { return audio_.gapless; }
    AudioSettings audio_;
    void applyAudioSettings();
    bool retireRateChange();
    void applyParametric();
    QString parametricError_;
    int prefetchedRate(int nextIndex) const;
    Track autoplayNext(bool loading = false, bool* fromList = nullptr) const;
    void logAdvance(const char* how, const Track& to, const char* why) const;
    void logSuggestions(const QString& seed, const char* from, double since) const;
    bool prefetchedFor(int nextIndex) const;
    bool runAhead() const;
    bool runIn_ = false;
    bool keepStart_ = false;
    void appendRadioTrackThen(std::function<void(bool)> cont);
    void startWatchtime(const QString& videoId, double duration);
    void reportPlay(const Track& t, const QJsonObject& res, double duration, bool samePlay);
    void flushWatchtime(double end = -1);
    void pingWatchtime();
    void onVideoWantedChanged();
    void requestVideo(const Track& t, bool incoming, const QString& copyKey, const QString& soundUrl = {});
    void requestPicture(const Track& t, bool incoming, const QString& sound, const QString& soundUrl, bool replacing = false);
    void attachPicture(const Track& t, bool incoming, const QJsonObject& answer, const QString& sound, bool replacing);
    void measurePicture(const Track& t, bool incoming, const QString& sound, const QString& soundUrl,
                        const QJsonObject& answer);
    void measuredPicture(const Track& t, bool incoming, const QString& sound, const QString& soundUrl, const QString& key);
    void onPictureChanged(const QString& songId);
    void askPicturesAgain(const std::function<bool(const Track&)>& of);
    QString artwork_;
    Track upcomingTrack(const QString& id);
    void mapAutoSync(const Track& t, const QString& key);
    bool trackFileKey(const QString& id, const QString& key) const;
    struct PicturePick { QString trackId, key; };
    PicturePick picturePick_;
    QHash<QString, QString> pictureKeys_;
    QHash<QString, int> pictureDelays_;
    QHash<QString, QString> pictureSongs_;
    QHash<QString, QString> pictureExtras_;
    struct Extras {
        enum class Phase { Idle, Entering, Inside, Leaving };
        quint64 play = 0;
        QString trackId, audio, deck;
        SyncMap map;
        double delay = 0;
        std::vector<SyncMap::Extra> stretches;
        std::vector<bool> done;
        int at = -1;
        Phase phase = Phase::Idle;
        DeckSpec song;
        bool repicture = false;
    };
    Extras extras_;
    bool insideExtras() const {
        return extras_.play == playGen_ && (extras_.phase == Extras::Phase::Inside || extras_.phase == Extras::Phase::Leaving);
    }
    void followExtras(double pos);
    void followInsideExtras(double pos);
    bool extrasHoldEnd(double pos) const;
    void extrasAudible(const QString& deck);
    void extrasFailed(const QString& deck);
    void leaveExtrasByLoad(double at, QString pick);
    QString preparedSound_;
    QSet<QString> measuring_;
    QSet<QString> measured_;
    struct MeasureJob { QString trackId; std::shared_ptr<std::atomic<bool>> cancel; };
    QList<MeasureJob> measureJobs_;
    QList<std::shared_ptr<std::atomic<bool>>> checkJobs_;
    bool offline_ = false;
    std::function<TrackVideo(const QString& id)> trackVideo_;
    QSet<QString> syncing_;
    void runAutoSync(const QString& id, const QString& audio, const QString& video, double duration);

    AudioEngine* engine_;
    SidecarService* sidecar_;
    PlayerState* state_;
    QueueModel* queue_;
    SuggestionsModel* suggestions_;
    SettingsStore* settings_;
    std::function<bool(const QString& action)> interceptOffer_;
    std::function<QVariantMap(const QString& id)> trackExtras_;
    std::function<bool(const QString& action)> interceptOccupied_;

    QString currentTrackId_;
    quint64 playGen_ = 0;
    struct HeldNames { quint64 gen = 0; bool open = false; QVariantMap fresh; };
    HeldNames heldNames_;
    bool holdsNames(const QString& id);
    void applyFresh(Track t, const QVariantMap& fresh);
    quint64 trackEventGen_ = 0;
    QVariantMap trackEventSent_;
    bool crossfadeHandling_ = false;
    bool crossfadeTriggered_ = false;

    QJsonObject prefetched_;
    bool prefetching_ = false;
    quint64 prefetchGen_ = 0;
    QString ranking_;
    QString ranking() const;
    QJsonObject videoPrefetched_;
    QHash<QString, QString> pluginVideoUrls_;
    void rememberPluginVideo(const Track& t, const QJsonObject& resolved);
    bool videoPrefetching_ = false;
    quint64 videoPrefetchSeq_ = 0;
    quint64 videoReaskGen_ = 0;
    quint64 videoRequestSeq_ = 0;
    QTimer videoGraceTimer_;

    void setFetching(bool& flag, bool v) {
        if (flag == v) return;
        flag = v;
        emit loadingMoreChanged();
    }

    QString suggestionsCursor_;
    QJsonObject relatedTrack_;
    void fetchRelated(const Track& t);
    void fetchRelated(const QJsonObject& track, const QJsonArray& chips = {}, const QString& chipsVideo = {});
    QJsonArray excludeIds() const;
    bool suggestionsFetching_ = false;
    quint64 suggestionsSeq_ = 0;

    QJsonArray chips_;
    QString chipsVideoId_;
    int chipIndex_ = -1;
    int chipAll_ = -1;
    int chipLoading_ = -1;
    bool chipHeld() const { return chipIndex_ >= 0 && chipIndex_ != chipAll_; }
    void releaseChip(bool refetch);
    void advanceChipList(const QString& videoId);

    QString mixPlaylistId_;
    QString mixCursor_;
    bool mixFetching_ = false;
    static constexpr int kMixTopUpBelow = 10;
    void topUpMixQueue(bool force = false);
    void topUpRadioQueue(bool force = false);
    void armRadioAfterMix();
    bool radioFetching_ = false;
    bool radioStarting_ = false;

    bool station_ = false;
    QString stationCursor_;
    int stationEmpty_ = 0;
    static constexpr int kStationEmptyCap = 3;
    quint64 stationGen_ = 0;
    QList<std::function<void(bool)>> stationWaiters_;
    void endStation();
    int stationRowsAhead() const;
    void serveStationWaiters();
    void stationBatchThen(std::function<void(bool)> then);

    double skipStart_ = 0, skipEnd_ = 0;
    QJsonArray sponsorSegments_;
    QString sponsorFor_;
    QVariantList sponsorMid_;
    double startApplied_ = -1;
    QElapsedTimer startSoughtAt_;
    bool startHeld_ = false;
    QString sponsorConfig_;
    QTimer endAt_;
    bool sponsorOn() const;
    QStringList sponsorCategories() const;
    void edgesChanged();
    bool fetchSponsor(const QString& videoId, std::function<void(const QJsonArray&)> done);
    void sponsorForCopy(const Track& t, const QJsonObject& res, quint64 gen);
    void moveTo(double seconds, bool cutFade);
    void leaveTrack(bool crossfade);
    double crossfadeOut();

    double pendingLoadSeek_ = -1;
    bool uiFrozen_ = false;


    QList<Track> playHistory_;

    QSet<int> shufflePlayed_;

    int pendingShuffle_ = -1;
    QString shuffleSkipped_;

    PlayCounter count_;
    Track playTrack_;
    double playAt_ = 0;
    double playDuration_ = 0;
    bool keepPlay_ = false;
    QTimer playProgress_;
    void beginPlay(const Track& t, const QString& copy);
    void endPlay();
    void countIfDue();
    QJsonObject playFields() const;
    bool sameSong(const Track& a, const Track& b) const;

    QTimer watchtimeTimer_;
    QString cpn_, watchtimeVideoId_;
    double lastReportedTime_ = 0, watchtimeDuration_ = 0;
    double watchtimeHeard_ = 0;
    QStringList playReported_;
};
