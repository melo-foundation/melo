#pragma once
#include <QObject>

class DragOutcome : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool dropPerformed READ dropPerformed NOTIFY dropPerformedChanged)
public:
    explicit DragOutcome(QObject* parent = nullptr) : QObject(parent) {}
    ~DragOutcome() override;
    bool dropPerformed() const { return dropPerformed_; }
    Q_INVOKABLE void begin();
    Q_INVOKABLE void end();
    void finish(const QString& platform);
    static bool watchesWayland();
signals:
    void dropPerformedChanged();
private:
    void set(bool v);
    bool armed_ = false;
    bool dropPerformed_ = false;
};
