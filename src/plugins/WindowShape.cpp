#include "WindowShape.h"

#include <QPolygon>
#include <QRect>
#include <QVariant>
#include <QtNumeric>

// --- window shaping (region.txt) -------------------------------------------
//
// kMaxPolygons / kMaxPointsPerPolygon bound how much of the argument is parsed.
// kCoordLimit is the native range of an X11 region and a wl_region, not the
// window size: real region.txt files run past their window.
// kShapeWorkBudget bounds scan conversion, the real cost: QRegion(QPolygon)
// emits up to ceil(points/2) rects per scanline, so cost follows vertical span,
// not point count. The worst shape 32k admits takes ~22 ms
// (theWorstCaseTheCapsPermitStaysInBudget measures it). It bounds what a shape
// costs, not what a hostile plugin can do.
//
// Over-budget polygons are dropped, never clamped (a moved corner is a
// different shape), one polygon at a time, and counted on stderr. The estimate
// assumes the worst and overcharges smooth outlines (a 1000-point outline over
// 116 rows is dropped); classic skins are quads, costing 1 each through the
// rectangle shortcut. If a detailed outline loses polygons, fix the estimate
// (count edge crossings per scanline), not the budget.
static constexpr int kMaxPolygons = 512;
static constexpr int kMaxPointsPerPolygon = 8192;
static constexpr int kCoordLimit = 32767;
static constexpr long long kShapeWorkBudget = 32 * 1024;

// An axis-aligned rectangle (every quad in a real region.txt) costs one rect,
// not one per scanline, which keeps the budget tight. Matches the scan
// converter: right and bottom edges are exclusive, as region.txt means them.
//
// Three tests, each rejecting a shape the other two accept; without any one,
// a non-rectangle is silently served as a rectangle:
//   (a) every corner on the bounding box: rejects an interior corner;
//   (b) every edge axis-parallel: rejects a bowtie;
//   (c) all four distinct corners present: rejects a spike such as
//       (0,0) (10,0) (10,7) (10,0), whose QRegion is empty.
// theRectangleShortcutAgreesWithTheScanConverter carries the case.
static bool shapeAxisAlignedRect(const QPolygon& poly, QRect* out) {
    if (poly.size() != 4) return false;
    const QRect b = poly.boundingRect();
    if (b.width() < 2 || b.height() < 2) return false;   // degenerate: let the scan converter say so
    // (a)
    for (const QPoint& p : poly)
        if ((p.x() != b.left() && p.x() != b.right())
            || (p.y() != b.top() && p.y() != b.bottom())) return false;
    // (b) exactly one coordinate changes per edge — both, or neither, is not a
    // rectangle traversal
    for (int i = 0; i < 4; ++i) {
        const QPoint a = poly.at(i), c = poly.at((i + 1) % 4);
        if ((a.x() != c.x()) == (a.y() != c.y())) return false;
    }
    // (c) all four corners actually present. Without this a repeated corner
    // passes (a) and (b) and a spike is served as a filled rectangle.
    int seen = 0;
    for (const QPoint& p : poly)
        seen |= 1 << ((p.x() == b.right() ? 1 : 0) | (p.y() == b.bottom() ? 2 : 0));
    if (seen != 0b1111) return false;

    *out = QRect(b.left(), b.top(), b.right() - b.left(), b.bottom() - b.top());
    return true;
}

// An upper bound on the rects QRegion(QPolygon) can emit for this polygon: at
// most one span per edge-crossing pair, on every scanline it covers.
static long long shapeWork(const QPolygon& poly) {
    QRect r;
    if (shapeAxisAlignedRect(poly, &r)) return 1;
    return (long long)((poly.size() + 1) / 2) * qMax(1, poly.boundingRect().height());
}

// One coordinate. qIsFinite FIRST, not qBound: qBound(-32767.0, NaN, 32767.0)
// returns the LOW bound rather than rejecting, so a NaN corner would silently
// become a real one at the far edge of the shape instead of invalidating its
// polygon. (std::clamp differs again and returns the NaN.) Both are wrong here.
static bool shapeCoordinate(const QVariant& v, int* out) {
    bool ok = false;
    const double d = v.toDouble(&ok);
    if (!ok || !qIsFinite(d) || d < -kCoordLimit || d > kCoordLimit) return false;
    *out = int(d);
    return true;
}

// A point in any of the three shapes a plugin can reasonably arrive at: a
// {x,y} object, a two-element [x,y] array, or a real QPoint/QPointF.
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

// One polygon, whole or not at all: dropping only a malformed point would
// re-link the outline into a different shape and report success.
static bool shapePolygon(const QVariant& v, QPolygon* out) {
    if (v.metaType().id() != QMetaType::QVariantList) return false;
    const QVariantList raw = v.toList();
    if (raw.isEmpty()) return false;

    QPolygon poly;
    QPoint p;
    if (shapePoint(raw.first(), &p)) {              // a list of POINTS
        if (raw.size() > kMaxPointsPerPolygon) return false;
        poly.reserve(int(raw.size()));
        for (const QVariant& e : raw) {
            if (!shapePoint(e, &p)) return false;
            poly << p;
        }
    } else {                                        // a FLAT coordinate list
        // What a region.txt `PointList=5,0 270,0 …` line parses to. An odd
        // count is a coordinate without its partner: unusable, not roundable.
        if (raw.size() % 2 != 0) return false;
        if (raw.size() / 2 > kMaxPointsPerPolygon) return false;
        poly.reserve(int(raw.size()) / 2);
        for (qsizetype i = 0; i < raw.size(); i += 2) {
            if (!shapeCoordinate(raw.at(i), &p.rx())
                || !shapeCoordinate(raw.at(i + 1), &p.ry())) return false;
            poly << p;
        }
    }
    // Fewer than three corners enclose nothing. QRegion would accept them and
    // produce an empty region, which is the same OUTCOME — saying it here is
    // what makes "one point" a named rejection that gets counted and reported,
    // instead of a silent no-op indistinguishable from success.
    if (poly.size() < 3) return false;
    *out = poly;
    return true;
}

QRegion windowShapeRegion(const QVariantList& polygons, int* dropped) {
    int bad = 0;
    // The excess is DROPPED, not an error: refusing the whole shape over the
    // 513th polygon would turn a merely greedy skin into a rectangular one.
    const int n = int(qMin(polygons.size(), qsizetype(kMaxPolygons)));
    bad += int(polygons.size()) - n;

    QRegion region;
    long long work = 0;
    for (int i = 0; i < n; ++i) {
        QPolygon poly;
        if (!shapePolygon(polygons.at(i), &poly)) { ++bad; continue; }
        // Charged BEFORE the conversion, from the parsed corners: the blow-up
        // happens inside QRegion's constructor, so a check afterwards would be
        // a check after the cost has already been paid.
        const long long cost = shapeWork(poly);
        if (work + cost > kShapeWorkBudget) { ++bad; continue; }
        work += cost;
        QRect r;
        if (shapeAxisAlignedRect(poly, &r)) region += QRegion(r);   // identical, without the scan
        else region += QRegion(poly);
    }
    if (dropped) *dropped = bad;
    return region;
}
