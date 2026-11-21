#include <QtTest>
#include <QFile>
#include <QTemporaryDir>
#include <QUrl>
#include <gst/gst.h>
#include <cmath>
#include <random>
#include "AvSync.h"

// Auto sync: the same music in two places is found at the shift it was put at.
class TstAvSync : public QObject {
    Q_OBJECT
    QTemporaryDir dir_;

    // notes and drum hits at uneven times, like music: tones with harmonics, decaying
    static std::vector<float> music(double seconds, unsigned seed, int rate = avsync::kRate) {
        std::mt19937 rng(seed);
        std::uniform_real_distribution<double> u(0, 1);
        std::vector<float> out(size_t(seconds * rate), 0.f);
        for (double t = 0.05; t < seconds; t += 0.12 + 0.3 * u(rng)) {
            const double f = 110 * std::pow(2.0, std::floor(u(rng) * 30) / 12.0);
            const bool drum = u(rng) < 0.3;
            const double amp = 0.2 + 0.3 * u(rng);
            const size_t at = size_t(t * rate), len = size_t(0.4 * rate);
            for (size_t i = 0; i < len && at + i < out.size(); ++i) {
                const double s = double(i) / rate;
                const double env = amp * std::exp(-s * (drum ? 30 : 6));
                const double v = drum ? (u(rng) * 2 - 1)
                                      : std::sin(2 * M_PI * f * s) + 0.5 * std::sin(4 * M_PI * f * s);
                out[at + i] += float(env * v);
            }
        }
        return out;
    }
    // what another source does to it: quieter, duller, some hiss, `shift` s of other sound first
    static std::vector<float> elsewhere(const std::vector<float>& src, double shift, unsigned seed,
                                        int rate = avsync::kRate) {
        std::mt19937 rng(seed);
        std::normal_distribution<double> n(0, 0.03);
        const auto intro = music(std::max(shift, 0.0) + 1, seed + 7, rate);
        const long off = long(std::lround(shift * rate));
        std::vector<float> out(src.size() + std::max(off, 0L), 0.f);
        for (size_t i = 0; i < out.size(); ++i) {
            const long j = long(i) - off;
            float v = j >= 0 && j < long(src.size()) ? src[size_t(j)]
                    : (i < intro.size() ? intro[i] : 0.f);
            out[i] = v;
        }
        float prev = 0;
        for (auto& v : out) { const float lp = 0.6f * v + 0.4f * prev; prev = v; v = float(0.6 * lp + n(rng)); }
        return out;
    }
    static std::vector<float> slice(const std::vector<float>& v, double from, double len, int rate = avsync::kRate) {
        const size_t a = size_t(from * rate), b = std::min(v.size(), size_t((from + len) * rate));
        return a < b ? std::vector<float>(v.begin() + long(a), v.begin() + long(b)) : std::vector<float>{};
    }
    static bool writeWav(const QString& path, const std::vector<float>& pcm, int rate) {
        QFile f(path);
        if (!f.open(QIODevice::WriteOnly)) return false;
        const quint32 data = quint32(pcm.size() * 2);
        auto u32 = [&f](quint32 v) { f.write(reinterpret_cast<const char*>(&v), 4); };
        auto u16 = [&f](quint16 v) { f.write(reinterpret_cast<const char*>(&v), 2); };
        f.write("RIFF"); u32(36 + data); f.write("WAVEfmt "); u32(16); u16(1); u16(1);
        u32(quint32(rate)); u32(quint32(rate * 2)); u16(2); u16(16); f.write("data"); u32(data);
        for (float s : pcm) {
            const qint16 v = qint16(std::clamp(s, -1.f, 1.f) * 32000);
            f.write(reinterpret_cast<const char*>(&v), 2);
        }
        return true;
    }

private slots:
    void initTestCase() { gst_init(nullptr, nullptr); }

    void findsALaterVideo() {
        const auto track = music(120, 1);
        const auto video = elsewhere(track, 7.37, 2);
        const auto m = avsync::correlate(slice(track, 30, 20), 30, video, 0, 60);
        QVERIFY2(m.ok, m.error.c_str());
        QVERIFY2(std::abs(m.offset - 7.37) < 0.005, qPrintable(QString::number(m.offset)));
    }

    void findsAnEarlierVideo() {
        const auto video = music(120, 3);
        const auto track = elsewhere(video, 4.205, 4);   // the track has the longer intro
        const auto m = avsync::correlate(slice(track, 30, 20), 30, video, 0, 60);
        QVERIFY2(m.ok, m.error.c_str());
        QVERIFY2(std::abs(m.offset + 4.205) < 0.005, qPrintable(QString::number(m.offset)));
    }

    void refusesUnrelatedSound() {
        const auto track = music(90, 5), video = music(90, 6);
        const auto m = avsync::correlate(slice(track, 30, 20), 30, video, 0, 45);
        QVERIFY(!m.ok);
        QVERIFY(m.score < 0.25);
        QCOMPARE(m.error, std::string("no match"));
    }

    // Through GStreamer: two files at another sample rate, decoded and resampled.
    void findsTheShiftBetweenTwoFiles() {
        constexpr int rate = 22050;
        const auto track = music(70, 8, rate);
        const auto video = elsewhere(track, 2.48, 9, rate);
        const QString a = dir_.filePath("track.wav"), v = dir_.filePath("video.wav");
        QVERIFY(writeWav(a, track, rate) && writeWav(v, video, rate));
        const auto m = avsync::find(QUrl::fromLocalFile(a).toString().toStdString(),
                                    QUrl::fromLocalFile(v).toString().toStdString(), 70);
        QVERIFY2(m.ok, m.error.c_str());
        QVERIFY2(std::abs(m.offset - 2.48) < 0.01, qPrintable(QString::number(m.offset)));
    }

    // A real video file: the picture is passed over, its own sound is the one compared.
    void findsTheShiftInsideAVideoFile() {
        for (const char* f : {"vp8enc", "opusenc", "webmmux", "wavparse"}) {
            GstElementFactory* e = gst_element_factory_find(f);
            if (!e) QSKIP("an encoder or muxer is missing");
            gst_object_unref(e);
        }
        constexpr int rate = 22050;
        const auto track = music(60, 11, rate);
        const auto sound = elsewhere(track, 1.75, 12, rate);
        const QString a = dir_.filePath("t2.wav"), w = dir_.filePath("v2.wav"), v = dir_.filePath("v2.webm");
        QVERIFY(writeWav(a, track, rate) && writeWav(w, sound, rate));
        GError* err = nullptr;
        GstElement* p = gst_parse_launch(QStringLiteral(
            "webmmux name=m ! filesink location=\"%1\" "
            "filesrc location=\"%2\" ! wavparse ! audioconvert ! audioresample ! opusenc ! m. "
            "videotestsrc num-buffers=620 ! video/x-raw,width=64,height=36,framerate=10/1 ! vp8enc deadline=1 ! m.")
            .arg(v, w).toUtf8().constData(), &err);
        QVERIFY(p && !err);
        gst_element_set_state(p, GST_STATE_PLAYING);
        GstBus* bus = gst_element_get_bus(p);
        GstMessage* msg = gst_bus_timed_pop_filtered(bus, 60 * GST_SECOND, GstMessageType(GST_MESSAGE_EOS | GST_MESSAGE_ERROR));
        QVERIFY(msg && GST_MESSAGE_TYPE(msg) == GST_MESSAGE_EOS);
        gst_message_unref(msg);
        gst_object_unref(bus);
        gst_element_set_state(p, GST_STATE_NULL); gst_object_unref(p);
        const auto m = avsync::find(QUrl::fromLocalFile(a).toString().toStdString(),
                                    QUrl::fromLocalFile(v).toString().toStdString(), 60);
        QVERIFY2(m.ok, m.error.c_str());
        QVERIFY2(std::abs(m.offset - 1.75) < 0.01, qPrintable(QString::number(m.offset)));
    }

    void aVideoWithNoSoundSaysSo() {
        GstElementFactory* enc = gst_element_factory_find("vp8enc");
        if (!enc) QSKIP("vp8enc missing");
        gst_object_unref(enc);
        const QString v = dir_.filePath("silent.webm");
        GError* err = nullptr;
        GstElement* p = gst_parse_launch(QStringLiteral(
            "videotestsrc num-buffers=25 ! video/x-raw,width=64,height=36,framerate=25/1 ! vp8enc deadline=1 "
            "! webmmux ! filesink location=\"%1\"").arg(v).toUtf8().constData(), &err);
        QVERIFY(p && !err);
        gst_element_set_state(p, GST_STATE_PLAYING);
        GstBus* bus = gst_element_get_bus(p);
        GstMessage* msg = gst_bus_timed_pop_filtered(bus, 10 * GST_SECOND, GstMessageType(GST_MESSAGE_EOS | GST_MESSAGE_ERROR));
        if (msg) gst_message_unref(msg);
        gst_object_unref(bus);
        gst_element_set_state(p, GST_STATE_NULL); gst_object_unref(p);
        std::string error;
        const auto pcm = avsync::decode(QUrl::fromLocalFile(v).toString().toStdString(), 10, &error);
        QVERIFY(pcm.empty());
        QCOMPARE(error, std::string("no audio"));
    }
};

QTEST_GUILESS_MAIN(TstAvSync)
#include "tst_avsync.moc"
