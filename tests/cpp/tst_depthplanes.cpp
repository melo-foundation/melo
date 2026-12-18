#include <QtTest>
#include <QQmlEngine>
#include <QQuickItem>
#include <QQuickView>
#include "DepthPlane.h"

class TestDepthPlanes : public QObject {
    Q_OBJECT

    QQuickView* view = nullptr;
    QQuickItem* root() { return view->rootObject(); }
    QQuickItem* find(const char* name) { return root()->findChild<QQuickItem*>(QLatin1String(name)); }
    QStringList stackAt(qreal x, qreal y) {
        QVariant out;
        QMetaObject::invokeMethod(root(), "stackAt", Q_RETURN_ARG(QVariant, out), Q_ARG(QVariant, x), Q_ARG(QVariant, y));
        QStringList names;
        for (const QVariant& v : out.toList()) {
            const QString n = v.toString();
            if (!n.startsWith(QLatin1String("plane")) && n != QLatin1String("mainBody") && n != QLatin1String("mainColumn"))
                names << n;
        }
        return names;
    }
    void setDepth(const char* d) {
        root()->setProperty("depth", QString::fromLatin1(d));
        QQuickItem* bg = find("bg");
        QTRY_VERIFY(bg->mapToScene(QPointF(0, 0)) == QPointF(0, 0) && bg->size() == view->contentItem()->size());
    }
    static QStringList above(const QStringList& s) { return s.mid(0, s.indexOf(QStringLiteral("bg"))); }
    static QString below(const QStringList& s) {
        const int i = s.indexOf(QStringLiteral("bg"));
        return i >= 0 && i + 1 < s.size() ? s.at(i + 1) : QString();
    }

private slots:
    void initTestCase() {
        qmlRegisterType<DepthPlane>("Melo", 1, 0, "DepthPlane");
    }
    void init() {
        view = new QQuickView;
        view->setSource(QUrl::fromLocalFile(QStringLiteral(MELO_SOURCE_DIR "/tests/cpp/data/depthplanes.qml")));
        QVERIFY2(view->status() == QQuickView::Ready, qPrintable(view->errors().isEmpty() ? QString() : view->errors().first().toString()));
        view->show();
        QVERIFY(QTest::qWaitForWindowExposed(view));
    }
    void cleanup() {
        delete view;
        view = nullptr;
    }

    void defaultIsOnThePanels() {
        auto depthOf = [this](const QVariantMap& cfg) {
            QVariant out;
            QMetaObject::invokeMethod(root(), "depthOf", Q_RETURN_ARG(QVariant, out), Q_ARG(QVariant, cfg));
            return out.toString();
        };
        QCOMPARE(depthOf({}), QStringLiteral("onPanels"));
        QCOMPARE(depthOf({{"type", "orbs"}}), QStringLiteral("onPanels"));
        QCOMPARE(depthOf({{"depth", "sideways"}}), QStringLiteral("onPanels"));
        QCOMPARE(depthOf({{"depth", "top"}}), QStringLiteral("top"));
        QCOMPARE(root()->property("depth").toString(), QStringLiteral("onPanels"));
        QCOMPARE(find("bg")->parentItem(), find("planeUnderAll"));
    }

    void planesDrawInWindowCoordinates() {
        setDepth("overPage");
        auto* plane = qobject_cast<DepthPlane*>(find("planeOverPage"));
        QVERIFY(plane && !plane->empty());
        QTRY_COMPARE(plane->mapToScene(QPointF(0, 0)), QPointF(0, 0));
        QCOMPARE(plane->size(), QSizeF(400, 300));
        QCOMPARE(find("bg")->mapToScene(QPointF(0, 0)), QPointF(0, 0));
        find("mainColumn")->setY(30);
        QTRY_COMPARE(plane->mapToScene(QPointF(0, 0)), QPointF(0, 0));
        view->resize(420, 320);
        QTRY_COMPARE(plane->size(), QSizeF(420, 320));

        auto* empty = qobject_cast<DepthPlane*>(find("planeUnderPage"));
        QVERIFY(empty->empty());
        QCOMPARE(empty->position(), QPointF(0, 0));
        QCOMPARE(empty->size(), QSizeF(0, 0));
        setDepth("top");
        QVERIFY(plane->empty());
        const QPointF was = plane->position();
        find("mainColumn")->setY(50);
        QTest::qWait(50);
        QCOMPARE(plane->position(), was);
    }

    void eachDepthSitsBetweenItsSiblings() {
        const qreal cx = 40, cy = 90;
        const qreal qx = 300, qy = 120;
        const qreal tx = 200, ty = 25;

        setDepth("underAll");
        QCOMPARE(below(stackAt(cx, cy)), QStringLiteral("ground"));
        QVERIFY(above(stackAt(cx, cy)).contains(QStringLiteral("card")));

        setDepth("onPanels");
        QCOMPARE(below(stackAt(cx, cy)), QStringLiteral("ground"));

        const QStringList frame{QStringLiteral("frame")};
        setDepth("overPage");
        QCOMPARE(above(stackAt(cx, cy)), frame);
        QCOMPARE(below(stackAt(cx, cy)), QStringLiteral("card"));
        QCOMPARE(above(stackAt(qx, qy)), (QStringList{QStringLiteral("frame"), QStringLiteral("queue")}));
        QVERIFY(!stackAt(40, 270).contains(QStringLiteral("bg")));

        setDepth("overPanels");
        QCOMPARE(above(stackAt(qx, qy)), frame);
        QCOMPARE(below(stackAt(qx, qy)), QStringLiteral("queue"));
        QCOMPARE(below(stackAt(tx, ty)), QStringLiteral("titleText"));
        QCOMPARE(above(stackAt(40, 270)), (QStringList{QStringLiteral("frame"), QStringLiteral("barButton"), QStringLiteral("bar")}));

        setDepth("overBar");
        QCOMPARE(above(stackAt(40, 270)), frame);
        QCOMPARE(below(stackAt(40, 270)), QStringLiteral("barButton"));

        setDepth("overFrame");
        QCOMPARE(above(stackAt(40, 270)), QStringList());
        QCOMPARE(below(stackAt(40, 270)), QStringLiteral("frame"));
        QCOMPARE(above(stackAt(380, 10)), QStringList{QStringLiteral("badge")});

        setDepth("top");
        QCOMPARE(above(stackAt(380, 10)), QStringList());
        QCOMPARE(below(stackAt(380, 10)), QStringLiteral("badge"));
    }

    void pressesPassThroughToTheControl() {
        setDepth("top");
        QCOMPARE(find("bg")->parentItem(), find("planeTop"));
        QTest::mouseClick(view, Qt::LeftButton, Qt::NoModifier, QPoint(40, 270));
        QTRY_COMPARE(root()->property("clicks").toInt(), 1);
    }

    void thePickerSkipsIt() {
        setDepth("top");
        QVERIFY(stackAt(40, 270).contains(QStringLiteral("bg")));
        root()->setProperty("pickThrough", true);
        const QStringList s = stackAt(40, 270);
        QVERIFY(!s.contains(QStringLiteral("bg")));
        QCOMPARE(s.first(), QStringLiteral("frame"));
        QCOMPARE(s.at(1), QStringLiteral("barButton"));
    }
};

QTEST_MAIN(TestDepthPlanes)
#include "tst_depthplanes.moc"
