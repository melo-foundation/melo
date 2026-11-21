// PickBridge's click count: a double click is one step down the stack, the
// count starts over past the double-click interval, and Qt's DblClick event
// that follows the second press is not a third click.
#include <QGuiApplication>
#include <QMouseEvent>
#include <QQuickWindow>
#include <QSignalSpy>
#include <QStyleHints>
#include <QTest>
#include "PickBridge.h"

class TstPickBridge : public QObject {
    Q_OBJECT
    QQuickWindow win;
    // a press, as the filter sees it before the window does
    bool send(PickBridge& b, QEvent::Type t, QPointF at) {
        QMouseEvent e(t, at, at, win.mapToGlobal(at), Qt::LeftButton, Qt::LeftButton, Qt::NoModifier);
        return static_cast<QObject&>(b).eventFilter(&win, &e);
    }
    QList<int> counts(const QSignalSpy& s) {
        QList<int> out;
        for (const auto& a : s) out << a.at(2).toInt();
        return out;
    }
private slots:
    void initTestCase() { win.resize(200, 200); win.show(); QVERIFY(QTest::qWaitForWindowExposed(&win)); }

    void a_double_click_counts_two() {
        PickBridge b; b.setKeep(true); b.setActive(true);
        QSignalSpy spy(&b, &PickBridge::pressed);
        QVERIFY(send(b, QEvent::MouseButtonPress, QPointF(50, 50)));
        QVERIFY(send(b, QEvent::MouseButtonRelease, QPointF(50, 50)));
        QVERIFY(send(b, QEvent::MouseButtonPress, QPointF(50, 50)));
        QVERIFY(send(b, QEvent::MouseButtonDblClick, QPointF(50, 50)));
        QVERIFY(send(b, QEvent::MouseButtonRelease, QPointF(50, 50)));
        QCOMPARE(counts(spy), (QList<int>{ 1, 2 }));
        b.setActive(false);
    }
    void the_count_starts_over_past_the_interval() {
        PickBridge b; b.setKeep(true); b.setActive(true);
        QSignalSpy spy(&b, &PickBridge::pressed);
        send(b, QEvent::MouseButtonPress, QPointF(50, 50));
        send(b, QEvent::MouseButtonRelease, QPointF(50, 50));
        QTest::qWait(QGuiApplication::styleHints()->mouseDoubleClickInterval() + 50);
        send(b, QEvent::MouseButtonPress, QPointF(50, 50));
        send(b, QEvent::MouseButtonRelease, QPointF(50, 50));
        QCOMPARE(counts(spy), (QList<int>{ 1, 1 }));
        b.setActive(false);
    }
    void another_spot_starts_over() {
        PickBridge b; b.setKeep(true); b.setActive(true);
        QSignalSpy spy(&b, &PickBridge::pressed);
        send(b, QEvent::MouseButtonPress, QPointF(50, 50));
        send(b, QEvent::MouseButtonRelease, QPointF(50, 50));
        send(b, QEvent::MouseButtonPress, QPointF(90, 50));
        QCOMPARE(counts(spy), (QList<int>{ 1, 1 }));
        b.setActive(false);
    }
};

QTEST_MAIN(TstPickBridge)
#include "tst_pickbridge.moc"
