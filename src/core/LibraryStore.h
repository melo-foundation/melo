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

struct TrackRow {
    QString id, title, displayTitle, channel, displayArtist, album, channelId, youtubeId;
    QString shownAlbum;
    QString ownTitle, ownArtist;
    QString source, pageUrl, songId;
    bool privateLink = false;
    bool live = false;
    QStringList artists, artistIds;
    QStringList songSources;
    QStringList songStreams;
    bool songFile = false;
    QString songVideoId;
    QString thumbnail, thumbnailFile, albumArt, albumArtFile, customArtFile;
    QString songThumbnail;
    QString art;
    QString fileName, videoFile, localVideo;
    QString albumArtist;
    double duration = 0, addedAt = 0;
    int videoOffsetMs = 0;
    int discNumber = 0, trackNumber = 0;
    int copyCount = -1;
    bool downloaded = false;
};

class LibraryTrackModel : public QAbstractListModel {
    Q_OBJECT
    Q_PROPERTY(int count READ count NOTIFY countChanged)
public:
    explicit LibraryTrackModel(LibraryStore* store);
    int count() const { return int(order_.size()); }
    const QStringList& order() const { return order_; }
    void setOrder(const QStringList& ids);
    void rowChanged(const QString& id);
    void removeIds(const QSet<QString>& ids);
    void insertAt(int at, const QString& id);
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
    bool posStale_ = false;
};

class LibraryStore : public QObject {
    Q_OBJECT
    Q_PROPERTY(QObject* tracks READ tracks CONSTANT)
    Q_PROPERTY(QObject* playlists READ playlists CONSTANT)
    Q_PROPERTY(QObject* albums READ albums CONSTANT)
    Q_PROPERTY(int totalCount READ totalCount NOTIFY countsChanged)
    Q_PROPERTY(QString sortKey READ sortKey WRITE setSortKey NOTIFY viewChanged)
    Q_PROPERTY(bool sortAsc READ sortAsc WRITE setSortAsc NOTIFY viewChanged)
    Q_PROPERTY(QString filter READ filter WRITE setFilter NOTIFY viewChanged)
    Q_PROPERTY(int videoGen READ videoGen NOTIFY videoGenChanged)
    Q_PROPERTY(bool oneRowPerSong READ oneRowPerSong WRITE setOneRowPerSong NOTIFY oneRowPerSongChanged)

public:
    struct Video {
        QString path;
        bool linked = false;
        int offsetMs = 0;
    };
    using Query = std::function<void(const QString& sort, bool asc, const QString& filter,
                                     std::function<void(const QStringList& ids)> done)>;
    struct Loaded {
        QHash<QString, TrackRow> rows;
        QStringList stored;
        QHash<QString, QString> names;
        QJsonArray playlists;
        QStringList order;
        bool hasOrder = false;
        qint64 rev = -1;
    };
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
    Q_INVOKABLE void setSort(const QString& key, bool asc);
    void setFilter(const QString& f);

    Q_INVOKABLE void refresh();
    void applyLibrary(const QJsonObject& o) { swapIn(load(o)); }
    void applyDelta(const QJsonObject& d);
    void applyShown(const QJsonArray& rows);
    void setQuery(Query q) { query_ = std::move(q); }

    Q_INVOKABLE void addTrack(const QVariantMap& track, bool download);
    Q_INVOKABLE void removeTrack(const QString& id, bool deleteFile);
    Q_INVOKABLE void removeSong(const QString& id, bool deleteFile);
    Q_INVOKABLE QVariantMap filesOf(const QString& id) const;
    bool oneRowPerSong() const { return oneRowPerSong_; }
    void setOneRowPerSong(bool on);
    Q_INVOKABLE void download(const QString& id, const QString& copy = {});
    Q_INVOKABLE void downloadAll(const QStringList& ids);
    bool downloadsRunning() const { return !downloading_.isEmpty(); }
    Q_INVOKABLE bool isInLibrary(const QString& id) const;
    Q_INVOKABLE bool isDownloaded(const QString& id) const;
    QString songIdOf(const QString& id) const;
    Q_INVOKABLE bool hasFile(const QString& id) const { return !audioUrlFor(id).isEmpty(); }
    Q_INVOKABLE QStringList songStreams(const QString& id) const;
    Q_INVOKABLE QString sourceOf(const QString& id) const;
    Q_INVOKABLE bool hasLargeArt(const QString& id) const;
    Q_INVOKABLE bool hasPlaylist(const QString& playlistId) const;
    Q_INVOKABLE QVariantMap playlistMeta(const QString& playlistId) const;
    Q_INVOKABLE QVariantList allPlaylists() const;
    Q_INVOKABLE void createPlaylist(const QString& title, const QString& trackId = {});
    Q_INVOKABLE void removePlaylist(const QString& playlistId);
    Q_INVOKABLE void renamePlaylist(const QString& playlistId, const QString& title);
    Q_INVOKABLE void addTrackToPlaylist(const QString& playlistId, const QVariantMap& track);
    Q_INVOKABLE void removeTrackFromPlaylist(const QString& playlistId, const QString& trackId);

    Q_INVOKABLE QVariantList playAllTracks(bool shuffle) const;
    Q_INVOKABLE QVariantList allTracks() const;
    Q_INVOKABLE QStringList artUrls() const;
    QString artOf(const QString& id) const;
    Q_INVOKABLE QVariantMap playable(const QString& id) const;
    QVariantMap albumOf(const QString& id) const;
    Q_INVOKABLE QVariantList playlistTracks(const QString& playlistId) const;
    Q_INVOKABLE QVariantList albumTracks(const QString& album) const;

    Video videoFor(const QString& id) const;
    QString audioUrlFor(const QString& id) const;
    Q_INVOKABLE QVariantMap videoInfo(const QString& id) const;
    Q_INVOKABLE void downloadVideo(const QString& id);
    Q_INVOKABLE void deleteVideoDownload(const QString& id);
    Q_INVOKABLE void setLocalVideo(const QString& id, const QString& path);
    Q_INVOKABLE void clearLocalVideo(const QString& id);
    Q_INVOKABLE void setVideoOffset(const QString& id, int ms);
    void setVideoDownloadFormat(int maxHeight, const QStringList& codecs) { videoHeight_ = maxHeight; videoCodecs_ = codecs; }
    int videoGen() const { return videoGen_; }

    QVariant roleValue(const QString& id, int role) const;

signals:
    void countsChanged();
    void viewChanged();
    void downloadFailed(const QString& videoId, const QString& error, const QString& copy);
    void videoDownloadFailed(const QString& videoId, const QString& error);
    void videoSourceChanged(const QString& id);
    void videoOffsetChanged(const QString& id, int ms, int previousMs);
    void localVideoFailed(const QString& id, const QString& error);
    void playlistFailed(const QString& action, const QVariantMap& request, const QString& error);
    void videoGenChanged();
    void oneRowPerSongChanged();

private:
    void requery();
    void setOrder(const QStringList& ids);
    void rebuildAlbums();
    void rebuildPlaylists();
    int entryCount(const QJsonArray& ids) const;
    void swapIn(Loaded&& l);
    void checkVideo(const QStringList& ids, bool all);
    QTimer filterDebounce_;
    QString artUrl(const TrackRow& t) const;
    bool fileThere(const QString& path) const;
    QString playlistCover(const QJsonObject& p) const;
    void forgetArt(const TrackRow& t);
    QVariantMap toPlayable(const TrackRow& t) const;
    const TrackRow* row(const QString& id) const;
    static const QString& songOf(const TrackRow& t) { return t.songId.isEmpty() ? t.id : t.songId; }
    bool oneRowPerSong_ = false;
    bool mergeKnown_ = false;
    QJsonArray shownEntries(const QJsonArray& ids) const;

    SidecarService* sidecar_;
    SettingsStore* settings_;
    QHash<QString, TrackRow> rows_;
    QStringList stored_;
    QJsonArray rawPlaylists_;
    QHash<QString, QString> names_;
    mutable QHash<QString, bool> fileThere_;
    qint64 rev_ = -1;
    bool refreshing_ = false;
    QList<QJsonArray> shownWaiting_;
    void applyShownNow(const QJsonArray& rows);
    int querySeq_ = 0;
    QString orderKey_;
    bool queryPending_ = false;
    QString viewKey() const;
    bool albumsStale_ = true;
    Query query_;
    QString sortKey_ = QStringLiteral("addedAt");
    bool sortAsc_ = false;
    QString filter_;
    QString settingsSig_;
    QSet<QString> downloading_;
    QSet<QString> videoDownloading_;
    QHash<QString, QString> videoSources_;
    int videoGen_ = 0;
    int videoHeight_ = 720;
    QStringList videoCodecs_;
    void bumpVideo() { ++videoGen_; emit videoGenChanged(); }
    LibraryTrackModel* tracks_;
    JsonRowModel* playlists_;
    JsonRowModel* albums_;
};
