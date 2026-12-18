#include "SourceDeck.h"
#include "Leveling.h"
#include "PullRace.h"
#include "PcmHead.h"
#include "TsContinuity.h"
#include <gst/audio/audio.h>
#include <gst/base/gstbasetransform.h>
#include <gst/controller/controller.h>
#include <algorithm>
#include <chrono>
#include <climits>
#include <cmath>
#include <condition_variable>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <thread>
#include <utility>
#include <vector>
#include "../core/LogClock.h"
#include "StreamDemux.h"
#include "UriLog.h"

namespace {
GstPadProbeReturn meloFirstAudioProbe(GstPad*, GstPadProbeInfo*, gpointer) {
    std::fprintf(stderr, "[%9.1f] [timing] FIRST AUDIO\n", meloLogMs());
    return GST_PAD_PROBE_REMOVE;
}

void onHttpTypeFound(GstElement* typefind, guint, GstCaps* caps, gpointer) {
    if (!caps || gst_caps_get_size(caps) == 0) return;
    const gchar* name = gst_structure_get_name(gst_caps_get_structure(caps, 0));
    if (!name) return;
    if (std::strcmp(name, "video/quicktime") != 0
        && std::strcmp(name, "audio/x-m4a") != 0
        && std::strcmp(name, "video/mj2") != 0
        && std::strcmp(name, "application/x-3gp") != 0
        && std::strcmp(name, "audio/x-musepack") != 0)
        return;
    if (GstObject* parent = gst_element_get_parent(typefind)) {
        g_object_set(parent,
                     "ring-buffer-max-size", guint64(8 * 1024 * 1024),
                     "buffer-size", gint(2 * 1024 * 1024),
                     nullptr);
        gst_object_unref(parent);
    }
}

constexpr gsize kBpf = 8;

bool resyncs(int64_t padNext, guint64& jumpedAt, int64_t padAt, guint64 at, bool flagged,
             guint64 rate, guint64 alignNs, guint64 waitNs) {
    if (padNext < 0 || flagged) return true;
    const auto apart = [](guint64 x, guint64 y) { return x > y ? x - y : y - x; };
    if (guint64(std::llabs(padNext - padAt)) < gst_util_uint64_scale(alignNs, rate, GST_SECOND)) {
        jumpedAt = GST_CLOCK_TIME_NONE;
        return false;
    }
    if (waitNs == 0) return true;
    if (jumpedAt == GST_CLOCK_TIME_NONE) {
        const guint64 expected = gst_util_uint64_scale(guint64(padNext), GST_SECOND, rate);
        if (apart(expected, at) >= waitNs) return true;
        jumpedAt = expected;
        return false;
    }
    if (apart(at, jumpedAt) < waitNs) return false;
    jumpedAt = GST_CLOCK_TIME_NONE;
    return true;
}

void onDecodeElementAdded(GstBin*, GstElement* el, gpointer) {
    GstElementFactory* f = gst_element_get_factory(el);
    if (!f || std::strcmp(GST_OBJECT_NAME(f), "typefind") != 0) return;
    g_signal_connect(el, "have-type", G_CALLBACK(onHttpTypeFound), nullptr);
}
}

struct SourceDeck::DetachWait {
    std::mutex m;
    std::condition_variable cv;
    bool done = false;
    void signal() {
        { std::lock_guard<std::mutex> lk(m); done = true; }
        cv.notify_one();
    }
};

static std::mutex s_teardownMutex;
static std::condition_variable s_teardownsCv;
static int s_teardownsActive = 0;

SourceDeck::SourceDeck(GstElement* pipeline, GstElement* mixer, const std::string& uri, int rate,
                       bool deferLink)
    : uri_(uri), pipeline_(pipeline), mixer_(mixer) {
    rate_ = rate;
    out_->rate = rate;
    if (mixer_ && g_object_class_find_property(G_OBJECT_GET_CLASS(mixer_), "discont-wait"))
        g_object_get(mixer_, "alignment-threshold", &out_->alignNs, "discont-wait", &out_->waitNs, nullptr);
    clip_->rate = rate;
    clip_->alignNs = out_->alignNs;
    clip_->waitNs = out_->waitNs;
    static int n = 0;
    const int id = n++;
    auto nm = [&](const char* base) { return std::string(base) + std::to_string(id); };

    name_ = nm("deck");
    serial_ = id;
    bin_ = gst_bin_new(name_.c_str());

    GstElement* decode  = gst_element_factory_make("uridecodebin", nm("dec").c_str());
    convert_            = gst_element_factory_make("audioconvert", nm("conv").c_str());
    resample_           = gst_element_factory_make("audioresample", nm("resamp").c_str());
    GstElement* capsf   = gst_element_factory_make("capsfilter", nm("caps").c_str());
    gain_               = gst_element_factory_make("volume", nm("gain").c_str());
    capsf_ = capsf;
    volume_             = gst_element_factory_make("volume", nm("vol").c_str());
    g_object_set(resample_, "quality", kResampleQuality, nullptr);

    g_object_set(decode, "uri", uri.c_str(), nullptr);
    meloAvoidPullRace(decode);
    meloGuardStreamDemuxers(decode, uri);
    decode_ = decode;
    if (uri.rfind("http", 0) == 0) {
        meloFixTsContinuity(decode);
        g_signal_connect(decode, "element-added", G_CALLBACK(onDecodeElementAdded), nullptr);
    }

    GstCaps* caps = gst_caps_new_simple("audio/x-raw", "format", G_TYPE_STRING, "F32LE", "rate", G_TYPE_INT, rate,
                                        "channels", G_TYPE_INT, 2, "layout", G_TYPE_STRING, "interleaved", nullptr);
    g_object_set(capsf, "caps", caps, nullptr);
    gst_caps_unref(caps);

    gst_bin_add_many(GST_BIN(bin_), decode, convert_, resample_, capsf, gain_, volume_, nullptr);
    gst_element_link_many(convert_, resample_, capsf, gain_, volume_, nullptr);
    g_signal_connect_data(decode, "pad-added", G_CALLBACK(onPadAdded), newLiveRef(),
                          [](gpointer d, GClosure*) { releaseLiveRef(d); }, GConnectFlags(0));
    GstPad* convertSink = gst_element_get_static_pad(convert_, "sink");
    gst_pad_add_probe(convertSink, GST_PAD_PROBE_TYPE_EVENT_DOWNSTREAM, &SourceDeck::formatProbe, newLiveRef(),
                      &SourceDeck::releaseLiveRef);
    gst_object_unref(convertSink);
    GstPad* capsSrc = gst_element_get_static_pad(capsf, "src");
    gst_pad_add_probe(capsSrc, GstPadProbeType(GST_PAD_PROBE_TYPE_BUFFER | GST_PAD_PROBE_TYPE_EVENT_DOWNSTREAM
                                               | GST_PAD_PROBE_TYPE_EVENT_FLUSH),
                      &SourceDeck::clipProbe, new std::shared_ptr<Clip>(clip_),
                      [](gpointer p) { delete static_cast<std::shared_ptr<Clip>*>(p); });
    gst_pad_add_probe(capsSrc, GstPadProbeType(GST_PAD_PROBE_TYPE_BUFFER | GST_PAD_PROBE_TYPE_EVENT_DOWNSTREAM
                                               | GST_PAD_PROBE_TYPE_EVENT_FLUSH),
                      &SourceDeck::trailProbe, new std::shared_ptr<TrailState>(trail_),
                      [](gpointer p) { delete static_cast<std::shared_ptr<TrailState>*>(p); });
    gst_object_unref(capsSrc);
    meter_->clip = clip_;
    GstPad* resampleSink = gst_element_get_static_pad(resample_, "sink");
    gst_pad_add_probe(resampleSink, GstPadProbeType(GST_PAD_PROBE_TYPE_BUFFER | GST_PAD_PROBE_TYPE_EVENT_DOWNSTREAM
                                                    | GST_PAD_PROBE_TYPE_EVENT_FLUSH),
                      &SourceDeck::meterProbe, new std::shared_ptr<Meter>(meter_),
                      [](gpointer p) { delete static_cast<std::shared_ptr<Meter>*>(p); });
    gst_object_unref(resampleSink);
    GstPad* gainSink = gst_element_get_static_pad(gain_, "sink");
    gst_pad_add_probe(gainSink, GstPadProbeType(GST_PAD_PROBE_TYPE_BUFFER | GST_PAD_PROBE_TYPE_EVENT_FLUSH),
                      &SourceDeck::levelProbe, newLiveRef(), &SourceDeck::releaseLiveRef);
    gst_object_unref(gainSink);

    GstPad* volSrc = gst_element_get_static_pad(volume_, "src");
    ghostSrc_ = gst_ghost_pad_new("src", volSrc);
    gst_pad_set_active(ghostSrc_, TRUE);
    gst_element_add_pad(bin_, ghostSrc_);
    gst_object_unref(volSrc);
    gst_pad_add_probe(ghostSrc_, GstPadProbeType(GST_PAD_PROBE_TYPE_BUFFER | GST_PAD_PROBE_TYPE_EVENT_FLUSH
                                                 | GST_PAD_PROBE_TYPE_EVENT_DOWNSTREAM),
                      &SourceDeck::outputProbe, new std::shared_ptr<OutTimes>(out_),
                      [](gpointer p) { delete static_cast<std::shared_ptr<OutTimes>*>(p); });

    eosProbeId_ = gst_pad_add_probe(ghostSrc_, GST_PAD_PROBE_TYPE_EVENT_DOWNSTREAM,
                                    &SourceDeck::eosProbe, newLiveRef(), &SourceDeck::releaseLiveRef);

    gst_bin_add(GST_BIN(pipeline_), bin_);

    if (deferLink) {
        blockProbeId_ = gst_pad_add_probe(ghostSrc_,
            (GstPadProbeType)(GST_PAD_PROBE_TYPE_BLOCK | GST_PAD_PROBE_TYPE_BUFFER),
            &SourceDeck::readyProbe, newLiveRef(), &SourceDeck::releaseLiveRef);
    } else {
        linkToMixer(false);
        gst_pad_add_probe(ghostSrc_, GST_PAD_PROBE_TYPE_BUFFER,
                          &meloFirstAudioProbe, nullptr, nullptr);
    }

    std::fprintf(stderr, "[%9.1f] [%s] built for %.90s%s\n", meloLogMs(), name_.c_str(),
                 redactUri(QString::fromStdString(uri)).toUtf8().constData(), deferLink ? " (deferred link)" : "");

    { std::lock_guard<std::mutex> lk(live_->m); live_->self = this; }
}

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

gint64 SourceDeck::sampleAligned(gint64 ns) const {
    if (ns <= 0) return ns;
    const guint64 sample = gst_util_uint64_scale_round(guint64(ns), guint64(rate_), GST_SECOND);
    return gint64(gst_util_uint64_scale_ceil(sample, GST_SECOND, guint64(rate_)));
}

void SourceDeck::linkToMixer(bool withOffset) {
    if (withOffset)
        gst_pad_set_offset(ghostSrc_, sampleAligned(gint64(mixerTimelineNow())));
    mixerPad_ = gst_element_request_pad_simple(mixer_, "sink_%u");
    const GstPadLinkReturn r = gst_pad_link(ghostSrc_, mixerPad_);
    if (r != GST_PAD_LINK_OK)
        logLinkFailure("FAILED to link to mixer", r, ghostSrc_, mixerPad_);
}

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
    GstPad* pad = std::exchange(mixerPad_, nullptr);
    gst_element_release_request_pad(mixer_, pad);
    if (gst_pad_is_linked(ghostSrc_))
        gst_pad_unlink(ghostSrc_, pad);
    gst_object_unref(pad);
}

gpointer SourceDeck::newLiveRef() {
    return new std::shared_ptr<Liveness>(live_);
}
void SourceDeck::releaseLiveRef(gpointer p) {
    delete static_cast<std::shared_ptr<Liveness>*>(p);
}

GstPadProbeReturn SourceDeck::readyProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user) {
    DeckLock g(user);
    SourceDeck* self = g.self;
    if (!self) return GST_PAD_PROBE_REMOVE;
    if (self->joinHold_.load()) {
        if (self->joined_.load()) return GST_PAD_PROBE_REMOVE;
        const bool landed = !self->startPending_.load()
            || (self->startSeekSent_.load() && self->out_->flushes.load() > self->startSeekFlushes_.load());
        GstBuffer* buf = GST_PAD_PROBE_INFO_BUFFER(info);
        GstEvent* ev = landed && GST_BUFFER_PTS_IS_VALID(buf) ? gst_pad_get_sticky_event(pad, GST_EVENT_SEGMENT, 0) : nullptr;
        if (ev) {
            const GstSegment* seg = nullptr;
            gst_event_parse_segment(ev, &seg);
            const bool time = seg->format == GST_FORMAT_TIME;
            const guint64 rt = time ? gst_segment_to_running_time(seg, GST_FORMAT_TIME, GST_BUFFER_PTS(buf)) : GST_CLOCK_TIME_NONE;
            const guint64 st = time ? gst_segment_to_stream_time(seg, GST_FORMAT_TIME, GST_BUFFER_PTS(buf)) : GST_CLOCK_TIME_NONE;
            gst_event_unref(ev);
            const int64_t from = self->holdFromNs_.load();
            const double dur = double(gst_buffer_get_size(buf) / kBpf) / self->rate_;
            if (from >= 0 && GST_CLOCK_TIME_IS_VALID(st) && double(st) / GST_SECOND + dur <= double(from) / GST_SECOND)
                return GST_PAD_PROBE_DROP;
            if (GST_CLOCK_TIME_IS_VALID(rt)) {
                self->heldRt_ = rt;
                self->heldSt_.store(GST_CLOCK_TIME_IS_VALID(st) ? double(st) / GST_SECOND : -1.0);
                self->heldFlushes_.store(self->out_->flushes.load());
                self->startPending_.store(false);
                self->held_.store(true);
                std::fprintf(stderr, "[%9.1f] [%s] waiting to join, from %.6f s\n", meloLogMs(), self->name_.c_str(),
                             GST_CLOCK_TIME_IS_VALID(st) ? double(st) / GST_SECOND : -1.0);
            }
        }
        if (self->firstBufCb_) {
            auto cb = std::move(self->firstBufCb_);
            self->firstBufCb_ = nullptr;
            cb();
        }
        return GST_PAD_PROBE_OK;
    }
    std::fprintf(stderr, "[%9.1f] [timing] FIRST AUDIO\n", meloLogMs());
    self->blockProbeId_ = 0;
    self->linkToMixer(true);
    if (self->firstBufCb_) {
        auto cb = std::move(self->firstBufCb_);
        self->firstBufCb_ = nullptr;
        cb();
    }
    return GST_PAD_PROBE_REMOVE;
}

SourceDeck::~SourceDeck() {
    { std::lock_guard<std::mutex> lk(live_->m); live_->self = nullptr; }
    video_.reset();
    if (hlsdemux_) g_object_remove_weak_pointer(G_OBJECT(hlsdemux_), reinterpret_cast<gpointer*>(&hlsdemux_));

    eosCb_ = nullptr;
    {
        std::lock_guard<std::mutex> lk(levelMutex_);
        if (ramp_.curve) gst_object_unref(std::exchange(ramp_.curve, nullptr));
    }
    if (!bin_) return;

    if (eosProbeId_) gst_pad_remove_probe(ghostSrc_, eosProbeId_);
    if (firstBufProbeId_) gst_pad_remove_probe(ghostSrc_, firstBufProbeId_);
    if (blockProbeId_) gst_pad_remove_probe(ghostSrc_, blockProbeId_);
    if (seekSegmentProbeId_) gst_pad_remove_probe(ghostSrc_, seekSegmentProbeId_);
    if (seekProbeId_) gst_pad_remove_probe(ghostSrc_, seekProbeId_);
    if (listenProbeId_) {
        GstPad* capsSrc = gst_element_get_static_pad(capsf_, "src");
        gst_pad_remove_probe(capsSrc, listenProbeId_);
        gst_object_unref(capsSrc);
    }
    if (listenHead_) listenHead_->abandon();

    unlinkFromMixer();

    gst_object_ref(bin_);
    gst_bin_remove(GST_BIN(pipeline_), bin_);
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

namespace {
template <typename Points>
GstControlSource* bindCurve(GstElement* el, const Points& points) {
    GstControlSource* cs = gst_interpolation_control_source_new();
    g_object_set(cs, "mode", GST_INTERPOLATION_MODE_LINEAR, nullptr);
    for (const auto& [at, level] : points)
        gst_timed_value_control_source_set(GST_TIMED_VALUE_CONTROL_SOURCE(cs), GstClockTime(at), level);
    gst_object_add_control_binding(GST_OBJECT(el), gst_direct_control_binding_new_absolute(GST_OBJECT(el), "volume", cs));
    gst_base_transform_set_passthrough(GST_BASE_TRANSFORM(el), FALSE);
    return cs;
}
void unbind(GstElement* el, double level) {
    if (GstControlBinding* b = gst_object_get_control_binding(GST_OBJECT(el), "volume")) {
        gst_object_remove_control_binding(GST_OBJECT(el), b);
        gst_object_unref(b);
    }
    g_object_set(el, "volume", level, nullptr);
    if (level == 1.0) gst_base_transform_set_passthrough(GST_BASE_TRANSFORM(el), TRUE);
}
constexpr gint64 kUnknownOffset = INT64_MIN;
}

int SourceDeck::resampleQuality() const {
    gint q = -1;
    if (resample_) g_object_get(resample_, "quality", &q, nullptr);
    return q;
}

double SourceDeck::gain() const {
    std::lock_guard<std::mutex> lk(levelMutex_);
    return ramp_.target;
}

bool SourceDeck::gainSettled() const {
    std::lock_guard<std::mutex> lk(levelMutex_);
    return !ramp_.pending && !ramp_.active;
}

void SourceDeck::setGain(double linear) {
    std::lock_guard<std::mutex> lk(levelMutex_);
    ramp_.pending = false;
    ramp_.target = linear;
    if (ramp_.active) {
        ramp_.setPending = true;
        ramp_.setLevel = linear;
    } else if (gain_) {
        g_object_set(gain_, "volume", linear, nullptr);
    }
}

void SourceDeck::rampGain(double linear, double seconds) {
    if (seconds <= 0) { setGain(linear); return; }
    std::lock_guard<std::mutex> lk(levelMutex_);
    ramp_.target = linear;
    ramp_.seconds = seconds;
    ramp_.pending = true;
}

void SourceDeck::unbindRamp(double level) {
    if (gain_) unbind(gain_, level);
    if (ramp_.curve) gst_object_unref(std::exchange(ramp_.curve, nullptr));
    ramp_.active = false;
}

double SourceDeck::fadeValue(double progress) const {
    const double p = std::clamp(progress, 0.0, 1.0);
    if (fade_.linear) return fade_.in ? p : 1 - p;
    const double a = p * M_PI / 2;
    return fade_.in ? std::sin(a) : std::cos(a);
}

void SourceDeck::startFade(bool fadeIn, double seconds, double from, bool linear) {
    std::lock_guard<std::mutex> lk(levelMutex_);
    startFadeLocked(fadeIn, seconds, from, linear);
}

void SourceDeck::startFadeLocked(bool fadeIn, double seconds, double from, bool linear) {
    fade_ = {};
    fade_.active = true;
    fade_.in = fadeIn;
    fade_.linear = linear;
    fade_.length = std::max<gint64>(1, gint64(seconds * GST_SECOND));
    fade_.reached = std::clamp(from, 0.0, 1.0);
    fade_.anchorPending = true;
    fadeLevelPending_ = false;
    if (!fadeBound_) g_object_set(volume_, "volume", fadeValue(fade_.reached), nullptr);
}

void SourceDeck::startFadeAt(bool fadeIn, double seconds, double streamSeconds, bool linear) {
    std::lock_guard<std::mutex> lk(levelMutex_);
    startFadeLocked(fadeIn, seconds, 0, linear);
    fade_.fixed = std::max<gint64>(0, gint64(std::llround(streamSeconds * GST_SECOND)));
}

void SourceDeck::endFade(double level) {
    std::lock_guard<std::mutex> lk(levelMutex_);
    endFadeLocked(level);
}

void SourceDeck::endFadeLocked(double level) {
    fade_ = {};
    if (fadeBound_) {
        fadeLevelPending_ = true;
        fadeLevel_ = level;
    } else if (volume_) {
        g_object_set(volume_, "volume", level, nullptr);
    }
}

void SourceDeck::holdFade() {
    std::lock_guard<std::mutex> lk(levelMutex_);
    if (fade_.active) endFadeLocked(fadeValue(fade_.reached));
}

double SourceDeck::fadeProgress() const {
    std::lock_guard<std::mutex> lk(levelMutex_);
    return fade_.active ? fade_.reached : 0.0;
}

bool SourceDeck::fadeDone() const {
    const gint64 now = gint64(mixerTimelineNow());
    std::lock_guard<std::mutex> lk(levelMutex_);
    if (!fade_.active) return true;
    if (out_->ended.load()) return now >= out_->mixerEnd.load();
    if (fade_.anchorPending) return false;
    const gint64 offset = out_->streamToMixer.load();
    return offset != kUnknownOffset && now >= fade_.anchor + fade_.length + offset;
}

void SourceDeck::installFadeCurve(gint64 at) {
    constexpr gint64 kStep = 20 * GST_MSECOND;
    fade_.anchor = fade_.fixed >= 0 ? fade_.fixed : at - gint64(fade_.reached * double(fade_.length));
    const gint64 end = fade_.anchor + fade_.length;
    std::vector<std::pair<gint64, double>> points;
    points.reserve(size_t(fade_.length / kStep) + 4);
    const double from = fadeValue(double(at - fade_.anchor) / double(fade_.length));
    if (at > 0) points.emplace_back(0, from);
    points.emplace_back(at, from);
    if (fade_.anchor > at) points.emplace_back(fade_.anchor, from);
    for (gint64 t = fade_.anchor + kStep; t < end; t += kStep)
        if (t > at) points.emplace_back(t, fadeValue(double(t - fade_.anchor) / double(fade_.length)));
    if (end > at) points.emplace_back(end, fadeValue(1));
    gst_object_unref(bindCurve(volume_, points));
    fadeBound_ = true;
    fade_.anchorPending = false;
}

void SourceDeck::applyPendingLevels() {
    if (fadeLevelPending_) {
        unbind(volume_, fadeLevel_);
        fadeBound_ = false;
        fadeLevelPending_ = false;
    }
    if (ramp_.setPending) {
        unbindRamp(ramp_.setLevel);
        ramp_.setPending = false;
    }
}

GstPadProbeReturn SourceDeck::levelProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user) {
    DeckLock g(user);
    SourceDeck* self = g.self;
    if (!self) return GST_PAD_PROBE_OK;
    std::lock_guard<std::mutex> lk(self->levelMutex_);
    if (!(GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER)) {
        if (GST_EVENT_TYPE(GST_PAD_PROBE_INFO_EVENT(info)) == GST_EVENT_FLUSH_STOP) {
            self->applyPendingLevels();
            if (self->fade_.active) self->fade_.anchorPending = true;
            Ramp& r = self->ramp_;
            if (r.active) {
                double level = r.target;
                if (r.pending && r.reachedAt >= 0)
                    gst_control_source_get_value(r.curve, GstClockTime(r.reachedAt), &level);
                self->unbindRamp(level);
            }
        }
        return GST_PAD_PROBE_OK;
    }
    self->applyPendingLevels();
    if (!self->fade_.active && !self->ramp_.pending && !self->ramp_.active) return GST_PAD_PROBE_OK;
    GstBuffer* buf = GST_PAD_PROBE_INFO_BUFFER(info);
    if (!GST_BUFFER_PTS_IS_VALID(buf)) return GST_PAD_PROBE_OK;
    GstEvent* ev = gst_pad_get_sticky_event(pad, GST_EVENT_SEGMENT, 0);
    if (!ev) return GST_PAD_PROBE_OK;
    const GstSegment* seg = nullptr;
    gst_event_parse_segment(ev, &seg);
    const guint64 st = seg->format == GST_FORMAT_TIME
        ? gst_segment_to_stream_time(seg, GST_FORMAT_TIME, GST_BUFFER_PTS(buf)) : GST_CLOCK_TIME_NONE;
    gst_event_unref(ev);
    if (!GST_CLOCK_TIME_IS_VALID(st)) return GST_PAD_PROBE_OK;
    const gint64 at = gint64(st);
    const gint64 end = at + (GST_BUFFER_DURATION_IS_VALID(buf) ? gint64(GST_BUFFER_DURATION(buf)) : 0);

    Ramp& r = self->ramp_;
    if (r.pending) {
        double from = 1.0;
        if (!r.curve || !gst_control_source_get_value(r.curve, GstClockTime(at), &from))
            g_object_get(self->gain_, "volume", &from, nullptr);
        r.pending = false;
        r.active = true;
        r.end = at + gint64(r.seconds * GST_SECOND);
        std::vector<std::pair<gint64, double>> points;
        if (at > 0) points.emplace_back(0, from);
        points.emplace_back(at, from);
        points.emplace_back(r.end, r.target);
        if (r.curve) gst_object_unref(r.curve);
        r.curve = bindCurve(self->gain_, points);
    } else if (r.active && at >= r.end) {
        self->unbindRamp(r.target);
    }
    r.reachedAt = r.active ? end : -1;

    Fade& f = self->fade_;
    if (f.active) {
        if (f.anchorPending) self->installFadeCurve(at);
        f.reached = std::clamp(double(end - f.anchor) / double(f.length), 0.0, 1.0);
    }
    return GST_PAD_PROBE_OK;
}

void SourceDeck::setStartOffset(GstClockTime runningTime) {
    if (ghostSrc_) gst_pad_set_offset(ghostSrc_, (gint64)runningTime);
}

void SourceDeck::setEndAt(double streamSeconds) {
    clip_->endNs.store(streamSeconds < 0 ? -1 : int64_t(std::llround(streamSeconds * GST_SECOND)));
}

double SourceDeck::expectedEnd() const {
    const int64_t end = clip_->endNs.load();
    return end >= 0 ? double(end) / GST_SECOND : knownDuration_.load();
}

void SourceDeck::waitForJoin(double startAt) {
    startPending_.store(startAt > 0);
    joinHold_.store(true);
}

void SourceDeck::holdForSeek(double from) {
    holdFromNs_.store(from < 0 ? -1 : int64_t(std::llround(from * GST_SECOND)));
    held_.store(false);
    startSeekSent_.store(false);
    startPending_.store(true);
    joinHold_.store(true);
}

void SourceDeck::setRate(int rate) {
    if (rate <= 0 || rate == rate_ || !joinHold_.load() || joined_.load()) return;
    rate_ = rate;
    out_->rate = rate;
    clip_->rate = rate;
    GstCaps* caps = gst_caps_new_simple("audio/x-raw", "format", G_TYPE_STRING, "F32LE", "rate", G_TYPE_INT, rate,
                                        "channels", G_TYPE_INT, 2, "layout", G_TYPE_STRING, "interleaved", nullptr);
    g_object_set(capsf_, "caps", caps, nullptr);
    gst_caps_unref(caps);
}

double SourceDeck::trailEnd() const {
    std::lock_guard<std::mutex> lk(trail_->m);
    return trail_->t.start < 0 ? -1 : trail_->t.start + double(trail_->t.s.size()) / kTrailRate;
}

DeckTrail SourceDeck::trail() const {
    std::lock_guard<std::mutex> lk(trail_->m);
    return trail_->t;
}

GstPadProbeReturn SourceDeck::trailProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user) {
    TrailState& tr = **static_cast<std::shared_ptr<TrailState>*>(user);
    if (!(GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER)) {
        GstEvent* ev = GST_PAD_PROBE_INFO_EVENT(info);
        std::lock_guard<std::mutex> lk(tr.m);
        if (GST_EVENT_TYPE(ev) == GST_EVENT_FLUSH_STOP) tr.next = -1;
        else if (GST_EVENT_TYPE(ev) == GST_EVENT_CAPS) {
            GstCaps* caps = nullptr;
            gst_event_parse_caps(ev, &caps);
            GstAudioInfo ai;
            tr.rate = caps && gst_audio_info_from_caps(&ai, caps) ? GST_AUDIO_INFO_RATE(&ai) : 0;
            tr.next = -1;
        }
        return GST_PAD_PROBE_OK;
    }
    std::lock_guard<std::mutex> lk(tr.m);
    if (tr.rate <= 0) return GST_PAD_PROBE_OK;
    GstBuffer* buf = GST_PAD_PROBE_INFO_BUFFER(info);
    if (!GST_BUFFER_PTS_IS_VALID(buf)) return GST_PAD_PROBE_OK;
    GstEvent* ev = gst_pad_get_sticky_event(pad, GST_EVENT_SEGMENT, 0);
    if (!ev) return GST_PAD_PROBE_OK;
    const GstSegment* seg = nullptr;
    gst_event_parse_segment(ev, &seg);
    const guint64 st = seg->format == GST_FORMAT_TIME ? gst_segment_to_stream_time(seg, GST_FORMAT_TIME, GST_BUFFER_PTS(buf))
                                                      : GST_CLOCK_TIME_NONE;
    gst_event_unref(ev);
    if (!GST_CLOCK_TIME_IS_VALID(st)) return GST_PAD_PROBE_OK;
    const double at = double(st) / GST_SECOND;
    if (tr.next < 0 || std::abs(at - tr.next) > 0.002) {
        tr.t = {at, {}};
        tr.phase = tr.sum = 0;
        tr.n = 0;
    }
    GstMapInfo map;
    if (!gst_buffer_map(buf, &map, GST_MAP_READ)) return GST_PAD_PROBE_OK;
    const float* f = reinterpret_cast<const float*>(map.data);
    const gsize frames = map.size / kBpf;
    const double step = double(kTrailRate) / tr.rate;
    for (gsize i = 0; i < frames; ++i) {
        tr.sum += 0.5 * (f[2 * i] + f[2 * i + 1]);
        ++tr.n;
        tr.phase += step;
        if (tr.phase >= 1) {
            tr.t.s.push_back(float(tr.sum / tr.n));
            tr.phase -= 1;
            tr.sum = 0;
            tr.n = 0;
        }
    }
    gst_buffer_unmap(buf, &map);
    tr.next = at + double(frames) / tr.rate;
    constexpr size_t kKeep = 3 * kTrailRate;
    if (tr.t.s.size() > kKeep + kTrailRate) {
        const size_t drop = tr.t.s.size() - kKeep;
        tr.t.s.erase(tr.t.s.begin(), tr.t.s.begin() + std::ptrdiff_t(drop));
        tr.t.start += double(drop) / kTrailRate;
    }
    return GST_PAD_PROBE_OK;
}

bool SourceDeck::ready() const {
    return joinHold_.load() && held_.load() && !joined_.load() && heldFlushes_.load() == out_->flushes.load();
}

void SourceDeck::joinAt(GstClockTime mixerNs) {
    std::lock_guard<std::mutex> lk(live_->m);
    if (!live_->self || !ready()) return;
    if (!GST_CLOCK_TIME_IS_VALID(mixerNs)) mixerNs = GstClockTime(sampleAligned(gint64(mixerTimelineNow())));
    joined_.store(true);
    gst_pad_set_offset(ghostSrc_, gint64(mixerNs) - gint64(heldRt_));
    linkToMixer(false);
    std::fprintf(stderr, "[%9.1f] [%s] joined at %.6f s of the mixer's timeline\n", meloLogMs(), name_.c_str(),
                 double(mixerNs) / GST_SECOND);
    if (blockProbeId_) gst_pad_remove_probe(ghostSrc_, std::exchange(blockProbeId_, 0));
}

bool SourceDeck::drained() const {
    if (!out_->ended.load()) return false;
    const int64_t end = out_->mixerEnd.load();
    return end < 0 || gint64(mixerTimelineNow()) >= end;
}

GstPadProbeReturn SourceDeck::clipProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user) {
    Clip& c = **static_cast<std::shared_ptr<Clip>*>(user);
    if (c.sending) return GST_PAD_PROBE_OK;
    if (!(GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER)) {
        const GstEventType type = GST_EVENT_TYPE(GST_PAD_PROBE_INFO_EVENT(info));
        if (type == GST_EVENT_FLUSH_STOP) {
            c.ended.store(false);
            c.next = -1;
            c.jumpedAt = GST_CLOCK_TIME_NONE;
        } else if (type == GST_EVENT_SEGMENT) {
            c.next = -1;
        } else if (type == GST_EVENT_EOS && c.ended.load()) {
            return GST_PAD_PROBE_DROP;
        }
        return GST_PAD_PROBE_OK;
    }
    if (c.ended.load()) return GST_PAD_PROBE_DROP;
    const auto end = [&](GstBuffer* last) {
        c.sending = true;
        if (last) gst_pad_push(pad, last);
        gst_pad_push_event(pad, gst_event_new_eos());
        c.sending = false;
        c.ended.store(true);
        return GST_PAD_PROBE_DROP;
    };
    GstBuffer* buf = GST_PAD_PROBE_INFO_BUFFER(info);
    if (!GST_BUFFER_PTS_IS_VALID(buf)) return GST_PAD_PROBE_OK;
    GstEvent* ev = gst_pad_get_sticky_event(pad, GST_EVENT_SEGMENT, 0);
    if (!ev) return GST_PAD_PROBE_OK;
    const GstSegment* seg = nullptr;
    gst_event_parse_segment(ev, &seg);
    const guint64 pts = GST_BUFFER_PTS(buf), rate = guint64(c.rate);
    const gsize frames = gst_buffer_get_size(buf) / kBpf;
    guint64 st = GST_CLOCK_TIME_NONE;
    if (seg->format == GST_FORMAT_TIME && seg->start <= pts) {
        const int64_t padAt = int64_t(gst_util_uint64_scale(pts - seg->start, rate, GST_SECOND));
        if (resyncs(c.next, c.jumpedAt, padAt, pts - seg->start,
                    GST_BUFFER_IS_DISCONT(buf) || GST_BUFFER_FLAG_IS_SET(buf, GST_BUFFER_FLAG_RESYNC),
                    rate, c.alignNs, c.waitNs))
            c.next = padAt;
        st = gst_segment_to_stream_time(seg, GST_FORMAT_TIME,
                                        seg->start + gst_util_uint64_scale(guint64(c.next), GST_SECOND, rate));
        c.next += int64_t(frames);
    }
    gst_event_unref(ev);
    const int64_t endNs = c.endNs.load();
    if (endNs < 0 || !GST_CLOCK_TIME_IS_VALID(st)) return GST_PAD_PROBE_OK;
    const guint64 upTo = endNs <= int64_t(st) ? 0 : gst_util_uint64_scale_round(guint64(endNs) - st, guint64(c.rate), GST_SECOND);
    if (upTo > frames) return GST_PAD_PROBE_OK;
    const gsize keep = gsize(upTo);
    if (keep == 0) return end(nullptr);
    if (keep == frames) return end(gst_buffer_ref(buf));
    buf = gst_audio_buffer_truncate(buf, gint(kBpf), 0, keep);
    GST_BUFFER_DURATION(buf) = gst_util_uint64_scale(keep, GST_SECOND, guint64(c.rate));
    GST_PAD_PROBE_INFO_DATA(info) = buf;
    return end(gst_buffer_ref(buf));
}

void SourceDeck::onEos(std::function<void()> cb) {
    eosCb_ = std::move(cb);
}

void SourceDeck::onFirstBuffer(std::function<void()> cb) {
    firstBufCb_ = std::move(cb);
    if (!blockProbeId_)
        firstBufProbeId_ = gst_pad_add_probe(ghostSrc_, GST_PAD_PROBE_TYPE_BUFFER,
                                             &SourceDeck::firstBufProbe, newLiveRef(), &SourceDeck::releaseLiveRef);
}

void SourceDeck::onReseekNeeded(std::function<void()> cb) {
    reseekCb_ = std::move(cb);
}

void SourceDeck::listen(std::shared_ptr<PcmHead> head, std::function<void(bool, double)> done) {
    if (!bin_ || !capsf_ || !head) return;
    std::lock_guard<std::mutex> lk(live_->m);
    if (listenHead_) listenHead_->abandon();
    listenHead_ = std::move(head);
    listenDone_ = std::move(done);
    if (listenProbeId_) return;
    GstPad* src = gst_element_get_static_pad(capsf_, "src");
    listenProbeId_ = gst_pad_add_probe(src, GstPadProbeType(GST_PAD_PROBE_TYPE_BUFFER | GST_PAD_PROBE_TYPE_EVENT_DOWNSTREAM
                                                            | GST_PAD_PROBE_TYPE_EVENT_FLUSH),
                                       &SourceDeck::listenProbe, newLiveRef(), &SourceDeck::releaseLiveRef);
    gst_object_unref(src);
}

void SourceDeck::listenFrom(double seconds) {
    std::lock_guard<std::mutex> lk(live_->m);
    if (listenHead_) listenHead_->startFrom(seconds);
}

void SourceDeck::finishListening() {
    std::lock_guard<std::mutex> lk(live_->m);
    if (!listenHead_) return;
    listenHead_->finish();
    const bool ok = listenHead_->done();
    const double from = listenHead_->startedAt();
    std::fprintf(stderr, "[%9.1f] [%s] listened: %s at the end\n", meloLogMs(), name_.c_str(), ok ? "done" : "abandoned");
    auto done = std::move(listenDone_);
    listenDone_ = nullptr;
    listenHead_.reset();
    if (done) done(ok, from);
}

GstPadProbeReturn SourceDeck::listenProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user) {
    DeckLock g(user);
    SourceDeck* self = g.self;
    if (!self) return GST_PAD_PROBE_REMOVE;
    if (!self->listenHead_) { self->listenProbeId_ = 0; return GST_PAD_PROBE_REMOVE; }
    PcmHead& head = *self->listenHead_;
    const auto readCaps = [self](GstCaps* caps) {
        GstAudioInfo ai;
        const bool f32 = caps && gst_audio_info_from_caps(&ai, caps) && GST_AUDIO_INFO_FORMAT(&ai) == GST_AUDIO_FORMAT_F32
                         && GST_AUDIO_INFO_LAYOUT(&ai) == GST_AUDIO_LAYOUT_INTERLEAVED;
        self->listenRate_ = f32 ? GST_AUDIO_INFO_RATE(&ai) : 0;
        self->listenChannels_ = f32 ? GST_AUDIO_INFO_CHANNELS(&ai) : 0;
        self->listenCapsRead_ = true;
    };
    if (GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER) {
        if (!self->listenCapsRead_) {
            GstCaps* caps = gst_pad_get_current_caps(pad);
            readCaps(caps);
            if (caps) gst_caps_unref(caps);
        }
        if (!self->listenRate_ || !self->listenChannels_) {
            head.abandon();
        } else {
            GstBuffer* buf = GST_PAD_PROBE_INFO_BUFFER(info);
            double at = -1;
            if (GST_BUFFER_PTS_IS_VALID(buf)) {
                if (GstEvent* ev = gst_pad_get_sticky_event(pad, GST_EVENT_SEGMENT, 0)) {
                    const GstSegment* seg = nullptr;
                    gst_event_parse_segment(ev, &seg);
                    if (seg->format == GST_FORMAT_TIME) {
                        const guint64 st = gst_segment_to_stream_time(seg, GST_FORMAT_TIME, GST_BUFFER_PTS(buf));
                        if (GST_CLOCK_TIME_IS_VALID(st)) at = double(st) / GST_SECOND;
                    }
                    gst_event_unref(ev);
                }
            }
            GstMapInfo m;
            if (gst_buffer_map(buf, &m, GST_MAP_READ)) {
                const size_t frames = m.size / (sizeof(float) * size_t(self->listenChannels_));
                head.push(reinterpret_cast<const float*>(m.data), frames, self->listenRate_, self->listenChannels_, at);
                gst_buffer_unmap(buf, &m);
            }
        }
    } else if (GstEvent* ev = GST_PAD_PROBE_INFO_EVENT(info)) {
        if (GST_EVENT_TYPE(ev) == GST_EVENT_CAPS) {
            GstCaps* caps = nullptr;
            gst_event_parse_caps(ev, &caps);
            readCaps(caps);
        } else if (GST_EVENT_TYPE(ev) == GST_EVENT_EOS) {
            head.finish();
        } else if (GST_EVENT_TYPE(ev) == GST_EVENT_FLUSH_START) {
            head.flushed();
        }
    }
    if (!head.settled()) return GST_PAD_PROBE_OK;
    const bool ok = head.done();
    const double from = head.startedAt();
    std::fprintf(stderr, "[%9.1f] [%s] listened: %s\n", meloLogMs(), self->name_.c_str(), ok ? "done" : "abandoned");
    auto done = std::move(self->listenDone_);
    self->listenDone_ = nullptr;
    self->listenHead_.reset();
    self->listenProbeId_ = 0;
    if (done) done(ok, from);
    return GST_PAD_PROBE_REMOVE;
}

double SourceDeck::positionSeconds() const {
    {
        std::lock_guard<std::mutex> lock(seekMutex_);
        if (seekInFlight_) return requestedSeek_;
    }
    gint64 pos = 0;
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

bool SourceDeck::seekTo(double seconds, bool start) {
    if (!bin_) return false;
    if (start) meter_->restart = true;
    else meter_->stopped = true;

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

    if (wasLinked) {
        seekSegmentSeen_.store(false, std::memory_order_release);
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

    if (!wasLinked && joinHold_.load() && !joined_.load()) {
        startSeekFlushes_.store(out_->flushes.load());
        startSeekSent_.store(true);
    }
    const bool ok = sendSeek(seconds);
    if (!ok) meter_->restart = false;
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
        seekSegmentSeen_.store(false, std::memory_order_release);
    }
    const bool ok = sendSeek(target);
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
            return GST_PAD_PROBE_OK;
        }
    }
    if (!self->seekSegmentSeen_.load(std::memory_order_acquire))
        return GST_PAD_PROBE_DROP;

    std::function<void()> reseek;
    {
        std::lock_guard<std::mutex> lock(self->seekMutex_);
        if (!self->seekInFlight_) {
            self->seekProbeId_ = 0;
            return GST_PAD_PROBE_REMOVE;
        }
        if (self->requestedSeek_ != self->inFlightSeek_ && self->reseekCb_) {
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

struct Decoded {
    QString codec;
    int depth = 0;
    GstPad* in = nullptr;
};
static Decoded decodedBy(GstPad* decoded) {
    Decoded out;
    GstPad* pad = GST_PAD(gst_object_ref(decoded));
    while (GST_IS_GHOST_PAD(pad)) {
        GstPad* target = gst_ghost_pad_get_target(GST_GHOST_PAD(pad));
        gst_object_unref(pad);
        if (!target) return out;
        pad = target;
    }
    GstElement* el = gst_pad_get_parent_element(pad);
    gst_object_unref(pad);
    if (!el) return out;
    GstElementFactory* f = gst_element_get_factory(el);
    const char* klass = f ? gst_element_factory_get_metadata(f, GST_ELEMENT_METADATA_KLASS) : nullptr;
    if (!(klass && std::strstr(klass, "Decoder"))) {
        const QString name = f ? QString::fromLatin1(gst_plugin_feature_get_name(GST_PLUGIN_FEATURE(f))) : QString();
        out.codec = name == QLatin1String("wavparse") ? QStringLiteral("wav")
                  : name == QLatin1String("aiffparse") ? QStringLiteral("aiff") : QStringLiteral("pcm");
        gst_object_unref(el);
        return out;
    }
    out.in = gst_element_get_static_pad(el, "sink");
    gst_object_unref(el);
    GstCaps* caps = out.in ? gst_pad_get_current_caps(out.in) : nullptr;
    if (const GstStructure* st = caps && !gst_caps_is_empty(caps) ? gst_caps_get_structure(caps, 0) : nullptr) {
        const QString name = QString::fromLatin1(gst_structure_get_name(st));
        int version = 0, layer = 0;
        gst_structure_get_int(st, "mpegversion", &version);
        gst_structure_get_int(st, "layer", &layer);
        if (name == QLatin1String("audio/mpeg"))
            out.codec = version == 1 ? (layer == 3 || layer == 0 ? QStringLiteral("mp3") : QStringLiteral("mp%1").arg(layer))
                                     : QStringLiteral("aac");
        else
            out.codec = name.startsWith(QLatin1String("audio/x-")) ? name.mid(8) : name.mid(name.indexOf(u'/') + 1);
        if (!gst_structure_get_int(st, "samplesize", &out.depth)) gst_structure_get_int(st, "depth", &out.depth);
    }
    if (caps) gst_caps_unref(caps);
    return out;
}

bool SourceDeck::tagsConstant() const {
    const guint most = tagMaximum_, slack = most / 100;
    return tagMinimum_ && most && most - tagMinimum_ <= slack && tagBitrate_
        && (tagBitrate_ > most ? tagBitrate_ - most : most - tagBitrate_) <= slack;
}

int SourceDeck::kbpsFromTags() const {
    return int((tagNominal_ && tagsConstant() ? tagNominal_ : tagBitrate_) / 1000.0 + 0.5);
}

int SourceDeck::wholeKbps(bool flowing) const {
    if (const int known = wholeKbps_.load()) return known;
    if (hlsdemux_ || video_) return -1;
    if (!decode_ || !flowing) return 0;
    GstElement* src = nullptr;
    g_object_get(decode_, "source", &src, nullptr);
    if (!src) return 0;
    gint64 bytes = 0;
    const bool sized = gst_element_query_duration(src, GST_FORMAT_BYTES, &bytes) && bytes > 0;
    gst_object_unref(src);
    if (!sized) {
        wholeKbps_ = -1;
        return -1;
    }
    const double seconds = durationSeconds();
    if (seconds < 0.1) return 0;
    const int kbps = std::max(1, int(double(bytes) * 8 / seconds / 1000 + 0.5));
    wholeKbps_ = kbps;
    return kbps;
}

GstPadProbeReturn SourceDeck::formatProbe(GstPad*, GstPadProbeInfo* info, gpointer user) {
    GstEvent* ev = GST_PAD_PROBE_INFO_EVENT(info);
    if (!ev || (GST_EVENT_TYPE(ev) != GST_EVENT_CAPS && GST_EVENT_TYPE(ev) != GST_EVENT_TAG)) return GST_PAD_PROBE_OK;
    if (GST_EVENT_TYPE(ev) == GST_EVENT_TAG) {
        GstTagList* tags = nullptr;
        gst_event_parse_tag(ev, &tags);
        guint bitrate = 0, nominal = 0, least = 0, most = 0;
        const bool any = tags && (gst_tag_list_get_uint(tags, GST_TAG_BITRATE, &bitrate)
                                  | gst_tag_list_get_uint(tags, GST_TAG_NOMINAL_BITRATE, &nominal)
                                  | gst_tag_list_get_uint(tags, GST_TAG_MINIMUM_BITRATE, &least)
                                  | gst_tag_list_get_uint(tags, GST_TAG_MAXIMUM_BITRATE, &most));
        if (!any) return GST_PAD_PROBE_OK;
        DeckLock g(user);
        SourceDeck* self = g.self;
        if (!self) return GST_PAD_PROBE_OK;
        bool moved = false;
        {
            std::lock_guard<std::mutex> lk(self->formatMutex_);
            const auto shown = [self] { return std::pair(self->kbpsFromTags(), self->tagsConstant()); };
            const auto was = shown();
            if (bitrate) {
                self->tagBitrate_ = bitrate;
                if (!self->tagFirst_) {
                    self->tagFirst_ = bitrate;
                    self->tagFirstNs_ = self->bytesIn_->ns.load();
                } else if (std::lround(bitrate / 1000.0) != std::lround(self->tagFirst_ / 1000.0)) {
                    self->tagMoved_ = true;
                }
            }
            if (nominal) self->tagNominal_ = nominal;
            if (least) self->tagMinimum_ = least;
            if (most) self->tagMaximum_ = most;
            moved = shown() != was;
        }
        if (moved && self->formatCb_) self->formatCb_(false);
        return GST_PAD_PROBE_OK;
    }
    GstCaps* caps = nullptr;
    gst_event_parse_caps(ev, &caps);
    GstAudioInfo ai;
    if (!caps || !gst_audio_info_from_caps(&ai, caps)) return GST_PAD_PROBE_OK;
    DeckLock g(user);
    SourceDeck* self = g.self;
    if (!self) return GST_PAD_PROBE_OK;
    {
        std::lock_guard<std::mutex> lk(self->formatMutex_);
        self->format_.rate = GST_AUDIO_INFO_RATE(&ai);
        self->format_.channels = GST_AUDIO_INFO_CHANNELS(&ai);
        const int depth = GST_AUDIO_INFO_DEPTH(&ai);
        self->format_.depth = self->codecDepth_ > 0 ? std::min(depth, self->codecDepth_) : depth;
        self->format_.isFloat = GST_AUDIO_INFO_IS_FLOAT(&ai) != 0;
    }
    if (self->formatCb_) self->formatCb_(true);
    return GST_PAD_PROBE_OK;
}

SourceFormat SourceDeck::decodedFormat() const {
    std::lock_guard<std::mutex> lk(formatMutex_);
    return format_;
}

SourceFormat SourceDeck::sourceFormat() const {
    bool tagged = false, flowing = false;
    {
        std::lock_guard<std::mutex> lk(formatMutex_);
        tagged = tagBitrate_ && !tagMoved_;
        flowing = format_.rate != 0;
    }
    const bool running = tagMoved_.load();
    const int whole = tagged ? 0 : running ? -1 : wholeKbps(flowing);
    const guint64 ns = bytesIn_->ns.load(), bytes = bytesIn_->bytes.load();
    std::lock_guard<std::mutex> lk(formatMutex_);
    SourceFormat f = format_;
    if (tagBitrate_ && !tagMoved_) {
        if (ns < tagFirstNs_ + 2 * GST_SECOND) return f;
        f.kbps = kbpsFromTags();
        f.kbpsAverage = !tagsConstant();
        return f;
    }
    f.kbpsAverage = true;
    if (whole > 0) {
        f.kbps = whole;
        return f;
    }
    if (whole == 0 && ns < 10 * GST_SECOND) return f;
    if (tagNominal_ && !tagMoved_) {
        f.kbps = int(tagNominal_ / 1000.0 + 0.5);
        return f;
    }
    if (!kbpsRunning_ && ns >= 10 * GST_SECOND) kbpsRunning_ = int(double(bytes) * 8 / (double(ns) / GST_SECOND) / 1000 + 0.5);
    f.kbps = kbpsRunning_;
    return f;
}

void SourceDeck::onPadAdded(GstElement* , GstPad* pad, gpointer user) {
    DeckLock g(user);
    SourceDeck* self = g.self;
    if (!self) return;
    GstCaps* caps = gst_pad_get_current_caps(pad);
    if (!caps) caps = gst_pad_query_caps(pad, nullptr);
    const gchar* name = caps ? gst_structure_get_name(gst_caps_get_structure(caps, 0)) : "";
    const bool isAudio = name && g_str_has_prefix(name, "audio/");
    const bool isVideo = name && g_str_has_prefix(name, "video/");
    GstAudioInfo info;
    if (isAudio && gst_caps_is_fixed(caps) && gst_audio_info_from_caps(&info, caps)) {
        const Decoded d = decodedBy(pad);
        if (d.in) {
            gst_pad_add_probe(d.in, GstPadProbeType(GST_PAD_PROBE_TYPE_BUFFER | GST_PAD_PROBE_TYPE_EVENT_DOWNSTREAM
                                                    | GST_PAD_PROBE_TYPE_EVENT_FLUSH),
                [](GstPad*, GstPadProbeInfo* pi, gpointer user) {
                    BytesIn& b = **static_cast<std::shared_ptr<BytesIn>*>(user);
                    if (!(GST_PAD_PROBE_INFO_TYPE(pi) & GST_PAD_PROBE_TYPE_BUFFER)) {
                        const GstEventType type = GST_EVENT_TYPE(GST_PAD_PROBE_INFO_EVENT(pi));
                        if ((type == GST_EVENT_FLUSH_STOP || type == GST_EVENT_SEGMENT) && b.first != GST_CLOCK_TIME_NONE) {
                            b.closedNs += b.end - b.first;
                            b.first = b.end = GST_CLOCK_TIME_NONE;
                        }
                        return GST_PAD_PROBE_OK;
                    }
                    GstBuffer* buf = GST_PAD_PROBE_INFO_BUFFER(pi);
                    if (!GST_BUFFER_PTS_IS_VALID(buf)) return GST_PAD_PROBE_OK;
                    const guint64 pts = GST_BUFFER_PTS(buf);
                    const guint64 end = pts + (GST_BUFFER_DURATION_IS_VALID(buf) ? GST_BUFFER_DURATION(buf) : 0);
                    if (b.first == GST_CLOCK_TIME_NONE || pts < b.first) b.first = pts;
                    if (b.end == GST_CLOCK_TIME_NONE || end > b.end) b.end = end;
                    b.bytes += gst_buffer_get_size(buf);
                    b.ns = b.closedNs + (b.end - b.first);
                    return GST_PAD_PROBE_OK;
                }, new std::shared_ptr<BytesIn>(self->bytesIn_), [](gpointer p) { delete static_cast<std::shared_ptr<BytesIn>*>(p); });
            gst_object_unref(d.in);
        }
        std::lock_guard<std::mutex> lk(self->formatMutex_);
        self->codecDepth_ = d.depth;
        const int depth = GST_AUDIO_INFO_DEPTH(&info);
        self->format_ = {GST_AUDIO_INFO_RATE(&info), GST_AUDIO_INFO_CHANNELS(&info),
                         d.depth > 0 ? std::min(depth, d.depth) : depth, GST_AUDIO_INFO_IS_FLOAT(&info) != 0, d.codec};
    }
    if (caps) gst_caps_unref(caps);
    if (isVideo && self->video_) {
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

GstPadProbeReturn SourceDeck::outputProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user) {
    OutTimes& out = **static_cast<std::shared_ptr<OutTimes>*>(user);
    if (!(GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER)) {
        const GstEventType type = GST_EVENT_TYPE(GST_PAD_PROBE_INFO_EVENT(info));
        if (type == GST_EVENT_FLUSH_STOP) {
            out.stream.store(-1, std::memory_order_relaxed);
            out.streamEnd.store(-1);
            out.mixer.store(-1, std::memory_order_relaxed);
            out.mixerEnd.store(-1);
            out.nextSample.store(-1);
            out.padNext.store(-1);
            out.jumpedAt.store(GST_CLOCK_TIME_NONE);
            out.streamToMixer.store(kUnknownOffset);
            out.ended.store(false);
            out.flushes.fetch_add(1);
        } else if (type == GST_EVENT_EOS) {
            out.ended.store(true);
        } else if (type == GST_EVENT_SEGMENT) {
            out.padNext.store(-1);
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
        if (GST_CLOCK_TIME_IS_VALID(st)) {
            out.stream.store(double(st) / GST_SECOND, std::memory_order_relaxed);
            out.streamEnd.store(double(st) / GST_SECOND + double(gst_buffer_get_size(buf) / kBpf) / out.rate);
        }
        if (GST_CLOCK_TIME_IS_VALID(rt)) {
            const int64_t m = int64_t(rt) + gst_pad_get_offset(pad);
            out.mixer.store(m, std::memory_order_relaxed);
            if (GST_CLOCK_TIME_IS_VALID(st)) out.streamToMixer.store(m - int64_t(st));
            if (m >= 0 && seg->start <= GST_BUFFER_PTS(buf)) {
                const guint64 pts = GST_BUFFER_PTS(buf), rate = guint64(out.rate);
                const int64_t frames = int64_t(gst_buffer_get_size(buf) / kBpf);
                const int64_t padAt = int64_t(gst_util_uint64_scale(pts - seg->start, rate, GST_SECOND));
                int64_t padNext = out.padNext.load();
                guint64 jumped = out.jumpedAt.load();
                const bool resync = resyncs(padNext, jumped, padAt, pts - seg->start,
                                            GST_BUFFER_IS_DISCONT(buf) || GST_BUFFER_FLAG_IS_SET(buf, GST_BUFFER_FLAG_RESYNC),
                                            rate, out.alignNs, out.waitNs);
                out.jumpedAt.store(jumped);
                int64_t next = out.nextSample.load();
                if (resync || next < 0) {
                    padNext = padAt;
                    next = int64_t(gst_util_uint64_scale(guint64(m), rate, GST_SECOND));
                }
                out.padNext.store(padNext + frames);
                next += frames;
                out.nextSample.store(next);
                out.mixerEnd.store(int64_t(gst_util_uint64_scale_ceil(guint64(next), GST_SECOND, rate)));
            }
        }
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
                same = 0;
            }
            ++variants;
            if (!any) { first = audio; any = true; }
            else if (audio != first) same = 0;
        }
        if (!any) same = 0;
        if (variants == 1) same = 1;
    }
    self->audioSame_.store(same);
    std::fprintf(stderr, "[%9.1f] [%s] variants %s the same audio\n", meloLogMs(), self->name_.c_str(),
                 same ? "carry" : "may not carry");
    self->applyVariant();
    return GST_PAD_PROBE_REMOVE;
}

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
        self->finishMeter();
        if (self->eosCb_) self->eosCb_();
    }
    return GST_PAD_PROBE_OK;
}

GstPadProbeReturn SourceDeck::firstBufProbe(GstPad*, GstPadProbeInfo*, gpointer user) {
    DeckLock g(user);
    SourceDeck* self = g.self;
    if (!self) return GST_PAD_PROBE_REMOVE;
    self->firstBufProbeId_ = 0;
    if (self->firstBufCb_) {
        auto cb = std::move(self->firstBufCb_);
        self->firstBufCb_ = nullptr;
        cb();
    }
    return GST_PAD_PROBE_REMOVE;
}

GstPadProbeReturn SourceDeck::meterProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user) {
    Meter& m = **static_cast<std::shared_ptr<Meter>*>(user);
    if (!(GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER)) {
        GstEvent* ev = GST_PAD_PROBE_INFO_EVENT(info);
        if (GST_EVENT_TYPE(ev) == GST_EVENT_FLUSH_STOP) {
            std::lock_guard<std::mutex> lk(m.m);
            if (m.restart.exchange(false)) {
                if (m.meter) m.meter->reset();
                m.from = 0;
            } else if (m.meter && m.meter->seconds() > 0) {
                m.stopped = true;
            }
        } else if (GST_EVENT_TYPE(ev) == GST_EVENT_CAPS) {
            GstCaps* caps = nullptr;
            gst_event_parse_caps(ev, &caps);
            GstAudioInfo ai;
            const bool ok = caps && gst_audio_info_from_caps(&ai, caps) && GST_AUDIO_INFO_FORMAT(&ai) == GST_AUDIO_FORMAT_F32LE
                && GST_AUDIO_INFO_LAYOUT(&ai) == GST_AUDIO_LAYOUT_INTERLEAVED;
            std::lock_guard<std::mutex> lk(m.m);
            if (!ok || m.off) m.stopped = true;
            else if (!m.meter) m.meter = std::make_unique<LoudnessMeter>(GST_AUDIO_INFO_RATE(&ai), GST_AUDIO_INFO_CHANNELS(&ai));
            else if (m.meter->rate() != GST_AUDIO_INFO_RATE(&ai) || m.meter->channels() != GST_AUDIO_INFO_CHANNELS(&ai))
                m.stopped = true;
        }
        return GST_PAD_PROBE_OK;
    }
    std::lock_guard<std::mutex> lk(m.m);
    if (m.stopped || !m.meter) return GST_PAD_PROBE_OK;
    GstBuffer* buf = GST_PAD_PROBE_INFO_BUFFER(info);
    const int rate = m.meter->rate(), channels = m.meter->channels();
    GstMapInfo map;
    if (!gst_buffer_map(buf, &map, GST_MAP_READ)) return GST_PAD_PROBE_OK;
    size_t frames = map.size / (sizeof(float) * size_t(channels));
    const int64_t endNs = m.clip->endNs.load();
    const bool first = m.meter->seconds() == 0;
    if ((endNs >= 0 || first) && GST_BUFFER_PTS_IS_VALID(buf)) {
        if (GstEvent* ev = gst_pad_get_sticky_event(pad, GST_EVENT_SEGMENT, 0)) {
            const GstSegment* seg = nullptr;
            gst_event_parse_segment(ev, &seg);
            const guint64 st = seg->format == GST_FORMAT_TIME
                ? gst_segment_to_stream_time(seg, GST_FORMAT_TIME, GST_BUFFER_PTS(buf)) : GST_CLOCK_TIME_NONE;
            gst_event_unref(ev);
            if (GST_CLOCK_TIME_IS_VALID(st) && first) m.from = double(st) / GST_SECOND;
            if (GST_CLOCK_TIME_IS_VALID(st) && endNs >= 0)
                frames = std::min<size_t>(frames, endNs <= int64_t(st) ? 0
                    : size_t(gst_util_uint64_scale_round(guint64(endNs) - st, guint64(rate), GST_SECOND)));
        }
    }
    m.meter->add(reinterpret_cast<const float*>(map.data), frames);
    gst_buffer_unmap(buf, &map);
    return GST_PAD_PROBE_OK;
}

std::atomic<double> SourceDeck::estimateSeconds_{kEstimateSeconds}, SourceDeck::estimateReach_{kEstimateReach};
void SourceDeck::setEstimate(double seconds, double reach) { estimateSeconds_.store(seconds); estimateReach_.store(reach); }

bool SourceDeck::estimates() const {
    const double seconds = meter_->meter->seconds();
    return seconds >= estimateSeconds_.load() && meter_->from + seconds >= estimateReach_.load();
}

void SourceDeck::finishMeter() {
    const double duration = knownDuration_.load();
    std::lock_guard<std::mutex> lk(meter_->m);
    if (meter_->taken || !meter_->meter) return;
    Loudness l{meter_->meter->integrated(), meter_->meter->samplePeak(), meter_->meter->seconds(), duration};
    l.whole = !meter_->stopped && duration > 0 && l.seconds >= 0.9 * duration;
    const bool estimate = !l.whole && estimates();
    std::fprintf(stderr, "[%9.1f] [%s] measured %s: %.2f LUFS, peak %.4f over %.1f of %.1f s at %d Hz%s\n", meloLogMs(),
                 name_.c_str(), owner().c_str(), l.lufs, l.peak, l.seconds, duration, meter_->meter->rate(),
                 l.whole ? "" : estimate ? ": an estimate" : ": too little of it");
    if ((l.whole || estimate) && std::isfinite(l.lufs)) meter_->result = l;
}

std::optional<SourceDeck::Loudness> SourceDeck::runningLoudness() const {
    std::lock_guard<std::mutex> lk(meter_->m);
    if (!meter_->meter || !estimates()) return std::nullopt;
    const Loudness l{meter_->meter->integrated(), meter_->meter->samplePeak(), meter_->meter->seconds(), knownDuration_.load()};
    return std::isfinite(l.lufs) ? std::optional<Loudness>(l) : std::nullopt;
}

std::optional<SourceDeck::Loudness> SourceDeck::takeLoudness() {
    std::lock_guard<std::mutex> lk(meter_->m);
    if (meter_->taken) return std::nullopt;
    meter_->taken = true;
    return meter_->result;
}
