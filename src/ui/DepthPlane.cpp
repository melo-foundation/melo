#include "DepthPlane.h"
#include <QQuickWindow>

DepthPlane::DepthPlane(QQuickItem* parent) : QQuickItem(parent) {}

DepthPlane::~DepthPlane() { unwatch(); }

void DepthPlane::setDepth(const QString& d) {
    if (d == depth_) return;
    depth_ = d;
    emit depthChanged();
}

void DepthPlane::itemChange(ItemChange change, const ItemChangeData& value) {
    QQuickItem::itemChange(change, value);
    switch (change) {
    case ItemChildAddedChange:
    case ItemChildRemovedChange: {
        const bool e = childItems().isEmpty();
        if (e != empty_) {
            empty_ = e;
            rewatch();
            emit emptyChanged();
        }
        break;
    }
    case ItemParentHasChanged:
    case ItemSceneChange:
        rewatch();
        break;
    default:
        break;
    }
}

void DepthPlane::unwatch() {
    for (const QMetaObject::Connection& c : std::as_const(watch_)) QObject::disconnect(c);
    watch_.clear();
}

// every ancestor's move and the window's size, only while something is here
void DepthPlane::rewatch() {
    unwatch();
    if (empty_ || !window()) return;
    for (QQuickItem* a = parentItem(); a; a = a->parentItem()) {
        watch_ << connect(a, &QQuickItem::xChanged, this, &QQuickItem::polish)
               << connect(a, &QQuickItem::yChanged, this, &QQuickItem::polish)
               << connect(a, &QQuickItem::parentChanged, this, &DepthPlane::rewatch);
    }
    QQuickItem* top = window()->contentItem();
    watch_ << connect(top, &QQuickItem::widthChanged, this, &QQuickItem::polish)
           << connect(top, &QQuickItem::heightChanged, this, &QQuickItem::polish);
    polish();
}

void DepthPlane::updatePolish() {
    if (empty_ || !parentItem() || !window()) return;
    setPosition(-parentItem()->mapToScene(QPointF(0, 0)));
    setSize(window()->contentItem()->size());
}
