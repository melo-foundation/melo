#include "AnimationClock.h"
#include <QDateTime>
#include <QGuiApplication>
#include <QScreen>
#include <QWindow>
#include <cmath>

AnimationClock* AnimationClock::s_instance = nullptr;

AnimationClock::AnimationClock(QObject* parent) : QObject(parent) {
    s_instance = this;
    epochMs_ = QDateTime::currentMSecsSinceEpoch() / 1000 * 1000;
    // a little early, so no tick lands in the same bucket as the last
    timer_.setTimerType(Qt::PreciseTimer);
    timer_.setInterval(int(std::floor(tickMs())));
    connect(&timer_, &QTimer::timeout, this, &AnimationClock::tick);
    for (QScreen* s : QGuiApplication::screens()) watch(s);
    connect(qGuiApp, &QGuiApplication::screenAdded, this, [this](QScreen* s) { watch(s); bump(); });
    connect(qGuiApp, &QGuiApplication::screenRemoved, this, [this] { bump(); });
}

AnimationClock::~AnimationClock() { if (s_instance == this) s_instance = nullptr; }

void AnimationClock::bump() {
    ++gen_;
    timer_.setInterval(int(std::floor(tickMs())));
    emit changed();
}

void AnimationClock::watch(QScreen* s) {
    connect(s, &QScreen::refreshRateChanged, this, [this] { bump(); });
}

void AnimationClock::follow(QWindow* w) {
    if (!w || w->property("_meloClock").toBool()) return;
    w->setProperty("_meloClock", true);
    connect(w, &QWindow::screenChanged, this, [this] { bump(); });
}

void AnimationClock::setRate(int r) {
    r = std::max(0, r);
    if (r == rate_) return;
    rate_ = r;
    bump();
}

void AnimationClock::use(QObject* user, bool on) {
    if (!user) return;
    if (on && !users_.contains(user)) {
        users_.insert(user);
        connect(user, &QObject::destroyed, this, [this, user] { users_.remove(user); sync(); });
    } else if (!on && users_.remove(user)) {
        disconnect(user, &QObject::destroyed, this, nullptr);
    }
    sync();
}

void AnimationClock::sync() {
    if (!users_.isEmpty() && !timer_.isActive()) timer_.start();
    else if (users_.isEmpty() && timer_.isActive()) timer_.stop();
}

double AnimationClock::seconds() const {
    const double ms = tickMs();
    const double t = double(QDateTime::currentMSecsSinceEpoch() - epochMs_);
    return std::floor(t / ms) * ms / 1000.0;
}

int AnimationClock::screenFps(const QScreen* s) {
    const double hz = s ? s->refreshRate() : 0.0;
    return hz >= 1.0 ? int(std::lround(hz)) : 60;
}

int AnimationClock::fpsOf(QWindow* w) const {
    const_cast<AnimationClock*>(this)->follow(w);
    const QScreen* s = w && w->screen() ? w->screen() : QGuiApplication::primaryScreen();
    const int display = screenFps(s);
    return rate_ > 0 ? std::min(rate_, display) : display;
}

int AnimationClock::displayFps() const {
    int top = 0;
    for (const QScreen* s : QGuiApplication::screens()) top = std::max(top, screenFps(s));
    return top > 0 ? top : 60;
}

int AnimationClock::topFps() const {
    const int top = displayFps();
    return rate_ > 0 ? std::min(rate_, top) : top;
}
