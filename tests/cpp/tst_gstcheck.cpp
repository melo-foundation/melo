#include "GstCheck.h"
#include "LibavRanks.h"
#include "PullRace.h"
#include <QFile>
#include <QSet>
#include <QTextStream>
#include <QTemporaryDir>
#include <QTest>
#include <gst/gst.h>
#include <cstdio>
#include <cstring>
#include <utility>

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

    static QByteArray apeV2Footer(const QByteArray& key, const QByteArray& value) {
        auto le32 = [](quint32 v) {
            QByteArray b(4, 0);
            for (int i = 0; i < 4; ++i) b[i] = char((v >> (8 * i)) & 0xff);
            return b;
        };
        const QByteArray item = le32(quint32(value.size())) + le32(0) + key + QByteArray(1, 0) + value;
        return item + "APETAGEX" + le32(2000) + le32(quint32(item.size() + 32)) + le32(1) + le32(0)
            + QByteArray(8, 0);
    }

    static QByteArray dsdSilence() { return QByteArray(4096 * 2 * 8, '\x69'); }
    static QByteArray le(quint64 v, int n) {
        QByteArray b(n, 0);
        for (int i = 0; i < n; ++i) b[i] = char((v >> (8 * i)) & 0xff);
        return b;
    }
    static QByteArray be(quint64 v, int n) {
        QByteArray b(n, 0);
        for (int i = 0; i < n; ++i) b[n - 1 - i] = char((v >> (8 * i)) & 0xff);
        return b;
    }
    static QByteArray dsf() {
        const QByteArray data = dsdSilence();
        const QByteArray fmt = "fmt " + le(52, 8) + le(1, 4) + le(0, 4) + le(2, 4) + le(2, 4) + le(2822400, 4)
            + le(1, 4) + le(quint64(data.size()) / 2 * 8, 8) + le(4096, 4) + le(0, 4);
        return "DSD " + le(28, 8) + le(28 + 52 + 12 + quint64(data.size()), 8) + le(0, 8) + fmt
            + "data" + le(12 + quint64(data.size()), 8) + data;
    }
    static QByteArray dff() {
        auto ck = [](const QByteArray& id, const QByteArray& body) {
            return id + be(quint64(body.size()), 8) + body + (body.size() % 2 ? QByteArray(1, 0) : QByteArray());
        };
        const QByteArray prop = ck("PROP", "SND " + ck("FS  ", be(2822400, 4)) + ck("CHNL", be(2, 2) + "SLFTSRGT")
                                   + ck("CMPR", "DSD " + QByteArray(1, 14) + "not compressed" + QByteArray(1, 0)));
        const QByteArray body = "DSD " + ck("FVER", be(0x01050000, 4)) + prop + ck("DSD ", dsdSilence());
        return "FRM8" + be(quint64(body.size()), 8) + body;
    }
    static int pluginVersion(const char* name) {
        GstPlugin* p = gst_registry_find_plugin(gst_registry_get(), name);
        if (!p) return 0;
        int major = 0, minor = 0, micro = 0;
        std::sscanf(gst_plugin_get_version(p), "%d.%d.%d", &major, &minor, &micro);
        gst_object_unref(p);
        return major * 10000 + minor * 100 + micro;
    }
    static bool save(const QString& path, const QByteArray& bytes) {
        QFile f(path);
        return f.open(QIODevice::WriteOnly) && f.write(bytes) == bytes.size();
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

    void opusDecodesToFloat() {
        GstPluginFeature* f = gst_registry_lookup_feature(gst_registry_get(), "avdec_opus");
        if (!f) QSKIP("no avdec_opus installed");
        const guint was = gst_plugin_feature_get_rank(f);
        applyLibavRanks(gst_registry_get(), QString());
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

    void shippedFormatsDecode() {
        QTemporaryDir d;
        if (!write(QStringLiteral("audiotestsrc num-buffers=50 ! aiffmux"), d.filePath("aiff.aiff")))
            QSKIP("no aiffmux to make the fixture");
        if (!write(QStringLiteral("audiotestsrc num-buffers=50 ! audioconvert ! wavpackenc"), d.filePath("wavpack.wv")))
            QSKIP("no wavpackenc to make the fixture");
        QFile wv(d.filePath("wavpack.wv"));
        QVERIFY(wv.open(QIODevice::ReadOnly));
        QByteArray tagged = wv.readAll();
        wv.close();
        tagged += apeV2Footer(QByteArrayLiteral("Title"), QByteArrayLiteral("melo"));
        QFile out(d.filePath("wavpack-apetag.wv"));
        QVERIFY(out.open(QIODevice::WriteOnly));
        out.write(tagged);
        out.close();
        const QString a = QStringLiteral("audiotestsrc num-buffers=50 ! audioconvert ! ");
        for (const auto& [launch, file] : {
                 std::pair{QStringLiteral("avenc_wmav2 ! asfmux"), QStringLiteral("wma.wma")},
                 std::pair{QStringLiteral("avenc_ac3 ! matroskamux"), QStringLiteral("ac3.mka")},
                 std::pair{QStringLiteral("avenc_eac3 ! matroskamux"), QStringLiteral("eac3.mka")},
                 std::pair{QStringLiteral("avenc_dca strict=experimental ! dcaparse ! matroskamux"), QStringLiteral("dts.mka")}})
            if (!write(a + launch, d.filePath(file))) {
                QFile::remove(d.filePath(file));
                qInfo("no %s fixture: the host cannot encode it", qPrintable(file));
            }
        QVERIFY(QFile::copy(QStringLiteral(MELO_SOURCE_DIR "/tests/cpp/data/sine.ape"), d.filePath(QStringLiteral("sine.ape"))));
        QVERIFY(save(d.filePath(QStringLiteral("dsd.dsf")), dsf()));
        QVERIFY(save(d.filePath(QStringLiteral("dsd.dff")), dff()));
        const int typefind = pluginVersion("typefindfunctions"), libav = pluginVersion("libav");
        if (typefind >= 12402 && typefind < 12404) {
            QFile::remove(d.filePath(QStringLiteral("wavpack.wv")));
            QFile::remove(d.filePath(QStringLiteral("wavpack-apetag.wv")));
            qInfo("no WavPack fixtures: typefindfunctions %d", typefind);
        }
        if (libav && libav < 12407) {
            QFile::remove(d.filePath(QStringLiteral("dsd.dff")));
            qInfo("no DFF fixture: libav %d", libav);
        }

        QFile list(QStringLiteral(MELO_SOURCE_DIR "/scripts/gst-plugins.txt"));
        QVERIFY(list.open(QIODevice::ReadOnly | QIODevice::Text));
#ifdef Q_OS_WIN
        const QString platform = QStringLiteral("windows");
#else
        const QString platform = QStringLiteral("linux");
#endif
        QSet<QString> shipped;
        QTextStream in(&list);
        while (!in.atEnd()) {
            const QStringList f = in.readLine().simplified().split(QLatin1Char(' '));
            if (f.size() >= 2 && !f[0].startsWith(QLatin1Char('#')) && (f[1] == QLatin1String("all") || f[1] == platform))
                shipped << f[0];
        }
        QVERIFY(!shipped.isEmpty());
        GList* all = gst_element_factory_list_get_elements(GST_ELEMENT_FACTORY_TYPE_DECODABLE, GST_RANK_NONE);
        QList<QPair<GstPluginFeature*, guint>> ranks;
        for (GList* l = all; l; l = l->next) {
            auto* f = GST_PLUGIN_FEATURE(l->data);
            const char* plugin = gst_plugin_feature_get_plugin_name(f);
            const bool keptLibav = g_strcmp0(plugin, "libav") == 0 && libavFeatureKept(gst_plugin_feature_get_name(f));
            if (plugin && shipped.contains(QString::fromUtf8(plugin))
                    && (g_strcmp0(plugin, "libav") != 0 || keptLibav)) continue;
            ranks << qMakePair(f, gst_plugin_feature_get_rank(f));
            gst_plugin_feature_set_rank(f, GST_RANK_NONE);
        }
        const int failed = meloGstCheck(d.path());
        for (const auto& r : ranks) gst_plugin_feature_set_rank(r.first, r.second);
        gst_plugin_feature_list_free(all);
        QCOMPARE(failed, 0);
    }

    static GstPadMode aiffMode(const QString& path, bool avoidRace) {
        GstElement* pipe = gst_pipeline_new(nullptr);
        GstElement* dec = gst_element_factory_make("uridecodebin", nullptr);
        gst_bin_add(GST_BIN(pipe), dec);
        gchar* uri = gst_filename_to_uri(path.toUtf8().constData(), nullptr);
        g_object_set(dec, "uri", uri, nullptr);
        g_free(uri);
        if (avoidRace) meloAvoidPullRace(dec);
        GstElement* parser = nullptr;
        g_signal_connect(dec, "deep-element-added", G_CALLBACK(+[](GstBin*, GstBin*, GstElement* e, gpointer u) {
            GstElementFactory* f = gst_element_get_factory(e);
            if (f && g_strcmp0(GST_OBJECT_NAME(f), "aiffparse") == 0) *static_cast<GstElement**>(u) = e;
        }), &parser);
        g_signal_connect(dec, "pad-added", G_CALLBACK(+[](GstElement* d, GstPad* pad, gpointer) {
            GstElement* sink = gst_element_factory_make("fakesink", nullptr);
            gst_bin_add(GST_BIN(GST_ELEMENT_PARENT(d)), sink);
            gst_element_sync_state_with_parent(sink);
            GstPad* in = gst_element_get_static_pad(sink, "sink");
            gst_pad_link(pad, in);
            gst_object_unref(in);
        }), nullptr);
        gst_element_set_state(pipe, GST_STATE_PLAYING);
        GstBus* bus = gst_element_get_bus(pipe);
        if (GstMessage* m = gst_bus_timed_pop_filtered(bus, 10 * GST_SECOND,
                GstMessageType(GST_MESSAGE_EOS | GST_MESSAGE_ERROR))) gst_message_unref(m);
        GstPadMode mode = GST_PAD_MODE_NONE;
        if (parser) {
            GstPad* sp = gst_element_get_static_pad(parser, "sink");
            mode = GST_PAD_MODE(sp);
            gst_object_unref(sp);
        }
        gst_element_set_state(pipe, GST_STATE_NULL);
        gst_object_unref(bus);
        gst_object_unref(pipe);
        return mode;
    }

    void aiffParsesInPushMode() {
        QTemporaryDir d;
        if (!write(QStringLiteral("audiotestsrc num-buffers=50 ! aiffmux"), d.filePath("aiff.aiff")))
            QSKIP("no aiffmux to make the fixture");
        QCOMPARE(aiffMode(d.filePath("aiff.aiff"), false), GST_PAD_MODE_PULL);
        QCOMPARE(aiffMode(d.filePath("aiff.aiff"), true), GST_PAD_MODE_PUSH);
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
