#include <QtTest>
#include <QJsonObject>
#include "SignalPathRows.h"

class TestSignalPathRows : public QObject {
    Q_OBJECT

    static QStringList lines(const QVariantList& rows) {
        QStringList out;
        for (const QVariant& r : rows) {
            const QVariantMap m = r.toMap();
            out << m.value("label").toString() + ": " + m.value("value").toString();
        }
        return out;
    }
    static SignalPath bitPerfect() {
        SignalPath p;
        p.trackId = "t1";
        p.sourceRate = 44100;
        p.sourceChannels = 2;
        p.sourceDepth = 16;
        p.outputRate = 44100;
        p.outputFormat = "S16LE";
        p.systemRate = 44100;
        p.bitPerfect = true;
        return p;
    }
    static QJsonObject flac() {
        return {{"codec", "flac"}, {"sampleRate", 44100}, {"bitDepth", 16}, {"channels", 2}, {"lossless", true}};
    }

private slots:
    void aBitPerfectPathIsThreeRows() {
        QCOMPARE(lines(signalPathRows(bitPerfect(), flac(), "Downloaded", "USB DAC", false)),
                 (QStringList{"Path: Bit-perfect", "Copy: Downloaded · FLAC 16-bit 44.1 kHz · Stereo",
                              "Output: USB DAC · 44.1 kHz · 16-bit"}));
    }

    void everyStageHasItsRow() {
        SignalPath p = bitPerfect();
        p.sourceRate = 96000;
        p.sourceChannels = 6;
        p.sourceDepth = 24;
        p.outputRate = 48000;
        p.outputFormat = "F32LE";
        p.systemRate = 192000;
        p.gainDb = -3.24;
        p.eq = true;
        p.parametric = "Sennheiser HD 600";
        p.crossfeed = 2;
        p.balance = -0.2;
        p.volume = 0.7;
        p.fading = true;
        p.bitPerfect = false;
        const QJsonObject q{{"codec", "flac"}, {"sampleRate", 96000}, {"bitDepth", 24}, {"channels", 6}};
        QCOMPARE(lines(signalPathRows(p, q, "Qobuz", "Speakers", false)),
                 (QStringList{"Path: Processed", "Copy: Qobuz · FLAC 24-bit 96 kHz · 6 ch", "Resample: 96 → 48 kHz",
                              "Channels: 6 → 2", "Leveling: −3.2 dB", "Equalizer: On",
                              "Parametric EQ: Sennheiser HD 600", "Crossfeed: Medium", "Balance: L 20%",
                              "Volume: 70%", "Crossfade: On", "Output: Speakers · 48 kHz · 32-bit float",
                              "System mixer: 48 → 192 kHz"}));
    }

    void theSystemMixerSaysWhatItChanges_data() {
        QTest::addColumn<int>("system");
        QTest::addColumn<QString>("format");
        QTest::addColumn<QString>("bluetooth");
        QTest::addColumn<double>("volume");
        QTest::addColumn<bool>("muted");
        QTest::addColumn<QString>("row");
        QTest::newRow("a 16-bit device") << 44100 << "S16LE" << "" << 1.0 << false << "System mixer: 16-bit";
        QTest::newRow("rate and format") << 48000 << "S16LE" << "" << 1.0 << false << "System mixer: 44.1 → 48 kHz · 16-bit";
        QTest::newRow("a float device") << 44100 << "F32LE" << "" << 1.0 << false << "System mixer: 32-bit float";
        QTest::newRow("Bluetooth") << 48000 << "" << "LDAC" << 1.0 << false << "System mixer: 44.1 → 48 kHz · LDAC";
        QTest::newRow("its volume") << 44100 << "" << "" << 0.125 << false << "System mixer: 50%";
        QTest::newRow("muted") << 44100 << "" << "" << 1.0 << true << "System mixer: Muted";
        QTest::newRow("nothing") << 44100 << "" << "" << 1.0 << false << "";
    }
    void theSystemMixerSaysWhatItChanges() {
        QFETCH(int, system);
        QFETCH(QString, format);
        QFETCH(QString, bluetooth);
        QFETCH(double, volume);
        QFETCH(bool, muted);
        QFETCH(QString, row);
        SignalPath p = bitPerfect();
        p.bitPerfect = false;
        p.systemRate = system;
        p.mixerFormat = format;
        p.mixerBluetooth = bluetooth;
        p.mixerVolume = volume;
        p.mixerMuted = muted;
        const QStringList all = lines(signalPathRows(p, flac(), "Downloaded", "USB DAC", false));
        QCOMPARE(all.last().startsWith("System mixer") ? all.last() : QString(), row);
    }

    void numbersReadAsWritten_data() {
        QTest::addColumn<int>("source");
        QTest::addColumn<int>("output");
        QTest::addColumn<double>("gain");
        QTest::addColumn<double>("balance");
        QTest::addColumn<QString>("format");
        QTest::addColumn<QString>("resample");
        QTest::addColumn<QString>("leveling");
        QTest::addColumn<QString>("bal");
        QTest::addColumn<QString>("bits");
        QTest::newRow("44.1 to 96") << 44100 << 96000 << -3.24 << 0.35 << "S24LE" << "44.1 → 96 kHz" << "−3.2 dB"
                                     << "R 35%" << "24-bit";
        QTest::newRow("88.2 to 176.4") << 88200 << 176400 << 1.5 << -1.0 << "S24_32LE" << "88.2 → 176.4 kHz"
                                        << "+1.5 dB" << "L 100%" << "24-bit";
        QTest::newRow("192 to 48") << 192000 << 48000 << 2.0 << 0.0 << "S32LE" << "192 → 48 kHz" << "+2.0 dB" << ""
                                    << "32-bit";
        QTest::newRow("gain under a tenth") << 48000 << 44100 << -0.04 << 0.004 << "S16LE" << "48 → 44.1 kHz" << ""
                                             << "" << "16-bit";
    }
    void numbersReadAsWritten() {
        QFETCH(int, source);
        QFETCH(int, output);
        QFETCH(double, gain);
        QFETCH(double, balance);
        QFETCH(QString, format);
        SignalPath p = bitPerfect();
        p.sourceRate = source;
        p.outputRate = output;
        p.systemRate = output;
        p.outputFormat = format;
        p.gainDb = gain;
        p.balance = balance;
        p.bitPerfect = false;
        QMap<QString, QString> got;
        for (const QVariant& r : signalPathRows(p, {}, "YouTube", "Speakers", false))
            got.insert(r.toMap().value("label").toString(), r.toMap().value("value").toString());
        QTEST(got.value("Resample"), "resample");
        QTEST(got.value("Leveling"), "leveling");
        QTEST(got.value("Balance"), "bal");
        QFETCH(QString, bits);
        QCOMPARE(got.value("Output"), "Speakers · " + QString::number(output / 1000.0) + " kHz · " + bits);
    }

    void windowsNamesTheMode() {
        SignalPath p = bitPerfect();
        QCOMPARE(lines(signalPathRows(p, flac(), "Downloaded", "USB DAC", true)).last(),
                 QString("Output: USB DAC · 44.1 kHz · 16-bit · Shared"));
        p.exclusive = true;
        QCOMPARE(lines(signalPathRows(p, flac(), "Downloaded", "USB DAC", true)).last(),
                 QString("Output: USB DAC · 44.1 kHz · 16-bit · Exclusive"));
    }

    void anUnknownFigureIsNoRow() {
        SignalPath p = bitPerfect();
        p.sourceRate = 0;
        p.sourceChannels = 0;
        p.outputFormat.clear();
        p.systemRate = 0;
        p.outputRate = 48000;
        p.volume = 1;
        QCOMPARE(lines(signalPathRows(p, {}, "YouTube", "Speakers", false)),
                 (QStringList{"Path: Bit-perfect", "Copy: YouTube", "Output: Speakers · 48 kHz"}));
        p.outputRate = 0;
        QCOMPARE(lines(signalPathRows(p, {}, "YouTube", "", false)), (QStringList{"Path: Bit-perfect", "Copy: YouTube"}));
    }

    void channelsAreNamedOnce() {
        SignalPath p = bitPerfect();
        p.sourceChannels = 1;
        QJsonObject q = flac();
        q.insert("channels", 1);
        QCOMPARE(lines(signalPathRows(p, q, "Downloaded", "USB DAC", false)).at(1),
                 QString("Copy: Downloaded · FLAC 16-bit 44.1 kHz · Mono"));
    }
};

QTEST_GUILESS_MAIN(TestSignalPathRows)
#include "tst_signalpathrows.moc"
