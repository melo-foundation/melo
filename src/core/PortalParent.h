#pragma once
#include <QGuiApplication>
#include <QWindow>

inline bool portalParentCandidate(const QWindow* w) {
    return w && w->type() != Qt::Popup && w->type() != Qt::ToolTip;
}

inline QWindow* portalParentWindow() {
    QWindow* w = QGuiApplication::focusWindow();
    while (w && !portalParentCandidate(w)) w = w->transientParent();
    if (w) return w;
    for (QWindow* t : QGuiApplication::topLevelWindows())
        if (t->isVisible() && portalParentCandidate(t)) return t;
    return nullptr;
}
