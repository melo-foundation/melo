#include <QtTest>
#include <QFile>
#include <QTemporaryDir>
#include "DesktopEntry.h"

// The AppImage's applications-menu entry: written, followed to a new path,
// removed, and never written beside another integrator's entry.

static QByteArray readAll(const QString& path) {
    QFile f(path);
    return f.open(QIODevice::ReadOnly) ? f.readAll() : QByteArray();
}
static void writeFile(const QString& path, const QByteArray& data) {
    QDir().mkpath(QFileInfo(path).absolutePath());
    QFile f(path);
    QVERIFY(f.open(QIODevice::WriteOnly));
    f.write(data);
}

class TstDesktopEntry : public QObject {
    Q_OBJECT
    std::unique_ptr<QTemporaryDir> home_;
    QString appImage_;

    QString makeAppImage(const QString& name) {
        const QString p = home_->filePath(QStringLiteral("Apps/") + name);
        writeFile(p, "ELF");
        return QFileInfo(p).canonicalFilePath();
    }

private slots:
    void initTestCase() {
        // no update-desktop-database: nothing runs outside the scratch dir
        qputenv("PATH", "");
    }
    void init() {
        home_ = std::make_unique<QTemporaryDir>();
        QVERIFY(home_->isValid());
        qputenv("XDG_DATA_HOME", QFile::encodeName(home_->filePath("share")));
        appImage_ = makeAppImage(QStringLiteral("melo \"x86_64\" $1%.AppImage"));
    }
    void cleanup() { home_.reset(); }

    void quoting() {
        const QString p = QStringLiteral("/a b/c\"d`e$f\\g%h");
        const QString q = DesktopEntry::quoteExec(p);
        QCOMPARE(q, QStringLiteral("\"/a b/c\\\\\"d\\\\`e\\\\$f\\\\\\\\g%%h\""));
        QCOMPARE(DesktopEntry::execProgram(q + QStringLiteral(" %U")), p);
        QCOMPARE(DesktopEntry::execProgram(QStringLiteral("/usr/bin/melo --next")), QStringLiteral("/usr/bin/melo"));
    }

    void notAnAppImage() {
        DesktopEntry e(QString{});
        QVERIFY(!e.available());
        e.setIntegrated(true);
        QVERIFY(!QFileInfo::exists(DesktopEntry::entryFile()));
    }

    void addAndRemove() {
        DesktopEntry e(appImage_);
        QVERIFY(DesktopEntry::entryFile().startsWith(home_->path()));
        QVERIFY(e.available());
        QVERIFY(!e.integrated());
        QSignalSpy spy(&e, &DesktopEntry::changed);
        e.setIntegrated(true);
        QVERIFY(e.integrated());
        QCOMPARE(spy.count(), 1);
        const QByteArray entry = readAll(DesktopEntry::entryFile());
        QVERIFY(DesktopEntry::ownedBy(entry));
        QVERIFY(DesktopEntry::runs(entry, appImage_));
        const QByteArray exec = "Exec=" + DesktopEntry::quoteExec(appImage_).toUtf8();
        QVERIFY(entry.contains(exec + " %U\n"));
        QVERIFY(entry.contains(exec + " --play-pause\n"));
        QVERIFY(entry.contains(exec + " --next\n"));
        QVERIFY(entry.contains("TryExec=" + appImage_.toUtf8() + "\n"));
        QVERIFY(entry.contains("Icon=melo-appimage\n"));
        QVERIFY(!entry.contains("Exec=melo"));
        QCOMPARE(readAll(DesktopEntry::iconFile()), readAll(":/melo/desktop/melo.png"));
        QVERIFY(!readAll(DesktopEntry::iconFile()).isEmpty());

        // a later start sees it as on
        DesktopEntry again(appImage_);
        QVERIFY(again.available());
        QVERIFY(again.integrated());
        again.setIntegrated(false);
        QVERIFY(!again.integrated());
        QVERIFY(!QFileInfo::exists(DesktopEntry::entryFile()));
        QVERIFY(!QFileInfo::exists(DesktopEntry::iconFile()));
    }

    void rendersTheShippedTemplate() {
        const QByteArray tmpl = readAll(QStringLiteral(MELO_SOURCE_DIR "/resources/melo.desktop"));
        QCOMPARE(readAll(":/melo/desktop/melo.desktop"), tmpl);
        const QByteArray out = DesktopEntry::render(tmpl, QStringLiteral("/home/u/Apps/melo.AppImage"));
        // one owner key, in the main group, before the first action
        QCOMPARE(out.count("X-Melo-AppImage=true"), 1);
        QVERIFY(out.indexOf("X-Melo-AppImage=true") < out.indexOf("[Desktop Action"));
        QCOMPARE(out.count("TryExec="), 1);
        QCOMPARE(out.count("Exec=\"/home/u/Apps/melo.AppImage\""), 4);
        QCOMPARE(DesktopEntry::render(out, QStringLiteral("/home/u/Apps/melo.AppImage")).count("X-Melo-AppImage"), 1);
    }

    void followsAMove() {
        {
            DesktopEntry e(appImage_);
            e.setIntegrated(true);
        }
        const QString moved = makeAppImage(QStringLiteral("melo-0.5.1-x86_64.AppImage"));
        QFile::remove(appImage_);
        DesktopEntry e(moved);
        QVERIFY(e.integrated());
        const QByteArray entry = readAll(DesktopEntry::entryFile());
        QVERIFY(DesktopEntry::runs(entry, moved));
        QVERIFY(!entry.contains("x86_64\\"));
        QCOMPARE(entry.count("Exec=" + DesktopEntry::quoteExec(moved).toUtf8()), 4);
        QVERIFY(entry.contains("TryExec=" + moved.toUtf8() + "\n"));
        // an entry already on the path is left byte for byte
        const QDateTime stamp = QFileInfo(DesktopEntry::entryFile()).lastModified();
        QTest::qWait(20);
        DesktopEntry same(moved);
        QCOMPARE(QFileInfo(DesktopEntry::entryFile()).lastModified(), stamp);
        QCOMPARE(readAll(DesktopEntry::entryFile()), entry);
    }

    void anotherIntegratorsEntry() {
        writeFile(DesktopEntry::appsDir() + "/appimagekit_0123-melo.desktop",
                  "[Desktop Entry]\nType=Application\nName=melo\nExec=" + appImage_.toUtf8().replace("\"", "\\\\\"")
                      .replace("$", "\\\\$").prepend("\"").append("\"") + " %U\n");
        QVERIFY(DesktopEntry::runs(readAll(DesktopEntry::appsDir() + "/appimagekit_0123-melo.desktop"), appImage_));
        DesktopEntry e(appImage_);
        QVERIFY(!e.available());
        e.setIntegrated(true);
        QVERIFY(!QFileInfo::exists(DesktopEntry::entryFile()));
    }

    void wrappedExec() {
        const QString plain = makeAppImage(QStringLiteral("melo.AppImage"));
        QVERIFY(DesktopEntry::runs("[Desktop Entry]\nExec=env QT_SCALE_FACTOR=1 " + plain.toUtf8() + " %U\n", plain));
        QVERIFY(!DesktopEntry::runs("[Desktop Entry]\nExec=/usr/bin/melo %U\n", plain));
        // an action's Exec is not the entry's
        QVERIFY(!DesktopEntry::runs("[Desktop Entry]\nExec=other\n[Desktop Action X]\nExec=" + plain.toUtf8() + "\n", plain));
    }

    void ownEntryRemovedBesideAnother() {
        {
            DesktopEntry e(appImage_);
            e.setIntegrated(true);
        }
        QVERIFY(QFileInfo::exists(DesktopEntry::entryFile()));
        writeFile(DesktopEntry::appsDir() + "/gearlever_melo_ab12.desktop",
                  "[Desktop Entry]\nType=Application\nTryExec=" + appImage_.toUtf8() + "\n");
        DesktopEntry e(appImage_);
        QVERIFY(!e.available());
        QVERIFY(!e.integrated());
        QVERIFY(!QFileInfo::exists(DesktopEntry::entryFile()));
    }

    void someoneElsesMeloDesktop() {
        const QByteArray theirs = "[Desktop Entry]\nType=Application\nName=melo\nExec=/opt/melo/melo %U\n";
        writeFile(DesktopEntry::entryFile(), theirs);
        DesktopEntry e(appImage_);
        QVERIFY(!e.available());
        e.setIntegrated(true);
        e.setIntegrated(false);
        QCOMPARE(readAll(DesktopEntry::entryFile()), theirs);
    }
};

QTEST_GUILESS_MAIN(TstDesktopEntry)
#include "tst_desktopentry.moc"
