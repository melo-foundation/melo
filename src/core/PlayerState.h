#pragma once
#include <QObject>
#include <QVariantMap>
#include <QHash>
#include "Track.h"

// Pure-data player state that QML binds to. PlaybackCoordinator writes it;
// MPRIS and the plugin bridge also set shuffle and repeat.
class PlayerState : public QObject {
    Q_OBJECT
    Q_PROPERTY(QVariant currentTrack READ currentTrackVar NOTIFY trackChanged)
    Q_PROPERTY(QString trackTitle READ trackTitle NOTIFY trackChanged)
    Q_PROPERTY(QString trackChannel READ trackChannel NOTIFY trackChanged)
    // the playing track's channel (UC…), "" until one is known
    Q_PROPERTY(QString trackChannelId READ trackChannelId NOTIFY trackChanged)
    Q_PROPERTY(QString trackThumbnail READ trackThumbnail NOTIFY trackChanged)
    Q_PROPERTY(bool hasTrack READ hasTrack NOTIFY trackChanged)
    // YouTube's own numbers for the playing track, from the same /next
    // response the suggestions come from. Empty for local files.
    Q_PROPERTY(QVariantMap trackInfo READ trackInfo NOTIFY trackInfoChanged)
    Q_PROPERTY(bool isPlaying READ isPlaying NOTIFY isPlayingChanged)
    Q_PROPERTY(bool loading READ loading NOTIFY loadingChanged)
    Q_PROPERTY(double position READ position NOTIFY positionChanged)
    Q_PROPERTY(double duration READ duration NOTIFY durationChanged)
    Q_PROPERTY(double volume READ volume NOTIFY volumeChanged)
    Q_PROPERTY(double balance READ balance NOTIFY balanceChanged)
    Q_PROPERTY(bool autoplay READ autoplay WRITE setAutoplay NOTIFY autoplayChanged)
    Q_PROPERTY(bool shuffle READ shuffle WRITE setShuffle NOTIFY shuffleChanged)
    Q_PROPERTY(int repeat READ repeat WRITE setRepeat NOTIFY repeatChanged)
    Q_PROPERTY(bool radioActive READ radioActive NOTIFY radioActiveChanged)
    Q_PROPERTY(int view READ view WRITE setView NOTIFY viewChanged)
    Q_PROPERTY(bool showPanel READ showPanel WRITE setShowPanel NOTIFY showPanelChanged)
    Q_PROPERTY(bool videoWanted READ videoWanted WRITE setVideoWanted NOTIFY videoWantedChanged)
    Q_PROPERTY(bool hasVideo READ hasVideo NOTIFY hasVideoChanged)
    Q_PROPERTY(bool videoPending READ videoPending NOTIFY videoPendingChanged)   // a current-track request is out
    Q_PROPERTY(bool videoSupported READ videoSupported NOTIFY videoSupportedChanged)
    Q_PROPERTY(int panelMode READ panelMode WRITE setPanelMode NOTIFY panelModeChanged)
    Q_PROPERTY(QString error READ error WRITE setError NOTIFY errorChanged)
    // The playing track could not be loaded: "" while nothing failed, else
    // what kind of failure (failCauseFor). Shown as a dialog that waits for an
    // answer (PlaybackCoordinator::answerFailure); the reason is the sidecar's line.
    Q_PROPERTY(QString failCause READ failCause NOTIFY failureChanged)
    Q_PROPERTY(QString failReason READ failReason NOTIFY failureChanged)
    // The failing track's source: "youtube" (or empty) for YouTube, else the
    // plugin source id; failSourceName is its display name ("YouTube", or the
    // plugin's name, falling back to the id). The dialog shows a plugin's own
    // line and never names YouTube for a plugin failure.
    Q_PROPERTY(QString failSource READ failSource NOTIFY failureChanged)
    Q_PROPERTY(QString failSourceName READ failSourceName NOTIFY failureChanged)

public:
    enum View { Home, Library, Search, Playlist, Visualizer };
    Q_ENUM(View)
    enum PanelMode { Suggestions, Queue, NowPlaying };
    Q_ENUM(PanelMode)
    // Winamp's repeat button cycles three states and a skin drives it as an
    // index, so this is an int enum rather than a bool pair — a pair makes
    // "one AND all" representable, which is not a state the button can produce.
    enum RepeatMode { RepeatOff = 0, RepeatOne = 1, RepeatAll = 2 };
    Q_ENUM(RepeatMode)

    explicit PlayerState(QObject* parent = nullptr) : QObject(parent) {}

    // reads
    Track currentTrack() const { return track_; }
    QVariant currentTrackVar() const { return QVariant::fromValue(track_); }
    QString trackTitle() const { return track_.title; }
    QString trackChannel() const { return track_.channel; }
    QString trackChannelId() const { return track_.channelId; }

    QString trackThumbnail() const { return track_.thumbnail; }
    bool hasTrack() const { return track_.isValid(); }
    QVariantMap trackInfo() const { return trackInfo_; }
    bool isPlaying() const { return isPlaying_; }
    bool loading() const { return loading_; }
    double position() const { return position_; }
    double duration() const { return duration_; }
    double volume() const { return volume_; }
    double balance() const { return balance_; }   // -1 left .. 0 centre .. +1 right
    bool autoplay() const { return autoplay_; }
    bool shuffle() const { return shuffle_; }
    int repeat() const { return repeat_; }        // 0 off, 1 one, 2 all
    bool radioActive() const { return radioActive_; }
    int view() const { return view_; }
    bool showPanel() const { return showPanel_; }
    bool videoWanted() const { return videoWanted_; }
    bool hasVideo() const { return hasVideo_; }
    bool videoPending() const { return videoPending_; }
    bool videoSupported() const { return videoSupported_; }
    int panelMode() const { return panelMode_; }
    QString error() const { return error_; }
    QString failCause() const { return failCause_; }
    QString failReason() const { return failReason_; }
    QString failSource() const { return failSource_; }
    QString failSourceName() const { return failSourceName_; }
    // The sidecar's code bands (rpc.ts), plus RpcClient's own -32001 timeout
    // and -32002 sidecar died; -32020 is melo's own: the stream dropped.
    // 0: the resolve answered ok:false.
    static QString failCauseFor(int code) {
        switch (code) {
        case -32040: return QStringLiteral("guestWall");
        case -32041: return QStringLiteral("browserWall");
        case -32042: return QStringLiteral("region");
        case -32020: return QStringLiteral("dropped");
        case -32030: case -32001: case -32002: return QStringLiteral("network");
        default: return QStringLiteral("other");
        }
    }

    // writes (coordinator-facing; simple setters emit only on change)
    void setTrack(const Track& t) { track_ = t; emit trackChanged(); }
    void setTrackInfo(const QVariantMap& i) { trackInfo_ = i; emit trackInfoChanged(); }
    void setIsPlaying(bool v) { if (v != isPlaying_) { isPlaying_ = v; emit isPlayingChanged(); } }
    void setLoading(bool v) { if (v != loading_) { loading_ = v; emit loadingChanged(); } }
    void setPosition(double v) { position_ = v; emit positionChanged(); }
    void setDuration(double v) { if (v != duration_) { duration_ = v; emit durationChanged(); } }
    void setVolume(double v) { if (v != volume_) { volume_ = v; emit volumeChanged(); } }
    void setBalance(double v) {
        // qBound does not filter non-finite input: qMin/qMax are (a<b)?a:b and
        // every NaN comparison is false, so qBound(-1, NaN, 1) silently yields
        // -1 — a wrong value stored and notified, not a rejected one.
        if (!qIsFinite(v)) return;
        const double c = qBound(-1.0, v, 1.0);
        if (!qFuzzyCompare(c, balance_)) { balance_ = c; emit balanceChanged(); }
    }
    void setAutoplay(bool v) { if (v != autoplay_) { autoplay_ = v; emit autoplayChanged(); } }
    void setShuffle(bool v) { if (v != shuffle_) { shuffle_ = v; emit shuffleChanged(); } }
    // Clamped here as well as at the bridge: this is the WRITE of a QML
    // property, so QML (melo's or a plugin's) can bypass MeloUiPlayer::setRepeat.
    // An unrecognised value would make advance() fall through and stop music.
    void setRepeat(int v) {
        const int c = qBound(int(RepeatOff), v, int(RepeatAll));
        if (c != repeat_) { repeat_ = c; emit repeatChanged(); }
    }
    void setRadioActive(bool v) { if (v != radioActive_) { radioActive_ = v; emit radioActiveChanged(); } }
    void setView(int v) { if (v != view_) { view_ = v; emit viewChanged(); } }
    void setShowPanel(bool v) { if (v != showPanel_) { showPanel_ = v; emit showPanelChanged(); } }
    void setVideoWanted(bool v) { if (v != videoWanted_) { videoWanted_ = v; emit videoWantedChanged(); } }
    void setHasVideo(bool v) { if (v != hasVideo_) { hasVideo_ = v; emit hasVideoChanged(); } }
    void setVideoPending(bool v) { if (v != videoPending_) { videoPending_ = v; emit videoPendingChanged(); } }
    void setVideoSupported(bool v) { if (v != videoSupported_) { videoSupported_ = v; emit videoSupportedChanged(); } }
    void setPanelMode(int v) { if (v != panelMode_) { panelMode_ = v; emit panelModeChanged(); } }
    void setError(const QString& e) { error_ = e; emit errorChanged(); }
    // `source`: the track's source field ("" | "youtube" | plugin source id).
    void setFailure(const QString& cause, const QString& reason, const QString& source = QString()) {
        failCause_ = cause; failReason_ = reason;
        const bool plugin = !source.isEmpty() && source != QLatin1String("youtube");
        failSource_ = plugin ? source : QStringLiteral("youtube");
        failSourceName_ = plugin ? sourceNames_.value(source, source) : QStringLiteral("YouTube");
        emit failureChanged();
    }
    void clearFailure() {
        if (failCause_.isEmpty()) return;
        failCause_.clear(); failReason_.clear(); failSource_.clear(); failSourceName_.clear();
        emit failureChanged();
    }
    // The source id -> display name map (plugins/sources), fed from the plugin
    // list so a plugin failure can name its source.
    void setSourceNames(const QHash<QString, QString>& names) { sourceNames_ = names; }

signals:
    void trackChanged();
    void trackInfoChanged();
    void isPlayingChanged();
    void loadingChanged();
    void positionChanged();
    void durationChanged();
    void volumeChanged();
    void balanceChanged();
    void autoplayChanged();
    void shuffleChanged();
    void repeatChanged();
    void radioActiveChanged();
    void viewChanged();
    void showPanelChanged();
    void videoWantedChanged();
    void hasVideoChanged();
    void videoPendingChanged();
    void videoSupportedChanged();
    void panelModeChanged();
    void errorChanged();
    void failureChanged();

private:
    Track track_;
    QVariantMap trackInfo_;
    bool isPlaying_ = false;
    bool loading_ = false;
    double position_ = 0;
    double duration_ = 0;
    double volume_ = 1.0;
    double balance_ = 0.0;
    bool autoplay_ = true;
    bool shuffle_ = false;
    int repeat_ = RepeatOff;
    bool radioActive_ = false;
    int view_ = Home;
    bool showPanel_ = false;
    bool videoWanted_ = false, hasVideo_ = false, videoSupported_ = false;
    bool videoPending_ = false;
    int panelMode_ = Suggestions;
    QString error_;
    QString failCause_, failReason_, failSource_, failSourceName_;
    QHash<QString, QString> sourceNames_;
};
