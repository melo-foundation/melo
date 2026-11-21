#pragma once
#include <QJsonArray>
#include <QJsonObject>
#include <QStringList>
#include <QVariantList>
#include <QVariantMap>
#include <QVector>
#include <algorithm>
#include <cmath>

// Where a track starts and ends once silence and SponsorBlock are taken out.
// A range touching the start or the end (or the silence there) moves that edge;
// the rest are mid ranges, skipped by seeking past them.
namespace SkipBounds {

struct Range { double start = 0, end = 0; QString category; };

// SponsorBlock's default categories: every one but filler, as in sponsorblock.js
inline QStringList defaultCategories() {
    return {"music_offtopic", "sponsor", "selfpromo", "interaction", "intro", "outro", "preview", "hook"};
}

// a range submitted against a version more than 3 s longer or shorter is not this one's
constexpr double kFit = 3.0;
// ranges closer than 1 s merge, and a range within 1 s of an edge moves it
constexpr double kSlack = 1.0;

// The chosen categories' ranges, fitted to this length, merged, in time order.
inline QVector<Range> ranges(const QJsonArray& segments, const QStringList& skip, double duration) {
    QVector<Range> picked;
    for (const auto& v : segments) {
        const QJsonObject s = v.toObject();
        const double start = s["start"].toDouble(), end = s["end"].toDouble();
        const double vd = s["videoDuration"].toDouble();
        const bool fits = !(vd > 0 && duration > 0) || std::abs(vd - duration) <= kFit;
        if (fits && skip.contains(s["category"].toString()) && end > start)
            picked.push_back({start, end, s["category"].toString()});
    }
    std::sort(picked.begin(), picked.end(), [](const Range& a, const Range& b) { return a.start < b.start; });
    QVector<Range> out;
    for (const Range& r : picked) {
        if (!out.isEmpty() && r.start <= out.last().end + kSlack) out.last().end = std::max(out.last().end, r.end);
        else out.push_back(r);
    }
    return out;
}

struct Bounds {
    double start = 0;   // first audible moment
    double end = 0;     // where the track ends: the crossfade finishes here; 0 = unknown length
    QVector<Range> mid; // skipped by a seek within the track
};

// silenceStart/silenceEnd: detectSilence's skipStart/skipEnd, 0 when unknown
inline Bounds bounds(const QVector<Range>& rs, double silenceStart, double silenceEnd, double duration) {
    Bounds b;
    b.start = std::max(0.0, silenceStart);
    b.end = silenceEnd > 0 ? silenceEnd : duration;
    int first = 0, last = int(rs.size()) - 1;
    for (; first <= last && rs[first].start <= b.start + kSlack; ++first)
        b.start = std::max(b.start, rs[first].end);
    if (b.end > 0)
        for (; last >= first && rs[last].end >= b.end - kSlack; --last)
            b.end = std::min(b.end, rs[last].start);
    if (b.end > 0 && b.end < b.start) b.end = b.start;
    for (int i = first; i <= last; ++i) b.mid.push_back(rs[i]);
    return b;
}

inline QVariantList toVariant(const QVector<Range>& rs) {
    QVariantList out;
    for (const Range& r : rs) out.push_back(QVariantMap{{"start", r.start}, {"end", r.end}, {"category", r.category}});
    return out;
}

// What one position tick does at the track's edges.
struct Tick {
    double seekTo = -1;      // to the start, without cutting a fade
    bool crossfade = false;  // start the crossfade to the next track
    bool end = false;        // end the track now
};
// applied: the start already sought to, -1 none; held: the listener scrubbed, the start stays where they put it
// 0.2 s: a deck that has not played that far may not have prerolled, and cannot seek yet
inline Tick tick(double pos, const Bounds& b, double crossfade, double applied, bool held, double duration) {
    Tick t;
    if (!held && b.start > applied + 0.05 && pos < b.start - 0.25 && pos > 0.2) t.seekTo = b.start;
    if (b.end <= 0) return t;
    if (crossfade > 0 && b.end > crossfade && b.end - pos <= crossfade) t.crossfade = true;
    else if (crossfade <= 0 && b.end < duration - 0.05 && pos >= b.end) t.end = true;
    return t;
}

}   // namespace SkipBounds
