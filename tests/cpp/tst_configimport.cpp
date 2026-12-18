#include <QtTest>
#include <QCryptographicHash>
#include <QDirIterator>
#include <QJsonDocument>
#include <QJsonObject>
#include <QLockFile>
#include <QSignalSpy>
#include <QTemporaryDir>

#include "ConfigImport.h"

struct FakeKeyring : Keyring {
    Values* store;
    bool fail = false;
    explicit FakeKeyring(Values* s) : store(s) {}
    void readAll(std::function<void(Result, const Values&)> done) override {
        if (fail) done(Result::Failed, {}); else done(Result::Ok, *store);
    }
    void write(const QString& account, const QString& value, std::function<void(Result)> done) override {
        if (value.isEmpty()) store->remove(account); else store->insert(account, value);
        done(Result::Ok);
    }
};

class TstConfigImport : public QObject {
    Q_OBJECT

    static void put(const QString& path, const QByteArray& data) {
        QDir().mkpath(QFileInfo(path).absolutePath());
        QFile f(path);
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write(data);
    }
    static QByteArray read(const QString& path) {
        QFile f(path);
        return f.open(QIODevice::ReadOnly) ? f.readAll() : QByteArray();
    }
    static QByteArray snapshot(const QString& dir) {
        QStringList rows;
        QDirIterator it(dir, QDir::Files | QDir::Hidden | QDir::System, QDirIterator::Subdirectories);
        while (it.hasNext()) {
            const QFileInfo f = it.nextFileInfo();
            rows << QDir(dir).relativeFilePath(f.filePath()) + u' '
                    + QString::fromLatin1(QCryptographicHash::hash(read(f.filePath()), QCryptographicHash::Sha256).toHex())
                    + u' ' + QString::number(f.lastModified().toMSecsSinceEpoch());
        }
        rows.sort();
        return rows.join(u'\n').toUtf8();
    }
    static QByteArray settingsJson() {
        return QJsonDocument(QJsonObject{
            {"version", 2}, {"cookieSource", "browser"}, {"browser", "firefox"},
            {"browserAccess", QJsonObject{{"firefox", true}}}, {"cookieProfile", "Work"},
            {"streamCookieSource", "browser"}, {"legacyLogin", QJsonObject{{"x", 1}}},
            {"downloadPath", "/music/melo"}, {"crossfadeSeconds", 4},
            {"ui", QJsonObject{{"onboardingDone", true}, {"theme", "gel"}}},
        }).toJson();
    }
    static void release(const QString& d) {
        put(d + "/settings.v2.json", settingsJson());
        put(d + "/library.db", QByteArray(300000, 'L'));
        put(d + "/library.db-wal", QByteArray(5000, 'W'));
        put(d + "/library.db-shm", QByteArray(64, 'S'));
        put(d + "/library.v2.json", "{\"tracks\":[]}");
        put(d + "/themes/mine/theme.json", "{\"version\":12}");
        put(d + "/presets/a.json", "{}");
        put(d + "/subscriptions/s.json", "[]");
        put(d + "/plugins/p/manifest.json", "{}");
        put(d + "/plugin-data/p/storage.json", "{\"k\":1}");
        put(d + "/guest-cookies/Default.json", "[{\"name\":\"VISITOR_INFO1_LIVE\",\"value\":\"guest-default\"}]");
        put(d + "/guest-cookies/Default.txt", "# Netscape HTTP Cookie File\n");
        put(d + "/guest-cookies/Work.json", "[{\"name\":\"SAPISID\",\"value\":\"signed-in-work\"}]");
        put(d + "/guest-cookies/Work.txt", "# Netscape HTTP Cookie File\n");
        QFile::setPermissions(d + "/guest-cookies", QFileDevice::ReadOwner | QFileDevice::WriteOwner | QFileDevice::ExeOwner);
        put(d + "/browser-cookies/firefox.txt", "secret");
        put(d + "/Cache/x", "cache");
        put(d + "/httpcache/y", "cache");
        put(d + "/logs/melo.log", "log");
        put(d + "/yjs-cache/z", "cache");
    }

private slots:
    void copiesTheAllowlistOnly() {
        QTemporaryDir from, to;
        release(from.path());
        const QByteArray before = snapshot(from.path());
        const QString staging = to.path() + "/import-staging";
        qint64 last = -1, total = -1;
        QCOMPARE(ConfigImport::copyInto(from.path(), staging, [&](qint64 d, qint64 t) { last = d; total = t; }), QString());
        QCOMPARE(last, total);
        QVERIFY(total > 300000);
        for (const char* f : { "settings.v2.json", "library.db", "library.db-wal", "library.v2.json", "themes/mine/theme.json",
                               "presets/a.json", "subscriptions/s.json", "plugins/p/manifest.json", "plugin-data/p/storage.json",
                               "guest-cookies/Default.json", "guest-cookies/Default.txt", "guest-cookies/Work.json",
                               "guest-cookies/Work.txt" })
            QCOMPARE(read(staging + u'/' + QLatin1String(f)), read(from.path() + u'/' + QLatin1String(f)));
        for (const char* f : { "library.db-shm", "browser-cookies", "Cache", "httpcache", "logs", "yjs-cache" })
            QVERIFY2(!QFileInfo::exists(staging + u'/' + QLatin1String(f)), f);
#ifndef Q_OS_WIN
        QCOMPARE(QFileInfo(staging + "/guest-cookies").permissions() & 0x0077, QFileDevice::Permissions());
#endif
        QCOMPARE(snapshot(from.path()), before);
    }

    void keepsTheAccountAndProfile() {
        QTemporaryDir d;
        put(d.path() + "/settings.v2.json", settingsJson());
        QVERIFY(ConfigImport::resumeOnboarding(d.path() + "/settings.v2.json"));
        const QJsonObject s = QJsonDocument::fromJson(read(d.path() + "/settings.v2.json")).object();
        QCOMPARE(s["cookieSource"].toString(), QStringLiteral("browser"));
        QCOMPARE(s["cookieProfile"].toString(), QStringLiteral("Work"));
        QCOMPARE(s["streamCookieSource"].toString(), QStringLiteral("browser"));
        QCOMPARE(s["browserAccess"].toObject()["firefox"].toBool(), true);
        QCOMPARE(s["legacyLogin"].toObject()["x"].toInt(), 1);
        QCOMPARE(s["ui"].toObject()["onboardingDone"].toBool(true), false);
        QCOMPARE(s["downloadPath"].toString(), QStringLiteral("/music/melo"));
        QCOMPARE(s["crossfadeSeconds"].toInt(), 4);
        QCOMPARE(s["ui"].toObject()["theme"].toString(), QStringLiteral("gel"));
        QVERIFY(!ConfigImport::resumeOnboarding(d.path() + "/absent.json"));
    }

    void stagedCopyMovesInAtStart() {
        QTemporaryDir from, to;
        release(from.path());
        put(to.path() + "/settings.v2.json", "{\"version\":2}");
        put(to.path() + "/settings.v2.json.bak", "{\"version\":2}");
        put(to.path() + "/library.db", "own");
        put(to.path() + "/library.db-wal", "own wal");
        put(to.path() + "/library.db-shm", "own shm");
        put(to.path() + "/logs/melo.log", "first session");
        const QString staging = to.path() + "/import-staging";
        QCOMPARE(ConfigImport::copyInto(from.path(), staging, {}), QString());
        put(staging + "/.complete", from.path().toUtf8());

        QString log;
        QVERIFY(ConfigImport::applyStaged(to.path(), &log));
        QVERIFY(log.contains(from.path()));
        QCOMPARE(read(to.path() + "/library.db"), read(from.path() + "/library.db"));
        QCOMPARE(read(to.path() + "/library.db-wal"), read(from.path() + "/library.db-wal"));
        QVERIFY(!QFileInfo::exists(to.path() + "/library.db-shm"));
        QVERIFY(!QFileInfo::exists(to.path() + "/settings.v2.json.bak"));
        QCOMPARE(read(to.path() + "/settings.v2.json"), read(from.path() + "/settings.v2.json"));
        QCOMPARE(read(to.path() + "/plugin-data/p/storage.json"), QByteArray("{\"k\":1}"));
        QCOMPARE(read(to.path() + "/logs/melo.log"), QByteArray("first session"));
        QVERIFY(!QFileInfo::exists(staging));
        const QJsonObject rec = QJsonDocument::fromJson(read(to.path() + "/import.json")).object();
        QCOMPARE(rec["result"].toString(), QStringLiteral("imported"));
        QCOMPARE(rec["from"].toString(), from.path());
        QVERIFY(!ConfigImport::applyStaged(to.path()));
    }

    void unfinishedCopyIsDropped() {
        QTemporaryDir to;
        put(to.path() + "/library.db", "own");
        put(to.path() + "/import-staging/library.db", "half");
        QString log;
        QVERIFY(!ConfigImport::applyStaged(to.path(), &log));
        QVERIFY(!log.isEmpty());
        QCOMPARE(read(to.path() + "/library.db"), QByteArray("own"));
        QVERIFY(!QFileInfo::exists(to.path() + "/import-staging"));
    }

    void offeredOnce() {
        QTemporaryDir from, to;
        release(from.path());
        {
            ConfigImport off(from.path(), to.path(), false);
            QVERIFY(!off.offered());
            ConfigImport self(from.path(), from.path(), true);
            QVERIFY(!self.offered());
            QTemporaryDir empty;
            ConfigImport none(empty.path(), to.path(), true);
            QVERIFY(!none.offered());
        }
        ConfigImport first(from.path(), to.path(), true);
        QVERIFY(first.offered());
        QSignalSpy changed(&first, &ConfigImport::changed);
        first.decline();
        QVERIFY(!first.offered());
        QCOMPARE(changed.count(), 1);
        QCOMPARE(QJsonDocument::fromJson(read(to.path() + "/import.json")).object()["result"].toString(),
                 QStringLiteral("declined"));
        ConfigImport second(from.path(), to.path(), true);
        QVERIFY(!second.offered());
    }

    void waitsForARunningRelease() {
        QTemporaryDir from, to;
        release(from.path());
        QLockFile lock(from.path() + "/melo.lock");
        QVERIFY(lock.tryLock());
        QVERIFY(ConfigImport::sourceRunning(from.path()));
        const QByteArray before = snapshot(from.path());
        ConfigImport imp(from.path(), to.path(), true);
        imp.start();
        QCOMPARE(imp.state(), QStringLiteral("running"));
        QVERIFY(!QFileInfo::exists(to.path() + "/import-staging"));
        QCOMPARE(snapshot(from.path()), before);
        lock.unlock();
        QVERIFY(!ConfigImport::sourceRunning(from.path()));
        put(from.path() + "/melo.lock", "999999999\nmelo\n" + QSysInfo::machineHostName().toUtf8() + "\n");
        QVERIFY(!ConfigImport::sourceRunning(from.path()));
    }

    void importsWhole() {
        QTemporaryDir from, to;
        release(from.path());
        const QByteArray before = snapshot(from.path());
        ConfigImport imp(from.path(), to.path(), true);
        QSignalSpy restart(&imp, &ConfigImport::restartWanted);
        imp.start();
        QCOMPARE(imp.state(), QStringLiteral("copying"));
        QTRY_COMPARE_WITH_TIMEOUT(imp.state(), QStringLiteral("done"), 10000);
        QCOMPARE(restart.count(), 1);
        QVERIFY(imp.relaunchPending());
        QCOMPARE(imp.progress(), 1.0);
        QCOMPARE(read(to.path() + "/import-staging/.complete"), from.path().toUtf8());
        QCOMPARE(QJsonDocument::fromJson(read(to.path() + "/import-staging/settings.v2.json")).object()["cookieProfile"].toString(),
                 QStringLiteral("Work"));
        QCOMPARE(snapshot(from.path()), before);
        QVERIFY(ConfigImport::applyStaged(to.path()));
        QCOMPARE(read(to.path() + "/library.db"), read(from.path() + "/library.db"));
        ConfigImport next(from.path(), to.path(), true);
        QVERIFY(!next.offered());
        QCOMPARE(snapshot(from.path()), before);
    }

    void bringsEveryProfile() {
        QTemporaryDir from, to;
        release(from.path());
        put(from.path() + "/settings.v2.json", QJsonDocument(QJsonObject{
            {"version", 2}, {"cookieSource", "guest"}, {"cookieProfile", "Work"}, {"streamCookieSource", "same"},
            {"accountSalt", QString(64, u'a')},
            {"plugins", QJsonObject{{"settings", QJsonObject{{"lb", QJsonObject{{"region@slotwork", "eu"}}}}}}},
        }).toJson());
        put(from.path() + "/library.db", "plays: Default 3, Work 5; likes: Work 2");
        put(to.path() + "/guest-cookies/Default.json", "[{\"name\":\"VISITOR_INFO1_LIVE\",\"value\":\"preview\"}]");
        put(to.path() + "/settings.v2.json", "{\"version\":2,\"cookieProfile\":\"Default\"}");
        QHash<QString, Keyring::Values> keyrings;
        keyrings[QDir(from.path()).absolutePath()] = {{"lb/token@slotwork", "work-token"}, {"lb/token@slotdefault", "default-token"}};
        keyrings[QDir(to.path()).absolutePath()] = {{"other/token@x", "preview's own"}};
        const auto before = keyrings[QDir(from.path()).absolutePath()];
        const QByteArray files = snapshot(from.path());

        ConfigImport imp(from.path(), to.path(), true, [&keyrings](const QString& scope) {
            return std::make_unique<FakeKeyring>(&keyrings[QDir(scope).absolutePath()]);
        });
        imp.start();
        QTRY_COMPARE_WITH_TIMEOUT(imp.state(), QStringLiteral("done"), 10000);
        QVERIFY(ConfigImport::applyStaged(to.path()));

        for (const char* f : { "guest-cookies/Default.json", "guest-cookies/Default.txt", "guest-cookies/Work.json",
                               "guest-cookies/Work.txt", "library.db" })
            QCOMPARE(read(to.path() + u'/' + QLatin1String(f)), read(from.path() + u'/' + QLatin1String(f)));
        const QJsonObject s = QJsonDocument::fromJson(read(to.path() + "/settings.v2.json")).object();
        QCOMPARE(s["cookieSource"].toString(), QStringLiteral("guest"));
        QCOMPARE(s["cookieProfile"].toString(), QStringLiteral("Work"));
        QCOMPARE(s["accountSalt"].toString(), QString(64, u'a'));
        QCOMPARE(s["plugins"].toObject()["settings"].toObject()["lb"].toObject()["region@slotwork"].toString(),
                 QStringLiteral("eu"));
        const auto& mine = keyrings[QDir(to.path()).absolutePath()];
        QCOMPARE(mine.value("lb/token@slotwork"), QStringLiteral("work-token"));
        QCOMPARE(mine.value("lb/token@slotdefault"), QStringLiteral("default-token"));
        QCOMPARE(mine.value("other/token@x"), QStringLiteral("preview's own"));
        QCOMPARE(snapshot(from.path()), files);
        QCOMPARE(keyrings[QDir(from.path()).absolutePath()], before);
    }

    void keyringThatDoesNotAnswerStillImports() {
        QTemporaryDir from, to;
        release(from.path());
        Keyring::Values a, b;
        ConfigImport imp(from.path(), to.path(), true, [&](const QString& scope) {
            auto k = std::make_unique<FakeKeyring>(scope == from.path() ? &a : &b);
            k->fail = true;
            return k;
        });
        imp.start();
        QTRY_COMPARE_WITH_TIMEOUT(imp.state(), QStringLiteral("done"), 10000);
        QVERIFY(b.isEmpty());
        QVERIFY(QFileInfo::exists(to.path() + "/import-staging/guest-cookies/Work.json"));
    }
};

QTEST_GUILESS_MAIN(TstConfigImport)
#include "tst_configimport.moc"
