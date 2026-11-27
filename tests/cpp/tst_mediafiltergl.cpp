#include <QtTest>
#include <QFile>
#include <QImage>
#include <QOffscreenSurface>
#include <QOpenGLContext>
#include <QOpenGLExtraFunctions>
#include <QOpenGLShaderProgram>
#include <QOpenGLVertexArrayObject>
#include "MediaFilter.h"
#include "MediaFilterGL.h"

// mediafilter.glsl, the video's and the visualizer's, against the CPU filter the art takes:
// the same picture through both, pixel for pixel.
class TstMediaFilterGL : public QObject {
    Q_OBJECT
    QOpenGLContext ctx_;
    QOffscreenSurface surface_;

    // a picture with every kind of colour in it: hue across, lightness down
    static QImage sample(int w, int h) {
        QImage img(w, h, QImage::Format_RGB32);
        for (int y = 0; y < h; ++y)
            for (int x = 0; x < w; ++x)
                img.setPixelColor(x, y, QColor::fromHslF(float(x) / w, 0.8f, 0.1f + 0.8f * float(y) / (h - 1)));
        return img;
    }
    static QImage blocks(int w, int h) {
        QImage img(w, h, QImage::Format_RGB32);
        for (int y = 0; y < h; ++y)
            for (int x = 0; x < w; ++x)
                img.setPixelColor(x, y, QColor::fromHslF(float(x / 16) / 6, 0.8f, 0.15f + 0.7f * float(y / 12) / 3));
        return img;
    }
    // the GPU's frame, rows as the picture's (GL's row 0 is the picture's row 0 both ways)
    QImage gpu(const QImage& in, const std::vector<mediafilter::Layer>& layers) {
        auto* f = ctx_.extraFunctions();
        const int w = in.width(), h = in.height();
        const QImage src = in.convertToFormat(QImage::Format_RGBA8888);
        GLuint tex = 0, out = 0, fbo = 0;
        f->glGenTextures(1, &tex);
        f->glBindTexture(GL_TEXTURE_2D, tex);
        f->glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
        f->glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
        f->glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, w, h, 0, GL_RGBA, GL_UNSIGNED_BYTE, src.constBits());
        f->glGenTextures(1, &out);
        f->glBindTexture(GL_TEXTURE_2D, out);
        f->glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, w, h, 0, GL_RGBA, GL_UNSIGNED_BYTE, nullptr);
        f->glGenFramebuffers(1, &fbo);
        f->glBindFramebuffer(GL_FRAMEBUFFER, fbo);
        f->glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, out, 0);
        QFile inc(QStringLiteral(MELO_SOURCE_DIR "/src/vis/shaders/mediafilter.glsl"));
        if (!inc.open(QIODevice::ReadOnly)) return {};
        const QByteArray head = ctx_.isOpenGLES() ? QByteArray("#version 300 es\nprecision highp float;\n") : QByteArray("#version 150\n");
        QOpenGLShaderProgram p;
        if (!p.addShaderFromSourceCode(QOpenGLShader::Vertex, mediafilter::glVertexSource(head))
            || !p.addShaderFromSourceCode(QOpenGLShader::Fragment, mediafilter::glFragmentSource(head, inc.readAll()))
            || !p.link()) {
            qWarning("%s", qPrintable(p.log()));
            return {};
        }
        p.bind();
        const GLuint noise = mediafilter::glNoiseTexture(f);
        f->glActiveTexture(GL_TEXTURE1);
        f->glBindTexture(GL_TEXTURE_2D, noise);
        f->glActiveTexture(GL_TEXTURE0);
        f->glBindTexture(GL_TEXTURE_2D, tex);
        p.setUniformValue("src", 0);
        p.setUniformValue("mfNoise", 1);
        mediafilter::glSetUniforms(p, layers, QSize(w, h));
        f->glViewport(0, 0, w, h);
        QOpenGLVertexArrayObject vao;
        vao.create();
        vao.bind();
        f->glDrawArrays(GL_TRIANGLE_STRIP, 0, 4);
        QImage got(w, h, QImage::Format_RGBA8888);
        f->glReadPixels(0, 0, w, h, GL_RGBA, GL_UNSIGNED_BYTE, got.bits());
        f->glBindFramebuffer(GL_FRAMEBUFFER, ctx_.defaultFramebufferObject());
        f->glDeleteFramebuffers(1, &fbo);
        GLuint ts[3] = {tex, out, noise};
        f->glDeleteTextures(3, ts);
        return got.convertToFormat(QImage::Format_RGB32);
    }
    // pixels that differ, and the worst channel difference among them
    static QPair<int, int> diff(const QImage& a, const QImage& b) {
        int n = 0, worst = 0;
        for (int y = 0; y < a.height(); ++y)
            for (int x = 0; x < a.width(); ++x) {
                const QRgb p = a.pixel(x, y), q = b.pixel(x, y);
                const int d = std::max({std::abs(qRed(p) - qRed(q)), std::abs(qGreen(p) - qGreen(q)), std::abs(qBlue(p) - qBlue(q))});
                if (d > 2) ++n;
                worst = std::max(worst, d);
            }
        return {n, worst};
    }

private slots:
    void initTestCase() {
        surface_.create();
        if (!ctx_.create() || !ctx_.makeCurrent(&surface_)) QSKIP("no OpenGL context here");
    }
    void cleanupTestCase() { ctx_.doneCurrent(); }
    void paletteMatchesTheCpu_data() {
        QTest::addColumn<QString>("code");
        QTest::newRow("four, no dither") << QStringLiteral("13:1:4:0:1:0:0:0:0:0@1a1a2e,e94560,f5d76e,f0f0f0");
        QTest::newRow("sixteen") << QStringLiteral("13:1:16:0:1:0:0:0:0:0@000000,1d2b53,7e2553,008751,ab5236,5f574f,c2c3c7,fff1e8,ff004d,ffa300,ffec27,00e436,29adff,83769c,ff77a8,ffccaa");
        QTest::newRow("two, ordered") << QStringLiteral("13:1:2:1:2:0:0:0:0:0@202020,e0e0e0");
        QTest::newRow("after grey") << QStringLiteral("5:1:0:0:0:0:0:0:0:0;13:1:3:1:1:0:0:0:0:0@000000,808080,ffffff");
        // posterize's styles: bands, poster, grain (blue noise), the nearest chosen colour
        QTest::newRow("posterize bands") << QStringLiteral("2:1:4:0:4:0:0:0:0:0");
        QTest::newRow("posterize poster") << QStringLiteral("2:1:4:1:4:0:0:0:0:0");
        QTest::newRow("posterize grain") << QStringLiteral("2:1:4:2:4:0:0:0:0:0");
        QTest::newRow("posterize colours") << QStringLiteral("2:1:4:3:3:0:0:0:0:0@1a1a2e,e94560,f0f0f0");
        // dither, one dot a pixel: levels against blue noise, chosen colours against Bayer
        QTest::newRow("dither levels, blue noise") << QStringLiteral("10:1:1:2:1:3:1:2:1.25:0");
        QTest::newRow("dither chosen, bayer") << QStringLiteral("10:1:1:4:1:0:1:2:1.25:1@0a0a0a,4c4c4c,9b9b9b,f2f2f2");
        // match by lightness, sRGB and hue, with levels, a midtone curve and brightness
        const QString tone = QStringLiteral("10:1:1:4:1:3:1:2:1.25:1:%1:0.05:1.3:0.08:0.92:0:0.8:1@1a1a2e,c8402a,e8b04a,f2ede0");
        QTest::newRow("dither, lightness") << tone.arg(0);
        QTest::newRow("dither, colour") << tone.arg(1);
        QTest::newRow("dither, RGB") << tone.arg(2);
        QTest::newRow("dither, hue") << tone.arg(3);
        // edges: the dither eased at the picture's edges, levels and chosen colours
        QTest::newRow("dither levels, edges") << QStringLiteral("10:1:1:2:1:3:0:2:1:0:1:0:1:0:1:0:0.8:1:1:0:0:0:0:0:0:0");
        QTest::newRow("dither chosen, bayer, edges")
            << QStringLiteral("10:1:1:4:1:0:1:2:1.25:1:1:0.05:1.3:0.08:0.92:0:0.8:1:0.7:0:0:0:0:0:0:0@1a1a2e,c8402a,e8b04a,f2ede0");
        // depth: levels a channel, and the nearest of a fixed palette by each match
        QTest::newRow("depth 3-3-2") << QStringLiteral("14:1:1:1:0:0:8:8:4:0");
        QTest::newRow("depth high colour 16") << QStringLiteral("14:1:1:1:0:0:32:64:32:0");
        const QString ega = QStringLiteral("@000000,0000aa,00aa00,00aaaa,aa0000,aa00aa,aa5500,aaaaaa,555555,5555ff,55ff55,55ffff,ff5555,ff55ff,ffff55,ffffff");
        QTest::newRow("depth EGA, colour") << QStringLiteral("14:1:0:1:0:0:0:0:0:0") + ega;
        QTest::newRow("depth EGA, RGB") << QStringLiteral("14:1:0:2:0:0:0:0:0:0") + ega;
        QTest::newRow("depth EGA, hue") << QStringLiteral("14:1:0:3:0:0:0:0:0:0") + ega;
        QTest::newRow("depth CGA") << QStringLiteral("14:1:0:1:0:0:0:0:0:0@000000,55ffff,ff55ff,ffffff");
        // a dither fed by the depth over it: its colours, and its levels a channel (p6.yzw)
        QTest::newRow("dither fed EGA, bayer") << QStringLiteral("10:1:1:16:1:0:1:2:1:1:1:0:1:0:1:0:0.8:1:0:0:0:0:0:0:0:0") + ega
                                              + QStringLiteral(";14:1:0:1:0:0:0:0:0:0") + ega;
        QTest::newRow("dither fed 3-3-2, bayer") << QStringLiteral("10:1:1:2:1:0:1:2:1:0:1:0:1:0:1:0:0.8:1:0:8:8:4:0:0:0:0;14:1:1:1:0:0:8:8:4:0");
        QTest::newRow("dither levels, toned") << QStringLiteral("10:1:1:2:0.8:0:1:2:1.5:0:1:-0.1:0.7:0.1:0.85:0:0.8:1");
    }
    void paletteMatchesTheCpu() {   // and every kind that takes chosen colours or the noise
        QFETCH(QString, code);
        const auto layers = mediafilter::parse(code);
        QVERIFY(!layers.empty());
        // the edges rows on a picture with hard steps in it: blocks of hue and lightness
        const QImage in = QString::fromLatin1(QTest::currentDataTag()).contains(QLatin1String("edges")) ? blocks(96, 48) : sample(96, 48), cpu = mediafilter::apply(in, layers), gl = gpu(in, layers);
        QVERIFY(!gl.isNull());
        const auto d = diff(cpu, gl);
        qInfo("%d of %d pixels differ, worst %d", d.first, in.width() * in.height(), d.second);
        // a pixel on the line between two colours can go either way; a hundredth may
        QVERIFY2(d.first <= in.width() * in.height() / 100,
                 qPrintable(QStringLiteral("%1 of %2 pixels differ, worst %3").arg(d.first).arg(in.width() * in.height()).arg(d.second)));
    }
};
QTEST_MAIN(TstMediaFilterGL)
#include "tst_mediafiltergl.moc"
