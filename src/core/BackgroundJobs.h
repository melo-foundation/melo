#pragma once
#include <QJsonObject>
#include <QList>
#include <QObject>
#include <QPointer>
#include <QWindow>
#include <functional>

class BackgroundJobs : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool busy READ busy NOTIFY changed)
    Q_PROPERTY(bool scanning READ scanning NOTIFY changed)
    Q_PROPERTY(bool downloadingAll READ downloadingAll NOTIFY changed)
    Q_PROPERTY(bool finishing READ finishing NOTIFY finishingChanged)
    Q_PROPERTY(bool quitting READ quitting NOTIFY quittingChanged)
public:
    explicit BackgroundJobs(QObject* parent = nullptr) : QObject(parent) {}

    bool scanning() const { return scanning_; }
    bool downloadingAll() const { return downloadingAll_; }
    bool busy() const { return scanning_ || downloadingAll_; }
    bool finishing() const { return finishing_; }
    bool quitting() const { return quitting_; }
    bool eventFilter(QObject* o, QEvent* e) override;

    void read(const QJsonObject& s);

    Q_INVOKABLE void finishInBackground();
    bool reattach();

    std::function<QList<QWindow*>()> windows;
    std::function<void(bool)> quitOnLastWindowClosed;
    std::function<void(const QString& done)> notifyDone;
    std::function<void()> quit;

signals:
    void changed();
    void finishingChanged();
    void quittingChanged();

private:
    void maybeEnd();
    bool scanning_ = false;
    bool downloadingAll_ = false;
    bool scanned_ = false;
    bool downloadedAll_ = false;
    bool finishing_ = false;
    bool quitting_ = false;
    QList<QPointer<QWindow>> hidden_;
};
