#pragma once
#include <QFile>
#include <QFileInfo>
#include <QString>
#include <QTemporaryDir>

inline QString meloTestBin(const QString& bin) {
#ifdef Q_OS_LINUX
    static QTemporaryDir dir;
    const QString link = dir.path() + QStringLiteral("/melo-test");
    if (dir.isValid() && (QFileInfo(link).isSymLink() || QFile::link(bin, link))) return link;
#endif
    return bin;
}
