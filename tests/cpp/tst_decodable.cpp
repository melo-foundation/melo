#include "Decodable.h"
#include "LibavRanks.h"
#include <QSet>
#include <QTest>
#include <gst/gst.h>

class TstDecodable : public QObject {
    Q_OBJECT
private slots:
    void initTestCase() { gst_init(nullptr, nullptr); }

    void everyStepOfAWay() {
        const QSet<QString> caps = {"audio/x-flac", "audio/x-alac", "audio/x-ffmpeg-parsed-ape", "audio/x-musepack"};
        const QStringList got = meloDecodableFormats([&](DecodeStep step, const char* c) {
            return step == DecodeStep::Decoder && caps.contains(QString::fromLatin1(c));
        });
        QCOMPARE(got, QStringList({"flac", "mpc"}));
    }

    void demuxerAlone() {
        const QStringList got = meloDecodableFormats([](DecodeStep step, const char* c) {
            return step == DecodeStep::Demuxer && QByteArray(c) == "audio/x-wav";
        });
        QCOMPARE(got, QStringList({"wav"}));
    }

    void namesMatchTheSidecar() {
        QStringList names;
        for (const DecodeFormat& f : meloDecodeFormats()) names << QString::fromLatin1(f.name);
        QCOMPARE(names, QStringList({"flac", "mp3", "aac", "alac", "opus", "vorbis", "wav", "aiff", "wavpack", "wma",
                                     "ac3", "eac3", "dts", "ape", "dsf", "dff", "tta", "mpc", "tak", "truehd", "mlp",
                                     "shorten"}));
    }

    void theRegistry() {
        GstPluginFeature* flac = gst_registry_lookup_feature(gst_registry_get(), "flacdec");
        if (!flac) QSKIP("no flacdec installed");
        gst_object_unref(flac);
        const QStringList got = meloDecodableFormats(DecodeFrom::File);
        QVERIFY2(got.contains("flac") && got.contains("wav"), qPrintable(got.join(',')));
        QVERIFY(!got.contains("tak"));
        GstPlugin* libav = gst_registry_find_plugin(gst_registry_get(), "libav");
        if (!libav) return;
        gst_object_unref(libav);
        rankDownLibav(gst_registry_get());
        GstPluginFeature* mpcdec = gst_registry_lookup_feature(gst_registry_get(), "musepackdec");
        const bool own = mpcdec && gst_plugin_feature_get_rank(mpcdec) >= GST_RANK_MARGINAL;
        if (mpcdec) gst_object_unref(mpcdec);
        QCOMPARE(meloDecodableFormats(DecodeFrom::File).contains("mpc"), own);
    }

    void overHttp() {
        GstPlugin* libav = gst_registry_find_plugin(gst_registry_get(), "libav");
        if (!libav) QSKIP("no gst-libav installed");
        const bool frees = libavFreesPipe(gst_plugin_get_version(libav));
        gst_object_unref(libav);
        const QStringList files = meloDecodableFormats(DecodeFrom::File);
        const QStringList streams = meloDecodableFormats(DecodeFrom::Stream);
        for (const QString& f : streams) QVERIFY2(files.contains(f), qPrintable(f));
        QVERIFY(!streams.contains("ape"));
        QVERIFY(!streams.contains("dff"));
        if (files.contains("dsf")) QCOMPARE(streams.contains("dsf"), !frees);
        GstPluginFeature* mpcdec = gst_registry_lookup_feature(gst_registry_get(), "musepackdec");
        const bool own = mpcdec && gst_plugin_feature_get_rank(mpcdec) >= GST_RANK_MARGINAL;
        if (mpcdec) gst_object_unref(mpcdec);
        QCOMPARE(streams.contains("mpc"), own);
        QVERIFY(streams.contains("flac"));
        qInfo("files: %s; over HTTP: %s", qPrintable(files.join(',')), qPrintable(streams.join(',')));
    }
};

QTEST_GUILESS_MAIN(TstDecodable)
#include "tst_decodable.moc"
