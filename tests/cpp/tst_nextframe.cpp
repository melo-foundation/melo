#include <QtTest>
#include <QQuickItem>
#include <QQuickWindow>
#include "NextFrame.h"

// A blur or contrast change reaches the screen with the surface's next commit:
// presentNextFrame has to swap a frame on an idle window under the basic loop.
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
        // drawn, then nothing more to draw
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

    // the trap: a bare requestUpdate renders and presents nothing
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
};

QTEST_MAIN(TestNextFrame)
#include "tst_nextframe.moc"
