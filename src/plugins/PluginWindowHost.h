#pragma once
#include "MeloUi.h"

#include <QHash>
#include <QJsonObject>
#include <QObject>
#include <QPoint>
#include <QPointer>
#include <QRect>
#include <QRegion>
#include <QStringList>
#include <QVariantList>
#include <QQuickItem>
#include <functional>

class QQuickItem;
class QQuickWindow;
class QTimer;
class QWindow;
class PluginUiHost;
class SpectrumSource;
class WindowController;

class PluginWindowHost : public QObject, public PluginWindowBackend {
    Q_OBJECT
public:
    PluginWindowHost(PluginUiHost* ui, MeloUi* bridge, QWindow* transientParent,
                     WindowController* wc, SpectrumSource* spectrum,
                     QObject* parent = nullptr);
    ~PluginWindowHost() override;

    bool build(const QJsonObject& uiBlock, double scale = 1.0);
    using BackingFactory = std::function<QQuickItem*(const QString& kind)>;
    void setBackingFactory(BackingFactory f) { backingFactory_ = std::move(f); }
    bool backingBlurOn(const QString& id) const { return wins_.value(id).blurOn; }
    QRegion backingBlurRegion(const QString& id) const { return wins_.value(id).blurRegion; }
    QQuickItem* backingItem(const QString& id) const { return wins_.value(id).backing.data(); }
    void setScale(double scale);

    Q_INVOKABLE void setActive(bool on, bool applyOpacity = true);
    void setFrozen(bool on);
    bool eventFilter(QObject* obj, QEvent* ev) override;
    Q_INVOKABLE QVariantList opacityEntries() const;

    Q_INVOKABLE void dismissWindows();
private slots:
    void reapplyBackings();
public:

    struct Group {
        QStringList ids;
        QPoint origin;
        QSize size;
        QHash<QString, QPoint> offset;
    };
    QVector<Group> windowGroups() const;

    void applyGroups();

    void setAlwaysUp(bool on);
    QStringList windowTitles() const;
    QString errorString() const { return error_; }

    QRect pluginWindowRect(const QString& id) const override;
    bool pluginWindowShown(const QString& id) const override;
    bool pluginWindowShaded(const QString& id) const override;
    void setPluginWindowShown(const QString& id, bool on) override;
    void togglePluginWindowShade(const QString& id) override;
    void startPluginWindowDrag(const QString& id) override;
    void startPluginWindowResize(const QString& id) override;
    void setPluginWindowShape(const QString& id, const QVariantList& polygons) override;

    static QSize quantiseSize(const QJsonObject& decl, const QSize& req);

    static Qt::Edges resizeEdges(const QJsonObject& decl);

    Qt::Edges resizeGrabEdges(const QString& id) const;

    static QRegion shapeRegion(const QVariantList& polygons, int* dropped = nullptr);

private:
    enum class Dock { None, Below, Above, Right, Left };
    static QPoint dockPoint(const QRect& target, Dock edge, const QSize& size);

    struct Win {
        QQuickWindow* win = nullptr;
        QQuickItem* gate = nullptr;
        MeloUiWindow* facade = nullptr;
        QJsonObject logicalDecl;
        QJsonObject decl;
        QString id;
        QString title;
        bool wanted = true;
        bool shaded = false;
        int fullHeight = 0;
        QPoint lastPos;
        QPoint pos;
        bool kwinOwnsPos = false;
        bool placedByUs = false;
        bool userMoving = false;
        QSize sizeAtGrab;
        QSize size;
        int hostsPanels = 1;
        bool docked = false;
        Dock edge = Dock::None;
        QRegion logicalShape;
        QRegion shape;
        QPointer<QQuickItem> backing;
        bool blurOn = false;
        QRegion blurRegion;
    };

    void applyState(bool applyOpacity = true);
    void syncSpectrum();
    void applyMask(Win& w);
    void applyBacking(Win& w);

    void beginHold(const QString& id);
    void endHold();
    void applyGroupMask(const Group& g);
    void applyMasks();
    void applySnap(const QString& movedId);
    void onWindowGeometry(const QString& caption, int x, int y);
    static QPoint posOf(const Win& w);
    static QSize dockSize(const Win& w);
    void watchWindows();
    void syncWindowGlue();
    QHash<QString, QHash<QString, QPoint>> glueLinks_;
    void placeInitial(bool force = false);
    QPoint snapTarget(const QString& id, bool* snapped, Dock* edge = nullptr) const;
    void moveWindow(Win& w, const QPoint& to, QVariantList& moves);
    void reflowDocked(const QString& id);
    void reflowLater(const QString& id);
    void applySizeLimits(Win& w);
    void notifyLater(const QString& id);
    void teardown();

    PluginUiHost* ui_;
    QPointer<MeloUi> bridge_;
    QPointer<QWindow> transientParent_;
    QPointer<WindowController> wc_;
    QPointer<SpectrumSource> spectrum_;
    BackingFactory backingFactory_;
    const QString spectrumOwner_;
    QHash<QString, Win> wins_;
    QStringList order_;
    QTimer* settle_ = nullptr;
    QTimer* notify_ = nullptr;
    QTimer* resettle_ = nullptr;
    QStringList pendingNotify_;
    QStringList pendingReflow_;
    QString movedId_;
    QString primaryId_, error_;
    QPoint mainPos_;
    bool haveMainPos_ = false;
    bool placeWanted_ = false;
    int baseSnapDistance_ = 10;
    int snapDistance_ = 10;
    double scale_ = 1.0;
    bool active_ = false;
    bool moving_ = false;
    bool frozen_ = false;
    bool alwaysUp_ = false;
    QString holdId_;
    bool holdArmed_ = false;
};
