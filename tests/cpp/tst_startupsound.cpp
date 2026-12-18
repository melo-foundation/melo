#include <QElapsedTimer>
#include <QFile>
#include <QJsonDocument>
#include <QJsonObject>
#include <QLockFile>
#include <QProcess>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QtTest>
#include <gst/gst.h>
#include <gst/audio/audio.h>
#include <atomic>
#include <thread>
#include <memory>
#include <mutex>
#include "AudioDevices.h"
#include "AudioEngine.h"
#include "LibavRanks.h"
#include "PcmQueue.h"
#include "SettingsStore.h"
#include "SidecarService.h"
#include "StartupSound.h"
#include "melotestbin.h"

class FakeSource : public DeviceSource {
public:
    QList<OutputDevice> list;
    bool ready() const override { return true; }
    QList<OutputDevice> devices() const override { return list; }
    GstElement* createSink(const QString& id) const override {
        for (const OutputDevice& d : list)
            if (d.id == id) {
                GstElement* e = gst_element_factory_make("fakesink", id.toUtf8().constData());
                g_object_set(e, "sync", TRUE, nullptr);
                return e;
            }
        return nullptr;
    }
    QString api() const override { return QStringLiteral("fake"); }
};

static QByteArray startupMp3() {
    QFile f(QStringLiteral(":/melo/sounds/startup.mp3"));
    return f.open(QIODevice::ReadOnly) ? f.readAll() : QByteArray();
}

static GstElement* fake(const char* name = nullptr) {
    GstElement* e = gst_element_factory_make("fakesink", name);
    g_object_set(e, "sync", FALSE, nullptr);
    return e;
}

class TstStartupSound : public QObject {
    Q_OBJECT
private slots:
    void initTestCase() {
        gst_init(nullptr, nullptr);
        QVERIFY(qEnvironmentVariableIsSet("MELO_FAKE_SINK"));
        qputenv("MELO_STARTUP_SOUND", "1");
        QVERIFY(!startupMp3().isEmpty());
        applyLibavRanks(gst_registry_get(), QString());
    }

    void playsTheResourceToTheEnd() {
        StartupSound s;
        GstElement* sink = fake();
        std::atomic<int> buffers{0};
        GstPad* pad = gst_element_get_static_pad(sink, "sink");
        gst_pad_add_probe(pad, GST_PAD_PROBE_TYPE_BUFFER, [](GstPad*, GstPadProbeInfo*, gpointer n) {
            static_cast<std::atomic<int>*>(n)->fetch_add(1);
            return GST_PAD_PROBE_OK;
        }, &buffers, nullptr);
        gst_object_unref(pad);
        QSignalSpy done(&s, &StartupSound::finished);
        QVERIFY(s.play(startupMp3(), sink, 0.5));
        QVERIFY(s.active());
        QCOMPARE(s.sink(), sink);
        QVERIFY(done.wait(10000));
        QVERIFY(!s.active());
        QVERIFY(buffers.load() > 0);
    }

    void theSettingTurnsItOff() {
        QVERIFY(StartupSound::wanted(QVariant()));
        QVERIFY(StartupSound::wanted(true));
        QVERIFY(!StartupSound::wanted(false));

        QTemporaryDir dir;
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        {
            QFile f(dir.path() + "/settings.v2.json");
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write(QJsonDocument(QJsonObject{{"version", 2},
                {"ui", QJsonObject{{StartupSound::kSettingKey, false}}}}).toJson());
        }
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        QVERIFY(settings.loadLocal());
        const QString key = QString::fromLatin1(StartupSound::kSettingKey);
        QCOMPARE(settings.uiGet(key), QVariant(false));

        StartupSound s;
        QVERIFY(!s.start(settings.uiGet(key), startupMp3(), fake(), 1.0));
        QVERIFY(!s.active());
        QCOMPARE(s.appliedGain(), -1.0);
        settings.uiSet(key, true);
        QVERIFY(s.start(settings.uiGet(key), startupMp3(), fake(), 1.0));
        QVERIFY(s.active());
    }

    void playsTheThemesFile() {
        QByteArray pcm;
        for (int i = 0; i < 8820; ++i) {
            const qint16 v = qint16(8000 * ((i / 50) % 2 ? 1 : -1));
            pcm.append(char(v & 0xff)).append(char((v >> 8) & 0xff));
        }
        const auto le32 = [](quint32 v) { QByteArray b(4, 0); for (int i = 0; i < 4; ++i) b[i] = char(v >> (8 * i)); return b; };
        const auto le16 = [](quint16 v) { QByteArray b(2, 0); b[0] = char(v & 0xff); b[1] = char(v >> 8); return b; };
        const QByteArray wav = "RIFF" + le32(36 + pcm.size()) + "WAVEfmt " + le32(16) + le16(1) + le16(1)
                               + le32(44100) + le32(88200) + le16(2) + le16(16) + "data" + le32(pcm.size()) + pcm;
        QTemporaryDir dir;
        const QString path = dir.path() + "/chime.wav";
        {
            QFile f(path);
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write(wav);
        }
        QCOMPARE(StartupSound::themeSound(QVariantMap{{"src", QUrl::fromLocalFile(path).toString()}}), wav);
        QVERIFY(StartupSound::themeSound(QVariantMap{}).isEmpty());
        QCOMPARE(StartupSound::themeSound(QVariantMap{{"src", path}}), wav);
        QVERIFY(StartupSound::themeSound(QVariantMap{{"src", "chime.wav"}}).isEmpty());
        QVERIFY(StartupSound::themeSound(QVariantMap{{"src", QUrl::fromLocalFile(dir.path() + "/gone.wav").toString()}}).isEmpty());

        PcmQueue q;
        AudioEngine engine(q);
        StartupSound s;
        GstElement* sink = engine.makeOutputSink(nullptr);
        QCOMPARE(QByteArray(gst_plugin_feature_get_name(GST_PLUGIN_FEATURE(gst_element_get_factory(sink)))),
                 QByteArray("fakesink"));
        std::atomic<int> buffers{0};
        GstPad* pad = gst_element_get_static_pad(sink, "sink");
        gst_pad_add_probe(pad, GST_PAD_PROBE_TYPE_BUFFER, [](GstPad*, GstPadProbeInfo*, gpointer n) {
            static_cast<std::atomic<int>*>(n)->fetch_add(1);
            return GST_PAD_PROBE_OK;
        }, &buffers, nullptr);
        gst_object_unref(pad);
        QSignalSpy done(&s, &StartupSound::finished);
        QVERIFY(s.play(StartupSound::themeSound(QVariantMap{{"src", QUrl::fromLocalFile(path).toString()}}), sink, 0.5, QStringLiteral("chime.wav")));
        QVERIFY(done.wait(10000));
        QVERIFY(buffers.load() > 0);
    }

    static QByteArray wavOf(int seconds) {
        const QByteArray pcm(8000 * 2 * seconds, '\0');
        const auto le32 = [](quint32 v) { QByteArray b(4, 0); for (int i = 0; i < 4; ++i) b[i] = char(v >> (8 * i)); return b; };
        const auto le16 = [](quint16 v) { QByteArray b(2, 0); b[0] = char(v & 0xff); b[1] = char(v >> 8); return b; };
        return "RIFF" + le32(36 + pcm.size()) + "WAVEfmt " + le32(16) + le16(1) + le16(1)
               + le32(8000) + le32(16000) + le16(2) + le16(16) + "data" + le32(pcm.size()) + pcm;
    }
    static QByteArray silentWav(int ms) {
        const QByteArray pcm(16 * ms, '\0');
        const auto le32 = [](quint32 v) { QByteArray b(4, 0); for (int i = 0; i < 4; ++i) b[i] = char(v >> (8 * i)); return b; };
        const auto le16 = [](quint16 v) { QByteArray b(2, 0); b[0] = char(v & 0xff); b[1] = char(v >> 8); return b; };
        return "RIFF" + le32(36 + pcm.size()) + "WAVEfmt " + le32(16) + le16(1) + le16(1)
               + le32(8000) + le32(16000) + le16(2) + le16(16) + "data" + le32(pcm.size()) + pcm;
    }
    static GstElement* syncedFake() {
        GstElement* e = gst_element_factory_make("fakesink", nullptr);
        g_object_set(e, "sync", TRUE, nullptr);
        return e;
    }

    void aFixedChainPerSuffix() {
        StartupSound s;
        QVERIFY(s.play(wavOf(1), fake(), 0.5, QStringLiteral("chime.wav")));
        QVERIFY(s.active());
        GstElement* pipe = GST_ELEMENT(gst_object_get_parent(GST_OBJECT(s.sink())));
        QVERIFY(pipe);
        GstIterator* it = gst_bin_iterate_elements(GST_BIN(pipe));
        QStringList names;
        GValue v = G_VALUE_INIT;
        while (gst_iterator_next(it, &v) == GST_ITERATOR_OK) {
            names << QString::fromUtf8(gst_plugin_feature_get_name(GST_PLUGIN_FEATURE(
                gst_element_get_factory(GST_ELEMENT(g_value_get_object(&v))))));
            g_value_reset(&v);
        }
        g_value_unset(&v);
        gst_iterator_free(it);
        gst_object_unref(pipe);
        QVERIFY2(names.contains("wavparse") && !names.contains("decodebin"), qPrintable(names.join(",")));
        QSignalSpy done(&s, &StartupSound::finished);
        QVERIFY(done.wait(10000));
        StartupSound t;
        QSignalSpy failed(&t, &StartupSound::finished);
        QVERIFY(t.play(wavOf(1), fake(), 0.5, QStringLiteral("chime.mp3")));
        QVERIFY(failed.wait(10000));
        QVERIFY(!t.play(wavOf(1), fake(), 0.5, QStringLiteral("chime.mkv")));
    }

    void anOpusSoundDecodesLikeMusic_data() {
        QTest::addColumn<bool>("bundled");
        QTest::newRow("melo's gst-libav") << true;
        QTest::newRow("a system gst-libav") << false;
    }
    void anOpusSoundDecodesLikeMusic() {
        QTemporaryDir dir;
        const QString path = dir.filePath(QStringLiteral("hot.opus"));
        GError* err = nullptr;
        GstElement* w = gst_parse_launch(QStringLiteral(
            "audiotestsrc num-buffers=25 wave=square volume=1.0 ! audio/x-raw,rate=48000,channels=2 ! audioconvert "
            "! opusenc ! oggmux ! filesink location=\"%1\"").arg(path).toUtf8().constData(), &err);
        if (!w || err) { if (err) g_error_free(err); QSKIP("no opusenc to make the fixture"); }
        gst_element_set_state(w, GST_STATE_PLAYING);
        GstBus* wb = gst_element_get_bus(w);
        if (GstMessage* m = gst_bus_timed_pop_filtered(wb, 10 * GST_SECOND, GstMessageType(GST_MESSAGE_EOS | GST_MESSAGE_ERROR)))
            gst_message_unref(m);
        gst_object_unref(wb);
        gst_element_set_state(w, GST_STATE_NULL);
        gst_object_unref(w);
        QFile f(path);
        QVERIFY(f.open(QIODevice::ReadOnly));
        const QByteArray opus = f.readAll();
        QVERIFY(!opus.isEmpty());

        QFETCH(bool, bundled);
        StartupSound::setFloatOpus(bundled);
        const QByteArray want(bundled ? meloOpusDecoderName(gst_registry_get()) : "opusdec");
        StartupSound s;
        GstElement* sink = fake();
        std::atomic<float> peak{0};
        GstPad* pad = gst_element_get_static_pad(sink, "sink");
        gst_pad_add_probe(pad, GST_PAD_PROBE_TYPE_BUFFER, [](GstPad* p, GstPadProbeInfo* info, gpointer u) {
            GstCaps* caps = gst_pad_get_current_caps(p);
            GstAudioInfo ai;
            const bool f32 = caps && gst_audio_info_from_caps(&ai, caps) && GST_AUDIO_INFO_FORMAT(&ai) == GST_AUDIO_FORMAT_F32LE;
            if (caps) gst_caps_unref(caps);
            GstMapInfo map;
            if (!f32 || !gst_buffer_map(GST_PAD_PROBE_INFO_BUFFER(info), &map, GST_MAP_READ)) return GST_PAD_PROBE_OK;
            auto* top = static_cast<std::atomic<float>*>(u);
            for (gsize i = 0; i < map.size / 4; ++i)
                top->store(std::max(top->load(), std::abs(reinterpret_cast<const float*>(map.data)[i])));
            gst_buffer_unmap(GST_PAD_PROBE_INFO_BUFFER(info), &map);
            return GST_PAD_PROBE_OK;
        }, &peak, nullptr);
        gst_object_unref(pad);
        QSignalSpy done(&s, &StartupSound::finished);
        struct Names { std::mutex m; QStringList list; } names;
        const auto nameOf = [](GstElement* e) {
            return QString::fromUtf8(gst_plugin_feature_get_name(GST_PLUGIN_FEATURE(gst_element_get_factory(e))));
        };
        QVERIFY(s.prepare(opus, sink, 1.0, QStringLiteral("hot.opus")));
        GstElement* pipe = GST_ELEMENT(gst_object_get_parent(GST_OBJECT(s.sink())));
        QVERIFY(pipe);
        g_signal_connect(pipe, "element-added", G_CALLBACK(+[](GstBin*, GstElement* e, gpointer u) {
            auto* n = static_cast<Names*>(u);
            std::lock_guard<std::mutex> l(n->m);
            n->list << QString::fromUtf8(gst_plugin_feature_get_name(GST_PLUGIN_FEATURE(gst_element_get_factory(e))));
        }), &names);
        GstIterator* it = gst_bin_iterate_elements(GST_BIN(pipe));
        GValue v = G_VALUE_INIT;
        while (gst_iterator_next(it, &v) == GST_ITERATOR_OK) {
            std::lock_guard<std::mutex> l(names.m);
            names.list << nameOf(GST_ELEMENT(g_value_get_object(&v)));
            g_value_reset(&v);
        }
        g_value_unset(&v);
        gst_iterator_free(it);
        s.go();
        QVERIFY(done.wait(10000));
        g_signal_handlers_disconnect_by_data(pipe, &names);
        gst_object_unref(pipe);
        std::lock_guard<std::mutex> l(names.m);
        QVERIFY2(names.list.contains(QString::fromUtf8(want)), qPrintable(names.list.join(",")));
        GstPluginFeature* avdec = gst_registry_lookup_feature(gst_registry_get(), "avdec_opus");
        const bool raised = avdec && gst_plugin_feature_get_rank(avdec) >= kLibavOpusRank;
        if (avdec) gst_object_unref(avdec);
        qInfo("startup sound decoder %s, peak %.4f", want.constData(), double(peak.load()));
        StartupSound::setFloatOpus(false);
        if (!bundled) return;
        if (!raised) QSKIP("no gst-libav 1.22 or later: opusdec plays it");
        QCOMPARE(want, QByteArray("avdec_opus"));
        QVERIFY2(peak.load() > 1.05f, qPrintable(QString::number(double(peak.load()))));
    }

    void aLongSoundStopsAtTheCap() {
        QCOMPARE(StartupSound::kMaxMs, 10000);
        StartupSound s;
        s.setMaxMs(300);
        QSignalSpy done(&s, &StartupSound::finished);
        QElapsedTimer t;
        t.start();
        QVERIFY(s.play(wavOf(20), syncedFake(), 0.5, QStringLiteral("long.wav")));
        QVERIFY(done.wait(5000));
        QVERIFY2(t.elapsed() < 3000, qPrintable(QString::number(t.elapsed())));
        QVERIFY(!s.active());
    }

    void preparedWaitsForGo() {
        StartupSound s;
        GstElement* sink = gst_element_factory_make("fakesink", nullptr);
        g_object_set(sink, "sync", TRUE, nullptr);
        std::atomic<int> played{0};
        g_object_set(sink, "signal-handoffs", TRUE, nullptr);
        g_signal_connect(sink, "handoff", G_CALLBACK(+[](GstElement*, GstBuffer*, GstPad*, gpointer n) {
            static_cast<std::atomic<int>*>(n)->fetch_add(1);
        }), &played);
        QSignalSpy done(&s, &StartupSound::finished);
        QVERIFY(s.prepare(silentWav(300), sink, 0.5, QStringLiteral("x.wav")));
        GstState st = GST_STATE_VOID_PENDING;
        QCOMPARE(gst_element_get_state(sink, &st, nullptr, 5 * GST_SECOND), GST_STATE_CHANGE_SUCCESS);
        QCOMPARE(st, GST_STATE_PAUSED);
        QTest::qWait(400);
        QCOMPARE(played.load(), 0);
        QVERIFY(!done.count());
        std::thread([&s] { s.go(); }).join();
        QVERIFY(done.wait(5000));
        QVERIFY(played.load() > 0);
        StartupSound t;
        QSignalSpy tDone(&t, &StartupSound::finished);
        t.go();
        QVERIFY(t.prepare(silentWav(100), fake(), 0.5, QStringLiteral("x.wav")));
        QVERIFY(tDone.wait(5000));
    }

    void theEarlyChoiceReadsTheConfig() {
        QTemporaryDir dir;
        const auto write = [&dir](const QString& name, const QJsonObject& o) {
            QFile f(dir.path() + "/" + name);
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write(QJsonDocument(o).toJson());
        };
        write("settings.v2.json", QJsonObject{{"version", 2}, {"ui", QJsonObject{{"volumeUi", 0.5}}}});
        write("splash.json", QJsonObject{{"show", "melo"}});
        QVERIFY(!StartupSound::early(dir.path()).known);
        write("splash.json", QJsonObject{{"show", "melo"}, {"sound", "/x/chime.ogg"}});
        StartupSound::Early e = StartupSound::early(dir.path());
        QVERIFY(e.known && e.wanted);
        QCOMPARE(e.sound, QString("/x/chime.ogg"));
        QCOMPARE(e.gain, 0.125);
        write("settings.v2.json", QJsonObject{{"version", 2}, {"ui", QJsonObject{{"startupSoundSource", "melo"},
                                                                                 {StartupSound::kSettingKey, false}}}});
        e = StartupSound::early(dir.path());
        QVERIFY(e.known && !e.wanted && e.sound.isEmpty());
        QCOMPARE(e.gain, 1.0);
        write("settings.v2.json", QJsonObject{{"version", 2}, {"ui", QJsonObject{{"audioDevice", "usb"}}}});
        QVERIFY(StartupSound::early(dir.path()).known);
        qunsetenv("MELO_FAKE_SINK");
        QVERIFY(!StartupSound::early(dir.path()).known);
        qputenv("MELO_FAKE_SINK", "1");
    }

    void mutedBuildsNothing() {
        StartupSound s;
        QVERIFY(!s.play(startupMp3(), fake(), 0.0));
        QVERIFY(!s.active());
    }

    void theEnvSwitchTurnsItOff() {
        qputenv("MELO_STARTUP_SOUND", "0");
        QVERIFY(!StartupSound::wanted(QVariant()));
        QVERIFY(!StartupSound::wanted(true));
        StartupSound s;
        QVERIFY(!s.start(true, startupMp3(), fake(), 1.0));
        QVERIFY(!s.active());
        qputenv("MELO_STARTUP_SOUND", "1");
        QVERIFY(StartupSound::wanted(true));
        qunsetenv("MELO_STARTUP_SOUND");
        QVERIFY(!StartupSound::wanted(true));
        qputenv("MELO_STARTUP_SOUND", "1");
    }

    void testConfigKeepsTheSetting() {
#ifndef MELO_TEST_CONFIG_SH
        QSKIP("no test-config script in this tree");
#else
#ifdef Q_OS_WIN
        QSKIP("test-config.sh is a bash script");
#endif
        if (!QFile::exists(QStringLiteral(MELO_TEST_CONFIG_SH))) QSKIP("no scripts/test-config.sh");
        QTemporaryDir src, dest;
        {
            QFile f(src.path() + "/settings.v2.json");
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write(QJsonDocument(QJsonObject{{"version", 2}, {"downloadPath", src.path() + "/dl"},
                {"ui", QJsonObject{{StartupSound::kSettingKey, true}}}}).toJson());
        }
        QProcess p;
        QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
        env.insert(QStringLiteral("MELO_SOURCE_CONFIG"), src.path());
        p.setProcessEnvironment(env);
        p.start(QStringLiteral("bash"), {QStringLiteral(MELO_TEST_CONFIG_SH), dest.path() + "/cfg"});
        QVERIFY(p.waitForFinished(30000));
        QVERIFY2(p.exitCode() == 0, p.readAllStandardError().constData());
        QFile f(dest.path() + "/cfg/settings.v2.json");
        QVERIFY(f.open(QIODevice::ReadOnly));
        const QJsonValue v = QJsonDocument::fromJson(f.readAll()).object()
                                 .value("ui").toObject().value(StartupSound::kSettingKey);
        QVERIFY(v.isBool());
        QCOMPARE(v.toBool(), true);
#endif
    }

    void followsMelosVolumeAndOutput() {
        PcmQueue q;
        AudioEngine engine(q);
        engine.setMasterVolume(0.5);
        StartupSound s;
        QVERIFY(s.play(startupMp3(), engine.makeOutputSink(nullptr), engine.masterGain()));
        QCOMPARE(s.appliedGain(), 0.125);
        GstElementFactory* f = gst_element_get_factory(s.sink());
        QCOMPARE(QByteArray(gst_plugin_feature_get_name(GST_PLUGIN_FEATURE(f))), QByteArray("fakesink"));

        FakeSource src;
        src.list = {{QStringLiteral("fake:usb-dac"), QStringLiteral("USB DAC")}};
        AudioDevices devices(&src, [](GstElement* sink) {
            gst_object_unref(gst_object_ref_sink(sink ? sink : fake()));
            return true;
        });
        QVERIFY(!devices.createPlayingSink());
        devices.choose(QStringLiteral("fake:usb-dac"));
        GstElement* dev = devices.createPlayingSink();
        QVERIFY(dev);
        QCOMPARE(QByteArray(GST_OBJECT_NAME(dev)), QByteArray("fake:usb-dac"));
        GstElement* out = engine.makeOutputSink(dev);
        QVERIFY(out);
        QVERIFY(QByteArray(GST_OBJECT_NAME(out)) != QByteArray("fake:usb-dac"));
        QCOMPARE(QByteArray(gst_plugin_feature_get_name(GST_PLUGIN_FEATURE(gst_element_get_factory(out)))),
                 QByteArray("fakesink"));
        gst_object_unref(gst_object_ref_sink(out));
    }

    void aSecondLaunchDoesNotPlay() {
#ifdef Q_OS_WIN
        QSKIP("a second launch shows a message box on Windows");
#endif
        QTemporaryDir dir;
        QLockFile lock(dir.path() + QStringLiteral("/melo.lock"));
        QVERIFY(lock.tryLock(0));
        QProcess p;
        QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
        env.insert(QStringLiteral("MELO_CONFIG_DIR"), dir.path());
        env.insert(QStringLiteral("QT_QPA_PLATFORM"), QStringLiteral("offscreen"));
        env.insert(QStringLiteral("MELO_FAKE_SINK"), QStringLiteral("1"));
        env.insert(QStringLiteral("MELO_NO_SPLASH"), QStringLiteral("1"));
        env.insert(QStringLiteral("DBUS_SESSION_BUS_ADDRESS"), QStringLiteral("unix:path=") + dir.path() + "/nobus");
        p.setProcessEnvironment(env);
        p.setProcessChannelMode(QProcess::MergedChannels);
        p.start(meloTestBin(QStringLiteral(MELO_BIN)), {});
        QVERIFY(p.waitForStarted(5000));
        const bool exited = p.waitForFinished(15000);
        if (!exited) { p.kill(); p.waitForFinished(); }
        const QByteArray out = p.readAll();
        QVERIFY2(exited, out.constData());
        QVERIFY2(out.contains("already running"), out.constData());
        QVERIFY2(!out.contains("startup sound"), out.constData());
    }
};

QTEST_GUILESS_MAIN(TstStartupSound)
#include "tst_startupsound.moc"
