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

class SubscriptionReader : public QObject {
    Q_OBJECT
    Q_PROPERTY(QObject* sidebar READ sidebar CONSTANT)
    Q_PROPERTY(QObject* items READ items CONSTANT)
    Q_PROPERTY(QString selection READ selection WRITE select NOTIFY viewChanged)
    Q_PROPERTY(QString filter READ filter WRITE setFilter NOTIFY viewChanged)
    Q_PROPERTY(QString sort READ sort WRITE setSort NOTIFY viewChanged)
    Q_PROPERTY(QString selectionLabel READ selectionLabel NOTIFY viewChanged)
    Q_PROPERTY(int newInSelection READ newInSelection NOTIFY countsChanged)
    Q_PROPERTY(int newTotal READ newTotal NOTIFY countsChanged)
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

    Q_INVOKABLE QString createGroup(const QString& name);
    Q_INVOKABLE bool renameGroup(const QString& id, const QString& name);
    Q_INVOKABLE void deleteGroup(const QString& id);
    Q_INVOKABLE void moveGroup(const QString& id, int to);
    Q_INVOKABLE bool addToGroup(const QString& groupId, const QString& channelId);
    Q_INVOKABLE void removeFromGroup(const QString& groupId, const QString& channelId);
    Q_INVOKABLE QStringList groupsOf(const QString& channelId) const;
    Q_INVOKABLE void setGroupOpen(const QString& id, bool open);
    Q_INVOKABLE int groupAt(const QString& id) const;

    Q_INVOKABLE int newIn(const QString& key) const;
    Q_INVOKABLE void markSelectionSeen();
    Q_INVOKABLE void markSeenIn(const QString& key);
    Q_INVOKABLE void markSeen(const QString& videoId);
    Q_INVOKABLE bool isNew(const QString& videoId) const;
    Q_INVOKABLE QVariantList shownTracks(int from = 0) const;
    Q_INVOKABLE QVariantList newTracks(const QString& key) const;
    Q_INVOKABLE QVariantList playAllTracks(const QString& key) const;
    Q_INVOKABLE QVariantMap trackOf(const QVariantMap& row) const;

    void applyState(const QString& identity, const QJsonObject& state);
    QJsonObject stateJson() const;
    void setNowForTest(double ms) { nowForTest_ = ms; }
    void setOfflineForTest(bool on) { offline_ = on; }

signals:
    void viewChanged();
    void countsChanged();
    void groupsChanged();
    void loadedChanged();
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
    QString identity_;
    bool loaded_ = false;
    QList<Group> groups_;
    QSet<QString> expanded_;
    QHash<QString, double> seen_;
    QSet<QString> seenItems_;
    QStringList seenOrder_;
    QString selection_ = QStringLiteral("all");
    QString filter_ = QStringLiteral("videos");
    QString sort_ = QStringLiteral("newest");
    QTimer saveSoon_;
    double nowForTest_ = 0;
    bool offline_ = false;
    int groupSeq_ = 0;
    int shownNew_ = 0;
};
