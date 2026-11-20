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

// Qt mirror of the current identity's subscriptions (subs/list) and their feed
// (subs/feed). Refreshes on subs/changed, subs/feedChanged and identity
// switches. Subscribe and unsubscribe go through the sidecar's flow: a
// signed-in browser under the "ask" mode answers askWhere, and the caller
// repeats the call with the chosen target.
class SubscriptionStore : public QObject {
    Q_OBJECT
    // channelId, name, avatar, origin ("youtube" | "melo" | "every"), hidden, kind, ids
    Q_PROPERTY(QObject* channels READ channels CONSTANT)
    // videoId, title, channel, channelId, subscriptionId, origin, thumbnail,
    // duration, publishedAt (ms), approximate, views, short, live, upcoming, membersOnly
    Q_PROPERTY(QObject* feed READ feed CONSTANT)
    Q_PROPERTY(QString identityKey READ identityKey NOTIFY listChanged)
    Q_PROPERTY(QString identityKind READ identityKind NOTIFY listChanged)   // browser | guest | none
    Q_PROPERTY(bool signedIn READ signedIn NOTIFY listChanged)
    Q_PROPERTY(int count READ count NOTIFY listChanged)
    Q_PROPERTY(bool refreshing READ refreshing NOTIFY feedChanged)
    Q_PROPERTY(double updatedAt READ updatedAt NOTIFY feedChanged)
    Q_PROPERTY(bool outage READ outage NOTIFY feedChanged)
    Q_PROPERTY(int notLoaded READ notLoaded NOTIFY feedChanged)
    Q_PROPERTY(int failedCount READ failedCount NOTIFY feedChanged)
    // the Subscriptions page's groups, seen state and rows (SubscriptionReader)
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
    // tests: refreshFeed calls so far
    int refreshAsksForTest() const { return refreshAsks_; }
    QObject* reader() const;

    // the list, then the feed as cached; fresh re-reads a signed-in browser's real list
    Q_INVOKABLE void reload(bool fresh = false);
    // read what is due (force: everything) and update when it lands
    Q_INVOKABLE void refreshFeed(bool force = false);
    // { subscribed, origin, hidden } for a creator under any of its ids
    Q_INVOKABLE QVariantMap stateOf(const QString& channelId, const QStringList& otherIds = {}) const;
    Q_INVOKABLE bool isSubscribed(const QString& channelId) const { return stateOf(channelId)["subscribed"].toBool(); }
    // channel: { id, name, avatar?, kind?, ids? }; target: "" | "youtube" | "melo" | "every"
    Q_INVOKABLE void subscribe(const QVariantMap& channel, const QString& target = {});
    Q_INVOKABLE void unsubscribe(const QVariantMap& channel, const QString& target = {});
    // a creator a menu names that no row has: the sidecar looks it up once
    Q_INVOKABLE void learn(const QStringList& ids);
    // the sidecar's background lookups wait while something plays
    void setPlaying(bool on);

    // a subs/list and a subs/feed reply, handed in (tests feed them directly)
    void applyList(const QJsonObject& o);
    void applyFeed(const QJsonObject& o);
    // seq: the press it answers (0: whichever is pending for the channel)
    void applyFlow(const QVariantMap& channel, bool on, const QJsonObject& reply, int seq = 0);
    // the subs/list after a change did not come back
    void applyListFailed();
    int lastPressForTest() const { return pressSeq_; }

signals:
    void listChanged();
    void feedChanged();
    // the identity is a signed-in browser and the mode is Ask: show the choice,
    // then call subscribe/unsubscribe again with the target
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
    QString refreshedFor_;   // the identity whose feed was refreshed on its first list
    JsonRowModel* channels_;
    JsonRowModel* feed_;
    // a press reads as done from the moment it is made, until the list that has it lands
    // per id: the press, its number and the identity it was made on
    struct Press { bool on = false; int seq = 0; QString identity; bool settled = false; };
    QHash<QString, Press> pending_;
    int pressSeq_ = 0;
    QSet<QString> learnt_;
    QTimer reloadSoon_;   // coalesces a burst of change notices into one reload
    SubscriptionReader* reader_;
};
