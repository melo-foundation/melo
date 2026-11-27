#include "VisualizerItem.h"
#include "../core/paths.h"
#include "ProjectMWrapper.h"
#include "PcmQueue.h"
#include "../media/MediaFilter.h"

#include <QCoreApplication>
#include <QElapsedTimer>
#include <QDir>
#include <QFileInfo>
#include <QOffscreenSurface>
#include <QOpenGLFramebufferObject>
#include <QOpenGLFunctions>
#include <QOpenGLExtraFunctions>
#include <QOpenGLContext>
#include <QOpenGLShaderProgram>
#include <QOpenGLVertexArrayObject>
#include <QFile>
#include <QQuickOpenGLUtils>
#include <QQuickWindow>
#include <cstdio>
#include <cmath>
#include <cstdlib>

PcmQueue* VisualizerItem::s_pcm = nullptr;
int VisualizerItem::s_engines = 0;

// projectM and its picture. The shared one has a GL context of its own, sharing
// with every window's, so the visualizer keeps its picture as it moves between
// melo, the mini popup and its own window; a projectM in a window's context starts
// again from black in each.
struct VisEngine {
    std::unique_ptr<QOffscreenSurface> surface;   // the GUI thread's to create
    std::unique_ptr<QOpenGLContext> ctx;          // none: the window's own context
    std::unique_ptr<ProjectMWrapper> pm;
    std::unique_ptr<QOpenGLFramebufferObject> fbo;
    bool unshared = false;

    explicit VisEngine(bool own) {
        if (!own) return;
        surface = std::make_unique<QOffscreenSurface>();
        surface->setFormat(QSurfaceFormat::defaultFormat());
        surface->create();
    }
    ~VisEngine() {
        if (!ctx) return;
        QOpenGLContext* was = QOpenGLContext::currentContext();
        QSurface* wasOn = was ? was->surface() : nullptr;
        if (ctx->makeCurrent(surface.get())) {
            pm.reset();
            fbo.reset();
            ctx->doneCurrent();
        }
        if (was && wasOn) was->makeCurrent(wasOn);
    }
    // this engine's context current; false, with the window's still current, when it
    // has none that shares with the window's
    bool enter(QOpenGLContext* win) {
        if (unshared || !surface) return false;
        if (!ctx) {
            ctx = std::make_unique<QOpenGLContext>();
            ctx->setFormat(QSurfaceFormat::defaultFormat());
            ctx->setShareContext(QOpenGLContext::globalShareContext());
            if (!surface->isValid() || !ctx->create() || !QOpenGLContext::areSharing(ctx.get(), win)) {
                std::fprintf(stderr, "[vis] no GL context shared with the windows': the picture restarts in each window\n");
                unshared = true;
                ctx.reset();
                return false;
            }
        }
        if (ctx->makeCurrent(surface.get())) return true;
        win->makeCurrent(win->surface());
        return false;
    }
};

namespace {
// Preset dir: env override -> beside the executable (packaged Windows/portable
// layout) -> dev vendor dir (compiled in) -> installed share dir.
std::string resolvePresetDir() {
    if (const char* env = std::getenv("MELO_PRESETDIR")) return env;
    const QString local = meloAppDir() + "/presets";
    if (QDir(local).exists()) return local.toStdString();
#ifdef MELO_DEV_PRESET_DIR
    if (QDir(QStringLiteral(MELO_DEV_PRESET_DIR)).exists()) return MELO_DEV_PRESET_DIR;
#endif
    return "/usr/share/melo/presets";
}
constexpr const char* kDataDir = "/usr/share/projectM";

// Draws the engine's picture into the item's FBO, in whichever window holds the item.
class PMRenderer : public QQuickFramebufferObject::Renderer {
public:
    explicit PMRenderer(const VisualizerItem* item) : item_(item), shared_(item->engine_) {}

    void synchronize(QQuickFramebufferObject* item) override {
        const QString code = static_cast<VisualizerItem*>(item)->filter();
        if (code != filterCode_) { filterCode_ = code; filter_ = mediafilter::parse(code); }
    }

    QOpenGLFramebufferObject* createFramebufferObject(const QSize& size) override {
        // Window transitions can momentarily hand us zero/negative sizes;
        // a degenerate FBO (and projectM resize) crashes. Clamp to 1x1.
        fbSize_ = QSize(qMax(1, size.width()), qMax(1, size.height()));
        return new QOpenGLFramebufferObject(fbSize_);
    }

    void render() override {
        QOpenGLContext* win = QOpenGLContext::currentContext();
        QSurface* winSurface = win->surface();
        const bool own = shared_->enter(win);
        if (!own && !local_) local_ = std::make_unique<VisEngine>(false);
        VisEngine& e = own ? *shared_ : *local_;
        auto* f = QOpenGLContext::currentContext()->functions();
        if (!e.pm) {
            e.pm = std::make_unique<ProjectMWrapper>(
                fbSize_.width(), fbSize_.height(), resolvePresetDir(), kDataDir);
            ++VisualizerItem::s_engines;
            std::fprintf(stderr, "[vis] projectM ready, playlist=%d\n", e.pm->playlistSize());
            // one built for another window takes the preset and the settings on screen
            const int at = item_->currentIndex_.load();
            if (at >= 0 && item_->presetIdxRequested_.load() < 0) item_->presetIdxRequested_.store(at);
            item_->settingsDirty_.store(true);
        }
        if (!e.fbo || e.fbo->size() != fbSize_) {
            QOpenGLFramebufferObjectFormat fmt;
            fmt.setAttachment(QOpenGLFramebufferObject::CombinedDepthStencil);
            e.fbo = std::make_unique<QOpenGLFramebufferObject>(fbSize_, fmt);
            e.pm->resize(fbSize_.width(), fbSize_.height());
        }
        ProjectMWrapper* pm = e.pm.get();
        if (item_->settingsDirty_.exchange(false)) {
            pm->setBeatSensitivity((float)item_->beatSensitivity_.load());
            pm->setPresetDuration(item_->presetDuration_.load());
            pm->setShuffle(item_->shuffle_.load());
            pm->setPresetLocked(item_->presetLocked_.load());
        }
        if (item_->nextPresetRequested_.exchange(false)) pm->nextPreset();
        if (item_->prevPresetRequested_.exchange(false)) pm->prevPreset();
        const int reqIdx = item_->presetIdxRequested_.exchange(-1);
        if (reqIdx >= 0) pm->playPresetAt(reqIdx);
        if (!item_->presetNamesSent_.exchange(true)) {
            // playlist is render-thread-owned; push display names to the item
            // once for the config panel's preset search
            QStringList names;
            for (const auto& p : pm->presetPaths())
                names << QFileInfo(QString::fromStdString(p)).completeBaseName();
            QMetaObject::invokeMethod(const_cast<VisualizerItem*>(item_), "setPresetNames",
                                      Qt::QueuedConnection, Q_ARG(QStringList, names));
        }
        if (VisualizerItem::s_pcm)
            VisualizerItem::s_pcm->drain([this, pm](const float* d, std::size_t n) {
                pm->feedPcm(d, n);
                if (trace_) {
                    fed_ += n;
                    for (std::size_t i = 0; i < n; ++i) peak_ = std::max(peak_, std::fabs(d[i]));
                }
            });

        const int switched = pm->lastSwitchedPreset();
        if (switched != lastPresetSeen_) {
            lastPresetSeen_ = switched;
            QMetaObject::invokeMethod(const_cast<VisualizerItem*>(item_), "setCurrentPresetIndex",
                                      Qt::QueuedConnection, Q_ARG(int, switched));
        }

        // Rebind the engine's framebuffer: projectM's setup and preset loads leave
        // framebuffer 0 bound, and a frame drawn there never reaches the picture.
        e.fbo->bind();
        f->glDisable(GL_BLEND);
        f->glDisable(GL_SCISSOR_TEST);
        f->glClearColor(0.f, 0.f, 0.f, 1.f);
        f->glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);

        pm->renderFrame();   // patched projectM: outputs to the caller-bound FBO

        // back to the window's context, which reads the picture once it is drawn
        GLsync drawn = nullptr;
        if (own) {
            drawn = QOpenGLContext::currentContext()->extraFunctions()->glFenceSync(GL_SYNC_GPU_COMMANDS_COMPLETE, 0);
            f->glFlush();
            win->makeCurrent(winSurface);
        }
        auto* x = win->extraFunctions();
        if (drawn) {
            x->glWaitSync(drawn, 0, GL_TIMEOUT_IGNORED);
            x->glDeleteSync(drawn);
        }
        // framebuffers are not shared between contexts: this one is the window's
        if (!readFbo_) { x->glGenFramebuffers(1, &readFbo_); readCtx_ = win; }
        x->glBindFramebuffer(GL_READ_FRAMEBUFFER, readFbo_);
        x->glFramebufferTexture2D(GL_READ_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, e.fbo->texture(), 0);
        x->glBindFramebuffer(GL_DRAW_FRAMEBUFFER, framebufferObject()->handle());
        x->glDisable(GL_SCISSOR_TEST);
        // the media filter draws the copy through its shader; without one, a plain blit
        if (filter_.empty() || !drawFiltered(e.fbo->texture()))
            x->glBlitFramebuffer(0, 0, fbSize_.width(), fbSize_.height(), 0, 0, fbSize_.width(), fbSize_.height(),
                                 GL_COLOR_BUFFER_BIT, GL_NEAREST);
        x->glFramebufferTexture2D(GL_READ_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, 0, 0);
        framebufferObject()->bind();

        // projectM trashes GL state; restore it for the Quick scenegraph.
        QQuickOpenGLUtils::resetOpenGLState();
        // continuous animation — but only while the item is on screen AND
        // something is playing (see pumpOn_/playing_ in the header;
        // itemChange() rekicks on re-show, setPlaying() on resume)
        if (item_->pumpOn_.load() && item_->playing_.load()) update();
        // MELO_GEOM_DEBUG: what reached this projectM each 2 s; peak 0 is silence
        if (trace_) {
            ++frames_;
            if (!statClock_.isValid()) statClock_.start();
            if (statClock_.elapsed() >= 2000) {
                std::fprintf(stderr, "[vispcm] %p frames %d fed %zu peak %.3f\n",
                             static_cast<const void*>(this), frames_, fed_, double(peak_));
                frames_ = 0; fed_ = 0; peak_ = 0; statClock_.restart();
            }
        }
    }
    ~PMRenderer() override {
        if (readFbo_ && QOpenGLContext::currentContext() == readCtx_)
            readCtx_->extraFunctions()->glDeleteFramebuffers(1, &readFbo_);
        if (noiseTex_ && QOpenGLContext::currentContext() == noiseCtx_)
            noiseCtx_->functions()->glDeleteTextures(1, &noiseTex_);
        if (trace_) std::fprintf(stderr, "[vispcm] %p gone\n", static_cast<const void*>(this));
    }

private:
    // One full-size pass of the media filter from projectM's texture into the item's FBO
    // (bound for drawing). False when the program would not build: the blit stands in.
    bool drawFiltered(GLuint texture) {
        QOpenGLContext* ctx = QOpenGLContext::currentContext();
        if (!ctx || programFailed_) return false;
        if (!program_) {
            QFile inc(QStringLiteral(":/melo/shaders/mediafilter.glsl"));
            if (!inc.open(QIODevice::ReadOnly)) { programFailed_ = true; return false; }
            const QByteArray head = ctx->isOpenGLES() ? QByteArray("#version 300 es\nprecision highp float;\n")
                                                      : QByteArray("#version 150\n");
            const QByteArray vs = head + "out vec2 vTex;\n"
                "void main() { vec2 p = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1)) * 2.0 - 1.0;\n"
                "  vTex = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }\n";
            const QByteArray fs = head + "in vec2 vTex;\nout vec4 fragColor;\nuniform sampler2D src;\n"
                "uniform vec4 mfKind; uniform vec4 mfOpacity; uniform vec4 mfSize; uniform vec4 mfP2[4]; uniform vec4 mfP3[4];\n"
                "vec3 mfSource(vec2 uv) { return texture(src, uv).rgb; }\n" + inc.readAll() +
                "\nvoid main() { fragColor = vec4(mfApply(mfSource(vTex), vTex), 1.0); }\n";
            program_ = std::make_unique<QOpenGLShaderProgram>();
            if (!program_->addShaderFromSourceCode(QOpenGLShader::Vertex, vs)
                || !program_->addShaderFromSourceCode(QOpenGLShader::Fragment, fs) || !program_->link()) {
                std::fprintf(stderr, "[vis] media filter pass did not build: %s\n", qPrintable(program_->log()));
                program_.reset();
                programFailed_ = true;
                return false;
            }
            vao_ = std::make_unique<QOpenGLVertexArrayObject>();
            vao_->create();
        }
        auto* f = ctx->functions();
        float kinds[4] = {0, 0, 0, 0}, opac[4] = {0, 0, 0, 0};
        QVector4D p2[4], p3[4];
        for (size_t i = 0; i < filter_.size() && i < 4; ++i) {
            kinds[i] = float(filter_[i].kind); opac[i] = filter_[i].opacity;
            p2[i] = filter_[i].p2; p3[i] = filter_[i].p3;
        }
        program_->bind();
        program_->setUniformValue("src", 0);
        program_->setUniformValue("mfKind", QVector4D(kinds[0], kinds[1], kinds[2], kinds[3]));
        program_->setUniformValue("mfOpacity", QVector4D(opac[0], opac[1], opac[2], opac[3]));
        program_->setUniformValue("mfSize", QVector4D(fbSize_.width(), fbSize_.height(), 0, 0));
        program_->setUniformValueArray("mfP2", p2, 4);
        program_->setUniformValueArray("mfP3", p3, 4);
        f->glActiveTexture(GL_TEXTURE0);
        f->glBindTexture(GL_TEXTURE_2D, texture);
        f->glViewport(0, 0, fbSize_.width(), fbSize_.height());
        f->glDisable(GL_BLEND);
        f->glDisable(GL_DEPTH_TEST);
        vao_->bind();
        f->glDrawArrays(GL_TRIANGLE_STRIP, 0, 4);
        vao_->release();
        program_->release();
        return true;
    }
    QString filterCode_;
    std::vector<mediafilter::Layer> filter_;
    std::unique_ptr<QOpenGLShaderProgram> program_;
    std::unique_ptr<QOpenGLVertexArrayObject> vao_;
    bool programFailed_ = false;
    GLuint noiseTex_ = 0;                 // the filter's blue-noise tile, on noiseCtx_
    QOpenGLContext* noiseCtx_ = nullptr;

    const VisualizerItem* item_;
    std::shared_ptr<VisEngine> shared_;
    std::unique_ptr<VisEngine> local_;   // this window's own, when nothing shares
    GLuint readFbo_ = 0;
    QOpenGLContext* readCtx_ = nullptr;
    QSize fbSize_;
    int lastPresetSeen_ = -1;
    const bool trace_ = qEnvironmentVariableIsSet("MELO_GEOM_DEBUG");
    int frames_ = 0;
    std::size_t fed_ = 0;
    float peak_ = 0;
    QElapsedTimer statClock_;
};
} // namespace

VisualizerItem::VisualizerItem() : engine_(std::make_shared<VisEngine>(true)) {
    setMirrorVertically(true);   // GL FBO vs QML y-axis
}

VisualizerItem::~VisualizerItem() = default;

void VisualizerItem::itemChange(ItemChange change, const ItemChangeData& value) {
    if (change == ItemVisibleHasChanged) {   // EFFECTIVE visibility
        pumpOn_.store(value.boolValue);
        if (value.boolValue) update();       // restart the render loop
    }
    QQuickFramebufferObject::itemChange(change, value);
}

QQuickFramebufferObject::Renderer* VisualizerItem::createRenderer() const {
    return new PMRenderer(this);
}
