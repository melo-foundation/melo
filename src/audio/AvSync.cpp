#include "AvSync.h"
#include <gst/gst.h>
#include <gst/app/gstappsink.h>
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstring>
#include <mutex>

namespace avsync {

std::vector<float> envelope(const std::vector<float>& pcm, int rate) {
    const size_t hop = size_t(rate / kEnvRate), win = hop * 2;
    std::vector<float> out;
    if (pcm.size() < win) return out;
    out.reserve(pcm.size() / hop);
    double prev = 0;
    bool first = true;
    for (size_t at = 0; at + win <= pcm.size(); at += hop) {
        double e = 0;
        for (size_t i = 0; i < win; ++i) e += double(pcm[at + i]) * pcm[at + i];
        const double l = std::log(1e-7 + e / double(win));
        out.push_back(first ? 0.f : float(std::max(0.0, l - prev)));
        prev = l;
        first = false;
    }
    return out;
}

namespace {

// Normalised correlation of `a` (zero mean, norm aNorm) against b[j .. j+a.size()),
// given prefix sums of b and b².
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

constexpr double kAccept = 0.3;     // below this neither pass is a match
constexpr double kRefineSpan = 0.015;   // s each side of a coarse pick the waveform pass looks
constexpr int kCandidates = 5;

}  // namespace

Match correlate(const std::vector<float>& ref, double refStart,
                const std::vector<float>& search, double searchStart, double maxShift, int rate) {
    Match m;
    std::vector<float> a = envelope(ref, rate);
    const std::vector<float> b = envelope(search, rate);
    if (a.size() < size_t(kEnvRate) * 2 || b.size() < a.size()) { m.error = "no match"; return m; }
    const double aNorm = centre(a);
    std::vector<double> s1, s2;
    prefix(b, s1, s2);
    // envelope frame j of `search` lines up with frame 0 of `ref` at offset (j/kEnvRate + searchStart) - refStart
    const long lo = std::max(0L, long(std::floor((refStart - searchStart - maxShift) * kEnvRate)));
    const long hi = std::min(long(b.size() - a.size()), long(std::ceil((refStart - searchStart + maxShift) * kEnvRate)));
    if (hi < lo) { m.error = "no match"; return m; }
    std::vector<double> score(size_t(hi - lo + 1));
    for (long j = lo; j <= hi; ++j) score[size_t(j - lo)] = ncc(a, aNorm, b, size_t(j), s1, s2);

    // the best few peaks, 0.2 s apart: a beat repeats, so the envelope alone can pick its neighbour
    std::vector<long> picks;
    std::vector<double> left = score;
    for (int k = 0; k < kCandidates; ++k) {
        const auto it = std::max_element(left.begin(), left.end());
        if (it == left.end() || *it <= 0) break;
        const long j = long(it - left.begin());
        picks.push_back(j + lo);
        for (long d = -20; d <= 20; ++d)
            if (j + d >= 0 && j + d < long(left.size())) left[size_t(j + d)] = -1;
    }
    if (picks.empty()) { m.error = "no match"; return m; }
    const double coarseBest = score[size_t(picks.front() - lo)];

    // the waveform pass: up to 4 s from the middle of the window, each pick ±15 ms
    const size_t seg = std::min(ref.size(), size_t(4 * rate));
    const size_t segAt = (ref.size() - seg) / 2;
    std::vector<float> ra(ref.begin() + long(segAt), ref.begin() + long(segAt + seg));
    const double raNorm = centre(ra);
    std::vector<double> r1, r2;
    prefix(search, r1, r2);
    double rawBest = 0, rawOffset = 0;
    const long span = long(std::ceil(kRefineSpan * rate));
    for (long p : picks) {
        const double coarse = double(p) / kEnvRate + searchStart - refStart;
        const long centreAt = long(std::lround((refStart + double(segAt) / rate + coarse - searchStart) * rate));
        for (long d = -span; d <= span; ++d) {
            const long j = centreAt + d;
            if (j < 0 || size_t(j) + seg > search.size()) continue;
            const double v = std::abs(ncc(ra, raNorm, search, size_t(j), r1, r2));
            if (v > rawBest) {
                rawBest = v;
                rawOffset = double(j) / rate + searchStart - (refStart + double(segAt) / rate);
            }
        }
    }
    if (rawBest >= kAccept) { m.ok = true; m.offset = rawOffset; m.score = rawBest; return m; }
    if (coarseBest >= kAccept) {
        m.ok = true;
        m.offset = double(picks.front()) / kEnvRate + searchStart - refStart;
        m.score = coarseBest;
        return m;
    }
    m.error = "no match";
    m.score = std::max(rawBest, coarseBest);
    return m;
}

namespace {

struct DecodeState {
    GstElement* convert = nullptr;
    std::atomic<bool> audio{false}, noMorePads{false};
    std::mutex m;
    std::vector<GstElement*> sinks;   // fakesinks for the streams that are not sound
};

// A stream a video or image decoder would take stays compressed: only the sound is decoded.
// Containers (video/x-matroska) carry on to their demuxer.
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
    // a stream nobody reads is drained, so the demuxer never waits on it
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

}  // namespace

std::vector<float> decode(const std::string& uri, double untilSeconds, std::string* error, int rate) {
    std::vector<float> out;
    auto fail = [&](const std::string& e) { if (error) *error = e; out.clear(); return out; };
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
    GstCaps* caps = gst_caps_new_simple("audio/x-raw", "format", G_TYPE_STRING, "F32LE",
                                        "channels", G_TYPE_INT, 1, "rate", G_TYPE_INT, rate,
                                        "layout", G_TYPE_STRING, "interleaved", nullptr);
    g_object_set(appsink, "caps", caps, "sync", FALSE, "max-buffers", 64u, "drop", FALSE, nullptr);
    gst_caps_unref(caps);
    gst_bin_add_many(GST_BIN(pipeline), decode, st.convert, resample, appsink, nullptr);
    gst_element_link_many(st.convert, resample, appsink, nullptr);
    g_signal_connect(decode, "autoplug-continue", G_CALLBACK(keepDecoding), nullptr);
    g_signal_connect(decode, "pad-added", G_CALLBACK(padAdded), &st);
    g_signal_connect(decode, "no-more-pads", G_CALLBACK(+[](GstElement*, gpointer u) {
        static_cast<DecodeState*>(u)->noMorePads.store(true);
    }), &st);
    gst_element_set_state(pipeline, GST_STATE_PLAYING);

    GstBus* bus = gst_element_get_bus(pipeline);
    const size_t want = size_t(untilSeconds * rate);
    const auto started = std::chrono::steady_clock::now();
    std::string err;
    for (;;) {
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
            if (std::chrono::steady_clock::now() - started > std::chrono::seconds(60)) { err = "timed out"; break; }
            continue;
        }
        GstBuffer* buf = gst_sample_get_buffer(s);
        GstMapInfo map;
        if (buf && gst_buffer_map(buf, &map, GST_MAP_READ)) {
            const auto* f = reinterpret_cast<const float*>(map.data);
            out.insert(out.end(), f, f + map.size / sizeof(float));
            gst_buffer_unmap(buf, &map);
        }
        gst_sample_unref(s);
        if (out.size() >= want) break;
    }
    gst_object_unref(bus);
    gst_element_set_state(pipeline, GST_STATE_NULL);
    gst_object_unref(pipeline);
    if (out.size() > want) out.resize(want);
    if (!err.empty() && (err == "no audio" || out.empty())) return fail(err);
    if (out.empty()) return fail("no audio");
    return out;
}

Match find(const std::string& trackAudioUri, const std::string& videoUri, double trackDuration) {
    constexpr double kWindow = 20, kShift = 45;
    const double dur = trackDuration > 0 ? trackDuration : 90;
    const double window = std::min(kWindow, std::max(4.0, dur * 0.5));
    const double from = std::clamp(dur * 0.3, 0.0, 45.0);
    Match m;
    std::string err;
    std::vector<float> track = decode(trackAudioUri, from + window, &err);
    if (track.empty()) { m.error = "track: " + err; return m; }
    const size_t a = std::min(track.size(), size_t(from * kRate));
    std::vector<float> ref(track.begin() + long(a), track.end());
    std::vector<float>().swap(track);
    std::vector<float> video = decode(videoUri, from + window + kShift, &err);
    if (video.empty()) { m.error = err; return m; }
    return correlate(ref, double(a) / kRate, video, 0, kShift);
}

}  // namespace avsync
