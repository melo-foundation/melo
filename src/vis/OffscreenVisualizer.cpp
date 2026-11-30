#include "OffscreenVisualizer.h"
#include "../core/paths.h"
#include "ProjectMWrapper.h"
#include "PcmQueue.h"
#include "VisualizerItem.h"
#include "VisualizerSafe.h"
#include "../media/MediaFilter.h"
#include "MediaFilterGL.h"

#include <QCoreApplication>
#include <QDir>
#include <QElapsedTimer>
#include <QFile>
#include <QFileInfo>
#include <QOffscreenSurface>
#include <QOpenGLContext>
#include <QOpenGLExtraFunctions>
#include <QOpenGLFramebufferObject>
#include <QOpenGLFunctions>
#include <QOpenGLShaderProgram>
#include <QOpenGLVertexArrayObject>
#include <QQuickWindow>
#include <rhi/qrhi.h>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <functional>
#include <memory>

void VisualizerStatus::setUnavailable(const QString& why) {
    if (!available_ && reason_ == why) return;
    available_ = false;
    reason_ = why;
    emit availableChanged();
}

namespace {
QString g_configDir;

std::string presetDir() {
    if (const char* env = std::getenv("MELO_PRESETDIR")) return env;
    const QString local = meloAppDir() + "/presets";
    if (QDir(local).exists()) return local.toStdString();
#ifdef MELO_DEV_PRESET_DIR
    if (QDir(QStringLiteral(MELO_DEV_PRESET_DIR)).exists()) return MELO_DEV_PRESET_DIR;
#endif
    return "/usr/share/melo/presets";
}

// good frames before the crash marker goes: about 0.5 s
constexpr int kGoodFrames = 30;
// a picture that stays black this long while the music has signal is a failed one
constexpr qint64 kBlackMs = 8000;
}

// Owns the OpenGL side; lives on the visualizer's thread and is only ever called there.
class VisWorker : public QObject {
public:
    VisWorker(QOffscreenSurface* surface, QPointer<OffscreenVisualizer> item,
              std::shared_ptr<std::atomic<bool>> alive, std::shared_ptr<std::atomic<bool>> abandoned,
              QString configDir)
        : surface_(surface), item_(item), alive_(std::move(alive)),
          abandoned_(std::move(abandoned)), configDir_(std::move(configDir)) {}

    std::atomic<bool> pending{false};

    void render(QSize size, const QString& filterCode) {
        QElapsedTimer took;
        took.start();
        if (alive_->load(std::memory_order_acquire))
            renderOne(size, filterCode);
        pending.store(false);
        // MELO_GEOM_DEBUG: frames drawn each 2 s and what one costs this thread
        if (trace_) {
            ++frames_;
            busyNs_ += took.nsecsElapsed();
            if (!statClock_.isValid()) statClock_.start();
            if (statClock_.elapsed() >= 2000) {
                std::fprintf(stderr, "[visoff] frames %d, %.2f ms each at %dx%d\n", frames_,
                             busyNs_ / 1e6 / qMax(1, frames_), size.width(), size.height());
                frames_ = 0; busyNs_ = 0; statClock_.restart();
            }
        }
    }
    void apply(const std::function<void(ProjectMWrapper&)>& op) {
        if (pm_) op(*pm_);
        else queued_.push_back(op);
    }
    void resetBlackWatch() {
        blackClock_.invalidate();
        lastFrameClock_.invalidate();
        signalClock_.invalidate();
    }
    // the GL objects go with the context current, here, before the thread ends
    void shutdown() {
        if (ctx_ && ctx_->makeCurrent(surface_)) {
            pm_.reset();
            scene_.reset();
            out_.reset();
            program_.reset();
            vao_.reset();
            if (noise_) ctx_->functions()->glDeleteTextures(1, &noise_);
            ctx_->doneCurrent();
        }
        ctx_.reset();
        bufs_[0] = QImage();
        bufs_[1] = QImage();
        // clean teardown proves the driver did not crash or hang (covers paused / brief peeks)
        if (markerArmed_ && !abandoned_->load(std::memory_order_acquire)) {
            VisualizerSafe::cleared(configDir_);
            markerArmed_ = false;
        }
    }

private:
    void fail(const QString& why) {
        if (failed_) return;
        failed_ = true;
        std::fprintf(stderr, "[vis] offscreen visualizer off: %s\n", qPrintable(why));
        // a failure it saw is not a crash: the next start tries again
        if (markerArmed_ && !abandoned_->load(std::memory_order_acquire)) {
            VisualizerSafe::cleared(configDir_);
            markerArmed_ = false;
        }
        if (!alive_->load(std::memory_order_acquire)) return;
        QCoreApplication* app = QCoreApplication::instance();
        if (!app) return;
        auto alive = alive_;
        QMetaObject::invokeMethod(app, [alive, why] {
            if (alive->load(std::memory_order_acquire))
                VisualizerStatus::instance()->setUnavailable(why);
        }, Qt::QueuedConnection);
    }

    bool start() {
        VisualizerSafe::begin(configDir_);
        markerArmed_ = true;
        ctx_ = std::make_unique<QOpenGLContext>();
        QSurfaceFormat fmt = QSurfaceFormat::defaultFormat();
        fmt.setAlphaBufferSize(0);
        ctx_->setFormat(fmt);
        if (!ctx_->create()) { fail(QStringLiteral("no OpenGL context")); return false; }
        if (!ctx_->makeCurrent(surface_)) { fail(QStringLiteral("its OpenGL context will not start")); return false; }
        const QSurfaceFormat got = ctx_->format();
        if (got.majorVersion() < 3 || (got.majorVersion() == 3 && got.minorVersion() < 3)) {
            fail(QStringLiteral("OpenGL %1.%2 is below 3.3").arg(got.majorVersion()).arg(got.minorVersion()));
            return false;
        }
        auto* f = ctx_->functions();
        auto str = [f](GLenum e) { return QString::fromUtf8(reinterpret_cast<const char*>(f->glGetString(e))); };
        VisualizerSafe::setDriver(configDir_, {str(GL_VENDOR), str(GL_RENDERER), str(GL_VERSION)});
        std::fprintf(stderr, "[vis] offscreen OpenGL: %s / %s / %s\n", qPrintable(str(GL_VENDOR)),
                     qPrintable(str(GL_RENDERER)), qPrintable(str(GL_VERSION)));
        return true;
    }

    void renderOne(QSize size, const QString& filterCode) {
        if (failed_ || !alive_->load(std::memory_order_acquire) || size.isEmpty()) return;
        if (!ctx_ && !start()) return;
        if (!ctx_->makeCurrent(surface_)) { fail(QStringLiteral("its OpenGL context was lost")); return; }
        auto* f = ctx_->functions();
        if (!pm_) {
            pm_ = std::make_unique<ProjectMWrapper>(size.width(), size.height(), presetDir(), "/usr/share/projectM");
            if (!pm_->ok()) { pm_.reset(); fail(QStringLiteral("projectM did not start")); return; }
            std::fprintf(stderr, "[vis] projectM ready offscreen, playlist=%d\n", pm_->playlistSize());
            ++VisualizerItem::s_engines;
            for (const auto& op : queued_) op(*pm_);
            queued_.clear();
            QStringList names;
            for (const auto& p : pm_->presetPaths()) names << QFileInfo(QString::fromStdString(p)).completeBaseName();
            post([names](OffscreenVisualizer* v) { v->presetNamesArrived(names); });
        }
        if (!scene_ || scene_->size() != size) {
            QOpenGLFramebufferObjectFormat fmt;
            fmt.setAttachment(QOpenGLFramebufferObject::CombinedDepthStencil);
            scene_ = std::make_unique<QOpenGLFramebufferObject>(size, fmt);
            out_ = std::make_unique<QOpenGLFramebufferObject>(size);
            if (!scene_->isValid() || !out_->isValid()) { fail(QStringLiteral("its framebuffer is incomplete")); return; }
            pm_->resize(size.width(), size.height());
        }
        if (filterCode != filterCode_) { filterCode_ = filterCode; filter_ = mediafilter::parse(filterCode); }

        float peak = 0;
        if (VisualizerItem::s_pcm)
            VisualizerItem::s_pcm->drain([this, &peak](const float* d, std::size_t n) {
                pm_->feedPcm(d, n);
                for (std::size_t i = 0; i < n; ++i) peak = std::max(peak, std::fabs(d[i]));
            });
        const int switched = pm_->lastSwitchedPreset();
        if (switched != lastSwitched_) {
            lastSwitched_ = switched;
            post([switched](OffscreenVisualizer* v) { v->presetSwitched(switched); });
        }

        // projectM's setup and preset loads leave framebuffer 0 bound: rebind before each frame
        scene_->bind();
        f->glViewport(0, 0, size.width(), size.height());
        f->glDisable(GL_BLEND);
        f->glDisable(GL_SCISSOR_TEST);
        f->glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
        f->glClearColor(0.f, 0.f, 0.f, 1.f);
        f->glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
        pm_->renderFrame();

        QOpenGLFramebufferObject* read = scene_.get();
        if (!filter_.empty()) {
            out_->bind();
            if (drawFiltered(scene_->texture(), size)) read = out_.get();
        }
        read->bind();
        // ping-pong buffer pair: reuse pre-allocated memory when detached instead of allocating per frame
        if (!bufs_[bufIdx_].isDetached() && bufs_[bufIdx_ ^ 1].isDetached()) bufIdx_ ^= 1;
        QImage& buf = bufs_[bufIdx_];
        bufIdx_ ^= 1;
        if (buf.size() != size || buf.format() != QImage::Format_RGBA8888)
            buf = QImage(size, QImage::Format_RGBA8888);
        // drain benign GL errors left by glewInit or presets so glReadPixels checks only itself
        while (f->glGetError() != GL_NO_ERROR) {}
        f->glPixelStorei(GL_PACK_ALIGNMENT, 4);
        f->glReadPixels(0, 0, size.width(), size.height(), GL_RGBA, GL_UNSIGNED_BYTE, buf.bits());
        if (f->glGetError() != GL_NO_ERROR) {
            read->release();
            fail(QStringLiteral("reading its picture failed"));
            return;
        }
        read->release();

        watchBlack(buf, peak);
        if (failed_) return;
        if (++goodFrames_ == kGoodFrames && markerArmed_) {
            VisualizerSafe::cleared(configDir_);
            markerArmed_ = false;
        }
        const QImage img = buf;
        post([img](OffscreenVisualizer* v) { v->frameArrived(img); });
    }

    // 16 points of the picture; all black for kBlackMs while the music has signal is a failure
    void watchBlack(const QImage& img, float peak) {
        // ignore gaps > 1 s between frames (hidden, paused, minimized, sleep)
        if (lastFrameClock_.isValid() && lastFrameClock_.elapsed() > 1000) blackClock_.invalidate();
        lastFrameClock_.restart();
        if (peak >= 0.02f) signalClock_.restart();
        if (!signalClock_.isValid() || signalClock_.elapsed() >= 1000) {
            blackClock_.invalidate();
            return;
        }
        bool black = true;
        for (int iy = 1; iy <= 4 && black; ++iy)
            for (int ix = 1; ix <= 4 && black; ++ix) {
                const QRgb p = img.pixel(img.width() * ix / 5, img.height() * iy / 5);
                black = qRed(p) <= 2 && qGreen(p) <= 2 && qBlue(p) <= 2;
            }
        if (!black) { blackClock_.invalidate(); return; }
        if (!blackClock_.isValid()) blackClock_.start();
        else if (blackClock_.elapsed() > kBlackMs) fail(QStringLiteral("its picture stays black"));
    }

    // the theme's media filter from projectM's texture into the bound framebuffer
    bool drawFiltered(GLuint texture, QSize size) {
        if (programFailed_) return false;
        auto* f = ctx_->functions();
        if (!program_) {
            QFile inc(QStringLiteral(":/melo/shaders/mediafilter.glsl"));
            if (!inc.open(QIODevice::ReadOnly)) { programFailed_ = true; return false; }
            const QByteArray head = ctx_->isOpenGLES() ? QByteArray("#version 300 es\nprecision highp float;\n")
                                                       : QByteArray("#version 150\n");
            program_ = std::make_unique<QOpenGLShaderProgram>();
            if (!program_->addShaderFromSourceCode(QOpenGLShader::Vertex, mediafilter::glVertexSource(head))
                || !program_->addShaderFromSourceCode(QOpenGLShader::Fragment, mediafilter::glFragmentSource(head, inc.readAll()))
                || !program_->link()) {
                std::fprintf(stderr, "[vis] media filter pass did not build: %s\n", qPrintable(program_->log()));
                program_.reset();
                programFailed_ = true;
                return false;
            }
            vao_ = std::make_unique<QOpenGLVertexArrayObject>();
            vao_->create();
            noise_ = mediafilter::glNoiseTexture(f);
        }
        program_->bind();
        program_->setUniformValue("src", 0);
        program_->setUniformValue("mfNoise", 1);
        mediafilter::glSetUniforms(*program_, filter_, size);
        f->glActiveTexture(GL_TEXTURE1);
        f->glBindTexture(GL_TEXTURE_2D, noise_);
        f->glActiveTexture(GL_TEXTURE0);
        f->glBindTexture(GL_TEXTURE_2D, texture);
        f->glViewport(0, 0, size.width(), size.height());
        f->glDisable(GL_BLEND);
        f->glDisable(GL_SCISSOR_TEST);
        f->glDisable(GL_DEPTH_TEST);
        f->glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
        vao_->bind();
        f->glDrawArrays(GL_TRIANGLE_STRIP, 0, 4);
        vao_->release();
        program_->release();
        return true;
    }

    // a call on the item, on the GUI thread, if it is still there
    template <class F> void post(F&& fn) {
        if (!alive_->load(std::memory_order_acquire)) return;
        QCoreApplication* app = QCoreApplication::instance();
        if (!app) return;
        QPointer<OffscreenVisualizer> item = item_;
        auto alive = alive_;
        QMetaObject::invokeMethod(app, [alive, item, fn = std::forward<F>(fn)] {
            if (alive->load(std::memory_order_acquire) && item) fn(item.data());
        }, Qt::QueuedConnection);
    }

    QOffscreenSurface* surface_;
    QPointer<OffscreenVisualizer> item_;
    std::shared_ptr<std::atomic<bool>> alive_;
    std::shared_ptr<std::atomic<bool>> abandoned_;
    QString configDir_;
    std::unique_ptr<QOpenGLContext> ctx_;
    std::unique_ptr<ProjectMWrapper> pm_;
    std::unique_ptr<QOpenGLFramebufferObject> scene_, out_;
    std::unique_ptr<QOpenGLShaderProgram> program_;
    std::unique_ptr<QOpenGLVertexArrayObject> vao_;
    QImage bufs_[2];
    int bufIdx_ = 0;
    GLuint noise_ = 0;
    bool programFailed_ = false;
    bool failed_ = false;
    bool markerArmed_ = false;
    QString filterCode_;
    std::vector<mediafilter::Layer> filter_;
    std::vector<std::function<void(ProjectMWrapper&)>> queued_;
    int lastSwitched_ = -1;
    int goodFrames_ = 0;
    QElapsedTimer blackClock_;
    QElapsedTimer lastFrameClock_;
    QElapsedTimer signalClock_;
    const bool trace_ = qEnvironmentVariableIsSet("MELO_GEOM_DEBUG");
    int frames_ = 0;
    qint64 busyNs_ = 0;
    QElapsedTimer statClock_;
};

namespace {
// Uploads the newest frame into the item's texture; the item asks for the next as it takes one,
// so projectM draws at most once per window frame.
class OffscreenRenderer : public QQuickRhiItemRenderer {
public:
    void initialize(QRhiCommandBuffer*) override {
        hasFrame_ = false;
        cleared_ = false;
        const QSize ps = colorTexture() ? colorTexture()->pixelSize() : QSize();
        if (ps != lastTexSize_) {
            lastTexSize_ = ps;
            needsReset_ = true;
            update();
        }
    }
    void synchronize(QQuickRhiItem* item) override {
        auto* v = static_cast<OffscreenVisualizer*>(item);
        const QImage f = v->takeFrame();
        if (!f.isNull()) {
            next_ = f;
            lastGood_ = f;
        } else if (lastGood_.isNull()) {
            lastGood_ = v->lastFrame();
        }
        if (needsReset_) {
            needsReset_ = false;
            v->resetAsked();
        }
        const QSize texSize = colorTexture() ? colorTexture()->pixelSize() : v->effectiveColorBufferSize();
        if (!texSize.isEmpty()) v->askFrame(texSize);
    }
    void render(QRhiCommandBuffer* cb) override {
        QRhiTexture* t = colorTexture();
        if (t && !next_.isNull() && next_.size() == t->pixelSize()) {
            QRhiResourceUpdateBatch* u = rhi()->nextResourceUpdateBatch();
            u->uploadTexture(t, next_);
            cb->resourceUpdate(u);
            hasFrame_ = true;
            cleared_ = false;
            next_ = QImage();
        } else if (t && !hasFrame_ && !lastGood_.isNull()) {
            // keep the last valid picture across resize/reparent instead of flashing black
            const QImage fill = lastGood_.size() == t->pixelSize()
                ? lastGood_
                : lastGood_.scaled(t->pixelSize(), Qt::IgnoreAspectRatio, Qt::FastTransformation);
            QRhiResourceUpdateBatch* u = rhi()->nextResourceUpdateBatch();
            u->uploadTexture(t, fill);
            cb->resourceUpdate(u);
            hasFrame_ = true;
            cleared_ = false;
        } else if (!hasFrame_ && !cleared_) {
            // a new texture holds nothing yet: black until its first frame
            cb->beginPass(renderTarget(), QColor(Qt::black), {1.0f, 0});
            cb->endPass();
            cleared_ = true;
        }
        next_ = QImage();
    }
private:
    QImage next_;
    QImage lastGood_;
    QSize lastTexSize_;
    bool hasFrame_ = false;
    bool cleared_ = false;
    bool needsReset_ = true;
};
}

void OffscreenVisualizer::setConfigDir(const QString& dir) { g_configDir = dir; }

OffscreenVisualizer::OffscreenVisualizer() {
    setMirrorVertically(true);   // OpenGL reads its picture bottom row first
    surface_ = new QOffscreenSurface;
    QSurfaceFormat fmt = QSurfaceFormat::defaultFormat();
    fmt.setAlphaBufferSize(0);
    surface_->setFormat(fmt);
    surface_->create();
    thread_ = new QThread;
    thread_->setObjectName(QStringLiteral("melo-visualizer"));
    worker_ = new VisWorker(surface_, QPointer<OffscreenVisualizer>(this), alive_, abandoned_, g_configDir);
    worker_->moveToThread(thread_);
    thread_->start();
}

OffscreenVisualizer::~OffscreenVisualizer() {
    alive_->store(false, std::memory_order_release);
    VisWorker* w = worker_;
    QMetaObject::invokeMethod(w, [w] { w->shutdown(); }, Qt::QueuedConnection);
    thread_->quit();
    // a driver stuck in a call keeps its thread: melo leaves it rather than abort on ~QThread
    if (thread_->wait(2000)) {
        delete worker_;
        delete thread_;
        delete surface_;
    } else {
        abandoned_->store(true, std::memory_order_release);
        std::fprintf(stderr, "[vis] offscreen visualizer thread did not stop; left running\n");
    }
}

QQuickRhiItemRenderer* OffscreenVisualizer::createRenderer() { return new OffscreenRenderer; }

void OffscreenVisualizer::itemChange(ItemChange change, const ItemChangeData& value) {
    if (change == ItemVisibleHasChanged) {
        if (value.boolValue) {
            update();
        } else {
            VisWorker* w = worker_;
            QMetaObject::invokeMethod(w, [w] { w->resetBlackWatch(); }, Qt::QueuedConnection);
        }
    }
    QQuickRhiItem::itemChange(change, value);
}

QImage OffscreenVisualizer::takeFrame() {
    QMutexLocker lock(&frameLock_);
    QImage f = frame_;
    frame_ = QImage();
    return f;
}

QImage OffscreenVisualizer::lastFrame() const {
    QMutexLocker lock(&frameLock_);
    return lastFrame_;
}

void OffscreenVisualizer::resetAsked() {
    askedSize_ = QSize();
    forceFrame_ = true;
}

void OffscreenVisualizer::askFrame(QSize size) {
    if (!isVisible() || size.isEmpty()) return;
    // paused: one frame for a new size, filter, or preset switch, then the picture stays
    if (!playing_ && !forceFrame_ && size == askedSize_ && filter_ == askedFilter_) return;
    if (worker_->pending.exchange(true)) return;
    forceFrame_ = false;
    askedSize_ = size;
    askedFilter_ = filter_;
    VisWorker* w = worker_;
    const QString code = filter_;
    QMetaObject::invokeMethod(w, [w, size, code] { w->render(size, code); }, Qt::QueuedConnection);
}

void OffscreenVisualizer::frameArrived(const QImage& img) {
    {
        QMutexLocker lock(&frameLock_);
        frame_ = img;
        lastFrame_ = img;
    }
    update();
}

void OffscreenVisualizer::presetNamesArrived(const QStringList& names) {
    presetNames_ = names;
    emit presetNamesChanged();
}

void OffscreenVisualizer::presetSwitched(int index) {
    const QString name = presetNames_.value(index);
    if (name == currentPreset_) return;
    currentPreset_ = name;
    emit currentPresetChanged();
}

void OffscreenVisualizer::setFilter(const QString& code) {
    if (code == filter_) return;
    filter_ = code;
    emit filterChanged();
    update();
}

void OffscreenVisualizer::setPlaying(bool on) {
    const bool was = playing_;
    playing_ = on;
    if (on && !was) {
        update();
    } else if (!on && was) {
        VisWorker* w = worker_;
        QMetaObject::invokeMethod(w, [w] { w->resetBlackWatch(); }, Qt::QueuedConnection);
    }
}

void OffscreenVisualizer::nextPreset() {
    VisWorker* w = worker_;
    QMetaObject::invokeMethod(w, [w] { w->apply([](ProjectMWrapper& pm) { pm.nextPreset(); }); }, Qt::QueuedConnection);
    forceFrame_ = true;
    update();
}
void OffscreenVisualizer::prevPreset() {
    VisWorker* w = worker_;
    QMetaObject::invokeMethod(w, [w] { w->apply([](ProjectMWrapper& pm) { pm.prevPreset(); }); }, Qt::QueuedConnection);
    forceFrame_ = true;
    update();
}
void OffscreenVisualizer::playPresetAt(int i) {
    VisWorker* w = worker_;
    QMetaObject::invokeMethod(w, [w, i] { w->apply([i](ProjectMWrapper& pm) { pm.playPresetAt(i); }); }, Qt::QueuedConnection);
    forceFrame_ = true;
    update();
}
void OffscreenVisualizer::setBeatSensitivity(double s) {
    VisWorker* w = worker_;
    QMetaObject::invokeMethod(w, [w, s] { w->apply([s](ProjectMWrapper& pm) { pm.setBeatSensitivity(float(s)); }); }, Qt::QueuedConnection);
}
void OffscreenVisualizer::setPresetDuration(double s) {
    VisWorker* w = worker_;
    QMetaObject::invokeMethod(w, [w, s] { w->apply([s](ProjectMWrapper& pm) { pm.setPresetDuration(s); }); }, Qt::QueuedConnection);
}
void OffscreenVisualizer::setShuffle(bool on) {
    VisWorker* w = worker_;
    QMetaObject::invokeMethod(w, [w, on] { w->apply([on](ProjectMWrapper& pm) { pm.setShuffle(on); }); }, Qt::QueuedConnection);
}
void OffscreenVisualizer::setPresetLocked(bool on) {
    VisWorker* w = worker_;
    QMetaObject::invokeMethod(w, [w, on] { w->apply([on](ProjectMWrapper& pm) { pm.setPresetLocked(on); }); }, Qt::QueuedConnection);
}
