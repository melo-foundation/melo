#pragma once
#include <QByteArray>
#include <QImage>
#include <QList>
#include <QRect>
#include <QRegion>
#include <QSize>
#include <functional>

inline QByteArray x11CompositorSelection(int screen) {
    return QByteArrayLiteral("_NET_WM_CM_S") + QByteArray::number(screen);
}

inline bool x11CompositorOwned(int screen, const std::function<quint32(const QByteArray&)>& owner) {
    return owner(x11CompositorSelection(screen)) != 0;
}

inline QRegion splashShape(const QImage& still, const QSize& size) {
    if (still.isNull() || size.isEmpty()) return {};
    const QImage img = still.scaled(size, Qt::IgnoreAspectRatio, Qt::SmoothTransformation)
                           .convertToFormat(QImage::Format_ARGB32);
    QList<QRect> runs;
    for (int y = 0; y < img.height(); ++y) {
        const auto* row = reinterpret_cast<const QRgb*>(img.constScanLine(y));
        int start = -1;
        for (int x = 0; x <= img.width(); ++x) {
            const bool in = x < img.width() && qAlpha(row[x]) >= 128;
            if (in && start < 0) start = x;
            if (!in && start >= 0) {
                runs.append(QRect(start, y, x - start, 1));
                start = -1;
            }
        }
    }
    QRegion r;
    r.setRects(runs.constData(), int(runs.size()));
    return r;
}
