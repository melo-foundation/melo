#include "PluginWindowHost.h"
#include "WindowMask.h"
#include "NextFrame.h"
#include "WindowDecl.h"
#include "WindowShape.h"
#include "PluginUiHost.h"
#include "SpectrumSource.h"
#include "WindowController.h"

#include <QJsonArray>
#include <QLoggingCategory>
#include <QJsonObject>
#include <QPolygon>
#include <QQuickItem>
#include <QQuickWindow>
#include <QGuiApplication>
#include <QScopedValueRollback>
#include <QSet>
#include <QTimer>
#include <QtMath>
#include <QtNumeric>
#include <cstdio>
#include <atomic>

Q_LOGGING_CATEGORY(loggerWindows, "melo.plugin.windows", QtWarningMsg)

static bool captionSafe(const QString& s) {
    if (s.isEmpty() || s.size() > 64) return false;
    for (const QChar c : s) {
        const ushort u = c.unicode();
        const bool ok = (u >= 'a' && u <= 'z') || (u >= 'A' && u <= 'Z')
                     || (u >= '0' && u <= '9') || u == '-' || u == '_';
        if (!ok) return false;
    }
    return true;
}

static QString nextSpectrumOwner() {
    static std::atomic<int> n{0};
    const int i = n.fetch_add(1);
    return i == 0 ? QStringLiteral("plugin-windows")
                  : QStringLiteral("plugin-windows#%1").arg(i);
}

PluginWindowHost::PluginWindowHost(PluginUiHost* ui, MeloUi* bridge, QWindow* transientParent,
                                   WindowController* wc, SpectrumSource* spectrum,
                                   QObject* parent)
    : QObject(parent), ui_(ui), bridge_(bridge), transientParent_(transientParent), wc_(wc),
      spectrum_(spectrum), spectrumOwner_(nextSpectrumOwner()) {

    notify_ = new QTimer(this);
    notify_->setSingleShot(true);
    notify_->setInterval(0);
    connect(notify_, &QTimer::timeout, this, [this] {
        const QStringList ids = pendingNotify_;
        pendingNotify_.clear();
        QPointer<PluginWindowHost> alive(this);
        for (const QString& id : ids) {
            if (!alive) return;
            const auto it = wins_.constFind(id);
            if (it != wins_.cend() && it->facade) it->facade->notifyChanged();
        }
    });

    resettle_ = new QTimer(this);
    resettle_->setSingleShot(true);
    resettle_->setInterval(120);
    connect(resettle_, &QTimer::timeout, this, [this] {
        if (settle_ && settle_->isActive()) { resettle_->start(); return; }
        const QStringList ids = pendingReflow_;
        pendingReflow_.clear();
        for (const QString& id : ids) reflowDocked(id);
    });

    if (wc_) {
        connect(wc_, &WindowController::mainGeometry, this,
                [this](int x, int y, int, int, bool) {
            mainPos_ = QPoint(x, y);
            haveMainPos_ = true;
            if (placeWanted_) { placeWanted_ = false; placeInitial(); }
        });
        connect(wc_, &WindowController::windowGeometry, this,
                [this](const QString& caption, int x, int y, int, int) {
            onWindowGeometry(caption, x, y);
        });
    }
}

QPoint PluginWindowHost::posOf(const Win& w) { return w.pos; }

void PluginWindowHost::notifyLater(const QString& id) {
    if (!pendingNotify_.contains(id)) pendingNotify_ << id;
    if (notify_ && !notify_->isActive()) notify_->start();
}

QPoint PluginWindowHost::dockPoint(const QRect& t, Dock edge, const QSize& size) {
    switch (edge) {
    case Dock::Below: return QPoint(t.x(), t.y() + t.height());
    case Dock::Above: return QPoint(t.x(), t.y() - size.height());
    case Dock::Right: return QPoint(t.x() + t.width(), t.y());
    case Dock::Left:  return QPoint(t.x() - size.width(), t.y());
    case Dock::None:  break;
    }
    return QPoint();
}

QSize PluginWindowHost::dockSize(const Win& w) {
    if (!w.win) return QSize();
    return w.wanted ? w.size : QSize(0, 0);
}

using windowdecl::kMaxWindowEdge;
using windowdecl::axisBase;

static constexpr int kNoSizeLimit = (1 << 24) - 1;

QSize PluginWindowHost::quantiseSize(const QJsonObject& decl, const QSize& req) {
    return windowdecl::quantiseSize(decl, req);
}

Qt::Edges PluginWindowHost::resizeEdges(const QJsonObject& decl) {
    const QString axes = decl.value(QStringLiteral("resize")).toObject()
                             .value(QStringLiteral("axes")).toString();
    Qt::Edges e;
    if (axes == QLatin1String("v") || axes == QLatin1String("vh")) e |= Qt::BottomEdge;
    if (axes == QLatin1String("h") || axes == QLatin1String("vh")) e |= Qt::RightEdge;
    return e;
}

Qt::Edges PluginWindowHost::resizeGrabEdges(const QString& id) const {
    const auto it = wins_.constFind(id);
    if (it == wins_.cend() || !it->win) return {};
    if (!active_ || !it->wanted) return {};
    if (it->shaded) return {};
    return resizeEdges(it->decl);
}

void PluginWindowHost::applySizeLimits(Win& w) {
    if (!w.win) return;
    const int declW = w.decl.value(QStringLiteral("width")).toInt();
    const int declH = w.decl.value(QStringLiteral("height")).toInt();
    if (w.shaded) {
        const int shadeH = w.decl.value(QStringLiteral("shade")).toObject()
                                 .value(QStringLiteral("height")).toInt();
        if (shadeH > 0) {
            w.win->setMinimumSize(QSize(declW, shadeH));
            w.win->setMaximumSize(QSize(declW, shadeH));
            return;
        }
    }
    const QJsonObject r = w.decl.value(QStringLiteral("resize")).toObject();
    const QString axes = r.value(QStringLiteral("axes")).toString();
    const bool horz = axes == QLatin1String("h") || axes == QLatin1String("vh");
    const bool vert = axes == QLatin1String("v") || axes == QLatin1String("vh");
    const int minW = horz ? axisBase(r.value(QStringLiteral("minWidth")).toInt(), declW) : declW;
    const int minH = vert ? axisBase(r.value(QStringLiteral("minHeight")).toInt(), declH) : declH;
    w.win->setMinimumSize(QSize(minW, minH));
    w.win->setMaximumSize(QSize(horz ? kNoSizeLimit : declW,
                                vert ? kNoSizeLimit : declH));
}

static int scaledPixel(int value, double scale, bool zeroMeansAbsent = false) {
    if (zeroMeansAbsent && value <= 0) return 0;
    return qMax(1, qRound(value * scale));
}

static QJsonObject scaledWindowDecl(const QJsonObject& logical, double scale) {
    QJsonObject d = logical;
    for (const QString& key : {QStringLiteral("width"), QStringLiteral("height")})
        d.insert(key, scaledPixel(logical.value(key).toInt(), scale));
    QJsonObject shade = logical.value(QStringLiteral("shade")).toObject();
    if (!shade.isEmpty()) {
        shade.insert(QStringLiteral("height"),
                     scaledPixel(shade.value(QStringLiteral("height")).toInt(), scale));
        d.insert(QStringLiteral("shade"), shade);
    }
    QJsonObject resize = logical.value(QStringLiteral("resize")).toObject();
    if (!resize.isEmpty()) {
        for (const QString& key : {QStringLiteral("stepH"), QStringLiteral("stepW"),
                                   QStringLiteral("minHeight"), QStringLiteral("minWidth")})
            if (resize.contains(key))
                resize.insert(key, scaledPixel(resize.value(key).toInt(), scale, true));
        d.insert(QStringLiteral("resize"), resize);
    }
    return d;
}

static QSize quantiseAtScale(const QJsonObject& logicalDecl, const QSize& physical,
                             double scale) {
    const QSize logical(qRound(physical.width() / scale),
                        qRound(physical.height() / scale));
    const QSize permitted = PluginWindowHost::quantiseSize(logicalDecl, logical);
    return QSize(qMax(1, qRound(permitted.width() * scale)),
                 qMax(1, qRound(permitted.height() * scale)));
}

static QRegion scaledRegion(const QRegion& source, double scale) {
    if (qFuzzyCompare(scale, 1.0) || source.isEmpty()) return source;
    QRegion out;
    for (const QRect& r : source) {
        const int left = qRound(r.left() * scale);
        const int top = qRound(r.top() * scale);
        const int right = qRound((r.right() + 1) * scale);
        const int bottom = qRound((r.bottom() + 1) * scale);
        if (right > left && bottom > top)
            out += QRegion(left, top, right - left, bottom - top);
    }
    return out;
}

PluginWindowHost::~PluginWindowHost() { teardown(); }

bool PluginWindowHost::build(const QJsonObject& uiBlock, double scale) {
    error_.clear();
    scale_ = qBound(0.5, qIsFinite(scale) ? scale : 1.0, 4.0);
    if (!ui_ || !bridge_) { error_ = QStringLiteral("no plugin ui host"); return false; }
    if (!wins_.isEmpty()) { error_ = QStringLiteral("already built"); return false; }

    const QString pluginId = bridge_->pluginId();
    if (!captionSafe(pluginId)) {
        error_ = QStringLiteral("plugin id is not usable as a window caption: %1").arg(pluginId);
        return false;
    }
    const QJsonArray decls = uiBlock.value(QStringLiteral("windows")).toArray();
    if (decls.isEmpty()) { error_ = QStringLiteral("ui.windows is empty"); return false; }
    baseSnapDistance_ = qBound(0, uiBlock.value(QStringLiteral("snap")).toObject()
                                      .value(QStringLiteral("distance")).toInt(10), 200);
    snapDistance_ = qRound(baseSnapDistance_ * scale_);

    for (const QJsonValue& v : decls) {
        const QJsonObject logicalDecl = v.toObject();
        if (const QString why = windowdecl::error(logicalDecl); !why.isEmpty()) {
            error_ = why;
            teardown();
            return false;
        }
        QJsonObject d = scaledWindowDecl(logicalDecl, scale_);
        const QString id = d.value(QStringLiteral("id")).toString();
        if (!captionSafe(id)) {
            error_ = QStringLiteral("window id is not usable as a window caption: %1").arg(id);
            teardown();
            return false;
        }
        if (wins_.contains(id)) {
            error_ = QStringLiteral("duplicate window id: %1").arg(id);
            teardown();
            return false;
        }
        const int w = d.value(QStringLiteral("width")).toInt();
        const int h = d.value(QStringLiteral("height")).toInt();
        if (w <= 0 || h <= 0) {
            error_ = QStringLiteral("window %1: width and height must be positive").arg(id);
            teardown();
            return false;
        }

        Win rec;
        rec.logicalDecl = logicalDecl;
        rec.decl = d;
        rec.id = id;
        rec.title = QStringLiteral("melo-plugin-%1-%2").arg(pluginId, id);
        rec.wanted = d.value(QStringLiteral("initial")).toString() != QStringLiteral("hidden");
        rec.fullHeight = h;
        rec.win = new QQuickWindow();
        rec.win->setTransientParent(transientParent_.data());
        rec.win->setFlags(Qt::Window | Qt::FramelessWindowHint);
        rec.win->setColor(Qt::transparent);
        rec.win->setTitle(rec.title);
        rec.win->resize(w, h);
        if (wc_) wc_->setNoEdgeTiling(rec.win, true);
        rec.size = QSize(w, h);
        rec.gate = new QQuickItem(rec.win->contentItem());
        rec.gate->setSize(QSizeF(w, h));
        const QString backing = d.value(QStringLiteral("backing")).toString();
        if (backingFactory_ && (backing == QLatin1String("menu") || backing == QLatin1String("window"))) {
            if (QQuickItem* b = backingFactory_(backing)) {
                b->setParent(rec.gate);
                b->setParentItem(rec.gate);
                b->setZ(-1);
                b->setTransformOrigin(QQuickItem::TopLeft);
                b->setScale(scale_);
                b->setSize(QSizeF(w / scale_, h / scale_));
                rec.backing = b;
            }
        }
        rec.facade = new MeloUiWindow(id, this, this);
        rec.lastPos = rec.pos = rec.win->position();

        wins_.insert(id, rec);
        order_ << id;
        if (d.value(QStringLiteral("primary")).toBool()) primaryId_ = id;

        QQuickWindow* win = rec.win;
        auto moved = [this, id] {
            auto it = wins_.find(id);
            if (it == wins_.end() || !it->win) return;
            notifyLater(id);
            if (moving_) { it->lastPos = it->win->position(); return; }
            if (it->kwinOwnsPos) return;
            if (it->pos == it->win->position()) return;
            it->pos = it->win->position();
            movedId_ = id;
            settle_->start();
        };
        connect(win, &QWindow::xChanged, this, [moved](int) { moved(); });
        connect(win, &QWindow::yChanged, this, [moved](int) { moved(); });
        auto resized = [this, id] {
            auto it = wins_.find(id);
            if (it == wins_.end() || !it->win) return;
            if (it->hostsPanels > 1) return;
            it->size = QSize(it->win->width(), it->win->height());
            const bool resizingNow = id == holdId_;
            if (!it->shaded && !it->userMoving) {
                const QSize cur(it->win->width(), it->win->height());
                const QSize want = quantiseAtScale(it->logicalDecl, cur, scale_);
                if (want != cur) {
                    qCDebug(loggerWindows) << "QUANTISE" << id << cur << "->" << want;
                    it->win->resize(want);
                }
            }
            const QSizeF sz(it->win->width(), it->win->height());
            if (it->gate) {
                it->gate->setSize(sz);
                const QSizeF logical(sz.width() / scale_, sz.height() / scale_);
                for (QQuickItem* child : it->gate->childItems()) {
                    child->setScale(scale_);
                    child->setTransformOrigin(QQuickItem::TopLeft);
                    child->setSize(logical);
                }
            }
            notifyLater(id);
            if (!it->userMoving && !resizingNow) reflowLater(id);
        };
        connect(win, &QWindow::widthChanged, this, [resized](int) { resized(); });
        connect(win, &QWindow::heightChanged, this, [resized](int) { resized(); });
        if (QQuickItem* b = wins_[id].backing.data()) {
            auto again = [this, id] { auto it = wins_.find(id); if (it != wins_.end()) applyBacking(*it); };
            const int p = b->metaObject()->indexOfProperty("glass");
            if (p >= 0 && b->metaObject()->property(p).hasNotifySignal()) {
                const QMetaMethod sig = b->metaObject()->property(p).notifySignal();
                const int slot = metaObject()->indexOfSlot("reapplyBackings()");
                if (slot >= 0) connect(b, sig, this, metaObject()->method(slot));
            }
            connect(win, &QWindow::visibleChanged, this, [again](bool) { again(); });
        }

        Win& made = wins_[id];
        applySizeLimits(made);
        const QSize declared(w, h);
        const QSize want = quantiseAtScale(made.logicalDecl, declared, scale_);
        if (want != declared) {
            std::fprintf(stderr, "[melo] plugin %s: window %s declares %dx%d, which its own "
                                 "resize block does not permit — opening at %dx%d\n",
                         pluginId.toUtf8().constData(), id.toUtf8().constData(),
                         declared.width(), declared.height(), want.width(), want.height());
            made.win->resize(want);
            made.size = want;
            made.fullHeight = want.height();
        }
    }
    if (primaryId_.isEmpty()) primaryId_ = order_.first();

    QVariantMap facades;
    for (const QString& id : order_)
        facades.insert(id, QVariant::fromValue(static_cast<QObject*>(wins_[id].facade)));
    bridge_->setWindows(facades);

    for (const QString& id : order_) {
        Win& rec = wins_[id];
        QObject* content = ui_->createWindowContent(
            rec.decl.value(QStringLiteral("qml")).toString(), rec.gate);
        if (!content) {
            error_ = ui_->errorString();
            teardown();
            return false;
        }
        if (auto* item = qobject_cast<QQuickItem*>(content)) {
            const QSizeF logical(rec.win->width() / scale_, rec.win->height() / scale_);
            item->setScale(scale_);
            item->setTransformOrigin(QQuickItem::TopLeft);
            item->setSize(logical);
        }
        rec.win->setVisible(true);
        rec.win->installEventFilter(this);
    }

    placeInitial();
    watchWindows();
    setActive(true);
    return true;
}

void PluginWindowHost::watchWindows() {
    if (alwaysUp_ && wc_) wc_->setPluginWindowsAlwaysUp(windowTitles(), true);
    if (wc_) wc_->watchWindowGeometry(windowTitles());
}

void PluginWindowHost::syncWindowGlue() {
    if (!wc_) return;
    QVariantList links;
    QHash<QString, QHash<QString, QPoint>> installedLinks;
    for (const QString& leaderId : order_) {
        const Win& leader = wins_[leaderId];
        if (!leader.win || !leader.wanted) continue;
        for (const QString& followerId : order_) {
            if (followerId == leaderId) continue;
            const Win& follower = wins_[followerId];
            if (!follower.win || !follower.wanted) continue;

            QString cur = followerId;
            QSet<QString> seen;
            bool descendant = false;
            int budget = order_.size() + 1;
            while (budget-- > 0 && wins_.contains(cur) && !seen.contains(cur)) {
                seen.insert(cur);
                const Win& child = wins_[cur];
                if (!child.docked) break;
                const QString parent = child.decl.value(QStringLiteral("snapTo")).toString();
                if (parent == leaderId) { descendant = true; break; }
                if (parent.isEmpty() || parent == cur) break;
                cur = parent;
            }
            if (!descendant) continue;
            const QPoint d = posOf(follower) - posOf(leader);
            installedLinks[leaderId][followerId] = d;
            links << QVariantMap{{QStringLiteral("leader"), leader.title},
                                 {QStringLiteral("follower"), follower.title},
                                 {QStringLiteral("dx"), d.x()},
                                 {QStringLiteral("dy"), d.y()}};
        }
    }
    const bool installed = wc_->setPluginWindowGlue(links);
    glueLinks_ = installed ? installedLinks : QHash<QString, QHash<QString, QPoint>>{};
    qCDebug(loggerWindows) << "GLUE" << links.size() << "links, installed" << installed
                           << links;
}

void PluginWindowHost::teardown() {
    if (spectrum_) spectrum_->request(spectrumOwner_, false);
    if (wc_) {
        wc_->setPluginWindowGlue({});
        wc_->watchWindowGeometry(QStringList());
    }
    if (bridge_) bridge_->setWindows({});
    for (const QString& id : order_) {
        Win& w = wins_[id];
        delete w.win;
        delete w.facade;
    }
    wins_.clear();
    order_.clear();
    primaryId_.clear();
}

QVariantList PluginWindowHost::opacityEntries() const {
    QVariantList ops;
    for (const QString& id : order_) {
        const Win w = wins_.value(id);
        const bool eff = active_ && w.wanted;
        ops << QVariantMap{{QStringLiteral("title"), w.title},
                           {QStringLiteral("opacity"), eff ? 1.0 : 0.0}};
    }
    return ops;
}

void PluginWindowHost::setActive(bool on, bool applyOpacity) {
    active_ = on;
    applyState(applyOpacity);
    for (const QString& id : order_) notifyLater(id);
}

void PluginWindowHost::beginHold(const QString& id) {
    if (holdId_ == id) return;
    holdId_ = id;
    qApp->installEventFilter(this);
    holdArmed_ = false;
    QTimer::singleShot(250, this, [this] { holdArmed_ = true; });
}

void PluginWindowHost::endHold() {
    if (holdId_.isEmpty()) return;
    const QString id = holdId_;
    holdId_.clear();
    holdArmed_ = false;
    qApp->removeEventFilter(this);
    for (QWindow* w : QGuiApplication::topLevelWindows())
        if (w->isVisible()) w->requestUpdate();
    auto it = wins_.find(id);
    if (it == wins_.end() || !it->win || it->shaded) return;
    const QSize cur(it->win->width(), it->win->height());
    const QSize want = quantiseAtScale(it->logicalDecl, cur, scale_);
    if (want != cur) it->win->resize(want);
    reflowLater(id);
}

void PluginWindowHost::setAlwaysUp(bool on) {
    if (alwaysUp_ == on) return;
    alwaysUp_ = on;
    if (wc_) wc_->setPluginWindowsAlwaysUp(windowTitles(), alwaysUp_);
}

void PluginWindowHost::setFrozen(bool on) {
    if (frozen_ == on) return;
    frozen_ = on;
    if (frozen_) return;
    endHold();
    for (const QString& id : order_)
        if (QQuickWindow* w = wins_.value(id).win) w->update();
}

bool PluginWindowHost::eventFilter(QObject* obj, QEvent* ev) {
    if (ev->type() == QEvent::Enter || ev->type() == QEvent::Leave)
        for (const QString& id : order_)
            if (const Win& w = wins_[id]; w.win == obj && w.backing)
                w.backing->setProperty("hovered", ev->type() == QEvent::Enter);
    if (!holdId_.isEmpty()) {
        if (holdArmed_) {
            const bool onHeld = obj == wins_.value(holdId_).win;
            switch (ev->type()) {
            case QEvent::MouseButtonRelease:
                QTimer::singleShot(0, this, [this] { endHold(); });
                break;
            case QEvent::Enter: case QEvent::HoverEnter: case QEvent::HoverMove:
            case QEvent::MouseMove:
                if (onHeld) QTimer::singleShot(0, this, [this] { endHold(); });
                break;
            default: break;
            }
        }
        if (ev->type() == QEvent::UpdateRequest
            && obj != wins_.value(holdId_).win && qobject_cast<QWindow*>(obj))
            return true;
    }
    if (frozen_ && ev->type() == QEvent::UpdateRequest) {
        for (const QString& id : order_)
            if (wins_.value(id).win == obj) return true;
    }
    return QObject::eventFilter(obj, ev);
}

void PluginWindowHost::applyState(bool applyOpacity) {
    for (const QString& id : order_) {
        Win& w = wins_[id];
        if (!w.win) continue;
        const bool eff = active_ && w.wanted;
        if (w.gate) w.gate->setVisible(eff);
        applyMask(w);
    }
    if (wc_ && applyOpacity) wc_->setWindowOpacities(opacityEntries());
    syncSpectrum();
}

void PluginWindowHost::syncSpectrum() {
    if (!spectrum_) return;
    bool want = false;
    for (const QString& id : std::as_const(order_)) {
        const auto it = wins_.constFind(id);
        if (it != wins_.cend() && it->win && active_ && it->wanted) { want = true; break; }
    }
    spectrum_->request(spectrumOwner_, want);
}

QPoint PluginWindowHost::snapTarget(const QString& id, bool* snapped, Dock* edge) const {
    if (snapped) *snapped = false;
    if (edge) *edge = Dock::None;
    const auto it = wins_.constFind(id);
    if (it == wins_.cend() || !it->win) return QPoint();
    const QPoint cur = posOf(*it);
    const QString tid = it->decl.value(QStringLiteral("snapTo")).toString();
    if (tid.isEmpty() || tid == id || snapDistance_ <= 0) return cur;
    const auto tt = wins_.constFind(tid);
    if (tt == wins_.cend() || !tt->win) return cur;

    const QRect t(posOf(*tt), dockSize(*tt));
    const QSize sz = dockSize(*it);
    for (const Dock e : {Dock::Below, Dock::Above, Dock::Right, Dock::Left}) {
        const QPoint c = dockPoint(t, e, sz);
        if (qAbs(c.x() - cur.x()) <= snapDistance_ && qAbs(c.y() - cur.y()) <= snapDistance_) {
            if (snapped) *snapped = true;
            if (edge) *edge = e;
            return c;
        }
    }
    return cur;
}

void PluginWindowHost::reflowDocked(const QString& id) {
    if (!wins_.contains(id)) return;
    QVariantList moves;
    QSet<QString> seen{id};
    QStringList work{id};
    int budget = order_.size() + 1;
    while (!work.isEmpty() && budget-- > 0) {
        const QString parent = work.takeFirst();
        const Win& p = wins_[parent];
        if (!p.win) continue;
        const QRect pr(posOf(p), dockSize(p));
        for (const QString& cid : order_) {
            if (seen.contains(cid)) continue;
            Win& c = wins_[cid];
            if (!c.win || !c.docked || c.edge == Dock::None
                || c.decl.value(QStringLiteral("snapTo")).toString() != parent) continue;
            seen.insert(cid);
            moveWindow(c, dockPoint(pr, c.edge, dockSize(c)), moves);
            work << cid;
        }
    }
    for (const QString& wid : order_)
        if (wins_[wid].win) wins_[wid].lastPos = posOf(wins_[wid]);
    if (!moves.isEmpty() && wc_) wc_->moveWindows(moves);
    syncWindowGlue();
}

void PluginWindowHost::reflowLater(const QString& id) {
    if (!pendingReflow_.contains(id)) pendingReflow_ << id;
    if (resettle_ && !resettle_->isActive()) resettle_->start();
}

void PluginWindowHost::moveWindow(Win& w, const QPoint& to, QVariantList& moves) {
    if (!w.win || posOf(w) == to) return;
    qCDebug(loggerWindows) << "MOVE" << w.title << posOf(w) << "->" << to;
    QScopedValueRollback<bool> guard(moving_, true);
    w.win->setPosition(to);
    moves << QVariantMap{{QStringLiteral("title"), w.title},
                         {QStringLiteral("x"), to.x()}, {QStringLiteral("y"), to.y()}};
    w.lastPos = w.pos = to;
    w.placedByUs = true;
    notifyLater(w.id);
}

void PluginWindowHost::onWindowGeometry(const QString& caption, int x, int y) {
    QString id;
    for (const QString& k : order_)
        if (wins_.value(k).title == caption) { id = k; break; }
    if (id.isEmpty()) return;
    if (id == holdId_) endHold();
    Win& w = wins_[id];
    if (!w.win) return;
    const QPoint at(x, y);

    if (!w.kwinOwnsPos) {
        w.kwinOwnsPos = true;
        if (!w.placedByUs) {
            w.lastPos = w.pos = at;
            notifyLater(id);
        }
        return;
    }

    const bool finishingMove = w.userMoving;
    qCDebug(loggerWindows) << "REPORT" << id << "at" << at << "known" << w.pos
                           << "last" << w.lastPos << "placedByUs" << w.placedByUs
                           << "userMoving" << w.userMoving
                           << "size" << (w.win ? w.win->size() : QSize());
    w.userMoving = false;
    auto restoreSizeAfterMove = [&] {
        if (!finishingMove || w.shaded || !w.sizeAtGrab.isValid()) return;
        const QSize cur(w.win->width(), w.win->height());
        if (cur != w.sizeAtGrab) w.win->resize(w.sizeAtGrab);
        w.sizeAtGrab = QSize();
    };

    if (w.placedByUs) {
        w.placedByUs = false;
        const QPoint asked = w.lastPos;
        const bool echo = qAbs(at.x() - asked.x()) <= 2 && qAbs(at.y() - asked.y()) <= 2;
        w.pos = at;
        notifyLater(id);
        if (echo) {
            w.lastPos = at;
            restoreSizeAfterMove();
            return;
        }
    } else if (w.pos == at) {
        restoreSizeAfterMove();
        return;
    } else {
        w.pos = at;
        notifyLater(id);
    }

    restoreSizeAfterMove();
    if (moving_) return;
    applySnap(id);
}

void PluginWindowHost::applySnap(const QString& movedId) {
    if (moving_) return;
    auto it = wins_.find(movedId);
    if (it == wins_.end() || !it->win) return;

    QVariantList moves;
    const QPoint reported = posOf(*it);
    const QHash<QString, QPoint> carried = glueLinks_.value(movedId);
    const QPoint before = it->lastPos;
    bool snapped = false;
    Dock edge = Dock::None;
    const QPoint want = snapTarget(movedId, &snapped, &edge);
    qCDebug(loggerWindows) << "SNAP" << movedId << "at" << posOf(*it)
                           << "-> want" << want << "snapped" << snapped
                           << "wasDocked" << it->docked
                           << "dist" << snapDistance_
                           << "delta" << (want - posOf(*it));
    it->docked = snapped;
    it->edge = edge;
    if (want != posOf(*it)) moveWindow(*it, want, moves);
    const QPoint delta = posOf(*it) - before;

    if (!delta.isNull()) {
        QSet<QString> seen{movedId};
        QStringList work{movedId};
        int budget = order_.size() + 1;
        while (!work.isEmpty() && budget-- > 0) {
            const QString parent = work.takeFirst();
            for (const QString& cid : order_) {
                if (seen.contains(cid)) continue;
                Win& c = wins_[cid];
                if (!c.win || !c.docked
                    || c.decl.value(QStringLiteral("snapTo")).toString() != parent) continue;
                seen.insert(cid);
                const QPoint target = posOf(c) + delta;
                if (carried.contains(cid) && target == reported + carried.value(cid)) {
                    qCDebug(loggerWindows) << "CARRIED" << c.title << "->" << target
                                           << "(glue already placed it)";
                    c.lastPos = c.pos = target;
                    notifyLater(cid);
                } else {
                    moveWindow(c, target, moves);
                }
                work << cid;
            }
        }
    }
    for (const QString& id : order_)
        if (wins_[id].win) wins_[id].lastPos = posOf(wins_[id]);
    if (!moves.isEmpty() && wc_) wc_->moveWindows(moves);
    syncWindowGlue();
}

void PluginWindowHost::placeInitial(bool force) {
    if (order_.isEmpty()) return;
    if (!force && wc_ && wc_->kwinAvailable() && !haveMainPos_) {
        placeWanted_ = true;
        if (!wc_->reportMainGeometry()) { placeInitial(true); return; }
        QTimer::singleShot(1500, this, [this] {
            if (!placeWanted_) return;
            placeWanted_ = false;
            placeInitial(true);
        });
        return;
    }
    const bool clientKnowsPositions = !(wc_ && wc_->kwinAvailable());
    if (!haveMainPos_ && !clientKnowsPositions) {
        std::fprintf(stderr, "[melo] plugin %s: no KWin geometry report — plugin windows keep "
                             "the compositor's placement (not docked)\n",
                     bridge_ ? bridge_->pluginId().toUtf8().constData() : "?");
        return;
    }
    const QPoint base = haveMainPos_ ? mainPos_
                      : (transientParent_ ? transientParent_->position() : QPoint());
    QVariantList moves;
    QHash<QString, QPoint> at;
    QSet<QString> placed;
    at.insert(primaryId_, base);
    moveWindow(wins_[primaryId_], base, moves);
    placed.insert(primaryId_);
    for (const QString& id : order_) {
        if (placed.contains(id)) continue;
        Win& w = wins_[id];
        const QString tid = w.decl.value(QStringLiteral("snapTo")).toString();
        if (!placed.contains(tid)) continue;
        const QPoint to = dockPoint(QRect(at.value(tid), dockSize(wins_[tid])),
                                    Dock::Below, dockSize(w));
        at.insert(id, to);
        moveWindow(w, to, moves);
        qCDebug(loggerWindows) << "DOCK(initial)" << id << "-> docked=true";
        w.docked = true;
        w.edge = Dock::Below;
        placed.insert(id);
    }
    for (const QString& id : order_)
        if (wins_[id].win) wins_[id].lastPos = at.contains(id) ? at.value(id)
                                                               : posOf(wins_[id]);
    if (!moves.isEmpty() && wc_) wc_->moveWindows(moves);
    syncWindowGlue();
}

QVector<PluginWindowHost::Group> PluginWindowHost::windowGroups() const {
    QHash<QString, QStringList> adjacency;
    for (const QString& id : order_) {
        const Win& w = wins_.value(id);
        if (!w.win || !w.docked) continue;
        const QString target = w.decl.value(QStringLiteral("snapTo")).toString();
        if (target.isEmpty() || target == id || !wins_.contains(target)) continue;
        adjacency[id] << target;
        adjacency[target] << id;
    }

    QVector<Group> groups;
    QSet<QString> seen;
    for (const QString& start : order_) {
        if (seen.contains(start) || !wins_.value(start).win) continue;
        QSet<QString> member;
        QStringList work{start};
        seen.insert(start);
        member.insert(start);
        while (!work.isEmpty()) {
            const QString cur = work.takeFirst();
            for (const QString& next : adjacency.value(cur)) {
                if (member.contains(next) || !wins_.value(next).win) continue;
                member.insert(next);
                seen.insert(next);
                work << next;
            }
        }

        Group g;
        for (const QString& id : order_) if (member.contains(id)) g.ids << id;

        QRect box;
        for (const QString& id : g.ids) {
            const Win& w = wins_.value(id);
            const QSize extent = dockSize(w);
            if (extent.isEmpty()) continue;
            box = box.isNull() ? QRect(posOf(w), extent) : box.united(QRect(posOf(w), extent));
        }
        g.origin = box.isNull() ? posOf(wins_.value(g.ids.first())) : box.topLeft();
        g.size = box.isNull() ? QSize() : box.size();
        for (const QString& id : g.ids) g.offset.insert(id, posOf(wins_.value(id)) - g.origin);
        groups << g;
    }
    return groups;
}

void PluginWindowHost::applyGroupMask(const Group& g) {
    if (g.ids.isEmpty()) return;
    Win& host = wins_[g.ids.first()];
    if (!host.win) return;

    QRegion want;
    bool anyEffective = false;
    bool everyShapeIsPlain = true;
    for (const QString& id : g.ids) {
        const Win& w = wins_.value(id);
        if (!active_ || !w.wanted) continue;
        anyEffective = true;
        const QPoint at = g.offset.value(id);
        if (w.shape.isEmpty()) want += QRect(at, w.size);
        else { everyShapeIsPlain = false; want += w.shape.translated(at); }
    }
    const QRegion mask = !anyEffective ? QRegion(-100, -100, 1, 1)
                       : (everyShapeIsPlain && g.ids.size() == 1) ? QRegion()
                       : want;
    if (host.win->mask() != mask) host.win->setMask(mask);
}

void PluginWindowHost::applyMasks() {
    for (const Group& g : windowGroups()) applyGroupMask(g);
}

void PluginWindowHost::applyGroups() {
    for (const QString& id : order_) wins_[id].hostsPanels = 0;

    for (const Group& g : windowGroups()) {
        const QString hostId = g.ids.first();
        Win& host = wins_[hostId];
        if (!host.win) continue;
        host.hostsPanels = g.ids.size();
        QQuickItem* into = host.win->contentItem();

        for (const QString& id : g.ids) {
            Win& w = wins_[id];
            if (!w.win || !w.gate) continue;
            if (w.gate->parentItem() != into) w.gate->setParentItem(into);
            w.gate->setPosition(QPointF(g.offset.value(id)));
            w.gate->setSize(QSizeF(w.size));
            const QSizeF logical(w.size.width() / scale_, w.size.height() / scale_);
            for (QQuickItem* child : w.gate->childItems()) {
                child->setScale(scale_);
                child->setTransformOrigin(QQuickItem::TopLeft);
                child->setSize(logical);
            }
            if (id != hostId && w.win->isVisible()) w.win->setVisible(false);
        }

        if (!g.size.isEmpty() && host.win->size() != g.size) host.win->resize(g.size);
        if (!host.win->isVisible()) host.win->setVisible(true);
        applyGroupMask(g);
    }
}

QStringList PluginWindowHost::windowTitles() const {
    QStringList titles;
    for (const QString& id : order_) titles << wins_.value(id).title;
    return titles;
}

QRect PluginWindowHost::pluginWindowRect(const QString& id) const {
    const auto it = wins_.constFind(id);
    if (it == wins_.cend() || !it->win) return {};
    return QRect(posOf(*it), it->size);
}

bool PluginWindowHost::pluginWindowShown(const QString& id) const {
    const auto it = wins_.constFind(id);
    return it != wins_.cend() && it->wanted;
}

bool PluginWindowHost::pluginWindowShaded(const QString& id) const {
    const auto it = wins_.constFind(id);
    return it != wins_.cend() && it->shaded;
}

void PluginWindowHost::dismissWindows() {
    for (const QString& id : order_) setPluginWindowShown(id, false);
}

void PluginWindowHost::setPluginWindowShown(const QString& id, bool on) {
    auto it = wins_.find(id);
    if (it == wins_.end() || it->wanted == on) return;
    it->wanted = on;
    const QString tid = it->decl.value(QStringLiteral("snapTo")).toString();
    reflowDocked(wins_.contains(tid) ? tid : id);
    applyState();
    notifyLater(id);
}

void PluginWindowHost::togglePluginWindowShade(const QString& id) {
    auto it = wins_.find(id);
    if (it == wins_.end() || !it->win) return;
    const int shadeH = it->decl.value(QStringLiteral("shade")).toObject()
                              .value(QStringLiteral("height")).toInt();
    if (shadeH <= 0) return;
    const bool toShade = !it->shaded;
    if (toShade) it->fullHeight = it->size.height();
    it->shaded = toShade;
    applySizeLimits(*it);
    const QSize shadeTarget(it->size.width(),
                            toShade ? shadeH
                                    : (it->fullHeight > 0
                                           ? it->fullHeight
                                           : it->decl.value(QStringLiteral("height")).toInt()));
    it->size = shadeTarget;
    it->win->resize(shadeTarget);
    if (wc_) {
        const QPoint at = posOf(*it);
        it->placedByUs = true;
        it->lastPos = it->pos = at;
        wc_->moveWindows({QVariantMap{{QStringLiteral("title"), it->title},
                                      {QStringLiteral("x"), at.x()},
                                      {QStringLiteral("y"), at.y()}}});
    }
    notifyLater(id);
    reflowDocked(id);
}

QRegion PluginWindowHost::shapeRegion(const QVariantList& polygons, int* dropped) {
    return windowShapeRegion(polygons, dropped);
}

void PluginWindowHost::setPluginWindowShape(const QString& id, const QVariantList& polygons) {
    auto it = wins_.find(id);
    if (it == wins_.end() || !it->win) return;

    int dropped = 0;
    it->logicalShape = shapeRegion(polygons, &dropped);
    it->shape = scaledRegion(it->logicalShape, scale_);
    if (dropped > 0)
        std::fprintf(stderr, "[melo] plugin %s: window %s: %d of %lld shape polygons ignored "
                             "(the rest still apply)\n",
                     bridge_ ? bridge_->pluginId().toUtf8().constData() : "?",
                     id.toUtf8().constData(), dropped, (long long)polygons.size());
    applyMask(*it);
}

void PluginWindowHost::setScale(double requested) {
    if (!qIsFinite(requested)) return;
    const double next = qBound(0.5, requested, 4.0);
    if (qFuzzyCompare(next, scale_)) return;
    const double old = scale_;
    scale_ = next;
    snapDistance_ = qRound(baseSnapDistance_ * scale_);

    for (const QString& id : order_) {
        Win& w = wins_[id];
        if (!w.win) continue;
        const QSizeF logicalCurrent(w.size.width() / old, w.size.height() / old);
        const double logicalFullHeight = w.fullHeight / old;
        w.decl = scaledWindowDecl(w.logicalDecl, scale_);
        w.fullHeight = qMax(1, qRound(logicalFullHeight * scale_));

        QSize target(qMax(1, qRound(logicalCurrent.width() * scale_)),
                     qMax(1, qRound(logicalCurrent.height() * scale_)));
        if (w.shaded) {
            target.setWidth(w.decl.value(QStringLiteral("width")).toInt());
            target.setHeight(w.decl.value(QStringLiteral("shade")).toObject()
                                  .value(QStringLiteral("height")).toInt());
        } else {
            target = quantiseAtScale(w.logicalDecl, target, scale_);
        }

        w.win->setMinimumSize(QSize(1, 1));
        w.win->setMaximumSize(QSize(kMaxWindowEdge, kMaxWindowEdge));
        w.size = target;
        w.win->resize(target);
        applySizeLimits(w);

        const QSizeF physical(w.size.width(), w.size.height());
        if (w.gate) {
            w.gate->setSize(physical);
            const QSizeF logical(physical.width() / scale_, physical.height() / scale_);
            for (QQuickItem* child : w.gate->childItems()) {
                child->setScale(scale_);
                child->setTransformOrigin(QQuickItem::TopLeft);
                child->setSize(logical);
            }
        }
        w.shape = scaledRegion(w.logicalShape, scale_);
        applyMask(w);
        notifyLater(id);
    }
    if (!primaryId_.isEmpty()) reflowDocked(primaryId_);
}

void PluginWindowHost::applyBacking(Win& w) {
    if (!w.win || !w.backing) return;
    const bool on = active_ && w.wanted && w.win->isVisible() && w.backing->property("glass").toBool();
    w.win->setProperty("meloShape", QVariant::fromValue(w.shape));
    w.blurOn = on;
    w.blurRegion = on ? (w.shape.isEmpty() ? QRegion(QRect(QPoint(0, 0), w.win->size())) : w.shape) : QRegion();
    if (!wc_) return;
    wc_->setBlurBehind(w.win, on);
    wc_->setBackgroundContrast(w.win, on, w.backing->property("contrast").toDouble(),
                               w.backing->property("saturation").toDouble());
}

void PluginWindowHost::reapplyBackings() {
    for (const QString& id : order_) applyBacking(wins_[id]);
}

void PluginWindowHost::applyMask(Win& w) {
    if (!w.win) return;
    applyBacking(w);
    const bool eff = active_ && w.wanted;
    const QRegion want = eff ? meloWindowMask(w.shape) : QRegion(-100, -100, 1, 1);
    applyWindowMask(w.win, want, QGuiApplication::platformName().contains(QLatin1String("wayland")));
}

void PluginWindowHost::startPluginWindowDrag(const QString& id) {
    auto it = wins_.find(id);
    if (it == wins_.end() || !it->win) return;
    if (!active_ || !it->wanted) return;
    it->userMoving = true;
    it->placedByUs = false;
    it->sizeAtGrab = it->size;
    qCDebug(loggerWindows) << "GRAB" << id << "at" << posOf(*it) << "size" << it->sizeAtGrab;
    if (wc_) wc_->startSystemMove(it->win, it->win);
    else it->win->startSystemMove();
}

void PluginWindowHost::startPluginWindowResize(const QString& id) {
    const Qt::Edges edges = resizeGrabEdges(id);
    if (!edges) return;
    auto it = wins_.find(id);
    if (it == wins_.end() || !it->win) return;
    beginHold(id);
    if (wc_) wc_->startSystemResize(it->win, int(edges), it->win);
    else it->win->startSystemResize(edges);
}
