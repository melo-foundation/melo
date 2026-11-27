#pragma once
#include <QRect>
#include <QSize>
#include <algorithm>

// A popup grown by `margin` on every side for its face's shadow: the face is what is
// left, and it alone takes input and blur. A margin that leaves no face gives the face
// the whole window.
inline QRect meloShadowFace(const QSize& window, int margin) {
    const int m = std::max(0, margin);
    if (window.width() <= 2 * m || window.height() <= 2 * m) return QRect(QPoint(0, 0), window);
    return QRect(m, m, window.width() - 2 * m, window.height() - 2 * m);
}
