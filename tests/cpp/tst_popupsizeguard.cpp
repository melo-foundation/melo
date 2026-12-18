#include <QtTest>
#include <QWindow>
#include "PopupSizeGuard.h"

class TstPopupSizeGuard : public QObject {
    Q_OBJECT
private slots:
    void unsizedPopupGetsOnePixel() {
        PopupSizeGuard guard;
        QWindow pop;
        pop.setFlags(Qt::ToolTip | Qt::FramelessWindowHint);
        pop.resize(200, 0);
        QTest::ignoreMessage(QtWarningMsg, "popup  shown at 200x0");
        QShowEvent show;
        QVERIFY(!guard.eventFilter(&pop, &show));
        QCOMPARE(pop.size(), QSize(200, 1));
    }
    void sizedPopupAndToplevelAreLeft() {
        PopupSizeGuard guard;
        QShowEvent show;
        QWindow pop;
        pop.setFlags(Qt::ToolTip | Qt::FramelessWindowHint);
        pop.resize(200, 120);
        guard.eventFilter(&pop, &show);
        QCOMPARE(pop.size(), QSize(200, 120));
        QWindow top;
        top.resize(0, 0);
        guard.eventFilter(&top, &show);
        QCOMPARE(top.size(), QSize(0, 0));
    }
};

QTEST_MAIN(TstPopupSizeGuard)
#include "tst_popupsizeguard.moc"
