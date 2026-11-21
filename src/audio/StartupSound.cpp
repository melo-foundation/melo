#include "StartupSound.h"
#include "../core/LogClock.h"

#include <gst/app/gstappsrc.h>
#include <gst/audio/streamvolume.h>
#include <cmath>
#include <cstdio>
#include <string>

StartupSound::~StartupSound() { stop(); }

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

bool StartupSound::play(const QByteArray& encoded, GstElement* sink, double gain) {
    if (sink) gst_object_ref_sink(sink);
    const auto drop = [sink] { if (sink) gst_object_unref(sink); return false; };
    if (pipeline_ || encoded.isEmpty() || !sink || !(gain > 0.0)) return drop();

    GstElement* src  = gst_element_factory_make("appsrc", nullptr);
    GstElement* dec  = gst_element_factory_make("decodebin", nullptr);
    GstElement* conv = gst_element_factory_make("audioconvert", nullptr);
    GstElement* res  = gst_element_factory_make("audioresample", nullptr);
    GstElement* vol  = gst_element_factory_make("volume", nullptr);
    if (!src || !dec || !conv || !res || !vol) {
        for (GstElement* e : {src, dec, conv, res, vol})
            if (e) gst_object_unref(gst_object_ref_sink(e));
        std::fprintf(stderr, "[%9.1f] [audio] startup sound: elements missing\n", meloLogMs());
        return drop();
    }
    pipeline_ = gst_pipeline_new("startup-sound");
    gst_bin_add_many(GST_BIN(pipeline_), src, dec, conv, res, vol, sink, nullptr);
    gst_object_unref(sink);   // the pipeline holds it
    sink_ = sink;
    gst_element_link(src, dec);
    gst_element_link_many(conv, res, vol, sink, nullptr);
    g_signal_connect(dec, "pad-added", G_CALLBACK(+[](GstElement*, GstPad* pad, gpointer conv) {
        GstPad* in = gst_element_get_static_pad(GST_ELEMENT(conv), "sink");
        if (!gst_pad_is_linked(in)) gst_pad_link(pad, in);
        gst_object_unref(in);
    }), conv);

    // Gain where the player puts it: a stream-volume sink takes it server-side, as AudioEngine's does.
    gainEl_ = GST_IS_STREAM_VOLUME(sink) ? sink : vol;
    g_object_set(gainEl_, "volume", gain, nullptr);

    g_object_set(src, "format", GST_FORMAT_BYTES, nullptr);
    GstBuffer* buf = gst_buffer_new_allocate(nullptr, gsize(encoded.size()), nullptr);
    gst_buffer_fill(buf, 0, encoded.constData(), gsize(encoded.size()));
    gst_app_src_push_buffer(GST_APP_SRC(src), buf);
    gst_app_src_end_of_stream(GST_APP_SRC(src));

    // Handed to Qt's event loop: Qt on Windows never runs the default GLib context.
    GstBus* bus = gst_element_get_bus(pipeline_);
    gst_bus_set_sync_handler(bus, [](GstBus*, GstMessage* msg, gpointer user) -> GstBusSyncReply {
        const GstMessageType t = GST_MESSAGE_TYPE(msg);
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
                self->stop();
                emit self->finished();
            }, Qt::QueuedConnection);
        }
        return GST_BUS_DROP;
    }, this, nullptr);
    gst_object_unref(bus);

    std::fprintf(stderr, "[%9.1f] [audio] startup sound: %s at %.0f%%\n", meloLogMs(),
                 sinkName(sink).c_str(), std::cbrt(gain) * 100);
    if (gst_element_set_state(pipeline_, GST_STATE_PLAYING) == GST_STATE_CHANGE_FAILURE) {
        std::fprintf(stderr, "[%9.1f] [audio] startup sound: the sink will not start\n", meloLogMs());
        stop();
        return false;
    }
    return true;
}

double StartupSound::appliedGain() const {
    if (!gainEl_) return -1;
    gdouble g = 0;
    g_object_get(gainEl_, "volume", &g, nullptr);
    return g;
}

void StartupSound::stop() {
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
