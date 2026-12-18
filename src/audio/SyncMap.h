#pragma once
#include <QJsonArray>
#include <QJsonObject>
#include <algorithm>
#include <cmath>
#include <limits>
#include <optional>
#include <vector>

struct SyncSegment { double from, to, videoAt; bool user = false; double score = 0; bool scored = false; };

class SyncMap {
public:
    struct Cut { double at; double videoAt; };

    SyncMap() = default;
    explicit SyncMap(std::vector<SyncSegment> segs) : segs_(normalize(std::move(segs))) {}

    static SyncMap single(double offset) { return SyncMap({{0, 0, offset}}); }

    static SyncMap fromJson(const QJsonArray& a) {
        std::vector<SyncSegment> segs;
        for (const QJsonValue& v : a) {
            if (!v.isObject()) continue;
            const QJsonObject o = v.toObject();
            const QJsonValue f = o.value(QLatin1String("from")), t = o.value(QLatin1String("to")),
                             w = o.value(QLatin1String("videoAt")), sc = o.value(QLatin1String("score"));
            if (!f.isDouble() || !t.isDouble() || !w.isDouble()) continue;
            SyncSegment s{f.toDouble(), t.toDouble(), w.toDouble()};
            s.user = o.value(QLatin1String("user")) == QJsonValue(true);
            if (sc.isDouble() && sc.toDouble() >= 0 && sc.toDouble() <= 1) { s.score = sc.toDouble(); s.scored = true; }
            segs.push_back(s);
        }
        return SyncMap(std::move(segs));
    }

    QJsonArray toJson() const {
        QJsonArray out;
        for (const SyncSegment& s : segs_) {
            QJsonObject o{{"from", s.from}, {"to", s.to}, {"videoAt", s.videoAt}};
            if (s.user) o.insert(QLatin1String("user"), true);
            if (s.scored) o.insert(QLatin1String("score"), s.score);
            out.append(o);
        }
        return out;
    }

    std::optional<double> videoAt(double t) const {
        const SyncSegment* s = at(t);
        if (!s) return std::nullopt;
        return s->videoAt + (t - s->from);
    }

    SyncMap shifted(double soundShift) const {
        SyncMap m;
        m.segs_ = segs_;
        for (SyncSegment& s : m.segs_) { s.from += soundShift; s.to += soundShift; }
        return m;
    }

    std::optional<Cut> nextCut(double t) const {
        for (size_t i = 0; i < segs_.size(); ++i) {
            const SyncSegment& s = segs_[i];
            if (s.from <= t) continue;
            if (i > 0) {
                const SyncSegment& p = segs_[i - 1];
                if (!open(p) && std::abs(p.to - s.from) < kSame
                    && std::abs(p.videoAt + (p.to - p.from) - s.videoAt) < kSame) continue;
            }
            return Cut{s.from, s.videoAt};
        }
        return std::nullopt;
    }

    std::optional<double> nextCoveredFrom(double t) const {
        if (at(t)) return t;
        for (const SyncSegment& s : segs_) if (s.from > t) return s.from;
        return std::nullopt;
    }

    struct Extra { double at, from, to; };
    std::vector<Extra> extras(double minLength) const {
        std::vector<Extra> out;
        if (segs_.empty()) return out;
        const auto shown = [this](double a, double b) {
            for (const SyncSegment& s : segs_) if (s.videoAt < b && (open(s) || s.videoAt + (s.to - s.from) > a)) return true;
            return false;
        };
        const auto add = [&](double at, double from, double to) {
            if ((to < 0 || to - from >= minLength) && !shown(from, to < 0 ? std::numeric_limits<double>::infinity() : to))
                out.push_back({at, from, to});
        };
        add(segs_.front().from, 0, segs_.front().videoAt);
        double furthest = 0;
        for (size_t i = 0; i < segs_.size(); ++i) {
            const SyncSegment& s = segs_[i];
            if (open(s)) return out;
            const double end = s.videoAt + (s.to - s.from);
            furthest = std::max(furthest, end);
            if (i + 1 < segs_.size() && segs_[i + 1].videoAt > end) add(segs_[i + 1].from, end, segs_[i + 1].videoAt);
        }
        add(segs_.back().to, furthest, -1);
        return out;
    }

    bool empty() const { return segs_.empty(); }
    const std::vector<SyncSegment>& segments() const { return segs_; }

private:
    static constexpr double kSame = 1e-3;
    std::vector<SyncSegment> segs_;

    static bool open(const SyncSegment& s) { return s.to <= s.from; }
    static double end(const SyncSegment& s) { return open(s) ? std::numeric_limits<double>::infinity() : s.to; }
    static SyncSegment startAt(SyncSegment s, double t) { s.videoAt += t - s.from; s.from = t; return s; }

    const SyncSegment* at(double t) const {
        for (const SyncSegment& s : segs_) if (s.from <= t && t < end(s)) return &s;
        return nullptr;
    }

    static std::vector<SyncSegment> earlierWins(std::vector<SyncSegment> segs) {
        std::stable_sort(segs.begin(), segs.end(), [](const SyncSegment& a, const SyncSegment& b) {
            return a.from < b.from || (a.from == b.from && !open(a) && open(b));
        });
        std::vector<SyncSegment> out;
        for (const SyncSegment& s : segs) {
            const double before = out.empty() ? -std::numeric_limits<double>::infinity() : end(out.back());
            if (before <= s.from) out.push_back(s);
            else if (end(s) > before) out.push_back(startAt(s, before));
        }
        return out;
    }

    static std::vector<SyncSegment> normalize(std::vector<SyncSegment> segs) {
        std::vector<SyncSegment> users, autos;
        for (const SyncSegment& s : segs)
            if (std::isfinite(s.from) && std::isfinite(s.to) && std::isfinite(s.videoAt)) (s.user ? users : autos).push_back(s);
        users = earlierWins(std::move(users));
        for (SyncSegment& s : autos) {
            if (!open(s)) continue;
            for (const SyncSegment& u : users) if (u.from > s.from) { s.to = u.from; break; }
        }
        std::vector<SyncSegment> out = users;
        for (const SyncSegment& a : earlierWins(std::move(autos))) {
            std::vector<SyncSegment> parts{a};
            for (const SyncSegment& u : users) {
                std::vector<SyncSegment> next;
                for (const SyncSegment& p : parts) {
                    if (end(u) <= p.from || u.from >= end(p)) { next.push_back(p); continue; }
                    if (u.from > p.from) { SyncSegment h = p; h.to = u.from; next.push_back(h); }
                    if (end(u) < end(p)) next.push_back(startAt(p, end(u)));
                }
                parts = std::move(next);
            }
            out.insert(out.end(), parts.begin(), parts.end());
        }
        std::stable_sort(out.begin(), out.end(), [](const SyncSegment& a, const SyncSegment& b) { return a.from < b.from; });
        return out;
    }
};
