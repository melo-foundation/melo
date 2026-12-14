#include <QtTest>
#include <QGuiApplication>
#include <QQuickView>
#include <QQuickGraphicsConfiguration>
#include <QQmlComponent>
#include <QQuickItem>
#include <QQuickWindow>
#include <QSGRendererInterface>
#include <atomic>
#include <vector>
#include <QLoggingCategory>
#include <QTemporaryDir>
#include <QThread>
#include <QProcess>
#include <QTimer>
#include <cstdlib>
#include <cstring>
#include "VideoSurface.h"
#include <QSGTexture>
#include "VideoPlanes.h"
#include "MediaFilter.h"

// The planar material on a real GPU: NV12 and I420 with known YUV come out as
// the RGB the colour matrix says; padded strides and odd sizes do not shear; a
// size change shows the new picture; the crossfade and item opacity blend.
// Not offscreen: the software scene graph has no materials, so this skips there.
class FakeSource : public VideoFrameSource {
public:
    VideoView v;
    VideoView videoView() override { return v; }
};

struct Yuv { int y, u, v; };

// Left half `left`, right half `right` (top and bottom when `vertical`). `pad` is
// extra bytes on each luma row (chroma rows get pad/2 rounded up to even).
// BT.709, limited unless `full`.
static std::shared_ptr<VideoPixels> planar(VideoFormat fmt, int w, int h, Yuv left, Yuv right,
                                           int pad = 0, bool full = false, bool vertical = false) {
    const int cw = (w + 1) / 2, ch = (h + 1) / 2;
    const int cpad = (pad + 3) / 4 * 2;
    const int ys = w + pad, cs = (fmt == VideoFormat::NV12 ? cw * 2 : cw) + cpad;
    auto buf = std::make_shared<std::vector<unsigned char>>(std::size_t(ys) * h + std::size_t(cs) * ch * 2, 0);
    unsigned char* Y = buf->data();
    unsigned char* C1 = Y + std::size_t(ys) * h;
    unsigned char* C2 = C1 + std::size_t(cs) * ch;
    for (int y = 0; y < h; ++y)
        for (int x = 0; x < w; ++x) Y[y * ys + x] = (unsigned char)(((vertical ? y < h / 2 : x < w / 2) ? left : right).y);
    for (int y = 0; y < ch; ++y)
        for (int x = 0; x < cw; ++x) {
            const Yuv& s = (vertical ? y < ch / 2 : x < cw / 2) ? left : right;
            if (fmt == VideoFormat::NV12) { C1[y * cs + 2 * x] = (unsigned char)s.u; C1[y * cs + 2 * x + 1] = (unsigned char)s.v; }
            else { C1[y * cs + x] = (unsigned char)s.u; C2[y * cs + x] = (unsigned char)s.v; }
        }
    auto px = std::make_shared<VideoPixels>();
    px->format = fmt; px->width = w; px->height = h; px->keepAlive = buf;
    px->color = {VideoMatrix::BT709, full};
    px->planes[0] = {Y, w, h, ys};
    px->planes[1] = {C1, cw, ch, cs};
    if (fmt == VideoFormat::NV12) px->planeCount = 2;
    else { px->planeCount = 3; px->planes[2] = {C2, cw, ch, cs}; }
    return px;
}

static std::shared_ptr<const VideoPixels> rgba(int w, int h, QColor c) {
    auto buf = std::make_shared<std::vector<unsigned char>>(std::size_t(w) * h * 4, 255);
    for (std::size_t i = 0; i < buf->size(); i += 4) {
        (*buf)[i] = (unsigned char)c.red(); (*buf)[i + 1] = (unsigned char)c.green(); (*buf)[i + 2] = (unsigned char)c.blue();
    }
    auto px = std::make_shared<VideoPixels>();
    px->width = w; px->height = h; px->keepAlive = buf;
    px->planes[0] = {buf->data(), w, h, w * 4};
    return px;
}

// BT.709 limited: grey 128 → 130; white 235 → 255
static const Yuv kGrey{128, 128, 128}, kWhite{235, 128, 128}, kRed{63, 102, 240}, kBlue{32, 240, 118};

class TstVideoPlanes : public QObject {
    Q_OBJECT
    FakeSource src_;
    QQuickView* view_ = nullptr;
    QQuickItem* surf_ = nullptr;

    // fractions of the window, so the device pixel ratio does not matter
    QColor at(double fx, double fy) {
        const QImage shot = view_->grabWindow();
        return shot.pixelColor(int(shot.width() * fx), int(shot.height() * fy));
    }
    static bool close(QColor got, int r, int g, int b, int tol) {
        return qAbs(got.red() - r) <= tol && qAbs(got.green() - g) <= tol && qAbs(got.blue() - b) <= tol;
    }
    void expect(double fx, double fy, int r, int g, int b, int tol = 3) {
        QTRY_VERIFY_WITH_TIMEOUT(close(at(fx, fy), r, g, b, tol), 2000);
        const QColor got = at(fx, fy);
        QVERIFY2(close(got, r, g, b, tol), qPrintable(QStringLiteral("wanted rgb(%1,%2,%3) got rgb(%4,%5,%6)")
            .arg(r).arg(g).arg(b).arg(got.red()).arg(got.green()).arg(got.blue())));
    }
    void show(std::shared_ptr<const VideoPixels> main, std::shared_ptr<const VideoPixels> incoming = nullptr, double mix = 0) {
        src_.v = {std::move(main), std::move(incoming), mix, QString()};
    }

    // The planar frame's RGBA twin, as the deck's converter makes it (BT.709 limited only).
    static void addTwin(const std::shared_ptr<VideoPixels>& px) {
        px->makeRgba = [p = px.get()]() -> std::shared_ptr<const VideoPixels> {
            auto buf = std::make_shared<std::vector<unsigned char>>(std::size_t(p->width) * p->height * 4, 255);
            const VideoPlane& Y = p->planes[0];
            const VideoPlane& C = p->planes[1];
            for (int y = 0; y < p->height; ++y)
                for (int x = 0; x < p->width; ++x) {
                    const double yy = 1.164 * (Y.data[y * Y.stride + x] - 16);
                    const double u = C.data[(y / 2) * C.stride + (x / 2) * 2] - 128.0;
                    const double v = C.data[(y / 2) * C.stride + (x / 2) * 2 + 1] - 128.0;
                    unsigned char* o = buf->data() + (std::size_t(y) * p->width + x) * 4;
                    o[0] = (unsigned char)qBound(0.0, yy + 1.793 * v + 0.5, 255.0);
                    o[1] = (unsigned char)qBound(0.0, yy - 0.213 * u - 0.533 * v + 0.5, 255.0);
                    o[2] = (unsigned char)qBound(0.0, yy + 2.112 * u + 0.5, 255.0);
                }
            auto out = std::make_shared<VideoPixels>();
            out->width = p->width; out->height = p->height; out->keepAlive = buf;
            out->planes[0] = {buf->data(), p->width, p->height, p->width * 4};
            return out;
        };
    }

    static int s_linkFails, s_pipelineFails;
    static QtMessageHandler s_prevHandler;
    // Qt's program binary cache, as qt.opengl.diskcache logs it: links saved and binaries loaded on the GUI thread
    static std::atomic<int> s_guiSaved, s_guiLoaded, s_anyCached;
    static void countCache(QtMsgType t, const QMessageLogContext& c, const QString& m) {
        const bool saved = m.startsWith(QLatin1String("Saving program binary"));
        const bool loaded = m.startsWith(QLatin1String("Program binary received from cache"));
        if (saved || loaded) {
            ++s_anyCached;
            if (QThread::currentThread() == qApp->thread()) ++(saved ? s_guiSaved : s_guiLoaded);
            return;
        }
        if (s_cachePrev) s_cachePrev(t, c, m);
    }
    static QtMessageHandler s_cachePrev;
    QTemporaryDir cacheDir_;
    static void countFailures(QtMsgType t, const QMessageLogContext& c, const QString& m) {
        if (m.contains(QLatin1String("Failed to link shader program"))) ++s_linkFails;
        if (m.contains(QLatin1String("Failed to build graphics pipeline state"))) ++s_pipelineFails;
        if (s_prevHandler) s_prevHandler(t, c, m);
    }

    QQuickView* makeView() {
        auto* view = new QQuickView;
        // links go to the program binary cache, where qt.opengl.diskcache logs them
        QQuickGraphicsConfiguration gc = view->graphicsConfiguration();
        gc.setAutomaticPipelineCache(false);
        view->setGraphicsConfiguration(gc);
        view->setColor(Qt::black);
        view->setResizeMode(QQuickView::SizeRootObjectToView);
        QQmlComponent comp(view->engine());
        comp.setData("import QtQuick\nimport Melo 1.0\n"
                     "Item { VideoSurface { objectName: \"s\"; anchors.fill: parent; running: true; fit: \"stretch\" } }",
                     QUrl());
        auto* rootItem = qobject_cast<QQuickItem*>(comp.create());
        if (!rootItem) { qWarning() << comp.errorString(); delete view; return nullptr; }
        rootItem->setParentItem(view->contentItem());
        view->resize(64, 64);
        rootItem->setSize(QSizeF(64, 64));
        view->show();
        return view;
    }

private slots:
    void initTestCase() {
        // a cold program cache: every program links once in this run
        QVERIFY(cacheDir_.isValid());
        qputenv("XDG_CACHE_HOME", QFile::encodeName(cacheDir_.path()));
        qputenv("QSG_RENDER_LOOP", "basic");   // melo's: the scene graph renders on the GUI thread
        QLoggingCategory::setFilterRules(QStringLiteral("qt.opengl.diskcache.debug=true"));
        s_cachePrev = qInstallMessageHandler(countCache);
        qmlRegisterType<VideoSurface>("Melo", 1, 0, "VideoSurface");
        VideoSurface::setSource(&src_);
        view_ = makeView();
        QVERIFY(view_);
        if (!QTest::qWaitForWindowExposed(view_))
            QSKIP("the window system did not expose a window; run on an unlocked desktop");
        if (view_->rendererInterface()->graphicsApi() == QSGRendererInterface::Software)
            QSKIP("software scene graph: no materials to test here");
        surf_ = view_->contentItem()->childItems().value(0)->findChild<QQuickItem*>("s");
        QVERIFY(surf_);
    }
    // The first picture of each format links nothing on the GUI thread: its programs were linked
    // on a thread of their own. A cold link of the media filter held the window 5-8 s (NVIDIA 580).
    void theFirstPictureLinksNoProgramOnTheGuiThread() {
        if (view_->rendererInterface()->graphicsApi() != QSGRendererInterface::OpenGL) QSKIP("not OpenGL");
        QTRY_VERIFY_WITH_TIMEOUT(videoPlanesWarmDone(), 60000);
        const int saved = s_guiSaved.load(), loaded = s_guiLoaded.load();
        show(planar(VideoFormat::NV12, 8, 8, kGrey, kGrey));
        expect(0.5, 0.5, 130, 130, 130);
        show(planar(VideoFormat::I420, 8, 8, kGrey, kGrey));
        expect(0.5, 0.5, 130, 130, 130);
        if (s_anyCached.load() == 0) QSKIP("this OpenGL keeps no program binaries");
        QCOMPARE(s_guiSaved.load() - saved, 0);
        QVERIFY(s_guiLoaded.load() - loaded >= 2);
    }
    void nv12GreyIsLimitedRangeGrey() {
        show(planar(VideoFormat::NV12, 8, 8, kGrey, kGrey));
        expect(0.5, 0.5, 130, 130, 130);
    }
    void nv12RedAndBlueHalves() {
        show(planar(VideoFormat::NV12, 8, 8, kRed, kBlue));
        expect(0.125, 0.5, 255, 0, 0);
        expect(0.875, 0.5, 0, 0, 255);
    }
    void i420RedAndBlueHalves() {
        show(planar(VideoFormat::I420, 8, 8, kRed, kBlue));
        expect(0.125, 0.5, 255, 0, 0);
        expect(0.875, 0.5, 0, 0, 255);
    }
    void fullRangeGreyIsGrey() {
        show(planar(VideoFormat::NV12, 8, 8, kGrey, kGrey, 0, true));
        expect(0.5, 0.5, 128, 128, 128);
    }
    // 161x91 with 15 bytes of luma padding a row: left stays red down to the bottom row
    void paddedOddFramesAreNotSheared() {
        show(planar(VideoFormat::NV12, 161, 91, kRed, kBlue, 15));
        expect(0.125, 0.5, 255, 0, 0);
        expect(0.875, 0.5, 0, 0, 255);
        expect(0.125, 0.94, 255, 0, 0);
        show(planar(VideoFormat::I420, 161, 91, kRed, kBlue, 15));
        expect(0.125, 0.5, 255, 0, 0);
        expect(0.875, 0.5, 0, 0, 255);
        expect(0.125, 0.94, 255, 0, 0);
    }
    // 321x241: odd luma and chroma rows, unpadded (stride 321) and padded (328, chroma 326 / 165)
    void oddWidthFramesKeepTheirRightEdge() {
        for (VideoFormat f : {VideoFormat::NV12, VideoFormat::I420})
            for (int pad : {0, 7}) {
                show(planar(f, 321, 241, kRed, kBlue, pad));
                expect(0.02, 0.5, 255, 0, 0);
                expect(0.98, 0.5, 0, 0, 255);
                expect(0.40, 0.98, 255, 0, 0);
                expect(0.60, 0.98, 0, 0, 255);
                expect(0.98, 0.98, 0, 0, 255);
                expect(0.98, 0.02, 0, 0, 255);
            }
    }
    // red over blue: a flipped upload puts blue on top
    void theTopRowIsTheTop() {
        show(planar(VideoFormat::NV12, 8, 8, kRed, kBlue, 0, false, true));
        expect(0.5, 0.06, 255, 0, 0);
        expect(0.5, 0.94, 0, 0, 255);
        show(planar(VideoFormat::I420, 8, 8, kRed, kBlue, 0, false, true));
        expect(0.5, 0.06, 255, 0, 0);
        expect(0.5, 0.94, 0, 0, 255);
    }
    void aSizeChangeShowsTheNewPicture() {
        show(planar(VideoFormat::NV12, 8, 8, kRed, kRed));
        expect(0.5, 0.5, 255, 0, 0);
        show(planar(VideoFormat::NV12, 16, 8, kBlue, kBlue));
        expect(0.5, 0.5, 0, 0, 255);
        show(planar(VideoFormat::NV12, 8, 8, kGrey, kGrey));
        expect(0.5, 0.5, 130, 130, 130);
    }
    void theCrossfadeBlendsNv12UnderI420() {
        show(planar(VideoFormat::NV12, 8, 8, kGrey, kGrey), planar(VideoFormat::I420, 8, 8, kWhite, kWhite), 0.5);
        expect(0.5, 0.5, 192, 192, 192, 6);
        show(planar(VideoFormat::NV12, 8, 8, kGrey, kGrey), planar(VideoFormat::I420, 8, 8, kWhite, kWhite), 1.0);
        expect(0.5, 0.5, 255, 255, 255);
        show(planar(VideoFormat::NV12, 8, 8, kGrey, kGrey));
        expect(0.5, 0.5, 130, 130, 130);
    }
    // the main picture turns from a texture node into planes mid-fade and stays under it
    void anRgbaMainTurnsPlanarUnderTheFade() {
        show(rgba(8, 8, Qt::red));
        expect(0.5, 0.5, 255, 0, 0);
        const auto in = planar(VideoFormat::I420, 8, 8, kWhite, kWhite);
        show(rgba(8, 8, Qt::black), in, 0.5);
        expect(0.5, 0.5, 128, 128, 128, 6);
        show(planar(VideoFormat::NV12, 8, 8, kGrey, kGrey), in, 0.5);
        expect(0.5, 0.5, 192, 192, 192, 6);
        show(planar(VideoFormat::NV12, 8, 8, kGrey, kGrey));
        expect(0.5, 0.5, 130, 130, 130);
    }
    void itemOpacityFadesThePicture() {
        show(planar(VideoFormat::I420, 8, 8, kWhite, kWhite));
        expect(0.5, 0.5, 255, 255, 255);
        surf_->setProperty("opacity", 0.5);
        expect(0.5, 0.5, 128, 128, 128, 6);
        surf_->setProperty("opacity", 1.0);
        expect(0.5, 0.5, 255, 255, 255);
    }
    // the theme's media filter in the planes' shader: grey takes the red half to its
    // luminance, tint maps it between two colours, and a picture with no filter is as it was
    void theMediaFilterDrawsInTheShader() {
        show(planar(VideoFormat::NV12, 8, 8, kRed, kBlue));
        expect(0.125, 0.5, 255, 0, 0);
        surf_->setProperty("filter", QStringLiteral("5:1:0:0:0:0:0:0:0:0"));
        expect(0.125, 0.5, 77, 77, 77, 4);       // 0.3 of red
        expect(0.875, 0.5, 28, 28, 28, 4);       // 0.11 of blue
        surf_->setProperty("filter", QStringLiteral("12:1:0:0:1:0:1:1:0:0"));   // blue at black, yellow at white
        expect(0.125, 0.5, 77, 77, 178, 4);
        surf_->setProperty("filter", QStringLiteral("4:1:0:0:0:0:0:0:0:0;5:0:0:0:0:0:0:0:0:0"));   // inverted; grey at none
        expect(0.125, 0.5, 0, 255, 255);
        surf_->setProperty("filter", QString());
        expect(0.125, 0.5, 255, 0, 0);
    }
    // A playing video takes every change to its filter, an option past eight (dither's tone, edges)
    // or a chosen colour included, not only the first eight options: each field is its own change
    void everyFilterFieldIsAChange() {
        VideoPlanesMaterial m(nullptr, VideoFormat::NV12);
        const QStringList base = QStringLiteral("10:1:1:2:1:3:1:2:1:1:1:0:1:0:1:0:0.8:1:1:0:0:0:0:0:0:0").split(QLatin1Char(':'));
        const QString colours = QStringLiteral("@c8402a,f2ede0");
        QVERIFY(m.setFilter(mediafilter::parse(base.join(QLatin1Char(':')) + colours)));
        QVERIFY2(!m.setFilter(mediafilter::parse(base.join(QLatin1Char(':')) + colours)), "the same code is no change");
        for (int i = 1; i < base.size(); ++i) {
            QStringList f = base;
            f[i] = QString::number(f[i].toDouble() + (i == 1 ? -0.25 : 0.25));   // opacity stops at 1
            QVERIFY2(m.setFilter(mediafilter::parse(f.join(QLatin1Char(':')) + colours)), qPrintable(QStringLiteral("field %1").arg(i)));
            QVERIFY(m.setFilter(mediafilter::parse(base.join(QLatin1Char(':')) + colours)));
        }
        QVERIFY2(m.setFilter(mediafilter::parse(base.join(QLatin1Char(':')) + QStringLiteral("@1a1a2e,f2ede0"))), "a chosen colour");
    }
    // and draws it: a dither's brightness (past the first eight options) moves a held frame
    void aDitherToneChangeReachesAHeldFrame() {
        show(planar(VideoFormat::NV12, 8, 8, kRed, kBlue));
        // two levels, no texture, sRGB, contrast 1; brightness 0, then +0.5
        surf_->setProperty("filter", QStringLiteral("10:1:1:2:0:3:0:2:1:0:1:0:1:0:1:0:0.8:1:0:0:0:0:0:0:0:0"));
        expect(0.125, 0.5, 255, 0, 0);
        surf_->setProperty("filter", QStringLiteral("10:1:1:2:0:3:0:2:1:0:1:0.5:1:0:1:0:0.8:1:0:0:0:0:0:0:0:0"));
        expect(0.125, 0.5, 255, 255, 255);
        surf_->setProperty("filter", QString());
    }
    // A material whose pipeline does not build draws its frames as RGBA, and the
    // program is tried once, not once a frame. A second window: the first one's RHI
    // has already built the real material.
    void aPipelineThatDoesNotBuildDrawsRgba() {
        VideoPlanesShaderFiles& files = videoPlanesShaderFiles();
        const VideoPlanesShaderFiles real = files;
        files.nv12 = QStringLiteral(":/melo/test/videoplanes_unlinkable.frag.qsb");
        s_linkFails = s_pipelineFails = 0;
        s_prevHandler = qInstallMessageHandler(countFailures);
        QQuickView* other = makeView();
        QVERIFY(other);
        QVERIFY(QTest::qWaitForWindowExposed(other));
        std::swap(view_, other);
        for (int i = 0; i < 4; ++i) {
            auto px = planar(VideoFormat::NV12, 8, 8, i % 2 ? kBlue : kRed, i % 2 ? kRed : kBlue);
            addTwin(px);
            show(px);
            expect(0.125, 0.5, i % 2 ? 0 : 255, 0, i % 2 ? 255 : 0);
            expect(0.875, 0.5, i % 2 ? 255 : 0, 0, i % 2 ? 0 : 255);
        }
        std::swap(view_, other);
        delete other;
        qInstallMessageHandler(s_prevHandler);
        files = real;
        QCOMPARE(s_linkFails, 1);
        QCOMPARE(s_pipelineFails, 0);
    }
    // Quit during a link that outlasts it: the process ends within a second of quit, with quit's code.
    // MELO_WARM_DELAY_MS makes each link 30 s; the child quits 0-400 ms into the warm-up.
    void quitDuringTheWarmUpDoesNotWaitForIt() {
        if (view_->rendererInterface()->graphicsApi() != QSGRendererInterface::OpenGL) QSKIP("not OpenGL");
        int cutShort = 0;
        for (int i = 0; i < 20; ++i) {
            QProcess p;
            QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
            env.insert(QStringLiteral("MELO_WARM_DELAY_MS"), QStringLiteral("30000"));
            p.setProcessEnvironment(env);
            p.setProcessChannelMode(QProcess::MergedChannels);
            p.start(QCoreApplication::applicationFilePath(), {QStringLiteral("--quit-child"), QString::number(i * 20)});
            QVERIFY(p.waitForStarted(5000));
            QElapsedTimer sinceQuit;
            QByteArray out;
            while (p.state() != QProcess::NotRunning && !out.contains("[child] quit")) {
                p.waitForReadyRead(100);
                out += p.readAll();
            }
            if (out.contains("[child] quit")) sinceQuit.start();
            const bool exited = p.waitForFinished(sinceQuit.isValid() ? 5000 : 20000);
            const qint64 ms = sinceQuit.isValid() ? sinceQuit.elapsed() : -1;
            if (!exited) { p.kill(); p.waitForFinished(); }
            out += p.readAll();
            if (out.contains("[child] no warm-up")) QSKIP("this OpenGL links nothing off the GUI thread");
            QVERIFY2(exited, out.constData());
            QVERIFY2(out.contains("[child] quit"), out.constData());
            QVERIFY2(p.exitStatus() == QProcess::NormalExit && p.exitCode() == 7, out.constData());
            QVERIFY2(ms < 1000, qPrintable(QStringLiteral("run %1: %2 ms after quit\n").arg(i).arg(ms) + QString::fromLocal8Bit(out)));
            const bool cut = out.contains("exiting without waiting");
            cutShort += cut;
            qInfo("run %d: exited %lld ms after quit%s", i, static_cast<long long>(ms), cut ? ", mid-link" : "");
        }
        QVERIFY(cutShort > 0);
    }
};

std::atomic<int> TstVideoPlanes::s_guiSaved{0}, TstVideoPlanes::s_guiLoaded{0}, TstVideoPlanes::s_anyCached{0};
QtMessageHandler TstVideoPlanes::s_cachePrev = nullptr;
int TstVideoPlanes::s_linkFails = 0;
int TstVideoPlanes::s_pipelineFails = 0;
QtMessageHandler TstVideoPlanes::s_prevHandler = nullptr;

// The child of quitDuringTheWarmUpDoesNotWaitForIt, quitting as melo's main does: windows go,
// then videoPlanesExitIfLinking, then the application object.
static int quitChild(int argc, char** argv) {
    QGuiApplication app(argc, argv);
    const int afterMs = argc > 2 ? std::atoi(argv[2]) : 0;
    qmlRegisterType<VideoSurface>("Melo", 1, 0, "VideoSurface");
    FakeSource src;
    VideoSurface::setSource(&src);
    auto* view = new QQuickView;
    view->setResizeMode(QQuickView::SizeRootObjectToView);
    QQmlComponent comp(view->engine());
    comp.setData("import QtQuick\nimport Melo 1.0\n"
                 "Item { VideoSurface { anchors.fill: parent; running: true; fit: \"stretch\" } }", QUrl());
    auto* rootItem = qobject_cast<QQuickItem*>(comp.create());
    if (!rootItem) { std::fprintf(stderr, "%s\n", qPrintable(comp.errorString())); return 2; }
    rootItem->setParentItem(view->contentItem());
    view->resize(64, 64);
    rootItem->setSize(QSizeF(64, 64));
    view->show();
    QElapsedTimer t;
    t.start();
    QTimer poll;
    QObject::connect(&poll, &QTimer::timeout, &app, [&] {
        if (!videoPlanesWarmDone()) {
            poll.stop();
            QTimer::singleShot(afterMs, &app, [] { std::printf("[child] quit\n"); std::fflush(stdout); QCoreApplication::exit(7); });
        } else if (t.elapsed() > 10000) {
            std::printf("[child] no warm-up\n");
            QCoreApplication::exit(7);
        }
    });
    poll.start(1);
    const int rc = app.exec();
    delete view;
    videoPlanesExitIfLinking(rc);
    return rc;
}

int main(int argc, char** argv) {
    if (argc > 1 && std::strcmp(argv[1], "--quit-child") == 0) return quitChild(argc, argv);
    QGuiApplication app(argc, argv);
    TstVideoPlanes tc;
    QTEST_SET_MAIN_SOURCE_PATH
    return QTest::qExec(&tc, argc, argv);
}
#include "tst_videoplanes.moc"
