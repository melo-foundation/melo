#pragma once

#include <QPair>
#include <QString>
#include <QVector>
#include <algorithm>

namespace PlayCount {

struct Rules {
    double cap = 240;
    double maxStep = 1.0;
};

inline double needed(double duration, const Rules& r = {}) {
    if (!(duration > 0)) return r.cap;
    return std::min(duration / 2, r.cap);
}

}

class PlayCounter {
public:
    explicit PlayCounter(PlayCount::Rules r = {}) : r_(r) {}

    void begin(const QString& key, const QString& copy, double duration) {
        if (open_) end();
        key_ = key;
        current_ = copy;
        duration_ = duration;
        byCopy_.clear();
        heard_ = 0;
        counted_ = false;
        hasLast_ = false;
        open_ = true;
    }
    void setDuration(double d) { duration_ = d; }
    void setCopy(const QString& copy) {
        current_ = copy;
        hasLast_ = false;
    }
    void tick(double pos) {
        if (!open_) return;
        if (hasLast_) {
            const double step = pos - last_;
            if (step < 0 && step >= -r_.maxStep) return;
            if (step > 0 && step <= r_.maxStep) credit(step);
        }
        last_ = pos;
        hasLast_ = true;
    }
    void seek(double) { hasLast_ = false; }
    bool countsNow() {
        if (!open_ || counted_ || heard_ < PlayCount::needed(duration_, r_)) return false;
        counted_ = true;
        return true;
    }
    bool counted() const { return counted_; }
    bool open() const { return open_; }
    double heard() const { return heard_; }
    QString copy() const {
        QString best = current_;
        double most = 0;
        for (const auto& [c, s] : byCopy_)
            if (s > most) { best = c; most = s; }
        return best;
    }
    QString key() const { return key_; }
    void end() { open_ = false; }

private:
    void credit(double s) {
        heard_ += s;
        for (auto& [c, total] : byCopy_)
            if (c == current_) { total += s; return; }
        byCopy_.push_back({current_, s});
    }

    PlayCount::Rules r_;
    QString key_, current_;
    QVector<QPair<QString, double>> byCopy_;
    double duration_ = 0, heard_ = 0, last_ = 0;
    bool hasLast_ = false, open_ = false, counted_ = false;
};
