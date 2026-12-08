// avdec_opus from a gst-libav that trims Opus ranks above opusdec.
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
};

QTEST_GUILESS_MAIN(TstLibavRanks)
#include "tst_libavranks.moc"
