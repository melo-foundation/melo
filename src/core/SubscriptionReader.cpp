#include "SubscriptionReader.h"

#include <QDateTime>
#include <QJsonArray>
#include <algorithm>

#include "SubscriptionStore.h"
#include "../rpc/RpcClient.h"
#include "../rpc/SidecarService.h"

static const QStringList kSidebarRoles = {
    "key", "kind", "label", "avatar", "count", "channelId", "groupId", "origin", "hidden", "expanded",
};
static const QStringList kItemRoles = {
    "videoId", "title", "channel", "channelId", "subscriptionId", "origin", "thumbnail",
    "duration", "publishedAt", "approximate", "views", "short", "live", "upcoming", "membersOnly",
    "isNew",
};
// a channel first met counts its last week as new
static constexpr double kFirstMarkBackMs = 7.0 * 86400000.0;
// individually seen items kept per identity
static constexpr int kSeenItemsMax = 3000;

SubscriptionReader::SubscriptionReader(SubscriptionStore* store, SidecarService* sidecar, QObject* parent)
    : QObject(parent), store_(store), sidecar_(sidecar),
      sidebar_(new JsonRowModel(kSidebarRoles, this)),
      items_(new JsonRowModel(kItemRoles, this)) {
    // a sort flip is a reorder of the same rows: the list keeps its delegates
    items_->setKeepRowsOnReorder(true);
    saveSoon_.setSingleShot(true);
    saveSoon_.setInterval(400);
    connect(&saveSoon_, &QTimer::timeout, this, &SubscriptionReader::save);
    connect(store_, &SubscriptionStore::listChanged, this, &SubscriptionReader::onList);
    connect(store_, &SubscriptionStore::feedChanged, this, &SubscriptionReader::onFeed);
    rebuildSidebar();
}

double SubscriptionReader::now() const {
    return nowForTest_ > 0 ? nowForTest_ : double(QDateTime::currentMSecsSinceEpoch());
}

static JsonRowModel* rowsOf(QObject* o) { return qobject_cast<JsonRowModel*>(o); }

QStringList SubscriptionReader::liveChannels() const {
    QStringList out;
    auto* m = rowsOf(store_->channels());
    for (int i = 0; i < m->count(); ++i) {
        const QVariantMap r = m->get(i);
        if (!r["hidden"].toBool()) out << r["channelId"].toString();
    }
    return out;
}

// ---- identity and state ----

void SubscriptionReader::onList() {
    const QString key = store_->identityKey();
    if (key != identity_) {
        // what the last identity changed goes to that identity's file first
        if (saveSoon_.isActive()) { saveSoon_.stop(); save(); }
        identity_ = key;
        groups_.clear();
        expanded_.clear();
        seen_.clear();
        seenItems_.clear();
        seenOrder_.clear();
        if (loaded_) { loaded_ = false; emit loadedChanged(); }
        selection_ = QStringLiteral("all");
        filter_ = QStringLiteral("videos");
        emit groupsChanged();
        emit viewChanged();
        requestState();
    } else {
        ensureMarks();
    }
    if (selection_.startsWith(QLatin1String("c:")) && !liveChannels().contains(selection_.mid(2))) {
        selection_ = QStringLiteral("all");
        emit viewChanged();
    }
    rebuildItems();
    rebuildSidebar();
}

void SubscriptionReader::onFeed() {
    ensureMarks();
    rebuildItems();
    rebuildSidebar();
}

void SubscriptionReader::requestState() {
    if (offline_ || identity_.isEmpty()) return;
    const QString asked = identity_;
    auto* c = sidecar_->call("subs/reader", {{"identity", asked}});
    connect(c, &RpcCall::finished, this, [this, asked](const QJsonValue& r) {
        applyState(asked, r.toObject()["state"].toObject());
    });
}

void SubscriptionReader::applyState(const QString& identity, const QJsonObject& state) {
    if (identity != store_->identityKey()) return;   // switched again while it was read
    identity_ = identity;
    groups_.clear();
    for (const auto& v : state["groups"].toArray()) {
        const QJsonObject g = v.toObject();
        QStringList chans;
        for (const auto& c : g["channels"].toArray()) chans << c.toString();
        groups_.append({g["id"].toString(), g["name"].toString(), chans});
    }
    seen_.clear();
    const QJsonObject seen = state["seen"].toObject();
    for (auto it = seen.begin(); it != seen.end(); ++it) seen_.insert(it.key(), it.value().toDouble());
    seenItems_.clear();
    seenOrder_.clear();
    for (const auto& v : state["seenItems"].toArray()) {
        const QString id = v.toString();
        if (!seenItems_.contains(id)) { seenItems_.insert(id); seenOrder_ << id; }
    }
    // the filter is the identity's
    const QString f = state["filter"].toString();
    filter_ = QStringList{"all", "videos", "shorts", "live"}.contains(f) ? f : QStringLiteral("videos");
    emit viewChanged();
    loaded_ = true;
    emit loadedChanged();
    emit groupsChanged();
    if (selection_.startsWith(QLatin1String("g:")) && groupIndex(selection_.mid(2)) < 0) {
        selection_ = QStringLiteral("all");
        emit viewChanged();
    }
    ensureMarks();
    rebuildItems();
    rebuildSidebar();
}

void SubscriptionReader::save() {
    if (offline_ || !loaded_ || identity_.isEmpty()) return;
    sidecar_->call("subs/readerSet", {{"identity", identity_}, {"state", stateJson()}});
}

QJsonObject SubscriptionReader::stateJson() const {
    QJsonArray groups;
    for (const Group& g : groups_)
        groups.append(QJsonObject{{"id", g.id}, {"name", g.name}, {"channels", QJsonArray::fromStringList(g.channels)}});
    QJsonObject seen;
    for (auto it = seen_.begin(); it != seen_.end(); ++it) seen.insert(it.key(), it.value());
    return {{"version", 1}, {"groups", groups}, {"seen", seen},
            {"seenItems", QJsonArray::fromStringList(seenOrder_)}, {"filter", filter_}};
}

void SubscriptionReader::changed(bool groupsToo) {
    if (groupsToo) emit groupsChanged();
    rebuildItems();
    rebuildSidebar();
    emit stateChanged();
    saveSoon_.start();
}

void SubscriptionReader::ensureMarks() {
    if (!loaded_) return;
    const double mark = now() - kFirstMarkBackMs;
    bool any = false;
    for (const QString& c : liveChannels())
        if (!seen_.contains(c)) { seen_.insert(c, mark); any = true; }
    if (any) { emit stateChanged(); saveSoon_.start(); }
}

// ---- what is new ----

QString SubscriptionReader::subOf(const QVariantMap& r) const {
    const QString s = r["subscriptionId"].toString();
    return s.isEmpty() ? r["channelId"].toString() : s;
}

bool SubscriptionReader::itemNew(const QVariantMap& r) const {
    if (!loaded_ || r["upcoming"].toBool() || r["membersOnly"].toBool()) return false;
    if (seenItems_.contains(r["videoId"].toString())) return false;
    const auto it = seen_.constFind(subOf(r));
    const double mark = it == seen_.cend() ? now() - kFirstMarkBackMs : it.value();
    return r["publishedAt"].toDouble() > mark;
}

bool SubscriptionReader::isNew(const QString& videoId) const {
    auto* f = rowsOf(store_->feed());
    for (int i = 0; i < f->count(); ++i) {
        const QVariantMap r = f->get(i);
        if (r["videoId"].toString() == videoId) return itemNew(r);
    }
    return false;
}

bool SubscriptionReader::inKey(const QString& key, const QString& sub) const {
    if (key == QLatin1String("all")) return true;
    if (key.startsWith(QLatin1String("c:"))) return key.mid(2) == sub;
    if (key.startsWith(QLatin1String("g:"))) {
        const int i = groupIndex(key.mid(2));
        return i >= 0 && groups_[i].channels.contains(sub);
    }
    return false;
}

bool SubscriptionReader::passesFilter(const QVariantMap& r) const {
    const bool sh = r["short"].toBool(), lv = r["live"].toBool() || r["upcoming"].toBool();
    if (filter_ == QLatin1String("videos")) return !sh && !lv;
    if (filter_ == QLatin1String("shorts")) return sh;
    if (filter_ == QLatin1String("live")) return lv;
    return true;   // All is every other filter's rows together
}

// a new item counts under every filter, as All shows it
bool SubscriptionReader::countsNew(const QVariantMap& r) const {
    return itemNew(r);
}

int SubscriptionReader::newIn(const QString& key) const {
    auto* f = rowsOf(store_->feed());
    int n = 0;
    for (int i = 0; i < f->count(); ++i) {
        const QVariantMap r = f->get(i);
        if (inKey(key, subOf(r)) && countsNew(r)) ++n;
    }
    return n;
}

void SubscriptionReader::markSeenIn(const QString& key) {
    if (!loaded_) return;
    const double t = now();
    QStringList chans;
    if (key == QLatin1String("all")) chans = liveChannels();
    else if (key.startsWith(QLatin1String("c:"))) chans << key.mid(2);
    else if (const int g = groupIndex(key.mid(2)); g >= 0) chans = groups_[g].channels;
    for (const QString& c : chans) seen_[c] = std::max(seen_.value(c), t);
    changed(false);
}

void SubscriptionReader::markSelectionSeen() {
    if (!loaded_) return;
    if (filter_ == QLatin1String("all")) {
        markSeenIn(selection_);
        return;
    } else {
        for (int i = 0; i < items_->count(); ++i) {
            const QVariantMap r = items_->get(i);
            if (!r["isNew"].toBool()) continue;
            const QString id = r["videoId"].toString();
            if (!seenItems_.contains(id)) { seenItems_.insert(id); seenOrder_ << id; }
        }
    }
    while (seenOrder_.size() > kSeenItemsMax) seenItems_.remove(seenOrder_.takeFirst());
    changed(false);
}

void SubscriptionReader::markSeen(const QString& videoId) {
    if (!loaded_ || videoId.isEmpty() || seenItems_.contains(videoId)) return;
    seenItems_.insert(videoId);
    seenOrder_ << videoId;
    while (seenOrder_.size() > kSeenItemsMax) seenItems_.remove(seenOrder_.takeFirst());
    changed(false);
}

// ---- view ----

void SubscriptionReader::select(const QString& key) {
    if (key == selection_ || key.startsWith(QLatin1String("head:"))) return;
    selection_ = key.isEmpty() ? QStringLiteral("all") : key;
    emit viewChanged();
    rebuildItems();
    // a group picked opens to its channels
    if (selection_.startsWith(QLatin1String("g:"))) setGroupOpen(selection_.mid(2), true);
}

void SubscriptionReader::setFilter(const QString& f) {
    static const QStringList ok = {"all", "videos", "shorts", "live"};
    if (f == filter_ || !ok.contains(f)) return;
    filter_ = f;
    emit viewChanged();
    rebuildItems();
    if (loaded_) { emit stateChanged(); saveSoon_.start(); }
}

void SubscriptionReader::setSort(const QString& s) {
    if (s == sort_ || (s != QLatin1String("newest") && s != QLatin1String("oldest"))) return;
    sort_ = s;
    emit viewChanged();
    rebuildItems();
}

QString SubscriptionReader::selectionLabel() const {
    if (selection_.startsWith(QLatin1String("g:"))) {
        const int i = groupIndex(selection_.mid(2));
        return i >= 0 ? groups_[i].name : QString();
    }
    if (selection_.startsWith(QLatin1String("c:"))) {
        auto* m = rowsOf(store_->channels());
        for (int i = 0; i < m->count(); ++i)
            if (m->get(i)["channelId"].toString() == selection_.mid(2)) return m->get(i)["name"].toString();
        return {};
    }
    return QStringLiteral("All");
}

void SubscriptionReader::rebuildItems() {
    auto* f = rowsOf(store_->feed());
    QVariantList rows;
    int fresh = 0;
    for (int i = 0; i < f->count(); ++i) {
        QVariantMap r = f->get(i);
        if (!inKey(selection_, subOf(r)) || !passesFilter(r)) continue;
        const bool n = itemNew(r);
        r["isNew"] = n;
        if (n) ++fresh;
        rows.append(r);
    }
    const bool newest = sort_ == QLatin1String("newest");
    std::stable_sort(rows.begin(), rows.end(), [newest](const QVariant& a, const QVariant& b) {
        const double x = a.toMap()["publishedAt"].toDouble(), y = b.toMap()["publishedAt"].toDouble();
        return newest ? x > y : x < y;
    });
    items_->reset(rows);
    if (fresh != shownNew_) shownNew_ = fresh;
    emit countsChanged();
}

void SubscriptionReader::rebuildSidebar() {
    // one pass over the feed: new items per subscription
    QHash<QString, int> bySub;
    auto* f = rowsOf(store_->feed());
    int total = 0;
    for (int i = 0; i < f->count(); ++i) {
        const QVariantMap r = f->get(i);
        if (countsNew(r)) { bySub[subOf(r)]++; ++total; }
    }
    const auto row = [](const QString& key, const QString& kind, const QString& label, int count) {
        return QVariantMap{{"key", key}, {"kind", kind}, {"label", label}, {"avatar", QString()},
                           {"count", count}, {"channelId", QString()}, {"groupId", QString()},
                           {"origin", QString()}, {"hidden", false}, {"expanded", false}};
    };
    auto* m = rowsOf(store_->channels());
    QHash<QString, QVariantMap> chanRow;
    for (int i = 0; i < m->count(); ++i) {
        const QVariantMap c = m->get(i);
        const QString id = c["channelId"].toString();
        QVariantMap r = row("c:" + id, "channel", c["name"].toString(), bySub.value(id));
        r["avatar"] = c["avatar"];
        r["channelId"] = id;
        r["origin"] = c["origin"];
        r["hidden"] = c["hidden"];
        chanRow.insert(id, r);
    }
    const auto byName = [](const QVariant& a, const QVariant& b) {
        return a.toMap()["label"].toString().compare(b.toMap()["label"].toString(), Qt::CaseInsensitive) < 0;
    };
    QVariantList rows;
    rows << row("all", "all", "All", total);
    rows << row("head:groups", "head", "Groups", 0);
    for (const Group& g : groups_) {
        int n = 0;
        for (const QString& c : g.channels) n += bySub.value(c);
        QVariantMap r = row("g:" + g.id, "group", g.name, n);
        r["groupId"] = g.id;
        const bool open = expanded_.contains(g.id);
        r["expanded"] = open;
        rows << r;
        if (!open) continue;
        // an open group lists its channels under it, by name
        QVariantList members;
        for (const QString& c : g.channels) {
            if (!chanRow.contains(c)) continue;
            QVariantMap mr = chanRow.value(c);
            mr["kind"] = QStringLiteral("member");
            mr["groupId"] = g.id;
            members << mr;
        }
        std::stable_sort(members.begin(), members.end(), byName);
        rows += members;
    }
    QVariantList chans;
    for (auto it = chanRow.cbegin(); it != chanRow.cend(); ++it) chans << it.value();
    std::stable_sort(chans.begin(), chans.end(), byName);
    rows << row("head:channels", "head", "Channels", int(chans.size()));
    rows += chans;
    sidebar_->reset(rows);
    emit countsChanged();
}

// ---- groups ----

int SubscriptionReader::groupIndex(const QString& id) const {
    for (int i = 0; i < groups_.size(); ++i)
        if (groups_[i].id == id) return i;
    return -1;
}

QVariantList SubscriptionReader::groups() const {
    QVariantList out;
    for (const Group& g : groups_)
        out.append(QVariantMap{{"id", g.id}, {"name", g.name}, {"channels", g.channels}});
    return out;
}

QString SubscriptionReader::createGroup(const QString& name) {
    const QString n = name.trimmed().left(80);
    if (n.isEmpty()) return {};
    for (const Group& g : groups_)
        if (g.name.compare(n, Qt::CaseInsensitive) == 0) return {};
    const QString id = QString::number(qint64(now()), 36) + QString::number(++groupSeq_, 36);
    groups_.append({id, n, {}});
    changed(true);
    return id;
}

bool SubscriptionReader::renameGroup(const QString& id, const QString& name) {
    const int i = groupIndex(id);
    const QString n = name.trimmed().left(80);
    if (i < 0 || n.isEmpty()) return false;
    for (int j = 0; j < groups_.size(); ++j)
        if (j != i && groups_[j].name.compare(n, Qt::CaseInsensitive) == 0) return false;
    groups_[i].name = n;
    changed(true);
    if (selection_ == "g:" + id) emit viewChanged();
    return true;
}

void SubscriptionReader::setGroupOpen(const QString& id, bool open) {
    if (groupIndex(id) < 0 || expanded_.contains(id) == open) return;
    if (open) expanded_.insert(id);
    else expanded_.remove(id);
    rebuildSidebar();
}

int SubscriptionReader::groupAt(const QString& id) const { return groupIndex(id); }

void SubscriptionReader::deleteGroup(const QString& id) {
    const int i = groupIndex(id);
    if (i < 0) return;
    expanded_.remove(id);
    groups_.removeAt(i);
    if (selection_ == "g:" + id) { selection_ = QStringLiteral("all"); emit viewChanged(); }
    changed(true);
}

void SubscriptionReader::moveGroup(const QString& id, int to) {
    const int i = groupIndex(id);
    if (i < 0) return;
    to = std::clamp(to, 0, int(groups_.size()) - 1);
    if (to == i) return;
    groups_.move(i, to);
    changed(true);
}

bool SubscriptionReader::addToGroup(const QString& groupId, const QString& channelId) {
    const int i = groupIndex(groupId);
    if (i < 0 || channelId.isEmpty() || groups_[i].channels.contains(channelId)) return false;
    groups_[i].channels.append(channelId);
    changed(true);
    return true;
}

void SubscriptionReader::removeFromGroup(const QString& groupId, const QString& channelId) {
    const int i = groupIndex(groupId);
    if (i < 0 || !groups_[i].channels.removeOne(channelId)) return;
    changed(true);
}

QStringList SubscriptionReader::groupsOf(const QString& channelId) const {
    QStringList out;
    for (const Group& g : groups_)
        if (g.channels.contains(channelId)) out << g.id;
    return out;
}

// ---- tracks ----

QVariantMap SubscriptionReader::trackOf(const QVariantMap& r) const {
    return {{"id", r["videoId"]}, {"title", r["title"]}, {"channel", r["channel"]},
            {"channelId", r["channelId"]}, {"thumbnail", r["thumbnail"]}, {"duration", r["duration"]}};
}

QVariantList SubscriptionReader::shownTracks(int from) const {
    QVariantList out;
    for (int i = std::max(0, from); i < items_->count(); ++i) {
        const QVariantMap r = items_->get(i);
        if (r["upcoming"].toBool() || r["membersOnly"].toBool()) continue;
        out << trackOf(r);
    }
    return out;
}

QVariantList SubscriptionReader::newTracks(const QString& key) const {
    QVariantList out;
    auto* f = rowsOf(store_->feed());
    for (int i = f->count() - 1; i >= 0; --i) {   // the feed is newest first; the queue plays oldest first
        const QVariantMap r = f->get(i);
        if (inKey(key, subOf(r)) && countsNew(r)) out << trackOf(r);
    }
    return out;
}

QVariantList SubscriptionReader::playAllTracks(const QString& key) const {
    auto* f = rowsOf(store_->feed());
    QList<QVariantMap> rows;
    for (int i = 0; i < f->count(); ++i) {
        const QVariantMap r = f->get(i);
        if (!inKey(key, subOf(r)) || !passesFilter(r)) continue;
        if (r["upcoming"].toBool() || r["membersOnly"].toBool()) continue;
        // YouTube's Play all is the long uploads: Shorts and live streams only under their own filter
        if (r["short"].toBool() && filter_ != QLatin1String("shorts")) continue;
        if (r["live"].toBool() && filter_ != QLatin1String("live")) continue;
        rows << r;
    }
    const bool newest = sort_ == QLatin1String("newest");
    std::stable_sort(rows.begin(), rows.end(), [newest](const QVariantMap& a, const QVariantMap& b) {
        const double x = a["publishedAt"].toDouble(), y = b["publishedAt"].toDouble();
        return newest ? x > y : x < y;
    });
    QVariantList out;
    out.reserve(rows.size());
    for (const QVariantMap& r : rows) out << trackOf(r);
    return out;
}
