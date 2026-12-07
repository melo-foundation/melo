#pragma once
#include <QAbstractListModel>
#include <QJsonArray>
#include <QHash>
#include <QJsonObject>
#include <QSet>
#include <QTimer>
#include <QVariantList>
#include <functional>
#include <memory>

#include "JsonRowModel.h"

class SidecarService;
class SettingsStore;
class LibraryStore;

// One library entry as Qt keeps it: names shared between entries (one QString per distinct
// artist, album, channel), no JSON and no map per row. A JSON object plus a 13-key map
// per row costs ~100 MB more at 20,000 tracks.
struct TrackRow {
    QString id, title, displayTitle, channel, displayArtist, album, channelId, youtubeId;
    QStringList artists, artistIds;
    QString thumbnail, thumbnailFile, albumArt, albumArtFile, customArtFile;
    QString fileName, videoFile, localVideo;
    double duration = 0, addedAt = 0;
    int videoOffsetMs = 0;
    bool downloaded = false;
};

// The Library page's tracks: the ids in the order the library database answered, each
// row read from LibraryStore when a delegate asks. Roles as LibraryStore.cpp kTrackRoles.
class LibraryTrackModel : public QAbstractListModel {
    Q_OBJECT
    Q_PROPERTY(int count READ count NOTIFY countChanged)
public:
    explicit LibraryTrackModel(LibraryStore* store);
    int count() const { return int(order_.size()); }
    const QStringList& order() const { return order_; }
    // a new order: one splice or none keeps every other row (a like adds one row);
    // anything else (a sort, a search) is a reset
    void setOrder(const QStringList& ids);
    // the row's fields changed in place
    void rowChanged(const QString& id);
    // single rows out and in, as a delta places them: no reset, every other row kept
    void removeIds(const QSet<QString>& ids);
    void insertAt(int at, const QString& id);
    // the row the id is at, or -1
    int rowOf(const QString& id);
    void allChanged();
    Q_INVOKABLE QVariantMap get(int i) const;
    int rowCount(const QModelIndex& = {}) const override { return int(order_.size()); }
    QVariant data(const QModelIndex& idx, int role) const override;
    QHash<int, QByteArray> roleNames() const override;
signals:
    void countChanged();
private:
    void reindex();
    LibraryStore* store_;
    QStringList order_;
    QHash<QString, int> pos_;
    bool posStale_ = false;   // rebuilt when next asked, not on every insert
};

// Qt mirror of the sidecar library: tracks, playlists, album groups. The order, filter and
// search the page shows come from the library database (library/query). Starts from one
// library/get (parsed off the GUI thread) and follows library/delta.
class LibraryStore : public QObject {
    Q_OBJECT
    Q_PROPERTY(QObject* tracks READ tracks CONSTANT)
    Q_PROPERTY(QObject* playlists READ playlists CONSTANT)
    Q_PROPERTY(QObject* albums READ albums CONSTANT)
    Q_PROPERTY(int totalCount READ totalCount NOTIFY countsChanged)
    Q_PROPERTY(QString sortKey READ sortKey WRITE setSortKey NOTIFY viewChanged)
    Q_PROPERTY(bool sortAsc READ sortAsc WRITE setSortAsc NOTIFY viewChanged)
    Q_PROPERTY(QString filter READ filter WRITE setFilter NOTIFY viewChanged)
    // bumped whenever any track's video source, delay or video download changes
    Q_PROPERTY(int videoGen READ videoGen NOTIFY videoGenChanged)

public:
    struct Video {
        QString path;        // the file the picture plays from; empty: YouTube's
        bool linked = false; // a file the person linked, not a download
        int offsetMs = 0;    // audio delay; only a linked file has one
    };
    // the ids in the page's order for (sort key, ascending, filter), handed to done
    using Query = std::function<void(const QString& sort, bool asc, const QString& filter,
                                     std::function<void(const QStringList& ids)> done)>;
    // a library/get reply, parsed and built off the GUI thread
    struct Loaded {
        QHash<QString, TrackRow> rows;
        QStringList stored;
        QHash<QString, QString> names;
        QJsonArray playlists;
        QStringList order;
        bool hasOrder = false;
        qint64 rev = -1;
    };
    // builds a Loaded from a library/get reply (any thread)
    static Loaded load(const QJsonObject& o);

    LibraryStore(SidecarService* sidecar, SettingsStore* settings, QObject* parent = nullptr);

    QObject* tracks() { return tracks_; }
    QObject* playlists() { return playlists_; }
    QObject* albums() { return albums_; }
    int totalCount() const { return int(stored_.size()); }
    QString sortKey() const { return sortKey_; }
    bool sortAsc() const { return sortAsc_; }
    QString filter() const { return filter_; }
    void setSortKey(const QString& k);
    void setSortAsc(bool v);
    // key and direction in one query: the sort bar changes both on a click
    Q_INVOKABLE void setSort(const QString& key, bool asc);
    void setFilter(const QString& f);

    Q_INVOKABLE void refresh();
    // a library/get reply: {tracks, playlists, rev, order?}
    void applyLibrary(const QJsonObject& o) { swapIn(load(o)); }
    // a library/delta: the next revision is applied by id, any other asks for the whole library
    void applyDelta(const QJsonObject& d);
    // the order without a sidecar (tests)
    void setQuery(Query q) { query_ = std::move(q); }

    Q_INVOKABLE void addTrack(const QVariantMap& track, bool download);
    Q_INVOKABLE void removeTrack(const QString& id, bool deleteFile);
    Q_INVOKABLE void download(const QString& id);
    Q_INVOKABLE void downloadAll(const QStringList& ids);
    Q_INVOKABLE bool isInLibrary(const QString& id) const;
    Q_INVOKABLE bool isDownloaded(const QString& id) const;
    // thumbs/<id>-large.jpg is on disk (library.ts cacheLargeArt)
    Q_INVOKABLE bool hasLargeArt(const QString& id) const;
    Q_INVOKABLE bool hasPlaylist(const QString& playlistId) const;
    Q_INVOKABLE QVariantMap playlistMeta(const QString& playlistId) const;
    // every playlist as { playlistId, title, trackCount }, in the model's order; the Library filter does not apply
    Q_INVOKABLE QVariantList allPlaylists() const;
    Q_INVOKABLE void createPlaylist(const QString& title, const QString& trackId = {});
    Q_INVOKABLE void removePlaylist(const QString& playlistId);
    Q_INVOKABLE void renamePlaylist(const QString& playlistId, const QString& title);
    Q_INVOKABLE void addTrackToPlaylist(const QString& playlistId, const QVariantMap& track);
    Q_INVOKABLE void removeTrackFromPlaylist(const QString& playlistId, const QString& trackId);

    // SearchResult-shaped arrays for Player.playQueue()
    Q_INVOKABLE QVariantList playAllTracks(bool shuffle) const;
    // the whole library, in stored order, whatever the page shows
    Q_INVOKABLE QVariantList allTracks() const;
    // every track's art url, in stored order: what the thumbnail cache keeps
    Q_INVOKABLE QStringList artUrls() const;
    // one entry as the player takes it (edited title and artist, art), or {}
    Q_INVOKABLE QVariantMap playable(const QString& id) const;
    // what the queue's track does not carry: { album, albumArt (a web address) }, or {}
    QVariantMap albumOf(const QString& id) const;
    Q_INVOKABLE QVariantList playlistTracks(const QString& playlistId) const;
    Q_INVOKABLE QVariantList albumTracks(const QString& album) const;

    // ---- a track's video ----
    // the linked file if it is there, else the downloaded one if it is there
    Video videoFor(const QString& id) const;
    // the downloaded audio as a file:// url, or empty
    QString audioUrlFor(const QString& id) const;
    // {linked, linkedName, linkedAway, downloaded, downloading, offsetMs}
    Q_INVOKABLE QVariantMap videoInfo(const QString& id) const;
    Q_INVOKABLE void downloadVideo(const QString& id);
    Q_INVOKABLE void deleteVideoDownload(const QString& id);
    Q_INVOKABLE void setLocalVideo(const QString& id, const QString& path);
    Q_INVOKABLE void clearLocalVideo(const QString& id);
    // ms, live; clamped to ±10 minutes
    Q_INVOKABLE void setVideoOffset(const QString& id, int ms);
    void setVideoDownloadFormat(int maxHeight, const QStringList& codecs) { videoHeight_ = maxHeight; videoCodecs_ = codecs; }
    int videoGen() const { return videoGen_; }

    // one role's value for one row (LibraryTrackModel)
    QVariant roleValue(const QString& id, int role) const;

signals:
    void countsChanged();
    void viewChanged();
    // a download that ended without its file; error is yt-dlp's last words
    void downloadFailed(const QString& videoId, const QString& error);
    void videoDownloadFailed(const QString& videoId, const QString& error);
    void videoSourceChanged(const QString& id);      // linked, unlinked, downloaded or deleted
    void videoOffsetChanged(const QString& id, int ms);
    void localVideoFailed(const QString& id, const QString& error);
    void videoGenChanged();

private:
    // the page's order asked again; only the newest answer is used
    void requery();
    void setOrder(const QStringList& ids);
    // the album cards from the page's order
    void rebuildAlbums();
    void rebuildPlaylists();
    void swapIn(Loaded&& l);
    // which ids' video source moved, among those given (every row when all)
    void checkVideo(const QStringList& ids, bool all);
    // Debounces the filter: only the last keystroke's result is ever seen.
    QTimer filterDebounce_;
    QString artUrl(const TrackRow& t) const;
    bool fileThere(const QString& path) const;
    void forgetArt(const TrackRow& t);
    QVariantMap toPlayable(const TrackRow& t) const;
    const TrackRow* row(const QString& id) const;

    SidecarService* sidecar_;
    SettingsStore* settings_;
    QHash<QString, TrackRow> rows_;
    QStringList stored_;   // ids in the library's own order; a repeated id kept once, the first
    QJsonArray rawPlaylists_;
    QHash<QString, QString> names_;   // the shared copy of every repeated name
    mutable QHash<QString, bool> fileThere_;   // art file -> on disk, asked once per path
    qint64 rev_ = -1;   // the sidecar's revision this copy holds; -1 before the first read
    bool refreshing_ = false;
    int querySeq_ = 0;
    // the question (sort|asc|filter) the page's order answers, and whether a newer one is on its way:
    // a delta's places apply only to the same question
    QString orderKey_;
    bool queryPending_ = false;
    QString viewKey() const;
    // the album cards are rebuilt with the next order only after a sort, a search, a load,
    // or a change to a track that has an album: 2,500 cards a like otherwise
    bool albumsStale_ = true;
    Query query_;
    QString sortKey_ = QStringLiteral("addedAt");
    bool sortAsc_ = false;
    QString filter_;
    QString settingsSig_;   // last-seen library-relevant settings
    QSet<QString> downloading_;
    QSet<QString> videoDownloading_;
    QHash<QString, QString> videoSources_;   // id -> "linked|downloaded" as last seen
    int videoGen_ = 0;
    int videoHeight_ = 720;
    QStringList videoCodecs_;
    void bumpVideo() { ++videoGen_; emit videoGenChanged(); }
    LibraryTrackModel* tracks_;
    JsonRowModel* playlists_;
    JsonRowModel* albums_;
};
