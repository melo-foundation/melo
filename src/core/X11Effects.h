#pragma once
#include <QAbstractNativeEventFilter>
#include <QHash>
#include <QObject>
#include <QList>
#include <QRegion>
#include <QString>
#include <QStringList>

class QWindow;

class X11Blur : public QObject, public QAbstractNativeEventFilter {
    Q_OBJECT
public:
    static X11Blur* instance();

    bool available() const { return available_; }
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

void x11SetInputShape(QWindow* w, const QRegion* region);

bool x11StartSystemResize(QWindow* w, Qt::Edges edges);

void x11SetFixedSizeHint(QWindow* w, bool locked);

QString x11StackOrder(const QList<QWindow*>& windows);

bool x11RestackBelow(QWindow* w, QWindow* sibling);

void x11InstallSyncTrace();

class QQuickWindow;
void x11PresentSync(QQuickWindow* w);

void x11HideUntilDrawn(const QStringList& skip);

bool x11SetKeepAbove(QWindow* w, bool on);

void x11SkipTaskbar(const QStringList& titles);

bool x11CompositorRunning();
