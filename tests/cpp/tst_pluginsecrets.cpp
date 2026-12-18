#include <QtTest>
#include <QJsonArray>
#include <QJsonObject>

#include "PluginSecrets.h"

class FakeKeyring : public Keyring {
public:
    Result result = Result::Ok;
    Values stored;
    QList<std::function<void()>> later;
    bool holdReads = false;
    int reads = 0;
    void readAll(std::function<void(Result, const Values&)> done) override {
        ++reads;
        auto go = [this, done] { done(result, result == Result::Ok ? stored : Values{}); };
        if (holdReads) later << go; else go();
    }
    void write(const QString& account, const QString& value, std::function<void(Result)> done) override {
        if (result == Result::Ok) { if (value.isEmpty()) stored.remove(account); else stored.insert(account, value); }
        done(result);
    }
    void flush() { for (auto& f : std::exchange(later, {})) f(); }
};

class TestPluginSecrets : public QObject {
    Q_OBJECT
    QList<QJsonObject> sent;
    FakeKeyring* fake = nullptr;
    std::unique_ptr<PluginSecrets> secrets;

    void make() {
        sent.clear();
        auto k = std::make_unique<FakeKeyring>();
        fake = k.get();
        secrets = std::make_unique<PluginSecrets>(std::move(k), [this](const QString& m, const QJsonObject& p) {
            QCOMPARE(m, QStringLiteral("plugins/secrets"));
            sent << p;
        });
    }
    void load(const QJsonObject& migrate = {}) { secrets->onNotification("secrets/load", {{"migrate", migrate}}); }
    void set(const QString& a, const QString& v) { secrets->onNotification("secrets/set", {{"account", a}, {"value", v}}); }

private slots:
    void init() { make(); }

    void loadAnswersWithTheKeyringsValues() {
        fake->stored = {{"jf/password", "pw"}};
        load();
        QCOMPARE(sent.size(), 1);
        QCOMPARE(sent[0]["keyring"].toString(), QString("ok"));
        QCOMPARE(sent[0]["values"].toObject(), (QJsonObject{{"jf/password", "pw"}}));
        QCOMPARE(sent[0]["saved"].toArray(), QJsonArray());
    }

    void aPlainTextSecretMovesIntoTheKeyring() {
        load({{"jf/password", "plain"}});
        QCOMPARE(fake->stored.value("jf/password"), QString("plain"));
        QCOMPARE(sent.last()["saved"].toArray(), (QJsonArray{"jf/password"}));
        QCOMPARE(sent.last()["values"].toObject()["jf/password"].toString(), QString("plain"));
    }

    void aWriteGoesToTheKeyringAndAnEmptyOneRemoves() {
        load();
        set("plex/token", "t1");
        QCOMPARE(fake->stored.value("plex/token"), QString("t1"));
        set("plex/token", "");
        QVERIFY(!fake->stored.contains("plex/token"));
        QCOMPARE(sent.size(), 1);
    }

    void noKeyringKeepsValuesForTheSession() {
        fake->result = Keyring::Result::Absent;
        load({{"jf/password", "plain"}});
        QCOMPARE(sent.last()["keyring"].toString(), QString("none"));
        QCOMPARE(sent.last()["saved"].toArray(), QJsonArray());
        set("jf/password", "typed");
        load();
        QCOMPARE(sent.last()["values"].toObject()["jf/password"].toString(), QString("typed"));
        QCOMPARE(fake->reads, 1);
    }

    void aKeyringTurnedOffSaysOff() {
        qputenv("MELO_KEYRING", "off");
        auto off = makeSystemKeyring(QString());
        qunsetenv("MELO_KEYRING");
        secrets = std::make_unique<PluginSecrets>(std::move(off), [this](const QString&, const QJsonObject& p) { sent << p; });
        sent.clear();
        load({{"jf/password", "plain"}});
        QCOMPARE(sent.last()["keyring"].toString(), QString("off"));
        QCOMPARE(sent.last()["values"].toObject()["jf/password"].toString(), QString("plain"));
        secrets = std::make_unique<PluginSecrets>(makeNoKeyring(), [this](const QString&, const QJsonObject& p) { sent << p; });
        load();
        QCOMPARE(sent.last()["keyring"].toString(), QString("none"));
    }

    void aKeyringThatGoesAwaySaysSo() {
        load();
        fake->result = Keyring::Result::Absent;
        set("jf/password", "pw");
        QCOMPARE(sent.size(), 2);
        QCOMPARE(sent.last()["keyring"].toString(), QString("none"));
        QCOMPARE(sent.last()["values"].toObject()["jf/password"].toString(), QString("pw"));
    }

    void aReadThatDidNotAnswerIsAskedAgain() {
        fake->result = Keyring::Result::Failed;
        load({{"jf/password", "plain"}});
        QCOMPARE(sent.last()["keyring"].toString(), QString("retry"));
        QCOMPARE(sent.last()["values"].toObject()["jf/password"].toString(), QString("plain"));
        fake->result = Keyring::Result::Ok;
        fake->stored = {{"plex/token", "tok"}};
        set("plex/token", "newer");
        QCOMPARE(fake->reads, 2);
        QCOMPARE(sent.last()["keyring"].toString(), QString("ok"));
        QCOMPARE(fake->stored, (Keyring::Values{{"jf/password", "plain"}, {"plex/token", "newer"}}));
        QCOMPARE(sent.last()["values"].toObject()["plex/token"].toString(), QString("newer"));
    }

    void aWriteThatDidNotAnswerIsSavedOnTheNextLoad() {
        load();
        fake->result = Keyring::Result::Failed;
        set("jf/password", "pw");
        QCOMPARE(sent.last()["keyring"].toString(), QString("retry"));
        QVERIFY(!fake->stored.contains("jf/password"));
        fake->result = Keyring::Result::Ok;
        load();
        QCOMPARE(fake->reads, 2);
        QCOMPARE(fake->stored.value("jf/password"), QString("pw"));
        QCOMPARE(sent.last()["keyring"].toString(), QString("ok"));
    }

    void aWriteDuringTheReadWins() {
        fake->holdReads = true;
        fake->stored = {{"jf/password", "older"}};
        load();
        set("jf/password", "newer");
        load();
        QCOMPARE(sent.size(), 0);
        fake->flush();
        QCOMPARE(sent.size(), 2);
        QCOMPARE(sent.last()["values"].toObject()["jf/password"].toString(), QString("newer"));
        QCOMPARE(fake->stored.value("jf/password"), QString("newer"));
    }

    void otherNotificationsAreIgnored() {
        secrets->onNotification("plugins/changed", {});
        QCOMPARE(fake->reads, 0);
        QVERIFY(sent.isEmpty());
    }

    void adoptAddsOnlyMissingAccounts() {
        fake->stored = {{"jf/password", "mine"}};
        int added = -2;
        secrets->adoptMissing({{"jf/password", "theirs"}, {"plex/token", "t"}, {"x/empty", ""}}, [&](int n) { added = n; });
        QCOMPARE(added, 1);
        QCOMPARE(fake->stored.value("jf/password"), QString("mine"));
        QCOMPARE(fake->stored.value("plex/token"), QString("t"));
        QVERIFY(!fake->stored.contains("x/empty"));
        QCOMPARE(sent.last()["values"].toObject()["plex/token"].toString(), QString("t"));
        secrets->adoptMissing({{"plex/token", "other"}}, [&](int n) { added = n; });
        QCOMPARE(added, 0);
        QCOMPARE(fake->stored.value("plex/token"), QString("t"));
    }

    void adoptWaitsForTheKeyringAndWritesNothingWhenItFails() {
        fake->stored = {{"jf/password", "mine"}};
        fake->holdReads = true;
        int added = -2;
        secrets->adoptMissing({{"jf/password", "theirs"}}, [&](int n) { added = n; });
        QCOMPARE(added, -2);
        fake->flush();
        QCOMPARE(added, 0);
        QCOMPARE(fake->stored.value("jf/password"), QString("mine"));

        make();
        fake->result = Keyring::Result::Failed;
        added = -2;
        secrets->adoptMissing({{"jf/password", "theirs"}}, [&](int n) { added = n; });
        QCOMPARE(added, -1);
        fake->result = Keyring::Result::Ok;
        load();
        QVERIFY(!fake->stored.contains("jf/password"));
    }

    void reslottedNamesThisFoldersSlots() {
        const Keyring::Values in{{"jf/user@aaaaaaaaaaaaaaaa", "u"}, {"jf/token", "t"}, {"lf/key@bbbbbbbbbbbbbbbb", "k"}};
        const auto out = PluginSecrets::reslotted(in, {{"jf@aaaaaaaaaaaaaaaa", "1111111111111111"}});
        QCOMPARE(out, (Keyring::Values{{"jf/user@1111111111111111", "u"}, {"jf/token", "t"}, {"lf/key@bbbbbbbbbbbbbbbb", "k"}}));
    }
};

QTEST_GUILESS_MAIN(TestPluginSecrets)
#include "tst_pluginsecrets.moc"
