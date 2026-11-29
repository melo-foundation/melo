#include <QtTest>
#include <QJSValue>
#include <QQmlComponent>
#include <QQmlContext>
#include <QQmlEngine>
#include <QQuickItem>
#include <QQuickWindow>
#include <QSet>
#include <cstdio>
#include <functional>

// First run and Appearance over a stand-in theme store: the Player row follows a
// theme pick, and a colour or theme pick keeps the swatch rows while the theme
// still has both kinds.

class FakeSettings : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString cookieSource MEMBER cookieSource NOTIFY changed)
    Q_PROPERTY(QString metadataAutoEnrich MEMBER metadataAutoEnrich NOTIFY changed)
    Q_PROPERTY(bool tagLastfm MEMBER off NOTIFY changed)
    Q_PROPERTY(QString lastfmApiKey MEMBER lastfmApiKey NOTIFY changed)
    Q_PROPERTY(bool sendPlayback MEMBER on NOTIFY changed)
    Q_PROPERTY(QVariantMap ui MEMBER ui NOTIFY changed)
public:
    QString cookieSource = "guest", metadataAutoEnrich = "new", lastfmApiKey;
    bool on = true, off = false;
    QVariantMap ui;
    Q_INVOKABLE QVariant uiGet(const QString& k, const QVariant& fallback = {}) const { return ui.value(k, fallback); }
    Q_INVOKABLE void uiSet(const QString& k, const QVariant& v) { ui[k] = v; }
signals:
    void changed();
};

// a whole-theme switch takes the theme's player part, as ThemeStore's does
class FakeThemes : public QObject {
    Q_OBJECT
    Q_PROPERTY(QVariantMap settings READ settings NOTIFY settingsChanged)
    Q_PROPERTY(QString activeId MEMBER activeId NOTIFY themeChanged)
    Q_PROPERTY(bool dirty MEMBER off NOTIFY themeChanged)
    Q_PROPERTY(QVariantList themes READ themes NOTIFY themesChanged)
    Q_PROPERTY(QString colourMode MEMBER colourMode NOTIFY presetsChanged)
    Q_PROPERTY(QVariantList colourPresets READ colourPresets NOTIFY presetsChanged)
    Q_PROPERTY(QVariantList transparencyPresets READ transparencyPresets NOTIFY presetsChanged)
    Q_PROPERTY(QString lightPick MEMBER lightPick NOTIFY presetsChanged)
    Q_PROPERTY(QString darkPick MEMBER darkPick NOTIFY presetsChanged)
    Q_PROPERTY(QString wornColour READ wornColour NOTIFY presetsChanged)
    Q_PROPERTY(QString wornTransparency MEMBER glass NOTIFY presetsChanged)
    Q_PROPERTY(bool colourCustom MEMBER off NOTIFY themeChanged)
    Q_PROPERTY(bool transparencyCustom MEMBER glassCustom NOTIFY themeChanged)
public:
    QString activeId = "modern", colourMode = "dark", lightPick = "light", darkPick = "dark", glass = "solid";
    bool off = false, glassCustom = false;
    QStringList glassIds{"solid", "frosted", "clear"};   // the transparency presets
    QString desktop = "#606060";   // the desktop colour the swatches show
    QSet<QString> edited;   // the parts edited since the theme was picked
    const QMap<QString, QString> playerOf{{"modern", "rows"}, {"gel", "gel-player"}, {"hifi", "hifi-deck"}};
    QVariantMap settings() const { return {{"player", playerOf.value(activeId)}}; }
    QVariantList themes() const {
        return {QVariantMap{{"id", "modern"}, {"name", "Modern"}, {"builtIn", true}},
                QVariantMap{{"id", "hifi"}, {"name", "Hi-Fi"}, {"builtIn", true}},
                QVariantMap{{"id", "gel"}, {"name", "Gel"}, {"builtIn", true}}};
    }
    QVariantMap preset(const char* id, const char* name, const char* mode) const {
        return {{"id", id}, {"name", name}, {"mode", mode}, {"swatch", QVariantList{"#202020", "#404040", desktop}}};
    }
    // a fresh list on every read, as ThemeStore's
    QVariantList colourPresets() const {
        if (activeId == "gel") return {preset("aqua", "Aqua", "light"), preset("aqua-dark", "Aqua Dark", "dark")};
        return {preset("light", "Light", "light"), preset("dark", "Dark", "dark"), preset("midnight", "Midnight", "dark")};
    }
    QVariantList transparencyPresets() const {
        QVariantList out;
        for (const QString& id : glassIds) out << QVariantMap{{"id", id}, {"name", id.left(1).toUpper() + id.mid(1)}};
        return out;
    }
    void setGlass(const QStringList& ids, const QString& worn) { glassIds = ids; glass = worn; emit presetsChanged(); }
    QString wornColour() const { return colourMode == "light" ? lightPick : darkPick; }
    // Hi-Fi's own player is no preset
    Q_INVOKABLE QString matchingPreset(const QString& kind) const {
        return kind == "player" && activeId != "hifi" ? playerOf.value(activeId) : QString();
    }
    Q_INVOKABLE bool partDirty(const QString& part) const { return edited.contains(part); }
    void edit(const QString& part) { edited.insert(part); emit settingsChanged(); }
    Q_INVOKABLE QVariantList presets(const QString& kind) const {
        if (kind != "player") return {};
        return {QVariantMap{{"id", "rows"}, {"name", "Classic"}}, QVariantMap{{"id", "gel-player"}, {"name", "Gel Player"}},
                QVariantMap{{"id", "hifi-deck"}, {"name", "Hi-Fi Deck"}}};
    }
    Q_INVOKABLE void applyPreset(const QString& kind, const QString&) { edit(kind); }
    Q_INVOKABLE void discardPart(const QString& part) { edited.remove(part); emit settingsChanged(); }
    Q_INVOKABLE void setThemeSetting(const QString&, const QVariant&) {}
    Q_INVOKABLE QVariantMap themeResolved(const QString&) const { return {}; }
    Q_INVOKABLE void setActive(const QString& id) {
        activeId = id;
        edited.clear();
        if (id == "gel") { lightPick = "aqua"; darkPick = "aqua-dark"; }
        emit themeChanged(); emit settingsChanged(); emit presetsChanged();
    }
    Q_INVOKABLE void pickColour(const QString& kind, const QString& id) {
        (kind == "light" ? lightPick : darkPick) = id;
        emit presetsChanged();
    }
    QStringList glassPicks;
    Q_INVOKABLE void pickTransparency(const QString& id) { glassPicks << id; glass = id; emit presetsChanged(); }
    void moveDesktop(const QString& c) { desktop = c; emit presetsChanged(); }
signals:
    void themeChanged();
    void settingsChanged();
    void themesChanged();
    void presetsChanged();
};

class FakeSidecar : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool ready READ ready NOTIFY readyChanged)
public:
    bool ready() const { return false; }
    Q_INVOKABLE void rpc(const QString&, const QVariantMap&, QJSValue) {}
signals:
    void readyChanged();
};

class TstOnboardingWindow : public QObject {
    Q_OBJECT
    std::unique_ptr<QQmlEngine> engine_;
    FakeSettings settings_;
    FakeThemes themes_;
    FakeSidecar sidecar_;
    QtMessageHandler prev_ = nullptr;

    QObject* make(const QByteArray& qml) {
        QQmlComponent c(engine_.get());
        c.setData(qml, QUrl::fromLocalFile(QStringLiteral(MELO_SOURCE_DIR "/src/qml/tst_inline.qml")));
        QObject* o = c.create();
        // the handler drops warnings, so a load failure prints here
        if (!o) for (const QQmlError& e : c.errors()) std::fprintf(stderr, "%s\n", qPrintable(e.toString()));
        return o;
    }
    static QQuickItem* findItem(QQuickItem* it, const QString& name) {
        if (!it) return nullptr;
        if (it->objectName() == name) return it;
        for (QQuickItem* c : it->childItems())
            if (QQuickItem* f = findItem(c, name)) return f;
        return nullptr;
    }
    static QQuickItem* findIn(QObject* window, const QString& name) {
        auto* w = qobject_cast<QQuickWindow*>(window);
        return w ? findItem(w->contentItem(), name) : nullptr;
    }

private slots:
    // the windows load against stand-ins; what they lack only warns
    void initTestCase() {
        prev_ = qInstallMessageHandler([](QtMsgType t, const QMessageLogContext&, const QString& m) {
            if (t != QtWarningMsg) std::fprintf(stderr, "%s\n", qPrintable(m));
        });
    }
    void cleanupTestCase() { qInstallMessageHandler(prev_); }
    void init() {
        themes_.desktop = "#606060";
        themes_.activeId = "modern"; themes_.lightPick = "light"; themes_.darkPick = "dark";
        themes_.edited.clear();
        themes_.glassIds = {"solid", "frosted", "clear"}; themes_.glass = "solid";
        themes_.glassCustom = false; themes_.glassPicks.clear();
        settings_.ui.clear();
        engine_ = std::make_unique<QQmlEngine>();
        engine_->rootContext()->setContextProperty("Settings", &settings_);
        engine_->rootContext()->setContextProperty("ThemeBackend", &themes_);
        engine_->rootContext()->setContextProperty("sidecar", &sidecar_);
    }
    void cleanup() { engine_.reset(); }

    // unedited: Theme's own; edited: the preset it matches, else Custom
    void playerRowFollowsAThemePick() {
        std::unique_ptr<QObject> o(make("import QtQuick\nimport \"components\"\nOnboardingWindow { }"));
        QVERIFY(o);
        QMetaObject::invokeMethod(o.get(), "open");
        QTest::qWait(50);
        QQuickItem* player = findIn(o.get(), "playerPick");
        QVERIFY(player);
        QCOMPARE(player->property("label").toString(), QString("Theme's own"));
        themes_.edit("player");
        QCOMPARE(player->property("label").toString(), QString("Classic"));
        QQuickItem* gel = findIn(o.get(), "themeTile:gel");
        QVERIFY(gel);
        QMetaObject::invokeMethod(gel, "clicked");
        QCOMPARE(themes_.activeId, QString("gel"));
        QCOMPARE(player->property("label").toString(), QString("Theme's own"));
        themes_.edit("player");
        QCOMPARE(player->property("label").toString(), QString("Gel Player"));
        QMetaObject::invokeMethod(findIn(o.get(), "themeTile:hifi"), "clicked");
        QCOMPARE(player->property("label").toString(), QString("Theme's own"));
        themes_.edit("player");
        QCOMPARE(player->property("label").toString(), QString("Custom"));
    }

    // the Player menu is Appearance's: the theme's own first, with pictures, and it puts the theme's player back
    void playerMenuOffersTheThemesOwn() {
        std::unique_ptr<QObject> o(make("import QtQuick\nimport \"components\"\nOnboardingWindow { }"));
        QVERIFY(o);
        QMetaObject::invokeMethod(o.get(), "open");
        QTest::qWait(50);
        QQuickItem* player = findIn(o.get(), "playerPick");
        QVERIFY(player);
        QVariant rows;
        QMetaObject::invokeMethod(player, "rows", Q_RETURN_ARG(QVariant, rows));
        QVariantList list = rows.value<QJSValue>().toVariant().toList();
        QCOMPARE(list.size(), 4);
        QCOMPARE(list.first().toMap().value("label").toString(), QString("Theme's own"));
        QVERIFY(list.first().toMap().value("check").toBool());
        QCOMPARE(list.first().toMap().value("picture").toString(), QString("variant:player:"));
        QCOMPARE(list.at(1).toMap().value("picture").toString(), QString("variant:player:rows"));
        themes_.applyPreset("player", "gel-player");
        QCOMPARE(player->property("label").toString(), QString("Classic"));
        QMetaObject::invokeMethod(player, "rows", Q_RETURN_ARG(QVariant, rows));
        QJSValue act = rows.value<QJSValue>().property(0).property("act");
        QVERIFY(act.isCallable());
        act.call();
        QVERIFY(!themes_.partDirty("player"));
        QCOMPARE(player->property("label").toString(), QString("Theme's own"));
    }

    // only the step shown is visible: a hidden page at opacity 0 over it took its hover
    void onlyTheShownStepIsVisible() {
        std::unique_ptr<QObject> o(make("import QtQuick\nimport \"components\"\nOnboardingWindow { }"));
        QVERIFY(o);
        QMetaObject::invokeMethod(o.get(), "open");
        QTest::qWait(50);
        const qreal h = findIn(o.get(), "onboardingPage0")->parentItem()->height();
        for (int step : {0, 1, 2, 0}) {
            o->setProperty("step", step);
            QTest::qWait(20);
            for (int i = 0; i < 3; ++i) {
                QQuickItem* page = findIn(o.get(), "onboardingPage" + QString::number(i));
                QVERIFY(page);
                QCOMPARE(page->isVisible(), i == step);
            }
            QCOMPARE(findIn(o.get(), "onboardingPage0")->parentItem()->height(), h);
        }
    }

    // Appearance's Player row reads the same three states
    void appearancePlayerRowReadsTheSame() {
        std::unique_ptr<QObject> o(make("import QtQuick\nimport \"components\"\nSettingsWindow { }"));
        QVERIFY(o);
        QMetaObject::invokeMethod(o.get(), "open", Q_ARG(QVariant, QVariant(QStringLiteral("appearance"))));
        QTest::qWait(50);
        QQuickItem* row = findIn(o.get(), "styleRow:player");
        QVERIFY(row);
        QCOMPARE(row->property("current").toString(), QString("Theme"));
        themes_.edit("player");
        QCOMPARE(row->property("current").toString(), QString("rows"));
        themes_.setActive("hifi");
        QCOMPARE(row->property("current").toString(), QString("Theme"));
        themes_.edit("player");
        QCOMPARE(row->property("current").toString(), QString("Custom"));
    }

    // the rows of `window` live through `act`, and the dark row reads `value` after
    void keepsRows(QObject* window, const std::function<void()>& act, const char* valueProp, const QString& value) {
        QPointer<QQuickItem> light = findIn(window, "presetRow:light"), dark = findIn(window, "presetRow:dark");
        QVERIFY(light && dark);
        act();
        QTest::qWait(20);
        QCoreApplication::sendPostedEvents(nullptr, QEvent::DeferredDelete);
        QVERIFY2(light && dark, "the pick rebuilt the rows");
        QCOMPARE(findIn(window, "presetRow:dark"), dark.data());
        QCOMPARE(dark->property(valueProp).toString(), value);
    }
    void aThemePickKeepsTheOnboardingRows() {
        std::unique_ptr<QObject> o(make("import QtQuick\nimport \"components\"\nOnboardingWindow { }"));
        QVERIFY(o);
        QMetaObject::invokeMethod(o.get(), "open");
        QTest::qWait(50);
        keepsRows(o.get(), [this] { themes_.setActive("gel"); }, "value", "Aqua Dark");
    }
    void aThemePickKeepsTheAppearanceRows() {
        std::unique_ptr<QObject> o(make("import QtQuick\nimport \"components\"\nSettingsWindow { }"));
        QVERIFY(o);
        QMetaObject::invokeMethod(o.get(), "open", Q_ARG(QVariant, QVariant(QStringLiteral("appearance"))));
        QTest::qWait(50);
        keepsRows(o.get(), [this] { themes_.setActive("gel"); }, "desc", "Aqua Dark");
    }

    void aColourPickKeepsTheOnboardingRows() {
        std::unique_ptr<QObject> o(make("import QtQuick\nimport \"components\"\nOnboardingWindow { }"));
        QVERIFY(o);
        QMetaObject::invokeMethod(o.get(), "open");
        QTest::qWait(50);
        QPointer<QQuickItem> light = findIn(o.get(), "presetRow:light"), dark = findIn(o.get(), "presetRow:dark");
        QVERIFY(light && dark);
        themes_.pickColour("dark", "midnight");
        QTest::qWait(20);
        QCoreApplication::sendPostedEvents(nullptr, QEvent::DeferredDelete);
        QVERIFY2(light && dark, "a pick destroyed the rows");
        QCOMPARE(findIn(o.get(), "presetRow:light"), light.data());
        QCOMPARE(findIn(o.get(), "presetRow:dark"), dark.data());
        QCOMPARE(dark->property("value").toString(), QString("Midnight"));
    }

    void aColourPickKeepsTheAppearanceRows() {
        std::unique_ptr<QObject> o(make("import QtQuick\nimport \"components\"\nSettingsWindow { }"));
        QVERIFY(o);
        QMetaObject::invokeMethod(o.get(), "open", Q_ARG(QVariant, QVariant(QStringLiteral("appearance"))));
        QTest::qWait(50);
        QPointer<QQuickItem> light = findIn(o.get(), "presetRow:light"), dark = findIn(o.get(), "presetRow:dark");
        QVERIFY(light && dark);
        themes_.pickColour("dark", "midnight");
        QTest::qWait(20);
        QCoreApplication::sendPostedEvents(nullptr, QEvent::DeferredDelete);
        QVERIFY2(light && dark, "a pick destroyed the rows");
        QCOMPARE(findIn(o.get(), "presetRow:dark"), dark.data());
        QCOMPARE(dark->property("desc").toString(), QString("Midnight"));
    }

    // the swatches of the dark row and their colour chips live through a colour
    // pick, a Mode change and the desktop's colours moving
    void keepsSwatches(QObject* window) {
        themes_.colourMode = "dark";
        QQuickItem* row = findIn(window, "presetRow:dark");
        QVERIFY(row);
        QList<QPointer<QQuickItem>> kept;
        const std::function<void(QQuickItem*)> walk = [&](QQuickItem* it) {
            if (it->objectName().startsWith("swatch")) kept << it;
            for (QQuickItem* c : it->childItems()) walk(c);
        };
        walk(row);
        QCOMPARE(kept.size(), 8);   // dark and midnight, a chip and two foot colours each
        QPointer<QQuickItem> midnight = findItem(row, "swatch:midnight");
        themes_.pickColour("dark", "midnight");
        themes_.setProperty("colourMode", QString("light"));
        themes_.moveDesktop("#3daee9");
        QTest::qWait(20);
        QCoreApplication::sendPostedEvents(nullptr, QEvent::DeferredDelete);
        for (const QPointer<QQuickItem>& p : kept) QVERIFY2(p, "a pick rebuilt a swatch");
        QCOMPARE(findItem(row, "swatch:midnight"), midnight.data());
        QVERIFY(midnight->property("current").toBool());
        QCOMPARE(midnight->property("colours").toList().value(2).toString(), QString("#3daee9"));
    }
    void picksKeepTheOnboardingSwatches() {
        std::unique_ptr<QObject> o(make("import QtQuick\nimport \"components\"\nOnboardingWindow { }"));
        QVERIFY(o);
        QMetaObject::invokeMethod(o.get(), "open");
        QTest::qWait(50);
        keepsSwatches(o.get());
    }
    void picksKeepTheAppearanceSwatches() {
        std::unique_ptr<QObject> o(make("import QtQuick\nimport \"components\"\nSettingsWindow { }"));
        QVERIFY(o);
        QMetaObject::invokeMethod(o.get(), "open", Q_ARG(QVariant, QVariant(QStringLiteral("appearance"))));
        QTest::qWait(50);
        keepsSwatches(o.get());
    }
    // Transparency: a segment per preset, a pick goes to the store and keeps the
    // segments, Custom keeps the worn one marked, and past four presets it is a list.
    // Settings lays out no width over the stand-ins, so its pick is the control's signal.
    void transparencySegments(QObject* window, const char* customProp, bool click) {
        QQuickItem* seg = findIn(window, "transparencySegment");
        QQuickItem* list = findIn(window, "transparencyPick");
        QQuickItem* row = findIn(window, "presetRow:transparency");
        QVERIFY(seg && list && row);
        QVERIFY(seg->isVisible());
        QVERIFY(!list->isVisible());
        QPointer<QQuickItem> solid = findItem(seg, "transparency:solid"), frosted = findItem(seg, "transparency:frosted");
        QVERIFY(solid && frosted && findItem(seg, "transparency:clear"));
        QVERIFY(solid->property("active").toBool());
        if (click)
            QTest::mouseClick(frosted->window(), Qt::LeftButton, {},
                              frosted->mapToScene(QPointF(frosted->width() / 2, frosted->height() / 2)).toPoint());
        else
            QMetaObject::invokeMethod(seg, "picked", Q_ARG(QString, QString("frosted")));
        QCOMPARE(themes_.glassPicks, QStringList{"frosted"});
        QTest::qWait(20);
        QCoreApplication::sendPostedEvents(nullptr, QEvent::DeferredDelete);
        QVERIFY2(solid && frosted, "a pick rebuilt the segments");
        QVERIFY(frosted->property("active").toBool());
        QVERIFY(!solid->property("active").toBool());

        const qreal h = row->height();
        QCOMPARE(row->property(customProp).toString(), QString());
        themes_.glassCustom = true;
        emit themes_.themeChanged();
        QCOMPARE(row->property(customProp).toString(), QString("Custom"));
        QVERIFY(frosted->property("active").toBool());
        QCOMPARE(row->height(), h);

        themes_.setGlass({"a", "b", "c", "d", "e"}, "c");
        QVERIFY(list->isVisible());
        QVERIFY(!seg->isVisible());
        QCOMPARE(list->property("label").toString(), QString("Custom"));
        QCOMPARE(row->property(customProp).toString(), QString());
        themes_.glassCustom = false;
        emit themes_.themeChanged();
        QCOMPARE(list->property("label").toString(), QString("C"));
    }
    void onboardingTransparencySegments() {
        std::unique_ptr<QObject> o(make("import QtQuick\nimport \"components\"\nOnboardingWindow { }"));
        QVERIFY(o);
        QMetaObject::invokeMethod(o.get(), "open");
        QTest::qWait(50);
        transparencySegments(o.get(), "value", true);
    }
    void appearanceTransparencySegments() {
        std::unique_ptr<QObject> o(make("import QtQuick\nimport \"components\"\nSettingsWindow { }"));
        QVERIFY(o);
        QMetaObject::invokeMethod(o.get(), "open", Q_ARG(QVariant, QVariant(QStringLiteral("appearance"))));
        QTest::qWait(50);
        transparencySegments(o.get(), "desc", false);
    }
};

QTEST_MAIN(TstOnboardingWindow)
#include "tst_onboardingwindow.moc"
