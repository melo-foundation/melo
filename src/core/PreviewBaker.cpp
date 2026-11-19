#include "PreviewBaker.h"
#include "PreviewStore.h"
#include "ThemeStore.h"
#include "../vis/MeloEngineOnly.h"
#include <QCoreApplication>
#include <QDateTime>
#include <QEvent>
#include <QFile>
#include <QImage>
#include <QSet>
#include <QQmlComponent>
#include <QQmlContext>
#include <QQmlEngine>
#include <QQmlIncubator>
#include <QQuickGraphicsDevice>
#include <QQuickItem>
#include <QQuickRenderControl>
#include <QQuickRenderTarget>
#include <QQuickWindow>
#include <rhi/qrhi.h>
#include <cstdio>
#include <QElapsedTimer>

PreviewBackend::PreviewBackend(ThemeStore* themes, QObject* parent) : QObject(parent), themes_(themes) {
    // the bar layouts and fonts move with the store's themes
    connect(themes_, &ThemeStore::themesChanged, this, &PreviewBackend::themesChanged);
}

// only what moved is signalled: each signal re-reads the whole Theme, 7-30 ms
void PreviewBackend::show(const QVariantMap& resolved) {
    const QVariantMap palette = resolved.value("palette").toMap(), settings = resolved.value("settings").toMap();
    if (settings != settings_) { settings_ = settings; emit settingsChanged(); }
    if (palette != palette_) { palette_ = palette; emit paletteChanged(); }
}
bool PreviewBackend::hasFont(const QString& family) const { return themes_->hasFont(family); }
QString PreviewBackend::resolveFont(const QString& family) const { return themes_->resolveFont(family); }
QVariantMap PreviewBackend::layoutDoc(const QString& id) const { return themes_->layoutDoc(id); }

// what the app's components read from the root context, as Main has it;
// ThemeBackend is the theme being baked, and nothing here picks, bakes or asks the sidecar
static const char* kShared[] = {
    "CommandMap", "InterceptMap", "AnimClock", "SlotMap", "BarButtons", "FrameClock", "PluginFills", "Player",
    "PlayerState", "Queue", "Suggestions", "Settings", "PreviewStore", "Library", "WindowCtl",
    "Portal", "Spectrum", "UiActivity", "MELO_HAS_GL", "MELO_LIB_DEBUG", "MELO_FOCUS_DEBUG",
    "MELO_ARRANGE_DEBUG", "MELO_BAR_DEBUG", "MELO_GEOM_DEBUG", "MELO_INK_DEBUG", "NodeSetup",
    "MELO_MISSING_GST", "MELO_GST_HINT", "PluginWindows", "PluginUi",
};

PreviewBaker::PreviewBaker(QQmlEngine* engine, const QUrl& previewQml, ThemeStore* themes, PreviewStore* store,
                           QObject* parent)
    : QObject(parent), engine_(engine), qml_(previewQml), themes_(themes), store_(store) {
    // one bake at a time, built in slices of a few ms, never within 1.2 s of
    // input unless an open list waits on it: a picture waiting shows its sketch
    idle_.setSingleShot(true);
    connect(&idle_, &QTimer::timeout, this, &PreviewBaker::next);
    pool_.setMaxThreadCount(1);
    qApp->installEventFilter(this);
}

bool PreviewBaker::eventFilter(QObject* o, QEvent* e) {
    switch (e->type()) {
    case QEvent::MouseButtonPress: case QEvent::MouseButtonRelease: case QEvent::MouseMove:
    case QEvent::Wheel: case QEvent::KeyPress: case QEvent::TouchUpdate:
        lastInput_ = QDateTime::currentMSecsSinceEpoch();
        break;
    // a window resized by the compositor's drag sends no pointer events
    case QEvent::Resize:
        if (o->isWindowType() && o != win_) lastInput_ = QDateTime::currentMSecsSinceEpoch();
        break;
    default: break;
    }
    return QObject::eventFilter(o, e);
}

void PreviewBaker::bakeAll(const QStringList& ids, qreal dpr, int w, int h, bool now) {
    if (!available_ || w <= 0 || h <= 0) return;
    const QSet<QString> asked(ids.begin(), ids.end());
    // these ids at another size are no one's now; at this size they keep their place, unless wanted now
    QQueue<Job> keep;
    QSet<QString> queued;
    for (const Job& j : queue_) {
        const bool mine = asked.contains(j.id);
        if (mine && (now || j.w != w || j.h != h || !qFuzzyCompare(j.dpr, dpr))) continue;
        keep.enqueue(j);
        if (mine) queued.insert(j.id);
    }
    queue_ = keep;
    if (now) {
        // ahead of everything, in the order asked
        for (qsizetype i = ids.size() - 1; i >= 0; --i)
            if (!store_->has(store_->key(ids[i], dpr, w, h))) queue_.prepend({ids[i], dpr, w, h, true});
        if (!queue_.isEmpty() && !busy_) idle_.start(0);
        return;
    }
    // the store is asked when a job comes up: a key resolves the theme, ~0.75 ms
    for (const QString& id : ids)
        if (!queued.contains(id)) { queue_.enqueue({id, dpr, w, h, false}); queued.insert(id); }
    if (!queue_.isEmpty() && !idle_.isActive()) idle_.start(50);
}

void PreviewBaker::calm() {
    for (Job& j : queue_) j.urgent = false;
}

PreviewBaker::~PreviewBaker() {
    pool_.waitForDone();
    delete inc_;
    releaseTarget();
    delete root_;
    delete comp_;
    delete detail_;
    delete win_;
    delete rc_;
    meloSceneEngines().remove(own_);
    delete own_;
}

void PreviewBaker::bake(const QString& themeId, qreal dpr, int w, int h) {
    if (!available_) return;
    for (const Job& j : queue_) if (j.id == themeId && j.w == w && j.h == h && qFuzzyCompare(j.dpr, dpr)) return;
    queue_.prepend({themeId, dpr, w, h, false});
    if (!idle_.isActive()) idle_.start(50);
}

void PreviewBaker::next() {
    const bool debug = qEnvironmentVariableIsSet("MELO_PREVIEW_DEBUG");
    if (inc_) {
        // built a slice at a time, so input between slices is answered at once
        const qint64 quiet = QDateTime::currentMSecsSinceEpoch() - lastInput_;
        const bool hurry = current_.urgent || (!queue_.isEmpty() && queue_.head().urgent);
        if (!hurry && quiet < 1200) { idle_.start(int(1200 - quiet)); return; }
        QElapsedTimer clock; clock.start();
        if (!inc_->isReady() && !inc_->isError()) own_->incubationController()->incubateFor(kSliceMs);
        if (inc_->isReady() && own_->incubationController()->incubatingObjectCount() > 0)
            own_->incubationController()->incubateFor(kSliceMs);
        buildMs_ += clock.nsecsElapsed() / 1e6;
        ++slices_;
        if (inc_->isLoading() || (inc_->isReady() && own_->incubationController()->incubatingObjectCount() > 0)) {
            idle_.start(hurry ? pace() : 0);
            return;
        }
        clock.restart();
        const bool ok = place();
        buildMs_ += clock.nsecsElapsed() / 1e6;
        if (!ok && debug) std::fprintf(stderr, "[pv] bake %s could not be built\n", qPrintable(current_.id));
        idle_.start(ok ? (hurry ? pace() : 40) : 30);
        return;
    }
    if (busy_) {
        QElapsedTimer clock; clock.start();
        const bool ok = finish();
        if (debug) std::fprintf(stderr, "[pv] bake %s %dx%d %s: build %.1f ms in %d slices, draw %.1f ms, %d queued\n", qPrintable(current_.id),
                                current_.w, current_.h, ok ? "ok" : "FAILED", buildMs_, slices_, clock.nsecsElapsed() / 1e6, int(queue_.size()));
        if (ok) emit baked(current_.id);
        if (!queue_.isEmpty()) idle_.start(queue_.head().urgent ? pace() : 30);
        return;
    }
    if (scaling_ || queue_.isEmpty()) return;
    {
        const Job& h = queue_.head();
        if (store_->has(store_->key(h.id, h.dpr, h.w, h.h))) { queue_.dequeue(); if (!queue_.isEmpty()) idle_.start(0); return; }
    }
    const qint64 quiet = QDateTime::currentMSecsSinceEpoch() - lastInput_;
    // a stored scene is scaled off the GUI thread: only a commit lands here
    if (quiet >= 300 && scale(queue_.head())) { queue_.dequeue(); return; }
    // what an open list shows does not wait for the pointer to rest
    if (quiet < 1200 && !queue_.head().urgent) { idle_.start(int(1200 - quiet)); return; }
    // never while a track is loading: that is the work the app is waiting on
    if (playerState_ && playerState_->property("loading").toBool()) { idle_.start(300); return; }
    const Job j = queue_.dequeue();
    if (store_->has(store_->key(j.id, j.dpr, j.w, j.h))) { if (!queue_.isEmpty()) idle_.start(0); return; }
    QElapsedTimer clock; clock.start();
    slices_ = 0;
    const bool ok = begin(j, false);
    buildMs_ = clock.nsecsElapsed() / 1e6;
    if (!ok && debug) std::fprintf(stderr, "[pv] bake %s could not start\n", qPrintable(j.id));
    idle_.start(ok ? (j.urgent ? pace() : 0) : 30);
}

// back to back while the pointer rests, three frames apart while it moves
int PreviewBaker::pace() const {
    return QDateTime::currentMSecsSinceEpoch() - lastInput_ < 150 ? 50 : 0;
}

bool PreviewBaker::ensureScene() {
    if (comp_) return true;
    if (failedInit_) return false;
    rc_ = new QQuickRenderControl();
    win_ = new QQuickWindow(rc_);
    win_->setColor(Qt::transparent);
    if (qEnvironmentVariableIsSet("MELO_PREVIEW_DEBUG")) std::fprintf(stderr, "[pv] baker starting\n");
    if (!rc_->initialize()) {
        std::fprintf(stderr, "[preview] the render control did not start; tiles grab instead\n");
        failedInit_ = true;
        available_ = false;
        emit availableChanged();
        return false;
    }
    own_ = new QQmlEngine(this);
    meloSceneEngines().insert(own_);
    own_->setIncubationController(&incubation_);
    own_->setImportPathList(engine_->importPathList());
    for (const char* n : kShared) {
        const QString name = QLatin1String(n);
        own_->rootContext()->setContextProperty(name, engine_->rootContext()->contextProperty(name));
    }
    playerState_ = engine_->rootContext()->contextProperty(QStringLiteral("PlayerState")).value<QObject*>();
    backend_ = new PreviewBackend(themes_, this);
    own_->rootContext()->setContextProperty(QStringLiteral("ThemeBackend"), backend_);
    own_->rootContext()->setContextProperty(QStringLiteral("PickBridge"), QVariant());
    own_->rootContext()->setContextProperty(QStringLiteral("sidecar"), QVariant());
    own_->rootContext()->setContextProperty(QStringLiteral("PreviewBaker"), QVariant());
    comp_ = new QQmlComponent(own_, qml_);
    detail_ = new QQmlComponent(own_, qml_.resolved(QUrl(QStringLiteral("StyleDetail.qml"))));
    if (comp_->isError() || detail_->isError()) {
        std::fprintf(stderr, "[preview] %s%s\n", qPrintable(comp_->errorString()), qPrintable(detail_->errorString()));
        failedInit_ = true;
        available_ = false;
        emit availableChanged();
        return false;
    }
    return true;
}

void PreviewBaker::releaseTarget() {
    delete rt_; rt_ = nullptr;
    delete rp_; rp_ = nullptr;
    delete ds_; ds_ = nullptr;
    delete tex_; tex_ = nullptr;
    px_ = {};
}

bool PreviewBaker::ensureTarget(const QSize& px, qreal dpr) {
    if (px == px_ && rt_) return true;
    releaseTarget();
    QRhi* rhi = rc_->rhi();
    if (!rhi) return false;
    tex_ = rhi->newTexture(QRhiTexture::RGBA8, px, 1, QRhiTexture::RenderTarget | QRhiTexture::UsedAsTransferSource);
    if (!tex_->create()) return false;
    ds_ = rhi->newRenderBuffer(QRhiRenderBuffer::DepthStencil, px, 1);
    if (!ds_->create()) return false;
    QRhiTextureRenderTargetDescription desc{QRhiColorAttachment(tex_)};
    desc.setDepthStencilBuffer(ds_);
    rt_ = rhi->newTextureRenderTarget(desc);
    rp_ = rt_->newCompatibleRenderPassDescriptor();
    rt_->setRenderPassDescriptor(rp_);
    if (!rt_->create()) return false;
    QQuickRenderTarget target = QQuickRenderTarget::fromRhiRenderTarget(rt_);
    target.setDevicePixelRatio(dpr);
    win_->setRenderTarget(target);
    px_ = px;
    return true;
}

// the scene is laid out at the app's size and scaled down, as the app would be
static const QSize kScene(960, 600);

// "variant:<kind>:<preset>": the kind, else empty
static QString variantKind(const QString& id) {
    if (!id.startsWith(QLatin1String("variant:"))) return {};
    return id.section(QLatin1Char(':'), 1, 1);
}

// first part of a bake: the theme shown and the scene's build started, on
// the engine's incubator unless `now`. A theme is laid out at the app's size
// and scaled; a style's picture is drawn at its own size and scale.
bool PreviewBaker::begin(const Job& j, bool now) {
    if (!ensureScene()) return false;
    const QString kind = variantKind(j.id);
    const bool detail = !kind.isEmpty();
    const QSize logical = detail ? QSize(j.w, j.h) : kScene;
    const QSize px = detail ? QSize(qRound(j.w * j.dpr), qRound(j.h * j.dpr)) : kScene;
    if (!ensureTarget(px, detail ? j.dpr : 1.0)) {
        std::fprintf(stderr, "[preview] no render target\n");
        return false;
    }
    win_->setGeometry(0, 0, logical.width(), logical.height());
    win_->contentItem()->setSize(QSizeF(logical));
    backend_->show(themes_->themeResolved(j.id));
    current_ = j;
    current_.key = store_->key(j.id, j.dpr, j.w, j.h);
    current_.scene = store_->sceneKey(j.id);
    inc_ = new QQmlIncubator(now ? QQmlIncubator::Synchronous : QQmlIncubator::Asynchronous);
    if (detail) inc_->setInitialProperties({{"kind", kind}, {"width", j.w}, {"height", j.h}});
    (detail ? detail_ : comp_)->create(*inc_, own_->rootContext());
    if (now) {
        while (own_->incubationController()->incubatingObjectCount() > 0) own_->incubationController()->incubateFor(1000);
        return place();
    }
    return !inc_->isError();
}

// second part: the built scene drawn once, so what it loads later (a bar's
// rows) has an event-loop turn to arrive
bool PreviewBaker::place() {
    QObject* o = inc_->isReady() ? inc_->object() : nullptr;
    if (inc_->isError())
        for (const QQmlError& e : inc_->errors()) std::fprintf(stderr, "[preview] %s\n", qPrintable(e.toString()));
    delete inc_;
    inc_ = nullptr;
    root_ = qobject_cast<QQuickItem*>(o);
    if (!root_) {
        delete o;
        return false;
    }
    root_->setParentItem(win_->contentItem());
    QMetaObject::invokeMethod(root_, "settle");
    busy_ = true;
    rc_->polishItems();
    rc_->beginFrame();
    rc_->sync();
    rc_->render();
    rc_->endFrame();
    return true;
}

// second half: two more frames (a fill's shared masks are drawn in the frame
// before they are read), the last read back, scaled to the tile and stored
bool PreviewBaker::finish() {
    busy_ = false;
    if (!root_) return false;
    QMetaObject::invokeMethod(root_, "settle");
    QRhi* rhi = rc_->rhi();
    QRhiReadbackResult result;
    for (int frame = 0; frame < 2; ++frame) {
        rc_->polishItems();
        rc_->beginFrame();
        rc_->sync();
        rc_->render();
        if (frame == 1) {
            QRhiResourceUpdateBatch* batch = rhi->nextResourceUpdateBatch();
            batch->readBackTexture(QRhiReadbackDescription(tex_), &result);
            rc_->commandBuffer()->resourceUpdate(batch);
        }
        rc_->endFrame();
    }
    delete root_;
    root_ = nullptr;
    if (result.data.isEmpty()) return false;
    QImage img(reinterpret_cast<const uchar*>(result.data.constData()), result.pixelSize.width(),
               result.pixelSize.height(), QImage::Format_RGBA8888_Premultiplied);
    if (rhi->isYUpInFramebuffer()) img = img.flipped(Qt::Vertical);
    const Job& j = current_;
    // MELO_PREVIEW_DUMP=<dir>: the scene at full size too, to hold beside the app
    const QString dump = qEnvironmentVariable("MELO_PREVIEW_DUMP");
    if (!dump.isEmpty()) img.save(dump + QLatin1Char('/') + j.id + QStringLiteral(".png"));
    const bool detail = !variantKind(j.id).isEmpty();
    QImage out = detail ? img.copy()
                        : img.scaled(qRound(j.w * j.dpr), qRound(j.h * j.dpr), Qt::IgnoreAspectRatio, Qt::SmoothTransformation);
    out.setDevicePixelRatio(j.dpr);
    // the scene kept for the next tile size, written off the GUI thread; a
    // style's picture is drawn at each size
    const QString sceneKey = j.scene, scenePath = store_->scenePath(sceneKey), id = j.id;
    if (!detail && !QFile::exists(scenePath)) {
        const QImage scene = img.copy();   // img points into the readback
        pool_.start([this, scene, scenePath, sceneKey, id] {
            const QString part = scenePath + QStringLiteral(".part");
            QFile::remove(scenePath);
            if (!scene.save(part, "PNG") || !QFile::rename(part, scenePath)) { QFile::remove(part); return; }
            QMetaObject::invokeMethod(this, [this, id, sceneKey] { store_->sceneWritten(id, sceneKey); }, Qt::QueuedConnection);
        });
    }
    return store_->save(j.id, j.key, out);
}

bool PreviewBaker::scale(const Job& j) {
    if (!variantKind(j.id).isEmpty()) return false;
    const QString sceneKey = store_->sceneKey(j.id), scenePath = store_->scenePath(sceneKey);
    if (!QFile::exists(scenePath)) return false;
    const QString key = store_->key(j.id, j.dpr, j.w, j.h), staging = store_->stagingPath(key);
    scaling_ = true;
    QElapsedTimer clock;
    clock.start();
    pool_.start([this, j, key, staging, scenePath, clock] {
        const QImage scene = QImage(scenePath).convertToFormat(QImage::Format_RGBA8888_Premultiplied);
        QImage out;
        bool ok = false;
        if (!scene.isNull()) {
            out = scene.scaled(qRound(j.w * j.dpr), qRound(j.h * j.dpr), Qt::IgnoreAspectRatio, Qt::SmoothTransformation);
            out.setDevicePixelRatio(j.dpr);
            ok = out.save(staging, "PNG");
        }
        QMetaObject::invokeMethod(this, [this, j, key, staging, scenePath, out, ok, clock] {
            const double ms = clock.nsecsElapsed() / 1e6;
            scaling_ = false;
            // the theme changed while it was scaled: that tile is no one's now
            const bool current = store_->key(j.id, j.dpr, j.w, j.h) == key;
            const bool done = ok && current && store_->commitImage(j.id, key, out);
            if (!done) QFile::remove(staging);
            if (!ok) {
                // an unreadable scene: drawn again from the theme
                QFile::remove(scenePath);
                queue_.prepend(j);
            }
            if (qEnvironmentVariableIsSet("MELO_PREVIEW_DEBUG"))
                std::fprintf(stderr, "[pv] scale %s %dx%d %s in %.1f ms, %d queued\n", qPrintable(j.id), j.w, j.h,
                             done ? "ok" : "dropped", ms, int(queue_.size()));
            if (done) emit baked(j.id);
            if (!queue_.isEmpty()) idle_.start(0);
        }, Qt::QueuedConnection);
    });
    return true;
}

bool PreviewBaker::bakeNow(const QString& themeId, qreal dpr, int w, int h) {
    if (!begin({themeId, dpr, w, h, false}, true)) return false;
    QCoreApplication::processEvents();
    return finish();
}
