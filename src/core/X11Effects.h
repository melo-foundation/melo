#pragma once
#include <QAbstractNativeEventFilter>
#include <QHash>
#include <QObject>
#include <QList>
#include <QRegion>
#include <QString>
#include <QStringList>

class QWindow;

// Blur behind melo's windows for X11 clients of KWin (Plasma X11, or XWayland
// under Plasma Wayland): the _KDE_NET_WM_BLUR_BEHIND_REGION window property.
// KWin's Blur effect reads it while loaded and advertises itself by keeping a
// root-window property of the same name, the check KWindowEffects makes.
// A PropertyNotify on the root tracks the effect being switched on or off.
class X11Blur : public QObject, public QAbstractNativeEventFilter {
    Q_OBJECT
public:
    // null when not on xcb
    static X11Blur* instance();

    bool available() const { return available_; }
    // on=false deletes the property. An empty region is the whole window.
    // followShape: the region is the window's "meloShape" property, re-sent
    // whenever that changes. Kept per window and re-sent on a new X window.
    void setBlur(QWindow* w, bool on, const QRegion& region, bool followShape = false);

    bool nativeEventFilter(const QByteArray& type, void* message, qintptr* result) override;

signals:
    void availabilityChanged();

protected:
    bool eventFilter(QObject* obj, QEvent* ev) override;

private:
    X11Blur();
    bool readAvailable() const;
    void apply(QWindow* w);

    struct State {
        bool on = false;
        bool followShape = false;
        QRegion region;
    };
    QHash<QWindow*, State> states_;
    quint32 root_ = 0;
    quint32 atom_ = 0;
    bool available_ = false;
};

// X11 input shape, leaving the bounding shape (QWindow::setMask) to draw the
// window. null region = input everywhere the window is drawn. Kept on the
// window and re-sent whenever Qt creates its X window. No-op off xcb.
void x11SetInputShape(QWindow* w, const QRegion* region);

// _NET_WM_MOVERESIZE from where the pointer is now. Qt's startSystemResize sends
// the last pointer position that window itself saw, stale when the press was on
// another window. No edges is a move. False off xcb.
bool x11StartSystemResize(QWindow* w, Qt::Edges edges);

// Writes ICCCM WM_NORMAL_HINTS locking min==max to the window's current size
// (or restoring its QWindow min/max bounds), so any EWMH WM disables edge-tiling
// and maximize during moves without breaking programmatic resizes. No-op off xcb.
void x11SetFixedSizeHint(QWindow* w, bool locked);

// Each window's place in _NET_CLIENT_LIST_STACKING, bottom first ("melo@3"), for traces.
// Empty off xcb.
QString x11StackOrder(const QList<QWindow*>& windows);

// Asks the window manager to put w directly under sibling (_NET_RESTACK_WINDOW).
// False off xcb.
bool x11RestackBelow(QWindow* w, QWindow* sibling);

// MELO_GEOM_DEBUG: logs each sync request and ConfigureNotify melo's windows get. No-op off xcb.
void x11InstallSyncTrace();

// w answers the window manager's resize sync only once its frame
// has reached the window (Present CompleteNotify). No-op off xcb.
class QQuickWindow;
void x11PresentSync(QQuickWindow* w);

// Each window, except those titled in skip, stays transparent until its first
// frame. No-op off xcb.
void x11HideUntilDrawn(const QStringList& skip);

// Keeps w above other windows (_NET_WM_STATE_ABOVE): a request to the window manager
// while it is shown, and the state again on each show. Not Qt::WindowStaysOnTopHint:
// Qt gives a window a new X window on the next show after that flag changes, and the
// new one has none of the states, shapes and properties melo set on the old.
// False off xcb.
bool x11SetKeepAbove(QWindow* w, bool on);

// The windows titled in titles, and every "melo-plugin-" window, stay off the
// taskbar and pager (_NET_WM_STATE_SKIP_TASKBAR/SKIP_PAGER), set on each show.
// No-op off xcb.
void x11SkipTaskbar(const QStringList& titles);

// A compositing manager owns _NET_WM_CM_S<screen> for the display's screen.
// True off xcb.
bool x11CompositorRunning();
