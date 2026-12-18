#pragma once
#include <QObject>
#include <QJsonArray>
#include <QJsonObject>
#include <QMap>
#include <QHash>
#include <functional>
class QDir;

class SidecarService;

class SettingsStore : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool loaded READ loaded NOTIFY loadedChanged)
    Q_PROPERTY(QString dataDir READ dataDir CONSTANT)
    Q_PROPERTY(QString cookieSource READ cookieSource WRITE setCookieSource NOTIFY changed)
    Q_PROPERTY(QString streamCookieSource READ streamCookieSource WRITE setStreamCookieSource NOTIFY changed)
    Q_PROPERTY(QString legacyLogin READ legacyLogin WRITE setLegacyLogin NOTIFY changed)
    Q_PROPERTY(QString downloadPath READ downloadPath NOTIFY changed)
    Q_PROPERTY(int prefetchPercent READ prefetchPercent WRITE setPrefetchPercent NOTIFY changed)
    Q_PROPERTY(double crossfadeSeconds READ crossfadeSeconds WRITE setCrossfadeSeconds NOTIFY changed)
    Q_PROPERTY(bool silenceSkip READ silenceSkip WRITE setSilenceSkip NOTIFY changed)
    Q_PROPERTY(bool sendPlayback READ sendPlayback WRITE setSendPlayback NOTIFY changed)
    Q_PROPERTY(bool sendLikes READ sendLikes WRITE setSendLikes NOTIFY changed)
    Q_PROPERTY(bool history READ history WRITE setHistory NOTIFY changed)
    Q_PROPERTY(bool discordStatus READ discordStatus WRITE setDiscordStatus NOTIFY changed)
    Q_PROPERTY(bool hideUnplayable READ hideUnplayable WRITE setHideUnplayable NOTIFY changed)
    Q_PROPERTY(QString playFrom READ playFrom WRITE setPlayFrom NOTIFY changed)
    Q_PROPERTY(QString videoRanking READ videoRanking WRITE setVideoRanking NOTIFY changed)
    Q_PROPERTY(QString videoExtras READ videoExtras WRITE setVideoExtras NOTIFY changed)
    Q_PROPERTY(QString videoLong READ videoLong WRITE setVideoLong NOTIFY changed)
    Q_PROPERTY(QString videoArtwork READ videoArtwork WRITE setVideoArtwork NOTIFY changed)
    Q_PROPERTY(QString namesReach READ namesReach WRITE setNamesReach NOTIFY changed)
    Q_PROPERTY(QString merge READ merge WRITE setMerge NOTIFY changed)
    Q_PROPERTY(QString matchBySound READ matchBySound WRITE setMatchBySound NOTIFY changed)
    Q_PROPERTY(bool groupInSearch READ groupInSearch WRITE setGroupInSearch NOTIFY changed)
    Q_PROPERTY(QString subscribeMode READ subscribeMode WRITE setSubscribeMode NOTIFY changed)
    Q_PROPERTY(QString homeSource READ homeSource WRITE setHomeSource NOTIFY changed)
    Q_PROPERTY(QString home READ home WRITE setHome NOTIFY changed)
    Q_PROPERTY(QString homeLayout READ homeLayout WRITE setHomeLayout NOTIFY changed)
    Q_PROPERTY(QString proxy READ proxy WRITE setProxy NOTIFY changed)
    Q_PROPERTY(QString proxyUrl READ proxyUrl WRITE setProxyUrl NOTIFY changed)
    Q_PROPERTY(QString suggestionsMode READ suggestionsMode WRITE setSuggestionsMode NOTIFY changed)
    Q_PROPERTY(QString stationsMode READ stationsMode WRITE setStationsMode NOTIFY changed)
    Q_PROPERTY(QString cookieProfile READ cookieProfile WRITE setCookieProfile NOTIFY changed)
    Q_PROPERTY(QString browser READ browser WRITE setBrowser NOTIFY changed)
    Q_PROPERTY(QVariantMap browserAccess READ browserAccess NOTIFY changed)
    Q_PROPERTY(QString metadataAutoEnrich READ metadataAutoEnrich WRITE setMetadataAutoEnrich NOTIFY changed)
    Q_PROPERTY(bool tagYoutubeMusic READ tagYoutubeMusic WRITE setTagYoutubeMusic NOTIFY changed)
    Q_PROPERTY(bool tagMusicBrainz READ tagMusicBrainz WRITE setTagMusicBrainz NOTIFY changed)
    Q_PROPERTY(bool tagDeezer READ tagDeezer WRITE setTagDeezer NOTIFY changed)
    Q_PROPERTY(QString ytdlpChannel READ ytdlpChannel WRITE setYtdlpChannel NOTIFY changed)
    Q_PROPERTY(bool lyricsAutoCaptions READ lyricsAutoCaptions WRITE setLyricsAutoCaptions NOTIFY changed)
    Q_PROPERTY(QString language READ language WRITE setLanguage NOTIFY changed)
    Q_PROPERTY(QString region READ region WRITE setRegion NOTIFY changed)

public:
    void apply(const QJsonObject& fresh);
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
    QString legacyLogin() const { return s_["legacyLogin"].toString(); }
    QString downloadPath() const { return s_["downloadPath"].toString(); }
    int prefetchPercent() const { return s_["prefetchPercent"].toInt(50); }
    double crossfadeSeconds() const { return s_["crossfadeSeconds"].toDouble(); }
    bool silenceSkip() const { return s_["silenceSkip"].toBool(); }
    bool sendPlayback() const { return s_["sendPlayback"].toBool(true); }
    bool sendLikes() const { const QJsonValue v = s_["sendLikes"]; return !v.isBool() || v.toBool(); }
    bool history() const { const QJsonValue v = s_["history"]; return !v.isBool() || v.toBool(); }
    bool discordStatus() const { return s_["discordStatus"].toBool(false); }
    QString subscribeMode() const { return s_.value("subscribeMode").toString(QStringLiteral("ask")); }
    QString homeSource() const { return s_["homeSource"].toString(); }
    QString home() const {
        const QString v = s_["home"].toString();
        return v.isEmpty() ? QStringLiteral("youtube") : v;
    }
    void setHome(const QString& v) { patch({{"home", v}}); }
    QString homeLayout() const {
        return s_["homeLayout"].toString() == QLatin1String("grouped") ? QStringLiteral("grouped") : QStringLiteral("turns");
    }
    void setHomeLayout(const QString& v) { patch({{"homeLayout", v}}); }
    QString proxy() const {
        const QString v = s_["proxy"].toString();
        return v == QLatin1String("none") || v == QLatin1String("custom") ? v : QStringLiteral("system");
    }
    void setProxy(const QString& v) { patch({{"proxy", v}}); }
    QString proxyUrl() const { return s_["proxyUrl"].toString(); }
    void setProxyUrl(const QString& v) { patch({{"proxyUrl", v.trimmed()}}); }
    static QString modeOf(const QJsonValue& v) {
        const QString m = v.toString();
        return m == QLatin1String("order") || m == QLatin1String("unified") ? m : QStringLiteral("follow");
    }
    QString suggestionsMode() const { return modeOf(s_["suggestionsMode"]); }
    void setSuggestionsMode(const QString& v) { patch({{"suggestionsMode", v}}); }
    QString stationsMode() const { return modeOf(s_["stationsMode"]); }
    void setStationsMode(const QString& v) { patch({{"stationsMode", v}}); }
    QString cookieProfile() const { return s_["cookieProfile"].toString(); }
    QString browser() const { return s_["browser"].toString(); }
    QVariantMap browserAccess() const { return s_["browserAccess"].toObject().toVariantMap(); }
    Q_INVOKABLE bool browserAllowed(const QString& b) const { return s_["browserAccess"].toObject().value(b.toLower()).toBool(); }
    Q_INVOKABLE void setBrowserAllowed(const QString& b, bool on) {
        QJsonObject m = s_["browserAccess"].toObject();
        m[b.toLower()] = on;
        patch({{"browserAccess", m}});
    }
    Q_INVOKABLE QVariant sourcesFor(const QString& list) const {
        const QJsonValue v = s_["sources"].toObject().value(list);
        return v.isArray() ? v.toVariant() : QVariant();
    }
    Q_INVOKABLE void setSourcesFor(const QString& list, const QStringList& ids) {
        if (list != QLatin1String("suggestions") && list != QLatin1String("stations")
            && list != QLatin1String("search") && list != QLatin1String("home")) return;
        QJsonObject m = s_["sources"].toObject();
        m[list] = QJsonArray::fromStringList(ids);
        patch({{"sources", m}});
    }
    QString metadataAutoEnrich() const { return s_["metadataAutoEnrich"].toString(); }
    bool tagYoutubeMusic() const { return s_["tagYoutubeMusic"].toBool(true); }
    bool tagMusicBrainz() const { return s_["tagMusicBrainz"].toBool(true); }
    bool tagDeezer() const { return s_["tagDeezer"].toBool(true); }
    QString language() const { return s_["language"].toString(); }
    QString region() const { return s_["region"].toString(); }
    QString ytdlpChannel() const {
        const QString v = s_["ytdlpChannel"].toString();
        return v.isEmpty() ? QStringLiteral("stable") : v;
    }

    void setCookieSource(const QString& v) { patch({{"cookieSource", v}}); }
    void setStreamCookieSource(const QString& v) { patch({{"streamCookieSource", v}}); }
    void setLegacyLogin(const QString& v) { patch({{"legacyLogin", v}}); }
    void setCrossfadeSeconds(double v) { patch({{"crossfadeSeconds", v}}); }
    void setSilenceSkip(bool v) { patch({{"silenceSkip", v}}); }
    void setPrefetchPercent(int v) { patch({{"prefetchPercent", v}}); }
    void setSendPlayback(bool v) { patch({{"sendPlayback", v}}); }
    void setSendLikes(bool v) { patch({{"sendLikes", v}}); }
    void setHistory(bool v) { patch({{"history", v}}); }
    void setDiscordStatus(bool v) { patch({{"discordStatus", v}}); }
    void setSubscribeMode(const QString& v) { patch({{"subscribeMode", v}}); }
    void setHomeSource(const QString& v) { patch({{"homeSource", v}}); }
    void setCookieProfile(const QString& v) { patch({{"cookieProfile", v}}); }
    void setBrowser(const QString& v) { patch({{"browser", v}}); }
    void setMetadataAutoEnrich(const QString& v) { patch({{"metadataAutoEnrich", v}}); }
    void setTagYoutubeMusic(bool v) { patch({{"tagYoutubeMusic", v}}); }
    void setTagMusicBrainz(bool v) { patch({{"tagMusicBrainz", v}}); }
    void setTagDeezer(bool v) { patch({{"tagDeezer", v}}); }
    void setYtdlpChannel(const QString& v) { patch({{"ytdlpChannel", v}}); }
    bool hideUnplayable() const { return s_["hideUnplayable"].toBool(true); }
    void setHideUnplayable(bool v) { patch({{"hideUnplayable", v}}); }
    QString playFrom() const {
        return s_["playFrom"].toString() == QLatin1String("auto") ? QStringLiteral("auto") : QStringLiteral("order");
    }
    void setPlayFrom(const QString& v) { patch({{"playFrom", v}}); }
    QString merge() const {
        const QString m = s_["merge"].toString();
        return m == QLatin1String("exact") || m == QLatin1String("off") ? m : QStringLiteral("likely");
    }
    void setMerge(const QString& v) { patch({{"merge", v}}); }
    QString matchBySound() const {
        return s_["matchBySound"].toString() == QLatin1String("always") ? QStringLiteral("always") : QStringLiteral("played");
    }
    void setMatchBySound(const QString& v) { patch({{"matchBySound", v}}); }
    bool groupInSearch() const { return s_["groupInSearch"].toBool(true); }
    void setGroupInSearch(bool v) { patch({{"groupInSearch", v}}); }
    Q_INVOKABLE QVariant playOrder() const {
        const QJsonValue v = s_["playOrder"];
        return v.isArray() ? v.toVariant() : QVariant();
    }
    Q_INVOKABLE void setPlayOrder(const QStringList& ids) { patch({{"playOrder", QJsonArray::fromStringList(ids)}}); }
    QString videoRanking() const {
        return s_["videoRanking"].toString() == QLatin1String("auto") ? QStringLiteral("auto") : QStringLiteral("order");
    }
    void setVideoRanking(const QString& v) { patch({{"videoRanking", v}}); }
    QString videoExtras() const {
        return s_["videoExtras"].toString() == QLatin1String("play") ? QStringLiteral("play") : QStringLiteral("skip");
    }
    void setVideoExtras(const QString& v) { patch({{"videoExtras", v}}); }
    QString videoLong() const {
        return s_["videoLong"].toString() == QLatin1String("map") ? QStringLiteral("map") : QStringLiteral("skip");
    }
    void setVideoLong(const QString& v) { patch({{"videoLong", v}}); }
    QString videoArtwork() const {
        return s_["videoArtwork"].toString() == QLatin1String("keep") ? QStringLiteral("keep") : QStringLiteral("replace");
    }
    void setVideoArtwork(const QString& v) { patch({{"videoArtwork", v}}); }
    Q_INVOKABLE QVariant videoOrder() const {
        const QJsonValue v = s_["videoOrder"];
        return v.isArray() ? v.toVariant() : QVariant();
    }
    Q_INVOKABLE void setVideoOrder(const QStringList& ids) { patch({{"videoOrder", QJsonArray::fromStringList(ids)}}); }
    Q_INVOKABLE QVariant names() const;
    Q_INVOKABLE void setNames(const QStringList& list);
    QString namesReach() const {
        const QString r = s_["namesReach"].toString();
        if (r == QLatin1String("library")) return s_["namesReachPicked"].toBool() ? r : QStringLiteral("generated");
        return r == QLatin1String("fetched") ? r : QStringLiteral("generated");
    }
    void setNamesReach(const QString& v) { patch({{"namesReach", v}, {"namesReachPicked", true}}); }
    bool lyricsAutoCaptions() const { return s_["lyricsAutoCaptions"].toBool(); }
    void setLyricsAutoCaptions(bool v) { patch({{"lyricsAutoCaptions", v}}); }
    void setLanguage(const QString& v) { patch({{"language", v}}); }
    void setRegion(const QString& v) { patch({{"region", v}}); }

    Q_INVOKABLE QVariant uiGet(const QString& key, const QVariant& fallback = {}) const;
    Q_INVOKABLE void uiSet(const QString& key, const QVariant& value);
    Q_INVOKABLE void uiSetMany(const QVariantMap& values);
    Q_INVOKABLE void uiApply(const QVariantMap& values, const QStringList& remove);
    bool uiHas(const QString& key) const;
    QVariantMap uiAll() const { return s_["ui"].toObject().toVariantMap(); }

    Q_INVOKABLE void refresh();
    Q_INVOKABLE QVariantMap writeReport(const QString& kind, const QVariantMap& details) const;
    static const char* const kReportIssueUrl;
    static void writeReportReadme(const QDir& dir);
    bool loadLocal();

signals:
    void loadedChanged();
    void changed();

private:
    void patch(const QJsonObject& p, const QStringList& holdUi = {}, const QStringList& removeUi = {},
               const QStringList& holdTop = {});
    QMap<QString, QJsonValue> pendingUi_;
    QHash<QString, quint64> pendingSeq_;
    QMap<QString, QJsonValue> pendingTop_;
    QHash<QString, quint64> pendingTopSeq_;
    quint64 writeSeq_ = 0;

    SidecarService* sidecar_;
    PatchTransport patchTransport_;
    QJsonObject s_;
    bool loaded_ = false;
};
