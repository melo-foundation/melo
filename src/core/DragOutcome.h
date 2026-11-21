#pragma once
#include <QObject>

// How a drag Qt reports as Qt.IgnoreAction ended: released outside every window
// (dropPerformed) or cancelled. Armed from begin() to end(); no signal reads as cancelled.
class DragOutcome : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool dropPerformed READ dropPerformed NOTIFY dropPerformedChanged)
public:
    explicit DragOutcome(QObject* parent = nullptr) : QObject(parent) {}
    ~DragOutcome() override;
    bool dropPerformed() const { return dropPerformed_; }
    Q_INVOKABLE void begin();
    Q_INVOKABLE void end();
    // end() on the named platform
    void finish(const QString& platform);
    // whether this build can see a Wayland drop (the private signal-spy hook)
    static bool watchesWayland();
signals:
    void dropPerformedChanged();
private:
    void set(bool v);
    bool armed_ = false;
    bool dropPerformed_ = false;
};
