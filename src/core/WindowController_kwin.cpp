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

// KWin may not answer, and this is the GUI thread. QDBusInterface introspects
// synchronously on construction and its calls wait D-Bus's default 25 s, so a
// wedged compositor would freeze melo. KWinObject sends without introspection
// and bounds every wait.
namespace {

constexpr int kKWinTimeoutMs = 3000;

// Scripts loaded without waiting: KWin answers loadScript with the id that run needs,
// so each one's run is sent from its reply, in the order the loads went out.
struct PendingLoad {
    QDBusPendingCallWatcher* watcher = nullptr;
    std::function<void(int id, const QString& error)> loaded;
    bool handled = false;
};
std::deque<PendingLoad*>& pendingLoads() { static std::deque<PendingLoad*> q; return q; }

// Handles every reply up to and including `upTo` (all of them for null), waiting
// for any not yet in: what is sent from a reply then goes out before anything after.
void handleLoads(PendingLoad* upTo) {
    auto& q = pendingLoads();
    while (!q.empty()) {
        PendingLoad* p = q.front();
        q.pop_front();
        p->watcher->waitForFinished();
        const QDBusPendingReply<int> r = *p->watcher;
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

// Each distinct KWin error once a session: a refused load repeats on every switch.
bool firstTime(const QString& what) {
    static QSet<QString> seen;
    if (seen.contains(what)) return false;
    seen.insert(what);
    return true;
}

// Script files go in one folder per session bus, so a dead melo's are unloaded only
// from the KWin they were loaded into.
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

// Replies still to act on, in the order their calls went out.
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

// Sent now, answered whenever: `done` runs on the reply (empty error: it succeeded)
// unless `ctx` is gone.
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

// A run KWin answered with an error (its 3 s timeout, KWin gone): the script did not run.
void warnRunFailed(const QString& name, const QString& error) {
    if (error.isEmpty() || !firstTime(QStringLiteral("run ") + error)) return;
    std::fprintf(stderr, "[kwin] run of script %s failed: %s\n", qPrintable(name), qPrintable(error));
}

// Before a call that waits: every script sent so far has loaded and run, as when
// each of them waited.
void finishAll() {
    handleLoads(nullptr);
    while (!pendingReplies().empty()) {
        PendingReply* p = pendingReplies().front();
        p->watcher->waitForFinished();
        handleReply(p);
        handleLoads(nullptr);
    }
}

// KWin numbers a script by how many are loaded, so a new one can get the number of one
// still loaded and land on its D-Bus path: run there starts nothing, and stop deletes the
// other one (if that is the main watcher, every resize stays held). Scripts are unloaded by name
// only, and a load given a number melo holds is loaded again under another name.
std::map<QString, int>& ownIds() { static std::map<QString, int> m; return m; }
std::multiset<int>& retiringIds() { static std::multiset<int> s; return s; }
constexpr int kLoadAttempts = 8;
constexpr int kRetireMs = 150;    // KWin deletes an unloaded script on a later turn of its loop

// Numbers other clients' scripts hold (a dead melo's watchers, a probe), from KWin's
// /Scripting/Script<n> objects: a load given one of them never runs either.
std::set<int>& foreignIds() { static std::set<int> s; return s; }
void refreshForeignIdsSoon();

bool idTaken(int id) {
    if (retiringIds().count(id)) return true;
    for (const auto& [name, held] : ownIds()) if (held == id) return true;
    if (foreignIds().count(id)) { refreshForeignIdsSoon(); return true; }
    return false;
}

// Introspect's child nodes, less melo's own numbers
void setForeignIds(const QString& xml) {
    std::set<int> s;
    static const QRegularExpression node(QStringLiteral("<node name=\"Script(\\d+)\""));
    for (auto it = node.globalMatch(xml); it.hasNext();) s.insert(it.next().captured(1).toInt());
    for (const auto& [name, held] : ownIds()) s.erase(held);
    for (const int r : retiringIds()) s.erase(r);
    if (s != foreignIds() && qEnvironmentVariableIsSet("MELO_GEOM_DEBUG")) {
        QStringList l;
        for (const int i : s) l << QString::number(i);
        std::fprintf(stderr, "[kwin] script numbers held by others: %s\n", qPrintable(l.join(QLatin1Char(' '))));
    }
    foreignIds() = std::move(s);
}

QDBusMessage introspectScripting() {
    return QDBusMessage::createMethodCall(QStringLiteral("org.kde.KWin"), QStringLiteral("/Scripting"),
                                          QStringLiteral("org.freedesktop.DBus.Introspectable"),
                                          QStringLiteral("Introspect"));
}

void refreshForeignIds(std::function<void()> done = {}) {
    auto* w = new QDBusPendingCallWatcher(QDBusConnection::sessionBus().asyncCall(introspectScripting(), kKWinTimeoutMs), qApp);
    QObject::connect(w, &QDBusPendingCallWatcher::finished, w, [w, done] {
        const QDBusPendingReply<QString> r = *w;
        if (r.isValid()) setForeignIds(r.value());
        w->deleteLater();
        if (done) done();
    });
}

// A taken number was skipped: the set is asked again within a second, so a number
// whose script has gone stops costing a load. 1 s: at most one Introspect a second.
void refreshForeignIdsSoon() {
    static bool queued = false;
    if (queued || !qApp) return;
    queued = true;
    QTimer::singleShot(1000, qApp, [] { queued = false; refreshForeignIds(); });
}


QString attemptName(const QString& name, int attempt) {
    return attempt == 0 ? name : name + QStringLiteral("-r%1").arg(attempt);
}

QDBusMessage kwinUnloadMessage(const QString& name) {
    return kwinMessage(QStringLiteral("/Scripting"), QStringLiteral("org.kde.kwin.Scripting"),
                       QStringLiteral("unloadScript"), {name});
}

// The name leaves melo's numbers; its number stays taken until KWin has deleted it.
void forgetScript(const QString& name) {
    const auto it = ownIds().find(name);
    if (it == ownIds().end()) return;
    const int id = it->second;
    ownIds().erase(it);
    if (!qApp) return;
    retiringIds().insert(id);
    QTimer::singleShot(kRetireMs, qApp, [id] {
        const auto r = retiringIds().find(id);
        if (r != retiringIds().end()) retiringIds().erase(r);
    });
}

void unloadScriptAsync(const QString& name, std::function<void()> done = {});

void loadScriptAsyncTry(const QString& path, const QString& name, int attempt, QStringList duds,
                        std::function<void(int id, const QString& error, const QString& as)> loaded) {
    auto* p = new PendingLoad;
    const QString as = attemptName(name, attempt);
    p->loaded = [path, name, attempt, duds, as, loaded = std::move(loaded)](int id, const QString& error) mutable {
        if (id >= 0 && idTaken(id) && attempt + 1 < kLoadAttempts) {
            if (qEnvironmentVariableIsSet("MELO_GEOM_DEBUG"))
                std::fprintf(stderr, "[kwin] %s got script number %d, which melo holds; loading it again\n",
                             qPrintable(as), id);
            duds << as;   // stays loaded, so the next load gets a higher number
            loadScriptAsyncTry(path, name, attempt + 1, duds, std::move(loaded));
            return;
        }
        if (id >= 0) ownIds()[as] = id;
        for (const QString& d : duds) unloadScriptAsync(d);
        loaded(id, error, as);
    };
    p->watcher = new QDBusPendingCallWatcher(QDBusConnection::sessionBus().asyncCall(
        kwinMessage(QStringLiteral("/Scripting"), QStringLiteral("org.kde.kwin.Scripting"),
                    QStringLiteral("loadScript"), {path, as}), kKWinTimeoutMs), qApp);
    pendingLoads().push_back(p);
    QObject::connect(p->watcher, &QDBusPendingCallWatcher::finished, p->watcher, [p] {
        // a waiting call before it may have handled it already
        const auto& q = pendingLoads();
        if (std::find(q.begin(), q.end(), p) != q.end()) handleLoads(p);
    });
}

void unloadScriptAsync(const QString& name, std::function<void()> done) {
    if (name.isEmpty()) return;
    forgetScript(name);
    sendKWin(kwinUnloadMessage(name), nullptr, std::move(done));
}

// `loaded` gets the name the script went in under: the one that unloads it.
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
        // a call that waits goes after every script already sent
        finishAll();
        QDBusMessage m = QDBusMessage::createMethodCall(
            QStringLiteral("org.kde.KWin"), path_, iface_, method);
        m.setArguments(QVariantList{arg(std::forward<Args>(args))...});
        return QDBusConnection::sessionBus().call(m, QDBus::Block, kKWinTimeoutMs);
    }

private:
    // A string literal would otherwise become a QVariant holding a const char*,
    // which has no D-Bus type and fails at marshalling, not at compile time.
    static QVariant arg(const char* v) { return QVariant(QString::fromUtf8(v)); }
    template <typename T>
    static QVariant arg(T&& v) { return QVariant::fromValue(std::forward<T>(v)); }

    QString path_;
    QString iface_;
};

// Unloads by name, never by the numbered path (see ownIds). Empty names are ignored.
void unloadScript(const QString& name) {
    if (name.isEmpty()) return;
    forgetScript(name);
    KWinObject(QStringLiteral("/Scripting"), QStringLiteral("org.kde.kwin.Scripting")).call("unloadScript", name);
}

// loadScript and run, waiting for both. -1 when KWin refused it (`error` says why);
// `name` becomes the name it went in under.
int loadAndRun(const QString& path, QString& name, QString* error = nullptr) {
    const KWinObject scripting(QStringLiteral("/Scripting"), QStringLiteral("org.kde.kwin.Scripting"));
    QStringList duds;
    int id = -1;
    QString as;
    for (int attempt = 0; attempt < kLoadAttempts; ++attempt) {
        as = attemptName(name, attempt);
        const QDBusReply<int> r = scripting.call("loadScript", path, as);
        id = r.isValid() ? r.value() : -1;
        if (id < 0) {
            if (error) *error = r.isValid() ? QString() : r.error().message();
            break;
        }
        if (!idTaken(id) || attempt + 1 == kLoadAttempts) break;
        if (qEnvironmentVariableIsSet("MELO_GEOM_DEBUG"))
            std::fprintf(stderr, "[kwin] %s got script number %d, which melo holds; loading it again\n",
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

// Scripts of melos that ended without unloading them (killed, crashed) stay loaded in
// KWin for its whole session and hold script numbers. Their files name them: each
// file in `dir` of a pid no longer running is unloaded under every name melo tries.
void unloadDeadMelosScripts(const QString& dir) {
    static const QRegularExpression file(QStringLiteral("^melo-kwin-(?:[a-z]+-)?a?(\\d+)-\\d+\\.js$"));
    const QStringList names = QDir(dir).entryList({QStringLiteral("melo-kwin-*.js")}, QDir::Files);
    int n = 0;
    for (const QString& f : names) {
        const auto m = file.match(f);
        if (!m.hasMatch()) continue;
        const pid_t pid = pid_t(m.captured(1).toLongLong());
        if (pid <= 0 || pid == pid_t(QCoreApplication::applicationPid())) continue;
        if (::kill(pid, 0) == 0 || errno == EPERM) continue;   // running
        const QString base = QFileInfo(f).completeBaseName();
        for (int attempt = 0; attempt < kLoadAttempts; ++attempt)
            sendKWin(kwinUnloadMessage(attemptName(base, attempt)));
        QFile::remove(dir + QLatin1Char('/') + f);
        ++n;
    }
    if (n) std::fprintf(stderr, "[kwin] unloaded the scripts of %d files left by melos that are gone\n", n);
}

}  // namespace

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
// melo's own blur: Wayland protocols and/or the X11 property. KF6 covers both
// where it is the fallback, so the X11 path alone does not replace it.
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
    // the filter feeds anyShown as well as dprGeneration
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
        // Ask the bus, not KWin: whether a name is on the bus is a question
        // for the bus daemon, which always answers, so "is KWin here?" cannot
        // hang at startup.
        auto* bus = QDBusConnection::sessionBus().interface();
        const bool onBus = bus && bus->isServiceRegistered(QStringLiteral("org.kde.KWin"));
        const QString session = qEnvironmentVariable("KDE_SESSION_VERSION");
        bool known = false;
        session.trimmed().toInt(&known);
        // no session version: KWin's own, bounded so a busy KWin cannot stall startup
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
    // built without the QtGui private headers: no xdg_toplevel to send it on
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
        // Fallback only: KWin folded contrast into the blur effect, so this says
        // no where contrast works; contrastAvailable() asks the protocol first.
        // Never loadEffect("contrast"): it would change every window's drawing
        // for the session, and a melo theme setting is not consent to that.
        const KWinObject fx("/Effects", "org.kde.kwin.Effects");
        QDBusReply<QStringList> effects = fx.call("listOfEffects");
        if (effects.isValid() && effects.value().contains(QStringLiteral("contrast")))
            contrastAvailable_ = true;
    }
    // KWin scripts report geometry to this pid-unique name. Not the MPRIS name,
    // which only the first melo owns: a second instance's geometry would land in
    // the first's saved position. Falls back to the unique ":1.x" name; the
    // well-known one is only for busctl.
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
    opacityCheck_ = new QTimer(this);
    opacityCheck_->setSingleShot(true);
    connect(opacityCheck_, &QTimer::timeout, this, &WindowController::checkOpacities);
    if (kwinAvailable_) {
        unloadDeadMelosScripts(kwinScriptDir());
        finishAll();
        // the numbers other scripts hold, before melo's first load; bounded like supportInformation
        const QDBusReply<QString> r = QDBusConnection::sessionBus().call(introspectScripting(), QDBus::Block, 500);
        if (r.isValid()) setForeignIds(r.value());
    }
    // loaded before any window exists, so none reaches the taskbar
    if (kwinAvailable_) watchPopupWindows(true);
#ifdef MELO_X11
    // the windows KWin's scripts set the opacity of are left to them
    if (isX11_)
        x11HideUntilDrawn(kwinAvailable_ ? QStringList{QStringLiteral("melo"), QStringLiteral("melo-mini"),
                                                      QStringLiteral("melo-queue"), QStringLiteral("melo-vis"),
                                                      QStringLiteral("melo-video")}
                                         : QStringList{});
    // without KWin's script, melo stays one taskbar entry through the EWMH hint
    if (isX11_ && !kwinAvailable_)
        x11SkipTaskbar({QStringLiteral("melo-mini"), QStringLiteral("melo-queue"),
                        QStringLiteral("melo-vis"), QStringLiteral("melo-video")});
#endif
}

// KWin's script registry is session-global and keyed by plugin name, not path.
// A script loaded without a name cannot be unloaded, and makes every later
// unnamed loadScript return -1, in every melo. Always load and unload by name.
static QString kwinScriptName(const QString& path) {
    return QFileInfo(path).completeBaseName();
}

// Callers treat false as "KWin is not here", so a refused load is logged
// here or it goes unseen. An empty error: KWin answered, with -1.
static void warnLoadRefused(const QString& name, const QString& error) {
    if (!firstTime(QStringLiteral("load ") + error)) return;
    std::fprintf(stderr, "[melo] KWin refused to load script '%s' (%s) — window placement and "
                         "the mini/full opacity swap will not run\n",
                 name.toUtf8().constData(),
                 error.isEmpty() ? "already loaded under this name" : error.toUtf8().constData());
}

WindowController::~WindowController() {
    finishAll();   // names still on their way back are needed to unload
    const auto unload = [](int id, const QString& path, const QString& name) {
        if (id < 0) return;
        unloadScript(name);
        QFile::remove(path);
    };
    unload(watchScriptId_, watchScriptPath_, watchScriptName_);
    unload(winWatchScriptId_, winWatchScriptPath_, winWatchScriptName_);
    unload(pluginGlueScriptId_, pluginGlueScriptPath_, pluginGlueScriptName_);
    unload(glueScriptId_, glueScriptPath_, glueScriptName_);
    unload(pinHoldScriptId_, pinHoldScriptPath_, pinHoldScriptName_);
    unload(popupWatchId_, popupWatchPath_, popupWatchName_);
    unload(alwaysUpScriptId_, alwaysUpScriptPath_, alwaysUpScriptName_);
}

#ifdef MELO_X11
// the shape WindowShapeItem holds back while a resize is in progress is the whole plane
static QRegion heldShape(QQuickWindow* win) {
    return win->property("meloShapeHeld").toBool() ? QRegion() : win->property("meloShape").value<QRegion>();
}
#endif

void WindowController::setInputEnabled(QQuickWindow* win, bool enabled) {
    if (!win) return;
#ifdef MELO_X11
    // setMask is the X bounding shape, which clips drawing too. KWin reveals a
    // window by opacity in one script, and a window still shaped off-surface
    // would show nothing until its mask call reached the X server.
    if (isX11_ && kwinAvailable_) {
        win->setProperty("meloInputOff", false);
        win->setMask(meloWindowMask(heldShape(win)));
        const QRegion none;
        x11SetInputShape(win, enabled ? nullptr : &none);
        return;
    }
#endif
    // Input back is the window's shape (WindowShapeItem keeps it on the
    // window), not the whole rectangle, which a null QRegion is; a region
    // fully off the surface makes every pixel click-through.
    win->setProperty("meloInputOff", !enabled);
    const QRegion want = enabled ? meloWindowMask(win->property("meloShape").value<QRegion>())
                                 : QRegion(-100, -100, 1, 1);
    applyWindowMask(win, want, isWayland_);
}

// X11 without KWin takes setMask as the bounding shape, which clips drawing too
bool WindowController::inputClipsDrawing() const {
#ifdef MELO_X11
    if (isX11_ && kwinAvailable_) return false;
#endif
    return QGuiApplication::platformName() == QLatin1String("xcb");
}

void WindowController::setInputRegion(QQuickWindow* win, int x, int y, int w, int h) {
    if (!win) return;
#ifdef MELO_X11
    if (isX11_ && kwinAvailable_) {   // see setInputEnabled
        win->setProperty("meloInputOff", false);
        win->setMask(meloWindowMask(heldShape(win)));
        const QRegion r(x, y, w, h);
        x11SetInputShape(win, &r);
        return;
    }
#endif
    // a region of the caller's own, which a shape change must not replace
    win->setProperty("meloInputOff", true);
    applyWindowMask(win, QRegion(x, y, w, h), isWayland_);
}

// A rounded-rect region so the blur follows the window's rounded corners
// instead of frosting the square area behind them. r<=0 -> plain rect.
// Only setBlurRegion calls this, and only on the two paths that have a
// compositor to call — the stub build below has neither.
#if defined(MELO_OWN_BLUR) || defined(HAVE_KWINDOWSYSTEM)
static QRegion roundedRegion(int x, int y, int w, int h, int r) {
    return meloRoundedRegion(QRect(x, y, w, h), r);
}
#endif
#ifdef MELO_OWN_BLUR
// Wayland first (a MELO_NATIVE_BLUR build), then the X11 property (MELO_X11);
// each instance() is null off its platform.
void WindowController::setBlurBehind(QQuickWindow* win, bool on) {
    if (!win) return;
    // An empty region means the whole surface and follows every resize by itself.
    // A rounded region would need re-cutting on every resize, committed on a
    // frame, to keep blur off 3.4 px² per corner at a 4px radius, which the
    // window paints its own rounded background over anyway. A shaped window is the
    // exception: WindowShapeItem re-cuts "meloShape" on every resize and
    // the backend re-sends it.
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
// Contrast is Wayland-only here: KWin 6.6 and older, through its own protocol.
void WindowController::setBackgroundContrast(QQuickWindow* win, bool on,
                                             double contrast, double saturation) {
    setContrastRegion(win, on, contrast, saturation, QRegion());
}
void WindowController::setContrastRegion(QQuickWindow* win, bool on, double contrast, double saturation,
                                         const QRegion& region) {
#ifdef MELO_NATIVE_BLUR
    auto* wb = WaylandBlur::instance();
    if (!wb || !win) return;
    // Neutral values send no contrast object: KWin treats its mere existence as
    // an override, so sending 1.0 would replace the user's global blur
    // saturation for melo's window alone.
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
// On Wayland the bound contrast global is the answer. The D-Bus effect list
// counts only without a Wayland connection, and never on X11, where melo
// sends no contrast.
bool WindowController::contrastAvailable() const {
#ifdef MELO_NATIVE_BLUR
    if (auto* wb = WaylandBlur::instance()) return wb->contrastAvailable();
#endif
    return isX11_ ? false : contrastAvailable_;
}
#elif defined(HAVE_KWINDOWSYSTEM)
void WindowController::setBlurBehind(QQuickWindow* win, bool on) {
    // no region: the whole window, which needs no keeping in sync. See the
    // native path above for why the rounded one is not worth what it costs.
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
// Read when asked, never announced: KWindowEffects has no change signal.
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

void WindowController::copyToClipboard(const QString& text) {
    if (auto* cb = QGuiApplication::clipboard()) cb->setText(text);
}

void WindowController::openFile(const QString& path) {
    if (meloRefuseFromPlugin("WindowCtl.openFile")) return;
    // the desktop's opener (Qt's, or the portal's) asks which app on Plasma; xdg-open
    // opens the default one. melo's own libraries must not reach the app.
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

// Run a KWin script. Unique path and unique name per call: KWin keys its
// registry on the name (see kwinScriptName), so reusing one is a silent -1.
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
    // blocking: geometry applied when this returns
    const bool ok = loadAndRun(path, name, &error) >= 0;
    if (!ok) warnLoadRefused(name, error);
    unloadScript(name);
    QFile::remove(path);
    return ok;
}

// runKwinScript without waiting: the GUI thread goes on while KWin runs it, and
// `done` (if given) runs once it has. A call that waits sends after it.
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
        // KWin reads the file on a thread and answers run once the script has run: an
        // unload sent before that answer deletes it unrun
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

// KWin units per Qt unit, as a JS expression. Wayland: both are logical
// pixels. X11: KWin counts X pixels over its Xwayland scale (1 on Plasma X11),
// Qt counts X pixels over its DPR from Xft.dpi, and they need not match (1.9
// against 1.75 on a 1.9 output with Xft.dpi 168). Both span the same desktop,
// so its width in each is the ratio. Every coordinate into or out of a script
// goes through it, so melo sees Qt units only.
static QString kwinScaleJs() {
    if (QGuiApplication::platformName() != QLatin1String("xcb")) return QStringLiteral("1");
    const QScreen* screen = QGuiApplication::primaryScreen();
    const int qtW = screen ? screen->virtualSize().width() : 0;
    if (qtW <= 0) return QStringLiteral("1");
    return QStringLiteral("(workspace.virtualScreenSize.width / %1)").arg(qtW);
}

// Captions are the identity, so every melo window needs a title: X11 captions
// an untitled one "melo" (Qt falls back to the application name), and KWin
// then matches it as the main window.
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
    // Whose width wins: the caller's, since QML may have just set a width
    // the compositor has not seen, and g.width would write the mini bar's
    // width back over it.
    return runKwinScript(findWindowsPrelude() + followMainJs(barHeight, width, height));
}

// The popup host's rectangle for a side, shared with the glue script; and the
// room above the bar, reported to melo.
// On X11 the host spans the work area: KWin shows a moved X window's old picture
// until it redraws, so a host moved at each drag's start and end would flash.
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

// a caption as a JS string literal, from melo's own fixed set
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

bool WindowController::watchPopupWindows(bool on, bool hideMain) {
    if (!kwinAvailable_) return false;
    if (!on || popupWatchId_ >= 0) {
        if (popupWatchId_ >= 0) {
            unloadScript(popupWatchName_);
            QFile::remove(popupWatchPath_);
            popupWatchId_ = -1;
            popupWatchName_.clear();
        }
        if (!on) return true;
    }
    static int seq = 0;
    popupWatchPath_ = kwinScriptDir()
                      + QStringLiteral("/melo-kwin-popup-%1-%2.js")
                            .arg(QCoreApplication::applicationPid()).arg(++seq);
    popupWatchName_ = kwinScriptName(popupWatchPath_);
    QFile f(popupWatchPath_);
    if (!f.open(QIODevice::WriteOnly | QIODevice::Truncate)) return false;
    // Near the bar: its foot within 80 px of the bar's top, either side, and over
    // at least a third of the bar's width. The bar is looked up per report: the
    // script loads at startup, before the bar's window exists.
    f.write((findWindowsPrelude() + QStringLiteral(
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
        // melo is the one taskbar entry; a transparent window stays out of Alt+Tab too
        "function list(w) { w.skipTaskbar = true; w.skipPager = true; w.skipSwitcher = w.opacity < 0.5;\n"
        "  if (w === workspace.activeWindow && w.opacity >= 0.5) lastOpaque = w; }\n"
        "function hook(w) {\n"
        "  if (w && w.pid === %2 && (hiddenCaps.includes(w.caption)\n"
        "                            || w.caption.startsWith(\"melo-plugin-\"))) {\n"
        "    list(w);\n"
        "    w.opacityChanged.connect(() => list(w));\n"
        "  }\n"
        "  if (w && w.pid === %2 && [\"melo-queue\", \"melo-vis\", \"melo-video\"].includes(w.caption))\n"
        "  {\n"
        "    w.interactiveMoveResizeFinished.connect(() => report(w));\n"
        "    w.interactiveMoveResizeStarted.connect(() => { if (w.resize)\n"
        "      callDBus(\"%1\", \"/melo/geometry\", \"com.melo.Geometry\", \"ReportPopupStart\", w.caption); });\n"
        // MELO_GEOM_DEBUG: each size KWin asks for through a resize, for the trace
        "    if (%3) w.interactiveMoveResizeStepped.connect((g) => callDBus(\"%1\", \"/melo/geometry\", \"com.melo.Geometry\", \"ReportStep\",\n"
        "      [w.caption, Math.round(g.width / k), Math.round(g.height / k), Date.now()].join(\",\")));\n"
        "    if (%3) w.frameGeometryChanged.connect(() => { if (!w.resize) return; const p = w.frameGeometry;\n"
        "      callDBus(\"%1\", \"/melo/geometry\", \"com.melo.Geometry\", \"ReportPlace\",\n"
        "        [w.caption, p.x / k, p.y / k, p.width / k, p.height / k, Date.now()].map((v, i) => i === 0 ? v : Math.round(v * 10) / 10).join(\",\")); });\n"
        "  }\n"
        "}\n"
        "for (const w of workspace.windowList()) hook(w);\n"
        // A prebuilt-but-closed window (opacity 0) must not steal focus when it maps:
        // KWin auto-activates same-PID toplevels on add, so hand activation back to
        // whichever visible window held it.
        "function keepOpaqueActive(w) {\n"
        "  if (w && w.pid === %2 && w.opacity < 0.5 && hiddenCaps.includes(w.caption)) {\n"
        "    if (lastOpaque && lastOpaque !== w && lastOpaque.opacity >= 0.5) workspace.activeWindow = lastOpaque;\n"
        "    return;\n"
        "  }\n"
        "  if (w && w.opacity >= 0.5) lastOpaque = w;\n"
        "}\n"
        "workspace.windowActivated.connect(keepOpaqueActive);\n"
        // The bar and the detached windows map hidden; on X11 a window shows black
        // until melo has drawn it and set its opacity, so they start at 0 and melo
        // reveals them. Only for a new window: this script reloads at startup over
        // windows already shown.
        "workspace.windowAdded.connect((w) => {\n"
        "  if (w && w.pid === %2 && hiddenCaps.includes(w.caption)) { w.opacity = 0; if (workspace.activeWindow === w) keepOpaqueActive(w); }\n"
        "  if (w && w.pid === %2 && w.caption === \"melo\" && %4) w.opacity = 0;\n"
        "  hook(w);\n"
        "});\n").arg(geoService_, QString::number(QCoreApplication::applicationPid()),
                                                 qEnvironmentVariableIsSet("MELO_GEOM_DEBUG") ? QStringLiteral("true") : QStringLiteral("false"),
                                                 isX11_ || hideMain ? QStringLiteral("true") : QStringLiteral("false"))).toUtf8());
    f.close();
    QString loadError;
    const int id = loadAndRun(popupWatchPath_, popupWatchName_, &loadError);
    if (id < 0) {
        warnLoadRefused(popupWatchName_, loadError);
        popupWatchName_.clear();
        return false;
    }
    popupWatchId_ = id;
    return true;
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

// Qt 6.12's Wayland EGL context resizes the EGL window inside makeCurrent, after
// eglMakeCurrent: on NVIDIA a frame keeps the old size's back buffer but commits with
// the new size's ack and viewport, so the far edge deforms through a drag (37 of 51
// commits one size behind). QRhi also skips makeCurrent after a frame that rendered
// without presenting, so the next frame never resizes at all. On a size change this
// makes the window current once more before drawing. X11 (Mesa) also draws the first
// frame after a resize in the old buffer, and GLX skips a bind to what is already
// current, so it unbinds first.
// MELO_X11_REBIND=0 leaves X11 to the present sync alone.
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

    // Touch / non-mouse drags have no pointer button to release; delegate to Qt
    // so QWaylandInputDevice::Touch::releasePoints() clears the touch grab.
    if (QGuiApplication::mouseButtons() == Qt::NoButton && !device && src == win) {
        if (edges) win->startSystemResize(edges);
        else win->startSystemMove();
        if (display) wl_display_flush(display);
        return true;
    }

    // Use the press-only serial (QWaylandXdgSurface::move/resize passes seat->serial(),
    // which key releases and enter events overwrite) and flush immediately.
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

    // Release Qt's pointer grab targeting `src` directly. QtWayland's own
    // Pointer::releaseButtons() passes window=nullptr, which processMouseEvent()
    // resolves via topLevelAt(globalPos): whenever the cursor leaves the window's
    // (0, 0, w, h) rect before the move starts (e.g. dragging up off a title bar
    // or mini bar), topLevelAt() returns nullptr and returns early without
    // clearing the exclusive grabber, leaving MouseArea/DragHandler permanently stuck.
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
            constexpr int kUnbounded = 16777215;   // QWINDOWSIZE_MAX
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
            // posted: the press that called this is still being delivered
            QCoreApplication::postEvent(from, new QMouseEvent(QEvent::MouseButtonRelease,
                from->mapFromGlobal(g), g, Qt::LeftButton, Qt::NoButton, Qt::NoModifier));
        }
        return;
    }
#endif
    if (waylandStartMoveOrResize(win, from, Qt::Edges(edges))) return;
    win->startSystemResize(Qt::Edges(edges));
}

// N-window opacity in one script execution. Not findWindowsPrelude(), which
// hardcodes the built-in captions, but its pid guard is kept: instances share
// captions, and one melo would otherwise set another's opacity.
bool WindowController::setWindowOpacities(const QVariantList& windows, bool wait) {
    if (!kwinAvailable_) return false;
    QHash<QString, double> want;
    for (const QVariant& v : windows) {
        const QVariantMap m = v.toMap();
        const QString title = m.value(QStringLiteral("title")).toString();
        const QVariant op = m.value(QStringLiteral("opacity"));
        bool numeric = false;
        const double opacity = op.toDouble(&numeric);
        // A malformed entry is dropped, not read as 0: 0 would hide the window
        // mid-swap.
        if (title.isEmpty() || !numeric) continue;
        want.insert(title, qBound(0.0, opacity, 1.0));
        requestedOpacity_.insert(title, qBound(0.0, opacity, 1.0));
    }
    recheckShownLater();
    if (want.isEmpty()) return true;   // nothing asked for; KWin is still there
    return sendOpacities(want, wait, true);
}

static qint64 monotonicMs() {
    static QElapsedTimer clock;
    if (!clock.isValid()) clock.start();
    return clock.elapsed();
}

bool WindowController::sendOpacities(const QHash<QString, double>& want, bool wait, bool fresh) {
    // caption -> opacity as a JSON object literal (valid JS, and it quotes
    // arbitrary plugin-supplied titles) — see the U+2028 note below for the
    // one thing JSON does not do for us.
    QJsonObject o;
    for (auto it = want.cbegin(); it != want.cend(); ++it) o.insert(it.key(), it.value());
    QString json = QString::fromUtf8(QJsonDocument(o).toJson(QJsonDocument::Compact));
    // Qt's JSON writer leaves U+2028/U+2029 raw, and they are JS line
    // terminators, so one plugin window title would drop the whole script.
    json.replace(QChar(0x2028), QLatin1String("\\u2028"));
    json.replace(QChar(0x2029), QLatin1String("\\u2029"));

    // no landing pad, no report: nothing is tracked
    const bool confirm = !geoService_.isEmpty();
    const quint64 gen = confirm ? opacityConfirm_.sent(want.keys(), monotonicMs(), fresh) : 0;
    const QString js = QStringLiteral(
        "const want = %1;\n"
        "const got = {};\n"
        "for (const c of Object.keys(want)) got[c] = null;\n"
        "for (const w of workspace.windowList()) {\n"
        "  if (w.pid !== %2) continue;\n"
        // hasOwnProperty, not `want[caption] !== undefined`: plain member
        // lookup walks the prototype chain, so a window captioned "toString"
        // or "constructor" would be assigned a function as its opacity.
        "  if (!Object.prototype.hasOwnProperty.call(want, w.caption)) continue;\n"
        "  w.opacity = want[w.caption];\n"
        "  got[w.caption] = w.opacity;\n"
        "}\n"
        "if (%4) callDBus(\"%3\", \"/melo/geometry\", \"com.melo.Geometry\", \"ReportOpacity\",\n"
        "                 JSON.stringify({ g: %5, o: got }));\n")
        // One multi-argument arg(), never a chain: chained arg rescans substituted
        // text, so a "%1" in a title would eat the pid and break the script.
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
    // it ran, so its number was its own: sent again as it is
    if (!again.isEmpty()) resendOpacities(again, false);
}

void WindowController::armOpacityCheck(int ms) {
    opacityCheckAt_ = monotonicMs() + std::max(0, ms);
    opacityCheck_->start(std::max(0, ms));
}

void WindowController::checkOpacities() {
    // Fired late, the GUI thread was busy and a report may be waiting behind the timer:
    // one more turn of the event loop first. 50 ms late counts.
    if (monotonicMs() - opacityCheckAt_ > 50) { armOpacityCheck(0); return; }
    QList<OpacityConfirm::Note> notes;
    const QStringList again = opacityConfirm_.due(monotonicMs(), requestedOpacity_, &notes);
    logOpacityNotes(notes);
    // no answer: likely a script number another client holds, so the numbers are asked first
    if (!again.isEmpty()) resendOpacities(again, true);
    const int next = opacityConfirm_.nextDueMs(monotonicMs());
    if (next >= 0 && !opacityCheck_->isActive()) armOpacityCheck(next);
}

void WindowController::resendOpacities(const QStringList& captions, bool refreshNumbers) {
    const QPointer<WindowController> self(this);
    const auto send = [self, captions] {
        if (!self) return;
        // the latest request's values, read at send time
        QHash<QString, double> want;
        for (const QString& c : captions)
            if (!self->opacityConfirm_.confirmed(c) && self->requestedOpacity_.contains(c))
                want.insert(c, self->requestedOpacity_.value(c));
        if (!want.isEmpty()) self->sendOpacities(want, false, false);
    };
    if (refreshNumbers) refreshForeignIds(send);
    else send();
}

// Move N windows by caption in one script execution; Wayland clients cannot
// position themselves. Caption handling is setWindowOpacities's: JSON literal,
// U+2028/U+2029 escape, own-property lookup, pid guard, single-pass arg().
bool WindowController::moveWindows(const QVariantList& windows) {
    if (!kwinAvailable_) return false;
    QJsonObject want;
    for (const QVariant& v : windows) {
        const QVariantMap m = v.toMap();
        const QString title = m.value(QStringLiteral("title")).toString();
        bool okX = false, okY = false;
        const int x = m.value(QStringLiteral("x")).toInt(&okX);
        const int y = m.value(QStringLiteral("y")).toInt(&okY);
        // A malformed entry must not become {0,0}, which would silently park
        // a window in the screen corner.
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

// pin mode "flag": on X11 the window manager's state itself (x11SetKeepAbove), since
// toggling the Qt flag gives the window a new X window on its next show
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

// KWin raises a clicked transient's main window and all its transients with
// it. While a kept-above melo window is active, other apps' windows the main
// window passes go back over it, in their old order.
void WindowController::installPinHold() {
    if (pinHoldScriptId_ >= 0) return;
    static int seq = 0;
    pinHoldScriptPath_ = kwinScriptDir()
                         + QStringLiteral("/melo-kwin-pinhold-%1-%2.js")
                               .arg(QCoreApplication::applicationPid()).arg(++seq);
    pinHoldScriptName_ = kwinScriptName(pinHoldScriptPath_);
    QFile f(pinHoldScriptPath_);
    if (!f.open(QIODevice::WriteOnly | QIODevice::Truncate)) {
        pinHoldScriptName_.clear();
        pinHoldScriptPath_.clear();
        return;
    }
    f.write(QStringLiteral(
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
        // workspace has no stacking signal in scripts; every window has one
        "const arm = (w) => w.stackingOrderChanged.connect(changed);\n"
        "for (const w of workspace.windowList()) arm(w);\n"
        "workspace.windowAdded.connect(arm);\n")
        .arg(QCoreApplication::applicationPid()).toUtf8());
    f.close();

    QString loadError;
    const int id = loadAndRun(pinHoldScriptPath_, pinHoldScriptName_, &loadError);
    if (id < 0) {
        warnLoadRefused(pinHoldScriptName_, loadError);
        QFile::remove(pinHoldScriptPath_);
        pinHoldScriptName_.clear();
        pinHoldScriptPath_.clear();
        return;
    }
    pinHoldScriptId_ = id;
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

    if (!on) {
        if (glueScriptId_ >= 0) {
            unloadScript(glueScriptName_);
            QFile::remove(glueScriptPath_);
            glueScriptId_ = -1;
            glueScriptName_.clear();
        }
        return true;
    }
    if (glueScriptId_ >= 0) return true;   // already glued

    static int seq = 0;
    glueScriptPath_ = kwinScriptDir()
                      + QStringLiteral("/melo-kwin-glue-%1-%2.js")
                            .arg(QCoreApplication::applicationPid()).arg(++seq);
    glueScriptName_ = kwinScriptName(glueScriptPath_);
    QFile f(glueScriptPath_);
    if (!f.open(QIODevice::WriteOnly | QIODevice::Truncate)) return false;
    // Keeps main's foot on the bar's through moves and resizes. A host melo widened
    // for a drag (fitPopupHost) stays put through it and after it: the popup in it is
    // drawn against the bar's fixed side, from the bar's own width.
    f.write((findWindowsPrelude() + popupHostJs(geoService_, isX11_) + QStringLiteral(
        "let lastBarX = null;\n"
        "function glue() {\n"
        "  if (!mini || !main) return;\n"
        "  const m = mini.frameGeometry;\n"
        "  const g = main.frameGeometry;\n"
        // A move carries the host with the bar, so its picture never changes. A host
        // fitted for a resize stays put through it; one that was not (a resize KWin
        // started, Alt+drag) follows the bar per step.
        "  const resizing = mini.resize;\n"
        "  const dx = (lastBarX === null || resizing) ? 0 : m.x - lastBarX;\n"
        "  lastBarX = m.x;\n"
        "  if (resizing && g.width > m.width + 1) return;\n"
        "  const nx = resizing ? m.x : g.x + dx, ny = m.y + m.height - g.height;\n"
        "  if (g.x === nx && g.y === ny) return;   // skip no-op moves\n"
        "  main.frameGeometry = { x: nx, y: ny, width: g.width, height: g.height };\n"
        "}\n"
        // The host stays where the move or resize left it: fitting it back to the bar here
        // would move it before melo draws there, and KWin would show its last frame in the
        // new place. Only the room above the bar is refreshed.
        "function settle() {\n"
        "  if (!mini || !main) return;\n"
        "  const g = main.frameGeometry, r = hostRect(\"\");\n"
        "  if (r.height !== g.height || r.y !== g.y) main.frameGeometry = { x: g.x, y: r.y, width: g.width, height: r.height };\n"
        "  reportRoom();\n"
        "}\n"
        // KWin holds the pointer through the bar's resize, so a popup corner's
        // height comes from here: the cursor over the bar's top, once per pixel.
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
        "}\n").arg(geoService_)).toUtf8());
    f.close();

    // blocking: initial glue() applied on return; stays loaded
    QString loadError;
    const int id = loadAndRun(glueScriptPath_, glueScriptName_, &loadError);
    if (id < 0) {
        warnLoadRefused(glueScriptName_, loadError);
        glueScriptName_.clear();
        return false;
    }
    glueScriptId_ = id;
    return true;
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

    // This is the built-in mini queue's glue generalized to a one-way graph.
    // Only a leader's geometry signal moves its followers. Dragging a follower
    // therefore disconnects it naturally; PluginWindowHost removes that link
    // after its ordinary snap pass observes that it is no longer adjacent.
    return QStringLiteral(
        "const links = %1;\n"
        "const k = %3;\n"
        "const dockWins = Object.create(null);\n"
        "const armed = Object.create(null);\n"
        "const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);\n"
        // Reentrancy guard: links already cover every descendant, but writing a
        // middle leader's geometry fires its frameGeometryChanged synchronously,
        // which would place its followers a second time.
        "let busy = false;\n"
        "const follow = (caption) => {\n"
        "  if (busy) return;\n"
        "  if (!own(dockWins, caption)) return;\n"
        "  const leader = dockWins[caption];\n"
        // Match setMiniQueueGlue: never fight an interactive resize. The host
        // re-seats size-dependent edges after the resize settles.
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
        // A follower can map after its leader on Wayland. Re-run the affected
        // leader as each surface arrives so initial seating does not race map.
        "  for (const link of links)\n"
        "    if (link.leader === w.caption || link.follower === w.caption) follow(link.leader);\n"
        "};\n"
        "for (const w of workspace.windowList()) arm(w);\n"
        "workspace.windowAdded.connect(arm);\n")
        .arg(json, QString::number(pid), scale);
}

void WindowController::unloadPluginWindowGlue() {
    if (pluginGlueScriptId_ < 0) return;
    unloadScript(pluginGlueScriptName_);
    QFile::remove(pluginGlueScriptPath_);
    pluginGlueScriptId_ = -1;
    pluginGlueScriptPath_.clear();
    pluginGlueScriptName_.clear();
    pluginGlueBody_.clear();
}

bool WindowController::setPluginWindowGlue(const QVariantList& links) {
    if (!kwinAvailable_) return false;
    const QString body = pluginWindowGlueScript(links, QCoreApplication::applicationPid(),
                                                kwinScaleJs());
    if (pluginGlueScriptId_ >= 0 && body == pluginGlueBody_) return true;
    unloadPluginWindowGlue();
    if (body.isEmpty()) return true;

    static int seq = 0;
    pluginGlueScriptPath_ = kwinScriptDir()
                            + QStringLiteral("/melo-kwin-pluginglue-%1-%2.js")
                                  .arg(QCoreApplication::applicationPid()).arg(++seq);
    pluginGlueScriptName_ = kwinScriptName(pluginGlueScriptPath_);
    QFile f(pluginGlueScriptPath_);
    if (!f.open(QIODevice::WriteOnly | QIODevice::Truncate)) {
        pluginGlueScriptPath_.clear();
        pluginGlueScriptName_.clear();
        return false;
    }
    f.write(body.toUtf8());
    f.close();

    QString loadError;
    const int id = loadAndRun(pluginGlueScriptPath_, pluginGlueScriptName_, &loadError);
    if (id < 0) {
        warnLoadRefused(pluginGlueScriptName_, loadError);
        QFile::remove(pluginGlueScriptPath_);
        pluginGlueScriptPath_.clear();
        pluginGlueScriptName_.clear();
        return false;
    }
    pluginGlueScriptId_ = id;
    pluginGlueBody_ = body;
    return true;
}

// Persistent watcher: reports the main window's frame once now and then
// after every completed user move/resize. No polling; programmatic moves
// (applyMainPosition) don't fire it, so restore can't echo back.
void WindowController::watchMainGeometry() {
    if (!kwinAvailable_ || watchScriptId_ >= 0 || watchScriptPending_) return;
    // No destination = a watcher that reports into the void. Refuse rather than
    // fall back to a name another instance may own.
    if (geoService_.isEmpty()) return;

    static int seq = 0;
    watchScriptPath_ = kwinScriptDir()
                       + QStringLiteral("/melo-kwin-watch-%1-%2.js")
                             .arg(QCoreApplication::applicationPid()).arg(++seq);
    watchScriptName_ = kwinScriptName(watchScriptPath_);
    QFile f(watchScriptPath_);
    if (!f.open(QIODevice::WriteOnly | QIODevice::Truncate)) return;
    // %1 is geoService_, substituted before the prelude is prepended so arg()
    // never rescans the prelude's pid. Armed by windowAdded as well as the walk:
    // on Wayland melo's window often is not in windowList() yet at startup.
    f.write((QStringLiteral(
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
        // Which one it is: KWin sets `resize` on the window for the length
        // of an interactive resize and leaves it false for a move, which
        // setMiniQueueGlue's script relies on too.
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
        // mini-bar drags end the same way (drag-hold release in QML)
        "  else if (w.caption === \"melo-mini\") mini = w;\n"
        "  else return;\n"
        "  w.interactiveMoveResizeFinished.connect(() => finished(w));\n"
        "  if (%4) w.interactiveMoveResizeStepped.connect((g) => callDBus(\"%2\", \"/melo/geometry\", \"com.melo.Geometry\", \"ReportStep\",\n"
        "    [w.caption, Math.round(g.width / k), Math.round(g.height / k), Date.now()].join(\",\")));\n"
        "  if (%4) w.frameGeometryChanged.connect(() => { if (!w.resize) return; const p = w.frameGeometry;\n"
        "    callDBus(\"%2\", \"/melo/geometry\", \"com.melo.Geometry\", \"ReportPlace\",\n"
        "      [w.caption, p.x / k, p.y / k, p.width / k, p.height / k, Date.now()].map((v, i) => i === 0 ? v : Math.round(v * 10) / 10).join(\",\")); });\n"
        // The handler is shared by melo and the compact bar, so it is told
        // which window raised it rather than assuming main.
        "  w.interactiveMoveResizeStarted.connect(() => started(w));\n"
        "  report();\n"
        "};\n"
        "for (const w of workspace.windowList()) arm(w);\n"
        "workspace.windowAdded.connect(arm);\n")
        .arg(QString::number(QCoreApplication::applicationPid()), geoService_,
             kwinScaleJs(), qEnvironmentVariableIsSet("MELO_GEOM_DEBUG") ? QStringLiteral("true") : QStringLiteral("false"))).toUtf8());
    f.close();

    // loaded and run without waiting; stays loaded for the app's lifetime
    watchScriptPending_ = true;
    const QPointer<WindowController> self(this);
    loadScriptAsync(watchScriptPath_, watchScriptName_, [self](int id, const QString& error, const QString& as) {
        if (!self) { if (id >= 0) unloadScriptAsync(as); return; }
        self->watchScriptPending_ = false;
        if (id < 0) {
            warnLoadRefused(as, error);
            self->watchScriptName_.clear();
            return;
        }
        self->watchScriptId_ = id;
        self->watchScriptName_ = as;
        sendKWin(kwinMessage(QStringLiteral("/Scripting/Script%1").arg(id), QStringLiteral("org.kde.kwin.Script"),
                             QStringLiteral("run"), {}));
    });
}

// The watcher's report(), fired once on demand. Separate from
// watchMainGeometry(), which early-returns once installed and then reports only
// after an interactive move.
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

// The per-window watcher's body. Caption handling is setWindowOpacities's: JSON
// literal, U+2028/U+2029 escape, own-property lookup, pid guard, single-pass
// arg(). Also armed by windowAdded: on Wayland a just-mapped window may not be
// in windowList() yet.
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
        // One string, never five arguments: callDBus marshals a JS number as a
        // D-Bus double, which silently fails to match an int slot (see
        // GeometryReceiver in WindowController.h). The caption goes first and
        // ReportWindow takes the last four fields as the numbers, so a comma
        // in it survives.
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
        // Once now, so the host learns where the compositor actually put a
        // window rather than only where melo asked for it to go. The host
        // treats a window's first report as adoption, not as a drag.
        "  report(w);\n"
        "};\n"
        "for (const w of workspace.windowList()) arm(w);\n"
        "workspace.windowAdded.connect(arm);\n")
        .arg(json, QString::number(pid), service, scale);
}

void WindowController::unloadWindowWatcher() {
    if (winWatchScriptId_ < 0) return;
    // By name, never by path (see kwinScriptName()): unloadScript(path) matches
    // nothing, the script stays loaded forever, and every later loadScript in
    // this session returns -1.
    unloadScript(winWatchScriptName_);
    QFile::remove(winWatchScriptPath_);
    winWatchScriptId_ = -1;
    winWatchScriptName_.clear();
    winWatchScriptPath_.clear();
    winWatchBody_.clear();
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
            // Decline the minimize, rather than un-minimize afterwards: KWin
            // raises minimizedChanged after it has applied the state, so this
            // is one frame of gone-and-back at worst and nothing at best.
            "  w.minimizedChanged.connect(() => { if (w.minimized) w.minimized = false; });\n"
            "  if (w.minimized) w.minimized = false;\n"
            "};\n"
            "for (const w of workspace.windowList()) hold(w);\n"
            // A window that appears later is the ordinary case: the user turns
            // the setting on, then opens the playlist.
            "workspace.windowAdded.connect(hold);\n")
            .arg(QString::number(QCoreApplication::applicationPid()), quoted.join(u','));
    }
    if (alwaysUpScriptId_ >= 0 && body == alwaysUpBody_) return true;

    if (alwaysUpScriptId_ >= 0) {
        unloadScript(alwaysUpScriptName_);   // by name; see kwinScriptName()
        QFile::remove(alwaysUpScriptPath_);
        alwaysUpScriptId_ = -1;
        alwaysUpScriptName_.clear();
        alwaysUpScriptPath_.clear();
        alwaysUpBody_.clear();
        // Unloading stops the handler but leaves keepAbove where it was, so
        // put it back rather than leaving the windows pinned forever.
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
    if (body.isEmpty()) return true;    // "hold nothing" is the uninstall above

    static int seq = 0;
    alwaysUpScriptPath_ = kwinScriptDir()
                          + QStringLiteral("/melo-kwin-alwaysup-%1-%2.js")
                                .arg(QCoreApplication::applicationPid()).arg(++seq);
    alwaysUpScriptName_ = kwinScriptName(alwaysUpScriptPath_);
    QFile f(alwaysUpScriptPath_);
    if (!f.open(QIODevice::WriteOnly | QIODevice::Truncate)) {
        alwaysUpScriptName_.clear();
        alwaysUpScriptPath_.clear();
        return false;
    }
    f.write(body.toUtf8());
    f.close();

    QString loadError;
    const int id = loadAndRun(alwaysUpScriptPath_, alwaysUpScriptName_, &loadError);
    if (id < 0) {
        warnLoadRefused(alwaysUpScriptName_, loadError);
        QFile::remove(alwaysUpScriptPath_);
        alwaysUpScriptName_.clear();
        alwaysUpScriptPath_.clear();
        return false;
    }
    alwaysUpScriptId_ = id;
    alwaysUpBody_ = body;
    return true;
}

bool WindowController::watchWindowGeometry(const QStringList& captions) {
    if (!kwinAvailable_) return false;
    const QString body = windowGeometryScript(captions, QCoreApplication::applicationPid(),
                                              geoService_, kwinScaleJs());
    if (winWatchScriptId_ >= 0 && body == winWatchBody_) return true;   // same set already watched
    unloadWindowWatcher();
    QStringList wanted = captions;
    wanted.removeAll(QString());
    if (wanted.isEmpty()) return true;      // "watch nothing" is the uninstall above
    // No destination = a watcher that reports into the void.
    if (geoService_.isEmpty()) return false;

    static int seq = 0;
    winWatchScriptPath_ = kwinScriptDir()
                          + QStringLiteral("/melo-kwin-watchwin-%1-%2.js")
                                .arg(QCoreApplication::applicationPid()).arg(++seq);
    winWatchScriptName_ = kwinScriptName(winWatchScriptPath_);
    QFile f(winWatchScriptPath_);
    if (!f.open(QIODevice::WriteOnly | QIODevice::Truncate)) {
        winWatchScriptName_.clear();
        winWatchScriptPath_.clear();
        return false;
    }
    f.write(body.toUtf8());
    f.close();

    QString loadError;
    const int id = loadAndRun(winWatchScriptPath_, winWatchScriptName_, &loadError);
    if (id < 0) {
        warnLoadRefused(winWatchScriptName_, loadError);
        QFile::remove(winWatchScriptPath_);
        winWatchScriptName_.clear();
        winWatchScriptPath_.clear();
        return false;
    }
    winWatchScriptId_ = id;
    winWatchBody_ = body;
    // stays loaded until the set changes or the host goes away
    return true;
}

// areaAt: the work area of the screen under the rectangle's centre, else w's
// own, so a saved place on another screen stays on that screen.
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
    // A saved position can land off the current screen: a different display
    // scale, a monitor unplugged, or the window parked at an edge. KWin
    // places it there without complaint and the window then sits in the
    // taskbar drawing nothing. Clamp into the work area before applying.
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
    // queued: a call that waits may be what hands back the answer, mid-handler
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
