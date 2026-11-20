#include <QtTest>
#include <QQuickItem>
#include <QQuickWindow>
#include "ContextMenuGuard.h"

// A right-click at a focusless window's (0,0) never reaches Qt Quick's context
// menu delivery, which dereferences the null focus item there.
class TstContextMenuGuard : public QObject {
    Q_OBJECT
private slots:
    void cornerClickWithoutFocusIsDropped() {
        ContextMenuGuard guard;
        qApp->installEventFilter(&guard);
        QQuickWindow w;
        w.resize(100, 100);
        QVERIFY(!w.activeFocusItem());
        QContextMenuEvent corner(QContextMenuEvent::Mouse, QPoint(0, 0), QPoint(0, 0));
        QCoreApplication::sendEvent(&w, &corner);   // without the guard: SIGSEGV
        QContextMenuEvent inside(QContextMenuEvent::Mouse, QPoint(10, 10), QPoint(10, 10));
        QVERIFY(!guard.eventFilter(&w, &inside));
        QVERIFY(guard.eventFilter(&w, &corner));
        qApp->removeEventFilter(&guard);
    }
};

QTEST_MAIN(TstContextMenuGuard)
#include "tst_contextmenuguard.moc"
