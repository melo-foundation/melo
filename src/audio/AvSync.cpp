#include "AvSync.h"
#include "PullRace.h"
#include "../core/HeapTrim.h"
#include "StreamDemux.h"
#include <gst/gst.h>
#include <gst/app/gstappsink.h>
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <thread>
#if defined(__linux__)
#include <sys/resource.h>
#include <unistd.h>
#elif defined(_WIN32)
#include <windows.h>
#endif

namespace avsync {

namespace {

inline float sampleOf(float v) { return v; }
inline float sampleOf(int16_t v) { return float(v) * (1.f / 32768); }

template <class T>
std::vector<float> envelopeOf(const std::vector<T>& pcm, int rate) {
    const size_t hop = size_t(rate / kEnvRate), win = hop * 2;
    std::vector<float> out;
    if (pcm.size() < win) return out;
    out.reserve(pcm.size() / hop);
    double prev = 0;
    bool first = true;
    for (size_t at = 0; at + win <= pcm.size(); at += hop) {
        double e = 0;
        for (size_t i = 0; i < win; ++i) { const double v = sampleOf(pcm[at + i]); e += v * v; }
        const double l = std::log(1e-7 + e / double(win));
        out.push_back(first ? 0.f : float(std::max(0.0, l - prev)));
        prev = l;
        first = false;
    }
    return out;
}

}

std::vector<float> envelope(const std::vector<float>& pcm, int rate) { return envelopeOf(pcm, rate); }

namespace {

double ncc(const std::vector<float>& a, double aNorm, const std::vector<float>& b, size_t j,
           const std::vector<double>& s1, const std::vector<double>& s2) {
    const size_t n = a.size();
    double dot = 0;
    for (size_t i = 0; i < n; ++i) dot += double(a[i]) * b[j + i];
    const double sum = s1[j + n] - s1[j], sq = s2[j + n] - s2[j];
    const double var = sq - sum * sum / double(n);
    if (var <= 1e-12 || aNorm <= 1e-12) return 0;
    return dot / (aNorm * std::sqrt(var));
}

void prefix(const std::vector<float>& b, std::vector<double>& s1, std::vector<double>& s2) {
    s1.assign(b.size() + 1, 0); s2.assign(b.size() + 1, 0);
    for (size_t i = 0; i < b.size(); ++i) { s1[i + 1] = s1[i] + b[i]; s2[i + 1] = s2[i] + double(b[i]) * b[i]; }
}

double centre(std::vector<float>& a) {
    double mean = 0;
    for (float v : a) mean += v;
    mean /= double(std::max<size_t>(a.size(), 1));
    double norm = 0;
    for (float& v : a) { v = float(v - mean); norm += double(v) * v; }
    return std::sqrt(norm);
}

constexpr double kAccept = 0.3;
constexpr double kRefineSpan = 0.015;
constexpr int kCandidates = 5;
constexpr double kConfirmSpan = 0.05;
constexpr double kAgree = 0.08;
constexpr double kRival = 0.9;
constexpr int kRivals = 32;

struct Cand {
    double coarse = 0, raw = 0;
    double offset = 0;
};

}

Match correlate(const std::vector<float>& ref, double refStart,
                const std::vector<float>& search, double searchStart, double maxShift, int rate, double around) {
    Match m;
    std::vector<float> a = envelope(ref, rate);
    const std::vector<float> b = envelope(search, rate);
    if (a.size() < size_t(kEnvRate) * 2 || b.size() < a.size()) { m.error = "no match"; return m; }
    const double aNorm = centre(a);
    std::vector<double> s1, s2;
    prefix(b, s1, s2);
    const long lo = std::max(0L, long(std::floor((refStart - searchStart + around - maxShift) * kEnvRate)));
    const long hi = std::min(long(b.size() - a.size()), long(std::ceil((refStart - searchStart + around + maxShift) * kEnvRate)));
    if (hi < lo) { m.error = "no match"; return m; }
    std::vector<double> score(size_t(hi - lo + 1));
    for (long j = lo; j <= hi; ++j) score[size_t(j - lo)] = ncc(a, aNorm, b, size_t(j), s1, s2);

    std::vector<long> picks;
    std::vector<double> left = score;
    const auto take = [&](double floor, long apart) {
        const auto it = std::max_element(left.begin(), left.end());
        if (it == left.end() || *it <= floor) return false;
        const long j = long(it - left.begin());
        picks.push_back(j + lo);
        for (long k = std::max(0L, j - apart); k <= std::min(long(left.size()) - 1, j + apart); ++k) left[size_t(k)] = -1;
        return true;
    };
    for (int k = 0; k < kCandidates && take(0, 20); ++k) {}
    if (picks.empty()) { m.error = "no match"; return m; }
    const long best = picks.front() - lo;
    for (long k = std::max(0L, best - long(a.size())); k <= std::min(long(left.size()) - 1, best + long(a.size())); ++k)
        left[size_t(k)] = -1;
    for (int k = 0; k < kRivals && take(kAccept, 50); ++k) {}

    const size_t seg = std::min(ref.size(), size_t(4 * rate));
    const size_t segAt = (ref.size() - seg) / 2;
    std::vector<float> ra(ref.begin() + long(segAt), ref.begin() + long(segAt + seg));
    const double raNorm = centre(ra);
    std::vector<double> r1, r2;
    prefix(search, r1, r2);
    const long span = long(std::ceil(kConfirmSpan * rate));
    std::vector<Cand> places;
    for (long p : picks) {
        Cand c;
        c.coarse = score[size_t(p - lo)];
        c.offset = double(p) / kEnvRate + searchStart - refStart;
        const long centreAt = long(std::lround((refStart + double(segAt) / rate + c.offset - searchStart) * rate));
        for (long d = -span; d <= span; ++d) {
            const long j = centreAt + d;
            if (j < 0 || size_t(j) + seg > search.size()) continue;
            const double v = std::abs(ncc(ra, raNorm, search, size_t(j), r1, r2));
            if (v > c.raw) {
                c.raw = v;
                c.offset = double(j) / rate + searchStart - (refStart + double(segAt) / rate);
            }
        }
        places.push_back(c);
    }
    std::stable_sort(places.begin(), places.end(), [](const Cand& a, const Cand& b) { return a.raw > b.raw; });
    const Cand& first = places.front();
    m.score = std::max(first.raw, first.coarse);
    if (first.raw < kAccept) { m.error = "no match"; return m; }
    for (size_t i = 1; i < places.size(); ++i)
        if (places[i].raw >= std::max(kAccept, kRival * first.raw) && std::abs(places[i].offset - first.offset) > kAgree) {
            m.error = "no certain match";
            return m;
        }
    m.ok = true;
    m.offset = first.offset;
    m.score = first.raw;
    return m;
}

namespace {

struct DecodeState {
    GstElement* convert = nullptr;
    std::atomic<bool> audio{false}, noMorePads{false};
    std::mutex m;
    std::vector<GstElement*> sinks;
};

gboolean keepDecoding(GstElement*, GstPad*, GstCaps* caps, gpointer) {
    static GList* const pictures = gst_element_factory_list_get_elements(
        GST_ELEMENT_FACTORY_TYPE_DECODER | GST_ELEMENT_FACTORY_TYPE_MEDIA_VIDEO | GST_ELEMENT_FACTORY_TYPE_MEDIA_IMAGE
            | GST_ELEMENT_FACTORY_TYPE_MEDIA_SUBTITLE,
        GST_RANK_NONE);
    GList* fit = gst_element_factory_list_filter(pictures, caps, GST_PAD_SINK, FALSE);
    const bool picture = fit != nullptr;
    gst_plugin_feature_list_free(fit);
    return !picture;
}

void padAdded(GstElement* decode, GstPad* pad, gpointer user) {
    auto* st = static_cast<DecodeState*>(user);
    GstCaps* caps = gst_pad_get_current_caps(pad);
    if (!caps) caps = gst_pad_query_caps(pad, nullptr);
    const bool raw = caps && g_str_has_prefix(gst_structure_get_name(gst_caps_get_structure(caps, 0)), "audio/x-raw");
    if (caps) gst_caps_unref(caps);
    if (raw && !st->audio.load()) {
        GstPad* sink = gst_element_get_static_pad(st->convert, "sink");
        if (gst_pad_link(pad, sink) == GST_PAD_LINK_OK) st->audio.store(true);
        gst_object_unref(sink);
        if (st->audio.load()) return;
    }
    GstElement* fs = gst_element_factory_make("fakesink", nullptr);
    g_object_set(fs, "sync", FALSE, "async", FALSE, nullptr);
    GstElement* pipeline = GST_ELEMENT(gst_element_get_parent(decode));
    gst_bin_add(GST_BIN(pipeline), fs);
    gst_element_sync_state_with_parent(fs);
    GstPad* sink = gst_element_get_static_pad(fs, "sink");
    gst_pad_link(pad, sink);
    gst_object_unref(sink);
    gst_object_unref(pipeline);
}

void lowerThisThread() {
#if defined(__linux__)
    setpriority(PRIO_PROCESS, id_t(gettid()), 19);
#elif defined(_WIN32)
    SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_IDLE);
#endif
}

template <class F>
auto atIdle(F&& f) -> decltype(f()) {
    decltype(f()) out;
    std::thread t([&] { lowerThisThread(); out = f(); });
    t.join();
    return out;
}

std::atomic<int> idleStreams{0};
std::atomic<double> lastBudget{0};

struct IdlePool { GstTaskPool parent; };
struct IdlePoolClass { GstTaskPoolClass parent_class; };
G_DEFINE_TYPE(IdlePool, idle_pool, GST_TYPE_TASK_POOL)

struct PoolJob { GstTaskPoolFunction func; gpointer data; };

gpointer idlePush(GstTaskPool*, GstTaskPoolFunction func, gpointer data, GError** error) {
    auto* job = new PoolJob{func, data};
    GThread* t = g_thread_try_new("avsync", +[](gpointer p) -> gpointer {
        std::unique_ptr<PoolJob> j(static_cast<PoolJob*>(p));
        lowerThisThread();
        idleStreams.fetch_add(1);
        j->func(j->data);
        return nullptr;
    }, job, error);
    if (!t) { delete job; return nullptr; }
    g_thread_unref(t);
    return nullptr;
}

void idle_pool_class_init(IdlePoolClass* klass) {
    klass->parent_class.prepare = +[](GstTaskPool*, GError**) {};
    klass->parent_class.cleanup = +[](GstTaskPool*) {};
    klass->parent_class.push = idlePush;
}
void idle_pool_init(IdlePool*) {}

GstBusSyncReply streamsAtIdle(GstBus*, GstMessage* msg, gpointer) {
    if (GST_MESSAGE_TYPE(msg) != GST_MESSAGE_STREAM_STATUS) return GST_BUS_PASS;
    GstStreamStatusType type;
    GstElement* owner = nullptr;
    gst_message_parse_stream_status(msg, &type, &owner);
    const GValue* v = gst_message_get_stream_status_object(msg);
    if (type == GST_STREAM_STATUS_TYPE_CREATE && v && G_VALUE_TYPE(v) == GST_TYPE_TASK) {
        static GstTaskPool* const pool = GST_TASK_POOL(g_object_new(idle_pool_get_type(), nullptr));
        gst_task_set_pool(GST_TASK(g_value_get_object(v)), pool);
    }
    return GST_BUS_PASS;
}

bool decodeInto(const std::string& uri, size_t want, std::string* error, int rate, Priority priority,
                const std::atomic<bool>* cancel, const std::function<void(const float*, size_t)>& push, size_t& got) {
    got = 0;
    auto fail = [&](const std::string& e) { if (error) *error = e; return false; };
    DecodeState st;
    GstElement* pipeline = gst_pipeline_new("avsync");
    GstElement* decode = gst_element_factory_make("uridecodebin", nullptr);
    st.convert = gst_element_factory_make("audioconvert", nullptr);
    GstElement* resample = gst_element_factory_make("audioresample", nullptr);
    GstElement* appsink = gst_element_factory_make("appsink", nullptr);
    if (!pipeline || !decode || !st.convert || !resample || !appsink) {
        for (GstElement* e : {pipeline, decode, st.convert, resample, appsink}) if (e) gst_object_unref(e);
        return fail("GStreamer is missing uridecodebin, audioconvert or audioresample");
    }
    g_object_set(decode, "uri", uri.c_str(), nullptr);
    meloAvoidPullRace(decode);
    meloGuardStreamDemuxers(decode, uri);
    GstCaps* caps = gst_caps_new_simple("audio/x-raw", "format", G_TYPE_STRING, "F32LE",
                                        "channels", G_TYPE_INT, 1, "rate", G_TYPE_INT, rate,
                                        "layout", G_TYPE_STRING, "interleaved", nullptr);
    g_object_set(appsink, "caps", caps, "sync", FALSE, "max-buffers", 64u, "drop", FALSE, nullptr);
    gst_caps_unref(caps);
    GstBus* bus = gst_element_get_bus(pipeline);
    if (priority == Priority::Idle) gst_bus_set_sync_handler(bus, streamsAtIdle, nullptr, nullptr);
    gst_bin_add_many(GST_BIN(pipeline), decode, st.convert, resample, appsink, nullptr);
    gst_element_link_many(st.convert, resample, appsink, nullptr);
    g_signal_connect(decode, "autoplug-continue", G_CALLBACK(keepDecoding), nullptr);
    g_signal_connect(decode, "pad-added", G_CALLBACK(padAdded), &st);
    g_signal_connect(decode, "no-more-pads", G_CALLBACK(+[](GstElement*, gpointer u) {
        static_cast<DecodeState*>(u)->noMorePads.store(true);
    }), &st);
    gst_element_set_state(pipeline, GST_STATE_PLAYING);

    auto heard = std::chrono::steady_clock::now();
    const auto started = heard;
    const auto budget = [&](double seconds) {
        lastBudget.store(60 + 0.5 * seconds);
        return started + std::chrono::milliseconds(long(1000 * (60 + 0.5 * seconds)));
    };
    auto deadline = budget(double(want) / rate);
    bool lengthKnown = false;
    std::string err;
    for (;;) {
        if (cancel && cancel->load()) { err = "cancelled"; break; }
        if (std::chrono::steady_clock::now() > deadline) { err = "timed out"; break; }
        if (GstMessage* msg = gst_bus_pop_filtered(bus, GST_MESSAGE_ERROR)) {
            GError* e = nullptr;
            gst_message_parse_error(msg, &e, nullptr);
            err = e ? e->message : "decode error";
            if (e) g_error_free(e);
            gst_message_unref(msg);
            break;
        }
        if (st.noMorePads.load() && !st.audio.load()) { err = "no audio"; break; }
        GstSample* s = gst_app_sink_try_pull_sample(GST_APP_SINK(appsink), 100 * GST_MSECOND);
        if (!s) {
            if (gst_app_sink_is_eos(GST_APP_SINK(appsink))) break;
            if (std::chrono::steady_clock::now() - heard > std::chrono::seconds(60)) { err = "timed out"; break; }
            continue;
        }
        heard = std::chrono::steady_clock::now();
        if (!lengthKnown) {
            gint64 ns = -1;
            if (gst_element_query_duration(pipeline, GST_FORMAT_TIME, &ns) && ns > 0) {
                lengthKnown = true;
                deadline = budget(std::min(double(want) / rate, double(ns) / GST_SECOND));
            }
        }
        GstBuffer* buf = gst_sample_get_buffer(s);
        GstMapInfo map;
        if (buf && gst_buffer_map(buf, &map, GST_MAP_READ)) {
            const size_t n = std::min(map.size / sizeof(float), want - got);
            push(reinterpret_cast<const float*>(map.data), n);
            got += n;
            gst_buffer_unmap(buf, &map);
        }
        gst_sample_unref(s);
        if (got >= want) break;
    }
    gst_bus_set_sync_handler(bus, nullptr, nullptr, nullptr);
    gst_object_unref(bus);
    gst_element_set_state(pipeline, GST_STATE_NULL);
    gst_object_unref(pipeline);
    if (!err.empty() && (err == "no audio" || err == "cancelled" || err == "timed out" || got == 0)) return fail(err);
    if (got == 0) return fail("no audio");
    return true;
}

constexpr double kMaxVideo = 20 * 60;
constexpr double kAnyVideo = 4 * 3600;

std::vector<int16_t> decode16(const std::string& uri, double untilSeconds, std::string* error, int rate,
                              Priority priority, const std::atomic<bool>* cancel) {
    std::vector<int16_t> out;
    const size_t want = size_t(untilSeconds * rate);
    out.reserve(std::min(want, size_t((kMaxVideo + 1) * rate)));
    size_t got = 0;
    const bool ok = decodeInto(uri, want, error, rate, priority, cancel, [&out](const float* f, size_t n) {
        for (size_t i = 0; i < n; ++i) out.push_back(int16_t(std::lround(std::clamp(f[i], -1.f, 32767.f / 32768) * 32768)));
    }, got);
    if (!ok) std::vector<int16_t>().swap(out);
    return out;
}

}

std::vector<float> decode(const std::string& uri, double untilSeconds, std::string* error, int rate,
                          Priority priority, const std::atomic<bool>* cancel) {
    std::vector<float> out;
    size_t got = 0;
    const size_t want = size_t(untilSeconds * rate);
    out.reserve(want);
    const bool ok = decodeInto(uri, want, error, rate, priority, cancel,
                               [&out](const float* f, size_t n) { out.insert(out.end(), f, f + n); }, got);
    if (!ok) std::vector<float>().swap(out);
    return out;
}

int idleStreamThreads() { return idleStreams.load(); }
double lastDecodeBudget() { return lastBudget.load(); }

Match measureAt(const std::string& soundUri, const std::string& otherUri, double at, double duration,
                Priority priority, const std::atomic<bool>* cancel, double around) {
    constexpr double kShift = 45;
    Match m;
    std::string err;
    std::vector<float> track = decode(soundUri, at + duration, &err, kRate, priority, cancel);
    if (track.empty()) { m.error = "track: " + err; return m; }
    const size_t a = std::min(track.size(), size_t(at * kRate));
    std::vector<float> ref(track.begin() + long(a), track.end());
    std::vector<float>().swap(track);
    std::vector<float> video = decode(otherUri, at + around + duration + kShift, &err, kRate, priority, cancel);
    if (video.empty()) { m.error = err; return m; }
    const size_t from = std::min(video.size(), size_t(std::max(0.0, double(a) / kRate + around - kShift) * kRate));
    video.erase(video.begin(), video.begin() + long(from));
    return correlate(ref, double(a) / kRate, video, double(from) / kRate, kShift, kRate, around);
}

Match find(const std::string& trackAudioUri, const std::string& videoUri, double trackDuration) {
    constexpr double kWindow = 20;
    const double dur = trackDuration > 0 ? trackDuration : 90;
    const double window = std::min(kWindow, std::max(4.0, dur * 0.5));
    return measureAt(trackAudioUri, videoUri, std::clamp(dur * 0.3, 0.0, 45.0), window, Priority::Normal);
}

namespace {

constexpr double kMapFirst = 2, kMapStep = 10, kMapWindow = 6;
constexpr double kNear = 20;
constexpr double kJoinGap = 15;
constexpr double kCutStep = 0.1;
constexpr double kProbe = 1;
constexpr double kMinProbe = 0.25;
constexpr double kProbeSpan = 0.002;
constexpr double kRefineLen = 2;
constexpr double kMinCoverage = 0.3;
constexpr double kMinTail = 10;
constexpr double kSilence = 1e-3;
constexpr double kLoud = 0.3;
constexpr double kUnlike = 0.1;
constexpr double kWhole = 0.9;
constexpr int kMapCandidates = 3;

double dot(const float* a, const float* b, size_t n) {
    float acc[8] = {};
    size_t i = 0;
    for (; i + 8 <= n; i += 8)
        for (int k = 0; k < 8; ++k) acc[k] += a[i + k] * b[i + k];
    double s = 0;
    for (float v : acc) s += v;
    for (; i < n; ++i) s += double(a[i]) * b[i];
    return s;
}

template <class S, class T>
struct Mapper {
    const std::vector<S>& song;
    const std::vector<T>& video;
    const int rate;
    const double songLen, videoLen;
    std::vector<float> se, ve;
    std::vector<double> v1, v2;

    Mapper(const std::vector<S>& s, const std::vector<T>& v, int r)
        : song(s), video(v), rate(r), songLen(double(s.size()) / r), videoLen(double(v.size()) / r),
          se(envelopeOf(s, r)), ve(envelopeOf(v, r)) {
        prefix(ve, v1, v2);
    }

    struct Window { double at; bool ok = false; double offset = 0, score = 0, raw = 0; };

    std::vector<float> songSlice(double a, double b, double* norm) const {
        const size_t i = size_t(std::max(0.0, a) * rate), j = std::min(song.size(), size_t(b * rate));
        std::vector<float> out(i < j ? j - i : 0);
        for (size_t k = 0; k < out.size(); ++k) out[k] = sampleOf(song[i + k]);
        *norm = centre(out);
        if (*norm <= 1e-6) out.clear();
        return out;
    }

    std::pair<double, long> rawBest(const std::vector<float>& ref, double norm, long first, long span) const {
        const long lo = std::max(0L, first - span), hi = std::min(long(video.size()) - long(ref.size()), first + span);
        if (ref.empty() || hi < lo) return {0, first};
        std::vector<float> buf(size_t(hi - lo) + ref.size());
        for (size_t i = 0; i < buf.size(); ++i) buf[i] = sampleOf(video[size_t(lo) + i]);
        std::vector<double> b1, b2;
        prefix(buf, b1, b2);
        double best = 0;
        long at = first;
        const size_t n = ref.size();
        for (long j = lo; j <= hi; ++j) {
            const size_t k = size_t(j - lo);
            const double sum = b1[k + n] - b1[k], var = b2[k + n] - b2[k] - sum * sum / double(n);
            if (var <= 1e-12) continue;
            const double v = std::abs(dot(ref.data(), buf.data() + k, n) / (norm * std::sqrt(var)));
            if (v > best) { best = v; at = j; }
        }
        return {best, at};
    }

    double envNcc(const std::vector<float>& a, double norm, size_t j) const {
        const size_t n = a.size();
        const double sum = v1[j + n] - v1[j], var = v2[j + n] - v2[j] - sum * sum / double(n);
        if (var <= 1e-12 || norm <= 1e-12) return 0;
        return dot(a.data(), ve.data() + j, n) / (norm * std::sqrt(var));
    }

    std::vector<Cand> search(double at, long lo, long hi) const {
        const size_t a0 = size_t(std::lround(at * kEnvRate)), len = size_t(kMapWindow * kEnvRate);
        hi = std::min(hi, long(ve.size()) - long(len));
        lo = std::max(lo, 0L);
        if (a0 + len > se.size() || hi < lo) return {};
        std::vector<float> a(se.begin() + long(a0), se.begin() + long(a0 + len));
        const double norm = centre(a);
        if (norm <= 1e-12) return {};
        std::vector<double> score(size_t(hi - lo + 1));
        for (long j = lo; j <= hi; ++j) score[size_t(j - lo)] = envNcc(a, norm, size_t(j));
        double refNorm = 0;
        const double mid = at + (kMapWindow - kRefineLen) / 2;
        const std::vector<float> ref = songSlice(mid, mid + kRefineLen, &refNorm);
        const long span = long(std::ceil(kRefineSpan * rate));
        std::vector<Cand> out;
        std::vector<long> taken;
        const auto mask = [&](long j, long d) {
            for (long k = std::max(0L, j - d); k <= std::min(long(score.size()) - 1, j + d); ++k) score[size_t(k)] = -1;
        };
        const auto take = [&](double floor) {
            const auto it = std::max_element(score.begin(), score.end());
            if (it == score.end() || *it <= floor) return false;
            const long j = long(it - score.begin());
            Cand c;
            c.coarse = *it;
            c.offset = double(j + lo) / kEnvRate - at;
            const auto [raw, lag] = rawBest(ref, refNorm, std::lround((mid + c.offset) * rate), span);
            if (raw > 0) { c.raw = raw; c.offset = double(lag) / rate - mid; }
            out.push_back(c);
            taken.push_back(j);
            return true;
        };
        for (int k = 0; k < kMapCandidates && take(0); ++k) mask(taken.back(), 20);
        if (!taken.empty()) mask(taken.front(), long(kMapWindow * kEnvRate));
        for (int k = 0; k < kRivals && take(kAccept); ++k) mask(taken.back(), 50);
        return out;
    }

    static std::optional<Cand> pick(std::vector<Cand> cs) {
        if (cs.empty()) return std::nullopt;
        const bool byRaw = std::any_of(cs.begin(), cs.end(), [](const Cand& c) { return c.raw >= kAccept; });
        const auto key = [byRaw](const Cand& c) { return byRaw ? c.raw : c.coarse; };
        std::stable_sort(cs.begin(), cs.end(), [&](const Cand& a, const Cand& b) { return key(a) > key(b); });
        if (key(cs[0]) < kAccept) return std::nullopt;
        const double bar = std::max(kAccept, kRival * key(cs[0]));
        for (size_t i = 1; i < cs.size(); ++i)
            if (key(cs[i]) >= bar && std::abs(cs[i].offset - cs[0].offset) > kAgree) return std::nullopt;
        return cs[0];
    }

    std::vector<Window> windows() const {
        std::vector<Window> out;
        std::optional<double> prev;
        double prevVideo = 0;
        for (double at = kMapFirst; at + kMapWindow <= songLen + 1e-9; at += kMapStep) {
            Window w{at};
            std::optional<Cand> c;
            if (prev)
                c = pick(search(at, std::lround((at + *prev - kNear) * kEnvRate),
                                std::lround((at + *prev + kNear) * kEnvRate)));
            if (!c || c->raw < kAccept) {
                const auto later = pick(search(at, prev ? long(std::ceil(prevVideo * kEnvRate)) : 0, long(ve.size())));
                if (later && (!c || later->raw >= kAccept)) c = later;
            }
            if (c) {
                w.ok = true; w.offset = c->offset; w.score = std::max(c->raw, c->coarse); w.raw = c->raw;
                prev = c->offset;
                prevVideo = at + c->offset;
            }
            out.push_back(w);
        }
        return out;
    }

    std::optional<double> probe(double a, double b, double o) const {
        a = std::max({a, 0.0, -o});
        b = std::min({b, songLen, videoLen - o});
        if (b - a < kMinProbe) return std::nullopt;
        double norm = 0;
        const std::vector<float> ref = songSlice(a, b, &norm);
        if (ref.empty()) return 0.0;
        return rawBest(ref, norm, std::lround((a + o) * rate), long(std::ceil(kProbeSpan * rate))).first;
    }

    template <class F>
    static double scan(double lo, double hi, bool late, F score) {
        const auto best = [&](double a, double b, double step) {
            double top = -1, at = late ? b : a;
            for (double c = a; c <= b + 1e-9; c += step) {
                const double v = score(c);
                if (v > top + 1e-9 || (late && v >= top - 1e-9)) { top = std::max(top, v); at = c; }
            }
            return at;
        };
        if (hi - lo <= 4 * kProbe) return best(lo, hi, kCutStep);
        const double c = best(lo, hi, kProbe);
        return best(std::max(lo, c - kProbe), std::min(hi, c + kProbe), kCutStep);
    }

    double placeStart(double lo, double hi, double o) const {
        const double edge = std::max(0.0, -o);
        lo = std::max(lo, edge);
        if (lo <= edge + 1e-9 && probe(edge, edge + kProbe, o).value_or(0) >= kAccept) return edge;
        return scan(lo, hi, false, [&](double c) {
            return 1 - probe(c - kProbe, c, o).value_or(0) + probe(c, c + kProbe, o).value_or(0);
        });
    }

    double placeEnd(double lo, double hi, double o) const {
        const double edge = std::min(songLen, videoLen - o);
        hi = std::min(hi, edge);
        if (hi >= edge - 1e-9 && probe(edge - kProbe, edge, o).value_or(0) >= kAccept) return edge;
        return scan(lo, hi, true, [&](double c) {
            return probe(c - kProbe, c, o).value_or(0) + 1 - probe(c, c + kProbe, o).value_or(0);
        });
    }

    double placeCut(double lo, double hi, double o1, double o2) const {
        return scan(lo, hi, false, [&](double c) {
            return probe(c - kProbe, c, o1).value_or(0) + probe(c, c + kProbe, o2).value_or(0);
        });
    }

    double exact(const Window& w, double o) const {
        double norm = 0;
        const std::vector<float> ref = songSlice(w.at, w.at + kMapWindow, &norm);
        if (ref.empty() || w.at + o < 0 || w.at + kMapWindow + o > videoLen) return 0;
        return rawBest(ref, norm, std::lround((w.at + o) * rate), long(std::ceil(kProbeSpan * rate))).first;
    }

    double rmsOf(double a, double b) const {
        const size_t i = size_t(std::max(0.0, a) * rate), j = std::min(song.size(), size_t(std::max(0.0, b) * rate));
        if (j <= i) return 0;
        double e = 0;
        for (size_t k = i; k < j; ++k) { const double v = sampleOf(song[k]); e += v * v; }
        return std::sqrt(e / double(j - i));
    }

    double soundAfter(double at) const {
        double seconds = 0;
        for (double t = std::max(at, 0.0); t + 1 <= songLen + 1e-9; t += 1) {
            const size_t i = size_t(t * rate), j = std::min(song.size(), size_t((t + 1) * rate));
            double e = 0;
            for (size_t k = i; k < j; ++k) { const double v = sampleOf(song[k]); e += v * v; }
            if (e / double(j - i) > kSilence * kSilence) seconds += 1;
        }
        return seconds;
    }

    MapResult build() const {
        MapResult r;
        if (songLen < kMapFirst + kMapWindow) { r.error = "too short"; return r; }
        const std::vector<Window> w = windows();
        struct Run {
            int first, last;
            std::vector<double> offsets, scores, raws;
            static double median(std::vector<double> v) {
                std::nth_element(v.begin(), v.begin() + long(v.size() / 2), v.end());
                return v[v.size() / 2];
            }
            double offset() const { return median(offsets); }
            double raw() const { return median(raws); }
        };
        std::vector<Run> runs;
        for (int i = 0; i < int(w.size()); ++i) {
            const Window& x = w[size_t(i)];
            if (!x.ok) continue;
            Run* r0 = runs.empty() ? nullptr : &runs.back();
            if (r0 && r0->last == i - 1 && std::abs(x.offset - r0->offsets.front()) <= kAgree) {
                r0->last = i;
                r0->offsets.push_back(x.offset);
                r0->scores.push_back(x.score);
                r0->raws.push_back(x.raw);
            } else {
                runs.push_back({i, i, {x.offset}, {x.score}, {x.raw}});
            }
        }
        runs.erase(std::remove_if(runs.begin(), runs.end(), [](const Run& r) { return r.offsets.size() < 2; }), runs.end());
        const auto agrees = [&](int i, double o, double raw) {
            const Window& x = w[size_t(i)];
            if (x.ok) return std::abs(x.offset - o) <= kAgree;
            return exact(x, o) >= std::max(kAccept, kRival * raw);
        };
        const int n = int(w.size());
        const auto startOf = [&](int i) { return w[size_t(i)].at; };
        const auto endOf = [&](int i) { return w[size_t(i)].at + kMapWindow; };
        std::vector<Run> joined;
        for (Run& r : runs) {
            if (!joined.empty() && std::abs(joined.back().offset() - r.offset()) <= kAgree) {
                Run& j = joined.back();
                const double o = j.offset(), raw = std::min(j.raw(), r.raw());
                bool all = true;
                for (int i = j.last + 1; i < r.first && all; ++i) all = agrees(i, o, raw);
                const bool bridged = !all && startOf(r.first) - endOf(j.last) < kJoinGap
                    && probe(endOf(j.last) - kProbe, startOf(r.first) + kProbe, o).value_or(0) >= kAccept;
                if (all || bridged) {
                    j.last = r.last;
                    j.offsets.insert(j.offsets.end(), r.offsets.begin(), r.offsets.end());
                    j.scores.insert(j.scores.end(), r.scores.begin(), r.scores.end());
                    j.raws.insert(j.raws.end(), r.raws.begin(), r.raws.end());
                    continue;
                }
            }
            joined.push_back(std::move(r));
        }
        std::vector<int> reachFirst(joined.size()), reachLast(joined.size());
        for (size_t k = 0; k < joined.size(); ++k) {
            const Run& r = joined[k];
            const int before = k > 0 ? joined[k - 1].last : -1, after = k + 1 < joined.size() ? joined[k + 1].first : n;
            int i = r.first;
            while (i - 1 > before && agrees(i - 1, r.offset(), r.raw())) --i;
            reachFirst[k] = i;
            i = r.last;
            while (i + 1 < after && agrees(i + 1, r.offset(), r.raw())) ++i;
            reachLast[k] = i;
        }
        std::vector<double> from(joined.size()), to(joined.size());
        for (size_t k = 0; k < joined.size(); ++k) {
            const double o = joined[k].offset();
            const int a = reachFirst[k], b = reachLast[k];
            const bool meets = k > 0 && reachLast[k - 1] + 1 >= a;
            if (meets)
                from[k] = to[k - 1] = placeCut(startOf(std::min(reachLast[k - 1], a)), endOf(std::max(reachLast[k - 1], a)),
                                               joined[k - 1].offset(), o);
            else
                from[k] = placeStart(std::max(a > 0 ? startOf(a - 1) : 0.0, k > 0 ? to[k - 1] : 0.0), endOf(a), o);
            if (k + 1 == joined.size() || reachLast[k] + 1 < reachFirst[k + 1])
                to[k] = placeEnd(startOf(b), b + 1 < n ? endOf(b + 1) : songLen, o);
        }
        if (!joined.empty()) {
            const double songRms = rmsOf(0, songLen);
            const auto against = [&](int i, double o) {
                const Window& x = w[size_t(i)];
                if (x.at + o < 0 || x.at + kMapWindow + o > videoLen || rmsOf(x.at, x.at + kMapWindow) < kLoud * songRms)
                    return false;
                const double here = exact(x, o);
                if (x.ok && x.raw >= kAccept && std::abs(x.offset - o) > kAgree && x.raw > here) return true;
                return here < kUnlike;
            };
            const double o0 = joined.front().offset(), o1 = joined.back().offset();
            bool head = true, tail = true;
            for (int i = 0; i < reachFirst.front() && head; ++i) head = !against(i, o0);
            for (int i = reachLast.back() + 1; i < n && tail; ++i) tail = !against(i, o1);
            if (head) from.front() = std::max(0.0, -o0);
            if (tail) to.back() = std::min(songLen, videoLen - o1);
        }
        double covered = 0;
        for (size_t k = 0; k < joined.size(); ++k) {
            const double o = joined[k].offset();
            const double a = std::max(from[k], -o), b = std::min(to[k], videoLen - o);
            if (b - a < kProbe) continue;
            double score = 0;
            for (double s : joined[k].scores) score += s;
            SyncSegment seg{a, b, a + o};
            seg.score = std::min(1.0, score / double(joined[k].scores.size()));
            seg.scored = true;
            r.segments.push_back(seg);
            covered += b - a;
        }
        r.coverage = std::min(1.0, covered / songLen);
        if (r.segments.empty()) { r.error = "no match"; r.coverage = 0; }
        else if (r.coverage < kMinCoverage) { r.error = "low coverage"; r.segments.clear(); }
        else if (soundAfter(r.segments.back().to) >= kMinTail) r.unmatchedFrom = r.segments.back().to;
        return r;
    }
};

}

MapResult buildMap(const std::vector<float>& song, const std::vector<float>& video, int rate) {
    return Mapper<float, float>(song, video, rate).build();
}

MapResult mapUris(const std::string& songUri, const std::string& videoUri, double songDuration,
                  Priority priority, const std::atomic<bool>* cancel, double maxVideo) {
    const auto build = [&] {
        MapResult r;
        std::string err;
        std::vector<int16_t> song = decode16(songUri, songDuration > 0 ? songDuration + 1 : kMaxVideo + 1, &err, kRate,
                                             priority, cancel);
        const double songLen = double(song.size()) / kRate;
        if (song.empty()) r.error = "track: " + err;
        else if (songDuration > 0 && songLen < songDuration * kWhole) r.error = "track: cut short";
        else if (songDuration <= 0 && songLen > kMaxVideo) r.error = "too long";
        else {
            const double limit = maxVideo > 0 ? maxVideo : kAnyVideo;
            std::vector<int16_t> video = decode16(videoUri, limit + 1, &err, kRate, priority, cancel);
            if (video.empty()) r.error = err;
            else if (double(video.size()) / kRate > limit) r.error = "too long";
            else if (cancel && cancel->load()) r.error = "cancelled";
            else r = Mapper<int16_t, int16_t>(song, video, kRate).build();
        }
        std::vector<int16_t>().swap(song);
        meloTrimHeap();
        return r;
    };
    return priority == Priority::Idle ? atIdle(build) : build();
}

}
