#pragma once
#include <QColor>
#include <cstdio>
#include <QCursor>
#include "FileUrl.h"
#include "FrameHold.h"
#include "HeapTrim.h"
#include "OpacityConfirm.h"
#include "ShadowRoom.h"
#include "WindowMask.h"
#include <QEvent>
#include <QGuiApplication>
#include <QMouseEvent>
#include <QObject>
#include <QPointingDevice>
#include <QPointer>
#include <QQuickWindow>
#include <QRegion>
#ifdef Q_OS_WIN
#include <QQuickItem>
#endif
#include <QHash>
#include <QSet>
#include <QSize>
#include <QString>
#include <QStringList>
#include <QScreen>
#include <QJSValue>
#include <QVariantList>
#include <QtGlobal>

class QQuickWindow;
class QTimer;

// Mini-player support: main and mini are both permanently mapped (mapping
// triggers WM animations and loses positions on Wayland); "hidden" is fully
// transparent with the input region off-surface.
// GeometryReceiver: DBus landing pad for KWin-script geometry callbacks. The
// payload is one string ("x,y,w,h,inside") because callDBus marshals JS
// numbers as doubles, which do not match int slots. `inside` = cursor within
// a melo window; after a drag grab the app gets no enter until the mouse moves.
#ifndef Q_OS_WIN
class GeometryReceiver : public QObject {
    Q_OBJECT
    Q_CLASSINFO("D-Bus Interface", "com.melo.Geometry")
public slots:
    void Report(const QString& geo) {
        // KWin raises interactiveMoveResizeStarted for moves too, so the script
        // says which; only a resize needs anything held still. Bare "start"
        // stays a resize so an older payload cannot become a move.
        if (geo == QLatin1String("start")) { emit resizeStarted(); return; }
        if (geo == QLatin1String("startMove")) { emit moveStarted(); return; }
        if (geo == QLatin1String("moved")) { emit userMoved(); return; }
        const QStringList p = geo.split(',');
        // "x,y,w,h,inside[,miniX,miniY]": the bar's place rides along once it exists
        if (p.size() >= 7) {
            bool okX = false, okY = false;
            const double mx = p[5].toDouble(&okX), my = p[6].toDouble(&okY);
            if (okX && okY) emit miniReported(int(mx), int(my));
        }
        if (p.size() >= 4)
            emit reported(int(p[0].toDouble()), int(p[1].toDouble()),
                          int(p[2].toDouble()), int(p[3].toDouble()),
                          p.size() >= 5 && p[4].toInt() == 1);
    }
    // The same landing pad for one named window (watchWindowGeometry), one
    // string for the same reason. "caption,x,y,w,h": the caption is everything
    // left of the last four fields, so a comma in it round-trips. A non-numeric
    // field drops the report; 0 would move the window to the screen corner.
    void ReportWindow(const QString& geo) {
        const QStringList p = geo.split(',');
        if (p.size() < 5) return;
        const qsizetype n = p.size();
        const QString caption = QStringList(p.mid(0, n - 4)).join(QLatin1Char(','));
        if (caption.isEmpty()) return;
        bool ok[4] = {false, false, false, false};
        const double v[4] = {p[n - 4].toDouble(&ok[0]), p[n - 3].toDouble(&ok[1]),
                             p[n - 2].toDouble(&ok[2]), p[n - 1].toDouble(&ok[3])};
        for (const bool b : ok) if (!b) return;
        emit windowReported(caption, int(v[0]), int(v[1]), int(v[2]), int(v[3]));
    }
    // The cursor's height over the bar's top, in logical px, while the bar is
    // being resized with the popup open: the popup's corners resize the bar and
    // the popup at once, and KWin holds the pointer.
    void ReportPopupCursor(const QString& above) {
        bool ok = false;
        const double v = above.toDouble(&ok);
        if (ok) emit popupCursorReported(int(v));
    }
    // The height between the bar's foot and the top of the work area, after the
    // popup's host is fitted: the popup's tallest.
    void ReportPopupRoom(const QString& room) {
        bool ok = false;
        const double v = room.toDouble(&ok);
        if (ok) emit popupRoomReported(int(v));
    }
    // A detached window after a user move or resize: "caption,x,y,w,h,near",
    // near 1 when it was let go just above the bar.
    void ReportPopupWindow(const QString& geo) {
        const QStringList p = geo.split(',');
        if (p.size() != 6) return;
        bool ok[4] = {false, false, false, false};
        const double v[4] = {p[1].toDouble(&ok[0]), p[2].toDouble(&ok[1]),
                             p[3].toDouble(&ok[2]), p[4].toDouble(&ok[3])};
        for (const bool b : ok) if (!b) return;
        emit popupWindowReported(p[0], int(v[0]), int(v[1]), int(v[2]), int(v[3]), p[5].toInt() == 1);
    }
    // What a setWindowOpacities script left: {"g": its generation, "o": {caption: opacity or null}}
    void ReportOpacity(const QString& json) { emit opacityReported(json); }
    // A detached window's interactive resize began: its caption.
    void ReportPopupStart(const QString& caption) { emit popupResizeStartReported(caption); }
    // MELO_GEOM_DEBUG: a size KWin asked a window for during an interactive resize,
    // "caption,w,h,kwinMs", printed to line up with the frame log
    void ReportStep(const QString& step) {
        const QStringList p = step.split(',');
        if (p.size() == 4)
            std::fprintf(stderr, "[req] %s %s %s %s\n", qPrintable(p[3]), qPrintable(p[0]),
                         qPrintable(p[1]), qPrintable(p[2]));
    }
    // MELO_GEOM_DEBUG: where KWin has a window on screen, on every change during a
    // resize, "caption,x,y,w,h,kwinMs"
    void ReportPlace(const QString& place) {
        const QStringList p = place.split(',');
        if (p.size() == 6)
            std::fprintf(stderr, "[place] %s %s x %s y %s w %s h %s\n", qPrintable(p[5]), qPrintable(p[0]),
                         qPrintable(p[1]), qPrintable(p[2]), qPrintable(p[3]), qPrintable(p[4]));
    }
signals:
    void reported(int x, int y, int w, int h, bool cursorInside);
    void miniReported(int x, int y);
    void resizeStarted();
    void moveStarted();
    void userMoved();
    void windowReported(const QString& caption, int x, int y, int w, int h);
    void popupCursorReported(int above);
    void popupWindowReported(const QString& caption, int x, int y, int w, int h, bool nearBar);
    void popupResizeStartReported(const QString& caption);
    void popupRoomReported(int room);
    void opacityReported(const QString& json);
};
#endif

class WindowController : public QObject {
    Q_OBJECT
    // "Any melo window has keyboard focus", from QGuiApplication::
    // focusWindowChanged. Per-window QWindow::active goes stale on Wayland/KWin:
    // melo/melo-mini share a taskbar entry, KWin may focus the hidden one, and
    // its active-false transition can change without emitting.
    Q_PROPERTY(bool appActive READ appActive NOTIFY appActiveChanged)
    // The window's real scale. QML's `Screen.devicePixelRatio` is the output's
    // integer buffer scale (2 on a session rendering windows at 1.1 or 1.9;
    // the fraction arrives per surface via wp-fractional-scale). A counter
    // because QWindow::devicePixelRatio has no NOTIFY: it counts
    // QEvent::DevicePixelRatioChange. Read it inside a binding to re-run it:
    //     readonly property real dpr: (WindowCtl.dprGeneration,
    //                                  WindowCtl.dprOf(Window.window))
    Q_PROPERTY(int dprGeneration READ dprGeneration NOTIFY dprGenerationChanged)
    // Whether the compositor will blur behind a window right now. Live on
    // Wayland and on KWin X11: KWin changes it when its Blur effect is switched
    // on or off.
    Q_PROPERTY(bool blurAvailable READ blurAvailable NOTIFY blurAvailableChanged)
    // Contrast and saturation of the blurred backdrop: KWin 6.6 and older only.
    Q_PROPERTY(bool contrastAvailable READ contrastAvailable NOTIFY contrastAvailableChanged)
    // "kwin", "flag", "menu" or "none": see PinMode.h. Fixed for the session.
    Q_PROPERTY(QString pinMode READ pinMode NOTIFY pinModeChanged)
    // melo can put its windows where it wants: the mini player's popup needs it.
    // KWin scripting only (Plasma 6, Wayland or X11); MELO_NO_PLACEMENT=1 forces
    // it off. Fixed for the session.
    Q_PROPERTY(bool canPlaceWindows READ canPlaceWindows CONSTANT)
#ifdef Q_OS_WIN
    // The corner radius Windows draws on a system-framed window: 8 on 11, 0 on 10.
    Q_PROPERTY(int systemCornerRadius READ systemCornerRadius CONSTANT)
    // setSystemFrame does anything: off with MELO_WIN_OFF=frame
    Q_PROPERTY(bool systemFrame READ systemFrame CONSTANT)
    // The maximize button setSystemFrame hands to Windows: 0 idle, 1 hovered, 2 pressed.
    Q_PROPERTY(int maximizeButtonState READ maximizeButtonState NOTIFY maximizeButtonStateChanged)
    // the window a mini/full switch keeps shown until the other is on screen: "melo", "melo-mini" or ""
    Q_PROPERTY(QString heldWindow READ heldWindow NOTIFY heldWindowChanged)
#endif
    // anyWindowShown, live: false while every melo window is minimised, on
    // another desktop, behind the lock screen or parked at opacity 0.
    Q_PROPERTY(bool anyShown READ anyShown NOTIFY anyShownChanged)
public:
    explicit WindowController(QObject* parent = nullptr);
    bool appActive() const { return appActive_; }
    int dprGeneration() const { return dprGen_; }
    // Per window: two melo windows can sit on screens at different scales. 0
    // for a null window, so a caller can hold off until attached. Arms the
    // counter's event filter on first use.
    Q_INVOKABLE qreal dprOf(QQuickWindow* win) {
        if (!dprArmed_ && qGuiApp) { qGuiApp->installEventFilter(this); dprArmed_ = true; }
        return win ? win->effectiveDevicePixelRatio() : 0.0;
    }
    // The window manager steps an interactive resize by `step` logical px; 0 clears it.
    Q_INVOKABLE void setSizeStep(QQuickWindow* win, int step) {
        if (!win) return;
        const QSize s = step > 1 ? QSize(step, step) : QSize();
        if (win->sizeIncrement() == s) return;
        // Qt sends no base of 0, and without one ICCCM counts steps from the minimum size
        win->setBaseSize(s);
        win->setSizeIncrement(s);
    }
    ~WindowController() override;   // unloads persistent KWin scripts

    // on: the window renders nothing until released (FrameHold)
    Q_INVOKABLE void holdFrames(QQuickWindow* win, bool on) { frameHold_.hold(win, on); }
    // every window but keep holds its last frame (null releases); see AppHold
    Q_INVOKABLE void holdAllBut(QQuickWindow* keep) { if (keep) appHold_.holdAllBut(keep); else appHold_.release(); }
    // Qt 6.12 Wayland: a frame drawn after a resize lands in the new size's buffer. See the
    // definition; a window that renders no window-sized offscreen pass needs it.
    Q_INVOKABLE void keepBufferInStep(QQuickWindow* win);

    // enabled=false: input region moved off-surface -> window is click-through.
    // Writes the whole mask, so plugin windows must not use it: a skin's
    // region.txt shape is the same QWindow::setMask write, composed by
    // PluginWindowHost::applyMask, and this would erase it.
    // X11 under KWin: the X input shape instead, since setMask there is the
    // bounding shape and would clip the window KWin is about to reveal.
    Q_INVOKABLE void setInputEnabled(QQuickWindow* win, bool enabled);
    // maximised <-> normal, as the window manager's own maximise button does it
    Q_INVOKABLE void toggleMaximized(QQuickWindow* win);
    // KWin blur-behind (glass): no-op without MELO_NATIVE_BLUR, MELO_X11 or KF6
    // WindowSystem.
    // NB: blur is a SURFACE property independent of content opacity — a
    // transparent-but-mapped window still blurs, so callers must turn it
    // off on hidden counterpart windows (mini/full ghosting).
    Q_INVOKABLE void setBlurBehind(QQuickWindow* win, bool on);
    // blur only a sub-rect (mini-mode queue overlay inside the main window)
    Q_INVOKABLE void setBlurRegion(QQuickWindow* win, int x, int y, int w, int h);
    // KWin background-contrast: per-window modulation of the blurred backdrop
    // (blur strength is compositor-global).
    Q_INVOKABLE void setBackgroundContrast(QQuickWindow* win, bool on,
                                           double contrast, double saturation);
    bool blurAvailable() const;
    // window corner radius for the blur region (so glass follows rounded
    // corners instead of frosting the square area behind them)
    Q_INVOKABLE void setBlurRadius(int r) { blurRadius_ = r; }

    // desktop integration, same as the rest of this object: QML has no
    // clipboard type of its own
    Q_INVOKABLE void copyToClipboard(const QString& text);
    // a local path as a file URL: "file://" + path makes a drive letter the host on Windows
    Q_INVOKABLE QString fileUrl(const QString& path) const { return meloFileUrl(path); }
    // the file manager on `path`'s folder with the file selected (FileManager1
    // ShowItems, as Firefox and Chromium do), else the folder
    Q_INVOKABLE void showFile(const QString& path);
    // `path` in its default app with no app chooser (xdg-open, in the system's
    // environment rather than the AppImage's), else the desktop's own opener
    Q_INVOKABLE void openFile(const QString& path);

    // QML console.log is a no-op on builds where Qt's debug output is
    // compiled out — which is every Qt app on some distributions, and is why
    // a QML failure can leave no trace at all. This always prints.
    Q_INVOKABLE void logLine(const QString& text);
    // Defined per backend: asking KWin over D-Bus whether an effect NAMED
    // "contrast" is loaded answers no on compositors that plainly support it,
    // so where we speak the protocol ourselves we ask the protocol.
    bool contrastAvailable() const;
    // true when KWin scripting is available (atomic pair-opacity swap works)
    Q_INVOKABLE bool kwinAvailable() const { return kwinAvailable_; }
    bool canPlaceWindows() const { return canPlaceWindows_; }
    // clicks land only inside the given rect; everything else passes through
    Q_INVOKABLE void setInputRegion(QQuickWindow* win, int x, int y, int w, int h);
    // An input region here also clips what the window draws (Windows, X11 without KWin):
    // a popup there takes no room for a shadow
    Q_INVOKABLE bool inputClipsDrawing() const;
    // A popup's glass and input in one send: with room for its shadow (ShadowRoom.h) input,
    // blur and contrast on the face only; 0 gives them the whole window
    Q_INVOKABLE void setShadowRoom(QQuickWindow* win, int margin, bool blur, double contrast, double saturation) {
        if (!win) return;
        if (margin <= 0) {
            setInputEnabled(win, true);
            setBlurBehind(win, blur);
            setBackgroundContrast(win, blur, contrast, saturation);
            return;
        }
        const QRect f = meloShadowFace(win->size(), margin);
        setInputRegion(win, f.x(), f.y(), f.width(), f.height());
        if (blur) setBlurRegion(win, f.x(), f.y(), f.width(), f.height());
        else setBlurBehind(win, false);
        setContrastRegion(win, blur, contrast, saturation, meloRoundedRegion(f, blurRadius_));
    }
    // NB: child windows (wl_subsurface) were tested for the mini popup and
    // are WORSE than a toplevel — Qt subsurfaces are desynchronized, their
    // commits tear against the parent's interactive resize.

    // Align the INVISIBLE counterpart before an opacity flip (KWin script,
    // blocking; pure moves — sizes must already match):
    //  collapse: place "melo-mini" over the bottom barHeight px of "melo"
    //  expand:   place "melo" so its bar region lands under "melo-mini"
    // wait: false sends it and returns; a later call that waits still lands after it
    Q_INVOKABLE bool alignForCollapse(int barHeight, bool wait = true);
    // `width` is what the caller wants the window to end up; 0 keeps whatever
    // the compositor currently has. QML sets the width and then asks for this
    // in the same turn, and the compositor has not seen that set yet — reading
    // g.width there re-applies the width it is being told to replace.
    // `height` > 0 also sets main's height (back to the full player's after a popup).
    Q_INVOKABLE bool alignForExpand(int barHeight, int width = 0, int height = 0);
    // The popup's host: "melo" over the bar's span, its foot on the bar's and as
    // tall as the work area, whatever the bar's height on screen, so a move never
    // resizes it; the room above the bar comes back through popupRoom(). "left" or
    // "right" also widens it to the work area's edge on that side, before a drag
    // from that side; the glue leaves a widened host alone until the drag ends and
    // then fits it back. One configure, so position and size land with one frame.
    Q_INVOKABLE bool fitPopupHost(const QString& side);
    // win's system resize from a press on `from`, another of melo's windows. X11:
    // from the pointer's position now, and `from` gets the release the
    // compositor's grab takes.
    Q_INVOKABLE void startSystemResize(QQuickWindow* win, int edges, QQuickWindow* from);
    // The same for a move: a window that has not had a press of its own, on X11, moves from where the pointer is.
    Q_INVOKABLE void startSystemMove(QQuickWindow* win, QQuickWindow* from);
    // Increments whenever KWin reports a window landing at a new position after a move,
    // so an immediate re-click on a bar after a quick drag is not read as a double-click.
    Q_INVOKABLE int moveGeneration() const { return moveGeneration_; }
    // Keeps a window's protocol size bounds locked to its current size except during
    // startSystemResize(), so Wayland compositors and X11 WMs never quick-tile or maximize it.
    Q_INVOKABLE void setNoEdgeTiling(QQuickWindow* win, bool on);
    // X11: puts win directly under sibling, as one with it. No-op elsewhere.
    Q_INVOKABLE void restackBelow(QQuickWindow* win, QQuickWindow* sibling);
    // Gives the heap's free pages back to the system (glibc keeps them otherwise):
    // 75-92 MB after Settings and the editor close. No-op off glibc.
    Q_INVOKABLE void trimMemory() const { meloTrimHeap(); }
    // A melo window the user can see: mapped, exposed, not minimised and not
    // parked at compositor opacity 0 by setWindowOpacities.
    bool anyShown() const { return anyShown_; }
    bool anyWindowShown() const {
        for (QWindow* w : QGuiApplication::topLevelWindows()) {
            if (!w->isVisible() || !w->isExposed() || (w->windowStates() & Qt::WindowMinimized)) continue;
            const auto it = requestedOpacity_.constFind(w->title());
            if (it != requestedOpacity_.constEnd() && *it <= 0) continue;
            return true;
        }
        return false;
    }
    // A hidden window gives back its surface and graphics; shown again, it makes new ones
    Q_INVOKABLE void releaseWindow(QQuickWindow* win) const {
        if (!win || win->isVisible()) return;
        win->releaseResources();
        win->destroy();
        meloTrimHeap();
    }
    // the pointer's global position, for traces
    Q_INVOKABLE QPoint cursorPos() const { return QCursor::pos(); }
    // the window's screen less its panels (KWin's MaximizeArea); empty without a screen
    Q_INVOKABLE QRect availableGeometry(QQuickWindow* win) const {
        return win && win->screen() ? win->screen()->availableGeometry() : QRect();
    }
    // X11: each window's place in the stacking order, for traces. Empty elsewhere.
    Q_INVOKABLE QString stackOrder(QQuickWindow* a, QQuickWindow* b);
    // The detached windows ("melo-queue", "melo-vis", "melo-video").
    // placePopupWindowBeside: a window with no place of its own goes right, left,
    // above or below one already open, else stepped down from the last; with none
    // open, KWin places it.
    // placePopupWindowOverMain: at (rx, ry) in main's coordinates, over where the
    // attached popup was.
    // watchPopupWindows: each reports through popupWindow() after a user move or resize.
    Q_INVOKABLE bool placePopupWindowBeside(const QString& caption);
    // to the top of its layer: a window kept mapped while closed keeps its launch place
    Q_INVOKABLE bool raisePopupWindow(const QString& caption);
    Q_INVOKABLE bool placePopupWindowOverMain(const QString& caption, int rx, int ry);
    // hideMain: main maps at opacity 0 as well (always on X11)
    Q_INVOKABLE bool watchPopupWindows(bool on, bool hideMain = false);
    // One detached window for another in one compositor step: `to` takes `from`'s
    // place and size, then `from` goes to opacity 0 and `to` to 1.
    Q_INVOKABLE bool swapPopupWindows(const QString& from, const QString& to);
    // Set the compositor opacity of several windows ({ "title", "opacity" }
    // maps) in one KWin script run so they change in the same composite; a
    // client-side swap leaves a 1-frame gap or double. Unlisted captions are
    // untouched, and the pid guard protects other melo instances' windows.
    // false = no KWin (QML fallback).
    // wait: false sends it and returns, as alignForCollapse's
    Q_INVOKABLE bool setWindowOpacities(const QVariantList& windows, bool wait = true);
    // Move several windows by caption ({ "title", "x", "y" } maps) in one
    // script run, with setWindowOpacities' pid guard and own-property lookup.
    // Wayland clients cannot position themselves, so this is the only way to
    // place or snap a plugin window; batching keeps a group move to one round trip.
    Q_INVOKABLE bool moveWindows(const QVariantList& windows);
    // Pins "melo" and "melo-mini" together, whichever is showing. kwin: a
    // script sets keepAbove. flag: WindowStaysOnTopHint, which Qt sends to the
    // window system on a mapped window. false in the other modes: nothing was pinned.
    Q_INVOKABLE bool setKeepAbove(bool on);
    // One window kept above the others, the way setKeepAbove keeps the player.
    Q_INVOKABLE bool setWindowKeepAbove(QQuickWindow* win, bool on);
    QString pinMode() const { return pinMode_; }
    // "menu" mode: the compositor's window menu at (x, y) in `win`'s
    // coordinates. Call it from the pointer press itself: Mutter accepts only
    // the serial of the latest click, and Qt's serial is the latest input
    // event's. false where there is no xdg_toplevel to ask.
    Q_INVOKABLE bool showWindowMenu(QQuickWindow* win, int x, int y);

    // Plugin windows that stay up when melo is minimized: a skin carrying the
    // transport is the player. Compositor-side, because they are transient
    // children of melo's window, and changing the transient parent after the
    // surface exists makes Qt rebuild the platform window (a flash, position
    // lost); KWin can decline the minimize. `captions` is the set
    // watchWindowGeometry() watches; empty or on=false uninstalls.
    bool setPluginWindowsAlwaysUp(const QStringList& captions, bool on);
    // Mini-queue mode: while on, a persistent KWin script keeps the MAIN
    // window aligned with its bar region under "melo-mini" (the queue overlay
    // inside main then reads as a popup above the bar), following bar drags
    // live compositor-side.
    Q_INVOKABLE bool setMiniQueueGlue(bool on);

    // Compositor-side movement for docked plugin windows: links are maps
    // { leader, follower, dx, dy }; while the leader is moved interactively,
    // KWin keeps the follower at that offset in the same frame. Followers stay
    // draggable on their own. Not Q_INVOKABLE: one process-global installation
    // owned by PluginWindowHost, like watchWindowGeometry.
    bool setPluginWindowGlue(const QVariantList& links);

    // Position persistence (Wayland: clients can't read their own position —
    // KWin reports it via a DBus callback into this process). The watcher is
    // EVENT-DRIVEN: a persistent KWin script reports once per completed
    // interactive move/resize — no polling.
    Q_INVOKABLE void watchMainGeometry();
    // One-shot report on demand, through GeometryReceiver. watchMainGeometry()
    // reports only at install and after interactive moves, so anything built
    // later (a plugin window host) would not learn the main window's position
    // until the user drags melo. false = no KWin, or no bus name.
    Q_INVOKABLE bool reportMainGeometry();
    // maximize: maximised once there, so it maximises on that screen
    Q_INVOKABLE bool applyMainPosition(int x, int y, bool maximize = false);
    // ...without waiting: `then` runs once KWin has placed it (at once without KWin)
    Q_INVOKABLE void applyMainPositionThen(int x, int y, bool maximize, const QJSValue& then);
    // The mini bar at (x, y) and w x h in one step, clamped into the work area like
    // applyMainPosition: a move after alignForCollapse's resize loses to it.
    Q_INVOKABLE bool applyMiniGeometry(int x, int y, int w, int h);
    // Position AND size in one compositor step, the way a drag on the left or
    // top edge lands: a test hook, not clamped.
    Q_INVOKABLE bool applyMainGeometry(int x, int y, int w, int h);

    // The event-driven watcher for any set of windows named by caption, which
    // drag-snapping needs on Wayland: Qt gets no xdg_toplevel position event,
    // so QWindow::xChanged never fires after a user drag.
    // `captions` is the whole set: a different set replaces the script, the
    // same set is a no-op, an empty set uninstalls. Separate from
    // watchMainGeometry() because its lifetime is the plugin window host's.
    // Not Q_INVOKABLE: `WindowCtl` is a context property of melo's QML, and
    // any QML reaching this could replace or empty the one shared installation
    // and silently stop snapping. The only caller is the C++ plugin window
    // host (same reasoning as MeloUiWindow::notifyChanged).
    bool watchWindowGeometry(const QStringList& captions);
#ifndef Q_OS_WIN
    // The generated watcher body, separate so a test can read it back. The pid
    // guard, the pid-unique bus name and the own-property lookup keep one melo
    // instance out of another's identically-captioned windows, and exist only
    // in this text. Static, so it is not a metaobject member reachable from
    // the plugin side (as with PluginWindowHost::shapeRegion).
    // `scale` is the JS for KWin units per Qt unit (kwinScaleJs in the .cpp).
    static QString windowGeometryScript(const QStringList& captions,
                                        qint64 pid, const QString& service,
                                        const QString& scale = QStringLiteral("1"));
    // Generated separately so tests can assert the pid guard, asynchronous
    // windowAdded handling and one-way leader/follower movement without a live
    // KWin session. `links` has setPluginWindowGlue's validated shape.
    static QString pluginWindowGlueScript(const QVariantList& links, qint64 pid,
                                          const QString& scale = QStringLiteral("1"));
#endif

#ifdef Q_OS_WIN
    // Windows Transparency effects is off
    bool osReducedTransparency() const;
    // A frameless window that snaps, maximizes and casts a shadow as a framed one:
    // Windows' frame with no visible part. `maxButton` takes the system maximize
    // button's place (Snap Layouts); `round` asks for Windows 11's corners.
    Q_INVOKABLE void setSystemFrame(QQuickWindow* win, QQuickItem* maxButton, bool round);
    // What setBlurBehind shows: "acrylic" or "mica", tinted dark or light.
    Q_INVOKABLE void setBackdropStyle(const QString& material, bool dark);
    int systemCornerRadius() const;
    bool systemFrame() const;
    // MELO_WIN_OFF names this part of the Windows window work
    Q_INVOKABLE bool windowsPartOff(const QString& part) const;
    // MELO_GEOM_DEBUG: a mini/full switch's events until 1 s after, then whether a window covered it
    Q_INVOKABLE void switchLogBegin();
    Q_INVOKABLE void switchNote(const QString& text);
    QString heldWindow() const;
    int maximizeButtonState() const { return maxButtonState_; }
    void setMaximizeButtonState(int s) {
        if (s == maxButtonState_) return;
        maxButtonState_ = s;
        emit maximizeButtonStateChanged();
    }
#endif

signals:
#ifdef Q_OS_WIN
    void osReducedTransparencyChanged(bool reduced);
    void maximizeButtonStateChanged();
    void heldWindowChanged();
#endif
    void appActiveChanged();
    void dprGenerationChanged();
    void blurAvailableChanged();
    void contrastAvailableChanged();
    void pinModeChanged();
    void anyShownChanged();
    void mainGeometry(int x, int y, int w, int h, bool cursorInside);
    // where the mini bar is, with each mainGeometry once the bar exists
    void miniPosition(int x, int y);
    // the cursor's height above the bar during a bar resize with the popup open
    void popupCursor(int above);
    // a detached window let go at (x, y, w, h); nearBar: just above the bar
    void popupWindow(const QString& caption, int x, int y, int w, int h, bool nearBar);
    // KWin began an interactive resize of a detached window
    void popupResizeStarted(const QString& caption);
    // the room above the bar for the popup, after its host is fitted
    void popupRoom(int room);
    // interactive move/resize started on a melo window (KWin watcher);
    // mainGeometry marks the end
    void interactiveStarted();
    // The user grabbed the window to MOVE it. Nothing has to hold still for
    // this — it exists so the hover fade can be held, which a drag does need.
    void interactiveMoveStarted();
    // one watched window finished a USER move/resize (watchWindowGeometry).
    // Programmatic moves (moveWindows) do not fire it, so a snap cannot echo.
    void windowGeometry(const QString& caption, int x, int y, int w, int h);

private:
    // setBackgroundContrast on a region of the window; empty is the whole window
    void setContrastRegion(QQuickWindow* win, bool on, double contrast, double saturation, const QRegion& region);
    // title -> last opacity setWindowOpacities asked the compositor for
    QHash<QString, double> requestedOpacity_;
    QString pinMode_ = QStringLiteral("none");
    bool isWayland_ = false;
    bool isX11_ = false;
    bool kwinAvailable_ = false;
    bool canPlaceWindows_ = false;
protected:
    // both platform ctors call this once qGuiApp exists
    void initFocusTracking();
    // counts QEvent::DevicePixelRatioChange for every window in the process;
    // installed on the application, not on one window, because melo's second
    // window can be the one that moves screens. See dprGeneration.
    bool eventFilter(QObject* watched, QEvent* event) override {
        if (!event) return QObject::eventFilter(watched, event);
        switch (event->type()) {
        case QEvent::DevicePixelRatioChange:
            ++dprGen_;
            emit dprGenerationChanged();
            break;
        case QEvent::Expose: case QEvent::Show: case QEvent::Hide:
        case QEvent::WindowStateChange: case QEvent::PlatformSurface:
            if (watched && watched->isWindowType()) {
                recheckShownLater();
#ifndef Q_OS_WIN
                if (event->type() != QEvent::Hide) {
                    auto* w = static_cast<QWindow*>(watched);
                    if (noEdgeTilingWins_.contains(w) && w != resizeUnlockedWin_)
                        scheduleSizeLock(w);
                }
#endif
            }
            break;
#ifndef Q_OS_WIN
        case QEvent::Resize:
            if (watched && watched->isWindowType()) {
                auto* w = static_cast<QWindow*>(watched);
                if (noEdgeTilingWins_.contains(w) && w != resizeUnlockedWin_)
                    scheduleSizeLock(w);
            }
            break;
        case QEvent::Enter:
            if (watched && watched->isWindowType() && resizeUnlockedWin_) {
                QWindow* w = resizeUnlockedWin_.data();
                resizeUnlockedWin_ = nullptr;
                if (noEdgeTilingWins_.contains(w)) applySizeLock(w, true);
            }
            break;
        case QEvent::MouseButtonPress:
            if (watched && watched->isWindowType()) {
                const auto* me = static_cast<QMouseEvent*>(event);
                if (me->button() == Qt::LeftButton)
                    recordWaylandPress(static_cast<QWindow*>(watched), me);
            }
            break;
        case QEvent::MouseMove:
            if (watched && watched == lastPressWin_) {
                const auto* me = static_cast<QMouseEvent*>(event);
                lastPressLocal_ = me->position();
                lastPressGlobal_ = me->globalPosition();
            }
            break;
        case QEvent::MouseButtonRelease:
            if (watched && watched->isWindowType()) {
                const auto* me = static_cast<QMouseEvent*>(event);
                if (me->button() == Qt::LeftButton || me->buttons() == Qt::NoButton) {
                    clearWaylandPress();
                    if (grabReleaseWin_ && watched == grabReleaseWin_) {
                        grabReleaseWin_ = nullptr;
                        break;
                    }
                    if (resizeUnlockedWin_) {
                        QWindow* w = resizeUnlockedWin_.data();
                        resizeUnlockedWin_ = nullptr;
                        if (noEdgeTilingWins_.contains(w)) applySizeLock(w, true);
                    }
                }
            }
            break;
#endif
        default: break;
        }
        return QObject::eventFilter(watched, event);
    }
    // queued: a window's state settles after the event that announces it
    void recheckShownLater() {
        if (shownQueued_) return;
        shownQueued_ = true;
        QMetaObject::invokeMethod(this, [this] {
            shownQueued_ = false;
            const bool s = anyWindowShown();
            if (s == anyShown_) return;
            anyShown_ = s;
            emit anyShownChanged();
        }, Qt::QueuedConnection);
    }
    bool anyShown_ = false;
    bool shownQueued_ = false;
    bool appActive_ = false;
    int dprGen_ = 0;
    bool dprArmed_ = false;
private:
    FrameHold frameHold_;
    AppHold appHold_;
    bool contrastAvailable_ = false;
    // last values announced, so a change to one does not re-announce the other
    bool lastBlur_ = false, lastContrast_ = false;
    int blurRadius_ = 0;
    int moveGeneration_ = 0;
#ifndef Q_OS_WIN
    // KWin identifies a loaded script by its PLUGIN NAME, not by the file path
    // it was loaded from: unloadScript() takes the name, and loadScript()
    // returns -1 when a script of that name is already loaded. Both names below
    // must therefore be kept alongside the paths and unloaded by name.
    int glueScriptId_ = -1;
    QString glueScriptPath_, glueScriptName_;
    int popupWatchId_ = -1;
    QString popupWatchPath_, popupWatchName_;
    int watchScriptId_ = -1;
    bool watchScriptPending_ = false;
    QString watchScriptPath_, watchScriptName_;
    // The per-window watcher (watchWindowGeometry). Separate from the main
    // watcher above because it is REPLACED when the watched set changes and
    // uninstalled when the plugin window host goes away, while the main one is
    // installed once and lives as long as the app.
    int alwaysUpScriptId_ = -1;
    QString alwaysUpScriptPath_, alwaysUpScriptName_, alwaysUpBody_;
    int winWatchScriptId_ = -1;
    QString winWatchScriptPath_, winWatchScriptName_;
    // The script text currently installed — the comparison that makes a
    // re-issue with an unchanged caption set free (no KWin round trip).
    QString winWatchBody_;
    void unloadWindowWatcher();
    // Holds melo's other windows in place while a kept-above window is
    // clicked (setWindowKeepAbove); loaded on the first pin, kept until quit.
    int pinHoldScriptId_ = -1;
    QString pinHoldScriptPath_, pinHoldScriptName_;
    void installPinHold();
    // Plugin dock movement is distinct from the built-in mini queue glue: the
    // latter may be active before/after provider changes, while this follows
    // the current PluginWindowHost's dynamic attachment graph.
    int pluginGlueScriptId_ = -1;
    QString pluginGlueScriptPath_, pluginGlueScriptName_, pluginGlueBody_;
    void unloadPluginWindowGlue();
    GeometryReceiver* geoReceiver_ = nullptr;
    // every opacity script reports back; what KWin has not confirmed is sent again
    OpacityConfirm opacityConfirm_;
    QTimer* opacityCheck_ = nullptr;
    qint64 opacityCheckAt_ = 0;   // when opacityCheck_ is due, monotonic ms
    void armOpacityCheck(int ms);
    bool sendOpacities(const QHash<QString, double>& want, bool wait, bool fresh);
    void opacityReport(const QString& json);
    void checkOpacities();
    void resendOpacities(const QStringList& captions, bool refreshNumbers);
    // D-Bus destination the generated KWin scripts call back on. Pid-unique and
    // registered by THIS object, so one instance's geometry cannot reach
    // another's settings (see the ctor).
    QString geoService_;
    // Left-button press serial and coordinates kept for Wayland interactive moves/resizes.
    QPointer<QWindow> lastPressWin_;
    QPointer<QPointingDevice> lastPressDevice_;
    QPointF lastPressLocal_;
    QPointF lastPressGlobal_;
    bool lastPressPosValid_ = false;
    quint32 lastPressSerial_ = 0;
    void recordWaylandPress(QWindow* win, const QMouseEvent* ev);
    bool waylandStartMoveOrResize(QWindow* win, QWindow* from, Qt::Edges edges);
    QSet<QWindow*> noEdgeTilingWins_;
    QSet<QWindow*> pendingSizeLocks_;
    QPointer<QWindow> resizeUnlockedWin_;
    // the window sent the release that ends Qt's grab when a system move/resize starts; that release is not the drag's end
    QPointer<QWindow> grabReleaseWin_;
    void applySizeLock(QWindow* win, bool locked);
    void scheduleSizeLock(QWindow* win);
    void clearWaylandPress() {
        lastPressWin_ = nullptr;
        lastPressDevice_ = nullptr;
        lastPressPosValid_ = false;
        lastPressSerial_ = 0;
    }
#else
    // Win32 backend state (populated in WindowController_win.cpp)
    void* mainHwnd_ = nullptr;   // HWND, kept as void* to avoid <windows.h> in the header
    void* miniHwnd_ = nullptr;
    int maxButtonState_ = 0;
#endif
};
