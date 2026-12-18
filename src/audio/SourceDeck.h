#pragma once
#include <gst/gst.h>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <vector>
#include "DeckSpec.h"
#include "LoudnessMeter.h"
#include "VideoDeck.h"

inline constexpr int kResampleQuality = 10;
inline constexpr int kTrailRate = 4000;
struct DeckTrail { double start = -1; std::vector<float> s; };
class PcmHead;

class SourceDeck {
public:
    SourceDeck(GstElement* pipeline, GstElement* mixer, const std::string& uri, int rate,
               bool deferLink = false);
    ~SourceDeck();

    void setVolume(double v) { endFade(v); }
    void setGain(double linear);
    void rampGain(double linear, double seconds);
    double gain() const;
    bool gainSettled() const;
    void startFade(bool fadeIn, double seconds, double from = 0, bool linear = false);
    void startFadeAt(bool fadeIn, double seconds, double streamSeconds, bool linear = false);
    void endFade(double level);
    void holdFade();
    double fadeProgress() const;
    bool fadeDone() const;
    int resampleQuality() const;
    void setStartOffset(GstClockTime runningTime);
    void setEndAt(double streamSeconds);
    double expectedEnd() const;
    void setKnownDuration(double seconds) { knownDuration_.store(seconds); }
    double lastStreamEnd() const { return out_->streamEnd.load(); }
    void waitForJoin(double startAt);
    bool ready() const;
    void holdForSeek(double from = -1);
    double heldSeconds() const { return heldSt_.load(); }
    void setRate(int rate);
    DeckTrail trail() const;
    double trailEnd() const;
    int64_t streamToMixerNs() const { return out_->streamToMixer.load(); }
    void joinAt(GstClockTime mixerNs);
    bool drained() const;
    void onEos(std::function<void()> cb);
    void onFirstBuffer(std::function<void()> cb);
    void onFormat(std::function<void(bool format)> cb) { formatCb_ = std::move(cb); }
    void onReseekNeeded(std::function<void()> cb);
    void listen(std::shared_ptr<PcmHead> head, std::function<void(bool ok, double from)> done);
    void listenFrom(double seconds);
    void finishListening();
    bool continuePendingSeek();
    void syncState();

    double positionSeconds() const;
    double outputSeconds() const { return out_->stream.load(std::memory_order_relaxed); }
    int64_t outputMixerNs() const { return out_->mixer.load(std::memory_order_relaxed); }
    int64_t outputEndMixerNs() const { return out_->mixerEnd.load(); }
    double durationSeconds() const;
    bool seekTo(double seconds, bool start = false);
    bool seekPending() const;
    double requestedSeek() const;
    double seekWaitedMs() const;
    const std::string& uri() const { return uri_; }
    SourceFormat sourceFormat() const;
    SourceFormat decodedFormat() const;

    GstElement* bin() const { return bin_; }
    int serial() const { return serial_; }

    void setOwner(std::string trackId, std::string copy) { owner_ = std::move(trackId); copy_ = std::move(copy); }
    const std::string& owner() const { return owner_; }
    const std::string& copy() const { return copy_; }
    struct Loudness { double lufs = NAN, peak = NAN, seconds = 0, duration = -1; bool whole = false; };
    std::optional<Loudness> takeLoudness();
    std::optional<Loudness> endLoudness() { finishMeter(); return takeLoudness(); }
    std::optional<Loudness> runningLoudness() const;
    void skipMeter() { meter_->off = true; }
    static void setEstimate(double seconds, double reach);

    void enableMuxedVideo(VideoDeck::Output out, bool shown);
    VideoDeck* muxedVideo() const { return video_.get(); }
    void setMuxedVideoShown(bool on);
    bool ownsVideoElement(GstObject* o) const;

    GstClockTime mixerTimelineNow() const;

    static void joinAllTeardowns();

private:
    static void onPadAdded(GstElement* decode, GstPad* pad, gpointer user);
    struct Liveness {
        std::mutex m;
        SourceDeck* self = nullptr;
    };
    struct DeckLock {
        std::shared_ptr<Liveness> ref;
        std::unique_lock<std::mutex> lk;
        SourceDeck* self;
        explicit DeckLock(gpointer user)
            : ref(*static_cast<std::shared_ptr<Liveness>*>(user)),
              lk(ref->m), self(ref->self) {}
    };
    std::shared_ptr<Liveness> live_ = std::make_shared<Liveness>();

    gpointer newLiveRef();
    static void releaseLiveRef(gpointer p);

    static GstPadProbeReturn eosProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    static GstPadProbeReturn firstBufProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    static GstPadProbeReturn readyProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    static GstPadProbeReturn formatProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    static GstPadProbeReturn seekSegmentProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    static GstPadProbeReturn seekOffsetProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    void linkToMixer(bool withOffset);
    void logLinkFailure(const char* what, GstPadLinkReturn r, GstPad* src, GstPad* sink) const;
    void unlinkFromMixer();
    bool sendSeek(double seconds);
    bool restoreAfterFailedSeek(bool withOffset);

    static GstPadProbeReturn meterProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    void finishMeter();
    struct Clip;
    struct Meter {
        std::mutex m;
        std::unique_ptr<LoudnessMeter> meter;
        std::atomic<bool> stopped{false};
        std::atomic<bool> restart{false};
        std::shared_ptr<Clip> clip;
        std::optional<Loudness> result;
        bool taken = false;
        double from = 0;
        std::atomic<bool> off{false};
    };
    std::shared_ptr<Meter> meter_ = std::make_shared<Meter>();
    static std::atomic<double> estimateSeconds_, estimateReach_;
    bool estimates() const;
    std::string owner_, copy_;
    static GstPadProbeReturn listenProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    GstElement* capsf_ = nullptr;
    gulong listenProbeId_ = 0;
    std::shared_ptr<PcmHead> listenHead_;
    std::function<void(bool, double)> listenDone_;
    int listenRate_ = 0, listenChannels_ = 0;
    bool listenCapsRead_ = false;

    static GstPadProbeReturn outputProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    struct OutTimes {
        int rate = 48000;
        guint64 alignNs = 40 * GST_MSECOND, waitNs = GST_SECOND;
        std::atomic<int64_t> padNext{-1};
        std::atomic<guint64> jumpedAt{GST_CLOCK_TIME_NONE};
        std::atomic<double> stream{-1}, streamEnd{-1};
        std::atomic<int64_t> mixer{-1}, mixerEnd{-1}, streamToMixer{INT64_MIN}, nextSample{-1};
        std::atomic<bool> ended{false};
        std::atomic<int> flushes{0};
    };
    std::shared_ptr<OutTimes> out_ = std::make_shared<OutTimes>();
    static GstPadProbeReturn clipProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    struct Clip {
        int rate = 48000;
        std::atomic<int64_t> endNs{-1};
        std::atomic<bool> ended{false};
        bool sending = false;
        int64_t next = -1;
        guint64 jumpedAt = GST_CLOCK_TIME_NONE;
        guint64 alignNs = 40 * GST_MSECOND, waitNs = GST_SECOND;
    };
    std::shared_ptr<Clip> clip_ = std::make_shared<Clip>();
    std::atomic<double> knownDuration_{-1};
    int rate_ = 48000;
    std::atomic<bool> joinHold_{false}, held_{false}, startPending_{false}, startSeekSent_{false}, joined_{false};
    std::atomic<int> startSeekFlushes_{0}, heldFlushes_{0};
    GstClockTime heldRt_ = GST_CLOCK_TIME_NONE;
    std::atomic<double> heldSt_{-1};
    std::atomic<int64_t> holdFromNs_{-1};
    struct TrailState {
        std::mutex m;
        int rate = 0;
        double next = -1;
        double phase = 0, sum = 0;
        int n = 0;
        DeckTrail t;
    };
    std::shared_ptr<TrailState> trail_ = std::make_shared<TrailState>();
    static GstPadProbeReturn trailProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    gint64 sampleAligned(gint64 ns) const;
    static GstPadProbeReturn audioProgressProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    static gboolean autoplugContinue(GstElement* bin, GstPad* pad, GstCaps* caps, gpointer user);
    static void deepElementAdded(GstBin* bin, GstBin* sub, GstElement* el, gpointer user);
    static GstPadProbeReturn manifestProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    void applyVariant();
    std::unique_ptr<VideoDeck> video_;
    GstElement* decode_ = nullptr;
    GstElement* hlsdemux_ = nullptr;
    std::atomic<int> audioSame_{-1};
    std::string manifest_;

    std::string uri_;
    mutable std::mutex formatMutex_;
    SourceFormat format_;
    std::string name_;
    int serial_ = 0;
    GstElement* pipeline_ = nullptr;
    GstElement* mixer_    = nullptr;
    GstElement* bin_      = nullptr;
    GstElement* convert_  = nullptr;
    GstElement* volume_   = nullptr;
    GstElement* gain_     = nullptr;
    GstElement* resample_ = nullptr;

    static GstPadProbeReturn levelProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    void applyPendingLevels();
    void installFadeCurve(gint64 at);
    void startFadeLocked(bool fadeIn, double seconds, double from, bool linear);
    void unbindRamp(double level);
    void endFadeLocked(double level);
    double fadeValue(double progress) const;
    mutable std::mutex levelMutex_;
    struct Fade {
        bool active = false, in = false, anchorPending = false;
        gint64 length = 0;
        gint64 anchor = 0;
        gint64 fixed = -1;
        bool linear = false;
        double reached = 0;
    } fade_;
    bool fadeBound_ = false;
    bool fadeLevelPending_ = false;
    double fadeLevel_ = 1.0;
    struct Ramp {
        bool pending = false, active = false, setPending = false;
        double target = 1.0, seconds = 0, setLevel = 1.0;
        gint64 end = 0;
        gint64 reachedAt = -1;
        GstControlSource* curve = nullptr;
    } ramp_;
    GstPad*     ghostSrc_ = nullptr;
    GstPad*     mixerPad_ = nullptr;
    gulong      eosProbeId_ = 0;
    gulong      firstBufProbeId_ = 0;
    gulong      blockProbeId_ = 0;
    gulong      seekSegmentProbeId_ = 0;
    gulong      seekProbeId_ = 0;
    std::atomic_bool seekSegmentSeen_{false};
    mutable std::mutex seekMutex_;
    double requestedSeek_ = -1;
    double inFlightSeek_ = -1;
    double seekStartedMs_ = 0;
    bool seekInFlight_ = false;
    bool reseekPosted_ = false;
    struct DetachWait;
    std::shared_ptr<DetachWait> detachWait_;
    std::function<void()> eosCb_;
    std::function<void()> firstBufCb_;
    std::function<void(bool)> formatCb_;
    int codecDepth_ = 0;
    guint tagBitrate_ = 0, tagNominal_ = 0, tagMinimum_ = 0, tagMaximum_ = 0;
    guint tagFirst_ = 0;
    std::atomic<bool> tagMoved_{false};
    guint64 tagFirstNs_ = 0;
    bool tagsConstant() const;
    int kbpsFromTags() const;
    mutable std::atomic<int> wholeKbps_{0};
    int wholeKbps(bool flowing) const;
    mutable int kbpsRunning_ = 0;
    struct BytesIn {
        std::atomic<guint64> bytes{0}, ns{0};
        guint64 closedNs = 0, first = GST_CLOCK_TIME_NONE, end = GST_CLOCK_TIME_NONE;
    };
    std::shared_ptr<BytesIn> bytesIn_ = std::make_shared<BytesIn>();
    std::function<void()> reseekCb_;
};
