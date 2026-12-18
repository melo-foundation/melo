#include "StartupSound.h"
#include "LibavRanks.h"
#include "../core/LogClock.h"

#include <gst/app/gstappsrc.h>
#include <gst/audio/streamvolume.h>
#include <QFileInfo>
#include <QTime>
#include <algorithm>
#include <cmath>
#include <vector>
#include <cstdio>
#include <cstring>
#include <string>

StartupSound::~StartupSound() { stop(); }

static void wallLog(const char* what) {
    std::fprintf(stderr, "[melo] %s startup sound: %s\n",
                 qPrintable(QTime::currentTime().toString(QStringLiteral("HH:mm:ss.zzz"))), what);
}

static std::string sinkName(GstElement* sink) {
    GstElement* real = sink;
    if (GST_IS_BIN(sink)) {
        GstIterator* it = gst_bin_iterate_sinks(GST_BIN(sink));
        GValue v = G_VALUE_INIT;
        if (gst_iterator_next(it, &v) == GST_ITERATOR_OK) {
            real = GST_ELEMENT(g_value_get_object(&v));
            g_value_unset(&v);
        }
        gst_iterator_free(it);
    }
    GstElementFactory* f = gst_element_get_factory(real);
    std::string name = f ? gst_plugin_feature_get_name(GST_PLUGIN_FEATURE(f)) : GST_OBJECT_NAME(real);
    if (g_object_class_find_property(G_OBJECT_GET_CLASS(sink), "device")) {
        gchar* dev = nullptr;
        g_object_get(sink, "device", &dev, nullptr);
        if (dev && *dev) name += std::string(" ") + dev;
        g_free(dev);
    }
    return name;
}

namespace {
struct Onward {
    std::vector<GstElement*> next;
    GstElement* out;
    const char* late = nullptr;
};

void linkOnward(GstElement* from, GstPad* pad, gpointer data) {
    auto* o = static_cast<Onward*>(data);
    if (gst_pad_is_linked(pad)) return;
    for (GstElement* e : o->next) {
        GstPad* in = gst_element_get_compatible_pad(e, pad, nullptr);
        if (!in) continue;
        const bool ok = gst_pad_link(pad, in) == GST_PAD_LINK_OK;
        gst_object_unref(in);
        if (!ok) continue;
        if (e != o->out) gst_element_link(e, o->out);
        return;
    }
    GstElement* e = o->late ? gst_element_factory_make(o->late, nullptr) : nullptr;
    GstObject* bin = e ? gst_element_get_parent(from) : nullptr;
    if (!bin) {
        if (e) gst_object_unref(gst_object_ref_sink(e));
        return;
    }
    gst_bin_add(GST_BIN(bin), e);
    GstPad* in = gst_element_get_compatible_pad(e, pad, nullptr);
    const bool ok = in && gst_element_link(e, o->out) && gst_element_sync_state_with_parent(e)
        && gst_pad_link(pad, in) == GST_PAD_LINK_OK;
    if (in) gst_object_unref(in);
    if (!ok) {
        gst_element_set_state(e, GST_STATE_NULL);
        gst_bin_remove(GST_BIN(bin), e);
    }
    gst_object_unref(bin);
}

struct Chain {
    const char* caps = nullptr;
    std::vector<const char*> parse;
    std::vector<const char*> decode;
    const char* late = nullptr;
};

Chain chainFor(const QString& name, const QByteArray& bytes) {
    const QString suf = QFileInfo(name).suffix().toLower();
    if (suf == QLatin1String("mp3")) {
        if (bytes.startsWith("ID3")) return {"application/x-id3", {"id3demux", "mpegaudioparse"}, {"mpg123audiodec"}};
        return {"audio/mpeg, mpegversion=(int)1", {"mpegaudioparse"}, {"mpg123audiodec"}};
    }
    const char* opus = StartupSound::floatOpus() ? meloOpusDecoderName(gst_registry_get()) : "opusdec";
    const bool late = std::strcmp(opus, "opusdec") != 0;
    if (suf == QLatin1String("ogg") || suf == QLatin1String("oga")) {
        if (late) return {"application/ogg", {"oggdemux"}, {"vorbisdec"}, opus};
        return {"application/ogg", {"oggdemux"}, {"vorbisdec", opus}};
    }
    if (suf == QLatin1String("opus")) {
        if (late) return {"application/ogg", {"oggdemux"}, {}, opus};
        return {"application/ogg", {"oggdemux"}, {opus}};
    }
    if (suf == QLatin1String("flac")) return {"audio/x-flac", {"flacparse"}, {"flacdec"}};
    if (suf == QLatin1String("wav")) return {"audio/x-wav", {"wavparse"}, {}};
    return {};
}
}

bool StartupSound::prepare(const QByteArray& encoded, GstElement* sink, double gain, const QString& name) {
    if (sink) gst_object_ref_sink(sink);
    const auto drop = [sink] { if (sink) gst_object_unref(sink); return false; };
    if (pipeline_ || encoded.isEmpty() || !sink || !(gain > 0.0)) return drop();
    const Chain chain = chainFor(name, encoded);
    if (!chain.caps) {
        std::fprintf(stderr, "[%9.1f] [audio] startup sound: %s is not a sound\n", meloLogMs(), qPrintable(name));
        return drop();
    }

    std::vector<GstElement*> made;
    const auto make = [&made](const char* factory) {
        GstElement* e = gst_element_factory_make(factory, nullptr);
        made.push_back(e);
        return e;
    };
    GstElement* src = make("appsrc");
    std::vector<GstElement*> parse, decode;
    for (const char* f : chain.parse) parse.push_back(make(f));
    for (const char* f : chain.decode) decode.push_back(make(f));
    GstElement* conv = make("audioconvert");
    GstElement* res  = make("audioresample");
    GstElement* vol  = make("volume");
    if (std::find(made.begin(), made.end(), nullptr) != made.end()) {
        for (GstElement* e : made)
            if (e) gst_object_unref(gst_object_ref_sink(e));
        std::fprintf(stderr, "[%9.1f] [audio] startup sound: elements missing\n", meloLogMs());
        return drop();
    }
    pipeline_ = gst_pipeline_new("startup-sound");
    for (GstElement* e : made) gst_bin_add(GST_BIN(pipeline_), e);
    gst_bin_add(GST_BIN(pipeline_), sink);
    gst_object_unref(sink);
    sink_ = sink;
    GstCaps* caps = gst_caps_from_string(chain.caps);
    g_object_set(src, "caps", caps, nullptr);
    gst_caps_unref(caps);
    std::vector<GstElement*> line{src};
    line.insert(line.end(), parse.begin(), parse.end());
    for (size_t i = 0; i + 1 < line.size(); ++i) {
        if (gst_element_link(line[i], line[i + 1])) continue;
        auto* o = new Onward{{line[i + 1]}, line[i + 1]};
        g_signal_connect_data(line[i], "pad-added", G_CALLBACK(linkOnward), o,
                              [](gpointer d, GClosure*) { delete static_cast<Onward*>(d); }, GConnectFlags(0));
    }
    GstElement* last = line.back();
    if (!chain.late && decode.size() == 1 && gst_element_link(last, decode[0]) && gst_element_link(decode[0], conv)) {
    } else if (!chain.late && decode.empty() && gst_element_link(last, conv)) {
    } else {
        auto* o = new Onward{decode.empty() && !chain.late ? std::vector<GstElement*>{conv} : decode, conv, chain.late};
        g_signal_connect_data(last, "pad-added", G_CALLBACK(linkOnward), o,
                              [](gpointer d, GClosure*) { delete static_cast<Onward*>(d); }, GConnectFlags(0));
    }
    gst_element_link_many(conv, res, vol, sink, nullptr);

    if (GstPad* in = gst_element_get_static_pad(sink, "sink")) {
        gst_pad_add_probe(in, GST_PAD_PROBE_TYPE_BUFFER, [](GstPad* pad, GstPadProbeInfo* info, gpointer user) {
            auto* self = static_cast<StartupSound*>(user);
            const GstClockTime pts = GST_BUFFER_PTS(GST_PAD_PROBE_INFO_BUFFER(info));
            if (!GST_CLOCK_TIME_IS_VALID(pts) || pts < GstClockTime(self->maxMs_.load()) * GST_MSECOND)
                return GST_PAD_PROBE_OK;
            GstElement* el = GST_ELEMENT(gst_pad_get_parent(pad));
            if (el) {
                gst_element_post_message(el, gst_message_new_eos(GST_OBJECT(el)));
                gst_object_unref(el);
            }
            return GST_PAD_PROBE_REMOVE;
        }, this, nullptr);
        gst_object_unref(in);
    }
    if (g_object_class_find_property(G_OBJECT_GET_CLASS(sink), "signal-handoffs")) {
        g_object_set(sink, "signal-handoffs", TRUE, nullptr);
        g_signal_connect(sink, "handoff", G_CALLBACK(+[](GstElement* e, GstBuffer*, GstPad*, gpointer) {
            g_signal_handlers_disconnect_matched(e, G_SIGNAL_MATCH_DATA, 0, 0, nullptr, nullptr, nullptr);
            wallLog("first buffer played");
        }), nullptr);
    }

    gainEl_ = GST_IS_STREAM_VOLUME(sink) ? sink : vol;
    g_object_set(gainEl_, "volume", gain, nullptr);

    g_object_set(src, "format", GST_FORMAT_BYTES, nullptr);
    GstBuffer* buf = gst_buffer_new_allocate(nullptr, gsize(encoded.size()), nullptr);
    gst_buffer_fill(buf, 0, encoded.constData(), gsize(encoded.size()));
    gst_app_src_push_buffer(GST_APP_SRC(src), buf);
    gst_app_src_end_of_stream(GST_APP_SRC(src));

    GstBus* bus = gst_element_get_bus(pipeline_);
    gst_bus_set_sync_handler(bus, [](GstBus*, GstMessage* msg, gpointer user) -> GstBusSyncReply {
        const GstMessageType t = GST_MESSAGE_TYPE(msg);
        if (t == GST_MESSAGE_ASYNC_DONE) wallLog("ready at the sink");
        if (t == GST_MESSAGE_EOS || t == GST_MESSAGE_ERROR) {
            auto* self = static_cast<StartupSound*>(user);
            QString why;
            if (t == GST_MESSAGE_ERROR) {
                GError* err = nullptr;
                gst_message_parse_error(msg, &err, nullptr);
                why = QString::fromUtf8(err ? err->message : "?");
                g_clear_error(&err);
            }
            QMetaObject::invokeMethod(self, [self, why] {
                if (!self->active()) return;
                if (!why.isEmpty())
                    std::fprintf(stderr, "[%9.1f] [audio] startup sound: %s\n", meloLogMs(), qPrintable(why));
                self->end();
            }, Qt::QueuedConnection);
        }
        return GST_BUS_DROP;
    }, this, nullptr);
    gst_object_unref(bus);

    std::fprintf(stderr, "[%9.1f] [audio] startup sound: %s at %.0f%%\n", meloLogMs(),
                 sinkName(sink).c_str(), std::cbrt(gain) * 100);
    bool failed;
    {
        std::lock_guard<std::mutex> l(lock_);
        ready_ = true;
        failed = gst_element_set_state(pipeline_, goAsked_ ? GST_STATE_PLAYING : GST_STATE_PAUSED)
                 == GST_STATE_CHANGE_FAILURE;
    }
    if (failed) {
        std::fprintf(stderr, "[%9.1f] [audio] startup sound: the sink will not start\n", meloLogMs());
        stop();
        return false;
    }
    return true;
}

void StartupSound::go() {
    std::lock_guard<std::mutex> l(lock_);
    if (goAsked_) return;
    goAsked_ = true;
    wallLog("go");
    if (ready_) gst_element_set_state(pipeline_, GST_STATE_PLAYING);
}

void StartupSound::end() {
    if (!active()) return;
    stop();
    emit finished();
}

double StartupSound::appliedGain() const {
    if (!gainEl_) return -1;
    gdouble g = 0;
    g_object_get(gainEl_, "volume", &g, nullptr);
    return g;
}

void StartupSound::stop() {
    std::lock_guard<std::mutex> l(lock_);
    ready_ = false;
    if (!pipeline_) return;
    if (GstBus* bus = gst_element_get_bus(pipeline_)) {
        gst_bus_set_sync_handler(bus, nullptr, nullptr, nullptr);
        gst_object_unref(bus);
    }
    gst_element_set_state(pipeline_, GST_STATE_NULL);
    gst_object_unref(pipeline_);
    pipeline_ = nullptr;
    sink_ = nullptr;
    gainEl_ = nullptr;
}
