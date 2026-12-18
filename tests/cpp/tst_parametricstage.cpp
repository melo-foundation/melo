#include <QtTest>
#include <gst/app/gstappsink.h>
#include <gst/app/gstappsrc.h>
#include <gst/base/gstbasetransform.h>
#include <cmath>
#include <complex>
#include <limits>

#include "ParametricStage.h"

Q_DECLARE_METATYPE(PeqPreset)

class TstParametricStage : public QObject {
    Q_OBJECT

    struct Chain {
        GstElement* pipeline = nullptr;
        GstElement* src = nullptr;
        GstElement* peq = nullptr;
        GstElement* sink = nullptr;
        int rate = 48000;
        guint64 frames = 0;
        explicit Chain(int r) : rate(r)
        {
            pipeline = gst_parse_launch(QStringLiteral(
                "appsrc name=src format=time caps=\"audio/x-raw,format=F32LE,rate=%1,channels=2,layout=interleaved\" "
                "! melopeq name=peq ! appsink name=sink sync=false").arg(rate).toUtf8().constData(), nullptr);
            src = gst_bin_get_by_name(GST_BIN(pipeline), "src");
            peq = gst_bin_get_by_name(GST_BIN(pipeline), "peq");
            sink = gst_bin_get_by_name(GST_BIN(pipeline), "sink");
            gst_element_set_state(pipeline, GST_STATE_PLAYING);
        }
        ~Chain()
        {
            gst_element_set_state(pipeline, GST_STATE_NULL);
            for (GstElement* e : {src, peq, sink, pipeline}) gst_object_unref(e);
        }
        QVector<float> run(const QVector<float>& in)
        {
            GstBuffer* buf = gst_buffer_new_memdup(in.constData(), gsize(in.size()) * sizeof(float));
            const guint64 n = guint64(in.size() / 2);
            GST_BUFFER_PTS(buf) = gst_util_uint64_scale(frames, GST_SECOND, rate);
            GST_BUFFER_DURATION(buf) = gst_util_uint64_scale(n, GST_SECOND, rate);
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
        bool passthrough() const { return gst_base_transform_is_passthrough(GST_BASE_TRANSFORM(peq)); }
    };

    static QVector<float> sine(double freq, int rate, qint64 from, qint64 n, double amp)
    {
        QVector<float> v(n * 2);
        for (qint64 i = 0; i < n; ++i)
            v[i * 2] = v[i * 2 + 1] = float(amp * std::sin(2 * M_PI * freq * double(from + i) / rate));
        return v;
    }
    static double rms(const QVector<float>& v, qsizetype from = 0)
    {
        double sum = 0;
        for (qsizetype i = from; i < v.size(); ++i) sum += double(v[i]) * v[i];
        return std::sqrt(sum / double(v.size() - from));
    }
    static double rbjDb(PeqType type, double f0, double q, double g, double fs, double f)
    {
        const double a = std::pow(10, g / 40), w0 = 2 * M_PI * f0 / fs, c = std::cos(w0);
        const double al = std::sin(w0) / (2 * q), be = 2 * std::sqrt(a) * al;
        double b[3], d[3];
        if (type == PeqType::Peak) {
            b[0] = 1 + al * a; b[1] = -2 * c; b[2] = 1 - al * a;
            d[0] = 1 + al / a; d[1] = -2 * c; d[2] = 1 - al / a;
        } else if (type == PeqType::LowShelf) {
            b[0] = a * ((a + 1) - (a - 1) * c + be); b[1] = 2 * a * ((a - 1) - (a + 1) * c); b[2] = a * ((a + 1) - (a - 1) * c - be);
            d[0] = (a + 1) + (a - 1) * c + be; d[1] = -2 * ((a - 1) + (a + 1) * c); d[2] = (a + 1) + (a - 1) * c - be;
        } else {
            b[0] = a * ((a + 1) + (a - 1) * c + be); b[1] = -2 * a * ((a - 1) + (a + 1) * c); b[2] = a * ((a + 1) + (a - 1) * c - be);
            d[0] = (a + 1) - (a - 1) * c + be; d[1] = 2 * ((a - 1) - (a + 1) * c); d[2] = (a + 1) - (a - 1) * c - be;
        }
        const std::complex<double> z = std::polar(1.0, -2 * M_PI * f / fs);
        return 20 * std::log10(std::abs((b[0] + b[1] * z + b[2] * z * z) / (d[0] + d[1] * z + d[2] * z * z)));
    }
    static PeqPreset preset(std::initializer_list<PeqBand> bands, double preampDb = 0)
    {
        PeqPreset p;
        p.name = QStringLiteral("test");
        p.preampDb = preampDb;
        p.bands = bands;
        return p;
    }
    static double roughness(const QVector<float>& v, qsizetype from, qsizetype to)
    {
        double worst = 0;
        for (qsizetype i = std::max<qsizetype>(from, 1); i + 1 < std::min(to, v.size() / 2); ++i)
            worst = std::max(worst, std::abs(double(v[(i + 1) * 2]) - 2.0 * v[i * 2] + v[(i - 1) * 2]));
        return worst;
    }

private slots:
    void initTestCase()
    {
        gst_init(nullptr, nullptr);
        meloRegisterParametric();
        meloRegisterParametric();
    }

    void matchesTheCookbook_data()
    {
        QTest::addColumn<int>("rate");
        QTest::addColumn<int>("type");
        QTest::addColumn<double>("fc");
        QTest::addColumn<double>("q");
        QTest::addColumn<double>("gain");
        struct Case { const char* name; PeqType type; double fc, q, gain; };
        const Case cases[] = {
            {"PK 1 kHz Q 1 +6", PeqType::Peak, 1000, 1, 6},
            {"PK 100 Hz Q 4 -6", PeqType::Peak, 100, 4, -6},
            {"PK 8 kHz Q 2 +6", PeqType::Peak, 8000, 2, 6},
            {"PK 12 kHz Q 0.7 +4", PeqType::Peak, 12000, 0.7, 4},
            {"PK 3 kHz Q 2 +20", PeqType::Peak, 3000, 2, 20},
            {"LS 105 Hz Q 0.7 +6", PeqType::LowShelf, 105, 0.7, 6},
            {"LS 105 Hz Q 0.7 +16.8", PeqType::LowShelf, 105, 0.7, 16.8},
            {"HS 10 kHz Q 0.7 -6", PeqType::HighShelf, 10000, 0.7, -6},
            {"HS 3 kHz Q 0.7 +6", PeqType::HighShelf, 3000, 0.7, 6},
        };
        for (int rate : {44100, 48000, 96000})
            for (const Case& c : cases)
                QTest::addRow("%d %s", rate, c.name) << rate << int(c.type) << c.fc << c.q << c.gain;
    }
    void matchesTheCookbook()
    {
        QFETCH(int, rate);
        QFETCH(int, type);
        QFETCH(double, fc);
        QFETCH(double, q);
        QFETCH(double, gain);
        const auto t = PeqType(type);
        double worst = 0, worstAt = 0;
        for (double mult : {0.25, 0.5, 0.71, 1.0, 1.41, 2.0, 4.0}) {
            const double f = fc * mult;
            if (f > 0.45 * rate) continue;
            Chain chain(rate);
            meloParametricSet(chain.peq, preset({PeqBand{t, fc, gain, q}}), true);
            const qint64 n = rate / 2;
            const QVector<float> in = sine(f, rate, 0, n, 0.01);
            const QVector<float> out = chain.run(in);
            QCOMPARE(out.size(), in.size());
            const qsizetype from = qsizetype(rate * 0.3) * 2;
            const double got = 20 * std::log10(rms(out, from) / rms(in, from));
            const double err = got - rbjDb(t, fc, q, gain, rate, f);
            if (std::abs(err) > std::abs(worst)) worst = err, worstAt = f;
        }
        qInfo("max |error| %.3f dB at %.0f Hz", std::abs(worst), worstAt);
        QVERIFY2(std::abs(worst) <= 0.05, qPrintable(QStringLiteral("%1 dB at %2 Hz").arg(worst).arg(worstAt)));
    }

    void theDesignIsTheCookbooks()
    {
        for (int rate : {44100, 96000})
            for (PeqType t : {PeqType::Peak, PeqType::LowShelf, PeqType::HighShelf})
                for (double f : {30.0, 1000.0, 15000.0}) {
                    const Biquad c = cookbookBiquad(t, 1000, 7.5, 1.3, rate);
                    QVERIFY(std::abs(magnitudeDb(c, f, rate) - rbjDb(t, 1000, 1.3, 7.5, rate, f)) < 1e-9);
                }
    }

    void aBandPastNyquistStaysFinite()
    {
        Chain chain(44100);
        meloParametricSet(chain.peq, preset({PeqBand{PeqType::Peak, 24000, 6, 2}}), true);
        const QVector<float> out = chain.run(sine(1000, 44100, 0, 4410, 0.5));
        QVERIFY(!out.isEmpty());
        for (float v : out) QVERIFY(std::isfinite(v) && std::abs(v) < 2);
    }

    void offIsAPassthrough()
    {
        Chain chain(48000);
        const QVector<float> first = sine(440, 48000, 0, 1024, 0.5);
        QCOMPARE(chain.run(first), first);
        QVERIFY(chain.passthrough());
        meloParametricSet(chain.peq, preset({PeqBand{PeqType::Peak, 1000, 6, 1}}, -3), true);
        const QVector<float> on = sine(440, 48000, 1024, 1024, 0.5);
        QVERIFY(chain.run(on) != on);
        QVERIFY(!chain.passthrough());
        meloParametricSet(chain.peq, preset({PeqBand{PeqType::Peak, 1000, 6, 1}}, -3), false);
        qint64 at = 2048;
        for (int i = 0; i < 100 && !chain.passthrough(); ++i, at += 1024) chain.run(sine(440, 48000, at, 1024, 0.5));
        QVERIFY(chain.passthrough());
        const QVector<float> after = sine(440, 48000, at, 1024, 0.5);
        QCOMPARE(chain.run(after), after);
    }

    static std::pair<PeqPreset, PeqPreset> pairFor(int set)
    {
        if (set == 1)
            return {preset({PeqBand{PeqType::Peak, 25, 8, 6}, PeqBand{PeqType::Peak, 60, -6, 4}, PeqBand{PeqType::Peak, 4000, 3, 1}}),
                    preset({PeqBand{PeqType::LowShelf, 25, 8, 0.7}, PeqBand{PeqType::HighShelf, 60, -6, 0.7},
                            PeqBand{PeqType::LowShelf, 4000, 3, 0.7}})};
        if (set == 2)
            return {preset({PeqBand{PeqType::Peak, 50, 6, 2}, PeqBand{PeqType::Peak, 120, -4, 1.5}, PeqBand{PeqType::Peak, 4000, 3, 1}}),
                    preset({PeqBand{PeqType::LowShelf, 105, 6, 0.7}, PeqBand{PeqType::HighShelf, 120, -4, 0.7},
                            PeqBand{PeqType::LowShelf, 4000, 3, 0.7}})};
        return {preset({PeqBand{PeqType::Peak, 200, 6, 1}, PeqBand{PeqType::Peak, 1000, -6, 1}, PeqBand{PeqType::Peak, 4000, 3, 1}}),
                preset({PeqBand{PeqType::LowShelf, 200, 6, 0.7}, PeqBand{PeqType::HighShelf, 1000, -6, 0.7},
                        PeqBand{PeqType::LowShelf, 4000, 3, 0.7}})};
    }
    static double changeRoughness(Chain& chain, const PeqPreset& from, const PeqPreset& to, double tone, int gap,
                                  int changes, int* worst = nullptr)
    {
        constexpr int kBuf = 480;
        const int rate = chain.rate;
        meloParametricSet(chain.peq, from, true);
        QVector<float> out;
        qint64 at = 0;
        for (; at < rate / 2; at += kBuf) out += chain.run(sine(tone, rate, at, kBuf, 0.1));
        const qsizetype first = out.size() / 2;
        for (int i = 0; i < changes; ++i) {
            meloParametricSet(chain.peq, i % 2 ? from : to, true);
            for (int left = gap; left > 0;) {
                const int n = std::min(left, kBuf);
                const QVector<float> got = chain.run(sine(tone, rate, at, n, 0.1));
                left -= n;
                at += n;
                for (float v : got)
                    if (!std::isfinite(v)) return INFINITY;
                out += got;
                if (worst) *worst = std::max(*worst, meloParametricBiquads(chain.peq));
            }
        }
        const qsizetype last = out.size() / 2;
        for (qint64 end = at + rate / 2; at < end; at += kBuf) out += chain.run(sine(tone, rate, at, kBuf, 0.1));
        return roughness(out, first - 1, last + rate / 4);
    }

    void rapidChangesStayBounded_data()
    {
        QTest::addColumn<int>("set");
        QTest::addColumn<double>("tone");
        QTest::addColumn<int>("gap");
        QTest::addColumn<int>("changes");
        QTest::newRow("every 64 frames") << 0 << 200.0 << 64 << 400;
        QTest::newRow("every 10 ms") << 0 << 200.0 << 480 << 100;
        QTest::newRow("bass, every 10 ms") << 2 << 50.0 << 480 << 40;
        QTest::newRow("bass, every 50 ms") << 2 << 50.0 << 2400 << 8;
        QTest::newRow("25 Hz Q 6, every 50 ms") << 1 << 25.0 << 2400 << 8;
    }
    void rapidChangesStayBounded()
    {
        QFETCH(int, set);
        QFETCH(double, tone);
        QFETCH(int, gap);
        QFETCH(int, changes);
        constexpr int kRate = 48000;
        const auto [a, b] = pairFor(set);
        double single = 0;
        for (const auto& [from, to] : {std::pair{a, b}, std::pair{b, a}}) {
            Chain chain(kRate);
            single = std::max(single, changeRoughness(chain, from, to, tone, gap, 1));
        }
        Chain chain(kRate);
        int worst = 0;
        const double rapid = changeRoughness(chain, a, b, tone, gap, changes, &worst);
        qInfo("%.2fx a single change", rapid / single);
        QVERIFY2(worst <= 6, qPrintable(QStringLiteral("%1 biquads").arg(worst)));
        QVERIFY2(rapid <= 1.5 * single, qPrintable(QStringLiteral("%1 in the changes, %2 for one").arg(rapid).arg(single)));
        qint64 at = qint64(chain.frames);
        for (int i = 0; i < 100; ++i, at += 480) chain.run(sine(1000, kRate, at, 480, 0.01));
        const QVector<float> in = sine(1000, kRate, at, kRate / 4, 0.01);
        const double got = 20 * std::log10(rms(chain.run(in)) / rms(in));
        double want = 0;
        for (const PeqBand& band : a.bands) want += rbjDb(band.type, band.freq, band.q, band.gainDb, kRate, 1000);
        QVERIFY2(std::abs(got - want) <= 0.05, qPrintable(QStringLiteral("%1 dB, want %2").arg(got).arg(want)));
    }

    void aNonFinitePresetIsRefused_data()
    {
        QTest::addColumn<PeqPreset>("bad");
        const double nan = std::nan(""), inf = std::numeric_limits<double>::infinity();
        QTest::newRow("NaN Fc") << preset({PeqBand{PeqType::Peak, nan, 6, 1}});
        QTest::newRow("NaN Q") << preset({PeqBand{PeqType::Peak, 1000, 6, nan}});
        QTest::newRow("NaN gain") << preset({PeqBand{PeqType::Peak, 1000, nan, 1}});
        QTest::newRow("infinite gain") << preset({PeqBand{PeqType::Peak, 1000, inf, 1}});
        QTest::newRow("NaN preamp") << preset({PeqBand{PeqType::Peak, 1000, 6, 1}}, nan);
    }
    void aNonFinitePresetIsRefused()
    {
        QFETCH(PeqPreset, bad);
        Chain chain(48000);
        meloParametricSet(chain.peq, bad, true);
        const QVector<float> in = sine(1000, 48000, 0, 4800, 0.5);
        QCOMPARE(chain.run(in), in);
        QVERIFY(chain.passthrough());
        QVERIFY(meloParametricSettled(chain.peq));
    }

    void settledOnlyOnceTheRampOutHasRun()
    {
        constexpr int kRate = 48000, kBuf = 480;
        Chain chain(kRate);
        QVERIFY(meloParametricSettled(chain.peq));
        QVERIFY(meloParametricSettled(chain.peq, GST_CLOCK_TIME_NONE));
        const PeqPreset p = preset({PeqBand{PeqType::Peak, 1000, 6, 1}});
        meloParametricSet(chain.peq, p, false);
        QVERIFY(meloParametricSettled(chain.peq));
        meloParametricSet(chain.peq, p, true);
        QVERIFY(!meloParametricSettled(chain.peq));
        qint64 at = 0;
        for (int i = 0; i < 5; ++i, at += kBuf) chain.run(sine(1000, kRate, at, kBuf, 0.5));
        QVERIFY(!meloParametricSettled(chain.peq));
        meloParametricSet(chain.peq, p, false);
        QVERIFY(!meloParametricSettled(chain.peq));
        chain.run(sine(1000, kRate, at, kBuf, 0.5));
        at += kBuf;
        QVERIFY(!meloParametricSettled(chain.peq));
        for (int i = 0; i < 100 && !chain.passthrough(); ++i, at += kBuf) chain.run(sine(1000, kRate, at, kBuf, 0.5));
        QVERIFY(chain.passthrough());
        const GstClockTime lastTouched = gst_util_uint64_scale(at, GST_SECOND, kRate);
        QVERIFY(meloParametricSettled(chain.peq));
        QVERIFY(!meloParametricSettled(chain.peq, lastTouched));
        QVERIFY(meloParametricSettled(chain.peq, lastTouched + 10 * GST_MSECOND));
        QVERIFY(!meloParametricSettled(chain.peq, GST_CLOCK_TIME_NONE));
    }

    void offTakesANonFinitePreset()
    {
        constexpr int kRate = 48000, kBuf = 480;
        Chain chain(kRate);
        meloParametricSet(chain.peq, preset({PeqBand{PeqType::Peak, 1000, 6, 1}}), true);
        qint64 at = 0;
        for (int i = 0; i < 5; ++i, at += kBuf) chain.run(sine(1000, kRate, at, kBuf, 0.5));
        QVERIFY(!chain.passthrough());
        meloParametricSet(chain.peq, preset({PeqBand{PeqType::Peak, std::nan(""), 6, 1}}), false);
        for (int i = 0; i < 100 && !chain.passthrough(); ++i, at += kBuf) chain.run(sine(1000, kRate, at, kBuf, 0.5));
        QVERIFY(chain.passthrough());
    }

    void aPresetChangeDoesNotClick_data()
    {
        QTest::addColumn<PeqPreset>("from");
        QTest::addColumn<bool>("fromOn");
        QTest::addColumn<PeqPreset>("to");
        QTest::addColumn<bool>("toOn");
        QTest::addColumn<double>("tone");
        QTest::addColumn<double>("limit");
        const PeqPreset boost = preset({PeqBand{PeqType::Peak, 200, 12, 1}});
        const PeqPreset cut = preset({PeqBand{PeqType::Peak, 200, -12, 1}});
        const PeqPreset three = preset({PeqBand{PeqType::LowShelf, 150, 10, 0.7}, PeqBand{PeqType::Peak, 300, -8, 2},
                                        PeqBand{PeqType::HighShelf, 4000, 6, 0.7}}, -6);
        const PeqPreset shelf = preset({PeqBand{PeqType::LowShelf, 200, 12, 0.7}});
        const auto [bass, bassShelves] = pairFor(2);
        const auto [sub, subShelves] = pairFor(1);
        QTest::newRow("+12 to -12 dB") << boost << true << cut << true << 200.0 << 1.5;
        QTest::newRow("three bands to one") << three << true << cut << true << 200.0 << 1.5;
        QTest::newRow("one band to three") << cut << true << three << true << 200.0 << 1.5;
        QTest::newRow("peak to shelf") << boost << true << shelf << true << 200.0 << 1.5;
        QTest::newRow("off to on") << boost << false << three << true << 200.0 << 1.5;
        QTest::newRow("on to off") << three << true << three << false << 200.0 << 1.5;
        QTest::newRow("bass peaks to shelves at 50 Hz") << bass << true << bassShelves << true << 50.0 << 2.0;
        QTest::newRow("25 Hz Q 6 to shelves at 30 Hz") << sub << true << subShelves << true << 30.0 << 1.5;
    }
    void aPresetChangeDoesNotClick()
    {
        QFETCH(PeqPreset, from);
        QFETCH(bool, fromOn);
        QFETCH(PeqPreset, to);
        QFETCH(bool, toOn);
        QFETCH(double, tone);
        QFETCH(double, limit);
        constexpr int kRate = 48000, kBuf = 480;
        Chain chain(kRate);
        meloParametricSet(chain.peq, from, fromOn);
        QVector<float> out;
        qint64 at = 0;
        for (; at < kRate / 2; at += kBuf) out += chain.run(sine(tone, kRate, at, kBuf, 0.05));
        meloParametricSet(chain.peq, to, toOn);
        for (; at < kRate; at += kBuf) out += chain.run(sine(tone, kRate, at, kBuf, 0.05));
        const double before = roughness(out, kRate / 4, kRate / 2);
        const double after = roughness(out, kRate * 3 / 4, kRate);
        const double change = roughness(out, kRate / 2 - 1, kRate * 3 / 4);
        QVERIFY2(change <= limit * std::max(before, after),
                 qPrintable(QStringLiteral("%1 at the change, %2 before, %3 after").arg(change).arg(before).arg(after)));
    }
};

QTEST_GUILESS_MAIN(TstParametricStage)
#include "tst_parametricstage.moc"
