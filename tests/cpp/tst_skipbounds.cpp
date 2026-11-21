#include <QtTest>
#include "SkipBounds.h"

using namespace SkipBounds;

// Where a track starts and ends with SponsorBlock's ranges, silence trimming and the crossfade.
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
        QCOMPARE(r.size(), 2);   // filler is off by default
        QCOMPARE(r[0].end, 20.0);
        QCOMPARE(r[1].start, 100.0);
        QCOMPARE(ranges(a, {"filler"}, 240).size(), 1);
        QVERIFY(ranges(a, {}, 240).isEmpty());
        // a range marked on a cut more than 3 s longer or shorter is dropped
        const QJsonArray cuts{seg(10, 20, "sponsor", 250), seg(30, 40, "sponsor", 241.5), seg(50, 60, "sponsor", 0)};
        QCOMPARE(rs(cuts, 240).size(), 2);
        QCOMPARE(rs(cuts, 240)[0].start, 30.0);
    }

    // --- a range at the start ---
    void startRangeMovesTheStart_data() {
        QTest::addColumn<double>("silenceStart");
        QTest::addColumn<double>("crossfade");
        QTest::addColumn<double>("start");
        QTest::newRow("no silence, no crossfade") << 0.0 << 0.0 << 74.9;
        QTest::newRow("no silence, crossfade") << 0.0 << 2.0 << 74.9;
        QTest::newRow("silence inside the range") << 15.0 << 2.0 << 74.9;   // Hello: 15 s of silence, 75 s off-topic
        QTest::newRow("silence past the range") << 6.0 << 0.0 << 6.0;       // a 0-4 s range inside 6 s of silence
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
        // the deck started there: no tick seeks, crossfades or ends near the start
        const Tick there = tick(start + 0.1, b, crossfade, start, false, dur);
        QCOMPARE(there.seekTo, -1.0);
        QVERIFY(!there.crossfade && !there.end);
        // ranges that came after the deck started: one seek, to the start, which a fade survives
        const Tick late = tick(0.4, b, crossfade, silenceStart > 0 ? silenceStart : -1, false, dur);
        QCOMPARE(late.seekTo, start > silenceStart ? start : -1.0);
        // the listener scrubbed back: the start stays theirs
        QCOMPARE(tick(0.4, b, crossfade, -1, true, dur).seekTo, -1.0);
    }

    // --- a range at the end ---
    void endRangeMovesTheEnd_data() {
        QTest::addColumn<double>("silenceEnd");
        QTest::addColumn<double>("crossfade");
        QTest::newRow("no silence, no crossfade") << 0.0 << 0.0;
        QTest::newRow("no silence, crossfade") << 0.0 << 2.0;
        QTest::newRow("silence, no crossfade") << 273.6 << 0.0;     // Despacito: silence from 273.6, off-topic from 249.4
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
            // the fade runs out where the music does
            const Tick at = tick(249.4 - crossfade + 0.1, b, crossfade, 21.8, false, dur);
            QVERIFY(at.crossfade);
            QVERIFY(!at.end);
        } else {
            QVERIFY(!tick(249.3, b, crossfade, 21.8, false, dur).end);
            QVERIFY(tick(249.45, b, crossfade, 21.8, false, dur).end);
        }
        // a scrub into the end range goes straight on to the next track
        const Tick inside = tick(260, b, crossfade, 21.8, true, dur);
        QVERIFY(crossfade > 0 ? inside.crossfade : inside.end);
    }

    void endRangeStartingInTheSilenceKeepsTheSilenceEnd() {
        // Gangnam Style: silence from 251.9, off-topic 222.3-252.2
        const Bounds g = bounds(rs({seg(0, 4), seg(222.3, 252.2)}, 252.2), 4.0, 251.9, 252.2);
        QCOMPARE(g.start, 4.0);
        QCOMPARE(g.end, 222.3);
        const Bounds tail = bounds(rs({seg(252.0, 260)}, 260), 0, 251.9, 260);
        QCOMPARE(tail.end, 251.9);
    }

    // --- a range inside the track ---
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
        // running into it and landing past it: no seek to the start, no crossfade, no end
        for (double pos : {100.1, 130.0}) {
            const Tick t = tick(pos, b, crossfade, b.start, false, dur);
            QCOMPARE(t.seekTo, -1.0);
            QVERIFY(!t.crossfade && !t.end);
        }
        QCOMPARE(SkipBounds::toVariant(b.mid).first().toMap().value("end").toDouble(), 130.0);
    }

    void aRangeEndingInTheSilenceIsTheEndNotASkip() {
        // a skip that would land in the trailing silence is one move: the end comes forward
        const Bounds b = bounds(rs({seg(200, 235.6)}, 240), 0, 236, 240);
        QCOMPARE(b.end, 200.0);
        QVERIFY(b.mid.isEmpty());
        // one ending in the leading silence moves the start past the silence
        const Bounds s = bounds(rs({seg(3, 5.5)}, 240), 4.5, 0, 240);
        QCOMPARE(s.start, 5.5);
        QVERIFY(s.mid.isEmpty());
    }

    void nothingKnownLeavesTheTrackWhole() {
        const Bounds b = bounds({}, 0, 0, 200);
        QCOMPARE(b.start, 0.0);
        QCOMPARE(b.end, 200.0);
        QVERIFY(!tick(199, b, 0, -1, false, 200).end);   // the deck's own end ends it
        QVERIFY(tick(198.5, b, 2, -1, false, 200).crossfade);
        QCOMPARE(bounds({}, 0, 0, 0).end, 0.0);
        QVERIFY(!tick(5, bounds({}, 0, 0, 0), 2, -1, false, 0).crossfade);
    }

    void aRangeCoveringTheWholeTrackLeavesNothingInverted() {
        const Bounds b = bounds(rs({seg(0, 200)}, 200), 0, 0, 200);
        QVERIFY(b.end >= b.start);
    }
};

QTEST_GUILESS_MAIN(TestSkipBounds)
#include "tst_skipbounds.moc"
