#include <QtTest>
#include <QTemporaryDir>
#include <QFile>

#include "paths.h"

class TstPaths : public QObject {
    Q_OBJECT
    QByteArray savedLocal_;
    bool hadLocal_ = false;

private slots:
    void initTestCase() {
        hadLocal_ = qEnvironmentVariableIsSet("LOCALAPPDATA");
        savedLocal_ = qgetenv("LOCALAPPDATA");
    }
    void init() { qunsetenv("MELO_CONFIG_DIR"); }
    void cleanup() {
        if (hadLocal_) qputenv("LOCALAPPDATA", savedLocal_);
        else qunsetenv("LOCALAPPDATA");
    }

    void envOverrideWins() {
        QTemporaryDir exe;
        QVERIFY(exe.isValid());
        QVERIFY(QFile(exe.path() + "/portable").open(QIODevice::WriteOnly));
        qputenv("MELO_CONFIG_DIR", "/somewhere/else");
        QCOMPARE(meloConfigDirFrom(exe.path()), QStringLiteral("/somewhere/else"));
    }

    void portableMarker() {
        QTemporaryDir exe(QDir::tempPath() + "/melo Zoë XXXXXX");
        QVERIFY(exe.isValid());
        QVERIFY(QFile(exe.path() + "/portable").open(QIODevice::WriteOnly));
#ifdef Q_OS_WIN
        QCOMPARE(meloConfigDirFrom(exe.path()), exe.path() + "/data");
#else
        QCOMPARE(meloConfigDirFrom(exe.path()), QDir::homePath() + "/.config/melo");
#endif
    }

    void installedDefault() {
        QTemporaryDir exe;
        QVERIFY(exe.isValid());
#ifdef Q_OS_WIN
        qputenv("LOCALAPPDATA", QStringLiteral("C:\\Users\\Zoë Smith\\AppData\\Local").toLocal8Bit());
        QCOMPARE(meloConfigDirFrom(exe.path()),
                 QStringLiteral("C:/Users/Zoë Smith/AppData/Local/melo"));
#else
        QCOMPARE(meloConfigDirFrom(exe.path()), QDir::homePath() + "/.config/melo");
#endif
    }

    void previewFolder() {
        QTemporaryDir exe;
        QVERIFY(exe.isValid());
#ifdef Q_OS_WIN
        qputenv("LOCALAPPDATA", QStringLiteral("C:\\Users\\Zoë\\AppData\\Local").toLocal8Bit());
        QCOMPARE(meloConfigDirFrom(exe.path(), meloAppName(true)), QStringLiteral("C:/Users/Zoë/AppData/Local/melo-preview"));
        QCOMPARE(meloConfigDirFrom(exe.path(), meloAppName(false)), QStringLiteral("C:/Users/Zoë/AppData/Local/melo"));
        QCOMPARE(meloReleaseConfigDirFrom(exe.path()), QStringLiteral("C:/Users/Zoë/AppData/Local/melo"));
#else
        QCOMPARE(meloConfigDirFrom(exe.path(), meloAppName(true)), QDir::homePath() + "/.config/melo-preview");
        QCOMPARE(meloConfigDirFrom(exe.path(), meloAppName(false)), QDir::homePath() + "/.config/melo");
        QCOMPARE(meloReleaseConfigDirFrom(exe.path()), QDir::homePath() + "/.config/melo");
#endif
        QVERIFY(meloConfigDirIsDefault(exe.path()));
        QCOMPARE(meloConfigDirFrom(exe.path()), meloReleaseConfigDirFrom(exe.path()));
        qputenv("MELO_CONFIG_DIR", "/somewhere/else");
        QCOMPARE(meloConfigDirFrom(exe.path(), meloAppName(true)), QStringLiteral("/somewhere/else"));
        QVERIFY(!meloConfigDirIsDefault(exe.path()));
#ifndef Q_OS_WIN
        QCOMPARE(meloReleaseConfigDirFrom(exe.path()), QDir::homePath() + "/.config/melo");
#endif
    }

    void previewNames() {
        QCOMPARE(meloAppName(false), QStringLiteral("melo"));
        QCOMPARE(meloAppName(true), QStringLiteral("melo-preview"));
        QCOMPARE(meloBusName(false), QStringLiteral("melo"));
        QCOMPARE(meloBusName(true), QStringLiteral("melo_preview"));
        QCOMPARE(meloDisplayName(true), QStringLiteral("melo preview"));
        QCOMPARE(meloWinAppId(false), QStringLiteral("MeloFoundation.melo"));
        QCOMPARE(meloWinAppId(true), QStringLiteral("MeloFoundation.melo.preview"));
        QCOMPARE(kMeloPreview, false);
    }

    void portablePreviewImportsNothing() {
        QTemporaryDir exe;
        QVERIFY(exe.isValid());
        QVERIFY(QFile(exe.path() + "/portable").open(QIODevice::WriteOnly));
#ifdef Q_OS_WIN
        QCOMPARE(meloReleaseConfigDirFrom(exe.path()), QString());
        QVERIFY(!meloConfigDirIsDefault(exe.path()));
#else
        QVERIFY(meloConfigDirIsDefault(exe.path()));
#endif
    }

    void readingsDicBesideBuild() {
        QTemporaryDir build, app;
        QVERIFY(build.isValid() && app.isValid());
        const QString helper = build.path() + "/melo-mecab", dic = build.path() + "/readings/ja";
        QVERIFY(QFile(helper).open(QIODevice::WriteOnly));
        QVERIFY(QDir().mkpath(dic));
        QCOMPARE(meloReadingsDic(helper, helper, dic), QString());
        QVERIFY(QFile(dic + "/dicrc").open(QIODevice::WriteOnly));
        QCOMPARE(meloReadingsDic(helper, helper, dic), dic);
        QCOMPARE(meloReadingsDic(build.path() + "/./melo-mecab", helper, dic), dic);
        const QString shipped = app.path() + "/melo-mecab";
        QVERIFY(QFile(shipped).open(QIODevice::WriteOnly));
        QCOMPARE(meloReadingsDic(shipped, helper, dic), QString());
        QCOMPARE(meloReadingsDic(shipped, "/nonexistent/melo-mecab", "/nonexistent/readings/ja"), QString());
        QCOMPARE(meloReadingsDic(QString(), "/nonexistent/melo-mecab", dic), QString());
    }
};

QTEST_GUILESS_MAIN(TstPaths)
#include "tst_paths.moc"
