#include "NodeBootstrap.h"
#include "../plugins/PluginJsGuard.h"

#include <QCryptographicHash>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QNetworkReply>
#include <QProcess>
#include <cstdio>

// Pinned runtime — bump both together (sha from nodejs.org/dist/vX/SHASUMS256.txt,
// linux-x64.tar.xz line)
static const char* kNodeVersion = "22.24.0";
static const char* kNodeSha256  = "d97f6cf3dcda8aac8401ffc168b0e6b6debb387a10816752e40e4bc88de33fa2";

QString NodeBootstrap::pinnedVersion() { return QString::fromLatin1(kNodeVersion); }

QString NodeBootstrap::installedPath() {
    // same user-writable bin dir the sidecar keeps yt-dlp in
    return QDir::homePath() + "/.local/share/melo/bin/node";
}

#ifndef Q_OS_WIN
QString NodeBootstrap::install(const QByteArray& tarball, const QByteArray& sha256Hex,
                               const QString& version, const QString& dest) {
    const QByteArray sha = QCryptographicHash::hash(tarball, QCryptographicHash::Sha256).toHex();
    if (sha != sha256Hex) return QStringLiteral("checksum mismatch");

    QDir dir(QFileInfo(dest).absolutePath());
    if (!dir.mkpath(".")) return "cannot create " + dir.absolutePath();
    const QString tarPath = dir.filePath("node.tar.xz.part");
    {
        QFile f(tarPath);
        if (!f.open(QIODevice::WriteOnly) || f.write(tarball) != tarball.size()) {
            QFile::remove(tarPath);
            return "cannot write " + tarPath;
        }
    }
    QProcess untar;
    untar.start("tar", {"-xJf", tarPath, "-C", dir.absolutePath(), "--strip-components=2",
                        QStringLiteral("node-v%1-linux-x64/bin/node").arg(version)});
    const bool done = untar.waitForFinished(120000);
    QFile::remove(tarPath);
    if (!done || untar.exitStatus() != QProcess::NormalExit || untar.exitCode() != 0
        || !QFile::exists(dest))
        return QStringLiteral("extract failed");
    QFile::setPermissions(dest, QFile::permissions(dest) | QFileDevice::ExeOwner
                                    | QFileDevice::ExeGroup | QFileDevice::ExeOther);
    return {};
}
#endif

void NodeBootstrap::download() {
    if (meloRefuseFromPlugin("NodeSetup.download")) return;
#ifdef Q_OS_WIN
    fail("bundled node.exe missing (reinstall melo)");   // Windows never downloads
#else
    if (active_) return;
    error_.clear();
    active_ = true;
    progress_ = 0;
    receivedMB_ = totalMB_ = 0;
    emit stateChanged();

    const QString url = QStringLiteral("https://nodejs.org/dist/v%1/node-v%1-linux-x64.tar.xz")
                            .arg(QLatin1String(kNodeVersion));
    QNetworkReply* reply = nam_.get(QNetworkRequest(QUrl(url)));
    connect(reply, &QNetworkReply::downloadProgress, this, [this](qint64 rec, qint64 total) {
        receivedMB_ = int(rec / (1024 * 1024));
        totalMB_ = int(total / (1024 * 1024));
        progress_ = total > 0 ? double(rec) / double(total) : 0;
        emit stateChanged();
    });
    connect(reply, &QNetworkReply::finished, this, [this, reply] {
        reply->deleteLater();
        if (reply->error() != QNetworkReply::NoError) { fail(reply->errorString()); return; }
        const QString why = install(reply->readAll(), kNodeSha256, QLatin1String(kNodeVersion),
                                    installedPath());
        if (!why.isEmpty()) { fail(why); return; }
        std::fprintf(stderr, "[node-bootstrap] installed v%s at %s\n", kNodeVersion,
                     installedPath().toUtf8().constData());
        active_ = false;
        progress_ = 1;
        emit stateChanged();
        emit finished(true);
    });
#endif
}

void NodeBootstrap::fail(const QString& why) {
    std::fprintf(stderr, "[node-bootstrap] failed: %s\n", why.toUtf8().constData());
    active_ = false;
    error_ = why;
    emit stateChanged();
    emit finished(false);
}
