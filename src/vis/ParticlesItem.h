#pragma once
#include "MeloEngineOnly.h"
#include <QQuickItem>
#include <QVariantMap>
#include <vector>

class ParticlesItem : public QQuickItem {
    Q_OBJECT
public:
    void componentComplete() override {
        QQuickItem::componentComplete();
        meloEngineOwns(this, "ParticlesItem", true);
    }
    Q_PROPERTY(QVariantMap config READ config WRITE setConfig NOTIFY configChanged)
    Q_PROPERTY(bool hold READ hold WRITE setHold NOTIFY holdChanged)
public:
    explicit ParticlesItem(QQuickItem* parent = nullptr);
    ~ParticlesItem() override;

    QVariantMap config() const { return config_; }
    void setConfig(const QVariantMap& c);
    bool hold() const { return hold_; }
    void setHold(bool h);
    bool wantsTick() const { return active_ && isVisible() && !hold_ && opts_.value("speed", 1).toDouble() > 0; }

signals:
    void configChanged();
    void holdChanged();

protected:
    QSGNode* updatePaintNode(QSGNode* old, UpdatePaintNodeData*) override;
    void itemChange(ItemChange change, const ItemChangeData& value) override;

private:
    void reseed();
    void syncTick();

    struct P { double nx, ny, vx, vy; };
    QVariantMap config_;
    QVariantMap opts_;
    bool active_ = false;
    bool hold_ = false;
    std::vector<P> particles_;
};
