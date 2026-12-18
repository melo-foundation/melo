#pragma once
#include "../vis/MeloEngineOnly.h"

#include <QColor>
#include <QQuickItem>

class QSGTextureProvider;

class BlendItem : public QQuickItem {
    Q_OBJECT
public:
    void componentComplete() override {
        QQuickItem::componentComplete();
        meloEngineOwns(this, "BlendItem", true);
    }

    Q_PROPERTY(QColor color READ color WRITE setColor NOTIFY colorChanged)
    Q_PROPERTY(QString mode READ mode WRITE setMode NOTIFY modeChanged)
    Q_PROPERTY(QQuickItem* source READ source WRITE setSource NOTIFY sourceChanged)
    Q_PROPERTY(bool maskOnly READ maskOnly WRITE setMaskOnly NOTIFY maskOnlyChanged)

    explicit BlendItem(QQuickItem* parent = nullptr);

    QColor color() const { return color_; }
    void setColor(const QColor& c);

    QString mode() const { return mode_; }
    void setMode(const QString& m);

    Q_INVOKABLE static bool supportsMode(const QString& m);

    QQuickItem* source() const { return source_; }
    void setSource(QQuickItem* item);
    bool maskOnly() const { return maskOnly_; }
    void setMaskOnly(bool on);

signals:
    void colorChanged();
    void modeChanged();
    void sourceChanged();
    void maskOnlyChanged();

protected:
    QSGNode* updatePaintNode(QSGNode* old, UpdatePaintNodeData*) override;

private:
    QColor color_ = Qt::white;
    QString mode_ = QStringLiteral("normal");
    QQuickItem* source_ = nullptr;
    bool maskOnly_ = false;
    QSGTextureProvider* watched_ = nullptr;
    QMetaObject::Connection watchConn_;
};
