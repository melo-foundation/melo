#include <QJsonArray>
#include <QJsonObject>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QtTest>

#include "SidecarService.h"
#include "SubscriptionReader.h"
#include "SubscriptionStore.h"

// SubscriptionReader over subs/list, subs/feed and subs/reader replies handed
// in directly; the sidecar never starts.
class TstSubscriptionReader : public QObject {
    Q_OBJECT
    QTemporaryDir dir_;
    SidecarService* sidecar_ = nullptr;
    static constexpr double kNow = 1'800'000'000'000.0;
    static constexpr double kDay = 86'400'000.0;

    static QString ch(int n) { return QStringLiteral("UC") + QString::number(n).rightJustified(22, 'x'); }
    static QJsonObject list(const QString& key, int channels = 3) {
        QJsonArray rows;
        const char* names[] = {"Oasis", "Veritasium", "NASA", "Daft Punk"};
        for (int i = 1; i <= channels; ++i)
            rows.append(QJsonObject{{"id", ch(i)}, {"name", names[(i - 1) % 4]}, {"origin", "melo"}, {"hidden", false}});
        return {{"identity", QJsonObject{{"kind", key.section(':', 0, 0)}, {"key", key}}}, {"signedIn", false}, {"rows", rows}};
    }
    static QJsonObject item(const QString& id, int chan, double ageDays, QJsonObject extra = {}) {
        QJsonObject o{{"id", id}, {"title", "T " + id}, {"channel", "C"}, {"channelId", ch(chan)},
                      {"subscriptionId", ch(chan)}, {"publishedAt", kNow - ageDays * kDay}, {"duration", 200}};
        for (auto it = extra.begin(); it != extra.end(); ++it) o.insert(it.key(), it.value());
        return o;
    }
    // channel 1: a day old, three days old, a Short, a month old; channel 2: a live, an upcoming; 3: a video
    static QJsonObject feed() {
        return {{"items", QJsonArray{
            item("vid1aaaaaaa", 1, 1), item("vid2aaaaaaa", 2, 1.5, {{"live", true}}),
            item("vid3aaaaaaa", 1, 3), item("vid4aaaaaaa", 3, 4),
            item("vid5aaaaaaa", 1, 5, {{"short", true}}), item("vid6aaaaaaa", 2, 0.5, {{"upcoming", true}}),
            item("vid7aaaaaaa", 1, 30)}}};
    }
    struct Fixture {
        SubscriptionStore store;
        SubscriptionReader* r;
        explicit Fixture(SidecarService* s, const QString& key = "guest:A", const QJsonObject& state = {})
            : store(s), r(qobject_cast<SubscriptionReader*>(store.reader())) {
            r->setOfflineForTest(true);
            r->setNowForTest(kNow);
            store.applyList(list(key));
            store.applyFeed(feed());
            r->applyState(key, state);
            if (!state.contains("filter")) r->setFilter("all");
        }
        JsonRowModel* items() { return qobject_cast<JsonRowModel*>(r->items()); }
        JsonRowModel* side() { return qobject_cast<JsonRowModel*>(r->sidebar()); }
        QStringList ids() {
            QStringList out;
            for (int i = 0; i < items()->count(); ++i) out << items()->get(i)["videoId"].toString().left(4);
            return out;
        }
        QVariantMap sideRow(const QString& key) {
            for (int i = 0; i < side()->count(); ++i) if (side()->get(i)["key"] == key) return side()->get(i);
            return {};
        }
    };

private slots:
    void initTestCase() {
        QVERIFY(dir_.isValid());
        qputenv("MELO_CONFIG_DIR", dir_.path().toLocal8Bit());
        sidecar_ = new SidecarService(this);
    }

    // a channel first met counts its last week; upcoming and older items are not new
    void firstVisitCountsTheLastWeek() {
        Fixture f(sidecar_);
        QCOMPARE(f.r->newIn("c:" + ch(1)), 3);   // 1, 3 and the Short; not the month-old one
        QCOMPARE(f.r->newIn("c:" + ch(2)), 1);   // the live one; never the upcoming one
        QCOMPARE(f.r->newIn("c:" + ch(3)), 1);
        QCOMPARE(f.r->newTotal(), 5);
        QCOMPARE(f.sideRow("all")["count"].toInt(), 5);
        QCOMPARE(f.sideRow("c:" + ch(1))["count"].toInt(), 3);
        // a filter does not change the counts
        f.r->setFilter("videos");
        QCOMPARE(f.sideRow("c:" + ch(1))["count"].toInt(), 3);
        f.r->setFilter("all");
        QVERIFY(!f.r->isNew("vid7aaaaaaa"));
        QVERIFY(!f.r->isNew("vid6aaaaaaa"));
    }

    // the feed opens on Videos
    void theFilterStartsOnVideos() {
        SubscriptionStore store(sidecar_);
        auto* r = qobject_cast<SubscriptionReader*>(store.reader());
        r->applyState("guest:A", {});
        QCOMPARE(r->filter(), QStringLiteral("videos"));
    }

    void sidebarOrder() {
        Fixture f(sidecar_);
        f.r->createGroup("Music");
        QStringList keys;
        for (int i = 0; i < f.side()->count(); ++i) keys << f.side()->get(i)["kind"].toString();
        QCOMPARE(keys, (QStringList{"all", "head", "group", "head", "channel", "channel", "channel"}));
        // channels by name: NASA, Oasis, Veritasium
        QCOMPARE(f.side()->get(4)["label"].toString(), QStringLiteral("NASA"));
        QCOMPARE(f.side()->get(5)["label"].toString(), QStringLiteral("Oasis"));
    }

    void groupsCreateRenameReorderDelete() {
        Fixture f(sidecar_);
        QSignalSpy state(f.r, &SubscriptionReader::stateChanged);
        const QString music = f.r->createGroup("  Music ");
        const QString talk = f.r->createGroup("Talk");
        QVERIFY(!music.isEmpty() && !talk.isEmpty());
        QVERIFY(f.r->createGroup("music").isEmpty());   // a name in use
        QVERIFY(f.r->createGroup("   ").isEmpty());
        QCOMPARE(f.r->groups().size(), 2);
        QCOMPARE(f.r->groups()[0].toMap()["name"].toString(), QStringLiteral("Music"));
        QVERIFY(f.r->renameGroup(music, "Rock"));
        QVERIFY(!f.r->renameGroup(music, "talk"));
        f.r->moveGroup(talk, 0);
        QCOMPARE(f.r->groups()[0].toMap()["name"].toString(), QStringLiteral("Talk"));
        f.r->select("g:" + talk);
        f.r->deleteGroup(talk);
        QCOMPARE(f.r->groups().size(), 1);
        QCOMPARE(f.r->selection(), QStringLiteral("all"));
        QVERIFY(state.count() >= 5);
    }

    // a channel may sit in several groups; a group counts and shows only its channels
    void channelsInGroups() {
        Fixture f(sidecar_);
        const QString a = f.r->createGroup("Music"), b = f.r->createGroup("Talk");
        QVERIFY(f.r->addToGroup(a, ch(1)));
        QVERIFY(!f.r->addToGroup(a, ch(1)));
        QVERIFY(f.r->addToGroup(b, ch(1)));
        QVERIFY(f.r->addToGroup(b, ch(3)));
        QCOMPARE(f.r->groupsOf(ch(1)), (QStringList{a, b}));
        QCOMPARE(f.r->newIn("g:" + a), 3);
        QCOMPARE(f.r->newIn("g:" + b), 4);
        QCOMPARE(f.sideRow("g:" + b)["count"].toInt(), 4);
        f.r->select("g:" + b);
        QCOMPARE(f.ids(), (QStringList{"vid1", "vid3", "vid4", "vid5", "vid7"}));
        f.r->removeFromGroup(b, ch(1));
        QCOMPARE(f.ids(), (QStringList{"vid4"}));
    }

    void filtersAndSorts() {
        Fixture f(sidecar_);
        // All is every filter's rows together: Videos, Shorts and Live
        QCOMPARE(f.ids(), (QStringList{"vid6", "vid1", "vid2", "vid3", "vid4", "vid5", "vid7"}));
        f.r->setFilter("videos");
        QCOMPARE(f.ids(), (QStringList{"vid1", "vid3", "vid4", "vid7"}));
        f.r->setFilter("shorts");
        QCOMPARE(f.ids(), (QStringList{"vid5"}));
        f.r->setFilter("live");
        QCOMPARE(f.ids(), (QStringList{"vid6", "vid2"}));
        f.r->setFilter("nonsense");
        QCOMPARE(f.r->filter(), QStringLiteral("live"));
        f.r->setFilter("all");
        f.r->setSort("oldest");
        QCOMPARE(f.ids(), (QStringList{"vid7", "vid5", "vid4", "vid3", "vid2", "vid1", "vid6"}));
        f.r->select("c:" + ch(1));
        QCOMPARE(f.ids(), (QStringList{"vid7", "vid5", "vid3", "vid1"}));
        QCOMPARE(f.r->selectionLabel(), QStringLiteral("Oasis"));
    }

    // a sort flip moves the rows; it does not rebuild them
    void sortKeepsRows() {
        Fixture f(sidecar_);
        QSignalSpy reset(f.items(), &QAbstractItemModel::modelReset);
        QSignalSpy moved(f.items(), &QAbstractItemModel::layoutChanged);
        f.r->setSort("oldest");
        QCOMPARE(reset.count(), 0);
        QCOMPARE(moved.count(), 1);
    }

    void markSeen() {
        Fixture f(sidecar_);
        QCOMPARE(f.r->newInSelection(), 5);
        f.r->markSeen("vid1aaaaaaa");
        QVERIFY(!f.r->isNew("vid1aaaaaaa"));
        QCOMPARE(f.r->newTotal(), 4);
        QCOMPARE(f.items()->get(1)["isNew"].toBool(), false);
        // under a filter only the rows shown are marked
        f.r->setFilter("videos");
        f.r->markSelectionSeen();
        QCOMPARE(f.r->newInSelection(), 0);
        QCOMPARE(f.r->newTotal(), 2);   // the live one and the Short stay new
        f.r->setFilter("all");
        QCOMPARE(f.r->newTotal(), 2);
        f.r->select("c:" + ch(2));
        f.r->markSelectionSeen();
        QCOMPARE(f.r->newIn("c:" + ch(2)), 0);
        QCOMPARE(f.r->newTotal(), 1);
        QVERIFY(f.r->isNew("vid5aaaaaaa"));
        // a new upload after the mark is new again
        QJsonObject fd = feed();
        QJsonArray items = fd["items"].toArray();
        f.r->setNowForTest(kNow + kDay);
        items.prepend(item("vid8aaaaaaa", 2, -0.5));
        fd["items"] = items;
        f.store.applyFeed(fd);
        QCOMPARE(f.r->newIn("c:" + ch(2)), 1);
    }

    void playAllNewIsOldestFirst() {
        Fixture f(sidecar_);
        QStringList ids;
        for (const QVariant& t : f.r->newTracks("c:" + ch(1))) ids << t.toMap()["id"].toString().left(4);
        QCOMPARE(ids, (QStringList{"vid5", "vid3", "vid1"}));
        QCOMPARE(f.r->newTracks("all").size(), 5);
        // the shown rows from one on, without the upcoming one
        QCOMPARE(f.r->shownTracks(0).size(), 6);
        QCOMPARE(f.r->shownTracks(5).size(), 2);
    }

    // an open group lists its channels under it, by name; picking a group opens it
    void openGroupListsItsChannels() {
        Fixture f(sidecar_);
        const QString a = f.r->createGroup("Music"), b = f.r->createGroup("Talk");
        f.r->addToGroup(a, ch(3));
        f.r->addToGroup(a, ch(1));
        const auto kinds = [&] {
            QStringList k;
            for (int i = 0; i < f.side()->count(); ++i) k << f.side()->get(i)["kind"].toString();
            return k;
        };
        QCOMPARE(kinds(), (QStringList{"all", "head", "group", "group", "head", "channel", "channel", "channel"}));
        f.r->select("g:" + a);
        QCOMPARE(kinds(), (QStringList{"all", "head", "group", "member", "member", "group", "head", "channel", "channel", "channel"}));
        QVERIFY(f.side()->get(2)["expanded"].toBool());
        QCOMPARE(f.side()->get(3)["label"].toString(), QStringLiteral("NASA"));
        QCOMPARE(f.side()->get(4)["label"].toString(), QStringLiteral("Oasis"));
        QCOMPARE(f.side()->get(4)["key"].toString(), "c:" + ch(1));
        QCOMPARE(f.side()->get(4)["groupId"].toString(), a);
        QCOMPARE(f.side()->get(4)["count"].toInt(), 3);
        QCOMPARE(f.r->groupAt(b), 1);
        f.r->addToGroup(a, ch(2));
        QCOMPARE(f.side()->get(5)["label"].toString(), QStringLiteral("Veritasium"));
        f.r->setGroupOpen(a, false);
        QCOMPARE(kinds().count("member"), 0);
    }

    // Play all: the long uploads as shown, Shorts and live streams under their own filters
    void playAllFollowsFilterAndSort() {
        Fixture f(sidecar_);
        const auto ids = [&](const QString& key) {
            QStringList out;
            for (const QVariant& t : f.r->playAllTracks(key)) out << t.toMap()["id"].toString().left(4);
            return out;
        };
        QCOMPARE(ids("all"), (QStringList{"vid1", "vid3", "vid4", "vid7"}));
        QCOMPARE(ids("c:" + ch(1)), (QStringList{"vid1", "vid3", "vid7"}));
        f.r->setSort("oldest");
        QCOMPARE(ids("all"), (QStringList{"vid7", "vid4", "vid3", "vid1"}));
        f.r->setFilter("shorts");
        QCOMPARE(ids("all"), QStringList{"vid5"});
        f.r->setFilter("live");
        QCOMPARE(ids("all"), QStringList{"vid2"});
        const QString g = f.r->createGroup("Music");
        f.r->addToGroup(g, ch(3));
        f.r->setFilter("videos");
        QCOMPARE(ids("g:" + g), QStringList{"vid4"});
    }

    // groups and seen marks belong to the identity they were made under
    void seenStatePerIdentity() {
        Fixture f(sidecar_, "guest:A");
        const QString g = f.r->createGroup("Music");
        f.r->addToGroup(g, ch(1));
        f.r->markSelectionSeen();
        QCOMPARE(f.r->newTotal(), 0);
        f.r->setFilter("shorts");
        const QJsonObject savedA = f.r->stateJson();
        QCOMPARE(savedA["filter"].toString(), QStringLiteral("shorts"));

        // switch: guest B starts empty, its own marks a week back
        f.store.applyList(list("guest:B"));
        QVERIFY(!f.r->loaded());
        QCOMPARE(f.r->groups().size(), 0);
        QCOMPARE(f.r->newTotal(), 0);   // nothing is new before its state is read
        f.r->applyState("guest:A", savedA);   // a late reply for the old identity is ignored
        QVERIFY(!f.r->loaded());
        f.r->applyState("guest:B", {});
        QVERIFY(f.r->loaded());
        QCOMPARE(f.r->groups().size(), 0);
        QCOMPARE(f.r->newTotal(), 5);
        QCOMPARE(f.r->filter(), QStringLiteral("videos"));

        // and back: A's group and marks return
        f.store.applyList(list("guest:A"));
        f.r->applyState("guest:A", savedA);
        QCOMPARE(f.r->groups().size(), 1);
        QCOMPARE(f.r->groupsOf(ch(1)), QStringList{g});
        QCOMPARE(f.r->newTotal(), 0);
        QCOMPARE(f.r->filter(), QStringLiteral("shorts"));   // the filter is A's
    }

    void selectionFollowsTheList() {
        Fixture f(sidecar_);
        f.r->select("c:" + ch(3));
        QCOMPARE(f.ids(), (QStringList{"vid4"}));
        f.store.applyList(list("guest:A", 2));   // channel 3 unsubscribed
        QCOMPARE(f.r->selection(), QStringLiteral("all"));
        f.r->select("head:groups");
        QCOMPARE(f.r->selection(), QStringLiteral("all"));
    }

    void stateRoundTrip() {
        Fixture f(sidecar_);
        const QString g = f.r->createGroup("Music");
        f.r->addToGroup(g, ch(2));
        f.r->markSeen("vid1aaaaaaa");
        const QJsonObject s = f.r->stateJson();
        QCOMPARE(s["groups"].toArray().size(), 1);
        QCOMPARE(s["seenItems"].toArray().first().toString(), QStringLiteral("vid1aaaaaaa"));
        QCOMPARE(s["seen"].toObject()[ch(1)].toDouble(), kNow - 7 * kDay);
        Fixture h(sidecar_, "guest:A", s);
        QCOMPARE(h.r->groupsOf(ch(2)), QStringList{g});
        QVERIFY(!h.r->isNew("vid1aaaaaaa"));
    }
};

QTEST_MAIN(TstSubscriptionReader)
#include "tst_subscriptionreader.moc"
