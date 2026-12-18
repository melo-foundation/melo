#include "LibavRanks.h"
#include "StreamDemux.h"
#include <QDir>
#include <QFile>
#include <QStringList>
#include <QTemporaryDir>
#include <QTest>
#include <gst/gst.h>

namespace {

struct Fake { const char* name; guint rank; };

const Fake* gFakes = nullptr;

void fakeClassInit(gpointer klass, gpointer) {
    gst_element_class_set_static_metadata(GST_ELEMENT_CLASS(klass), "fake", "Codec/Decoder/Audio", "fake", "melo");
}

gboolean registerFakes(GstPlugin* plugin) {
    for (const Fake* f = gFakes; f->name; ++f) {
        const QByteArray type = "MeloFake_" + QByteArray(f->name);
        const GType t = g_type_register_static_simple(GST_TYPE_ELEMENT, type.constData(), sizeof(GstElementClass),
                                                      fakeClassInit, sizeof(GstElement), nullptr, GTypeFlags(0));
        if (!gst_element_register(plugin, f->name, f->rank, t)) return FALSE;
    }
    return TRUE;
}

bool registerPlugin(const char* plugin, const Fake* fakes, const char* version = "1.0") {
    gFakes = fakes;
    return gst_plugin_register_static(GST_VERSION_MAJOR, GST_VERSION_MINOR, plugin, "fake", registerFakes,
                                      version, "LGPL", "melo", "melo", "https://example.org");
}

guint rankOf(const char* name) {
    GstPluginFeature* f = gst_registry_lookup_feature(gst_registry_get(), name);
    if (!f) return G_MAXUINT;
    const guint r = gst_plugin_feature_get_rank(f);
    gst_object_unref(f);
    return r;
}

}

class TstLibavRanks : public QObject {
    Q_OBJECT
private slots:
    void relayUrisAreLoopback() {
        QVERIFY(meloLoopbackUri("http://127.0.0.1:45000/s/1"));
        QVERIFY(meloLoopbackUri("http://localhost:8/x"));
        QVERIFY(meloLoopbackUri("http://[::1]:8/x"));
        QVERIFY(!meloLoopbackUri("https://rr1---sn-x.googlevideo.com/videoplayback"));
    }
    void initTestCase() { gst_init(nullptr, nullptr); }

    void keepList() {
        for (const char* n : {"avdec_aac", "avdec_alac", "avdec_h264", "avdec_opus", "avdec_wmav1", "avdec_wmav2",
                              "avdec_wmapro", "avdec_wmalossless", "avdec_wmavoice", "avdec_ac3", "avdec_eac3",
                              "avdec_dca", "avdec_ape", "avdemux_ape", "avdec_dsd_lsbf", "avdec_dsd_msbf",
                              "avdec_dsd_lsbf_planar", "avdec_dsd_msbf_planar", "avdemux_dsf", "avdemux_iff"})
            QVERIFY2(libavFeatureKept(n), n);
        for (const char* n : {"avdec_mpc7", "avdec_mpc8", "avdemux_mpc", "avdemux_mpc8", "avdec_h265", "avdec_h266",
                              "avdec_cfhd", "avdec_cook", "avdec_jpeg2000", "avdec_tiff", "avdec_hap", "avdec_mimic",
                              "avdec_camstudio", "avdec_vmnc", "avdec_cljr", "avdec_mace3", "avdec_mace6",
                              "avdec_g726", "avdec_g726le"})
            QVERIFY2(!libavFeatureKept(n), n);
        for (const char* n : {"avdec_aac_fixed", "avdec_aac_latm", "avdec_mp3", "avdec_ac3_fixed", "avdec_wmav2_fixed",
                              "avdemux_asf", "avdemux_xwma", "avdemux_aiff", "avdec_wavpack", "avmux_mp4", "avenc_aac",
                              "avenc_opus", "avenc_ac3", "avenc_wmav2", "avdec_opus_fixed", "avdeinterlace",
                              "avvideocompare", ""})
            QVERIFY2(!libavFeatureKept(n), n);
    }

    void fakePlugin() {
        static const Fake libav[] = {
            {"melofake_avdec_aac", GST_RANK_PRIMARY}, {"avdec_fake_mace6", GST_RANK_MARGINAL},
            {"avdec_fake_cfhd", GST_RANK_SECONDARY}, {"avdemux_fake_ape", GST_RANK_MARGINAL},
            {"avmux_fake_mp4", GST_RANK_NONE}, {"avfakedeinterlace", GST_RANK_MARGINAL}, {nullptr, 0}};
        static const Fake other[] = {{"avdec_fake_other", GST_RANK_PRIMARY}, {nullptr, 0}};
        QVERIFY(registerPlugin("melofakelibav", libav));
        QVERIFY(registerPlugin("melofakeother", other));
        QCOMPARE(rankDownLibav(gst_registry_get(), "melofakelibav"), 5);
        for (const char* n : {"melofake_avdec_aac", "avdec_fake_mace6", "avdec_fake_cfhd", "avdemux_fake_ape",
                              "avmux_fake_mp4", "avfakedeinterlace"})
            QVERIFY2(rankOf(n) == GST_RANK_NONE, n);
        QCOMPARE(rankOf("avdec_fake_other"), guint(GST_RANK_PRIMARY));

        GstPlugin* plugin = gst_registry_find_plugin(gst_registry_get(), "melofakelibav");
        QVERIFY(plugin);
        static const Fake late[] = {{"avdec_fake_late", GST_RANK_PRIMARY}, {nullptr, 0}};
        gFakes = late;
        QVERIFY(registerFakes(plugin));
        gst_object_unref(plugin);
        QCOMPARE(rankOf("avdec_fake_late"), guint(GST_RANK_NONE));
    }

    void insideTheBundle() {
        QVERIFY(libavFileInside("/tmp/.mount_meloAb/usr/lib/gstreamer-1.0/libgstlibav.so", "/tmp/.mount_meloAb"));
        QVERIFY(libavFileInside("/tmp/.mount_meloAb/usr/lib/gstreamer-1.0/libgstlibav.so", "/tmp/.mount_meloAb/"));
        QVERIFY(!libavFileInside("/tmp/.mount_meloAbc/lib/libgstlibav.so", "/tmp/.mount_meloAb"));
        QVERIFY(!libavFileInside("/usr/lib64/gstreamer-1.0/libgstlibav.so", "/tmp/.mount_meloAb"));
        QVERIFY(!libavFileInside("/usr/lib64/gstreamer-1.0/libgstlibav.so", ""));
        QVERIFY(!libavFileInside("/usr/lib64/gstreamer-1.0/libgstlibav.so", nullptr));
        QVERIFY(!libavFileInside(nullptr, "/usr"));
        QVERIFY(libavFileInside("C:\\Program Files\\melo\\app\\gst-plugins\\gstlibav.dll", "C:/Program Files/melo/app"));
#ifdef Q_OS_WIN
        QVERIFY(libavFileInside("c:\\program files\\melo\\app\\gst-plugins\\gstlibav.dll", "C:/Program Files/melo/app"));
#endif
    }

    void insideTheBundleThroughSymlinks() {
#ifdef Q_OS_WIN
        QSKIP("QFile::link makes a .lnk shortcut on Windows, and the app folder is no mount");
#endif
        QTemporaryDir d;
        QVERIFY(QDir(d.path()).mkpath("real/usr/lib/gstreamer-1.0"));
        QFile plugin(d.filePath("real/usr/lib/gstreamer-1.0/libgstlibav.so"));
        QVERIFY(plugin.open(QIODevice::WriteOnly));
        plugin.close();
        QVERIFY(QFile::link(d.filePath("real"), d.filePath("mount")));
        const QByteArray viaReal = d.filePath("real/usr/lib/gstreamer-1.0/libgstlibav.so").toUtf8();
        const QByteArray viaLink = d.filePath("mount/usr/lib/gstreamer-1.0/libgstlibav.so").toUtf8();
        QVERIFY(libavPluginIsBundled(viaReal.constData(), d.filePath("mount")));
        QVERIFY(libavPluginIsBundled(viaLink.constData(), d.filePath("real")));
        QVERIFY(libavPluginIsBundled(viaLink.constData(), d.filePath("mount") + "/"));
        QVERIFY(!libavPluginIsBundled(viaReal.constData(), d.filePath("elsewhere")));
        QVERIFY(!libavPluginIsBundled(viaReal.constData(), QString()));
        QVERIFY(!libavPluginIsBundled(nullptr, d.filePath("real")));
    }

    void systemPluginKeepsItsRanks() {
        GstPlugin* p = gst_registry_find_plugin(gst_registry_get(), "libav");
        if (!p) QSKIP("no gst-libav installed");
        gst_object_unref(p);
        const guint wma = rankOf("avdec_wmav2");
        QCOMPARE(rankDownBundledLibav(gst_registry_get(), QStringLiteral("/tmp/.mount_meloAb")), -1);
        QCOMPARE(rankDownBundledLibav(gst_registry_get(), QString()), -1);
        QCOMPARE(rankOf("avdec_wmav2"), wma);
        QCOMPARE(rankDownBundledLibav(gst_registry_get(), QStringLiteral("/tmp/.mount_meloAb")), -1);
    }

    void opusTrimmedFrom122() {
        QVERIFY(!libavTrimsOpus("1.20.3"));
        QVERIFY(!libavTrimsOpus("1.21.90"));
        QVERIFY(!libavTrimsOpus("0.30.0"));
        QVERIFY(libavTrimsOpus("1.22.0"));
        QVERIFY(libavTrimsOpus("1.26.11"));
        QVERIFY(libavTrimsOpus("1.28.9"));
        QVERIFY(libavTrimsOpus("2.0"));
        QVERIFY(!libavTrimsOpus("1"));
        QVERIFY(!libavTrimsOpus(""));
        QVERIFY(!libavTrimsOpus(nullptr));
        QVERIFY(!libavTrimsOpus("garbage"));
    }

    void anOldLibavKeepsOpusdec() {
        static const Fake libav[] = {{"melofake_old_avdec_opus", GST_RANK_MARGINAL}, {nullptr, 0}};
        QVERIFY(registerPlugin("melofakeoldopus", libav, "1.20.3"));
        QVERIFY(!rankUpLibavOpus(gst_registry_get(), "melofake_old_avdec_opus"));
        QCOMPARE(rankOf("melofake_old_avdec_opus"), guint(GST_RANK_MARGINAL));
        QVERIFY(!rankUpLibavOpus(gst_registry_get(), "melofake_old_late_opus"));
        GstPlugin* plugin = gst_registry_find_plugin(gst_registry_get(), "melofakeoldopus");
        QVERIFY(plugin);
        static const Fake late[] = {{"melofake_old_late_opus", GST_RANK_MARGINAL}, {nullptr, 0}};
        gFakes = late;
        QVERIFY(registerFakes(plugin));
        gst_object_unref(plugin);
        QCOMPARE(rankOf("melofake_old_late_opus"), guint(GST_RANK_MARGINAL));
        QCOMPARE(QByteArray(meloOpusDecoderName(gst_registry_get(), "melofake_old_avdec_opus")), QByteArray("opusdec"));
    }

    void opusRanksAboveOpusdec() {
        static const Fake libav[] = {{"melofake_avdec_opus", GST_RANK_MARGINAL}, {nullptr, 0}};
        QVERIFY(registerPlugin("melofakeopus", libav, "1.28.9"));
        QVERIFY(rankUpLibavOpus(gst_registry_get(), "melofake_avdec_opus"));
        QCOMPARE(rankOf("melofake_avdec_opus"), guint(kLibavOpusRank));
        QVERIFY(kLibavOpusRank > guint(GST_RANK_PRIMARY));
        QVERIFY(!rankUpLibavOpus(gst_registry_get(), "melofake_no_such_opus"));

        GstPlugin* plugin = gst_registry_find_plugin(gst_registry_get(), "melofakeopus");
        QVERIFY(plugin);
        static const Fake late[] = {{"melofake_no_such_opus", GST_RANK_MARGINAL}, {"avdec_fake_late_other", GST_RANK_MARGINAL},
                                    {nullptr, 0}};
        gFakes = late;
        QVERIFY(registerFakes(plugin));
        gst_object_unref(plugin);
        QCOMPARE(rankOf("melofake_no_such_opus"), guint(kLibavOpusRank));
        QCOMPARE(rankOf("avdec_fake_late_other"), guint(GST_RANK_MARGINAL));
        QCOMPARE(QByteArray(meloOpusDecoderName(gst_registry_get(), "melofake_avdec_opus")), QByteArray("melofake_avdec_opus"));
        QCOMPARE(QByteArray(meloOpusDecoderName(gst_registry_get(), "melofake_absent_opus")), QByteArray("opusdec"));
    }

    void systemOpusRanksAboveOpusdec() {
        GstPluginFeature* opus = gst_registry_lookup_feature(gst_registry_get(), "avdec_opus");
        if (!opus) QSKIP("no avdec_opus installed");
        gst_object_unref(opus);
        const guint wma = rankOf("avdec_wmav2"), opusdec = rankOf("opusdec");
        QCOMPARE(applyLibavRanks(gst_registry_get(), QStringLiteral("/tmp/.mount_meloAb")), -1);
        QVERIFY(rankOf("avdec_opus") > opusdec || opusdec == G_MAXUINT);
        QCOMPARE(rankOf("avdec_opus"), guint(kLibavOpusRank));
        QCOMPARE(rankOf("avdec_wmav2"), wma);
    }

    void pipeFreeingVersions_data() {
        QTest::addColumn<QByteArray>("version");
        QTest::addColumn<bool>("frees");
        for (const char* v : {"1.25.1", "1.26.0", "1.26.11", "1.27.1", "1.28.0", "1.28.3", "1.29.1", "1.26.11.1"})
            QTest::newRow(v) << QByteArray(v) << true;
        for (const char* v : {"1.24.12", "1.25.0", "1.26.12", "1.28.4", "1.28.9", "1.29.2", "1.30.0", "2.0.0", "", "x"})
            QTest::newRow(*v ? v : "empty") << QByteArray(v) << false;
    }
    void pipeFreeingVersions() {
        QFETCH(QByteArray, version);
        QFETCH(bool, frees);
        QCOMPARE(libavFreesPipe(version.constData()), frees);
        QVERIFY(!libavFreesPipe(nullptr));
    }

    void streamDemuxers() {
        for (const char* n : {"avdemux_ape", "avdemux_iff", "avdemux_mpc", "avdemux_mpc8"})
            QVERIFY2(libavDemuxFailsOnStream(n), n);
        for (const char* n : {"avdemux_dsf", "avdemux_tta", "avdec_ape", "musepackdec"})
            QVERIFY2(!libavDemuxFailsOnStream(n), n);
        GstPlugin* p = gst_registry_find_plugin(gst_registry_get(), "libav");
        if (!p) QSKIP("no gst-libav installed");
        const bool frees = libavFreesPipe(gst_plugin_get_version(p));
        gst_object_unref(p);
        for (const char* n : {"avdemux_dsf", "avdemux_mpc8", "avdec_aac"}) {
            GstElementFactory* f = gst_element_factory_find(n);
            if (!f) continue;
            const bool demuxer = std::strncmp(n, "avdemux_", 8) == 0;
            QCOMPARE(meloStreamTakes(f), !demuxer || (!frees && !libavDemuxFailsOnStream(n)));
            gst_object_unref(f);
        }
        if (GstElementFactory* f = gst_element_factory_find("flacdec")) {
            QVERIFY(meloStreamTakes(f));
            gst_object_unref(f);
        }
    }

    void musepackDemuxersBelowMusepackdec() {
        if (rankOf("avdemux_mpc8") == G_MAXUINT) QSKIP("no avdemux_mpc8 installed");
        GstPluginFeature* f = gst_registry_lookup_feature(gst_registry_get(), "avdemux_mpc8");
        gst_plugin_feature_set_rank(f, GST_RANK_SECONDARY);
        QCOMPARE(rankDownLibavMusepack(gst_registry_get(), "melofake_absent_musepack"), 0);
        QCOMPARE(rankOf("avdemux_mpc8"), guint(GST_RANK_SECONDARY));
        static const Fake natives[] = {{"melofake_musepackdec", GST_RANK_MARGINAL}, {nullptr, 0}};
        QVERIFY(registerPlugin("melofakempc", natives));
        QVERIFY(rankDownLibavMusepack(gst_registry_get(), "melofake_musepackdec") >= 1);
        QCOMPARE(rankOf("avdemux_mpc8"), guint(GST_RANK_NONE));
        gst_plugin_feature_set_rank(f, GST_RANK_SECONDARY);
        gst_object_unref(f);
    }

    void realPlugin() {
        GstPlugin* p = gst_registry_find_plugin(gst_registry_get(), "libav");
        if (!p) QSKIP("no gst-libav installed");
        gst_object_unref(p);
        const guint aac = rankOf("avdec_aac");
        QVERIFY(aac > GST_RANK_NONE && aac != G_MAXUINT);
        const int down = rankDownLibav(gst_registry_get());
        QVERIFY(down > 50);
        QCOMPARE(rankOf("avdec_aac"), aac);
        GstPlugin* loaded = gst_plugin_load_by_name("libav");
        QVERIFY(loaded);
        gst_object_unref(loaded);
        GList* features = gst_registry_get_feature_list_by_plugin(gst_registry_get(), "libav");
        QStringList above;
        for (GList* l = features; l; l = l->next) {
            auto* f = GST_PLUGIN_FEATURE(l->data);
            if (gst_plugin_feature_get_rank(f) > GST_RANK_NONE)
                above << QString::fromUtf8(gst_plugin_feature_get_name(f));
        }
        const int total = int(g_list_length(features));
        gst_plugin_feature_list_free(features);
        above.sort();
        for (const QString& n : above)
            QVERIFY2(libavFeatureKept(n.toUtf8().constData()), qPrintable(n));
        QVERIFY(above.contains(QStringLiteral("avdec_aac")));
        if (rankOf("avdec_opus") != G_MAXUINT) QVERIFY(above.contains(QStringLiteral("avdec_opus")));
        GstElement* dec = gst_element_factory_make("avdec_cook", nullptr);
        if (dec) {
            QCOMPARE(rankOf("avdec_cook"), guint(GST_RANK_NONE));
            gst_object_unref(dec);
        }
        qInfo("%d of %d gst-libav features ranked down before load; above NONE after load: %s", down, total,
              qPrintable(above.join(QLatin1Char(' '))));
    }
};

QTEST_GUILESS_MAIN(TstLibavRanks)
#include "tst_libavranks.moc"
