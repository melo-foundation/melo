#include <QtTest>
#include <QElapsedTimer>
#include <QQuickImageResponse>
#include <QDirIterator>
#include <QTcpServer>
#include <QTcpSocket>
#include "ThumbImageProvider.h"
#include "PictureSigner.h"
#include "RedirectGuard.h"
#include <QJsonArray>
#include <QJsonObject>

class TstThumbDrop : public QObject {
    Q_OBJECT
    static QImage frame() { QImage i(100, 100, QImage::Format_ARGB32); i.fill(Qt::red); return i; }
private slots:
    void aCoverTokenStaysOutOfFileNamesAndErrors() {
        QTcpServer srv;
        QVERIFY(srv.listen(QHostAddress::LocalHost));
        QByteArray png;
        { QBuffer b(&png); b.open(QIODevice::WriteOnly); QVERIFY(frame().save(&b, "PNG")); }
        QStringList served;
        connect(&srv, &QTcpServer::newConnection, &srv, [&srv, &served, png] {
            QTcpSocket* s = srv.nextPendingConnection();
            connect(s, &QTcpSocket::readyRead, s, [s, &srv, &served, png] {
                const QByteArray path = s->readAll().split(' ').value(1);
                served << QString::fromLatin1(path);
                const bool found = path.startsWith("/rest/getCoverArt");
                QByteArray head = found ? "HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nCache-Control: max-age=3600\r\n"
                                        : "HTTP/1.1 404 Not Found\r\n";
                if (path == "/move") head = "HTTP/1.1 302 Found\r\nLocation: /rest/getCoverArt?id=2\r\n";
                if (path == "/away") head = "HTTP/1.1 302 Found\r\nLocation: http://localhost:"
                                            + QByteArray::number(srv.serverPort()) + "/rest/getCoverArt?id=3\r\n";
                const QByteArray body = found ? png : QByteArray("no");
                s->write(head + "Content-Length: " + QByteArray::number(body.size()) + "\r\nConnection: close\r\n\r\n" + body);
                s->disconnectFromHost();
            });
        });
        QTemporaryDir dir;
        ThumbImageProvider p(dir.path());
        auto load = [&](const QString& url) {
            QQuickImageResponse* r = p.requestImageResponse(url, QSize(50, 0));
            QSignalSpy done(r, &QQuickImageResponse::finished);
            if (!done.wait(5000)) return QStringLiteral("timeout");
            r->deleteLater();
            return r->errorString();
        };
        const QString base = QStringLiteral("http://127.0.0.1:%1").arg(srv.serverPort());
        QCOMPARE(load(base + QStringLiteral("/rest/getCoverArt?id=1&u=x&t=abc&s=def")), QString());
        const QString err = load(base + QStringLiteral("/missing?id=1&u=x&t=abc&s=def"));
        QVERIFY(!err.isEmpty());
        QVERIFY2(!err.contains(QStringLiteral("t=abc")), qPrintable(err));
        QStringList names;
        for (QDirIterator it(dir.path(), QDir::Files, QDirIterator::Subdirectories); it.hasNext();)
            names << it.next().mid(dir.path().size());
        QVERIFY(!names.isEmpty());
        for (const QString& n : std::as_const(names))
            QVERIFY2(!n.contains(QStringLiteral("abc")) && !n.contains(QStringLiteral("getCoverArt")), qPrintable(n));
        QCOMPARE(load(base + QStringLiteral("/move")), QString());
        { const QString e = load(base + QStringLiteral("/away")); QVERIFY2(!e.isEmpty(), qPrintable(served.join(QLatin1Char(' ')))); }
        QVERIFY2(!served.contains(QStringLiteral("/rest/getCoverArt?id=3")), qPrintable(served.join(' ')));
    }
    void aServerPictureIsSignedForItsFetchOnly() {
        QTcpServer srv;
        QVERIFY(srv.listen(QHostAddress::LocalHost));
        QByteArray png;
        { QBuffer b(&png); b.open(QIODevice::WriteOnly); QVERIFY(frame().save(&b, "PNG")); }
        QStringList served;
        connect(&srv, &QTcpServer::newConnection, &srv, [&srv, &served, png] {
            QTcpSocket* s = srv.nextPendingConnection();
            connect(s, &QTcpSocket::readyRead, s, [s, &served, png] {
                const QByteArray path = s->readAll().split(' ').value(1);
                served << QString::fromLatin1(path);
                const bool signedIn = path.contains("&t=tok");
                const QByteArray head = signedIn ? "HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nCache-Control: max-age=3600\r\n"
                                                 : "HTTP/1.1 401 Unauthorized\r\n";
                const QByteArray body = signedIn ? png : QByteArray("no");
                s->write(head + "Content-Length: " + QByteArray::number(body.size()) + "\r\nConnection: close\r\n\r\n" + body);
                s->disconnectFromHost();
            });
        });
        PictureSigner signer;
        signer.setServers(QJsonArray{QJsonObject{{QStringLiteral("sourceId"), QStringLiteral("srv")},
                                                 {QStringLiteral("host"), QStringLiteral("127.0.0.1")},
                                                 {QStringLiteral("port"), int(srv.serverPort())}}});
        QString answer = QStringLiteral("&t=tok");
        signer.setSignFn([&answer](const QString&, const QString& url, std::function<void(const QString&)> done) {
            done(answer.startsWith(QLatin1Char('&')) ? url + answer : answer);
        });
        QTemporaryDir dir;
        ThumbImageProvider p(dir.path());
        p.setSigner(&signer);
        auto load = [&](const QString& url, QSize size) {
            QQuickImageResponse* r = p.requestImageResponse(url, size);
            QSignalSpy done(r, &QQuickImageResponse::finished);
            if (!done.wait(5000)) return QStringLiteral("timeout");
            r->deleteLater();
            return r->errorString();
        };
        const QString base = QStringLiteral("http://127.0.0.1:%1").arg(srv.serverPort());
        const QString cover = base + QStringLiteral("/rest/getCoverArt?id=1&size=600");
        const QString foreign = QStringLiteral("a server's picture shows only in its own source's rows");
        QCOMPARE(load(QStringLiteral("src/fgn/") + base + QStringLiteral("/rest/deletePlaylist?id=5"), QSize(50, 0)), foreign);
        QCOMPARE(load(base + QStringLiteral("/rest/deletePlaylist?id=5"), QSize(50, 0)), foreign);
        QCOMPARE(load(QStringLiteral("src/fgn/mf/1:1:0/") + base + QStringLiteral("/rest/star?id=5"), QSize(50, 0)), foreign);
        QCOMPARE(served, QStringList());
        QCOMPARE(load(QStringLiteral("src/srv/") + cover, QSize(50, 0)), QString());
        QCOMPARE(served, QStringList{QStringLiteral("/rest/getCoverArt?id=1&size=600&t=tok")});
        QCOMPARE(load(QStringLiteral("src/srv/") + cover, QSize(30, 0)), QString());
        QCOMPARE(served.size(), 1);
        QStringList files;
        for (QDirIterator it(dir.path(), QDir::Files, QDirIterator::Subdirectories); it.hasNext();) files << it.next();
        QVERIFY2(files.isEmpty(), qPrintable(files.join(QLatin1Char(' '))));
        answer = QStringLiteral("http://localhost:%1/rest/getCoverArt?id=2&t=tok").arg(srv.serverPort());
        QCOMPARE(load(QStringLiteral("src/srv/") + base + QStringLiteral("/rest/getCoverArt?id=2"), QSize(50, 0)),
                 QStringLiteral("the picture could not be signed"));
        QCOMPARE(served.size(), 1);
        QVERIFY(signer.signs(cover));
        QVERIFY(!signer.signs(QStringLiteral("https://i.ytimg.com/vi/x/hq720.jpg")));
        QCOMPARE(signer.shareable(cover), QString());
        QCOMPARE(signer.shareable(QStringLiteral("/music/thumbs/a.jpg")), QStringLiteral("file:///music/thumbs/a.jpg"));
        QCOMPARE(signer.shareable(QStringLiteral("https://i.ytimg.com/vi/x/hq720.jpg")),
                 QStringLiteral("https://i.ytimg.com/vi/x/hq720.jpg"));
    }
    void anIdnServerIsMatchedInEitherSpelling() {
        PictureSigner signer;
        signer.setServers(QJsonArray{QJsonObject{{QStringLiteral("sourceId"), QStringLiteral("srv")},
                                                 {QStringLiteral("host"), QStringLiteral("xn--mnchen-3ya.de")},
                                                 {QStringLiteral("port"), 443}}});
        QCOMPARE(signer.sourceFor(QUrl(QString::fromUtf8("https://m\u00fcnchen.de/rest/getCoverArt?id=1"))),
                 QStringLiteral("srv"));
        QCOMPARE(signer.sourceFor(QUrl(QStringLiteral("https://xn--mnchen-3ya.de/rest/getCoverArt?id=1"))),
                 QStringLiteral("srv"));
        QCOMPARE(signer.sourceFor(QUrl(QStringLiteral("https://munchen.de/rest/getCoverArt?id=1"))), QString());
    }
    void aPictureRedirectsToItsOwnHostOrAnHttpsName() {
        const auto ok = [](const char* from, const char* to) {
            return pictureRedirectAllowed(QUrl(QString::fromLatin1(from)), QUrl(QString::fromLatin1(to)));
        };
        QVERIFY(ok("http://192.168.1.5:4533/a", "http://192.168.1.5:4533/b"));
        QVERIFY(ok("http://nas.lan/a", "http://nas.lan:80/b"));
        QVERIFY(ok("https://i.ytimg.com/a", "https://yt3.ggpht.com/b"));
        QVERIFY(!ok("http://192.168.1.5:4533/a", "http://192.168.1.5:22/b"));
        QVERIFY(!ok("http://192.168.1.5:4533/a", "http://192.168.1.6:4533/b"));
        QVERIFY(!ok("http://192.168.1.5:4533/a", "https://192.168.1.6/b"));
        QVERIFY(!ok("https://cdn.example.com/a", "https://localhost/b"));
        QVERIFY(!ok("https://cdn.example.com/a", "https://[::1]/b"));
        QVERIFY(!ok("https://cdn.example.com/a", "http://other.example.com/b"));
        QVERIFY(!ok("https://cdn.example.com/a", "http://cdn.example.com/b"));
        for (const char* to : {"https://nas.lan/b", "https://printer.local/b", "https://db.internal/b", "https://nas.home.arpa/b",
                               "https://localhost./b", "https://x.localhost./b", "https://nas.lan./b", "https://NAS.LAN/b"})
            QVERIFY2(!ok("https://cdn.example.com/a", to), to);
    }
    void dropsOnlyWhatNothingShows() {
        ThumbImageProvider p(QDir::tempPath());
        p.put(QStringLiteral("http://a/feed1|360x0"), frame());
        p.put(QStringLiteral("http://a/feed2|360x0"), frame());
        QImage shown = p.take(QStringLiteral("http://a/feed2|360x0"));
        QVERIFY(!shown.isNull());
        const qint64 freed = p.dropUnused({}, 0);
        QCOMPARE(freed, qint64(40000));
        QVERIFY(p.take(QStringLiteral("http://a/feed1|360x0")).isNull());
        QVERIFY(!p.take(QStringLiteral("http://a/feed2|360x0")).isNull());
    }
    void keepsTheLibrarysUpToItsCap() {
        ThumbImageProvider p(QDir::tempPath());
        for (int i = 0; i < 4; ++i) p.put(QStringLiteral("http://lib/%1|360x0").arg(i), frame());
        p.dropUnused({QStringLiteral("http://lib/0"), QStringLiteral("http://lib/1"),
                      QStringLiteral("http://lib/2"), QStringLiteral("http://lib/3")}, 80000);
        QVERIFY(!p.take(QStringLiteral("http://lib/3|360x0")).isNull());
        QVERIFY(!p.take(QStringLiteral("http://lib/2|360x0")).isNull());
        QVERIFY(p.take(QStringLiteral("http://lib/1|360x0")).isNull());
        QVERIFY(p.take(QStringLiteral("http://lib/0|360x0")).isNull());
        QCOMPARE(p.stats().entries, 2);
    }
    void aNewFilterSupersedesTheLast() {
        ThumbImageProvider p(QDir::tempPath());
        const QString base = QStringLiteral("http://a/x|360x0");
        p.put(base, frame());
        const QString url = QStringLiteral("http://a/x");
        p.put(base + QStringLiteral("f1:1:0"), frame(), url);
        QImage shown = p.take(base + QStringLiteral("f1:1:0"));
        p.put(base + QStringLiteral("f1:1:1"), frame(), url);
        QVERIFY(!p.take(base + QStringLiteral("f1:1:0")).isNull());
        shown = QImage();
        for (int i = 2; i < 40; ++i) p.put(base + QStringLiteral("f1:1:%1").arg(i), frame(), url);
        QCOMPARE(p.stats().entries, 2);
        QVERIFY(!p.take(base).isNull());
        QVERIFY(!p.take(base + QStringLiteral("f1:1:39")).isNull());
        p.put(QStringLiteral("http://a/x|274x154f1:1:39"), frame(), url);
        QVERIFY(p.take(base + QStringLiteral("f1:1:39")).isNull());
        QVERIFY(!p.take(base).isNull());
    }
    void greyIsItsOwnFrame() {
        QTemporaryDir dir;
        const QString path = dir.filePath(QStringLiteral("red.png"));
        QVERIFY(frame().save(path));
        const QString url = QUrl::fromLocalFile(path).toString();
        ThumbImageProvider p(dir.path());
        auto load = [&](const QString& id) {
            QQuickImageResponse* r = p.requestImageResponse(id, QSize(50, 0));
            QSignalSpy done(r, &QQuickImageResponse::finished);
            const bool ok = done.wait(5000);
            r->deleteLater();
            return ok && r->errorString().isEmpty();
        };
        QVERIFY(load(QStringLiteral("grey:") + url));
        const QImage grey = p.take(url + QStringLiteral("|50x0g"));
        QCOMPARE(grey.format(), QImage::Format_Grayscale8);
        const QColor g = grey.pixelColor(5, 5);
        QVERIFY(g.red() == g.green() && g.green() == g.blue() && g.red() > 0 && g.red() < 255);
        QVERIFY(load(url));
        QCOMPARE(p.take(url + QStringLiteral("|50x0")).pixelColor(5, 5), QColor(Qt::red));
        QCOMPARE(p.stats().entries, 2);
        const qint64 hits = p.stats().hits;
        QVERIFY(load(QStringLiteral("grey:") + url));
        QCOMPARE(p.stats().hits, hits + 1);
    }
    void bothSidesAreCovered() {
        QTemporaryDir dir;
        const QString path = dir.filePath(QStringLiteral("wide.png"));
        QImage wide(320, 180, QImage::Format_RGB32); wide.fill(Qt::red);
        QVERIFY(wide.save(path));
        const QString url = QUrl::fromLocalFile(path).toString();
        ThumbImageProvider p(dir.path());
        QQuickImageResponse* r = p.requestImageResponse(url, QSize(100, 100));
        QSignalSpy done(r, &QQuickImageResponse::finished);
        QVERIFY(done.wait(5000));
        r->deleteLater();
        const QImage got = p.take(url + QStringLiteral("|100x100"));
        QCOMPARE(got.height(), 100);
        QVERIFY2(got.width() >= 177 && got.width() <= 178, qPrintable(QString::number(got.width())));
    }
    void tintIsItsOwnFrame() {
        QTemporaryDir dir;
        const QString path = dir.filePath(QStringLiteral("ramp.png"));
        QImage ramp(256, 4, QImage::Format_RGB32);
        for (int x = 0; x < 256; ++x) for (int y = 0; y < 4; ++y) ramp.setPixel(x, y, qRgb(x, x, x));
        QVERIFY(ramp.save(path));
        const QString url = QUrl::fromLocalFile(path).toString();
        ThumbImageProvider p(dir.path());
        auto load = [&](const QString& id) {
            QQuickImageResponse* r = p.requestImageResponse(id, QSize(0, 0));
            QSignalSpy done(r, &QQuickImageResponse::finished);
            const bool ok = done.wait(5000);
            r->deleteLater();
            return ok && r->errorString().isEmpty();
        };
        QVERIFY(load(QStringLiteral("tint:102030-f0e0d0:") + url));
        const QImage t = p.take(url + QStringLiteral("|0x0t102030f0e0d0"));
        QVERIFY(!t.isNull());
        QCOMPARE(t.pixelColor(0, 1), QColor(QStringLiteral("#102030")));
        QCOMPARE(t.pixelColor(255, 1), QColor(QStringLiteral("#f0e0d0")));
        QVERIFY(load(QStringLiteral("tint:000000-ffffff:") + url));
        QCOMPARE(p.stats().entries, 2);
        QVERIFY(!load(QStringLiteral("tint:zz:") + url));
    }
    void tintCost() {
        QImage src(360, 270, QImage::Format_RGB32);
        for (int y = 0; y < src.height(); ++y) for (int x = 0; x < src.width(); ++x) src.setPixel(x, y, qRgb(x % 256, y % 256, (x + y) % 256));
        QElapsedTimer t;
        t.start();
        for (int i = 0; i < 200; ++i) (void)src.convertToFormat(QImage::Format_Grayscale8);
        const double grey = t.nsecsElapsed() / 200.0 / 1000.0;
        t.restart();
        for (int i = 0; i < 200; ++i) (void)ThumbImageProvider::tint(src, qRgb(16, 32, 48), qRgb(240, 224, 208));
        const double tint = t.nsecsElapsed() / 200.0 / 1000.0;
        qInfo("360x270 frame: grey %.1f us, tint %.1f us", grey, tint);
    }
    void cardFrameServesRowWithoutIo() {
        QTemporaryDir dir;
        const QString missingUrl = QUrl::fromLocalFile(dir.filePath(QStringLiteral("deleted-card.png"))).toString();
        ThumbImageProvider p(dir.path());
        QImage card(360, 202, QImage::Format_RGB32);
        card.fill(QColor(0x20, 0x80, 0xc0));
        p.put(missingUrl + QStringLiteral("|360x0"), card);

        QQuickImageResponse* r = p.requestImageResponse(missingUrl, QSize(180, 0));
        QSignalSpy done(r, &QQuickImageResponse::finished);
        QVERIFY(done.wait(1000));
        QVERIFY2(r->errorString().isEmpty(), qPrintable(r->errorString()));
        r->deleteLater();

        const auto st = p.stats();
        QCOMPARE(st.hits, qint64(1));
        QCOMPARE(st.misses, qint64(0));
        const QImage row = p.take(missingUrl + QStringLiteral("|180x0"));
        QCOMPARE(row.size(), QSize(180, 101));
        QCOMPARE(row.pixelColor(10, 10), QColor(0x20, 0x80, 0xc0));
        QCOMPARE(p.take(missingUrl + QStringLiteral("|360x0")).size(), QSize(360, 202));
    }
    void smallerFrameDoesNotServeLargerOrUnconstrained() {
        QTemporaryDir dir;
        const QString missingUrl = QUrl::fromLocalFile(dir.filePath(QStringLiteral("deleted-row.png"))).toString();
        ThumbImageProvider p(dir.path());
        QImage row(180, 101, QImage::Format_RGB32);
        row.fill(Qt::green);
        p.put(missingUrl + QStringLiteral("|180x0"), row);

        auto tryLoad = [&](const QSize& req) {
            QQuickImageResponse* r = p.requestImageResponse(missingUrl, req);
            QSignalSpy done(r, &QQuickImageResponse::finished);
            const bool finished = done.wait(1000);
            const bool ok = finished && r->errorString().isEmpty();
            r->deleteLater();
            return ok;
        };
        QVERIFY(!tryLoad(QSize(360, 0)));
        QVERIFY(!tryLoad(QSize(-1, -1)));
        QVERIFY(!tryLoad(QSize(0, 0)));
        QCOMPARE(p.stats().hits, qint64(0));
        QCOMPARE(p.stats().misses, qint64(3));
    }
    void unconstrainedAndTinyFramesServeSmallerRequests() {
        QTemporaryDir dir;
        const QString fullUrl = QUrl::fromLocalFile(dir.filePath(QStringLiteral("deleted-full.png"))).toString();
        ThumbImageProvider p(dir.path());
        QImage full(320, 180, QImage::Format_RGB32);
        full.fill(Qt::blue);
        p.put(fullUrl + QStringLiteral("|0x0"), full);

        auto load = [&](const QString& id, const QSize& req) {
            QQuickImageResponse* r = p.requestImageResponse(id, req);
            QSignalSpy done(r, &QQuickImageResponse::finished);
            const bool ok = done.wait(1000) && r->errorString().isEmpty();
            r->deleteLater();
            return ok;
        };
        QVERIFY(load(fullUrl, QSize(-1, -1)));
        QCOMPARE(p.take(fullUrl + QStringLiteral("|-1x-1")).size(), QSize(320, 180));
        QVERIFY(load(fullUrl, QSize(160, 0)));
        QCOMPARE(p.take(fullUrl + QStringLiteral("|160x0")).size(), QSize(160, 90));
        QVERIFY(load(fullUrl, QSize(0, 90)));
        QCOMPARE(p.take(fullUrl + QStringLiteral("|0x90")).size(), QSize(160, 90));
        QVERIFY(load(fullUrl, QSize(100, 100)));
        const QImage cover = p.take(fullUrl + QStringLiteral("|100x100"));
        QCOMPARE(cover.height(), 100);
        QVERIFY(cover.width() >= 177 && cover.width() <= 178);

        const QString tinyUrl = QUrl::fromLocalFile(dir.filePath(QStringLiteral("deleted-tiny.png"))).toString();
        QImage tiny(120, 90, QImage::Format_RGB32);
        tiny.fill(Qt::yellow);
        p.put(tinyUrl + QStringLiteral("|360x0"), tiny);
        QVERIFY(load(tinyUrl, QSize(180, 0)));
        QCOMPARE(p.take(tinyUrl + QStringLiteral("|180x0")).size(), QSize(120, 90));
    }
    void crossSizeRespectsToneAndPixelFilters() {
        QTemporaryDir dir;
        const QString missingUrl = QUrl::fromLocalFile(dir.filePath(QStringLiteral("deleted-tone.png"))).toString();
        ThumbImageProvider p(dir.path());
        QImage card(360, 202, QImage::Format_RGB32);
        card.fill(Qt::magenta);
        p.put(missingUrl + QStringLiteral("|360x0"), card);

        auto tryLoad = [&](const QString& id, const QSize& req) {
            QQuickImageResponse* r = p.requestImageResponse(id, req);
            QSignalSpy done(r, &QQuickImageResponse::finished);
            const bool ok = done.wait(1000) && r->errorString().isEmpty();
            r->deleteLater();
            return ok;
        };
        QVERIFY(!tryLoad(QStringLiteral("grey:") + missingUrl, QSize(180, 0)));
        QVERIFY(!tryLoad(QStringLiteral("mf/5:1:0:0:0:0:0:0:0:0/") + missingUrl, QSize(180, 0)));

        const QString greyCode = QStringLiteral("5:1:0:0:0:0:0:0:0:0");
        p.put(missingUrl + QStringLiteral("|360x0f") + greyCode, card, missingUrl);
        QVERIFY(tryLoad(QStringLiteral("mf/") + greyCode + QLatin1Char('/') + missingUrl, QSize(180, 0)));
        QCOMPARE(p.take(missingUrl + QStringLiteral("|180x0f") + greyCode).size(), QSize(180, 101));
        QCOMPARE(p.take(missingUrl + QStringLiteral("|360x0f") + greyCode).size(), QSize(360, 202));

        for (const QString& code : {QStringLiteral("1:1:8:0:0:0:0:0:0:0"),
                                    QStringLiteral("10:1:4:0:0:0:0:0:0:0"),
                                    QStringLiteral("11:1:2:0:0:0:0:0:0:0")}) {
            p.put(missingUrl + QStringLiteral("|360x0f") + code, card);
            QVERIFY2(!tryLoad(QStringLiteral("mf/") + code + QLatin1Char('/') + missingUrl, QSize(180, 0)),
                     qPrintable(code));
        }
    }
};
QTEST_GUILESS_MAIN(TstThumbDrop)
#include "tst_thumbdrop.moc"
