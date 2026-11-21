#pragma once
#include <QCoreApplication>
#include <QString>
#include <QDir>
#include <QFileInfo>

// melo's config/data directory: the sidecar's "dataDir" (SidecarService::initialize),
// SettingsStore::dataDir(), and the root of plugins/ and plugin-data/. Do not
// re-derive the path. MELO_CONFIG_DIR lets a test instance run beside a live melo
// without racing its settings, library and cookie files.
//
// exeDir is melo.exe's folder, passed in so main() resolves it before
// QCoreApplication exists. Windows: a `portable` file beside melo.exe keeps
// everything in <exeDir>/data, else %LOCALAPPDATA%\melo: Local, as the library,
// caches and cookies are large and per-machine. exeDir is the path melo was
// started by: through winget's link in WinGet\Links there is no marker.
inline QString meloConfigDirFrom(const QString& exeDir) {
#ifdef Q_OS_WIN
    // UTF-16: a local-8-bit round trip mangles non-ANSI paths
    const QString env = qEnvironmentVariable("MELO_CONFIG_DIR");
    if (!env.isEmpty()) return env;
    if (!exeDir.isEmpty() && QFileInfo::exists(exeDir + QStringLiteral("/portable")))
        return exeDir + QStringLiteral("/data");
    const QString local = qEnvironmentVariable("LOCALAPPDATA");
    if (!local.isEmpty()) return QDir::fromNativeSeparators(local) + QStringLiteral("/melo");
#else
    Q_UNUSED(exeDir);
    const QByteArray env = qgetenv("MELO_CONFIG_DIR");
    if (!env.isEmpty()) return QString::fromLocal8Bit(env);
#endif
    return QDir::homePath() + "/.config/melo";
}

inline QString meloConfigDir() {
#ifdef Q_OS_WIN
    return meloConfigDirFrom(QCoreApplication::applicationDirPath());
#else
    return meloConfigDirFrom(QString());
#endif
}

// Windows: melo.dll's folder (app\ in a package), set by melo.exe before it calls
// meloMain (src/exe_win.cpp). Empty in the tests.
inline QString& meloDllDir() {
    static QString dir;
    return dir;
}

// The directory melo's bundled files sit beside: melo-qml, presets, fonts, ffmpeg,
// node and ../share/melo. Qt 6.12 takes applicationDirPath from AT_EXECFN, the path
// melo was started by: a package's /usr/bin/melo link would name /usr/bin, so the
// real binary's directory comes from /proc/self/exe. Under sharun (the anylinux
// AppImage) both name the loader, and sharun's bin is the directory.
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
    // winget starts a portable melo through a symbolic link in WinGet\Links
    const QString exe = QFileInfo(QCoreApplication::applicationFilePath()).canonicalFilePath();
    if (!exe.isEmpty()) return QFileInfo(exe).absolutePath();
#endif
    return QCoreApplication::applicationDirPath();
}
