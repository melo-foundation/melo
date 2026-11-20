#include <QtTest>
#include <functional>
#include <QJSValue>
#include <QQmlComponent>
#include <QQmlContext>
#include <QQmlEngine>
#include <QQuickItem>
#include <QQuickWindow>

// Which browser stores melo reads, and when: at start only the one in use,
// and only with its permission; an account menu opening reads none; a browser
// is read once picked, and one melo may not read asks first.

class FakeSettings : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString cookieSource MEMBER cookieSource NOTIFY changed)
    Q_PROPERTY(QString cookieProfile MEMBER cookieProfile NOTIFY changed)
    Q_PROPERTY(QString browser MEMBER browser NOTIFY changed)
    Q_PROPERTY(QString streamCookieSource MEMBER streamCookieSource NOTIFY changed)
    Q_PROPERTY(QString metadataAutoEnrich MEMBER metadataAutoEnrich NOTIFY changed)
    Q_PROPERTY(bool tagLastfm MEMBER tagLastfm NOTIFY changed)
    Q_PROPERTY(QString lastfmApiKey MEMBER lastfmApiKey NOTIFY changed)
    Q_PROPERTY(QString dataDir MEMBER dataDir NOTIFY changed)
    Q_PROPERTY(QString homeSource MEMBER homeSource NOTIFY changed)
    Q_PROPERTY(QString language MEMBER language NOTIFY changed)
    Q_PROPERTY(QString region MEMBER region NOTIFY changed)
    Q_PROPERTY(double crossfadeSeconds MEMBER crossfadeSeconds NOTIFY changed)
    Q_PROPERTY(bool discordStatus MEMBER off NOTIFY changed)
    Q_PROPERTY(bool sendPlayback MEMBER on NOTIFY changed)
    Q_PROPERTY(bool silenceSkip MEMBER on NOTIFY changed)
    Q_PROPERTY(bool tagDeezer MEMBER on NOTIFY changed)
    Q_PROPERTY(bool tagMusicBrainz MEMBER on NOTIFY changed)
    Q_PROPERTY(bool tagYoutubeMusic MEMBER on NOTIFY changed)
    Q_PROPERTY(QVariantMap ui MEMBER ui NOTIFY changed)
    Q_PROPERTY(QVariantMap browserAccess MEMBER browserAccess NOTIFY changed)
public:
    QVariantMap browserAccess;
    Q_INVOKABLE void setBrowserAllowed(const QString& b, bool on) {
        browserAccess[b] = on;
        emit changed();
    }
    QString homeSource = "youtube", language, region;
    double crossfadeSeconds = 0;
    bool on = true, off = false;
    QVariantMap ui;
    QString cookieSource = "guest", cookieProfile = "Default", browser = "firefox";
    QString streamCookieSource = "same", metadataAutoEnrich = "new", lastfmApiKey, dataDir = "/nonexistent";
    bool tagLastfm = false;
    Q_INVOKABLE QVariant uiGet(const QString&, const QVariant& fallback = {}) const { return fallback; }
    Q_INVOKABLE void uiSet(const QString&, const QVariant&) {}
signals:
    void changed();
};

class FakeThemes : public QObject {
    Q_OBJECT
    Q_PROPERTY(QVariantMap settings MEMBER settings NOTIFY changed)
public:
    QVariantMap settings;
    Q_INVOKABLE QString matchingPreset(const QString&) const { return {}; }
    Q_INVOKABLE QVariantList presets(const QString&) const { return {}; }
    Q_INVOKABLE void applyPreset(const QString&, const QString&) {}
    Q_INVOKABLE void setThemeSetting(const QString&, const QVariant&) {}
signals:
    void changed();
};

// Answers the account calls at once and records every cookies/status asked.
class FakeSidecar : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool ready READ ready NOTIFY readyChanged)
public:
    QQmlEngine* engine = nullptr;
    QStringList statusAsked;   // "browser:<id>" or "guest:<profile>"
    QStringList freshAsked;    // the asks that re-read the browser's store
    int imports = 0;
    bool ready() const { return true; }
    Q_INVOKABLE void rpc(const QString& method, const QVariantMap& params, QJSValue cb) {
        QVariantMap result;
        if (method == "cookies/browsers") result["browsers"] = QStringList{"firefox", "chrome"};
        else if (method == "cookies/profiles") result["profiles"] = QStringList{"Default"};
        else if (method == "cookies/import") { ++imports; result["count"] = 3; }
        else if (method == "cookies/status") {
            const bool browser = params.value("source").toString() == "browser";
            statusAsked << (browser ? "browser:" + params.value("browser").toString()
                                    : "guest:" + params.value("profile").toString());
            if (params.value("fresh").toBool()) freshAsked << statusAsked.last();
            result["signedIn"] = false;
        } else if (method == "settings/locales") {
            result["locales"] = QVariantList{}; result["regions"] = QVariantList{};
        }
        if (cb.isCallable())
            cb.call({engine->toScriptValue(QVariantMap{{"ok", true}, {"result", result}})});
    }
    QStringList browsersAsked() const {
        QStringList out;
        for (const QString& s : statusAsked) if (s.startsWith("browser:")) out << s;
        return out;
    }
signals:
    void readyChanged();
};

class TstAccountReads : public QObject {
    Q_OBJECT

    std::unique_ptr<QQmlEngine> engine_;
    FakeSettings settings_;
    FakeSidecar sidecar_;
    FakeThemes themes_;

    QObject* make(const QByteArray& qml) {
        QQmlComponent c(engine_.get());
        c.setData(qml, QUrl::fromLocalFile(QStringLiteral(MELO_SOURCE_DIR "/src/qml/tst_inline.qml")));
        QObject* o = c.create();
        if (!o) qWarning() << c.errors();
        return o;
    }

private slots:
    void init() {
        engine_ = std::make_unique<QQmlEngine>();
        sidecar_.engine = engine_.get();
        sidecar_.statusAsked.clear();
        sidecar_.freshAsked.clear();
        sidecar_.imports = 0;
        settings_.cookieSource = "guest";
        settings_.browser = "firefox";
        settings_.browserAccess = {};
        engine_->rootContext()->setContextProperty("Settings", &settings_);
        engine_->rootContext()->setContextProperty("sidecar", &sidecar_);
        engine_->rootContext()->setContextProperty("ThemeBackend", &themes_);
    }
    void cleanup() { engine_.reset(); }

    void startReadsNoBrowser() {
        std::unique_ptr<QObject> o(make("import QtQuick\nimport \".\"\nQtObject { property var e: AccountStore.entries }"));
        QVERIFY(o);
        QTRY_VERIFY(sidecar_.statusAsked.contains("guest:Default"));
        QCOMPARE(sidecar_.browsersAsked(), QStringList{});
    }

    void browserInUseIsRead() {
        settings_.cookieSource = "browser";
        settings_.browser = "chrome";
        settings_.browserAccess = {{"chrome", true}, {"firefox", true}};
        std::unique_ptr<QObject> o(make("import QtQuick\nimport \".\"\nQtObject { property var e: AccountStore.entries }"));
        QVERIFY(o);
        QTRY_VERIFY(sidecar_.browsersAsked().contains("browser:chrome"));
        QVERIFY(!sidecar_.browsersAsked().contains("browser:firefox"));
    }

    void browserInUseNotAllowedIsNotRead() {
        settings_.cookieSource = "browser";
        settings_.browser = "chrome";
        std::unique_ptr<QObject> o(make("import QtQuick\nimport \".\"\nQtObject { property var e: AccountStore.entries }"));
        QVERIFY(o);
        QTest::qWait(50);
        QCOMPARE(sidecar_.browsersAsked(), QStringList{});
    }

    // a menu opening re-reads exactly the browsers melo may read
    void accountMenuReadsOnlyAllowedBrowsers() {
        settings_.browserAccess = {{"chrome", true}};
        std::unique_ptr<QObject> o(make("import QtQuick\nimport \".\"\nQtObject { function menu() { AccountStore.refresh(true) } }"));
        QVERIFY(o);
        QMetaObject::invokeMethod(o.get(), "menu");
        QTRY_COMPARE(sidecar_.freshAsked, QStringList{"browser:chrome"});
        QTest::qWait(50);
        QCOMPARE(sidecar_.browsersAsked(), QStringList{"browser:chrome"});
    }
    void accountMenuReadsNoBrowserNoneAllowed() {
        std::unique_ptr<QObject> o(make("import QtQuick\nimport \".\"\nQtObject { function menu() { AccountStore.refresh(true) } }"));
        QVERIFY(o);
        QMetaObject::invokeMethod(o.get(), "menu");
        QTest::qWait(50);
        QCOMPARE(sidecar_.browsersAsked(), QStringList{});
    }

    // the title bar and setup pick through AccountStore.choose with their own dialog
    void pickingAnAllowedBrowserReadsOnlyIt() {
        settings_.browserAccess = {{"chrome", true}};
        std::unique_ptr<QObject> o(make("import QtQuick\nimport \".\"\nimport \"components\"\n"
            "Item { PromptDialog { id: p; objectName: \"p\" }\n"
            "  function pick(id) { AccountStore.choose(AccountStore.entries.find((e) => e.id === id), p, null) } }"));
        QVERIFY(o);
        QTRY_VERIFY(o->findChild<QObject*>("p"));
        QTest::qWait(20);
        // one pick: switched to it and read afresh, no dialog
        QMetaObject::invokeMethod(o.get(), "pick", Q_ARG(QVariant, QVariant(QStringLiteral("chrome"))));
        QVERIFY(!o->findChild<QObject*>("p")->property("visible").toBool());
        QCOMPARE(settings_.cookieSource, QString("browser"));
        QCOMPARE(settings_.browser, QString("chrome"));
        QTRY_VERIFY(sidecar_.freshAsked.contains("browser:chrome"));
        QCOMPARE(sidecar_.browsersAsked().filter("firefox"), QStringList{});
        // away and back again: one pick, read again
        QMetaObject::invokeMethod(o.get(), "pick", Q_ARG(QVariant, QVariant(QStringLiteral("Default"))));
        QCOMPARE(settings_.cookieSource, QString("guest"));
        sidecar_.freshAsked.clear();
        QMetaObject::invokeMethod(o.get(), "pick", Q_ARG(QVariant, QVariant(QStringLiteral("chrome"))));
        QCOMPARE(settings_.cookieSource, QString("browser"));
        QTRY_VERIFY(sidecar_.freshAsked.contains("browser:chrome"));
    }

    void pickingABrowserNotAllowedAsksAndCancelReadsNothing() {
        std::unique_ptr<QObject> o(make("import QtQuick\nimport \".\"\nimport \"components\"\n"
            "Item { PromptDialog { id: p; objectName: \"p\" }\n"
            "  function pick(id) { AccountStore.choose(AccountStore.entries.find((e) => e.id === id), p, null) } }"));
        QVERIFY(o);
        QTest::qWait(20);
        QObject* p = o->findChild<QObject*>("p");
        QMetaObject::invokeMethod(o.get(), "pick", Q_ARG(QVariant, QVariant(QStringLiteral("firefox"))));
        QVERIFY(p->property("visible").toBool());
        QCOMPARE(p->property("message").toString(), QString("Let melo read Firefox's cookies?"));
        QCOMPARE(p->property("okLabel").toString(), QString("Allow"));
        QCOMPARE(p->property("cancelLabel").toString(), QString("Cancel"));
        QMetaObject::invokeMethod(p->findChild<QObject*>("promptCancel"), "clicked");
        QVERIFY(!p->property("visible").toBool());
        QTest::qWait(50);
        QCOMPARE(sidecar_.browsersAsked(), QStringList{});
        QVERIFY(!settings_.browserAccess.value("firefox").toBool());
        QCOMPARE(settings_.cookieSource, QString("guest"));
    }

    void allowIsRememberedThenReads() {
        std::unique_ptr<QObject> o(make("import QtQuick\nimport \".\"\nimport \"components\"\n"
            "Item { PromptDialog { id: p; objectName: \"p\" }\n"
            "  function pick(id) { AccountStore.choose(AccountStore.entries.find((e) => e.id === id), p, null) } }"));
        QVERIFY(o);
        QTest::qWait(20);
        QObject* p = o->findChild<QObject*>("p");
        QMetaObject::invokeMethod(o.get(), "pick", Q_ARG(QVariant, QVariant(QStringLiteral("firefox"))));
        QMetaObject::invokeMethod(p->findChild<QObject*>("promptOk"), "clicked");
        QVERIFY(settings_.browserAccess.value("firefox").toBool());
        // Allow switches to it at once
        QCOMPARE(settings_.cookieSource, QString("browser"));
        QCOMPARE(settings_.browser, QString("firefox"));
        QTRY_VERIFY(sidecar_.freshAsked.contains("browser:firefox"));
        QCOMPARE(sidecar_.browsersAsked().filter("chrome"), QStringList{});
        // asked once: the next pick of it reads without asking
        sidecar_.freshAsked.clear();
        QMetaObject::invokeMethod(o.get(), "pick", Q_ARG(QVariant, QVariant(QStringLiteral("chrome"))));
        QVERIFY(p->property("visible").toBool());
        QMetaObject::invokeMethod(p->findChild<QObject*>("promptCancel"), "clicked");
        QCOMPARE(sidecar_.freshAsked, QStringList{});
    }

    // the window loads against stubs; its look is not under test
    void setupOpensWithoutReadingBrowsers() {
        const QtMessageHandler prev = qInstallMessageHandler([](QtMsgType t, const QMessageLogContext&, const QString& m) {
            if (t != QtWarningMsg) std::fprintf(stderr, "%s\n", qPrintable(m));
        });
        auto restore = qScopeGuard([prev] { qInstallMessageHandler(prev); });
        std::unique_ptr<QObject> o(make("import QtQuick\nimport \"components\"\nOnboardingWindow { }"));
        QVERIFY(o);
        QMetaObject::invokeMethod(o.get(), "open");
        QTest::qWait(50);
        QVERIFY(sidecar_.statusAsked.contains("guest:Default"));
        QCOMPARE(sidecar_.browsersAsked(), QStringList{});
    }

    // Settings opens without reading a browser, and so does its Account/Profile
    // dropdown; picking a browser there asks first
    void settingsReadsNoBrowserUntilOnePickedAndAllowed() {
        const QtMessageHandler prev = qInstallMessageHandler([](QtMsgType t, const QMessageLogContext&, const QString& m) {
            if (t != QtWarningMsg) std::fprintf(stderr, "%s\n", qPrintable(m));
        });
        auto restore = qScopeGuard([prev] { qInstallMessageHandler(prev); });
        std::unique_ptr<QObject> o(make("import QtQuick\nimport \"components\"\nSettingsWindow { }"));
        QVERIFY(o);
        QMetaObject::invokeMethod(o.get(), "open", Q_ARG(QVariant, QVariant(QStringLiteral("personalization"))));
        QTest::qWait(50);
        QCOMPARE(o->property("tab").toString(), QString("personalization"));
        QVERIFY(sidecar_.statusAsked.contains("guest:Default"));
        QCOMPARE(sidecar_.browsersAsked(), QStringList{});
        QObject* select = o->findChild<QObject*>("accountSelect");
        QVERIFY(select);
        QMetaObject::invokeMethod(select, "clicked");
        QTest::qWait(50);
        QCOMPARE(sidecar_.browsersAsked(), QStringList{});
        QMetaObject::invokeMethod(select, "picked", Q_ARG(QString, QStringLiteral("browser:chrome")));
        QObject* p = o->findChild<QObject*>("winPrompt");
        QVERIFY(p && p->property("visible").toBool());
        QCOMPARE(p->property("message").toString(), QString("Let melo read Chrome's cookies?"));
        QMetaObject::invokeMethod(p->findChild<QObject*>("promptCancel"), "clicked");
        QTest::qWait(50);
        QCOMPARE(sidecar_.browsersAsked(), QStringList{});
        QMetaObject::invokeMethod(select, "picked", Q_ARG(QString, QStringLiteral("browser:chrome")));
        QMetaObject::invokeMethod(p->findChild<QObject*>("promptOk"), "clicked");
        QTRY_VERIFY(sidecar_.freshAsked.contains("browser:chrome"));
        QVERIFY(settings_.browserAccess.value("chrome").toBool());
        QCOMPARE(settings_.cookieSource, QString("browser"));
    }

    // the import asks as the menu does
    void importAsksFirst() {
        const QtMessageHandler prev = qInstallMessageHandler([](QtMsgType t, const QMessageLogContext&, const QString& m) {
            if (t != QtWarningMsg) std::fprintf(stderr, "%s\n", qPrintable(m));
        });
        auto restore = qScopeGuard([prev] { qInstallMessageHandler(prev); });
        std::unique_ptr<QObject> o(make("import QtQuick\nimport \"components\"\nSettingsWindow { }"));
        QVERIFY(o);
        QMetaObject::invokeMethod(o.get(), "open", Q_ARG(QVariant, QVariant(QStringLiteral("personalization"))));
        QTest::qWait(50);
        QMetaObject::invokeMethod(o->findChild<QObject*>("importButton"), "clicked");
        QObject* p = o->findChild<QObject*>("winPrompt");
        QVERIFY(p->property("visible").toBool());
        QCOMPARE(p->property("message").toString(), QString("Let melo read Firefox's cookies?"));
        QMetaObject::invokeMethod(p->findChild<QObject*>("promptCancel"), "clicked");
        QTest::qWait(20);
        QCOMPARE(sidecar_.imports, 0);
        QMetaObject::invokeMethod(o->findChild<QObject*>("importButton"), "clicked");
        QMetaObject::invokeMethod(p->findChild<QObject*>("promptOk"), "clicked");
        QTRY_COMPARE(sidecar_.imports, 1);
        // allowed: the next import does not ask
        QTRY_VERIFY(!o->property("importing").toBool());
        QMetaObject::invokeMethod(o->findChild<QObject*>("importButton"), "clicked");
        QVERIFY(!p->property("visible").toBool());
        QTRY_COMPARE(sidecar_.imports, 2);
    }

    // a row per browser, on while allowed; off is saved
    void settingsRowTurnsABrowserOff() {
        const QtMessageHandler prev = qInstallMessageHandler([](QtMsgType t, const QMessageLogContext&, const QString& m) {
            if (t != QtWarningMsg) std::fprintf(stderr, "%s\n", qPrintable(m));
        });
        auto restore = qScopeGuard([prev] { qInstallMessageHandler(prev); });
        settings_.browserAccess = {{"chrome", true}};
        std::unique_ptr<QObject> o(make("import QtQuick\nimport \"components\"\nSettingsWindow { }"));
        QVERIFY(o);
        QMetaObject::invokeMethod(o.get(), "open", Q_ARG(QVariant, QVariant(QStringLiteral("personalization"))));
        // Repeater rows are in the visual tree, not QObject children
        auto* window = qobject_cast<QQuickWindow*>(o.get());
        QVERIFY(window);
        std::function<QQuickItem*(QQuickItem*, const QString&)> find = [&](QQuickItem* it, const QString& n) -> QQuickItem* {
            if (it->objectName() == n) return it;
            for (QQuickItem* c : it->childItems()) if (QQuickItem* r = find(c, n)) return r;
            return nullptr;
        };
        QQuickItem* chrome = nullptr;
        QTRY_VERIFY((chrome = find(window->contentItem(), "browserAccess:chrome")));
        QQuickItem* firefox = find(window->contentItem(), "browserAccess:firefox");
        QVERIFY(firefox);
        QCOMPARE(chrome->property("name").toString(), QString("Read Chrome cookies"));
        QVERIFY(chrome->isVisible() && firefox->isVisible());
        QVERIFY(!find(window->contentItem(), "browserAccess:brave")->isVisible());
        QQuickItem* toggle = nullptr;
        std::function<QQuickItem*(QQuickItem*)> toggleIn = [&](QQuickItem* it) -> QQuickItem* {
            if (it->metaObject()->indexOfSignal("toggled(bool)") >= 0) return it;
            for (QQuickItem* c : it->childItems()) if (QQuickItem* r = toggleIn(c)) return r;
            return nullptr;
        };
        toggle = toggleIn(chrome);
        QVERIFY(toggle);
        QCOMPARE(toggle->property("checked").toBool(), true);
        QMetaObject::invokeMethod(toggle, "toggled", Q_ARG(bool, false));
        QCOMPARE(settings_.browserAccess.value("chrome").toBool(), false);
        QTRY_COMPARE(toggle->property("checked").toBool(), false);
        QCOMPARE(sidecar_.browsersAsked(), QStringList{});
    }

    // Browser mode: setup and Settings re-read no store; the account dropdown
    // re-reads the allowed browsers only
    void browserModeDropdownReReadsAllowedOnly() {
        const QtMessageHandler prev = qInstallMessageHandler([](QtMsgType t, const QMessageLogContext&, const QString& m) {
            if (t != QtWarningMsg) std::fprintf(stderr, "%s\n", qPrintable(m));
        });
        auto restore = qScopeGuard([prev] { qInstallMessageHandler(prev); });
        settings_.cookieSource = "browser";
        settings_.browser = "chrome";
        settings_.browserAccess = {{"chrome", true}};
        std::unique_ptr<QObject> setup(make("import QtQuick\nimport \"components\"\nOnboardingWindow { }"));
        std::unique_ptr<QObject> win(make("import QtQuick\nimport \"components\"\nSettingsWindow { }"));
        QVERIFY(setup && win);
        QMetaObject::invokeMethod(setup.get(), "open");
        QMetaObject::invokeMethod(win.get(), "open", Q_ARG(QVariant, QVariant(QStringLiteral("personalization"))));
        QTest::qWait(50);
        QTRY_VERIFY(sidecar_.browsersAsked().contains("browser:chrome"));
        QVERIFY(!sidecar_.browsersAsked().contains("browser:firefox"));
        QCOMPARE(sidecar_.freshAsked, QStringList{});
        QObject* select = win->findChild<QObject*>("accountSelect");
        QVERIFY(select);
        QMetaObject::invokeMethod(select, "clicked");
        QTRY_COMPARE(sidecar_.freshAsked, QStringList{"browser:chrome"});
        QVERIFY(!sidecar_.browsersAsked().contains("browser:firefox"));
    }
};

QTEST_MAIN(TstAccountReads)
#include "tst_accountreads.moc"
