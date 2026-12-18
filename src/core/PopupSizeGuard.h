#pragma once
#include <QEvent>
#include <QObject>
#include <QWindow>

class PopupSizeGuard : public QObject {
public:
    using QObject::QObject;
    bool eventFilter(QObject* o, QEvent* e) override {
        if (e->type() != QEvent::Show || !o->isWindowType()) return false;
        auto* w = static_cast<QWindow*>(o);
        if ((w->type() == Qt::ToolTip || w->type() == Qt::Popup) && (w->width() < 1 || w->height() < 1)) {
            qWarning("popup %s shown at %dx%d", qPrintable(w->objectName()), w->width(), w->height());
            w->resize(qMax(1, w->width()), qMax(1, w->height()));
        }
        return false;
    }
};
