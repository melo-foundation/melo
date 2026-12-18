#include <QtTest>
#include <QDBusArgument>
#include <QDBusConnection>
#include <QDBusContext>
#include <QDBusMetaType>
#include <QDBusObjectPath>
#include <QDBusVariant>
#include <QJsonDocument>
#include <QJsonObject>
#include <QTimer>
#include <memory>

#include "SecretServiceKeyring.h"

struct FakeSecret {
    QDBusObjectPath session;
    QByteArray parameters;
    QByteArray value;
    QString contentType;
};
QDBusArgument& operator<<(QDBusArgument& a, const FakeSecret& s) {
    a.beginStructure(); a << s.session << s.parameters << s.value << s.contentType; a.endStructure(); return a;
}
const QDBusArgument& operator>>(const QDBusArgument& a, FakeSecret& s) {
    a.beginStructure(); a >> s.session >> s.parameters >> s.value >> s.contentType; a.endStructure(); return a;
}
Q_DECLARE_METATYPE(FakeSecret)
typedef QMap<QString, QString> StringMap;

static const QString kRoot = QStringLiteral("/org/freedesktop/secrets");
static const QString kCollection = kRoot + QStringLiteral("/collection/login");
static const QString kPrompt = kRoot + QStringLiteral("/prompt/1");

struct Store {
    struct Item { StringMap attrs; QByteArray value; bool locked = false; bool hidden = false; bool elsewhere = false; };
    QMap<QString, Item> items;
    int next = 1;
    bool lockNew = false;
    bool unlockWorks = true;
    bool dismiss = false;
    bool promptCreates = false;
    bool silent = false;
    std::optional<Item> pending;
    int prompts = 0;
    std::function<void(const Item&)> add;
    StringMap attrsOf(const QString& account) const {
        return {{"application", "melo"}, {"melo-config", "/cfg"}, {"melo-account", account}};
    }
};

class FakeItem : public QObject {
    Q_OBJECT
    Q_CLASSINFO("D-Bus Interface", "org.freedesktop.Secret.Item")
    Q_PROPERTY(StringMap Attributes READ attributes)
public:
    FakeItem(Store* s, QString path, QDBusConnection bus) : store(s), path(std::move(path)), bus(std::move(bus)) {}
    Store* store; QString path; QDBusConnection bus;
    StringMap attributes() const { return store->items.value(path).attrs; }
public slots:
    FakeSecret GetSecret(const QDBusObjectPath& session) {
        return {session, {}, store->items.value(path).value, QStringLiteral("text/plain")};
    }
    void SetSecret(const FakeSecret& secret) { store->items[path].value = secret.value; }
    QDBusObjectPath Delete() {
        store->items.remove(path);
        bus.unregisterObject(path);
        deleteLater();
        return QDBusObjectPath(QStringLiteral("/"));
    }
};

class FakePrompt : public QObject {
    Q_OBJECT
    Q_CLASSINFO("D-Bus Interface", "org.freedesktop.Secret.Prompt")
public:
    explicit FakePrompt(Store* s) : store(s) {}
    Store* store;
public slots:
    void Prompt(const QString&) {
        ++store->prompts;
        QTimer::singleShot(10, this, [this] {
            if (!store->dismiss) {
                if (store->unlockWorks) for (auto& i : store->items) i.locked = false;
                if (store->pending) store->add(*std::exchange(store->pending, std::nullopt));
            }
            store->pending.reset();
            emit Completed(store->dismiss, QDBusVariant(QVariant::fromValue(QList<QDBusObjectPath>{})));
        });
    }
signals:
    void Completed(bool dismissed, const QDBusVariant& result);
};

class FakeCollection : public QObject {
    Q_OBJECT
    Q_CLASSINFO("D-Bus Interface", "org.freedesktop.Secret.Collection")
public:
    explicit FakeCollection(Store* s) : store(s) {}
    Store* store;
public slots:
    QDBusObjectPath CreateItem(const QVariantMap& props, const FakeSecret& secret, bool replace, QDBusObjectPath& prompt) {
        const auto attrs = qdbus_cast<StringMap>(props.value(QStringLiteral("org.freedesktop.Secret.Item.Attributes")));
        prompt = QDBusObjectPath(QStringLiteral("/"));
        if (store->promptCreates) {
            store->pending = Store::Item{attrs, secret.value, store->lockNew};
            prompt = QDBusObjectPath(kPrompt);
            return QDBusObjectPath(QStringLiteral("/"));
        }
        if (replace)
            for (auto it = store->items.begin(); it != store->items.end(); ++it)
                if (it->attrs == attrs && !it->elsewhere) { it->value = secret.value; return QDBusObjectPath(it.key()); }
        store->add({attrs, secret.value, store->lockNew});
        return QDBusObjectPath(store->items.lastKey());
    }
};

class FakeService : public QObject, protected QDBusContext {
    Q_OBJECT
    Q_CLASSINFO("D-Bus Interface", "org.freedesktop.Secret.Service")
public:
    explicit FakeService(Store* s) : store(s) {}
    Store* store;
public slots:
    QDBusVariant OpenSession(const QString& algorithm, const QDBusVariant&, QDBusObjectPath& result) {
        result = QDBusObjectPath(kRoot + QStringLiteral("/session/1"));
        return QDBusVariant(algorithm == QLatin1String("plain") ? QString() : QStringLiteral("refused"));
    }
    QList<QDBusObjectPath> SearchItems(const StringMap& attrs, QList<QDBusObjectPath>& locked) {
        if (store->silent) { setDelayedReply(true); return {}; }
        QList<QDBusObjectPath> unlocked;
        for (auto it = store->items.cbegin(); it != store->items.cend(); ++it) {
            bool match = true;
            for (auto a = attrs.cbegin(); a != attrs.cend(); ++a) match &= it->attrs.value(a.key()) == a.value();
            if (match && !it->hidden) (it->locked ? locked : unlocked) << QDBusObjectPath(it.key());
        }
        return unlocked;
    }
    QList<QDBusObjectPath> Unlock(const QList<QDBusObjectPath>& objects, QDBusObjectPath& prompt) {
        bool any = false;
        for (const auto& o : objects) any |= store->items.value(o.path()).locked;
        prompt = QDBusObjectPath(any ? kPrompt : QStringLiteral("/"));
        return any ? QList<QDBusObjectPath>{} : objects;
    }
    QDBusObjectPath ReadAlias(const QString&) { return QDBusObjectPath(kCollection); }
};

class TestSecretService : public QObject {
    Q_OBJECT
    std::unique_ptr<Store> store;
    std::unique_ptr<FakeService> service;
    std::unique_ptr<FakeCollection> collection;
    std::unique_ptr<FakePrompt> promptObj;
    QDBusConnection fakeBus{QStringLiteral("none")};
    using R = Keyring::Result;

    static R readResult(SecretServiceKeyring& k, Keyring::Values& out) {
        bool done = false;
        R r = R::Failed;
        k.readAll([&](R o, const Keyring::Values& v) { done = true; r = o; out = v; });
        if (!QTest::qWaitFor([&] { return done; }, 10000)) return R::Failed;
        return r;
    }
    static R writeResult(SecretServiceKeyring& k, const QString& a, const QString& v) {
        bool done = false;
        R r = R::Failed;
        k.write(a, v, [&](R o) { done = true; r = o; });
        if (!QTest::qWaitFor([&] { return done; }, 10000)) return R::Failed;
        return r;
    }
    static bool read(SecretServiceKeyring& k, Keyring::Values& out) { return readResult(k, out) == R::Ok; }
    static bool write(SecretServiceKeyring& k, const QString& a, const QString& v) { return writeResult(k, a, v) == R::Ok; }
    void serve() {
        fakeBus.registerObject(kRoot, service.get(), QDBusConnection::ExportAllSlots);
        fakeBus.registerObject(kCollection, collection.get(), QDBusConnection::ExportAllSlots);
        fakeBus.registerObject(kPrompt, promptObj.get(), QDBusConnection::ExportAllSlots | QDBusConnection::ExportAllSignals);
        QVERIFY(fakeBus.registerService(QStringLiteral("org.freedesktop.secrets")));
    }
    void put(const StringMap& attrs, const QByteArray& value) { store->add({attrs, value}); }

private slots:
    void initTestCase() {
        if (qEnvironmentVariable("MELO_PRIVATE_BUS") != QLatin1String("1"))
            QSKIP("needs a private session bus: run under dbus-run-session with MELO_PRIVATE_BUS=1");
        qDBusRegisterMetaType<FakeSecret>();
        qDBusRegisterMetaType<StringMap>();
        qDBusRegisterMetaType<QList<QDBusObjectPath>>();
        fakeBus = QDBusConnection::connectToBus(QDBusConnection::SessionBus, QStringLiteral("fake-secrets"));
        QVERIFY(fakeBus.isConnected());
    }
    void init() {
        store = std::make_unique<Store>();
        store->add = [this](const Store::Item& i) {
            const QString path = kCollection + QStringLiteral("/%1").arg(store->next++);
            store->items.insert(path, i);
            fakeBus.registerObject(path, new FakeItem(store.get(), path, fakeBus),
                                   QDBusConnection::ExportAllSlots | QDBusConnection::ExportAllProperties);
        };
        service = std::make_unique<FakeService>(store.get());
        collection = std::make_unique<FakeCollection>(store.get());
        promptObj = std::make_unique<FakePrompt>(store.get());
    }
    void cleanup() {
        fakeBus.unregisterService(QStringLiteral("org.freedesktop.secrets"));
        for (const QString& p : store->items.keys()) fakeBus.unregisterObject(p);
        fakeBus.unregisterObject(kPrompt);
        fakeBus.unregisterObject(kCollection);
        fakeBus.unregisterObject(kRoot);
    }

    void noServiceIsNoKeyring() {
        SecretServiceKeyring k(QStringLiteral("/cfg"));
        Keyring::Values v;
        QCOMPARE(readResult(k, v), R::Absent);
        QCOMPARE(writeResult(k, "jf/password", "pw"), R::Absent);
    }

    void anEmptyKeyringReadsAsNothing() {
        serve();
        SecretServiceKeyring k(QStringLiteral("/cfg"));
        Keyring::Values v{{"stale", "x"}};
        QVERIFY(read(k, v));
        QVERIFY(v.isEmpty());
    }

    void eachAccountIsItsOwnEntry() {
        serve();
        {
            SecretServiceKeyring k(QStringLiteral("/cfg"));
            QVERIFY(write(k, "jf/password", "pw"));
            QVERIFY(write(k, "plex/token", "tok"));
            QVERIFY(write(k, "plex/token", "tok2"));
        }
        QCOMPARE(store->items.size(), 2);
        QSet<QString> seen;
        for (const auto& i : store->items) seen << i.attrs.value("melo-account") + "=" + QString::fromUtf8(i.value);
        QCOMPARE(seen, (QSet<QString>{"jf/password=pw", "plex/token=tok2"}));
        QCOMPARE(store->items.first().attrs, store->attrsOf("jf/password"));
        SecretServiceKeyring again(QStringLiteral("/cfg"));
        Keyring::Values v;
        QVERIFY(read(again, v));
        QCOMPARE(v, (Keyring::Values{{"jf/password", "pw"}, {"plex/token", "tok2"}}));
    }

    void anotherConfigFolderSeesNone() {
        serve();
        SecretServiceKeyring a(QStringLiteral("/cfg"));
        QVERIFY(write(a, "jf/password", "pw"));
        SecretServiceKeyring b(QStringLiteral("/scratch"));
        Keyring::Values v;
        QVERIFY(read(b, v));
        QVERIFY(v.isEmpty());
    }

    void aWriteAfterAnEmptyReadKeepsAnotherAccountsSecret() {
        serve();
        { SecretServiceKeyring k(QStringLiteral("/cfg")); QVERIFY(write(k, "jf/password", "pw")); }
        for (auto& i : store->items) i.hidden = true;
        SecretServiceKeyring k(QStringLiteral("/cfg"));
        Keyring::Values v;
        QVERIFY(read(k, v));
        QVERIFY(v.isEmpty());
        QVERIFY(write(k, "plex/token", "tok"));
        for (auto& i : store->items) i.hidden = false;
        SecretServiceKeyring again(QStringLiteral("/cfg"));
        QVERIFY(read(again, v));
        QCOMPARE(v, (Keyring::Values{{"jf/password", "pw"}, {"plex/token", "tok"}}));
    }

    void aWriteReplacesTheAccountsEntryWhereverItIs() {
        serve();
        put(store->attrsOf("jf/password"), "old");
        store->items.first().elsewhere = true;
        SecretServiceKeyring k(QStringLiteral("/cfg"));
        QVERIFY(write(k, "jf/password", "new"));
        QCOMPARE(store->items.size(), 1);
        QCOMPARE(store->items.first().value, QByteArray("new"));
        Keyring::Values v;
        QVERIFY(read(k, v));
        QCOMPARE(v, (Keyring::Values{{"jf/password", "new"}}));
    }

    void removingAnAccountDeletesOnlyItsEntry() {
        serve();
        SecretServiceKeyring k(QStringLiteral("/cfg"));
        QVERIFY(write(k, "jf/password", "pw"));
        QVERIFY(write(k, "plex/token", "tok"));
        QVERIFY(write(k, "jf/password", ""));
        QCOMPARE(store->items.size(), 1);
        QCOMPARE(store->items.first().attrs.value("melo-account"), QString("plex/token"));
        QVERIFY(write(k, "jf/password", ""));
    }

    void aLockedItemIsUnlockedThroughItsPrompt() {
        serve();
        put(store->attrsOf("jf/password"), "pw");
        store->items.first().locked = true;
        SecretServiceKeyring k(QStringLiteral("/cfg"));
        Keyring::Values v;
        QVERIFY(read(k, v));
        QCOMPARE(store->prompts, 1);
        QCOMPARE(v.value("jf/password"), QString("pw"));
    }

    void aDismissedUnlockPromptIsATemporaryFailure() {
        serve();
        put(store->attrsOf("jf/password"), "pw");
        store->items.first().locked = true;
        store->dismiss = true;
        SecretServiceKeyring k(QStringLiteral("/cfg"));
        Keyring::Values v;
        QCOMPARE(readResult(k, v), R::Failed);
    }

    void aStillLockedItemIsUnlockedOnceOnly() {
        serve();
        put(store->attrsOf("jf/password"), "pw");
        store->items.first().locked = true;
        store->unlockWorks = false;
        SecretServiceKeyring k(QStringLiteral("/cfg"));
        Keyring::Values v;
        QCOMPARE(readResult(k, v), R::Failed);
        QCOMPARE(store->prompts, 1);
    }

    void aCreateThroughAPromptIsSaved() {
        serve();
        store->promptCreates = true;
        SecretServiceKeyring k(QStringLiteral("/cfg"));
        QVERIFY(write(k, "jf/password", "pw"));
        QCOMPARE(store->prompts, 1);
        QCOMPARE(store->items.size(), 1);
        QCOMPARE(store->items.first().value, QByteArray("pw"));
    }

    void aDismissedCreatePromptIsATemporaryFailure() {
        serve();
        store->promptCreates = true;
        store->dismiss = true;
        SecretServiceKeyring k(QStringLiteral("/cfg"));
        QCOMPARE(writeResult(k, "jf/password", "pw"), R::Failed);
        QVERIFY(store->items.isEmpty());
    }

    void aServiceThatDoesNotAnswerIsATemporaryFailure() {
        serve();
        store->silent = true;
        SecretServiceKeyring k(QStringLiteral("/cfg"), QDBusConnection::sessionBus(), 300);
        Keyring::Values v;
        QCOMPARE(readResult(k, v), R::Failed);
    }
};

QTEST_GUILESS_MAIN(TestSecretService)
#include "tst_secretservice.moc"
