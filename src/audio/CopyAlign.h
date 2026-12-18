#pragma once
#include "SourceDeck.h"
#include <algorithm>
#include <cmath>

struct CopyAlignment {
    double offset = 0;
    double peak = 0;
    bool found = false;
};

inline constexpr double kCopyAlignStrong = 0.6;

inline CopyAlignment alignCopies(const DeckTrail& old, const DeckTrail& fresh, double offset, double from, double to,
                                 double search) {
    CopyAlignment out{offset, 0, false};
    if (old.start < 0 || fresh.start < 0 || to <= from) return out;
    const auto index = [](const DeckTrail& t, double at) { return std::lround((at - t.start) * kTrailRate); };
    const long n0 = index(fresh, from), n1 = index(fresh, to);
    const long lags = std::lround(search * kTrailRate);
    const long o0 = index(old, from - offset);
    if (n0 < 0 || n1 > long(fresh.s.size()) || o0 - lags < 0 || o0 + (n1 - n0) + lags > long(old.s.size())) return out;
    const long len = n1 - n0;
    double ww = 0;
    for (long i = 0; i < len; ++i) ww += double(fresh.s[size_t(n0 + i)]) * fresh.s[size_t(n0 + i)];
    if (ww <= 1e-9) return out;
    std::vector<double> c(size_t(2 * lags + 1), 0.0);
    for (long k = -lags; k <= lags; ++k) {
        double xy = 0, yy = 0;
        const long o = o0 - k;
        for (long i = 0; i < len; ++i) {
            const double y = old.s[size_t(o + i)];
            xy += double(fresh.s[size_t(n0 + i)]) * y;
            yy += y * y;
        }
        c[size_t(k + lags)] = yy > 1e-9 ? xy / std::sqrt(ww * yy) : 0;
    }
    const double top = *std::max_element(c.cbegin(), c.cend());
    long k = 0;
    for (long j = -lags; j <= lags; ++j)
        if (c[size_t(j + lags)] >= top - 0.01 && (c[size_t(k + lags)] < top - 0.01 || std::abs(j) < std::abs(k))) k = j;
    const auto best = c.cbegin() + (k + lags);
    double lag = double(k);
    if (k > -lags && k < lags) {
        const double a = c[size_t(k + lags - 1)], b = *best, d = c[size_t(k + lags + 1)];
        const double den = a - 2 * b + d;
        if (std::abs(den) > 1e-12) lag += std::clamp(0.5 * (a - d) / den, -0.5, 0.5);
    }
    out.peak = std::max(0.0, *best);
    out.found = *best >= kCopyAlignStrong && k > -lags && k < lags;
    if (out.found) out.offset = offset + lag / kTrailRate;
    return out;
}
