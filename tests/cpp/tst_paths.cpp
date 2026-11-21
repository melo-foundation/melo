#include <QtTest>
#include <QTemporaryDir>
#include <QFile>

#include "paths.h"

// Where melo keeps settings, library and plugins. MELO_CONFIG_DIR always
// wins; Windows then prefers a portable folder, then %LOCALAPPDATA%; Linux keeps
// ~/.config/melo whatever sits beside the binary.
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
        QTemporaryDir exe(QDir::tempPath() + "/melo Zoë XXXXXX");   // space + non-ASCII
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
        // toLocal8Bit: qputenv hands bytes to the CRT in the ANSI code page
        qputenv("LOCALAPPDATA", QStringLiteral("C:\\Users\\Zoë Smith\\AppData\\Local").toLocal8Bit());
        QCOMPARE(meloConfigDirFrom(exe.path()),
                 QStringLiteral("C:/Users/Zoë Smith/AppData/Local/melo"));
#else
        QCOMPARE(meloConfigDirFrom(exe.path()), QDir::homePath() + "/.config/melo");
#endif
    }
};

QTEST_GUILESS_MAIN(TstPaths)
#include "tst_paths.moc"
