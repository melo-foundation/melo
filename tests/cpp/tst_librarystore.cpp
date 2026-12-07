#include <QDir>
#include <QElapsedTimer>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QtTest>

#include "LibraryStore.h"
#include "SettingsStore.h"
#include "SidecarService.h"

// LibraryStore over a library/get reply handed in directly, the sidecar never
// started: sort clicks, the album cards a sort keeps, and id lookups.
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
    // three albums whose order differs between the date and the title sort
    static QJsonObject smallLibrary() {
        return {{"tracks", QJsonArray{
                    track("t1", "Charlie", "Gamma", 1),
                    track("t2", "Alpha", "Beta", 2, true),
                    track("t3", "Bravo", "Alef", 3),
                    track("t4", "Delta", "", 4)}},
                {"playlists", QJsonArray{playlist("p1", {"t3", "gone", "t1"})}}};
    }
    // the order the library database answers (library-db.ts query), worked out here: no sidecar runs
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
        sidecar_ = new SidecarService(this);
        settings_ = new SettingsStore(sidecar_, this);
    }

    // The sort bar sets key and direction together: one rebuild, one model reset.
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

    // A sort reorders the album cards in place: no reset, so no card is rebuilt.
    void sortKeepsAlbumRows() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        s.applyLibrary(smallLibrary());
        // default: newest first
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

    void playlistTracksFollowPlaylistOrder() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        s.applyLibrary(smallLibrary());
        const QVariantList pts = s.playlistTracks(QStringLiteral("p1"));
        QCOMPARE(pts.size(), 2);   // "gone" is not in the library
        QCOMPARE(pts[0].toMap()["id"].toString(), QStringLiteral("t3"));
        QCOMPARE(pts[1].toMap()["id"].toString(), QStringLiteral("t1"));
        QVERIFY(s.playlistTracks(QStringLiteral("nope")).isEmpty());
    }

    // Lookups answer from the reply most recently applied.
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

    // A channel id the backfill finds reaches the open row in place: one
    // dataChanged, no reset, so a row's menu offers Go to channel at once.
    void foundChannelUpdatesTheRow() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        QJsonObject lib = smallLibrary();
        lib["rev"] = 0;
        s.applyLibrary(lib);
        auto* m = qobject_cast<LibraryTrackModel*>(s.tracks());
        const int role = Qt::UserRole + 1 + 9;   // kTrackRoles: channelId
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

    // A like adds one row and takes it away again: rows inserted and removed, never a reset,
    // so the list keeps its place.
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

    // A delta that says where its tracks now stand moves only those rows: no reset, no new query.
    void aDeltaPlacesItsRows() {
        LibraryStore s(sidecar_, settings_);
        int asked = 0;
        useLocalOrder(s, &asked);
        QJsonObject lib = smallLibrary();
        lib["rev"] = 3;
        s.applyLibrary(lib);
        QCOMPARE(asked, 1);
        auto* m = qobject_cast<LibraryTrackModel*>(s.tracks());
        QCOMPARE(m->order(), (QStringList{"t4", "t3", "t2", "t1"}));   // newest first
        QSignalSpy reset(m, &QAbstractItemModel::modelReset);
        QJsonObject t1 = track("t1", "Charlie", "Gamma", 10);   // now the newest
        s.applyDelta({{"rev", 4},
                      {"tracks", QJsonObject{{"upsert", QJsonArray{track("t5", "Echo", "", 5), t1}},
                                             {"remove", QJsonArray{"t3"}}}},
                      {"order", QJsonObject{{"view", "addedAt|0|"},
                                            {"at", QJsonArray{QJsonArray{"t5", 1}, QJsonArray{"t1", 0}}}}}});
        QCOMPARE(m->order(), (QStringList{"t1", "t5", "t4", "t2"}));
        QCOMPARE(asked, 1);
        QCOMPARE(reset.count(), 0);
        QCOMPARE(m->get(1)["trackId"].toString(), QStringLiteral("t5"));
        // places for another question than the page's: the order is asked for again
        s.applyDelta({{"rev", 5},
                      {"tracks", QJsonObject{{"upsert", QJsonArray{track("t6", "Foxtrot", "", 6)}}, {"remove", QJsonArray{}}}},
                      {"order", QJsonObject{{"view", "title|1|"}, {"at", QJsonArray{QJsonArray{"t6", 3}}}}}});
        QCOMPARE(asked, 2);
        QCOMPARE(m->order().first(), QStringLiteral("t1"));
        QVERIFY(m->order().contains(QStringLiteral("t6")));
    }

    // A library/delta of the next revision changes the rows it names and nothing else.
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
        QCOMPARE(m->get(0)["trackId"].toString(), QStringLiteral("t5"));   // newest first
        // the album card follows a track added to it
        auto* al = qobject_cast<JsonRowModel*>(s.albums());
        int beta = -1;
        for (int i = 0; i < al->count(); ++i) if (al->get(i)["album"].toString() == QStringLiteral("Beta")) beta = i;
        QVERIFY(beta >= 0);
        QCOMPARE(al->get(beta)["trackCount"].toInt(), 2);

        // a delta already held, or one after a gap, changes nothing here
        s.applyDelta({{"rev", 6}, {"tracks", QJsonObject{{"upsert", QJsonArray{}}, {"remove", QJsonArray{"t1"}}}}});
        QVERIFY(s.isInLibrary(QStringLiteral("t1")));
        s.applyDelta({{"rev", 9}, {"tracks", QJsonObject{{"upsert", QJsonArray{}}, {"remove", QJsonArray{"t1"}}}}});
        QVERIFY(s.isInLibrary(QStringLiteral("t1")));
    }

    // Duplicate ids: the first entry answers.
    void duplicateIdAnswersFirst() {
        LibraryStore s(sidecar_, settings_);
        useLocalOrder(s);
        s.applyLibrary({{"tracks", QJsonArray{track("d", "First", "", 1),
                                              track("d", "Second", "", 2, true)}},
                        {"playlists", QJsonArray{}}});
        QCOMPARE(s.playable(QStringLiteral("d"))["title"].toString(), QStringLiteral("First"));
        QVERIFY(!s.isDownloaded(QStringLiteral("d")));
    }

    // A 5,000-track playlist in a 20,000-track library opens on a click.
    void bigPlaylistIsFast() {
        QJsonArray ts;
        QStringList ids;
        for (int i = 0; i < 20000; ++i) {
            const QString id = QStringLiteral("id%1").arg(i, 6, 10, QLatin1Char('0'));
            ts.append(track(id, "T" + id, "", i));
            if (i % 4 == 0) ids << id;
        }
        std::reverse(ids.begin(), ids.end());   // the worst case for a front-to-back scan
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

    // Play All plays the tracks as the page lists them: sorted, and filtered
    // while a filter is set.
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
        QCOMPARE(ids(s.allTracks()).size(), 4);   // Settings' Download all ignores the filter
    }
    // Add to playlist lists every playlist whatever the Library filter holds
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
    // Local art that is gone falls to the next source, so a moved download
    // folder shows the web thumbnail instead of nothing.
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
    // Now Playing asks for thumbs/<id>-large.jpg only once it is on disk.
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

    // A track's picture: its linked file, else its downloaded one, else YouTube's;
    // a file that is gone falls through, and the delay belongs to the linked file.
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
        QCOMPARE(changed.count(), 2);                  // the same source again is no change

        QFile::remove(mine);                           // a drive that is away
        QCOMPARE(s.videoFor("F5V5fxKVLXo").path, down);
        QCOMPARE(s.videoFor("F5V5fxKVLXo").offsetMs, 0);
        QFile::remove(down);
        QVERIFY(s.videoFor("F5V5fxKVLXo").path.isEmpty());
        QVERIFY(s.videoFor("nope").path.isEmpty());
        cfg.remove();
    }

    // A nudge changes the delay at once and never rebuilds the lists.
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
        QCOMPARE(resets.count(), 0);
        s.setVideoOffset(QStringLiteral("t1"), 9999999);
        QCOMPARE(s.videoFor("t1").offsetMs, 600000);
    }
};

QTEST_MAIN(TstLibraryStore)
#include "tst_librarystore.moc"
