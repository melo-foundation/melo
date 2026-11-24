#include "LibraryStore.h"

#include <QFileInfo>
#include <QJsonDocument>
#include <QRandomGenerator>
#include <QRegularExpression>
#include <QUrl>
#include <algorithm>

#include "../rpc/SidecarService.h"
#include "../rpc/RpcClient.h"
#include "SettingsStore.h"
#include "../plugins/PluginJsGuard.h"

static const QStringList kTrackRoles = {
    "trackId", "title", "channel", "duration", "thumbnail",
    "downloaded", "downloading", "album", "addedAt",
    "channelId", "channelName", "artists", "artistIds"
};
static const QStringList kPlaylistRoles = {
    "playlistId", "title", "thumbnail", "trackCount"
};
static const QStringList kAlbumRoles = {
    "album", "artist", "trackCount", "art"
};

LibraryStore::LibraryStore(SidecarService* sidecar, SettingsStore* settings, QObject* parent)
    : QObject(parent), sidecar_(sidecar), settings_(settings),
      tracks_(new JsonRowModel(kTrackRoles, this)),
      playlists_(new JsonRowModel(kPlaylistRoles, this)),
      albums_(new JsonRowModel(kAlbumRoles, this)) {
    // a sort reorders the album cards; moving them keeps every card built
    albums_->setKeepRowsOnReorder(true);
    connect(sidecar_, &SidecarService::readyChanged, this, [this] { refresh(); });
    connect(sidecar_, &SidecarService::libraryChanged, this, [this] { refresh(); });
    connect(sidecar_, &SidecarService::libraryDelta, this, &LibraryStore::applyDelta);
    connect(sidecar_, &SidecarService::jobDone, this,
            [this](const QString& job, bool ok, const QJsonObject& result) {
        const QString id = result["videoId"].toString();
        if (job.startsWith(QLatin1String("dlv"))) {
            if (videoDownloading_.remove(id)) bumpVideo();
        } else if (!id.isEmpty() && downloading_.remove(id)) rebuild();
        if (!ok && job.startsWith(QLatin1String("dlv")) && !id.isEmpty())
            emit videoDownloadFailed(id, result["error"].toString());
        else if (!ok && job.startsWith(QLatin1String("dl")) && !id.isEmpty())
            emit downloadFailed(id, result["error"].toString());
    });
    // Art URLs depend on downloadPath/artPriority — but rebuild() RESETS the
    // models (ListView scroll jumps to top), and SettingsStore::changed fires
    // for EVERY setting write (window position saves on drag, sliders...).
    // Only rebuild when the settings the library actually renders changed.
    connect(settings_, &SettingsStore::changed, this, [this] {
        const QString sig = settings_->downloadPath() + QLatin1Char('|')
                            + settings_->uiGet("artPriority", "album").toString();
        if (sig == settingsSig_) return;
        settingsSig_ = sig;
        rebuild();
    });

    filterDebounce_.setSingleShot(true);
    filterDebounce_.setInterval(120);
    connect(&filterDebounce_, &QTimer::timeout, this, &LibraryStore::rebuild);
}

int LibraryStore::downloadedCount() const {
    int n = 0;
    for (const auto& v : rawTracks_)
        if (v.toObject()["downloaded"].toBool()) ++n;
    return n;
}

void LibraryStore::setSortKey(const QString& k) {
    if (k == sortKey_) return;
    sortKey_ = k; emit viewChanged(); rebuild();
}
void LibraryStore::setSortAsc(bool v) {
    if (v == sortAsc_) return;
    sortAsc_ = v; emit viewChanged(); rebuild();
}
void LibraryStore::setSort(const QString& k, bool asc) {
    if (k == sortKey_ && asc == sortAsc_) return;
    sortKey_ = k; sortAsc_ = asc; emit viewChanged(); rebuild();
}
void LibraryStore::setFilter(const QString& f) {
    if (f == filter_) return;
    // viewChanged NOW (the text field is showing what was typed); the list
    // catches up when the typing pauses. Sorting is immediate — that is one
    // click, not a stream.
    filter_ = f; emit viewChanged();
    filterDebounce_.start();
}

void LibraryStore::refresh() {
    // deltas that arrive before the reply are in it
    refreshing_ = true;
    auto* c = sidecar_->call("library/get");
    connect(c, &RpcCall::finished, this, [this](const QJsonValue& r) {
        refreshing_ = false;
        applyLibrary(r.toObject());
    });
    connect(c, &RpcCall::failed, this, [this](int, const QString&) { refreshing_ = false; });
}

void LibraryStore::reindex() {
    trackIndex_.clear();
    trackIndex_.reserve(rawTracks_.size());
    // first wins; QHash::tryEmplace would need Qt 6.9
    for (int i = 0; i < rawTracks_.size(); ++i) {
        const QString id = rawTracks_[i].toObject()["id"].toString();
        if (!trackIndex_.contains(id)) trackIndex_.insert(id, i);
    }
}

void LibraryStore::applyDelta(const QJsonObject& d) {
    const qint64 rev = d["rev"].toInteger(-1);
    if (refreshing_ || (rev_ >= 0 && rev <= rev_)) return;   // in the read on its way, or already held
    if (rev_ < 0 || rev != rev_ + 1) { refresh(); return; }  // one was missed
    rev_ = rev;
    const QJsonObject tracks = d["tracks"].toObject(), lists = d["playlists"].toObject();
    // tracks: removed ones leave, known ones are replaced in place, new ones go to the end
    const QJsonArray gone = tracks["remove"].toArray();
    if (!gone.isEmpty()) {
        QSet<QString> drop;
        for (const auto& v : gone) drop.insert(v.toString());
        QJsonArray kept;
        for (const auto& v : rawTracks_)
            if (!drop.contains(v.toObject()["id"].toString())) kept.append(v);
        rawTracks_ = kept;
        reindex();
    }
    for (const auto& v : tracks["upsert"].toArray()) {
        const QString id = v.toObject()["id"].toString();
        const int i = trackAt(id);
        if (i >= 0) rawTracks_[i] = v;
        else { trackIndex_.insert(id, int(rawTracks_.size())); rawTracks_.append(v); }
    }
    // playlists, by playlistId, the same way
    QSet<QString> dropLists;
    for (const auto& v : lists["remove"].toArray()) dropLists.insert(v.toString());
    if (!dropLists.isEmpty()) {
        QJsonArray kept;
        for (const auto& v : rawPlaylists_)
            if (!dropLists.contains(v.toObject()["playlistId"].toString())) kept.append(v);
        rawPlaylists_ = kept;
    }
    for (const auto& v : lists["upsert"].toArray()) {
        const QString pid = v.toObject()["playlistId"].toString();
        int at = -1;
        for (int i = 0; i < rawPlaylists_.size(); ++i)
            if (rawPlaylists_[i].toObject()["playlistId"].toString() == pid) { at = i; break; }
        if (at >= 0) rawPlaylists_[at] = v; else rawPlaylists_.append(v);
    }
    changed();
}

void LibraryStore::applyLibrary(const QJsonObject& o) {
    rawTracks_ = o["tracks"].toArray();
    rawPlaylists_ = o["playlists"].toArray();
    rev_ = o["rev"].toInteger(-1);
    reindex();
    changed();
}

void LibraryStore::changed() {
    emit countsChanged();
    rebuild();
    QHash<QString, QString> sources;
    for (const auto& v : rawTracks_) {
        const QJsonObject t = v.toObject();
        const QString key = t["localVideo"].toString() + QLatin1Char('|') + t["videoFile"].toString();
        if (key.size() > 1) sources.insert(t["id"].toString(), key);
    }
    QStringList moved;
    for (auto it = sources.cbegin(); it != sources.cend(); ++it)
        if (videoSources_.value(it.key()) != it.value()) moved << it.key();
    for (auto it = videoSources_.cbegin(); it != videoSources_.cend(); ++it)
        if (!sources.contains(it.key())) moved << it.key();
    videoSources_ = std::move(sources);
    if (!moved.isEmpty()) bumpVideo();
    for (const QString& id : moved) emit videoSourceChanged(id);
}

LibraryStore::Video LibraryStore::videoFor(const QString& id) const {
    const int i = trackAt(id);
    if (i < 0) return {};
    const QJsonObject t = rawTracks_[i].toObject();
    const QString mine = t["localVideo"].toString();
    if (!mine.isEmpty() && QFileInfo::exists(mine))
        return {mine, true, t["videoOffsetMs"].toInt()};
    const QString dl = settings_->downloadPath(), f = t["videoFile"].toString();
    if (!dl.isEmpty() && !f.isEmpty() && !f.contains(QLatin1Char('/'))) {
        const QString path = dl + QStringLiteral("/video/") + f;
        if (QFileInfo::exists(path)) return {path, false, 0};
    }
    return {};
}

QString LibraryStore::audioUrlFor(const QString& id) const {
    const int i = trackAt(id);
    if (i < 0) return {};
    const QJsonObject t = rawTracks_[i].toObject();
    const QString dl = settings_->downloadPath(), f = t["fileName"].toString();
    if (!t["downloaded"].toBool() || dl.isEmpty() || f.isEmpty()) return {};
    const QString path = dl + QLatin1Char('/') + f;
    return QFileInfo::exists(path) ? QUrl::fromLocalFile(path).toString() : QString();
}

QVariantMap LibraryStore::videoInfo(const QString& id) const {
    const int i = trackAt(id);
    if (i < 0) return {};
    const QJsonObject t = rawTracks_[i].toObject();
    const QString mine = t["localVideo"].toString();
    const QString dl = settings_->downloadPath(), f = t["videoFile"].toString();
    return { { "linked", !mine.isEmpty() },
             { "linkedName", QFileInfo(mine).fileName() },
             { "linkedAway", !mine.isEmpty() && !QFileInfo::exists(mine) },
             { "downloaded", !f.isEmpty() && !dl.isEmpty() && QFileInfo::exists(dl + QStringLiteral("/video/") + f) },
             { "downloading", videoDownloading_.contains(id) },
             { "offsetMs", t["videoOffsetMs"].toInt() } };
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
    const int i = trackAt(id);
    if (i < 0) return;
    QJsonObject t = rawTracks_[i].toObject();
    if (t["localVideo"].toString().isEmpty()) return;
    const int v = std::clamp(ms, -600000, 600000);
    if (t["videoOffsetMs"].toInt() == v) return;   // a field losing focus commits what it shows
    if (v) t["videoOffsetMs"] = v; else t.remove("videoOffsetMs");
    rawTracks_[i] = t;
    sidecar_->call("library/setVideoOffset", {{"videoId", id}, {"ms", v}});
    emit videoOffsetChanged(id, v);
    bumpVideo();
}

QString LibraryStore::displayTitle(const QJsonObject& t) {
    const QString clean = t["metadata"].toObject()["cleanTitle"].toString();
    return clean.isEmpty() ? t["title"].toString() : clean;
}

QString LibraryStore::displayArtist(const QJsonObject& t) {
    const QString artist = t["metadata"].toObject()["artist"].toString();
    return artist.isEmpty() ? t["channel"].toString() : artist;
}

// art priority: custom > album > thumbnail; a local file that is gone falls to the next
QString LibraryStore::artUrl(const QJsonObject& t) const {
    const QString dl = settings_->downloadPath();
    const QJsonObject md = t["metadata"].toObject();
    auto local = [&dl](const QString& sub, const QString& f) {
        if (dl.isEmpty() || f.isEmpty()) return QString();
        const QString path = dl + "/" + sub + "/" + f;
        return QFileInfo::exists(path) ? QUrl::fromLocalFile(path).toString() : QString();
    };
    QString url = local("albumart", md["customArtFile"].toString());
    if (url.isEmpty()) url = local("albumart", md["albumArtFile"].toString());
    if (url.isEmpty()) url = md["albumArt"].toString();
    if (url.isEmpty()) url = local("thumbs", t["thumbnailFile"].toString());
    return url.isEmpty() ? t["thumbnail"].toString() : url;
}

QVariantMap LibraryStore::toPlayable(const QJsonObject& t) const {
    return { { "id", t["id"].toString() },
             { "title", displayTitle(t) },
             { "channel", displayArtist(t) },
             { "duration", t["duration"].toDouble() },
             { "thumbnail", artUrl(t) },
             { "youtubeId", t["youtubeId"].toString() },
             { "channelId", t["channelId"].toString() },
             { "channelName", t["channel"].toString() },   // the uploader, where channel is the tag artist
             { "artists", t["artists"].toArray().toVariantList() },
             { "artistIds", t["artistIds"].toArray().toVariantList() },
             { "downloaded", t["downloaded"].toBool() } };   // extra key; ignored by playQueue
}

QVariantMap LibraryStore::albumOf(const QString& id) const {
    const int i = trackAt(id);
    if (i < 0) return {};
    const QJsonObject md = rawTracks_[i].toObject()["metadata"].toObject();
    QVariantMap out;
    if (!md["album"].toString().isEmpty()) out["album"] = md["album"].toString();
    const QString art = md["albumArt"].toString();
    if (art.startsWith(QLatin1String("http"))) out["albumArt"] = art;
    return out;
}

int LibraryStore::trackAt(const QString& id) const {
    return trackIndex_.value(id, -1);
}

QVariantMap LibraryStore::playable(const QString& id) const {
    const int i = trackAt(id);
    return i < 0 ? QVariantMap() : toPlayable(rawTracks_[i].toObject());
}

void LibraryStore::rebuild() {
    // ---- tracks: filter, then sort ----
    // displayTitle/displayArtist each walk a nested QJsonObject and build a
    // QString; per comparison that is 2n log n constructions. Extract once per
    // track, sort the extracted rows, emit them.
    struct Row {
        QJsonObject t;
        QString title;
        QString artist;
        QString album;
        double duration;
        double addedAt;
    };
    QList<Row> ts;
    ts.reserve(rawTracks_.size());
    const QString needle = filter_.toLower();
    for (const auto& v : rawTracks_) {
        const QJsonObject t = v.toObject();
        Row r{ t, displayTitle(t), displayArtist(t),
               t["metadata"].toObject()["album"].toString(),
               t["duration"].toDouble(), t["addedAt"].toDouble() };
        if (!needle.isEmpty()) {
            const QString hay = (r.title + " " + r.artist + " " + r.album).toLower();
            if (!hay.contains(needle)) continue;
        }
        ts.append(std::move(r));
    }
    const QString key = sortKey_;
    const bool asc = sortAsc_;
    std::stable_sort(ts.begin(), ts.end(), [&](const Row& a, const Row& b) {
        int cmp = 0;
        if (key == "title")
            cmp = QString::compare(a.title, b.title, Qt::CaseInsensitive);
        else if (key == "channel")
            cmp = QString::compare(a.artist, b.artist, Qt::CaseInsensitive);
        else if (key == "duration")
            cmp = a.duration < b.duration ? -1 : a.duration > b.duration ? 1 : 0;
        else   // addedAt
            cmp = a.addedAt < b.addedAt ? -1 : a.addedAt > b.addedAt ? 1 : 0;
        return asc ? cmp < 0 : cmp > 0;
    });

    QVariantList trackRows;
    trackRows.reserve(ts.size());
    for (const auto& r : ts) {
        trackRows.append(QVariantMap{
            { "trackId", r.t["id"].toString() },
            { "title", r.title },
            { "channel", r.artist },
            { "duration", r.duration },
            { "thumbnail", artUrl(r.t) },
            { "downloaded", r.t["downloaded"].toBool() },
            { "downloading", downloading_.contains(r.t["id"].toString()) },
            { "album", r.album },
            { "addedAt", r.addedAt },
            { "channelId", r.t["channelId"].toString() },
            { "channelName", r.t["channel"].toString() },
            { "artists", r.t["artists"].toArray().toVariantList() },
            { "artistIds", r.t["artistIds"].toArray().toVariantList() },
        });

    }
    tracks_->reset(trackRows);

    // ---- playlists (filtered by title like tracks/albums) ----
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

    // ---- albums: group filtered+sorted tracks by metadata.album ----
    QStringList order;
    QHash<QString, QList<const Row*>> groups;
    for (const auto& r : ts) {
        if (r.album.isEmpty()) continue;
        if (!groups.contains(r.album)) order.append(r.album);
        groups[r.album].append(&r);
    }
    QVariantList albumRows;
    albumRows.reserve(order.size());
    for (const QString& album : order) {
        const auto& g = groups[album];
        albumRows.append(QVariantMap{
            { "album", album },
            { "artist", g.first()->artist },
            { "trackCount", g.size() },
            { "art", artUrl(g.first()->t) },
        });
    }
    albums_->reset(albumRows);
}

void LibraryStore::addTrack(const QVariantMap& track, bool download) {
    if (meloRefuseFromPlugin("Library.addTrack")) return;
    const QString id = track["id"].toString();
    if (download && !id.isEmpty()) { downloading_.insert(id); }
    auto* c = sidecar_->call("library/addTrack",
        {{"track", QJsonObject::fromVariantMap(track)}, {"download", download}});
    connect(c, &RpcCall::failed, this, [this, id](int, const QString&) {
        downloading_.remove(id); rebuild();
    });
}

void LibraryStore::removeTrack(const QString& id, bool deleteFile) {
    if (meloRefuseFromPlugin("Library.removeTrack")) return;
    sidecar_->call("library/removeTrack", {{"videoId", id}, {"deleteFile", deleteFile}});
}

void LibraryStore::download(const QString& id) {
    if (meloRefuseFromPlugin("Library.download")) return;
    downloading_.insert(id);
    rebuild();
    auto* c = sidecar_->call("library/downloadTrack", {{"videoId", id}});
    connect(c, &RpcCall::failed, this, [this, id](int, const QString&) {
        downloading_.remove(id); rebuild();
    });
}

void LibraryStore::downloadAll(const QStringList& ids) {
    if (meloRefuseFromPlugin("Library.downloadAll")) return;
    if (ids.isEmpty()) return;
    for (const QString& id : ids) downloading_.insert(id);
    rebuild();
    QJsonArray arr;
    for (const QString& id : ids) arr.append(id);
    sidecar_->call("library/downloadAll", {{"trackIds", arr}});
}

bool LibraryStore::isInLibrary(const QString& id) const {
    return trackAt(id) >= 0;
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

bool LibraryStore::isDownloaded(const QString& id) const {
    const int i = trackAt(id);
    return i >= 0 && rawTracks_[i].toObject()["downloaded"].toBool();
}

bool LibraryStore::hasLargeArt(const QString& id) const {
    static const QRegularExpression videoId(QStringLiteral("^[A-Za-z0-9_-]{11}$"));
    const QString dl = settings_->downloadPath();
    return !dl.isEmpty() && videoId.match(id).hasMatch()
        && QFileInfo::exists(dl + QStringLiteral("/thumbs/") + id + QStringLiteral("-large.jpg"));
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

QVariantList LibraryStore::playAllTracks(bool shuffle) const {
    // the tracks as the page lists them: rebuild()'s sort, and its filter
    QVariantList out;
    out.reserve(tracks_->count());
    for (int r = 0; r < tracks_->count(); ++r) {
        const int i = trackAt(tracks_->get(r)["trackId"].toString());
        if (i >= 0) out.append(toPlayable(rawTracks_[i].toObject()));
    }
    if (shuffle) {
        for (int i = out.size() - 1; i > 0; --i)
            out.swapItemsAt(i, QRandomGenerator::global()->bounded(i + 1));
    }
    return out;
}

QVariantList LibraryStore::allTracks() const {
    QVariantList out;
    out.reserve(rawTracks_.size());
    for (const auto& v : rawTracks_) out.append(toPlayable(v.toObject()));
    return out;
}

QVariantList LibraryStore::playlistTracks(const QString& playlistId) const {
    QVariantList out;
    for (const auto& pv : rawPlaylists_) {
        const QJsonObject p = pv.toObject();
        if (p["playlistId"].toString() != playlistId) continue;
        const QJsonArray ids = p["trackIds"].toArray();
        out.reserve(ids.size());
        for (const auto& idv : ids) {
            const int i = trackAt(idv.toString());
            if (i >= 0) out.append(toPlayable(rawTracks_[i].toObject()));
        }
        break;
    }
    return out;
}

QVariantList LibraryStore::albumTracks(const QString& album) const {
    QVariantList out;
    for (const auto& v : rawTracks_) {
        const QJsonObject t = v.toObject();
        if (t["metadata"].toObject()["album"].toString() == album)
            out.append(toPlayable(t));
    }
    return out;
}
