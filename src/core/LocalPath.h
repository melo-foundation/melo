#pragma once
#include <QDir>
#include <QString>
#include <QUrl>

// The local file a picture or sound ref names: a file: URL or an absolute path, else empty.
// A drive path ("C:/...") is absolute on Windows; ":/" is Qt's resource prefix, never a file.
inline QString meloLocalPath(const QString& ref) {
    if (ref.startsWith(QLatin1String("file:"))) return QUrl(ref).toLocalFile();
    const bool absolute = ref.startsWith(QLatin1Char('/'))
        || (!ref.startsWith(QLatin1Char(':')) && QDir::isAbsolutePath(ref));
    return absolute ? ref : QString();
}
