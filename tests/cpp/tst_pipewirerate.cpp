#include <QtTest>
#include "PipeWireVolume.h"
#ifdef MELO_PIPEWIRE_VOLUME
#include <spa/param/audio/format-utils.h>
#include <spa/param/video/format-utils.h>
#include <spa/pod/builder.h>
#include <spa/param/props.h>
#endif

class TestPipeWireRate : public QObject {
    Q_OBJECT
private slots:
    void parsesRates() {
        QCOMPARE(parsePwRate("1/44100"), 44100);
        QCOMPARE(parsePwRate("44100"), 44100);
        QCOMPARE(parsePwRate("garbage"), 0);
        QCOMPARE(parsePwRate(nullptr), 0);
        QCOMPARE(parsePwRate("1/"), 0);
        QCOMPARE(parsePwRate("2/96000"), 0);
        QCOMPARE(parsePwRate("48000x"), 0);
        QCOMPARE(parsePwRate("-48000"), 0);
    }
    void aFormatAtTheSameRateKeepsTheGraph() {
        QCOMPARE(PipeWireVolume::graphAfterFormat(96000, 96000, 96000), 96000);
        QCOMPARE(PipeWireVolume::graphAfterFormat(96000, 96000, 48000), 0);
        QCOMPARE(PipeWireVolume::graphAfterFormat(48000, 0, 48000), 0);
        QCOMPARE(PipeWireVolume::graphAfterFormat(0, 48000, 48000), 0);
    }
#ifdef MELO_PIPEWIRE_VOLUME
    void readsAFormatsRate() {
        uint8_t buf[1024];
        spa_pod_builder b = SPA_POD_BUILDER_INIT(buf, sizeof buf);
        spa_audio_info_raw raw{};
        raw.format = SPA_AUDIO_FORMAT_S32_LE;
        raw.rate = 44100;
        raw.channels = 2;
        const spa_pod* audio = spa_format_audio_raw_build(&b, SPA_PARAM_Format, &raw);
        QCOMPARE(PipeWireVolume::formatRate(audio), 44100);
        uint8_t vbuf[1024];
        spa_pod_builder vb = SPA_POD_BUILDER_INIT(vbuf, sizeof vbuf);
        spa_video_info_raw video{};
        video.format = SPA_VIDEO_FORMAT_RGBA;
        video.size = SPA_RECTANGLE(64, 64);
        const spa_pod* picture = spa_format_video_raw_build(&vb, SPA_PARAM_Format, &video);
        QCOMPARE(PipeWireVolume::formatRate(picture), 0);
        QCOMPARE(PipeWireVolume::formatRate(nullptr), 0);
    }

    static const spa_pod* props(spa_pod_builder& b, float volume, float channel, float soft, bool mute, bool softMute) {
        spa_pod_frame f;
        spa_pod_builder_push_object(&b, &f, SPA_TYPE_OBJECT_Props, SPA_PARAM_Props);
        const float ch[2] = {channel, channel}, sv[2] = {soft, soft};
        spa_pod_builder_add(&b, SPA_PROP_volume, SPA_POD_Float(volume), SPA_PROP_mute, SPA_POD_Bool(mute),
                            SPA_PROP_softMute, SPA_POD_Bool(softMute), 0);
        spa_pod_builder_prop(&b, SPA_PROP_channelVolumes, 0);
        spa_pod_builder_array(&b, sizeof(float), SPA_TYPE_Float, 2, ch);
        spa_pod_builder_prop(&b, SPA_PROP_softVolumes, 0);
        spa_pod_builder_array(&b, sizeof(float), SPA_TYPE_Float, 2, sv);
        return static_cast<const spa_pod*>(spa_pod_builder_pop(&b, &f));
    }
    void aHardwareMixerLeavesTheSamplesAlone() {
        uint8_t buf[1024];
        spa_pod_builder b = SPA_POD_BUILDER_INIT(buf, sizeof buf);
        PipeWireVolume::DeviceGain g;
        PipeWireVolume::readDeviceProps(props(b, 1.0f, 0.33f, 1.0f, true, false), g);
        QCOMPARE(g.applied(), 1.0);
        QVERIFY(!g.muted);
        uint8_t buf2[1024];
        spa_pod_builder b2 = SPA_POD_BUILDER_INIT(buf2, sizeof buf2);
        PipeWireVolume::readDeviceProps(props(b2, 1.0f, 0.5f, 0.5f, false, true), g);
        QCOMPARE(g.applied(), 0.5);
        QVERIFY(g.muted);
        uint8_t buf3[1024];
        spa_pod_builder b3 = SPA_POD_BUILDER_INIT(buf3, sizeof buf3);
        PipeWireVolume::readDeviceProps(props(b3, 0.8f, 1.0f, 1.0f, false, false), g);
        QCOMPARE(float(g.applied()), 0.8f);
    }
#endif
};
QTEST_APPLESS_MAIN(TestPipeWireRate)
#include "tst_pipewirerate.moc"
