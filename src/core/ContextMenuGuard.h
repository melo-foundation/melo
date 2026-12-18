#pragma once
#include <QContextMenuEvent>
#include <QObject>
#include <QQuickWindow>

class ContextMenuGuard : public QObject {
public:
    using QObject::QObject;
    bool eventFilter(QObject* o, QEvent* e) override {
        if (e->type() != QEvent::ContextMenu) return false;
        auto* w = qobject_cast<QQuickWindow*>(o);
        return w && !w->activeFocusItem() && static_cast<QContextMenuEvent*>(e)->pos().isNull();
    }
};
