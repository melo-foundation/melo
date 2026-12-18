#pragma once

#include <QByteArray>
#include <QHash>
#include <QString>

namespace PluginArchive {

constexpr qint64 kMaxFileBytes = 64LL << 20;
constexpr qint64 kMaxEntryBytes = 32LL << 20;
constexpr qint64 kMaxTotalBytes = 128LL << 20;
constexpr int kMaxEntries = 2048;
constexpr int kMaxDepth = 6;
constexpr int kMaxPathBytes = 255;
constexpr qint64 kMaxManifestBytes = 1LL << 20;

inline QString checksumsEntry() { return QStringLiteral("META-INF/checksums.json"); }

struct Checked {
    QString error;
    QString id, version;
    QHash<QString, QByteArray> files;
};

Checked check(const QByteArray& bytes);

QString stage(const QString& file, const QString& stagingRoot, QString* error);

QByteArray pack(const QString& pluginDir, QString* error);

QString exportTo(const QString& pluginDir, const QString& file);

}
