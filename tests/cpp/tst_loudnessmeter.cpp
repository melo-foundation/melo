#include <QtTest>
#include <chrono>
#include <cmath>
#include <vector>
#include "LoudnessMeter.h"

class TestLoudnessMeter : public QObject {
    Q_OBJECT

    static void sine(LoudnessMeter& m, double dbfs, double seconds, double& phase) {
        const double amp = std::pow(10.0, dbfs / 20), step = 2 * M_PI * 1000 / m.rate();
        const size_t total = size_t(std::lround(seconds * m.rate()));
        std::vector<float> buf(1024 * 2);
        for (size_t at = 0; at < total; at += 1024) {
            const size_t n = std::min<size_t>(1024, total - at);
            for (size_t i = 0; i < n; ++i) {
                buf[i * 2] = buf[i * 2 + 1] = float(amp * std::sin(phase));
                phase += step;
            }
            m.add(buf.data(), n);
        }
    }
    static QString lufs(double v) { return QString::number(v, 'f', 3) + " LUFS"; }

private slots:
    void theFiltersAreTheStandardsAt48k() {
        const LoudnessMeter::Biquad s = LoudnessMeter::shelf(48000), h = LoudnessMeter::highPass(48000);
        const LoudnessMeter::Biquad stdShelf{1.53512485958697, -2.69169618940638, 1.19839281085285,
                                             -1.69065929318241, 0.73248077421585};
        const LoudnessMeter::Biquad stdPass{1.0, -2.0, 1.0, -1.99004745483398, 0.99007225036621};
        for (int i = 0; i < 5; ++i) {
            QVERIFY2(std::abs(s[size_t(i)] - stdShelf[size_t(i)]) < 1e-8, qPrintable(QString::number(s[size_t(i)], 'g', 15)));
            QVERIFY2(std::abs(h[size_t(i)] - stdPass[size_t(i)]) < 1e-8, qPrintable(QString::number(h[size_t(i)], 'g', 15)));
        }
    }

    void ebu3341Case1_data() {
        QTest::addColumn<int>("rate");
        QTest::newRow("44.1k") << 44100;
        QTest::newRow("48k") << 48000;
        QTest::newRow("96k") << 96000;
    }
    void ebu3341Case1() {
        QFETCH(int, rate);
        LoudnessMeter m(rate, 2);
        double phase = 0;
        sine(m, -23, 20, phase);
        QVERIFY2(std::abs(m.integrated() + 23) <= 0.1, qPrintable(lufs(m.integrated())));
        QCOMPARE(m.seconds(), 20.0);
    }

    void ebu3341Case2_data() { ebu3341Case1_data(); }
    void ebu3341Case2() {
        QFETCH(int, rate);
        LoudnessMeter m(rate, 2);
        double phase = 0;
        sine(m, -33, 20, phase);
        QVERIFY2(std::abs(m.integrated() + 33) <= 0.1, qPrintable(lufs(m.integrated())));
    }

    void ebu3341Case3_data() { ebu3341Case1_data(); }
    void ebu3341Case3() {
        QFETCH(int, rate);
        LoudnessMeter m(rate, 2);
        double phase = 0;
        sine(m, -36, 10, phase);
        sine(m, -23, 60, phase);
        sine(m, -36, 10, phase);
        QVERIFY2(std::abs(m.integrated() + 23) <= 0.1, qPrintable(lufs(m.integrated())));
    }

    void ebu3341Case4_data() { ebu3341Case1_data(); }
    void ebu3341Case4() {
        QFETCH(int, rate);
        LoudnessMeter m(rate, 2);
        double phase = 0;
        for (const auto& [db, s] : {std::pair{-72.0, 10.0}, {-36.0, 10.0}, {-23.0, 60.0}, {-36.0, 10.0}, {-72.0, 10.0}})
            sine(m, db, s, phase);
        QVERIFY2(std::abs(m.integrated() + 23) <= 0.1, qPrintable(lufs(m.integrated())));
    }

    void peakOfASquare() {
        LoudnessMeter m(48000, 2);
        std::vector<float> buf(48000 * 2);
        for (size_t i = 0; i < 48000; ++i) buf[i * 2] = buf[i * 2 + 1] = (i / 24) % 2 ? 0.5f : -0.5f;
        m.add(buf.data(), 48000);
        QCOMPARE(m.samplePeak(), 0.5);
        QVERIFY(std::isfinite(m.integrated()));
    }

    void monoReadsAsDualMono() {
        LoudnessMeter mono(48000, 1), stereo(48000, 2);
        std::vector<float> one(48000 * 5), two(48000 * 5 * 2);
        for (size_t i = 0; i < one.size(); ++i) one[i] = two[i * 2] = two[i * 2 + 1] = float(0.1 * std::sin(2 * M_PI * 1000 * i / 48000.0));
        mono.add(one.data(), one.size());
        stereo.add(two.data(), one.size());
        QVERIFY2(std::abs(mono.integrated() - stereo.integrated()) < 0.01,
                 qPrintable(lufs(mono.integrated()) + " against " + lufs(stereo.integrated())));
    }

    void silenceIsNan() {
        LoudnessMeter m(48000, 2);
        std::vector<float> buf(4800 * 2, 0.0f);
        for (int i = 0; i < 50; ++i) m.add(buf.data(), 4800);
        QVERIFY(std::isnan(m.integrated()));
        QCOMPARE(m.samplePeak(), 0.0);
        QCOMPARE(m.seconds(), 5.0);
    }

    void lessThanABlockIsNan() {
        LoudnessMeter m(48000, 2);
        double phase = 0;
        sine(m, -23, 0.39, phase);
        QVERIFY(std::isnan(m.integrated()));
    }

    void resetForgetsEverything() {
        LoudnessMeter m(48000, 2), fresh(48000, 2);
        double a = 0, b = 0;
        sine(m, -6, 3.05, a);
        m.reset();
        sine(m, -33, 5, b);
        double c = 0;
        sine(fresh, -33, 5, c);
        QCOMPARE(m.integrated(), fresh.integrated());
        QCOMPARE(m.samplePeak(), fresh.samplePeak());
        QCOMPARE(m.seconds(), 5.0);
    }

    void buffersSplitAnywhereMeasureTheSame() {
        std::vector<float> pcm(48000 * 3 * 2);
        for (size_t i = 0; i < pcm.size() / 2; ++i)
            pcm[i * 2] = pcm[i * 2 + 1] = float(0.3 * std::sin(i * 0.05) * std::sin(i * 0.0003));
        LoudnessMeter whole(48000, 2), split(48000, 2);
        whole.add(pcm.data(), pcm.size() / 2);
        size_t at = 0;
        for (size_t n = 1; at < pcm.size() / 2; n = n * 7 % 3001 + 1) {
            const size_t take = std::min(n, pcm.size() / 2 - at);
            split.add(pcm.data() + at * 2, take);
            at += take;
        }
        QCOMPARE(split.integrated(), whole.integrated());
    }

    void costOf96kStereo() {
        LoudnessMeter m(96000, 2);
        std::vector<float> buf(1024 * 2);
        for (size_t i = 0; i < 1024; ++i) buf[i * 2] = buf[i * 2 + 1] = float(0.1 * std::sin(i * 0.07));
        const size_t buffers = size_t(96000) * 60 / 1024;
        const auto t0 = std::chrono::steady_clock::now();
        for (size_t i = 0; i < buffers; ++i) m.add(buf.data(), 1024);
        const double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
        qInfo("96 kHz stereo: %.3f ms of CPU per second of audio", ms / m.seconds());
        QVERIFY(std::isfinite(m.integrated()));
    }
};

QTEST_GUILESS_MAIN(TestLoudnessMeter)
#include "tst_loudnessmeter.moc"
