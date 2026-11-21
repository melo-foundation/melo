// The mini/full switch rule (MiniFollow.h): the KWin script it writes gives
// what the hand-written reference scripts below give, and the C++ rule Windows
// uses gives the same rectangle.
#include <QJSEngine>
#include <QJSValue>
#include <QtTest>
#include "MiniFollow.h"

namespace {

// the hand-written reference scripts
QString oldCollapse(int barH) {
    return QStringLiteral(
        "if (main && mini) {\n"
        "  const g = main.frameGeometry;\n"
        "  mini.frameGeometry = { x: g.x, y: g.y + g.height - %1 * k, width: g.width, height: %1 * k };\n"
        "}\n").arg(barH);
}
QString oldExpand(int barH, int width, int height) {
    const QString w = width > 0 ? QString::number(width) + QStringLiteral(" * k") : QStringLiteral("g.width");
    const QString h = height > 0 ? QString::number(height) + QStringLiteral(" * k") : QStringLiteral("g.height");
    return QStringLiteral(
        "if (main && mini) {\n"
        "  const m = mini.frameGeometry;\n"
        "  const g = main.frameGeometry;\n"
        "  const h = %3;\n"
        "  main.frameGeometry = { x: m.x, y: m.y + %1 * k - h, width: %2, height: h };\n"
        "}\n").arg(QString::number(barH), w, h);
}

struct G { double x, y, w, h; };

QString js(const G& g) {
    return QStringLiteral("{ x: %1, y: %2, width: %3, height: %4 }")
        .arg(g.x, 0, 'g', 17).arg(g.y, 0, 'g', 17).arg(g.w, 0, 'g', 17).arg(g.h, 0, 'g', 17);
}

// runs `body` with KWin's names bound; returns both frames as JSON
QString run(const QString& body, double k, const G& main, const G& mini) {
    QJSEngine e;
    const QString src = QStringLiteral(
        "(function() {\n"
        "const k = %1;\n"
        "let main = { frameGeometry: %2 }, mini = { frameGeometry: %3 };\n"
        "%4"
        "return JSON.stringify([main.frameGeometry, mini.frameGeometry]);\n"
        "})()").arg(QString::number(k, 'g', 17), js(main), js(mini), body);
    const QJSValue v = e.evaluate(src);
    if (v.isError()) return QStringLiteral("error: ") + v.toString();
    return v.toString();
}

} // namespace

class TestMiniFollow : public QObject {
    Q_OBJECT
private slots:
    void kwinScriptsMatchThePreviousOnes_data() {
        QTest::addColumn<double>("k");
        QTest::addColumn<int>("barH");
        QTest::addColumn<int>("width");
        QTest::addColumn<int>("height");
        QTest::newRow("wayland") << 1.0 << 64 << 0 << 0;
        QTest::newRow("wayland width") << 1.0 << 64 << 1180 << 0;
        QTest::newRow("wayland width height") << 1.0 << 52 << 1180 << 760;
        QTest::newRow("x11 1.9 over 1.75") << 1.9 / 1.75 << 64 << 1037 << 693;
        QTest::newRow("x11 1.25") << 1.25 << 71 << 0 << 811;
        QTest::newRow("x11 2") << 2.0 << 64 << 900 << 0;
    }
    void kwinScriptsMatchThePreviousOnes() {
        QFETCH(double, k);
        QFETCH(int, barH);
        QFETCH(int, width);
        QFETCH(int, height);
        const G mains[] = {{120, 80, 1180, 760}, {0.5, 17.25, 1037.75, 693.5}, {-1900, 1300, 2000, 1400}};
        const G minis[] = {{300, 1200, 900, 64}, {13.75, 0, 640.5, 71}, {-50, -20, 320, 52}};
        for (const G& ma : mains)
            for (const G& mi : minis) {
                const QString a = run(oldCollapse(barH), k, ma, mi), b = run(followMiniJs(barH), k, ma, mi);
                QVERIFY2(!a.startsWith("error") && a == b, qPrintable(a + " vs " + b));
                const QString c = run(oldExpand(barH, width, height), k, ma, mi);
                const QString d = run(followMainJs(barH, width, height), k, ma, mi);
                QVERIFY2(!c.startsWith("error") && c == d, qPrintable(c + " vs " + d));
            }
    }

    void nativeRuleMatchesTheScript() {
        const QRect main(120, 80, 1180, 760), mini(300, 1200, 900, 64);
        const QRect m = followMiniRect(main, 64);
        QCOMPARE(m, QRect(120, 776, 1180, 64));
        QCOMPARE(run(followMiniJs(64), 1, {120, 80, 1180, 760}, {300, 1200, 900, 64}),
                 QStringLiteral("[{\"x\":120,\"y\":80,\"width\":1180,\"height\":760},"
                                "{\"x\":120,\"y\":776,\"width\":1180,\"height\":64}]"));
        const QRect f = followMainRect(mini, 64, 900, 700);
        QCOMPARE(f, QRect(300, 564, 900, 700));
        QCOMPARE(run(followMainJs(64, 900, 700), 1, {120, 80, 1180, 760}, {300, 1200, 900, 64}),
                 QStringLiteral("[{\"x\":300,\"y\":564,\"width\":900,\"height\":700},"
                                "{\"x\":300,\"y\":1200,\"width\":900,\"height\":64}]"));
    }

    void bottomAndSidesStay() {
        const QRect main(40, 100, 1000, 700);
        const QRect mini = followMiniRect(main, 64);
        QCOMPARE(mini.left(), main.left());
        QCOMPARE(mini.right(), main.right());
        QCOMPARE(mini.bottom(), main.bottom());
        QCOMPARE(mini.height(), 64);
        // back again at the height full mode had: the round trip is exact
        QCOMPARE(followMainRect(mini, 64, mini.width(), main.height()), main);
    }

    void clampKeepsTheWindowInTheWorkArea_data() {
        QTest::addColumn<QRect>("r");
        QTest::addColumn<QRect>("expected");
        const QRect area(0, 0, 1920, 1040);
        QTest::newRow("inside") << QRect(100, 100, 800, 600) << QRect(100, 100, 800, 600);
        QTest::newRow("above the top") << QRect(100, -300, 800, 600) << QRect(100, 0, 800, 600);
        QTest::newRow("below the bottom") << QRect(100, 1000, 800, 64) << QRect(100, 976, 800, 64);
        QTest::newRow("off the left") << QRect(-40, 100, 800, 600) << QRect(0, 100, 800, 600);
        QTest::newRow("off the right") << QRect(1500, 100, 800, 600) << QRect(1120, 100, 800, 600);
        QTest::newRow("taller than the area") << QRect(100, 200, 800, 1200) << QRect(100, 0, 800, 1200);
    }
    void clampKeepsTheWindowInTheWorkArea() {
        QFETCH(QRect, r);
        QFETCH(QRect, expected);
        QCOMPARE(followClamp(r, QRect(0, 0, 1920, 1040)), expected);
    }

    void clampOnASecondScreen() {
        // a screen left of and above the primary, as Windows numbers it
        const QRect area(-1280, -200, 1280, 984);
        QCOMPARE(followClamp(QRect(-1000, -500, 800, 600), area), QRect(-1000, -200, 800, 600));
        QCOMPARE(followClamp(QRect(-1000, 900, 800, 64), area), QRect(-1000, 720, 800, 64));
    }
};

QTEST_GUILESS_MAIN(TestMiniFollow)
#include "tst_minifollow.moc"
