#pragma once
#include <QList>
#include <QRegion>
#include <climits>
#include <cmath>

struct BlurSupport {
    enum class Path { None, Ext, Kde };

    bool extBound = false;
    bool extBlurCap = false;
    bool kdeBlur = false;
    bool kdeContrast = false;

    Path path() const {
        if (extBound) return Path::Ext;
        if (kdeBlur) return Path::Kde;
        return Path::None;
    }
    bool blur() const {
        switch (path()) {
        case Path::Ext: return extBlurCap;
        case Path::Kde: return true;
        case Path::None: return false;
        }
        return false;
    }
    bool contrast() const { return !extBound && kdeContrast; }

    bool operator==(const BlurSupport& o) const {
        return extBound == o.extBound && extBlurCap == o.extBlurCap
            && kdeBlur == o.kdeBlur && kdeContrast == o.kdeContrast;
    }
    bool operator!=(const BlurSupport& o) const { return !(*this == o); }
};

inline QRegion extBlurRegion(const QRegion& region) {
    if (!region.isEmpty()) return region;
    return QRegion(INT_MIN / 2, INT_MIN / 2, INT_MAX, INT_MAX);
}

inline QList<quint32> x11BlurCardinals(const QRegion& region, qreal dpr) {
    QList<quint32> out;
    if (dpr <= 0) dpr = 1;
    out.reserve(region.rectCount() * 4);
    for (const QRect& r : region) {
        const int x0 = int(std::floor(r.x() * dpr));
        const int y0 = int(std::floor(r.y() * dpr));
        const int x1 = int(std::ceil((r.x() + r.width()) * dpr));
        const int y1 = int(std::ceil((r.y() + r.height()) * dpr));
        out << quint32(x0) << quint32(y0) << quint32(x1 - x0) << quint32(y1 - y0);
    }
    return out;
}
