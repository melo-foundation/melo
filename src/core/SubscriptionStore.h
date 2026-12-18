#pragma once
#include <QJsonArray>
#include <QJsonObject>
#include <QObject>
#include <QTimer>
#include <QHash>
#include <QSet>
#include <QVariantMap>

#include "JsonRowModel.h"

class SidecarService;
class SubscriptionReader;

class SubscriptionStore : public QObject {
    Q_OBJECT
    Q_PROPERTY(QObject* channels READ channels CONSTANT)
    Q_PROPERTY(QObject* feed READ feed CONSTANT)
    Q_PROPERTY(QString identityKey READ identityKey NOTIFY listChanged)
    Q_PROPERTY(QString identityKind READ identityKind NOTIFY listChanged)
    Q_PROPERTY(bool signedIn READ signedIn NOTIFY listChanged)
    Q_PROPERTY(int count READ count NOTIFY listChanged)
    Q_PROPERTY(bool refreshing READ refreshing NOTIFY feedChanged)
    Q_PROPERTY(double updatedAt READ updatedAt NOTIFY feedChanged)
    Q_PROPERTY(bool outage READ outage NOTIFY feedChanged)
    Q_PROPERTY(int notLoaded READ notLoaded NOTIFY feedChanged)
    Q_PROPERTY(int failedCount READ failedCount NOTIFY feedChanged)
    Q_PROPERTY(QObject* reader READ reader CONSTANT)

public:
    explicit SubscriptionStore(SidecarService* sidecar, QObject* parent = nullptr);

    QObject* channels() { return channels_; }
    QObject* feed() { return feed_; }
    QString identityKey() const { return identity_["key"].toString(); }
    QString identityKind() const { return identity_["kind"].toString(); }
    bool signedIn() const { return signedIn_; }
    int count() const { return int(rows_.size()); }
    bool refreshing() const { return refreshing_; }
    double updatedAt() const { return updatedAt_; }
    bool outage() const { return outage_; }
    int notLoaded() const { return notLoaded_; }
    int failedCount() const { return failedCount_; }
    int refreshAsksForTest() const { return refreshAsks_; }
    QObject* reader() const;

    Q_INVOKABLE void reload(bool fresh = false);
    Q_INVOKABLE void refreshFeed(bool force = false);
    Q_INVOKABLE QVariantMap stateOf(const QString& channelId, const QStringList& otherIds = {}) const;
    Q_INVOKABLE bool isSubscribed(const QString& channelId) const { return stateOf(channelId)["subscribed"].toBool(); }
    Q_INVOKABLE void subscribe(const QVariantMap& channel, const QString& target = {});
    Q_INVOKABLE void unsubscribe(const QVariantMap& channel, const QString& target = {});
    Q_INVOKABLE void learn(const QStringList& ids);
    void setPlaying(bool on);

    void applyList(const QJsonObject& o);
    void applyFeed(const QJsonObject& o);
    void applyFlow(const QVariantMap& channel, bool on, const QJsonObject& reply, int seq = 0);
    void applyListFailed();
    int lastPressForTest() const { return pressSeq_; }

signals:
    void listChanged();
    void feedChanged();
    void askWhere(const QVariantMap& channel, bool subscribing);
    void done(const QVariantMap& channel, bool subscribed, const QString& where);
    void failed(const QVariantMap& channel, const QString& message);

private:
    void callFlow(const QVariantMap& channel, bool on, const QString& target);
    static QStringList idsOf(const QVariantMap& channel);
    void settle(const QVariantMap& channel, int seq, bool keepUntilList);
    SidecarService* sidecar_;
    QJsonObject identity_;
    QJsonArray rows_;
    bool signedIn_ = false;
    bool refreshing_ = false;
    double updatedAt_ = 0;
    bool outage_ = false;
    int notLoaded_ = 0;
    int failedCount_ = 0;
    int refreshAsks_ = 0;
    QString refreshedFor_;
    JsonRowModel* channels_;
    JsonRowModel* feed_;
    struct Press { bool on = false; int seq = 0; QString identity; bool settled = false; };
    QHash<QString, Press> pending_;
    int pressSeq_ = 0;
    QSet<QString> learnt_;
    QTimer reloadSoon_;
    SubscriptionReader* reader_;
};
