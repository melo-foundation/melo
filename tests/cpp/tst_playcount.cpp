#include <QtTest>
#include "PlayCount.h"

class TestPlayCount : public QObject {
    Q_OBJECT

    static int play(PlayCounter& c, double from, double to, double* countedAt = nullptr) {
        int fired = 0;
        const int n = int(std::lround((to - from) / 0.25));
        for (int i = 0; i <= n; ++i) {
            c.tick(from + i * 0.25);
            if (c.countsNow()) {
                ++fired;
                if (countedAt) *countedAt = c.heard();
            }
        }
        return fired;
    }

private slots:
    void countsAtHalf() {
        PlayCounter c;
        c.begin("k", "youtube:a", 200);
        QCOMPARE(play(c, 0, 99.75), 0);
        QCOMPARE(c.heard(), 99.75);
        QVERIFY(!c.counted());
        c.tick(100.0);
        QVERIFY(c.countsNow());
        QCOMPARE(c.heard(), 100.0);
        QVERIFY(c.counted());
        QVERIFY(!c.countsNow());
        QCOMPARE(play(c, 100.25, 200), 0);
        QVERIFY(c.counted());
    }

    void countsAtFourMinutes() {
        PlayCounter c;
        c.begin("k", "youtube:a", 600);
        double at = -1;
        QCOMPARE(play(c, 0, 600, &at), 1);
        QCOMPARE(at, 240.0);
    }

    void aShortSongCountsAtHalf() {
        PlayCounter c;
        c.begin("k", "youtube:a", 29);
        double at = -1;
        QCOMPARE(play(c, 0, 29, &at), 1);
        QCOMPARE(at, 14.5);
    }

    void countsAtHalfUnderFourMinutes() {
        PlayCounter c;
        c.begin("k", "youtube:a", 420);
        double at = -1;
        QCOMPARE(play(c, 0, 420, &at), 1);
        QCOMPARE(at, 210.0);
    }

    void aTenSecondSongCounts() {
        PlayCounter c;
        c.begin("k", "youtube:a", 10);
        double at = -1;
        QCOMPARE(play(c, 0, 10, &at), 1);
        QCOMPARE(at, 5.0);
    }

    void aLengthLearnedLaterCountsAtOnce() {
        PlayCounter c;
        c.begin("k", "youtube:a", 0);
        QCOMPARE(play(c, 0, 130), 0);
        c.setDuration(200);
        QVERIFY(c.countsNow());
        QVERIFY(!c.countsNow());
    }

    void aNanLengthCountsAtFourMinutes() {
        PlayCounter c;
        c.begin("k", "youtube:a", std::numeric_limits<double>::quiet_NaN());
        double at = -1;
        QCOMPARE(play(c, 0, 300, &at), 1);
        QCOMPARE(at, 240.0);
    }

    void backJitterIsNotHeardTwice() {
        PlayCounter c;
        c.begin("k", "youtube:a", 200);
        for (int i = 0; i <= 240; ++i) {
            const double pos = i * 0.25;
            c.tick(pos);
            if (i > 0 && i % 4 == 0) c.tick(pos - 0.1);
        }
        QCOMPARE(c.heard(), 60.0);
    }

    void aShortSeekIsNotHeard() {
        PlayCounter c;
        c.begin("k", "youtube:a", 200);
        play(c, 0, 10);
        c.seek(11.0);
        c.tick(11.0);
        QCOMPARE(c.heard(), 10.0);
        c.tick(11.25);
        QCOMPARE(c.heard(), 10.25);
    }

    void aCopySwitchStartsFromItsFirstTick() {
        PlayCounter c;
        c.begin("k", "youtube:a", 200);
        play(c, 0, 10);
        c.setCopy("soundcloud:1");
        c.tick(10.5);
        QCOMPARE(c.heard(), 10.0);
        c.tick(10.75);
        QCOMPARE(c.heard(), 10.25);
        QCOMPARE(c.copy(), QString("youtube:a"));
    }

    void unknownLengthCountsAtFourMinutes() {
        PlayCounter c;
        c.begin("k", "youtube:a", 0);
        double at = -1;
        QCOMPARE(play(c, 0, 300, &at), 1);
        QCOMPARE(at, 240.0);
    }

    void aSeekForwardIsNotHeard() {
        PlayCounter c;
        c.begin("k", "youtube:a", 200);
        play(c, 0, 10);
        c.seek(150);
        play(c, 150, 160);
        QCOMPARE(c.heard(), 20.0);
        QVERIFY(!c.counted());
    }

    void aSeekBackHearsAgain() {
        PlayCounter c;
        c.begin("k", "youtube:a", 200);
        double at = -1;
        QCOMPARE(play(c, 0, 60, &at), 0);
        c.seek(0);
        QCOMPARE(play(c, 0, 60, &at), 1);
        QCOMPARE(at, 100.0);
        QCOMPARE(c.heard(), 120.0);
    }

    void aPauseHearsNothing() {
        PlayCounter c;
        c.begin("k", "youtube:a", 200);
        play(c, 0, 30);
        QCOMPARE(c.heard(), 30.0);
        c.tick(30.0);
        QCOMPARE(c.heard(), 30.0);
        c.tick(30.25);
        QCOMPARE(c.heard(), 30.25);
    }

    void aStepOverOneSecondIsNotHeard() {
        PlayCounter c;
        c.begin("k", "youtube:a", 200);
        play(c, 0, 10);
        c.tick(15.0);
        QCOMPARE(c.heard(), 10.0);
        c.tick(15.25);
        QCOMPARE(c.heard(), 10.25);
        c.tick(16.25);
        QCOMPARE(c.heard(), 11.25);
        c.tick(14.0);
        QCOMPARE(c.heard(), 11.25);
    }

    void aCopySwitchKeepsThePlay() {
        PlayCounter c;
        c.begin("k1", "youtube:a", 200);
        play(c, 0, 60);
        c.setCopy("soundcloud:1");
        QCOMPARE(c.key(), QString("k1"));
        int fired = play(c, 60, 121);
        QCOMPARE(fired, 1);
        QCOMPARE(c.key(), QString("k1"));
        QCOMPARE(c.heard(), 121.0);
        QVERIFY(c.counted());
        QCOMPARE(c.copy(), QString("soundcloud:1"));
    }

    void theCopyHeardLongestNamesThePlay() {
        PlayCounter c;
        c.begin("k", "youtube:a", 200);
        play(c, 0, 70);
        c.setCopy("soundcloud:1");
        play(c, 70, 100);
        QCOMPARE(c.copy(), QString("youtube:a"));
        PlayCounter t;
        t.begin("k", "youtube:a", 200);
        play(t, 0, 30);
        t.setCopy("soundcloud:1");
        play(t, 30, 60);
        QCOMPARE(t.copy(), QString("youtube:a"));
        PlayCounter n;
        n.begin("k", "youtube:a", 200);
        QCOMPARE(n.copy(), QString("youtube:a"));
    }

    void beginEndsTheOpenPlay() {
        PlayCounter c;
        QVERIFY(!c.open());
        c.begin("k1", "youtube:a", 200);
        QVERIFY(c.open());
        play(c, 0, 120);
        QVERIFY(c.counted());
        c.begin("k2", "soundcloud:1", 200);
        QVERIFY(c.open());
        QCOMPARE(c.key(), QString("k2"));
        QCOMPARE(c.copy(), QString("soundcloud:1"));
        QCOMPARE(c.heard(), 0.0);
        QVERIFY(!c.counted());
        c.tick(120.25);
        QCOMPARE(c.heard(), 0.0);
        c.end();
        QVERIFY(!c.open());
        play(c, 0, 200);
        QCOMPARE(c.heard(), 0.0);
        QVERIFY(!c.countsNow());
    }
};

QTEST_GUILESS_MAIN(TestPlayCount)
#include "tst_playcount.moc"
