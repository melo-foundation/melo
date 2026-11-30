#include "PreviewBaker.h"
#include "PlayerState.h"
#include "PreviewStore.h"
#include "ThemeStore.h"
#include "../media/ThumbImageProvider.h"
#include "../vis/MeloEngineOnly.h"
#include <QCoreApplication>
#include <QDateTime>
#include <QEvent>
#include <QEventLoop>
#include <QFile>
#include <QImage>
#include <QSet>
#include <QQmlComponent>
#include <QDir>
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
#include <QtMath>

PreviewBackend::PreviewBackend(ThemeStore* themes, QObject* parent) : QObject(parent), themes_(themes) {
    // the bar layouts and fonts move with the store's themes
    connect(themes_, &ThemeStore::themesChanged, this, &PreviewBackend::themesChanged);
}

// only what moved is signalled: each signal re-reads the whole Theme, 7-30 ms
void PreviewBackend::show(const QVariantMap& resolved, const QVariantMap& own, const QString& themeId) {
    themeId_ = themeId;
    const QVariantMap palette = resolved.value("palette").toMap(), settings = resolved.value("settings").toMap();
    if (settings != settings_ || palette != palette_ || own != own_) emit applying();
    if (settings != settings_ || own != own_) { settings_ = settings; own_ = own; emit settingsChanged(); }
    if (palette != palette_) { palette_ = palette; emit paletteChanged(); }
}
QString PreviewBackend::tintColour(const QVariantMap& ref, double alpha) const {
    return themes_->tintColourOf(themeId_, ref, alpha);
}
bool PreviewBackend::hasFont(const QString& family) const { return themes_->hasFont(family); }
QString PreviewBackend::resolveFont(const QString& family) const { return themes_->resolveFont(family); }
QVariantMap PreviewBackend::layoutDoc(const QString& id) const { return themes_->layoutDoc(id); }
QString PreviewBackend::inlineKey(const QVariant& v) const { return themes_->inlineKey(v); }

// what the app's components read from the root context, as Main has it;
// ThemeBackend is the theme being baked, and nothing here picks, bakes or asks the sidecar
static const char* kShared[] = {
    "CommandMap", "InterceptMap", "AnimClock", "SlotMap", "BarButtons", "FrameClock", "PluginFills", "Player",
    "PlayerState", "Queue", "Suggestions", "Settings", "PreviewStore", "Library", "WindowCtl",
    "Portal", "Spectrum", "UiActivity", "MELO_HAS_GL", "MELO_LIB_DEBUG", "MELO_FOCUS_DEBUG",
    "MELO_BAR_DEBUG", "MELO_GEOM_DEBUG", "MELO_INK_DEBUG", "NodeSetup",
    "MELO_MISSING_GST", "MELO_GST_HINT", "PluginWindows", "PluginUi",
};

PreviewBaker::PreviewBaker(QQmlEngine* engine, const QUrl& previewQml, ThemeStore* themes, PreviewStore* store,
                           QObject* parent)
    : QObject(parent), engine_(engine), qml_(previewQml), themes_(themes), store_(store) {
    // one bake at a time, built in slices of a few ms, never within 1.2 s of
    // input unless an open list waits on it: a picture waiting shows its sketch
    idle_.setSingleShot(true);
    connect(&idle_, &QTimer::timeout, this, &PreviewBaker::next);
    rest_.setSingleShot(true);
    rest_.setInterval(2000);
    connect(&rest_, &QTimer::timeout, this, [this] {
        if (!queue_.isEmpty() || busy_ || inc_) return;
        teardown();
        if (qEnvironmentVariableIsSet("MELO_PREVIEW_DEBUG")) std::fprintf(stderr, "[pv] baker torn down\n");
    });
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

// a theme's tile is one size whatever asks for it; a style's picture is its own
PreviewBaker::Job PreviewBaker::job(const QString& id, qreal dpr, int w, int h, bool urgent) {
    if (!id.startsWith(QLatin1String("variant:"))) return {id, 1.0, PreviewStore::kTileW, PreviewStore::kTileH, urgent};
    return {id, dpr, w, h, urgent};
}
static bool sameSize(const PreviewBaker::Job& a, const PreviewBaker::Job& b) {
    return a.w == b.w && a.h == b.h && qFuzzyCompare(a.dpr, b.dpr);
}

void PreviewBaker::bakeAll(const QStringList& ids, qreal dpr, int w, int h, bool now) {
    if (!available_) return;
    QHash<QString, Job> asked;
    for (const QString& id : ids) {
        const Job j = job(id, dpr, w, h, now);
        if (j.w > 0 && j.h > 0) asked.insert(id, j);
    }
    // these ids at another size are no one's now; at this size they keep their place, unless wanted now
    QQueue<Job> keep;
    QSet<QString> queued;
    for (const Job& j : queue_) {
        const auto a = asked.constFind(j.id);
        const bool mine = a != asked.constEnd();
        if (mine && (now || !sameSize(j, *a))) continue;
        keep.enqueue(j);
        if (mine) queued.insert(j.id);
    }
    queue_ = keep;
    rest_.stop();
    if (now) {
        // ahead of everything, in the order asked
        for (qsizetype i = ids.size() - 1; i >= 0; --i) {
            const auto a = asked.constFind(ids[i]);
            if (a == asked.constEnd()) continue;
            if (!store_->has(store_->key(a->id, a->dpr, a->w, a->h))) queue_.prepend(*a);
        }
        if (!queue_.isEmpty() && !busy_) idle_.start(0);
        return;
    }
    // the store is asked when a job comes up: a key resolves the theme, ~0.75 ms
    for (const QString& id : ids) {
        const auto a = asked.constFind(id);
        if (a != asked.constEnd() && !queued.contains(id)) { queue_.enqueue(*a); queued.insert(id); }
    }
    if (!queue_.isEmpty() && !idle_.isActive()) idle_.start(50);
}

void PreviewBaker::calm() {
    for (Job& j : queue_) j.urgent = false;
}

PreviewBaker::~PreviewBaker() { teardown(); }

// the window, render control, GL context and engine, ~23 MB, built again by the next bake
void PreviewBaker::teardown() {
    // a Ready incubator does not delete its object: a scene still building its rows is ours
    if (inc_ && inc_->isReady()) delete inc_->object();
    // deleting a Loading incubator abandons its half-built scene, to be deleted after this engine: clear() aborts it and posts the delete
    if (inc_) inc_->clear();
    delete inc_; inc_ = nullptr;
    delete root_; root_ = nullptr;
    // the deletes those post (a Loader's item, a half-built scene) need this engine: run them before it goes
    if (own_) for (int i = 0; i < 8; ++i) QCoreApplication::sendPostedEvents(nullptr, QEvent::DeferredDelete);
    if (rc_) releaseTarget();
    delete comp_; comp_ = nullptr;
    delete detail_; detail_ = nullptr;
    delete win_; win_ = nullptr;
    delete rc_; rc_ = nullptr;
    if (own_) { meloSceneEngines().remove(own_); delete own_; own_ = nullptr; }
    delete backend_; backend_ = nullptr;
    delete still_; still_ = nullptr;
    busy_ = false;
}

void PreviewBaker::bake(const QString& themeId, qreal dpr, int w, int h) {
    if (!available_) return;
    const Job asked = job(themeId, dpr, w, h, false);
    for (const Job& j : queue_) if (j.id == themeId && sameSize(j, asked)) return;
    queue_.prepend(asked);
    rest_.stop();
    if (!idle_.isActive()) idle_.start(50);
}

void PreviewBaker::next() {
    step();
    if (!queue_.isEmpty() || busy_ || inc_ || idle_.isActive()) return;
    // a run is over: one line for it
    if (baked_ || failed_)
        std::fprintf(stderr, "[preview] baked %d tiles, %d already there%s\n", baked_, had_,
                     failed_ ? qPrintable(QStringLiteral(", %1 failed").arg(failed_)) : "");
    baked_ = had_ = failed_ = 0;
    // nothing left: the scene goes once the queue has stayed empty a moment
    if (rc_) rest_.start();
}

void PreviewBaker::step() {
    const bool debug = qEnvironmentVariableIsSet("MELO_PREVIEW_DEBUG");
    if (exporting_) return;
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
        // the bar mid-animation is no picture: a frame at a time until it is still
        if (!settled() && QDateTime::currentMSecsSinceEpoch() - placedAt_ < kSettleMs) {
            rc_->polishItems();
            rc_->beginFrame();
            rc_->sync();
            rc_->render();
            rc_->endFrame();
            idle_.start(16);
            return;
        }
        QElapsedTimer clock; clock.start();
        const bool ok = finish();
        ++(ok ? baked_ : failed_);
        if (debug) std::fprintf(stderr, "[pv] bake %s %dx%d %s: build %.1f ms in %d slices, draw %.1f ms, %d queued\n", qPrintable(current_.id),
                                current_.w, current_.h, ok ? "ok" : "FAILED", buildMs_, slices_, clock.nsecsElapsed() / 1e6, int(queue_.size()));
        if (ok) emit baked(current_.id);
        if (!queue_.isEmpty()) idle_.start(queue_.head().urgent ? pace() : 30);
        return;
    }
    if (queue_.isEmpty()) return;
    {
        const Job& h = queue_.head();
        if (store_->has(store_->key(h.id, h.dpr, h.w, h.h))) { queue_.dequeue(); ++had_; if (!queue_.isEmpty()) idle_.start(0); return; }
    }
    const qint64 quiet = QDateTime::currentMSecsSinceEpoch() - lastInput_;
    // what an open list shows does not wait for the pointer to rest
    if (quiet < 1200 && !queue_.head().urgent) { idle_.start(int(1200 - quiet)); return; }
    // never while a track is loading: that is the work the app is waiting on
    if (playerState_ && playerState_->property("loading").toBool()) { idle_.start(300); return; }
    const Job j = queue_.dequeue();
    if (store_->has(store_->key(j.id, j.dpr, j.w, j.h))) { ++had_; if (!queue_.isEmpty()) idle_.start(0); return; }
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
    // the scene's bar plays the look fixture's first track, paused, on the Library page, whatever the app plays
    still_ = new PlayerState(this);
    Track t;
    t.id = QStringLiteral("local-look-001");
    t.title = QStringLiteral("Morning Static");
    t.channel = QStringLiteral("Low Orbit");
    t.duration = 240;
    t.thumbnail = qml_.resolved(QUrl(QStringLiteral("preview-art/local-look-001.png"))).toString();
    still_->setTrack(t);
    still_->setDuration(240);
    still_->setPosition(97);
    still_->setVolume(0.7);
    still_->setView(PlayerState::Library);
    own_->rootContext()->setContextProperty(QStringLiteral("PlayerState"), still_);
    backend_ = new PreviewBackend(themes_, this);
    own_->rootContext()->setContextProperty(QStringLiteral("ThemeBackend"), backend_);
    own_->rootContext()->setContextProperty(QStringLiteral("PickBridge"), QVariant());
    own_->rootContext()->setContextProperty(QStringLiteral("sidecar"), QVariant());
    own_->rootContext()->setContextProperty(QStringLiteral("PreviewBaker"), QVariant());
    // Filtered preview thumbnails decode through ThumbImageProvider, as in the live app; its
    // disk cache lives with the tiles, never in the shared temp folder
    own_->addImageProvider(QString::fromLatin1(ThumbImageProvider::kProviderId),
                           new ThumbImageProvider(store_->dir() + QStringLiteral("/thumbs"), 16LL * 1024 * 1024));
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
    if (px == px_ && qFuzzyCompare(dpr, dpr_) && rt_) return true;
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
    dpr_ = dpr;
    return true;
}

// a theme's tile is drawn at kTileW x kTileH pixels; its scene (ThemePreview.qml) is a window of its
// own size, set in place() once built, drawn at the ratio that fills the tile
static const QSize kTilePx(PreviewStore::kTileW, PreviewStore::kTileH);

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
    if (detail) {
        if (!ensureTarget(QSize(qRound(j.w * j.dpr), qRound(j.h * j.dpr)), j.dpr)) {
            std::fprintf(stderr, "[preview] no render target\n");
            return false;
        }
        win_->setGeometry(0, 0, j.w, j.h);
        win_->contentItem()->setSize(QSizeF(j.w, j.h));
    }
    backend_->show(themes_->themeSaved(j.id), themes_->savedOwnKeys(j.id), j.id);
    current_ = j;
    current_.key = store_->key(j.id, j.dpr, j.w, j.h);
    current_.slot = store_->slotOf(j.id);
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
    if (variantKind(current_.id).isEmpty()) {
        const QSizeF size(root_->width(), root_->height());
        if (size.width() < 1 || !ensureTarget(kTilePx, PreviewStore::kTileW / size.width())) {
            std::fprintf(stderr, "[preview] no render target\n");
            delete root_;
            root_ = nullptr;
            return false;
        }
        win_->setGeometry(0, 0, qCeil(size.width()), qCeil(size.height()));
        win_->contentItem()->setSize(size);
    }
    root_->setParentItem(win_->contentItem());
    QMetaObject::invokeMethod(root_, "settle");
    busy_ = true;
    placedAt_ = QDateTime::currentMSecsSinceEpoch();
    rc_->polishItems();
    rc_->beginFrame();
    rc_->sync();
    rc_->render();
    rc_->endFrame();
    return true;
}

// a shown picture still loading or still fading in (Image's status 2 is Loading, 1 Ready), or null
static const QQuickItem* picturePending(const QQuickItem* item) {
    if (!item->isVisible()) return nullptr;
    if (item->inherits("QQuickImageBase") && item->property("source").toUrl().isValid()) {
        const int status = item->property("status").toInt();
        if (status == 2) return item;
        // Rounded Skeleton keeps its backing Image at opacity 0 while skeletonPictureShader draws it.
        const QQuickItem* host = item->parentItem() ? item->parentItem()->parentItem() : nullptr;
        const bool roundedHost = host && host->property("rounded").toBool()
                                 && host->property("picture").value<QObject*>() == item;
        if (status == 1 && !roundedHost && item->opacity() < 0.999) return item;
    }
    if (item->objectName() == QLatin1String("skeletonPictureShader") && item->opacity() < 0.999)
        return item;
    const auto kids = item->childItems();
    for (const QQuickItem* c : kids)
        if (const QQuickItem* p = picturePending(c)) return p;
    return nullptr;
}

bool PreviewBaker::settled() const {
    // a scene without the property (a style's picture) has no bar to wait on
    const QVariant v = root_ ? root_->property("settled") : QVariant();
    return (!v.isValid() || v.toBool()) && !(root_ && picturePending(root_));
}

// second half: two more frames (a fill's shared masks are drawn in the frame
// before they are read), the last read back and stored
bool PreviewBaker::finish() {
    busy_ = false;
    if (!root_) return false;
    if (!settled()) {
        const QQuickItem* pic = root_ ? picturePending(root_) : nullptr;
        std::fprintf(stderr, "[preview] %s: never settled%s\n", qPrintable(current_.id),
                     pic ? qPrintable(QStringLiteral(", a picture still loading: ") + pic->property("source").toUrl().toString()
                                      + QStringLiteral(" at opacity %1").arg(pic->opacity())) : "");
    }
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
    // MELO_PREVIEW_DUMP=<dir>: the picture as drawn, to hold beside the app
    const QString dump = qEnvironmentVariable("MELO_PREVIEW_DUMP");
    if (!dump.isEmpty()) img.save(dump + QLatin1Char('/') + j.id + QStringLiteral(".png"));
    QImage out = img.copy();   // img points into the readback
    out.setDevicePixelRatio(j.dpr);
    QElapsedTimer clock; clock.start();
    const bool saved = store_->save(j.id, j.key, out, j.slot);
    if (qEnvironmentVariableIsSet("MELO_PREVIEW_DEBUG")) std::fprintf(stderr, "[pv] write %s in %.1f ms\n", qPrintable(j.id), clock.nsecsElapsed() / 1e6);
    return saved;
}

bool PreviewBaker::bakeNow(const QString& themeId, qreal dpr, int w, int h) {
    if (!begin(job(themeId, dpr, w, h, false), true)) return false;
    QCoreApplication::processEvents();
    QElapsedTimer waited; waited.start();
    while (!settled() && waited.elapsed() < kSettleMs) {
        QEventLoop frame;
        QTimer::singleShot(16, &frame, &QEventLoop::quit);
        frame.exec();
    }
    return finish();
}

static bool alike(QImage a, QImage b) {
    if (a.size() != b.size()) return false;
    a = a.convertToFormat(QImage::Format_ARGB32);
    b = b.convertToFormat(QImage::Format_ARGB32);
    for (int y = 0; y < a.height(); ++y) {
        const QRgb* p = reinterpret_cast<const QRgb*>(a.constScanLine(y));
        const QRgb* q = reinterpret_cast<const QRgb*>(b.constScanLine(y));
        for (int x = 0; x < a.width(); ++x)
            if (qAbs(qRed(p[x]) - qRed(q[x])) > 2 || qAbs(qGreen(p[x]) - qGreen(q[x])) > 2
                || qAbs(qBlue(p[x]) - qBlue(q[x])) > 2 || qAbs(qAlpha(p[x]) - qAlpha(q[x])) > 2)
                return false;
    }
    return true;
}

int PreviewBaker::exportTiles(const QString& qmlDir) {
    const QDir root(qmlDir);
    if (comp_) { std::fprintf(stderr, "[preview] export: the baker has run already\n"); return -1; }
    exporting_ = true;
    idle_.stop();
    // a theme's paths are named by where melo is installed
    store_->setQmlDir(qmlDir);
    QHash<QString, QString> made;   // theme id -> its tile
    for (const QVariant& v : themes_->themes()) {
        const QVariantMap t = v.toMap();
        if (!t.value("builtIn").toBool()) continue;
        const QString id = t.value("id").toString();
        if (!bakeNow(id, 1, 0, 0)) { std::fprintf(stderr, "[preview] export: %s did not bake\n", qPrintable(id)); return -1; }
        made.insert(id, store_->pathFor(store_->key(id, 1, 0, 0)));
    }
    QSet<QString> written;
    for (auto it = made.constBegin(); it != made.constEnd(); ++it) {
        const bool bundled = QFileInfo::exists(root.filePath(QStringLiteral("themes/%1/theme.json").arg(it.key())));
        const QString dir = bundled ? root.filePath(QStringLiteral("themes/%1/%2").arg(it.key(), QLatin1String(PreviewStore::kTileFolder)))
                                    : root.filePath(QStringLiteral("previews"));
        QDir().mkpath(dir);
        const QString to = dir + QLatin1Char('/') + store_->key(it.key(), 1, 0, 0) + QStringLiteral(".png");
        // the same picture keeps its file: text differs by 1 in a channel run to run
        const bool same = QFileInfo::exists(to) && alike(QImage(to), QImage(it.value()));
        if (!same && QFileInfo(to).canonicalFilePath() != QFileInfo(it.value()).canonicalFilePath()) {
            QFile::remove(to);
            if (!QFile::copy(it.value(), to)) return -1;
        }
        written.insert(to);
    }
    // the tiles of earlier versions of the themes
    QStringList dirs{root.filePath(QStringLiteral("previews"))};
    for (const QString& id : QDir(root.filePath(QStringLiteral("themes"))).entryList(QDir::Dirs | QDir::NoDotAndDotDot))
        dirs << root.filePath(QStringLiteral("themes/%1/%2").arg(id, QLatin1String(PreviewStore::kTileFolder)));
    for (const QString& d : std::as_const(dirs))
        for (const QString& f : QDir(d).entryList({QStringLiteral("*.png")}, QDir::Files))
            if (!written.contains(d + QLatin1Char('/') + f)) QFile::remove(d + QLatin1Char('/') + f);
    store_->setQmlDir(qmlDir);
    std::fprintf(stderr, "[preview] exported %d tiles\n", int(written.size()));
    return int(written.size());
}
