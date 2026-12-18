#include "ConfigImport.h"
#include "HostEnv.h"

#include <QCoreApplication>
#include <QDateTime>
#include <QDir>
#include <QDirIterator>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QJsonObject>
#include <QLockFile>
#include <QProcess>
#include <QSaveFile>
#include <QSysInfo>

#include <cstdio>

#ifdef Q_OS_WIN
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <cerrno>
#include <signal.h>
#endif

namespace {

const QStringList kEntries = {
    QStringLiteral("settings.v2.json"),
    QStringLiteral("library.db"),
    QStringLiteral("library.db-wal"),
    QStringLiteral("library.v2.json"),
    QStringLiteral("themes.json"),
    QStringLiteral("splash.json"),
    QStringLiteral("themes"),
    QStringLiteral("presets"),
    QStringLiteral("backgrounds"),
    QStringLiteral("fonts"),
    QStringLiteral("subscriptions"),
    QStringLiteral("lyrics"),
    QStringLiteral("plugins"),
    QStringLiteral("plugin-data"),
    QStringLiteral("guest-cookies"),
};

struct Job { QString from, to; qint64 size; };

QList<Job> plan(const QString& from, const QString& staging) {
    QList<Job> jobs;
    const QDir src(from);
    for (const QString& e : kEntries) {
        const QFileInfo fi(src.filePath(e));
        if (fi.isFile()) { jobs.append({fi.filePath(), staging + u'/' + e, fi.size()}); continue; }
        if (!fi.isDir() || fi.isSymLink()) continue;
        QDirIterator it(fi.filePath(), QDir::Files | QDir::Hidden | QDir::System, QDirIterator::Subdirectories);
        while (it.hasNext()) {
            const QFileInfo f = it.nextFileInfo();
            jobs.append({f.filePath(), staging + u'/' + src.relativeFilePath(f.filePath()), f.size()});
        }
    }
    return jobs;
}

bool pidAlive(qint64 pid) {
    if (pid <= 0) return false;
#ifdef Q_OS_WIN
    HANDLE h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, DWORD(pid));
    if (!h) return GetLastError() == ERROR_ACCESS_DENIED;
    DWORD code = 0;
    const bool alive = GetExitCodeProcess(h, &code) && code == STILL_ACTIVE;
    CloseHandle(h);
    return alive;
#else
    return ::kill(pid_t(pid), 0) == 0 || errno == EPERM;
#endif
}

void removePath(const QString& path) {
    const QFileInfo fi(path);
    if (fi.isDir() && !fi.isSymLink()) QDir(path).removeRecursively();
    else if (fi.exists() || fi.isSymLink()) QFile::remove(path);
}

}

ConfigImport::ConfigImport(const QString& from, const QString& to, bool enabled, Keyrings keyrings, QObject* parent)
    : QObject(parent), from_(from), to_(to), keyrings_(std::move(keyrings)) {
    offered_ = enabled && !from_.isEmpty()
        && QDir(from_).absolutePath() != QDir(to_).absolutePath()
        && !QFileInfo::exists(to_ + u'/' + QLatin1String(kRecord)) && hasData(from_);
}

ConfigImport::~ConfigImport() {
    stop_ = true;
    if (worker_) { worker_->wait(); delete worker_; }
}

QStringList ConfigImport::entries() { return kEntries; }

QString ConfigImport::from() const {
    const QString home = QDir::homePath();
    const QString f = QDir::cleanPath(from_);
#ifndef Q_OS_WIN
    if (f.startsWith(home + u'/')) return QStringLiteral("~") + f.mid(home.size());
#endif
    return QDir::toNativeSeparators(f);
}

bool ConfigImport::hasData(const QString& from) {
    for (const char* f : { "settings.v2.json", "library.db", "library.v2.json" })
        if (QFileInfo(from + u'/' + QLatin1String(f)).isFile()) return true;
    return false;
}

bool ConfigImport::sourceRunning(const QString& from) {
    const QString path = from + QStringLiteral("/melo.lock");
    if (!QFileInfo::exists(path)) return false;
    QLockFile lock(path);
    qint64 pid = 0;
    QString host, app;
    if (!lock.getLockInfo(&pid, &host, &app)) return false;
    if (!host.isEmpty() && host != QSysInfo::machineHostName()) return true;
    return pidAlive(pid);
}

QString ConfigImport::copyInto(const QString& from, const QString& staging,
                               const std::function<void(qint64, qint64)>& progress,
                               const std::atomic_bool* stop) {
    const QList<Job> jobs = plan(from, staging);
    qint64 total = 0, done = 0;
    for (const Job& j : jobs) total += j.size;
    if (progress) progress(0, total);
    QByteArray buf(1 << 20, Qt::Uninitialized);
    for (const Job& j : jobs) {
        if (stop && *stop) return QStringLiteral("stopped");
        QDir().mkpath(QFileInfo(j.to).absolutePath());
        QFile in(j.from), out(j.to);
        if (!in.open(QIODevice::ReadOnly))
            return QStringLiteral("Couldn't read %1: %2").arg(QDir::toNativeSeparators(j.from), in.errorString());
        if (!out.open(QIODevice::WriteOnly | QIODevice::Truncate))
            return QStringLiteral("Couldn't write %1: %2").arg(QDir::toNativeSeparators(j.to), out.errorString());
        for (;;) {
            if (stop && *stop) return QStringLiteral("stopped");
            const qint64 n = in.read(buf.data(), buf.size());
            if (n < 0) return QStringLiteral("Couldn't read %1: %2").arg(QDir::toNativeSeparators(j.from), in.errorString());
            if (n == 0) break;
            if (out.write(buf.constData(), n) != n)
                return QStringLiteral("Couldn't write %1: %2").arg(QDir::toNativeSeparators(j.to), out.errorString());
            done += n;
            if (progress) progress(done, total);
        }
        out.close();
        out.setPermissions(in.permissions());
    }
    for (const QString& e : kEntries) {
        const QFileInfo fi(from + u'/' + e);
        if (fi.isDir() && !fi.isSymLink() && QFileInfo(staging + u'/' + e).isDir())
            QFile::setPermissions(staging + u'/' + e, fi.permissions());
    }
    return {};
}

bool ConfigImport::resumeOnboarding(const QString& settingsFile) {
    QFile f(settingsFile);
    if (!f.open(QIODevice::ReadOnly)) return false;
    QJsonParseError err{};
    QJsonObject s = QJsonDocument::fromJson(f.readAll(), &err).object();
    f.close();
    if (err.error != QJsonParseError::NoError) return false;
    QJsonObject ui = s.value(QStringLiteral("ui")).toObject();
    ui.insert(QStringLiteral("onboardingDone"), false);
    s.insert(QStringLiteral("ui"), ui);
    QSaveFile out(settingsFile);
    if (!out.open(QIODevice::WriteOnly)) return false;
    out.write(QJsonDocument(s).toJson(QJsonDocument::Indented));
    return out.commit();
}

void ConfigImport::copySecrets(Keyring& from, Keyring& to, std::function<void(int, bool)> done) {
    from.readAll([&to, done](Keyring::Result r, const Keyring::Values& values) {
        if (r != Keyring::Result::Ok || values.isEmpty()) { done(0, r != Keyring::Result::Failed); return; }
        struct Count { int left, copied = 0; };
        auto c = std::make_shared<Count>(Count{int(values.size())});
        for (auto it = values.cbegin(); it != values.cend(); ++it)
            to.write(it.key(), it.value(), [c, done](Keyring::Result w) {
                if (w == Keyring::Result::Ok) ++c->copied;
                if (--c->left == 0) done(c->copied, true);
            });
    });
}

bool ConfigImport::applyStaged(const QString& to, QString* log) {
    const QString staging = to + u'/' + QLatin1String(kStaging);
    if (!QFileInfo(staging).isDir()) return false;
    const QString mark = staging + u'/' + QLatin1String(kDoneMark);
    if (!QFileInfo::exists(mark)) {
        QDir(staging).removeRecursively();
        if (log) *log = QStringLiteral("an unfinished import was removed");
        return false;
    }
    QFile m(mark);
    const QString from = m.open(QIODevice::ReadOnly) ? QString::fromUtf8(m.readAll()) : QString();
    m.close();
    for (const QString& e : kEntries) {
        const QString src = staging + u'/' + e;
        if (!QFileInfo::exists(src)) continue;
        removePath(to + u'/' + e);
        removePath(to + u'/' + e + QStringLiteral(".bak"));
        if (e == QLatin1String("library.db")) {
            removePath(to + QStringLiteral("/library.db-wal"));
            removePath(to + QStringLiteral("/library.db-shm"));
        }
        if (!QDir().rename(src, to + u'/' + e)) {
            if (log) *log = QStringLiteral("could not move %1 into place").arg(e);
            return false;
        }
    }
    QDir(staging).removeRecursively();
    QSaveFile rec(to + u'/' + QLatin1String(kRecord));
    if (rec.open(QIODevice::WriteOnly)) {
        rec.write(QJsonDocument(QJsonObject{{QStringLiteral("result"), QStringLiteral("imported")},
                                            {QStringLiteral("from"), from},
                                            {QStringLiteral("at"), QDateTime::currentMSecsSinceEpoch()}})
                      .toJson(QJsonDocument::Compact));
        rec.commit();
    }
    if (log) *log = QStringLiteral("imported from ") + from;
    return true;
}

bool ConfigImport::relaunch() {
    QProcessEnvironment env = meloHostEnvironment();
    const QString owd = env.value(QStringLiteral("OWD"));
    env.remove(QStringLiteral("OWD"));
    env.insert(QStringLiteral("MELO_UPDATE_RELAUNCH"), QStringLiteral("1"));
    const QString appImage = qEnvironmentVariable("APPIMAGE");
    QProcess p;
    p.setProgram(!appImage.isEmpty() ? appImage : QCoreApplication::applicationFilePath());
    QStringList args;
    for (const QString& a : QCoreApplication::arguments().mid(1))
        if (a.startsWith(u'-')) args << a;
    p.setArguments(args);
    p.setProcessEnvironment(env);
    p.setWorkingDirectory(!owd.isEmpty() ? owd : QDir::currentPath());
    const bool ok = p.startDetached();
    std::fprintf(stderr, "[melo] import: %s\n", ok ? "restarting" : "could not restart");
    return ok;
}

void ConfigImport::start() {
    if (!offered_ || state_ == QLatin1String("copying") || state_ == QLatin1String("done")) return;
    if (sourceRunning(from_)) {
        state_ = QStringLiteral("running");
        error_.clear();
        emit changed();
        return;
    }
    state_ = QStringLiteral("copying");
    error_.clear();
    progress_ = 0;
    emit changed();
    const QString from = from_, staging = to_ + u'/' + QLatin1String(kStaging);
    if (worker_) { worker_->wait(); delete worker_; worker_ = nullptr; }
    worker_ = QThread::create([this, from, staging] {
        QDir(staging).removeRecursively();
        qint64 lastShown = -1;
        QString err = copyInto(from, staging, [this, &lastShown](qint64 done, qint64 total) {
            const qint64 step = total > 0 ? done * 200 / total : 200;
            if (step == lastShown) return;
            lastShown = step;
            const double p = total > 0 ? double(done) / double(total) : 1.0;
            QMetaObject::invokeMethod(this, [this, p] { progress_ = p; emit changed(); }, Qt::QueuedConnection);
        }, &stop_);
        if (err.isEmpty() && QFileInfo::exists(staging + QStringLiteral("/settings.v2.json"))
                && !resumeOnboarding(staging + QStringLiteral("/settings.v2.json")))
            err = QStringLiteral("Couldn't read the settings in ") + QDir::toNativeSeparators(from);
        if (err.isEmpty()) {
            QDir().mkpath(staging);
            QSaveFile mark(staging + u'/' + QLatin1String(kDoneMark));
            if (!mark.open(QIODevice::WriteOnly) || mark.write(from.toUtf8()) < 0 || !mark.commit())
                err = QStringLiteral("Couldn't write ") + QDir::toNativeSeparators(staging);
        }
        if (!err.isEmpty()) QDir(staging).removeRecursively();
        if (stop_) return;
        QMetaObject::invokeMethod(this, [this, err] { finished(err); }, Qt::QueuedConnection);
    });
    worker_->start(QThread::LowPriority);
}

void ConfigImport::finished(const QString& error) {
    if (!error.isEmpty()) {
        state_ = QStringLiteral("failed");
        error_ = error;
        std::fprintf(stderr, "[melo] import failed: %s\n", qPrintable(error));
        emit changed();
        return;
    }
    if (sourceRunning(from_)) {
        QDir(to_ + u'/' + QLatin1String(kStaging)).removeRecursively();
        state_ = QStringLiteral("running");
        emit changed();
        return;
    }
    if (!keyrings_) { done(); return; }
    fromKeys_ = keyrings_(from_);
    toKeys_ = keyrings_(to_);
    if (!fromKeys_ || !toKeys_) { done(); return; }
    copySecrets(*fromKeys_, *toKeys_, [this](int copied, bool read) {
        if (read) std::fprintf(stderr, "[melo] import: %d keyring entries copied\n", copied);
        else std::fprintf(stderr, "[melo] import: the keyring did not answer; plugin secrets not copied\n");
        QMetaObject::invokeMethod(this, [this] { done(); }, Qt::QueuedConnection);
    });
}

void ConfigImport::done() {
    state_ = QStringLiteral("done");
    progress_ = 1;
    relaunch_ = true;
    std::fprintf(stderr, "[melo] import: copied %s\n", qPrintable(from_));
    emit changed();
    emit restartWanted();
}

void ConfigImport::decline() {
    if (!offered_ || state_ == QLatin1String("copying")) return;
    record(QStringLiteral("declined"));
    offered_ = false;
    emit changed();
}

void ConfigImport::record(const QString& result) {
    QDir().mkpath(to_);
    QSaveFile rec(to_ + u'/' + QLatin1String(kRecord));
    if (!rec.open(QIODevice::WriteOnly)) return;
    rec.write(QJsonDocument(QJsonObject{{QStringLiteral("result"), result},
                                        {QStringLiteral("at"), QDateTime::currentMSecsSinceEpoch()}})
                  .toJson(QJsonDocument::Compact));
    rec.commit();
}
