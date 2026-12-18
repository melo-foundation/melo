#include <QElapsedTimer>
#include <QImage>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QPainter>
#include <QUrl>
#include <QProcess>
#include <QTemporaryDir>
#include <QtTest>

#include "../../src/core/SelfLaunch.h"
#include "melotestbin.h"

class TstSplash : public QObject {
    Q_OBJECT
    QTemporaryDir config_;
    QString err_;

    QProcessEnvironment env() const {
        QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
        env.insert(QStringLiteral("QT_QPA_PLATFORM"), QStringLiteral("offscreen"));
        env.insert(QStringLiteral("MELO_CONFIG_DIR"), config_.path());
        env.insert(QStringLiteral("MELO_QML_DIR"), QStringLiteral(MELO_SOURCE_DIR) + QStringLiteral("/src/qml"));
        return env;
    }
    void choose(const QJsonObject& record) {
        QFile f(config_.path() + QStringLiteral("/splash.json"));
        QVERIFY(f.open(QIODevice::WriteOnly | QIODevice::Truncate));
        f.write(QJsonDocument(record).toJson());
    }
    QImage firstFrame(bool gpu = false, const QString& screenScale = {}) {
        const QString out = config_.path() + QStringLiteral("/first.png");
        QFile::remove(out);
        QProcess p;
        QProcessEnvironment e = env();
        if (!screenScale.isEmpty()) {
            const QString cfg = config_.path() + QStringLiteral("/screen.json");
            QFile f(cfg);
            if (f.open(QIODevice::WriteOnly | QIODevice::Truncate))
                f.write(QJsonDocument(QJsonObject{{"screens", QJsonArray{QJsonObject{{"name", "s"}, {"x", 0}, {"y", 0},
                    {"width", 3840}, {"height", 2160}, {"logicalDpi", 96}, {"logicalBaseDpi", 96},
                    {"dpr", screenScale.toDouble()}}}}}).toJson());
            e.insert(QStringLiteral("QT_QPA_PLATFORM"), QStringLiteral("offscreen:configfile=screen.json"));
            p.setWorkingDirectory(config_.path());
        }
        if (gpu) { e.insert(QStringLiteral("QT_QUICK_BACKEND"), QStringLiteral("rhi")); e.insert(QStringLiteral("QSG_RHI_BACKEND"), QStringLiteral("opengl")); }
        p.setProcessEnvironment(e);
        p.start(meloTestBin(QStringLiteral(MELO_BIN)), {QStringLiteral("--splash"), QStringLiteral("--first=") + out});
        if (!p.waitForFinished(60000)) { p.kill(); p.waitForFinished(); return {}; }
        err_ = QString::fromUtf8(p.readAllStandardError());
        return QImage(out).convertToFormat(QImage::Format_ARGB32);
    }
    bool cannotRender(const QImage& first) const {
        return first.isNull() && err_.contains(QStringLiteral("cannot render"));
    }
    void startSplash(QProcess& p) {
        p.setProcessEnvironment(env());
        p.start(meloTestBin(QStringLiteral(MELO_BIN)), {QStringLiteral("--splash")});
        QVERIFY(p.waitForStarted(5000));
    }

private slots:
    void initTestCase() { QVERIFY(config_.isValid()); }

    void showsTheThemesPicture() {
        QImage pic(96, 40, QImage::Format_ARGB32);
        pic.fill(QColor(20, 200, 90));
        const QString path = config_.path() + QStringLiteral("/theme-splash.png");
        QVERIFY(pic.save(path));
        choose({{"show", "theme"}, {"image", path}});
        QCOMPARE(firstFrame(), pic);
    }
    void takesTheSize() {
        QImage pic(200, 80, QImage::Format_ARGB32);
        pic.fill(QColor(20, 200, 90));
        const QString path = config_.path() + QStringLiteral("/sized.png");
        QVERIFY(pic.save(path));
        choose({{"show", "theme"}, {"image", path}, {"scale", 2}});
        QVERIFY(!firstFrame().isNull());
        QVERIFY2(err_.contains("size 200x80"), qPrintable(err_));
        choose({{"show", "theme"}, {"look", "aurora"}, {"scale", 0.5}});
        QVERIFY(!firstFrame().isNull());
        QVERIFY2(err_.contains("size 280x100"), qPrintable(err_));
        choose({{"show", "theme"}, {"look", "aurora"}});
        QVERIFY(!firstFrame().isNull());
        QVERIFY2(err_.contains("size 560x200"), qPrintable(err_));
    }
    void takesALiteralSize() {
        QImage pic(300, 50, QImage::Format_ARGB32);
        pic.fill(QColor(200, 120, 40));
        const QString path = config_.path() + QStringLiteral("/literal.png");
        QVERIFY(pic.save(path));
        choose({{"show", "theme"}, {"image", path}, {"size", QJsonObject{{"w", 560}, {"h", 200}}}});
        QVERIFY(!firstFrame().isNull());
        QVERIFY2(err_.contains("size 560x200, device 560x200"), qPrintable(err_));
        QVERIFY(!firstFrame(false, QStringLiteral("2")).isNull());
        QVERIFY2(err_.contains("size 560x200, device 1120x400"), qPrintable(err_));
        choose({{"show", "theme"}, {"look", "aurora"}, {"size", QJsonObject{{"w", 420}, {"h", 150}}}});
        QVERIFY(!firstFrame().isNull());
        QVERIFY2(err_.contains("size 420x150"), qPrintable(err_));
    }
    void takesDevicePixels() {
        QImage pic(1120, 400, QImage::Format_ARGB32);
        pic.fill(QColor(40, 160, 220));
        const QString path = config_.path() + QStringLiteral("/actual.png");
        QVERIFY(pic.save(path));
        choose({{"show", "theme"}, {"image", path}, {"size", "actual"}});
        QVERIFY(!firstFrame(false, QStringLiteral("2")).isNull());
        QVERIFY2(err_.contains("size 560x200, device 1120x400"), qPrintable(err_));
        QVERIFY(!firstFrame(false, QStringLiteral("1")).isNull());
        QVERIFY2(err_.contains("size 1120x400, device 1120x400"), qPrintable(err_));
        choose({{"show", "theme"}, {"image", path}, {"size", QJsonObject{{"w", 840}, {"h", 300}, {"unit", "device"}}}});
        QVERIFY(!firstFrame(false, QStringLiteral("2")).isNull());
        QVERIFY2(err_.contains("size 420x150, device 840x300"), qPrintable(err_));
    }
    void showsTheLookTheThemeNames() {
        choose({{"show", "theme"}, {"look", "aurora"}});
        const QImage still = QImage(QStringLiteral(MELO_SOURCE_DIR) + QStringLiteral("/src/qml/splash/stills/aurora.webp"))
                                 .convertToFormat(QImage::Format_ARGB32);
        QVERIFY(!still.isNull());
        QCOMPARE(firstFrame(), still);
    }
    void showsTheThemesOwnLook() {
        choose({{"show", "theme"}, {"look", QJsonObject{{"cut", true}, {"parts", QJsonObject{{"tile", "#e04030"}}}}},
                {"still", config_.path() + QStringLiteral("/none.png")}});
        const QImage first = firstFrame(true);
        if (cannotRender(first)) QSKIP("no hardware OpenGL: the splash renders no theme look here");
        QVERIFY2(!first.isNull(), qPrintable(err_));
        const QColor c = first.pixelColor(first.width() / 10, first.height() / 2);
        QVERIFY2(c.red() > 200 && c.green() < 100 && c.blue() < 100, qPrintable(c.name()));
    }
    void playsAnAnimatedPicture_data() {
        QTest::addColumn<QString>("file");
        QTest::addColumn<int>("frames");
        QTest::addColumn<QColor>("first");
        QTest::newRow("webp") << QStringLiteral("splash-anim.webp") << 3 << QColor(220, 40, 30);
        QTest::newRow("apng") << QStringLiteral("apng-none.png") << 3 << QColor(Qt::red);
    }
    void playsAnAnimatedPicture() {
        QFETCH(QString, file);
        QFETCH(int, frames);
        QFETCH(QColor, first);
        choose({{"show", "theme"}, {"image", QStringLiteral(MELO_TEST_DATA "/") + file}});
        const QImage f = firstFrame();
        QVERIFY2(!f.isNull(), qPrintable(err_));
        QCOMPARE(f.pixelColor(0, 0).rgb(), first.rgb());
        QProcess p;
        p.setProcessChannelMode(QProcess::MergedChannels);
        QProcessEnvironment e = env();
        e.insert(QStringLiteral("MELO_SPLASH_LOG"), QStringLiteral("1"));
        p.setProcessEnvironment(e);
        p.start(meloTestBin(QStringLiteral(MELO_BIN)), {QStringLiteral("--splash")});
        QVERIFY(p.waitForStarted(5000));
        QByteArray out;
        const QByteArray moves = "picture moves: " + QByteArray::number(frames) + " frames";
        const QByteArray stepped = "picture frame 2 of " + QByteArray::number(frames);
        QElapsedTimer t;
        t.start();
        while (t.elapsed() < 10000 && !(out.contains(moves) && out.contains(stepped))) {
            p.waitForReadyRead(200);
            out += p.readAll();
        }
        p.write("x", 1);
        p.closeWriteChannel();
        QVERIFY(p.waitForFinished(5000));
        out += p.readAll();
        QVERIFY2(out.contains(moves) && out.contains(stepped), out.constData());
    }
    void aStillPictureStaysStill() {
        QImage pic(40, 20, QImage::Format_ARGB32);
        pic.fill(Qt::yellow);
        const QString path = config_.path() + QStringLiteral("/still.png");
        QVERIFY(pic.save(path));
        choose({{"show", "theme"}, {"image", path}});
        QProcess p;
        p.setProcessChannelMode(QProcess::MergedChannels);
        QProcessEnvironment e = env();
        e.insert(QStringLiteral("MELO_SPLASH_LOG"), QStringLiteral("1"));
        p.setProcessEnvironment(e);
        p.start(meloTestBin(QStringLiteral(MELO_BIN)), {QStringLiteral("--splash")});
        QVERIFY(p.waitForStarted(5000));
        QTest::qWait(1500);
        p.write("x", 1);
        p.closeWriteChannel();
        QVERIFY(p.waitForFinished(5000));
        QVERIFY(!p.readAll().contains("picture moves"));
    }
    void drawsTheThemesOwnMask() {
        QImage mask(1120, 400, QImage::Format_ARGB32);
        mask.fill(Qt::transparent);
        {
            QPainter g(&mask);
            g.fillRect(QRect(0, 0, 560, 400), Qt::white);
        }
        const QString path = config_.path() + QStringLiteral("/mask.png");
        QVERIFY(mask.save(path));
        choose({{"show", "theme"}, {"look", QJsonObject{{"cut", true},
                    {"parts", QJsonObject{{"tile", "#2050e0"}, {"wordmark", "#ffffff"}}},
                    {"masks", QJsonObject{{"tile", QJsonObject{{"image", QUrl::fromLocalFile(path).toString()}}}}}}},
                {"still", config_.path() + QStringLiteral("/none2.png")}});
        const QImage first = firstFrame(true);
        if (cannotRender(first)) QSKIP("no hardware OpenGL: the splash renders no theme look here");
        QVERIFY2(!first.isNull(), qPrintable(err_));
        const QColor left = first.pixelColor(first.width() / 4, first.height() / 2);
        const QColor right = first.pixelColor(first.width() * 3 / 4, first.height() / 2);
        QVERIFY2(left.blue() > 180 && left.red() < 80, qPrintable(left.name(QColor::HexArgb)));
        QVERIFY2(right.alpha() < 10, qPrintable(right.name(QColor::HexArgb)));
    }
    void showsNothingWhenOff() {
        choose({{"show", "off"}});
        QVERIFY(firstFrame().isNull());
        choose({{"show", "melo"}});
        QVERIFY(!firstFrame().isNull());
    }

    void staysUpUntilTold() {
        QProcess p;
        startSplash(p);
        QVERIFY(!p.waitForFinished(1500));
        p.kill();
        p.waitForFinished();
    }

    void goesWhenTheWindowShows() {
        QProcess p;
        startSplash(p);
        QTest::qWait(500);
        QElapsedTimer t;
        t.start();
        p.write("x", 1);
        QVERIFY(p.waitForFinished(3000));
        QCOMPARE(p.exitStatus(), QProcess::NormalExit);
        QCOMPARE(p.exitCode(), 0);
        QVERIFY2(t.elapsed() < 1000, qPrintable(QString::number(t.elapsed())));
    }

    void goesWithMelo() {
        QProcess p;
        startSplash(p);
        QTest::qWait(500);
        p.closeWriteChannel();
        QVERIFY(p.waitForFinished(3000));
        QCOMPARE(p.exitCode(), 0);
    }

    void startsThroughSharunInTheAnylinuxAppImage() {
#ifdef Q_OS_WIN
        QSKIP("the AppImage is Linux-only");
#endif
        QTemporaryDir root;
        QVERIFY(QDir(root.path()).mkpath(QStringLiteral("bin")));
        QVERIFY(QDir(root.path()).mkpath(QStringLiteral("shared/bin")));
        const QString real = root.path() + QStringLiteral("/shared/bin/melo");
        const QString launcher = root.path() + QStringLiteral("/bin/melo");
        for (const QString& f : {real, launcher}) {
            QFile file(f);
            QVERIFY(file.open(QIODevice::WriteOnly));
            file.setPermissions(QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner);
        }
        QCOMPARE(selfLaunchPath(real, root.path()), launcher);
        QCOMPARE(selfLaunchPath(real, QString()), real);
        QCOMPARE(selfLaunchPath(real, root.path() + QStringLiteral("/elsewhere")), real);
    }
};

QTEST_GUILESS_MAIN(TstSplash)
#include "tst_splash.moc"
