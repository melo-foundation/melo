#pragma once
#include <QRegularExpression>
#include <QString>
#include <QStringList>
#include <QVersionNumber>

namespace updatechannel {

struct SemVer {
    QVersionNumber core;
    QStringList pre;
    bool valid() const { return !core.isNull(); }
};

inline SemVer parse(QString s) {
    s = s.trimmed();
    if (s.startsWith(u'v')) s.remove(0, 1);
    s = s.section(u'+', 0, 0);
    static const QRegularExpression rx(QStringLiteral("^(\\d+)\\.(\\d+)\\.(\\d+)(?:-([0-9A-Za-z.-]+))?$"));
    const auto m = rx.match(s);
    if (!m.hasMatch()) return {};
    SemVer v;
    v.core = QVersionNumber(m.captured(1).toInt(), m.captured(2).toInt(), m.captured(3).toInt());
    if (!m.captured(4).isEmpty()) v.pre = m.captured(4).split(u'.');
    return v;
}

inline int compare(const SemVer& a, const SemVer& b) {
    if (const int c = QVersionNumber::compare(a.core, b.core)) return c < 0 ? -1 : 1;
    if (a.pre.isEmpty() || b.pre.isEmpty()) return a.pre.isEmpty() == b.pre.isEmpty() ? 0 : a.pre.isEmpty() ? 1 : -1;
    for (qsizetype i = 0; i < qMin(a.pre.size(), b.pre.size()); ++i) {
        bool an = false, bn = false;
        const qulonglong x = a.pre[i].toULongLong(&an), y = b.pre[i].toULongLong(&bn);
        if (an && bn) { if (x != y) return x < y ? -1 : 1; continue; }
        if (an != bn) return an ? -1 : 1;
        if (const int c = a.pre[i].compare(b.pre[i])) return c < 0 ? -1 : 1;
    }
    return a.pre.size() == b.pre.size() ? 0 : a.pre.size() < b.pre.size() ? -1 : 1;
}
inline int compare(const QString& a, const QString& b) { return compare(parse(a), parse(b)); }

inline bool isPrerelease(const QString& v) { const SemVer s = parse(v); return s.valid() && !s.pre.isEmpty(); }

inline QVersionNumber line(const QVersionNumber& v) {
    return v.majorVersion() == 0 ? QVersionNumber(0, v.minorVersion()) : QVersionNumber(v.majorVersion());
}

inline QString releaseVersion(const QString& tag, const QString& name = {}) {
    static const QRegularExpression alpha(QStringLiteral("^alpha-(\\d+)(?:\\.(\\d+))?$"));
    static const QRegularExpression tagged(QStringLiteral("^v?(\\d+\\.\\d+(?:\\.\\d+)?)$"));
    static const QRegularExpression named(QStringLiteral("(?:^|[\\s(\\[])v?(\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]*[0-9A-Za-z-])?)(?=$|[\\s)\\],;:.])"));
    if (const auto m = alpha.match(tag); m.hasMatch())
        return QStringLiteral("0.%1.%2").arg(m.captured(1), m.captured(2).isEmpty() ? QStringLiteral("0") : m.captured(2));
    if (const auto m = tagged.match(tag); m.hasMatch())
        return m.captured(1).count(u'.') == 1 ? m.captured(1) + QStringLiteral(".0") : m.captured(1);
    if (const auto m = named.match(name); m.hasMatch()) return m.captured(1);
    return {};
}

inline bool leavesPreview(const QString& current, const QString& stable) {
    const SemVer s = parse(stable);
    return isPrerelease(current) && s.valid() && s.pre.isEmpty() && compare(s, parse(current)) > 0;
}

inline bool previewOffered(const QString& current, qint64 buildEpoch, const QString& preview, qint64 previewEpoch) {
    const SemVer c = parse(current), p = parse(preview);
    return isPrerelease(current) && p.valid() && line(p.core) == line(c.core) && previewEpoch > buildEpoch;
}

}
