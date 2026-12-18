#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QTest>
#include <QDateTime>
#include <QTimeZone>
#include "ReleaseCheck.h"

static QJsonObject release(const QString& tag, bool setup, bool draft = false, bool pre = false) {
    QJsonArray assets{ QJsonObject{ { "name", "melo-x86_64.AppImage" } } };
    if (setup) assets.append(QJsonObject{ { "name", "melo-setup.exe" } });
    return { { "tag_name", tag }, { "name", "" }, { "draft", draft }, { "prerelease", pre },
             { "html_url", "https://github.com/melo-foundation/melo/releases/tag/" + tag },
             { "published_at", "2026-12-01T10:00:00Z" }, { "body", "**Security update.**\nFixes." },
             { "assets", assets } };
}
static QJsonObject preview(const QString& version, bool setup = true) {
    QJsonObject r = release("preview", setup, false, true);
    r["name"] = "melo " + version;
    r["body"] = "Preview notes.";
    return r;
}
static constexpr qint64 kBuilt = 1765400000;
static QByteArray commit(qint64 epoch) {
    return QJsonDocument(QJsonObject { { "commit", QJsonObject { { "committer", QJsonObject {
        { "date", QDateTime::fromSecsSinceEpoch(epoch, QTimeZone::UTC).toString(Qt::ISODate) } } } } } }).toJson();
}
static QByteArray list(std::initializer_list<QJsonObject> rels) {
    QJsonArray a;
    for (const auto& r : rels) a.append(r);
    return QJsonDocument(a).toJson();
}

static QByteArray recorded(const QString& name) {
    QFile f(QStringLiteral(MELO_SOURCE_DIR "/tests/cpp/data/github-preview/") + name);
    return f.open(QIODevice::ReadOnly) ? f.readAll() : QByteArray();
}
static qint64 recordedPreviewEpoch() {
    return QDateTime::fromString(QJsonDocument::fromJson(recorded("commit-preview.json")).object()
        .value("commit").toObject().value("committer").toObject().value("date").toString(), Qt::ISODate).toSecsSinceEpoch();
}
static QByteArray recordedList(const QString& title = {}, const QString& stable = {}) {
    QJsonArray a = QJsonDocument::fromJson(recorded("releases.json")).array();
    QJsonArray out;
    for (const QJsonValue& v : a) {
        QJsonObject r = v.toObject();
        if (r.value("tag_name").toString() == "preview" && !title.isEmpty()) r["name"] = title;
        if (r.value("tag_name").toString() == "alpha-5.2" && !stable.isEmpty()) {
            QJsonObject s = r;
            s["tag_name"] = stable;
            s["name"] = "Alpha 6";
            s["html_url"] = "https://github.com/melo-foundation/melo/releases/tag/" + stable;
            out.prepend(s);
        }
        out.append(r);
    }
    return QJsonDocument(out).toJson();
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
        QCOMPARE(o.notes.size(), 2);
        QVERIFY(o.notes[0].toMap().value("security").toBool());
        QVERIFY(!o.notes[0].toMap().value("body").toString().contains("Security update"));
    }
    void offersNothingAtOrBelowTheRunningVersion() {
        QVERIFY(ReleaseCheck::offers(list({ release("alpha-5", true), release("alpha-4.2", true) }),
                                     "0.5.0", "melo-setup.exe").tag.isEmpty());
        QVERIFY(ReleaseCheck::offers("not json", "0.5.0", "melo-setup.exe").tag.isEmpty());
    }
    void aPreviewIsOfferedItsStableRelease() {
        const auto o = ReleaseCheck::offers(list({ release("preview", true, false, true), release("alpha-6", true),
                                                   release("alpha-5.1", true) }),
                                            "0.6.0-preview", "melo-setup.exe");
        QCOMPARE(o.tag, QStringLiteral("alpha-6"));
        QCOMPARE(o.notes.size(), 1);
        QVERIFY(ReleaseCheck::offers(list({ release("preview", true, false, true), release("alpha-5.1", true) }),
                                     "0.6.0-preview", "melo-setup.exe").tag.isEmpty());
    }
    void aPreviewBuildIsOfferedANewerPreview() {
        const QByteArray l = list({ preview("0.6.0-preview"), release("alpha-5.1", true) });
        QVERIFY(ReleaseCheck::needsPreviewDate(l, "0.6.0-preview", "melo-setup.exe"));
        const auto o = ReleaseCheck::offers(l, "0.6.0-preview", "melo-setup.exe", kBuilt, kBuilt + 86400);
        QCOMPARE(o.tag, QStringLiteral("preview@%1").arg(kBuilt + 86400));
        QCOMPARE(o.label, QStringLiteral("melo 0.6.0-preview 2025-12-11"));
        QVERIFY(!o.leavesPreview);
        QCOMPARE(o.notes.size(), 1);
        QVERIFY(ReleaseCheck::offers(l, "0.6.0-preview", "melo-setup.exe", kBuilt, kBuilt).tag.isEmpty());
        QVERIFY(ReleaseCheck::offers(l, "0.6.0-preview", "melo-setup.exe", kBuilt, kBuilt - 60).tag.isEmpty());
        QVERIFY(ReleaseCheck::offers(list({ preview("0.6.0-preview", false) }), "0.6.0-preview", "melo-setup.exe",
                                     kBuilt, kBuilt + 86400).tag.isEmpty());
    }
    void theRecordedPreviewIsCurrentForItsOwnBuild() {
        const QByteArray l = recordedList();
        const qint64 built = recordedPreviewEpoch();
        QVERIFY(built > 0);
        QVERIFY(ReleaseCheck::needsPreviewDate(l, "0.6.0-preview", "melo-setup.exe"));
        QVERIFY(ReleaseCheck::offers(l, "0.6.0-preview", "melo-setup.exe", built, built).tag.isEmpty());
    }
    void aRefreshOfTheRecordedPreviewIsOffered() {
        const qint64 built = recordedPreviewEpoch(), refreshed = built + 26 * 3600;
        for (const QString& title : { QString("Preview (melo 0.6.0-preview)"), QString("melo 0.6.0-preview") }) {
            const auto o = ReleaseCheck::offers(recordedList(title), "0.6.0-preview", "melo-setup.exe", built, refreshed);
            QCOMPARE(o.tag, QStringLiteral("preview@%1").arg(refreshed));
            QCOMPARE(o.label, title + " 2026-12-16");
            QCOMPARE(o.url, QStringLiteral("https://github.com/melo-foundation/melo/releases/tag/preview"));
            QVERIFY(ReleaseCheck::releasePage(QUrl(o.url)));
            QVERIFY(!o.leavesPreview);
        }
    }
    void theRecordedPreviewLeavesForAlpha6() {
        const QByteArray l = recordedList({}, "alpha-6");
        QVERIFY(!ReleaseCheck::needsPreviewDate(l, "0.6.0-preview", "melo-setup.exe"));
        const auto o = ReleaseCheck::offers(l, "0.6.0-preview", "melo-setup.exe");
        QCOMPARE(o.tag, QStringLiteral("alpha-6"));
        QVERIFY(o.leavesPreview);
        QCOMPARE(o.notes.size(), 1);
    }
    void aLaterLinesPreviewIsAManualDownload() {
        const QByteArray l = list({ preview("0.7.0-preview"), release("alpha-5.1", true) });
        QVERIFY(ReleaseCheck::offers(l, "0.6.0-preview", "melo-setup.exe", kBuilt, kBuilt + 86400).tag.isEmpty());
    }
    void aStableReleaseMovesThePreviewToTheMainLine() {
        const QByteArray l = list({ preview("0.6.1-preview"), release("alpha-6", true) });
        QVERIFY(!ReleaseCheck::needsPreviewDate(l, "0.6.0-preview", "melo-setup.exe"));
        const auto o = ReleaseCheck::offers(l, "0.6.0-preview", "melo-setup.exe", kBuilt, kBuilt + 86400);
        QCOMPARE(o.tag, QStringLiteral("alpha-6"));
        QVERIFY(o.leavesPreview);
    }
    void aStableBuildNeverSeesAPreview() {
        const QByteArray l = list({ preview("0.6.0-preview"), release("alpha-5", true) });
        QVERIFY(!ReleaseCheck::needsPreviewDate(l, "0.5.0", "melo-setup.exe"));
        QVERIFY(ReleaseCheck::offers(l, "0.5.0", "melo-setup.exe", kBuilt, kBuilt + 86400).tag.isEmpty());
    }
    void checkFollowsThePreviewAndSkipsOneBuild() {
        QTemporaryDir dir;
        auto write = [&dir](const QString& name, const QByteArray& data) {
            QFile f(dir.filePath(name));
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write(data);
        };
        write("releases.json", list({ preview("0.6.0-preview"), release("alpha-5.1", true) }));
        write("commit.json", commit(kBuilt + 86400));
        ReleaseCheck rc;
        rc.setReleasesUrl(QUrl::fromLocalFile(dir.filePath("releases.json")));
        rc.setCommitUrl(QUrl::fromLocalFile(dir.filePath("commit.json")));
        rc.setCurrentVersion("0.6.0-preview");
        rc.setBuildEpoch(kBuilt);
        QSignalSpy remembered(&rc, &ReleaseCheck::remember);
        rc.check();
        QTRY_COMPARE(rc.checkResult(), QStringLiteral("available"));
        QCOMPARE(rc.version(), QStringLiteral("melo 0.6.0-preview 2025-12-11"));
        rc.skip();
        QCOMPARE(remembered.last().at(1).toString(), QStringLiteral("preview@%1").arg(kBuilt + 86400));
        write("commit.json", commit(kBuilt + 2 * 86400));
        ReleaseCheck next;
        next.setReleasesUrl(QUrl::fromLocalFile(dir.filePath("releases.json")));
        next.setCommitUrl(QUrl::fromLocalFile(dir.filePath("commit.json")));
        next.setCurrentVersion("0.6.0-preview");
        next.setBuildEpoch(kBuilt);
        next.setSkipped(remembered.last().at(1).toString());
        next.check();
        QTRY_COMPARE(next.checkResult(), QStringLiteral("available"));
        QCOMPARE(next.state(), QStringLiteral("available"));
    }
    void aStableBuildNeverAsksForTheCommit() {
        QTemporaryDir dir;
        QFile f(dir.filePath("releases.json"));
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write(list({ preview("0.6.0-preview"), release("alpha-5", true) }));
        f.close();
        ReleaseCheck rc;
        rc.setReleasesUrl(QUrl::fromLocalFile(f.fileName()));
        rc.setCommitUrl(QUrl::fromLocalFile(dir.filePath("missing.json")));
        rc.setCurrentVersion("0.5.0");
        rc.check();
        QTRY_COMPARE(rc.checkResult(), QStringLiteral("current"));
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
