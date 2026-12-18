#pragma once
#include <QCoreApplication>
#include <QString>
#include <QDir>
#include <QFileInfo>

#include "Edition.h"

inline QString meloConfigDirFrom(const QString& exeDir, const QString& name = meloAppName()) {
#ifdef Q_OS_WIN
    const QString env = qEnvironmentVariable("MELO_CONFIG_DIR");
    if (!env.isEmpty()) return env;
    if (!exeDir.isEmpty() && QFileInfo::exists(exeDir + QStringLiteral("/portable")))
        return exeDir + QStringLiteral("/data");
    const QString local = qEnvironmentVariable("LOCALAPPDATA");
    if (!local.isEmpty()) return QDir::fromNativeSeparators(local) + u'/' + name;
#else
    Q_UNUSED(exeDir);
    const QByteArray env = qgetenv("MELO_CONFIG_DIR");
    if (!env.isEmpty()) return QString::fromLocal8Bit(env);
#endif
    return QDir::homePath() + QStringLiteral("/.config/") + name;
}

inline QString meloReleaseConfigDirFrom(const QString& exeDir) {
#ifdef Q_OS_WIN
    if (!exeDir.isEmpty() && QFileInfo::exists(exeDir + QStringLiteral("/portable"))) return {};
    const QString local = qEnvironmentVariable("LOCALAPPDATA");
    if (!local.isEmpty()) return QDir::fromNativeSeparators(local) + QStringLiteral("/melo");
#else
    Q_UNUSED(exeDir);
#endif
    return QDir::homePath() + QStringLiteral("/.config/melo");
}

inline bool meloConfigDirIsDefault(const QString& exeDir) {
    if (!qEnvironmentVariableIsEmpty("MELO_CONFIG_DIR")) return false;
#ifdef Q_OS_WIN
    if (!exeDir.isEmpty() && QFileInfo::exists(exeDir + QStringLiteral("/portable"))) return false;
#else
    Q_UNUSED(exeDir);
#endif
    return true;
}

inline QString meloConfigDir() {
#ifdef Q_OS_WIN
    return meloConfigDirFrom(QCoreApplication::applicationDirPath());
#else
    return meloConfigDirFrom(QString());
#endif
}

inline QString meloExeDir() {
#ifdef Q_OS_WIN
    return QCoreApplication::applicationDirPath();
#else
    return QString();
#endif
}

inline QString& meloDllDir() {
    static QString dir;
    return dir;
}

inline QString meloReadingsDic(const QString& helper, const QString& buildHelper, const QString& buildDic) {
    const QString a = QFileInfo(helper).canonicalFilePath();
    if (a.isEmpty() || a != QFileInfo(buildHelper).canonicalFilePath()) return {};
    return QFileInfo::exists(buildDic + QStringLiteral("/dicrc")) ? buildDic : QString();
}

inline QString meloAppDir() {
#ifdef Q_OS_WIN
    if (!meloDllDir().isEmpty()) return meloDllDir();
#endif
    const QString sharun = qEnvironmentVariable("SHARUN_DIR");
    if (!sharun.isEmpty() && QFileInfo::exists(sharun + QStringLiteral("/bin/melo")))
        return sharun + QStringLiteral("/bin");
#ifdef Q_OS_LINUX
    const QString exe = QFileInfo(QStringLiteral("/proc/self/exe")).canonicalFilePath();
    if (!exe.isEmpty()) return QFileInfo(exe).absolutePath();
#elif defined(Q_OS_WIN)
    const QString exe = QFileInfo(QCoreApplication::applicationFilePath()).canonicalFilePath();
    if (!exe.isEmpty()) return QFileInfo(exe).absolutePath();
#endif
    return QCoreApplication::applicationDirPath();
}
