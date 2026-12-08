#include "GstCheck.h"
#include <QDir>
#include <QStringList>
#include <QUrl>
#include <gst/gst.h>
#include <cstdio>
#include <cstring>
#include <mutex>

namespace {

struct CheckRun {
    GstElement* pipe = nullptr;
    std::mutex m;
    QStringList used;      // demuxers, parsers and decoders decodebin plugged
    QStringList missing;   // streams nothing could decode
    int raw = 0;
};

void onPad(GstElement*, GstPad* pad, gpointer user) {
    auto* r = static_cast<CheckRun*>(user);
    GstCaps* caps = gst_pad_get_current_caps(pad);
    if (!caps) caps = gst_pad_query_caps(pad, nullptr);
    const char* name = gst_structure_get_name(gst_caps_get_structure(caps, 0));
    const bool raw = g_str_has_prefix(name, "audio/x-raw") || g_str_has_prefix(name, "video/x-raw");
    gst_caps_unref(caps);
    if (!raw) return;
    GstElement* sink = gst_element_factory_make("fakesink", nullptr);
    g_object_set(sink, "sync", FALSE, nullptr);
    gst_bin_add(GST_BIN(r->pipe), sink);
    gst_element_sync_state_with_parent(sink);
    GstPad* in = gst_element_get_static_pad(sink, "sink");
    if (gst_pad_link(pad, in) == GST_PAD_LINK_OK) {
        std::lock_guard<std::mutex> l(r->m);
        ++r->raw;
    }
    gst_object_unref(in);
}

void onUnknownType(GstElement*, GstPad*, GstCaps* caps, gpointer user) {
    auto* r = static_cast<CheckRun*>(user);
    gchar* s = gst_caps_to_string(caps);
    std::lock_guard<std::mutex> l(r->m);
    r->missing << QString::fromUtf8(s).section(QLatin1Char(','), 0, 0);
    g_free(s);
}

void onElementAdded(GstBin*, GstBin*, GstElement* el, gpointer user) {
    auto* r = static_cast<CheckRun*>(user);
    GstElementFactory* f = gst_element_get_factory(el);
    if (!f || GST_IS_BIN(el)) return;
    const gchar* klass = gst_element_factory_get_metadata(f, GST_ELEMENT_METADATA_KLASS);
    if (!klass || !(strstr(klass, "Demux") || strstr(klass, "Parser") || strstr(klass, "Decoder"))) return;
    const QString n = QString::fromUtf8(GST_OBJECT_NAME(f));
    std::lock_guard<std::mutex> l(r->m);
    if (!r->used.contains(n)) r->used << n;
}

// empty when the file decoded to the end
QString decode(const QString& path, CheckRun& r) {
    GstElement* dec = gst_element_factory_make("uridecodebin", nullptr);
    if (!dec) return QStringLiteral("no uridecodebin");
    r.pipe = gst_pipeline_new(nullptr);
    gst_bin_add(GST_BIN(r.pipe), dec);
    g_object_set(dec, "uri", QUrl::fromLocalFile(path).toEncoded().constData(), nullptr);
    g_signal_connect(dec, "pad-added", G_CALLBACK(onPad), &r);
    g_signal_connect(dec, "unknown-type", G_CALLBACK(onUnknownType), &r);
    g_signal_connect(dec, "deep-element-added", G_CALLBACK(onElementAdded), &r);

    QString err;
    GstBus* bus = gst_element_get_bus(r.pipe);
    if (gst_element_set_state(r.pipe, GST_STATE_PLAYING) == GST_STATE_CHANGE_FAILURE)
        err = QStringLiteral("will not start");
    // 30 s: a fixture is a second or two of media
    const gint64 deadline = g_get_monotonic_time() + 30 * G_USEC_PER_SEC;
    while (err.isEmpty()) {
        const gint64 left = deadline - g_get_monotonic_time();
        if (left <= 0) { err = QStringLiteral("no end of stream in 30 s"); break; }
        GstMessage* msg = gst_bus_timed_pop_filtered(bus, left * GST_USECOND,
            GstMessageType(GST_MESSAGE_EOS | GST_MESSAGE_ERROR | GST_MESSAGE_ELEMENT));
        if (!msg) continue;
        if (GST_MESSAGE_TYPE(msg) == GST_MESSAGE_EOS) {
            gst_message_unref(msg);
            break;
        }
        if (GST_MESSAGE_TYPE(msg) == GST_MESSAGE_ERROR) {
            GError* e = nullptr;
            gst_message_parse_error(msg, &e, nullptr);
            err = QString::fromUtf8(e ? e->message : "error");
            g_clear_error(&e);
        } else if (const GstStructure* s = gst_message_get_structure(msg);
                   s && gst_structure_has_name(s, "missing-plugin")) {
            const gchar* what = gst_structure_get_string(s, "name");
            std::lock_guard<std::mutex> l(r.m);
            r.missing << QString::fromUtf8(what ? what : "a plugin");
        }
        gst_message_unref(msg);
    }
    gst_element_set_state(r.pipe, GST_STATE_NULL);
    gst_object_unref(bus);
    gst_object_unref(r.pipe);
    r.pipe = nullptr;
    if (!r.missing.isEmpty()) return QStringLiteral("missing %1").arg(r.missing.join(QStringLiteral(", ")));
    if (!err.isEmpty()) return err;
    if (r.raw == 0) return QStringLiteral("no audio or video");
    return {};
}

}

QString meloOpusDecoder() {
    GList* all = gst_element_factory_list_get_elements(GST_ELEMENT_FACTORY_TYPE_DECODABLE, GST_RANK_MARGINAL);
    GstCaps* opus = gst_caps_from_string("audio/x-opus, channel-mapping-family=(int)0, channels=(int)2");
    GList* fit = gst_element_factory_list_filter(all, opus, GST_PAD_SINK, FALSE);
    fit = g_list_sort(fit, gst_plugin_feature_rank_compare_func);   // decodebin's order
    QString name;
    for (GList* l = fit; l && name.isEmpty(); l = l->next) {
        const gchar* klass = gst_element_factory_get_metadata(GST_ELEMENT_FACTORY(l->data), GST_ELEMENT_METADATA_KLASS);
        if (klass && strstr(klass, "Decoder")) name = QString::fromUtf8(GST_OBJECT_NAME(l->data));
    }
    gst_plugin_feature_list_free(fit);
    gst_plugin_feature_list_free(all);
    gst_caps_unref(opus);
    return name;
}

int meloGstCheck(const QString& dir) {
    const QFileInfoList files = QDir(dir).entryInfoList(QDir::Files, QDir::Name);
    GList* plugins = gst_registry_get_plugin_list(gst_registry_get());
    std::fprintf(stderr, "[gst-check] %u plugins, %lld file(s) in %s\n", g_list_length(plugins),
                 static_cast<long long>(files.size()), qPrintable(QDir::toNativeSeparators(dir)));
    gst_plugin_list_free(plugins);
    const QString opus = meloOpusDecoder();
    std::fprintf(stderr, "[gst-check] opus: %s\n", opus.isEmpty() ? "no decoder" : qPrintable(opus));
    if (files.isEmpty()) return 1;
    int failed = 0;
    for (const QFileInfo& fi : files) {
        CheckRun r;
        const QString err = decode(fi.absoluteFilePath(), r);
        if (!err.isEmpty()) ++failed;
        std::fprintf(stderr, "[gst-check] %s: %s (%s)\n", qPrintable(fi.fileName()),
                     err.isEmpty() ? "ok" : qPrintable(QStringLiteral("FAILED, ") + err),
                     qPrintable(r.used.join(QLatin1Char(' '))));
    }
    std::fprintf(stderr, "[gst-check] %d failed\n", failed);
    return failed;
}
