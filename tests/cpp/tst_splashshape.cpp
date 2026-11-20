#include <QtTest>

#include "../../src/core/SplashShape.h"

// The splash with no X compositor (SplashShape.h): found by the CM selection's
// owner, and cut to the still's alpha.
class TstSplashShape : public QObject {
    Q_OBJECT

private slots:
    static bool same(const QRegion& a, const QRegion& b) { return a.xored(b).isEmpty(); }

    void asksForTheScreensSelection() {
        QByteArray asked;
        const auto owner = [&asked](const QByteArray& name) -> quint32 { asked = name; return 0; };
        x11CompositorOwned(1, owner);
        QCOMPARE(asked, QByteArray("_NET_WM_CM_S1"));
    }

    void noOwnerIsNoCompositor() {
        QVERIFY(!x11CompositorOwned(0, [](const QByteArray&) -> quint32 { return 0; }));
    }

    void anOwnerIsACompositor() {
        QVERIFY(x11CompositorOwned(0, [](const QByteArray& n) -> quint32 {
            return n == "_NET_WM_CM_S0" ? 0x400001 : 0;
        }));
    }

    void anotherScreensOwnerIsNot() {
        QVERIFY(!x11CompositorOwned(0, [](const QByteArray& n) -> quint32 {
            return n == "_NET_WM_CM_S1" ? 0x400001 : 0;
        }));
    }

    // a still at 2x, see-through but for a 20x10 block at (40, 20)
    void shapeIsTheOpaquePixels() {
        QImage still(200, 100, QImage::Format_RGBA8888_Premultiplied);
        still.fill(Qt::transparent);
        for (int y = 40; y < 60; ++y)
            for (int x = 80; x < 120; ++x) still.setPixelColor(x, y, Qt::white);
        const QRegion r = splashShape(still, QSize(100, 50));
        QCOMPARE(r.boundingRect(), QRect(40, 20, 20, 10));
        QVERIFY(same(r, QRegion(40, 20, 20, 10)));
    }

    void faintPixelsAreOut() {
        QImage still(10, 10, QImage::Format_ARGB32);
        still.fill(QColor(255, 255, 255, 100));
        still.setPixelColor(3, 4, QColor(255, 255, 255, 200));
        QVERIFY(same(splashShape(still, QSize(10, 10)), QRegion(3, 4, 1, 1)));
    }

    void twoRunsOnARow() {
        QImage still(10, 1, QImage::Format_ARGB32);
        still.fill(Qt::transparent);
        for (int x : {1, 2, 6}) still.setPixelColor(x, 0, Qt::black);
        QVERIFY(same(splashShape(still, QSize(10, 1)), QRegion(1, 0, 2, 1) + QRegion(6, 0, 1, 1)));
    }

    void noStillIsNoShape() {
        QVERIFY(splashShape(QImage(), QSize(560, 200)).isEmpty());
    }
};

QTEST_GUILESS_MAIN(TstSplashShape)
#include "tst_splashshape.moc"
