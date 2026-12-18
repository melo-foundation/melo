#include "VideoSurface.h"
#include <algorithm>
#include <cstdio>
#include <QDir>
#include <QFileInfo>
#include <QImage>
#include <QQuickWindow>
#include <QRegularExpression>
#include <QStandardPaths>
#include <QSGOpacityNode>
#include <QSGSimpleTextureNode>
#include <QSGTexture>
#ifdef MELO_VIDEO_PLANES
#include "VideoPlanes.h"
#include <QSGGeometryNode>
#include <rhi/qrhi.h>
#endif

VideoFrameSource* VideoSurface::s_source = nullptr;
QList<VideoSurface*> VideoSurface::s_live;
#ifdef MELO_VIDEOSURFACE_TEST
int VideoSurface::paintCount = 0;
#endif

namespace {
QRectF coverRect(const QSizeF& item, const QSize& frame) {
    if (frame.isEmpty() || item.isEmpty()) return QRectF(QPointF(0, 0), frame);
    const qreal ia = item.width() / item.height(), fa = qreal(frame.width()) / frame.height();
    if (fa > ia) {
        const qreal w = frame.height() * ia;
        return QRectF((frame.width() - w) / 2, 0, w, frame.height());
    }
    const qreal h = frame.width() / ia;
    return QRectF(0, (frame.height() - h) / 2, frame.width(), h);
}

struct Placement { QRectF rect; QRectF source; };

Placement placement(const QRectF& bounds, const QSize& frame, const QString& fit, qreal mix) {
    const QRectF whole(QPointF(0, 0), frame);
    const QRectF cover = coverRect(bounds.size(), frame);
    if (fit == QLatin1String("fill") || mix >= 1 || frame.isEmpty() || bounds.isEmpty())
        return {bounds, fit == QLatin1String("fill") || mix >= 1 ? cover : whole};
    if (fit == QLatin1String("stretch"))
        return {bounds, QRectF(whole.topLeft() + (cover.topLeft() - whole.topLeft()) * mix,
                               whole.size() + (cover.size() - whole.size()) * mix)};
    const QSizeF fitSz = QSizeF(frame).scaled(bounds.size(), Qt::KeepAspectRatio);
    const qreal coverScale = std::max(bounds.width() / fitSz.width(), bounds.height() / fitSz.height());
    const QSizeF vSz = fitSz * (1 + (coverScale - 1) * mix);
    const QRectF v(bounds.center() - QPointF(vSz.width() / 2, vSz.height() / 2), vSz);
    const QRectF shown = v.intersected(bounds);
    const qreal sx = frame.width() / v.width(), sy = frame.height() / v.height();
    return {shown, QRectF((shown.x() - v.x()) * sx, (shown.y() - v.y()) * sy,
                          shown.width() * sx, shown.height() * sy)};
}

QSGTexture* textureFor(QQuickWindow* win, const VideoPixels& px) {
    const VideoPlane& p = px.planes[0];
    const QImage img(p.data, p.width, p.height, p.stride, QImage::Format_RGBA8888);
    return win->createTextureFromImage(img, QQuickWindow::TextureIsOpaque);
}

struct Picture {
    QSGNode* parent;
    QSGSimpleTextureNode* tex = nullptr;
#ifdef MELO_VIDEO_PLANES
    QSGGeometryNode* geo = nullptr;
#endif
    std::shared_ptr<const VideoPixels> frame;
    std::weak_ptr<const VideoPixels> failed;

    explicit Picture(QSGNode* p) : parent(p) {}
    ~Picture() { clear(); }
    Picture(const Picture&) = delete;
    Picture& operator=(const Picture&) = delete;
    bool empty() const { return !frame; }
    QSize size() const { return frame ? QSize(frame->width, frame->height) : QSize(); }

    void dropTex() { if (tex) { parent->removeChildNode(tex); delete tex; tex = nullptr; } }
#ifdef MELO_VIDEO_PLANES
    void dropGeo() { if (geo) { parent->removeChildNode(geo); delete geo; geo = nullptr; } }
#else
    void dropGeo() {}
#endif
    void clear() { dropTex(); dropGeo(); frame.reset(); }

    bool show(QQuickWindow* win, const std::shared_ptr<const VideoPixels>& px, bool planar) {
        if (px == frame) return true;
#ifdef MELO_VIDEO_PLANES
        if (planar && px->format != VideoFormat::RGBA && videoPlanesBuild(win, px->format)) {
            dropTex();
            auto* mat = geo ? static_cast<VideoPlanesMaterial*>(geo->material()) : nullptr;
            if (mat && mat->format() != px->format) { dropGeo(); mat = nullptr; }
            if (!geo) {
                mat = new VideoPlanesMaterial(win, px->format);
                mat->setFrame(px);
                geo = new QSGGeometryNode;
                auto* g = new QSGGeometry(QSGGeometry::defaultAttributes_TexturedPoint2D(), 4);
                g->setDrawingMode(QSGGeometry::DrawTriangleStrip);
                geo->setGeometry(g);
                geo->setFlag(QSGNode::OwnsGeometry, true);
                geo->setMaterial(mat);
                geo->setFlag(QSGNode::OwnsMaterial, true);
                parent->prependChildNode(geo);
            } else {
                mat->setFrame(px);
                geo->markDirty(QSGNode::DirtyMaterial);
            }
            frame = px;
            return true;
        }
#else
        (void)planar;
#endif
        if (failed.lock() == px) return false;
        const auto rgba = rgbaOf(px);
        if (!rgba) { failed = px; return false; }
        dropGeo();
        const bool fresh = !tex;
        if (fresh) { tex = new QSGSimpleTextureNode; tex->setOwnsTexture(true); }
        tex->setTexture(textureFor(win, *rgba));
        if (fresh) parent->prependChildNode(tex);
        frame = px;
        return true;
    }

    void filterWith(const std::vector<mediafilter::Layer>& layers) {
#ifdef MELO_VIDEO_PLANES
        if (geo && static_cast<VideoPlanesMaterial*>(geo->material())->setFilter(layers))
            geo->markDirty(QSGNode::DirtyMaterial);
#else
        (void)layers;
#endif
    }

    QRectF place(const QRectF& bounds, const QString& fit, qreal mix) {
        const Placement p = placement(bounds, size(), fit, mix);
        if (tex) { tex->setSourceRect(p.source); tex->setRect(p.rect); }
#ifdef MELO_VIDEO_PLANES
        if (geo) {
            const QSize s = size();
            QSGGeometry::updateTexturedRectGeometry(geo->geometry(), p.rect,
                QRectF(p.source.x() / s.width(), p.source.y() / s.height(),
                       p.source.width() / s.width(), p.source.height() / s.height()));
            geo->markDirty(QSGNode::DirtyGeometry);
        }
#endif
        return p.rect;
    }
};

struct Node : QSGNode {
    Picture main{this};
    QSGOpacityNode* fade = nullptr;
    std::unique_ptr<Picture> incoming;
    QString heldTrack;
};
}

VideoSurface::VideoSurface() {
    setFlag(ItemHasContents);
    tick_.setInterval(16);
    connect(&tick_, &QTimer::timeout, this, &VideoSurface::fetch);
    s_live.append(this);
}

VideoSurface::~VideoSurface() { s_live.removeOne(this); }

QString VideoSurface::snapshot(const QString& name) const {
    if (!s_source) return {};
    const auto frame = s_source->videoView().main;
    const auto px = rgbaOf(frame);
    if (!px || px->planes[0].data == nullptr || px->width <= 0 || px->height <= 0) return {};
    const VideoPlane& p = px->planes[0];
    const QImage img = QImage(p.data, p.width, p.height, p.stride, QImage::Format_RGBA8888)
                           .convertToFormat(QImage::Format_RGB888);
    const QString dir = QStandardPaths::writableLocation(QStandardPaths::PicturesLocation) + QStringLiteral("/melo");
    if (!QDir().mkpath(dir)) return {};
    QString base = name.trimmed();
    base.replace(QRegularExpression(QStringLiteral("[/\\\\\\x00-\\x1f:*?\"<>|]")), QStringLiteral(" "));
    base = base.simplified().left(120);
    if (base.isEmpty()) base = QStringLiteral("melo");
    const int at = std::max(0, int(frame->pts));
    base += QStringLiteral(" %1m%2s").arg(at / 60).arg(at % 60, 2, 10, QLatin1Char('0'));
    QString path = dir + QLatin1Char('/') + base + QStringLiteral(".png");
    for (int n = 2; QFileInfo::exists(path); ++n)
        path = dir + QLatin1Char('/') + base + QStringLiteral(" (%1).png").arg(n);
    if (!img.save(path, "PNG")) return {};
    std::fprintf(stderr, "[video] snapshot %dx%d: %s\n", img.width(), img.height(), qPrintable(path));
    return path;
}

void VideoSurface::notifyTrackChange() {
    const auto live = s_live;
    for (VideoSurface* v : live)
        if (v->frozen_ && v->running_ && v->window()) v->fetch();
}

void VideoSurface::notifySeek() {
    const auto live = s_live;
    for (VideoSurface* v : live) {
        if (!v->frozen_ || !v->running_) continue;
        v->thaw_ = QDeadlineTimer(1500);
        v->retick();
    }
}

void VideoSurface::fetch() {
    if (!s_source) return;
    VideoView next = s_source->videoView();
    if (frozen_ && thaw_.hasExpired() && tick_.isActive()) retick();
    if (frozen_ && !thawed() && (next.trackId.isEmpty() || next.trackId == pending_.trackId)) return;
    if (next.behind && !hasFrame_) {
        next.main.reset(); next.incoming.reset(); next.mix = 0;
        if (frozen_ && !thawed()) { thaw_ = QDeadlineTimer(1500); retick(); }
    }
    if (!next.main && hasFrame_) {
        const bool otherTrack = !next.trackId.isEmpty() && !pending_.trackId.isEmpty()
                             && next.trackId != pending_.trackId;
        if (!otherTrack && !next.uncovered) return;
    }
    pending_ = std::move(next);
    const bool has = pending_.main != nullptr;
    const bool revive = has && !hasFrame_;
    if (has != hasFrame_) { hasFrame_ = has; emit hasFrameChanged(); }
    const bool changed = pending_.main != view_.main || pending_.incoming != view_.incoming
                      || pending_.mix != view_.mix;
    if (changed && (isVisible() || revive) && (has || dropNode_)) update();
}

void VideoSurface::retick() {
    const bool on = running_ && (!frozen_ || thawed()) && window();
    const QQuickItem* p = parentItem();
    tick_.setInterval(p && !p->isVisible() ? 100 : 16);
    if (on && !tick_.isActive()) tick_.start();
    if (!on) tick_.stop();
}

void VideoSurface::setRunning(bool on) {
    if (running_ == on) return;
    running_ = on; emit runningChanged(); retick();
    if (on) fetch();
    else dropPicture();
}

void VideoSurface::dropPicture() {
    pending_ = {};
    dropNode_ = true;
    if (hasFrame_) { hasFrame_ = false; emit hasFrameChanged(); }
    update();
}

void VideoSurface::setFrozen(bool on) {
    if (frozen_ == on) return;
    frozen_ = on; emit frozenChanged();
    if (!on) thaw_ = QDeadlineTimer();
    retick();
    if (!on) update();
}

void VideoSurface::setFit(const QString& fit) {
    if (fit == fit_ || (fit != QLatin1String("fill") && fit != QLatin1String("fit")
                        && fit != QLatin1String("stretch"))) return;
    fit_ = fit; emit fitChanged(); update();
}

void VideoSurface::setFillMix(qreal mix) {
    mix = std::clamp(mix, 0.0, 1.0);
    if (qFuzzyCompare(mix + 1, fillMix_ + 1)) return;
    fillMix_ = mix; emit fillMixChanged(); update();
}

void VideoSurface::setFilter(const QString& code) {
    if (code == filter_) return;
    filter_ = code;
    filterLayers_ = mediafilter::parse(code);
    emit filterChanged();
    update();
}

void VideoSurface::setContentRect(const QRectF& r) {
    if (r == contentRect_) return;
    contentRect_ = r;
    QMetaObject::invokeMethod(this, &VideoSurface::contentRectChanged, Qt::QueuedConnection);
}

void VideoSurface::itemChange(ItemChange change, const ItemChangeData& value) {
    QQuickItem::itemChange(change, value);
    if (change == ItemVisibleHasChanged || change == ItemSceneChange) retick();
    if (change == ItemVisibleHasChanged && value.boolValue) update();
    if (change == ItemVisibleHasChanged && !value.boolValue && !running_) dropPicture();
}

void VideoSurface::geometryChange(const QRectF& newGeometry, const QRectF& oldGeometry) {
    QQuickItem::geometryChange(newGeometry, oldGeometry);
    if (newGeometry.size() != oldGeometry.size()) update();
}

QSGNode* VideoSurface::updatePaintNode(QSGNode* old, UpdatePaintNodeData*) {
#ifdef MELO_VIDEOSURFACE_TEST
    ++paintCount;
#endif
#ifdef MELO_VIDEO_PLANES
    if (window() != planarWindow_) {
        planarWindow_ = window();
        const char* why = videoPlanesUnusable(window());
        planar_ = !why;
        if (why) std::fprintf(stderr, "[video] textures: RGBA (%s)\n", why);
        else {
            std::fprintf(stderr, "[video] textures: planes on %s, %s\n", window()->rhi()->backendName(),
                         window()->rhi()->driverInfo().deviceName.constData());
            videoPlanesWarm(window());
        }
    }
#endif
    auto* node = static_cast<Node*>(old);
    if (dropNode_) {
        dropNode_ = false;
        delete node; node = nullptr;
        view_ = {}; setContentRect({});
    }
    if (node && frozen_ && !pending_.trackId.isEmpty() && pending_.trackId != node->heldTrack) {
        delete node; node = nullptr;
        view_ = {}; setContentRect({});
    }
    const QRectF bounds = boundingRect();
    if (node && ((frozen_ && !thawed()) || !pending_.main)) {
        setContentRect(node->main.place(bounds, fit_, fillMix_));
        node->main.filterWith(filterLayers_);
        if (node->incoming && !node->incoming->empty()) node->incoming->place(bounds, fit_, fillMix_);
        return node;
    }
    if (!pending_.main) { view_ = {}; setContentRect({}); return nullptr; }
    if (!node) node = new Node;
    if (!node->main.show(window(), pending_.main, planar_)) {
        view_ = pending_;
        if (node->main.empty()) { delete node; setContentRect({}); return nullptr; }
        setContentRect(node->main.place(bounds, fit_, fillMix_));
        if (node->incoming && !node->incoming->empty()) node->incoming->place(bounds, fit_, fillMix_);
        return node;
    }
    setContentRect(node->main.place(bounds, fit_, fillMix_));
    node->main.filterWith(filterLayers_);

    const bool dissolving = pending_.incoming && pending_.mix > 0;
    if (dissolving) {
        const bool fresh = !node->fade;
        if (fresh) {
            node->fade = new QSGOpacityNode;
            node->incoming = std::make_unique<Picture>(node->fade);
        }
        if (node->incoming->show(window(), pending_.incoming, planar_)) {
            node->incoming->place(bounds, fit_, fillMix_);
            node->incoming->filterWith(filterLayers_);
            node->fade->setOpacity(std::min(1.0, pending_.mix));
            if (fresh) node->appendChildNode(node->fade);
        } else if (fresh) {
            node->incoming.reset();
            delete node->fade; node->fade = nullptr;
        }
    } else if (node->fade) {
        node->incoming.reset();
        node->removeChildNode(node->fade);
        delete node->fade;
        node->fade = nullptr;
    }
    node->heldTrack = pending_.trackId;
    view_ = pending_;
    return node;
}
