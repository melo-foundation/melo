#pragma once
#include <algorithm>
#include <cmath>
#include <deque>
#include <utility>

struct LiveScale {
    static constexpr double band = 1.5;
    static constexpr double nowSpan = 5;
    double window = 0, behind = 0;
    bool held = false;
    double lead = 0;
    bool playing = false;

    void reading(double edge, double start, double from) {
        behind = std::round(std::max(0.0, edge - from));
        lead = 0; playing = false;
        hold(edge - start);
    }
    void measured(double edge, double start, double at, bool nowPlaying) {
        const double m = std::max(0.0, edge - at);
        if (!nowPlaying) {
            if (playing) lead = behind - m;
            playing = false;
            behind = std::max(behind, std::round(m + lead));
            window = std::max(0.0, edge - start); held = false; return;
        }
        playing = true; lead = 0;
        if (std::abs(m - behind) >= band) behind = std::round(m);
        hold(edge - start);
    }
    void clear() { *this = {}; }

private:
    void hold(double span) {
        span = std::max(0.0, span);
        if (behind < nowSpan) { window = span; held = false; return; }
        if (!held || behind > window) { window = span; held = true; }
    }
};

struct LiveStall {
    static constexpr double onMs = 2000, offMs = 5000;
    static constexpr double pace = 0.75, backPace = 0.95;
    static constexpr double nearAhead = 3;
    std::deque<std::pair<double, double>> seen;
    bool on = false;
    bool moved = false;

    bool update(double ms, double at, bool playing, double ahead) {
        if (!playing) { clear(); return false; }
        if (!seen.empty() && (at < seen.back().second - 0.01 || ms < seen.back().first)) clear();
        if (!moved) {
            if (seen.empty() || std::abs(at - seen.front().second) <= 0.01) { seen = {{ms, at}}; return false; }
            moved = true;
        }
        seen.emplace_back(ms, at);
        while (seen.size() > 2 && ms - seen[1].first >= offMs) seen.pop_front();
        if (ahead >= nearAhead) on = false;
        else if (on) on = !keepsTime(ms, at, offMs, backPace, false);
        else on = !keepsTime(ms, at, onMs, pace, true);
        return on;
    }
    void clear() { seen.clear(); on = false; moved = false; }

private:
    bool keepsTime(double ms, double at, double span, double rate, bool unknown) const {
        auto it = seen.begin();
        while (std::next(it) != seen.end() && ms - std::next(it)->first >= span) ++it;
        const double had = ms - it->first;
        if (had < span * 0.75) return unknown;
        return at - it->second >= rate * had / 1000;
    }
};
