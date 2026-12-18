#include <QtTest>
#include <QQuickItem>
#include <QQuickWindow>
#include "NextFrame.h"

class TestNextFrame : public QObject {
    Q_OBJECT

    struct Rig {
        QQuickWindow win;
        int swaps = 0;
        Rig() {
            win.resize(200, 100);
            connect(&win, &QQuickWindow::frameSwapped, &win, [this] { ++swaps; },
                    Qt::DirectConnection);
            win.show();
        }
        bool idle() {
            if (!QTest::qWaitFor([this] { return swaps > 0; }, 3000)) return false;
            QTest::qWait(200);
            return true;
        }
    };

private slots:
    void initTestCase() {
        qputenv("QSG_RENDER_LOOP", "basic");
        Rig r;
        if (!r.idle()) QSKIP("no frames on this platform");
    }

    void requestUpdateSwapsNothing() {
        Rig r;
        QVERIFY(r.idle());
        const int before = r.swaps;
        r.win.requestUpdate();
        QTest::qWait(200);
        QCOMPARE(r.swaps, before);
    }

    void presentNextFrameSwapsOne() {
        Rig r;
        QVERIFY(r.idle());
        const int before = r.swaps;
        presentNextFrame(&r.win);
        QVERIFY(QTest::qWaitFor([&] { return r.swaps > before; }, 2000));
    }

    void applyWindowMaskSwapsOnlyOnChange() {
        Rig r;
        QVERIFY(r.idle());
        const QRegion off(-100, -100, 1, 1);
        const QRegion full(0, 0, 32767, 32767);

        int before = r.swaps;
        QVERIFY(applyWindowMask(&r.win, off, true));
        QCOMPARE(r.win.mask(), off);
        QVERIFY(QTest::qWaitFor([&] { return r.swaps > before; }, 2000));
        QTest::qWait(100);

        before = r.swaps;
        QVERIFY(!applyWindowMask(&r.win, off, true));
        QTest::qWait(150);
        QCOMPARE(r.swaps, before);

        before = r.swaps;
        QVERIFY(applyWindowMask(&r.win, full, true));
        QCOMPARE(r.win.mask(), full);
        QVERIFY(QTest::qWaitFor([&] { return r.swaps > before; }, 2000));
        QTest::qWait(100);

        before = r.swaps;
        QVERIFY(applyWindowMask(&r.win, off, false));
        QCOMPARE(r.win.mask(), off);
        QTest::qWait(150);
        QCOMPARE(r.swaps, before);
    }
};

QTEST_MAIN(TestNextFrame)
#include "tst_nextframe.moc"
