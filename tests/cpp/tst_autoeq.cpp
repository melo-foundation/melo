#include <QtTest>
#include "AutoEqLibrary.h"
#include "AutoEqList.h"

#include <QFile>
#include <QFontMetricsF>
#include <QRegularExpression>
#include <QSet>
#include <cmath>

class TstAutoEq : public QObject {
    Q_OBJECT

    static void compareBands(const PeqPreset& a, const PeqPreset& b)
    {
        QCOMPARE(a.name, b.name);
        QCOMPARE(a.preampDb, b.preampDb);
        QCOMPARE(a.bands.size(), b.bands.size());
        for (qsizetype i = 0; i < a.bands.size(); ++i) {
            QCOMPARE(a.bands[i].type, b.bands[i].type);
            QCOMPARE(a.bands[i].freq, b.bands[i].freq);
            QCOMPARE(a.bands[i].gainDb, b.bands[i].gainDb);
            QCOMPARE(a.bands[i].q, b.bands[i].q);
        }
    }

    static QStringList shippedLines()
    {
        QFile f(QStringLiteral(":/melo/autoeq/autoeq.tsv"));
        if (!f.open(QIODevice::ReadOnly))
            return {};
        return QString::fromUtf8(f.readAll()).split(u'\n', Qt::SkipEmptyParts);
    }

    static QVariantMap row(const QString& value, const QString& label, const QString& sub = {})
    {
        return {{QStringLiteral("value"), value}, {QStringLiteral("label"), label}, {QStringLiteral("sub"), sub}};
    }
    static QStringList column(const AutoEqList& list, int role)
    {
        QStringList out;
        for (int i = 0; i < list.rowCount(); ++i)
            out.append(list.data(list.index(i), role).toString());
        return out;
    }

private slots:
    void aChosenHeadphoneNamesItselfUnread()
    {
        QCOMPARE(AutoEqLibrary::reads(), 0);
        AutoEqList list;
        list.setHead({row(QString(), QStringLiteral("Off"))});
        QCOMPARE(list.count(), 1);
        QCOMPARE(list.labelOf(QString()), QStringLiteral("Off"));
        QCOMPARE(list.labelOf(QStringLiteral("autoeq:oratory1990/over-ear/Sennheiser HD 650")),
                 QStringLiteral("Sennheiser HD 650"));
        QCOMPARE(list.labelOf(QStringLiteral("autoeq:oratory1990")), QString());
        QCOMPARE(list.labelOf(QStringLiteral("HD 600")), QString());
        QCOMPARE(AutoEqLibrary::reads(), 0);
    }

    void theCommitIsKnownUnread()
    {
        QCOMPARE(AutoEqLibrary::commit(), shippedLines().first().mid(QStringLiteral("# AutoEq ").size()));
    }

    void prepareReadsOnAWorker()
    {
        AutoEqList list;
        list.prepare();
        QTRY_COMPARE(AutoEqLibrary::reads(), 1);
        QCOMPARE(list.count(), 0);
        list.filter(QString());
        QCOMPARE(list.count(), AutoEqLibrary::entries().size());
        QCOMPARE(AutoEqLibrary::reads(), 1);
    }

    void theListFiltersOnNameAndSource()
    {
        AutoEqList list;
        list.setHead({row(QString(), QStringLiteral("Off")), row(QStringLiteral("HD 600"), QStringLiteral("HD 600"), QStringLiteral("Imported"))});
        list.setTail({row(QStringLiteral("/import"), QStringLiteral("Import\u2026"))});
        list.filter(QString());
        const int all = list.count();
        QCOMPARE(all, AutoEqLibrary::entries().size() + 3);
        QCOMPARE(column(list, AutoEqList::LabelRole).first(), QStringLiteral("Off"));
        QCOMPARE(column(list, AutoEqList::LabelRole).last(), QStringLiteral("Import\u2026"));
        QCOMPARE(list.valueAt(2), QStringLiteral("autoeq:") + AutoEqLibrary::entries().first().key);

        list.filter(QStringLiteral("650"));
        QVERIFY(list.count() > 0 && list.count() < 50);
        for (int i = 0; i < list.count(); ++i) {
            const QString hay = (list.data(list.index(i), AutoEqList::LabelRole).toString() + u' '
                                 + list.data(list.index(i), AutoEqList::SubRole).toString()).toLower();
            QVERIFY2(hay.contains(u"650"), qPrintable(hay));
        }
        const int hd650 = list.indexOf(QStringLiteral("autoeq:oratory1990/over-ear/Sennheiser HD 650"));
        QVERIFY(hd650 >= 0);
        QCOMPARE(list.data(list.index(hd650), AutoEqList::LabelRole).toString(), QStringLiteral("Sennheiser HD 650"));
        QCOMPARE(list.data(list.index(hd650), AutoEqList::SubRole).toString(), QStringLiteral("oratory1990"));
        QCOMPARE(list.valueAt(hd650), QStringLiteral("autoeq:oratory1990/over-ear/Sennheiser HD 650"));
        QCOMPARE(list.indexOf(QString()), -1);

        list.filter(QStringLiteral("ORATORY1990 hd 650"));
        QCOMPARE(column(list, AutoEqList::LabelRole), QStringList{QStringLiteral("Sennheiser HD 650")});
        list.filter(QStringLiteral("in-ear"));
        QVERIFY(list.count() > 0);
        for (int i = 0; i < list.count(); ++i) {
            const QString hay = (list.data(list.index(i), AutoEqList::LabelRole).toString() + u' '
                                 + list.data(list.index(i), AutoEqList::SubRole).toString()).toLower();
            QVERIFY2(hay.contains(u"in-ear"), qPrintable(hay));
        }
        list.filter(QStringLiteral("imported"));
        QCOMPARE(column(list, AutoEqList::LabelRole), QStringList{QStringLiteral("HD 600")});
        list.filter(QStringLiteral("import"));
        QVERIFY(column(list, AutoEqList::LabelRole).contains(QStringLiteral("Import\u2026")));
        list.filter(QStringLiteral("imported"));
        list.setHead({row(QString(), QStringLiteral("Off"))});
        QCOMPARE(list.count(), 0);
    }

    void theWidestRowIsMeasured()
    {
        AutoEqList list;
        const QString cjk = QStringLiteral("\u65e5\u672c\u8a9e\u65e5\u672c\u8a9e\u65e5\u672c\u8a9e\u65e5\u672c\u8a9e");
        list.setHead({row(QString(), QStringLiteral("Off")), row(QStringLiteral("a"), cjk), row(QStringLiteral("b"), QString(40, u'W'))});
        QFont label;
        label.setPixelSize(11);
        QFont sub(QStringLiteral("monospace"));
        sub.setPixelSize(10);
        const QFontMetricsF lm(label), sm(sub);
        qreal brute = 0;
        const auto measure = [&](const QString& l, const QString& s) {
            brute = std::max(brute, std::ceil(lm.horizontalAdvance(l)) + std::ceil(sm.horizontalAdvance(s)));
        };
        measure(QStringLiteral("Off"), {});
        measure(cjk, {});
        measure(QString(40, u'W'), {});
        list.filter(QString());
        for (int i = 3; i < list.count(); ++i)
            measure(list.data(list.index(i), AutoEqList::LabelRole).toString(), list.data(list.index(i), AutoEqList::SubRole).toString());
        QCOMPARE(list.widest(label, sub), brute);
        list.setHead({});
        brute = 0;
        for (int i = 0; i < list.count(); ++i)
            measure(list.data(list.index(i), AutoEqList::LabelRole).toString(), list.data(list.index(i), AutoEqList::SubRole).toString());
        QCOMPARE(list.widest(label, sub), brute);
    }

    void aLineParsesLikeItsTextFile()
    {
        const QString line = QStringLiteral("Sennheiser HD 650\toratory1990\tover-ear\t-6.1\t"
                                            "L105,6.1,0.70\tP219,-2.4,0.46\tP2281,2.8,0.63\tH10000,4.8,0.70\t"
                                            "P9012,-2.7,3.94\tP25,20.0,0.18");
        const QString text = QStringLiteral(
            "Preamp: -6.1 dB\n"
            "Filter 1: ON LSC Fc 105 Hz Gain 6.1 dB Q 0.70\n"
            "Filter 2: ON PK Fc 219 Hz Gain -2.4 dB Q 0.46\n"
            "Filter 3: ON PK Fc 2281 Hz Gain 2.8 dB Q 0.63\n"
            "Filter 4: ON HSC Fc 10000 Hz Gain 4.8 dB Q 0.70\n"
            "Filter 5: ON PK Fc 9012 Hz Gain -2.7 dB Q 3.94\n"
            "Filter 6: ON PK Fc 25 Hz Gain 20.0 dB Q 0.18\n");
        const auto fromLine = parseAutoEqLine(line);
        QString error;
        const auto fromText = parseEqualizerApo(text, QStringLiteral("Sennheiser HD 650"), &error);
        QVERIFY(fromLine);
        QVERIFY2(fromText, qPrintable(error));
        compareBands(*fromLine, *fromText);
        QCOMPARE(fromLine->bands.first().type, PeqType::LowShelf);
        QCOMPARE(fromLine->bands.at(3).type, PeqType::HighShelf);
    }

    void aGivenLineParsesLikeItsFile()
    {
        const QString dir = qEnvironmentVariable("MELO_AUTOEQ_PAIR");
        if (dir.isEmpty())
            QSKIP("no pair given");
        QFile line(dir + QStringLiteral("/line.tsv")), file(dir + QStringLiteral("/file.txt"));
        QVERIFY(line.open(QIODevice::ReadOnly) && file.open(QIODevice::ReadOnly));
        const auto fromLine = parseAutoEqLine(QString::fromUtf8(line.readAll()).trimmed());
        QVERIFY(fromLine);
        QString error;
        const auto fromFile = parseEqualizerApo(QString::fromUtf8(file.readAll()), fromLine->name, &error);
        QVERIFY2(fromFile, qPrintable(error));
        compareBands(*fromLine, *fromFile);
    }

    void aBadLineIsRefused_data()
    {
        QTest::addColumn<QString>("line");
        const QString head = QStringLiteral("Phone\tsrc\tin-ear\t-6.0\t");
        QTest::newRow("unknown band letter") << head + QStringLiteral("X105,1,1");
        QTest::newRow("lower-case letter") << head + QStringLiteral("p105,1,1");
        QTest::newRow("missing field") << head + QStringLiteral("P105,1");
        QTest::newRow("extra field") << head + QStringLiteral("P105,1,1,1");
        QTest::newRow("empty band") << head + QStringLiteral("P105,1,1\t");
        QTest::newRow("not a number") << head + QStringLiteral("P1k,1,1");
        QTest::newRow("a unit") << head + QStringLiteral("P105Hz,1,1");
        QTest::newRow("out of range") << head + QStringLiteral("P105,30,1");
        QTest::newRow("no bands") << QStringLiteral("Phone\tsrc\tin-ear\t-6.0");
        QTest::newRow("no preamp") << QStringLiteral("Phone\tsrc\tin-ear\tP105,1,1");
        QTest::newRow("preamp not a number") << QStringLiteral("Phone\tsrc\tin-ear\tx\tP105,1,1");
        QTest::newRow("no name") << QStringLiteral("\tsrc\tin-ear\t-6.0\tP105,1,1");
        QTest::newRow("the header") << QStringLiteral("# AutoEq 7ae0f56d53074872b028649617a22bbb4232feb7");
        QTest::newRow("21 bands") << head + QStringList(21, QStringLiteral("P105,1,1")).join(u'\t');
    }

    void aBadLineIsRefused()
    {
        QFETCH(QString, line);
        QVERIFY(!parseAutoEqLine(line));
    }

    void theShippedListLoads()
    {
        const QStringList lines = shippedLines();
        QVERIFY(!lines.isEmpty());
        static const QRegularExpression header(QStringLiteral("^# AutoEq [0-9a-f]{40}$"));
        QVERIFY2(header.match(lines.first()).hasMatch(), qPrintable(lines.first()));

        const QList<AutoEqEntry> entries = AutoEqLibrary::entries();
        QVERIFY2(entries.size() >= 8000, qPrintable(QString::number(entries.size())));
        QCOMPARE(entries.size(), lines.size() - 1);
        QSet<QString> keys;
        for (qsizetype i = 0; i < entries.size(); ++i) {
            const AutoEqEntry& e = entries.at(i);
            QCOMPARE(e.key, e.source + u'/' + e.rig + u'/' + e.name);
            QVERIFY2(!keys.contains(e.key), qPrintable(e.key));
            keys.insert(e.key);

            const auto preset = parseAutoEqLine(lines.at(i + 1));
            QVERIFY2(preset, qPrintable(lines.at(i + 1)));
            QCOMPARE(preset->name, e.name);
            QVERIFY(preset->bands.size() >= 1 && preset->bands.size() <= 20);
            QVERIFY(preset->preampDb >= -60 && preset->preampDb <= 12);
            for (const PeqBand& b : preset->bands) {
                QVERIFY(b.freq >= 10 && b.freq <= 24000);
                QVERIFY(b.gainDb >= -24 && b.gainDb <= 20);
                QVERIFY(b.q >= 0.1 && b.q <= 20);
            }
        }
    }

    void entriesAreReadOnceWhileHeld()
    {
        const auto held = AutoEqLibrary::held();
        const int was = AutoEqLibrary::reads();
        AutoEqLibrary::entries();
        QCOMPARE(AutoEqLibrary::reads(), was);
    }

    void aReleasedListReadsAgain()
    {
        AutoEqList list;
        QSignalSpy finished(&list, &AutoEqList::readFinished);
        const auto readEnds = [&finished](int n) {
            while (finished.count() < n && finished.wait(std::chrono::minutes(2))) {}
            return finished.count() == n;
        };
        list.setHead({row(QString(), QStringLiteral("Off"))});
        list.prepare();
        list.filter(QString());
        QVERIFY(list.count() > 1);
        const int was = AutoEqLibrary::reads();
        list.release();
        QCOMPARE(list.count(), 1);
        QCOMPARE(list.labelOf(QString()), QStringLiteral("Off"));
        list.filter(QStringLiteral("650"));
        QCOMPARE(AutoEqLibrary::reads(), was + 1);
        QVERIFY(list.indexOf(QStringLiteral("autoeq:oratory1990/over-ear/Sennheiser HD 650")) >= 0);
        const auto letGo = [] {
            const int before = AutoEqLibrary::reads();
            AutoEqLibrary::held();
            return AutoEqLibrary::reads() == before + 1;
        };
        list.release();
        list.prepare();
        list.release();
        QVERIFY(readEnds(2));
        QVERIFY(letGo());
        list.prepare();
        QVERIFY(readEnds(3));
        list.release();
        QVERIFY(letGo());
        list.prepare();
        list.release();
        list.prepare();
        QVERIFY(readEnds(4));
        const int kept = AutoEqLibrary::reads();
        list.filter(QStringLiteral("650"));
        QCOMPARE(AutoEqLibrary::reads(), kept);
        list.release();
        list.prepare();
        list.release();
        list.filter(QStringLiteral("650"));
        QVERIFY(list.indexOf(QStringLiteral("autoeq:oratory1990/over-ear/Sennheiser HD 650")) >= 0);
    }

    void aKeyFindsItsPreset()
    {
        const QList<AutoEqEntry> entries = AutoEqLibrary::entries();
        QVERIFY(!entries.isEmpty());
        const auto first = AutoEqLibrary::preset(entries.first().key);
        QVERIFY(first);
        QCOMPARE(first->name, entries.first().name);
        compareBands(*first, *parseAutoEqLine(shippedLines().at(1)));

        const AutoEqEntry& last = entries.last();
        const auto lastPreset = AutoEqLibrary::preset(last.key);
        QVERIFY(lastPreset);
        compareBands(*lastPreset, *parseAutoEqLine(shippedLines().last()));

        QVERIFY(!AutoEqLibrary::preset(QStringLiteral("nobody/over-ear/No Such Phone")));
        QVERIFY(!AutoEqLibrary::preset(first->name));
        QVERIFY(!AutoEqLibrary::preset(entries.first().key.chopped(1)));
    }
};

QTEST_MAIN(TstAutoEq)
#include "tst_autoeq.moc"
