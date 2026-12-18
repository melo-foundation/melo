#pragma once
#include <QCoreApplication>
#include <QCryptographicHash>
#include <QDateTime>
#include <QDir>
#include <QDirIterator>
#include <QFile>
#include <QFileInfo>
#include <QStringList>

inline constexpr char kStableQmlStamp[] = ".used";

inline QString stableQmlKey(const QString& src) {
    QStringList lines;
    const QDir base(src);
    QDirIterator it(src, QDir::Files | QDir::Hidden, QDirIterator::Subdirectories);
    while (it.hasNext()) {
        const QFileInfo f(it.next());
        lines << base.relativeFilePath(f.filePath()) + '\t' + QString::number(f.size()) + '\t'
                     + QString::number(f.lastModified(QTimeZone::UTC).toMSecsSinceEpoch());
    }
    lines.sort();
    return QString::fromLatin1(QCryptographicHash::hash(lines.join('\n').toUtf8(),
                                                        QCryptographicHash::Sha1).toHex().left(16));
}

inline void touchStableQml(const QString& dir) {
    QFile stamp(dir + '/' + QString::fromLatin1(kStableQmlStamp));
    if (stamp.open(QIODevice::WriteOnly | QIODevice::Append))
        stamp.setFileTime(QDateTime::currentDateTime(), QFileDevice::FileModificationTime);
}

inline void pruneStableQml(const QString& root, const QString& keep) {
    const QDateTime cutoff = QDateTime::currentDateTime().addDays(-30);
    for (const QFileInfo& d : QDir(root).entryInfoList(QDir::Dirs | QDir::NoDotAndDotDot)) {
        if (d.fileName() == keep) continue;
        const QFileInfo stamp(d.filePath() + '/' + QString::fromLatin1(kStableQmlStamp));
        const QDateTime used = stamp.exists() ? stamp.lastModified() : d.lastModified();
        if (used < cutoff) QDir(d.filePath()).removeRecursively();
    }
}

inline QString stableQmlDir(const QString& src, const QString& root) {
    const QString key = stableQmlKey(src);
    const QString dest = root + '/' + key;
    if (!QFileInfo::exists(dest + "/Main.qml")) {
        const QString tmp = dest + ".part-" + QString::number(QCoreApplication::applicationPid());
        QDir(tmp).removeRecursively();
        bool ok = QDir().mkpath(tmp);
        const QDir base(src);
        QDirIterator it(src, QDir::Files | QDir::Hidden, QDirIterator::Subdirectories);
        while (ok && it.hasNext()) {
            const QString from = it.next();
            const QString to = tmp + '/' + base.relativeFilePath(from);
            ok = QDir().mkpath(QFileInfo(to).path()) && QFile::copy(from, to);
        }
        if (!ok || !QDir().rename(tmp, dest)) {
            QDir(tmp).removeRecursively();
            if (!QFileInfo::exists(dest + "/Main.qml")) return src;
        }
    }
    touchStableQml(dest);
    pruneStableQml(root, key);
    return dest;
}
