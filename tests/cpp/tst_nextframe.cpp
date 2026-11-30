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

    // Wayland input-region changes (setInputEnabled / setInputRegion) commit on
    // the next frame; an idle window showing a static poster must swap one frame
    // when its mask changes and none when re-asked for the same mask.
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

        // Unchanged mask swaps nothing (preserves resize-silence rule)
        before = r.swaps;
        QVERIFY(!applyWindowMask(&r.win, off, true));
        QTest::qWait(150);
        QCOMPARE(r.swaps, before);

        // Restoring input swaps one frame to latch wl_surface.set_input_region
        before = r.swaps;
        QVERIFY(applyWindowMask(&r.win, full, true));
        QCOMPARE(r.win.mask(), full);
        QVERIFY(QTest::qWaitFor([&] { return r.swaps > before; }, 2000));
        QTest::qWait(100);

        // Non-Wayland (commit=false) updates the mask without scheduling a frame
        before = r.swaps;
        QVERIFY(applyWindowMask(&r.win, off, false));
        QCOMPARE(r.win.mask(), off);
        QTest::qWait(150);
        QCOMPARE(r.swaps, before);
    }
};

QTEST_MAIN(TestNextFrame)
#include "tst_nextframe.moc"
