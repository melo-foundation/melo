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
#include <functional>
#include "Track.h"
#include "SkipBounds.h"

class AudioEngine;
class SidecarService;
class PlayerState;
class QueueModel;
class SuggestionsModel;
class SettingsStore;

// The playback brain. Owns all sequencing policy: queue advance, autoplay, radio, prefetch, crossfade
// triggers, silence skip, history, watchtime reporting. Engine + sidecar are dumb.
class PlaybackCoordinator : public QObject {
    Q_OBJECT
public:
    static constexpr int kVideoReleaseMs = 60000;   // video unwanted this long gives back its decks and decoders
    PlaybackCoordinator(AudioEngine* engine, SidecarService* sidecar, PlayerState* state,
                        QueueModel* queue, SuggestionsModel* suggestions, SettingsStore* settings,
                        QObject* parent = nullptr);

    // --- QML command surface ---
    Q_INVOKABLE void playTrackData(const QJsonObject& track);   // single track: queue reset
    // new title, artist or art for the track that is playing (a metadata
    // edit): shown at once, playback untouched; ignored for any other id
    Q_INVOKABLE void refreshTrack(const QVariantMap& fresh);
    Q_INVOKABLE void playQueue(const QJsonArray& tracks, int startIndex);
    Q_INVOKABLE void next();                                    // honours crossfadeOnSkip
    Q_INVOKABLE void previous();                                // falls back to history
    Q_INVOKABLE void togglePlay();
    Q_INVOKABLE void stop();                                    // offer("stop") then stopBuiltin
    // where Stop and Previous return to: the playing track's first audible moment
    Q_INVOKABLE double trackStart() const { return bounds().start; }
    void setVideoReleaseMs(int ms) { videoGraceTimer_.setInterval(ms); }   // tests
    // The answer to PlayerState.failCause: "retry" resolves the same track
    // again past the sidecar's remembered wall, "skip" plays the next,
    // "browser" switches playback cookies to the browser's and retries,
    // "update" pulls the nightly yt-dlp and retries; "dismiss" only closes it. Retry also works with no failure showing.
    Q_INVOKABLE void answerFailure(const QString& action);
    // the last failure's details, for a report
    Q_INVOKABLE QVariantMap lastFailure() const { return lastFailure_; }
    void setInterceptOffer(std::function<bool(const QString& action)> fn);
    // extra fields for plugins' trackChanged, by track id (the library's album)
    void setTrackExtras(std::function<QVariantMap(const QString& id)> fn) { trackExtras_ = std::move(fn); }
    void setInterceptOccupied(std::function<bool(const QString& action)> fn);
    // a track's own video file: linked or downloaded, played in place of YouTube's (LibraryStore)
    struct TrackVideo { QString path; double offsetSeconds = 0; bool linked = false; QString audioUrl; };
    void setTrackVideo(std::function<TrackVideo(const QString& id)> fn) { trackVideo_ = std::move(fn); }
    // a track's video file came, went or changed: the playing picture follows, the prepared one is dropped
    void videoSourceChanged(const QString& id);
    // the linked video's audio delay from its own sound; answers with videoSyncDone
    Q_INVOKABLE void autoSyncVideo(const QString& id);
    void playBuiltin();
    void pauseBuiltin();
    void stopBuiltin();                                         // pauseBuiltin + seek(0)
    void nextBuiltin();
    void previousBuiltin();
    Q_INVOKABLE void seek(double seconds);
    // past a range inside the track: a crossfade under way carries on
    Q_INVOKABLE void skipTo(double seconds);
    Q_INVOKABLE void setVolume(double v);
    Q_INVOKABLE void setBalance(double v);                      // -1 left .. 0 centre .. +1 right
    // 10-band EQ: live band updates from the EQ window; disabled = flat
    Q_INVOKABLE void setEqBand(int band, double db);
    Q_INVOKABLE void applyEqConfig(const QVariantMap& eq);
    // Read back from the engine, in dB — not a second copy. Every writer above
    // lands in the engine, so a reader (the EQ window, a plugin) consults this
    // instead of remembering what it last wrote.
    Q_INVOKABLE QVariantList eqBands() const;
    Q_INVOKABLE double preamp() const;                          // dB
    Q_INVOKABLE void setPreamp(double db);                      // -12..+12 dB
    // uiFrozen: during an interactive window resize, tick-driven UI
    // (position/duration) freezes so the scene is static; playback continues.
    // Q_INVOKABLE so QML engages it at press on melo's own resize MouseAreas;
    // KWin's start report is a DBus round-trip late and lets one tick through.
    // Anything self-animating binds to it too (ScrollText).
    // queueLoading: a page is in flight; the queue panel shows a spinner under
    // the last row.
    Q_PROPERTY(bool queueLoading READ queueLoading NOTIFY loadingMoreChanged)
    Q_PROPERTY(bool suggestionsLoading READ suggestionsLoading NOTIFY loadingMoreChanged)
    // radioStarting: a radio's first list is in flight; the queue panel shows its skeleton
    Q_PROPERTY(bool radioStarting READ radioStarting NOTIFY loadingMoreChanged)
    Q_PROPERTY(bool uiFrozen READ uiFrozen NOTIFY uiFrozenChanged)
    bool uiFrozen() const { return uiFrozen_; }
    Q_INVOKABLE void setUiFrozen(bool frozen) {
        if (uiFrozen_ == frozen) return;
        uiFrozen_ = frozen;
        emit uiFrozenChanged();
    }
    Q_INVOKABLE void jumpQueue(int index);
    Q_INVOKABLE void addToQueue(const QJsonArray& tracks);
    Q_INVOKABLE void playNext(const QJsonArray& tracks);        // after the playing row
    Q_INVOKABLE void removeFromQueue(int index);
    Q_INVOKABLE void reorderQueue(int from, int to);
    Q_INVOKABLE void shuffleQueue();
    Q_INVOKABLE void clearQueue();
    // Scrolling the queue panel to the end pulls the next page immediately,
    // rather than waiting for playback to drop below the top-up threshold.
    Q_INVOKABLE void loadMoreQueue();
    Q_INVOKABLE bool queueHasMore() const;   // defined in .cpp: PlayerState is incomplete here
    // The related list is paged too: scrolling the suggestions tab to the end
    // pulls the next page from the token the last one ended on.
    Q_INVOKABLE void loadMoreSuggestions();
    Q_INVOKABLE bool suggestionsHaveMore() const { return !suggestionsCursor_.isEmpty(); }
    bool queueLoading() const { return mixFetching_ || radioFetching_; }
    bool suggestionsLoading() const { return suggestionsFetching_; }
    bool radioStarting() const { return radioStarting_; }
    Q_INVOKABLE void playSuggestion(int index);                 // clears radio

    // YouTube Music's Up next chips over the Suggestions tab: [{label}], the
    // chosen one and the one whose list is loading (-1 when none). A chip
    // other than the one YouTube marks selected (All) keeps feeding autoplay
    // from its list as tracks advance, until another chip or a new play.
    Q_PROPERTY(QVariantList suggestionChips READ suggestionChips NOTIFY suggestionChipsChanged)
    Q_PROPERTY(int suggestionChip READ suggestionChip NOTIFY suggestionChipsChanged)
    Q_PROPERTY(int suggestionChipLoading READ suggestionChipLoading NOTIFY suggestionChipsChanged)
    QVariantList suggestionChips() const;
    int suggestionChip() const { return chipIndex_; }
    int suggestionChipLoading() const { return chipLoading_; }
    Q_INVOKABLE void pickSuggestionChip(int index);
    // a chip's yt/getChipNext answer; public for tests
    void adoptChipList(const QJsonObject& result);
    // chips as yt/getNext sends them, for the track `videoId`; public for tests
    void setSuggestionChips(const QJsonArray& chips, const QString& videoId);
    Q_INVOKABLE void startRadio(const QString& videoId);
    Q_INVOKABLE void startRadioPlaylist(const QString& playlistId, int startIndex = -1,
                                        const QString& seedId = {});

    // Song radio opens with the song it was started from. YouTube's mix
    // usually leads with the seed but not always, and otherwise the queue
    // would open on another track. Pure list surgery, so it is testable on
    // its own.
    static void seedFirst(QList<Track>& q, int& start,
                          const QString& seedId, const Track& fallback);
    // Mix played from a list view: the queue comes from the rows on screen
    // (which may be paginated well past the first page) while radio autoplay
    // stays armed. startRadioPlaylist fetches its own short list, which would
    // not reach row 50 of a paged mix.
    Q_INVOKABLE void playMixAt(const QJsonArray& tracks, int startIndex,
                               const QString& playlistId, const QString& cursor);

    // Which queue index plays after the current one, or -1 if nothing follows.
    // advance(), next() and requestPrefetch() all ask it, so prefetch resolves
    // the track the advance will pick. honorRepeatOne: end-of-track honours
    // repeat-one, a manual next does not. Not Q_INVOKABLE, so the plugin bridge
    // cannot draw from the shuffle pool.
    int upcomingIndex(bool honorRepeatOne);

    // SponsorBlock's ranges inside the playing track, [{start, end, category}];
    // a range at either edge moves the track's start or end instead
    Q_PROPERTY(QVariantList sponsorRanges READ sponsorRanges NOTIFY sponsorRangesChanged)
    QVariantList sponsorRanges() const { return sponsorMid_; }
    // where the playing track starts and ends; public for tests
    SkipBounds::Bounds bounds(double duration = -1) const;
    // detectSilence's and SponsorBlock's answers for the playing track; public for tests
    void adoptSilence(double start, double end);
    void adoptSponsor(const QJsonArray& segments);

signals:
    void sponsorRangesChanged();
    void loadingMoreChanged();
    void suggestionChipsChanged();
    void uiFrozenChanged();
    // Any change to the EQ curve or the preamp, whoever made it. Without this a
    // reader has to poll: a QML binding on eqBands() would latch the value it
    // first saw and never notice melo's EQ window or a plugin moving a slider.
    void eqChanged();
    // MPRIS Seeked. The spec requires it for a position change the client did
    // not ask for, which melo's own scrub is from a remote's point of view;
    // without it a controller shows the pre-scrub position until the next
    // track. Seconds; MprisService converts.
    void seeked(double seconds);
    // radio/start failed; `reason` is the sidecar's line, for the log and a report
    void radioFailed(const QString& reason);
    // autoSyncVideo's answer: the delay found, or why there is none ("no audio", "no match", ...)
    void videoSyncDone(const QString& id, bool ok, int ms, const QString& error);

private:
    enum class PlayIntent { UserSelect, Advance };
    bool offer(const QString& action);
    void beginAudio(PlayIntent intent);                         // after loadTrack/crossfadeTo
    void playOrPauseBuiltin();
    // play or pause while a track loads: the crossfade's outgoing deck follows, and the loading track starts in that state
    bool loadPaused_ = false;
    void holdLoad(bool paused);
    // Next or Previous gave up a load with nothing to play: the outgoing deck goes, Play starts the named track
    void dropOutgoing();
    // fresh: the sidecar resolves again even if this track met the bot wall a moment ago
    void playTrack(const Track& t, int forceCrossfade = -1,
                   PlayIntent intent = PlayIntent::Advance, bool fresh = false);   // -1 auto, 0 no, 1 yes
    // The playing track's resolve failed for good: nothing plays and the
    // failure waits for an answer. code 0: the resolve answered ok:false.
    void failPlay(const Track& t, int code, const QString& reason);
    QString prefetchFailedId_;   // a prefetch that failed is not asked again for this track
    void onStreamResolved(const Track& t, quint64 gen, const QJsonObject& res, bool wantCrossfade,
                          PlayIntent intent);
    // keepInfo: the same track asked again; its info stays up meanwhile
    void fetchSuggestions(const QString& videoId, bool keepInfo = false);
    void onPositionTick(double pos, double dur);                // crossfade/skipEnd/prefetch triggers
    int streamErrorStreak_ = 0;     // consecutive pipeline errors (cap 3)
    QString errorRetryId_;          // track already given its one fresh-resolve retry
    void onTrackEnded();
    // the engine's end of a track: a dropped connection if the relay said the stream failed
    void onEngineEnded();
    void streamLost(double at);
    // every mid-track failure says this; the position goes to the log and to Retry
    static QString playbackProblem() { return QStringLiteral("There was a problem with playback."); }
    // the playing deck's stream and whether the relay gave up on it
    QString streamUrl_;
    bool streamDropped_ = false;
    qint64 droppedAt_ = -1;         // the byte the relay gave up at
    void setStreamUrl(const QString& url) { streamUrl_ = url; streamDropped_ = false; droppedAt_ = -1; }
    QString lastPipelineError_;
    QVariantMap lastFailure_;
    // an end short of the listed length waits this long for the relay's word
    QTimer endHold_;
    double endHoldAt_ = 0;
    // a stream that stopped mid-track: the network failure, resumable where it stopped
    double resumeAt_ = -1;
    QString resumeId_;
    // the queue ran out: play starts the last track again rather than toggling a finished deck
    bool queueEnded_ = false;
    void advance(bool viaCrossfade);                            // shared next-target logic

    int drawShuffleIndex();
    // Start a fresh lap. Call it AFTER the mutation that renumbered the rows,
    // never before: it rebuilds from what is true now, which includes marking
    // the row that is playing.
    void resetShufflePool();
    void requestPrefetch();
    // the playing track and what follows it, for the sidecar to mint PO tokens ahead
    void sendTokensAhead();
    QTimer tokensAheadTimer_;
    QJsonObject tokensAheadSent_;
    void pushHistory();                                         // last 5
    void appendRadioTrackThen(std::function<void(bool)> cont);
    void startWatchtime(const QString& videoId, double duration);
    void flushWatchtime();
    void onVideoWantedChanged();
    void requestVideo(const Track& t, bool incoming);   // yt/getVideoStream, then attach
    std::function<TrackVideo(const QString& id)> trackVideo_;
    QSet<QString> syncing_;   // tracks with an auto sync running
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

    // guards
    QString currentTrackId_;
    Track autoplayNext() const;   // the autoplay row, never the playing track
    quint64 playGen_ = 0;
    quint64 trackEventGen_ = 0;     // the play the last plugin trackChanged was for
    QVariantMap trackEventSent_;    // that event's track, less its duration
    bool crossfadeHandling_ = false;
    bool crossfadeTriggered_ = false;

    // prefetch
    QJsonObject prefetched_;      // {videoId, url, title, channel, duration, thumbnail, skipStart, skipEnd}
    bool prefetching_ = false;
    QJsonObject videoPrefetched_;   // {videoId}
    // a plugin track's picture: the url its resolveStream gave with video: true, by track id
    QHash<QString, QString> pluginVideoUrls_;
    void rememberPluginVideo(const Track& t, const QJsonObject& resolved);
    bool videoPrefetching_ = false;
    quint64 videoPrefetchSeq_ = 0;  // the latest next-track video request
    quint64 videoReaskGen_ = 0;     // the play whose lost picture was asked for again
    quint64 videoRequestSeq_ = 0;   // the latest current-track video request
    QTimer videoGraceTimer_;   // unwanted decks are dropped when it fires

    // Paged mix continuation. The queue is topped up from the SAME list source
    // the view paged through, well before playback reaches the end — otherwise
    // an "infinite" mix visibly drains and only extends one track at a time
    // once already exhausted. Radio is armed only after the list runs dry.
    void setFetching(bool& flag, bool v) {
        if (flag == v) return;
        flag = v;
        emit loadingMoreChanged();
    }

    QString suggestionsCursor_;   // yt/nextContinuation token, "" when exhausted
    bool suggestionsFetching_ = false;
    quint64 suggestionsSeq_ = 0;  // the latest list asked for; older answers are dropped

    QJsonArray chips_;            // {label, selected, playlistId, params}
    QString chipsVideoId_;        // the track the chips belong to
    int chipIndex_ = -1;
    int chipAll_ = -1;            // the chip YouTube marks selected
    int chipLoading_ = -1;
    bool chipHeld() const { return chipIndex_ >= 0 && chipIndex_ != chipAll_; }
    // a new play: back to All; refetch: ask the current track's suggestions now
    void releaseChip(bool refetch);
    // a held chip's list after `videoId` starts: what played is gone, more is fetched when short
    void advanceChipList(const QString& videoId);

    QString mixPlaylistId_;
    QString mixCursor_;
    bool mixFetching_ = false;
    static constexpr int kMixTopUpBelow = 10;   // keep at least this many ahead
    void topUpMixQueue(bool force = false);
    void topUpRadioQueue(bool force = false);
    void armRadioAfterMix();
    bool radioFetching_ = false;
    bool radioStarting_ = false;

    // silence and SponsorBlock: the track's edges
    double skipStart_ = 0, skipEnd_ = 0;
    QJsonArray sponsorSegments_;     // the playing track's, every category
    QVariantList sponsorMid_;
    double startApplied_ = -1;       // the start last sought to
    QElapsedTimer startSoughtAt_;
    bool startHeld_ = false;         // the listener's scrub outranks the start
    QString sponsorConfig_;          // on/off and categories, to notice a change
    QTimer endAt_;                   // an early end lands between ticks
    bool sponsorOn() const;
    QStringList sponsorCategories() const;
    // the edges changed: a start found late is sought to, the mid ranges are published
    void edgesChanged();
    // false: nothing asked (off, or not a YouTube video)
    bool fetchSponsor(const Track& t, std::function<void(const QJsonArray&)> done);
    void moveTo(double seconds, bool cutFade);
    // the track's music is over: crossfade to the next or end it
    void leaveTrack(bool crossfade);
    double crossfadeOut();

    // scrub made while the track was still loading; applied on first tick
    double pendingLoadSeek_ = -1;
    bool uiFrozen_ = false;   // interactive resize in progress


    // history
    QList<Track> playHistory_;

    // Shuffle's not-yet-played pool, as the complement of these queue indices
    // (indices, since a queue can hold one track twice). Every structural queue
    // edit clears it (resetShufflePool() call sites). Rows are marked only when
    // they become current, so upcomingIndex() never consumes a slot; under
    // repeat=all drawShuffleIndex() refills an exhausted pool, so a prefetch
    // can start the new lap.
    QSet<int> shufflePlayed_;

    // The shuffle draw, held until the row is played so prefetch and advance
    // agree. Dropped when the queue moves or is renumbered under it; consumed
    // by the currentIndexChanged the play emits.
    int pendingShuffle_ = -1;

    // watchtime
    QTimer watchtimeTimer_;
    QString cpn_, watchtimeVideoId_;
    double lastReportedTime_ = 0, watchtimeDuration_ = 0;
};
