#include <QtTest>
#include "../../src/core/BrowserRegistry.h"

class TstBrowserRegistry : public QObject {
    Q_OBJECT
private slots:
    void signInStartCarriesTheSnapshot() {
        int reads = 0;
        const QVariantMap snap{{"AssocQueryString\\https|Executable", "C:\\Program Files\\Zen Browser\\zen.exe"}};
        const QVariantMap p = withBrowserRegistry("signin/start", {{"profile", "Default"}},
                                                  [&] { ++reads; return snap; });
        QCOMPARE(p.value("profile").toString(), QString("Default"));
        QCOMPARE(p.value("registry").toMap(), snap);
        QCOMPARE(reads, 1);
    }
    void discoveryCarriesTheSnapshot() {
        const QVariantMap snap{{"k|v", "d"}};
        QCOMPARE(withBrowserRegistry("signin/browsers", {}, [&] { return snap; }).value("registry").toMap(), snap);
    }
    void otherRpcsNeverReadTheRegistry() {
        int reads = 0;
        const QVariantMap p = withBrowserRegistry("cookies/status", {{"a", 1}}, [&] { ++reads; return QVariantMap{{"k|v", "d"}}; });
        QCOMPARE(reads, 0);
        QVERIFY(!p.contains("registry"));
    }
    void anEmptySnapshotAddsNothing() {
        QVERIFY(!withBrowserRegistry("signin/start", {}, [] { return QVariantMap(); }).contains("registry"));
    }
    void offWindowsTheSnapshotIsEmpty() {
#ifndef Q_OS_WIN
        QVERIFY(browserRegistrySnapshot().isEmpty());
#endif
    }
};

QTEST_GUILESS_MAIN(TstBrowserRegistry)
#include "tst_browserregistry.moc"
