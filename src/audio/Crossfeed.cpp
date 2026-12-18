#include "Crossfeed.h"

#include <gst/audio/gstaudiofilter.h>
#include <gst/base/gstbasetransform.h>
#include <algorithm>
#include <atomic>
#include <cmath>
#include <mutex>

namespace {

constexpr int kRampMs = 20;
constexpr int kBlock = 32;
constexpr double kTiny = 1e-30;

struct Level {
    double fcut, feedDb;
};
constexpr Level kLevels[4] = {{700, 0}, {650, 9.5}, {700, 6.0}, {700, 4.5}};

double shareOf(int level)
{
    if (level <= 0) return 0;
    const double r = std::pow(10, -kLevels[level].feedDb / 20);
    return r / (1 + r);
}

struct Stage {
    std::mutex m;
    int want = 0;
    bool still = true;
    std::atomic<GstClockTime> touched{0};

    int level = 0;
    bool fresh = true;
    int rate = 0;
    double g0 = 0, g1 = 0, f0 = 700, f1 = 700;
    gint64 done = 0, rampFrames = 0;
    double b0 = 0, a1 = 0;
    double xl = 0, yl = 0, xr = 0, yr = 0;
    float lastL = 0, lastR = 0;

    double progress() const { return done >= rampFrames ? 1.0 : double(done) / double(rampFrames); }
    bool idle() const { return g1 == 0 && progress() >= 1; }

    void design(double fcut)
    {
        const double k = std::tan(M_PI * std::min(fcut, 0.49 * rate) / rate);
        b0 = k / (1 + k);
        a1 = (k - 1) / (k + 1);
    }
    double cutAt(double p) const { return f0 * std::pow(f1 / f0, p); }

    void warm()
    {
        xl = yl = lastL;
        xr = yr = lastR;
    }

    void jump()
    {
        g0 = g1 = shareOf(level);
        f0 = f1 = kLevels[level].fcut;
        design(f1);
        warm();
        done = rampFrames = 0;
        fresh = false;
    }

    void retarget()
    {
        const double p = progress();
        const double g = g0 + (g1 - g0) * p, f = cutAt(p);
        if (g == 0) warm();
        g0 = g;
        g1 = shareOf(level);
        f0 = g == 0 ? kLevels[level].fcut : f;
        f1 = level ? kLevels[level].fcut : f0;
        done = 0;
        rampFrames = std::max<gint64>(1, gint64(rate) * kRampMs / 1000);
    }

    void process(float* data, gint64 frames)
    {
        for (gint64 i = 0; i < frames;) {
            const bool ramping = done < rampFrames;
            const gint64 n = ramping ? std::min<gint64>({kBlock, frames - i, rampFrames - done}) : frames - i;
            const double pa = progress();
            if (ramping) {
                done += n;
                design(cutAt(progress()));
            }
            const double pb = progress();
            const double ga = g0 + (g1 - g0) * pa, gb = g0 + (g1 - g0) * pb;
            float* frame = data + i * 2;
            for (gint64 k = 0; k < n; ++k) {
                const double g = ramping ? ga + (gb - ga) * double(k + 1) / double(n) : gb;
                const double l = frame[k * 2], r = frame[k * 2 + 1];
                const double lpl = b0 * (l + xl) - a1 * yl, lpr = b0 * (r + xr) - a1 * yr;
                xl = l, yl = lpl, xr = r, yr = lpr;
                frame[k * 2] = float(l + g * (lpr - lpl));
                frame[k * 2 + 1] = float(r + g * (lpl - lpr));
            }
            i += n;
        }
        for (double* v : {&xl, &yl, &xr, &yr})
            if (std::abs(*v) < kTiny) *v = 0;
        if (progress() >= 1) g0 = g1;
    }
};

}

struct MeloCrossfeed {
    GstAudioFilter parent;
    Stage* stage;
};

struct MeloCrossfeedClass {
    GstAudioFilterClass parent_class;
};

G_DEFINE_TYPE(MeloCrossfeed, melo_crossfeed, GST_TYPE_AUDIO_FILTER)

enum { PROP_0, PROP_LEVEL };

static void melo_crossfeed_finalize(GObject* object)
{
    delete reinterpret_cast<MeloCrossfeed*>(object)->stage;
    G_OBJECT_CLASS(melo_crossfeed_parent_class)->finalize(object);
}

static void melo_crossfeed_set_property(GObject* object, guint id, const GValue* value, GParamSpec* pspec)
{
    if (id != PROP_LEVEL) {
        G_OBJECT_WARN_INVALID_PROPERTY_ID(object, id, pspec);
        return;
    }
    Stage& s = *reinterpret_cast<MeloCrossfeed*>(object)->stage;
    std::lock_guard<std::mutex> lk(s.m);
    s.want = std::clamp(g_value_get_int(value), 0, 3);
}

static void melo_crossfeed_get_property(GObject* object, guint id, GValue* value, GParamSpec* pspec)
{
    if (id != PROP_LEVEL) {
        G_OBJECT_WARN_INVALID_PROPERTY_ID(object, id, pspec);
        return;
    }
    Stage& s = *reinterpret_cast<MeloCrossfeed*>(object)->stage;
    std::lock_guard<std::mutex> lk(s.m);
    g_value_set_int(value, s.want);
}

static gboolean melo_crossfeed_setup(GstAudioFilter* filter, const GstAudioInfo* info)
{
    Stage& s = *reinterpret_cast<MeloCrossfeed*>(filter)->stage;
    if (GST_AUDIO_INFO_CHANNELS(info) != 2) return FALSE;
    if (GST_AUDIO_INFO_RATE(info) != s.rate) {
        s.rate = GST_AUDIO_INFO_RATE(info);
        s.fresh = true;
    }
    return TRUE;
}

static gboolean melo_crossfeed_stop(GstBaseTransform* trans)
{
    Stage& s = *reinterpret_cast<MeloCrossfeed*>(trans)->stage;
    s.rate = 0;
    s.fresh = true;
    s.lastL = s.lastR = 0;
    s.touched = 0;
    std::lock_guard<std::mutex> lk(s.m);
    s.still = s.want == 0;
    return TRUE;
}

static void melo_crossfeed_before_transform(GstBaseTransform* trans, GstBuffer*)
{
    Stage& s = *reinterpret_cast<MeloCrossfeed*>(trans)->stage;
    const int was = s.level;
    {
        std::lock_guard<std::mutex> lk(s.m);
        s.level = s.want;
        if (s.level) s.still = false;
    }
    if (s.rate <= 0) return;
    if (s.fresh) s.jump();
    else if (s.level != was) s.retarget();
    gst_base_transform_set_passthrough(trans, s.idle());
    std::lock_guard<std::mutex> lk(s.m);
    s.still = s.idle();
}

static GstFlowReturn melo_crossfeed_transform_ip(GstBaseTransform* trans, GstBuffer* buf)
{
    Stage& s = *reinterpret_cast<MeloCrossfeed*>(trans)->stage;
    if (s.rate <= 0) return GST_FLOW_NOT_NEGOTIATED;
    const bool through = gst_base_transform_is_passthrough(trans);
    GstMapInfo map;
    if (!gst_buffer_map(buf, &map, through ? GST_MAP_READ : GST_MAP_READWRITE)) return GST_FLOW_ERROR;
    auto* data = reinterpret_cast<float*>(map.data);
    const gint64 frames = gint64(map.size / sizeof(float)) / 2;
    if (frames > 0) {
        s.lastL = data[(frames - 1) * 2];
        s.lastR = data[(frames - 1) * 2 + 1];
        if (!through) s.process(data, frames);
    }
    gst_buffer_unmap(buf, &map);
    if (!through && GST_BUFFER_PTS_IS_VALID(buf))
        s.touched = GST_BUFFER_PTS(buf) + (GST_BUFFER_DURATION_IS_VALID(buf) ? GST_BUFFER_DURATION(buf) : 0);
    if (!through && s.idle()) {
        gst_base_transform_set_passthrough(trans, TRUE);
        std::lock_guard<std::mutex> lk(s.m);
        s.still = true;
    }
    return GST_FLOW_OK;
}

static void melo_crossfeed_class_init(MeloCrossfeedClass* klass)
{
    auto* object = G_OBJECT_CLASS(klass);
    object->finalize = melo_crossfeed_finalize;
    object->set_property = melo_crossfeed_set_property;
    object->get_property = melo_crossfeed_get_property;
    g_object_class_install_property(object, PROP_LEVEL, g_param_spec_int("level", "Level", "0 off, 1 light, 2 medium, 3 strong",
        0, 3, 0, GParamFlags(G_PARAM_READWRITE | G_PARAM_STATIC_STRINGS)));
    auto* element = GST_ELEMENT_CLASS(klass);
    gst_element_class_set_static_metadata(element, "melo crossfeed", "Filter/Effect/Audio",
                                          "Feeds each channel's bass to the other for headphones", "melo");
    GstCaps* caps = gst_caps_from_string(
        "audio/x-raw, format=(string)F32LE, rate=(int)[1, MAX], channels=(int)2, layout=(string)interleaved");
    gst_audio_filter_class_add_pad_templates(GST_AUDIO_FILTER_CLASS(klass), caps);
    gst_caps_unref(caps);
    auto* trans = GST_BASE_TRANSFORM_CLASS(klass);
    trans->transform_ip = melo_crossfeed_transform_ip;
    trans->before_transform = melo_crossfeed_before_transform;
    trans->stop = melo_crossfeed_stop;
    trans->transform_ip_on_passthrough = TRUE;
    GST_AUDIO_FILTER_CLASS(klass)->setup = melo_crossfeed_setup;
}

static void melo_crossfeed_init(MeloCrossfeed* self)
{
    self->stage = new Stage;
    gst_base_transform_set_in_place(GST_BASE_TRANSFORM(self), TRUE);
    gst_base_transform_set_passthrough(GST_BASE_TRANSFORM(self), TRUE);
}

void meloRegisterCrossfeed()
{
    static std::once_flag once;
    std::call_once(once, [] { gst_element_register(nullptr, "melocrossfeed", GST_RANK_NONE, melo_crossfeed_get_type()); });
}

bool meloCrossfeedSettled(GstElement* xfeed)
{
    if (!xfeed || !G_TYPE_CHECK_INSTANCE_TYPE(xfeed, melo_crossfeed_get_type())) return true;
    Stage& s = *reinterpret_cast<MeloCrossfeed*>(xfeed)->stage;
    std::lock_guard<std::mutex> lk(s.m);
    return s.want == 0 && s.still;
}

bool meloCrossfeedSettled(GstElement* xfeed, GstClockTime end)
{
    if (!meloCrossfeedSettled(xfeed)) return false;
    if (!xfeed || !G_TYPE_CHECK_INSTANCE_TYPE(xfeed, melo_crossfeed_get_type())) return true;
    const GstClockTime touched = reinterpret_cast<MeloCrossfeed*>(xfeed)->stage->touched;
    return GST_CLOCK_TIME_IS_VALID(end) ? end > touched : touched == 0;
}
