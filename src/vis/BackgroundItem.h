#pragma once
#include "MeloEngineOnly.h"
#include <QQuickItem>
#include <QSGGeometry>
#include <QPointF>
#include <QPolygonF>
#include <QRectF>
#include <QVariantMap>
#include <QTimer>
#include <QColor>
#include <vector>

class SpectrumSource;

// Procedural theme backgrounds (waves, starfield, vis-*), drawn as scene-graph
// geometry: a painted item held a window-sized image and texture (20.5 MB measured).
// Not Canvas: Canvas can run paints that never display until a node rebuild,
// so the full-window and mini-bar instances freeze on different frames.
// Layouts seed from a fixed mulberry32 stream and animation is a function of the
// wall clock quantized to 33ms, so both instances draw identical frames.
class BackgroundItem : public QQuickItem {
    Q_OBJECT
public:
    // Melo's own QML only — see MeloEngineOnly.h. `import Melo 1.0` resolves in
    // a plugin's engine because the type registry is process-global, so the
    // type has to refuse itself rather than rely on an import path that cannot
    // gate it.
    void componentComplete() override {
        QQuickItem::componentComplete();
        meloEngineOwns(this, "BackgroundItem", true);
        // a visualizer type draws the live spectrum in the main engine only, a
        // held stand-in elsewhere
        live_ = meloMainEngine(this);
    }
    Q_PROPERTY(QVariantMap config READ config WRITE setConfig NOTIFY configChanged)
    Q_PROPERTY(bool hold READ hold WRITE setHold NOTIFY holdChanged)
public:
    explicit BackgroundItem(QQuickItem* parent = nullptr);
    ~BackgroundItem() override;

    QVariantMap config() const { return config_; }
    void setConfig(const QVariantMap& c);
    bool hold() const { return hold_; }
    void setHold(bool h);

    static void setSpectrum(SpectrumSource* s) { s_spectrum = s; }

    // The same picture through QPainter, at the item's size: what the geometry
    // is checked against (tst_bgpicture).
    void paint(QPainter* p);
    // The triangles the scene graph draws, premultiplied, at a device pixel ratio
    void buildMesh(double dpr, std::vector<QSGGeometry::ColoredPoint2D>& verts, std::vector<quint32>& idx);

    // What one frame draws, for a painter or a mesh to turn into pixels
    struct Sink {
        virtual ~Sink() = default;
        // the region under a line from (0, bottom) through `top` to (w, bottom)
        virtual void fillUnder(const QPolygonF& top, double bottom, const QColor& c) = 0;
        virtual void disc(QPointF c, double r, const QColor& col) = 0;
        virtual void rect(const QRectF& r, const QColor& c) = 0;
        // a pen of `width`: round caps (line) or round joins and square ends (polyline)
        virtual void line(QPointF a, QPointF b, double width, const QColor& c) = 0;
        virtual void polyline(const QPolygonF& pts, double width, const QColor& c) = 0;
    };

signals:
    void configChanged();
    void holdChanged();

protected:
    void itemChange(ItemChange change, const ItemChangeData& value) override;
    void geometryChange(const QRectF& now, const QRectF& before) override;
    QSGNode* updatePaintNode(QSGNode* old, UpdatePaintNodeData*) override;

private:
    void draw(Sink& s, double w, double h, double T);
    double frameTime();
    double heldT_ = -1;   // the clock while held: a resize redraws the frame it froze
    void reseed();
    void syncTimer();
    bool animated() const;
    // per-type option helpers
    double opt(const char* k, double d) const;
    QString optS(const char* k, const char* d) const;
    bool optB(const char* k, bool d) const;
    QList<QColor> optColors(const char* k, const char* dflt) const;
    QList<QColor> paletteColours() const;

    QVariantMap config_;
    QVariantMap opts_;
    QString type_;
    bool hold_ = false;
    bool live_ = true;
    double dbgW_ = -1, dbgH_ = -1;
    bool wantsTick() const;

    static SpectrumSource* s_spectrum;
    // ONE shared ticker drives every instance in the same event-loop turn:
    // per-instance timers run at independent phases, so the two windows would
    // submit frames from different 33ms buckets and the full and mini
    // backgrounds drift apart.
    static QTimer* s_tick;
    static std::vector<BackgroundItem*> s_instances;
    static void syncSharedTick();

    // seeded layouts (normalized coordinates)
    struct WaveLayer { double freq, phase, phaseSpeed; int ci; };
    struct Star { double nx, ny, size, phase, rate; int r, g, b; };
    std::vector<WaveLayer> waves_;
    std::vector<Star> stars_;
    std::vector<double> bars_;   // vis smoothing state (converges in ~0.5s)
};
