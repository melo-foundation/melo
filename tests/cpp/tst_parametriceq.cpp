#include <QtTest>
#include "ParametricEq.h"
#include <cmath>

class TstParametricEq : public QObject {
    Q_OBJECT

    static QString tenFilters()
    {
        return QStringLiteral(
            "Preamp: -6.2 dB\r\n"
            "Filter 1: ON LSC Fc 105 Hz Gain 4.3 dB Q 0.70\r\n"
            "Filter 2: ON PK Fc 147 Hz Gain -2.9 dB Q 0.46\r\n"
            "Filter 3: ON PK Fc 1200 Hz Gain 1.5 dB Q 1.20\r\n"
            "Filter 4: ON PK Fc 2400 Hz Gain -3.0 dB Q 2.00\r\n"
            "Filter 5: ON PK Fc 3100 Hz Gain 2.2 dB Q 3.10\r\n"
            "Filter 6: ON PK Fc 4500 Hz Gain -4.1 dB Q 4.00\r\n"
            "Filter 7: ON PK Fc 5600 Hz Gain 1.0 dB Q 5.00\r\n"
            "Filter 8: ON PK Fc 7000 Hz Gain -1.8 dB Q 1.50\r\n"
            "Filter 9: ON PK Fc 8200 Hz Gain 0.9 dB Q 0.90\r\n"
            "Filter 10: ON HSC Fc 10000 Hz Gain -2.1 dB Q 0.70\r\n");
    }

    static QString filterLine(int n, const QString& body)
    {
        return QStringLiteral("Filter %1: %2\n").arg(n).arg(body);
    }

    static QString parseError(const QString& text)
    {
        QString error;
        const auto preset = parseEqualizerApo(text, QStringLiteral("x"), &error);
        return preset ? QStringLiteral("(parsed)") : error;
    }

private slots:
    void anAutoEqPresetReadsAllTenBands()
    {
        QString error;
        const auto preset = parseEqualizerApo(tenFilters(), QStringLiteral("HD 600"), &error);
        QVERIFY2(preset, qPrintable(error));
        QCOMPARE(preset->name, QStringLiteral("HD 600"));
        QCOMPARE(preset->preampDb, -6.2);
        QCOMPARE(preset->bands.size(), 10);

        const PeqBand& low = preset->bands.first();
        QCOMPARE(low.type, PeqType::LowShelf);
        QCOMPARE(low.freq, 105.0);
        QCOMPARE(low.gainDb, 4.3);
        QCOMPARE(low.q, 0.70);

        const PeqBand& peak = preset->bands.at(1);
        QCOMPARE(peak.type, PeqType::Peak);
        QCOMPARE(peak.freq, 147.0);
        QCOMPARE(peak.gainDb, -2.9);
        QCOMPARE(peak.q, 0.46);

        const PeqBand& high = preset->bands.last();
        QCOMPARE(high.type, PeqType::HighShelf);
        QCOMPARE(high.freq, 10000.0);
        QCOMPARE(high.gainDb, -2.1);
        QCOMPARE(high.q, 0.70);
    }

    void spacesBlankLinesAndCommentsAreIgnored()
    {
        const QString text = QStringLiteral(
            "# AutoEQ\n"
            "\n"
            "   Preamp:   -3.5   dB  \n"
            "Device: all\n"
            "  Filter 1:  ON  PK   Fc 200 Hz   Gain -1 dB  Q 1.4   # tame the bass\n"
            "\t\n");
        QString error;
        const auto preset = parseEqualizerApo(text, QStringLiteral("x"), &error);
        QVERIFY2(preset, qPrintable(error));
        QCOMPARE(preset->preampDb, -3.5);
        QCOMPARE(preset->bands.size(), 1);
        QCOMPARE(preset->bands.first().freq, 200.0);
        QCOMPARE(preset->bands.first().q, 1.4);
    }

    void lsAndHsReadAsShelves()
    {
        const QString text = filterLine(1, QStringLiteral("ON LS Fc 80 Hz Gain 3 dB Q 0.71"))
                             + filterLine(2, QStringLiteral("ON HS Fc 9000 Hz Gain -2 dB Q 0.71"));
        const auto preset = parseEqualizerApo(text, QStringLiteral("x"), nullptr);
        QVERIFY(preset);
        QCOMPARE(preset->bands.size(), 2);
        QCOMPARE(preset->bands.at(0).type, PeqType::LowShelf);
        QCOMPARE(preset->bands.at(1).type, PeqType::HighShelf);
    }

    void anOffFilterIsSkipped()
    {
        const QString text = filterLine(1, QStringLiteral("ON PK Fc 100 Hz Gain 2 dB Q 1"))
                             + filterLine(2, QStringLiteral("OFF PK Fc 200 Hz Gain 2 dB Q 1"))
                             + filterLine(3, QStringLiteral("ON PK Fc 300 Hz Gain 2 dB Q 1"));
        const auto preset = parseEqualizerApo(text, QStringLiteral("x"), nullptr);
        QVERIFY(preset);
        QCOMPARE(preset->bands.size(), 2);
        QCOMPARE(preset->bands.at(0).freq, 100.0);
        QCOMPARE(preset->bands.at(1).freq, 300.0);
        QCOMPARE(preset->preampDb, 0.0);
    }

    void aLowPassIsRefused()
    {
        const QString text = filterLine(1, QStringLiteral("ON PK Fc 100 Hz Gain 2 dB Q 1"))
                             + filterLine(2, QStringLiteral("ON PK Fc 200 Hz Gain 2 dB Q 1"))
                             + filterLine(3, QStringLiteral("ON LP Fc 18000 Hz"));
        QCOMPARE(parseError(text), QStringLiteral("Filter 3: LP is not supported"));
    }

    void garbageHasNoFilters()
    {
        QCOMPARE(parseError(QStringLiteral("<html><body>404 Not Found</body></html>\n")),
                 QStringLiteral("No filters"));
        QCOMPARE(parseError(QString()), QStringLiteral("No filters"));
        QCOMPARE(parseError(QStringLiteral("Preamp: -2 dB\n")), QStringLiteral("No filters"));
        QCOMPARE(parseError(filterLine(1, QStringLiteral("OFF PK Fc 100 Hz Gain 2 dB Q 1"))),
                 QStringLiteral("No filters"));
    }

    void badFieldsAreRefused_data()
    {
        QTest::addColumn<QString>("body");
        QTest::addColumn<QString>("error");
        QTest::newRow("freq low") << "ON PK Fc 9 Hz Gain 1 dB Q 1" << "Filter 4: Fc is out of range";
        QTest::newRow("freq high") << "ON PK Fc 24001 Hz Gain 1 dB Q 1" << "Filter 4: Fc is out of range";
        QTest::newRow("gain low") << "ON PK Fc 100 Hz Gain -24.1 dB Q 1" << "Filter 4: Gain is out of range";
        QTest::newRow("gain high") << "ON PK Fc 100 Hz Gain 20.1 dB Q 1" << "Filter 4: Gain is out of range";
        QTest::newRow("q low") << "ON PK Fc 100 Hz Gain 1 dB Q 0.09" << "Filter 4: Q is out of range";
        QTest::newRow("q high") << "ON PK Fc 100 Hz Gain 1 dB Q 20.1" << "Filter 4: Q is out of range";
        QTest::newRow("not a number") << "ON PK Fc abc Hz Gain 1 dB Q 1" << "Filter 4: Fc is out of range";
        QTest::newRow("no q") << "ON PK Fc 100 Hz Gain 1 dB" << "Filter 4: Q is missing";
        QTest::newRow("no q on LSC") << "ON LSC Fc 100 Hz Gain 1 dB" << "Filter 4: Q is missing";
        QTest::newRow("Fc in dB") << "ON PK Fc 105 dB Gain 1 dB Q 1" << "Filter 4: Fc is out of range";
        QTest::newRow("Fc in dbhz") << "ON PK Fc 105dbhz Gain 1 dB Q 1" << "Filter 4: Fc is out of range";
        QTest::newRow("Gain in Hz") << "ON PK Fc 105 Hz Gain 1Hz Q 1" << "Filter 4: Gain is out of range";
        QTest::newRow("Q in Hz") << "ON PK Fc 105 Hz Gain 1 dB Q 1 Hz" << "Filter 4: Q is out of range";
        QTest::newRow("first-order shelf") << "ON LS 6dB Fc 100 Hz Gain 5 dB" << "Filter 4: 6dB is not supported";
        QTest::newRow("BW") << "ON PK Fc 100 Hz Gain 5 dB BW Oct 1" << "Filter 4: BW is not supported";
        QTest::newRow("stray word") << "ON PK Fc 100 Hz Gain 5 dB Q 1 extra" << "Filter 4: extra is not supported";
        QTest::newRow("trailing Q on LS") << "ON LS Fc 100 Hz Gain 1 dB Q" << "Filter 4: Q is missing";
        QTest::newRow("trailing Q on PK") << "ON PK Fc 100 Hz Gain 1 dB Q" << "Filter 4: Q is missing";
        QTest::newRow("two gains") << "ON PK Fc 100 Hz Gain 1 dB Gain 5 dB Q 1" << "Filter 4: Gain is repeated";
        QTest::newRow("two qs") << "ON LS Fc 100 Hz Q 0.7 Gain 1 dB q 2" << "Filter 4: Q is repeated";
        QTest::newRow("trailing Fc") << "ON PK Gain 1 dB Q 1 Fc" << "Filter 4: Fc is missing";
    }

    void badFieldsAreRefused()
    {
        QFETCH(QString, body);
        QFETCH(QString, error);
        QCOMPARE(parseError(filterLine(4, body)), error);
    }

    void rangeEdgesAreAccepted()
    {
        const QString text = filterLine(1, QStringLiteral("ON PK Fc 10 Hz Gain -24 dB Q 0.1"))
                             + filterLine(2, QStringLiteral("ON PK Fc 24000 Hz Gain 20 dB Q 20"));
        const auto preset = parseEqualizerApo(text, QStringLiteral("x"), nullptr);
        QVERIFY(preset);
        QCOMPARE(preset->bands.size(), 2);
    }

    void twentyFiltersIsTheLimit()
    {
        QString twenty;
        for (int n = 1; n <= 20; ++n)
            twenty += filterLine(n, QStringLiteral("ON PK Fc %1 Hz Gain 1 dB Q 1").arg(100 * n));
        const auto preset = parseEqualizerApo(twenty, QStringLiteral("x"), nullptr);
        QVERIFY(preset);
        QCOMPARE(preset->bands.size(), 20);

        const QString offExtra = twenty + filterLine(21, QStringLiteral("OFF PK Fc 50 Hz Gain 1 dB Q 1"));
        QVERIFY(parseEqualizerApo(offExtra, QStringLiteral("x"), nullptr));

        const QString onExtra = twenty + filterLine(21, QStringLiteral("ON PK Fc 50 Hz Gain 1 dB Q 1"));
        QCOMPARE(parseError(onExtra), QStringLiteral("More than 20 filters"));
    }

    void autoEqsLargestBoostIsRead()
    {
        const auto preset = parseEqualizerApo(
            filterLine(1, QStringLiteral("ON LSC Fc 105 Hz Gain 16.8 dB Q 0.70")), QStringLiteral("x"), nullptr);
        QVERIFY(preset);
        QCOMPARE(preset->bands.first().gainDb, 16.8);
    }

    static double qOfSlope(double s, double gainDb)
    {
        const double a = std::pow(10, gainDb / 40);
        return 1 / std::sqrt((a + 1 / a) * (1 / s - 1) + 2);
    }
    static double midpointOf(double fc, double gainDb, double q, bool low)
    {
        const double a = std::pow(10, gainDb / 40);
        const double s = 1 / ((1 / (q * q) - 2) / (a + 1 / a) + 1);
        const double k = std::pow(10, std::abs(gainDb) / 80 / s);
        return low ? fc * k : fc / k;
    }

    void lsAndHsWithoutQAreFixedSlope()
    {
        const QString text = filterLine(1, QStringLiteral("ON LS Fc 80 Hz Gain 3 dB"))
                             + filterLine(2, QStringLiteral("ON HS Fc 9000 Hz Gain -2 dB"));
        const auto preset = parseEqualizerApo(text, QStringLiteral("x"), nullptr);
        QVERIFY(preset);
        QCOMPARE(preset->bands.size(), 2);
        QCOMPARE(preset->bands.at(0).freq, 80.0);
        QCOMPARE(preset->bands.at(1).freq, 9000.0);
        QVERIFY(qFuzzyCompare(preset->bands.at(0).q, qOfSlope(0.9, 3)));
        QVERIFY(qFuzzyCompare(preset->bands.at(1).q, qOfSlope(0.9, -2)));
    }

    void lsAndHsWithAQTakeFcAsTheCorner()
    {
        const QString text = filterLine(1, QStringLiteral("ON LS Fc 100 Hz Gain 6 dB Q 0.71"))
                             + filterLine(2, QStringLiteral("ON HS Fc 8000 Hz Gain -4 dB Q 0.5"))
                             + filterLine(3, QStringLiteral("ON LSC Fc 100 Hz Gain 6 dB Q 0.71"))
                             + filterLine(4, QStringLiteral("ON LS Fc 100 Hz Gain 0 dB Q 0.71"));
        const auto preset = parseEqualizerApo(text, QStringLiteral("x"), nullptr);
        QVERIFY(preset);
        QVERIFY(qFuzzyCompare(preset->bands.at(0).freq, midpointOf(100, 6, 0.71, true)));
        QVERIFY(preset->bands.at(0).freq > 110);
        QCOMPARE(preset->bands.at(0).q, 0.71);
        QVERIFY(qFuzzyCompare(preset->bands.at(1).freq, midpointOf(8000, -4, 0.5, false)));
        QVERIFY(preset->bands.at(1).freq < 7000);
        QCOMPARE(preset->bands.at(2).freq, 100.0);
        QCOMPARE(preset->bands.at(3).freq, 100.0);
    }

    void aTwelveDbShelfIsSlopeOne()
    {
        const auto preset = parseEqualizerApo(filterLine(1, QStringLiteral("ON HS 12dB Fc 6000 Hz Gain 5 dB")),
                                              QStringLiteral("x"), nullptr);
        QVERIFY(preset);
        const PeqBand& b = preset->bands.first();
        QCOMPARE(b.type, PeqType::HighShelf);
        QVERIFY(qFuzzyCompare(b.q, qOfSlope(1, 5)));
        QVERIFY(qFuzzyCompare(b.freq, 6000 / std::pow(10, 5.0 / 80)));
    }

    void aMovedCornerStaysInRange()
    {
        const auto preset = parseEqualizerApo(filterLine(1, QStringLiteral("ON LS Fc 5000 Hz Gain 20 dB Q 0.1")),
                                              QStringLiteral("x"), nullptr);
        QVERIFY(preset);
        QCOMPARE(preset->bands.first().freq, 24000.0);
        QCOMPARE(presetFromVariant(toVariant(*preset)).bands.size(), 1);
    }

    void crLineEndingsRead()
    {
        const auto preset = parseEqualizerApo(
            QStringLiteral("Preamp: -3 dB\rFilter 1: ON PK Fc 100 Hz Gain 2 dB Q 1\rFilter 2: ON PK Fc 200 Hz Gain 1 dB Q 1\r"),
            QStringLiteral("x"), nullptr);
        QVERIFY(preset);
        QCOMPARE(preset->preampDb, -3.0);
        QCOMPARE(preset->bands.size(), 2);
    }

    void perChannelFiltersAreRefused()
    {
        const QString filter = filterLine(1, QStringLiteral("ON PK Fc 100 Hz Gain 2 dB Q 1"));
        QCOMPARE(parseError(QStringLiteral("Channel: L\n") + filter),
                 QStringLiteral("Per-channel filters are not supported"));
        QCOMPARE(parseError(filter + QStringLiteral("Channel: R C\n") + filter),
                 QStringLiteral("Per-channel filters are not supported"));
        QCOMPARE(parseError(QStringLiteral("Channel: L R C\n") + filter),
                 QStringLiteral("Per-channel filters are not supported"));
        QCOMPARE(parseError(QStringLiteral("Channel: L L\n") + filter),
                 QStringLiteral("Per-channel filters are not supported"));
        QCOMPARE(parseError(QStringLiteral("Channel:\n") + filter),
                 QStringLiteral("Per-channel filters are not supported"));
        QVERIFY(parseEqualizerApo(QStringLiteral("Channel: all\n") + filter, QStringLiteral("x"), nullptr));
        QVERIFY(parseEqualizerApo(QStringLiteral("Channel: L R\n") + filter, QStringLiteral("x"), nullptr));
        QVERIFY(parseEqualizerApo(QStringLiteral("Channel: r l\n") + filter, QStringLiteral("x"), nullptr));
    }

    void aLoudPreampIsRefused()
    {
        const QString filter = filterLine(1, QStringLiteral("ON PK Fc 100 Hz Gain 2 dB Q 1"));
        QCOMPARE(parseError(QStringLiteral("Preamp: 13 dB\n") + filter),
                 QStringLiteral("Preamp is out of range"));
        QCOMPARE(parseError(QStringLiteral("Preamp: loud\n") + filter),
                 QStringLiteral("Preamp is out of range"));
    }

    static QVariantMap storedBand(const QString& type, double freq, double gainDb, double q)
    {
        return {{QStringLiteral("type"), type}, {QStringLiteral("freq"), freq},
                {QStringLiteral("gainDb"), gainDb}, {QStringLiteral("q"), q}};
    }

    static QVariantMap stored(double preampDb, const QVariantList& bands)
    {
        return {{QStringLiteral("name"), QStringLiteral("x")},
                {QStringLiteral("preampDb"), preampDb},
                {QStringLiteral("bands"), bands}};
    }

    void anInvalidStoredPresetIsRefusedWhole_data()
    {
        const QVariantMap good = storedBand(QStringLiteral("highshelf"), 8000, -3, 0.7);
        QTest::addColumn<QVariantMap>("map");
        QTest::newRow("gain") << stored(-3, {good, storedBand(QStringLiteral("peak"), 100, 30, 1)});
        QTest::newRow("type") << stored(-3, {good, storedBand(QStringLiteral("lowpass"), 100, 1, 1)});
        QTest::newRow("freq") << stored(-3, {good, storedBand(QStringLiteral("peak"), 5, 1, 1)});
        QTest::newRow("q") << stored(-3, {good, storedBand(QStringLiteral("peak"), 100, 1, 0)});
        QTest::newRow("preamp") << stored(40, {good});
        QVariantMap noNumber = stored(-3, {good});
        noNumber.insert(QStringLiteral("preampDb"), QStringLiteral("loud"));
        QTest::newRow("preamp not a number") << noNumber;
        QVariantList many;
        for (int i = 0; i < 21; ++i)
            many.append(good);
        QTest::newRow("21 bands") << stored(-3, many);
    }

    void anInvalidStoredPresetIsRefusedWhole()
    {
        QFETCH(QVariantMap, map);
        const PeqPreset preset = presetFromVariant(map);
        QVERIFY(preset.bands.isEmpty());
        QCOMPARE(preset.preampDb, 0.0);
    }

    void aPresetRoundTripsThroughItsMap()
    {
        const auto preset = parseEqualizerApo(tenFilters(), QStringLiteral("HD 600"), nullptr);
        QVERIFY(preset);

        const QVariantMap map = toVariant(*preset);
        QCOMPARE(map.value(QStringLiteral("name")).toString(), QStringLiteral("HD 600"));
        QCOMPARE(map.value(QStringLiteral("preampDb")).toDouble(), -6.2);
        const QVariantList bands = map.value(QStringLiteral("bands")).toList();
        QCOMPARE(bands.size(), 10);
        const QVariantMap first = bands.first().toMap();
        QCOMPARE(first.value(QStringLiteral("type")).toString(), QStringLiteral("lowshelf"));
        QCOMPARE(first.value(QStringLiteral("freq")).toDouble(), 105.0);
        QCOMPARE(first.value(QStringLiteral("gainDb")).toDouble(), 4.3);
        QCOMPARE(first.value(QStringLiteral("q")).toDouble(), 0.70);
        QCOMPARE(bands.at(1).toMap().value(QStringLiteral("type")).toString(), QStringLiteral("peak"));
        QCOMPARE(bands.last().toMap().value(QStringLiteral("type")).toString(), QStringLiteral("highshelf"));

        const PeqPreset back = presetFromVariant(map);
        QCOMPARE(back.name, preset->name);
        QCOMPARE(back.preampDb, preset->preampDb);
        QCOMPARE(back.bands.size(), preset->bands.size());
        for (qsizetype i = 0; i < back.bands.size(); ++i) {
            QCOMPARE(back.bands.at(i).type, preset->bands.at(i).type);
            QCOMPARE(back.bands.at(i).freq, preset->bands.at(i).freq);
            QCOMPARE(back.bands.at(i).gainDb, preset->bands.at(i).gainDb);
            QCOMPARE(back.bands.at(i).q, preset->bands.at(i).q);
        }
    }
};

QTEST_GUILESS_MAIN(TstParametricEq)
#include "tst_parametriceq.moc"
