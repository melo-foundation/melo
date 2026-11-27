#include <QtTest>
#include "ShadowRoom.h"

// A popup grown for its shadow takes input and blur on its face only.
class TstShadowRegion : public QObject {
    Q_OBJECT
private slots:
    void faceIsTheWindowLessTheMargin() {
        QCOMPARE(meloShadowFace(QSize(248, 148), 24), QRect(24, 24, 200, 100));
        QCOMPARE(meloShadowFace(QSize(201, 61), 1), QRect(1, 1, 199, 59));
    }
    void noMarginIsTheWholeWindow() {
        QCOMPARE(meloShadowFace(QSize(200, 100), 0), QRect(0, 0, 200, 100));
        QCOMPARE(meloShadowFace(QSize(200, 100), -5), QRect(0, 0, 200, 100));
    }
    // a window not yet grown (shown before its size settles) keeps input everywhere
    void aMarginThatLeavesNoFaceIsTheWholeWindow() {
        QCOMPARE(meloShadowFace(QSize(40, 1), 24), QRect(0, 0, 40, 1));
        QCOMPARE(meloShadowFace(QSize(48, 300), 24), QRect(0, 0, 48, 300));
    }
};

QTEST_MAIN(TstShadowRegion)
#include "tst_shadowregion.moc"
