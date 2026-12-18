#pragma once
#include <QDir>
#include <QString>
#include <QUrl>

inline QString meloFileUrl(const QString& path) {
#ifdef Q_OS_WIN
    return QUrl::fromLocalFile(QDir::fromNativeSeparators(path)).toString();
#else
    return QStringLiteral("file://") + path;
#endif
}
