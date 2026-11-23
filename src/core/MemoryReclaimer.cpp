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
#include <QHash>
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

// A new transient scope for melo and its children, checked by re-reading
// /proc/self/cgroup once the job has run. `attempt` > 0 names it -<attempt>.
QString MemoryReclaimer::moveToOwnScope(int attempt) {
    const qint64 self = QCoreApplication::applicationPid();
    const QString before = CgroupReclaim::pathFrom(readSelfCgroup());
    qDBusRegisterMetaType<UnitProp>();
    qDBusRegisterMetaType<QList<UnitProp>>();
    qDBusRegisterMetaType<UnitAux>();
    qDBusRegisterMetaType<QList<UnitAux>>();
    const QString unit = attempt > 0 ? QStringLiteral("app-melo-%1-%2.scope").arg(self).arg(attempt)
                                     : QStringLiteral("app-melo-%1.scope").arg(self);
    QElapsedTimer scan; scan.start();
    QHash<qint64, qint64> parents;
    const auto parentOf = [&parents](qint64 p) {
        auto it = parents.constFind(p);
        return it != parents.constEnd() ? *it : *parents.insert(p, CgroupReclaim::parentFromProc(p));
    };
    QList<qint64> family = CgroupReclaim::familyFromProc(self);
    if (family.isEmpty()) family = CgroupReclaim::familyOf(self, CgroupReclaim::allPids(), parentOf);
    QList<uint> pids;
    for (qint64 p : family) pids.append(uint(p));
    const qint64 scanMs = scan.elapsed();
    QDBusMessage m = QDBusMessage::createMethodCall(
        QStringLiteral("org.freedesktop.systemd1"), QStringLiteral("/org/freedesktop/systemd1"),
        QStringLiteral("org.freedesktop.systemd1.Manager"), QStringLiteral("StartTransientUnit"));
    const QList<UnitProp> props{
        {QStringLiteral("PIDs"), QDBusVariant(QVariant::fromValue(pids))},
        {QStringLiteral("Description"), QDBusVariant(QStringLiteral("melo"))},
        {QStringLiteral("CollectMode"), QDBusVariant(QStringLiteral("inactive-or-failed"))}};
    m << unit << QStringLiteral("fail") << QVariant::fromValue(props) << QVariant::fromValue(QList<UnitAux>{});
    QElapsedTimer t; t.start();
    const QDBusMessage r = QDBusConnection::sessionBus().call(m, QDBus::Block, 1000);
    if (r.type() == QDBusMessage::ErrorMessage) {
        std::fprintf(stderr, "[%9.1f] [memory] reclaim off: systemd refused %s (%s)\n", meloLogMs(),
                     qPrintable(unit), qPrintable(r.errorMessage()));
        return {};
    }
    // the reply comes when the job is queued; the move lands when it runs
    const QString want = QLatin1Char('/') + unit;
    QString now = before;
    while (t.elapsed() < 2000) {
        now = CgroupReclaim::pathFrom(readSelfCgroup());
        if (now.endsWith(want)) break;
        QThread::msleep(5);
    }
    const CgroupReclaim::Group g = CgroupReclaim::check(kRoot, now, self);
    if (!now.endsWith(want) || g.dir.isEmpty()) {
        std::fprintf(stderr, "[%9.1f] [memory] reclaim off: %s did not take, melo is in %s (%s)\n", meloLogMs(),
                     qPrintable(unit), qPrintable(now), qPrintable(g.dir.isEmpty() ? g.why : QStringLiteral("not moved")));
        return {};
    }
    std::fprintf(stderr, "[%9.1f] [memory] moved to %s with %lld processes in %lld ms\n", meloLogMs(),
                 qPrintable(unit), static_cast<long long>(pids.size()), static_cast<long long>(scanMs + t.elapsed()));
    return g.dir;
}

QString MemoryReclaimer::ensureOwnGroup() {
    const QString path = CgroupReclaim::pathFrom(readSelfCgroup());
    if (path.isEmpty()) {
        std::fprintf(stderr, "[%9.1f] [memory] reclaim off: no cgroup v2\n", meloLogMs());
        return {};
    }
    const CgroupReclaim::Group g = CgroupReclaim::check(kRoot, path, QCoreApplication::applicationPid());
    if (!g.dir.isEmpty()) {
        std::fprintf(stderr, "[%9.1f] [memory] own group %s\n", meloLogMs(), qPrintable(path));
        return g.dir;
    }
    return moveToOwnScope(0);
}

// Konsole writes a command's pid into its tab's group the first time it looks at
// it, which can come after melo has moved out; melo moves out again, at most 3 times.
bool MemoryReclaimer::keepOwnGroup() {
    const QString path = CgroupReclaim::pathFrom(readSelfCgroup());
    if (!dir_.isEmpty() && QDir::cleanPath(kRoot + path) == dir_
        && !CgroupReclaim::check(kRoot, path, QCoreApplication::applicationPid()).dir.isEmpty())
        return true;
    if (moves_ >= 3) {
        std::fprintf(stderr, "[%9.1f] [memory] reclaim off: moved out of my group %d times\n", meloLogMs(), moves_);
    } else {
        std::fprintf(stderr, "[%9.1f] [memory] back in %s; moving out again\n", meloLogMs(),
                     qPrintable(path.section(QLatin1Char('/'), -1)));
        dir_ = moveToOwnScope(++moves_);
        if (!dir_.isEmpty()) return true;
    }
    dir_.clear();
    timer_.stop();
    return false;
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
    if (!keepOwnGroup()) return;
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
    // checked again: a child may have handed the group a stranger since
    if (!keepOwnGroup()) return;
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
