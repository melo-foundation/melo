#include "LibraryStore.h"

#include <QFileInfo>
#include <QJsonDocument>
#include <QRandomGenerator>
#include <QRegularExpression>
#include <QUrl>
#include <algorithm>

#include "../rpc/SidecarService.h"
#include "../rpc/RpcClient.h"
#include "HeapTrim.h"
#include "SettingsStore.h"
#include "../plugins/PluginJsGuard.h"

static const QStringList kTrackRoles = {
    "trackId", "title", "channel", "duration", "thumbnail",
    "downloaded", "downloading", "album", "addedAt",
    "channelId", "channelName", "artists", "artistIds"
};
enum TrackRole { RId, RTitle, RChannel, RDuration, RThumbnail, RDownloaded, RDownloading, RAlbum,
                 RAddedAt, RChannelId, RChannelName, RArtists, RArtistIds };
static const QStringList kPlaylistRoles = {
    "playlistId", "title", "thumbnail", "trackCount"
};
static const QStringList kAlbumRoles = {
    "album", "artist", "trackCount", "art"
};

// ---- the tracks model ----

LibraryTrackModel::LibraryTrackModel(LibraryStore* store) : QAbstractListModel(store), store_(store) {}

void LibraryTrackModel::reindex() {
    posStale_ = false;
    pos_.clear();
    pos_.reserve(order_.size());
    for (int i = 0; i < order_.size(); ++i) pos_.insert(order_[i], i);
}

void LibraryTrackModel::setOrder(const QStringList& ids) {
    const int oldN = int(order_.size()), newN = int(ids.size());
    if (ids == order_) return;
    if (oldN > 0 && newN > 0) {
        int p = 0;
        const int maxP = qMin(oldN, newN);
        while (p < maxP && order_[p] == ids[p]) ++p;
        int s = 0;
        const int maxS = maxP - p;   // the suffix never overlaps the prefix
        while (s < maxS && order_[oldN - 1 - s] == ids[newN - 1 - s]) ++s;
        if (p + s == oldN || p + s == newN) {   // one splice
            if (newN > oldN) {
                beginInsertRows({}, p, p + (newN - oldN) - 1);
                order_ = ids;
                reindex();
                endInsertRows();
            } else {
                beginRemoveRows({}, p, p + (oldN - newN) - 1);
                order_ = ids;
                reindex();
                endRemoveRows();
            }
            emit countChanged();
            return;
        }
    }
    beginResetModel();
    order_ = ids;
    reindex();
    endResetModel();
    if (oldN != newN) emit countChanged();
}

int LibraryTrackModel::rowOf(const QString& id) {
    if (posStale_) { reindex(); posStale_ = false; }
    return pos_.value(id, -1);
}

void LibraryTrackModel::rowChanged(const QString& id) {
    const int r = rowOf(id);
    if (r >= 0) emit dataChanged(index(r), index(r));
}

void LibraryTrackModel::removeIds(const QSet<QString>& ids) {
    QList<int> rows;
    for (const QString& id : ids) if (const int r = rowOf(id); r >= 0) rows << r;
    if (rows.isEmpty()) return;
    std::sort(rows.begin(), rows.end(), std::greater<int>());
    for (const int r : rows) {
        beginRemoveRows({}, r, r);
        order_.removeAt(r);
        endRemoveRows();
    }
    posStale_ = true;
    emit countChanged();
}

void LibraryTrackModel::insertAt(int at, const QString& id) {
    at = std::clamp(at, 0, int(order_.size()));
    beginInsertRows({}, at, at);
    order_.insert(at, id);
    endInsertRows();
    posStale_ = true;
    emit countChanged();
}

void LibraryTrackModel::allChanged() {
    if (!order_.isEmpty()) emit dataChanged(index(0), index(int(order_.size()) - 1));
}

QVariantMap LibraryTrackModel::get(int i) const {
    if (i < 0 || i >= order_.size()) return {};
    QVariantMap m;
    for (int r = 0; r < kTrackRoles.size(); ++r) m.insert(kTrackRoles[r], store_->roleValue(order_[i], r));
    return m;
}

QVariant LibraryTrackModel::data(const QModelIndex& idx, int role) const {
    if (!idx.isValid() || idx.row() >= order_.size()) return {};
    return store_->roleValue(order_[idx.row()], role - Qt::UserRole - 1);
}

QHash<int, QByteArray> LibraryTrackModel::roleNames() const {
    QHash<int, QByteArray> h;
    for (int i = 0; i < kTrackRoles.size(); ++i) h[Qt::UserRole + 1 + i] = kTrackRoles[i].toUtf8();
    return h;
}

// ---- rows ----

namespace {
// one shared QString per distinct name
struct Names {
    QHash<QString, QString>& pool;
    QString operator()(const QString& s) {
        if (s.isEmpty()) return {};
        const auto it = pool.constFind(s);
        if (it != pool.cend()) return it.value();
        pool.insert(s, s);
        return s;
    }
    QStringList list(const QJsonArray& a) {
        QStringList out;
        out.reserve(a.size());
        for (const auto& v : a) out << (*this)(v.toString());
        return out;
    }
};

TrackRow rowOf(const QJsonObject& t, Names& n) {
    const QJsonObject md = t["metadata"].toObject();
    TrackRow r;
    r.id = t["id"].toString();
    r.title = t["title"].toString();
    const QString clean = md["cleanTitle"].toString();
    r.displayTitle = clean.isEmpty() ? r.title : clean;
    r.channel = n(t["channel"].toString());
    const QString artist = md["artist"].toString();
    r.displayArtist = artist.isEmpty() ? r.channel : n(artist);
    r.album = n(md["album"].toString());
    r.channelId = n(t["channelId"].toString());
    r.youtubeId = t["youtubeId"].toString();
    r.artists = n.list(t["artists"].toArray());
    r.artistIds = n.list(t["artistIds"].toArray());
    r.thumbnail = t["thumbnail"].toString();
    r.thumbnailFile = t["thumbnailFile"].toString();
    r.albumArt = n(md["albumArt"].toString());
    r.albumArtFile = n(md["albumArtFile"].toString());
    r.customArtFile = md["customArtFile"].toString();
    r.fileName = t["fileName"].toString();
    r.videoFile = t["videoFile"].toString();
    r.localVideo = t["localVideo"].toString();
    r.duration = t["duration"].toDouble();
    r.addedAt = t["addedAt"].toDouble();
    r.videoOffsetMs = t["videoOffsetMs"].toInt();
    r.downloaded = t["downloaded"].toBool();
    return r;
}

QString videoKey(const TrackRow& t) { return t.localVideo + QLatin1Char('|') + t.videoFile; }
}

LibraryStore::Loaded LibraryStore::load(const QJsonObject& o) {
    Loaded l;
    Names n{l.names};
    const QJsonArray ts = o["tracks"].toArray();
    l.rows.reserve(ts.size());
    l.stored.reserve(ts.size());
    for (const auto& v : ts) {
        TrackRow r = rowOf(v.toObject(), n);
        if (l.rows.contains(r.id)) continue;   // a repeated id: the first answers
        l.stored << r.id;
        l.rows.insert(r.id, std::move(r));
    }
    l.playlists = o["playlists"].toArray();
    l.rev = o["rev"].toInteger(-1);
    if (o.contains("order")) {
        l.hasOrder = true;
        const QString ids = o["order"].toString();
        if (!ids.isEmpty()) l.order = ids.split(QLatin1Char('\n'));
    }
    return l;
}

const TrackRow* LibraryStore::row(const QString& id) const {
    const auto it = rows_.constFind(id);
    return it == rows_.cend() ? nullptr : &it.value();
}

// ---- the store ----

LibraryStore::LibraryStore(SidecarService* sidecar, SettingsStore* settings, QObject* parent)
    : QObject(parent), sidecar_(sidecar), settings_(settings),
      tracks_(new LibraryTrackModel(this)),
      playlists_(new JsonRowModel(kPlaylistRoles, this)),
      albums_(new JsonRowModel(kAlbumRoles, this)) {
    // a sort reorders the album cards; moving them keeps every card built
    albums_->setKeepRowsOnReorder(true);
    query_ = [this](const QString& sort, bool asc, const QString& filter, std::function<void(const QStringList&)> done) {
        auto* c = sidecar_->call("library/query", {{"sort", sort}, {"asc", asc}, {"filter", filter}});
        connect(c, &RpcCall::finished, this, [done](const QJsonValue& r) {
            const QString ids = r.toObject()["ids"].toString();
            done(ids.isEmpty() ? QStringList() : ids.split(QLatin1Char('\n')));
        });
    };
    connect(sidecar_, &SidecarService::readyChanged, this, [this] { refresh(); });
    connect(sidecar_, &SidecarService::libraryChanged, this, [this] { refresh(); });
    connect(sidecar_, &SidecarService::libraryDelta, this, &LibraryStore::applyDelta);
    connect(sidecar_, &SidecarService::jobDone, this,
            [this](const QString& job, bool ok, const QJsonObject& result) {
        const QString id = result["videoId"].toString();
        if (job.startsWith(QLatin1String("dlv"))) {
            if (videoDownloading_.remove(id)) bumpVideo();
        } else if (!id.isEmpty() && downloading_.remove(id)) tracks_->rowChanged(id);
        if (!ok && job.startsWith(QLatin1String("dlv")) && !id.isEmpty())
            emit videoDownloadFailed(id, result["error"].toString());
        else if (!ok && job.startsWith(QLatin1String("dl")) && !id.isEmpty())
            emit downloadFailed(id, result["error"].toString());
    });
    // Art urls follow the download folder; SettingsStore::changed fires for every
    // setting write (window moves, sliders), so only that setting is watched.
    connect(settings_, &SettingsStore::changed, this, [this] {
        const QString sig = settings_->downloadPath() + QLatin1Char('|')
                            + settings_->uiGet("artPriority", "album").toString();
        if (sig == settingsSig_) return;
        settingsSig_ = sig;
        fileThere_.clear();
        tracks_->allChanged();
        rebuildAlbums();
    });

    filterDebounce_.setSingleShot(true);
    filterDebounce_.setInterval(120);
    // the playlist cards filter by title here; the tracks ask the database
    connect(&filterDebounce_, &QTimer::timeout, this, [this] { albumsStale_ = true; rebuildPlaylists(); requery(); });
}

void LibraryStore::setSortKey(const QString& k) {
    if (k == sortKey_) return;
    sortKey_ = k; albumsStale_ = true; emit viewChanged(); requery();
}
void LibraryStore::setSortAsc(bool v) {
    if (v == sortAsc_) return;
    sortAsc_ = v; albumsStale_ = true; emit viewChanged(); requery();
}
void LibraryStore::setSort(const QString& k, bool asc) {
    if (k == sortKey_ && asc == sortAsc_) return;
    sortKey_ = k; sortAsc_ = asc; albumsStale_ = true; emit viewChanged(); requery();
}
void LibraryStore::setFilter(const QString& f) {
    if (f == filter_) return;
    // viewChanged now (the text field shows what was typed); the list follows
    // when the typing pauses. A sort is one click, so it asks at once.
    filter_ = f; emit viewChanged();
    filterDebounce_.start();
}

QString LibraryStore::viewKey() const {
    return sortKey_ + QLatin1Char('|') + (sortAsc_ ? QLatin1Char('1') : QLatin1Char('0')) + QLatin1Char('|') + filter_;
}

void LibraryStore::requery() {
    filterDebounce_.stop();
    if (!query_) return;
    const int seq = ++querySeq_;
    const QString key = viewKey();
    queryPending_ = true;
    query_(sortKey_, sortAsc_, filter_, [this, seq, key](const QStringList& ids) {
        if (seq != querySeq_) return;   // a newer question is on its way
        queryPending_ = false;
        orderKey_ = key;
        setOrder(ids);
    });
}

void LibraryStore::setOrder(const QStringList& ids) {
    // ids the store does not hold yet (a delta still on its way) wait for the next answer
    QStringList known;
    known.reserve(ids.size());
    for (const QString& id : ids) if (rows_.contains(id)) known << id;
    tracks_->setOrder(known);
    if (albumsStale_) rebuildAlbums();
}

void LibraryStore::refresh() {
    // deltas that arrive before the reply are in it
    refreshing_ = true;
    const int seq = ++querySeq_;
    const QString key = viewKey();
    queryPending_ = true;
    auto* c = sidecar_->callPrepared("library/get", {{"sort", sortKey_}, {"asc", sortAsc_}, {"filter", filter_}},
                                     [](const QJsonValue& r) { return std::make_shared<Loaded>(load(r.toObject())); });
    connect(c, &RpcCall::prepared, this, [this, seq, key](std::shared_ptr<void> p) {
        refreshing_ = false;
        if (seq == querySeq_) { queryPending_ = false; orderKey_ = key; }
        {
            Loaded l = std::move(*std::static_pointer_cast<Loaded>(p));
            // the order answered a question since replaced (a sort click, a keystroke)
            if (seq != querySeq_) l.hasOrder = false;
            swapIn(std::move(l));
        }
        p.reset();
        // the parse's garbage sits in the pool thread's arena, which nothing else trims: 78 MB at 20,000 tracks
        meloTrimHeap();
    });
    connect(c, &RpcCall::failed, this, [this](int, const QString&) { refreshing_ = false; queryPending_ = false; });
}

void LibraryStore::swapIn(Loaded&& l) {
    rows_ = std::move(l.rows);
    stored_ = std::move(l.stored);
    names_ = std::move(l.names);
    rawPlaylists_ = std::move(l.playlists);
    rev_ = l.rev;
    fileThere_.clear();
    albumsStale_ = true;
    emit countsChanged();
    rebuildPlaylists();
    if (l.hasOrder) { querySeq_++; setOrder(l.order); }
    else requery();
    checkVideo({}, true);
}

void LibraryStore::applyDelta(const QJsonObject& d) {
    const qint64 rev = d["rev"].toInteger(-1);
    if (refreshing_ || (rev_ >= 0 && rev <= rev_)) return;   // in the read on its way, or already held
    if (rev_ < 0 || rev != rev_ + 1) { refresh(); return; }  // one was missed
    rev_ = rev;
    const QJsonObject tracks = d["tracks"].toObject(), lists = d["playlists"].toObject();
    QStringList touched;
    bool reorder = false;
    // the rows whose place on the page may change: gone, new, or changed in a field the order or search reads
    QSet<QString> drop, placed;
    // removed tracks leave; known ones change in place; new ones go to the end of the stored order
    const QJsonArray gone = tracks["remove"].toArray();
    if (!gone.isEmpty()) {
        for (const auto& v : gone) {
            const QString id = v.toString();
            if (const TrackRow* r = row(id)) {
                forgetArt(*r); drop.insert(id); touched << id;
                if (!r->album.isEmpty()) albumsStale_ = true;
            }
            rows_.remove(id);
        }
        if (!drop.isEmpty()) {
            stored_.removeIf([&drop](const QString& id) { return drop.contains(id); });
            reorder = true;
        }
    }
    Names n{names_};
    for (const auto& v : tracks["upsert"].toArray()) {
        TrackRow t = rowOf(v.toObject(), n);
        const QString id = t.id;
        touched << id;
        if (!t.album.isEmpty()) albumsStale_ = true;
        if (const TrackRow* was = row(id)) {
            if (!was->album.isEmpty()) albumsStale_ = true;
            // a change the page's order or search reads asks for the order again
            if (was->displayTitle != t.displayTitle || was->displayArtist != t.displayArtist
                || was->album != t.album || was->addedAt != t.addedAt || was->duration != t.duration) {
                reorder = true;
                placed.insert(id);
            }
            forgetArt(*was);
            rows_.insert(id, std::move(t));
            tracks_->rowChanged(id);
        } else {
            stored_ << id;
            rows_.insert(id, std::move(t));
            reorder = true;
            placed.insert(id);
        }
    }
    // playlists, by playlistId
    QSet<QString> dropLists;
    for (const auto& v : lists["remove"].toArray()) dropLists.insert(v.toString());
    const QJsonArray upLists = lists["upsert"].toArray();
    if (!dropLists.isEmpty()) {
        QJsonArray kept;
        for (const auto& v : rawPlaylists_)
            if (!dropLists.contains(v.toObject()["playlistId"].toString())) kept.append(v);
        rawPlaylists_ = kept;
    }
    for (const auto& v : upLists) {
        const QString pid = v.toObject()["playlistId"].toString();
        int at = -1;
        for (int i = 0; i < rawPlaylists_.size(); ++i)
            if (rawPlaylists_[i].toObject()["playlistId"].toString() == pid) { at = i; break; }
        if (at >= 0) rawPlaylists_[at] = v; else rawPlaylists_.append(v);
    }
    if (!dropLists.isEmpty() || !upLists.isEmpty()) rebuildPlaylists();
    emit countsChanged();
    // the delta says where its tracks now stand in the page's order: those rows move, the rest stay.
    // Asking for the whole order again costs 5-15 ms of GUI time a like at 20,000 tracks.
    const QJsonObject ord = d["order"].toObject();
    if (reorder && !queryPending_ && !orderKey_.isEmpty() && ord["view"].toString() == orderKey_) {
        QList<QPair<int, QString>> in;
        QSet<QString> out = drop;
        for (const auto& v : ord["at"].toArray()) {
            const QJsonArray pair = v.toArray();
            const QString id = pair[0].toString();
            const int at = pair[1].toInt(-1);
            if (!placed.contains(id)) continue;
            out.insert(id);
            if (at >= 0) in.append({at, id});
        }
        tracks_->removeIds(out);
        std::sort(in.begin(), in.end());
        for (const auto& [at, id] : in) tracks_->insertAt(at, id);
        if (albumsStale_) rebuildAlbums();
    } else if (reorder) requery();
    else if (albumsStale_) rebuildAlbums();
    checkVideo(touched, false);
}

void LibraryStore::checkVideo(const QStringList& ids, bool all) {
    QStringList moved;
    if (all) {
        QHash<QString, QString> sources;
        for (const auto& t : rows_) {
            const QString key = videoKey(t);
            if (key.size() > 1) sources.insert(t.id, key);
        }
        for (auto it = sources.cbegin(); it != sources.cend(); ++it)
            if (videoSources_.value(it.key()) != it.value()) moved << it.key();
        for (auto it = videoSources_.cbegin(); it != videoSources_.cend(); ++it)
            if (!sources.contains(it.key())) moved << it.key();
        videoSources_ = std::move(sources);
    } else {
        for (const QString& id : ids) {
            const TrackRow* t = row(id);
            const QString key = t ? videoKey(*t) : QString();
            const QString now = key.size() > 1 ? key : QString();
            if (videoSources_.value(id) == now) continue;
            if (now.isEmpty()) videoSources_.remove(id); else videoSources_.insert(id, now);
            moved << id;
        }
    }
    if (!moved.isEmpty()) bumpVideo();
    for (const QString& id : moved) emit videoSourceChanged(id);
}

// ---- the page's rows ----

QVariant LibraryStore::roleValue(const QString& id, int role) const {
    const TrackRow* t = row(id);
    if (!t) return {};
    switch (role) {
    case RId: return t->id;
    case RTitle: return t->displayTitle;
    case RChannel: return t->displayArtist;
    case RDuration: return t->duration;
    case RThumbnail: return artUrl(*t);
    case RDownloaded: return t->downloaded;
    case RDownloading: return downloading_.contains(t->id);
    case RAlbum: return t->album;
    case RAddedAt: return t->addedAt;
    case RChannelId: return t->channelId;
    case RChannelName: return t->channel;
    case RArtists: return QVariant(t->artists);
    case RArtistIds: return QVariant(t->artistIds);
    default: return {};
    }
}

void LibraryStore::rebuildPlaylists() {
    const QString needle = filter_.toLower();
    QVariantList plRows;
    for (const auto& v : rawPlaylists_) {
        const QJsonObject p = v.toObject();
        if (!needle.isEmpty() && !p["title"].toString().toLower().contains(needle)) continue;
        plRows.append(QVariantMap{
            { "playlistId", p["playlistId"].toString() },
            { "title", p["title"].toString() },
            { "thumbnail", p["thumbnail"].toString() },
            { "trackCount", p["trackIds"].toArray().size() },
        });
    }
    playlists_->reset(plRows);
}

// the album cards: the page's tracks grouped by album, in the page's order
void LibraryStore::rebuildAlbums() {
    albumsStale_ = false;
    QStringList order;
    QHash<QString, QPair<const TrackRow*, int>> groups;
    for (const QString& id : tracks_->order()) {
        const TrackRow* r = row(id);
        if (!r || r->album.isEmpty()) continue;
        auto it = groups.find(r->album);
        if (it == groups.end()) { order << r->album; groups.insert(r->album, {r, 1}); }
        else ++it.value().second;
    }
    QVariantList albumRows;
    albumRows.reserve(order.size());
    for (const QString& album : order) {
        const auto& g = groups[album];
        albumRows.append(QVariantMap{
            { "album", album },
            { "artist", g.first->displayArtist },
            { "trackCount", g.second },
            { "art", artUrl(*g.first) },
        });
    }
    albums_->reset(albumRows);
}

// ---- art ----

bool LibraryStore::fileThere(const QString& path) const {
    const auto it = fileThere_.constFind(path);
    if (it != fileThere_.cend()) return it.value();
    const bool there = QFileInfo::exists(path);
    fileThere_.insert(path, there);
    return there;
}

// a changed row is checked on disk again: its art may have just been written or deleted
void LibraryStore::forgetArt(const TrackRow& t) {
    const QString dl = settings_->downloadPath();
    if (dl.isEmpty()) return;
    for (const QString& f : {t.customArtFile, t.albumArtFile})
        if (!f.isEmpty()) fileThere_.remove(dl + QStringLiteral("/albumart/") + f);
    if (!t.thumbnailFile.isEmpty()) fileThere_.remove(dl + QStringLiteral("/thumbs/") + t.thumbnailFile);
}

// art priority: custom > album > thumbnail; a local file that is gone falls to the next
QString LibraryStore::artUrl(const TrackRow& t) const {
    const QString dl = settings_->downloadPath();
    auto local = [this, &dl](const QString& sub, const QString& f) {
        if (dl.isEmpty() || f.isEmpty()) return QString();
        const QString path = dl + QLatin1Char('/') + sub + QLatin1Char('/') + f;
        return fileThere(path) ? QUrl::fromLocalFile(path).toString() : QString();
    };
    QString url = local(QStringLiteral("albumart"), t.customArtFile);
    if (url.isEmpty()) url = local(QStringLiteral("albumart"), t.albumArtFile);
    if (url.isEmpty()) url = t.albumArt;
    if (url.isEmpty()) url = local(QStringLiteral("thumbs"), t.thumbnailFile);
    return url.isEmpty() ? t.thumbnail : url;
}

QStringList LibraryStore::artUrls() const {
    QStringList out;
    out.reserve(stored_.size());
    for (const QString& id : stored_)
        if (const TrackRow* t = row(id)) {
            const QString u = artUrl(*t);
            if (!u.isEmpty()) out << u;
        }
    return out;
}

// ---- lookups ----

QVariantMap LibraryStore::toPlayable(const TrackRow& t) const {
    return { { "id", t.id },
             { "title", t.displayTitle },
             { "channel", t.displayArtist },
             { "duration", t.duration },
             { "thumbnail", artUrl(t) },
             { "youtubeId", t.youtubeId },
             { "channelId", t.channelId },
             { "channelName", t.channel },   // the uploader, where channel is the tag artist
             { "artists", QVariant(t.artists).toList() },
             { "artistIds", QVariant(t.artistIds).toList() },
             { "downloaded", t.downloaded } };   // extra key; ignored by playQueue
}

QVariantMap LibraryStore::albumOf(const QString& id) const {
    const TrackRow* t = row(id);
    if (!t) return {};
    QVariantMap out;
    if (!t->album.isEmpty()) out["album"] = t->album;
    if (t->albumArt.startsWith(QLatin1String("http"))) out["albumArt"] = t->albumArt;
    return out;
}

QVariantMap LibraryStore::playable(const QString& id) const {
    const TrackRow* t = row(id);
    return t ? toPlayable(*t) : QVariantMap();
}

bool LibraryStore::isInLibrary(const QString& id) const { return rows_.contains(id); }

bool LibraryStore::isDownloaded(const QString& id) const {
    const TrackRow* t = row(id);
    return t && t->downloaded;
}

bool LibraryStore::hasLargeArt(const QString& id) const {
    static const QRegularExpression videoId(QStringLiteral("^[A-Za-z0-9_-]{11}$"));
    const QString dl = settings_->downloadPath();
    return !dl.isEmpty() && videoId.match(id).hasMatch()
        && QFileInfo::exists(dl + QStringLiteral("/thumbs/") + id + QStringLiteral("-large.jpg"));
}

bool LibraryStore::hasPlaylist(const QString& playlistId) const {
    for (const auto& v : rawPlaylists_)
        if (v.toObject()["playlistId"].toString() == playlistId) return true;
    return false;
}

QVariantMap LibraryStore::playlistMeta(const QString& playlistId) const {
    for (const auto& v : rawPlaylists_) {
        const QJsonObject p = v.toObject();
        if (p["playlistId"].toString() == playlistId)
            return { { "title", p["title"].toString() },
                     { "thumbnail", p["thumbnail"].toString() } };
    }
    return {};
}

QVariantList LibraryStore::allPlaylists() const {
    QVariantList out;
    out.reserve(rawPlaylists_.size());
    for (const auto& v : rawPlaylists_) {
        const QJsonObject p = v.toObject();
        out.append(QVariantMap{
            { "playlistId", p["playlistId"].toString() },
            { "title", p["title"].toString() },
            { "trackCount", p["trackIds"].toArray().size() },
        });
    }
    return out;
}

QVariantList LibraryStore::playAllTracks(bool shuffle) const {
    // the tracks as the page lists them: the database's order, and its filter
    QVariantList out;
    out.reserve(tracks_->count());
    for (const QString& id : tracks_->order())
        if (const TrackRow* t = row(id)) out.append(toPlayable(*t));
    if (shuffle) {
        for (int i = int(out.size()) - 1; i > 0; --i)
            out.swapItemsAt(i, QRandomGenerator::global()->bounded(i + 1));
    }
    return out;
}

QVariantList LibraryStore::allTracks() const {
    QVariantList out;
    out.reserve(stored_.size());
    for (const QString& id : stored_)
        if (const TrackRow* t = row(id)) out.append(toPlayable(*t));
    return out;
}

QVariantList LibraryStore::playlistTracks(const QString& playlistId) const {
    QVariantList out;
    for (const auto& pv : rawPlaylists_) {
        const QJsonObject p = pv.toObject();
        if (p["playlistId"].toString() != playlistId) continue;
        const QJsonArray ids = p["trackIds"].toArray();
        out.reserve(ids.size());
        for (const auto& idv : ids)
            if (const TrackRow* t = row(idv.toString())) out.append(toPlayable(*t));
        break;
    }
    return out;
}

QVariantList LibraryStore::albumTracks(const QString& album) const {
    QVariantList out;
    for (const QString& id : stored_)
        if (const TrackRow* t = row(id); t && t->album == album) out.append(toPlayable(*t));
    return out;
}

// ---- a track's video ----

LibraryStore::Video LibraryStore::videoFor(const QString& id) const {
    const TrackRow* t = row(id);
    if (!t) return {};
    if (!t->localVideo.isEmpty() && QFileInfo::exists(t->localVideo))
        return {t->localVideo, true, t->videoOffsetMs};
    const QString dl = settings_->downloadPath();
    if (!dl.isEmpty() && !t->videoFile.isEmpty() && !t->videoFile.contains(QLatin1Char('/'))) {
        const QString path = dl + QStringLiteral("/video/") + t->videoFile;
        if (QFileInfo::exists(path)) return {path, false, 0};
    }
    return {};
}

QString LibraryStore::audioUrlFor(const QString& id) const {
    const TrackRow* t = row(id);
    if (!t) return {};
    const QString dl = settings_->downloadPath();
    if (!t->downloaded || dl.isEmpty() || t->fileName.isEmpty()) return {};
    const QString path = dl + QLatin1Char('/') + t->fileName;
    return QFileInfo::exists(path) ? QUrl::fromLocalFile(path).toString() : QString();
}

QVariantMap LibraryStore::videoInfo(const QString& id) const {
    const TrackRow* t = row(id);
    if (!t) return {};
    const QString dl = settings_->downloadPath();
    return { { "linked", !t->localVideo.isEmpty() },
             { "linkedName", QFileInfo(t->localVideo).fileName() },
             { "linkedAway", !t->localVideo.isEmpty() && !QFileInfo::exists(t->localVideo) },
             { "downloaded", !t->videoFile.isEmpty() && !dl.isEmpty() && QFileInfo::exists(dl + QStringLiteral("/video/") + t->videoFile) },
             { "downloading", videoDownloading_.contains(id) },
             { "offsetMs", t->videoOffsetMs } };
}

void LibraryStore::downloadVideo(const QString& id) {
    if (meloRefuseFromPlugin("Library.downloadVideo")) return;
    if (id.isEmpty() || videoDownloading_.contains(id)) return;
    videoDownloading_.insert(id);
    bumpVideo();
    auto* c = sidecar_->call("library/downloadVideo", {{"videoId", id}, {"maxHeight", videoHeight_},
                                                       {"codecs", QJsonArray::fromStringList(videoCodecs_)}});
    connect(c, &RpcCall::failed, this, [this, id](int, const QString&) {
        if (videoDownloading_.remove(id)) bumpVideo();
    });
}

void LibraryStore::deleteVideoDownload(const QString& id) {
    if (meloRefuseFromPlugin("Library.deleteVideoDownload")) return;
    sidecar_->call("library/removeVideoDownload", {{"videoId", id}});
}

void LibraryStore::setLocalVideo(const QString& id, const QString& path) {
    if (meloRefuseFromPlugin("Library.setLocalVideo")) return;
    auto* c = sidecar_->call("library/setLocalVideo", {{"videoId", id}, {"path", path}});
    connect(c, &RpcCall::finished, this, [this, id](const QJsonValue& r) {
        const QJsonObject o = r.toObject();
        if (!o["ok"].toBool()) emit localVideoFailed(id, o["error"].toString());
    });
    connect(c, &RpcCall::failed, this, [this, id](int, const QString& msg) { emit localVideoFailed(id, msg); });
}

void LibraryStore::clearLocalVideo(const QString& id) {
    if (meloRefuseFromPlugin("Library.clearLocalVideo")) return;
    sidecar_->call("library/clearLocalVideo", {{"videoId", id}});
}

// The copy here changes at once (the picture moves while the sidecar saves);
// no library/changed comes back, so the lists are never rebuilt for a nudge.
void LibraryStore::setVideoOffset(const QString& id, int ms) {
    if (meloRefuseFromPlugin("Library.setVideoOffset")) return;
    auto it = rows_.find(id);
    if (it == rows_.end() || it->localVideo.isEmpty()) return;
    const int v = std::clamp(ms, -600000, 600000);
    if (it->videoOffsetMs == v) return;   // a field losing focus commits what it shows
    it->videoOffsetMs = v;
    sidecar_->call("library/setVideoOffset", {{"videoId", id}, {"ms", v}});
    emit videoOffsetChanged(id, v);
    bumpVideo();
}

// ---- changes, sent to the sidecar; they come back as deltas ----

void LibraryStore::addTrack(const QVariantMap& track, bool download) {
    if (meloRefuseFromPlugin("Library.addTrack")) return;
    const QString id = track["id"].toString();
    if (download && !id.isEmpty()) { downloading_.insert(id); }
    auto* c = sidecar_->call("library/addTrack",
        {{"track", QJsonObject::fromVariantMap(track)}, {"download", download}});
    connect(c, &RpcCall::failed, this, [this, id](int, const QString&) {
        downloading_.remove(id); tracks_->rowChanged(id);
    });
}

void LibraryStore::removeTrack(const QString& id, bool deleteFile) {
    if (meloRefuseFromPlugin("Library.removeTrack")) return;
    sidecar_->call("library/removeTrack", {{"videoId", id}, {"deleteFile", deleteFile}});
}

void LibraryStore::download(const QString& id) {
    if (meloRefuseFromPlugin("Library.download")) return;
    downloading_.insert(id);
    tracks_->rowChanged(id);
    auto* c = sidecar_->call("library/downloadTrack", {{"videoId", id}});
    connect(c, &RpcCall::failed, this, [this, id](int, const QString&) {
        downloading_.remove(id); tracks_->rowChanged(id);
    });
}

void LibraryStore::downloadAll(const QStringList& ids) {
    if (meloRefuseFromPlugin("Library.downloadAll")) return;
    if (ids.isEmpty()) return;
    for (const QString& id : ids) { downloading_.insert(id); tracks_->rowChanged(id); }
    QJsonArray arr;
    for (const QString& id : ids) arr.append(id);
    sidecar_->call("library/downloadAll", {{"trackIds", arr}});
}

void LibraryStore::createPlaylist(const QString& title, const QString& trackId) {
    if (meloRefuseFromPlugin("Library.createPlaylist")) return;
    QJsonObject p{{"title", title}};
    if (!trackId.isEmpty()) p["trackId"] = trackId;
    sidecar_->call("library/createPlaylist", p);
}

void LibraryStore::removePlaylist(const QString& playlistId) {
    if (meloRefuseFromPlugin("Library.removePlaylist")) return;
    sidecar_->call("library/removePlaylist", {{"playlistId", playlistId}});
}

void LibraryStore::renamePlaylist(const QString& playlistId, const QString& title) {
    if (meloRefuseFromPlugin("Library.renamePlaylist")) return;
    sidecar_->call("library/renamePlaylist", {{"playlistId", playlistId}, {"title", title}});
}

void LibraryStore::addTrackToPlaylist(const QString& playlistId, const QVariantMap& track) {
    if (meloRefuseFromPlugin("Library.addTrackToPlaylist")) return;
    sidecar_->call("library/addTrackToPlaylist",
        {{"playlistId", playlistId}, {"track", QJsonObject::fromVariantMap(track)}});
}

void LibraryStore::removeTrackFromPlaylist(const QString& playlistId, const QString& trackId) {
    if (meloRefuseFromPlugin("Library.removeTrackFromPlaylist")) return;
    sidecar_->call("library/removeTrackFromPlaylist",
        {{"playlistId", playlistId}, {"trackId", trackId}});
}
