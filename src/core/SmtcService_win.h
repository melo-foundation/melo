#pragma once
#include <QElapsedTimer>
#include <QObject>
#include <QString>

class PlaybackCoordinator;
class PlayerState;
class QWindow;

// Windows' System Media Transport Controls: media keys with melo unfocused, and
// the track, art, position and transport in the volume flyout and lock screen.
class SmtcService : public QObject {
    Q_OBJECT
public:
    SmtcService(PlaybackCoordinator* player, PlayerState* state, QObject* parent = nullptr);
    ~SmtcService() override;
    // The session belongs to one window; melo's main window, which outlives the mini player's swaps.
    void setWindow(QWindow* w);

private:
    void pushStatus();
    void pushTrack();
    void pushTimeline();
    void onButton(int button);

    PlaybackCoordinator* player_;
    PlayerState* state_;
    struct Native;
    Native* n_ = nullptr;
    QString artSent_;
    QElapsedTimer timelineSent_;
};
