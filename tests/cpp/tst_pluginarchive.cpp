#include <QCryptographicHash>
#include <QDir>
#include <QFile>
#include <QJsonDocument>
#include <QJsonObject>
#include <QTemporaryDir>
#include <QtTest>

#include "PluginArchive.h"
#include "ZipWriter.h"

namespace {

const QByteArray kManifest = R"({"id":"demo","name":"Demo","version":"0.2.0","apiVersion":3,"author":"melo",
"capabilities":["source"],"entry":{"sidecar":"main.js"}})";

QString sha(const QByteArray& b) {
    return QString::fromLatin1(QCryptographicHash::hash(b, QCryptographicHash::Sha256).toHex());
}

struct File { QString name; QByteArray data; quint32 mode = 0100644; };

QByteArray archive(QList<File> files, bool sums = true, const QString& prefix = {}) {
    ZipWriter z;
    QJsonObject listed;
    for (const File& f : files) {
        z.add(prefix + f.name, f.data, f.mode);
        if (!f.name.endsWith(QLatin1Char('/'))) listed.insert(f.name, sha(f.data));
    }
    if (sums) {
        const QJsonObject o{{"format", 1}, {"id", "demo"}, {"version", "0.2.0"}, {"files", listed}};
        z.add(prefix + "META-INF/checksums.json", QJsonDocument(o).toJson());
    }
    return z.finish();
}
QList<File> plugin(QList<File> more = {}) {
    return QList<File>{{"manifest.json", kManifest}, {"main.js", "export default () => {}"}} + more;
}

}

class TestPluginArchive : public QObject {
    Q_OBJECT
private slots:
    void aGoodArchivePasses() {
        const auto c = PluginArchive::check(archive(plugin({{"ui/Main.qml", "Item {}"}})));
        QCOMPARE(c.error, QString());
        QCOMPARE(c.id, QStringLiteral("demo"));
        QCOMPARE(c.version, QStringLiteral("0.2.0"));
        QVERIFY(c.files.contains("ui/Main.qml"));
        QVERIFY(c.files.contains("META-INF/checksums.json"));
    }
    void oneTopFolderIsTheRoot() {
        QCOMPARE(PluginArchive::check(archive(plugin(), true, "demo-0.2.0/")).error, QString());
    }

    void refusals_data() {
        QTest::addColumn<QByteArray>("bytes");
        QTest::addColumn<QString>("error");
        QTest::newRow("dot-dot") << archive(plugin({{"../evil.js", "x"}})) << "Unsafe path ../evil.js.";
        QTest::newRow("absolute") << archive(plugin({{"/etc/x", "x"}})) << "Unsafe path /etc/x.";
        QTest::newRow("backslash") << archive(plugin({{"a\\b.js", "x"}})) << "Unsafe path a\\b.js.";
        QTest::newRow("colon") << archive(plugin({{"C:x.js", "x"}})) << "Unsafe path C:x.js.";
        QTest::newRow("dot") << archive(plugin({{"./x.js", "x"}})) << "Unsafe path ./x.js.";
        QTest::newRow("control") << archive(plugin({{"a\tb.js", "x"}})) << "Unsafe path a\tb.js.";
        QTest::newRow("long") << archive(plugin({{QString(256, 'a'), "x"}})) << QStringLiteral("Unsafe path %1.").arg(QString(256, 'a'));
        QTest::newRow("link") << archive(plugin({{"lib.js", "/etc/passwd", 0120777}})) << "lib.js is a link or a special file.";
        QTest::newRow("fifo") << archive(plugin({{"pipe", "", 0010644}})) << "pipe is a link or a special file.";
        QTest::newRow("case clash") << archive(plugin({{"Main.js", "x"}})) << "Main.js and main.js differ only in case.";
        QTest::newRow("folder case clash") << archive(plugin({{"UI/a.qml", "x"}, {"ui/b.qml", "y"}})) << "ui/b.qml and UI differ only in case.";
        QTest::newRow("elf") << archive(plugin({{"lib/x.so", QByteArray("\x7f" "ELF\x02\x01", 6)}})) << "lib/x.so is a native library.";
        QByteArray pe(128, '\0');
        pe[0] = 'M'; pe[1] = 'Z'; pe[60] = 64; pe.replace(64, 4, QByteArray("PE\0\0", 4));
        QTest::newRow("pe") << archive(plugin({{"x.dll", pe}})) << "x.dll is a native library.";
        QTest::newRow("mach-o") << archive(plugin({{"x.dylib", QByteArray("\xcf\xfa\xed\xfe\x07", 5)}})) << "x.dylib is a native library.";
        QTest::newRow("qmldir plugin") << archive(plugin({{"ui/qmldir", "module X\nplugin xplugin\n"}})) << "ui/qmldir is a native library.";
        QTest::newRow("depth 7") << archive(plugin({{"a/b/c/d/e/f/g/x.js", "x"}})) << "a/b/c/d/e/f/g/x.js is more than 6 folders deep.";
        QList<File> many = plugin();
        for (int i = 0; i < 2048; ++i) many.append({QStringLiteral("f%1.js").arg(i), "x"});
        QTest::newRow("2049 entries") << archive(many) << "It holds more than 2048 files.";
        QTest::newRow("no manifest") << archive({{"main.js", "x"}}) << "Not a melo plugin.";
        QTest::newRow("no checksums") << archive(plugin(), false) << "The file is damaged.";
        QTest::newRow("not a zip") << QByteArray("hello") << "The file is damaged.";
    }
    void refusals() {
        QFETCH(QByteArray, bytes);
        QFETCH(QString, error);
        QCOMPARE(PluginArchive::check(bytes).error, error);
    }

    void aBadHashIsDamaged() {
        ZipWriter z;
        z.add("manifest.json", kManifest);
        z.add("main.js", "changed");
        const QJsonObject o{{"format", 1}, {"id", "demo"}, {"version", "0.2.0"},
                            {"files", QJsonObject{{"manifest.json", sha(kManifest)}, {"main.js", sha("original")}}}};
        z.add("META-INF/checksums.json", QJsonDocument(o).toJson());
        QCOMPARE(PluginArchive::check(z.finish()).error, QStringLiteral("The file is damaged."));
    }
    void anUnlistedOrMissingFileIsDamaged() {
        ZipWriter z;
        z.add("manifest.json", kManifest);
        z.add("main.js", "x");
        z.add("extra.js", "y");
        const QJsonObject o{{"format", 1}, {"id", "demo"}, {"version", "0.2.0"},
                            {"files", QJsonObject{{"manifest.json", sha(kManifest)}, {"main.js", sha("x")}}}};
        z.add("META-INF/checksums.json", QJsonDocument(o).toJson());
        QCOMPARE(PluginArchive::check(z.finish()).error, QStringLiteral("The file is damaged."));
    }
    void anotherIdOrVersionIsDamaged() {
        ZipWriter z;
        z.add("manifest.json", kManifest);
        z.add("main.js", "x");
        const QJsonObject o{{"format", 1}, {"id", "demo"}, {"version", "0.3.0"},
                            {"files", QJsonObject{{"manifest.json", sha(kManifest)}, {"main.js", sha("x")}}}};
        z.add("META-INF/checksums.json", QJsonDocument(o).toJson());
        QCOMPARE(PluginArchive::check(z.finish()).error, QStringLiteral("The file is damaged."));
    }
    void anEntryOver32MbIsRefused() {
        const QByteArray big(int(PluginArchive::kMaxEntryBytes) + 1, 'a');
        QCOMPARE(PluginArchive::check(archive(plugin({{"big.js", big}}))).error, QStringLiteral("big.js is over 32 MB."));
    }

    void stageWritesTheFilesIntoANewFolder() {
        QTemporaryDir tmp;
        const QString file = tmp.filePath("demo.meloplugin");
        QFile f(file);
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write(archive(plugin({{"ui/Main.qml", "Item {}"}}), true, "top/"));
        f.close();
        QString error;
        const QString dir = PluginArchive::stage(file, tmp.filePath("plugin-staging"), &error);
        QCOMPARE(error, QString());
        QCOMPARE(QFileInfo(dir).absolutePath(), tmp.filePath("plugin-staging"));
        QVERIFY(QFile::exists(dir + "/manifest.json"));
        QVERIFY(QFile::exists(dir + "/ui/Main.qml"));
        QVERIFY(QFile::exists(dir + "/META-INF/checksums.json"));
    }
    void stageRefusesALinkedFile() {
#ifndef Q_OS_WIN
        QTemporaryDir tmp;
        QFile f(tmp.filePath("real"));
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write(archive(plugin()));
        f.close();
        QVERIFY(QFile::link(tmp.filePath("real"), tmp.filePath("link.meloplugin")));
        QString error;
        QVERIFY(PluginArchive::stage(tmp.filePath("link.meloplugin"), tmp.filePath("s"), &error).isEmpty());
        QVERIFY(!error.isEmpty());
#endif
    }

    void exportReadsBack() {
        QTemporaryDir tmp;
        const QString dir = tmp.filePath("demo");
        QDir().mkpath(dir + "/ui");
        QDir().mkpath(dir + "/META-INF");
        for (const auto& [name, data] : QList<QPair<QString, QByteArray>>{
                 {"manifest.json", kManifest}, {"main.js", "x"}, {"ui/Main.qml", "Item {}"},
                 {"META-INF/signature", "old"}, {"META-INF/checksums.json", "stale"}}) {
            QFile f(dir + "/" + name);
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write(data);
        }
        const QString out = tmp.filePath("demo-0.2.0.meloplugin");
        QCOMPARE(PluginArchive::exportTo(dir, out), QString());
        QFile f(out);
        QVERIFY(f.open(QIODevice::ReadOnly));
        const auto c = PluginArchive::check(f.readAll());
        QCOMPARE(c.error, QString());
        QCOMPARE(c.files.value("ui/Main.qml"), QByteArray("Item {}"));
        QVERIFY(!c.files.contains("META-INF/signature"));
    }
    void exportRefusesALink() {
#ifndef Q_OS_WIN
        QTemporaryDir tmp;
        const QString dir = tmp.filePath("demo");
        QDir().mkpath(dir);
        QFile f(dir + "/manifest.json");
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write(kManifest);
        f.close();
        QVERIFY(QFile::link("/etc/hostname", dir + "/main.js"));
        QCOMPARE(PluginArchive::exportTo(dir, tmp.filePath("x.meloplugin")), QStringLiteral("main.js is a link."));
#endif
    }
};

QTEST_GUILESS_MAIN(TestPluginArchive)
#include "tst_pluginarchive.moc"
