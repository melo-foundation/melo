#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QTest>
#include "ReleaseCheck.h"

static QJsonObject release(const QString& tag, bool setup, bool draft = false, bool pre = false) {
    QJsonArray assets{ QJsonObject{ { "name", "melo-x86_64.AppImage" } } };
    if (setup) assets.append(QJsonObject{ { "name", "melo-setup.exe" } });
    return { { "tag_name", tag }, { "name", "" }, { "draft", draft }, { "prerelease", pre },
             { "html_url", "https://github.com/melo-foundation/melo/releases/tag/" + tag },
             { "published_at", "2026-12-01T10:00:00Z" }, { "body", "**Security update.**\nFixes." },
             { "assets", assets } };
}
static QByteArray list(std::initializer_list<QJsonObject> rels) {
    QJsonArray a;
    for (const auto& r : rels) a.append(r);
    return QJsonDocument(a).toJson();
}

class TestReleaseCheck : public QObject {
    Q_OBJECT
private slots:
    void offersOnlyNewerReleasesWithTheInstaller() {
        const auto o = ReleaseCheck::offers(list({ release("alpha-6", true), release("alpha-5.1", true),
                                                   release("alpha-7", false), release("alpha-8", true, true),
                                                   release("alpha-9", true, false, true), release("alpha-4", true) }),
                                            "0.5.0", "melo-setup.exe");
        QCOMPARE(o.tag, QStringLiteral("alpha-6"));
        QCOMPARE(o.url, QStringLiteral("https://github.com/melo-foundation/melo/releases/tag/alpha-6"));
        QCOMPARE(o.notes.size(), 2);   // alpha-6 and alpha-5.1, newest first
        QVERIFY(o.notes[0].toMap().value("security").toBool());
        QVERIFY(!o.notes[0].toMap().value("body").toString().contains("Security update"));
    }
    void offersNothingAtOrBelowTheRunningVersion() {
        QVERIFY(ReleaseCheck::offers(list({ release("alpha-5", true), release("alpha-4.2", true) }),
                                     "0.5.0", "melo-setup.exe").tag.isEmpty());
        QVERIFY(ReleaseCheck::offers("not json", "0.5.0", "melo-setup.exe").tag.isEmpty());
    }
    void checkOffersThenUpdateOpensThePageAndWaits() {
        QTemporaryDir dir;
        QFile f(dir.filePath("releases.json"));
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write(list({ release("alpha-6", true) }));
        f.close();
        ReleaseCheck rc;
        rc.setReleasesUrl(QUrl::fromLocalFile(f.fileName()));
        rc.setCurrentVersion("0.5.0");
        QUrl opened;
        rc.setOpenUrl([&opened](const QUrl& u) { opened = u; });
        QSignalSpy offered(&rc, &ReleaseCheck::offerFound), remembered(&rc, &ReleaseCheck::remember);
        rc.check();
        QTRY_COMPARE(rc.checkResult(), QStringLiteral("available"));
        QCOMPARE(rc.state(), QStringLiteral("available"));
        QCOMPARE(offered.count(), 1);
        rc.update();
        QCOMPARE(opened.toString(), QStringLiteral("https://github.com/melo-foundation/melo/releases/tag/alpha-6"));
        QCOMPARE(rc.state(), QString());
        QCOMPARE(remembered.count(), 1);
        QCOMPARE(remembered[0][0].toString(), QStringLiteral("updateLaterUntil"));
    }
    // Update opens only a page of melo's own releases on GitHub
    void updateOpensOnlyMelosReleasePages() {
        for (const char* ok : { "https://github.com/melo-foundation/melo/releases/tag/alpha-6",
                                "https://github.com/melo-foundation/melo/releases" })
            QVERIFY2(ReleaseCheck::releasePage(QUrl(ok)), ok);
        for (const char* bad : { "http://github.com/melo-foundation/melo/releases/tag/alpha-6",
                                 "https://github.com.evil.example/melo-foundation/melo/releases",
                                 "https://evil.example/melo-foundation/melo/releases",
                                 "https://github.com/melo-foundation/melo-evil/releases",
                                 "https://github.com/someone/melo/releases",
                                 "https://github.com/melo-foundation/melo/../../someone/x",
                                 "https://user@github.com/melo-foundation/melo/releases",
                                 "https://github.com:8443/melo-foundation/melo/releases",
                                 "file:///melo-foundation/melo/releases", "javascript:alert(1)", "" })
            QVERIFY2(!ReleaseCheck::releasePage(QUrl(bad)), bad);

        QTemporaryDir dir;
        QFile f(dir.filePath("releases.json"));
        QVERIFY(f.open(QIODevice::WriteOnly));
        QJsonObject r = release("alpha-6", true);
        r["html_url"] = "https://evil.example/melo-setup.exe";
        f.write(list({ r }));
        f.close();
        ReleaseCheck rc;
        rc.setReleasesUrl(QUrl::fromLocalFile(f.fileName()));
        rc.setCurrentVersion("0.5.0");
        bool opened = false;
        rc.setOpenUrl([&opened](const QUrl&) { opened = true; });
        rc.check();
        QTRY_COMPARE(rc.checkResult(), QStringLiteral("available"));
        rc.update();
        QVERIFY(!opened);
    }
    void aSkippedReleaseIsHeldUntilCheckNow() {
        QTemporaryDir dir;
        QFile f(dir.filePath("releases.json"));
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write(list({ release("alpha-6", true) }));
        f.close();
        ReleaseCheck rc;
        rc.setReleasesUrl(QUrl::fromLocalFile(f.fileName()));
        rc.setCurrentVersion("0.5.0");
        rc.setSkipped("alpha-6");
        rc.check();
        QTRY_COMPARE(rc.checkResult(), QStringLiteral("available"));
        QCOMPARE(rc.state(), QString());
        rc.checkNow();
        QTRY_COMPARE(rc.state(), QStringLiteral("available"));
    }
};

QTEST_GUILESS_MAIN(TestReleaseCheck)
#include "tst_releasecheck.moc"
