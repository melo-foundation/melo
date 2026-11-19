#pragma once
#include <QString>
#include <QJsonArray>
#include <QJsonObject>
#include <QStringList>

#include <QMetaType>

// Value type for a playable track; the shape PlayerState, the queue and
// suggestions share ({id,title,channel,duration,thumbnail}).
struct Track {
    Q_GADGET
    Q_PROPERTY(QString id MEMBER id)
    Q_PROPERTY(QString title MEMBER title)
    Q_PROPERTY(QString channel MEMBER channel)
    Q_PROPERTY(double duration MEMBER duration)
    Q_PROPERTY(QString thumbnail MEMBER thumbnail)
    Q_PROPERTY(QString source MEMBER source)   // "" | "youtube" | plugin source id
    Q_PROPERTY(QString youtubeId MEMBER youtubeId)   // an imported file's linked video
    Q_PROPERTY(QString channelId MEMBER channelId)   // the uploader's UC…, or the first artist's
    Q_PROPERTY(QStringList artists MEMBER artists)
    Q_PROPERTY(QStringList artistIds MEMBER artistIds)   // one per artist
public:
    QString id;         // videoId (or local: prefixed id for imported files)
    QString title;
    QString channel;
    double duration = 0;
    QString thumbnail;
    QString source;
    QString youtubeId;  // local imports only: the video its plays report as
    QString channelId;
    QStringList artists;
    QStringList artistIds;

    bool isValid() const { return !id.isEmpty(); }

    static Track fromJson(const QJsonObject& o) {
        Track t;
        t.id = o["id"].toString();
        t.title = o["title"].toString();
        t.channel = o["channel"].toString();
        t.duration = o["duration"].toDouble();
        t.thumbnail = o["thumbnail"].toString();
        t.source = o.value("source").toString();
        t.youtubeId = o.value("youtubeId").toString();
        t.channelId = o.value("channelId").toString();
        // a list, or one string with a name a line as the QML list models hold it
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
        t.artistIds = list("artistIds");
        t.artists = list("artists");
        // names without their ids open nothing
        if (t.artists.size() != t.artistIds.size()) t.artists.clear();
        if (t.artists.isEmpty()) t.artistIds.clear();
        return t;
    }
    QJsonObject toJson() const {
        QJsonObject o{{"id", id}, {"title", title}, {"channel", channel},
                      {"duration", duration}, {"thumbnail", thumbnail}};
        if (!source.isEmpty()) o["source"] = source;
        if (!youtubeId.isEmpty()) o["youtubeId"] = youtubeId;
        if (!channelId.isEmpty()) o["channelId"] = channelId;
        if (!artistIds.isEmpty()) {
            o["artistIds"] = QJsonArray::fromStringList(artistIds);
            o["artists"] = QJsonArray::fromStringList(artists);
        }
        return o;
    }
    bool operator==(const Track& o) const { return id == o.id; }
};
Q_DECLARE_METATYPE(Track)
