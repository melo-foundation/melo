#pragma once
#include <QObject>
#include <QPointF>
#include <QTimer>

// One idle clock for the whole app: any pointer, wheel or key event
// anywhere restarts it. 3 s of nothing is idle. A hover, or a move to where
// the pointer already is, is not input: Qt Quick re-sends those at rest.
class UiActivity : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool idle READ idle NOTIFY idleChanged)
    // the last focus came from the keyboard (Tab, Backtab, a shortcut); a press ends it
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
    // a key or a button press, sent before it wakes the clock
    void inputWoke();
    // a button press in any of the app's windows, before the window delivers it
    void windowPressed(QObject* window);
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
