#include "WindowShape.h"

#include <QPolygon>
#include <QRect>
#include <QVariant>
#include <QtNumeric>

static constexpr int kMaxPolygons = 512;
static constexpr int kMaxPointsPerPolygon = 8192;
static constexpr int kCoordLimit = 32767;
static constexpr long long kShapeWorkBudget = 32 * 1024;

static bool shapeAxisAlignedRect(const QPolygon& poly, QRect* out) {
    if (poly.size() != 4) return false;
    const QRect b = poly.boundingRect();
    if (b.width() < 2 || b.height() < 2) return false;
    for (const QPoint& p : poly)
        if ((p.x() != b.left() && p.x() != b.right())
            || (p.y() != b.top() && p.y() != b.bottom())) return false;
    for (int i = 0; i < 4; ++i) {
        const QPoint a = poly.at(i), c = poly.at((i + 1) % 4);
        if ((a.x() != c.x()) == (a.y() != c.y())) return false;
    }
    int seen = 0;
    for (const QPoint& p : poly)
        seen |= 1 << ((p.x() == b.right() ? 1 : 0) | (p.y() == b.bottom() ? 2 : 0));
    if (seen != 0b1111) return false;

    *out = QRect(b.left(), b.top(), b.right() - b.left(), b.bottom() - b.top());
    return true;
}

static long long shapeWork(const QPolygon& poly) {
    QRect r;
    if (shapeAxisAlignedRect(poly, &r)) return 1;
    return (long long)((poly.size() + 1) / 2) * qMax(1, poly.boundingRect().height());
}

static bool shapeCoordinate(const QVariant& v, int* out) {
    bool ok = false;
    const double d = v.toDouble(&ok);
    if (!ok || !qIsFinite(d) || d < -kCoordLimit || d > kCoordLimit) return false;
    *out = int(d);
    return true;
}

static bool shapePoint(const QVariant& v, QPoint* out) {
    switch (v.metaType().id()) {
    case QMetaType::QPoint:
    case QMetaType::QPointF: {
        const QPointF p = v.toPointF();
        return shapeCoordinate(p.x(), &out->rx()) && shapeCoordinate(p.y(), &out->ry());
    }
    case QMetaType::QVariantMap: {
        const QVariantMap m = v.toMap();
        const auto x = m.constFind(QStringLiteral("x")), y = m.constFind(QStringLiteral("y"));
        return x != m.cend() && y != m.cend()
            && shapeCoordinate(*x, &out->rx()) && shapeCoordinate(*y, &out->ry());
    }
    case QMetaType::QVariantList: {
        const QVariantList l = v.toList();
        return l.size() == 2
            && shapeCoordinate(l.at(0), &out->rx()) && shapeCoordinate(l.at(1), &out->ry());
    }
    default:
        return false;
    }
}

static bool shapePolygon(const QVariant& v, QPolygon* out) {
    if (v.metaType().id() != QMetaType::QVariantList) return false;
    const QVariantList raw = v.toList();
    if (raw.isEmpty()) return false;

    QPolygon poly;
    QPoint p;
    if (shapePoint(raw.first(), &p)) {
        if (raw.size() > kMaxPointsPerPolygon) return false;
        poly.reserve(int(raw.size()));
        for (const QVariant& e : raw) {
            if (!shapePoint(e, &p)) return false;
            poly << p;
        }
    } else {
        if (raw.size() % 2 != 0) return false;
        if (raw.size() / 2 > kMaxPointsPerPolygon) return false;
        poly.reserve(int(raw.size()) / 2);
        for (qsizetype i = 0; i < raw.size(); i += 2) {
            if (!shapeCoordinate(raw.at(i), &p.rx())
                || !shapeCoordinate(raw.at(i + 1), &p.ry())) return false;
            poly << p;
        }
    }
    if (poly.size() < 3) return false;
    *out = poly;
    return true;
}

QRegion windowShapeRegion(const QVariantList& polygons, int* dropped) {
    int bad = 0;
    const int n = int(qMin(polygons.size(), qsizetype(kMaxPolygons)));
    bad += int(polygons.size()) - n;

    QRegion region;
    long long work = 0;
    for (int i = 0; i < n; ++i) {
        QPolygon poly;
        if (!shapePolygon(polygons.at(i), &poly)) { ++bad; continue; }
        const long long cost = shapeWork(poly);
        if (work + cost > kShapeWorkBudget) { ++bad; continue; }
        work += cost;
        QRect r;
        if (shapeAxisAlignedRect(poly, &r)) region += QRegion(r);
        else region += QRegion(poly);
    }
    if (dropped) *dropped = bad;
    return region;
}
