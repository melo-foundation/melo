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

#ifndef Q_OS_WIN
class GeometryReceiver : public QObject {
    Q_OBJECT
    Q_CLASSINFO("D-Bus Interface", "com.melo.Geometry")
public slots:
    void Report(const QString& geo) {
        if (geo == QLatin1String("start")) { emit resizeStarted(); return; }
        if (geo == QLatin1String("startMove")) { emit moveStarted(); return; }
        if (geo == QLatin1String("moved")) { emit userMoved(); return; }
        const QStringList p = geo.split(',');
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
    void ReportPopupCursor(const QString& above) {
        bool ok = false;
        const double v = above.toDouble(&ok);
        if (ok) emit popupCursorReported(int(v));
    }
    void ReportPopupRoom(const QString& room) {
        bool ok = false;
        const double v = room.toDouble(&ok);
        if (ok) emit popupRoomReported(int(v));
    }
    void ReportPopupWindow(const QString& geo) {
        const QStringList p = geo.split(',');
        if (p.size() != 6) return;
        bool ok[4] = {false, false, false, false};
        const double v[4] = {p[1].toDouble(&ok[0]), p[2].toDouble(&ok[1]),
                             p[3].toDouble(&ok[2]), p[4].toDouble(&ok[3])};
        for (const bool b : ok) if (!b) return;
        emit popupWindowReported(p[0], int(v[0]), int(v[1]), int(v[2]), int(v[3]), p[5].toInt() == 1);
    }
    void ReportOpacity(const QString& json) { emit opacityReported(json); }
    void ReportScript(const QString& ran) { emit scriptReported(ran); }
    void ReportPopupStart(const QString& caption) { emit popupResizeStartReported(caption); }
    void ReportStep(const QString& step) {
        const QStringList p = step.split(',');
        if (p.size() == 4)
            std::fprintf(stderr, "[req] %s %s %s %s\n", qPrintable(p[3]), qPrintable(p[0]),
                         qPrintable(p[1]), qPrintable(p[2]));
    }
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
    void scriptReported(const QString& ran);
};
#endif

class WindowController : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool appActive READ appActive NOTIFY appActiveChanged)
    Q_PROPERTY(int dprGeneration READ dprGeneration NOTIFY dprGenerationChanged)
    Q_PROPERTY(bool blurAvailable READ blurAvailable NOTIFY blurAvailableChanged)
    Q_PROPERTY(bool contrastAvailable READ contrastAvailable NOTIFY contrastAvailableChanged)
    Q_PROPERTY(QString pinMode READ pinMode NOTIFY pinModeChanged)
    Q_PROPERTY(bool canPlaceWindows READ canPlaceWindows CONSTANT)
#ifdef Q_OS_WIN
    Q_PROPERTY(int systemCornerRadius READ systemCornerRadius CONSTANT)
    Q_PROPERTY(bool systemFrame READ systemFrame CONSTANT)
    Q_PROPERTY(int maximizeButtonState READ maximizeButtonState NOTIFY maximizeButtonStateChanged)
    Q_PROPERTY(QString heldWindow READ heldWindow NOTIFY heldWindowChanged)
#endif
    Q_PROPERTY(bool anyShown READ anyShown NOTIFY anyShownChanged)
public:
    explicit WindowController(QObject* parent = nullptr);
    bool appActive() const { return appActive_; }
    int dprGeneration() const { return dprGen_; }
    Q_INVOKABLE qreal dprOf(QQuickWindow* win) {
        if (!dprArmed_ && qGuiApp) { qGuiApp->installEventFilter(this); dprArmed_ = true; }
        return win ? win->effectiveDevicePixelRatio() : 0.0;
    }
    Q_INVOKABLE void setSizeStep(QQuickWindow* win, int step) {
        if (!win) return;
        const QSize s = step > 1 ? QSize(step, step) : QSize();
        if (win->sizeIncrement() == s) return;
        win->setBaseSize(s);
        win->setSizeIncrement(s);
    }
    ~WindowController() override;

    Q_INVOKABLE void holdFrames(QQuickWindow* win, bool on) { frameHold_.hold(win, on); }
    Q_INVOKABLE void holdAllBut(QQuickWindow* keep) { if (keep) appHold_.holdAllBut(keep); else appHold_.release(); }
    Q_INVOKABLE void keepBufferInStep(QQuickWindow* win);

    Q_INVOKABLE void setInputEnabled(QQuickWindow* win, bool enabled);
    Q_INVOKABLE void toggleMaximized(QQuickWindow* win);
    Q_INVOKABLE void setBlurBehind(QQuickWindow* win, bool on);
    Q_INVOKABLE void setBlurRegion(QQuickWindow* win, int x, int y, int w, int h);
    Q_INVOKABLE void setBackgroundContrast(QQuickWindow* win, bool on,
                                           double contrast, double saturation);
    bool blurAvailable() const;
    Q_INVOKABLE void setBlurRadius(int r) { blurRadius_ = r; }

    Q_INVOKABLE void allowForeground();
    Q_INVOKABLE void activationToken(const QJSValue& then);

    Q_INVOKABLE void copyToClipboard(const QString& text);
    Q_INVOKABLE QString fileUrl(const QString& path) const { return meloFileUrl(path); }
    Q_INVOKABLE void showFile(const QString& path);
    Q_INVOKABLE void openFile(const QString& path);

    Q_INVOKABLE void logLine(const QString& text);
    bool contrastAvailable() const;
    Q_INVOKABLE bool kwinAvailable() const { return kwinAvailable_; }
    bool canPlaceWindows() const { return canPlaceWindows_; }
    Q_INVOKABLE void setInputRegion(QQuickWindow* win, int x, int y, int w, int h);
    Q_INVOKABLE bool inputClipsDrawing() const;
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

    Q_INVOKABLE bool alignForCollapse(int barHeight, bool wait = true);
    Q_INVOKABLE bool alignForExpand(int barHeight, int width = 0, int height = 0);
    Q_INVOKABLE bool fitPopupHost(const QString& side);
    Q_INVOKABLE void startSystemResize(QQuickWindow* win, int edges, QQuickWindow* from);
    Q_INVOKABLE void startSystemMove(QQuickWindow* win, QQuickWindow* from);
    Q_INVOKABLE int moveGeneration() const { return moveGeneration_; }
    Q_INVOKABLE void setNoEdgeTiling(QQuickWindow* win, bool on);
    Q_INVOKABLE void restackBelow(QQuickWindow* win, QQuickWindow* sibling);
    Q_INVOKABLE void trimMemory() const { meloTrimHeap(); }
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
    Q_INVOKABLE void releaseWindow(QQuickWindow* win) const {
        if (!win || win->isVisible()) return;
        win->releaseResources();
        win->destroy();
        meloTrimHeap();
    }
    Q_INVOKABLE QPoint cursorPos() const { return QCursor::pos(); }
    Q_INVOKABLE QRect availableGeometry(QQuickWindow* win) const {
        return win && win->screen() ? win->screen()->availableGeometry() : QRect();
    }
    Q_INVOKABLE QString stackOrder(QQuickWindow* a, QQuickWindow* b);
    Q_INVOKABLE bool placePopupWindowBeside(const QString& caption);
    Q_INVOKABLE bool raisePopupWindow(const QString& caption);
    Q_INVOKABLE bool placePopupWindowOverMain(const QString& caption, int rx, int ry);
    Q_INVOKABLE bool watchPopupWindows(bool on, bool hideMain = false);
    Q_INVOKABLE bool swapPopupWindows(const QString& from, const QString& to);
    Q_INVOKABLE bool setWindowOpacities(const QVariantList& windows, bool wait = true);
    Q_INVOKABLE bool moveWindows(const QVariantList& windows);
    Q_INVOKABLE bool setKeepAbove(bool on);
    Q_INVOKABLE bool setWindowKeepAbove(QQuickWindow* win, bool on);
    QString pinMode() const { return pinMode_; }
    Q_INVOKABLE bool showWindowMenu(QQuickWindow* win, int x, int y);

    bool setPluginWindowsAlwaysUp(const QStringList& captions, bool on);
    Q_INVOKABLE bool setMiniQueueGlue(bool on);

    bool setPluginWindowGlue(const QVariantList& links);

    Q_INVOKABLE void watchMainGeometry();
    Q_INVOKABLE bool reportMainGeometry();
    Q_INVOKABLE bool applyMainPosition(int x, int y, bool maximize = false);
    Q_INVOKABLE void applyMainPositionThen(int x, int y, bool maximize, const QJSValue& then);
    Q_INVOKABLE bool applyMiniGeometry(int x, int y, int w, int h);
    Q_INVOKABLE bool applyMainGeometry(int x, int y, int w, int h);

    bool watchWindowGeometry(const QStringList& captions);
#ifndef Q_OS_WIN
    static QString windowGeometryScript(const QStringList& captions,
                                        qint64 pid, const QString& service,
                                        const QString& scale = QStringLiteral("1"));
    static QString pluginWindowGlueScript(const QVariantList& links, qint64 pid,
                                          const QString& scale = QStringLiteral("1"));
#endif

#ifdef Q_OS_WIN
    bool osReducedTransparency() const;
    Q_INVOKABLE void setSystemFrame(QQuickWindow* win, QQuickItem* maxButton, bool round);
    Q_INVOKABLE void setBackdropStyle(const QString& material, bool dark);
    int systemCornerRadius() const;
    bool systemFrame() const;
    Q_INVOKABLE bool windowsPartOff(const QString& part) const;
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
    void miniPosition(int x, int y);
    void popupCursor(int above);
    void popupWindow(const QString& caption, int x, int y, int w, int h, bool nearBar);
    void popupResizeStarted(const QString& caption);
    void popupRoom(int room);
    void interactiveStarted();
    void interactiveMoveStarted();
    void windowGeometry(const QString& caption, int x, int y, int w, int h);

private:
    QList<QJSValue> tokenWaiting_;
    bool tokenOut_ = false;
    int tokenGen_ = 0;
    QMetaObject::Connection tokenConn_;
    void askNextToken();
    void answerToken(const QJSValue& then, const QString& token);
    void setContrastRegion(QQuickWindow* win, bool on, double contrast, double saturation, const QRegion& region);
    QHash<QString, double> requestedOpacity_;
    QString pinMode_ = QStringLiteral("none");
    bool isWayland_ = false;
    bool isX11_ = false;
    bool kwinAvailable_ = false;
    bool canPlaceWindows_ = false;
protected:
    void initFocusTracking();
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
    bool lastBlur_ = false, lastContrast_ = false;
    int blurRadius_ = 0;
    int moveGeneration_ = 0;
#ifndef Q_OS_WIN
    struct KeptScript {
        QString path, name, body;
        int id = -1;
        int token = 0;
        int tries = 0;
        bool loading = false, ran = false;
    };
    QHash<QString, KeptScript> kept_;
    int keptToken_ = 0;
    bool keptLoaded(const QString& kind) const;
    bool keepScript(const QString& kind, const QString& body, bool wait = true, int tries = 0);
    void dropScript(const QString& kind, bool wait = true);
    void scriptReport(const QString& ran);
    void checkKeptScript(const QString& kind, int token, qint64 dueMs);
    void kwinRestarted();
    void unloadWindowWatcher();
    void installPinHold();
    void unloadPluginWindowGlue();
    GeometryReceiver* geoReceiver_ = nullptr;
    OpacityConfirm opacityConfirm_;
    QTimer* opacityCheck_ = nullptr;
    qint64 opacityCheckAt_ = 0;
    void armOpacityCheck(int ms);
    bool sendOpacities(const QHash<QString, double>& want, bool wait, bool fresh);
    void opacityReport(const QString& json);
    void checkOpacities();
    void resendOpacities(const QStringList& captions);
    QString geoService_;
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
    void* mainHwnd_ = nullptr;
    void* miniHwnd_ = nullptr;
    int maxButtonState_ = 0;
#endif
};
