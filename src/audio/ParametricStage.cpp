#include "ParametricStage.h"

#include <gst/audio/gstaudiofilter.h>
#include <gst/base/gstbasetransform.h>
#include <algorithm>
#include <atomic>
#include <cmath>
#include <complex>
#include <mutex>
#include <optional>
#include <utility>
#include <vector>

Biquad cookbookBiquad(PeqType type, double freq, double gainDb, double q, double rate)
{
    const double w0 = 2 * M_PI * std::clamp(freq, 1.0, 0.49 * rate) / rate;
    const double a = std::pow(10, gainDb / 40), c = std::cos(w0);
    const double alpha = std::sin(w0) / (2 * std::max(q, 1e-3)), beta = 2 * std::sqrt(a) * alpha;
    double b0, b1, b2, a0, a1, a2;
    switch (type) {
    case PeqType::LowShelf:
        b0 = a * ((a + 1) - (a - 1) * c + beta);
        b1 = 2 * a * ((a - 1) - (a + 1) * c);
        b2 = a * ((a + 1) - (a - 1) * c - beta);
        a0 = (a + 1) + (a - 1) * c + beta;
        a1 = -2 * ((a - 1) + (a + 1) * c);
        a2 = (a + 1) + (a - 1) * c - beta;
        break;
    case PeqType::HighShelf:
        b0 = a * ((a + 1) + (a - 1) * c + beta);
        b1 = -2 * a * ((a - 1) + (a + 1) * c);
        b2 = a * ((a + 1) + (a - 1) * c - beta);
        a0 = (a + 1) - (a - 1) * c + beta;
        a1 = 2 * ((a - 1) - (a + 1) * c);
        a2 = (a + 1) - (a - 1) * c - beta;
        break;
    case PeqType::Peak:
    default:
        b0 = 1 + alpha * a;
        b1 = -2 * c;
        b2 = 1 - alpha * a;
        a0 = 1 + alpha / a;
        a1 = -2 * c;
        a2 = 1 - alpha / a;
        break;
    }
    return {b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0};
}

double magnitudeDb(const Biquad& c, double freq, double rate)
{
    const std::complex<double> z = std::polar(1.0, -2 * M_PI * freq / rate);
    return 20 * std::log10(std::abs((c.b0 + c.b1 * z + c.b2 * z * z) / (1.0 + c.a1 * z + c.a2 * z * z)));
}

namespace {

constexpr int kRampMs = 20;
constexpr int kBlock = 32;
constexpr double kSettled = 1e-9;
constexpr int kFadeMs = 5;
constexpr double kTiny = 1e-30;

struct Target {
    QList<PeqBand> bands;
    double preamp = 1;
    bool active() const { return !bands.isEmpty() || preamp != 1; }
};

double ease(double p) { return 0.5 - 0.5 * std::cos(M_PI * p); }

struct Slot {
    PeqType type = PeqType::Peak;
    double f0 = 1000, q0 = 1, g0 = 0, f1 = 1000, q1 = 1, g1 = 0;
    bool dying = false;
    qint64 fade = -1;
    Biquad c, from;
    std::vector<double> st;

    void at(double p, double* f, double* q, double* g) const
    {
        const double e = ease(p);
        *f = f0 * std::pow(f1 / f0, e);
        *q = q0 * std::pow(q1 / q0, e);
        *g = g0 + (g1 - g0) * e;
    }
    void design(double p, double rate)
    {
        double f, q, g;
        at(p, &f, &q, &g);
        c = cookbookBiquad(type, f, g, q, rate);
    }
    bool settled() const { return deviation() <= kSettled; }
    double deviation() const
    {
        double d = 0;
        for (size_t i = 0; i < st.size(); i += 4) d = std::max({d, std::abs(st[i + 2] - st[i]), std::abs(st[i + 3] - st[i + 1])});
        return d;
    }
};

struct Stage {
    std::mutex m;
    std::optional<Target> pending;

    Target target;
    bool fresh = true;
    int rate = 0, channels = 0;
    std::vector<Slot> bands;
    double pre0 = 1, pre1 = 1;
    qint64 done = 0, rampFrames = 0;
    std::vector<double> tail;
    std::vector<double> work;
    std::atomic<int> biquads{0};
    std::atomic<bool> still{true};
    std::atomic<GstClockTime> touched{0};

    double progress() const { return done >= rampFrames ? 1.0 : double(done) / double(rampFrames); }
    bool holding() const
    {
        return std::any_of(bands.begin(), bands.end(), [](const Slot& b) { return b.dying; });
    }
    qint64 fadeFrames() const { return std::max<qint64>(1, qint64(rate) * kFadeMs / 1000); }
    bool idle() const { return bands.empty() && pre1 == 1 && progress() >= 1; }

    Slot slotFor(const PeqBand& b, double startGain) const
    {
        Slot s;
        s.type = b.type;
        s.f0 = s.f1 = b.freq;
        s.q0 = s.q1 = b.q;
        s.g0 = startGain;
        s.g1 = b.gainDb;
        s.st.resize(size_t(channels) * 4);
        for (int ch = 0; ch < channels; ++ch) {
            s.st[ch * 4] = s.st[ch * 4 + 2] = tail[ch * 2];
            s.st[ch * 4 + 1] = s.st[ch * 4 + 3] = tail[ch * 2 + 1];
        }
        return s;
    }

    void jump()
    {
        bands.clear();
        for (const PeqBand& b : std::as_const(target.bands)) bands.push_back(slotFor(b, b.gainDb));
        for (Slot& s : bands) s.design(1, rate);
        pre0 = pre1 = target.preamp;
        done = rampFrames = 0;
        fresh = false;
    }

    void retarget()
    {
        const double p = progress();
        pre0 = pre0 + (pre1 - pre0) * ease(p);
        std::vector<Slot*> live;
        for (Slot& s : bands) {
            s.at(p, &s.f0, &s.q0, &s.g0);
            s.f1 = s.f0;
            s.q1 = s.q0;
            s.g1 = 0;
            if (!s.dying) live.push_back(&s);
        }
        std::vector<Slot> added;
        const QList<PeqBand>& want = std::as_const(target.bands);
        const qsizetype n = std::max(qsizetype(live.size()), want.size());
        for (qsizetype j = 0; j < n; ++j) {
            const bool have = j < qsizetype(live.size()), wanted = j < want.size();
            if (have && wanted && live[j]->type == want[j].type) {
                live[j]->f1 = want[j].freq;
                live[j]->q1 = want[j].q;
                live[j]->g1 = want[j].gainDb;
                continue;
            }
            if (have) live[j]->dying = true;
            if (wanted) added.push_back(slotFor(want[j], 0));
        }
        bands.insert(bands.end(), added.begin(), added.end());
        pre1 = target.preamp;
        done = 0;
        rampFrames = std::max<qint64>(1, qint64(rate) * kRampMs / 1000);
    }

    void process(float* data, qint64 frames)
    {
        const int nch = channels;
        for (qint64 i = 0; i < frames;) {
            const bool ramping = done < rampFrames;
            const qint64 n = ramping ? std::min<qint64>({kBlock, frames - i, rampFrames - done}) : frames - i;
            const double pa = progress();
            if (ramping) {
                done += n;
                for (Slot& s : bands) {
                    s.from = s.c;
                    s.design(progress(), rate);
                }
            }
            const double pb = progress();
            const double ga = pre0 + (pre1 - pre0) * ease(pa), gb = pre0 + (pre1 - pre0) * ease(pb);
            work.resize(size_t(n * nch));
            float* frame = data + i * nch;
            for (qint64 k = 0; k < n; ++k) {
                const double g = ramping ? ga + (gb - ga) * double(k + 1) / double(n) : gb;
                for (int ch = 0; ch < nch; ++ch) work[k * nch + ch] = frame[k * nch + ch] * g;
            }
            const double fadeLen = double(fadeFrames());
            for (Slot& s : bands) {
                const Biquad& a = s.from;
                for (int ch = 0; ch < nch; ++ch) {
                    double* st = &s.st[ch * 4];
                    double x1 = st[0], x2 = st[1], y1 = st[2], y2 = st[3];
                    for (qint64 k = 0; k < n; ++k) {
                        double& v = work[k * nch + ch];
                        Biquad c = s.c;
                        if (ramping) {
                            const double t = double(k + 1) / double(n);
                            c.b0 = a.b0 + (c.b0 - a.b0) * t;
                            c.b1 = a.b1 + (c.b1 - a.b1) * t;
                            c.b2 = a.b2 + (c.b2 - a.b2) * t;
                            c.a1 = a.a1 + (c.a1 - a.a1) * t;
                            c.a2 = a.a2 + (c.a2 - a.a2) * t;
                        }
                        const double x = v;
                        const double y = c.b0 * x + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
                        x2 = x1;
                        x1 = x;
                        y2 = y1;
                        y1 = y;
                        v = s.fade < 0 ? y : x + (y - x) * ease(double(std::max<qint64>(s.fade - k - 1, 0)) / fadeLen);
                    }
                    st[0] = x1, st[1] = x2, st[2] = y1, st[3] = y2;
                }
                if (s.fade >= 0) s.fade = std::max<qint64>(s.fade - n, 0);
            }
            for (qint64 k = 0; k < n * nch; ++k) frame[k] = float(work[k]);
            i += n;
        }
        for (Slot& s : bands)
            for (double& v : s.st)
                if (std::abs(v) < kTiny) v = 0;
        bands.erase(std::remove_if(bands.begin(), bands.end(), [](const Slot& s) { return s.fade == 0; }), bands.end());
        if (progress() >= 1) {
            bands.erase(std::remove_if(bands.begin(), bands.end(), [](const Slot& s) { return s.dying && s.settled(); }),
                        bands.end());
            for (Slot& s : bands)
                if (s.dying && s.fade < 0) s.fade = fadeFrames();
            pre0 = pre1;
        }
    }

    void keepTail(const float* data, qint64 frames)
    {
        for (int ch = 0; ch < channels; ++ch) {
            const double newest = data[(frames - 1) * channels + ch];
            tail[ch * 2 + 1] = frames >= 2 ? data[(frames - 2) * channels + ch] : tail[ch * 2];
            tail[ch * 2] = newest;
        }
    }
};

}

struct MeloPeq {
    GstAudioFilter parent;
    Stage* stage;
};

struct MeloPeqClass {
    GstAudioFilterClass parent_class;
};

G_DEFINE_TYPE(MeloPeq, melo_peq, GST_TYPE_AUDIO_FILTER)

static void melo_peq_finalize(GObject* object)
{
    delete reinterpret_cast<MeloPeq*>(object)->stage;
    G_OBJECT_CLASS(melo_peq_parent_class)->finalize(object);
}

static gboolean melo_peq_setup(GstAudioFilter* filter, const GstAudioInfo* info)
{
    Stage& s = *reinterpret_cast<MeloPeq*>(filter)->stage;
    if (GST_AUDIO_INFO_RATE(info) != s.rate || GST_AUDIO_INFO_CHANNELS(info) != s.channels) {
        s.rate = GST_AUDIO_INFO_RATE(info);
        s.channels = GST_AUDIO_INFO_CHANNELS(info);
        s.tail.assign(size_t(s.channels) * 2, 0.0);
        s.bands.clear();
        s.fresh = true;
    }
    return TRUE;
}

static gboolean melo_peq_stop(GstBaseTransform* trans)
{
    Stage& s = *reinterpret_cast<MeloPeq*>(trans)->stage;
    s.bands.clear();
    s.rate = s.channels = 0;
    s.fresh = true;
    std::lock_guard<std::mutex> lk(s.m);
    s.still = !(s.pending ? *s.pending : s.target).active();
    s.touched = 0;
    return TRUE;
}

static void melo_peq_before_transform(GstBaseTransform* trans, GstBuffer*)
{
    Stage& s = *reinterpret_cast<MeloPeq*>(trans)->stage;
    std::optional<Target> next;
    {
        std::lock_guard<std::mutex> lk(s.m);
        if (s.fresh || !s.holding()) next.swap(s.pending);
        if (next && next->active()) s.still = false;
    }
    if (next) s.target = std::move(*next);
    if (s.rate <= 0) return;
    if (s.fresh) s.jump();
    else if (next) s.retarget();
    gst_base_transform_set_passthrough(trans, s.idle());
    s.still = s.idle();
}

static GstFlowReturn melo_peq_transform_ip(GstBaseTransform* trans, GstBuffer* buf)
{
    Stage& s = *reinterpret_cast<MeloPeq*>(trans)->stage;
    if (s.channels <= 0) return GST_FLOW_NOT_NEGOTIATED;
    const bool through = gst_base_transform_is_passthrough(trans);
    GstMapInfo map;
    if (!gst_buffer_map(buf, &map, through ? GST_MAP_READ : GST_MAP_READWRITE)) return GST_FLOW_ERROR;
    auto* data = reinterpret_cast<float*>(map.data);
    const qint64 frames = qint64(map.size / sizeof(float)) / s.channels;
    if (frames > 0) {
        if (!through) s.process(data, frames);
        s.keepTail(data, frames);
    }
    gst_buffer_unmap(buf, &map);
    s.biquads.store(int(s.bands.size()));
    if (!through && GST_BUFFER_PTS_IS_VALID(buf))
        s.touched = GST_BUFFER_PTS(buf) + (GST_BUFFER_DURATION_IS_VALID(buf) ? GST_BUFFER_DURATION(buf) : 0);
    if (!through && s.idle()) {
        gst_base_transform_set_passthrough(trans, TRUE);
        s.still = true;
    }
    return GST_FLOW_OK;
}

static void melo_peq_class_init(MeloPeqClass* klass)
{
    G_OBJECT_CLASS(klass)->finalize = melo_peq_finalize;
    auto* element = GST_ELEMENT_CLASS(klass);
    gst_element_class_set_static_metadata(element, "melo parametric EQ", "Filter/Effect/Audio",
                                          "Cookbook biquads from a headphone preset", "melo");
    GstCaps* caps = gst_caps_from_string(GST_AUDIO_CAPS_MAKE("F32LE"));
    gst_audio_filter_class_add_pad_templates(GST_AUDIO_FILTER_CLASS(klass), caps);
    gst_caps_unref(caps);
    auto* trans = GST_BASE_TRANSFORM_CLASS(klass);
    trans->transform_ip = melo_peq_transform_ip;
    trans->before_transform = melo_peq_before_transform;
    trans->stop = melo_peq_stop;
    trans->transform_ip_on_passthrough = TRUE;
    GST_AUDIO_FILTER_CLASS(klass)->setup = melo_peq_setup;
}

static void melo_peq_init(MeloPeq* self)
{
    self->stage = new Stage;
    gst_base_transform_set_in_place(GST_BASE_TRANSFORM(self), TRUE);
    gst_base_transform_set_passthrough(GST_BASE_TRANSFORM(self), TRUE);
}

void meloRegisterParametric()
{
    static std::once_flag once;
    std::call_once(once, [] { gst_element_register(nullptr, "melopeq", GST_RANK_NONE, melo_peq_get_type()); });
}

void meloParametricSet(GstElement* peq, const PeqPreset& preset, bool on)
{
    if (!peq || !G_TYPE_CHECK_INSTANCE_TYPE(peq, melo_peq_get_type())) return;
    Target t;
    if (on) {
        if (!std::isfinite(preset.preampDb)) return;
        for (const PeqBand& b : preset.bands)
            if (!std::isfinite(b.freq) || !std::isfinite(b.q) || !std::isfinite(b.gainDb)) return;
        t.bands = preset.bands;
        t.preamp = std::pow(10, preset.preampDb / 20);
    }
    Stage& s = *reinterpret_cast<MeloPeq*>(peq)->stage;
    std::lock_guard<std::mutex> lk(s.m);
    s.pending = std::move(t);
}

bool meloParametricSettled(GstElement* peq)
{
    if (!peq || !G_TYPE_CHECK_INSTANCE_TYPE(peq, melo_peq_get_type())) return true;
    Stage& s = *reinterpret_cast<MeloPeq*>(peq)->stage;
    std::lock_guard<std::mutex> lk(s.m);
    return !(s.pending && s.pending->active()) && s.still;
}

bool meloParametricSettled(GstElement* peq, GstClockTime end)
{
    if (!meloParametricSettled(peq)) return false;
    if (!peq || !G_TYPE_CHECK_INSTANCE_TYPE(peq, melo_peq_get_type())) return true;
    const GstClockTime touched = reinterpret_cast<MeloPeq*>(peq)->stage->touched;
    return GST_CLOCK_TIME_IS_VALID(end) ? end > touched : touched == 0;
}

int meloParametricBiquads(GstElement* peq)
{
    if (!peq || !G_TYPE_CHECK_INSTANCE_TYPE(peq, melo_peq_get_type())) return 0;
    return reinterpret_cast<MeloPeq*>(peq)->stage->biquads.load();
}
