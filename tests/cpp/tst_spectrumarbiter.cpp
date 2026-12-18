#include <QtTest>
#include <QCoreApplication>
#include <QStringList>
#include <algorithm>
#include <cmath>
#include <vector>

#include "SpectrumSource.h"

namespace {
constexpr const char* kBg     = "background";
constexpr const char* kPlugin = "plugin-windows";

constexpr int kTickWaitMs = 120;

void feedBlock(float level, int monoSamples) {
    std::vector<float> buf(static_cast<std::size_t>(monoSamples) * 2, level);
    SpectrumSource::feed(buf.data(), buf.size());
}

float peakWave(const SpectrumSource& s) {
    float peak = 0.0f;
    for (const QVariant& v : s.wave()) peak = std::max(peak, std::abs(v.toFloat()));
    return peak;
}

void silenceRing(SpectrumSource& s) {
    const QString k = QStringLiteral("test-flush");
    s.request(k, true);
    feedBlock(0.0f, 4096);
    s.request(k, false);
}
}

class TestSpectrumArbiter : public QObject {
    Q_OBJECT
private slots:

    void arbitratesBetweenIndependentOwners() {
        SpectrumSource s;
        QVERIFY2(!s.running(), "a fresh source must not be running");

        s.request(kBg, true);
        QVERIFY(s.running());
        QCOMPARE(s.owners(), QStringList{QString::fromLatin1(kBg)});

        s.request(kPlugin, true);
        QVERIFY(s.running());
        QCOMPARE(s.owners(), (QStringList{QString::fromLatin1(kBg),
                                          QString::fromLatin1(kPlugin)}));

        s.request(kBg, false);
        QVERIFY2(s.running(), "an owner that stopped wanting the FFT switched it "
                              "off under an owner that still does");
        QCOMPARE(s.owners(), QStringList{QString::fromLatin1(kPlugin)});

        s.request(kPlugin, false);
        QVERIFY(!s.running());
        QVERIFY(s.owners().isEmpty());
    }

    void releasingThePluginLeavesTheBackgroundRunning() {
        SpectrumSource s;
        s.request(kBg, true);
        s.request(kPlugin, true);
        s.request(kPlugin, false);
        QVERIFY(s.running());
        QCOMPARE(s.owners(), QStringList{QString::fromLatin1(kBg)});
        s.request(kBg, false);
        QVERIFY(!s.running());
    }

    void repeatedRequestsFromOneOwnerReleaseInOneCall() {
        SpectrumSource s;
        s.request(kBg, true);
        s.request(kBg, true);
        s.request(kBg, true);
        QCOMPARE(s.owners().size(), 1);
        s.request(kBg, false);
        QVERIFY2(!s.running(), "one owner's release did not stop the FFT — the "
                               "hold is being counted rather than keyed");
    }

    void aDoubleReleaseCannotStopTheFftUnderAnotherOwner() {
        SpectrumSource s;
        s.request(kBg, true);
        s.request(kPlugin, true);
        s.request(kPlugin, false);
        s.request(kPlugin, false);
        s.request(kPlugin, false);
        QVERIFY2(s.running(), "a repeated release went through the remaining owner");
        QCOMPARE(s.owners(), QStringList{QString::fromLatin1(kBg)});
    }

    void releasingAnUnknownOwnerChangesNothing() {
        SpectrumSource s;
        s.request(kBg, true);
        s.request(QStringLiteral("never-registered"), false);
        QVERIFY(s.running());
        QCOMPARE(s.owners(), QStringList{QString::fromLatin1(kBg)});
    }

    void anUnnamedOwnerCanNeitherHoldNorRelease() {
        SpectrumSource s;
        s.request(QString(), true);
        QVERIFY2(!s.running(), "an owner with no key took a hold nothing can clear");
        QVERIFY(s.owners().isEmpty());

        s.request(kBg, true);
        s.request(QString(), false);
        QVERIFY2(s.running(), "an empty key released a real owner's hold");
        QCOMPARE(s.owners(), QStringList{QString::fromLatin1(kBg)});
    }

    void samplesFedWithNoOwnerNeverReachTheRing() {
        SpectrumSource s;
        silenceRing(s);
        QVERIFY(!s.running());
        feedBlock(0.8f, 4096);
        s.request(kBg, true);
        QTest::qWait(kTickWaitMs);
        const float peak = peakWave(s);
        QVERIFY2(peak < 0.01f,
                 qPrintable(QStringLiteral("audio fed while nobody wanted the FFT "
                                           "reached the ring (peak %1)").arg(peak)));
        s.request(kBg, false);
    }

    void aSourceDestroyedHoldingAnOwnerStopsTheAudioPath() {
        { SpectrumSource flush; silenceRing(flush); }
        { SpectrumSource dying; dying.request(kBg, true); QVERIFY(dying.running()); }
        feedBlock(0.8f, 4096);

        SpectrumSource s;
        s.request(kBg, true);
        QTest::qWait(kTickWaitMs);
        const float peak = peakWave(s);
        QVERIFY2(peak < 0.01f,
                 qPrintable(QStringLiteral("a destroyed source left the audio path "
                                           "publishing (peak %1)").arg(peak)));
        s.request(kBg, false);
    }

    void samplesFedWhileAnOwnerHoldsItDoReachTheRing() {
        SpectrumSource s;
        silenceRing(s);
        s.request(kPlugin, true);
        feedBlock(0.8f, 4096);
        QTest::qWait(kTickWaitMs);
        const float peak = peakWave(s);
        QVERIFY2(peak > 0.5f,
                 qPrintable(QStringLiteral("the plugin host's hold did not deliver "
                                           "audio to the analysis (peak %1)").arg(peak)));
        s.request(kPlugin, false);
        QVERIFY(!s.running());
    }

    void theLevelFollowsTheSamplesAndFallsInSilence() {
        SpectrumSource s;
        silenceRing(s);
        s.request(kBg, true);
        feedBlock(0.5f, 4096);
        QTest::qWait(30);
        QVERIFY2(s.level() > 0.8, qPrintable(QString::number(s.level())));
        QTRY_VERIFY_WITH_TIMEOUT(s.level() == 0.0, 2000);
        feedBlock(0.5f, 4096);
        QTRY_VERIFY_WITH_TIMEOUT(s.level() > 0.8, 500);
        s.request(kBg, false);
        QCOMPARE(s.level(), 0.0);
    }
};

QTEST_GUILESS_MAIN(TestSpectrumArbiter)
#include "tst_spectrumarbiter.moc"
