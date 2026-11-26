#include "BackgroundItem.h"
#include "../core/AnimationClock.h"
#include "SpectrumSource.h"

#include <QPainter>
#include <QPainterPath>
#include <QQuickWindow>
#include <QSGGeometryNode>
#include <QSGVertexColorMaterial>
#include <QDateTime>
#include <QCoreApplication>
#include <cmath>
#include <cstring>
#include <algorithm>

SpectrumSource* BackgroundItem::s_spectrum = nullptr;
QTimer* BackgroundItem::s_tick = nullptr;
std::vector<BackgroundItem*> BackgroundItem::s_instances;

namespace {
// mulberry32 — SAME fixed seed as ParticlesItem, so every instance
// generates identical layouts
constexpr quint32 kSeed = 0x1a2b3c4d;
struct Rng {
    quint32 s;
    explicit Rng(quint32 seed) : s(seed) {}
    double next() {
        s += 0x6D2B79F5u;
        quint32 t = s;
        t = (t ^ (t >> 15)) * (t | 1u);
        t ^= t + (t ^ (t >> 7)) * (t | 61u);
        return double((t ^ (t >> 14))) / 4294967296.0;
    }
};
// wall clock in AnimationClock's whole ticks: both instances render IDENTICAL
// frames even when they draw a few ms apart
double absT() {
    if (auto* c = AnimationClock::instance()) return c->seconds();
    return double(QDateTime::currentMSecsSinceEpoch() / 33) * 0.033;
}
double wrap01(double v) { v = std::fmod(v, 1.0); return v < 0 ? v + 1 : v; }
// what a picture of a visualizer draws in place of the live audio: a held
// frame of music, loud in the lows and falling off
const std::vector<float>& standInBins() {
    static const std::vector<float> bins = [] {
        std::vector<float> v(1024);
        Rng rnd(kSeed);
        for (size_t i = 0; i < v.size(); ++i) {
            const double t = double(i) / double(v.size());
            const double level = (230.0 * std::exp(-t * 3.0) + 30.0) * (0.7 + 0.3 * std::sin(i * 0.11) * std::sin(i * 0.031 + 1.0));
            v[i] = float(std::clamp(level + (rnd.next() - 0.5) * 50.0, 0.0, 255.0));
        }
        return v;
    }();
    return bins;
}
const std::vector<float>& standInWave() {
    static const std::vector<float> wave = [] {
        std::vector<float> v(512);
        for (size_t i = 0; i < v.size(); ++i) {
            const double t = double(i) / double(v.size());
            v[i] = float(0.5 * std::sin(t * M_PI * 2 * 3) + 0.25 * std::sin(t * M_PI * 2 * 11 + 0.7) + 0.1 * std::sin(t * M_PI * 2 * 29));
        }
        return v;
    }();
    return wave;
}
// scaling: sizes follow a GENTLE fourth-root area curve and
// element counts follow sqrt(area) — per-background scaleMode picks which
// (classic = both).
constexpr double kRefArea = 1920.0 * 1080.0;
double sizeScaleFor(const QString& mode, double w, double h) {
    if (mode == QLatin1String("count") || mode == QLatin1String("off")) return 1.0;
    return std::pow((w * h) / kRefArea, 0.25);
}
int countFor(const QString& mode, int base, double w, double h) {
    if (mode == QLatin1String("size") || mode == QLatin1String("off")) return base;
    return std::max(1, int(std::lround(base * std::sqrt((w * h) / kRefArea))));
}
// counts scale with area at draw time: seed a 4x pool ONCE and draw a prefix,
// so resizes never re-layout
constexpr int kPoolMult = 4;
} // namespace

BackgroundItem::BackgroundItem(QQuickItem* parent) : QQuickItem(parent) {
    setFlag(ItemHasContents, true);
    setAntialiasing(true);
    s_instances.push_back(this);
    if (!s_tick) {
        s_tick = new QTimer(qApp);
        s_tick->setInterval(33);
        // AnimationClock's tick when it runs, this timer only without one
        const auto step = [] {
            for (auto* it : s_instances)
                if (it->wantsTick()) it->update();
        };
        QObject::connect(s_tick, &QTimer::timeout, step);
        if (auto* c = AnimationClock::instance()) QObject::connect(c, &AnimationClock::tick, s_tick, step);
    }
}

BackgroundItem::~BackgroundItem() {
    s_instances.erase(std::remove(s_instances.begin(), s_instances.end(), this),
                      s_instances.end());
    syncSharedTick();
}

bool BackgroundItem::wantsTick() const {
    return animated() && isVisible() && !hold_;
}

void BackgroundItem::syncSharedTick() {
    if (!s_tick) return;
    bool any = false;
    for (auto* it : s_instances) any = any || it->wantsTick();
    if (auto* c = AnimationClock::instance()) { c->use(s_tick, any); return; }
    if (any && !s_tick->isActive()) s_tick->start();
    else if (!any && s_tick->isActive()) s_tick->stop();
}

double BackgroundItem::opt(const char* k, double d) const {
    const auto v = opts_.value(QLatin1String(k));
    return v.isValid() ? v.toDouble() : d;
}
QString BackgroundItem::optS(const char* k, const char* d) const {
    const auto v = opts_.value(QLatin1String(k));
    return v.isValid() && !v.toString().isEmpty() ? v.toString() : QLatin1String(d);
}
bool BackgroundItem::optB(const char* k, bool d) const {
    const auto v = opts_.value(QLatin1String(k));
    return v.isValid() ? v.toBool() : d;
}
QList<QColor> BackgroundItem::optColors(const char* k, const char* dflt) const {
    QList<QColor> out;
    for (const auto& c : optS(k, dflt).split(',')) {
        const QColor col(c.trimmed());
        if (col.isValid()) out.append(col);
    }
    if (out.isEmpty()) out.append(QColor("#4a9eff"));
    return out;
}

bool BackgroundItem::animated() const {
    static const QStringList kAnimated = {
        "waves", "starfield", "vis-bars", "vis-radial", "vis-oscilloscope"};
    if (!kAnimated.contains(type_)) return false;
    if (!live_ && type_.startsWith(QLatin1String("vis-"))) return false;
    // Still: waves at speed 0, stars that neither drift nor twinkle
    if (type_ == QLatin1String("waves")) return opt("speed", 1) > 0;
    if (type_ == QLatin1String("starfield")) return opt("drift", 0.1) > 0 || optB("twinkle", true);
    return true;
}
// Colours as a list (`palette`), set only when the background has a Colours
// choice; empty means the type draws as it always has.
QList<QColor> BackgroundItem::paletteColours() const {
    QList<QColor> out;
    for (const QVariant& v : opts_.value(QStringLiteral("palette")).toList()) {
        const QColor c(v.toString());
        if (c.isValid()) out.append(c);
    }
    return out;
}
// the colour at t (0..1) along the list
static QColor alongPalette(const QList<QColor>& pal, double t) {
    if (pal.size() == 1) return pal[0];
    const double f = std::clamp(t, 0.0, 1.0) * (pal.size() - 1);
    const int i = std::min(int(f), int(pal.size()) - 2);
    const double u = f - i;
    const QColor& a = pal[i]; const QColor& b = pal[i + 1];
    return QColor::fromRgbF(a.redF() + (b.redF() - a.redF()) * u, a.greenF() + (b.greenF() - a.greenF()) * u,
                            a.blueF() + (b.blueF() - a.blueF()) * u);
}

void BackgroundItem::setConfig(const QVariantMap& c) {
    config_ = c;
    type_ = c.value("type").toString();
    if (qEnvironmentVariableIsSet("MELO_BG_DEBUG"))
        qDebug() << "[bg-debug] setConfig type" << type_ << "opts" << c.value("options").toMap();
    opts_ = c.value("options").toMap();
    reseed();
    syncTimer();
    update();          // repaint immediately (also clears when type left)
    emit configChanged();
}

void BackgroundItem::setHold(bool h) {
    if (hold_ == h) return;
    hold_ = h;
    heldT_ = -1;
    syncTimer();
    if (!h) update();  // one repaint at the final size on release
    emit holdChanged();
}

void BackgroundItem::itemChange(ItemChange change, const ItemChangeData& value) {
    if (change == ItemVisibleHasChanged) {
        syncTimer();
        if (value.boolValue) update();
    }
    QQuickItem::itemChange(change, value);
}

void BackgroundItem::syncTimer() { syncSharedTick(); }

void BackgroundItem::reseed() {
    Rng rnd(kSeed);
    waves_.clear(); stars_.clear(); bars_.clear();
    if (type_ == "waves") {
        const int n = int(opt("layers", 4));
        for (int i = 0; i < n; i++)
            waves_.push_back({1.5 + i * 0.6 + rnd.next() * 0.5,
                              rnd.next() * M_PI * 2,
                              0.8 + i * 0.3 + rnd.next() * 0.4, i});
    } else if (type_ == "starfield") {
        const int count = int(opt("count", 200)) * kPoolMult;
        const double sr = opt("sizeRange", 2);
        const bool colored = optB("colored", false);
        const QList<QColor> pal = paletteColours();
        for (int i = 0; i < count; i++) {
            int r = 255, g = 255, b = 255;
            if (!pal.isEmpty()) {
                const QColor& c = pal[i % pal.size()];
                r = c.red(); g = c.green(); b = c.blue();
            } else if (colored) {
                if (rnd.next() > 0.5) { r = 220 + int(rnd.next() * 35); g = 180 + int(rnd.next() * 60); b = 150 + int(rnd.next() * 60); }
                else { r = 160 + int(rnd.next() * 60); g = 190 + int(rnd.next() * 50); b = 220 + int(rnd.next() * 35); }
            }
            stars_.push_back({rnd.next(), rnd.next(), opt("size", 0.5) + rnd.next() * sr,
                              rnd.next() * M_PI * 2, 1.5 + rnd.next() * 3, r, g, b});
        }
    }
}

void BackgroundItem::draw(Sink& s, double w, double h, double T) {
    if (w <= 0 || h <= 0) return;
    const QString scaleMode = optS("scaleMode", "classic");
    const double ss = sizeScaleFor(scaleMode, w, h);

    if (type_ == "waves" && !waves_.empty()) {
        const double waveTime = T * opt("speed", 1) * 0.2;
        const double amp = opt("amplitude", 60) * ss;
        const double baseY = h * opt("position", 0.7);
        const auto cols = optColors("colors", "#cc3333,#4a9eff,#4daa5c");
        const int steps = std::max(20, int(w / 30));
        const double dx = w / steps;
        for (const auto& L : waves_) {
            QColor c = cols[L.ci % cols.size()];
            c.setAlphaF(0.25);
            const double phase = L.phase + waveTime * L.phaseSpeed;
            QPolygonF top;
            top.reserve(steps + 1);
            for (int i = 0; i <= steps; i++) {
                const double x = i * dx, t = x / w;
                top << QPointF(x, baseY + std::sin(t * L.freq * M_PI * 2 + phase) * amp
                                    + std::sin(t * L.freq * 0.7 + phase * 1.3) * amp * 0.3);
            }
            s.fillUnder(top, h, c);
        }
    } else if (type_ == "starfield" && !stars_.empty()) {
        const bool twinkle = optB("twinkle", true);
        const double drift = opt("drift", 0.1);
        const int nStars = std::min<int>(stars_.size(),
                                         countFor(scaleMode, int(opt("count", 200)), w, h));
        static const bool dbg = qEnvironmentVariableIsSet("MELO_BG_DEBUG");
        if (dbg && (w != dbgW_ || h != dbgH_)) {
            dbgW_ = w; dbgH_ = h;
            qDebug() << "[bg-debug] starfield" << w << "x" << h
                     << "mode" << scaleMode << "ss" << ss << "n" << nStars
                     << "pool" << stars_.size();
        }
        for (int si2 = 0; si2 < nStars; si2++) {
            const auto& st = stars_[si2];
            const double sx = drift > 0 ? wrap01(st.nx + drift * 0.006 * T) : st.nx;
            const double alpha = twinkle
                ? 0.4 + 0.6 * ((std::sin(T * st.rate + st.phase) + 1) * 0.5) : 0.9;
            QColor c(st.r, st.g, st.b);
            c.setAlphaF(alpha);
            s.disc(QPointF(sx * w, st.ny * h), st.size * ss, c);
        }
    } else if (type_ == "vis-bars" && (s_spectrum || !live_)) {
        const auto& freq = live_ ? s_spectrum->binsRaw() : standInBins();
        if (freq.empty()) return;
        const int barCount = std::max(8, std::min(128, int(w / 4)));
        if (int(bars_.size()) != barCount) bars_.assign(barCount, 0.0);
        const int step = std::max(1, int(freq.size()) / barCount);
        const double midY = h / 2;
        const double gap = opt("gap", 2);
        const double barW = std::max(2.0, (w * 0.8 - gap * (barCount - 1)) / barCount);
        const double totalW = barCount * barW + (barCount - 1) * gap;
        const double offX = (w - totalW) / 2;
        const double sens = opt("sensitivity", 1);
        const double hs = opt("hueStart", 0), he = opt("hueEnd", 60);
        const QList<QColor> pal = paletteColours();
        for (int i = 0; i < barCount; i++) {
            double sum = 0;
            for (int j = 0; j < step; j++) sum += freq[i * step + j];
            const double target = sum / step / 255.0;
            bars_[i] = live_ ? bars_[i] + (target - bars_[i]) * (target > bars_[i] ? 0.6 : 0.15) : target;
            const double val = bars_[i], bh = val * midY * 0.9 * sens;
            if (bh < 1) continue;
            const double x = offX + i * (barW + gap);
            QColor col;
            if (!pal.isEmpty()) {
                col = alongPalette(pal, double(i) / std::max(1, barCount - 1)).lighter(int(100 + val * 40));
            } else {
                double hue = std::fmod(hs + (double(i) / barCount) * (he - hs), 360.0);
                if (hue < 0) hue += 360;
                col = QColor::fromHslF(hue / 360.0, std::min(1.0, 0.7 + val * 0.3), std::min(1.0, 0.35 + val * 0.25));
            }
            s.rect(QRectF(x, midY - bh, barW, bh * 2), col);
        }
    } else if (type_ == "vis-radial" && (s_spectrum || !live_)) {
        const auto& freq = live_ ? s_spectrum->binsRaw() : standInBins();
        if (freq.empty()) return;
        const int barCount = std::max(8, std::min(128, int(std::min(w, h) / 6)));
        if (int(bars_.size()) != barCount) bars_.assign(barCount, 0.0);
        const int step = std::max(1, int(freq.size()) / barCount);
        const double cx = w / 2, cy = h / 2, minDim = std::min(w, h);
        const double radius = minDim * opt("radius", 0.18);
        const double maxBar = minDim * opt("barLength", 0.3);
        const double sens = opt("sensitivity", 1);
        const bool rainbow = optB("rainbow", false);
        const QList<QColor> pal = paletteColours();
        const double lw = opt("lineWidth", 2);
        for (int i = 0; i < barCount; i++) {
            double sum = 0;
            for (int j = 0; j < step; j++) sum += freq[i * step + j];
            const double target = sum / step / 255.0;
            bars_[i] = live_ ? bars_[i] + (target - bars_[i]) * (target > bars_[i] ? 0.5 : 0.12) : target;
            const double val = bars_[i], bh = val * maxBar * sens;
            if (bh < 1) continue;
            const double ang = (M_PI * 2 / barCount) * i - M_PI / 2;
            QColor col;
            if (!rainbow && !pal.isEmpty()) {
                col = alongPalette(pal, val).lighter(int(100 + val * 30));
            } else {
                double hue = rainbow ? (double(i) / barCount) * 360 : 200 + val * 120;
                hue = std::fmod(hue, 360.0); if (hue < 0) hue += 360;
                col = QColor::fromHslF(hue / 360.0, 0.8, std::min(1.0, 0.4 + val * 0.3));
            }
            s.line(QPointF(cx + radius * std::cos(ang), cy + radius * std::sin(ang)),
                   QPointF(cx + (radius + bh) * std::cos(ang), cy + (radius + bh) * std::sin(ang)), lw, col);
        }
    } else if (type_ == "vis-oscilloscope" && (s_spectrum || !live_)) {
        const auto& wave = live_ ? s_spectrum->waveRaw() : standInWave();
        if (wave.empty()) return;
        const double sliceW = w / double(wave.size());
        QPolygonF poly;
        poly.reserve(int(wave.size()));
        for (int i = 0; i < int(wave.size()); i++)
            poly << QPointF(i * sliceW, h / 2 + wave[i] * h / 2 * 0.9);
        s.polyline(poly, opt("lineWidth", 2), QColor(optS("color", "#4a9eff")));
    }
}

namespace {
// The old painted item's own strokes and fills, for the reference picture
struct PainterSink final : BackgroundItem::Sink {
    QPainter* p;
    explicit PainterSink(QPainter* painter) : p(painter) {}
    void fillUnder(const QPolygonF& top, double bottom, const QColor& c) override {
        if (top.isEmpty()) return;
        QPainterPath path(QPointF(0, bottom));
        for (const QPointF& q : top) path.lineTo(q);
        path.lineTo(top.last().x(), bottom);
        path.closeSubpath();
        p->fillPath(path, c);
    }
    void disc(QPointF c, double r, const QColor& col) override {
        p->setPen(Qt::NoPen); p->setBrush(col); p->drawEllipse(c, r, r);
    }
    void rect(const QRectF& r, const QColor& c) override {
        p->setPen(Qt::NoPen); p->setBrush(c); p->drawRect(r);
    }
    void line(QPointF a, QPointF b, double width, const QColor& c) override {
        QPen pen(c); pen.setWidthF(width); pen.setCapStyle(Qt::RoundCap);
        p->setPen(pen); p->drawLine(a, b);
    }
    void polyline(const QPolygonF& pts, double width, const QColor& c) override {
        QPen pen(c); pen.setWidthF(width); pen.setJoinStyle(Qt::RoundJoin);
        p->setPen(pen); p->setBrush(Qt::NoBrush); p->drawPolyline(pts);
    }
};

// Triangles with a one-device-pixel alpha ramp on every edge: the coverage QPainter's
// antialiasing gives a straight edge, without a window-sized image behind it.
struct MeshSink final : BackgroundItem::Sink {
    std::vector<QSGGeometry::ColoredPoint2D> v;
    std::vector<quint32> idx;
    double aa;   // half the ramp, in item pixels
    explicit MeshSink(double halfRamp) : aa(halfRamp) {}

    static QPointF unit(QPointF d) { const double l = std::hypot(d.x(), d.y()); return l > 0 ? d / l : QPointF(0, 0); }
    // half the ramp across an edge: one device pixel whatever its slant, as QPainter's
    // coverage measured (a slant-widened ramp moved 2.5% of a wave's pixels)
    double rampFor(QPointF) const { return aa; }
    // the corner between two edges, each moved out by its own ramp
    QPointF corner(QPointF n1, QPointF n2) const {
        const double r1 = rampFor(n1), r2 = rampFor(n2);
        const double det = n1.x() * n2.y() - n1.y() * n2.x();
        if (std::abs(det) < 0.05) return unit(n1 + n2) * ((r1 + r2) / 2);
        const QPointF o((r1 * n2.y() - r2 * n1.y()) / det, (n1.x() * r2 - n2.x() * r1) / det);
        const double l = std::hypot(o.x(), o.y()), cap = 3 * std::max(r1, r2);
        return l > cap ? o * (cap / l) : o;
    }
    quint32 vert(QPointF p, const QColor& c, double a) {
        const double al = std::clamp(c.alphaF() * a, 0.0, 1.0);
        QSGGeometry::ColoredPoint2D q;
        q.set(float(p.x()), float(p.y()), uchar(std::lround(c.redF() * al * 255)), uchar(std::lround(c.greenF() * al * 255)),
              uchar(std::lround(c.blueF() * al * 255)), uchar(std::lround(al * 255)));
        v.push_back(q);
        return quint32(v.size() - 1);
    }
    void tri(quint32 a, quint32 b, quint32 c) { idx.push_back(a); idx.push_back(b); idx.push_back(c); }
    void quad(quint32 a, quint32 b, quint32 c, quint32 d) { tri(a, b, c); tri(a, c, d); }

    // A convex outline, filled, its edge ramped. A shape thinner than the ramp keeps
    // the coverage it has as alpha.
    void convex(const std::vector<QPointF>& pts, QPointF centre, const QColor& c) {
        const int n = int(pts.size());
        if (n < 3) return;
        std::vector<QPointF> en(n);
        double thin = 1e9;
        for (int i = 0; i < n; ++i) {
            const QPointF a = pts[i], b = pts[(i + 1) % n], d = unit(b - a);
            QPointF nn(d.y(), -d.x());
            if (QPointF::dotProduct(nn, (a + b) / 2 - centre) < 0) nn = -nn;
            en[i] = nn;
            thin = std::min(thin, QPointF::dotProduct(a - centre, nn));
        }
        const double k = thin >= aa ? 1.0 : std::max(0.0, thin / aa);
        const quint32 ci = vert(centre, c, k);
        const quint32 first = quint32(v.size());
        for (int i = 0; i < n; ++i) {
            const QPointF o = corner(en[(i + n - 1) % n], en[i]);
            const QPointF in = thin >= aa ? pts[i] - o : centre;
            vert(in, c, k);
            vert(pts[i] + o, c, 0);
        }
        for (int i = 0; i < n; ++i) {
            const quint32 in0 = first + 2 * i, out0 = in0 + 1;
            const quint32 in1 = first + 2 * ((i + 1) % n), out1 = in1 + 1;
            tri(ci, in0, in1);
            quad(in0, out0, out1, in1);
        }
    }
    static int segmentsFor(double r, double aa) {
        // about a device pixel of arc a segment, as QPainter's own flattening
        return std::clamp(int(std::ceil(2 * M_PI * r / std::max(0.25, 4 * aa))), 8, 96);
    }
    void arc(std::vector<QPointF>& out, QPointF c, double r, double a0, double a1, bool areaTrue = false) {
        const int full = segmentsFor(r, aa);
        const int n = std::max(2, int(std::ceil(full * std::abs(a1 - a0) / (2 * M_PI))));
        // a whole disc's polygon with the circle's area: chord-cut, a small one reads thin
        if (areaTrue) r *= std::sqrt(2 * M_PI / (full * std::sin(2 * M_PI / full)));
        for (int i = 0; i <= n; ++i) {
            const double a = a0 + (a1 - a0) * i / n;
            out.emplace_back(c.x() + r * std::cos(a), c.y() + r * std::sin(a));
        }
    }

    void fillUnder(const QPolygonF& top, double bottom, const QColor& c) override {
        const int n = int(top.size());
        if (n < 2) return;
        std::vector<QPointF> nrm(n - 1);
        for (int i = 0; i + 1 < n; ++i) { const QPointF d = unit(top[i + 1] - top[i]); nrm[i] = QPointF(d.y(), -d.x()); }
        const quint32 first = quint32(v.size());
        for (int i = 0; i < n; ++i) {
            const QPointF m = i == 0 ? nrm[0] * rampFor(nrm[0]) : i == n - 1 ? nrm[n - 2] * rampFor(nrm[n - 2])
                                     : corner(nrm[i - 1], nrm[i]);
            QPointF in = top[i] - m, out = top[i] + m;
            // the sides are the item's edges, where the picture ended
            if (i == 0 || i == n - 1) { in.setX(top[i].x()); out.setX(top[i].x()); }
            in.setY(std::min(in.y(), bottom)); out.setY(std::min(out.y(), bottom));
            vert(in, c, 1);
            vert(out, c, 0);
            vert(QPointF(in.x(), bottom), c, 1);
        }
        for (int i = 0; i + 1 < n; ++i) {
            const quint32 a = first + 3 * i, b = a + 3;
            quad(a, b, b + 2, a + 2);       // body
            quad(a + 1, b + 1, b, a);       // ramp
        }
    }
    void disc(QPointF c, double r, const QColor& col) override {
        if (r <= 0) return;
        std::vector<QPointF> pts;
        arc(pts, c, r, 0, 2 * M_PI, true);
        pts.pop_back();
        convex(pts, c, col);
    }
    void rect(const QRectF& r, const QColor& c) override {
        convex({r.topLeft(), r.topRight(), r.bottomRight(), r.bottomLeft()}, r.center(), c);
    }
    void capsule(QPointF a, QPointF b, double hw, const QColor& c) {
        const QPointF d = b - a;
        const double ang = std::atan2(d.y(), d.x());
        std::vector<QPointF> pts;
        arc(pts, b, hw, ang - M_PI / 2, ang + M_PI / 2);
        arc(pts, a, hw, ang + M_PI / 2, ang + 3 * M_PI / 2);
        convex(pts, (a + b) / 2, c);
    }
    void line(QPointF a, QPointF b, double width, const QColor& c) override {
        capsule(a, b, width / 2, c);
    }
    // Where a pen of half-width hw along segment a-b covers column x: [lo, hi], or false
    static bool slice(QPointF a, QPointF b, double hw, double x, double& lo, double& hi) {
        lo = 1e18; hi = -1e18;
        const auto take = [&](double y) { lo = std::min(lo, y); hi = std::max(hi, y); };
        for (QPointF e : {a, b}) {   // the round ends
            const double dx = x - e.x();
            if (std::abs(dx) <= hw) { const double r = std::sqrt(hw * hw - dx * dx); take(e.y() - r); take(e.y() + r); }
        }
        const QPointF d = unit(b - a), nn(-d.y() * hw, d.x() * hw);
        const QPointF q[4] = {a + nn, b + nn, b - nn, a - nn};
        for (int i = 0; i < 4; ++i) {   // the body's sides
            const QPointF u = q[i], w = q[(i + 1) % 4];
            if ((u.x() - x) * (w.x() - x) > 0 || u.x() == w.x()) continue;
            take(u.y() + (w.y() - u.y()) * (x - u.x()) / (w.x() - u.x()));
        }
        return lo <= hi;
    }
    // A graph's stroke (x only grows along it), a column at a time: the union of the
    // segments' pens, so where they overlap nothing is drawn twice.
    void polyline(const QPolygonF& pts, double width, const QColor& c) override {
        const int n = int(pts.size());
        if (n < 2) return;
        // half a device pixel a column: the envelope bends between samples at a peak
        const double hw = width / 2, step = aa > 0 ? aa : 0.25;
        const double x0 = pts.first().x() - hw, x1 = pts.last().x() + hw;
        QPolygonF top, bot;
        int seg = 0;
        for (double x = x0; x <= x1 + 1e-9; x += step) {
            while (seg + 1 < n - 1 && pts[seg + 1].x() < x - hw) ++seg;
            double lo = 1e18, hi = -1e18;
            for (int i = seg; i + 1 < n && pts[i].x() <= x + hw; ++i) {
                QPointF a = pts[i], b = pts[i + 1];
                // square ends, as the pen's default cap: the end segments reach hw further
                if (i == 0) a -= unit(b - a) * hw;
                if (i + 2 == n) b += unit(b - a) * hw;
                double l, h;
                if (slice(a, b, i == 0 || i + 2 == n ? hw * 0.999 : hw, x, l, h)) { lo = std::min(lo, l); hi = std::max(hi, h); }
            }
            if (lo > hi) continue;
            top << QPointF(x, lo); bot << QPointF(x, hi);
        }
        band(top, bot, c);
    }
    // the region between two lines over the same columns, both edges ramped
    void band(const QPolygonF& top, const QPolygonF& bot, const QColor& c) {
        const int n = int(top.size());
        if (n < 2) return;
        const auto normals = [&](const QPolygonF& l, double sign, std::vector<QPointF>& out) {
            out.resize(n);
            std::vector<QPointF> sn(n - 1);
            for (int i = 0; i + 1 < n; ++i) { const QPointF d = unit(l[i + 1] - l[i]); sn[i] = QPointF(d.y(), -d.x()) * sign; }
            for (int i = 0; i < n; ++i)
                out[i] = i == 0 ? sn[0] * rampFor(sn[0]) : i == n - 1 ? sn[n - 2] * rampFor(sn[n - 2]) : corner(sn[i - 1], sn[i]);
        };
        std::vector<QPointF> mt, mb;
        normals(top, 1, mt);     // up, away from the band
        normals(bot, -1, mb);    // down
        const quint32 first = quint32(v.size());
        for (int i = 0; i < n; ++i) {
            const double room = (bot[i].y() - top[i].y()) / 2;   // a band thinner than its ramps meets in the middle
            const double k = room >= aa ? 1.0 : std::max(0.0, room / std::max(aa, 1e-9));
            const QPointF mid((top[i].x() + bot[i].x()) / 2, (top[i].y() + bot[i].y()) / 2);
            vert(room >= aa ? top[i] - mt[i] : mid, c, k);
            vert(top[i] + mt[i], c, 0);
            vert(room >= aa ? bot[i] - mb[i] : mid, c, k);
            vert(bot[i] + mb[i], c, 0);
        }
        for (int i = 0; i + 1 < n; ++i) {
            const quint32 a = first + 4 * i, b = a + 4;
            quad(a, b, b + 2, a + 2);           // body
            quad(a + 1, b + 1, b, a);           // top ramp
            quad(a + 2, b + 2, b + 3, a + 3);   // bottom ramp
        }
    }
};
} // namespace

double BackgroundItem::frameTime() {
    if (!hold_) return absT();
    if (heldT_ < 0) heldT_ = absT();
    return heldT_;
}

void BackgroundItem::paint(QPainter* p) {
    p->setRenderHint(QPainter::Antialiasing, antialiasing());
    PainterSink sink(p);
    draw(sink, width(), height(), frameTime());
}

void BackgroundItem::geometryChange(const QRectF& now, const QRectF& before) {
    QQuickItem::geometryChange(now, before);
    if (now.size() != before.size()) update();
}

void BackgroundItem::buildMesh(double dpr, std::vector<QSGGeometry::ColoredPoint2D>& verts,
                               std::vector<quint32>& idx) {
    MeshSink mesh(antialiasing() ? 0.5 / dpr : 0.0);
    draw(mesh, width(), height(), frameTime());
    verts = std::move(mesh.v);
    idx = std::move(mesh.idx);
}

QSGNode* BackgroundItem::updatePaintNode(QSGNode* old, UpdatePaintNodeData*) {
    std::vector<QSGGeometry::ColoredPoint2D> verts;
    std::vector<quint32> idx;
    buildMesh(window() ? window()->effectiveDevicePixelRatio() : 1.0, verts, idx);
    if (idx.empty()) { delete old; return nullptr; }
    auto* node = static_cast<QSGGeometryNode*>(old);
    if (!node) {
        node = new QSGGeometryNode;
        node->setMaterial(new QSGVertexColorMaterial);
        node->setFlag(QSGNode::OwnsMaterial);
        node->setGeometry(new QSGGeometry(QSGGeometry::defaultAttributes_ColoredPoint2D(), 0, 0, QSGGeometry::UnsignedIntType));
        node->setFlag(QSGNode::OwnsGeometry);
        node->geometry()->setDrawingMode(QSGGeometry::DrawTriangles);
    }
    QSGGeometry* g = node->geometry();
    g->allocate(int(verts.size()), int(idx.size()));
    std::memcpy(g->vertexDataAsColoredPoint2D(), verts.data(), verts.size() * sizeof(QSGGeometry::ColoredPoint2D));
    std::memcpy(g->indexDataAsUInt(), idx.data(), idx.size() * sizeof(quint32));
    node->markDirty(QSGNode::DirtyGeometry);
    return node;
}
