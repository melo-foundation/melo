// melo --check-gst: a file decodes or its line says what is missing.
#include "GstCheck.h"
#include <QFile>
#include <QTemporaryDir>
#include <QTest>
#include <gst/gst.h>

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
