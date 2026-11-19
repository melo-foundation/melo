#include "QuietTexture.h"
#include <QQuickWindow>
#include <QSGTexture>
#include <QSGTextureProvider>

void QuietTexture::setSource(QQuickItem* s) {
    if (refused_) s = nullptr;
    if (s == source_) return;
    QObject::disconnect(windowConn_);
    source_ = s;
    quieted_ = nullptr;
    if (s) windowConn_ = connect(s, &QQuickItem::windowChanged, this, [this] { hook(); });
    hook();
    emit sourceChanged();
}

void QuietTexture::hook() {
    QObject::disconnect(syncConn_);
    win_ = source_ ? source_->window() : nullptr;
    // after each sync, on the thread that renders: the texture exists by then
    if (win_) syncConn_ = connect(win_, &QQuickWindow::afterSynchronizing, this, [this] { check(); }, Qt::DirectConnection);
}

void QuietTexture::check() {
    if (!source_ || !source_->isTextureProvider()) return;
    QSGTextureProvider* p = source_->textureProvider();
    QSGTexture* t = p ? p->texture() : nullptr;
    if (!t || t == quieted_) return;
    // the source's own update(); the texture still tells its readers
    QObject::disconnect(t, SIGNAL(updateRequested()), source_, SLOT(update()));
    quieted_ = t;
}
