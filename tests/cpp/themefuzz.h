#pragma once
// The theme edit fuzzer's shared parts: a seeded generator of edits, the stores
// over a scratch config, the snapshots the invariants compare, and the shrinker.
// tst_themefuzz.cpp runs it; scripts/theme-fuzz.sh is the long run.
#include <QDir>
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QStringList>
#include <QTemporaryDir>
#include <functional>
#include <memory>
#include <optional>
#include <random>

namespace Fuzz {

struct Rng {
    std::mt19937_64 g;
    explicit Rng(quint64 seed) : g(seed * 0x9E3779B97F4A7C15ull + 1) {}
    int below(int n) { return n <= 1 ? 0 : int(g() % quint64(n)); }
    bool chance(double p) { return std::uniform_real_distribution<double>(0, 1)(g) < p; }
    double real(double a, double b) { return std::uniform_real_distribution<double>(a, b)(g); }
    // a number as an editor writes it: few decimals
    double num(double a, double b, int dp = 2) {
        const double f = std::pow(10.0, dp);
        return std::round(real(a, b) * f) / f;
    }
    template <class T> const T& pick(const QList<T>& l) { return l.at(below(int(l.size()))); }
    QString pick(const QStringList& l) { return l.at(below(int(l.size()))); }
};

// one failed invariant
struct Failure {
    QString inv;      // round-trip, idempotent, undo, redo, preview, export, normalise, editor-reopen, cancel
    QString op;       // the op it broke on
    QString detail;
    int at = -1;      // index of that op
};

inline QByteArray canon(const QJsonValue& v) {
    if (v.isObject()) return QJsonDocument(v.toObject()).toJson(QJsonDocument::Compact);
    if (v.isArray()) return QJsonDocument(v.toArray()).toJson(QJsonDocument::Compact);
    return QJsonDocument(QJsonArray{v}).toJson(QJsonDocument::Compact);
}

// the first place two JSON values differ, as a path and both sides
inline QString firstDiff(const QJsonValue& a, const QJsonValue& b, const QString& path = QStringLiteral("$")) {
    if (a.type() != b.type()) return path + ": " + QString::fromUtf8(canon(a)).left(300) + "  vs  " + QString::fromUtf8(canon(b)).left(300);
    if (a.isObject()) {
        const QJsonObject x = a.toObject(), y = b.toObject();
        QStringList keys = x.keys();
        for (const QString& k : y.keys()) if (!keys.contains(k)) keys << k;
        keys.sort();
        for (const QString& k : keys) {
            if (!x.contains(k)) return path + "." + k + ": absent  vs  " + QString::fromUtf8(canon(y.value(k))).left(300);
            if (!y.contains(k)) return path + "." + k + ": " + QString::fromUtf8(canon(x.value(k))).left(300) + "  vs  absent";
            if (x.value(k) != y.value(k)) return firstDiff(x.value(k), y.value(k), path + "." + k);
        }
        return {};
    }
    if (a.isArray()) {
        const QJsonArray x = a.toArray(), y = b.toArray();
        if (x.size() != y.size()) return path + ": length " + QString::number(x.size()) + " vs " + QString::number(y.size())
                                         + "  " + QString::fromUtf8(canon(a)).left(300) + "  vs  " + QString::fromUtf8(canon(b)).left(300);
        for (int i = 0; i < x.size(); ++i)
            if (x[i] != y[i]) return firstDiff(x[i], y[i], path + "[" + QString::number(i) + "]");
        return {};
    }
    if (a != b) return path + ": " + QString::fromUtf8(canon(a)) + "  vs  " + QString::fromUtf8(canon(b));
    return {};
}

// Delta debugging over a list of ops: the smallest list `fails` still holds for.
inline QJsonArray shrink(QJsonArray ops, const std::function<bool(const QJsonArray&)>& fails, int budget = 400) {
    int n = 2;
    while (ops.size() >= 2 && budget > 0) {
        const int chunk = int((ops.size() + n - 1) / n);
        bool reduced = false;
        for (int start = 0; start < ops.size() && budget > 0; start += chunk) {
            QJsonArray rest;
            for (int i = 0; i < ops.size(); ++i) if (i < start || i >= start + chunk) rest.append(ops[i]);
            if (rest.isEmpty()) continue;
            --budget;
            if (fails(rest)) { ops = rest; n = std::max(n - 1, 2); reduced = true; break; }
        }
        if (!reduced) {
            if (n >= ops.size()) break;
            n = std::min<int>(int(ops.size()), n * 2);
        }
    }
    // one at a time, last first: what is left that the failure does not need
    for (int i = int(ops.size()) - 1; i >= 0 && ops.size() > 1 && budget > 0; --i) {
        QJsonArray rest = ops; rest.removeAt(i);
        --budget;
        if (fails(rest)) ops = rest;
    }
    return ops;
}

} // namespace Fuzz
