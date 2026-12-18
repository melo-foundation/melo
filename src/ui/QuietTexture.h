#pragma once
#include <QObject>
#include <QPointer>
#include <QQuickItem>
#include "../vis/MeloEngineOnly.h"

class QQuickWindow;
class QSGTexture;

class QuietTexture : public QQuickItem {
    Q_OBJECT
    Q_PROPERTY(QQuickItem* source READ source WRITE setSource NOTIFY sourceChanged)
public:
    explicit QuietTexture(QQuickItem* parent = nullptr) : QQuickItem(parent) {}
    void componentComplete() override {
        QQuickItem::componentComplete();
        refused_ = !meloEngineOwns(this, "QuietTexture", true);
        if (refused_) setSource(nullptr);
    }
    QQuickItem* source() const { return source_; }
    void setSource(QQuickItem* s);
signals:
    void sourceChanged();
private:
    void hook();
    void check();
    QPointer<QQuickItem> source_;
    QPointer<QQuickWindow> win_;
    QSGTexture* quieted_ = nullptr;
    bool refused_ = false;
    QMetaObject::Connection windowConn_, syncConn_;
};
