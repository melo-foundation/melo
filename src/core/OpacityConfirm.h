#pragma once
#include <QHash>
#include <QList>
#include <QString>
#include <QStringList>
#include <algorithm>
#include <cmath>

// A caption is confirmed by its latest send's report holding the opacity last asked for;
// an older send's report that changes a confirmed caption ran last, so it is sent again.
class OpacityConfirm {
public:
    static constexpr int kConfirmMs = 500;   // no report by then: sent again
    static constexpr int kTries = 5;         // sends a caption gets before melo stops asking

    enum Kind { Mismatch, NoAnswer, Stale, GaveUp, Recovered };
    struct Note { QString caption; double want; double got; Kind kind; int tries; };

    // A send of `captions`; fresh = a new request, whose tries count from zero.
    quint64 sent(const QStringList& captions, qint64 nowMs, bool fresh) {
        ++gen_;
        for (const QString& c : captions) {
            Ask& a = asks_[c];
            a.gen = gen_;
            a.sentMs = nowMs;
            a.confirmed = false;
            if (fresh) a.tries = 0;
        }
        return gen_;
    }

    // A script's report: caption -> opacity KWin holds, NaN for no such window.
    // Returns the captions to send again now.
    QStringList reported(quint64 gen, const QHash<QString, double>& got,
                         const QHash<QString, double>& wanted, QList<Note>* notes) {
        QStringList again;
        for (auto g = got.cbegin(); g != got.cend(); ++g) {
            const auto it = asks_.find(g.key());
            if (it == asks_.end()) continue;
            Ask& a = *it;
            const double want = wanted.value(g.key(), -1);
            const bool gone = std::isnan(g.value());
            const bool same = !gone && std::abs(g.value() - want) < 0.005;
            if (gen < a.gen) {
                if (a.confirmed && !gone && !same) {
                    if (notes) notes->append({g.key(), want, g.value(), Stale, a.tries});
                    if (retry(a, g.key(), want, notes)) again << g.key();
                }
                continue;
            }
            if (gen > a.gen) continue;
            // a window that is not there now has nothing to confirm
            if (gone) { a.confirmed = true; continue; }
            if (same) {
                if (a.tries > 0 && notes) notes->append({g.key(), want, g.value(), Recovered, a.tries});
                a.confirmed = true;
                a.tries = 0;
                continue;
            }
            if (notes) notes->append({g.key(), want, g.value(), Mismatch, a.tries});
            if (retry(a, g.key(), want, notes)) again << g.key();
        }
        return again;
    }

    // Captions with no report kConfirmMs after their send, to send again.
    QStringList due(qint64 nowMs, const QHash<QString, double>& wanted, QList<Note>* notes) {
        QStringList again;
        for (auto it = asks_.begin(); it != asks_.end(); ++it) {
            Ask& a = *it;
            if (a.confirmed || nowMs - a.sentMs < kConfirmMs) continue;
            const double want = wanted.value(it.key(), -1);
            if (notes) notes->append({it.key(), want, std::nan(""), NoAnswer, a.tries});
            if (retry(a, it.key(), want, notes)) { a.sentMs = nowMs; again << it.key(); }
        }
        return again;
    }

    // ms until the next unconfirmed caption is due; -1 when none is waiting
    int nextDueMs(qint64 nowMs) const {
        qint64 best = -1;
        for (const Ask& a : asks_) {
            if (a.confirmed) continue;
            const qint64 left = std::max<qint64>(0, a.sentMs + kConfirmMs - nowMs);
            if (best < 0 || left < best) best = left;
        }
        return int(best);
    }

    bool confirmed(const QString& caption) const {
        const auto it = asks_.constFind(caption);
        return it == asks_.constEnd() || it->confirmed;
    }

private:
    struct Ask { quint64 gen = 0; qint64 sentMs = 0; int tries = 0; bool confirmed = true; };

    // counts a resend; false once the caption has had its kTries sends
    bool retry(Ask& a, const QString& caption, double want, QList<Note>* notes) {
        if (++a.tries >= kTries) {
            if (notes) notes->append({caption, want, std::nan(""), GaveUp, a.tries});
            a.confirmed = true;
            return false;
        }
        a.confirmed = false;
        return true;
    }

    QHash<QString, Ask> asks_;
    quint64 gen_ = 0;
};
