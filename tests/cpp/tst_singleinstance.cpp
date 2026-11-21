#include <QCoreApplication>
#include <QTest>
#include <QThread>
#include "SingleInstance.h"

class TestSingleInstance : public QObject {
    Q_OBJECT
private slots:
    void aSecondLaunchHandsOverItsFilesThenRaises() {
        const QString name = QStringLiteral("melo-test-%1").arg(QCoreApplication::applicationPid());
        MeloInstanceServer server;
        QVERIFY(server.listen(name));
        QStringList got;
        int raised = 0;
        server.onOpen = [&got](const QString& u) { got << u; };
        server.onRaise = [&raised, &got](const QByteArray&) { ++raised; got << QStringLiteral("raise"); };
        // the launch runs in a process of its own; a thread keeps this event loop free to answer
        QThread* t = QThread::create([name] {
            meloRaiseRunning(name, 0, { QStringLiteral("file:///C:/Music/a b.mp3"), QStringLiteral("file:///home/u/c.flac") });
        });
        t->start();
        QTRY_COMPARE(raised, 1);
        t->wait();
        delete t;
        QCOMPARE(got, (QStringList{ QStringLiteral("file:///C:/Music/a b.mp3"), QStringLiteral("file:///home/u/c.flac"),
                                    QStringLiteral("raise") }));
    }
    void aBareLaunchOnlyRaises() {
        const QString name = QStringLiteral("melo-test-bare-%1").arg(QCoreApplication::applicationPid());
        MeloInstanceServer server;
        QVERIFY(server.listen(name));
        int opened = 0, raised = 0;
        server.onOpen = [&opened](const QString&) { ++opened; };
        server.onRaise = [&raised](const QByteArray&) { ++raised; };
        QThread* t = QThread::create([name] { meloRaiseRunning(name, 0); });
        t->start();
        QTRY_COMPARE(raised, 1);
        t->wait();
        delete t;
        QCOMPARE(opened, 0);
    }
};

QTEST_GUILESS_MAIN(TestSingleInstance)
#include "tst_singleinstance.moc"
