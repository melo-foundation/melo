#pragma once

#include <QQuickWindow>
#include <QRegion>
#include <QWindow>

// Presents a frame, so a surface's commit carries the state staged on it (a blur,
// contrast or input region). The basic render loop renders a bare requestUpdate()
// without presenting: a QQuickWindow is asked through update().
inline void presentNextFrame(QWindow* w) {
    if (auto* q = qobject_cast<QQuickWindow*>(w)) q->update();
    else if (w) w->requestUpdate();
}

// Writes `want` only when it differs from the window's current mask. On Wayland
// (`commit`), wl_surface.set_input_region is double-buffered until the next commit,
// so a visible window presents a frame to latch it.
inline bool applyWindowMask(QWindow* w, const QRegion& want, bool commit) {
    if (!w || w->mask() == want) return false;
    w->setMask(want);
    if (commit && w->isVisible()) presentNextFrame(w);
    return true;
}
