#pragma once
#include <QRandomGenerator>
#include <QAbstractListModel>
#include <QList>
#include <functional>
#include "Track.h"

class QueueModel : public QAbstractListModel {
    Q_OBJECT
    Q_PROPERTY(int currentIndex READ currentIndex NOTIFY currentIndexChanged)
    Q_PROPERTY(int count READ count NOTIFY countChanged)

public:
    enum Roles { IdRole = Qt::UserRole + 1, TitleRole, ChannelRole, DurationRole,
                 ThumbnailRole, ActiveRole, PlayedRole, ChannelIdRole, ArtistsRole, ArtistIdsRole,
                 SourceRole, PageUrlRole, SongIdRole, PlayableRole, PrivateLinkRole, LiveRole,
                 ShownTitleRole, ShownArtistRole };

    explicit QueueModel(QObject* parent = nullptr) : QAbstractListModel(parent) {}

    int rowCount(const QModelIndex& = {}) const override { return int(items_.size()); }
    int count() const { return int(items_.size()); }
    int currentIndex() const { return current_; }

    QVariant data(const QModelIndex& idx, int role) const override {
        if (!idx.isValid() || idx.row() >= items_.size()) return {};
        const Track& t = items_[idx.row()];
        switch (role) {
            case IdRole: return t.id;
            case TitleRole: return t.title;
            case ShownTitleRole: return t.shownTitle;
            case ShownArtistRole: return t.shownArtist;
            case ChannelRole: return t.channel;
            case DurationRole: return t.duration;
            case ThumbnailRole: return t.thumbnail;
            case ActiveRole: return idx.row() == current_;
            case PlayedRole: return idx.row() < current_;
            case ChannelIdRole: return t.channelId;
            case ArtistsRole: return t.artists;
            case ArtistIdsRole: return t.artistIds;
            case SourceRole: return t.source;
            case PageUrlRole: return t.pageUrl;
            case SongIdRole: return t.songId;
            case PlayableRole: return playable_ ? playable_(t) : t.playable;
            case PrivateLinkRole: return t.privateLink;
            case LiveRole: return t.live;
        }
        return {};
    }

    QHash<int, QByteArray> roleNames() const override {
        return {{IdRole, "trackId"}, {TitleRole, "title"}, {ChannelRole, "channel"},
                {DurationRole, "duration"}, {ThumbnailRole, "thumbnail"},
                {ActiveRole, "active"}, {PlayedRole, "played"},
                {ChannelIdRole, "channelId"}, {ArtistsRole, "artists"}, {ArtistIdsRole, "artistIds"},
                {SourceRole, "source"}, {PageUrlRole, "pageUrl"}, {SongIdRole, "songId"},
                {PlayableRole, "playable"}, {PrivateLinkRole, "privateLink"}, {LiveRole, "live"},
                {ShownTitleRole, "shownTitle"}, {ShownArtistRole, "shownArtist"}};

    }

    void setPlayable(std::function<bool(const Track&)> fn) { playable_ = std::move(fn); }
    void playableChanged() {
        if (!items_.isEmpty()) emit dataChanged(index(0), index(int(items_.size()) - 1), {PlayableRole});
    }
    const QList<Track>& tracks() const { return items_; }
    Track at(int i) const { return (i >= 0 && i < items_.size()) ? items_[i] : Track{}; }

    void setQueue(const QList<Track>& tracks, int startIndex) {
        beginResetModel();
        items_ = tracks;
        current_ = qBound(-1, startIndex, int(items_.size()) - 1);
        endResetModel();
        emit countChanged();
        emit currentIndexChanged();
    }

    void setCurrentIndex(int i) {
        if (i == current_ || i < -1 || i >= items_.size()) return;
        const int old = current_;
        current_ = i;
        emit currentIndexChanged();
        refreshRow(old);
        refreshRow(current_);
        if (old >= 0 && current_ >= 0)
            emit dataChanged(index(qMin(old, current_)), index(qMax(old, current_)), {PlayedRole});
    }

    Q_INVOKABLE void append(const Track& t) {
        beginInsertRows({}, int(items_.size()), int(items_.size()));
        items_.append(t);
        endInsertRows();
        emit countChanged();
    }

    Q_INVOKABLE void insertNext(const Track& t) {
        const int pos = qBound(0, current_ + 1, int(items_.size()));
        beginInsertRows({}, pos, pos);
        items_.insert(pos, t);
        endInsertRows();
        emit countChanged();
    }

    Q_INVOKABLE void removeAt(int i) {
        if (i < 0 || i >= items_.size()) return;
        beginRemoveRows({}, i, i);
        items_.removeAt(i);
        endRemoveRows();
        if (i < current_) { current_--; emit currentIndexChanged(); }
        else if (i == current_) {
            current_ = qMin(current_, int(items_.size()) - 1);
            emit currentIndexChanged();
        }
        emit countChanged();
    }

    Q_INVOKABLE void move(int from, int to) {
        if (from == to || from < 0 || to < 0 || from >= items_.size() || to >= items_.size()) return;
        beginMoveRows({}, from, from, {}, to > from ? to + 1 : to);
        items_.move(from, to);
        items_[to].albumKey.clear();
        endMoveRows();
        if (from == current_) current_ = to;
        else if (from < current_ && to >= current_) current_--;
        else if (from > current_ && to <= current_) current_++;
        emit currentIndexChanged();
    }

    Q_INVOKABLE void clear() {
        beginResetModel();
        items_.clear();
        current_ = -1;
        endResetModel();
        emit countChanged();
        emit currentIndexChanged();
    }

    Q_INVOKABLE void shuffleUpcoming() {
        if (current_ + 1 >= items_.size() - 1) return;
        beginResetModel();
        for (int i = int(items_.size()) - 1; i > current_ + 1; --i) {
            const int lo = current_ + 1;
            const int j = lo + int(QRandomGenerator::global()->bounded(i - lo + 1));
            items_.swapItemsAt(i, qBound(lo, j, i));
        }
        for (int i = current_ + 1; i < items_.size(); ++i) items_[i].albumKey.clear();
        endResetModel();
    }

    void setShown(const QString& id, const QString& title, const QString& artist) {
        for (int i = 0; i < items_.size(); ++i) {
            Track& t = items_[i];
            if (t.id != id || (t.shownTitle == title && t.shownArtist == artist)) continue;
            t.shownTitle = title;
            t.shownArtist = artist;
            emit dataChanged(index(i), index(i), {ShownTitleRole, ShownArtistRole});
        }
    }

signals:
    void currentIndexChanged();
    void countChanged();

private:
    void refreshRow(int i) {
        if (i >= 0 && i < items_.size())
            emit dataChanged(index(i), index(i), {ActiveRole, PlayedRole});
    }

    QList<Track> items_;
    int current_ = -1;
    std::function<bool(const Track&)> playable_;
};
