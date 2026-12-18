#pragma once
#include <QObject>
#include <QPointF>
#include <QTimer>

class UiActivity : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool idle READ idle NOTIFY idleChanged)
    Q_PROPERTY(bool keyFocus READ keyFocus NOTIFY keyFocusChanged)
public:
    explicit UiActivity(QObject* parent = nullptr);
    bool idle() const { return idle_; }
    bool keyFocus() const { return keyFocus_; }
    void setIdleAfterMs(int ms);
    Q_INVOKABLE void wake();
    Q_INVOKABLE void setWindowCursorHidden(QObject* window, bool hidden);
signals:
    void idleChanged();
    void keyFocusChanged();
    void inputWoke();
    void windowPressed(QObject* window, QPointF at);
protected:
    bool eventFilter(QObject* watched, QEvent* e) override;
private:
    QTimer timer_;
    bool idle_ = false;
    bool keyFocus_ = false;
    void setKeyFocus(bool on);
    QPointF lastPointer_;
    bool hasPointer_ = false;
};
