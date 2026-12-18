#include <QtTest>
#include <QFile>
#include <QTemporaryDir>
#include <cmath>
#include <cstring>
#include <string>
#include <vector>

#include "PcmHead.h"

class TstPcmHead : public QObject {
    Q_OBJECT
    QTemporaryDir dir_;

    static void sine(PcmHead& h, int rate, int channels, double seconds, double from = 0) {
        const size_t total = size_t(seconds * rate);
        std::vector<float> buf;
        for (size_t at = 0; at < total; at += 1024) {
            const size_t n = std::min<size_t>(1024, total - at);
            buf.assign(n * size_t(channels), 0.f);
            for (size_t i = 0; i < n; ++i)
                for (int c = 0; c < channels; ++c)
                    buf[i * size_t(channels) + size_t(c)] = float(0.5 * std::sin(2 * M_PI * 1000.0 * double(at + i) / rate));
            h.push(buf.data(), n, rate, channels, from + double(at) / rate);
        }
    }
    struct Wav { quint32 riff = 0, rate = 0, data = 0; quint16 format = 0, channels = 0, bits = 0; std::vector<qint16> s; };
    static Wav read(const QString& path) {
        Wav w;
        QFile f(path);
        if (!f.open(QIODevice::ReadOnly)) return w;
        const QByteArray all = f.readAll();
        const std::string b(all.constData(), size_t(all.size()));
        if (b.size() < 44 || b.compare(0, 4, "RIFF") || b.compare(8, 8, "WAVEfmt ") || b.compare(36, 4, "data")) return w;
        const auto u32 = [&b](size_t at) { quint32 v; std::memcpy(&v, b.data() + at, 4); return qFromLittleEndian(v); };
        const auto u16 = [&b](size_t at) { quint16 v; std::memcpy(&v, b.data() + at, 2); return qFromLittleEndian(v); };
        w.riff = u32(4); w.format = u16(20); w.channels = u16(22); w.rate = u32(24); w.bits = u16(34); w.data = u32(40);
        w.s.resize((b.size() - 44) / 2);
        std::memcpy(w.s.data(), b.data() + 44, w.s.size() * 2);
        return w;
    }
    static int crossings(const std::vector<qint16>& s) {
        int n = 0;
        for (size_t i = 1; i < s.size(); ++i) if ((s[i - 1] < 0) != (s[i] < 0)) ++n;
        return n;
    }
    static int peak(const std::vector<qint16>& s) {
        int p = 0;
        for (qint16 v : s) p = std::max(p, std::abs(int(v)));
        return p;
    }
    void checkOneSecond(const QString& path) {
        const Wav w = read(path);
        QCOMPARE(w.format, quint16(1));
        QCOMPARE(w.channels, quint16(1));
        QCOMPARE(w.rate, quint32(48000));
        QCOMPARE(w.bits, quint16(16));
        QCOMPARE(w.data, quint32(96000));
        QCOMPARE(w.riff, quint32(36 + 96000));
        QCOMPARE(w.s.size(), size_t(48000));
        QVERIFY2(std::abs(crossings(w.s) - 2000) <= 4, qPrintable(QString::number(crossings(w.s))));
        QVERIFY2(std::abs(peak(w.s) - 16384) < 800, qPrintable(QString::number(peak(w.s))));
    }

private slots:
    void writesAMonoWavOfTheFirstSeconds() {
        const QString path = dir_.filePath("a.wav");
        PcmHead h(path, 1);
        sine(h, 48000, 2, 2);
        QVERIFY(h.done());
        QVERIFY(!h.abandoned());
        QCOMPARE(h.startedAt(), 0.0);
        checkOneSecond(path);
    }

    void resamplesAndDownmixesToTheFingerprintFormat_data() {
        QTest::addColumn<int>("rate");
        QTest::addColumn<int>("channels");
        QTest::newRow("44.1 kHz stereo") << 44100 << 2;
        QTest::newRow("96 kHz mono") << 96000 << 1;
        QTest::newRow("88.2 kHz stereo") << 88200 << 2;
        QTest::newRow("192 kHz stereo") << 192000 << 2;
    }
    void resamplesAndDownmixesToTheFingerprintFormat() {
        QFETCH(int, rate);
        QFETCH(int, channels);
        const QString path = dir_.filePath(QStringLiteral("r%1-%2.wav").arg(rate).arg(channels));
        PcmHead h(path, 1);
        sine(h, rate, channels, 2);
        QVERIFY(h.done());
        checkOneSecond(path);
    }

    void aSeekAbandons() {
        const QString path = dir_.filePath("seek.wav");
        PcmHead h(path, 10);
        sine(h, 48000, 2, 0.5);
        QVERIFY(QFile::exists(path));
        sine(h, 48000, 2, 0.5, 30);
        QVERIFY(h.abandoned());
        QVERIFY(!h.done());
        QVERIFY(!QFile::exists(path));
        const QString back = dir_.filePath("back.wav");
        PcmHead b(back, 10);
        sine(b, 48000, 2, 2);
        sine(b, 48000, 2, 0.5, 0);
        QVERIFY(b.abandoned());
        QVERIFY(!QFile::exists(back));
    }

    void aLateStartAbandons() {
        const QString path = dir_.filePath("late.wav");
        PcmHead h(path, 10);
        sine(h, 48000, 2, 1, 0.8);
        QVERIFY(h.abandoned());
        QVERIFY(!QFile::exists(path));
        const QString near = dir_.filePath("near.wav");
        PcmHead n(near, 1);
        sine(n, 48000, 2, 2, 0.3);
        QVERIFY(n.done());
    }

    void eosFinishesAShortTrack() {
        const QString path = dir_.filePath("short.wav");
        PcmHead h(path, 120);
        sine(h, 48000, 2, 0.5);
        QVERIFY(!h.done());
        h.finish();
        QVERIFY(h.done());
        const Wav w = read(path);
        QCOMPARE(w.s.size(), size_t(24000));
        QCOMPARE(w.data, quint32(48000));
        const QString none = dir_.filePath("none.wav");
        PcmHead e(none, 120);
        e.finish();
        QVERIFY(e.abandoned());
        QVERIFY(!QFile::exists(none));
    }

    void aStartInsideTheIntroIsHeardFromThere() {
        const QString path = dir_.filePath("intro.wav");
        PcmHead h(path, 1, 5);
        sine(h, 48000, 2, 0.1);
        QVERIFY(!h.settled());
        QVERIFY(!QFile::exists(path));
        h.flushed();
        QVERIFY(!h.settled());
        sine(h, 48000, 2, 2, 5.0);
        QVERIFY(h.done());
        QCOMPARE(h.startedAt(), 5.0);
        checkOneSecond(path);
        const QString seek = dir_.filePath("introseek.wav");
        PcmHead s(seek, 10, 5);
        s.flushed();
        sine(s, 48000, 2, 0.5, 5.0);
        QVERIFY(QFile::exists(seek));
        s.flushed();
        QVERIFY(s.abandoned());
        QVERIFY(!QFile::exists(seek));
        PcmHead far(dir_.filePath("far.wav"), 10, 30);
        QVERIFY(far.abandoned());
        PcmHead late(dir_.filePath("late5.wav"), 10, 5);
        late.flushed();
        sine(late, 48000, 2, 1, 6.0);
        QVERIFY(late.abandoned());
        const QString moved = dir_.filePath("moved.wav");
        PcmHead m(moved, 1);
        m.startFrom(3);
        sine(m, 48000, 2, 0.1);
        QVERIFY(!m.settled());
        m.flushed();
        sine(m, 48000, 2, 2, 3.0);
        QVERIFY(m.done());
        PcmHead m2(dir_.filePath("moved2.wav"), 1);
        m2.startFrom(PcmHead::kLatestStart + 1);
        QVERIFY(m2.abandoned());
    }

    void aSmallStartWaitsForItsSeek() {
        const QString path = dir_.filePath("small.wav");
        PcmHead h(path, 1, 0.3);
        sine(h, 48000, 2, 0.6);
        QVERIFY(!h.settled());
        QVERIFY(!QFile::exists(path));
        h.flushed();
        QVERIFY(!h.settled());
        sine(h, 48000, 2, 2, 0.3);
        QVERIFY(h.done());
        checkOneSecond(path);
    }

    void anUntimedBufferWaits() {
        const QString path = dir_.filePath("untimed.wav");
        PcmHead h(path, 1);
        std::vector<float> silence(1024 * 2, 0.f);
        h.push(silence.data(), 1024, 48000, 2, -1);
        QVERIFY(!h.settled());
        QVERIFY(!QFile::exists(path));
        sine(h, 48000, 2, 2);
        QVERIFY(h.done());
        checkOneSecond(path);
    }

    void aFileThatIsThereIsLeftAlone() {
        const QString path = dir_.filePath("taken.wav");
        {
            QFile f(path);
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write("theirs");
        }
        PcmHead h(path, 1);
        sine(h, 48000, 2, 0.5);
        QVERIFY(h.abandoned());
        QFile f(path);
        QVERIFY(f.open(QIODevice::ReadOnly));
        QCOMPARE(f.readAll(), QByteArray("theirs"));
    }

    void anUnfinishedHeadDeletesItsFile() {
        const QString path = dir_.filePath("gone.wav");
        {
            PcmHead h(path, 10);
            sine(h, 48000, 2, 0.5);
            QVERIFY(QFile::exists(path));
        }
        QVERIFY(!QFile::exists(path));
        const QString kept = dir_.filePath("kept.wav");
        {
            PcmHead h(kept, 0.5);
            sine(h, 48000, 2, 1);
            QVERIFY(h.done());
            h.abandon();
        }
        QVERIFY(QFile::exists(kept));
    }
};

QTEST_GUILESS_MAIN(TstPcmHead)
#include "tst_pcmhead.moc"
