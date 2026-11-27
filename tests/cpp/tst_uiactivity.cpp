#include <QtTest>
#include <QGuiApplication>
#include <QMouseEvent>
#include <QWindow>
#include <QQmlComponent>
#include <QQmlEngine>
#include <QQuickItem>
#include <QQuickWindow>
#include "UiActivity.h"

// Any input anywhere in the app is activity; silence for idleAfterMs is idle.
class TstUiActivity : public QObject {
    Q_OBJECT
private slots:
    void idleAfterSilenceAndAwakeOnInput() {
        UiActivity a;
        a.setIdleAfterMs(150);
        QCOMPARE(a.idle(), false);
        QTRY_COMPARE_WITH_TIMEOUT(a.idle(), true, 2000);
        QWindow w; w.resize(10, 10); w.show();
        QSignalSpy spy(&a, &UiActivity::idleChanged);
        QMouseEvent move(QEvent::MouseMove, QPointF(2, 2), QPointF(2, 2), Qt::NoButton, Qt::NoButton, Qt::NoModifier);
        QGuiApplication::sendEvent(&w, &move);
        QCOMPARE(a.idle(), false);
        QCOMPARE(spy.count(), 1);
        QTRY_COMPARE_WITH_TIMEOUT(a.idle(), true, 2000);
        QKeyEvent key(QEvent::KeyPress, Qt::Key_Space, Qt::NoModifier);
        QGuiApplication::sendEvent(&w, &key);
        QCOMPARE(a.idle(), false);
    }
    // Qt Quick re-sends a hover at the resting pointer every 100 ms while
    // anything animates: that, and a move to where the pointer already is,
    // is not input.
    void restingPointerStaysIdle() {
        UiActivity a;
        a.setIdleAfterMs(150);
        QWindow w; w.resize(10, 10); w.show();
        QMouseEvent move(QEvent::MouseMove, QPointF(3, 3), QPointF(3, 3), Qt::NoButton, Qt::NoButton, Qt::NoModifier);
        QGuiApplication::sendEvent(&w, &move);
        QTRY_COMPARE_WITH_TIMEOUT(a.idle(), true, 2000);
        QHoverEvent hover(QEvent::HoverMove, QPointF(3, 3), QPointF(3, 3), QPointF(3, 3));
        QGuiApplication::sendEvent(&w, &hover);
        QCOMPARE(a.idle(), true);
        QMouseEvent same(QEvent::MouseMove, QPointF(3, 3), QPointF(3, 3), Qt::NoButton, Qt::NoButton, Qt::NoModifier);
        QGuiApplication::sendEvent(&w, &same);
        QCOMPARE(a.idle(), true);
        QMouseEvent moved(QEvent::MouseMove, QPointF(4, 3), QPointF(4, 3), Qt::NoButton, Qt::NoButton, Qt::NoModifier);
        QGuiApplication::sendEvent(&w, &moved);
        QCOMPARE(a.idle(), false);
    }
    // Escape reaches a Shortcut as a ShortcutOverride and never as a KeyPress.
    void shortcutKeyWakes() {
        UiActivity a;
        a.setIdleAfterMs(150);
        QTRY_COMPARE_WITH_TIMEOUT(a.idle(), true, 2000);
        QWindow w; w.resize(10, 10); w.show();
        QKeyEvent esc(QEvent::ShortcutOverride, Qt::Key_Escape, Qt::NoModifier);
        QGuiApplication::sendEvent(&w, &esc);
        QCOMPARE(a.idle(), false);
    }
    // inputWoke fires on a key or a button press; a pointer move or a wheel only wakes the clock.
    void inputWokeOnPressAndKeyOnly() {
        UiActivity a;
        QWindow w; w.resize(10, 10); w.show();
        QSignalSpy spy(&a, &UiActivity::inputWoke);
        QMouseEvent move(QEvent::MouseMove, QPointF(5, 5), QPointF(5, 5), Qt::NoButton, Qt::NoButton, Qt::NoModifier);
        QGuiApplication::sendEvent(&w, &move);
        QWheelEvent wheel(QPointF(5, 5), QPointF(5, 5), QPoint(), QPoint(0, 120), Qt::NoButton, Qt::NoModifier, Qt::NoScrollPhase, false);
        QGuiApplication::sendEvent(&w, &wheel);
        QCOMPARE(spy.count(), 0);
        QMouseEvent press(QEvent::MouseButtonPress, QPointF(5, 5), QPointF(5, 5), Qt::LeftButton, Qt::LeftButton, Qt::NoModifier);
        QGuiApplication::sendEvent(&w, &press);
        QCOMPARE(spy.count(), 1);
        QKeyEvent key(QEvent::KeyPress, Qt::Key_Space, Qt::NoModifier);
        QGuiApplication::sendEvent(&w, &key);
        QCOMPARE(spy.count(), 2);
        QKeyEvent esc(QEvent::ShortcutOverride, Qt::Key_Escape, Qt::NoModifier);
        QGuiApplication::sendEvent(&w, &esc);
        QCOMPARE(spy.count(), 3);
    }
    // Qt Quick re-sends a press to every item that takes the button: one press is one inputWoke.
    void inputWokeOncePerPressInQuick() {
        UiActivity a;
        QQmlEngine engine;
        QQmlComponent c(&engine);
        c.setData("import QtQuick\n"
                  "Item { anchors.fill: parent; TapHandler {}\n"
                  "  Item { anchors.fill: parent; TapHandler {} } }", QUrl());
        QQuickWindow w; w.resize(40, 40);
        std::unique_ptr<QQuickItem> root(qobject_cast<QQuickItem*>(c.create()));
        QVERIFY2(root, qPrintable(c.errorString()));
        root->setParentItem(w.contentItem());
        w.show();
        QVERIFY(QTest::qWaitForWindowExposed(&w));
        QSignalSpy spy(&a, &UiActivity::inputWoke);
        QSignalSpy pressed(&a, &UiActivity::windowPressed);
        QTest::mousePress(&w, Qt::LeftButton, Qt::NoModifier, QPoint(20, 20));
        QCOMPARE(spy.count(), 1);
        QCOMPARE(pressed.count(), 1);
        QCOMPARE(pressed.at(0).at(0).value<QObject*>(), &w);
        QTest::mouseRelease(&w, Qt::LeftButton, Qt::NoModifier, QPoint(20, 20));
        QCOMPARE(pressed.count(), 1);
    }
    // keyFocus: focus reached by Tab, Backtab or a shortcut; a press or a mouse focus ends it
    void keyFocusFollowsTheLastFocusReason() {
        UiActivity a;
        QQmlEngine engine;
        QQmlComponent c(&engine);
        c.setData("import QtQuick\n"
                  "Item { anchors.fill: parent\n"
                  "  Item { objectName: \"one\"; width: 10; height: 10 }\n"
                  "  Item { objectName: \"two\"; width: 10; height: 10 } }", QUrl());
        QQuickWindow w; w.resize(40, 40);
        std::unique_ptr<QQuickItem> root(qobject_cast<QQuickItem*>(c.create()));
        QVERIFY2(root, qPrintable(c.errorString()));
        root->setParentItem(w.contentItem());
        w.show();
        QVERIFY(QTest::qWaitForWindowExposed(&w));
        w.requestActivate();
        QVERIFY(QTest::qWaitForWindowActive(&w));
        auto* one = root->findChild<QQuickItem*>("one");
        auto* two = root->findChild<QQuickItem*>("two");
        QSignalSpy spy(&a, &UiActivity::keyFocusChanged);
        QCOMPARE(a.keyFocus(), false);
        one->forceActiveFocus(Qt::TabFocusReason);
        QCOMPARE(a.keyFocus(), true);
        two->forceActiveFocus(Qt::OtherFocusReason);
        QCOMPARE(a.keyFocus(), true);
        QTest::mousePress(&w, Qt::LeftButton, Qt::NoModifier, QPoint(30, 30));
        QCOMPARE(a.keyFocus(), false);
        QTest::mouseRelease(&w, Qt::LeftButton, Qt::NoModifier, QPoint(30, 30));
        one->forceActiveFocus(Qt::BacktabFocusReason);
        QCOMPARE(a.keyFocus(), true);
        two->forceActiveFocus(Qt::MouseFocusReason);
        QCOMPARE(a.keyFocus(), false);
        one->forceActiveFocus(Qt::ShortcutFocusReason);
        QCOMPARE(a.keyFocus(), true);
        QCOMPARE(spy.count(), 5);
        // a touch ends it too
        QTouchEvent touch(QEvent::TouchBegin);
        QGuiApplication::sendEvent(&w, &touch);
        QCOMPARE(a.keyFocus(), false);
        // the focused item hears of its focus with keyFocus already set, so a ring built then shows
        bool seen = false;
        connect(two, &QQuickItem::activeFocusChanged, this, [&](bool on) { if (on) seen = a.keyFocus(); });
        two->forceActiveFocus(Qt::TabFocusReason);
        QVERIFY(seen);
    }
    // The window's cursor blanks at once and comes back on unhide; a null window is ignored.
    void windowCursorHides() {
        UiActivity a;
        QQuickWindow w; w.resize(20, 20); w.show();
        QVERIFY(QTest::qWaitForWindowExposed(&w));
        a.setWindowCursorHidden(&w, true);
        QCOMPARE(w.cursor().shape(), Qt::BlankCursor);
        a.setWindowCursorHidden(&w, true);
        QCOMPARE(w.cursor().shape(), Qt::BlankCursor);
        a.setWindowCursorHidden(&w, false);
        QCOMPARE(w.cursor().shape(), Qt::ArrowCursor);
        a.setWindowCursorHidden(&w, false);
        QCOMPARE(w.cursor().shape(), Qt::ArrowCursor);
        a.setWindowCursorHidden(nullptr, true);
        QCOMPARE(w.cursor().shape(), Qt::ArrowCursor);
    }
};
QTEST_MAIN(TstUiActivity)
#include "tst_uiactivity.moc"
