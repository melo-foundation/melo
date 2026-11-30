#pragma once
#include <gst/gst.h>
#include <atomic>
#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include "VideoDeck.h"

// One audio source as a self-contained GstBin:
//   uridecodebin -> audioconvert -> audioresample -> capsfilter(F32LE/48000/2ch) -> volume
// exposed via a ghost src pad, linked into a shared audiomixer.
class SourceDeck {
public:
    // deferLink=true: don't link into the mixer yet — block the output pad,
    // preroll detached, and link on the first ready buffer (offset computed
    // then). Prevents the mixer stalling ALL audio while this deck buffers.
    SourceDeck(GstElement* pipeline, GstElement* mixer, const std::string& uri,
               bool deferLink = false);
    ~SourceDeck();

    void setVolume(double v);
    // Shift this deck's timeline so PTS 0 lands at `runningTime` in the mixer's
    // timeline — required when starting a deck on an already-running pipeline.
    void setStartOffset(GstClockTime runningTime);
    // Fires (on a GStreamer thread!) when this deck's stream hits EOS.
    void onEos(std::function<void()> cb);
    // Fires ONCE (on a GStreamer thread!) when the first audio buffer leaves
    // this deck — i.e. it can actually be heard now.
    void onFirstBuffer(std::function<void()> cb);
    // A scrub received while a network seek is still detached is coalesced;
    // this callback asks the owner to resume it on the main thread.
    void onReseekNeeded(std::function<void()> cb);
    bool continuePendingSeek();
    void syncState();

    double positionSeconds() const;   // -1 if unknown
    // The latest buffer out of the deck: its start in stream time (-1 if none) and on the mixer's timeline (ns, -1)
    double outputSeconds() const { return out_->stream.load(std::memory_order_relaxed); }
    int64_t outputMixerNs() const { return out_->mixer.load(std::memory_order_relaxed); }
    double durationSeconds() const;   // -1 if unknown
    bool seekTo(double seconds);      // flushing seek on this deck only
    bool seekPending() const;         // a seek is waiting for its first buffer
    double requestedSeek() const;     // the newest target asked for; -1 if none
    double seekWaitedMs() const;      // how long the in-flight seek has waited; -1 if none
    const std::string& uri() const { return uri_; }

    GstElement* bin() const { return bin_; }

    // A stream with its picture in it (a plugin's video: true): this deck's own
    // pipeline feeds the picture too, so the url is fetched once. Before syncState.
    void enableMuxedVideo(VideoDeck::Output out, bool shown);
    VideoDeck* muxedVideo() const { return video_.get(); }
    // shown: decoded and drawn, HLS on its top variant; hidden: not decoded, and
    // HLS on its lowest variant when every variant carries the same audio
    void setMuxedVideoShown(bool on);
    bool ownsVideoElement(GstObject* o) const;

    // The engine's master timeline (mixer output position; clock fallback).
    GstClockTime mixerTimelineNow() const;

    // Wait (bounded) for the detached teardown workers ~SourceDeck spawns —
    // call once before Qt teardown begins (see main), else they race
    // ~QGuiApplication's heap ops and the exit aborts in malloc.
    static void joinAllTeardowns();

private:
    static void onPadAdded(GstElement* decode, GstPad* pad, gpointer user);
    // Why the probes do not get `this`: every callback below runs on a
    // GStreamer streaming thread and dereferences the deck, and
    // gst_pad_remove_probe() does not wait for a running callback
    // (cleanup_hook() defers the free, no join). The pad-added signal is the
    // same, since the element outlives the deck. A callback holds this mutex
    // for its whole body; the destructor takes it and nulls `self` before
    // touching a probe, so a running callback finishes first and a later one
    // does nothing. Safe across eosCb_/firstBufCb_: both marshal to the GUI
    // thread and cannot re-enter ~SourceDeck.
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

    // Each registration owns a heap shared_ptr copy, freed by GStreamer via
    // releaseLiveRef, so the control block outlives any in-flight callback.
    gpointer newLiveRef();
    static void releaseLiveRef(gpointer p);

    static GstPadProbeReturn eosProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    static GstPadProbeReturn firstBufProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    static GstPadProbeReturn readyProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    static GstPadProbeReturn seekSegmentProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    static GstPadProbeReturn seekOffsetProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    void linkToMixer(bool withOffset);
    void logLinkFailure(const char* what, GstPadLinkReturn r, GstPad* src, GstPad* sink) const;
    void unlinkFromMixer();
    bool sendSeek(double seconds);
    // False when no seek was in flight.
    bool restoreAfterFailedSeek(bool withOffset);

    static GstPadProbeReturn outputProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    struct OutTimes { std::atomic<double> stream{-1}; std::atomic<int64_t> mixer{-1}; };
    std::shared_ptr<OutTimes> out_ = std::make_shared<OutTimes>();
    static GstPadProbeReturn audioProgressProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    static gboolean autoplugContinue(GstElement* bin, GstPad* pad, GstCaps* caps, gpointer user);
    static void deepElementAdded(GstBin* bin, GstBin* sub, GstElement* el, gpointer user);
    static GstPadProbeReturn manifestProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    void applyVariant();
    std::unique_ptr<VideoDeck> video_;
    GstElement* decode_ = nullptr;
    GstElement* hlsdemux_ = nullptr;   // weak; set when the decodebin plugs one
    std::atomic<int> audioSame_{-1};   // -1 unknown, 0 variants differ in audio, 1 they do not
    std::string manifest_;

    std::string uri_;
    std::string name_;   // the bin's name, "deckN", tags every log line
    GstElement* pipeline_ = nullptr;
    GstElement* mixer_    = nullptr;
    GstElement* bin_      = nullptr;
    GstElement* convert_  = nullptr;
    GstElement* volume_   = nullptr;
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
    double seekStartedMs_ = 0;   // meloLogMs() when the in-flight request was sent
    bool seekInFlight_ = false;
    bool reseekPosted_ = false;
    struct DetachWait;
    std::shared_ptr<DetachWait> detachWait_;   // non-null while seekTo() waits to unlink cleanly
    std::function<void()> eosCb_;
    std::function<void()> firstBufCb_;
    std::function<void()> reseekCb_;
};
