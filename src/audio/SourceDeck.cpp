#include "SourceDeck.h"
#include "TsContinuity.h"
#include <chrono>
#include <condition_variable>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <thread>
#include <utility>
#include "../core/LogClock.h"

namespace {
/** One-shot: log the instant the first decoded buffer leaves the deck. The
 *  deferLink path reports this from readyProbe; this covers the direct-link
 *  path, which otherwise produced no FIRST AUDIO marker at all. */
GstPadProbeReturn meloFirstAudioProbe(GstPad*, GstPadProbeInfo*, gpointer) {
    std::fprintf(stderr, "[%9.1f] [timing] FIRST AUDIO\n", meloLogMs());
    return GST_PAD_PROBE_REMOVE;
}

// A ring buffer puts qtdemux in pull mode; in push mode it refuses seeks in
// fragmented MP4 (YouTube itag 140). Enabled only when typefind sees ISO BMFF,
// so WebM stays in push mode and live MP3 streams do not fail in id3demux.
void onHttpTypeFound(GstElement* typefind, guint, GstCaps* caps, gpointer) {
    if (!caps || gst_caps_get_size(caps) == 0) return;
    const gchar* name = gst_structure_get_name(gst_caps_get_structure(caps, 0));
    if (!name) return;
    if (std::strcmp(name, "video/quicktime") != 0
        && std::strcmp(name, "audio/x-m4a") != 0
        && std::strcmp(name, "video/mj2") != 0
        && std::strcmp(name, "application/x-3gp") != 0)
        return;
    if (GstObject* parent = gst_element_get_parent(typefind)) {
        g_object_set(parent,
                     "ring-buffer-max-size", guint64(8 * 1024 * 1024),
                     "buffer-size", gint(2 * 1024 * 1024),
                     nullptr);
        gst_object_unref(parent);
    }
}

void onDecodeElementAdded(GstBin*, GstElement* el, gpointer) {
    GstElementFactory* f = gst_element_get_factory(el);
    if (!f || std::strcmp(GST_OBJECT_NAME(f), "typefind") != 0) return;
    g_signal_connect(el, "have-type", G_CALLBACK(onHttpTypeFound), nullptr);
}
}  // namespace

struct SourceDeck::DetachWait {
    std::mutex m;
    std::condition_variable cv;
    bool done = false;
    void signal() {
        { std::lock_guard<std::mutex> lk(m); done = true; }
        cv.notify_one();
    }
};

// In-flight detached teardown workers. They race process exit: gst object
// frees concurrent with ~QGuiApplication's shutdown corrupt the heap (exit
// SIGABRT in malloc). joinAllTeardowns() waits (bounded) before Qt teardown
// begins.
static std::mutex s_teardownMutex;
static std::condition_variable s_teardownsCv;
static int s_teardownsActive = 0;

SourceDeck::SourceDeck(GstElement* pipeline, GstElement* mixer, const std::string& uri,
                       bool deferLink)
    : uri_(uri), pipeline_(pipeline), mixer_(mixer) {
    static int n = 0;
    const int id = n++;
    auto nm = [&](const char* base) { return std::string(base) + std::to_string(id); };

    name_ = nm("deck");
    bin_ = gst_bin_new(name_.c_str());

    GstElement* decode  = gst_element_factory_make("uridecodebin", nm("dec").c_str());
    convert_            = gst_element_factory_make("audioconvert", nm("conv").c_str());
    GstElement* resample= gst_element_factory_make("audioresample", nm("resamp").c_str());
    GstElement* capsf   = gst_element_factory_make("capsfilter", nm("caps").c_str());
    volume_             = gst_element_factory_make("volume", nm("vol").c_str());

    g_object_set(decode, "uri", uri.c_str(), nullptr);
    decode_ = decode;
    if (uri.rfind("http", 0) == 0) {
        meloFixTsContinuity(decode);   // HLS segments; see TsContinuity.h
        g_signal_connect(decode, "element-added", G_CALLBACK(onDecodeElementAdded), nullptr);
    }

    GstCaps* caps = gst_caps_from_string(
        "audio/x-raw,format=F32LE,rate=48000,channels=2,layout=interleaved");
    g_object_set(capsf, "caps", caps, nullptr);
    gst_caps_unref(caps);

    gst_bin_add_many(GST_BIN(bin_), decode, convert_, resample, capsf, volume_, nullptr);
    gst_element_link_many(convert_, resample, capsf, volume_, nullptr);
    g_signal_connect_data(decode, "pad-added", G_CALLBACK(onPadAdded), newLiveRef(),
                          [](gpointer d, GClosure*) { releaseLiveRef(d); }, GConnectFlags(0));

    GstPad* volSrc = gst_element_get_static_pad(volume_, "src");
    ghostSrc_ = gst_ghost_pad_new("src", volSrc);
    gst_pad_set_active(ghostSrc_, TRUE);
    gst_element_add_pad(bin_, ghostSrc_);
    gst_object_unref(volSrc);
    gst_pad_add_probe(ghostSrc_, GstPadProbeType(GST_PAD_PROBE_TYPE_BUFFER | GST_PAD_PROBE_TYPE_EVENT_FLUSH),
                      &SourceDeck::outputProbe, new std::shared_ptr<OutTimes>(out_),
                      [](gpointer p) { delete static_cast<std::shared_ptr<OutTimes>*>(p); });

    // EOS detection for auto-advance: event probe on the ghost pad.
    eosProbeId_ = gst_pad_add_probe(ghostSrc_, GST_PAD_PROBE_TYPE_EVENT_DOWNSTREAM,
                                    &SourceDeck::eosProbe, newLiveRef(), &SourceDeck::releaseLiveRef);

    gst_bin_add(GST_BIN(pipeline_), bin_);

    if (deferLink) {
        // Block the output BEFORE any data can flow; readyProbe links into
        // the mixer (with an accurate offset) once the first buffer is ready.
        // Linking earlier stalls the WHOLE mixer while this deck buffers.
        blockProbeId_ = gst_pad_add_probe(ghostSrc_,
            (GstPadProbeType)(GST_PAD_PROBE_TYPE_BLOCK | GST_PAD_PROBE_TYPE_BUFFER),
            &SourceDeck::readyProbe, newLiveRef(), &SourceDeck::releaseLiveRef);
    } else {
        linkToMixer(false);   // caller sets the offset (setStartOffset)
        gst_pad_add_probe(ghostSrc_, GST_PAD_PROBE_TYPE_BUFFER,
                          &meloFirstAudioProbe, nullptr, nullptr);
    }

    std::fprintf(stderr, "[%9.1f] [%s] built for %.90s%s\n", meloLogMs(), name_.c_str(), uri.c_str(),
                 deferLink ? " (deferred link)" : "");

    // Last: probes registered above can already be firing, and until this is
    // set they see a null self and do nothing. Construction is not finished
    // until it is, which is exactly the window this closes.
    { std::lock_guard<std::mutex> lk(live_->m); live_->self = this; }
}

// The mixer's output position is the engine's master timeline (the sink runs
// sync=false, see AudioEngine::buildPipeline) and every offset pin references
// it; pinning to the wall clock desyncs when the mixer stalls on a starved
// branch. Clock running time is the fallback before the mixer has output.
GstClockTime SourceDeck::mixerTimelineNow() const {
    gint64 pos = 0;
    if (mixer_ && gst_element_query_position(mixer_, GST_FORMAT_TIME, &pos) && pos >= 0)
        return (GstClockTime)pos;
    if (GstClock* clock = gst_element_get_clock(pipeline_)) {
        const GstClockTime rt =
            gst_clock_get_time(clock) - gst_element_get_base_time(pipeline_);
        gst_object_unref(clock);
        return rt;
    }
    return 0;
}

void SourceDeck::linkToMixer(bool withOffset) {
    if (withOffset)
        gst_pad_set_offset(ghostSrc_, (gint64)mixerTimelineNow());
    mixerPad_ = gst_element_request_pad_simple(mixer_, "sink_%u");
    const GstPadLinkReturn r = gst_pad_link(ghostSrc_, mixerPad_);
    if (r != GST_PAD_LINK_OK)
        logLinkFailure("FAILED to link to mixer", r, ghostSrc_, mixerPad_);
}

// What each side would take, so a format the device refuses names itself.
void SourceDeck::logLinkFailure(const char* what, GstPadLinkReturn r, GstPad* src, GstPad* sink) const {
    const auto capsOf = [](GstPad* p) {
        std::string out = "none";
        if (GstCaps* c = p ? gst_pad_query_caps(p, nullptr) : nullptr) {
            gchar* str = gst_caps_to_string(c);
            out = str;
            g_free(str);
            gst_caps_unref(c);
        }
        return out;
    };
    std::fprintf(stderr, "[%9.1f] [%s] %s: %s; out %.300s; in %.300s\n", meloLogMs(), name_.c_str(), what,
                 gst_pad_link_get_name(r), capsOf(src).c_str(), capsOf(sink).c_str());
}

void SourceDeck::unlinkFromMixer() {
    if (!mixerPad_) return;
    // Release before unlinking: deactivating the pad turns an in-flight push
    // into FLUSHING rather than NOT_LINKED.
    GstPad* pad = std::exchange(mixerPad_, nullptr);
    gst_element_release_request_pad(mixer_, pad);
    if (gst_pad_is_linked(ghostSrc_))
        gst_pad_unlink(ghostSrc_, pad);
    gst_object_unref(pad);
}

// Streaming thread, pad blocked with the first buffer pending: link into the
// mixer NOW (offset = current running time) and unblock. This is the
// canonical add-a-branch-without-stalling-the-aggregator recipe.
gpointer SourceDeck::newLiveRef() {
    return new std::shared_ptr<Liveness>(live_);
}
void SourceDeck::releaseLiveRef(gpointer p) {
    delete static_cast<std::shared_ptr<Liveness>*>(p);
}

// Locks the deck alive for the body of a callback. `self` is null when the
// deck has already gone, which is the normal outcome of a probe that fires
// during teardown. Declared in the header beside Liveness so the static
// callbacks, which are members, can reach both.

GstPadProbeReturn SourceDeck::readyProbe(GstPad*, GstPadProbeInfo*, gpointer user) {
    DeckLock g(user);
    SourceDeck* self = g.self;
    if (!self) return GST_PAD_PROBE_REMOVE;
    // First decoded buffer is ready — this is the instant audio begins.
    std::fprintf(stderr, "[%9.1f] [timing] FIRST AUDIO\n", meloLogMs());
    self->blockProbeId_ = 0;
    self->linkToMixer(true);
    if (self->firstBufCb_) {
        auto cb = std::move(self->firstBufCb_);
        self->firstBufCb_ = nullptr;
        cb();   // NB: GStreamer streaming thread — marshal in the receiver
    }
    return GST_PAD_PROBE_REMOVE;
}

SourceDeck::~SourceDeck() {
    // Must run before the probe removals: taking this lock waits out a callback
    // already running on a streaming thread, and nulling self makes later ones
    // return. gst_pad_remove_probe() does not join, so removal alone is unsafe.
    { std::lock_guard<std::mutex> lk(live_->m); live_->self = nullptr; }
    video_.reset();   // inert first; its elements go down with the bin
    if (hlsdemux_) g_object_remove_weak_pointer(G_OBJECT(hlsdemux_), reinterpret_cast<gpointer*>(&hlsdemux_));

    eosCb_ = nullptr;
    if (!bin_) return;

    // Housekeeping (see above): remove the probes before the bin outlives us
    // on the teardown thread.
    if (eosProbeId_) gst_pad_remove_probe(ghostSrc_, eosProbeId_);
    if (firstBufProbeId_) gst_pad_remove_probe(ghostSrc_, firstBufProbeId_);
    if (blockProbeId_) gst_pad_remove_probe(ghostSrc_, blockProbeId_);
    if (seekSegmentProbeId_) gst_pad_remove_probe(ghostSrc_, seekSegmentProbeId_);
    if (seekProbeId_) gst_pad_remove_probe(ghostSrc_, seekProbeId_);

    // Detach from the mixer FIRST (fast, non-blocking): pending pushes return
    // NOT_LINKED and the mixer stops aggregating this pad immediately.
    unlinkFromMixer();

    // NULL-ing the bin waits for its streaming threads — a network source
    // stuck in a read (stale/throttled stream URL) blocks that transition
    // indefinitely. NEVER on the GUI thread: hand the bin to a detached
    // worker for the state change + final unref.
    gst_object_ref(bin_);
    gst_bin_remove(GST_BIN(pipeline_), bin_);   // drops the pipeline's ref
    GstElement* bin = bin_;
    bin_ = nullptr;
    {
        std::lock_guard<std::mutex> l(s_teardownMutex);
        ++s_teardownsActive;
    }
    std::thread([bin] {
        gst_element_set_state(bin, GST_STATE_NULL);
        gst_object_unref(bin);
        std::lock_guard<std::mutex> l(s_teardownMutex);
        if (--s_teardownsActive == 0) s_teardownsCv.notify_all();
    }).detach();
}

void SourceDeck::joinAllTeardowns() {
    std::unique_lock<std::mutex> l(s_teardownMutex);
    if (!s_teardownsCv.wait_for(l, std::chrono::seconds(5),
                                [] { return s_teardownsActive == 0; }))
        std::fprintf(stderr, "[%9.1f] [deck] %d teardown worker(s) still busy at exit\n",
                     meloLogMs(), s_teardownsActive);
}

void SourceDeck::syncState() {
    gst_element_sync_state_with_parent(bin_);
}

void SourceDeck::setVolume(double v) {
    if (volume_) g_object_set(volume_, "volume", v, nullptr);
}

void SourceDeck::setStartOffset(GstClockTime runningTime) {
    if (ghostSrc_) gst_pad_set_offset(ghostSrc_, (gint64)runningTime);
}

void SourceDeck::onEos(std::function<void()> cb) {
    eosCb_ = std::move(cb);
}

void SourceDeck::onFirstBuffer(std::function<void()> cb) {
    firstBufCb_ = std::move(cb);
    // Deferred-link decks fire the callback from readyProbe at link time;
    // immediately-linked decks watch for the first buffer flowing.
    if (!blockProbeId_)
        firstBufProbeId_ = gst_pad_add_probe(ghostSrc_, GST_PAD_PROBE_TYPE_BUFFER,
                                             &SourceDeck::firstBufProbe, newLiveRef(), &SourceDeck::releaseLiveRef);
}

void SourceDeck::onReseekNeeded(std::function<void()> cb) {
    reseekCb_ = std::move(cb);
}

double SourceDeck::positionSeconds() const {
    // A network seek completes asynchronously, and until its first buffer the
    // pipeline reports the pre-seek position, which would walk the progress
    // bar back. The target is reported while the seek is in flight.
    {
        std::lock_guard<std::mutex> lock(seekMutex_);
        if (seekInFlight_) return requestedSeek_;
    }
    gint64 pos = 0;
    // a bin asks its sinks, and a muxed picture's appsink is one: the audio path answers instead
    if (video_ && volume_) {
        GstPad* src = gst_element_get_static_pad(volume_, "src");
        const bool ok = gst_pad_query_position(src, GST_FORMAT_TIME, &pos);
        gst_object_unref(src);
        return ok ? double(pos) / GST_SECOND : -1;
    }
    if (bin_ && gst_element_query_position(bin_, GST_FORMAT_TIME, &pos))
        return double(pos) / GST_SECOND;
    return -1;
}

double SourceDeck::durationSeconds() const {
    gint64 dur = 0;
    if (video_ && volume_) {
        GstPad* src = gst_element_get_static_pad(volume_, "src");
        const bool ok = gst_pad_query_duration(src, GST_FORMAT_TIME, &dur);
        gst_object_unref(src);
        return ok ? double(dur) / GST_SECOND : -1;
    }
    if (bin_ && gst_element_query_duration(bin_, GST_FORMAT_TIME, &dur))
        return double(dur) / GST_SECOND;
    return -1;
}

bool SourceDeck::sendSeek(double seconds) {
    // ACCURATE, not KEY_UNIT: audio keyframes can be seconds apart, so
    // key-unit seeks land a few seconds off the scrub target.
    const bool ok = gst_element_seek_simple(bin_, GST_FORMAT_TIME,
        (GstSeekFlags)(GST_SEEK_FLAG_FLUSH | GST_SEEK_FLAG_ACCURATE),
        gint64(seconds * GST_SECOND)) == TRUE;
    if (!ok)
        std::fprintf(stderr, "[%9.1f] [%s] seek refused at %.2f\n", meloLogMs(), name_.c_str(), seconds);
    return ok;
}

bool SourceDeck::restoreAfterFailedSeek(bool withOffset) {
    gulong segmentProbe = 0;
    gulong bufferProbe = 0;
    {
        std::lock_guard<std::mutex> lock(seekMutex_);
        // Checked and cleared under one lock: once seekInFlight_ is false,
        // seekOffsetProbe may self-remove on the next buffer, so ghostSrc_
        // must already be linked before unlocking and before removing probes.
        if (!seekInFlight_) return false;
        seekInFlight_ = false;
        reseekPosted_ = false;
        detachWait_.reset();
        segmentProbe = seekSegmentProbeId_;
        bufferProbe = seekProbeId_;
        seekSegmentProbeId_ = 0;
        seekProbeId_ = 0;
        if (!mixerPad_) linkToMixer(withOffset);
    }
    // Probe removal can wait for an active callback; never do it while
    // holding seekMutex_, which that same callback takes.
    if (segmentProbe) gst_pad_remove_probe(ghostSrc_, segmentProbe);
    if (bufferProbe) gst_pad_remove_probe(ghostSrc_, bufferProbe);
    return true;
}

bool SourceDeck::seekPending() const {
    std::lock_guard<std::mutex> lock(seekMutex_);
    return seekInFlight_;
}

double SourceDeck::requestedSeek() const {
    std::lock_guard<std::mutex> lock(seekMutex_);
    return requestedSeek_;
}

double SourceDeck::seekWaitedMs() const {
    std::lock_guard<std::mutex> lock(seekMutex_);
    return seekInFlight_ ? meloLogMs() - seekStartedMs_ : -1;
}

bool SourceDeck::seekTo(double seconds) {
    if (!bin_) return false;

    // Do not detach an unseekable stream (live radio): releasing the mixer pad
    // can return FLUSHING to the source, and a refused seek never sends
    // FLUSH_STOP to restart its streaming task.
    GstQuery* q = gst_query_new_seeking(GST_FORMAT_TIME);
    bool queryOk = false;
    if (video_ && volume_) {
        GstPad* src = gst_element_get_static_pad(volume_, "src");
        queryOk = gst_pad_query(src, q) == TRUE;
        gst_object_unref(src);
    } else {
        queryOk = gst_element_query(bin_, q) == TRUE;
    }
    gboolean seekable = TRUE;
    if (queryOk) gst_query_parse_seeking(q, nullptr, &seekable, nullptr, nullptr);
    gst_query_unref(q);
    if (queryOk && !seekable) return false;

    bool wasLinked = false;
    std::shared_ptr<DetachWait> wait;
    {
        std::lock_guard<std::mutex> lock(seekMutex_);
        requestedSeek_ = seconds;
        // Do not stack network seeks. Once the current request produces its
        // first buffer, seekOffsetProbe asks the main thread to issue only the
        // newest target while the branch remains safely detached.
        if (seekInFlight_) return true;
        wasLinked = mixerPad_ != nullptr;
        if (wasLinked) {
            seekInFlight_ = true;
            inFlightSeek_ = seconds;
            seekStartedMs_ = meloLogMs();
            wait = std::make_shared<DetachWait>();
            detachWait_ = wait;
        }
    }

    // A flushing seek must not reach audiomixer: it resets the shared timeline
    // and interrupts the other deck mid-crossfade. Dropping FLUSH_START at
    // ghostSrc_ can deadlock GStreamer 1.20 (an internal queue waits on a src
    // task stuck in a sink that never saw the flush), so the whole branch is
    // detached: its flush ends at the unlinked ghost pad, and the new
    // segment's first buffer links it back.
    if (wasLinked) {
        seekSegmentSeen_.store(false, std::memory_order_release);
        // Block new buffers before detaching so no push hits the unlinked pad
        // (NOT_LINKED), and wait up to 80 ms while playing for any push inside
        // audiomixer to return OK rather than FLUSHING.
        seekProbeId_ = gst_pad_add_probe(ghostSrc_,
            (GstPadProbeType)(GST_PAD_PROBE_TYPE_BLOCK | GST_PAD_PROBE_TYPE_BUFFER),
            &SourceDeck::seekOffsetProbe, newLiveRef(), &SourceDeck::releaseLiveRef);

        GstPad* volSrc = volume_ ? gst_element_get_static_pad(volume_, "src") : nullptr;
        const gulong idleId = volSrc ? gst_pad_add_probe(volSrc, GST_PAD_PROBE_TYPE_IDLE,
            [](GstPad*, GstPadProbeInfo* info, gpointer user) {
                if (!(GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_IDLE))
                    return GST_PAD_PROBE_PASS;
                (*static_cast<std::shared_ptr<DetachWait>*>(user))->signal();
                return GST_PAD_PROBE_OK;
            },
            new std::shared_ptr<DetachWait>(wait),
            [](gpointer p) { delete static_cast<std::shared_ptr<DetachWait>*>(p); }) : 0;

        GstState st = GST_STATE_NULL;
        gst_element_get_state(pipeline_, &st, nullptr, 0);
        if (st == GST_STATE_PLAYING) {
            std::unique_lock<std::mutex> wl(wait->m);
            wait->cv.wait_for(wl, std::chrono::milliseconds(80), [&] { return wait->done; });
        }

        unlinkFromMixer();
        seekSegmentProbeId_ = gst_pad_add_probe(ghostSrc_,
            GST_PAD_PROBE_TYPE_EVENT_DOWNSTREAM,
            &SourceDeck::seekSegmentProbe, newLiveRef(), &SourceDeck::releaseLiveRef);
        {
            std::lock_guard<std::mutex> lock(seekMutex_);
            detachWait_.reset();
        }
        if (idleId) gst_pad_remove_probe(volSrc, idleId);
        if (volSrc) gst_object_unref(volSrc);
    }

    const bool ok = sendSeek(seconds);
    // No flushing seek ran on failure: keep ghostSrc_'s existing mixer offset.
    if (!ok && wasLinked) restoreAfterFailedSeek(false);
    return ok;
}

bool SourceDeck::continuePendingSeek() {
    double target;
    {
        std::lock_guard<std::mutex> lock(seekMutex_);
        if (!seekInFlight_) return false;
        target = requestedSeek_;
        inFlightSeek_ = target;
        seekStartedMs_ = meloLogMs();
        reseekPosted_ = false;
        // The old request's SEGMENT already reached the probe. Wait for the
        // replacement request's segment before accepting another buffer.
        seekSegmentSeen_.store(false, std::memory_order_release);
    }
    const bool ok = sendSeek(target);
    // The prior seek in this cycle already reset the segment, so re-pin now.
    if (!ok) restoreAfterFailedSeek(true);
    return ok;
}

GstPadProbeReturn SourceDeck::seekSegmentProbe(GstPad*, GstPadProbeInfo* info,
                                               gpointer user) {
    DeckLock g(user);
    SourceDeck* self = g.self;
    if (!self) return GST_PAD_PROBE_REMOVE;
    GstEvent* ev = GST_PAD_PROBE_INFO_EVENT(info);
    if (ev && GST_EVENT_TYPE(ev) == GST_EVENT_SEGMENT)
        self->seekSegmentSeen_.store(true, std::memory_order_release);
    return GST_PAD_PROBE_OK;
}

// Streaming thread, first buffer belonging to the post-seek SEGMENT blocked
// at the detached ghost pad. Rejoin at the mixer's position measured NOW, so
// a network stall costs only its real duration and never becomes PTS catch-up.
GstPadProbeReturn SourceDeck::seekOffsetProbe(GstPad*, GstPadProbeInfo* info, gpointer user) {
    DeckLock g(user);
    SourceDeck* self = g.self;
    if (!self) return GST_PAD_PROBE_REMOVE;
    {
        std::shared_ptr<DetachWait> w;
        {
            std::lock_guard<std::mutex> lock(self->seekMutex_);
            w = self->detachWait_;
        }
        if (w) {
            w->signal();
            return GST_PAD_PROBE_OK;   // hold until detached, then FLUSH_START or restore unblocks
        }
    }
    if (!self->seekSegmentSeen_.load(std::memory_order_acquire))
        return GST_PAD_PROBE_DROP;   // stale pre-seek buffer; keep the probe

    std::function<void()> reseek;
    {
        std::lock_guard<std::mutex> lock(self->seekMutex_);
        if (!self->seekInFlight_) {
            self->seekProbeId_ = 0;
            return GST_PAD_PROBE_REMOVE;   // failed seek is restoring the link
        }
        if (self->requestedSeek_ != self->inFlightSeek_ && self->reseekCb_) {
            // A newer scrub arrived while this network request was pending.
            // Drop this response and ask the Qt thread to seek again; calling
            // a flushing seek from this streaming callback would deadlock.
            self->seekSegmentSeen_.store(false, std::memory_order_release);
            if (!self->reseekPosted_) {
                self->reseekPosted_ = true;
                reseek = self->reseekCb_;
            }
        } else {
            self->seekInFlight_ = false;
            self->reseekPosted_ = false;
            self->seekProbeId_ = 0;
            if (self->seekSegmentProbeId_) {
                gst_pad_remove_probe(self->ghostSrc_, self->seekSegmentProbeId_);
                self->seekSegmentProbeId_ = 0;
            }
            const GstClockTime now = self->mixerTimelineNow();
            self->linkToMixer(true);
            GstBuffer* buf = GST_PAD_PROBE_INFO_BUFFER(info);
            std::fprintf(stderr,
                         "[%9.1f] [%s] post-seek rejoin: timeline=%.2f bufPts=%.2f\n",
                         meloLogMs(), self->name_.c_str(), double(now) / GST_SECOND,
                         buf ? double(GST_BUFFER_PTS(buf)) / GST_SECOND : -1.0);
            return GST_PAD_PROBE_REMOVE;
        }
    }
    if (reseek) reseek();
    return GST_PAD_PROBE_DROP;
}

void SourceDeck::onPadAdded(GstElement* /*decode*/, GstPad* pad, gpointer user) {
    DeckLock g(user);
    SourceDeck* self = g.self;
    if (!self) return;
    GstCaps* caps = gst_pad_get_current_caps(pad);
    if (!caps) caps = gst_pad_query_caps(pad, nullptr);
    const gchar* name = caps ? gst_structure_get_name(gst_caps_get_structure(caps, 0)) : "";
    const bool isAudio = name && g_str_has_prefix(name, "audio/");
    const bool isVideo = name && g_str_has_prefix(name, "video/");
    if (caps) gst_caps_unref(caps);
    if (isVideo && self->video_) {
        // a variant switch exposes a new pad; the old one went with its group
        if (GstPad* vs = self->video_->sinkPad()) {
            if (!gst_pad_is_linked(vs)) gst_pad_link(pad, vs);
            gst_object_unref(vs);
        }
        return;
    }
    if (!isAudio) return;

    GstPad* sink = gst_element_get_static_pad(self->convert_, "sink");
    if (!gst_pad_is_linked(sink)) {
        const GstPadLinkReturn r = gst_pad_link(pad, sink);
        if (r != GST_PAD_LINK_OK) self->logLinkFailure("decoder would not link", r, pad, sink);
    }
    gst_object_unref(sink);
}

void SourceDeck::enableMuxedVideo(VideoDeck::Output out, bool shown) {
    if (video_ || !bin_) return;
    video_ = std::make_unique<VideoDeck>(GST_BIN(bin_), out);
    video_->setShown(shown);
    // the picture is paced by the audio leaving this deck
    GstPad* vsrc = gst_element_get_static_pad(volume_, "src");
    gst_pad_add_probe(vsrc, GstPadProbeType(GST_PAD_PROBE_TYPE_BUFFER | GST_PAD_PROBE_TYPE_EVENT_DOWNSTREAM |
                                            GST_PAD_PROBE_TYPE_EVENT_FLUSH),
                      &SourceDeck::audioProgressProbe, newLiveRef(), &SourceDeck::releaseLiveRef);
    gst_object_unref(vsrc);
    g_signal_connect_data(decode_, "autoplug-continue", G_CALLBACK(autoplugContinue), nullptr, nullptr,
                          GConnectFlags(0));
    g_signal_connect_data(decode_, "deep-element-added", G_CALLBACK(deepElementAdded), newLiveRef(),
                          [](gpointer d, GClosure*) { releaseLiveRef(d); }, GConnectFlags(0));
}

// A buffer's start: what came before it has left the deck, it may still wait at the mixer.
// Stream time as positionSeconds() reports it; mixer time is its running time plus the pad offset.
GstPadProbeReturn SourceDeck::outputProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user) {
    OutTimes& out = **static_cast<std::shared_ptr<OutTimes>*>(user);
    if (!(GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER)) {
        if (GST_EVENT_TYPE(GST_PAD_PROBE_INFO_EVENT(info)) == GST_EVENT_FLUSH_STOP) {
            out.stream.store(-1, std::memory_order_relaxed);
            out.mixer.store(-1, std::memory_order_relaxed);
        }
        return GST_PAD_PROBE_OK;
    }
    GstBuffer* buf = GST_PAD_PROBE_INFO_BUFFER(info);
    if (!GST_BUFFER_PTS_IS_VALID(buf)) return GST_PAD_PROBE_OK;
    GstEvent* ev = gst_pad_get_sticky_event(pad, GST_EVENT_SEGMENT, 0);
    if (!ev) return GST_PAD_PROBE_OK;
    const GstSegment* seg = nullptr;
    gst_event_parse_segment(ev, &seg);
    if (seg->format == GST_FORMAT_TIME) {
        const guint64 st = gst_segment_to_stream_time(seg, GST_FORMAT_TIME, GST_BUFFER_PTS(buf));
        const guint64 rt = gst_segment_to_running_time(seg, GST_FORMAT_TIME, GST_BUFFER_PTS(buf));
        if (GST_CLOCK_TIME_IS_VALID(st)) out.stream.store(double(st) / GST_SECOND, std::memory_order_relaxed);
        if (GST_CLOCK_TIME_IS_VALID(rt)) out.mixer.store(int64_t(rt) + gst_pad_get_offset(pad), std::memory_order_relaxed);
    }
    gst_event_unref(ev);
    return GST_PAD_PROBE_OK;
}

GstPadProbeReturn SourceDeck::audioProgressProbe(GstPad*, GstPadProbeInfo* info, gpointer user) {
    DeckLock g(user);
    SourceDeck* self = g.self;
    if (!self || !self->video_) return GST_PAD_PROBE_OK;
    if (GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER) {
        const GstClockTime t = GST_BUFFER_PTS(GST_PAD_PROBE_INFO_BUFFER(info));
        if (GST_CLOCK_TIME_IS_VALID(t)) self->video_->audioAt(double(t) / GST_SECOND);
        return GST_PAD_PROBE_OK;
    }
    switch (GST_EVENT_TYPE(GST_PAD_PROBE_INFO_EVENT(info))) {
    case GST_EVENT_FLUSH_START: self->video_->audioFlushed(); break;
    case GST_EVENT_EOS: self->video_->audioEnded(); break;
    default: break;
    }
    return GST_PAD_PROBE_OK;
}

// Parsed compressed video is exposed as it is: decoding happens in the video
// branch, behind its gate, so a hidden picture is never decoded.
gboolean SourceDeck::autoplugContinue(GstElement*, GstPad*, GstCaps* caps, gpointer) {
    if (!caps || gst_caps_get_size(caps) == 0) return TRUE;
    const GstStructure* s = gst_caps_get_structure(caps, 0);
    const gchar* n = gst_structure_get_name(s);
    gboolean parsed = FALSE;
    if (g_str_has_prefix(n, "video/") && !g_str_equal(n, "video/x-raw")
        && gst_structure_get_boolean(s, "parsed", &parsed) && parsed)
        return FALSE;
    return TRUE;
}

void SourceDeck::deepElementAdded(GstBin*, GstBin*, GstElement* el, gpointer user) {
    DeckLock g(user);
    SourceDeck* self = g.self;
    if (!self || self->hlsdemux_) return;
    // decodebin2 tries hlsdemux2 first and drops it (it needs a streams-aware bin)
    GstElementFactory* f = gst_element_get_factory(el);
    if (!f || std::strcmp(GST_OBJECT_NAME(f), "hlsdemux") != 0) return;
    self->hlsdemux_ = el;
    g_object_add_weak_pointer(G_OBJECT(el), reinterpret_cast<gpointer*>(&self->hlsdemux_));
    if (GstPad* sink = gst_element_get_static_pad(el, "sink")) {
        gst_pad_add_probe(sink, GstPadProbeType(GST_PAD_PROBE_TYPE_BUFFER | GST_PAD_PROBE_TYPE_EVENT_DOWNSTREAM),
                          &SourceDeck::manifestProbe, self->newLiveRef(), &SourceDeck::releaseLiveRef);
        gst_object_unref(sink);
    }
    self->applyVariant();
}

// The master playlist passes the demuxer's sink once: whether every variant
// carries the same audio decides how low a hidden picture may go.
GstPadProbeReturn SourceDeck::manifestProbe(GstPad*, GstPadProbeInfo* info, gpointer user) {
    DeckLock g(user);
    SourceDeck* self = g.self;
    if (!self) return GST_PAD_PROBE_REMOVE;
    if (GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER) {
        GstMapInfo m;
        GstBuffer* b = GST_PAD_PROBE_INFO_BUFFER(info);
        if (self->manifest_.size() < 65536 && gst_buffer_map(b, &m, GST_MAP_READ)) {
            self->manifest_.append(reinterpret_cast<const char*>(m.data), m.size);
            gst_buffer_unmap(b, &m);
        }
        return GST_PAD_PROBE_OK;
    }
    if (GST_EVENT_TYPE(GST_PAD_PROBE_INFO_EVENT(info)) != GST_EVENT_EOS) return GST_PAD_PROBE_OK;
    // CODECS="avc1.640032,mp4a.40.2": the audio half of every variant must match,
    // or audio comes from its own rendition (EXT-X-MEDIA TYPE=AUDIO)
    const std::string& t = self->manifest_;
    int same = 1;
    std::string first;
    bool any = false;
    int variants = 0;
    if (t.find("TYPE=AUDIO") == std::string::npos) {
        for (size_t at = t.find("#EXT-X-STREAM-INF"); at != std::string::npos; at = t.find("#EXT-X-STREAM-INF", at + 1)) {
            const size_t eol = t.find('\n', at);
            const std::string line = t.substr(at, eol == std::string::npos ? std::string::npos : eol - at);
            std::string audio;
            const size_t c = line.find("CODECS=\"");
            if (c != std::string::npos) {
                const size_t e = line.find('"', c + 8);
                const std::string codecs = line.substr(c + 8, e - c - 8);
                size_t p = 0;
                while (p <= codecs.size()) {
                    const size_t q = codecs.find(',', p);
                    const std::string one = codecs.substr(p, q == std::string::npos ? std::string::npos : q - p);
                    if (one.rfind("avc", 0) && one.rfind("hvc", 0) && one.rfind("hev", 0)
                        && one.rfind("vp0", 0) && one.rfind("av01", 0))
                        audio += one + ",";
                    if (q == std::string::npos) break;
                    p = q + 1;
                }
            } else {
                same = 0;   // no codecs: nothing says the audio is the same
            }
            ++variants;
            if (!any) { first = audio; any = true; }
            else if (audio != first) same = 0;
        }
        if (!any) same = 0;
        if (variants == 1) same = 1;   // nothing to choose between
    }
    self->audioSame_.store(same);
    std::fprintf(stderr, "[%9.1f] [%s] variants %s the same audio\n", meloLogMs(), self->name_.c_str(),
                 same ? "carry" : "may not carry");
    self->applyVariant();
    return GST_PAD_PROBE_REMOVE;
}

// connection-speed is read per fragment, so a change lands at the next one.
void SourceDeck::applyVariant() {
    if (!hlsdemux_ || !video_) return;
    const bool top = video_->shown() || audioSame_.load() != 1;
    g_object_set(hlsdemux_, "connection-speed", guint(top ? 4294967 : 1), nullptr);
}

void SourceDeck::setMuxedVideoShown(bool on) {
    if (!video_) return;
    {
        std::lock_guard<std::mutex> lk(live_->m);
        video_->setShown(on);
        applyVariant();
    }
}

bool SourceDeck::ownsVideoElement(GstObject* o) const {
    GstElement* b = video_ ? video_->branch() : nullptr;
    return b && o && (GST_OBJECT(b) == o || gst_object_has_as_ancestor(o, GST_OBJECT(b)));
}

GstPadProbeReturn SourceDeck::eosProbe(GstPad*, GstPadProbeInfo* info, gpointer user) {
    DeckLock g(user);
    SourceDeck* self = g.self;
    if (!self) return GST_PAD_PROBE_REMOVE;
    GstEvent* ev = GST_PAD_PROBE_INFO_EVENT(info);
    if (ev && GST_EVENT_TYPE(ev) == GST_EVENT_EOS) {
        // A seek at or past the end brings EOS and no buffer: it has landed. One
        // with a newer target behind it is asked again and its EOS dropped.
        std::function<void()> reseek;
        gulong segmentProbe = 0, bufferProbe = 0;
        {
            std::lock_guard<std::mutex> lock(self->seekMutex_);
            if (self->seekInFlight_ && self->seekSegmentSeen_.load(std::memory_order_acquire)) {
                if (self->requestedSeek_ != self->inFlightSeek_ && self->reseekCb_) {
                    self->seekSegmentSeen_.store(false, std::memory_order_release);
                    if (!self->reseekPosted_) {
                        self->reseekPosted_ = true;
                        reseek = self->reseekCb_;
                    }
                } else {
                    self->seekInFlight_ = false;
                    self->reseekPosted_ = false;
                    segmentProbe = std::exchange(self->seekSegmentProbeId_, 0);
                    bufferProbe = std::exchange(self->seekProbeId_, 0);
                }
            }
        }
        if (reseek) { reseek(); return GST_PAD_PROBE_DROP; }
        if (segmentProbe) gst_pad_remove_probe(self->ghostSrc_, segmentProbe);
        if (bufferProbe) gst_pad_remove_probe(self->ghostSrc_, bufferProbe);
        std::fprintf(stderr, "[%9.1f] [%s] EOS\n", meloLogMs(), self->name_.c_str());
        if (self->eosCb_) self->eosCb_();   // on GStreamer's streaming thread: the receiver marshals
    }
    return GST_PAD_PROBE_OK;
}

GstPadProbeReturn SourceDeck::firstBufProbe(GstPad*, GstPadProbeInfo*, gpointer user) {
    DeckLock g(user);
    SourceDeck* self = g.self;
    if (!self) return GST_PAD_PROBE_REMOVE;
    self->firstBufProbeId_ = 0;   // self-removing one-shot
    if (self->firstBufCb_) {
        auto cb = std::move(self->firstBufCb_);
        self->firstBufCb_ = nullptr;
        cb();   // NB: GStreamer streaming thread — marshal in the receiver
    }
    return GST_PAD_PROBE_REMOVE;
}
