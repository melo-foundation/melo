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

// Memory: Low hands cold pages back to the kernel: after 5 min with no melo
// window shown and nothing playing, melo's cgroup is reclaimed in 32 MB steps
// down to 220 MB, once per hidden spell, off the GUI thread. Linux only.
class MemoryReclaimer : public QObject {
    Q_OBJECT
public:
    // Puts melo in a cgroup of its own (app-melo-<pid>.scope, via the user's
    // systemd) unless it already is alone in an app group. Call before the
    // sidecar starts. Returns the group directory, empty when none is usable.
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
