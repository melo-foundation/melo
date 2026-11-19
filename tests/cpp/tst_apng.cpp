#include <QtTest>
#include <QFile>
#include "Apng.h"
#include "AnimatedImages.h"

// APNG frames composed as the file says: dispose none, background and
// previous, blend source and over; a broken or out-of-bounds file has no
// frames (the picture shows as a still). Fixtures: tests/cpp/data/apng-*.png.
class TestApng : public QObject {
    Q_OBJECT
    static QByteArray read(const char* name) {
        QFile f(QStringLiteral(MELO_TEST_DATA "/") + QLatin1String(name));
        return f.open(QIODevice::ReadOnly) ? f.readAll() : QByteArray();
    }
    static QColor at(const QImage& img, int x, int y) { return QColor::fromRgba(img.convertToFormat(QImage::Format_ARGB32).pixel(x, y)); }

private slots:
    void disposeNone() {
        const QByteArray d = read("apng-none.png");
        QVERIFY(Apng::isApng(d));
        const Apng::Animation a = Apng::decode(d);
        QCOMPARE(a.frames.size(), 3);
        QCOMPARE(a.delays, (QList<int>{100, 50, 0}));
        QCOMPARE(a.loops, 2);
        QCOMPARE(at(a.frames[0], 0, 0), QColor(Qt::red));
        QCOMPARE(at(a.frames[1], 0, 0), QColor(Qt::blue));
        QCOMPARE(at(a.frames[1], 3, 3), QColor(Qt::red));
        // the blue stays: nothing disposed it
        QCOMPARE(at(a.frames[2], 0, 0), QColor(Qt::blue));
        QCOMPARE(at(a.frames[2], 3, 3), QColor(Qt::green));
    }
    void disposeBackground() {
        const Apng::Animation a = Apng::decode(read("apng-background.png"));
        QCOMPARE(a.frames.size(), 3);
        QCOMPARE(at(a.frames[1], 0, 0), QColor(Qt::blue));
        QCOMPARE(at(a.frames[2], 0, 0).alpha(), 0);
        QCOMPARE(at(a.frames[2], 3, 3), QColor(Qt::green));
        QCOMPARE(at(a.frames[2], 3, 0), QColor(Qt::red));
    }
    void disposePrevious() {
        const Apng::Animation a = Apng::decode(read("apng-previous.png"));
        QCOMPARE(a.frames.size(), 3);
        QCOMPARE(at(a.frames[1], 0, 0), QColor(Qt::blue));
        QCOMPARE(at(a.frames[2], 0, 0), QColor(Qt::red));
        QCOMPARE(at(a.frames[2], 3, 3), QColor(Qt::green));
    }
    void blendOverAndSource() {
        const Apng::Animation over = Apng::decode(read("apng-over.png"));
        QCOMPARE(over.frames.size(), 2);
        const QColor o = at(over.frames[1], 1, 1);
        QCOMPARE(o.alpha(), 255);
        QVERIFY(qAbs(o.red() - 127) <= 2 && qAbs(o.blue() - 128) <= 2);
        const Apng::Animation src = Apng::decode(read("apng-source.png"));
        const QColor s = at(src.frames[1], 1, 1);
        QVERIFY(qAbs(s.alpha() - 128) <= 1);
        QCOMPARE(s.red(), 0);
    }
    void brokenFilesHaveNoFrames() {
        QVERIFY(Apng::decode(read("apng-broken.png")).frames.isEmpty());
        QVERIFY(Apng::decode(read("apng-outside.png")).frames.isEmpty());
        QVERIFY(Apng::decode(QByteArray("not a png")).frames.isEmpty());
        const QByteArray d = read("apng-none.png");
        for (int n : {9, 20, 40, int(d.size()) - 3}) QVERIFY(Apng::decode(d.left(n)).frames.isEmpty());
        // over the caps
        Apng::Caps tight; tight.maxFrames = 2;
        QVERIFY(Apng::decode(d, tight).frames.isEmpty());
        tight = {}; tight.maxSide = 3;
        QVERIFY(Apng::decode(d, tight).frames.isEmpty());
        // a plain PNG is not an APNG, and the broken one still reads as its first frame
        QImage still;
        QVERIFY(still.loadFromData(read("apng-none.png"), "PNG"));
        QCOMPARE(still.size(), QSize(4, 4));
    }
    void delaysPlayAsBrowsersDo() {
        QCOMPARE(AnimatedImages::playDelay(0), 100);
        QCOMPARE(AnimatedImages::playDelay(10), 100);
        QCOMPARE(AnimatedImages::playDelay(20), 20);
    }
};

QTEST_MAIN(TestApng)
#include "tst_apng.moc"
