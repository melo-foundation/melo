#include <QtTest>
#include <QJsonObject>
#include <climits>
#include "WindowDecl.h"
#include "WindowShape.h"

// A plugin window's manifest numbers at the edges of an int: the declaration
// check, the quantiser and the shape parser. A negative width must not overflow
// `want - base`, nor a 2^31-1 width once scaled.
// One polygon. Spelled QVariant(...): MSVC reads QVariantList{QVariantList{...}}
// as a copy, which hands over the coordinates as separate polygons.
static QVariantList one(const QVariantList& flat) { return QVariantList{QVariant(flat)}; }

class TestWindowDecl : public QObject {
    Q_OBJECT

    static QJsonObject decl(const QJsonValue& w, const QJsonValue& h, const QJsonObject& resize = {}) {
        QJsonObject d{{"id", "main"}, {"width", w}, {"height", h}};
        if (!resize.isEmpty()) d["resize"] = resize;
        return d;
    }

private slots:
    void aWindowInRangeIsAccepted() {
        QVERIFY(windowdecl::error(decl(275, 116)).isEmpty());
        QVERIFY(windowdecl::error(decl(16384, 1, {{"axes", "vh"}, {"stepW", 25}, {"minWidth", 275}})).isEmpty());
        QVERIFY(windowdecl::error(QJsonObject{{"width", 1}, {"height", 1}, {"shade", QJsonObject{{"height", 14}}}}).isEmpty());
        QVERIFY(windowdecl::error(decl(10, 10, {{"axes", "v"}, {"minHeight", 0}, {"stepH", 0}})).isEmpty());
    }

    void aSizeOutOfRangeIsRefused_data() {
        QTest::addColumn<QJsonObject>("d");
        QTest::newRow("width 0") << decl(0, 10);
        QTest::newRow("width -1") << decl(-1, 10);
        QTest::newRow("width INT_MIN") << decl(double(INT_MIN), 10);
        QTest::newRow("width INT_MAX") << decl(INT_MAX, 10);
        QTest::newRow("width 16385") << decl(16385, 10);
        QTest::newRow("width 2.5") << decl(2.5, 10);
        QTest::newRow("width 1e300") << decl(1e300, 10);
        QTest::newRow("width string") << decl("275", 10);
        QTest::newRow("no height") << QJsonObject{{"width", 10}};
        QTest::newRow("stepW INT_MAX") << decl(10, 10, {{"axes", "h"}, {"stepW", INT_MAX}});
        QTest::newRow("minHeight -5") << decl(10, 10, {{"axes", "v"}, {"minHeight", -5}});
        QTest::newRow("shade 0") << QJsonObject{{"width", 1}, {"height", 1}, {"shade", QJsonObject{{"height", 0}}}};
    }
    void aSizeOutOfRangeIsRefused() {
        QFETCH(QJsonObject, d);
        QVERIFY(!windowdecl::error(d).isEmpty());
    }

    // The quantiser stays in 1..16384 for any int, checked or not.
    void theQuantiserStaysInRangeForAnyInt() {
        const int edge[] = {INT_MIN, -16384, -1, 0, 1, 7, 275, 16383, 16384, 16385, INT_MAX};
        for (int declared : edge)
            for (int minimum : edge)
                for (int step : edge)
                    for (int req : edge)
                        for (bool free : {false, true}) {
                            const int v = windowdecl::quantiseAxis(req, declared, free, minimum, step);
                            QVERIFY2(v >= 1 && v <= windowdecl::kMaxWindowEdge,
                                     qPrintable(QStringLiteral("%1 from req %2 declared %3 min %4 step %5 free %6")
                                                    .arg(v).arg(req).arg(declared).arg(minimum).arg(step).arg(free)));
                        }
    }
    void theTopOfTheRangeStaysOnTheGrid() {
        const QJsonObject d = decl(275, 232, {{"axes", "v"}, {"stepH", 29}, {"minHeight", 116}});
        for (int h : {16384, 1 << 20, INT_MAX}) {
            const int got = windowdecl::quantiseSize(d, QSize(275, h)).height();
            QVERIFY(got <= windowdecl::kMaxWindowEdge);
            QCOMPARE((got - 116) % 29, 0);
        }
    }
    void theGridIsUnchangedInRange() {
        const QJsonObject d = decl(275, 116, {{"axes", "vh"}, {"stepW", 25}, {"stepH", 29},
                                              {"minWidth", 275}, {"minHeight", 116}});
        QCOMPARE(windowdecl::quantiseSize(d, QSize(300, 150)), QSize(300, 145));
        QCOMPARE(windowdecl::quantiseSize(d, QSize(10, 10)), QSize(275, 116));
        QCOMPARE(windowdecl::quantiseSize(decl(275, 116), QSize(999, 999)), QSize(275, 116));
    }

    // the shape parser bounds every coordinate before any arithmetic.
    void shapeCoordinatesAtTheLimitsDoNotOverflow() {
        int dropped = -1;
        const QVariantList huge = one({-1e300, 0, 1e300, 0, 0, 1e300});
        QVERIFY(windowShapeRegion(huge, &dropped).isEmpty());
        QCOMPARE(dropped, 1);
        const QVariantList edge = one({-32767, -32767, 32767, -32767, 32767, 32767, -32767, 32767});
        QCOMPARE(windowShapeRegion(edge, &dropped), QRegion(-32767, -32767, 65534, 65534));
        QCOMPARE(dropped, 0);
        const QVariantList past = one({0, 0, 32768, 0, 32768, 10});
        QVERIFY(windowShapeRegion(past, &dropped).isEmpty());
        QCOMPARE(dropped, 1);
    }
};

QTEST_GUILESS_MAIN(TestWindowDecl)
#include "tst_windowdecl.moc"
