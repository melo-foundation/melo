#include <QtTest>
#include <QElapsedTimer>
#include <QTemporaryDir>
#include <cstdio>
#include <QProcess>
#include <fcntl.h>
#include <unistd.h>

#include "LogFile.h"
#include "LogTail.h"

static QStringList g_prevSaw;
static void prevHandler(QtMsgType, const QMessageLogContext&, const QString& msg) { g_prevSaw << msg; }

static QString readAll(const QString& path) {
    QFile f(path);
    return f.open(QIODevice::ReadOnly) ? QString::fromUtf8(f.readAll()) : QString();
}

class TstLogFile : public QObject {
    Q_OBJECT
private slots:
    void rotatesAtTheCapKeepingThree() {
        QTemporaryDir d;
        {
            LogFile log(d.path(), 1000, 3);
            for (int i = 0; i < 200; ++i) log.writeLine(QByteArray("line ") + QByteArray::number(i).rightJustified(40, '0'));
            log.flush();
        }
        for (const char* n : {"melo.log", "melo.log.1", "melo.log.2", "melo.log.3"})
            QVERIFY2(QFile::exists(d.filePath(n)), n);
        QVERIFY(!QFile::exists(d.filePath("melo.log.4")));
        for (const char* n : {"melo.log.1", "melo.log.2", "melo.log.3"})
            QVERIFY(QFileInfo(d.filePath(n)).size() < 1100);
        QVERIFY(readAll(d.filePath("melo.log")).contains("line " + QString::number(199).rightJustified(40, '0')));
    }

    void redactsSecrets_data() {
        QTest::addColumn<QByteArray>("line");
        QTest::addColumn<QByteArray>("secret");
        QTest::newRow("googlevideo") << QByteArray("open https://rr3---sn-x.googlevideo.com/videoplayback?expire=1&sig=ABC123 failed") << QByteArray("rr3---sn-x");
        QTest::newRow("cookie header") << QByteArray("Cookie: SAPISID=abcdef; SID=ghijkl") << QByteArray("abcdef");
        QTest::newRow("auth header") << QByteArray("Authorization: SAPISIDHASH 1700000000_deadbeefcafe") << QByteArray("deadbeefcafe");
        QTest::newRow("cookie pair") << QByteArray("set __Secure-3PSID=s3cr3tvalue1 for .youtube.com") << QByteArray("s3cr3tvalue1");
        QTest::newRow("query key") << QByteArray("GET https://ws.audioscrobbler.com/2.0/?method=track.getInfo&api_key=0123456789abcdef0123456789abcdef") << QByteArray("0123456789abcdef");
        QTest::newRow("json token") << QByteArray("{\"visitorData\":\"CgtXYZabc123\",\"ok\":true}") << QByteArray("CgtXYZabc123");
        QTest::newRow("json password") << QByteArray("[plugin] {\"server\":\"https://music.example\",\"password\":\"hunter2pass\"}") << QByteArray("hunter2pass");
        QTest::newRow("json secret") << QByteArray("[plugin] {\"clientSecret\":\"x\",\"secret\":\"s3cr3tv4lue\"}") << QByteArray("s3cr3tv4lue");
        QTest::newRow("json acoustid user key") << QByteArray("{\"acoustidUserKey\":\"uKey12345678\",\"merge\":\"likely\"}") << QByteArray("uKey12345678");
        QTest::newRow("json acoustid app key") << QByteArray("[settings] {\"acoustidApiKey\":\"appKey987654\"}") << QByteArray("appKey987654");
        QTest::newRow("acoustid user key pair") << QByteArray("[identity] acoustidUserKey=uKey12345678 set") << QByteArray("uKey12345678");
        QTest::newRow("acoustid form") << QByteArray("POST client=YOWZFsBKOE&user=formUser4321&meta=recordingids") << QByteArray("formUser4321");
        QTest::newRow("po token") << QByteArray("[potoken] poToken=MnQabcdefghijkl minted") << QByteArray("MnQabcdefghijkl");
        QTest::newRow("cookies.txt line") << QByteArray(".youtube.com\tTRUE\t/\tTRUE\t1893456000\tSAPISID\tnetscapeValue9") << QByteArray("netscapeValue9");
        QTest::newRow("cookies.txt session") << QByteArray("www.youtube.com\tFALSE\t/\tFALSE\t0\tOddName\tsessionValue7") << QByteArray("sessionValue7");
        QTest::newRow("json cookie") << QByteArray("{\"domain\":\".youtube.com\",\"name\":\"OddName\",\"value\":\"jsonValue5\"}") << QByteArray("jsonValue5");
        QTest::newRow("prefixed cookies.txt line") << QByteArray("[  1956.4] [sidecar] .youtube.com\tTRUE\t/\tTRUE\t1893456000\tSID\tprefixedValue2") << QByteArray("prefixedValue2");
        QTest::newRow("inspect cookie") << QByteArray("[sidecar] { domain: '.youtube.com', name: 'OddName', value: 'inspectValue4' }") << QByteArray("inspectValue4");
        QTest::newRow("header pair") << QByteArray("[sidecar] headers: [ 'cookie', 'OddName=pairValue6' ]") << QByteArray("pairValue6");
        QTest::newRow("header pair json") << QByteArray("[\"set-cookie\",\"OddName=pairValue8; Path=/\"]") << QByteArray("pairValue8");
        for (const char* name : {"NID", "LSID", "OSID", "YSC", "PREF", "SOCS", "AEC", "__Host-3PLSID", "__Host-GAPS",
                                 "CONSENT", "ST-1b2c3d"})
            QTest::newRow(name) << (QByteArray("got ") + name + "=namedValue3; path=/") << QByteArray("namedValue3");
    }
    void redactsSecrets() {
        QFETCH(QByteArray, line);
        QFETCH(QByteArray, secret);
        const QByteArray out = LogFile::redact(line);
        QVERIFY2(!out.contains(secret), out.constData());
        QVERIFY2(out.contains("<redacted>") || out.contains("<googlevideo url>") || out.contains("?\xe2\x80\xa6"),
                 out.constData());
    }

    void googleCookieNamesAreRedacted_data() {
        QTest::addColumn<QByteArray>("line");
        QTest::addColumn<QByteArray>("secret");
        for (const char* name : {"NID", "AEC", "SIDCC", "__Secure-1PSIDTS", "__Secure-ENID"})
            QTest::newRow(name) << (QByteArray("[signin] ") + name + "=googleValue1; Domain=.google.com") << QByteArray("googleValue1");
        QTest::newRow("netscape google.com") << QByteArray("[sidecar] .google.com\tTRUE\t/\tTRUE\t1893456000\tOddName\tgoogleValue2")
                                             << QByteArray("googleValue2");
        QTest::newRow("cdp json") << QByteArray("[signin] {\"name\":\"SID\",\"value\":\"googleValue3\",\"path\":\"/\"}")
                                  << QByteArray("googleValue3");
    }
    void googleCookieNamesAreRedacted() {
        QFETCH(QByteArray, line);
        QFETCH(QByteArray, secret);
        const QByteArray out = LogFile::redact(line);
        QVERIFY2(!out.contains(secret), out.constData());
    }

    void stripsTheQueryOfEveryUrl_data() {
        QTest::addColumn<QByteArray>("line");
        QTest::addColumn<QByteArray>("logged");
        QTest::newRow("subsonic gst error")
            << QByteArray("[bus] ERROR from source: Not Found | gstsouphttpsrc.c(1460): Not Found (404), "
                          "URL: http://192.168.1.5:4533/rest/stream?u=x&t=abc&s=def&id=1, Redirect to: (NULL)")
            << QByteArray("[bus] ERROR from source: Not Found | gstsouphttpsrc.c(1460): Not Found (404), "
                          "URL: http://192.168.1.5:4533/rest/stream?\xe2\x80\xa6, Redirect to: (NULL)");
        QTest::newRow("plex")
            << QByteArray("[sidecar] GET https://plex.lan:32400/library/parts/1/file.flac?X-Plex-Token=plexSecret9 failed")
            << QByteArray("[sidecar] GET https://plex.lan:32400/library/parts/1/file.flac?\xe2\x80\xa6 failed");
        QTest::newRow("cover")
            << QByteArray("QML Image: Error transferring http://192.168.1.5:4533/rest/getCoverArt?id=1&u=x&t=abc&s=def - server replied: Not Found")
            << QByteArray("QML Image: Error transferring http://192.168.1.5:4533/rest/getCoverArt?\xe2\x80\xa6 - server replied: Not Found");
        QTest::newRow("json")
            << QByteArray("{\"url\":\"HTTP://nas.lan/a.mp3?t=abc\",\"ok\":true}")
            << QByteArray("{\"url\":\"HTTP://nas.lan/a.mp3?\xe2\x80\xa6\",\"ok\":true}");
        QTest::newRow("youtube watch")
            << QByteArray("[ytdlp] downloading https://www.youtube.com/watch?v=dQw4w9WgXcQ&pp=ygUEc29uZw&list=PLx1")
            << QByteArray("[ytdlp] downloading https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLx1&\xe2\x80\xa6");
        QTest::newRow("youtube music") << QByteArray("open https://music.youtube.com/watch?v=dQw4w9WgXcQ now")
                                       << QByteArray("open https://music.youtube.com/watch?v=dQw4w9WgXcQ now");
        QTest::newRow("youtu.be") << QByteArray("link https://youtu.be/dQw4w9WgXcQ?si=trackMe")
                                  << QByteArray("link https://youtu.be/dQw4w9WgXcQ?\xe2\x80\xa6");
        QTest::newRow("youtube lookalike") << QByteArray("get https://youtube.com.evil.example/watch?v=abc&t=1")
                                           << QByteArray("get https://youtube.com.evil.example/watch?\xe2\x80\xa6");
        QTest::newRow("user info")
            << QByteArray("[bus] ERROR | GET http://admin:hunter2@nas.lan:4533/rest/x failed")
            << QByteArray("[bus] ERROR | GET http://nas.lan:4533/rest/x failed");
        QTest::newRow("user info and query")
            << QByteArray("open http://admin:hunter2@nas.lan:4533/rest/stream?t=abc&s=def, then")
            << QByteArray("open http://nas.lan:4533/rest/stream?\xe2\x80\xa6, then");
        QTest::newRow("ws") << QByteArray("socket ws://nas.lan/socket?api_key=abc open")
                            << QByteArray("socket ws://nas.lan/socket?\xe2\x80\xa6 open");
        QTest::newRow("wss") << QByteArray("socket wss://u:p@jelly.lan/socket?token=abc")
                             << QByteArray("socket wss://jelly.lan/socket?\xe2\x80\xa6");
        QTest::newRow("rtsp") << QByteArray("cam rtsp://admin:pw@cam.lan/x?token=abc")
                              << QByteArray("cam rtsp://cam.lan/x?\xe2\x80\xa6");
        QTest::newRow("escaped json")
            << QByteArray("{\"url\":\"http:\\/\\/admin:pw@nas.lan\\/rest\\/stream?u=me&t=abc&s=def\"}")
            << QByteArray("{\"url\":\"http:\\/\\/nas.lan\\/rest\\/stream?\xe2\x80\xa6\"}");
        QTest::newRow("escaped youtube")
            << QByteArray("{\"u\":\"https:\\/\\/www.youtube.com\\/watch?v=abc&pp=x\"}")
            << QByteArray("{\"u\":\"https:\\/\\/www.youtube.com\\/watch?v=abc&\xe2\x80\xa6\"}");
        QTest::newRow("trailing punctuation") << QByteArray("(see http://nas/a?t=abc). Or http://nas/b?t=abc!")
                                              << QByteArray("(see http://nas/a?\xe2\x80\xa6). Or http://nas/b?\xe2\x80\xa6!");
        QTest::newRow("no query") << QByteArray("[relay] open http://127.0.0.1:4100/s/ab12 what? fine")
                                  << QByteArray("[relay] open http://127.0.0.1:4100/s/ab12 what? fine");
    }
    void stripsTheQueryOfEveryUrl() {
        QFETCH(QByteArray, line);
        QFETCH(QByteArray, logged);
        QCOMPARE(LogFile::redact(line), logged);
    }

    void leavesOrdinaryLinesAlone() {
        const QByteArray l = "[  2183.4] [sidecar] [guest-cookies:Default] New cookies: PREF, SOCS";
        QCOMPARE(LogFile::redact(l), l);
        const QByteArray r = "[relay] a1b2 open range=bytes=0- status=206 size=4096";
        QCOMPARE(LogFile::redact(r), r);
    }

    void tailTakesTheLastLinesAcrossRotation() {
        QTemporaryDir d;
        {
            LogFile log(d.path(), 4000, 3);
            for (int i = 0; i < 300; ++i) log.writeLine("n" + QByteArray::number(i));
        }
        const QStringList t = meloLogTail(d.path(), 100);
        QCOMPARE(t.size(), 100);
        QCOMPARE(t.last(), QString("n299"));
        QCOMPARE(t.first(), QString("n200"));
    }

    void teesStderrAndChainsTheHandlerBefore() {
        QTemporaryDir d;
        g_prevSaw.clear();
        const QtMessageHandler before = qInstallMessageHandler(&prevHandler);
        QVERIFY(LogFile::startTee(d.path(), false));
        std::fprintf(stderr, "[melo] tee probe one\n");
        qWarning("qt probe two");
        qInstallMessageHandler(nullptr);
        LogFile::stopTee();
        qInstallMessageHandler(before);
        QVERIFY(g_prevSaw.contains("qt probe two"));
        const QString text = readAll(d.filePath("melo.log"));
        QVERIFY2(text.contains("[melo] tee probe one\n"), qPrintable(text));
        QCOMPARE(text.count("qt probe two"), 1);
    }

    void qtsOwnStderrCopyIsNotLoggedTwice() {
        QTemporaryDir d;
        const QtMessageHandler before = qInstallMessageHandler([](QtMsgType t, const QMessageLogContext& c, const QString& m) {
            std::fprintf(stderr, "%s\n", qPrintable(qFormatLogMessage(t, c, m)));
        });
        QVERIFY(LogFile::startTee(d.path(), false));
        qWarning("qt probe three");
        qInstallMessageHandler(nullptr);
        LogFile::stopTee();
        qInstallMessageHandler(before);
        QCOMPARE(readAll(d.filePath("melo.log")).count("qt probe three"), 1);
    }

    void childrenGetTheRealStderr() {
        QTemporaryDir d;
        const QString realErr = d.filePath("real-stderr.txt");
        const int saved = ::dup(2);
        const int f = ::open(QFile::encodeName(realErr).constData(), O_WRONLY | O_CREAT | O_TRUNC, 0600);
        ::dup2(f, 2); ::close(f);

        QVERIFY(LogFile::startTee(d.path(), false));
        std::fprintf(stderr, "[melo] own line\n");
        QProcess child;
        child.setProcessChannelMode(QProcess::ForwardedChannels);
        child.start("/bin/sh", {"-c", "sleep 0.4; echo child-line >&2; echo child-again >&2"});
        QVERIFY(child.waitForStarted());
        LogFile::stopTee();
        QVERIFY(child.waitForFinished(5000));

        ::dup2(saved, 2); ::close(saved);
        QCOMPARE(child.exitStatus(), QProcess::NormalExit);
        QCOMPARE(child.exitCode(), 0);
        const QString real = readAll(realErr);
        QVERIFY2(real.contains("child-line\nchild-again\n"), qPrintable(real));
        QVERIFY2(real.contains("[melo] own line\n"), qPrintable(real));
        const QString log = readAll(d.filePath("melo.log"));
        QVERIFY2(log.contains("[melo] own line\n"), qPrintable(log));
        QVERIFY(!log.contains("child-line"));
    }

    void realStderrIsRedacted() {
        QTemporaryDir d;
        const QString realErr = d.filePath("real-stderr.txt");
        const int saved = ::dup(2);
        const int f = ::open(QFile::encodeName(realErr).constData(), O_WRONLY | O_CREAT | O_TRUNC, 0600);
        ::dup2(f, 2); ::close(f);
        QVERIFY(LogFile::startTee(d.path(), false));
        std::fprintf(stderr, "[melo] Cookie: SAPISID=wholeLineSecret\n");
        std::fprintf(stderr, "[melo] half SID=partialSecret");
        QTest::qWait(500);
        std::fprintf(stderr, " done\n");
        LogFile::stopTee();
        ::dup2(saved, 2); ::close(saved);
        const QString real = readAll(realErr);
        QVERIFY2(!real.contains("wholeLineSecret") && !real.contains("partialSecret"), qPrintable(real));
        QVERIFY2(real.contains("[melo] Cookie: <redacted>\n"), qPrintable(real));
        QVERIFY2(real.contains("[melo] half SID=<redacted> done\n"), qPrintable(real));
    }

    void teeCostsLittle() {
        QTemporaryDir d;
        QVERIFY(LogFile::startTee(d.path(), false));
        QElapsedTimer t; t.start();
        for (int i = 0; i < 2000; ++i) std::fprintf(stderr, "[bench] line %d of a typical length for melo's log output\n", i);
        const qint64 ns = t.nsecsElapsed();
        LogFile::stopTee();
        std::printf("tee: %.2f us per line\n", ns / 2000.0 / 1000.0);
        QVERIFY(ns / 2000 < 200000);
        QCOMPARE(readAll(d.filePath("melo.log")).count("[bench] line"), 2000);
    }
};

QTEST_GUILESS_MAIN(TstLogFile)
#include "tst_logfile.moc"
