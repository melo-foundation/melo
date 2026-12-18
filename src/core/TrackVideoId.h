#pragma once
#include <QRegularExpression>
#include <QString>

inline QString youtubeVideoOf(const QString& id, const QString& source, const QString& youtubeId) {
    if (!source.isEmpty() && source != QLatin1String("youtube")) return {};
    return id.startsWith(QLatin1String("local-")) ? youtubeId : id;
}

inline QString reportedVideoId(const QString& id, const QString& source, const QString& youtubeId) {
    const QString v = youtubeVideoOf(id, source, youtubeId);
    static const QRegularExpression videoId(QStringLiteral("^[A-Za-z0-9_-]{11}$"));
    return videoId.match(v).hasMatch() ? v : QString();
}
