#pragma once

#include <QQuickWindow>
#include <QRegion>
#include <QWindow>

inline void presentNextFrame(QWindow* w) {
    if (auto* q = qobject_cast<QQuickWindow*>(w)) q->update();
    else if (w) w->requestUpdate();
}

inline bool applyWindowMask(QWindow* w, const QRegion& want, bool commit) {
    if (!w || w->mask() == want) return false;
    w->setMask(want);
    if (commit && w->isVisible()) presentNextFrame(w);
    return true;
}
