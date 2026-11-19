#pragma once
#include <QList>
#include <QQuickItem>
#include "../vis/MeloEngineOnly.h"

// One depth of a window, between two siblings: its children draw in window
// coordinates wherever it sits. Empty, it watches nothing and never changes.
class DepthPlane : public QQuickItem {
    Q_OBJECT
    Q_PROPERTY(QString depth READ depth WRITE setDepth NOTIFY depthChanged)
    Q_PROPERTY(bool empty READ empty NOTIFY emptyChanged)
public:
    explicit DepthPlane(QQuickItem* parent = nullptr);
    // melo's engines only
    void componentComplete() override {
        QQuickItem::componentComplete();
        meloEngineOwns(this, "DepthPlane", true);
    }
    ~DepthPlane() override;
    QString depth() const { return depth_; }
    void setDepth(const QString& d);
    bool empty() const { return empty_; }

signals:
    void depthChanged();
    void emptyChanged();

protected:
    void itemChange(ItemChange change, const ItemChangeData& value) override;
    void updatePolish() override;

private:
    void rewatch();
    void unwatch();
    QString depth_;
    bool empty_ = true;
    QList<QMetaObject::Connection> watch_;
};
