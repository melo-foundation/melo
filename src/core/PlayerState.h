#pragma once
#include <QObject>
#include <QVariantMap>
#include <QHash>
#include <cmath>
#include <limits>
#include "Track.h"

class PlayerState : public QObject {
    Q_OBJECT
    Q_PROPERTY(QVariant currentTrack READ currentTrackVar NOTIFY trackChanged)
    Q_PROPERTY(QString trackTitle READ trackTitle NOTIFY trackChanged)
    Q_PROPERTY(QString trackChannel READ trackChannel NOTIFY trackChanged)
    Q_PROPERTY(QString trackChannelId READ trackChannelId NOTIFY trackChanged)
    Q_PROPERTY(QString trackThumbnail READ trackThumbnail NOTIFY trackChanged)
    Q_PROPERTY(bool hasTrack READ hasTrack NOTIFY trackChanged)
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
    Q_PROPERTY(bool videoPending READ videoPending NOTIFY videoPendingChanged)
    Q_PROPERTY(bool videoSupported READ videoSupported NOTIFY videoSupportedChanged)
    Q_PROPERTY(int panelMode READ panelMode WRITE setPanelMode NOTIFY panelModeChanged)
    Q_PROPERTY(QString error READ error WRITE setError NOTIFY errorChanged)
    Q_PROPERTY(QString failCause READ failCause NOTIFY failureChanged)
    Q_PROPERTY(QString failReason READ failReason NOTIFY failureChanged)
    Q_PROPERTY(QString failSource READ failSource NOTIFY failureChanged)
    Q_PROPERTY(QString failSourceName READ failSourceName NOTIFY failureChanged)
    Q_PROPERTY(QString failTrack READ failTrack NOTIFY failureChanged)
    Q_PROPERTY(QString playingFrom READ playingFrom NOTIFY playingCopyChanged)
    Q_PROPERTY(QString playingQuality READ playingQuality NOTIFY playingCopyChanged)
    Q_PROPERTY(QVariantList signalPath READ signalPath NOTIFY signalPathChanged)
    Q_PROPERTY(bool hasSignalPath READ hasSignalPath NOTIFY signalPathChanged)
    Q_PROPERTY(bool live READ live NOTIFY liveChanged)
    Q_PROPERTY(double liveWindow READ liveWindow NOTIFY liveChanged)
    Q_PROPERTY(double liveBehind READ liveBehind NOTIFY liveChanged)
    Q_PROPERTY(bool liveBuffering READ liveBuffering NOTIFY liveBufferingChanged)
    Q_PROPERTY(QString streamTitle READ streamTitle NOTIFY streamTitleChanged)

public:
    enum View { Home, Library, Search, Playlist, Visualizer };
    Q_ENUM(View)
    enum PanelMode { Suggestions, Queue, NowPlaying };
    Q_ENUM(PanelMode)
    enum RepeatMode { RepeatOff = 0, RepeatOne = 1, RepeatAll = 2 };
    Q_ENUM(RepeatMode)

    explicit PlayerState(QObject* parent = nullptr) : QObject(parent) {}

    Track currentTrack() const { return track_; }
    QVariant currentTrackVar() const { return QVariant::fromValue(track_); }
    QString trackTitle() const { return track_.titleShown(); }
    QString trackChannel() const { return live_ && !streamTitle_.isEmpty() ? streamTitle_ : track_.artistShown(); }
    QString trackChannelId() const { return track_.channelId; }

    QString trackThumbnail() const { return track_.thumbnail; }
    bool hasTrack() const { return track_.isValid(); }
    QVariantMap trackInfo() const { return trackInfo_; }
    Q_INVOKABLE bool namesSwapping() const { return namesSwapping_; }
    bool isPlaying() const { return isPlaying_; }
    bool loading() const { return loading_; }
    double position() const { return position_; }
    double duration() const { return duration_; }
    double volume() const { return volume_; }
    double balance() const { return balance_; }
    bool autoplay() const { return autoplay_; }
    bool shuffle() const { return shuffle_; }
    int repeat() const { return repeat_; }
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
    QString failTrack() const { return failTrack_; }
    QString playingFrom() const { return playingFrom_; }
    QVariantList signalPath() const { return signalPath_; }
    bool hasSignalPath() const { return !signalPath_.isEmpty(); }
    bool live() const { return live_; }
    double liveWindow() const { return liveWindow_; }
    double liveBehind() const { return liveBehind_; }
    bool liveBuffering() const { return liveBuffering_; }
    QString streamTitle() const { return streamTitle_; }
    QString playingQuality() const { return playingQuality_; }
    static QString failCauseFor(int code) {
        switch (code) {
        case -32040: return QStringLiteral("guestWall");
        case -32041: return QStringLiteral("browserWall");
        case -32042: return QStringLiteral("region");
        case -32043: return QStringLiteral("ageRestricted");
        case -32044: return QStringLiteral("ageRefused");
        case -32050: return QStringLiteral("pluginUnavailable");
        case -32052: return QStringLiteral("pluginSetup");
        case -32020: return QStringLiteral("dropped");
        case -32030: case -32001: case -32002: return QStringLiteral("network");
        default: return QStringLiteral("other");
        }
    }

    void setTrack(const Track& t, bool namesOnly = false) {
        track_ = t;
        if (live_ && t.id == liveId_) { track_.live = true; track_.duration = 0; }
        namesSwapping_ = namesOnly;
        emit trackChanged();
        namesSwapping_ = false;
    }
    void setLive(bool on, double window = 0, double behind = 0) {
        if (on == live_ && window == liveWindow_ && behind == liveBehind_) return;
        live_ = on; liveWindow_ = on ? window : 0; liveBehind_ = on ? behind : 0;
        liveId_ = on ? track_.id : QString();
        emit liveChanged();
        if (!on) setLiveBuffering(false);
    }
    void setLiveBuffering(bool on) {
        if (on == liveBuffering_) return;
        liveBuffering_ = on;
        emit liveBufferingChanged();
    }
    void setStreamTitle(const QString& t) {
        if (t == streamTitle_) return;
        streamTitle_ = t;
        emit streamTitleChanged();
        emit trackChanged();
    }
    void setTrackInfo(const QVariantMap& i) { trackInfo_ = i; emit trackInfoChanged(); }
    void setIsPlaying(bool v) { if (v != isPlaying_) { isPlaying_ = v; emit isPlayingChanged(); } }
    void setLoading(bool v) { if (v != loading_) { loading_ = v; emit loadingChanged(); } }
    void setPosition(double v) { position_ = v; emit positionChanged(); }
    void setDuration(double v) { if (v != duration_) { duration_ = v; emit durationChanged(); } }
    void setVolume(double v) { if (v != volume_) { volume_ = v; emit volumeChanged(); } }
    void setBalance(double v) {
        if (!qIsFinite(v)) return;
        const double c = qBound(-1.0, v, 1.0);
        if (!qFuzzyCompare(c, balance_)) { balance_ = c; emit balanceChanged(); }
    }
    void setAutoplay(bool v) { if (v != autoplay_) { autoplay_ = v; emit autoplayChanged(); } }
    void setShuffle(bool v) { if (v != shuffle_) { shuffle_ = v; emit shuffleChanged(); } }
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
    void setFailure(const QString& cause, const QString& reason, const QString& source = QString(),
                    const QString& trackId = QString()) {
        failCause_ = cause; failReason_ = reason; failTrack_ = trackId;
        const bool plugin = !source.isEmpty() && source != QLatin1String("youtube");
        failSource_ = plugin ? source : QStringLiteral("youtube");
        failSourceName_ = plugin ? sourceNames_.value(source, source) : QStringLiteral("YouTube");
        emit failureChanged();
    }
    void clearFailure() {
        if (failCause_.isEmpty()) return;
        failCause_.clear(); failReason_.clear(); failSource_.clear(); failSourceName_.clear(); failTrack_.clear();
        emit failureChanged();
    }
    void setSourceNames(const QHash<QString, QString>& names) { sourceNames_ = names; }
    void setPlayingCopy(const QString& source, const QString& name, const QString& quality) {
        const QString from = !name.isEmpty() ? name
            : source == QLatin1String("downloaded") ? QStringLiteral("Downloaded")
            : source.isEmpty() || source == QLatin1String("youtube") ? QStringLiteral("YouTube")
            : sourceNames_.value(source, source);
        if (from == playingFrom_ && quality == playingQuality_) return;
        playingFrom_ = from; playingQuality_ = quality;
        emit playingCopyChanged();
    }
    void clearPlayingCopy() {
        if (playingFrom_.isEmpty() && playingQuality_.isEmpty()) return;
        playingFrom_.clear(); playingQuality_.clear();
        emit playingCopyChanged();
    }
    void setSignalPath(const QVariantList& rows) {
        if (rows == signalPath_) return;
        signalPath_ = rows;
        emit signalPathChanged();
    }

signals:
    void trackChanged();
    void liveChanged();
    void liveBufferingChanged();
    void streamTitleChanged();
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
    void playingCopyChanged();
    void signalPathChanged();

private:
    Track track_;
    bool namesSwapping_ = false;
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
    QString failCause_, failReason_, failSource_, failSourceName_, failTrack_;
    QString playingFrom_, playingQuality_;
    QVariantList signalPath_;
    bool live_ = false;
    QString liveId_;
    double liveWindow_ = 0, liveBehind_ = 0;
    bool liveBuffering_ = false;
    QString streamTitle_;
    QHash<QString, QString> sourceNames_;
};
