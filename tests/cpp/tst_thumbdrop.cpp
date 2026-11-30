// The thumbnail cache gives back what only it holds: never a frame an Image still shows,
// and the library's own up to its cap, the most recently shown first.
#include <QtTest>
#include <QElapsedTimer>
#include <QQuickImageResponse>
#include "ThumbImageProvider.h"

class TstThumbDrop : public QObject {
    Q_OBJECT
    static QImage frame() { QImage i(100, 100, QImage::Format_ARGB32); i.fill(Qt::red); return i; }   // 40,000 bytes
private slots:
    void dropsOnlyWhatNothingShows() {
        ThumbImageProvider p(QDir::tempPath());
        p.put(QStringLiteral("http://a/feed1|360x0"), frame());
        p.put(QStringLiteral("http://a/feed2|360x0"), frame());
        QImage shown = p.take(QStringLiteral("http://a/feed2|360x0"));   // an Image holds it
        QVERIFY(!shown.isNull());
        const qint64 freed = p.dropUnused({}, 0);
        QCOMPARE(freed, qint64(40000));
        QVERIFY(p.take(QStringLiteral("http://a/feed1|360x0")).isNull());
        QVERIFY(!p.take(QStringLiteral("http://a/feed2|360x0")).isNull());
    }
    void keepsTheLibrarysUpToItsCap() {
        ThumbImageProvider p(QDir::tempPath());
        for (int i = 0; i < 4; ++i) p.put(QStringLiteral("http://lib/%1|360x0").arg(i), frame());
        // most recently put first: 3, 2, 1, 0; room for two
        p.dropUnused({QStringLiteral("http://lib/0"), QStringLiteral("http://lib/1"),
                      QStringLiteral("http://lib/2"), QStringLiteral("http://lib/3")}, 80000);
        QVERIFY(!p.take(QStringLiteral("http://lib/3|360x0")).isNull());
        QVERIFY(!p.take(QStringLiteral("http://lib/2|360x0")).isNull());
        QVERIFY(p.take(QStringLiteral("http://lib/1|360x0")).isNull());
        QVERIFY(p.take(QStringLiteral("http://lib/0|360x0")).isNull());
        QCOMPARE(p.stats().entries, 2);
    }
    // a frame under one media filter supersedes the same picture under another, unless shown
    void aNewFilterSupersedesTheLast() {
        ThumbImageProvider p(QDir::tempPath());
        const QString base = QStringLiteral("http://a/x|360x0");
        p.put(base, frame());
        const QString url = QStringLiteral("http://a/x");
        p.put(base + QStringLiteral("f1:1:0"), frame(), url);
        QImage shown = p.take(base + QStringLiteral("f1:1:0"));
        p.put(base + QStringLiteral("f1:1:1"), frame(), url);
        QVERIFY(!p.take(base + QStringLiteral("f1:1:0")).isNull());   // an Image holds it
        shown = QImage();
        for (int i = 2; i < 40; ++i) p.put(base + QStringLiteral("f1:1:%1").arg(i), frame(), url);
        QCOMPARE(p.stats().entries, 2);   // the unfiltered frame and the last
        QVERIFY(!p.take(base).isNull());
        QVERIFY(!p.take(base + QStringLiteral("f1:1:39")).isNull());
        // the same picture filtered at another size supersedes it too
        p.put(QStringLiteral("http://a/x|274x154f1:1:39"), frame(), url);
        QVERIFY(p.take(base + QStringLiteral("f1:1:39")).isNull());
        QVERIFY(!p.take(base).isNull());
    }
    // "grey:" before the url decodes the frame in greyscale, cached apart from the colour one
    void greyIsItsOwnFrame() {
        QTemporaryDir dir;
        const QString path = dir.filePath(QStringLiteral("red.png"));
        QVERIFY(frame().save(path));
        const QString url = QUrl::fromLocalFile(path).toString();
        ThumbImageProvider p(dir.path());
        // the decoded frame, read back from the cache: a texture needs a GUI application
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
    // both sides asked: the frame covers them, as the Image's crop does, so its pixels are the screen's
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
    // "tint:RRGGBB-RRGGBB:" maps the frame's lightness between two colours; each pair is its own entry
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
        // a malformed pair reads as the url itself
        QVERIFY(!load(QStringLiteral("tint:zz:") + url));
    }
    // the tint pass over a 360 px frame, against the grey one it extends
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
    // A thumbnail already cached for a card (360x0) satisfies a smaller playbar/row request (180x0)
    // in memory with zero network or disk I/O.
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
        // The original card frame stays cached alongside the derived row frame.
        QCOMPARE(p.take(missingUrl + QStringLiteral("|360x0")).size(), QSize(360, 202));
    }
    // A smaller cached row frame must never be upscaled to satisfy a larger card or full-res request.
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
    // An unconstrained cached frame (0x0 / -1x-1) serves unconstrained, single-axis, and cover requests,
    // and a tiny source cached at card size serves a smaller row request without upscaling.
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

        // Tiny source (120x90) cached at card width (360x0) satisfies a row request (180x0) without upscaling.
        const QString tinyUrl = QUrl::fromLocalFile(dir.filePath(QStringLiteral("deleted-tiny.png"))).toString();
        QImage tiny(120, 90, QImage::Format_RGB32);
        tiny.fill(Qt::yellow);
        p.put(tinyUrl + QStringLiteral("|360x0"), tiny);
        QVERIFY(load(tinyUrl, QSize(180, 0)));
        QCOMPARE(p.take(tinyUrl + QStringLiteral("|180x0")).size(), QSize(120, 90));
    }
    // Cross-size reuse respects tone separation and skips pixel-counting filters (pixelate, dither, scanlines).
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
        // Unfiltered cache must not satisfy a toned/filtered request.
        QVERIFY(!tryLoad(QStringLiteral("grey:") + missingUrl, QSize(180, 0)));
        QVERIFY(!tryLoad(QStringLiteral("mf/5:1:0:0:0:0:0:0:0:0/") + missingUrl, QSize(180, 0)));

        // Non-pixel media filter (greyscale = 5) at 360x0 serves 180x0 and keeps the 360x0 frame.
        const QString greyCode = QStringLiteral("5:1:0:0:0:0:0:0:0:0");
        p.put(missingUrl + QStringLiteral("|360x0f") + greyCode, card, missingUrl);
        QVERIFY(tryLoad(QStringLiteral("mf/") + greyCode + QLatin1Char('/') + missingUrl, QSize(180, 0)));
        QCOMPARE(p.take(missingUrl + QStringLiteral("|180x0f") + greyCode).size(), QSize(180, 101));
        QCOMPARE(p.take(missingUrl + QStringLiteral("|360x0f") + greyCode).size(), QSize(360, 202));

        // Pixel-counting filters (pixelate=1, dither=10, scanlines=11) must not rescale across sizes.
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
