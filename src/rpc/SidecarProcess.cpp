#include <QProcessEnvironment>
#include "SidecarProcess.h"
#include "../core/paths.h"
#include "NodeBootstrap.h"

#include <QCoreApplication>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QStandardPaths>
#include <cstdio>
#include "../core/LogClock.h"
#ifdef Q_OS_LINUX
#include <csignal>
#include <sys/prctl.h>
#include <unistd.h>
#endif


SidecarProcess::SidecarProcess(QObject* parent) : QObject(parent) {
    proc_.setProcessChannelMode(QProcess::SeparateChannels);
    connect(&proc_, &QProcess::readyReadStandardOutput, this, &SidecarProcess::onReadyRead);
    connect(&proc_, &QProcess::readyReadStandardError, this, [this] {
        for (const QByteArray& l : proc_.readAllStandardError().split('\n'))
            if (!l.trimmed().isEmpty()) std::fprintf(stderr, "[%9.1f] [sidecar] %s\n", meloLogMs(), l.constData());
    });
    connect(&proc_, QOverload<int, QProcess::ExitStatus>::of(&QProcess::finished),
            this, &SidecarProcess::onFinished);
#ifdef Q_OS_LINUX
    const pid_t melo = ::getpid();
    proc_.setChildProcessModifier([melo] {
        ::prctl(PR_SET_PDEATHSIG, SIGTERM);
        if (::getppid() != melo) ::_exit(1);
    });
#endif
}

SidecarProcess::~SidecarProcess() {
    disconnect(&proc_, nullptr, this, nullptr);
    if (proc_.state() != QProcess::NotRunning) {
        proc_.closeWriteChannel();
        if (!proc_.waitForFinished(3000)) {
            std::fprintf(stderr, "[melo] sidecar did not exit on stdin close; killing\n");
            proc_.kill();
            proc_.waitForFinished(2000);
        }
    }
}

QString SidecarProcess::resolveNode() {
    const QByteArray env = qgetenv("MELO_NODE");
    if (!env.isEmpty()) return QString::fromLocal8Bit(env);
#ifdef Q_OS_WIN
    const QString bundled = meloAppDir() + "/node.exe";
    if (QFileInfo::exists(bundled) && nodeVersionSupported(nodeVersion(bundled))) return bundled;
    const QString sys = QStandardPaths::findExecutable("node");
    if (!sys.isEmpty() && nodeVersionSupported(nodeVersion(sys))) return sys;
    return {};
#else
    const QString dir = meloAppDir();
    if (QFileInfo::exists(dir + "/node")) return dir + "/node";
    const QString sys = QStandardPaths::findExecutable("node");
    if (!sys.isEmpty()) {
        const QString v = nodeVersion(sys);
        if (nodeVersionSupported(v)) return sys;
        std::fprintf(stderr, "[melo] system node %s: %s, not used\n", qPrintable(sys),
                     v.isEmpty() ? "did not run" : qPrintable(v + " is below 22.22.2"));
    }
    const QString cached = NodeBootstrap::installedPath();
    if (QFileInfo::exists(cached)) {
        if (nodeVersion(cached) == "v" + NodeBootstrap::pinnedVersion()) return cached;
        QFile::remove(cached);
    }
    return {};
#endif
}

QString SidecarProcess::nodeVersion(const QString& node) {
#ifdef Q_OS_WIN
    constexpr int kVersionWaitMs = 10000;
#else
    constexpr int kVersionWaitMs = 3000;
#endif
    QProcess p;
    p.start(node, {"--version"});
    if (!p.waitForFinished(kVersionWaitMs)) { p.kill(); return {}; }
    return QString::fromLatin1(p.readAllStandardOutput()).trimmed();
}

bool SidecarProcess::nodeVersionSupported(const QString& v) {
    if (!v.startsWith(u'v')) return false;
    const int major = v.mid(1).section(u'.', 0, 0).toInt();
    const int minor = v.mid(1).section(u'.', 1, 1).toInt();
    const int patch = v.mid(1).section(u'.', 2, 2).toInt();
    if (major == 22) return minor > 22 || (minor == 22 && patch >= 2);
    if (major == 24) return minor >= 15;
    return major >= 26;
}

QString SidecarProcess::resolveBundle() {
    const QByteArray env = qgetenv("MELO_SIDECAR");
    if (!env.isEmpty()) return QString::fromLocal8Bit(env);
#ifdef Q_OS_WIN
    const QString beside = meloAppDir() + "/sidecar/melo-sidecar.mjs";
    if (QFileInfo::exists(beside)) return beside;
#endif
    const QString installed = meloAppDir() + "/../share/melo/melo-sidecar.mjs";
    if (QFileInfo::exists(installed)) return installed;
#ifdef MELO_DEV_SIDECAR
    return QStringLiteral(MELO_DEV_SIDECAR);
#else
    return {};
#endif
}

void SidecarProcess::start() {
    const QString node = resolveNode();
    const QString bundle = resolveBundle();
    if (node.isEmpty()) {
#ifdef Q_OS_WIN
        emit permanentlyFailed("No usable Node.js >= 22.22.2 found (set MELO_NODE)");
#else
        emit nodeMissing();
#endif
        return;
    }
    std::fprintf(stderr, "[melo] node: %s (%s)\n", node.toUtf8().constData(),
                 nodeVersion(node).toUtf8().constData());
    if (bundle.isEmpty() || !QFileInfo::exists(bundle)) {
#ifdef Q_OS_WIN
        bool devTree = !qEnvironmentVariableIsEmpty("MELO_SIDECAR");
#ifdef MELO_DEV_SIDECAR
        devTree = devTree || QFileInfo::exists(
            QFileInfo(QStringLiteral(MELO_DEV_SIDECAR)).absolutePath() + "/../package.json");
#endif
        if (!devTree) {
            emit permanentlyFailed("melo's sidecar is missing from " +
                                   QDir::toNativeSeparators(meloAppDir() + "/sidecar") +
                                   ". Reinstall melo.");
            return;
        }
#endif
        emit permanentlyFailed("sidecar bundle not found: " + bundle +
                               " (run: pnpm -C sidecar build)");
        return;
    }
    framer_.clear();
    QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
    if (!env.contains(QStringLiteral("GLIBC_TUNABLES")))
        env.insert(QStringLiteral("GLIBC_TUNABLES"), QStringLiteral("glibc.malloc.mmap_threshold=131072"));
    if (envHook) envHook(env);
    proc_.setProcessEnvironment(env);
    proc_.start(node, {QStringLiteral("--max-semi-space-size=4"), QStringLiteral("--optimize-for-size"),
                       QStringLiteral("--disable-warning=ExperimentalWarning"), bundle});
    if (!proc_.waitForStarted(5000)) { emit permanentlyFailed("sidecar failed to start"); return; }
    emit started();
}

void SidecarProcess::stop() {
    disconnect(&proc_, QOverload<int, QProcess::ExitStatus>::of(&QProcess::finished),
               this, &SidecarProcess::onFinished);
    proc_.closeWriteChannel();
    if (!proc_.waitForFinished(2000)) proc_.kill();
}

bool SidecarProcess::running() const {
    return proc_.state() == QProcess::Running;
}

void SidecarProcess::sendLine(const QByteArray& jsonLine) {
    if (running()) proc_.write(jsonLine + '\n');
}

void SidecarProcess::onReadyRead() {
    framer_.feed(proc_.readAllStandardOutput(), [this](const QByteArray& line) { emit lineReceived(line); });
}

void SidecarProcess::onFinished(int code, QProcess::ExitStatus status) {
    std::fprintf(stderr, "[sidecar] exited code=%d status=%d\n", code, int(status));
    emit exited();
    if (!restartWindow_.isValid() || restartWindow_.elapsed() > 60000) {
        restartWindow_.restart();
        restarts_ = 0;
    }
    if (++restarts_ > 3) {
        emit permanentlyFailed("sidecar crashed repeatedly");
        return;
    }
    std::fprintf(stderr, "[sidecar] restarting (%d/3)\n", restarts_);
    start();
}
