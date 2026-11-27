#include <QtTest>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QQmlComponent>
#include <QQmlContext>
#include <QQmlEngine>
#include <QTemporaryDir>
#include <memory>

#include "MeloUi.h"
#include "PlayerState.h"
#include "Track.h"
#include "SettingsStore.h"
#include "SidecarService.h"
#include "ThemeStore.h"

// MeloUi.theme follows the theme melo wears: melo's real Theme.qml over a
// ThemeStore, published through PluginThemePublisher, read back as a plugin reads it.
class TestPluginTheme : public QObject {
    Q_OBJECT

    static void writeTheme(const QString& dir, const QJsonObject& t) {
        QFile f(dir + "/themes/" + t["id"].toString() + ".json");
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write(QJsonDocument(t).toJson());
    }

private slots:
    void themeFollowsTheWornTheme() {
        QTemporaryDir dir;
        QDir().mkpath(dir.path() + "/themes");
        // a: the window is a fill (opal over a base colour); b: plain colours
        writeTheme(dir.path(), {{"version", 11}, {"id", "a"}, {"name", "A"},
            {"palette", QJsonObject{{"window", QJsonObject{{"colour", "#224466"}, {"source", "opal"},
                                                           {"params", QJsonObject{{"speed", 0}}}}},
                                    {"text", "#eeeeee"}, {"accent", "#3060c0"}}}});
        writeTheme(dir.path(), {{"version", 11}, {"id", "b"}, {"name", "B"},
            {"palette", QJsonObject{{"window", "#f0f0f0"}, {"text", "#111111"}, {"accent", "#c03030"}}},
            {"settings", QJsonObject{{"textCase", QJsonObject{{"labels", "upper"}}}}}});
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        store.setActive("a");

        QQmlEngine engine;
        engine.rootContext()->setContextProperty("ThemeBackend", &store);
        MeloUiThemeFeed feed;
        engine.rootContext()->setContextProperty("Feed", &feed);
        QQmlComponent c(&engine);
        // fromLocalFile: "file://" + "C:/..." makes the drive letter the host
        const QString components = QUrl::fromLocalFile(QStringLiteral(MELO_SOURCE_DIR "/src/qml/components")).toString();
        c.setData(("import QtQuick\nimport \"" + components + "\"\nPluginThemePublisher { feed: Feed }\n").toUtf8(),
                  QUrl::fromLocalFile(QStringLiteral(MELO_SOURCE_DIR "/src/qml/inline.qml")));
        std::unique_ptr<QObject> pub(c.create());
        QVERIFY2(pub, qPrintable(c.errorString()));

        // what plugin QML reads: MeloUi.theme.<name>
        QObject* theme = MeloUiTheme::instance();
        QSignalSpy changed(theme, SIGNAL(changed()));
        QTRY_COMPARE(theme->property("text").value<QColor>(), QColor("#eeeeee"));
        QCOMPARE(theme->property("window").value<QColor>(), QColor("#224466"));   // the fill's base colour
        QVERIFY(theme->property("radiusMd").toInt() >= 0);
        QVERIFY(!theme->property("fontFamily").toString().isEmpty());
        QCOMPARE(theme->property("labelCase").toString(), QString("none"));
        QCOMPARE(theme->property("labelFont").value<QFont>().capitalization(), QFont::MixedCase);

        changed.clear();
        store.setActive("b");
        QTRY_COMPARE(theme->property("text").value<QColor>(), QColor("#111111"));
        QCOMPARE(theme->property("window").value<QColor>(), QColor("#f0f0f0"));
        QCOMPARE(theme->property("accent").value<QColor>(), QColor("#c03030"));
        // b's textCase: labels in capitals, content as written
        QTRY_COMPARE(theme->property("labelCase").toString(), QString("upper"));
        QCOMPARE(theme->property("contentCase").toString(), QString("none"));
        const QFont lf = theme->property("labelFont").value<QFont>();
        QCOMPARE(lf.capitalization(), QFont::AllUppercase);
        QCOMPARE(lf.family(), theme->property("fontFamily").toString());
        QCOMPARE(theme->property("contentFont").value<QFont>().capitalization(), QFont::MixedCase);
        QVERIFY(changed.count() >= 1);
    }

    // `"backing"`: PluginBacking.qml follows the worn theme's menu face and its menu glass
    void backingFollowsTheTheme() {
        QTemporaryDir dir;
        QDir().mkpath(dir.path() + "/themes");
        writeTheme(dir.path(), {{"version", 11}, {"id", "a"}, {"name", "A"},
            {"palette", QJsonObject{{"window", "#101010"}, {"menu", "#334455"}}},
            {"settings", QJsonObject{{"menuBlur", "on"}}}});
        writeTheme(dir.path(), {{"version", 11}, {"id", "b"}, {"name", "B"},
            {"palette", QJsonObject{{"window", "#f0f0f0"}, {"menu", "#aabbcc"}}},
            {"settings", QJsonObject{{"menuBlur", "off"}}}});
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        store.setActive("a");
        QQmlEngine engine;
        engine.rootContext()->setContextProperty("ThemeBackend", &store);
        QQmlComponent c(&engine, QUrl::fromLocalFile(MELO_SOURCE_DIR "/src/qml/components/PluginBacking.qml"));
        std::unique_ptr<QObject> b(c.create());
        QVERIFY2(b, qPrintable(c.errorString()));
        b->setProperty("kind", "menu");
        QCOMPARE(b->property("role").toString(), QString("menu"));
        QTRY_COMPARE(QColor(b->property("color").value<QColor>().rgb()), QColor("#334455"));
        QCOMPARE(b->property("glass").toBool(), true);
        QVERIFY(b->property("borderWidth").toDouble() > 0);
        store.setActive("b");
        QTRY_COMPARE(QColor(b->property("color").value<QColor>().rgb()), QColor("#aabbcc"));
        QCOMPARE(b->property("glass").toBool(), false);
    }

    // MeloUi.player.trackId and .source: a plugin track names its source, YouTube is "youtube"
    void playerNamesTheTrackAndItsSource() {
        PlayerState state;
        MeloUiPlayer player(&state, nullptr);
        QSignalSpy changed(&player, &MeloUiPlayer::changed);
        QCOMPARE(player.property("trackId").toString(), QString());
        Track t;
        t.id = "wt:1:1:sub";
        t.source = "weebtube";
        t.title = "Episode 1";
        state.setTrack(t);
        QVERIFY(changed.count() >= 1);
        QCOMPARE(player.property("trackId").toString(), QString("wt:1:1:sub"));
        QCOMPARE(player.property("source").toString(), QString("weebtube"));
        Track y;
        y.id = "dQw4w9WgXcQ";
        y.title = "A video";
        state.setTrack(y);
        QCOMPARE(player.property("source").toString(), QString("youtube"));
    }

    void aPluginCannotWriteTheTheme() {
        const QMetaObject* mo = MeloUiTheme::instance()->metaObject();
        for (int i = mo->methodOffset(); i < mo->methodCount(); ++i)
            QVERIFY2(mo->method(i).methodType() == QMetaMethod::Signal,
                     qPrintable(QString("callable from QML: ") + mo->method(i).methodSignature()));
        for (int i = mo->propertyOffset(); i < mo->propertyCount(); ++i)
            QVERIFY(!mo->property(i).isWritable());
    }
};

QTEST_MAIN(TestPluginTheme)
#include "tst_plugintheme.moc"
