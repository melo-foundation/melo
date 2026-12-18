#pragma once
#include <QElapsedTimer>
#include <QObject>
#include <QString>

class PlaybackCoordinator;
class PlayerState;
class QWindow;

class SmtcService : public QObject {
    Q_OBJECT
public:
    SmtcService(PlaybackCoordinator* player, PlayerState* state, QObject* parent = nullptr);
    ~SmtcService() override;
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
