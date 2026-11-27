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
};
QTEST_GUILESS_MAIN(TstThumbDrop)
#include "tst_thumbdrop.moc"
