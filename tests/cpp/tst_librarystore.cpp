#include <QDir>
#include <QElapsedTimer>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QtTest>

#include "LibraryStore.h"
#include "Track.h"
#include "SettingsStore.h"
#include "SidecarService.h"

class TstLibraryStore : public QObject {
    Q_OBJECT

    QTemporaryDir dir_;
    SidecarService* sidecar_ = nullptr;
    SettingsStore* settings_ = nullptr;

    static QJsonObject track(const QString& id, const QString& title, const QString& album,
                             double addedAt, bool downloaded = false) {
        QJsonObject md{{"cleanTitle", title}, {"artist", "Artist " + title.left(1)}};
        if (!album.isEmpty()) md["album"] = album;
        return {{"id", id}, {"title", title}, {"channel", "ch"}, {"duration", 200},
                {"thumbnail", "https://example.invalid/" + id + ".jpg"},
                {"downloaded", downloaded}, {"addedAt", addedAt}, {"metadata", md}};
    }
    static QJsonObject playlist(const QString& id, const QStringList& trackIds) {
        return {{"playlistId", id}, {"title", id}, {"thumbnail", ""},
                {"trackIds", QJsonArray::fromStringList(trackIds)}};
    }
    static QJsonObject smallLibrary() {
        return {{"tracks", QJsonArray{
                    track("t1", "Charlie", "Gamma", 1),
                    track("t2", "Alpha", "Beta", 2, true),
                    track("t3", "Bravo", "Alef", 3),
                    track("t4", "Delta", "", 4)}},
                {"playlists", QJsonArray{playlist("p1", {"t3", "gone", "t1"})}}};
    }
    static void useLocalOrder(LibraryStore& s, int* asked = nullptr) {
        s.setQuery([&s, asked](const QString& key, bool asc, const QString& filter,
                               std::function<void(const QStringList&)> done) {
            if (asked) ++*asked;
            QStringList ids;
            for (const auto& v : s.allTracks()) ids << v.toMap()["id"].toString();
            const QString needle = filter.toLower();
            if (!needle.isEmpty())
                ids.removeIf([&](const QString& id) {
                    const QString hay = (s.roleValue(id, 1).toString() + " " + s.roleValue(id, 2).toString()
                                         + " " + s.roleValue(id, 7).toString()).toLower();
                    return !hay.contains(needle);
                });
            const int role = key == "title" ? 1 : key == "channel" ? 2 : key == "duration" ? 3 : 8;
            std::stable_sort(ids.begin(), ids.end(), [&](const QString& a, const QString& b) {
                const QVariant va = s.roleValue(a, role), vb = s.roleValue(b, role);
                const int cmp = role <= 2 ? QString::compare(va.toString(), vb.toString(), Qt::CaseInsensitive)
                                          : (va.toDouble() < vb.toDouble() ? -1 : va.toDouble() > vb.toDouble() ? 1 : 0);
                return asc ? cmp < 0 : cmp > 0;
            });
            done(ids);
        });
    }
    static QJsonObject songLibrary() {
        QJsonObject y1 = track("y1", "One", "", 1), y2 = track("y2", "Two", "", 2), sc = track("sc:1", "One", "", 3);
        y1["songId"] = QStringLiteral("song:y1");
        y2["songId"] = QStringLiteral("song:y2");
        sc["songId"] = QStringLiteral("song:y1");
        sc["source"] = QStringLiteral("soundcloud");
        return {{"rev", 1}, {"tracks", QJsonArray{y1, y2, sc}},
                {"playlists", QJsonArray{playlist("p", {"sc:1", "y2", "y1", "sc:1"})}}};
    }
    static QStringList idsOf(const QVariantList& l) {
        QStringList out;
        for (const auto& v : l) out << v.toMap()["id"].toString();
        return out;
    }
    static QList<QJsonObject> requests(const QString& log, const QString& method) {
        QFile f(log);
        QList<QJsonObject> out;
        if (!f.open(QIODevice::ReadOnly)) return out;
        for (const QByteArray& line : f.readAll().split('\n')) {
            const QJsonObject o = QJsonDocument::fromJson(line).object();
            if (o["m"].toString() == method) out << o["p"].toObject();
        }
        return out;
    }
    static QStringList albumOrder(LibraryStore& s) {
        auto* m = qobject_cast<JsonRowModel*>(s.albums());
        QStringList out;
        for (int i = 0; i < m->count(); ++i) out << m->get(i)["album"].toString();
        return out;
    }

private slots:
    void initTestCase() {
        QVERIFY(dir_.isValid());
        qputenv("MELO_CONFIG_DIR", dir_.path().toLocal8Bit());
        QVERIFY(QDir().mkdir(dir_.filePath("run"), QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner));
        qputenv("XDG_RUNTIME_DIR", dir_.filePath("run").toLocal8Bit());
        sidecar_ = new SidecarService(this);
        settings_ = new SettingsStore(sidecar_, this);
    }

    void setSortRebuildsOnce() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        s.applyLibrary(smallLibrary());
        QSignalSpy resets(s.tracks(), SIGNAL(modelAboutToBeReset()));
        QSignalSpy view(&s, &LibraryStore::viewChanged);

        s.setSort(QStringLiteral("title"), true);

        QCOMPARE(resets.count(), 1);
        QCOMPARE(view.count(), 1);
        QCOMPARE(s.sortKey(), QStringLiteral("title"));
        QCOMPARE(s.sortAsc(), true);
        auto* m = qobject_cast<LibraryTrackModel*>(s.tracks());
        QCOMPARE(m->get(0)["trackId"].toString(), QStringLiteral("t2"));
    }

    void shownTitleWins() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        QJsonObject t = track("t1", "Charlie", "Gamma", 1);
        t["shownTitle"] = QStringLiteral("Shown");
        t["shownArtist"] = QStringLiteral("Someone");
        t["shownAlbum"] = QStringLiteral("Shown LP");
        s.applyLibrary({{"tracks", QJsonArray{t, track("t2", "Alpha", "Beta", 2)}}, {"playlists", QJsonArray{}}});
        QCOMPARE(s.roleValue("t1", 1).toString(), QStringLiteral("Shown"));
        QCOMPARE(s.roleValue("t1", 2).toString(), QStringLiteral("Someone"));
        QCOMPARE(s.roleValue("t1", 7).toString(), QStringLiteral("Shown LP"));
        QCOMPARE(s.roleValue("t2", 1).toString(), QStringLiteral("Alpha"));
        QCOMPARE(s.albumTracks(QStringLiteral("Gamma")).size(), 1);
        auto* albums = qobject_cast<JsonRowModel*>(s.albums());
        QVariantMap gamma;
        for (int i = 0; i < albums->count(); ++i)
            if (albums->get(i)["album"].toString() == QLatin1String("Gamma")) gamma = albums->get(i);
        QCOMPARE(gamma["label"].toString(), QStringLiteral("Shown LP"));
        const QVariantMap p = s.playable(QStringLiteral("t1"));
        QCOMPARE(p["title"].toString(), QStringLiteral("Charlie"));
        QCOMPARE(p["channel"].toString(), QStringLiteral("Artist C"));
        QCOMPARE(p["shownTitle"].toString(), QStringLiteral("Shown"));
        QCOMPARE(p["shownArtist"].toString(), QStringLiteral("Someone"));
        QVERIFY(!s.playable(QStringLiteral("t2")).contains("shownTitle"));
    }

    void aNamesFlipMovesNoRow() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        QJsonArray ts;
        for (int i = 0; i < 1000; ++i) ts.append(track(QStringLiteral("t%1").arg(i), QStringLiteral("T%1").arg(i), "", i));
        s.applyLibrary({{"rev", 1}, {"tracks", ts}, {"playlists", QJsonArray{}}});
        auto* m = qobject_cast<LibraryTrackModel*>(s.tracks());
        QCOMPARE(m->count(), 1000);
        const QStringList before = m->order();
        QJsonArray up, at;
        for (int i = 0; i < 1000; ++i) {
            QJsonObject t = track(QStringLiteral("t%1").arg(i), QStringLiteral("T%1").arg(i), "", i);
            t["shownTitle"] = QStringLiteral("Z%1").arg(999 - i);
            t["shownArtist"] = QStringLiteral("Someone");
            up.append(t);
            at.append(QJsonArray{t["id"], int(before.indexOf(t["id"].toString()))});
        }
        QSignalSpy removed(m, &QAbstractItemModel::rowsRemoved), inserted(m, &QAbstractItemModel::rowsInserted);
        QSignalSpy resets(m, SIGNAL(modelAboutToBeReset()));
        QSignalSpy changed(m, &QAbstractItemModel::dataChanged);
        s.applyDelta({{"rev", 2}, {"tracks", QJsonObject{{"upsert", up}, {"remove", QJsonArray{}}}},
                      {"playlists", QJsonObject{{"upsert", QJsonArray{}}, {"remove", QJsonArray{}}}},
                      {"order", QJsonObject{{"view", "addedAt|0|"}, {"at", at}}}});
        QCOMPARE(removed.count(), 0);
        QCOMPARE(inserted.count(), 0);
        QCOMPARE(resets.count(), 0);
        QCOMPARE(changed.count(), 1000);
        QCOMPARE(m->order(), before);
        QCOMPARE(m->get(0)["title"].toString(), QStringLiteral("Z0"));
    }

    void searchMovesOnlyMovedRows() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        QJsonArray ts;
        const QStringList titles{"Aha", "Bha", "Cha", "Dha", "Echo"};
        for (int i = 0; i < titles.size(); ++i) ts.append(track(QStringLiteral("t%1").arg(i), titles[i], "", i));
        s.applyLibrary({{"rev", 1}, {"tracks", ts}, {"playlists", QJsonArray{}}});
        s.setSort(QStringLiteral("title"), true);
        s.setFilter(QStringLiteral("ha"));
        auto* m = qobject_cast<LibraryTrackModel*>(s.tracks());
        QTRY_COMPARE(m->order(), (QStringList{"t0", "t1", "t2", "t3"}));
        QJsonObject t0 = track("t0", "Aha", "", 0), t1 = track("t1", "Bha", "", 1);
        t0["shownTitle"] = QStringLiteral("Aha two");
        t1["shownTitle"] = QStringLiteral("Zha");
        QSignalSpy removed(m, &QAbstractItemModel::rowsRemoved), inserted(m, &QAbstractItemModel::rowsInserted);
        QSignalSpy resets(m, SIGNAL(modelAboutToBeReset()));
        s.applyDelta({{"rev", 2}, {"tracks", QJsonObject{{"upsert", QJsonArray{t0, t1}}, {"remove", QJsonArray{}}}},
                      {"playlists", QJsonObject{{"upsert", QJsonArray{}}, {"remove", QJsonArray{}}}},
                      {"order", QJsonObject{{"view", "title|1|ha"}, {"at", QJsonArray{QJsonArray{"t0", 0}, QJsonArray{"t1", 3}}}}}});
        QCOMPARE(resets.count(), 0);
        QCOMPARE(removed.count(), 1);
        QCOMPARE(inserted.count(), 1);
        QCOMPARE(m->order(), (QStringList{"t0", "t2", "t3", "t1"}));
        QCOMPARE(m->get(0)["title"].toString(), QStringLiteral("Aha two"));
    }

    void shownWaitsForARead() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        s.applyLibrary(smallLibrary());
        s.refresh();
        s.applyShown(QJsonArray{QJsonObject{{"id", "t1"}, {"shownTitle", "Late"}, {"shownArtist", "L"}, {"shownAlbum", ""}}});
        s.applyLibrary(smallLibrary());
        QCOMPARE(s.roleValue("t1", 1).toString(), QStringLiteral("Late"));
    }

    void shownEventReachesRows() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        s.applyLibrary(smallLibrary());
        emit sidecar_->libraryShown(QJsonObject{{"rows", QJsonArray{QJsonObject{{"id", "t3"}, {"shownTitle", "Heard"},
                                                                                    {"shownArtist", "H"}, {"shownAlbum", ""}}}}});
        QCOMPARE(s.roleValue("t3", 1).toString(), QStringLiteral("Heard"));
    }

    void applyShownKeepsOrder() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        s.applyLibrary(smallLibrary());
        s.setSort(QStringLiteral("title"), true);
        auto* m = qobject_cast<LibraryTrackModel*>(s.tracks());
        const QStringList before = m->order();
        QSignalSpy changed(m, &QAbstractItemModel::dataChanged);
        QSignalSpy resets(m, SIGNAL(modelAboutToBeReset()));
        s.applyShown(QJsonArray{QJsonObject{{"id", "t2"}, {"shownTitle", "Zulu"}, {"shownArtist", "Z"}, {"shownAlbum", "ZZ"}}});
        QCOMPARE(m->order(), before);
        QCOMPARE(resets.count(), 0);
        QCOMPARE(changed.count(), 1);
        QCOMPARE(m->get(0)["title"].toString(), QStringLiteral("Zulu"));
        QCOMPARE(m->get(0)["channel"].toString(), QStringLiteral("Z"));
        QCOMPARE(m->get(0)["album"].toString(), QStringLiteral("ZZ"));
    }

    void setSortSameValueIsNoOp() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        s.applyLibrary(smallLibrary());
        QSignalSpy resets(s.tracks(), SIGNAL(modelAboutToBeReset()));
        QSignalSpy view(&s, &LibraryStore::viewChanged);
        s.setSort(s.sortKey(), s.sortAsc());
        QCOMPARE(resets.count(), 0);
        QCOMPARE(view.count(), 0);
    }

    void sortKeepsAlbumRows() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        s.applyLibrary(smallLibrary());
        QCOMPARE(albumOrder(s), (QStringList{"Alef", "Beta", "Gamma"}));
        QSignalSpy resets(s.albums(), SIGNAL(modelAboutToBeReset()));
        QSignalSpy layouts(s.albums(), SIGNAL(layoutChanged(QList<QPersistentModelIndex>,QAbstractItemModel::LayoutChangeHint)));

        s.setSort(QStringLiteral("title"), true);

        QCOMPARE(resets.count(), 0);
        QCOMPARE(layouts.count(), 1);
        QCOMPARE(layouts.first().at(1).value<QAbstractItemModel::LayoutChangeHint>(),
                 QAbstractItemModel::VerticalSortHint);
        QCOMPARE(albumOrder(s), (QStringList{"Beta", "Alef", "Gamma"}));
    }

    void anAlbumRunIsOneArtistsNumberedTracks() {
        const auto numbered = [](const QString& id, const QString& albumArtist, int disc, int no, double added) {
            QJsonObject t = track(id, "T" + id, "Greatest Hits", added);
            QJsonObject md = t["metadata"].toObject();
            if (!albumArtist.isEmpty()) md["albumArtist"] = albumArtist;
            if (disc) md["discNumber"] = disc;
            if (no) md["trackNumber"] = no;
            t["metadata"] = md;
            return t;
        };
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        s.applyLibrary({{"tracks", QJsonArray{
            numbered("a2", "Queen", 0, 2, 1), numbered("b1", "ABBA", 0, 1, 2), numbered("a1", "Queen", 0, 1, 3),
            numbered("b2", "ABBA", 0, 2, 4), numbered("a4", "Queen", 0, 4, 5),
            numbered("c1", "Cher", 0, 1, 6), numbered("cx", "Cher", 0, 0, 7),
            numbered("p11", "Prince", 1, 1, 8), numbered("p12", "Prince", 1, 2, 9), numbered("p21", "Prince", 2, 1, 10),
            numbered("p32", "Prince", 3, 2, 11)}},
            {"playlists", QJsonArray{}}});
        QStringList got;
        for (const QVariant& v : s.albumTracks("Greatest Hits")) {
            const QVariantMap m = v.toMap();
            got << m["id"].toString() + "@" + m.value("albumKey").toString() + "#" + m.value("albumIndex", -1).toString();
        }
        QCOMPARE(got, (QStringList{"a1@album:Greatest Hits\nQueen#0", "a2@album:Greatest Hits\nQueen#1",
                                   "a4@album:Greatest Hits\nQueen#3", "b1@album:Greatest Hits\nABBA#0",
                                   "b2@album:Greatest Hits\nABBA#1", "c1@#-1", "cx@#-1",
                                   "p11@album:Greatest Hits\nPrince#0", "p12@album:Greatest Hits\nPrince#1",
                                   "p21@album:Greatest Hits\nPrince#2", "p32@album:Greatest Hits\nPrince#4"}));
    }

    void aSavedAlbumPlaylistKeysItsCard() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        QJsonObject pl = playlist("OLAK5uy_ab", {"y1", "yx", "y3"});
        s.applyLibrary({{"tracks", QJsonArray{track("y3", "Come Together", "Abbey Road", 1),
                                              track("y1", "Something", "Abbey Road", 2),
                                              track("z1", "Other", "Let It Be", 3)}},
                        {"playlists", QJsonArray{pl, playlist("p1", {"y3"})}}});
        QStringList got;
        for (const QVariant& v : s.albumTracks("Abbey Road")) {
            const QVariantMap m = v.toMap();
            got << m["id"].toString() + "@" + m.value("albumKey").toString() + "#" + m.value("albumIndex", -1).toString();
        }
        QCOMPARE(got, (QStringList{"y1@ytm:OLAK5uy_ab#0", "y3@ytm:OLAK5uy_ab#2"}));
        QCOMPARE(s.albumTracks("Let It Be").first().toMap().value("albumKey").toString(), QString());
    }

    void aSavedAlbumKeysASongByAnyOfItsTracks() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        s.setOneRowPerSong(true);
        QJsonObject mine = track("local-1", "Something", "Abbey Road", 3), y1 = track("y1", "Something", "Abbey Road", 2);
        mine["songId"] = y1["songId"] = "song:y1";
        s.applyLibrary({{"tracks", QJsonArray{track("y3", "Come Together", "Abbey Road", 1), mine, y1}},
                        {"playlists", QJsonArray{playlist("OLAK5uy_ab", {"y1", "yx", "y3"})}}});
        QStringList got;
        for (const QVariant& v : s.albumTracks("Abbey Road")) {
            const QVariantMap m = v.toMap();
            got << m["id"].toString() + "@" + m.value("albumKey").toString() + "#" + m.value("albumIndex", -1).toString();
        }
        QCOMPARE(got, (QStringList{"local-1@ytm:OLAK5uy_ab#0", "y3@ytm:OLAK5uy_ab#2"}));
    }

    void playlistTracksFollowPlaylistOrder() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        s.applyLibrary(smallLibrary());
        const QVariantList pts = s.playlistTracks(QStringLiteral("p1"));
        QCOMPARE(pts.size(), 2);
        QCOMPARE(pts[0].toMap()["id"].toString(), QStringLiteral("t3"));
        QCOMPARE(pts[1].toMap()["id"].toString(), QStringLiteral("t1"));
        QVERIFY(s.playlistTracks(QStringLiteral("nope")).isEmpty());
    }

    void cardsNameTheirCoversSource() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        const QString cover = QStringLiteral("http://192.168.1.5:4533/rest/getCoverArt?id=al-1&size=600");
        QJsonObject own = track("s1", "Song", "Own", 1);
        own["source"] = "opensubsonic";
        own["thumbnail"] = cover;
        QJsonObject yt = track("y1", "Clip", "Other", 2);
        QJsonObject pl = playlist("p1", {"y1", "s1"});
        pl["thumbnail"] = cover;
        QJsonObject mixed = playlist("p2", {"y1", "s1"});
        mixed["thumbnail"] = QStringLiteral("https://example.invalid/y1.jpg");
        QJsonObject same = track("y2", "Same", "Other", 3);
        same["thumbnail"] = cover;
        QJsonObject first = playlist("p3", {"y2", "s1"});
        first["thumbnail"] = cover;
        s.applyLibrary({{"tracks", QJsonArray{own, yt, same}}, {"playlists", QJsonArray{pl, mixed, first}}});
        auto* pls = qobject_cast<JsonRowModel*>(s.playlists());
        QCOMPARE(pls->get(0)["artSource"].toString(), QStringLiteral("opensubsonic"));
        QCOMPARE(pls->get(1)["artSource"].toString(), QString());
        QCOMPARE(pls->get(2)["artSource"].toString(), QString());
        auto* al = qobject_cast<JsonRowModel*>(s.albums());
        QCOMPARE(al->count(), 2);
        const int i = al->get(0)["album"].toString() == QLatin1String("Own") ? 0 : 1;
        QCOMPARE(al->get(i)["art"].toString(), cover);
        QCOMPARE(al->get(i)["artSource"].toString(), QStringLiteral("opensubsonic"));
    }

    void goneCoverFallsToFirstTrack() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        QJsonObject gone = playlist("p1", {"nope", "t3", "t1"});
        gone["thumbnail"] = QUrl::fromLocalFile(dir_.filePath("albumart/t3.jpg")).toString();
        QJsonObject kept = playlist("p2", {"t1"});
        kept["thumbnail"] = QStringLiteral("https://example.invalid/cover.jpg");
        s.applyLibrary({{"tracks", QJsonArray{track("t1", "Charlie", "Gamma", 1), track("t3", "Bravo", "Alef", 3)}},
                        {"playlists", QJsonArray{gone, kept}}});
        auto* pls = qobject_cast<JsonRowModel*>(s.playlists());
        QCOMPARE(pls->get(0)["thumbnail"].toString(), QStringLiteral("https://example.invalid/t3.jpg"));
        QCOMPARE(pls->get(1)["thumbnail"].toString(), QStringLiteral("https://example.invalid/cover.jpg"));
        QCOMPARE(s.playlistMeta(QStringLiteral("p1"))["thumbnail"].toString(), QStringLiteral("https://example.invalid/t3.jpg"));
    }

    void lookupsFollowTheLatestLibrary() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        s.applyLibrary(smallLibrary());
        QVERIFY(s.isInLibrary(QStringLiteral("t2")));
        QVERIFY(s.isDownloaded(QStringLiteral("t2")));
        QVERIFY(!s.isDownloaded(QStringLiteral("t1")));
        QCOMPARE(s.playable(QStringLiteral("t3"))["title"].toString(), QStringLiteral("Bravo"));
        QVERIFY(!s.isInLibrary(QStringLiteral("zz")));
        QVERIFY(s.playable(QStringLiteral("zz")).isEmpty());

        s.applyLibrary({{"tracks", QJsonArray{track("t9", "Echo", "", 9)}},
                        {"playlists", QJsonArray{playlist("p1", {"t9", "t2"})}}});
        QVERIFY(!s.isInLibrary(QStringLiteral("t2")));
        QVERIFY(s.isInLibrary(QStringLiteral("t9")));
        QCOMPARE(s.playable(QStringLiteral("t9"))["title"].toString(), QStringLiteral("Echo"));
        const QVariantList pts = s.playlistTracks(QStringLiteral("p1"));
        QCOMPARE(pts.size(), 1);
        QCOMPARE(pts[0].toMap()["id"].toString(), QStringLiteral("t9"));
    }

    void foundChannelUpdatesTheRow() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        QJsonObject lib = smallLibrary();
        lib["rev"] = 0;
        s.applyLibrary(lib);
        auto* m = qobject_cast<LibraryTrackModel*>(s.tracks());
        const int role = Qt::UserRole + 1 + 9;
        QCOMPARE(m->roleNames().value(role), QByteArray("channelId"));
        int row = -1;
        for (int i = 0; i < m->count(); ++i)
            if (m->get(i)["trackId"].toString() == QStringLiteral("t2")) row = i;
        QVERIFY(row >= 0);
        QCOMPARE(m->data(m->index(row), role).toString(), QString());

        QJsonObject t2 = smallLibrary()["tracks"].toArray()[1].toObject();
        t2["channelId"] = QStringLiteral("UCKotlEYb1J_68hjk6bWCoTQ");
        QSignalSpy changed(m, &QAbstractItemModel::dataChanged);
        QSignalSpy reset(m, &QAbstractItemModel::modelReset);
        s.applyDelta({{"rev", 1}, {"tracks", QJsonObject{{"upsert", QJsonArray{t2}}, {"remove", QJsonArray{}}}}});
        QCOMPARE(reset.count(), 0);
        QCOMPARE(changed.count(), 1);
        QCOMPARE(changed[0][0].value<QModelIndex>().row(), row);
        QCOMPARE(m->data(m->index(row), role).toString(), QStringLiteral("UCKotlEYb1J_68hjk6bWCoTQ"));
        QCOMPARE(s.playable(QStringLiteral("t2"))["channelId"].toString(), QStringLiteral("UCKotlEYb1J_68hjk6bWCoTQ"));
    }

    void aLikeIsOneRow() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        QJsonObject lib = smallLibrary();
        lib["rev"] = 3;
        s.applyLibrary(lib);
        auto* m = qobject_cast<LibraryTrackModel*>(s.tracks());
        QSignalSpy inserted(m, &QAbstractItemModel::rowsInserted);
        QSignalSpy removed(m, &QAbstractItemModel::rowsRemoved);
        QSignalSpy reset(m, &QAbstractItemModel::modelReset);
        s.applyDelta({{"rev", 4}, {"tracks", QJsonObject{{"upsert", QJsonArray{track("t5", "Echo", "", 5)}},
                                                          {"remove", QJsonArray{}}}}});
        QCOMPARE(inserted.count(), 1);
        QCOMPARE(m->count(), 5);
        QCOMPARE(m->get(0)["trackId"].toString(), QStringLiteral("t5"));
        s.applyDelta({{"rev", 5}, {"tracks", QJsonObject{{"upsert", QJsonArray{}}, {"remove", QJsonArray{"t5"}}}}});
        QCOMPARE(removed.count(), 1);
        QCOMPARE(m->count(), 4);
        QCOMPARE(reset.count(), 0);
        QCOMPARE(s.artUrls().size(), 4);
        QCOMPARE(s.artUrls().first(), QStringLiteral("https://example.invalid/t1.jpg"));
    }

    void aDeltaPlacesItsRows() {
        LibraryStore s(sidecar_, settings_);
        int asked = 0;
        useLocalOrder(s, &asked);
        QJsonObject lib = smallLibrary();
        lib["rev"] = 3;
        s.applyLibrary(lib);
        QCOMPARE(asked, 1);
        auto* m = qobject_cast<LibraryTrackModel*>(s.tracks());
        QCOMPARE(m->order(), (QStringList{"t4", "t3", "t2", "t1"}));
        QSignalSpy reset(m, &QAbstractItemModel::modelReset);
        QJsonObject t1 = track("t1", "Charlie", "Gamma", 10);
        s.applyDelta({{"rev", 4},
                      {"tracks", QJsonObject{{"upsert", QJsonArray{track("t5", "Echo", "", 5), t1}},
                                             {"remove", QJsonArray{"t3"}}}},
                      {"order", QJsonObject{{"view", "addedAt|0|"},
                                            {"at", QJsonArray{QJsonArray{"t5", 1}, QJsonArray{"t1", 0}}}}}});
        QCOMPARE(m->order(), (QStringList{"t1", "t5", "t4", "t2"}));
        QCOMPARE(asked, 1);
        QCOMPARE(reset.count(), 0);
        QCOMPARE(m->get(1)["trackId"].toString(), QStringLiteral("t5"));
        s.applyDelta({{"rev", 5},
                      {"tracks", QJsonObject{{"upsert", QJsonArray{track("t6", "Foxtrot", "", 6)}}, {"remove", QJsonArray{}}}},
                      {"order", QJsonObject{{"view", "title|1|"}, {"at", QJsonArray{QJsonValue(QJsonArray{"t6", 3})}}}}});
        QCOMPARE(asked, 2);
        QCOMPARE(m->order().first(), QStringLiteral("t1"));
        QVERIFY(m->order().contains(QStringLiteral("t6")));
    }

    void deltaChangesRowsInPlace() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        QJsonObject lib = smallLibrary();
        lib["rev"] = 5;
        s.applyLibrary(lib);
        QJsonObject t2 = track("t2", "Alpha", "Beta", 2, true);
        t2["channelId"] = QStringLiteral("UCKotlEYb1J_68hjk6bWCoTQ");
        s.applyDelta({{"rev", 6},
                      {"tracks", QJsonObject{{"upsert", QJsonArray{t2, track("t5", "Echo", "Beta", 5)}},
                                             {"remove", QJsonArray{"t4"}}}},
                      {"playlists", QJsonObject{{"upsert", QJsonArray{playlist("p1", {"t5"}), playlist("p2", {"t1"})}},
                                                {"remove", QJsonArray{}}}}});
        QCOMPARE(s.totalCount(), 4);
        QVERIFY(!s.isInLibrary(QStringLiteral("t4")));
        QVERIFY(s.isInLibrary(QStringLiteral("t5")));
        QCOMPARE(s.playable(QStringLiteral("t2"))["channelId"].toString(), QStringLiteral("UCKotlEYb1J_68hjk6bWCoTQ"));
        QCOMPARE(s.playable(QStringLiteral("t1"))["title"].toString(), QStringLiteral("Charlie"));
        QCOMPARE(s.playlistTracks(QStringLiteral("p1")).size(), 1);
        QVERIFY(s.hasPlaylist(QStringLiteral("p2")));
        auto* m = qobject_cast<LibraryTrackModel*>(s.tracks());
        QCOMPARE(m->count(), 4);
        QCOMPARE(m->get(0)["trackId"].toString(), QStringLiteral("t5"));
        auto* al = qobject_cast<JsonRowModel*>(s.albums());
        int beta = -1;
        for (int i = 0; i < al->count(); ++i) if (al->get(i)["album"].toString() == QStringLiteral("Beta")) beta = i;
        QVERIFY(beta >= 0);
        QCOMPARE(al->get(beta)["trackCount"].toInt(), 2);

        s.applyDelta({{"rev", 6}, {"tracks", QJsonObject{{"upsert", QJsonArray{}}, {"remove", QJsonArray{"t1"}}}}});
        QVERIFY(s.isInLibrary(QStringLiteral("t1")));
        s.applyDelta({{"rev", 9}, {"tracks", QJsonObject{{"upsert", QJsonArray{}}, {"remove", QJsonArray{"t1"}}}}});
        QVERIFY(s.isInLibrary(QStringLiteral("t1")));
    }

    void duplicateIdAnswersFirst() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        s.applyLibrary({{"tracks", QJsonArray{track("d", "First", "", 1),
                                              track("d", "Second", "", 2, true)}},
                        {"playlists", QJsonArray{}}});
        QCOMPARE(s.playable(QStringLiteral("d"))["title"].toString(), QStringLiteral("First"));
        QVERIFY(!s.isDownloaded(QStringLiteral("d")));
    }

    void bigPlaylistIsFast() {
        QJsonArray ts;
        QStringList ids;
        for (int i = 0; i < 20000; ++i) {
            const QString id = QStringLiteral("id%1").arg(i, 6, 10, QLatin1Char('0'));
            ts.append(track(id, "T" + id, "", i));
            if (i % 4 == 0) ids << id;
        }
        std::reverse(ids.begin(), ids.end());
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        s.applyLibrary({{"tracks", ts}, {"playlists", QJsonArray{playlist("big", ids)}}});

        QElapsedTimer t;
        t.start();
        const QVariantList pts = s.playlistTracks(QStringLiteral("big"));
        const qint64 ms = t.elapsed();
        QCOMPARE(pts.size(), 5000);
        QCOMPARE(pts.first().toMap()["id"].toString(), ids.first());
        QVERIFY2(ms < 1000, qPrintable(QStringLiteral("playlistTracks took %1 ms").arg(ms)));
    }

    static QStringList ids(const QVariantList& ts) {
        QStringList out;
        for (const auto& t : ts) out << t.toMap()["id"].toString();
        return out;
    }

    void playAllFollowsTheView() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        s.applyLibrary(smallLibrary());
        s.setSort(QStringLiteral("title"), true);
        QCOMPARE(ids(s.playAllTracks(false)), (QStringList{"t2", "t3", "t1", "t4"}));
        s.setSort(QStringLiteral("title"), false);
        QCOMPARE(ids(s.playAllTracks(false)), (QStringList{"t4", "t1", "t3", "t2"}));

        s.setFilter(QStringLiteral("alpha"));
        auto* m = qobject_cast<LibraryTrackModel*>(s.tracks());
        QTRY_COMPARE(m->count(), 1);
        QCOMPARE(ids(s.playAllTracks(false)), QStringList{"t2"});
        QCOMPARE(ids(s.allTracks()).size(), 4);
    }
    void allPlaylistsIgnoresTheFilter() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        QJsonObject lib = smallLibrary();
        QJsonObject road = playlist("p2", {"t2"});
        road["title"] = QStringLiteral("Road Trip");
        lib["playlists"] = QJsonArray{playlist("p1", {"t3", "t1"}), road};
        s.applyLibrary(lib);
        s.setFilter(QStringLiteral("road"));
        auto* pl = qobject_cast<JsonRowModel*>(s.playlists());
        QTRY_COMPARE(pl->count(), 1);
        const QVariantList all = s.allPlaylists();
        QCOMPARE(all.size(), 2);
        QCOMPARE(all[0].toMap()["playlistId"].toString(), QStringLiteral("p1"));
        QCOMPARE(all[0].toMap()["trackCount"].toInt(), 2);
        QCOMPARE(all[1].toMap()["title"].toString(), QStringLiteral("Road Trip"));
    }
    void playlistFilterIsLoose() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        QJsonObject lib = smallLibrary();
        QJsonObject road = playlist("road", {"t2"}), cafe = playlist("cafe", {"t1"}), kana = playlist("kana", {"t3"});
        road["title"] = QStringLiteral("Road Trip");
        cafe["title"] = QStringLiteral("Café Mix!");
        kana["title"] = QStringLiteral("クローン ＧＵＭＩ");
        lib["playlists"] = QJsonArray{playlist("p1", {"t3", "t1"}), road, cafe, kana};
        s.applyLibrary(lib);
        auto* pl = qobject_cast<JsonRowModel*>(s.playlists());
        const auto shown = [pl] {
            QStringList out;
            for (int i = 0; i < pl->count(); ++i) out << pl->get(i)["playlistId"].toString();
            return out;
        };
        const QList<std::pair<QString, QStringList>> cases{
            {QStringLiteral("roadtrip"), {"road"}}, {QStringLiteral("ROAD  trip"), {"road"}},
            {QStringLiteral("ｒｏａｄ"), {"road"}}, {QStringLiteral("ad tr"), {"road"}},
            {QStringLiteral("cafe mix"), {"cafe"}}, {QStringLiteral("café-mix"), {"cafe"}},
            {QStringLiteral("くろーんgumi"), {"kana"}}, {QStringLiteral("trips"), {}}};
        for (const auto& [filter, want] : cases) {
            s.setFilter(filter);
            QTRY_COMPARE(shown(), want);
        }
        s.setFilter(QString());
        QTRY_COMPARE(pl->count(), 4);
    }
    void missingLocalArtFallsBack() {
        QTemporaryDir dl;
        QVERIFY(dl.isValid());
        QDir(dl.path()).mkpath(QStringLiteral("thumbs"));
        QFile kept(dl.path() + QStringLiteral("/thumbs/here.webp"));
        QVERIFY(kept.open(QIODevice::WriteOnly));
        kept.close();
        QFile cfg(dir_.path() + QStringLiteral("/settings.v2.json"));
        QVERIFY(cfg.open(QIODevice::WriteOnly));
        cfg.write(QJsonDocument(QJsonObject{{"downloadPath", dl.path()}}).toJson());
        cfg.close();
        SettingsStore settings(sidecar_);
        QVERIFY(settings.loadLocal());
        LibraryStore s(sidecar_, &settings);
        useLocalOrder(s);

        QJsonObject here = track("here", "Here", "", 1);
        here["thumbnailFile"] = QStringLiteral("here.webp");
        QJsonObject gone = track("gone", "Gone", "", 2);
        gone["thumbnailFile"] = QStringLiteral("gone.webp");
        QJsonObject md = gone["metadata"].toObject();
        md["customArtFile"] = QStringLiteral("gone-custom.jpg");
        gone["metadata"] = md;

        s.applyLibrary({{"tracks", QJsonArray{here, gone}}, {"playlists", QJsonArray{}}});
        QHash<QString, QString> art;
        auto* m = qobject_cast<LibraryTrackModel*>(s.tracks());
        for (int i = 0; i < m->count(); ++i)
            art[m->get(i)["trackId"].toString()] = m->get(i)["thumbnail"].toString();
        QCOMPARE(art["here"], QUrl::fromLocalFile(kept.fileName()).toString());
        QCOMPARE(art["gone"], QStringLiteral("https://example.invalid/gone.jpg"));
        cfg.remove();
    }
    void aTrackWithNoPictureShowsItsSongs() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        QJsonObject bare = track("bare", "Bare", "", 1);
        bare["thumbnail"] = QString();
        bare["songThumbnail"] = QStringLiteral("https://i.ytimg.com/vi/vidAAAAAAAA/hqdefault.jpg");
        QJsonObject own = track("own", "Own", "", 2);
        own["songThumbnail"] = QStringLiteral("https://i.ytimg.com/vi/vidBBBBBBBB/hqdefault.jpg");
        s.applyLibrary({{"tracks", QJsonArray{bare, own}}, {"playlists", QJsonArray{}}});
        QHash<QString, QString> art;
        auto* m = qobject_cast<LibraryTrackModel*>(s.tracks());
        for (int i = 0; i < m->count(); ++i)
            art[m->get(i)["trackId"].toString()] = m->get(i)["thumbnail"].toString();
        QCOMPARE(art["bare"], QStringLiteral("https://i.ytimg.com/vi/vidAAAAAAAA/hqdefault.jpg"));
        QCOMPARE(art["own"], QStringLiteral("https://example.invalid/own.jpg"));
        QCOMPARE(s.playable(QStringLiteral("bare"))["thumbnail"].toString(),
                 QStringLiteral("https://i.ytimg.com/vi/vidAAAAAAAA/hqdefault.jpg"));
    }
    void theResolvedArtIsThePicture() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        QJsonObject picked = track("picked", "Picked", "", 1);
        picked["metadata"] = QJsonObject{{"albumArt", QStringLiteral("https://example.invalid/album.jpg")}};
        picked["art"] = QStringLiteral("https://coverartarchive.org/release-group/x/front-500");
        QJsonObject plain = track("plain", "Plain", "", 2);
        plain["metadata"] = QJsonObject{{"albumArt", QStringLiteral("https://example.invalid/album.jpg")}};
        s.applyLibrary({{"tracks", QJsonArray{picked, plain}}, {"playlists", QJsonArray{}}});
        QCOMPARE(s.playable(QStringLiteral("picked"))["thumbnail"].toString(),
                 QStringLiteral("https://coverartarchive.org/release-group/x/front-500"));
        QCOMPARE(s.playable(QStringLiteral("plain"))["thumbnail"].toString(), QStringLiteral("https://example.invalid/album.jpg"));
    }
    void largeArtIsOnlyThereWhenKept() {
        QTemporaryDir dl;
        QVERIFY(dl.isValid());
        QDir(dl.path()).mkpath(QStringLiteral("thumbs"));
        QFile cfg(dir_.path() + QStringLiteral("/settings.v2.json"));
        QVERIFY(cfg.open(QIODevice::WriteOnly));
        cfg.write(QJsonDocument(QJsonObject{{"downloadPath", dl.path()}}).toJson());
        cfg.close();
        SettingsStore settings(sidecar_);
        QVERIFY(settings.loadLocal());
        LibraryStore s(sidecar_, &settings);
        useLocalOrder(s);

        QVERIFY(!s.hasLargeArt(QStringLiteral("F5V5fxKVLXo")));
        QFile large(dl.path() + QStringLiteral("/thumbs/F5V5fxKVLXo-large.jpg"));
        QVERIFY(large.open(QIODevice::WriteOnly));
        large.close();
        QVERIFY(s.hasLargeArt(QStringLiteral("F5V5fxKVLXo")));
        QVERIFY(!s.hasLargeArt(QStringLiteral("../thumbs/F")));
        QVERIFY(!s.hasLargeArt(QString()));
        cfg.remove();
    }

    void theVideoPlaysFromTheLinkedFileThenTheDownload() {
        QTemporaryDir dl, elsewhere;
        QVERIFY(dl.isValid() && elsewhere.isValid());
        QDir(dl.path()).mkpath(QStringLiteral("video"));
        const auto touch = [](const QString& p) { QFile f(p); return f.open(QIODevice::WriteOnly); };
        const QString down = dl.path() + QStringLiteral("/video/F5V5fxKVLXo.webm");
        const QString mine = elsewhere.path() + QStringLiteral("/clip.mkv");
        QVERIFY(touch(down) && touch(mine));
        QFile cfg(dir_.path() + QStringLiteral("/settings.v2.json"));
        QVERIFY(cfg.open(QIODevice::WriteOnly));
        cfg.write(QJsonDocument(QJsonObject{{"downloadPath", dl.path()}}).toJson());
        cfg.close();
        SettingsStore settings(sidecar_);
        QVERIFY(settings.loadLocal());
        LibraryStore s(sidecar_, &settings);
        useLocalOrder(s);
        QSignalSpy changed(&s, &LibraryStore::videoSourceChanged);

        QJsonObject t = track("F5V5fxKVLXo", "A", "", 1, true);
        t["videoFile"] = QStringLiteral("F5V5fxKVLXo.webm");
        s.applyLibrary({{"tracks", QJsonArray{t}}, {"playlists", QJsonArray{}}});
        QCOMPARE(s.videoFor("F5V5fxKVLXo").path, down);
        QCOMPARE(s.videoFor("F5V5fxKVLXo").linked, false);
        QCOMPARE(changed.count(), 1);

        t["localVideo"] = mine;
        t["videoOffsetMs"] = 1500;
        s.applyLibrary({{"tracks", QJsonArray{t}}, {"playlists", QJsonArray{}}});
        QCOMPARE(s.videoFor("F5V5fxKVLXo").path, mine);
        QCOMPARE(s.videoFor("F5V5fxKVLXo").offsetMs, 1500);
        QCOMPARE(changed.count(), 2);
        QCOMPARE(changed.last().first().toString(), QStringLiteral("F5V5fxKVLXo"));
        s.applyLibrary({{"tracks", QJsonArray{t}}, {"playlists", QJsonArray{}}});
        QCOMPARE(changed.count(), 2);

        QFile::remove(mine);
        QCOMPARE(s.videoFor("F5V5fxKVLXo").path, down);
        QCOMPARE(s.videoFor("F5V5fxKVLXo").offsetMs, 0);
        QFile::remove(down);
        QVERIFY(s.videoFor("F5V5fxKVLXo").path.isEmpty());
        QVERIFY(s.videoFor("nope").path.isEmpty());
        cfg.remove();
    }

    void aFileIsThereOnlyOnDisk() {
        QTemporaryDir dl;
        QVERIFY(dl.isValid());
        QFile cfg(dir_.path() + QStringLiteral("/settings.v2.json"));
        QVERIFY(cfg.open(QIODevice::WriteOnly));
        cfg.write(QJsonDocument(QJsonObject{{"downloadPath", dl.path()}}).toJson());
        cfg.close();
        SettingsStore settings(sidecar_);
        QVERIFY(settings.loadLocal());
        LibraryStore s(sidecar_, &settings);
        useLocalOrder(s);
        QJsonObject t = track("local-1", "A", "", 1, true);
        t["fileName"] = QStringLiteral("local-1.flac");
        s.applyLibrary({{"tracks", QJsonArray{t, track("t2", "B", "", 2)}}, {"playlists", QJsonArray{}}});
        QVERIFY(s.isDownloaded("local-1"));
        QVERIFY(!s.hasFile("local-1"));
        QFile f(dl.path() + QStringLiteral("/local-1.flac"));
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.close();
        QVERIFY(s.hasFile("local-1"));
        QVERIFY(!s.hasFile("t2"));
        QVERIFY(!s.hasFile("nope"));
        cfg.remove();
    }

    void anOffsetNudgeKeepsTheLists() {
        QTemporaryDir elsewhere;
        const QString mine = elsewhere.path() + QStringLiteral("/clip.mp4");
        { QFile f(mine); QVERIFY(f.open(QIODevice::WriteOnly)); }
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        QJsonObject t = track("t1", "A", "", 1);
        t["localVideo"] = mine;
        s.applyLibrary({{"tracks", QJsonArray{t}}, {"playlists", QJsonArray{}}});
        QSignalSpy resets(s.tracks(), SIGNAL(modelAboutToBeReset()));
        QSignalSpy offset(&s, &LibraryStore::videoOffsetChanged);
        s.setVideoOffset(QStringLiteral("t1"), -250);
        QCOMPARE(s.videoFor("t1").offsetMs, -250);
        QCOMPARE(offset.count(), 1);
        QCOMPARE(offset.first().at(1).toInt(), -250);
        QCOMPARE(offset.first().at(2).toInt(), 0);
        QCOMPARE(resets.count(), 0);
        s.setVideoOffset(QStringLiteral("t1"), 9999999);
        QCOMPARE(s.videoFor("t1").offsetMs, 600000);
        QCOMPARE(offset.last().at(2).toInt(), -250);
    }

    void pluginSourceAndPageUrlSurviveLibraryRoundTrip() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        QJsonObject sc = track("sc:42", "Cloud Track", "EP", 10, true);
        sc["source"] = QStringLiteral("soundcloud");
        sc["pageUrl"] = QStringLiteral("https://soundcloud.com/a/cloud-track");
        s.applyLibrary({{"rev", 1}, {"tracks", QJsonArray{track("yt1", "YT", "", 1), sc}}, {"playlists", QJsonArray{}}});

        QCOMPARE(s.sourceOf(QStringLiteral("sc:42")), QStringLiteral("soundcloud"));
        QCOMPARE(s.sourceOf(QStringLiteral("yt1")), QString());
        QCOMPARE(s.sourceOf(QStringLiteral("missing")), QString());

        const QVariantMap p = s.playable(QStringLiteral("sc:42"));
        QCOMPARE(p["source"].toString(), QStringLiteral("soundcloud"));
        QCOMPARE(p["pageUrl"].toString(), QStringLiteral("https://soundcloud.com/a/cloud-track"));

        auto* m = qobject_cast<LibraryTrackModel*>(s.tracks());
        QCOMPARE(m->get(0)["trackId"].toString(), QStringLiteral("sc:42"));
        QCOMPARE(m->get(0)["source"].toString(), QStringLiteral("soundcloud"));
        QCOMPARE(m->get(0)["pageUrl"].toString(), QStringLiteral("https://soundcloud.com/a/cloud-track"));

        QJsonObject sc2 = track("sc:99", "Cloud Two", "", 20, false);
        sc2["source"] = QStringLiteral("soundcloud");
        sc2["pageUrl"] = QStringLiteral("https://soundcloud.com/a/two");
        s.applyDelta({{"rev", 2},
                      {"tracks", QJsonObject{{"upsert", QJsonArray{sc2}}, {"remove", QJsonArray{}}}}});
        QCOMPARE(s.sourceOf(QStringLiteral("sc:99")), QStringLiteral("soundcloud"));
        QCOMPARE(s.playable(QStringLiteral("sc:99"))["pageUrl"].toString(),
                 QStringLiteral("https://soundcloud.com/a/two"));
    }

    void aPrivateLinkSurvivesTheLibrary() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        QJsonObject sc = track("sc:42", "Cloud Track", "", 10, false);
        sc["source"] = QStringLiteral("soundcloud");
        sc["pageUrl"] = QStringLiteral("https://soundcloud.com/a/cloud-track");
        sc["privateLink"] = true;
        s.applyLibrary({{"rev", 1}, {"tracks", QJsonArray{track("yt1", "YT", "", 1), sc}}, {"playlists", QJsonArray{}}});
        QCOMPARE(s.playable(QStringLiteral("sc:42"))["privateLink"].toBool(), true);
        QVERIFY(!s.playable(QStringLiteral("yt1")).contains(QStringLiteral("privateLink")));
        auto* m = qobject_cast<LibraryTrackModel*>(s.tracks());
        QCOMPARE(m->get(0)["privateLink"].toBool(), true);
        QCOMPARE(Track::fromJson(QJsonObject::fromVariantMap(s.playable(QStringLiteral("sc:42")))).privateLink, true);
    }

    void theSongIdSurvivesTheLibrary() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        QJsonObject a = track("yt1", "One", "", 2);
        a["songId"] = QStringLiteral("song-7");
        s.applyLibrary({{"rev", 1}, {"tracks", QJsonArray{a, track("yt2", "Two", "", 1)}}, {"playlists", QJsonArray{}}});

        QCOMPARE(s.playable(QStringLiteral("yt1"))["songId"].toString(), QStringLiteral("song-7"));
        QCOMPARE(s.playable(QStringLiteral("yt2"))["songId"].toString(), QString());
        auto* m = qobject_cast<LibraryTrackModel*>(s.tracks());
        QVERIFY(m->roleNames().values().contains(QByteArray("songId")));
        QCOMPARE(m->get(0)["trackId"].toString(), QStringLiteral("yt1"));
        QCOMPARE(m->get(0)["songId"].toString(), QStringLiteral("song-7"));

        QJsonObject b = track("sc:42", "One", "", 3);
        b["songId"] = QStringLiteral("song-7");
        s.applyDelta({{"rev", 2},
                      {"tracks", QJsonObject{{"upsert", QJsonArray{b}}, {"remove", QJsonArray{}}}}});
        QCOMPARE(s.playable(QStringLiteral("sc:42"))["songId"].toString(), QStringLiteral("song-7"));
    }

    void playlistShowsASongOnce() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        s.setOneRowPerSong(true);
        s.applyLibrary(songLibrary());
        QCOMPARE(idsOf(s.playlistTracks(QStringLiteral("p"))), (QStringList{"sc:1", "y2", "sc:1"}));
        auto* pl = qobject_cast<JsonRowModel*>(s.playlists());
        QCOMPARE(pl->get(0)["trackCount"].toInt(), 3);
    }

    void playlistsStayWholeUntilMergeIsKnown() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        QCOMPARE(s.oneRowPerSong(), false);
        s.applyLibrary(songLibrary());
        QCOMPARE(idsOf(s.playlistTracks(QStringLiteral("p"))), (QStringList{"sc:1", "y2", "y1", "sc:1"}));
    }

    void removeAsksAboutEveryFileOfTheSong() {
        QTemporaryDir dl;
        QVERIFY(dl.isValid());
        QDir(dl.path()).mkpath(QStringLiteral("video"));
        const auto touch = [](const QString& p) { QFile f(p); return f.open(QIODevice::WriteOnly); };
        QVERIFY(touch(dl.path() + QStringLiteral("/y1.opus")) && touch(dl.path() + QStringLiteral("/video/sc.webm")));
        QFile cfg(dir_.path() + QStringLiteral("/settings.v2.json"));
        QVERIFY(cfg.open(QIODevice::WriteOnly));
        cfg.write(QJsonDocument(QJsonObject{{"downloadPath", dl.path()}}).toJson());
        cfg.close();
        SettingsStore settings(sidecar_);
        QVERIFY(settings.loadLocal());
        LibraryStore s(sidecar_, &settings);
        useLocalOrder(s);
        QJsonObject lib = songLibrary();
        lib.remove("rev");
        QJsonArray ts = lib["tracks"].toArray();
        QJsonObject y1 = ts[0].toObject(), sc = ts[2].toObject();
        y1["downloaded"] = true;
        y1["fileName"] = QStringLiteral("y1.opus");
        sc["videoFile"] = QStringLiteral("sc.webm");
        ts[0] = y1; ts[2] = sc;
        lib["tracks"] = ts;
        s.applyLibrary(lib);
        s.setOneRowPerSong(true);
        QCOMPARE(s.filesOf(QStringLiteral("sc:1")), (QVariantMap{{"audio", 1}, {"video", 1}}));
        QCOMPARE(s.filesOf(QStringLiteral("y2")), (QVariantMap{{"audio", 0}, {"video", 0}}));
        s.setOneRowPerSong(false);
        QCOMPARE(s.filesOf(QStringLiteral("sc:1")), (QVariantMap{{"audio", 0}, {"video", 1}}));
        QFile::remove(dir_.path() + QStringLiteral("/settings.v2.json"));
    }

    void everyEntryShowsWhenMergeIsOff() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        s.setOneRowPerSong(false);
        s.applyLibrary(songLibrary());
        QCOMPARE(idsOf(s.playlistTracks(QStringLiteral("p"))), (QStringList{"sc:1", "y2", "y1", "sc:1"}));
        auto* pl = qobject_cast<JsonRowModel*>(s.playlists());
        QCOMPARE(pl->get(0)["trackCount"].toInt(), 4);
    }

    void aSongsNextTrackTakesItsRow() {
        LibraryStore s(sidecar_, settings_);
        s.setQuery([](const QString&, bool, const QString&, std::function<void(const QStringList&)> done) {
            done({"y2", "y1"});
        });
        s.applyLibrary(songLibrary());
        auto* m = qobject_cast<LibraryTrackModel*>(s.tracks());
        QCOMPARE(m->order(), (QStringList{"y2", "y1"}));
        QJsonObject sc = songLibrary()["tracks"].toArray()[2].toObject();
        s.applyDelta({{"rev", 2},
                      {"tracks", QJsonObject{{"upsert", QJsonArray{sc}}, {"remove", QJsonArray{"y1"}}}},
                      {"order", QJsonObject{{"view", "addedAt|0|"}, {"at", QJsonArray{QJsonValue(QJsonArray{"sc:1", 1})}}}}});
        QCOMPARE(m->order(), (QStringList{"y2", "sc:1"}));
    }

    void theSongsCopiesReachTheMenu() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        QJsonObject lib = songLibrary();
        QJsonArray ts = lib["tracks"].toArray();
        QJsonObject sc = ts[2].toObject();
        sc["songSources"] = QJsonArray{"soundcloud", "youtube"};
        sc["songVideoId"] = QStringLiteral("dQw4w9WgXcQ");
        sc["copyCount"] = 2;
        ts[2] = sc;
        lib["tracks"] = ts;
        s.applyLibrary(lib);
        const QVariantMap p = s.playable(QStringLiteral("sc:1"));
        QCOMPARE(p["songSources"].toStringList(), (QStringList{"soundcloud", "youtube"}));
        QCOMPARE(p["songVideoId"].toString(), QStringLiteral("dQw4w9WgXcQ"));
        QCOMPARE(p["copyCount"].toInt(), 2);
        auto* m = qobject_cast<LibraryTrackModel*>(s.tracks());
        const int row = m->rowOf(QStringLiteral("sc:1"));
        QCOMPARE(m->get(row)["songVideoId"].toString(), QStringLiteral("dQw4w9WgXcQ"));
        QCOMPARE(m->get(row)["copyCount"].toInt(), 2);
        QVERIFY(!s.playable(QStringLiteral("y2")).contains(QStringLiteral("copyCount")));
        QVERIFY(!m->get(m->rowOf(QStringLiteral("y2")))["copyCount"].isValid());
        QCOMPARE(s.songStreams(QStringLiteral("sc:1")), (QStringList{"soundcloud", "youtube"}));
    }

    void aFailedDownloadNamesItsCopy() {
        LibraryStore s(sidecar_, settings_);
        QSignalSpy failed(&s, &LibraryStore::downloadFailed);
        emit sidecar_->jobDone(QStringLiteral("dl-1"), false,
                               {{"videoId", "y1"}, {"error", "gone"}, {"copy", "soundcloud:sc:1"}});
        emit sidecar_->jobDone(QStringLiteral("dl-2"), false, {{"videoId", "y2"}, {"error", "gone"}});
        QCOMPARE(failed.count(), 2);
        QCOMPARE(failed[0], (QVariantList{"y1", "gone", "soundcloud:sc:1"}));
        QCOMPARE(failed[1], (QVariantList{"y2", "gone", ""}));
    }

    void aSourceWithSeveralStreamsSendsEach() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        QJsonObject lib = songLibrary();
        QJsonArray ts = lib["tracks"].toArray();
        QJsonObject sc = ts[2].toObject();
        sc["songSources"] = QJsonArray{"soundcloud", "youtube"};
        sc["songStreams"] = QJsonArray{"soundcloud", "youtube", "youtube"};
        ts[2] = sc;
        lib["tracks"] = ts;
        s.applyLibrary(lib);
        QCOMPARE(s.songStreams(QStringLiteral("sc:1")), (QStringList{"soundcloud", "youtube", "youtube"}));
        QCOMPARE(s.songStreams(QStringLiteral("nope")), QStringList{});
    }

    void removingASongRowRemovesEveryEntry() {
        const QString log = dir_.filePath("song-requests.log");
        qputenv("MELO_SIDECAR", QByteArray(MELO_FAKE_SIDECAR));
        qputenv("MELO_FAKE_LOG", log.toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        LibraryStore lib(&sidecar, &settings);
        QSignalSpy counts(&lib, &LibraryStore::countsChanged);
        sidecar.start();
        QTRY_VERIFY_WITH_TIMEOUT(sidecar.ready(), 10000);
        QTRY_VERIFY_WITH_TIMEOUT(counts.count() >= 1, 10000);
        lib.applyLibrary(songLibrary());
        const int first = requests(log, "library/get").size();
        lib.setOneRowPerSong(true);
        QTest::qWait(300);
        QCOMPARE(requests(log, "library/get").size(), first);

        lib.removeTrackFromPlaylist(QStringLiteral("p"), QStringLiteral("sc:1"));
        QTRY_COMPARE(requests(log, "library/removeTrackFromPlaylist").size(), 2);
        QStringList gone;
        for (const QJsonObject& p : requests(log, "library/removeTrackFromPlaylist")) {
            QCOMPARE(p["playlistId"].toString(), QStringLiteral("p"));
            gone << p["trackId"].toString();
        }
        gone.sort();
        QCOMPARE(gone, (QStringList{"sc:1", "y1"}));

        lib.download(QStringLiteral("y1"), QStringLiteral("soundcloud:sc:1"));
        lib.download(QStringLiteral("y2"));
        QTRY_COMPARE(requests(log, "library/downloadTrack").size(), 2);
        const QJsonObject from = requests(log, "library/downloadTrack").first();
        QCOMPARE(from["videoId"].toString(), QStringLiteral("y1"));
        QCOMPARE(from["copy"].toString(), QStringLiteral("soundcloud:sc:1"));
        QVERIFY(!requests(log, "library/downloadTrack").last().contains(QStringLiteral("copy")));

        lib.removeSong(QStringLiteral("sc:1"), true);
        QTRY_COMPARE(requests(log, "library/removeTrack").size(), 1);
        const QJsonObject r = requests(log, "library/removeTrack").first();
        QCOMPARE(r["videoId"].toString(), QStringLiteral("sc:1"));
        QCOMPARE(r["deleteFile"].toBool(), true);
        QCOMPARE(r["song"].toBool(), true);

        const int reads = requests(log, "library/get").size();
        lib.setOneRowPerSong(false);
        QTRY_COMPARE(requests(log, "library/get").size(), reads + 1);
    }

    void aRefusedDownloadSaysSo() {
        qputenv("MELO_SIDECAR", QByteArray(MELO_FAKE_SIDECAR));
        qputenv("MELO_FAKE_LOG", dir_.filePath("requests.log").toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        LibraryStore lib(&sidecar, &settings);
        useLocalOrder(lib);
        QSignalSpy counts(&lib, &LibraryStore::countsChanged);
        sidecar.start();
        QTRY_VERIFY_WITH_TIMEOUT(sidecar.ready(), 10000);
        QTRY_VERIFY_WITH_TIMEOUT(counts.count() >= 1, 10000);
        lib.applyLibrary(songLibrary());
        auto* m = qobject_cast<LibraryTrackModel*>(lib.tracks());
        const auto marked = [&](const QString& id) { return m->get(m->rowOf(id))["downloading"].toBool(); };
        QSignalSpy failed(&lib, &LibraryStore::downloadFailed);
        lib.download(QStringLiteral("y1"));
        lib.download(QStringLiteral("y1"), QStringLiteral("youtube:busy"));
        QTRY_COMPARE(failed.size(), 1);
        QCOMPARE(failed[0], (QVariantList{"y1", "This song is already downloading", "youtube:busy"}));
        QVERIFY(marked(QStringLiteral("y1")));
        lib.download(QStringLiteral("y2"), QStringLiteral("youtube:busy"));
        QTRY_COMPARE(failed.size(), 2);
        QVERIFY(!marked(QStringLiteral("y2")));
    }

    void aRefusedPlaylistChangeSaysSo() {
        qputenv("MELO_SIDECAR", QByteArray(MELO_FAKE_SIDECAR));
        qputenv("MELO_FAKE_LOG", dir_.filePath("requests.log").toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        LibraryStore lib(&sidecar, &settings);
        sidecar.start();
        QTRY_VERIFY_WITH_TIMEOUT(sidecar.ready(), 10000);
        QSignalSpy failed(&lib, &LibraryStore::playlistFailed);
        lib.addTrackToPlaylist(QStringLiteral("p1"), {{"id", "nocopy:00ff"}, {"title", "Gone"}});
        QTRY_COMPARE(failed.size(), 1);
        QCOMPARE(failed[0][0].toString(), QStringLiteral("add"));
        QCOMPARE(failed[0][1].toMap()["playlistId"].toString(), QStringLiteral("p1"));
        QCOMPARE(failed[0][1].toMap()["track"].toMap()["id"].toString(), QStringLiteral("nocopy:00ff"));
        QCOMPARE(failed[0][2].toString(), QStringLiteral("This song has no copy to add"));
        lib.createPlaylist(QStringLiteral("New"), QStringLiteral("nocopy:00ff"));
        QTRY_COMPARE(failed.size(), 2);
        QCOMPARE(failed[1][0].toString(), QStringLiteral("create"));
        QCOMPARE(failed[1][1].toMap()["title"].toString(), QStringLiteral("New"));
        lib.createPlaylist(QStringLiteral("Fine"), QStringLiteral("v1"));
        QTest::qWait(300);
        QCOMPARE(failed.size(), 2);
    }
};

QTEST_MAIN(TstLibraryStore)
#include "tst_librarystore.moc"
