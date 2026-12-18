#include <QtTest>
#include "SkipBounds.h"

using namespace SkipBounds;

class TestSkipBounds : public QObject {
    Q_OBJECT

    static QJsonObject seg(double s, double e, const char* cat = "music_offtopic", double vd = 0) {
        return {{"start", s}, {"end", e}, {"category", cat}, {"videoDuration", vd}};
    }
    static QVector<Range> rs(const QJsonArray& a, double dur) { return ranges(a, defaultCategories(), dur); }

private slots:
    void rangesMergeFitAndFollowTheCategories() {
        const QJsonArray a{seg(0, 12), seg(11.5, 20), seg(100, 130, "sponsor"), seg(200, 215, "filler")};
        const QVector<Range> r = rs(a, 240);
        QCOMPARE(r.size(), 2);
        QCOMPARE(r[0].end, 20.0);
        QCOMPARE(r[1].start, 100.0);
        QCOMPARE(ranges(a, {"filler"}, 240).size(), 1);
        QVERIFY(ranges(a, {}, 240).isEmpty());
        const QJsonArray cuts{seg(10, 20, "sponsor", 250), seg(30, 40, "sponsor", 241.5), seg(50, 60, "sponsor", 0)};
        QCOMPARE(rs(cuts, 240).size(), 2);
        QCOMPARE(rs(cuts, 240)[0].start, 30.0);
    }

    void startRangeMovesTheStart_data() {
        QTest::addColumn<double>("silenceStart");
        QTest::addColumn<double>("crossfade");
        QTest::addColumn<double>("start");
        QTest::newRow("no silence, no crossfade") << 0.0 << 0.0 << 74.9;
        QTest::newRow("no silence, crossfade") << 0.0 << 2.0 << 74.9;
        QTest::newRow("silence inside the range") << 15.0 << 2.0 << 74.9;
        QTest::newRow("silence past the range") << 6.0 << 0.0 << 6.0;
        QTest::newRow("range starts in the silence") << 4.0 << 2.0 << 30.0;
    }
    void startRangeMovesTheStart() {
        QFETCH(double, silenceStart);
        QFETCH(double, crossfade);
        QFETCH(double, start);
        const double dur = 366.9;
        const QJsonArray a = start == 30.0 ? QJsonArray{seg(4.5, 30)} : start == 6.0 ? QJsonArray{seg(0, 4)} : QJsonArray{seg(0, 74.9)};
        const Bounds b = bounds(rs(a, dur), silenceStart, silenceStart > 0 ? 364.25 : 0, dur);
        QCOMPARE(b.start, start);
        QVERIFY(b.mid.isEmpty());
        const Tick there = tick(start + 0.1, b, crossfade, start, false, dur);
        QCOMPARE(there.seekTo, -1.0);
        QVERIFY(!there.crossfade && !there.end);
        const Tick late = tick(0.4, b, crossfade, silenceStart > 0 ? silenceStart : -1, false, dur);
        QCOMPARE(late.seekTo, start > silenceStart ? start : -1.0);
        QCOMPARE(tick(0.4, b, crossfade, -1, true, dur).seekTo, -1.0);
    }

    void endRangeMovesTheEnd_data() {
        QTest::addColumn<double>("silenceEnd");
        QTest::addColumn<double>("crossfade");
        QTest::newRow("no silence, no crossfade") << 0.0 << 0.0;
        QTest::newRow("no silence, crossfade") << 0.0 << 2.0;
        QTest::newRow("silence, no crossfade") << 273.6 << 0.0;
        QTest::newRow("silence, crossfade") << 273.6 << 2.0;
    }
    void endRangeMovesTheEnd() {
        QFETCH(double, silenceEnd);
        QFETCH(double, crossfade);
        const double dur = 281.5;
        const Bounds b = bounds(rs({seg(0, 21.8), seg(249.4, 281.5)}, dur), 0, silenceEnd, dur);
        QCOMPARE(b.start, 21.8);
        QCOMPARE(b.end, 249.4);
        QVERIFY(b.mid.isEmpty());
        const Tick before = tick(249.4 - crossfade - 0.3, b, crossfade, 21.8, false, dur);
        QVERIFY(!before.crossfade && !before.end);
        if (crossfade > 0) {
            const Tick at = tick(249.4 - crossfade + 0.1, b, crossfade, 21.8, false, dur);
            QVERIFY(at.crossfade);
            QVERIFY(!at.end);
        } else {
            QVERIFY(!tick(249.3, b, crossfade, 21.8, false, dur).end);
            QVERIFY(tick(249.45, b, crossfade, 21.8, false, dur).end);
        }
        const Tick inside = tick(260, b, crossfade, 21.8, true, dur);
        QVERIFY(crossfade > 0 ? inside.crossfade : inside.end);
    }

    void endRangeStartingInTheSilenceKeepsTheSilenceEnd() {
        const Bounds g = bounds(rs({seg(0, 4), seg(222.3, 252.2)}, 252.2), 4.0, 251.9, 252.2);
        QCOMPARE(g.start, 4.0);
        QCOMPARE(g.end, 222.3);
        const Bounds tail = bounds(rs({seg(252.0, 260)}, 260), 0, 251.9, 260);
        QCOMPARE(tail.end, 251.9);
    }

    void midRangeIsASkipWithinTheTrack_data() {
        QTest::addColumn<bool>("silence");
        QTest::addColumn<double>("crossfade");
        QTest::newRow("no silence, no crossfade") << false << 0.0;
        QTest::newRow("no silence, crossfade") << false << 2.0;
        QTest::newRow("silence, no crossfade") << true << 0.0;
        QTest::newRow("silence, crossfade") << true << 2.0;
    }
    void midRangeIsASkipWithinTheTrack() {
        QFETCH(bool, silence);
        QFETCH(double, crossfade);
        const double dur = 240;
        const Bounds b = bounds(rs({seg(100, 130, "sponsor")}, dur), silence ? 2.0 : 0, silence ? 236 : 0, dur);
        QCOMPARE(b.start, silence ? 2.0 : 0.0);
        QCOMPARE(b.end, silence ? 236.0 : 240.0);
        QCOMPARE(b.mid.size(), 1);
        QCOMPARE(b.mid[0].end, 130.0);
        for (double pos : {100.1, 130.0}) {
            const Tick t = tick(pos, b, crossfade, b.start, false, dur);
            QCOMPARE(t.seekTo, -1.0);
            QVERIFY(!t.crossfade && !t.end);
        }
        QCOMPARE(SkipBounds::toVariant(b.mid).first().toMap().value("end").toDouble(), 130.0);
    }

    void aRangeEndingInTheSilenceIsTheEndNotASkip() {
        const Bounds b = bounds(rs({seg(200, 235.6)}, 240), 0, 236, 240);
        QCOMPARE(b.end, 200.0);
        QVERIFY(b.mid.isEmpty());
        const Bounds s = bounds(rs({seg(3, 5.5)}, 240), 4.5, 0, 240);
        QCOMPARE(s.start, 5.5);
        QVERIFY(s.mid.isEmpty());
    }

    void nothingKnownLeavesTheTrackWhole() {
        const Bounds b = bounds({}, 0, 0, 200);
        QCOMPARE(b.start, 0.0);
        QCOMPARE(b.end, 200.0);
        QVERIFY(!tick(199, b, 0, -1, false, 200).end);
        QVERIFY(tick(198.5, b, 2, -1, false, 200).crossfade);
        QCOMPARE(bounds({}, 0, 0, 0).end, 0.0);
        QVERIFY(!tick(5, bounds({}, 0, 0, 0), 2, -1, false, 0).crossfade);
    }

    void aSilenceEndAtItsStartIsNoEnd() {
        const Bounds b = bounds({}, 0.05, 0.05, 315.9);
        QCOMPARE(b.end, 315.9);
        QVERIFY(!tick(1, b, 0, -1, false, 315.9).end);
        QVERIFY(!tick(1, b, 2, -1, false, 315.9).crossfade);
    }

    void aRangeCoveringTheWholeTrackLeavesNothingInverted() {
        const Bounds b = bounds(rs({seg(0, 200)}, 200), 0, 0, 200);
        QVERIFY(b.end >= b.start);
    }

    void keptEdgesDropTheirRanges() {
        const QVector<Range> r = rs({seg(0, 3, "intro"), seg(5, 6, "sponsor"), seg(8, 10, "outro")}, 10);
        const Bounds kept = bounds(r, 0.5, 9.5, 10, true, true);
        QCOMPARE(kept.start, 0.0);
        QCOMPARE(kept.end, 10.0);
        QCOMPARE(kept.mid.size(), 1);
        QCOMPARE(kept.mid[0].start, 5.0);
        QCOMPARE(kept.mid[0].end, 6.0);
        const Bounds head = bounds(r, 0.5, 9.5, 10, true, false);
        QCOMPARE(head.start, 0.0);
        QCOMPARE(head.end, 8.0);
        QCOMPARE(head.mid.size(), 1);
        const Bounds tail = bounds(r, 0.5, 9.5, 10, false, true);
        QCOMPARE(tail.start, 3.0);
        QCOMPARE(tail.end, 10.0);
        QCOMPARE(tail.mid.size(), 1);
        const Bounds none = bounds({}, 0.5, 9.5, 10, true, true);
        QCOMPARE(none.start, 0.0);
        QCOMPARE(none.end, 10.0);
        QVERIFY(none.mid.isEmpty());
    }
};

QTEST_GUILESS_MAIN(TestSkipBounds)
#include "tst_skipbounds.moc"
