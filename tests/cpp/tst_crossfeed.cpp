#include <QtTest>
#include <gst/app/gstappsink.h>
#include <gst/app/gstappsrc.h>
#include <gst/base/gstbasetransform.h>
#include <chrono>
#include <cmath>

#include "Crossfeed.h"

class TstCrossfeed : public QObject {
    Q_OBJECT

    static constexpr double kFeed[4] = {0, 9.5, 6.0, 4.5};

    struct Chain {
        GstElement* pipeline = nullptr;
        GstElement* src = nullptr;
        GstElement* xfeed = nullptr;
        GstElement* sink = nullptr;
        int rate = 48000;
        guint64 frames = 0;
        explicit Chain(int r) : rate(r)
        {
            pipeline = gst_parse_launch(QStringLiteral(
                "appsrc name=src format=time caps=\"audio/x-raw,format=F32LE,rate=%1,channels=2,layout=interleaved\" "
                "! melocrossfeed name=xfeed ! appsink name=sink sync=false").arg(rate).toUtf8().constData(), nullptr);
            src = gst_bin_get_by_name(GST_BIN(pipeline), "src");
            xfeed = gst_bin_get_by_name(GST_BIN(pipeline), "xfeed");
            sink = gst_bin_get_by_name(GST_BIN(pipeline), "sink");
            gst_element_set_state(pipeline, GST_STATE_PLAYING);
        }
        ~Chain()
        {
            gst_element_set_state(pipeline, GST_STATE_NULL);
            for (GstElement* e : {src, xfeed, sink, pipeline}) gst_object_unref(e);
        }
        void setLevel(int level) { g_object_set(xfeed, "level", level, nullptr); }
        void setRate(int r)
        {
            GstCaps* caps = gst_caps_from_string(QStringLiteral(
                "audio/x-raw,format=F32LE,rate=%1,channels=2,layout=interleaved").arg(r).toUtf8().constData());
            g_object_set(src, "caps", caps, nullptr);
            gst_caps_unref(caps);
            const GstClockTime at = gst_util_uint64_scale(frames, GST_SECOND, rate);
            frames = gst_util_uint64_scale(at, guint64(r), GST_SECOND);
            rate = r;
        }
        QVector<float> run(const QVector<float>& in)
        {
            GstBuffer* buf = gst_buffer_new_memdup(in.constData(), gsize(in.size()) * sizeof(float));
            const guint64 n = guint64(in.size() / 2);
            GST_BUFFER_PTS(buf) = gst_util_uint64_scale(frames, GST_SECOND, rate);
            GST_BUFFER_DURATION(buf) = gst_util_uint64_scale(frames + n, GST_SECOND, rate) - GST_BUFFER_PTS(buf);
            frames += n;
            gst_app_src_push_buffer(GST_APP_SRC(src), buf);
            GstSample* s = gst_app_sink_try_pull_sample(GST_APP_SINK(sink), 5 * GST_SECOND);
            QVector<float> out;
            if (!s) return out;
            GstMapInfo map;
            GstBuffer* ob = gst_sample_get_buffer(s);
            gst_buffer_map(ob, &map, GST_MAP_READ);
            out.resize(qsizetype(map.size / sizeof(float)));
            std::memcpy(out.data(), map.data, map.size);
            gst_buffer_unmap(ob, &map);
            gst_sample_unref(s);
            return out;
        }
        GstClockTime end() const { return gst_util_uint64_scale(frames, GST_SECOND, rate); }
        bool passthrough() const { return gst_base_transform_is_passthrough(GST_BASE_TRANSFORM(xfeed)); }
    };

    static QVector<float> sine(double freq, int rate, qint64 from, qint64 n, double l, double r)
    {
        QVector<float> v(n * 2);
        for (qint64 i = 0; i < n; ++i) {
            const double s = std::sin(2 * M_PI * freq * double(from + i) / rate);
            v[i * 2] = float(l * s);
            v[i * 2 + 1] = float(r * s);
        }
        return v;
    }
    static double rms(const QVector<float>& v, int ch, qsizetype fromFrame = 0)
    {
        double sum = 0;
        qsizetype n = 0;
        for (qsizetype i = fromFrame * 2 + ch; i < v.size(); i += 2, ++n) sum += double(v[i]) * v[i];
        return std::sqrt(sum / double(std::max<qsizetype>(n, 1)));
    }
    static double db(double a, double b) { return 20 * std::log10(a / b); }
    static double roughness(const QVector<float>& v, int ch, qsizetype from, qsizetype to)
    {
        double worst = 0;
        for (qsizetype i = std::max<qsizetype>(from, 1); i + 1 < std::min(to, v.size() / 2); ++i)
            worst = std::max(worst, std::abs(double(v[(i + 1) * 2 + ch]) - 2.0 * v[i * 2 + ch] + v[(i - 1) * 2 + ch]));
        return worst;
    }
    static double rightOverLeft(Chain& chain, double freq, double l, double r, double* leftGain = nullptr)
    {
        const qint64 n = chain.rate / 2;
        const QVector<float> in = sine(freq, chain.rate, qint64(chain.frames), n, l, r);
        const QVector<float> out = chain.run(in);
        if (out.size() != in.size()) return NAN;
        if (leftGain) *leftGain = db(rms(out, 0, n / 2), rms(in, 0, n / 2));
        return db(rms(out, 1, n / 2), rms(out, 0, n / 2));
    }

private slots:
    void initTestCase()
    {
        gst_init(nullptr, nullptr);
        meloRegisterCrossfeed();
        meloRegisterCrossfeed();
    }

    void offIsPassthrough_data()
    {
        QTest::addColumn<int>("rate");
        QTest::newRow("48 kHz") << 48000;
        QTest::newRow("96 kHz") << 96000;
    }
    void offIsPassthrough()
    {
        QFETCH(int, rate);
        Chain chain(rate);
        const QVector<float> first = sine(440, rate, 0, 1024, 0.5, -0.25);
        QCOMPARE(chain.run(first), first);
        QVERIFY(chain.passthrough());
        chain.setLevel(2);
        const QVector<float> on = sine(440, rate, 1024, 1024, 0.5, -0.25);
        QVERIFY(chain.run(on) != on);
        QVERIFY(!chain.passthrough());
        chain.setLevel(0);
        qint64 at = 2048;
        for (int i = 0; i < 100 && !chain.passthrough(); ++i, at += 1024) chain.run(sine(440, rate, at, 1024, 0.5, -0.25));
        QVERIFY(chain.passthrough());
        const QVector<float> after = sine(440, rate, at, 1024, 0.5, -0.25);
        QCOMPARE(chain.run(after), after);
    }

    void levels_data()
    {
        QTest::addColumn<int>("rate");
        QTest::addColumn<int>("level");
        for (int rate : {48000, 96000})
            for (int level : {1, 2, 3}) QTest::addRow("%d kHz level %d", rate / 1000, level) << rate << level;
    }

    void aLeftOnlyBassReachesTheRightAtItsFeedLevel_data() { levels_data(); }
    void aLeftOnlyBassReachesTheRightAtItsFeedLevel()
    {
        QFETCH(int, rate);
        QFETCH(int, level);
        Chain chain(rate);
        chain.setLevel(level);
        const double got = rightOverLeft(chain, 100, 0.25, 0);
        qInfo("right - left %.2f dB", got);
        QVERIFY2(std::abs(got + kFeed[level]) <= 1, qPrintable(QStringLiteral("%1 dB, want %2").arg(got).arg(-kFeed[level])));
    }

    void aLeftOnlyTrebleStaysLeft_data() { levels_data(); }
    void aLeftOnlyTrebleStaysLeft()
    {
        QFETCH(int, rate);
        QFETCH(int, level);
        Chain chain(rate);
        chain.setLevel(level);
        const double got = rightOverLeft(chain, 8000, 0.25, 0);
        qInfo("right - left %.2f dB", got);
        QVERIFY2(got <= -(kFeed[level] + 10), qPrintable(QStringLiteral("%1 dB").arg(got)));
    }

    void centredSoundKeepsItsLevel_data() { levels_data(); }
    void centredSoundKeepsItsLevel()
    {
        QFETCH(int, rate);
        QFETCH(int, level);
        Chain chain(rate);
        chain.setLevel(level);
        for (double freq : {100.0, 8000.0}) {
            double left = 0;
            const double rl = rightOverLeft(chain, freq, 0.25, 0.25, &left);
            QVERIFY2(std::abs(left) <= 0.1 && std::abs(rl) <= 0.1,
                     qPrintable(QStringLiteral("%1 Hz: left %2 dB, right - left %3 dB").arg(freq).arg(left).arg(rl)));
        }
    }

    void followsARateChange()
    {
        Chain chain(48000);
        chain.setLevel(1);
        QVERIFY(std::abs(rightOverLeft(chain, 100, 0.25, 0) + kFeed[1]) <= 1);
        chain.setRate(96000);
        const double got = rightOverLeft(chain, 100, 0.25, 0);
        QVERIFY2(std::abs(got + kFeed[1]) <= 1, qPrintable(QStringLiteral("%1 dB").arg(got)));
        QVERIFY(rightOverLeft(chain, 8000, 0.25, 0) <= -(kFeed[1] + 10));
    }

    void aLevelChangeDoesNotClick_data()
    {
        QTest::addColumn<int>("from");
        QTest::addColumn<int>("to");
        QTest::newRow("off to strong") << 0 << 3;
        QTest::newRow("strong to off") << 3 << 0;
        QTest::newRow("light to strong") << 1 << 3;
        QTest::newRow("strong to light") << 3 << 1;
    }
    void aLevelChangeDoesNotClick()
    {
        QFETCH(int, from);
        QFETCH(int, to);
        constexpr int kRate = 48000, kBuf = 480;
        Chain chain(kRate);
        chain.setLevel(from);
        QVector<float> out;
        qint64 at = 0;
        for (; at < kRate / 2; at += kBuf) out += chain.run(sine(200, kRate, at, kBuf, 0.5, 0.05));
        chain.setLevel(to);
        for (; at < kRate; at += kBuf) out += chain.run(sine(200, kRate, at, kBuf, 0.5, 0.05));
        for (int ch : {0, 1}) {
            const double before = roughness(out, ch, kRate / 4, kRate / 2);
            const double after = roughness(out, ch, kRate * 3 / 4, kRate);
            const double change = roughness(out, ch, kRate / 2 - 1, kRate * 3 / 4);
            QVERIFY2(change <= 1.5 * std::max(before, after),
                     qPrintable(QStringLiteral("channel %1: %2 at the change, %3 before, %4 after")
                                    .arg(ch).arg(change).arg(before).arg(after)));
        }
    }

    void settledOnlyOnceTheRampOutHasRun()
    {
        constexpr int kRate = 48000, kBuf = 480;
        Chain chain(kRate);
        QVERIFY(meloCrossfeedSettled(chain.xfeed));
        QVERIFY(meloCrossfeedSettled(chain.xfeed, GST_CLOCK_TIME_NONE));
        chain.setLevel(0);
        QVERIFY(meloCrossfeedSettled(chain.xfeed));
        chain.setLevel(2);
        QVERIFY(!meloCrossfeedSettled(chain.xfeed));
        qint64 at = 0;
        for (int i = 0; i < 5; ++i, at += kBuf) chain.run(sine(200, kRate, at, kBuf, 0.5, 0));
        chain.setLevel(0);
        QVERIFY(!meloCrossfeedSettled(chain.xfeed));
        chain.run(sine(200, kRate, at, kBuf, 0.5, 0));
        at += kBuf;
        QVERIFY(!meloCrossfeedSettled(chain.xfeed));
        for (int i = 0; i < 100 && !chain.passthrough(); ++i, at += kBuf) chain.run(sine(200, kRate, at, kBuf, 0.5, 0));
        QVERIFY(chain.passthrough());
        const GstClockTime lastTouched = chain.end();
        QVERIFY(meloCrossfeedSettled(chain.xfeed));
        QVERIFY(!meloCrossfeedSettled(chain.xfeed, lastTouched));
        QVERIFY(meloCrossfeedSettled(chain.xfeed, lastTouched + 10 * GST_MSECOND));
        QVERIFY(!meloCrossfeedSettled(chain.xfeed, GST_CLOCK_TIME_NONE));
        int level = -1;
        g_object_get(chain.xfeed, "level", &level, nullptr);
        QCOMPARE(level, 0);
    }

    void costAt96kHz()
    {
        constexpr int kRate = 96000, kBuf = 960, kSeconds = 20;
        Chain chain(kRate);
        chain.setLevel(3);
        const QVector<float> in = sine(440, kRate, 0, kBuf, 0.5, 0.1);
        chain.run(in);
        GstElement* x = chain.xfeed;
        GstBuffer* buf = gst_buffer_new_memdup(in.constData(), gsize(in.size()) * sizeof(float));
        auto* klass = GST_BASE_TRANSFORM_GET_CLASS(x);
        const auto t0 = std::chrono::steady_clock::now();
        for (int i = 0; i < kSeconds * kRate / kBuf; ++i) klass->transform_ip(GST_BASE_TRANSFORM(x), buf);
        const double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
        gst_buffer_unref(buf);
        qInfo("%d s of 96 kHz stereo in %.1f ms: %.3f %% of a core, %.2f ns a frame", kSeconds, ms,
              100 * ms / (kSeconds * 1000.0), ms * 1e6 / (double(kSeconds) * kRate));
        QVERIFY2(ms < kSeconds * 1000.0 * 0.02, qPrintable(QStringLiteral("%1 ms").arg(ms)));
    }
};

QTEST_GUILESS_MAIN(TstCrossfeed)
#include "tst_crossfeed.moc"
