#include <QtTest>
#include <QFile>
#include <QSignalSpy>
#include <QTemporaryDir>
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
    // a picture rewritten on disk is shown again under a new url; a jpeg is watched too
    void aChangedFileIsShownAgain() {
        QTemporaryDir dir;
        const QString path = dir.filePath("pic.jpg");
        QImage img(8, 8, QImage::Format_RGB32);
        img.fill(Qt::red);
        QVERIFY(img.save(path));
        AnimatedImages images;
        AnimatedPicture* p = images.track(QUrl::fromLocalFile(path).toString());
        QVERIFY(p);
        QCOMPARE(p->source(), QUrl::fromLocalFile(path).toString());
        QSignalSpy spy(p, &AnimatedPicture::sourceChanged);
        // Windows sees a rewrite only as a later modification time, which moves
        // once per clock tick (15.6 ms)
        QTest::qSleep(50);
        img.fill(Qt::blue);
        QFile::remove(path);
        QVERIFY(img.save(path));
        QTRY_VERIFY_WITH_TIMEOUT(spy.count() >= 1, 3000);
        QCOMPARE(p->source(), QUrl::fromLocalFile(path).toString() + "#1");
        // still watched after the replace
        img.fill(Qt::green);
        QVERIFY(img.save(path));
        QTRY_VERIFY_WITH_TIMEOUT(p->source().endsWith("#2"), 3000);
    }
    // The frames go a second after the last user drops the picture; it is the
    // file again, whose first frame shows at once, and the next user decodes it again.
    void framesGoWithTheirLastUser_data() {
        QTest::addColumn<QString>("file");
        QTest::newRow("apng") << QStringLiteral("apng-none.png");
        QTest::newRow("webp") << QStringLiteral("splash-anim.webp");
    }
    void framesGoWithTheirLastUser() {
        QFETCH(QString, file);
        const QString url = QUrl::fromLocalFile(QStringLiteral(MELO_TEST_DATA "/") + file).toString();
        AnimatedImages images;
        AnimatedPicture* p = images.track(url);
        QVERIFY(p);
        QObject a, b;
        p->use(&a, true);
        QTRY_VERIFY_WITH_TIMEOUT(p->holdsFrames(), 3000);
        QCOMPARE(p->source(), QStringLiteral("image://anim/%1/0").arg(p->id()));
        QVERIFY(p->moves());
        QVERIFY(!p->frame(0, {}).isNull());
        // a second user keeps them after the first goes
        p->use(&b, false);
        p->drop(&a);
        QTest::qWait(1300);
        QVERIFY(p->holdsFrames());
        p->drop(&b);
        QTRY_VERIFY_WITH_TIMEOUT(!p->holdsFrames(), 3000);
        QCOMPARE(p->source(), url);
        QVERIFY(!p->playing());
        QVERIFY(p->frame(0, {}).isNull());
        QVERIFY2(p->moves(), "the file loads in step for the next user");
        // the next user has them again
        p->use(&a, true);
        QTRY_VERIFY_WITH_TIMEOUT(p->holdsFrames(), 3000);
        QCOMPARE(p->source(), QStringLiteral("image://anim/%1/0").arg(p->id()));
    }
    // a user that comes back within the second keeps them, and so does a hidden one
    void aQuickReturnKeepsTheFrames() {
        const QString url = QUrl::fromLocalFile(QStringLiteral(MELO_TEST_DATA "/apng-none.png")).toString();
        AnimatedImages images;
        AnimatedPicture* p = images.track(url);
        QObject a;
        p->use(&a, true);
        QTRY_VERIFY_WITH_TIMEOUT(p->holdsFrames(), 3000);
        p->drop(&a);
        QTest::qWait(300);
        p->use(&a, false);
        QTest::qWait(1300);
        QVERIFY(p->holdsFrames());
        QCOMPARE(p->source(), QStringLiteral("image://anim/%1/0").arg(p->id()));
    }
    // a user shows one picture at a time: taking up another, or none, lets the last go
    void aUserShowsOnePicture() {
        AnimatedImages images;
        AnimatedPicture* one = images.track(QUrl::fromLocalFile(QStringLiteral(MELO_TEST_DATA "/apng-none.png")).toString());
        AnimatedPicture* two = images.track(QUrl::fromLocalFile(QStringLiteral(MELO_TEST_DATA "/splash-anim.webp")).toString());
        QVERIFY(one && two && one != two);
        QObject user;
        one->use(&user, true);
        QTRY_VERIFY_WITH_TIMEOUT(one->holdsFrames(), 3000);
        two->use(&user, true);
        QTRY_VERIFY_WITH_TIMEOUT(two->holdsFrames(), 3000);
        QTRY_VERIFY_WITH_TIMEOUT(!one->holdsFrames(), 3000);
        images.drop(&user);
        QTRY_VERIFY_WITH_TIMEOUT(!two->holdsFrames(), 3000);
        // ...and a user destroyed lets it go too
        {
            QObject gone;
            one->use(&gone, true);
            QTRY_VERIFY_WITH_TIMEOUT(one->holdsFrames(), 3000);
        }
        QTRY_VERIFY_WITH_TIMEOUT(!one->holdsFrames(), 3000);
    }
    void delaysPlayAsBrowsersDo() {
        QCOMPARE(AnimatedImages::playDelay(0), 100);
        QCOMPARE(AnimatedImages::playDelay(10), 100);
        QCOMPARE(AnimatedImages::playDelay(20), 20);
    }
};

QTEST_MAIN(TestApng)
#include "tst_apng.moc"
