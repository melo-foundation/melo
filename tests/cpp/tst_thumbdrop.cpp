// The thumbnail cache gives back what only it holds: never a frame an Image still shows,
// and the library's own up to its cap, the most recently shown first.
#include <QtTest>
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
};
QTEST_GUILESS_MAIN(TstThumbDrop)
#include "tst_thumbdrop.moc"
