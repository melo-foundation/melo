#pragma once
#include <QElapsedTimer>
#include <QObject>
#include <QString>
#include <QTimer>
#include <atomic>
#include <memory>

class PlayerState;
class SettingsStore;
class WindowController;

class MemoryReclaimer : public QObject {
    Q_OBJECT
public:
    static QString ensureOwnGroup();

    MemoryReclaimer(QString groupDir, SettingsStore& settings, PlayerState& player,
                    WindowController& windows, QObject* parent = nullptr);

private:
    static QString moveToOwnScope(int attempt);
    bool keepOwnGroup();
    void applyLevel();
    void tick();
    void reclaim();

    QString dir_;
    SettingsStore& settings_;
    PlayerState& player_;
    WindowController& windows_;
    QTimer timer_;
    QElapsedTimer hiddenFor_;
    qint64 afterMs_;
    bool doneThisSpell_ = false;
    int moves_ = 0;
    std::shared_ptr<std::atomic_bool> running_ = std::make_shared<std::atomic_bool>(false);
};
