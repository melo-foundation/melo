#pragma once
#include <QAbstractListModel>
#include <QHash>
#include <QPointer>
#include <functional>

class QueueModel;
class SuggestionsModel;

class MeloUiQueueView : public QAbstractListModel {
    Q_OBJECT
public:
    explicit MeloUiQueueView(QueueModel* src, QObject* parent = nullptr);
    void setOnServer(std::function<bool(const QString& url)> f) { onServer_ = std::move(f); }

    int rowCount(const QModelIndex& parent = {}) const override;
    QVariant data(const QModelIndex& idx, int role) const override;
    QHash<int, QByteArray> roleNames() const override;

private:
    QPointer<QueueModel> src_;
    std::function<bool(const QString& url)> onServer_;
};

class MeloUiSuggestionsView : public QAbstractListModel {
    Q_OBJECT
public:
    enum Roles { TrackIdRole = Qt::UserRole + 1, TitleRole, ChannelRole,
                 DurationRole, ThumbnailRole, ActiveRole, PlayedRole,
                 IsAutoplayRole };

    explicit MeloUiSuggestionsView(SuggestionsModel* src, QObject* parent = nullptr);

    int rowCount(const QModelIndex& parent = {}) const override;
    QVariant data(const QModelIndex& idx, int role) const override;
    QHash<int, QByteArray> roleNames() const override;

private:
    QPointer<SuggestionsModel> src_;
};
