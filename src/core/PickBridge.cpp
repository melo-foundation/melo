#include "PickBridge.h"
#include <QCoreApplication>
#include <QGuiApplication>
#include <QStyleHints>
#include <QKeyEvent>
#include <QMouseEvent>

PickBridge::PickBridge(QObject* parent) : QObject(parent) {}

void PickBridge::setActive(bool on) {
    if (active_ == on) return;
    active_ = on;
    clicks_ = 0;
    if (on) qApp->installEventFilter(this);
    else {
        qApp->removeEventFilter(this);
        emit ended();
    }
    emit activeChanged();
}

void PickBridge::onPress(QQuickWindow* w, QPointF pos, int clicks) {
    const bool again = w == lastWin_ && (pos - lastPos_).manhattanLength() < 3 && lastPress_.isValid()
                       && lastPress_.elapsed() <= QGuiApplication::styleHints()->mouseDoubleClickInterval();
    if (clicks <= 1) clicks_ = again ? clicks_ + 1 : 1;
    else clicks_ = clicks;
    lastPress_.start();
    lastWin_ = w;
    lastPos_ = pos;
    if (w && !w->isActive()) w->requestActivate();
    emit pressed(w, pos, clicks_);
    if (!keep_) { if (swallowRelease_) endOnRelease_ = true; else setActive(false); }
}

bool PickBridge::onKey(int key) {
    if (key == Qt::Key_Tab || key == Qt::Key_Backtab) {
        if (hoverWin_) emit cycle(hoverWin_, key == Qt::Key_Tab ? 1 : -1);
        return true;
    }
    if (key == Qt::Key_Return || key == Qt::Key_Enter) {
        if (!hoverWin_) return false;
        if (!hoverWin_->isActive()) hoverWin_->requestActivate();
        emit choose(hoverWin_);
        if (!keep_) setActive(false);
        return true;
    }
    return false;
}

bool PickBridge::eventFilter(QObject* obj, QEvent* ev) {
    auto* w = qobject_cast<QQuickWindow*>(obj);
    if (!w) return false;
    if (ev->type() == QEvent::KeyPress || ev->type() == QEvent::ShortcutOverride) {
        const int key = static_cast<QKeyEvent*>(ev)->key();
        if (key == Qt::Key_Tab || key == Qt::Key_Backtab || ((key == Qt::Key_Return || key == Qt::Key_Enter) && hoverWin_)) {
            if (ev->type() == QEvent::ShortcutOverride) { ev->accept(); return true; }
            return onKey(key);
        }
    }
    for (QWindow* x = w; x; x = x->transientParent())
        if (x == editor_) return false;
    switch (ev->type()) {
    case QEvent::MouseMove:
        hoverWin_ = w;
        emit hover(w, static_cast<QMouseEvent*>(ev)->scenePosition());
        return true;
    case QEvent::Leave:
        if (hoverWin_ == w) hoverWin_ = nullptr;
        emit hover(w, QPointF(-1, -1));
        return false;
    case QEvent::Enter:
    case QEvent::HoverEnter:
    case QEvent::HoverMove:
        return true;
    case QEvent::MouseButtonDblClick:
        return true;
    case QEvent::MouseButtonPress: {
        auto* me = static_cast<QMouseEvent*>(ev);
        if (me->button() != Qt::LeftButton) return true;
        swallowRelease_ = true;
        onPress(w, me->scenePosition(), 1);
        return true;
    }
    case QEvent::MouseButtonRelease:
        if (swallowRelease_) {
            swallowRelease_ = false;
            if (endOnRelease_) { endOnRelease_ = false; setActive(false); }
            return true;
        }
        return false;
    case QEvent::KeyPress:
        if (static_cast<QKeyEvent*>(ev)->key() == Qt::Key_Escape) { setActive(false); return true; }
        return false;
    default:
        return false;
    }
}
