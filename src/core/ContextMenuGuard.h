#pragma once
#include <QContextMenuEvent>
#include <QObject>
#include <QQuickWindow>

// Qt 6.12 reads a context menu event at (0,0) as a keyboard one and maps the
// window's active focus item without checking it: a right-click on the corner
// of a window with nothing focused (a menu opened under the pointer, on X11)
// dereferences null. melo opens its menus from its own handlers, so the event
// is dropped there.
class ContextMenuGuard : public QObject {
public:
    using QObject::QObject;
    bool eventFilter(QObject* o, QEvent* e) override {
        if (e->type() != QEvent::ContextMenu) return false;
        auto* w = qobject_cast<QQuickWindow*>(o);
        return w && !w->activeFocusItem() && static_cast<QContextMenuEvent*>(e)->pos().isNull();
    }
};
