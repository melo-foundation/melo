#include "SubscriptionStore.h"
#include "SubscriptionReader.h"

#include "../rpc/RpcClient.h"
#include "../rpc/SidecarService.h"

static const QStringList kChannelRoles = {
    "channelId", "name", "avatar", "origin", "hidden", "kind", "ids",
};
static const QStringList kFeedRoles = {
    "videoId", "title", "channel", "channelId", "subscriptionId", "origin", "thumbnail",
    "duration", "publishedAt", "approximate", "views", "short", "live", "upcoming", "membersOnly",
};

SubscriptionStore::SubscriptionStore(SidecarService* sidecar, QObject* parent)
    : QObject(parent), sidecar_(sidecar),
      channels_(new JsonRowModel(kChannelRoles, this)),
      feed_(new JsonRowModel(kFeedRoles, this)),
      reader_(new SubscriptionReader(this, sidecar, this)) {
    reloadSoon_.setSingleShot(true);
    reloadSoon_.setInterval(50);
    connect(&reloadSoon_, &QTimer::timeout, this, [this] { reload(false); });
    connect(sidecar_, &SidecarService::readyChanged, this, [this] { if (sidecar_->ready()) reload(false); });
    connect(sidecar_, &SidecarService::notified, this, [this](const QString& method, const QJsonObject&) {
        if (method == QLatin1String("subs/changed")) reloadSoon_.start();
        else if (method == QLatin1String("subs/feedChanged")) {
            auto* c = sidecar_->call("subs/feed", {});
            connect(c, &RpcCall::finished, this, [this](const QJsonValue& r) { applyFeed(r.toObject()); });
        }
    });
}

QObject* SubscriptionStore::reader() const { return reader_; }

void SubscriptionStore::reload(bool fresh) {
    auto* c = sidecar_->call("subs/list", {{"fresh", fresh}}, 120000);
    connect(c, &RpcCall::finished, this, [this](const QJsonValue& r) {
        applyList(r.toObject());
        auto* f = sidecar_->call("subs/feed", {});
        connect(f, &RpcCall::finished, this, [this](const QJsonValue& v) { applyFeed(v.toObject()); });
    });
}

void SubscriptionStore::refreshFeed(bool force) {
    // a forced refresh always runs; one for what is due waits for the reply to say
    if (force && !refreshing_) {
        refreshing_ = true;
        emit feedChanged();
    }
    ++refreshAsks_;
    auto* c = sidecar_->call("subs/feed", {{"refresh", true}, {"force", force}});
    connect(c, &RpcCall::finished, this, [this](const QJsonValue& r) { applyFeed(r.toObject()); });
    connect(c, &RpcCall::failed, this, [this](int, const QString&) { refreshing_ = false; emit feedChanged(); });
}

void SubscriptionStore::applyList(const QJsonObject& o) {
    identity_ = o["identity"].toObject();
    signedIn_ = o["signedIn"].toBool();
    rows_ = o["rows"].toArray();
    QVariantList rows;
    rows.reserve(rows_.size());
    for (const auto& v : rows_) {
        const QJsonObject r = v.toObject();
        rows.append(QVariantMap{
            {"channelId", r["id"].toString()}, {"name", r["name"].toString()},
            {"avatar", r["avatar"].toString()}, {"origin", r["origin"].toString()},
            {"hidden", r["hidden"].toBool()}, {"kind", r["kind"].toString()},
            {"ids", r["ids"].toObject().toVariantMap()},
        });
    }
    channels_->reset(rows);
    for (const QString& id : std::as_const(settled_)) pending_.remove(id);
    settled_.clear();
    emit listChanged();
    // each identity's feed is read for what is due once its list is known
    if (!rows_.isEmpty() && refreshedFor_ != identityKey()) {
        refreshedFor_ = identityKey();
        refreshFeed(false);
    }
}

void SubscriptionStore::applyFeed(const QJsonObject& o) {
    QVariantList rows;
    const QJsonArray items = o["items"].toArray();
    rows.reserve(items.size());
    for (const auto& v : items) {
        const QJsonObject x = v.toObject();
        rows.append(QVariantMap{
            {"videoId", x["id"].toString()}, {"title", x["title"].toString()},
            {"channel", x["channel"].toString()}, {"channelId", x["channelId"].toString()},
            {"subscriptionId", x["subscriptionId"].toString()}, {"origin", x["origin"].toString()},
            {"thumbnail", x["thumbnail"].toString()}, {"duration", x["duration"].toDouble()},
            {"publishedAt", x["publishedAt"].toDouble()}, {"approximate", x["approximate"].toBool()},
            {"views", x["views"].toString()}, {"short", x["short"].toBool()},
            {"live", x["live"].toBool()}, {"upcoming", x["upcoming"].toBool()},
            {"membersOnly", x["membersOnly"].toBool()},
        });
    }
    feed_->reset(rows);
    refreshing_ = o["refreshing"].toBool();
    updatedAt_ = o["refreshedAt"].toDouble();
    outage_ = o["outage"].toBool();
    notLoaded_ = o["notLoaded"].toInt();
    failedCount_ = int(o["failed"].toArray().size());
    emit feedChanged();
}

QVariantMap SubscriptionStore::stateOf(const QString& channelId, const QStringList& otherIds) const {
    QStringList want = otherIds;
    if (!channelId.isEmpty()) want.prepend(channelId);
    if (want.isEmpty()) return {{"subscribed", false}};
    for (const QString& w : want)
        if (pending_.contains(w)) return {{"subscribed", pending_.value(w)}, {"pending", true}};
    for (const auto& v : rows_) {
        const QJsonObject r = v.toObject();
        QStringList have{r["id"].toString()};
        const QJsonObject ids = r["ids"].toObject();
        for (auto it = ids.begin(); it != ids.end(); ++it) have << it.value().toString();
        for (const QString& w : want) {
            if (!have.contains(w)) continue;
            const bool hidden = r["hidden"].toBool();
            return {{"subscribed", !hidden}, {"origin", r["origin"].toString()},
                    {"hidden", hidden}, {"id", r["id"].toString()}};
        }
    }
    return {{"subscribed", false}};
}

void SubscriptionStore::subscribe(const QVariantMap& channel, const QString& target) {
    callFlow(channel, true, target);
}
void SubscriptionStore::unsubscribe(const QVariantMap& channel, const QString& target) {
    callFlow(channel, false, target);
}

QStringList SubscriptionStore::idsOf(const QVariantMap& channel) {
    QStringList out{channel["id"].toString()};
    const QVariantMap ids = channel["ids"].toMap();
    for (auto it = ids.begin(); it != ids.end(); ++it) out << it.value().toString();
    out.removeAll(QString());
    return out;
}

// keepUntilList: the flow is done, so the next list has it; otherwise it is undone now
void SubscriptionStore::settle(const QVariantMap& channel, bool keepUntilList) {
    for (const QString& id : idsOf(channel)) {
        if (keepUntilList) settled_.insert(id);
        else pending_.remove(id);
    }
    if (!keepUntilList) emit listChanged();
}

void SubscriptionStore::callFlow(const QVariantMap& channel, bool on, const QString& target) {
    for (const QString& id : idsOf(channel)) { pending_.insert(id, on); settled_.remove(id); }
    emit listChanged();
    QJsonObject p{{"channel", QJsonObject::fromVariantMap(channel)}};
    if (!target.isEmpty()) p["target"] = target;
    auto* c = sidecar_->call(on ? "subs/subscribe" : "subs/unsubscribe", p, 60000);
    connect(c, &RpcCall::finished, this, [this, channel, on](const QJsonValue& r) {
        applyFlow(channel, on, r.toObject());
    });
    connect(c, &RpcCall::failed, this, [this, channel](int, const QString& m) { settle(channel, false); emit failed(channel, m); });
}

void SubscriptionStore::applyFlow(const QVariantMap& channel, bool on, const QJsonObject& r) {
    if (r["ask"].toBool()) { settle(channel, false); emit askWhere(channel, on); return; }
    if (!r["ok"].toBool()) { settle(channel, false); emit failed(channel, r["error"].toString()); return; }
    settle(channel, true);
    emit done(channel, on, r["where"].toString());
    reloadSoon_.start();
    // a new channel's uploads now, not at the next timed refresh
    if (on) refreshFeed(false);
}
