#pragma once
#include <QString>
#include <QRegularExpression>
#include <QUrl>
#include <QJsonArray>
#include <QJsonObject>
#include <QStringList>

#include <QMetaType>

inline QString sharedPage(const QString& page, bool privateLink) {
    if (privateLink || page.isEmpty()) return {};
    QUrl u(page, QUrl::StrictMode);
    if (!u.isValid() || (u.scheme() != QLatin1String("https") && u.scheme() != QLatin1String("http"))) return {};
    QString host = u.host().toLower();
    if (host.endsWith(QLatin1Char('.'))) host.chop(1);
    if (host == QLatin1String("soundcloud.com") || host.endsWith(QLatin1String(".soundcloud.com"))) {
        static const QRegularExpression secret(QStringLiteral("^s-[A-Za-z0-9_-]+$"));
        const QStringList parts = u.path().split(QLatin1Char('/'), Qt::SkipEmptyParts);
        for (qsizetype i = 2; i < parts.size(); ++i)
            if (secret.match(parts[i]).hasMatch()) return {};
    }
    u.setUserInfo(QString());
    u.setQuery(QString());
    u.setFragment(QString());
    return u.toString(QUrl::FullyEncoded);
}

struct Track {
    Q_GADGET
    Q_PROPERTY(QString id MEMBER id)
    Q_PROPERTY(QString title MEMBER title)
    Q_PROPERTY(QString channel MEMBER channel)
    Q_PROPERTY(double duration MEMBER duration)
    Q_PROPERTY(QString thumbnail MEMBER thumbnail)
    Q_PROPERTY(QString source MEMBER source)
    Q_PROPERTY(QString pageUrl MEMBER pageUrl)
    Q_PROPERTY(bool privateLink MEMBER privateLink)
    Q_PROPERTY(QString youtubeId MEMBER youtubeId)
    Q_PROPERTY(QString channelId MEMBER channelId)
    Q_PROPERTY(QStringList artists MEMBER artists)
    Q_PROPERTY(QStringList artistIds MEMBER artistIds)
    Q_PROPERTY(QString songId MEMBER songId)
    Q_PROPERTY(QStringList songSources MEMBER songSources)
    Q_PROPERTY(QString songVideoId MEMBER songVideoId)
    Q_PROPERTY(bool playable MEMBER playable)
    Q_PROPERTY(QString albumKey MEMBER albumKey)
    Q_PROPERTY(int albumIndex MEMBER albumIndex)
    Q_PROPERTY(QString shownTitle MEMBER shownTitle)
    Q_PROPERTY(QString shownArtist MEMBER shownArtist)
    Q_PROPERTY(bool live MEMBER live)
public:
    QString id;
    QString title;
    QString channel;
    double duration = 0;
    QString thumbnail;
    QString source;
    QString pageUrl;
    bool privateLink = false;
    QString youtubeId;
    QString channelId;
    QStringList artists;
    QStringList artistIds;
    QString songId;
    QStringList songSources;
    QString songVideoId;
    bool songFile = false;
    bool playable = true;
    QString albumKey;
    int albumIndex = -1;
    QString shownTitle;
    QString shownArtist;
    bool live = false;

    bool isValid() const { return !id.isEmpty(); }
    QString titleShown() const { return shownTitle.isEmpty() ? title : shownTitle; }
    QString artistShown() const { return shownArtist.isEmpty() ? channel : shownArtist; }

    static Track fromJson(const QJsonObject& o) {
        Track t;
        t.id = o["id"].toString();
        t.title = o["title"].toString();
        t.channel = o["channel"].toString();
        t.duration = o["duration"].toDouble();
        t.thumbnail = o["thumbnail"].toString();
        t.source = o.value("source").toString();
        t.pageUrl = o.value("pageUrl").toString();
        t.privateLink = o.value("privateLink").toBool(false);
        t.youtubeId = o.value("youtubeId").toString();
        t.channelId = o.value("channelId").toString();
        t.songId = o.value("songId").toString();
        t.playable = o.value("playable").toBool(true);
        t.albumKey = o.value("albumKey").toString();
        t.albumIndex = o.value("albumIndex").toInt(-1);
        t.shownTitle = o.value("shownTitle").toString();
        t.shownArtist = o.value("shownArtist").toString();
        t.live = o.value("live").toBool(false);
        if (t.live) t.duration = 0;
        const auto list = [&o](const char* key) {
            const QJsonValue v = o.value(QLatin1String(key));
            if (v.isArray()) {
                QStringList out;
                for (const auto& x : v.toArray()) out << x.toString();
                return out;
            }
            const QString s = v.toString();
            return s.isEmpty() ? QStringList() : s.split(QLatin1Char('\n'));
        };
        t.songSources = list("songSources");
        t.songVideoId = o.value("songVideoId").toString();
        t.songFile = o.value("songFile").toBool(false);
        t.artistIds = list("artistIds");
        t.artists = list("artists");
        if (t.artists.size() != t.artistIds.size()) t.artists.clear();
        if (t.artists.isEmpty()) t.artistIds.clear();
        return t;
    }
    QJsonObject toJson() const {
        QJsonObject o{{"id", id}, {"title", title}, {"channel", channel},
                      {"duration", duration}, {"thumbnail", thumbnail}};
        if (!source.isEmpty()) o["source"] = source;
        if (!pageUrl.isEmpty()) o["pageUrl"] = pageUrl;
        if (privateLink) o["privateLink"] = true;
        if (!youtubeId.isEmpty()) o["youtubeId"] = youtubeId;
        if (!channelId.isEmpty()) o["channelId"] = channelId;
        if (!songId.isEmpty()) o["songId"] = songId;
        if (!songSources.isEmpty()) o["songSources"] = QJsonArray::fromStringList(songSources);
        if (!songVideoId.isEmpty()) o["songVideoId"] = songVideoId;
        if (songFile) o["songFile"] = true;
        if (!playable) o["playable"] = false;
        if (!albumKey.isEmpty()) o["albumKey"] = albumKey;
        if (albumIndex >= 0) o["albumIndex"] = albumIndex;
        if (!shownTitle.isEmpty()) o["shownTitle"] = shownTitle;
        if (!shownArtist.isEmpty()) o["shownArtist"] = shownArtist;
        if (live) o["live"] = true;
        if (!artistIds.isEmpty()) {
            o["artistIds"] = QJsonArray::fromStringList(artistIds);
            o["artists"] = QJsonArray::fromStringList(artists);
        }
        return o;
    }
    bool operator==(const Track& o) const {
        return (!songId.isEmpty() && songId == o.songId) || id == o.id;
    }
};
Q_DECLARE_METATYPE(Track)
