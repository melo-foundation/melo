#pragma once
#include "../vis/MeloEngineOnly.h"

#include <QImage>
#include <QPainterPath>
#include <QQuickItem>
#include <QRectF>
#include <QRect>
#include <QRegion>
#include <QVector>
#include <QVariant>

class WindowShapeItem : public QQuickItem {
    Q_OBJECT
    Q_PROPERTY(QVariant spec READ spec WRITE setSpec NOTIFY specChanged)
    Q_PROPERTY(bool active READ active WRITE setActive NOTIFY activeChanged)
    Q_PROPERTY(bool input READ input WRITE setInput NOTIFY inputChanged)
    Q_PROPERTY(QRectF slices READ slices NOTIFY shapeChanged)
    Q_PROPERTY(QSizeF box READ box NOTIFY shapeChanged)
    Q_PROPERTY(bool hasShape READ hasShape NOTIFY shapeChanged)
    Q_PROPERTY(QSize fieldSize READ fieldSize NOTIFY shapeChanged)
    Q_PROPERTY(int generation READ generation NOTIFY generationChanged)
    Q_PROPERTY(QObject* edgeRing READ edgeRing CONSTANT)
    Q_PROPERTY(qreal grabRing READ grabRing WRITE setGrabRing NOTIFY grabRingChanged)
    Q_PROPERTY(QSizeF fieldBox READ fieldBox NOTIFY shapeChanged)
    Q_PROPERTY(QRectF fieldSlices READ fieldSlices NOTIFY shapeChanged)
    Q_PROPERTY(bool cropFit READ cropFit NOTIFY shapeChanged)
public:
    explicit WindowShapeItem(QQuickItem* parent = nullptr);
    ~WindowShapeItem() override;
    void componentComplete() override {
        QQuickItem::componentComplete();
        refused_ = !meloEngineOwns(this, "WindowShapeItem");
        if (!refused_) rebuild();
    }

    QVariant spec() const { return spec_; }
    void setSpec(const QVariant& s);
    bool active() const { return active_; }
    void setActive(bool on);
    bool input() const { return input_; }
    void setInput(bool on);
    QRectF slices() const { return QRectF(slice_[0], slice_[1], slice_[2], slice_[3]); }
    QSizeF box() const { return box_; }
    bool hasShape() const { return kind_ != Kind::None; }
    int generation() const { return generation_; }
    QObject* edgeRing() const;
    qreal grabRing() const { return grabRing_; }
    void setGrabRing(qreal px);
    Q_INVOKABLE QPointF edgeNormalAt(qreal x, qreal y) const;
    QSize fieldSize() const { return field_.size(); }
    QSizeF fieldBox() const { return fieldBox_; }
    QRectF fieldSlices() const {
        return exact_ ? QRectF(0, 0, 0, 0) : QRectF(slice_[0], slice_[1], slice_[2], slice_[3]);
    }
    bool cropFit() const { return crop_; }

    bool isTextureProvider() const override { return true; }
    QSGTextureProvider* textureProvider() const override;

    QPainterPath outlineAt(qreal w, qreal h) const;
    Q_INVOKABLE qreal intrusion(const QString& edge, qreal from, qreal to) const;
    Q_INVOKABLE qreal distanceAt(qreal x, qreal y) const;
    Q_INVOKABLE bool maskAt(qreal x, qreal y) const;
    static QPainterPath parseSvgPath(const QString& d, bool* ok = nullptr);

signals:
    void specChanged();
    void activeChanged();
    void inputChanged();
    void shapeChanged();
    void shapeApplied();
    void generationChanged();
    void grabRingChanged();

protected:
    QSGNode* updatePaintNode(QSGNode* old, UpdatePaintNodeData*) override;
    void geometryChange(const QRectF& now, const QRectF& before) override;
    void itemChange(ItemChange change, const ItemChangeData& value) override;

private:
    void rebuild();
    void applyMask();
    QRegion regionAt(int w, int h) const;
    void releaseResources() override;

    QVariant spec_;
    bool active_ = true;
    bool refused_ = false;
    bool input_ = true;

    enum class Kind { None, Path, Image };
    Kind kind_ = Kind::None;
    QPainterPath path_;
    QSizeF box_;
    qreal slice_[4] = {0, 0, 0, 0};
    bool crop_ = false;
    QImage picture_;
    qreal pictureDpr_ = 1;
    bool cellOpaque_[9] = {};
    int generation_ = 0;
    QVector<QPoint> rowBounds_, colBounds_;
    QRect bounds_;
    QImage field_;
    QSizeF fieldBox_;
    bool straightMiddle_ = true;
    bool exact_ = false;
    QSize fieldFor_;
    class QTimer* resize_ = nullptr;
    class QTimer* shapeHold_ = nullptr;
    qreal grabRing_ = 6;
    mutable class ShapeEdgeRing* ring_ = nullptr;
    void measureField(const QImage& from, qreal dpr, bool drawOutMiddle);
    void remeasureAtSize();
    QImage nineSliced(int w, int h, qreal dpr) const;
    bool middleIsStraight() const;
    mutable class ShapeFieldProvider* provider_ = nullptr;
};
