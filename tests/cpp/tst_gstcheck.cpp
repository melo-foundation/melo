// melo --check-gst: a file decodes or its line says what is missing.
#include "GstCheck.h"
#include "LibavRanks.h"
#include <QFile>
#include <QTemporaryDir>
#include <QTest>
#include <gst/gst.h>
#include <cstring>

class TstGstCheck : public QObject {
    Q_OBJECT

    static bool write(const QString& launch, const QString& path) {
        GError* err = nullptr;
        GstElement* p = gst_parse_launch(QStringLiteral("%1 ! filesink location=\"%2\"").arg(launch, path)
                                             .toUtf8().constData(), &err);
        if (!p || err) { if (err) g_error_free(err); if (p) gst_object_unref(p); return false; }
        gst_element_set_state(p, GST_STATE_PLAYING);
        GstBus* bus = gst_element_get_bus(p);
        GstMessage* m = gst_bus_timed_pop_filtered(bus, 20 * GST_SECOND,
            GstMessageType(GST_MESSAGE_EOS | GST_MESSAGE_ERROR));
        const bool ok = m && GST_MESSAGE_TYPE(m) == GST_MESSAGE_EOS;
        if (m) gst_message_unref(m);
        gst_object_unref(bus);
        gst_element_set_state(p, GST_STATE_NULL);
        gst_object_unref(p);
        return ok;
    }

    QTemporaryDir dir_;

private slots:
    void initTestCase() {
        gst_init(nullptr, nullptr);
        QVERIFY(dir_.isValid());
        if (!write(QStringLiteral("audiotestsrc num-buffers=50 ! opusenc ! webmmux"), dir_.filePath("opus.webm")))
            QSKIP("no opusenc/webmmux to make the fixture");
        if (!write(QStringLiteral("videotestsrc num-buffers=10 ! video/x-raw,width=64,height=48 "
                                  "! vp8enc deadline=1 ! webmmux"), dir_.filePath("vp8.webm")))
            QSKIP("no vp8enc to make the fixture");
    }

    void decodes() { QCOMPARE(meloGstCheck(dir_.path()), 0); }

    void missingDecoderFails() {
        // every Opus decoder out of autoplugging, as if its plugin were not shipped
        GList* all = gst_element_factory_list_get_elements(GST_ELEMENT_FACTORY_TYPE_DECODER, GST_RANK_NONE);
        GstCaps* opus = gst_caps_from_string("audio/x-opus");
        GList* opusDecoders = gst_element_factory_list_filter(all, opus, GST_PAD_SINK, FALSE);
        QVERIFY(opusDecoders);
        QList<QPair<GstPluginFeature*, guint>> ranks;
        for (GList* l = opusDecoders; l; l = l->next) {
            auto* f = GST_PLUGIN_FEATURE(l->data);
            ranks << qMakePair(f, gst_plugin_feature_get_rank(f));
            gst_plugin_feature_set_rank(f, GST_RANK_NONE);
        }
        const int failed = meloGstCheck(dir_.path());
        for (const auto& r : ranks) gst_plugin_feature_set_rank(r.first, r.second);
        gst_plugin_feature_list_free(opusDecoders);
        gst_plugin_feature_list_free(all);
        gst_caps_unref(opus);
        QCOMPARE(failed, 1);
    }

    // the decoder uridecodebin plugs for an Opus file and the raw format it hands on
    static QPair<QString, QString> opusDecode(const QString& path) {
        struct Seen { QString decoder, format; } seen;
        GstElement* pipe = gst_pipeline_new(nullptr);
        GstElement* dec = gst_element_factory_make("uridecodebin", nullptr);
        gst_bin_add(GST_BIN(pipe), dec);
        gchar* uri = gst_filename_to_uri(path.toUtf8().constData(), nullptr);
        g_object_set(dec, "uri", uri, nullptr);
        g_free(uri);
        g_signal_connect(dec, "deep-element-added", G_CALLBACK(+[](GstBin*, GstBin*, GstElement* e, gpointer u) {
            GstElementFactory* f = gst_element_get_factory(e);
            const gchar* klass = f ? gst_element_factory_get_metadata(f, GST_ELEMENT_METADATA_KLASS) : nullptr;
            if (klass && strstr(klass, "Decoder")) static_cast<Seen*>(u)->decoder = QString::fromUtf8(GST_OBJECT_NAME(f));
        }), &seen);
        g_signal_connect(dec, "pad-added", G_CALLBACK(+[](GstElement* d, GstPad* pad, gpointer u) {
            GstElement* sink = gst_element_factory_make("fakesink", nullptr);
            gst_bin_add(GST_BIN(GST_ELEMENT_PARENT(d)), sink);
            gst_element_sync_state_with_parent(sink);
            GstPad* in = gst_element_get_static_pad(sink, "sink");
            gst_pad_link(pad, in);
            gst_object_unref(in);
            if (GstCaps* caps = gst_pad_get_current_caps(pad)) {
                const gchar* f = gst_structure_get_string(gst_caps_get_structure(caps, 0), "format");
                static_cast<Seen*>(u)->format = QString::fromUtf8(f ? f : "");
                gst_caps_unref(caps);
            }
        }), &seen);
        gst_element_set_state(pipe, GST_STATE_PLAYING);
        GstBus* bus = gst_element_get_bus(pipe);
        if (GstMessage* m = gst_bus_timed_pop_filtered(bus, 10 * GST_SECOND,
                GstMessageType(GST_MESSAGE_EOS | GST_MESSAGE_ERROR))) gst_message_unref(m);
        gst_element_set_state(pipe, GST_STATE_NULL);
        gst_object_unref(bus);
        gst_object_unref(pipe);
        return {seen.decoder, seen.format};
    }

    // with gst-libav 1.22 or later, Opus decodes through avdec_opus to float; without it opusdec stays
    void opusDecodesToFloat() {
        GstPluginFeature* f = gst_registry_lookup_feature(gst_registry_get(), "avdec_opus");
        if (!f) QSKIP("no avdec_opus installed");
        if (!libavOpusFeatureTrims(gst_registry_get(), f)) { gst_object_unref(f); QSKIP("gst-libav before 1.22"); }
        const guint was = gst_plugin_feature_get_rank(f);
        QVERIFY(rankUpLibavOpus(gst_registry_get()));
        QCOMPARE(meloOpusDecoder(), QStringLiteral("avdec_opus"));
        const auto [decoder, format] = opusDecode(dir_.filePath("opus.webm"));
        QCOMPARE(decoder, QStringLiteral("avdec_opus"));
        QCOMPARE(format, QStringLiteral("F32LE"));

        gst_plugin_feature_set_rank(f, GST_RANK_NONE);
        const QString without = meloOpusDecoder();
        const auto [plainDecoder, plainFormat] = opusDecode(dir_.filePath("opus.webm"));
        gst_plugin_feature_set_rank(f, was);
        gst_object_unref(f);
        QCOMPARE(without, QStringLiteral("opusdec"));
        QCOMPARE(plainDecoder, QStringLiteral("opusdec"));
        QCOMPARE(plainFormat, QStringLiteral("S16LE"));
    }

    void unreadableFileFails() {
        QTemporaryDir d;
        QFile f(d.filePath("noise.bin"));
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write(QByteArray(4096, '\x5a'));
        f.close();
        QCOMPARE(meloGstCheck(d.path()), 1);
    }

    void emptyDirFails() {
        QTemporaryDir d;
        QVERIFY(meloGstCheck(d.path()) != 0);
    }
};

QTEST_GUILESS_MAIN(TstGstCheck)
#include "tst_gstcheck.moc"
