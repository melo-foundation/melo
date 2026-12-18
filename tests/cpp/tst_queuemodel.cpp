#include <QtTest>
#include <QProcess>
#include <QCoreApplication>
#include <cstdio>
#include <QSignalSpy>
#include "QueueModel.h"
#include "Track.h"

class TstQueueModel : public QObject {
    Q_OBJECT
    static QList<Track> tracks(int n) {
        QList<Track> v;
        for (int i = 0; i < n; ++i)
            v << Track{QStringLiteral("id%1").arg(i), QStringLiteral("t%1").arg(i), {}, 0, {}, {}};
        return v;
    }

private slots:
    void queueRowsCarryChannelIds() {
        const QString a = QStringLiteral("UCaaaaaaaaaaaaaaaaaaaaaa"), b = QStringLiteral("UCbbbbbbbbbbbbbbbbbbbbbb");
        const Track fromArrays = Track::fromJson(QJsonObject{
            {"id", "v1"}, {"channelId", a},
            {"artists", QJsonArray{"A", "B"}}, {"artistIds", QJsonArray{a, b}}});
        const Track fromLines = Track::fromJson(QJsonObject{
            {"id", "v2"}, {"artists", "A\nB"}, {"artistIds", a + "\n" + b}});
        const Track unpaired = Track::fromJson(QJsonObject{
            {"id", "v3"}, {"artists", "A\nB"}, {"artistIds", a}});
        QCOMPARE(fromLines.artistIds, (QStringList{a, b}));
        QVERIFY(unpaired.artists.isEmpty() && unpaired.artistIds.isEmpty());
        QCOMPARE(Track::fromJson(fromArrays.toJson()).artistIds, fromArrays.artistIds);
        QCOMPARE(Track::fromJson(fromArrays.toJson()).channelId, a);
        QVERIFY(!Track::fromJson(QJsonObject{{"id", "v4"}}).toJson().contains("channelId"));

        QueueModel q;
        q.setQueue({fromArrays}, 0);
        const auto roles = q.roleNames();
        const QModelIndex i = q.index(0);
        QCOMPARE(q.data(i, roles.key("channelId")).toString(), a);
        QCOMPARE(q.data(i, roles.key("artistIds")).toStringList(), (QStringList{a, b}));
        QCOMPARE(q.data(i, roles.key("artists")).toStringList(), (QStringList{"A", "B"}));
    }

    void playableRoleFollowsTrack() {
        const Track marked = Track::fromJson(QJsonObject{{"id", "nocopy:ab12"}, {"title", "T"}, {"playable", false}});
        const Track plain = Track::fromJson(QJsonObject{{"id", "v1"}, {"title", "U"}});
        QVERIFY(!marked.playable);
        QVERIFY(plain.playable);
        QCOMPARE(marked.toJson().value("playable"), QJsonValue(false));
        QVERIFY(!plain.toJson().contains("playable"));
        QCOMPARE(Track::fromJson(marked.toJson()).playable, false);

        QueueModel q;
        q.setQueue({plain, marked}, 0);
        const int role = q.roleNames().key("playable");
        QVERIFY(role > 0);
        QCOMPARE(q.data(q.index(0), role).toBool(), true);
        QCOMPARE(q.data(q.index(1), role).toBool(), false);

        bool off = false;
        q.setPlayable([&off](const Track& t) { return t.playable && !(off && t.id == QLatin1String("v1")); });
        QCOMPARE(q.data(q.index(0), role).toBool(), true);
        QSignalSpy changed(&q, &QAbstractItemModel::dataChanged);
        off = true;
        q.playableChanged();
        QCOMPARE(changed.size(), 1);
        QCOMPARE(changed.first().at(0).toModelIndex().row(), 0);
        QCOMPARE(changed.first().at(1).toModelIndex().row(), 1);
        QCOMPARE(q.data(q.index(0), role).toBool(), false);
        QCOMPARE(q.data(q.index(1), role).toBool(), false);
    }

    void trackKeepsItsAlbumKey() {
        const Track a = Track::fromJson(QJsonObject{{"id", "v1"}, {"albumKey", "ytm:MPREb_abc"}, {"albumIndex", 3}});
        QCOMPARE(a.albumKey, QString("ytm:MPREb_abc"));
        QCOMPARE(a.albumIndex, 3);
        QCOMPARE(a.toJson().value("albumKey").toString(), QString("ytm:MPREb_abc"));
        QCOMPARE(Track::fromJson(a.toJson()).albumKey, a.albumKey);
        QCOMPARE(Track::fromJson(a.toJson()).albumIndex, 3);
        const Track plain = Track::fromJson(QJsonObject{{"id", "v2"}});
        QVERIFY(plain.albumKey.isEmpty());
        QCOMPARE(plain.albumIndex, -1);
        QVERIFY(!plain.toJson().contains("albumKey"));
        QVERIFY(!plain.toJson().contains("albumIndex"));
        QueueModel q;
        q.setQueue({a, plain}, 0);
        QCOMPARE(q.at(0).albumKey, a.albumKey);
        QVERIFY(q.at(1).albumKey.isEmpty());
    }

    void movedRowsLeaveTheirAlbumRun() {
        QList<Track> album;
        for (int i = 0; i < 6; ++i) {
            Track t = Track::fromJson(QJsonObject{{"id", QStringLiteral("a%1").arg(i)}, {"albumKey", "album:Some Album"}});
            album << t;
        }
        QueueModel q;
        q.setQueue(album, 1);
        q.move(4, 2);
        QVERIFY(q.at(2).albumKey.isEmpty());
        QCOMPARE(q.at(2).id, QString("a4"));
        for (int i : {0, 1, 3, 4, 5}) QCOMPARE(q.at(i).albumKey, QString("album:Some Album"));
        q.shuffleUpcoming();
        QCOMPARE(q.at(0).albumKey, QString("album:Some Album"));
        QCOMPARE(q.at(1).albumKey, QString("album:Some Album"));
        for (int i = 2; i < q.count(); ++i) QVERIFY2(q.at(i).albumKey.isEmpty(), qPrintable(q.at(i).id));
    }

    void removingThePlayingLastRowLeavesTheIndexInRange() {
        QueueModel q;
        q.setQueue(tracks(3), 2);
        QCOMPARE(q.currentIndex(), 2);
        q.removeAt(2);
        QCOMPARE(q.count(), 2);
        QVERIFY2(q.currentIndex() < q.count(),
                 qPrintable(QStringLiteral("currentIndex %1 is past the end of a %2-row queue")
                                .arg(q.currentIndex()).arg(q.count())));
        QVERIFY(q.currentIndex() >= -1);
    }

    void removingTheOnlyRowLeavesNothingSelected() {
        QueueModel q;
        q.setQueue(tracks(1), 0);
        q.removeAt(0);
        QCOMPARE(q.count(), 0);
        QCOMPARE(q.currentIndex(), -1);
    }

    void removingBeforeTheCurrentRowShiftsIt() {
        QueueModel q;
        q.setQueue(tracks(4), 3);
        q.removeAt(0);
        QCOMPARE(q.currentIndex(), 2);
        QCOMPARE(q.count(), 3);
    }

    void shuffleDiffersAcrossFreshProcesses() {
        QSet<QString> orders;
        for (int run = 0; run < 4; ++run) {
            QProcess p;
            p.start(QCoreApplication::applicationFilePath(), {"--shuffle-once"});
            QVERIFY2(p.waitForFinished(10000), "the child did not finish");
            const QString out = QString::fromLatin1(p.readAllStandardOutput()).trimmed();
            QVERIFY2(!out.isEmpty(), "the child printed no order");
            orders.insert(out);
        }
        QVERIFY2(orders.size() > 1,
                 "four cold starts shuffled the same queue into the same order — "
                 "the generator is unseeded");
    }

    void shuffleKeepsTheCurrentRowPutAndLosesNothing() {
        QueueModel q;
        q.setQueue(tracks(8), 2);
        const QString before = q.data(q.index(2), QueueModel::IdRole).toString();
        q.shuffleUpcoming();
        QCOMPARE(q.count(), 8);
        QCOMPARE(q.data(q.index(2), QueueModel::IdRole).toString(), before);
        QSet<QString> ids;
        for (int i = 0; i < q.count(); ++i)
            ids.insert(q.data(q.index(i), QueueModel::IdRole).toString());
        QCOMPARE(ids.size(), 8);
    }

    void shownNamesReachEveryRowOfTheTrack() {
        QueueModel q;
        QList<Track> v = tracks(3);
        v << v[0];
        q.setQueue(v, 0);
        QSignalSpy changed(&q, &QAbstractItemModel::dataChanged);
        q.setShown(v[0].id, QStringLiteral("Song"), QStringLiteral("The Artist"));
        QCOMPARE(changed.size(), 2);
        for (int r : {0, 3}) {
            QCOMPARE(q.data(q.index(r), QueueModel::ShownTitleRole).toString(), QStringLiteral("Song"));
            QCOMPARE(q.data(q.index(r), QueueModel::ShownArtistRole).toString(), QStringLiteral("The Artist"));
        }
        QVERIFY(q.data(q.index(1), QueueModel::ShownTitleRole).toString().isEmpty());
        q.setShown(v[0].id, QStringLiteral("Song"), QStringLiteral("The Artist"));
        QCOMPARE(changed.size(), 2);
    }
};
int main(int argc, char** argv) {
    QCoreApplication app(argc, argv);
    for (int i = 1; i < argc; ++i) {
        if (QString::fromLatin1(argv[i]) != QStringLiteral("--shuffle-once")) continue;
        QueueModel q;
        QList<Track> v;
        for (int n = 0; n < 8; ++n)
            v << Track{QStringLiteral("id%1").arg(n), QStringLiteral("t%1").arg(n), {}, 0, {}, {}};
        q.setQueue(v, 0);
        q.shuffleUpcoming();
        QString order;
        for (int r = 0; r < q.count(); ++r)
            order += q.data(q.index(r), QueueModel::IdRole).toString() + ",";
        std::fputs(qPrintable(order + "\n"), stdout);
        return 0;
    }
    TstQueueModel tc;
    return QTest::qExec(&tc, argc, argv);
}
#include "tst_queuemodel.moc"
