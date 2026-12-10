#pragma once
#include <QGuiApplication>
#include <QWindow>

// The window a file dialog belongs to: the focused one, or the window a focused
// popup or tooltip belongs to (a menu row closes its menu before the dialog
// opens). No focus: the first visible ordinary window.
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
