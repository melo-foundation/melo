#pragma once
#include <QRect>
#include <QString>
#include <algorithm>

// Where the window shown after a mini/full switch goes, from the one left:
// width shared, each mode keeps its own height, bottom and side edges stay.
// One template for both backends: Windows runs it on ints, KWin on JsNum, which
// writes the same arithmetic into its script.
template <class N> struct FollowRect { N x, y, w, h; };

// collapse: the bar lands on main's bottom barH
template <class N> FollowRect<N> followMini(const FollowRect<N>& main, const N& barH) {
    return {main.x, main.y + main.h - barH, main.w, barH};
}
// expand: main's foot on the bar's foot, grown upward to `h`
template <class N> FollowRect<N> followMain(const FollowRect<N>& mini, const N& barH, const N& w, const N& h) {
    return {mini.x, mini.y + barH - h, w, h};
}

// A JS expression; + and - parenthesise, so the script evaluates in the template's order.
struct JsNum {
    QString s;
    friend JsNum operator+(const JsNum& a, const JsNum& b) { return {QStringLiteral("(%1 + %2)").arg(a.s, b.s)}; }
    friend JsNum operator-(const JsNum& a, const JsNum& b) { return {QStringLiteral("(%1 - %2)").arg(a.s, b.s)}; }
};

inline QRect toQRect(const FollowRect<int>& r) { return QRect(r.x, r.y, r.w, r.h); }
inline FollowRect<int> fromQRect(const QRect& r) { return {r.x(), r.y(), r.width(), r.height()}; }

inline QRect followMiniRect(const QRect& main, int barH) { return toQRect(followMini(fromQRect(main), barH)); }
inline QRect followMainRect(const QRect& mini, int barH, int w, int h) {
    return toQRect(followMain(fromQRect(mini), barH, w, h));
}

// Moved, never resized, into `area`; a rect larger than it keeps its top-left in.
inline QRect followClamp(const QRect& r, const QRect& area) {
    if (area.isEmpty()) return r;
    const int x = std::max(area.left(), std::min(r.x(), area.x() + area.width() - r.width()));
    const int y = std::max(area.top(), std::min(r.y(), area.y() + area.height() - r.height()));
    return QRect(x, y, r.width(), r.height());
}

inline QString jsFrame(const FollowRect<JsNum>& r) {
    return QStringLiteral("{ x: %1, y: %2, width: %3, height: %4 }").arg(r.x.s, r.y.s, r.w.s, r.h.s);
}

// KWin script bodies; they run after findWindowsPrelude (main, mini, k).
inline QString followMiniJs(int barH) {
    const JsNum bar{QStringLiteral("(%1 * k)").arg(barH)};
    const FollowRect<JsNum> g{{QStringLiteral("g.x")}, {QStringLiteral("g.y")},
                              {QStringLiteral("g.width")}, {QStringLiteral("g.height")}};
    return QStringLiteral(
        "if (main && mini) {\n"
        "  const g = main.frameGeometry;\n"
        "  mini.frameGeometry = %1;\n"
        "}\n").arg(jsFrame(followMini(g, bar)));
}

// `width`/`height` 0 keep main's current one; see WindowController::alignForExpand.
inline QString followMainJs(int barH, int width, int height) {
    const JsNum bar{QStringLiteral("(%1 * k)").arg(barH)};
    const JsNum w{width > 0 ? QStringLiteral("(%1 * k)").arg(width) : QStringLiteral("g.width")};
    const QString h = height > 0 ? QStringLiteral("%1 * k").arg(height) : QStringLiteral("g.height");
    const FollowRect<JsNum> m{{QStringLiteral("m.x")}, {QStringLiteral("m.y")},
                              {QStringLiteral("m.width")}, {QStringLiteral("m.height")}};
    return QStringLiteral(
        "if (main && mini) {\n"
        "  const m = mini.frameGeometry;\n"
        "  const g = main.frameGeometry;\n"
        "  const h = %1;\n"
        "  main.frameGeometry = %2;\n"
        "}\n").arg(h, jsFrame(followMain(m, bar, w, JsNum{QStringLiteral("h")})));
}
