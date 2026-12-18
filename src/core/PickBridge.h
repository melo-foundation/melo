#pragma once
#include <QElapsedTimer>
#include <QObject>
#include <QPointF>
#include <QPointer>
#include <QQuickWindow>

class PickBridge : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool active READ active WRITE setActive NOTIFY activeChanged)
    Q_PROPERTY(bool keep READ keep WRITE setKeep NOTIFY keepChanged)
    Q_PROPERTY(QQuickWindow* editor READ editor WRITE setEditor NOTIFY editorChanged)
public:
    explicit PickBridge(QObject* parent = nullptr);
    bool active() const { return active_; }
    void setActive(bool on);
    bool keep() const { return keep_; }
    void setKeep(bool on) { if (keep_ != on) { keep_ = on; emit keepChanged(); } }
    QQuickWindow* editor() const { return editor_; }
    void setEditor(QQuickWindow* w) { if (editor_ != w) { editor_ = w; emit editorChanged(); } }
    Q_INVOKABLE void simulateHover(QQuickWindow* w, qreal x, qreal y) { emit hover(w, QPointF(x, y)); }
    Q_INVOKABLE void simulatePress(QQuickWindow* w, qreal x, qreal y, int clicks = 1) { onPress(w, QPointF(x, y), clicks); }
    Q_INVOKABLE void simulateKey(int key) { onKey(key); }

signals:
    void activeChanged();
    void keepChanged();
    void editorChanged();
    void hover(QQuickWindow* window, QPointF pos);
    void pressed(QQuickWindow* window, QPointF pos, int clickCount);
    void ended();
    void cycle(QQuickWindow* window, int step);
    void choose(QQuickWindow* window);

protected:
    bool eventFilter(QObject* obj, QEvent* ev) override;

private:
    void onPress(QQuickWindow* w, QPointF pos, int clicks);
    bool onKey(int key);
    QPointer<QQuickWindow> hoverWin_;
    bool active_ = false, keep_ = false;
    bool swallowRelease_ = false, endOnRelease_ = false;
    QPointer<QQuickWindow> editor_;
    QPointF lastPos_;
    QPointer<QQuickWindow> lastWin_;
    int clicks_ = 0;
    QElapsedTimer lastPress_;
};
