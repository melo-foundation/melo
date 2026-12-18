#include <QtTest>
#include <QGuiApplication>
#include <QDir>
#include <QElapsedTimer>
#include <QFile>
#include <QJsonArray>
#include <QJsonObject>
#include <QMetaMethod>
#include <QMetaProperty>
#include <QPolygon>
#include <QQmlComponent>
#include <QQmlEngine>
#include <QQuickWindow>
#include <QRegion>
#include <QTemporaryDir>
#include <QVariantList>
#include <QVariantMap>
#include <QWindow>
#include <memory>
#include "WindowMask.h"

static bool unshaped(const QRegion& m) { return m.isEmpty() || m == meloWindowMask(QRegion()); }

#include "MeloUi.h"
#include "PluginUiHost.h"
#include "PluginWindowHost.h"

static QVariantList quad(int x1, int y1, int x2, int y2, int x3, int y3, int x4, int y4) {
    return QVariantList{ x1, y1, x2, y2, x3, y3, x4, y4 };
}

static QVariantList normalShape() {
    return QVariantList{
        QVariant(quad(  7,  0, 268,  0, 268, 114,   7, 114)),
        QVariant(quad(  4,  1, 271,  1, 271, 113,   4, 113)),
        QVariant(quad(  2,  3, 273,  3, 273, 112,   2, 112)),
        QVariant(quad(  1,  4, 274,  4, 274, 111,   1, 111)),
        QVariant(quad(  0,  7, 275,  7, 275, 108,   0, 108)),
        QVariant(quad(  3, 113, 272, 113, 272, 115,   3, 115)),
        QVariant(quad(  8, 115, 267, 115, 267, 116,   8, 116)),
    };
}

static QVariantList equalizerShape() {
    return QVariantList{
        QVariant(quad(  8,  0, 267,  0, 267, 116,   8, 116)),
        QVariant(quad(  5,  1, 270,  1, 270, 115,   5, 115)),
        QVariant(quad(  3,  2, 272,  2, 272, 114,   3, 114)),
        QVariant(quad(  2,  4, 273,  4, 273, 113,   2, 113)),
        QVariant(quad(  1,  6, 274,  6, 274, 111,   1, 111)),
        QVariant(quad(  0,  9, 275,  9, 275, 108,   0, 108)),
    };
}

static QRegion expectedNormal() {
    const int q[7][8] = {
        {  7,   0, 268,   0, 268, 114,   7, 114 },
        {  4,   1, 271,   1, 271, 113,   4, 113 },
        {  2,   3, 273,   3, 273, 112,   2, 112 },
        {  1,   4, 274,   4, 274, 111,   1, 111 },
        {  0,   7, 275,   7, 275, 108,   0, 108 },
        {  3, 113, 272, 113, 272, 115,   3, 115 },
        {  8, 115, 267, 115, 267, 116,   8, 116 },
    };
    QRegion r;
    for (const auto& c : q) {
        QPolygon p;
        for (int i = 0; i < 4; ++i) p << QPoint(c[i * 2], c[i * 2 + 1]);
        r += QRegion(p);
    }
    return r;
}

struct PluginFixture {
    QTemporaryDir dir;
    std::unique_ptr<MeloUi> bridge;
    std::unique_ptr<PluginUiHost> ui;
    std::unique_ptr<PluginWindowHost> host;

    bool write(const QString& rel, const QByteArray& body) {
        QFile f(QDir(dir.path()).filePath(rel));
        return f.open(QIODevice::WriteOnly) && f.write(body) == body.size();
    }

    bool build() {
        if (!dir.isValid()) return false;
        if (!write(QStringLiteral("window.qml"),
                   "import QtQuick\nRectangle { color: \"#202020\" }\n")) return false;
        bridge = std::make_unique<MeloUi>(QStringLiteral("shaper"), dir.path(),
                                          nullptr, nullptr, nullptr, nullptr, nullptr, nullptr);
        ui = std::make_unique<PluginUiHost>(QStringLiteral("shaper"), dir.path(),
                                            bridge.get());
        if (!ui->engine()) return false;
        if (!ui->load(QString())) return false;
        host = std::make_unique<PluginWindowHost>(ui.get(), bridge.get(), nullptr, nullptr,
                                                  nullptr);
        QJsonObject uiBlock{
            {QStringLiteral("windows"), QJsonArray{
                QJsonObject{{QStringLiteral("id"), QStringLiteral("main")},
                            {QStringLiteral("qml"), QStringLiteral("window.qml")},
                            {QStringLiteral("width"), 275},
                            {QStringLiteral("height"), 116},
                            {QStringLiteral("primary"), true}},
                QJsonObject{{QStringLiteral("id"), QStringLiteral("eq")},
                            {QStringLiteral("qml"), QStringLiteral("window.qml")},
                            {QStringLiteral("width"), 275},
                            {QStringLiteral("height"), 116}}}}};
        return host->build(uiBlock);
    }

    QWindow* window(const QString& id) const {
        const QString title = QStringLiteral("melo-plugin-shaper-%1").arg(id);
        for (QWindow* w : QGuiApplication::topLevelWindows())
            if (w->title() == title) return w;
        return nullptr;
    }

    MeloUiWindow* facade(const QString& id) const {
        return qobject_cast<MeloUiWindow*>(
            bridge->window().value(id).value<QObject*>());
    }
};

class TstWindowShape : public QObject {
    Q_OBJECT

    PluginFixture fx;
    std::unique_ptr<QQuickWindow> foreign;

    static QRegion offSurface() { return QRegion(-100, -100, 1, 1); }

private slots:
    void initTestCase() {
        QVERIFY2(fx.build(), qPrintable(fx.host ? fx.host->errorString()
                                                : QStringLiteral("fixture setup failed")));
        QVERIFY(fx.window(QStringLiteral("main")));
        QVERIFY(fx.window(QStringLiteral("eq")));
        QVERIFY(fx.facade(QStringLiteral("main")));
        foreign = std::make_unique<QQuickWindow>();
        foreign->setTitle(QStringLiteral("not-a-melo-plugin-window"));
        foreign->resize(275, 116);
        foreign->setVisible(true);
        QVERIFY(unshaped(foreign->mask()));
        fx.host->setActive(true, false);
    }

    void init() {
        fx.facade(QStringLiteral("main"))->setShape(QVariantList());
        fx.facade(QStringLiteral("eq"))->setShape(QVariantList());
        fx.host->setActive(true, false);
    }

    void aSevenQuadShapeAccumulatesAcrossAllSevenQuads() {
        auto* w = fx.window(QStringLiteral("main"));
        fx.facade(QStringLiteral("main"))->setShape(normalShape());

        const QRegion got = w->mask();
        const QRegion want = expectedNormal();
        QVERIFY(!got.isEmpty());
        QCOMPARE(got.boundingRect(), QRect(0, 0, 275, 116));
        QCOMPARE(got.rectCount(), 10);
        QCOMPARE(got, want);

        QVERIFY(got.contains(QPoint(0, 7)));
        QVERIFY(got.contains(QPoint(1, 4)));
        QVERIFY(got.contains(QPoint(7, 0)));
        QVERIFY(got.contains(QPoint(8, 115)));
        QVERIFY(got.contains(QPoint(137, 58)));
        QVERIFY(!got.contains(QPoint(0, 0)));
        QVERIFY(!got.contains(QPoint(0, 6)));
        QVERIFY(!got.contains(QPoint(274, 0)));
        QVERIFY(!got.contains(QPoint(274, 108)));
    }

    void eachWindowKeepsItsOwnShape() {
        auto* main = fx.window(QStringLiteral("main"));
        auto* eq = fx.window(QStringLiteral("eq"));
        fx.facade(QStringLiteral("main"))->setShape(normalShape());
        QVERIFY(unshaped(eq->mask()));

        fx.facade(QStringLiteral("eq"))->setShape(equalizerShape());
        QCOMPARE(main->mask(), expectedNormal());
        QVERIFY(eq->mask() != main->mask());
        QCOMPARE(eq->mask().rectCount(), 11);
        QVERIFY(main->mask().contains(QPoint(0, 7)));
        QVERIFY(!eq->mask().contains(QPoint(0, 7)));
        QVERIFY(eq->mask().contains(QPoint(0, 9)));
    }

    void anEmptyListClearsTheMask() {
        auto* w = fx.window(QStringLiteral("main"));
        fx.facade(QStringLiteral("main"))->setShape(normalShape());
        QVERIFY(!unshaped(w->mask()));
        fx.facade(QStringLiteral("main"))->setShape(QVariantList());
        QVERIFY(unshaped(w->mask()));
    }

    void malformedInputIsIgnoredAndLeavesTheWindowRectangular_data() {
        QTest::addColumn<QVariantList>("polygons");
        QTest::addColumn<int>("dropped");

        QTest::newRow("odd coordinate count")
            << QVariantList{ QVariant(QVariantList{ 5, 0, 270, 0, 270 }) } << 1;
        QTest::newRow("odd coordinate count, would-be triangle")
            << QVariantList{ QVariant(QVariantList{ 5, 0, 270, 0, 270, 115, 5 }) } << 1;
        QTest::newRow("non-numeric")
            << QVariantList{ QVariant(QVariantList{ QStringLiteral("five"), QStringLiteral("oh"),
                                                    QStringLiteral("a"), QStringLiteral("b"),
                                                    QStringLiteral("c"), QStringLiteral("d") }) } << 1;
        QTest::newRow("absurdly large")
            << QVariantList{ QVariant(QVariantList{ 0.0, 0.0, 1e12, 0.0,
                                                    1e12, 1e12, 0.0, 1e12 }) } << 1;
        QTest::newRow("infinite")
            << QVariantList{ QVariant(QVariantList{ 0.0, 0.0,
                                                    std::numeric_limits<double>::infinity(), 0.0,
                                                    10.0, 10.0, 0.0, 10.0 }) } << 1;
        QTest::newRow("not a number")
            << QVariantList{ QVariant(QVariantList{ 0.0, 0.0,
                                                    std::numeric_limits<double>::quiet_NaN(), 0.0,
                                                    10.0, 10.0, 0.0, 10.0 }) } << 1;
        QTest::newRow("empty polygon") << QVariantList{ QVariant(QVariantList{}) } << 1;
        QTest::newRow("one point") << QVariantList{ QVariant(QVariantList{ 5, 0 }) } << 1;
        QTest::newRow("two points") << QVariantList{ QVariant(QVariantList{ 5, 0, 270, 0 }) } << 1;
        QTest::newRow("polygon is not a list") << QVariantList{ QVariant(7) } << 1;
        QTest::newRow("polygon is a string")
            << QVariantList{ QVariant(QStringLiteral("5,0 270,0")) } << 1;
        QTest::newRow("nested one level too deep")
            << QVariantList{ QVariant(QVariantList{ QVariant(normalShape()) }) } << 1;
        QTest::newRow("degenerate, no area")
            << QVariantList{ QVariant(QVariantList{ 0, 0, 10, 0, 20, 0 }) } << 0;
    }

    void malformedInputIsIgnoredAndLeavesTheWindowRectangular() {
        QFETCH(QVariantList, polygons);
        QFETCH(int, dropped);
        auto* w = fx.window(QStringLiteral("main"));
        auto* f = fx.facade(QStringLiteral("main"));
        f->setShape(normalShape());
        QVERIFY(!unshaped(w->mask()));

        QElapsedTimer t;
        t.start();
        f->setShape(polygons);
        const qint64 ms = t.elapsed();

        QVERIFY(unshaped(w->mask()));
        QVERIFY2(ms < 2000, qPrintable(QStringLiteral("setShape took %1ms").arg(ms)));

        int reported = -1;
        PluginWindowHost::shapeRegion(polygons, &reported);
        QCOMPARE(reported, dropped);
    }

    void negativeAndOversizeCoordinatesAreShapeNotError() {
        auto* w = fx.window(QStringLiteral("main"));
        fx.facade(QStringLiteral("main"))->setShape(QVariantList{
            QVariant(quad(-40, -40, 40, -40, 40, 40, -40, 40)),
            QVariant(quad(100, 10, 200, 10, 200, 100, 100, 100)),
        });
        const QRegion got = w->mask();
        QVERIFY(!got.isEmpty());
        QVERIFY(got.contains(QPoint(-10, -10)));
        QVERIFY(got.contains(QPoint(150, 50)));
        QCOMPARE(got.boundingRect(), QRect(-40, -40, 240, 140));
    }

    void oneBadQuadDropsOnlyItself() {
        auto* w = fx.window(QStringLiteral("main"));
        QVariantList polys = normalShape();
        polys[3] = QVariant(QVariantList{ 1, 4, 274, 4, 274 });
        fx.facade(QStringLiteral("main"))->setShape(polys);

        QRegion want;
        QVariantList good = normalShape();
        good.removeAt(3);
        for (const QVariant& p : good) {
            const QVariantList c = p.toList();
            QPolygon poly;
            for (int i = 0; i < c.size(); i += 2)
                poly << QPoint(c.at(i).toInt(), c.at(i + 1).toInt());
            want += QRegion(poly);
        }
        QCOMPARE(w->mask(), want);
        QVERIFY(w->mask() != expectedNormal());
        QVERIFY(!w->mask().contains(QPoint(1, 4)));
        QVERIFY(w->mask().contains(QPoint(2, 3)));
    }

    void pointsMayBeObjectsOrPairsOrAFlatList() {
        auto* w = fx.window(QStringLiteral("main"));
        auto* f = fx.facade(QStringLiteral("main"));
        const QRegion want = QRegion(QRect(5, 0, 265, 115));

        f->setShape(QVariantList{ QVariant(quad(5, 0, 270, 0, 270, 115, 5, 115)) });
        QCOMPARE(w->mask(), want);

        f->setShape(QVariantList());
        f->setShape(QVariantList{ QVariant(QVariantList{
            QVariant(QVariantList{ 5, 0 }), QVariant(QVariantList{ 270, 0 }),
            QVariant(QVariantList{ 270, 115 }), QVariant(QVariantList{ 5, 115 }) }) });
        QCOMPARE(w->mask(), want);

        auto pt = [](int x, int y) {
            return QVariant(QVariantMap{{QStringLiteral("x"), x}, {QStringLiteral("y"), y}});
        };
        f->setShape(QVariantList());
        f->setShape(QVariantList{ QVariant(QVariantList{
            pt(5, 0), pt(270, 0), pt(270, 115), pt(5, 115) }) });
        QCOMPARE(w->mask(), want);
    }

    void theSilenceRuleOutranksTheShapeAndTheShapeSurvivesIt() {
        auto* w = fx.window(QStringLiteral("main"));
        fx.facade(QStringLiteral("main"))->setShape(normalShape());
        QCOMPARE(w->mask(), expectedNormal());

        fx.host->setActive(false, false);
        QCOMPARE(w->mask(), offSurface());

        fx.host->setActive(true, false);
        QCOMPARE(w->mask(), expectedNormal());
    }

    void aSiblingsShowHideDoesNotWipeTheShape() {
        auto* w = fx.window(QStringLiteral("main"));
        fx.facade(QStringLiteral("main"))->setShape(normalShape());
        fx.facade(QStringLiteral("eq"))->hide();
        QCOMPARE(w->mask(), expectedNormal());
        QCOMPARE(fx.window(QStringLiteral("eq"))->mask(), offSurface());
        fx.facade(QStringLiteral("eq"))->show();
        QCOMPARE(w->mask(), expectedNormal());
        QVERIFY(unshaped(fx.window(QStringLiteral("eq"))->mask()));
    }

    void shapingAnIdTheHostDoesNotOwnChangesNothing() {
        auto* main = fx.window(QStringLiteral("main"));
        auto* eq = fx.window(QStringLiteral("eq"));
        fx.facade(QStringLiteral("main"))->setShape(normalShape());

        auto* backend = static_cast<PluginWindowBackend*>(fx.host.get());
        for (const QString& id : { QStringLiteral("nosuch"), QString(),
                                   QStringLiteral("melo"), QStringLiteral("MAIN") })
            backend->setPluginWindowShape(id, equalizerShape());

        QCOMPARE(main->mask(), expectedNormal());
        QVERIFY(unshaped(eq->mask()));
        int outsiders = 0;
        for (QWindow* w : QGuiApplication::topLevelWindows())
            if (w != main && w != eq) { ++outsiders; QVERIFY(unshaped(w->mask())); }
        QVERIFY2(outsiders > 0, "the loop above must actually iterate something");
        QVERIFY(unshaped(foreign->mask()));
    }

    void pluginQmlShapesItsOwnWindowThroughTheBridge() {
        auto* w = fx.window(QStringLiteral("main"));
        QQmlComponent c(fx.ui->engine());
        c.setData(R"(
import QtQuick
QtObject {
    property bool ok: false
    property string reachedParent: "unset"
    property bool forgedId: false
    Component.onCompleted: {
        var win = MeloUi.window["main"];
        // The facade's QObject parent is the shell's window host. If QML can
        // resolve it, setActive() and opacityEntries() are one hop away.
        reachedParent = String(win.parent);
        // There is no id parameter to aim at another window. Tried FIRST, so
        // the shape asserted afterwards cannot have been repaired by the real
        // call that follows.
        try { win.setShape("eq", [[0,0, 10,0, 10,10, 0,10]]); forgedId = true; }
        catch (e) { forgedId = false; }
        win.setShape([[7,0, 268,0, 268,114, 7,114],
                      [4,1, 271,1, 271,113, 4,113],
                      [2,3, 273,3, 273,112, 2,112],
                      [1,4, 274,4, 274,111, 1,111],
                      [0,7, 275,7, 275,108, 0,108],
                      [3,113, 272,113, 272,115, 3,115],
                      [8,115, 267,115, 267,116, 8,116]]);
        ok = true;
    }
})", QUrl());
        std::unique_ptr<QObject> obj(c.create());
        QVERIFY2(obj.get(), qPrintable(c.errorString()));
        QVERIFY(obj->property("ok").toBool());
        QCOMPARE(w->mask(), expectedNormal());
        QCOMPARE(obj->property("reachedParent").toString(), QStringLiteral("undefined"));
        QCOMPARE(obj->property("forgedId").toBool(), true);
        QVERIFY(unshaped(fx.window(QStringLiteral("eq"))->mask()));
    }

    void mocSurfaceOfTheWindowFacadeIsExactlyThis() {
        const QMetaObject* mo = &MeloUiWindow::staticMetaObject;

        QStringList props;
        for (int i = mo->propertyOffset(); i < mo->propertyCount(); ++i)
            props << QString::fromLatin1(mo->property(i).name());
        QCOMPARE(props, (QStringList{ QStringLiteral("id"), QStringLiteral("x"),
                                      QStringLiteral("y"), QStringLiteral("width"),
                                      QStringLiteral("height"), QStringLiteral("visible"),
                                      QStringLiteral("shaded") }));

        QStringList methods;
        for (int i = mo->methodOffset(); i < mo->methodCount(); ++i)
            methods << QString::fromLatin1(mo->method(i).methodSignature());
        QCOMPARE(methods, (QStringList{
            QStringLiteral("changed()"),
            QStringLiteral("show()"), QStringLiteral("hide()"),
            QStringLiteral("toggleShade()"), QStringLiteral("startDrag()"),
            QStringLiteral("startResize()"),
            QStringLiteral("setShape(QVariantList)") }));

        QCOMPARE(mo->indexOfMethod("notifyChanged()"), -1);
        const QMetaMethod m = mo->method(mo->indexOfMethod("setShape(QVariantList)"));
        QCOMPARE(m.parameterCount(), 1);
        QCOMPARE(m.methodType(), QMetaMethod::Method);

        QCOMPARE(PluginWindowHost::staticMetaObject.indexOfMethod(
                     "setPluginWindowShape(QString,QVariantList)"), -1);
    }

    void aShapeThatEnclosesNothingIsTheClearNotABrick() {
        auto* w = fx.window(QStringLiteral("main"));
        auto* f = fx.facade(QStringLiteral("main"));
        f->setShape(normalShape());
        QVERIFY(!unshaped(w->mask()));
        f->setShape(QVariantList{ QVariant(quad(0, 0, 10, 0, 20, 0, 30, 0)) });
        QVERIFY(unshaped(w->mask()));
        QCOMPARE(w->mask(), meloWindowMask(QRegion()));
    }

    void anEnormousArgumentIsBoundedNotObeyed() {
        auto* w = fx.window(QStringLiteral("main"));
        auto* f = fx.facade(QStringLiteral("main"));
        QVariantList polys;
        for (int i = 0; i < 4000; ++i)
            polys << QVariant(quad(i % 200, 0, i % 200 + 40, 0,
                                   i % 200 + 40, 113, i % 200, 113));
        QElapsedTimer t;
        t.start();
        f->setShape(polys);
        QVERIFY2(t.elapsed() < 5000, qPrintable(QStringLiteral("took %1ms").arg(t.elapsed())));

        QVERIFY(!unshaped(w->mask()));
        int dropped = -1;
        PluginWindowHost::shapeRegion(polys, &dropped);
        QCOMPARE(dropped, 4000 - 512);
    }

    void anExpensivePolygonIsRefusedEvenWhenThereAreFewOfThem() {
        auto* w = fx.window(QStringLiteral("main"));
        auto* f = fx.facade(QStringLiteral("main"));
        QVariantList polys;
        for (int i = 0; i < 16; ++i) {
            QVariantList flat;
            for (int p = 0; p < 600; ++p) flat << (i % 200) + p % 7 << p % 113;
            polys << QVariant(flat);
        }
        f->setShape(polys);
        QVERIFY(unshaped(w->mask()));
        int dropped = -1;
        PluginWindowHost::shapeRegion(polys, &dropped);
        QCOMPARE(dropped, 16);
    }

    void theRectangleShortcutAgreesWithTheScanConverter() {
        auto agrees = [](const QVariantList& flat) {
            QPolygon p;
            for (int i = 0; i < flat.size(); i += 2)
                p << QPoint(flat.at(i).toInt(), flat.at(i + 1).toInt());
            return PluginWindowHost::shapeRegion(QVariantList{ QVariant(flat) })
                   == QRegion(p);
        };
        QVERIFY(agrees(quad(5, 0, 270, 0, 270, 115, 5, 115)));
        QVERIFY(agrees(quad(5, 115, 270, 115, 270, 0, 5, 0)));
        QVERIFY(agrees(quad(270, 0, 270, 115, 5, 115, 5, 0)));
        QVERIFY(agrees(quad(-40, -40, 40, -40, 40, 40, -40, 40)));
        QVERIFY(agrees(quad(5, 0, 270, 115, 270, 0, 5, 115)));
        QVERIFY(agrees(quad(5, 0, 200, 30, 270, 115, 5, 115)));
        QVERIFY(agrees(quad(0, 0, 10, 0, 10, 7, 10, 0)));
        QCOMPARE(PluginWindowHost::shapeRegion(
                     QVariantList{ QVariant(quad(0, 0, 10, 0, 10, 7, 10, 0)) }), QRegion());

        const int cx[2] = { 0, 10 }, cy[2] = { 0, 7 };
        int checked = 0;
        for (int a = 0; a < 4; ++a) for (int b = 0; b < 4; ++b)
        for (int c = 0; c < 4; ++c) for (int d = 0; d < 4; ++d) {
            const int idx[4] = { a, b, c, d };
            QVariantList flat;
            QPolygon poly;
            for (const int i : idx) {
                flat << cx[i & 1] << cy[(i >> 1) & 1];
                poly << QPoint(cx[i & 1], cy[(i >> 1) & 1]);
            }
            if (poly.boundingRect() != QRect(0, 0, 11, 8)) continue;
            ++checked;
            QVERIFY2(PluginWindowHost::shapeRegion(QVariantList{ QVariant(flat) }) == QRegion(poly),
                     qPrintable(QStringLiteral("corner assignment %1,%2,%3,%4 disagrees with the "
                                               "scan converter").arg(a).arg(b).arg(c).arg(d)));
        }
        QVERIFY2(checked > 0, "the sweep above must actually check something");
    }

    void theWorstCaseTheCapsPermitStaysInBudget() {
        auto* w = fx.window(QStringLiteral("main"));
        auto* f = fx.facade(QStringLiteral("main"));

        const int span = 4095, teeth = 8, width = 30000;
        QVariantList flat;
        for (int i = 0; i < teeth; ++i) {
            const int x = (i * width) / teeth;
            flat << x << 0 << x << span;
        }
        const QVariantList polys{ QVariant(flat) };

        int dropped = -1;
        QElapsedTimer t;
        t.start();
        f->setShape(polys);
        const qint64 ms = t.elapsed();
        PluginWindowHost::shapeRegion(polys, &dropped);

        QCOMPARE(dropped, 0);
        QVERIFY(!unshaped(w->mask()));
        QVERIFY2(ms < 1500, qPrintable(QStringLiteral(
            "the worst shape the caps admit took %1ms (rects=%2)")
            .arg(ms).arg(w->mask().rectCount())));

        QVariantList over = flat;
        over << (width + 1) << 0 << (width + 1) << span;
        int droppedOver = -1;
        PluginWindowHost::shapeRegion(QVariantList{ QVariant(over) }, &droppedOver);
        QCOMPARE(droppedOver, 1);
    }

    void aResizeDoesNotReDeriveTheShape() {
        auto* w = fx.window(QStringLiteral("main"));
        auto* f = fx.facade(QStringLiteral("main"));
        f->setShape(normalShape());
        const QRegion before = w->mask();
        QCOMPARE(before, expectedNormal());

        w->resize(275, 14);
        QCOMPARE(w->height(), 14);
        QCOMPARE(w->mask(), before);
        QVERIFY(before.boundingRect().height() > w->height());

        w->resize(275, 116);
    }

    void cleanupTestCase() {
        foreign.reset();
        fx.host.reset();
        fx.ui.reset();
        fx.bridge.reset();
    }
};

int main(int argc, char** argv) {
    if (qEnvironmentVariableIsEmpty("QT_QPA_PLATFORM"))
        qputenv("QT_QPA_PLATFORM", "offscreen");
    QGuiApplication app(argc, argv);
    TstWindowShape tc;
    return QTest::qExec(&tc, argc, argv);
}

#include "tst_windowshape.moc"
