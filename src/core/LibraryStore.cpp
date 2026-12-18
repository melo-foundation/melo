#include "LibraryStore.h"

#include <QFileInfo>
#include <QJsonDocument>
#include <QRandomGenerator>
#include <QRegularExpression>
#include <QUrl>
#include <algorithm>
#include <utility>

#include "../rpc/SidecarService.h"
#include "../rpc/RpcClient.h"
#include "HeapTrim.h"
#include "SettingsStore.h"
#include "../plugins/PluginJsGuard.h"

static const QStringList kTrackRoles = {
    "trackId", "title", "channel", "duration", "thumbnail",
    "downloaded", "downloading", "album", "addedAt",
    "channelId", "channelName", "artists", "artistIds",
    "source", "pageUrl", "songId", "songSources", "songVideoId", "copyCount", "privateLink", "live"
};
enum TrackRole { RId, RTitle, RChannel, RDuration, RThumbnail, RDownloaded, RDownloading, RAlbum,
                 RAddedAt, RChannelId, RChannelName, RArtists, RArtistIds, RSource, RPageUrl, RSongId,
                 RSongSources, RSongVideoId, RCopyCount, RPrivateLink, RLive };
static const QStringList kPlaylistRoles = {
    "playlistId", "title", "thumbnail", "trackCount", "artSource"
};
static const QStringList kAlbumRoles = {
    "album", "artist", "trackCount", "art", "artSource", "label"
};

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
        const int maxS = maxP - p;
        while (s < maxS && order_[oldN - 1 - s] == ids[newN - 1 - s]) ++s;
        if (p + s == oldN || p + s == newN) {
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

namespace {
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
    const QString shownTitle = t["shownTitle"].toString(), clean = md["cleanTitle"].toString();
    r.ownTitle = clean.isEmpty() ? r.title : clean;
    r.displayTitle = !shownTitle.isEmpty() ? shownTitle : r.ownTitle;
    r.channel = n(t["channel"].toString());
    const QString shownArtist = t["shownArtist"].toString(), artist = md["artist"].toString();
    r.ownArtist = artist.isEmpty() ? r.channel : n(artist);
    r.displayArtist = !shownArtist.isEmpty() ? n(shownArtist) : r.ownArtist;
    r.album = n(md["album"].toString());
    r.shownAlbum = n(t["shownAlbum"].toString());
    r.albumArtist = n(md["albumArtist"].toString());
    r.discNumber = md["discNumber"].toInt();
    r.trackNumber = md["trackNumber"].toInt();
    r.channelId = n(t["channelId"].toString());
    r.youtubeId = t["youtubeId"].toString();
    r.source = n(t["source"].toString());
    r.pageUrl = t["pageUrl"].toString();
    r.privateLink = t["privateLink"].toBool(false);
    r.live = t["live"].toBool(false);
    r.songId = t["songId"].toString();
    r.artists = n.list(t["artists"].toArray());
    r.artistIds = n.list(t["artistIds"].toArray());
    r.songSources = n.list(t["songSources"].toArray());
    r.songStreams = n.list(t["songStreams"].toArray());
    r.songFile = t["songFile"].toBool(false);
    r.songVideoId = t["songVideoId"].toString();
    r.copyCount = t["copyCount"].isDouble() ? t["copyCount"].toInt() : -1;
    r.thumbnail = t["thumbnail"].toString();
    r.thumbnailFile = t["thumbnailFile"].toString();
    r.songThumbnail = t["songThumbnail"].toString();
    r.art = t["art"].toString();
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
        if (l.rows.contains(r.id)) continue;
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

LibraryStore::LibraryStore(SidecarService* sidecar, SettingsStore* settings, QObject* parent)
    : QObject(parent), sidecar_(sidecar), settings_(settings),
      tracks_(new LibraryTrackModel(this)),
      playlists_(new JsonRowModel(kPlaylistRoles, this)),
      albums_(new JsonRowModel(kAlbumRoles, this)) {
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
    connect(sidecar_, &SidecarService::libraryShown, this, [this](const QJsonObject& p) { applyShown(p["rows"].toArray()); });
    connect(sidecar_, &SidecarService::jobDone, this,
            [this](const QString& job, bool ok, const QJsonObject& result) {
        const QString id = result["videoId"].toString();
        if (job.startsWith(QLatin1String("dlv"))) {
            if (videoDownloading_.remove(id)) bumpVideo();
        } else if (!id.isEmpty() && downloading_.remove(id)) tracks_->rowChanged(id);
        if (!ok && job.startsWith(QLatin1String("dlv")) && !id.isEmpty())
            emit videoDownloadFailed(id, result["error"].toString());
        else if (!ok && job.startsWith(QLatin1String("dl")) && !id.isEmpty())
            emit downloadFailed(id, result["error"].toString(), result["copy"].toString());
    });
    connect(settings_, &SettingsStore::changed, this, [this] {
        const QString sig = settings_->downloadPath();
        if (sig == settingsSig_) return;
        settingsSig_ = sig;
        fileThere_.clear();
        tracks_->allChanged();
        rebuildAlbums();
    });

    filterDebounce_.setSingleShot(true);
    filterDebounce_.setInterval(120);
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
    filter_ = f; emit viewChanged();
    filterDebounce_.start();
}

void LibraryStore::setOneRowPerSong(bool on) {
    const bool first = !mergeKnown_;
    mergeKnown_ = true;
    if (on == oneRowPerSong_) return;
    oneRowPerSong_ = on;
    emit oneRowPerSongChanged();
    rebuildPlaylists();
    if (!first && rev_ >= 0) refresh();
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
        if (seq != querySeq_) return;
        queryPending_ = false;
        orderKey_ = key;
        setOrder(ids);
    });
}

void LibraryStore::setOrder(const QStringList& ids) {
    QStringList known;
    known.reserve(ids.size());
    for (const QString& id : ids) if (rows_.contains(id)) known << id;
    tracks_->setOrder(known);
    if (albumsStale_) rebuildAlbums();
}

void LibraryStore::refresh() {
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
            if (seq != querySeq_) l.hasOrder = false;
            swapIn(std::move(l));
        }
        p.reset();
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
    const QList<QJsonArray> waiting = std::exchange(shownWaiting_, {});
    for (const QJsonArray& rows : waiting) applyShownNow(rows);
}

void LibraryStore::applyShown(const QJsonArray& rows) {
    if (refreshing_) shownWaiting_.append(rows);
    else applyShownNow(rows);
}

void LibraryStore::applyShownNow(const QJsonArray& rows) {
    Names n{names_};
    for (const auto& v : rows) {
        const QJsonObject o = v.toObject();
        const QString id = o["id"].toString();
        const auto it = rows_.find(id);
        if (it == rows_.end()) continue;
        if (const QString s = o["shownTitle"].toString(); !s.isEmpty()) it->displayTitle = s;
        if (const QString s = o["shownArtist"].toString(); !s.isEmpty()) it->displayArtist = n(s);
        const QString album = n(o["shownAlbum"].toString());
        if (album != it->shownAlbum && !it->album.isEmpty()) albumsStale_ = true;
        it->shownAlbum = album;
        tracks_->rowChanged(id);
    }
    if (albumsStale_) rebuildAlbums();
}

void LibraryStore::applyDelta(const QJsonObject& d) {
    const qint64 rev = d["rev"].toInteger(-1);
    if (refreshing_ || (rev_ >= 0 && rev <= rev_)) return;
    if (rev_ < 0 || rev != rev_ + 1) { refresh(); return; }
    rev_ = rev;
    const QJsonObject tracks = d["tracks"].toObject(), lists = d["playlists"].toObject();
    QStringList touched;
    bool reorder = false;
    QSet<QString> drop, placed;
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
    const QJsonObject ord = d["order"].toObject();
    const bool placesHold = !queryPending_ && !orderKey_.isEmpty() && ord["view"].toString() == orderKey_;
    QHash<QString, int> places;
    if (placesHold)
        for (const auto& v : ord["at"].toArray()) {
            const QJsonArray pair = v.toArray();
            places.insert(pair[0].toString(), pair[1].toInt(-1));
        }
    bool songsMoved = false;
    Names n{names_};
    for (const auto& v : tracks["upsert"].toArray()) {
        TrackRow t = rowOf(v.toObject(), n);
        const QString id = t.id;
        touched << id;
        if (!t.album.isEmpty()) albumsStale_ = true;
        if (const TrackRow* was = row(id)) {
            if (!was->album.isEmpty()) albumsStale_ = true;
            const bool title = was->displayTitle != t.displayTitle, artist = was->displayArtist != t.displayArtist;
            const bool album = was->album != t.album || was->shownAlbum != t.shownAlbum;
            const bool added = was->addedAt != t.addedAt, duration = was->duration != t.duration;
            const bool sortReads = (sortKey_ == QLatin1String("title") && title)
                || (sortKey_ == QLatin1String("channel") && artist)
                || (sortKey_ == QLatin1String("addedAt") && added) || (sortKey_ == QLatin1String("duration") && duration);
            const bool searchReads = !filter_.isEmpty() && (title || artist || album);
            const auto it = places.constFind(id);
            const int now = tracks_->rowOf(id);
            const bool onPage = it != places.cend() && (*it >= 0) != (now >= 0);
            const bool elsewhere = (title || artist || album || added || duration) && it != places.cend() && *it >= 0 && *it != now;
            const bool unplaced = it == places.cend() && (sortReads || searchReads);
            if (onPage || elsewhere || unplaced) {
                reorder = true;
                placed.insert(id);
            }
            if (was->songId != t.songId) { songsMoved = true; reorder = true; }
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
    if (!dropLists.isEmpty() || !upLists.isEmpty() || (oneRowPerSong_ && (songsMoved || !drop.isEmpty()))) rebuildPlaylists();
    emit countsChanged();
    if (reorder && placesHold && placed.size() <= 200) {
        QList<QPair<int, QString>> in;
        QSet<QString> out = drop;
        for (auto it = places.cbegin(); it != places.cend(); ++it) {
            if (!placed.contains(it.key())) continue;
            out.insert(it.key());
            if (it.value() >= 0) in.append({it.value(), it.key()});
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
    case RAlbum: return t->shownAlbum.isEmpty() ? t->album : t->shownAlbum;
    case RAddedAt: return t->addedAt;
    case RChannelId: return t->channelId;
    case RChannelName: return t->channel;
    case RArtists: return QVariant(t->artists);
    case RArtistIds: return QVariant(t->artistIds);
    case RSource: return t->source;
    case RPageUrl: return t->pageUrl;
    case RSongId: return t->songId;
    case RSongSources: return QVariant(t->songSources);
    case RSongVideoId: return t->songVideoId;
    case RCopyCount: return t->copyCount >= 0 ? QVariant(t->copyCount) : QVariant();
    case RPrivateLink: return t->privateLink;
    case RLive: return t->live;
    default: return {};
    }
}

QJsonArray LibraryStore::shownEntries(const QJsonArray& ids) const {
    if (!oneRowPerSong_) return ids;
    QHash<QString, QString> shownBy;
    QJsonArray out;
    for (const auto& v : ids) {
        const TrackRow* t = row(v.toString());
        if (t) {
            const auto it = shownBy.constFind(songOf(*t));
            if (it == shownBy.cend()) shownBy.insert(songOf(*t), t->id);
            else if (*it != t->id) continue;
        }
        out.append(v);
    }
    return out;
}

int LibraryStore::entryCount(const QJsonArray& ids) const {
    return int(shownEntries(ids).size());
}

namespace {
bool isFoldedMark(char16_t c) {
    return (c >= 0x0300 && c <= 0x036f) || (c >= 0x0483 && c <= 0x0489) || (c >= 0x0591 && c <= 0x05c7 && c != 0x05be
            && c != 0x05c0 && c != 0x05c3 && c != 0x05c6) || (c >= 0x0610 && c <= 0x061a) || (c >= 0x064b && c <= 0x065f)
        || c == 0x0670;
}
bool isWordish(QChar c) { return !c.isSpace() && c != u'\'' && c != u'#'; }

QString foldName(const QString& text) {
    QString s;
    if (std::all_of(text.begin(), text.end(), [](QChar c) { return c.unicode() < 0x80; })) s = text.toLower();
    else {
        const QString d = text.normalized(QString::NormalizationForm_KC).toLower().normalized(QString::NormalizationForm_D);
        s.reserve(d.size());
        for (QChar c : d) if (!isFoldedMark(c.unicode())) s += c;
        s = s.normalized(QString::NormalizationForm_C);
        static const QHash<QChar, QString> letters{
            {u'ø', QStringLiteral("o")}, {u'ł', QStringLiteral("l")}, {u'đ', QStringLiteral("d")},
            {u'ß', QStringLiteral("ss")}, {u'æ', QStringLiteral("ae")}, {u'œ', QStringLiteral("oe")},
            {u'ς', QStringLiteral("σ")}, {u'\u2018', QStringLiteral("'")}, {u'\u2019', QStringLiteral("'")},
            {u'\u02bc', QStringLiteral("'")}};
        static const QHash<QChar, QChar> smallKana{{u'ぁ', u'あ'}, {u'ぃ', u'い'}, {u'ぅ', u'う'}, {u'ぇ', u'え'},
                                                   {u'ぉ', u'お'}, {u'ゎ', u'わ'}, {u'ァ', u'ア'}, {u'ィ', u'イ'},
                                                   {u'ゥ', u'ウ'}, {u'ェ', u'エ'}, {u'ォ', u'オ'}, {u'ヮ', u'ワ'},
                                                   {u'ヵ', u'カ'}, {u'ヶ', u'ケ'}};
        static const QHash<QChar, QChar> vu{{u'ァ', u'バ'}, {u'ィ', u'ビ'}, {u'ゥ', u'ブ'}, {u'ェ', u'ベ'}, {u'ォ', u'ボ'}};
        QString t;
        t.reserve(s.size());
        for (qsizetype i = 0; i < s.size(); ++i) {
            QChar c = s[i];
            if (auto l = letters.constFind(c); l != letters.cend()) { t += *l; continue; }
            if (c == u'ゔ' || c == u'ヴ') {
                const QChar v = i + 1 < s.size() && c == u'ヴ' ? vu.value(s[i + 1]) : QChar();
                if (!v.isNull()) ++i;
                c = v.isNull() ? QChar(u'ブ') : v;
            }
            c = smallKana.value(c, c);
            if (c.unicode() >= 0x30a1 && c.unicode() <= 0x30f6) c = QChar(c.unicode() - 0x60);
            t += c;
        }
        s = std::move(t);
    }
    for (QChar& c : s)
        if (c.isSpace() || (c.isPunct() && c != u'#' && c != u'\'')) c = u' ';
    QString out;
    out.reserve(s.size());
    for (qsizetype i = 0; i < s.size(); ++i) {
        const QChar c = s[i];
        bool space = c == u' ';
        if (c == u'#' || c == u'\'') {
            qsizetype a = i, b = i;
            while (a > 0 && (s[a - 1] == u'#' || s[a - 1] == u'\'')) --a;
            while (b + 1 < s.size() && (s[b + 1] == u'#' || s[b + 1] == u'\'')) ++b;
            space = !(a > 0 && isWordish(s[a - 1])) && !(b + 1 < s.size() && isWordish(s[b + 1]));
        }
        if (!space) out += c;
        else if (!out.isEmpty() && !out.endsWith(u' ')) out += u' ';
    }
    if (out.endsWith(u' ')) out.chop(1);
    return out;
}

bool looseHas(const QString& title, const QString& needle, const QString& joinedNeedle) {
    const QString hay = foldName(title);
    return hay.contains(needle) || QString(hay).remove(u' ').contains(joinedNeedle);
}
}

QString LibraryStore::playlistCover(const QJsonObject& p) const {
    const QString thumb = p["thumbnail"].toString();
    if (!thumb.startsWith(QLatin1String("file:")) || fileThere(QUrl(thumb).toLocalFile())) return thumb;
    for (const auto& id : p["trackIds"].toArray())
        if (const TrackRow* t = row(id.toString())) return artUrl(*t);
    return QString();
}

void LibraryStore::rebuildPlaylists() {
    const QString needle = foldName(filter_);
    const QString joinedNeedle = QString(needle).remove(u' ');
    QVariantList plRows;
    for (const auto& v : rawPlaylists_) {
        const QJsonObject p = v.toObject();
        if (!needle.isEmpty() && !looseHas(p["title"].toString(), needle, joinedNeedle)) continue;
        const QString thumb = playlistCover(p);
        QString artSource;
        for (const auto& id : thumb.isEmpty() ? QJsonArray{} : p["trackIds"].toArray()) {
            const TrackRow* t = row(id.toString());
            if (!t || (t->thumbnail != thumb && artUrl(*t) != thumb)) continue;
            if (t->source != QLatin1String("youtube")) artSource = t->source;
            break;
        }
        plRows.append(QVariantMap{
            { "playlistId", p["playlistId"].toString() },
            { "title", p["title"].toString() },
            { "thumbnail", thumb },
            { "trackCount", entryCount(p["trackIds"].toArray()) },
            { "artSource", artSource },
        });
    }
    playlists_->reset(plRows);
}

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
            { "label", g.first->shownAlbum.isEmpty() ? album : g.first->shownAlbum },
            { "artist", g.first->displayArtist },
            { "trackCount", g.second },
            { "art", artUrl(*g.first) },
            { "artSource", g.first->source },
        });
    }
    albums_->reset(albumRows);
}

bool LibraryStore::fileThere(const QString& path) const {
    const auto it = fileThere_.constFind(path);
    if (it != fileThere_.cend()) return it.value();
    const bool there = QFileInfo::exists(path);
    fileThere_.insert(path, there);
    return there;
}

void LibraryStore::forgetArt(const TrackRow& t) {
    const QString dl = settings_->downloadPath();
    if (dl.isEmpty()) return;
    for (const QString& f : {t.customArtFile, t.albumArtFile})
        if (!f.isEmpty()) fileThere_.remove(dl + QStringLiteral("/albumart/") + f);
    if (!t.thumbnailFile.isEmpty()) fileThere_.remove(dl + QStringLiteral("/thumbs/") + t.thumbnailFile);
    if (t.art.startsWith(QLatin1String("file:"))) fileThere_.remove(QUrl(t.art).toLocalFile());
}

QString LibraryStore::artUrl(const TrackRow& t) const {
    if (!t.art.isEmpty() && (!t.art.startsWith(QLatin1String("file:")) || fileThere(QUrl(t.art).toLocalFile())))
        return t.art;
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
    if (url.isEmpty()) url = t.thumbnail;
    return url.isEmpty() ? t.songThumbnail : url;
}

QString LibraryStore::artOf(const QString& id) const {
    const TrackRow* t = id.isEmpty() ? nullptr : row(id);
    return t ? artUrl(*t) : QString();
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

QVariantMap LibraryStore::toPlayable(const TrackRow& t) const {
    QVariantMap m{ { "id", t.id },
                  { "title", t.ownTitle },
                  { "channel", t.ownArtist },
                  { "duration", t.duration },
                  { "thumbnail", artUrl(t) },
                  { "source", t.source },
                  { "pageUrl", t.pageUrl },
                  { "songId", t.songId },
                  { "youtubeId", t.youtubeId },
                  { "channelId", t.channelId },
                  { "channelName", t.channel },
                  { "artists", QVariant(t.artists).toList() },
                  { "artistIds", QVariant(t.artistIds).toList() },
                  { "downloaded", t.downloaded } };
    if (!t.songSources.isEmpty()) m.insert(QStringLiteral("songSources"), QVariant(t.songSources).toList());
    if (!t.songVideoId.isEmpty()) m.insert(QStringLiteral("songVideoId"), t.songVideoId);
    if (t.copyCount >= 0) m.insert(QStringLiteral("copyCount"), t.copyCount);
    if (t.privateLink) m.insert(QStringLiteral("privateLink"), true);
    if (t.live) m.insert(QStringLiteral("live"), true);
    if (t.songFile) m.insert(QStringLiteral("songFile"), true);
    if (t.displayTitle != t.ownTitle) m.insert(QStringLiteral("shownTitle"), t.displayTitle);
    if (t.displayArtist != t.ownArtist) m.insert(QStringLiteral("shownArtist"), t.displayArtist);
    return m;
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

QString LibraryStore::songIdOf(const QString& id) const {
    const TrackRow* r = row(id);
    return r ? r->songId : QString();
}

bool LibraryStore::isDownloaded(const QString& id) const {
    const TrackRow* t = row(id);
    return t && t->downloaded;
}

QString LibraryStore::sourceOf(const QString& id) const {
    const TrackRow* t = row(id);
    return t ? t->source : QString();
}

QStringList LibraryStore::songStreams(const QString& id) const {
    const TrackRow* t = row(id);
    if (!t) return {};
    return t->songStreams.isEmpty() ? t->songSources : t->songStreams;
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
                     { "thumbnail", playlistCover(p) } };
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
            { "trackCount", entryCount(p["trackIds"].toArray()) },
        });
    }
    return out;
}

QVariantList LibraryStore::playAllTracks(bool shuffle) const {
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
        const QJsonArray ids = shownEntries(p["trackIds"].toArray());
        out.reserve(ids.size());
        for (const auto& idv : ids)
            if (const TrackRow* t = row(idv.toString())) out.append(toPlayable(*t));
        break;
    }
    return out;
}

QVariantList LibraryStore::albumTracks(const QString& album) const {
    std::vector<const TrackRow*> card;
    QSet<QString> songs;
    for (const QString& id : stored_) {
        const TrackRow* t = row(id);
        if (!t || t->album != album) continue;
        if (oneRowPerSong_) {
            if (songs.contains(songOf(*t))) continue;
            songs.insert(songOf(*t));
        }
        card.push_back(t);
    }
    QVariantList out;
    QHash<QString, QStringList> songTracks;
    if (oneRowPerSong_)
        for (const QString& id : stored_)
            if (const TrackRow* t = row(id)) songTracks[songOf(*t)] << t->id;
    const auto placeIn = [&](const TrackRow* t, const QStringList& ids) {
        int at = -1;
        for (const QString& id : oneRowPerSong_ ? songTracks.value(songOf(*t)) : QStringList{t->id})
            if (const int i = int(ids.indexOf(id)); i >= 0 && (at < 0 || i < at)) at = i;
        return at;
    };
    const auto savedAlbum = [this, &placeIn](const std::vector<const TrackRow*>& rows, QHash<const TrackRow*, int>* order) {
        for (const auto& pv : rawPlaylists_) {
            const QJsonObject p = pv.toObject();
            const QString pid = p["playlistId"].toString();
            if (!pid.startsWith(QLatin1String("OLAK5uy_"))) continue;
            QStringList ids;
            for (const auto& v : p["trackIds"].toArray()) ids << v.toString();
            QHash<const TrackRow*, int> at;
            for (const TrackRow* t : rows) at[t] = placeIn(t, ids);
            if (std::all_of(rows.cbegin(), rows.cend(), [&at](const TrackRow* t) { return at[t] >= 0; })) {
                *order = std::move(at);
                return pid;
            }
        }
        return QString();
    };
    const auto append = [&out, this](const TrackRow* t, const QString& key, int index) {
        QVariantMap m = toPlayable(*t);
        if (!key.isEmpty()) {
            m["albumKey"] = key;
            m["albumIndex"] = index;
        }
        out.append(m);
    };
    QHash<const TrackRow*, int> order;
    if (const QString pid = card.empty() ? QString() : savedAlbum(card, &order); !pid.isEmpty()) {
        std::stable_sort(card.begin(), card.end(), [&order](const TrackRow* a, const TrackRow* b) { return order[a] < order[b]; });
        for (const TrackRow* t : card) append(t, QStringLiteral("ytm:") + pid, order[t]);
        return out;
    }
    QStringList artists;
    QHash<QString, std::vector<const TrackRow*>> groups;
    for (const TrackRow* t : card) {
        const QString artist = !t->albumArtist.isEmpty() ? t->albumArtist
                             : !t->artists.isEmpty() ? t->artists.first() : t->displayArtist;
        auto it = groups.find(artist);
        if (it == groups.end()) { artists << artist; it = groups.insert(artist, {}); }
        it->push_back(t);
    }
    for (const QString& artist : artists) {
        std::vector<const TrackRow*>& g = groups[artist];
        const auto disc = [](const TrackRow* t) { return std::max(t->discNumber, 1); };
        const auto before = [&disc](const TrackRow* a, const TrackRow* b) {
            return disc(a) != disc(b) ? disc(a) < disc(b) : a->trackNumber < b->trackNumber;
        };
        bool run = std::all_of(g.cbegin(), g.cend(), [](const TrackRow* t) { return t->trackNumber > 0; });
        if (run) std::stable_sort(g.begin(), g.end(), before);
        for (size_t i = 1; run && i < g.size(); ++i)
            run = before(g[i - 1], g[i]);
        int index = 0;
        for (size_t i = 0; i < g.size(); ++i) {
            if (run && i > 0) {
                const TrackRow *a = g[i - 1], *b = g[i];
                const bool next = disc(a) == disc(b) ? b->trackNumber == a->trackNumber + 1
                                                     : disc(b) == disc(a) + 1 && b->trackNumber == 1;
                index += next ? 1 : 2;
            }
            append(g[i], run ? QStringLiteral("album:") + album + QLatin1Char('\n') + artist : QString(), index);
        }
    }
    return out;
}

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

void LibraryStore::setVideoOffset(const QString& id, int ms) {
    if (meloRefuseFromPlugin("Library.setVideoOffset")) return;
    auto it = rows_.find(id);
    if (it == rows_.end() || it->localVideo.isEmpty()) return;
    const int v = std::clamp(ms, -600000, 600000);
    if (it->videoOffsetMs == v) return;
    const int previous = std::exchange(it->videoOffsetMs, v);
    sidecar_->call("library/setVideoOffset", {{"videoId", id}, {"ms", v}});
    emit videoOffsetChanged(id, v, previous);
    bumpVideo();
}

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

void LibraryStore::removeSong(const QString& id, bool deleteFile) {
    if (meloRefuseFromPlugin("Library.removeSong")) return;
    sidecar_->call("library/removeTrack", {{"videoId", id}, {"deleteFile", deleteFile}, {"song", true}});
}

QVariantMap LibraryStore::filesOf(const QString& id) const {
    const TrackRow* me = row(id);
    int audio = 0, video = 0;
    const QString dl = settings_->downloadPath();
    const auto count = [&](const TrackRow& t) {
        if (!audioUrlFor(t.id).isEmpty()) ++audio;
        if (!dl.isEmpty() && !t.videoFile.isEmpty() && QFileInfo::exists(dl + QStringLiteral("/video/") + t.videoFile)) ++video;
    };
    if (me && !oneRowPerSong_) count(*me);
    else if (me)
        for (const auto& t : rows_) if (songOf(t) == songOf(*me)) count(t);
    return {{"audio", audio}, {"video", video}};
}

void LibraryStore::download(const QString& id, const QString& copy) {
    if (meloRefuseFromPlugin("Library.download")) return;
    const bool underWay = downloading_.contains(id);
    downloading_.insert(id);
    tracks_->rowChanged(id);
    QJsonObject p{{"videoId", id}};
    if (!copy.isEmpty()) p["copy"] = copy;
    auto* c = sidecar_->call("library/downloadTrack", p);
    connect(c, &RpcCall::failed, this, [this, id, copy, underWay](int, const QString& m) {
        if (!underWay && downloading_.remove(id)) tracks_->rowChanged(id);
        emit downloadFailed(id, m, copy);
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
    auto* c = sidecar_->call("library/createPlaylist", p);
    connect(c, &RpcCall::failed, this, [this, title, trackId](int, const QString& m) {
        emit playlistFailed(QStringLiteral("create"), {{"title", title}, {"trackId", trackId}}, m);
    });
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
    auto* c = sidecar_->call("library/addTrackToPlaylist",
        {{"playlistId", playlistId}, {"track", QJsonObject::fromVariantMap(track)}});
    connect(c, &RpcCall::failed, this, [this, playlistId, track](int, const QString& m) {
        emit playlistFailed(QStringLiteral("add"), {{"playlistId", playlistId}, {"track", track}}, m);
    });
}

void LibraryStore::removeTrackFromPlaylist(const QString& playlistId, const QString& trackId) {
    if (meloRefuseFromPlugin("Library.removeTrackFromPlaylist")) return;
    const TrackRow* me = row(trackId);
    QStringList ids{trackId};
    if (oneRowPerSong_ && me)
        for (const auto& pv : rawPlaylists_) {
            const QJsonObject p = pv.toObject();
            if (p["playlistId"].toString() != playlistId) continue;
            for (const auto& v : p["trackIds"].toArray())
                if (const TrackRow* t = row(v.toString()); t && t->id != trackId && songOf(*t) == songOf(*me)) ids << t->id;
            break;
        }
    for (const QString& id : ids)
        sidecar_->call("library/removeTrackFromPlaylist", {{"playlistId", playlistId}, {"trackId", id}});
}
