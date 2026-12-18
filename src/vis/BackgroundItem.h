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

class BackgroundItem : public QQuickItem {
    Q_OBJECT
public:
    void componentComplete() override {
        QQuickItem::componentComplete();
        meloEngineOwns(this, "BackgroundItem", true);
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

    void paint(QPainter* p);
    void buildMesh(double dpr, std::vector<QSGGeometry::ColoredPoint2D>& verts, std::vector<quint32>& idx);

    struct Sink {
        virtual ~Sink() = default;
        virtual void fillUnder(const QPolygonF& top, double bottom, const QColor& c) = 0;
        virtual void disc(QPointF c, double r, const QColor& col) = 0;
        virtual void rect(const QRectF& r, const QColor& c) = 0;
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
    friend class TestBgPicture;
    void draw(Sink& s, double w, double h, double T);
    double frameTime();
    double heldT_ = -1;
    void reseed();
    void syncTimer();
    bool animated() const;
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
    static QTimer* s_tick;
    static std::vector<BackgroundItem*> s_instances;
    static void syncSharedTick();

    struct WaveLayer { double freq, phase, phaseSpeed; int ci; };
    struct Star { double nx, ny, size, phase, rate; int r, g, b; };
    std::vector<WaveLayer> waves_;
    std::vector<Star> stars_;
    std::vector<double> bars_;
};
