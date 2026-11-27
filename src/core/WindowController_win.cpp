// Windows backend for WindowController. Most compositor calls answer false, so
// QML takes its non-KWin paths (no blur). The mini/full switch is placed here and
// swapped by DWM cloaking.
#include "WindowController.h"
#include "MiniFollow.h"
#include "AppIdentity_win.h"
#include "../plugins/PluginJsGuard.h"
#include <QClipboard>
#include <QDir>
#include <QDesktopServices>
#include <QGuiApplication>
#include <QHash>
#include <QtMath>
#include <QProcess>
#include <QQuickWindow>
#include <QUrl>
#include <QAbstractNativeEventFilter>
#include <QDateTime>
#include <QElapsedTimer>
#include <QOperatingSystemVersion>
#include <QPointer>
#include <QSet>
#include <QTimer>
#include <cstdio>
#include <cwchar>
#include <thread>
#include <climits>
#include <d3d11.h>
#include <dxgi1_2.h>
#include <QSGRendererInterface>
#include <mutex>
#include <vector>
#include <array>
#include <algorithm>
#include <cstdlib>
#include <functional>
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <windowsx.h>
#include <dwmapi.h>
#include <shobjidl.h>
#include <shellapi.h>
// the test targets link this file without melo's link line
#pragma comment(lib, "dwmapi.lib")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "d3d11.lib")
#pragma comment(lib, "dxgi.lib")

static QWindow* meloWindow(const char* title) {
    for (QWindow* w : QGuiApplication::topLevelWindows())
        if (w->title() == QLatin1String(title)) return w;
    return nullptr;
}
static HWND hwndOf(QWindow* w) { return w ? reinterpret_cast<HWND>(w->winId()) : nullptr; }
// MELO_WIN_OFF=frame,geom,backdrop,stack,tabs,minibox,hold (or all): the Windows window work
// left out, to find which part a fault comes from
static bool winOff(const char* part) {
    static const QStringList off = qEnvironmentVariable("MELO_WIN_OFF").split(QLatin1Char(','), Qt::SkipEmptyParts);
    return off.contains(QLatin1String("all")) || off.contains(QLatin1String(part));
}
static bool geomDebug() {
    static const bool on = qEnvironmentVariableIsSet("MELO_GEOM_DEBUG");
    return on;
}
static void winLogf(const QString& text) {
    std::fprintf(stderr, "[window] %lld %s\n", static_cast<long long>(QDateTime::currentMSecsSinceEpoch()),
                 text.toUtf8().constData());
    std::fflush(stderr);
}
static bool isCloaked(HWND h) {
    DWORD c = 0;
    return h && SUCCEEDED(DwmGetWindowAttribute(h, DWMWA_CLOAKED, &c, sizeof(c))) && c != 0;
}
static void switchCall(const QString& what);   // the switch log (MELO_GEOM_DEBUG), below
// Cloaked: DWM keeps composing it, nothing shows. Also turns DWM's show/hide fades off.
static bool setCloaked(HWND h, bool on) {
    if (!h) return false;
    BOOL off = TRUE;
    DwmSetWindowAttribute(h, DWMWA_TRANSITIONS_FORCEDISABLED, &off, sizeof(off));
    BOOL v = on ? TRUE : FALSE;
    const HRESULT hr = DwmSetWindowAttribute(h, DWMWA_CLOAK, &v, sizeof(v));
    DWORD now = 0;
    DwmGetWindowAttribute(h, DWMWA_CLOAKED, &now, sizeof(now));
    const bool ok = SUCCEEDED(hr) && (now != 0) == on;
    {
        wchar_t t[16] = {};
        GetWindowTextW(h, t, 16);
        switchCall(QStringLiteral("%1 %2 %3").arg(on ? QStringLiteral("cloak") : QStringLiteral("uncloak"),
                                                  QString::fromWCharArray(t), ok ? QStringLiteral("ok") : QStringLiteral("failed")));
    }
    // DWMWA_CLOAKED: 1 by the app, 2 by the shell, 4 inherited from the owner
    if (!ok) {
        wchar_t title[64] = {};
        GetWindowTextW(h, title, 64);
        std::fprintf(stderr, "[window] %lld %scloak %ls failed: hr 0x%08lx, cloaked %lu, owner %p, style 0x%08llx\n",
                     static_cast<long long>(QDateTime::currentMSecsSinceEpoch()), on ? "" : "un", title,
                     static_cast<unsigned long>(hr), static_cast<unsigned long>(now),
                     static_cast<void*>(GetWindow(h, GW_OWNER)),
                     static_cast<unsigned long long>(GetWindowLongPtrW(h, GWL_STYLE)));
        std::fflush(stderr);
    }
    return ok;
}
static QString rectText(const QRect& r) {
    return QStringLiteral("%1,%2 %3x%4").arg(r.x()).arg(r.y()).arg(r.width()).arg(r.height());
}
static bool placeable(QWindow* w) {
    return !(w->windowStates() & (Qt::WindowMaximized | Qt::WindowFullScreen | Qt::WindowMinimized));
}

static HWND hwndIfCreated(QWindow* w) { return w && w->handle() ? reinterpret_cast<HWND>(w->winId()) : nullptr; }

// A window cloaks with its owner, so while main is cloaked the windows Qt owns by
// main (transientParent: Settings, the editor, EQ...) are owned by the bar instead.
// Returns how many changed owner.
static int ownMainsWindowsBy(HWND owner) {
    QWindow* main = meloWindow("melo");
    const HWND hMain = hwndIfCreated(main);
    if (!hMain || !owner) return 0;
    int moved = 0;
    for (QWindow* w : QGuiApplication::topLevelWindows()) {
        if (w == main || w->transientParent() != main) continue;
        const HWND h = hwndIfCreated(w);
        const HWND was = h ? GetWindow(h, GW_OWNER) : nullptr;
        if (!was || was == owner || h == owner) continue;
        SetWindowLongPtr(h, GWLP_HWNDPARENT, LONG_PTR(owner));
        ++moved;
    }
    return moved;
}

// The taskbar button and Alt+Tab go with the shown window: Alt+Tab skips cloaked
// windows by itself, the taskbar is told here.
static void moveTaskbarButton(HWND shown, HWND hidden, HWND mainH) {
    static ITaskbarList* list = nullptr;
    static bool tried = false;
    if (!tried) {
        tried = true;
        // CLSID_TaskbarList / IID_ITaskbarList, spelled out so no uuid library is needed
        static const GUID clsid = {0x56FDF344, 0xFD6D, 0x11d0, {0x95, 0x8A, 0x00, 0x60, 0x97, 0xC9, 0xA0, 0x90}};
        static const GUID iid = {0x56FDF342, 0xFD6D, 0x11d0, {0x95, 0x8A, 0x00, 0x60, 0x97, 0xC9, 0xA0, 0x90}};
        void* p = nullptr;
        if (SUCCEEDED(CoCreateInstance(clsid, nullptr, CLSCTX_INPROC_SERVER, iid, &p))) {
            list = static_cast<ITaskbarList*>(p);
            if (FAILED(list->HrInit())) { list->Release(); list = nullptr; }
        }
    }
    if (!list) return;
    static HWND tabbed = nullptr;
    if (!tabbed) tabbed = mainH;   // main's button exists from its first show
    if (winOff("tabs") && hidden && hidden != shown) list->DeleteTab(hidden);
    // added before the other goes, so melo's taskbar group is never empty
    if (shown && shown != tabbed) {
        list->AddTab(shown);
        list->ActivateTab(shown);
    }
    if (hidden && hidden != shown) list->DeleteTab(hidden);
    if (shown) tabbed = shown;
}

static QString windowName(HWND h) {
    wchar_t t[16] = {};
    GetWindowTextW(h, t, 16);
    return QString::fromWCharArray(t);
}
// The incoming window goes directly below the outgoing one, which keeps its place in the z-order.
static void stackUnder(HWND in, HWND out) {
    const UINT f = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER;
    switchCall(QStringLiteral("restack: %1 directly under %2").arg(windowName(in), windowName(out)));
    winLogf(QStringLiteral("restack: %1 directly under %2").arg(windowName(in), windowName(out)));
    SetWindowPos(in, out, 0, 0, 0, 0, f);
}
// Hiding the active window activates the next one in z-order, another program's; the
// window melo shows instead takes the activation first
static void handActivation(HWND going, HWND to) {
    if (!going || !to || GetForegroundWindow() != going || isCloaked(to) || !IsWindowVisible(to)) return;
    const bool ok = SetForegroundWindow(to);
    switchCall(QStringLiteral("activation handed to %1 %2").arg(windowName(to), ok ? QStringLiteral("ok") : QStringLiteral("failed")));
}
// While melo is the foreground program its shown window stays on top: a switch must not
// leave it under another program's window (it did once in a burst of switches)
static void keepOnTop(HWND shown) {
    if (!shown || isCloaked(shown)) return;
    DWORD pid = 0;
    GetWindowThreadProcessId(GetForegroundWindow(), &pid);
    if (pid != GetCurrentProcessId()) return;
    SetWindowPos(shown, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
}
// The window coming in goes directly above the one going out: one the user
// raised meanwhile would otherwise show through where the other was.
static void stackAbove(HWND top, HWND under) {
    const UINT f = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER;
    switchCall(QStringLiteral("restack: %1 directly above %2").arg(windowName(top), windowName(under)));
    winLogf(QStringLiteral("restack: %1 directly above %2").arg(windowName(top), windowName(under)));
    SetWindowPos(top, under, 0, 0, 0, 0, f);   // just below it
    SetWindowPos(under, top, 0, 0, 0, 0, f);   // and it below that
}

// A click on a cloaked main (a stale taskbar button) gives the bar the focus.
// A window shown owned by a cloaked main (Qt sets the owner at each show) is
// handed to the bar before it appears.
class CloakedFocusFilter : public QObject, public QAbstractNativeEventFilter {
public:
    explicit CloakedFocusFilter(QObject* owner) : QObject(owner) { qGuiApp->installNativeEventFilter(this); }
    bool nativeEventFilter(const QByteArray& type, void* message, qintptr*) override {
        if (type != "windows_generic_MSG") return false;
        const MSG* m = static_cast<const MSG*>(message);
        if (m->message == WM_SHOWWINDOW && m->wParam) {
            const HWND hMain = hwndIfCreated(meloWindow("melo"));
            const HWND hMini = hwndIfCreated(meloWindow("melo-mini"));
            if (hMain && hMini && GetWindow(m->hwnd, GW_OWNER) == hMain && isCloaked(hMain) && !isCloaked(hMini)) {
                SetWindowLongPtr(m->hwnd, GWLP_HWNDPARENT, LONG_PTR(hMini));
                wchar_t title[64] = {};
                GetWindowTextW(m->hwnd, title, 64);
                std::fprintf(stderr, "[window] %lld shown owned by the bar: %ls\n",
                             static_cast<long long>(QDateTime::currentMSecsSinceEpoch()), title);
            }
            return false;
        }
        if (m->message != WM_ACTIVATE || LOWORD(m->wParam) == WA_INACTIVE) return false;
        QWindow* main = meloWindow("melo");
        if (!main || m->hwnd != hwndOf(main) || !isCloaked(m->hwnd)) return false;
        QPointer<QWindow> mini = meloWindow("melo-mini");
        if (mini && !isCloaked(hwndOf(mini)))
            QTimer::singleShot(0, mini, [mini] { if (mini) mini->requestActivate(); });
        return false;
    }
};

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

// ---- the system frame (setSystemFrame) ----
// The window keeps Qt's FramelessWindowHint (no frame margins in Qt's geometry)
// and gains the styles Windows reads as a framed window; WM_NCCALCSIZE gives the
// whole window to the client, so none of the frame shows.

static bool isWindows11() { return QOperatingSystemVersion::current() >= QOperatingSystemVersion::Windows11; }
// Windows 11 rounds windows only with a GPU: on the Basic Render Driver (a VM) and over
// Remote Desktop every window is square, whatever the corner preference asks
static bool dwmRounds() {
    static const bool rounds = [] {
        if (!isWindows11() || GetSystemMetrics(SM_REMOTESESSION)) return false;
        IDXGIFactory1* f = nullptr;
        if (FAILED(CreateDXGIFactory1(__uuidof(IDXGIFactory1), reinterpret_cast<void**>(&f)))) return true;
        bool hardware = true;
        IDXGIAdapter1* a = nullptr;
        if (SUCCEEDED(f->EnumAdapters1(0, &a))) {
            DXGI_ADAPTER_DESC1 d = {};
            if (SUCCEEDED(a->GetDesc1(&d)))
                hardware = !(d.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) && !(d.VendorId == 0x1414 && d.DeviceId == 0x8c);
            a->Release();
        }
        f->Release();
        return hardware;
    }();
    return rounds;
}

struct SystemFrame {
    QPointer<QQuickWindow> win;
    QPointer<QQuickItem> maxButton;
    bool round = true;
};
static QHash<HWND, SystemFrame> g_frames;
// snap, Win+Arrow, maximize to the work area, the minimize animation, the shadow
static constexpr LONG_PTR kFrameStyle = WS_THICKFRAME | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX;

// Acrylic and mica behind a window: Windows 11 22H2 and later
static bool backdropSupported() {
    return QOperatingSystemVersion::current() >= QOperatingSystemVersion::Windows11_22H2;
}
static QSet<HWND> g_backdrops;
static bool g_mica = false;
static bool g_backdropDark = true;

// Qt resets the frame extension whenever it re-applies the window's flags
static void applyDwm(HWND h) {
    const auto f = g_frames.constFind(h);
    const bool framed = f != g_frames.constEnd();
    const bool backdrop = g_backdrops.contains(h);
    // the whole window for a backdrop; one pixel at the top is what makes DWM draw the shadow
    const MARGINS m = backdrop ? MARGINS{-1, -1, -1, -1} : framed ? MARGINS{0, 0, 1, 0} : MARGINS{0, 0, 0, 0};
    DwmExtendFrameIntoClientArea(h, &m);
    if (isWindows11()) {
        // the system's corners unless the theme's are square: Windows rounds only where it can.
        // A backdrop on a frameless window fills its rectangle, so that one asks to be rounded.
        const DWM_WINDOW_CORNER_PREFERENCE c = framed ? (f->round ? DWMWCP_DEFAULT : DWMWCP_DONOTROUND)
                                             : backdrop ? DWMWCP_ROUND : DWMWCP_DEFAULT;
        DwmSetWindowAttribute(h, DWMWA_WINDOW_CORNER_PREFERENCE, &c, sizeof(c));
    }
    if (backdropSupported()) {
        const BOOL dark = g_backdropDark ? TRUE : FALSE;
        DwmSetWindowAttribute(h, DWMWA_USE_IMMERSIVE_DARK_MODE, &dark, sizeof(dark));
        const DWM_SYSTEMBACKDROP_TYPE t = !backdrop ? DWMSBT_NONE : g_mica ? DWMSBT_MAINWINDOW : DWMSBT_TRANSIENTWINDOW;
        DwmSetWindowAttribute(h, DWMWA_SYSTEMBACKDROP_TYPE, &t, sizeof(t));
    }
}

static bool overMaxButton(HWND h, const SystemFrame& f, POINT screen) {
    QQuickItem* b = f.maxButton;
    if (!b || !f.win || !b->isVisible() || b->width() <= 0 || b->height() <= 0) return false;
    POINT p = screen;
    ScreenToClient(h, &p);
    const qreal dpr = f.win->devicePixelRatio();
    const QRectF r = b->mapRectToScene(QRectF(0, 0, b->width(), b->height()));
    return r.contains(QPointF(p.x / dpr, p.y / dpr));
}

// A maximized window covering a monitor whose taskbar auto-hides leaves that
// edge's last pixel, or the taskbar cannot slide in.
// The system's own maximise: posted, so it runs after this message, the way the caption
// button and Aero Snap do it. QWindow::showMaximized from inside the button's message crashed.
static void postMaximizeToggle(HWND h) {
    if (h) PostMessageW(h, WM_SYSCOMMAND, IsZoomed(h) ? SC_RESTORE : SC_MAXIMIZE, 0);
}
static void fitMaximized(HWND h, RECT& r) {
    MONITORINFO mi = {};
    mi.cbSize = sizeof(mi);
    if (!GetMonitorInfoW(MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST), &mi)) return;
    IntersectRect(&r, &r, &mi.rcWork);
    if (!EqualRect(&mi.rcWork, &mi.rcMonitor)) return;
    for (UINT edge : {ABE_BOTTOM, ABE_TOP, ABE_LEFT, ABE_RIGHT}) {
        APPBARDATA abd = {};
        abd.cbSize = sizeof(abd);
        abd.uEdge = edge;
        abd.rc = mi.rcMonitor;
        if (!SHAppBarMessage(ABM_GETAUTOHIDEBAREX, &abd)) continue;
        if (edge == ABE_BOTTOM) r.bottom -= 1;
        else if (edge == ABE_TOP) r.top += 1;
        else if (edge == ABE_LEFT) r.left += 1;
        else r.right -= 1;
        return;
    }
}

class SystemFrameFilter : public QObject, public QAbstractNativeEventFilter {
public:
    explicit SystemFrameFilter(WindowController* owner) : QObject(owner), owner_(owner) {
        qGuiApp->installNativeEventFilter(this);
    }
    // result is null when Qt's event dispatcher filters a posted message (the mouse ones)
    // before dispatching it: writing it crashed melo's maximise button
    bool nativeEventFilter(const QByteArray& type, void* message, qintptr* result) override {
        if (type != "windows_generic_MSG") return false;
        const MSG* m = static_cast<const MSG*>(message);
        // the button's hover ends however the pointer leaves it
        if (m->message == WM_MOUSEMOVE || m->message == WM_NCMOUSELEAVE) {
            if (owner_->maximizeButtonState() && g_frames.contains(m->hwnd)) owner_->setMaximizeButtonState(0);
            return false;
        }
        if (m->message == WM_STYLECHANGED && (g_frames.contains(m->hwnd) || g_backdrops.contains(m->hwnd))) {
            const HWND h = m->hwnd;
            QTimer::singleShot(0, this, [h] { if (IsWindow(h)) applyDwm(h); });
            return false;
        }
        const auto it = g_frames.constFind(m->hwnd);
        if (it == g_frames.constEnd()) return false;
        const SystemFrame& f = *it;
        if (!f.win) return false;
        switch (m->message) {
        case WM_STYLECHANGING:
            if (m->wParam == WPARAM(GWL_STYLE) && !(f.win->windowStates() & Qt::WindowFullScreen)) {
                auto* ss = reinterpret_cast<STYLESTRUCT*>(m->lParam);
                const DWORD was = ss->styleNew;
                ss->styleNew |= DWORD(kFrameStyle);
                static int logged = 0;
                if (geomDebug() || ++logged <= 20) winLogf(QStringLiteral("style %1: %2 -> %3 (Qt asked %4)").arg(f.win->title())
                            .arg(ss->styleOld, 0, 16).arg(ss->styleNew, 0, 16).arg(was, 0, 16));
            }
            return false;
        case WM_NCCALCSIZE:
            if (m->wParam && IsZoomed(m->hwnd)) {
                RECT& r = reinterpret_cast<NCCALCSIZE_PARAMS*>(m->lParam)->rgrc[0];
                const RECT before = r;
                fitMaximized(m->hwnd, r);
                if (geomDebug())
                    winLogf(QStringLiteral("nccalcsize maximised %1,%2 %3x%4 -> %5,%6 %7x%8")
                                .arg(before.left).arg(before.top).arg(before.right - before.left).arg(before.bottom - before.top)
                                .arg(r.left).arg(r.top).arg(r.right - r.left).arg(r.bottom - r.top));
            }
            if (result) *result = 0;
            return true;
        case WM_WINDOWPOSCHANGED:
            if (geomDebug()) {
                const auto* wp = reinterpret_cast<const WINDOWPOS*>(m->lParam);
                if (!(wp->flags & SWP_NOSIZE) || !(wp->flags & SWP_NOMOVE))
                    winLogf(QStringLiteral("pos %1 %2,%3 %4x%5 flags %6 qt %7")
                                .arg(f.win->title()).arg(wp->x).arg(wp->y).arg(wp->cx).arg(wp->cy)
                                .arg(wp->flags, 0, 16).arg(rectText(f.win->geometry())));
            }
            return false;
        case WM_NCHITTEST: {
            const POINT pt = {GET_X_LPARAM(m->lParam), GET_Y_LPARAM(m->lParam)};
            if (!overMaxButton(m->hwnd, f, pt)) return false;
            if (result) *result = HTMAXBUTTON;
            return true;
        }
        case WM_NCMOUSEMOVE:
            if (m->wParam == HTMAXBUTTON) {
                if (owner_->maximizeButtonState() == 0) owner_->setMaximizeButtonState(1);
                TRACKMOUSEEVENT t = {sizeof(t), TME_LEAVE | TME_NONCLIENT, m->hwnd, 0};
                TrackMouseEvent(&t);
            } else if (owner_->maximizeButtonState()) {
                owner_->setMaximizeButtonState(0);
            }
            return false;   // DefWindowProc opens Snap Layouts
        case WM_NCLBUTTONDOWN:
        case WM_NCLBUTTONDBLCLK:
            if (m->wParam != HTMAXBUTTON) return false;
            owner_->setMaximizeButtonState(2);
            if (result) *result = 0;
            return true;
        case WM_NCLBUTTONUP: {
            if (m->wParam != HTMAXBUTTON) return false;
            const bool pressed = owner_->maximizeButtonState() == 2;
            owner_->setMaximizeButtonState(1);
            if (pressed) postMaximizeToggle(m->hwnd);
            if (result) *result = 0;
            return true;
        }
        default:
            return false;
        }
    }
private:
    WindowController* owner_;
};

int WindowController::systemCornerRadius() const { return dwmRounds() ? 8 : 0; }
bool WindowController::systemFrame() const { return !winOff("frame"); }
bool WindowController::windowsPartOff(const QString& part) const { return winOff(part.toLatin1().constData()); }

static SystemFrameFilter* frameFilter(WindowController* owner) {
    static QPointer<SystemFrameFilter> filter;
    if (!filter) filter = new SystemFrameFilter(owner);
    return filter;
}

void WindowController::setSystemFrame(QQuickWindow* win, QQuickItem* maxButton, bool round) {
    if (!win || winOff("frame")) return;
    SystemFrameFilter* filter = frameFilter(this);
    const HWND h = hwndOf(win);
    if (!h) return;
    const bool fresh = !g_frames.contains(h);
    SystemFrame& f = g_frames[h];
    f.win = win;
    f.maxButton = maxButton;
    f.round = round;
    if (fresh) {
        QObject::connect(win, &QObject::destroyed, filter, [h] { g_frames.remove(h); });
        SetWindowLongPtrW(h, GWL_STYLE, GetWindowLongPtrW(h, GWL_STYLE) | kFrameStyle);
        SetWindowPos(h, nullptr, 0, 0, 0, 0,
                     SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOOWNERZORDER | SWP_NOACTIVATE);
    }
    applyDwm(h);
    logLine(QStringLiteral("[window] %1 system frame on %2: corners %3, maximize button %4")
                .arg(QDateTime::currentMSecsSinceEpoch())
                .arg(win->title(), !isWindows11() ? QStringLiteral("square (Windows 10)")
                                   : !dwmRounds() ? QStringLiteral("square (no GPU or Remote Desktop: Windows draws every window square)")
                                   : round ? QStringLiteral("round") : QStringLiteral("square"),
                     maxButton ? QStringLiteral("yes") : QStringLiteral("none")));
}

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
    new CloakedFocusFilter(this);
    // WindowStaysOnTopHint is the pin here
    pinMode_ = QStringLiteral("flag");
    if (qEnvironmentVariableIsSet("MELO_WIN_OFF") || geomDebug())
        winLogf(QStringLiteral("off: %1, geometry log %2").arg(qEnvironmentVariable("MELO_WIN_OFF", QStringLiteral("none")),
                                                             geomDebug() ? QStringLiteral("on") : QStringLiteral("off")));
}
WindowController::~WindowController() = default;

// Input off is WS_EX_TRANSPARENT on a layered window, as Qt::WindowTransparentForInput
// does it; a window region (QWindow::setMask) would clip the drawing too.
// A window that keeps input in one rect passes through everywhere else: the style
// follows the cursor, since HTTRANSPARENT only reaches this thread's own windows.
static void setPassStyle(HWND h, bool pass) {
    const LONG_PTR ex = GetWindowLongPtrW(h, GWL_EXSTYLE);
    const LONG_PTR want = pass ? ex | WS_EX_TRANSPARENT | WS_EX_LAYERED : ex & ~WS_EX_TRANSPARENT;
    if (want == ex) return;
    SetWindowLongPtrW(h, GWL_EXSTYLE, want);
    // a newly layered window draws nothing until it has an alpha
    if (pass && !(ex & WS_EX_LAYERED)) SetLayeredWindowAttributes(h, 0, 255, LWA_ALPHA);
}
class InputPassFilter : public QObject, public QAbstractNativeEventFilter {
public:
    explicit InputPassFilter(QObject* owner) : QObject(owner) {
        qGuiApp->installNativeEventFilter(this);
        follow_.setInterval(16);   // one frame
        QObject::connect(&follow_, &QTimer::timeout, this, [this] { followCursor(); });
    }
    // keep empty: the whole window passes; otherwise all but keep (window coordinates)
    void set(QWindow* win, bool off, const QRect& keep) {
        const HWND h = hwndOf(win);
        if (!h) return;
        if (!off) { pass_.remove(h); setPassStyle(h, false); }
        else {
            pass_.insert(h, {QPointer<QWindow>(win), keep});
            if (h != held_) setPassStyle(h, keep.isEmpty() || !underCursor(h, win, keep));
        }
        bool partial = false;
        for (const Pass& p : std::as_const(pass_)) partial |= !p.keep.isEmpty();
        if (partial && !follow_.isActive()) follow_.start();
        else if (!partial) follow_.stop();
        switchCall(QStringLiteral("%1 input %2").arg(win->title(), !off ? QStringLiteral("on")
                                                       : keep.isEmpty() ? QStringLiteral("off") : QStringLiteral("in one rect")));
    }
    // The window a switch is leaving keeps taking clicks while it is shown: a click passed
    // through it reaches the program behind, which comes up over melo (rapid switching)
    void hold(HWND h) { held_ = h; setPassStyle(h, false); }
    void release() {
        const HWND h = held_; held_ = nullptr;
        const auto it = pass_.constFind(h);
        if (h && it != pass_.cend() && it->win) {
            setPassStyle(h, it->keep.isEmpty() || !underCursor(h, it->win, it->keep));
            switchCall(QStringLiteral("%1 input off after the hold").arg(it->win->title()));
        }
    }
    // Qt rebuilds the extended style on a flag change (the pin): the pass goes back on
    bool nativeEventFilter(const QByteArray& type, void* message, qintptr*) override {
        if (type != "windows_generic_MSG") return false;
        const MSG* m = static_cast<const MSG*>(message);
        if (m->message == WM_STYLECHANGED && m->wParam == WPARAM(GWL_EXSTYLE)) {
            const auto it = pass_.constFind(m->hwnd);
            if (it != pass_.cend() && it->keep.isEmpty() && m->hwnd != held_) setPassStyle(m->hwnd, true);
        } else if (m->message == WM_NCDESTROY) {
            pass_.remove(m->hwnd);
        }
        return false;
    }
private:
    struct Pass { QPointer<QWindow> win; QRect keep; };
    static bool underCursor(HWND h, QWindow* win, const QRect& keep) {
        POINT pt;
        if (!GetCursorPos(&pt) || !ScreenToClient(h, &pt)) return false;
        const qreal dpr = win->devicePixelRatio();
        return keep.contains(QPoint(qFloor(pt.x / dpr), qFloor(pt.y / dpr)));
    }
    void followCursor() {
        for (auto it = pass_.cbegin(); it != pass_.cend(); ++it)
            if (!it->keep.isEmpty() && it->win && it.key() != held_) setPassStyle(it.key(), !underCursor(it.key(), it->win, it->keep));
    }
    QHash<HWND, Pass> pass_;
    HWND held_ = nullptr;
    QTimer follow_;
};
static QPointer<InputPassFilter> g_pass;
static InputPassFilter* inputPass(QObject* owner) {
    if (!g_pass) g_pass = new InputPassFilter(owner);
    return g_pass;
}
// a shape is the window's outline: drawn and taking input only inside it
static void applyShape(QWindow* win) {
    const QRegion shape = win->property("meloShape").value<QRegion>();
    const QRegion want = shape.isEmpty() ? QRegion() : shape;
    if (win->mask() != want) win->setMask(want);
}
void WindowController::setInputEnabled(QQuickWindow* win, bool enabled) {
    if (!win) return;
    win->setProperty("meloInputOff", !enabled);
    applyShape(win);
    inputPass(this)->set(win, !enabled, {});
}
// The whole window: Windows has no backdrop region, and no contrast or saturation
void WindowController::setBlurBehind(QQuickWindow* win, bool on) {
    if (!win || !blurAvailable()) return;
    const HWND h = hwndOf(win);
    if (!h || g_backdrops.contains(h) == on) return;
    frameFilter(this);
    if (on) {
        g_backdrops.insert(h);
        QObject::connect(win, &QObject::destroyed, frameFilter(this), [h] { g_backdrops.remove(h); },
                         Qt::UniqueConnection);
    } else {
        g_backdrops.remove(h);
    }
    applyDwm(h);
    logLine(QStringLiteral("[window] %1 %2 %3").arg(QDateTime::currentMSecsSinceEpoch())
                .arg(win->title(), on ? (g_mica ? QStringLiteral("mica") : QStringLiteral("acrylic"))
                                      : QStringLiteral("no backdrop")));
}
void WindowController::setBackdropStyle(const QString& material, bool dark) {
    const bool mica = material == QLatin1String("mica");
    if (mica == g_mica && dark == g_backdropDark) return;
    g_mica = mica;
    g_backdropDark = dark;
    for (HWND h : std::as_const(g_backdrops)) applyDwm(h);
}
// no part-window backdrop: off, so a window shown only in part never shows a whole-window one
void WindowController::setBlurRegion(QQuickWindow* win, int, int, int, int) { setBlurBehind(win, false); }
void WindowController::setBackgroundContrast(QQuickWindow*, bool, double, double) {}
void WindowController::setContrastRegion(QQuickWindow*, bool, double, double, const QRegion&) {}
// input off is a window style here (setPassStyle), so an input region leaves drawing whole
bool WindowController::inputClipsDrawing() const { return false; }
bool WindowController::blurAvailable() const { return backdropSupported() && !winOff("backdrop"); }
bool WindowController::contrastAvailable() const { return false; }
void WindowController::setInputRegion(QQuickWindow* win, int x, int y, int w, int h) {
    if (!win) return;
    // the caller's own region, which a shape change must not replace
    win->setProperty("meloInputOff", true);
    applyShape(win);
    inputPass(this)->set(win, true, QRect(x, y, w, h));
}

void WindowController::logLine(const QString& text) {
    std::fprintf(stderr, "%s\n", text.toUtf8().constData());
    std::fflush(stderr);
}

void WindowController::copyToClipboard(const QString& text) {
    if (auto* cb = QGuiApplication::clipboard()) cb->setText(text);
}
// The bar goes over main's bar, kept on main's screen; the bar is cloaked, so the
// resize renders before the flip shows it.
bool WindowController::alignForCollapse(int barHeight, bool) {
    QWindow* main = meloWindow("melo");
    QWindow* mini = meloWindow("melo-mini");
    if (!main || !mini) return false;
    const QRect area = main->screen() ? main->screen()->availableGeometry() : QRect();
    mini->setGeometry(followClamp(followMiniRect(main->geometry(), barHeight), area));
    return true;
}
void WindowController::openFile(const QString& path) {
    if (meloRefuseFromPlugin("WindowCtl.openFile")) return;
    QDesktopServices::openUrl(QUrl::fromLocalFile(path));
}

void WindowController::showFile(const QString& path) {
    if (meloRefuseFromPlugin("WindowCtl.showFile")) return;
    QProcess::startDetached(QStringLiteral("explorer"), {QStringLiteral("/select,"), QDir::toNativeSeparators(path)});
}
// Main's foot on the bar's, kept on the bar's screen. A maximized main stays maximized.
// QWindow::setGeometry converts to the target screen's pixels.
bool WindowController::alignForExpand(int barHeight, int width, int height) {
    QWindow* main = meloWindow("melo");
    QWindow* mini = meloWindow("melo-mini");
    if (!main || !mini) return false;
    if (!placeable(main)) return true;
    const QRect area = mini->screen() ? mini->screen()->availableGeometry() : QRect();
    const QRect to = followMainRect(mini->geometry(), barHeight,
                                    width > 0 ? width : main->width(), height > 0 ? height : main->height());
    main->setGeometry(followClamp(to, area));
    return true;
}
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
// Set once the bar is found hidden by main's cloak (the owner's cloak passes to
// owned windows, DWM_CLOAKED_INHERITED, so the bar must not be owned by main);
// from then on neither is cloaked.
static bool g_cloakOff = false;

// 1 shown, 0 cloaked, - no window
static QString shownText(HWND h) { return h ? (isCloaked(h) ? QStringLiteral("0") : QStringLiteral("1")) : QStringLiteral("-"); }

// MELO_GEOM_DEBUG: what the screen shows during a switch, from the composed desktop
// (Desktop Duplication): per new desktop frame, three pixels across the bar's middle and
// one in main's body, against what the bar showed when the switch began. Lines only.
class ScreenProbe {
    static constexpr int kPoints = 19;
public:
    using Sink = std::function<void(const QString&)>;
    void start(HWND hMain, HWND hMini, Sink sink, std::function<bool()> keepGoing) {
        stop();
        hMain_ = hMain;
        hMini_ = hMini;
        RECT rm = {}, rb = {};
        GetWindowRect(hMain, &rm);
        GetWindowRect(hMini, &rb);
        const LONG y = (rb.top + rb.bottom) / 2, w = rb.right - rb.left;
        pts_[0] = {rb.left + w / 4, y};
        pts_[1] = {rb.left + w / 2, y};
        pts_[2] = {rb.left + 3 * w / 4, y};
        pts_[3] = {(rm.left + rm.right) / 2, rm.top + (rm.bottom - rm.top) / 3};
        // the rest of melo: main's body on a 3x3 grid down to the bar, just above the bar
        // (the bar's shadow on main), and the corners of both windows
        int n = 4;
        const LONG bodyH = qMax(1L, rb.top - rm.top), mw = rm.right - rm.left;
        for (int row = 0; row < 3; ++row)
            for (int col = 0; col < 3; ++col)
                if (row != 1 || col != 1)   // the centre column's middle is near pts_[3]
                    pts_[n++] = {rm.left + mw * (1 + 2 * col) / 6, rm.top + bodyH * (1 + 2 * row) / 6};
        for (int col = 0; col < 3; ++col) pts_[n++] = {rb.left + w * (1 + 2 * col) / 6, rb.top - 3};
        pts_[n++] = {rb.left + 2, rb.bottom - 3};
        pts_[n++] = {rb.right - 3, rb.bottom - 3};
        pts_[n++] = {rm.left + 2, rm.top + 2};
        pts_[n++] = {rm.right - 3, rm.top + 2};
        static_assert(kPoints == 4 + 8 + 3 + 4, "probe points");
        th_ = std::thread([this, sink, keepGoing] { run(sink, keepGoing); });
    }
    void stop() { if (th_.joinable()) th_.join(); }
private:
    // why the bar point shows something else that is not a gap: melo moved off it, or
    // another program's window is over it; empty when melo's own windows are there
    QString notJudged() const {
        RECT r = {};
        bool on = false;
        for (HWND h : {hMain_, hMini_})
            if (!isCloaked(h) && GetWindowRect(h, &r) && PtInRect(&r, pts_[1])) on = true;
        if (!on) return QStringLiteral("melo moved off the probe point");
        // by z-order, not hit-testing: a window region would hide melo from WindowFromPoint
        for (HWND h = GetWindow(hMini_, GW_HWNDFIRST); h && h != hMain_ && h != hMini_; h = GetWindow(h, GW_HWNDNEXT)) {
            if (!IsWindowVisible(h) || isCloaked(h) || !GetWindowRect(h, &r) || !PtInRect(&r, pts_[1])) continue;
            wchar_t cls[64] = {};
            GetClassNameW(h, cls, 64);
            return QStringLiteral("another window over the bar (%1)").arg(QString::fromWCharArray(cls));
        }
        return {};
    }
    static QString hex(UINT32 c) { return QStringLiteral("%1").arg(c & 0xffffff, 6, 16, QLatin1Char('0')); }
    static bool alike(UINT32 a, UINT32 b) {
        for (int k = 0; k < 24; k += 8)
            if (std::abs(int((a >> k) & 0xff) - int((b >> k) & 0xff)) > 40) return false;
        return true;
    }
    void run(Sink sink, std::function<bool()> keepGoing) {
        ID3D11Device* dev = nullptr;
        ID3D11DeviceContext* ctx = nullptr;
        IDXGIOutputDuplication* dup = nullptr;
        ID3D11Texture2D* staging = nullptr;
        IDXGIOutput1* out1 = nullptr;
        auto fail = [&](const char* step, HRESULT hr) {
            sink(QStringLiteral("screen probe unavailable: %1 0x%2").arg(QLatin1String(step)).arg(quint32(hr), 8, 16, QLatin1Char('0')));
        };
        HRESULT hr = D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, 0, nullptr, 0, D3D11_SDK_VERSION, &dev, nullptr, &ctx);
        if (FAILED(hr)) hr = D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_WARP, nullptr, 0, nullptr, 0, D3D11_SDK_VERSION, &dev, nullptr, &ctx);
        IDXGIDevice* dxdev = nullptr;
        IDXGIAdapter* adapter = nullptr;
        IDXGIOutput* out = nullptr;
        DXGI_OUTPUT_DESC od = {};
        if (SUCCEEDED(hr)) hr = dev->QueryInterface(__uuidof(IDXGIDevice), reinterpret_cast<void**>(&dxdev));
        if (SUCCEEDED(hr)) hr = dxdev->GetAdapter(&adapter);
        if (SUCCEEDED(hr)) hr = adapter->EnumOutputs(0, &out);
        if (SUCCEEDED(hr)) hr = out->GetDesc(&od);
        if (SUCCEEDED(hr)) hr = out->QueryInterface(__uuidof(IDXGIOutput1), reinterpret_cast<void**>(&out1));
        if (SUCCEEDED(hr)) hr = out1->DuplicateOutput(dev, &dup);
        if (SUCCEEDED(hr)) {
            D3D11_TEXTURE2D_DESC d = {};
            d.Width = kPoints; d.Height = 1; d.MipLevels = 1; d.ArraySize = 1;
            d.Format = DXGI_FORMAT_B8G8R8A8_UNORM; d.SampleDesc.Count = 1;
            d.Usage = D3D11_USAGE_STAGING; d.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
            hr = dev->CreateTexture2D(&d, nullptr, &staging);
        }
        if (FAILED(hr)) fail("setup", hr);
        const qint64 t0 = QDateTime::currentMSecsSinceEpoch();
        UINT32 ref[3] = {0, 0, 0};
        bool haveRef = false;
        int frames = 0, missing = 0, unseen = 0;
        bool firstFrame = true, coveredAtStart = false;
        std::vector<std::pair<qint64, std::array<UINT32, kPoints>>> seen;
        while (SUCCEEDED(hr) && keepGoing()) {
            DXGI_OUTDUPL_FRAME_INFO info = {};
            IDXGIResource* res = nullptr;
            const HRESULT a = dup->AcquireNextFrame(50, &info, &res);
            if (a == DXGI_ERROR_WAIT_TIMEOUT) continue;
            if (FAILED(a)) { fail("AcquireNextFrame", a); break; }
            ID3D11Texture2D* tex = nullptr;
            // a frame with no new desktop image (the first one after duplicating is black) says nothing
            if (info.LastPresentTime.QuadPart == 0) { res->Release(); dup->ReleaseFrame(); continue; }
            if (SUCCEEDED(res->QueryInterface(__uuidof(ID3D11Texture2D), reinterpret_cast<void**>(&tex)))) {
                const LONG dw = od.DesktopCoordinates.right - od.DesktopCoordinates.left;
                const LONG dh = od.DesktopCoordinates.bottom - od.DesktopCoordinates.top;
                for (int i = 0; i < kPoints; ++i) {
                    const LONG x = qBound(0L, pts_[i].x - od.DesktopCoordinates.left, dw - 1);
                    const LONG y = qBound(0L, pts_[i].y - od.DesktopCoordinates.top, dh - 1);
                    D3D11_BOX b = {UINT(x), UINT(y), 0, UINT(x) + 1, UINT(y) + 1, 1};
                    ctx->CopySubresourceRegion(staging, 0, i, 0, 0, tex, 0, &b);
                }
                D3D11_MAPPED_SUBRESOURCE m = {};
                if (SUCCEEDED(ctx->Map(staging, 0, D3D11_MAP_READ, 0, &m))) {
                    const UINT32* px = static_cast<const UINT32*>(m.pData);
                    std::array<UINT32, kPoints> c;
                    for (int i = 0; i < kPoints; ++i) c[i] = px[i];
                    ctx->Unmap(staging, 0);
                    const qint64 t = QDateTime::currentMSecsSinceEpoch() - t0;
                    seen.push_back({t, c});
                    // composed desktop frames this read did not see
                    if (info.AccumulatedFrames > 1) unseen += int(info.AccumulatedFrames) - 1;
                    QStringList all;
                    for (int i = 4; i < kPoints; ++i) all << hex(c[i]);
                    sink(QStringLiteral("screen +%1 window %2%3").arg(t).arg(all.join(QLatin1Char(' ')))
                             .arg(info.AccumulatedFrames > 1 ? QStringLiteral(" (%1 frames unseen)").arg(info.AccumulatedFrames - 1)
                                                             : QString()));
                    // the bar as it was when the switch began: the first real desktop image
                    // the bar as it was when the switch began: the first real desktop image with
                    // melo on top at the bar point (taken while covered, it would call the cover melo)
                    if (!haveRef && ((c[0] | c[1] | c[2]) & 0xffffff)) {
                        const QString why = notJudged();
                        const bool unlike = lastRefSet_ && !alike(c[0], lastRef_[0]) && !alike(c[1], lastRef_[1]) && !alike(c[2], lastRef_[2]);
                        if (why.isEmpty() && !unlike) { for (int i = 0; i < 3; ++i) ref[i] = c[i]; haveRef = true; }
                        else {
                            // the last switch's bar is the reference: this one began without it on screen
                            if (lastRefSet_) { for (int i = 0; i < 3; ++i) ref[i] = lastRef_[i]; haveRef = true; }
                            sink(QStringLiteral("screen +%1 as the switch began, %2: NO MELO AT THE BAR").arg(t)
                                     .arg(why.isEmpty() ? QStringLiteral("melo on top but its bar not drawn") : why));
                        }
                    }
                    const bool melo = alike(c[0], ref[0]) || alike(c[1], ref[1]) || alike(c[2], ref[2]);
                    QString why = melo ? QString() : notJudged();
                    if (firstFrame) { coveredAtStart = why.startsWith(QLatin1String("another window")); firstFrame = false; }
                    // a window over melo that was not there as the switch began: melo went under it
                    if (!coveredAtStart && why.startsWith(QLatin1String("another window"))) {
                        sink(QStringLiteral("screen +%1 melo went under another window %2").arg(t).arg(why.mid(28)));
                        why.clear();
                    }
                    ++frames;
                    if (!melo && why.isEmpty()) ++missing;
                    sink(QStringLiteral("screen +%1 bar %2 %3 %4 body %5 %6").arg(t)
                             .arg(hex(c[0]), hex(c[1]), hex(c[2]), hex(c[3]))
                             .arg(melo ? QStringLiteral("melo") : why.isEmpty() ? QStringLiteral("NO MELO AT THE BAR")
                                                                                : QStringLiteral("not judged: ") + why));
                }
                tex->Release();
            }
            res->Release();
            dup->ReleaseFrame();
        }
        // a flash: a point leaves its colour for at most 3 desktop frames and comes back
        int flashes = 0;
        for (int i = 0; i < kPoints; ++i)
            for (size_t k = 1; k + 1 < seen.size(); ++k) {
                const UINT32 before = seen[k - 1].second[i];
                if (alike(seen[k].second[i], before)) continue;
                size_t e = k;
                while (e < seen.size() && e < k + 3 && !alike(seen[e].second[i], before)) ++e;
                if (e < seen.size() && alike(seen[e].second[i], before)) {
                    ++flashes;
                    sink(QStringLiteral("screen FLASH at %1 (%2,%3) +%4 to +%5: %6 became %7")
                             .arg(QLatin1String(pointName(i))).arg(pts_[i].x).arg(pts_[i].y)
                             .arg(seen[k].first).arg(seen[e].first).arg(hex(before), hex(seen[k].second[i])));
                }
                k = e;
            }
        if (haveRef) { for (int i = 0; i < 3; ++i) lastRef_[i] = ref[i]; lastRefSet_ = true; }
        if (SUCCEEDED(hr))
            sink(QStringLiteral("screen probe: %1 desktop frames, %2 without melo at the bar, %3 flashes elsewhere, %4 composed frames unseen")
                     .arg(frames).arg(missing).arg(flashes).arg(unseen));
        for (IUnknown* u : std::initializer_list<IUnknown*>{staging, dup, out1, out, adapter, dxdev, ctx, dev})
            if (u) u->Release();
    }
    static const char* pointName(int i) {
        static const char* names[kPoints] = {"bar left", "bar middle", "bar right", "main body",
            "main top left", "main top middle", "main top right", "main middle left", "main middle right",
            "main lower left", "main lower middle", "main lower right",
            "above the bar left", "above the bar middle", "above the bar right",
            "bar bottom-left corner", "bar bottom-right corner", "main top-left corner", "main top-right corner"};
        return names[i];
    }
    POINT pts_[kPoints] = {};
    HWND hMain_ = nullptr, hMini_ = nullptr;
    UINT32 lastRef_[3] = {0, 0, 0};   // the bar as the last switch saw it
    bool lastRefSet_ = false;
    std::thread th_;
};

// MELO_GEOM_DEBUG: a mini/full switch, from its request until 1 s after the last event.
// A thread reads both windows' cloak, visibility, layered alpha and stacking every
// 2 ms; the GUI thread adds calls and presents. At the end one line says whether a
// melo window was on screen throughout: shown = uncloaked, visible, alpha above 0,
// and presented since its uncloak.
class SwitchLog {
public:
    static SwitchLog& it() { static SwitchLog s; return s; }
    void begin(QWindow* main, QWindow* mini) {
        if (!geomDebug() || !main || !mini) return;
        // a switch while the last is still logged closes that one; one still holding says so
        if (running()) {
            bool holding;
            { std::lock_guard<std::mutex> g(m_); holding = holding_; }
            if (holding) call(QStringLiteral("the next switch began during the hold"));
            finish();
        }
        std::lock_guard<std::mutex> g(m_);
        ++n_;
        running_ = true;
        holding_ = false;
        heldEver_ = false;
        endAt_ = nowMs() + 3000;   // with no hold, 3 s; a hold moves it to 1 s after its end
        hMain_ = hwndIfCreated(main);
        hMini_ = hwndIfCreated(mini);
        t0_ = nowMs();
        lastMs_ = t0_;
        events_.clear();
        auto* qm = qobject_cast<QQuickWindow*>(main);
        auto* qn = qobject_cast<QQuickWindow*>(mini);
        if (qm) cm_ = QObject::connect(qm, &QQuickWindow::frameSwapped, qm, [] { it().event(0, 'f', 1); });
        if (qn) cn_ = QObject::connect(qn, &QQuickWindow::frameSwapped, qn, [] { it().event(1, 'f', 1); });
        poll_ = std::thread([this] { pollLoop(); });
        probe_.start(hMain_, hMini_, [](const QString& line) { it().event(-1, 'x', 0, line); },
                     [this] { std::lock_guard<std::mutex> g(m_); return running_ && nowMs() <= endAt_; });
    }
    // w: 0 main, 1 mini, -1 both; kind: f frame, c cloaked, v visible, a alpha, z main above mini, x call
    void event(int w, char kind, long long value, const QString& note = {}) {
        std::lock_guard<std::mutex> g(m_);
        if (!running_) return;
        events_.push_back({nowMs() - t0_, w, kind, value, note});
    }
    void call(const QString& what) { event(-1, 'x', 0, what); }
    // the hold's start and end, and the evidence it waits for: the incoming frame
    // finished (fence) and DWM's compositions after it
    void holdStarts() { std::lock_guard<std::mutex> g(m_); holding_ = true; heldEver_ = true; endAt_ = LLONG_MAX; }
    void holdEnds() { std::lock_guard<std::mutex> g(m_); holding_ = false; endAt_ = nowMs() + 1000; }
    bool running() { std::lock_guard<std::mutex> g(m_); return running_; }
private:
    struct Ev { qint64 t; int w; char kind; long long v; QString note; };
    static qint64 nowMs() { return QDateTime::currentMSecsSinceEpoch(); }
    static QString describeWindow(HWND h) {
        if (!h) return QStringLiteral("none");
        wchar_t cls[64] = {}, title[64] = {};
        GetClassNameW(h, cls, 64); GetWindowTextW(h, title, 64);
        DWORD pid = 0; GetWindowThreadProcessId(h, &pid);
        return QStringLiteral("%1 \"%2\"%3").arg(QString::fromWCharArray(cls), QString::fromWCharArray(title),
                                                  pid == GetCurrentProcessId() ? QStringLiteral(" (melo)") : QString());
    }
    // the first visible, uncloaked window of another process above melo's top window that overlaps it
    static QString windowOverMelo(HWND hMain, HWND hMini) {
        HWND top = nullptr;
        for (HWND h = GetTopWindow(nullptr); h; h = GetWindow(h, GW_HWNDNEXT))
            if ((h == hMain || h == hMini) && !isCloaked(h) && IsWindowVisible(h)) { top = h; break; }
        if (!top) return {};
        RECT mr = {}; GetWindowRect(top, &mr);
        for (HWND h = GetWindow(top, GW_HWNDPREV); h; h = GetWindow(h, GW_HWNDPREV)) {
            RECT r = {}, i = {};
            DWORD pid = 0; GetWindowThreadProcessId(h, &pid);
            if (pid == GetCurrentProcessId() || !IsWindowVisible(h) || isCloaked(h) || !GetWindowRect(h, &r)) continue;
            if (!IntersectRect(&i, &r, &mr)) continue;
            if ((GetWindowLongPtrW(h, GWL_EXSTYLE) & WS_EX_TRANSPARENT) && (GetWindowLongPtrW(h, GWL_EXSTYLE) & WS_EX_LAYERED)) continue;
            return describeWindow(h);
        }
        return {};
    }
    void pollLoop() {
        long long last[2][3] = {{-1, -1, -1}, {-1, -1, -1}};
        long long lastZ = -1;
        QString lastOver = QStringLiteral("?");
        HWND lastFg = reinterpret_cast<HWND>(-1);
        LONG_PTR lastEx[2] = {-1, -1};
        for (;;) {
            HWND hs[2];
            {
                std::lock_guard<std::mutex> g(m_);
                if (nowMs() > endAt_) break;
                hs[0] = hMain_; hs[1] = hMini_;
            }
            for (int w = 0; w < 2; ++w) {
                DWORD cl = 0;
                DwmGetWindowAttribute(hs[w], DWMWA_CLOAKED, &cl, sizeof(cl));
                BYTE alpha = 255; DWORD flags = 0;
                const bool layered = GetWindowLongPtrW(hs[w], GWL_EXSTYLE) & WS_EX_LAYERED;
                if (layered && GetLayeredWindowAttributes(hs[w], nullptr, &alpha, &flags) && !(flags & LWA_ALPHA)) alpha = 255;
                const long long now[3] = {(long long)cl, IsWindowVisible(hs[w]) ? 1 : 0, layered ? (long long)alpha : 255};
                const char kinds[3] = {'c', 'v', 'a'};
                for (int k = 0; k < 3; ++k)
                    if (now[k] != last[w][k]) { last[w][k] = now[k]; event(w, kinds[k], now[k]); }
            }
            // main above mini: walk up from mini looking for main
            long long above = 0;
            for (HWND h = GetWindow(hs[1], GW_HWNDPREV); h; h = GetWindow(h, GW_HWNDPREV))
                if (h == hs[0]) { above = 1; break; }
            if (above != lastZ) { lastZ = above; event(-1, 'z', above); }
            // another program's window over melo, the foreground window, and the styles that
            // decide whether melo draws and takes clicks: each logged as it changes
            const QString over = windowOverMelo(hs[0], hs[1]);
            if (over != lastOver) { lastOver = over; call(over.isEmpty() ? QStringLiteral("nothing over melo")
                                                                     : QStringLiteral("over melo: ") + over); }
            const HWND fg = GetForegroundWindow();
            if (fg != lastFg) {
                lastFg = fg;
                call(QStringLiteral("foreground: ") + (fg == hs[0] ? QStringLiteral("main") : fg == hs[1] ? QStringLiteral("mini")
                                                       : describeWindow(fg)));
            }
            for (int w = 0; w < 2; ++w) {
                const LONG_PTR ex = GetWindowLongPtrW(hs[w], GWL_EXSTYLE) & (WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOREDIRECTIONBITMAP);
                if (ex != lastEx[w]) {
                    lastEx[w] = ex;
                    call(QStringLiteral("%1 exstyle%2%3%4").arg(w ? QStringLiteral("mini") : QStringLiteral("main"),
                         ex & WS_EX_LAYERED ? QStringLiteral(" layered") : QString(), ex & WS_EX_TRANSPARENT ? QStringLiteral(" transparent") : QString(),
                         ex & WS_EX_NOREDIRECTIONBITMAP ? QStringLiteral(" noredirection") : QString()));
                }
            }
            Sleep(2);
        }
        const int n = n_;
        QMetaObject::invokeMethod(qGuiApp, [this, n] { if (n == n_) finish(); }, Qt::QueuedConnection);
    }
    void finish() {
        {
            std::lock_guard<std::mutex> g(m_);
            if (!running_) return;
            endAt_ = 0;   // the poll loop ends at its next turn
        }
        if (poll_.joinable()) poll_.join();
        probe_.stop();
        QObject::disconnect(cm_);
        QObject::disconnect(cn_);
        std::vector<Ev> ev;
        int n;
        {
            std::lock_guard<std::mutex> g(m_);
            running_ = false;
            ev.swap(events_);
            n = n_;
        }
        static const char* names[2] = {"main", "mini"};
        for (const Ev& e : ev) {
            QString what;
            switch (e.kind) {
            case 'f': what = QStringLiteral("%1 presents").arg(names[e.w]); break;
            case 'c': what = QStringLiteral("%1 cloaked %2").arg(names[e.w]).arg(e.v); break;
            case 'v': what = QStringLiteral("%1 visible %2").arg(names[e.w]).arg(e.v); break;
            case 'a': what = QStringLiteral("%1 alpha %2").arg(names[e.w]).arg(e.v); break;
            case 'z': what = e.v ? QStringLiteral("main above mini") : QStringLiteral("mini above main"); break;
            default: what = e.note;
            }
            winLogf(QStringLiteral("switch %1 +%2 %3").arg(n).arg(e.t).arg(what));
        }
        // The verdict from the hold's evidence: the outgoing window may go only once a
        // frame the incoming window presented after its uncloak is finished (fence) and
        // DWM has composed twice since. Anything hidden before that is a gap risk.
        qint64 composedAt = -1, hiddenAt = -1, uncloakIn = -1;
        QString hiddenWhat;
        for (const Ev& e : ev) {
            if (e.kind != 'x') continue;
            if (e.note.startsWith(QLatin1String("incoming composed"))) composedAt = e.t;
            else if (e.note.startsWith(QLatin1String("uncloak")) && uncloakIn < 0) uncloakIn = e.t;
            else if (e.note.startsWith(QLatin1String("hold ends"))) { hiddenAt = e.t; hiddenWhat = e.note; }
        }
        QString verdict;
        if (!heldEver_) verdict = QStringLiteral("no hold (cloaking off or the same window)");
        else if (hiddenAt < 0)
            verdict = QStringLiteral("covered: the next switch began during the hold, the outgoing window stayed shown");
        else if (composedAt >= 0 && composedAt <= hiddenAt)
            verdict = QStringLiteral("covered throughout: incoming uncloaked +%1, its frame composed +%2, outgoing hidden +%3")
                          .arg(uncloakIn).arg(composedAt).arg(hiddenAt);
        else
            verdict = QStringLiteral("GAP RISK: outgoing hidden +%1 with no composed incoming frame (%2)").arg(hiddenAt).arg(hiddenWhat);
        winLogf(QStringLiteral("switch %1: %2").arg(n).arg(verdict));
        // the screen's own answer, when the probe ran
        QStringList gone;
        qint64 goneFrom = -1, lastT = -1;
        int screenFrames = 0, unjudged = 0;
        QStringList flashes;
        for (const Ev& e : ev) {
            if (e.kind == 'x' && e.note.startsWith(QLatin1String("screen FLASH at ")))
                flashes << e.note.mid(16, e.note.indexOf(QLatin1Char(':')) - 16);
            if (e.kind != 'x' || !e.note.startsWith(QLatin1String("screen +")) || e.note.contains(QLatin1String(" window "))) continue;
            ++screenFrames;
            if (e.note.contains(QLatin1String("not judged"))) ++unjudged;
            const bool no = e.note.endsWith(QLatin1String("NO MELO AT THE BAR"));
            if (no && goneFrom < 0) goneFrom = e.t;
            if (!no && goneFrom >= 0) { gone << QStringLiteral("+%1 to +%2").arg(goneFrom).arg(e.t); goneFrom = -1; }
            lastT = e.t;
        }
        if (goneFrom >= 0) gone << QStringLiteral("+%1 to +%2 (last frame)").arg(goneFrom).arg(lastT);
        const QString unjudgedNote = unjudged ? QStringLiteral(" (%1 not judged: melo moved or covered)").arg(unjudged) : QString();
        if (screenFrames)
            winLogf((gone.isEmpty() ? QStringLiteral("switch %1 screen: melo at the bar in all %2 desktop frames").arg(n).arg(screenFrames - unjudged)
                                    : QStringLiteral("switch %1 screen: NO MELO AT THE BAR %2").arg(n).arg(gone.join(QStringLiteral(", "))))
                    + unjudgedNote
                    + (flashes.isEmpty() ? QString() : QStringLiteral("; FLASH elsewhere: %1").arg(flashes.join(QStringLiteral(", ")))));
    }
    std::mutex m_;
    bool running_ = false;
    int n_ = 0;
    HWND hMain_ = nullptr, hMini_ = nullptr;
    qint64 t0_ = 0, lastMs_ = 0, endAt_ = 0;
    ScreenProbe probe_;
    bool holding_ = false, heldEver_ = false;
    std::vector<Ev> events_;
    std::thread poll_;
    QMetaObject::Connection cm_, cn_;
};

static void switchCall(const QString& what) { SwitchLog::it().call(what); }
void WindowController::switchLogBegin() { SwitchLog::it().begin(meloWindow("melo"), meloWindow("melo-mini")); }
void WindowController::switchNote(const QString& text) { SwitchLog::it().call(text); }

struct HeldCloak {
    HWND h = nullptr;
    HWND in = nullptr;
    QMetaObject::Connection frame;
    QElapsedTimer since;
    int frames = 0;
    QPointer<QTimer> recheck, poll;
    QPointer<QQuickWindow> inWin;
    // a frame presented after the uncloak, fenced: done once the GPU (WARP too) has finished it
    ID3D11DeviceContext* ctx = nullptr;
    ID3D11Query* fence = nullptr;
    bool fenced = false;
    ULONGLONG composedAt = 0;   // DWM's composition count when the fence signalled
};
static ULONGLONG dwmCompositions() {
    DWM_TIMING_INFO t = {};
    t.cbSize = sizeof(t);
    return SUCCEEDED(DwmGetCompositionTimingInfo(nullptr, &t)) ? t.cFrame : 0;
}
static HeldCloak g_held;
static QPointer<WindowController> g_ctl;
// the incoming window has presented twice since its uncloak, is shown and is above the held one
static bool heldMayGo() {
    if (!g_held.h || !g_held.in) return false;
    if (!g_held.fenced) {
        if (g_held.fence && g_held.ctx) {
            BOOL done = FALSE;
            if (g_held.ctx->GetData(g_held.fence, &done, sizeof(done), D3D11_ASYNC_GETDATA_DONOTFLUSH) != S_OK) return false;
        } else if (g_held.frames < 3) {
            return false;   // no fence (OpenGL): three presents, the queue's depth, then the compositions
        }
        g_held.fenced = true;
        g_held.composedAt = dwmCompositions();
        switchCall(QStringLiteral("incoming frame finished, DWM composition %1").arg(g_held.composedAt));
    }
    // the first composition takes the flip and the commit, the second covers one that came mid-composition
    if (dwmCompositions() < g_held.composedAt + 2) return false;
    DWORD cl = 0;
    DwmGetWindowAttribute(g_held.in, DWMWA_CLOAKED, &cl, sizeof(cl));
    if (cl || !IsWindowVisible(g_held.in)) {
        switchCall(QStringLiteral("hold waits: the incoming window is %1").arg(cl ? QStringLiteral("cloaked") : QStringLiteral("not visible")));
        return false;
    }
    for (HWND w = GetWindow(g_held.h, GW_HWNDPREV); w; w = GetWindow(w, GW_HWNDPREV))
        if (w == g_held.in) {
            switchCall(QStringLiteral("incoming composed: DWM composition %1").arg(dwmCompositions()));
            return true;
        }
    switchCall(QStringLiteral("hold: the incoming frame is composed, raised above the outgoing window"));
    stackAbove(g_held.in, g_held.h);
    g_held.composedAt = dwmCompositions();   // two more compositions with it on top
    return false;
}
static void releaseHeld(bool cloak, const char* why) {
    if (!g_held.h) return;
    QObject::disconnect(g_held.frame);
    if (g_held.recheck) g_held.recheck->deleteLater();
    if (g_held.poll) g_held.poll->deleteLater();
    if (g_held.fence) { g_held.fence->Release(); g_held.fence = nullptr; }
    g_held.ctx = nullptr;
    g_held.fenced = false;
    const HWND h = g_held.h;
    g_held.h = nullptr;
    if (g_ctl) emit g_ctl->heldWindowChanged();
    const HWND hMain = hwndIfCreated(meloWindow("melo")), hMini = hwndIfCreated(meloWindow("melo-mini"));
    if (!cloak) { if (g_pass) g_pass->release(); return; }
    if (h == hMain && hMini) ownMainsWindowsBy(hMini);   // owned windows cloak with their owner
    handActivation(h, h == hMain ? hMini : hMain);
    setCloaked(h, true);
    keepOnTop(h == hMain ? hMini : hMain);
    if (g_pass) g_pass->release();   // cloaked, it takes no clicks either way
    const HWND shown = h == hMain ? hMini : hMain;
    moveTaskbarButton(shown, h, hMain);
    switchCall(QStringLiteral("hold ends: %1").arg(QLatin1String(why)));
    SwitchLog::it().holdEnds();
    winLogf(QStringLiteral("%1 hidden %2 ms after the swap, %3")
                .arg(h == hMain ? QStringLiteral("main") : QStringLiteral("mini"))
                .arg(g_held.since.elapsed()).arg(QLatin1String(why)));
}

QString WindowController::heldWindow() const {
    if (!g_held.h) return {};
    return g_held.h == hwndIfCreated(meloWindow("melo")) ? QStringLiteral("melo") : QStringLiteral("melo-mini");
}

// melo and melo-mini only: 0 cloaks, anything else uncloaks; other captions are
// left alone. Uncloaks run first, so a swap split over two DWM frames shows both
// windows, one on the other's bar, rather than neither. false: not cloaking, QML
// opacity hides the window instead.
bool WindowController::setWindowOpacities(const QVariantList& windows, bool) {
    QWindow* main = meloWindow("melo");
    QWindow* mini = meloWindow("melo-mini");
    int wantMain = -1, wantMini = -1;
    for (const QVariant& v : windows) {
        const QVariantMap e = v.toMap();
        const QString t = e.value(QStringLiteral("title")).toString();
        const int show = e.value(QStringLiteral("opacity")).toDouble() > 0 ? 1 : 0;
        if (t == QLatin1String("melo")) wantMain = show;
        else if (t == QLatin1String("melo-mini")) wantMini = show;
    }
    if (wantMain < 0 && wantMini < 0) return false;
    const int askMain = wantMain, askMini = wantMini;
    const HWND hMain = hwndOf(main), hMini = hwndOf(mini);
    static QSet<HWND> stamped;
    for (HWND h : {hMain, hMini})
        if (h && !stamped.contains(h)) { stamped.insert(h); meloStampWindowIdentity(h); }
    const QString mainBefore = shownText(hMain), miniBefore = shownText(hMini);
    bool ok = !g_cloakOff, inherited = false;
    int reowned = 0;
    QElapsedTimer swapClock;
    swapClock.start();
    // a swap: one window comes in while the other goes
    const bool swapIn = !g_cloakOff && hMain && hMini
                        && ((wantMain == 1 && wantMini == 0 && isCloaked(hMain) && !isCloaked(hMini))
                            || (wantMini == 1 && wantMain == 0 && isCloaked(hMini) && !isCloaked(hMain)));
    // a window asked back while it waits to be hidden stays; asked hidden again, it keeps waiting
    if (g_held.h && ((g_held.h == hMain && wantMain == 1) || (g_held.h == hMini && wantMini == 1)))
        releaseHeld(false, "");
    if (g_held.h && !swapIn) {
        if (g_held.h == hMain && wantMain == 0) wantMain = -1;
        if (g_held.h == hMini && wantMini == 0) wantMini = -1;
    } else if (g_held.h) {
        releaseHeld(true, "next swap");
    }
    HWND holdOut = nullptr;
    if (swapIn && !winOff("hold")) {
        holdOut = wantMain == 0 ? hMain : hMini;
        if (holdOut == hMain) wantMain = -1; else wantMini = -1;
    }
    if (!g_cloakOff) {
        // read from what was asked: the hold has already taken the outgoing window out of the wants
        // the incoming window comes in under the outgoing one, which covers the bar for it
        // until its own frame is composed; heldMayGo raises it then
        if (swapIn && !winOff("stack")) {
            if (askMain == 1) stackUnder(hMain, hMini);
            else stackUnder(hMini, hMain);
        }
        if (wantMain == 1 && hMain) ok = setCloaked(hMain, false) && ok;
        if (wantMini == 1 && hMini) ok = setCloaked(hMini, false) && ok;
        // between the uncloaks and the cloaks, so main's windows are never on a cloaked owner
        const bool mainHidden = wantMain == 0 || (wantMain < 0 && isCloaked(hMain));
        reowned = ownMainsWindowsBy(mainHidden && hMini && !isCloaked(hMini) ? hMini : hMain);
        if (wantMain == 0 && hMain) { handActivation(hMain, hMini); ok = setCloaked(hMain, true) && ok; keepOnTop(hMini); }
        if (wantMini == 0 && hMini) { handActivation(hMini, hMain); ok = setCloaked(hMini, true) && ok; keepOnTop(hMain); }
        inherited = wantMini == 1 && hMini && isCloaked(hMini);
        if (inherited) {
            setCloaked(hMain, false);
            setCloaked(hMini, false);
            g_cloakOff = true;
            ok = false;
        }
    }
    if (g_cloakOff) reowned += ownMainsWindowsBy(hMain);
    if (holdOut) {
        auto* in = qobject_cast<QQuickWindow*>(holdOut == hMain ? mini : main);
        g_ctl = this;
        g_held.h = holdOut;
        g_held.frames = 0;
        g_held.since.start();
        emit heldWindowChanged();
        g_held.in = holdOut == hMain ? hMini : hMain;
        // Linux's rule: the window going out stays until the one coming in is on screen
        // above it. Never on a timer: a check that fails waits for the next frame.
        // A Present returns before the frame is composed: the second one means the first is shown.
        if (in) {
            g_held.inWin = in;
            // Direct3D: the device context the scene graph renders with; null on OpenGL
            if (QSGRendererInterface* ri = in->rendererInterface())
                g_held.ctx = static_cast<ID3D11DeviceContext*>(ri->getResource(in, QSGRendererInterface::DeviceContextResource));
            // every frame here was presented after the uncloak: the first one is fenced
            g_held.frame = QObject::connect(in, &QQuickWindow::frameSwapped, in, [in] {
                ++g_held.frames;
                if (g_held.ctx && !g_held.fence) {
                    ID3D11Device* dev = nullptr;
                    g_held.ctx->GetDevice(&dev);
                    D3D11_QUERY_DESC d = {D3D11_QUERY_EVENT, 0};
                    if (dev && SUCCEEDED(dev->CreateQuery(&d, &g_held.fence))) {
                        g_held.ctx->End(g_held.fence);
                        g_held.ctx->Flush();
                        switchCall(QStringLiteral("incoming frame fenced"));
                    }
                    if (dev) dev->Release();
                }
                if (heldMayGo()) releaseHeld(true, "the incoming frame is composed, above it");
            }, Qt::QueuedConnection);
            in->update();
            // waiting for the fence and the compositions: 4 ms; never gives up the hold
            auto* p = new QTimer(in);
            p->setInterval(4);
            QObject::connect(p, &QTimer::timeout, in, [] {
                if (heldMayGo()) releaseHeld(true, "the incoming frame is composed, above it");
            });
            p->start();
            g_held.poll = p;
            // the incoming window may draw nothing more on its own: ask it again
            auto* t = new QTimer(in);
            t->setInterval(100);
            QObject::connect(t, &QTimer::timeout, in, [in] { if (g_held.h && !g_held.fence) in->update(); });
            t->start();
            g_held.recheck = t;
        }
        inputPass(this)->hold(holdOut);
        SwitchLog::it().call(QStringLiteral("hold starts on %1").arg(holdOut == hMain ? QStringLiteral("main") : QStringLiteral("mini")));
        SwitchLog::it().holdStarts();
    }
    const qint64 swapMs = swapClock.elapsed();
    // taskbar calls after the swap: they go to Explorer and pump messages
    QElapsedTimer tabClock;
    tabClock.start();
    if (!g_held.h) {
        const bool miniShown = hMini && !isCloaked(hMini), mainShown = hMain && !isCloaked(hMain);
        if (miniShown && !mainShown) moveTaskbarButton(hMini, hMain, hMain);
        else if (mainShown) moveTaskbarButton(hMain, miniShown ? nullptr : hMini, hMain);
    }
    const qint64 tabMs = tabClock.elapsed();
    // every call but a repeat of the last: before→after per window, then the result
    const auto part = [](const char* name, const QString& before, HWND h, int want) {
        const QString after = shownText(h);
        QString t = QStringLiteral(" %1 %2").arg(QLatin1String(name), before == after ? after : before + QStringLiteral("→") + after);
        if (want >= 0 && h && after != QString::number(want)) t += QStringLiteral(" (wanted %1)").arg(want);
        return t;
    };
    QString line = QStringLiteral("opacities") + part("main", mainBefore, hMain, wantMain)
                   + part("mini", miniBefore, hMini, wantMini)
                   + (reowned ? QStringLiteral(" owner of %1 moved").arg(reowned) : QString())
                   + QStringLiteral(" (swap %1 ms, taskbar %2 ms)").arg(swapMs).arg(tabMs)
                   + (inherited ? QStringLiteral(" failed, the bar hides with main; cloaking off")
                      : g_cloakOff ? QStringLiteral(" off") : ok ? QStringLiteral(" ok") : QStringLiteral(" failed"));
    // the shown window changes: which way, where the window left was and where the shown one is
    const bool toMini = askMain == 0 && askMini == 1 && mainBefore != QLatin1String("0");
    const bool toFull = askMain == 1 && askMini == 0 && miniBefore != QLatin1String("0");
    if ((toMini || toFull) && main && mini) {
        QWindow* from = toMini ? main : mini;
        QWindow* to = toMini ? mini : main;
        line += QStringLiteral(", %1 from %2 to %3")
                    .arg(toMini ? QStringLiteral("full→mini") : QStringLiteral("mini→full"),
                         rectText(from->geometry()), rectText(to->geometry()));
    }
    static QString lastLine;
    if (line != lastLine) {
        lastLine = line;
        logLine(QStringLiteral("[window] %1 ").arg(QDateTime::currentMSecsSinceEpoch()) + line);
    }
    return !g_cloakOff;
}
// false: the caller's own QWindow::setPosition already performed the move on
// this platform (only Wayland needs the compositor to do it).
bool WindowController::moveWindows(const QVariantList&) { return false; }
bool WindowController::setKeepAbove(bool on) {
    bool any = false;
    for (QWindow* w : QGuiApplication::topLevelWindows()) {
        const QString t = w->title();
        if (t != QLatin1String("melo") && t != QLatin1String("melo-mini")) continue;
        w->setFlag(Qt::WindowStaysOnTopHint, on);
        any = true;
    }
    return any;
}
// The system window menu at (x, y) in the window, with what the window can do enabled
bool WindowController::showWindowMenu(QQuickWindow* win, int x, int y) {
    const HWND h = hwndOf(win);
    if (!h) return false;
    const HMENU menu = GetSystemMenu(h, FALSE);
    if (!menu) return false;
    const LONG_PTR style = GetWindowLongPtrW(h, GWL_STYLE);
    const bool zoomed = IsZoomed(h);
    const auto enable = [menu](UINT cmd, bool on) { EnableMenuItem(menu, cmd, MF_BYCOMMAND | (on ? MF_ENABLED : MF_GRAYED)); };
    enable(SC_RESTORE, zoomed);
    enable(SC_MOVE, !zoomed);
    enable(SC_SIZE, !zoomed && (style & WS_THICKFRAME));
    enable(SC_MINIMIZE, style & WS_MINIMIZEBOX);
    enable(SC_MAXIMIZE, !zoomed && (style & WS_MAXIMIZEBOX));
    enable(SC_CLOSE, true);
    SetMenuDefaultItem(menu, SC_CLOSE, FALSE);
    const qreal dpr = win->devicePixelRatio();
    POINT p = {LONG(x * dpr), LONG(y * dpr)};
    ClientToScreen(h, &p);
    const int cmd = TrackPopupMenu(menu, TPM_RETURNCMD | TPM_RIGHTBUTTON | TPM_LEFTALIGN | TPM_TOPALIGN,
                                   p.x, p.y, 0, h, nullptr);
    if (cmd) PostMessageW(h, WM_SYSCOMMAND, WPARAM(cmd), 0);
    return true;
}
bool WindowController::setMiniQueueGlue(bool) { return false; }
// keep-above only: Windows hides an owned window with its minimized owner
bool WindowController::setPluginWindowsAlwaysUp(const QStringList& captions, bool on) {
    bool any = false;
    for (QWindow* w : QGuiApplication::topLevelWindows()) {
        if (!captions.contains(w->title()) || w->title().isEmpty()) continue;
        w->setFlag(Qt::WindowStaysOnTopHint, on);
        any = true;
    }
    return any;
}
bool WindowController::setPluginWindowGlue(const QVariantList&) { return false; }
// A user move or resize of main or the bar: Windows runs it in a modal loop,
// WM_ENTERSIZEMOVE to WM_EXITSIZEMOVE; the first step tells which it is.
class MoveSizeFilter : public QObject, public QAbstractNativeEventFilter {
public:
    explicit MoveSizeFilter(WindowController* owner) : QObject(owner), owner_(owner) {
        qGuiApp->installNativeEventFilter(this);
    }
    bool nativeEventFilter(const QByteArray& type, void* message, qintptr*) override {
        if (type != "windows_generic_MSG") return false;
        const MSG* m = static_cast<const MSG*>(message);
        switch (m->message) {
        case WM_ENTERSIZEMOVE:
            if (!isMelo(m->hwnd)) return false;
            hwnd_ = m->hwnd;
            GetWindowRect(hwnd_, &start_);
            state_ = Pending;
            return false;
        case WM_WINDOWPOSCHANGING: {
            if (state_ != Pending || m->hwnd != hwnd_) return false;
            const auto* wp = reinterpret_cast<const WINDOWPOS*>(m->lParam);
            const bool sized = !(wp->flags & SWP_NOSIZE)
                               && (wp->cx != start_.right - start_.left || wp->cy != start_.bottom - start_.top);
            const bool moved = !(wp->flags & SWP_NOMOVE) && (wp->x != start_.left || wp->y != start_.top);
            if (!sized && !moved) return false;
            state_ = sized ? Sizing : Moving;
            log(sized ? "resize starts" : "move starts");
            QPointer<WindowController> o = owner_;
            QTimer::singleShot(0, owner_, [o, sized] {
                if (!o) return;
                if (sized) emit o->interactiveStarted();
                else emit o->interactiveMoveStarted();
            });
            return false;
        }
        case WM_EXITSIZEMOVE: {
            if (state_ == None || m->hwnd != hwnd_) return false;
            // a grab let go before the window moved ends too: the hover fade holds until then
            state_ = None;
            QPointer<WindowController> o = owner_;
            QTimer::singleShot(0, owner_, [o] { if (o) report(o); });
            return false;
        }
        default:
            return false;
        }
    }
private:
    static bool isMelo(HWND h) {
        return h && (h == hwndIfCreated(meloWindow("melo")) || h == hwndIfCreated(meloWindow("melo-mini")));
    }
    static void log(const char* what) {
        std::fprintf(stderr, "[window] %lld %s\n", static_cast<long long>(QDateTime::currentMSecsSinceEpoch()), what);
        std::fflush(stderr);
    }
    static void report(WindowController* o) {
        QWindow* main = meloWindow("melo");
        QWindow* mini = meloWindow("melo-mini");
        if (!main) return;
        const QPoint c = QCursor::pos();
        const auto over = [&c](QWindow* w) { return w && !isCloaked(hwndIfCreated(w)) && w->frameGeometry().contains(c); };
        const bool inside = over(main) || over(mini);
        log("move or resize ends");
        if (mini) emit o->miniPosition(mini->x(), mini->y());
        emit o->mainGeometry(main->x(), main->y(), main->width(), main->height(), inside);
    }
    enum State { None, Pending, Moving, Sizing };
    WindowController* owner_;
    HWND hwnd_ = nullptr;
    RECT start_ = {};
    State state_ = None;
};

void WindowController::watchMainGeometry() {
    if (winOff("geom")) return;
    static QPointer<MoveSizeFilter> filter;
    if (!filter) filter = new MoveSizeFilter(this);
}
// false: nothing to watch FOR. A user drag on this platform arrives as
// QWindow::xChanged/yChanged, which is where the plugin window host already
// picks it up — the compositor-side watcher exists only because Wayland has no
// such event.
bool WindowController::watchWindowGeometry(const QStringList&) { return false; }
// false: callers fall back to the client-side position, which IS authoritative
// on this platform (only Wayland hides a window's position from its client).
bool WindowController::reportMainGeometry() { return false; }
bool WindowController::applyMainPosition(int, int, bool) { return false; }
void WindowController::applyMainPositionThen(int, int, bool, const QJSValue& then) {
    QJSValue cb = then;
    if (cb.isCallable()) cb.call();
}
bool WindowController::applyMiniGeometry(int, int, int, int) { return false; }
bool WindowController::applyMainGeometry(int, int, int, int) { return false; }

void WindowController::toggleMaximized(QQuickWindow* win) {
    if (win) postMaximizeToggle(hwndOf(win));
}
