#include "MprisService.h"
#include "Edition.h"
#include "../media/PictureSigner.h"
#include "SingleInstance.h"

#include <QCoreApplication>
#include <QDBusConnection>
#include <QDBusMessage>
#include <QRegularExpression>
#include <QUrl>
#include <QWindow>

#include "PlaybackCoordinator.h"
#include "PlayerState.h"

MprisService::MprisService(PlaybackCoordinator* player, PlayerState* state, const PictureSigner* signer,
                           QObject* parent)
    : QObject(parent), player_(player), state_(state), signer_(signer) {
    new MprisRootAdaptor(this);
    auto* pa = new MprisPlayerAdaptor(this);

    auto bus = QDBusConnection::sessionBus();
    const QString name = QStringLiteral("org.mpris.MediaPlayer2.") + meloBusName();
    if (!bus.registerService(name))
        bus.registerService(name + QStringLiteral(".instance%1").arg(QCoreApplication::applicationPid()));
    bus.registerObject(QStringLiteral("/org/mpris/MediaPlayer2"), this,
                       QDBusConnection::ExportAdaptors);

    connect(player_, &PlaybackCoordinator::seeked, this, [pa](double seconds) {
        emit pa->Seeked(qlonglong(qMax(0.0, seconds) * 1000000.0));
    });

    connect(state_, &PlayerState::trackChanged, this, [this] {
        propertiesChanged(QStringLiteral("org.mpris.MediaPlayer2.Player"),
                          {{QStringLiteral("Metadata"), metadata()}});
    });
    connect(state_, &PlayerState::durationChanged, this, [this] {
        propertiesChanged(QStringLiteral("org.mpris.MediaPlayer2.Player"),
                          {{QStringLiteral("Metadata"), metadata()}});
    });
    connect(state_, &PlayerState::liveChanged, this, [this, pa] {
        const bool can = pa->canSeek();
        if (can == canSeek_) return;
        canSeek_ = can;
        propertiesChanged(QStringLiteral("org.mpris.MediaPlayer2.Player"), {{QStringLiteral("CanSeek"), can}});
    });
    auto pushStatus = [this, pa] {
        propertiesChanged(QStringLiteral("org.mpris.MediaPlayer2.Player"),
                          {{QStringLiteral("PlaybackStatus"), pa->playbackStatus()}});
    };
    connect(state_, &PlayerState::isPlayingChanged, this, pushStatus);
    connect(state_, &PlayerState::volumeChanged, this, [this] {
        propertiesChanged(QStringLiteral("org.mpris.MediaPlayer2.Player"),
                          {{QStringLiteral("Volume"), state_->volume()}});
    });
    connect(state_, &PlayerState::shuffleChanged, this, [this, pa] {
        propertiesChanged(QStringLiteral("org.mpris.MediaPlayer2.Player"),
                          {{QStringLiteral("Shuffle"), pa->shuffle()}});
    });
    connect(state_, &PlayerState::repeatChanged, this, [this, pa] {
        propertiesChanged(QStringLiteral("org.mpris.MediaPlayer2.Player"),
                          {{QStringLiteral("LoopStatus"), pa->loopStatus()}});
    });
}

bool MprisPlayerAdaptor::shuffle() const { return s_->state()->shuffle(); }
void MprisPlayerAdaptor::setShuffle(bool on) { s_->state()->setShuffle(on); }

QString MprisPlayerAdaptor::loopStatus() const {
    switch (s_->state()->repeat()) {
        case PlayerState::RepeatOne: return QStringLiteral("Track");
        case PlayerState::RepeatAll: return QStringLiteral("Playlist");
        default: return QStringLiteral("None");
    }
}

void MprisPlayerAdaptor::setLoopStatus(const QString& s) {
    if (s == QLatin1String("None")) s_->state()->setRepeat(PlayerState::RepeatOff);
    else if (s == QLatin1String("Track")) s_->state()->setRepeat(PlayerState::RepeatOne);
    else if (s == QLatin1String("Playlist")) s_->state()->setRepeat(PlayerState::RepeatAll);
}

QVariantMap MprisService::metadata() const {
    QVariantMap m;
    if (!state_->hasTrack()) return m;
    const Track t = state_->currentTrack();
    QString safe = t.id;
    safe.replace(QRegularExpression(QStringLiteral("[^A-Za-z0-9]")), QStringLiteral("_"));
    m[QStringLiteral("mpris:trackid")] =
        QVariant::fromValue(QDBusObjectPath(QStringLiteral("/org/melo/track/") + safe));
    if (state_->duration() > 0)
        m[QStringLiteral("mpris:length")] = qlonglong(state_->duration() * 1000000.0);
    const QString art = signer_ ? signer_->shareable(t.thumbnail)
                      : t.thumbnail.startsWith('/') ? QUrl::fromLocalFile(t.thumbnail).toString() : t.thumbnail;
    if (!art.isEmpty()) m[QStringLiteral("mpris:artUrl")] = art;
    const QString song = state_->live() ? state_->streamTitle() : QString();
    const qsizetype dash = song.indexOf(QLatin1String(" - "));
    if (!song.isEmpty()) {
        m[QStringLiteral("xesam:title")] = dash > 0 ? song.mid(dash + 3) : song;
        m[QStringLiteral("xesam:artist")] = QStringList{dash > 0 ? song.left(dash) : t.titleShown()};
        m[QStringLiteral("xesam:album")] = t.titleShown();
        return m;
    }
    m[QStringLiteral("xesam:title")] = t.titleShown();
    m[QStringLiteral("xesam:artist")] = QStringList{t.artistShown()};
    return m;
}

void MprisService::propertiesChanged(const QString& iface, const QVariantMap& props) {
    QDBusMessage msg = QDBusMessage::createSignal(
        QStringLiteral("/org/mpris/MediaPlayer2"),
        QStringLiteral("org.freedesktop.DBus.Properties"),
        QStringLiteral("PropertiesChanged"));
    msg << iface << props << QStringList();
    QDBusConnection::sessionBus().send(msg);
}

void MprisRootAdaptor::Raise() {
    meloRaiseWindow(s_->window());
}

void MprisRootAdaptor::Quit() { QCoreApplication::quit(); }

QString MprisPlayerAdaptor::playbackStatus() const {
    if (!s_->state()->hasTrack()) return QStringLiteral("Stopped");
    return s_->state()->isPlaying() ? QStringLiteral("Playing") : QStringLiteral("Paused");
}

double MprisPlayerAdaptor::volume() const { return s_->state()->volume(); }

void MprisPlayerAdaptor::setVolume(double v) {
    s_->player()->setVolume(qBound(0.0, v, 1.0));
}

qlonglong MprisPlayerAdaptor::position() const {
    return qlonglong(s_->state()->position() * 1000000.0);
}

void MprisPlayerAdaptor::Next() { s_->player()->next(); }
void MprisPlayerAdaptor::Previous() { s_->player()->previous(); }

void MprisPlayerAdaptor::Pause() {
    if (s_->state()->isPlaying()) s_->player()->togglePlay();
}

void MprisPlayerAdaptor::PlayPause() { s_->player()->togglePlay(); }

void MprisPlayerAdaptor::Stop() { s_->player()->stop(); }

void MprisPlayerAdaptor::Play() {
    if (!s_->state()->isPlaying()) s_->player()->togglePlay();
}

bool MprisPlayerAdaptor::canSeek() const {
    return !s_->state()->live() || s_->state()->liveWindow() > 0;
}

void MprisPlayerAdaptor::Seek(qlonglong offsetUs) {
    const double target = s_->state()->position() + offsetUs / 1000000.0;
    s_->player()->seek(qMax(0.0, target));
    emit Seeked(qlonglong(qMax(0.0, target) * 1000000.0));
}

void MprisPlayerAdaptor::SetPosition(const QDBusObjectPath&, qlonglong positionUs) {
    const double target = positionUs / 1000000.0;
    s_->player()->seek(target);
    emit Seeked(positionUs);
}
