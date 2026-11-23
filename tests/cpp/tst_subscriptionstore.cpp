#include <QJsonArray>
#include <QJsonObject>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QtTest>

#include "SidecarService.h"
#include "SubscriptionStore.h"
#include "../../src/plugins/PluginJsGuard.h"
#include <QJSEngine>
#include <QQmlEngine>

// SubscriptionStore over subs/list, subs/feed and flow replies handed in
// directly; the sidecar never starts.
class TstSubscriptionStore : public QObject {
    Q_OBJECT
    QTemporaryDir dir_;
    SidecarService* sidecar_ = nullptr;

    static QString ch(int n) { return QStringLiteral("UC") + QString::number(n).rightJustified(22, 'x'); }
    static QJsonObject list() {
        return {{"identity", QJsonObject{{"kind", "browser"}, {"key", "browser:firefox"}}},
                {"signedIn", true},
                {"rows", QJsonArray{
                    QJsonObject{{"id", ch(1)}, {"name", "Artist"}, {"origin", "youtube"}, {"hidden", false},
                                {"kind", "artist"}, {"ids", QJsonObject{{"topic", ch(2)}}}},
                    QJsonObject{{"id", ch(3)}, {"name", "Hidden"}, {"origin", "youtube"}, {"hidden", true}},
                    QJsonObject{{"id", ch(4)}, {"name", "Local"}, {"origin", "melo"}, {"hidden", false}}}}};
    }

private slots:
    // a ui plugin's JS must not subscribe or unsubscribe on the user's account
    void pluginJsCannotSubscribe() {
#ifndef MELO_HAVE_QML_PRIVATE
        QSKIP("built without Qt6::QmlPrivate: the guard is compiled out");
#endif
        SubscriptionStore s(sidecar_);
        s.applyList(list());
        QSignalSpy changed(&s, &SubscriptionStore::listChanged);
        QJSEngine plugin;
        meloRegisterPluginEngine(&plugin);
        plugin.globalObject().setProperty(QStringLiteral("store"), plugin.newQObject(&s));
        QQmlEngine::setObjectOwnership(&s, QQmlEngine::CppOwnership);
        plugin.evaluate(QStringLiteral("store.subscribe({ id: '%1' }); store.unsubscribe({ id: '%2' })").arg(ch(9), ch(1)));
        meloUnregisterPluginEngine(&plugin);
        QCOMPARE(changed.count(), 0);
        QCOMPARE(s.stateOf(ch(1))["subscribed"].toBool(), true);
    }

    void initTestCase() {
        QVERIFY(dir_.isValid());
        qputenv("MELO_CONFIG_DIR", dir_.path().toLocal8Bit());
        sidecar_ = new SidecarService(this);
    }

    void listRowsAndIdentity() {
        SubscriptionStore s(sidecar_);
        QSignalSpy changed(&s, &SubscriptionStore::listChanged);
        s.applyList(list());
        QCOMPARE(changed.count(), 1);
        QCOMPARE(s.identityKey(), QStringLiteral("browser:firefox"));
        QCOMPARE(s.identityKind(), QStringLiteral("browser"));
        QVERIFY(s.signedIn());
        QCOMPARE(s.count(), 3);
        auto* m = qobject_cast<JsonRowModel*>(s.channels());
        QCOMPARE(m->get(0)["channelId"].toString(), ch(1));
        QCOMPARE(m->get(1)["hidden"].toBool(), true);
        QCOMPARE(m->get(2)["origin"].toString(), QStringLiteral("melo"));
    }

    // an artist's Topic id finds its OAC subscription; a hidden one reads unsubscribed
    void stateUnderAnyId() {
        SubscriptionStore s(sidecar_);
        s.applyList(list());
        QCOMPARE(s.stateOf(ch(2))["subscribed"].toBool(), true);
        QCOMPARE(s.stateOf(ch(2))["id"].toString(), ch(1));
        QCOMPARE(s.stateOf(ch(3))["subscribed"].toBool(), false);
        QCOMPARE(s.stateOf(ch(3))["hidden"].toBool(), true);
        QCOMPARE(s.stateOf(ch(9))["subscribed"].toBool(), false);
        QVERIFY(s.stateOf(ch(9)).value("origin").toString().isEmpty());
        QCOMPARE(s.stateOf(QString(), {ch(9), ch(4)})["origin"].toString(), QStringLiteral("melo"));
        QVERIFY(!s.isSubscribed(QString()));
    }

    // a menu opened again before the list reloads reads the press: Unsubscribe, not Subscribe
    void pressReadsAtOnce() {
        SubscriptionStore s(sidecar_);
        s.applyList(list());
        const QVariantMap c{{"id", ch(8)}, {"name", "New"}, {"ids", QVariantMap{{"topic", ch(9)}}}};
        QVERIFY(!s.isSubscribed(ch(9)));
        QSignalSpy changed(&s, &SubscriptionStore::listChanged);
        s.subscribe(c);
        QVERIFY(changed.count() >= 1);
        QVERIFY(s.isSubscribed(ch(8)));
        QVERIFY(s.isSubscribed(ch(9)));
        // done: it holds until the list that has it lands
        s.applyFlow(c, true, {{"ok", true}, {"where", "add"}});
        QVERIFY(s.isSubscribed(ch(9)));
        s.applyList(list());
        QVERIFY(!s.isSubscribed(ch(9)));   // this list stands in without it
        // asked where, or refused: back as it was at once
        s.unsubscribe({{"id", ch(4)}});
        QVERIFY(!s.isSubscribed(ch(4)));
        s.applyFlow({{"id", ch(4)}}, false, {{"ask", true}});
        QVERIFY(s.isSubscribed(ch(4)));
        s.subscribe(c);
        s.applyFlow(c, true, {{"ok", false}, {"error", "no"}});
        QVERIFY(!s.isSubscribed(ch(8)));
    }

    // the list after a done press does not come back: the press stops showing
    void pressClearsWhenItsListFails() {
        SubscriptionStore s(sidecar_);
        s.applyList(list());
        const QVariantMap c{{"id", ch(8)}};
        s.subscribe(c);
        s.applyFlow(c, true, {{"ok", true}, {"where", "add"}}, s.lastPressForTest());
        QVERIFY(s.isSubscribed(ch(8)));
        QSignalSpy changed(&s, &SubscriptionStore::listChanged);
        s.applyListFailed();
        QCOMPARE(changed.count(), 1);
        QVERIFY(!s.isSubscribed(ch(8)));
    }

    // a press made on one account does not show on the next
    void pressStaysWithItsIdentity() {
        SubscriptionStore s(sidecar_);
        s.applyList(list());
        s.subscribe({{"id", ch(8)}});
        QVERIFY(s.isSubscribed(ch(8)));
        QJsonObject other = list();
        other["identity"] = QJsonObject{{"kind", "guest"}, {"key", "guest:A"}};
        other["rows"] = QJsonArray{};
        s.applyList(other);
        QVERIFY(!s.isSubscribed(ch(8)));
    }

    // two presses on one channel: the first one's answer leaves the second standing
    void laterPressOutlivesEarlierAnswer() {
        SubscriptionStore s(sidecar_);
        s.applyList(list());
        const QVariantMap c{{"id", ch(4)}};
        s.unsubscribe(c);
        const int first = s.lastPressForTest();
        s.subscribe(c);
        s.applyFlow(c, false, {{"ok", false}, {"error", "no"}}, first);
        QVERIFY(s.isSubscribed(ch(4)));
        s.unsubscribe(c);
        const int third = s.lastPressForTest();
        s.applyFlow(c, true, {{"ask", true}}, third - 1);
        QVERIFY(!s.isSubscribed(ch(4)));
    }

    void feedRowsAndState() {
        SubscriptionStore s(sidecar_);
        QSignalSpy changed(&s, &SubscriptionStore::feedChanged);
        s.applyFeed({{"items", QJsonArray{QJsonObject{
                        {"id", "vid00000001"}, {"title", "T"}, {"channel", "Artist"}, {"channelId", ch(1)},
                        {"subscriptionId", ch(1)}, {"origin", "youtube"}, {"duration", 200},
                        {"publishedAt", 1700000000000.0}, {"short", true}, {"live", false}}}},
                     {"refreshedAt", 1700000001000.0}, {"outage", true}, {"notLoaded", 2},
                     {"failed", QJsonArray{QJsonObject{{"channelId", ch(5)}, {"status", 404}}}},
                     {"refreshing", false}});
        QCOMPARE(changed.count(), 1);
        auto* m = qobject_cast<JsonRowModel*>(s.feed());
        QCOMPARE(m->count(), 1);
        QCOMPARE(m->get(0)["videoId"].toString(), QStringLiteral("vid00000001"));
        QCOMPARE(m->get(0)["short"].toBool(), true);
        QCOMPARE(m->get(0)["duration"].toDouble(), 200.0);
        QCOMPARE(s.updatedAt(), 1700000001000.0);
        QVERIFY(s.outage());
        QCOMPARE(s.notLoaded(), 2);
        QCOMPARE(s.failedCount(), 1);
    }

    // Ask answers with askWhere; a done flow announces itself; a refusal says why
    void flowAnswers() {
        SubscriptionStore s(sidecar_);
        QSignalSpy ask(&s, &SubscriptionStore::askWhere);
        QSignalSpy done(&s, &SubscriptionStore::done);
        QSignalSpy failed(&s, &SubscriptionStore::failed);
        const QVariantMap c{{"id", ch(7)}, {"name", "New"}};
        s.applyFlow(c, true, {{"ask", true}});
        QCOMPARE(ask.count(), 1);
        QCOMPARE(ask.at(0).at(1).toBool(), true);
        s.applyFlow(c, true, {{"ok", true}, {"where", "add"}});
        QCOMPARE(done.count(), 1);
        QCOMPARE(done.at(0).at(2).toString(), QStringLiteral("add"));
        s.applyFlow(c, false, {{"ok", false}, {"error", "YouTube did not take it"}});
        QCOMPARE(failed.count(), 1);
    }

    // a list arriving refreshes what is due, once per identity; so does a new subscription
    void refreshesWhatIsDue() {
        SubscriptionStore s(sidecar_);
        s.applyList(list());
        QCOMPARE(s.refreshAsksForTest(), 1);
        s.applyList(list());
        QCOMPARE(s.refreshAsksForTest(), 1);
        QJsonObject other = list();
        other["identity"] = QJsonObject{{"kind", "guest"}, {"key", "guest:B"}};
        s.applyList(other);
        QCOMPARE(s.refreshAsksForTest(), 2);
        s.applyFlow({{"id", ch(7)}}, true, {{"ok", true}, {"where", "add"}});
        QCOMPARE(s.refreshAsksForTest(), 3);
        s.applyFlow({{"id", ch(7)}}, false, {{"ok", true}, {"where", "remove"}});
        QCOMPARE(s.refreshAsksForTest(), 3);
        // an empty list has nothing to read
        SubscriptionStore e(sidecar_);
        e.applyList({{"identity", QJsonObject{{"kind", "guest"}, {"key", "guest:C"}}}, {"rows", QJsonArray{}}});
        QCOMPARE(e.refreshAsksForTest(), 0);
    }
};

QTEST_MAIN(TstSubscriptionStore)
#include "tst_subscriptionstore.moc"
