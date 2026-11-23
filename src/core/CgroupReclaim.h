#pragma once
#include <QByteArray>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QString>
#include <QtGlobal>
#include <functional>

// Which cgroup Memory: Low may hand back to the kernel: melo's own app group
// only, never the root, a parent or one shared with other programs.
namespace CgroupReclaim {

// the cgroup v2 path ("0::/a/b") from /proc/<pid>/cgroup; empty on v1 or hybrid
inline QString pathFrom(const QByteArray& procCgroup) {
    for (const QByteArray& line : procCgroup.split('\n'))
        if (line.startsWith("0::")) return QString::fromUtf8(line.mid(3)).trimmed();
    return {};
}

// parent pid from /proc/<pid>/stat, 0 when gone
inline qint64 parentFromProc(qint64 pid) {
    QFile f(QStringLiteral("/proc/%1/stat").arg(pid));
    if (!f.open(QIODevice::ReadOnly)) return 0;
    const QByteArray s = f.readAll();
    const int close = s.lastIndexOf(')');
    if (close < 0) return 0;
    const QList<QByteArray> fields = s.mid(close + 2).split(' ');
    return fields.size() > 1 ? fields.at(1).toLongLong() : 0;
}

struct Group { QString dir; QString why; };

// `root` is the cgroup mount (/sys/fs/cgroup), `path` the group within it.
// Accepted: an app-*.scope or app-*.service leaf with a writable memory.reclaim
// whose every process is `self` or descends from it.
inline Group check(const QString& root, const QString& path, qint64 self,
                   const std::function<qint64(qint64)>& parentOf = parentFromProc) {
    const QString clean = QDir::cleanPath(path);
    if (clean.isEmpty() || clean == QLatin1String("/") || !clean.startsWith(QLatin1Char('/')))
        return {{}, QStringLiteral("root group")};
    const QString leaf = clean.section(QLatin1Char('/'), -1);
    if (!leaf.startsWith(QLatin1String("app-"))
        || !(leaf.endsWith(QLatin1String(".scope")) || leaf.endsWith(QLatin1String(".service"))))
        return {{}, QStringLiteral("not an app group: ") + leaf};
    const QString dir = QDir::cleanPath(root + clean);
    const QFileInfo reclaim(dir + QStringLiteral("/memory.reclaim"));
    if (!reclaim.exists() || !reclaim.isWritable())
        return {{}, QStringLiteral("no writable memory.reclaim")};
    if (!QFileInfo::exists(dir + QStringLiteral("/memory.current")))
        return {{}, QStringLiteral("no memory.current")};
    QFile procs(dir + QStringLiteral("/cgroup.procs"));
    if (!procs.open(QIODevice::ReadOnly)) return {{}, QStringLiteral("no cgroup.procs")};
    bool selfSeen = false;
    for (const QByteArray& l : procs.readAll().split('\n')) {
        qint64 p = l.trimmed().toLongLong();
        if (p <= 0) continue;
        selfSeen = selfSeen || p == self;
        // up the parent chain to melo; 64 hops is deeper than any real tree
        int hops = 0;
        while (p != self && p > 1 && hops++ < 64) p = parentOf(p);
        if (p != self) return {{}, QStringLiteral("shared with pid ") + QString::fromUtf8(l.trimmed())};
    }
    if (!selfSeen) return {{}, QStringLiteral("melo is not in it")};
    return {dir, {}};
}

// next memory.reclaim write: 32 MB steps down to `floor`, 0 once there
inline qint64 nextStep(qint64 current, qint64 floor) {
    constexpr qint64 step = 32ll << 20;
    return current > floor ? qMin(step, current - floor) : 0;
}

}  // namespace CgroupReclaim
