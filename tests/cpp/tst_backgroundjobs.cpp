#include <QGuiApplication>
#include <QJsonObject>
#include <QSignalSpy>
#include <QTest>
#include <QWindow>
#include "BackgroundJobs.h"

class TstBackgroundJobs : public QObject {
    Q_OBJECT
    struct Rig {
        BackgroundJobs jobs;
        QWindow main, mini, settings;
        int quits = 0;
        QStringList told;
        QList<bool> quitOnLast;
        Rig() {
            jobs.windows = [this] { return QList<QWindow*>{&main, &mini, &settings}; };
            jobs.quit = [this] { quits++; };
            jobs.notifyDone = [this](const QString& d) { told << d; };
            jobs.quitOnLastWindowClosed = [this](bool on) { quitOnLast << on; };
            main.show();
            settings.show();
        }
    };
    static QJsonObject state(bool scan, bool all) { return {{"scan", scan}, {"downloadAll", all}}; }

private slots:
    void busyFollowsTheSidecar() {
        Rig r;
        QSignalSpy changed(&r.jobs, &BackgroundJobs::changed);
        QVERIFY(!r.jobs.busy());
        r.jobs.read(state(true, false));
        QVERIFY(r.jobs.busy() && r.jobs.scanning());
        r.jobs.read(state(true, false));
        QCOMPARE(changed.count(), 1);
        r.jobs.read(state(false, true));
        QVERIFY(r.jobs.busy() && r.jobs.downloadingAll());
        r.jobs.read({});
        QVERIFY(!r.jobs.busy());
        QCOMPARE(r.quits, 0);
    }

    void finishHidesEveryWindowAndQuitsWhenDone() {
        Rig r;
        r.jobs.read(state(true, true));
        r.jobs.finishInBackground();
        QVERIFY(r.jobs.finishing());
        QVERIFY(!r.main.isVisible() && !r.settings.isVisible());
        QCOMPARE(r.quitOnLast, QList<bool>{false});
        r.jobs.read(state(false, true));
        QCOMPARE(r.quits, 0);
        r.jobs.read(state(false, false));
        QCOMPARE(r.quits, 1);
        QCOMPARE(r.told, QStringList{"Library scan and Download all finished"});
    }

    void finishWithNothingRunningQuitsAtOnce() {
        Rig r;
        r.jobs.finishInBackground();
        QCOMPARE(r.quits, 1);
        QVERIFY(r.told.isEmpty());
    }

    void reattachShowsTheWindowsThatWereOpen() {
        Rig r;
        r.jobs.read(state(true, false));
        QVERIFY(!r.jobs.reattach());
        r.jobs.finishInBackground();
        QVERIFY(r.jobs.reattach());
        QVERIFY(!r.jobs.finishing());
        QVERIFY(r.main.isVisible() && r.settings.isVisible());
        QVERIFY(!r.mini.isVisible());
        QCOMPARE(r.quitOnLast, (QList<bool>{false, true}));
        r.jobs.read(state(false, false));
        QCOMPARE(r.quits, 0);
    }

    void aQuitIsNeverAskedAbout() {
        Rig r;
        r.jobs.read(state(true, false));
        QEvent quit(QEvent::Quit), other(QEvent::Close);
        QVERIFY(!r.jobs.eventFilter(&r.main, &quit));
        QVERIFY(!r.jobs.quitting());
        QVERIFY(!r.jobs.eventFilter(qApp, &other));
        QVERIFY(!r.jobs.quitting());
        QVERIFY(!r.jobs.eventFilter(qApp, &quit));
        QVERIFY(r.jobs.quitting());
        QTRY_VERIFY(!r.jobs.quitting());
    }

    void aJobStartedWhileFinishingIsWaitedFor() {
        Rig r;
        r.jobs.read(state(true, false));
        r.jobs.finishInBackground();
        r.jobs.read(state(true, true));
        r.jobs.read(state(false, true));
        QCOMPARE(r.quits, 0);
        r.jobs.read(state(false, false));
        QCOMPARE(r.quits, 1);
        QCOMPARE(r.told, QStringList{"Library scan and Download all finished"});
    }
};

QTEST_MAIN(TstBackgroundJobs)
#include "tst_backgroundjobs.moc"
