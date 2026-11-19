#pragma once
#include <QObject>
#include <QPointer>
#include <QQuickItem>
#include "../vis/MeloEngineOnly.h"

class QQuickWindow;
class QSGTexture;

// A ShaderEffectSource that does not ask for a frame of its own. Qt's asks for
// one more frame after every change in what it shows, though the change has
// already drawn in the frame that made it: an animated background at 30 frames
// a second swapped 60. This undoes that one connection on each texture the
// source makes; the readers still draw the new contents in the same frame.
class QuietTexture : public QQuickItem {
    Q_OBJECT
    Q_PROPERTY(QQuickItem* source READ source WRITE setSource NOTIFY sourceChanged)
public:
    explicit QuietTexture(QQuickItem* parent = nullptr) : QQuickItem(parent) {}
    void componentComplete() override {
        QQuickItem::componentComplete();
        // a drawing helper: melo's engines only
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
