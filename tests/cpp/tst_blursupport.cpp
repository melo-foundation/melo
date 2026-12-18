#include <QtTest>
#include "BlurSupport.h"

class TstBlurSupport : public QObject {
    Q_OBJECT
private slots:
    void nothingBoundMeansNoBlur() {
        BlurSupport s;
        QCOMPARE(s.path(), BlurSupport::Path::None);
        QVERIFY(!s.blur());
        QVERIFY(!s.contrast());
    }

    void extFollowsTheCapability() {
        BlurSupport s;
        s.extBound = true;
        QCOMPARE(s.path(), BlurSupport::Path::Ext);
        QVERIFY(!s.blur());
        s.extBlurCap = true;
        QVERIFY(s.blur());
        s.extBlurCap = false;
        QVERIFY(!s.blur());
        QCOMPARE(s.path(), BlurSupport::Path::Ext);
    }

    void kdeFollowsTheGlobal() {
        BlurSupport s;
        s.kdeBlur = true;
        s.kdeContrast = true;
        QCOMPARE(s.path(), BlurSupport::Path::Kde);
        QVERIFY(s.blur());
        QVERIFY(s.contrast());
        s.kdeBlur = false;
        s.kdeContrast = false;
        QVERIFY(!s.blur());
        QVERIFY(!s.contrast());
    }

    void extWinsOverKde() {
        BlurSupport s;
        s.kdeBlur = true;
        s.kdeContrast = true;
        s.extBound = true;
        QCOMPARE(s.path(), BlurSupport::Path::Ext);
        QVERIFY(!s.blur());
        QVERIFY(!s.contrast());
        s.extBlurCap = true;
        QVERIFY(s.blur());
    }

    void contrastWithoutKdeBlur() {
        BlurSupport s;
        s.kdeContrast = true;
        QVERIFY(!s.blur());
        QVERIFY(s.contrast());
    }

    void changesCompareUnequal() {
        BlurSupport a, b;
        QVERIFY(a == b);
        b.extBlurCap = true;
        QVERIFY(a != b);
    }

    void wholeWindowIsARealRegionOnExt() {
        const QRegion r = extBlurRegion(QRegion());
        QVERIFY(!r.isEmpty());
        QCOMPARE(r.rectCount(), 1);
        QVERIFY(r.contains(QRect(0, 0, 16384, 16384)));
        const QRect b = r.boundingRect();
        QVERIFY(qint64(b.x()) + b.width() <= std::numeric_limits<int>::max());
        QVERIFY(qint64(b.y()) + b.height() <= std::numeric_limits<int>::max());
    }

    void aShapedRegionIsSentAsIs() {
        QRegion shape(0, 0, 200, 100);
        shape -= QRegion(0, 0, 10, 10);
        QCOMPARE(extBlurRegion(shape), shape);
    }

    void x11WholeWindowIsEmpty() {
        QVERIFY(x11BlurCardinals(QRegion(), 1.75).isEmpty());
    }

    void x11RectsAreScaledToDevicePixels() {
        const QList<quint32> c = x11BlurCardinals(QRegion(10, 20, 100, 50), 2.0);
        QCOMPARE(c, (QList<quint32>{20, 40, 200, 100}));
    }

    void x11FractionalEdgesRoundOutward() {
        QRegion r(3, 0, 4, 1);
        const QList<quint32> c = x11BlurCardinals(r, 1.75);
        QCOMPARE(c, (QList<quint32>{5, 0, 8, 2}));
        QRegion two(0, 0, 3, 10);
        two += QRegion(3, 10, 3, 10);
        const QList<quint32> d = x11BlurCardinals(two, 1.75);
        QCOMPARE(d.size(), 8);
        QVERIFY(d[0] + d[2] >= d[4]);
    }

    void x11OneQuadPerRect() {
        QRegion shape(0, 0, 200, 100);
        shape -= QRegion(0, 0, 10, 10);
        QCOMPARE(x11BlurCardinals(shape, 1.0).size(), shape.rectCount() * 4);
    }
};

QTEST_APPLESS_MAIN(TstBlurSupport)
#include "tst_blursupport.moc"
