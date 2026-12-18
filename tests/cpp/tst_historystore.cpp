#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QTimeZone>
#include <QtTest>
#include <ctime>
#include <memory>

#include "HistoryStore.h"
#include "LibraryStore.h"
#include "SettingsStore.h"
#include "RpcClient.h"
#include "SidecarService.h"

class TstHistoryStore : public QObject {
    Q_OBJECT
    QTemporaryDir dir_;
    QString log_;
    std::unique_ptr<SidecarService> sidecar_;
    std::unique_ptr<HistoryStore> store_;

    QJsonValue call(const QString& method, const QJsonObject& params = {}) {
        QJsonValue out;
        bool done = false;
        auto* c = sidecar_->call(method, params);
        connect(c, &RpcCall::finished, this, [&](const QJsonValue& r) { out = r; done = true; });
        connect(c, &RpcCall::failed, this, [&](int, const QString&) { done = true; });
        if (!QTest::qWaitFor([&] { return done; }, 5000)) qWarning("no answer to %s", qPrintable(method));
        return out;
    }
    QList<QJsonObject> asked(const QString& method) const {
        QFile f(log_);
        QList<QJsonObject> out;
        if (!f.open(QIODevice::ReadOnly)) return out;
        for (const QByteArray& line : f.readAll().split('\n')) {
            const QJsonObject o = QJsonDocument::fromJson(line).object();
            if (o["m"].toString() == method) out << o["p"].toObject();
        }
        return out;
    }
    static qint64 local(int y, int mo, int d, int h, int mi, int s = 0) {
        return QDateTime(QDate(y, mo, d), QTime(h, mi, s)).toMSecsSinceEpoch();
    }
    static qint64 utc(int y, int mo, int d, int h, int mi) {
        return QDateTime(QDate(y, mo, d), QTime(h, mi), QTimeZone::UTC).toMSecsSinceEpoch();
    }
    static qint64 dst(int days, int h, int mi) {
#ifdef _WIN32
        const QDate day(2026, 11, 1);
#else
        const QDate day(2026, 10, 25);
#endif
        return QDateTime(day.addDays(days), QTime(h, mi), QTimeZone::UTC).toMSecsSinceEpoch();
    }
    void seed(int count, qint64 at, const QString& profile = "none", int first = 1, qint64 step = 60000) {
        call("fake/seed", {{"count", count}, {"at", double(at)}, {"profile", profile}, {"first", first}, {"step", double(step)}});
    }
    void plays(const QList<qint64>& ats) {
        for (int i = 0; i < ats.size(); ++i) seed(1, ats[i], "none", i + 1);
    }
    HistoryStore* store(qint64 now = 0) {
        store_ = std::make_unique<HistoryStore>(sidecar_.get());
        if (now) setNow(now);
        return store_.get();
    }
    void setNow(qint64 ms) {
        store_->setClockForTest([ms] { return QDateTime::fromMSecsSinceEpoch(ms); });
    }
    HistoryRows* rows() { return store_->model(); }
    QVariant role(int row, HistoryRows::Role r) { return rows()->data(rows()->index(row), r); }
    QList<qint64> ids() {
        QList<qint64> out;
        for (int i = 0; i < rows()->count(); ++i) out << role(i, HistoryRows::Id).toLongLong();
        return out;
    }
    QSet<int> changedRows(const QSignalSpy& spy) {
        QSet<int> out;
        for (const auto& a : spy)
            for (int r = a[0].toModelIndex().row(); r <= a[1].toModelIndex().row(); ++r) out.insert(r);
        return out;
    }
    void loaded() { QTRY_VERIFY(!store_->loading()); }

private slots:
    void initTestCase() {
#ifdef _WIN32
        qputenv("TZ", "GMT0BST");
#else
        qputenv("TZ", "Europe/London");
#endif
        tzset();
        QLocale::setDefault(QLocale(QLocale::English, QLocale::UnitedKingdom));
        QVERIFY(dir_.isValid());
        const QString bundle = QStringLiteral(MELO_FAKE_SIDECAR);
        QVERIFY(QFile::exists(bundle));
        log_ = dir_.filePath("requests.log");
        qputenv("MELO_SIDECAR", bundle.toLocal8Bit());
        qputenv("MELO_FAKE_LOG", log_.toLocal8Bit());
        qputenv("MELO_CONFIG_DIR", dir_.filePath("cfg").toLocal8Bit());
        sidecar_ = std::make_unique<SidecarService>();
        sidecar_->start();
        QTRY_VERIFY_WITH_TIMEOUT(sidecar_->ready(), 10000);
    }
    void init() {
        store_.reset();
        call("fake/set", {{"plays", QJsonArray{}}, {"failPage", false}, {"failProfiles", false}, {"slowPage", QJsonValue()}});
        QLocale::setDefault(QLocale(QLocale::English, QLocale::UnitedKingdom));
    }
    void cleanupTestCase() { store_.reset(); sidecar_.reset(); }

    void pagesInOrderWithoutRepeats() {
        seed(450, local(2026, 12, 16, 10, 0));
        const int before = int(asked("history/page").size());
        auto* s = store();
        s->refresh();
        QTRY_COMPARE(rows()->count(), 200);
        loaded();
        QVERIFY(s->more());
        s->loadMore();
        s->loadMore();
        QTRY_COMPARE(rows()->count(), 400);
        loaded();
        s->loadMore();
        QTRY_COMPARE(rows()->count(), 450);
        loaded();
        QVERIFY(!s->more());
        s->loadMore();
        QCOMPARE(int(asked("history/page").size()) - before, 3);
        const auto pages = asked("history/page").mid(before);
        QCOMPARE(pages[0]["limit"].toInt(), 200);
        QVERIFY(!pages[0].contains("before"));
        QCOMPARE(pages[1]["before"].toObject()["id"].toInt(), 200);
        QSet<qint64> ids;
        double last = 1e300;
        for (int i = 0; i < rows()->count(); ++i) {
            ids.insert(role(i, HistoryRows::Id).toLongLong());
            const double at = role(i, HistoryRows::At).toDouble();
            QVERIFY(at <= last);
            last = at;
        }
        QCOMPARE(ids.size(), 450);
    }

    void aViewFetchesTheNextPage() {
        seed(250, local(2026, 12, 16, 10, 0));
        store()->refresh();
        QTRY_COMPARE(rows()->count(), 200);
        loaded();
        QVERIFY(rows()->canFetchMore({}));
        rows()->fetchMore({});
        QVERIFY(!rows()->canFetchMore({}));
        QTRY_COMPARE(rows()->count(), 250);
        loaded();
        QVERIFY(!rows()->canFetchMore({}));
    }

    void aProfilesFirstPageAsksForNoSecond() {
        seed(450, local(2026, 12, 16, 10, 0));
        auto* s = store();
        s->refresh();
        QTRY_COMPARE(rows()->count(), 200);
        loaded();
        connect(rows(), &QAbstractItemModel::modelReset, this, [this] {
            if (rows()->canFetchMore({})) rows()->fetchMore({});
        });
        const int before = int(asked("history/page").size());
        s->setProfile(QStringLiteral("none"));
        QTRY_COMPARE(int(asked("history/page").size()), before + 1);
        loaded();
        QTest::qWait(200);
        QCOMPARE(int(asked("history/page").size()), before + 1);
        QCOMPARE(rows()->count(), 200);
        QVERIFY(rows()->canFetchMore({}));
    }

    void groupsFollowTheLocalClock() {
        plays({local(2026, 12, 16, 9, 0), local(2026, 12, 15, 23, 0), local(2026, 12, 14, 8, 0),
               local(2026, 12, 10, 12, 0), local(2026, 11, 20, 18, 30), local(2026, 11, 3, 7, 0),
               local(2025, 12, 20, 18, 30)});
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->refresh();
        QTRY_COMPARE(rows()->count(), 7);
        const QStringList groups{"Today", "Yesterday", "This week", "Last week", "November 2026", "November 2026",
                                 "December 2025"};
        for (int i = 0; i < 7; ++i) QCOMPARE(role(i, HistoryRows::Group).toString(), groups[i]);
        QCOMPARE(role(0, HistoryRows::When).toString(), QString("09:00"));
        QCOMPARE(role(1, HistoryRows::When).toString(), QString("23:00"));
        QCOMPARE(role(2, HistoryRows::When).toString(), QString("Mon 08:00"));
        QCOMPARE(role(3, HistoryRows::When).toString(), QString("10 Dec 2026"));
        QCOMPARE(role(4, HistoryRows::When).toString(), QString("20 Nov 2026"));
        QCOMPARE(role(4, HistoryRows::Group).toString().constData(), role(5, HistoryRows::Group).toString().constData());
    }

    void labelsAreEnglishInAnyLocale() {
        QLocale::setDefault(QLocale(QLocale::German, QLocale::Germany));
        plays({local(2026, 12, 14, 8, 0), local(2026, 11, 20, 18, 30)});
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->refresh();
        QTRY_COMPARE(rows()->count(), 2);
        QCOMPARE(role(0, HistoryRows::When).toString(), QString("Mon 08:00"));
        QCOMPARE(role(1, HistoryRows::Group).toString(), QString("November 2026"));
        QCOMPARE(role(1, HistoryRows::When).toString(), QString("20 Nov 2026"));
    }

    void theDayBeginsAtMidnightExactly() {
        const qint64 midnight = QDateTime(QDate(2026, 12, 16), QTime(0, 0)).toMSecsSinceEpoch();
        plays({midnight, midnight - 1});
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->refresh();
        QTRY_COMPARE(rows()->count(), 2);
        QCOMPARE(role(0, HistoryRows::Group).toString(), QString("Today"));
        QCOMPARE(role(0, HistoryRows::When).toString(), QString("00:00"));
        QCOMPARE(role(1, HistoryRows::Group).toString(), QString("Yesterday"));
        QCOMPARE(role(1, HistoryRows::When).toString(), QString("23:59"));
    }

    void aPlayDatedAfterTodayShowsItsDate() {
        plays({local(2026, 12, 18, 9, 0), local(2026, 12, 16, 9, 0)});
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->refresh();
        QTRY_COMPARE(rows()->count(), 2);
        QCOMPARE(role(0, HistoryRows::Group).toString(), QString("Today"));
        QCOMPARE(role(0, HistoryRows::When).toString(), QString("18 Dec 2026"));
    }

    void aWeekAcrossNewYear() {
        plays({local(2027, 1, 1, 9, 0), local(2026, 12, 31, 9, 0), local(2026, 12, 28, 9, 0), local(2026, 12, 27, 9, 0),
               local(2026, 12, 21, 9, 0), local(2026, 12, 20, 9, 0)});
        auto* s = store(local(2027, 1, 1, 10, 0));
        s->refresh();
        QTRY_COMPARE(rows()->count(), 6);
        const QStringList groups{"Today", "Yesterday", "This week", "Last week", "Last week", "December 2026"};
        for (int i = 0; i < 6; ++i) QCOMPARE(role(i, HistoryRows::Group).toString(), groups[i]);
    }

    void theWeekStartsOnTheLocalesFirstDay() {
        QLocale::setDefault(QLocale(QLocale::English, QLocale::UnitedStates));
        plays({local(2026, 12, 13, 12, 0), local(2026, 12, 12, 12, 0)});
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->refresh();
        QTRY_COMPARE(rows()->count(), 2);
        QCOMPARE(role(0, HistoryRows::Group).toString(), QString("This week"));
        QCOMPARE(role(1, HistoryRows::Group).toString(), QString("Last week"));
    }

    void midnightRegroupsInPlace() {
        plays({local(2026, 12, 16, 9, 0), local(2026, 12, 15, 23, 0), local(2026, 12, 14, 8, 0),
               local(2026, 11, 20, 18, 30)});
        auto* s = store(local(2026, 12, 16, 23, 59, 30));
        s->refresh();
        QTRY_COMPARE(rows()->count(), 4);
        loaded();
        QCOMPARE(s->clockTimerMsForTest(), 30000);
        QSignalSpy reset(rows(), &QAbstractItemModel::modelReset);
        QSignalSpy changed(rows(), &QAbstractItemModel::dataChanged);
        setNow(local(2026, 12, 17, 0, 0, 1));
        s->checkClockForTest();
        QCOMPARE(reset.count(), 0);
        QCOMPARE(changedRows(changed), (QSet<int>{0, 1}));
        QCOMPARE(s->relabelledForTest(), 3);
        QCOMPARE(role(0, HistoryRows::Group).toString(), QString("Yesterday"));
        QCOMPARE(role(1, HistoryRows::Group).toString(), QString("This week"));
        QCOMPARE(role(1, HistoryRows::When).toString(), QString("Tue 23:00"));
        QCOMPARE(role(2, HistoryRows::Group).toString(), QString("This week"));
    }

    void aDstChangeKeepsTheDay() {
        plays({dst(-1, 23, 30) , dst(-1, 22, 30) });
        QCOMPARE(QDateTime::fromMSecsSinceEpoch(dst(0, 0, 30)).time(), QTime(1, 30));
        QCOMPARE(QDateTime::fromMSecsSinceEpoch(dst(0, 1, 30)).time(), QTime(1, 30));
        auto* s = store(dst(0, 0, 30));
        s->refresh();
        QTRY_COMPARE(rows()->count(), 2);
        loaded();
        QSignalSpy changed(rows(), &QAbstractItemModel::dataChanged);
        setNow(dst(0, 1, 30));
        s->checkClockForTest();
        QCOMPARE(changed.count(), 0);
        QCOMPARE(s->relabelledForTest(), 2);
        setNow(dst(0, 23, 30));
        s->checkClockForTest();
        QCOMPARE(changed.count(), 0);
        QCOMPARE(role(0, HistoryRows::Group).toString(), QString("Today"));
        QCOMPARE(role(0, HistoryRows::When).toString(), QString("00:30"));
        QCOMPARE(role(1, HistoryRows::Group).toString(), QString("Yesterday"));
        QCOMPARE(s->clockTimerMsForTest(), 60000);
        setNow(dst(1, 0, 0) + 1000);
        s->checkClockForTest();
        QCOMPARE(role(0, HistoryRows::Group).toString(), QString("Yesterday"));
        QCOMPARE(role(1, HistoryRows::Group).toString(), QString("Last week"));
    }

    void aNewPlayIsInsertedAtTheTop() {
        seed(5, local(2026, 12, 16, 9, 0));
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->refresh();
        QTRY_COMPARE(rows()->count(), 5);
        loaded();
        QSignalSpy inserted(rows(), &QAbstractItemModel::rowsInserted);
        QSignalSpy reset(rows(), &QAbstractItemModel::modelReset);
        call("fake/add", {{"id", 100}, {"at", double(local(2026, 12, 16, 9, 59))}});
        QTRY_COMPARE(rows()->count(), 6);
        QCOMPARE(inserted.count(), 1);
        QCOMPARE(inserted[0][1].toInt(), 0);
        QCOMPARE(inserted[0][2].toInt(), 0);
        QCOMPARE(reset.count(), 0);
        QCOMPARE(role(0, HistoryRows::Id).toLongLong(), 100);
        QCOMPARE(role(0, HistoryRows::Group).toString(), QString("Today"));
        QCOMPARE(role(1, HistoryRows::Id).toLongLong(), 1);
    }

    void aProfileFilterAsksForThatProfile() {
        seed(3, local(2026, 12, 16, 9, 0), "guest:Work", 1);
        seed(3, local(2026, 12, 16, 8, 0), "none", 11);
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->refresh();
        QTRY_COMPARE(rows()->count(), 6);
        QTRY_COMPARE(s->profiles(), (QStringList{"guest:Work", "none"}));
        loaded();
        QSignalSpy profileChanged(s, &HistoryStore::profileChanged);
        s->setProfile("guest:Work");
        QCOMPARE(profileChanged.count(), 1);
        QTRY_COMPARE(rows()->count(), 3);
        loaded();
        QCOMPARE(asked("history/page").last()["profile"].toString(), QString("guest:Work"));
        call("fake/add", {{"id", 100}, {"at", double(local(2026, 12, 16, 9, 59))}, {"profile", "none"}});
        call("fake/add", {{"id", 101}, {"at", double(local(2026, 12, 16, 9, 59))}, {"profile", "guest:Work"}});
        QTRY_COMPARE(rows()->count(), 4);
        QCOMPARE(role(0, HistoryRows::Id).toLongLong(), 101);
        QCOMPARE(role(0, HistoryRows::Profile).toString(), QString("guest:Work"));
        s->setProfile("");
        QTRY_COMPARE(rows()->count(), 8);
        QVERIFY(!asked("history/page").last().contains("profile")
                || asked("history/page").last()["profile"].toString().isEmpty());
    }

    void aPlayUnderANewProfileAddsItToTheFilter() {
        seed(2, local(2026, 12, 16, 9, 0), "none");
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->refresh();
        QTRY_COMPARE(s->profiles(), QStringList{"none"});
        call("fake/add", {{"id", 100}, {"at", double(local(2026, 12, 16, 9, 59))}, {"profile", "guest:Work"}});
        QTRY_COMPARE(s->profiles(), (QStringList{"guest:Work", "none"}));
    }

    void aRenamedProfileKeepsItsFilterAndRows() {
        seed(3, local(2026, 12, 16, 9, 0), "guest:Old", 1);
        seed(2, local(2026, 12, 16, 8, 0), "none", 11);
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->refresh();
        QTRY_COMPARE(s->profiles(), (QStringList{"guest:Old", "none"}));
        loaded();
        s->setProfile("guest:Old");
        QTRY_COMPARE(rows()->count(), 3);
        loaded();
        call("fake/rename", {{"from", "guest:Old"}, {"to", "guest:New"}});
        QTRY_COMPARE(s->profile(), QString("guest:New"));
        QTRY_COMPARE(s->profiles(), (QStringList{"guest:New", "none"}));
        loaded();
        QCOMPARE(rows()->count(), 3);
        QCOMPARE(role(0, HistoryRows::Profile).toString(), QString("guest:New"));
    }

    void clearedEmptiesTheList() {
        seed(5, local(2026, 12, 16, 9, 0), "guest:Work");
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->refresh();
        QTRY_COMPARE(rows()->count(), 5);
        loaded();
        s->setProfile("guest:Work");
        loaded();
        QSignalSpy removed(rows(), &QAbstractItemModel::rowsRemoved);
        QSignalSpy profiles(s, &HistoryStore::profilesChanged);
        s->clear();
        QTRY_COMPARE(rows()->count(), 0);
        call("fake/set", {});
        QCOMPARE(removed.count(), 1);
        QCOMPARE(profiles.count(), 1);
        QTRY_COMPARE(s->profiles(), QStringList{});
        QCOMPARE(s->profile(), QString());
        QVERIFY(!s->more());
        QCOMPARE(asked("history/clear").size() > 0, true);
    }

    void aRemovedPlayLeavesInPlace() {
        seed(5, local(2026, 12, 16, 9, 0));
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->refresh();
        QTRY_COMPARE(rows()->count(), 5);
        loaded();
        QSignalSpy removed(rows(), &QAbstractItemModel::rowsRemoved);
        QSignalSpy reset(rows(), &QAbstractItemModel::modelReset);
        s->remove(3);
        QTRY_COMPARE(rows()->count(), 4);
        QCOMPARE(removed.count(), 1);
        QCOMPARE(removed[0][1].toInt(), 2);
        QCOMPARE(reset.count(), 0);
        QCOMPARE(role(2, HistoryRows::Id).toLongLong(), 4);
        QCOMPARE(asked("history/remove").last()["id"].toInt(), 3);
    }

    void aRefusedPageKeepsTheRows() {
        seed(5, local(2026, 12, 16, 9, 0));
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->refresh();
        QTRY_COMPARE(rows()->count(), 5);
        loaded();
        call("fake/set", {{"failPage", true}, {"failProfiles", true}});
        QSignalSpy reset(rows(), &QAbstractItemModel::modelReset);
        s->refresh();
        QVERIFY(s->loading());
        loaded();
        QCOMPARE(rows()->count(), 5);
        QCOMPARE(reset.count(), 0);
        QCOMPARE(s->profiles(), QStringList{"none"});
    }

    void aClosedLibraryIsAskedAgainOnceItOpens() {
        seed(5, local(2026, 12, 16, 9, 0));
        call("fake/set", {{"failPage", true}, {"failProfiles", true}});
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->refresh();
        loaded();
        QCOMPARE(rows()->count(), 0);
        call("fake/set", {{"failPage", false}, {"failProfiles", false}});
        call("fake/libraryOpen");
        QTRY_COMPARE(rows()->count(), 5);
        QTRY_COMPARE(s->profiles(), QStringList{"none"});
        loaded();
        const int pages = int(asked("history/page").size());
        call("fake/libraryOpen");
        call("fake/set", {});
        QCOMPARE(int(asked("history/page").size()), pages);
    }

    void aPlayGoesWhereItsTimeSaysAndOnlyOnce() {
        seed(5, local(2026, 12, 16, 9, 0), "none", 1, 600000);
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->refresh();
        QTRY_COMPARE(rows()->count(), 5);
        loaded();
        QSignalSpy inserted(rows(), &QAbstractItemModel::rowsInserted);
        call("fake/add", {{"id", 100}, {"at", double(local(2026, 12, 16, 8, 45))}});
        QTRY_COMPARE(rows()->count(), 6);
        QCOMPARE(ids(), (QList<qint64>{1, 2, 100, 3, 4, 5}));
        call("fake/add", {{"id", 100}, {"at", double(local(2026, 12, 16, 8, 45))}});
        call("fake/set", {});
        QCOMPARE(rows()->count(), 6);
        QCOMPARE(inserted.count(), 1);
    }

    void aPlayOlderThanTheLoadedPagesWaitsForItsPage() {
        seed(250, local(2026, 12, 16, 9, 0));
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->refresh();
        QTRY_COMPARE(rows()->count(), 200);
        loaded();
        QVERIFY(s->more());
        call("fake/add", {{"id", 1000}, {"at", double(local(2026, 12, 1, 9, 0))}});
        call("fake/set", {});
        QCOMPARE(rows()->count(), 200);
        s->loadMore();
        QTRY_COMPARE(rows()->count(), 251);
        QCOMPARE(ids().last(), 1000);
    }

    void aPlayDuringTheFirstPageShowsOnce() {
        call("fake/set", {{"slowPage", QJsonObject{{"profile", ""}, {"ms", 300}}}});
        seed(3, local(2026, 12, 16, 9, 0));
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->refresh();
        call("fake/add", {{"id", 100}, {"at", double(local(2026, 12, 16, 9, 30))}});
        QVERIFY(s->loading());
        loaded();
        QCOMPARE(ids(), (QList<qint64>{100, 1, 2, 3}));
    }

    void aProfileChangeDropsTheAnswersInFlight() {
        seed(250, local(2026, 12, 16, 9, 0), "guest:Work", 1);
        seed(250, local(2026, 12, 16, 9, 0) - 30000, "none", 1001);
        call("fake/set", {{"slowPage", QJsonObject{{"profile", ""}, {"ms", 300}}}});
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->refresh();
        s->setProfile("guest:Work");
        QTRY_COMPARE(rows()->count(), 200);
        QTest::qWait(500);
        loaded();
        QCOMPARE(rows()->count(), 200);
        for (int i = 0; i < rows()->count(); ++i) QCOMPARE(role(i, HistoryRows::Profile).toString(), QString("guest:Work"));
        call("fake/set", {{"slowPage", QJsonObject{{"profile", "guest:Work"}, {"ms", 300}}}});
        s->loadMore();
        s->setProfile("none");
        QTRY_COMPARE(rows()->count(), 200);
        QTest::qWait(500);
        loaded();
        QCOMPARE(rows()->count(), 200);
        const QList<qint64> shown = ids();
        QCOMPARE(QSet<qint64>(shown.begin(), shown.end()).size(), 200);
        for (int i = 0; i < rows()->count(); ++i) QCOMPARE(role(i, HistoryRows::Profile).toString(), QString("none"));
    }

    void aRefusedNextPageIsAskedAgain() {
        seed(450, local(2026, 12, 16, 9, 0));
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->refresh();
        QTRY_COMPARE(rows()->count(), 200);
        loaded();
        call("fake/set", {{"failPage", true}});
        s->loadMore();
        loaded();
        QCOMPARE(rows()->count(), 200);
        call("fake/set", {{"failPage", false}});
        QSignalSpy reset(rows(), &QAbstractItemModel::modelReset);
        call("fake/libraryOpen");
        QTRY_COMPARE(rows()->count(), 400);
        QCOMPARE(asked("history/page").last()["before"].toObject()["id"].toInt(), 200);
        QCOMPARE(reset.count(), 0);
    }

    void aRefreshReconcilesInPlace() {
        seed(5, local(2026, 12, 16, 9, 0));
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->refresh();
        QTRY_COMPARE(rows()->count(), 5);
        loaded();
        call("fake/drop", {{"id", 3}});
        call("fake/edit", {{"id", 2}, {"songId", "song:merged"}});
        seed(1, local(2026, 12, 16, 9, 30), "none", 9);
        QSignalSpy reset(rows(), &QAbstractItemModel::modelReset);
        QSignalSpy inserted(rows(), &QAbstractItemModel::rowsInserted);
        QSignalSpy removed(rows(), &QAbstractItemModel::rowsRemoved);
        QSignalSpy changed(rows(), &QAbstractItemModel::dataChanged);
        s->refresh();
        QVERIFY(s->loading());
        loaded();
        QCOMPARE(ids(), (QList<qint64>{9, 1, 2, 4, 5}));
        QCOMPARE(reset.count(), 0);
        QCOMPARE(inserted.count(), 1);
        QCOMPARE(removed.count(), 1);
        QCOMPARE(changedRows(changed), QSet<int>{1});
        QCOMPARE(role(2, HistoryRows::SongId).toString(), QString("song:merged"));
        QCOMPARE(s->trackAt(2)["songId"].toString(), QString("song:merged"));
    }

    void aReconcileLetsTheNextPageLand() {
        seed(450, local(2026, 12, 16, 9, 0));
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->refresh();
        QTRY_COMPARE(rows()->count(), 200);
        loaded();
        call("fake/set", {{"slowPage", QJsonObject{{"profile", ""}, {"ms", 300}}}});
        const int pages = int(asked("history/page").size());
        s->loadMore();
        s->refresh();
        QTRY_COMPARE(rows()->count(), 400);
        loaded();
        QTRY_COMPARE(int(asked("history/page").size()), pages + 2);
        loaded();
        QCOMPARE(rows()->count(), 400);
        const QList<qint64> shown = ids();
        QCOMPARE(QSet<qint64>(shown.begin(), shown.end()).size(), 400);
    }

    void aReconcileSignalsChangedRowsAsRuns() {
        seed(5, local(2026, 12, 16, 9, 0));
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->refresh();
        QTRY_COMPARE(rows()->count(), 5);
        loaded();
        for (int id : {2, 3, 4}) call("fake/edit", {{"id", id}, {"songId", "song:merged"}});
        QSignalSpy changed(rows(), &QAbstractItemModel::dataChanged);
        s->refresh();
        loaded();
        QCOMPARE(changed.count(), 1);
        QCOMPARE(changedRows(changed), (QSet<int>{1, 2, 3}));
    }

    void theTimeFollowsTheSystemsTwelveOrTwentyFourHours() {
        QLocale::setDefault(QLocale(QLocale::English, QLocale::UnitedStates));
        plays({local(2026, 12, 16, 21, 5)});
        auto* s = store(local(2026, 12, 16, 22, 0));
        s->refresh();
        QTRY_COMPARE(rows()->count(), 1);
        QCOMPARE(role(0, HistoryRows::When).toString(), QString("9:05 PM"));
        QLocale::setDefault(QLocale(QLocale::Arabic, QLocale::Egypt));
        auto* t = store(local(2026, 12, 16, 22, 0));
        t->refresh();
        QTRY_COMPARE(rows()->count(), 1);
        QCOMPARE(role(0, HistoryRows::When).toString(), QString("9:05 PM"));
    }

    void aReconcileKeepsTheDeeperRows() {
        seed(600, local(2026, 12, 16, 9, 0));
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->refresh();
        QTRY_COMPARE(rows()->count(), 200);
        loaded();
        s->loadMore();
        QTRY_COMPARE(rows()->count(), 400);
        loaded();
        s->loadMore();
        QTRY_COMPARE(rows()->count(), 600);
        loaded();
        call("fake/drop", {{"id", 10}});
        call("fake/drop", {{"id", 550}});
        QSignalSpy reset(rows(), &QAbstractItemModel::modelReset);
        s->refresh();
        loaded();
        QCOMPARE(asked("history/page").last()["limit"].toInt(), 500);
        QCOMPARE(rows()->count(), 599);
        QVERIFY(!ids().contains(10));
        QVERIFY(ids().contains(550));
        QCOMPARE(reset.count(), 0);
    }

    void aRestartALibraryChangeOrMergeReconciles() {
        seed(5, local(2026, 12, 16, 9, 0));
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->refresh();
        QTRY_COMPARE(rows()->count(), 5);
        loaded();
        s->followMerge("on");
        QSignalSpy reset(rows(), &QAbstractItemModel::modelReset);
        int pages = int(asked("history/page").size());
        const auto askedAgain = [&] {
            call("fake/set", {});
            const bool again = QTest::qWaitFor([&] { return int(asked("history/page").size()) > pages; }, 1500);
            pages = int(asked("history/page").size());
            loaded();
            return again;
        };
        const auto delta = [&](const QJsonArray& upsert, const QJsonArray& remove) {
            const QJsonObject tracks{{"upsert", upsert}, {"remove", remove}};
            call("fake/notify", {{"method", "library/delta"}, {"params", QJsonObject{{"tracks", tracks}}}});
        };
        delta({QJsonObject{{"id", "v1"}, {"songId", "song:v1"}}}, {});
        QVERIFY(!askedAgain());
        delta({QJsonObject{{"id", "v1"}}}, {});
        QVERIFY(!askedAgain());
        delta({QJsonObject{{"id", "elsewhere"}, {"songId", "song:merged"}}}, {"gone"});
        QVERIFY(!askedAgain());
        delta({QJsonObject{{"id", "v1"}, {"songId", "song:merged"}}}, {});
        QVERIFY(askedAgain());
        delta({}, {"v2"});
        QVERIFY(askedAgain());
        const QJsonObject noTracks{{"upsert", QJsonArray{}}, {"remove", QJsonArray{}}};
        const QJsonObject playlists{{"upsert", QJsonArray{QJsonObject{{"id", "p"}}}}};
        call("fake/notify", {{"method", "library/delta"},
                             {"params", QJsonObject{{"tracks", noTracks}, {"playlists", playlists}}}});
        QVERIFY(!askedAgain());
        emit sidecar_->readyChanged();
        QVERIFY(askedAgain());
        s->followMerge("on");
        QVERIFY(!askedAgain());
        s->followMerge("off");
        QVERIFY(askedAgain());
        QCOMPARE(reset.count(), 0);
        QCOMPARE(rows()->count(), 5);
    }

    void trackAtGivesThePlayedTrack() {
        seed(2, local(2026, 12, 16, 9, 0));
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->refresh();
        QTRY_COMPARE(rows()->count(), 2);
        const QVariantMap t = s->trackAt(0);
        QCOMPARE(t["id"].toString(), QString("v1"));
        QCOMPARE(t["title"].toString(), QString("Song 1"));
        QCOMPARE(t["songId"].toString(), QString("song:v1"));
        QVERIFY(s->trackAt(5).isEmpty());
        QCOMPARE(role(0, HistoryRows::Title).toString(), QString("Song 1"));
        QCOMPARE(role(0, HistoryRows::Artist).toString(), QString("A, B"));
        QCOMPARE(role(1, HistoryRows::Artist).toString(), QString("Channel"));
        QCOMPARE(role(0, HistoryRows::Source).toString(), QString("youtube"));
        QCOMPARE(role(0, HistoryRows::Thumbnail).toString(), QString("https://i.ytimg.com/vi/v1/hq.jpg"));
        QCOMPARE(role(0, HistoryRows::SongId).toString(), QString("song:v1"));
        QCOMPARE(rows()->roleNames().value(HistoryRows::When), QByteArray("when"));
    }
    void aLibrarySongShowsTheLibrarysPicture() {
        QTemporaryDir dl;
        QVERIFY(dl.isValid());
        QDir(dl.path()).mkpath(QStringLiteral("albumart"));
        QDir(dl.path()).mkpath(QStringLiteral("thumbs"));
        const auto touch = [](const QString& p) { QFile f(p); return f.open(QIODevice::WriteOnly); };
        const QString custom = dl.path() + QStringLiteral("/albumart/mine.jpg");
        const QString thumb = dl.path() + QStringLiteral("/thumbs/v2.webp");
        QVERIFY(touch(custom) && touch(thumb));
        QDir().mkpath(dir_.filePath("cfg"));
        QFile cfg(dir_.filePath("cfg/settings.v2.json"));
        QVERIFY(cfg.open(QIODevice::WriteOnly));
        cfg.write(QJsonDocument(QJsonObject{{"downloadPath", dl.path()}}).toJson());
        cfg.close();
        SettingsStore settings(sidecar_.get());
        QVERIFY(settings.loadLocal());
        LibraryStore library(sidecar_.get(), &settings);
        const auto track = [](const QString& id) {
            return QJsonObject{{"id", id}, {"title", id}, {"channel", "ch"}, {"duration", 200},
                               {"thumbnail", "https://example.invalid/" + id + ".jpg"}, {"addedAt", 1.0},
                               {"metadata", QJsonObject{{"cleanTitle", id}}}};
        };
        QJsonObject v1 = track("v1");
        v1["metadata"] = QJsonObject{{"cleanTitle", "v1"}, {"customArtFile", "mine.jpg"}};
        QJsonObject v2 = track("v2");
        v2["thumbnailFile"] = QStringLiteral("v2.webp");
        v2["downloaded"] = true;
        library.applyLibrary({{"tracks", QJsonArray{v1, v2}}, {"playlists", QJsonArray{}}});

        seed(3, local(2026, 12, 16, 9, 0));
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->setArt([&library](const QString& id) { return library.artOf(id); });
        s->refresh();
        QTRY_COMPARE(rows()->count(), 3);
        QHash<QString, QString> pic;
        for (int i = 0; i < 3; ++i) pic[s->trackAt(i)["id"].toString()] = role(i, HistoryRows::Thumbnail).toString();
        QCOMPARE(pic["v1"], QUrl::fromLocalFile(custom).toString());
        QCOMPARE(pic["v2"], QUrl::fromLocalFile(thumb).toString());
        QCOMPARE(pic["v3"], QStringLiteral("https://i.ytimg.com/vi/v3/hq.jpg"));
        QCOMPARE(rows()->get(0)["thumbnail"].toString(), role(0, HistoryRows::Thumbnail).toString());
        store_.reset();
        cfg.remove();
    }
    void aLibraryPictureChangeReachesTheShownRows() {
        QTemporaryDir dl;
        QVERIFY(dl.isValid());
        QDir(dl.path()).mkpath(QStringLiteral("albumart"));
        QDir(dl.path()).mkpath(QStringLiteral("thumbs"));
        const auto touch = [](const QString& p) { QFile f(p); return f.open(QIODevice::WriteOnly); };
        QDir().mkpath(dir_.filePath("cfg"));
        QFile cfg(dir_.filePath("cfg/settings.v2.json"));
        QVERIFY(cfg.open(QIODevice::WriteOnly));
        cfg.write(QJsonDocument(QJsonObject{{"downloadPath", dl.path()}}).toJson());
        cfg.close();
        SettingsStore settings(sidecar_.get());
        QVERIFY(settings.loadLocal());
        LibraryStore library(sidecar_.get(), &settings);
        const auto track = [](const QString& id) {
            return QJsonObject{{"id", id}, {"title", id}, {"channel", "ch"}, {"duration", 200},
                               {"thumbnail", "https://example.invalid/" + id + ".jpg"}, {"addedAt", 1.0},
                               {"metadata", QJsonObject{{"cleanTitle", id}}}};
        };
        const QString v2thumb = dl.path() + QStringLiteral("/thumbs/v2.webp");
        QVERIFY(touch(v2thumb));
        QJsonObject v2 = track("v2");
        v2["thumbnailFile"] = QStringLiteral("v2.webp");
        v2["downloaded"] = true;
        library.applyLibrary({{"rev", 1}, {"tracks", QJsonArray{track("v1"), v2, track("v3")}}, {"playlists", QJsonArray{}}});

        seed(3, local(2026, 12, 16, 9, 0));
        auto* s = store(local(2026, 12, 16, 10, 0));
        s->setArt([&library](const QString& id) { return library.artOf(id); });
        s->refresh();
        QTRY_COMPARE(rows()->count(), 3);
        loaded();
        const auto rowOf = [&](const QString& id) {
            for (int i = 0; i < rows()->count(); ++i) if (s->trackAt(i)["id"].toString() == id) return i;
            return -1;
        };
        const auto pic = [&](const QString& id) { return role(rowOf(id), HistoryRows::Thumbnail).toString(); };
        QCOMPARE(pic("v1"), QStringLiteral("https://example.invalid/v1.jpg"));
        QSignalSpy changed(rows(), &QAbstractItemModel::dataChanged);
        QSignalSpy reset(rows(), &QAbstractItemModel::modelReset);
        int rev = 1;
        const auto upsert = [&](const QJsonObject& t) {
            call("fake/notify", {{"method", "library/delta"},
                                 {"params", QJsonObject{{"rev", ++rev}, {"tracks", QJsonObject{{"upsert", QJsonArray{t}}, {"remove", QJsonArray{}}}}}}});
        };
        const auto hit = [&](int row) {
            for (const auto& a : changed)
                if (a[0].toModelIndex().row() <= row && row <= a[1].toModelIndex().row()
                    && a[2].value<QList<int>>().contains(HistoryRows::Thumbnail)) return true;
            return false;
        };

        const QString v1thumb = dl.path() + QStringLiteral("/thumbs/v1.webp");
        QVERIFY(touch(v1thumb));
        QJsonObject v1 = track("v1");
        v1["thumbnailFile"] = QStringLiteral("v1.webp");
        v1["downloaded"] = true;
        upsert(v1);
        QTRY_VERIFY(hit(rowOf("v1")));
        QCOMPARE(pic("v1"), QUrl::fromLocalFile(v1thumb).toString());

        changed.clear();
        const QString art = dl.path() + QStringLiteral("/albumart/c3.jpg");
        QVERIFY(touch(art));
        QJsonObject v3 = track("v3");
        v3["metadata"] = QJsonObject{{"cleanTitle", "v3"}, {"customArtFile", "c3.jpg"}};
        upsert(v3);
        QTRY_VERIFY(hit(rowOf("v3")));
        QCOMPARE(pic("v3"), QUrl::fromLocalFile(art).toString());
        QVERIFY(!hit(rowOf("v1")));

        changed.clear();
        QVERIFY(QFile::remove(v2thumb));
        upsert(track("v2"));
        QTRY_VERIFY(hit(rowOf("v2")));
        QCOMPARE(pic("v2"), QStringLiteral("https://example.invalid/v2.jpg"));

        changed.clear();
        s->picturesMoved();
        for (int i = 0; i < 3; ++i) QVERIFY(hit(i));
        QCOMPARE(reset.count(), 0);
        QCOMPARE(rows()->count(), 3);
        store_.reset();
        cfg.remove();
    }
};

QTEST_MAIN(TstHistoryStore)
#include "tst_historystore.moc"
