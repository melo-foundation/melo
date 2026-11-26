#include <QtTest>
#include <QImage>
#include <QPainter>
#include <QQmlComponent>
#include <QQmlEngine>
#include <algorithm>
#include <cmath>
#include "BackgroundItem.h"
#include "MeloEngineOnly.h"

// A visualizer background in the preview baker's engine draws a held stand-in
// for the audio, so its picture shows it; in melo's own engine it draws the
// live spectrum, and nothing without one.
class TestBgPicture : public QObject {
    Q_OBJECT
    QQmlEngine melo_, baker_;

    static int drawn(BackgroundItem* item) {
        QImage img(150, 84, QImage::Format_ARGB32_Premultiplied);
        img.fill(Qt::transparent);
        QPainter p(&img);
        item->paint(&p);
        p.end();
        int n = 0;
        for (int y = 0; y < img.height(); ++y)
            for (int x = 0; x < img.width(); ++x) if (qAlpha(img.pixel(x, y)) > 0) ++n;
        return n;
    }
    BackgroundItem* make(QQmlEngine* engine, const QString& type, int w = 150, int h = 84) {
        QQmlComponent c(engine);
        c.setData(QStringLiteral("import Melo 1.0\nBackgroundItem { width: %2; height: %3; config: ({ type: \"%1\" }) }")
                      .arg(type).arg(w).arg(h).toUtf8(), QUrl());
        auto* item = qobject_cast<BackgroundItem*>(c.create());
        if (!item) qWarning() << c.errorString();
        return item;
    }

private slots:
    void initTestCase() {
        qmlRegisterType<BackgroundItem>("Melo", 1, 0, "BackgroundItem");
        meloOwnEngine() = &melo_;
        meloSceneEngines().insert(&baker_);
    }
    void cleanupTestCase() {
        meloSceneEngines().remove(&baker_);
        meloOwnEngine() = nullptr;
    }

    void aVisualizerPictureShowsIt_data() {
        QTest::addColumn<QString>("type");
        QTest::newRow("bars") << "vis-bars";
        QTest::newRow("radial") << "vis-radial";
        QTest::newRow("oscilloscope") << "vis-oscilloscope";
    }
    void aVisualizerPictureShowsIt() {
        QFETCH(QString, type);
        std::unique_ptr<BackgroundItem> inBaker(make(&baker_, type));
        QVERIFY(inBaker);
        QVERIFY2(drawn(inBaker.get()) > 150, "the picture is empty");
        std::unique_ptr<BackgroundItem> inMelo(make(&melo_, type));
        QVERIFY(inMelo);
        QCOMPARE(drawn(inMelo.get()), 0);   // no spectrum here: the live path draws nothing
    }

    // The triangles as the GPU fills them: each pixel centre takes the colour the
    // triangle has there, premultiplied, over what is under it.
    static QImage rasterise(const std::vector<QSGGeometry::ColoredPoint2D>& v, const std::vector<quint32>& idx,
                            int W, int H, double dpr) {
        std::vector<float> buf(size_t(W) * H * 4, 0.f);
        for (size_t t = 0; t + 2 < idx.size(); t += 3) {
            const auto& a = v[idx[t]]; const auto& b = v[idx[t + 1]]; const auto& c = v[idx[t + 2]];
            const double ax = a.x * dpr, ay = a.y * dpr, bx = b.x * dpr, by = b.y * dpr, cx = c.x * dpr, cy = c.y * dpr;
            const double area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
            if (std::abs(area) < 1e-12) continue;
            const int x0 = std::max(0, int(std::floor(std::min({ax, bx, cx})))), x1 = std::min(W - 1, int(std::ceil(std::max({ax, bx, cx}))));
            const int y0 = std::max(0, int(std::floor(std::min({ay, by, cy})))), y1 = std::min(H - 1, int(std::ceil(std::max({ay, by, cy}))));
            for (int y = y0; y <= y1; ++y)
                for (int x = x0; x <= x1; ++x) {
                    const double px = x + 0.5, py = y + 0.5;
                    const double wa = ((bx - px) * (cy - py) - (cx - px) * (by - py)) / area;
                    const double wb = ((cx - px) * (ay - py) - (ax - px) * (cy - py)) / area;
                    const double wc = 1 - wa - wb;
                    if (wa < 0 || wb < 0 || wc < 0) continue;
                    float* o = &buf[(size_t(y) * W + x) * 4];
                    const float sr = float(wa * a.r + wb * b.r + wc * c.r) / 255.f, sg = float(wa * a.g + wb * b.g + wc * c.g) / 255.f;
                    const float sb = float(wa * a.b + wb * b.b + wc * c.b) / 255.f, sa = float(wa * a.a + wb * b.a + wc * c.a) / 255.f;
                    o[0] = sr + o[0] * (1 - sa); o[1] = sg + o[1] * (1 - sa); o[2] = sb + o[2] * (1 - sa); o[3] = sa + o[3] * (1 - sa);
                }
        }
        QImage img(W, H, QImage::Format_ARGB32_Premultiplied);
        for (int y = 0; y < H; ++y)
            for (int x = 0; x < W; ++x) {
                const float* o = &buf[(size_t(y) * W + x) * 4];
                const auto q = [](float f) { return std::clamp(int(std::lround(f * 255)), 0, 255); };
                img.setPixel(x, y, qRgba(q(o[0]), q(o[1]), q(o[2]), q(o[3])));
            }
        return img;
    }

    void theMeshLooksLikeThePicture_data() {
        QTest::addColumn<QString>("type");
        for (const char* t : {"waves", "starfield", "vis-bars", "vis-radial", "vis-oscilloscope"}) QTest::newRow(t) << t;
    }
    // The scene-graph geometry against what the painted item drew: at 2x, on transparent
    void theMeshLooksLikeThePicture() {
        QFETCH(QString, type);
        const int w = 300, h = 168; const double dpr = 2;
        std::unique_ptr<BackgroundItem> item(make(&baker_, type, w, h));
        QVERIFY(item);
        item->setHold(true);   // one frame for both
        QImage ref(int(w * dpr), int(h * dpr), QImage::Format_ARGB32_Premultiplied);
        ref.setDevicePixelRatio(dpr);
        ref.fill(Qt::transparent);
        { QPainter p(&ref); item->paint(&p); }
        std::vector<QSGGeometry::ColoredPoint2D> v; std::vector<quint32> idx;
        item->buildMesh(dpr, v, idx);
        const QImage got = rasterise(v, idx, ref.width(), ref.height(), dpr);
        int drawn = 0, off = 0; double sum = 0;
        for (int y = 0; y < ref.height(); ++y)
            for (int x = 0; x < ref.width(); ++x) {
                const QRgb a = ref.pixel(x, y), b = got.pixel(x, y);
                const int d = std::max({std::abs(qRed(a) - qRed(b)), std::abs(qGreen(a) - qGreen(b)),
                                        std::abs(qBlue(a) - qBlue(b)), std::abs(qAlpha(a) - qAlpha(b))});
                if (qAlpha(a) > 0 || qAlpha(b) > 0) { ++drawn; sum += d; if (d > 32) ++off; }
            }
        qInfo("%s: %d px drawn, mean difference %.2f/255, %d px (%.2f%%) off by more than 32",
              qPrintable(type), drawn, sum / std::max(1, drawn), off, 100.0 * off / std::max(1, drawn));
        if (qEnvironmentVariableIsSet("BGPICTURE_DUMP")) {
            ref.save(QStringLiteral("%1/%2-painted.png").arg(qEnvironmentVariable("BGPICTURE_DUMP"), type));
            got.save(QStringLiteral("%1/%2-mesh.png").arg(qEnvironmentVariable("BGPICTURE_DUMP"), type));
        }
        // what moves is edge coverage: a ramp where QPainter takes exact area (2026-11: under 7/255 on
        // average, at most 1.2% of the pixels past 32/255, the small stars the most)
        QVERIFY(drawn > 200);
        QVERIFY2(sum / drawn < 8, "the mean pixel moved");
        QVERIFY2(off < drawn / 50, "more than 2% of the drawn pixels moved past 32/255");
    }
};

int main(int argc, char** argv) {
    if (qEnvironmentVariableIsEmpty("QT_QPA_PLATFORM")) qputenv("QT_QPA_PLATFORM", "offscreen");
    QGuiApplication app(argc, argv);
    TestBgPicture t;
    return QTest::qExec(&t, argc, argv);
}
#include "tst_bgpicture.moc"
