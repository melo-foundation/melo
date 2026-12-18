#include <QtTest>
#include <QElapsedTimer>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <cmath>
#include <random>
#include "AvSync.h"
#include "SyncMap.h"

class TstSyncMap : public QObject {
    Q_OBJECT
    using Pcm = std::vector<float>;
    static constexpr int kRate = avsync::kRate;

    static Pcm bursts(double seconds, unsigned seed, double level = 1) {
        std::mt19937 rng(seed);
        std::uniform_real_distribution<double> u(0, 1);
        std::normal_distribution<double> n(0, 1);
        Pcm out(size_t(seconds * kRate), 0.f);
        for (double t = 0.1 * u(rng); t < seconds;) {
            const double len = 0.05 + 0.25 * u(rng), amp = level * (0.05 + 0.25 * u(rng));
            for (size_t i = size_t(t * kRate); i < std::min(out.size(), size_t((t + len) * kRate)); ++i)
                out[i] = float(amp * n(rng));
            t += len + 0.02 + 0.13 * u(rng);
        }
        return out;
    }
    static Pcm cat(std::initializer_list<const Pcm*> parts) {
        Pcm out;
        for (const Pcm* p : parts) out.insert(out.end(), p->begin(), p->end());
        return out;
    }
    static Pcm slice(const Pcm& v, double from, double len) {
        return Pcm(v.begin() + long(from * kRate), v.begin() + long((from + len) * kRate));
    }
    static Pcm hissed(Pcm v, unsigned seed, double level = 0.005) {
        std::mt19937 rng(seed);
        std::normal_distribution<double> n(0, level);
        for (float& s : v) s = float(s + n(rng));
        return v;
    }
    static Pcm otherMaster(Pcm v, unsigned seed) {
        float acc = 0;
        for (float& s : v) { acc += (s - acc) / 3; s = acc; }
        std::mt19937 rng(seed);
        std::normal_distribution<double> n(0, 0.02);
        for (float& s : v) s = float(s + n(rng));
        return v;
    }
    static Pcm beats(double seconds, unsigned seed, double melody = 0.2, bool fresh = false) {
        std::mt19937 rng(seed), drum(7);
        std::normal_distribution<double> n(0, 1);
        std::uniform_real_distribution<double> u(0, 1);
        Pcm out(size_t(seconds * kRate), 0.f), hit(size_t(0.08 * kRate));
        for (double t = 0; t < seconds; t += 0.5) {
            if (fresh || t == 0)
                for (size_t i = 0; i < hit.size(); ++i) hit[i] = float(0.3 * n(fresh ? rng : drum) * std::exp(-double(i) / 400));
            for (size_t i = 0; i < hit.size() && size_t(t * kRate) + i < out.size(); ++i) out[size_t(t * kRate) + i] += hit[i];
        }
        for (double t = 0.1 * u(rng); t < seconds;) {
            const double len = 0.05 + 0.25 * u(rng), amp = melody * (0.2 + 0.8 * u(rng));
            for (size_t i = size_t(t * kRate); i < std::min(out.size(), size_t((t + len) * kRate)); ++i) out[i] += float(amp * n(rng));
            t += len + 0.05 + 0.3 * u(rng);
        }
        return out;
    }
    struct Part { char name; double at, len; };
    static double wrongSeconds(const std::vector<SyncSegment>& segs, const std::vector<Part>& song,
                               const std::vector<Part>& video) {
        constexpr double edge = 0.15, step = 0.05;
        double wrong = 0;
        for (const SyncSegment& s : segs)
            for (double t = s.from; t < s.to; t += step) {
                const auto in = [](const std::vector<Part>& ps, double x) -> const Part* {
                    for (const Part& p : ps) if (x >= p.at && x < p.at + p.len) return &p;
                    return nullptr;
                };
                const Part* sp = in(song, t);
                if (!sp || t - sp->at < edge || sp->at + sp->len - t < edge) continue;
                const double v = s.videoAt + (t - s.from);
                const Part* vp = in(video, v);
                if (!vp || vp->name != sp->name || std::abs((v - vp->at) - (t - sp->at)) > edge) wrong += step;
            }
        return wrong;
    }
    static QString show(const std::vector<SyncSegment>& segs) {
        QStringList out;
        for (const auto& s : segs) out << QStringLiteral("{%1,%2,%3}").arg(s.from).arg(s.to).arg(s.videoAt);
        return out.join(' ');
    }
    static SyncMap map(const char* json) {
        return SyncMap::fromJson(QJsonDocument::fromJson(json).array());
    }
    static void same(const SyncMap& m, const char* json) {
        QCOMPARE(QJsonDocument(m.toJson()).toJson(QJsonDocument::Compact),
                 QJsonDocument(QJsonDocument::fromJson(json).array()).toJson(QJsonDocument::Compact));
    }

private slots:

    void singleMapsEveryTime() {
        const SyncMap m = SyncMap::single(1.25);
        QVERIFY(!m.empty());
        for (double t : {0.0, 37.5, 100000.0}) QCOMPARE(*m.videoAt(t), t + 1.25);
        QVERIFY(!m.nextCut(0));
    }

    void videoAtInAGapIsNone() {
        const SyncMap m = map(R"([{"from":10,"to":70,"videoAt":30},{"from":80,"to":150,"videoAt":100}])");
        QVERIFY(!m.videoAt(5));
        QVERIFY(!m.videoAt(75));
        QVERIFY(!m.videoAt(150));
        QVERIFY(!m.videoAt(200));
        QCOMPARE(*m.videoAt(40), 60.0);
        QVERIFY(SyncMap().empty());
        QVERIFY(!SyncMap().videoAt(1));
    }

    void theStartIsInsideAndTheEndIsNot() {
        const SyncMap m = map(R"([{"from":10,"to":70,"videoAt":30},{"from":70,"to":90,"videoAt":200}])");
        QCOMPARE(*m.videoAt(10), 30.0);
        QCOMPARE(*m.videoAt(70), 200.0);
        QVERIFY(!m.videoAt(90));
        QVERIFY(!m.videoAt(9.999));
    }

    void anOpenSegmentRunsToTheEnd() {
        const SyncMap m = map(R"([{"from":5,"to":0,"videoAt":2}])");
        QCOMPARE(*m.videoAt(5), 2.0);
        QCOMPARE(*m.videoAt(5000), 4997.0);
        QVERIFY(!m.videoAt(4));
        QCOMPARE(*map(R"([{"from":5,"to":5,"videoAt":2}])").videoAt(500), 497.0);
    }

    void shiftedMovesTheSoundSide() {
        const SyncMap m = map(R"([{"from":10,"to":70,"videoAt":30},{"from":80,"to":0,"videoAt":100}])").shifted(1.5);
        same(m, R"([{"from":11.5,"to":71.5,"videoAt":30},{"from":81.5,"to":1.5,"videoAt":100}])");
        QCOMPARE(*m.videoAt(11.5), 30.0);
        QVERIFY(!m.videoAt(11));
        QCOMPARE(*m.videoAt(1000), 100 + 1000 - 81.5);
    }

    void nextCutFindsTheJumpAndTheGapsEnd() {
        const SyncMap m = map(R"([{"from":0,"to":60,"videoAt":20},{"from":60,"to":120,"videoAt":110},
                                  {"from":120,"to":130,"videoAt":170},{"from":140,"to":150,"videoAt":180}])");
        auto c = m.nextCut(10);
        QVERIFY(c);
        QCOMPARE(c->at, 60.0);
        QCOMPARE(c->videoAt, 110.0);
        c = m.nextCut(60);
        QVERIFY(c);
        QCOMPARE(c->at, 140.0);
        QCOMPARE(c->videoAt, 180.0);
        QVERIFY(!m.nextCut(140));
        const auto g = map(R"([{"from":20,"to":60,"videoAt":0}])").nextCut(0);
        QVERIFY(g);
        QCOMPARE(g->at, 20.0);
    }

    void nextCoveredFromSkipsAGap() {
        const SyncMap m = map(R"([{"from":10,"to":70,"videoAt":30},{"from":80,"to":0,"videoAt":100}])");
        QCOMPARE(*m.nextCoveredFrom(0), 10.0);
        QCOMPARE(*m.nextCoveredFrom(40), 40.0);
        QCOMPARE(*m.nextCoveredFrom(70), 80.0);
        QCOMPARE(*m.nextCoveredFrom(9000), 9000.0);
        QVERIFY(!map(R"([{"from":10,"to":70,"videoAt":30}])").nextCoveredFrom(70));
    }

    static QString extrasOf(const SyncMap& m) {
        QStringList out;
        for (const SyncMap::Extra& e : m.extras(3)) out << QStringLiteral("%1:%2-%3").arg(e.at).arg(e.from).arg(e.to);
        return out.join(' ');
    }

    void anIntroASkitAndAnOutroAreExtras() {
        QCOMPARE(extrasOf(map(R"([{"from":0,"to":60,"videoAt":20},{"from":60,"to":180,"videoAt":90}])")),
                 QString("0:0-20 60:80-90 180:210--1"));
        QCOMPARE(extrasOf(map(R"([{"from":0,"to":60,"videoAt":0},{"from":70,"to":100,"videoAt":80}])")),
                 QString("70:60-80 100:110--1"));
    }

    void shortJumpsBackwardJumpsAndShownTimeAreNoExtras() {
        QCOMPARE(extrasOf(map(R"([{"from":0,"to":60,"videoAt":1},{"from":60,"to":120,"videoAt":62}])")), QString("120:122--1"));
        QCOMPARE(extrasOf(map(R"([{"from":0,"to":60,"videoAt":30},{"from":60,"to":120,"videoAt":0}])")), QString("120:90--1"));
    }

    void anOpenSegmentHasNoOutro() {
        QCOMPARE(extrasOf(SyncMap::single(0.5)), QString());
        QCOMPARE(extrasOf(SyncMap::single(12)), QString("0:0-12"));
        QCOMPARE(extrasOf(SyncMap()), QString());
    }

    void jsonRoundTrip() {
        const char* json = R"([{"from":0,"to":60,"videoAt":20,"score":0.8},{"from":60,"to":0,"videoAt":110,"user":true}])";
        const SyncMap m = map(json);
        QCOMPARE(m.toJson(), QJsonDocument::fromJson(json).array());
        QCOMPARE(m.segments()[0].score, 0.8);
        QVERIFY(m.segments()[1].user);
        QCOMPARE(SyncMap::fromJson(m.toJson()).toJson(), m.toJson());
    }

    void aStoredScoreOfNothingIsKept() {
        same(map(R"([{"from":0,"to":60,"videoAt":20,"score":0}])"), R"([{"from":0,"to":60,"videoAt":20,"score":0}])");
        same(map(R"([{"from":0,"to":60,"videoAt":20}])"), R"([{"from":0,"to":60,"videoAt":20}])");
    }

    void nonFiniteSegmentsAreDropped() {
        const double nan = qQNaN(), inf = qInf();
        QJsonArray a;
        a.append(QJsonObject{{"from", nan}, {"to", 10}, {"videoAt", 0}});
        a.append(QJsonObject{{"from", 0}, {"to", inf}, {"videoAt", 0}});
        a.append(QJsonObject{{"from", 0}, {"to", 10}, {"videoAt", -inf}});
        a.append(QJsonObject{{"from", 20}, {"to", 30}, {"videoAt", 5}, {"score", nan}});
        same(SyncMap::fromJson(a), R"([{"from":20,"to":30,"videoAt":5}])");
        const SyncMap m(std::vector<SyncSegment>{{nan, 10, 0}, {0, inf, 0}, {40, 50, 1}});
        same(m, R"([{"from":40,"to":50,"videoAt":1}])");
    }

    void aMigratedFileLinkIsOneOpenSegment() {
        same(map(R"([{"from":0,"to":0,"videoAt":0.25}])"), R"([{"from":0,"to":0,"videoAt":0.25}])");
    }

    void overlapsAreClippedAndOrderRestored() {
        same(map(R"([{"from":50,"to":120,"videoAt":80,"score":0.9},{"from":0,"to":60,"videoAt":20,"user":true},
                     {"from":100,"to":110,"videoAt":5},{"from":0,"to":1},"x",null,{"from":"a","to":1,"videoAt":0}])"),
             R"([{"from":0,"to":60,"videoAt":20,"user":true},{"from":60,"to":120,"videoAt":90,"score":0.9}])");
        QVERIFY(map("[]").empty());
        same(map(R"([{"from":0,"to":60,"videoAt":0},{"from":50,"to":60,"videoAt":9}])"),
             R"([{"from":0,"to":60,"videoAt":0}])");
    }

    void theClosedSegmentWinsOverAnOpenOneFromTheSameTime() {
        const char* both = R"([{"from":0,"to":60,"videoAt":10},{"from":60,"to":0,"videoAt":65}])";
        same(map(R"([{"from":0,"to":0,"videoAt":5},{"from":0,"to":60,"videoAt":10}])"), both);
        same(map(R"([{"from":0,"to":60,"videoAt":10},{"from":0,"to":0,"videoAt":5}])"), both);
    }

    void theUsersSegmentsWinOverlaps() {
        same(map(R"([{"from":0,"to":100,"videoAt":0,"score":0.9},{"from":30,"to":50,"videoAt":200,"user":true}])"),
             R"([{"from":0,"to":30,"videoAt":0,"score":0.9},{"from":30,"to":50,"videoAt":200,"user":true},
                 {"from":50,"to":100,"videoAt":50,"score":0.9}])");
        same(map(R"([{"from":0,"to":0,"videoAt":3},{"from":40,"to":90,"videoAt":70,"user":true}])"),
             R"([{"from":0,"to":40,"videoAt":3},{"from":40,"to":90,"videoAt":70,"user":true}])");
        const SyncMap m = map(R"([{"from":0,"to":10,"videoAt":0,"user":"yes","score":7}])");
        QVERIFY(!m.segments()[0].user);
        QCOMPARE(m.segments()[0].score, 0.0);
    }

    void aWholeVideoIsOneSegment() {
        const Pcm song = bursts(90, 1), lead = bursts(3, 2);
        const auto r = avsync::buildMap(song, hissed(cat({&lead, &song}), 3));
        QVERIFY2(r.error.empty(), r.error.c_str());
        QVERIFY2(r.segments.size() == 1, qPrintable(show(r.segments)));
        QVERIFY2(std::abs(r.segments[0].from) < 0.02 && std::abs(r.segments[0].to - 90) < 0.02
                     && std::abs(r.segments[0].videoAt - 3) < 0.02, qPrintable(show(r.segments)));
        QVERIFY(r.coverage > 0.99);
        QVERIFY(!r.unmatchedFrom.has_value());
    }

    void aMapThatStopsEarlySaysWhere() {
        const Pcm a = bursts(60, 21), d = bursts(60, 22), x = bursts(10, 23), z = bursts(60, 24);
        Pcm song = cat({&a, &d});
        song.resize(140 * kRate, 0.f);
        const auto r = avsync::buildMap(song, hissed(cat({&x, &a, &z}), 25));
        QVERIFY2(r.error.empty() && r.segments.size() == 1, qPrintable(show(r.segments) + " " + r.error.c_str()));
        QVERIFY2(std::abs(r.segments[0].to - 60) < 0.1, qPrintable(show(r.segments)));
        QVERIFY2(r.unmatchedFrom.has_value(), "a minute of sound past the map, and no note");
        QVERIFY2(r.unmatchedFrom == r.segments[0].to, qPrintable(QString::number(*r.unmatchedFrom)));
    }

    void aFadeOutUnderTheBarRunsToTheEnd() {
        const Pcm a = bursts(60, 26), x = bursts(7, 27);
        Pcm fade = bursts(8, 28);
        for (size_t i = 0; i < fade.size(); ++i) fade[i] = float(fade[i] * (1 - double(i) / fade.size()));
        const Pcm song = cat({&a, &fade});
        const auto r = avsync::buildMap(song, otherMaster(cat({&x, &song}), 29));
        QVERIFY2(r.error.empty() && r.segments.size() == 1, qPrintable(show(r.segments) + " " + r.error.c_str()));
        QVERIFY2(std::abs(r.segments[0].to - 68) < 0.02, qPrintable(show(r.segments)));
        QVERIFY2(!r.unmatchedFrom.has_value(), qPrintable(QString::number(r.unmatchedFrom.value_or(-1))));
    }

    void aLeadingSilenceRunsFromTheStart() {
        const Pcm a = bursts(60, 301), x = bursts(10, 302);
        Pcm song(size_t(1.5 * kRate), 0.f);
        song.insert(song.end(), a.begin(), a.end());
        const auto r = avsync::buildMap(song, hissed(cat({&x, &song}), 303));
        QVERIFY2(r.error.empty() && r.segments.size() == 1, qPrintable(show(r.segments) + " " + r.error.c_str()));
        QVERIFY2(std::abs(r.segments[0].from) < 0.02 && std::abs(r.segments[0].videoAt - 10) < 0.02,
                 qPrintable(show(r.segments)));
    }

    void aFadeInRunsFromTheStart() {
        const Pcm a = bursts(60, 304), x = bursts(7, 305);
        Pcm fade = bursts(6, 306);
        for (size_t i = 0; i < fade.size(); ++i) fade[i] = float(fade[i] * double(i) / fade.size() * 0.3);
        const Pcm song = cat({&fade, &a});
        const auto r = avsync::buildMap(song, otherMaster(cat({&x, &song}), 307));
        QVERIFY2(r.error.empty() && r.segments.size() == 1, qPrintable(show(r.segments) + " " + r.error.c_str()));
        QVERIFY2(std::abs(r.segments[0].from) < 0.02 && std::abs(r.segments[0].videoAt - 7) < 0.02,
                 qPrintable(show(r.segments)));
    }

    void aSongPartTheVideoLacksStaysAGap() {
        const Pcm z = bursts(30, 308), a = bursts(60, 309), x = bursts(10, 310);
        const auto r = avsync::buildMap(cat({&z, &a}), hissed(cat({&x, &a}), 311));
        QVERIFY2(r.error.empty() && r.segments.size() == 1, qPrintable(show(r.segments) + " " + r.error.c_str()));
        QVERIFY2(std::abs(r.segments[0].from - 30) < 0.1 && std::abs(r.segments[0].videoAt - 10) < 0.1,
                 qPrintable(show(r.segments)));
    }

    void anEdgeStopsAtTheVideosEnd() {
        const Pcm a = bursts(60, 312), x = bursts(10, 313);
        Pcm song = a;
        song.resize(size_t(64 * kRate), 0.f);
        const Pcm head = slice(a, 0, 58);
        const auto r = avsync::buildMap(song, hissed(cat({&x, &head}), 314));
        QVERIFY2(r.error.empty() && r.segments.size() == 1, qPrintable(show(r.segments) + " " + r.error.c_str()));
        QVERIFY2(std::abs(r.segments[0].to - 58) < 0.02, qPrintable(show(r.segments)));
    }

    void aSilentTailIsNoUnmatchedTail() {
        const Pcm a = bursts(60, 210), x = bursts(10, 211);
        Pcm song = a;
        song.resize(80 * kRate, 0.f);
        const auto r = avsync::buildMap(song, hissed(cat({&x, &a}), 212));
        QVERIFY2(r.error.empty() && r.segments.size() == 1 && std::abs(r.segments[0].to - 60) < 0.1,
                 qPrintable(show(r.segments) + " " + r.error.c_str()));
        QVERIFY2(!r.unmatchedFrom.has_value(), qPrintable(QString::number(r.unmatchedFrom.value_or(-1))));
    }

    void aSkitAndAnIntroMapToTwoSegmentsAndAGap() {
        const Pcm a = bursts(60, 11), b = bursts(60, 12), c = bursts(30, 13), x = bursts(20, 14), y = bursts(30, 15);
        const auto r = avsync::buildMap(cat({&a, &b, &c}), hissed(cat({&x, &a, &y, &b}), 16));
        QVERIFY2(r.error.empty(), r.error.c_str());
        const QString got = show(r.segments);
        QVERIFY2(r.segments.size() == 2, qPrintable(got));
        const double want[2][3] = {{0, 60, 20}, {60, 120, 110}};
        for (int i = 0; i < 2; ++i) {
            QVERIFY2(std::abs(r.segments[size_t(i)].from - want[i][0]) <= 0.1, qPrintable(got));
            QVERIFY2(std::abs(r.segments[size_t(i)].to - want[i][1]) <= 0.1, qPrintable(got));
            QVERIFY2(std::abs(r.segments[size_t(i)].videoAt - want[i][2]) <= 0.1, qPrintable(got));
        }
        QVERIFY2(std::abs(r.coverage - 0.8) < 0.01, qPrintable(QString::number(r.coverage)));
    }

    void anotherMixMapsNothing() {
        const auto r = avsync::buildMap(bursts(120, 21), bursts(150, 22));
        QVERIFY2(r.segments.empty(), qPrintable(show(r.segments)));
        QCOMPARE(r.coverage, 0.0);
        QVERIFY(!r.error.empty());
    }

    void oneAgreeingWindowIsNoSegment() {
        const Pcm song = bursts(90, 31);
        Pcm video = bursts(120, 32);
        const Pcm once = slice(song, 22, 6);
        std::copy(once.begin(), once.end(), video.begin() + 50 * kRate);
        const auto r = avsync::buildMap(song, video);
        QVERIFY2(r.segments.empty(), qPrintable(show(r.segments)));
        QVERIFY(!r.error.empty());
    }

    void aSmallMatchIsAnError() {
        const Pcm a = bursts(30, 41), d = bursts(120, 42), x = bursts(10, 43), z = bursts(60, 44);
        const auto r = avsync::buildMap(cat({&a, &d}), hissed(cat({&x, &a, &z}), 45));
        QVERIFY2(r.segments.empty(), qPrintable(show(r.segments)));
        QCOMPARE(r.error, std::string("low coverage"));
        QVERIFY2(std::abs(r.coverage - 0.2) < 0.02, qPrintable(QString::number(r.coverage)));
    }

    void aSectionShownTwiceIsAmbiguous() {
        const Pcm a = bursts(40, 51), x = bursts(10, 52), y = bursts(10, 53);
        const auto r = avsync::buildMap(a, hissed(cat({&x, &a, &y, &a}), 54));
        QVERIFY2(r.segments.empty(), qPrintable(show(r.segments)));
        QVERIFY(!r.error.empty());
    }

    void aSharedBeatLoopShowsNoOtherPart() {
        const Pcm a = beats(40, 51), b = beats(30, 54), c = beats(30, 55), x = beats(10, 52);
        const auto r = avsync::buildMap(cat({&a, &b, &a, &c}), cat({&x, &a, &b, &c}));
        const double wrong = wrongSeconds(r.segments, {{'A', 0, 40}, {'B', 40, 30}, {'A', 70, 40}, {'C', 110, 30}},
                                          {{'X', 0, 10}, {'A', 10, 40}, {'B', 50, 30}, {'C', 80, 30}});
        QVERIFY2(wrong <= 0.2, qPrintable(QStringLiteral("%1 s wrong: %2").arg(wrong).arg(show(r.segments))));
    }

    void aSectionShownTwiceOverABeatIsAmbiguous() {
        for (double melody : {0.01, 0.02, 0.03, 0.05, 0.1, 0.2}) {
            const Pcm a = beats(40, 51, melody, true), x = beats(10, 52, melody, true), y = beats(10, 53, melody, true);
            Pcm again = a;
            for (size_t i = 0; i < again.size(); ++i) again[i] += float(0.03 * std::sin(2 * M_PI * 50 * double(i) / kRate));
            const auto r = avsync::buildMap(a, cat({&x, &a, &y, &again}));
            QVERIFY2(r.segments.empty(), qPrintable(QStringLiteral("melody %1: %2").arg(melody).arg(show(r.segments))));
            QVERIFY(!r.error.empty());
        }
    }

    void aCoincidenceBesideAMatchIsNoSegment() {
        const Pcm a = bursts(60, 71), d = bursts(90, 72), x = bursts(10, 73);
        Pcm z = bursts(60, 74);
        const Pcm once = slice(d, 42, 6);
        std::copy(once.begin(), once.end(), z.begin() + 30 * kRate);
        const auto r = avsync::buildMap(cat({&a, &d}), hissed(cat({&x, &a, &z}), 75));
        QVERIFY2(r.segments.size() == 1, qPrintable(show(r.segments)));
        QVERIFY2(std::abs(r.segments[0].from) < 0.1 && std::abs(r.segments[0].to - 60) <= 0.1
                     && std::abs(r.segments[0].videoAt - 10) < 0.02, qPrintable(show(r.segments)));
    }

    void halfASecondMoreIsACut() {
        const Pcm a = bursts(40, 81), b = bursts(40, 82), x = bursts(10, 83), gap = bursts(0.5, 84);
        const auto r = avsync::buildMap(cat({&a, &b}), hissed(cat({&x, &a, &gap, &b}), 85));
        const double wrong = wrongSeconds(r.segments, {{'A', 0, 40}, {'B', 40, 40}},
                                          {{'X', 0, 10}, {'A', 10, 40}, {'G', 50, 0.5}, {'B', 50.5, 40}});
        QVERIFY2(r.segments.size() == 2 && wrong <= 0.1, qPrintable(QStringLiteral("%1 s wrong: %2").arg(wrong).arg(show(r.segments))));
    }

    void aRepeatedPhraseStaysInItsSegment() {
        Pcm a = bursts(70, 91);
        std::copy(a.begin() + 22 * kRate, a.begin() + 28 * kRate, a.begin() + 32 * kRate);
        const Pcm x = bursts(10, 92);
        const auto r = avsync::buildMap(a, hissed(cat({&x, &a}), 93));
        QVERIFY2(r.segments.size() == 1 && std::abs(r.segments[0].from) < 0.1 && std::abs(r.segments[0].to - 70) < 0.1
                     && std::abs(r.segments[0].videoAt - 10) < 0.02, qPrintable(show(r.segments)));
    }

    void otherContentOfTheSameLengthIsNotJoinedAcross() {
        const Pcm a = bursts(40, 101), b = bursts(30, 102), c = bursts(40, 103);
        const Pcm x = bursts(10, 104), other = bursts(30, 105);
        const auto r = avsync::buildMap(cat({&a, &b, &c}), hissed(cat({&x, &a, &other, &c}), 106));
        QVERIFY2(r.segments.size() == 2, qPrintable(show(r.segments)));
        QVERIFY2(std::abs(r.segments[0].from) < 0.1 && std::abs(r.segments[0].to - 40) < 0.1
                     && std::abs(r.segments[0].videoAt - 10) < 0.02, qPrintable(show(r.segments)));
        QVERIFY2(std::abs(r.segments[1].from - 70) < 0.1 && std::abs(r.segments[1].videoAt - 80) < 0.1,
                 qPrintable(show(r.segments)));
    }

    void aQuietPassageOfAnotherMasterIsOneSegment() {
        const Pcm a = bursts(60, 11), hush = bursts(14, 12, 0.12), b = bursts(60, 13), x = bursts(7, 14);
        const Pcm song = cat({&a, &hush, &b});
        const auto r = avsync::buildMap(song, otherMaster(cat({&x, &song}), 15));
        QVERIFY2(r.error.empty(), r.error.c_str());
        const QString got = show(r.segments);
        QVERIFY2(r.segments.size() == 1, qPrintable(got));
        QVERIFY2(std::abs(r.segments[0].from) < 0.1 && std::abs(r.segments[0].to - 134) < 0.1
                     && std::abs(r.segments[0].videoAt - 7) < 0.02, qPrintable(got));
    }

    void aSkitInsideTheQuietPassageIsACut() {
        const Pcm a = bursts(60, 11), hush = bursts(14, 12, 0.12), b = bursts(60, 13), x = bursts(7, 14), skit = bursts(4, 16);
        const Pcm first = slice(hush, 0, 7), second = slice(hush, 7, 7);
        const auto r = avsync::buildMap(cat({&a, &hush, &b}), otherMaster(cat({&x, &a, &first, &skit, &second, &b}), 15));
        QVERIFY2(r.error.empty(), r.error.c_str());
        const QString got = show(r.segments);
        QVERIFY2(r.segments.size() == 2, qPrintable(got));
        QVERIFY2(std::abs(r.segments[0].videoAt - r.segments[0].from - 7) < 0.1 && r.segments[0].to > 60 && r.segments[0].to <= 68,
                 qPrintable(got));
        QVERIFY2(std::abs(r.segments[1].videoAt - r.segments[1].from - 11) < 0.1 && r.segments[1].from >= 70
                     && r.segments[1].from < 76 && std::abs(r.segments[1].to - 134) < 0.1, qPrintable(got));
    }

    void buildMapBench() {
        const Pcm a = bursts(80, 61), b = bursts(80, 62), c = bursts(80, 63);
        const Pcm x = bursts(20, 64), y = bursts(25, 65), z = bursts(15, 66);
        const Pcm song = cat({&a, &b, &c}), video = hissed(cat({&x, &a, &y, &b, &z, &c}), 67);
        avsync::MapResult r;
        QElapsedTimer t;
        t.start();
        r = avsync::buildMap(song, video);
        const qint64 ms = t.elapsed();
        qInfo("buildMap: %lld ms", ms);
        QVERIFY2(r.segments.size() == 3, qPrintable(show(r.segments)));
        QVERIFY2(ms <= 3000, qPrintable(QString::number(ms)));
        if (ms > 1500) qWarning("buildMap over its 1.5 s budget: %lld ms", ms);
        QBENCHMARK { r = avsync::buildMap(song, video); }
    }
};

QTEST_GUILESS_MAIN(TstSyncMap)
#include "tst_syncmap.moc"
