#include <QtTest>
#include <QCryptographicHash>
#include <QImage>
#include <QTemporaryDir>
#include <QUrl>
#include "PictureBake.h"
#include "ThemeAssets.h"
#include "ThemeFormat.h"

using ThemeFormat::Shift;

// Pictures under the All colours shift: baked copies in the cache, each pixel
// the colour shiftColour gives, the theme's own files untouched.
class TestPictureBake : public QObject {
    Q_OBJECT

    QTemporaryDir dir_;
    QString root() const { return dir_.path() + "/cache"; }
    QString source(const QString& name, int w, int h, quint32 seed) const {
        QImage im(w, h, QImage::Format_ARGB32);
        QRandomGenerator g(seed);
        for (int y = 0; y < h; ++y)
            for (int x = 0; x < w; ++x) im.setPixel(x, y, g.generate() | (x % 3 == 0 ? 0xff000000u : 0u));
        const QString p = dir_.path() + "/src/" + name;
        QDir().mkpath(dir_.path() + "/src");
        im.save(p, "PNG");
        return p;
    }
    static QByteArray sum(const QString& path) {
        QFile f(path);
        f.open(QIODevice::ReadOnly);
        return QCryptographicHash::hash(f.readAll(), QCryptographicHash::Sha1);
    }
    static QImage load(const QString& urlOrPath) {
        const QString p = urlOrPath.startsWith("file:") ? QUrl(urlOrPath).toLocalFile() : urlOrPath;
        return QImage(p).convertToFormat(QImage::Format_ARGB32);
    }

private slots:
    void initTestCase() { QVERIFY(dir_.isValid()); }

    void aPixelIsTheShiftedColour_data() {
        QTest::addColumn<double>("l");
        QTest::addColumn<double>("c");
        QTest::addColumn<double>("h");
        QTest::addColumn<bool>("set");
        QTest::newRow("hue") << 0.0 << 1.0 << 120.0 << false;
        QTest::newRow("all three") << 0.08 << 1.6 << -45.0 << false;
        QTest::newRow("set") << -0.05 << 0.7 << 200.0 << true;
    }
    void aPixelIsTheShiftedColour() {
        QFETCH(double, l); QFETCH(double, c); QFETCH(double, h); QFETCH(bool, set);
        const Shift s{l, c, h, set};
        QRandomGenerator g(7);
        for (int i = 0; i < 2000; ++i) {
            const QRgb p = g.generate() | 0xff000000u;
            const QString want = ThemeFormat::toHex(ThemeFormat::shiftColour(
                ThemeFormat::parseHex(QColor::fromRgb(p).name()), s));
            QCOMPARE(QColor::fromRgb(PictureBake::shiftPixel(p, s)).name(), want.toLower());
        }
    }

    void aBakedPictureIsEveryPixelShiftedAndTheSourceStays() {
        const QString one = source("face.png", 37, 23, 1);
        const QString two = source("face@2x.png", 74, 46, 2);
        const QByteArray s1 = sum(one), s2 = sum(two);
        const Shift s{0.02, 1.3, 75, false};
        const QString src = QUrl::fromLocalFile(one).toString();
        QVERIFY(PictureBake::bakedUrl(root(), src, s).isEmpty());
        QVERIFY(PictureBake::bake(root(), src, s));
        const QString url = PictureBake::bakedUrl(root(), src, s);
        QVERIFY(!url.isEmpty() && url != src);
        for (const auto& [from, to] : {std::pair{one, url}, std::pair{two, ThemeAssets::variant2x(url)}}) {
            const QImage a = load(from), b = load(to);
            QCOMPARE(b.size(), a.size());
            for (int y = 0; y < a.height(); ++y)
                for (int x = 0; x < a.width(); ++x) {
                    const QRgb p = a.pixel(x, y);
                    if (!qAlpha(p)) continue;
                    QCOMPARE(b.pixel(x, y), PictureBake::shiftPixel(p, s));
                }
        }
        QCOMPARE(sum(one), s1);
        QCOMPARE(sum(two), s2);
        // no shift is the picture itself
        QCOMPARE(PictureBake::bakedUrl(root(), src, Shift{}), src);
    }

    void anSvgStaysAsItIs() {
        const QString p = dir_.path() + "/src/mark.svg";
        QFile f(p);
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write("<svg xmlns='http://www.w3.org/2000/svg' width='4' height='4'><rect width='4' height='4' fill='red'/></svg>");
        f.close();
        const QString src = QUrl::fromLocalFile(p).toString();
        QVERIFY(PictureBake::bake(root(), src, Shift{0, 1, 90, false}));
        QCOMPARE(PictureBake::bakedUrl(root(), src, Shift{0, 1, 90, false}), src);
    }

    void clearingTheShiftShowsTheOriginals() {
        PictureBaker b(root());
        const QString src = QUrl::fromLocalFile(source("clear.png", 8, 8, 3)).toString();
        QVERIFY(!b.want({src}, Shift{0, 1, 30, false}));
        b.waitForIdle();
        QVERIFY(b.shown().value(src) != src && !b.shown().value(src).isEmpty());
        QVERIFY(b.want({src}, Shift{}));
        QVERIFY(b.shown().isEmpty());
        // a value baked before comes back at once
        QVERIFY(b.want({src}, Shift{0, 1, 30, false}));
        QVERIFY(!b.shown().isEmpty());
    }

    void aStaleBakeNeverReplacesANewerOne() {
        PictureBaker b(root());
        const QString big = QUrl::fromLocalFile(source("big.png", 900, 900, 4)).toString();
        const Shift later{0, 1, 140, false};
        QVERIFY(PictureBake::bake(root(), big, later));
        QSignalSpy moved(&b, &PictureBaker::shownChanged);
        QVERIFY(!b.want({big}, Shift{0, 1, 10, false}));   // bakes
        QVERIFY(b.busy());
        QVERIFY(b.want({big}, later));                      // already baked: shown now
        const QHash<QString, QString> now = b.shown();
        b.waitForIdle();
        QCOMPARE(b.shown(), now);
        QCOMPARE(moved.count(), 0);
        // coalesced: of three asked while one bakes, only the last is shown
        QVERIFY(!b.want({big}, Shift{0, 1, 20, false}));
        QVERIFY(!b.want({big}, Shift{0, 1, 30, false}));
        QVERIFY(!b.want({big}, Shift{0, 1, 40, false}));
        b.waitForIdle();
        QCOMPARE(b.shown().value(big), PictureBake::bakedUrl(root(), big, Shift{0, 1, 40, false}));
        QVERIFY(PictureBake::bakedUrl(root(), big, Shift{0, 1, 30, false}).isEmpty());
    }

    // A picture following a colour: only pixels near `from` move, the edge of
    // the range part-way (Photoshop's Replace Color, Fuzziness as a falloff)
    void onlyPixelsNearTheColourMove() {
        using namespace ThemeFormat;
        const PictureMove m{parseHex("#ff9a30"), parseHex("#30b060"), kPictureRange};
        const auto px = [&](const char* hex) { return moveColour(parseHex(hex), m); };
        const auto hueOf = [](const Rgb& c) { return lchOf(c).h; };
        const auto turn = [](double a, double b) { double d = b - a; while (d > 180) d -= 360; while (d <= -180) d += 360; return d; };
        const double full = turn(hueOf(m.from), hueOf(m.to));
        // the colour itself lands on the new colour
        QVERIFY(deltaE(px("#ff9a30"), m.to) < 0.01);
        // the LED's core and halo move whole: they keep their offset from it
        for (const char* near : {"#ffc070", "#ff7a10"}) {
            QVERIFY(deltaE(parseHex(near), m.from) < 0.15);
            QVERIFY2(std::abs(turn(hueOf(parseHex(near)), hueOf(px(near))) - full) < 3, near);
        }
        // far: the same colour
        for (const char* far : {"#2050ff", "#000000", "#0b0b0c"}) {
            QCOMPARE(toHex(px(far)), toHex(parseHex(far)));
        }
        // between half the range and the range (0.27 off it): part of the way
        const Rgb mid = parseHex("#3a2008");
        const double went = turn(hueOf(mid), hueOf(px("#3a2008")));
        QVERIFY2(went / full > 0.1 && went / full < 0.9, qPrintable(QString::number(went / full)));
        // no move where the layer's colour is still `from`
        QVERIFY((PictureMove{parseHex("#ff9a30"), parseHex("#ff9a30"), kPictureRange}).none());
    }

    void aGreyModifiableColourMovesTheGreysNearIt() {
        using namespace ThemeFormat;
        const PictureMove m{parseHex("#808080"), parseHex("#b08050"), 0.2};
        QVERIFY(deltaE(moveColour(parseHex("#808080"), m), m.to) < 0.01);
        // a lighter grey near it takes the same step
        const Rgb g = moveColour(parseHex("#8c8c8c"), m);
        QVERIFY(lchOf(g).C > 0.05);
        QVERIFY(lchOf(g).L > lchOf(m.to).L);
        // a colour and a far grey stay
        for (const char* far : {"#ff0000", "#000000", "#2050ff"})
            QCOMPARE(toHex(moveColour(parseHex(far), m)), toHex(parseHex(far)));
    }

    void aMoveBakesBeforeTheShift() {
        using namespace ThemeFormat;
        const PictureMove m{parseHex("#ff9a30"), parseHex("#30b060"), kPictureRange};
        const Shift s{0.03, 0.8, 40, false};
        const PictureBake::Recipe r(m, s);
        QRandomGenerator g(11);
        for (int i = 0; i < 500; ++i) {
            const QRgb p = g.generate() | 0xff000000u;
            const QString want = toHex(shiftColour(moveColour(parseHex(QColor::fromRgb(p).name()), m), s));
            QCOMPARE(QColor::fromRgb(PictureBake::recolourPixel(p, r)).name(), want.toLower());
        }
        // one picture, two moves: two copies, the shift-only one apart
        const QString src = QUrl::fromLocalFile(source("led.png", 16, 16, 9)).toString();
        const PictureMove other{parseHex("#ff9a30"), parseHex("#3060ff"), kPictureRange};
        PictureBaker b(root());
        QVERIFY(!b.want(QList<PictureBake::Pic>{{src, m}, {src, other}, {src, {}}}, s));
        b.waitForIdle();
        const QString a = b.shown().value(PictureBake::showKey(src, m)), c = b.shown().value(PictureBake::showKey(src, other));
        const QString plain = b.shown().value(src);
        QVERIFY(!a.isEmpty() && !c.isEmpty() && !plain.isEmpty());
        QVERIFY(a != c && a != plain && c != plain);
        // with no shift, a move alone still bakes; no move and no shift is the picture
        QVERIFY(!b.want(QList<PictureBake::Pic>{{src, m}, {src, {}}}, Shift{}));
        b.waitForIdle();
        QVERIFY(!b.shown().value(PictureBake::showKey(src, m)).isEmpty());
        QVERIFY(!b.shown().contains(src));
    }

    void theCacheKeepsToItsBudget() {
        const QString src = QUrl::fromLocalFile(source("budget.png", 64, 64, 5)).toString();
        for (int h = 1; h <= 6; ++h) QVERIFY(PictureBake::bake(root(), src, Shift{0, 1, double(h * 50), false}));
        PictureBake::prune(root(), 1);
        QCOMPARE(QDir(root()).entryList(QDir::Dirs | QDir::NoDotAndDotDot).size(), 0);
    }
};

QTEST_MAIN(TestPictureBake)
#include "tst_picturebake.moc"
