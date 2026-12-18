#include "HistoryStore.h"

#include <QJsonArray>
#include <QLocale>
#include <algorithm>
#include <limits>
#include <utility>

#include "RpcClient.h"
#include "SidecarService.h"

namespace {
constexpr int kPage = 200;
constexpr int kReconcileMax = 500;
constexpr int kClockMs = 60000;
constexpr double kAll = -std::numeric_limits<double>::infinity();

const QLocale& english() {
    static const QLocale l(QLocale::English, QLocale::UnitedStates);
    return l;
}

QString timeFormat() {
    const QString sys = QLocale().timeFormat(QLocale::ShortFormat);
    return sys.contains(QLatin1Char('a'), Qt::CaseInsensitive) ? QStringLiteral("h:mm AP") : QStringLiteral("HH:mm");
}

QString dateText(const QDate& d) { return english().toString(d, QStringLiteral("d MMM yyyy")); }

bool newer(double atA, qint64 idA, double atB, qint64 idB) { return atA > atB || (atA == atB && idA > idB); }
}

QVariant HistoryRows::data(const QModelIndex& idx, int role) const {
    if (!idx.isValid() || idx.row() < 0 || idx.row() >= rows_.size()) return {};
    const HistoryRow& r = rows_[idx.row()];
    switch (role) {
    case Id: return r.id;
    case Title: return r.track.value(QLatin1String("title")).toString();
    case Artist: return r.artist;
    case Source: return r.source;
    case Thumbnail: {
        if (art) {
            const QString lib = art(r.track.value(QLatin1String("id")).toString());
            if (!lib.isEmpty()) return lib;
        }
        return r.track.value(QLatin1String("thumbnail")).toString();
    }
    case At: return r.at;
    case When: return r.when;
    case Group: return r.group;
    case Profile: return r.profile;
    case SongId: return r.track.value(QLatin1String("songId")).toString();
    default: return {};
    }
}

QHash<int, QByteArray> HistoryRows::roleNames() const {
    return {{Id, "id"}, {Title, "title"}, {Artist, "artist"}, {Source, "source"}, {Thumbnail, "thumbnail"},
            {At, "at"}, {When, "when"}, {Group, "group"}, {Profile, "profile"}, {SongId, "songId"}};
}

QVariantMap HistoryRows::get(int row) const {
    QVariantMap m;
    if (row < 0 || row >= rows_.size()) return m;
    const auto names = roleNames();
    for (auto it = names.cbegin(); it != names.cend(); ++it)
        m.insert(QString::fromLatin1(it.value()), data(index(row), it.key()));
    return m;
}

int HistoryRows::placeOf(double at, qint64 id) const {
    const auto it = std::lower_bound(rows_.cbegin(), rows_.cend(), 0, [at, id](const HistoryRow& r, int) {
        return newer(r.at, r.id, at, id);
    });
    return int(it - rows_.cbegin());
}

void HistoryRows::insertAt(int at, QList<HistoryRow> rows) {
    if (rows.isEmpty()) return;
    beginInsertRows({}, at, at + int(rows.size()) - 1);
    for (int i = 0; i < rows.size(); ++i) rows_.insert(at + i, std::move(rows[i]));
    endInsertRows();
    emit countChanged();
}

void HistoryRows::removeAt(int row) {
    beginRemoveRows({}, row, row);
    rows_.removeAt(row);
    endRemoveRows();
    emit countChanged();
}

bool HistoryRows::update(int row, HistoryRow r) {
    HistoryRow& was = rows_[row];
    if (was.track == r.track && was.artist == r.artist && was.source == r.source && was.profile == r.profile
        && was.group == r.group && was.when == r.when)
        return false;
    was = std::move(r);
    return true;
}

void HistoryRows::changed(const QList<int>& rows, const QList<int>& roles) {
    for (int i = 0; i < rows.size();) {
        int j = i;
        while (j + 1 < rows.size() && rows[j + 1] == rows[j] + 1) ++j;
        emit dataChanged(index(rows[i]), index(rows[j]), roles);
        i = j + 1;
    }
}

void HistoryRows::replace(QList<HistoryRow> rows) {
    const bool counted = rows.size() != rows_.size();
    beginResetModel();
    rows_ = std::move(rows);
    endResetModel();
    if (counted) emit countChanged();
}

void HistoryRows::clear() {
    if (rows_.isEmpty()) return;
    beginRemoveRows({}, 0, int(rows_.size()) - 1);
    rows_.clear();
    endRemoveRows();
    emit countChanged();
}

int HistoryRows::relabel(const std::function<void(HistoryRow&)>& label, double stopAt) {
    const QList<int> roles{Group, When};
    int run = -1;
    int i = 0;
    for (; i < rows_.size() && rows_[i].at >= stopAt; ++i) {
        HistoryRow& r = rows_[i];
        const QString group = r.group, when = r.when;
        label(r);
        const bool changed = r.group != group || r.when != when;
        if (changed && run < 0) run = i;
        if (!changed && run >= 0) { emit dataChanged(index(run), index(i - 1), roles); run = -1; }
    }
    if (run >= 0) emit dataChanged(index(run), index(i - 1), roles);
    return i;
}

HistoryStore::HistoryStore(SidecarService* sidecar, QObject* parent)
    : QObject(parent), sidecar_(sidecar), rows_(new HistoryRows(this)),
      clock_([] { return QDateTime::currentDateTime(); }) {
    rows_->canMore = [this] { return more_ && pending_ == Pending::None && !replacing_ && rows_->count() > 0; };
    rows_->more = [this] { loadMore(); };
    clockTimer_.setSingleShot(true);
    connect(&clockTimer_, &QTimer::timeout, this, &HistoryStore::checkClock);
    reconcileSoon_.setSingleShot(true);
    reconcileSoon_.setInterval(500);
    connect(&reconcileSoon_, &QTimer::timeout, this, [this] { askPage(Pending::Reconcile); });
    connect(sidecar_, &SidecarService::notified, this, [this](const QString& method, const QJsonObject& p) {
        if (method == QLatin1String("history/added")) added(p.value("entry").toObject());
        else if (method == QLatin1String("history/removed")) removed(p.value("id").toInteger());
        else if (method == QLatin1String("history/cleared")) cleared();
        else if (method == QLatin1String("history/renamed")) renamed(p.value("from").toString(), p.value("to").toString());
    });
    connect(sidecar_, &SidecarService::readyChanged, this, [this] { if (sidecar_->ready()) refresh(); });
    connect(sidecar_, &SidecarService::libraryChanged, this, [this] {
        if (failed_ != Pending::None)
            askPage(failed_ == Pending::More ? Pending::More : loaded_ ? Pending::Reconcile : Pending::First);
        if (profilesFailed_) askProfiles();
    });
    connect(sidecar_, &SidecarService::libraryDelta, this, [this](const QJsonObject& d) {
        const QJsonObject tracks = d.value("tracks").toObject();
        picturesOf(tracks);
        if (loaded_ && touchesShown(tracks)) reconcileSoon_.start();
    });
}

void HistoryStore::setProfile(const QString& p) {
    if (p == profile_) return;
    profile_ = p;
    emit profileChanged();
    askPage(Pending::First);
}

void HistoryStore::refresh() {
    askProfiles();
    askPage(loaded_ ? Pending::Reconcile : Pending::First);
}

void HistoryStore::renamed(const QString& from, const QString& to) {
    if (!from.isEmpty() && profile_ == from) {
        profile_ = to;
        emit profileChanged();
    }
    refresh();
}

void HistoryStore::loadMore() { askPage(Pending::More); }

void HistoryStore::followMerge(const QString& merge) {
    if (merge == merge_) return;
    const bool first = merge_.isEmpty();
    merge_ = merge;
    if (!first && loaded_) askPage(Pending::Reconcile);
}

QVariantMap HistoryStore::trackAt(int row) const {
    const auto& rows = rows_->rows();
    return row >= 0 && row < rows.size() ? rows[row].track.toVariantMap() : QVariantMap();
}

void HistoryStore::clear() { sidecar_->call("history/clear"); }

void HistoryStore::remove(qint64 id) { sidecar_->call("history/remove", {{"id", id}}); }

void HistoryStore::askProfiles() {
    auto* c = sidecar_->call("history/profiles");
    connect(c, &RpcCall::finished, this, [this](const QJsonValue& r) {
        profilesFailed_ = false;
        QStringList list;
        for (const QJsonValue& v : r.toObject().value("profiles").toArray()) list << v.toString();
        if (list == profiles_) return;
        profiles_ = list;
        emit profilesChanged();
    });
    connect(c, &RpcCall::failed, this, [this](int, const QString&) { profilesFailed_ = true; });
}

void HistoryStore::askPage(Pending kind) {
    const auto& rows = rows_->rows();
    if (kind == Pending::More && (pending_ != Pending::None || !more_ || rows.isEmpty())) return;
    if (kind == Pending::Reconcile && !loaded_) kind = Pending::First;
    if (kind == Pending::Reconcile && pending_ == Pending::First) return;
    if (kind == Pending::Reconcile && pending_ == Pending::More) { reconcileAfterPage_ = true; return; }
    if (kind != Pending::More) ++gen_;
    QJsonObject p{{"limit", kind == Pending::Reconcile ? qBound(kPage, int(rows.size()), kReconcileMax) : kPage}};
    if (!profile_.isEmpty()) p.insert("profile", profile_);
    if (kind == Pending::More) p.insert("before", QJsonObject{{"at", rows.last().at}, {"id", rows.last().id}});
    setPending(kind);
    const int gen = gen_;
    auto* c = sidecar_->call("history/page", p);
    connect(c, &RpcCall::finished, this, [this, gen, kind](const QJsonValue& r) {
        if (gen != gen_) return;
        setPending(Pending::None);
        failed_ = Pending::None;
        if (kind == Pending::Reconcile) applyReconcile(r.toObject());
        else applyPage(r.toObject(), kind == Pending::First);
        if (std::exchange(reconcileAfterPage_, false)) askPage(Pending::Reconcile);
    });
    connect(c, &RpcCall::failed, this, [this, gen, kind](int, const QString&) {
        if (gen != gen_) return;
        setPending(Pending::None);
        failed_ = kind;
        if (std::exchange(reconcileAfterPage_, false)) askPage(Pending::Reconcile);
    });
}

void HistoryStore::applyPage(const QJsonObject& answer, bool first) {
    checkClock();
    if (first) ids_.clear();
    QList<HistoryRow> page;
    for (const QJsonValue& v : answer.value("rows").toArray()) {
        HistoryRow r = rowOf(v.toObject());
        if (ids_.contains(r.id)) continue;
        ids_.insert(r.id);
        label(r);
        page.append(std::move(r));
    }
    if (first) {
        replacing_ = true;
        rows_->replace(std::move(page));
        replacing_ = false;
    }
    else rows_->insertAt(rows_->count(), std::move(page));
    loaded_ = true;
    setMore(answer.value("more").toBool());
    armClock();
}

void HistoryStore::applyReconcile(const QJsonObject& answer) {
    checkClock();
    QList<HistoryRow> fresh;
    QSet<qint64> freshIds;
    for (const QJsonValue& v : answer.value("rows").toArray()) {
        HistoryRow r = rowOf(v.toObject());
        if (freshIds.contains(r.id)) continue;
        freshIds.insert(r.id);
        label(r);
        fresh.append(std::move(r));
    }
    const bool answerMore = answer.value("more").toBool();
    const auto covered = [&](const HistoryRow& r) {
        return !answerMore || fresh.isEmpty() || !newer(fresh.last().at, fresh.last().id, r.at, r.id);
    };
    for (int i = rows_->count() - 1; i >= 0; --i) {
        const HistoryRow& r = rows_->rows()[i];
        if (covered(r) && !freshIds.contains(r.id)) { ids_.remove(r.id); rows_->removeAt(i); }
    }
    QList<int> changed;
    QList<HistoryRow> toInsert;
    for (HistoryRow& f : fresh) {
        const auto& rows = rows_->rows();
        if (ids_.contains(f.id)) {
            const int place = rows_->placeOf(f.at, f.id);
            if (place < rows.size() && rows[place].id == f.id) {
                if (rows_->update(place, std::move(f))) changed << place;
                continue;
            }
            for (int i = 0; i < rows.size(); ++i)
                if (rows[i].id == f.id) { rows_->removeAt(i); break; }
            ids_.remove(f.id);
        }
        toInsert << std::move(f);
    }
    std::sort(changed.begin(), changed.end());
    rows_->changed(changed);
    for (HistoryRow& f : toInsert) {
        ids_.insert(f.id);
        rows_->insertAt(rows_->placeOf(f.at, f.id), {std::move(f)});
    }
    const auto& rows = rows_->rows();
    if (!answerMore) setMore(false);
    else if (!rows.isEmpty() && covered(rows.last())) setMore(true);
    armClock();
}

void HistoryStore::added(const QJsonObject& entry) {
    const QString profile = entry.value("profile").toString();
    if (!profiles_.contains(profile)) askProfiles();
    if (!loaded_ || pending_ == Pending::First) return;
    if (!profile_.isEmpty() && profile != profile_) return;
    HistoryRow r = rowOf(entry);
    if (ids_.contains(r.id)) return;
    const int place = rows_->placeOf(r.at, r.id);
    if (place == rows_->count() && more_) return;
    checkClock();
    label(r);
    ids_.insert(r.id);
    rows_->insertAt(place, {std::move(r)});
    armClock();
}

void HistoryStore::removed(qint64 id) {
    if (!ids_.remove(id)) return;
    const auto& rows = rows_->rows();
    for (int i = 0; i < rows.size(); ++i)
        if (rows[i].id == id) { rows_->removeAt(i); return; }
}

void HistoryStore::cleared() {
    ids_.clear();
    rows_->clear();
    setMore(false);
    if (!profiles_.isEmpty()) { profiles_.clear(); emit profilesChanged(); }
    if (!profile_.isEmpty()) { profile_.clear(); emit profileChanged(); }
    clockTimer_.stop();
}

void HistoryStore::setMore(bool on) {
    if (on == more_) return;
    more_ = on;
    emit moreChanged();
}

void HistoryStore::setPending(Pending p) {
    const bool was = loading();
    pending_ = p;
    if (loading() != was) emit loadingChanged();
}

HistoryRow HistoryStore::rowOf(const QJsonObject& e) {
    HistoryRow r;
    r.id = e.value("id").toInteger();
    r.at = e.value("at").toDouble();
    r.track = e.value("track").toObject();
    QStringList artists;
    for (const QJsonValue& a : r.track.value("artists").toArray())
        if (!a.toString().isEmpty()) artists << a.toString();
    r.artist = artists.isEmpty() ? r.track.value("channel").toString() : artists.join(QStringLiteral(", "));
    r.source = e.value("source").toString();
    r.profile = e.value("profile").toString();
    return r;
}

void HistoryStore::label(HistoryRow& r) {
    static const QString today = QStringLiteral("Today"), yesterday = QStringLiteral("Yesterday"),
                         thisWeek = QStringLiteral("This week"), lastWeek = QStringLiteral("Last week");
    const QDateTime t = QDateTime::fromMSecsSinceEpoch(qint64(r.at));
    const QDate d = t.date();
    const QString time = english().toString(t.time(), timeFormat());
    if (d > labelledOn_) { r.group = today; r.when = dateText(d); }
    else if (d == labelledOn_) { r.group = today; r.when = time; }
    else if (d == labelledOn_.addDays(-1)) { r.group = yesterday; r.when = time; }
    else if (d >= labelledWeek_) {
        r.group = thisWeek;
        r.when = english().dayName(d.dayOfWeek(), QLocale::ShortFormat) + QLatin1Char(' ') + time;
    } else {
        if (d >= labelledWeek_.addDays(-7)) r.group = lastWeek;
        else {
            QString& month = months_[d.year() * 12 + d.month()];
            if (month.isEmpty())
                month = english().standaloneMonthName(d.month()) + QLatin1Char(' ') + QString::number(d.year());
            r.group = month;
        }
        r.when = dateText(d);
    }
}

bool HistoryStore::touchesShown(const QJsonObject& tracks) const {
    QHash<QString, QString> songOf;
    for (const QJsonValue& v : tracks.value("upsert").toArray()) {
        const QJsonObject t = v.toObject();
        const QString id = t.value("id").toString(), song = t.value("songId").toString();
        if (!id.isEmpty()) songOf.insert(id, song.isEmpty() ? QStringLiteral("song:") + id : song);
    }
    for (const QJsonValue& v : tracks.value("remove").toArray()) songOf.insert(v.toString(), QString());
    if (songOf.isEmpty()) return false;
    for (const HistoryRow& r : rows_->rows()) {
        const auto it = songOf.constFind(r.track.value(QLatin1String("id")).toString());
        if (it != songOf.cend() && (it->isEmpty() || *it != r.track.value(QLatin1String("songId")).toString()))
            return true;
    }
    return false;
}

void HistoryStore::picturesOf(const QJsonObject& tracks) {
    QSet<QString> ids;
    for (const QJsonValue& v : tracks.value("upsert").toArray()) ids.insert(v.toObject().value("id").toString());
    for (const QJsonValue& v : tracks.value("remove").toArray()) ids.insert(v.toString());
    ids.remove(QString());
    if (ids.isEmpty()) return;
    QList<int> hit;
    const auto& rows = rows_->rows();
    for (int i = 0; i < rows.size(); ++i)
        if (ids.contains(rows[i].track.value(QLatin1String("id")).toString())) hit << i;
    rows_->changed(hit, {HistoryRows::Thumbnail});
}

void HistoryStore::picturesMoved() {
    if (rows_->count() == 0) return;
    emit rows_->dataChanged(rows_->index(0), rows_->index(rows_->count() - 1), {HistoryRows::Thumbnail});
}

void HistoryStore::relabel(double stopAt) {
    relabelled_ = rows_->relabel([this](HistoryRow& r) { label(r); }, stopAt);
}

void HistoryStore::checkClock() {
    const QDateTime now = clock_();
    const QDate today = now.date();
    const int offset = now.offsetFromUtc();
    if (today != labelledOn_ || offset != labelledOffset_) {
        const bool forward = labelledOn_.isValid() && offset == labelledOffset_ && today > labelledOn_;
        const double stopAt = forward ? double(labelledWeek_.addDays(-7).startOfDay().toMSecsSinceEpoch()) : kAll;
        labelledOn_ = today;
        labelledWeek_ = today.addDays(-((today.dayOfWeek() - int(QLocale().firstDayOfWeek()) + 7) % 7));
        labelledOffset_ = offset;
        relabel(stopAt);
    }
    armClock();
}

void HistoryStore::armClock() {
    if (rows_->count() == 0) { clockTimer_.stop(); return; }
    const QDateTime now = clock_();
    const qint64 toMidnight = now.msecsTo(now.date().addDays(1).startOfDay());
    clockTimer_.start(int(qBound(qint64(1), toMidnight, qint64(kClockMs))));
}
