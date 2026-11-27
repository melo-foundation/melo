// The thumbnail cache gives back what only it holds: never a frame an Image still shows,
// and the library's own up to its cap, the most recently shown first.
#include <QtTest>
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
};
QTEST_GUILESS_MAIN(TstThumbDrop)
#include "tst_thumbdrop.moc"
