#include <QtTest>
#include <QDir>
#include <QFile>
#include <QImage>
#include <QJsonDocument>
#include <QJsonObject>
#include <QTemporaryDir>
#include <QUrl>
#include "SettingsStore.h"
#include "SidecarService.h"
#include "SplashChoice.h"
#include "SplashSync.h"
#include "ThemeFormat.h"
#include "ThemeStore.h"

// The splash a launch shows: the record melo writes for the worn theme, what the
// splash process makes of it, and the file following a theme switch.
class TstSplashChoice : public QObject {
    Q_OBJECT
    QTemporaryDir dir_;

    QString themes() const { return dir_.path() + "/themes"; }
    static void put(const QString& path, const QByteArray& data) {
        QDir().mkpath(QFileInfo(path).absolutePath());
        QFile f(path);
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write(data);
    }
    static QJsonObject theme(const QString& id, const QJsonObject& settings) {
        return QJsonObject{{"version", ThemeFormat::kThemeVersion}, {"id", id}, {"name", id},
                           {"palette", QJsonObject{{"window", "#101010"}}}, {"settings", settings}};
    }
    static QJsonObject look() { return QJsonObject{{"cut", true}, {"parts", QJsonObject{{"tile", "#ff2020"}}}}; }
    QString picture() const { return dir_.path() + "/themes/pic/splash.png"; }

private slots:
    void initTestCase() {
        QVERIFY(dir_.isValid());
        qputenv("MELO_CONFIG_DIR", dir_.path().toLocal8Bit());
        QImage im(64, 20, QImage::Format_ARGB32);
        im.fill(Qt::red);
        QDir().mkpath(QFileInfo(picture()).absolutePath());
        QVERIFY(im.save(picture()));
        put(themes() + "/pic.json", QJsonDocument(theme("pic", {{"splash", QJsonObject{{"image", "splash.png"}}}})).toJson());
        put(themes() + "/named.json", QJsonDocument(theme("named", {{"splash", QJsonObject{{"look", "aurora"}}}})).toJson());
        put(themes() + "/own.json", QJsonDocument(theme("own", {{"splash", QJsonObject{{"look", look()}}}})).toJson());
        put(themes() + "/plain.json", QJsonDocument(theme("plain", {})).toJson());
        // Theme colours: parts that name palette roles, worn under two palettes
        const QJsonObject roles{{"look", QJsonObject{{"cut", true}, {"parts", QJsonObject{
            {"tile", QJsonObject{{"role", "accent"}}}, {"wordmark", QJsonObject{{"role", "text"}}}}}}}};
        for (const auto& [id, accent] : {std::pair<QString, QString>{"rolesa", "#ff0000"}, {"rolesb", "#00ff00"}}) {
            QJsonObject t = theme(id, {{"splash", roles}});
            t["palette"] = QJsonObject{{"window", "#101010"}, {"accent", accent}, {"text", "#eeeeee"}};
            put(themes() + "/" + id + ".json", QJsonDocument(t).toJson());
        }
        put(themes() + "/chime/chime.ogg", "OggS");
        put(themes() + "/chime.json", QJsonDocument(theme("chime", {{"startSound", QJsonObject{{"src", "chime.ogg"}}}})).toJson());
    }

    void theRecordFollowsTheChoice() {
        const QString stills = dir_.path() + "/stills";
        const QJsonObject pic{{"image", QUrl::fromLocalFile(picture()).toString()}};
        QCOMPARE(SplashChoice::record(pic, "off", stills), (QJsonObject{{"show", "off"}}));
        QCOMPARE(SplashChoice::record(pic, "melo", stills), (QJsonObject{{"show", "melo"}}));
        // Theme's, the default
        QCOMPARE(SplashChoice::record(pic, "", stills), (QJsonObject{{"show", "theme"}, {"image", picture()}}));
        QCOMPARE(SplashChoice::record(pic, "theme", stills), (QJsonObject{{"show", "theme"}, {"image", picture()}}));
        // a theme with none: melo's
        QCOMPARE(SplashChoice::record({}, "theme", stills), (QJsonObject{{"show", "melo"}}));
        QCOMPARE(SplashChoice::record({{"look", "aurora"}}, "theme", stills),
                 (QJsonObject{{"show", "theme"}, {"look", "aurora"}}));
        // a look of its own gets a still keyed by what it draws
        const QJsonObject own = SplashChoice::record({{"look", look()}}, "theme", stills);
        QCOMPARE(own["look"].toObject(), look());
        QVERIFY(own["still"].toString().startsWith(stills + "/"));
        QCOMPARE(own["still"], SplashChoice::record({{"look", look()}}, "theme", stills)["still"]);
        QJsonObject other = look();
        other["cut"] = false;
        QVERIFY(SplashChoice::record({{"look", other}}, "theme", stills)["still"] != own["still"]);
        // with a picture, that is its still
        QVERIFY(!SplashChoice::record({{"look", look()}, {"image", picture()}}, "theme", stills).contains("still"));
    }

    // Size: the record carries it, and a look at another size gets a first frame of its own
    void theSizeTravelsToTheSplash() {
        const QString stills = dir_.path() + "/stills";
        const QJsonObject pic = SplashChoice::record({{"image", picture()}, {"scale", 1.5}}, "theme", stills);
        QCOMPARE(pic["scale"].toDouble(), 1.5);
        QVERIFY(!SplashChoice::record({{"image", picture()}, {"scale", 1}}, "theme", stills).contains("scale"));
        QCOMPARE(SplashChoice::record({{"image", picture()}, {"scale", 99}}, "theme", stills)["scale"].toDouble(), 4.0);
        // melo's look at 100% draws its shipped still; at another size, one rendered at that size
        QVERIFY(!SplashChoice::record({{"look", "aurora"}}, "theme", stills).contains("still"));
        const QString half = SplashChoice::record({{"look", "aurora"}, {"scale", 0.5}}, "theme", stills)["still"].toString();
        const QString twice = SplashChoice::record({{"look", "aurora"}, {"scale", 2}}, "theme", stills)["still"].toString();
        QVERIFY(!half.isEmpty() && half != twice);
        QVERIFY(SplashChoice::record({{"look", look()}, {"scale", 2}}, "theme", stills)["still"]
                != SplashChoice::record({{"look", look()}}, "theme", stills)["still"]);
        QCOMPARE(SplashChoice::plan(pic).scale, 1.5);
        QCOMPARE(SplashChoice::plan({{"show", "theme"}, {"image", picture()}}).scale, 1.0);
        QCOMPARE(SplashChoice::pictureSize(QSize(1120, 400), QSize(1920, 1080), 1.5), QSize(840, 300));
        QCOMPARE(SplashChoice::pictureSize(QSize(1120, 400), QSize(1920, 1080), 0.5), QSize(280, 100));
        QCOMPARE(SplashChoice::pictureSize(QSize(1120, 400), QSize(1000, 1000), 4), QSize(800, 285));
    }

    // A literal size: logical px, in place of scale; 560 x 200 covers 1120 x 400 device px at scale 2
    void aLiteralSizeTakesThePlaceOfScale() {
        const QString stills = dir_.path() + "/stills";
        const QJsonObject size{{"w", 840}, {"h", 120}};
        const QJsonObject r = SplashChoice::record({{"image", picture()}, {"size", size}, {"scale", 2}}, "theme", stills);
        QCOMPARE(r["size"].toObject(), size);
        QVERIFY(!r.contains("scale"));
        QCOMPARE(SplashChoice::plan(r).size, QSize(840, 120));
        QCOMPARE(SplashChoice::plan(r).scale, 1.0);
        QVERIFY(!SplashChoice::sizeOf(QJsonObject{{"w", 8}, {"h", 200}}).isValid());
        QVERIFY(!SplashChoice::sizeOf(QJsonObject{{"w", 560}}).isValid());
        // the window: the size given, aspect free; over 80% of the screen it shrinks, aspect kept
        QCOMPARE(SplashChoice::windowSize(QSizeF(560, 200), QSize(1920, 1080), 1.0, QSize(840, 120)), QSize(840, 120));
        QCOMPARE(SplashChoice::windowSize(QSizeF(560, 200), QSize(1000, 1000), 2.0, QSize(1600, 400)), QSize(800, 200));
        QCOMPARE(SplashChoice::windowSize(QSizeF(560, 200), QSize(1920, 1080), 1.5, QSize()), QSize(840, 300));
        // a look at a size gets its own first frame
        QVERIFY(SplashChoice::record({{"look", "aurora"}, {"size", size}}, "theme", stills).contains("still"));
        QVERIFY(SplashChoice::record({{"look", look()}, {"size", size}}, "theme", stills)["still"]
                != SplashChoice::record({{"look", look()}}, "theme", stills)["still"]);
    }

    // Device px and Actual pixels: a size after the display scale, and a picture 1:1 with the screen's pixels
    void deviceSizesAndActualPixels() {
        const QString stills = dir_.path() + "/stills";
        const QJsonObject dev{{"w", 1120}, {"h", 400}, {"unit", "device"}};
        QCOMPARE(SplashChoice::record({{"image", picture()}, {"size", dev}}, "theme", stills)["size"].toObject(), dev);
        const QJsonObject actual = SplashChoice::record({{"image", picture()}, {"size", "actual"}, {"scale", 2}}, "theme", stills);
        QCOMPARE(actual["size"].toString(), QString("actual"));
        QVERIFY(!actual.contains("scale"));
        QVERIFY(SplashChoice::plan(actual).actual);
        // a look has no pixels of its own: Actual pixels means nothing there
        QVERIFY(!SplashChoice::record({{"look", "aurora"}, {"size", "actual"}}, "theme", stills).contains("size"));
        const SplashChoice::Plan d = SplashChoice::plan(SplashChoice::record({{"image", picture()}, {"size", dev}}, "theme", stills));
        QVERIFY(d.sizeDevice);
        // at display scale 2: 1120 x 400 device px is 560 x 200 logical
        QCOMPARE(SplashChoice::givenSize(false, QSize(1120, 400), true, QSize(), 2.0), QSize(560, 200));
        QCOMPARE(SplashChoice::givenSize(false, QSize(560, 200), false, QSize(), 2.0), QSize(560, 200));
        QCOMPARE(SplashChoice::givenSize(true, QSize(), false, QSize(1120, 400), 2.0), QSize(560, 200));
        QCOMPARE(SplashChoice::givenSize(true, QSize(), false, QSize(1120, 400), 1.0), QSize(1120, 400));
        QVERIFY(!SplashChoice::givenSize(false, QSize(), false, QSize(1120, 400), 2.0).isValid());
    }

    void theSplashPicksTheThemes() {
        using SplashChoice::Plan;
        QCOMPARE(SplashChoice::plan({{"show", "melo"}}).kind, Plan::Melo);
        QCOMPARE(SplashChoice::plan({}).kind, Plan::Melo);
        QCOMPARE(SplashChoice::plan({{"show", "off"}}).kind, Plan::Off);
        const Plan p = SplashChoice::plan({{"show", "theme"}, {"image", picture()}});
        QCOMPARE(p.kind, Plan::Picture);
        QCOMPARE(p.image, picture());
        // a picture that is gone: melo's
        QCOMPARE(SplashChoice::plan({{"show", "theme"}, {"image", dir_.path() + "/gone.png"}}).kind, Plan::Melo);
        const Plan n = SplashChoice::plan({{"show", "theme"}, {"look", "aurora"}});
        QCOMPARE(n.kind, Plan::Look);
        QCOMPARE(n.lookName, QString("aurora"));
        // a look of its own: its still once rendered, none before
        const QString still = dir_.path() + "/still.png";
        const Plan o = SplashChoice::plan({{"show", "theme"}, {"look", look()}, {"still", still}});
        QCOMPARE(o.kind, Plan::Look);
        QCOMPARE(o.look, look());
        QVERIFY(o.image.isEmpty());
        QVERIFY(QFile::copy(picture(), still));
        QCOMPARE(SplashChoice::plan({{"show", "theme"}, {"look", look()}, {"still", still}}).image, still);
    }

    void aPictureWindowIsHalfItsPixels() {
        QCOMPARE(SplashChoice::pictureSize(QSize(1120, 400), QSize(1920, 1080)), QSize(560, 200));
        // never over 80% of the screen
        QCOMPARE(SplashChoice::pictureSize(QSize(4000, 2000), QSize(1000, 1000)), QSize(800, 400));
        QCOMPARE(SplashChoice::pictureSize(QSize(), QSize(1000, 1000)), QSize(560, 200));
    }

    // Parts naming a role are written as the worn palette's entry: a palette change or a
    // theme switch moves them, and the first frame with them
    void roleNamedPartsFollowThePalette() {
        const QJsonObject w = SplashChoice::withRoles(
            {{"look", QJsonObject{{"parts", QJsonObject{{"tile", QJsonObject{{"role", "accent"}}}, {"glyph", "#123456"}}}}}},
            [](const QString& r) { return r == "accent" ? QJsonValue("#abcdef") : QJsonValue(); });
        QCOMPARE(w.value("look").toObject().value("parts").toObject().value("tile").toString(), QString("#abcdef"));
        QCOMPARE(w.value("look").toObject().value("parts").toObject().value("glyph").toString(), QString("#123456"));
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        SplashSync sync(&store, &settings, dir_.path());
        const auto tile = [this] { return SplashChoice::read(dir_.path()).value("look").toObject().value("parts").toObject().value("tile"); };
        const auto still = [this] { return SplashChoice::read(dir_.path()).value("still").toString(); };
        store.setActive("rolesa");
        QCOMPARE(tile().toString(), QString("#ff0000"));
        const QString a = still();
        store.setActive("rolesb");
        QCOMPARE(tile().toString(), QString("#00ff00"));
        QVERIFY(still() != a);
        // an edit to the role moves the splash with it
        store.setPaletteColor("accent", "#0000ff");
        QTRY_COMPARE(tile().toString().toLower(), QString("#0000ff"));
        QCOMPARE(SplashChoice::read(dir_.path()).value("look").toObject().value("parts").toObject().value("wordmark").toString(), QString("#eeeeee"));
    }

    // The file follows the worn theme and the Splash setting, and asks for a theme
    // look's still once.
    void theFileFollowsAThemeSwitch() {
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        QStringList baked;
        SplashSync sync(&store, &settings, dir_.path(), [&baked](const QString& still, std::function<void(bool)> done) {
            baked << still;
            QImage im(4, 4, QImage::Format_ARGB32);
            im.fill(Qt::blue);
            done(im.save(still));
        });
        // the splash's part; the sound's is checked below
        const auto file = [this] { QJsonObject r = SplashChoice::read(dir_.path()); r.remove("sound"); return r; };

        store.setActive("pic");
        QCOMPARE(file(), (QJsonObject{{"show", "theme"}, {"image", picture()}}));
        store.setActive("plain");
        QCOMPARE(file(), (QJsonObject{{"show", "melo"}}));
        store.setActive("named");
        QCOMPARE(file()["look"].toString(), QString("aurora"));
        store.setActive("own");
        QCOMPARE(file()["look"].toObject(), look());
        QCOMPARE(baked.size(), 1);
        QCOMPARE(file()["still"].toString(), baked.first());
        QVERIFY(QFile::exists(baked.first()));
        // worn again: the still is there, nothing renders
        store.setActive("plain");
        store.setActive("own");
        QCOMPARE(baked.size(), 1);
        QCOMPARE(SplashChoice::plan(file()).image, baked.first());

        settings.uiSet(QString::fromLatin1(SplashChoice::kSettingKey), QStringLiteral("off"));
        QCOMPARE(file(), (QJsonObject{{"show", "off"}}));
        settings.uiSet(QString::fromLatin1(SplashChoice::kSettingKey), QStringLiteral("melo"));
        QCOMPARE(file(), (QJsonObject{{"show", "melo"}}));
        settings.uiSet(QString::fromLatin1(SplashChoice::kSettingKey), QStringLiteral("theme"));
        QCOMPARE(file()["show"].toString(), QString("theme"));

        // the theme's startup sound, for the next start to ready early; "" when it has none
        const auto sound = [this] { return SplashChoice::read(dir_.path()).value("sound"); };
        store.setActive("chime");
        QCOMPARE(sound(), QJsonValue(themes() + "/chime/chime.ogg"));
        store.setActive("plain");
        QCOMPARE(sound(), QJsonValue(QString()));
        settings.uiSet(QString::fromLatin1(SplashChoice::kSettingKey), QStringLiteral("off"));
        store.setActive("chime");
        QCOMPARE(sound(), QJsonValue(themes() + "/chime/chime.ogg"));
    }
};

QTEST_MAIN(TstSplashChoice)
#include "tst_splashchoice.moc"
