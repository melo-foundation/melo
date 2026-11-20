// Windows backend for WindowController: a compile-only stub. Every op is a
// safe no-op; kwinAvailable() is false,
// so QML uses its non-KWin fallbacks (client-side opacity swap, no blur).
#include "WindowController.h"
#include "../plugins/PluginJsGuard.h"
#include <QDir>
#include <QDesktopServices>
#include <QGuiApplication>
#include <QProcess>
#include <QQuickWindow>
#include <QUrl>
#include <QAbstractNativeEventFilter>
#include <cwchar>
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>

// EnableTransparency 0 is Settings > Personalization > Colors > Transparency effects off
static bool readReducedTransparency() {
    DWORD value = 1, size = sizeof(value);
    const LSTATUS r = RegGetValueW(HKEY_CURRENT_USER,
                                   L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",
                                   L"EnableTransparency", RRF_RT_REG_DWORD, nullptr, &value, &size);
    return r == ERROR_SUCCESS && value == 0;
}

// the toggle broadcasts WM_SETTINGCHANGE "ImmersiveColorSet" to every top-level window
class OsTransparencyFilter : public QObject, public QAbstractNativeEventFilter {
public:
    explicit OsTransparencyFilter(WindowController* owner)
        : QObject(owner), owner_(owner), reduced_(readReducedTransparency()) {
        qGuiApp->installNativeEventFilter(this);
    }
    bool nativeEventFilter(const QByteArray& type, void* message, qintptr*) override {
        if (type != "windows_generic_MSG") return false;
        const MSG* m = static_cast<const MSG*>(message);
        if (m->message != WM_SETTINGCHANGE || !m->lParam) return false;
        if (std::wcscmp(reinterpret_cast<const wchar_t*>(m->lParam), L"ImmersiveColorSet") != 0) return false;
        const bool r = readReducedTransparency();
        if (r != reduced_) {
            reduced_ = r;
            emit owner_->osReducedTransparencyChanged(r);
        }
        return false;
    }
private:
    WindowController* owner_;
    bool reduced_;
};

bool WindowController::osReducedTransparency() const { return readReducedTransparency(); }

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
    new OsTransparencyFilter(this);
}
WindowController::~WindowController() = default;

void WindowController::setInputEnabled(QQuickWindow*, bool) {}
void WindowController::setBlurBehind(QQuickWindow*, bool) {}
void WindowController::setBlurRegion(QQuickWindow*, int, int, int, int) {}
void WindowController::setBackgroundContrast(QQuickWindow*, bool, double, double, double,
                                             const QColor&) {}
bool WindowController::blurAvailable() const { return false; }
bool WindowController::contrastAvailable() const { return false; }
void WindowController::setInputRegion(QQuickWindow*, int, int, int, int) {}
bool WindowController::alignForCollapse(int) { return false; }
void WindowController::openFile(const QString& path) {
    if (meloRefuseFromPlugin("WindowCtl.openFile")) return;
    QDesktopServices::openUrl(QUrl::fromLocalFile(path));
}

void WindowController::showFile(const QString& path) {
    if (meloRefuseFromPlugin("WindowCtl.showFile")) return;
    QProcess::startDetached(QStringLiteral("explorer"), {QStringLiteral("/select,"), QDir::toNativeSeparators(path)});
}
bool WindowController::alignForExpand(int, int, int) { return false; }
bool WindowController::fitPopupHost(const QString&) { return false; }
void WindowController::restackBelow(QQuickWindow*, QQuickWindow*) {}
QString WindowController::stackOrder(QQuickWindow*, QQuickWindow*) { return QString(); }
void WindowController::keepBufferInStep(QQuickWindow*) {}
void WindowController::startSystemMove(QQuickWindow* win, QQuickWindow*) { if (win) win->startSystemMove(); }
void WindowController::startSystemResize(QQuickWindow* win, int edges, QQuickWindow*) {
    if (win) win->startSystemResize(Qt::Edges(edges));
}
bool WindowController::setWindowKeepAbove(QQuickWindow* win, bool on) {
    if (!win) return false;
    win->setFlag(Qt::WindowStaysOnTopHint, on);
    return true;
}
bool WindowController::placePopupWindowOverMain(const QString&, int, int) { return false; }
bool WindowController::watchPopupWindows(bool, bool) { return false; }
bool WindowController::placePopupWindowBeside(const QString&) { return false; }
bool WindowController::raisePopupWindow(const QString&) { return false; }
bool WindowController::swapPopupWindows(const QString&, const QString&) { return false; }
bool WindowController::setWindowOpacities(const QVariantList&) { return false; }
// false: the caller's own QWindow::setPosition already performed the move on
// this platform (only Wayland needs the compositor to do it).
bool WindowController::moveWindows(const QVariantList&) { return false; }
bool WindowController::setKeepAbove(bool) { return false; }
// pinMode stays "none": the pin controls are hidden here.
bool WindowController::showWindowMenu(QQuickWindow*, int, int) { return false; }
bool WindowController::setMiniQueueGlue(bool) { return false; }
bool WindowController::setPluginWindowGlue(const QVariantList&) { return false; }
void WindowController::watchMainGeometry() {}
// false: nothing to watch FOR. A user drag on this platform arrives as
// QWindow::xChanged/yChanged, which is where the plugin window host already
// picks it up — the compositor-side watcher exists only because Wayland has no
// such event.
bool WindowController::watchWindowGeometry(const QStringList&) { return false; }
// false: callers fall back to the client-side position, which IS authoritative
// on this platform (only Wayland hides a window's position from its client).
bool WindowController::reportMainGeometry() { return false; }
bool WindowController::applyMainPosition(int, int, bool) { return false; }
bool WindowController::applyMiniGeometry(int, int, int, int) { return false; }
bool WindowController::applyMainGeometry(int, int, int, int) { return false; }
