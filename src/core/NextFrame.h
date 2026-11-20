#pragma once

#include <QQuickWindow>
#include <QWindow>

// Presents a frame, so a surface's commit carries the state staged on it (a blur
// or contrast region). The basic render loop renders a bare requestUpdate()
// without presenting: a QQuickWindow is asked through update().
inline void presentNextFrame(QWindow* w) {
    if (auto* q = qobject_cast<QQuickWindow*>(w)) q->update();
    else if (w) w->requestUpdate();
}
