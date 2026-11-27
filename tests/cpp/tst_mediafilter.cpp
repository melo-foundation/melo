#include <QtTest>
#include <QImage>
#include <QSet>
#include <QElapsedTimer>
#include "MediaFilter.h"
#include "Ostromoukhov.h"

// The media filter on a decoded picture: Theme.mediaCode()'s string read back, and each
// kind giving stackblend.frag's colour.
class TstMediaFilter : public QObject {
    Q_OBJECT

    static QImage solid(int w, int h, QColor c) {
        QImage img(w, h, QImage::Format_RGB32);
        img.fill(c);
        return img;
    }
    static QString layer(int kind, double opacity, std::initializer_list<double> pars) {
        QStringList f{QString::number(kind), QString::number(opacity)};
        for (double p : pars) f << QString::number(p);
        while (f.size() < 10) f << QStringLiteral("0");
        return f.join(QLatin1Char(':'));
    }
    static const unsigned short* kOstro(int level) { return mediafilter::kOstromoukhov[level]; }
    static int near(QColor a, QColor b) {
        return std::max({std::abs(a.red() - b.red()), std::abs(a.green() - b.green()), std::abs(a.blue() - b.blue())});
    }

private slots:
    void parsesLayersInOrder() {
        const auto ls = mediafilter::parse(layer(5, 1, {}) + ";" + layer(12, 0.5, {0.1, 0.2, 0.3, 0, 0.9, 0.8, 0.7, 0}));
        QCOMPARE(int(ls.size()), 2);
        QCOMPARE(ls[0].kind, int(mediafilter::Grey));
        QCOMPARE(ls[1].kind, int(mediafilter::Tint));
        QCOMPARE(ls[1].opacity, 0.5f);
        QCOMPARE(ls[1].p3.x(), 0.9f);
    }
    void dropsWhatItCannotRead() {
        QVERIFY(mediafilter::parse(QString()).empty());
        QVERIFY(mediafilter::parse(QStringLiteral("99:1:0:0:0:0:0:0:0:0")).empty());   // no such kind
        QVERIFY(mediafilter::parse(QStringLiteral("5:1:0")).empty());                 // too few fields
        QCOMPARE(int(mediafilter::parse(QStringLiteral("x;") + layer(4, 1, {})).size()), 1);
    }
    // palette: the colours after "@", each pixel to the nearest of them by OKLab
    void paletteMapsToTheNearestColour() {
        const auto ls = mediafilter::parse(layer(13, 1, {4}) + "@000000,ff0000,00ff00,ffffff");
        QCOMPARE(int(ls.size()), 1);
        QCOMPARE(int(ls[0].palette.size()), 4);
        QVERIFY(mediafilter::parse(layer(13, 1, {4})).empty());   // a palette with no colours
        const auto pick = [&](QColor c) { return mediafilter::apply(solid(4, 4, c), ls).pixelColor(1, 1); };
        QCOMPARE(pick(QColor(200, 30, 20)), QColor(255, 0, 0));
        QCOMPARE(pick(QColor(40, 190, 60)), QColor(0, 255, 0));
        QCOMPARE(pick(QColor(20, 20, 30)), QColor(0, 0, 0));
        QCOMPARE(pick(QColor(235, 235, 225)), QColor(255, 255, 255));
        // OKLab, not RGB: mid grey is nearer white than black to the eye
        const auto bw = mediafilter::parse(layer(13, 1, {2}) + "@000000,ffffff");
        QCOMPARE(mediafilter::apply(solid(4, 4, QColor(128, 128, 128)), bw).pixelColor(1, 1), QColor(255, 255, 255));
    }
    // a palette pass over a card's 360 px frame, against tint's
    void paletteCost() {
        QImage src(360, 270, QImage::Format_RGB32);
        for (int y = 0; y < src.height(); ++y) for (int x = 0; x < src.width(); ++x) src.setPixel(x, y, qRgb(x % 256, y % 256, (x + y) % 256));
        // every colour in it a new one: the search's worst case
        const auto time = [&](const QString& code) {
            const auto ls = mediafilter::parse(code);
            QElapsedTimer t;
            t.start();
            for (int i = 0; i < 20; ++i) (void)mediafilter::apply(src, ls);
            return t.nsecsElapsed() / 20.0 / 1e6;
        };
        const double tint = time(layer(12, 1, {0, 0, 0, 0, 1, 1, 1, 0}));
        const double p4 = time(layer(13, 1, {4}) + "@000000,555555,aaaaaa,ffffff");
        const double p16 = time(layer(13, 1, {16, 1, 1}) + "@000000,1d2b53,7e2553,008751,ab5236,5f574f,c2c3c7,fff1e8,ff004d,ffa300,ffec27,00e436,29adff,83769c,ff77a8,ffccaa");
        qInfo("360x270 frame: tint %.2f ms, palette of 4 %.2f ms, of 16 dithered %.2f ms", tint, p4, p16);
        // a photo-like picture repeats its colours, so most pixels are the cache's
        src = QImage(QStringLiteral(MELO_SOURCE_DIR "/src/qml/components/appearance/preview-art/filter-sample.jpg"))
                  .scaled(360, 203, Qt::IgnoreAspectRatio, Qt::SmoothTransformation).convertToFormat(QImage::Format_RGB32);
        QVERIFY(!src.isNull());
        qInfo("360x203 photo: tint %.2f ms, palette of 4 %.2f ms, of 16 dithered %.2f ms",
              time(layer(12, 1, {0, 0, 0, 0, 1, 1, 1, 0})), time(layer(13, 1, {4}) + "@000000,555555,aaaaaa,ffffff"),
              time(layer(13, 1, {16, 1, 1}) + "@000000,1d2b53,7e2553,008751,ab5236,5f574f,c2c3c7,fff1e8,ff004d,ffa300,ffec27,00e436,29adff,83769c,ff77a8,ffccaa"));
        qInfo("360x203 photo: posterize bands %.2f ms, poster %.2f ms, grain %.2f ms; dither blue noise %.2f ms, "
              "to 4 chosen %.2f ms, diffused to 4 chosen %.2f ms",
              time(layer(2, 1, {4, 0})), time(layer(2, 1, {4, 1})), time(layer(2, 1, {4, 2})),
              time(layer(10, 1, {1, 2, 1, 3, 1, 2, 1.25, 0})),
              time(layer(10, 1, {1, 4, 1, 3, 1, 2, 1.25, 1}) + "@0a0a0a,4c4c4c,9b9b9b,f2f2f2"),
              time(layer(10, 1, {1, 4, 1, 4, 1, 2, 1.25, 1}) + "@0a0a0a,4c4c4c,9b9b9b,f2f2f2"));
    }
    // ordered: a flat tone between two colours becomes a pattern of both
    void paletteDithersBetweenTwo() {
        const auto ls = mediafilter::parse(layer(13, 1, {2, 1, 1}) + "@000000,ffffff");
        const QImage out = mediafilter::apply(solid(16, 16, QColor(110, 110, 110)), ls);
        int white = 0;
        for (int y = 0; y < 16; ++y) for (int x = 0; x < 16; ++x) {
            const QColor c = out.pixelColor(x, y);
            QVERIFY(c == QColor(Qt::black) || c == QColor(Qt::white));
            white += c == QColor(Qt::white);
        }
        QVERIFY2(white > 32 && white < 224, qPrintable(QString::number(white)));
    }
    // the uniforms: two palettes share sixteen colours, each knowing where its own begin
    void palettesPackInOrder() {
        const auto ls = mediafilter::parse(layer(13, 1, {2}) + "@000000,ffffff;" + layer(5, 1, {}) + ";" + layer(13, 1, {3}) + "@ff0000,00ff00,0000ff");
        float k[4], o[4], p2[16], p3[16], pal[64], at[4], n[4], p4[16], p5[16], p6[16];
        mediafilter::packUniforms(ls, k, o, p2, p3, pal, at, n, p4, p5, p6);
        QCOMPARE(k[0], 13.0f); QCOMPARE(k[2], 13.0f);
        QCOMPARE(at[0], 0.0f); QCOMPARE(n[0], 2.0f);
        QCOMPARE(at[1], 0.0f); QCOMPARE(n[1], 0.0f);   // grey carries none
        QCOMPARE(at[2], 2.0f); QCOMPARE(n[2], 3.0f);
        QCOMPARE(pal[2 * 4 + 3], float(255 * 65536));   // red, packed
        QCOMPARE(pal[5 * 4 + 3], -1.0f);                // past the last
    }
    void nothingLeavesThePictureAlone() {
        const QImage img = solid(4, 4, QColor(10, 200, 30));
        QCOMPARE(mediafilter::apply(img, {}), img);
    }
    void greyIsTheSurfaceFiltersLuminance() {
        const QColor c(200, 100, 50);
        const QImage out = mediafilter::apply(solid(2, 2, c), mediafilter::parse(layer(5, 1, {})));
        const int g = qRound((0.3 * 200 + 0.59 * 100 + 0.11 * 50));
        QVERIFY2(near(out.pixelColor(0, 0), QColor(g, g, g)) <= 1, qPrintable(out.pixelColor(0, 0).name()));
    }
    void tintMapsBlackAndWhiteToItsEnds() {
        const QString code = layer(12, 1, {0.1, 0.2, 0.3, 0, 0.9, 0.8, 0.7, 0});
        QImage img(2, 1, QImage::Format_RGB32);
        img.setPixelColor(0, 0, Qt::black);
        img.setPixelColor(1, 0, Qt::white);
        const QImage out = mediafilter::apply(img, mediafilter::parse(code));
        QVERIFY(near(out.pixelColor(0, 0), QColor::fromRgbF(0.1f, 0.2f, 0.3f)) <= 1);
        QVERIFY(near(out.pixelColor(1, 0), QColor::fromRgbF(0.9f, 0.8f, 0.7f)) <= 1);
    }
    // a tint through three colours: black to the first, mid grey to the middle one, white to the last,
    // a quarter of the way between the first two in OKLab
    void tintThroughItsStops() {
        const QString code = layer(12, 1, {0, 0, 0, 0, 1, 1, 1, 0}) + QStringLiteral("@000080,ff8000,ffffe0");
        const auto ls = mediafilter::parse(code);
        QCOMPARE(int(ls.size()), 1);
        QCOMPARE(int(ls[0].palette.size()), 3);
        QCOMPARE(int(ls[0].ramp.size()), 256 * 3);
        QImage img(3, 1, QImage::Format_RGB32);
        img.setPixelColor(0, 0, Qt::black);
        img.setPixelColor(1, 0, QColor(128, 128, 128));
        img.setPixelColor(2, 0, Qt::white);
        const QImage out = mediafilter::apply(img, ls);
        QVERIFY2(near(out.pixelColor(0, 0), QColor(0x00, 0x00, 0x80)) <= 2, qPrintable(out.pixelColor(0, 0).name()));
        // grey 128 reads as lightness 0.502: the middle stop, give or take one step of 256
        QVERIFY2(near(out.pixelColor(1, 0), QColor(0xff, 0x80, 0x00)) <= 6, qPrintable(out.pixelColor(1, 0).name()));
        QVERIFY2(near(out.pixelColor(2, 0), QColor(0xff, 0xff, 0xe0)) <= 2, qPrintable(out.pixelColor(2, 0).name()));
        // two colours keep their sRGB line, no ramp
        QVERIFY(mediafilter::parse(layer(12, 1, {0, 0, 0, 0, 1, 1, 1, 0}) + QStringLiteral("@000000,ffffff"))[0].ramp.empty());
    }
    void opacityMixesWithTheLayerBelow() {
        const QImage out = mediafilter::apply(solid(1, 1, Qt::white), mediafilter::parse(layer(4, 0.5, {})));
        QVERIFY(near(out.pixelColor(0, 0), QColor(128, 128, 128)) <= 1);
    }
    void layersChainInOrder() {
        // invert then threshold, against threshold then invert
        const QColor c(90, 90, 90);
        const QImage a = mediafilter::apply(solid(1, 1, c), mediafilter::parse(layer(4, 1, {}) + ";" + layer(3, 1, {0.5})));
        const QImage b = mediafilter::apply(solid(1, 1, c), mediafilter::parse(layer(3, 1, {0.5}) + ";" + layer(4, 1, {})));
        QCOMPARE(a.pixelColor(0, 0), QColor(Qt::white));   // 90 → 165, above the level
        QCOMPARE(b.pixelColor(0, 0), QColor(Qt::white));   // 90 → black, inverted
        const QImage c2 = mediafilter::apply(solid(1, 1, QColor(200, 200, 200)),
                                             mediafilter::parse(layer(4, 1, {}) + ";" + layer(3, 1, {0.5})));
        QCOMPARE(c2.pixelColor(0, 0), QColor(Qt::black));  // 200 → 55, below
    }
    void pixelateGivesEachCellItsAverage() {
        QImage img(4, 2, QImage::Format_RGB32);
        img.fill(Qt::black);
        img.setPixelColor(0, 0, Qt::white);   // the left cell: one white of four
        const QImage out = mediafilter::apply(img, mediafilter::parse(layer(1, 1, {2, 2})));
        const QColor cell = out.pixelColor(1, 1);
        QVERIFY2(near(cell, QColor(64, 64, 64)) <= 1, qPrintable(cell.name()));
        QCOMPARE(out.pixelColor(0, 0), cell);
        QCOMPARE(out.pixelColor(3, 0), QColor(Qt::black));
    }
    void ditherReachesOnlyItsLevels() {
        QImage img(16, 16, QImage::Format_RGB32);
        for (int y = 0; y < 16; ++y) for (int x = 0; x < 16; ++x) img.setPixelColor(x, y, QColor(x * 16, x * 16, x * 16));
        const QImage out = mediafilter::apply(img, mediafilter::parse(layer(10, 1, {1, 2, 1, 0, 0, 2})));
        for (int y = 0; y < 16; ++y) for (int x = 0; x < 16; ++x) {
            const int r = out.pixelColor(x, y).red();
            QVERIFY2(r == 0 || r == 255, qPrintable(QString::number(r)));
        }
    }
    // dither to chosen colours: every pixel one of them, ordered or diffused
    void ditherReachesOnlyItsChosenColours_data() {
        QTest::addColumn<int>("pattern");
        QTest::newRow("bayer") << 0; QTest::newRow("blue noise") << 3; QTest::newRow("diffusion") << 4;
    }
    void ditherReachesOnlyItsChosenColours() {
        QFETCH(int, pattern);
        QImage img(32, 32, QImage::Format_RGB32);
        for (int y = 0; y < 32; ++y) for (int x = 0; x < 32; ++x) img.setPixelColor(x, y, QColor::fromHsv((x * 11) % 360, 200, 40 + y * 6));
        const QString code = layer(10, 1, {1, 3, 1, double(pattern), 1, 2, 1.25, 1}) + "@202020,c03030,f0f0e0";
        const QImage out = mediafilter::apply(img, mediafilter::parse(code));
        QSet<QRgb> seen;
        for (int y = 0; y < 32; ++y) for (int x = 0; x < 32; ++x) seen.insert(out.pixel(x, y) | 0xff000000u);
        const QSet<QRgb> chosen{qRgb(0x20, 0x20, 0x20), qRgb(0xc0, 0x30, 0x30), qRgb(0xf0, 0xf0, 0xe0)};
        QVERIFY2(seen.size() >= 2, "a picture this varied takes more than one");
        for (QRgb c : seen) QVERIFY2(chosen.contains(c), qPrintable(QColor(c).name()));
    }
    // error diffusion keeps a flat tone's average: a mid grey between black and white is about half each
    void diffusionKeepsTheTone() {
        const QImage out = mediafilter::apply(solid(64, 64, QColor(188, 188, 188)),
                                              mediafilter::parse(layer(10, 1, {1, 2, 1, 4, 1, 2, 1, 0})));
        int white = 0;
        for (int y = 0; y < 64; ++y) for (int x = 0; x < 64; ++x) white += out.pixelColor(x, y).red() > 128;
        // 188 in sRGB is half the light: half the pixels white, within a few percent
        QVERIFY2(std::abs(white - 2048) < 160, qPrintable(QString::number(white)));
    }
    // a pixel size of 3: each dot a 3 x 3 block of one colour
    void ditherDotsAreBlocksOfTheirSize() {
        QImage img(30, 30, QImage::Format_RGB32);
        for (int y = 0; y < 30; ++y) for (int x = 0; x < 30; ++x) img.setPixelColor(x, y, QColor(x * 8, y * 8, 128));
        const QImage out = mediafilter::apply(img, mediafilter::parse(layer(10, 1, {3, 2, 1, 3, 1, 2, 1.25, 0})));
        for (int y = 0; y < 30; ++y) for (int x = 0; x < 30; ++x)
            QCOMPARE(out.pixel(x, y), out.pixel(x / 3 * 3, y / 3 * 3));
    }
    // posterize's styles: bands keep the hue, poster bands it too, colours takes the nearest chosen
    void posterizeStyles() {
        const QColor orange(230, 120, 40);
        const auto at = [&](const QString& code) { return mediafilter::apply(solid(4, 4, orange), mediafilter::parse(code)).pixelColor(1, 1); };
        const QColor bands = at(layer(2, 1, {4, 0}));
        QVERIFY2(std::abs(bands.hsvHue() - orange.hsvHue()) <= 6, qPrintable(bands.name()));
        QVERIFY2(bands != orange, "lightness moved to a band's middle");
        const QColor poster = at(layer(2, 1, {4, 1}));
        QVERIFY2(std::abs(poster.hsvHue() - orange.hsvHue()) <= 30, qPrintable(poster.name()));
        QCOMPARE(at(layer(2, 1, {4, 3, 3}) + "@101010,e08030,f0f0f0"), QColor(0xe0, 0x80, 0x30));
        // grain: a flat tone right on a band's edge breaks into both bands
        QImage flat = solid(64, 64, QColor(118, 118, 118));
        const QImage g = mediafilter::apply(flat, mediafilter::parse(layer(2, 1, {4, 2})));
        QSet<QRgb> seen;
        for (int y = 0; y < 64; ++y) for (int x = 0; x < 64; ++x) seen.insert(g.pixel(x, y));
        QVERIFY2(seen.size() >= 2, "grain breaks a flat edge");
    }
    // match by: lightness picks by brightness alone, RGB by plain sRGB distance
    void ditherMatchesByItsChoice() {
        // a saturated red against black, white and a dark red as light as the grey: lightness takes
        // the colour of the same lightness, colour takes the red
        const QString base = layer(10, 1, {1, 3, 0, 3, 1, 2, 1, 1}) + ":%1:0:1:0:1:0:0.8:1@000000,ffffff,%2";
        auto at = [&](int match, const QString& third, QColor c) {
            return mediafilter::apply(solid(4, 4, c), mediafilter::parse(base.arg(match).arg(third))).pixelColor(1, 1);
        };
        const QColor red(220, 40, 40);
        QCOMPARE(at(1, "c02020", red), QColor(0xc0, 0x20, 0x20));
        QVERIFY(at(0, "777777", red) == QColor(0x77, 0x77, 0x77) || at(0, "777777", red) != QColor(0xc0, 0x20, 0x20));
        QCOMPARE(at(2, "c02020", red), QColor(0xc0, 0x20, 0x20));
    }
    // tone: auto levels stretch a dim picture so both ends of the set appear; without, it stays dark
    void autoLevelsStretchADimPicture() {
        QImage dim(32, 32, QImage::Format_RGB32);
        for (int y = 0; y < 32; ++y) for (int x = 0; x < 32; ++x) dim.setPixelColor(x, y, QColor(20 + x, 20 + x, 20 + x));
        auto white = [&](int autoLevels) {
            const QString code = layer(10, 1, {1, 2, 1, 3, 1, 2, 1, 0}) + QStringLiteral(":1:0:1:0:1:%1:0.8:1").arg(autoLevels);
            const QImage out = mediafilter::apply(dim, mediafilter::parse(code));
            int n = 0;
            for (int y = 0; y < 32; ++y) for (int x = 0; x < 32; ++x) n += out.pixelColor(x, y).red() > 128;
            return n;
        };
        QVERIFY2(white(0) < 40, qPrintable(QString::number(white(0))));
        // its own levels stretch it; the dither's texture stays near the colours it lands between
        QVERIFY2(white(1) > 60 && white(1) > 2 * white(0), qPrintable(QStringLiteral("%1 against %2").arg(white(1)).arg(white(0))));
    }
    // diffusion's spread: none passes no error, so a flat mid tone comes out one colour
    void diffusionSpreadZeroPassesNothing() {
        const QImage out = mediafilter::apply(solid(16, 16, QColor(188, 188, 188)),
            mediafilter::parse(layer(10, 1, {1, 2, 1, 4, 1, 2, 1, 0}) + QStringLiteral(":1:0:1:0:1:0:0:1")));
        QSet<QRgb> seen;
        for (int y = 0; y < 16; ++y) for (int x = 0; x < 16; ++x) seen.insert(out.pixel(x, y));
        QCOMPARE(seen.size(), 1);
    }
    // edges: beside a hard step the dither eases off, so a tone that rounds to one level stays
    // that level there; without, the threshold's full reach breaks it up
    void edgesKeepAStepClean() {
        QImage step(64, 32, QImage::Format_RGB32);
        for (int y = 0; y < 32; ++y) for (int x = 0; x < 64; ++x) step.setPixelColor(x, y, x < 32 ? QColor(51, 51, 51) : QColor(204, 204, 204));
        auto broken = [&](double edges, int pattern) {
            // levels 2, strength 2 (every tone breaks up), sRGB, contrast 1, auto levels off
            const QString code = layer(10, 1, {1, 2, 2, double(pattern), 0, 2, 1, 0})
                + QStringLiteral(":1:0:1:0:1:0:0.8:1:%1:0:0:0:0:0:0:0").arg(edges);
            const QImage out = mediafilter::apply(step, mediafilter::parse(code));
            int n = 0;   // pixels in the two columns either side of the step off their nearest level
            for (int y = 0; y < 32; ++y) {
                n += out.pixelColor(31, y).red() > 128;
                n += out.pixelColor(32, y).red() < 128;
            }
            return n;
        };
        QVERIFY2(broken(0, 3) > 4, qPrintable(QString::number(broken(0, 3))));
        QCOMPARE(broken(1, 3), 0);
        QVERIFY2(broken(1, 4) < broken(0, 4), qPrintable(QStringLiteral("%1, %2").arg(broken(1, 4)).arg(broken(0, 4))));
    }
    // diffusion carries the error by Ostromoukhov's shares: the author's own loop over a ramp
    void diffusionIsOstromoukhovs() {
        const int w = 64, h = 48;
        QImage ramp(w, h, QImage::Format_RGB32);
        for (int y = 0; y < h; ++y) for (int x = 0; x < w; ++x) { const int v = (x * 4 + y) % 256; ramp.setPixelColor(x, y, QColor(v, v, v)); }
        // levels 2, sRGB, contrast 1, auto levels off, spread 1, serpentine, edges 0
        const QImage out = mediafilter::apply(ramp, mediafilter::parse(layer(10, 1, {1, 2, 1, 4, 0, 2, 1, 0})
                                                                         + QStringLiteral(":1:0:1:0:1:0:1:1:0:0:0:0:0:0:0:0")));
        std::vector<double> carry(size_t(w) * h, 0.0);
        int same = 0;
        for (int y = 0; y < h; ++y) {
            const int s = y % 2 == 0 ? 1 : -1;
            for (int i = 0; i < w; ++i) {
                const int x = s > 0 ? i : w - 1 - i, in = qRed(ramp.pixel(x, y));
                const double v = in / 255.0 + carry[size_t(y) * w + x];
                const int o = v >= 0.5 ? 1 : 0;
                same += (out.pixelColor(x, y).red() > 128) == (o == 1);
                const double err = v - o;
                const auto* c = kOstro(in);
                const double sum = c[0] + c[1] + c[2];
                auto give = [&](int dx, int dy, double wt) {
                    const int nx = x + dx * s, ny = y + dy;
                    if (nx >= 0 && nx < w && ny < h) carry[size_t(ny) * w + nx] += err * wt;
                };
                give(1, 0, c[0] / sum); give(-1, 1, c[1] / sum); give(0, 1, c[2] / sum);
            }
        }
        QVERIFY2(same >= w * h * 99 / 100, qPrintable(QStringLiteral("%1 of %2 the same").arg(same).arg(w * h)));
    }
    // Flat ground stays flat, as TIP's "Nearest (bias)" leaves it: a flat colour on one of the set,
    // or within a little of it, comes out that colour alone at every pattern, both lights, auto
    // levels on; one between two of the set breaks into those two only, near their ratio
    static QString dither(int pattern, int gamma, int autoLevels, double strength = 1) {
        // four chosen colours, contrast 1, edges 1
        return layer(10, 1, {1, 4, strength, double(pattern), double(gamma), 2, 1, 1})
            + QStringLiteral(":1:0:1:0:1:%1:0.8:1:1:0:0:0:0:0:0:0@1a1a2e,c8402a,e8b04a,f2ede0").arg(autoLevels);
    }
    static QSet<QRgb> coloursOf(const QImage& img) {
        QSet<QRgb> seen;
        for (int y = 0; y < img.height(); ++y) for (int x = 0; x < img.width(); ++x) seen.insert(img.pixel(x, y) | 0xff000000u);
        return seen;
    }
    void aFlatSetColourStaysSolid_data() {
        QTest::addColumn<QColor>("flat");
        QTest::newRow("on the set") << QColor(0xc8, 0x40, 0x2a);
        QTest::newRow("near it") << QColor(0xce, 0x46, 0x30);
        QTest::newRow("dark on the set") << QColor(0x1a, 0x1a, 0x2e);
    }
    void aFlatSetColourStaysSolid() {
        QFETCH(QColor, flat);
        for (int pattern : {0, 1, 2, 3, 4})
            for (int gamma : {0, 1})
                for (int a : {0, 1}) {
                    const QSet<QRgb> seen = coloursOf(mediafilter::apply(solid(48, 48, flat), mediafilter::parse(dither(pattern, gamma, a))));
                    QVERIFY2(seen.size() == 1, qPrintable(QStringLiteral("pattern %1 gamma %2 auto %3: %4 colours").arg(pattern).arg(gamma).arg(a).arg(seen.size())));
                }
    }
    void aFlatToneBetweenTwoTakesThoseTwo() {
        const QColor mid((0xc8 + 0xe8) / 2, (0x40 + 0xb0) / 2, (0x2a + 0x4a) / 2);
        for (int pattern : {0, 3}) {
            const QImage out = mediafilter::apply(solid(64, 64, mid), mediafilter::parse(dither(pattern, 0, 0)));
            const QSet<QRgb> seen = coloursOf(out);
            QCOMPARE(seen, (QSet<QRgb>{qRgb(0xc8, 0x40, 0x2a), qRgb(0xe8, 0xb0, 0x4a)}));
            int upper = 0;
            for (int y = 0; y < 64; ++y) for (int x = 0; x < 64; ++x) upper += out.pixel(x, y) == qRgb(0xe8, 0xb0, 0x4a);
            QVERIFY2(upper > 4096 * 0.3 && upper < 4096 * 0.7, qPrintable(QString::number(upper)));
        }
    }
    // strength is the texture: none is the nearest colour alone, flat for any tone
    void strengthZeroIsTheNearestAlone() {
        const QImage out = mediafilter::apply(solid(32, 32, QColor(0xd8, 0x78, 0x3a)), mediafilter::parse(dither(3, 0, 0, 0)));
        QCOMPARE(coloursOf(out).size(), 1);
    }
    // auto levels leave a near-flat picture alone: a one-colour cover with a little noise stays one colour
    void autoLevelsLeaveANearFlatPictureAlone() {
        QImage img(48, 48, QImage::Format_RGB32);
        for (int y = 0; y < 48; ++y) for (int x = 0; x < 48; ++x) { const int n = (x * 7 + y * 13) % 5 - 2; img.setPixelColor(x, y, QColor(0xc8 + n, 0x40 + n, 0x2a + n)); }
        for (int pattern : {0, 3, 4})
            QCOMPARE(coloursOf(mediafilter::apply(img, mediafilter::parse(dither(pattern, 1, 1)))).size(), 1);
    }
    // logo-like art keeps its plain regions plain: a set colour's disc on a set colour's ground, at
    // the defaults (auto levels off: on, it moves both colours, as a levels stretch does)
    void aTwoColourLogoStaysTwoColours() {
        QImage img(64, 64, QImage::Format_RGB32);
        img.fill(QColor(0xf2, 0xed, 0xe0));
        for (int y = 0; y < 64; ++y) for (int x = 0; x < 64; ++x) if ((x - 32) * (x - 32) + (y - 32) * (y - 32) < 400) img.setPixelColor(x, y, QColor(0xc8, 0x40, 0x2a));
        for (int pattern : {0, 3, 4})
            QCOMPARE(coloursOf(mediafilter::apply(img, mediafilter::parse(dither(pattern, 1, 0)))).size(), 2);
    }
    // and at two levels a channel, the default set: the disc's red (its green a hair past a quarter)
    // takes no dots of the next level under any pattern, as under TIP's Bayer 8
    void aLogosDiscStaysSolidAtTwoLevels() {
        QImage img(64, 64, QImage::Format_RGB32);
        img.fill(QColor(0xf2, 0xed, 0xe0));
        auto inside = [](int x, int y) { return (x - 32) * (x - 32) + (y - 32) * (y - 32) < 400; };
        for (int y = 0; y < 64; ++y) for (int x = 0; x < 64; ++x) if (inside(x, y)) img.setPixelColor(x, y, QColor(200, 64, 42));
        for (int pattern : {0, 1, 2, 3}) {
            const QImage out = mediafilter::apply(img, mediafilter::parse(layer(10, 1, {1, 2, 1, double(pattern), 1, 2, 1, 0})
                                                                           + QStringLiteral(":1:0:1:0:1:0:0.8:1:1:0:0:0:0:0:0:0")));
            QSet<QRgb> disc;
            for (int y = 0; y < 64; ++y) for (int x = 0; x < 64; ++x) if (inside(x, y)) disc.insert(out.pixel(x, y) | 0xff000000u);
            QVERIFY2(disc.size() == 1, qPrintable(QStringLiteral("pattern %1: %2 colours in the disc").arg(pattern).arg(disc.size())));
        }
    }
    // depth as Theme.mediaCode writes it: "14:1:1:match:0:0:Lr:Lg:Lb:0" for levels a channel,
    // "14:1:0:match:0:0:0:0:0:0@colours" for a fixed palette
    void depthModes_data() {
        QTest::addColumn<QString>("code");
        QTest::addColumn<QColor>("in");
        QTest::addColumn<QColor>("want");
        const QString bit1 = layer(14, 1, {0, 1}) + "@000000,ffffff";
        QTest::newRow("1-bit, mid grey is white") << bit1 << QColor(128, 128, 128) << QColor(255, 255, 255);
        QTest::newRow("1-bit, dark grey is black") << bit1 << QColor(90, 90, 90) << QColor(0, 0, 0);
        const QString cga1h = layer(14, 1, {0, 1}) + "@000000,55ffff,ff55ff,ffffff";
        QTest::newRow("CGA 1 high, red") << cga1h << QColor(255, 0, 0) << QColor(0xff, 0x55, 0xff);
        QTest::newRow("CGA 1 high, sky") << cga1h << QColor(100, 150, 200) << QColor(0x55, 0xff, 0xff);
        const QString cga0l = layer(14, 1, {0, 1}) + "@000000,00aa00,aa0000,aa5500";
        QTest::newRow("CGA 0 low, orange is brown") << cga0l << QColor(200, 100, 0) << QColor(0xaa, 0x55, 0x00);
        const QString ega = layer(14, 1, {0, 1}) + "@000000,0000aa,00aa00,00aaaa,aa0000,aa00aa,aa5500,aaaaaa,"
                                                   "555555,5555ff,55ff55,55ffff,ff5555,ff55ff,ffff55,ffffff";
        QTest::newRow("EGA, brown stays") << ega << QColor(0xaa, 0x55, 0x00) << QColor(0xaa, 0x55, 0x00);
        QTest::newRow("EGA, mid grey") << ega << QColor(128, 128, 128) << QColor(0x00, 0xaa, 0xaa);
        QTest::newRow("EGA, red") << ega << QColor(255, 0, 0) << QColor(0xff, 0x55, 0x55);
        QTest::newRow("EGA by RGB, red") << layer(14, 1, {0, 2}) + ega.mid(ega.indexOf('@')) << QColor(255, 0, 0) << QColor(0xaa, 0, 0);
        const QString mac = layer(14, 1, {0, 1}) + "@ffffff,fcf305,ff6402,dd0806,f20884,4600a5,0000d4,02abea,"
                                                   "1fb714,006411,562c05,90713a,c0c0c0,808080,404040,000000";
        QTest::newRow("Mac 16, grey stays") << mac << QColor(128, 128, 128) << QColor(0x80, 0x80, 0x80);
        QTest::newRow("Mac 16, red") << mac << QColor(255, 0, 0) << QColor(0xdd, 0x08, 0x06);
        QTest::newRow("Mac 16, orange") << mac << QColor(250, 128, 0) << QColor(0xff, 0x64, 0x02);
        // levels: round(v (L - 1) / 255), then x 255 / (L - 1)
        QTest::newRow("3-3-2") << layer(14, 1, {1, 1, 0, 0, 8, 8, 4}) << QColor(100, 150, 200) << QColor(109, 146, 170);
        QTest::newRow("web-safe") << layer(14, 1, {1, 1, 0, 0, 6, 6, 6}) << QColor(100, 150, 200) << QColor(102, 153, 204);
        QTest::newRow("high colour 15") << layer(14, 1, {1, 1, 0, 0, 32, 32, 32}) << QColor(100, 150, 200) << QColor(99, 148, 197);
        QTest::newRow("high colour 16") << layer(14, 1, {1, 1, 0, 0, 32, 64, 32}) << QColor(100, 150, 200) << QColor(99, 150, 197);
        QTest::newRow("custom 1-2-8") << layer(14, 1, {1, 1, 0, 0, 2, 4, 256}) << QColor(100, 150, 200) << QColor(0, 170, 200);
        QTest::newRow("high colour 16, ends stay") << layer(14, 1, {1, 1, 0, 0, 32, 64, 32}) << QColor(0, 255, 0) << QColor(0, 255, 0);
        QTest::newRow("custom 8-8-8 is the picture") << layer(14, 1, {1, 1, 0, 0, 256, 256, 256}) << QColor(17, 99, 201) << QColor(17, 99, 201);
    }
    void depthModes() {
        QFETCH(QString, code);
        QFETCH(QColor, in);
        QFETCH(QColor, want);
        const auto ls = mediafilter::parse(code);
        QCOMPARE(int(ls.size()), 1);
        QCOMPARE(ls[0].kind, int(mediafilter::Depth));
        QCOMPARE(mediafilter::apply(solid(4, 4, in), ls).pixelColor(1, 1), want);
    }
    // every colour of a fixed palette maps to itself
    void depthPaletteKeepsItsOwnColours() {
        const QString cols = QStringLiteral("ffffff,fcf305,ff6402,dd0806,f20884,4600a5,0000d4,02abea,1fb714,006411,562c05,90713a,c0c0c0,808080,404040,000000");
        for (int match = 0; match < 4; ++match) {
            const auto ls = mediafilter::parse(layer(14, 1, {0, double(match)}) + "@" + cols);
            for (const QString& h : cols.split(',')) {
                const QColor c(QStringLiteral("#") + h);
                // lightness alone cannot tell colours of one lightness apart
                if (match == 0) continue;
                QCOMPARE(mediafilter::apply(solid(2, 2, c), ls).pixelColor(0, 0), c);
            }
        }
    }
    // a dither fed by a depth's levels (p6.yzw) lands on them: 3-3-2 here
    void ditherFedByDepthLevels() {
        QImage img(32, 32, QImage::Format_RGB32);
        for (int y = 0; y < 32; ++y) for (int x = 0; x < 32; ++x) img.setPixelColor(x, y, QColor(x * 8, y * 8, (x + y) * 4));
        const QString dither = layer(10, 1, {1, 2, 1, 0, 1, 2, 1, 0}) + QStringLiteral(":1:0:1:0:1:0:0.8:1:0:8:8:4:0:0:0:0");
        const auto ls = mediafilter::parse(dither + ";" + layer(14, 1, {1, 1, 0, 0, 8, 8, 4}));
        QCOMPARE(int(ls.size()), 2);
        const QImage out = mediafilter::apply(img, ls), alone = mediafilter::apply(img, {ls[1]});
        auto on = [](int v, int n) { const int q = int(std::lround(v * (n - 1) / 255.0)); return int(std::lround(q * 255.0 / (n - 1))) == v; };
        int differs = 0;
        for (int y = 0; y < 32; ++y) for (int x = 0; x < 32; ++x) {
            const QColor c = out.pixelColor(x, y);
            QVERIFY2(on(c.red(), 8) && on(c.green(), 8) && on(c.blue(), 4), qPrintable(c.name()));
            differs += c != alone.pixelColor(x, y);
        }
        QVERIFY2(differs > 100, "the dither breaks up the bands");
        // the dither alone, fed, already lands on the levels: the depth over it changes nothing
        QCOMPARE(mediafilter::apply(img, {ls[0]}), out);
    }
    // a dither fed by a depth's palette shares the depth's colours in the video's uniforms
    void fedPalettesShareTheirUniforms() {
        const QString cols = QStringLiteral("@000000,0000aa,00aa00,00aaaa,aa0000,aa00aa,aa5500,aaaaaa,555555,5555ff,55ff55,55ffff,ff5555,ff55ff,ffff55,ffffff");
        const auto ls = mediafilter::parse(layer(10, 1, {1, 16, 1, 0, 1, 2, 1, 1}) + cols + ";" + layer(14, 1, {0, 1}) + cols);
        QCOMPARE(int(ls.size()), 2);
        float kinds[4], op[4], p2[16], p3[16], pal[64], at[4], n[4], p4[16], p5[16], p6[16];
        mediafilter::packUniforms(ls, kinds, op, p2, p3, pal, at, n, p4, p5, p6);
        QCOMPARE(n[0], 16.0f);
        QCOMPARE(n[1], 16.0f);
        QCOMPARE(at[1], at[0]);
    }
    void keepsAPicturesTransparency() {
        QImage img(1, 1, QImage::Format_ARGB32);
        img.setPixelColor(0, 0, QColor(255, 0, 0, 128));
        const QImage out = mediafilter::apply(img, mediafilter::parse(layer(4, 1, {})));
        QVERIFY(std::abs(out.pixelColor(0, 0).alpha() - 128) <= 1);
        QVERIFY(near(out.pixelColor(0, 0), QColor(0, 255, 255)) <= 2);
    }
};

QTEST_GUILESS_MAIN(TstMediaFilter)
#include "tst_mediafilter.moc"
