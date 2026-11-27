#pragma once
#include <QJsonObject>
#include <QSize>
#include <QString>
#include <QtGlobal>

// A plugin window's manifest numbers: the range the shell accepts, and the
// quantiser that snaps a requested size to the window's resize grid.
namespace windowdecl {

// The largest edge, in logical pixels, a declared size, minimum or step may
// have. Keeps `want - base + step / 2` and the scaled sizes (x4) inside an int.
constexpr int kMaxWindowEdge = 16384;

// Empty when every size in a ui.windows[] entry is a whole pixel count in
// 1..kMaxWindowEdge; a minimum or step may be absent or 0 (none). Otherwise what is wrong.
inline QString error(const QJsonObject& decl) {
    const auto bad = [](const QJsonValue& v, bool optional) {
        if (optional && v.isUndefined()) return false;
        const double d = v.toDouble(-1);
        return !(v.isDouble() && d >= (optional ? 0 : 1) && d <= kMaxWindowEdge && d == double(qint64(d)));
    };
    const QString id = decl.value(QStringLiteral("id")).toString();
    const auto msg = [&](const QString& key, int lowest = 1) {
        return QStringLiteral("window %1: %2 must be a whole pixel count from %3 to %4")
            .arg(id, key).arg(lowest).arg(kMaxWindowEdge);
    };
    for (const char* k : {"width", "height"})
        if (bad(decl.value(QLatin1String(k)), false)) return msg(QLatin1String(k));
    if (decl.contains(QStringLiteral("shade"))
        && bad(decl.value(QStringLiteral("shade")).toObject().value(QStringLiteral("height")), false))
        return msg(QStringLiteral("shade.height"));
    // minimums and steps: 0 is none
    const QJsonObject r = decl.value(QStringLiteral("resize")).toObject();
    for (const char* k : {"stepH", "stepW", "minHeight", "minWidth"})
        if (bad(r.value(QLatin1String(k)), true)) return msg(QStringLiteral("resize.") + QLatin1String(k), 0);
    return {};
}

// An axis's grid anchor and floor: the declared minimum if positive, else the
// declared size. Shared so the quantiser and the size limits agree on the minimum.
inline int axisBase(int minimum, int declared) {
    return qBound(1, minimum > 0 ? minimum : declared, kMaxWindowEdge);
}

// One axis. `free` is whether the manifest listed this axis in `axes`. Every
// input is clamped to 1..kMaxWindowEdge, so a declaration that skipped error()
// still yields a size in that range.
inline int quantiseAxis(int req, int declared, bool free, int minimum, int step) {
    if (!free) return qBound(1, declared, kMaxWindowEdge);   // the manifest pinned it
    const int base = axisBase(minimum, declared);
    const int want = qBound(1, req, kMaxWindowEdge);
    step = qMin(step, kMaxWindowEdge);
    if (want <= base || step <= 0) return qMax(base, want);
    // Nearest permitted, which is what a drag wants: the edge follows the
    // pointer to the closer step rather than always the one behind it.
    const int k = (want - base + step / 2) / step;
    const int v = base + k * step;
    return v > kMaxWindowEdge ? v - step : v;   // the last grid point inside the range
}

// The size nearest `req` that `decl`'s resize block permits (see
// PluginWindowHost::quantiseSize). An `axes` value other than v/h/vh pins both.
inline QSize quantiseSize(const QJsonObject& decl, const QSize& req) {
    const QJsonObject r = decl.value(QStringLiteral("resize")).toObject();
    const QString axes = r.value(QStringLiteral("axes")).toString();
    const bool horz = axes == QLatin1String("h") || axes == QLatin1String("vh");
    const bool vert = axes == QLatin1String("v") || axes == QLatin1String("vh");
    return QSize(quantiseAxis(req.width(), decl.value(QStringLiteral("width")).toInt(), horz,
                              r.value(QStringLiteral("minWidth")).toInt(),
                              r.value(QStringLiteral("stepW")).toInt()),
                 quantiseAxis(req.height(), decl.value(QStringLiteral("height")).toInt(), vert,
                              r.value(QStringLiteral("minHeight")).toInt(),
                              r.value(QStringLiteral("stepH")).toInt()));
}

}   // namespace windowdecl
