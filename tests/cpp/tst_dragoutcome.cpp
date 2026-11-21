#include <QtTest>
#include <QQmlComponent>
#include <QQmlContext>
#include <QQmlEngine>
#include "DragOutcome.h"
#ifdef MELO_HAVE_SIGNAL_SPY
#include <QtCore/private/qobject_p.h>
#endif

// QtWayland's data source as the watcher sees it: its class name and its signals
namespace QtWaylandClient {
class QWaylandDataSource : public QObject {
    Q_OBJECT
signals:
    void cancelled();
    void dndResponseUpdated(bool accepted, Qt::DropAction action);
    void dndDropped(bool accepted, Qt::DropAction action);
};
}
class OtherSource : public QObject {
    Q_OBJECT
signals:
    void dndDropped(bool accepted, Qt::DropAction action);
};

class TstDragOutcome : public QObject {
    Q_OBJECT
private slots:
    // KWin on a release over the desktop: drop performed, then cancelled
    void a_drop_then_cancel_is_a_drop() {
        if (!DragOutcome::watchesWayland()) QSKIP("built without QtCore's private headers");
        QtWaylandClient::QWaylandDataSource src;
        DragOutcome o;
        o.begin();
        emit src.dndDropped(false, Qt::IgnoreAction);
        emit src.cancelled();
        o.finish(QStringLiteral("wayland"));
        QVERIFY(o.dropPerformed());
    }
    // Esc, and Mutter or Hyprland on either: cancelled alone
    void cancelled_alone_is_a_cancel() {
        QtWaylandClient::QWaylandDataSource src;
        DragOutcome o;
        o.begin();
        emit src.dndResponseUpdated(false, Qt::IgnoreAction);
        emit src.cancelled();
        o.finish(QStringLiteral("wayland"));
        QVERIFY(!o.dropPerformed());
    }
    void another_class_is_not_the_source() {
        OtherSource src;
        DragOutcome o;
        o.begin();
        emit src.dndDropped(false, Qt::IgnoreAction);
        o.finish(QStringLiteral("wayland"));
        QVERIFY(!o.dropPerformed());
    }
    // a drop before begin() or after end() is not this drag's
    void only_while_armed() {
        if (!DragOutcome::watchesWayland()) QSKIP("built without QtCore's private headers");
        QtWaylandClient::QWaylandDataSource src;
        DragOutcome o;
        emit src.dndDropped(false, Qt::IgnoreAction);
        o.begin();
        o.finish(QStringLiteral("wayland"));
        QVERIFY(!o.dropPerformed());
        emit src.dndDropped(false, Qt::IgnoreAction);
        QVERIFY(!o.dropPerformed());
        o.begin();
        emit src.dndDropped(false, Qt::IgnoreAction);
        o.finish(QStringLiteral("wayland"));
        QVERIFY(o.dropPerformed());
        o.begin();
        QVERIFY(!o.dropPerformed());
        o.finish(QStringLiteral("wayland"));
        QVERIFY(!o.dropPerformed());
    }
    void end_without_begin_is_a_cancel() {
        DragOutcome o;
        o.end();
        QVERIFY(!o.dropPerformed());
    }
    // X11 and Windows: no button held at the end is a release
    void elsewhere_a_released_button_is_a_drop() {
        DragOutcome o;
        o.begin();
        o.finish(QStringLiteral("xcb"));
        QVERIFY(o.dropPerformed());
    }
    // QML's Drag.onDragFinished ends the watch from inside the signal that ends the drag
    void ended_from_a_qml_handler() {
        DragOutcome o;
        QQmlEngine engine;
        engine.rootContext()->setContextProperty("Outcome", &o);
        QQmlComponent c(&engine);
        c.setData("import QtQml\nQtObject { signal finished(); onFinished: Outcome.end() }", QUrl());
        std::unique_ptr<QObject> obj(c.create());
        QVERIFY2(obj, qPrintable(c.errorString()));
        o.begin();
        QMetaObject::invokeMethod(obj.get(), "finished");
        QCoreApplication::processEvents();
#ifdef MELO_HAVE_SIGNAL_SPY
        QCOMPARE(qt_signal_spy_callback_set.loadAcquire(), nullptr);
#endif
    }
#ifdef MELO_HAVE_SIGNAL_SPY
    // the removal end() leaves for the event loop does not undo a begin() made before it runs
    void armed_again_before_the_removal() {
        QtWaylandClient::QWaylandDataSource src;
        DragOutcome o;
        o.begin();
        o.finish(QStringLiteral("wayland"));
        o.begin();
        QCoreApplication::processEvents();
        QVERIFY(qt_signal_spy_callback_set.loadAcquire() != nullptr);
        emit src.dndDropped(false, Qt::IgnoreAction);
        o.finish(QStringLiteral("wayland"));
        QVERIFY(o.dropPerformed());
        QCoreApplication::processEvents();
        QCOMPARE(qt_signal_spy_callback_set.loadAcquire(), nullptr);
    }
    // a holder that replaced the hook and cleared it without chaining back leaves the next drag watched
    void a_hook_replaced_and_cleared_is_installed_again() {
        static QSignalSpyCallbackSet theirs{nullptr, nullptr, nullptr, nullptr};
        QtWaylandClient::QWaylandDataSource src;
        DragOutcome o;
        o.begin();
        qt_register_signal_spy_callbacks(&theirs);
        o.finish(QStringLiteral("wayland"));
        QCoreApplication::processEvents();
        QCOMPARE(qt_signal_spy_callback_set.loadAcquire(), &theirs);
        qt_register_signal_spy_callbacks(nullptr);
        o.begin();
        emit src.dndDropped(false, Qt::IgnoreAction);
        o.finish(QStringLiteral("wayland"));
        QVERIFY(o.dropPerformed());
        QCoreApplication::processEvents();
        QCOMPARE(qt_signal_spy_callback_set.loadAcquire(), nullptr);
    }
    // a holder under us that chains back to us is called once, not in a loop
    void a_holder_chaining_back_is_called_once() {
        static int seen = 0;
        static QSignalSpyCallbackSet* back = nullptr;
        static QSignalSpyCallbackSet theirs{[](QObject* c, int i, void** a) {
            ++seen; if (back && back->signal_begin_callback) back->signal_begin_callback(c, i, a); }, nullptr, nullptr, nullptr};
        QtWaylandClient::QWaylandDataSource src;
        DragOutcome o;
        o.begin();
        back = qt_signal_spy_callback_set.loadAcquire();
        qt_register_signal_spy_callbacks(&theirs);
        o.finish(QStringLiteral("wayland"));
        QCoreApplication::processEvents();
        o.begin();
        seen = 0;
        emit src.cancelled();
        QCOMPARE(seen, 1);
        o.finish(QStringLiteral("wayland"));
        QCoreApplication::processEvents();
        QCOMPARE(qt_signal_spy_callback_set.loadAcquire(), &theirs);
        back = nullptr;
        qt_register_signal_spy_callbacks(nullptr);
    }
    // another holder of Qt's hook keeps its calls while armed and gets the hook back after
    void a_previous_hook_is_chained_and_restored() {
        static int seen = 0;
        static QSignalSpyCallbackSet theirs{[](QObject*, int, void**) { ++seen; }, nullptr, nullptr, nullptr};
        qt_register_signal_spy_callbacks(&theirs);
        QtWaylandClient::QWaylandDataSource src;
        DragOutcome o;
        o.begin();
        emit src.cancelled();
        QCOMPARE(seen, 1);
        o.finish(QStringLiteral("wayland"));
        QCoreApplication::processEvents();
        QCOMPARE(qt_signal_spy_callback_set.loadAcquire(), &theirs);
        qt_register_signal_spy_callbacks(nullptr);
    }
#endif
};

QTEST_MAIN(TstDragOutcome)
#include "tst_dragoutcome.moc"
