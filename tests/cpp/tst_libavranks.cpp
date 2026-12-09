// Windows' gst-libav: only avdec_aac, avdec_alac, avdec_h264 and avdec_opus keep their rank; avdec_opus
// from a gst-libav that trims Opus ranks above opusdec.
#include "LibavRanks.h"
#include <QDir>
#include <QFile>
#include <QStringList>
#include <QTemporaryDir>
#include <QTest>
#include <gst/gst.h>

namespace {

struct Fake { const char* name; guint rank; };

// one plugin's worth of fake elements, each its own GType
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

} // namespace

class TstLibavRanks : public QObject {
    Q_OBJECT
private slots:
    void initTestCase() { gst_init(nullptr, nullptr); }

    void keepList() {
        for (const char* n : {"avdec_aac", "avdec_alac", "avdec_h264", "avdec_opus"}) QVERIFY2(libavFeatureKept(n), n);
        for (const char* n : {"avdec_aac_fixed", "avdec_aac_latm", "avdec_h265", "avdec_h266", "avdec_mace6",
                              "avdec_cfhd", "avdec_cook", "avdec_mp3", "avdemux_ape", "avdemux_mpc", "avmux_mp4",
                              "avenc_aac", "avenc_opus", "avdec_opus_fixed", "avdeinterlace", "avvideocompare", ""})
            QVERIFY2(!libavFeatureKept(n), n);
    }

    // a fake libav plugin: every feature but the kept ones goes to NONE, whatever its prefix;
    // a look-alike name in another plugin is left alone (names differ from the real gst-libav's)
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

        // a feature the plugin adds later, as a stale registry does at plugin load
        GstPlugin* plugin = gst_registry_find_plugin(gst_registry_get(), "melofakelibav");
        QVERIFY(plugin);
        static const Fake late[] = {{"avdec_fake_late", GST_RANK_PRIMARY}, {nullptr, 0}};
        gFakes = late;
        QVERIFY(registerFakes(plugin));
        gst_object_unref(plugin);
        QCOMPARE(rankOf("avdec_fake_late"), guint(GST_RANK_NONE));
    }

    // gst-libav trims Opus pre-skip and end padding from 1.22 on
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

    // a gst-libav before 1.22 keeps avdec_opus where it was, now and when a stale registry adds it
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
    }

    // a float Opus decoder ranks above opusdec, now and as a stale registry adds it at plugin load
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
    }

    // a system gst-libav: avdec_opus over opusdec, every other decoder as it was
    void systemOpusRanksAboveOpusdec() {
        GstPluginFeature* opus = gst_registry_lookup_feature(gst_registry_get(), "avdec_opus");
        if (!opus) QSKIP("no avdec_opus installed");
        const bool trims = libavOpusFeatureTrims(gst_registry_get(), opus);
        gst_object_unref(opus);
        if (!trims) QSKIP("gst-libav before 1.22");
        const guint wma = rankOf("avdec_wmav2"), opusdec = rankOf("opusdec");
        QVERIFY(rankUpLibavOpus(gst_registry_get()));
        QVERIFY(rankOf("avdec_opus") > opusdec || opusdec == G_MAXUINT);
        QCOMPARE(rankOf("avdec_opus"), guint(kLibavOpusRank));
        QCOMPARE(rankOf("avdec_wmav2"), wma);
    }
    // the host's gst-libav as Windows ranks it: after a plugin load only the kept four rank above NONE,
    // and avdec_opus stays above opusdec
    void realPlugin() {
        GstPlugin* p = gst_registry_find_plugin(gst_registry_get(), "libav");
        if (!p) QSKIP("no gst-libav installed");
        gst_object_unref(p);
        const guint aac = rankOf("avdec_aac");
        QVERIFY(aac > GST_RANK_NONE && aac != G_MAXUINT);
        const int down = rankDownLibav(gst_registry_get());
        rankUpLibavOpus(gst_registry_get());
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
        GstPluginFeature* opus = gst_registry_lookup_feature(gst_registry_get(), "avdec_opus");
        if (opus && libavOpusFeatureTrims(gst_registry_get(), opus)) {
            QVERIFY(above.contains(QStringLiteral("avdec_opus")));
            QCOMPARE(rankOf("avdec_opus"), guint(kLibavOpusRank));
            QVERIFY(rankOf("opusdec") == G_MAXUINT || rankOf("opusdec") < kLibavOpusRank);
        }
        if (opus) gst_object_unref(opus);
        GstElement* dec = gst_element_factory_make("avdec_cook", nullptr);   // made by name, never autoplugged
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
