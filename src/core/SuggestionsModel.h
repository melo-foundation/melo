#pragma once
#include <QAbstractListModel>
#include <QList>
#include "Track.h"

// Suggestions from yt/getNext (+ the autoplay item merged first).
class SuggestionsModel : public QAbstractListModel {
    Q_OBJECT
    Q_PROPERTY(int count READ count NOTIFY countChanged)

public:
    enum Roles { IdRole = Qt::UserRole + 1, TitleRole, ChannelRole, DurationRole,
                 ThumbnailRole, IsAutoplayRole, ChannelIdRole, ArtistsRole, ArtistIdsRole };

    explicit SuggestionsModel(QObject* parent = nullptr) : QAbstractListModel(parent) {}

    int rowCount(const QModelIndex& = {}) const override { return int(items_.size()); }
    int count() const { return int(items_.size()); }

    QVariant data(const QModelIndex& idx, int role) const override {
        if (!idx.isValid() || idx.row() >= items_.size()) return {};
        const Track& t = items_[idx.row()];
        switch (role) {
            case IdRole: return t.id;
            case TitleRole: return t.title;
            case ChannelRole: return t.channel;
            case DurationRole: return t.duration;
            case ThumbnailRole: return t.thumbnail;
            case ChannelIdRole: return t.channelId;
            case ArtistsRole: return t.artists;
            case ArtistIdsRole: return t.artistIds;
            case IsAutoplayRole: return idx.row() == 0 && hasAutoplayFirst_;
        }
        return {};
    }

    QHash<int, QByteArray> roleNames() const override {
        return {{IdRole, "trackId"}, {TitleRole, "title"}, {ChannelRole, "channel"},
                {DurationRole, "duration"}, {ThumbnailRole, "thumbnail"},
                {IsAutoplayRole, "isAutoplay"}, {ChannelIdRole, "channelId"},
                {ArtistsRole, "artists"}, {ArtistIdsRole, "artistIds"}};
    }

    Track at(int i) const { return (i >= 0 && i < items_.size()) ? items_[i] : Track{}; }
    Track autoplayTrack() const { return hasAutoplayFirst_ && !items_.isEmpty() ? items_.first() : Track{}; }

    void set(const QList<Track>& suggestions, const Track& autoplay) {
        beginResetModel();
        items_.clear();
        hasAutoplayFirst_ = autoplay.isValid();
        if (hasAutoplayFirst_) items_.append(autoplay);
        for (const Track& t : suggestions)
            if (!hasAutoplayFirst_ || t.id != autoplay.id) items_.append(t);
        endResetModel();
        emit countChanged();
    }

    // Paged related list: the next page appends, the autoplay item stays first.
    // promote: into an empty list, the first row lands as the autoplay
    void append(const QList<Track>& more, bool promote = false) {
        QList<Track> add;
        for (const Track& t : more) {
            if (!t.isValid()) continue;
            bool dup = false;
            for (const Track& have : items_) if (have.id == t.id) { dup = true; break; }
            for (const Track& have : add) if (have.id == t.id) { dup = true; break; }
            if (!dup) add.append(t);
        }
        if (add.isEmpty()) return;
        if (promote && items_.isEmpty()) hasAutoplayFirst_ = true;
        beginInsertRows({}, int(items_.size()), int(items_.size() + add.size()) - 1);
        items_.append(add);
        endInsertRows();
        emit countChanged();
    }

    // A list played in order: `id` and every row before it go, and the row
    // after it becomes the autoplay. False, and nothing moves, when absent.
    bool dropThrough(const QString& id) {
        int at = -1;
        for (int i = 0; i < items_.size(); ++i)
            if (items_[i].id == id) { at = i; break; }
        if (at < 0) return false;
        beginRemoveRows({}, 0, at);
        items_.remove(0, at + 1);
        endRemoveRows();
        // the new first row was not first before, so its role changed
        hasAutoplayFirst_ = !items_.isEmpty();
        if (hasAutoplayFirst_) emit dataChanged(index(0), index(0), {IsAutoplayRole});
        emit countChanged();
        return true;
    }

    void clear() {
        beginResetModel();
        items_.clear();
        hasAutoplayFirst_ = false;
        endResetModel();
        emit countChanged();
    }

signals:
    void countChanged();

private:
    QList<Track> items_;
    bool hasAutoplayFirst_ = false;
};
