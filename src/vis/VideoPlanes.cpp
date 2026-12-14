#include "VideoPlanes.h"
#include "VideoColorMatrix.h"
#include <QMatrix4x4>
#include <QQuickWindow>
#include <QSGRendererInterface>
#include <QSGTexture>
#include "BlueNoise64.h"
#include <QFile>
#include <QHash>
#include <QVarLengthArray>
#include <QCoreApplication>
#include <QElapsedTimer>
#include <QOffscreenSurface>
#include <QOpenGLContext>
#include <QPointer>
#include <QThread>
#include <atomic>
#include <chrono>
#include <cstdlib>
#include <thread>
#if defined(__linux__)
#include <sys/resource.h>
#include <unistd.h>
#endif
#include <rhi/qrhi.h>
#include <rhi/qshader.h>
#include <algorithm>
#include <cstdio>
#include <cstring>

namespace {

// One QSGTexture per plane, rebuilt when a plane's size or format moves.
class UploadTextures : public VideoTextures {
public:
    explicit UploadTextures(QQuickWindow* w) : window_(w) {}

    bool update(const VideoPixels& px, QRhi* rhi, QRhiResourceUpdateBatch* batch) override {
        for (int p = 0; p < px.planeCount; ++p) {
            const VideoPlane& pl = px.planes[p];
            const QRhiTexture::Format fmt =
                (px.format == VideoFormat::NV12 && p == 1) ? QRhiTexture::RG8 : QRhiTexture::R8;
            const QSize size(pl.width, pl.height);
            QRhiTexture* rt = tex_[p] ? tex_[p]->rhiTexture() : nullptr;
            if (!rt || rt->pixelSize() != size || rt->format() != fmt) {
                tex_[p].reset();
                rt = rhi->newTexture(fmt, size, 1);
                if (!rt->create()) { delete rt; return false; }
                tex_[p].reset(window_->createTextureFromRhiTexture(rt));   // the wrapper owns rt
                if (!tex_[p]) { delete rt; return false; }
                tex_[p]->setFiltering(QSGTexture::Linear);
                tex_[p]->setHorizontalWrapMode(QSGTexture::ClampToEdge);
                tex_[p]->setVerticalWrapMode(QSGTexture::ClampToEdge);
            }
            // No copy: the material pins the frame until the next sync, past this frame's endFrame().
            QRhiTextureSubresourceUploadDescription sub(QByteArray::fromRawData(
                reinterpret_cast<const char*>(pl.data), pl.stride * pl.height));
            sub.setDataStride(quint32(pl.stride));
            batch->uploadTexture(rt, QRhiTextureUploadDescription(QRhiTextureUploadEntry(0, 0, sub)));
        }
        return true;
    }

    QSGTexture* plane(int i) const override { return i >= 0 && i < 3 ? tex_[i].get() : nullptr; }

private:
    QQuickWindow* window_;
    std::unique_ptr<QSGTexture> tex_[3];
};

}  // namespace

std::unique_ptr<VideoTextures> makeUploadTextures(QQuickWindow* window) {
    return std::make_unique<UploadTextures>(window);
}

const char* videoPlanesUnusable(QQuickWindow* w) {
    if (!w) return "no window";
    if (w->rendererInterface()->graphicsApi() == QSGRendererInterface::Software) return "software scene graph";
    QRhi* rhi = w->rhi();
    if (!rhi) return "no rhi";
    if (!rhi->isTextureFormatSupported(QRhiTexture::R8)) return "no R8 textures";
    if (!rhi->isTextureFormatSupported(QRhiTexture::RG8)) return "no RG8 textures";
    if (!rhi->isFeatureSupported(QRhi::ImageDataStride)) return "no row stride on upload";
    return nullptr;
}

VideoPlanesShaderFiles& videoPlanesShaderFiles() {
    static VideoPlanesShaderFiles files{QStringLiteral(":/melo/shaders/videoplanes.vert.qsb"),
                                        QStringLiteral(":/melo/shaders/videoplanes_nv12.frag.qsb"),
                                        QStringLiteral(":/melo/shaders/videoplanes_i420.frag.qsb")};
    return files;
}

namespace {

QShader loadShader(const QString& file) {
    QFile f(file);
    return f.open(QIODevice::ReadOnly) ? QShader::fromSerialized(f.readAll()) : QShader();
}

// The material's pipeline against a 1x1 target: the program links (or not) here,
// once, instead of failing in the scene graph on every frame.
const char* tryPipeline(QRhi* rhi, VideoFormat format, QShader::Variant variant = QShader::StandardShader) {
    const VideoPlanesShaderFiles& files = videoPlanesShaderFiles();
    const QShader vs = loadShader(files.vert);
    const QShader fs = loadShader(format == VideoFormat::NV12 ? files.nv12 : files.i420);
    if (!vs.isValid() || !fs.isValid()) return "shader missing";
    const QList<QShaderDescription::UniformBlock> blocks = fs.description().uniformBlocks();
    const int ubSize = blocks.isEmpty() ? 16 : blocks.first().size;

    std::unique_ptr<QRhiTexture> target(rhi->newTexture(QRhiTexture::RGBA8, QSize(1, 1), 1, QRhiTexture::RenderTarget));
    std::unique_ptr<QRhiTexture> plane(rhi->newTexture(QRhiTexture::R8, QSize(1, 1)));
    std::unique_ptr<QRhiSampler> sampler(rhi->newSampler(QRhiSampler::Linear, QRhiSampler::Linear, QRhiSampler::None,
                                                         QRhiSampler::ClampToEdge, QRhiSampler::ClampToEdge));
    std::unique_ptr<QRhiBuffer> ubuf(rhi->newBuffer(QRhiBuffer::Dynamic, QRhiBuffer::UniformBuffer, quint32(ubSize)));
    if (!target->create() || !plane->create() || !sampler->create() || !ubuf->create()) return "no resources";
    std::unique_ptr<QRhiTextureRenderTarget> rt(rhi->newTextureRenderTarget({target.get()}));
    std::unique_ptr<QRhiRenderPassDescriptor> rp(rt->newCompatibleRenderPassDescriptor());
    rt->setRenderPassDescriptor(rp.get());
    std::unique_ptr<QRhiShaderResourceBindings> srb(rhi->newShaderResourceBindings());
    QVarLengthArray<QRhiShaderResourceBinding, 6> bindings;
    bindings.append(QRhiShaderResourceBinding::uniformBuffer(
        0, QRhiShaderResourceBinding::VertexStage | QRhiShaderResourceBinding::FragmentStage, ubuf.get()));
    for (const auto& s : fs.description().combinedImageSamplers())
        bindings.append(QRhiShaderResourceBinding::sampledTexture(
            s.binding, QRhiShaderResourceBinding::FragmentStage, plane.get(), sampler.get()));
    srb->setBindings(bindings.cbegin(), bindings.cend());
    std::unique_ptr<QRhiGraphicsPipeline> ps(rhi->newGraphicsPipeline());
    ps->setShaderStages({{QRhiShaderStage::Vertex, vs, variant}, {QRhiShaderStage::Fragment, fs}});
    QRhiVertexInputLayout layout;   // QSGGeometry::defaultAttributes_TexturedPoint2D()
    layout.setBindings({{quint32(4 * sizeof(float))}});
    layout.setAttributes({{0, 0, QRhiVertexInputAttribute::Float2, 0},
                          {0, 1, QRhiVertexInputAttribute::Float2, quint32(2 * sizeof(float))}});
    ps->setVertexInputLayout(layout);
    ps->setTopology(QRhiGraphicsPipeline::TriangleStrip);
    ps->setShaderResourceBindings(srb.get());
    ps->setRenderPassDescriptor(rp.get());
    const char* why = !rt->create() ? "no render target" : !srb->create() ? "no bindings"
                    : !ps->create() ? "pipeline failed" : nullptr;
    ps.reset(); srb.reset(); rt.reset(); rp.reset();
    return why;
}

}  // namespace

namespace {
std::atomic<bool> s_warmBusy{false}, s_warmStop{false};
// a context still linking when the platform goes away crashes: see videoPlanesExitIfLinking
struct WarmThread {
    std::thread t;
    ~WarmThread() { if (t.joinable()) t.join(); }
} s_warm;
}  // namespace

void videoPlanesWarm(QQuickWindow* w) {
    static bool once = false;
    QRhi* rhi = w ? w->rhi() : nullptr;
    if (once || !rhi || rhi->backend() != QRhi::OpenGLES2 || !QOpenGLContext::supportsThreadedOpenGL()) return;
    if (QThread::currentThread() != qApp->thread()) {   // the offscreen surface is the GUI thread's to make
        QMetaObject::invokeMethod(qApp, [p = QPointer<QQuickWindow>(w)] { if (p) videoPlanesWarm(p); });
        return;
    }
    const auto* native = static_cast<const QRhiGles2NativeHandles*>(rhi->nativeHandles());
    if (!native || !native->context) return;
    once = true;
    const QSurfaceFormat format = native->context->format();
    QOffscreenSurface* surface = QRhiGles2InitParams::newFallbackSurface(format);
    s_warmBusy = true;
    // quit links nothing more; the link under way cannot be stopped
    QObject::connect(qApp, &QCoreApplication::aboutToQuit, [] { s_warmStop = true; });
    int delayMs = 0;   // test seam: each link takes this much longer
#if defined(MELO_DEV_SWITCHES) || defined(MELO_VIDEOPLANES_TEST)
    delayMs = qEnvironmentVariableIntValue("MELO_WARM_DELAY_MS");
#endif
    s_warm.t = std::thread([format, surface, delayMs] {
#if defined(__linux__)
        setpriority(PRIO_PROCESS, id_t(gettid()), 19);
#endif
        QElapsedTimer t;
        t.start();
        int linked = 0;
        {
            QRhiGles2InitParams params;
            params.format = format;
            params.fallbackSurface = surface;
            std::unique_ptr<QRhi> own(s_warmStop ? nullptr : QRhi::create(QRhi::OpenGLES2, &params));
            // both vertex variants: a merged batch draws with the batchable one
            if (own)
                for (VideoFormat f : {VideoFormat::NV12, VideoFormat::I420})
                    for (QShader::Variant v : {QShader::StandardShader, QShader::BatchableVertexShader}) {
                        if (s_warmStop) break;
                        if (delayMs > 0) std::this_thread::sleep_for(std::chrono::milliseconds(delayMs));
                        linked += tryPipeline(own.get(), f, v) ? 0 : 1;
                    }
        }
        std::fprintf(stderr, "[video] planes programs linked off the GUI thread: %d in %lld ms\n", linked,
                     static_cast<long long>(t.elapsed()));
        QMetaObject::invokeMethod(qApp, [surface] { delete surface; });
        s_warmBusy = false;
    });
}

bool videoPlanesWarmDone() { return !s_warmBusy.load(); }

void videoPlanesExitIfLinking(int code) {
    if (!s_warm.t.joinable()) return;
    if (!s_warmBusy) { s_warm.t.join(); return; }
    std::fprintf(stderr, "[video] quit: a planes program is still linking; exiting without waiting for it\n");
    std::fflush(nullptr);
    std::_Exit(code);
}

bool videoPlanesBuild(QQuickWindow* w, VideoFormat format) {
    QRhi* rhi = w ? w->rhi() : nullptr;
    if (!rhi || format == VideoFormat::RGBA) return false;
    // per RHI: bit 0 tried, bit 1 builds; NV12 in the low pair, I420 in the next
    static QHash<QRhi*, int> verdicts;
    const int shift = format == VideoFormat::NV12 ? 0 : 2;
    int& v = verdicts[rhi];
    if (!(v >> shift & 1)) {
        const char* why = tryPipeline(rhi, format);
        v |= (why ? 1 : 3) << shift;
        if (why)
            std::fprintf(stderr, "[video] planes %s do not draw on %s (%s): RGBA from here\n",
                         format == VideoFormat::NV12 ? "NV12" : "I420", rhi->backendName(), why);
    }
    return v >> shift & 2;
}

class VideoPlanesShader : public QSGMaterialShader {
public:
    explicit VideoPlanesShader(VideoFormat f) {
        const VideoPlanesShaderFiles& files = videoPlanesShaderFiles();
        setShaderFileName(VertexStage, files.vert);
        setShaderFileName(FragmentStage, f == VideoFormat::NV12 ? files.nv12 : files.i420);
    }

    // The upload happens once a frame, where the render state hands out the update batch.
    bool updateUniformData(RenderState& state, QSGMaterial* newMat, QSGMaterial*) override {
        auto* m = static_cast<VideoPlanesMaterial*>(newMat);
        if (m->uploaded_ != m->serial_) {
            if (!m->textures_) m->textures_ = makeUploadTextures(m->window_);
            if (m->textures_->update(*m->frame_, state.rhi(), state.resourceUpdateBatch()))
                m->uploaded_ = m->serial_;
        }
        // std140: mat4 at 0, mat4 at 64, float at 128, then the filter: kinds at 144,
        // opacities at 160, the frame's size at 176, par2[4] at 192, par3[4] at 256, palette[16] at 320,
        // each layer's first chosen colour at 576 and their counts at 592, par4[4] at 608, par5[4] at 672, par6[4] at 736
        QByteArray* buf = state.uniformData();
        Q_ASSERT(buf->size() >= 800);
        if (state.isMatrixDirty())
            std::memcpy(buf->data(), state.combinedMatrix().constData(), 64);
        // videoColorMatrix is row-major; QMatrix4x4(const float*) reads row-major and
        // constData() is column-major, the layout a GLSL mat4 uniform takes.
        const QMatrix4x4 cm(videoColorMatrix(m->frame_->color).data());
        std::memcpy(buf->data() + 64, cm.constData(), 64);
        float kinds[4] = {0, 0, 0, 0}, opac[4] = {0, 0, 0, 0}, pars[32] = {}, pal[64] = {}, palAt[4], palN[4], p456[48];
        mediafilter::packUniforms(m->filter_, kinds, opac, pars, pars + 16, pal, palAt, palN, p456, p456 + 16, p456 + 32);
        const float size[4] = {float(m->frame_->width), float(m->frame_->height), 0, 0};
        std::memcpy(buf->data() + 144, kinds, 16);
        std::memcpy(buf->data() + 160, opac, 16);
        std::memcpy(buf->data() + 176, size, 16);
        std::memcpy(buf->data() + 192, pars, 128);
        std::memcpy(buf->data() + 320, pal, 256);
        std::memcpy(buf->data() + 576, palAt, 16);
        std::memcpy(buf->data() + 592, palN, 16);
        std::memcpy(buf->data() + 608, p456, 192);
        // the filter's blue-noise tile, uploaded once
        if (!m->noise_) {
            QRhiTexture* rt = state.rhi()->newTexture(QRhiTexture::R8, QSize(64, 64), 1);
            if (rt->create()) {
                m->noise_.reset(m->window_->createTextureFromRhiTexture(rt));
                m->noise_->setFiltering(QSGTexture::Nearest);
                QRhiTextureSubresourceUploadDescription sub(QByteArray::fromRawData(
                    reinterpret_cast<const char*>(mediafilter::kBlueNoise64), 64 * 64));
                sub.setDataStride(64);
                state.resourceUpdateBatch()->uploadTexture(rt, QRhiTextureUploadDescription(QRhiTextureUploadEntry(0, 0, sub)));
            } else delete rt;
        }
        if (state.isOpacityDirty()) {
            const float o = state.opacity();
            std::memcpy(buf->data() + 128, &o, 4);
        }
        return true;
    }

    void updateSampledImage(RenderState&, int binding, QSGTexture** texture,
                            QSGMaterial* newMat, QSGMaterial*) override {
        auto* m = static_cast<VideoPlanesMaterial*>(newMat);
        *texture = binding == 4 ? m->noise_.get() : m->textures_ ? m->textures_->plane(binding - 1) : nullptr;
    }
};

VideoPlanesMaterial::VideoPlanesMaterial(QQuickWindow* window, VideoFormat format)
    : window_(window), format_(format) {}

QSGMaterialType* VideoPlanesMaterial::type() const {
    static QSGMaterialType nv12, i420;
    return format_ == VideoFormat::NV12 ? &nv12 : &i420;
}

QSGMaterialShader* VideoPlanesMaterial::createShader(QSGRendererInterface::RenderMode) const {
    return new VideoPlanesShader(format_);
}

// Two pictures never share a batch: each has its own textures.
int VideoPlanesMaterial::compare(const QSGMaterial* other) const {
    return this == other ? 0 : (this < other ? -1 : 1);
}

bool VideoPlanesMaterial::setFilter(const std::vector<mediafilter::Layer>& layers) {
    std::vector<mediafilter::Layer> l(layers.begin(), layers.begin() + std::min<size_t>(layers.size(), mediafilter::kMaxLayers));
    // every field the uniforms carry: an option past eight (dither's tone, edges) or a chosen
    // colour changed is a change, so a playing video takes it
    auto same = [](const mediafilter::Layer& a, const mediafilter::Layer& b) {
        return a.kind == b.kind && a.opacity == b.opacity && a.p2 == b.p2 && a.p3 == b.p3 && a.p4 == b.p4
            && a.p5 == b.p5 && a.p6 == b.p6 && a.p7 == b.p7 && a.palette == b.palette;
    };
    if (l.size() == filter_.size() && std::equal(l.begin(), l.end(), filter_.begin(), same)) return false;
    filter_ = std::move(l);
    return true;
}

void VideoPlanesMaterial::setFrame(std::shared_ptr<const VideoPixels> frame) {
    if (frame == frame_) return;
    frame_ = std::move(frame);
    ++serial_;
}
