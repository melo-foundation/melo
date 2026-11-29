#include "VideoDeck.h"
#include "TsContinuity.h"
#include <gst/video/video.h>
#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdio>
#include <cstring>
#include <thread>
#include "../core/HeapTrim.h"
#include "../core/LogClock.h"

static std::mutex s_teardownMutex;
static std::condition_variable s_teardownsCv;
static int s_teardownsActive = 0;
// the decoder warm-up: a worker still in the driver when the exit handlers run crashes
static bool s_warming = false;
static std::atomic<int> s_livePipelines{0};

// videoconvert's library core, for a renderer that cannot draw planes.
struct VideoDeck::RgbaConverter {
    std::mutex m;
    GstVideoConverter* conv = nullptr;
    GstVideoInfo in{}, out{};
    ~RgbaConverter() { if (conv) gst_video_converter_free(conv); }

    std::shared_ptr<const VideoPixels> convert(const GstVideoFrame* src) {
        std::lock_guard<std::mutex> lk(m);
        if (!conv || !gst_video_info_is_equal(&in, &src->info)) {
            if (conv) gst_video_converter_free(conv);
            in = src->info;
            // the converter refuses an output whose framerate or interlacing differs
            gst_video_info_set_interlaced_format(&out, GST_VIDEO_FORMAT_RGBA, in.interlace_mode,
                                                 in.width, in.height);
            out.fps_n = in.fps_n; out.fps_d = in.fps_d;
            out.par_n = in.par_n; out.par_d = in.par_d;
            conv = gst_video_converter_new(&in, &out, nullptr);
            if (!conv) return nullptr;
        }
        GstBuffer* buf = gst_buffer_new_allocate(nullptr, out.size, nullptr);
        auto* dst = new GstVideoFrame;
        if (!gst_video_frame_map(dst, &out, buf, GST_MAP_READWRITE)) {
            delete dst; gst_buffer_unref(buf); return nullptr;
        }
        gst_video_converter_frame(conv, src, dst);
        auto px = std::make_shared<VideoPixels>();
        px->width = in.width;
        px->height = in.height;
        px->planes[0] = {static_cast<const unsigned char*>(GST_VIDEO_FRAME_PLANE_DATA(dst, 0)),
                         in.width, in.height, int(GST_VIDEO_FRAME_PLANE_STRIDE(dst, 0))};
        px->keepAlive = std::shared_ptr<void>(nullptr, [dst, buf](void*) {
            gst_video_frame_unmap(dst); delete dst; gst_buffer_unref(buf);
        });
        return px;
    }
};

// The caps' colorimetry; without one, HD is BT.709 and SD is BT.601.
static VideoColor colorOf(const GstVideoInfo& info) {
    VideoColor c;
    switch (info.colorimetry.matrix) {
    case GST_VIDEO_COLOR_MATRIX_BT601: c.matrix = VideoMatrix::BT601; break;
    case GST_VIDEO_COLOR_MATRIX_BT2020: c.matrix = VideoMatrix::BT2020; break;
    case GST_VIDEO_COLOR_MATRIX_BT709: c.matrix = VideoMatrix::BT709; break;
    default: c.matrix = info.height > 576 ? VideoMatrix::BT709 : VideoMatrix::BT601; break;
    }
    c.fullRange = info.colorimetry.range == GST_VIDEO_COLOR_RANGE_0_255;
    return c;
}

gpointer VideoDeck::newLiveRef() { return new std::shared_ptr<Liveness>(live_); }
void VideoDeck::releaseLiveRef(gpointer p) { delete static_cast<std::shared_ptr<Liveness>*>(p); }

VideoDeck::VideoDeck(const std::string& uri, Output out) {
    static int n = 0;
    const int id = n++;
    auto nm = [&](const char* base) { return std::string(base) + std::to_string(id); };

    name_ = nm("vdeck");
    builtMs_ = meloLogMs();
    pipeline_ = gst_pipeline_new(name_.c_str());
    ++s_livePipelines;
    g_object_weak_ref(G_OBJECT(pipeline_), [](gpointer, GObject*) { --s_livePipelines; }, nullptr);
    GstElement* decode = gst_element_factory_make("uridecodebin", nm("vdec").c_str());
    queue_ = gst_element_factory_make("queue", nm("vq").c_str());
    GstElement* convert = gst_element_factory_make("videoconvert", nm("vconv").c_str());
    appsink_ = gst_element_factory_make("appsink", nm("vsink").c_str());
    g_object_set(decode, "uri", uri.c_str(), nullptr);
    if (uri.rfind("http", 0) == 0) meloFixTsContinuity(decode);   // HLS segments; see TsContinuity.h
    // A ring buffer puts qtdemux in pull mode; in push mode it refuses seeks in fragmented MP4.
    g_object_set(decode, "ring-buffer-max-size", guint64(32 * 1024 * 1024), nullptr);
    // A fixed read-ahead: uridecodebin would cut it to 2 s of the tagged bitrate, and each
    // fragment past that would reopen the connection twice.
    g_object_set(decode, "buffer-size", gint(kReadAheadBytes), nullptr);
    g_object_set(queue_, "max-size-buffers", 2u, "max-size-bytes", 0u, "max-size-time", guint64(0), nullptr);
    GstCaps* caps = gst_caps_from_string(out == Output::Planar ? "video/x-raw,format={NV12,I420}"
                                                               : "video/x-raw,format=RGBA");
    gst_app_sink_set_caps(GST_APP_SINK(appsink_), caps);
    gst_caps_unref(caps);
    // Nobody pulls in the callbacks: six queued frames block the decoder,
    // which is what keeps a hidden surface from decoding (and downloading) ahead.
    g_object_set(appsink_, "sync", FALSE, "max-buffers", 6u, "drop", FALSE,
                 "emit-signals", FALSE, nullptr);
    GstAppSinkCallbacks cbs{};
    cbs.new_preroll = &VideoDeck::onNewPreroll;
    cbs.new_sample = &VideoDeck::onNewSample;
    gst_app_sink_set_callbacks(GST_APP_SINK(appsink_), &cbs, newLiveRef(), &VideoDeck::releaseLiveRef);

    gst_bin_add_many(GST_BIN(pipeline_), decode, queue_, convert, appsink_, nullptr);
    gst_element_link_many(queue_, convert, appsink_, nullptr);
    g_signal_connect_data(decode, "pad-added", G_CALLBACK(onPadAdded), newLiveRef(),
                          [](gpointer d, GClosure*) { releaseLiveRef(d); }, GConnectFlags(0));
    GstPad* sinkPad = gst_element_get_static_pad(appsink_, "sink");
    gst_pad_add_probe(sinkPad, GST_PAD_PROBE_TYPE_EVENT_FLUSH,
                      &VideoDeck::flushProbe, newLiveRef(), &VideoDeck::releaseLiveRef);
    gst_object_unref(sinkPad);

    // Nobody watches this bus: only errors are kept, for failed(). A dropped message is
    // the handler's to unref; a leaked one holds its element, and so the pipeline and its decoder.
    bus_ = gst_element_get_bus(pipeline_);
    gst_bus_set_sync_handler(bus_, [](GstBus*, GstMessage* m, gpointer) {
        if (GST_MESSAGE_TYPE(m) == GST_MESSAGE_ERROR) return GST_BUS_PASS;
        gst_message_unref(m);
        return GST_BUS_DROP;
    }, nullptr, nullptr);

    // live before PAUSED: the preroll can arrive before the constructor returns
    { std::lock_guard<std::mutex> lk(live_->m); live_->self = this; }
    gst_element_set_state(pipeline_, GST_STATE_PAUSED);
    std::fprintf(stderr, "[%9.1f] [%s] built for %.90s\n", meloLogMs(), name_.c_str(), uri.c_str());
}

// The picture of a stream an audio deck already plays: a gate, then
// queue ! decodebin ! videoconvert ! appsink inside the host bin. The host's
// seeks and pauses are this branch's; nothing here seeks.
VideoDeck::VideoDeck(GstBin* host, Output out) {
    static int n = 0;
    const int id = n++;
    auto nm = [&](const char* base) { return std::string(base) + std::to_string(id); };
    name_ = nm("mvdeck");
    branch_ = gst_bin_new(name_.c_str());
    // Video off drops every compressed frame at the gate, so this branch's
    // decoder never prerolls; without this the host deck's PAUSED→PLAYING never
    // finishes and the audio sink waits in preroll forever (no audio at all).
    g_object_set(branch_, "async-handling", TRUE, nullptr);
    gate_ = gst_element_factory_make("queue", nm("mvgate").c_str());
    GstElement* decode = gst_element_factory_make("decodebin", nm("mvdec").c_str());
    queue_ = gst_element_factory_make("queue", nm("mvq").c_str());
    GstElement* convert = gst_element_factory_make("videoconvert", nm("mvconv").c_str());
    appsink_ = gst_element_factory_make("appsink", nm("mvsink").c_str());
    // Compressed frames are never dropped (a lost reference frame breaks the rest
    // of the GOP); decoded ones are, oldest first, when nothing draws. The gate
    // queue takes the compressed video as fast as the demuxer gives it: a video
    // branch that held the demuxer back would starve the audio behind it.
    g_object_set(gate_, "max-size-buffers", 0u, "max-size-bytes", guint(64 << 20),
                 "max-size-time", guint64(10 * GST_SECOND), nullptr);
    g_object_set(queue_, "max-size-buffers", 2u, "max-size-bytes", 0u, "max-size-time", guint64(0), nullptr);
    GstCaps* caps = gst_caps_from_string(out == Output::Planar ? "video/x-raw,format={NV12,I420}"
                                                               : "video/x-raw,format=RGBA");
    gst_app_sink_set_caps(GST_APP_SINK(appsink_), caps);
    gst_caps_unref(caps);
    // async off: the host pipeline never waits for this sink to preroll
    g_object_set(appsink_, "sync", FALSE, "async", FALSE, "max-buffers", 32u, "drop", TRUE,
                 "emit-signals", FALSE, nullptr);
    GstAppSinkCallbacks cbs{};
    cbs.new_preroll = &VideoDeck::onNewPreroll;
    cbs.new_sample = &VideoDeck::onNewSample;
    gst_app_sink_set_callbacks(GST_APP_SINK(appsink_), &cbs, newLiveRef(), &VideoDeck::releaseLiveRef);
    gst_bin_add_many(GST_BIN(branch_), gate_, decode, queue_, convert, appsink_, nullptr);
    gst_element_link(gate_, decode);
    gst_element_link_many(queue_, convert, appsink_, nullptr);
    g_signal_connect_data(decode, "pad-added", G_CALLBACK(onPadAdded), newLiveRef(),
                          [](gpointer d, GClosure*) { releaseLiveRef(d); }, GConnectFlags(0));
    GstPad* gateSink = gst_element_get_static_pad(gate_, "sink");
    GstPad* ghost = gst_ghost_pad_new("sink", gateSink);
    gst_object_unref(gateSink);
    gst_pad_set_active(ghost, TRUE);
    gst_element_add_pad(branch_, ghost);
    pace_->self = this;
    GstPad* gateSrc = gst_element_get_static_pad(gate_, "src");
    gst_pad_add_probe(gateSrc, GST_PAD_PROBE_TYPE_BUFFER, &VideoDeck::gateProbe,
                      new std::shared_ptr<Pace>(pace_), [](gpointer p) { delete static_cast<std::shared_ptr<Pace>*>(p); });
    gst_object_unref(gateSrc);
    // a flush must free a waiting frame: the flushing element waits for its thread
    gst_pad_add_probe(ghost, GST_PAD_PROBE_TYPE_EVENT_FLUSH, &VideoDeck::flushWakeProbe,
                      new std::shared_ptr<Pace>(pace_), [](gpointer p) { delete static_cast<std::shared_ptr<Pace>*>(p); });
    GstPad* sinkPad = gst_element_get_static_pad(appsink_, "sink");
    gst_pad_add_probe(sinkPad, GST_PAD_PROBE_TYPE_EVENT_FLUSH,
                      &VideoDeck::flushProbe, newLiveRef(), &VideoDeck::releaseLiveRef);
    gst_object_unref(sinkPad);
    // Decoded frames wait for the audio: a frame passes once the host's audio is
    // within kLead of it, so the picture never runs ahead and a hidden surface
    // drops frames instead of holding the stream.
    GstPad* paced = gst_element_get_static_pad(queue_, "src");
    gst_pad_add_probe(paced, GST_PAD_PROBE_TYPE_BUFFER, &VideoDeck::paceProbe,
                      new std::shared_ptr<Pace>(pace_), [](gpointer p) { delete static_cast<std::shared_ptr<Pace>*>(p); });
    GstPad* queued = gst_element_get_static_pad(queue_, "sink");
    gst_pad_add_probe(queued, GST_PAD_PROBE_TYPE_EVENT_FLUSH, &VideoDeck::flushWakeProbe,
                      new std::shared_ptr<Pace>(pace_), [](gpointer p) { delete static_cast<std::shared_ptr<Pace>*>(p); });
    gst_object_unref(queued);
    gst_object_unref(paced);
    gst_bin_add(host, branch_);
    { std::lock_guard<std::mutex> lk(live_->m); live_->self = this; }
    std::fprintf(stderr, "[%9.1f] [%s] built in %s\n", meloLogMs(), name_.c_str(), GST_OBJECT_NAME(host));
}

GstPad* VideoDeck::sinkPad() const { return branch_ ? gst_element_get_static_pad(branch_, "sink") : nullptr; }

void VideoDeck::setShown(bool on) {
    if (shown_.exchange(on) == on) return;
    if (on) {
        // frames decoded before the gate closed are stale; the picture starts at a keyframe
        std::lock_guard<std::mutex> lk(shownMutex_);
        while (GstSample* s = gst_app_sink_try_pull_sample(GST_APP_SINK(appsink_), 0)) gst_sample_unref(s);
        ring_.bumpGeneration();
        acceptGen_.store(ring_.generation());
        lastShown_ = {};
        needKey_.store(true);
    }
    std::fprintf(stderr, "[%9.1f] [%s] picture %s\n", meloLogMs(), name_.c_str(), on ? "on" : "off");
}

// Compressed frames leave the gate queue at the audio's pace, and closed, the
// gate drops them there; opened, it passes from the next keyframe. Dropped at
// once, they would let the demuxer read minutes ahead, and the picture would
// come back only when the audio caught up with it.
GstPadProbeReturn VideoDeck::gateProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user) {
    auto pace = *static_cast<std::shared_ptr<Pace>*>(user);
    GstBuffer* b = GST_PAD_PROBE_INFO_BUFFER(info);
    const GstClockTime t = GST_BUFFER_DTS_OR_PTS(b);
    std::unique_lock<std::mutex> lk(pace->m);
    if (GST_CLOCK_TIME_IS_VALID(t) && !pace->waitFor(lk, pad, pace->epoch, double(t) / GST_SECOND, kGateLead))
        return GST_PAD_PROBE_DROP;
    VideoDeck* self = pace->dead ? nullptr : pace->self;
    if (!self || !self->shown_.load()) return GST_PAD_PROBE_DROP;
    if (self->needKey_.load()) {
        if (GST_BUFFER_FLAG_IS_SET(b, GST_BUFFER_FLAG_DELTA_UNIT)) return GST_PAD_PROBE_DROP;
        self->needKey_.store(false);
        b = gst_buffer_make_writable(b);
        GST_BUFFER_FLAG_SET(b, GST_BUFFER_FLAG_DISCONT);
        GST_PAD_PROBE_INFO_DATA(info) = b;
    }
    ++self->framesIn_;
    return GST_PAD_PROBE_OK;
}

GstPadProbeReturn VideoDeck::paceProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user) {
    auto pace = *static_cast<std::shared_ptr<Pace>*>(user);
    const GstClockTime t = GST_BUFFER_PTS(GST_PAD_PROBE_INFO_BUFFER(info));
    if (!GST_CLOCK_TIME_IS_VALID(t)) return GST_PAD_PROBE_OK;
    const double pts = double(t) / GST_SECOND;
    std::unique_lock<std::mutex> lk(pace->m);
    return pace->waitFor(lk, pad, pace->epoch, pts, kLead) ? GST_PAD_PROBE_OK : GST_PAD_PROBE_DROP;
}

// Until the audio is within `lead` of ts. False when the wait was cut: a flush, a
// pad going inactive (a state change waits for this thread), or the deck gone.
bool VideoDeck::Pace::waitFor(std::unique_lock<std::mutex>& lk, GstPad* pad, uint64_t ep, double ts, double lead) {
    for (;;) {
        if (dead || epoch != ep || GST_PAD_IS_FLUSHING(pad)) return false;
        if (ts <= audio + lead) return true;
        cv.wait_for(lk, std::chrono::milliseconds(20));
    }
}

GstPadProbeReturn VideoDeck::flushWakeProbe(GstPad*, GstPadProbeInfo* info, gpointer user) {
    if (GST_EVENT_TYPE(GST_PAD_PROBE_INFO_EVENT(info)) != GST_EVENT_FLUSH_START) return GST_PAD_PROBE_OK;
    auto pace = *static_cast<std::shared_ptr<Pace>*>(user);
    { std::lock_guard<std::mutex> lk(pace->m); pace->audio = -1; ++pace->epoch; }
    pace->cv.notify_all();
    return GST_PAD_PROBE_OK;
}

void VideoDeck::audioAt(double pts) {
    { std::lock_guard<std::mutex> lk(pace_->m); pace_->audio = pts; }
    pace_->cv.notify_all();
}

// a flush (the host's seek) frees a waiting frame; it is the old place's and is dropped
void VideoDeck::audioFlushed() {
    { std::lock_guard<std::mutex> lk(pace_->m); pace_->audio = -1; ++pace_->epoch; }
    pace_->cv.notify_all();
}

// the audio ended first: the rest of the picture runs free
void VideoDeck::audioEnded() {
    { std::lock_guard<std::mutex> lk(pace_->m); pace_->audio = 1e12; }
    pace_->cv.notify_all();
}

VideoDeck::~VideoDeck() {
    { std::lock_guard<std::mutex> lk(live_->m); live_->self = nullptr; }
    { std::lock_guard<std::mutex> lk(pace_->m); pace_->dead = true; }
    pace_->cv.notify_all();
    if (branch_) return;   // the host bin owns and tears down the branch
    GstElement* pipeline = pipeline_;
    GstBus* bus = bus_;
    pipeline_ = nullptr;
    bus_ = nullptr;
    { std::lock_guard<std::mutex> l(s_teardownMutex); ++s_teardownsActive; }
    // NULL-ing waits for the streaming threads; a stuck network read would
    // hold the GUI thread, so it happens on a worker (as SourceDeck does).
    std::thread([pipeline, bus] {
        gst_element_set_state(pipeline, GST_STATE_NULL);
        gst_object_unref(bus);
        gst_object_unref(pipeline);
        std::unique_lock<std::mutex> l(s_teardownMutex);
        if (--s_teardownsActive > 0) return;
        s_teardownsCv.notify_all();
        l.unlock();
        // its frames and decoder buffers go back to the system: 25-30 MB a track change
        meloTrimHeap();
    }).detach();
}

int VideoDeck::livePipelines() { return s_livePipelines.load(); }

bool VideoDeck::joinAllTeardowns() {
    std::unique_lock<std::mutex> l(s_teardownMutex);
    if (!s_teardownsCv.wait_for(l, std::chrono::seconds(10), [] { return !s_warming; })) {
        std::fprintf(stderr, "[%9.1f] [vdeck] decoder warm-up still busy at exit\n", meloLogMs());
        return false;
    }
    if (!s_teardownsCv.wait_for(l, std::chrono::seconds(5), [] { return s_teardownsActive == 0; }))
        std::fprintf(stderr, "[%9.1f] [vdeck] %d teardown worker(s) still busy at exit\n", meloLogMs(),
                     s_teardownsActive);
    return true;
}

std::vector<std::string> VideoDeck::hardwareDecoders(const std::vector<std::string>& codecs) {
    std::vector<std::string> out;
    GList* all = gst_element_factory_list_get_elements(
        GST_ELEMENT_FACTORY_TYPE_DECODER | GST_ELEMENT_FACTORY_TYPE_MEDIA_VIDEO, GST_RANK_MARGINAL);
    for (const std::string& c : codecs) {
        GstCaps* caps = gst_caps_from_string(("video/x-" + c).c_str());
        GList* fit = gst_element_factory_list_filter(all, caps, GST_PAD_SINK, FALSE);
        for (GList* l = fit; l; l = l->next) {
            GstElementFactory* f = GST_ELEMENT_FACTORY(l->data);
            const gchar* klass = gst_element_factory_get_metadata(f, GST_ELEMENT_METADATA_KLASS);
            const std::string name = GST_OBJECT_NAME(f);
            if (klass && strstr(klass, "Hardware") && std::find(out.begin(), out.end(), name) == out.end())
                out.push_back(name);
        }
        gst_plugin_feature_list_free(fit);
        gst_caps_unref(caps);
    }
    gst_plugin_feature_list_free(all);
    return out;
}

void VideoDeck::warmDecoders(const std::vector<std::string>& codecs) {
    static std::atomic<bool> done{false};
    const std::vector<std::string> names = hardwareDecoders(codecs);
    if (names.empty() || done.exchange(true)) return;
    { std::lock_guard<std::mutex> l(s_teardownMutex); s_warming = true; }
    std::thread([names] {
        const double t0 = meloLogMs();
        for (const std::string& n : names) {
            if (GstElement* e = gst_element_factory_make(n.c_str(), nullptr)) {
                gst_element_set_state(e, GST_STATE_READY);
                gst_element_set_state(e, GST_STATE_NULL);
                gst_object_unref(e);
            }
        }
        std::string list;
        for (const std::string& n : names) list += (list.empty() ? "" : " ") + n;
        std::fprintf(stderr, "[%9.1f] [video] decoders warmed in %.0f ms: %s\n", meloLogMs(), meloLogMs() - t0,
                     list.c_str());
        std::lock_guard<std::mutex> l(s_teardownMutex);
        s_warming = false;
        s_teardownsCv.notify_all();
    }).detach();
}

void VideoDeck::start() {
    if (branch_) { std::lock_guard<std::mutex> lk(shownMutex_); started_ = true; return; }
    {
        std::lock_guard<std::mutex> lk(shownMutex_);
        // the preroll shows on the first tick, not after PLAYING renders it,
        // unless a parked seek means it is the wrong picture
        if (!lastShown_.px && appsink_ && pendingSeek_ < 0)
            if (GstSample* s = gst_app_sink_try_pull_preroll(GST_APP_SINK(appsink_), 0)) lastShown_ = wrap(s);
        started_ = true;
    }
    gst_element_set_state(pipeline_, GST_STATE_PLAYING);
}

// Every queued error is logged, not only the first.
bool VideoDeck::failed() {
    if (!bus_) return failed_;   // an embedded branch's errors are the host's (AudioEngine::handleBusError)
    while (GstMessage* m = gst_bus_pop_filtered(bus_, GST_MESSAGE_ERROR)) {
        GError* err = nullptr;
        gchar* dbg = nullptr;
        gst_message_parse_error(m, &err, &dbg);
        std::fprintf(stderr, "[%9.1f] [%s] error from %s: %s | %s\n", meloLogMs(), name_.c_str(),
                     GST_OBJECT_NAME(m->src), err ? err->message : "unknown", dbg ? dbg : "");
        if (err) g_error_free(err);
        g_free(dbg);
        failed_ = true;
        gst_message_unref(m);
    }
    return failed_;
}

void VideoDeck::onFirstFrame(std::function<void()> cb) {
    bool already;
    {
        std::lock_guard<std::mutex> lk(live_->m);
        firstFrameCb_ = cb;
        already = firstFired_.load();
    }
    if (already && cb) cb();
}

void VideoDeck::onSeekLanded(std::function<void()> cb) {
    std::lock_guard<std::mutex> lk(live_->m);
    seekLandedCb_ = std::move(cb);
}

bool VideoDeck::canSeek() const {
    GstState st = GST_STATE_NULL;
    gst_element_get_state(pipeline_, &st, nullptr, 0);
    return st == GST_STATE_PAUSED || st == GST_STATE_PLAYING;
}

void VideoDeck::sendSeek(double seconds) {
    seekTarget_.store(seconds);
    if (!seekInFlight_.exchange(true))
        gst_element_call_async(pipeline_, &VideoDeck::seekWorker, newLiveRef(), &VideoDeck::releaseLiveRef);
}

// Runs on a GStreamer pool thread; touches the deck only under live->m.
void VideoDeck::seekWorker(GstElement* pipeline, gpointer user) {
    auto ref = *static_cast<std::shared_ptr<Liveness>*>(user);
    for (;;) {
        double target;
        {
            std::lock_guard<std::mutex> lk(ref->m);
            if (!ref->self) return;
            target = ref->self->seekTarget_.exchange(-1);
            if (target < 0) {
                ref->self->seekInFlight_.store(false);
                // a target stored after the exchange saw the flag still set
                if (ref->self->seekTarget_.load() < 0 || ref->self->seekInFlight_.exchange(true)) return;
                continue;
            }
        }
        const bool ok = gst_element_seek_simple(pipeline, GST_FORMAT_TIME,
            GstSeekFlags(GST_SEEK_FLAG_FLUSH | GST_SEEK_FLAG_ACCURATE),
            gint64(target * GST_SECOND)) == TRUE;
        if (ok) {
            // the flush is done: the next sample is the new place's
            std::lock_guard<std::mutex> lk(ref->m);
            if (ref->self) ref->self->seekSentMs_.store(meloLogMs());
            continue;
        }
        std::lock_guard<std::mutex> lk(ref->m);
        if (!ref->self) return;
        ref->self->seekRefused_.store(true);
        // no FLUSH_STOP will come: frames from where the deck is are current again
        if (ref->self->seekTarget_.load() < 0)
            ref->self->acceptGen_.store(ref->self->ring_.generation());
        std::fprintf(stderr, "[%9.1f] [%s] seek refused at %.2f\n", meloLogMs(),
                     ref->self->name_.c_str(), target);
    }
}

bool VideoDeck::seekTo(double seconds) {
    std::lock_guard<std::mutex> lk(shownMutex_);
    starveFrom_ = -1;   // a seek starts its own wait
    if (branch_) {
        // the host's flushing seek already ran; frames from now on are the new place's
        ring_.bumpGeneration();
        acceptGen_.store(ring_.generation());
        return true;
    }
    // A started deck that never showed holds its own preroll through the seek.
    if (!lastShown_.px && appsink_ && started_)
        if (GstSample* s = gst_app_sink_try_pull_preroll(GST_APP_SINK(appsink_), 0)) lastShown_ = wrap(s);
    // frames pulled before FLUSH_STOP keep the old number; the last shown
    // picture holds until the first new one
    ring_.bumpGeneration();
    if (!canSeek()) {
        pendingSeek_ = seconds;   // sent by the next frameAt() once prerolled
        return true;
    }
    pendingSeek_ = -1;
    sendSeek(seconds);
    return true;
}

VideoFrame VideoDeck::wrap(GstSample* sample) {
    VideoFrame f;
    f.gen = acceptGen_.load();
    GstVideoInfo info;
    if (!gst_video_info_from_caps(&info, gst_sample_get_caps(sample))) { gst_sample_unref(sample); return f; }
    auto* vf = new GstVideoFrame;
    if (!gst_video_frame_map(vf, &info, gst_sample_get_buffer(sample), GST_MAP_READ)) {
        delete vf; gst_sample_unref(sample); return f;
    }
    auto px = std::make_shared<VideoPixels>();
    switch (GST_VIDEO_FRAME_FORMAT(vf)) {
    case GST_VIDEO_FORMAT_NV12: px->format = VideoFormat::NV12; break;
    case GST_VIDEO_FORMAT_I420: px->format = VideoFormat::I420; break;
    case GST_VIDEO_FORMAT_RGBA: px->format = VideoFormat::RGBA; break;
    default:   // the caps allow nothing else
        gst_video_frame_unmap(vf); delete vf; gst_sample_unref(sample); return f;
    }
    px->width = int(GST_VIDEO_FRAME_WIDTH(vf));
    px->height = int(GST_VIDEO_FRAME_HEIGHT(vf));
    px->planeCount = int(GST_VIDEO_FRAME_N_PLANES(vf));
    // plane sizes are GStreamer's (chroma rounds up on odd sizes), never computed here
    // plane p holds component p in RGBA, NV12 and I420, so COMP_WIDTH(p) is the plane's texels
    for (int p = 0; p < px->planeCount; ++p)
        px->planes[p] = {static_cast<const unsigned char*>(GST_VIDEO_FRAME_PLANE_DATA(vf, p)),
                         int(GST_VIDEO_FRAME_COMP_WIDTH(vf, p)), int(GST_VIDEO_FRAME_COMP_HEIGHT(vf, p)),
                         int(GST_VIDEO_FRAME_PLANE_STRIDE(vf, p))};
    px->color = colorOf(info);
    // the mapping and the sample live exactly as long as a frame refers to them
    px->keepAlive = std::shared_ptr<void>(nullptr, [vf, sample](void*) {
        gst_video_frame_unmap(vf); delete vf; gst_sample_unref(sample);
    });
    if (px->format != VideoFormat::RGBA) {
        if (!rgba_) rgba_ = std::make_shared<RgbaConverter>();
        // `keep` pins the mapping the closure reads, so a twin can be made after the deck is gone
        px->makeRgba = [conv = rgba_, vf, keep = px->keepAlive] { (void)keep; return conv->convert(vf); };
    }
    const GstClockTime pts = GST_BUFFER_PTS(gst_sample_get_buffer(sample));
    f.pts = GST_CLOCK_TIME_IS_VALID(pts) ? double(pts) / GST_SECOND : 0.0;
    px->pts = f.pts;
    f.px = px;
    return f;
}

void VideoDeck::pullInto(double limit) {
    if (!appsink_) return;
    for (;;) {
        const auto newest = ring_.newestPts();
        if (newest && *newest > limit) return;
        GstSample* s = started_ || branch_ ? gst_app_sink_try_pull_sample(GST_APP_SINK(appsink_), 0)
                                           : gst_app_sink_try_pull_preroll(GST_APP_SINK(appsink_), 0);
        if (!s) return;
        VideoFrame f = wrap(s);
        if (f.px) ring_.push(std::move(f));
        if (!started_ && !branch_) return;   // the preroll is one frame, until start()
    }
}

// A started separate deck owes a picture while it has none for the position:
// nothing yet, a seek not landed, or the newest frame over 0.5 s old. A deck
// past its last frame owes nothing.
void VideoDeck::noteStarved(double position, bool owed) {
    if (!owed) { starveFrom_ = -1; starved_.store(0); return; }
    if (starveFrom_ < 0 || position < starveFrom_) starveFrom_ = position;
    starved_.store(position - starveFrom_);
}

std::optional<VideoFrame> VideoDeck::frameAt(double position) {
    std::unique_lock<std::mutex> lk(shownMutex_);
    const bool tracked = !branch_ && started_;
    if (pendingSeek_ >= 0) {
        if (!canSeek()) {   // the pre-seek preroll must not show
            if (tracked) noteStarved(position, true);
            return std::nullopt;
        }
        // the audio moved on while the deck prerolled: the seek goes where it is now
        sendSeek(started_ ? std::max(pendingSeek_, position) : pendingSeek_);
        pendingSeek_ = -1;
    }
    pullInto(position + 0.02);
    if (auto f = ring_.take(position)) lastShown_ = *f;
    const bool ended = !branch_ && gst_app_sink_is_eos(GST_APP_SINK(appsink_));
    if (!lastShown_.px) {
        if (tracked) noteStarved(position, !ended);
        return std::nullopt;
    }
    const bool current = lastShown_.gen == ring_.generation();
    const double newest = ring_.newestPts().value_or(lastShown_.pts);
    if (tracked) noteStarved(position, !ended && (!current || position - newest > 0.5));
    // Over 0.5 s behind the audio, jump (at most once a second) rather than drain
    // the queue at several times real speed; a seek in flight is not behind, and
    // nor is a video past its last frame (a still tail, or shorter than the audio).
    if (!branch_ && current && !ended) {
        const gint64 now = g_get_monotonic_time();
        if (position - newest > 0.5 && now - lastCatchUpUs_ >= G_USEC_PER_SEC && !seekRefused_.load()) {
            lastCatchUpUs_ = now;
            std::fprintf(stderr, "[%9.1f] [%s] %.2f s behind, jumping to %.2f\n", meloLogMs(), name_.c_str(),
                         position - newest, position);
            VideoFrame held = lastShown_;
            held.behind = true;
            lk.unlock();
            seekTo(position);
            return held;
        }
    }
    VideoFrame shown = lastShown_;
    shown.behind = !current || (!branch_ && !ended && position - newest > 0.5);
    return shown;
}

// decodebin removes the decoders it tried and dropped: the one left is the one decoding.
static std::string videoDecoderIn(GstElement* bin) {
    std::string name = "none";
    if (!bin || !GST_IS_BIN(bin)) return name;
    GstIterator* it = gst_bin_iterate_recurse(GST_BIN(bin));
    GValue v = G_VALUE_INIT;
    while (gst_iterator_next(it, &v) == GST_ITERATOR_OK) {
        auto* e = GST_ELEMENT(g_value_get_object(&v));
        GstElementFactory* f = gst_element_get_factory(e);
        const gchar* klass = f ? gst_element_factory_get_metadata(f, GST_ELEMENT_METADATA_KLASS) : nullptr;
        if (klass && strstr(klass, "Decoder") && strstr(klass, "Video"))
            name = gst_plugin_feature_get_name(GST_PLUGIN_FEATURE(f));
        g_value_unset(&v);
    }
    gst_iterator_free(it);
    return name;
}

// A pad's negotiated video format, with its memory when that is not system memory.
static std::string padFormat(GstElement* e, const char* pad) {
    std::string out = "none";
    GstPad* p = e ? gst_element_get_static_pad(e, pad) : nullptr;
    GstCaps* caps = p ? gst_pad_get_current_caps(p) : nullptr;
    if (caps && gst_caps_get_size(caps) > 0) {
        const gchar* f = gst_structure_get_string(gst_caps_get_structure(caps, 0), "format");
        out = f ? f : "?";
        GstCapsFeatures* feat = gst_caps_get_features(caps, 0);
        if (feat && !gst_caps_features_is_equal(feat, GST_CAPS_FEATURES_MEMORY_SYSTEM_MEMORY))
            if (gchar* fs = gst_caps_features_to_string(feat)) { out += std::string(" (") + fs + ")"; g_free(fs); }
    }
    if (caps) gst_caps_unref(caps);
    if (p) gst_object_unref(p);
    return out;
}

// What the decoder gives and what the deck hands on: `format P010_10LE 1920x1080 bt709, drawn as NV12`.
static std::string streamFormat(GstElement* queue, GstElement* appsink) {
    std::string drawn = "none", size, color;
    GstPad* p = appsink ? gst_element_get_static_pad(appsink, "sink") : nullptr;
    GstCaps* caps = p ? gst_pad_get_current_caps(p) : nullptr;
    GstVideoInfo info;
    if (caps && gst_video_info_from_caps(&info, caps)) {
        drawn = gst_video_format_to_string(GST_VIDEO_INFO_FORMAT(&info));
        size = std::to_string(GST_VIDEO_INFO_WIDTH(&info)) + "x" + std::to_string(GST_VIDEO_INFO_HEIGHT(&info));
        if (gchar* c = gst_video_colorimetry_to_string(&info.colorimetry)) { color = c; g_free(c); }
    }
    if (caps) gst_caps_unref(caps);
    if (p) gst_object_unref(p);
    return padFormat(queue, "src") + " " + size + (color.empty() ? "" : " " + color) + ", drawn as " + drawn;
}

void VideoDeck::markArrival() {
    sawSample_.store(true);
    if (const double sent = seekSentMs_.exchange(0); sent > 0) {
        std::fprintf(stderr, "[%9.1f] [%s] seek landed in %.0f ms\n", meloLogMs(), name_.c_str(),
                     meloLogMs() - sent);
        if (seekLandedCb_) seekLandedCb_();
    }
    if (!firstFired_.exchange(true)) {
        std::fprintf(stderr, "[%9.1f] [%s] first frame, decoder %s\n", meloLogMs(), name_.c_str(),
                     videoDecoderIn(branch_ ? branch_ : pipeline_).c_str());
        std::fprintf(stderr, "[%9.1f] [%s] format %s\n", meloLogMs(), name_.c_str(),
                     streamFormat(queue_, appsink_).c_str());
        if (firstFrameCb_) firstFrameCb_();
    }
}

GstFlowReturn VideoDeck::onNewPreroll(GstAppSink*, gpointer user) {
    auto ref = *static_cast<std::shared_ptr<Liveness>*>(user);
    std::lock_guard<std::mutex> lk(ref->m);
    if (ref->self) ref->self->markArrival();
    return GST_FLOW_OK;
}

GstFlowReturn VideoDeck::onNewSample(GstAppSink*, gpointer user) {
    auto ref = *static_cast<std::shared_ptr<Liveness>*>(user);
    std::lock_guard<std::mutex> lk(ref->m);
    if (ref->self) ref->self->markArrival();
    return GST_FLOW_OK;
}

void VideoDeck::onPadAdded(GstElement*, GstPad* pad, gpointer user) {
    auto ref = *static_cast<std::shared_ptr<Liveness>*>(user);
    std::lock_guard<std::mutex> lk(ref->m);
    VideoDeck* self = ref->self;
    if (!self) return;
    GstCaps* caps = gst_pad_get_current_caps(pad);
    const bool isVideo = caps && g_str_has_prefix(
        gst_structure_get_name(gst_caps_get_structure(caps, 0)), "video/");
    if (caps) gst_caps_unref(caps);
    if (!isVideo) return;
    GstPad* sink = gst_element_get_static_pad(self->queue_, "sink");
    if (!gst_pad_is_linked(sink)) gst_pad_link(pad, sink);
    gst_object_unref(sink);
}

GstPadProbeReturn VideoDeck::flushProbe(GstPad*, GstPadProbeInfo* info, gpointer user) {
    if (GST_EVENT_TYPE(GST_PAD_PROBE_INFO_EVENT(info)) != GST_EVENT_FLUSH_STOP) return GST_PAD_PROBE_OK;
    auto ref = *static_cast<std::shared_ptr<Liveness>*>(user);
    std::lock_guard<std::mutex> lk(ref->m);
    if (ref->self) ref->self->acceptGen_.store(ref->self->ring_.generation());
    return GST_PAD_PROBE_OK;
}
