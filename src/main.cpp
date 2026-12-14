// SPDX-License-Identifier: GPL-3.0-or-later
#include <QGuiApplication>
#include <QProcess>
#include <QFontDatabase>
#include <QLocale>
#include <QElapsedTimer>
#include "media/ThumbImageProvider.h"
#include <QQmlApplicationEngine>
#include <QStandardPaths>
#include <QQmlNetworkAccessManagerFactory>
#include <QNetworkDiskCache>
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
#include "core/paths.h"
#include "core/BundledFonts.h"
#include <QLockFile>
#include <string>
#include <atomic>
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
// UTF-16: qputenv's local-8-bit value mangles non-ANSI paths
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
// NVIDIA's explicit-sync EGL leaks sync_file fds when a window that has drawn is resized
// (NVIDIA bug 5556719); at the soft limit of 1024 the Wayland connection breaks.
static void raiseFdLimit() {
    struct rlimit rl {};
    if (getrlimit(RLIMIT_NOFILE, &rl) != 0 || rl.rlim_cur >= rl.rlim_max) return;
    rl.rlim_cur = rl.rlim_max;
    setrlimit(RLIMIT_NOFILE, &rl);
}
// SIGTERM and SIGINT end in a normal quit, so the destructors run: they unload
// melo's KWin scripts and remove their files. A second signal ends melo at once.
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
#include "LibavRanks.h"
#include "SidecarService.h"
#include "StableQmlDir.h"
#include "Splash.h"
#include "SplashSync.h"
#include "SingleInstance.h"
#include "LogClock.h"
#include "NodeBootstrap.h"
#include "PlayerState.h"
#include "QueueModel.h"
#include "SuggestionsModel.h"
#include "SettingsStore.h"
#include "ThemeStore.h"
#include "PickBridge.h"
#include "PreviewBaker.h"
#include "PreviewStore.h"
#include "AnimatedImages.h"
#include "AnimationClock.h"
#include "QuietTexture.h"
#include "DepthPlane.h"
#include "LibraryStore.h"
#include "SubscriptionStore.h"
#include "PlaybackCoordinator.h"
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
#include "BarButtons.h"
#include "PluginFills.h"
#include "PortalDialog.h"
#include "LogFile.h"
#include "ContextMenuGuard.h"
#include "PopupSizeGuard.h"
#include "UiActivity.h"
#include "DragOutcome.h"
#ifndef Q_OS_WIN
#include "AppImageUpdater.h"
#include "MeloBuild.h"
#include "DesktopEntry.h"
#else
#include "ReleaseCheck.h"
#endif
#include <memory>
#ifdef Q_OS_LINUX
#include "MemoryReclaimer.h"
#endif
#include <utility>
#include <vector>
#include <algorithm>

// --smoke counts QML diagnostics itself rather than leaving CI to grep a log.
// It has to: on a systemd distro Qt's default handler sends qWarning to the
// JOURNAL when stderr is not a TTY, so a pipe gets nothing and a grep over it
// reports a clean start for a window full of ReferenceErrors.
static std::atomic<int> g_smokeQmlErrors{0};
static QtMessageHandler g_prevHandler = nullptr;
static void smokeMessageHandler(QtMsgType type, const QMessageLogContext& ctx, const QString& msg) {
    if (type == QtWarningMsg || type == QtCriticalMsg || type == QtFatalMsg) {
        // A QML runtime error always names its ".qml:" file; the substrings
        // catch the engine's type and import errors, which name no file.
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

// A disk cache for QML's network fetches. The engine's default manager has no
// cache and Qt's pixmap cache holds about one 720x404 cover, so scrolling back
// over a feed re-fetched every thumbnail: 459 repeat loads of 228 URLs in one pass.
class MeloNamFactory : public QQmlNetworkAccessManagerFactory {
public:
    QNetworkAccessManager* create(QObject* parent) override {
        auto* nam = new QNetworkAccessManager(parent);
        auto* cache = new QNetworkDiskCache(nam);
        cache->setCacheDirectory(meloConfigDir() + QStringLiteral("/httpcache"));
        cache->setMaximumCacheSize(512LL * 1024 * 1024);
        nam->setCache(cache);
        return nam;
    }
};

// Qt re-walks the window's item tree after every polish to re-stack child
// windows (updateChildWindowStackingOrder, unguarded in Qt 6.10.3), and
// setVisible() re-arms it, so a scrolling view pays for it every frame.
// Suppressing it: 12.8 -> 4.6 late frames per 10k px on a 21k-item window.
// Skipped only while the window has no child QWindow, checked every frame.
//
// The suppressor re-polishes from beforeSynchronizing, so polishItems()'s LIFO
// drain reaches it just before the flag is tested. Opt-in (MELO_NO_STACK_WALK=1):
// forcing a polish pass every frame makes interactive resize jitter. The fix
// is QTBUG-134949 / Gerrit 736359, patched into the static release build.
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
    // polish() without its maybeUpdate(). A frame request per polish keeps every
    // window rendering during an interactive resize, where resizeFreeze allows
    // only configure frames; the main window's configures then land late and
    // ~11% commit a previous-size buffer, which the fractional-scale viewport
    // stretches. Gating on the resized window does not help: the other windows
    // ask for the frames.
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
        // children() is a const reference -- no allocation on a per-frame path
        for (QObject* child : w->children())
            if (qobject_cast<QWindow*>(child)) return;   // something to stack; leave Qt alone
        QQuickWindowPrivate::get(w)->needsChildWindowStackingOrderUpdate = false;
    }
};

// The stacking-walk patch, by behaviour: with no window containers, a z change arms
// Qt's whole-tree walk only in an unpatched qtdeclarative. --smoke prints the answer.
static void reportStackingPatch(QQuickWindow* w) {
    auto* parent = new QQuickItem(w->contentItem());
    auto* a = new QQuickItem(parent);
    new QQuickItem(parent);
    // after a frame: an item still dirty from being added is not re-reported to the window
    QTimer::singleShot(1000, w, [w, parent, a] {
        auto* wp = QQuickWindowPrivate::get(w);
        const char* state = "unknown (no frame since the probe was added)";
        if (QQuickItemPrivate::get(parent)->dirtyAttributes == 0) {
            const bool was = wp->needsChildWindowStackingOrderUpdate;
            wp->needsChildWindowStackingOrderUpdate = false;
            a->setZ(1);
            const bool armed = wp->needsChildWindowStackingOrderUpdate;
            wp->needsChildWindowStackingOrderUpdate = was || armed;
            state = armed ? "missing" : "applied";
        }
        std::fprintf(stderr, "[melo] qt stacking patch: %s\n", state);
        delete parent;
    });
}
#endif

// The frame clock. QQuickWindow::frameSwapped is the last signal of a
// rendered frame and is emitted on the render thread; QML wants it on the
// GUI thread, so every window's is relayed here with a queued connection
// and re-emitted as one signal with the window's title.
class FrameClock : public QObject {
    Q_OBJECT
public:
    using QObject::QObject;
    void watch(QQuickWindow* w) {
        // guarded: the window can be destroyed with a relayed frame still queued
        QObject::connect(w, &QQuickWindow::frameSwapped, this, [this, p = QPointer<QQuickWindow>(w)] {
            if (p) emit swapped(p->title());
        }, Qt::QueuedConnection);
        // Before sync, so a shader uniform written here lands in this frame
        // (from frameSwapped it paints one frame stale). Direct: under the basic
        // render loop this is the GUI thread, and a queued call misses the sync.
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
    // A window that is not exposed swaps no frames — hidden, minimised, or
    // not yet mapped — so nothing should wait on one; what asks may start
    // at once instead.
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
// Defined by a source file that only some builds compile. Runs just before
// Main.qml loads, and may point qmlDir somewhere else.
void meloExtraStartup(QQmlApplicationEngine& qml, QString& qmlDir, AudioEngine& audio);
#endif

// QML dir: $MELO_QML_DIR, else melo-qml beside the executable, else the
// MELO_DEV_QML_DIR compiled in, which is the build machine's path and wrong
// for a packaged melo. Needs the app object: the splash and the window call it.
static QString meloQmlDir() {
    QString qmlDir = qEnvironmentVariable("MELO_QML_DIR");
    if (!qmlDir.isEmpty()) return qmlDir;
    // "melo-qml": windeployqt fills appdir/qml with Qt's own QML modules, and
    // copying into it would nest melo's UI at qml/qml/
    const QString local = meloAppDir() + "/melo-qml";
    qmlDir = QFileInfo::exists(local + "/Main.qml") ? local
                                                    : QStringLiteral(MELO_DEV_QML_DIR);
    const QString appDir = qEnvironmentVariable("APPDIR");
    if (qEnvironmentVariableIsSet("APPIMAGE") && !appDir.isEmpty()
            && qmlDir.startsWith(appDir + '/')) {
        const QString cache = QStandardPaths::writableLocation(QStandardPaths::CacheLocation);
        // once: the cache of earlier AppImages, an entry per mount path (1 GB+)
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
// melo.exe (src/exe_win.cpp) calls this with melo.dll's folder
extern "C" __declspec(dllexport) int meloMain(const wchar_t* appDir) {
    meloDllDir() = QDir::fromNativeSeparators(QString::fromWCharArray(appDir));
#ifdef _MSC_VER
    // melo.exe's static CRT leaves this DLL's __argv unset; Qt compares argv against it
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
#ifdef Q_OS_WIN
    bool wantWinGL = false;
    // Packaged layout (portable zip / installer): GStreamer plugins and gio
    // TLS modules ship in app\ beside melo.dll. Both env vars must be set before
    // gst_init, before QCoreApplication exists, so the Win32 API gives the exe
    // dir.
    {
        wchar_t exePath[MAX_PATH];
        GetModuleFileNameW(nullptr, exePath, MAX_PATH);
        const QString exeDir = QFileInfo(QString::fromWCharArray(exePath)).absolutePath();
        const bool portable = QFileInfo::exists(exeDir + "/portable");
        wantWinGL = qEnvironmentVariable("MELO_GRAPHICS") == QLatin1String("opengl")
            || QFileInfo::exists(exeDir + QStringLiteral("/opengl-on"));
        // the bundled files: app\ under melo.exe
        const QString appDir = meloDllDir().isEmpty() ? exeDir : meloDllDir();
        // before gst_init, Qt network and the sidecar, which inherits them
        for (const auto& [name, value] : meloOpenSslEnv(appDir))
            setEnvW(reinterpret_cast<const wchar_t*>(name.utf16()), value);

        // settings, library, the GStreamer registry and the log live here:
        // a portable folder under Program Files is not writable
        const QString cfg = meloConfigDirFrom(exeDir);
        QDir().mkpath(cfg);
        QFile probe(cfg + "/.melo-write-test");
        if (!probe.open(QIODevice::WriteOnly)) {
            std::wstring msg = L"melo can't write to " + QDir::toNativeSeparators(cfg).toStdWString();
            if (portable)
                msg += L"\n\nMove the melo folder somewhere you can write to, such as Documents.";
            // --smoke runs unattended: a modal box would hang CI
            if (!smoke) MessageBoxW(nullptr, msg.c_str(), L"melo", MB_ICONERROR);
            return 1;
        }
        probe.close();
        probe.remove();

        // Only the bundled plugins, never a system GStreamer's. The _1_0 names win
        // over the bare ones, so both are set; an empty value deletes a variable on Windows.
        const QString bundledPlugins = appDir + "/gst-plugins";
        if (QDir(bundledPlugins).exists()) {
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
        // libsoup offers only HTTP/1.1, so the bundled nghttp2 1.61.0 is never called (CVE-2026-27135)
        setEnvW(L"SOUP_FORCE_HTTP1", QStringLiteral("1"));

        // Portable writes nothing to %LOCALAPPDATA%: caches go under data\, and Qt's
        // automatic pipeline cache is off (its file goes under data\ once the API is known)
        if (portable) {
            if (!qEnvironmentVariableIsSet("MELO_CACHE_DIR"))
                setEnvW(L"MELO_CACHE_DIR", cfg + "/cache");
            if (!qEnvironmentVariableIsSet("QML_DISK_CACHE_PATH"))
                setEnvW(L"QML_DISK_CACHE_PATH", cfg + "/qmlcache");
            if (!qEnvironmentVariableIsSet("QT_DISABLE_SHADER_DISK_CACHE"))
                qputenv("QT_DISABLE_SHADER_DISK_CACHE", "1");
        }

        // A GUI app's stderr goes nowhere unless the launcher redirected it: then
        // <config>/logs/melo.log, where Linux keeps it and the bug form looks. Rotated,
        // not truncated: a second launch must not wipe the running one's log (the
        // move fails while that one holds it open).
        const HANDLE err = GetStdHandle(STD_ERROR_HANDLE);
        if (err == nullptr || err == INVALID_HANDLE_VALUE) {
            QDir().mkpath(cfg + "/logs");
            const std::wstring log = QDir::toNativeSeparators(cfg + "/logs/melo.log").toStdWString();
            const std::wstring old = log + L".old";
            MoveFileExW(log.c_str(), old.c_str(), MOVEFILE_REPLACE_EXISTING);
            if (_wfreopen(log.c_str(), L"a", stderr)) {
                setvbuf(stderr, nullptr, _IONBF, 0);
                // DLLs writing through the Win32 handle land in the log too
                SetStdHandle(STD_ERROR_HANDLE, reinterpret_cast<HANDLE>(_get_osfhandle(_fileno(stderr))));
            }
        }
        // else Qt writes to the debugger (OutputDebugString) in a GUI app
        if (!qEnvironmentVariableIsSet("QT_FORCE_STDERR_LOGGING"))
            qputenv("QT_FORCE_STDERR_LOGGING", "1");
        installCrashLog();
        meloSetAppIdentity(appDir + "/melo.ico", exeDir + "/melo.exe", portable);
    }
    // Fusion, Qt's default on Linux: Windows' native style rejects melo's custom
    // contentItem/background. An env default, so -style still wins.
    if (qEnvironmentVariableIsEmpty("QT_QUICK_CONTROLS_STYLE"))
        qputenv("QT_QUICK_CONTROLS_STYLE", "Fusion");
#endif

#ifndef Q_OS_WIN
    // projectM renders raw GL under the scenegraph, so force the OpenGL RHI
    // before any QQuickWindow exists. MELO_GRAPHICS=vulkan is an unsupported
    // test switch for the threaded loop off GL (QTBUG-95817 is NVIDIA + Wayland
    // + GL only); the visualizer cannot draw there.
    if (qEnvironmentVariable("MELO_GRAPHICS") == QLatin1String("vulkan"))
        QQuickWindow::setGraphicsApi(QSGRendererInterface::Vulkan);
    else
        QQuickWindow::setGraphicsApi(QSGRendererInterface::OpenGL);
#endif

    // Basic render loop: the threaded loop on Wayland renders frames of the
    // previous size during an interactive resize and content jumps; the basic
    // loop renders on the GUI thread, matching the latest configure.
    if (!qEnvironmentVariableIsSet("QSG_RENDER_LOOP"))
        qputenv("QSG_RENDER_LOOP", "basic");

    QSurfaceFormat fmt;
    fmt.setRenderableType(QSurfaceFormat::OpenGL);
    fmt.setVersion(3, 3);
    fmt.setProfile(QSurfaceFormat::CompatibilityProfile);
    fmt.setAlphaBufferSize(8);   // transparent root for mini mode (fixed-size window)
    QSurfaceFormat::setDefaultFormat(fmt);
    // every window's GL context shares with the visualizer's (VisualizerItem.cpp);
    // skipped on Windows D3D11 so QGuiApplication does not touch the GL driver
#ifdef Q_OS_WIN
    if (wantWinGL) QCoreApplication::setAttribute(Qt::AA_ShareOpenGLContexts);
#else
    QCoreApplication::setAttribute(Qt::AA_ShareOpenGLContexts);
#endif

    QGuiApplication app(argc, argv);
    // destroyed after every object below and before app: a shader warm-up still linking ends the process there
    struct WarmUpExit {
        QGuiApplication& app;
        int code = 0;
        ~WarmUpExit() {
#ifdef MELO_VIDEO_PLANES
            if (videoPlanesWarmDone()) return;
            qDeleteAll(app.findChildren<QProcess*>(Qt::FindDirectChildrenOnly));   // app's own teardown would end them
            videoPlanesExitIfLinking(code);
#endif
        }
    } warmUpExit{app};
    // process-wide, so set once: the largest picture a theme may hold
    QImageReader::setAllocationLimit(int(ThemeAssets::kMaxPictureDecoded >> 20));
    ContextMenuGuard contextMenuGuard;
    app.installEventFilter(&contextMenuGuard);
    PopupSizeGuard popupSizeGuard;
    app.installEventFilter(&popupSizeGuard);
    app.setApplicationName("melo");
    app.setApplicationVersion(QStringLiteral(MELO_VERSION));   // project(VERSION) in CMakeLists.txt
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

    // One instance per config directory: two sidecars writing the same library
    // and settings files means the last writer silently discards the other's
    // changes. Keyed on the dir so a MELO_CONFIG_DIR test instance can run
    // beside a live melo. MELO_ALLOW_SECOND_INSTANCE disables it; the last
    // save still wins.
    const bool allowSecond = qEnvironmentVariableIsSet("MELO_ALLOW_SECOND_INSTANCE");
    QDir().mkpath(meloConfigDir());
    QLockFile instanceLock(meloConfigDir() + QStringLiteral("/melo.lock"));
    instanceLock.setStaleLockTime(0);   // a crashed melo's PID is checked, not timed out
    if (allowSecond) {
        std::fprintf(stderr,
                     "[melo] MELO_ALLOW_SECOND_INSTANCE: the single-instance lock is off. "
                     "Two melos on %s both write the library and the settings, and the last "
                     "save wins.\n", qPrintable(meloConfigDir()));
    }
    // an update's restart starts the new melo before the old one has let go
    const bool updateRelaunch = qEnvironmentVariableIsSet("MELO_UPDATE_RELAUNCH");
    qunsetenv("MELO_UPDATE_RELAUNCH");
    if (!allowSecond && !instanceLock.tryLock(updateRelaunch ? 30000 : 100)) {
        qint64 pid = 0; QString host, appName;
        instanceLock.getLockInfo(&pid, &host, &appName);

        const QString instanceName = meloInstanceName(meloConfigDir());
        bool handled = false;
        // Forward a command or file over the running instance's MPRIS, then exit.
        // The desktop file's Actions and MimeType rely on this.
#ifndef Q_OS_WIN
        const QStringList args = QCoreApplication::arguments().mid(1);
        QDBusInterface player(QStringLiteral("org.mpris.MediaPlayer2.melo"),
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
        // a bare re-launch: the running melo's window comes forward, with the
        // files it was given on Windows (Linux hands them over MPRIS above)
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
        if (!handled && player.isValid()) {   // a melo from before the instance socket
            QDBusInterface root(QStringLiteral("org.mpris.MediaPlayer2.melo"),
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
    // every return from here: a running tee worker at exit is std::terminate
    struct TeeStop { ~TeeStop() { LogFile::stopTee(); } } teeStop;

#ifdef Q_OS_LINUX
    // Without XDG_RUNTIME_DIR (Ubuntu 10.04, su) Mesa makes /tmp/xdg-runtime-mesa-<uid>
    // itself, and melo and its splash racing to make it crashed a cold first start (139).
    // Qt's own fallback, set before the splash so every process shares it.
    if (qEnvironmentVariableIsEmpty("XDG_RUNTIME_DIR")) {
        const QString rt = QStandardPaths::writableLocation(QStandardPaths::RuntimeLocation);
        if (!rt.isEmpty()) {
            qputenv("XDG_RUNTIME_DIR", QFile::encodeName(rt));
            std::fprintf(stderr, "[melo] no XDG_RUNTIME_DIR: using %s\n", qPrintable(rt));
        }
    }
#endif

    // up until the window shows (Splash.h); MELO_NO_SPLASH=1 or Splash Off turns it off
    SplashLauncher splash;
    if (!smoke && gstCheckDir.isEmpty() && !qEnvironmentVariableIsSet("MELO_NO_SPLASH")
            && SplashChoice::read(meloConfigDir()).value(QLatin1String("show")).toString() != QLatin1String("off"))
        splash.start();

    // After the splash: with no registry yet (a first start) this scans every
    // shipped GStreamer plugin (scripts/gst-plugins.txt)
    QElapsedTimer gstTimer;
    gstTimer.start();
    // GStreamer's crash handler calls exit() for a crash on any thread while a plugin
    // loads: a hang or heap corruption instead of a core
    gst_segtrap_set_enabled(FALSE);
    gst_init(&argc, &argv);
#ifdef Q_OS_WIN
    std::fprintf(stderr, "[%9.1f] [audio] gst-libav: %d elements ranked down\n", meloLogMs(),
                 rankDownLibav(gst_registry_get()));
#endif
    if (rankUpLibavOpus(gst_registry_get()))
        std::fprintf(stderr, "[%9.1f] [audio] Opus decodes to float through avdec_opus\n", meloLogMs());
    splashLog("melo", QStringLiteral("gstreamer ready in %1 ms").arg(gstTimer.elapsed()));

    // The startup sound waits at its sink before the main window shows, and plays as
    // that window's first frame renders (StartupSound::go); never under --smoke.
    StartupSound startupSound;
    bool soundEarly = false;
    if (!smoke && gstCheckDir.isEmpty()) {
        const StartupSound::Early early = StartupSound::early(meloConfigDir());
        // nothing to play, or played early; a sink that will not open leaves it to the late path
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

    // Report every element the pipelines need that the system GStreamer lacks:
    // an unbuildable pipeline only logs to stderr and plays nothing.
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
    // AAC: uridecodebin takes whichever decoder exists. faad and fdkaacdec are
    // in each distro's "bad" plugins package, avdec_aac in its libav one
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

    // Fonts melo ships, plus anything the user has dropped in their own fonts
    // folder. The default family is only a default if it is actually there:
    // relying on the system to have Red Hat Display means it renders in
    // whatever the system substitutes on any machine that does not.
    {
        QStringList dirs;
        dirs << meloAppDir() + QStringLiteral("/fonts")
             // ../share/melo/fonts: where `cmake --install` and a distro
             // package put them
             << meloAppDir() + QStringLiteral("/../share/melo/fonts")
             << QStringLiteral(MELO_FONT_DIR)
             << meloConfigDir() + QStringLiteral("/fonts");
        // the other bundled families load when a theme names them
        const int loaded = BundledFonts::loadAtStart(dirs);
        if (loaded) qInfo("[fonts] loaded %d", loaded);
    }
#ifdef Q_OS_WIN
    // CJK titles: Windows' own fallback list makes Qt try every listed family for the
    // script on the GUI thread the first time one appears (a 3 s freeze); name the
    // system's UI fonts for those scripts so the first one matches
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

    // Manual escape hatch (visualizer-off beside the binary, or MELO_NO_VIZ) and
    // pre-probe crash check: an "unknown" marker means the previous run crashed
    // creating an OpenGL context, so do not probe OpenGL again.
    const bool vizOffFile = QFileInfo::exists(QCoreApplication::applicationDirPath() + QStringLiteral("/visualizer-off"));
    const bool vizManualOff = vizOffFile || qEnvironmentVariableIsSet("MELO_NO_VIZ");
    const bool vizUnknownCrash = VisualizerSafe::hasUnknownMarker(meloConfigDir());

    // Probe for real OpenGL 3.3: Qt Quick runs on GL 2.1, and projectM would
    // segfault there. Linux uses it only to gate projectM; Windows also picks
    // GL or Qt's default D3D11 (WARP fallback) from it.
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
                // Query GL driver identity for crash marker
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
    // Windows: Direct3D 11 by default (frameless translucent OpenGL windows on Windows fail on
    // some drivers: QTBUG-33114, QTBUG-43854, QTBUG-136945). An `opengl-on` file beside melo.exe
    // or MELO_GRAPHICS=opengl forces OpenGL (the visualizer draws directly into the scene graph).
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
    // Portable: Qt's pipeline cache in data\cache, one file per graphics API.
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

    // Declared BEFORE the engine: destructs AFTER it (and after the decks it
    // owns spawn their final teardown workers) but BEFORE ~QGuiApplication:
    // the workers' gst frees would race Qt shutdown and corrupt the heap
    // (intermittent exit SIGABRT).
    // A warm-up wedged in the video driver skips the rest of the teardown: settings and
    // the library are saved by now, and nothing may race the driver's exit handlers.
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

    // --- object graph ---
    PcmQueue pcmQueue;
    AudioEngine engine(pcmQueue);
#ifndef MELO_VIDEO_PLANES
    engine.setVideoPlanar(false);   // no planar material in this build: videoconvert makes RGBA
#endif
    VisualizerItem::setPcmQueue(&pcmQueue);
    VideoSurface::setSource(&engine);
    // queued: videoChanged can fire inside videoView(), which the fetch calls
    QObject::connect(&engine, &AudioEngine::videoChanged, &engine,
                     &VideoSurface::notifyTrackChange, Qt::QueuedConnection);
    QObject::connect(&engine, &AudioEngine::seeked, &engine, &VideoSurface::notifySeek);

    SidecarService sidecar;
    PlayerState playerState;
    QueueModel queueModel;
    SuggestionsModel suggestionsModel;
    SettingsStore settings(&sidecar);
#ifndef Q_OS_WIN
    AppImageUpdater updater(smoke ? QString() : AppImageUpdater::runningAppImage());
    DesktopEntry appMenu(smoke ? QString() : AppImageUpdater::runningAppImage());
#else
    ReleaseCheck updater;
#endif
    ThemeStore themeStore(&settings);
    PickBridge pickBridge;   // before the engine, so it outlives every binding reading it
    PreviewStore previewStore(&themeStore);
    AnimatedImages animatedImages;
    AnimationClock animationClock;
    {
        const auto readRate = [&settings, &animationClock] { animationClock.setRate(settings.uiGet("animationRate", 0).toInt()); };
        readRate();
        QObject::connect(&settings, &SettingsStore::changed, &animationClock, readRate);
    }
    // Playback device: the saved choice plays when connected, else the system default
    GstDeviceSource deviceSource;
    AudioDevices audioDevices(&deviceSource, [&engine](GstElement* sink) { return engine.useOutput(sink); });
    bindAudioDeviceSetting(settings, audioDevices);
    LibraryStore library(&sidecar, &settings);
    SubscriptionStore subscriptions(&sidecar);
    PlaybackCoordinator coordinator(&engine, &sidecar, &playerState,
                                    &queueModel, &suggestionsModel, &settings);
    coordinator.setTrackExtras([&library](const QString& id) { return library.albumOf(id); });
    coordinator.setTrackVideo([&library](const QString& id) {
        const LibraryStore::Video v = library.videoFor(id);
        return PlaybackCoordinator::TrackVideo{v.path, v.offsetMs / 1000.0, v.linked, library.audioUrlFor(id)};
    });
    QObject::connect(&library, &LibraryStore::videoSourceChanged, &coordinator, &PlaybackCoordinator::videoSourceChanged);
    // an auto sync's answer is the delay until it is nudged, whether or not its row is still open
    QObject::connect(&coordinator, &PlaybackCoordinator::videoSyncDone, &library,
                     [&library](const QString& id, bool ok, int ms, const QString&) { if (ok) library.setVideoOffset(id, ms); });
    QObject::connect(&library, &LibraryStore::videoOffsetChanged, &engine,
                     [&engine](const QString& id, int ms) { engine.setVideoOffset(id, ms / 1000.0); });
    {   // a video download takes the picture as Now Playing asks for it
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

    // interactive resize -> freeze tick-driven UI updates (see coordinator)
    QObject::connect(&windowCtl, &WindowController::interactiveStarted,
                     &coordinator, [&coordinator] { coordinator.setUiFrozen(true); });
    QObject::connect(&windowCtl, &WindowController::mainGeometry,
                     &coordinator, [&coordinator] { coordinator.setUiFrozen(false); });

    QObject::connect(&sidecar, &SidecarService::rpcFailed,
                     [](const QString& what, const QString& msg) {
        std::fprintf(stderr, "[melo] RPC %s failed: %s\n",
                     what.toUtf8().constData(), msg.toUtf8().constData());
    });
    // lite build, no usable node: fetch the pinned runtime, then retry
    NodeBootstrap nodeSetup;
    QObject::connect(&sidecar, &SidecarService::nodeMissing,
                     &nodeSetup, &NodeBootstrap::download);
    QObject::connect(&nodeSetup, &NodeBootstrap::finished,
                     &sidecar, [&sidecar](bool ok) { if (ok) sidecar.start(); });

#ifdef Q_OS_LINUX
    // before the sidecar, so it is born in melo's own group
    MemoryReclaimer reclaimer(smoke ? QString() : MemoryReclaimer::ensureOwnGroup(),
                              settings, playerState, windowCtl);
#endif
    sidecar.start();

    // qmlRegisterType is process-global, so plugin engines resolve `import Melo
    // 1.0` too. Each type refuses a foreign engine at componentComplete, checked
    // against meloOwnEngine(); see MeloEngineOnly.h.
    // projectM draws in the window's OpenGL where the scene graph is OpenGL, else offscreen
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

    // Application-wide QShortcuts, so keys still work while a plugin window
    // has focus. Declared before the engine so it outlives the QML naming it.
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

    UiActivity uiActivity;   // declared before the engine: bindings read it until teardown
    DragOutcome dragOutcome;
    QQmlApplicationEngine qml;
    // Before the objects declared above go: the engine's windows, and the deletes they
    // post (a Loader's item), which would otherwise wait for the exit handlers.
    struct QmlTeardown {
        QQmlApplicationEngine& qml;
        ~QmlTeardown() {
            qDeleteAll(qml.rootObjects());
            flush();
            // A QML item tree nothing owns (a view's popup left parentless) is found through
            // its window: alive, its bindings run on a dead context when a backend it holds goes.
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
        // a pass runs only the deletes posted before it: nested Loaders take one each
        static void flush() { for (int i = 0; i < 8; ++i) QCoreApplication::sendPostedEvents(nullptr, QEvent::DeferredDelete); }
    } qmlTeardown{qml};
    meloOwnEngine() = &qml;   // the one engine Melo 1.0 types may live in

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
    // every window that exists after load, and any that appears later
    QObject::connect(&app, &QGuiApplication::focusWindowChanged, frameClock, [frameClock](QWindow* w) {
        if (auto* qw = qobject_cast<QQuickWindow*>(w)) if (!qw->property("frameClockWatched").toBool()) { qw->setProperty("frameClockWatched", true); frameClock->watch(qw); }
    });
    // ...and on a window that never takes focus. Attaching only on focus means
    // a measured run made while the desktop is busy elsewhere reports frames=0
    // and zeroes every per-frame statistic, silently — the drag still happens,
    // nothing counts it. A window that is exposed is a window worth watching.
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
    qml.rootContext()->setContextProperty("PlayerState", &playerState);
    qml.rootContext()->setContextProperty("Queue", &queueModel);
    qml.rootContext()->setContextProperty("Suggestions", &suggestionsModel);
    qml.rootContext()->setContextProperty("Settings", &settings);
    qml.rootContext()->setContextProperty("ThemeBackend", &themeStore);
    qml.rootContext()->setContextProperty("PickBridge", &pickBridge);
    qml.rootContext()->setContextProperty("PreviewStore", &previewStore);
    qml.rootContext()->setContextProperty("AnimatedImages", &animatedImages);
    qml.rootContext()->setContextProperty("AnimClock", &animationClock);
    qml.rootContext()->setContextProperty("Library", &library);
    qml.rootContext()->setContextProperty("Subscriptions", &subscriptions);
    qml.rootContext()->setContextProperty("sidecar", &sidecar);
    qml.rootContext()->setContextProperty("WindowCtl", &windowCtl);
    PortalDialog portal;
    qml.rootContext()->setContextProperty("Portal", &portal);
    SpectrumSource spectrum;
    qml.rootContext()->setContextProperty("Spectrum", &spectrum);
    qml.rootContext()->setContextProperty("AudioDevices", &audioDevices);
    BackgroundItem::setSpectrum(&spectrum);
    qml.rootContext()->setContextProperty("UiActivity", &uiActivity);
    qml.rootContext()->setContextProperty("DragOutcome", &dragOutcome);
    // MELO_HAS_GL: false when this machine can't do OpenGL 3.3 (Windows VMs/RDP).
    // The UI runs on D3D11/WARP; shader effects work, but no visualizer.
    qml.rootContext()->setContextProperty("MELO_HAS_GL", hasGL);
    // whether the visualizer runs: OpenGL 3.3, no crash with this driver, no failure since
    VisualizerStatus::instance()->setAvailable(visualizerAvailable, vizReason);
    qml.rootContext()->setContextProperty("VisualizerStatus", VisualizerStatus::instance());
    qml.rootContext()->setContextProperty("MELO_LIB_DEBUG",
                                         qEnvironmentVariableIsSet("MELO_LIB_DEBUG"));
    // MELO_FOCUS_DEBUG=1: trace window-activation state (taskbar-focus bugs)
    qml.rootContext()->setContextProperty("MELO_SMOKE_HOME", smoke && qEnvironmentVariableIsSet("MELO_SMOKE_HOME"));
    qml.rootContext()->setContextProperty("MELO_FOCUS_DEBUG",
        qEnvironmentVariableIsSet("MELO_FOCUS_DEBUG"));
    // MELO_BAR_DEBUG=1: every bar arrangement decision (document, width,
    // variant, crossfade)
    qml.rootContext()->setContextProperty("MELO_BAR_DEBUG",
        qEnvironmentVariableIsSet("MELO_BAR_DEBUG"));
    // MELO_GEOM_DEBUG=1: trace the windows' own geometry changes
    qml.rootContext()->setContextProperty("MELO_GEOM_DEBUG",
        qEnvironmentVariableIsSet("MELO_GEOM_DEBUG"));
    // MELO_INK_DEBUG=1: every ink-bearing label says what it decided
    qml.rootContext()->setContextProperty("MELO_INK_DEBUG",
                                          qEnvironmentVariableIsSet("MELO_INK_DEBUG"));
    qml.rootContext()->setContextProperty("NodeSetup", &nodeSetup);
    qml.rootContext()->setContextProperty("Updater", &updater);   // Windows: ReleaseCheck, check-only
#ifndef Q_OS_WIN
    qml.rootContext()->setContextProperty("AppMenu", &appMenu);
#else
    qml.rootContext()->setContextProperty("AppMenu", QVariant::fromValue<QObject*>(nullptr));
#endif
    // non-empty on lite builds whose system GStreamer lacks pieces
    qml.rootContext()->setContextProperty("MELO_MISSING_GST", missingGst.join(", "));
    // the distro's install command for the missing-plugins bar (lite builds
    // lean on system GStreamer; a bare install has core only)
    {
        QString hint;   // empty: a distro melo has no command for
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
    // Declared BEFORE the load, null, so Main.qml can test them: an identifier
    // that was never a context property is a ReferenceError in a binding, not
    // undefined. Filled in by rebuildUiPlugins() below when at least one plugin
    // holds the `ui` grant; null the rest of the time, which is the default.
    qml.rootContext()->setContextProperty("PluginWindows", nullptr);
    qml.rootContext()->setContextProperty("PluginUi", nullptr);
    // writes MeloUi.theme; melo's engine only, plugin engines never see it
    qml.rootContext()->setContextProperty("PluginThemeFeed", new MeloUiThemeFeed(&qml));

    QString qmlDir = meloQmlDir();
    static MeloNamFactory meloNamFactory;
    qml.setNetworkAccessManagerFactory(&meloNamFactory);
    // Decoded once: see ThumbImageProvider. Inert until QML asks for
    // image://thumb/<url>, so adding it changes nothing on its own.
    auto* thumbs = new ThumbImageProvider(meloConfigDir() + QStringLiteral("/httpcache"));
    qml.addImageProvider(QString::fromLatin1(ThumbImageProvider::kProviderId), thumbs);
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
    // theme preview tiles, baked off screen; after the engine, so it goes first
    PreviewBaker previewBaker(&qml, QUrl::fromLocalFile(qmlDir + "/components/appearance/ThemePreview.qml"),
                              &themeStore, &previewStore);
    qml.rootContext()->setContextProperty("PreviewBaker", &previewBaker);
    // Before the load, so the window is built once, in the saved theme.
    settings.loadLocal();
#ifdef __GLIBC__
    // Memory: Low pins glibc's mmap threshold at 128 KB and caps it at two arenas:
    // 6-15 MB less at rest, 6% more cycles a card while pictures decode
    if (!qEnvironmentVariableIsSet("GLIBC_TUNABLES")
        && settings.uiGet(QStringLiteral("memory"), QStringLiteral("smooth")).toString() == QLatin1String("low")) {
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
        updater.setBuildEpoch(MELO_BUILD_EPOCH);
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
    // a theme that stopped the last start short of its first frame is not worn again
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
    // The driver keeps a copy of each window's texture atlas until the window is destroyed:
    // main's is Qt's own size kept under 2048 px (1024 on Memory Low: 24 MB less), windows
    // set up after main get 1024 px.
    if (auto* win = qobject_cast<QQuickWindow*>(qml.rootObjects().value(0))) {
        if (!qEnvironmentVariableIsSet("QSG_ATLAS_WIDTH") && !qEnvironmentVariableIsSet("QSG_ATLAS_HEIGHT")) {
            const bool low = settings.uiGet(QStringLiteral("memory"), QStringLiteral("smooth")).toString() == QLatin1String("low");
            const quint32 cap = low ? 1024 : 2048;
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
    // Once, as the window first shows, on melo's output at melo's volume, when only the
    // loaded settings and theme can say what plays (StartupSound::early).
    const auto playStartupSound = [&] {
        if (smoke || soundEarly) return;
        // the worn theme's under Theme's, else melo's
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
    // <config>/splash.json follows the worn theme's splash and the Splash setting;
    // a theme look's still renders in a splash process of its own, for the next start
    SplashSync splashSync(&themeStore, &settings, meloConfigDir(),
                          [&app](const QString& still, std::function<void(bool)> done) {
        auto* p = new QProcess(&app);
        QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
        // melo's own platform: it opens no window, and offscreen OpenGL needs an X
        // display (GLX); offscreen, as in tests, Qt Quick needs telling to use the RHI
        env.insert(QStringLiteral("QT_QUICK_BACKEND"), QStringLiteral("rhi"));
        env.insert(QStringLiteral("QSG_RHI_BACKEND"), QStringLiteral("opengl"));
        env.insert(QStringLiteral("MELO_CONFIG_DIR"), meloConfigDir());
        p->setProcessEnvironment(env);
        p->setStandardOutputFile(QProcess::nullDevice());
        // MELO_SPLASH_LOG=1 lets its log through, as the splash's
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
    // once settled: the file is for the next start
    if (!smoke) QTimer::singleShot(2000, &app, [&splashSync] { splashSync.sync(); });
    // the splash goes with the first frame that shows the window's content
    if (auto* win = qobject_cast<QQuickWindow*>(qml.rootObjects().value(0))) {
        auto* shown = new QMetaObject::Connection;
        // main may draw no frame once a restored mini player is up: a timer asks too
        auto* poll = new QTimer(&app);
        poll->setInterval(50);
        // ready can come before any frame (its 500 ms fallback), and a first
        // frame can take seconds (WARP): only a frame drawn while ready counts
        auto drawnReady = std::make_shared<bool>(false);
        // a restored mini player is the window on screen: wait until it is up
        auto tryClose = [win, &splash, shown, poll, drawnReady, &playStartupSound, smoke, soundEarly, &startupSound](bool frame) {
            const bool ready = win->property("ready").toBool();
            if (frame && ready) *drawnReady = true;
            if (!ready || win->property("restoringMini").toBool()) return;
            const bool mini = win->property("miniPlayer").toBool();
            if (!*drawnReady && !mini) return;
            splash.close(mini ? QStringLiteral("mini player up") : QStringLiteral("window drawn"),
                         mini ? WId(0) : win->winId());
            if (!smoke) SafeStart::drawn(meloConfigDir());
            // a restored mini player may be the only window drawn
            if (soundEarly) startupSound.go();
            if (*shown) playStartupSound();
            QObject::disconnect(*shown);
            poll->stop();
            poll->deleteLater();
        };
        QObject::connect(win, &QQuickWindow::frameSwapped, &app, [] {
            splashLog("melo", QStringLiteral("main window: first frame"));
        }, Qt::SingleShotConnection);
        // the picker's theme looks, resolved while nothing is asked of the app
        QObject::connect(win, &QQuickWindow::frameSwapped, &app, [&themeStore, &uiActivity, &playerState, &sidecar] {
            themeStore.fillLooks([&uiActivity, &playerState, &sidecar] {
                return uiActivity.idle() && !playerState.loading() && !playerState.hasVideo() && sidecar.requestsInFlight() == 0;
            });
        }, Qt::SingleShotConnection);
        // the sound starts as the window's first frame begins to render, about 80 ms before it maps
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
        // QQmlApplicationEngine swallows the diagnostics for some load
        // failures (a duplicate signal handler prints nothing at all), so
        // re-compile through QQmlComponent purely to recover the error list
        QQmlComponent probe(&qml, QUrl::fromLocalFile(qmlDir + "/Main.qml"));
        for (const QQmlError &e : probe.errors())
            std::fprintf(stderr, "[melo]   %s\n", qPrintable(e.toString()));
#ifdef Q_OS_WIN
        // GUI-subsystem app: stderr is invisible — surface the fatal visibly
        if (!smoke) MessageBoxW(nullptr,
                    L"melo failed to load its UI (melo-qml folder missing beside melo.exe?)",
                    L"melo", MB_ICONERROR);
#endif
        return 1;
    }

    // The line CI greps for (`melo --smoke`): every QML startup failure fails
    // the root component, and no unit suite instantiates the real root.
    std::fprintf(stderr, "[melo] ui ready\n");
#ifdef Q_OS_WIN
    StallWatch stallWatch;   // "[stall]" lines once the window is up: what froze it, and for how long
#endif
    // the first picture of the session must not wait for the hardware decoder's first open
#ifdef MELO_DEV_SWITCHES
    const bool lazyWarm = qEnvironmentVariableIsSet("MELO_LAZY_WARM");   // skips the warm-up; local builds only
#else
    const bool lazyWarm = false;
#endif
    if (!lazyWarm) QTimer::singleShot(2000, &engine, [&engine] {
        std::vector<std::string> codecs;
        for (const QString& c : engine.videoCodecs()) codecs.push_back(c.toStdString());
        VideoDeck::warmDecoders(codecs);
    });
    if (smoke) {
        // Long enough for deferred loaders and the sidecar handshake to have
        // thrown if they are going to; short enough to be a CI step.
        // MELO_SMOKE_HOME: until Home loads or fails (HomeView quits), at most 120 s
        const bool home = qEnvironmentVariableIsSet("MELO_SMOKE_HOME");
        QTimer::singleShot(home ? 120000 : 4000, &app, [home] {
            if (home) std::fprintf(stderr, "[home] neither loaded nor failed in 120 s\n");
            QGuiApplication::quit();
        });
#ifdef MELO_HAVE_QUICK_PRIVATE
        if (auto* w = qobject_cast<QQuickWindow*>(qml.rootObjects().first())) reportStackingPatch(w);
#endif
    }

    // MPRIS: taskbar hover controls, media keys, KDE Connect (Linux only)
#ifndef Q_OS_WIN
    MprisService mpris(&coordinator, &playerState);
    if (auto* w = qobject_cast<QWindow*>(qml.rootObjects().first()))
        mpris.setWindow(w);
    // A file association, a `melo <path>` from a terminal, or a second launch
    // handing its arguments over — all arrive as MPRIS OpenUri and land here.
    // Queued: OpenUri is delivered on the D-Bus thread.
    QObject::connect(&mpris, &MprisService::openUriRequested, qml.rootObjects().first(),
                     [root = qml.rootObjects().first()](const QString& uri) {
                         QMetaObject::invokeMethod(root, "openExternalUri", Qt::QueuedConnection,
                                                   Q_ARG(QVariant, uri));
                     });
#else
    // media keys and the volume flyout
    SmtcService smtc(&coordinator, &playerState);
    smtc.setWindow(qobject_cast<QWindow*>(qml.rootObjects().first()));
#endif
    // Files given to the FIRST instance on its own command line.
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

    // --- ui plugins ---
    // One stack per plugin holding the `ui` grant; the grant is the whole load
    // key. Compact is first-party (Main.qml builtinMini).
    QObject* qmlRoot = qml.rootObjects().first();
    QWindow* mainWindow = qobject_cast<QWindow*>(qmlRoot);
    instanceServer.onRaise = [w = QPointer<QWindow>(mainWindow)](const QByteArray& token) {
        meloRaiseWindow(w, token);
    };
    instanceServer.onOpen = [qmlRoot](const QString& url) {
        QMetaObject::invokeMethod(qmlRoot, "openExternalUri", Qt::QueuedConnection, Q_ARG(QVariant, url));
    };
    struct UiPluginStack {
        // Destroyed in REVERSE declaration order, which is the order that
        // matters: windows first (plugin items lose their visual parent while
        // their engine is still alive), then the QML host (which destroys the
        // content it owns), then the bridge its context property named.
        std::unique_ptr<MeloUi> bridge;
        std::unique_ptr<PluginUiHost> host;
        std::unique_ptr<PluginWindowHost> windows;
        QString id;
        // What the CURRENT stack was built from. The id alone is not enough: a
        // plugin restart reloads its manifest under the SAME id, and a changed
        // `ui` block or entry qml has to rebuild the windows.
        QByteArray builtFrom;
    };
    std::vector<UiPluginStack> uiPlugins;
    // The two objects QML names, both of them forwarders over the stacks above.
    // Reset with them, and null whenever there are none — Main.qml and the
    // settings window both test for null.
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

    // Puts slot occupants on screen, on a rebuild (the old engine's item is
    // dead) or a binding change. One row per slot melo has a gate for; the
    // rest of the catalog draws nothing. A new slot is a gate in Main.qml and
    // a row here.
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
            // Idempotent: both callers fire on unrelated changes, and re-creating
            // an occupant loses its state. The host is part of the identity: a
            // rebuilt plugin has a new engine even with the same slot and path.
            if (live.item && live.host == host && live.qml == qml) continue;
            if (live.item) { delete live.item.data(); live.item = nullptr; }
            live.host = nullptr;
            live.qml.clear();
            if (qml.isEmpty() || !host) continue;   // builtin, hidden, or not loaded
            auto* gate = qmlRoot->findChild<QQuickItem*>(
                QStringLiteral("meloSlot:") + slot);
            if (!gate) continue;
            // The offer carries an ABSOLUTE path (rebuildSlotOffers joins it
            // onto the plugin dir). QDir::filePath returns an absolute argument
            // unchanged, so the host resolves it the same either way.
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
    // The user's pick in Appearance reaches SlotMap directly from QML, so the
    // binding changing has to be a route into this too — the offers rebuild
    // only covers the plugin list changing.
    QObject::connect(&slotMap, &SlotMap::changed, qmlRoot, [&] { rebuildSlotContent(); });

    // Slot offers need the ui grant, as windows do. Paths are made absolute
    // here because melo's own QML loads them. Binds are untouched: a plugin
    // going away empties its offers and the user's pick survives (SlotMap.h).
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

    // Plugin bar buttons: ui grant required, replaced wholesale like slot
    // offers. The user's hidden set is not touched here; Main.qml restores it.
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
                    // Qualified here, because that is what CommandMap dispatches
                    // and what a keyboard binding to the same command uses — a
                    // button and a shortcut must not be able to diverge.
                    {QStringLiteral("command"),  id + QLatin1Char('.')
                                                 + b.value("command").toString()},
                    // Absolute, and a URL: the Image that draws it is melo's own
                    // QML, which has no plugin dir to resolve against.
                    {QStringLiteral("icon"),     icon.isEmpty()
                                                 ? QString()
                                                 : QUrl::fromLocalFile(
                                                       QDir(dir).filePath(icon)).toString()}};
            }
        }
        barButtons.setButtons(out);
        // the plugins' fills, the same gate: enabled, and ui granted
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

    // Returns true when it actually tore the stacks down and rebuilt them.
    auto rebuildUiPlugins = [&]() -> bool {
        // Everything a stack is built out of, in one comparable value.
        // Deliberately not the whole plugin entry: `state` flips on every
        // restart and rebuilding the windows for that would be a visible
        // flicker for nothing.
        const auto sigOf = [](const QJsonObject& p) {
            return QJsonDocument(QJsonObject{
                {"dir",      p.value("dir")},
                {"entryQml", p.value("entryQml")},
                {"ui",       p.value("ui")},
                // The schema is MeloUi.archives' allowlist, so a changed `file`
                // field must rebuild. Values reload via MeloUiSettings::changed.
                {"settings", p.value("settings")},
            }).toJson(QJsonDocument::Compact);
        };
        // List order, which is the sidecar's stable order: the comparison below
        // is positional, and so is window stacking.
        std::vector<QJsonObject> wanted;
        for (const QJsonValue& v : std::as_const(pluginList)) {
            const QJsonObject p = v.toObject();
            // The whole predicate: an ungranted plugin's QML is never
            // instantiated. Skipped plugins are not errors here.
            if (!p.value("enabled").toBool()) continue;
            if (!p.value("error").isNull()) continue;
            if (!p.value("ui").isObject()) continue;
            if (!p.value("grants").toObject().value("ui").toBool()) continue;
            if (p.value("entryQml").toString().isEmpty()) continue;
            wanted.push_back(p);
        }
        // A plugins/changed usually changes nothing melo builds from (a plugin
        // process restarted), and tearing every granted plugin's windows down
        // for one is a visible flicker across all of them.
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
        // Hubs before stacks: they hold pointers into them, and the context
        // properties above are already off the QML side.
        uiHub.reset();
        pluginUiHub.reset();
        uiPlugins.clear();
        // Unhide melo first on every teardown, or windows that no longer exist
        // leave nothing on screen. The plugin asks again once its windows are up.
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
            // BEFORE the settings fetch and before any plugin QML runs: the
            // schema is the allowlist MeloUi.archives answers get() from, and an
            // empty one means every key is refused.
            bridge->setSettingsSchema(pick.value("settings").toArray());
            if (auto* s = bridge->settingsObj()) s->refresh();
            stack.host = std::make_unique<PluginUiHost>(id, dir, bridge);
            PluginUiHost* host = stack.host.get();
            // On this plugin's engine only, never `qml` (tst_plugincontainment
            // asserts it); one per plugin, or every decoded skin would be one
            // image:// url from every other plugin.
            if (auto* a = bridge->archivesObj()) host->installArchiveProvider(a->resolver());
            // Settings-page writes have to be pushed to the live plugin;
            // nothing else would. QPointer, because plugin QML can reach
            // refreshSettings() and the bridge is not guaranteed to still be
            // there when it does.
            host->setSettingsRefresher([b = QPointer<MeloUi>(bridge)] {
                if (b) if (auto* s = b->settingsObj()) s->refresh();
            });
            if (!host->load(pick.value("entryQml").toString())) {
                std::fprintf(stderr, "[melo] plugin %s: entry qml failed: %s\n",
                             id.toUtf8().constData(), host->errorString().toUtf8().constData());
                // Kept in the vector anyway: this is the record the comparison
                // above remembers the attempt by, so a plugins/changed that
                // changed nothing does not retry a broken plugin — and does not
                // tear every working plugin's windows down to do it.
                uiPlugins.push_back(std::move(stack));
                continue;
            }
            // melo's own settings window drives `action` fields through this,
            // keyed by id: with two granted plugins, a single `pluginId` on the
            // hub would send plugin A's Run button into plugin B's entry.qml.
            pluginUiHub->add(id, host);
            QObject::connect(bridge->appObj(), &MeloUiApp::pluginSettingsRequested, qmlRoot,
                             [qmlRoot, id] { meloOpenPluginSettings(qmlRoot, id); });
            // A plugin's windows get the FFT whatever melo's background is set
            // to; the host follows window visibility and releases on teardown.
            stack.windows = std::make_unique<PluginWindowHost>(host, bridge, mainWindow,
                                                               &windowCtl, &spectrum);
            // `"backing"`: melo's own Surface, made in melo's engine (Theme, opacities,
            // glass) and hung under the plugin's root by the host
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
            // A skin's close/eject button asks to be dismissed, not to switch
            // melo's presentation — compact is first-party (MeloUi.h). melo's
            // own window is NOT raised here: dismissing a plugin the user put
            // in front of another application must not also steal that focus.
            QObject::connect(bridge->appObj(), &MeloUiApp::exitMiniModeRequested,
                             stack.windows.get(), &PluginWindowHost::dismissWindows);
            // ...and the same button gives melo back, or dismissing a skin that
            // had hidden the shell would leave an empty desktop.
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
            // A slots-only (or buttons-only) plugin has no windows, and that
            // is a declaration melo accepts — see validateUi. Building a window
            // host for it would fail on an empty `windows` array and report it
            // as a broken plugin.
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
                stack.windows.reset();   // no half-built windows on screen
                uiPlugins.push_back(std::move(stack));
                continue;
            }
            // Active in full mode, which is where these windows live: the
            // manifest's `initial` decides which of them are shown, and nothing
            // else would tell them to follow it.
            stack.windows->setActive(true, true);
            uiHub->add(stack.windows.get());
            uiPlugins.push_back(std::move(stack));
        }
        // Named only when there is something behind them: a hub that answers
        // for nothing would make Main.qml's `PluginWindows` non-null and push an
        // empty entry list into its KWin call.
        if (!uiHub->isEmpty())
            qml.rootContext()->setContextProperty("PluginWindows", uiHub.get());
        if (!pluginUiHub->isEmpty())
            qml.rootContext()->setContextProperty("PluginUi", pluginUiHub.get());
        // Restate the folded opacity so the KWin call covers the windows that
        // just appeared. It must not HIDE them: compact is first-party, so
        // syncPluginMini does not gate plugin windows on mini mode.
        QMetaObject::invokeMethod(qmlRoot, "syncPluginMini");
        rebuildInterceptOccupancy();
        rebuildSlotOffers();
        rebuildBarButtons();
        return true;
    };

    // A successful first fetch clears the bridge's retry flag, so a sidecar or
    // plugin restart would leave a stale bag; re-fetch here, where both show.
    auto refreshPluginSettings = [&] {
        for (const UiPluginStack& stack : uiPlugins)
            if (stack.bridge)
                if (auto* s = stack.bridge->settingsObj()) s->refresh();
    };

    QObject::connect(&sidecar, &SidecarService::pluginsChanged, &app,
                     [&](const QJsonArray& plugins) {
        pluginList = plugins;
        // source id -> display name, so a plugin playback failure names its source
        QHash<QString, QString> sourceNames;
        for (const QJsonValue& v : plugins)
            for (const QJsonValue& s : v.toObject().value("sources").toArray()) {
                const QJsonObject so = s.toObject();
                sourceNames.insert(so.value("id").toString(), so.value("name").toString());
            }
        playerState.setSourceNames(sourceNames);
        // A rebuild constructs fresh bridges, which fetch settings themselves.
        // Only the no-op path needs this: a plugin restart that changed nothing
        // melo builds from (which is what a plugins/changed usually is) can
        // still have changed its settings SCHEMA, and nothing else would re-read it.
        if (!rebuildUiPlugins()) refreshPluginSettings();
    });
    // One plugin's stored settings changed on the sidecar (a plugin writing its
    // own via melo.settings.set): re-fetch just that plugin's bag, so a QML
    // binding on MeloUi.settings.values updates without a reload. The plugin's
    // own QML writes go through plugins/setSetting, which does not emit this, so
    // there is no echo back onto an in-flight optimistic write.
    QObject::connect(&sidecar, &SidecarService::pluginSettingsChanged, &app,
                     [&](const QString& id) {
        if (pluginUiHub) pluginUiHub->refreshSettings(id);
    });
    // Nothing else in melo asks for the plugin list at startup (the settings
    // window does it on open), so a plugin granted `ui` in a previous session
    // would never load. Ask once, unconditionally: the grant lives in the LIST,
    // so there is no setting melo could read first to decide whether to bother.
    auto maybeAskForPlugins = [&] {
        if (pluginListAsked || !sidecar.ready()) return;
        pluginListAsked = true;
        sidecar.listPlugins();
    };
    QObject::connect(&sidecar, &SidecarService::readyChanged, &app, [&] {
        if (!sidecar.ready()) return;
        refreshPluginSettings();
        // The ask is gated on sidecar.ready(), so it has to be re-tried from
        // here: settings-loaded is the other route in and it is not guaranteed
        // to arrive after this one.
        maybeAskForPlugins();
    });
    QObject::connect(&settings, &SettingsStore::loadedChanged, &app, maybeAskForPlugins);
    // the sidecar's background id lookups wait while something plays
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
    // quit looks instant: the windows and the sound go before any teardown wait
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
    // a verified update Restart was not pressed for: the next launch is the new version
#ifndef Q_OS_WIN
    if (updater.relaunchPending()) updater.relaunch();
    else updater.applyAtQuit();
#endif
    LogFile::stopTee();
    warmUpExit.code = rc;
    return rc;

}
