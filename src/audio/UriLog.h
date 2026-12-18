#pragma once
#include <QRegularExpression>
#include <QString>
#include <QUrl>

inline QString redactUri(const QString& uri) {
    const QUrl u(uri);
    if (!u.isValid()) return uri.section(QLatin1Char('?'), 0, 0)
                             + (uri.contains(QLatin1Char('?')) ? QStringLiteral("?\u2026") : QString());
    QString out = u.toString(QUrl::RemoveUserInfo | QUrl::RemoveQuery | QUrl::RemoveFragment);
    if (u.hasQuery()) out += QStringLiteral("?\u2026");
    return out;
}

inline QString shownQuery(const QString& host, QStringView query) {
    static const QStringList youtube = {QStringLiteral("youtube.com"), QStringLiteral("www.youtube.com"),
                                        QStringLiteral("m.youtube.com"), QStringLiteral("music.youtube.com"),
                                        QStringLiteral("youtu.be")};
    QStringList keep;
    bool dropped = false;
    for (QStringView part : query.split(QLatin1Char('&'))) {
        if (youtube.contains(host) && (part.startsWith(u"v=") || part.startsWith(u"list="))) keep << part.toString();
        else dropped = true;
    }
    if (keep.isEmpty()) return QStringLiteral("\u2026");
    return keep.join(QLatin1Char('&')) + (dropped ? QStringLiteral("&\u2026") : QString());
}

inline QString hostOf(QStringView authorityAndPath) {
    qsizetype end = 0;
    while (end < authorityAndPath.size() && authorityAndPath[end] != u'/' && authorityAndPath[end] != u'\\') ++end;
    const QStringView authority = authorityAndPath.first(end);
    if (authority.startsWith(u'[')) return authority.first(authority.indexOf(u']') + 1).toString().toLower();
    return authority.first(authority.contains(u':') ? authority.indexOf(u':') : authority.size()).toString().toLower();
}

inline QString redactUrisIn(QString text) {
    if (!text.contains(QLatin1String("://")) && !text.contains(QLatin1String(":\\/\\/"))) return text;
    static const QRegularExpression re(
        QStringLiteral("\\b((?:https?|wss?|rtsps?):(?:\\\\?/){2})([^\\s\"'<>/\\\\?#]*@)?([^\\s\"'<>?#]*)(?:\\?([^\\s\"'<>#]*))?"),
        QRegularExpression::CaseInsensitiveOption);
    static const QString trailing = QStringLiteral(".,;:!)]}'");
    QString out;
    qsizetype last = 0;
    for (auto it = re.globalMatch(text); it.hasNext();) {
        const QRegularExpressionMatch m = it.next();
        if (!m.hasCaptured(2) && !m.hasCaptured(4)) continue;
        out += QStringView(text).mid(last, m.capturedStart() - last);
        out += m.capturedView(1);
        out += m.capturedView(3);
        if (m.hasCaptured(4)) {
            QStringView query = m.capturedView(4);
            qsizetype keep = query.size();
            while (keep > 0 && trailing.contains(query[keep - 1])) --keep;
            out += QLatin1Char('?') + shownQuery(hostOf(m.capturedView(3)), query.first(keep)) + query.mid(keep);
        }
        last = m.capturedEnd();
    }
    out += QStringView(text).mid(last);
    return out;
}
