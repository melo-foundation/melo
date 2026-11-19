#include <QtTest>
#include <vector>
#include "TsContinuity.h"

// Two HLS segments as some remuxers write them: each ends with payload-less
// packets that still advance the counter, and the next starts again at 0.
class TestTsContinuity : public QObject {
    Q_OBJECT

    static void packet(std::vector<uint8_t>& out, int pid, int cc, bool padding) {
        uint8_t p[188];
        std::memset(p, 0xff, sizeof p);
        p[0] = 0x47; p[1] = uint8_t(pid >> 8); p[2] = uint8_t(pid & 0xff);
        if (padding) { p[3] = uint8_t(0x30 | cc); p[4] = 183; p[5] = 0; }
        else { p[3] = uint8_t(0x10 | cc); p[4] = 0x00; }
        out.insert(out.end(), p, p + 188);
    }
    // n payload packets from cc 0, then padding up to cc 15
    static void segment(std::vector<uint8_t>& out, int n) {
        for (int i = 0; i < 16; ++i) packet(out, 0x100, i, i >= n);
    }
    static std::vector<int> counters(const std::vector<uint8_t>& d, bool payloadOnly) {
        std::vector<int> out;
        for (size_t i = 0; i + 188 <= d.size(); i += 188) {
            const int afc = (d[i + 3] >> 4) & 3;
            if (payloadOnly && !(afc & 1)) continue;
            out.push_back(d[i + 3] & 0x0f);
        }
        return out;
    }

private slots:
    void counterRunsOnAcrossSegments() {
        std::vector<uint8_t> d;
        segment(d, 10);
        segment(d, 7);
        // in uneven chunks: packets straddle every call
        TsContinuity st;
        for (size_t off = 0; off < d.size(); off += 101) st.process(d.data() + off, std::min<size_t>(101, d.size() - off));
        const auto cc = counters(d, true);
        QCOMPARE(int(cc.size()), 17);
        for (int i = 0; i < 17; ++i) QCOMPARE(cc[i], i & 15);
        // the padding is adaptation-only now
        for (size_t i = 10 * 188; i < 16 * 188; i += 188) QCOMPARE((d[i + 3] >> 4) & 3, 2);
    }

    void aConsistentStreamIsUnchanged() {
        std::vector<uint8_t> d;
        for (int i = 0; i < 40; ++i) packet(d, 0x101, i & 15, false);
        const auto before = d;
        TsContinuity st;
        st.process(d.data(), d.size());
        QVERIFY(d == before);
    }

    void aResetStartsFromTheStreamsOwnCounter() {
        std::vector<uint8_t> d;
        packet(d, 0x100, 9, false);
        TsContinuity st;
        st.cc[0x100] = 3;
        st.reset();
        st.process(d.data(), d.size());
        QCOMPARE(d[3] & 0x0f, 9);
    }
};

QTEST_GUILESS_MAIN(TestTsContinuity)
#include "tst_tscontinuity.moc"
