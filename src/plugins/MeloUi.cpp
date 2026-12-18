#include "MeloUi.h"
#include "PlayerState.h"
#include "PlaybackCoordinator.h"
#include "SidecarService.h"
#include "RpcClient.h"
#include "QueueModel.h"
#include "SuggestionsModel.h"
#include "SpectrumSource.h"

#include <QJsonObject>
#include <cstdio>
#include <utility>

MeloUiPlayer::MeloUiPlayer(PlayerState* state, PlaybackCoordinator* coord, QObject* parent)
    : QObject(parent), state_(state), coord_(coord) {
    if (!state_) return;
    for (auto sig : { &PlayerState::trackChanged, &PlayerState::isPlayingChanged,
                      &PlayerState::positionChanged, &PlayerState::durationChanged,
                      &PlayerState::volumeChanged, &PlayerState::loadingChanged,
                      &PlayerState::balanceChanged, &PlayerState::shuffleChanged,
                      &PlayerState::repeatChanged })
        connect(state_, sig, this, &MeloUiPlayer::changed);
}

bool MeloUiPlayer::playing() const    { return state_ && state_->isPlaying(); }
bool MeloUiPlayer::loading() const    { return state_ && state_->loading(); }
double MeloUiPlayer::position() const { return state_ ? state_->position() : 0.0; }
double MeloUiPlayer::duration() const { return state_ ? state_->duration() : 0.0; }
QString MeloUiPlayer::title() const   { return state_ ? state_->trackTitle() : QString(); }
QString MeloUiPlayer::channel() const { return state_ ? state_->trackChannel() : QString(); }
bool MeloUiPlayer::hasTrack() const   { return state_ && state_->hasTrack(); }
QString MeloUiPlayer::trackId() const { return state_ && state_->hasTrack() ? state_->currentTrack().id : QString(); }
QString MeloUiPlayer::source() const {
    if (!state_ || !state_->hasTrack()) return QString();
    const QString s = state_->currentTrack().source;
    return s.isEmpty() ? QStringLiteral("youtube") : s;
}
double MeloUiPlayer::volume() const   { return state_ ? state_->volume() : 0.0; }
double MeloUiPlayer::balance() const  { return state_ ? state_->balance() : 0.0; }
bool MeloUiPlayer::shuffle() const    { return state_ && state_->shuffle(); }
int MeloUiPlayer::repeat() const      { return state_ ? state_->repeat() : 0; }

void MeloUiPlayer::play()  { if (coord_ && !playing()) coord_->playBuiltin(); }
void MeloUiPlayer::pause() { if (coord_ && playing()) coord_->pauseBuiltin(); }
void MeloUiPlayer::stop()  { if (coord_) coord_->stopBuiltin(); }
void MeloUiPlayer::next()  { if (coord_) coord_->nextBuiltin(); }
void MeloUiPlayer::prev()  { if (coord_) coord_->previousBuiltin(); }
void MeloUiPlayer::seek(double seconds) {
    if (!coord_ || !qIsFinite(seconds)) return;
    double s = qMax(0.0, seconds);
    const double d = duration();
    if (d > 0.0 && s > d) s = d;
    coord_->seek(s);
}
void MeloUiPlayer::setVolume(double v)  { if (coord_) coord_->setVolume(qBound(0.0, v, 1.0)); }
void MeloUiPlayer::setBalance(double v) {
    if (!coord_ || !qIsFinite(v)) return;
    coord_->setBalance(qBound(-1.0, v, 1.0));
}
void MeloUiPlayer::setShuffle(bool on) { if (state_) state_->setShuffle(on); }
void MeloUiPlayer::setRepeat(int mode) {
    if (state_) state_->setRepeat(qBound(int(PlayerState::RepeatOff), mode,
                                         int(PlayerState::RepeatAll)));
}

MeloUiSettings::MeloUiSettings(QString pluginId, SidecarService* sidecar, QObject* parent)
    : QObject(parent), id_(std::move(pluginId)), sidecar_(sidecar) {
    if (!sidecar_) return;
    connect(sidecar_, &SidecarService::readyChanged, this, [this] {
        if (refreshWanted_ && sidecar_->ready()) refresh();
    });
}

QVariant MeloUiSettings::get(const QString& key) const { return values_.value(key); }

void MeloUiSettings::set(const QString& key, const QVariant& value) {
    const quint64 seq = nextSeq_++;
    pending_.insert(key, Pending{ seq, value });

    if (!sidecar_) { onWriteFailed(seq, key); return; }

    auto* c = sidecar_->call(QStringLiteral("plugins/setOwnSetting"),
                             QJsonObject{ {"id", id_}, {"key", key},
                                          {"value", QJsonValue::fromVariant(value)} });
    connect(c, &RpcCall::finished, this, [this, seq, key](const QJsonValue& r) {
        onWriteReply(seq, key, r.toObject());
    });
    connect(c, &RpcCall::failed, this, [this, seq, key](int, const QString&) {
        onWriteFailed(seq, key);
    });

    recompute();
}

void MeloUiSettings::refresh() {
    refreshWanted_ = true;
    if (!sidecar_) {
        std::fprintf(stderr, "[melo] plugin %s: settings refresh with no sidecar — "
                             "values stays empty\n", id_.toUtf8().constData());
        return;
    }
    const quint64 seq = nextSeq_++;
    auto* c = sidecar_->call(QStringLiteral("plugins/getSettings"),
                             QJsonObject{ {"id", id_} });
    connect(c, &RpcCall::finished, this, [this, seq](const QJsonValue& r) {
        const QJsonValue v = r.toObject().value(QStringLiteral("values"));
        if (!v.isObject()) {
            std::fprintf(stderr, "[melo] plugin %s: getSettings reply carried no values\n",
                         id_.toUtf8().constData());
            return;
        }
        refreshWanted_ = false;
        applyRemote(v.toObject().toVariantMap(), seq);
    });
    connect(c, &RpcCall::failed, this, [this](int, const QString& m) {
        std::fprintf(stderr, "[melo] plugin %s: settings refresh failed: %s\n",
                     id_.toUtf8().constData(), m.toUtf8().constData());
    });
}

void MeloUiSettings::onWriteReply(quint64 seq, const QString& key, const QJsonObject& reply) {
    const QJsonValue v = reply.value(QStringLiteral("values"));
    if (v.isObject()) applyRemote(v.toObject().toVariantMap(), seq);
    const auto it = pending_.constFind(key);
    if (it != pending_.cend() && it->seq == seq) pending_.erase(it);
    recompute();
}

void MeloUiSettings::onWriteFailed(quint64 seq, const QString& key) {
    const auto it = pending_.constFind(key);
    if (it != pending_.cend() && it->seq == seq) pending_.erase(it);
    recompute();
}

void MeloUiSettings::applyRemote(const QVariantMap& v, quint64 seq) {
    if (seq < lastRemoteSeq_) return;
    remote_ = v;
    lastRemoteSeq_ = seq;
    recompute();
}

void MeloUiSettings::recompute() {
    QVariantMap merged = remote_;
    for (auto it = pending_.cbegin(); it != pending_.cend(); ++it)
        merged.insert(it.key(), it->value);
    if (merged == values_) return;
    values_ = std::move(merged);
    emit changed();
}

MeloUiQueue::MeloUiQueue(QueueModel* queue, PlaybackCoordinator* coord, QObject* parent)
    : QObject(parent), queue_(queue), coord_(coord) {
    if (!queue_) return;
    connect(queue_, &QueueModel::currentIndexChanged, this, &MeloUiQueue::changed);
    connect(queue_, &QueueModel::countChanged, this, &MeloUiQueue::changed);
    view_ = new MeloUiQueueView(queue_, this);
}

QObject* MeloUiQueue::model() const { return view_.data(); }
void MeloUiQueue::setOnServer(std::function<bool(const QString& url)> f) { if (view_) view_->setOnServer(std::move(f)); }
int MeloUiQueue::currentIndex() const { return queue_ ? queue_->currentIndex() : -1; }
int MeloUiQueue::count() const { return queue_ ? queue_->count() : 0; }

void MeloUiQueue::jumpTo(int i)            { if (coord_) coord_->jumpQueue(i); }
void MeloUiQueue::removeAt(int i)          { if (coord_) coord_->removeFromQueue(i); }
void MeloUiQueue::move(int from, int to)   { if (coord_) coord_->reorderQueue(from, to); }
void MeloUiQueue::clear()                  { if (coord_) coord_->clearQueue(); }

MeloUiSuggestions::MeloUiSuggestions(SuggestionsModel* suggestions,
                                     PlaybackCoordinator* coord, QObject* parent)
    : QObject(parent), suggestions_(suggestions), coord_(coord) {
    if (!suggestions_) return;
    connect(suggestions_, &SuggestionsModel::countChanged,
            this, &MeloUiSuggestions::changed);
    view_ = new MeloUiSuggestionsView(suggestions_, this);
}

QObject* MeloUiSuggestions::model() const { return view_.data(); }
int MeloUiSuggestions::count() const { return suggestions_ ? suggestions_->count() : 0; }
void MeloUiSuggestions::play(int i) { if (coord_) coord_->playSuggestion(i); }

MeloUiEq::MeloUiEq(PlaybackCoordinator* coord, QObject* parent)
    : QObject(parent), coord_(coord) {
    if (coord_) connect(coord_, &PlaybackCoordinator::eqChanged, this, &MeloUiEq::changed);
}

QVariantList MeloUiEq::bands() const {
    if (coord_) return coord_->eqBands();
    return QVariantList{ 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0 };
}

double MeloUiEq::preamp() const { return coord_ ? coord_->preamp() : 0.0; }

void MeloUiEq::setBand(int index, double db) {
    if (index < 0 || index > 9 || !qIsFinite(db)) return;
    if (coord_) coord_->setEqBand(index, qBound(-24.0, db, 12.0));
}

void MeloUiEq::setPreamp(double db) {
    if (!qIsFinite(db)) return;
    if (coord_) coord_->setPreamp(qBound(-12.0, db, 12.0));
}

MeloUiSpectrum::MeloUiSpectrum(SpectrumSource* src, QObject* parent)
    : QObject(parent), src_(src) {
    if (src_) connect(src_, &SpectrumSource::updated, this, &MeloUiSpectrum::updated);
}

QVariantList MeloUiSpectrum::bins() const { return src_ ? src_->bins() : QVariantList(); }
QVariantList MeloUiSpectrum::wave() const { return src_ ? src_->wave() : QVariantList(); }
int MeloUiSpectrum::binCount() const      { return src_ ? src_->binCount() : 0; }
int MeloUiSpectrum::waveCount() const     { return src_ ? src_->waveCount() : 0; }

MeloUiWindow::MeloUiWindow(QString id, PluginWindowBackend* backend, QObject* parent)
    : QObject(parent), id_(std::move(id)), backend_(backend) {}

int MeloUiWindow::x() const      { return backend_ ? backend_->pluginWindowRect(id_).x() : 0; }
int MeloUiWindow::y() const      { return backend_ ? backend_->pluginWindowRect(id_).y() : 0; }
int MeloUiWindow::width() const  { return backend_ ? backend_->pluginWindowRect(id_).width() : 0; }
int MeloUiWindow::height() const { return backend_ ? backend_->pluginWindowRect(id_).height() : 0; }
bool MeloUiWindow::visible() const { return backend_ && backend_->pluginWindowShown(id_); }
bool MeloUiWindow::shaded() const  { return backend_ && backend_->pluginWindowShaded(id_); }

void MeloUiWindow::show()        { if (backend_) backend_->setPluginWindowShown(id_, true); }
void MeloUiWindow::hide()        { if (backend_) backend_->setPluginWindowShown(id_, false); }
void MeloUiWindow::toggleShade() { if (backend_) backend_->togglePluginWindowShade(id_); }
void MeloUiWindow::startDrag()   { if (backend_) backend_->startPluginWindowDrag(id_); }
void MeloUiWindow::startResize() { if (backend_) backend_->startPluginWindowResize(id_); }
void MeloUiWindow::setShape(const QVariantList& polygons) {
    if (backend_) backend_->setPluginWindowShape(id_, polygons);
}

MeloUiTheme* MeloUiTheme::instance() {
    static MeloUiTheme* t = new MeloUiTheme();
    return t;
}

void MeloUiTheme::apply(const QVariantMap& values) {
    if (values == values_) return;
    values_ = values;
    emit changed();
}

MeloUi::MeloUi(QString pluginId, QString pluginDir, PlayerState* state,
               PlaybackCoordinator* coord, SidecarService* sidecar,
               QueueModel* queue, SuggestionsModel* suggestions,
               SpectrumSource* spectrum, QObject* parent)
    : QObject(parent), id_(std::move(pluginId)), dir_(std::move(pluginDir)),
      player_(new MeloUiPlayer(state, coord, this)),
      settings_(new MeloUiSettings(id_, sidecar, this)),
      queue_(new MeloUiQueue(queue, coord, this)),
      suggestions_(new MeloUiSuggestions(suggestions, coord, this)),
      eq_(new MeloUiEq(coord, this)),
      spectrum_(new MeloUiSpectrum(spectrum, this)),
      app_(new MeloUiApp(this)) {
    archives_ = new MeloUiArchives(
        id_,
        [s = QPointer<MeloUiSettings>(settings_)](const QString& key) -> QString {
            return s ? s->get(key).toString() : QString();
        },
        this);
    connect(settings_, &MeloUiSettings::changed, archives_,
            [this] { if (archives_) archives_->refresh(); });
}

void MeloUi::setSettingsSchema(const QJsonArray& settings) {
    if (archives_) archives_->setSchema(settings);
}

void MeloUi::setWindows(const QVariantMap& windows) {
    if (windows_ == windows) return;
    windows_ = windows;
    emit windowsChanged();
}
