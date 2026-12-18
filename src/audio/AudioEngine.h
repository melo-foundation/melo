#pragma once
#include <gst/gst.h>
#include <gst/app/gstappsink.h>
#include "DeckSpec.h"
#include "OutputLead.h"
#include "ParametricEq.h"
#include "SignalPath.h"
#include "SoundServer.h"
#include "SyncMap.h"
#include "VideoFrameSource.h"
#include <QHash>
#include <QObject>
#include <QSet>
#include <QString>
#include <QStringList>
#include <QThreadPool>
#include <QTimer>
#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <vector>

class PcmQueue;
class SourceDeck;
class VideoDeck;

inline double dbToLinearGain(double db) { return std::pow(10.0, db / 20.0); }

class PipeWireVolume;
class AudioEngine : public QObject, public VideoFrameSource {
    Q_OBJECT
public:
    explicit AudioEngine(PcmQueue& vizQueue, QObject* parent = nullptr);
    ~AudioEngine() override;

    void seekTo(double seconds, bool cutFade = true);
    void seekToStart(double seconds);
    void endMeasure();
    void loadTrack(const QString& pathOrUri, const QString& trackId = {}, double startAt = 0);
    void loadTrack(const DeckSpec& spec, bool startIsStart = true);
    void crossfadeTo(const QString& pathOrUri, double seconds, const QString& trackId = {}, double startAt = 0);
    void crossfadeTo(const DeckSpec& spec, double seconds);
    bool switchCopy(const DeckSpec& spec, double offset, double seconds);
    bool crossfading() const { return incoming_ != nullptr; }
    struct SwitchPlan { double start = -1; bool asap = false; std::optional<SyncMap> picture; };
    bool switchCopy(const DeckSpec& spec, double offset, double seconds, const SwitchPlan& plan);
    void cancelCopySwitch() { dropSwitch(); }
    bool switchingCopy() const { return switchDeck_ || resumeSwitch_ || (incoming_ && incoming_.get() == switchedIn_); }
    std::optional<double> switchSoundOffset() const { return switchLinear_ ? std::optional<double>(switchOffset_) : std::nullopt; }
    bool copySwitchHeld() const {
        return switchDeck_ && switchPhase_ != Placing::Loading && switchPhase_ != Placing::Holding;
    }
    bool copyPlaced() const {
        return switchDeck_ && (switchPhase_ == Placing::Joined || (switchCut_ && switchPhase_ == Placing::Placed));
    }
    double takeErrorPosition() { return std::exchange(errorAt_, -1.0); }
    void setTargetRate(int rate);
    int targetRate() const { return targetRate_; }
    int outputRate() const { return outputRate_; }
    int rateFor(int sourceRate) const;
    bool rateChangeFor(int sourceRate) const { return rateFor(sourceRate) != outputRate_; }
    bool rateMayChange() const;
    void setDeviceReader(std::function<QString(GstElement*)> read) { deviceOf_ = std::move(read); }
    void setServerReader(std::function<ServerReading()> read) { serverOf_ = std::move(read); }
    void forgetDeviceRates() { sinkRates_.clear(); fallbackRate_ = 0; fixedRate_ = -1; }
    void readPathNow() { deviceStale_ = true; schedulePath(); }
    SourceFormat currentSourceFormat() const;
    bool neutral() const;
    bool bitPerfect() const;
    bool outputExact() const;
    void setExclusive(bool on);
    bool exclusive() const;
    SignalPath signalPath() const { return path_; }
    void setCurrentGainDb(double db, double rampSeconds = 0.1);
    double currentGainDb() const;
    struct Metered { double lufs, peak, seconds; QString copy; };
    std::optional<Metered> currentLoudness() const;
    void setCurrentEndAt(double seconds, const QString& trackId = {});
    bool armNext(const DeckSpec& spec);
    void disarmNext();
    bool nextArmed() const;
    void stop(bool keepPreparedVideo = false);
    bool raiseStart(double seconds, bool start = true);
    void listenHead(const QString& path, double seconds, double from, std::function<void(bool ok, double start)> done);
    void finishListening();
    void measureAhead(const QString& url, double duration, std::function<void(double lufs, double peak)> done);
    void cancelMeasure();

    void setPaused(bool paused);
    bool paused() const { return paused_; }
    bool hasDeck() const { return current_ || incoming_; }
    void finishFadeNow();
    void setMasterVolume(double v);
    double masterVolume() const { return std::cbrt(masterGain_); }
    double masterGain() const { return masterGain_; }
    void setEqBand(int band, double db);
    std::array<double, 10> eqBands() const { return eqBands_; }
    void setPreamp(double db);
    void setParametric(const PeqPreset& preset, bool on);
    QString parametricName() const { return parametricOn_ ? parametric_.name : QString(); }
    void setCrossfeed(int level);
    int crossfeed() const { return crossfeed_; }
    double preamp() const { return preampDb_; }
    std::array<double, 10> eqBandGains() const;
    double preampLinearGain() const;
    bool pipelinePlaying() const;
    GstElement* audibleSink() const { return audibleSink_; }
    bool useOutput(GstElement* sink);
    bool outputSwapPending() const { return swapProbe_ != 0; }
    GstElement* outputDevice() const { return audibleReal_; }
    GstElement* makeOutputSink(GstElement* device) const;
    void setBalance(double v);
    double position() const;
    double mixerPositionSeconds() const;
    double duration() const;
    void setSeekTimeoutMs(double ms) { seekTimeoutMs_ = ms; }
    bool seekPending() const;

    void setVideoWanted(bool on);
    void dropVideoDecksIfUnwanted();
    QStringList videoCodecs() const { return videoCodecs_; }
    void setVideoPlanar(bool on) { videoPlanar_ = on; }
    void setMuxedVideo(const QString& url);
    bool videoFromAudioDeck() const;
    uint64_t muxedFramesIn() const;
    void attachVideo(const QString& url, bool incoming, const QString& trackId, double offsetSeconds = 0);
    void attachVideo(const QString& url, bool incoming, const QString& trackId, const SyncMap& map);
    void setVideoOffset(const QString& trackId, double seconds);
    void setVideoMap(const QString& trackId, const SyncMap& map);
    void shiftVideoMap(const QString& trackId, double deltaSeconds);
    void changeVideoDelay(const QString& trackId, int ms, int previousMs);
    SyncMap videoMap() const;
    SyncMap videoMapOf(const QString& trackId) const;
    QString videoDeckName() const;
    static constexpr double kCutDissolve = 0.4;
    void discardPendingVideo();
    void setPreparedVideoTimeoutMs(double ms) { preparedVideoTimeoutMs_ = ms; }
    void dropVideoDecks(bool keepPrepared = false);
    bool hasVideoDeck() const;
    void dropFailedVideoDecks();
    double fadeProgress() const;
    VideoView videoView() override;
    double outputLatencySeconds() const;
    OutputLead measureOutputLead();
    void setVideoSyncMs(int ms) { videoSyncMs_ = ms; }
    double videoLeadSeconds() const { return outputLatencySeconds() + videoSyncMs_ / 1000.0; }
    double videoPositionFor(double audioSeconds, double offsetSeconds = 0) const;
    std::optional<double> videoPositionFor(double audioSeconds, const SyncMap& map) const;

    void setLiveUrl(const QString& url) {
        if (url.isEmpty() || liveUrls_.contains(url)) return;
        liveUrls_.append(url);
        while (liveUrls_.size() > 16) liveUrls_.removeFirst();
    }

signals:
    void positionTick(double seconds, double duration);
    void trackEnded();
    void joined(const QString& trackId);
    void pipelineError(const QString& message);
    void videoChanged();
    void seeked();
    void videoLost(const QString& trackId);
    void volumeChangedOutside(double volume);
    void loudnessMeasured(const QString& trackId, double lufs, double peak, const QString& copy, double seconds, bool whole);
    void signalPathChanged();
    void copyAudible(const QString& trackId, const QString& copy);
    void copySwitchFailed(const QString& trackId, const QString& copy, const QString& message);
    void copySwitchDropped(const QString& trackId, const QString& copy, double offset);

private:
    QStringList liveUrls_;
    static GstFlowReturn onNewSample(GstAppSink* sink, gpointer user);
    void buildPipeline();
    void watchSink();
    void logSink();
    void swapSink();
    void installSink(GstElement* upstream, GstElement* next);
    GstElement* makeDefaultSink() const;
    void connectVolumeNotify();
    void finishOutputSwap();
    static void markSwapReady(AudioEngine* e);
    bool fromSink(GstObject* src) const;
    enum class DefaultSink { Platform, Fake, Auto };
    DefaultSink defaultSink_ = DefaultSink::Auto;
    GstElement* pendingSink_ = nullptr;
    GstPad* swapPad_ = nullptr;
    gulong swapProbe_ = 0, idleProbe_ = 0;
    std::atomic<bool> swapReady_{false}, idleFired_{false};
    std::string sinkLogged_;
    QSet<QByteArray> failedSinks_;
    bool sinkStarted_ = false;
    bool swapSinkPending_ = false;
    std::unique_ptr<SourceDeck> makeDeck(const QString& pathOrUri, bool deferLink, const QString& trackId, const QString& copy);
    bool sinkTakesRate(int rate) const;
    mutable QHash<int, bool> sinkRates_;
    int fallbackRate() const;
    mutable int fallbackRate_ = 0;
    int fixedSinkRate() const;
    mutable int fixedRate_ = -1;
    ServerReading server() const;
    std::function<ServerReading()> serverOf_;
    GstElement* devicePin_ = nullptr;
    bool exclusive_ = false;
    bool softMaster() const { return sinkVol_ && sinkVol_ != audibleReal_; }
    void setOutputRate(int rate);
    std::function<QString(GstElement*)> deviceOf_;
    void readDevice(GstElement* sink);
    QThreadPool deviceReads_;
    mutable std::mutex deviceMutex_;
    QString device_;
    GstElement* deviceSink_ = nullptr;
    unsigned deviceGen_ = 0, deviceSinkGen_ = 0;
    bool deviceBusy_ = false;
    bool deviceHeld_ = false;
    void holdDeviceReads(bool hold);
    bool deviceStale_ = true;
    double copyHeardPosition();
    double copyCutAt_ = -1, copyCutDuration_ = -1;
    bool copyCutting_ = false;
    bool copyCutHeld() const;
    void loadAt(const DeckSpec& spec, int rate, bool startIsStart = true, std::unique_ptr<SourceDeck> loaded = {});
    bool tailDrained() const;
    std::optional<DeckSpec> drainLoad_;
    struct PendingListen { QString path; double seconds = 0, from = 0; std::function<void(bool, double)> done; };
    std::optional<PendingListen> drainListen_;
    double drainEndAt_ = -1;
    bool drainStartIsStart_ = true;
    double drainStartMs_ = 0;
    QTimer drainTimer_;
    std::atomic<guint64> mixOutEnd_{0}, sinkInEnd_{0}, sinkInDur_{0};
    std::atomic<double> sinkInMs_{-1};
    int targetRate_ = 0;
    int outputRate_ = 48000;
    GstElement* mixCaps_ = nullptr;
    void followNeutral() {
        ditherNone_.store(neutralSettings() && (masterGain_ == 1.0 || !softMaster()));
        notePathChange();
    }
    SignalPath readPath() const;
public:
    struct PathReadings {
        bool playing = false, waiting = false;
        int sourceRate = 0;
        bool sinkCaps = false;
        int sinkRate = 0, outputRate = 0;
        bool exactSink = false;
        bool pipeWire = false;
        int graphRate = 0, deviceRate = 0;
        bool freshReading = true;
    };
    static bool pathPending(const PathReadings& r);
private:
    PathReadings pathReadings(const SignalPath& p) const;
    void schedulePath() { if (!pathTimer_.isActive()) pathTimer_.start(); }
    void notePathChange() { pathHeldMs_ = -1; schedulePath(); }
    void noteOutputChange();
    void settlePath();
    void pathFromStream(bool format);
    bool stagesExact() const;
    QTimer pathTimer_;
    SignalPath path_;
    bool forcePath_ = false;
    double pathHeldMs_ = -1;
    unsigned pwReadingAt_ = 0;
    bool pwReadingWanted_ = false;
    bool neutralSettings() const;
    QTimer gainWatch_;
    bool gainSettledTick_ = false;
    bool stagesSettled() const;
    bool stagesSettled(GstClockTime end) const;
    void watchDither(GstElement* conv);
    bool ditherNone(GstClockTime end);
    void noteSource(const SourceDeck* deck);
    std::atomic<bool> ditherNone_{true};
    std::atomic<int> sourceDepth_{0}, sourceRate_{0}, nextDepth_{0}, nextRate_{0};
    std::atomic<guint64> nextFrom_{GST_CLOCK_TIME_NONE};
    std::atomic<int> mixRate_{48000}, deviceDepth_{0}, deviceRate_{0};
    std::atomic<const SourceDeck*> formatOwner_{nullptr};
    bool deviceHolds(const SourceFormat& f) const;
    void onFadeTick();
    void seekToDecks(double seconds, bool cutFade, bool start = false);
    void seekDecks(double seconds, bool cutFade, bool start);
    void reportEnded(SourceDeck* d);

    PcmQueue&   vizQueue_;
    GstElement* pipeline_ = nullptr;
    GstElement* mixer_    = nullptr;
    GstElement* preampEl_ = nullptr;
    GstElement* eq_       = nullptr;
    GstElement* peq_      = nullptr;
    GstElement* xfeed_    = nullptr;
    GstElement* pan_      = nullptr;
    GstElement* vizVol_   = nullptr;
    GstElement* sinkVol_  = nullptr;
    std::unique_ptr<class VolumeRamp> softRamp_;
    void onOutsideVolume(double gain);
    std::vector<std::pair<double, qint64>> sentGains_;
    double masterGain_ = 1.0;
    void cutTail();
    void clearSinkBuffer();
    bool currentEnded_ = false;
    std::atomic<bool> tailCut_{false};
    std::atomic<guint64> tailCutFrom_{GST_CLOCK_TIME_NONE};
    std::atomic<bool> tailCutSkip_{false};
    GstElement* appsink_  = nullptr;

    bool messageIsFromCurrentDeck(GstObject* src) const;
    void onBusMessage(GstMessage* msg);
    void handleBusError(GstObject* src, const QString& message);
    void dropIncoming();
    double seekTimeoutMs_ = 10000;
    void watchStuckSeeks();
    void replaceStuckDeck(bool isIncoming);
    void reportStalled(SourceDeck* d, double waitedMs);
    void forgetReplacement();
    SourceDeck* replacing_ = nullptr;
    SourceDeck* replacement_ = nullptr;
    SourceDeck* stallReported_ = nullptr;
    double replaceStartedMs_ = 0;
    double replaceDuration_ = -1;

    std::unique_ptr<SourceDeck> switchDeck_;
    DeckSpec switchSpec_;
    double switchOffset_ = 0, switchFade_ = 0;
    SwitchPlan switchPlan_;
    double switchMadeMs_ = 0, switchSeekMs_ = -1;
    double switchLeadS_ = 0;
    double switchStart_ = -1;
    double switchDeadlineMs_ = -1;
    int switchSeeks_ = 0;
    bool switchCut_ = false;
    bool switchLinear_ = false;
    enum class Placing { Loading, Holding, Comparing, Asking, Placed, Joined } switchPhase_ = Placing::Loading;
    int64_t switchJoinNs_ = -1;
    quint64 switchSeq_ = 0;
    struct SwitchResume { DeckSpec spec; double offset = 0, fade = 0; };
    std::optional<SwitchResume> resumeSwitch_;
    const SourceDeck* switchedIn_ = nullptr;
    double switchShift_ = 0;
    mutable double switchFloor_ = -1;
    double errorAt_ = -1;
    struct Alive { std::mutex m; AudioEngine* engine = nullptr; };
    std::shared_ptr<Alive> alive_ = std::make_shared<Alive>();
    struct Ahead { std::atomic<bool> stop{false}, finished{false}; std::thread worker; };
    std::shared_ptr<Ahead> ahead_;
    std::vector<std::shared_ptr<Ahead>> aheads_;
    QTimer switchTimer_;
    void firstSwitchBuffer(SourceDeck* raw);
    void seekSwitch();
    void tickSwitch();
    bool missSwitch(double behind, const char* what);
    void compareSwitch();
    void joinSwitch(int64_t atNs, double oldAt);
    void promoteSwitch();
    void cutToSwitch();
    void dropSwitch();
    void failSwitch(const QString& message);
    void abandonSwitch(const QString& message);

    std::unique_ptr<SourceDeck> current_;
    std::unique_ptr<SourceDeck> incoming_;
    double pendingIncomingSeek_ = -1;
    bool pendingIncomingStart_ = false;
    bool incomingFading_ = false;
    double currentStartAt_ = 0;
    bool startMuted_ = false;
    bool currentStartIsStart_ = true;
    std::shared_ptr<std::atomic<bool>> currentHeard_;
    std::vector<std::unique_ptr<SourceDeck>> retiring_;
    mutable std::mutex armMutex_;
    std::unique_ptr<SourceDeck> armed_;
    const SourceDeck* armedAfter_ = nullptr;
    bool armedJoined_ = false;
    std::optional<DeckSpec> armWaiting_;
    void buildArmed(const DeckSpec& spec);
    QString armedTrack_;
    double armedGainDb_ = 0;
    bool joinOnEos(SourceDeck* ending);
    void settleJoin();
    void dropArmed();
    void adoptJoined(std::unique_ptr<SourceDeck> next);

    QTimer posTimer_;
    void watchStall(double pos);
    void logStall() const;
    double stallPos_ = -1;
    int stallTicks_ = 0;
    QTimer fadeTimer_;
    double fadeSeconds_ = 0;
    double fadeInDoneMs_ = -1;
    bool fadeFrozen_ = false;
    double currentGainDb_ = 0, incomingGainDb_ = 0;
    bool pipelineErrored_ = false;
    std::atomic<bool> mixerEnded_{false};
    bool paused_ = false;
    std::array<double, 10> eqBands_ = {0,0,0,0,0,0,0,0,0,0};
    PeqPreset parametric_;
    bool parametricOn_ = false;
    int crossfeed_ = 0;
    bool parametricActive() const { return parametricOn_ && (!parametric_.bands.isEmpty() || parametric_.preampDb != 0); }
    double preampDb_ = 0.0;
    double balance_ = 0.0;

    std::unique_ptr<VideoDeck> makeVideoDeck(const QString& url);
    std::unique_ptr<VideoDeck> videoCurrent_;
    std::unique_ptr<VideoDeck> videoIncoming_;
    std::unique_ptr<VideoDeck> videoPending_;
    std::shared_ptr<const VideoPixels> lastMainPixels_;
    QString currentTrack_, incomingTrack_, videoPendingTrack_, lastMainTrack_;
    bool dissolveOutgoing_ = false;
    double dissolveFrom_ = -1;
    void promoteIncoming();
    void prepareVideo(const QString& url, const QString& trackId, const SyncMap& map, double startAt);
    struct CutDeck { std::unique_ptr<VideoDeck> deck; std::string owner; SyncMap::Cut cut{}; };
    CutDeck cutDeck_;
    std::shared_ptr<const VideoPixels> cutStill_;
    double cutMixFrom_ = -1;
    void dissolveCut(VideoView& v, VideoDeck* owner, double audioSeconds);
    struct CutFallback { std::string owner; std::shared_ptr<const VideoPixels> held; double from = -1; };
    CutFallback cutFallback_;
    void blendFallback(VideoView& v, const VideoDeck* owner, const VideoFrame& shown, double audioSeconds);
    std::string failedCutOwner_;
    SyncMap::Cut failedCut_{};
    std::string cutClockOwner_;
    double cutClockT_ = 0;
    void dropCutDeck();
    void setOwnerMap(VideoDeck* v, const SyncMap& map);
    void keepCutDeckThrough(double audioSeconds);
    std::optional<SyncMap::Cut> upcomingCut(const SyncMap& map, double t) const;
    VideoDeck* followCuts(VideoDeck* owner, double audioSeconds);
    std::string parkedOwner_;
    double parkedAt_ = -1;
    std::string gapOwner_;
    void seekPicture(VideoDeck* v, double audioSeconds, double skipUnder = -1);
    void showGap(VideoDeck* v, double audioSeconds);
    bool applyVideoMap(const QString& trackId, const SyncMap& map);
    bool applyVideoMap(const QString& trackId, const std::function<SyncMap(const SyncMap&)>& mapOf);
    std::unique_ptr<VideoDeck> takePreparedVideo(const QString& trackId, const char* doing);
    void watchVideo();
    const VideoDeck* videoLostReported_ = nullptr;
    struct PictureClock { double switchMs = 0; bool first = false, full = false; const VideoDeck* prepared = nullptr; };
    PictureClock pictureClock_;
    void startPictureClock(const VideoDeck* prepared);
    void notePicture(const VideoView& v, const VideoDeck* deck, bool full);
    void clearHold() { lastMainPixels_.reset(); lastMainTrack_.clear(); }
    bool videoWanted_ = false;
    double preparedVideoTimeoutMs_ = 10000;
    QSet<QString> muxedUrls_;
    VideoDeck* videoOf(SourceDeck* audio, const std::unique_ptr<VideoDeck>& separate) const;
    bool videoPlanar_ = true;
    QStringList videoCodecs_;
    OutputLead estimatedOutputLead() const;
    void sampleOutputLead();
    void logOutputLead(const OutputLead& l, bool force);
    void resolveAudibleReal();
    LeadSmoother lead_;
    std::atomic<int64_t> sinkInNs_{-1};
    double leadLoggedMs_ = -1, leadLogged_ = -1;
    GstElement* audioQueue_  = nullptr;
    PipeWireVolume* pwVolume_ = nullptr;
    GstElement* audibleSink_ = nullptr;
    GstElement* audibleReal_ = nullptr;
    int videoSyncMs_ = 0;
};
