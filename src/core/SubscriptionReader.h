#pragma once
#include <QHash>
#include <QJsonObject>
#include <QObject>
#include <QSet>
#include <QTimer>
#include <QVariantList>

#include "JsonRowModel.h"

class SidecarService;
class SubscriptionStore;

// The Subscriptions page over SubscriptionStore's list and feed: groups of
// channels, what is new since it was last seen, and the filtered, sorted rows
// the page shows. Its state is per identity and local (subs/reader,
// subs/readerSet); nothing here reaches YouTube.
//
// An item is new when it is playable (not upcoming, not members-only), was
// published after its channel's seen mark, and was not seen on its own. A
// channel first met gets a mark a week back, so its last week counts as new.
class SubscriptionReader : public QObject {
    Q_OBJECT
    // key ("all" | "g:<id>" | "c:<channelId>" | "head:groups" | "head:channels"),
    // kind ("all" | "head" | "group" | "member" | "channel"), label, avatar, count,
    // channelId, groupId, origin, hidden, expanded; an open group's channels follow it as
    // kind "member" (key "c:<channelId>", groupId the group's)
    Q_PROPERTY(QObject* sidebar READ sidebar CONSTANT)
    // the feed's roles, plus isNew
    Q_PROPERTY(QObject* items READ items CONSTANT)
    Q_PROPERTY(QString selection READ selection WRITE select NOTIFY viewChanged)
    Q_PROPERTY(QString filter READ filter WRITE setFilter NOTIFY viewChanged)   // all | videos | shorts | live
    Q_PROPERTY(QString sort READ sort WRITE setSort NOTIFY viewChanged)         // newest | oldest
    Q_PROPERTY(QString selectionLabel READ selectionLabel NOTIFY viewChanged)
    Q_PROPERTY(int newInSelection READ newInSelection NOTIFY countsChanged)
    Q_PROPERTY(int newTotal READ newTotal NOTIFY countsChanged)
    // [{ id, name, channels: [ids] }] in order
    Q_PROPERTY(QVariantList groups READ groups NOTIFY groupsChanged)
    Q_PROPERTY(bool loaded READ loaded NOTIFY loadedChanged)

public:
    SubscriptionReader(SubscriptionStore* store, SidecarService* sidecar, QObject* parent = nullptr);

    QObject* sidebar() { return sidebar_; }
    QObject* items() { return items_; }
    QString selection() const { return selection_; }
    QString filter() const { return filter_; }
    QString sort() const { return sort_; }
    QString selectionLabel() const;
    int newInSelection() const { return shownNew_; }
    int newTotal() const { return newIn(QStringLiteral("all")); }
    QVariantList groups() const;
    bool loaded() const { return loaded_; }

    Q_INVOKABLE void select(const QString& key);
    Q_INVOKABLE void setFilter(const QString& f);
    Q_INVOKABLE void setSort(const QString& s);

    // groups: names are trimmed; an empty name or a name in use is refused ("" / false)
    Q_INVOKABLE QString createGroup(const QString& name);
    Q_INVOKABLE bool renameGroup(const QString& id, const QString& name);
    Q_INVOKABLE void deleteGroup(const QString& id);
    Q_INVOKABLE void moveGroup(const QString& id, int to);
    Q_INVOKABLE bool addToGroup(const QString& groupId, const QString& channelId);
    Q_INVOKABLE void removeFromGroup(const QString& groupId, const QString& channelId);
    Q_INVOKABLE QStringList groupsOf(const QString& channelId) const;
    // a group's channels shown under it in the sidebar, or not; picking a group opens it
    Q_INVOKABLE void setGroupOpen(const QString& id, bool open);
    // a group's place in groups, -1 for none
    Q_INVOKABLE int groupAt(const QString& id) const;

    // the new items under a key, every kind; newInSelection is the shown rows' only
    Q_INVOKABLE int newIn(const QString& key) const;
    // everything under the selection seen (the filter's rows only, when one is on)
    Q_INVOKABLE void markSelectionSeen();
    // everything under a key seen, every kind
    Q_INVOKABLE void markSeenIn(const QString& key);
    Q_INVOKABLE void markSeen(const QString& videoId);
    Q_INVOKABLE bool isNew(const QString& videoId) const;
    // tracks for the queue: the rows shown from a row on, or the new ones under a key, oldest first
    Q_INVOKABLE QVariantList shownTracks(int from = 0) const;
    Q_INVOKABLE QVariantList newTracks(const QString& key) const;
    // Play all: the uploads under a key as the filter and sort show them, playable,
    // without Shorts and live streams unless the filter is theirs
    Q_INVOKABLE QVariantList playAllTracks(const QString& key) const;
    // { id, title, channel, channelId, thumbnail, duration } for one row
    Q_INVOKABLE QVariantMap trackOf(const QVariantMap& row) const;

    // a subs/reader reply for an identity, handed in (tests feed it directly)
    void applyState(const QString& identity, const QJsonObject& state);
    QJsonObject stateJson() const;
    // tests: the clock, and no writes to the sidecar
    void setNowForTest(double ms) { nowForTest_ = ms; }
    void setOfflineForTest(bool on) { offline_ = on; }

signals:
    void viewChanged();
    void countsChanged();
    void groupsChanged();
    void loadedChanged();
    // after every change to groups or seen state (the debounced write follows)
    void stateChanged();

private:
    struct Group { QString id; QString name; QStringList channels; };
    double now() const;
    void onList();
    void onFeed();
    void requestState();
    void save();
    void changed(bool groupsToo);
    void ensureMarks();
    void rebuildItems();
    void rebuildSidebar();
    bool inKey(const QString& key, const QString& sub) const;
    bool itemNew(const QVariantMap& r) const;
    bool countsNew(const QVariantMap& r) const;
    bool passesFilter(const QVariantMap& r) const;
    QString subOf(const QVariantMap& r) const;
    QStringList liveChannels() const;
    int groupIndex(const QString& id) const;

    SubscriptionStore* store_;
    SidecarService* sidecar_;
    JsonRowModel* sidebar_;
    JsonRowModel* items_;
    QString identity_;          // the identity the state below belongs to
    bool loaded_ = false;
    QList<Group> groups_;
    QSet<QString> expanded_;    // open groups, this session
    QHash<QString, double> seen_;
    QSet<QString> seenItems_;
    QStringList seenOrder_;     // seenItems_ oldest first, for the cap
    QString selection_ = QStringLiteral("all");
    QString filter_ = QStringLiteral("videos");
    QString sort_ = QStringLiteral("newest");
    QTimer saveSoon_;
    double nowForTest_ = 0;
    bool offline_ = false;
    int groupSeq_ = 0;
    int shownNew_ = 0;
};
