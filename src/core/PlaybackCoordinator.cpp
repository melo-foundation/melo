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
#include <cstdio>
#include <QCoreApplication>
#include <QPointer>
#include "TrackVideoId.h"
#include <QThreadPool>
#include <QUrl>

#include <QDateTime>
#include <memory>
#include <QJsonArray>
#include <QRandomGenerator>
#include <algorithm>
#include <cmath>
#include <cstdio>

static QString ytIdOf(const Track& t) {
    return youtubeVideoOf(t.id, t.source, t.youtubeId);
}

PlaybackCoordinator::PlaybackCoordinator(AudioEngine* engine, SidecarService* sidecar,
                                         PlayerState* state, QueueModel* queue,
                                         SuggestionsModel* suggestions, SettingsStore* settings,
                                         QObject* parent)
    : QObject(parent), engine_(engine), sidecar_(sidecar), state_(state),
      queue_(queue), suggestions_(suggestions), settings_(settings) {

    connect(engine_, &AudioEngine::positionTick, this, &PlaybackCoordinator::onPositionTick);
    connect(engine_, &AudioEngine::trackEnded, this, &PlaybackCoordinator::onEngineEnded);
    // a mixer app moved the stream: the slider follows, the engine already has it
    connect(engine_, &AudioEngine::volumeChangedOutside, state_, &PlayerState::setVolume);
    // queue edits come in bursts: one list a second at most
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
    // the relay speaks before it closes the socket; 500 ms covers its word landing after the end
    endHold_.setSingleShot(true);
    endHold_.setInterval(500);
    connect(&endHold_, &QTimer::timeout, this, &PlaybackCoordinator::onTrackEnded);
    endAt_.setSingleShot(true);
    endAt_.setTimerType(Qt::PreciseTimer);
    connect(&endAt_, &QTimer::timeout, this, [this] {
        if (engine_->paused() || crossfadeTriggered_ || state_->loading()) return;
        leaveTrack(crossfadeOut() > 0);
    });
    connect(sidecar_, &SidecarService::streamDropped, this, [this](const QString& url, qint64 at) {
        if (url.isEmpty() || url != streamUrl_) return;
        std::fprintf(stderr, "[%9.1f] [melo] the relay dropped the stream at byte %lld\n",
                     meloLogMs(), static_cast<long long>(at));
        streamDropped_ = true;
        droppedAt_ = at;
        if (endHold_.isActive()) { endHold_.stop(); streamLost(endHoldAt_); }
    });
    // the player reconnected and the stream flows again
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
        sponsorConfig_ = QString::number(sponsorOn()) + sponsorCategories().join(',');
        connect(settings_, &SettingsStore::changed, this, [this] {
            const QString c = QString::number(sponsorOn()) + sponsorCategories().join(',');
            if (c == sponsorConfig_) return;
            sponsorConfig_ = c;
            const Track t = state_->currentTrack();
            if (sponsorOn() && sponsorSegments_.isEmpty() && !currentTrackId_.isEmpty())
                fetchSponsor(t, [this, id = currentTrackId_](const QJsonArray& segs) {
                    if (currentTrackId_ != id) return;
                    adoptSponsor(segs);
                });
            edgesChanged();
        });
    }
    const QStringList codecs = engine_->videoCodecs();
    state_->setVideoSupported(!codecs.isEmpty());
    std::fprintf(stderr, "[video] decoders: %s\n",
                 codecs.isEmpty() ? "none, video off" : qPrintable(codecs.join(QLatin1Char(' '))));
    // Decks no surface wants stay a minute, so coming back shows the picture at once.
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
    // the playing track's picture failed or stopped coming: asked for once more a play
    connect(engine_, &AudioEngine::videoLost, this, [this](const QString& trackId) {
        if (!state_->videoWanted() || state_->loading() || state_->videoPending()) return;
        if (trackId != currentTrackId_ || videoReaskGen_ == playGen_) return;
        videoReaskGen_ = playGen_;
        std::fprintf(stderr, "[%9.1f] [video] picture for %s lost, asking again\n", meloLogMs(), qPrintable(trackId));
        requestVideo(state_->currentTrack(), false);
    }, Qt::QueuedConnection);
    // retried, or the dialog: never a bar of its own
    connect(engine_, &AudioEngine::pipelineError, this, [this](const QString& m) {
        lastPipelineError_ = m;
        // A dead stream (expired/truncated googlevideo URL) must not stop the
        // music: the first failure retries with a fresh resolve from where it
        // stopped; the second is the network failure on this track, resumable,
        // since the next track would fail the same way on a dead network.
        if (!state_->hasTrack()) return;
        if (++streamErrorStreak_ > 3) {
            // the dialog, not a bar that says playing over nothing
            std::fprintf(stderr, "[melo] 3 consecutive stream errors — stopping auto-advance\n");
            resumeAt_ = std::max(engine_->position(), state_->position());
            resumeId_ = state_->currentTrack().id;
            failPlay(state_->currentTrack(), -32020, playbackProblem());
            return;
        }
        const Track t = state_->currentTrack();
        // a retry that failed before its first tick still owes the place it was sent to
        const double at = std::max({engine_->position(), state_->position(), pendingLoadSeek_});
        if (errorRetryId_ != t.id) {
            errorRetryId_ = t.id;
            std::fprintf(stderr, "[melo] stream error — retrying %s with a fresh resolve\n",
                         t.id.toUtf8().constData());
            const bool held = state_->loading() ? loadPaused_ : engine_->paused();
            playTrack(t, 0);
            if (held) holdLoad(true);   // a reload keeps the listener's pause
            if (at > 1) { pendingLoadSeek_ = at; state_->setPosition(at); }
        } else {
            std::fprintf(stderr, "[melo] stream error again on %s — stopping there\n",
                         t.id.toUtf8().constData());
            resumeAt_ = at;
            resumeId_ = t.id;
            failPlay(t, -32020, playbackProblem());
        }
    });

    // Send plays to YouTube Off ends the session at once, with no final ping
    if (settings_) connect(settings_, &SettingsStore::changed, this, [this] {
        if (settings_->sendPlayback() || watchtimeVideoId_.isEmpty()) return;
        watchtimeTimer_.stop();
        cpn_.clear();
        watchtimeVideoId_.clear();
    });

    // 30s watchtime cadence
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

    // plugin event hooks (one player/event stream; MPRIS/SMTC share it)
    connect(state_, &PlayerState::trackChanged, this, [this] {
        if (state_->hasTrack()) {
            const Track t = state_->currentTrack();
            QVariantMap track{{"id", t.id}, {"title", t.title}, {"channel", t.channel},
                              {"duration", t.duration}, {"source", t.source}, {"thumbnail", t.thumbnail},
                              {"youtubeId", t.youtubeId}, {"channelId", t.channelId}};
            if (trackExtras_) track.insert(trackExtras_(t.id));
            // once a play: a resolve that only brings the length is the same track
            QVariantMap same = track;
            same.remove(QStringLiteral("duration"));
            if (trackEventGen_ == playGen_ && trackEventSent_ == same) return;
            trackEventGen_ = playGen_;
            trackEventSent_ = same;
            sidecar_->sendPlayerEvent("trackChanged", {{"track", track}});
        } else {
            trackEventSent_.clear();
            sidecar_->sendPlayerEvent("stopped", {});
        }
    });
    // Toggling shuffle starts a fresh lap in both directions.
    // Without this, turning shuffle on late in a queue inherits whatever the
    // last shuffled session happened to leave behind and skips those tracks.
    connect(state_, &PlayerState::shuffleChanged, this,
            &PlaybackCoordinator::resetShufflePool);

    // The single writer of the shuffle pool. A row counts as played when it
    // becomes current, not when a draw or prefetch considered it, so every play
    // path (advance, next, jumpQueue, a new queue's initial index) is covered
    // here. The same edge consumes the held draw.
    connect(queue_, &QueueModel::currentIndexChanged, this, [this] {
        pendingShuffle_ = -1;
        const int i = queue_->currentIndex();
        if (i >= 0) shufflePlayed_.insert(i);
    });
    // Rows appearing or vanishing renumber what a held draw pointed at.
    connect(queue_, &QueueModel::countChanged, this, [this] { pendingShuffle_ = -1; });
    // A repeat change can turn an exhausted pool into a fresh lap (or back),
    // so a draw made under the old mode no longer answers the same question.
    connect(state_, &PlayerState::repeatChanged, this, [this] { pendingShuffle_ = -1; });

    connect(state_, &PlayerState::isPlayingChanged, this, [this] {
        sidecar_->sendPlayerEvent("stateChanged",
            {{"playing", state_->isPlaying()},
             {"position", state_->position()}, {"duration", state_->duration()}});
    });
}

// ---------------------------------------------------------------- play sources

void PlaybackCoordinator::playTrackData(const QJsonObject& o) {
    releaseChip(false);
    queue_->clear();
    resetShufflePool();
    state_->setRadioActive(false);
    playTrack(Track::fromJson(o), -1, PlayIntent::UserSelect);
}

void PlaybackCoordinator::playQueue(const QJsonArray& tracks, int startIndex) {
    QList<Track> q;
    for (const auto& v : tracks) q.append(Track::fromJson(v.toObject()));
    if (q.isEmpty()) return;
    releaseChip(false);
    state_->setRadioActive(false);
    queue_->setQueue(q, qBound(0, startIndex, int(q.size()) - 1));
    resetShufflePool();
    playTrack(queue_->at(queue_->currentIndex()), -1, PlayIntent::UserSelect);
}

// ---------------------------------------------------------------- playTrack

void PlaybackCoordinator::playTrack(const Track& t, int forceCrossfade, PlayIntent intent, bool fresh) {
    if (!t.isValid()) return;
    state_->clearFailure();
    prefetchFailedId_.clear();
    queueEnded_ = false;
    loadPaused_ = false;
    resumeAt_ = -1;
    resumeId_.clear();
    endHold_.stop();
    std::fprintf(stderr, "[%9.1f] [timing] PRESS track=%s\n",
                 meloLogMs(), t.id.toUtf8().constData());

    // Crossfade decision. Manual plays (clicks) are gated by crossfadeOnSkip,
    // same as next/prev. Auto-advance forces.
    const double cfDur = settings_->crossfadeSeconds();
    // Nothing audible -> nothing to fade. This must also gate the forced
    // paths (next/prev with crossfadeOnSkip): crossfading out of a paused
    // track would resume it audibly for the whole fade.
    const bool audible = cfDur > 0 && state_->hasTrack()
                         && !engine_->paused() && state_->isPlaying();
    const bool autoCf = audible && settings_->uiGet("crossfadeOnSkip", false).toBool();
    const bool wantCrossfade = (forceCrossfade >= 0 ? forceCrossfade > 0 : autoCf) && audible;

    // reset per-track state
    skipStart_ = skipEnd_ = 0;
    sponsorSegments_ = {};
    startApplied_ = -1;
    startSoughtAt_.invalidate();
    startHeld_ = false;
    endAt_.stop();
    crossfadeTriggered_ = false;
    currentTrackId_ = t.id;
    state_->setVideoPending(false);
    // a prerolled deck for another track must not become this one's picture
    const bool videoPrefetchedMatches = videoPrefetched_["videoId"].toString() == t.id;
    if (!videoPrefetchedMatches) engine_->discardPendingVideo();
    videoPrefetched_ = {};
    // an unanswered next-track ask is this play's own or stale: either way it must not block the next one
    videoPrefetching_ = false;
    ++videoPrefetchSeq_;
    const quint64 gen = ++playGen_;

    // prefetched fast path (the prefetch holds a resolved URL)
    if (prefetched_["videoId"].toString() == t.id) {
        const QJsonObject pf = prefetched_;
        prefetched_ = {};
        Track merged = t;
        // Fill a missing title, never replace one: the row's title is
        // locale-aware (possibly translated) and videoDetails' is always the
        // original, so the player bar would disagree with the clicked row.
        if (merged.title.isEmpty() && !pf["title"].toString().isEmpty())
            merged.title = pf["title"].toString();
        if (!pf["channel"].toString().isEmpty()) merged.channel = pf["channel"].toString();
        if (merged.channelId.isEmpty()) merged.channelId = pf["channelId"].toString();
        if (pf["duration"].toDouble() > 0) merged.duration = pf["duration"].toDouble();
        state_->setTrack(merged);
        state_->setLoading(false);
        state_->setPosition(0);
        state_->setDuration(merged.duration);
        skipStart_ = pf["skipStart"].toDouble();
        skipEnd_ = pf["skipEnd"].toDouble();
        sponsorSegments_ = pf["sponsor"].toArray();
        if (!pf.contains("sponsor")) fetchSponsor(t, [this, gen](const QJsonArray& segs) {
            if (playGen_ != gen) return;
            adoptSponsor(segs);
        });
        edgesChanged();
        // the deck starts at the first audible moment: the crossfade and the fade-in begin on music
        const double startAt = bounds(merged.duration).start;
        startApplied_ = startAt;
        if (startAt > 0) startSoughtAt_.start();

        const QString url = pf["url"].toString();
        setStreamUrl(url);
        if (pluginVideoUrls_.value(t.id) == url) engine_->setMuxedVideo(url);
        if (wantCrossfade) engine_->crossfadeTo(url, cfDur, t.id, startAt);
        else engine_->loadTrack(url, t.id, startAt);
        if (state_->videoWanted() && !engine_->hasVideoDeck()) requestVideo(t, false);
        else std::fprintf(stderr, "[%9.1f] [video] not asked at play (wanted %d, deck %d)\n", meloLogMs(),
                          int(state_->videoWanted()), int(engine_->hasVideoDeck()));
        if (startAt > 0) state_->setPosition(startAt);
        beginAudio(intent);
        crossfadeHandling_ = false;

        flushWatchtime();
        startWatchtime(reportedVideoId(t.id, t.source, t.youtubeId), merged.duration);
        fetchSuggestions(ytIdOf(t));
        return;
    }

    // slow path
    state_->setTrack(t);
    state_->setLoading(true);
    pendingLoadSeek_ = -1;   // a scrub belongs to the load it was made in
    // Load-window policy: progress resets to the
    // new track immediately; without a crossfade the outgoing audio stops NOW
    // (with one, it keeps playing and fades when the new deck produces audio).
    state_->setPosition(0);
    state_->setDuration(t.duration);
    // a picked track shows Pause while it loads, so one press pauses it; set after the
    // position and length, since the stateChanged it sends carries them
    state_->setIsPlaying(true);
    // the picture prepared for this track stays for when its stream resolves
    if (!wantCrossfade) engine_->stop(videoPrefetchedMatches);
    else engine_->dropVideoDecks(videoPrefetchedMatches);   // the outgoing picture never plays under the new title

    const bool pluginSource = !t.source.isEmpty() && t.source != "youtube";
    QJsonObject params{{"videoId", t.id}};
    if (fresh) params["fresh"] = true;
    auto* c = pluginSource
        ? sidecar_->call("plugin/resolveStream", {{"sourceId", t.source}, {"trackId", t.id}}, 30000)
        : sidecar_->call("yt/getStream", params, sidecar_->ytdlpTimeoutMs(60000));
    connect(c, &RpcCall::finished, this, [this, t, gen, wantCrossfade, intent](const QJsonValue& r) {
        onStreamResolved(t, gen, r.toObject(), wantCrossfade, intent);
    });
    edgesChanged();
    fetchSponsor(t, [this, gen](const QJsonArray& segs) {
        if (playGen_ != gen) return;
        adoptSponsor(segs);
    });
    connect(c, &RpcCall::failed, this, [this, t, gen](int code, const QString& m) {
        if (playGen_ != gen) return;
        // with the code: the bot wall and a timeout want different answers
        failPlay(t, code, m);
    });
    fetchSuggestions(ytIdOf(t));   // parallel with the stream fetch
}

void PlaybackCoordinator::onStreamResolved(const Track& t, quint64 gen,
                                           const QJsonObject& res, bool wantCrossfade,
                                           PlayIntent intent) {
    if (playGen_ != gen) return;   // stale

    if (!res["ok"].toBool()) {
        failPlay(t, 0, res["error"].toString());
        return;
    }

    rememberPluginVideo(t, res);
    Track merged = t;
    // see the prefetch path above: fill, don't replace
    if (merged.title.isEmpty() && !res["title"].toString().isEmpty())
        merged.title = res["title"].toString();
    if (!res["channel"].toString().isEmpty()) merged.channel = res["channel"].toString();
    if (merged.channelId.isEmpty()) merged.channelId = res["channelId"].toString();
    if (res["duration"].toDouble() > 0) merged.duration = res["duration"].toDouble();
    state_->setTrack(merged);
    state_->setLoading(false);

    const QString url = res["url"].toString();
    setStreamUrl(url);
    // one stream, one download: the audio deck feeds the picture
    if (pluginVideoUrls_.value(t.id) == url) engine_->setMuxedVideo(url);
    const double cfDur = settings_->crossfadeSeconds();
    // ranges that came in while the stream resolved start the deck past them
    const double startAt = bounds(merged.duration).start;
    startApplied_ = startAt;
    if (startAt > 0) startSoughtAt_.start();
    if (wantCrossfade) engine_->crossfadeTo(url, cfDur, t.id, startAt);   // the deck buffers fast; no preload step
    else engine_->loadTrack(url, t.id, startAt);
    if (startAt > 0) state_->setPosition(startAt);
    if (state_->videoWanted() && !engine_->hasVideoDeck()) requestVideo(t, false);
    else std::fprintf(stderr, "[%9.1f] [video] not asked at play (wanted %d, deck %d)\n", meloLogMs(),
                      int(state_->videoWanted()), int(engine_->hasVideoDeck()));
    if (loadPaused_) {
        holdLoad(true);
        loadPaused_ = false;   // the held deck's paused engine carries the pause from here
    } else {
        beginAudio(intent);
    }
    crossfadeHandling_ = false;

    flushWatchtime();
    startWatchtime(reportedVideoId(t.id, t.source, t.youtubeId), merged.duration);

    // async silence detection (guarded by track identity on reply); a stream with
    // its picture is not read a second time for it
    if (settings_->silenceSkip() && pluginVideoUrls_.value(t.id) != url) {
        auto* sc = sidecar_->call("audio/detectSilence",
            {{"source", url}, {"duration", merged.duration}, {"videoId", t.id}});
        connect(sc, &RpcCall::finished, this, [this, id = t.id](const QJsonValue& r) {
            if (currentTrackId_ != id) return;
            const QJsonObject o = r.toObject();
            adoptSilence(o["skipStart"].toDouble(), o["skipEnd"].toDouble());
        });
    }
}

void PlaybackCoordinator::failPlay(const Track& t, int code, const QString& reason) {
    endHold_.stop();
    state_->setLoading(false);
    // onTrackEnded() returns immediately while crossfadeHandling_ is set,
    // so a failed resolve during a crossfade must clear it too, or
    // auto-advance stops for the rest of the session.
    crossfadeHandling_ = false;
    crossfadeTriggered_ = false;
    // A crossfade keeps the outgoing track playing until the new one has
    // audio; left running, it plays on under this track's title and then
    // auto-advances past the failure.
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
                       t.source);
}

void PlaybackCoordinator::answerFailure(const QString& action) {
    state_->clearFailure();
    const Track t = state_->currentTrack();
    if (action == QLatin1String("skip")) { nextBuiltin(); return; }
    if (!t.isValid()) return;
    if (action == QLatin1String("retry")) {
        const double at = resumeId_ == t.id ? resumeAt_ : -1;
        playTrack(t, 0, PlayIntent::UserSelect, true);
        // a dropped stream picks up where it stopped, on the first tick of the new deck
        if (at > 0) { pendingLoadSeek_ = at; state_->setPosition(at); }
        return;
    }
    if (action == QLatin1String("browser")) {
        // the settings write reaches the sidecar ahead of the resolve
        settings_->setStreamCookieSource(QStringLiteral("browser"));
        playTrack(t, 0, PlayIntent::UserSelect, true);
        return;
    }
    if (action == QLatin1String("update")) {
        // loading while yt-dlp downloads; a play made meanwhile wins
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
            playTrack(t, 0, PlayIntent::UserSelect, true);
            if (held) holdLoad(true);
        };
        connect(c, &RpcCall::finished, this, then);
        connect(c, &RpcCall::failed, this, then);
    }
}

void PlaybackCoordinator::refreshTrack(const QVariantMap& fresh) {
    Track t = state_->currentTrack();
    if (t.id.isEmpty() || fresh.value("id").toString() != t.id) return;
    const QString title = fresh.value("title").toString();
    const QString channel = fresh.value("channel").toString();
    const QString thumb = fresh.value("thumbnail").toString();
    const QString channelId = fresh.value("channelId").toString();
    if ((title.isEmpty() || title == t.title) && (channel.isEmpty() || channel == t.channel)
        && (thumb.isEmpty() || thumb == t.thumbnail) && (channelId.isEmpty() || channelId == t.channelId)) return;
    if (!channelId.isEmpty()) t.channelId = channelId;
    if (!title.isEmpty()) t.title = title;
    if (!channel.isEmpty()) t.channel = channel;
    if (!thumb.isEmpty()) t.thumbnail = thumb;
    state_->setTrack(t);
}

void PlaybackCoordinator::fetchSuggestions(const QString& videoId, bool keepInfo) {
    if (!keepInfo) state_->setTrackInfo({});
    // an unlinked import has no video to suggest from
    if (videoId.isEmpty() || videoId.startsWith("local-")) return;
    const QString forTrack = currentTrackId_;
    if (chipHeld()) {
        // the chip's list stays; /next is asked for the track's info alone
        advanceChipList(videoId);
        auto* c = sidecar_->call("yt/getNext", {{"videoId", videoId}});
        connect(c, &RpcCall::finished, this, [this, forTrack](const QJsonValue& r) {
            if (currentTrackId_ != forTrack) return;
            state_->setTrackInfo(r.toObject()["info"].toObject().toVariantMap());
        });
        return;
    }
    suggestionsCursor_.clear();
    // the panel shows skeleton rows while this is out; without the flag a
    // first load reads as "no suggestions"
    setFetching(suggestionsFetching_, true);
    const quint64 seq = ++suggestionsSeq_;
    // the TRACK moving on is what makes this stale; a linked import's video
    // id is not its track id
    auto* c = sidecar_->call("yt/getNext", {{"videoId", videoId}});
    connect(c, &RpcCall::finished, this, [this, forTrack, seq, videoId](const QJsonValue& r) {
        if (currentTrackId_ != forTrack) return;   // a later track's fetch owns the flag now
        const QJsonObject o = r.toObject();
        state_->setTrackInfo(o["info"].toObject().toVariantMap());
        if (seq != suggestionsSeq_) return;        // a chip was picked meanwhile
        setFetching(suggestionsFetching_, false);
        QList<Track> sugg;
        for (const auto& v : o["suggestions"].toArray()) sugg.append(Track::fromJson(v.toObject()));
        suggestions_->set(sugg, Track::fromJson(o["autoplay"].toObject()));
        suggestionsCursor_ = o["continuation"].toString();
        setSuggestionChips(o["chips"].toArray(), videoId);
    });
    connect(c, &RpcCall::failed, this, [this, seq](int, const QString&) {
        if (seq != suggestionsSeq_) return;
        setFetching(suggestionsFetching_, false);
        if (chipLoading_ >= 0) { chipLoading_ = -1; emit suggestionChipsChanged(); }
    });
}

void PlaybackCoordinator::loadMoreSuggestions() {
    if (suggestionsCursor_.isEmpty() || suggestionsFetching_) return;
    setFetching(suggestionsFetching_, true);
    const QString token = suggestionsCursor_;
    const quint64 seq = suggestionsSeq_;
    auto* c = sidecar_->call("yt/nextContinuation", {{"token", token}});
    connect(c, &RpcCall::finished, this, [this, seq](const QJsonValue& r) {
        if (seq != suggestionsSeq_) return;   // the list was replaced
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

// ---------------------------------------------------------------- Up next chips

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
    // the rows on screen stay until the new list lands; the footer spins meanwhile
    if (index == chipAll_) {
        // All is the playing track's own suggestions, as with no chip picked
        releaseChip(false);
        chipLoading_ = index;
        emit suggestionChipsChanged();
        fetchSuggestions(ytIdOf(state_->currentTrack()), /*keepInfo=*/true);
        return;
    }
    const int before = chipIndex_;
    chipIndex_ = index;
    chipLoading_ = index;
    emit suggestionChipsChanged();
    suggestionsCursor_.clear();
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
        // the rows shown are still the previous chip's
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
    // tracks may have moved on while it loaded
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
    // a list that ran out for good gives way to the playing track's own suggestions
    if (suggestions_->count() == 0 && suggestionsCursor_.isEmpty() && !suggestionsFetching_) {
        releaseChip(true);
        return;
    }
    // a page ahead of the end, so autoplay never meets an empty list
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
    if (refetch) fetchSuggestions(ytIdOf(state_->currentTrack()), /*keepInfo=*/true);
}

// ---------------------------------------------------------------- ticks & transitions

void PlaybackCoordinator::onPositionTick(double pos, double dur) {
    // Ticks during a load come from the outgoing deck — they must not drive
    // the display, prefetch, or the crossfade trigger of the OLD context.
    // pos < 0 = deck position query failed (preroll/handoff instants):
    // passing it through would flash the progress bar empty for a frame.
    if (state_->loading() || pos < 0) return;

    // real playback progress clears the stream-error bookkeeping
    if (pos > 5.0 && (streamErrorStreak_ != 0 || !errorRetryId_.isEmpty())) {
        streamErrorStreak_ = 0;
        errorRetryId_.clear();
    }

    // a scrub made during the load applies on the first real tick (seeking
    // right at load time races the deck's preroll)
    if (pendingLoadSeek_ >= 0) {
        const double s = pendingLoadSeek_;
        pendingLoadSeek_ = -1;
        startHeld_ = true;   // the listener's scrub outranks the start
        engine_->seekTo(s);
        state_->setPosition(s);
        return;
    }
    // the deck is still on its way to the start: the bar stays at the start
    if (!startHeld_ && pos < startApplied_ - 0.25 && startSoughtAt_.isValid() && startSoughtAt_.elapsed() < 1500)
        return;
    // Frozen during interactive resizes: a position update mid-resize
    // re-renders the scene between compositor configures and visibly distorts
    // content, which paused playback never does. Playback logic below still
    // runs on live values.
    if (!uiFrozen_) {
        state_->setPosition(pos);
        if (dur > 0) state_->setDuration(dur);
    }

    // the start is sought to once; a seek that has not landed in 1.5 s is sent again
    const SkipBounds::Bounds b = bounds(dur);
    if (!startHeld_ && b.start > startApplied_ + 0.05 && pos >= b.start - 0.25) startApplied_ = b.start;
    const bool startMissed = !startHeld_ && pos < b.start - 0.25 && startSoughtAt_.isValid()
                             && startSoughtAt_.elapsed() > 1500;
    const double cfSec = crossfadeOut();
    const SkipBounds::Tick tk = SkipBounds::tick(pos, b, cfSec, startMissed ? -1 : startApplied_, startHeld_, dur);
    if (tk.seekTo >= 0) {
        std::fprintf(stderr, "[%9.1f] [edges] %.2f -> start %.2f\n", meloLogMs(), pos, tk.seekTo);
        engine_->seekTo(tk.seekTo, /*cutFade=*/false);
        startApplied_ = tk.seekTo;
        startSoughtAt_.start();
        return;
    }

    const double effectiveEnd = b.end;
    if (effectiveEnd <= 0) return;

    topUpMixQueue();     // cheap: return immediately unless the queue is running low
    topUpRadioQueue();

    // prefetch triggers
    const int pfPercent = settings_->prefetchPercent();
    if (pfPercent == 0 || (dur > 0 && pos / dur >= pfPercent / 100.0)) requestPrefetch();
    if (cfSec > 0 && pos >= effectiveEnd - cfSec - 15 && effectiveEnd - cfSec - 15 > 0) requestPrefetch();

    // the crossfade finishes, or the track ends, where its music does; inside the last tick it lands on time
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
    std::fprintf(stderr, "[%9.1f] [edges] %.2f %s at %.2f\n", meloLogMs(), engine_->position(),
                 crossfade ? "crossfade to end" : "end", bounds().end);
    if (!crossfade) {
        // the deck is still playing the range or silence past the end: nothing of it is heard
        if (engine_->position() < state_->duration() - 0.5) engine_->setPaused(true);
        onTrackEnded();
        return;
    }
    crossfadeTriggered_ = true;
    if (crossfadeHandling_) return;   // re-entry guard
    crossfadeHandling_ = true;
    pushHistory();
    advance(true);
}

// The fade out of this track: none when nothing follows it, so it ends where its music does.
double PlaybackCoordinator::crossfadeOut() {
    const double cf = settings_->crossfadeSeconds();
    if (cf <= 0) return 0;
    const bool next = upcomingIndex(/*honorRepeatOne=*/true) >= 0 || autoplayNext().isValid()
                      || (state_->repeat() == PlayerState::RepeatOne && state_->hasTrack());
    return next ? cf : 0;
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
    return SkipBounds::bounds(rs, skipStart_, skipEnd_, dur);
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
    // a start found before the deck has played anything: it starts there, nothing heard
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

bool PlaybackCoordinator::fetchSponsor(const Track& t, std::function<void(const QJsonArray&)> done) {
    const QString id = ytIdOf(t);
    if (!sponsorOn() || id.isEmpty() || (!t.source.isEmpty() && t.source != "youtube")) return false;
    auto* c = sidecar_->call("sponsorblock/segments", {{"videoId", id}}, 10000);
    connect(c, &RpcCall::finished, this, [done](const QJsonValue& r) { done(r.toObject()["segments"].toArray()); });
    connect(c, &RpcCall::failed, this, [done](int, const QString&) { done({}); });
    return true;
}

void PlaybackCoordinator::onEngineEnded() {
    if (crossfadeHandling_ || state_->loading() || !state_->hasTrack()) { onTrackEnded(); return; }
    const double at = std::max(engine_->position(), state_->position());
    if (streamDropped_) { streamLost(at); return; }
    // the track's own length too: a stream cut short can report its short length
    const double dur = std::max(state_->duration(), state_->currentTrack().duration);
    // 5 s or 3% short of the length: the relay's word may still be on its way
    if (dur > 30 && at < dur - std::max(5.0, dur * 0.03)) {
        endHoldAt_ = at;
        endHold_.start();
        return;
    }
    onTrackEnded();
}

void PlaybackCoordinator::streamLost(double at) {
    const Track t = state_->currentTrack();
    resumeAt_ = at;
    resumeId_ = t.id;
    failPlay(t, -32020, playbackProblem());
}

void PlaybackCoordinator::onTrackEnded() {
    if (crossfadeHandling_) return;   // crossfade already transitioning
    if (state_->loading()) return;    // outgoing deck EOSed mid-load: the pending play owns the transition
    state_->setIsPlaying(false);
    pushHistory();
    advance(false);
}

// Which queue index follows the current one. advance(), next() and
// requestPrefetch() all come through here so they agree on what plays next.
// Asking consumes nothing: the pool records played rows, and only
// advance()/next() play.
int PlaybackCoordinator::upcomingIndex(bool honorRepeatOne) {
    const int n = queue_->count();
    const int cur = queue_->currentIndex();
    if (n <= 0) return -1;

    // repeat-one short-circuits everything, including shuffle: the mode says
    // "this track, again", and there is nothing to draw from a pool for.
    // Prefetch gets cur back and its same-track guard then suppresses
    // it, which is right — the looping track is already loaded.
    if (honorRepeatOne && state_->repeat() == PlayerState::RepeatOne && cur >= 0) return cur;

    if (state_->shuffle()) return drawShuffleIndex();
    if (cur + 1 < n) return cur + 1;
    return state_->repeat() == PlayerState::RepeatAll ? 0 : -1;   // wrap, or run out
}

// The shuffle draw is made once and held (pendingShuffle_) until the row is
// played, because prefetch resolves a stream for it a track early; a fresh roll
// per call would lose the crossfade to a synchronous resolve. An exhausted pool
// under repeat-off falls through to autoplay/stop; under repeat-all it starts a
// new lap that still counts the current row as played.
void PlaybackCoordinator::resetShufflePool() {
    shufflePlayed_.clear();
    pendingShuffle_ = -1;
    const int cur = queue_->currentIndex();
    if (cur >= 0) shufflePlayed_.insert(cur);
}

int PlaybackCoordinator::drawShuffleIndex() {
    const int n = queue_->count();
    const int cur = queue_->currentIndex();
    // A held draw survives only while it still names a real row that is not
    // the one already playing; every renumbering drops it outright (see the
    // QueueModel connections in the constructor).
    if (pendingShuffle_ >= 0 && pendingShuffle_ < n && pendingShuffle_ != cur)
        return pendingShuffle_;

    QList<int> pool;
    for (int i = 0; i < n; ++i)
        if (i != cur && !shufflePlayed_.contains(i)) pool << i;

    if (pool.isEmpty()) {
        if (state_->repeat() != PlayerState::RepeatAll) return -1;   // lap over
        shufflePlayed_.clear();
        // The track that just finished is excluded from the new lap's FIRST
        // draw only — reshuffling into the same track is heard as a stall, not
        // as randomness. It stays eligible for the rest of the lap.
        for (int i = 0; i < n; ++i)
            if (i != cur || n == 1) pool << i;
    }
    if (pool.isEmpty()) return -1;
    pendingShuffle_ = pool.at(int(QRandomGenerator::global()->bounded(pool.size())));
    return pendingShuffle_;
}

// Shared next-target logic. viaCrossfade forces fade-in.
void PlaybackCoordinator::advance(bool viaCrossfade) {
    const bool cfOnSkip = viaCrossfade;   // natural EOS = default rules; crossfade path forces
    auto proceed = [this, cfOnSkip](bool /*radioAppended*/) {
        const int target = upcomingIndex(/*honorRepeatOne=*/true);
        if (target >= 0) {
            // setCurrentIndex no-ops when the target IS the current index,
            // which is exactly what repeat-one wants: same row, played again.
            queue_->setCurrentIndex(target);
            playTrack(queue_->at(target), cfOnSkip ? 1 : -1);
        } else if (state_->repeat() == PlayerState::RepeatOne && state_->hasTrack()) {
            // Repeat-one with an EMPTY queue — playing a search result seeds no
            // queue rows, so there is no index to return to. The
            // promise is "this track again", and there is still a track.
            playTrack(state_->currentTrack(), cfOnSkip ? 1 : -1);
        } else if (autoplayNext().isValid()) {
            // Played, not queued: appending would grow the queue by one row
            // per suggestion, which the user can only undo by clearing it.
            // Playing a search result seeds no queue rows either. History
            // still records it (pushHistory above), so prev works.
            playTrack(autoplayNext(), cfOnSkip ? 1 : -1);
        } else {
            crossfadeHandling_ = false;   // nothing to play
            queueEnded_ = true;
        }
    };
    // Except under repeat-one, radio tops the queue up on every advance so
    // it never runs dry, but repeat-one never consumes a row. Left in, an
    // overnight repeat-one would append a track per track-length, forever.
    if (state_->radioActive() && state_->repeat() != PlayerState::RepeatOne)
        appendRadioTrackThen(proceed);
    else proceed(false);
}

void PlaybackCoordinator::appendRadioTrackThen(std::function<void(bool)> cont) {
    auto* c = sidecar_->call("radio/next");
    connect(c, &RpcCall::finished, this, [this, cont](const QJsonValue& r) {
        const QJsonObject o = r.toObject();
        if (o["ok"].toBool()) queue_->append(Track::fromJson(o["track"].toObject()));
        else state_->setRadioActive(false);
        cont(o["ok"].toBool());
    });
    connect(c, &RpcCall::failed, this, [this, cont](int, const QString&) {
        state_->setRadioActive(false);
        cont(false);
    });
}

// ---------------------------------------------------------------- user commands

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

void PlaybackCoordinator::nextBuiltin() {   // crossfadeOnSkip defaults to false: a hard cut
    pushHistory();
    // Skip during a load: orphan the in-flight resolve NOW. The radio/
    // autoplay advance below is async — without this the pending track's
    // stream lands mid-gap and starts playing at 0:00 before the target.
    const bool orphaned = state_->loading();
    if (orphaned) { playGen_++; state_->setLoading(false); }
    const quint64 gen = playGen_;   // a play made before radio answers wins
    const bool cfOnSkip = settings_->uiGet("crossfadeOnSkip", false).toBool();
    // honorRepeatOne=false: a manual next moves on even under repeat-one;
    // shuffle and repeat-all still apply, as with Winamp's next button. Radio
    // only when the queue is exhausted: it is topped up in batches, since one
    // track per skip would keep the queue looking empty.
    if (state_->radioActive() && queue_->currentIndex() + 1 >= queue_->count()) {
        appendRadioTrackThen([this, cfOnSkip, orphaned, gen](bool) {
            if (playGen_ != gen) return;
            const int target = upcomingIndex(/*honorRepeatOne=*/false);
            if (target >= 0) {
                queue_->setCurrentIndex(target);
                playTrack(queue_->at(target), cfOnSkip ? 1 : 0);
            } else if (orphaned) {
                dropOutgoing();
            }
        });
        return;
    }
    const int target = upcomingIndex(/*honorRepeatOne=*/false);
    if (target >= 0) {
        queue_->setCurrentIndex(target);
        playTrack(queue_->at(target), cfOnSkip ? 1 : 0);
    } else if (autoplayNext().isValid()) {
        // Played, not queued — see the same branch in advance().
        playTrack(autoplayNext(), cfOnSkip ? 1 : 0);
    } else if (orphaned) {
        dropOutgoing();
    }
}

void PlaybackCoordinator::dropOutgoing() {
    engine_->stop();
    state_->setIsPlaying(false);
    queueEnded_ = true;
}

void PlaybackCoordinator::previous() {
    if (offer(QStringLiteral("prev"))) return;
    previousBuiltin();
}

void PlaybackCoordinator::previousBuiltin() {
    // while loading, "restart current" would seek the OUTGOING deck —
    // treat previous as go-to-previous and orphan the pending resolve
    // the track starts again at its first audible moment
    const double start = bounds().start;
    if (!state_->loading() && engine_->position() > start + 3) {
        startHeld_ = false;
        startApplied_ = start;
        moveTo(start, true);
        return;
    }
    const bool orphaned = state_->loading();
    if (orphaned) { playGen_++; state_->setLoading(false); }
    if (queue_->currentIndex() > 0) {
        queue_->setCurrentIndex(queue_->currentIndex() - 1);
        playTrack(queue_->at(queue_->currentIndex()), 0);
    } else if (!playHistory_.isEmpty()) {   // history fallback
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
    // with no deck, a playing pipeline would only run the mixer on silence
    if (engine_->hasDeck()) engine_->setPaused(paused);
    state_->setIsPlaying(!paused);
}
void PlaybackCoordinator::playOrPauseBuiltin() {
    if (state_->loading()) { holdLoad(state_->isPlaying()); return; }
    if (queueEnded_ && state_->hasTrack()) { playTrack(state_->currentTrack(), 0, PlayIntent::UserSelect); return; }
    engine_->setPaused(!engine_->paused());
    state_->setIsPlaying(!engine_->paused());
}
void PlaybackCoordinator::playBuiltin() {
    if (state_->loading()) { holdLoad(false); return; }
    if (queueEnded_ && state_->hasTrack()) { playTrack(state_->currentTrack(), 0, PlayIntent::UserSelect); return; }
    if (!engine_->paused()) return;
    engine_->setPaused(false);
    state_->setIsPlaying(true);
}
void PlaybackCoordinator::pauseBuiltin() {
    if (state_->loading()) { holdLoad(true); return; }
    if (engine_->paused()) return;
    engine_->setPaused(true);
    state_->setIsPlaying(false);
}
void PlaybackCoordinator::stopBuiltin() {
    pauseBuiltin();
    if (state_->loading()) { seek(0); return; }
    startHeld_ = false;
    startApplied_ = bounds().start;
    moveTo(startApplied_, true);
}
void PlaybackCoordinator::stop() {
    if (offer(QStringLiteral("stop"))) return;
    stopBuiltin();
}

void PlaybackCoordinator::seek(double seconds) {
    startHeld_ = true;
    if (state_->loading()) {
        // remember the scrub and apply it once the track starts, or a scrub
        // during load still starts at 0:00
        pendingLoadSeek_ = std::max(0.0, seconds);
        state_->setPosition(pendingLoadSeek_);
        return;
    }
    moveTo(seconds, true);
}

void PlaybackCoordinator::skipTo(double seconds) {
    if (state_->loading()) return;
    moveTo(seconds, false);
}

void PlaybackCoordinator::moveTo(double seconds, bool cutFade) {
    endAt_.stop();
    engine_->seekTo(seconds, cutFade);
    // position ticks only flow during playback — while paused the UI would
    // keep showing the pre-seek time until resume; reflect the seek now
    const double pos = std::max(0.0, seconds);
    state_->setPosition(pos);
    sidecar_->sendPlayerEvent("seeked", {{"position", pos}, {"duration", state_->duration()}});   // clamped, matches state_
    emit seeked(pos);
}
void PlaybackCoordinator::setVolume(double v) { engine_->setMasterVolume(v); state_->setVolume(v); }

// NaN would survive the clamps in both the engine and PlayerState and poison
// the panorama property, so it is rejected here rather than stored.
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

// The engine's curve, not a copy of it. The point of the getter is that a
// reader cannot drift from the audio; caching a QVariantList here would just
// reintroduce the shadow one layer down.
QVariantList PlaybackCoordinator::eqBands() const {
    QVariantList l;
    for (double db : engine_->eqBands()) l << db;
    return l;
}

double PlaybackCoordinator::preamp() const { return engine_->preamp(); }

// NaN is rejected here for the same reason as setBalance: std::clamp passes it
// straight through, and the engine's own guard should not be the only one.
void PlaybackCoordinator::setPreamp(double db) {
    if (!std::isfinite(db)) return;
    engine_->setPreamp(std::clamp(db, -12.0, 12.0));
    emit eqChanged();
}

void PlaybackCoordinator::jumpQueue(int index) {   // does NOT clear autoplay/suggestions
    if (index < 0 || index >= queue_->count()) return;
    queue_->setCurrentIndex(index);   // marks it played
    playTrack(queue_->at(index), 0, PlayIntent::UserSelect);
}

void PlaybackCoordinator::addToQueue(const QJsonArray& tracks) {
    if (queue_->count() == 0 && state_->hasTrack()) {
        queue_->append(state_->currentTrack());   // seed with current
        queue_->setCurrentIndex(0);
    }
    for (const auto& v : tracks) queue_->append(Track::fromJson(v.toObject()));
    // Queueing a track is a background act: the panel follows the add only
    // when it is already up.
    if (state_->showPanel()) state_->setPanelMode(PlayerState::Queue);
}

// Removing and reordering renumber the rows, so the pool's indices stop
// meaning what they meant. They start a fresh lap instead of renumbering the
// set; the audible cost is at most one track heard twice in a random order.
void PlaybackCoordinator::playNext(const QJsonArray& tracks) {
    if (queue_->count() == 0 && state_->hasTrack()) {
        queue_->append(state_->currentTrack());   // seed with current
        queue_->setCurrentIndex(0);
    }
    // every insert lands at current + 1, so walking the batch backwards is
    // what keeps the tracks in the order they were given
    for (int i = int(tracks.size()) - 1; i >= 0; --i)
        queue_->insertNext(Track::fromJson(tracks.at(i).toObject()));
    // the rows after the playing one are renumbered, so the pool's marks stop
    // meaning what they meant (see removeFromQueue)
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

// The one-shot ACTION that permutes the upcoming rows, unrelated to the
// shuffle MODE beyond invalidating its pool. melo's own queue
// panel calls this; it does not touch PlayerState::shuffle.
void PlaybackCoordinator::shuffleQueue() {
    queue_->shuffleUpcoming();
    resetShufflePool();
}

void PlaybackCoordinator::clearQueue() {   // does not stop playback
    queue_->clear();
    resetShufflePool();
    state_->setRadioActive(false);
    state_->setPanelMode(PlayerState::Suggestions);
}

void PlaybackCoordinator::playSuggestion(int index) {
    const Track t = suggestions_->at(index);
    if (!t.isValid()) return;
    pushHistory();
    state_->setRadioActive(false);
    mixCursor_.clear();
    mixPlaylistId_.clear();
    queue_->clear();
    resetShufflePool();   // the rows those marks referred to are gone
    playTrack(t, -1, PlayIntent::UserSelect);
}

void PlaybackCoordinator::startRadio(const QString& videoId) {
    startRadioPlaylist("RDAMVM" + videoId, -1, videoId);
}

// Move the seed to the front, wherever the mix happened to put it. If it is
// not in the mix at all, `fallback` stands in — which is how the track you
// started from gets into a queue that forgot to include it.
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

// Radio seeded by a playlist/mix id (PlaylistView row clicks pass startIndex).
void PlaybackCoordinator::playMixAt(const QJsonArray& tracks, int startIndex,
                                    const QString& playlistId, const QString& cursor) {
    QList<Track> q;
    for (const auto& v : tracks) q.append(Track::fromJson(v.toObject()));
    if (q.isEmpty()) return;
    const int start = qBound(0, startIndex, int(q.size()) - 1);

    releaseChip(false);
    mixPlaylistId_ = playlistId;
    mixCursor_ = cursor;
    // NOT radioActive while the list still has pages: radio appends one track
    // per advance from a SEPARATE fetch, which both drip-feeds the queue and
    // mixes in tracks the list would not have served next.
    state_->setRadioActive(false);
    queue_->setQueue(q, start);
    playTrack(q.at(start));
    topUpMixQueue();
}

// the old list's autoplay stays until the new one lands, and after an autoplay advance it is the playing track
Track PlaybackCoordinator::autoplayNext() const {
    const Track a = suggestions_->autoplayTrack();
    return a.id == currentTrackId_ ? Track{} : a;
}

bool PlaybackCoordinator::queueHasMore() const {
    return !mixCursor_.isEmpty() || state_->radioActive();
}

void PlaybackCoordinator::loadMoreQueue() {
    topUpMixQueue(/*force=*/true);
    topUpRadioQueue(/*force=*/true);
}

// Radio continuation, in batches: one track per advance would keep the queue
// one song from empty, and an endless mix would look like it was running out.
void PlaybackCoordinator::topUpRadioQueue(bool force) {
    if (!state_->radioActive() || radioFetching_) return;
    if (!force && queue_->count() - queue_->currentIndex() - 1 >= kMixTopUpBelow) return;
    setFetching(radioFetching_, true);
    auto* c = sidecar_->call("radio/nextBatch", QJsonObject{{"count", 20}}, 45000);
    connect(c, &RpcCall::finished, this, [this](const QJsonValue& r) {
        setFetching(radioFetching_, false);
        const QJsonObject o = r.toObject();
        if (!o["ok"].toBool()) { state_->setRadioActive(false); return; }
        for (const auto& v : o["tracks"].toArray())
            queue_->append(Track::fromJson(v.toObject()));
    });
    connect(c, &RpcCall::failed, this, [this](int, const QString&) { setFetching(radioFetching_, false); });
}

// Keep the queue ahead of playback from the list's own cursor. `force` skips
// the remaining-tracks threshold: the user scrolled to the end of the queue and
// is asking for more now, regardless of where playback is.
void PlaybackCoordinator::topUpMixQueue(bool force) {
    if (mixCursor_.isEmpty() || mixFetching_) return;
    if (!force && queue_->count() - queue_->currentIndex() - 1 >= kMixTopUpBelow) return;
    setFetching(mixFetching_, true);
    // one natural page per call; the tick tops up again if still short
    auto* c = sidecar_->call("yt/getPlaylistMore",
                             QJsonObject{{"cursor", mixCursor_}}, 45000);
    connect(c, &RpcCall::finished, this, [this](const QJsonValue& r) {
        setFetching(mixFetching_, false);
        const QJsonObject o = r.toObject();
        if (!o["ok"].toBool()) { mixCursor_.clear(); armRadioAfterMix(); return; }
        for (const auto& v : o["tracks"].toArray())
            queue_->append(Track::fromJson(v.toObject()));
        mixCursor_ = o["cursor"].toString();
        if (mixCursor_.isEmpty()) armRadioAfterMix();   // list spent -> radio takes over
    });
    connect(c, &RpcCall::failed, this, [this](int, const QString&) {
        setFetching(mixFetching_, false);
        mixCursor_.clear();
        armRadioAfterMix();
    });
}

// The list is exhausted (mixes end around 130-190 tracks). Hand continuation to
// radio so the mix stays effectively endless.
void PlaybackCoordinator::armRadioAfterMix() {
    if (mixPlaylistId_.isEmpty() || state_->radioActive()) return;
    state_->setRadioActive(true);
    sidecar_->call("radio/start", QJsonObject{{"playlistId", mixPlaylistId_}}, 45000);
}

void PlaybackCoordinator::startRadioPlaylist(const QString& playlistId, int startIndex,
                                            const QString& seedId) {
    // the radio may open on the track already playing, which then is not played again
    releaseChip(true);
    state_->setRadioActive(true);
    QJsonObject params{{"playlistId", playlistId}};
    if (startIndex >= 0) params["startIndex"] = startIndex;
    auto* c = sidecar_->call("radio/start", params, 45000);
    setFetching(radioStarting_, true);
    // the panel shows the queue's skeleton under its tab while the list comes
    const int modeBefore = state_->panelMode();
    state_->setPanelMode(PlayerState::Queue);
    connect(c, &RpcCall::finished, this, [this, seedId, modeBefore](const QJsonValue& r) {
        setFetching(radioStarting_, false);
        const QJsonObject o = r.toObject();
        if (!o["ok"].toBool()) {
            state_->setPanelMode(modeBefore);
            state_->setRadioActive(false); emit radioFailed(o["error"].toString()); return;
        }
        QList<Track> q;
        for (const auto& v : o["tracks"].toArray()) q.append(Track::fromJson(v.toObject()));
        // The sidecar returns the whole mix and a start index, so earlier rows
        // stay reachable with prev. Guarded on empty: qBound asserts when its
        // max (q.size() - 1) is -1.
        int start = q.isEmpty()
            ? 0 : qBound(0, o.value("startIndex").toInt(0), int(q.size()) - 1);
        seedFirst(q, start, seedId, state_->currentTrack());
        queue_->setQueue(q, start);
        // a whole new set of rows, so the pool must not carry the
        // previous queue's marks into the radio's first lap.
        resetShufflePool();
        if (!q.isEmpty() && q.at(start).id != currentTrackId_)   // don't restart the same track
            playTrack(q.at(start), -1, PlayIntent::UserSelect);
        state_->setPanelMode(PlayerState::Queue);
    });
    connect(c, &RpcCall::failed, this, [this, modeBefore](int, const QString& m) {
        setFetching(radioStarting_, false);
        state_->setPanelMode(modeBefore);
        state_->setRadioActive(false);
        emit radioFailed(m);
    });
}

// ---------------------------------------------------------------- prefetch

void PlaybackCoordinator::requestPrefetch() {
    // Next queue item, else autoplay, where "next" is what advance() will pick,
    // not currentIndex+1: under shuffle those differ, and prefetching the wrong
    // row costs the crossfade.
    Track next;
    const int target = upcomingIndex(/*honorRepeatOne=*/true);
    if (target >= 0) next = queue_->at(target);
    // while the track's suggestions load, the autoplay shown is the previous track's
    else if (suggestionsFetching_) return;
    else next = autoplayNext();
    // guards
    // A failed prefetch is not repeated: with prefetchPercent 0 every tick
    // would ask again, a resolve every ~9 s against a walled address.
    if (!next.isValid() || next.id == currentTrackId_ || prefetching_ ||
        prefetched_["videoId"].toString() == next.id || prefetchFailedId_ == next.id) return;

    prefetching_ = true;
    const bool pluginSource = !next.source.isEmpty() && next.source != "youtube";
    auto* c = pluginSource
        ? sidecar_->call("plugin/resolveStream", {{"sourceId", next.source}, {"trackId", next.id}}, 30000)
        : sidecar_->call("yt/getStream", {{"videoId", next.id}}, sidecar_->ytdlpTimeoutMs(60000));
    connect(c, &RpcCall::finished, this, [this, next](const QJsonValue& r) {
        const QJsonObject o = r.toObject();
        // NB: prefetching_ stays set until prefetched_ is assigned. Clearing
        // it here would leave both guards false during silence detection, and
        // every position tick would re-request the same stream (~15x a track).
        if (!o["ok"].toBool()) { prefetching_ = false; prefetchFailedId_ = next.id; return; }   // silent; playTrack re-fetches
        rememberPluginVideo(next, o);
        if (state_->videoWanted()) requestVideo(next, true);
        QJsonObject pf{{"videoId", next.id}, {"source", next.source}, {"youtubeId", next.youtubeId},
                       {"url", o["url"]}, {"title", o["title"]},
                       {"channel", o["channel"]}, {"channelId", o["channelId"]}, {"duration", o["duration"]},

                       {"skipStart", 0.0}, {"skipEnd", 0.0}};
        // the prefetch counts once silence and SponsorBlock have both answered
        auto ready = std::make_shared<QJsonObject>(pf);
        auto waiting = std::make_shared<int>(1);
        const auto settle = [this, ready, waiting] {
            if (--*waiting > 0) return;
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
        ++*waiting;
        if (!fetchSponsor(next, [ready, settle](const QJsonArray& segs) { (*ready)["sponsor"] = segs; settle(); }))
            --*waiting;
        settle();
    });
    connect(c, &RpcCall::failed, this, [this, next](int, const QString&) {
        prefetching_ = false;
        prefetchFailedId_ = next.id;
    });
}

// ---------------------------------------------------------------- video

void PlaybackCoordinator::onVideoWantedChanged() {
    const bool on = state_->videoWanted();
    std::fprintf(stderr, "[%9.1f] [video] wanted %s (track %s, loading %d, deck %d)\n", meloLogMs(),
                 on ? "on" : "off", qPrintable(currentTrackId_), int(state_->loading()), int(engine_->hasVideoDeck()));
    engine_->setVideoWanted(on);
    if (!on) { state_->setVideoPending(false); videoGraceTimer_.start(); return; }
    videoGraceTimer_.stop();
    if (!currentTrackId_.isEmpty() && !state_->loading() && !engine_->hasVideoDeck())
        requestVideo(state_->currentTrack(), false);
    // the next track too, if its audio is already prefetched and it is still next:
    // a queue started since keeps the old queue's prefetch until it is replaced
    const int target = upcomingIndex(/*honorRepeatOne=*/true);
    const QString nextId = target >= 0 ? queue_->at(target).id : autoplayNext().id;
    if (!prefetched_["videoId"].toString().isEmpty() && prefetched_["videoId"].toString() == nextId) {
        Track next;
        next.id = prefetched_["videoId"].toString();
        next.source = prefetched_["source"].toString();
        next.youtubeId = prefetched_["youtubeId"].toString();
        requestVideo(next, true);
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

// YouTube tracks ask for a separate video stream; a plugin track's picture is in
// its audio stream; local imports stay audio.
void PlaybackCoordinator::requestVideo(const Track& t, bool incoming) {
    if (!state_->videoSupported()) return;
    // a plugin's video: true stream is decoded by its own audio deck (AudioEngine::setMuxedVideo)
    if (!t.source.isEmpty() && t.source != QLatin1String("youtube")) return;
    // the track's own file needs no answer from anyone, offline too
    if (const TrackVideo own = trackVideo_ ? trackVideo_(t.id) : TrackVideo{}; !own.path.isEmpty()) {
        std::fprintf(stderr, "[%9.1f] [video] %s plays its %s video%s\n", meloLogMs(), qPrintable(t.id),
                     own.linked ? "linked" : "downloaded", incoming ? " (next)" : "");
        const QString url = QUrl::fromLocalFile(own.path).toString();
        if (incoming) {
            if (videoPrefetched_["videoId"].toString() == t.id) return;
            ++videoPrefetchSeq_;
            videoPrefetching_ = false;
            videoPrefetched_ = {{"videoId", t.id}};
            engine_->attachVideo(url, true, t.id, own.offsetSeconds);
            return;
        }
        ++videoRequestSeq_;   // a stream answer still out is not this picture
        state_->setVideoPending(false);
        engine_->attachVideo(url, false, t.id, own.offsetSeconds);
        return;
    }
    if (t.id.startsWith(QLatin1String("local-"))) return;
    const QString videoId = ytIdOf(t);
    const QString trackId = t.id;
    if (videoId.isEmpty()) return;
    if (incoming) {
        if (videoPrefetching_ || videoPrefetched_["videoId"].toString() == trackId) return;
        videoPrefetching_ = true;
    }
    const quint64 prefetchSeq = incoming ? ++videoPrefetchSeq_ : 0;
    const QJsonObject params = videoRequestParams(videoId, settings_->uiGet("videoQuality", 720),
                                                  engine_->videoCodecs());
    // a reply from before the latest play would preroll or attach the wrong picture
    const quint64 gen = playGen_;
    const quint64 seq = incoming ? 0 : ++videoRequestSeq_;
    if (!incoming) state_->setVideoPending(true);
    std::fprintf(stderr, "[%9.1f] [video] asking for %s%s\n", meloLogMs(), qPrintable(videoId), incoming ? " (next)" : "");
    auto* c = sidecar_->call("yt/getVideoStream", params, sidecar_->ytdlpTimeoutMs(60000));
    connect(c, &RpcCall::finished, this, [this, trackId, videoId, incoming, gen, seq, prefetchSeq](const QJsonValue& r) {
        if (!incoming && seq == videoRequestSeq_) state_->setVideoPending(false);
        QJsonObject o = r.toObject();
        // a reply naming another video is a failure
        if (o["ok"].toBool() && o["videoId"].toString() != videoId) {
            std::fprintf(stderr, "[video] reply for %s while attaching %s\n",
                         qPrintable(o["videoId"].toString()), qPrintable(videoId));
            o = {{"ok", false}};
        }
        if (incoming) {
            if (prefetchSeq == videoPrefetchSeq_) videoPrefetching_ = false;
            else return;   // superseded: the track's own file was prepared meanwhile
            if (!state_->videoWanted() || playGen_ != gen) return;
            videoPrefetched_ = {{"videoId", trackId}};
            if (o["ok"].toBool() && !o["still"].toBool()) engine_->attachVideo(o["url"].toString(), true, trackId);
            return;
        }
        if (!state_->videoWanted() || playGen_ != gen || currentTrackId_ != trackId || seq != videoRequestSeq_) {
            std::fprintf(stderr, "[%9.1f] [video] answer for %s dropped (wanted %d, same play %d, same track %d)\n",
                         meloLogMs(), qPrintable(videoId), int(state_->videoWanted()), int(playGen_ == gen),
                         int(currentTrackId_ == trackId));
            return;
        }
        std::fprintf(stderr, "[%9.1f] [video] answer for %s: %s\n", meloLogMs(), qPrintable(videoId),
                     !o["ok"].toBool() ? "none" : o["still"].toBool() ? "a still picture" : "attaching");
        if (o["ok"].toBool() && !o["still"].toBool()) engine_->attachVideo(o["url"].toString(), false, trackId);
    });
    connect(c, &RpcCall::failed, this, [this, incoming, seq, prefetchSeq](int, const QString&) {
        if (!incoming && seq == videoRequestSeq_) state_->setVideoPending(false);
        if (incoming && prefetchSeq == videoPrefetchSeq_) videoPrefetching_ = false;
    });
}

void PlaybackCoordinator::videoSourceChanged(const QString& id) {
    if (id.isEmpty()) return;
    if (videoPrefetched_["videoId"].toString() == id) {   // asked again at the switch
        engine_->discardPendingVideo();
        videoPrefetched_ = {};
    }
    if (id != currentTrackId_ || !state_->videoWanted() || state_->loading()) return;
    const Track t = state_->currentTrack();
    const TrackVideo own = trackVideo_ ? trackVideo_(id) : TrackVideo{};
    // an import with nothing left to show lets its picture go; anything else keeps it until the new one's first frame
    if (own.path.isEmpty() && (id.startsWith(QLatin1String("local-")) && t.youtubeId.isEmpty())) {
        engine_->dropVideoDecks(true);
        return;
    }
    requestVideo(t, false);
}

void PlaybackCoordinator::autoSyncVideo(const QString& id) {
    const TrackVideo own = trackVideo_ ? trackVideo_(id) : TrackVideo{};
    if (!own.linked || own.path.isEmpty()) { emit videoSyncDone(id, false, 0, QStringLiteral("no video")); return; }
    if (syncing_.contains(id)) return;
    syncing_.insert(id);
    const bool playing = id == currentTrackId_ && !streamUrl_.isEmpty();
    const double duration = playing ? engine_->duration() : state_->currentTrack().id == id ? state_->currentTrack().duration : 0;
    const QString audio = !own.audioUrl.isEmpty() ? own.audioUrl : playing ? streamUrl_ : QString();
    if (!audio.isEmpty()) { runAutoSync(id, audio, own.path, duration); return; }
    // not playing and not downloaded: its stream, as a play would resolve it
    auto* c = sidecar_->call("yt/getStream", {{"videoId", id}}, sidecar_->ytdlpTimeoutMs(60000));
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

// Decoding both sounds and lining them up takes about a second: a pool thread does it.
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

// ---------------------------------------------------------------- history & watchtime

void PlaybackCoordinator::pushHistory() {   // last 5, current track
    if (!state_->hasTrack()) return;
    playHistory_.append(state_->currentTrack());
    while (playHistory_.size() > 5) playHistory_.removeFirst();
}

void PlaybackCoordinator::startWatchtime(const QString& videoId, double duration) {
    if (!settings_->sendPlayback()) return;
    if (videoId.isEmpty() || videoId.startsWith(QLatin1String("local-"))) {
        watchtimeVideoId_.clear();   // nothing to report for an unlinked import
        return;
    }
    watchtimeVideoId_ = videoId;
    watchtimeDuration_ = duration;
    lastReportedTime_ = 0;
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

void PlaybackCoordinator::flushWatchtime() {   // final report for previous track
    if (!cpn_.isEmpty() && !watchtimeVideoId_.isEmpty()) {
        const double et = engine_->position();
        if (et > lastReportedTime_)
            sidecar_->call("report/watchtime", {{"videoId", watchtimeVideoId_}, {"cpn", cpn_},
                                                {"st", lastReportedTime_}, {"et", et},
                                                {"duration", watchtimeDuration_}});
    }
    watchtimeTimer_.stop();
    cpn_.clear();
    watchtimeVideoId_.clear();
    lastReportedTime_ = 0;
}

// The next 50 in play order; under shuffle, where the next draw is unknown, the
// whole queue up to 200 rows. Minting a token is local and ~0.2 ms.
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
