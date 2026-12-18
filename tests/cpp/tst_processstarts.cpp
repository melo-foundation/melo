#include <QtTest>
#include "../../src/core/ProcessStarts.h"

class TstProcessStarts : public QObject {
    Q_OBJECT
private slots:
    void initializeCarriesEveryCreationTime() {
        const QVariantMap snap{{"4242", "133800000000000000"}, {"7", "1"}};
        const QJsonObject p = withProcessStarts({{"dataDir", "x"}}, [&] { return snap; });
        QCOMPARE(p.value("dataDir").toString(), QString("x"));
        QCOMPARE(p.value("processStarts").toObject().toVariantMap(), snap);
    }
    void anEmptySnapshotAddsNothing() {
        QVERIFY(!withProcessStarts({}, [] { return QVariantMap(); }).contains("processStarts"));
    }
    void aStartedBrowserGetsItsCreationTime() {
        qint64 asked = 0;
        const QJsonObject p = browserStartParams("signin/start", QJsonObject{{"browser", "Edge"}, {"browserPid", 4242}},
                                                 [&](qint64 pid) { asked = pid; return QStringLiteral("133800000000000000"); });
        QCOMPARE(asked, qint64(4242));
        QCOMPARE(p, (QJsonObject{{"pid", 4242}, {"start", "133800000000000000"}}));
    }
    void otherAnswersReadNothing() {
        int reads = 0;
        const auto read = [&](qint64) { ++reads; return QStringLiteral("1"); };
        QVERIFY(browserStartParams("cookies/status", QJsonObject{{"browserPid", 4242}}, read).isEmpty());
        QVERIFY(browserStartParams("signin/start", QJsonObject{{"browser", "Edge"}}, read).isEmpty());
        QVERIFY(browserStartParams("signin/start", QJsonObject{{"browserPid", 0}}, read).isEmpty());
        QCOMPARE(reads, 0);
        QVERIFY(browserStartParams("signin/start", QJsonObject{{"browserPid", 9}}, [](qint64) { return QString(); }).isEmpty());
    }
    void offWindowsNothingIsRead() {
#ifndef Q_OS_WIN
        QVERIFY(processStartsSnapshot().isEmpty());
        QVERIFY(processCreationTime(1).isEmpty());
#endif
    }
};

QTEST_GUILESS_MAIN(TstProcessStarts)
#include "tst_processstarts.moc"
