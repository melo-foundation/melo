#include <QtTest>
#include <cmath>
#include "Leveling.h"

class TstLeveling : public QObject {
    Q_OBJECT

    static LevelInput track(double loudness, double peak = NAN) {
        LevelInput in;
        in.loudness = loudness;
        in.peak = peak;
        return in;
    }
    static LevelInput withAlbum(LevelInput in, double loudness, double peak, bool run) {
        in.albumLoudness = loudness;
        in.albumPeak = peak;
        in.albumRun = run;
        return in;
    }

private slots:
    void offIsZero() {
        QCOMPARE(levelingGainDb(LevelMode::Off, kTargetNormal, track(-9, 0.9)), 0.0);
        QCOMPARE(levelingGainDb(LevelMode::Off, kTargetLoud, track(-20, 0.1)), 0.0);
        QCOMPARE(levelingGainDb(LevelMode::Off, kTargetQuiet, LevelInput{}), 0.0);
    }

    void trackGainMeetsTheTarget() {
        QCOMPARE(levelingGainDb(LevelMode::Track, kTargetNormal, track(-9)), -5.0);
        QCOMPARE(levelingGainDb(LevelMode::Track, kTargetQuiet, track(-9, 1.0)), -10.0);
        QCOMPARE(levelingGainDb(LevelMode::Auto, kTargetLoud, track(-9, 1.0)), -2.0);
    }

    void aQuietTrackIsRaisedOnlyToItsPeak() {
        const double g = levelingGainDb(LevelMode::Track, kTargetNormal, track(-20, 0.5));
        QVERIFY2(std::abs(g - 5.02) <= 0.01, qPrintable(QString::number(g)));
        QCOMPARE(levelingGainDb(LevelMode::Track, kTargetNormal, track(-16, 0.5)), 2.0);
    }

    void thePeakCapLimitsRaisesOnly() {
        QCOMPARE(levelingGainDb(LevelMode::Track, kTargetNormal, track(-14, 1.0)), 0.0);
        QCOMPARE(levelingGainDb(LevelMode::Track, kTargetNormal, track(-10, 1.0)), -4.0);
        QCOMPARE(levelingGainDb(LevelMode::Track, kTargetNormal, track(-18, 1.0)), 0.0);
        const double raised = levelingGainDb(LevelMode::Track, kTargetNormal, track(-20, 0.5));
        QVERIFY2(std::abs(raised - 5.02) <= 0.01, qPrintable(QString::number(raised)));
        const double over = levelingGainDb(LevelMode::Track, kTargetNormal, track(-14, 1.2));
        QVERIFY2(std::abs(over + 1.58) <= 0.01, qPrintable(QString::number(over)));
        const double overRaised = levelingGainDb(LevelMode::Track, kTargetNormal, track(-16, 1.2));
        QVERIFY2(std::abs(overRaised + 1.58) <= 0.01, qPrintable(QString::number(overRaised)));
    }

    void anUnknownPeakNeverRaises() {
        QCOMPARE(levelingGainDb(LevelMode::Track, kTargetNormal, track(-20)), 0.0);
        QCOMPARE(levelingGainDb(LevelMode::Auto, kTargetLoud, track(-14)), 0.0);
    }

    void unknownLoudnessUsesTheAssumedLevel() {
        QCOMPARE(levelingGainDb(LevelMode::Track, kTargetNormal, LevelInput{}), kTargetNormal - kAssumedLufs);
        QCOMPARE(levelingGainDb(LevelMode::Auto, kTargetQuiet, track(NAN, 0.9)), kTargetQuiet - kAssumedLufs);
        QCOMPARE(kAssumedLufs, -12.40);
    }

    void autoUsesAlbumValuesOnlyInARun() {
        QCOMPARE(levelingGainDb(LevelMode::Auto, kTargetNormal, withAlbum(track(-9, 1.0), -11, 1.0, true)), -3.0);
        QCOMPARE(levelingGainDb(LevelMode::Auto, kTargetNormal, withAlbum(track(-9, 1.0), -11, 1.0, false)), -5.0);
        QCOMPARE(levelingGainDb(LevelMode::Auto, kTargetNormal, withAlbum(track(-9, 1.0), -11, NAN, true)), -5.0);
    }

    void albumUsesAlbumValuesWheneverPresent() {
        QCOMPARE(levelingGainDb(LevelMode::Album, kTargetNormal, withAlbum(track(-9, 1.0), -11, 1.0, false)), -3.0);
        QCOMPARE(levelingGainDb(LevelMode::Album, kTargetNormal, withAlbum(track(-9, 1.0), -11, 1.0, true)), -3.0);
        const double g = levelingGainDb(LevelMode::Album, kTargetNormal, withAlbum(track(-9, 1.0), -20, 0.5, false));
        QVERIFY2(std::abs(g - 5.02) <= 0.01, qPrintable(QString::number(g)));
        QCOMPARE(levelingGainDb(LevelMode::Album, kTargetNormal, withAlbum(track(-9, 1.0), NAN, 1.0, false)), -5.0);
        QCOMPARE(levelingGainDb(LevelMode::Track, kTargetNormal, withAlbum(track(-9, 1.0), -11, 1.0, true)), -5.0);
    }

    void aSwitchToAnUnmeasuredCopyKeepsThePlayingLevel() {
        const LevelInput playing = track(-6, 0.9);
        const LevelInput in = switchedLevel(playing, track(NAN, 1.2));
        QCOMPARE(levelingGainDb(LevelMode::Track, kTargetNormal, in), levelingGainDb(LevelMode::Track, kTargetNormal, playing));
        const LevelInput quiet = track(-18, 0.3);
        QCOMPARE(levelingGainDb(LevelMode::Track, kTargetNormal, switchedLevel(quiet, LevelInput{})),
                 levelingGainDb(LevelMode::Track, kTargetNormal, quiet));
    }

    void aSwitchToAKnownCopyPlaysAtItsOwnLevel() {
        QCOMPARE(levelingGainDb(LevelMode::Track, kTargetNormal, switchedLevel(track(NAN, NAN), track(-7, 0.9))), -7.0);
        QCOMPARE(levelingGainDb(LevelMode::Track, kTargetNormal, switchedLevel(track(-6, 0.9), track(-8, 0.9))), -6.0);
    }
};

QTEST_GUILESS_MAIN(TstLeveling)
#include "tst_leveling.moc"
