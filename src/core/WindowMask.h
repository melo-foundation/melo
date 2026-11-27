#pragma once
#include <QRegion>

// QWindow::setMask(QRegion()) means "no mask", but Mutter on X11 keeps
// clipping the window to the last shape it was sent: a window that drops its
// shape and then grows (maximising) draws only in its old rectangle. A
// rectangle larger than any window reads as unshaped everywhere.
inline QRegion meloWindowMask(const QRegion& shape) {
    return shape.isEmpty() ? QRegion(0, 0, 32767, 32767) : shape;
}

// a rounded rectangle as a region: the corners as quarter discs, r <= 0 square
inline QRegion meloRoundedRegion(const QRect& f, int r) {
    const int x = f.x(), y = f.y(), w = f.width(), h = f.height();
    if (r <= 0) return QRegion(f);
    r = qMin(r, qMin(w, h) / 2);
    QRegion reg(x + r, y, w - 2 * r, h);
    reg += QRegion(x, y + r, w, h - 2 * r);
    reg += QRegion(x, y, 2 * r, 2 * r, QRegion::Ellipse);
    reg += QRegion(x + w - 2 * r, y, 2 * r, 2 * r, QRegion::Ellipse);
    reg += QRegion(x, y + h - 2 * r, 2 * r, 2 * r, QRegion::Ellipse);
    reg += QRegion(x + w - 2 * r, y + h - 2 * r, 2 * r, 2 * r, QRegion::Ellipse);
    return reg;
}
