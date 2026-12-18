#include <QtTest>
#include <cmath>
#include <QElapsedTimer>
#include <QQuickWindow>
#include "WindowMask.h"

static bool unshaped(const QRegion& m) { return m.isEmpty() || m == meloWindowMask(QRegion()); }

#include "WindowShapeItem.h"

class TestWindowShape : public QObject {
    Q_OBJECT

    static QVariantMap corners(const char* style, qreal size) {
        QVariantList cs;
        for (int i = 0; i < 4; ++i)
            cs << QVariantMap{{"style", QString::fromLatin1(style)}, {"size", size}};
        return QVariantMap{{"corners", cs}};
    }
    struct Rig {
        QQuickWindow win;
        WindowShapeItem* item;
        Rig(int w, int h, const QVariant& spec) {
            win.resize(w, h);
            item = new WindowShapeItem(win.contentItem());
            item->setSize(QSizeF(w, h));
            item->setSpec(spec);
            static_cast<QQmlParserStatus*>(item)->classBegin();
            static_cast<QQmlParserStatus*>(item)->componentComplete();
        }
    };

private slots:
    void readsAbsoluteAndRelativeCommands() {
        bool ok = false;
        const QPainterPath p = WindowShapeItem::parseSvgPath(QStringLiteral("M0 0 L10 0 l0 10 H0 z"), &ok);
        QVERIFY(ok);
        QCOMPARE(p.boundingRect(), QRectF(0, 0, 10, 10));
    }
    void readsPackedNumbersAndArcs() {
        bool ok = false;
        const QPainterPath p = WindowShapeItem::parseSvgPath(QStringLiteral("M0 5a5 5 0 016-5 4 4 0 0 1 4 5l-.5.5z"), &ok);
        QVERIFY(ok);
        QVERIFY(p.boundingRect().top() < 1.0);
        QVERIFY2(qAbs(p.boundingRect().right() - 10.13) < 0.05, qPrintable(QString::number(p.boundingRect().right())));
    }
    void refusesWhatDoesNotParse() {
        bool ok = true;
        WindowShapeItem::parseSvgPath(QStringLiteral("M0 0 L10"), &ok);
        QVERIFY(!ok);
    }
    void roundCornersKeepTheirSizeOnAnyWindow() {
        Rig r(400, 200, corners("round", 12));
        const QPainterPath o = r.item->outlineAt(400, 200);
        QVERIFY(o.contains(QPointF(200, 100)));
        QVERIFY(!o.contains(QPointF(1, 1)));
        QVERIFY(!o.contains(QPointF(399, 199)));
        QVERIFY(o.contains(QPointF(12, 1)));
    }
    void aCutCornerIsStraight() {
        Rig r(100, 100, corners("cut", 8));
        const QPainterPath o = r.item->outlineAt(100, 100);
        QVERIFY(!o.contains(QPointF(3, 3)));
        QVERIFY(o.contains(QPointF(5, 5)));
    }
    void aPathStretchesOnlyItsMiddle() {
        const QVariantMap spec{{"path", "M0 0 H40 L50 10 H70 L80 0 H120 V60 H0 Z"},
                               {"box", QVariantList{120, 60}}, {"slice", QVariantList{85, 15, 15, 15}}};
        Rig r(500, 300, spec);
        const QPainterPath o = r.item->outlineAt(500, 300);
        QVERIFY(!o.contains(QPointF(60, 5)));
        QVERIFY(o.contains(QPointF(300, 5)));
        QVERIFY(o.contains(QPointF(495, 295)));
    }
    void theInputRegionIsTheShape() {
        Rig r(200, 100, corners("round", 16));
        const QRegion m = r.win.mask();
        QVERIFY(!m.isEmpty());
        QVERIFY(!m.contains(QPoint(0, 0)));
        QVERIFY(m.contains(QPoint(100, 50)));
        QCOMPARE(r.win.property("meloShape").value<QRegion>(), m);
    }
    void aClickThroughWindowKeepsItsOwnMask() {
        Rig r(200, 100, QVariant());
        const QRegion off(-100, -100, 1, 1);
        r.win.setProperty("meloInputOff", true);
        r.win.setMask(off);
        r.item->setSpec(corners("round", 16));
        QCOMPARE(r.win.mask(), off);
        QVERIFY(!r.win.property("meloShape").value<QRegion>().contains(QPoint(0, 0)));
    }
    void aShapeSqueezesIntoAWindowShorterThanItsEdges() {
        const QVariantMap spec{{"path", "M0 0 H200 V150 L190 160 H20 L10 150 V0 Z"},
                               {"box", QVariantList{200, 160}}, {"slice", QVariantList{70, 70, 70, 70}}};
        Rig r(390, 90, spec);
        const QPainterPath o = r.item->outlineAt(390, 90);
        QVERIFY(o.contains(QPointF(195, 45)));
        QVERIFY2(!o.contains(QPointF(2, 88)), "the bottom left corner is cut");
        QVERIFY2(!o.contains(QPointF(388, 88)), "...and the bottom right one");
        const QRegion m = r.win.mask();
        QVERIFY2(!m.contains(QPoint(2, 88)), "and the input region agrees");
    }
    void theBorderReadsTheEdgeTheMaskDraws_data() {
        QTest::addColumn<QString>("path");
        QTest::addColumn<QVariantList>("slice");
        QTest::newRow("a wedge in the middle")
            << QStringLiteral("M0 0 H200 V160 H0 V120 L30 80 L0 40 Z") << QVariantList{40, 30, 40, 30};
        QTest::newRow("Jigsaw")
            << QStringLiteral("M0 40 L40 0 H160 L200 40 V110 L176 134 V150 L190 160 "
                              "H60 a6 6 0 0 0 -12 0 a6 6 0 0 0 -12 0 H24 L0 136 V96 L26 76 L0 56 Z")
            << QVariantList{90, 44, 90, 40};
    }
    void theBorderReadsTheEdgeTheMaskDraws() {
        QFETCH(QString, path);
        QFETCH(QVariantList, slice);
        const QVariantMap spec{{"path", path}, {"box", QVariantList{200, 160}}, {"slice", slice}};
        for (const QSize& size : {QSize(400, 650), QSize(800, 660), QSize(900, 300), QSize(390, 68)}) {
            Rig r(size.width(), size.height(), spec);
            const QPainterPath o = r.item->outlineAt(size.width(), size.height());
            QVERIFY(!o.isEmpty());
            int checked = 0, disagreed = 0;
            QString worst;
            for (int gy = 0; gy < 60; ++gy)
                for (int gx = 0; gx < 60; ++gx) {
                    const QPointF at((gx + 0.5) * size.width() / 60.0, (gy + 0.5) * size.height() / 60.0);
                    const qreal d = r.item->distanceAt(at.x(), at.y());
                    if (qAbs(d) < 1.5) continue;
                    ++checked;
                    const bool kept = r.item->maskAt(at.x(), at.y());
                    if (kept == (d > 0)) continue;
                    ++disagreed;
                    if (worst.isEmpty())
                        worst = QStringLiteral("%1x%2: at %3,%4 the mask keeps %5 and the border reads %6")
                                .arg(size.width()).arg(size.height()).arg(at.x()).arg(at.y())
                                .arg(kept ? "it" : "nothing").arg(d);
                }
            QVERIFY(checked > 1000);
            QVERIFY2(disagreed == 0, qPrintable(worst));
        }
    }
    void theGrabRingFollowsTheEdge() {
        const QVariantMap spec{{"path", QStringLiteral("M0 40 L40 0 H160 L200 40 V110 L176 134 V150 L190 160 "
                                                       "H60 a6 6 0 0 0 -12 0 a6 6 0 0 0 -12 0 H24 L0 136 V96 L26 76 L0 56 Z")},
                               {"box", QVariantList{200, 160}}, {"slice", QVariantList{90, 44, 90, 40}},
                               {"fit", QStringLiteral("crop")}};
        Rig r(800, 660, spec);
        QObject* ring = r.item->property("edgeRing").value<QObject*>();
        QVERIFY(ring);
        const QPainterPath o = r.item->outlineAt(800, 660);
        int on = 0, off = 0;
        for (int i = 0; i <= 200; ++i) {
            const QPointF at = o.pointAtPercent(i / 200.0);
            const QPointF n = r.item->edgeNormalAt(at.x(), at.y());
            if (n.isNull()) continue;
            const QPointF in = at - n * 3;
            bool got = false;
            QMetaObject::invokeMethod(ring, "contains", Q_RETURN_ARG(bool, got), Q_ARG(QPointF, in));
            if (got) ++on; else ++off;
            const QPointF deep = at - n * 40;
            bool deepGot = true;
            QMetaObject::invokeMethod(ring, "contains", Q_RETURN_ARG(bool, deepGot), Q_ARG(QPointF, deep));
            QVERIFY(!deepGot || r.item->distanceAt(deep.x(), deep.y()) <= r.item->grabRing());
        }
        QVERIFY2(off * 20 < on, qPrintable(QStringLiteral("%1 of %2 points on the edge had no grab").arg(off).arg(on + off)));
        QVERIFY(r.item->edgeNormalAt(2, 330).x() < -0.8);
        QVERIFY(r.item->edgeNormalAt(798, 330).x() > 0.8);
        QVERIFY(r.item->edgeNormalAt(400, 658).y() > 0.8);
    }
    void theFieldReadsTheDistance() {
        Rig r(400, 300, corners("round", 24));
        QVERIFY(r.item->hasShape());
        QVERIFY(qAbs(r.item->distanceAt(10, 150) - 10) < 0.6);
        QVERIFY(qAbs(r.item->distanceAt(200, 5) - 5) < 0.6);
        QVERIFY(r.item->distanceAt(1, 1) < 0);
        QVERIFY(r.item->distanceAt(200, 150) > 30);
    }
    void anImageShapeIsItsAlpha() {
        QImage pic(40, 40, QImage::Format_ARGB32);
        pic.fill(QColor(255, 0, 0, 0));
        for (int y = 0; y < 40; ++y)
            for (int x = 0; x < 40; ++x)
                if (x + y < 60) pic.setPixelColor(x, y, QColor(0, 0, 255, 200));
        QByteArray png;
        QBuffer buf(&png);
        QVERIFY(buf.open(QIODevice::WriteOnly) && pic.save(&buf, "PNG"));
        const QVariantMap spec{{"image", QStringLiteral("data:image/png;base64,") + QString::fromLatin1(png.toBase64())}};
        Rig r(40, 40, spec);
        QVERIFY(r.item->hasShape());
        QVERIFY(r.item->maskAt(5, 5));
        QVERIFY(!r.item->maskAt(35, 35));
        QVERIFY(r.item->distanceAt(5, 5) > 0);
        QVERIFY(r.item->distanceAt(38, 38) < 0);
        const QRegion m = r.win.mask();
        QVERIFY(m.contains(QPoint(5, 5)));
        QVERIFY(!m.contains(QPoint(35, 35)));
    }
    void aShapeWornAgainReadsTheSameField() {
        const QList<QPointF> at{{1, 1}, {3, 3}, {10, 150}, {200, 5}, {6, 6}, {12, 2}, {399, 299}, {390, 10}, {200, 150}};
        const auto read = [&](WindowShapeItem* it) { QList<qreal> d; for (const QPointF& p : at) d << it->distanceAt(p.x(), p.y()); return d; };
        Rig r(400, 300, corners("round", 24));
        const QList<qreal> round = read(r.item);
        const QSize size = r.item->fieldSize();
        r.item->setSpec(corners("cut", 40));
        const QList<qreal> cut = read(r.item);
        QVERIFY(cut != round);
        const int gen = r.item->generation();
        QElapsedTimer t;
        t.start();
        r.item->setSpec(corners("round", 24));
        qInfo("round corners again: %lld us", t.nsecsElapsed() / 1000);
        QCOMPARE(read(r.item), round);
        QCOMPARE(r.item->fieldSize(), size);
        QVERIFY(r.item->generation() > gen);
        Rig other(400, 300, corners("round", 24));
        QCOMPARE(read(other.item), round);
        r.item->setSpec(corners("cut", 40));
        QCOMPARE(read(r.item), cut);
    }
    void aFieldAtSizeWaitsWhileInactive() {
        const QVariantMap spec{{"path", "M0 0 H40 L50 10 H70 L80 0 H120 V60 H0 Z"},
                               {"box", QVariantList{120, 60}}, {"slice", QVariantList{15, 15, 15, 15}}};
        Rig r(500, 300, spec);
        const auto at = [&](int w, int h) { const qreal d = r.win.effectiveDevicePixelRatio();
                                            return QSize(int(std::ceil(w * d)), int(std::ceil(h * d))); };
        QCOMPARE(r.item->fieldSlices(), QRectF(0, 0, 0, 0));
        QCOMPARE(r.item->fieldSize(), at(500, 300));
        r.item->setActive(false);
        r.item->setSize(QSizeF(800, 500));
        QTest::qWait(150);
        QCOMPARE(r.item->fieldSize(), at(500, 300));
        r.item->setActive(true);
        QCOMPARE(r.item->fieldSize(), at(800, 500));
        QVERIFY(r.item->distanceAt(1, 250) < 3);
        QVERIFY(r.item->distanceAt(400, 250) > 30);
    }
    void noShapeIsTheWholeWindow() {
        Rig r(200, 100, corners("square", 0));
        QVERIFY(!r.item->hasShape());
        QVERIFY(unshaped(r.win.mask()));
    }
};

QTEST_MAIN(TestWindowShape)
#include "tst_windowmask.moc"
