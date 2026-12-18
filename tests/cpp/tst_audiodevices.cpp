#include <QFile>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QtTest>
#include <gst/gst.h>
#include "AudioDeviceSetting.h"
#include "AudioDevices.h"
#include "SettingsStore.h"
#include "SidecarService.h"

class FakeSource : public DeviceSource {
public:
    bool isReady = true;
    QList<OutputDevice> list;
    bool ready() const override { return isReady; }
    QList<OutputDevice> devices() const override { return list; }
    GstElement* createSink(const QString& id) const override {
        for (const OutputDevice& d : list)
            if (d.id == id) return gst_element_factory_make("fakesink", nullptr);
        return nullptr;
    }
    QString api() const override { return QStringLiteral("fake"); }
    void set(QList<OutputDevice> l) { list = std::move(l); emit devicesChanged(); }
    void becomeReady() { isReady = true; emit devicesChanged(); }
};

class TstAudioDevices : public QObject {
    Q_OBJECT

    static const inline OutputDevice speakers{QStringLiteral("fake:speakers"), QStringLiteral("Speakers")};
    static const inline OutputDevice dac{QStringLiteral("fake:usb-dac"), QStringLiteral("USB DAC")};

    struct Calls {
        QStringList asked;
        bool refuse = false;
        AudioDevices::Apply apply() {
            return [this](GstElement* sink) {
                asked << (sink ? QStringLiteral("device") : QString());
                if (sink) gst_object_unref(gst_object_ref_sink(sink));
                return !refuse;
            };
        }
    };

private slots:
    void initTestCase() { gst_init(nullptr, nullptr); }

    void theListStartsWithTheSystemDefault() {
        FakeSource src;
        src.list = {speakers, dac};
        Calls calls;
        AudioDevices devices(&src, calls.apply());
        const QVariantList opts = devices.options();
        QCOMPARE(opts.size(), 3);
        QCOMPARE(opts[0].toMap()["value"].toString(), QString());
        QCOMPARE(opts[0].toMap()["label"].toString(), QString("System default"));
        QCOMPARE(opts[1].toMap()["value"].toString(), speakers.id);
        QCOMPARE(opts[2].toMap()["label"].toString(), dac.name);
        QSignalSpy changed(&devices, &AudioDevices::optionsChanged);
        src.set({speakers});
        QCOMPARE(changed.size(), 1);
        QCOMPARE(devices.options().size(), 2);
        QVERIFY(calls.asked.isEmpty());
    }

    void aChosenDevicePlaysAndIsSaved() {
        FakeSource src;
        src.list = {speakers, dac};
        Calls calls;
        AudioDevices devices(&src, calls.apply());
        QSignalSpy picked(&devices, &AudioDevices::picked);
        devices.choose(dac.id);
        QCOMPARE(calls.asked, QStringList{"device"});
        QCOMPARE(devices.playing(), dac.id);
        QCOMPARE(devices.missing(), QString());
        QCOMPARE(picked.size(), 1);
        QCOMPARE(devices.setting().toMap()["id"].toString(), dac.id);
        QCOMPARE(devices.setting().toMap()["name"].toString(), dac.name);
        devices.choose(QString());
        QCOMPARE(calls.asked, (QStringList{"device", QString()}));
        QCOMPARE(devices.playing(), QString());
        QVERIFY(devices.setting().toMap().isEmpty());
    }

    void aDeviceThatGoesAwayFallsBackAndComesBack() {
        FakeSource src;
        src.list = {speakers, dac};
        Calls calls;
        AudioDevices devices(&src, calls.apply());
        devices.choose(dac.id);
        QSignalSpy missing(&devices, &AudioDevices::missingChanged);
        src.set({speakers});
        QCOMPARE(calls.asked, (QStringList{"device", QString()}));
        QCOMPARE(devices.playing(), QString());
        QCOMPARE(devices.missing(), dac.name);
        QCOMPARE(devices.chosen(), dac.id);
        QCOMPARE(missing.size(), 1);
        src.set({speakers, dac});
        QCOMPARE(calls.asked, (QStringList{"device", QString(), "device"}));
        QCOMPARE(devices.playing(), dac.id);
        QCOMPARE(devices.missing(), QString());
    }

    void thePlayingDeviceIsNamed() {
        FakeSource src;
        src.list = {speakers, dac};
        Calls calls;
        AudioDevices devices(&src, calls.apply());
        QCOMPARE(devices.playingName(), QString("System default"));
        QSignalSpy changed(&devices, &AudioDevices::playingChanged);
        devices.choose(dac.id);
        QCOMPARE(devices.playingName(), dac.name);
        QCOMPARE(changed.size(), 1);
        src.set({speakers});
        QCOMPARE(devices.playingName(), QString("System default"));
        QCOMPARE(changed.size(), 2);
        src.set({speakers, OutputDevice{dac.id, QStringLiteral("USB DAC 2")}});
        QCOMPARE(devices.playingName(), QString("USB DAC 2"));
        QCOMPARE(changed.size(), 3);
        src.set({speakers, OutputDevice{dac.id, QStringLiteral("USB DAC 2")}});
        QCOMPARE(changed.size(), 3);
    }

    void theDefaultDeviceIsNamed() {
        FakeSource src;
        src.list = {OutputDevice{speakers.id, speakers.name, true}, dac};
        Calls calls;
        AudioDevices devices(&src, calls.apply());
        src.set(src.list);
        QCOMPARE(devices.playingName(), speakers.name);
        QSignalSpy changed(&devices, &AudioDevices::playingChanged);
        src.set({speakers, OutputDevice{dac.id, dac.name, true}});
        QCOMPARE(devices.playingName(), dac.name);
        QCOMPARE(changed.size(), 1);
        src.set({speakers, dac});
        QCOMPARE(devices.playingName(), QString("System default"));
        QCOMPARE(changed.size(), 2);
        QVERIFY(calls.asked.isEmpty());
    }

    void theStreamsDeviceIsNamed() {
        FakeSource src;
        src.list = {OutputDevice{speakers.id, speakers.name, true}, dac};
        Calls calls;
        AudioDevices devices(&src, calls.apply());
        src.set(src.list);
        QCOMPARE(devices.playingName(), speakers.name);
        QSignalSpy changed(&devices, &AudioDevices::playingChanged);
        devices.setStreamDevice(QStringLiteral("usb-dac"));
        QCOMPARE(devices.playingName(), dac.name);
        QCOMPARE(changed.size(), 1);
        devices.setStreamDevice(QStringLiteral("usb-dac"));
        QCOMPARE(changed.size(), 1);
        devices.setStreamDevice(QStringLiteral("elsewhere"));
        QCOMPARE(devices.playingName(), speakers.name);
        devices.setStreamDevice(QStringLiteral("usb-dac"));
        devices.setStreamDevice({});
        QCOMPARE(devices.playingName(), speakers.name);
        devices.choose(dac.id);
        QCOMPARE(devices.playingName(), dac.name);
        devices.setStreamDevice(QStringLiteral("speakers"));
        QCOMPARE(devices.playingName(), speakers.name);
        QVERIFY(calls.asked.size() == 1);
    }

    void aDefaultSwitchIsSaid() {
        FakeSource src;
        OutputDevice a = speakers, b = dac;
        a.isDefault = true;
        src.list = {a, b};
        Calls calls;
        AudioDevices devices(&src, calls.apply());
        QSignalSpy moved(&devices, &AudioDevices::defaultChanged);
        src.set({a, b});
        QCOMPARE(moved.size(), 0);
        a.isDefault = false;
        b.isDefault = true;
        src.set({a, b});
        QCOMPARE(moved.size(), 1);
        src.set({a, b, OutputDevice{QStringLiteral("fake:hdmi"), QStringLiteral("HDMI")}});
        QCOMPARE(moved.size(), 1);
    }

    void aGoneDeviceIsNotNamed() {
        FakeSource src;
        src.list = {OutputDevice{speakers.id, speakers.name, true}, dac};
        Calls calls;
        AudioDevices devices(&src, calls.apply());
        devices.choose(dac.id);
        QCOMPARE(devices.playingName(), dac.name);
        calls.refuse = true;
        src.set({OutputDevice{speakers.id, speakers.name, true}});
        QCOMPARE(devices.playing(), dac.id);
        QCOMPARE(devices.playingName(), QString());
    }

    void theProvidersMarkIsRead() {
        GstStructure* pulse = gst_structure_new("pulse-proplist", "is-default", G_TYPE_BOOLEAN, TRUE, nullptr);
        GstStructure* wasapi = gst_structure_new("wasapi2-proplist", "device.default", G_TYPE_BOOLEAN, TRUE, nullptr);
        GstStructure* other = gst_structure_new("pulse-proplist", "is-default", G_TYPE_BOOLEAN, FALSE, nullptr);
        GstStructure* none = gst_structure_new_empty("alsa-proplist");
        QVERIFY(deviceIsDefault(pulse));
        QVERIFY(deviceIsDefault(wasapi));
        QVERIFY(!deviceIsDefault(other));
        QVERIFY(!deviceIsDefault(none));
        QVERIFY(!deviceIsDefault(nullptr));
        for (GstStructure* s : {pulse, wasapi, other, none}) gst_structure_free(s);
    }

    void aSavedDeviceMissingAtStartIsNamed() {
        FakeSource src;
        src.isReady = false;
        src.list = {speakers};
        Calls calls;
        AudioDevices devices(&src, calls.apply());
        QSignalSpy picked(&devices, &AudioDevices::picked);
        devices.restore(QVariantMap{{"id", dac.id}, {"name", dac.name}});
        QCOMPARE(devices.missing(), QString());
        src.becomeReady();
        QVERIFY(calls.asked.isEmpty());
        QCOMPARE(devices.missing(), dac.name);
        QCOMPARE(picked.size(), 0);
        src.set({speakers, dac});
        QCOMPARE(calls.asked, QStringList{"device"});
        QCOMPARE(devices.missing(), QString());
    }

    void aDeviceThatWillNotOpenIsNamed() {
        FakeSource src;
        src.list = {speakers, dac};
        Calls calls;
        calls.refuse = true;
        AudioDevices devices(&src, calls.apply());
        devices.choose(dac.id);
        QCOMPARE(devices.playing(), QString());
        QCOMPARE(devices.missing(), dac.name);
        calls.refuse = false;
        src.set({speakers, dac, {QStringLiteral("fake:hdmi"), QStringLiteral("HDMI")}});
        QCOMPARE(devices.playing(), dac.id);
        QCOMPARE(devices.missing(), QString());
    }

    void theSettingRoundTrips() {
        QTemporaryDir dir;
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        {
            QFile f(dir.path() + "/settings.v2.json");
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write(QJsonDocument(QJsonObject{{"version", 2},
                {"ui", QJsonObject{{"audioDevice", QJsonObject{{"id", dac.id}, {"name", dac.name}}}}}}).toJson());
        }
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        FakeSource src;
        src.list = {speakers, dac};
        Calls calls;
        AudioDevices devices(&src, calls.apply());
        bindAudioDeviceSetting(settings, devices);
        QCOMPARE(devices.chosen(), QString());
        QVERIFY(settings.loadLocal());
        QCOMPARE(devices.chosen(), dac.id);
        QCOMPARE(devices.playing(), dac.id);
        devices.choose(speakers.id);
        QCOMPARE(settings.uiGet("audioDevice").toMap()["id"].toString(), speakers.id);
        QCOMPARE(settings.uiGet("audioDevice").toMap()["name"].toString(), speakers.name);
        devices.choose(QString());
        QVERIFY(settings.uiGet("audioDevice").toMap().value("id").toString().isEmpty());
        QCOMPARE(devices.chosen(), QString());
        QCOMPARE(devices.playing(), QString());
    }

    void theSystemListReadsOnly() {
        GstDeviceSource src;
        QTRY_VERIFY_WITH_TIMEOUT(src.ready(), 5000);
        for (const OutputDevice& d : src.devices()) {
            QVERIFY(d.id.startsWith(src.api() + ':'));
            QVERIFY(!d.name.isEmpty());
        }
        qInfo() << "devices:" << src.devices().size() << "via" << src.api();
    }
};

QTEST_MAIN(TstAudioDevices)
#include "tst_audiodevices.moc"
