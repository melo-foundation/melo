#pragma once

#include <QFileInfo>
#include <QString>

inline QString selfLaunchPath(const QString& appFile, const QString& sharunDir) {
    if (sharunDir.isEmpty()) return appFile;
    const QString launcher = sharunDir + QStringLiteral("/bin/") + QFileInfo(appFile).fileName();
    return QFileInfo(launcher).isExecutable() ? launcher : appFile;
}
