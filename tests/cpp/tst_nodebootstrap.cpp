#include <QCryptographicHash>
#include <QDir>
#include <QFile>
#include <QProcess>
#include <QTemporaryDir>
#include <QTest>
#include "NodeBootstrap.h"

// The lite AppImage's Node download: only a tarball with the pinned SHA-256 is unpacked,
// and only its bin/node lands in the install folder.
class TestNodeBootstrap : public QObject {
    Q_OBJECT

    static constexpr auto kVersion = "1.2.3";

    // a node-v<version>-linux-x64 tarball holding the given files, as tar -cJ writes it
    static QByteArray tarball(const QStringList& files) {
        QTemporaryDir src;
        const QString top = QStringLiteral("node-v%1-linux-x64").arg(QLatin1String(kVersion));
        for (const QString& f : files) {
            const QString path = src.filePath(top + "/" + f);
            QDir().mkpath(QFileInfo(path).absolutePath());
            QFile out(path);
            if (!out.open(QIODevice::WriteOnly)) return {};
            out.write("#!/bin/sh\necho " + f.toUtf8() + "\n");
        }
        QDir().mkpath(src.filePath(top));
        QProcess tar;
        tar.start("tar", {"-cJf", "-", "-C", src.path(), top});
        if (!tar.waitForFinished(30000) || tar.exitCode() != 0) return {};
        return tar.readAllStandardOutput();
    }
    static QByteArray sha(const QByteArray& b) {
        return QCryptographicHash::hash(b, QCryptographicHash::Sha256).toHex();
    }

private slots:
    void installsBinNode() {
        const QByteArray tar = tarball({"bin/node", "bin/npm", "LICENSE"});
        QVERIFY(!tar.isEmpty());
        QTemporaryDir home;
        const QString dest = home.filePath("bin/node");
        QCOMPARE(NodeBootstrap::install(tar, sha(tar), kVersion, dest), QString());
        QFile node(dest);
        QVERIFY(node.open(QIODevice::ReadOnly));
        QVERIFY(node.readAll().contains("echo bin/node"));
        QVERIFY(node.permissions() & QFileDevice::ExeOwner);
        QCOMPARE(QDir(home.filePath("bin")).entryList(QDir::Files | QDir::Hidden), QStringList{"node"});
    }

    void refusesChecksumMismatch() {
        const QByteArray tar = tarball({"bin/node"});
        QVERIFY(!tar.isEmpty());
        QTemporaryDir home;
        const QString dest = home.filePath("bin/node");
        QByteArray wrong = sha(tar);
        wrong[0] = wrong[0] == '0' ? '1' : '0';
        QCOMPARE(NodeBootstrap::install(tar, wrong, kVersion, dest), QStringLiteral("checksum mismatch"));
        QVERIFY(!QFile::exists(dest));
        QVERIFY(!QFile::exists(home.filePath("bin/node.tar.xz.part")));
    }

    void refusesTamperedTarball() {
        QByteArray tar = tarball({"bin/node"});
        QVERIFY(!tar.isEmpty());
        const QByteArray pinned = sha(tar);
        tar[tar.size() / 2] = char(tar[tar.size() / 2] ^ 0x01);
        QTemporaryDir home;
        QCOMPARE(NodeBootstrap::install(tar, pinned, kVersion, home.filePath("bin/node")),
                 QStringLiteral("checksum mismatch"));
        QVERIFY(!QFile::exists(home.filePath("bin/node")));
    }

    void failsWithoutBinNode() {
        const QByteArray tar = tarball({"bin/npm"});
        QVERIFY(!tar.isEmpty());
        QTemporaryDir home;
        const QString dest = home.filePath("bin/node");
        QCOMPARE(NodeBootstrap::install(tar, sha(tar), kVersion, dest), QStringLiteral("extract failed"));
        QVERIFY(!QFile::exists(dest));
        QVERIFY(!QFile::exists(home.filePath("bin/node.tar.xz.part")));
    }

    void failsOnNotATarball() {
        const QByteArray junk(4096, 'x');
        QTemporaryDir home;
        const QString dest = home.filePath("bin/node");
        QCOMPARE(NodeBootstrap::install(junk, sha(junk), kVersion, dest), QStringLiteral("extract failed"));
        QVERIFY(!QFile::exists(dest));
        QVERIFY(!QFile::exists(home.filePath("bin/node.tar.xz.part")));
    }

    void otherVersionIsNotExtracted() {
        const QByteArray tar = tarball({"bin/node"});
        QVERIFY(!tar.isEmpty());
        QTemporaryDir home;
        const QString dest = home.filePath("bin/node");
        QCOMPARE(NodeBootstrap::install(tar, sha(tar), QStringLiteral("9.9.9"), dest),
                 QStringLiteral("extract failed"));
        QVERIFY(!QFile::exists(dest));
    }
};

QTEST_GUILESS_MAIN(TestNodeBootstrap)
#include "tst_nodebootstrap.moc"
