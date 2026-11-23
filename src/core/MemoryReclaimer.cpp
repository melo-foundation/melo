#include "MemoryReclaimer.h"
#include "CgroupReclaim.h"
#include "LogClock.h"
#include "PlayerState.h"
#include "SettingsStore.h"
#include "WindowController.h"

#include <QCoreApplication>
#include <QDBusArgument>
#include <QDBusConnection>
#include <QDBusMessage>
#include <QDBusMetaType>
#include <QDBusVariant>
#include <QThread>
#include <cerrno>
#include <chrono>
#include <cstdio>
#include <fcntl.h>
#include <string>
#include <thread>
#include <unistd.h>

namespace {

constexpr qint64 kFloor = 220ll << 20;
constexpr qint64 kAfterMs = 5 * 60 * 1000;

// a(sv) and a(sa(sv)) for StartTransientUnit
struct UnitProp { QString name; QDBusVariant value; };
struct UnitAux { QString name; QList<UnitProp> props; };

QDBusArgument& operator<<(QDBusArgument& a, const UnitProp& p) {
    a.beginStructure(); a << p.name << p.value; a.endStructure(); return a;
}
const QDBusArgument& operator>>(const QDBusArgument& a, UnitProp& p) {
    a.beginStructure(); a >> p.name >> p.value; a.endStructure(); return a;
}
QDBusArgument& operator<<(QDBusArgument& a, const UnitAux& x) {
    a.beginStructure(); a << x.name << x.props; a.endStructure(); return a;
}
const QDBusArgument& operator>>(const QDBusArgument& a, UnitAux& x) {
    a.beginStructure(); a >> x.name >> x.props; a.endStructure(); return a;
}

}  // namespace

Q_DECLARE_METATYPE(UnitProp)
Q_DECLARE_METATYPE(UnitAux)

namespace {

QByteArray readSelfCgroup() {
    QFile f(QStringLiteral("/proc/self/cgroup"));
    return f.open(QIODevice::ReadOnly) ? f.readAll() : QByteArray();
}

const QString kRoot = QStringLiteral("/sys/fs/cgroup");

qint64 readBytes(const std::string& path) {
    const int fd = ::open(path.c_str(), O_RDONLY | O_CLOEXEC);
    if (fd < 0) return -1;
    char buf[64] = {};
    const ssize_t n = ::read(fd, buf, sizeof buf - 1);
    ::close(fd);
    return n > 0 ? std::strtoll(buf, nullptr, 10) : -1;
}

}  // namespace

QString MemoryReclaimer::ensureOwnGroup() {
    const qint64 self = QCoreApplication::applicationPid();
    const QString before = CgroupReclaim::pathFrom(readSelfCgroup());
    if (before.isEmpty()) {
        std::fprintf(stderr, "[%9.1f] [memory] no cgroup v2; reclaim off\n", meloLogMs());
        return {};
    }
    CgroupReclaim::Group g = CgroupReclaim::check(kRoot, before, self);
    if (!g.dir.isEmpty()) {
        std::fprintf(stderr, "[%9.1f] [memory] own group %s\n", meloLogMs(), qPrintable(before));
        return g.dir;
    }

    qDBusRegisterMetaType<UnitProp>();
    qDBusRegisterMetaType<QList<UnitProp>>();
    qDBusRegisterMetaType<UnitAux>();
    qDBusRegisterMetaType<QList<UnitAux>>();
    const QString unit = QStringLiteral("app-melo-%1.scope").arg(self);
    QDBusMessage m = QDBusMessage::createMethodCall(
        QStringLiteral("org.freedesktop.systemd1"), QStringLiteral("/org/freedesktop/systemd1"),
        QStringLiteral("org.freedesktop.systemd1.Manager"), QStringLiteral("StartTransientUnit"));
    const QList<UnitProp> props{
        {QStringLiteral("PIDs"), QDBusVariant(QVariant::fromValue(QList<uint>{uint(self)}))},
        {QStringLiteral("Description"), QDBusVariant(QStringLiteral("melo"))},
        {QStringLiteral("CollectMode"), QDBusVariant(QStringLiteral("inactive-or-failed"))}};
    m << unit << QStringLiteral("fail") << QVariant::fromValue(props) << QVariant::fromValue(QList<UnitAux>{});
    QElapsedTimer t; t.start();
    const QDBusMessage r = QDBusConnection::sessionBus().call(m, QDBus::Block, 1000);
    if (r.type() == QDBusMessage::ErrorMessage) {
        std::fprintf(stderr, "[%9.1f] [memory] no own group (%s; %s); reclaim off\n", meloLogMs(),
                     qPrintable(g.why), qPrintable(r.errorMessage()));
        return {};
    }
    // the job moves melo shortly after the reply
    QString now;
    while (t.elapsed() < 1000) {
        now = CgroupReclaim::pathFrom(readSelfCgroup());
        if (now != before) break;
        QThread::msleep(5);
    }
    g = CgroupReclaim::check(kRoot, now, self);
    if (g.dir.isEmpty()) {
        std::fprintf(stderr, "[%9.1f] [memory] %s rejected (%s); reclaim off\n", meloLogMs(),
                     qPrintable(now), qPrintable(g.why));
        return {};
    }
    std::fprintf(stderr, "[%9.1f] [memory] moved to %s in %lld ms\n", meloLogMs(), qPrintable(unit),
                 static_cast<long long>(t.elapsed()));
    return g.dir;
}

MemoryReclaimer::MemoryReclaimer(QString groupDir, SettingsStore& settings, PlayerState& player,
                                 WindowController& windows, QObject* parent)
    : QObject(parent), dir_(std::move(groupDir)), settings_(settings), player_(player), windows_(windows) {
    bool ok = false;
    const qint64 env = qEnvironmentVariable("MELO_RECLAIM_AFTER_MS").toLongLong(&ok);
    afterMs_ = ok && env > 0 ? env : kAfterMs;
    timer_.setInterval(int(qBound(qint64(1000), afterMs_ / 20, qint64(15000))));
    connect(&timer_, &QTimer::timeout, this, &MemoryReclaimer::tick);
    connect(&settings_, &SettingsStore::changed, this, &MemoryReclaimer::applyLevel);
    applyLevel();
}

void MemoryReclaimer::applyLevel() {
    const bool low = !dir_.isEmpty()
        && settings_.uiGet(QStringLiteral("memory"), QStringLiteral("smooth")).toString() == QLatin1String("low");
    if (low == timer_.isActive()) return;
    hiddenFor_.invalidate();
    doneThisSpell_ = false;
    if (low) timer_.start(); else timer_.stop();
}

void MemoryReclaimer::tick() {
    if (player_.isPlaying() || windows_.anyWindowShown()) {
        hiddenFor_.invalidate();
        doneThisSpell_ = false;
        return;
    }
    if (!hiddenFor_.isValid()) { hiddenFor_.start(); return; }
    if (doneThisSpell_ || hiddenFor_.elapsed() < afterMs_ || running_->load()) return;
    doneThisSpell_ = true;
    reclaim();
}

void MemoryReclaimer::reclaim() {
    // the group is checked again: a child may have handed it a stranger since
    const CgroupReclaim::Group g = CgroupReclaim::check(
        kRoot, CgroupReclaim::pathFrom(readSelfCgroup()), QCoreApplication::applicationPid());
    if (g.dir != dir_) {
        std::fprintf(stderr, "[%9.1f] [memory] reclaim skipped: %s\n", meloLogMs(),
                     qPrintable(g.dir.isEmpty() ? g.why : g.dir));
        return;
    }
    running_->store(true);
    // the write blocks for up to seconds while the kernel swaps; plain POSIX on a detached
    // thread, sharing nothing with melo but the flag
    std::thread([dir = dir_.toStdString(), running = running_] {
        const auto t0 = std::chrono::steady_clock::now();
        const std::string cur = dir + "/memory.current", rec = dir + "/memory.reclaim";
        const qint64 from = readBytes(cur);
        qint64 now = from;
        const char* stop = "floor";
        for (qint64 step; (step = CgroupReclaim::nextStep(now, kFloor)) > 0;) {
            const int fd = ::open(rec.c_str(), O_WRONLY | O_CLOEXEC);
            if (fd < 0) { stop = "no access"; break; }
            const std::string n = std::to_string(step);
            const ssize_t w = ::write(fd, n.data(), n.size());
            const int err = errno;
            ::close(fd);
            now = readBytes(cur);
            if (w < 0) { stop = err == EAGAIN ? "nothing more" : "write failed"; break; }
            if (now < 0) { stop = "no memory.current"; break; }
        }
        const long long ms = std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::steady_clock::now() - t0).count();
        std::fprintf(stderr, "[%9.1f] [memory] reclaim %lld -> %lld MB in %lld ms (%s)\n", meloLogMs(),
                     static_cast<long long>(from >> 20), static_cast<long long>(now >> 20), ms, stop);
        running->store(false);
    }).detach();
}
