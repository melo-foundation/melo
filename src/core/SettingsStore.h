#pragma once
#include <QObject>
#include <QJsonObject>
#include <QMap>
#include <QHash>
#include <functional>
#include "../plugins/PluginJsGuard.h"
class QDir;

class SidecarService;

// Typed mirror of the sidecar's v2 settings. Loaded once on sidecar-ready;
// set() patches via RPC and updates local state on reply. UI-only keys live
// in the opaque `ui` object (uiGet/uiSet) owned by the Qt side.
class SettingsStore : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool loaded READ loaded NOTIFY loadedChanged)
    // same path SidecarService::initialize() sends as "dataDir"
    // (meloConfigDir() in paths.h)
    Q_PROPERTY(QString dataDir READ dataDir CONSTANT)
    Q_PROPERTY(QString cookieSource READ cookieSource WRITE setCookieSource NOTIFY changed)
    // "same" | "browser": whose cookies resolve streams
    Q_PROPERTY(QString streamCookieSource READ streamCookieSource WRITE setStreamCookieSource NOTIFY changed)
    Q_PROPERTY(QString downloadPath READ downloadPath NOTIFY changed)
    Q_PROPERTY(int prefetchPercent READ prefetchPercent WRITE setPrefetchPercent NOTIFY changed)
    Q_PROPERTY(double crossfadeSeconds READ crossfadeSeconds WRITE setCrossfadeSeconds NOTIFY changed)
    Q_PROPERTY(bool silenceSkip READ silenceSkip WRITE setSilenceSkip NOTIFY changed)
    Q_PROPERTY(bool sendPlayback READ sendPlayback WRITE setSendPlayback NOTIFY changed)
    Q_PROPERTY(bool discordStatus READ discordStatus WRITE setDiscordStatus NOTIFY changed)
    // a signed-in browser's Subscribe: "ask" | "youtube" | "melo"
    Q_PROPERTY(QString subscribeMode READ subscribeMode WRITE setSubscribeMode NOTIFY changed)
    Q_PROPERTY(QString homeSource READ homeSource WRITE setHomeSource NOTIFY changed)
    Q_PROPERTY(QString cookieProfile READ cookieProfile WRITE setCookieProfile NOTIFY changed)
    Q_PROPERTY(QString browser READ browser WRITE setBrowser NOTIFY changed)
    // browsers melo may read, by yt-dlp name: { firefox: true, ... }
    Q_PROPERTY(QVariantMap browserAccess READ browserAccess NOTIFY changed)
    Q_PROPERTY(QString lastfmApiKey READ lastfmApiKey WRITE setLastfmApiKey NOTIFY changed)
    Q_PROPERTY(QString metadataAutoEnrich READ metadataAutoEnrich WRITE setMetadataAutoEnrich NOTIFY changed)
    // which services tagging may contact; on unless switched off
    Q_PROPERTY(bool tagYoutubeMusic READ tagYoutubeMusic WRITE setTagYoutubeMusic NOTIFY changed)
    Q_PROPERTY(bool tagLastfm READ tagLastfm WRITE setTagLastfm NOTIFY changed)
    Q_PROPERTY(bool tagMusicBrainz READ tagMusicBrainz WRITE setTagMusicBrainz NOTIFY changed)
    Q_PROPERTY(bool tagDeezer READ tagDeezer WRITE setTagDeezer NOTIFY changed)
    Q_PROPERTY(QString ytdlpChannel READ ytdlpChannel WRITE setYtdlpChannel NOTIFY changed)
    Q_PROPERTY(bool lyricsAutoCaptions READ lyricsAutoCaptions WRITE setLyricsAutoCaptions NOTIFY changed)
    Q_PROPERTY(QString language READ language WRITE setLanguage NOTIFY changed)
    Q_PROPERTY(QString region READ region WRITE setRegion NOTIFY changed)

public:
    // Takes a sidecar snapshot as the truth, with writes still in flight put
    // back on top. Public so a test can hand one in.
    void apply(const QJsonObject& fresh);
    // Test hook: when set, replaces sidecar_->call("settings/set", ...) so tests
    // can inspect outgoing patches and deliver simulated async replies.
    using PatchTransport = std::function<void(const QJsonObject& patch, const QStringList& removeUi,
                                              std::function<void(const QJsonObject&)> reply,
                                              std::function<void()> fail)>;
    void setPatchTransport(PatchTransport transport) { patchTransport_ = std::move(transport); }
    explicit SettingsStore(SidecarService* sidecar, QObject* parent = nullptr);

    bool loaded() const { return loaded_; }
    QString dataDir() const;
    QString cookieSource() const { return s_["cookieSource"].toString(); }
    QString streamCookieSource() const {
        const QString v = s_["streamCookieSource"].toString();
        return v.isEmpty() ? QStringLiteral("same") : v;
    }
    QString downloadPath() const { return s_["downloadPath"].toString(); }
    int prefetchPercent() const { return s_["prefetchPercent"].toInt(50); }
    double crossfadeSeconds() const { return s_["crossfadeSeconds"].toDouble(); }
    bool silenceSkip() const { return s_["silenceSkip"].toBool(); }
    bool sendPlayback() const { return s_["sendPlayback"].toBool(true); }
    bool discordStatus() const { return s_["discordStatus"].toBool(false); }
    QString subscribeMode() const { return s_.value("subscribeMode").toString(QStringLiteral("ask")); }
    QString homeSource() const { return s_["homeSource"].toString(); }
    QString cookieProfile() const { return s_["cookieProfile"].toString(); }
    QString browser() const { return s_["browser"].toString(); }
    QVariantMap browserAccess() const { return s_["browserAccess"].toObject().toVariantMap(); }
    Q_INVOKABLE bool browserAllowed(const QString& b) const { return s_["browserAccess"].toObject().value(b.toLower()).toBool(); }
    Q_INVOKABLE void setBrowserAllowed(const QString& b, bool on) {
        QJsonObject m = s_["browserAccess"].toObject();
        m[b.toLower()] = on;
        patch({{"browserAccess", m}});
    }
    QString lastfmApiKey() const { return meloPluginJsOnStack() ? QString() : s_["lastfmApiKey"].toString(); }
    QString metadataAutoEnrich() const { return s_["metadataAutoEnrich"].toString(); }
    bool tagYoutubeMusic() const { return s_["tagYoutubeMusic"].toBool(true); }
    bool tagLastfm() const { return s_["tagLastfm"].toBool(false); }
    bool tagMusicBrainz() const { return s_["tagMusicBrainz"].toBool(true); }
    bool tagDeezer() const { return s_["tagDeezer"].toBool(true); }
    QString language() const { return s_["language"].toString(); }   // hl; "" = system
    QString region() const { return s_["region"].toString(); }       // gl; "" = system
    QString ytdlpChannel() const {
        const QString v = s_["ytdlpChannel"].toString();
        return v.isEmpty() ? QStringLiteral("stable") : v;   // pre-existing configs
    }

    void setCookieSource(const QString& v) { patch({{"cookieSource", v}}); }
    void setStreamCookieSource(const QString& v) { patch({{"streamCookieSource", v}}); }
    void setCrossfadeSeconds(double v) { patch({{"crossfadeSeconds", v}}); }
    void setSilenceSkip(bool v) { patch({{"silenceSkip", v}}); }
    void setPrefetchPercent(int v) { patch({{"prefetchPercent", v}}); }
    void setSendPlayback(bool v) { patch({{"sendPlayback", v}}); }
    void setDiscordStatus(bool v) { patch({{"discordStatus", v}}); }
    void setSubscribeMode(const QString& v) { patch({{"subscribeMode", v}}); }
    void setHomeSource(const QString& v) { patch({{"homeSource", v}}); }
    void setCookieProfile(const QString& v) { patch({{"cookieProfile", v}}); }
    void setBrowser(const QString& v) { patch({{"browser", v}}); }
    void setLastfmApiKey(const QString& v) { patch({{"lastfmApiKey", v}}); }
    void setMetadataAutoEnrich(const QString& v) { patch({{"metadataAutoEnrich", v}}); }
    void setTagYoutubeMusic(bool v) { patch({{"tagYoutubeMusic", v}}); }
    void setTagLastfm(bool v) { patch({{"tagLastfm", v}}); }
    void setTagMusicBrainz(bool v) { patch({{"tagMusicBrainz", v}}); }
    void setTagDeezer(bool v) { patch({{"tagDeezer", v}}); }
    void setYtdlpChannel(const QString& v) { patch({{"ytdlpChannel", v}}); }
    bool lyricsAutoCaptions() const { return s_["lyricsAutoCaptions"].toBool(); }
    void setLyricsAutoCaptions(bool v) { patch({{"lyricsAutoCaptions", v}}); }
    void setLanguage(const QString& v) { patch({{"language", v}}); }
    void setRegion(const QString& v) { patch({{"region", v}}); }

    Q_INVOKABLE QVariant uiGet(const QString& key, const QVariant& fallback = {}) const;
    Q_INVOKABLE void uiSet(const QString& key, const QVariant& value);
    Q_INVOKABLE void uiSetMany(const QVariantMap& values);   // single RPC patch
    void uiApply(const QVariantMap& values, const QStringList& remove);
    bool uiHas(const QString& key) const;
    QVariantMap uiAll() const { return s_["ui"].toObject().toVariantMap(); }

    Q_INVOKABLE void refresh();   // settings/get -> replace local mirror
    // An error's details, with versions and OS, to <config>/reports/<kind>-<time>.txt,
    // redacted as the log is, and README.txt beside it; {path, folder, version, system} or empty
    Q_INVOKABLE QVariantMap writeReport(const QString& kind, const QVariantMap& details) const;
    static const char* const kReportIssueUrl;
    static void writeReportReadme(const QDir& dir);
    // The file as saved, read before the sidecar is up, so the first frame
    // has the saved theme, size and layout. The sidecar's reply replaces it.
    // False when there is no file or it will not parse.
    bool loadLocal();

signals:
    void loadedChanged();
    void changed();

private:
    void patch(const QJsonObject& p, const QStringList& holdUi = {}, const QStringList& removeUi = {});
    // UI keys written here and not yet confirmed. Every reply replaces the
    // whole mirror with what the sidecar had when it answered, which may
    // predate a write of ours; these are held on top so an edit does not
    // revert when another round trip comes back.
    QMap<QString, QJsonValue> pendingUi_;   // a map, not a QJsonObject: an object drops an Undefined, which is what a held removal is
    // Which write each held key belongs to, so an older reply cannot release
    // a key a newer write still holds and put its older snapshot over the
    // newer value.
    QHash<QString, quint64> pendingSeq_;
    quint64 writeSeq_ = 0;

    SidecarService* sidecar_;
    PatchTransport patchTransport_;
    QJsonObject s_;
    bool loaded_ = false;
};
