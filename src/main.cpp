// SPDX-License-Identifier: GPL-3.0-or-later
#include <QGuiApplication>
#include <QProcess>
#include <QFontDatabase>
#include <QLocale>
#include <QElapsedTimer>
#include "media/ThumbImageProvider.h"
#include "media/PictureSigner.h"
#include <QQmlApplicationEngine>
#include <QStandardPaths>
#include <QQmlNetworkAccessManagerFactory>
#include <QNetworkDiskCache>
#include "media/PictureNet.h"
#include "media/RedirectGuard.h"
#include <QQmlComponent>
#include <QQmlContext>
#include <QOpenGLContext>
#include <QOffscreenSurface>
#include <QOpenGLFunctions>
#include <QQuickWindow>
#include <QScreen>
#include <QtMath>
#include <QSurfaceFormat>
#include <QTimer>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QStringList>
#include <QDir>
#include "core/ProxyEnv.h"
#include "core/NetProxy.h"
#include "core/paths.h"
#include "core/ConfigImport.h"
#include "core/PreviewImport.h"
#include "core/BundledFonts.h"
#include <QLockFile>
#include <string>
#include <atomic>
#include <functional>
#include <memory>
#include <QUrl>
#ifndef Q_OS_WIN
#include <QDBusConnection>
#include <QDBusInterface>
#endif
#include <QFileInfo>
#include <QPointer>
#include <QQuickItem>
#include <QSet>
#include <cstdio>
#include <QDateTime>
#include <QTimeZone>
#include <cstdlib>
#include <gst/gst.h>
#ifdef Q_OS_WIN
#include <QFile>
#include <windows.h>
#include <io.h>
#include <stdlib.h>
#include "core/CrashLog_win.h"
#include "core/StallWatch.h"
#include "core/AppIdentity_win.h"
#include "core/OpenSslEnv.h"
static void setEnvW(const wchar_t* name, const QString& value) {
    _wputenv_s(name, qUtf16Printable(QDir::toNativeSeparators(value)));
}
#endif
#ifdef Q_OS_UNIX
#include <QSocketNotifier>
#include <csignal>
#include <sys/socket.h>
#include <unistd.h>
#include <sys/resource.h>
static void raiseFdLimit() {
    struct rlimit rl {};
    if (getrlimit(RLIMIT_NOFILE, &rl) != 0 || rl.rlim_cur >= rl.rlim_max) return;
    rl.rlim_cur = rl.rlim_max;
    setrlimit(RLIMIT_NOFILE, &rl);
}
static int g_quitFd[2] = {-1, -1};
static void onQuitSignal(int sig) {
    struct sigaction dfl {};
    dfl.sa_handler = SIG_DFL;
    sigaction(sig, &dfl, nullptr);
    const char c = 1;
    [[maybe_unused]] const ssize_t n = ::write(g_quitFd[0], &c, 1);
}
#endif
#ifdef Q_OS_LINUX
#include "core/FollowTracer.h"
#endif
#ifdef __GLIBC__
#include <malloc.h>
#endif

#include "VideoSurface.h"
#ifdef MELO_VIDEO_PLANES
#include "VideoPlanes.h"
#endif
#include "VisualizerItem.h"
#include "VisualizerSafe.h"
#include "OffscreenVisualizer.h"
#include "SpectrumSource.h"
#include "BackgroundItem.h"
#include "ParticlesItem.h"
#include "BlendItem.h"
#include "WindowShapeItem.h"
#include "AudioEngine.h"
#include "AudioDeviceSetting.h"
#include "StartupSound.h"
#include "SafeStart.h"
#include <QImageReader>
#include "ThemeAssets.h"
#include "PcmQueue.h"
#include "SourceDeck.h"
#include "VideoDeck.h"
#include "GstCheck.h"
#include "Decodable.h"
#include "LibavRanks.h"
#include "SidecarService.h"
#include "BackgroundJobs.h"
#include "SidecarProcess.h"
#include "RpcClient.h"
#include "StableQmlDir.h"
#include "Splash.h"
#include "SplashSync.h"
#include "SingleInstance.h"
#include "LogClock.h"
#include "NodeBootstrap.h"
#include "NetworkMetered.h"
#include "PlayerState.h"
#include "QueueModel.h"
#include "SuggestionsModel.h"
#include "SettingsStore.h"
#include "PluginSecrets.h"
#include "ThemeStore.h"
#include "PickBridge.h"
#include "PreviewBaker.h"
#include "PreviewStore.h"
#include "AnimatedImages.h"
#include "AnimationClock.h"
#include "QuietTexture.h"
#include "DepthPlane.h"
#include "LibraryStore.h"
#include "HistoryStore.h"
#include "SubscriptionStore.h"
#include "PlaybackCoordinator.h"
#include "AutoEqList.h"
#include <QThreadPool>
#include "WindowController.h"
#ifndef Q_OS_WIN
#include "MprisService.h"
#else
#include "SmtcService_win.h"
#endif
#include "MeloUi.h"
#include "PluginUiHost.h"
#include "PluginSettingsOpen.h"
#include "PluginUiHub.h"
#include "PluginWindowHost.h"
#include "PluginWindowsHub.h"
#include "CommandMap.h"
#include "InterceptMap.h"
#include "SlotMap.h"
#include "PluginFiles.h"
#include "BarButtons.h"
#include "PluginFills.h"
#include "PortalDialog.h"
#include "LogFile.h"
#include "ContextMenuGuard.h"
#include "PopupSizeGuard.h"
#include "UiActivity.h"
#include "DragOutcome.h"
#include "MeloBuild.h"
#ifndef Q_OS_WIN
#include "AppImageUpdater.h"
#include "DesktopEntry.h"
#else
#include "ReleaseCheck.h"
#endif
#include <memory>
#ifdef Q_OS_LINUX
#include "MemoryReclaimer.h"
#endif
#include "MemoryLevers.h"
#include <utility>
#include <vector>
#include <algorithm>

static std::atomic<int> g_smokeQmlErrors{0};
static QtMessageHandler g_prevHandler = nullptr;
static void smokeMessageHandler(QtMsgType type, const QMessageLogContext& ctx, const QString& msg) {
    if (type == QtWarningMsg || type == QtCriticalMsg || type == QtFatalMsg) {
        const bool namesQmlFile = msg.contains(QLatin1String(".qml:"));
        if (namesQmlFile
            || msg.contains(QLatin1String("is not a type"))
            || msg.contains(QLatin1String("not installed"))
            || msg.contains(QLatin1String("must be of Item type"))) {
            g_smokeQmlErrors.fetch_add(1);
        }
    }
    std::fprintf(stderr, "%s\n", qPrintable(msg));
    if (g_prevHandler && type == QtFatalMsg) g_prevHandler(type, ctx, msg);
}

class MeloNam : public QNetworkAccessManager {
public:
    using QNetworkAccessManager::QNetworkAccessManager;
protected:
    QNetworkReply* createRequest(Operation op, const QNetworkRequest& req, QIODevice* data) override {
        QNetworkRequest guarded(req);
        guarded.setAttribute(QNetworkRequest::RedirectPolicyAttribute, QNetworkRequest::UserVerifiedRedirectPolicy);
        keepPictureConnection(guarded);
        QNetworkReply* reply = QNetworkAccessManager::createRequest(op, guarded, data);
        guardPictureRedirects(reply);
        logSlowPicture(reply);
        return reply;
    }
};

class MeloNamFactory : public QQmlNetworkAccessManagerFactory {
public:
    QNetworkAccessManager* create(QObject* parent) override {
        auto* nam = new MeloNam(parent);
        auto* cache = new QNetworkDiskCache(nam);
        cache->setCacheDirectory(meloConfigDir() + QStringLiteral("/httpcache"));
        cache->setMaximumCacheSize(512LL * 1024 * 1024);
        nam->setCache(cache);
        return nam;
    }
};

#ifdef MELO_HAVE_QUICK_PRIVATE
#include <QtQuick/private/qquickwindow_p.h>
#include <QtQuick/private/qquickitem_p.h>
class StackingWalkSuppressor : public QQuickItem {
public:
    explicit StackingWalkSuppressor(QQuickItem* parent) : QQuickItem(parent) {
        setObjectName(QStringLiteral("stackingWalkSuppressor"));
        setFlag(ItemHasContents, false);
        setSize(QSizeF(0, 0));
    }
    void schedulePolishQuietly() {
        QQuickWindow* w = window();
        if (!w) return;
        auto* ip = QQuickItemPrivate::get(this);
        if (ip->polishScheduled) return;
        ip->polishScheduled = true;
        QQuickWindowPrivate::get(w)->itemsToPolish.prepend(this);
    }
    void updatePolish() override {
        QQuickWindow* w = window();
        if (!w) return;
        for (QObject* child : w->children())
            if (qobject_cast<QWindow*>(child)) return;
        QQuickWindowPrivate::get(w)->needsChildWindowStackingOrderUpdate = false;
    }
};

static void reportStackingPatch(QQuickWindow* w, std::function<void()> done) {
    auto* parent = new QQuickItem(w->contentItem());
    auto* a = new QQuickItem(parent);
    new QQuickItem(parent);
    auto reported = std::make_shared<bool>(false);
    auto report = [parent, reported, done](const char* state) {
        if (*reported) return;
        *reported = true;
        std::fprintf(stderr, "[melo] qt stacking patch: %s\n", state);
        parent->deleteLater();
        done();
    };
    QObject::connect(w, &QQuickWindow::afterSynchronizing, parent, [w, parent, a, report] {
        if (QQuickItemPrivate::get(parent)->dirtyAttributes != 0) return;
        auto* wp = QQuickWindowPrivate::get(w);
        const bool was = wp->needsChildWindowStackingOrderUpdate;
        wp->needsChildWindowStackingOrderUpdate = false;
        a->setZ(1);
        const bool armed = wp->needsChildWindowStackingOrderUpdate;
        wp->needsChildWindowStackingOrderUpdate = was || armed;
        report(armed ? "missing" : "applied");
    }, Qt::QueuedConnection);
    QTimer::singleShot(20000, parent, [report] { report("unknown (no frame in 20 s)"); });
}
#endif

class FrameClock : public QObject {
    Q_OBJECT
public:
    using QObject::QObject;
    void watch(QQuickWindow* w) {
        QObject::connect(w, &QQuickWindow::frameSwapped, this, [this, p = QPointer<QQuickWindow>(w)] {
            if (p) emit swapped(p->title());
        }, Qt::QueuedConnection);
        QObject::connect(w, &QQuickWindow::beforeSynchronizing, this,
                         [this] { emit syncing(); }, Qt::DirectConnection);
#ifdef MELO_HAVE_QUICK_PRIVATE
        if (qEnvironmentVariableIntValue("MELO_NO_STACK_WALK") > 0) {
            auto* sup = new StackingWalkSuppressor(w->contentItem());
            QObject::connect(w, &QQuickWindow::beforeSynchronizing, sup,
                             [sup] { sup->schedulePolishQuietly(); }, Qt::DirectConnection);
            sup->schedulePolishQuietly();
            std::fprintf(stderr, "[stackwalk] melo suppressor ACTIVE on %s\n",
                         qPrintable(w->title().isEmpty() ? QStringLiteral("(untitled)") : w->title()));
        }
#endif
    }
    Q_INVOKABLE bool exposed(const QString& title) const {
        for (QWindow* w : QGuiApplication::allWindows()) if (w->title() == title) return w->isExposed();
        return false;
    }
signals:
    void swapped(const QString& title);
    void syncing();
};
#include "main.moc"

#ifdef MELO_EXTRA_STARTUP
void meloExtraStartup(QQmlApplicationEngine& qml, QString& qmlDir, AudioEngine& audio);
#endif

static QString meloQmlDir() {
    QString qmlDir = qEnvironmentVariable("MELO_QML_DIR");
    if (!qmlDir.isEmpty()) return qmlDir;
    const QString local = meloAppDir() + "/melo-qml";
    qmlDir = QFileInfo::exists(local + "/Main.qml") ? local
                                                    : QStringLiteral(MELO_DEV_QML_DIR);
    const QString appDir = qEnvironmentVariable("APPDIR");
    if (qEnvironmentVariableIsSet("APPIMAGE") && !appDir.isEmpty()
            && qmlDir.startsWith(appDir + '/')) {
        const QString cache = QStandardPaths::writableLocation(QStandardPaths::CacheLocation);
        if (!QFileInfo::exists(cache + "/qml")) QDir(cache + "/qmlcache").removeRecursively();
        qmlDir = stableQmlDir(qmlDir, cache + "/qml");
    }
    return qmlDir;
}

#ifdef MELO_APP_DLL
#ifdef _MSC_VER
#include <corecrt_startup.h>
#endif
static int meloRun(int argc, char** argv);
extern "C" __declspec(dllexport) int meloMain(const wchar_t* appDir) {
    meloDllDir() = QDir::fromNativeSeparators(QString::fromWCharArray(appDir));
#ifdef _MSC_VER
    if (!__argv) _configure_narrow_argv(_crt_argv_unexpanded_arguments);
#endif
    return meloRun(__argc, __argv);
}
static int meloRun(int argc, char** argv) {
#else
int main(int argc, char** argv) {
#endif
#ifdef Q_OS_UNIX
    raiseFdLimit();
#endif
    if (argc > 1 && std::string(argv[1]) == "--splash") return runSplash(argc, argv, &meloQmlDir);
    setvbuf(stderr, nullptr, _IONBF, 0);
    const bool smoke = [argc, argv] {
        for (int i = 1; i < argc; ++i)
            if (std::string(argv[i]) == "--smoke") return true;
        return false;
    }();
    if (smoke) g_prevHandler = qInstallMessageHandler(&smokeMessageHandler);
    meloMirrorProxyEnv();
    const bool safeTheme = [argc, argv] {
        for (int i = 1; i < argc; ++i)
            if (std::string(argv[i]) == "--safe-theme") return true;
        return false;
    }();
    const QString gstCheckDir = [argc, argv] {
        for (int i = 1; i + 1 < argc; ++i)
            if (std::string(argv[i]) == "--check-gst") return QString::fromLocal8Bit(argv[i + 1]);
        return QString();
    }();
    QString gstBundleRoot;
    gstBundleRoot = qEnvironmentVariable("APPDIR");
#ifdef Q_OS_WIN
    bool wantWinGL = false;
    {
        wchar_t exePath[MAX_PATH];
        GetModuleFileNameW(nullptr, exePath, MAX_PATH);
        const QString exeDir = QFileInfo(QString::fromWCharArray(exePath)).absolutePath();
        const bool portable = QFileInfo::exists(exeDir + "/portable");
        wantWinGL = qEnvironmentVariable("MELO_GRAPHICS") == QLatin1String("opengl")
            || QFileInfo::exists(exeDir + QStringLiteral("/opengl-on"));
        const QString appDir = meloDllDir().isEmpty() ? exeDir : meloDllDir();
        for (const auto& [name, value] : meloOpenSslEnv(appDir))
            setEnvW(reinterpret_cast<const wchar_t*>(name.utf16()), value);

        const QString cfg = meloConfigDirFrom(exeDir);
        QDir().mkpath(cfg);
        QFile probe(cfg + "/.melo-write-test");
        if (!probe.open(QIODevice::WriteOnly)) {
            std::wstring msg = L"melo can't write to " + QDir::toNativeSeparators(cfg).toStdWString();
            if (portable)
                msg += L"\n\nMove the melo folder somewhere you can write to, such as Documents.";
            if (!smoke) MessageBoxW(nullptr, msg.c_str(), L"melo", MB_ICONERROR);
            return 1;
        }
        probe.close();
        probe.remove();

        const QString bundledPlugins = appDir + "/gst-plugins";
        if (QDir(bundledPlugins).exists()) {
            gstBundleRoot = appDir;
            setEnvW(L"GST_PLUGIN_PATH", bundledPlugins);
            setEnvW(L"GST_PLUGIN_PATH_1_0", bundledPlugins);
            setEnvW(L"GST_PLUGIN_SYSTEM_PATH_1_0", bundledPlugins);
            setEnvW(L"GST_REGISTRY_1_0", cfg + "/gst-registry.bin");
        }
        if (QFileInfo::exists(appDir + "/gst-plugin-scanner.exe")) {
            setEnvW(L"GST_PLUGIN_SCANNER", appDir + "/gst-plugin-scanner.exe");
            setEnvW(L"GST_PLUGIN_SCANNER_1_0", appDir + "/gst-plugin-scanner.exe");
        }
        if (QDir(appDir + "/gio-modules").exists())
            setEnvW(L"GIO_EXTRA_MODULES", appDir + "/gio-modules");
        setEnvW(L"SOUP_FORCE_HTTP1", QStringLiteral("1"));

        if (portable) {
            if (!qEnvironmentVariableIsSet("MELO_CACHE_DIR"))
                setEnvW(L"MELO_CACHE_DIR", cfg + "/cache");
            if (!qEnvironmentVariableIsSet("QML_DISK_CACHE_PATH"))
                setEnvW(L"QML_DISK_CACHE_PATH", cfg + "/qmlcache");
            if (!qEnvironmentVariableIsSet("QT_DISABLE_SHADER_DISK_CACHE"))
                qputenv("QT_DISABLE_SHADER_DISK_CACHE", "1");
        }

        const HANDLE err = GetStdHandle(STD_ERROR_HANDLE);
        if (err == nullptr || err == INVALID_HANDLE_VALUE) {
            QDir().mkpath(cfg + "/logs");
            const std::wstring log = QDir::toNativeSeparators(cfg + "/logs/melo.log").toStdWString();
            const std::wstring old = log + L".old";
            MoveFileExW(log.c_str(), old.c_str(), MOVEFILE_REPLACE_EXISTING);
            if (_wfreopen(log.c_str(), L"a", stderr)) {
                setvbuf(stderr, nullptr, _IONBF, 0);
                SetStdHandle(STD_ERROR_HANDLE, reinterpret_cast<HANDLE>(_get_osfhandle(_fileno(stderr))));
            }
        }
        if (!qEnvironmentVariableIsSet("QT_FORCE_STDERR_LOGGING"))
            qputenv("QT_FORCE_STDERR_LOGGING", "1");
        installCrashLog();
        meloSetAppIdentity(appDir + "/melo.ico", exeDir + "/melo.exe", portable);
    }
    if (qEnvironmentVariableIsEmpty("QT_QUICK_CONTROLS_STYLE"))
        qputenv("QT_QUICK_CONTROLS_STYLE", "Fusion");
#endif

#ifndef Q_OS_WIN
    if (qEnvironmentVariable("MELO_GRAPHICS") == QLatin1String("vulkan"))
        QQuickWindow::setGraphicsApi(QSGRendererInterface::Vulkan);
    else
        QQuickWindow::setGraphicsApi(QSGRendererInterface::OpenGL);
#endif

    if (!qEnvironmentVariableIsSet("QSG_RENDER_LOOP"))
        qputenv("QSG_RENDER_LOOP", "basic");

    QSurfaceFormat fmt;
    fmt.setRenderableType(QSurfaceFormat::OpenGL);
    fmt.setVersion(3, 3);
    fmt.setProfile(QSurfaceFormat::CompatibilityProfile);
    fmt.setAlphaBufferSize(8);
    QSurfaceFormat::setDefaultFormat(fmt);
#ifdef Q_OS_WIN
    if (wantWinGL) QCoreApplication::setAttribute(Qt::AA_ShareOpenGLContexts);
#else
    QCoreApplication::setAttribute(Qt::AA_ShareOpenGLContexts);
#endif

    QGuiApplication app(argc, argv);
    struct WarmUpExit {
        QGuiApplication& app;
        int code = 0;
        ~WarmUpExit() {
#ifdef MELO_VIDEO_PLANES
            if (videoPlanesWarmDone()) return;
            qDeleteAll(app.findChildren<QProcess*>(Qt::FindDirectChildrenOnly));
            videoPlanesExitIfLinking(code);
#endif
        }
    } warmUpExit{app};
    QImageReader::setAllocationLimit(int(ThemeAssets::kMaxPictureDecoded >> 20));
    ContextMenuGuard contextMenuGuard;
    app.installEventFilter(&contextMenuGuard);
    PopupSizeGuard popupSizeGuard;
    app.installEventFilter(&popupSizeGuard);
    app.setApplicationName(meloAppName());
    if (kMeloPreview) QGuiApplication::setDesktopFileName(meloAppName());
    app.setApplicationVersion(QStringLiteral(MELO_VERSION));
    std::fprintf(stderr, "[melo] version %s, built %s\n", MELO_VERSION,
                 qPrintable(QDateTime::fromSecsSinceEpoch(MELO_BUILD_EPOCH, QTimeZone::UTC).toString(QStringLiteral("yyyy-MM-dd"))));
#ifdef Q_OS_UNIX
    if (::socketpair(AF_UNIX, SOCK_STREAM, 0, g_quitFd) == 0) {
        auto* quitNote = new QSocketNotifier(qintptr(g_quitFd[1]), QSocketNotifier::Read, &app);
        QObject::connect(quitNote, &QSocketNotifier::activated, &app, [quitNote] {
            char c;
            [[maybe_unused]] const ssize_t n = ::read(g_quitFd[1], &c, 1);
            quitNote->setEnabled(false);
            std::fprintf(stderr, "[melo] quit signal: quitting\n");
            QCoreApplication::quit();
        });
        struct sigaction sa {};
        sa.sa_handler = onQuitSignal;
        sigemptyset(&sa.sa_mask);
        sa.sa_flags = SA_RESTART;
        sigaction(SIGTERM, &sa, nullptr);
        sigaction(SIGINT, &sa, nullptr);
#ifdef Q_OS_LINUX
        followTracingParent();
#endif
    }
#endif

    const bool allowSecond = qEnvironmentVariableIsSet("MELO_ALLOW_SECOND_INSTANCE");
    QDir().mkpath(meloConfigDir());
    QLockFile instanceLock(meloConfigDir() + QStringLiteral("/melo.lock"));
    instanceLock.setStaleLockTime(0);
    if (allowSecond) {
        std::fprintf(stderr,
                     "[melo] MELO_ALLOW_SECOND_INSTANCE: the single-instance lock is off. "
                     "Two melos on %s both write the library and the settings, and the last "
                     "save wins.\n", qPrintable(meloConfigDir()));
    }
    const bool updateRelaunch = qEnvironmentVariableIsSet("MELO_UPDATE_RELAUNCH");
    qunsetenv("MELO_UPDATE_RELAUNCH");
    if (!allowSecond && !instanceLock.tryLock(updateRelaunch ? 30000 : 100)) {
        qint64 pid = 0; QString host, appName;
        instanceLock.getLockInfo(&pid, &host, &appName);

        const QString instanceName = meloInstanceName(meloConfigDir());
        bool handled = false;
#ifndef Q_OS_WIN
        const QStringList args = QCoreApplication::arguments().mid(1);
        QDBusInterface player(QStringLiteral("org.mpris.MediaPlayer2.") + meloBusName(),
                              QStringLiteral("/org/mpris/MediaPlayer2"),
                              QStringLiteral("org.mpris.MediaPlayer2.Player"),
                              QDBusConnection::sessionBus());
        if (player.isValid()) {
            for (const QString& a : args) {
                if (a == QStringLiteral("--play-pause")) { player.call(QStringLiteral("PlayPause")); handled = true; }
                else if (a == QStringLiteral("--next"))     { player.call(QStringLiteral("Next")); handled = true; }
                else if (a == QStringLiteral("--previous")) { player.call(QStringLiteral("Previous")); handled = true; }
                else if (!a.startsWith(QStringLiteral("--"))) {
                    const QUrl u = QUrl::fromUserInput(a, QDir::currentPath(), QUrl::AssumeLocalFile);
                    player.call(QStringLiteral("OpenUri"), u.toString());
                    handled = true;
                }
            }
        }
#endif
        QStringList opens;
#ifdef Q_OS_WIN
        for (const QString& a : QCoreApplication::arguments().mid(1))
            if (!a.startsWith(QStringLiteral("--")))
                opens << QUrl::fromUserInput(a, QDir::currentPath(), QUrl::AssumeLocalFile).toString();
#endif
        if (!handled && meloRaiseRunning(instanceName, pid, opens)) {
            std::fprintf(stderr, "[melo] already running (pid %lld): its window comes forward\n",
                         static_cast<long long>(pid));
            return 0;
        }
#ifndef Q_OS_WIN
        if (!handled && player.isValid()) {
            QDBusInterface root(QStringLiteral("org.mpris.MediaPlayer2.") + meloBusName(),
                                QStringLiteral("/org/mpris/MediaPlayer2"),
                                QStringLiteral("org.mpris.MediaPlayer2"),
                                QDBusConnection::sessionBus());
            if (root.isValid()) { root.call(QStringLiteral("Raise")); handled = true; }
        }
        if (handled) return 0;
#endif
        std::fprintf(stderr,
                     "[melo] already running (pid %lld) on this config directory: %s\n"
                     "[melo] set MELO_CONFIG_DIR to run a second instance against its own files\n",
                     static_cast<long long>(pid), qPrintable(meloConfigDir()));
#ifdef Q_OS_WIN
        if (!smoke) MessageBoxW(nullptr, L"melo is already running.", L"melo", MB_ICONINFORMATION);
#endif
        return 0;
    }
    MeloInstanceServer instanceServer;
    if (!allowSecond) instanceServer.listen(meloInstanceName(meloConfigDir()));

    LogFile::startTee(meloConfigDir() + QStringLiteral("/logs"), smoke);
#ifdef Q_OS_WIN
    setCrashDumpDir(reinterpret_cast<const wchar_t*>(QDir::toNativeSeparators(meloConfigDir() + QStringLiteral("/logs")).utf16()));
#endif
    struct TeeStop { ~TeeStop() { LogFile::stopTee(); } } teeStop;
#ifndef Q_OS_WIN
    if (!smoke) {
        const QString app = AppImageUpdater::runningAppImage();
        if (!app.isEmpty()) {
            UpdateRollback guard(meloConfigDir() + QStringLiteral("/update-rollback.json"), app);
            if (guard.startFailedTooOften()) {
                const QString label = guard.previousLabel();
                QString why;
                if (guard.rollBack(&why)) {
                    std::fprintf(stderr, "[update] the update failed %d starts: put back %s, restarting\n",
                                 UpdateRollback::kFailedStarts, qPrintable(label));
                    instanceLock.unlock();
                    return AppImageUpdater::start(app) ? 0 : 1;
                }
                std::fprintf(stderr, "[update] the update failed %d starts; could not put back %s: %s\n",
                             UpdateRollback::kFailedStarts, qPrintable(label), qPrintable(why));
            }
        }
    }
#endif
    if (kMeloPreview) {
        QString note;
        ConfigImport::applyStaged(meloConfigDir(), &note);
        if (!note.isEmpty()) std::fprintf(stderr, "[melo] import: %s\n", qPrintable(note));
    }

#ifdef Q_OS_LINUX
    if (qEnvironmentVariableIsEmpty("XDG_RUNTIME_DIR")) {
        const QString rt = QStandardPaths::writableLocation(QStandardPaths::RuntimeLocation);
        if (!rt.isEmpty()) {
            qputenv("XDG_RUNTIME_DIR", QFile::encodeName(rt));
            std::fprintf(stderr, "[melo] no XDG_RUNTIME_DIR: using %s\n", qPrintable(rt));
        }
    }
#endif

    SplashLauncher splash;
    if (!smoke && gstCheckDir.isEmpty() && !qEnvironmentVariableIsSet("MELO_NO_SPLASH")
            && SplashChoice::read(meloConfigDir()).value(QLatin1String("show")).toString() != QLatin1String("off"))
        splash.start();

    QElapsedTimer gstTimer;
    gstTimer.start();
    gst_segtrap_set_enabled(FALSE);
    gst_init(&argc, &argv);
    if (const int down = applyLibavRanks(gst_registry_get(), gstBundleRoot); down >= 0) {
        std::fprintf(stderr, "[%9.1f] [audio] gst-libav: %d elements ranked down\n", meloLogMs(), down);
        StartupSound::setFloatOpus(true);
    }
    const QStringList decodes = meloDecodableFormats(DecodeFrom::Stream);
    const QStringList files = meloDecodableFormats(DecodeFrom::File);
    qputenv("MELO_DECODES", decodes.join(u',').toLatin1());
    qputenv("MELO_DECODES_FILES", files.join(u',').toLatin1());
    QStringList fileOnly;
    for (const QString& f : files)
        if (!decodes.contains(f)) fileOnly << f;
    std::fprintf(stderr, "[%9.1f] [audio] decodes %s; from a file also %s\n", meloLogMs(),
                 qPrintable(decodes.join(u' ')), fileOnly.isEmpty() ? "nothing" : qPrintable(fileOnly.join(u' ')));
    splashLog("melo", QStringLiteral("gstreamer ready in %1 ms").arg(gstTimer.elapsed()));

    StartupSound startupSound;
    bool soundEarly = false;
    if (!smoke && gstCheckDir.isEmpty()) {
        const StartupSound::Early early = StartupSound::early(meloConfigDir());
        soundEarly = early.known && !(early.wanted && early.gain > 0);
        if (early.known && early.wanted && early.gain > 0) {
            QByteArray bytes = early.sound.isEmpty()
                ? QByteArray() : StartupSound::themeSound(QVariantMap{{QStringLiteral("src"), early.sound}});
            QString name = QFileInfo(early.sound).fileName();
            if (!bytes.isEmpty()) std::fprintf(stderr, "[%9.1f] [audio] startup sound: the theme's\n", meloLogMs());
            QFile f(QStringLiteral(":/melo/sounds/startup.mp3"));
            if (bytes.isEmpty() && f.open(QIODevice::ReadOnly)) {
                bytes = f.readAll();
                name = QStringLiteral("startup.mp3");
            }
            splashLog("melo", QStringLiteral("startup sound: readying"));
            soundEarly = startupSound.prepare(bytes, StartupSound::defaultSink(), early.gain, name);
        }
    }

    const auto haveGstElement = [](const char* name) {
        if (GstElementFactory* f = gst_element_factory_find(name)) {
            gst_object_unref(f);
            return true;
        }
        return false;
    };
    QStringList missingGst;
    for (const char* name : {"audiomixer", "equalizer-10bands", "audioconvert",
                             "audioresample", "volume", "appsink", "uridecodebin",
                             "typefind", "autoaudiosink",
#ifndef Q_OS_WIN
                             "pulsesink",
#endif
#ifdef Q_OS_WIN
                             "wasapi2sink", "hlsdemux", "tsdemux",
#endif
                             "souphttpsrc", "oggdemux",
                             "vorbisdec", "opusdec", "mpg123audiodec",
                             "qtdemux", "matroskademux", "id3demux", "flacdec",
                             "wavparse"}) {
        if (!haveGstElement(name)) missingGst << QString::fromLatin1(name);
    }
    if (!haveGstElement("faad") && !haveGstElement("avdec_aac") && !haveGstElement("fdkaacdec"))
        missingGst << QStringLiteral("aac decoder");
    if (!missingGst.isEmpty())
        std::fprintf(stderr, "[melo] missing GStreamer elements: %s\n",
                     missingGst.join(", ").toUtf8().constData());
    if (!gstCheckDir.isEmpty()) {
        const int failed = meloGstCheck(gstCheckDir);
        LogFile::stopTee();
        return failed || !missingGst.isEmpty() ? 4 : 0;
    }

    {
        QStringList dirs;
        dirs << meloAppDir() + QStringLiteral("/fonts")
             << meloAppDir() + QStringLiteral("/../share/melo/fonts")
             << QStringLiteral(MELO_FONT_DIR)
             << meloConfigDir() + QStringLiteral("/fonts");
        const int loaded = BundledFonts::loadAtStart(dirs);
        if (loaded) qInfo("[fonts] loaded %d", loaded);
    }
#ifdef Q_OS_WIN
    {
        const QString lang = QLocale::system().name();
        const QString han = lang.startsWith(QLatin1String("zh_TW")) || lang.startsWith(QLatin1String("zh_HK"))
                                ? QStringLiteral("Microsoft JhengHei UI")
                          : lang.startsWith(QLatin1String("zh")) ? QStringLiteral("Microsoft YaHei UI")
                          : lang.startsWith(QLatin1String("ko")) ? QStringLiteral("Malgun Gothic")
                          : QStringLiteral("Yu Gothic UI");
        const std::pair<QChar::Script, QStringList> wanted[] = {
            {QChar::Script_Han, {han, QStringLiteral("Meiryo UI"), QStringLiteral("Microsoft YaHei UI")}},
            {QChar::Script_Hiragana, {QStringLiteral("Yu Gothic UI"), QStringLiteral("Meiryo UI")}},
            {QChar::Script_Katakana, {QStringLiteral("Yu Gothic UI"), QStringLiteral("Meiryo UI")}},
            {QChar::Script_Hangul, {QStringLiteral("Malgun Gothic")}},
            {QChar::Script_Bopomofo, {QStringLiteral("Microsoft JhengHei UI")}},
        };
        QStringList set;
        for (const auto& [script, families] : wanted)
            for (const QString& f : families)
                if (QFontDatabase::hasFamily(f)) {
                    QFontDatabase::addApplicationFallbackFontFamily(script, f);
                    set << QStringLiteral("%1=%2").arg(int(script)).arg(f);
                    break;
                }
        qInfo("[fonts] CJK fallbacks: %s", qPrintable(set.join(QLatin1Char(' '))));
    }
#endif

    const bool vizOffFile = QFileInfo::exists(QCoreApplication::applicationDirPath() + QStringLiteral("/visualizer-off"));
    const bool vizManualOff = vizOffFile || qEnvironmentVariableIsSet("MELO_NO_VIZ");
    const bool vizUnknownCrash = VisualizerSafe::hasUnknownMarker(meloConfigDir());

    bool hasGL = false;
    VisualizerSafe::DriverId glDriver;
    const bool skipGLProbe = vizUnknownCrash
#ifdef Q_OS_WIN
        || (!wantWinGL && vizManualOff)
#endif
        ;
    if (!skipGLProbe) {
        QOpenGLContext probe;
        if (probe.create()) {
            const QSurfaceFormat f = probe.format();
            hasGL = f.majorVersion() > 3
                 || (f.majorVersion() == 3 && f.minorVersion() >= 3);
            if (hasGL) {
                QOffscreenSurface surf;
                surf.setFormat(f);
                surf.create();
                if (probe.makeCurrent(&surf)) {
                    auto* fn = probe.functions();
                    glDriver.vendor = QString::fromUtf8(reinterpret_cast<const char*>(fn->glGetString(GL_VENDOR)));
                    glDriver.renderer = QString::fromUtf8(reinterpret_cast<const char*>(fn->glGetString(GL_RENDERER)));
                    glDriver.version = QString::fromUtf8(reinterpret_cast<const char*>(fn->glGetString(GL_VERSION)));
                    probe.doneCurrent();
                }
            }
        }
    }
#ifdef Q_OS_WIN
    const bool useGL = hasGL && wantWinGL;
    if (useGL) {
        QQuickWindow::setGraphicsApi(QSGRendererInterface::OpenGL);
        std::fprintf(stderr, "[melo] OpenGL scene graph (opengl-on)\n");
    } else if (hasGL) {
        std::fprintf(stderr, "[melo] Direct3D 11 scene graph, visualizer offscreen\n");
    } else if (skipGLProbe) {
        std::fprintf(stderr, "[melo] Direct3D 11 scene graph, OpenGL probe skipped\n");
    } else {
        std::fprintf(stderr, "[melo] no OpenGL 3.3 — Direct3D 11/WARP, visualizer disabled\n");
    }
    if (QFileInfo::exists(QCoreApplication::applicationDirPath() + QStringLiteral("/portable"))
            && !qEnvironmentVariableIsEmpty("MELO_CACHE_DIR")
            && !qEnvironmentVariableIsSet("QSG_RHI_PIPELINE_CACHE_SAVE")) {
        const QString dir = qEnvironmentVariable("MELO_CACHE_DIR") + QStringLiteral("/qtpipelinecache");
        const QString file = dir + (useGL ? QStringLiteral("/qqpc_opengl") : QStringLiteral("/qqpc_d3d11"));
        QDir().mkpath(dir);
        qputenv("QSG_RHI_PIPELINE_CACHE_SAVE", QFile::encodeName(file));
        if (QFileInfo::exists(file)) qputenv("QSG_RHI_PIPELINE_CACHE_LOAD", QFile::encodeName(file));
    }
#else
    if (!hasGL && !skipGLProbe) std::fprintf(stderr, "[melo] no OpenGL 3.3 — visualizer disabled\n");
#endif

    bool visualizerAvailable = false;
    QString vizReason;
    if (vizManualOff) {
        vizReason = QStringLiteral("turned off");
        std::fprintf(stderr, "[vis] disabled: %s\n", vizOffFile ? "visualizer-off" : "MELO_NO_VIZ");
    } else if (vizUnknownCrash) {
        vizReason = QStringLiteral("it crashed starting OpenGL");
        std::fprintf(stderr, "[vis] disabled: previous start crashed creating OpenGL context\n");
    } else if (!hasGL) {
        vizReason = QStringLiteral("no OpenGL 3.3");
    } else if (VisualizerSafe::shouldDisable(meloConfigDir(), glDriver)) {
        vizReason = QStringLiteral("it crashed with this driver");
        std::fprintf(stderr, "[vis] disabled: crashed with this driver (%s)\n",
                     qPrintable(glDriver.toString()));
    } else {
        visualizerAvailable = true;
    }

    struct DeckTeardownJoiner {
        QLockFile& lock;
        ~DeckTeardownJoiner() {
            SourceDeck::joinAllTeardowns();
            const bool joined = VideoDeck::joinAllTeardowns();
            std::fprintf(stderr, "[%9.1f] [melo] exit%s\n", meloLogMs(), joined ? "" : " now: warm-up still busy");
            if (joined) return;
            LogFile::stopTee();
            lock.unlock();
            std::fflush(nullptr);
            std::_Exit(0);
        }
    } deckTeardownJoiner{instanceLock};

    PcmQueue pcmQueue;
    AudioEngine engine(pcmQueue);
#ifndef MELO_VIDEO_PLANES
    engine.setVideoPlanar(false);
#endif
    VisualizerItem::setPcmQueue(&pcmQueue);
    VideoSurface::setSource(&engine);
    QObject::connect(&engine, &AudioEngine::videoChanged, &engine,
                     &VideoSurface::notifyTrackChange, Qt::QueuedConnection);
    QObject::connect(&engine, &AudioEngine::seeked, &engine, &VideoSurface::notifySeek);

    SidecarService sidecar;
    PictureSigner pictureSigner;
    pictureSigner.setSignFn([&sidecar](const QString& sourceId, const QString& url,
                                       std::function<void(const QString&)> done) {
        RpcCall* c = sidecar.call(QStringLiteral("plugin/signPicture"),
                                  {{QStringLiteral("sourceId"), sourceId}, {QStringLiteral("url"), url}}, 10000);
        QObject::connect(c, &RpcCall::finished, c, [done](const QJsonValue& r) {
            done(r.toObject().value(QStringLiteral("url")).toString());
        });
        QObject::connect(c, &RpcCall::failed, c, [done](int, const QString&) { done(QString()); });
    });
    QObject::connect(&sidecar, &SidecarService::notified, &pictureSigner,
                     [&pictureSigner](const QString& method, const QJsonObject& params) {
        if (method == QLatin1String("plugins/pictureServers"))
            pictureSigner.setServers(params.value(QStringLiteral("servers")).toArray());
    });
    QObject::connect(&sidecar, &SidecarService::readyChanged, &pictureSigner, [&sidecar, &pictureSigner] {
        if (!sidecar.ready()) pictureSigner.setServers({});
    });
    PluginSecrets pluginSecrets(makeSystemKeyring(meloConfigDir()), [&sidecar](const QString& m, const QJsonObject& p) {
        sidecar.call(m, p);
    });
    QObject::connect(&sidecar, &SidecarService::secretsNotified, &pluginSecrets, &PluginSecrets::onNotification);
    BackgroundJobs bgJobs;
    app.installEventFilter(&bgJobs);
    QObject::connect(&sidecar, &SidecarService::notified, &bgJobs, [&bgJobs](const QString& method, const QJsonObject& params) {
        if (method == QLatin1String("jobs/state")) bgJobs.read(params);
    });
    QObject::connect(&sidecar, &SidecarService::readyChanged, &bgJobs, [&sidecar, &bgJobs] {
        if (!sidecar.ready()) { bgJobs.read({}); return; }
        RpcCall* c = sidecar.call(QStringLiteral("jobs/state"));
        QObject::connect(c, &RpcCall::finished, &bgJobs, [&bgJobs](const QJsonValue& r) { bgJobs.read(r.toObject()); });
    });
#ifndef Q_OS_WIN
    bgJobs.notifyDone = [](const QString& done) {
        QDBusInterface n(QStringLiteral("org.freedesktop.Notifications"), QStringLiteral("/org/freedesktop/Notifications"),
                         QStringLiteral("org.freedesktop.Notifications"), QDBusConnection::sessionBus());
        if (!n.isValid()) return;
        QVariantMap hints{{QStringLiteral("desktop-entry"), QGuiApplication::desktopFileName()}};
        n.call(QStringLiteral("Notify"), QStringLiteral("melo"), 0u, QStringLiteral("melo"), QStringLiteral("melo"), done,
               QStringList(), hints, -1);
    };
#endif
    NetworkMetered networkMetered(&sidecar);
    PlayerState playerState;
    QueueModel queueModel;
    SuggestionsModel suggestionsModel;
    SettingsStore settings(&sidecar);
    auto* proxyFactory = new MeloProxyFactory;
    QNetworkProxyFactory::setApplicationProxyFactory(proxyFactory);
    SystemProxyWatch proxyWatch;
    proxyFactory->setSystem(proxyWatch.plan());
    std::fprintf(stderr, "[proxy] system: %s\n", qPrintable(meloDescribeProxy(proxyWatch.plan())));
    QObject::connect(&proxyWatch, &SystemProxyWatch::changed, &sidecar, [proxyFactory, &sidecar](const MeloProxyPlan& p) {
        proxyFactory->setSystem(p);
        if (sidecar.ready())
            sidecar.call(QStringLiteral("proxy/system"), {
                {"http", p.http}, {"https", p.https}, {"socks", p.socks},
                {"bypass", p.bypass.join(u';')}, {"from", p.from} });
    });
    SidecarProcess::envHook = [](QProcessEnvironment& env) { meloPutProxyEnv(env, meloSystemProxyPlan()); };
    QObject::connect(&settings, &SettingsStore::changed, &settings, [proxyFactory, &settings] {
        proxyFactory->setMode(settings.proxy(), settings.proxyUrl());
    });
#ifndef Q_OS_WIN
    AppImageUpdater updater(smoke ? QString() : AppImageUpdater::runningAppImage());
    updater.setBuildEpoch(MELO_BUILD_EPOCH);
    updater.setStateDir(meloConfigDir());
    DesktopEntry appMenu(smoke ? QString() : AppImageUpdater::runningAppImage());
#else
    ReleaseCheck updater;
    updater.setBuildEpoch(MELO_BUILD_EPOCH);
#endif
    ConfigImport configImport(meloReleaseConfigDirFrom(meloExeDir()), meloConfigDir(),
                              kMeloPreview && !smoke && meloConfigDirIsDefault(meloExeDir()),
                              [](const QString& scope) { return makeSystemKeyring(scope); });
    QObject::connect(&configImport, &ConfigImport::restartWanted, &app, [] { QCoreApplication::quit(); },
                     Qt::QueuedConnection);
    QString importFrom = meloReleaseConfigDirFrom(meloExeDir());
    bool importOffered = kMeloPreview && meloConfigDirIsDefault(meloExeDir());
#ifdef MELO_DEV_SWITCHES
    if (!qEnvironmentVariableIsEmpty("MELO_IMPORT_FROM")) {
        importFrom = qEnvironmentVariable("MELO_IMPORT_FROM");
        importOffered = true;
    }
#endif
    PreviewImport previewImport(importFrom, meloConfigDir(), importOffered && !smoke, &sidecar,
                                &pluginSecrets, [](const QString& scope) { return makeSystemKeyring(scope); });
    ThemeStore themeStore(&settings);
    PickBridge pickBridge;
    PreviewStore previewStore(&themeStore);
    AnimatedImages animatedImages;
    AnimationClock animationClock;
    {
        const auto readRate = [&settings, &animationClock] { animationClock.setRate(settings.uiGet("animationRate", 0).toInt()); };
        readRate();
        QObject::connect(&settings, &SettingsStore::changed, &animationClock, readRate);
    }
    GstDeviceSource deviceSource;
    AudioDevices audioDevices(&deviceSource, [&engine](GstElement* sink) { return engine.useOutput(sink); });
    bindAudioDeviceSetting(settings, audioDevices);
    LibraryStore library(&sidecar, &settings);
    {
        const auto followMerge = [&library, &settings] {
            if (settings.loaded()) library.setOneRowPerSong(settings.merge() != QLatin1String("off"));
        };
        QObject::connect(&settings, &SettingsStore::changed, &library, followMerge);
        followMerge();
    }
    SubscriptionStore subscriptions(&sidecar);
    HistoryStore history(&sidecar);
    history.setArt([&library](const QString& id) { return library.artOf(id); });
    {
        auto shownPath = std::make_shared<QString>(settings.downloadPath());
        QObject::connect(&settings, &SettingsStore::changed, &history, [&history, &settings, shownPath] {
            if (settings.downloadPath() == *shownPath) return;
            *shownPath = settings.downloadPath();
            history.picturesMoved();
        });
    }
    {
        const auto followMerge = [&history, &settings] {
            if (settings.loaded()) history.followMerge(settings.merge());
        };
        QObject::connect(&settings, &SettingsStore::changed, &history, followMerge);
        followMerge();
    }
    PlaybackCoordinator coordinator(&engine, &sidecar, &playerState,
                                    &queueModel, &suggestionsModel, &settings);
    AutoEqList autoEqList;
    coordinator.setOutputName(audioDevices.playingName());
    QObject::connect(&audioDevices, &AudioDevices::playingChanged, &coordinator,
                     [&] { coordinator.setOutputName(audioDevices.playingName()); });
    QObject::connect(&audioDevices, &AudioDevices::defaultChanged, &engine, [&engine] { engine.forgetDeviceRates(); });
    QObject::connect(&engine, &AudioEngine::signalPathChanged, &audioDevices,
                     [&] { audioDevices.setStreamDevice(engine.signalPath().device); });
    QThreadPool::globalInstance()->start([] { PlaybackCoordinator::sweepHeard(); });
    coordinator.setTrackExtras([&library](const QString& id) { return library.albumOf(id); });
    coordinator.setIsDownloaded([&library](const QString& id) { return library.isDownloaded(id); });
    coordinator.setSongOf([&library](const QString& id) { return library.songIdOf(id); });
    coordinator.setNetworkHolds(&NetworkMetered::metered, [&library] { return library.downloadsRunning(); });
    coordinator.setTrackVideo([&library](const QString& id) {
        const LibraryStore::Video v = library.videoFor(id);
        return PlaybackCoordinator::TrackVideo{v.path, v.offsetMs / 1000.0, v.linked, library.audioUrlFor(id), library.sourceOf(id)};
    });
    QObject::connect(&library, &LibraryStore::videoSourceChanged, &coordinator, &PlaybackCoordinator::videoSourceChanged);
    QObject::connect(&coordinator, &PlaybackCoordinator::videoSyncDone, &library,
                     [&library](const QString& id, bool ok, int ms, const QString&) { if (ok) library.setVideoOffset(id, ms); });
    QObject::connect(&library, &LibraryStore::videoOffsetChanged, &coordinator, &PlaybackCoordinator::fileDelayChanged);
    {
        const auto format = [&library, &settings, &engine] {
            library.setVideoDownloadFormat(settings.uiGet("videoQuality", 720).toInt(), engine.videoCodecs());
        };
        format();
        QObject::connect(&settings, &SettingsStore::changed, &library, format);
    }
    WindowController windowCtl;
#ifdef Q_OS_WIN
    themeStore.setOsReducedTransparency(windowCtl.osReducedTransparency());
    QObject::connect(&windowCtl, &WindowController::osReducedTransparencyChanged,
                     &themeStore, &ThemeStore::setOsReducedTransparency);
#endif

    QObject::connect(&windowCtl, &WindowController::interactiveStarted,
                     &coordinator, [&coordinator] { coordinator.setUiFrozen(true); });
    QObject::connect(&windowCtl, &WindowController::mainGeometry,
                     &coordinator, [&coordinator] { coordinator.setUiFrozen(false); });

    QObject::connect(&sidecar, &SidecarService::rpcFailed,
                     [](const QString& what, const QString& msg) {
        std::fprintf(stderr, "[melo] RPC %s failed: %s\n",
                     what.toUtf8().constData(), msg.toUtf8().constData());
    });
    NodeBootstrap nodeSetup;
    QObject::connect(&sidecar, &SidecarService::nodeMissing,
                     &nodeSetup, &NodeBootstrap::download);
    QObject::connect(&nodeSetup, &NodeBootstrap::finished,
                     &sidecar, [&sidecar](bool ok) { if (ok) sidecar.start(); });

#ifdef Q_OS_LINUX
    MemoryReclaimer reclaimer(smoke ? QString() : MemoryReclaimer::ensureOwnGroup(),
                              settings, playerState, windowCtl);
#endif
    sidecar.start();

    if (QQuickWindow::graphicsApi() == QSGRendererInterface::OpenGL)
        qmlRegisterType<VisualizerItem>("Melo", 1, 0, "Visualizer");
    else
        qmlRegisterType<OffscreenVisualizer>("Melo", 1, 0, "Visualizer");
    OffscreenVisualizer::setConfigDir(meloConfigDir());
    qmlRegisterType<VideoSurface>("Melo", 1, 0, "VideoSurface");
    qmlRegisterType<BackgroundItem>("Melo", 1, 0, "BackgroundItem");
    qmlRegisterType<ParticlesItem>("Melo", 1, 0, "ParticlesItem");
    qmlRegisterType<BlendItem>("Melo", 1, 0, "BlendRect");
    qmlRegisterType<WindowShapeItem>("Melo", 1, 0, "WindowShape");
    qmlRegisterType<QuietTexture>("Melo", 1, 0, "QuietTexture");
    qmlRegisterType<DepthPlane>("Melo", 1, 0, "DepthPlane");

    CommandMap commandMap;
    InterceptMap interceptMap;
    SlotMap slotMap;
    BarButtons barButtons;
    PluginFills pluginFills;
    coordinator.setInterceptOffer([&](const QString& action) {
        return interceptMap.offer(action);
    });
    coordinator.setInterceptOccupied([&](const QString& a) {
        return !interceptMap.occupant(a).isEmpty();
    });

    UiActivity uiActivity;
    DragOutcome dragOutcome;
    QQmlApplicationEngine qml;
    struct QmlTeardown {
        QQmlApplicationEngine& qml;
        ~QmlTeardown() {
            qDeleteAll(qml.rootObjects());
            flush();
            QSet<QObject*> orphans;
            for (QWindow* w : QGuiApplication::allWindows()) {
                QObject* top = w;
                QStringList path;
                for (; top->parent(); top = top->parent()) path.prepend(QString::fromLatin1(top->metaObject()->className()));
                if (!qobject_cast<QQuickItem*>(top) || orphans.contains(top)) continue;
                orphans.insert(top);
                path.prepend(QString::fromLatin1(top->metaObject()->className()));
                std::fprintf(stderr, "[melo] quit: a QML tree without an owner: %s \"%s\"\n",
                             qPrintable(path.join(QStringLiteral(" > "))), qPrintable(w->objectName()));
            }
            qDeleteAll(orphans);
            flush();
        }
        static void flush() { for (int i = 0; i < 8; ++i) QCoreApplication::sendPostedEvents(nullptr, QEvent::DeferredDelete); }
    } qmlTeardown{qml};
    meloOwnEngine() = &qml;

    qml.rootContext()->setContextProperty("CommandMap", &commandMap);
    qml.rootContext()->setContextProperty("InterceptMap", &interceptMap);
    qml.rootContext()->setContextProperty("SlotMap", &slotMap);
    qml.rootContext()->setContextProperty("BarButtons", &barButtons);
    auto* frameClock = new FrameClock(&app);
    qml.rootContext()->setContextProperty("FrameClock", frameClock);
    if (qEnvironmentVariableIsSet("MELO_GEOM_DEBUG"))
        QObject::connect(&app, &QGuiApplication::focusWindowChanged, &app, [](QWindow* w) {
            std::fprintf(stderr, "[focus] %lld %s\n", static_cast<long long>(QDateTime::currentMSecsSinceEpoch()),
                         w ? qPrintable(w->title()) : "(none)");
        });
    QObject::connect(&app, &QGuiApplication::focusWindowChanged, frameClock, [frameClock](QWindow* w) {
        if (auto* qw = qobject_cast<QQuickWindow*>(w)) if (!qw->property("frameClockWatched").toBool()) { qw->setProperty("frameClockWatched", true); frameClock->watch(qw); }
    });
    {
        auto* sweep = new QTimer(frameClock);
        sweep->setInterval(250);
        QObject::connect(sweep, &QTimer::timeout, frameClock, [frameClock] {
            for (QWindow* w : QGuiApplication::allWindows())
                if (auto* qw = qobject_cast<QQuickWindow*>(w))
                    if (qw->isExposed() && !qw->property("frameClockWatched").toBool()) {
                        qw->setProperty("frameClockWatched", true);
                        frameClock->watch(qw);
                    }
        });
        sweep->start();
    }
    qml.rootContext()->setContextProperty("PluginFills", &pluginFills);
    qml.rootContext()->setContextProperty("Player", &coordinator);
    qml.rootContext()->setContextProperty("AutoEqList", &autoEqList);
    qml.rootContext()->setContextProperty("PlayerState", &playerState);
    qml.rootContext()->setContextProperty("Queue", &queueModel);
    qml.rootContext()->setContextProperty("Suggestions", &suggestionsModel);
    qml.rootContext()->setContextProperty("Settings", &settings);
    PluginFiles pluginFiles(settings.dataDir());
    qml.rootContext()->setContextProperty("PluginFiles", &pluginFiles);
    qml.rootContext()->setContextProperty("ThemeBackend", &themeStore);
    qml.rootContext()->setContextProperty("PickBridge", &pickBridge);
    qml.rootContext()->setContextProperty("PreviewStore", &previewStore);
    qml.rootContext()->setContextProperty("AnimatedImages", &animatedImages);
    qml.rootContext()->setContextProperty("AnimClock", &animationClock);
    qml.rootContext()->setContextProperty("Library", &library);
    qml.rootContext()->setContextProperty("Subscriptions", &subscriptions);
    qml.rootContext()->setContextProperty("History", &history);
    qml.rootContext()->setContextProperty("sidecar", &sidecar);
    qml.rootContext()->setContextProperty("BgJobs", &bgJobs);
    qml.rootContext()->setContextProperty("WindowCtl", &windowCtl);
    PortalDialog portal;
    qml.rootContext()->setContextProperty("Portal", &portal);
    SpectrumSource spectrum;
    qml.rootContext()->setContextProperty("Spectrum", &spectrum);
    qml.rootContext()->setContextProperty("AudioDevices", &audioDevices);
    BackgroundItem::setSpectrum(&spectrum);
    qml.rootContext()->setContextProperty("UiActivity", &uiActivity);
    qml.rootContext()->setContextProperty("DragOutcome", &dragOutcome);
    qml.rootContext()->setContextProperty("MELO_HAS_GL", hasGL);
    VisualizerStatus::instance()->setAvailable(visualizerAvailable, vizReason);
    qml.rootContext()->setContextProperty("VisualizerStatus", VisualizerStatus::instance());
    qml.rootContext()->setContextProperty("MELO_LIB_DEBUG",
                                         qEnvironmentVariableIsSet("MELO_LIB_DEBUG"));
    qml.rootContext()->setContextProperty("MELO_SMOKE_HOME", smoke && qEnvironmentVariableIsSet("MELO_SMOKE_HOME"));
    qml.rootContext()->setContextProperty("MELO_FOCUS_DEBUG",
        qEnvironmentVariableIsSet("MELO_FOCUS_DEBUG"));
    qml.rootContext()->setContextProperty("MELO_BAR_DEBUG",
        qEnvironmentVariableIsSet("MELO_BAR_DEBUG"));
    qml.rootContext()->setContextProperty("MELO_GEOM_DEBUG",
        qEnvironmentVariableIsSet("MELO_GEOM_DEBUG"));
    qml.rootContext()->setContextProperty("MELO_INK_DEBUG",
                                          qEnvironmentVariableIsSet("MELO_INK_DEBUG"));
    qml.rootContext()->setContextProperty("NodeSetup", &nodeSetup);
    qml.rootContext()->setContextProperty("Updater", &updater);
    qml.rootContext()->setContextProperty("ConfigImport", &configImport);
    qml.rootContext()->setContextProperty("PreviewImport", &previewImport);
#ifndef Q_OS_WIN
    qml.rootContext()->setContextProperty("AppMenu", &appMenu);
#else
    qml.rootContext()->setContextProperty("AppMenu", QVariant::fromValue<QObject*>(nullptr));
#endif
    qml.rootContext()->setContextProperty("MELO_MISSING_GST", missingGst.join(", "));
    {
        QString hint;
#ifndef Q_OS_WIN
        QFile osr(QStringLiteral("/etc/os-release"));
        if (osr.open(QIODevice::ReadOnly)) {
            const QString os = QString::fromUtf8(osr.readAll());
            auto idHas = [&os](const char* k) {
                return os.contains(QLatin1String(k), Qt::CaseInsensitive);
            };
            if (idHas("arch") || idHas("manjaro") || idHas("endeavour"))
                hint = QStringLiteral("sudo pacman -S gst-plugins-base gst-plugins-good gst-plugins-bad");
            else if (idHas("debian") || idHas("ubuntu") || idHas("mint") || idHas("pop"))
                hint = QStringLiteral("sudo apt install gstreamer1.0-plugins-base gstreamer1.0-plugins-good gstreamer1.0-plugins-bad");
            else if (idHas("fedora") || idHas("nobara"))
                hint = QStringLiteral("sudo dnf install gstreamer1-plugins-base gstreamer1-plugins-good gstreamer1-plugins-bad-free");
            else if (idHas("opensuse") || idHas("suse"))
                hint = QStringLiteral("sudo zypper install gstreamer-plugins-base gstreamer-plugins-good gstreamer-plugins-bad");
        }
#endif
        qml.rootContext()->setContextProperty("MELO_GST_HINT", hint);
    }
    qml.rootContext()->setContextProperty("PluginWindows", nullptr);
    qml.rootContext()->setContextProperty("PluginUi", nullptr);
    qml.rootContext()->setContextProperty("PluginThemeFeed", new MeloUiThemeFeed(&qml));

    QString qmlDir = meloQmlDir();
    static MeloNamFactory meloNamFactory;
    qml.setNetworkAccessManagerFactory(&meloNamFactory);
    auto* thumbs = new ThumbImageProvider(meloConfigDir() + QStringLiteral("/httpcache"));
    thumbs->setSigner(&pictureSigner);
    qml.addImageProvider(QString::fromLatin1(ThumbImageProvider::kProviderId), thumbs);
    qml.rootContext()->setContextProperty("PictureSigner", &pictureSigner);
    qml.rootContext()->setContextProperty("ThumbCache", new ThumbCache(thumbs, &qml));
    qml.addImageProvider(QString::fromLatin1(PreviewStore::kProviderId), new PreviewImageProvider(&previewStore));
    qml.addImageProvider(QString::fromLatin1(AnimatedImages::kProviderId), new AnimatedImageProvider(&animatedImages));
#ifdef MELO_EXTRA_STARTUP
    meloExtraStartup(qml, qmlDir, engine);
#endif
    themeStore.addBundledThemes(qmlDir + QStringLiteral("/themes"));
    previewStore.setQmlDir(qmlDir);
    themeStore.setTileHooks([&previewStore](const QString& id) { return previewStore.tileOf(id); },
                            [&previewStore](const QString& id, const QString& key, const QByteArray& png) {
                                previewStore.adopt(id, key, png);
                            });
    PreviewBaker previewBaker(&qml, QUrl::fromLocalFile(qmlDir + "/components/appearance/ThemePreview.qml"),
                              &themeStore, &previewStore);
    qml.rootContext()->setContextProperty("PreviewBaker", &previewBaker);
    settings.loadLocal();
    const bool compactAtStart = memoryLeverOn(settings, QStringLiteral("memoryCompact"));
    qml.rootContext()->setContextProperty("MemoryCompactAtStart", compactAtStart);
#ifdef __GLIBC__
    if (!qEnvironmentVariableIsSet("GLIBC_TUNABLES") && compactAtStart) {
        mallopt(M_MMAP_THRESHOLD, 128 * 1024);
        mallopt(M_ARENA_MAX, 2);
    }
#endif
#ifdef Q_OS_WIN
    if (!smoke) {
        auto syncUpdates = [&settings, &updater] {
            updater.setSkipped(settings.uiGet(QStringLiteral("updateSkipped"), QString()).toString());
            updater.setLaterUntil(settings.uiGet(QStringLiteral("updateLaterUntil"), 0).toLongLong());
            updater.setEnabled(settings.uiGet(QStringLiteral("checkUpdates"), true).toBool());
        };
        syncUpdates();
        QObject::connect(&settings, &SettingsStore::changed, &updater, syncUpdates);
        QObject::connect(&updater, &ReleaseCheck::remember, &settings,
                         [&settings](const QString& k, const QVariant& v) { settings.uiSet(k, v); });
    }
#else
    if (updater.supported()) {
        auto syncUpdates = [&settings, &updater] {
            updater.setSkipped(settings.uiGet(QStringLiteral("updateSkipped"), QString()).toString());
            updater.setLaterUntil(settings.uiGet(QStringLiteral("updateLaterUntil"), 0).toLongLong());
            updater.setEnabled(settings.uiGet(QStringLiteral("checkUpdates"), true).toBool());
        };
        syncUpdates();
        QObject::connect(&settings, &SettingsStore::changed, &updater, syncUpdates);
        QObject::connect(&updater, &AppImageUpdater::remember, &settings,
                         [&settings](const QString& k, const QVariant& v) { settings.uiSet(k, v); });
    }
#endif
    {
        const QString worn = themeStore.activeId();
        const QString note = smoke ? QString() : SafeStart::apply(themeStore, meloConfigDir(), safeTheme);
        if (!note.isEmpty()) std::fprintf(stderr, "[theme] %s did not start: wearing Modern\n", qPrintable(worn));
        qml.rootContext()->setContextProperty("SafeStartNote", note);
    }
    themeStore.loadWornFont();
    splashLog("melo", QStringLiteral("loading the UI"));
    qml.load(QUrl::fromLocalFile(qmlDir + "/Main.qml"));
    splashLog("melo", QStringLiteral("UI loaded"));
    if (auto* win = qobject_cast<QQuickWindow*>(qml.rootObjects().value(0))) {
        if (!qEnvironmentVariableIsSet("QSG_ATLAS_WIDTH") && !qEnvironmentVariableIsSet("QSG_ATLAS_HEIGHT")) {
            const quint32 cap = compactAtStart ? 1024 : 2048;
            const qreal dpr = win->screen() ? win->screen()->devicePixelRatio() : 1.0;
            const auto side = [&](int logical) {
                const quint32 px = quint32(qMax(2, qCeil(logical * dpr)));
                return QByteArray::number(qMin(cap, qMax(512U, qNextPowerOfTwo(px - 1))));
            };
            qputenv("QSG_ATLAS_WIDTH", side(win->width()));
            qputenv("QSG_ATLAS_HEIGHT", side(win->height()));
            QObject::connect(win, &QQuickWindow::sceneGraphInitialized, &app, [] {
                qputenv("QSG_ATLAS_WIDTH", "1024");
                qputenv("QSG_ATLAS_HEIGHT", "1024");
            }, Qt::SingleShotConnection);
        }
    }
    const auto playStartupSound = [&] {
        if (smoke || soundEarly) return;
        const bool theirs = settings.uiGet(QString::fromLatin1(SplashChoice::kSoundKey)).toString() != QLatin1String("melo");
        const QVariant theirSound = themeStore.settings().value(QStringLiteral("startSound"));
        QByteArray bytes = theirs ? StartupSound::themeSound(theirSound) : QByteArray();
        QString name = StartupSound::themeSoundName(theirSound);
        if (bytes.isEmpty()) {
            QFile f(QStringLiteral(":/melo/sounds/startup.mp3"));
            if (!f.open(QIODevice::ReadOnly)) return;
            bytes = f.readAll();
            name = QStringLiteral("startup.mp3");
        } else {
            std::fprintf(stderr, "[%9.1f] [audio] startup sound: the theme's\n", meloLogMs());
        }
        startupSound.start(settings.uiGet(QString::fromLatin1(StartupSound::kSettingKey)), bytes,
                           engine.makeOutputSink(audioDevices.createPlayingSink()), engine.masterGain(), name);
    };
    SplashSync splashSync(&themeStore, &settings, meloConfigDir(),
                          [&app](const QString& still, std::function<void(bool)> done) {
        auto* p = new QProcess(&app);
        QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
        env.insert(QStringLiteral("QT_QUICK_BACKEND"), QStringLiteral("rhi"));
        env.insert(QStringLiteral("QSG_RHI_BACKEND"), QStringLiteral("opengl"));
        env.insert(QStringLiteral("MELO_CONFIG_DIR"), meloConfigDir());
        p->setProcessEnvironment(env);
        p->setStandardOutputFile(QProcess::nullDevice());
        if (qEnvironmentVariableIsSet("MELO_SPLASH_LOG")) p->setProcessChannelMode(QProcess::ForwardedErrorChannel);
        else p->setStandardErrorFile(QProcess::nullDevice());
        QObject::connect(p, &QProcess::finished, &app, [p, done](int code, QProcess::ExitStatus st) {
            if (code != 0) std::fprintf(stderr, "[splash] still render exited %d\n", code);
            p->deleteLater();
            done(st == QProcess::NormalExit && code == 0);
        });
        p->start(selfLaunchPath(QCoreApplication::applicationFilePath(), qEnvironmentVariable("SHARUN_DIR")),
                 {QStringLiteral("--splash"), QStringLiteral("--still=") + still});
    });
    if (!smoke) QTimer::singleShot(2000, &app, [&splashSync] { splashSync.sync(); });
    if (auto* win = qobject_cast<QQuickWindow*>(qml.rootObjects().value(0))) {
        auto* shown = new QMetaObject::Connection;
        auto* poll = new QTimer(&app);
        poll->setInterval(50);
        auto drawnReady = std::make_shared<bool>(false);
        auto tryClose = [win, &splash, shown, poll, drawnReady, &playStartupSound, smoke, soundEarly, &startupSound](bool frame) {
            const bool ready = win->property("ready").toBool();
            if (frame && ready) *drawnReady = true;
            if (!ready || win->property("restoringMini").toBool()) return;
            const bool mini = win->property("miniPlayer").toBool();
            if (!*drawnReady && !mini) return;
            splash.close(mini ? QStringLiteral("mini player up") : QStringLiteral("window drawn"),
                         mini ? WId(0) : win->winId());
            if (!smoke) SafeStart::drawn(meloConfigDir());
            if (soundEarly) startupSound.go();
            if (*shown) playStartupSound();
            QObject::disconnect(*shown);
            poll->stop();
            poll->deleteLater();
        };
        QObject::connect(win, &QQuickWindow::frameSwapped, &app, [] {
            splashLog("melo", QStringLiteral("main window: first frame"));
        }, Qt::SingleShotConnection);
        QObject::connect(win, &QQuickWindow::frameSwapped, &app, [&themeStore, &uiActivity, &playerState, &sidecar] {
            themeStore.fillLooks([&uiActivity, &playerState, &sidecar] {
                return uiActivity.idle() && !playerState.loading() && !playerState.hasVideo() && sidecar.requestsInFlight() == 0;
            });
        }, Qt::SingleShotConnection);
        if (soundEarly)
            QObject::connect(win, &QQuickWindow::beforeRendering, &app, [&startupSound] { startupSound.go(); },
                             static_cast<Qt::ConnectionType>(Qt::DirectConnection | Qt::SingleShotConnection));
        *shown = QObject::connect(win, &QQuickWindow::frameSwapped, &app, [tryClose] { tryClose(true); });
        QObject::connect(poll, &QTimer::timeout, &app, [tryClose] { tryClose(false); });
        poll->start();
    } else {
        splash.close(QStringLiteral("no window"));
    }
    if (qml.rootObjects().isEmpty()) {
        std::fprintf(stderr, "[melo] failed to load Main.qml\n");
        QQmlComponent probe(&qml, QUrl::fromLocalFile(qmlDir + "/Main.qml"));
        for (const QQmlError &e : probe.errors())
            std::fprintf(stderr, "[melo]   %s\n", qPrintable(e.toString()));
#ifdef Q_OS_WIN
        if (!smoke) MessageBoxW(nullptr,
                    L"melo failed to load its UI (melo-qml folder missing beside melo.exe?)",
                    L"melo", MB_ICONERROR);
#endif
        return 1;
    }

    std::fprintf(stderr, "[melo] ui ready\n");
#ifndef Q_OS_WIN
    QTimer::singleShot(UpdateRollback::kReadyMs, &updater, [&updater] { updater.markStarted(); });
#endif
#ifdef Q_OS_WIN
    StallWatch stallWatch;
#endif
#ifdef MELO_DEV_SWITCHES
    const bool lazyWarm = qEnvironmentVariableIsSet("MELO_LAZY_WARM");
#else
    const bool lazyWarm = false;
#endif
    if (!lazyWarm) QTimer::singleShot(2000, &engine, [&engine] {
        std::vector<std::string> codecs;
        for (const QString& c : engine.videoCodecs()) codecs.push_back(c.toStdString());
        VideoDeck::warmDecoders(codecs);
    });
    if (smoke) {
        const bool home = qEnvironmentVariableIsSet("MELO_SMOKE_HOME");
        auto owed = std::make_shared<int>(0);
        auto floorPassed = std::make_shared<bool>(false);
        auto quitIfDone = [owed, floorPassed] {
            if (*floorPassed && *owed == 0) QGuiApplication::quit();
        };
        auto settle = [owed, quitIfDone] { --*owed; quitIfDone(); };
        QTimer::singleShot(home ? 120000 : 4000, &app, [home, floorPassed, quitIfDone] {
            if (home) { std::fprintf(stderr, "[home] neither loaded nor failed in 120 s\n"); QGuiApplication::quit(); }
            *floorPassed = true;
            quitIfDone();
        });
        if (!sidecar.ready()) {
            ++*owed;
            auto waiting = std::make_shared<bool>(true);
            QObject::connect(&sidecar, &SidecarService::readyChanged, &app, [&sidecar, waiting, settle] {
                if (!*waiting || !sidecar.ready()) return;
                *waiting = false;
                settle();
            });
            QTimer::singleShot(30000, &app, [waiting, settle] {
                if (!*waiting) return;
                *waiting = false;
                std::fprintf(stderr, "[melo] smoke: sidecar not ready in 30 s\n");
                settle();
            });
        }
#ifdef MELO_HAVE_QUICK_PRIVATE
        if (auto* w = qobject_cast<QQuickWindow*>(qml.rootObjects().first())) {
            ++*owed;
            reportStackingPatch(w, settle);
        }
#endif
    }

#ifndef Q_OS_WIN
    MprisService mpris(&coordinator, &playerState, &pictureSigner);
    if (auto* w = qobject_cast<QWindow*>(qml.rootObjects().first()))
        mpris.setWindow(w);
    QObject::connect(&mpris, &MprisService::openUriRequested, qml.rootObjects().first(),
                     [root = qml.rootObjects().first()](const QString& uri) {
                         QMetaObject::invokeMethod(root, "openExternalUri", Qt::QueuedConnection,
                                                   Q_ARG(QVariant, uri));
                     });
#else
    SmtcService smtc(&coordinator, &playerState);
    smtc.setWindow(qobject_cast<QWindow*>(qml.rootObjects().first()));
#endif
    {
        QStringList opens;
        for (const QString& a : QCoreApplication::arguments().mid(1))
            if (!a.startsWith(QStringLiteral("--"))) opens << a;
        if (!opens.isEmpty()) {
            QObject* root = qml.rootObjects().first();
            QTimer::singleShot(0, root, [root, opens] {
                for (const QString& a : opens)
                    QMetaObject::invokeMethod(root, "openExternalUri", Qt::QueuedConnection,
                        Q_ARG(QVariant, QUrl::fromUserInput(a, QDir::currentPath(),
                                                            QUrl::AssumeLocalFile).toString()));
            });
        }
    }

    QObject* qmlRoot = qml.rootObjects().first();
    QWindow* mainWindow = qobject_cast<QWindow*>(qmlRoot);
    instanceServer.onRaise = [w = QPointer<QWindow>(mainWindow), &bgJobs](const QByteArray& token) {
        bgJobs.reattach();
        meloRaiseWindow(w, token);
    };
    instanceServer.onOpen = [qmlRoot](const QString& url) {
        QMetaObject::invokeMethod(qmlRoot, "openExternalUri", Qt::QueuedConnection, Q_ARG(QVariant, url));
    };
    struct UiPluginStack {
        std::unique_ptr<MeloUi> bridge;
        std::unique_ptr<PluginUiHost> host;
        std::unique_ptr<PluginWindowHost> windows;
        QString id;
        QByteArray builtFrom;
    };
    std::vector<UiPluginStack> uiPlugins;
    std::unique_ptr<PluginWindowsHub> uiHub;
    std::unique_ptr<PluginUiHub> pluginUiHub;
    QJsonArray pluginList;
    bool pluginListAsked = false;

    interceptMap.setPluginInvoker([&](const QString& pluginId, const QString& action) {
        return pluginUiHub && pluginUiHub->invokeIntercept(pluginId, action);
    });

    auto rebuildInterceptOccupancy = [&] {
        interceptMap.clearOccupants();
        for (const QJsonValue& v : pluginList) {
            const QJsonObject p = v.toObject();
            if (!p.value("enabled").toBool()) continue;
            const QJsonArray acts = p.value("grants").toObject().value("intercept").toArray();
            const QString id = p.value("id").toString();
            if (id.isEmpty()) continue;
            for (const QJsonValue& a : acts) {
                const QString act = a.toString();
                if (!act.isEmpty())
                    interceptMap.setOccupant(act, id);
            }
        }
    };

    struct LiveSlot { const char* id; QPointer<QObject> item; QPointer<PluginUiHost> host; QString qml; };
    std::vector<LiveSlot> liveSlots{{"visualizer", {}, {}, {}}, {"queuePanel", {}, {}, {}}};
    auto rebuildSlotContent = [&] {
        for (LiveSlot& live : liveSlots) {
            const QString slot = QString::fromLatin1(live.id);
            const QString qml = slotMap.qmlFor(slot);
            const QString owner = slotMap.occupant(slot);
            PluginUiHost* host = nullptr;
            for (const UiPluginStack& st : uiPlugins)
                if (st.id == owner) { host = st.host.get(); break; }
            if (live.item && live.host == host && live.qml == qml) continue;
            if (live.item) { delete live.item.data(); live.item = nullptr; }
            live.host = nullptr;
            live.qml.clear();
            if (qml.isEmpty() || !host) continue;
            auto* gate = qmlRoot->findChild<QQuickItem*>(
                QStringLiteral("meloSlot:") + slot);
            if (!gate) continue;
            live.item = host->createSlotContent(qml, gate);
            if (!live.item) {
                std::fprintf(stderr, "[melo] plugin %s: slot %s failed: %s\n",
                             owner.toUtf8().constData(), live.id,
                             host->errorString().toUtf8().constData());
                continue;
            }
            live.host = host;
            live.qml = qml;
            QMetaObject::invokeMethod(gate, "fit");
        }
    };
    QObject::connect(&slotMap, &SlotMap::changed, qmlRoot, [&] { rebuildSlotContent(); });

    auto rebuildSlotOffers = [&] {
        QHash<QString, QHash<QString, QString>> offers;
        for (const QJsonValue& v : pluginList) {
            const QJsonObject p = v.toObject();
            if (!p.value("enabled").toBool()) continue;
            if (!p.value("grants").toObject().value("ui").toBool()) continue;
            const QString id = p.value("id").toString();
            const QString dir = p.value("dir").toString();
            const QJsonObject decl = p.value("ui").toObject().value("slots").toObject();
            if (id.isEmpty() || dir.isEmpty() || decl.isEmpty()) continue;
            QHash<QString, QString> bySlot;
            for (auto it = decl.constBegin(); it != decl.constEnd(); ++it) {
                const QString rel = it.value().toString();
                if (!rel.isEmpty()) bySlot.insert(it.key(), QDir(dir).filePath(rel));
            }
            if (!bySlot.isEmpty()) offers.insert(id, bySlot);
        }
        slotMap.setOffers(offers);
        rebuildSlotContent();
    };

    auto rebuildBarButtons = [&] {
        QVariantList out;
        for (const QJsonValue& v : pluginList) {
            const QJsonObject p = v.toObject();
            if (!p.value("enabled").toBool()) continue;
            if (!p.value("grants").toObject().value("ui").toBool()) continue;
            const QString id = p.value("id").toString();
            const QString dir = p.value("dir").toString();
            if (id.isEmpty() || dir.isEmpty()) continue;
            for (const QJsonValue& bv : p.value("ui").toObject().value("buttons").toArray()) {
                const QJsonObject b = bv.toObject();
                const QString icon = b.value("icon").toString();
                out << QVariantMap{
                    {QStringLiteral("pluginId"), id},
                    {QStringLiteral("id"),       b.value("id").toString()},
                    {QStringLiteral("bar"),      b.value("bar").toString()},
                    {QStringLiteral("label"),    b.value("label").toString()},
                    {QStringLiteral("command"),  id + QLatin1Char('.')
                                                 + b.value("command").toString()},
                    {QStringLiteral("icon"),     icon.isEmpty()
                                                 ? QString()
                                                 : QUrl::fromLocalFile(
                                                       QDir(dir).filePath(icon)).toString()}};
            }
        }
        barButtons.setButtons(out);
        QVariantList fills;
        for (const QJsonValue& v : pluginList) {
            const QJsonObject p = v.toObject();
            if (!p.value("enabled").toBool()) continue;
            if (!p.value("grants").toObject().value("ui").toBool()) continue;
            const QString id = p.value("id").toString();
            const QString dir = p.value("dir").toString();
            if (id.isEmpty() || dir.isEmpty()) continue;
            for (const QJsonValue& fv : p.value("ui").toObject().value("fills").toArray()) {
                const QJsonObject f = fv.toObject();
                fills << QVariantMap{
                    {QStringLiteral("kind"),    id + QLatin1Char('.') + f.value("id").toString()},
                    {QStringLiteral("name"),    f.value("name").toString()},
                    {QStringLiteral("colours"), f.value("colours").toInt(1)},
                    {QStringLiteral("base"),    f.value("base").toBool(f.value("colours").toInt(1) >= 1)},
                    {QStringLiteral("palette"), f.value("palette").toBool(f.value("colours").toInt(1) >= 2)},
                    {QStringLiteral("shaped"),  f.value("shaped").toBool(false)},
                    {QStringLiteral("shader"),  QUrl::fromLocalFile(
                                                    QDir(dir).filePath(f.value("shader").toString())).toString()}};
            }
        }
        pluginFills.setFills(fills);
    };

    auto rebuildUiPlugins = [&]() -> bool {
        const auto sigOf = [](const QJsonObject& p) {
            return QJsonDocument(QJsonObject{
                {"dir",      p.value("dir")},
                {"entryQml", p.value("entryQml")},
                {"ui",       p.value("ui")},
                {"settings", p.value("settings")},
            }).toJson(QJsonDocument::Compact);
        };
        std::vector<QJsonObject> wanted;
        for (const QJsonValue& v : std::as_const(pluginList)) {
            const QJsonObject p = v.toObject();
            if (!p.value("enabled").toBool()) continue;
            if (!p.value("error").isNull()) continue;
            if (!p.value("ui").isObject()) continue;
            if (!p.value("grants").toObject().value("ui").toBool()) continue;
            if (p.value("entryQml").toString().isEmpty()) continue;
            wanted.push_back(p);
        }
        bool same = wanted.size() == uiPlugins.size();
        for (size_t i = 0; same && i < wanted.size(); ++i)
            same = wanted[i].value("id").toString() == uiPlugins[i].id
                   && sigOf(wanted[i]) == uiPlugins[i].builtFrom;
        if (same) {
            rebuildInterceptOccupancy();
            rebuildSlotOffers();
            rebuildBarButtons();
            return false;
        }

        qml.rootContext()->setContextProperty("PluginWindows", nullptr);
        qml.rootContext()->setContextProperty("PluginUi", nullptr);
        uiHub.reset();
        pluginUiHub.reset();
        uiPlugins.clear();
        QMetaObject::invokeMethod(qmlRoot, "setShellHidden", Q_ARG(QVariant, false));
        if (wanted.empty()) {
            commandMap.setPluginInvoker([](const QString&, const QString&) { return false; });
            interceptMap.setPluginInvoker([](const QString&, const QString&) { return false; });
            QMetaObject::invokeMethod(qmlRoot, "syncPluginMini");
            rebuildInterceptOccupancy();
            rebuildSlotOffers();
            rebuildBarButtons();
            return true;
        }
        uiHub = std::make_unique<PluginWindowsHub>();
        pluginUiHub = std::make_unique<PluginUiHub>();
        commandMap.setPluginInvoker([&](const QString& pluginId, const QString& id) {
            return pluginUiHub && pluginUiHub->invokeCommand(pluginId, id);
        });
        interceptMap.setPluginInvoker([&](const QString& pluginId, const QString& action) {
            return pluginUiHub && pluginUiHub->invokeIntercept(pluginId, action);
        });

        for (const QJsonObject& pick : wanted) {
            const QString id = pick.value("id").toString();
            const QString dir = pick.value("dir").toString();
            UiPluginStack stack;
            stack.id = id;
            stack.builtFrom = sigOf(pick);
            stack.bridge = std::make_unique<MeloUi>(id, dir, &playerState, &coordinator,
                                                    &sidecar, &queueModel,
                                                    &suggestionsModel, &spectrum);
            MeloUi* bridge = stack.bridge.get();
            bridge->setOnServer([&pictureSigner](const QString& url) { return pictureSigner.signs(url); });
            bridge->setSettingsSchema(pick.value("settings").toArray());
            if (auto* s = bridge->settingsObj()) s->refresh();
            stack.host = std::make_unique<PluginUiHost>(id, dir, bridge);
            PluginUiHost* host = stack.host.get();
            if (auto* a = bridge->archivesObj()) host->installArchiveProvider(a->resolver());
            host->setSettingsRefresher([b = QPointer<MeloUi>(bridge)] {
                if (b) if (auto* s = b->settingsObj()) s->refresh();
            });
            if (!host->load(pick.value("entryQml").toString())) {
                std::fprintf(stderr, "[melo] plugin %s: entry qml failed: %s\n",
                             id.toUtf8().constData(), host->errorString().toUtf8().constData());
                uiPlugins.push_back(std::move(stack));
                continue;
            }
            pluginUiHub->add(id, host);
            QObject::connect(bridge->appObj(), &MeloUiApp::pluginSettingsRequested, qmlRoot,
                             [qmlRoot, id] { meloOpenPluginSettings(qmlRoot, id); });
            stack.windows = std::make_unique<PluginWindowHost>(host, bridge, mainWindow,
                                                               &windowCtl, &spectrum);
            stack.windows->setBackingFactory([&qml, &qmlDir](const QString& kind) -> QQuickItem* {
                QQmlComponent c(&qml, QUrl::fromLocalFile(qmlDir + "/components/PluginBacking.qml"));
                QObject* o = c.create(qml.rootContext());
                auto* item = qobject_cast<QQuickItem*>(o);
                if (!item) {
                    std::fprintf(stderr, "[melo] plugin backing: %s\n", qPrintable(c.errorString()));
                    delete o;
                    return nullptr;
                }
                item->setProperty("kind", kind);
                return item;
            });
            QObject::connect(bridge->appObj(), &MeloUiApp::scaleRequested, stack.windows.get(),
                             &PluginWindowHost::setScale);
            QObject::connect(bridge->appObj(), &MeloUiApp::exitMiniModeRequested,
                             stack.windows.get(), &PluginWindowHost::dismissWindows);
            QObject::connect(bridge->appObj(), &MeloUiApp::exitMiniModeRequested, qmlRoot,
                             [qmlRoot] {
                QMetaObject::invokeMethod(qmlRoot, "setShellHidden", Q_ARG(QVariant, false));
            });
            QObject::connect(bridge->appObj(), &MeloUiApp::alwaysUpRequested,
                             stack.windows.get(), &PluginWindowHost::setAlwaysUp);
            QObject::connect(bridge->appObj(), &MeloUiApp::shellHiddenRequested, qmlRoot,
                             [qmlRoot](bool hidden) {
                QMetaObject::invokeMethod(qmlRoot, "setShellHidden", Q_ARG(QVariant, hidden));
            });
            const QJsonObject uiBlock = pick.value("ui").toObject();
            if (uiBlock.value("windows").toArray().isEmpty()) {
                stack.windows.reset();
                uiPlugins.push_back(std::move(stack));
                continue;
            }
            if (!stack.windows->build(uiBlock)) {
                std::fprintf(stderr, "[melo] plugin %s: windows failed: %s\n",
                             id.toUtf8().constData(),
                             stack.windows->errorString().toUtf8().constData());
                stack.windows.reset();
                uiPlugins.push_back(std::move(stack));
                continue;
            }
            stack.windows->setActive(true, true);
            uiHub->add(stack.windows.get());
            uiPlugins.push_back(std::move(stack));
        }
        if (!uiHub->isEmpty())
            qml.rootContext()->setContextProperty("PluginWindows", uiHub.get());
        if (!pluginUiHub->isEmpty())
            qml.rootContext()->setContextProperty("PluginUi", pluginUiHub.get());
        QMetaObject::invokeMethod(qmlRoot, "syncPluginMini");
        rebuildInterceptOccupancy();
        rebuildSlotOffers();
        rebuildBarButtons();
        return true;
    };

    auto refreshPluginSettings = [&] {
        for (const UiPluginStack& stack : uiPlugins)
            if (stack.bridge)
                if (auto* s = stack.bridge->settingsObj()) s->refresh();
    };

    QObject::connect(&sidecar, &SidecarService::pluginsChanged, &app,
                     [&](const QJsonArray& plugins) {
        pluginList = plugins;
        QHash<QString, QString> sourceNames;
        for (const QJsonValue& v : plugins) {
            const QJsonObject po = v.toObject();
            const QString pid = po.value("id").toString();
            const QString pname = po.value("name").toString();
            const QJsonArray caps = po.value("capabilities").toArray();
            bool hasSourceCap = false;
            for (const QJsonValue& cv : caps)
                if (cv.toString() == QLatin1String("source")) { hasSourceCap = true; break; }
            if (hasSourceCap && !pid.isEmpty() && !pname.isEmpty())
                sourceNames.insert(pid, pname);
            for (const QJsonValue& s : po.value("sources").toArray()) {
                const QJsonObject so = s.toObject();
                sourceNames.insert(so.value("id").toString(), so.value("name").toString());
            }
        }
        playerState.setSourceNames(sourceNames);
        if (!rebuildUiPlugins()) refreshPluginSettings();
    });
    QObject::connect(&sidecar, &SidecarService::pluginSettingsChanged, &app,
                     [&](const QString& id) {
        if (pluginUiHub) pluginUiHub->refreshSettings(id);
    });
    auto maybeAskForPlugins = [&] {
        if (pluginListAsked || !sidecar.ready()) return;
        pluginListAsked = true;
        sidecar.listPlugins();
    };
    QObject::connect(&sidecar, &SidecarService::readyChanged, &app, [&] {
        if (!sidecar.ready()) return;
        refreshPluginSettings();
        maybeAskForPlugins();
    });
    QObject::connect(&settings, &SettingsStore::loadedChanged, &app, maybeAskForPlugins);
    QObject::connect(&playerState, &PlayerState::isPlayingChanged, &subscriptions,
                     [&] { subscriptions.setPlaying(playerState.isPlaying()); });
    QObject::connect(&sidecar, &SidecarService::readyChanged, &subscriptions,
                     [&] { if (sidecar.ready()) subscriptions.setPlaying(playerState.isPlaying()); });
    QObject::connect(&settings, &SettingsStore::changed, &app, [&] {
        maybeAskForPlugins();
        rebuildUiPlugins();
    });

    for (QWindow* w : QGuiApplication::allWindows())
        if (auto* qw = qobject_cast<QQuickWindow*>(w)) if (!qw->property("frameClockWatched").toBool()) { qw->setProperty("frameClockWatched", true); frameClock->watch(qw); }
    const int rc = app.exec();
    for (QWindow* w : QGuiApplication::allWindows()) w->hide();
    engine.stop();
    QCoreApplication::processEvents(QEventLoop::ExcludeUserInputEvents);
    std::fprintf(stderr, "[%9.1f] [melo] quit: windows hidden, sound stopped\n", meloLogMs());
    if (smoke) {
        const int n = g_smokeQmlErrors.load();
        std::fprintf(stderr, "[melo] smoke: %d QML diagnostic(s)\n", n);
        LogFile::stopTee();
        warmUpExit.code = n == 0 ? rc : 3;
        return warmUpExit.code;
    }
    if (configImport.relaunchPending()) ConfigImport::relaunch();
#ifndef Q_OS_WIN
    if (!updater.relaunchPending()) updater.markStarted();
    if (updater.relaunchPending()) updater.relaunch();
    else updater.applyAtQuit();
#endif
    LogFile::stopTee();
    warmUpExit.code = rc;
    return rc;

}
