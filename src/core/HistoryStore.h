#pragma once
#include <QAbstractListModel>
#include <QDateTime>
#include <QHash>
#include <QJsonObject>
#include <QObject>
#include <QSet>
#include <QStringList>
#include <QTimer>
#include <QVariantMap>
#include <functional>

class SidecarService;

struct HistoryRow {
    qint64 id = 0;
    double at = 0;
    QString artist, source, profile;
    QJsonObject track;
    QString group, when;
};

class HistoryRows : public QAbstractListModel {
    Q_OBJECT
    Q_PROPERTY(int count READ count NOTIFY countChanged)
public:
    enum Role { Id = Qt::UserRole + 1, Title, Artist, Source, Thumbnail, At, When, Group, Profile, SongId };
    using QAbstractListModel::QAbstractListModel;

    int count() const { return int(rows_.size()); }
    int rowCount(const QModelIndex& parent = {}) const override { return parent.isValid() ? 0 : count(); }
    QVariant data(const QModelIndex& idx, int role) const override;
    QHash<int, QByteArray> roleNames() const override;
    Q_INVOKABLE QVariantMap get(int row) const;
    bool canFetchMore(const QModelIndex& parent) const override { return !parent.isValid() && canMore && canMore(); }
    void fetchMore(const QModelIndex& parent) override { if (!parent.isValid() && more) more(); }
    std::function<bool()> canMore;
    std::function<void()> more;
    std::function<QString(const QString& id)> art;

    const QList<HistoryRow>& rows() const { return rows_; }
    int placeOf(double at, qint64 id) const;
    void insertAt(int at, QList<HistoryRow> rows);
    void removeAt(int row);
    bool update(int row, HistoryRow r);
    void changed(const QList<int>& rows, const QList<int>& roles = {});
    void replace(QList<HistoryRow> rows);
    void clear();
    int relabel(const std::function<void(HistoryRow&)>& label, double stopAt);

signals:
    void countChanged();

private:
    QList<HistoryRow> rows_;
};

class HistoryStore : public QObject {
    Q_OBJECT
    Q_PROPERTY(QObject* rows READ rows CONSTANT)
    Q_PROPERTY(QString profile READ profile WRITE setProfile NOTIFY profileChanged)
    Q_PROPERTY(QStringList profiles READ profiles NOTIFY profilesChanged)
    Q_PROPERTY(bool loading READ loading NOTIFY loadingChanged)
    Q_PROPERTY(bool more READ more NOTIFY moreChanged)
public:
    explicit HistoryStore(SidecarService* sidecar, QObject* parent = nullptr);

    QObject* rows() { return rows_; }
    HistoryRows* model() { return rows_; }
    QString profile() const { return profile_; }
    void setProfile(const QString& p);
    QStringList profiles() const { return profiles_; }
    bool loading() const { return pending_ != Pending::None; }
    bool more() const { return more_; }

    Q_INVOKABLE void refresh();
    Q_INVOKABLE void loadMore();
    Q_INVOKABLE QVariantMap trackAt(int row) const;
    Q_INVOKABLE void clear();
    Q_INVOKABLE void remove(qint64 id);
    void followMerge(const QString& merge);
    void setArt(std::function<QString(const QString& id)> art) { rows_->art = std::move(art); }
    void picturesMoved();

    void setClockForTest(std::function<QDateTime()> clock) { clock_ = std::move(clock); }
    void checkClockForTest() { checkClock(); }
    int clockTimerMsForTest() const { return clockTimer_.interval(); }
    int relabelledForTest() const { return relabelled_; }

signals:
    void profileChanged();
    void profilesChanged();
    void loadingChanged();
    void moreChanged();

private:
    enum class Pending { None, First, More, Reconcile };
    void askProfiles();
    void askPage(Pending kind);
    void applyPage(const QJsonObject& answer, bool first);
    void applyReconcile(const QJsonObject& answer);
    void added(const QJsonObject& entry);
    void removed(qint64 id);
    void cleared();
    void renamed(const QString& from, const QString& to);
    void setMore(bool on);
    void setPending(Pending p);
    static HistoryRow rowOf(const QJsonObject& entry);
    void label(HistoryRow& r);
    void relabel(double stopAt);
    bool touchesShown(const QJsonObject& tracks) const;
    void picturesOf(const QJsonObject& tracks);
    void checkClock();
    void armClock();

    SidecarService* sidecar_;
    HistoryRows* rows_;
    QSet<qint64> ids_;
    QString profile_;
    QStringList profiles_;
    QString merge_;
    bool more_ = false;
    bool loaded_ = false;
    Pending failed_ = Pending::None;
    bool profilesFailed_ = false;
    bool reconcileAfterPage_ = false;
    bool replacing_ = false;
    Pending pending_ = Pending::None;
    int gen_ = 0;
    std::function<QDateTime()> clock_;
    QDate labelledOn_;
    QDate labelledWeek_;
    int labelledOffset_ = 0;
    int relabelled_ = 0;
    QHash<int, QString> months_;
    QTimer clockTimer_;
    QTimer reconcileSoon_;
};
