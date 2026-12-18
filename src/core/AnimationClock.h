#pragma once
#include <QObject>
#include <QSet>
#include <QTimer>

class QScreen;
class QWindow;

class AnimationClock : public QObject {
    Q_OBJECT
    Q_PROPERTY(int rate READ rate WRITE setRate NOTIFY changed)
    Q_PROPERTY(int gen READ gen NOTIFY changed)
    Q_PROPERTY(double tickMs READ tickMs NOTIFY changed)
public:
    explicit AnimationClock(QObject* parent = nullptr);
    ~AnimationClock() override;
    static AnimationClock* instance() { return s_instance; }
    int rate() const { return rate_; }
    void setRate(int r);
    int gen() const { return gen_; }
    Q_INVOKABLE int fpsOf(QWindow* w) const;
    Q_INVOKABLE void follow(QWindow* w);
    Q_INVOKABLE int topFps() const;
    Q_INVOKABLE int displayFps() const;
    double tickMs() const { return 1000.0 / topFps(); }
    Q_INVOKABLE void use(QObject* user, bool on);
    Q_INVOKABLE double seconds() const;
    static int screenFps(const QScreen* s);
    static int capFps() { return s_instance ? s_instance->topFps() : 60; }
signals:
    void changed();
    void tick();
private:
    void bump();
    void watch(QScreen* s);
    void sync();
    static AnimationClock* s_instance;
    int rate_ = 0;
    int gen_ = 0;
    QTimer timer_;
    QSet<QObject*> users_;
    qint64 epochMs_ = 0;
};
