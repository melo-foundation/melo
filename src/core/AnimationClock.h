#pragma once
#include <QObject>
#include <QSet>
#include <QTimer>

class QScreen;
class QWindow;

// The rate every melo-owned animation ticks at: backgrounds, moving fills,
// animated pictures, anything that moves on its own. One app
// setting, `animationRate`: 0 follows the refresh rate of the screen a window
// is on; a number caps it there, and never above that screen's rate.
// One ticker for all of them: two clocks at one rate but different phases
// would draw every frame between them. It runs at the fastest window's rate;
// a window on a slower screen draws at its own (its frames are paced by it).
// `gen` moves whenever any answer may have changed.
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
    // frames a second for a clock in `w`; a null window takes the primary screen
    Q_INVOKABLE int fpsOf(QWindow* w) const;
    // `gen` moves when `w` goes to another screen
    Q_INVOKABLE void follow(QWindow* w);
    // the fastest any window may tick: the shared ticker's rate
    Q_INVOKABLE int topFps() const;
    // the fastest screen's own rate
    Q_INVOKABLE int displayFps() const;
    // one tick of the shared ticker
    double tickMs() const { return 1000.0 / topFps(); }
    // `user` wants ticks (or no longer does); the ticker runs while anyone does
    Q_INVOKABLE void use(QObject* user, bool on);
    // the wall clock in whole ticks, from the clock's epoch: every reader in one
    // turn of the event loop gets the same value
    Q_INVOKABLE double seconds() const;
    // the display's own rate, rounded; 60 when the screen does not say
    static int screenFps(const QScreen* s);
    // a clock with no window to ask: the fastest, or 60 before one exists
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
