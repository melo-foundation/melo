#pragma once
#include <QDir>
#include <QString>
#include <QUrl>

inline QString meloLocalPath(const QString& ref) {
    if (ref.startsWith(QLatin1String("file:"))) return QUrl(ref).toLocalFile();
    const bool absolute = ref.startsWith(QLatin1Char('/'))
        || (!ref.startsWith(QLatin1Char(':')) && QDir::isAbsolutePath(ref));
    return absolute ? ref : QString();
}
