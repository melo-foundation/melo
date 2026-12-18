#include <QtTest>
#include "QueueModel.h"
#include "SuggestionsModel.h"
#include "Track.h"

class TstTrack : public QObject {
    Q_OBJECT
    static Track copy(const char* id, const char* songId = "") {
        Track t;
        t.id = QString::fromLatin1(id);
        t.songId = QString::fromLatin1(songId);
        return t;
    }

private slots:
    void liveRoundTrips() {
        const Track t = Track::fromJson({{"id", "rb:1"}, {"title", "Jazz FM"}, {"duration", 30.0}, {"live", true}});
        QVERIFY(t.live);
        QCOMPARE(t.duration, 0.0);
        QCOMPARE(t.toJson()["live"].toBool(), true);
        QVERIFY(!Track::fromJson({{"id", "a"}}).toJson().contains("live"));
    }
    void jsonKeepsTheSongId() {
        const Track t = Track::fromJson(QJsonObject{{"id", "yt1"}, {"songId", "song-7"}});
        QCOMPARE(t.songId, QStringLiteral("song-7"));
        QCOMPARE(t.toJson().value("songId").toString(), QStringLiteral("song-7"));
        QCOMPARE(Track::fromJson(t.toJson()).songId, QStringLiteral("song-7"));
        QVERIFY(!Track::fromJson(QJsonObject{{"id", "yt1"}}).toJson().contains("songId"));
    }

    void songSourcesAndVideoIdRoundTrip() {
        const Track t = Track::fromJson(QJsonObject{{"id", "sc:42"}, {"source", "soundcloud"},
                                                    {"songSources", QJsonArray{"soundcloud", "youtube"}},
                                                    {"songVideoId", "dQw4w9WgXcQ"}});
        QCOMPARE(t.songSources, QStringList({"soundcloud", "youtube"}));
        QCOMPARE(t.songVideoId, QStringLiteral("dQw4w9WgXcQ"));
        const Track back = Track::fromJson(t.toJson());
        QCOMPARE(back.songSources, t.songSources);
        QCOMPARE(back.songVideoId, t.songVideoId);
        const QJsonObject bare = Track::fromJson(QJsonObject{{"id", "yt1"}}).toJson();
        QVERIFY(!bare.contains("songSources"));
        QVERIFY(!bare.contains("songVideoId"));
    }

    void shownNamesRoundTrip() {
        const Track t = Track::fromJson(QJsonObject{{"id", "v1"}, {"title", "Histrionic"}, {"channel", "Kikuo"},
                                                    {"shownTitle", QString::fromUtf8("舞台性ナニカ")},
                                                    {"shownArtist", QString::fromUtf8("きくお")}});
        const Track back = Track::fromJson(t.toJson());
        QCOMPARE(back.title, QStringLiteral("Histrionic"));
        QCOMPARE(back.channel, QStringLiteral("Kikuo"));
        QCOMPARE(back.shownTitle, QString::fromUtf8("舞台性ナニカ"));
        QCOMPARE(back.shownArtist, QString::fromUtf8("きくお"));
        const QJsonObject bare = Track::fromJson(QJsonObject{{"id", "v2"}}).toJson();
        QVERIFY(!bare.contains("shownTitle"));
        QVERIFY(!bare.contains("shownArtist"));
        const QMetaObject& mo = Track::staticMetaObject;
        QCOMPARE(mo.property(mo.indexOfProperty("shownTitle")).readOnGadget(&t).toString(), t.shownTitle);
        QueueModel q;
        q.setQueue({t}, 0);
        QCOMPARE(q.data(q.index(0), q.roleNames().key("title")).toString(), QStringLiteral("Histrionic"));
        QCOMPARE(q.data(q.index(0), q.roleNames().key("shownTitle", -1)).toString(), t.shownTitle);
        QCOMPARE(q.data(q.index(0), q.roleNames().key("shownArtist", -1)).toString(), t.shownArtist);
        QCOMPARE(Track::fromJson(q.at(0).toJson()).shownTitle, t.shownTitle);
        SuggestionsModel s;
        s.set({t}, Track{});
        QCOMPARE(s.data(s.index(0), s.roleNames().key("shownTitle", -1)).toString(), t.shownTitle);
        QCOMPARE(s.data(s.index(0), s.roleNames().key("shownArtist", -1)).toString(), t.shownArtist);
    }

    void privateLinkRoundTrip() {
        const Track t = Track::fromJson(QJsonObject{{"id", "sc:42"}, {"source", "soundcloud"}, {"privateLink", true}});
        QVERIFY(t.privateLink);
        QCOMPARE(t.toJson().value("privateLink").toBool(), true);
        QVERIFY(Track::fromJson(t.toJson()).privateLink);
        QVERIFY(!Track::fromJson(QJsonObject{{"id", "yt1"}}).toJson().contains("privateLink"));
    }

    void twoCopiesOfOneSongAreEqual() {
        QVERIFY(copy("yt1", "song-7") == copy("sc:42", "song-7"));
        QVERIFY(!(copy("yt1", "song-7") == copy("sc:42", "song-8")));
    }

    void aTrackWithoutASongComparesById() {
        QVERIFY(copy("yt1") == copy("yt1"));
        QVERIFY(!(copy("yt1") == copy("yt2")));
        QVERIFY(!(copy("yt1") == copy("sc:42")));
        QVERIFY(copy("yt1", "song-7") == copy("yt1"));
        QVERIFY(copy("yt1", "song-7") == copy("yt1", "song-8"));
    }

    void theGadgetAndTheQueueRowCarryTheSongId() {
        const Track t = copy("yt1", "song-7");
        const QMetaObject& mo = Track::staticMetaObject;
        const int p = mo.indexOfProperty("songId");
        QVERIFY(p >= 0);
        QCOMPARE(mo.property(p).readOnGadget(&t).toString(), QStringLiteral("song-7"));

        QueueModel q;
        q.setQueue({t}, 0);
        const int role = q.roleNames().key("songId", -1);
        QVERIFY(role >= 0);
        QCOMPARE(q.data(q.index(0), role).toString(), QStringLiteral("song-7"));
    }
};

QTEST_MAIN(TstTrack)
#include "tst_track.moc"
