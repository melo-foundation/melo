#include "PlaybackCoordinator.h"
#include "AudioEngine.h"
#include "SidecarService.h"
#include "RpcClient.h"
#include "PlayerState.h"
#include "QueueModel.h"
#include "SuggestionsModel.h"
#include "SettingsStore.h"
#include "VideoRequest.h"
#include "LogClock.h"
#include "AvSync.h"
#include "AutoEqLibrary.h"
#include "PlayLine.h"
#include "SignalPathRows.h"
#include <cstdio>
#include <QCoreApplication>
#include <QPointer>
#include "TrackVideoId.h"
#include <QThreadPool>
#include <QNetworkInformation>
#include <QUrl>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QRegularExpression>
#include "PcmHead.h"
#ifdef Q_OS_UNIX
#include <cerrno>
#include <csignal>
#include <unistd.h>
#endif

#include <QDateTime>
#include <QFile>
#include <QFileInfo>
#include <QStringDecoder>
#include <memory>
#include <QJsonArray>
#include <QRandomGenerator>
#include <algorithm>
#include <utility>
#include <cmath>
#include <cstdio>

static constexpr int kPluginResolveMs = 35000;
static constexpr int kCopyChainMs = 100000;
static constexpr double kCopyFadeSeconds = 2.0;
static constexpr double kExtraMinS = 3.0;
static constexpr double kExtrasAheadS = 8.0;
static constexpr double kIntroGraceS = 3.0;

static Track withShownNames(Track t, const Track& current) {
    if (current.id == t.id) {
        t.shownTitle = current.shownTitle;
        t.shownArtist = current.shownArtist;
    }
    return t;
}

static QString ytIdOf(const Track& t) {
    return youtubeVideoOf(t.id, t.source, t.youtubeId);
}

static constexpr int kPluginUnavailable = -32050;

static bool isPluginTrack(const Track& t) {
    return !t.source.isEmpty() && t.source != QLatin1String("youtube") && !t.id.startsWith(QLatin1String("local-"));
}

static QString ownStreamKey(const Track& t) {
    if (isPluginTrack(t)) return t.source + u':' + t.id;
    const QString yt = ytIdOf(t);
    return yt.isEmpty() ? QString() : QStringLiteral("youtube:") + yt;
}

static QString copyKeyOf(const Track& t, const QJsonObject& res) {
    const QString key = res["copy"].toObject()["key"].toString();
    if (!key.isEmpty()) return key;
    if (res["url"].toString().startsWith(QLatin1String("file:"))) return QStringLiteral("downloaded:") + t.id;
    return ownStreamKey(t);
}

static bool isOwnCopy(const Track& t, const QString& copyKey) {
    return !copyKey.isEmpty() && (copyKey == ownStreamKey(t) || copyKey == QStringLiteral("downloaded:") + t.id);
}

static bool isVideoVersion(const QString& copyKey) { return copyKey.startsWith(QLatin1String("link:")); }

static QString sponsorVideoOf(const Track& t, const QString& copyKey) {
    if (copyKey.startsWith(QLatin1String("youtube:"))) return copyKey.mid(8);
    const bool youtubeTrack = (t.source.isEmpty() || t.source == QLatin1String("youtube"))
                              && !t.id.startsWith(QLatin1String("local-"));
    return youtubeTrack && copyKey == QStringLiteral("downloaded:") + t.id ? t.id : QString();
}


static QString nameOf(const Track& t) { return t.title.isEmpty() ? t.id : t.title; }

static bool offlineNow() {
    static const bool loaded = QNetworkInformation::loadBackendByFeatures(QNetworkInformation::Feature::Reachability);
    const auto* n = QNetworkInformation::instance();
    return loaded && n && n->reachability() == QNetworkInformation::Reachability::Disconnected;
}

static void lineUpWindow(const QJsonArray& map, double duration, double* at, double* window, double* around) {
    const double dur = duration > 0 ? duration : 90;
    double from = 0, len = dur;
    *around = 0;
    if (!map.isEmpty()) {
        len = -1;
        for (const auto& v : map) {
            const QJsonObject g = v.toObject();
            const double f = g["from"].toDouble(), to = g["to"].toDouble() > f ? g["to"].toDouble() : std::max(dur, f + 4);
            if (to - f > len) { len = to - f; from = f; *around = g["videoAt"].toDouble() - f; }
        }
    }
    *window = std::min(20.0, std::max(4.0, len * 0.5));
    *at = map.isEmpty() ? std::clamp(dur * 0.3, 0.0, 45.0) : std::max(0.0, from + (len - *window) / 2);
}

static constexpr double kListenSeconds = 120;

static QString heardFolder() {
    const QString run = qEnvironmentVariable("XDG_RUNTIME_DIR");
#ifdef Q_OS_UNIX
    const QString dir = !run.isEmpty() ? run + QStringLiteral("/melo-heard")
                                       : QDir::tempPath() + QStringLiteral("/melo-heard-") + QString::number(::getuid());
#else
    const QString dir = !run.isEmpty() ? run + QStringLiteral("/melo-heard") : QDir::tempPath() + QStringLiteral("/melo-heard-0");
#endif
    const QFileInfo fi(dir);
    if (!fi.isDir() || fi.isSymLink()) return {};
#ifdef Q_OS_UNIX
    const auto others = QFile::ReadGroup | QFile::WriteGroup | QFile::ExeGroup
                        | QFile::ReadOther | QFile::WriteOther | QFile::ExeOther;
    if (fi.ownerId() != ::getuid() || (fi.permissions() & others)) return {};
#endif
    return dir;
}

static QJsonObject songOf(const Track& t) {
    QJsonObject o{{"id", t.id}, {"source", t.source}, {"title", t.title}};
    if (!t.artists.isEmpty()) o["artists"] = QJsonArray::fromStringList(t.artists);
    if (!t.channel.isEmpty()) o["channel"] = t.channel;
    if (t.duration > 0) o["duration"] = t.duration;
    return o;
}

static QJsonObject videoSongOf(const Track& t, const QString& videoId) {
    QJsonObject o = songOf(t);
    o["id"] = videoId;
    o["source"] = QStringLiteral("youtube");
    return o;
}

namespace {
const QLatin1StringView kAutoEqPrefix("autoeq:");
}

PlaybackCoordinator::PlaybackCoordinator(AudioEngine* engine, SidecarService* sidecar,
                                         PlayerState* state, QueueModel* queue,
                                         SuggestionsModel* suggestions, SettingsStore* settings,
                                         QObject* parent)
    : QObject(parent), engine_(engine), sidecar_(sidecar), state_(state),
      queue_(queue), suggestions_(suggestions), settings_(settings) {

    if (settings_) {
        audio_ = audioSettingsOf(*settings_);
        engine_->setTargetRate(audio_.rate);
        engine_->setExclusive(audio_.exclusive);
        engine_->setCrossfeed(audio_.crossfeed);
        applyParametric();
        connect(settings_, &SettingsStore::changed, this, &PlaybackCoordinator::applyAudioSettings);
        retireRateChange();
    }
    connect(engine_, &AudioEngine::positionTick, this, &PlaybackCoordinator::onPositionTick);
    connect(engine_, &AudioEngine::trackEnded, this, &PlaybackCoordinator::onEngineEnded);
    connect(&auditionEnd_, &QTimer::timeout, this, &PlaybackCoordinator::endAudition);
    connect(engine_, &AudioEngine::joined, this, &PlaybackCoordinator::adoptJoined);
    connect(engine_, &AudioEngine::loudnessMeasured, this, &PlaybackCoordinator::reportLoudness);
    connect(engine_, &AudioEngine::signalPathChanged, this, &PlaybackCoordinator::showMeasured);
    connect(engine_, &AudioEngine::signalPathChanged, this, &PlaybackCoordinator::showPath);
    connect(engine_, &AudioEngine::copyAudible, this, [this](const QString& trackId, const QString& copy) {
        if (trackId == currentTrackId_ && extras_.play == playGen_ && !extras_.deck.isEmpty() && copy == extras_.deck) {
            extrasAudible(copy);
            return;
        }
        if (trackId == currentTrackId_) adoptSwitch(copy, engine_->switchSoundOffset());
    });
    connect(engine_, &AudioEngine::copySwitchFailed, this, [this](const QString& trackId, const QString& copy, const QString& m) {
        if (trackId == currentTrackId_ && extras_.play == playGen_ && !extras_.deck.isEmpty() && copy == extras_.deck) {
            std::fprintf(stderr, "[%9.1f] [video] extras: the switch failed: %s\n", meloLogMs(), qPrintable(m));
            extrasFailed(copy);
            return;
        }
        if (trackId != currentTrackId_ || copy != copySwitch_.deck || copySwitch_.play != playGen_) return;
        lastPipelineError_ = m;
        failSwitch(copySwitch_.track, -32020, playbackProblem());
    });
    connect(engine_, &AudioEngine::copySwitchDropped, this, [this](const QString& trackId, const QString& copy, double offset) {
        if (trackId == currentTrackId_ && extras_.play == playGen_ && !extras_.deck.isEmpty() && copy == extras_.deck) {
            extrasFailed(copy);
            return;
        }
        if (trackId != currentTrackId_ || copy != copySwitch_.deck || copySwitch_.play != playGen_) return;
        copySwitch_.offset = offset;
        loadSwitch();
    });
    connect(state_, &PlayerState::playingCopyChanged, this, &PlaybackCoordinator::showPath);
    const auto recheck = [this] { QMetaObject::invokeMethod(this, &PlaybackCoordinator::checkArmed, Qt::QueuedConnection); };
    connect(queue_, &QAbstractItemModel::rowsInserted, this, recheck);
    connect(queue_, &QAbstractItemModel::rowsRemoved, this, recheck);
    connect(queue_, &QAbstractItemModel::rowsMoved, this, recheck);
    connect(queue_, &QAbstractItemModel::modelReset, this, recheck);
    connect(queue_, &QueueModel::currentIndexChanged, this, recheck);
    connect(suggestions_, &SuggestionsModel::countChanged, this, recheck);
    connect(state_, &PlayerState::shuffleChanged, this, recheck);
    connect(state_, &PlayerState::repeatChanged, this, recheck);
    if (settings_) connect(settings_, &SettingsStore::changed, this, recheck);
    connect(engine_, &AudioEngine::volumeChangedOutside, state_, &PlayerState::setVolume);
    tokensAheadTimer_.setSingleShot(true);
    tokensAheadTimer_.setInterval(1000);
    connect(&tokensAheadTimer_, &QTimer::timeout, this, &PlaybackCoordinator::sendTokensAhead);
    connect(queue_, &QAbstractItemModel::rowsInserted, &tokensAheadTimer_, [this] { tokensAheadTimer_.start(); });
    connect(queue_, &QAbstractItemModel::rowsRemoved, &tokensAheadTimer_, [this] { tokensAheadTimer_.start(); });
    connect(queue_, &QAbstractItemModel::rowsMoved, &tokensAheadTimer_, [this] { tokensAheadTimer_.start(); });
    connect(queue_, &QAbstractItemModel::modelReset, &tokensAheadTimer_, [this] { tokensAheadTimer_.start(); });
    connect(queue_, &QueueModel::currentIndexChanged, &tokensAheadTimer_, [this] { tokensAheadTimer_.start(); });
    connect(state_, &PlayerState::shuffleChanged, &tokensAheadTimer_, [this] { tokensAheadTimer_.start(); });
    connect(state_, &PlayerState::repeatChanged, &tokensAheadTimer_, [this] { tokensAheadTimer_.start(); });
    connect(state_, &PlayerState::trackChanged, &tokensAheadTimer_, [this] { tokensAheadTimer_.start(); });
    connect(settings_, &SettingsStore::changed, &tokensAheadTimer_, [this] { tokensAheadTimer_.start(); });
    shiftPoll_.setInterval(1000);
    connect(&shiftPoll_, &QTimer::timeout, this, [this] { showLive(true); });
    liveRetry_.setSingleShot(true);
    connect(&liveRetry_, &QTimer::timeout, this, [this] {
        if (!state_->live() || !state_->hasTrack()) return;
        if (shift_.on) { readLiveAt(std::max(shift_.start, livePlace()), "again"); return; }
        playTrack(state_->currentTrack(), 0, PlayIntent::Advance, true, true);
    });
    endHold_.setSingleShot(true);
    endHold_.setInterval(500);
    connect(&endHold_, &QTimer::timeout, this, &PlaybackCoordinator::onTrackEnded);
    endAt_.setSingleShot(true);
    endAt_.setTimerType(Qt::PreciseTimer);
    connect(&endAt_, &QTimer::timeout, this, [this] {
        if (engine_->paused() || crossfadeTriggered_ || state_->loading() || !armed_.id.isEmpty()) return;
        leaveTrack(crossfadeOut() > 0);
    });
    connect(sidecar_, &SidecarService::streamDropped, this, [this](const QString& url, qint64 at) {
        if (url.isEmpty() || url != streamUrl_) return;
        std::fprintf(stderr, "[%9.1f] [melo] the relay dropped the stream at byte %lld\n",
                     meloLogMs(), static_cast<long long>(at));
        streamDropped_ = true;
        droppedAt_ = at;
        disarm();
        if (endHold_.isActive()) { endHold_.stop(); streamLost(endHoldAt_); }
    });
    connect(sidecar_, &SidecarService::notified, this, [this](const QString& method, const QJsonObject& params) {
        if (method == QLatin1String("song/pictureChanged")) onPictureChanged(params["songId"].toString());
        if (method == QLatin1String("song/betterCopy")) {
            const QString id = params["trackId"].toString(), pick = params["pick"].toString();
            const Track cur = state_->currentTrack();
            const QString tryKey = QString::number(playGen_) + QLatin1Char('|') + pick;
            const QString playOf = QString::number(playGen_) + QLatin1Char('|');
            if (!betterTried_.isEmpty() && !betterTried_.constBegin()->startsWith(playOf)) betterTried_.clear();
            const bool tried = betterTried_.contains(tryKey);
            const bool running = copySwitch_.gen && copySwitch_.play == playGen_ && copySwitch_.pick != playingCopy_;
            if (id.isEmpty() || pick.isEmpty() || cur.id != id || pick == playingCopy_ || !pickCopy_.isEmpty()
                || tried || running || state_->loading() || !engine_->hasDeck() || insideExtras()
                || isVideoVersion(playingCopy_) || state_->live())
                return;
            betterTried_.insert(tryKey);
            std::fprintf(stderr, "[%9.1f] [copy] %s: %s ranks first now\n", meloLogMs(), qPrintable(id), qPrintable(pick));
            switchCopy(cur, pick, true);
        }
        if (method == QLatin1String("stream/live")) {
            const QString url = params["url"].toString();
            if (url.isEmpty()) return;
            lateLive_.insert(url);
            if (url == streamUrl_ && !state_->live()) adoptLive(state_->currentTrack(), {{"live", true}, {"url", url}});
        }
    });
    connect(sidecar_, &SidecarService::streamResumed, this, [this](const QString& url) {
        if (url.isEmpty() || url != streamUrl_ || !streamDropped_) return;
        std::fprintf(stderr, "[%9.1f] [melo] the relay's stream flows again\n", meloLogMs());
        streamDropped_ = false;
    });
    connect(state_, &PlayerState::videoWantedChanged, this, &PlaybackCoordinator::onVideoWantedChanged);
    if (settings_) {
        const auto applySync = [this] { engine_->setVideoSyncMs(settings_->uiGet("videoSyncMs", 0).toInt()); };
        applySync();
        connect(settings_, &SettingsStore::changed, this, applySync);
        ranking_ = ranking();
        connect(settings_, &SettingsStore::changed, this, [this] {
            if (ranking() == ranking_) return;
            ranking_ = ranking();
            dropPrefetch();
        });
        artwork_ = settings_->videoArtwork();
        connect(settings_, &SettingsStore::changed, this, [this] {
            if (settings_->videoArtwork() == artwork_) return;
            artwork_ = settings_->videoArtwork();
            if (!state_->videoWanted()) return;
            std::fprintf(stderr, "[%9.1f] [video] Artwork videos: %s\n", meloLogMs(), qPrintable(artwork_));
            askPicturesAgain([](const Track& t) { return !t.id.isEmpty(); });
        });
        sponsorConfig_ = QString::number(sponsorOn()) + sponsorCategories().join(',');
        connect(settings_, &SettingsStore::changed, this, [this] {
            const QString c = QString::number(sponsorOn()) + sponsorCategories().join(',');
            if (c == sponsorConfig_) return;
            sponsorConfig_ = c;
            if (sponsorOn() && sponsorSegments_.isEmpty() && !currentTrackId_.isEmpty())
                fetchSponsor(sponsorFor_, [this, id = currentTrackId_, video = sponsorFor_](const QJsonArray& segs) {
                    if (currentTrackId_ != id || sponsorFor_ != video) return;
                    adoptSponsor(segs);
                });
            edgesChanged();
        });
    }
    const QStringList codecs = engine_->videoCodecs();
    state_->setVideoSupported(!codecs.isEmpty());
    std::fprintf(stderr, "[video] decoders: %s\n",
                 codecs.isEmpty() ? "none, video off" : qPrintable(codecs.join(QLatin1Char(' '))));
    videoGraceTimer_.setSingleShot(true);
    videoGraceTimer_.setInterval(kVideoReleaseMs);
    connect(&videoGraceTimer_, &QTimer::timeout, this, [this] {
        engine_->dropVideoDecksIfUnwanted();
        videoPrefetched_ = {};
    });
    connect(engine_, &AudioEngine::videoChanged, this, [this] {
        engine_->dropFailedVideoDecks();
        state_->setHasVideo(engine_->hasVideoDeck());
    });
    connect(engine_, &AudioEngine::videoLost, this, [this](const QString& trackId) {
        if (!state_->videoWanted() || state_->loading() || state_->videoPending()) return;
        if (trackId != currentTrackId_ || videoReaskGen_ == playGen_) return;
        videoReaskGen_ = playGen_;
        std::fprintf(stderr, "[%9.1f] [video] picture for %s lost, asking again\n", meloLogMs(), qPrintable(trackId));
        requestVideo(state_->currentTrack(), false, playingKey_);
    }, Qt::QueuedConnection);
    connect(engine_, &AudioEngine::pipelineError, this, [this](const QString& m) {
        const double fromDeck = engine_->takeErrorPosition();
        if (deckGen_ == handledGen_) return;
        lastPipelineError_ = m;
        if (!state_->hasTrack()) return;
        handledGen_ = deckGen_;
        if (state_->live()) { liveFailed("failed"); return; }
        if (++streamErrorStreak_ > 3 && !copiesLeft_) {
            std::fprintf(stderr, "[melo] 3 consecutive stream errors — stopping auto-advance\n");
            resumeAt_ = std::max(engine_->position(), state_->position());
            resumeId_ = state_->currentTrack().id;
            failPlay(state_->currentTrack(), -32020, playbackProblem(), playingSourceOf(state_->currentTrack()));
            return;
        }
        const Track t = state_->currentTrack();
        double at = fromDeck >= 0 ? std::max(fromDeck, pendingLoadSeek_)
                                  : std::max({engine_->position(), state_->position(), pendingLoadSeek_});
        const QString retryKey = t.id + QLatin1Char(' ') + playingCopy_;
        if (errorRetryId_ != retryKey) {
            errorRetryId_ = retryKey;
            std::fprintf(stderr, "[melo] stream error — retrying %s with a fresh resolve\n",
                         t.id.toUtf8().constData());
            const bool held = state_->loading() ? loadPaused_ : engine_->paused();
            keepPickThroughRetry(at);
            if (at > 1) resumeNextLoadAt(at);
            playTrack(t, 0, PlayIntent::Advance, true, true);
            if (held) holdLoad(true);
        } else if (copiesLeft_) {
            fallBack(t, at);
        } else {
            std::fprintf(stderr, "[melo] stream error again on %s — stopping there\n",
                         t.id.toUtf8().constData());
            resumeAt_ = at;
            resumeId_ = t.id;
            const QString source = playingSourceOf(t);
            if (m.contains(QLatin1String("Forbidden")) && (source.isEmpty() || source == QLatin1String("youtube")))
                failPlay(t, 0, QStringLiteral("YouTube refused the stream."), source);
            else failPlay(t, -32020, playbackProblem(), source);
        }
    });

    playProgress_.setInterval(30000);
    connect(&playProgress_, &QTimer::timeout, this, [this] {
        if (!count_.open() || !count_.counted() || engine_->paused() || audition_.on) return;
        sidecar_->call("plays/progress", playFields());
    });
    connect(sidecar_, &SidecarService::readyChanged, this, [this] {
        if (sidecar_->ready() && count_.open() && count_.counted()) sidecar_->call("plays/add", playFields());
    });

    if (auto* app = QCoreApplication::instance()) connect(app, &QCoreApplication::aboutToQuit, this, &PlaybackCoordinator::quitting);

    if (settings_) connect(settings_, &SettingsStore::changed, this, [this] {
        if (settings_->sendPlayback() || watchtimeVideoId_.isEmpty()) return;
        watchtimeTimer_.stop();
        cpn_.clear();
        watchtimeVideoId_.clear();
    });

    watchtimeTimer_.setInterval(30000);
    connect(&watchtimeTimer_, &QTimer::timeout, this, [this] {
        if (cpn_.isEmpty() || engine_->paused()) return;
        const double et = engine_->position();
        if (et > lastReportedTime_) {
            sidecar_->call("report/watchtime", {{"videoId", watchtimeVideoId_}, {"cpn", cpn_},
                                                {"st", lastReportedTime_}, {"et", et},
                                                {"duration", watchtimeDuration_}});
            lastReportedTime_ = et;
        }
    });

    connect(state_, &PlayerState::trackChanged, this, [this] {
        if (heldNames_.gen == playGen_ || heldNames_.fresh.isEmpty()) return;
        const QVariantMap fresh = std::exchange(heldNames_.fresh, {});
        if (fresh.value("id").toString() != state_->currentTrack().id) return;
        QMetaObject::invokeMethod(this, [this, fresh] {
            if (fresh.value("id").toString() == state_->currentTrack().id) applyFresh(state_->currentTrack(), fresh);
        }, Qt::QueuedConnection);
    });
    connect(state_, &PlayerState::trackChanged, this, [this] {
        if (audition_.on) return;
        if (!state_->hasTrack() && std::exchange(auditionBack_, false) && trackEventSent_.isEmpty()) return;
        if (state_->hasTrack()) {
            const Track t = state_->currentTrack();
            QVariantMap track{{"id", t.id}, {"title", t.title}, {"channel", t.channel},
                              {"duration", t.duration}, {"source", t.source}, {"thumbnail", t.thumbnail},
                              {"youtubeId", t.youtubeId}, {"channelId", t.channelId}};
            const QString page = sharedPage(t.pageUrl, t.privateLink);
            if (!page.isEmpty()) track.insert(QStringLiteral("pageUrl"), page);
            if (!t.shownTitle.isEmpty()) track.insert(QStringLiteral("shownTitle"), t.shownTitle);
            if (!t.shownArtist.isEmpty()) track.insert(QStringLiteral("shownArtist"), t.shownArtist);
            if (t.live) track.insert(QStringLiteral("live"), true);
            if (!state_->streamTitle().isEmpty()) track.insert(QStringLiteral("streamTitle"), state_->streamTitle());
            if (trackExtras_) track.insert(trackExtras_(t.id));
            QVariantMap same = track;
            same.remove(QStringLiteral("duration"));
            if (trackEventGen_ == playGen_ && trackEventSent_ == same) return;
            if (std::exchange(auditionBack_, false) && trackEventSent_.value(QStringLiteral("id")) == same.value(QStringLiteral("id"))) {
                trackEventGen_ = playGen_;
                trackEventSent_ = same;
                return;
            }
            QVariantMap own = same, sentOwn = trackEventSent_;
            for (const auto* k : {"shownTitle", "shownArtist", "streamTitle"}) { own.remove(QLatin1String(k)); sentOwn.remove(QLatin1String(k)); }
            const bool shownOnly = trackEventGen_ == playGen_ && own == sentOwn;
            trackEventGen_ = playGen_;
            trackEventSent_ = same;
            sidecar_->sendPlayerEvent(shownOnly ? "trackShown" : "trackChanged", {{"track", track}});
        } else {
            trackEventSent_.clear();
            sidecar_->sendPlayerEvent("stopped", {});
        }
    });
    connect(state_, &PlayerState::shuffleChanged, this,
            &PlaybackCoordinator::resetShufflePool);

    connect(queue_, &QueueModel::currentIndexChanged, this, [this] {
        pendingShuffle_ = -1;
        const int i = queue_->currentIndex();
        if (i >= 0) shufflePlayed_.insert(i);
    });
    connect(queue_, &QueueModel::countChanged, this, [this] { pendingShuffle_ = -1; });
    connect(state_, &PlayerState::repeatChanged, this, [this] { pendingShuffle_ = -1; });

    connect(state_, &PlayerState::radioActiveChanged, this, [this] {
        if (!state_->radioActive()) endStation();
    });

    connect(state_, &PlayerState::isPlayingChanged, this, [this] {
        if (audition_.on) return;
        sidecar_->sendPlayerEvent("stateChanged",
            {{"playing", state_->isPlaying()},
             {"position", state_->position()}, {"duration", state_->duration()}});
    });
    queue_->setPlayable([this](const Track& t) { return isPlayable(t); });
    suggestions_->setPlayable([this](const Track& t) { return isPlayable(t); });
    offline_ = offlineNow();
    if (auto* n = QNetworkInformation::instance())
        connect(n, &QNetworkInformation::reachabilityChanged, this, [this](QNetworkInformation::Reachability r) {
            setOffline(r == QNetworkInformation::Reachability::Disconnected);
        });
}

PlaybackCoordinator::~PlaybackCoordinator() {
    for (const MeasureJob& j : measureJobs_) j.cancel->store(true);
    for (const auto& c : checkJobs_) c->store(true);
    engine_->cancelMeasure();
    endPlay();
    queue_->setPlayable({});
    suggestions_->setPlayable({});
}

bool PlaybackCoordinator::markedUnplayable(const Track& t) const {
    if (t.id.startsWith(QLatin1String("nocopy:"))) return true;
    if (t.playable || anotherCopyPlays(t)) return false;
    if (t.id.isEmpty() || t.source.isEmpty() || !streamSourcesKnown_) return true;
    return t.source != QLatin1String("youtube") && !streamSources_.contains(t.source);
}

bool PlaybackCoordinator::anotherCopyPlays(const Track& t) const {
    if (t.songFile) return true;
    for (const QString& s : t.songSources)
        if (s == QLatin1String("youtube") || (streamSourcesKnown_ && streamSources_.contains(s))) return true;
    return false;
}

bool PlaybackCoordinator::isPlayable(const Track& t) const {
    if (markedUnplayable(t)) return false;
    if (isDownloaded_ && isDownloaded_(t.id)) return true;
    if (anotherCopyPlays(t)) return true;
    if (t.id.startsWith(QLatin1String("local-"))) return !t.youtubeId.isEmpty();
    if (isPluginTrack(t)) return !streamSourcesKnown_ || streamSources_.contains(t.source);
    return true;
}

void PlaybackCoordinator::setStreamSources(const QStringList& ids) {
    const QSet<QString> set(ids.begin(), ids.end());
    if (streamSourcesKnown_ && set == streamSources_) return;
    streamSources_ = set;
    streamSourcesKnown_ = true;
    pendingShuffle_ = -1;
    queue_->playableChanged();
    suggestions_->playableChanged();
}

void PlaybackCoordinator::dropPrefetch() {
    disarm();
    prefetched_ = {};
    prefetching_ = false;
    prefetchFailedId_.clear();
    ++prefetchGen_;
    engine_->cancelMeasure();
}

QString PlaybackCoordinator::ranking() const {
    return settings_->playFrom() + u'|' + settings_->playOrder().toStringList().join(u',');
}

QList<Track> PlaybackCoordinator::admitted(const QList<Track>& rows, int keep, int* keepAt, bool all) const {
    const bool hide = !all && (!settings_ || settings_->hideUnplayable());
    QList<Track> out;
    for (int i = 0; i < rows.size(); ++i) {
        if (i == keep && keepAt) *keepAt = int(out.size());
        if (i == keep || !hide || isPlayable(rows.at(i))) out << rows.at(i);
    }
    return out;
}

int PlaybackCoordinator::playableFrom(const QList<Track>& rows, int from) const {
    for (int i = std::max(0, from); i < rows.size(); ++i)
        if (isPlayable(rows.at(i))) return i;
    return -1;
}

void PlaybackCoordinator::refuseUnplayable(const Track& t) {
    state_->setError(QStringLiteral("No source can play \u201c%1\u201d.").arg(nameOf(t)));
}

void PlaybackCoordinator::warnSkipped(const QString& title) {
    state_->setError(QStringLiteral("Skipped \u201c%1\u201d: no source can play it.").arg(title));
}

void PlaybackCoordinator::playTrackData(const QJsonObject& o) {
    if (markedUnplayable(Track::fromJson(o))) { refuseUnplayable(Track::fromJson(o)); return; }
    releaseChip(false);
    queue_->clear();
    resetShufflePool();
    state_->setRadioActive(false);
    playTrack(Track::fromJson(o), -1, PlayIntent::UserSelect);
}

void PlaybackCoordinator::playQueue(const QJsonArray& tracks, int startIndex, bool fromLibrary) {
    QList<Track> rows;
    for (const auto& v : tracks) rows.append(Track::fromJson(v.toObject()));
    if (rows.isEmpty()) return;
    int start = 0;
    QList<Track> q;
    if (startIndex < 0) {
        q = admitted(rows, -1, nullptr, fromLibrary);
        start = playableFrom(q, 0);
        if (start < 0) { refuseUnplayable(q.isEmpty() ? rows.first() : q.first()); return; }
        if (start > 0) warnSkipped(nameOf(q.first()));
    } else {
        const int clicked = qBound(0, startIndex, int(rows.size()) - 1);
        if (markedUnplayable(rows.at(clicked))) { refuseUnplayable(rows.at(clicked)); return; }
        q = admitted(rows, clicked, &start, fromLibrary);
    }
    releaseChip(false);
    state_->setRadioActive(false);
    queue_->setQueue(q, start);
    resetShufflePool();
    playTrack(queue_->at(queue_->currentIndex()), -1, PlayIntent::UserSelect);
}

void PlaybackCoordinator::playTrack(const Track& t, int forceCrossfade, PlayIntent intent, bool fresh,
                                    bool keepCopies) {
    copySwitch_ = {};
    const double resumeFrom = std::exchange(resumeFrom_, -1.0);
    const bool keepStart = std::exchange(runIn_, false) || (keepCopies && keepStart_ && t.id == currentTrackId_);
    if (!t.isValid()) return;
    if (markedUnplayable(t)) { refuseUnplayable(t); return; }
    if (audition_.on && !auditionStarting_ && t.id != audition_.id) { auditionEnd_.stop(); audition_ = {}; emit auditioningChanged(); }
    keepPlay_ = (keepCopies || std::exchange(auditionKeep_, false)) && count_.open() && sameSong(t, playTrack_);
    if (!keepPlay_) endPlay();
    fallingBack_ = false;
    if (!keepCopies) {
        playingCopy_.clear();
        copyExclude_.clear();
        copiesLeft_ = false;
        pickCopy_.clear();
    }
    state_->clearFailure();
    prefetchFailedId_.clear();
    queueEnded_ = false;
    stopSuggestWait();
    loadPaused_ = false;
    resumeAt_ = -1;
    resumeId_.clear();
    endHold_.stop();
    std::fprintf(stderr, "[%9.1f] [timing] PRESS track=%s\n",
                 meloLogMs(), t.id.toUtf8().constData());

    const double cfDur = settings_->crossfadeSeconds();
    const bool audible = cfDur > 0 && state_->hasTrack()
                         && !engine_->paused() && state_->isPlaying();
    const bool autoCf = audible && settings_->uiGet("crossfadeOnSkip", false).toBool();
    const bool wantCrossfade = (forceCrossfade >= 0 ? forceCrossfade > 0 : autoCf) && audible;

    bool videoPrefetchedMatches = false;
    const quint64 gen = beginTrack(t, &videoPrefetchedMatches, keepStart);

    const QString pfCopy = prefetched_["copy"].toObject()["key"].toString();
    if (prefetched_["videoId"].toString() == t.id
        && (fresh || (!pickCopy_.isEmpty() && pfCopy != pickCopy_) || copyExclude_.contains(pfCopy)))
        prefetched_ = {};
    if (prefetched_["videoId"].toString() == t.id) {
        const QJsonObject pf = std::exchange(prefetched_, {});
        double startAt = adoptPrefetched(t, pf, gen);
        if (resumeFrom >= 0) {
            startAt = startApplied_ = resumeFrom;
            startHeld_ = true;
        }
        const bool samePlay = keepPlay_ && count_.open();
        beginPlay(state_->currentTrack(), playingKey_);
        const DeckSpec spec{pf["url"].toString(), t.id, startAt, pf["quality"].toObject()["sampleRate"].toInt(), levelDb_,
                            deckCopy(t, pf)};
        labelDeck_ = spec.copy;
        if (wantCrossfade) engine_->crossfadeTo(spec, cfDur);
        else engine_->loadTrack(spec, resumeFrom < 0);
        listenIfAsked(state_->currentTrack(), pf, startAt);
        if (state_->videoWanted() && !engine_->hasVideoDeck()) requestVideo(t, false, playingKey_);
        else std::fprintf(stderr, "[%9.1f] [video] not asked at play (wanted %d, deck %d)\n", meloLogMs(),
                          int(state_->videoWanted()), int(engine_->hasVideoDeck()));
        if (startAt > 0) state_->setPosition(startAt);
        beginAudio(intent);
        crossfadeHandling_ = false;

        reportPlay(t, pf, state_->currentTrack().duration, samePlay);
        const QString upgrade = pf["upgrade"].toString();
        if (!upgrade.isEmpty()) switchCopy(state_->currentTrack(), upgrade, true);
        fetchSuggestions(ytIdOf(t));
        return;
    }

    if (t.id != labelTrackId_ || playingCopy_.isEmpty() || copyExclude_.contains(playingCopy_)
        || (!pickCopy_.isEmpty() && pickCopy_ != playingCopy_))
        state_->clearPlayingCopy();
    state_->setTrack(t);
    state_->setLoading(true);
    pendingLoadSeek_ = -1;
    state_->setPosition(0);
    if (resumeFrom >= 0) {
        pendingLoadSeek_ = resumeFrom;
        startHeld_ = true;
        state_->setPosition(resumeFrom);
    }
    state_->setDuration(t.duration);
    state_->setIsPlaying(true);
    if (!wantCrossfade) engine_->stop(videoPrefetchedMatches);
    else engine_->dropVideoDecks(videoPrefetchedMatches);

    QJsonObject params{{"track", t.toJson()}};
    if (fresh) params["fresh"] = true;
    if (!keepCopies) params["fast"] = true;
    if (!copyExclude_.isEmpty()) params["exclude"] = QJsonArray::fromStringList(copyExclude_);
    if (!pickCopy_.isEmpty()) params["pick"] = pickCopy_;
    if (keepPlay_ && !watchtimeVideoId_.isEmpty()) params["reporting"] = watchtimeVideoId_;
    if (keepPlay_ && !playReported_.isEmpty()) params["reported"] = QJsonArray::fromStringList(playReported_);
    auto* c = sidecar_->call("song/stream", params, sidecar_->ytdlpTimeoutMs(60000) + kCopyChainMs);
    connect(c, &RpcCall::finished, this, [this, t, gen, wantCrossfade, intent](const QJsonValue& r) {
        onStreamResolved(t, gen, r.toObject(), wantCrossfade, intent);
    });
    edgesChanged();
    sponsorFor_ = isPluginTrack(t) ? QString() : ytIdOf(t);
    fetchSponsor(sponsorFor_, [this, gen, video = sponsorFor_](const QJsonArray& segs) {
        if (playGen_ != gen || sponsorFor_ != video) return;
        adoptSponsor(segs);
    });
    connect(c, &RpcCall::failed, this, [this, t, gen](int code, const QString& m, const QJsonValue& data) {
        if (playGen_ != gen) return;
        failResolve(t, code, m, data["source"].toString());
    });
    fetchSuggestions(ytIdOf(t));
}

quint64 PlaybackCoordinator::beginTrack(const Track& t, bool* videoPrefetchedMatches, bool keepStart) {
    if (!armed_.id.isEmpty()) {
        armed_ = {};
        engine_->disarmNext();
    }
    if (state_->live() && t.id != currentTrackId_) endLive();
    keepStart_ = keepStart;
    armDrops_ = 0;
    skipStart_ = skipEnd_ = 0;
    sponsorSegments_ = {};
    startApplied_ = -1;
    startSoughtAt_.invalidate();
    startHeld_ = false;
    endAt_.stop();
    crossfadeTriggered_ = false;
    currentTrackId_ = t.id;
    state_->setVideoPending(false);
    const bool matches = videoPrefetched_["videoId"].toString() == t.id;
    if (!matches) { engine_->discardPendingVideo(); preparedSound_.clear(); }
    if (!keepPlay_ || picturePick_.trackId != t.id) picturePick_ = {};
    for (const MeasureJob& j : measureJobs_)
        if (j.trackId != t.id && j.trackId != prefetched_["videoId"].toString()) j.cancel->store(true);
    if (videoPrefetchedMatches) *videoPrefetchedMatches = matches;
    videoPrefetched_ = {};
    videoPrefetching_ = false;
    ++videoPrefetchSeq_;
    return ++playGen_;
}

double PlaybackCoordinator::adoptPrefetched(const Track& t, const QJsonObject& pf, quint64 gen, double joinedFrom,
                                            const LevelInput* armedLevel) {
    adoptCopy(t, pf, armedLevel);
    Track merged = withShownNames(t, state_->currentTrack());
    if (merged.title.isEmpty() && !pf["title"].toString().isEmpty())
        merged.title = pf["title"].toString();
    if (isOwnCopy(t, copyKeyOf(t, pf))) {
        if (!pf["channel"].toString().isEmpty()) merged.channel = pf["channel"].toString();
        if (merged.channelId.isEmpty()) merged.channelId = pf["channelId"].toString();
    }
    if (pf["duration"].toDouble() > 0) merged.duration = pf["duration"].toDouble();
    state_->setTrack(merged);
    state_->setLoading(false);
    state_->setPosition(0);
    state_->setDuration(merged.duration);
    skipStart_ = pf["skipStart"].toDouble();
    skipEnd_ = pf["skipEnd"].toDouble();
    sponsorFor_ = sponsorVideoOf(t, copyKeyOf(t, pf));
    sponsorSegments_ = pf["sponsor"].toArray();
    if (!pf.contains("sponsor")) fetchSponsor(sponsorFor_, [this, gen, video = sponsorFor_](const QJsonArray& segs) {
        if (playGen_ != gen || sponsorFor_ != video) return;
        adoptSponsor(segs);
    });
    if (joinedFrom >= 0) startApplied_ = joinedFrom;
    edgesChanged();
    const double startAt = joinedFrom >= 0 ? joinedFrom : bounds(merged.duration).start;
    startApplied_ = startAt;
    if (startAt > 0 && joinedFrom < 0) startSoughtAt_.start();

    const QString url = pf["url"].toString();
    setStreamUrl(url);
    adoptLive(t, pf);
    std::fprintf(stderr, "[%9.1f] [play] %s · gain %.1f dB\n", meloLogMs(),
                 PlayLine::line(t.id, merged.title, t.source, pf, true, failedCopies()).toUtf8().constData(), levelDb_);
    if (pluginVideoUrls_.value(t.id) == url) engine_->setMuxedVideo(url);
    deckGen_ = gen;
    return startAt;
}

void PlaybackCoordinator::onStreamResolved(const Track& t, quint64 gen,
                                           const QJsonObject& res, bool wantCrossfade,
                                           PlayIntent intent) {
    if (playGen_ != gen) return;

    if (!res["ok"].toBool()) {
        failResolve(t, 0, res["error"].toString(), res["source"].toString());
        return;
    }
    adoptCopy(t, res);
    sponsorForCopy(t, res, gen);
    fallingBack_ = false;

    rememberPluginVideo(t, res);
    Track merged = withShownNames(t, state_->currentTrack());
    if (merged.title.isEmpty() && !res["title"].toString().isEmpty())
        merged.title = res["title"].toString();
    if (isOwnCopy(t, playingKey_)) {
        if (!res["channel"].toString().isEmpty()) merged.channel = res["channel"].toString();
        if (merged.channelId.isEmpty()) merged.channelId = res["channelId"].toString();
    }
    if (res["duration"].toDouble() > 0) merged.duration = res["duration"].toDouble();
    state_->setTrack(merged);
    state_->setLoading(false);

    const QString url = res["url"].toString();
    if (url.isEmpty()) {
        failResolve(t, 0, QStringLiteral("The source returned no playable stream."), res["copy"]["source"].toString());
        return;
    }
    setStreamUrl(url);
    adoptLive(t, res);
    if (state_->live()) { merged = state_->currentTrack(); pendingLoadSeek_ = -1; }
    const bool samePlay = keepPlay_ && count_.open();
    beginPlay(merged, playingKey_);
    std::fprintf(stderr, "[%9.1f] [play] %s · gain %.1f dB\n", meloLogMs(),
                 PlayLine::line(t.id, merged.title, t.source, res, false, failedCopies()).toUtf8().constData(), levelDb_);
    if (pluginVideoUrls_.value(t.id) == url) engine_->setMuxedVideo(url);
    const double cfDur = settings_->crossfadeSeconds();
    const bool resume = pendingLoadSeek_ >= 0;
    const double startAt = resume ? std::exchange(pendingLoadSeek_, -1.0) : bounds(merged.duration).start;
    startApplied_ = startAt;
    if (resume) startHeld_ = true;
    else if (startAt > 0) startSoughtAt_.start();
    deckGen_ = gen;
    const DeckSpec spec{url, t.id, startAt, res["quality"].toObject()["sampleRate"].toInt(), levelDb_, deckCopy(t, res)};
    labelDeck_ = spec.copy;
    if (preparedSound_ != playingKey_) engine_->discardPendingVideo();
    if (wantCrossfade) engine_->crossfadeTo(spec, cfDur);
    else engine_->loadTrack(spec, !resume);
    listenIfAsked(merged, res, startAt);
    if (startAt > 0) state_->setPosition(startAt);
    if (state_->videoWanted() && !engine_->hasVideoDeck()) requestVideo(t, false, playingKey_);
    else std::fprintf(stderr, "[%9.1f] [video] not asked at play (wanted %d, deck %d)\n", meloLogMs(),
                      int(state_->videoWanted()), int(engine_->hasVideoDeck()));
    if (loadPaused_) {
        holdLoad(true);
        loadPaused_ = false;
    } else {
        beginAudio(intent);
    }
    crossfadeHandling_ = false;

    reportPlay(t, res, merged.duration, samePlay);
    const QString upgrade = res["upgrade"].toString();
    if (!upgrade.isEmpty()) switchCopy(merged, upgrade, true);

    if (settings_->silenceSkip() && pluginVideoUrls_.value(t.id) != url && !state_->live()) {
        auto* sc = sidecar_->call("audio/detectSilence",
            {{"source", url}, {"duration", merged.duration}, {"videoId", t.id}});
        connect(sc, &RpcCall::finished, this, [this, id = t.id](const QJsonValue& r) {
            if (currentTrackId_ != id) return;
            const QJsonObject o = r.toObject();
            adoptSilence(o["skipStart"].toDouble(), o["skipEnd"].toDouble());
        });
    }
}

void PlaybackCoordinator::listenIfAsked(const Track& t, const QJsonObject& res, double startAt) {
    if (!res["listen"].toBool() || startAt > PcmHead::kLatestStart) return;
    const QString copy = res["copy"].toObject()["key"].toString();
    const QString dir = heardFolder();
    if (copy.isEmpty() || dir.isEmpty()) return;
    const QString path = dir + QStringLiteral("/listen-%1-%2.wav").arg(QCoreApplication::applicationPid()).arg(++listenSeq_);
    const double length = res["duration"].toDouble();
    QPointer<PlaybackCoordinator> self(this);
    engine_->listenHead(path, kListenSeconds, std::max(0.0, startAt), [self, t, copy, path, length](bool ok, double start) {
        if (!ok) return;
        if (!self) { QFile::remove(path); return; }
        QJsonObject params{{"track", t.toJson()}, {"copy", copy}, {"file", path}, {"from", start}};
        if (length > 0) params["duration"] = length;
        auto* c = self->sidecar_->call("song/heard", params);
        connect(c, &RpcCall::finished, self, [path](const QJsonValue&) { QFile::remove(path); });
        connect(c, &RpcCall::failed, self, [path](int, const QString&) { QFile::remove(path); });
    });
}

void PlaybackCoordinator::sweepHeard() {
    const QString dir = heardFolder();
    if (dir.isEmpty()) return;
    const QString mine = QString::number(QCoreApplication::applicationPid());
    static const QRegularExpression name(QStringLiteral("^listen-(\\d+)-\\d+\\.wav$"));
    for (const QString& f : QDir(dir).entryList({QStringLiteral("listen-*.wav")}, QDir::Files)) {
        const QRegularExpressionMatch m = name.match(f);
        if (!m.hasMatch() || m.captured(1) == mine) continue;
#ifdef Q_OS_UNIX
        const pid_t pid = pid_t(m.captured(1).toLongLong());
        if (pid > 0 && (::kill(pid, 0) == 0 || errno == EPERM)) continue;
#endif
        QFile::remove(dir + u'/' + f);
    }
}

void PlaybackCoordinator::adoptCopy(const Track& t, const QJsonObject& res, const LevelInput* armedLevel) {
    const QJsonObject copy = res["copy"].toObject();
    playingCopy_ = copy["key"].toString();
    playingKey_ = copyKeyOf(t, res);
    const QString source = copy.contains("source") ? copy["source"].toString()
        : res["url"].toString().startsWith(QLatin1String("file:")) ? QStringLiteral("downloaded") : t.source;
    labelSource_ = source;
    labelName_ = copy["name"].toString();
    labelQuality_ = res["quality"].toObject();
    labelDeck_.clear();
    labelTrackId_ = t.id;
    state_->setPlayingCopy(labelSource_, labelName_, PlayLine::quality(labelQuality_));
    copiesLeft_ = res["more"].toBool();
    for (const auto& v : res["tried"].toArray())
        if (!copyExclude_.contains(v.toString())) copyExclude_ << v.toString();
    adoptLevel(t, res["quality"].toObject(), armedLevel);
}

void PlaybackCoordinator::setOutputName(const QString& name) {
    outputName_ = name;
    showPath();
}

QJsonObject PlaybackCoordinator::shownQuality(const SignalPath& p) const {
    if (p.sourceRate <= 0 || p.trackId != labelTrackId_ || p.copy != labelDeck_) return labelQuality_;
    return PlayLine::measured(labelQuality_, p.codec, p.sourceRate, p.sourceChannels, p.sourceDepth, p.sourceFloat,
                              p.bitrate, p.bitrateAverage);
}

void PlaybackCoordinator::showMeasured() {
    const SignalPath p = engine_->signalPath();
    if (p.sourceRate <= 0 || p.trackId != labelTrackId_ || p.copy != labelDeck_ || state_->playingFrom().isEmpty()) return;
    state_->setPlayingCopy(labelSource_, labelName_, PlayLine::quality(shownQuality(p)));
}

void PlaybackCoordinator::showPath() {
    if (state_->playingFrom().isEmpty()) {
        state_->setSignalPath({});
        return;
    }
    SignalPath p = engine_->signalPath();
    const bool other = p.trackId != labelTrackId_ || p.copy != labelDeck_;
    if (other) p.sourceRate = p.sourceChannels = p.sourceDepth = p.bitrate = 0;
#ifdef Q_OS_WIN
    constexpr bool windows = true;
#else
    constexpr bool windows = false;
#endif
    QVariantList rows = signalPathRows(p, shownQuality(p), state_->playingFrom(), outputName_, windows);
    if (other) rows.removeFirst();
    state_->setSignalPath(rows);
}

LevelInput PlaybackCoordinator::levelInputOf(const QJsonObject& quality, int row, bool inRun) const {
    const auto num = [&quality](const char* key) {
        const QJsonValue v = quality[QLatin1String(key)];
        return v.isDouble() ? v.toDouble() : NAN;
    };
    LevelInput in;
    in.loudness = num("loudness");
    in.peak = num("peak");
    in.albumLoudness = num("albumLoudness");
    in.albumPeak = num("albumPeak");
    in.albumRun = inRun || inAlbumOrder(row, row + 1);
    return in;
}

double PlaybackCoordinator::levelGainDb(const LevelInput& in, bool inRun, const LevelInput& first) const {
    const LevelMode mode = audio_.leveling;
    if (!inRun || (mode != LevelMode::Album && mode != LevelMode::Auto) || hasAlbumLevels(in))
        return levelingGainDb(mode, audio_.targetLufs, in);
    return levelingCapped(levelingGainDb(mode, audio_.targetLufs, first), in.peak);
}

void PlaybackCoordinator::adoptLevel(const Track& t, const QJsonObject& quality, const LevelInput* known) {
    const int cur = queue_->currentIndex();
    const int row = cur >= 0 && cur < queue_->count() && queue_->at(cur).id == t.id ? cur : -1;
    levelInRun_ = keepStart_;
    heldDeck_.clear();
    levelIn_ = known ? *known : levelInputOf(quality, row, levelInRun_);
    if (!levelInRun_) runFirstIn_ = levelIn_;
    levelDb_ = levelGainDb(levelIn_, levelInRun_, runFirstIn_);
}

QString PlaybackCoordinator::deckCopy(const Track& t, const QJsonObject& answer) {
    const QJsonObject copy = answer["copy"].toObject();
    DeckCopy c{t, copy["key"].toString(), copy["rev"].toString()};
    if (c.key.isEmpty() || c.rev.isEmpty()) return {};
    const QString token = QString::number(++deckCopySeq_);
    deckCopies_.append({token, std::move(c)});
    if (deckCopies_.size() > 16) deckCopies_.removeFirst();
    return token;
}

void PlaybackCoordinator::dropDeckCopy(const QString& token) {
    if (!token.isEmpty() && !deckCopies_.isEmpty() && deckCopies_.last().first == token) deckCopies_.removeLast();
}

void PlaybackCoordinator::reportLoudness(const QString& trackId, double lufs, double peak, const QString& token,
                                         double seconds, bool whole) {
    const auto it = std::find_if(deckCopies_.cbegin(), deckCopies_.cend(), [&](const auto& e) { return e.first == token; });
    if (token.isEmpty() || it == deckCopies_.cend() || it->second.track.id != trackId) return;
    const DeckCopy c = it->second;
    std::fprintf(stderr, "[%9.1f] [melo] %s measured %.2f LUFS, peak %.4f, on %s%s\n", meloLogMs(), qPrintable(trackId), lufs,
                 peak, qPrintable(c.key), whole ? "" : qPrintable(QStringLiteral(", estimated from %1 s").arg(seconds, 0, 'f', 0)));
    keepLoudness(c.track, c.key, c.rev, lufs, peak, false, whole ? 0 : seconds);
}

void PlaybackCoordinator::keepLoudness(const Track& t, const QString& key, const QString& rev, double lufs, double peak,
                                       bool ahead, double estimateSeconds) {
    if (key.isEmpty() || rev.isEmpty()) return;
    QJsonObject params{{"track", t.toJson()}, {"copy", key}, {"rev", rev}, {"loudness", lufs}, {"peak", peak}};
    if (ahead) params["ahead"] = true;
    if (estimateSeconds > 0) {
        params["whole"] = false;
        params["seconds"] = estimateSeconds;
    }
    auto* call = sidecar_->call("song/loudness", params);
    connect(call, &RpcCall::finished, this, [id = t.id, key](const QJsonValue& r) {
        const QJsonObject o = r.toObject();
        if (!o["ok"].toBool())
            std::fprintf(stderr, "[%9.1f] [melo] the measure of %s on %s was refused\n", meloLogMs(), qPrintable(id),
                         qPrintable(key));
    });
    connect(call, &RpcCall::failed, this, [id = t.id](int code, const QString& m) {
        std::fprintf(stderr, "[%9.1f] [melo] song/loudness for %s failed: %s (%d)\n", meloLogMs(), qPrintable(id),
                     qPrintable(m.left(200)), code);
    });
}

QStringList PlaybackCoordinator::failedCopies() const {
    QStringList f = copyExclude_;
    f.removeAll(playingCopy_);
    return f;
}

void PlaybackCoordinator::fallBack(const Track& t, double at) {
    keepPickThroughRetry(at);
    std::fprintf(stderr, "[%9.1f] [melo] %s failed to play from %s, trying the next copy\n", meloLogMs(),
                 t.id.toUtf8().constData(), playingCopy_.toUtf8().constData());
    if (!playingCopy_.isEmpty() && !copyExclude_.contains(playingCopy_)) copyExclude_ << playingCopy_;
    handledGen_ = deckGen_;
    const bool held = state_->loading() ? loadPaused_ : engine_->paused();
    if (at > 1) resumeNextLoadAt(at);
    playTrack(t, 0, PlayIntent::Advance, false, true);
    if (held) holdLoad(true);
    fallingBack_ = true;
    resumeAt_ = at;
    resumeId_ = t.id;
}

void PlaybackCoordinator::failResolve(const Track& t, int code, const QString& reason, const QString& source) {
    if (fallingBack_) {
        std::fprintf(stderr, "[%9.1f] [melo] the next copy of %s failed too: %s (%d)\n", meloLogMs(),
                     t.id.toUtf8().constData(), reason.toUtf8().constData(), code);
        pickCopy_.clear();
    }
    failPlay(t, code, reason, source);
}

void PlaybackCoordinator::playFrom(const QVariantMap& track, const QString& copyKey) {
    const Track t = Track::fromJson(QJsonObject::fromVariantMap(track));
    if (!t.isValid()) return;
    if (markedUnplayable(t)) { refuseUnplayable(t); return; }
    const bool playing = state_->hasTrack() && t.id == currentTrackId_;
    const Track cur = state_->currentTrack();
    const bool songPlaying = state_->hasTrack() && !playing && sameSong(t, cur);
    if ((playing || songPlaying) && !copyKey.isEmpty() && copyKey == playingCopy_ && !state_->loading()
        && engine_->hasDeck()) {
        if (copySwitch_.gen) {
            engine_->cancelCopySwitch();
            copySwitch_ = {};
        }
        return;
    }
    if ((playing || songPlaying) && insideExtras() && !isVideoVersion(copyKey)) {
        leaveExtrasByLoad(extras_.stretches[size_t(extras_.at)].at, copyKey);
        return;
    }
    const bool otherEdit = isVideoVersion(copyKey) || isVideoVersion(playingCopy_);
    if ((playing || songPlaying) && !otherEdit && state_->isPlaying() && !state_->loading() && !engine_->paused()
        && engine_->hasDeck()) {
        switchCopy(cur, copyKey);
        return;
    }
    const double at = std::max({state_->loading() ? 0.0 : engine_->position(), state_->position(), pendingLoadSeek_});
    copyExclude_.clear();
    playingCopy_.clear();
    copiesLeft_ = false;
    pickCopy_ = copyKey;
    if (playing || songPlaying) {
        const bool held = engine_->paused();
        if (at > 1 && !otherEdit) resumeNextLoadAt(at);
        playTrack(cur, 0, PlayIntent::UserSelect, false, true);
        if (held) holdLoad(true);
        return;
    }
    if (state_->hasTrack()) {
        playNext(QJsonArray{t.toJson()}, true);
        queue_->setCurrentIndex(queue_->currentIndex() + 1);
        playTrack(queue_->at(queue_->currentIndex()), -1, PlayIntent::UserSelect, false, true);
        return;
    }
    releaseChip(false);
    queue_->clear();
    resetShufflePool();
    state_->setRadioActive(false);
    playTrack(t, -1, PlayIntent::UserSelect, false, true);
}

void PlaybackCoordinator::switchCopy(const Track& t, const QString& pick, bool upgrade) {
    const quint64 gen = ++switchGen_, play = playGen_;
    engine_->cancelCopySwitch();
    copySwitch_ = {gen, play, t, {}, {}, pick, {}, 0, {}, upgrade};
    switchFailedPick_.clear();
    state_->clearFailure();
    QJsonObject params{{"track", t.toJson()}, {"pick", pick}};
    if (!playingCopy_.isEmpty()) params["from"] = playingCopy_;
    if (upgrade) params["upgrade"] = true;
    if (!watchtimeVideoId_.isEmpty()) params["reporting"] = watchtimeVideoId_;
    if (!playReported_.isEmpty()) params["reported"] = QJsonArray::fromStringList(playReported_);
    std::fprintf(stderr, "[%9.1f] [copy] %s: %s %s while %s plays\n", meloLogMs(), qPrintable(t.id), qPrintable(pick),
                 upgrade ? "follows as the better copy" : "picked", qPrintable(playingCopy_));
    auto* c = sidecar_->call("song/stream", params, sidecar_->ytdlpTimeoutMs(60000) + kCopyChainMs);
    connect(c, &RpcCall::finished, this, [this, t, gen, play](const QJsonValue& r) {
        if (copySwitch_.gen == gen && playGen_ == play) onSwitchResolved(t, r.toObject());
    });
    connect(c, &RpcCall::failed, this, [this, t, gen, play](int code, const QString& m, const QJsonValue& data) {
        if (copySwitch_.gen == gen && playGen_ == play) failSwitch(t, code, m, data["source"].toString());
    });
}

void PlaybackCoordinator::onSwitchResolved(const Track& t, const QJsonObject& res) {
    if (!res["ok"].toBool()) { failSwitch(t, 0, res["error"].toString(), res["source"].toString()); return; }
    const QString url = res["url"].toString();
    if (url.isEmpty()) { failSwitch(t, 0, QStringLiteral("The source returned no playable stream.")); return; }
    if (res["copy"].toObject()["key"].toString() != copySwitch_.pick) { failSwitch(t, 0, QString()); return; }
    if (copySwitch_.upgrade && engine_->crossfading()) {
        QTimer::singleShot(200, this, [this, t, res, gen = copySwitch_.gen, play = copySwitch_.play] {
            if (copySwitch_.gen == gen && playGen_ == play) onSwitchResolved(t, res);
        });
        return;
    }
    rememberPluginVideo(t, res);
    if (pluginVideoUrls_.value(t.id) == url) engine_->setMuxedVideo(url);
    QString deck = deckCopy(t, res);
    if (deck.isEmpty()) deck = QStringLiteral("switch-%1").arg(copySwitch_.gen);
    copySwitch_.level = switchLevel(t, res["quality"].toObject());
    copySwitch_.held = !std::isfinite(res["quality"].toObject()["loudness"].toDouble(NAN));
    copySwitch_.spec = DeckSpec{url, t.id, 0, res["quality"].toObject()["sampleRate"].toInt(),
                                levelGainDb(copySwitch_.level, keepStart_, keepStart_ ? runFirstIn_ : copySwitch_.level), deck};
    copySwitch_.answer = res;
    copySwitch_.deck = deck;
    copySwitch_.offset = res["offset"].toDouble();
    const quint64 play = playGen_;
    disarm();
    if (playGen_ != play) return;
    if (!engine_->switchCopy(copySwitch_.spec, copySwitch_.offset, kCopyFadeSeconds)) loadSwitch();
}

void PlaybackCoordinator::loadSwitch() {
    const bool held = engine_->paused();
    const double at = std::max(0.0, std::max(engine_->position(), state_->position()) + copySwitch_.offset);
    DeckSpec spec = copySwitch_.spec;
    spec.startAt = at;
    engine_->loadTrack(spec, false);
    if (held) engine_->setPaused(true);
    adoptSwitch(spec.copy);
    state_->setPosition(at);
}

void PlaybackCoordinator::resumeNextLoadAt(double at) { resumeFrom_ = at; }

void PlaybackCoordinator::keepPickThroughRetry(double& at) {
    if (copySwitch_.pick.isEmpty() || copySwitch_.play != playGen_) return;
    pickCopy_ = copySwitch_.pick;
    at = std::max(0.0, at + copySwitch_.offset);
    std::fprintf(stderr, "[%9.1f] [copy] the playing copy failed mid-switch: the retry plays %s\n", meloLogMs(),
                 qPrintable(pickCopy_));
}

void PlaybackCoordinator::adoptSwitch(const QString& deck, std::optional<double> soundOffset) {
    if (deck.isEmpty() || deck != copySwitch_.deck || copySwitch_.play != playGen_) return;
    const CopySwitch s = std::exchange(copySwitch_, {});
    const QString fromKey = playingKey_;
    const Track& t = s.track;
    const QJsonObject& res = s.answer;
    copyExclude_.clear();
    pickCopy_ = s.pick;
    adoptCopy(t, res, &s.level);
    if (s.held) heldDeck_ = s.deck;
    if (count_.open()) count_.setCopy(playingKey_);
    sidecar_->call("song/switched", {{"track", t.toJson()}, {"copy", res["copy"]}, {"tried", res["tried"]}});
    engine_->setCurrentGainDb(levelDb_);
    labelDeck_ = s.deck;
    const QString url = res["url"].toString();
    setStreamUrl(url);
    errorRetryId_.clear();
    Track merged = withShownNames(t, state_->currentTrack());
    if (merged.title.isEmpty() && !res["title"].toString().isEmpty()) merged.title = res["title"].toString();
    if (isOwnCopy(t, playingKey_)) {
        if (!res["channel"].toString().isEmpty()) merged.channel = res["channel"].toString();
        if (merged.channelId.isEmpty()) merged.channelId = res["channelId"].toString();
    }
    if (res["duration"].toDouble() > 0) merged.duration = res["duration"].toDouble();
    state_->setTrack(merged);
    state_->setDuration(merged.duration);
    std::fprintf(stderr, "[%9.1f] [play] %s · gain %.1f dB\n", meloLogMs(),
                 PlayLine::line(t.id, merged.title, t.source, res, false, failedCopies()).toUtf8().constData(), levelDb_);
    reportPlay(merged, res, merged.duration, count_.open());
    startHeld_ = true;
    skipStart_ = skipEnd_ = 0;
    sponsorForCopy(t, res, playGen_);
    edgesChanged();
    if (settings_->silenceSkip() && pluginVideoUrls_.value(t.id) != url) {
        auto* sc = sidecar_->call("audio/detectSilence",
            {{"source", url}, {"duration", merged.duration}, {"videoId", t.id}});
        connect(sc, &RpcCall::finished, this, [this, id = t.id, url](const QJsonValue& r) {
            if (currentTrackId_ != id || streamUrl_ != url) return;
            const QJsonObject o = r.toObject();
            adoptSilence(o["skipStart"].toDouble(), o["skipEnd"].toDouble());
        });
    }
    const std::optional<double> lead = soundOffset ? soundOffset
        : res.contains("offset") ? std::optional<double>(s.offset) : std::nullopt;
    if (lead && !fromKey.isEmpty() && fromKey != playingKey_ && !isVideoVersion(fromKey) && !isVideoVersion(playingKey_)) {
        std::fprintf(stderr, "[%9.1f] [video] %s: %s runs %+.3f s from %s, sent as its lead\n", meloLogMs(), qPrintable(t.id),
                     qPrintable(playingKey_), *lead, qPrintable(fromKey));
        sidecar_->call("song/measured", {{"track", t.toJson()}, {"a", fromKey}, {"b", playingKey_}, {"offset", *lead},
                                         {"how", "switch"}});
    }
    if (state_->videoSupported() && state_->videoWanted()) requestPicture(t, false, playingKey_, streamUrl_, true);
}

static QString sourceOfKey(const QString& key) {
    const QString k = key.startsWith(QLatin1String("link:")) ? key.mid(5) : key;
    const QString source = k.section(QLatin1Char(':'), 0, 0);
    return source == QLatin1String("downloaded") ? QString() : source;
}

void PlaybackCoordinator::failSwitch(Track t, int code, const QString& reason, const QString& source) {
    const CopySwitch s = std::exchange(copySwitch_, {});
    if (s.upgrade) {
        std::fprintf(stderr, "[%9.1f] [copy] the better copy %s of %s failed: %s (%d); %s plays on\n", meloLogMs(),
                     qPrintable(s.pick), qPrintable(t.id), qPrintable(reason), code, qPrintable(playingCopy_));
        return;
    }
    switchFailedPick_ = s.pick;
    const QString cause = PlayerState::failCauseFor(code);
    std::fprintf(stderr, "[%9.1f] [melo] the picked copy %s of %s failed: %s (%d) cause=%s; %s plays on\n", meloLogMs(),
                 qPrintable(s.pick), qPrintable(t.id), qPrintable(reason), code, qPrintable(cause), qPrintable(playingCopy_));
    lastFailure_ = {
        {"time", QDateTime::currentDateTimeUtc().toString(Qt::ISODate)},
        {"track", t.id}, {"cause", cause}, {"code", code}, {"reason", reason}, {"copy", s.pick},
        {"position", QString::number(std::max(engine_->position(), 0.0), 'f', 1)},
        {"pipelineError", lastPipelineError_.isEmpty() ? QStringLiteral("-") : lastPipelineError_},
    };
    const QString from = !source.isEmpty() && source != QLatin1String("downloaded") ? source : sourceOfKey(s.pick);
    state_->setFailure(cause, reason.isEmpty() ? QStringLiteral("The track could not be loaded.") : reason,
                       from.isEmpty() ? t.source : from, t.id);
}

QString PlaybackCoordinator::playingSourceOf(const Track& t) const {
    if (labelTrackId_ != t.id || labelSource_ == QLatin1String("downloaded")) return {};
    return labelSource_;
}

void PlaybackCoordinator::correctHeldLevel() {
    if (heldDeck_.isEmpty()) return;
    const auto m = engine_->currentLoudness();
    if (!m || m->copy != heldDeck_) return;
    heldDeck_.clear();
    LevelInput in;
    in.loudness = m->lufs;
    in.albumRun = levelIn_.albumRun;
    levelIn_ = in;
    const double was = levelDb_;
    levelDb_ = levelGainDb(levelIn_, levelInRun_, runFirstIn_);
    std::fprintf(stderr, "[%9.1f] [level] %s estimated at %.2f LUFS from %.0f s: gain %.1f dB -> %.1f dB over %.0f s\n",
                 meloLogMs(), qPrintable(currentTrackId_), m->lufs, m->seconds, was, levelDb_, kCorrectSeconds);
    engine_->setCurrentGainDb(levelDb_, kCorrectSeconds);
}

LevelInput PlaybackCoordinator::switchLevel(const Track& t, const QJsonObject& quality) const {
    const int cur = queue_->currentIndex();
    const int row = cur >= 0 && cur < queue_->count() && queue_->at(cur).id == t.id ? cur : -1;
    return switchedLevel(levelIn_, levelInputOf(quality, row, keepStart_));
}

void PlaybackCoordinator::failPlay(const Track& t, int code, const QString& reason, const QString& source) {
    ++playGen_;
    keepPlay_ = false;
    endPlay();
    switchFailedPick_.clear();
    fallingBack_ = false;
    playingCopy_.clear();
    state_->clearPlayingCopy();
    copyExclude_.clear();
    copiesLeft_ = false;
    endHold_.stop();
    state_->setLoading(false);
    crossfadeHandling_ = false;
    crossfadeTriggered_ = false;
    flushWatchtime();
    engine_->stop();
    state_->setIsPlaying(false);
    state_->setPosition(0);
    const QString cause = PlayerState::failCauseFor(code);
    const double at = resumeId_ == t.id ? resumeAt_ : -1;
    const QString relay = streamDropped_ ? QStringLiteral("dropped at byte %1").arg(droppedAt_)
                                         : QStringLiteral("ok");
    lastFailure_ = {
        {"time", QDateTime::currentDateTimeUtc().toString(Qt::ISODate)},
        {"track", t.id}, {"cause", cause}, {"code", code}, {"reason", reason},
        {"position", at >= 0 ? QString::number(at, 'f', 1) : QStringLiteral("-")},
        {"relay", relay}, {"streamErrors", streamErrorStreak_},
        {"pipelineError", lastPipelineError_.isEmpty() ? QStringLiteral("-") : lastPipelineError_},
    };
    std::fprintf(stderr, "[%9.1f] [melo] can't play %s: %s (%d) cause=%s at=%s relay=%s streamErrors=%d pipeline=\"%s\"\n",
                 meloLogMs(), t.id.toUtf8().constData(), reason.toUtf8().constData(), code,
                 cause.toUtf8().constData(), lastFailure_.value("position").toString().toUtf8().constData(),
                 relay.toUtf8().constData(), streamErrorStreak_,
                 lastFailure_.value("pipelineError").toString().toUtf8().constData());
    state_->setFailure(cause,
                       reason.isEmpty() ? QStringLiteral("The track could not be loaded.") : reason,
                       source.isEmpty() || source == QLatin1String("downloaded") ? t.source : source, t.id);
}

void PlaybackCoordinator::answerFailure(const QString& action) {
    state_->clearFailure();
    const Track t = state_->currentTrack();
    const QString pick = std::exchange(switchFailedPick_, QString());
    if (action == QLatin1String("skip")) { nextBuiltin(); return; }
    if (!t.isValid()) return;
    if (action == QLatin1String("retry") && !pick.isEmpty() && state_->isPlaying() && !state_->loading()
        && !engine_->paused() && engine_->hasDeck()) {
        switchCopy(t, pick);
        return;
    }
    if (action == QLatin1String("retry") && !pick.isEmpty() && !state_->loading()) {
        const double at = std::max(engine_->position(), state_->position());
        const bool held = engine_->paused();
        copyExclude_.clear();
        pickCopy_ = pick;
        if (at > 0) resumeNextLoadAt(at);
        playTrack(t, 0, PlayIntent::UserSelect, true, true);
        if (held) holdLoad(true);
        return;
    }
    if (action == QLatin1String("retry")) {
        const double at = resumeId_ == t.id ? resumeAt_ : -1;
        if (at > 0) resumeNextLoadAt(at);
        playTrack(t, 0, PlayIntent::UserSelect, true, true);
        return;
    }
    if (action == QLatin1String("browser")) {
        settings_->setStreamCookieSource(QStringLiteral("browser"));
        playTrack(t, 0, PlayIntent::UserSelect, true, true);
        return;
    }
    if (action == QLatin1String("update")) {
        const quint64 gen = ++playGen_;
        loadPaused_ = false;
        state_->setLoading(true);
        state_->setIsPlaying(true);
        auto* c = sidecar_->call("ytdlp/setChannel", {{"channel", "nightly"}}, 360000);
        auto then = [this, gen, t] {
            settings_->refresh();
            if (playGen_ != gen) return;
            state_->setLoading(false);
            const bool held = loadPaused_;
            playTrack(t, 0, PlayIntent::UserSelect, true, true);
            if (held) holdLoad(true);
        };
        connect(c, &RpcCall::finished, this, then);
        connect(c, &RpcCall::failed, this, then);
    }
}

void PlaybackCoordinator::refreshTrack(const QVariantMap& fresh, bool midPlay) {
    const Track t = state_->currentTrack();
    if (t.id.isEmpty() || fresh.value("id").toString() != t.id) return;
    if (midPlay && holdsNames(t.id)) {
        heldNames_.fresh = fresh;
        return;
    }
    applyFresh(t, fresh);
}

bool PlaybackCoordinator::holdsNames(const QString& id) {
    if (heldNames_.gen != playGen_) heldNames_ = {playGen_, false, {}};
    if (heldNames_.open || state_->loading() || state_->currentTrack().id != id) return false;
    return settings_ && settings_->uiGet(QStringLiteral("namesWhilePlaying"), QStringLiteral("now")).toString()
                            == QLatin1String("after");
}

void PlaybackCoordinator::applyFresh(Track t, const QVariantMap& fresh) {
    if (fresh.isEmpty()) return;
    const QString title = fresh.value("title").toString();
    const QString channel = fresh.value("channel").toString();
    const QString thumb = fresh.value("thumbnail").toString();
    const QString channelId = fresh.value("channelId").toString();
    const QString shownTitle = fresh.value("shownTitle").toString(), shownArtist = fresh.value("shownArtist").toString();
    const bool same = (title.isEmpty() || title == t.title) && (channel.isEmpty() || channel == t.channel)
        && (thumb.isEmpty() || thumb == t.thumbnail) && (channelId.isEmpty() || channelId == t.channelId);
    if (same && shownTitle == t.shownTitle && shownArtist == t.shownArtist) return;
    t.shownTitle = shownTitle;
    t.shownArtist = shownArtist;
    if (!channelId.isEmpty()) t.channelId = channelId;
    if (!title.isEmpty()) t.title = title;
    if (!channel.isEmpty()) t.channel = channel;
    if (!thumb.isEmpty()) t.thumbnail = thumb;
    state_->setTrack(t, !state_->loading());
}

void PlaybackCoordinator::showNames(const QString& id, const QString& shownTitle, const QString& shownArtist) {
    if (id.isEmpty() || (shownTitle.isEmpty() && shownArtist.isEmpty())) return;
    queue_->setShown(id, shownTitle, shownArtist);
    const Track t = state_->currentTrack();
    if (t.id != id || (t.shownTitle == shownTitle && t.shownArtist == shownArtist)) return;
    const QVariantMap fresh{{"id", id}, {"shownTitle", shownTitle}, {"shownArtist", shownArtist}};
    if (holdsNames(id)) { heldNames_.fresh = fresh; return; }
    applyFresh(t, fresh);
}

void PlaybackCoordinator::showNamesNow() {
    holdsNames(state_->currentTrack().id);
    heldNames_.open = true;
    applyFresh(state_->currentTrack(), std::exchange(heldNames_.fresh, {}));
}

void PlaybackCoordinator::fetchSuggestions(const QString& videoId, bool keepInfo) {
    if (!keepInfo) state_->setTrackInfo({});
    const QString forTrack = currentTrackId_;
    if (videoId.isEmpty()) {
        const Track cur = state_->currentTrack();
        if (!chipHeld() && cur.id == forTrack && isPluginTrack(cur)) fetchRelated(cur);
        return;
    }
    if (videoId.startsWith("local-")) return;
    if (chipHeld()) {
        advanceChipList(videoId);
        auto* c = sidecar_->call("yt/getNext", {{"videoId", videoId}});
        connect(c, &RpcCall::finished, this, [this, forTrack](const QJsonValue& r) {
            if (currentTrackId_ != forTrack) return;
            state_->setTrackInfo(r.toObject()["info"].toObject().toVariantMap());
        });
        return;
    }
    suggestionsCursor_.clear();
    relatedTrack_ = {};
    setFetching(suggestionsFetching_, true);
    const quint64 seq = ++suggestionsSeq_;
    auto* c = sidecar_->call("yt/getNext", {{"videoId", videoId}, {"suggest", true}});
    connect(c, &RpcCall::finished, this, [this, forTrack, seq, videoId, t0 = meloLogMs()](const QJsonValue& r) {
        if (currentTrackId_ != forTrack) return;
        const QJsonObject o = r.toObject();
        state_->setTrackInfo(o["info"].toObject().toVariantMap());
        if (seq != suggestionsSeq_) return;
        if (o["mixed"].toBool()) {
            fetchRelated(videoSongOf(state_->currentTrack(), videoId), o["chips"].toArray(), videoId);
            return;
        }
        setFetching(suggestionsFetching_, false);
        QList<Track> sugg;
        for (const auto& v : o["suggestions"].toArray()) sugg.append(Track::fromJson(v.toObject()));
        suggestions_->set(sugg, Track::fromJson(o["autoplay"].toObject()));
        logSuggestions(videoId, "youtube", t0);
        suggestionsCursor_ = o["continuation"].toString();
        setSuggestionChips(o["chips"].toArray(), videoId);
    });
    connect(c, &RpcCall::failed, this, [this, seq](int, const QString&) {
        if (seq != suggestionsSeq_) return;
        setFetching(suggestionsFetching_, false);
        if (chipLoading_ >= 0) { chipLoading_ = -1; emit suggestionChipsChanged(); }
    });
}

void PlaybackCoordinator::fetchRelated(const Track& t) {
    fetchRelated(songOf(t));
}

void PlaybackCoordinator::fetchRelated(const QJsonObject& track, const QJsonArray& chips, const QString& chipsVideo) {
    const QString forTrack = currentTrackId_;
    suggestionsCursor_.clear();
    relatedTrack_ = track;
    setFetching(suggestionsFetching_, true);
    const quint64 seq = ++suggestionsSeq_;
    auto* c = sidecar_->call("source/related", {{"track", relatedTrack_}, {"exclude", excludeIds()}});
    connect(c, &RpcCall::finished, this, [this, forTrack, seq, chips, chipsVideo, t0 = meloLogMs()](const QJsonValue& r) {
        if (currentTrackId_ != forTrack || seq != suggestionsSeq_) return;
        setFetching(suggestionsFetching_, false);
        const QJsonObject o = r.toObject();
        QList<Track> sugg;
        for (const auto& v : o["suggestions"].toArray()) sugg.append(Track::fromJson(v.toObject()));
        suggestions_->set(sugg, Track::fromJson(o["autoplay"].toObject()));
        logSuggestions(forTrack, "sources", t0);
        suggestionsCursor_ = o["continuation"].toString();
        setSuggestionChips(chips, chipsVideo.isEmpty() ? forTrack : chipsVideo);
    });
    connect(c, &RpcCall::failed, this, [this, seq](int, const QString& m) {
        if (seq != suggestionsSeq_) return;
        std::fprintf(stderr, "[%9.1f] [related] failed: %s\n", meloLogMs(), m.toUtf8().constData());
        setFetching(suggestionsFetching_, false);
        if (chipLoading_ >= 0) { chipLoading_ = -1; emit suggestionChipsChanged(); }
    });
}

void PlaybackCoordinator::logSuggestions(const QString& seed, const char* from, double since) const {
    const Track a = suggestions_->autoplayTrack();
    std::fprintf(stderr, "[%9.1f] [suggest] %s from %s: %d rows, autoplay %s, %.0f ms\n", meloLogMs(), qPrintable(seed), from,
                 suggestions_->count(), a.isValid() ? qPrintable(a.id) : "none", meloLogMs() - since);
}

QJsonArray PlaybackCoordinator::excludeIds() const {
    QJsonArray out;
    QSet<QString> seen;
    const auto add = [&](const Track& t) {
        if (t.id.isEmpty() || seen.contains(t.id)) return;
        seen.insert(t.id);
        out.append(t.id);
    };
    for (const Track& t : queue_->tracks()) add(t);
    for (const Track& t : playHistory_) add(t);
    return out;
}

void PlaybackCoordinator::loadMoreSuggestions() {
    if (suggestionsCursor_.isEmpty() || suggestionsFetching_) return;
    setFetching(suggestionsFetching_, true);
    const QString token = suggestionsCursor_;
    const quint64 seq = suggestionsSeq_;
    auto* c = relatedTrack_.isEmpty()
        ? sidecar_->call("yt/nextContinuation", {{"token", token}})
        : sidecar_->call("source/related", {{"track", relatedTrack_}, {"continuation", token},
                                            {"exclude", excludeIds()}});
    connect(c, &RpcCall::finished, this, [this, seq](const QJsonValue& r) {
        if (seq != suggestionsSeq_) return;
        setFetching(suggestionsFetching_, false);
        const QJsonObject o = r.toObject();
        QList<Track> more;
        for (const auto& v : o["suggestions"].toArray()) more.append(Track::fromJson(v.toObject()));
        suggestions_->append(more, chipHeld());
        suggestionsCursor_ = o["continuation"].toString();
        if (chipHeld())
            std::fprintf(stderr, "[%9.1f] [chips] more: %d rows, autoplay %s\n", meloLogMs(),
                         int(more.size()), suggestions_->autoplayTrack().id.toUtf8().constData());
    });
    connect(c, &RpcCall::failed, this, [this, seq](int, const QString&) {
        if (seq == suggestionsSeq_) setFetching(suggestionsFetching_, false);
    });
}

QVariantList PlaybackCoordinator::suggestionChips() const {
    QVariantList out;
    for (const auto& v : chips_) out.append(QVariantMap{{"label", v.toObject()["label"].toString()}});
    return out;
}

void PlaybackCoordinator::setSuggestionChips(const QJsonArray& chips, const QString& videoId) {
    chips_ = chips;
    chipsVideoId_ = videoId;
    chipAll_ = chips.isEmpty() ? -1 : 0;
    for (int i = 0; i < chips.size(); ++i)
        if (chips.at(i).toObject()["selected"].toBool()) { chipAll_ = i; break; }
    chipIndex_ = chipAll_;
    chipLoading_ = -1;
    emit suggestionChipsChanged();
}

void PlaybackCoordinator::pickSuggestionChip(int index) {
    if (index < 0 || index >= chips_.size() || index == chipIndex_) return;
    const QJsonObject chip = chips_.at(index).toObject();
    std::fprintf(stderr, "[%9.1f] [chips] pick %s\n", meloLogMs(),
                 chip["label"].toString().toUtf8().constData());
    if (index == chipAll_) {
        releaseChip(false);
        chipLoading_ = index;
        emit suggestionChipsChanged();
        fetchSuggestions(ytIdOf(state_->currentTrack()), true);
        return;
    }
    const int before = chipIndex_;
    chipIndex_ = index;
    chipLoading_ = index;
    emit suggestionChipsChanged();
    suggestionsCursor_.clear();
    relatedTrack_ = {};
    setFetching(suggestionsFetching_, true);
    const quint64 seq = ++suggestionsSeq_;
    auto* c = sidecar_->call("yt/getChipNext", {{"videoId", chipsVideoId_},
                                                {"playlistId", chip["playlistId"]},
                                                {"params", chip["params"]}});
    connect(c, &RpcCall::finished, this, [this, seq](const QJsonValue& r) {
        if (seq != suggestionsSeq_) return;
        adoptChipList(r.toObject());
    });
    connect(c, &RpcCall::failed, this, [this, seq, before](int, const QString& m) {
        if (seq != suggestionsSeq_) return;
        std::fprintf(stderr, "[%9.1f] [chips] list failed: %s\n", meloLogMs(), m.toUtf8().constData());
        setFetching(suggestionsFetching_, false);
        chipIndex_ = before;
        chipLoading_ = -1;
        emit suggestionChipsChanged();
    });
}

void PlaybackCoordinator::adoptChipList(const QJsonObject& o) {
    setFetching(suggestionsFetching_, false);
    chipLoading_ = -1;
    emit suggestionChipsChanged();
    QList<Track> sugg;
    for (const auto& v : o["suggestions"].toArray()) sugg.append(Track::fromJson(v.toObject()));
    suggestions_->set(sugg, Track::fromJson(o["autoplay"].toObject()));
    suggestionsCursor_ = o["continuation"].toString();
    const QString playing = ytIdOf(state_->currentTrack());
    if (chipHeld() && playing != chipsVideoId_) suggestions_->dropThrough(playing);
    std::fprintf(stderr, "[%9.1f] [chips] list %s: %d rows, autoplay %s\n", meloLogMs(),
                 chipIndex_ >= 0 ? chips_.at(chipIndex_).toObject()["label"].toString().toUtf8().constData() : "",
                 suggestions_->count(), suggestions_->autoplayTrack().id.toUtf8().constData());
}

void PlaybackCoordinator::advanceChipList(const QString& videoId) {
    suggestions_->dropThrough(videoId);
    std::fprintf(stderr, "[%9.1f] [chips] held %s at %s: %d rows, autoplay %s\n", meloLogMs(),
                 chips_.at(chipIndex_).toObject()["label"].toString().toUtf8().constData(),
                 videoId.toUtf8().constData(), suggestions_->count(),
                 suggestions_->autoplayTrack().id.toUtf8().constData());
    if (suggestions_->count() == 0 && suggestionsCursor_.isEmpty() && !suggestionsFetching_) {
        releaseChip(true);
        return;
    }
    if (suggestions_->count() < 5) loadMoreSuggestions();
}

void PlaybackCoordinator::releaseChip(bool refetch) {
    const bool held = chipHeld() || chipLoading_ >= 0;
    if (!held) return;
    std::fprintf(stderr, "[%9.1f] [chips] back to %s\n", meloLogMs(),
                 chipAll_ >= 0 ? chips_.at(chipAll_).toObject()["label"].toString().toUtf8().constData() : "none");
    chipIndex_ = chipAll_;
    chipLoading_ = -1;
    ++suggestionsSeq_;
    setFetching(suggestionsFetching_, false);
    emit suggestionChipsChanged();
    if (refetch) fetchSuggestions(ytIdOf(state_->currentTrack()), true);
}

void PlaybackCoordinator::onPositionTick(double pos, double dur) {
    if (state_->loading() || pos < 0) return;
    if (state_->live()) {
        if (pos > 30) liveRetries_ = 0;
        if (!uiFrozen_) {
            if (shift_.on) { showLive(); watchLiveStall(); }
            else state_->setPosition(pos);
        }
        if (!audition_.on) {
            count_.tick(pos);
            countIfDue();
        }
        return;
    }
    if (insideExtras()) { followInsideExtras(pos); return; }
    if (!watchtimeVideoId_.isEmpty()) watchtimeHeard_ = pos;
    correctHeldLevel();

    if (pos > 5.0 && (streamErrorStreak_ != 0 || !errorRetryId_.isEmpty())) {
        streamErrorStreak_ = 0;
        errorRetryId_.clear();
    }

    if (pendingLoadSeek_ >= 0) {
        const double s = pendingLoadSeek_;
        pendingLoadSeek_ = -1;
        startHeld_ = true;
        engine_->seekTo(s);
        count_.seek(s);
        state_->setPosition(s);
        return;
    }
    if (!startHeld_ && pos < startApplied_ - 0.25 && startSoughtAt_.isValid() && startSoughtAt_.elapsed() < 1500)
        return;
    if (!uiFrozen_) {
        state_->setPosition(pos);
        if (dur > 0) state_->setDuration(dur);
    }
    if (dur > 0 && playDuration_ <= 0 && count_.open()) {
        playDuration_ = dur;
        count_.setDuration(dur);
        sidecar_->call("song/length", {{"track", playTrack_.toJson()}, {"copy", count_.copy()}, {"duration", dur}});
    }

    const SkipBounds::Bounds b = bounds(dur);
    if (!startHeld_ && b.start > startApplied_ + 0.05 && pos >= b.start - 0.25) startApplied_ = b.start;
    const bool startMissed = !startHeld_ && pos < b.start - 0.25 && startSoughtAt_.isValid()
                             && startSoughtAt_.elapsed() > 1500;
    const double cfSec = crossfadeOut();
    const SkipBounds::Tick tk = SkipBounds::tick(pos, b, cfSec, startMissed ? -1 : startApplied_, startHeld_, dur);
    if (tk.seekTo >= 0) {
        std::fprintf(stderr, "[%9.1f] [edges] %.2f -> start %.2f\n", meloLogMs(), pos, tk.seekTo);
        engine_->seekToStart(tk.seekTo);
        count_.seek(tk.seekTo);
        startApplied_ = tk.seekTo;
        startSoughtAt_.start();
        return;
    }
    if (!audition_.on) {
        count_.tick(pos);
        countIfDue();
    }

    const double effectiveEnd = b.end;
    if (effectiveEnd <= 0) return;

    topUpMixQueue();
    topUpRadioQueue();

    const int pfPercent = settings_->prefetchPercent();
    if (pfPercent == 0 || (dur > 0 && pos / dur >= pfPercent / 100.0)) requestPrefetch();
    const double cfRaw = settings_->crossfadeSeconds();
    if (cfRaw > 0 && pos >= effectiveEnd - cfRaw - 15 && effectiveEnd - cfRaw - 15 > 0) requestPrefetch();

    followExtras(pos);
    if (extrasHoldEnd(pos)) return;
    armIfDue(pos, b, dur);
    if (!armed_.id.isEmpty() && engine_->nextArmed()) return;

    if ((tk.crossfade || tk.end) && !crossfadeTriggered_) {
        leaveTrack(tk.crossfade);
        return;
    }
    const double leaveAt = effectiveEnd - std::max(0.0, cfSec);
    const bool early = cfSec > 0 || effectiveEnd < dur - 0.05;
    if (early && !crossfadeTriggered_ && pos < leaveAt && leaveAt - pos <= 0.3 && !endAt_.isActive())
        endAt_.start(int((leaveAt - pos) * 1000));
}

void PlaybackCoordinator::leaveTrack(bool crossfade) {
    endAt_.stop();
    engine_->finishListening();
    std::fprintf(stderr, "[%9.1f] [edges] %.2f %s at %.2f\n", meloLogMs(), engine_->position(),
                 crossfade ? "crossfade to end" : "end", bounds().end);
    if (!crossfade) {
        engine_->endMeasure();
        if (engine_->position() < state_->duration() - 0.5) engine_->setPaused(true);
        onTrackEnded();
        return;
    }
    crossfadeTriggered_ = true;
    endPlay();
    if (crossfadeHandling_) return;
    crossfadeHandling_ = true;
    pushHistory();
    advance(true);
}

double PlaybackCoordinator::crossfadeOut() {
    const double cf = settings_->crossfadeSeconds();
    if (cf <= 0) return 0;
    const int target = upcomingIndex(true);
    const bool next = target >= 0 || autoplayNext().isValid()
                      || (state_->repeat() == PlayerState::RepeatOne && state_->hasTrack());
    const bool again = (target < 0 && state_->repeat() == PlayerState::RepeatOne)
                       || (target >= 0 && target < queue_->count() && queue_->at(target).id == currentTrackId_);
    if (next && !again && !prefetchedFor(target) && engine_->rateMayChange()) return 0;
    return next && transitionTo(target, prefetchedRate(target)) == Transition::Crossfade ? cf : 0;
}

Transition PlaybackCoordinator::transitionTo(int nextIndex, int nextRate) const {
    const bool gapless = gaplessOn();
    if (inAlbumOrder(queue_->currentIndex(), nextIndex)) return gapless ? Transition::Gapless : Transition::Cut;
    if (engine_->rateChangeFor(nextRate)) return Transition::Cut;
    if (settings_->crossfadeSeconds() > 0) return Transition::Crossfade;
    return gapless ? Transition::Gapless : Transition::Cut;
}

bool PlaybackCoordinator::retireRateChange() {
    const QString key = QStringLiteral("rateChange");
    if (!settings_->loaded() || !settings_->uiHas(key)) return false;
    QVariantMap set;
    const QVariant was = settings_->uiGet(key);
    if (was.typeId() == QMetaType::QString && was.toString() == QLatin1String("resample") && !audioSettingsOf(*settings_).rate) {
        const int open = engine_->outputRate();
        const bool listed = std::find(kFixedRates.cbegin(), kFixedRates.cend(), open) != kFixedRates.cend();
        set.insert(QStringLiteral("sampleRate"), QString::number(listed ? open : 48000));
    }
    settings_->uiApply(set, {key});
    return !settings_->uiHas(key);
}

void PlaybackCoordinator::applyAudioSettings() {
    if (retireRateChange()) return;
    const AudioSettings now = audioSettingsOf(*settings_);
    if (now.rate != audio_.rate) {
        disarm();
        engine_->setTargetRate(now.rate);
    }
    if (now.exclusive != audio_.exclusive) engine_->setExclusive(now.exclusive);
    if (now.crossfeed != audio_.crossfeed) engine_->setCrossfeed(now.crossfeed);
    const bool level = now.leveling != audio_.leveling || now.targetLufs != audio_.targetLufs;
    const bool peq = now.peq != audio_.peq || now.peqPreset != audio_.peqPreset;
    audio_ = now;
    if (peq) applyParametric();
    if (level) {
        disarm();
        if (state_->playingFrom().isEmpty()) return;
        levelDb_ = levelGainDb(levelIn_, levelInRun_, runFirstIn_);
        engine_->setCurrentGainDb(levelDb_);
    }
}

void PlaybackCoordinator::applyParametric() {
    PeqPreset preset = presetFromVariant(audio_.peqPreset);
    QString error;
    if (audio_.peqPreset.isEmpty() && audio_.peq.startsWith(kAutoEqPrefix)) {
        const QString key = audio_.peq.mid(kAutoEqPrefix.size());
        const QVariantMap& kept = audio_.peqAutoEq;
        if (kept.value(QStringLiteral("value")).toString() == audio_.peq
            && kept.value(QStringLiteral("commit")).toString() == AutoEqLibrary::commit()) {
            preset = presetFromVariant(kept.value(QStringLiteral("preset")).toMap());
        } else if (const auto shipped = AutoEqLibrary::preset(key)) {
            preset = *shipped;
            if (settings_)
                settings_->uiSet(QStringLiteral("peqAutoEq"), QVariantMap{{QStringLiteral("value"), audio_.peq},
                                                                          {QStringLiteral("commit"), AutoEqLibrary::commit()},
                                                                          {QStringLiteral("preset"), toVariant(*shipped)}});
        } else if (const QStringList parts = key.split(u'/'); parts.size() >= 3) {
            error = QStringLiteral("%1 (%2) is no longer in AutoEQ. Pick another.").arg(parts.mid(2).join(u'/'), parts.first());
        }
    } else if (settings_ && settings_->uiGet(QStringLiteral("peqAutoEq")).isValid()) {
        settings_->uiApply({}, {QStringLiteral("peqAutoEq")});
    }
    if (error != parametricError_) {
        parametricError_ = error;
        emit parametricErrorChanged();
    }
    engine_->setParametric(preset, !audio_.peq.isEmpty() && (!preset.bands.isEmpty() || preset.preampDb != 0));
}

QVariantMap PlaybackCoordinator::importParametric(const QString& path) const {
    constexpr qint64 kMaxBytes = 64 * 1024;
    const QFileInfo info(path);
    const QString file = info.fileName();
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly)) return {{QStringLiteral("error"), QStringLiteral("Could not read %1.").arg(file)}};
    const QByteArray bytes = f.read(kMaxBytes + 1);
    if (bytes.size() > kMaxBytes)
        return {{QStringLiteral("error"), QStringLiteral("%1 is over 64 KB. Pick an EqualizerAPO preset.").arg(file)}};
    QStringDecoder decode(QStringConverter::encodingForData(bytes).value_or(QStringConverter::Utf8));
    QString name = info.completeBaseName();
    for (const QLatin1String suffix : {QLatin1String(" ParametricEQ"), QLatin1String(" GraphicEQ"), QLatin1String(" FixedBandEQ")})
        if (name.endsWith(suffix) && name.size() > suffix.size()) { name.chop(suffix.size()); break; }
    QString error;
    const std::optional<PeqPreset> preset = parseEqualizerApo(decode(bytes), name, &error);
    if (!preset) return {{QStringLiteral("error"), QStringLiteral("%1 in %2.").arg(error, file)}};
    return {{QStringLiteral("preset"), toVariant(*preset)}};
}

QVariantMap PlaybackCoordinator::autoEqPreset(const QString& value) const {
    if (!value.startsWith(kAutoEqPrefix)) return {};
    const std::optional<PeqPreset> preset = AutoEqLibrary::preset(value.mid(kAutoEqPrefix.size()));
    return preset ? toVariant(*preset) : QVariantMap();
}

Track PlaybackCoordinator::autoplayNext(bool loading, bool* fromList) const {
    if (fromList) *fromList = false;
    const Track cur = state_->currentTrack();
    const QString curYt = ytIdOf(cur);
    const auto copyOfCurrent = [&](const Track& t) {
        if (t.id == currentTrackId_ || (cur.isValid() && sameSong(t, cur))) return true;
        const QString yt = ytIdOf(t);
        return !yt.isEmpty() && yt == curYt;
    };
    const Track a = suggestions_->autoplayTrack();
    if (a.isValid() && !copyOfCurrent(a) && isPlayable(a)) return a;
    if (suggestionsFetching_ && !loading) return {};
    for (int i = a.isValid() ? 1 : 0; i < suggestions_->count(); ++i) {
        const Track t = suggestions_->at(i);
        if (!t.isValid() || copyOfCurrent(t) || !isPlayable(t)) continue;
        bool heard = false;
        for (const Track& h : playHistory_)
            if (sameSong(t, h)) { heard = true; break; }
        if (heard) continue;
        if (fromList) *fromList = true;
        return t;
    }
    return {};
}

bool PlaybackCoordinator::prefetchedFor(int nextIndex) const {
    const QString id = nextIndex >= 0 && nextIndex < queue_->count() ? queue_->at(nextIndex).id
                                                                      : autoplayNext().id;
    return !id.isEmpty() && prefetched_["videoId"].toString() == id;
}

int PlaybackCoordinator::prefetchedRate(int nextIndex) const {
    if (!prefetchedFor(nextIndex)) return 0;
    return prefetched_["quality"].toObject()["sampleRate"].toInt();
}

bool PlaybackCoordinator::runAhead() const {
    const int cur = queue_->currentIndex();
    if (cur < 0 || cur + 1 >= queue_->count() || state_->repeat() == PlayerState::RepeatOne
        || queue_->at(cur).id != currentTrackId_)
        return false;
    return inAlbumOrder(cur, cur + 1) && isPlayable(queue_->at(cur + 1));
}

void PlaybackCoordinator::armIfDue(double pos, const SkipBounds::Bounds& b, double dur) {
    if (!armed_.id.isEmpty() && armed_.gen != playGen_) armed_ = {};
    if (!armed_.id.isEmpty() && !engine_->nextArmed()) {
        armed_ = {};
        ++armDrops_;
    }
    if (!armed_.id.isEmpty()) {
        if (pos < b.end - kArmWithin - kDisarmMargin) disarm();
        else checkArmed();
        if (!armed_.id.isEmpty()) sendArmedEnd(b, dur);
        return;
    }
    if ((!copySwitch_.pick.isEmpty() && copySwitch_.play == playGen_) || engine_->switchingCopy()) return;
    if (state_->loading() || crossfadeTriggered_ || streamDropped_ || armDrops_ >= 2 || b.end <= 0
        || pos < b.end - kArmWithin)
        return;
    if (state_->repeat() == PlayerState::RepeatOne) return;
    const int target = upcomingIndex(true);
    if (target < 0 && state_->radioActive()) return;
    const Track next = target >= 0 ? queue_->at(target) : autoplayNext();
    if (!next.isValid() || next.id == currentTrackId_ || prefetched_["videoId"].toString() != next.id) return;
    const QString url = prefetched_["url"].toString();
    if (url.isEmpty() || pluginVideoUrls_.value(next.id) == url) return;
    const int rate = prefetched_["quality"].toObject()["sampleRate"].toInt();
    if (transitionTo(target, rate) != Transition::Gapless || engine_->rateChangeFor(rate)) return;
    const bool run = inAlbumOrder(queue_->currentIndex(), target);
    double start = 0;
    if (!run) {
        const double d = prefetched_["duration"].toDouble() > 0 ? prefetched_["duration"].toDouble() : next.duration;
        const QVector<SkipBounds::Range> rs = sponsorOn()
            ? SkipBounds::ranges(prefetched_["sponsor"].toArray(), sponsorCategories(), d) : QVector<SkipBounds::Range>{};
        start = SkipBounds::bounds(rs, prefetched_["skipStart"].toDouble(), prefetched_["skipEnd"].toDouble(), d).start;
    }
    const LevelInput level = levelInputOf(prefetched_["quality"].toObject(), target, run);
    const double gain = levelGainDb(level, run, run ? runFirstIn_ : level);
    const QString token = deckCopy(next, prefetched_);
    if (!engine_->armNext(DeckSpec{url, next.id, start, rate, gain, token})) {
        ++armRefusals_;
        dropDeckCopy(token);
        return;
    }
    armed_ = {next.id, next, target, playGen_, run, start, -1, level, token};
    endAt_.stop();
    sendArmedEnd(b, dur);
}

void PlaybackCoordinator::sendArmedEnd(const SkipBounds::Bounds& b, double dur) {
    const double end = armed_.run || dur <= 0 || b.end >= dur - 0.05 ? -1 : b.end;
    if (end == armed_.endSent) return;
    armed_.endSent = end;
    engine_->setCurrentEndAt(end, currentTrackId_);
}

void PlaybackCoordinator::checkArmed() {
    if (armed_.id.isEmpty()) return;
    if (armed_.gen == playGen_ && !state_->loading() && !streamDropped_ && state_->repeat() != PlayerState::RepeatOne) {
        const int target = upcomingIndex(true);
        const QString id = target >= 0 ? queue_->at(target).id : autoplayNext().id;
        if (id == armed_.id && target == armed_.index && prefetched_["videoId"].toString() == armed_.id
            && transitionTo(target, prefetchedRate(target)) == Transition::Gapless
            && inAlbumOrder(queue_->currentIndex(), target) == armed_.run && (target >= 0 || !state_->radioActive()))
            return;
    }
    disarm();
}

void PlaybackCoordinator::disarm() {
    if (armed_.id.isEmpty()) return;
    const double endSent = armed_.endSent;
    engine_->disarmNext();
    if (armed_.id.isEmpty()) return;
    armed_ = {};
    std::fprintf(stderr, "[%9.1f] [melo] the next track is no longer armed\n", meloLogMs());
    if (endSent >= 0) engine_->setCurrentEndAt(-1, currentTrackId_);
}

void PlaybackCoordinator::adoptJoined(const QString& trackId) {
    if (armed_.id.isEmpty() || trackId != armed_.id || armed_.gen != playGen_) return;
    const Armed a = std::exchange(armed_, {});
    const QJsonObject pf = prefetched_["videoId"].toString() == trackId ? std::exchange(prefetched_, {}) : QJsonObject{};
    const double outEnd = std::max(state_->position(), bounds().end);
    QString skipped;
    upcomingIndex(true, &skipped);
    if (!skipped.isEmpty()) warnSkipped(skipped);
    pushHistory();
    int index = -1;
    if (a.index >= 0 && a.index < queue_->count() && queue_->at(a.index).id == trackId) index = a.index;
    for (int i = queue_->currentIndex() + 1; index < 0 && i >= 0 && i < queue_->count(); ++i)
        if (queue_->at(i).id == trackId) index = i;
    if (index >= 0) queue_->setCurrentIndex(index);
    std::fprintf(stderr, "[%9.1f] [timing] JOIN track=%s\n", meloLogMs(), trackId.toUtf8().constData());
    fallingBack_ = false;
    playingCopy_.clear();
    copyExclude_.clear();
    copiesLeft_ = false;
    pickCopy_.clear();
    state_->clearFailure();
    prefetchFailedId_.clear();
    queueEnded_ = false;
    resumeAt_ = -1;
    resumeId_.clear();
    endHold_.stop();
    keepPlay_ = false;
    endPlay();
    const quint64 gen = beginTrack(a.track, nullptr, a.run);
    adoptPrefetched(a.track, pf, gen, a.start, &a.level);
    beginPlay(state_->currentTrack(), playingKey_);
    labelDeck_ = a.copy;
    if (a.start > 0) state_->setPosition(a.start);
    listenIfAsked(state_->currentTrack(), pf, a.start);
    if (state_->videoWanted() && !engine_->hasVideoDeck()) requestVideo(a.track, false, playingKey_);
    beginAudio(PlayIntent::Advance);
    if (!audition_.on) sidecar_->sendPlayerEvent("stateChanged", {{"playing", state_->isPlaying()},
                                               {"position", state_->position()}, {"duration", state_->duration()}});
    crossfadeHandling_ = false;
    flushWatchtime(outEnd);
    const QString reportAs = pf["reportAs"].toString();
    playReported_.clear();
    startWatchtime(reportAs.isEmpty() ? reportedVideoId(a.track.id, a.track.source, a.track.youtubeId) : reportAs,
                   state_->currentTrack().duration);
    const QString upgrade = pf["upgrade"].toString();
    if (!upgrade.isEmpty()) switchCopy(state_->currentTrack(), upgrade, true);
    fetchSuggestions(ytIdOf(a.track));
    if (state_->radioActive()) topUpRadioQueue();
}

void PlaybackCoordinator::adoptSilence(double start, double end) {
    skipStart_ = start;
    skipEnd_ = end;
    edgesChanged();
}

void PlaybackCoordinator::adoptSponsor(const QJsonArray& segments) {
    sponsorSegments_ = segments;
    edgesChanged();
}

SkipBounds::Bounds PlaybackCoordinator::bounds(double duration) const {
    const double dur = duration >= 0 ? duration : state_->duration();
    const QVector<SkipBounds::Range> rs = sponsorOn()
        ? SkipBounds::ranges(sponsorSegments_, sponsorCategories(), dur) : QVector<SkipBounds::Range>{};
    return SkipBounds::bounds(rs, skipStart_, skipEnd_, dur, keepStart_, runAhead());
}

bool PlaybackCoordinator::sponsorOn() const {
    return settings_ && settings_->uiGet("sponsorBlock", false).toBool();
}

QStringList PlaybackCoordinator::sponsorCategories() const {
    const QVariant v = settings_ ? settings_->uiGet("sponsorBlockSkip") : QVariant();
    return v.canConvert<QStringList>() && v.typeId() != QMetaType::QString && v.isValid()
        ? v.toStringList() : SkipBounds::defaultCategories();
}

void PlaybackCoordinator::edgesChanged() {
    const SkipBounds::Bounds b = bounds();
    if (!startHeld_ && !state_->loading() && b.start > startApplied_ + 0.05 && engine_->raiseStart(b.start)) {
        std::fprintf(stderr, "[%9.1f] [edges] start raised to %.2f before first audio\n", meloLogMs(), b.start);
        startApplied_ = b.start;
        startSoughtAt_.start();
        state_->setPosition(b.start);
    }
    const QVariantList mid = SkipBounds::toVariant(b.mid);
    if (!currentTrackId_.isEmpty()) std::fprintf(stderr, "[%9.1f] [edges] %s start %.2f end %.2f, %d inside\n", meloLogMs(),
                 qPrintable(currentTrackId_), b.start, b.end, int(b.mid.size()));
    if (mid == sponsorMid_) return;
    sponsorMid_ = mid;
    emit sponsorRangesChanged();
}

void PlaybackCoordinator::sponsorForCopy(const Track& t, const QJsonObject& res, quint64 gen) {
    const QString video = sponsorVideoOf(t, copyKeyOf(t, res));
    if (video == sponsorFor_) return;
    sponsorFor_ = video;
    const bool had = !sponsorSegments_.isEmpty();
    sponsorSegments_ = {};
    if (had) edgesChanged();
    fetchSponsor(video, [this, gen, video](const QJsonArray& segs) {
        if (playGen_ != gen || sponsorFor_ != video) return;
        adoptSponsor(segs);
    });
}

bool PlaybackCoordinator::fetchSponsor(const QString& videoId, std::function<void(const QJsonArray&)> done) {
    if (!sponsorOn() || videoId.isEmpty()) return false;
    auto* c = sidecar_->call("sponsorblock/segments", {{"videoId", videoId}}, 10000);
    connect(c, &RpcCall::finished, this, [done](const QJsonValue& r) { done(r.toObject()["segments"].toArray()); });
    connect(c, &RpcCall::failed, this, [done](int, const QString&) { done({}); });
    return true;
}

void PlaybackCoordinator::onEngineEnded() {
    if (crossfadeHandling_ || state_->loading() || !state_->hasTrack() || insideExtras()) { onTrackEnded(); return; }
    if (state_->live()) { liveFailed("ended"); return; }
    const double at = std::max(engine_->position(), state_->position());
    if (streamDropped_) { streamLost(at); return; }
    const double dur = std::max(state_->duration(), state_->currentTrack().duration);
    if (endsShort(at, dur) && pluginStreamCut(at)) return;
    if (endsShort(at, dur)) {
        endHoldAt_ = at;
        endHold_.start();
        return;
    }
    onTrackEnded();
}

bool PlaybackCoordinator::pluginStreamCut(double at) {
    if (labelSource_.isEmpty() || labelSource_ == QLatin1String("youtube") || labelSource_ == QLatin1String("downloaded")
        || !streamUrl_.startsWith(QLatin1String("http")))
        return false;
    const Track t = state_->currentTrack();
    const QString retryKey = t.id + QLatin1Char(' ') + playingCopy_;
    if (errorRetryId_ != retryKey) {
        errorRetryId_ = retryKey;
        std::fprintf(stderr, "[%9.1f] [melo] %s from %s ended at %.0f s, asking again\n", meloLogMs(),
                     qPrintable(t.id), qPrintable(playingCopy_), at);
        keepPickThroughRetry(at);
        if (at > 1) resumeNextLoadAt(at);
        playTrack(t, 0, PlayIntent::Advance, true, true);
        return true;
    }
    if (copiesLeft_) { fallBack(t, at); return true; }
    std::fprintf(stderr, "[%9.1f] [melo] %s from %s ended at %.0f s again, moving on\n", meloLogMs(),
                 qPrintable(t.id), qPrintable(playingCopy_), at);
    onTrackEnded();
    return true;
}

void PlaybackCoordinator::streamLost(double at) {
    const Track t = state_->currentTrack();
    if (copiesLeft_) { fallBack(t, at); return; }
    resumeAt_ = at;
    resumeId_ = t.id;
    failPlay(t, -32020, playbackProblem(), playingSourceOf(t));
}

void PlaybackCoordinator::onTrackEnded() {
    if (crossfadeHandling_) return;
    if (state_->loading()) return;
    if (audition_.on && audition_.play == playGen_) { endAudition(); return; }
    endPlay();
    state_->setIsPlaying(false);
    pushHistory();
    advance(false);
}

int PlaybackCoordinator::upcomingIndex(bool honorRepeatOne, QString* skipped) {
    const int n = queue_->count();
    const int cur = queue_->currentIndex();
    if (honorRepeatOne && state_->repeat() == PlayerState::RepeatOne && cur >= 0 && cur < n) return cur;
    if (n <= 0) return -1;

    if (state_->shuffle()) {
        const int i = drawShuffleIndex();
        if (skipped) *skipped = std::exchange(shuffleSkipped_, QString());
        return i;
    }
    const bool wrap = state_->repeat() == PlayerState::RepeatAll;
    for (int step = 1; step <= n; ++step) {
        int i = cur + step;
        if (i >= n) {
            if (!wrap) return -1;
            i -= n;
        }
        const Track t = queue_->at(i);
        if (isPlayable(t)) return i;
        if (skipped && skipped->isEmpty()) *skipped = nameOf(t);
    }
    return -1;
}

void PlaybackCoordinator::resetShufflePool() {
    shufflePlayed_.clear();
    pendingShuffle_ = -1;
    shuffleSkipped_.clear();
    const int cur = queue_->currentIndex();
    if (cur >= 0) shufflePlayed_.insert(cur);
}

int PlaybackCoordinator::drawShuffleIndex() {
    const int n = queue_->count();
    const int cur = queue_->currentIndex();
    if (pendingShuffle_ >= 0 && pendingShuffle_ < n && pendingShuffle_ != cur
        && isPlayable(queue_->at(pendingShuffle_)))
        return pendingShuffle_;

    QList<int> pool;
    for (int i = 0; i < n; ++i)
        if (i != cur && !shufflePlayed_.contains(i)) pool << i;
    bool refilled = false;
    for (;;) {
        while (!pool.isEmpty()) {
            const int i = pool.takeAt(int(QRandomGenerator::global()->bounded(pool.size())));
            if (isPlayable(queue_->at(i))) {
                pendingShuffle_ = i;
                return i;
            }
            shufflePlayed_.insert(i);
            if (shuffleSkipped_.isEmpty()) shuffleSkipped_ = nameOf(queue_->at(i));
        }
        if (refilled || state_->repeat() != PlayerState::RepeatAll) break;
        refilled = true;
        shufflePlayed_.clear();
        for (int i = 0; i < n; ++i)
            if (i != cur || n == 1) pool << i;
    }
    if (refilled && cur >= 0 && isPlayable(queue_->at(cur))) return cur;
    return -1;
}

void PlaybackCoordinator::advance(bool viaCrossfade) {
    const bool cfOnSkip = viaCrossfade;
    auto proceed = [this, cfOnSkip](bool ) { advanceTo(cfOnSkip, false); };
    if (state_->radioActive() && state_->repeat() != PlayerState::RepeatOne)
        appendRadioTrackThen(proceed);
    else proceed(false);
}

void PlaybackCoordinator::advanceTo(bool cfOnSkip, bool waited) {
    stopSuggestWait();
    QString skipped;
    const int target = upcomingIndex(true, &skipped);
    if (!skipped.isEmpty()) warnSkipped(skipped);
    bool listed = false;
    if (target >= 0) {
        runIn_ = inAlbumOrder(queue_->currentIndex(), target);
        queue_->setCurrentIndex(target);
        logAdvance(cfOnSkip ? "crossfade" : "end", queue_->at(target), "queue");
        playTrack(queue_->at(target), cfOnSkip ? 1 : -1);
    } else if (state_->repeat() == PlayerState::RepeatOne && state_->hasTrack()) {
        logAdvance(cfOnSkip ? "crossfade" : "end", state_->currentTrack(), "repeat");
        playTrack(state_->currentTrack(), cfOnSkip ? 1 : -1);
    } else if (const Track pick = autoplayNext(cfOnSkip || waited, &listed); pick.isValid()) {
        logAdvance(cfOnSkip ? "crossfade" : "end", pick, listed ? "up next" : "autoplay");
        playTrack(pick, cfOnSkip ? 1 : -1);
    } else if (suggestionsFetching_ && !cfOnSkip && !waited) {
        logAdvance("end", {}, "waiting for suggestions");
        queueEnded_ = true;
        const quint64 gen = playGen_;
        const auto resume = [this, gen] {
            if (suggestionsFetching_ && suggestWait_.isActive()) return;
            stopSuggestWait();
            if (playGen_ != gen || !queueEnded_) return;
            advanceTo(false, true);
        };
        suggestLanded_ = connect(this, &PlaybackCoordinator::loadingMoreChanged, this, resume, Qt::QueuedConnection);
        connect(&suggestWait_, &QTimer::timeout, this, resume);
        suggestWait_.setSingleShot(true);
        suggestWait_.start(kSuggestWaitMs);
    } else {
        logAdvance(cfOnSkip ? "crossfade" : "end", {}, "nothing left");
        crossfadeHandling_ = false;
        queueEnded_ = true;
        pingWatchtime();
        flushWatchtime();
    }
}

void PlaybackCoordinator::stopSuggestWait() {
    suggestWait_.stop();
    suggestWait_.disconnect();
    disconnect(suggestLanded_);
}

void PlaybackCoordinator::appendRadioTrackThen(std::function<void(bool)> cont) {
    if (station_) {
        if (stationRowsAhead() > 0) {
            topUpRadioQueue();
            cont(true);
        } else {
            stationBatchThen(std::move(cont));
        }
        return;
    }
    auto* c = sidecar_->call("radio/next");
    connect(c, &RpcCall::finished, this, [this, cont](const QJsonValue& r) {
        const QJsonObject o = r.toObject();
        if (o["ok"].toBool()) {
            for (const Track& t : admitted({Track::fromJson(o["track"].toObject())})) queue_->append(t);
        } else {
            state_->setRadioActive(false);
        }
        cont(o["ok"].toBool());
    });
    connect(c, &RpcCall::failed, this, [this, cont](int, const QString&) {
        state_->setRadioActive(false);
        cont(false);
    });
}

bool PlaybackCoordinator::offer(const QString& action) {
    return interceptOffer_ && interceptOffer_(action);
}

void PlaybackCoordinator::setInterceptOffer(std::function<bool(const QString& action)> fn) {
    interceptOffer_ = std::move(fn);
}

void PlaybackCoordinator::setInterceptOccupied(std::function<bool(const QString& action)> fn) {
    interceptOccupied_ = std::move(fn);
}

void PlaybackCoordinator::beginAudio(PlayIntent intent) {
    const bool occupyPlay = intent == PlayIntent::UserSelect
        && interceptOccupied_ && interceptOccupied_(QStringLiteral("play"));
    if (occupyPlay) {
        engine_->setPaused(true);
        state_->setIsPlaying(false);
        if (offer(QStringLiteral("play"))) return;
        playBuiltin();
        return;
    }
    state_->setIsPlaying(true);
}

void PlaybackCoordinator::next() {
    if (offer(QStringLiteral("next"))) return;
    nextBuiltin();
}

void PlaybackCoordinator::nextBuiltin() {
    pushHistory();
    const bool orphaned = state_->loading();
    if (orphaned) { playGen_++; state_->setLoading(false); }
    const quint64 gen = playGen_;
    const bool cfOnSkip = settings_->uiGet("crossfadeOnSkip", false).toBool();
    const bool queueSpent = station_ ? stationRowsAhead() == 0
                                     : queue_->currentIndex() + 1 >= queue_->count();
    if (state_->radioActive() && queueSpent) {
        appendRadioTrackThen([this, cfOnSkip, orphaned, gen](bool) {
            if (playGen_ != gen) return;
            QString skipped;
            const int target = upcomingIndex(false, &skipped);
            if (!skipped.isEmpty()) warnSkipped(skipped);
            if (target >= 0) {
                queue_->setCurrentIndex(target);
                logAdvance("next", queue_->at(target), "radio");
                playTrack(queue_->at(target), cfOnSkip ? 1 : 0);
            } else {
                logAdvance("next", {}, "nothing left");
                if (orphaned) dropOutgoing();
            }
        });
        return;
    }
    QString skipped;
    const int target = upcomingIndex(false, &skipped);
    if (!skipped.isEmpty()) warnSkipped(skipped);
    bool listed = false;
    if (target >= 0) {
        queue_->setCurrentIndex(target);
        logAdvance("next", queue_->at(target), "queue");
        playTrack(queue_->at(target), cfOnSkip ? 1 : 0);
    } else if (const Track pick = autoplayNext(true, &listed); pick.isValid()) {
        logAdvance("next", pick, listed ? "up next" : "autoplay");
        playTrack(pick, cfOnSkip ? 1 : 0);
    } else {
        logAdvance("next", {}, "nothing left");
        if (orphaned) dropOutgoing();
    }
}

void PlaybackCoordinator::logAdvance(const char* how, const Track& to, const char* why) const {
    const Track a = suggestions_->autoplayTrack();
    std::fprintf(stderr, "[%9.1f] [queue] %s after %s: %s (%s, row %d of %d), autoplay %s%s\n", meloLogMs(), how,
                 qPrintable(currentTrackId_), to.isValid() ? qPrintable(to.id) : "none", why,
                 queue_->currentIndex() + 1, queue_->count(), a.isValid() ? qPrintable(a.id) : "none",
                 suggestionsFetching_ ? " (loading)" : "");
}

void PlaybackCoordinator::dropOutgoing() {
    pingWatchtime();
    engine_->stop();
    state_->setIsPlaying(false);
    queueEnded_ = true;
    flushWatchtime();
}

void PlaybackCoordinator::previous() {
    if (offer(QStringLiteral("prev"))) return;
    previousBuiltin();
}

void PlaybackCoordinator::previousBuiltin() {
    const double start = bounds().start;
    if (!state_->loading() && engine_->position() > start + 3) {
        startHeld_ = false;
        startApplied_ = start;
        moveTo(start, true);
        return;
    }
    const bool orphaned = state_->loading();
    if (orphaned) { playGen_++; state_->setLoading(false); }
    int back = queue_->currentIndex() - 1;
    QString skipped;
    for (; back >= 0 && !isPlayable(queue_->at(back)); --back)
        if (skipped.isEmpty()) skipped = nameOf(queue_->at(back));
    if (!skipped.isEmpty()) warnSkipped(skipped);
    if (back >= 0) {
        queue_->setCurrentIndex(back);
        playTrack(queue_->at(back), 0);
    } else if (!playHistory_.isEmpty()) {
        const Track prev = playHistory_.takeLast();
        playTrack(prev, 0);
    } else if (orphaned) {
        dropOutgoing();
    }
}

void PlaybackCoordinator::togglePlay() {
    const bool paused = state_->loading() ? !state_->isPlaying() : engine_->paused() || queueEnded_;
    if (offer(paused ? QStringLiteral("play") : QStringLiteral("pause"))) return;
    playOrPauseBuiltin();
}
void PlaybackCoordinator::holdLoad(bool paused) {
    loadPaused_ = paused;
    if (engine_->hasDeck()) engine_->setPaused(paused);
    state_->setIsPlaying(!paused);
}
void PlaybackCoordinator::playOrPauseBuiltin() {
    if (state_->loading()) { holdLoad(state_->isPlaying()); return; }
    if (queueEnded_ && state_->hasTrack()) { playTrack(state_->currentTrack(), 0, PlayIntent::UserSelect); return; }
    if (engine_->paused() && state_->live()) { playBuiltin(); return; }
    engine_->setPaused(!engine_->paused());
    state_->setIsPlaying(!engine_->paused());
}
void PlaybackCoordinator::playBuiltin() {
    if (state_->loading()) { holdLoad(false); return; }
    if (queueEnded_ && state_->hasTrack()) { playTrack(state_->currentTrack(), 0, PlayIntent::UserSelect); return; }
    if (!engine_->paused()) return;
    if (state_->live()) {
        const double at = livePlace();
        if (!shift_.on) {
            std::fprintf(stderr, "[%9.1f] [live] no recording: rejoining the station\n", meloLogMs());
            playTrack(state_->currentTrack(), 0, PlayIntent::UserSelect, true, true);
            return;
        }
        if (at < shift_.start) {
            std::fprintf(stderr, "[%9.1f] [live] paused past the oldest audio kept (%.0f s < %.0f s): rejoining live\n",
                         meloLogMs(), at, shift_.start);
            readLiveAt(-1, "rejoin");
        } else {
            readLiveAt(at, "resume");
        }
        return;
    }
    engine_->setPaused(false);
    state_->setIsPlaying(true);
}
void PlaybackCoordinator::pauseBuiltin() {
    if (state_->loading()) { holdLoad(true); return; }
    if (engine_->paused()) return;
    pingWatchtime();
    engine_->setPaused(true);
    state_->setIsPlaying(false);
}
void PlaybackCoordinator::stopBuiltin() {
    disarm();
    copySwitch_ = {};
    engine_->cancelCopySwitch();
    pauseBuiltin();
    if (state_->loading()) { seek(0); return; }
    startHeld_ = false;
    startApplied_ = bounds().start;
    moveTo(startApplied_, true);
}
void PlaybackCoordinator::readSignalPath() { engine_->readPathNow(); }

void PlaybackCoordinator::stop() {
    if (offer(QStringLiteral("stop"))) return;
    stopBuiltin();
}

void PlaybackCoordinator::audition(const QJsonObject& o, double seconds) {
    const Track t = Track::fromJson(o);
    if (!t.isValid()) return;
    const bool was = audition_.on;
    if (!was) {
        audition_.hadTrack = state_->hasTrack();
        audition_.song = state_->currentTrack();
        audition_.at = std::max(engine_->position(), state_->position());
        audition_.paused = state_->loading() ? loadPaused_ : engine_->paused() || queueEnded_;
    }
    audition_.on = true;
    audition_.id = t.id;
    auditionStarting_ = true;
    playTrack(t, 0, PlayIntent::UserSelect);
    auditionStarting_ = false;
    audition_.play = playGen_;
    auditionEnd_.setSingleShot(true);
    if (seconds > 0) auditionEnd_.start(int(std::clamp(seconds, 1.0, 60.0) * 1000));
    else auditionEnd_.stop();
    if (was != audition_.on) emit auditioningChanged();
}

void PlaybackCoordinator::endAudition() {
    auditionEnd_.stop();
    const Audition a = std::exchange(audition_, Audition{});
    if (a.on) emit auditioningChanged();
    if (!a.on || a.play != playGen_) return;
    auditionBack_ = true;
    if (!a.hadTrack || !a.song.isValid()) { emptyPlayer(); return; }
    if (a.at > 1) resumeNextLoadAt(a.at);
    auditionKeep_ = true;
    playTrack(a.song, 0, PlayIntent::Advance);
    if (a.paused) holdLoad(true);
}

void PlaybackCoordinator::emptyPlayer() {
    ++playGen_;
    endLive();
    disarm();
    copySwitch_ = {};
    engine_->cancelCopySwitch();
    engine_->stop();
    queueEnded_ = false;
    currentTrackId_.clear();
    state_->setLoading(false);
    state_->setIsPlaying(false);
    state_->setPosition(0);
    state_->setDuration(0);
    state_->clearPlayingCopy();
    state_->clearFailure();
    state_->setTrack(Track{});
}

void PlaybackCoordinator::adoptLive(const Track& t, const QJsonObject& answer) {
    const bool live = t.live || ((answer["live"].toBool() || lateLive_.contains(answer["url"].toString())) && !(t.duration > 0));
    if (!live) { endLive(); return; }
    Track cur = state_->currentTrack();
    if (!cur.live || cur.duration != 0) {
        cur.live = true;
        cur.duration = 0;
        state_->setTrack(cur);
    }
    state_->setDuration(0);
    const QJsonObject ts = answer["timeshift"].toObject();
    const QString source = ts["source"].toString();
    if (shift_.on && shift_.source != source) sidecar_->call("timeshift/close", {{"source", shift_.source}});
    shift_ = {};
    scale_.clear();
    stall_.clear();
    state_->setLiveBuffering(false);
    ++shiftGen_;
    liveRetry_.stop();
    if (!source.isEmpty()) {
        shift_.on = true;
        shift_.source = source;
        shift_.from = ts["from"].toDouble();
        shift_.rate = std::max(1.0, ts["rate"].toDouble(16000));
        shift_.at = ts.contains("at") ? ts["at"].toDouble() : shift_.from / shift_.rate;
        shift_.start = ts["start"].toDouble();
        shift_.edge = ts["edge"].toDouble();
        scale_.reading(shift_.edge, shift_.start, shift_.at);
        shiftPoll_.start();
    } else {
        shiftPoll_.stop();
    }
    engine_->setLiveUrl(answer["url"].toString());
    state_->setStreamTitle(QString());
    state_->setLive(true, scale_.window, scale_.behind);
    std::fprintf(stderr, "[%9.1f] [live] %s is a station%s\n", meloLogMs(), qPrintable(t.id),
                 shift_.on ? ", played from its recording" : ", with no recording");
}

void PlaybackCoordinator::endLive() {
    if (shift_.on) sidecar_->call("timeshift/close", {{"source", shift_.source}});
    shift_ = {};
    scale_.clear();
    stall_.clear();
    ++shiftGen_;
    shiftPoll_.stop();
    liveRetry_.stop();
    liveRetries_ = 0;
    state_->setStreamTitle(QString());
    state_->setLive(false);
}

double PlaybackCoordinator::livePlace() const {
    if (!shift_.on) return -1;
    return shift_.at + std::max(0.0, engine_->position());
}

void PlaybackCoordinator::watchLiveStall() {
    const double at = livePlace();
    const bool was = stall_.on;
    const bool on = stall_.update(meloLogMs(), at, state_->isPlaying() && !state_->loading(), shift_.edge - at);
    if (on != was)
        std::fprintf(stderr, "[%9.1f] [live] %s at %.1f s, the newest %.1f s\n", meloLogMs(),
                     on ? "buffering" : "playing again", at, shift_.edge);
    state_->setLiveBuffering(on);
}

void PlaybackCoordinator::showLive(bool ask) {
    if (!shift_.on || !state_->live()) return;
    const double at = livePlace();
    if (!uiFrozen_) state_->setPosition(std::max(0.0, at - shift_.start));
    if (!ask || !shiftPoll_.isActive()) return;
    const quint64 gen = shiftGen_;
    auto* c = sidecar_->call("timeshift/state", {{"source", shift_.source}, {"second", at}, {"from", shift_.from}});
    connect(c, &RpcCall::finished, this, [this, gen](const QJsonValue& r) {
        const QJsonObject o = r.toObject();
        if (gen != shiftGen_ || !shift_.on || !o.contains("edge")) return;
        if (o.contains("fromAt")) shift_.at = o["fromAt"].toDouble();
        shift_.rate = std::max(1.0, o["rate"].toDouble(shift_.rate));
        shift_.start = o["start"].toDouble();
        shift_.edge = o["edge"].toDouble();
        watchLiveStall();
        scale_.measured(shift_.edge, shift_.start, livePlace(), state_->isPlaying());
        if (!uiFrozen_) state_->setLive(true, scale_.window, scale_.behind);
        state_->setStreamTitle(o["title"].toString());
    });
}

void PlaybackCoordinator::goLive() {
    if (!state_->live() || !shift_.on || state_->loading()) return;
    readLiveAt(-1, "live");
}

void PlaybackCoordinator::readLiveAt(double at, const char* why) {
    if (!shift_.on) return;
    const quint64 gen = ++shiftGen_;
    const QString id = currentTrackId_;
    QJsonObject params{{"source", shift_.source}};
    if (at >= 0) params["from"] = at;
    std::fprintf(stderr, "[%9.1f] [live] %s: reading the recording from %s\n", meloLogMs(), why,
                 at >= 0 ? qPrintable(QStringLiteral("%1 s").arg(at, 0, 'f', 1)) : "now");
    auto* c = sidecar_->call("timeshift/open", params);
    connect(c, &RpcCall::finished, this, [this, gen, id](const QJsonValue& r) {
        if (gen != shiftGen_ || id != currentTrackId_ || !state_->live()) return;
        const QJsonObject o = r.toObject();
        const QString url = o["url"].toString();
        if (url.isEmpty()) { liveFailed("refused"); return; }
        shift_.from = o["from"].toDouble();
        shift_.rate = std::max(1.0, o["rate"].toDouble(16000));
        shift_.at = o.contains("at") ? o["at"].toDouble() : shift_.from / shift_.rate;
        shift_.start = o["start"].toDouble();
        shift_.edge = o["edge"].toDouble();
        stall_.clear();
        state_->setLiveBuffering(false);
        shiftPoll_.start();
        setStreamUrl(url);
        engine_->setLiveUrl(url);
        deckGen_ = playGen_;
        handledGen_ = 0;
        engine_->loadTrack(DeckSpec{url, id, 0, 0, levelDb_, labelDeck_}, true);
        state_->setIsPlaying(true);
        const double pos = std::max(0.0, shift_.at - shift_.start);
        state_->setPosition(pos);
        scale_.reading(shift_.edge, shift_.start, shift_.at);
        state_->setLive(true, scale_.window, scale_.behind);
        count_.seek(0);
        if (!audition_.on) sidecar_->sendPlayerEvent("seeked", {{"position", pos}, {"duration", 0.0}});
        emit seeked(pos);
    });
    connect(c, &RpcCall::failed, this, [this, gen](int, const QString&) {
        if (gen == shiftGen_) liveFailed("refused");
    });
}

void PlaybackCoordinator::liveFailed(const char* why) {
    if (liveRetry_.isActive()) return;
    if (++liveRetries_ > 8) {
        std::fprintf(stderr, "[%9.1f] [live] the station %s %d times: stopping\n", meloLogMs(), why, liveRetries_ - 1);
        liveRetries_ = 0;
        failPlay(state_->currentTrack(), -32020, playbackProblem(), playingSourceOf(state_->currentTrack()));
        return;
    }
    const int ms = std::min(30000, 1000 << std::min(5, liveRetries_ - 1));
    std::fprintf(stderr, "[%9.1f] [live] the station %s; reading it again in %d ms\n", meloLogMs(), why, ms);
    liveRetry_.start(ms);
}

void PlaybackCoordinator::seek(double seconds) {
    if (state_->live()) {
        if (!shift_.on || state_->loading()) return;
        const double at = shift_.start + std::max(0.0, seconds);
        if (at >= shift_.edge - 3) goLive();
        else readLiveAt(at, "seek");
        return;
    }
    startHeld_ = true;
    if (state_->loading()) {
        pendingLoadSeek_ = std::max(0.0, seconds);
        state_->setPosition(pendingLoadSeek_);
        return;
    }
    moveTo(seconds, true);
}

void PlaybackCoordinator::skipTo(double seconds) {
    if (state_->loading() || state_->live()) return;
    moveTo(seconds, false);
}

void PlaybackCoordinator::moveTo(double seconds, bool cutFade) {
    if (state_->live()) return;
    if (insideExtras()) {
        leaveExtrasByLoad(std::max(0.0, seconds), playingCopy_);
        emit seeked(std::max(0.0, seconds));
        return;
    }
    if (extras_.play == playGen_) {
        if (extras_.phase == Extras::Phase::Entering) engine_->cancelCopySwitch();
        extras_.phase = Extras::Phase::Idle;
        extras_.deck.clear();
        std::fill(extras_.done.begin(), extras_.done.end(), false);
    }
    pingWatchtime();
    if (!watchtimeVideoId_.isEmpty()) lastReportedTime_ = watchtimeHeard_ = std::max(0.0, seconds);
    endAt_.stop();
    engine_->seekTo(seconds, cutFade);
    count_.seek(seconds);
    const double pos = std::max(0.0, seconds);
    state_->setPosition(pos);
    if (!audition_.on) sidecar_->sendPlayerEvent("seeked", {{"position", pos}, {"duration", state_->duration()}});
    emit seeked(pos);
}
void PlaybackCoordinator::setVolume(double v) { engine_->setMasterVolume(v); state_->setVolume(v); }

void PlaybackCoordinator::setBalance(double v) {
    if (!std::isfinite(v)) return;
    const double b = std::clamp(v, -1.0, 1.0);
    engine_->setBalance(b);
    state_->setBalance(b);
}

void PlaybackCoordinator::setEqBand(int band, double db) {
    engine_->setEqBand(band, db);
    emit eqChanged();
}

void PlaybackCoordinator::applyEqConfig(const QVariantMap& eq) {
    const bool enabled = eq.value("enabled", false).toBool();
    const QVariantList bands = eq.value("bands").toList();
    for (int i = 0; i < 10; ++i) {
        const double db = (enabled && i < bands.size()) ? bands[i].toDouble() : 0.0;
        engine_->setEqBand(i, db);
    }
    emit eqChanged();
}

QVariantList PlaybackCoordinator::eqBands() const {
    QVariantList l;
    for (double db : engine_->eqBands()) l << db;
    return l;
}

double PlaybackCoordinator::preamp() const { return engine_->preamp(); }

void PlaybackCoordinator::setPreamp(double db) {
    if (!std::isfinite(db)) return;
    engine_->setPreamp(std::clamp(db, -12.0, 12.0));
    emit eqChanged();
}

void PlaybackCoordinator::jumpQueue(int index) {
    if (index < 0 || index >= queue_->count()) return;
    if (!isPlayable(queue_->at(index))) { refuseUnplayable(queue_->at(index)); return; }
    queue_->setCurrentIndex(index);
    playTrack(queue_->at(index), 0, PlayIntent::UserSelect);
}

void PlaybackCoordinator::addToQueue(const QJsonArray& tracks, bool fromLibrary) {
    QList<Track> rows;
    for (const auto& v : tracks) rows << Track::fromJson(v.toObject());
    const QList<Track> in = admitted(rows, -1, nullptr, fromLibrary);
    if (in.isEmpty()) { if (!rows.isEmpty()) refuseUnplayable(rows.first()); return; }
    if (queue_->count() == 0 && state_->hasTrack()) {
        queue_->append(state_->currentTrack());
        queue_->setCurrentIndex(0);
    }
    for (const Track& t : in) queue_->append(t);
    if (state_->showPanel()) state_->setPanelMode(PlayerState::Queue);
}

void PlaybackCoordinator::playNext(const QJsonArray& tracks, bool fromLibrary) {
    QList<Track> given;
    for (const auto& v : tracks) given << Track::fromJson(v.toObject());
    const QList<Track> rows = admitted(given, -1, nullptr, fromLibrary);
    if (rows.isEmpty()) { if (!given.isEmpty()) refuseUnplayable(given.first()); return; }
    if (queue_->count() == 0 && state_->hasTrack()) {
        queue_->append(state_->currentTrack());
        queue_->setCurrentIndex(0);
    }
    for (int i = int(rows.size()) - 1; i >= 0; --i)
        queue_->insertNext(rows.at(i));
    resetShufflePool();
    if (state_->showPanel()) state_->setPanelMode(PlayerState::Queue);
}

void PlaybackCoordinator::removeFromQueue(int index) {
    queue_->removeAt(index);
    resetShufflePool();
    if (queue_->count() == 0) state_->setPanelMode(PlayerState::Suggestions);
}

void PlaybackCoordinator::reorderQueue(int from, int to) {
    queue_->move(from, to);
    resetShufflePool();
}

void PlaybackCoordinator::shuffleQueue() {
    queue_->shuffleUpcoming();
    resetShufflePool();
}

void PlaybackCoordinator::clearQueue() {
    queue_->clear();
    resetShufflePool();
    state_->setRadioActive(false);
    state_->setPanelMode(PlayerState::Suggestions);
}

void PlaybackCoordinator::playSuggestion(int index) {
    const Track t = suggestions_->at(index);
    if (!t.isValid()) return;
    if (!isPlayable(t)) { refuseUnplayable(t); return; }
    pushHistory();
    state_->setRadioActive(false);
    mixCursor_.clear();
    mixPlaylistId_.clear();
    queue_->clear();
    resetShufflePool();
    playTrack(t, -1, PlayIntent::UserSelect);
}

void PlaybackCoordinator::startStation(const QVariantMap& seed) {
    const Track t = Track::fromJson(QJsonObject::fromVariantMap(seed));
    if (!t.isValid()) return;
    releaseChip(true);
    mixCursor_.clear();
    mixPlaylistId_.clear();
    endStation();
    station_ = true;
    const quint64 gen = stationGen_;
    state_->setRadioActive(true);
    auto* c = sidecar_->call("source/station", {{"track", songOf(t)}}, 45000);
    setFetching(radioStarting_, true);
    const int modeBefore = state_->panelMode();
    state_->setPanelMode(PlayerState::Queue);
    connect(c, &RpcCall::finished, this, [this, t, gen, modeBefore](const QJsonValue& r) {
        if (gen != stationGen_) return;
        setFetching(radioStarting_, false);
        const QJsonObject o = r.toObject();
        if (!o["ok"].toBool()) {
            state_->setPanelMode(modeBefore);
            state_->setRadioActive(false);
            emit radioFailed(o["error"].toString(), o["code"].toInt());
            return;
        }
        QList<Track> rows;
        for (const auto& v : o["tracks"].toArray()) rows.append(Track::fromJson(v.toObject()));
        const int first = rows.isEmpty() ? -1 : qBound(0, o.value("startIndex").toInt(0), int(rows.size()) - 1);
        int start = 0;
        QList<Track> q = admitted(rows, first, &start);
        seedFirst(q, start, t.id, state_->currentTrack().id == t.id ? state_->currentTrack() : t);
        start = q.isEmpty() ? 0 : std::max(0, playableFrom(q, start));
        queue_->setQueue(q, start);
        resetShufflePool();
        if (!q.isEmpty() && q.at(start).id != currentTrackId_ && isPlayable(q.at(start)))
            playTrack(q.at(start), -1, PlayIntent::UserSelect);
        state_->setPanelMode(PlayerState::Queue);
        stationCursor_ = o["continuation"].toString();
        if (stationCursor_.isEmpty()) state_->setRadioActive(false);
    });
    connect(c, &RpcCall::failed, this, [this, gen, modeBefore](int code, const QString& m) {
        if (gen != stationGen_) return;
        setFetching(radioStarting_, false);
        state_->setPanelMode(modeBefore);
        state_->setRadioActive(false);
        emit radioFailed(m, code);
    });
}

void PlaybackCoordinator::endStation() {
    if (station_ && radioStarting_) setFetching(radioStarting_, false);
    station_ = false;
    stationCursor_.clear();
    stationEmpty_ = 0;
    stationWaiters_.clear();
    ++stationGen_;
}

int PlaybackCoordinator::stationRowsAhead() const {
    const int n = queue_->count();
    const int cur = queue_->currentIndex();
    const bool shuffle = state_->shuffle();
    int ahead = 0;
    for (int i = 0; i < n; ++i) {
        if (i == cur || (shuffle ? shufflePlayed_.contains(i) : i < cur)) continue;
        if (isPlayable(queue_->at(i))) ++ahead;
    }
    return ahead;
}

void PlaybackCoordinator::serveStationWaiters() {
    if (station_ && !stationWaiters_.isEmpty()) stationBatchThen({});
}

void PlaybackCoordinator::stationBatchThen(std::function<void(bool)> then) {
    if (stationCursor_.isEmpty()) {
        if (then) then(false);
        return;
    }
    if (then) stationWaiters_.append(std::move(then));
    if (radioFetching_) return;
    setFetching(radioFetching_, true);
    const quint64 gen = stationGen_;
    auto* c = sidecar_->call("source/stationMore", {{"continuation", stationCursor_}, {"count", 20}}, 45000);
    connect(c, &RpcCall::finished, this, [this, gen](const QJsonValue& r) {
        setFetching(radioFetching_, false);
        if (gen != stationGen_) { serveStationWaiters(); return; }
        const auto waiters = std::exchange(stationWaiters_, {});
        const QJsonObject o = r.toObject();
        const bool ok = o["ok"].toBool();
        QList<Track> rows;
        for (const auto& v : o["tracks"].toArray()) rows << Track::fromJson(v.toObject());
        const bool none = std::none_of(rows.cbegin(), rows.cend(), [this](const Track& t) { return isPlayable(t); });
        for (const Track& t : admitted(rows)) queue_->append(t);
        stationEmpty_ = none ? stationEmpty_ + 1 : 0;
        stationCursor_ = ok ? o["continuation"].toString() : QString();
        if (stationCursor_.isEmpty() || stationEmpty_ >= kStationEmptyCap) state_->setRadioActive(false);
        for (const auto& w : waiters) w(ok);
    });
    connect(c, &RpcCall::failed, this, [this, gen](int code, const QString& m) {
        setFetching(radioFetching_, false);
        if (gen != stationGen_) { serveStationWaiters(); return; }
        const auto waiters = std::exchange(stationWaiters_, {});
        if (code == kPluginUnavailable) {
            state_->setRadioActive(false);
            emit radioFailed(m, code);
        }
        for (const auto& w : waiters) w(false);
    });
}

void PlaybackCoordinator::startRadio(const QString& videoId, const QVariantMap& track) {
    if (settings_ && settings_->stationsMode() != QLatin1String("follow")) {
        const Track cur = state_->currentTrack();
        Track seed = !track.isEmpty() ? Track::fromJson(QJsonObject::fromVariantMap(track))
                   : ytIdOf(cur) == videoId ? cur : Track{};
        startStation(videoSongOf(seed, videoId).toVariantMap());
        return;
    }
    startRadioPlaylist("RDAMVM" + videoId, -1, videoId);
}

void PlaybackCoordinator::seedFirst(QList<Track>& q, int& start,
                                    const QString& seedId, const Track& fallback) {
    if (seedId.isEmpty()) return;
    int at = -1;
    for (int i = 0; i < q.size(); ++i)
        if (q.at(i).id == seedId) { at = i; break; }
    Track seed = at >= 0 ? q.takeAt(at)
               : (fallback.id == seedId ? fallback : Track{});
    if (!seed.isValid()) return;
    q.prepend(seed);
    start = 0;
}

void PlaybackCoordinator::playMixAt(const QJsonArray& tracks, int startIndex,
                                    const QString& playlistId, const QString& cursor) {
    QList<Track> rows;
    for (const auto& v : tracks) rows.append(Track::fromJson(v.toObject()));
    if (rows.isEmpty()) return;
    const int clicked = qBound(0, startIndex, int(rows.size()) - 1);
    if (markedUnplayable(rows.at(clicked))) { refuseUnplayable(rows.at(clicked)); return; }
    int start = 0;
    const QList<Track> q = admitted(rows, clicked, &start);

    releaseChip(false);
    mixPlaylistId_ = playlistId;
    mixCursor_ = cursor;
    state_->setRadioActive(false);
    queue_->setQueue(q, start);
    playTrack(q.at(start));
    topUpMixQueue();
}

bool PlaybackCoordinator::queueHasMore() const {
    return !mixCursor_.isEmpty() || state_->radioActive();
}

bool PlaybackCoordinator::inAlbumOrder(int from, int to) const {
    if (state_->shuffle() || to != from + 1 || from < 0 || to >= queue_->count()) return false;
    const Track& a = queue_->at(from);
    const Track& b = queue_->at(to);
    return !a.albumKey.isEmpty() && a.albumKey == b.albumKey && a.albumIndex >= 0 && b.albumIndex == a.albumIndex + 1;
}

void PlaybackCoordinator::loadMoreQueue() {
    topUpMixQueue(true);
    topUpRadioQueue(true);
}

void PlaybackCoordinator::topUpRadioQueue(bool force) {
    if (!state_->radioActive() || radioFetching_) return;
    if (station_) {
        if (force || stationRowsAhead() < kMixTopUpBelow) stationBatchThen({});
        return;
    }
    if (!force && queue_->count() - queue_->currentIndex() - 1 >= kMixTopUpBelow) return;
    setFetching(radioFetching_, true);
    auto* c = sidecar_->call("radio/nextBatch", QJsonObject{{"count", 20}}, 45000);
    connect(c, &RpcCall::finished, this, [this](const QJsonValue& r) {
        setFetching(radioFetching_, false);
        if (station_) { serveStationWaiters(); return; }
        const QJsonObject o = r.toObject();
        if (!o["ok"].toBool()) { state_->setRadioActive(false); return; }
        QList<Track> rows;
        for (const auto& v : o["tracks"].toArray()) rows << Track::fromJson(v.toObject());
        for (const Track& t : admitted(rows)) queue_->append(t);
    });
    connect(c, &RpcCall::failed, this, [this](int, const QString&) {
        setFetching(radioFetching_, false);
        serveStationWaiters();
    });
}

void PlaybackCoordinator::topUpMixQueue(bool force) {
    if (mixCursor_.isEmpty() || mixFetching_) return;
    if (!force && queue_->count() - queue_->currentIndex() - 1 >= kMixTopUpBelow) return;
    setFetching(mixFetching_, true);
    auto* c = sidecar_->call("yt/getPlaylistMore",
                             QJsonObject{{"cursor", mixCursor_}}, 45000);
    connect(c, &RpcCall::finished, this, [this](const QJsonValue& r) {
        setFetching(mixFetching_, false);
        const QJsonObject o = r.toObject();
        if (!o["ok"].toBool()) { mixCursor_.clear(); armRadioAfterMix(); return; }
        QList<Track> rows;
        for (const auto& v : o["tracks"].toArray()) rows << Track::fromJson(v.toObject());
        for (const Track& t : admitted(rows)) queue_->append(t);
        mixCursor_ = o["cursor"].toString();
        if (mixCursor_.isEmpty()) armRadioAfterMix();
    });
    connect(c, &RpcCall::failed, this, [this](int, const QString&) {
        setFetching(mixFetching_, false);
        mixCursor_.clear();
        armRadioAfterMix();
    });
}

void PlaybackCoordinator::armRadioAfterMix() {
    if (mixPlaylistId_.isEmpty() || state_->radioActive()) return;
    state_->setRadioActive(true);
    sidecar_->call("radio/start", QJsonObject{{"playlistId", mixPlaylistId_}}, 45000);
}

void PlaybackCoordinator::startRadioPlaylist(const QString& playlistId, int startIndex,
                                            const QString& seedId) {
    releaseChip(true);
    endStation();
    state_->setRadioActive(true);
    QJsonObject params{{"playlistId", playlistId}};
    if (startIndex >= 0) params["startIndex"] = startIndex;
    auto* c = sidecar_->call("radio/start", params, 45000);
    setFetching(radioStarting_, true);
    const int modeBefore = state_->panelMode();
    state_->setPanelMode(PlayerState::Queue);
    connect(c, &RpcCall::finished, this, [this, seedId, modeBefore](const QJsonValue& r) {
        setFetching(radioStarting_, false);
        const QJsonObject o = r.toObject();
        if (!o["ok"].toBool()) {
            state_->setPanelMode(modeBefore);
            state_->setRadioActive(false); emit radioFailed(o["error"].toString(), 0); return;
        }
        QList<Track> rows;
        for (const auto& v : o["tracks"].toArray()) rows.append(Track::fromJson(v.toObject()));
        const int first = rows.isEmpty() ? -1 : qBound(0, o.value("startIndex").toInt(0), int(rows.size()) - 1);
        int start = 0;
        QList<Track> q = admitted(rows, first, &start);
        seedFirst(q, start, seedId, state_->currentTrack());
        start = q.isEmpty() ? 0 : std::max(0, playableFrom(q, start));
        queue_->setQueue(q, start);
        resetShufflePool();
        if (!q.isEmpty() && q.at(start).id != currentTrackId_ && isPlayable(q.at(start)))
            playTrack(q.at(start), -1, PlayIntent::UserSelect);
        state_->setPanelMode(PlayerState::Queue);
    });
    connect(c, &RpcCall::failed, this, [this, modeBefore](int code, const QString& m) {
        setFetching(radioStarting_, false);
        state_->setPanelMode(modeBefore);
        state_->setRadioActive(false);
        emit radioFailed(m, code);
    });
}

void PlaybackCoordinator::prefetchSuggestions(const Track& next) {
    QJsonObject track;
    if (isPluginTrack(next)) track = songOf(next);
    else if (const QString v = ytIdOf(next); !v.isEmpty() && !v.startsWith(QLatin1String("local-"))) track = videoSongOf(next, v);
    else return;
    sidecar_->call("source/related", {{"track", track}, {"prefetch", true}});
}

void PlaybackCoordinator::requestPrefetch() {
    Track next;
    const int target = upcomingIndex(true);
    if (target < 0 && ((state_->repeat() == PlayerState::RepeatOne && state_->hasTrack()) || state_->radioActive()))
        return;
    if (target >= 0) next = queue_->at(target);
    else if (suggestionsFetching_) return;
    else next = autoplayNext();
    if (!isPlayable(next)) return;
    if (!next.isValid() || next.live || next.id == currentTrackId_ || prefetching_ ||
        prefetched_["videoId"].toString() == next.id || prefetchFailedId_ == next.id) return;

    prefetching_ = true;
    prefetchSuggestions(next);
    const quint64 gen = prefetchGen_;
    auto* c = sidecar_->call("song/stream", {{"track", next.toJson()}, {"prefetch", true}},
                             sidecar_->ytdlpTimeoutMs(60000) + kCopyChainMs);
    connect(c, &RpcCall::finished, this, [this, next, gen](const QJsonValue& r) {
        if (gen != prefetchGen_) return;
        const QJsonObject o = r.toObject();
        if (!o["ok"].toBool()) { prefetching_ = false; prefetchFailedId_ = next.id; return; }
        if (o["live"].toBool()) { prefetching_ = false; prefetchFailedId_ = next.id; return; }
        rememberPluginVideo(next, o);
        if (state_->videoWanted()) requestVideo(next, true, copyKeyOf(next, o), o["url"].toString());
        QJsonObject pf{{"videoId", next.id}, {"source", next.source}, {"youtubeId", next.youtubeId},
                       {"url", o["url"]}, {"from", o["from"]}, {"via", o["via"]}, {"title", o["title"]},
                       {"channel", o["channel"]}, {"channelId", o["channelId"]}, {"duration", o["duration"]},
                       {"copy", o["copy"]}, {"quality", o["quality"]}, {"more", o["more"]}, {"tried", o["tried"]},
                       {"listen", o["listen"].toBool()}, {"reportAs", o["reportAs"]}, {"upgrade", o["upgrade"]},
                       {"skipStart", 0.0}, {"skipEnd", 0.0}};
        auto ready = std::make_shared<QJsonObject>(pf);
        auto waiting = std::make_shared<int>(1);
        const auto settle = [this, ready, waiting, gen] {
            if (--*waiting > 0 || gen != prefetchGen_) return;
            if ((*ready)["videoId"].toString() == currentTrackId_) { prefetching_ = false; return; }
            prefetched_ = *ready;
            prefetching_ = false;
        };
        if (settings_->silenceSkip() && !o["video"].toBool()) {
            ++*waiting;
            auto* sc = sidecar_->call("audio/detectSilence",
                {{"source", o["url"].toString()}, {"duration", o["duration"].toDouble()},
                 {"videoId", next.id}});
            connect(sc, &RpcCall::finished, this, [ready, settle](const QJsonValue& sr) {
                const QJsonObject so = sr.toObject();
                (*ready)["skipStart"] = so["skipStart"];
                (*ready)["skipEnd"] = so["skipEnd"];
                settle();
            });
            connect(sc, &RpcCall::failed, this, [settle](int, const QString&) { settle(); });
        }
        measureAhead(next, o, ready);
        ++*waiting;
        if (!fetchSponsor(sponsorVideoOf(next, copyKeyOf(next, o)),
                          [ready, settle](const QJsonArray& segs) { (*ready)["sponsor"] = segs; settle(); }))
            --*waiting;
        settle();
    });
    connect(c, &RpcCall::failed, this, [this, next, gen](int, const QString&) {
        if (gen != prefetchGen_) return;
        prefetching_ = false;
        prefetchFailedId_ = next.id;
    });
}

void PlaybackCoordinator::measureAhead(const Track& t, const QJsonObject& answer, const std::shared_ptr<QJsonObject>& ready) {
    constexpr double kLongestAhead = 20 * 60;
    engine_->cancelMeasure();
    if (audio_.leveling == LevelMode::Off || answer["video"].toBool()) return;
    const LevelInput in = levelInputOf(answer["quality"].toObject(), -1, false);
    if (std::isfinite(in.loudness) && ((std::isfinite(in.peak) && in.peak > 0) || in.loudness >= audio_.targetLufs)) return;
    const QString url = answer["url"].toString();
    const double duration = answer["duration"].toDouble();
    if (url.isEmpty() || duration <= 0 || duration > kLongestAhead) return;
    if (unmeasurable_.contains(answer["copy"].toObject()["key"].toString())) return;
    const bool remote = url.startsWith(QLatin1String("http:"), Qt::CaseInsensitive)
        || url.startsWith(QLatin1String("https:"), Qt::CaseInsensitive);
    if (remote && metered_ && metered_()) {
        std::fprintf(stderr, "[%9.1f] [level] %s is not measured ahead on a metered network\n", meloLogMs(), qPrintable(t.id));
        return;
    }
    if (remote && downloading_ && downloading_()) {
        const quint64 gen = prefetchGen_;
        QTimer::singleShot(1000, this, [this, gen, t, answer, ready] {
            if (gen == prefetchGen_) measureAhead(t, answer, ready);
        });
        return;
    }
    const QJsonObject copy = answer["copy"].toObject();
    std::fprintf(stderr, "[%9.1f] [level] measuring %s ahead on %s\n", meloLogMs(), qPrintable(t.id),
                 qPrintable(copy["key"].toString()));
    QPointer<PlaybackCoordinator> self(this);
    engine_->measureAhead(url, duration, [self, t, url, copy, ready](double lufs, double peak) {
        if (!self) return;
        if (!std::isfinite(lufs) || !std::isfinite(peak)) {
            self->unmeasurable_.insert(copy["key"].toString());
            std::fprintf(stderr, "[%9.1f] [level] %s could not be measured ahead\n", meloLogMs(), qPrintable(t.id));
            return;
        }
        std::fprintf(stderr, "[%9.1f] [level] %s measured ahead: %.2f LUFS, peak %.4f\n", meloLogMs(), qPrintable(t.id),
                     lufs, peak);
        const auto place = [&](QJsonObject& pf) {
            if (pf["url"].toString() != url) return;
            QJsonObject q = pf["quality"].toObject();
            q["loudness"] = lufs;
            q["peak"] = peak;
            pf["quality"] = q;
        };
        place(*ready);
        if (self->prefetched_["videoId"].toString() == t.id) place(self->prefetched_);
        if (self->armed_.id == t.id) {
            if (self->bounds().end - self->engine_->position() >= 5) self->disarm();
            else std::fprintf(stderr, "[%9.1f] [level] %s stays armed at its guess for this play\n", meloLogMs(),
                              qPrintable(t.id));
        }
        self->keepLoudness(t, copy["key"].toString(), copy["rev"].toString(), lufs, peak, true);
    });
}

void PlaybackCoordinator::onVideoWantedChanged() {
    const bool on = state_->videoWanted();
    std::fprintf(stderr, "[%9.1f] [video] wanted %s (track %s, loading %d, deck %d)\n", meloLogMs(),
                 on ? "on" : "off", qPrintable(currentTrackId_), int(state_->loading()), int(engine_->hasVideoDeck()));
    engine_->setVideoWanted(on);
    if (!on) { state_->setVideoPending(false); videoGraceTimer_.start(); return; }
    videoGraceTimer_.stop();
    if (!currentTrackId_.isEmpty() && !state_->loading() && !engine_->hasVideoDeck())
        requestVideo(state_->currentTrack(), false, playingKey_);
    const int target = upcomingIndex(true);
    const QString nextId = target >= 0 ? queue_->at(target).id : autoplayNext().id;
    if (!prefetched_["videoId"].toString().isEmpty() && prefetched_["videoId"].toString() == nextId) {
        Track next;
        next.id = prefetched_["videoId"].toString();
        next.source = prefetched_["source"].toString();
        next.youtubeId = prefetched_["youtubeId"].toString();
        requestVideo(next, true, copyKeyOf(next, prefetched_), prefetched_["url"].toString());
    }
}

void PlaybackCoordinator::rememberPluginVideo(const Track& t, const QJsonObject& resolved) {
    if (t.source.isEmpty() || t.source == QLatin1String("youtube")) return;
    if (pluginVideoUrls_.size() > 64) pluginVideoUrls_.clear();
    if (resolved["video"].toBool() && !resolved["url"].toString().isEmpty())
        pluginVideoUrls_.insert(t.id, resolved["url"].toString());
    else
        pluginVideoUrls_.remove(t.id);
}

void PlaybackCoordinator::requestVideo(const Track& t, bool incoming, const QString& copyKey, const QString& soundUrl) {
    if (!state_->videoSupported()) return;
    requestPicture(t, incoming, copyKey, soundUrl.isEmpty() && !incoming ? streamUrl_ : soundUrl);
}

void PlaybackCoordinator::requestPicture(const Track& t, bool incoming, const QString& sound, const QString& soundUrl,
                                         bool replacing) {
    if (sound.isEmpty()) {
        std::fprintf(stderr, "[%9.1f] [video] none for %s: no copy plays\n", meloLogMs(), qPrintable(t.id));
        return;
    }
    if (!soundUrl.isEmpty() && pluginVideoUrls_.value(t.id) == soundUrl) return;
    if (incoming) {
        if (videoPrefetching_ || videoPrefetched_["videoId"].toString() == t.id) return;
        videoPrefetching_ = true;
    }
    const quint64 prefetchSeq = incoming ? ++videoPrefetchSeq_ : 0;
    const quint64 gen = playGen_;
    const quint64 seq = incoming ? 0 : ++videoRequestSeq_;
    if (!incoming) state_->setVideoPending(true);
    QJsonObject params = videoRequestParams(QString(), settings_ ? settings_->uiGet("videoQuality", 720) : QVariant(720),
                                            engine_->videoCodecs());
    params.remove("videoId");
    params["track"] = t.toJson();
    params["sound"] = sound;
    params["offline"] = offline_;
    if (incoming) params["incoming"] = true;
    else if (picturePick_.trackId == t.id && !picturePick_.key.isEmpty()) params["pick"] = picturePick_.key;
    std::fprintf(stderr, "[%9.1f] [video] asking for the picture of %s over %s%s\n", meloLogMs(), qPrintable(t.id),
                 qPrintable(sound), incoming ? " (next)" : "");
    auto* c = sidecar_->call("song/picture", params, sidecar_->ytdlpTimeoutMs(60000));
    connect(c, &RpcCall::finished, this, [this, t, incoming, sound, soundUrl, replacing, gen, seq, prefetchSeq](const QJsonValue& r) {
        if (!incoming && seq == videoRequestSeq_) state_->setVideoPending(false);
        const QJsonObject o = r.toObject();
        if (const QString song = o["songId"].toString(); !song.isEmpty()) {
            if (pictureSongs_.size() > 64) pictureSongs_.clear();
            pictureSongs_.insert(t.id, song);
        }
        if (incoming) {
            if (prefetchSeq != videoPrefetchSeq_) return;
            videoPrefetching_ = false;
            if (!state_->videoWanted() || playGen_ != gen) return;
        } else if (!state_->videoWanted() || playGen_ != gen || currentTrackId_ != t.id || seq != videoRequestSeq_
                   || sound != playingKey_) {
            std::fprintf(stderr, "[%9.1f] [video] picture of %s dropped (wanted %d, same play %d, same track %d, same copy %d)\n",
                         meloLogMs(), qPrintable(t.id), int(state_->videoWanted()), int(playGen_ == gen),
                         int(currentTrackId_ == t.id), int(sound == playingKey_));
            if (state_->videoWanted() && playGen_ == gen && currentTrackId_ == t.id && seq == videoRequestSeq_
                && !state_->loading())
                requestPicture(state_->currentTrack(), false, playingKey_, streamUrl_, replacing || engine_->hasVideoDeck());
            return;
        }
        if (!o["ok"].toBool() || !o.contains("measure") || o.contains("map")) attachPicture(t, incoming, o, sound, replacing);
        if (o["ok"].toBool() && o.contains("measure")) measurePicture(t, incoming, sound, soundUrl, o);
    });
    connect(c, &RpcCall::failed, this, [this, incoming, seq, prefetchSeq](int, const QString&) {
        if (!incoming && seq == videoRequestSeq_) state_->setVideoPending(false);
        if (incoming && prefetchSeq == videoPrefetchSeq_) videoPrefetching_ = false;
    });
}

void PlaybackCoordinator::attachPicture(const Track& t, bool incoming, const QJsonObject& o, const QString& sound,
                                        bool replacing) {
    const QString key = o["key"].toString(), url = o["url"].toString();
    if (!o["ok"].toBool() || url.isEmpty()) {
        if (!incoming && t.id == currentTrackId_ && insideExtras()) { extras_.repicture = true; return; }
        pictureExtras_.remove(t.id);
        std::fprintf(stderr, "[%9.1f] [video] no picture for %s over %s%s\n", meloLogMs(), qPrintable(t.id),
                     qPrintable(sound), incoming ? " (next)" : replacing ? ": the artwork" : "");
        if (incoming) { videoPrefetched_ = {{"videoId", t.id}}; return; }
        pictureKeys_.remove(t.id);
        pictureDelays_.remove(t.id);
        if (replacing) engine_->dropVideoDecks(true);
        if (t.id == currentTrackId_) emit shownPictureChanged();
        return;
    }
    const SyncMap map = SyncMap::fromJson(o["map"].toArray());
    if (pictureExtras_.size() > 16) pictureExtras_.clear();
    pictureExtras_.insert(t.id, o["extras"].toString());
    if (!incoming && t.id == currentTrackId_ && insideExtras()) {
        extras_.repicture = true;
        return;
    }
    if (pictureKeys_.size() > 16) { pictureKeys_.clear(); pictureDelays_.clear(); }
    pictureDelays_.insert(t.id, o["delay"].toInt());
    if (incoming) {
        videoPrefetched_ = {{"videoId", t.id}};
        preparedSound_ = sound;
        pictureKeys_.insert(t.id, key);
        engine_->attachVideo(url, true, t.id, map);
        return;
    }
    if (replacing && pictureKeys_.value(t.id) == key && engine_->hasVideoDeck()) {
        std::fprintf(stderr, "[%9.1f] [video] %s keeps %s on its new map\n", meloLogMs(), qPrintable(t.id), qPrintable(key));
        engine_->setVideoMap(t.id, map);
        emit shownPictureChanged();
        return;
    }
    pictureKeys_.insert(t.id, key);
    engine_->attachVideo(url, false, t.id, map);
    emit shownPictureChanged();
}

void PlaybackCoordinator::followExtras(double pos) {
    if (extras_.play != playGen_ || extras_.trackId != currentTrackId_) {
        extras_ = {};
        extras_.play = playGen_;
        extras_.trackId = currentTrackId_;
    }
    if (extras_.phase == Extras::Phase::Entering && !engine_->switchingCopy()) {
        extras_.phase = Extras::Phase::Idle;
        extras_.deck.clear();
    }
    if (extras_.phase != Extras::Phase::Idle) return;
    const QString audio = pictureExtras_.value(currentTrackId_);
    if (audio.isEmpty() || !settings_ || settings_->videoExtras() != QLatin1String("play") || isVideoVersion(playingKey_)
        || !engine_->hasVideoDeck()) {
        extras_.stretches.clear();
        extras_.audio.clear();
        return;
    }
    const SyncMap map = engine_->videoMap();
    if (audio != extras_.audio || map.toJson() != extras_.map.toJson()) {
        extras_.audio = audio;
        extras_.map = map;
        extras_.delay = pictureDelays_.value(currentTrackId_) / 1000.0;
        std::vector<SyncSegment> own = map.segments();
        for (SyncSegment& g : own) g.videoAt -= extras_.delay;
        extras_.stretches = SyncMap(std::move(own)).extras(kExtraMinS);
        extras_.done.assign(extras_.stretches.size(), false);
        QStringList line;
        for (const SyncMap::Extra& x : extras_.stretches)
            line << QStringLiteral("%1 s: %2-%3").arg(x.at, 0, 'f', 1).arg(x.from, 0, 'f', 1)
                        .arg(x.to < 0 ? QStringLiteral("end") : QString::number(x.to, 'f', 1));
        std::fprintf(stderr, "[%9.1f] [video] extras of %s: %s\n", meloLogMs(), qPrintable(currentTrackId_),
                     line.isEmpty() ? "none" : qPrintable(line.join(QStringLiteral(", "))));
    }
    if (copySwitch_.gen || engine_->switchingCopy() || engine_->paused()) return;
    for (size_t i = 0; i < extras_.stretches.size(); ++i) {
        if (extras_.done[i]) continue;
        const SyncMap::Extra& x = extras_.stretches[i];
        const bool intro = x.from <= 0;
        const double start = std::max(0.0, x.from - kCopyFadeSeconds);
        const double joinAt = x.at - (x.from - start);
        const bool asap = intro && pos >= joinAt;
        if (asap ? pos > kIntroGraceS : pos > joinAt + 0.25) { extras_.done[i] = true; continue; }
        if (!asap && joinAt - pos > kExtrasAheadS) return;
        AudioEngine::SwitchPlan plan;
        plan.start = start;
        plan.asap = asap;
        plan.picture = SyncMap::single(extras_.delay);
        const QString deck = QStringLiteral("extras:%1:%2").arg(playGen_).arg(i);
        extras_.song = DeckSpec{streamUrl_, currentTrackId_, 0, 0, levelDb_,
                                labelDeck_.isEmpty() ? QStringLiteral("extras-song:%1").arg(playGen_) : labelDeck_};
        extras_.done[i] = true;
        disarm();
        if (!engine_->switchCopy(DeckSpec{audio, currentTrackId_, 0, 0, levelDb_, deck}, x.from - x.at, kCopyFadeSeconds, plan))
            return;
        extras_.phase = Extras::Phase::Entering;
        extras_.at = int(i);
        extras_.deck = deck;
        std::fprintf(stderr, "[%9.1f] [video] extras: the video's own sound from %.1f s comes in at %.1f s of %s\n",
                     meloLogMs(), x.from, asap ? pos : joinAt, qPrintable(currentTrackId_));
        return;
    }
}

void PlaybackCoordinator::followInsideExtras(double pos) {
    const SyncMap::Extra x = extras_.stretches[size_t(extras_.at)];
    if (!uiFrozen_) state_->setPosition(x.at);
    if (extras_.phase != Extras::Phase::Inside || x.to < 0 || x.to - pos > kExtrasAheadS) return;
    if (engine_->switchingCopy()) return;
    AudioEngine::SwitchPlan plan;
    plan.start = x.at;
    plan.picture = extras_.map;
    if (!engine_->switchCopy(extras_.song, x.at - x.to, kCopyFadeSeconds, plan)) {
        if (pos >= x.to - 0.5) leaveExtrasByLoad(x.at, playingCopy_);
        return;
    }
    extras_.phase = Extras::Phase::Leaving;
    extras_.deck = extras_.song.copy;
    std::fprintf(stderr, "[%9.1f] [video] extras: the song's sound comes back at %.1f s\n", meloLogMs(), x.at);
}

bool PlaybackCoordinator::extrasHoldEnd(double pos) const {
    if (extras_.play != playGen_) return false;
    for (size_t i = 0; i < extras_.stretches.size(); ++i) {
        const SyncMap::Extra& x = extras_.stretches[i];
        if (x.to >= 0) continue;
        const bool entering = extras_.phase == Extras::Phase::Entering && extras_.at == int(i);
        if (entering || (!extras_.done[i] && pos >= x.at - kCopyFadeSeconds - kExtrasAheadS)) return true;
    }
    return false;
}

void PlaybackCoordinator::extrasAudible(const QString& deck) {
    if (deck != extras_.deck || extras_.at < 0) return;
    extras_.deck.clear();
    if (extras_.phase == Extras::Phase::Entering) {
        extras_.phase = Extras::Phase::Inside;
        std::fprintf(stderr, "[%9.1f] [video] extras: the video's own sound plays\n", meloLogMs());
        return;
    }
    extras_.phase = Extras::Phase::Idle;
    std::fprintf(stderr, "[%9.1f] [video] extras: the song's sound plays again\n", meloLogMs());
    if (std::exchange(extras_.repicture, false) && state_->videoWanted())
        requestPicture(state_->currentTrack(), false, playingKey_, streamUrl_, true);
}

void PlaybackCoordinator::extrasFailed(const QString& deck) {
    if (deck != extras_.deck || extras_.at < 0) return;
    extras_.deck.clear();
    if (extras_.phase == Extras::Phase::Entering) { extras_.phase = Extras::Phase::Idle; return; }
    if (extras_.phase == Extras::Phase::Leaving) leaveExtrasByLoad(extras_.stretches[size_t(extras_.at)].at, playingCopy_);
}

void PlaybackCoordinator::leaveExtrasByLoad(double at, QString pick) {
    const Track cur = state_->currentTrack();
    std::fprintf(stderr, "[%9.1f] [video] extras: %s loads again at %.1f s\n", meloLogMs(), qPrintable(cur.id), at);
    engine_->cancelCopySwitch();
    extras_ = {};
    const bool held = engine_->paused();
    copyExclude_.clear();
    playingCopy_.clear();
    copiesLeft_ = false;
    pickCopy_ = pick;
    resumeNextLoadAt(at);
    playTrack(cur, 0, PlayIntent::UserSelect, false, true);
    if (held) holdLoad(true);
}

void PlaybackCoordinator::measurePicture(const Track& t, bool incoming, const QString& sound, const QString& soundUrl,
                                         const QJsonObject& o) {
    const QJsonObject m = o["measure"].toObject();
    const QString key = o["key"].toString(), what = m["what"].toString(), audio = m["audio"].toString();
    const QString against = m["against"].toString().isEmpty() ? key : m["against"].toString();
    const QJsonArray around = m["map"].toArray();
    const QString job = t.id + u' ' + key;
    if (measuring_.contains(job)) return;
    const QString once = QString::number(playGen_) + u' ' + job;
    if (measured_.contains(once) || soundUrl.isEmpty() || audio.isEmpty()
        || (what != QLatin1String("map") && what != QLatin1String("lead"))) {
        std::fprintf(stderr, "[%9.1f] [video] %s: %s is not measured %s: no picture\n", meloLogMs(), qPrintable(t.id),
                     qPrintable(key), measured_.contains(once) ? "twice a play" : "without both sounds");
        if (incoming) videoPrefetched_ = {{"videoId", t.id}};
        return;
    }
    if (measured_.size() > 256) measured_.clear();
    measured_.insert(once);
    measuring_.insert(job);
    double duration = t.duration;
    if (!incoming && t.id == currentTrackId_ && state_->currentTrack().duration > 0) duration = state_->currentTrack().duration;
    else if (incoming && prefetched_["videoId"].toString() == t.id && prefetched_["duration"].toDouble() > 0)
        duration = prefetched_["duration"].toDouble();
    double at = 0, window = 0, centre = 0;
    lineUpWindow(around, duration, &at, &window, &centre);
    auto cancel = std::make_shared<std::atomic<bool>>(false);
    measureJobs_.append({t.id, cancel});
    std::fprintf(stderr, "[%9.1f] [video] %s: measuring the %s of %s over %s\n", meloLogMs(), qPrintable(t.id),
                 qPrintable(what), qPrintable(against), qPrintable(sound));
    QPointer<PlaybackCoordinator> self(this);
    const std::string a = soundUrl.toStdString(), b = audio.toStdString();
    const bool mapping = what == QLatin1String("map"), hasMap = !around.isEmpty();
    const double maxVideo = m["maxVideo"].toDouble(20 * 60);
    QThreadPool::globalInstance()->start([self, t, incoming, sound, soundUrl, key, against, a, b, mapping, hasMap,
                                          duration, at, window, centre, cancel, maxVideo] {
        QJsonObject post;
        QString line;
        if (mapping) {
            const avsync::MapResult r = avsync::mapUris(a, b, duration, avsync::Priority::Idle, cancel.get(), maxVideo);
            const bool verdict = r.error.empty() || r.error == "no match" || r.error == "low coverage" || r.error == "too short"
                                 || r.error == "too long";
            line = r.error.empty() ? QStringLiteral("%1 segments, %2 % covered").arg(r.segments.size()).arg(std::lround(r.coverage * 100))
                                   : QString::fromStdString(r.error);
            if (r.unmatchedFrom) line += QStringLiteral(", unmatched from %1 s").arg(*r.unmatchedFrom, 0, 'f', 1);
            if (verdict) {
                post = {{"link", against}, {"sound", sound}, {"map", SyncMap(r.segments).toJson()}, {"duration", duration}};
                if (r.unmatchedFrom) post["unmatchedFrom"] = *r.unmatchedFrom;
                if (r.error == "too long") post["tooLong"] = true;
            }
        } else {
            const avsync::Match r = avsync::measureAt(a, b, at, window, avsync::Priority::Idle, cancel.get(), centre);
            line = r.ok ? QStringLiteral("%1 s (score %2)").arg(r.offset, 0, 'f', 3).arg(r.score, 0, 'f', 2)
                        : QString::fromStdString(r.error);
            if (r.ok) {
                post = {{"a", sound}, {"b", against}, {"offset", r.offset}, {"how", "window"}};
                if (hasMap) post["at"] = at;
            }
        }
        QMetaObject::invokeMethod(QCoreApplication::instance(), [self, t, incoming, sound, soundUrl, key, against,
                                                                 mapping, post, line, cancel] {
            if (!self) return;
            self->measuring_.remove(t.id + u' ' + key);
            self->measureJobs_.removeIf([&cancel](const MeasureJob& j) { return j.cancel == cancel; });
            std::fprintf(stderr, "[%9.1f] [video] %s: %s of %s over %s: %s\n", meloLogMs(), qPrintable(t.id),
                         mapping ? "map" : "lead", qPrintable(against), qPrintable(sound), qPrintable(line));
            if (cancel->load() || post.isEmpty()) return;
            QJsonObject params = post;
            params["track"] = t.toJson();
            auto* c = self->sidecar_->call(mapping ? "song/videoMap" : "song/measured", params);
            const auto again = [self, t, incoming, sound, soundUrl, key] {
                if (self) self->measuredPicture(t, incoming, sound, soundUrl, key);
            };
            connect(c, &RpcCall::finished, self, again);
            connect(c, &RpcCall::failed, self, again);
        }, Qt::QueuedConnection);
    });
}

void PlaybackCoordinator::measuredPicture(const Track& t, bool incoming, const QString& sound, const QString& soundUrl,
                                          const QString& key) {
    if (!state_->videoWanted()) return;
    if (t.id == currentTrackId_) {
        if (state_->loading() || state_->videoPending() || (pictureKeys_.value(t.id) == key && engine_->hasVideoDeck())) return;
        requestPicture(state_->currentTrack(), false, playingKey_, streamUrl_);
        return;
    }
    if (incoming && prefetched_["videoId"].toString() == t.id && !videoPrefetching_
        && videoPrefetched_["videoId"].toString() != t.id)
        requestPicture(t, true, sound, soundUrl);
}

Track PlaybackCoordinator::upcomingTrack(const QString& id) {
    const int target = upcomingIndex(true);
    if (target >= 0 && queue_->at(target).id == id) return queue_->at(target);
    if (const Track a = suggestions_->autoplayTrack(); a.id == id) return a;
    Track t;
    t.id = id;
    t.source = prefetched_["source"].toString();
    t.youtubeId = prefetched_["youtubeId"].toString();
    t.title = prefetched_["title"].toString();
    t.duration = prefetched_["duration"].toDouble();
    return t;
}

void PlaybackCoordinator::onPictureChanged(const QString& songId) {
    if (songId.isEmpty() || !state_->videoWanted()) return;
    askPicturesAgain([this, &songId](const Track& t) {
        if (t.id.isEmpty()) return false;
        if (pictureSongs_.value(t.id) == songId) return true;
        const QString s = songOf_ ? songOf_(t.id) : QString();
        return (s.isEmpty() ? t.songId : s) == songId;
    });
}

void PlaybackCoordinator::askPicturesAgain(const std::function<bool(const Track&)>& of) {
    const Track cur = state_->currentTrack();
    if (!currentTrackId_.isEmpty() && cur.id == currentTrackId_ && !state_->loading() && of(cur)) {
        std::fprintf(stderr, "[%9.1f] [video] the picture of %s changed\n", meloLogMs(), qPrintable(cur.id));
        requestPicture(cur, false, playingKey_, streamUrl_, true);
    }
    const QString nextId = prefetched_["videoId"].toString();
    if (nextId.isEmpty() || nextId == currentTrackId_) return;
    const Track next = upcomingTrack(nextId);
    if (!of(next)) return;
    if (videoPrefetched_["videoId"].toString() == nextId) engine_->discardPendingVideo();
    videoPrefetched_ = {};
    preparedSound_.clear();
    videoPrefetching_ = false;
    ++videoPrefetchSeq_;
    requestPicture(next, true, copyKeyOf(next, prefetched_), prefetched_["url"].toString());
}

void PlaybackCoordinator::pictureFrom(const QVariantMap& track, const QString& key, bool keep) {
    const Track t = Track::fromJson(QJsonObject::fromVariantMap(track));
    const bool playing = state_->hasTrack() && sameSong(t, state_->currentTrack());
    const Track cur = state_->currentTrack();
    if (keep) {
        auto* c = sidecar_->call("song/pictureKeep", {{"track", t.toJson()}, {"key", key}});
        const quint64 seq = videoRequestSeq_;
        connect(c, &RpcCall::finished, this, [this, playing, cur, seq] {
            if (!playing || cur.id != currentTrackId_ || seq != videoRequestSeq_ || state_->loading()) return;
            if (state_->videoWanted()) requestPicture(cur, false, playingKey_, streamUrl_, true);
        });
        if (picturePick_.trackId == cur.id) picturePick_ = {};
        return;
    }
    if (!playing) return;
    picturePick_ = {cur.id, key};
    std::fprintf(stderr, "[%9.1f] [video] %s shows %s this time\n", meloLogMs(), qPrintable(cur.id), qPrintable(key));
    if (state_->videoWanted() && !state_->loading()) requestPicture(cur, false, playingKey_, streamUrl_, true);
}

void PlaybackCoordinator::setOffline(bool offline) {
    if (offline == offline_) return;
    offline_ = offline;
    std::fprintf(stderr, "[%9.1f] [video] the network is %s\n", meloLogMs(), offline ? "down" : "back");
    const Track cur = state_->currentTrack();
    if (state_->videoSupported() && state_->videoWanted() && !state_->loading() && !currentTrackId_.isEmpty()
        && cur.id == currentTrackId_)
        requestPicture(cur, false, playingKey_, streamUrl_, true);
}

void PlaybackCoordinator::videoSourceChanged(const QString& id) {
    if (id.isEmpty()) return;
    if (videoPrefetched_["videoId"].toString() == id) {
        engine_->discardPendingVideo();
        videoPrefetched_ = {};
    }
    if (id != currentTrackId_ || !state_->videoWanted() || state_->loading()) return;
    const Track t = state_->currentTrack();
    requestPicture(t, false, playingKey_, streamUrl_, true);
}

void PlaybackCoordinator::fileDelayChanged(const QString& id, int ms, int previousMs) {
    const QString file = trackVideo_ ? QStringLiteral("file:") + trackVideo_(id).path : QString();
    bool moved = false;
    for (const QString& shown : {currentTrackId_, prefetched_["videoId"].toString()}) {
        if (shown.isEmpty() || !pictureKeys_.contains(shown) || pictureKeys_.value(shown) != file) continue;
        engine_->changeVideoDelay(shown, ms, previousMs);
        moved = true;
    }
    if (!moved && !pictureKeys_.contains(id)) engine_->changeVideoDelay(id, ms, previousMs);
}

bool PlaybackCoordinator::trackFileKey(const QString& id, const QString& key) const {
    if (!key.startsWith(QLatin1String("file:")) || !trackVideo_) return false;
    const TrackVideo own = trackVideo_(id);
    return own.linked && !own.path.isEmpty() && key == QStringLiteral("file:") + own.path;
}

QVariantMap PlaybackCoordinator::shownPicture() const {
    const QString key = pictureKeys_.value(currentTrackId_);
    if (key.isEmpty() || !engine_->hasVideoDeck()) return {};
    return {{"key", key}, {"delayMs", pictureDelays_.value(currentTrackId_)}, {"file", trackFileKey(currentTrackId_, key)}};
}

void PlaybackCoordinator::setPictureDelay(int ms) {
    const QString id = currentTrackId_, key = pictureKeys_.value(id);
    if (key.isEmpty() || trackFileKey(id, key) || pictureDelays_.value(id) == ms) return;
    engine_->changeVideoDelay(id, ms, pictureDelays_.value(id));
    pictureDelays_.insert(id, ms);
    sidecar_->call("song/pictureDelay", {{"track", state_->currentTrack().toJson()}, {"key", key}, {"ms", ms}});
    emit shownPictureChanged();
}

void PlaybackCoordinator::autoSyncVideo(const QString& id) {
    if (id == currentTrackId_ && !streamUrl_.isEmpty() && !syncing_.contains(id)) {
        const QString key = pictureKeys_.value(id);
        if (key.startsWith(QLatin1String("link:"))
            || (key.startsWith(QLatin1String("file:")) && (!trackFileKey(id, key) || engine_->videoMap().segments().size() > 1))) {
            mapAutoSync(state_->currentTrack(), key);
            return;
        }
    }
    const TrackVideo own = trackVideo_ ? trackVideo_(id) : TrackVideo{};
    if (!own.linked || own.path.isEmpty()) { emit videoSyncDone(id, false, 0, QStringLiteral("no video")); return; }
    if (syncing_.contains(id)) return;
    syncing_.insert(id);
    const bool playing = id == currentTrackId_ && !streamUrl_.isEmpty();
    const double duration = playing ? engine_->duration() : state_->currentTrack().id == id ? state_->currentTrack().duration : 0;
    const QString audio = !own.audioUrl.isEmpty() ? own.audioUrl : playing ? streamUrl_ : QString();
    if (!audio.isEmpty()) { runAutoSync(id, audio, own.path, duration); return; }
    const QString src = !own.source.isEmpty() ? own.source
        : (state_->currentTrack().id == id ? state_->currentTrack().source : QString());
    const bool pluginSource = !src.isEmpty() && src != QLatin1String("youtube");
    auto* c = pluginSource
        ? sidecar_->call("plugin/resolveStream", {{"sourceId", src}, {"trackId", id}}, kPluginResolveMs)
        : sidecar_->call("yt/getStream", {{"videoId", id}}, sidecar_->ytdlpTimeoutMs(60000));
    connect(c, &RpcCall::finished, this, [this, id, path = own.path](const QJsonValue& r) {
        const QJsonObject o = r.toObject();
        if (!o["ok"].toBool() || o["url"].toString().isEmpty()) {
            syncing_.remove(id);
            emit videoSyncDone(id, false, 0, QStringLiteral("track: no stream"));
            return;
        }
        runAutoSync(id, o["url"].toString(), path, o["duration"].toDouble());
    });
    connect(c, &RpcCall::failed, this, [this, id](int, const QString& msg) {
        syncing_.remove(id);
        emit videoSyncDone(id, false, 0, QStringLiteral("track: ") + msg);
    });
}

void PlaybackCoordinator::checkVideo(const QVariantMap& track, const QString& key) {
    const Track t = Track::fromJson(QJsonObject::fromVariantMap(track));
    const QString id = t.id;
    auto* c = sidecar_->call("song/videoCheck", {{"track", t.toJson()}, {"key", key}}, sidecar_->ytdlpTimeoutMs(120000));
    connect(c, &RpcCall::failed, this, [this, id, key](int, const QString& msg) { emit videoChecked(id, key, {}, msg); });
    connect(c, &RpcCall::finished, this, [this, t, id, key](const QJsonValue& r) {
        const QJsonObject o = r.toObject();
        if (!o["ok"].toBool()) { emit videoChecked(id, key, {}, o["error"].toString()); return; }
        const QString sound = o["sound"].toString();
        const std::string a = o["soundUrl"].toString().toStdString(), v = o["videoUrl"].toString().toStdString();
        const double duration = o["duration"].toDouble(), maxVideo = o["maxVideo"].toDouble(20 * 60);
        auto cancel = std::make_shared<std::atomic<bool>>(false);
        checkJobs_.append(cancel);
        std::fprintf(stderr, "[%9.1f] [video] %s: checking %s over %s\n", meloLogMs(), qPrintable(id), qPrintable(key), qPrintable(sound));
        QPointer<PlaybackCoordinator> self(this);
        QThreadPool::globalInstance()->start([self, t, id, key, sound, a, v, duration, maxVideo, cancel] {
            const avsync::MapResult m = avsync::mapUris(a, v, duration, avsync::Priority::Normal, cancel.get(), maxVideo);
            QMetaObject::invokeMethod(QCoreApplication::instance(), [self, t, id, key, sound, m, duration, cancel] {
                if (!self) return;
                self->checkJobs_.removeAll(cancel);
                if (cancel->load()) return;
                const bool verdict = m.error.empty() || m.error == "no match" || m.error == "low coverage" || m.error == "too short"
                                     || m.error == "too long";
                QString line = m.error.empty() ? QStringLiteral("%1 segments, %2 % covered").arg(m.segments.size())
                                                                                      .arg(std::lround(m.coverage * 100))
                                               : QString::fromStdString(m.error);
                std::fprintf(stderr, "[%9.1f] [video] %s: check of %s: %s\n", meloLogMs(), qPrintable(id), qPrintable(key), qPrintable(line));
                if (!verdict) { emit self->videoChecked(id, key, {}, QString::fromStdString(m.error)); return; }
                QJsonObject params = {{"track", t.toJson()}, {"link", key}, {"sound", sound},
                                      {"map", SyncMap(m.segments).toJson()}, {"duration", duration}};
                if (m.unmatchedFrom) params["unmatchedFrom"] = *m.unmatchedFrom;
                if (m.error == "too long") params["tooLong"] = true;
                auto* post = self->sidecar_->call("song/videoMap", params);
                const QString error = QString::fromStdString(m.error);
                connect(post, &RpcCall::finished, self, [self, id, key, error](const QJsonValue& r) {
                    const QJsonObject o = r.toObject();
                    if (self) emit self->videoChecked(id, key, o["ok"].toBool() ? o["state"].toString() : QString(), error);
                });
                connect(post, &RpcCall::failed, self, [self, id, key](int, const QString& msg) {
                    if (self) emit self->videoChecked(id, key, {}, msg);
                });
            }, Qt::QueuedConnection);
        });
    });
}

double PlaybackCoordinator::autoSyncMaxVideo() const {
    return settings_ && settings_->videoLong() == QLatin1String("map") ? 0 : 20 * 60;
}

void PlaybackCoordinator::mapAutoSync(const Track& t, const QString& key) {
    const QString id = t.id;
    syncing_.insert(id);
    const double duration = t.duration;
    const QString sound = playingKey_, soundUrl = streamUrl_;
    const int offsetMs = trackVideo_ ? int(std::lround(trackVideo_(id).offsetSeconds * 1000)) : 0;
    const double maxVideo = autoSyncMaxVideo();
    const auto run = [this, t, key, sound, soundUrl, duration, offsetMs, maxVideo](const QString& videoAudio) {
        std::fprintf(stderr, "[%9.1f] [video] auto sync maps %s over %s\n", meloLogMs(), qPrintable(key), qPrintable(sound));
        QPointer<PlaybackCoordinator> self(this);
        const std::string a = soundUrl.toStdString(), v = videoAudio.toStdString();
        auto cancel = std::make_shared<std::atomic<bool>>(false);
        measureJobs_.append({t.id, cancel});
        QThreadPool::globalInstance()->start([self, t, key, sound, a, v, duration, offsetMs, cancel, maxVideo] {
            const avsync::MapResult r = avsync::mapUris(a, v, duration, avsync::Priority::Normal, cancel.get(), maxVideo);
            QMetaObject::invokeMethod(QCoreApplication::instance(), [self, t, key, sound, r, duration, offsetMs, cancel] {
                if (!self) return;
                self->syncing_.remove(t.id);
                self->measureJobs_.removeIf([&cancel](const MeasureJob& j) { return j.cancel == cancel; });
                QString line = r.error.empty() ? QStringLiteral("%1 segments, %2 % covered").arg(r.segments.size())
                                                                                      .arg(std::lround(r.coverage * 100))
                                                  : QString::fromStdString(r.error);
                if (r.unmatchedFrom) line += QStringLiteral(", unmatched from %1 s").arg(*r.unmatchedFrom, 0, 'f', 1);
                std::fprintf(stderr, "[%9.1f] [video] auto sync of %s: %s\n", meloLogMs(), qPrintable(key), qPrintable(line));
                if (r.error.empty() && !cancel->load()) {
                    QJsonObject params = {{"track", t.toJson()}, {"link", key}, {"sound", sound},
                                          {"map", SyncMap(r.segments).toJson()}, {"duration", duration}};
                    if (r.unmatchedFrom) params["unmatchedFrom"] = *r.unmatchedFrom;
                    self->sidecar_->call("song/videoMap", params);
                }
                emit self->videoSyncDone(t.id, r.error.empty() && !cancel->load(), offsetMs,
                                         cancel->load() ? QStringLiteral("cancelled") : QString::fromStdString(r.error));
            }, Qt::QueuedConnection);
        });
    };
    if (key.startsWith(QLatin1String("file:"))) { run(QUrl::fromLocalFile(key.mid(5)).toString()); return; }
    const QString rest = key.mid(5), source = rest.section(u':', 0, 0), vid = rest.section(u':', 1);
    auto* c = source == QLatin1String("youtube")
        ? sidecar_->call("yt/getStream", {{"videoId", vid}}, sidecar_->ytdlpTimeoutMs(60000))
        : sidecar_->call("plugin/resolveStream", {{"sourceId", source}, {"trackId", vid}}, kPluginResolveMs);
    connect(c, &RpcCall::finished, this, [this, id, run](const QJsonValue& r) {
        const QJsonObject o = r.toObject();
        if (!o["ok"].toBool() || o["url"].toString().isEmpty()) {
            syncing_.remove(id);
            emit videoSyncDone(id, false, 0, QStringLiteral("no audio"));
            return;
        }
        run(o["url"].toString());
    });
    connect(c, &RpcCall::failed, this, [this, id](int, const QString& msg) {
        syncing_.remove(id);
        emit videoSyncDone(id, false, 0, QStringLiteral("video: ") + msg);
    });
}

void PlaybackCoordinator::runAutoSync(const QString& id, const QString& audio, const QString& video, double duration) {
    std::fprintf(stderr, "[%9.1f] [video] auto sync for %s\n", meloLogMs(), qPrintable(id));
    QPointer<PlaybackCoordinator> self(this);
    const std::string a = audio.toStdString(), v = QUrl::fromLocalFile(video).toString().toStdString();
    QThreadPool::globalInstance()->start([self, id, a, v, duration] {
        const avsync::Match m = avsync::find(a, v, duration);
        QMetaObject::invokeMethod(QCoreApplication::instance(), [self, id, m] {
            if (!self) return;
            self->syncing_.remove(id);
            const int ms = int(std::lround(m.offset * 1000));
            std::fprintf(stderr, "[%9.1f] [video] auto sync for %s: %s (score %.2f)\n", meloLogMs(), qPrintable(id),
                         m.ok ? qPrintable(QStringLiteral("%1 ms").arg(ms)) : m.error.c_str(), m.score);
            emit self->videoSyncDone(id, m.ok, m.ok ? ms : 0, QString::fromStdString(m.error));
        }, Qt::QueuedConnection);
    });
}

void PlaybackCoordinator::beginPlay(const Track& t, const QString& copy) {
    if (audition_.on) return;
    if (std::exchange(keepPlay_, false) && count_.open()) {
        count_.setCopy(copy);
        if (t.duration > 0) {
            playDuration_ = t.duration;
            count_.setDuration(t.duration);
        }
        return;
    }
    endPlay();
    static quint64 seq = 0;
    playAt_ = double(QDateTime::currentMSecsSinceEpoch());
    playTrack_ = t;
    playDuration_ = t.duration;
    count_.begin(QStringLiteral("%1-%2-%3").arg(QCoreApplication::applicationPid()).arg(qint64(playAt_)).arg(++seq), copy,
                 t.duration);
}

QJsonObject PlaybackCoordinator::playFields() const {
    return {{"key", count_.key()}, {"track", playTrack_.toJson()}, {"copy", count_.copy()},
            {"at", playAt_}, {"seconds", count_.heard()}, {"duration", playDuration_}};
}

void PlaybackCoordinator::countIfDue() {
    if (!count_.countsNow()) return;
    sidecar_->call("plays/add", playFields());
    playProgress_.start();
}

void PlaybackCoordinator::endPlay() {
    if (!count_.open() || audition_.on) return;
    countIfDue();
    playProgress_.stop();
    count_.end();
    if (count_.counted()) sidecar_->call("plays/end", playFields());
}

bool PlaybackCoordinator::sameSong(const Track& a, const Track& b) const {
    if (a.id == b.id) return true;
    const auto songNow = [this](const Track& x) { const QString s = songOf_ ? songOf_(x.id) : QString(); return s.isEmpty() ? x.songId : s; };
    const QString s = songNow(a);
    return !s.isEmpty() && s == songNow(b);
}

void PlaybackCoordinator::pushHistory() {
    if (!state_->hasTrack()) return;
    playHistory_.append(state_->currentTrack());
    while (playHistory_.size() > 5) playHistory_.removeFirst();
}

void PlaybackCoordinator::reportPlay(const Track& t, const QJsonObject& res, double duration, bool samePlay) {
    const QString reportAs = res["reportAs"].toString();
    const QString videoId = reportAs.isEmpty() ? reportedVideoId(t.id, t.source, t.youtubeId) : reportAs;
    if (samePlay && !videoId.isEmpty() && (videoId == watchtimeVideoId_ || playReported_.contains(videoId))) return;
    flushWatchtime();
    if (!samePlay) playReported_.clear();
    startWatchtime(videoId, duration);
}

void PlaybackCoordinator::startWatchtime(const QString& videoId, double duration) {
    if (!settings_->sendPlayback()) return;
    if (videoId.isEmpty() || videoId.startsWith(QLatin1String("local-"))) {
        watchtimeVideoId_.clear();
        return;
    }
    watchtimeVideoId_ = videoId;
    watchtimeDuration_ = duration;
    lastReportedTime_ = 0;
    watchtimeHeard_ = 0;
    playReported_.append(videoId);
    cpn_.clear();
    auto* c = sidecar_->call("report/playback", {{"videoId", videoId}, {"duration", duration}});
    connect(c, &RpcCall::finished, this, [this, videoId, duration](const QJsonValue& r) {
        if (watchtimeVideoId_ != videoId) return;
        cpn_ = r.toObject()["cpn"].toString();
        if (cpn_.isEmpty()) return;
        sidecar_->call("report/delayplay", {{"videoId", videoId}, {"cpn", cpn_}, {"duration", duration}});
        watchtimeTimer_.start();
    });
}

void PlaybackCoordinator::quitting() {
    pingWatchtime();
    flushWatchtime();
}

void PlaybackCoordinator::pingWatchtime() {
    if (!state_->loading() && !watchtimeVideoId_.isEmpty()) watchtimeHeard_ = std::max(watchtimeHeard_, engine_->position());
    if (cpn_.isEmpty() || watchtimeVideoId_.isEmpty() || watchtimeHeard_ <= lastReportedTime_) return;
    sidecar_->call("report/watchtime", {{"videoId", watchtimeVideoId_}, {"cpn", cpn_}, {"st", lastReportedTime_},
                                        {"et", watchtimeHeard_}, {"duration", watchtimeDuration_}});
    lastReportedTime_ = watchtimeHeard_;
}

void PlaybackCoordinator::flushWatchtime(double end) {
    if (!cpn_.isEmpty() && !watchtimeVideoId_.isEmpty()) {
        const double et = end >= 0 ? end : watchtimeHeard_;
        if (et > lastReportedTime_)
            sidecar_->call("report/watchtime", {{"videoId", watchtimeVideoId_}, {"cpn", cpn_},
                                                {"st", lastReportedTime_}, {"et", et},
                                                {"duration", watchtimeDuration_}});
    }
    watchtimeTimer_.stop();
    cpn_.clear();
    watchtimeVideoId_.clear();
    lastReportedTime_ = 0;
    watchtimeHeard_ = 0;
}

void PlaybackCoordinator::sendTokensAhead() {
    const QList<Track>& rows = queue_->tracks();
    const int n = int(rows.size());
    const int cur = queue_->currentIndex();
    const bool shuffle = state_->shuffle();
    const int cap = shuffle ? 201 : 51;
    QJsonArray ids;
    QSet<QString> seen;
    const auto add = [&](const Track& t) {
        const QString y = ytIdOf(t);
        if (y.isEmpty() || seen.contains(y)) return;
        seen.insert(y);
        ids.append(y);
    };
    const QString current = state_->hasTrack() ? ytIdOf(state_->currentTrack()) : QString();
    if (state_->hasTrack()) add(state_->currentTrack());
    if (shuffle) {
        for (int i = 0; i < n && ids.size() < cap; ++i) add(rows[i]);
    } else {
        for (int i = cur + 1; i < n && ids.size() < cap; ++i) add(rows[i]);
        if (state_->repeat() == PlayerState::RepeatAll)
            for (int i = 0; i < std::min(cur, n) && ids.size() < cap; ++i) add(rows[i]);
    }
    const QJsonObject params{{"ids", ids}, {"current", current},
                             {"memory", settings_->uiGet(QStringLiteral("memory"), QStringLiteral("smooth")).toString()}};
    if (params == tokensAheadSent_) return;
    tokensAheadSent_ = params;
    sidecar_->call(QStringLiteral("potoken/ahead"), params);
}
