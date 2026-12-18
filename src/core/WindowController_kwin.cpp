#include "WindowController.h"
#include "MiniFollow.h"
#include "../plugins/PluginJsGuard.h"
#include "HostEnv.h"
#include <QProcess>
#include "PinMode.h"
#include "WindowMask.h"
#include "NextFrame.h"

#include <QCoreApplication>
#include <QDBusConnection>
#include <QDBusConnectionInterface>
#include <QDBusMessage>
#include <QDBusReply>
#include <QDBusServiceWatcher>
#include <QDBusPendingCallWatcher>
#include <QDBusPendingReply>
#include <QJSValue>
#include <QPointer>
#include <QRegularExpression>
#include <QSet>
#include <QTimer>
#include <QElapsedTimer>
#include <cmath>
#include <algorithm>
#include <deque>
#include <map>
#include <set>
#include <functional>
#include <QDesktopServices>
#include <QUrl>
#include <QFile>
#include <QFileInfo>
#include <QDir>
#include <cerrno>
#include <signal.h>
#include <QClipboard>
#include <QCursor>
#include <QMouseEvent>
#include <QGuiApplication>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QQuickWindow>
#include <QOpenGLContext>
#include <memory>
#include <QRegion>
#include <QScreen>
#include <QStandardPaths>
#include <cstdio>
#if defined(MELO_NATIVE_BLUR) && QT_CONFIG(wayland)
#include <qpa/qplatformwindow_p.h>
#endif

namespace {

constexpr int kKWinTimeoutMs = 3000;

struct PendingLoad {
    QDBusPendingCallWatcher* watcher = nullptr;
    QDBusPendingCallWatcher* numbers = nullptr;
    std::function<void(int id, const QString& error)> loaded;
    bool handled = false;
};
std::deque<PendingLoad*>& pendingLoads() { static std::deque<PendingLoad*> q; return q; }
void setTakenIds(const QString& xml);

void handleLoads(PendingLoad* upTo) {
    auto& q = pendingLoads();
    while (!q.empty()) {
        PendingLoad* p = q.front();
        q.pop_front();
        p->watcher->waitForFinished();
        const QDBusPendingReply<int> r = *p->watcher;
        if (p->numbers) {
            p->numbers->waitForFinished();
            const QDBusPendingReply<QString> in = *p->numbers;
            if (in.isValid()) setTakenIds(in.value());
            p->numbers->deleteLater();
        }
        p->handled = true;
        p->loaded(r.isValid() ? r.value() : -1, r.isValid() ? QString() : r.error().message());
        p->watcher->deleteLater();
        const bool last = p == upTo;
        delete p;
        if (last) return;
    }
}

QDBusMessage kwinMessage(const QString& path, const QString& iface, const QString& method,
                         const QVariantList& args) {
    QDBusMessage m = QDBusMessage::createMethodCall(QStringLiteral("org.kde.KWin"), path, iface, method);
    m.setArguments(args);
    return m;
}

bool firstTime(const QString& what) {
    static QSet<QString> seen;
    if (seen.contains(what)) return false;
    seen.insert(what);
    return true;
}

QString kwinScriptDir() {
    static QString dir;
    if (!dir.isEmpty()) return dir;
    const QDBusMessage m = QDBusMessage::createMethodCall(QStringLiteral("org.freedesktop.DBus"),
        QStringLiteral("/org/freedesktop/DBus"), QStringLiteral("org.freedesktop.DBus"), QStringLiteral("GetId"));
    const QDBusReply<QString> r = QDBusConnection::sessionBus().call(m, QDBus::Block, 500);
    const QString tmp = QStandardPaths::writableLocation(QStandardPaths::TempLocation);
    if (!r.isValid() || r.value().isEmpty()) return dir = tmp;
    const QString d = tmp + QStringLiteral("/melo-kwin-") + r.value();
    if (!QDir().mkpath(d)) return dir = tmp;
    QFile::setPermissions(d, QFileDevice::ReadOwner | QFileDevice::WriteOwner | QFileDevice::ExeOwner);
    return dir = d;
}

struct PendingReply {
    QDBusPendingCallWatcher* watcher = nullptr;
    std::function<void(const QString& error)> done;
};
std::deque<PendingReply*>& pendingReplies() { static std::deque<PendingReply*> q; return q; }

void handleReply(PendingReply* p) {
    auto& q = pendingReplies();
    const auto it = std::find(q.begin(), q.end(), p);
    if (it == q.end()) return;
    q.erase(it);
    p->watcher->deleteLater();
    const QString error = p->watcher->isError() ? p->watcher->error().message() : QString();
    const auto done = std::move(p->done);
    delete p;
    done(error);
}

void sendKWinChecked(const QDBusMessage& m, QObject* ctx, std::function<void(const QString& error)> done) {
    const QDBusPendingCall call = QDBusConnection::sessionBus().asyncCall(m, kKWinTimeoutMs);
    if (!done) return;
    auto* p = new PendingReply;
    p->watcher = new QDBusPendingCallWatcher(call, qApp);
    const QPointer<QObject> guard(ctx);
    p->done = [guard, ctx, done](const QString& error) { if (!ctx || guard) done(error); };
    pendingReplies().push_back(p);
    QObject::connect(p->watcher, &QDBusPendingCallWatcher::finished, p->watcher, [p] { handleReply(p); });
}

void sendKWin(const QDBusMessage& m, QObject* ctx = nullptr, std::function<void()> done = {}) {
    if (!done) { sendKWinChecked(m, ctx, {}); return; }
    sendKWinChecked(m, ctx, [done](const QString&) { done(); });
}

void warnRunFailed(const QString& name, const QString& error) {
    if (error.isEmpty() || !firstTime(QStringLiteral("run ") + error)) return;
    std::fprintf(stderr, "[kwin] run of script %s failed: %s\n", qPrintable(name), qPrintable(error));
}

void finishAll() {
    handleLoads(nullptr);
    while (!pendingReplies().empty()) {
        PendingReply* p = pendingReplies().front();
        p->watcher->waitForFinished();
        handleReply(p);
        handleLoads(nullptr);
    }
}

std::map<QString, int>& ownIds() { static std::map<QString, int> m; return m; }
constexpr int kLoadAttempts = 8;

std::set<int>& takenIds() { static std::set<int> s; return s; }

bool idTaken(int id) {
    if (takenIds().count(id)) return true;
    for (const auto& [name, held] : ownIds()) if (held == id) return true;
    return false;
}

void setTakenIds(const QString& xml) {
    std::set<int> s;
    static const QRegularExpression node(QStringLiteral("<node name=\"Script(\\d+)\""));
    for (auto it = node.globalMatch(xml); it.hasNext();) s.insert(it.next().captured(1).toInt());
    takenIds() = std::move(s);
}

QDBusMessage introspectScripting() {
    return QDBusMessage::createMethodCall(QStringLiteral("org.kde.KWin"), QStringLiteral("/Scripting"),
                                          QStringLiteral("org.freedesktop.DBus.Introspectable"),
                                          QStringLiteral("Introspect"));
}

QString attemptName(const QString& name, int attempt) {
    return attempt == 0 ? name : name + QStringLiteral("-r%1").arg(attempt);
}

QDBusMessage kwinUnloadMessage(const QString& name) {
    return kwinMessage(QStringLiteral("/Scripting"), QStringLiteral("org.kde.kwin.Scripting"),
                       QStringLiteral("unloadScript"), {name});
}

void forgetScript(const QString& name) { ownIds().erase(name); }

void unloadScriptAsync(const QString& name, std::function<void()> done = {});

void loadScriptAsyncTry(const QString& path, const QString& name, int attempt, QStringList duds,
                        std::function<void(int id, const QString& error, const QString& as)> loaded) {
    auto* p = new PendingLoad;
    const QString as = attemptName(name, attempt);
    p->loaded = [path, name, attempt, duds, as, loaded = std::move(loaded)](int id, const QString& error) mutable {
        if (id >= 0 && idTaken(id) && attempt + 1 < kLoadAttempts) {
            if (qEnvironmentVariableIsSet("MELO_GEOM_DEBUG"))
                std::fprintf(stderr, "[kwin] %s got script number %d, which is taken; loading it again\n",
                             qPrintable(as), id);
            duds << as;
            loadScriptAsyncTry(path, name, attempt + 1, duds, std::move(loaded));
            return;
        }
        if (id >= 0) ownIds()[as] = id;
        for (const QString& d : duds) unloadScriptAsync(d);
        loaded(id, error, as);
    };
    p->numbers = new QDBusPendingCallWatcher(QDBusConnection::sessionBus().asyncCall(introspectScripting(), kKWinTimeoutMs), qApp);
    p->watcher = new QDBusPendingCallWatcher(QDBusConnection::sessionBus().asyncCall(
        kwinMessage(QStringLiteral("/Scripting"), QStringLiteral("org.kde.kwin.Scripting"),
                    QStringLiteral("loadScript"), {path, as}), kKWinTimeoutMs), qApp);
    pendingLoads().push_back(p);
    QObject::connect(p->watcher, &QDBusPendingCallWatcher::finished, p->watcher, [p] {
        const auto& q = pendingLoads();
        if (std::find(q.begin(), q.end(), p) != q.end()) handleLoads(p);
    });
}

void unloadScriptAsync(const QString& name, std::function<void()> done) {
    if (name.isEmpty()) return;
    forgetScript(name);
    sendKWin(kwinUnloadMessage(name), nullptr, std::move(done));
}

void loadScriptAsync(const QString& path, const QString& name,
                     std::function<void(int id, const QString& error, const QString& as)> loaded) {
    loadScriptAsyncTry(path, name, 0, {}, std::move(loaded));
}

class KWinObject {
public:
    KWinObject(QString path, QString iface)
        : path_(std::move(path)), iface_(std::move(iface)) {}

    template <typename... Args>
    QDBusMessage call(const QString& method, Args&&... args) const {
        finishAll();
        QDBusMessage m = QDBusMessage::createMethodCall(
            QStringLiteral("org.kde.KWin"), path_, iface_, method);
        m.setArguments(QVariantList{arg(std::forward<Args>(args))...});
        return QDBusConnection::sessionBus().call(m, QDBus::Block, kKWinTimeoutMs);
    }

private:
    static QVariant arg(const char* v) { return QVariant(QString::fromUtf8(v)); }
    template <typename T>
    static QVariant arg(T&& v) { return QVariant::fromValue(std::forward<T>(v)); }

    QString path_;
    QString iface_;
};

void unloadScript(const QString& name) {
    if (name.isEmpty()) return;
    forgetScript(name);
    KWinObject(QStringLiteral("/Scripting"), QStringLiteral("org.kde.kwin.Scripting")).call("unloadScript", name);
}

int loadAndRun(const QString& path, QString& name, QString* error = nullptr) {
    const KWinObject scripting(QStringLiteral("/Scripting"), QStringLiteral("org.kde.kwin.Scripting"));
    QStringList duds;
    int id = -1;
    QString as;
    for (int attempt = 0; attempt < kLoadAttempts; ++attempt) {
        as = attemptName(name, attempt);
        finishAll();
        const QDBusReply<QString> in = QDBusConnection::sessionBus().call(introspectScripting(), QDBus::Block, kKWinTimeoutMs);
        if (in.isValid()) setTakenIds(in.value());
        const QDBusReply<int> r = scripting.call("loadScript", path, as);
        id = r.isValid() ? r.value() : -1;
        if (id < 0) {
            if (error) *error = r.isValid() ? QString() : r.error().message();
            break;
        }
        if (!idTaken(id) || attempt + 1 == kLoadAttempts) break;
        if (qEnvironmentVariableIsSet("MELO_GEOM_DEBUG"))
            std::fprintf(stderr, "[kwin] %s got script number %d, which is taken; loading it again\n",
                         qPrintable(as), id);
        duds << as;
    }
    if (id >= 0) {
        ownIds()[as] = id;
        name = as;
        const QDBusMessage r = KWinObject(QStringLiteral("/Scripting/Script%1").arg(id),
                                          QStringLiteral("org.kde.kwin.Script")).call("run");
        if (r.type() == QDBusMessage::ErrorMessage) warnRunFailed(as, r.errorMessage());
    }
    for (const QString& d : duds) unloadScriptAsync(d);
    return id;
}

void unloadDeadMelosScripts(const QString& dir) {
    static const QRegularExpression file(QStringLiteral("^melo-kwin-(?:[a-z]+-)?a?(\\d+)-\\d+\\.js$"));
    const QStringList names = QDir(dir).entryList({QStringLiteral("melo-kwin-*.js")}, QDir::Files);
    int n = 0;
    for (const QString& f : names) {
        const auto m = file.match(f);
        if (!m.hasMatch()) continue;
        const pid_t pid = pid_t(m.captured(1).toLongLong());
        if (pid <= 0 || pid == pid_t(QCoreApplication::applicationPid())) continue;
        if (::kill(pid, 0) == 0 || errno == EPERM) continue;
        const QString base = QFileInfo(f).completeBaseName();
        for (int attempt = 0; attempt < kLoadAttempts; ++attempt)
            sendKWin(kwinUnloadMessage(attemptName(base, attempt)));
        QFile::remove(dir + QLatin1Char('/') + f);
        ++n;
    }
    if (n) std::fprintf(stderr, "[kwin] unloaded the scripts of %d files left by melos that are gone\n", n);
}

}

#ifdef MELO_NATIVE_BLUR
#include "WaylandBlur.h"
#include <qpa/qplatformnativeinterface.h>
#include <qpa/qwindowsysteminterface.h>
#include <wayland-client.h>
#include "xdg-shell-client-protocol.h"
#elif defined(HAVE_KWINDOWSYSTEM)
#include <KWindowEffects>
#endif
#ifdef MELO_X11
#include "X11Effects.h"
#endif
#if defined(MELO_NATIVE_BLUR) || (defined(MELO_X11) && !defined(HAVE_KWINDOWSYSTEM))
#define MELO_OWN_BLUR 1
#endif

void WindowController::initFocusTracking() {
    appActive_ = QGuiApplication::focusWindow() != nullptr;
    QObject::connect(qGuiApp, &QGuiApplication::focusWindowChanged, this,
                     [this](QWindow* w) {
        const bool a = w != nullptr;
        if (a == appActive_) return;
        appActive_ = a;
        emit appActiveChanged();
    });
    if (!dprArmed_) { qGuiApp->installEventFilter(this); dprArmed_ = true; }
}

WindowController::WindowController(QObject* parent) : QObject(parent) {
    initFocusTracking();
    isWayland_ = QGuiApplication::platformName().contains("wayland");
    isX11_ = QGuiApplication::platformName() == QLatin1String("xcb");
#ifdef MELO_X11
    if (isX11_ && qEnvironmentVariableIsSet("MELO_GEOM_DEBUG")) x11InstallSyncTrace();
#endif
    if (isWayland_ || isX11_) {
        auto* bus = QDBusConnection::sessionBus().interface();
        const bool onBus = bus && bus->isServiceRegistered(QStringLiteral("org.kde.KWin"));
        const QString session = qEnvironmentVariable("KDE_SESSION_VERSION");
        bool known = false;
        session.trimmed().toInt(&known);
        QString info;
        if (onBus && !known) {
            const auto msg = QDBusMessage::createMethodCall(QStringLiteral("org.kde.KWin"),
                QStringLiteral("/KWin"), QStringLiteral("org.kde.KWin"), QStringLiteral("supportInformation"));
            const QDBusReply<QString> r = QDBusConnection::sessionBus().call(msg, QDBus::Block, 500);
            if (r.isValid()) info = r.value();
        }
        kwinAvailable_ = kwinScriptingFor(QGuiApplication::platformName(), onBus, session, info);
    }
    canPlaceWindows_ = kwinAvailable_ && qEnvironmentVariable("MELO_NO_PLACEMENT") != QLatin1String("1");
    pinMode_ = pinModeFor(QGuiApplication::platformName(),
                          qEnvironmentVariable("XDG_CURRENT_DESKTOP"), kwinAvailable_,
                          qEnvironmentVariable("MELO_PIN_MODE"));
#ifndef MELO_NATIVE_BLUR
    if (pinMode_ == QLatin1String("menu")) pinMode_ = QStringLiteral("none");
#endif
    std::fprintf(stderr, "[melo] platform: %s, pin: %s, placement: %s\n",
                 qPrintable(QGuiApplication::platformName()), qPrintable(pinMode_),
                 canPlaceWindows_ ? "yes" : "no");
#ifdef MELO_NATIVE_BLUR
    if (auto* wb = WaylandBlur::instance()) {
        lastBlur_ = wb->available();
        lastContrast_ = contrastAvailable();
        connect(wb, &WaylandBlur::availabilityChanged, this, [this] {
            const bool b = blurAvailable(), c = contrastAvailable();
            if (b != lastBlur_) { lastBlur_ = b; emit blurAvailableChanged(); }
            if (c != lastContrast_) { lastContrast_ = c; emit contrastAvailableChanged(); }
        });
    }
#endif
#if defined(MELO_X11) && defined(MELO_OWN_BLUR)
    if (auto* xb = X11Blur::instance()) {
        lastBlur_ = xb->available();
        connect(xb, &X11Blur::availabilityChanged, this, [this] {
            const bool b = blurAvailable();
            if (b != lastBlur_) { lastBlur_ = b; emit blurAvailableChanged(); }
        });
    }
#endif
    if (kwinAvailable_) {
        const KWinObject fx("/Effects", "org.kde.kwin.Effects");
        QDBusReply<QStringList> effects = fx.call("listOfEffects");
        if (effects.isValid() && effects.value().contains(QStringLiteral("contrast")))
            contrastAvailable_ = true;
    }
    geoService_ = QStringLiteral("com.melo.Geometry.instance%1")
                      .arg(QCoreApplication::applicationPid());
    if (!QDBusConnection::sessionBus().registerService(geoService_))
        geoService_ = QDBusConnection::sessionBus().baseService();
    geoReceiver_ = new GeometryReceiver();
    geoReceiver_->setParent(this);
    QDBusConnection::sessionBus().registerObject(
        QStringLiteral("/melo/geometry"), geoReceiver_,
        QDBusConnection::ExportAllSlots);
    connect(geoReceiver_, &GeometryReceiver::reported,
            this, [this](int x, int y, int w, int h, bool cursorInside) {
        if (resizeUnlockedWin_) {
            QWindow* rw = resizeUnlockedWin_.data();
            resizeUnlockedWin_ = nullptr;
            if (noEdgeTilingWins_.contains(rw)) applySizeLock(rw, true);
        }
        emit mainGeometry(x, y, w, h, cursorInside);
    });
    connect(geoReceiver_, &GeometryReceiver::miniReported,
            this, &WindowController::miniPosition);
    connect(geoReceiver_, &GeometryReceiver::userMoved,
            this, [this] { ++moveGeneration_; });
    connect(geoReceiver_, &GeometryReceiver::resizeStarted,
            this, &WindowController::interactiveStarted);
    connect(geoReceiver_, &GeometryReceiver::moveStarted,
            this, &WindowController::interactiveMoveStarted);
    connect(geoReceiver_, &GeometryReceiver::windowReported,
            this, &WindowController::windowGeometry);
    connect(geoReceiver_, &GeometryReceiver::popupCursorReported,
            this, &WindowController::popupCursor);
    connect(geoReceiver_, &GeometryReceiver::popupWindowReported,
            this, &WindowController::popupWindow);
    connect(geoReceiver_, &GeometryReceiver::popupResizeStartReported,
            this, &WindowController::popupResizeStarted);
    connect(geoReceiver_, &GeometryReceiver::popupRoomReported,
            this, &WindowController::popupRoom);
    connect(geoReceiver_, &GeometryReceiver::opacityReported,
            this, &WindowController::opacityReport);
    connect(geoReceiver_, &GeometryReceiver::scriptReported,
            this, &WindowController::scriptReport);
    opacityCheck_ = new QTimer(this);
    opacityCheck_->setSingleShot(true);
    connect(opacityCheck_, &QTimer::timeout, this, &WindowController::checkOpacities);
    if (kwinAvailable_) {
        unloadDeadMelosScripts(kwinScriptDir());
        finishAll();
        auto* kwin = new QDBusServiceWatcher(QStringLiteral("org.kde.KWin"), QDBusConnection::sessionBus(),
                                             QDBusServiceWatcher::WatchForRegistration, this);
        connect(kwin, &QDBusServiceWatcher::serviceRegistered, this, &WindowController::kwinRestarted);
    }
    if (kwinAvailable_) watchPopupWindows(true);
#ifdef MELO_X11
    if (isX11_)
        x11HideUntilDrawn(kwinAvailable_ ? QStringList{QStringLiteral("melo"), QStringLiteral("melo-mini"),
                                                      QStringLiteral("melo-queue"), QStringLiteral("melo-vis"),
                                                      QStringLiteral("melo-video")}
                                         : QStringList{});
    if (isX11_ && !kwinAvailable_)
        x11SkipTaskbar({QStringLiteral("melo-mini"), QStringLiteral("melo-queue"),
                        QStringLiteral("melo-vis"), QStringLiteral("melo-video")});
#endif
}

static QString kwinScriptName(const QString& path) {
    return QFileInfo(path).completeBaseName();
}

static void warnLoadRefused(const QString& name, const QString& error) {
    if (!firstTime(QStringLiteral("load ") + error)) return;
    std::fprintf(stderr, "[melo] KWin refused to load script '%s' (%s) — window placement and "
                         "the mini/full opacity swap will not run\n",
                 name.toUtf8().constData(),
                 error.isEmpty() ? "already loaded under this name" : error.toUtf8().constData());
}

WindowController::~WindowController() {
    finishAll();
    const QStringList kinds = kept_.keys();
    for (const QString& kind : kinds) dropScript(kind);
}

#ifdef MELO_X11
static QRegion heldShape(QQuickWindow* win) {
    return win->property("meloShapeHeld").toBool() ? QRegion() : win->property("meloShape").value<QRegion>();
}
#endif

void WindowController::setInputEnabled(QQuickWindow* win, bool enabled) {
    if (!win) return;
#ifdef MELO_X11
    if (isX11_ && kwinAvailable_) {
        win->setProperty("meloInputOff", false);
        win->setMask(meloWindowMask(heldShape(win)));
        const QRegion none;
        x11SetInputShape(win, enabled ? nullptr : &none);
        return;
    }
#endif
    win->setProperty("meloInputOff", !enabled);
    const QRegion want = enabled ? meloWindowMask(win->property("meloShape").value<QRegion>())
                                 : QRegion(-100, -100, 1, 1);
    applyWindowMask(win, want, isWayland_);
}

bool WindowController::inputClipsDrawing() const {
#ifdef MELO_X11
    if (isX11_ && kwinAvailable_) return false;
#endif
    return QGuiApplication::platformName() == QLatin1String("xcb");
}

void WindowController::setInputRegion(QQuickWindow* win, int x, int y, int w, int h) {
    if (!win) return;
#ifdef MELO_X11
    if (isX11_ && kwinAvailable_) {
        win->setProperty("meloInputOff", false);
        win->setMask(meloWindowMask(heldShape(win)));
        const QRegion r(x, y, w, h);
        x11SetInputShape(win, &r);
        return;
    }
#endif
    win->setProperty("meloInputOff", true);
    applyWindowMask(win, QRegion(x, y, w, h), isWayland_);
}

#if defined(MELO_OWN_BLUR) || defined(HAVE_KWINDOWSYSTEM)
static QRegion roundedRegion(int x, int y, int w, int h, int r) {
    return meloRoundedRegion(QRect(x, y, w, h), r);
}
#endif
#ifdef MELO_OWN_BLUR
void WindowController::setBlurBehind(QQuickWindow* win, bool on) {
    if (!win) return;
    const QRegion shape = win->property("meloShape").value<QRegion>();
#ifdef MELO_NATIVE_BLUR
    if (auto* wb = WaylandBlur::instance()) { wb->setBlur(win, on, shape, true); return; }
#endif
#ifdef MELO_X11
    if (auto* xb = X11Blur::instance()) xb->setBlur(win, on, shape, true);
#endif
}
void WindowController::setBlurRegion(QQuickWindow* win, int x, int y, int w, int h) {
    if (!win) return;
    const QRegion r = roundedRegion(x, y, w, h, blurRadius_);
#ifdef MELO_NATIVE_BLUR
    if (auto* wb = WaylandBlur::instance()) { wb->setBlur(win, true, r); return; }
#endif
#ifdef MELO_X11
    if (auto* xb = X11Blur::instance()) xb->setBlur(win, true, r);
#endif
}
void WindowController::setBackgroundContrast(QQuickWindow* win, bool on,
                                             double contrast, double saturation) {
    setContrastRegion(win, on, contrast, saturation, QRegion());
}
void WindowController::setContrastRegion(QQuickWindow* win, bool on, double contrast, double saturation,
                                         const QRegion& region) {
#ifdef MELO_NATIVE_BLUR
    auto* wb = WaylandBlur::instance();
    if (!wb || !win) return;
    const bool neutral = qFuzzyCompare(contrast, 1.0) && qFuzzyCompare(saturation, 1.0);
    wb->setContrast(win, on && !neutral, contrast, saturation, region);
#else
    Q_UNUSED(win) Q_UNUSED(on) Q_UNUSED(contrast) Q_UNUSED(saturation) Q_UNUSED(region)
#endif
}
bool WindowController::blurAvailable() const {
#ifdef MELO_NATIVE_BLUR
    if (auto* wb = WaylandBlur::instance()) return wb->available();
#endif
#ifdef MELO_X11
    if (auto* xb = X11Blur::instance()) return xb->available();
#endif
    return false;
}
bool WindowController::contrastAvailable() const {
#ifdef MELO_NATIVE_BLUR
    if (auto* wb = WaylandBlur::instance()) return wb->contrastAvailable();
#endif
    return isX11_ ? false : contrastAvailable_;
}
#elif defined(HAVE_KWINDOWSYSTEM)
void WindowController::setBlurBehind(QQuickWindow* win, bool on) {
    if (win) KWindowEffects::enableBlurBehind(win, on);
}
void WindowController::setBlurRegion(QQuickWindow* win, int x, int y, int w, int h) {
    if (win) KWindowEffects::enableBlurBehind(win, true,
                 roundedRegion(x, y, w, h, blurRadius_));
}
void WindowController::setBackgroundContrast(QQuickWindow* win, bool on,
                                             double contrast, double saturation) {
    setContrastRegion(win, on, contrast, saturation, QRegion());
}
void WindowController::setContrastRegion(QQuickWindow* win, bool on, double contrast, double saturation,
                                         const QRegion& region) {
    if (win) KWindowEffects::enableBackgroundContrast(win, on, contrast, 1.0, saturation, region);
}
bool WindowController::blurAvailable() const {
    return KWindowEffects::isEffectAvailable(KWindowEffects::BlurBehind);
}
bool WindowController::contrastAvailable() const {
    return KWindowEffects::isEffectAvailable(KWindowEffects::BackgroundContrast);
}
#else
void WindowController::setBlurBehind(QQuickWindow*, bool) {}
void WindowController::setBlurRegion(QQuickWindow*, int, int, int, int) {}
void WindowController::setBackgroundContrast(QQuickWindow*, bool, double, double) {}
void WindowController::setContrastRegion(QQuickWindow*, bool, double, double, const QRegion&) {}
bool WindowController::blurAvailable() const { return false; }
bool WindowController::contrastAvailable() const { return false; }
#endif

void WindowController::logLine(const QString& text) {
    std::fprintf(stderr, "%s\n", text.toUtf8().constData());
    std::fflush(stderr);
}

void WindowController::allowForeground() {}

void WindowController::activationToken(const QJSValue& then) {
    tokenWaiting_.append(then);
    askNextToken();
}

void WindowController::answerToken(const QJSValue& then, const QString& token) {
    QMetaObject::invokeMethod(this, [then, token] { if (then.isCallable()) then.call({ token }); }, Qt::QueuedConnection);
}

void WindowController::askNextToken() {
    while (!tokenOut_ && !tokenWaiting_.isEmpty()) {
        const QJSValue then = tokenWaiting_.takeFirst();
#if defined(MELO_NATIVE_BLUR) && QT_CONFIG(wayland)
        using QNativeInterface::Private::QWaylandWindow;
        QWindow* focused = QGuiApplication::focusWindow();
        auto* wl = isWayland_ && focused ? focused->nativeInterface<QWaylandWindow>() : nullptr;
        auto* app = qGuiApp->nativeInterface<QNativeInterface::QWaylandApplication>();
        if (wl && app) {
            tokenOut_ = true;
            const int gen = ++tokenGen_;
            auto answered = std::make_shared<bool>(false);
            tokenConn_ = connect(wl, &QWaylandWindow::xdgActivationTokenCreated, this, [this, then, answered](const QString& token) {
                QObject::disconnect(tokenConn_);
                tokenOut_ = false;
                if (!*answered) { *answered = true; answerToken(then, token); }
                QMetaObject::invokeMethod(this, [this] { askNextToken(); }, Qt::QueuedConnection);
            });
            QTimer::singleShot(1000, this, [this, then, answered] {
                if (!*answered) { *answered = true; answerToken(then, QString()); }
            });
            QTimer::singleShot(5000, this, [this, gen] {
                if (gen != tokenGen_ || !tokenOut_) return;
                QObject::disconnect(tokenConn_);
                tokenOut_ = false;
                askNextToken();
            });
            wl->requestXdgActivationToken(app->lastInputSerial());
            continue;
        }
#endif
        answerToken(then, QString());
    }
}

void WindowController::copyToClipboard(const QString& text) {
    if (auto* cb = QGuiApplication::clipboard()) cb->setText(text);
}

void WindowController::openFile(const QString& path) {
    if (meloRefuseFromPlugin("WindowCtl.openFile")) return;
    const QString xdg = QStandardPaths::findExecutable(QStringLiteral("xdg-open"));
    if (!xdg.isEmpty()) {
        QProcess p;
        p.setProgram(xdg);
        p.setArguments({path});
        p.setProcessEnvironment(meloHostEnvironment());
        if (p.startDetached()) return;
    }
    QDesktopServices::openUrl(QUrl::fromLocalFile(path));
}

void WindowController::showFile(const QString& path) {
    if (meloRefuseFromPlugin("WindowCtl.showFile")) return;
    const QUrl folder = QUrl::fromLocalFile(QFileInfo(path).absolutePath());
    auto* bus = QDBusConnection::sessionBus().interface();
    const QString fm = QStringLiteral("org.freedesktop.FileManager1");
    if (!bus || !(bus->isServiceRegistered(fm).value() || bus->activatableServiceNames().value().contains(fm))) {
        QDesktopServices::openUrl(folder);
        return;
    }
    QDBusMessage m = QDBusMessage::createMethodCall(fm, QStringLiteral("/org/freedesktop/FileManager1"), fm,
                                                    QStringLiteral("ShowItems"));
    m << QStringList{QUrl::fromLocalFile(path).toString()} << QString();
    auto* w = new QDBusPendingCallWatcher(QDBusConnection::sessionBus().asyncCall(m, 5000), this);
    connect(w, &QDBusPendingCallWatcher::finished, this, [w, folder] {
        if (w->isError()) QDesktopServices::openUrl(folder);
        w->deleteLater();
    });
}

static bool runKwinScript(const QString& body) {
    static int seq = 0;
    const QString path = kwinScriptDir()
                         + QStringLiteral("/melo-kwin-%1-%2.js")
                               .arg(QCoreApplication::applicationPid()).arg(++seq);
    QFile f(path);
    if (!f.open(QIODevice::WriteOnly | QIODevice::Truncate)) return false;
    f.write(body.toUtf8());
    f.close();

    QString name = kwinScriptName(path), error;
    const bool ok = loadAndRun(path, name, &error) >= 0;
    if (!ok) warnLoadRefused(name, error);
    unloadScript(name);
    QFile::remove(path);
    return ok;
}

static bool runKwinScriptAsync(const QString& body, QObject* ctx = nullptr,
                               std::function<void(bool)> done = {}) {
    static int seq = 0;
    const QString path = kwinScriptDir()
                         + QStringLiteral("/melo-kwin-a%1-%2.js")
                               .arg(QCoreApplication::applicationPid()).arg(++seq);
    QFile f(path);
    if (!f.open(QIODevice::WriteOnly | QIODevice::Truncate)) return false;
    f.write(body.toUtf8());
    f.close();
    const QString name = kwinScriptName(path);
    loadScriptAsync(path, name, [path, ctx, done](int id, const QString& error, const QString& as) {
        const auto unload = [path, as] { unloadScriptAsync(as, [path] { QFile::remove(path); }); };
        if (id < 0) {
            warnLoadRefused(as, error);
            if (done) done(false);
            unload();
            return;
        }
        sendKWinChecked(kwinMessage(QStringLiteral("/Scripting/Script%1").arg(id), QStringLiteral("org.kde.kwin.Script"),
                                    QStringLiteral("run"), {}), nullptr,
                        [unload, ctx, done, as, guard = QPointer<QObject>(ctx)](const QString& error) {
            warnRunFailed(as, error);
            unload();
            if (done && (!ctx || guard)) done(true);
        });
    });
    return true;
}

static QString kwinScaleJs() {
    if (QGuiApplication::platformName() != QLatin1String("xcb")) return QStringLiteral("1");
    const QScreen* screen = QGuiApplication::primaryScreen();
    const int qtW = screen ? screen->virtualSize().width() : 0;
    if (qtW <= 0) return QStringLiteral("1");
    return QStringLiteral("(workspace.virtualScreenSize.width / %1)").arg(qtW);
}

static QString findWindowsPrelude() {
    return QStringLiteral(
        "const k = %2;\n"
        "let main = null, mini = null, mq = null;\n"
        "const pws = {};\n"
        "for (const w of workspace.windowList()) {\n"
        "  if (w.pid !== %1) continue;\n"
        "  if (w.caption === \"melo\") main = w;\n"
        "  else if (w.caption === \"melo-mini\") mini = w;\n"
        "  else if (w.caption === \"melo-mini-queue\") mq = w;\n"
        "  else if ([\"melo-queue\", \"melo-vis\", \"melo-video\"].includes(w.caption)) pws[w.caption] = w;\n"
        "}\n").arg(QString::number(QCoreApplication::applicationPid()), kwinScaleJs());
}

bool WindowController::alignForCollapse(int barHeight, bool wait) {
    if (!kwinAvailable_) return false;
    const QString js = findWindowsPrelude() + followMiniJs(barHeight);
    return wait ? runKwinScript(js) : runKwinScriptAsync(js);
}

bool WindowController::alignForExpand(int barHeight, int width, int height) {
    if (!kwinAvailable_) return false;
    return runKwinScript(findWindowsPrelude() + followMainJs(barHeight, width, height));
}

static QString popupHostJs(const QString& service, bool wide) {
    return QStringLiteral(
        "const wideHost = %2;\n"
        "function hostRect(side) {\n"
        "  const m = mini.frameGeometry;\n"
        "  const a = workspace.clientArea(KWin.MaximizeArea, mini);\n"
        "  const foot = m.y + m.height, h = Math.max(a.height, foot - a.y);\n"
        "  let x = m.x, w = m.width;\n"
        "  if (wideHost) { x = Math.min(a.x, m.x); w = Math.max(a.x + a.width, m.x + m.width) - x; }\n"
        "  else if (side === \"left\") { x = Math.min(a.x, m.x); w = m.x + m.width - x; }\n"
        "  else if (side === \"right\") { w = Math.max(a.x + a.width, m.x + m.width) - m.x; }\n"
        "  return { x: x, y: foot - h, width: w, height: h };\n"
        "}\n"
        "function reportRoom() {\n"
        "  const m = mini.frameGeometry, a = workspace.clientArea(KWin.MaximizeArea, mini);\n"
        "  callDBus(\"%1\", \"/melo/geometry\", \"com.melo.Geometry\", \"ReportPopupRoom\",\n"
        "           String(Math.round((m.y + m.height - a.y) / k)));\n"
        "}\n").arg(service, wide ? QStringLiteral("true") : QStringLiteral("false"));
}

static QString jsCaption(const QString& c) {
    static const QStringList known{QStringLiteral("melo-queue"), QStringLiteral("melo-vis"), QStringLiteral("melo-video")};
    return known.contains(c) ? QStringLiteral("\"%1\"").arg(c) : QStringLiteral("\"\"");
}

bool WindowController::placePopupWindowOverMain(const QString& caption, int rx, int ry) {
    if (!kwinAvailable_) return false;
    return runKwinScript(findWindowsPrelude() + QStringLiteral(
        "const pw = pws[%3];\n"
        "if (main && pw) {\n"
        "  const g = main.frameGeometry, p = pw.frameGeometry;\n"
        "  pw.frameGeometry = { x: g.x + %1 * k, y: g.y + %2 * k, width: p.width, height: p.height };\n"
        "}\n").arg(QString::number(rx), QString::number(ry), jsCaption(caption)));
}

bool WindowController::swapPopupWindows(const QString& from, const QString& to) {
    if (!kwinAvailable_) return false;
    return runKwinScript(findWindowsPrelude() + QStringLiteral(
        "const a = pws[%1], b = pws[%2];\n"
        "if (a && b) {\n"
        "  b.frameGeometry = a.frameGeometry;\n"
        "  b.opacity = 1; a.opacity = 0;\n"
        "}\n").arg(jsCaption(from), jsCaption(to)));
}

bool WindowController::placePopupWindowBeside(const QString& caption) {
    if (!kwinAvailable_) return false;
    QString c = caption;
    c.replace(QLatin1Char('"'), QString());
    return runKwinScript(findWindowsPrelude() + QStringLiteral(
        "const kinds = [\"melo-queue\", \"melo-vis\", \"melo-video\"];\n"
        "let me = null; const others = [];\n"
        "for (const w of workspace.windowList()) {\n"
        "  if (w.pid !== %2 || kinds.indexOf(w.caption) < 0) continue;\n"
        "  if (w.caption === \"%1\") me = w; else if (w.opacity > 0.5) others.push(w);\n"
        "}\n"
        "if (me && others.length) {\n"
        "  const g = me.frameGeometry, a = workspace.clientArea(KWin.MaximizeArea, me), gap = 12 * k;\n"
        "  const free = (x, y) => x >= a.x && y >= a.y && x + g.width <= a.x + a.width && y + g.height <= a.y + a.height\n"
        "    && others.every(o => { const r = o.frameGeometry; return x + g.width <= r.x || r.x + r.width <= x || y + g.height <= r.y || r.y + r.height <= y; });\n"
        "  let spot = null;\n"
        "  for (const o of others) {\n"
        "    const r = o.frameGeometry;\n"
        "    for (const [x, y] of [[r.x + r.width + gap, r.y], [r.x - g.width - gap, r.y], [r.x, r.y - g.height - gap], [r.x, r.y + r.height + gap]])\n"
        "      if (!spot && free(x, y)) spot = [x, y];\n"
        "  }\n"
        "  if (!spot) { const r = others[others.length - 1].frameGeometry; spot = [r.x + 40 * k, r.y + 40 * k]; }\n"
        "  me.frameGeometry = { x: spot[0], y: spot[1], width: g.width, height: g.height };\n"
        "}\n").arg(c, QString::number(QCoreApplication::applicationPid())));
}

static QString popupWatchJs(const QString& service, bool hideMain) {
    return findWindowsPrelude() + QStringLiteral(
        "function report(w) {\n"
        "  const p = w.frameGeometry;\n"
        "  let near = 0;\n"
        "  if (!mini) mini = workspace.windowList().find(x => x.pid === w.pid && x.caption === \"melo-mini\") || null;\n"
        "  if (mini) {\n"
        "    const m = mini.frameGeometry;\n"
        "    const over = Math.min(p.x + p.width, m.x + m.width) - Math.max(p.x, m.x);\n"
        "    if (Math.abs(p.y + p.height - m.y) < 80 * k && over > m.width / 3) near = 1;\n"
        "  }\n"
        "  callDBus(\"%1\", \"/melo/geometry\", \"com.melo.Geometry\", \"ReportPopupWindow\",\n"
        "           [w.caption].concat([p.x / k, p.y / k, p.width / k, p.height / k, near].map(Math.round)).join(\",\"));\n"
        "}\n"
        "const hiddenCaps = [\"melo-mini\", \"melo-queue\", \"melo-vis\", \"melo-video\"];\n"
        "let lastOpaque = workspace.activeWindow && workspace.activeWindow.opacity >= 0.5 ? workspace.activeWindow : null;\n"
        "function list(w) { w.skipTaskbar = true; w.skipPager = true; w.skipSwitcher = w.opacity < 0.5;\n"
        "  if (w === workspace.activeWindow && w.opacity >= 0.5) lastOpaque = w; }\n"
        "const isFace = (w) => w && w.pid === %2 && (w.caption === \"melo\" || w.caption === \"melo-mini\");\n"
        "const shownFace = () => workspace.windowList().find((c) => isFace(c) && !c.deleted && !c.minimized && c.opacity >= 0.5) || null;\n"
        "const hiddenMelo = (w) => w && w.pid === %2 && w.opacity < 0.5 && (w.caption === \"melo\" || hiddenCaps.includes(w.caption));\n"
        "function hook(w) {\n"
        "  if (w && w.pid === %2 && (hiddenCaps.includes(w.caption)\n"
        "                            || w.caption.startsWith(\"melo-plugin-\"))) {\n"
        "    list(w);\n"
        "    w.opacityChanged.connect(() => list(w));\n"
        "  }\n"
        "  if (isFace(w)) w.opacityChanged.connect(() => { if (hiddenMelo(workspace.activeWindow)) keepOpaqueActive(workspace.activeWindow); });\n"
        "  if (isFace(w) && w.caption === \"melo\") {\n"
        "    const sw = () => { w.skipSwitcher = w.opacity < 0.5; };\n"
        "    sw(); w.opacityChanged.connect(sw);\n"
        "  }\n"
        "  if (isFace(w) && w.caption === \"melo-mini\") w.minimizedChanged.connect(() => {\n"
        "    if (w.minimized) return;\n"
        "    const m = workspace.windowList().find((c) => isFace(c) && c.caption === \"melo\");\n"
        "    if (m && m.minimized) m.minimized = false;\n"
        "  });\n"
        "  if (w && w.pid === %2 && [\"melo-queue\", \"melo-vis\", \"melo-video\"].includes(w.caption))\n"
        "  {\n"
        "    w.interactiveMoveResizeFinished.connect(() => report(w));\n"
        "    w.interactiveMoveResizeStarted.connect(() => { if (w.resize)\n"
        "      callDBus(\"%1\", \"/melo/geometry\", \"com.melo.Geometry\", \"ReportPopupStart\", w.caption); });\n"
        "    if (%3) w.interactiveMoveResizeStepped.connect((g) => callDBus(\"%1\", \"/melo/geometry\", \"com.melo.Geometry\", \"ReportStep\",\n"
        "      [w.caption, Math.round(g.width / k), Math.round(g.height / k), Date.now()].join(\",\")));\n"
        "    if (%3) w.frameGeometryChanged.connect(() => { if (!w.resize) return; const p = w.frameGeometry;\n"
        "      callDBus(\"%1\", \"/melo/geometry\", \"com.melo.Geometry\", \"ReportPlace\",\n"
        "        [w.caption, p.x / k, p.y / k, p.width / k, p.height / k, Date.now()].map((v, i) => i === 0 ? v : Math.round(v * 10) / 10).join(\",\")); });\n"
        "  }\n"
        "}\n"
        "for (const w of workspace.windowList()) hook(w);\n"
        "const canTake = (c) => c && !c.deleted && !c.minimized && c.opacity >= 0.5 && c.wantsInput\n"
        "  && (c.normalWindow || c.dialog) && !(c.pid === %2 && hiddenCaps.includes(c.caption))\n"
        "  && (c.onAllDesktops || c.desktops.some((d) => d.id === workspace.currentDesktop.id));\n"
        "function keepOpaqueActive(w) {\n"
        "  if (hiddenMelo(w)) {\n"
        "    const shown = shownFace();\n"
        "    if (shown) workspace.activeWindow = shown;\n"
        "    else if (w.caption !== \"melo\" && lastOpaque !== w && canTake(lastOpaque)) workspace.activeWindow = lastOpaque;\n"
        "    return;\n"
        "  }\n"
        "  if (w && w.opacity >= 0.5) lastOpaque = w;\n"
        "}\n"
        "workspace.windowActivated.connect(keepOpaqueActive);\n"
        "workspace.windowAdded.connect((w) => {\n"
        "  if (w && w.pid === %2 && hiddenCaps.includes(w.caption)) { w.opacity = 0; if (workspace.activeWindow === w) keepOpaqueActive(w); }\n"
        "  if (w && w.pid === %2 && w.caption === \"melo\" && %4) w.opacity = 0;\n"
        "  hook(w);\n"
        "});\n").arg(service, QString::number(QCoreApplication::applicationPid()),
                    qEnvironmentVariableIsSet("MELO_GEOM_DEBUG") ? QStringLiteral("true") : QStringLiteral("false"),
                    hideMain ? QStringLiteral("true") : QStringLiteral("false"));
}

bool WindowController::watchPopupWindows(bool on, bool hideMain) {
    if (!kwinAvailable_) return false;
    if (!on) { dropScript(QStringLiteral("popup")); return true; }
    return keepScript(QStringLiteral("popup"), popupWatchJs(geoService_, isX11_ || hideMain));
}

bool WindowController::fitPopupHost(const QString& side) {
    if (!kwinAvailable_) return false;
    return runKwinScript(findWindowsPrelude() + popupHostJs(geoService_, isX11_) + QStringLiteral(
        "if (main && mini) { main.frameGeometry = hostRect(\"%1\"); reportRoom(); }\n").arg(side));
}

void WindowController::restackBelow(QQuickWindow* win, QQuickWindow* sibling) {
#ifdef MELO_X11
    if (isX11_) x11RestackBelow(win, sibling);
#else
    Q_UNUSED(win) Q_UNUSED(sibling)
#endif
}

QString WindowController::stackOrder(QQuickWindow* a, QQuickWindow* b) {
#ifdef MELO_X11
    if (isX11_) return x11StackOrder({a, b});
#else
    Q_UNUSED(a) Q_UNUSED(b)
#endif
    return QString();
}

void WindowController::keepBufferInStep(QQuickWindow* win) {
    if (!win) return;
    bool rebind = false;
#ifdef MELO_X11
    if (isX11_) {
        x11PresentSync(win);
        if (qEnvironmentVariable("MELO_X11_REBIND") == QLatin1String("0")) return;
        rebind = true;
    }
#endif
    if (!rebind && !QGuiApplication::platformName().startsWith(QLatin1String("wayland"))) return;
    auto last = std::make_shared<QSize>();
    connect(win, &QQuickWindow::beforeRendering, win, [win, last, rebind] {
        const QSize now = win->size() * win->devicePixelRatio();
        if (now == *last) return;
        *last = now;
        QOpenGLContext* c = QOpenGLContext::currentContext();
        if (!c) return;
        if (rebind) c->doneCurrent();
        c->makeCurrent(win);
    }, Qt::DirectConnection);
}

void WindowController::recordWaylandPress(QWindow* win, const QMouseEvent* ev) {
#ifdef MELO_NATIVE_BLUR
    if (!isWayland_ || !win || !ev) return;
    quint32 serial = 0;
#if QT_CONFIG(wayland)
    if (auto* wlApp = qGuiApp->nativeInterface<QNativeInterface::QWaylandApplication>())
        serial = wlApp->lastInputSerial();
#endif
    if (!serial) {
        if (auto* ni = QGuiApplication::platformNativeInterface())
            serial = quint32(quintptr(ni->nativeResourceForIntegration("serial")));
    }
    if (!serial) return;
    lastPressWin_ = win;
    lastPressDevice_ = const_cast<QPointingDevice*>(ev->pointingDevice());
    lastPressLocal_ = ev->position();
    lastPressGlobal_ = ev->globalPosition();
    lastPressPosValid_ = true;
    lastPressSerial_ = serial;
#else
    Q_UNUSED(win) Q_UNUSED(ev)
#endif
}

bool WindowController::waylandStartMoveOrResize(QWindow* win, QWindow* from, Qt::Edges edges) {
#ifdef MELO_NATIVE_BLUR
    if (!isWayland_ || !win) return false;
    auto* ni = QGuiApplication::platformNativeInterface();
    if (!ni) return false;
    auto* top = static_cast<xdg_toplevel*>(ni->nativeResourceForWindow("xdg_toplevel", win));
    wl_seat* seat = nullptr;
    wl_display* display = nullptr;
    quint32 livePressSerial = 0;
#if QT_CONFIG(wayland)
    if (auto* wlApp = qGuiApp->nativeInterface<QNativeInterface::QWaylandApplication>()) {
        seat = wlApp->lastInputSeat() ? wlApp->lastInputSeat() : wlApp->seat();
        display = wlApp->display();
        livePressSerial = wlApp->lastInputSerial();
    }
#endif
    if (!seat) seat = static_cast<wl_seat*>(ni->nativeResourceForIntegration("wl_seat"));
    if (!display) display = static_cast<wl_display*>(ni->nativeResourceForIntegration("wl_display"));
    if (!top || !seat) return false;

    QWindow* src = from ? from : win;
    const bool fromCapturedPress = (lastPressSerial_ && lastPressWin_ == src);
    const quint32 serial = fromCapturedPress
        ? lastPressSerial_
        : (livePressSerial ? livePressSerial
                           : quint32(quintptr(ni->nativeResourceForIntegration("serial"))));
    const QPointingDevice* device = fromCapturedPress ? lastPressDevice_.data() : nullptr;
    const bool havePos = fromCapturedPress && lastPressPosValid_;
    const QPointF localPos = lastPressLocal_;
    const QPointF globalPos = lastPressGlobal_;
    clearWaylandPress();
    if (!serial) return false;

    if (QGuiApplication::mouseButtons() == Qt::NoButton && !device && src == win) {
        if (edges) win->startSystemResize(edges);
        else win->startSystemMove();
        if (display) wl_display_flush(display);
        return true;
    }

    if (edges) {
        uint32_t xdgEdges = 0;
        if (edges & Qt::TopEdge) xdgEdges |= XDG_TOPLEVEL_RESIZE_EDGE_TOP;
        if (edges & Qt::BottomEdge) xdgEdges |= XDG_TOPLEVEL_RESIZE_EDGE_BOTTOM;
        if (edges & Qt::LeftEdge) xdgEdges |= XDG_TOPLEVEL_RESIZE_EDGE_LEFT;
        if (edges & Qt::RightEdge) xdgEdges |= XDG_TOPLEVEL_RESIZE_EDGE_RIGHT;
        xdg_toplevel_resize(top, seat, serial, xdgEdges);
    } else {
        xdg_toplevel_move(top, seat, serial);
    }
    if (display) wl_display_flush(display);

    const QPointF g = havePos ? globalPos : QPointF(QCursor::pos());
    const QPointF l = havePos ? localPos : src->mapFromGlobal(g);
    const QPointingDevice* dev = device ? device : QPointingDevice::primaryPointingDevice();
    grabReleaseWin_ = src;
    QWindowSystemInterface::handleMouseEvent(
        src, dev, l, g, Qt::NoButton, Qt::NoButton,
        QEvent::MouseButtonRelease, QGuiApplication::keyboardModifiers());
    return true;
#else
    Q_UNUSED(win) Q_UNUSED(from) Q_UNUSED(edges)
    return false;
#endif
}

void WindowController::setNoEdgeTiling(QQuickWindow* win, bool on) {
    if (!win) return;
    if (on) {
        const bool added = !noEdgeTilingWins_.contains(win);
        noEdgeTilingWins_.insert(win);
        if (added) {
            connect(win, &QObject::destroyed, this, [this, win] {
                noEdgeTilingWins_.remove(win);
                pendingSizeLocks_.remove(win);
            });
        }
        if (win != resizeUnlockedWin_) {
            applySizeLock(win, true);
            scheduleSizeLock(win);
        }
    } else {
        noEdgeTilingWins_.remove(win);
        pendingSizeLocks_.remove(win);
        if (resizeUnlockedWin_ == win) resizeUnlockedWin_ = nullptr;
        applySizeLock(win, false);
    }
}

void WindowController::scheduleSizeLock(QWindow* win) {
    if (!win || pendingSizeLocks_.contains(win)) return;
    pendingSizeLocks_.insert(win);
    const QPointer<QWindow> guard(win);
    QMetaObject::invokeMethod(this, [this, guard] {
        if (!guard) return;
        pendingSizeLocks_.remove(guard.data());
        if (noEdgeTilingWins_.contains(guard.data()) && guard.data() != resizeUnlockedWin_)
            applySizeLock(guard.data(), true);
    }, Qt::QueuedConnection);
}

void WindowController::applySizeLock(QWindow* win, bool locked) {
    if (!win || !win->handle()) return;
#ifdef MELO_X11
    if (isX11_) {
        x11SetFixedSizeHint(win, locked);
        return;
    }
#endif
#ifdef MELO_NATIVE_BLUR
    if (isWayland_) {
        auto* ni = QGuiApplication::platformNativeInterface();
        if (!ni) return;
        auto* top = static_cast<xdg_toplevel*>(ni->nativeResourceForWindow("xdg_toplevel", win));
        auto* surf = static_cast<wl_surface*>(ni->nativeResourceForWindow("surface", win));
        auto* display = static_cast<wl_display*>(ni->nativeResourceForIntegration("wl_display"));
        if (!top || !surf) return;
        if (locked) {
            const int w = qMax(1, win->width());
            const int h = qMax(1, win->height());
            xdg_toplevel_set_min_size(top, w, h);
            xdg_toplevel_set_max_size(top, w, h);
        } else {
            constexpr int kUnbounded = 16777215;
            const QSize mn = win->minimumSize();
            const QSize mx = win->maximumSize();
            xdg_toplevel_set_min_size(top, qMax(0, mn.width()), qMax(0, mn.height()));
            xdg_toplevel_set_max_size(top,
                mx.width() >= kUnbounded ? 0 : qMax(0, mx.width()),
                mx.height() >= kUnbounded ? 0 : qMax(0, mx.height()));
        }
        wl_surface_commit(surf);
        if (display) wl_display_flush(display);
    }
#else
    Q_UNUSED(locked)
#endif
}

void WindowController::startSystemMove(QQuickWindow* win, QQuickWindow* from) {
    if (!win) return;
    if (noEdgeTilingWins_.contains(win)) {
        if (resizeUnlockedWin_ == win) resizeUnlockedWin_ = nullptr;
        applySizeLock(win, true);
    }
#ifdef MELO_X11
    if (isX11_ && x11StartSystemResize(win, Qt::Edges())) {
        if (from) {
            grabReleaseWin_ = from;
            const QPointF g = QCursor::pos();
            QCoreApplication::postEvent(from, new QMouseEvent(QEvent::MouseButtonRelease,
                from->mapFromGlobal(g), g, Qt::LeftButton, Qt::NoButton, Qt::NoModifier));
        }
        return;
    }
#endif
    if (waylandStartMoveOrResize(win, from, Qt::Edges())) return;
    win->startSystemMove();
}

void WindowController::startSystemResize(QQuickWindow* win, int edges, QQuickWindow* from) {
    if (!win) return;
    if (edges && noEdgeTilingWins_.contains(win)) {
        resizeUnlockedWin_ = win;
        applySizeLock(win, false);
    }
#ifdef MELO_X11
    if (isX11_ && x11StartSystemResize(win, Qt::Edges(edges))) {
        if (from) {
            grabReleaseWin_ = from;
            const QPointF g = QCursor::pos();
            QCoreApplication::postEvent(from, new QMouseEvent(QEvent::MouseButtonRelease,
                from->mapFromGlobal(g), g, Qt::LeftButton, Qt::NoButton, Qt::NoModifier));
        }
        return;
    }
#endif
    if (waylandStartMoveOrResize(win, from, Qt::Edges(edges))) return;
    win->startSystemResize(Qt::Edges(edges));
}

bool WindowController::setWindowOpacities(const QVariantList& windows, bool wait) {
    if (!kwinAvailable_) return false;
    QHash<QString, double> want;
    for (const QVariant& v : windows) {
        const QVariantMap m = v.toMap();
        const QString title = m.value(QStringLiteral("title")).toString();
        const QVariant op = m.value(QStringLiteral("opacity"));
        bool numeric = false;
        const double opacity = op.toDouble(&numeric);
        if (title.isEmpty() || !numeric) continue;
        want.insert(title, qBound(0.0, opacity, 1.0));
        requestedOpacity_.insert(title, qBound(0.0, opacity, 1.0));
    }
    recheckShownLater();
    if (want.isEmpty()) return true;
    return sendOpacities(want, wait, true);
}

static qint64 monotonicMs() {
    static QElapsedTimer clock;
    if (!clock.isValid()) clock.start();
    return clock.elapsed();
}

bool WindowController::sendOpacities(const QHash<QString, double>& want, bool wait, bool fresh) {
    QJsonObject o;
    for (auto it = want.cbegin(); it != want.cend(); ++it) o.insert(it.key(), it.value());
    QString json = QString::fromUtf8(QJsonDocument(o).toJson(QJsonDocument::Compact));
    json.replace(QChar(0x2028), QLatin1String("\\u2028"));
    json.replace(QChar(0x2029), QLatin1String("\\u2029"));

    const bool confirm = !geoService_.isEmpty();
    const quint64 gen = confirm ? opacityConfirm_.sent(want.keys(), monotonicMs(), fresh) : 0;
    const QString js = QStringLiteral(
        "const want = %1;\n"
        "const got = {};\n"
        "for (const c of Object.keys(want)) got[c] = null;\n"
        "for (const w of workspace.windowList()) {\n"
        "  if (w.pid !== %2) continue;\n"
        "  if (!Object.prototype.hasOwnProperty.call(want, w.caption)) continue;\n"
        "  w.opacity = want[w.caption];\n"
        "  got[w.caption] = w.opacity;\n"
        "}\n"
        "if (%4) callDBus(\"%3\", \"/melo/geometry\", \"com.melo.Geometry\", \"ReportOpacity\",\n"
        "                 JSON.stringify({ g: %5, o: got }));\n")
        .arg(json, QString::number(QCoreApplication::applicationPid()), geoService_,
             confirm ? QStringLiteral("true") : QStringLiteral("false"), QString::number(gen));
    if (confirm && !opacityCheck_->isActive()) armOpacityCheck(opacityConfirm_.nextDueMs(monotonicMs()));
    return wait ? runKwinScript(js) : runKwinScriptAsync(js);
}

static void logOpacityNotes(const QList<OpacityConfirm::Note>& notes) {
    for (const auto& n : notes) {
        const QByteArray c = n.caption.toUtf8();
        switch (n.kind) {
        case OpacityConfirm::Mismatch:
            std::fprintf(stderr, "[kwin] opacity %s wanted %g got %g\n", c.constData(), n.want, n.got); break;
        case OpacityConfirm::Stale:
            std::fprintf(stderr, "[kwin] opacity %s wanted %g got %g from an older request\n", c.constData(), n.want, n.got); break;
        case OpacityConfirm::NoAnswer:
            std::fprintf(stderr, "[kwin] opacity %s wanted %g got no answer in %d ms (send %d)\n", c.constData(), n.want,
                         OpacityConfirm::kConfirmMs, n.tries + 1); break;
        case OpacityConfirm::GaveUp:
            std::fprintf(stderr, "[kwin] opacity %s wanted %g: no confirmation after %d sends\n", c.constData(), n.want, n.tries); break;
        case OpacityConfirm::Recovered:
            std::fprintf(stderr, "[kwin] opacity %s confirmed %g after %d resends\n", c.constData(), n.want, n.tries); break;
        }
    }
    if (!notes.isEmpty()) std::fflush(stderr);
}

void WindowController::opacityReport(const QString& json) {
    const QJsonObject r = QJsonDocument::fromJson(json.toUtf8()).object();
    const quint64 gen = quint64(r.value(QStringLiteral("g")).toDouble());
    const QJsonObject o = r.value(QStringLiteral("o")).toObject();
    QHash<QString, double> got;
    for (auto it = o.constBegin(); it != o.constEnd(); ++it)
        got.insert(it.key(), it.value().isDouble() ? it.value().toDouble() : std::nan(""));
    QList<OpacityConfirm::Note> notes;
    const QStringList again = opacityConfirm_.reported(gen, got, requestedOpacity_, &notes);
    logOpacityNotes(notes);
    if (!again.isEmpty()) resendOpacities(again);
}

void WindowController::armOpacityCheck(int ms) {
    opacityCheckAt_ = monotonicMs() + std::max(0, ms);
    opacityCheck_->start(std::max(0, ms));
}

void WindowController::checkOpacities() {
    if (monotonicMs() - opacityCheckAt_ > 50) { armOpacityCheck(0); return; }
    QList<OpacityConfirm::Note> notes;
    const QStringList again = opacityConfirm_.due(monotonicMs(), requestedOpacity_, &notes);
    logOpacityNotes(notes);
    if (!again.isEmpty()) resendOpacities(again);
    const int next = opacityConfirm_.nextDueMs(monotonicMs());
    if (next >= 0 && !opacityCheck_->isActive()) armOpacityCheck(next);
}

void WindowController::resendOpacities(const QStringList& captions) {
    QHash<QString, double> want;
    for (const QString& c : captions)
        if (!opacityConfirm_.confirmed(c) && requestedOpacity_.contains(c))
            want.insert(c, requestedOpacity_.value(c));
    if (!want.isEmpty()) sendOpacities(want, false, false);
}

constexpr int kKeptConfirmMs = 500;
constexpr int kKeptLoads = 6;

bool WindowController::keptLoaded(const QString& kind) const {
    const auto it = kept_.constFind(kind);
    return it != kept_.constEnd() && (it->id >= 0 || it->loading);
}

bool WindowController::keepScript(const QString& kind, const QString& body, bool wait, int tries) {
    dropScript(kind, wait);
    static int seq = 0;
    KeptScript s;
    s.body = body;
    s.tries = tries;
    s.token = ++keptToken_;
    s.path = kwinScriptDir() + QStringLiteral("/melo-kwin-%1-%2-%3.js")
                                   .arg(kind).arg(QCoreApplication::applicationPid()).arg(++seq);
    s.name = kwinScriptName(s.path);
    const bool confirm = !geoService_.isEmpty();
    QFile f(s.path);
    if (!f.open(QIODevice::WriteOnly | QIODevice::Truncate)) return false;
    f.write(body.toUtf8());
    if (confirm)
        f.write(QStringLiteral("\ncallDBus(\"%1\", \"/melo/geometry\", \"com.melo.Geometry\", \"ReportScript\", \"%2,%3\");\n")
                    .arg(geoService_, kind, QString::number(s.token)).toUtf8());
    f.close();
    const int token = s.token;
    if (wait) {
        QString error;
        s.id = loadAndRun(s.path, s.name, &error);
        if (s.id < 0) {
            warnLoadRefused(s.name, error);
            QFile::remove(s.path);
            return false;
        }
        kept_.insert(kind, s);
    } else {
        s.loading = true;
        kept_.insert(kind, s);
        const QPointer<WindowController> self(this);
        loadScriptAsync(s.path, s.name, [self, kind, token](int id, const QString& error, const QString& as) {
            const auto it = self ? self->kept_.find(kind) : QHash<QString, KeptScript>::iterator();
            if (!self || it == self->kept_.end() || it->token != token) {
                if (id >= 0) unloadScriptAsync(as);
                return;
            }
            it->loading = false;
            if (id < 0) { warnLoadRefused(as, error); return; }
            it->id = id;
            it->name = as;
            sendKWinChecked(kwinMessage(QStringLiteral("/Scripting/Script%1").arg(id), QStringLiteral("org.kde.kwin.Script"),
                                        QStringLiteral("run"), {}), nullptr,
                            [as](const QString& error) { warnRunFailed(as, error); });
        });
    }
    if (confirm) {
        const qint64 due = monotonicMs() + kKeptConfirmMs;
        QTimer::singleShot(kKeptConfirmMs, this, [this, kind, token, due] { checkKeptScript(kind, token, due); });
    }
    return true;
}

void WindowController::dropScript(const QString& kind, bool wait) {
    const auto it = kept_.find(kind);
    if (it == kept_.end()) return;
    const KeptScript s = *it;
    kept_.erase(it);
    if (s.id >= 0) { if (wait) unloadScript(s.name); else unloadScriptAsync(s.name); }
    QFile::remove(s.path);
}

void WindowController::scriptReport(const QString& ran) {
    const int comma = ran.lastIndexOf(QLatin1Char(','));
    const auto it = kept_.find(ran.left(comma));
    if (comma < 0 || it == kept_.end() || it->token != ran.mid(comma + 1).toInt() || it->ran) return;
    it->ran = true;
    if (it->tries > 0)
        std::fprintf(stderr, "[kwin] script %s ran after %d reloads\n", qPrintable(it.key()), it->tries);
    else if (qEnvironmentVariableIsSet("MELO_GEOM_DEBUG"))
        std::fprintf(stderr, "[kwin] script %s ran\n", qPrintable(it.key()));
}

void WindowController::checkKeptScript(const QString& kind, int token, qint64 dueMs) {
    const auto it = kept_.constFind(kind);
    if (it == kept_.constEnd() || it->token != token || it->ran) return;
    const auto again = [this, kind, token](int ms) {
        const qint64 due = monotonicMs() + ms;
        QTimer::singleShot(ms, this, [this, kind, token, due] { checkKeptScript(kind, token, due); });
    };
    if (monotonicMs() - dueMs > 50) { again(20); return; }
    if (it->loading) { again(kKeptConfirmMs); return; }
    if (it->tries + 1 >= kKeptLoads) {
        std::fprintf(stderr, "[kwin] script %s did not run in %d loads\n", qPrintable(kind), kKeptLoads);
        return;
    }
    std::fprintf(stderr, "[kwin] script %s did not report in %d ms; loading it again (%d)\n",
                 qPrintable(kind), kKeptConfirmMs, it->tries + 1);
    const QString body = it->body;
    keepScript(kind, body, false, it->tries + 1);
}

void WindowController::kwinRestarted() {
    std::fprintf(stderr, "[kwin] KWin restarted: loading %d scripts again\n", int(kept_.size()));
    ownIds().clear();
    const QStringList kinds = kept_.keys();
    for (const QString& kind : kinds) {
        KeptScript& s = kept_[kind];
        s.id = -1;
        keepScript(kind, kind == QLatin1String("popup") ? popupWatchJs(geoService_, isX11_) : QString(s.body), false);
    }
    if (!requestedOpacity_.isEmpty()) sendOpacities(requestedOpacity_, false, true);
}

bool WindowController::moveWindows(const QVariantList& windows) {
    if (!kwinAvailable_) return false;
    QJsonObject want;
    for (const QVariant& v : windows) {
        const QVariantMap m = v.toMap();
        const QString title = m.value(QStringLiteral("title")).toString();
        bool okX = false, okY = false;
        const int x = m.value(QStringLiteral("x")).toInt(&okX);
        const int y = m.value(QStringLiteral("y")).toInt(&okY);
        if (title.isEmpty() || !okX || !okY) continue;
        want.insert(title, QJsonObject{{QStringLiteral("x"), qBound(-32000, x, 32000)},
                                       {QStringLiteral("y"), qBound(-32000, y, 32000)}});
    }
    if (want.isEmpty()) return true;

    QString json = QString::fromUtf8(QJsonDocument(want).toJson(QJsonDocument::Compact));
    json.replace(QChar(0x2028), QLatin1String("\\u2028"));
    json.replace(QChar(0x2029), QLatin1String("\\u2029"));

    return runKwinScript(QStringLiteral(
        "const want = %1;\n"
        "const k = %3;\n"
        "for (const w of workspace.windowList()) {\n"
        "  if (w.pid !== %2) continue;\n"
        "  if (!Object.prototype.hasOwnProperty.call(want, w.caption)) continue;\n"
        "  const p = want[w.caption];\n"
        "  const g = w.frameGeometry;\n"
        "  w.frameGeometry = { x: p.x * k, y: p.y * k, width: g.width, height: g.height };\n"
        "}\n")
        .arg(json, QString::number(QCoreApplication::applicationPid()), kwinScaleJs()));
}

bool WindowController::raisePopupWindow(const QString& caption) {
    if (!kwinAvailable_ || caption.isEmpty()) return false;
    QString lit = QString::fromUtf8(QJsonDocument(QJsonArray{caption}).toJson(QJsonDocument::Compact));
    lit.replace(QChar(0x2028), QLatin1String("\\u2028"));
    lit.replace(QChar(0x2029), QLatin1String("\\u2029"));
    return runKwinScript(QStringLiteral(
        "const cap = %1[0];\n"
        "for (const w of workspace.windowList())\n"
        "  if (w.pid === %2 && w.caption === cap) workspace.raiseWindow(w);\n")
        .arg(lit, QString::number(QCoreApplication::applicationPid())));
}

static void setFlagAbove(QWindow* w, bool on) {
#ifdef MELO_X11
    if (x11SetKeepAbove(w, on)) return;
#endif
    w->setFlag(Qt::WindowStaysOnTopHint, on);
}

bool WindowController::setKeepAbove(bool on) {
    if (pinMode_ == QLatin1String("flag")) {
        bool any = false;
        for (QWindow* w : QGuiApplication::topLevelWindows()) {
            const QString t = w->title();
            if (t != QLatin1String("melo") && t != QLatin1String("melo-mini")) continue;
            setFlagAbove(w, on);
            any = true;
        }
        return any;
    }
    if (pinMode_ != QLatin1String("kwin") || !kwinAvailable_) return false;
    return runKwinScript(findWindowsPrelude() + QStringLiteral(
        "if (main) main.keepAbove = %1;\n"
        "if (mini) mini.keepAbove = %1;\n").arg(on ? "true" : "false"));
}

bool WindowController::setWindowKeepAbove(QQuickWindow* win, bool on) {
    if (!win) return false;
    if (pinMode_ == QLatin1String("flag")) { setFlagAbove(win, on); return true; }
    if (pinMode_ != QLatin1String("kwin") || !kwinAvailable_) return false;
    if (on) installPinHold();
    QString t = win->title();
    t.replace(QLatin1Char('"'), QString());
    return runKwinScript(QStringLiteral(
        "for (const w of workspace.windowList())\n"
        "  if (w.pid === %1 && w.caption === \"%2\") w.keepAbove = %3;\n")
        .arg(QString::number(QCoreApplication::applicationPid()), t, on ? "true" : "false"));
}

void WindowController::installPinHold() {
    if (keptLoaded(QStringLiteral("pinhold"))) return;
    keepScript(QStringLiteral("pinhold"), QStringLiteral(
        "const pid = %1;\n"
        "let prev = workspace.stackingOrder.slice();\n"
        "let fixing = false;\n"
        "const changed = () => {\n"
        "  if (fixing) return;\n"
        "  const now = workspace.stackingOrder;\n"
        "  const a = workspace.activeWindow;\n"
        "  if (a && a.pid === pid && a.keepAbove && a.transientFor) {\n"
        "    const main = a.transientFor;\n"
        "    const was = prev.indexOf(main), at = now.indexOf(main);\n"
        "    const over = was < 0 ? [] : prev.slice(was + 1).filter((w) =>\n"
        "      w.pid !== pid && !w.keepAbove && now.indexOf(w) >= 0 && now.indexOf(w) < at);\n"
        "    fixing = true;\n"
        "    for (const w of over) workspace.raiseWindow(w);\n"
        "    fixing = false;\n"
        "  }\n"
        "  prev = workspace.stackingOrder.slice();\n"
        "};\n"
        "const arm = (w) => w.stackingOrderChanged.connect(changed);\n"
        "for (const w of workspace.windowList()) arm(w);\n"
        "workspace.windowAdded.connect(arm);\n")
        .arg(QCoreApplication::applicationPid()));
}

#ifdef MELO_NATIVE_BLUR
bool WindowController::showWindowMenu(QQuickWindow* win, int x, int y) {
    if (pinMode_ != QLatin1String("menu") || !win || !isWayland_) return false;
    auto* ni = QGuiApplication::platformNativeInterface();
    if (!ni) return false;
    auto* top = static_cast<xdg_toplevel*>(ni->nativeResourceForWindow("xdg_toplevel", win));
    auto* seat = static_cast<wl_seat*>(ni->nativeResourceForIntegration("wl_seat"));
    auto* display = static_cast<wl_display*>(ni->nativeResourceForIntegration("wl_display"));
    if (!top || !seat) return false;
    uint32_t serial = 0;
#if QT_CONFIG(wayland)
    if (auto* wlApp = qGuiApp->nativeInterface<QNativeInterface::QWaylandApplication>())
        serial = wlApp->lastInputSerial();
#endif
    if (!serial) serial = uint32_t(quintptr(ni->nativeResourceForIntegration("serial")));
    xdg_toplevel_show_window_menu(top, seat, serial, x, y);
    if (display) wl_display_flush(display);
    return true;
}
#else
bool WindowController::showWindowMenu(QQuickWindow*, int, int) { return false; }
#endif

bool WindowController::setMiniQueueGlue(bool on) {
    if (!kwinAvailable_) return false;

    if (!on) { dropScript(QStringLiteral("glue")); return true; }
    if (keptLoaded(QStringLiteral("glue"))) return true;

    return keepScript(QStringLiteral("glue"), findWindowsPrelude() + popupHostJs(geoService_, isX11_) + QStringLiteral(
        "let lastBarX = null;\n"
        "function glue() {\n"
        "  if (!mini || !main) return;\n"
        "  const m = mini.frameGeometry;\n"
        "  const g = main.frameGeometry;\n"
        "  const resizing = mini.resize;\n"
        "  const dx = (lastBarX === null || resizing) ? 0 : m.x - lastBarX;\n"
        "  lastBarX = m.x;\n"
        "  if (resizing && g.width > m.width + 1) return;\n"
        "  const nx = resizing ? m.x : g.x + dx, ny = m.y + m.height - g.height;\n"
        "  if (g.x === nx && g.y === ny) return;   // skip no-op moves\n"
        "  main.frameGeometry = { x: nx, y: ny, width: g.width, height: g.height };\n"
        "}\n"
        "function settle() {\n"
        "  if (!mini || !main) return;\n"
        "  const g = main.frameGeometry, r = hostRect(\"\");\n"
        "  if (r.height !== g.height || r.y !== g.y) main.frameGeometry = { x: g.x, y: r.y, width: g.width, height: r.height };\n"
        "  reportRoom();\n"
        "}\n"
        "let lastAbove = null;\n"
        "function cursorAbove() {\n"
        "  if (!mini || !mini.resize) { lastAbove = null; return; }\n"
        "  const above = Math.round((mini.frameGeometry.y - workspace.cursorPos.y) / k);\n"
        "  if (above === lastAbove) return;\n"
        "  lastAbove = above;\n"
        "  callDBus(\"%1\", \"/melo/geometry\", \"com.melo.Geometry\", \"ReportPopupCursor\", String(above));\n"
        "}\n"
        "if (mini && main) {\n"
        "  glue();\n"
        "  mini.frameGeometryChanged.connect(glue);\n"
        "  mini.interactiveMoveResizeFinished.connect(settle);   // the bar's span again, as tall as fits\n"
        "  workspace.cursorPosChanged.connect(cursorAbove);\n"
        "}\n").arg(geoService_));
}

QString WindowController::pluginWindowGlueScript(const QVariantList& input, qint64 pid,
                                                 const QString& scale) {
    QJsonArray links;
    for (const QVariant& v : input) {
        const QVariantMap m = v.toMap();
        const QString leader = m.value(QStringLiteral("leader")).toString();
        const QString follower = m.value(QStringLiteral("follower")).toString();
        bool dxOk = false, dyOk = false;
        const int dx = m.value(QStringLiteral("dx")).toInt(&dxOk);
        const int dy = m.value(QStringLiteral("dy")).toInt(&dyOk);
        if (leader.isEmpty() || follower.isEmpty() || leader == follower || !dxOk || !dyOk)
            continue;
        links.append(QJsonObject{{QStringLiteral("leader"), leader},
                                 {QStringLiteral("follower"), follower},
                                 {QStringLiteral("dx"), dx},
                                 {QStringLiteral("dy"), dy}});
    }
    if (links.isEmpty()) return {};
    QString json = QString::fromUtf8(QJsonDocument(links).toJson(QJsonDocument::Compact));
    json.replace(QChar(0x2028), QLatin1String("\\u2028"));
    json.replace(QChar(0x2029), QLatin1String("\\u2029"));

    return QStringLiteral(
        "const links = %1;\n"
        "const k = %3;\n"
        "const dockWins = Object.create(null);\n"
        "const armed = Object.create(null);\n"
        "const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);\n"
        "let busy = false;\n"
        "const follow = (caption) => {\n"
        "  if (busy) return;\n"
        "  if (!own(dockWins, caption)) return;\n"
        "  const leader = dockWins[caption];\n"
        "  if (leader.resize) return;\n"
        "  busy = true;\n"
        "  const g = leader.frameGeometry;\n"
        "  for (const link of links) {\n"
        "    if (link.leader !== caption || !own(dockWins, link.follower)) continue;\n"
        "    const follower = dockWins[link.follower];\n"
        "    const f = follower.frameGeometry;\n"
        "    const nx = g.x + link.dx * k, ny = g.y + link.dy * k;\n"
        "    if (f.x === nx && f.y === ny) continue;\n"
        "    follower.frameGeometry = { x: nx, y: ny, width: f.width, height: f.height };\n"
        "  }\n"
        "  busy = false;\n"
        "};\n"
        "const arm = (w) => {\n"
        "  if (w.pid !== %2) return;\n"
        "  let relevant = false, leads = false;\n"
        "  for (const link of links) {\n"
        "    if (link.leader === w.caption) { relevant = true; leads = true; }\n"
        "    if (link.follower === w.caption) relevant = true;\n"
        "  }\n"
        "  if (!relevant) return;\n"
        "  dockWins[w.caption] = w;\n"
        "  if (leads && !own(armed, w.caption)) {\n"
        "    armed[w.caption] = true;\n"
        "    w.frameGeometryChanged.connect(() => follow(w.caption));\n"
        "    w.interactiveMoveResizeFinished.connect(() => follow(w.caption));\n"
        "  }\n"
        "  for (const link of links)\n"
        "    if (link.leader === w.caption || link.follower === w.caption) follow(link.leader);\n"
        "};\n"
        "for (const w of workspace.windowList()) arm(w);\n"
        "workspace.windowAdded.connect(arm);\n")
        .arg(json, QString::number(pid), scale);
}

void WindowController::unloadPluginWindowGlue() {
    dropScript(QStringLiteral("pluginglue"));
}

bool WindowController::setPluginWindowGlue(const QVariantList& links) {
    if (!kwinAvailable_) return false;
    const QString body = pluginWindowGlueScript(links, QCoreApplication::applicationPid(),
                                                kwinScaleJs());
    const QString kind = QStringLiteral("pluginglue");
    if (keptLoaded(kind) && body == kept_.value(kind).body) return true;
    unloadPluginWindowGlue();
    if (body.isEmpty()) return true;
    return keepScript(kind, body);
}

void WindowController::watchMainGeometry() {
    if (!kwinAvailable_ || keptLoaded(QStringLiteral("watch"))) return;
    if (geoService_.isEmpty()) return;

    keepScript(QStringLiteral("watch"), QStringLiteral(
        "const k = %3;\n"
        "let main = null, mini = null;\n"
        "const report = () => {\n"
        "  if (!main) return;\n"
        "  const g = main.frameGeometry;\n"
        "  const q = (v) => Math.round(v / k);\n"
        "  const c = workspace.cursorPos;\n"
        "  const inR = (r) => c.x >= r.x && c.x <= r.x + r.width\n"
        "                  && c.y >= r.y && c.y <= r.y + r.height;\n"
        "  const inside = inR(g) || (mini && inR(mini.frameGeometry)) ? 1 : 0;\n"
        "  callDBus(\"%2\", \"/melo/geometry\",\n"
        "           \"com.melo.Geometry\", \"Report\",\n"
        "           q(g.x) + \",\" + q(g.y) + \",\" + q(g.width) + \",\" + q(g.height) + \",\" + inside\n"
        "           + (mini ? \",\" + q(mini.frameGeometry.x) + \",\" + q(mini.frameGeometry.y) : \"\"));\n"
        "};\n"
        "let dragOrigin = null;\n"
        "const started = (w) => {\n"
        "  const g = w ? w.frameGeometry : null;\n"
        "  dragOrigin = (w && !w.resize && g) ? { w: w, x: g.x, y: g.y } : null;\n"
        "  callDBus(\"%2\", \"/melo/geometry\",\n"
        "           \"com.melo.Geometry\", \"Report\",\n"
        "           (w && w.resize) ? \"start\" : \"startMove\");\n"
        "};\n"
        "const finished = (w) => {\n"
        "  if (dragOrigin && dragOrigin.w === w) {\n"
        "    const g = w.frameGeometry;\n"
        "    if (Math.abs(g.x - dragOrigin.x) >= 6 || Math.abs(g.y - dragOrigin.y) >= 6)\n"
        "      callDBus(\"%2\", \"/melo/geometry\", \"com.melo.Geometry\", \"Report\", \"moved\");\n"
        "    dragOrigin = null;\n"
        "  }\n"
        "  report();\n"
        "};\n"
        "const arm = (w) => {\n"
        "  if (w.pid !== %1) return;\n"
        "  if (w.caption === \"melo\") main = w;\n"
        "  else if (w.caption === \"melo-mini\") mini = w;\n"
        "  else return;\n"
        "  w.interactiveMoveResizeFinished.connect(() => finished(w));\n"
        "  if (%4) w.interactiveMoveResizeStepped.connect((g) => callDBus(\"%2\", \"/melo/geometry\", \"com.melo.Geometry\", \"ReportStep\",\n"
        "    [w.caption, Math.round(g.width / k), Math.round(g.height / k), Date.now()].join(\",\")));\n"
        "  if (%4) w.frameGeometryChanged.connect(() => { if (!w.resize) return; const p = w.frameGeometry;\n"
        "    callDBus(\"%2\", \"/melo/geometry\", \"com.melo.Geometry\", \"ReportPlace\",\n"
        "      [w.caption, p.x / k, p.y / k, p.width / k, p.height / k, Date.now()].map((v, i) => i === 0 ? v : Math.round(v * 10) / 10).join(\",\")); });\n"
        "  w.interactiveMoveResizeStarted.connect(() => started(w));\n"
        "  report();\n"
        "};\n"
        "for (const w of workspace.windowList()) arm(w);\n"
        "workspace.windowAdded.connect(arm);\n")
        .arg(QString::number(QCoreApplication::applicationPid()), geoService_,
             kwinScaleJs(), qEnvironmentVariableIsSet("MELO_GEOM_DEBUG") ? QStringLiteral("true") : QStringLiteral("false")), false);
}

bool WindowController::reportMainGeometry() {
    if (!kwinAvailable_ || geoService_.isEmpty()) return false;
    return runKwinScriptAsync(findWindowsPrelude() + QStringLiteral(
        "if (main) {\n"
        "  const g = main.frameGeometry;\n"
        "  const q = (v) => Math.round(v / k);\n"
        "  const c = workspace.cursorPos;\n"
        "  const inR = (r) => c.x >= r.x && c.x <= r.x + r.width\n"
        "                  && c.y >= r.y && c.y <= r.y + r.height;\n"
        "  const inside = inR(g) || (mini && inR(mini.frameGeometry)) ? 1 : 0;\n"
        "  callDBus(\"%1\", \"/melo/geometry\",\n"
        "           \"com.melo.Geometry\", \"Report\",\n"
        "           q(g.x) + \",\" + q(g.y) + \",\" + q(g.width) + \",\" + q(g.height) + \",\" + inside\n"
        "           + (mini ? \",\" + q(mini.frameGeometry.x) + \",\" + q(mini.frameGeometry.y) : \"\"));\n"
        "}\n").arg(geoService_));
}

QString WindowController::windowGeometryScript(const QStringList& captions,
                                               qint64 pid, const QString& service,
                                               const QString& scale) {
    QJsonObject want;
    for (const QString& c : captions) if (!c.isEmpty()) want.insert(c, 1);
    QString json = QString::fromUtf8(QJsonDocument(want).toJson(QJsonDocument::Compact));
    json.replace(QChar(0x2028), QLatin1String("\\u2028"));
    json.replace(QChar(0x2029), QLatin1String("\\u2029"));

    return QStringLiteral(
        "const want = %1;\n"
        "const k = %4;\n"
        "const report = (w) => {\n"
        "  const g = w.frameGeometry;\n"
        "  const q = (v) => Math.round(v / k);\n"
        "  callDBus(\"%3\", \"/melo/geometry\",\n"
        "           \"com.melo.Geometry\", \"ReportWindow\",\n"
        "           w.caption + \",\" + q(g.x) + \",\" + q(g.y) + \",\"\n"
        "                     + q(g.width) + \",\" + q(g.height));\n"
        "};\n"
        "const arm = (w) => {\n"
        "  if (w.pid !== %2) return;\n"
        "  if (!Object.prototype.hasOwnProperty.call(want, w.caption)) return;\n"
        "  w.interactiveMoveResizeFinished.connect(() => report(w));\n"
        "  report(w);\n"
        "};\n"
        "for (const w of workspace.windowList()) arm(w);\n"
        "workspace.windowAdded.connect(arm);\n")
        .arg(json, QString::number(pid), service, scale);
}

void WindowController::unloadWindowWatcher() {
    dropScript(QStringLiteral("watchwin"));
}

bool WindowController::setPluginWindowsAlwaysUp(const QStringList& captions, bool on) {
    if (!kwinAvailable_) return false;
    QStringList wanted = captions;
    wanted.removeAll(QString());

    QString body;
    if (on && !wanted.isEmpty()) {
        QStringList quoted;
        for (const QString& c : wanted)
            quoted << QStringLiteral("\"%1\"").arg(QString(c).replace(u'"', QStringLiteral("\\\"")));
        body = QStringLiteral(
            "const pid = %1;\n"
            "const caps = [%2];\n"
            "const hold = (w) => {\n"
            "  if (w.pid !== pid || caps.indexOf(w.caption) < 0) return;\n"
            "  w.keepAbove = true;\n"
            "  w.minimizedChanged.connect(() => { if (w.minimized) w.minimized = false; });\n"
            "  if (w.minimized) w.minimized = false;\n"
            "};\n"
            "for (const w of workspace.windowList()) hold(w);\n"
            "workspace.windowAdded.connect(hold);\n")
            .arg(QString::number(QCoreApplication::applicationPid()), quoted.join(u','));
    }
    const QString kind = QStringLiteral("alwaysup");
    const bool loaded = keptLoaded(kind);
    if (loaded && body == kept_.value(kind).body) return true;

    if (loaded) {
        dropScript(kind);
        if (!wanted.isEmpty()) {
            QStringList clear;
            for (const QString& c : wanted)
                clear << QStringLiteral("\"%1\"").arg(QString(c).replace(u'"', QStringLiteral("\\\"")));
            runKwinScript(QStringLiteral(
                "const caps = [%1];\n"
                "for (const w of workspace.windowList())\n"
                "  if (w.pid === %2 && caps.indexOf(w.caption) >= 0) w.keepAbove = false;\n")
                .arg(clear.join(u','), QString::number(QCoreApplication::applicationPid())));
        }
    }
    if (body.isEmpty()) return true;
    return keepScript(kind, body);
}

bool WindowController::watchWindowGeometry(const QStringList& captions) {
    if (!kwinAvailable_) return false;
    const QString body = windowGeometryScript(captions, QCoreApplication::applicationPid(),
                                              geoService_, kwinScaleJs());
    const QString kind = QStringLiteral("watchwin");
    if (keptLoaded(kind) && body == kept_.value(kind).body) return true;
    unloadWindowWatcher();
    QStringList wanted = captions;
    wanted.removeAll(QString());
    if (wanted.isEmpty()) return true;
    if (geoService_.isEmpty()) return false;
    return keepScript(kind, body);
}

static QString areaAtJs() {
    return QStringLiteral(
        "const areaAt = (w, x, y, gw, gh) => {\n"
        "  const cx = x + gw / 2, cy = y + gh / 2;\n"
        "  try {\n"
        "    for (const s of workspace.screens) {\n"
        "      const r = s.geometry;\n"
        "      if (cx >= r.x && cx < r.x + r.width && cy >= r.y && cy < r.y + r.height)\n"
        "        return workspace.clientArea(KWin.MaximizeArea, s, workspace.currentDesktop);\n"
        "    }\n"
        "  } catch (e) {}\n"
        "  try { return workspace.clientArea(KWin.MaximizeArea, w); } catch (e) {}\n"
        "  return w.output ? w.output.geometry : null;\n"
        "};\n");
}

static QString mainPositionJs(int x, int y, bool maximize) {
    return findWindowsPrelude() + areaAtJs() + QStringLiteral(
        "if (main) {\n"
        "  const g = main.frameGeometry;\n"
        "  let nx = %1 * k, ny = %2 * k;\n"
        "  const a = areaAt(main, nx, ny, g.width, g.height);\n"
        "  if (a && a.width > 0 && a.height > 0) {\n"
        "    nx = Math.max(a.x, Math.min(nx, a.x + a.width - g.width));\n"
        "    ny = Math.max(a.y, Math.min(ny, a.y + a.height - g.height));\n"
        "  }\n"
        "  main.frameGeometry = { x: nx, y: ny, width: g.width, height: g.height };\n"
        "  if (%3) main.setMaximize(true, true);\n"
        "}\n").arg(x).arg(y).arg(maximize ? QStringLiteral("true") : QStringLiteral("false"));
}

bool WindowController::applyMainPosition(int x, int y, bool maximize) {
    if (!kwinAvailable_) return false;
    return runKwinScript(mainPositionJs(x, y, maximize));
}

void WindowController::applyMainPositionThen(int x, int y, bool maximize, const QJSValue& then) {
    const auto call = [then] { if (then.isCallable()) then.call(); };
    if (!kwinAvailable_ || !runKwinScriptAsync(mainPositionJs(x, y, maximize), this, [this, call](bool) {
            QMetaObject::invokeMethod(this, call, Qt::QueuedConnection); }))
        call();
}


bool WindowController::applyMiniGeometry(int x, int y, int w, int h) {
    if (!kwinAvailable_) return false;
    return runKwinScript(findWindowsPrelude() + areaAtJs() + QStringLiteral(
        "if (mini) {\n"
        "  const gw = %3 * k, gh = %4 * k;\n"
        "  let nx = %1 * k, ny = %2 * k;\n"
        "  const a = areaAt(mini, nx, ny, gw, gh);\n"
        "  if (a && a.width > 0 && a.height > 0) {\n"
        "    nx = Math.max(a.x, Math.min(nx, a.x + a.width - gw));\n"
        "    ny = Math.max(a.y, Math.min(ny, a.y + a.height - gh));\n"
        "  }\n"
        "  mini.frameGeometry = { x: nx, y: ny, width: gw, height: gh };\n"
        "}\n").arg(x).arg(y).arg(w).arg(h));
}

bool WindowController::applyMainGeometry(int x, int y, int w, int h) {
    if (!kwinAvailable_) return false;
    return runKwinScript(findWindowsPrelude() + QStringLiteral(
        "if (main) main.frameGeometry = { x: %1 * k, y: %2 * k, width: %3 * k, height: %4 * k };\n")
        .arg(x).arg(y).arg(w).arg(h));
}

void WindowController::toggleMaximized(QQuickWindow* win) {
    if (!win) return;
    if (win->visibility() == QWindow::Maximized) win->showNormal();
    else win->showMaximized();
}
