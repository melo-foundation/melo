#include <QtTest>
#include <random>
#include "LiveScale.h"

class TestLiveScale : public QObject {
    Q_OBJECT
    static double edgeAt(double t) { return 2 + std::floor(t / 0.5) * 0.5; }

private slots:
    void atNowItStaysNowAndFollowsTheRecording() {
        LiveScale s;
        s.reading(edgeAt(0), 0, edgeAt(0) - 2);
        std::mt19937 rng(1);
        std::uniform_real_distribution<double> jitter(0, 0.3);
        for (int i = 1; i < 120; ++i) {
            const double t = i + jitter(rng);
            s.measured(edgeAt(t), 0, t, true);
            QVERIFY(s.behind < LiveScale::nowSpan);
            QCOMPARE(s.behind, 2.0);
            QVERIFY(!s.held);
        }
        QVERIFY(s.window > 100);
    }

    void behindNowTheTimeAndTheSpanHold() {
        LiveScale s;
        s.reading(edgeAt(60), 0, 10);
        const double behind = s.behind, window = s.window;
        QCOMPARE(behind, 52.0);
        QVERIFY(s.held);
        std::mt19937 rng(2);
        std::uniform_real_distribution<double> jitter(0, 0.99);
        for (int i = 61; i < 400; ++i) {
            const double t = i + jitter(rng);
            s.measured(edgeAt(t), 0, 10 + (t - 60), true);
            QCOMPARE(s.behind, behind);
            QCOMPARE(s.window, window);
        }
    }

    void pausedTheTimeBehindOnlyGrowsAndTheSpanFollows() {
        LiveScale s;
        s.reading(edgeAt(60), 0, 10);
        double last = s.behind, span = s.window;
        for (int i = 61; i < 100; ++i) {
            s.measured(edgeAt(i + 0.37), 0, 10.4, false);
            QVERIFY(s.behind >= last);
            QVERIFY(s.window >= span);
            last = s.behind; span = s.window;
        }
        QCOMPARE(last, std::round(edgeAt(99.37) - 10.4));
    }

    void pausingNeverStepsTheTimeBehindDown() {
        LiveScale s;
        s.reading(100, 0, 56);
        s.measured(101, 0, 57.6, true);
        QCOMPARE(s.behind, 44.0);
        double last = s.behind;
        for (int i = 0; i < 4; ++i) {
            s.measured(101 + i, 0, 57.6, false);
            QVERIFY2(s.behind >= last, qPrintable(QString("%1 after %2").arg(s.behind).arg(last)));
            last = s.behind;
        }
        QCOMPARE(last, 44.0 + 3);
    }

    void aSeekInsideTheHeldSpanKeepsItAndGoingLiveFollows() {
        LiveScale s;
        s.reading(100, 0, 40);
        QCOMPARE(s.window, 100.0);
        s.reading(160, 0, 120);
        QCOMPARE(s.window, 100.0);
        QCOMPARE(s.behind, 40.0);
        s.reading(170, 0, 168);
        QCOMPARE(s.window, 170.0);
        QVERIFY(!s.held);
    }

    void aStallChangesTheTimeBehindOnce() {
        LiveScale s;
        s.reading(100, 0, 70);
        s.measured(101, 0, 71.2, true);
        QCOMPARE(s.behind, 30.0);
        s.measured(102, 0, 70.0, true);
        QCOMPARE(s.behind, 32.0);
        s.measured(103, 0, 71.3, true);
        QCOMPARE(s.behind, 32.0);
        QCOMPARE(s.window, 100.0);
    }

    void atTheNewestSecondAStallBuffers() {
        LiveStall st;
        double place = 0, edge = 20, ms = 0, onAt = -1;
        int offs = 0;
        for (int i = 1; i <= 240; ++i) {
            ms += 250;
            if (i % 16 == 0) edge += 2;
            if (place + 0.25 <= edge - 0.3) place += 0.25;
            const bool on = st.update(ms, place, true, edge - place);
            if (edge - place > LiveStall::nearAhead) QVERIFY(!on);
            if (on && onAt < 0) onAt = ms;
            if (!on && onAt >= 0) ++offs;
        }
        QVERIFY2(onAt > 38000 && onAt < 45000, qPrintable(QString::number(onAt)));
        QCOMPARE(offs, 0);
        QVERIFY(st.on);
        edge += 10;
        QVERIFY(!st.update(ms + 250, place, true, edge - place));
    }

    void pausedOrPlayingOnItNeverBuffers() {
        LiveStall st;
        for (int i = 0; i < 20; ++i) QVERIFY(!st.update(i * 250, 5, false, 0));
        for (int i = 0; i < 20; ++i) QVERIFY(!st.update(i * 250, 5 + i * 0.25, true, 0.4));
        LiveStall first;
        for (int i = 0; i < 20; ++i) QVERIFY(!first.update(i * 250, 5, true, 0.4));
        LiveStall still;
        bool on = false;
        still.update(0, 4.75, true, 0.6);
        for (int i = 1; i < 12; ++i) on = still.update(i * 250, 5, true, 0.4);
        QVERIFY(on);
        LiveStall behind;
        for (int i = 0; i < 20; ++i) QVERIFY(!behind.update(i * 250, 5, true, 30));
    }
};

QTEST_GUILESS_MAIN(TestLiveScale)
#include "tst_livescale.moc"
